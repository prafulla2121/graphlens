"""Export the built knowledge graph to a static JSON file for the web hero.

The 3D graph on the Explore tab loads this file directly, so it works even
while the free-tier API server is asleep.

    python graphlens/export_graph.py
"""
import json
from datetime import datetime, timezone
from pathlib import Path

import networkx as nx

ROOT = Path(__file__).parent
INDEX = ROOT / "index"
OUT = ROOT.parent / "lightrag_webui" / "public" / "graph" / "isro-graph.json"
SEP = "<SEP>"


def export(index: Path = INDEX) -> dict:
    g = nx.read_graphml(index / "graph_chunk_entity_relation.graphml")
    chunks = json.loads((index / "kv_store_text_chunks.json").read_text(encoding="utf-8"))
    manifest = json.loads((ROOT / "dataset" / "manifest.json").read_text(encoding="utf-8"))
    sources = {m["file"]: {"title": m["title"], "url": m["url"]} for m in manifest}

    nodes = []
    for node_id, d in g.nodes(data=True):
        chunk_ids = [c for c in (d.get("source_id") or "").split(SEP) if c]
        excerpt = next((chunks[c]["content"][:400] for c in chunk_ids if c in chunks), "")
        nodes.append({
            "id": node_id,
            "type": (d.get("entity_type") or "other").lower(),
            "description": (d.get("description") or "").replace(SEP, "\n")[:1200],
            "degree": g.degree(node_id),
            "files": sorted({f for f in (d.get("file_path") or "").split(SEP) if f in sources}),
            "excerpt": excerpt,
        })
    links = [
        {
            "source": u,
            "target": v,
            "keywords": d.get("keywords") or "",
            "description": (d.get("description") or "").replace(SEP, "\n")[:600],
            "weight": float(d.get("weight") or 1.0),
        }
        for u, v, d in g.edges(data=True)
    ]
    return {
        "meta": {
            "generated_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
            "nodes": len(nodes),
            "links": len(links),
            "fixture": False,
        },
        "sources": sources,
        "nodes": nodes,
        "links": links,
    }


if __name__ == "__main__":
    data = export()
    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text(json.dumps(data, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    print(f"{data['meta']['nodes']} nodes, {data['meta']['links']} links -> {OUT}")
