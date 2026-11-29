//! Autofill as constraint satisfaction.
//!
//! * Every slot's domain is a bitset over its lexicon, which is sorted
//!   best-score-first (bit 0 = best word). All domains live in one flat
//!   `Vec<u64>` so a search node is two memcpys, and each domain tracks the
//!   range of words still alive so ANDs skip dead regions.
//! * After each choice, arc consistency (AC-3) prunes every crossing: which
//!   letters can still sit in the shared square, then drop the other slot's
//!   words that disagree. Dead ends surface long before the grid is full.
//! * Variable order: MRV (fewest candidates). Value order: score plus a
//!   one-step lookahead that prefers words leaving crossings room.
//! * Luby-style restarts with randomised tie-breaking, one search per thread;
//!   distinct complete fills are pooled and ranked.
//! * Rebus squares are multi-letter tokens; slots through them get their own
//!   lexicon of entries containing the token at the right offset.

use crate::grid::{Cell, Grid};
use crate::rng::Rng;
use serde::Serialize;
use std::collections::{HashMap, HashSet};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

pub type Tok = u16;

// ------------------------------------------------------------------ lexicon
pub struct Lexicon {
    pub gid: Vec<u32>,        // index into Bank::words (for duplicate checks)
    pub toks: Vec<Vec<Tok>>,
    pub scores: Vec<u8>,
    pub index: Vec<Vec<(Tok, Vec<u64>)>>, // per position: token -> bitset
    pub nb: usize,            // u64 blocks
}

impl Lexicon {
    fn build(mut entries: Vec<(u32, Vec<Tok>, u8)>, words: &[(String, u8)]) -> Lexicon {
        entries.sort_by(|a, b| b.2.cmp(&a.2).then_with(|| words[a.0 as usize].0.cmp(&words[b.0 as usize].0)));
        let n = entries.len();
        let nb = n.div_ceil(64).max(1);
        let width = entries.first().map(|e| e.1.len()).unwrap_or(0);
        let mut index: Vec<Vec<(Tok, Vec<u64>)>> = vec![vec![]; width];
        for (i, e) in entries.iter().enumerate() {
            for (p, &t) in e.1.iter().enumerate() {
                let slot = match index[p].iter().position(|(tt, _)| *tt == t) {
                    Some(k) => k,
                    None => {
                        index[p].push((t, vec![0u64; nb]));
                        index[p].len() - 1
                    }
                };
                index[p][slot].1[i >> 6] |= 1u64 << (i & 63);
            }
        }
        Lexicon {
            gid: entries.iter().map(|e| e.0).collect(),
            toks: entries.iter().map(|e| e.1.clone()).collect(),
            scores: entries.iter().map(|e| e.2).collect(),
            index,
            nb,
        }
    }
    pub fn len(&self) -> usize {
        self.gid.len()
    }
}

/// Filtered master list plus a token table (0-25 = A-Z, 26+ = rebus strings).
pub struct Bank {
    pub words: Vec<(String, u8)>,
    by_len: HashMap<usize, Vec<u32>>,
    pub tokens: Vec<String>,
    cache: HashMap<Vec<Option<String>>, Arc<Lexicon>>,
}

impl Bank {
    pub fn new(map: &HashMap<String, u8>, min_score: u8, must: &HashSet<String>, exclude: &HashSet<String>) -> Bank {
        let mut words: Vec<(String, u8)> = map
            .iter()
            .filter(|(w, s)| (**s >= min_score || must.contains(*w)) && !exclude.contains(*w))
            .map(|(w, s)| (w.clone(), *s))
            .collect();
        for m in must {
            if !map.contains_key(m) {
                words.push((m.clone(), 60));
            }
        }
        let mut by_len: HashMap<usize, Vec<u32>> = HashMap::new();
        for (i, (w, _)) in words.iter().enumerate() {
            by_len.entry(w.len()).or_default().push(i as u32);
        }
        let tokens = (b'A'..=b'Z').map(|b| (b as char).to_string()).collect();
        Bank { words, by_len, tokens, cache: HashMap::new() }
    }

    pub fn tok(&mut self, s: &str) -> Tok {
        if s.len() == 1 {
            return (s.as_bytes()[0] - b'A') as Tok;
        }
        if let Some(i) = self.tokens.iter().position(|t| t == s) {
            return i as Tok;
        }
        self.tokens.push(s.to_string());
        (self.tokens.len() - 1) as Tok
    }

    /// Cached lexicon for a slot shape (shared between solvers).
    pub fn lexicon(&mut self, shape: &[Option<String>]) -> Arc<Lexicon> {
        if let Some(l) = self.cache.get(shape) {
            return l.clone();
        }
        let l = Arc::new(self.build_lexicon(shape));
        self.cache.insert(shape.to_vec(), l.clone());
        l
    }

    /// shape: per cell, Some(rebus token) or None for one letter.
    fn build_lexicon(&mut self, shape: &[Option<String>]) -> Lexicon {
        let total: usize = shape.iter().map(|t| t.as_ref().map_or(1, |s| s.len())).sum();
        let rebus_ids: Vec<Option<Tok>> = shape.iter().map(|t| t.as_ref().map(|s| self.tok(s))).collect();
        let mut entries = vec![];
        if let Some(ids) = self.by_len.get(&total) {
            'w: for &gi in ids {
                let w = self.words[gi as usize].0.as_bytes();
                let mut toks = Vec::with_capacity(shape.len());
                let mut i = 0;
                for (k, t) in shape.iter().enumerate() {
                    match t {
                        Some(s) => {
                            if &w[i..i + s.len()] != s.as_bytes() {
                                continue 'w;
                            }
                            toks.push(rebus_ids[k].unwrap());
                            i += s.len();
                        }
                        None => {
                            toks.push((w[i] - b'A') as Tok);
                            i += 1;
                        }
                    }
                }
                entries.push((gi, toks, self.words[gi as usize].1));
            }
        }
        Lexicon::build(entries, &self.words)
    }
}

// ------------------------------------------------------------------ state
#[derive(Clone, Copy)]
struct Meta {
    lo: usize, // first live block (relative)
    hi: usize, // one past last live block
    cnt: u32,
}

#[derive(Clone)]
#[allow(dead_code)]
struct State {
    bits: Vec<u64>,
    meta: Vec<Meta>,
}

#[derive(Serialize, Clone)]
pub struct Entry {
    pub id: String,
    pub answer: String,
    pub score: u8,
}

#[derive(Serialize, Clone)]
pub struct FillOut {
    pub grid: String,
    pub avg: f64,
    pub worst: u8,
    pub entries: Vec<Entry>,
    pub nodes: u64,
    pub seconds: f64,
}

impl FillOut {
    pub fn quality(&self) -> f64 {
        self.avg + self.worst as f64 / 4.0
    }
}

pub struct Solver {
    grid: Grid,
    lex: Vec<Arc<Lexicon>>,
    off: Vec<usize>,
    cross: Vec<Vec<(usize, usize, usize)>>, // (pos in s, t, pos in t)
    init: State,
    words: Arc<Vec<(String, u8)>>,
    tokens: Vec<String>,
    pub branch: usize,
    pub lookahead: usize,
}

#[allow(dead_code)]
enum Abort {
    Time,
}

impl Solver {
    pub fn new(grid: &Grid, bank: &mut Bank) -> Result<Solver, String> {
        Self::build(grid, bank, true)
    }

    /// Pattern fitness for the designer: arc-consistency headroom if the
    /// grid survives propagation, otherwise a graded penalty that still
    /// rewards getting closer (fewer dead slots, more candidates).
    pub fn fitness(grid: &Grid, bank: &mut Bank) -> (f64, bool) {
        let s = match Self::build(grid, bank, false) {
            Ok(s) => s,
            Err(_) => return (-1e9, false),
        };
        let dead = s.init.meta.iter().filter(|m| m.cnt == 0).count();
        let raw: f64 = s.init.meta.iter().map(|m| ((m.cnt + 1) as f64).log10()).sum();
        if dead > 0 {
            return (raw - 40.0 * dead as f64 - 200.0, false);
        }
        match s.viability() {
            Some(v) => (v + 100.0, true),
            None => (raw - 100.0, false),
        }
    }

    fn build(grid: &Grid, bank: &mut Bank, strict: bool) -> Result<Solver, String> {
        let mut lex = vec![];
        let mut cell_slots: HashMap<(usize, usize), Vec<(usize, usize)>> = HashMap::new();
        for (si, s) in grid.slots.iter().enumerate() {
            let shape: Vec<Option<String>> = s
                .cells
                .iter()
                .map(|&(r, c)| match &grid.cells[r][c] {
                    Cell::Tok(t) if t.len() > 1 => Some(t.clone()),
                    _ => None,
                })
                .collect();
            let l = bank.lexicon(&shape);
            lex.push(l);
            for (p, &rc) in s.cells.iter().enumerate() {
                cell_slots.entry(rc).or_default().push((si, p));
            }
        }
        let mut cross = vec![vec![]; grid.slots.len()];
        for occ in cell_slots.values() {
            if occ.len() == 2 {
                let ((a, pa), (b, pb)) = (occ[0], occ[1]);
                cross[a].push((pa, b, pb));
                cross[b].push((pb, a, pa));
            }
        }
        let mut off = vec![];
        let mut total = 0;
        for l in &lex {
            off.push(total);
            total += l.nb;
        }
        let mut bits = vec![0u64; total];
        let mut meta = vec![];
        for (si, l) in lex.iter().enumerate() {
            let n = l.len();
            if n == 0 {
                if strict {
                    return Err(format!("slot {} has no candidates of that shape", grid.slots[si].id));
                }
                meta.push(Meta { lo: 0, hi: 0, cnt: 0 });
                continue;
            }
            for i in 0..n {
                bits[off[si] + (i >> 6)] |= 1u64 << (i & 63);
            }
            // fixed single letters
            for (p, &(r, c)) in grid.slots[si].cells.iter().enumerate() {
                if let Cell::Tok(t) = &grid.cells[r][c] {
                    if t.len() == 1 {
                        let tk = (t.as_bytes()[0] - b'A') as Tok;
                        let mask = l.index[p].iter().find(|(x, _)| *x == tk).map(|x| &x.1);
                        for k in 0..l.nb {
                            bits[off[si] + k] &= mask.map_or(0, |m| m[k]);
                        }
                    }
                }
            }
            let cnt: u32 = bits[off[si]..off[si] + l.nb].iter().map(|b| b.count_ones()).sum();
            if cnt == 0 && strict {
                let s = &grid.slots[si];
                let pat: String = s.cells.iter().map(|&(r, c)| match &grid.cells[r][c] {
                    Cell::Tok(t) if t.len() == 1 => t.clone(),
                    Cell::Tok(t) => format!("[{t}]"),
                    _ => "?".into(),
                }).collect();
                return Err(format!("slot {} ({pat}) has no candidates at this min score", s.id));
            }
            meta.push(Meta { lo: 0, hi: l.nb, cnt });
        }
        Ok(Solver {
            grid: grid.clone(),
            lex,
            off,
            cross,
            init: State { bits, meta },
            words: Arc::new(bank.words.clone()),
            tokens: bank.tokens.clone(),
            branch: 12,
            lookahead: 6,
        })
    }

    fn first_bit_of(&self, bits: &[u64], meta: &[Meta], s: usize) -> usize {
        let m = meta[s];
        for k in m.lo..m.hi {
            let b = bits[self.off[s] + k];
            if b != 0 {
                return k * 64 + b.trailing_zeros() as usize;
            }
        }
        usize::MAX
    }

    fn output(&self, bits: &[u64], meta: &[Meta], nodes: u64, t0: Instant) -> FillOut {
        let mut g = self.grid.clone();
        let mut entries = vec![];
        for (s, slot) in self.grid.slots.iter().enumerate() {
            let i = self.first_bit_of(bits, meta, s);
            let l = &self.lex[s];
            for (&(r, c), &t) in slot.cells.iter().zip(&l.toks[i]) {
                g.cells[r][c] = Cell::Tok(self.tokens[t as usize].clone());
            }
            let (w, sc) = &self.words[l.gid[i] as usize];
            entries.push(Entry { id: slot.id.clone(), answer: w.clone(), score: *sc });
        }
        let avg = entries.iter().map(|e| e.score as f64).sum::<f64>() / entries.len() as f64;
        let worst = entries.iter().map(|e| e.score).min().unwrap_or(0);
        FillOut { grid: g.to_text(), avg, worst, entries, nodes, seconds: t0.elapsed().as_secs_f64() }
    }

    /// Cheap pre-check: does arc consistency alone already prove it unfillable?
    /// Returns the sum of log10 domain sizes after propagation (higher = roomier).
    pub fn viability(&self) -> Option<f64> {
        let mut se = Search::new(self, 0, Instant::now() + Duration::from_secs(3600), Arc::new(AtomicBool::new(false)));
        let all: Vec<usize> = (0..self.lex.len()).collect();
        if !se.propagate(&all) {
            return None;
        }
        Some(se.meta.iter().map(|m| (m.cnt.max(1) as f64).log10()).sum())
    }

    /// Per-slot candidate counts after arc consistency (None if it wipes out),
    /// with the top few candidates — the constructor's "where is it tight?" view.
    pub fn domains(&self, top: usize) -> Vec<(String, u32, Vec<String>)> {
        let mut se = Search::new(self, 0, Instant::now() + Duration::from_secs(3600), Arc::new(AtomicBool::new(false)));
        let all: Vec<usize> = (0..self.lex.len()).collect();
        let ok = se.propagate(&all);
        let mut out = vec![];
        for s in 0..self.lex.len() {
            let m = se.meta[s];
            let mut words = vec![];
            'o: for k in m.lo..m.hi {
                let mut b = se.bits[self.off[s] + k];
                while b != 0 {
                    let i = k * 64 + b.trailing_zeros() as usize;
                    words.push(self.words[self.lex[s].gid[i] as usize].0.clone());
                    b &= b - 1;
                    if words.len() >= top { break 'o; }
                }
            }
            out.push((self.grid.slots[s].id.clone(), if ok { m.cnt } else { m.cnt }, words));
        }
        if !ok { out.insert(0, ("WIPEOUT".into(), 0, vec![])); }
        out
    }

    /// Multi-threaded search. Returns distinct fills, best first.
    pub fn solve(self: Arc<Self>, seconds: f64, want: usize, threads: usize, seed: u64) -> Vec<FillOut> {
        let t0 = Instant::now();
        let deadline = t0 + Duration::from_secs_f64(seconds);
        let results: Arc<Mutex<(Vec<FillOut>, HashSet<String>)>> = Arc::new(Mutex::new((vec![], HashSet::new())));
        let stop = Arc::new(AtomicBool::new(false));
        let mut handles = vec![];
        for th in 0..threads.max(1) {
            let (me, results, stop) = (self.clone(), results.clone(), stop.clone());
            handles.push(std::thread::spawn(move || {
                let mut se = Search::new(&me, seed.wrapping_add(th as u64 * 0x9E37_79B9), deadline, stop.clone());
                let all: Vec<usize> = (0..me.lex.len()).collect();
                if !se.propagate(&all) {
                    return;
                }
                se.trail.clear();
                let luby = [1, 1, 2, 1, 1, 2, 4, 1, 1, 2, 1, 1, 2, 4, 8];
                let mut k = 0usize;
                loop {
                    se.budget = 2000 * luby[k % luby.len()] as i64 * (1 + (k / luby.len()) as i64);
                    k += 1;
                    match se.dfs(0) {
                        Err(()) => break,
                        Ok(false) => {}
                        Ok(true) => {
                            let out = me.output(&se.bits, &se.meta, se.nodes, t0);
                            let mut r = results.lock().unwrap();
                            if r.1.insert(out.grid.clone()) {
                                r.0.push(out);
                                if r.0.len() >= want {
                                    stop.store(true, Ordering::Relaxed);
                                    break;
                                }
                            }
                        }
                    }
                    se.undo(0);
                    if Instant::now() > deadline || stop.load(Ordering::Relaxed) {
                        break;
                    }
                }
            }));
        }
        for h in handles {
            let _ = h.join();
        }
        let mut out = std::mem::take(&mut results.lock().unwrap().0);
        out.sort_by(|a, b| b.quality().partial_cmp(&a.quality()).unwrap());
        out
    }
}

// ------------------------------------------------------------------ search
enum Change {
    Block(usize, u64),
    Meta(usize, Meta),
}

/// One thread's mutable search state: domains are edited in place and every
/// edit is logged on a trail, so backtracking is "undo to mark" instead of
/// copying the whole state (the classic CSP-solver design).
struct Search<'a> {
    s: &'a Solver,
    bits: Vec<u64>,
    meta: Vec<Meta>,
    trail: Vec<Change>,
    weight: Vec<f64>, // dom/wdeg: slots that keep causing wipe-outs get chosen earlier
    rng: Rng,
    nodes: u64,
    budget: i64,
    deadline: Instant,
    stop: Arc<AtomicBool>,
    scratch: Vec<u64>,
    letters: Vec<Tok>,
    inq: Vec<bool>,
    queue: Vec<usize>,
}

impl<'a> Search<'a> {
    fn new(s: &'a Solver, seed: u64, deadline: Instant, stop: Arc<AtomicBool>) -> Search<'a> {
        let n = s.lex.len();
        Search {
            s,
            bits: s.init.bits.clone(),
            meta: s.init.meta.clone(),
            trail: Vec::with_capacity(1 << 16),
            weight: vec![1.0; n],
            rng: Rng::new(seed),
            nodes: 0,
            budget: 0,
            deadline,
            stop,
            scratch: vec![],
            letters: Vec::with_capacity(32),
            inq: vec![false; n],
            queue: vec![],
        }
    }

    fn undo(&mut self, mark: usize) {
        while self.trail.len() > mark {
            match self.trail.pop().unwrap() {
                Change::Block(i, v) => self.bits[i] = v,
                Change::Meta(s, m) => self.meta[s] = m,
            }
        }
    }

    #[inline]
    fn first_bit(&self, s: usize) -> usize {
        self.s.first_bit_of(&self.bits, &self.meta, s)
    }

    fn refresh(&mut self, s: usize) {
        let (o, m) = (self.s.off[s], self.meta[s]);
        let (mut lo, mut hi, mut cnt) = (m.hi, m.lo, 0u32);
        for k in m.lo..m.hi {
            let b = self.bits[o + k];
            if b != 0 {
                lo = lo.min(k);
                hi = k + 1;
                cnt += b.count_ones();
            }
        }
        if cnt == 0 {
            lo = 0;
            hi = 0;
        }
        self.trail.push(Change::Meta(s, m));
        self.meta[s] = Meta { lo, hi, cnt };
    }

    fn compute_letters(&mut self, s: usize, p: usize) {
        self.letters.clear();
        let m = self.meta[s];
        if m.cnt == 1 {
            let i = self.first_bit(s);
            self.letters.push(self.s.lex[s].toks[i][p]);
            return;
        }
        let o = self.s.off[s];
        let d = &self.bits[o + m.lo..o + m.hi];
        for (t, b) in &self.s.lex[s].index[p] {
            let b = &b[m.lo..m.hi];
            if d.iter().zip(b).any(|(x, y)| x & y != 0) {
                self.letters.push(*t);
            }
        }
    }

    /// AC-3 from the given slots. On wipe-out bumps that slot's weight.
    fn propagate(&mut self, start: &[usize]) -> bool {
        self.queue.clear();
        for &s in start {
            if !self.inq[s] {
                self.inq[s] = true;
                self.queue.push(s);
            }
        }
        let mut ok = true;
        'outer: while let Some(s) = self.queue.pop() {
            self.inq[s] = false;
            for ci in 0..self.s.cross[s].len() {
                let (p, t, q) = self.s.cross[s][ci];
                self.compute_letters(s, p);
                let tidx = &self.s.lex[t].index[q];
                if self.letters.len() >= tidx.len() && tidx.iter().all(|(x, _)| self.letters.contains(x)) {
                    continue;
                }
                let m = self.meta[t];
                self.scratch.clear();
                self.scratch.resize(m.hi - m.lo, 0);
                for (x, b) in tidx {
                    if self.letters.contains(x) {
                        for (acc, v) in self.scratch.iter_mut().zip(&b[m.lo..m.hi]) {
                            *acc |= v;
                        }
                    }
                }
                let o = self.s.off[t] + m.lo;
                let mut changed = false;
                for k in 0..self.scratch.len() {
                    let old = self.bits[o + k];
                    let new = old & self.scratch[k];
                    if new != old {
                        self.trail.push(Change::Block(o + k, old));
                        self.bits[o + k] = new;
                        changed = true;
                    }
                }
                if changed {
                    self.refresh(t);
                    if self.meta[t].cnt == 0 {
                        self.weight[t] += 1.0;
                        self.weight[s] += 0.5;
                        ok = false;
                        break 'outer;
                    }
                    if !self.inq[t] {
                        self.inq[t] = true;
                        self.queue.push(t);
                    }
                }
            }
        }
        for &q in &self.queue {
            self.inq[q] = false;
        }
        self.queue.clear();
        ok
    }

    fn dupes(&self) -> bool {
        let mut seen = HashSet::new();
        for s in 0..self.meta.len() {
            if self.meta[s].cnt == 1 && !seen.insert(self.s.lex[s].gid[self.first_bit(s)]) {
                return true;
            }
        }
        false
    }

    fn choose(&self) -> Option<usize> {
        let mut best: Option<(f64, usize)> = None;
        for s in 0..self.meta.len() {
            let c = self.meta[s].cnt;
            if c > 1 {
                // dom/wdeg, tie-broken toward longer slots
                let key = (c as f64).ln() / self.weight[s] - self.s.grid.slots[s].cells.len() as f64 * 1e-3;
                if best.is_none_or(|b| key < b.0) {
                    best = Some((key, s));
                }
            }
        }
        best.map(|b| b.1)
    }

    fn assign(&mut self, s: usize, i: usize) {
        let (o, m) = (self.s.off[s], self.meta[s]);
        for k in m.lo..m.hi {
            let old = self.bits[o + k];
            let new = if k == i >> 6 { 1u64 << (i & 63) } else { 0 };
            if old != new {
                self.trail.push(Change::Block(o + k, old));
                self.bits[o + k] = new;
            }
        }
        self.trail.push(Change::Meta(s, m));
        self.meta[s] = Meta { lo: i >> 6, hi: (i >> 6) + 1, cnt: 1 };
    }

    fn dfs(&mut self, depth: usize) -> Result<bool, ()> {
        self.nodes += 1;
        self.budget -= 1;
        if self.budget < 0 {
            return Ok(false);
        }
        if self.nodes % 32 == 0 && (Instant::now() > self.deadline || self.stop.load(Ordering::Relaxed)) {
            return Err(());
        }
        let Some(s) = self.choose() else {
            return Ok(!self.dupes());
        };
        let m = self.meta[s];
        let cap = self.s.branch * 3;
        let mut cands = Vec::with_capacity(cap);
        'outer: for k in m.lo..m.hi {
            let mut b = self.bits[self.s.off[s] + k];
            while b != 0 {
                cands.push(k * 64 + b.trailing_zeros() as usize);
                b &= b - 1;
                if cands.len() >= cap {
                    break 'outer;
                }
            }
        }
        for i in 0..cands.len().saturating_sub(1) {
            if self.rng.chance(0.3) {
                cands.swap(i, i + 1);
            }
        }
        // one-step lookahead: score each candidate by the room it leaves
        let mark = self.trail.len();
        let limit = if self.s.lookahead > 0 { self.s.lookahead } else { self.s.branch };
        let mut trials: Vec<(f64, usize)> = vec![];
        for &i in &cands {
            self.assign(s, i);
            if self.propagate(&[s]) && !self.dupes() {
                let room: f64 = self.s.cross[s].iter().map(|&(_, t, _)| ((self.meta[t].cnt + 1) as f64).ln()).sum();
                trials.push((room + self.s.lex[s].scores[i] as f64 / 20.0, i));
            }
            self.undo(mark);
            if trials.len() >= limit {
                break;
            }
        }
        trials.sort_by(|a, b| b.0.partial_cmp(&a.0).unwrap());
        for (_, i) in trials {
            self.assign(s, i);
            if self.propagate(&[s]) {
                if self.dfs(depth + 1)? {
                    return Ok(true);
                }
            }
            self.undo(mark);
        }
        Ok(false)
    }
}
