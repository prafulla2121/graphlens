"""Offline tests for the GraphLens additions (no network, no API keys)."""

import importlib.util
import json
from pathlib import Path

import networkx as nx
import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from lightrag.api import graphlens as gl

ROOT = Path(__file__).resolve().parents[1]


def _load(name: str, rel: str):
    spec = importlib.util.spec_from_file_location(name, ROOT / rel)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


# ---------------------------------------------------------------- daily cap
def _capped_app(limit: int) -> TestClient:
    app = FastAPI()

    @app.post("/query")
    async def query():
        return {"ok": True}

    @app.post("/documents/texts")
    async def other():
        return {"ok": True}

    app.add_middleware(gl.DailyCapMiddleware, cap=gl.DailyCap(limit))
    return TestClient(app)


def test_cap_blocks_after_limit_per_ip_and_only_query_paths():
    client = _capped_app(2)
    ip1 = {"x-forwarded-for": "1.1.1.1, 10.0.0.1"}
    assert [client.post("/query", headers=ip1).status_code for _ in range(3)] == [200, 200, 429]
    assert "Daily limit of 2" in client.post("/query", headers=ip1).json()["detail"]
    # another client IP has its own budget; non-query paths are never capped
    assert client.post("/query", headers={"x-forwarded-for": "2.2.2.2"}).status_code == 200
    assert client.post("/documents/texts", headers=ip1).status_code == 200


def test_cap_zero_disables():
    client = _capped_app(0)
    assert all(client.post("/query").status_code == 200 for _ in range(5))


def test_cap_resets_next_day():
    cap = gl.DailyCap(1)
    assert cap.hit("a") == (True, 0)
    assert cap.hit("a") == (False, 0)
    cap.day = cap.day.replace(year=cap.day.year - 1)  # pretend the counts are from last year
    assert cap.remaining("a") == 1
    assert cap.hit("a") == (True, 0)


# ---------------------------------------------------------- model chain
class _QuotaError(Exception):
    def __str__(self):
        return "429 RESOURCE_EXHAUSTED GenerateRequestsPerDayPerProjectPerModel-FreeTier"


async def test_wrap_llm_falls_back_and_skips_spent_model(monkeypatch):
    monkeypatch.setenv("GRAPHLENS_FALLBACK_MODELS", "backup-model")
    monkeypatch.delenv("LANGFUSE_PUBLIC_KEY", raising=False)
    calls = []

    async def primary(prompt, **kw):
        calls.append("primary")
        raise _QuotaError()

    async def fake_gemini(model, prompt, token_tracker=None, **kw):
        calls.append(model)
        token_tracker.add_usage({"prompt_tokens": 7, "completion_tokens": 3})
        return f"answer from {model}"

    import lightrag.llm.gemini as gem

    monkeypatch.setattr(gem, "gemini_complete_if_cache", fake_gemini)
    llm = gl.wrap_llm(primary, "primary-model")

    acc = {"calls": 0, "prompt": 0, "completion": 0}
    token = gl._usage.set(acc)
    try:
        assert await llm("q", generation_config={"x": 1}) == "answer from backup-model"
        assert await llm("q2") == "answer from backup-model"
    finally:
        gl._usage.reset(token)
    # the primary's daily quota is remembered: the second call skips it
    assert calls == ["primary", "backup-model", "backup-model"]
    assert acc == {"calls": 2, "prompt": 14, "completion": 6}


async def test_wrap_llm_reraises_non_provider_errors(monkeypatch):
    monkeypatch.setenv("GRAPHLENS_FALLBACK_MODELS", "backup-model")

    async def broken(prompt, **kw):
        raise ValueError("bug in our code")

    with pytest.raises(ValueError):
        await gl.wrap_llm(broken, "m")("q")


# ------------------------------------------------------------------ /compare
class _FakeRag:
    async def aquery_llm(self, query, param):
        return {
            "data": {
                "entities": [{"entity_name": "LVM3", "entity_type": "artifact", "description": "rocket", "x": 1}]
                if param.mode == "mix" else [],
                "relationships": [],
                "chunks": [{"content": "text", "file_path": "LVM3.txt", "reference_id": "1", "chunk_id": "c"}],
                "references": [{"reference_id": "1", "file_path": "LVM3.txt"}],
            },
            "llm_response": {"content": f"{param.mode} answer"},
        }


def test_compare_returns_both_modes_with_context_and_quota():
    app = FastAPI()
    cap = gl.DailyCap(5)
    app.include_router(gl.create_compare_routes(_FakeRag(), lambda: None, cap))
    app.add_middleware(gl.DailyCapMiddleware, cap=cap)
    body = TestClient(app).post("/compare", json={"query": "Which rocket launched Chandrayaan-3?"}).json()
    naive, mix = body["results"]
    assert (naive["mode"], mix["mode"]) == ("naive", "mix")
    assert mix["answer"] == "mix answer" and mix["label"].startswith("Graph RAG")
    assert mix["context"]["entities"] == [{"entity_name": "LVM3", "entity_type": "artifact", "description": "rocket"}]
    assert naive["context"]["entities"] == []
    assert naive["context"]["chunks"][0] == {"content": "text", "file_path": "LVM3.txt", "reference_id": "1"}
    assert body["quota"] == {"limit": 5, "remaining": 4}


def test_compare_rejects_short_query():
    app = FastAPI()
    app.include_router(gl.create_compare_routes(_FakeRag(), lambda: None))
    assert TestClient(app).post("/compare", json={"query": "x"}).status_code == 422


# --------------------------------------------------------------------- eval
def test_eval_summary_and_order():
    ev = _load("gl_eval", "graphlens/eval/eval.py")
    # randomised but reproducible position: both orders occur over 30 questions
    orders = [ev.order_for(i) for i in range(1, 31)]
    assert orders == [ev.order_for(i) for i in range(1, 31)] and 5 < sum(orders) < 25

    tok = {"prompt": 100, "completion": 20, "total": 120, "llm_calls": 1}
    answers = [{"id": i, "naive": {"tokens": tok, "latency_ms": 1000},
                "mix": {"tokens": {**tok, "total": 300}, "latency_ms": 3000}} for i in (1, 2, 3, 4)]
    verdicts = [{"id": 1, "winner": "mix", "judge_model": "j"}, {"id": 2, "winner": "mix", "judge_model": "j"},
                {"id": 3, "winner": "naive", "judge_model": "j"}, {"id": 4, "winner": "tie", "judge_model": "j"}]
    hand = [{"id": 1, "winner": "mix"}, {"id": 3, "winner": "tie"}]
    s = ev.summarise(verdicts, answers, hand)
    assert (s["graph_wins"], s["naive_wins"], s["ties"]) == (2, 1, 1)
    assert s["graph_win_rate"] == 0.625
    assert s["judge_agreement"] == 0.5
    assert s["tokens_per_answer"]["mix"]["total"] == 300
    assert s["median_latency_s"] == {"naive": 1.0, "mix": 3.0}


def test_committed_eval_passes_its_gate():
    """The eval gate CI runs: committed results must clear the committed threshold."""
    here = ROOT / "graphlens" / "eval"
    summary = here / "results" / "summary.json"
    if not summary.exists():
        pytest.skip("eval not run yet")
    s = json.loads(summary.read_text(encoding="utf-8"))
    gate = json.loads((here / "gate.json").read_text(encoding="utf-8"))
    assert s["graph_win_rate"] >= gate["min_graph_win_rate"]


# -------------------------------------------------------------------- export
def test_export_graph(tmp_path, monkeypatch):
    exp = _load("gl_export", "graphlens/export_graph.py")
    g = nx.Graph()
    g.add_node("Chandrayaan-3", entity_type="Artifact", description="lander<SEP>mission",
               source_id="c1", file_path="Chandrayaan_3.txt<SEP>unknown.txt")
    g.add_node("LVM3", entity_type="Artifact", description="rocket", source_id="c2", file_path="LVM3.txt")
    g.add_edge("Chandrayaan-3", "LVM3", keywords="launched by", description="d", weight="2.0")
    nx.write_graphml(g, tmp_path / "graph_chunk_entity_relation.graphml")
    (tmp_path / "kv_store_text_chunks.json").write_text(json.dumps({"c1": {"content": "x" * 900}}), encoding="utf-8")
    data = exp.export(tmp_path)
    node = next(n for n in data["nodes"] if n["id"] == "Chandrayaan-3")
    assert node["type"] == "artifact" and node["description"] == "lander\nmission"
    assert node["files"] == ["Chandrayaan_3.txt"] and len(node["excerpt"]) == 400
    assert data["links"][0]["weight"] == 2.0 and data["meta"]["nodes"] == 2
    assert data["sources"]["LVM3.txt"]["url"].startswith("https://en.wikipedia.org/")
