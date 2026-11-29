"""Local refill: blank part of a finished grid and let the engine re-solve it.

This is how constructors polish: keep the 90% you like, rip out a weak
corner, refill it many ways, pick the best.

    python -m forge.refine work/p.txt --slots 4D 23A --want 20
    python -m forge.refine work/p.txt --box 0-4,0-4
"""
from __future__ import annotations

import argparse

from . import engine
from .grid import EMPTY, Grid


def blank(grid: Grid, slot_ids: list[str] = (), boxes: list[tuple[int, int, int, int]] = (),
          keep: list[str] = ()) -> Grid:
    """Blank slots/boxes, never touching rebus squares or cells of `keep` slots."""
    g = grid.copy()
    theme = {(r, c) for r in range(g.rows) for c in range(g.cols) if len(g.cells[r][c]) > 1}
    for sid in keep:
        theme.update(g.slot(sid).cells)
    for sid in slot_ids:
        for r, c in g.slot(sid).cells:
            if (r, c) not in theme:
                g.cells[r][c] = EMPTY
    for r0, r1, c0, c1 in boxes:
        for r in range(r0, r1 + 1):
            for c in range(c0, c1 + 1):
                if g.cells[r][c] not in ("#",) and (r, c) not in theme:
                    g.cells[r][c] = EMPTY
    g.index()
    return g


def ranked(fills: list[dict], floor: int = 60) -> list[dict]:
    """Fewest sub-`floor` entries first, then highest average."""
    return sorted(fills, key=lambda f: (sum(e["score"] < floor for e in f["entries"]), -f["avg"]))


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("grid")
    ap.add_argument("--slots", nargs="*", default=[])
    ap.add_argument("--box", nargs="*", default=[], help="r0-r1,c0-c1 (inclusive, 0-based)")
    ap.add_argument("--keep", nargs="*", default=[], help="slot ids to protect (theme)")
    ap.add_argument("--want", type=int, default=15)
    ap.add_argument("--seconds", type=float, default=20)
    ap.add_argument("--min-score", type=int, default=50)
    ap.add_argument("--show", type=int, default=5)
    a = ap.parse_args()
    g = Grid.parse(open(a.grid).read())
    boxes = []
    for b in a.box:
        rr, cc = b.split(",")
        boxes.append((*map(int, rr.split("-")), *map(int, cc.split("-"))))
    partial = blank(g, a.slots, boxes, a.keep)
    fills = ranked(engine.fill(partial, seconds=a.seconds, want=a.want, min_score=a.min_score))
    keep = {s.id for s in partial.slots if "?" not in partial.word(s)}
    for f in fills[: a.show]:
        new = [f"{e['answer']}({e['score']})" for e in f["entries"] if e["id"] not in keep]
        print(f"avg {f['avg']:.1f}  " + " ".join(new))
        print(Grid.parse(f["grid"]).pretty(), "\n")


if __name__ == "__main__":
    main()
