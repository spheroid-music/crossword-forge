# crossword-forge

A personal crossword construction kit plus a Gruvbox solving app. It makes themed
15×15 dailies and 5×5 minis.

```
engine/      Rust: autofill (CSP + arc consistency + dom/wdeg + undo trail),
             pattern designer (simulated annealing scored by fillability),
             word search, grid checks.     → binary: engine/target/release/xwf
forge/       Python glue: puzzle assembly/validation, .ipuz export, archive index,
             local refill (refine.py), multi-pattern ranking (pick.py)
app/         Solver app: index.html (crossword: rebus, pencil, check/reveal, timer,
             touch keyboard, archive, notes) + games.js (Fux + Steel tabs) +
             cpt-core.js (counterpoint checker). scripts/build_app.py → build/index.html
games/       Rust: daily species-counterpoint generator/solver/checker (Fux strict)
             and pedal-steel E9 voicing enumerator → binary games/target/release/dailies
data/        Word lists (personal.dict, overrides.dict, blocklist.txt),
             used_entries.txt (auto), build/ (fetched lists, gitignored)
puzzles/     Built puzzles (*.json), sources (src/), exports (ipuz/)
docs/        Clue style guide, theme idea bank
```

## Quick start
```bash
scripts/setup.sh
X=engine/target/release/xwf
$X search 'B?SS??N' --min 50            # pattern lookup
$X check grid.txt                        # NYT-style legality
$X domains grid.txt                      # which slots are tight
$X design base.txt --test-fill 10        # black squares around a theme
$X fill grid.txt --seconds 30 --want 10  # autofill, JSON out
python3 -m forge.puzzle build puzzles/src/2026-11-29.json
```

### Grid text format
`#` black · `-` empty · `A`–`Z` fixed letter · `[BASS]` rebus square.

### How the filler works
Each slot's candidates are a bitset over a score-sorted lexicon. Choosing a word
triggers AC-3 propagation: for every crossing, compute the letters still possible
in the shared square and prune the other slot. Variable choice is dom/wdeg
(fewest candidates, weighted by past failures). Value choice is score plus a
one-step lookahead. Backtracking uses an undo trail rather than copying state,
with Luby restarts across all CPU cores.

Word list: [Crossword Nexus collaborative list](https://github.com/Crossword-Nexus/collaborative-word-list)
(scores 0–100), merged with the personal list.
