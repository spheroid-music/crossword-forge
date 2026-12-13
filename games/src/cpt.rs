//! Two-voice species counterpoint after Fux's *Gradus ad Parnassum* (strict).
//!
//! Time is measured in eighth notes (a bar of whole-note cantus = 8). The
//! counterpoint is a list of events: attacks, ties (continuations of the
//! previous attack across the barline) and rests. The checker works on a
//! partially filled line too (unknown attacks are `None`): every rule only
//! fires once all the notes it looks at are known, and the end-of-piece rules
//! wait for a complete line. The same checker drives the solver (which proves
//! each daily challenge is solvable and stores a model answer) and, ported to
//! JavaScript, the live feedback in the app. Keep `app/cpt.js` in sync: run
//! `dailies parity` + `node scripts/parity.mjs` after any change.

use crate::music::{harm, mel, Note};
use crate::rng::Rng;
use serde::{Deserialize, Serialize};

pub const BAR: i32 = 8;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub enum Kind {
    #[serde(rename = "a")]
    Attack,
    #[serde(rename = "t")]
    Tie,
    #[serde(rename = "r")]
    Rest,
}

pub type Rhythm = Vec<Vec<(i32, Kind)>>; // per bar: (duration in eighths, kind)

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Challenge {
    pub species: u8,
    pub mode: usize, // final letter index (C=0 .. B=6)
    pub above: bool, // counterpoint above the cantus?
    pub cf: Vec<Note>,
    pub lo: i32, // counterpoint range (diatonic numbers, inclusive)
    pub hi: i32,
    /// Invertible counterpoint: the line moved down this many diatonic steps
    /// (7 = octave, 9 = tenth, 11 = twelfth) must also work on the other side.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub inv: Option<i32>,
}

#[derive(Clone, Debug)]
pub struct Ev {
    pub p: Option<Note>,
    pub start: i32,
    pub dur: i32,
    pub kind: Kind,
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
pub struct Issue {
    pub rule: String,
    pub err: bool,
    pub at: usize, // event index
    pub msg: String,
}

/// Leading-tone letter that takes a sharp at the cadence (musica ficta).
/// Musica ficta for the 6th: where natural 6 -> raised 7 would be an augmented 2nd
/// (Aeolian: F -> G#), the 6th may be raised too, stepping straight up to the leading tone
/// (F# G# A). `next` is the following note, if known.
pub fn raised6_ok(mode: usize, p: Note, next: Option<Note>) -> bool {
    let Some(fl) = ficta_letter(mode) else { return false };
    let l6 = (mode + 5) % 7;
    let aug2 = (crate::music::LETTER_SEMIS[fl] + 1 - crate::music::LETTER_SEMIS[l6]).rem_euclid(12) == 3;
    p.a == 1 && p.letter() == l6 && aug2 && next.map(|n| n.d == p.d + 1 && n.a == 1).unwrap_or(true)
}

pub fn ficta_letter(mode: usize) -> Option<usize> {
    match mode {
        1 => Some(0), // D dorian: C#
        4 => Some(3), // G mixolydian: F#
        5 => Some(4), // A aeolian: G#
        _ => None,    // C ionian (B natural already), E phrygian (no raise)
    }
}

pub fn mode_name(mode: usize) -> &'static str {
    match mode {
        0 => "Ionian",
        1 => "Dorian",
        2 => "Phrygian",
        3 => "Lydian",
        4 => "Mixolydian",
        5 => "Aeolian",
        _ => "Locrian",
    }
}

/// Fixed rhythms for species 1-4 (species 5 is chosen bar by bar).
pub fn fixed_rhythm(species: u8, bars: usize, rest_start: bool) -> Rhythm {
    use Kind::*;
    let mut r: Rhythm = Vec::new();
    for b in 0..bars {
        let last = b == bars - 1;
        let bar = if last {
            vec![(8, Attack)]
        } else {
            match species {
                1 => vec![(8, Attack)],
                2 => if b == 0 && rest_start { vec![(4, Rest), (4, Attack)] } else { vec![(4, Attack), (4, Attack)] },
                3 => if b == 0 && rest_start { vec![(2, Rest), (2, Attack), (2, Attack), (2, Attack)] } else { vec![(2, Attack); 4] },
                4 => if b == 0 { vec![(4, Rest), (4, Attack)] } else { vec![(4, Tie), (4, Attack)] },
                _ => vec![(4, Attack), (4, Attack)],
            }
        };
        r.push(bar);
    }
    r
}

/// Species-5 bar templates (eighths). "t" = tied over from the previous bar.
pub fn templates() -> Vec<(&'static str, Vec<(i32, Kind)>)> {
    use Kind::*;
    vec![
        ("h h", vec![(4, Attack), (4, Attack)]),
        ("h q q", vec![(4, Attack), (2, Attack), (2, Attack)]),
        ("q q h", vec![(2, Attack), (2, Attack), (4, Attack)]),
        ("q q q q", vec![(2, Attack), (2, Attack), (2, Attack), (2, Attack)]),
        ("h q e e", vec![(4, Attack), (2, Attack), (1, Attack), (1, Attack)]),
        ("q e e q q", vec![(2, Attack), (1, Attack), (1, Attack), (2, Attack), (2, Attack)]),
        ("t h", vec![(4, Tie), (4, Attack)]),
        ("t q q", vec![(4, Tie), (2, Attack), (2, Attack)]),
        ("r h", vec![(4, Rest), (4, Attack)]),
        ("r q q", vec![(4, Rest), (2, Attack), (2, Attack)]),
    ]
}

pub fn attack_count(r: &Rhythm) -> usize {
    r.iter().flatten().filter(|x| x.1 == Kind::Attack).count()
}

pub fn build(r: &Rhythm, pitches: &[Option<Note>]) -> Vec<Ev> {
    let mut ev = Vec::new();
    let mut ai = 0;
    let mut last: Option<Note> = None;
    for (b, bar) in r.iter().enumerate() {
        let mut t = b as i32 * BAR;
        for &(dur, kind) in bar {
            let p = match kind {
                Kind::Attack => {
                    let p = pitches.get(ai).copied().flatten();
                    ai += 1;
                    last = p;
                    p
                }
                Kind::Tie => last,
                Kind::Rest => None,
            };
            ev.push(Ev { p, start: t, dur, kind });
            t += dur;
        }
    }
    ev
}

/// Structural sanity of a rhythm (species 5 is user-built).
pub fn rhythm_ok(r: &Rhythm, bars: usize) -> Result<(), String> {
    if r.len() != bars {
        return Err("wrong number of bars".into());
    }
    for (b, bar) in r.iter().enumerate() {
        if bar.iter().map(|x| x.0).sum::<i32>() != BAR {
            return Err(format!("bar {} does not add up", b + 1));
        }
        for (i, &(_, k)) in bar.iter().enumerate() {
            if k == Kind::Tie {
                if i != 0 || b == 0 {
                    return Err(format!("bar {}: a tie must start the bar", b + 1));
                }
                let prev = r[b - 1].last().unwrap();
                if prev.0 != 4 || prev.1 == Kind::Rest {
                    return Err(format!("bar {}: ties need a half note before them", b + 1));
                }
            }
            if k == Kind::Rest && !(b == 0 && i == 0) {
                return Err("rests only at the very start".into());
            }
        }
    }
    if r[bars - 1] != vec![(8, Kind::Attack)] {
        return Err("the last bar must be a whole note".into());
    }
    Ok(())
}

fn push(v: &mut Vec<Issue>, rule: &str, err: bool, at: usize, msg: String) {
    if !v.iter().any(|i| i.rule == rule && i.at == at) {
        v.push(Issue { rule: rule.into(), err, at, msg });
    }
}

/// The rulebook. `full` = treat the line as finished (end-of-piece rules).
pub fn check(ch: &Challenge, r: &Rhythm, pitches: &[Option<Note>], full: bool) -> Vec<Issue> {
    let ev = build(r, pitches);
    let sp = ch.species;
    let bars = ch.cf.len();
    let cf = |e: &Ev| ch.cf[(e.start / BAR) as usize];
    let mut out: Vec<Issue> = Vec::new();
    let sounding: Vec<usize> = (0..ev.len()).filter(|&i| ev[i].kind != Kind::Rest).collect();
    let att: Vec<usize> = (0..ev.len()).filter(|&i| ev[i].kind == Kind::Attack).collect();
    let fl = ficta_letter(ch.mode);
    let pen_att = if att.len() >= 2 { Some(att[att.len() - 2]) } else { None };
    let ante_att = if att.len() >= 3 { Some(att[att.len() - 3]) } else { None };
    let final_ev = *att.last().unwrap();

    // --- pitch vocabulary and voice placement
    for &i in &sounding {
        let Some(p) = ev[i].p else { continue };
        let c = cf(&ev[i]);
        if ev[i].kind == Kind::Attack && p.a != 0 {
            let ok = (p.a == 1 && Some(p.letter()) == fl && Some(i) == pen_att)
                || (Some(i) == ante_att && raised6_ok(ch.mode, p, pen_att.and_then(|j| ev[j].p)));
            if !ok {
                push(&mut out, "chromatic", true, i, format!("{} is outside the mode (only the cadential leading tone is raised, plus in Aeolian the 6th just before it)", p.name()));
            }
        }
        if (ch.above && p.midi() < c.midi()) || (!ch.above && p.midi() > c.midi()) {
            push(&mut out, "cross", true, i, "the voices cross".into());
        }
        if harm(c, p).dd > 11 {
            push(&mut out, "spacing", false, i, "voices more than a twelfth apart".into());
        }
    }
    let known: Vec<Note> = att.iter().filter_map(|&i| ev[i].p).collect();
    if known.len() >= 2 {
        let (mn, mx) = (known.iter().map(|n| n.d).min().unwrap(), known.iter().map(|n| n.d).max().unwrap());
        if mx - mn > 9 {
            push(&mut out, "range", false, att[0], "melodic range wider than a tenth".into());
        }
    }

    // --- melodic rules between successive attacks
    let mut leaps_run: Vec<(usize, i32, i32)> = vec![]; // (event, dir, dm)
    for w in 0..att.len().saturating_sub(1) {
        let (a, b) = (att[w], att[w + 1]);
        let (Some(pa), Some(pb)) = (ev[a].p, ev[b].p) else { leaps_run.clear(); continue };
        let m = mel(pa, pb);
        if m.is_repeat() {
            if sp == 1 {
                push(&mut out, "repeat", false, b, "repeated note".into());
            } else {
                push(&mut out, "repeat", true, b, "repeated note (strike it or tie it)".into());
            }
        } else if !m.allowed() {
            push(&mut out, "melodic", true, b, format!("forbidden melodic interval {} → {}", pa.name(), pb.name()));
        }
        if m.dd.abs() >= 4 {
            if let Some(&c) = att.get(w + 2) {
                if let Some(pc) = ev[c].p {
                    let n = mel(pb, pc);
                    if !(n.is_step() && n.dir() == -m.dir()) {
                        push(&mut out, "recover", false, c, "large leap not recovered by a step back".into());
                    }
                }
            }
        }
        if m.is_leap() {
            if let Some(&(pe, pdir, pdm)) = leaps_run.last() {
                if pdir == m.dir() {
                    let total = harm(ev[pe].p.unwrap(), pb);
                    let _ = pdm;
                    if leaps_run.len() >= 2 && leaps_run[leaps_run.len() - 2].1 == m.dir() {
                        push(&mut out, "leaps", true, b, "three leaps in the same direction".into());
                    } else if !total.consonant() || total.dm > 12 {
                        push(&mut out, "outline", true, b, "two leaps outline a dissonance".into());
                    }
                } else {
                    leaps_run.clear();
                }
            }
            // remember where this leap started (the note before it)
            leaps_run.push((a, m.dir(), m.dm));
        } else {
            leaps_run.clear();
        }
    }

    for w in att.windows(4) {
        let ps: Vec<Option<Note>> = w.iter().map(|&i| ev[i].p).collect();
        if ps.iter().all(|p| p.is_some()) && ps[0] == ps[2] && ps[1] == ps[3] && ps[0] != ps[1] {
            push(&mut out, "oscillate", false, w[3], "the line wobbles back and forth between two notes".into());
        }
    }

    // --- harmonic treatment of every sounding note
    let nxt = |i: usize| sounding.iter().copied().find(|&j| j > i);
    let prv = |i: usize| sounding.iter().copied().rev().find(|&j| j < i);
    for &i in &sounding {
        let Some(p) = ev[i].p else { continue };
        let c = cf(&ev[i]);
        let h = harm(c, p);
        let downbeat = ev[i].start % BAR == 0;
        if h.unison() && i != att[0] && i != final_ev && (sp == 1 || downbeat) {
            push(&mut out, "unison", true, i, "unison in the middle of the line".into());
        }
        if ev[i].dur == 1 && !matches!(ev[i].start % BAR, 2 | 3 | 6 | 7) {
            push(&mut out, "eighths", true, i, "eighth notes belong on the 2nd or 4th quarter".into());
        }
        if h.consonant() {
            continue;
        }
        if sp == 1 {
            push(&mut out, "diss", true, i, "dissonance (first species allows consonances only)".into());
            continue;
        }
        if ev[i].kind == Kind::Tie {
            // suspension: prepared, permitted type, resolved down by step to a consonance
            let a = prv(i).unwrap();
            let prep = harm(ch.cf[(ev[a].start / BAR) as usize], p);
            if !prep.consonant() {
                push(&mut out, "susp", true, i, "suspension not prepared by a consonance".into());
            }
            let num = if ch.above { p.d - c.d } else { c.d - p.d };
            let k = num.rem_euclid(7);
            if ch.above {
                if k == 1 && num >= 8 {
                    push(&mut out, "susp98", false, i, "9–8 suspension (Fux prefers 7–6 and 4–3)".into());
                } else if !(k == 6 || k == 3) {
                    push(&mut out, "susp", true, i, "only 7–6 and 4–3 suspensions above the cantus".into());
                }
            } else if k != 1 {
                push(&mut out, "susp", true, i, "below the cantus only the 2–3 (9–10) suspension resolves well".into());
            }
            if let Some(n) = nxt(i) {
                if let Some(pn) = ev[n].p {
                    let m = mel(p, pn);
                    let hn = harm(ch.cf[(ev[n].start / BAR) as usize], pn);
                    if !(m.is_step() && m.dm < 0 && hn.consonant()) {
                        push(&mut out, "susp", true, i, "suspension must resolve down by step to a consonance".into());
                    }
                }
            }
            continue;
        }
        if downbeat {
            push(&mut out, "diss", true, i, "dissonance on the downbeat".into());
            continue;
        }
        // a bar where the chain of ties is broken follows second species (Fux)
        let broken = sp == 4 && ev[i].start >= BAR && ev.iter().any(|e| e.start == ev[i].start / BAR * BAR && e.kind == Kind::Attack);
        if sp == 4 && !broken {
            push(&mut out, "upbeat-diss", true, i, "in fourth species the attacks must be consonant".into());
            continue;
        }
        let (Some(a), Some(n)) = (prv(i), nxt(i)) else { continue };
        let (Some(pa), Some(pn)) = (ev[a].p, ev[n].p) else { continue };
        let (mp, mn) = (mel(pa, p), mel(p, pn));
        if mp.is_step() && mn.is_step() && mp.dir() == mn.dir() {
            continue; // passing tone
        }
        if mp.is_step() && mn.is_step() && mp.dir() == -mn.dir() && ev[i].dur <= 2 {
            push(&mut out, "neighbor", false, i, "neighbor-note dissonance (Fux prefers passing tones)".into());
            continue;
        }
        // nota cambiata: 2nd quarter, stepped into from above, leaps down a third,
        // lands on a consonance and turns back up by step
        if ev[i].dur == 2 && ev[i].start % BAR == 2 && mp.is_step() && mp.dm < 0 && mn.dd == -2 {
            let hn = harm(ch.cf[(ev[n].start / BAR) as usize], pn);
            let after = nxt(n).and_then(|j| ev[j].p);
            let turns = after.map(|q| mel(pn, q)).map(|m| m.is_step() && m.dm > 0);
            if hn.consonant() && turns != Some(false) {
                continue;
            }
        }
        push(&mut out, "diss", true, i, "dissonance must be a passing tone".into());
    }

    // --- motion between notes on either side of each barline
    let first_in = |b: usize| ev.iter().position(|e| e.start == b as i32 * BAR);
    let last_before = |b: usize| ev.iter().rposition(|e| e.start < b as i32 * BAR);
    for b in 1..bars {
        let (Some(y), Some(x)) = (first_in(b), last_before(b)) else { continue };
        if ev[y].kind == Kind::Tie || ev[x].kind == Kind::Rest {
            continue;
        }
        let (Some(px), Some(py)) = (ev[x].p, ev[y].p) else { continue };
        let (hx, hy) = (harm(ch.cf[b - 1], px), harm(ch.cf[b], py));
        let cm = mel(ch.cf[b - 1], ch.cf[b]);
        let pm = mel(px, py);
        let same_kind = hx.perfect() && hy.perfect() && hx.fifth() == hy.fifth();
        if same_kind && !pm.is_repeat() {
            push(&mut out, "par", true, y, format!("consecutive {}", if hy.fifth() { "fifths" } else { "octaves" }));
        } else if hy.perfect() && !pm.is_repeat() && pm.dir() == cm.dir() {
            push(&mut out, "hidden", sp == 1, y, "similar motion into a perfect consonance (hidden fifth/octave)".into());
        }
    }
    // fourth species: each break in the chain of ties is a style note
    if sp == 4 {
        for b in 1..bars.saturating_sub(1) {
            if let Some(y) = first_in(b) {
                if ev[y].kind == Kind::Attack {
                    push(&mut out, "lig", false, y, "the chain of ties breaks here (second species for a bar): Fux allows it only when no tie works".into());
                }
            }
        }
    }
    // downbeat-to-downbeat perfects (species 2, 3, 5) and attack-to-attack (species 4)
    if sp >= 2 {
        for b in 1..bars {
            let (x, y) = if sp == 4 {
                (ev.iter().position(|e| e.start == (b as i32 - 1) * BAR + 4 && e.kind == Kind::Attack),
                 ev.iter().position(|e| e.start == b as i32 * BAR + 4 && e.kind == Kind::Attack))
            } else {
                (first_in(b - 1), first_in(b))
            };
            let (Some(x), Some(y)) = (x, y) else { continue };
            if ev[x].kind == Kind::Rest || ev[y].kind == Kind::Tie || ev[x].kind == Kind::Tie {
                continue;
            }
            let (Some(px), Some(py)) = (ev[x].p, ev[y].p) else { continue };
            let (hx, hy) = (harm(cf(&ev[x]), px), harm(cf(&ev[y]), py));
            if hx.perfect() && hy.perfect() && hx.fifth() == hy.fifth() && px != py {
                // Fux (Gradus, 2nd species): a skip of a third or less between them is "hardly existing", so the
                // parallels are heard (error); a larger leap makes the ear forget the first (fine). Third species: no
                // objection (three moving quarters). Florid bars follow the species they behave like (quarters = third).
                let wide = (x..y).any(|j| {
                    ev[j].kind == Kind::Attack && ev.get(j + 1).and_then(|e| e.p).zip(ev[j].p).map(|(q, p)| mel(p, q).dd.abs() >= 3).unwrap_or(false)
                });
                let atk = (x..y).filter(|&j| ev[j].kind == Kind::Attack).count();
                let fine = sp == 3 || (sp != 4 && (wide || (sp == 5 && atk >= 3)));
                if !fine {
                    push(&mut out, "par-db", true, y, format!("{} on successive {}", if hy.fifth() { "fifths" } else { "octaves" }, if sp == 4 { "attacks" } else { "downbeats" }));
                }
            }
        }
    }
    if sp == 1 {
        let mut run = 0;
        let mut prev: Option<i32> = None;
        for &i in &att {
            let Some(p) = ev[i].p else { run = 0; prev = None; continue };
            let h = harm(cf(&ev[i]), p);
            if h.imperfect() && prev == Some(h.k) {
                run += 1;
                if run == 3 {
                    push(&mut out, "imperfect-run", false, i, "more than three parallel thirds or sixths in a row".into());
                }
            } else {
                run = 0;
            }
            prev = if h.imperfect() { Some(h.k) } else { None };
        }
    }

    // --- beginning
    if let Some(p) = ev[att[0]].p {
        let h = harm(cf(&ev[att[0]]), p);
        if !h.perfect() || (!ch.above && h.fifth()) {
            push(&mut out, "start", true, att[0], if ch.above { "begin on a unison, fifth or octave" } else { "below the cantus, begin on a unison or octave" }.into());
        }
    }
    // --- ending and cadence: judged as soon as their own notes are written
    if let Some(f) = ev[final_ev].p {
        if !harm(ch.cf[bars - 1], f).octave_or_unison() {
            push(&mut out, "end", true, final_ev, "end on a unison or octave".into());
        }
    }
    if let Some(q) = pen_att {
        if let Some(pq) = ev[q].p {
            if let Some(f) = ev[final_ev].p {
                let hq = harm(cf(&ev[q]), pq);
                let shape = if ch.above { hq.k == 5 && hq.s == 9 } else { hq.k == 2 && hq.s == 3 };
                if !shape || !mel(pq, f).is_step() {
                    push(&mut out, "cadence", true, q, if ch.above { "cadence: a major sixth opening by step to the octave" } else { "cadence: a minor third closing by step to the unison/octave" }.into());
                }
            }
            if Some(pq.letter()) == fl && pq.a == 0 {
                push(&mut out, "leading", true, q, "raise the leading tone at the cadence".into());
            }
        }
    }
    // whole-line style notes wait for the complete line
    let complete = att.iter().all(|&i| ev[i].p.is_some());
    if full && complete {
        // single climax
        let mx = known.iter().map(|n| n.midi()).max().unwrap();
        if known.iter().filter(|n| n.midi() == mx).count() > 1 {
            push(&mut out, "climax", false, att[0], "the high point appears more than once".into());
        }
        if sp == 5 {
            let mut same = 1;
            for b in 1..bars.saturating_sub(1) {
                if r[b] == r[b - 1] {
                    same += 1;
                    if same == 3 {
                        let at = ev.iter().position(|e| e.start == b as i32 * BAR).unwrap();
                        push(&mut out, "variety", false, at, "three bars in a row with the same rhythm".into());
                    }
                } else {
                    same = 1;
                }
            }
        }
    }
    if let Some(dd) = ch.inv {
        // the inverted pair, checked up to the cadence (the last two bars are free)
        let sh = if ch.above { -dd } else { dd };
        let flip = Challenge { above: !ch.above, inv: None, lo: ch.lo + sh, hi: ch.hi + sh, ..ch.clone() };
        // the moved line keeps its accidentals (ficta only ever raises: a raised 6th or leading tone stays raised)
        let moved: Vec<Option<Note>> = pitches.iter().map(|p| p.map(|n| Note::new(n.d + sh, n.a))).collect();
        let cut = (bars as i32 - 2) * BAR;
        for is in check(&flip, r, &moved, full) {
            if !INV_RULES.contains(&is.rule.as_str()) || ev[is.at].start >= cut {
                continue;
            }
            let err = is.err || is.rule == "cross";
            push(&mut out, &format!("inv-{}", is.rule), err, is.at, format!("inverted: {}", is.msg));
        }
    }
    out.sort_by_key(|i| (i.at, !i.err));
    out
}

/// Harmonic rules that also apply to the inverted pair.
pub const INV_RULES: [&str; 7] = ["diss", "susp", "upbeat-diss", "par", "hidden", "par-db", "cross"];

pub fn errors(v: &[Issue]) -> usize {
    v.iter().filter(|i| i.err).count()
}

// ------------------------------------------------------------------ generation
/// A Fux-style cantus firmus in the given mode, starting at diatonic `base`.
pub fn cantus(mode: usize, base: i32, len: usize, rng: &mut Rng) -> Vec<Note> {
    let fin = base + ((mode as i32) - base.rem_euclid(7)).rem_euclid(7);
    'outer: for _ in 0..20000 {
        let mut v = vec![fin];
        for i in 1..len - 2 {
            let prev = *v.last().unwrap();
            let r = rng.below(100);
            let step = match r {
                0..=29 => 1,
                30..=59 => -1,
                60..=69 => 2,
                70..=79 => -2,
                80..=86 => 3,
                87..=93 => -3,
                94..=96 => 4,
                _ => -4,
            };
            let n = prev + step;
            if (n - fin).abs() > 7 || n < fin - 3 {
                continue 'outer;
            }
            let _ = i;
            v.push(n);
        }
        v.push(fin + 1);
        v.push(fin);
        let notes: Vec<Note> = v.iter().map(|&d| Note::new(d, 0)).collect();
        // melodic checks
        let mut leaps = 0;
        for w in notes.windows(2) {
            let m = mel(w[0], w[1]);
            if !m.allowed() || m.is_repeat() {
                continue 'outer;
            }
            if m.is_leap() {
                leaps += 1;
            }
        }
        if leaps * 10 > (len as i32 - 1) * 4 {
            continue;
        }
        for w in notes.windows(3) {
            let (m1, m2) = (mel(w[0], w[1]), mel(w[1], w[2]));
            if m1.dd.abs() >= 3 && !(m2.is_step() && m2.dir() == -m1.dir()) {
                continue 'outer;
            }
            if m1.is_leap() && m2.is_leap() && m1.dir() == m2.dir() && !harm(w[0], w[2]).consonant() {
                continue 'outer;
            }
            // no outlined tritone F..B through a leap
            let h = harm(w[0], w[2]);
            if (m1.is_leap() || m2.is_leap()) && h.s == 6 {
                continue 'outer;
            }
        }
        let mx = notes.iter().map(|n| n.midi()).max().unwrap();
        if notes.iter().filter(|n| n.midi() == mx).count() != 1 || mx == notes[0].midi() {
            continue;
        }
        let span = notes.iter().map(|n| n.d).max().unwrap() - notes.iter().map(|n| n.d).min().unwrap();
        if span < 4 || span > 8 {
            continue;
        }
        return notes;
    }
    panic!("could not generate a cantus");
}

/// Depth-first search for an error-free counterpoint. Candidates are ordered
/// toward small melodic motion with random tie-breaks, so answers sound good.
pub fn solve(ch: &Challenge, r: &Rhythm, rng: &mut Rng, node_limit: usize) -> Option<Vec<Note>> {
    let n = attack_count(r);
    let fl = ficta_letter(ch.mode);
    let mut cur: Vec<Option<Note>> = vec![None; n];
    let mut nodes = 0;
    fn rec(i: usize, n: usize, ch: &Challenge, r: &Rhythm, cur: &mut Vec<Option<Note>>, fl: Option<usize>, rng: &mut Rng, nodes: &mut usize, limit: usize) -> bool {
        *nodes += 1;
        if *nodes > limit {
            return false;
        }
        if i == n {
            return errors(&check(ch, r, cur, true)) == 0;
        }
        let mut cands: Vec<(i32, Note)> = Vec::new();
        for d in ch.lo..=ch.hi {
            let mut notes = vec![Note::new(d, 0)];
            if i == n - 2 && Some(d.rem_euclid(7) as usize) == fl {
                notes = vec![Note::new(d, 1)];
            }
            for nt in notes {
                let prev = i.checked_sub(1).and_then(|j| cur[j]);
                let prev2 = i.checked_sub(2).and_then(|j| cur[j]);
                let mut w = match prev.map(|p| (nt.d - p.d).abs()) {
                    None => 0,
                    Some(0) => 60,
                    Some(1) => 0,
                    Some(2) => 14,
                    Some(3) => 22,
                    Some(k) => 26 + 4 * k,
                };
                if prev2 == Some(nt) {
                    w += 18; // avoid neighbor/oscillation figures in model answers
                }
                let w = w + rng.below(26) as i32;
                cands.push((w, nt));
            }
        }
        cands.sort_by_key(|c| c.0);
        for (_, nt) in cands {
            cur[i] = Some(nt);
            if errors(&check(ch, r, cur, i == n - 1)) == 0 && rec(i + 1, n, ch, r, cur, fl, rng, nodes, limit) {
                return true;
            }
        }
        cur[i] = None;
        false
    }
    if rec(0, n, ch, r, &mut cur, fl, rng, &mut nodes, node_limit) {
        Some(cur.into_iter().map(|x| x.unwrap()).collect())
    } else {
        None
    }
}
