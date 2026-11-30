//! The counterpoint ladder: one generator per level. Every puzzle is solved
//! here (with the same checker the app uses) and ships with a model answer.
//!
//!   1-5   two voices, species 1-5 (cpt.rs)
//!   6-8   invertible at the octave, tenth, twelfth (cpt.rs with `inv`)
//!   9-18  Fux in three and four voices (each species in one voice)
//!   14-17 canons
//!   18-20 chorale: figured bass, sevenths + cadential 6/4, harmonization
//!   21-24 fugue: tonal answer, invertible countersubject, stretto hunt, exposition

use crate::cpt::{self, Kind, Rhythm, BAR};
use crate::music::{mel, Note, LETTERS, LETTER_SEMIS};
use crate::poly::{self, Answer, Cfg, Chord, Copy, Notes, PVoice, Puzzle};
use crate::rng::Rng;
use serde_json::{json, Value};

pub const IDS: [&str; 29] = [
    "s1", "s2", "s3", "s4", "s5", "inv8", "inv10", "inv12", "3v1", "3v2", "3v3", "3v4", "3v5", "4v1", "4v2", "4v3", "4v4", "4v5", "can8", "can5", "canr", "cani", "fb",
    "fb7", "harm", "ans", "cs", "str", "expo",
];

use Kind::{Attack as A, Rest as R};

pub fn make(id: &str, rng: &mut Rng) -> Value {
    for _ in 0..400 {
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
            "fb" => chorale(0, rng),
            "fb7" => chorale(1, rng),
            "harm" => chorale(2, rng),
            "ans" => answer_level(rng),
            "cs" => countersubject(rng),
            "str" => stretto_level(rng),
            "expo" => exposition(rng),
            _ => panic!("unknown level {id}"),
        };
        if let Some(mut v) = v {
            v["level"] = json!(id);
            return v;
        }
    }
    panic!("level {id}: no puzzle after 400 attempts");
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
    PVoice { name: name.into(), rhythm, given: vec![None; n], copies: vec![], lo, hi, species: 0 }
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
    Cfg { tonal: true, fin, tacc, minor, ..Default::default() }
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
fn florid_bar(rng: &mut Rng) -> Vec<(i32, Kind)> {
    [vec![(4, A), (4, A)], vec![(4, A), (2, A), (2, A)], vec![(2, A), (2, A), (4, A)], vec![(2, A), (2, A), (2, A), (2, A)], vec![(4, A), (2, A), (2, A)]][rng.below(5)].clone()
}
fn canon(kind: u8, rng: &mut Rng) -> Option<Value> {
    let mut cfg = random_key(rng, 35);
    cfg.end = true;
    let fin = cfg.fin as i32;
    let td = if fin >= 4 { 28 + fin } else { 35 + fin }; // leader's tonic, G4..F5
    let n = 8 + rng.below(3);
    let mut lr: Rhythm = (0..n - 1).map(|_| if kind == 2 { florid_bar(rng) } else { vec![(4, A), (4, A)] }).collect();
    lr.push(vec![(8, A)]);
    if kind == 2 && lr[n - 2].len() > 3 {
        lr[n - 2] = vec![(4, A), (4, A)];
    }
    let mut fr: Rhythm = vec![vec![(8, R)]];
    fr.extend(lr[..n - 3].iter().cloned());
    fr.push(vec![(4, A), (4, A)]);
    fr.push(vec![(8, A)]);
    let count: usize = lr[..n - 3].iter().flatten().filter(|x| x.1 == A).count();
    let (dd, mirror, flo, fhi, what) = match kind {
        0 | 2 => (-7, None, td - 10, td, "at the octave below"),
        1 => (-4, None, td - 7, td + 3, "at the fifth below"),
        _ => (0, Some(2 * td - 7), td - 14, td - 4, "by inversion (mirrored), an octave below"),
    };
    let mut leader = voice("Leader", lr, td - 3, td + 7);
    leader.given[0] = Some(tnote(&cfg, td));
    let mut follower = voice("Follower", fr, flo, fhi);
    follower.copies.push(Copy { src: 0, from: 0, count, to: 0, dd, mirror, semis: None });
    let p = Puzzle { cfg, voices: vec![leader, follower] };
    let sol = poly::solve_best(&p, rng, 4, 80_000)?;
    let title = match kind {
        0 => "Canon at the octave",
        1 => "Canon at the fifth",
        2 => "Canon in florid rhythm",
        _ => "Canon by inversion",
    };
    let sub = format!("{} · the follower enters a bar later, {what}; the last two bars are a free coda", key_name(&p.cfg));
    let staves = staves_each(&p);
    finish(p, sol, staves, title, sub)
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
    // bass line: nearest octave, with an occasional octave leap
    let mut bass: Vec<Note> = vec![];
    for (i, &c) in prog.iter().enumerate() {
        let (l, a) = tone(&cfg, c, c.inv);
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
    let figs: Vec<Option<Chord>> = prog
        .iter()
        .map(|&c| {
            let pcs = (0..if c.sev { 4 } else { 3 }).map(|k| { let (l, a) = tone(&cfg, c, k); (LETTER_SEMIS[l] + a).rem_euclid(12) }).collect();
            Some(Chord { pcs, degree: c.deg, fig: figure(&cfg, c) })
        })
        .collect();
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

// ---------------------------------------------------------------- 21-24: fugue
struct Subject {
    cfg: Cfg,
    td: i32,           // tonic (diatonic number) of the alto register
    durs: Vec<i32>,    // eighths
    notes: Vec<Note>,
}
fn subject(rng: &mut Rng) -> Option<Subject> {
    let cfg = Cfg { start: false, end: false, ..random_key(rng, 40) };
    let fin = cfg.fin as i32;
    let td = 28 + fin - if fin >= 4 { 7 } else { 0 }; // alto tonic: G3..F4
    let b1: Vec<i32> = [vec![4, 2, 2], vec![2, 2, 2, 2], vec![2, 1, 1, 2, 2], vec![2, 2, 4], vec![4, 1, 1, 2]][rng.below(5)].clone();
    let b2: Vec<i32> = [vec![2, 2, 4], vec![1, 1, 2, 4], vec![2, 1, 1, 4], vec![2, 2, 2, 2]][rng.below(4)].clone();
    let durs: Vec<i32> = b1.iter().chain(b2.iter()).copied().collect();
    let n = durs.len();
    let start_deg: i32 = if rng.below(100) < 60 { 4 } else { 0 };
    let low5 = td >= 29 && rng.below(2) == 0;
    let mut ds: Vec<i32> = vec![if start_deg == 4 { if low5 { td - 3 } else { td + 4 } } else { td }];
    for i in 1..n {
        let prev = ds[i - 1];
        let remaining = n - i;
        let step = if i == 1 && rng.below(100) < 55 {
            // head: leap between 5 and 1
            let to = if start_deg == 4 { if low5 { td } else { [td, td + 7][rng.below(2)] } } else if td >= 29 { [td + 4, td - 3][rng.below(2)] } else { td + 4 };
            to - prev
        } else if remaining == 1 {
            // end on 1 or 3 by step
            let targets = [td, td + 2, td + 7];
            match targets.iter().find(|&&t| (t - prev).abs() == 1) {
                Some(&t) => t - prev,
                None => return None,
            }
        } else {
            [1, -1, 1, -1, -1, 2, -2, 3, -2, 1][rng.below(10)]
        };
        ds.push(prev + step);
    }
    let notes: Vec<Note> = ds.iter().map(|&d| tnote(&cfg, d)).collect();
    let span = ds.iter().max().unwrap() - ds.iter().min().unwrap();
    if !(4..=8).contains(&span) || *ds.iter().min().unwrap() < td - 4 {
        return None;
    }
    let mx = notes.iter().map(|n| n.midi()).max().unwrap();
    if notes.iter().filter(|n| n.midi() == mx).count() > 1 {
        return None;
    }
    if notes.windows(2).filter(|w| mel(w[0], w[1]).is_leap()).count() < 2 {
        return None;
    }
    // minor: the subject uses the raised leading tone when it steps up to the tonic
    let mut notes = notes;
    if cfg.minor {
        for i in 0..n - 1 {
            if poly::degree(&poly::home(&cfg), notes[i]) == 6 && notes[i + 1].d == notes[i].d + 1 {
                notes[i].a += 1;
            }
        }
    }
    // melodic rules via the checker (one voice), no style notes allowed
    let mut pv = voice("Subject", to_bars(&durs), td - 7, td + 10);
    pv.given = notes.iter().map(|&n| Some(n)).collect();
    let p = Puzzle { cfg: cfg.clone(), voices: vec![pv] };
    if !poly::check(&p, &poly::assemble(&p, &vec![vec![]]), true).is_empty() {
        return None;
    }
    Some(Subject { cfg, td, durs, notes })
}
/// Bar-aligned rhythm of attacks (durations never cross a barline here).
fn to_bars(durs: &[i32]) -> Rhythm {
    let mut r: Rhythm = vec![];
    let mut t = 0;
    for &d in durs {
        if t % BAR == 0 {
            r.push(vec![]);
        }
        r.last_mut().unwrap().push((d, A));
        t += d;
    }
    r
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
fn answer_level(rng: &mut Rng) -> Option<Value> {
    let s = subject(rng)?;
    let (ans, tonal) = tonal_answer(&s);
    let l = 2;
    let sr = to_bars(&s.durs);
    let mut srr = bars_of(vec![(8, R)], l);
    srr.extend(sr.iter().cloned());
    let mut ar = sr.clone();
    ar.extend(bars_of(vec![(8, R)], l));
    let mut cfg = s.cfg.clone();
    cfg.answer = Some(Answer { v: 0, from: 0, notes: ans.clone(), tonal: tonal.clone() });
    cfg.keys = vec![dom_region(&cfg, l as i32 * BAR)];
    let mut sop = voice("Soprano (answer)", srr, s.td + 1, s.td + 14);
    let mut alto = voice("Alto (subject)", ar, s.td - 4, s.td + 9);
    alto.given = s.notes.iter().map(|&n| Some(n)).collect();
    sop.lo = sop.lo.min(ans.iter().map(|n| n.d).min().unwrap());
    sop.hi = sop.hi.max(ans.iter().map(|n| n.d).max().unwrap());
    let p = Puzzle { cfg, voices: vec![sop, alto] };
    let model: Notes = vec![ans.iter().map(|&n| Some(n)).collect(), vec![None; s.notes.len()]];
    let kind = if tonal.iter().any(|&x| x) { "tonal" } else { "real" };
    let _ = kind;
    let sub = format!("{} · write the answer in the dominant (real or tonal? that's the puzzle)", key_name(&p.cfg));
    let staves = staves_each(&p);
    let mut v = finish(p, model, staves, "Fugue · the answer", sub)?;
    v["answerKind"] = json!(kind);
    Some(v)
}
fn countersubject(rng: &mut Rng) -> Option<Value> {
    let s = subject(rng)?;
    let sr = to_bars(&s.durs);
    let cr = complement(&sr, rng.below(2) == 0, rng);
    let mut cfg = s.cfg.clone();
    cfg.inv = Some(-7);
    let cs = voice("Soprano (countersubject)", cr, s.td + 2, s.td + 12);
    let mut alto = voice("Alto (subject)", sr, s.td - 4, s.td + 9);
    alto.given = s.notes.iter().map(|&n| Some(n)).collect();
    let p = Puzzle { cfg, voices: vec![cs, alto] };
    let sol = poly::solve_best(&p, rng, 4, 60_000)?;
    let sub = format!("{} · it must also work an octave lower, under the subject", key_name(&p.cfg));
    let staves = staves_each(&p);
    finish(p, sol, staves, "Fugue · invertible countersubject", sub)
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
pub fn stretto_puzzle(cfg: &Cfg, durs: &[i32], notes: &[Note], delay: i32, dd: i32) -> Puzzle {
    let len: i32 = durs.iter().sum();
    let bars = ((delay + len + BAR - 1) / BAR) as usize;
    let moved: Vec<Note> = notes.iter().map(|&n| poly::transpose(&poly::home(cfg), n, dd)).collect();
    let (lr, lg) = place(durs, notes, 0, bars);
    let (fr, fg) = place(durs, &moved, delay, bars);
    let mk = |name: &str, r: Rhythm, g: Vec<Option<Note>>| PVoice { name: name.into(), rhythm: r, given: g, copies: vec![], lo: 0, hi: 70, species: 0 };
    let lead = mk("Subject", lr, lg);
    let foll = mk("Stretto entry", fr, fg);
    let mut c = cfg.clone();
    c.start = false;
    c.end = false;
    Puzzle { cfg: c, voices: if dd > 0 { vec![foll, lead] } else { vec![lead, foll] } }
}
pub const STRETTO_DD: [i32; 6] = [7, 4, 3, -3, -4, -7];
fn stretto_level(rng: &mut Rng) -> Option<Value> {
    let s = subject(rng)?;
    let len: i32 = s.durs.iter().sum();
    let delays: Vec<i32> = (1..len / 2).map(|k| 2 * k).collect();
    let mut ok: Vec<Vec<bool>> = vec![];
    for &dd in &STRETTO_DD {
        ok.push(delays.iter().map(|&dl| {
            let p = stretto_puzzle(&s.cfg, &s.durs, &s.notes, dl, dd);
            poly::errors(&poly::check(&p, &poly::assemble(&p, &vec![vec![], vec![]]), true)) == 0
        }).collect());
    }
    let total = ok.iter().flatten().filter(|&&x| x).count();
    if !(3..=14).contains(&total) {
        return None;
    }
    Some(json!({"kind": "stretto", "title": "Fugue · stretto hunt", "key": key_name(&s.cfg),
        "sub": format!("{} · find every entry delay and interval where the subject overlaps itself cleanly", key_name(&s.cfg)),
        "cfg": s.cfg, "durs": s.durs, "notes": s.notes, "delays": delays, "dds": STRETTO_DD, "ok": ok, "total": total, "td": s.td}))
}
fn exposition(rng: &mut Rng) -> Option<Value> {
    let s = subject(rng)?;
    let (ans, tonal) = tonal_answer(&s);
    let l = 2usize;
    let sr = to_bars(&s.durs);
    let sa = s.notes.len();
    let rest = |n: usize| bars_of(vec![(8, R)], n);
    let cs_r = complement(&sr, rng.below(2) == 0, rng);
    let cs_n = poly::attacks(&cs_r);
    let free_r: Rhythm = bars_of(vec![(4, A), (4, A)], l);
    let cat = |parts: Vec<Rhythm>| -> Rhythm { parts.into_iter().flatten().collect() };
    // soprano: rest | answer | countersubject (copied); alto: subject | countersubject | free;
    // bass: rest | rest | subject (copied). The exposition then flows into an episode.
    let s_r = cat(vec![rest(l), sr.clone(), cs_r.clone()]);
    let a_r = cat(vec![sr.clone(), cs_r.clone(), free_r.clone()]);
    let b_r = cat(vec![rest(2 * l), sr.clone()]);
    let mut cfg = s.cfg.clone();
    cfg.answer = Some(Answer { v: 0, from: 0, notes: ans.clone(), tonal: tonal.clone() });
    let lb = l as i32 * BAR;
    cfg.keys = vec![dom_region(&cfg, lb), home_region(&cfg, 2 * lb)];
    let td = s.td;
    let mut sop = voice("Soprano", s_r, td + 1, td + 13);
    // the countersubject moves from the dominant (alto) to the tonic (soprano): up a fourth
    sop.copies.push(Copy { src: 1, from: sa, count: cs_n, to: sa, dd: 3, mirror: None, semis: Some(5) });
    let mut alto = voice("Alto", a_r, td - 5, td + 8);
    for (i, &n) in s.notes.iter().enumerate() {
        alto.given[i] = Some(n);
    }
    let mut bass = voice("Bass", b_r, td - 12, td - 3);
    bass.copies.push(Copy { src: 1, from: 0, count: sa, to: 0, dd: -7, mirror: None, semis: Some(-12) });
    let p = Puzzle { cfg, voices: vec![sop, alto, bass] };
    // the solver starts from the correct answer (the user still has to find it)
    let mut fixed = p.clone();
    for (i, &n) in ans.iter().enumerate() {
        fixed.voices[0].given[i] = Some(n);
    }
    if poly::errors(&poly::check(&fixed, &poly::assemble(&fixed, &vec![vec![]; 3]), false)) > 0 {
        return None;
    }
    let sol = poly::solve_best(&fixed, rng, 3, 60_000)?;

    let mut model = sol;
    for (i, &n) in ans.iter().enumerate() {
        model[0][i] = Some(n);
    }
    let sub = format!("{} · answer, countersubject (it moves to the soprano for the third entry) and a free alto", key_name(&p.cfg));
    let staves = json!([{"clef": "treble", "voices": [0]}, {"clef": "treble", "voices": [1]}, {"clef": "bass", "voices": [2]}]);
    let mut v = finish(p, model, staves, "Fugue · a three-voice exposition", sub)?;
    v["answerKind"] = json!(if tonal.iter().any(|&x| x) { "tonal" } else { "real" });
    Some(v)
}
