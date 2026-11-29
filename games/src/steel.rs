//! Pedal steel voicing enumerator for Izzy's E9 (Emmons) copedent.
//!
//! A voicing ("grip") = bar fret 0-11 + a legal pedal/lever combination +
//! three strings that sound exactly the triad's three pitch classes, one each.
//! Two grips with the same fret, strings and resulting pitches are the same
//! voicing; we keep the one with the fewest pedals/levers.

use serde::Serialize;
use std::collections::BTreeMap;

/// Open strings 1..10 (MIDI): F#4 D#4 G#3 E3 B2 G#2 F#2 E2 D2 B1.
pub const OPEN: [i32; 10] = [66, 63, 56, 52, 47, 44, 42, 40, 38, 35];

/// (name, [(string index 0-9, semitones)])
pub fn changes() -> Vec<(&'static str, Vec<(usize, i32)>)> {
    vec![
        ("A", vec![(4, 2), (9, 2)]),    // B→C# on 5 and 10
        ("B", vec![(2, 1), (5, 1)]),    // G#→A on 3 and 6
        ("C", vec![(3, 2), (4, 2)]),    // E→F# on 4, B→C# on 5
        ("LKL", vec![(3, 1), (7, 1)]),  // E→F on 4 and 8
        ("LKR", vec![(3, -1), (7, -1)]), // E→D# on 4 and 8
        ("RKL", vec![(0, 1), (6, 1)]),  // F#→G on 1 and 7
        ("RKR", vec![(1, -1), (8, -1)]), // D#→D on 2, D→C# on 9
        ("P0", vec![(4, 1), (5, 2)]),   // optional: B→C on 5, G#→A# on 6
    ]
}

/// Legal combinations. Feet: A and C never together; P0 only alone or with A.
/// Each knee moves one way at a time. Opposite pulls on one string are excluded.
pub fn combos() -> Vec<Vec<&'static str>> {
    let feet: Vec<Vec<&str>> = vec![vec![], vec!["A"], vec!["B"], vec!["C"], vec!["A", "B"], vec!["B", "C"], vec!["P0"], vec!["P0", "A"]];
    let left: Vec<Option<&str>> = vec![None, Some("LKL"), Some("LKR")];
    let right: Vec<Option<&str>> = vec![None, Some("RKL"), Some("RKR")];
    let ch = changes();
    let mut out = vec![];
    for f in &feet {
        for l in &left {
            for r in &right {
                let mut c = f.clone();
                c.extend(l.iter().copied());
                c.extend(r.iter().copied());
                // conflict: opposite directions on one string
                let mut dirs = [0i32; 10];
                let mut bad = false;
                for name in &c {
                    for &(s, d) in &ch.iter().find(|x| x.0 == *name).unwrap().1 {
                        if dirs[s] != 0 && dirs[s].signum() != d.signum() {
                            bad = true;
                        }
                        dirs[s] = d;
                    }
                }
                if !bad {
                    out.push(c);
                }
            }
        }
    }
    out
}

pub fn pitches(combo: &[&str], fret: i32) -> [i32; 10] {
    let ch = changes();
    let mut delta = [0i32; 10];
    for name in combo {
        for &(s, d) in &ch.iter().find(|x| x.0 == *name).unwrap().1 {
            // same-direction pulls on one string: the bigger one wins
            if d.abs() > delta[s].abs() {
                delta[s] = d;
            }
        }
    }
    let mut p = OPEN;
    for i in 0..10 {
        p[i] += delta[i] + fret;
    }
    p
}

#[derive(Serialize, Clone, Debug)]
pub struct Voicing {
    pub fret: i32,
    pub strings: [usize; 3], // 1-based string numbers
    pub combo: Vec<&'static str>,
    pub pitches: [i32; 3],
    pub inversion: u8, // 0 root position, 1 first, 2 second (by lowest note)
    pub p0: bool,
}

pub const MAX_SPAN: usize = 5; // strings within six adjacent strings

pub fn enumerate(root: i32, intervals: [i32; 3]) -> Vec<Voicing> {
    let pcs: Vec<i32> = intervals.iter().map(|i| (root + i).rem_euclid(12)).collect();
    let mut best: BTreeMap<(i32, [usize; 3], [i32; 3]), Vec<&'static str>> = BTreeMap::new();
    for combo in combos() {
        for fret in 0..12 {
            let p = pitches(&combo, fret);
            for a in 0..10 {
                for b in a + 1..10 {
                    for c in b + 1..10 {
                        if c - a > MAX_SPAN {
                            continue;
                        }
                        let tri = [p[a], p[b], p[c]];
                        let mut got: Vec<i32> = tri.iter().map(|x| x.rem_euclid(12)).collect();
                        got.sort();
                        got.dedup();
                        let mut want = pcs.clone();
                        want.sort();
                        if got != want {
                            continue;
                        }
                        // only the changes that touch these strings matter
                        let ch = changes();
                        let used: Vec<&'static str> = combo
                            .iter()
                            .copied()
                            .filter(|n| ch.iter().find(|x| x.0 == *n).unwrap().1.iter().any(|&(s, _)| s == a || s == b || s == c))
                            .collect();
                        let key = (fret, [a + 1, b + 1, c + 1], tri);
                        match best.get(&key) {
                            Some(prev) if prev.len() <= used.len() => {}
                            _ => {
                                best.insert(key, used);
                            }
                        }
                    }
                }
            }
        }
    }
    best.into_iter()
        .map(|((fret, strings, tri), combo)| {
            let low = *tri.iter().min().unwrap();
            let rel = (low - root).rem_euclid(12);
            let inversion = if rel == intervals[0].rem_euclid(12) { 0 } else if rel == intervals[1] { 1 } else { 2 };
            let p0 = combo.contains(&"P0");
            Voicing { fret, strings, combo, pitches: tri, inversion, p0 }
        })
        .collect()
}
