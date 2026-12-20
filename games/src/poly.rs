//! N-voice counterpoint and chorale checker (ladder levels 9 and up).
//!
//! A puzzle is a set of voices, top to bottom. Each voice has a rhythm and,
//! per attack, either a given pitch, a user pitch, or a *copy* of another
//! voice's notes (canon followers, re-used subjects and countersubjects).
//! Two families share the melodic and parallel-motion rules:
//! * counterpoint (`block == false`): dissonance treatment per note;
//! * chorale (`block == true`): every sonority must be a chord (from the
//!   figures, or recognised in the key), with doubling and resolution rules.
//! Partial work is fine: a rule only fires once the notes it needs are known.
//! Mirror: app/poly-core.js. After changing either, run
//! `dailies parity-poly` and `node scripts/parity.mjs`; they must agree 100%.

use crate::cpt::{build, ficta_letter, Ev, Kind, Rhythm, BAR};
use crate::music::{harm, mel, Mel, Note, LETTER_SEMIS};
use crate::rng::Rng;
use serde::{Deserialize, Serialize};

#[derive(Clone, Debug, Serialize, Deserialize, Default)]
pub struct Cfg {
    pub tonal: bool,  // major/minor key instead of a mode with ficta
    pub fin: usize,   // final / tonic letter (C=0 .. B=6)
    pub tacc: i32,    // tonic accidental (tonal keys)
    pub minor: bool,
    pub block: bool,  // chorale (block chords)
    pub start: bool,  // check the opening sonority
    pub end: bool,    // check the close and cadence
    pub strict: bool, // hidden perfects in the outer voices are errors (modal)
    pub satb: bool,   // SATB ranges and spacing; crossing is an error
    #[serde(default)]
    pub figures: Vec<Option<Chord>>, // per bass attack (figured bass)
    #[serde(default)]
    pub inv: Option<i32>, // invertible: voice 0 moved by this many steps must also work below voice 1
    #[serde(default)]
    pub answer: Option<Answer>, // tonal answer the user must write
    #[serde(default)]
    pub keys: Vec<Region>, // key changes (fugue: the answer sits in the dominant)
    #[serde(default)]
    pub arrive: Vec<Region>, // cadential arrivals: at time t, the tonic chord of this key, reached from its dominant
    /// Harmonic counterpoint: the chord in force from each time on. When present, upper voices'
    /// dissonance is judged against the chord (non-chord-tone types), not interval by interval.
    #[serde(default)]
    pub chords: Vec<ChordAt>,
    /// Diminution: the frame note that voice `frame_v` must sound at each time.
    #[serde(default)]
    pub frame: Vec<FrameAt>,
    #[serde(default)]
    pub frame_v: usize,
    /// Rhythmic independence: [your voice, the subject's voice]; bars in lockstep cost a style note.
    #[serde(default)]
    pub indep: Option<[usize; 2]>,
    /// Bach's free style (canons, fugue, toward Bach): accented and incidental dissonance,
    /// diminished leaps, chord outlines and chromatic passing / leading tones.
    #[serde(default)]
    pub free: bool,
}

/// Free style: which leaps Fux forbids but Bach uses. 0 = not special, 1 = fine, 2 = style note.
fn free_leap(m: Mel) -> u8 {
    match (m.dd.abs(), m.dm.abs()) {
        (0, 1) => 1,          // chromatic semitone
        (5, 8) | (5, 9) => 1, // sixths, either way
        (3, 4) => 1,          // diminished fourth
        (4, 6) => 1,          // diminished fifth
        (6, 9) => 1,          // diminished seventh
        (6, 10) => 2,         // minor seventh
        _ => 0,
    }
}
/// Notes whose letters stack in thirds (a triad or seventh chord outline).
fn tertian(ns: &[Note]) -> bool {
    let ls: Vec<i32> = ns.iter().map(|n| n.d.rem_euclid(7)).collect();
    ls.iter().any(|&r| ls.iter().all(|&l| matches!((l - r).rem_euclid(7), 0 | 2 | 4 | 6)))
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct ChordAt {
    pub t: i32,
    pub chord: Chord,
}
#[derive(Clone, Copy, Debug, Serialize, Deserialize)]
pub struct FrameAt {
    pub t: i32,
    pub n: Note,
}

#[derive(Clone, Copy, Debug, Serialize, Deserialize, PartialEq)]
pub struct Region {
    pub t: i32, // from this time (eighths) on
    pub fin: usize,
    pub tacc: i32,
    pub minor: bool,
}

/// The key in force (tonal) or the mode (modal).
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Key {
    pub tonal: bool,
    pub fin: usize,
    pub tacc: i32,
    pub minor: bool,
}
pub fn home(cfg: &Cfg) -> Key {
    Key { tonal: cfg.tonal, fin: cfg.fin, tacc: cfg.tacc, minor: cfg.minor }
}
pub fn key_at(cfg: &Cfg, t: i32) -> Key {
    match cfg.keys.iter().filter(|r| r.t <= t).last() {
        Some(r) => Key { tonal: cfg.tonal, fin: r.fin, tacc: r.tacc, minor: r.minor },
        None => home(cfg),
    }
}
pub fn key_label(k: &Key) -> String {
    let acc = match k.tacc { 1 => "♯", -1 => "♭", _ => "" };
    format!("{}{} {}", crate::music::LETTERS[k.fin], acc, if k.minor { "minor" } else { "major" })
}
/// The dominant key (same mode).
pub fn dominant(k: Key) -> Key {
    let fin = (k.fin + 4) % 7;
    let pc = (LETTER_SEMIS[k.fin] + k.tacc + 7).rem_euclid(12);
    Key { fin, tacc: (pc - LETTER_SEMIS[fin] + 6).rem_euclid(12) - 6, ..k }
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
pub struct Chord {
    pub pcs: Vec<i32>, // root, third, fifth, [seventh] as pitch classes
    pub degree: usize, // scale degree of the root, 0-based
    pub fig: String,   // figure as printed under the bass ("" = 5/3)
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Answer {
    pub v: usize,
    pub from: usize,       // first attack index in voice v
    pub notes: Vec<Note>,  // the correct answer (any octave is accepted)
    pub tonal: Vec<bool>,  // which notes are tonal mutations
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Copy {
    pub src: usize,   // source voice
    pub from: usize,  // first source attack
    pub count: usize,
    pub to: usize,    // first destination attack
    pub dd: i32,      // diatonic transposition (in the key)
    #[serde(default)]
    pub mirror: Option<i32>, // melodic inversion: d -> mirror - d (instead of dd)
    #[serde(default)]
    pub semis: Option<i32>, // exact (chromatic) transposition by this many semitones
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct PVoice {
    pub name: String,
    pub rhythm: Rhythm,
    pub given: Vec<Option<Note>>, // per attack
    #[serde(default)]
    pub copies: Vec<Copy>,
    pub lo: i32,
    pub hi: i32,
    /// Fux species of this line (0 = not a Fux line). Gates the species rules:
    /// eighth placement, prepared suspensions, consonant fourth-species attacks,
    /// perfects on successive downbeats. 5 = florid (the solver picks the rhythm).
    #[serde(default)]
    pub species: u8,
    /// A pedal point over [from, to) eighths: the other voices may clash with it.
    #[serde(default)]
    pub pedal: Option<[i32; 2]>,
    /// App only: the user chooses this voice's rhythm (fifth species, canon leaders).
    #[serde(default)]
    pub free: bool,
    /// App only: leading bars of a free voice whose rhythm and notes are given.
    #[serde(default)]
    pub lock: usize,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Puzzle {
    pub cfg: Cfg,
    pub voices: Vec<PVoice>,
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
pub struct PIssue {
    pub rule: String,
    pub err: bool,
    pub v: usize,
    pub at: usize, // event index in voice v
    pub msg: String,
}

pub type Notes = Vec<Vec<Option<Note>>>;

// ------------------------------------------------------------------ keys
/// Accidental of a letter in the key signature (0 everywhere in modal work).
pub fn key_acc(cfg: &Key, letter: usize) -> i32 {
    if !cfg.tonal {
        return 0;
    }
    let steps = if cfg.minor { [0, 2, 3, 5, 7, 8, 10] } else { [0, 2, 4, 5, 7, 9, 11] };
    let k = (letter + 7 - cfg.fin) % 7;
    let want = LETTER_SEMIS[cfg.fin] + cfg.tacc + steps[k];
    (want - LETTER_SEMIS[letter] + 6).rem_euclid(12) - 6
}
pub fn tonic_pc(cfg: &Key) -> i32 {
    (LETTER_SEMIS[cfg.fin] + if cfg.tonal { cfg.tacc } else { 0 }).rem_euclid(12)
}
pub fn degree(cfg: &Key, n: Note) -> usize {
    (n.letter() + 7 - cfg.fin) % 7
}
fn pc(n: Note) -> i32 {
    n.midi().rem_euclid(12)
}
/// Diatonic transposition inside the key; a raised 6th/7th stays raised.
/// Diatonic transposition within a key (sequences, inversion at the 10th/12th). A raised note
/// stays raised (leading tones in a chain of applied dominants); a lowered one doesn't (the
/// seventh of C7 a step up is the C of D7, not C♭). By whole octaves it's exact.
pub fn transpose(cfg: &Key, n: Note, dd: i32) -> Note {
    let d = n.d + dd;
    if dd.rem_euclid(7) == 0 {
        return Note::new(d, n.a);
    }
    let raised = (n.a - key_acc(cfg, n.letter())).clamp(0, 1);
    Note::new(d, key_acc(cfg, d.rem_euclid(7) as usize) + raised)
}
/// Exact transposition: `dd` letters and `semis` semitones.
pub fn shift(n: Note, dd: i32, semis: i32) -> Note {
    let d = n.d + dd;
    let base = Note::new(d, 0).midi();
    Note::new(d, n.midi() + semis - base)
}
pub fn mirror(cfg: &Key, n: Note, m: i32) -> Note {
    let d = m - n.d;
    Note::new(d, key_acc(cfg, d.rem_euclid(7) as usize))
}
/// Modes whose final has a minor third (D, E, A): a Picardy third is allowed at the end.
fn minor_third_mode(fin: usize) -> bool {
    matches!(fin, 1 | 2 | 5)
}
pub fn pitch_ok(cfg: &Key, n: Note, penult: bool, last: bool) -> bool {
    let base = key_acc(cfg, n.letter());
    if cfg.tonal {
        let deg = degree(cfg, n);
        n.a == base || (cfg.minor && (deg == 5 || deg == 6) && n.a == base + 1)
    } else {
        n.a == 0
            || (n.a == 1 && penult && Some(n.letter()) == ficta_letter(cfg.fin))
            || (n.a == 1 && last && minor_third_mode(cfg.fin) && n.letter() == (cfg.fin + 2) % 7)
    }
}

/// Diatonic triads and sevenths of the key (minor: raised leading tone).
pub fn key_chords(cfg: &Key) -> Vec<Chord> {
    let mut out = vec![];
    for deg in 0..7usize {
        let pcs: Vec<i32> = (0..4)
            .map(|k| {
                let l = (cfg.fin + deg + 2 * k) % 7;
                let mut a = key_acc(cfg, l);
                if cfg.minor && (l + 7 - cfg.fin) % 7 == 6 {
                    a += 1;
                }
                (LETTER_SEMIS[l] + a).rem_euclid(12)
            })
            .collect();
        out.push(Chord { pcs: pcs[..3].to_vec(), degree: deg, fig: String::new() });
        out.push(Chord { pcs, degree: deg, fig: String::new() });
    }
    out
}
/// The chord of the key these pitch classes spell (needs root and third).
pub fn identify(cfg: &Key, pcs: &[i32]) -> Option<Chord> {
    for c in key_chords(cfg) {
        if pcs.iter().all(|p| c.pcs.contains(p)) && pcs.contains(&c.pcs[0]) && pcs.contains(&c.pcs[1]) {
            if c.pcs.len() == 4 && !pcs.contains(&c.pcs[3]) {
                continue;
            }
            return Some(c);
        }
    }
    None
}

// ------------------------------------------------------------------ assembly
pub fn attacks(r: &Rhythm) -> usize {
    r.iter().flatten().filter(|x| x.1 == Kind::Attack).count()
}

/// Final pitches per voice: given, else copied, else the user's.
pub fn assemble(p: &Puzzle, user: &Notes) -> Notes {
    let mut out: Notes = p
        .voices
        .iter()
        .enumerate()
        .map(|(v, pv)| {
            (0..attacks(&pv.rhythm))
                .map(|i| match pv.given.get(i).copied().flatten() {
                    Some(n) => Some(n),
                    None => user.get(v).and_then(|u| u.get(i).copied().flatten()),
                })
                .collect()
        })
        .collect();
    for _pass in 0..2 {
        for v in 0..p.voices.len() {
            for c in &p.voices[v].copies {
                for k in 0..c.count {
                    let src = out[c.src].get(c.from + k).copied().flatten();
                    let hk = home(&p.cfg);
                    let val = src.map(|n| match (c.mirror, c.semis) {
                        (Some(m), _) => mirror(&hk, n, m),
                        (None, Some(st)) => shift(n, c.dd, st),
                        _ => transpose(&hk, n, c.dd),
                    });
                    if c.to + k < out[v].len() {
                        out[v][c.to + k] = val;
                    }
                }
            }
        }
    }
    out
}

/// Which attacks of each voice are the solver's/user's to fill.
pub fn editable(p: &Puzzle) -> Vec<Vec<bool>> {
    p.voices
        .iter()
        .map(|pv| {
            (0..attacks(&pv.rhythm))
                .map(|i| pv.given.get(i).copied().flatten().is_none() && !pv.copies.iter().any(|c| i >= c.to && i < c.to + c.count))
                .collect()
        })
        .collect()
}

// ------------------------------------------------------------------ checker
fn covering(ev: &[Ev], t: i32) -> Option<usize> {
    ev.iter().position(|e| e.start <= t && t < e.start + e.dur)
}
fn push(out: &mut Vec<PIssue>, rule: &str, err: bool, v: usize, at: usize, msg: String) {
    if !out.iter().any(|i| i.rule == rule && i.v == v && i.at == at) {
        out.push(PIssue { rule: rule.into(), err, v, at, msg });
    }
}
const INV_RULES: [&str; 5] = ["diss", "susp", "par", "hidden", "cross"];

/// The rulebook. `notes` = assembled pitches; `full` = treat the piece as finished.
pub fn check(p: &Puzzle, notes: &Notes, full: bool) -> Vec<PIssue> {
    let cfg = &p.cfg;
    let hk = home(cfg);
    let nv = p.voices.len();
    let evs: Vec<Vec<Ev>> = (0..nv).map(|v| build(&p.voices[v].rhythm, &notes[v])).collect();
    let mut out: Vec<PIssue> = vec![];
    let mut times: Vec<i32> = evs.iter().flatten().map(|e| e.start).collect();
    times.sort();
    times.dedup();
    let end_t = evs.iter().flatten().map(|e| e.start + e.dur).max().unwrap_or(0);
    // (event index, pitch) of voice v sounding at time t
    let sound = |v: usize, t: i32| -> Option<(usize, Note)> {
        let i = covering(&evs[v], t)?;
        if evs[v][i].kind == Kind::Rest {
            return None;
        }
        evs[v][i].p.map(|n| (i, n))
    };
    // voice is silent or known at t
    let settled = |v: usize, t: i32| covering(&evs[v], t).map(|i| evs[v][i].kind == Kind::Rest || evs[v][i].p.is_some()).unwrap_or(true);
    let is_ped = |v: usize, t: i32| p.voices[v].pedal.map(|w| w[0] <= t && t < w[1]).unwrap_or(false);
    // the lowest voice that counts as the bass (a pedal point doesn't)
    let bass_at = |t: i32| -> Option<usize> { (0..nv).rev().find(|&v| sound(v, t).is_some() && !is_ped(v, t)) };
    let crossing_err = cfg.satb || cfg.inv.is_some();
    let free = cfg.free && !cfg.block;
    // harmonic counterpoint: the chord in force at t (index into cfg.chords)
    let harmonic = !cfg.chords.is_empty();
    let chord_ix = |t: i32| -> Option<usize> { cfg.chords.iter().rposition(|c| c.t <= t) };
    let in_chord = |t: i32, n: Note| -> bool { chord_ix(t).map(|k| cfg.chords[k].chord.pcs.contains(&pc(n))).unwrap_or(true) };
    // two notes of the same chord: an arpeggio, free of the leap rules
    let arpeggio = |ta: i32, a: Note, tb: i32, b: Note| -> bool { harmonic && chord_ix(ta) == chord_ix(tb) && in_chord(ta, a) && in_chord(tb, b) };

    // --- per voice: vocabulary and melody
    let mut lt_spans: Vec<(i32, i32, usize, usize)> = Vec::new(); // modal: raised cadential leading tones held
    for v in 0..nv {
        let ev = &evs[v];
        let att: Vec<usize> = (0..ev.len()).filter(|&i| ev[i].kind == Kind::Attack).collect();
        let pen = if att.len() >= 2 { Some(att[att.len() - 2]) } else { None };
        let ante = if att.len() >= 3 { Some(att[att.len() - 3]) } else { None };
        let last = att.last().copied();
        for (w, &i) in att.iter().enumerate() {
            if let Some(n) = ev[i].p {
                let r6 = !cfg.tonal && Some(i) == ante && crate::cpt::raised6_ok(cfg.fin, n, pen.and_then(|j| ev[j].p));
                let kk = key_at(cfg, ev[i].start);
                // free style: a chromatic passing tone, or a chromatic leading tone resolving by half step
                let free_ok = free && {
                    let prv = if w > 0 { ev[att[w - 1]].p } else { None };
                    match att.get(w + 1).map(|&j| ev[j].p) {
                        None => false,
                        Some(None) => true, // not written yet
                        Some(Some(nx)) => {
                            let mn = mel(n, nx);
                            let sig = key_acc(&kk, n.letter());
                            let passing = prv.map(|pv| { let mp = mel(pv, n); mp.dm.abs() == 1 && mn.dm.abs() == 1 && mp.dm == mn.dm }).unwrap_or(false);
                            passing || (n.a > sig && mn.dm == 1 && mn.dd == 1) || (n.a < sig && mn.dm == -1 && mn.dd == -1)
                        }
                    }
                };
                if !r6 && !free_ok && !pitch_ok(&kk, n, Some(i) == pen, Some(i) == last) {
                    let what = if cfg.tonal { "key (only the raised 6th and 7th of minor are allowed)" } else { "mode (only the cadential leading tone, the Aeolian 6th just before it, and a final major third are raised)" };
                    push(&mut out, "chromatic", true, v, i, format!("{} is outside the {}", n.name(), what));
                }
            }
        }
        // modal (Fux): the raised leading tone is ficta and must step up to the final (Izzy, 2026-12-19)
        if !cfg.tonal && !free && !harmonic {
            if let Some(pi) = pen {
                if let Some(n) = ev[pi].p {
                    let kk = key_at(cfg, ev[pi].start);
                    if n.a == 1 && Some(n.letter()) == ficta_letter(kk.fin) {
                        if let Some(nx) = last.and_then(|j| ev[j].p) {
                            if nx.d != n.d + 1 {
                                push(&mut out, "lt-res", true, v, pi, "the raised leading tone must rise to the final".into());
                            }
                        }
                        let mut end = ev[pi].start + ev[pi].dur;
                        let mut k = pi + 1;
                        while k < ev.len() && ev[k].kind == Kind::Tie { end += ev[k].dur; k += 1 }
                        lt_spans.push((ev[pi].start, end, v, pi));
                    }
                }
            }
        }
        // melodic minor: a raised 6th rises to the raised 7th; a raised 7th rises to the tonic
        if cfg.tonal {
            for w in 0..att.len() {
                let Some(n) = ev[att[w]].p else { continue };
                let kk = key_at(cfg, ev[att[w]].start);
                if !kk.minor {
                    continue;
                }
                let raised = n.a == key_acc(&kk, n.letter()) + 1;
                if !raised {
                    continue;
                }
                let nx = att.get(w + 1).and_then(|&j| ev[j].p);
                let deg = degree(&kk, n);
                if deg == 5 {
                    if let Some(m) = nx {
                        if !(m.d == n.d + 1 && m.a == key_acc(&kk, m.letter()) + 1) {
                            push(&mut out, "minor6", true, v, att[w], "a raised 6th belongs in a line rising to the raised 7th (melodic minor)".into());
                        }
                    }
                } else if deg == 6 && !cfg.block {
                    if let Some(m) = nx {
                        if m.d != n.d + 1 {
                            push(&mut out, "minor7", false, v, att[w], "the raised 7th wants to rise to the tonic".into());
                        }
                    }
                }
            }
        }
        let mut run: Vec<(usize, i32)> = vec![]; // leaps in a row: (event the leap started from, direction)
        for w in 0..att.len().saturating_sub(1) {
            let (a, b) = (att[w], att[w + 1]);
            let (Some(pa), Some(pb)) = (ev[a].p, ev[b].p) else {
                run.clear();
                continue;
            };
            // a rest between the two attacks breaks the melodic connection
            if (a + 1..b).any(|k| ev[k].kind == Kind::Rest) {
                run.clear();
                continue;
            }
            let m = mel(pa, pb);
            if arpeggio(ev[a].start, pa, ev[b].start, pb) && !m.is_repeat() {
                if m.dd.abs() > 7 {
                    push(&mut out, "melodic", true, v, b, format!("leap wider than an octave {} → {}", pa.name(), pb.name()));
                }
                run.clear();
                continue;
            }
            let fl = if free { free_leap(m) } else { 0 };
            if m.is_repeat() {
                if !cfg.block && !free {
                    push(&mut out, "repeat", false, v, b, "repeated note".into());
                }
            } else if !m.allowed() {
                if fl == 1 {
                } else if fl == 2 {
                    push(&mut out, "leap7", false, v, b, "a leap of a minor seventh (Bach uses it inside a chord outline)".into());
                } else if cfg.tonal && m.dd.abs() == 5 && (8..=9).contains(&m.dm.abs()) {
                    push(&mut out, "leap6", false, v, b, "a leap of a sixth (fine, but use it sparingly)".into());
                } else {
                    push(&mut out, "melodic", true, v, b, format!("forbidden melodic interval {} → {}", pa.name(), pb.name()));
                }
            }
            if m.dd.abs() >= 4 {
                if let Some(&c) = att.get(w + 2) {
                    if let Some(pc_) = ev[c].p {
                        let n = mel(pb, pc_);
                        if !(n.is_step() && n.dir() == -m.dir()) {
                            push(&mut out, "recover", false, v, c, "large leap not recovered by a step back".into());
                        }
                    }
                }
            }
            if m.is_leap() {
                if let Some(&(pe, pdir)) = run.last() {
                    if pdir == m.dir() {
                        if run.len() >= 2 && run[run.len() - 2].1 == m.dir() {
                            let chord = free && tertian(&[ev[run[run.len() - 2].0].p.unwrap(), ev[pe].p.unwrap(), pa, pb]);
                            if !chord {
                                push(&mut out, "leaps", true, v, b, "three leaps in the same direction".into());
                            }
                        } else {
                            let total = harm(ev[pe].p.unwrap(), pb);
                            if (!total.consonant() || total.dm > 12) && !(free && tertian(&[ev[pe].p.unwrap(), pa, pb])) {
                                push(&mut out, "outline", true, v, b, "two leaps outline a dissonance".into());
                            }
                        }
                    } else {
                        run.clear();
                    }
                }
                run.push((a, m.dir()));
            } else {
                run.clear();
            }
        }
    }

    // --- rhythmic independence (countersubject): not the subject's rhythm, bar for bar
    if let Some([u, sv]) = cfg.indep {
        if u < nv && sv < nv {
            let at = |v: usize, b: i32| -> Vec<i32> { evs[v].iter().filter(|e| e.kind == Kind::Attack && e.start / BAR == b).map(|e| e.start).collect() };
            for b in 0..(end_t + BAR - 1) / BAR {
                let (a, x) = (at(u, b), at(sv, b));
                if a.len() >= 3 && a == x {
                    let i = evs[u].iter().position(|e| e.kind == Kind::Attack && e.start / BAR == b).unwrap();
                    push(&mut out, "lockstep", false, u, i, "your rhythm moves in lockstep with the subject here: move while it holds, hold while it moves".into());
                }
            }
        }
    }

    // --- crossing, spacing, ranges
    for &t in &times {
        for v in 0..nv.saturating_sub(1) {
            let (Some((i, a)), Some((j, b))) = (sound(v, t), sound(v + 1, t)) else { continue };
            let onset_v = evs[v][i].start == t;
            let (cv, ci) = if onset_v { (v, i) } else { (v + 1, j) };
            if a.midi() < b.midi() {
                push(&mut out, "cross", crossing_err, cv, ci, format!("{} crosses below {}", p.voices[v].name, p.voices[v + 1].name));
            }
            let gap = a.midi() - b.midi();
            if cfg.satb {
                if v < 2 && gap > 12 {
                    push(&mut out, "spacing", true, cv, ci, "more than an octave between neighbouring upper voices".into());
                }
                if v == 2 && gap > 19 {
                    push(&mut out, "spacing", false, cv, ci, "tenor and bass more than a twelfth apart".into());
                }
            } else if v + 2 < nv && gap > 19 {
                push(&mut out, "spacing", false, cv, ci, "upper voices more than a twelfth apart".into());
            }
        }
        if cfg.satb {
            const RNG: [(i32, i32); 4] = [(60, 79), (55, 74), (48, 67), (40, 62)];
            for v in 0..nv.min(4) {
                if let Some((i, n)) = sound(v, t) {
                    if evs[v][i].start == t && (n.midi() < RNG[v].0 || n.midi() > RNG[v].1) {
                        push(&mut out, "range", false, v, i, format!("{} is outside the usual {} range", n.name(), p.voices[v].name.to_lowercase()));
                    }
                }
            }
        }
    }

    // --- dissonance treatment (counterpoint)
    // is event i of voice v dissonant against what sounds with it?
    let diss_of = |v: usize, i: usize| -> bool {
        let ev = &evs[v];
        let (Some(pn), t) = (ev[i].p, ev[i].start) else { return false };
        if is_ped(v, t) {
            return false;
        }
        let Some(bass) = bass_at(t) else { return false };
        for w in 0..nv {
            if w == v || is_ped(w, t) {
                continue;
            }
            let Some(j) = covering(&evs[w], t) else { continue };
            let ew = &evs[w][j];
            if ew.kind == Kind::Rest {
                continue;
            }
            let Some(pw) = ew.p else { continue };
            // a suspension arriving at the same moment owns the dissonance
            if ev[i].kind == Kind::Attack && ew.kind == Kind::Tie && ew.start == t {
                continue;
            }
            let h = harm(pn, pw);
            let d = if v == bass || w == bass { !h.consonant() } else { h.k == 1 || h.k == 6 || (!h.consonant() && h.k != 3 && h.k != 4) };
            if d {
                return true;
            }
        }
        false
    };
    if harmonic {
        // every voice above the bass: chord tones are free; anything else must be a recognised
        // non-chord tone (Kirnberger's incidental dissonance); chord sevenths resolve down
        let step = |m: Mel| m.is_step() || (m.dd == 0 && m.dm.abs() == 1);
        for v in 0..nv.saturating_sub(1) {
            let ev = &evs[v];
            for i in 0..ev.len() {
                if ev[i].kind == Kind::Rest {
                    continue;
                }
                let Some(pn) = ev[i].p else { continue };
                let t = ev[i].start;
                let Some(k) = chord_ix(t) else { continue };
                let c = &cfg.chords[k].chord;
                let nxt = (i + 1..ev.len()).find(|&j| ev[j].kind == Kind::Attack || ev[j].kind == Kind::Rest);
                let nxt_n = nxt.and_then(|j| if ev[j].kind == Kind::Rest { None } else { ev[j].p });
                if c.pcs.contains(&pc(pn)) {
                    // the chord's seventh resolves down by step when the harmony moves on
                    if c.pcs.len() == 4 && pc(pn) == c.pcs[3] && ev[i].kind == Kind::Attack {
                        if let (Some(j), Some(nn)) = (nxt, nxt_n) {
                            let m = mel(pn, nn);
                            if chord_ix(ev[j].start) != Some(k) && !(m.dm < 0 && step(m)) && !m.is_repeat() {
                                push(&mut out, "7th-res", true, v, j, "the chord's seventh resolves down by step".into());
                            }
                        }
                    }
                    continue;
                }
                let prv = if i > 0 && ev[i - 1].kind != Kind::Rest { ev[i - 1].p } else { None };
                // what follows: None = unknown yet, Some(None) = a rest or the end, Some(Some(n)) = a note
                let follow: Option<Option<(usize, Note)>> = match nxt {
                    None => Some(None),
                    Some(j) if ev[j].kind == Kind::Rest => Some(None),
                    Some(j) => ev[j].p.map(|q| Some((j, q))),
                };
                if ev[i].kind == Kind::Tie {
                    // a suspension: held over from a chord tone, resolving down by step
                    let held_ok = (0..i).rev().find(|&j| ev[j].kind == Kind::Attack).map(|j| in_chord(ev[j].start, pn)).unwrap_or(false);
                    match follow {
                        Some(Some((_, nn))) if held_ok && step(mel(pn, nn)) && mel(pn, nn).dm < 0 => {}
                        None => {}
                        _ => push(&mut out, "susp", true, v, i, format!("{} is held into a chord it doesn't belong to: a suspension is held from a chord tone and resolves down by step", pn.name())),
                    }
                    continue;
                }
                let Some(pa) = prv else {
                    push(&mut out, "nct", true, v, i, format!("{} isn't in the chord: begin (or re-enter) on a chord tone", pn.name()));
                    continue;
                };
                let Some(fol) = follow else { continue };
                let Some((j, pz)) = fol else {
                    push(&mut out, "nct", true, v, i, format!("{} isn't in the chord and never resolves", pn.name()));
                    continue;
                };
                let (mp, mn) = (mel(pa, pn), mel(pn, pz));
                let strong = t % 4 == 0;
                let passing = step(mp) && step(mn) && mp.dir() == mn.dir();
                let neighbor = step(mp) && step(mn) && mp.dir() == -mn.dir();
                // leapt into, left by step onto a chord tone: appoggiatura / incomplete neighbor
                let appog = step(mn) && in_chord(ev[j].start, pz);
                let escape = !strong && step(mp) && (2..=3).contains(&mn.dd.abs()) && mp.dir() == -mn.dir() && in_chord(ev[j].start, pz);
                let anticip = !strong && mn.is_repeat() && chord_ix(ev[j].start) != Some(k) && in_chord(ev[j].start, pz);
                if !(passing || neighbor || appog || escape || anticip) {
                    let names: Vec<String> = c.pcs.iter().map(|&q| crate::music::pc_name(q)).collect();
                    push(&mut out, "nct", true, v, i, format!("{} isn't in the chord ({}) and isn't a passing tone, neighbor, appoggiatura, escape tone, suspension or anticipation", pn.name(), names.join("–")));
                }
            }
        }
    }
    // diminution: the frame note sounds on its downbeat (or right after an appoggiatura there)
    if !cfg.frame.is_empty() && cfg.frame_v < nv {
        let v = cfg.frame_v;
        let ev = &evs[v];
        for f in &cfg.frame {
            let Some(i) = covering(ev, f.t) else { continue };
            if ev[i].kind == Kind::Rest {
                push(&mut out, "frame", true, v, i, format!("the frame's {} belongs on this downbeat", f.n.name()));
                continue;
            }
            let Some(pn) = ev[i].p else { continue };
            if pc(pn) == pc(f.n) {
                continue;
            }
            // an appoggiatura on the downbeat, resolving by step into the frame note within the half bar
            let nj = (i + 1..ev.len()).find(|&j| ev[j].kind == Kind::Attack && ev[j].start < f.t + 4);
            if nj.map(|j| ev[j].p.is_none()).unwrap_or(false) {
                continue; // not written yet
            }
            match nj.and_then(|j| ev[j].p) {
                Some(q) if pc(q) == pc(f.n) && (mel(pn, q).is_step() || (mel(pn, q).dd == 0 && mel(pn, q).dm.abs() == 1)) => {}
                _ => push(&mut out, "frame", true, v, i, format!("the frame's {} belongs on this downbeat (or right after an appoggiatura)", f.n.name())),
            }
        }
    }
    if !cfg.block && !harmonic {
        for v in 0..nv {
            let ev = &evs[v];
            let sp = p.voices[v].species;
            for i in 0..ev.len() {
                if ev[i].kind == Kind::Rest {
                    continue;
                }
                let Some(pn) = ev[i].p else { continue };
                let t = ev[i].start;
                if sp > 0 && ev[i].kind == Kind::Attack && ev[i].dur == 1 && !matches!(t % BAR, 2 | 3 | 6 | 7) {
                    push(&mut out, "eighths", true, v, i, "eighth notes belong on the 2nd or 4th quarter".into());
                }
                let Some(bass) = bass_at(t) else { continue };
                if !diss_of(v, i) {
                    continue;
                }
                let prv = (0..i).rev().find(|&k| ev[k].kind != Kind::Rest);
                let nxt = (i + 1..ev.len()).find(|&k| ev[k].kind != Kind::Rest);
                if ev[i].kind == Kind::Tie {
                    if sp > 0 {
                        if let Some(a) = prv {
                            if diss_of(v, a) {
                                push(&mut out, "susp", true, v, i, "suspension not prepared by a consonance".into());
                            }
                        }
                    }
                    if v != bass {
                        let bn = sound(bass, t).unwrap().1;
                        let num = (pn.d - bn.d).rem_euclid(7);
                        if !(num == 6 || num == 3 || num == 1) {
                            push(&mut out, "susp", true, v, i, "suspensions above the bass: 7–6, 4–3 or 9–8".into());
                        }
                    }
                    if let Some(n) = nxt {
                        if let Some(nn) = ev[n].p {
                            let m = mel(pn, nn);
                            if !(m.is_step() && m.dm < 0) {
                                push(&mut out, "susp", true, v, i, "a suspension must resolve down by step".into());
                            }
                        }
                    }
                    continue;
                }
                if free {
                    // Bach's free style: accented dissonance on the downbeat when short and resolved by
                    // step; on weaker beats passing, neighbor, cambiata, escape, anticipation, appoggiatura
                    let stp = |m: Mel| m.is_step() || (m.dd == 0 && m.dm.abs() == 1);
                    let pa = prv.filter(|&a| !(a + 1..i).any(|k| ev[k].kind == Kind::Rest)).and_then(|a| ev[a].p);
                    let Some(n) = nxt.filter(|&n| !(i + 1..n).any(|k| ev[k].kind == Kind::Rest)) else {
                        push(&mut out, "diss", true, v, i, "a dissonance must resolve (here a rest or the end follows it)".into());
                        continue;
                    };
                    let Some(pz) = ev[n].p else { continue };
                    let mn = mel(pn, pz);
                    let resolves = stp(mn) && !diss_of(v, n);
                    if t % BAR == 0 {
                        if !(ev[i].dur <= 2 && resolves) {
                            push(&mut out, "diss", true, v, i, "dissonance on the downbeat: a suspension, or a quarter-or-shorter appoggiatura or accented passing tone resolving by step to a consonance".into());
                        }
                        continue;
                    }
                    if let Some(pa) = pa {
                        let mp = mel(pa, pn);
                        if stp(mp) && stp(mn) {
                            continue; // passing or neighbor
                        }
                        if ev[i].dur == 2 && t % BAR == 2 && mp.is_step() && mp.dm < 0 && mn.dd == -2 {
                            continue; // nota cambiata
                        }
                        if stp(mp) && (2..=3).contains(&mn.dd.abs()) && mp.dir() == -mn.dir() && !diss_of(v, n) {
                            continue; // escape tone
                        }
                    }
                    if ev[i].dur <= 2 && (mn.is_repeat() || resolves) {
                        continue; // anticipation, appoggiatura
                    }
                    push(&mut out, "diss", true, v, i, "dissonance must be a passing tone, neighbor, cambiata, escape tone, anticipation or appoggiatura".into());
                    continue;
                }
                if t % BAR == 0 {
                    push(&mut out, "diss", true, v, i, "dissonance on the downbeat".into());
                    continue;
                }
                // a bar where the chain of ties is broken follows second species (Fux; Izzy 2026-12-14 for 3-4 voices)
                let broken = sp == 4 && t >= BAR && ev.iter().any(|e| e.start == t.div_euclid(BAR) * BAR && e.kind == Kind::Attack);
                if sp == 4 && !broken {
                    push(&mut out, "upbeat-diss", true, v, i, "in fourth species the attacks must be consonant".into());
                    continue;
                }
                let (Some(a), Some(n)) = (prv, nxt) else {
                    push(&mut out, "diss", true, v, i, "a dissonance must be approached and left by step".into());
                    continue;
                };
                if (a + 1..i).any(|k| ev[k].kind == Kind::Rest) || (i + 1..n).any(|k| ev[k].kind == Kind::Rest) {
                    push(&mut out, "diss", true, v, i, "a dissonance must be approached and left by step".into());
                    continue;
                }
                let (Some(pa), Some(pz)) = (ev[a].p, ev[n].p) else { continue };
                let (mp, mn) = (mel(pa, pn), mel(pn, pz));
                if mp.is_step() && mn.is_step() && mp.dir() == mn.dir() {
                    continue; // passing tone
                }
                if mp.is_step() && mn.is_step() && mp.dir() == -mn.dir() && ev[i].dur <= 2 {
                    push(&mut out, "neighbor", false, v, i, "neighbor-note dissonance (passing tones are smoother)".into());
                    continue;
                }
                if ev[i].dur == 2 && t % BAR == 2 && mp.is_step() && mp.dm < 0 && mn.dd == -2 {
                    continue; // nota cambiata
                }
                push(&mut out, "diss", true, v, i, "dissonance must be a passing tone".into());
            }
        }
    }

    // fourth species: each break in the chain of ties is a style note (as in two voices)
    for v in 0..nv {
        if p.voices[v].species != 4 {
            continue;
        }
        let ev = &evs[v];
        let nb = p.voices[v].rhythm.len() as i32;
        for b in 1..(nb - 1).max(1) {
            if let Some(i) = ev.iter().position(|e| e.start == b * BAR) {
                if ev[i].kind == Kind::Attack {
                    push(&mut out, "lig", false, v, i, "the chain of ties breaks here (second species for a bar): Fux allows it only when no tie works".into());
                }
            }
        }
    }

    // modal cadence: only one voice carries the raised leading tone (a doubled leading tone is a fault)
    for a in 0..lt_spans.len() {
        for b in (a + 1)..lt_spans.len() {
            let (aa, bb) = (lt_spans[a], lt_spans[b]);
            if aa.0 < bb.1 && bb.0 < aa.1 {
                let l = if aa.0 >= bb.0 { aa } else { bb };
                push(&mut out, "double-lt", true, l.2, l.3, "the leading tone is doubled".into());
            }
        }
    }

    // --- parallels and hidden perfects
    for a in 0..nv {
        for b in a + 1..nv {
            let mut prev: Option<(Note, Note)> = None;
            for &t in &times {
                let (Some((ia, na)), Some((ib, nb))) = (sound(a, t), sound(b, t)) else {
                    prev = None;
                    continue;
                };
                if is_ped(a, t) || is_ped(b, t) {
                    prev = None;
                    continue;
                }
                if let Some((pa, pb)) = prev {
                    let (moved_a, moved_b) = (pa != na, pb != nb);
                    if moved_a && moved_b {
                        let (hx, hy) = (harm(pa, pb), harm(na, nb));
                        let (v, at) = if evs[a][ia].start == t { (a, ia) } else { (b, ib) };
                        if hx.perfect() && hy.perfect() && hx.fifth() == hy.fifth() {
                            push(&mut out, "par", true, v, at, format!("consecutive {} ({} and {})", if hy.fifth() { "fifths" } else { "octaves" }, p.voices[a].name, p.voices[b].name));
                        } else if a == 0 && b == nv - 1 && hy.perfect() && mel(pa, na).dir() == mel(pb, nb).dir() {
                            let err = if cfg.tonal { cfg.block && mel(pa, na).is_leap() } else { cfg.strict };
                            push(&mut out, "hidden", err, v, at, "outer voices move in similar motion into a perfect interval".into());
                        }
                    }
                }
                prev = Some((na, nb));
            }
        }
    }

    // --- Fux: perfects on successive downbeats around a moving line (style note)
    for a in 0..nv {
        for b in a + 1..nv {
            let (sa, sb) = (p.voices[a].species, p.voices[b].species);
            let mover = if matches!(sa, 2 | 3 | 5) { a } else if matches!(sb, 2 | 3 | 5) { b } else { continue };
            let down = |v: usize, bar: i32| evs[v].iter().position(|e| e.start == bar * BAR && e.kind == Kind::Attack && e.p.is_some());
            let bars = end_t / BAR;
            for bar in 1..bars {
                let (Some(xa), Some(xb), Some(ya), Some(yb)) = (down(a, bar - 1), down(b, bar - 1), down(a, bar), down(b, bar)) else { continue };
                let (pa, pb, na, nb) = (evs[a][xa].p.unwrap(), evs[b][xb].p.unwrap(), evs[a][ya].p.unwrap(), evs[b][yb].p.unwrap());
                let (hx, hy) = (harm(pa, pb), harm(na, nb));
                if hx.perfect() && hy.perfect() && hx.fifth() == hy.fifth() && pa != na && pb != nb {
                    // Fux: more voices, less rigour; only the second-species case (no leap of a 4th+ in the moving
                    // line, no run of quarters) costs a style note
                    let (x, at) = if mover == a { (xa, ya) } else { (xb, yb) };
                    let e = &evs[mover];
                    let wide = (x..at).any(|j| e[j].kind == Kind::Attack && e.get(j + 1).and_then(|n| n.p).zip(e[j].p).map(|(q, p)| mel(p, q).dd.abs() >= 3).unwrap_or(false));
                    let atk = (x..at).filter(|&j| e[j].kind == Kind::Attack).count();
                    let sp = p.voices[mover].species;
                    if !(sp == 3 || wide || (sp == 5 && atk >= 3)) {
                        push(&mut out, "par-db", false, mover, at, format!("{} on successive downbeats ({} and {})", if hy.fifth() { "fifths" } else { "octaves" }, p.voices[a].name, p.voices[b].name));
                    }
                }
            }
        }
    }

    // --- empty sonorities (modal, three or more voices)
    if !cfg.block && nv >= 3 {
        for &t in &times {
            if t % BAR != 0 || t == 0 || t + BAR >= end_t || !(0..nv).all(|v| sound(v, t).is_some()) {
                continue;
            }
            let bass = bass_at(t).unwrap();
            // a suspension stands for its resolution (Fux judges the sonority by what the dissonance resolves to):
            // a tied-over note making a 2nd/7th with some voice, or dissonant with the bass, is replaced by the
            // next note of its voice
            let at: Vec<(usize, Note)> = (0..nv).map(|v| sound(v, t).unwrap()).collect();
            let heard: Vec<Note> = (0..nv)
                .map(|v| {
                    let (i, n) = at[v];
                    if evs[v][i].kind != Kind::Tie {
                        return n;
                    }
                    let susp = (0..nv).any(|w| {
                        w != v && {
                            let h = harm(n, at[w].1);
                            h.k == 1 || h.k == 6 || ((v == bass || w == bass) && !h.consonant())
                        }
                    });
                    match evs[v].get(i + 1) {
                        Some(nx) if susp && nx.kind == Kind::Attack && nx.p.is_some() => nx.p.unwrap(),
                        _ => n,
                    }
                })
                .collect();
            let bn = heard[bass];
            if !(0..nv).any(|v| v != bass && harm(heard[v], bn).imperfect()) {
                let (v, i) = (0..nv).map(|v| (v, sound(v, t).unwrap().0)).find(|&(v, i)| evs[v][i].start == t).unwrap_or((0, sound(0, t).unwrap().0));
                push(&mut out, "empty", false, v, i, "no third or sixth in this sonority".into());
            }
        }
    }

    // --- chorale: chords, doubling, resolution
    if cfg.block {
        let lt = (tonic_pc(&hk) + 11).rem_euclid(12);
        let bv = nv - 1;
        let battacks: Vec<usize> = (0..evs[bv].len()).filter(|&i| evs[bv][i].kind == Kind::Attack).collect();
        let mut chords: Vec<(i32, Option<Chord>)> = vec![];
        for &t in &times {
            if !(0..nv).all(|v| sound(v, t).is_some()) {
                chords.push((t, None));
                continue;
            }
            let ns: Vec<Note> = (0..nv).map(|v| sound(v, t).unwrap().1).collect();
            let pcs: Vec<i32> = ns.iter().map(|&n| pc(n)).collect();
            let bi = sound(bv, t).unwrap().0;
            let fig = battacks.iter().position(|&x| x == bi).and_then(|k| cfg.figures.get(k).cloned().flatten());
            let chord = match fig {
                Some(c) => {
                    if pcs.iter().any(|q| !c.pcs.contains(q)) {
                        push(&mut out, "figure", true, bv, bi, format!("a note outside the figured chord ({})", if c.fig.is_empty() { "5/3" } else { &c.fig }));
                    } else if c.pcs.len() == 4 && !pcs.contains(&c.pcs[3]) {
                        push(&mut out, "figure", true, bv, bi, "the figured seventh is missing".into());
                    }
                    Some(c)
                }
                None => {
                    let c = identify(&hk, &pcs);
                    if c.is_none() {
                        push(&mut out, "chord", true, bv, bi, "these notes don't spell a chord of the key".into());
                    }
                    c
                }
            };
            if let Some(c) = &chord {
                if !pcs.contains(&c.pcs[1]) {
                    push(&mut out, "incomplete", true, bv, bi, "the chord has no third".into());
                }
                if (c.degree == 4 || c.degree == 6) && pcs.iter().filter(|&&q| q == lt).count() > 1 {
                    push(&mut out, "double-lt", true, bv, bi, "doubled leading tone".into());
                }
                if c.pcs.len() == 4 && pcs.iter().filter(|&&q| q == c.pcs[3]).count() > 1 {
                    push(&mut out, "double-7", true, bv, bi, "doubled chordal seventh".into());
                }
                if c.pcs.len() == 3 && pc(ns[bv]) == c.pcs[2] && c.degree != 0 {
                    push(&mut out, "six-four", false, bv, bi, "a six-four chord other than the cadential one".into());
                }
            }
            chords.push((t, chord));
        }
        for w in chords.windows(2) {
            let ((t0, Some(c0)), (t1, Some(c1))) = (&w[0], &w[1]) else { continue };
            for v in 0..nv {
                let (Some((_, a)), Some((ib, b))) = (sound(v, *t0), sound(v, *t1)) else { continue };
                let m = mel(a, b);
                if pc(a) == lt && (c0.degree == 4 || c0.degree == 6) && c1.degree == 0 && m.dm != 1 {
                    let outer = v == 0 || v == nv - 1;
                    push(&mut out, "lt-res", outer, v, ib, "the leading tone should rise to the tonic".into());
                }
                if c0.pcs.len() == 4 && pc(a) == c0.pcs[3] && !(m.dm == -1 || m.dm == -2) && !(m.is_repeat() && c1.pcs.contains(&pc(a))) {
                    push(&mut out, "7th-res", true, v, ib, "the chordal seventh must resolve down by step".into());
                }
            }
        }
        if cfg.start {
            if let Some((t, Some(c))) = chords.first() {
                if c.degree != 0 {
                    push(&mut out, "start", true, bv, sound(bv, *t).unwrap().0, "begin on the tonic chord".into());
                }
            }
        }
        if cfg.end && chords.len() >= 2 {
            let n = chords.len();
            if let ((tl, Some(last)), (_, Some(pen))) = (&chords[n - 1], &chords[n - 2]) {
                let (bi, bn) = sound(bv, *tl).unwrap();
                if last.degree != 0 || pc(bn) != tonic_pc(&hk) || pen.degree != 4 {
                    push(&mut out, "cadence", true, bv, bi, "end with an authentic cadence: V (or V7) to I, both in root position".into());
                }
                let (si, sn) = sound(0, *tl).unwrap();
                if pc(sn) != tonic_pc(&hk) {
                    push(&mut out, "pac", false, 0, si, "the soprano usually ends on the tonic".into());
                }
            }
        }
    }

    // --- counterpoint: opening and close
    if !cfg.block && cfg.start {
        let scheduled = |v: usize, t: i32| covering(&evs[v], t).map(|i| evs[v][i].kind != Kind::Rest).unwrap_or(false);
        if let Some(&t) = times.iter().find(|&&t| (0..nv).filter(|&v| scheduled(v, t)).count() >= 2) {
            if (0..nv).all(|v| settled(v, t)) {
                let bass = bass_at(t).unwrap();
                let bn = sound(bass, t).unwrap().1;
                for v in 0..nv {
                    if v == bass {
                        continue;
                    }
                    let Some((i, n)) = sound(v, t) else { continue };
                    let h = harm(n, bn);
                    if !(h.perfect() || (nv >= 3 && h.imperfect() && h.k == 2)) {
                        push(&mut out, "start", true, v, i, if nv >= 3 { "begin with octaves and fifths (a third is fine too)" } else { "begin on a perfect consonance" }.into());
                    }
                }
            }
        }
    }
    if !cfg.block && cfg.start && !cfg.tonal && nv >= 3 {
        let ev = &evs[nv - 1];
        if let Some(i) = ev.iter().position(|e| e.kind == Kind::Attack) {
            if let Some(n) = ev[i].p {
                if pc(n) != tonic_pc(&hk) {
                    push(&mut out, "start", true, nv - 1, i, "the lowest voice begins on the final".into());
                }
            }
        }
    }
    // ending and cadence: judged as soon as the final sonority (and, for the cadence, the notes
    // leading into it) are written
    let sched = |v: usize, t: i32| covering(&evs[v], t).map(|i| evs[v][i].kind != Kind::Rest).unwrap_or(false);
    let tl = times.iter().copied().filter(|&t| (0..nv).filter(|&v| sched(v, t)).count() >= 2).last().unwrap_or(0);
    let final_known = (0..nv).all(|v| settled(v, tl)) && (0..nv).filter(|&v| sound(v, tl).is_some()).count() >= 2;
    let _ = full;
    if !cfg.block && cfg.end && final_known {
        let fin = tonic_pc(&hk);
        let bass = bass_at(tl).unwrap();
        let (bi, bn) = sound(bass, tl).unwrap();
        if pc(bn) != fin {
            push(&mut out, "end", true, bass, bi, "the lowest voice must end on the final".into());
        }
        for v in 0..nv {
            let Some((i, n)) = sound(v, tl) else { continue };
            let rel = (pc(n) - fin).rem_euclid(12);
            if !(rel == 0 || rel == 7 || (rel == 4 && nv >= 3)) {
                push(&mut out, "end", true, v, i, if nv >= 3 { "close on the final, its fifth, or a major third" } else { "close on the final or its fifth" }.into());
            }
        }
        let (mut up, mut down, mut known) = (false, false, true);
        for v in 0..nv {
            let ev = &evs[v];
            let Some(li) = covering(ev, tl) else { continue };
            if ev[li].kind == Kind::Rest {
                continue;
            }
            let Some(pi) = (0..li).rev().find(|&k| ev[k].kind == Kind::Attack) else { continue };
            let (Some(a), Some(b)) = (ev[pi].p, ev[li].p) else {
                known = false;
                continue;
            };
            let m = mel(a, b);
            if pc(b) == fin && m.is_step() {
                if m.dm > 0 {
                    up = true;
                    let unraised = if cfg.tonal { cfg.minor && degree(&hk, a) == 6 && a.a == key_acc(&hk, a.letter()) } else { Some(a.letter()) == ficta_letter(cfg.fin) && a.a == 0 };
                    if unraised {
                        push(&mut out, "leading", true, v, pi, "raise the leading tone at the cadence".into());
                    }
                } else {
                    down = true;
                }
            }
        }
        if known && !(up && down) {
            push(&mut out, "cadence", true, bass, bi, "cadence: one voice steps up to the final while another steps down to it".into());
        }
    }

    // --- arrivals (fugue episodes and links): the tonic chord of the new key, from its dominant
    for ar in &cfg.arrive {
        let t = ar.t;
        let k = Key { tonal: cfg.tonal, fin: ar.fin, tacc: ar.tacc, minor: ar.minor };
        let ton = tonic_pc(&k);
        let triad = [ton, (ton + if k.minor { 3 } else { 4 }) % 12, (ton + 7) % 12];
        let here: Vec<usize> = (0..nv).filter(|&v| sound(v, t).is_some()).collect();
        if here.is_empty() || !(0..nv).all(|v| settled(v, t)) {
            continue;
        }
        let name = key_label(&k);
        let (bv, bi) = match bass_at(t) {
            Some(b) => (b, sound(b, t).unwrap().0),
            None => (here[0], sound(here[0], t).unwrap().0),
        };
        let pcs: Vec<i32> = here.iter().map(|&v| pc(sound(v, t).unwrap().1)).collect();
        if pcs.iter().any(|q| !triad.contains(q)) || !pcs.contains(&ton) {
            push(&mut out, "arrive", true, bv, bi, format!("arrive on the tonic chord of {name} here"));
            continue;
        }
        // reached from the dominant: a voice steps up from the leading tone, or the bass falls 5 to 1
        let mut known = true;
        let mut ok = false;
        for &v in &here {
            let ev = &evs[v];
            let Some(i) = covering(ev, t) else { continue };
            if ev[i].start != t || ev[i].kind != Kind::Attack {
                continue;
            }
            let Some(j) = covering(ev, t - 1) else { continue };
            if ev[j].kind == Kind::Rest {
                continue;
            }
            let (Some(a), Some(b)) = (ev[j].p, ev[i].p) else {
                known = false;
                continue;
            };
            if pc(b) == ton && pc(a) == (ton + 11) % 12 && b.d == a.d + 1 {
                ok = true;
            }
            if Some(v) == bass_at(t) && pc(b) == ton && pc(a) == (ton + 7) % 12 {
                ok = true;
            }
        }
        if known && !ok {
            push(&mut out, "arrive", true, bv, bi, format!("reach {name} from its dominant: the leading tone rising to the tonic, or the bass falling 5 to 1"));
        }
    }

    // --- tonal answer
    if let Some(ans) = &cfg.answer {
        let ev = &evs[ans.v];
        let att: Vec<usize> = (0..ev.len()).filter(|&i| ev[i].kind == Kind::Attack).collect();
        let mut off: Option<i32> = None;
        for (k, want) in ans.notes.iter().enumerate() {
            let Some(&ei) = att.get(ans.from + k) else { break };
            let Some(u) = ev[ei].p else { continue };
            let o = *off.get_or_insert_with(|| ((u.d - want.d) as f64 / 7.0).round() as i32 * 7);
            if u.d != want.d + o || u.a != want.a {
                let msg = if ans.tonal[k] { "tonal answer: in the head, the subject's 5̂ is answered by 1̂ (and 1̂ by 5̂)" } else { "real answer here: the subject's note, a fifth higher" };
                push(&mut out, "answer", true, ans.v, ei, msg.into());
            }
        }
    }

    // --- invertible: voice 0 moved below voice 1 must also work
    if let Some(dd) = cfg.inv {
        let mut q = p.clone();
        q.cfg.inv = None;
        q.cfg.answer = None;
        q.cfg.start = false;
        q.cfg.end = false;
        q.cfg.arrive = vec![];
        q.voices.swap(0, 1);
        let moved: Vec<Option<Note>> = notes[0].iter().map(|n| n.map(|n| transpose(&hk, n, dd))).collect();
        let qn: Notes = vec![notes[1].clone(), moved];
        for is in check(&q, &qn, full) {
            if !INV_RULES.contains(&is.rule.as_str()) {
                continue;
            }
            let v = 1 - is.v;
            let err = is.err || is.rule == "cross";
            push(&mut out, &format!("inv-{}", is.rule), err, v, is.at, format!("inverted: {}", is.msg));
        }
    }

    out.sort_by_key(|i| (i.v, i.at, !i.err, i.rule.clone()));
    out
}

pub fn errors(v: &[PIssue]) -> usize {
    v.iter().filter(|i| i.err).count()
}

// ------------------------------------------------------------------ solver
/// Several independent solves; keep the one with the fewest style notes.
pub fn solve_best(p: &Puzzle, rng: &mut Rng, tries: usize, limit: usize) -> Option<Notes> {
    let mut best: Option<(usize, Notes)> = None;
    for _ in 0..tries {
        if let Some(sol) = solve(p, rng, limit) {
            let w = check(p, &assemble(p, &sol), true).len();
            if best.as_ref().map(|b| w < b.0).unwrap_or(true) {
                best = Some((w, sol));
            }
            if w == 0 {
                break;
            }
        } else if best.is_none() {
            return None; // unsolvable within the limit: let the caller re-roll
        }
    }
    best.map(|b| b.1)
}

/// Depth-first fill of every editable attack, in time order. Candidates
/// favour small melodic motion (random tie-breaks) so model answers sing.
pub fn solve(p: &Puzzle, rng: &mut Rng, limit: usize) -> Option<Notes> {
    let ed = editable(p);
    let mut slots: Vec<(i32, usize, usize)> = vec![];
    for (v, pv) in p.voices.iter().enumerate() {
        let n = attacks(&pv.rhythm);
        let ev = build(&pv.rhythm, &vec![None; n]);
        let mut k = 0;
        for e in &ev {
            if e.kind == Kind::Attack {
                if ed[v][k] {
                    slots.push((e.start, v, k));
                }
                k += 1;
            }
        }
    }
    slots.sort();
    let mut user: Notes = p.voices.iter().map(|pv| vec![None; attacks(&pv.rhythm)]).collect();
    let mut nodes = 0usize;
    // figures tell the solver which pitch classes may sound at each bass attack
    let figs_at: Option<Vec<(i32, Vec<i32>)>> = if p.cfg.figures.is_empty() || !p.cfg.chords.is_empty() {
        None
    } else {
        let bv = p.voices.len() - 1;
        let ev = build(&p.voices[bv].rhythm, &vec![None; attacks(&p.voices[bv].rhythm)]);
        let starts: Vec<i32> = ev.iter().filter(|e| e.kind == Kind::Attack).map(|e| e.start).collect();
        Some(starts.iter().zip(&p.cfg.figures).filter_map(|(&s, f)| f.as_ref().map(|c| (s, c.pcs.clone()))).collect())
    };
    fn rec(i: usize, slots: &[(i32, usize, usize)], p: &Puzzle, user: &mut Notes, figs: &Option<Vec<(i32, Vec<i32>)>>, rng: &mut Rng, nodes: &mut usize, limit: usize) -> bool {
        *nodes += 1;
        if *nodes > limit {
            return false;
        }
        if i == slots.len() {
            return true;
        }
        let (t, v, k) = slots[i];
        let pv = &p.voices[v];
        let cur = assemble(p, user);
        let prev = (0..k).rev().find_map(|j| cur[v][j]);
        let n_att = attacks(&pv.rhythm);
        let allowed_pcs = figs.as_ref().and_then(|f| f.iter().filter(|x| x.0 <= t).last().map(|x| x.1.clone()));
        let mut cands: Vec<(i32, Note)> = vec![];
        let kk = key_at(&p.cfg, t);
        let mid = (pv.lo + pv.hi) / 2;
        for d in pv.lo..=pv.hi {
            let l = d.rem_euclid(7) as usize;
            let base = key_acc(&kk, l);
            let mut accs = vec![base];
            if kk.tonal && kk.minor && (l + 7 - kk.fin) % 7 >= 5 {
                accs.push(base + 1);
            }
            if !p.cfg.tonal {
                if k + 2 == n_att && Some(l) == ficta_letter(p.cfg.fin) {
                    accs = vec![1];
                } else if k + 1 == n_att && minor_third_mode(p.cfg.fin) && l == (p.cfg.fin + 2) % 7 {
                    accs = vec![1, 0];
                }
            }
            for a in accs {
                let nt = Note::new(d, a);
                if let Some(ap) = &allowed_pcs {
                    if !ap.contains(&nt.midi().rem_euclid(12)) {
                        continue;
                    }
                }
                let mut w = match prev.map(|q| (nt.d - q.d).abs()) {
                    None => 3 * (d - mid).abs(),
                    Some(0) => if p.cfg.block { 4 } else { 50 },
                    Some(1) => 1,
                    Some(2) => 12,
                    Some(3) => 20,
                    Some(x) => 24 + 5 * x,
                };
                w += rng.below(22) as i32;
                cands.push((w, nt));
            }
        }
        // score every candidate once: melodic preference + style notes it adds
        let last = i + 1 == slots.len();
        let base_w = check(p, &cur, false).len() as i32;
        let mut scored: Vec<(i32, Note)> = vec![];
        for (w, nt) in cands {
            user[v][k] = Some(nt);
            let is = check(p, &assemble(p, user), last);
            if errors(&is) == 0 {
                scored.push((w + 28 * (is.len() as i32 - base_w), nt));
            }
        }
        scored.sort_by_key(|c| c.0);
        for (_, nt) in scored {
            user[v][k] = Some(nt);
            if rec(i + 1, slots, p, user, figs, rng, nodes, limit) {
                return true;
            }
        }
        user[v][k] = None;
        false
    }
    if rec(0, &slots, p, &mut user, &figs_at, rng, &mut nodes, limit) {
        Some(user)
    } else {
        None
    }
}
