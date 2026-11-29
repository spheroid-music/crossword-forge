# crossword-forge: instructions for Claude

Izzy's personal crossword factory. When Izzy asks for "today's crossword" (or a mini),
follow this file. Izzy solves in the published artifact; **never show answers in chat**.

## Facts you need
- Solver artifact: slug `59a41ba5-664b-44f9-9f1d-859e79e5a5b0`
  (https://claude.ai/artifact/C51zBx9Yshbbu8XLJrCYUF). Files: `index.html` (= `app/index.html`),
  `puzzles/index.json`, `puzzles/<id>.json`. Republish with `publish_files` in **patch** mode,
  sending only the new puzzle JSONs plus `puzzles/index.json` (and `index.html` if the app changed).
- Preferences: themed 15x15 at **Thursday-ish** difficulty (tricky theme: rebus, letter play,
  hidden words, etc.). "Seasoned" personal mix: themes often nod to Izzy's world
  (jazz, guitar and pedal steel, Monk/Mingus/Frisell, Ligeti/Stravinsky/Ives, Linux/Hyprland,
  JRPGs, Factorio/Dwarf Fortress, philosophy), with broad-culture fill that teaches something.
  Every puzzle gets constructor notes with 3-5 "things worth knowing".
- Izzy knows more than you about jazz and guitar. Clue those topics accurately and respectfully.
  Diminished scale = whole-half by default.
- Code style: performance-heavy work goes in **Rust** (`engine/`); Python is glue only.

## Session setup (about 1 minute)
```bash
scripts/setup.sh          # fetches the Nexus word list, builds the Rust engine
```

## Making a daily (target: under 30 minutes)
1. **Theme.** Pick or invent one (see `docs/theme-ideas.md`; strike it when used). Check
   `data/used_entries.txt` so themers don't repeat. Find entries with
   `engine/target/release/xwf search 'PATTERN?'`.
2. **Layout lessons** (learned the hard way on #1):
   - Themers on 0-indexed rows 3/7/11 (12-13 long) or 2/4/7/10/12 can work. Five long
     themers on alternating rows (3,5,7,9,11) is usually unfillable.
   - A theme row next to the edge (rows 1-2) forces 2-letter runs at its blacks.
   - Rebus squares need friendly crossings: put them where the crossing slot is free of
     other theme letters (edge columns, corners). Use `xwf domains` to see tight slots.
3. **Design the black squares:** write the theme into `work/<id>_base.txt` (grid format in
   `engine/src/grid.rs`), then
   `xwf design work/<id>_base.txt --iters 12000 --runs 4 --max-run 6 --min-words 74 --test-fill 12 --test-top 8 > work/d.json`
4. **Fill and rank:** `python3 -m forge.pick work/d.json --seconds 25 --want 40`
   (ranks by substring dupes, then entries scoring under 60, then average).
5. **Polish:** rip out weak areas and refill them:
   `python3 -m forge.refine work/grid.txt --box r0-r1,c0-c1 --keep <theme slot ids>`,
   or `forge/surgery.py` helpers with fixed letters. Bury junk via
   `data/wordlists/overrides.dict` (score 20) or `blocklist.txt`.
6. **Clue it** in `puzzles/src/<id>.json` (see `docs/clue-style.md`). Mix about 30% easy,
   50% medium, 20% hard; aim for 6-10 "?" wordplay clues; no answer word inside its own
   clue; cross-references as "17-Across".
7. **Build:** `python3 -m forge.puzzle build puzzles/src/<id>.json` (validates, writes app
   JSON plus `.ipuz`, updates the index and used-entries list).
8. **Verify:** `scripts/playtest.py` Playwright run (serve the repo root on :8765 first), or at least open the JSON
   and check every answer against its clue for facts.
9. **Publish** (patch) and commit/push to `main`.

## Mini (5x5)
`xwf fill` on a 5x5 template (`#---#` corners or open) with `--min-score 60 --want 60`,
pick the liveliest fill, clue it lightly (a jazz nod is welcome), and build with `kind: "mini"`.

## Ideas parked for later (Izzy asked)
- Daily **species counterpoint** challenge (gamified, Fux-style).
- Daily **pedal steel voicing hunt**: find all voicings of a triad on E9 (Buddy Emmons
  copedent), with a found-X-of-Y counter. Reuse tech from Izzy's Copedent project.
  Ask Izzy about scope before building.
