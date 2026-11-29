"""Thin Python wrapper around the Rust engine (`xwf`).

All heavy lifting (autofill, pattern design, word search) happens in Rust;
this module just shells out and parses JSON, so notebooks and scripts can
drive the engine comfortably.
"""
from __future__ import annotations

import json
import os
import subprocess
from pathlib import Path

from .grid import ROOT_DIR, Grid

XWF = ROOT_DIR / "engine" / "target" / "release" / "xwf"


def ensure_built() -> Path:
    if not XWF.exists():
        subprocess.run(["cargo", "build", "--release"], cwd=ROOT_DIR / "engine", check=True)
    return XWF


def _run(args: list[str], quiet: bool = True) -> str:
    ensure_built()
    # XWF_LISTS="a.dict:b.dict" replaces the default word lists (e.g. to add a puzzle's
    # non-dictionary theme entries such as letter-dropped phrases).
    extra = os.environ.get("XWF_LISTS")
    if extra and args[0] in ("fill", "design", "domains"):
        for l in extra.split(":"):
            args += ["--list", l]
    res = subprocess.run([str(XWF), *args], cwd=ROOT_DIR, capture_output=True, text=True)
    if res.returncode != 0:
        raise RuntimeError(res.stderr.strip())
    if not quiet:
        print(res.stderr.strip())
    return res.stdout


def _tmp(grid: Grid | str) -> Path:
    p = ROOT_DIR / "work" / "_engine_input.txt"
    p.parent.mkdir(exist_ok=True)
    p.write_text(grid if isinstance(grid, str) else grid.to_text())
    return p


def fill(grid: Grid | str, seconds: float = 30, want: int = 5, min_score: int = 50,
         seed: int = 1, exclude: Path | None = None, quiet: bool = True) -> list[dict]:
    args = ["fill", str(_tmp(grid)), "--seconds", str(seconds), "--want", str(want),
            "--min-score", str(min_score), "--seed", str(seed)]
    if exclude:
        args += ["--exclude", str(exclude)]
    return json.loads(_run(args, quiet))["fills"]


def design(grid: Grid | str, iters: int = 6000, runs: int = 2, max_run: int = 7,
           min_words: int = 72, test_fill: float = 10, test_top: int = 3, quiet: bool = False) -> list[dict]:
    args = ["design", str(_tmp(grid)), "--iters", str(iters), "--runs", str(runs), "--max-run", str(max_run),
            "--min-words", str(min_words), "--test-fill", str(test_fill), "--test-top", str(test_top)]
    return json.loads(_run(args, quiet))["patterns"]


def search(pattern: str, min_score: int = 0, limit: int = 40) -> list[tuple[int, str]]:
    out = _run(["search", pattern, "--min", str(min_score), "--limit", str(limit)])
    return [(int(l.split()[0]), l.split()[1]) for l in out.splitlines() if l.strip()]


def domains(grid: Grid | str, show: int = 15, min_score: int = 50) -> str:
    return _run(["domains", str(_tmp(grid)), "--show", str(show), "--min-score", str(min_score)])
