// Compare the JS checkers (app/cpt-core.js, app/poly-core.js) with the Rust ones.
// Usage:
//   games/target/release/dailies parity --n 4000
//   games/target/release/dailies parity-poly
//   node scripts/parity.mjs [work/parity.json] [work/parity-poly.json]
import { createRequire } from 'module';
import fs from 'fs';
const require = createRequire(import.meta.url);
globalThis.CPT = require('../app/cpt-core.js');
const CPT = globalThis.CPT;
const POLY = require('../app/poly-core.js');

let failed = false;
const files = process.argv.slice(2);
if (!files.length) files.push('work/parity.json', 'work/parity-poly.json');
for (const file of files) {
  if (!fs.existsSync(file)) { console.log(`(skipping ${file}: not found)`); continue }
  const cases = JSON.parse(fs.readFileSync(file, 'utf8'));
  let bad = 0, issues = 0;
  for (const [n, c] of cases.entries()) {
    let got, want = c.issues, label;
    if (c.puzzle) {
      let p = c.puzzle;
      if (c.stretto) {
        const [cfg, durs, notes, delay, dd, off] = c.stretto;
        p = POLY.strettoPuzzle(cfg, durs, notes, delay, dd, off || 0);
        const sig = q => JSON.stringify(q.voices.map(v => [v.rhythm, v.given.map(n => n ? [n.d, n.a] : null)]));
        if (sig(p) !== sig(c.puzzle)) {
          if (bad < 5) console.log(`case ${n}: stretto builder differs`);
          bad++; continue;
        }
      }
      const notes = c.user ? POLY.assemble(p, c.user) : c.notes;
      const canon = ns => JSON.stringify(ns.map(r => r.map(n => n ? [n.d, n.a] : null)));
      if (c.user && canon(notes) !== canon(c.notes)) {
        if (bad < 5) console.log(`case ${n}: assemble differs`);
        bad++; continue;
      }
      got = POLY.check(p, notes, c.full);
      label = `poly ${p.voices.length} voices`;
    } else {
      got = CPT.check(c.ch, c.rhythm, c.pitches, c.full);
      label = `species ${c.ch.species}${c.ch.inv ? ' inv ' + c.ch.inv : ''}`;
    }
    const key = v => v.map(i => `${i.rule}|${i.err}|${i.v ?? ''}|${i.at}|${i.msg}`).sort().join('\n   ');
    issues += want.length;
    if (key(got) !== key(want)) {
      if (bad < 5) console.log(`case ${n} (${label})\n rust: ${key(want)}\n js:   ${key(got)}`);
      bad++;
    }
  }
  console.log(`${file}: ${cases.length - bad}/${cases.length} cases agree (${issues} issues checked)`);
  if (bad) failed = true;
}
process.exit(failed ? 1 : 0);
