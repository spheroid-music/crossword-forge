"""Puzzle assembly: source file -> app JSON (+ .ipuz), archive index, checks.

Source format (puzzles/src/<id>.json):
{
  "id": "2026-11-29", "kind": "daily" | "mini",
  "title": "...", "difficulty": "Thursday-ish", "author": "Claude",
  "grid": ["row text", ...]            # grid.py format, [BASS] = rebus
  "clues": {"1A": "clue", "1D": "clue", ...},
  "circles": [[r, c], ...],            # optional
  "notes": "markdown shown after solving"   # optional
}

    python -m forge.puzzle build puzzles/src/2026-11-29.json
    python -m forge.puzzle index          # rebuild puzzles/index.json
"""
from __future__ import annotations

import argparse
import json
import re
import sys
from pathlib import Path

from .grid import BLACK, ROOT_DIR, Grid

PUZ = ROOT_DIR / "puzzles"
XREF = re.compile(r"(\d+)-(Across|Down)")


def build(src_path: Path) -> dict:
    src = json.loads(Path(src_path).read_text())
    g = Grid.parse("\n".join(src["grid"]))
    errs = []
    if src.get("kind", "daily") == "daily":
        errs += g.problems()
    else:
        errs += [e for e in g.problems(symmetric=False) if "unchecked" not in e]
    if any(v == "" for row in g.cells for v in row):
        errs.append("grid has empty squares")
    ids = {s.id for s in g.slots}
    clues = src["clues"]
    errs += [f"missing clue {i}" for i in sorted(ids - clues.keys(), key=lambda x: (int(x[:-1]), x[-1]))]
    errs += [f"clue for nonexistent slot {i}" for i in sorted(clues.keys() - ids)]
    # cross-references must point at real slots
    for sid, text in clues.items():
        for n, d in XREF.findall(text):
            if f"{n}{d[0]}" not in ids:
                errs.append(f"{sid} references missing {n}-{d}")
    if errs:
        raise SystemExit("cannot build:\n  " + "\n  ".join(errs))

    def entry(s):
        return {"num": s.number, "dir": s.direction, "clue": clues[s.id],
                "answer": "".join(g.cells[r][c] for r, c in s.cells), "cells": s.cells}

    out = {
        "id": src["id"], "kind": src.get("kind", "daily"), "title": src.get("title", ""),
        "author": src.get("author", "Claude"), "difficulty": src.get("difficulty", ""),
        "date": src.get("date", src["id"][:10]),
        "rows": g.rows, "cols": g.cols,
        "solution": [[("#" if v == BLACK else v) for v in row] for row in g.cells],
        "numbers": [[g.numbers.get((r, c), 0) for c in range(g.cols)] for r in range(g.rows)],
        "circles": src.get("circles", []),
        "across": [entry(s) for s in g.slots if s.direction == "A"],
        "down": [entry(s) for s in g.slots if s.direction == "D"],
        "notes": src.get("notes", ""),
        "stats": g.stats(),
    }
    out["entries"] = [{"id": f"{e['num']}{e['dir']}", "answer": e["answer"]} for e in out["across"] + out["down"]]
    PUZ.mkdir(exist_ok=True)
    (PUZ / f"{out['id']}.json").write_text(json.dumps(out, indent=1))
    (PUZ / "ipuz").mkdir(exist_ok=True)
    (PUZ / "ipuz" / f"{out['id']}.ipuz").write_text(json.dumps(to_ipuz(out), indent=1))
    rebuild_index()
    return out


def to_ipuz(p: dict) -> dict:
    """ipuz v2 export so the puzzle opens in other solvers (rebus supported)."""
    return {
        "version": "http://ipuz.org/v2", "kind": ["http://ipuz.org/crossword#1"],
        "title": p["title"], "author": p["author"], "date": p["date"],
        "dimensions": {"width": p["cols"], "height": p["rows"]},
        "puzzle": [[("#" if v == "#" else (p["numbers"][r][c] or 0)) for c, v in enumerate(row)]
                   for r, row in enumerate(p["solution"])],
        "solution": p["solution"],
        "clues": {"Across": [[e["num"], e["clue"]] for e in p["across"]],
                  "Down": [[e["num"], e["clue"]] for e in p["down"]]},
    }


def rebuild_index() -> list[dict]:
    items = []
    for f in sorted(PUZ.glob("*.json")):
        if f.name == "index.json":
            continue
        p = json.loads(f.read_text())
        items.append({"id": p["id"], "kind": p["kind"], "title": p["title"], "date": p["date"],
                      "difficulty": p.get("difficulty", ""),
                      "size": f"{p['rows']}x{p['cols']}" if "rows" in p else ""})
    order = {"daily": 0, "mini": 1, "counterpoint": 2, "steel": 3}
    items.sort(key=lambda x: (x["date"], -order.get(x["kind"], 9)), reverse=True)
    (PUZ / "index.json").write_text(json.dumps(items, indent=1))
    # recently used entries, for `xwf fill --exclude`
    used = sorted({e["answer"] for f in PUZ.glob("*.json") if f.name != "index.json"
                   for e in json.loads(f.read_text()).get("entries", []) if len(e["answer"]) >= 5})
    (ROOT_DIR / "data" / "used_entries.txt").write_text("\n".join(used) + "\n")
    return items


def main() -> None:
    ap = argparse.ArgumentParser()
    sub = ap.add_subparsers(dest="cmd", required=True)
    b = sub.add_parser("build")
    b.add_argument("src")
    sub.add_parser("index")
    a = ap.parse_args()
    if a.cmd == "build":
        p = build(Path(a.src))
        print(f"built {p['id']}: {p['stats']}")
    else:
        print(f"{len(rebuild_index())} puzzles indexed")


if __name__ == "__main__":
    sys.exit(main())
