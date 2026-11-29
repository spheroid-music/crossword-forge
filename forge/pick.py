"""Fill every pattern from a `xwf design` run many times and rank the results.

Ranking (lower is better): substring dupes, then count of entries scoring
below `--floor`, then negative average score.

    python -m forge.pick work/design.json --seconds 25 --want 40 --top 5
"""
from __future__ import annotations

import argparse
import json

from . import engine
from .grid import Grid


def dupes(entries: list[dict]) -> list[tuple[str, str]]:
    """Pairs where a 4+ letter entry appears inside another entry."""
    words = [e["answer"] for e in entries]
    out = []
    for a in words:
        for b in words:
            if a != b and len(a) >= 4 and a in b:
                out.append((a, b))
    return out


def score(f: dict, floor: int) -> tuple:
    weak = sum(e["score"] < floor for e in f["entries"])
    return (len(dupes(f["entries"])), weak, -f["avg"])


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("design_json")
    ap.add_argument("--seconds", type=float, default=25)
    ap.add_argument("--want", type=int, default=40)
    ap.add_argument("--floor", type=int, default=60)
    ap.add_argument("--top", type=int, default=5)
    ap.add_argument("--out", default="work/picked.json")
    a = ap.parse_args()
    pats = json.load(open(a.design_json))["patterns"]
    pool = []
    for i, p in enumerate(pats):
        fills = engine.fill(p["pattern"], seconds=a.seconds, want=a.want)
        for f in fills:
            f["pattern_index"] = i
        pool += fills
        print(f"pattern {i}: {len(fills)} fills")
    pool.sort(key=lambda f: score(f, a.floor))
    json.dump(pool[: a.top * 4], open(a.out, "w"), indent=1)
    for f in pool[: a.top]:
        weak = [f"{e['answer']}({e['score']})" for e in f["entries"] if e["score"] < a.floor]
        print(f"\n#p{f['pattern_index']} avg {f['avg']:.1f} dupes {dupes(f['entries'])} weak {len(weak)}: {' '.join(weak)}")
        print(Grid.parse(f["grid"]).pretty())


if __name__ == "__main__":
    main()
