"""GraphLens additions to the LightRAG server.

- ``wrap_llm``: Langfuse tracing (no-op without LANGFUSE_* keys), per-request
  token counting, and an optional Groq fallback when Gemini hits a quota error.
- ``DailyCapMiddleware``: per-IP daily cap on the query endpoints.
- ``create_compare_routes``: ``POST /compare`` runs one question through
  ``naive`` (vector RAG) and ``mix`` (graph + vector RAG) and returns both
  answers with their retrieved context.
"""

from __future__ import annotations

import asyncio
import contextvars
import datetime as dt
import os
import time
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel, Field
from starlette.responses import JSONResponse

from lightrag.base import QueryParam
from lightrag.utils import logger

# --------------------------------------------------------------------------
# Token usage: a mutable accumulator per request. LightRAG's priority queue
# copies the caller's context into its worker, so LLM calls made while
# answering a /compare request add to that request's counter.
# --------------------------------------------------------------------------
_usage: contextvars.ContextVar[dict | None] = contextvars.ContextVar(
    "graphlens_usage", default=None
)


class _Tracker:
    """Duck-typed LightRAG token_tracker that also feeds the request counter."""

    def __init__(self, inner: Any = None):
        self.inner = inner
        self.counts: dict[str, int] = {}

    def add_usage(self, counts: dict) -> None:
        self.counts = counts
        if self.inner is not None:
            self.inner.add_usage(counts)
        acc = _usage.get()
        if acc is not None:
            acc["calls"] += 1
            acc["prompt"] += int(counts.get("prompt_tokens") or 0)
            acc["completion"] += int(counts.get("completion_tokens") or 0)


def _langfuse():
    if not (os.getenv("LANGFUSE_PUBLIC_KEY") and os.getenv("LANGFUSE_SECRET_KEY")):
        return None
    try:
        from langfuse import get_client

        return get_client()
    except Exception as e:  # missing package or bad config must not break serving
        logger.warning(f"GraphLens: Langfuse disabled ({e})")
        return None


def _is_provider_error(e: Exception) -> bool:
    """Errors worth trying another model for: quota, overload, unsupported feature."""
    try:
        from google.genai import errors

        if isinstance(e, errors.APIError):
            return True
    except ImportError:
        pass
    text = str(e)
    return any(k in text for k in ("RESOURCE_EXHAUSTED", "UNAVAILABLE", "429", "503"))


def wrap_llm(func, model: str):
    """Wrap a LightRAG LLM function (Gemini binding) with tracing + a model chain.

    On a provider error the call moves on to the next model in
    GRAPHLENS_FALLBACK_MODELS (Gemini API model names, each has its own free
    quota), then to Groq if GROQ_API_KEY is set. A model that reports its
    daily quota as spent is skipped until the date changes.
    """
    lf = _langfuse()
    chain = [m.strip() for m in os.getenv("GRAPHLENS_FALLBACK_MODELS", "").split(",") if m.strip()]
    groq_key = os.getenv("GROQ_API_KEY")
    groq_model = os.getenv("GROQ_MODEL", "llama-3.3-70b-versatile")
    timeout = int(os.getenv("LLM_TIMEOUT", "180"))
    spent: dict[str, dt.date] = {}
    if lf:
        logger.info("GraphLens: Langfuse tracing enabled")

    async def call(prompt, system_prompt=None, history_messages=None, **kwargs):
        tracker = _Tracker(kwargs.pop("token_tracker", None))
        last: Exception | None = None
        today = dt.date.today()
        for m in [model, *chain]:
            if spent.get(m) == today:
                continue
            try:
                if m == model:
                    out = await func(prompt, system_prompt=system_prompt,
                                     history_messages=history_messages, token_tracker=tracker, **kwargs)
                else:
                    from lightrag.llm.gemini import gemini_complete_if_cache

                    extra = {k: v for k, v in kwargs.items() if k != "generation_config"}
                    extra.setdefault("timeout", timeout)
                    out = await gemini_complete_if_cache(m, prompt, system_prompt=system_prompt,
                                                         history_messages=history_messages,
                                                         token_tracker=tracker, **extra)
                return out, m, tracker
            except Exception as e:
                if not _is_provider_error(e):
                    raise
                if "PerDay" in str(e):
                    spent[m] = today
                logger.warning(f"GraphLens: {m} failed ({str(e)[:80]}), trying next model")
                last = e
        if not groq_key:
            raise last or RuntimeError("no LLM model available")
        from lightrag.llm.openai import openai_complete_if_cache

        kwargs.pop("generation_config", None)
        out = await openai_complete_if_cache(
            groq_model, prompt, system_prompt=system_prompt, history_messages=history_messages,
            base_url="https://api.groq.com/openai/v1", api_key=groq_key, token_tracker=tracker, **kwargs,
        )
        return out, groq_model, tracker

    async def traced(prompt, system_prompt=None, history_messages=None, **kwargs):
        if lf is None:
            out, _, _ = await call(prompt, system_prompt, history_messages, **kwargs)
            return out
        with lf.start_as_current_observation(
            name="llm", as_type="generation", model=model,
            input={"system": system_prompt, "prompt": prompt},
        ) as gen:
            out, used_model, tracker = await call(prompt, system_prompt, history_messages, **kwargs)
            c = tracker.counts
            gen.update(
                model=used_model,
                # A streamed answer is an async iterator: log a marker, not the text.
                output=out if isinstance(out, str) else "<stream>",
                usage_details={
                    "input": int(c.get("prompt_tokens") or 0),
                    "output": int(c.get("completion_tokens") or 0),
                } if c else None,
            )
            return out

    return traced


# --------------------------------------------------------------------------
# Per-IP daily cap
# --------------------------------------------------------------------------
CAPPED_PATHS = ("/query", "/query/stream", "/query/data", "/compare")


def client_ip(scope) -> str:
    for k, v in scope.get("headers") or []:
        if k == b"x-forwarded-for":  # Render/Vercel proxies put the client first
            return v.decode().split(",")[0].strip()
    client = scope.get("client")
    return client[0] if client else "unknown"


class DailyCap:
    # shortcut: in-memory counts reset on restart and are per-process; move to
    # Redis/Postgres if the demo ever runs more than one worker.
    def __init__(self, limit: int):
        self.limit = limit
        self.day = dt.date.today()
        self.counts: dict[str, int] = {}

    def hit(self, ip: str) -> tuple[bool, int]:
        today = dt.date.today()
        if today != self.day:
            self.day, self.counts = today, {}
        used = self.counts.get(ip, 0)
        if used >= self.limit:
            return False, 0
        self.counts[ip] = used + 1
        return True, self.limit - used - 1

    def remaining(self, ip: str) -> int:
        if dt.date.today() != self.day:
            return self.limit
        return max(self.limit - self.counts.get(ip, 0), 0)


class DailyCapMiddleware:
    """Pure ASGI middleware: 429 once an IP used its daily query budget."""

    def __init__(self, app, cap: DailyCap, api_prefix: str = ""):
        self.app = app
        self.cap = cap
        self.prefix = api_prefix.rstrip("/")

    async def __call__(self, scope, receive, send):
        if scope["type"] == "http" and scope.get("method") == "POST" and self.cap.limit > 0:
            path = scope.get("path", "")
            if self.prefix and path.startswith(self.prefix):
                path = path[len(self.prefix):]
            if path in CAPPED_PATHS:
                ok, _ = self.cap.hit(client_ip(scope))
                if not ok:
                    resp = JSONResponse(
                        {"detail": f"Daily limit of {self.cap.limit} questions reached for this IP. "
                                   "It resets at midnight UTC. Run GraphLens locally for unlimited use."},
                        status_code=429,
                    )
                    return await resp(scope, receive, send)
        return await self.app(scope, receive, send)


# --------------------------------------------------------------------------
# /compare
# --------------------------------------------------------------------------
MODES = (("naive", "Normal RAG (vector chunks)"), ("mix", "Graph RAG (graph + vectors)"))


class CompareRequest(BaseModel):
    query: str = Field(min_length=3, max_length=500)


async def run_mode(rag, query: str, mode: str) -> dict:
    acc = {"calls": 0, "prompt": 0, "completion": 0}
    token = _usage.set(acc)
    t0 = time.perf_counter()
    try:
        res = await rag.aquery_llm(query, param=QueryParam(mode=mode, stream=False))
    finally:
        _usage.reset(token)
    data = res.get("data") or {}
    llm = res.get("llm_response") or {}
    return {
        "mode": mode,
        "answer": llm.get("content") or "",
        "latency_ms": round((time.perf_counter() - t0) * 1000),
        "tokens": {
            "prompt": acc["prompt"],
            "completion": acc["completion"],
            "total": acc["prompt"] + acc["completion"],
            "llm_calls": acc["calls"],  # 0 means served from LightRAG's answer cache
        },
        "context": {
            "entities": [
                {k: e.get(k) for k in ("entity_name", "entity_type", "description")}
                for e in data.get("entities") or []
            ],
            "relationships": [
                {k: r.get(k) for k in ("src_id", "tgt_id", "description", "keywords")}
                for r in data.get("relationships") or []
            ],
            "chunks": [
                {k: c.get(k) for k in ("content", "file_path", "reference_id")}
                for c in data.get("chunks") or []
            ],
        },
        "references": data.get("references") or [],
    }


def create_compare_routes(rag, auth_dependency, cap: DailyCap | None = None) -> APIRouter:
    router = APIRouter(tags=["graphlens"])

    @router.post("/compare", dependencies=[Depends(auth_dependency)])
    async def compare(req: CompareRequest, request: Request):
        lf = _langfuse()
        try:
            if lf is None:
                results = await asyncio.gather(*(run_mode(rag, req.query, m) for m, _ in MODES))
            else:
                with lf.start_as_current_observation(name="compare", input={"query": req.query}) as span:
                    results = await asyncio.gather(*(run_mode(rag, req.query, m) for m, _ in MODES))
                    span.update(output={r["mode"]: r["answer"] for r in results})
        except Exception as e:
            logger.error(f"GraphLens /compare failed: {e}", exc_info=True)
            raise HTTPException(status_code=502, detail="The model provider failed to answer. Try again in a minute.")
        for r, (_, label) in zip(results, MODES):
            r["label"] = label
        body = {"query": req.query, "results": results}
        if cap is not None and cap.limit > 0:
            body["quota"] = {"limit": cap.limit, "remaining": cap.remaining(client_ip(request.scope))}
        return body

    return router
