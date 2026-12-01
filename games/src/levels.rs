//! The counterpoint ladder: one generator per level. Every puzzle is solved
//! here (with the same checker the app uses) and ships with a model answer.
//!
//!   1-5   two voices, species 1-5 (cpt.rs)
//!   6-8   invertible at the octave, tenth, twelfth (cpt.rs with `inv`)
//!   9-18  Fux in three and four voices (each species in one voice)
//!   19-23 canons (octave, fifth, florid, inversion, augmentation)
//!   24-26 chorale: figured bass, sevenths + cadential 6/4, harmonization
//!   27-37 fugue: answer, countersubject, exposition, link, episodes (sequential, modulating,
//!         invertible), middle entry, stretto hunt, pedal finale, the weekly fugue project

use crate::cpt::{self, Kind, Rhythm, BAR};
use crate::music::{mel, Note, LETTERS, LETTER_SEMIS};
use crate::poly::{self, Answer, Cfg, Chord, Copy, Notes, PVoice, Puzzle};
use crate::rng::Rng;
use serde_json::{json, Value};

pub const IDS: [&str; 40] = [
    "s1", "s2", "s3", "s4", "s5", "inv8", "inv10", "inv12", "3v1", "3v2", "3v3", "3v4", "3v5", "4v1", "4v2", "4v3", "4v4", "4v5", "can8", "can5", "canr", "cani", "cana",
    "fb", "fb7", "harm", "dim", "hc", "hc7", "ans", "cs", "expo", "link", "seq", "modep", "invep", "mid", "str", "pedal", "proj",
];

use Kind::{Attack as A, Rest as R};

pub fn make(id: &str, rng: &mut Rng) -> Value {
    // most weekly-fugue attempts die at once (no subject with a usable stretto): give it room
    let tries = if id == "proj" { 6000 } else { 400 };
    for _ in 0..tries {
        let v = match id {
            "s1" | "s2" | "s3" | "s4" | "s5" => Some(species(id[1..].parse().unwrap(), None, rng)),
            "inv8" => Some(species(1, Some(7), rng)),
            "inv10" => Some(species(1, Some(9), rng)),
            "inv12" => Some(species(2, Some(11), rng)),
            "3v1" => fux(3, None, rng),
            "3v2" => fux(3, Some(2), rng),
            "3v3" => fux(3, Some(3), rng),
            "3v4" => fux(3, Some(4), rng),
            "3v5" => fux(3, Some(5), rng),
            "4v1" => fux(4, None, rng),
            "4v2" => fux(4, Some(2), rng),
            "4v3" => fux(4, Some(3), rng),
            "4v4" => fux(4, Some(4), rng),
            "4v5" => fux(4, Some(5), rng),
            "can8" => canon(0, rng),
            "can5" => canon(1, rng),
            "canr" => canon(2, rng),
            "cani" => canon(3, rng),
            "cana" => canon(4, rng),
            "fb" => chorale(0, rng),
            "fb7" => chorale(1, rng),
            "harm" => chorale(2, rng),
            "dim" => toward_bach(0, rng),
            "hc" => toward_bach(1, rng),
            "hc7" => toward_bach(2, rng),
            "ans" => answer_level(rng),
            "cs" => countersubject(rng),
            "str" => stretto_level(rng),
            "expo" => exposition(rng),
            "link" => link_level(rng),
            "seq" => episode_level(0, rng),
            "modep" => episode_level(1, rng),
            "invep" => episode_level(2, rng),
            "mid" => middle_level(rng),
            "pedal" => pedal_level(rng),
            "proj" => project(rng),
            _ => panic!("unknown level {id}"),
        };
        if let Some(mut v) = v {
            v["level"] = json!(id);
            return v;
        }
    }
    panic!("level {id}: no puzzle after {tries} attempts (set DEBUG_PROJ=1 for the weekly fugue's reasons)");
}

// ---------------------------------------------------------------- helpers
fn rhythm_json(r: &Rhythm) -> Value {
    json!(r.iter().map(|bar| bar.iter().map(|&(d, k)| json!([d, k])).collect::<Vec<_>>()).collect::<Vec<_>>())
}
fn bars_of(bar: Vec<(i32, Kind)>, n: usize) -> Rhythm {
    vec![bar; n]
}
fn whole(n: usize) -> Rhythm {
    bars_of(vec![(8, A)], n)
}
fn voice(name: &str, rhythm: Rhythm, lo: i32, hi: i32) -> PVoice {
    let n = poly::attacks(&rhythm);
    PVoice { name: name.into(), rhythm, given: vec![None; n], copies: vec![], lo, hi, species: 0, pedal: None, free: false, lock: 0 }
}
fn clef_for(lo: i32, hi: i32) -> &'static str {
    if lo + hi >= 2 * 28 { "treble" } else { "bass" }
}
fn staves_each(p: &Puzzle) -> Value {
    json!(p.voices.iter().enumerate().map(|(v, pv)| json!({"clef": clef_for(pv.lo, pv.hi), "voices": [v]})).collect::<Vec<_>>())
}
fn grand() -> Value {
    json!([{"clef": "treble", "voices": [0, 1]}, {"clef": "bass", "voices": [2, 3]}])
}
fn key_name(cfg: &Cfg) -> String {
    let acc = match cfg.tacc {
        1 => "♯",
        -1 => "♭",
        _ => "",
    };
    if cfg.tonal {
        format!("{}{} {}", LETTERS[cfg.fin], acc, if cfg.minor { "minor" } else { "major" })
    } else {
        format!("{} {}", LETTERS[cfg.fin], cpt::mode_name(cfg.fin))
    }
}
fn tnote(cfg: &Cfg, d: i32) -> Note {
    Note::new(d, poly::key_acc(&poly::home(cfg), d.rem_euclid(7) as usize))
}
/// Verify a model, then wrap a poly puzzle for the app.
fn finish(p: Puzzle, model: Notes, staves: Value, title: &str, sub: String) -> Option<Value> {
    let full = poly::assemble(&p, &model);
    let issues = poly::check(&p, &full, true);
    if poly::errors(&issues) > 0 {
        return None;
    }
    // only the editable attacks go in the model
    let ed = poly::editable(&p);
    let model: Notes = model.iter().enumerate().map(|(v, m)| m.iter().enumerate().map(|(i, n)| if ed[v][i] { *n } else { None }).collect()).collect();
    Some(json!({"kind": "poly", "title": title, "sub": sub, "key": key_name(&p.cfg), "puzzle": p, "model": model,
                "staves": staves, "warnings": issues.len()}))
}
const MODES: [usize; 5] = [1, 2, 4, 5, 0];
const MAJOR: [(usize, i32); 7] = [(0, 0), (4, 0), (1, 0), (3, 0), (6, -1), (5, 0), (2, -1)];
const MINOR: [(usize, i32); 5] = [(5, 0), (2, 0), (1, 0), (4, 0), (0, 0)];
fn random_key(rng: &mut Rng, minor_p: usize) -> Cfg {
    let minor = rng.below(100) < minor_p;
    let (fin, tacc) = if minor { MINOR[rng.below(MINOR.len())] } else { MAJOR[rng.below(MAJOR.len())] };
    Cfg { tonal: true, fin, tacc, minor, free: true, ..Default::default() }
}

// ---------------------------------------------------------------- 1-8: two voices
pub fn species(sp: u8, inv: Option<i32>, rng: &mut Rng) -> Value {
    let (ch, r, sol, _w) = crate::make_challenge(sp, inv, rng);
    let mut v = crate::challenge_json(&ch, &r, &sol);
    v["kind"] = json!("species");
    v
}

// ---------------------------------------------------------------- 9-13: Fux in 3-4 voices
fn fux(nv: usize, special: Option<u8>, rng: &mut Rng) -> Option<Value> {
    let mode = MODES[rng.below(MODES.len())];
    let f = 21 + mode as i32 - if mode >= 4 { 7 } else { 0 }; // the bass's final: C3..E3, G2, A2
    let len = 8 + rng.below(3);
    let (names, ranges, noms): (Vec<&str>, Vec<(i32, i32)>, Vec<i32>) = if nv == 3 {
        (vec!["Upper", "Middle", "Lower"], vec![(f + 10, f + 18), (f + 5, f + 12), (f - 3, f + 6)], vec![f + 14, f + 7, f])
    } else {
        (vec!["Soprano", "Alto", "Tenor", "Bass"], vec![(f + 12, f + 19), (f + 8, f + 15), (f + 4, f + 11), (f - 3, f + 5)], vec![f + 14, f + 10, f + 7, f])
    };
    let cf_choices: Vec<usize> = if nv == 3 { vec![0, 1, 2] } else { vec![0, 2, 3] };
    let cfv = cf_choices[rng.below(cf_choices.len())];
    let cf = cpt::cantus(mode, noms[cfv], len, rng);
    let others: Vec<usize> = (0..nv).filter(|&v| v != cfv).collect();
    let spv = special.map(|_| others[rng.below(others.len())]);
    let mut voices = vec![];
    for v in 0..nv {
        let (r, sp) = match (spv, special) {
            (Some(x), Some(5)) if x == v => (florid_rhythm(len, rng), 5),
            (Some(x), Some(sp)) if x == v => (cpt::fixed_rhythm(sp, len, (sp == 2 || sp == 3) && rng.below(2) == 0), sp),
            _ => (whole(len), if v == cfv { 0 } else { 1 }),
        };
        let mut pv = voice(names[v], r, ranges[v].0, ranges[v].1);
        pv.species = sp;
        if v == cfv {
            pv.given = cf.iter().map(|&n| Some(n)).collect();
            pv.name = format!("{} (cantus)", names[v]);
            pv.lo = cf.iter().map(|n| n.d).min().unwrap();
            pv.hi = cf.iter().map(|n| n.d).max().unwrap();
        }
        voices.push(pv);
    }
    let cfg = Cfg { tonal: false, fin: mode, start: true, end: true, ..Default::default() };
    let p = Puzzle { cfg, voices };
    let sol = poly::solve_best(&p, rng, 6, 60_000)?;
    let staves = if nv == 4 { grand() } else { staves_each(&p) };
    let ord = ["", "", "second", "third", "fourth", "fifth"];
    let title = match special {
        None => format!("{} voices · first species", if nv == 3 { "Three" } else { "Four" }),
        Some(sp) => format!("{} voices · one in {} species", if nv == 3 { "Three" } else { "Four" }, ord[sp as usize]),
    };
    let title = title.as_str();
    let sub = format!("{} · cantus in the {} voice", key_name(&p.cfg), names[cfv].to_lowercase());
    finish(p, sol, staves, title, sub)
}

/// A fifth-species model rhythm: the same bar templates (and limits) as the two-voice
/// level. Ties only after a half note on beat 3; the first bar opens with a rest.
fn florid_rhythm(len: usize, rng: &mut Rng) -> Rhythm {
    let ts = cpt::templates();
    let mut r: Rhythm = vec![];
    for b in 0..len {
        if b == len - 1 {
            r.push(vec![(8, A)]);
            break;
        }
        let ok: Vec<&Vec<(i32, Kind)>> = ts
            .iter()
            .map(|(_, t)| t)
            .filter(|t| {
                let rest = t[0].1 == R;
                let tie = t[0].1 == Kind::Tie;
                let after_half = r.last().map(|p: &Vec<(i32, Kind)>| { let l = p[p.len() - 1]; l.0 == 4 && l.1 == A }).unwrap_or(false);
                (b == 0) == rest && (!tie || after_half) && !(b == len - 2 && t.len() > 3)
            })
            .collect();
        r.push(ok[rng.below(ok.len())].clone());
    }
    r
}

// ---------------------------------------------------------------- canons
const T: Kind = Kind::Tie;
const PLAIN: [&[(i32, Kind)]; 6] = [&[(4, A), (4, A)], &[(4, A), (2, A), (2, A)], &[(2, A), (2, A), (4, A)], &[(6, A), (2, A)], &[(2, A), (4, A), (2, A)], &[(8, A)]];
const FLORID: [&[(i32, Kind)]; 8] = [
    &[(4, A), (2, A), (2, A)],
    &[(2, A), (2, A), (4, A)],
    &[(3, A), (1, A), (4, A)],
    &[(2, A), (1, A), (1, A), (4, A)],
    &[(4, A), (2, A), (1, A), (1, A)],
    &[(2, A), (2, A), (2, A), (2, A)],
    &[(6, A), (2, A)],
    &[(4, A), (3, A), (1, A)],
];
const TIES: [&[(i32, Kind)]; 2] = [&[(4, T), (4, A)], &[(4, T), (2, A), (2, A)]];
/// A leader bar: no tie unless the previous bar ends on a half note; bar 0 moves.
fn canon_bar(set: &[&[(i32, Kind)]], prev: Option<&Vec<(i32, Kind)>>, tie_p: usize, rng: &mut Rng) -> Vec<(i32, Kind)> {
    let after_half = prev.map(|b| *b.last().unwrap() == (4, A)).unwrap_or(false);
    if after_half && rng.below(100) < tie_p {
        return TIES[rng.below(TIES.len())].to_vec();
    }
    loop {
        let b = set[rng.below(set.len())].to_vec();
        if prev.is_none() && b.len() == 1 {
            continue;
        }
        return b;
    }
}
/// The same line in note values `f` times as long (re-barred, tied across barlines).
pub fn scale_rhythm(bars: &[Vec<(i32, Kind)>], f: i32) -> Rhythm {
    let mut out: Rhythm = vec![vec![]; bars.len() * f as usize];
    let mut t = 0;
    for bar in bars {
        for &(d, k) in bar {
            let (mut tt, mut dd, mut kk) = (t * f, d * f, k);
            while dd > 0 {
                let b = (tt / BAR) as usize;
                let x = dd.min(BAR - tt % BAR);
                out[b].push((x, kk));
                tt += x;
                dd -= x;
                if kk == A {
                    kk = T;
                }
            }
            t += d;
        }
    }
    out
}
/// kind 0: at the octave; 1: at the fifth; 2: florid; 3: by inversion; 4: by augmentation
fn canon(kind: u8, rng: &mut Rng) -> Option<Value> {
    let mut cfg = random_key(rng, 35);
    cfg.end = true;
    let fin = cfg.fin as i32;
    let td = if fin >= 4 { 28 + fin } else { 35 + fin }; // leader's tonic, G4..F5
    let aug = kind == 4;
    let (n, m) = if aug { (8, 3) } else { let n = 8 + rng.below(3); (n, n - 3) };
    let mut lr: Rhythm = vec![];
    for b in 0..n - 2 {
        let set: &[&[(i32, Kind)]] = if kind == 2 || (aug && b >= m) { &FLORID } else { &PLAIN };
        let tie_p = if kind == 2 || aug { 35 } else { 20 };
        let bar = canon_bar(set, lr.last(), if aug && b < m { 0 } else { tie_p }, rng);
        lr.push(bar);
    }
    // a tie must not run into the cadence bars
    lr.push(vec![(4, A), (4, A)]);
    lr.push(vec![(8, A)]);
    let mut fr: Rhythm = vec![vec![(8, R)]];
    let coda: Rhythm = if aug { vec![vec![(8, A)]] } else { vec![vec![(4, A), (4, A)], vec![(8, A)]] };
    if aug {
        fr.extend(scale_rhythm(&lr[..m], 2));
    } else {
        fr.extend(lr[..m].iter().cloned());
    }
    fr.extend(coda.iter().cloned());
    let count: usize = lr[..m].iter().flatten().filter(|x| x.1 == A).count();
    let (dd, mirror, flo, fhi, what) = match kind {
        0 | 2 => (-7, None, td - 10, td, "at the octave below"),
        1 => (-4, None, td - 7, td + 3, "at the fifth below"),
        3 => (0, Some(2 * td - 7), td - 14, td - 4, "by inversion (mirrored), an octave below"),
        _ => (-7, None, td - 11, td - 1, "an octave below in doubled note values"),
    };
    let mut leader = voice("Leader", lr.clone(), td - 3, td + 7);
    leader.given[0] = Some(tnote(&cfg, td));
    leader.free = true;
    leader.lock = 1;
    let mut follower = voice("Follower", fr, flo, fhi);
    follower.copies.push(Copy { src: 0, from: 0, count, to: 0, dd, mirror, semis: None });
    let mut p = Puzzle { cfg, voices: vec![leader, follower] };
    let sol = poly::solve_best(&p, rng, 4, 80_000)?;
    // the leader's first bar comes with the puzzle
    let k0 = lr[0].iter().filter(|e| e.1 == A).count();
    for i in 0..k0 {
        if p.voices[0].given[i].is_none() {
            p.voices[0].given[i] = sol[0][i];
        }
    }
    let title = match kind {
        0 => "Canon at the octave",
        1 => "Canon at the fifth",
        2 => "Canon in florid rhythm",
        3 => "Canon by inversion",
        _ => "Canon by augmentation",
    };
    let sub = if aug {
        format!("{} · the follower plays the leader's first {m} bars {what}; the leader carries on freely. Choose the leader's rhythm as you go", key_name(&p.cfg))
    } else {
        format!("{} · the follower enters a bar later, {what}; the last two bars are a free coda. Choose the leader's rhythm as you go", key_name(&p.cfg))
    };
    let staves = staves_each(&p);
    let mut v = finish(p, sol, staves, title, sub)?;
    v["canon"] = json!({"lead": 0, "foll": 1, "delay": 1, "m": m, "aug": if aug { 2 } else { 1 }, "coda": coda.len()});
    Some(v)
}

// ---------------------------------------------------------------- 18-20: chorale
#[derive(Clone, Copy, PartialEq, Debug)]
struct Ch {
    deg: usize,
    inv: usize,
    sev: bool,
}
const fn ch(deg: usize, inv: usize, sev: bool) -> Ch {
    Ch { deg, inv, sev }
}
/// A functional progression: I ... PD (I6/4) V(7) I.
fn progression(n: usize, sevenths: bool, minor: bool, rng: &mut Rng) -> Vec<Ch> {
    let t = [ch(0, 0, false), ch(0, 1, false), ch(5, 0, false)];
    let pd: Vec<Ch> = {
        let mut v = vec![ch(3, 0, false), ch(1, 1, false), ch(3, 1, false)];
        if !minor {
            v.push(ch(1, 0, false));
        }
        if sevenths {
            v.push(ch(1, 1, true));
            if !minor {
                v.push(ch(1, 0, true));
            }
        }
        v
    };
    let d: Vec<Ch> = {
        let mut v = vec![ch(4, 0, false), ch(4, 1, false), ch(6, 1, false)];
        if sevenths {
            v.extend([ch(4, 0, true), ch(4, 1, true), ch(4, 2, true), ch(4, 3, true)]);
        }
        v
    };
    let mut seq = vec![ch(0, 0, false)];
    let cad64 = sevenths && rng.below(3) != 0;
    let tail = if cad64 { 4 } else { 3 }; // PD, (I6/4), V, I
    let mut f = 0; // 0 T, 1 PD, 2 D
    while seq.len() < n - tail {
        let r = rng.below(100);
        f = match f {
            0 => if r < 30 { 0 } else if r < 70 { 1 } else { 2 },
            1 => if r < 30 { 1 } else { 2 },
            _ => 0,
        };
        let pool: &[Ch] = match f {
            0 => &t,
            1 => &pd,
            _ => &d,
        };
        let prev = *seq.last().unwrap();
        let mut c = pool[rng.below(pool.len())];
        // V4/2 must go to I6; keep D -> T tidy
        if prev.deg == 4 && prev.inv == 3 {
            c = ch(0, 1, false);
        }
        if c == prev || (prev.deg == 4 && c.deg == 5 && prev.inv != 0) {
            continue;
        }
        if f == 2 && c.inv == 3 && seq.len() + 1 >= n - tail {
            continue;
        }
        seq.push(c);
    }
    let last_pd = pd[rng.below(pd.len())];
    let tail_c = *seq.last().unwrap();
    if tail_c == last_pd || matches!(tail_c.deg, 4 | 6) {
        return progression(n, sevenths, minor, rng);
    }
    seq.push(last_pd);
    if cad64 {
        seq.push(ch(0, 2, false));
    }
    seq.push(ch(4, 0, sevenths && rng.below(2) == 0));
    seq.push(ch(0, 0, false));
    seq
}
/// Letter and accidental of chord tone k (0 root, 1 third, 2 fifth, 3 seventh).
fn tone(cfg: &Cfg, c: Ch, k: usize) -> (usize, i32) {
    let l = (cfg.fin + c.deg + 2 * k) % 7;
    let mut a = poly::key_acc(&poly::home(cfg), l);
    if cfg.minor && (l + 7 - cfg.fin) % 7 == 6 {
        a += 1;
    }
    (l, a)
}
fn figure(cfg: &Cfg, c: Ch) -> String {
    let tones = if c.sev { 4 } else { 3 };
    let shown: Vec<&str> = match (c.sev, c.inv) {
        (false, 0) => vec![],
        (false, 1) => vec!["6"],
        (false, _) => vec!["6", "4"],
        (true, 0) => vec!["7"],
        (true, 1) => vec!["6", "5"],
        (true, 2) => vec!["4", "3"],
        _ => vec!["4", "2"],
    };
    let mut lines: Vec<String> = shown.iter().map(|s| s.to_string()).collect();
    let bass_l = tone(cfg, c, c.inv).0;
    for k in 0..tones {
        if k == c.inv {
            continue;
        }
        let (l, a) = tone(cfg, c, k);
        let sig = poly::key_acc(&poly::home(cfg), l);
        if a == sig {
            continue;
        }
        let sym = if sig < 0 { "♮" } else { "♯" };
        let num = ((l + 7 - bass_l) % 7 + 1).to_string();
        let num = if num == "1" { "8".to_string() } else { num };
        if let Some(x) = lines.iter_mut().find(|x| **x == num) {
            *x = format!("{sym}{num}");
        } else if num == "3" && !c.sev && c.inv == 0 {
            lines.push(sym.to_string());
        } else {
            lines.push(format!("{sym}{num}"));
            lines.sort_by_key(|x| std::cmp::Reverse(x.chars().filter(|ch| ch.is_ascii_digit()).collect::<String>().parse::<i32>().unwrap_or(3)));
        }
    }
    lines.join("/")
}
fn chord_of(cfg: &Cfg, c: Ch) -> Chord {
    let pcs = (0..if c.sev { 4 } else { 3 }).map(|k| { let (l, a) = tone(cfg, c, k); (LETTER_SEMIS[l] + a).rem_euclid(12) }).collect();
    Chord { pcs, degree: c.deg, fig: figure(cfg, c) }
}
/// A progression's bass: the inversion's tone in the nearest octave, with an occasional octave leap.
fn bass_for(cfg: &Cfg, prog: &[Ch], rng: &mut Rng) -> Option<Vec<Note>> {
    let mut bass: Vec<Note> = vec![];
    for (i, &c) in prog.iter().enumerate() {
        let (l, a) = tone(cfg, c, c.inv);
        let cands: Vec<i32> = (16..=28i32).filter(|d| d.rem_euclid(7) as usize == l).collect();
        let d = match bass.last() {
            None => *cands.iter().find(|&&d| d >= 19).unwrap_or(&cands[0]),
            Some(p) => {
                let mut s = cands.clone();
                s.sort_by_key(|&d| (d - p.d).abs());
                if rng.below(6) == 0 && s.len() > 1 && i + 1 < prog.len() { s[1] } else { s[0] }
            }
        };
        bass.push(Note::new(d, a));
    }
    if (bass.last().unwrap().d - 21).abs() > 5 {
        return None;
    }
    Some(bass)
}
fn chorale(kind: u8, rng: &mut Rng) -> Option<Value> {
    let mut cfg = random_key(rng, 35);
    cfg.block = true;
    cfg.start = true;
    cfg.end = true;
    cfg.satb = true;
    let bars = 4 + rng.below(2);
    let n = 2 * (bars - 1) + 1;
    let prog = progression(n, kind == 1, cfg.minor, rng);
    let mut r: Rhythm = bars_of(vec![(4, A), (4, A)], bars - 1);
    r.push(vec![(8, A)]);
    let bass = bass_for(&cfg, &prog, rng)?;
    let figs: Vec<Option<Chord>> = prog.iter().map(|&c| Some(chord_of(&cfg, c))).collect();
    cfg.figures = figs.clone();
    let mk = |name: &str, lo: i32, hi: i32| voice(name, r.clone(), lo, hi);
    let mut b = mk("Bass", 16, 28);
    b.given = bass.iter().map(|&n| Some(n)).collect();
    let p = Puzzle { cfg: cfg.clone(), voices: vec![mk("Soprano", 28, 39), mk("Alto", 25, 36), mk("Tenor", 21, 32), b] };
    let sol = poly::solve_best(&p, rng, 10, 40_000)?;
    let full = poly::assemble(&p, &sol);
    if kind < 2 {
        let title = if kind == 0 { "Figured bass · triads" } else { "Figured bass · sevenths and the cadential 6/4" };
        let sub = format!("{} · realize the figures in soprano, alto and tenor", key_name(&p.cfg));
        return finish(p, sol, grand(), title, sub);
    }
    // harmonization: the soprano is given, no figures
    let mut q = p.clone();
    q.cfg.figures = vec![];
    q.voices[0].given = full[0].clone();
    q.voices[3].given = vec![None; n];
    let model: Notes = vec![vec![None; n], full[1].clone(), full[2].clone(), full[3].clone()];
    let sub = format!("{} · write alto, tenor and bass under the melody", key_name(&q.cfg));
    finish(q, model, grand(), "Harmonize a chorale melody", sub)
}

// ---------------------------------------------------------------- toward Bach: diminution, harmonic counterpoint
/// Bar figures for a florid line over a slow bass: eighths anywhere, dotted values.
const DIM: [&[(i32, Kind)]; 12] = [
    &[(2, A), (2, A), (2, A), (2, A)],
    &[(1, A), (1, A), (1, A), (1, A), (2, A), (2, A)],
    &[(2, A), (2, A), (1, A), (1, A), (1, A), (1, A)],
    &[(1, A), (1, A), (1, A), (1, A), (1, A), (1, A), (1, A), (1, A)],
    &[(2, A), (1, A), (1, A), (2, A), (1, A), (1, A)],
    &[(3, A), (1, A), (2, A), (2, A)],
    &[(4, A), (1, A), (1, A), (1, A), (1, A)],
    &[(1, A), (1, A), (2, A), (1, A), (1, A), (2, A)],
    &[(2, A), (1, A), (1, A), (4, A)],
    &[(3, A), (1, A), (3, A), (1, A)],
    &[(4, A), (2, A), (2, A)],
    &[(2, A), (2, A), (4, A)],
];
/// After a half note on beat 3: held into the next bar (a suspension when the harmony moves).
const DIM_TIES: [&[(i32, Kind)]; 3] = [&[(4, T), (2, A), (2, A)], &[(4, T), (1, A), (1, A), (2, A)], &[(4, T), (2, A), (1, A), (1, A)]];
fn dim_rhythm(bars: usize, ties: bool, rng: &mut Rng) -> Rhythm {
    let mut r: Rhythm = vec![];
    for b in 0..bars {
        if b == bars - 1 {
            r.push(vec![(8, A)]);
            break;
        }
        let after_half = r.last().map(|p| *p.last().unwrap() == (4, A)).unwrap_or(false);
        if ties && after_half && rng.below(2) == 0 {
            r.push(DIM_TIES[rng.below(DIM_TIES.len())].to_vec());
        } else {
            r.push(DIM[rng.below(DIM.len())].to_vec());
        }
    }
    r
}
/// 0: diminution of a chord-tone frame; 1: harmonic counterpoint, one triad a bar;
/// 2: two chords a bar with sevenths.
fn toward_bach(kind: u8, rng: &mut Rng) -> Option<Value> {
    let mut cfg = random_key(rng, 35);
    let bars = 4 + rng.below(2);
    let per = if kind == 2 { 2 } else { 1 };
    let n = per * (bars - 1) + 1;
    let prog = progression(n, kind == 2, cfg.minor, rng);
    let bass = bass_for(&cfg, &prog, rng)?;
    let step_t = BAR / per as i32;
    cfg.chords = prog.iter().enumerate().map(|(i, &c)| poly::ChordAt { t: i as i32 * step_t, chord: chord_of(&cfg, c) }).collect();
    cfg.figures = prog.iter().map(|&c| Some(chord_of(&cfg, c))).collect();
    cfg.arrive = vec![region(poly::home(&cfg), (bars as i32 - 1) * BAR)];
    let br: Rhythm = if per == 2 {
        let mut r = bars_of(vec![(4, A), (4, A)], bars - 1);
        r.push(vec![(8, A)]);
        r
    } else {
        whole(bars)
    };
    let (lo, hi) = (29, 38);
    let mut b = voice("Bass", br, 16, 28);
    b.given = bass.iter().map(|&n| Some(n)).collect();
    let staves = json!([{"clef": "treble", "voices": [0]}, {"clef": "bass", "voices": [1]}]);
    let key = key_name(&cfg);
    // the frame: a chord tone per bar, moving mostly by step or third, closing by step on the tonic
    let mut frame: Vec<Note> = vec![];
    if kind == 0 {
        let ton = poly::tonic_pc(&poly::home(&cfg));
        let ok = |q: &Puzzle| poly::errors(&poly::check(q, &poly::assemble(q, &vec![vec![], vec![]]), true)) == 0;
        for _ in 0..200 {
            frame.clear();
            for bi in 0..bars {
                let c = &cfg.chords[bi].chord;
                let cands: Vec<Note> = (lo + 1..=hi - 1).flat_map(|d| (-1..=1).map(move |a| Note::new(d, a))).filter(|&nn| c.pcs.contains(&pcn(nn)) && nn.a == poly::key_acc(&poly::home(&cfg), nn.d.rem_euclid(7) as usize) + if cfg.minor && pcn(nn) == (ton + 11) % 12 { 1 } else { 0 }).collect();
                let pick: Vec<Note> = match frame.last() {
                    None => cands.iter().copied().filter(|nn| (31..=35).contains(&nn.d)).collect(),
                    Some(p) if bi == bars - 1 => cands.iter().copied().filter(|nn| pcn(*nn) == ton && (nn.d - p.d).abs() == 1).collect(),
                    Some(p) => {
                        // a repeated frame note now and then, never twice running
                        let rep_ok = frame.len() < 2 || frame[frame.len() - 2].d != p.d;
                        let r = rep_ok && rng.below(6) == 0;
                        cands.iter().copied().filter(|nn| (1..=2).contains(&(nn.d - p.d).abs()) || (nn.d == p.d && r)).collect()
                    }
                };
                if pick.is_empty() {
                    break;
                }
                frame.push(pick[rng.below(pick.len())]);
            }
            if frame.len() < bars {
                continue;
            }
            let mut f = voice("Melody", whole(bars), lo, hi);
            f.given = frame.iter().map(|&n| Some(n)).collect();
            if ok(&Puzzle { cfg: cfg.clone(), voices: vec![f, b.clone()] }) {
                break;
            }
            frame.clear();
        }
        if frame.len() != bars {
            return None;
        }
        cfg.frame = frame.iter().enumerate().map(|(i, &nn)| poly::FrameAt { t: i as i32 * BAR, n: nn }).collect();
        cfg.frame_v = 0;
    }
    // the model: a florid line, frame notes on the downbeats; the solver fills the rest
    let mr = dim_rhythm(bars, kind > 0, rng);
    let mut m = voice("Melody", mr.clone(), lo, hi);
    if kind == 0 {
        let mut k = 0;
        for (bi, bar) in mr.iter().enumerate() {
            m.given[k] = Some(frame[bi]);
            k += bar.iter().filter(|e| e.1 == A).count();
        }
    }
    let mp = Puzzle { cfg: cfg.clone(), voices: vec![m, b.clone()] };
    // keep the most shapely of several solutions
    let mut best: Option<(i32, Notes)> = None;
    for _ in 0..14 {
        let Some(sol) = poly::solve(&mp, rng, 60_000) else { continue };
        let full = poly::assemble(&mp, &sol);
        let is = poly::check(&mp, &full, true);
        if poly::errors(&is) > 0 {
            continue;
        }
        let sc = 4 * is.len() as i32 + line_shape(&cfg, &mr, &full[0]);
        if best.as_ref().map(|b| sc < b.0).unwrap_or(true) {
            best = Some((sc, full));
        }
    }
    let full = best?.1;
    let mut u = voice("Melody", mr, lo, hi);
    u.free = true;
    let p = Puzzle { cfg, voices: vec![u, b] };
    let model: Notes = vec![full[0].clone(), vec![None; bass.len()]];
    let (title, sub) = match kind {
        0 => ("Diminution: decorate a frame", format!("{key} · keep each grey frame note on its downbeat and fill the bar around it")),
        1 => ("Harmonic counterpoint: a chord a bar", format!("{key} · a florid line over a figured bass: dissonance is judged against the chord")),
        _ => ("Harmonic counterpoint: two chords a bar", format!("{key} · sevenths resolve down; suspensions, anticipations and escape tones welcome")),
    };
    finish(p, model, staves, title, sub)
}
/// Lower is better: a florid line with direction, a few leaps, some non-chord tones and no noodling.
fn line_shape(cfg: &Cfg, r: &Rhythm, line: &[Option<Note>]) -> i32 {
    let mut starts = vec![];
    let mut t = 0;
    for bar in r {
        for &(d, k) in bar {
            if k == A {
                starts.push(t);
            }
            t += d;
        }
    }
    let ns: Vec<(i32, Note)> = starts.iter().zip(line).filter_map(|(&t, n)| n.map(|n| (t, n))).collect();
    let mut sc = 0;
    let (mut leaps, mut nct) = (0, 0);
    for w in ns.windows(3) {
        let (a, b, c) = (w[0].1, w[1].1, w[2].1);
        if a.d == c.d && b.d != a.d {
            sc += 4; // there and back again
        }
    }
    for w in ns.windows(2) {
        let dd = (w[1].1.d - w[0].1.d).abs();
        if dd == 0 {
            sc += 5;
        }
        if dd >= 2 {
            leaps += 1;
        }
    }
    for &(t, n) in &ns {
        if let Some(c) = cfg.chords.iter().rev().find(|c| c.t <= t) {
            if !c.chord.pcs.contains(&pcn(n)) {
                nct += 1;
            }
        }
    }
    let m = ns.len().max(1) as i32;
    let lo = ns.iter().map(|x| x.1.d).min().unwrap_or(0);
    let hi = ns.iter().map(|x| x.1.d).max().unwrap_or(0);
    // aim for roughly a quarter leaps, a third non-chord tones, and at least a sixth of range
    sc += (4 * leaps - m).abs() + (3 * nct - m).abs() + 4 * (5 - (hi - lo)).max(0);
    sc
}
fn pcn(n: Note) -> i32 {
    n.midi().rem_euclid(12)
}

// ---------------------------------------------------------------- fugue subjects
pub struct Subject {
    pub cfg: Cfg,
    pub td: i32,         // tonic (diatonic number) of the alto register
    pub offset: i32,     // rest before the first note (eighths): upbeat subjects
    pub durs: Vec<i32>,  // eighths
    pub notes: Vec<Note>,
    pub src: Option<String>, // "Bach, WTC I, Fugue no. 2 in C minor, BWV 847 (in doubled values)"
}
impl Subject {
    pub fn len(&self) -> i32 {
        self.durs.iter().sum()
    }
    /// Bars the subject spans from the start of its first bar.
    pub fn bars(&self) -> usize {
        ((self.offset + self.len() + BAR - 1) / BAR) as usize
    }
    /// Placed `at` bars into a part of `bars` bars: (rhythm, given).
    pub fn placed(&self, at: usize, bars: usize) -> (Rhythm, Vec<Option<Note>>) {
        place(&self.durs, &self.notes, at as i32 * BAR + self.offset, bars)
    }
    fn label(&self) -> String {
        match &self.src {
            Some(s) => format!(" · subject: {s}"),
            None => String::new(),
        }
    }
}

#[derive(serde::Deserialize)]
struct RealSubject {
    src: String,
    fin: usize,
    tacc: i32,
    minor: bool,
    offset: i32,
    durs: Vec<i32>,
    notes: Vec<Note>,
    doubled: bool,
}
fn real_subjects() -> &'static Vec<RealSubject> {
    static R: std::sync::OnceLock<Vec<RealSubject>> = std::sync::OnceLock::new();
    R.get_or_init(|| serde_json::from_str(include_str!("../data/subjects.json")).expect("subjects.json"))
}
/// Sharps (+) or flats (-) in a key signature.
fn key_sig(fin: usize, tacc: i32, minor: bool) -> i32 {
    // C major = 0; each fifth up adds a sharp; letters by fifths from F
    let fifths = [0, 2, 4, -1, 1, 3, 5][fin] + 7 * tacc;
    fifths - if minor { 3 } else { 0 }
}
fn alto_tonic(fin: usize) -> i32 {
    28 + fin as i32 - if fin >= 4 { 7 } else { 0 }
}
/// Melodic check of one line (no style notes allowed when `strict`).
fn line_ok(cfg: &Cfg, durs: &[i32], notes: &[Note], offset: i32, td: i32, strict: bool) -> bool {
    let bars = ((offset + durs.iter().sum::<i32>() + BAR - 1) / BAR) as usize;
    let (r, g) = place(durs, notes, offset, bars);
    let mut pv = voice("Subject", r, td - 9, td + 12);
    pv.given = g;
    let p = Puzzle { cfg: Cfg { start: false, end: false, ..cfg.clone() }, voices: vec![pv] };
    let is = poly::check(&p, &poly::assemble(&p, &vec![vec![]]), true);
    if strict { is.is_empty() } else { poly::errors(&is) == 0 }
}
/// One of Bach's Well-Tempered Clavier subjects (duple meter), at most `max_bars` long,
/// moved to a key with at most four accidentals and to the alto register.
pub fn real_subject(rng: &mut Rng, max_bars: usize) -> Option<Subject> {
    let all = real_subjects();
    let fit: Vec<&RealSubject> = all.iter().filter(|r| r.notes.len() >= 5 && ((r.offset + r.durs.iter().sum::<i32>() + BAR - 1) / BAR) as usize <= max_bars).collect();
    if fit.is_empty() {
        return None;
    }
    let r = fit[rng.below(fit.len())];
    // transpose by a semitone if the original key is too dense to read comfortably
    let (mut dd, mut semis) = (0, 0);
    let (mut fin, mut tacc) = (r.fin, r.tacc);
    if key_sig(fin, tacc, r.minor).abs() > 4 {
        let mut best: Option<(i32, i32, i32, usize, i32)> = None;
        for (ddc, sc) in [(0, -1), (0, 1), (1, 1), (-1, -1), (1, 0), (-1, 0)] {
            let t = poly::shift(Note::new(r.fin as i32, r.tacc), ddc, sc);
            if t.a.abs() > 1 {
                continue;
            }
            let ks = key_sig(t.letter(), t.a, r.minor).abs();
            if best.map(|b| ks < b.0).unwrap_or(true) {
                best = Some((ks, ddc, sc, t.letter(), t.a));
            }
        }
        let b = best?;
        if b.0 > 4 {
            return None;
        }
        (dd, semis, fin, tacc) = (b.1, b.2, b.3, b.4);
    }
    let cfg = Cfg { tonal: true, fin, tacc, minor: r.minor, free: true, ..Default::default() };
    let td = alto_tonic(fin);
    let mut notes: Vec<Note> = r.notes.iter().map(|&n| poly::shift(n, dd, semis)).collect();
    // into the alto register: average pitch a third above the tonic
    let mean = notes.iter().map(|n| n.d).sum::<i32>() as f64 / notes.len() as f64;
    let k = ((td as f64 + 2.0 - mean) / 7.0).round() as i32;
    notes = notes.iter().map(|&n| poly::shift(n, 7 * k, 12 * k)).collect();
    if !line_ok(&cfg, &r.durs, &notes, r.offset, td, false) {
        return None;
    }
    let moved = if semis != 0 || dd != 0 { format!(", here in {}", key_name(&cfg)) } else { String::new() };
    let src = format!("{}{}{}", r.src, if r.doubled { ", in doubled note values" } else { "" }, moved);
    Some(Subject { cfg, td, offset: r.offset, durs: r.durs.clone(), notes, src: Some(src) })
}

/// A textbook subject: a head motive that outlines the tonic, a sequenced continuation
/// (Fortspinnung) in shorter values, and a cadence on 1 (or 3) reached by step.
pub fn subject(rng: &mut Rng) -> Option<Subject> {
    let cfg = Cfg { start: false, end: false, ..random_key(rng, 40) };
    let td = alto_tonic(cfg.fin);
    let offset = [0, 0, 0, 2, 2, 1][rng.below(6)];
    // heads: (scale step from the tonic, eighths)
    const HEADS: [&[(i32, i32)]; 10] = [
        &[(0, 4), (4, 4)],
        &[(0, 2), (4, 2), (3, 2), (2, 2)],
        &[(4, 2), (0, 2)],
        &[(0, 2), (2, 2), (4, 4)],
        &[(0, 3), (1, 1), (2, 2), (0, 2)],
        &[(4, 4), (5, 2), (4, 2)],
        &[(0, 2), (-1, 1), (0, 1), (4, 2)],
        &[(0, 4), (1, 2), (2, 2)],
        &[(4, 2), (3, 1), (2, 1), (1, 2)],
        &[(-3, 2), (0, 2), (1, 2), (2, 2)],
    ];
    // continuation cells: (step from the cell's first note, eighths); sequenced by a step
    const CELLS: [&[(i32, i32)]; 8] = [
        &[(0, 1), (-1, 1), (-2, 2)],
        &[(0, 1), (1, 1), (0, 1), (-1, 1)],
        &[(0, 2), (-2, 1), (-1, 1)],
        &[(0, 1), (2, 1), (1, 1), (0, 1)],
        &[(0, 1), (-1, 1), (1, 1), (0, 1)],
        &[(0, 2), (-1, 2)],
        &[(0, 2), (3, 1), (2, 1)],
        &[(0, 1), (1, 1), (2, 2)],
    ];
    let head = HEADS[rng.below(HEADS.len())];
    let cell = CELLS[rng.below(CELLS.len())];
    let seq = if rng.below(100) < 75 { -1 } else { 1 };
    let reps = 2 + rng.below(2);
    let mut steps: Vec<(i32, i32)> = head.to_vec();
    let last = head.last().unwrap().0;
    let start = last + [1, -1, 2, -2][rng.below(4)];
    for r in 0..reps as i32 {
        for &(o, d) in cell {
            steps.push((start + o + r * seq, d));
        }
    }
    // cadence: from wherever the sequence left off, step to 1 (or 3) and hold
    let now = steps.last().unwrap().0;
    let goal = if rng.below(100) < 80 { 0 } else { 2 };
    let goal = [goal - 7, goal, goal + 7].into_iter().min_by_key(|g| (g - now).abs()).unwrap();
    let mut x = now;
    let mut tail = vec![];
    while (goal - x).abs() > 1 {
        x += (goal - x).signum();
        tail.push(x);
        if tail.len() > 3 {
            return None;
        }
    }
    let approach = if x == goal { goal + if rng.below(2) == 0 { 1 } else { -1 } } else { x };
    if Some(&approach) != tail.last() {
        tail.push(approach);
    }
    for &dgr in &tail {
        steps.push((dgr, 2));
    }
    steps.push((goal, 4));
    // durations: notes of a quarter or longer start on a beat; the last note lands on a beat
    let mut t = offset;
    for &(_, d) in &steps {
        if d >= 2 && t % 2 != 0 {
            return None;
        }
        t += d;
    }
    let total = t;
    if !(12..=3 * BAR).contains(&total) || (total - 4) % 4 != 0 {
        return None;
    }
    let ds: Vec<i32> = steps.iter().map(|&(g, _)| td + g).collect();
    let durs: Vec<i32> = steps.iter().map(|&(_, d)| d).collect();
    // shape: a fifth to a ninth, one high point, not at the very end
    let (lo, hi) = (*ds.iter().min().unwrap(), *ds.iter().max().unwrap());
    if !(4..=8).contains(&(hi - lo)) || lo < td - 4 || ds.iter().filter(|&&d| d == hi).count() > 1 || *ds.last().unwrap() == hi {
        return None;
    }
    let mut notes: Vec<Note> = ds.iter().map(|&d| tnote(&cfg, d)).collect();
    // minor: raise 7 when it steps up to the tonic, and 6 when it rises to a raised 7
    if cfg.minor {
        let hk = poly::home(&cfg);
        for i in (0..notes.len() - 1).rev() {
            let (a, b) = (notes[i], notes[i + 1]);
            if poly::degree(&hk, a) == 6 && b.d == a.d + 1 {
                notes[i].a += 1;
            } else if poly::degree(&hk, a) == 5 && b.d == a.d + 1 && poly::degree(&hk, b) == 6 && b.a == poly::key_acc(&hk, b.letter()) + 1 {
                notes[i].a += 1;
            }
        }
    }
    if notes.windows(2).filter(|w| mel(w[0], w[1]).is_leap()).count() < 1 {
        return None;
    }
    if !line_ok(&cfg, &durs, &notes, offset, td, true) {
        return None;
    }
    Some(Subject { cfg, td, offset, durs, notes, src: None })
}
/// Real (Bach) about half the time when one fits, otherwise generated.
pub fn any_subject(rng: &mut Rng, max_bars: usize) -> Option<Subject> {
    if rng.below(100) < 55 {
        if let Some(s) = real_subject(rng, max_bars) {
            return Some(s);
        }
    }
    subject(rng)
}
/// The tonal answer: in the head (opening notes on 1 and 5) 5 -> 1 and 1 -> 5, then real (up a fifth).
/// The answer is an exact transposition into the dominant key.
pub fn tonal_answer(s: &Subject) -> (Vec<Note>, Vec<bool>) {
    let hk = poly::home(&s.cfg);
    let head = s.notes.iter().take_while(|&&n| matches!(poly::degree(&hk, n), 0 | 4)).count();
    let mut out = vec![];
    let mut tonal = vec![];
    for (i, &n) in s.notes.iter().enumerate() {
        if i < head && poly::degree(&hk, n) == 4 {
            out.push(poly::shift(n, 3, 5)); // up a perfect fourth: 5 -> 1
            tonal.push(true);
        } else {
            out.push(poly::shift(n, 4, 7)); // up a perfect fifth
            tonal.push(false);
        }
    }
    (out, tonal)
}
/// A tonal answer's mutation has to fall on a leap (5-1 answered 1-5, 5-3 answered 1-7): on a
/// step it would collapse to a unison or drift later, and textbooks disagree about where.
fn clean_mutation(s: &Subject, ans: &[Note], tonal: &[bool]) -> bool {
    let Some(m) = tonal.iter().rposition(|&x| x) else { return true };
    if m + 1 >= s.notes.len() {
        return true;
    }
    let (sd, ad) = (s.notes[m + 1].d - s.notes[m].d, ans[m + 1].d - ans[m].d);
    !(sd.abs() <= 1 || ad == 0 || sd.signum() != ad.signum() || !mel(ans[m], ans[m + 1]).allowed())
}
fn dom_region(cfg: &Cfg, t: i32) -> poly::Region {
    let d = poly::dominant(poly::home(cfg));
    poly::Region { t, fin: d.fin, tacc: d.tacc, minor: d.minor }
}
fn home_region(cfg: &Cfg, t: i32) -> poly::Region {
    poly::Region { t, fin: cfg.fin, tacc: cfg.tacc, minor: cfg.minor }
}
/// A rhythm that moves where the subject rests on long notes, and vice versa.
fn complement(sub: &Rhythm, rest_first: bool, rng: &mut Rng) -> Rhythm {
    let mut out: Rhythm = vec![];
    for (b, bar) in sub.iter().enumerate() {
        let k = bar.len();
        let mut cb = if k >= 4 {
            [vec![(4, A), (4, A)], vec![(4, A), (2, A), (2, A)], vec![(2, A), (2, A), (4, A)]][rng.below(3)].clone()
        } else if bar[0].0 >= 4 {
            vec![(2, A), (2, A), (4, A)]
        } else if bar[k - 1].0 >= 4 {
            vec![(4, A), (2, A), (2, A)]
        } else {
            vec![(2, A), (2, A), (2, A), (2, A)]
        };
        if b == 0 && rest_first {
            cb = match cb.len() {
                1 => vec![(4, R), (4, A)],
                2 => vec![(4, R), (2, A), (2, A)],
                _ => {
                    let mut x = cb.clone();
                    x[0] = (x[0].0, R);
                    x
                }
            };
        }
        out.push(cb);
    }
    out
}
/// Place a line starting at `offset` (eighths) in `bars` bars, splitting notes at barlines with ties.
pub fn place(durs: &[i32], notes: &[Note], offset: i32, bars: usize) -> (Rhythm, Vec<Option<Note>>) {
    let total = bars as i32 * BAR;
    let mut r: Rhythm = vec![vec![]; bars];
    let mut given = vec![];
    let mut put = |r: &mut Rhythm, t: i32, d: i32, k: Kind| {
        let (mut t, mut d, mut k) = (t, d, k);
        while d > 0 {
            let b = (t / BAR) as usize;
            let room = BAR - t % BAR;
            let x = d.min(room);
            r[b].push((x, k));
            t += x;
            d -= x;
            if k == A {
                k = Kind::Tie;
            }
        }
    };
    let mut t = 0;
    if offset > 0 {
        put(&mut r, 0, offset, R);
        t = offset;
    }
    for (i, &d) in durs.iter().enumerate() {
        put(&mut r, t, d, A);
        given.push(Some(notes[i]));
        t += d;
    }
    if t < total {
        put(&mut r, t, total - t, R);
    }
    (r, given)
}
pub fn stretto_puzzle(cfg: &Cfg, durs: &[i32], notes: &[Note], delay: i32, dd: i32, offset: i32) -> Puzzle {
    let len: i32 = durs.iter().sum();
    let bars = ((offset + delay + len + BAR - 1) / BAR) as usize;
    let moved: Vec<Note> = notes.iter().map(|&n| poly::transpose(&poly::home(cfg), n, dd)).collect();
    let (lr, lg) = place(durs, notes, offset, bars);
    let (fr, fg) = place(durs, &moved, offset + delay, bars);
    let mk = |name: &str, r: Rhythm, g: Vec<Option<Note>>| PVoice { name: name.into(), rhythm: r, given: g, copies: vec![], lo: 0, hi: 70, species: 0, pedal: None, free: false, lock: 0 };
    let lead = mk("Subject", lr, lg);
    let foll = mk("Stretto entry", fr, fg);
    let mut c = cfg.clone();
    c.start = false;
    c.end = false;
    Puzzle { cfg: c, voices: if dd > 0 { vec![foll, lead] } else { vec![lead, foll] } }
}
pub const STRETTO_DD: [i32; 6] = [7, 4, 3, -3, -4, -7];

// ---------------------------------------------------------------- fugue helpers
fn cat(parts: Vec<Rhythm>) -> Rhythm {
    parts.into_iter().flatten().collect()
}
fn rests(n: usize) -> Rhythm {
    bars_of(vec![(8, R)], n)
}
fn region(k: poly::Key, t: i32) -> poly::Region {
    poly::Region { t, fin: k.fin, tacc: k.tacc, minor: k.minor }
}
fn key_of(letter: usize, pc: i32, minor: bool) -> poly::Key {
    poly::Key { tonal: true, fin: letter, tacc: (pc - LETTER_SEMIS[letter] + 6).rem_euclid(12) - 6, minor }
}
/// Relative key (major: vi; minor: III).
fn relative(k: poly::Key) -> poly::Key {
    let pc = poly::tonic_pc(&k);
    if k.minor { key_of((k.fin + 2) % 7, pc + 3, false) } else { key_of((k.fin + 5) % 7, pc + 9, true) }
}
fn subdominant(k: poly::Key) -> poly::Key {
    key_of((k.fin + 3) % 7, poly::tonic_pc(&k) + 5, k.minor)
}
fn knote(k: &poly::Key, d: i32) -> Note {
    Note::new(d, poly::key_acc(k, d.rem_euclid(7) as usize))
}
/// Minor: raise 7 when it steps up to the tonic, and 6 when it rises to a raised 7.
fn minor_fix(k: &poly::Key, notes: &mut [Note]) {
    if !k.minor {
        return;
    }
    for i in (0..notes.len().saturating_sub(1)).rev() {
        let (a, b) = (notes[i], notes[i + 1]);
        if poly::degree(k, a) == 6 && b.d == a.d + 1 && a.a == poly::key_acc(k, a.letter()) {
            notes[i].a += 1;
        } else if poly::degree(k, a) == 5 && b.d == a.d + 1 && poly::degree(k, b) == 6 && b.a == poly::key_acc(k, b.letter()) + 1 && a.a == poly::key_acc(k, a.letter()) {
            notes[i].a += 1;
        }
    }
}
/// The subject in key `k` with its tonic at `td`: an exact transposition in the same mode,
/// otherwise moved by scale degree (generated subjects only: they are diatonic).
fn subject_in(s: &Subject, k: poly::Key, td: i32) -> Option<Vec<Note>> {
    let hk = poly::home(&s.cfg);
    if k.minor == hk.minor {
        let dd = td - s.td;
        let semis0 = poly::tonic_pc(&k) - poly::tonic_pc(&hk);
        // semitones that match the diatonic distance (each step about 12/7 semitones)
        let want = (dd as f64 * 12.0 / 7.0).round() as i32;
        let semis = (0..5).map(|o| semis0 + 12 * (o - 2)).min_by_key(|x| (x - want).abs()).unwrap();
        return Some(s.notes.iter().map(|&n| poly::shift(n, dd, semis)).collect());
    }
    if s.src.is_some() {
        return None;
    }
    let mut out: Vec<Note> = s.notes.iter().map(|n| knote(&k, td + (n.d - s.td))).collect();
    minor_fix(&k, &mut out);
    Some(out)
}
/// Turn the rests that follow a placed entry into one free note per remaining bar part.
fn free_tail(mut r: Rhythm, after: i32) -> Rhythm {
    let mut t = 0;
    for bar in r.iter_mut() {
        for e in bar.iter_mut() {
            if e.1 == R && t >= after {
                e.1 = A;
            }
            t += e.0;
        }
    }
    r
}
/// A fragment of the subject that fits in one bar: the head (from its first note) or the tail.
fn fragment(s: &Subject, head: bool) -> (Vec<i32>, Vec<Note>) {
    let (mut durs, mut notes) = (vec![], vec![]);
    if head {
        let mut t = 0;
        for (i, &d) in s.durs.iter().enumerate() {
            if t + d > BAR || (i >= 2 && t + d > 6) {
                break;
            }
            durs.push(d);
            notes.push(s.notes[i]);
            t += d;
        }
    } else {
        let mut t = 0;
        for (i, &d) in s.durs.iter().enumerate().rev() {
            if t + d > 6 {
                break;
            }
            durs.insert(0, d);
            notes.insert(0, s.notes[i]);
            t += d;
        }
    }
    (durs, notes)
}
/// One bar: the fragment, then free notes to fill the bar.
fn frag_bar(durs: &[i32]) -> Vec<(i32, Kind)> {
    let mut bar: Vec<(i32, Kind)> = durs.iter().map(|&d| (d, A)).collect();
    let mut t: i32 = durs.iter().sum();
    while t < BAR {
        let sz = [4, 2, 1].into_iter().find(|&z| t % z == 0 && t + z <= BAR).unwrap();
        bar.push((sz, A));
        t += sz;
    }
    bar
}
/// A countermelody bar: moves where `other` holds, holds where it moves.
fn against(other: &[(i32, Kind)], rng: &mut Rng) -> Vec<(i32, Kind)> {
    let busy = other.len() >= 4;
    if busy {
        [vec![(4, A), (4, A)], vec![(8, A)]][rng.below(2)].clone()
    } else {
        [vec![(2, A), (2, A), (4, A)], vec![(4, A), (2, A), (2, A)], vec![(2, A), (2, A), (2, A), (2, A)]][rng.below(3)].clone()
    }
}
/// Copies of bar 0 (by attack index) into bars 1..=steps, each `step` scale degrees further.
fn sequence_copies(model: &[(i32, Kind)], steps: usize, step: i32, src: usize) -> Vec<Copy> {
    let n = model.iter().filter(|e| e.1 == A).count();
    (1..=steps).map(|b| Copy { src, from: 0, count: n, to: n * b, dd: step * b as i32, mirror: None, semis: None }).collect()
}
/// Soprano, alto, bass ranges around the alto's tonic (diatonic numbers).
fn ranges3(td: i32) -> [(i32, i32); 3] {
    [(td + 2, td + 14), (td - 3, td + 9), (td - 11, td + 1)]
}
fn three_staves() -> Value {
    json!([{"clef": "treble", "voices": [0]}, {"clef": "treble", "voices": [1]}, {"clef": "bass", "voices": [2]}])
}

// ---------------------------------------------------------------- fugue: answer, countersubject, stretto
fn answer_level(rng: &mut Rng) -> Option<Value> {
    let s = subject(rng)?;
    let (ans, tonal) = tonal_answer(&s);
    if !clean_mutation(&s, &ans, &tonal) {
        return None;
    }
    let l = s.bars();
    let (sr, sg) = s.placed(0, 2 * l);
    let (ar, _) = place(&s.durs, &ans, l as i32 * BAR + s.offset, 2 * l);
    let mut cfg = s.cfg.clone();
    cfg.answer = Some(Answer { v: 0, from: 0, notes: ans.clone(), tonal: tonal.clone() });
    cfg.keys = vec![dom_region(&cfg, l as i32 * BAR)];
    let mut sop = voice("Soprano (answer)", ar, s.td + 1, s.td + 14);
    let mut alto = voice("Alto (subject)", sr, s.td - 4, s.td + 9);
    alto.given = sg;
    sop.lo = sop.lo.min(ans.iter().map(|n| n.d).min().unwrap());
    sop.hi = sop.hi.max(ans.iter().map(|n| n.d).max().unwrap());
    let p = Puzzle { cfg, voices: vec![sop, alto] };
    let model: Notes = vec![ans.iter().map(|&n| Some(n)).collect(), vec![None; s.notes.len()]];
    let kind = if tonal.iter().any(|&x| x) { "tonal" } else { "real" };
    let sub = format!("{} · write the answer in the dominant (real or tonal? that's the puzzle)", key_name(&p.cfg));
    let staves = staves_each(&p);
    let mut v = finish(p, model, staves, "Fugue · the answer", sub)?;
    v["answerKind"] = json!(kind);
    Some(v)
}
fn countersubject(rng: &mut Rng) -> Option<Value> {
    let s = any_subject(rng, 3)?;
    let l = s.bars();
    let (sr, sg) = s.placed(0, l);
    let cr = complement(&sr, s.offset > 0 || rng.below(2) == 0, rng);
    let mut cfg = s.cfg.clone();
    cfg.inv = Some(-7);
    cfg.indep = Some([0, 1]);
    // the model keeps its complementary rhythm; yours is free
    let mut cs = voice("Soprano (countersubject)", cr, s.td + 2, s.td + 12);
    cs.free = true;
    let mut alto = voice("Alto (subject)", sr, s.td - 4, s.td + 9);
    alto.given = sg;
    let p = Puzzle { cfg, voices: vec![cs, alto] };
    let sol = poly::solve_best(&p, rng, 4, 60_000)?;
    let sub = format!("{} · your rhythm: move while the subject holds · it must also work an octave lower{}", key_name(&p.cfg), s.label());
    let staves = staves_each(&p);
    let mut v = finish(p, sol, staves, "Fugue · invertible countersubject", sub)?;
    v["dots"] = json!(true);
    Some(v)
}
/// Every clean (delay, interval) for a stretto of `s`.
fn stretto_table(s: &Subject) -> (Vec<i32>, Vec<Vec<bool>>) {
    let len = s.len();
    let delays: Vec<i32> = (1..len / 2).map(|k| 2 * k).collect();
    let ok = STRETTO_DD
        .iter()
        .map(|&dd| {
            delays
                .iter()
                .map(|&dl| {
                    let p = stretto_puzzle(&s.cfg, &s.durs, &s.notes, dl, dd, s.offset);
                    poly::errors(&poly::check(&p, &poly::assemble(&p, &vec![vec![], vec![]]), true)) == 0
                })
                .collect()
        })
        .collect();
    (delays, ok)
}
fn stretto_level(rng: &mut Rng) -> Option<Value> {
    let s = any_subject(rng, 3)?;
    let (delays, ok) = stretto_table(&s);
    let total = ok.iter().flatten().filter(|&&x| x).count();
    if !(3..=14).contains(&total) {
        return None;
    }
    Some(json!({"kind": "stretto", "title": "Fugue · stretto hunt", "key": key_name(&s.cfg),
        "sub": format!("{} · find every entry delay and interval where the subject overlaps itself cleanly{}", key_name(&s.cfg), s.label()),
        "cfg": s.cfg, "durs": s.durs, "notes": s.notes, "offset": s.offset, "delays": delays, "dds": STRETTO_DD, "ok": ok, "total": total, "td": s.td}))
}

// ---------------------------------------------------------------- fugue: exposition and link
struct Expo {
    p: Puzzle,
    model: Notes,
}
/// Alto subject | soprano answer over the countersubject | bass subject under it.
fn expo_build(s: &Subject, rng: &mut Rng) -> Option<Expo> {
    let (ans, tonal) = tonal_answer(s);
    if !clean_mutation(s, &ans, &tonal) {
        return None;
    }
    let l = s.bars();
    let sa = s.notes.len();
    let (sub_r, sub_g) = s.placed(0, l);
    let (ans_r, _) = place(&s.durs, &ans, s.offset, l);
    let cs_r = complement(&sub_r, rng.below(2) == 0, rng);
    let cs_n = poly::attacks(&cs_r);
    let free_r: Rhythm = bars_of(vec![(4, A), (4, A)], l);
    let s_r = cat(vec![rests(l), ans_r, cs_r.clone()]);
    let a_r = cat(vec![sub_r.clone(), cs_r, free_r]);
    let b_r = cat(vec![rests(2 * l), sub_r]);
    let mut cfg = s.cfg.clone();
    cfg.answer = Some(Answer { v: 0, from: 0, notes: ans.clone(), tonal });
    let lb = l as i32 * BAR;
    cfg.keys = vec![dom_region(&cfg, lb), home_region(&cfg, 2 * lb)];
    let td = s.td;
    let rg = ranges3(td);
    let mut sop = voice("Soprano", s_r, rg[0].0, rg[0].1);
    sop.copies.push(Copy { src: 1, from: sa, count: cs_n, to: sa, dd: 3, mirror: None, semis: Some(5) });
    let mut alto = voice("Alto", a_r, rg[1].0, rg[1].1);
    for (i, g) in sub_g.into_iter().enumerate() {
        alto.given[i] = g;
    }
    let mut bass = voice("Bass", b_r, rg[2].0, rg[2].1);
    bass.copies.push(Copy { src: 1, from: 0, count: sa, to: 0, dd: -7, mirror: None, semis: Some(-12) });
    let p = Puzzle { cfg, voices: vec![sop, alto, bass] };
    let mut fixed = p.clone();
    for (i, &n) in ans.iter().enumerate() {
        fixed.voices[0].given[i] = Some(n);
    }
    if poly::errors(&poly::check(&fixed, &poly::assemble(&fixed, &vec![vec![]; 3]), false)) > 0 {
        return None;
    }
    let mut model = poly::solve_best(&fixed, rng, 3, 60_000)?;
    for (i, &n) in ans.iter().enumerate() {
        model[0][i] = Some(n);
    }
    Some(Expo { p, model })
}
fn exposition(rng: &mut Rng) -> Option<Value> {
    let s = subject(rng)?;
    let e = expo_build(&s, rng)?;
    let kind = if e.p.cfg.answer.as_ref().unwrap().tonal.iter().any(|&x| x) { "tonal" } else { "real" };
    let sub = format!("{} · answer, countersubject (it moves to the soprano for the third entry) and a free alto", key_name(&e.p.cfg));
    let mut v = finish(e.p, e.model, three_staves(), "Fugue · a three-voice exposition", sub)?;
    v["answerKind"] = json!(kind);
    Some(v)
}
/// The link: from the answer's dominant back to the tonic for the bass entry.
fn link_level(rng: &mut Rng) -> Option<Value> {
    let s = subject(rng)?;
    let (ans, _) = tonal_answer(&s);
    let l = s.bars();
    let k = 1 + usize::from(s.offset + s.len() > (l as i32 * BAR) - 2 && rng.below(2) == 0);
    let td = s.td;
    let (ans_r, ans_g) = place(&s.durs, &ans, s.offset, l);
    let cs_r = complement(&ans_r, rng.below(2) == 0, rng);
    let link_s: Rhythm = (0..k).map(|_| [vec![(4, A), (2, A), (2, A)], vec![(2, A), (2, A), (4, A)], vec![(2, A), (2, A), (2, A), (2, A)]][rng.below(3)].clone()).collect();
    let link_a: Rhythm = (0..k).map(|_| vec![(4, A), (4, A)]).collect();
    // the bass enters with the subject's first bar
    let (head_r, head_g) = {
        let mut durs = vec![];
        let mut t = s.offset;
        for &d in &s.durs {
            if t >= BAR {
                break;
            }
            durs.push(d.min(BAR - t));
            t += d;
        }
        let notes: Vec<Note> = s.notes[..durs.len()].iter().map(|&n| poly::shift(n, -7, -12)).collect();
        place(&durs, &notes, s.offset, 1)
    };
    let s_r = cat(vec![ans_r, link_s, vec![vec![(4, A), (4, A)]]]);
    let a_r = cat(vec![cs_r, link_a, vec![vec![(4, A), (4, A)]]]);
    let b_r = cat(vec![rests(l + k), head_r]);
    let mut cfg = s.cfg.clone();
    let lb = l as i32 * BAR;
    cfg.keys = vec![dom_region(&cfg, 0), home_region(&cfg, lb)];
    cfg.arrive = vec![home_region(&cfg, (l + k) as i32 * BAR)];
    let rg = ranges3(td);
    let mut sop = voice("Soprano", s_r, rg[0].0.min(td + 1), rg[0].1);
    for (i, g) in ans_g.into_iter().enumerate() {
        sop.given[i] = g;
    }
    let alto = voice("Alto", a_r, rg[1].0, rg[1].1);
    let mut bass = voice("Bass", b_r, rg[2].0, rg[2].1);
    bass.given = head_g;
    let mut p = Puzzle { cfg, voices: vec![sop, alto, bass] };
    let sol = poly::solve_best(&p, rng, 3, 80_000)?;
    // the countersubject comes with the drill: only the link and the entry bar are yours
    let a_cs = p.voices[1].rhythm[..l].iter().flatten().filter(|e| e.1 == A).count();
    for i in 0..a_cs {
        if p.voices[1].given[i].is_none() {
            p.voices[1].given[i] = sol[1][i];
        }
    }
    let sub = format!("{} · the answer has just finished in the dominant: write a {}-bar link back to {} for the bass entry (Bach usually sequences the subject's head motive here)", key_name(&p.cfg), k, key_name(&s.cfg));
    finish(p, sol, three_staves(), "Fugue · the link", sub)
}

// ---------------------------------------------------------------- fugue: episodes
/// kind 0: sequential episode (home key); 1: modulating; 2: invertible (two voices)
fn episode_level(kind: u8, rng: &mut Rng) -> Option<Value> {
    let s = any_subject(rng, 3)?;
    let hk = poly::home(&s.cfg);
    let head = rng.below(100) < 65;
    let (fd, fnotes) = fragment(&s, head);
    if fd.len() < 2 {
        return None;
    }
    let td = s.td;
    // the fragment sits in the soprano register
    let mean = fnotes.iter().map(|n| n.d).sum::<i32>() / fnotes.len() as i32;
    let up = ((td + 5 - mean) as f64 / 7.0).round() as i32;
    let fnotes: Vec<Note> = fnotes.iter().map(|&n| poly::shift(n, 7 * up, 12 * up)).collect();
    let step = [-1, -1, -1, 1, -2][rng.below(5)];
    let steps = 2;
    let sbar = frag_bar(&fd);
    let nv = if kind == 2 { 2 } else { 3 };
    let mut bars: Vec<Vec<(i32, Kind)>> = vec![sbar.clone()];
    bars.push(against(&sbar, rng));
    if nv == 3 {
        bars.push([vec![(4, A), (4, A)], vec![(8, A)], vec![(4, A), (2, A), (2, A)]][rng.below(3)].clone());
    }
    let exit: Vec<Vec<(i32, Kind)>> = vec![vec![(4, A), (2, A), (2, A)], vec![(4, A), (4, A)], vec![(4, A), (4, A)]];
    let names = if nv == 3 { vec!["Soprano", "Alto", "Bass"] } else { vec!["Upper", "Lower"] };
    let ranges = if nv == 3 { ranges3(td).to_vec() } else { vec![(td, td + 12), (td - 7, td + 5)] };
    let mut voices = vec![];
    for v in 0..nv {
        let r: Rhythm = cat(vec![vec![bars[v].clone(); steps + 1], vec![exit[v].clone()], vec![vec![(8, A)]]]);
        let mut pv = voice(names[v], r, ranges[v].0, ranges[v].1);
        pv.copies = sequence_copies(&bars[v], steps, step, v);
        voices.push(pv);
    }
    for (i, &n) in fnotes.iter().enumerate() {
        voices[0].given[i] = Some(n);
    }
    let mut cfg = Cfg { start: false, end: false, ..s.cfg.clone() };
    let exit_t = (steps as i32 + 1) * BAR;
    let target = match kind {
        1 => {
            let opts = [relative(hk), subdominant(hk), poly::dominant(hk)];
            opts[rng.below(3)]
        }
        _ => hk,
    };
    if kind == 1 {
        cfg.keys = vec![region(target, exit_t)];
    }
    cfg.arrive = vec![region(target, exit_t + BAR)];
    if kind == 2 {
        cfg.inv = Some(-7);
    }
    let p = Puzzle { cfg, voices };
    let sol = poly::solve_best(&p, rng, 3, 90_000)?;
    let what = if head { "head" } else { "tail" };
    let dir = match step { -1 => "down a step", 1 => "up a step", _ => "down a third" };
    let (title, sub) = match kind {
        0 => ("Fugue · sequential episode", format!("{} · the subject's {what} starts a sequence that moves {dir} each bar (copied for you): write the model bar so every step works, then lead back to the tonic{}", key_name(&p.cfg), s.label())),
        1 => ("Fugue · modulating episode", format!("{} · sequence the subject's {what} {dir} per bar, then turn toward {} and arrive there with a cadence{}", key_name(&p.cfg), poly::key_label(&target), s.label())),
        _ => ("Fugue · invertible episode", format!("{} · a two-voice sequence on the subject's {what}, moving {dir}: it must also work with the voices swapped (upper an octave lower){}", key_name(&p.cfg), s.label())),
    };
    let staves = if nv == 3 { three_staves() } else { staves_each(&p) };
    finish(p, sol, staves, title, sub)
}

// ---------------------------------------------------------------- fugue: middle entry, pedal finale
fn middle_level(rng: &mut Rng) -> Option<Value> {
    let s = any_subject(rng, 3)?;
    let hk = poly::home(&s.cfg);
    let target = if s.src.is_some() || rng.below(100) < 40 {
        if rng.below(2) == 0 { poly::dominant(hk) } else { subdominant(hk) }
    } else {
        relative(hk)
    };
    let which = rng.below(3);
    let td = s.td;
    let ranges = ranges3(td);
    let names = ["Soprano", "Alto", "Bass"];
    // the entry's tonic in that voice's register
    let shift_t = (poly::tonic_pc(&target) - poly::tonic_pc(&hk)).rem_euclid(12);
    let letter_shift = (target.fin as i32 - hk.fin as i32).rem_euclid(7);
    let base = td + letter_shift - if shift_t > 6 { 7 } else { 0 };
    let etd = base + [7, 0, -7][which];
    let notes = subject_in(&s, target, etd)?;
    let l = s.bars();
    let mut voices = vec![];
    for v in 0..3 {
        let mut pv = if v == which {
            let (r, g) = place(&s.durs, &notes, s.offset, l);
            let r = cat(vec![free_tail(r, s.offset + s.len()), vec![vec![(8, A)]]]);
            let mut pv = voice(names[v], r, ranges[v].0.min(notes.iter().map(|n| n.d).min().unwrap()), ranges[v].1.max(notes.iter().map(|n| n.d).max().unwrap()));
            for (i, gg) in g.into_iter().enumerate() {
                pv.given[i] = gg;
            }
            pv
        } else {
            let sub_r = place(&s.durs, &notes, s.offset, l).0;
            let r = cat(vec![complement(&sub_r, false, rng), vec![vec![(8, A)]]]);
            voice(names[v], r, ranges[v].0, ranges[v].1)
        };
        pv.species = 0;
        voices.push(pv);
    }
    let mut cfg = Cfg { start: false, end: false, ..s.cfg.clone() };
    cfg.keys = vec![region(target, 0)];
    cfg.arrive = vec![region(target, l as i32 * BAR)];
    let p = Puzzle { cfg, voices };
    let sol = poly::solve_best(&p, rng, 3, 90_000)?;
    let sub = format!("{} · a middle entry: the subject in {} ({}), with two free voices that settle into the new key and cadence there{}", key_name(&s.cfg), poly::key_label(&target), names[which].to_lowercase(), s.label());
    finish(p, sol, three_staves(), "Fugue · middle entry", sub)
}
/// A clean stretto with the follower above: (delay, interval)
/// Clean strettos that overlap at least a third of the subject: (delay, interval), tightest first.
fn strettos(s: &Subject) -> Vec<(i32, i32)> {
    let (delays, ok) = stretto_table(s);
    let mut out = vec![];
    for (a, &dd) in STRETTO_DD.iter().enumerate() {
        for (b, &x) in ok[a].iter().enumerate() {
            if x && delays[b] * 3 <= s.len() * 2 {
                out.push((delays[b], dd));
            }
        }
    }
    out.sort();
    out
}
fn pick_stretto(s: &Subject) -> Option<(i32, i32)> {
    strettos(s).into_iter().next()
}
/// Over a dominant pedal: subject and a stretto entry, then the final cadence.
fn pedal_section(s: &Subject, rng: &mut Rng, cadence: bool) -> Option<Puzzle> {
    let all = strettos(s);
    if all.is_empty() {
        return None;
    }
    // one of the tighter ones; a follower below goes in the alto, under the subject in the soprano
    let (delay, dd) = all[rng.below(all.len().min(3))];
    let td = s.td;
    let e = ((s.offset + delay + s.len() + BAR - 1) / BAR) as usize;
    let tail: Rhythm = if cadence { vec![vec![(4, A), (4, A)], vec![(8, A)]] } else { vec![] };
    let moved: Vec<Note> = s.notes.iter().map(|&n| poly::transpose(&poly::home(&s.cfg), n, dd)).collect();
    let (fr, fg) = place(&s.durs, &moved, s.offset + delay, e);
    let (lr, lg) = place(&s.durs, &s.notes, s.offset, e);
    let (fr, lr) = (free_tail(fr, s.offset + delay + s.len()), free_tail(lr, s.offset + s.len()));
    // the higher entry goes in the soprano
    let ((sr, sg), (ar, ag)) = if dd > 0 { ((fr, fg), (lr, lg)) } else { ((lr, lg.iter().map(|n| n.map(|n| poly::shift(n, 7, 12))).collect()), (fr, fg.iter().map(|n| n.map(|n| poly::shift(n, 7, 12))).collect())) };
    let rg = ranges3(td);
    let mut sop = voice("Soprano", cat(vec![sr, tail.clone()]), rg[0].0, rg[0].1);
    for (i, g) in sg.into_iter().enumerate() {
        sop.given[i] = g;
    }
    let mut alto = voice("Alto", cat(vec![ar, tail.clone()]), rg[1].0, rg[1].1);
    for (i, g) in ag.into_iter().enumerate() {
        alto.given[i] = g;
    }
    let mut br: Rhythm = vec![vec![(8, A)]];
    for _ in 1..e {
        br.push(vec![(8, Kind::Tie)]);
    }
    let mut bass = voice("Bass", cat(vec![br, tail]), rg[2].0, rg[2].1);
    bass.given[0] = Some(tnote(&s.cfg, td - 10 + if rng.below(3) == 0 { 7 } else { 0 }));
    bass.pedal = Some([0, e as i32 * BAR]);
    let mut cfg = Cfg { start: false, end: cadence, ..s.cfg.clone() };
    cfg.keys = vec![];
    let _ = rng;
    Some(Puzzle { cfg, voices: vec![sop, alto, bass] })
}
fn pedal_level(rng: &mut Rng) -> Option<Value> {
    let dbg = std::env::var("DEBUG_PROJ").is_ok();
    // a real subject only if it has a usable stretto; otherwise a generated one
    let mut s = any_subject(rng, 2)?;
    if s.src.is_some() && strettos(&s).is_empty() {
        s = subject(rng)?;
    }
    let Some(p) = pedal_section(&s, rng, true) else {
        if dbg { eprintln!("  pedal: no stretto ({})", s.src.clone().unwrap_or("generated".into())) }
        return None;
    };
    let Some(sol) = poly::solve_best(&p, rng, 3, 90_000) else {
        if dbg {
            let is = poly::check(&p, &poly::assemble(&p, &vec![vec![]; 3]), false);
            eprintln!("  pedal: no solution ({}), given errors: {:?}", s.src.clone().unwrap_or("generated".into()), is.iter().filter(|i| i.err).map(|i| i.msg.clone()).collect::<Vec<_>>());
        }
        return None;
    };
    let sub = format!("{} · the climax: subject and stretto entry over a dominant pedal (anything may clash with the pedal), then the final cadence{}", key_name(&s.cfg), s.label());
    finish(p, sol, three_staves(), "Fugue · pedal point and stretto", sub)
}

// ---------------------------------------------------------------- the weekly fugue project
/// Prepend the last bar of `prev` (with the model's notes) as given context.
fn with_context(prev: &Puzzle, prev_notes: &Notes, mut p: Puzzle) -> Puzzle {
    // keep each voice's given material in the octave nearest to where it just was; upper voices
    // that both bring given material (a stretto) move together so their interval survives
    let both = p.voices.len() >= 2 && p.voices[0].given.iter().any(|n| n.is_some()) && p.voices[1].given.iter().any(|n| n.is_some());
    let want = |v: usize| -> i32 {
        let Some(last) = prev_notes[v].iter().rev().find_map(|n| *n) else { return 0 };
        let Some(first) = p.voices[v].given.iter().find_map(|n| *n) else { return 0 };
        let k = ((last.d - first.d) as f64 / 7.0).round() as i32;
        let pv = &p.voices[v];
        let fits = pv.given.iter().flatten().all(|n| n.d + 7 * k >= pv.lo - 2 && n.d + 7 * k <= pv.hi + 2);
        if k != 0 && fits && (first.d + 7 * k - last.d).abs() < (first.d - last.d).abs() { k } else { 0 }
    };
    let ks: Vec<i32> = (0..p.voices.len()).map(|v| if both && v < 2 { want(1) } else { want(v) }).collect();
    for v in 0..p.voices.len() {
        let k = ks[v];
        if k != 0 {
            let pv = &mut p.voices[v];
            for g in pv.given.iter_mut() {
                *g = g.map(|n| poly::shift(n, 7 * k, 12 * k));
            }
        }
    }
    for v in 0..p.voices.len() {
        let pr = &prev.voices[v].rhythm;
        let mut last = pr.last().unwrap().clone();
        let n_before: usize = pr[..pr.len() - 1].iter().flatten().filter(|e| e.1 == A).count();
        let mut g: Vec<Option<Note>> = prev_notes[v][n_before..n_before + last.iter().filter(|e| e.1 == A).count()].to_vec();
        // a bar that starts in the middle of a held note restarts it as a written note
        if last[0].1 == Kind::Tie {
            last[0].1 = A;
            g.insert(0, prev_notes[v][..n_before].iter().rev().find_map(|n| *n));
        }
        let n_last = last.iter().filter(|e| e.1 == A).count();
        let pv = &mut p.voices[v];
        pv.rhythm.insert(0, last);
        let mut given = g;
        given.extend(pv.given.iter().cloned());
        pv.given = given;
        for c in pv.copies.iter_mut() {
            c.to += n_last;
            if c.src == v {
                c.from += n_last;
            }
        }
        pv.pedal = pv.pedal.map(|w| [w[0] + BAR, w[1] + BAR]);
        // a pedal still sounding at the end of the previous section stays a pedal in the context bar
        let prev_end = prev.voices[v].rhythm.len() as i32 * BAR;
        if prev.voices[v].pedal.map(|w| w[1] >= prev_end).unwrap_or(false) {
            pv.pedal = Some(match pv.pedal { Some(w) if w[0] == BAR => [0, w[1]], _ => [0, BAR] });
        }
    }
    // copies from other voices shift by that voice's context attacks
    let ctx_n: Vec<usize> = p.voices.iter().map(|pv| pv.rhythm[0].iter().filter(|e| e.1 == A).count()).collect();
    for v in 0..p.voices.len() {
        for c in p.voices[v].copies.iter_mut() {
            if c.src != v {
                c.from += ctx_n[c.src];
            }
        }
    }
    for r in p.cfg.keys.iter_mut() {
        r.t += BAR;
    }
    for r in p.cfg.arrive.iter_mut() {
        r.t += BAR;
    }
    if let Some(a) = p.cfg.answer.as_mut() {
        a.from += ctx_n[a.v];
    }
    // the context starts in the key the previous section ended in
    let prev_key = prev.cfg.keys.last().copied();
    if let Some(k) = prev_key {
        p.cfg.keys.insert(0, poly::Region { t: 0, ..k });
        if p.cfg.keys.len() == 1 || p.cfg.keys[1].t > BAR {
            p.cfg.keys.insert(1, poly::Region { t: BAR, fin: p.cfg.fin, tacc: p.cfg.tacc, minor: p.cfg.minor });
            p.cfg.keys.sort_by_key(|r| r.t);
        }
    }
    p
}
fn episode_section(s: &Subject, target: poly::Key, head: bool, rng: &mut Rng) -> Option<Puzzle> {
    let (fd, fnotes) = fragment(s, head);
    if fd.len() < 2 {
        return None;
    }
    let td = s.td;
    let mean = fnotes.iter().map(|n| n.d).sum::<i32>() / fnotes.len() as i32;
    let up = ((td + 5 - mean) as f64 / 7.0).round() as i32;
    // the fragment may start on another degree of the scale, as sequences often do
    let deg = [0, 0, -1, 1, -2, 2, 3][rng.below(7)];
    let hk = poly::home(&s.cfg);
    let fnotes: Vec<Note> = fnotes.iter().map(|&n| poly::transpose(&hk, poly::shift(n, 7 * up, 12 * up), deg)).collect();
    let step = [-1, -1, 1][rng.below(3)];
    let sbar = frag_bar(&fd);
    let bars = vec![sbar.clone(), against(&sbar, rng), vec![(4, A), (4, A)]];
    let exit: Vec<Vec<(i32, Kind)>> = vec![vec![(4, A), (2, A), (2, A)], vec![(4, A), (4, A)], vec![(4, A), (4, A)]];
    let names = ["Soprano", "Alto", "Bass"];
    let ranges = ranges3(td);
    let mut voices = vec![];
    for v in 0..3 {
        let r: Rhythm = cat(vec![vec![bars[v].clone(); 2], vec![exit[v].clone()], vec![vec![(8, A)]]]);
        let mut pv = voice(names[v], r, ranges[v].0, ranges[v].1);
        pv.copies = sequence_copies(&bars[v], 1, step, v);
        voices.push(pv);
    }
    for (i, &n) in fnotes.iter().enumerate() {
        voices[0].given[i] = Some(n);
    }
    let mut cfg = Cfg { start: false, end: false, ..s.cfg.clone() };
    cfg.keys = vec![region(target, 2 * BAR)];
    cfg.arrive = vec![region(target, 3 * BAR)];
    Some(Puzzle { cfg, voices })
}
fn entry_section(s: &Subject, key: poly::Key, which: usize, close: bool, rng: &mut Rng) -> Option<Puzzle> {
    let which = if !close && rng.below(100) < 35 { (which + 1 + rng.below(2)) % 3 } else { which };
    let hk = poly::home(&s.cfg);
    let td = s.td;
    let ranges = ranges3(td);
    let names = ["Soprano", "Alto", "Bass"];
    let shift_t = (poly::tonic_pc(&key) - poly::tonic_pc(&hk)).rem_euclid(12);
    let letter_shift = (key.fin as i32 - hk.fin as i32).rem_euclid(7);
    let base = td + letter_shift - if shift_t > 6 { 7 } else { 0 };
    let etd = base + [7, 0, -7][which];
    let notes = subject_in(s, key, etd)?;
    let l = s.bars();
    let tail: Rhythm = if close { vec![vec![(4, A), (4, A)], vec![(8, A)]] } else { vec![] };
    let mut voices = vec![];
    for v in 0..3 {
        let (sub_r, g) = place(&s.durs, &notes, s.offset, l);
        let pv = if v == which {
            let mut pv = voice(names[v], cat(vec![free_tail(sub_r, s.offset + s.len()), tail.clone()]), ranges[v].0.min(notes.iter().map(|n| n.d).min().unwrap()), ranges[v].1.max(notes.iter().map(|n| n.d).max().unwrap()));
            for (i, gg) in g.into_iter().enumerate() {
                pv.given[i] = gg;
            }
            pv
        } else {
            voice(names[v], cat(vec![complement(&sub_r, false, rng), tail.clone()]), ranges[v].0, ranges[v].1)
        };
        voices.push(pv);
    }
    let mut cfg = Cfg { start: false, end: close, ..s.cfg.clone() };
    cfg.keys = vec![region(key, 0)];
    Some(Puzzle { cfg, voices })
}
/// A short three-voice fugue in seven sections, one a day.
pub fn project(rng: &mut Rng) -> Option<Value> {
    let s = subject(rng)?;
    if pick_stretto(&s).is_none() {
        return None;
    }
    let hk = poly::home(&s.cfg);
    let rel = relative(hk);
    let sd = subdominant(hk);
    let Some(e) = expo_build(&s, rng) else {
        if std::env::var("DEBUG_PROJ").is_ok() { eprintln!("  exposition failed") }
        return None;
    };
    let mut secs: Vec<(Puzzle, Notes, &str, String)> = vec![];
    let mut cur_p = e.p.clone();
    let mut cur_n = poly::assemble(&e.p, &e.model);
    secs.push((e.p, e.model, "Exposition", format!("Subject in the alto, your answer in the soprano over the countersubject, then the bass entry. {}", key_name(&s.cfg))));
    let plan: Vec<(&str, String, Box<dyn Fn(&mut Rng) -> Option<Puzzle>>)> = vec![
        ("Episode 1", format!("Sequence the subject's head and modulate to {}.", poly::key_label(&rel)), Box::new(|r: &mut Rng| episode_section(&s, rel, true, r))),
        ("Middle entry 1", format!("The subject enters in {}; write the other two voices around it.", poly::key_label(&rel)), Box::new(|r: &mut Rng| entry_section(&s, rel, 1, false, r))),
        ("Episode 2", format!("Sequence the subject's tail and move on to {}.", poly::key_label(&sd)), Box::new(|r: &mut Rng| episode_section(&s, sd, false, r))),
        ("Middle entry 2", format!("Another entry, now in {}: two free voices again.", poly::key_label(&sd)), Box::new(|r: &mut Rng| entry_section(&s, sd, 2, false, r))),
        ("Stretto over the pedal", "Back home: a dominant pedal in the bass, the subject in the alto and a stretto entry above it.".to_string(), Box::new(|r: &mut Rng| pedal_section(&s, r, false))),
        ("Final entry and coda", format!("The last entry, in the soprano, and the final cadence in {}.", key_name(&s.cfg)), Box::new(|r: &mut Rng| entry_section(&s, hk, 0, true, r))),
    ];
    let dbg = std::env::var("DEBUG_PROJ").is_ok();
    for (title, sub, make) in plan {
        // each section gets a few tries (fresh fragment, rhythm and sequence) before the week is re-rolled
        let mut got = None;
        for _ in 0..6 {
            let Some(raw) = make(rng) else { continue };
            let p = with_context(&cur_p, &cur_n, raw);
            let is = poly::check(&p, &poly::assemble(&p, &vec![vec![]; 3]), false);
            if poly::errors(&is) > 0 {
                if dbg { for i in is.iter().filter(|i| i.err) { eprintln!("  {title}: given conflict {} v{} @{}: {}", i.rule, i.v, i.at, i.msg) } }
                continue;
            }
            if let Some(sol) = poly::solve_best(&p, rng, 2, 100_000) {
                got = Some((p, sol));
                break;
            } else if dbg {
                eprintln!("  {title}: no solution");
                std::fs::write("/tmp/fail.json", serde_json::to_string(&p).unwrap()).ok();
            }
        }
        let Some((p, sol)) = got else { return None };
        cur_n = poly::assemble(&p, &sol);
        cur_p = p.clone();
        secs.push((p, sol, title, sub));
    }
    let mut out = vec![];
    for (i, (p, sol, title, sub)) in secs.into_iter().enumerate() {
        let mut v = finish(p, sol, three_staves(), title, sub)?;
        v["ctx"] = json!(i > 0);
        out.push(v);
    }
    let (delay, dd) = pick_stretto(&s)?;
    Some(json!({"kind": "project", "title": "Weekly fugue", "key": key_name(&s.cfg), "cfg": s.cfg,
        "subject": {"durs": s.durs, "notes": s.notes, "offset": s.offset}, "stretto": [delay, dd], "sections": out}))
}
