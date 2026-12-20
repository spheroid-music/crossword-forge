# Counterpoint handbook: decisions, rules and lessons from crossword-forge

For a fresh Claude starting a project that touches counterpoint. Written 2026-12-14 from the
crossword-forge / "Sales Panel" project (repo `spheroid-music/crossword-forge`, app on GitHub Pages
at `spheroid-music/sales-panel`). Everything here was either decided by Izzy or learned the hard way.

## 0. Working with Izzy on music

- **Izzy is the authority** on the rules. She's a jazz-school graduate studying species counterpoint
  with a professor. When she says a rule is wrong, change it, and do it everywhere the rule exists.
  Push back only on clear factual errors, and bring sources when you do.
- **Don't state "common practice" from memory.** Once I called a fourth-species variant "a common
  classroom variant" without checking. She asked for sources, and it turned out to be a minority option
  (see §2.4). Search first, cite real handouts and textbooks, and say which sources you couldn't check.
- She likes being asked before big changes (offer 2-4 concrete options), and short educational takeaways.
- Default rulebook: **Fux, strict** (Mann's translation, *The Study of Counterpoint*), modal, unless a
  level says otherwise. Diminished scale = whole-half by default.

## 1. The style families (pick one per exercise and say which)

| Style | Used for | Gist |
|---|---|---|
| Fux strict | species 1-5, invertible, 3 and 4 voices | modal, consonance rules by species |
| Bach chorale | chorale harmonization, figured bass | block four-part writing |
| Harmonic counterpoint | "Toward Bach" levels | upper voices' dissonance judged against a given chord (passing, neighbor, appoggiatura, escape, anticipation, suspension) |
| Bach free style | canons, fugue, "Toward Bach" | see §2.6 |

Izzy chose (2026-11-30): canons are judged as Bach free style, accented dissonances can be at most a
quarter long, and chromatic passing tones and half-step leading tones are allowed.

## 2. Music-theory rulings (all live in the app)

### 2.1 Openings and unisons
- Second and third species (two voices): the line may open after a half/quarter rest OR on the
  downbeat (Fux allows either). It's a toggle; the puzzle's choice is only the default.
- Unisons follow Fux: first and last bar only (Izzy chose Fux, 2026-12-07).

### 2.2 Successive-downbeat fifths/octaves (`par-db`), from Mann's Fux
- Two voices, second species: an error, UNLESS the moving line leaps a 4th or more between the two
  downbeats. Then it's fine with no note at all (Fux: the ear "forgets" the first).
- Third species: fine (Fux raises no objection).
- Florid: a bar with 3+ attacks counts as quarters (fine); otherwise use the second-species test.
- Fourth species, attack to attack: an error.
- Three or four voices: only a style note, and only in the second-species short-skip case. Fux: "as
  the number of voices increases, the rules are to be less rigorously observed."

### 2.3 Empty sonorities (3+ voices)
- A style note for a downbeat with no third or sixth over the bass.
- **A suspension counts as its resolution** (Izzy, 2026-12-13): a tied-over note that makes a 2nd/7th
  with any voice, or a dissonance with the bass, is replaced by the next note of its voice before the
  check. A 4-3 suspension over an open fifth is not "empty".

### 2.3b The modal leading tone (musica ficta)
- In modal levels the raised leading tone is ficta: it exists only to lead up into the final, so it must step up to
  the final, and only one voice may carry it at the cadence (no doubled leading tone). The raised 6th just before it
  in Aeolian (F♯ → G♯ → A) is the one other allowed alteration. A G♯ leaping to C♯ in A Aeolian slipped through
  the checkers once, into model answers too (fixed 2026-12-19).

### 2.4 Fourth species
- Always opens with a half rest (Fux). Researched 2026-12-14: Open Music Theory, Brick (Stevens),
  Rothfarb (UCSB), Ito (CMU) and Hutchinson all require the rest. Only one handout found (Feurzeig,
  UVM) allows a downbeat half note and then the tie chain. Izzy's professor allows it, but Izzy
  decided not to add it.
- **Breaking the chain** (Fux's broken ligature): allowed when no tie works. The tie key unties a
  beat-3 note, that bar follows second species (no upbeat-dissonance error there), and each break
  costs a `lig` style note. Two voices first; three and four voices added 2026-12-14.
- **9–8 suspensions are fine** (Izzy, 2026-12-15). Fux (Mann) lists the ninth resolving to the octave among the
  ligatures and forbids only moving from an octave into a ninth, i.e. chained 9–8s (hidden successive octaves).
  7–6 and 4–3 are preferred because they resolve to imperfect consonances, an aim, not a rule. Some textbooks
  (Hutchinson, Feurzeig) ban 9–8 outright; Ito says "sparingly, never chained".
- Upper-voice 2nds in fourth species stay errors. The 4th/tritone exception (Magnuson, Benjamin)
  doesn't extend to 2nds/7ths.

### 2.5 Fifth species / florid
- A half note on beat 3 may tie into a half OR a quarter (Izzy, 2026-12-13). A quarter is never
  tied forward (Ito's species notes, Brick). The tie key cycles: untied → tied half → tied quarter → untied.
- Eighths go on the 2nd or 4th quarter only.
- A suspension = prepared, then resolves down by step to the next note (any tied length).

### 2.6 Bach free style (canons, fugue)
- Downbeat dissonance = a suspension, or an appoggiatura / accented passing tone of at most a quarter,
  resolving by step to a consonance.
- Weak beats also allow escape tones, anticipations, short appoggiaturas and neighbors, with no penalty.
- Diminished 7ths/5ths/4ths and sixths are fine melodically. A minor-7th leap is a style note.
  Augmented intervals are errors. Chord outlines skip the leap/outline rules. Repeated notes are fine.
- Rejected (researched): a C♯ chromatic passing note in an Aeolian penultimate bar. No support found
  (Jeppesen leans against it), so it stays an error in Fux levels.

### 2.7 Fugue specifics
- Tonal answers: only use subjects whose tonal mutation falls on a leap. On a step it collapses to a
  unison or moves the mutation, and textbooks disagree about those cases.
- Real Bach subjects (WTC, from `bjvanderweij/wtc-fugue-subjects`) are only used where the user
  doesn't write the answer, because our tonal-answer rule can differ from Bach's.
- Countersubject: a bar of 3+ attacks identical to the subject's rhythm is a `lockstep` style note.

## 3. Code architecture lessons

### 3.1 Two checkers, one truth (most important)
- The rules exist twice: in **Rust** (the generator/solver that builds puzzles and proves each one
  solvable with a stored model answer) and in **JavaScript** (live feedback in the app).
- A **parity test** feeds thousands of random and perturbed exercises to both and requires 100%
  agreement on every issue (`dailies parity`, `dailies parity-poly`, `node scripts/parity.mjs`).
  After every rule change: change both, rerun parity, and add parity cases for the new feature
  (random broken ties were added for fourth species).
- Two checkers in the project: two-voice (`cpt.rs` / `cpt-core.js`) and N-voice (`poly.rs` / `poly-core.js`).
- Izzy's code style: performance-heavy work in Rust, Python as glue only.

### 3.2 Exercise generation
- Every puzzle ships with a model answer solved by the generator (best of 14 by melodic shape: steps
  over leaps, real non-chord tones, no noodling). Playtests seed every level with its model and expect
  "Correct". This catches rule/generator drift.
- After changing a rule, regenerate future puzzles and confirm the models still pass.

### 3.3 Score display
- Fixed system breaks; nothing reflows while editing (Izzy asked).
- Phones: the whole exercise on ONE line that slides so the current bar is centered with its
  neighbors, plus a minimap of every voice's contour. A stack of scrolling systems "kinda sucks".
- On iOS, add U+FE0E after ◀ ▶ so they aren't drawn as emoji.

## 4. Tuning (Izzy's "choir" design, the default)

Goal: sound like a good a cappella choir: pure chords, sensible melody, no audible pitch jumps.
1. **Floating least-squares solve** of the whole passage: vertical purity weighted by consonance ×
   overlap (dissonances get no target); a small Pythagorean melodic pull (`mel` = 0.1; Izzy preferred
   a few cents of chord impurity over odd steps like 161-cent whole tones); a strong `hold` on
   repeated notes so commas become slow drift instead of common-tone jumps; only the opening bass anchored.
2. **Drift removal**: measure the drift d (last bass vs the key's pitch) and remove it with ONE shared
   pitch bend on every voice, ramping 0 → −d over the exercise. Every instant keeps its solved ratios
   and the ending comes home.
- Solve the whole passage even when playing from the middle, so a bar tunes the same wherever playback starts.
- Adaptive just intonation (each onset pure against the bass) sounded weird to Izzy. Equal and
  Pythagorean are kept as options.
- The Pythagorean anchor: the bass's pitch = k pure fifths from the final on the line of fifths, so G♯ ≠ A♭.

## 5. Sound (sung playback)
- One oscillator per voice per legato run, through vowel formants (Peterson & Barney; everyone sings "ah").
- Vibrato: 4.9-5.5 Hz, ±17 cents, fading in after the note starts (choir singers start straight; Mann
  2014). Portamento across each change, at most a quarter of the shorter note. Small swell per note.
- A solo singer per part. NO pitch wander or detuned doubles (they'd ruin the tuning).
- Endings: a ritardando into the last chord; a fermata that swells into a clean cutoff (the crescendo
  goes AFTER the compressor or the compressor flattens it); a slight fermata on the first chord.
- **A final chord with no third in it** (no pair a third or sixth apart) is held straight, without
  vibrato, in any number of voices (Izzy).
- **Mixing lessons**:
  - A heavy compressor (12:1, 3 ms attack) pumped inside single cycles of low notes, which sounded like
    distortion and was "ear-fatiguing". Now a gentle 3:1 with a 20 ms attack, and Izzy accepted quieter playback.
  - The limiter is exactly linear up to 0.85, then a soft knee.
  - Reverb fed before the compressor swelled after every cutoff, so the reverb send is post-compressor.
  - A breath "h" before each note hit the idle compressor as a burst, so breath noise now stays inside the tone.
  - Rolled back: a steeper glottal source and steady filter to fix a tenor that sounded "like a Moog".
    Izzy disliked it. Ask before retrying.
- Measure, don't guess: render offline and print RMS, peak and the share of samples over 0.5.

## 6. Lissajous scope (visualizing consonance)
- x = the **lowest written pitch** sounding, y = the **sum of all higher written pitches** (works for
  3-4 voices, and with an unwritten bass it shows tenor vs the rest). Re-routed at every onset.
- During playback: every voice has a **silent sine twin** with exactly its pitch moves (frequency
  automation, glides, vibrato, drift bend) but no timbre, and the scope analyses the twins.
  Analysing the real sung audio drew a scribble (the vowel is mostly formant overtones), and
  low-passing it was a step on the way.
- Editing / paused: an **idealized, still** preview of sines in pure 5-limit ratios to the lowest
  note. Pure ratios close and stand still; tempered ones rotate at the beat rate.

## 7. Platform bugs and how we fixed them
- **Safari wipes storage in third-party iframes** (localStorage AND IndexedDB) when the browser quits,
  and home-screen bookmarks of a host page lose cross-origin storage. Progress vanished inside
  claude.ai. Fix: host first-party on GitHub Pages as a home-screen web app (manifest, icons). Home-screen
  apps don't share storage with Safari, so move progress with a backup code.
- **Silent audio failure**: the audio setup was wrapped in try/catch and swallowed errors. In Izzy's
  Firefox, `AudioContext` was undefined on the new site (an add-on or setting hiding Web Audio per site),
  so Play did nothing with no console error. Now it logs `[Sales Panel] audio setup failed` and shows a
  message. Lesson: never swallow setup errors silently.
- Phones suspend audio contexts: wake on every gesture, and rebuild a context that stays stuck.
- Small screens: views that don't fit scroll with a pinned bottom bar; don't shrink everything. Test
  at the real frame size (Izzy's iPhone inside claude.ai was about 393 × 572 px).
- This agent environment can't create GitHub repos or change Pages settings. Ask Izzy to do it, then attach the repo.

## 8. Where to look in crossword-forge
- `CLAUDE.md`: the full running log (rule ids, constants, file map).
- `games/src/cpt.rs`, `games/src/poly.rs`, `app/cpt-core.js`, `app/poly-core.js`: the checkers.
- `games/src/levels.rs`: generators (subjects, tonal answers, canons, fugue pieces).
- `app/cpt-ui.js`: audio (`AU`: tuning, singing, mixing), score (`SCORE`), scope (`SCOPE`).
- Scripts: `parity.mjs`, `playtest_ladder.py`, `playtest_choir.py`, `render_playback.py`.
