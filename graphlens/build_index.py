"""Build the GraphLens index offline by feeding the dataset to a running
LightRAG server (same config as production, so the shipped index matches it).

    lightrag-server            # with .env from graphlens.env.example
    python graphlens/build_index.py
"""
import json
import sys
import time
import urllib.request
from pathlib import Path

API = "http://localhost:8104"  # resume after quota errors: build_index.py --resume
DATA = Path(__file__).parent / "dataset"


def call(path: str, body: dict | None = None) -> dict:
    req = urllib.request.Request(
        API + path,
        data=json.dumps(body).encode() if body is not None else None,
        headers={"Content-Type": "application/json"},
        method="POST" if body is not None else "GET",
    )
    with urllib.request.urlopen(req, timeout=60) as r:
        return json.load(r)


def main() -> None:
    manifest = json.loads((DATA / "manifest.json").read_text(encoding="utf-8"))
    texts = [(DATA / m["file"]).read_text(encoding="utf-8") for m in manifest]
    if "--resume" in sys.argv:
        print(call("/documents/reprocess_failed", {}))
    else:
        print(call("/documents/texts", {"texts": texts, "file_sources": [m["file"] for m in manifest]}))
    while True:
        time.sleep(15)
        s = call("/documents/pipeline_status")
        print(time.strftime("%H:%M:%S"), s.get("busy"), (s.get("latest_message") or "")[:120], flush=True)
        if not s.get("busy"):
            break
    print(call("/documents/status_counts"))


if __name__ == "__main__":
    main()
