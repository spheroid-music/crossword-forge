//! Black-square pattern generator.
//!
//! Start from a grid holding the theme entries (plus any blacks you insist
//! on). Repeatedly pick an over-long run and drop a rotationally symmetric
//! pair of blacks inside it, at a spot that leaves every neighbouring run
//! >= 3 long. Theme squares are never blackened. Finished patterns must pass
//! `Grid::problems` and land inside the word-count / black-count band.

use crate::grid::{Cell, Grid};
use crate::rng::Rng;
use serde::Serialize;
use std::collections::HashSet;

pub struct Params {
    pub max_run: usize,
    pub min_words: usize,
    pub max_words: usize,
    pub max_blacks: usize,
    pub tries: usize,
    pub want: usize,
    pub strict: bool,
}

#[derive(Default, Serialize, Debug)]
pub struct Diagnostics {
    pub attempts: usize,
    pub stuck: usize,
    pub word_band: usize,
    pub too_many_blacks: usize,
    pub illegal: usize,
    pub duplicate: usize,
    pub kept: usize,
}

fn white(c: &[Vec<Cell>], r: isize, k: isize) -> bool {
    r >= 0 && k >= 0 && (r as usize) < c.len() && (k as usize) < c[0].len() && c[r as usize][k as usize] != Cell::Black
}

fn run_len(c: &[Vec<Cell>], r: usize, k: usize, dr: isize, dk: isize) -> usize {
    let mut n = 1;
    let (mut rr, mut kk) = (r as isize + dr, k as isize + dk);
    while white(c, rr, kk) {
        n += 1;
        rr += dr;
        kk += dk;
    }
    let (mut rr, mut kk) = (r as isize - dr, k as isize - dk);
    while white(c, rr, kk) {
        n += 1;
        rr -= dr;
        kk -= dk;
    }
    n
}

fn legal_around(c: &[Vec<Cell>], pts: &[(usize, usize)]) -> bool {
    for &(r, k) in pts {
        for (dr, dk) in [(0, 1), (0, -1), (1, 0), (-1, 0)] {
            let (rr, kk) = (r as isize + dr, k as isize + dk);
            if white(c, rr, kk) {
                let (rr, kk) = (rr as usize, kk as usize);
                if run_len(c, rr, kk, 0, 1) < 3 || run_len(c, rr, kk, 1, 0) < 3 {
                    return false;
                }
            }
        }
    }
    true
}

/// All maximal runs as (cells) in both directions.
fn runs(c: &[Vec<Cell>]) -> Vec<Vec<(usize, usize)>> {
    let (rows, cols) = (c.len(), c[0].len());
    let mut out = vec![];
    for r in 0..rows {
        let mut cur = vec![];
        for k in 0..=cols {
            if k < cols && c[r][k] != Cell::Black {
                cur.push((r, k));
            } else if !cur.is_empty() {
                out.push(std::mem::take(&mut cur));
            }
        }
    }
    for k in 0..cols {
        let mut cur = vec![];
        for r in 0..=rows {
            if r < rows && c[r][k] != Cell::Black {
                cur.push((r, k));
            } else if !cur.is_empty() {
                out.push(std::mem::take(&mut cur));
            }
        }
    }
    out
}

pub fn generate(base: &Grid, p: &Params, seed: u64) -> (Vec<Grid>, Diagnostics) {
    let mut rng = Rng::new(seed);
    let (rows, cols) = (base.rows, base.cols);
    let locked = |r: usize, k: usize| matches!(base.cells[r][k], Cell::Tok(_));
    let mut out = vec![];
    let mut seen = HashSet::new();
    let mut d = Diagnostics::default();
    for _ in 0..p.tries {
        d.attempts += 1;
        let mut c = base.cells.clone();
        for r in 0..rows {
            for k in 0..cols {
                if base.cells[r][k] == Cell::Black {
                    c[rows - 1 - r][cols - 1 - k] = Cell::Black;
                }
            }
        }
        let mut ok = true;
        loop {
            // over-long runs that contain at least one breakable square
            let mut long: Vec<Vec<(usize, usize)>> = runs(&c)
                .into_iter()
                .filter(|run| run.len() > p.max_run && run.iter().any(|&(r, k)| !locked(r, k)))
                .collect();
            if long.is_empty() {
                break;
            }
            rng.shuffle(&mut long);
            let mut placed = false;
            'runs: for run in long.iter() {
                let n = run.len();
                let mut pos: Vec<usize> = (0..n)
                    .filter(|&i| {
                        let (l, r) = (i, n - 1 - i);
                        (l == 0 || l >= 3) && (r == 0 || r >= 3)
                    })
                    .collect();
                rng.shuffle(&mut pos);
                for i in pos {
                    let (r, k) = run[i];
                    let (pr, pk) = (rows - 1 - r, cols - 1 - k);
                    if locked(r, k) || locked(pr, pk) {
                        continue;
                    }
                    let (o1, o2) = (c[r][k].clone(), c[pr][pk].clone());
                    c[r][k] = Cell::Black;
                    c[pr][pk] = Cell::Black;
                    if legal_around(&c, &[(r, k), (pr, pk)]) {
                        placed = true;
                        break 'runs;
                    }
                    c[r][k] = o1;
                    c[pr][pk] = o2;
                }
            }
            if !placed {
                // every remaining long run is unbreakable (e.g. the row
                // sandwiched between two themers): accept it as-is unless
                // the caller wants strictness.
                if p.strict {
                    ok = false;
                }
                break;
            }
        }
        if !ok {
            d.stuck += 1;
            continue;
        }
        let mut g = Grid { rows, cols, cells: c, slots: vec![] };
        g.index();
        let st = g.stats();
        if st.words < p.min_words || st.words > p.max_words {
            d.word_band += 1;
            continue;
        }
        if st.blacks > p.max_blacks {
            d.too_many_blacks += 1;
            continue;
        }
        if !g.problems(p.max_words, 3, true).is_empty() {
            d.illegal += 1;
            continue;
        }
        if !seen.insert(g.to_text()) {
            d.duplicate += 1;
            continue;
        }
        d.kept += 1;
        out.push(g);
        if out.len() >= p.want {
            break;
        }
    }
    (out, d)
}

// ------------------------------------------------------------------ designer
use crate::fill::{Bank, Solver};

fn repair(c: &mut [Vec<Cell>], locked: &dyn Fn(usize, usize) -> bool) -> bool {
    let (rows, cols) = (c.len(), c[0].len());
    for _ in 0..30 {
        let mut short = vec![];
        for run in runs(c) {
            if run.len() < 3 {
                short.extend(run);
            }
        }
        if short.is_empty() {
            return true;
        }
        for (r, k) in short {
            let (pr, pk) = (rows - 1 - r, cols - 1 - k);
            if locked(r, k) || locked(pr, pk) {
                return false;
            }
            c[r][k] = Cell::Black;
            c[pr][pk] = Cell::Black;
        }
    }
    false
}

fn penalties(g: &Grid, p: &Params, locked: &dyn Fn(usize, usize) -> bool) -> f64 {
    let mut pen = 0.0;
    for s in &g.slots {
        let n = s.cells.len();
        if n == 3 {
            pen += 0.6;
        }
        if n > p.max_run && !s.cells.iter().all(|&(r, k)| locked(r, k)) {
            pen += 8.0 * (n - p.max_run) as f64;
        }
    }
    let st = g.stats();
    if st.words < p.min_words {
        pen += 2.0 * (p.min_words - st.words) as f64;
    }
    pen
}

/// Simulated annealing over black-square layouts. Fitness is arc-consistency
/// headroom from the real word bank, so it steers blacks away from letter
/// patterns no word can satisfy (the classic rebus-corner trap) and toward
/// roomy, fillable grids. Returns distinct viable patterns, best first.
pub fn design(base: &Grid, p: &Params, bank: &mut Bank, seed: u64, iters: usize, keep: usize) -> Vec<(f64, Grid)> {
    let mut rng = Rng::new(seed);
    let (rows, cols) = (base.rows, base.cols);
    let locked = |r: usize, k: usize| matches!(base.cells[r][k], Cell::Tok(_));
    let eval = |g: &Grid, bank: &mut Bank| -> (f64, bool) {
        let (f, ok) = Solver::fitness(g, bank);
        (f - penalties(g, p, &locked), ok)
    };
    // start from a random legal pattern (non-strict generator)
    let loose = Params { strict: false, want: 1, ..*p };
    let (mut start, _) = generate(base, &loose, seed);
    let Some(mut cur) = start.pop() else { return vec![] };
    let (mut cur_s, _) = eval(&cur, bank);
    let mut best: Vec<(f64, Grid)> = vec![];
    let mut seen = HashSet::new();
    for it in 0..iters {
        let t = 8.0 * (1.0 - it as f64 / iters as f64) + 0.3;
        let mut c = cur.cells.clone();
        let (r, k) = (rng.below(rows), rng.below(cols));
        if locked(r, k) || locked(rows - 1 - r, cols - 1 - k) {
            continue;
        }
        let v = if c[r][k] == Cell::Black { Cell::Empty } else { Cell::Black };
        c[r][k] = v.clone();
        c[rows - 1 - r][cols - 1 - k] = v;
        if !repair(&mut c, &locked) {
            continue;
        }
        let mut g = Grid { rows, cols, cells: c, slots: vec![] };
        g.index();
        let st = g.stats();
        if st.words > p.max_words || st.blacks > p.max_blacks || !g.problems(p.max_words, 3, true).is_empty() {
            continue;
        }
        let (s, ok) = eval(&g, bank);
        if std::env::var("XWF_DEBUG").is_ok() && it % 250 == 0 {
            eprintln!("  it {it}: cur {cur_s:.0} cand {s:.0} ok {ok} words {} blacks {}", st.words, st.blacks);
        }
        if s >= cur_s || rng.chance(((s - cur_s) / t).exp()) {
            cur = g;
            cur_s = s;
            if ok && st.words >= p.min_words && seen.insert(cur.to_text()) {
                best.push((s, cur.clone()));
                best.sort_by(|a, b| b.0.partial_cmp(&a.0).unwrap());
                best.truncate(keep);
            }
        }
    }
    best
}
