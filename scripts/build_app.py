#!/usr/bin/env python3
"""Inline the app's JS files into app/index.html -> build/index.html.

The published artifact is one HTML file (plus puzzle JSON); keeping the checker
in its own file lets Node parity-test it against the Rust engine.
"""
from pathlib import Path

root = Path(__file__).resolve().parent.parent
html = (root / "app" / "index.html").read_text()
PARTS = {
    "/*__CPT_CORE__*/": ["cpt-core.js"],
    "/*__POLY_CORE__*/": ["poly-core.js"],
    "/*__GAMES__*/": ["cpt-ui.js", "steel-ui.js"],
}
for marker, srcs in PARTS.items():
    js = "\n".join((root / "app" / src).read_text() for src in srcs)
    assert "</script" not in js, f"{srcs} must not contain </script>"
    assert marker in html, f"marker {marker} missing"
    html = html.replace(marker, js)
out = root / "build" / "index.html"
out.parent.mkdir(exist_ok=True)
out.write_text(html)
# the self-hosted fonts sit next to index.html (deploy_pages.sh copies pwa/ to the site root too)
import shutil
for f in (root / "pwa").glob("*.woff2"):
    shutil.copy(f, out.parent / f.name)
print(f"wrote {out} ({len(html)//1024} KB)")
