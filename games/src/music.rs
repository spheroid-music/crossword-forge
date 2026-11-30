//! Pitch and interval primitives shared by the counterpoint and steel games.
//! A note is a diatonic number `d` (C0 = 0, D0 = 1 ... C4 = 28) plus an
//! accidental `a` (-1 flat, 0 natural, +1 sharp). Spelling matters for
//! counterpoint (an augmented 4th is not a diminished 5th), so intervals are
//! classified from both the diatonic distance and the semitone distance.

use serde::{Deserialize, Serialize};

pub const LETTER_SEMIS: [i32; 7] = [0, 2, 4, 5, 7, 9, 11];
pub const LETTERS: [&str; 7] = ["C", "D", "E", "F", "G", "A", "B"];

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize, Hash)]
pub struct Note {
    pub d: i32,
    pub a: i32,
}

impl Note {
    pub fn new(d: i32, a: i32) -> Note {
        Note { d, a }
    }
    pub fn letter(&self) -> usize {
        self.d.rem_euclid(7) as usize
    }
    pub fn octave(&self) -> i32 {
        self.d.div_euclid(7)
    }
    pub fn midi(&self) -> i32 {
        12 * self.octave() + LETTER_SEMIS[self.letter()] + self.a + 12
    }
    pub fn name(&self) -> String {
        let acc = match self.a {
            1 => "#",
            -1 => "b",
            _ => "",
        };
        format!("{}{}{}", LETTERS[self.letter()], acc, self.octave())
    }
}

/// Harmonic interval between two simultaneous notes (order-free).
#[derive(Clone, Copy, Debug)]
pub struct Harm {
    pub dd: i32, // diatonic distance, >= 0
    pub dm: i32, // semitone distance, >= 0
    pub k: i32,  // simple diatonic class 0..6 (0 = unison/octave)
    pub s: i32,  // simple semitone class 0..11
}

pub fn harm(x: Note, y: Note) -> Harm {
    let (lo, hi) = if (y.midi(), y.d) >= (x.midi(), x.d) { (x, y) } else { (y, x) };
    let dd = hi.d - lo.d;
    let dm = hi.midi() - lo.midi();
    Harm { dd, dm, k: dd.rem_euclid(7), s: dm.rem_euclid(12) }
}

impl Harm {
    pub fn consonant(&self) -> bool {
        matches!((self.k, self.s), (0, 0) | (2, 3) | (2, 4) | (4, 7) | (5, 8) | (5, 9))
    }
    pub fn perfect(&self) -> bool {
        matches!((self.k, self.s), (0, 0) | (4, 7))
    }
    pub fn unison(&self) -> bool {
        self.dd == 0 && self.dm == 0
    }
    pub fn fifth(&self) -> bool {
        self.k == 4 && self.s == 7
    }
    pub fn octave_or_unison(&self) -> bool {
        self.k == 0 && self.s == 0
    }
    pub fn imperfect(&self) -> bool {
        matches!((self.k, self.s), (2, 3) | (2, 4) | (5, 8) | (5, 9))
    }
}

/// Melodic interval from `a` to `b`.
/// A pitch class as a name.
pub fn pc_name(q: i32) -> String {
    ["C", "C♯", "D", "E♭", "E", "F", "F♯", "G", "A♭", "A", "B♭", "B"][q.rem_euclid(12) as usize].to_string()
}

#[derive(Clone, Copy, Debug)]
pub struct Mel {
    pub dd: i32, // signed diatonic steps
    pub dm: i32, // signed semitones
}

pub fn mel(a: Note, b: Note) -> Mel {
    Mel { dd: b.d - a.d, dm: b.midi() - a.midi() }
}

impl Mel {
    pub fn is_step(&self) -> bool {
        self.dd.abs() == 1 && (1..=2).contains(&self.dm.abs())
    }
    pub fn is_leap(&self) -> bool {
        self.dd.abs() >= 2
    }
    pub fn is_repeat(&self) -> bool {
        self.dd == 0 && self.dm == 0
    }
    pub fn dir(&self) -> i32 {
        self.dm.signum()
    }
    /// Fux's permitted melodic intervals: m2 M2 m3 M3 P4 P5, m6 rising, P8.
    pub fn allowed(&self) -> bool {
        let (d, m) = (self.dd.abs(), self.dm.abs());
        match d {
            0 => m == 0,
            1 => m == 1 || m == 2,
            2 => m == 3 || m == 4,
            3 => m == 5,
            4 => m == 7,
            5 => self.dd > 0 && self.dm == 8,
            7 => m == 12,
            _ => false,
        }
    }
}
