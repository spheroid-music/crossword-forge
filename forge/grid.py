"""Grid model: parsing, slots, numbering and validation.

Text grid format (one row per line):
    #  or .   black square
    -  or ?   empty white square (to be filled)
    A-Z       fixed letter
    [BASS]    rebus square holding several letters
    lowercase letters are treated like uppercase fixed letters.
Optional per-cell markup lives in the puzzle JSON, not here.
"""
from __future__ import annotations

import re
from dataclasses import dataclass, field
from pathlib import Path

ROOT_DIR = Path(__file__).resolve().parent.parent

BLACK = "#"
EMPTY = ""
_TOKEN = re.compile(r"\[[A-Za-z]+\]|[#.\-?A-Za-z]")


@dataclass
class Slot:
    id: str               # e.g. "17A"
    number: int
    direction: str        # "A" or "D"
    cells: list[tuple[int, int]]

    @property
    def length(self) -> int:
        return len(self.cells)


@dataclass
class Grid:
    rows: int
    cols: int
    cells: list[list[str]]                  # BLACK, EMPTY, or token
    slots: list[Slot] = field(default_factory=list)
    numbers: dict[tuple[int, int], int] = field(default_factory=dict)

    # ---------- construction ----------
    @classmethod
    def parse(cls, text: str) -> "Grid":
        lines = [l.strip() for l in text.strip().splitlines() if l.strip() and not l.strip().startswith(";")]
        cells = []
        for line in lines:
            row = []
            for tok in _TOKEN.findall(line):
                if tok in "#.":
                    row.append(BLACK)
                elif tok in "-?":
                    row.append(EMPTY)
                elif tok.startswith("["):
                    row.append(tok[1:-1].upper())
                else:
                    row.append(tok.upper())
            cells.append(row)
        widths = {len(r) for r in cells}
        if len(widths) != 1:
            raise ValueError(f"ragged grid, row widths {sorted(widths)}")
        g = cls(len(cells), widths.pop(), cells)
        g.index()
        return g

    @classmethod
    def blank(cls, rows: int, cols: int) -> "Grid":
        g = cls(rows, cols, [[EMPTY] * cols for _ in range(rows)])
        g.index()
        return g

    def copy(self) -> "Grid":
        g = Grid(self.rows, self.cols, [r[:] for r in self.cells])
        g.index()
        return g

    def is_black(self, r: int, c: int) -> bool:
        return not (0 <= r < self.rows and 0 <= c < self.cols) or self.cells[r][c] == BLACK

    def index(self) -> None:
        """(Re)compute numbering and slots, standard American style."""
        self.slots, self.numbers = [], {}
        n = 0
        for r in range(self.rows):
            for c in range(self.cols):
                if self.is_black(r, c):
                    continue
                starts_a = self.is_black(r, c - 1) and not self.is_black(r, c + 1)
                starts_d = self.is_black(r - 1, c) and not self.is_black(r + 1, c)
                if not (starts_a or starts_d):
                    continue
                n += 1
                self.numbers[(r, c)] = n
                if starts_a:
                    cc, run = c, []
                    while not self.is_black(r, cc):
                        run.append((r, cc)); cc += 1
                    self.slots.append(Slot(f"{n}A", n, "A", run))
                if starts_d:
                    rr, run = r, []
                    while not self.is_black(rr, c):
                        run.append((rr, c)); rr += 1
                    self.slots.append(Slot(f"{n}D", n, "D", run))

    # ---------- reading ----------
    def slot(self, sid: str) -> Slot:
        return next(s for s in self.slots if s.id == sid)

    def word(self, slot: Slot) -> str:
        return "".join(self.cells[r][c] or "?" for r, c in slot.cells)

    def is_full(self) -> bool:
        return all(v != EMPTY for row in self.cells for v in row)

    def to_text(self) -> str:
        out = []
        for row in self.cells:
            out.append("".join(
                "#" if v == BLACK else "-" if v == EMPTY else v if len(v) == 1 else f"[{v}]"
                for v in row))
        return "\n".join(out)

    def pretty(self) -> str:
        """Fixed-width view; rebus squares shown as lowercase first letter + '*'."""
        out = []
        for row in self.cells:
            out.append(" ".join(
                "█" if v == BLACK else "·" if v == EMPTY else v if len(v) == 1 else v[0].lower()
                for v in row))
        return "\n".join(out)

    # ---------- validation ----------
    def stats(self) -> dict:
        whites = [(r, c) for r in range(self.rows) for c in range(self.cols) if not self.is_black(r, c)]
        lengths = [s.length for s in self.slots]
        return {
            "size": f"{self.rows}x{self.cols}",
            "words": len(self.slots),
            "blacks": self.rows * self.cols - len(whites),
            "avg_len": round(sum(lengths) / max(1, len(lengths)), 2),
            "threes": sum(1 for l in lengths if l == 3),
            "longest": max(lengths, default=0),
        }

    def problems(self, max_words: int = 78, min_len: int = 3, symmetric: bool = True) -> list[str]:
        """Return a list of rule violations (empty list = legal NYT-style grid)."""
        errs = []
        R, C = self.rows, self.cols
        if symmetric:
            for r in range(R):
                for c in range(C):
                    if self.is_black(r, c) != self.is_black(R - 1 - r, C - 1 - c):
                        errs.append(f"asymmetric at {r},{c}")
                        break
                else:
                    continue
                break
        covered_a, covered_d = set(), set()
        for s in self.slots:
            if s.length < min_len:
                errs.append(f"{s.id} too short ({s.length})")
            (covered_a if s.direction == "A" else covered_d).update(s.cells)
        whites = {(r, c) for r in range(R) for c in range(C) if not self.is_black(r, c)}
        unchecked = whites - (covered_a & covered_d)
        if unchecked:
            errs.append(f"unchecked squares: {sorted(unchecked)[:6]}")
        # connectivity
        if whites:
            start = next(iter(whites))
            seen, stack = {start}, [start]
            while stack:
                r, c = stack.pop()
                for nb in ((r + 1, c), (r - 1, c), (r, c + 1), (r, c - 1)):
                    if nb in whites and nb not in seen:
                        seen.add(nb); stack.append(nb)
            if len(seen) != len(whites):
                errs.append("grid is not fully connected")
        if len(self.slots) > max_words:
            errs.append(f"{len(self.slots)} words (max {max_words})")
        return errs
