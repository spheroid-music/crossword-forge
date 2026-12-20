# crossword-forge: instructions for Claude

Izzy's personal crossword factory. When Izzy asks for "today's crossword" (or a mini),
follow this file. Izzy solves in the app on GitHub Pages; **never show answers in chat**.

## Facts you need
- **Canonical app = GitHub Pages** (Izzy, 2026-12-14): https://spheroid-music.github.io/sales-panel/ (repo
  `spheroid-music/sales-panel`, public, served from `main` / root; she runs it from her iPhone home screen).
  **Publish = `python3 scripts/build_app.py` then `scripts/deploy_pages.sh`** (copies `build/index.html` plus
  home-screen tags, every `puzzles/*.json` and `puzzles/lv/*.json`, and `pwa/`, into the clone at `../sales-panel`
  and pushes). In a new session: add_repo `spheroid-music/sales-panel` with push access and clone it to
  `/home/claude/sales-panel` first. `index.html` is made by `build_app.py`, which inlines `app/cpt-core.js`,
  `app/poly-core.js`, `app/cpt-ui.js`, `app/steel-ui.js` into `app/index.html`. The app only shows puzzles dated on or
  before the viewer's today.
- The old claude.ai artifact (slug `76aa53ef-ac16-45fc-95bd-d566b1f2ae10`, "Sales Panel") is retired: no longer
  updated (Izzy: "the github version can be canonical now"). It lost progress because Safari wipes third-party
  iframe storage when the browser quits.
- **Sales Panel skin** (Izzy, 2026-12-12, always on): she studies at her retail job, so the app is dressed as a plain
  light-grey sales tablet app: artifact + page title "Sales Panel", Source Sans 3, left icon rail (`#rail`: search =
  Crossword, cart = Counterpoint, dolly = Steel, card = `#archive-xw`, chart = `#archive-cpt`, ? = Settings,
  home = Crossword, exit = decoy). The exit icon shows `#decoy`, a fake generic "Search" screen (no real company name
  or logo); the same icon on the decoy's rail brings the app back. The header shows the view as Search / Orders /
  Inventory / History (`railSync` in `showView`); the old header tabs are hidden but still drive navigation.
  Round 2 (same day, from a second photo): header ⊖ (`#fold`) folds the whole view down to its totals bar;
  `#cartid` shows a fake cart number from the puzzle id/date/level; each view ends in a dark totals bar (`.tbar`,
  stats written as money by `tbarSync`, polled every 400 ms: crossword Items/Words/Open/TOTAL = timer, counterpoint
  Line/Errors/Notes/TOTAL = levels solved today via `CPV.solvedCount()`, steel Fret/Found/Left/TOTAL); checker
  issues read as red form helper text; the decoy is a full blank cart page with generic labels only.
  Gruvbox palette is in git history before 2026-12-12.
- **Phones** (Izzy, 2026-12-14; she chose a bottom tab bar): `phoneSync()` sets `body.phone` (touch and
  min(innerWidth, screen.width) ≤ 600) and `body.chrome-b` (only Settings → "Extra space at the bottom" = on, `S.chromeb`; it
  was automatic on iPhones until Izzy's screenshot showed claude.ai already keeps the frame above Safari's toolbar, so
  it only wasted space): `--chromeb` lifts the bottom bars. Izzy's real frame is about 393x572 (claude.ai header above,
  toolbar below): check there (`ls` floor 6.2 so a 4-voice system fits). Arrow glyphs carry U+FE0E so iOS doesn't
  draw them as emoji. On phones the rail is a bottom tab bar, the screen stops above it, and a
  view that doesn't fit scrolls with its totals bar pinned (`.tbar` sticky) instead of shrinking: the crossword grid is
  sized by width, steel strings keep 240px. Counterpoint stays a fixed screen with the score on ONE line (Izzy, 2026-12-14: scrolling
  a stack of systems "kinda sucks"): `layout` returns `g.one`, size from the box height (`ls` 4.6-10), each bar a
  third of the box width; `SCORE.reveal` slides it so the current bar sits in the middle with the bars before and
  after it (the cursor while editing, the playhead while playing). `SCORE.mini` draws the minimap under it (`#cp-mini`:
  every voice's contour, the edited voice in blue, a box for the view; tap/drag to move), and a ResizeObserver
  redraws (`SCORE._redraw`) when rows above the box come and go. Slimmer keypad; key line and voice buttons share a row.
  **Lissajous scope** (`SCOPE`, Izzy, 2026-12-14): lowest written pitch on x, every other voice summed on y. During
  playback (Izzy's design): every voice has a SILENT SINE TWIN running in parallel, with exactly its pitch moves
  (`AU.sing`: the same frequency automation via `FQ()`, incl. glides, plus the vibrato LFO `dep` and the choir bend
  `bus` on its detune; `AU.tone`: same pitch and bend), but no vowel, breath or room. Twins feed only the scope taps
  (`AU.tap(v)` -> `AU.taps`: per voice a split into an x gain and a y gain, switched at every onset so the lowest
  WRITTEN pitch sounding is x; an unwritten bass leaves e.g. tenor vs alto+soprano) -> `AU.scopeX` / `AU.scopeY`
  analysers -> a silent gain into the destination. So the scope moves in real time with the tuning, vibrato and glides
  but draws clean figures. (Analysing the real singer audio drew a scribble: the "ah" is mostly formant overtones;
  low-passing it was the step before this.) Per-axis auto gain. Editing or paused (Izzy kept it): an IDEALIZED, still
  preview of the sonority at the cursor (Izzy): sines in pure tuning, each written note at `AU.ratio` (5-limit, by
  spelling) to the lowest written note (`SCOPE.set` gets the editor's `passage(0)`). Play timers call `SCOPE.at`, stop
  calls `SCOPE.back`. Placement: phones = beside the minimap (`.cp-minirow`); wider screens = `#cp-scope-slot`, a
  square right of the note keys (`SCOPE.place` moves the one canvas). Tap to cover the score box (`body.scope-big`).
  **Score video** (`VIDEO`, Izzy 2026-12-15, "for when I'm proud of my work"; ⋯ → Make a video, both editors' `cmd('video')`):
  plays from the top once and records a 1080x1920 canvas + exactly what you hear (`AU.final` -> MediaStreamDestination)
  with MediaRecorder: H.264 MP4 where possible (Safari), else WebM (plain 'video/mp4' last: Chrome records VP9 in it).
  Izzy's choices: vertical 9:16, clean engraving (white, no selection/marks/interval rows: `pairs: []`), the MUSIC
  vertically centred (her correction: the scope is "an afterthought"), a small Lissajous (r 110 px, `SCOPE.paint`)
  under it. The one-line score (`SCORE.layout(.., {one:true})`) is serialized to an SVG image once (CSS vars swapped for
  `VIDEO.PAL`, fonts inlined as data URLs: an SVG drawn as an image can't see the page's fonts or stylesheet) and
  slides so the playhead sits 40% across. Overlay shows the live canvas, then Save / Share (navigator.share files).
  **Fonts**: Noto Music now ships with the app (`pwa/noto-music-*.woff2`, Source Sans 3 400/600 too, OFL in
  `pwa/fonts-OFL.txt`, from npm @fontsource; `build_app.py` copies them next to build/index.html) instead of Google
  Fonts, so the app and the video draw the same glyphs. Clefs placed from measured metrics (𝄞 4.0 ls at top+3.9 ls,
  𝄢 4.25 ls at top+3.73 ls; the bass clef used to sit a space above its staff), `leftU` 4.7.
  The ⋯ menu sits in the dark totals bar: `.tbar .drop` resets its text colour (it inherited near-white, unreadable).
  `boxSize` no longer floors the height at 150 on phones (that clipped 4-voice scores).
  Not done: the clef scrolls away with bar 1 (a pinned clef was an idea, not asked for). Check with
  screenshots at 375x812 and 390x640 (chrome-b on). **Standalone home-screen version** (Izzy, 2026-12-14): inside claude.ai the app is a
  third-party iframe and Safari keeps third-party localStorage AND IndexedDB only until the browser quits (and
  home-screen bookmarks of claude.ai lose cross-origin storage too), so progress vanished. Fix: the same build served
  first-party from GitHub Pages, repo `spheroid-music/sales-panel` (public; puzzle answers are public there, Izzy OK'd
  it). `scripts/deploy_pages.sh` copies index.html (+ manifest/icon tags), all puzzle JSON and `pwa/` (manifest,
  icons from `scripts/make_pwa_icons.py`) and pushes. It is the only publish step now. This session type
  can't create repos or change Pages settings (both API paths are blocked): Izzy created the repo and switched on Pages (Settings → Pages → Deploy from a branch, main, / root). Clone it to ../sales-panel (add_repo with push access); the script pushes there.
  Home-screen apps don't share storage with Safari: progress moves via the backup code.
- Tabs (2026-11-30 nav overhaul): Crossword (Daily | Mini switch `#seg-*`, calendar → `#archive-xw`) ·
  Counterpoint (the 40-level ladder: `‹ title ›` level bar with group dots, tap the title for the level map;
  Play · Check · Next + ⋯ menu with Clear / Model answer / Rules / Past days; `CPV.select(i)` jumps levels) ·
  Steel (calendar → `#archive-steel`). The archive is filtered: `#archive-xw|cpt|steel`. Old hashes still route.
  Progress is per-device localStorage (Izzy chose no sync), mirrored to IndexedDB (`MIRROR`,
  `guard()` restores whichever copy survives) plus a backup code in Settings (`xwf1.` + base64url
  gzip JSON of all `xw-*` keys). Account sync via the `db` capability needs public sharing off,
  and Izzy keeps the app public so she can open it on her work tablet (2026-11-30).
- Preferences: themed 15x15 at **Thursday-ish** difficulty (tricky theme: rebus, letter play,
  hidden words, etc.). "Seasoned" personal mix: themes often nod to Izzy's world
  (jazz, guitar and pedal steel, Monk/Mingus/Frisell, Ligeti/Stravinsky/Ives, Linux/Hyprland,
  JRPGs, Factorio/Dwarf Fortress, philosophy), with broad-culture fill that teaches something.
  Every puzzle gets constructor notes with 3-5 "things worth knowing".
- Izzy knows more than you about jazz and guitar. Clue those topics accurately and respectfully.
  Diminished scale = whole-half by default.
- Code style: performance-heavy work goes in **Rust** (`engine/`); Python is glue only.

- `docs/counterpoint-handbook.md`: the counterpoint decisions, rulings and lessons in one place (for new projects).

## Session setup (about 1 minute)
```bash
scripts/setup.sh          # fetches the Nexus word list, builds the Rust engine
```

## Making a daily (target: under 30 minutes)
**Build silently.** Izzy reads the chat while you work: never write theme ideas, themer entries,
fill words or the mechanism in chat or progress messages (tool calls are fine). Say only
"picking a theme", "filling", "clueing" and so on. Spoiling one costs the whole theme.

1. **Theme.** Pick or invent one (see `docs/theme-ideas.md`; strike it when used). Check
   `data/used_entries.txt` so themers don't repeat. Find entries with
   `engine/target/release/xwf search 'PATTERN?'`.
2. **Layout lessons** (learned the hard way on #1):
   - Themers on 0-indexed rows 3/7/11 (12-13 long) or 2/4/7/10/12 can work. Five long
     themers on alternating rows (3,5,7,9,11) is usually unfillable.
   - A theme row next to the edge (rows 1-2) forces 2-letter runs at its blacks. In practice
     10-letter themers on rows 2/12 came out unviable every time (2026-11-30).
   - Leave at least 3 open squares (or fill with `#`) after a themer: `RAISETHEHAIR#--` makes a
     2-letter slot and `design` silently reports 0 viable. Use `###` padding instead.
   - Rebus squares need friendly crossings: put them where the crossing slot is free of
     other theme letters (edge columns, corners). Use `xwf domains` to see tight slots.
3. **Design the black squares:** write the theme into `work/<id>_base.txt` (grid format in
   `engine/src/grid.rs`), then
   `xwf design work/<id>_base.txt --iters 12000 --runs 4 --max-run 6 --min-words 74 --test-fill 12 --test-top 8 > work/d.json`
4. **Fill and rank:** `python3 -m forge.pick work/d.json --seconds 25 --want 40`
   (ranks by substring dupes, then entries scoring under 60, then average).
   Non-dictionary theme entries (letter-dropped phrases etc.): put them in a small
   `work/<id>/theme.dict` (`ENTRY;100`) and pass `--list data/build/nexus.dict --list
   data/wordlists/personal.dict --list work/<id>/theme.dict` to `xwf`, or set
   `XWF_LISTS=a:b:c` for the Python tools. `xwf fill --exclude file` bans weak entries.
   Bonus puzzles on a day that already has one use ids like `<date>-b` / `<date>-mini-b`.
5. **Polish:** rip out weak areas and refill them:
   `python3 -m forge.refine work/grid.txt --box r0-r1,c0-c1 --keep <theme slot ids>`,
   or `forge/surgery.py` helpers with fixed letters. Bury junk via
   `data/wordlists/overrides.dict` (score 20) or `blocklist.txt`.
6. **Clue it** in `puzzles/src/<id>.json` (see `docs/clue-style.md`). Mix about 30% easy,
   50% medium, 20% hard; aim for 6-10 "?" wordplay clues; no answer word inside its own
   clue; cross-references as "17-Across".
7. **Build:** `python3 -m forge.puzzle build puzzles/src/<id>.json` (validates, writes app
   JSON plus `.ipuz`, updates the index and used-entries list).
8. **Verify:** `python3 scripts/playtest.py <id> <id>-mini` (Playwright; types every answer and expects
   the Solved modal; serve the repo root on :8765 first), or at least open the JSON
   and check every answer against its clue for facts.
9. **Publish** (`scripts/deploy_pages.sh`) and commit/push crossword-forge to `main`.

## Mini (5x5)
`xwf fill` on a 5x5 template (`#---#` corners or open) with `--min-score 60 --want 60`,
pick the liveliest fill, clue it lightly (a jazz nod is welcome), and build with `kind: "mini"`.

## Counterpoint ladder (Fux tab)
40 levels shown in order each day (Izzy chose "daily/endless puzzles for everything, presented in
order", both Fux 3-4 voice and Bach-chorale SATB, rule-graded fugue pieces, load-as-you-go):
species 1-5 · invertible at 8ve/10th/12th (`cpt.rs` `inv`) · 3v and 4v, each species I-V in one voice
(`PVoice.species` gates the Fux line rules; species 5 = florid, rhythm chosen in the app, stored in `s.fr`) · canons
(octave, fifth, florid, inversion, augmentation: leader's first bar given (`lock`), leader rhythm `free`
with dotted values; the app re-derives the follower from `canon` {m, aug, coda}) · figured bass (triads;
7ths + cadential 6/4) · chorale harmonization · **Toward Bach** (`toward_bach`): diminution (`dim`: decorate
a chord-tone frame, `Cfg.frame`/`frame_v`, drawn as grey ghost whole notes) and harmonic counterpoint (`hc` one
triad a bar, `hc7` two chords a bar with sevenths). `Cfg.chords` turns on harmonic mode: upper voices' dissonance
is judged against the chord (passing, neighbor, appoggiatura, escape, anticipation, suspension; rules `nct`,
`susp`, `7th-res`, `frame`), arpeggios skip leap rules, eighths go anywhere (`RHY.setFree8`), and the solver drops
its figured-chord pitch filter. Models: best of 14 solves by `line_shape` (steps vs leaps, NCTs, no noodling) · fugue: answer, invertible countersubject, exposition,
link, sequential / modulating / invertible episodes (sequences = `Copy` of the model bar per step), middle
entry, stretto hunt, pedal point + stretto (`PVoice.pedal` window), and the **weekly fugue** (`proj`):
seven sections, one unlocked per day Monday to Sunday (week 0 = 2026-11-30; bank item = week % N);
each section's bar 0 is the previous section's last bar, replaced in the app by Izzy's own once written.
- Subjects: `levels.rs` `subject()` (template generator: head, sequenced Fortspinnung, cadence) and
  `real_subject()` (Bach WTC, duple meter, from `games/data/subjects.json`, built by
  `scripts/import_subjects.py` from bjvanderweij/wtc-fugue-subjects). Real subjects only go where the
  user doesn't write the answer (cs, episodes, mid, str, pedal): my tonal-answer rule can differ from Bach's.
- Tonal answers: `clean_mutation` keeps only subjects whose mutation falls on a leap (a step would collapse
  to a unison or move the mutation, which textbooks disagree on). Used by `ans` and `expo_build` (so `expo`, `proj`).
- Countersubject level: free rhythm from a blank start (model keeps `complement()`), `Cfg.indep` = [yours, subject]:
  a bar of 3+ attacks identical to the subject's is a `lockstep` style note. Expo/proj countersubjects still fixed.
- Bach-style free lines (`bach` in PLV: harmonic levels + `Cfg.indep` + `Cfg.free`, i.e. canons too): eighths anywhere and any run of opening
  rests (`RHY.setLead`, rest key writes the chosen value at the cursor), and ties from any note ending at the barline
  (tied part = same value). Any value (whole … eighth, dotted) at any eighth, split into tied notes across barlines
  (`RHY.span`), rests anywhere, whole-note key; value keys pick the plain value (the dot isn't sticky).
  Fux levels keep one half/quarter rest and half-note ties. Tie key also acts on the note
  just before the cursor (`RHY.tieTarget`), so "type, then tie" works.
- Staff taps in PLV only pick a voice with something to write in the tapped bar; otherwise the bar becomes a
  listen point (`listen`), where Play starts (the canon's given opening, a follower's copied bars).
- Invertible levels (`cfg.inv`: cs, invep) get a `⇅ Inverted` chip in PLV: a read-only view (`flipped()`) with your
  line moved by `inv` to the other side, checked and playable as the inversion check hears it.
- **Styles** (2026-11-30 audit; Izzy chose canons = Bach, accents ≤ quarter, chromatic passing + leading tones):
  Fux strict (modal: species, invertible, 3v/4v) · Bach chorale (block) · harmonic counterpoint (`Cfg.chords`) ·
  Bach free style (`Cfg.free`: canons, fugue, Toward Bach; set in `random_key`/`real_subject`). Free style: downbeat
  dissonance = suspension or appoggiatura/accented passing tone ≤ quarter resolving by step to a consonance; weak
  beats add escape tones, anticipations, short appoggiaturas, neighbors without penalty; dim 7th/5th/4th and 6ths
  fine, m7 = `leap7` style note, augmented intervals errors; chord outlines (`tertian`) skip leaps/outline; repeats
  free; chromatic passing tones and half-step leading tones. Rules sheet picks the sheet by level group.
- Rules added for fugue: `Cfg.arrive` (tonic chord of a key at time t, reached from its dominant) and
  pedal windows. `DEBUG_PROJ=1` prints why a weekly fugue or pedal puzzle failed.
- Engine: `games/src/poly.rs` (N-voice checker: copies for canons/entries, key regions so the
  answer is judged in the dominant, figures, tonal answers, invertibility) and `levels.rs`
  (generators). Banks: `dailies bank --level all --n 60` writes `puzzles/lv/<id>.json`
  (~2 MB, ~6 min; s2 and inv12 are the slow ones). The app shows bank item
  `(dayIdx*7 + j) % N` (dayIdx from 2026-11-29); species levels use the day's `-cpt.json` for j=0.
  "Next ›" skips puzzles already solved. Progress keys: `xw-lv-<id>-<n>`, `xw-ladder-<date>`.
- Second/third species (two voices): an opening-rest toggle (half / quarter rest) in the rhythm row; Fux allows either
  opening, the daily file's choice is just the default. Unisons stay Fux (first/last bar only; Izzy chose Fux, 2026-12-07).
- Fifth species / florid Fux lines (Izzy, 2026-12-13): a half on beat 3 may tie into a half OR a quarter. The tie key cycles untied -> tied half -> tied quarter -> untied (`RHY.tieCycle`; `lastTie` makes a repeated press act on the tie just made even though the cursor jumped past it). A quarter is never tied forward (sources: Ito's species notes, Brick). Checkers already judge any tied length (suspension = prepared + resolves down by step to the next note), so no parity change.
- Successive-downbeat fifths/octaves (`par-db`, brought in line with Fux by Izzy, 2026-12-13, from Mann's translation): two voices: 2nd species = error unless the line leaps a 4th+ between them (then fine, NO note: Fux says the ear "forgets" the first); 3rd species = fine (Fux raises no objection); florid = a bar of 3+ attacks counts as quarters (fine), otherwise the 2nd-species test; 4th species attack-to-attack = error. Three/four voices (poly): style note only in the 2nd-species short-skip case (Fux: "as the number of voices increases, the rules are to be less rigorously observed"). Both checkers changed, parity 100%.
- Empty sonorities (`empty`, 3+ voices, style note: no third/sixth over the bass on a downbeat): a suspension counts as its resolution (Izzy, 2026-12-13): a tied-over note that makes a 2nd/7th with any voice, or is dissonant with the bass, is replaced by the next note of its voice before the check. Both checkers, parity 100%.
- Modal cadential leading tone (Izzy, 2026-12-19; 3-4 voice Fux levels, both poly checkers, parity 100%): the raised
  ficta leading tone (`fictaLetter`, only allowed on a voice's penultimate note) must step up to the final (`lt-res`,
  error), and only one voice may hold it at once (`double-lt`, error; overlap of the held spans). Found because a
  G♯ → C♯ in A Aeolian (with the bass also on G♯) passed, even in today's 3v2 model. Izzy said NOT to regenerate the
  banks: 108 stored models (3v1-5, 4v1-5, harm) now show these errors under "Model answer" until a regen.
- 9–8 suspensions (Izzy, 2026-12-15): a lone 9–8 above the cantus is FINE (the old `susp98` style note is gone, both
  checkers). Fux lists "the ninth to the octave" among the ligature resolutions and forbids only going from the octave
  to the ninth (strip the ties and it's successive octaves), which is what a chained 9–8 does; the 4th-species
  attack-to-attack octave rule already makes that an error. 7–6 / 4–3 are still the better choices (imperfect resolutions).
- Fourth species (two voices): the tie key unties a beat-3 note (Fux's broken ligature); that bar follows
  second species and each break is a `lig` style note. No downbeat-start option: Fux always opens with a half rest.
  Three/four voices too (Izzy, 2026-12-14): PLV shows the same tie row for a species-4 voice (`ligTarget`, `ligTie`;
  the selected beat-3 note, or the one before a broken bar's downbeat so a second press re-ties). Broken bars live in
  `s.lig[v]` (bar indices); `broke()` turns that bar's opening tie into an attack and shifts the given notes, and
  `s.user[v]` gets a slot spliced in / out. Both poly checkers: no `upbeat-diss` in a broken bar (second species),
  a `lig` style note per break; `parity-poly` now includes random broken bars (100%).
- Parity: `dailies parity --n 4000 && dailies parity-poly && node scripts/parity.mjs` (100%).
- Score layout: fixed system breaks (4 bars, 5 to take in a final bar, 10 = 5 + 5; Izzy asked that
  nothing reflows while editing) and note spacing fixed per exercise.
- Tuning (Settings → Counterpoint tuning, `S.tuning`): default **choir** (Izzy, 2026-12-14; was equal temperament from 2026-12-12); also **adaptive just intonation** (`AU.freqs`): the lowest
  sounding note keeps the key's Pythagorean pitch (`AU.hz`), every other note is pure 5-limit (`AU.JI`) against it at
  its onset; held notes don't retune. Also `equal` and `pyth`, and **choir** (`AU.choir`, Izzy's design, 2026-12-13): (1) a floating least-squares solve of the whole passage (vertical purity by consonance x overlap (dissonances get no target), a Pythagorean melodic pull `mel` = 0.1 (Izzy chose a few cents of chord purity over odd steps like 161c whole tones), strong `hold` on repeated notes so commas become drift instead of common-tone jumps, only the opening bass anchored); (2) the drift d (last bass vs key pitch) is removed by ONE shared `ConstantSourceNode` bend on every oscillator's detune, ramping 0 to -d over the exercise, so every instant keeps the solved ratios and the end comes home. Weights in `AU.CH`. Callers pass the whole passage (earlier notes `mute`, ties into the start `cont`) so a bar tunes the same wherever playback starts. Check with `python3 scripts/playtest_choir.py` (per level: drift, chord error vs pure, step error vs the nearest just/Pythagorean size; `CH='{mel:0.1}'` to try weights). Playback schedules whole passages via `AU.play(list)`.
- Sound (Settings → Counterpoint sound, `S.voice`): default **singers** (`AU.sing`, Izzy 2026-12-13): each voice's legato run is one oscillator (vox wave) through vowel-formant band-passes (`AU.vox`, Peterson & Barney: every voice sings "ah" (Izzy), men's formants below middle C; "oh" banks exist unused), portamento straddling each beat (`VX.glide`, ≤ a quarter of the shorter note), choral vibrato (4.9-5.5 Hz, ±`VX.depth` = 17 cents, fading in from 38% of notes ≥ 0.55 s: choir singers start straight, Mann 2014), a small swell per note and a re-articulation dip. `plain` = the old tones. Humanizing (Izzy, 2026-12-13; she chose a solo singer per part and NO pitch wander or detuned doubles, so the choir tuning stays exactly as solved): per-run formant bank from `AU.FORM` (F1-F3 Peterson & Barney, F4/F5 typical, quieter; a high voice's F1 follows f0 x 1.08 once pitch passes it), brightness low-pass whose cutoff follows the level envelope (`AU.BR`; the fermata also opens it up) (2026-12-13: Izzy said the tenor sounded like a Moog; a fix that stopped the per-note filter sweep and used a steeper glottal-like source (1/k^1.55) was tried and she had it rolled back, so ask before retrying it), vowel-shaped breath noise (`AU.BREATH`, ~-25 dB vs the tone, a steady stream inside the tone only: Izzy had the "h" attacks removed), and a generated stereo cathedral-ish room (`AU.ROOM`: RT60 2.1 s, 22 ms pre-delay, wet 0.14, ~-18 dB vs dry; Izzy had it dialed back from 0.24). Output chain (all in `AU.OUT`): `out` (x1.6) -> gentle glue compressor (-24 dB, knee 12, 3:1, attack 20 ms, release 0.3 s) -> `expr` -> post (x1.3). It used to be x3.6 into 12:1 with a 3 ms attack and x2 after: Izzy heard distortion (gain pumping inside a cycle of a low note, plus a limiter working constantly) and called it ear-fatiguing; she accepted quieter playback. Voices now peak ~0.65-0.8 before the limiter -> peak limiter (waveshaper, exactly linear up to `OUT.knee` = 0.85, then a tanh knee to full scale). Measure pre-limiter levels with `PRE='AU.OUT.limit=false' python3 scripts/render_playback.py` (prints % of samples over 0.5; keep peaks under ~1.0). The room is a POST-compressor send (`revSend`, opened by play() for sung playback, closed by `calm()`) returning into `expr`: fed before the compressor, the tail swelled when the compressor released after a cutoff (Izzy heard it). A breath "h" ahead of the tone hit the idle compressor as a burst; the attacks are gone now. `scripts/render_playback.py` seeds Math.random and takes `PRE=` (js to run first) and `TAG=` for A/B renders (breath level was set by diffing renders with and without it). Endings (both sounds, `AU.RIT`): a ritardando over the last 12 eighths into the final onset (tempo factor 1 + 0.4u², `AU.warp` gives the closed-form clock W and its inverse `AU.timing.at` for the playhead) and a fermata (final slot x1.5) that swells into a clean cutoff (Izzy): the crescendo is on `AU.expr`, a gain AFTER the compressor (which would flatten it); `AU.calm()` resets it on stop. The opening sonority's slot is held 20% long (`RIT.open`, Izzy: "the slightest fermata"; only heard when playing from the top). A final sonority with no third in it (no pair a third or sixth apart), in any number of voices, is held straight, no vibrato (`AU.straightEnd`, Izzy: first two voices, then 3 and 4 on 2026-12-14). Check loudness/clipping with `python3 scripts/render_playback.py` (offline render, RMS/peak, WAVs in `work/`).
- Audio: `AU.get()` wakes a suspended/interrupted context on every gesture and rebuilds a stuck one
  (Izzy had to reload to get sound back on her phone).
  Playtest: `python3 scripts/playtest_ladder.py` seeds every level (today's bank item; `LADDER_DATE=` to override) with its model and expects Correct.
- After changing a rule, regenerate the affected banks (models must still pass), rebuild and run
  `scripts/deploy_pages.sh`.

## Counterpoint + steel games (pre-generated, no daily work needed)
- Rust crate `games/` (binary `dailies`): `dailies gen --from YYYY-MM-DD --days N` writes
  `puzzles/<date>-cpt.json` (five challenges, species 1-5, Fux strict, each proven solvable with a
  stored model answer) and `puzzles/<date>-steel.json` (all 3-string grips of the day's triad).
  Then `python3 -m forge.puzzle index`, build, `scripts/deploy_pages.sh`. **Generated through 2027-01-31**;
  extend before then.
- Izzy's choices: Fux strict rulebook; five challenges a day (one per species); a steel voicing =
  bar fret 0-11 + legal pedal/lever combo + 3 strings sounding exactly the triad, within a
  6-string reach, deduped by (fret, strings, pitches).
- Copedent (Emmons E9, no LKV): A raises 5+10 (B→C#), B raises 3+6 (G#→A), C raises 4 (E→F#)
  and 5 (B→C#), LKL raises 4+8 (E→F), LKR lowers 4+8 (E→D#), RKL raises 1+7 (F#→G), RKR lowers
  2 (D#→D) and 9 (D→C#). A+C never together; P0 (planned: 5 B→C, 6 G#→A#) only alone or with A,
  off by default in the app. *Unconfirmed against her Copedent app: ask Izzy if anything's off.*
- The rule checker exists twice: `games/src/cpt.rs` (generator/solver) and `app/cpt-core.js`
  (live feedback). After changing either, run `games/target/release/dailies parity --n 4000` and
  `node scripts/parity.mjs`; they must agree 100%.
- Rule ids and their Fux sources are listed in the app's Rules sheet. Izzy is the authority: if she
  says a rule is wrong, change both checkers, rerun parity, regenerate future days with `--force`.
