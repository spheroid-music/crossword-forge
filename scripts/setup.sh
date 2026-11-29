#!/usr/bin/env bash
# One-time setup for a fresh session: fetch word lists, build the Rust engine.
set -euo pipefail
cd "$(dirname "$0")/.."
mkdir -p data/build work
if [ ! -s data/build/nexus.dict ]; then
  echo "fetching Crossword Nexus collaborative word list..."
  curl -fsSL -o data/build/nexus.dict \
    https://raw.githubusercontent.com/Crossword-Nexus/collaborative-word-list/main/xwordlist.dict
fi
echo "building engine..."
(cd engine && cargo build --release --quiet)
(cd games && cargo build --release --quiet)
pip install --quiet --break-system-packages playwright >/dev/null 2>&1 || true
echo "ready: $(wc -l < data/build/nexus.dict) entries; engine at engine/target/release/xwf"
