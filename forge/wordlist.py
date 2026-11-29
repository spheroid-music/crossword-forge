"""Word bank: loading, merging and querying scored crossword word lists.

Format of every list (the de-facto standard used by Crossfire, Ingrid, etc.):
    ENTRY;SCORE        # optional comment
ENTRY is normalised to A-Z only; SCORE is 0-100 (50 = acceptable, 60+ = good).

Sources, merged in order (later sources override earlier ones):
    1. data/build/nexus.dict     Crossword Nexus collaborative list (fetched)
    2. data/wordlists/personal.dict   Izzy-themed entries (committed)
    3. data/wordlists/overrides.dict  manual score fixes (committed)
    minus data/wordlists/blocklist.txt
"""
from __future__ import annotations

import pickle
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DATA = ROOT / "data"
BUILD = DATA / "build"
LISTS = DATA / "wordlists"

_NON_ALPHA = re.compile(r"[^A-Z]")


def normalise(entry: str) -> str:
    return _NON_ALPHA.sub("", entry.upper())


def read_dict(path: Path) -> dict[str, int]:
    """Read a WORD;SCORE file. Missing score defaults to 50."""
    out: dict[str, int] = {}
    if not path.exists():
        return out
    with open(path, encoding="utf-8", errors="replace") as fh:
        for line in fh:
            line = line.split("#", 1)[0].strip()
            if not line:
                continue
            word, _, score = line.partition(";")
            w = normalise(word)
            if len(w) < 2:
                continue
            try:
                s = int(score) if score.strip() else 50
            except ValueError:
                continue
            # keep the best score if an entry appears twice in one file
            if s > out.get(w, -1):
                out[w] = s
    return out


def read_blocklist(path: Path) -> set[str]:
    if not path.exists():
        return set()
    with open(path, encoding="utf-8") as fh:
        return {normalise(l.split("#", 1)[0]) for l in fh if normalise(l.split("#", 1)[0])}


def build_master(personal_boost: int = 0) -> dict[str, int]:
    words = read_dict(BUILD / "nexus.dict")
    for w, s in read_dict(LISTS / "personal.dict").items():
        words[w] = max(words.get(w, 0), s + personal_boost)
    words.update(read_dict(LISTS / "overrides.dict"))
    for w in read_blocklist(LISTS / "blocklist.txt"):
        words.pop(w, None)
    return words


def load_master(rebuild: bool = False) -> dict[str, int]:
    """Cached master list (pickle in data/build, rebuilt when sources change)."""
    cache = BUILD / "master.pkl"
    sources = [BUILD / "nexus.dict", LISTS / "personal.dict",
               LISTS / "overrides.dict", LISTS / "blocklist.txt"]
    newest = max((p.stat().st_mtime for p in sources if p.exists()), default=0)
    if not rebuild and cache.exists() and cache.stat().st_mtime >= newest:
        with open(cache, "rb") as fh:
            return pickle.load(fh)
    words = build_master()
    BUILD.mkdir(parents=True, exist_ok=True)
    with open(cache, "wb") as fh:
        pickle.dump(words, fh, protocol=pickle.HIGHEST_PROTOCOL)
    return words


def search(words: dict[str, int], pattern: str, min_score: int = 0, limit: int = 50):
    """Regex-ish pattern search: '?' or '.' = any letter, e.g. 'B?SS??N'."""
    pat = pattern.upper().replace("?", ".")
    rx = re.compile("^" + pat + "$")
    hits = [(s, w) for w, s in words.items() if s >= min_score and rx.match(w)]
    hits.sort(key=lambda t: (-t[0], t[1]))
    return hits[:limit]


def used_words() -> dict[str, list[str]]:
    """Entries already used in archived puzzles -> list of puzzle ids (avoid repeats)."""
    import json
    out: dict[str, list[str]] = {}
    for p in sorted((ROOT / "puzzles").glob("*.json")):
        if p.name == "index.json":
            continue
        data = json.loads(p.read_text())
        for e in data.get("entries", []):
            out.setdefault(e["answer"], []).append(data["id"])
    return out
