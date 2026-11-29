#!/usr/bin/env python3
"""Inline app/cpt-core.js and app/games.js into app/index.html -> build/index.html.

The published artifact is one HTML file (plus puzzle JSON); keeping the checker
in its own file lets Node parity-test it against the Rust engine.
"""
from pathlib import Path

root = Path(__file__).resolve().parent.parent
html = (root / "app" / "index.html").read_text()
for marker, src in (("/*__CPT_CORE__*/", "cpt-core.js"), ("/*__GAMES__*/", "games.js")):
    js = (root / "app" / src).read_text()
    assert "</script" not in js, f"{src} must not contain </script>"
    assert marker in html, f"marker {marker} missing"
    html = html.replace(marker, js)
out = root / "build" / "index.html"
out.parent.mkdir(exist_ok=True)
out.write_text(html)
print(f"wrote {out} ({len(html)//1024} KB)")
