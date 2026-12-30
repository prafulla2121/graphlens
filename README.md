# GraphLens

**Ask questions over a knowledge graph of ISRO missions, and see when graph retrieval beats plain RAG.**

GraphLens turns 20 Wikipedia articles about the Indian Space Research Organisation
into a knowledge graph you can fly through in 3D, then answers multi-hop questions
over it. One click runs the same question through **normal vector RAG** and
**graph RAG** side by side, with the retrieved context for each, so you can see
*why* one answer is better.

- Live demo: **https://graphlens-prafulla.vercel.app** (the Explore graph works now; the API on Render free tier is not deployed yet, so Compare and Ask show a friendly error until it is, see [DEPLOY.md](DEPLOY.md))
- Built on [LightRAG](https://github.com/HKUDS/LightRAG) (MIT), see [what I added](#built-on-lightrag--what-i-added)

![Explore: the 3D knowledge graph](docs/media/explore.png)

![Compare: normal RAG vs graph RAG on the same question](docs/media/compare.png)

## Eval results

**Not run yet.** The questions, judge and gate are ready (`graphlens/eval/`), but the
index build stopped at 7 of 20 articles (285 entities, 284 relations) when the
Gemini free tier's 1,000 embeddings/day for `gemini-embedding-001` ran out. The
LLM extraction work done so far is cached in the index, so the next run resumes
where it stopped. No numbers are shown until the eval has really run.

Steps once the quota resets (midnight US Pacific):

```bash
uv run lightrag-server &                 # with .env from graphlens.env.example
python graphlens/build_index.py --resume # finish the 13 remaining articles
python graphlens/export_graph.py         # refresh the 3D graph JSON
python graphlens/eval/eval.py answer     # 30 questions through /compare
# hand-label 10 pairs in graphlens/eval/hand_check.json BEFORE judging
python graphlens/eval/eval.py judge && python graphlens/eval/eval.py report
# set graphlens/eval/gate.json from the baseline, then: python graphlens/eval/eval.py gate
```

## Architecture

```mermaid
flowchart LR
    subgraph offline["Offline (my laptop, once)"]
        W[Wikipedia API<br/>20 ISRO articles] --> F[fetch_wiki.py<br/>CC BY-SA snapshot]
        F --> B[build_index.py]
        B -->|POST /documents/texts| S1[LightRAG server<br/>Gemma 4 extraction<br/>Gemini embeddings]
        S1 --> I[(graphlens/index<br/>graph + vectors + KV)]
        I --> X[export_graph.py] --> J[isro-graph.json]
    end
    subgraph vercel["Vercel (static)"]
        UI[React web UI<br/>Explore 3D graph / Compare / Ask]
        J --> UI
    end
    subgraph render["Render free (512 MB)"]
        API[LightRAG server + GraphLens routes<br/>/compare, /query, per-IP cap]
        I -. baked into image .-> API
    end
    UI -->|POST /compare| API
    API -->|embed question| GE[Gemini embedding API]
    API -->|answer| LLM[Gemma 4 / Gemini fallback chain<br/>Groq optional]
    API -. traces .-> LF[Langfuse]
    GH[GitHub Actions<br/>tests + eval gate] -. on push .-> API
```

## Built on LightRAG: what I added

LightRAG (HKU Data Intelligence Lab, MIT licence) provides the graph-RAG engine,
the API server and the original web UI. The first commit of this repo is the
upstream code at `HKUDS/LightRAG@df498b7`, minus folders I did not need
(translated READMEs, docs, k8s files, the upstream test suite and CI). Everything
after that commit is mine:

| Area | What I built | Where |
|---|---|---|
| Demo data | 20 ISRO Wikipedia articles fetched through the MediaWiki API, trimmed, with CC BY-SA attribution | `graphlens/fetch_wiki.py`, `graphlens/dataset/` |
| Offline index | Index built once with the production config and shipped in the image, so the live server only answers queries | `graphlens/build_index.py`, `graphlens/index/` |
| Compare feature | `POST /compare`: one question through `naive` and `mix` modes, both answers, retrieved chunks/entities/relations, latency and token counts | `lightrag/api/graphlens.py` |
| Free-tier reliability | Model chain: Gemma 4 first, then other Gemini API models on quota or overload errors, then Groq; daily-spent models are skipped | `wrap_llm` in `lightrag/api/graphlens.py` |
| Abuse control | Per-IP daily cap on query endpoints; write endpoints need an API key, reads are whitelisted | `DailyCapMiddleware`, `graphlens.env.example` |
| Observability | Langfuse generation traces with token usage for every LLM call and a span per `/compare` (no-op without keys) | `lightrag/api/graphlens.py` |
| Eval | 30 multi-hop questions with reference answers, pairwise LLM judge with seeded random order, hand check of 10 for judge agreement, tokens per answer | `graphlens/eval/` |
| CI / eval gate | GitHub Actions: tests + lint, web build, and a gate that fails if graph-RAG win rate drops below a threshold set from the baseline; optional live eval on demand | `.github/workflows/ci.yml`, `graphlens/eval/gate.json` |
| UI revamp | New "GraphLens" brand, 3D force-graph hero (react-force-graph-3d) from a static export, Compare tab, read-only demo mode, waking-up notice, light and dark themes, reduced-motion static graph | `lightrag_webui/` |
| Deploy | Lean API Dockerfile, Render blueprint and API script, Vercel config | `Dockerfile.graphlens`, `render.yaml`, `graphlens/deploy_render.py`, `DEPLOY.md` |

## Run locally

Needs Python 3.12, [uv](https://docs.astral.sh/uv/), [Bun](https://bun.sh) and a free
[Gemini API key](https://aistudio.google.com/apikey).

```bash
git clone https://github.com/prafulla2121/graphlens && cd graphlens
uv venv && uv pip install ./lightrag-cli ".[api,observability]"
cp graphlens.env.example .env
export GEMINI_API_KEY=...            # optional: GROQ_API_KEY, LANGFUSE_PUBLIC_KEY/SECRET_KEY
uv run lightrag-server               # API on http://localhost:8104 (uses the shipped index)

cd lightrag_webui && bun install && bun run dev   # UI on http://localhost:5173
```

Rebuild everything from scratch (optional, takes a while on free-tier quotas):

```bash
python graphlens/fetch_wiki.py                    # dataset snapshot
uv run lightrag-server &                          # empty graphlens/index first
python graphlens/build_index.py                   # --resume after a quota stop
python graphlens/export_graph.py                  # static graph for the UI
python graphlens/eval/eval.py answer && python graphlens/eval/eval.py judge
python graphlens/eval/eval.py report && python graphlens/eval/eval.py gate
```

Tests: `uv pip install pytest pytest-asyncio && uv run pytest tests` and, in
`lightrag_webui/`, `bun test && bun run lint`.

## Free-tier deploy notes and limits

- **Everything runs on free tiers**: Vercel Hobby (UI), Render free (API, 512 MB,
  sleeps after 15 min idle, ~30-60 s cold start), Gemini API free tier (LLM and
  embeddings), optional Groq and Langfuse Hobby. No card on file anywhere.
- **Memory**: the API server with the current (partial) index loaded measured
  **~253 MB RSS** idle locally (Windows, Python 3.12), under Render's 512 MB.
  Re-measure under query load once the full index is built.
- **Gemini free quotas are per model and small**: on this key, 20 requests/day for
  `gemini-2.5-flash-lite` and 1,000 embedding texts/day (100/min) for
  `gemini-embedding-001`. That is why answers use `gemma-4-26b-a4b-it` with a
  fallback chain of other Gemini API models, and why the index is built offline
  over more than one day with `build_index.py --resume`.
- **Per-IP cap**: 20 questions/day (`GRAPHLENS_DAILY_CAP`). One Compare is one
  question but 3 LLM calls. Repeated questions hit LightRAG's answer cache.
- **Read-only demo**: document upload and graph editing need `LIGHTRAG_API_KEY`;
  reads (`/query*`, `/compare`, `/graphs`, `/health`) are public.
- The answer LLM is a small free model, so answers can be wrong. The Compare view
  shows the retrieved context so you can check them.

See [DEPLOY.md](DEPLOY.md) for the exact deploy steps.

## Licence and data

- Code: MIT (LightRAG's licence, kept in [LICENSE](LICENSE)).
- Dataset: text from English Wikipedia, CC BY-SA 4.0, see
  [graphlens/dataset/ATTRIBUTION.md](graphlens/dataset/ATTRIBUTION.md). The
  derived index and graph export are shared under the same licence.
