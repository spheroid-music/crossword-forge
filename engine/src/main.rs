//! xwf — crossword-forge engine.
//!
//!   xwf fill      autofill a grid (multi-threaded CSP search)
//!   xwf patterns  generate symmetric black-square patterns around a theme
//!   xwf search    pattern lookup in the word bank (`B?SS??N`)
//!   xwf check     validate a grid against NYT-style rules
//!
//! All commands read the word bank from the repo's data/ folder by default,
//! so run from the repo root (or pass --list/--override/--block).

mod fill;
mod grid;
mod patterns;
mod rng;
mod words;

use clap::{Args, Parser, Subcommand};
use std::collections::HashSet;
use std::fs;
use std::sync::Arc;

#[derive(Parser)]
#[command(name = "xwf", about = "crossword-forge engine")]
struct Cli {
    #[command(subcommand)]
    cmd: Cmd,
}

#[derive(Args, Clone)]
struct Bank {
    /// Scored lists, merged keeping each entry's best score
    #[arg(long = "list", default_values = ["data/build/nexus.dict", "data/wordlists/personal.dict"])]
    lists: Vec<String>,
    /// Lists whose scores override everything
    #[arg(long = "override", default_values = ["data/wordlists/overrides.dict"])]
    overrides: Vec<String>,
    /// Entries to remove entirely
    #[arg(long = "block", default_values = ["data/wordlists/blocklist.txt"])]
    blocks: Vec<String>,
}

#[derive(Subcommand)]
enum Cmd {
    /// Autofill a grid file; prints JSON (best fill first)
    Fill {
        grid: String,
        #[command(flatten)]
        bank: Bank,
        #[arg(long, default_value_t = 50)]
        min_score: u8,
        #[arg(long, default_value_t = 30.0)]
        seconds: f64,
        #[arg(long, default_value_t = 5)]
        want: usize,
        #[arg(long, default_value_t = 0, help = "0 = all cores")]
        threads: usize,
        #[arg(long, default_value_t = 1)]
        seed: u64,
        /// File of entries to avoid (one per line), e.g. recently used words
        #[arg(long)]
        exclude: Option<String>,
        #[arg(long, default_value_t = 6)]
        lookahead: usize,
    },
    /// Generate legal symmetric patterns around fixed theme squares
    Patterns {
        grid: String,
        #[command(flatten)]
        bank: Bank,
        #[arg(long, default_value_t = 8)]
        max_run: usize,
        #[arg(long, default_value_t = 68)]
        min_words: usize,
        #[arg(long, default_value_t = 78)]
        max_words: usize,
        #[arg(long, default_value_t = 42)]
        max_blacks: usize,
        #[arg(long, default_value_t = 20000)]
        tries: usize,
        #[arg(long, default_value_t = 40)]
        count: usize,
        #[arg(long, default_value_t = 1)]
        seed: u64,
        /// Seconds of autofill per pattern to rank them (0 = skip)
        #[arg(long, default_value_t = 0.0)]
        test_fill: f64,
        #[arg(long, default_value_t = 50)]
        min_score: u8,
        /// How many of the roomiest viable patterns to test-fill
        #[arg(long, default_value_t = 8)]
        test_top: usize,
        /// Reject patterns with any unbreakable over-long run
        #[arg(long)]
        strict: bool,
    },
    /// Anneal a pattern around the theme, scored by real fillability
    Design {
        grid: String,
        #[command(flatten)]
        bank: Bank,
        #[arg(long, default_value_t = 7)]
        max_run: usize,
        #[arg(long, default_value_t = 70)]
        min_words: usize,
        #[arg(long, default_value_t = 78)]
        max_words: usize,
        #[arg(long, default_value_t = 40)]
        max_blacks: usize,
        #[arg(long, default_value_t = 3000)]
        iters: usize,
        /// Independent annealing runs (different seeds)
        #[arg(long, default_value_t = 4)]
        runs: usize,
        #[arg(long, default_value_t = 1)]
        seed: u64,
        #[arg(long, default_value_t = 50)]
        min_score: u8,
        /// Seconds of autofill for each of the top patterns
        #[arg(long, default_value_t = 10.0)]
        test_fill: f64,
        #[arg(long, default_value_t = 4)]
        test_top: usize,
    },
    /// Search the word bank: `?` = any letter
    Search {
        pattern: String,
        #[command(flatten)]
        bank: Bank,
        #[arg(long, default_value_t = 0)]
        min: u8,
        #[arg(long, default_value_t = 40)]
        limit: usize,
    },
    /// Show each slot's candidates after propagation (tightest first)
    Domains {
        grid: String,
        #[command(flatten)]
        bank: Bank,
        #[arg(long, default_value_t = 50)]
        min_score: u8,
        #[arg(long, default_value_t = 6)]
        top: usize,
        #[arg(long, default_value_t = 15)]
        show: usize,
    },
    /// Validate a grid
    Check {
        grid: String,
        #[arg(long, default_value_t = 78)]
        max_words: usize,
    },
}

fn load_bank(b: &Bank) -> words::WordList {
    words::WordList::load(&b.lists, &b.overrides, &b.blocks).unwrap_or_else(|e| die(&e))
}

fn die(msg: &str) -> ! {
    eprintln!("error: {msg}");
    std::process::exit(1)
}

fn read_grid(path: &str) -> grid::Grid {
    let text = fs::read_to_string(path).unwrap_or_else(|e| die(&format!("{path}: {e}")));
    grid::Grid::parse(&text).unwrap_or_else(|e| die(&e))
}

fn must_words(g: &grid::Grid) -> HashSet<String> {
    g.slots
        .iter()
        .filter_map(|s| {
            let mut w = String::new();
            for &(r, c) in &s.cells {
                match &g.cells[r][c] {
                    grid::Cell::Tok(t) => w.push_str(t),
                    _ => return None,
                }
            }
            Some(w)
        })
        .collect()
}

fn threads(n: usize) -> usize {
    if n > 0 { n } else { std::thread::available_parallelism().map(|n| n.get()).unwrap_or(2) }
}

fn main() {
    let cli = Cli::parse();
    match cli.cmd {
        Cmd::Fill { grid, bank, min_score, seconds, want, threads: th, seed, exclude, lookahead } => {
            let g = read_grid(&grid);
            let wl = load_bank(&bank);
            let excl: HashSet<String> = exclude
                .map(|p| fs::read_to_string(&p).unwrap_or_default().lines().map(words::normalise).filter(|w| !w.is_empty()).collect())
                .unwrap_or_default();
            let mut b = fill::Bank::new(&wl.map, min_score, &must_words(&g), &excl);
            let mut solver = fill::Solver::new(&g, &mut b).unwrap_or_else(|e| die(&e));
            solver.lookahead = lookahead;
            let res = Arc::new(solver).solve(seconds, want, threads(th), seed);
            if let Some(best) = res.first() {
                let pg = grid::Grid::parse(&best.grid).unwrap();
                eprintln!("{}\navg {:.1} worst {}  ({} fills, {:.1}s)", pg.pretty(), best.avg, best.worst, res.len(), best.seconds);
            } else {
                eprintln!("no fill found");
            }
            println!("{}", serde_json::to_string_pretty(&serde_json::json!({ "fills": res })).unwrap());
        }
        Cmd::Patterns { grid, bank, max_run, min_words, max_words, max_blacks, tries, count, seed, test_fill, min_score, test_top, strict } => {
            let base = read_grid(&grid);
            let p = patterns::Params { max_run, min_words, max_words, max_blacks, tries, want: count, strict };
            let (pats, diag) = patterns::generate(&base, &p, seed);
            eprintln!("patterns: {diag:?}");
            let mut rows = vec![];
            if test_fill > 0.0 && !pats.is_empty() {
                let wl = load_bank(&bank);
                let mut b = fill::Bank::new(&wl.map, min_score, &must_words(&base), &HashSet::new());
                // rank by arc-consistency headroom, then test-fill the roomiest
                let mut viable = vec![];
                for g in &pats {
                    if let Ok(s) = fill::Solver::new(g, &mut b) {
                        if let Some(v) = s.viability() {
                            viable.push((v, g.clone(), s));
                        }
                    }
                }
                eprintln!("viable after propagation: {}/{}", viable.len(), pats.len());
                viable.sort_by(|a, b| b.0.partial_cmp(&a.0).unwrap());
                viable.truncate(test_top);
                for (i, (v, g, solver)) in viable.into_iter().enumerate() {
                    eprint!("  #{i} (room {v:.0}) ");
                    let res = Arc::new(solver).solve(test_fill, 1, threads(0), seed + i as u64);
                    let st = g.stats();
                    let g = &g;
                    match res.first() {
                        Some(f) => {
                            eprintln!("words {} blacks {} -> avg {:.1} worst {}", st.words, st.blacks, f.avg, f.worst);
                            rows.push(serde_json::json!({"pattern": g.to_text(), "stats": st, "fill": f}));
                        }
                        None => eprintln!("words {} blacks {} -> no fill", st.words, st.blacks),
                    }
                }
                rows.sort_by(|a, b| {
                    let q = |v: &serde_json::Value| v["fill"]["avg"].as_f64().unwrap() + v["fill"]["worst"].as_f64().unwrap() / 4.0;
                    q(b).partial_cmp(&q(a)).unwrap()
                });
            } else {
                for g in &pats {
                    rows.push(serde_json::json!({"pattern": g.to_text(), "stats": g.stats()}));
                }
            }
            println!("{}", serde_json::to_string_pretty(&serde_json::json!({"diagnostics": diag, "patterns": rows})).unwrap());
        }
        Cmd::Design { grid, bank, max_run, min_words, max_words, max_blacks, iters, runs, seed, min_score, test_fill, test_top } => {
            let base = read_grid(&grid);
            let wl = load_bank(&bank);
            let mut b = fill::Bank::new(&wl.map, min_score, &must_words(&base), &HashSet::new());
            let p = patterns::Params { max_run, min_words, max_words, max_blacks, tries: 20000, want: 1, strict: false };
            let mut pool = vec![];
            for k in 0..runs {
                let got = patterns::design(&base, &p, &mut b, seed + k as u64 * 7919, iters, 6);
                eprintln!("run {k}: {} viable, best {:.0}", got.len(), got.first().map_or(f64::NAN, |x| x.0));
                pool.extend(got);
            }
            pool.sort_by(|a, b| b.0.partial_cmp(&a.0).unwrap());
            pool.dedup_by(|a, b| a.1.to_text() == b.1.to_text());
            let mut rows = vec![];
            for (i, (score, g)) in pool.iter().take(test_top).enumerate() {
                let st = g.stats();
                let solver = fill::Solver::new(g, &mut b).unwrap_or_else(|e| die(&e));
                let res = Arc::new(solver).solve(test_fill, 1, threads(0), seed + i as u64);
                match res.first() {
                    Some(f) => {
                        eprintln!("  #{i} fitness {score:.0}, {} words {} blacks -> avg {:.1} worst {}", st.words, st.blacks, f.avg, f.worst);
                        rows.push(serde_json::json!({"pattern": g.to_text(), "fitness": score, "stats": st, "fill": f}));
                    }
                    None => {
                        eprintln!("  #{i} fitness {score:.0}, {} words {} blacks -> no fill in {test_fill}s", st.words, st.blacks);
                        rows.push(serde_json::json!({"pattern": g.to_text(), "fitness": score, "stats": st}));
                    }
                }
            }
            println!("{}", serde_json::to_string_pretty(&serde_json::json!({"patterns": rows})).unwrap());
        }
        Cmd::Search { pattern, bank, min, limit } => {
            let wl = load_bank(&bank);
            for (w, s) in wl.search(&pattern, min, limit) {
                println!("{s:>3}  {w}");
            }
        }
        Cmd::Domains { grid, bank, min_score, top, show } => {
            let g = read_grid(&grid);
            let wl = load_bank(&bank);
            let mut b = fill::Bank::new(&wl.map, min_score, &must_words(&g), &HashSet::new());
            let solver = fill::Solver::new(&g, &mut b).unwrap_or_else(|e| die(&e));
            let mut d = solver.domains(top);
            d.sort_by_key(|x| x.1);
            for (id, n, w) in d.iter().take(show) {
                println!("{id:>5} {n:>7}  {}", w.join(" "));
            }
        }
        Cmd::Check { grid, max_words } => {
            let g = read_grid(&grid);
            println!("{}", serde_json::to_string_pretty(&serde_json::json!({
                "stats": g.stats(), "problems": g.problems(max_words, 3, true)
            })).unwrap());
        }
    }
}
