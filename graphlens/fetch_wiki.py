"""Fetch the GraphLens demo corpus: ~20 Wikipedia articles about ISRO missions.

Saves plain-text snapshots to graphlens/dataset/ with a manifest and CC BY-SA
attribution. Run once; the snapshot is committed so the index is reproducible.
"""
import json
import re
import urllib.parse
import urllib.request
from datetime import date
from pathlib import Path

TITLES = [
    "Indian Space Research Organisation",
    "Chandrayaan-1",
    "Chandrayaan-2",
    "Chandrayaan-3",
    "Mars Orbiter Mission",
    "Aditya-L1",
    "Gaganyaan",
    "AstroSat",
    "XPoSat",
    "Polar Satellite Launch Vehicle",
    "Geosynchronous Satellite Launch Vehicle",
    "LVM3",
    "Small Satellite Launch Vehicle",
    "SpaDeX",
    "NISAR (satellite)",
    "Aryabhata (satellite)",
    "Indian Regional Navigation Satellite System",
    "Satish Dhawan Space Centre",
    "Vikram Sarabhai",
    "Satish Dhawan",
]
# Keep each article to its lead + first sections so the index build fits the
# Gemini free tier. shortcut: fixed char cap, raise it if you have more quota.
MAX_CHARS = 14000
OUT = Path(__file__).parent / "dataset"
API = "https://en.wikipedia.org/w/api.php"
UA = "GraphLens/0.1 (portfolio demo; https://github.com/prafulla2121/graphlens)"


def fetch(title: str) -> dict:
    q = urllib.parse.urlencode({
        "action": "query", "format": "json", "formatversion": 2, "redirects": 1,
        "prop": "extracts|revisions|info", "explaintext": 1, "inprop": "url",
        "rvprop": "ids|timestamp", "titles": title,
    })
    req = urllib.request.Request(f"{API}?{q}", headers={"User-Agent": UA})
    with urllib.request.urlopen(req, timeout=30) as r:
        page = json.load(r)["query"]["pages"][0]
    if "missing" in page:
        raise SystemExit(f"missing article: {title}")
    return page


def trim(text: str) -> str:
    # Drop reference-style tail sections, then cut at a paragraph boundary.
    text = re.split(r"\n==+ (See also|References|Notes|External links|Further reading|Gallery) ==+", text)[0]
    if len(text) <= MAX_CHARS:
        return text.strip()
    cut = text.rfind("\n\n", 0, MAX_CHARS)
    return text[: cut if cut > MAX_CHARS // 2 else MAX_CHARS].strip()


def main() -> None:
    OUT.mkdir(exist_ok=True)
    manifest = []
    for title in TITLES:
        page = fetch(title)
        body = trim(page["extract"])
        slug = re.sub(r"[^A-Za-z0-9]+", "_", page["title"]).strip("_")
        (OUT / f"{slug}.txt").write_text(f"{page['title']}\n\n{body}\n", encoding="utf-8")
        rev = page["revisions"][0]
        manifest.append({
            "title": page["title"], "file": f"{slug}.txt", "url": page["fullurl"],
            "revid": rev["revid"], "rev_timestamp": rev["timestamp"],
            "chars": len(body), "truncated": len(body) < len(page["extract"].strip()),
        })
        print(f"{page['title']}: {len(body)} chars")
    (OUT / "manifest.json").write_text(json.dumps(manifest, indent=2), encoding="utf-8")
    lines = [
        "# Dataset attribution", "",
        f"Text snapshot of {len(manifest)} English Wikipedia articles, retrieved {date.today()} via the MediaWiki API.",
        "Licensed under [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/).",
        "Changes: converted to plain text; reference sections removed; long articles cut to the first "
        f"~{MAX_CHARS} characters at a paragraph boundary. Authors: Wikipedia contributors (see each page's history).", "",
        "| Article | Revision | Truncated |", "|---|---|---|",
    ]
    for m in manifest:
        hist = f"https://en.wikipedia.org/w/index.php?oldid={m['revid']}"
        lines.append(f"| [{m['title']}]({m['url']}) | [{m['revid']}]({hist}) | {'yes' if m['truncated'] else 'no'} |")
    (OUT / "ATTRIBUTION.md").write_text("\n".join(lines) + "\n", encoding="utf-8")


if __name__ == "__main__":
    main()
