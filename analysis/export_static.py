#!/usr/bin/env python3
"""Bundle all prepared query JSON and local frontend assets into one offline HTML."""
from __future__ import annotations

import base64
import gzip
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
VIZ = ROOT / "ui" / "viz"
DATA = ROOT / "ui" / "data"
OUTPUT = ROOT / "report" / "optimizer_studio_offline.html"

queries = sorted(DATA.glob("*.json"))
if not queries:
    raise SystemExit("No ui/data/*.json files. Run analysis/build_viz_data.py first.")
bundle = {"__queries": {path.stem: json.loads(path.read_text()) for path in queries}}
compressed = base64.b64encode(gzip.compress(
    json.dumps(bundle, ensure_ascii=False, separators=(",", ":")).encode("utf-8"),
    compresslevel=6, mtime=0,
)).decode("ascii")

template = (VIZ / "index.html").read_text()
css = (VIZ / "style.css").read_text()
d3 = (VIZ / "vendor" / "d3.min.js").read_text()
html2canvas = (VIZ / "vendor" / "html2canvas.min.js").read_text()
js = (VIZ / "viz.js").read_text()
html = template.replace('<link rel="stylesheet" href="style.css">', f"<style>{css}</style>")
html = html.replace('<script src="vendor/d3.min.js"></script>', f"<script>{d3}</script>")
html = html.replace('<script src="vendor/html2canvas.min.js"></script>', f"<script>{html2canvas}</script>")
html = html.replace('<script src="viz.js"></script>', f"<script>{js}</script>")
html = html.replace("__VIZ_DATA__", compressed)
html = html.replace('__QUERY__', '').replace('__MODE__', 'bottomup').replace('__ENCODING__', 'gzip-base64')
OUTPUT.parent.mkdir(parents=True, exist_ok=True)
OUTPUT.write_text(html)
print(f"wrote {OUTPUT.relative_to(ROOT)} ({OUTPUT.stat().st_size:,} bytes; {len(queries)} queries)")
