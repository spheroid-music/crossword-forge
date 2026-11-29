//! Grid model: parsing, numbering, slots and NYT-style validation.
//!
//! Text format, one row per line:
//!   `#` or `.`  black square      `-` or `?`  empty square
//!   `A`-`Z`     fixed letter      `[BASS]`    rebus square (several letters)
//! Lines starting with `;` are comments.

use serde::Serialize;

#[derive(Clone, Debug, PartialEq, Eq, Hash)]
pub enum Cell {
    Black,
    Empty,
    Tok(String),
}

#[derive(Clone, Debug, Serialize)]
pub struct Slot {
    pub id: String,
    pub number: u32,
    pub dir: char,
    pub cells: Vec<(usize, usize)>,
}

#[derive(Clone, Debug)]
pub struct Grid {
    pub rows: usize,
    pub cols: usize,
    pub cells: Vec<Vec<Cell>>,
    pub slots: Vec<Slot>,
}

#[derive(Debug, Serialize)]
pub struct Stats {
    pub words: usize,
    pub blacks: usize,
    pub avg_len: f64,
    pub threes: usize,
    pub longest: usize,
}

impl Grid {
    pub fn parse(text: &str) -> Result<Grid, String> {
        let mut cells = Vec::new();
        for line in text.lines() {
            let line = line.trim();
            if line.is_empty() || line.starts_with(';') {
                continue;
            }
            let mut row = Vec::new();
            let mut chars = line.chars().peekable();
            while let Some(ch) = chars.next() {
                match ch {
                    '#' | '.' => row.push(Cell::Black),
                    '-' | '?' => row.push(Cell::Empty),
                    '[' => {
                        let mut tok = String::new();
                        for c in chars.by_ref() {
                            if c == ']' {
                                break;
                            }
                            tok.push(c.to_ascii_uppercase());
                        }
                        row.push(Cell::Tok(tok));
                    }
                    c if c.is_ascii_alphabetic() => row.push(Cell::Tok(c.to_ascii_uppercase().to_string())),
                    c if c.is_whitespace() => {}
                    c => return Err(format!("unexpected character {c:?} in grid")),
                }
            }
            cells.push(row);
        }
        let cols = cells.first().map(|r| r.len()).unwrap_or(0);
        if cells.iter().any(|r| r.len() != cols) {
            return Err("ragged grid: rows have different widths".into());
        }
        let mut g = Grid { rows: cells.len(), cols, cells, slots: vec![] };
        g.index();
        Ok(g)
    }

    pub fn black(&self, r: isize, c: isize) -> bool {
        r < 0
            || c < 0
            || r as usize >= self.rows
            || c as usize >= self.cols
            || self.cells[r as usize][c as usize] == Cell::Black
    }

    /// Standard American numbering; fills `self.slots` (runs of length >= 2).
    pub fn index(&mut self) {
        self.slots.clear();
        let mut n = 0;
        for r in 0..self.rows as isize {
            for c in 0..self.cols as isize {
                if self.black(r, c) {
                    continue;
                }
                let sa = self.black(r, c - 1) && !self.black(r, c + 1);
                let sd = self.black(r - 1, c) && !self.black(r + 1, c);
                if !(sa || sd) {
                    continue;
                }
                n += 1;
                if sa {
                    let mut run = vec![];
                    let mut cc = c;
                    while !self.black(r, cc) {
                        run.push((r as usize, cc as usize));
                        cc += 1;
                    }
                    self.slots.push(Slot { id: format!("{n}A"), number: n, dir: 'A', cells: run });
                }
                if sd {
                    let mut run = vec![];
                    let mut rr = r;
                    while !self.black(rr, c) {
                        run.push((rr as usize, c as usize));
                        rr += 1;
                    }
                    self.slots.push(Slot { id: format!("{n}D"), number: n, dir: 'D', cells: run });
                }
            }
        }
    }

    pub fn to_text(&self) -> String {
        self.cells
            .iter()
            .map(|row| {
                row.iter()
                    .map(|c| match c {
                        Cell::Black => "#".to_string(),
                        Cell::Empty => "-".to_string(),
                        Cell::Tok(t) if t.len() == 1 => t.clone(),
                        Cell::Tok(t) => format!("[{t}]"),
                    })
                    .collect::<String>()
            })
            .collect::<Vec<_>>()
            .join("\n")
    }

    /// Human view: rebus squares shown as their lowercase first letter.
    pub fn pretty(&self) -> String {
        self.cells
            .iter()
            .map(|row| {
                row.iter()
                    .map(|c| match c {
                        Cell::Black => "█".to_string(),
                        Cell::Empty => "·".to_string(),
                        Cell::Tok(t) if t.len() == 1 => t.clone(),
                        Cell::Tok(t) => t[..1].to_lowercase(),
                    })
                    .collect::<Vec<_>>()
                    .join(" ")
            })
            .collect::<Vec<_>>()
            .join("\n")
    }

    pub fn stats(&self) -> Stats {
        let lens: Vec<usize> = self.slots.iter().map(|s| s.cells.len()).collect();
        let blacks = self.cells.iter().flatten().filter(|c| **c == Cell::Black).count();
        Stats {
            words: lens.len(),
            blacks,
            avg_len: lens.iter().sum::<usize>() as f64 / lens.len().max(1) as f64,
            threes: lens.iter().filter(|&&l| l == 3).count(),
            longest: lens.iter().copied().max().unwrap_or(0),
        }
    }

    /// Rule violations; empty = a legal grid.
    pub fn problems(&self, max_words: usize, min_len: usize, symmetric: bool) -> Vec<String> {
        let (r_, c_) = (self.rows, self.cols);
        let mut errs = vec![];
        if symmetric {
            'outer: for r in 0..r_ {
                for c in 0..c_ {
                    if (self.cells[r][c] == Cell::Black) != (self.cells[r_ - 1 - r][c_ - 1 - c] == Cell::Black) {
                        errs.push(format!("asymmetric at {r},{c}"));
                        break 'outer;
                    }
                }
            }
        }
        let mut cover = vec![vec![0u8; c_]; r_];
        for s in &self.slots {
            if s.cells.len() < min_len {
                errs.push(format!("{} too short ({})", s.id, s.cells.len()));
            }
            let bit = if s.dir == 'A' { 1 } else { 2 };
            for &(r, c) in &s.cells {
                cover[r][c] |= bit;
            }
        }
        let mut whites = 0;
        let mut start = None;
        for r in 0..r_ {
            for c in 0..c_ {
                if self.cells[r][c] != Cell::Black {
                    whites += 1;
                    start.get_or_insert((r, c));
                    if cover[r][c] != 3 {
                        errs.push(format!("unchecked square {r},{c}"));
                    }
                }
            }
        }
        if let Some(s) = start {
            let mut seen = vec![vec![false; c_]; r_];
            let mut stack = vec![s];
            seen[s.0][s.1] = true;
            let mut n = 0;
            while let Some((r, c)) = stack.pop() {
                n += 1;
                let nbrs = [(r as isize + 1, c as isize), (r as isize - 1, c as isize), (r as isize, c as isize + 1), (r as isize, c as isize - 1)];
                for (rr, cc) in nbrs {
                    if !self.black(rr, cc) && !seen[rr as usize][cc as usize] {
                        seen[rr as usize][cc as usize] = true;
                        stack.push((rr as usize, cc as usize));
                    }
                }
            }
            if n != whites {
                errs.push("grid is not fully connected".into());
            }
        }
        if self.slots.len() > max_words {
            errs.push(format!("{} words (max {max_words})", self.slots.len()));
        }
        errs
    }
}
