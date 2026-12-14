#!/usr/bin/env bash
# Publish the standalone Sales Panel (home-screen web app) to GitHub Pages: spheroid-music/sales-panel, branch main.
# Same files as the claude.ai artifact (build/index.html, puzzles/*.json, puzzles/lv/*.json) plus the home-screen bits
# in pwa/. Run after `python3 scripts/build_app.py`, whenever you republish the artifact.
# Why it exists: inside claude.ai the app is a third-party iframe, and Safari keeps third-party storage only until the
# browser quits, so progress vanished (Izzy, 2026-12-14). On its own address the storage is first-party and stays.
set -euo pipefail
cd "$(dirname "$0")/.."
DEST="${PAGES_DIR:-../sales-panel}"   # clone of spheroid-music/sales-panel
[ -d "$DEST/.git" ] || git clone -q https://github.com/spheroid-music/sales-panel.git "$DEST"
git -C "$DEST" pull -q --ff-only 2>/dev/null || true
find "$DEST" -mindepth 1 -maxdepth 1 ! -name .git -exec rm -rf {} +
mkdir -p "$DEST/puzzles/lv"
# home-screen tags go in only here (the artifact has no manifest or icons to point at)
python3 - "$DEST/index.html" <<'PY'
import sys
html = open('build/index.html').read()
tags = ('<link rel="manifest" href="manifest.webmanifest">\n'
        '<link rel="apple-touch-icon" href="apple-touch-icon.png">\n'
        '<meta name="apple-mobile-web-app-capable" content="yes">\n'
        '<meta name="mobile-web-app-capable" content="yes">\n'
        '<meta name="apple-mobile-web-app-title" content="Sales Panel">\n'
        '<meta name="apple-mobile-web-app-status-bar-style" content="default">\n'
        '<meta name="theme-color" content="#f5f6f7">\n')
assert '<meta charset="utf-8">' in html
open(sys.argv[1], 'w').write(html.replace('<meta charset="utf-8">', '<meta charset="utf-8">\n' + tags, 1))
PY
cp puzzles/*.json "$DEST/puzzles/"
cp puzzles/lv/*.json "$DEST/puzzles/lv/"
cp pwa/* "$DEST/"
touch "$DEST/.nojekyll"
git -C "$DEST" add -A
git -C "$DEST" commit -qm "Deploy $(git rev-parse --short HEAD)" || { echo "nothing changed"; exit 0; }
git -C "$DEST" push -q origin HEAD:main
echo "pushed: https://spheroid-music.github.io/sales-panel/"
