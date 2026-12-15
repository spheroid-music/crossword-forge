//! dailies — generates the daily counterpoint and pedal-steel puzzles.
//!
//!   dailies gen --from 2026-11-29 --days 60   writes puzzles/<date>-cpt.json and -steel.json
//!   dailies parity --n 3000                    random lines + verdicts for the JS checker test
//!   dailies steel C maj                        print the voicings of one triad

mod cpt;
mod levels;
mod music;
mod poly;
mod rng;
mod steel;

use clap::{Parser, Subcommand};
use cpt::{Challenge, Kind, Rhythm};
use music::Note;
use rng::Rng;
use serde_json::{json, Value};
use std::fs;

#[derive(Parser)]
struct Cli {
    #[command(subcommand)]
    cmd: Cmd,
}

#[derive(Subcommand)]
enum Cmd {
    Gen {
        #[arg(long)]
        from: String,
        #[arg(long, default_value_t = 30)]
        days: i64,
        #[arg(long, default_value = "puzzles")]
        out: String,
        /// Overwrite existing days
        #[arg(long)]
        force: bool,
    },
    Parity {
        #[arg(long, default_value_t = 3000)]
        n: usize,
        #[arg(long, default_value = "work/parity.json")]
        out: String,
    },
    Steel {
        root: String,
        quality: String,
    },
    /// Generate the ladder banks: puzzles/lv/<level>.json
    Bank {
        #[arg(long, default_value = "all")]
        level: String,
        #[arg(long, default_value_t = 60)]
        n: usize,
        #[arg(long, default_value = "puzzles/lv")]
        out: String,
    },
    /// Parity vectors for the multi-voice checker (app/poly-core.js)
    ParityPoly {
        #[arg(long, default_value = "work/parity-poly.json")]
        out: String,
        #[arg(long, default_value_t = 6)]
        per: usize,
    },
    /// Print a ladder bank's models with the checker's verdicts
    InspectLv {
        file: String,
        #[arg(long, default_value_t = 3)]
        k: usize,
    },
    /// Print sample fugue subjects (generated and real) for eyeballing
    Subjects {
        #[arg(long, default_value_t = 12)]
        n: usize,
        #[arg(long, default_value_t = 1)]
        seed: u64,
    },
    /// Print a day's model solutions with the checker's verdicts
    Inspect {
        file: String,
    },
}

// ---------------------------------------------------------------- dates
fn days_from_civil(y: i64, m: i64, d: i64) -> i64 {
    let y = if m <= 2 { y - 1 } else { y };
    let era = y.div_euclid(400);
    let yoe = y - era * 400;
    let mp = (m + 9) % 12;
    let doy = (153 * mp + 2) / 5 + d - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    era * 146097 + doe - 719468
}
fn civil_from_days(z: i64) -> (i64, i64, i64) {
    let z = z + 719468;
    let era = z.div_euclid(146097);
    let doe = z - era * 146097;
    let yoe = (doe - doe / 1460 + doe / 36524 - doe / 146096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    (if m <= 2 { yoe + era * 400 + 1 } else { yoe + era * 400 }, m, d)
}
fn parse_date(s: &str) -> i64 {
    let v: Vec<i64> = s.split('-').map(|x| x.parse().unwrap()).collect();
    days_from_civil(v[0], v[1], v[2])
}
fn fmt_date(z: i64) -> String {
    let (y, m, d) = civil_from_days(z);
    format!("{y:04}-{m:02}-{d:02}")
}

// ---------------------------------------------------------------- counterpoint
const MODES: [usize; 5] = [1, 2, 4, 5, 0]; // D E G A C

fn random_rhythm5(bars: usize, rng: &mut Rng) -> Rhythm {
    let t = cpt::templates();
    let get = |name: &str| t.iter().find(|x| x.0 == name).unwrap().1.clone();
    let mut r: Rhythm = vec![];
    let first = ["r h", "h h", "r q q", "h q q"][rng.below(4)];
    r.push(get(first));
    let pool = ["h h", "h q q", "q q h", "q q q q", "h q e e", "q e e q q", "t h", "t q q", "t q q", "t h"];
    for b in 1..bars - 1 {
        loop {
            let name = if b == bars - 2 { ["t q q", "t h", "h q q", "q q h"][rng.below(4)] } else { pool[rng.below(pool.len())] };
            let bar = get(name);
            let prev_ok = r[b - 1].last().map(|x| x.0 == 4 && x.1 != Kind::Rest).unwrap_or(false);
            if bar[0].1 == Kind::Tie && !prev_ok {
                continue;
            }
            if b >= 2 && r[b - 1] == bar && r[b - 2] == bar {
                continue;
            }
            r.push(bar);
            break;
        }
    }
    r.push(vec![(8, Kind::Attack)]);
    r
}

fn make_challenge(species: u8, inv: Option<i32>, rng: &mut Rng) -> (Challenge, Rhythm, Vec<Note>, usize) {
    for _attempt in 0..200 {
        let mode = MODES[rng.below(MODES.len())];
        let above = rng.below(2) == 0;
        let len = match species {
            3 | 5 => 8 + rng.below(3),
            _ => 9 + rng.below(4),
        };
        let fin3 = 3 * 7 + mode as i32;
        let base = if above { fin3 } else { fin3 + 7 };
        let cf = cpt::cantus(mode, base, len, rng);
        let (lo, hi) = if above { (fin3 + 2, fin3 + 12) } else { (fin3 + 7 - 10, fin3 + 7 + 2) };
        let ch = Challenge { species, mode, above, cf, lo, hi, inv };
        let mut best: Option<(usize, Rhythm, Vec<Note>)> = None;
        for _try in 0..(if species == 5 { 12 } else { 8 }) {
            let r = if species == 5 { random_rhythm5(len, rng) } else { cpt::fixed_rhythm(species, len, species == 2 && rng.below(2) == 0) };
            if let Some(sol) = cpt::solve(&ch, &r, rng, 60_000) {
                let pitches: Vec<Option<Note>> = sol.iter().map(|&n| Some(n)).collect();
                let warns = cpt::check(&ch, &r, &pitches, true).len();
                if best.as_ref().map(|b| warns < b.0).unwrap_or(true) {
                    best = Some((warns, r, sol));
                }
                if warns == 0 {
                    break;
                }
            }
        }
        if let Some((w, r, sol)) = best {
            return (ch, r, sol, w);
        }
    }
    panic!("no solvable challenge for species {species}");
}

fn rhythm_json(r: &Rhythm) -> Value {
    json!(r.iter().map(|bar| bar.iter().map(|&(d, k)| json!([d, k])).collect::<Vec<_>>()).collect::<Vec<_>>())
}

fn challenge_json(ch: &Challenge, r: &Rhythm, sol: &[Note]) -> Value {
    let mut v = json!({
        "species": ch.species, "mode": ch.mode, "modeName": format!("{} {}", music::LETTERS[ch.mode], cpt::mode_name(ch.mode)),
        "above": ch.above, "cf": ch.cf, "lo": ch.lo, "hi": ch.hi,
        "rhythm": if ch.species == 5 { Value::Null } else { rhythm_json(r) },
        "model": { "rhythm": rhythm_json(r), "pitches": sol },
    });
    if let Some(i) = ch.inv {
        v["inv"] = json!(i);
    }
    v
}

fn cpt_day(date: &str, seed: u64) -> Value {
    let mut rng = Rng::new(seed);
    let mut chs = vec![];
    for species in 1..=5u8 {
        let (ch, r, sol, warns) = make_challenge(species, None, &mut rng);
        eprintln!("  {date} species {species}: {} {} CF {} notes, model warnings {warns}", music::LETTERS[ch.mode], cpt::mode_name(ch.mode), ch.cf.len());
        chs.push(challenge_json(&ch, &r, &sol));
    }
    json!({ "id": format!("{date}-cpt"), "kind": "counterpoint", "title": "Species Counterpoint", "date": date,
            "difficulty": "Fux strict", "author": "Claude", "challenges": chs })
}

// ---------------------------------------------------------------- steel
const PC_NAMES: [&str; 12] = ["C", "D♭", "D", "E♭", "E", "F", "F♯", "G", "A♭", "A", "B♭", "B"];
fn quality(q: &str) -> ([i32; 3], &'static str) {
    match q {
        "maj" => ([0, 4, 7], ""),
        "min" => ([0, 3, 7], "m"),
        "dim" => ([0, 3, 6], "°"),
        _ => ([0, 4, 8], "+"),
    }
}

fn steel_day(date: &str, seed: u64) -> Value {
    let mut rng = Rng::new(seed ^ 0x5eed_57ee1);
    let root = rng.below(12) as i32;
    let q = ["maj", "maj", "maj", "min", "min", "min", "dim", "aug"][rng.below(8)];
    let (iv, sym) = quality(q);
    let vs = steel::enumerate(root, iv);
    let without = vs.iter().filter(|v| !v.p0).count();
    eprintln!("  {date} steel {}{}: {} voicings ({} without P0)", PC_NAMES[root as usize], sym, vs.len(), without);
    let qname = match q { "maj" => "major", "min" => "minor", "dim" => "diminished", _ => "augmented" };
    json!({ "id": format!("{date}-steel"), "kind": "steel", "title": format!("{}{} voicing hunt", PC_NAMES[root as usize], sym),
            "date": date, "difficulty": format!("{} {}", PC_NAMES[root as usize], qname), "author": "Claude",
            "root": root, "quality": q, "intervals": iv, "chord": format!("{}{}", PC_NAMES[root as usize], sym),
            "copedent": { "open": steel::OPEN, "changes": steel::changes().iter().map(|(n, c)| json!({"name": n, "pulls": c.iter().map(|&(s, d)| json!([s + 1, d])).collect::<Vec<_>>() })).collect::<Vec<_>>(),
                          "maxSpan": steel::MAX_SPAN + 1, "frets": 12 },
            "voicings": vs, "total": vs.len(), "totalNoP0": without })
}

// ---------------------------------------------------------------- parity vectors
fn parity(n: usize, out: &str) {
    let mut rng = Rng::new(2026);
    let mut cases = vec![];
    for k in 0..n {
        let inv = [None, None, None, Some(7), Some(9), Some(11)][k % 6];
        let species = if inv.is_some() { 1 + (k % 2) as u8 } else { 1 + (k % 5) as u8 };
        let mode = MODES[rng.below(5)];
        let above = rng.below(2) == 0;
        let len = 6 + rng.below(5);
        let fin3 = 3 * 7 + mode as i32;
        let cf = cpt::cantus(mode, if above { fin3 } else { fin3 + 7 }, len, &mut rng);
        let (lo, hi) = if above { (fin3 + 2, fin3 + 14) } else { (fin3 - 3, fin3 + 9) };
        let ch = Challenge { species, mode, above, cf, lo, hi, inv };
        let mut r = if species == 5 { random_rhythm5(len, &mut rng) } else { cpt::fixed_rhythm(species, len, rng.below(2) == 0) };
        if species == 4 {
            // break the chain of ties here and there
            for b in 1..len - 1 {
                if rng.below(4) == 0 {
                    r[b] = vec![(4, cpt::Kind::Attack), (4, cpt::Kind::Attack)];
                }
            }
        }
        let na = cpt::attack_count(&r);
        // half the cases are near-solutions (solver output with mutations)
        let mut pitches: Vec<Option<Note>> = if k % 2 == 0 {
            cpt::solve(&ch, &r, &mut rng, 20_000).map(|s| s.into_iter().map(Some).collect()).unwrap_or(vec![None; na])
        } else {
            vec![None; na]
        };
        for i in 0..na {
            if pitches[i].is_none() || rng.below(5) == 0 {
                let d = lo + rng.below((hi - lo + 1) as usize) as i32;
                let a = if rng.below(12) == 0 { 1 } else if rng.below(30) == 0 { -1 } else { 0 };
                pitches[i] = Some(Note::new(d, a));
            }
            if rng.below(15) == 0 {
                pitches[i] = None;
            }
        }
        // exercise the raised-6th allowance (F# G# A) and near-misses of it
        if na >= 3 && rng.below(4) == 0 {
            let l6 = (mode + 5) % 7;
            let base = lo + ((l6 as i32 - lo).rem_euclid(7));
            pitches[na - 3] = Some(Note::new(base, (rng.below(3) != 0) as i32));
            pitches[na - 2] = if rng.below(6) == 0 { None } else { Some(Note::new(base + if rng.below(5) == 0 { 2 } else { 1 }, (rng.below(4) != 0) as i32)) };
        }
        let full = rng.below(3) != 0;
        let issues = cpt::check(&ch, &r, &pitches, full);
        cases.push(json!({"ch": ch, "rhythm": rhythm_json(&r), "pitches": pitches, "full": full, "issues": issues}));
    }
    fs::write(out, serde_json::to_string(&cases).unwrap()).unwrap();
    eprintln!("wrote {n} parity cases to {out}");
}

// ---------------------------------------------------------------- ladder banks
fn bank(level: &str, n: usize, out: &str) {
    fs::create_dir_all(out).unwrap();
    let ids: Vec<&str> = if level == "all" { levels::IDS.to_vec() } else { level.split(',').collect() };
    for id in ids {
        let t0 = std::time::Instant::now();
        let threads = std::thread::available_parallelism().map(|n| n.get()).unwrap_or(2);
        let hs: Vec<_> = (0..threads).map(|t| { let id = id.to_string(); std::thread::spawn(move || {
            (t..n).step_by(threads).map(|i| {
                let seed = (i as u64 + 1).wrapping_mul(0x9E37_79B9_7F4A_7C15) ^ id.bytes().fold(7u64, |h, b| h.wrapping_mul(31).wrapping_add(b as u64));
                let mut v = levels::make(&id, &mut Rng::new(seed));
                v["n"] = json!(i);
                (i, v)
            }).collect::<Vec<_>>()
        })}).collect();
        let mut all: Vec<(usize, Value)> = hs.into_iter().flat_map(|h| h.join().unwrap()).collect();
        all.sort_by_key(|x| x.0);
        let puzzles: Vec<Value> = all.into_iter().map(|x| x.1).collect();
        let warn: u64 = puzzles.iter().filter_map(|p| p["warnings"].as_u64()).sum();
        fs::write(format!("{out}/{id}.json"), serde_json::to_string(&json!({"level": id, "puzzles": puzzles})).unwrap()).unwrap();
        eprintln!("{id}: {n} puzzles in {:.1}s (model style notes: {warn})", t0.elapsed().as_secs_f64());
    }
}

/// Every bank puzzle's model plus mutations, with the Rust verdicts.
fn parity_poly(out: &str, per: usize) {
    let mut cases = vec![];
    let mut rng = Rng::new(77);
    for id in levels::IDS.iter().skip(8) {
        let path = format!("puzzles/lv/{id}.json");
        let Ok(txt) = fs::read_to_string(&path) else { continue };
        let b: Value = serde_json::from_str(&txt).unwrap();
        for pz in b["puzzles"].as_array().unwrap().iter().take(per.max(1) * 3) {
            if pz["kind"] == "stretto" {
                let cfg: poly::Cfg = serde_json::from_value(pz["cfg"].clone()).unwrap();
                let durs: Vec<i32> = serde_json::from_value(pz["durs"].clone()).unwrap();
                let notes: Vec<Note> = serde_json::from_value(pz["notes"].clone()).unwrap();
                let off = pz["offset"].as_i64().unwrap_or(0) as i32;
                for (a, &dd) in levels::STRETTO_DD.iter().enumerate() {
                    for (b2, dl) in pz["delays"].as_array().unwrap().iter().enumerate() {
                        let p = levels::stretto_puzzle(&cfg, &durs, &notes, dl.as_i64().unwrap() as i32, dd, off);
                        let full = poly::assemble(&p, &vec![vec![], vec![]]);
                        let issues = poly::check(&p, &full, true);
                        assert_eq!(poly::errors(&issues) == 0, pz["ok"][a][b2].as_bool().unwrap());
                        cases.push(json!({"stretto": [pz["cfg"], pz["durs"], pz["notes"], dl, dd, off], "puzzle": p, "notes": full, "full": true, "issues": issues}));
                    }
                }
                continue;
            }
            let units: Vec<Value> = if pz["kind"] == "project" { pz["sections"].as_array().unwrap().clone() } else { vec![pz.clone()] };
            for pz in &units {
            let p: poly::Puzzle = serde_json::from_value(pz["puzzle"].clone()).unwrap();
            let model: poly::Notes = serde_json::from_value(pz["model"].clone()).unwrap();
            let ed = poly::editable(&p);
            for k in 0..per {
                let mut u = model.clone();
                if k > 0 {
                    for v in 0..u.len() {
                        for i in 0..u[v].len() {
                            if !ed[v][i] { continue }
                            let r = rng.below(10);
                            if r == 0 { u[v][i] = None }
                            else if r < 3 {
                                let pv = &p.voices[v];
                                let d = pv.lo + rng.below((pv.hi - pv.lo + 1) as usize) as i32;
                                let a = poly::key_acc(&poly::key_at(&p.cfg, 0), d.rem_euclid(7) as usize) + if rng.below(8) == 0 { 1 } else { 0 };
                                u[v][i] = Some(Note::new(d, a));
                            }
                        }
                    }
                }
                let full = poly::assemble(&p, &u);
                let f = k % 3 != 1;
                cases.push(json!({"puzzle": p, "user": u, "notes": full, "full": f, "issues": poly::check(&p, &full, f)}));
            }
            // fourth species in 3-4 voices with the chain of ties broken in some bars (the app's tie key):
            // the bar's downbeat becomes an attack, a new note goes in (a step from the held one)
            for v4 in 0..p.voices.len() {
                if p.voices[v4].species != 4 { continue }
                for _ in 0..per.max(1) {
                    let mut q = p.clone();
                    let mut u = model.clone();
                    let nb = q.voices[v4].rhythm.len();
                    for b in 1..nb.saturating_sub(1) {
                        if rng.below(3) != 0 || q.voices[v4].rhythm[b][0].1 != Kind::Tie { continue }
                        let idx = q.voices[v4].rhythm[..b].iter().flatten().filter(|e| e.1 == Kind::Attack).count();
                        q.voices[v4].rhythm[b][0].1 = Kind::Attack;
                        q.voices[v4].given.insert(idx, None);
                        let prev = if idx > 0 { u[v4].get(idx - 1).copied().flatten() } else { None };
                        let n = prev.map(|n| poly::shift(n, if rng.below(2) == 0 { 1 } else { -1 }, 4));
                        if u[v4].len() >= idx { u[v4].insert(idx, if rng.below(6) == 0 { None } else { n }) }
                    }
                    let full = poly::assemble(&q, &u);
                    cases.push(json!({"puzzle": q, "user": u, "notes": full, "full": true, "issues": poly::check(&q, &full, true)}));
                }
            }
            // a free countersubject written in the subject's own rhythm (a third above it)
            if let Some([uv, sv]) = p.cfg.indep {
                let mut q = p.clone();
                q.voices[uv].rhythm = q.voices[sv].rhythm.clone();
                let sub: Vec<Option<Note>> = q.voices[sv].given.clone();
                q.voices[uv].given = vec![None; sub.len()];
                let mut u: poly::Notes = vec![vec![]; q.voices.len()];
                u[uv] = sub.iter().map(|n| n.map(|n| poly::shift(n, 2, 4))).collect();
                u[sv] = vec![None; sub.len()];
                let full = poly::assemble(&q, &u);
                cases.push(json!({"puzzle": q, "user": u, "notes": full, "full": true, "issues": poly::check(&q, &full, true)}));
            }
            }
        }
    }
    fs::write(out, serde_json::to_string(&cases).unwrap()).unwrap();
    eprintln!("wrote {} poly parity cases to {out}", cases.len());
}

fn main() {
    match Cli::parse().cmd {
        Cmd::Gen { from, days, out, force } => {
            let start = parse_date(&from);
            let threads = std::thread::available_parallelism().map(|n| n.get()).unwrap_or(2);
            let days_v: Vec<i64> = (start..start + days).collect();
            let chunks: Vec<Vec<i64>> = (0..threads).map(|t| days_v.iter().copied().skip(t).step_by(threads).collect()).collect();
            let hs: Vec<_> = chunks.into_iter().map(|chunk| { let out = out.clone(); std::thread::spawn(move || for z in chunk {
                let date = fmt_date(z);
                let seed = (z as u64).wrapping_mul(0x9E37_79B9_7F4A_7C15);
                let cp = format!("{out}/{date}-cpt.json");
                if force || !std::path::Path::new(&cp).exists() {
                    fs::write(&cp, serde_json::to_string(&cpt_day(&date, seed)).unwrap()).unwrap();
                }
                let st = format!("{out}/{date}-steel.json");
                if force || !std::path::Path::new(&st).exists() {
                    fs::write(&st, serde_json::to_string(&steel_day(&date, seed)).unwrap()).unwrap();
                }
            })}).collect();
            for h in hs { h.join().unwrap(); }
        }
        Cmd::Parity { n, out } => parity(n, &out),
        Cmd::Bank { level, n, out } => bank(&level, n, &out),
        Cmd::InspectLv { file, k } => {
            let b: Value = serde_json::from_str(&fs::read_to_string(file).unwrap()).unwrap();
            for pz in b["puzzles"].as_array().unwrap().iter().take(k) {
                println!("== {} | {}", pz["title"], pz["sub"]);
                if pz["kind"] != "poly" { println!("{}", if pz["kind"] == "stretto" { format!("ok {} total {}", pz["ok"], pz["total"]) } else { String::new() }); continue }
                let p: poly::Puzzle = serde_json::from_value(pz["puzzle"].clone()).unwrap();
                let m: poly::Notes = serde_json::from_value(pz["model"].clone()).unwrap();
                let full = poly::assemble(&p, &m);
                for (v, pv) in p.voices.iter().enumerate() {
                    let ev = cpt::build(&pv.rhythm, &full[v]);
                    println!("  {:<22} {}", pv.name, ev.iter().map(|e| match e.kind { Kind::Rest => format!("r{}", e.dur), Kind::Tie => format!("~{}", e.p.map(|n| n.name()).unwrap_or("?".into())), _ => format!("{}/{}", e.p.map(|n| n.name()).unwrap_or("?".into()), e.dur) }).collect::<Vec<_>>().join(" "));
                }
                if !p.cfg.figures.is_empty() { println!("  figs: {}", p.cfg.figures.iter().map(|f| f.as_ref().map(|c| format!("{}[{}]", c.degree + 1, c.fig)).unwrap_or_default()).collect::<Vec<_>>().join(" ")); }
                for i in poly::check(&p, &full, true) { println!("    {} {} v{} @{}: {}", if i.err { "ERR " } else { "warn" }, i.rule, i.v, i.at, i.msg); }
            }
        }
        Cmd::ParityPoly { out, per } => parity_poly(&out, per),
        Cmd::Subjects { n, seed } => {
            let mut rng = Rng::new(seed);
            let show = |s: &levels::Subject| {
                let mut t = s.offset;
                let notes: Vec<String> = s.notes.iter().zip(&s.durs).map(|(n, &d)| { let x = format!("{}{}/{}", if t % 8 == 0 { "| " } else { "" }, n.name(), d); t += d; x }).collect();
                println!("  {} off {} · {}{}", poly_key(&s.cfg), s.offset, notes.join(" "), s.src.as_ref().map(|x| format!("  [{x}]")).unwrap_or_default());
            };
            println!("generated:");
            let mut k = 0;
            let mut tries = 0;
            while k < n && tries < 100000 {
                tries += 1;
                if let Some(s) = levels::subject(&mut rng) {
                    show(&s);
                    k += 1;
                }
            }
            println!("  (yield {k}/{tries})");
            println!("real:");
            for _ in 0..n {
                if let Some(s) = levels::real_subject(&mut rng, 5) {
                    show(&s);
                }
            }
        }
        Cmd::Inspect { file } => {
            let v: Value = serde_json::from_str(&fs::read_to_string(file).unwrap()).unwrap();
            for c in v["challenges"].as_array().unwrap() {
                let ch: Challenge = serde_json::from_value(c.clone()).unwrap();
                let r: Rhythm = serde_json::from_value(c["model"]["rhythm"].clone()).unwrap();
                let p: Vec<Note> = serde_json::from_value(c["model"]["pitches"].clone()).unwrap();
                let pp: Vec<Option<Note>> = p.iter().map(|&n| Some(n)).collect();
                println!("species {} {} {}", ch.species, c["modeName"], if ch.above { "CP above" } else { "CP below" });
                println!("  CF: {}", ch.cf.iter().map(|n| n.name()).collect::<Vec<_>>().join(" "));
                let ev = cpt::build(&r, &pp);
                println!("  CP: {}", ev.iter().map(|e| match e.kind { Kind::Rest => "r".to_string(), Kind::Tie => format!("~{}", e.p.unwrap().name()), _ => format!("{}/{}", e.p.unwrap().name(), e.dur) }).collect::<Vec<_>>().join(" "));
                for i in cpt::check(&ch, &r, &pp, true) {
                    println!("    {} {} @{}: {}", if i.err { "ERR " } else { "warn" }, i.rule, i.at, i.msg);
                }
            }
        }
        Cmd::Steel { root, quality: q } => {
            let r = PC_NAMES.iter().position(|x| x.replace('♭', "b").replace('♯', "#") == root || **x == root).unwrap_or(0) as i32;
            let vs = steel::enumerate(r, quality(&q).0);
            for v in &vs {
                println!("fret {:>2}  strings {:?}  {:<14} {:?}", v.fret, v.strings, v.combo.join("+"), v.pitches);
            }
            println!("{} voicings ({} without P0)", vs.len(), vs.iter().filter(|v| !v.p0).count());
        }
    }
}

fn poly_key(c: &poly::Cfg) -> String {
    format!("{}{}{}", music::LETTERS[c.fin], match c.tacc { 1 => "#", -1 => "b", _ => "" }, if c.minor { "m" } else { "" })
}
