// Compare the JS checker (app/cpt-core.js) with the Rust one on random lines.
// Usage: games/target/release/dailies parity --n 4000 && node scripts/parity.mjs
import { createRequire } from 'module';
import fs from 'fs';
const require = createRequire(import.meta.url);
const CPT = require('../app/cpt-core.js');
const cases = JSON.parse(fs.readFileSync(process.argv[2] || 'work/parity.json', 'utf8'));
let bad = 0;
const key = v => v.map(i => `${i.rule}|${i.err}|${i.at}`).sort().join(' ');
for (const [n, c] of cases.entries()) {
  const got = CPT.check(c.ch, c.rhythm, c.pitches, c.full);
  if (key(got) !== key(c.issues)) {
    if (bad < 5) console.log(`case ${n} species ${c.ch.species}\n rust: ${key(c.issues)}\n js:   ${key(got)}`);
    bad++;
  }
}
const errs = cases.reduce((s, c) => s + c.issues.length, 0);
console.log(`${cases.length - bad}/${cases.length} cases agree (${errs} issues checked)`);
process.exit(bad ? 1 : 0);
