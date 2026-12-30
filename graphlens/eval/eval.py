"""GraphLens eval: Graph RAG (LightRAG `mix`) vs Normal RAG (`naive`).

    python graphlens/eval/eval.py answer   # ask every question via POST /compare
    python graphlens/eval/eval.py judge    # pairwise LLM judge, randomised order
    python graphlens/eval/eval.py report   # win rate, judge agreement, tokens -> summary.json
    python graphlens/eval/eval.py gate     # exit 1 if win rate < gate.json threshold

Needs a running GraphLens server (answer) and GEMINI_API_KEY (judge).
"""
import argparse
import json
import os
import random
import statistics
import sys
import time
import urllib.error
import urllib.request
from pathlib import Path

HERE = Path(__file__).parent
QUESTIONS = HERE / "questions.json"
# GRAPHLENS_EVAL_OUT lets CI write a fresh run without touching the committed one.
RESULTS = Path(os.getenv("GRAPHLENS_EVAL_OUT") or HERE / "results")
ANSWERS = RESULTS / "answers.json"
VERDICTS = RESULTS / "verdicts.json"
HAND = HERE / "hand_check.json"
SUMMARY = RESULTS / "summary.json"
GATE = HERE / "gate.json"
SEED = 42

JUDGE_PROMPT = """You are judging two answers to a question about ISRO (the Indian space agency).
A reference answer written from the source articles is given. Prefer the answer that is
more correct and more complete with respect to the reference and the question; penalise
wrong facts more than missing ones. Ignore length and style unless they hide the answer.

Question: {question}

Reference answer: {reference}

Answer A:
{a}

Answer B:
{b}

Reply with JSON only: {{"winner": "A" | "B" | "tie", "reason": "<one sentence>"}}"""


def load(p: Path, default):
    return json.loads(p.read_text(encoding="utf-8")) if p.exists() else default


def save(p: Path, data) -> None:
    p.parent.mkdir(parents=True, exist_ok=True)
    p.write_text(json.dumps(data, indent=2, ensure_ascii=False), encoding="utf-8")


def post(api: str, path: str, body: dict) -> dict:
    req = urllib.request.Request(api + path, json.dumps(body).encode(), {"Content-Type": "application/json"})
    with urllib.request.urlopen(req, timeout=600) as r:
        return json.load(r)


def cmd_answer(args) -> None:
    questions = load(QUESTIONS, [])[: args.limit or None]
    answers = {str(a["id"]): a for a in load(ANSWERS, [])}
    for q in questions:
        if str(q["id"]) in answers:
            continue
        for attempt in range(3):
            try:
                res = post(args.api, "/compare", {"query": q["question"]})
                break
            except urllib.error.HTTPError as e:
                print(f"q{q['id']}: HTTP {e.code}, retry in 60 s", flush=True)
                time.sleep(60)
        else:
            sys.exit(f"q{q['id']} failed 3 times; rerun later to resume")
        by_mode = {r["mode"]: r for r in res["results"]}
        answers[str(q["id"])] = {
            "id": q["id"],
            "question": q["question"],
            **{
                m: {
                    "answer": r["answer"],
                    "tokens": r["tokens"],
                    "latency_ms": r["latency_ms"],
                    "n_chunks": len(r["context"]["chunks"]),
                    "n_entities": len(r["context"]["entities"]),
                    "n_relationships": len(r["context"]["relationships"]),
                }
                for m, r in by_mode.items()
            },
        }
        save(ANSWERS, sorted(answers.values(), key=lambda a: a["id"]))
        print(f"q{q['id']} done ({by_mode['mix']['tokens']['total']} / {by_mode['naive']['tokens']['total']} tokens)", flush=True)


def judge_once(client, models: list[str], prompt: str) -> tuple[dict, str]:
    from google.genai import types

    last = None
    for model in models:
        for attempt in range(3):
            try:
                r = client.models.generate_content(
                    model=model, contents=prompt,
                    config=types.GenerateContentConfig(temperature=0, response_mime_type="application/json"),
                )
                out = json.loads(r.text)
                if out.get("winner") in ("A", "B", "tie"):
                    return out, model
            except Exception as e:  # quota / overload: back off, then next model
                last = e
                if "PerDay" in str(e):
                    break
                time.sleep(20 * (attempt + 1))
    raise RuntimeError(f"all judge models failed: {last}")


def order_for(qid: int) -> bool:
    """True when the graph answer is shown as A. Seeded per question: reproducible."""
    return random.Random(SEED * 1000 + qid).random() < 0.5


def cmd_judge(args) -> None:
    from google import genai

    client = genai.Client(api_key=os.environ["GEMINI_API_KEY"])
    models = args.models.split(",")
    refs = {q["id"]: q["reference"] for q in load(QUESTIONS, [])}
    verdicts = {str(v["id"]): v for v in load(VERDICTS, [])}
    for a in load(ANSWERS, []):
        if str(a["id"]) in verdicts:
            continue
        graph_is_a = order_for(a["id"])
        first, second = (a["mix"], a["naive"]) if graph_is_a else (a["naive"], a["mix"])
        prompt = JUDGE_PROMPT.format(question=a["question"], reference=refs[a["id"]],
                                     a=first["answer"], b=second["answer"])
        out, model = judge_once(client, models, prompt)
        winner = {"tie": "tie", "A": "mix" if graph_is_a else "naive", "B": "naive" if graph_is_a else "mix"}[out["winner"]]
        verdicts[str(a["id"])] = {"id": a["id"], "graph_shown_as": "A" if graph_is_a else "B",
                                  "raw": out["winner"], "winner": winner, "reason": out.get("reason", ""),
                                  "judge_model": model}
        save(VERDICTS, sorted(verdicts.values(), key=lambda v: v["id"]))
        print(f"q{a['id']}: {winner}", flush=True)


def summarise(verdicts: list[dict], answers: list[dict], hand: list[dict]) -> dict:
    n = len(verdicts)
    wins = sum(v["winner"] == "mix" for v in verdicts)
    losses = sum(v["winner"] == "naive" for v in verdicts)
    ties = n - wins - losses
    judged = {v["id"]: v["winner"] for v in verdicts}
    agree = [h for h in hand if h["id"] in judged]

    def tok(mode: str, key: str) -> float:
        vals = [a[mode]["tokens"][key] for a in answers if a[mode]["tokens"]["llm_calls"] > 0]
        return round(statistics.mean(vals)) if vals else 0

    def lat(mode: str) -> float:
        return round(statistics.median(a[mode]["latency_ms"] for a in answers) / 1000, 1) if answers else 0

    return {
        "questions": n,
        "graph_wins": wins, "naive_wins": losses, "ties": ties,
        "graph_win_rate": round((wins + 0.5 * ties) / n, 3) if n else 0.0,
        "judge_models": sorted({v["judge_model"] for v in verdicts}),
        "hand_checked": len(agree),
        "judge_agreement": round(sum(judged[h["id"]] == h["winner"] for h in agree) / len(agree), 3) if agree else None,
        "tokens_per_answer": {m: {"prompt": tok(m, "prompt"), "completion": tok(m, "completion"),
                                  "total": tok(m, "total")} for m in ("naive", "mix")},
        "median_latency_s": {m: lat(m) for m in ("naive", "mix")},
    }


def cmd_report(args) -> None:
    s = summarise(load(VERDICTS, []), load(ANSWERS, []), load(HAND, []))
    save(SUMMARY, s)
    print(json.dumps(s, indent=2))


def cmd_gate(args) -> None:
    s = load(SUMMARY, None)
    if s is None:
        sys.exit("no summary.json; run report first")
    floor = load(GATE, {"min_graph_win_rate": 0.5})["min_graph_win_rate"]
    rate = s["graph_win_rate"]
    print(f"graph win rate {rate:.3f} vs gate {floor:.3f}")
    if rate < floor:
        sys.exit(f"EVAL GATE FAILED: graph win rate {rate:.3f} < {floor:.3f}")


def main() -> None:
    p = argparse.ArgumentParser()
    sub = p.add_subparsers(dest="cmd", required=True)
    a = sub.add_parser("answer")
    a.add_argument("--api", default="http://localhost:8104")
    a.add_argument("--limit", type=int, default=0)
    j = sub.add_parser("judge")
    j.add_argument("--models", default=os.getenv("JUDGE_MODELS", "gemini-2.5-flash,gemini-flash-latest,gemini-3.5-flash"))
    sub.add_parser("report")
    sub.add_parser("gate")
    args = p.parse_args()
    {"answer": cmd_answer, "judge": cmd_judge, "report": cmd_report, "gate": cmd_gate}[args.cmd](args)


if __name__ == "__main__":
    main()
