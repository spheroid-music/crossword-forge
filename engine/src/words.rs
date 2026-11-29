//! Word lists in the standard `ENTRY;SCORE` format (score 0-100).

use std::collections::HashMap;
use std::fs;
use std::path::Path;

pub fn normalise(s: &str) -> String {
    s.chars().filter(|c| c.is_ascii_alphabetic()).map(|c| c.to_ascii_uppercase()).collect()
}

fn read(path: &Path) -> Result<Vec<(String, u8)>, String> {
    let bytes = fs::read(path).map_err(|e| format!("{}: {e}", path.display()))?;
    let text = String::from_utf8_lossy(&bytes);
    let mut out = vec![];
    for line in text.lines() {
        let line = line.split('#').next().unwrap_or("").trim();
        if line.is_empty() {
            continue;
        }
        let (w, s) = line.split_once(';').unwrap_or((line, "50"));
        let w = normalise(w);
        if w.len() < 2 {
            continue;
        }
        if let Ok(s) = s.trim().parse::<u8>() {
            out.push((w, s.min(100)));
        }
    }
    Ok(out)
}

/// Master list builder.
/// * `lists`: merged keeping the best score for each entry
/// * `overrides`: force a score (use to bury or rescue entries)
/// * `blocks`: one entry per line, removed entirely
pub struct WordList {
    pub map: HashMap<String, u8>,
}

impl WordList {
    pub fn load(lists: &[String], overrides: &[String], blocks: &[String]) -> Result<WordList, String> {
        let mut map: HashMap<String, u8> = HashMap::with_capacity(600_000);
        for p in lists {
            for (w, s) in read(Path::new(p))? {
                let e = map.entry(w).or_insert(0);
                *e = (*e).max(s);
            }
        }
        for p in overrides {
            for (w, s) in read(Path::new(p))? {
                map.insert(w, s);
            }
        }
        for p in blocks {
            let text = fs::read_to_string(p).map_err(|e| format!("{p}: {e}"))?;
            for line in text.lines() {
                let w = normalise(line.split('#').next().unwrap_or(""));
                map.remove(&w);
            }
        }
        Ok(WordList { map })
    }

    /// Pattern search: `?` matches any letter. Returns (word, score) best-first.
    pub fn search(&self, pattern: &str, min: u8, limit: usize) -> Vec<(String, u8)> {
        let pat: Vec<u8> = pattern.to_ascii_uppercase().bytes().filter(|b| b.is_ascii_alphabetic() || *b == b'?' || *b == b'.').collect();
        let mut hits: Vec<(String, u8)> = self
            .map
            .iter()
            .filter(|(w, s)| {
                **s >= min
                    && w.len() == pat.len()
                    && w.bytes().zip(&pat).all(|(a, &p)| p == b'?' || p == b'.' || a == p)
            })
            .map(|(w, s)| (w.clone(), *s))
            .collect();
        hits.sort_by(|a, b| b.1.cmp(&a.1).then(a.0.cmp(&b.0)));
        hits.truncate(limit);
        hits
    }
}
