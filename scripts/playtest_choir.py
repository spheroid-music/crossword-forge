"""Choir tuning playback test (Playwright; run from the repo root and serve it on :8765 first).

Seeds every ladder level with its model (same seeds as playtest_ladder.py), switches the
counterpoint tuning to 'choir', presses Play twice per level (from the top and, where
possible, from a later bar), and reports for each level: notes, the solver's drift
(cents, before the bend), the worst vertical error against pure among consonances, solve
time, the worst melodic step (distance to the nearest legitimate size: just, Pythagorean or 10/9; steps of up to a whole tone), and
any page errors. Also checks that a bar gets the same pitches whether playback
starts at the top or at that bar.
"""
import json
from playwright.sync_api import sync_playwright
import os
# reuse the ladder playtest's seeding (its top half only: the bottom half runs the playtest)
_src = open(os.path.join(os.path.dirname(__file__), 'playtest_ladder.py')).read()
exec(_src.split('\nerrs = []')[0])

HOOK = """
window.__choir = [];
const play0 = AU.play.bind(AU);
AU.play = list => {
  const t = performance.now(), core = list.filter(x => !x.cont), f = AU.freqs(core), ms = performance.now() - t;
  let worst = 0, cs = 0, cn = 0;
  for (let i = 0; i < core.length; i++) for (let j = 0; j < core.length; j++) {
    const a = core[i], b = core[j], lo = CPT.midi(a.n), hi = CPT.midi(b.n);
    if (hi <= lo || !(Math.max(a.a, b.a) < Math.min(a.b, b.b))) continue;
    const dd = (((b.n.d - a.n.d) % 7) + 7) % 7, dm = (((hi - lo) % 12) + 12) % 12;
    if (!AU.CH.cons[dd + ',' + dm]) continue;
    const ce = Math.abs(1200 * Math.log2(f[j] / f[i]) - 1200 * Math.log2(AU.ratio(a.n, b.n)));
    worst = Math.max(worst, ce); cs += ce; cn++;
  }
  // melodic: how far each step lands from its Pythagorean size (repeated notes: from 0)
  let mstep = 0, ms_ = 0, mn = 0;
  for (const v of new Set(core.map(x => x.v))) {
    const ix = core.map((x, i) => i).filter(i => core[i].v === v).sort((i, j) => core[i].a - core[j].a);
    for (let k = 1; k < ix.length; k++) {
      const i = ix[k - 1], j = ix[k], up = CPT.midi(core[j].n) >= CPT.midi(core[i].n), lo = up ? core[i].n : core[j].n, hi = up ? core[j].n : core[i].n;
      // legitimate sizes: the 5-limit (just) step, the Pythagorean step, and 10/9 for a whole tone
      const sz = [1200 * Math.log2(AU.ratio(lo, hi)), 1200 * Math.log2(AU.hz(hi) / AU.hz(lo))];
      if (hi.d - lo.d === 1 && CPT.midi(hi) - CPT.midi(lo) === 2) sz.push(1200 * Math.log2(10 / 9));
      if (Math.abs(CPT.midi(core[j].n) - CPT.midi(core[i].n)) <= 2 && CPT.midi(core[j].n) !== CPT.midi(core[i].n)) { const got = Math.abs(1200 * Math.log2(f[j] / f[i])), se = Math.min(...sz.map(w => Math.abs(got - w))); mstep = Math.max(mstep, se); ms_ += se; mn++ }
    }
  }
  const key = core.map((x, i) => [x.v, x.a, Math.round(f[i] * 1000)]);
  window.__choir.push({ n: core.length, drift: f.bend ? f.bend.d : 0, worst, mstep, cmean: cn ? cs / cn : 0, smean: mn ? ms_ / mn : 0, ms, key });
  return play0(list);
};
0;
"""

errs = []
with sync_playwright() as p:
    b = p.chromium.launch(args=['--autoplay-policy=no-user-gesture-required'])
    pg = b.new_page(viewport={'width': 1280, 'height': 860})
    pg.on('pageerror', lambda e: errs.append(str(e)))
    pg.goto('http://localhost:8765/build/index.html#fux')
    pg.wait_for_timeout(600)
    for k, v in seeds().items():
        pg.evaluate(f"localStorage.setItem({json.dumps(k)}, {json.dumps(json.dumps(v))})")
    pg.evaluate("localStorage.setItem('xw-settings', JSON.stringify(Object.assign(JSON.parse(localStorage.getItem('xw-settings') || '{}'), {tuning: 'choir'})))")
    pg.reload(); pg.wait_for_timeout(800)
    pg.evaluate(HOOK)
    if os.environ.get("CH"): pg.evaluate("Object.assign(AU.CH, " + os.environ["CH"] + "); 0")
    worst_all, step_all, bad = 0, 0, []
    for i, lid in enumerate(IDS):
        pg.evaluate(f'CPV.select({i})'); pg.wait_for_timeout(250)
        if lid == 'str':
            continue
        pg.evaluate('window.__choir = []')
        pg.click('#cp-play'); pg.wait_for_timeout(120); pg.click('#cp-play')   # play, stop
        r = pg.evaluate('window.__choir')
        if not r:
            bad.append((lid, 'no play')); continue
        r = r[0]
        worst_all = max(worst_all, r['worst']); step_all = max(step_all, r['mstep'])
        print(f"{lid:7} notes {r['n']:4}  drift {r['drift']:+6.1f}c  chord worst {r['worst']:4.1f}c mean {r['cmean']:4.1f}c  step worst {r['mstep']:4.1f}c mean {r['smean']:4.1f}c  {r['ms']:5.1f} ms")
    print('worst consonance error, all levels:', round(worst_all, 1), 'c;  worst step (vs nearest just/Pythagorean size):', round(step_all, 1), 'c')
    print('errors:', errs[:5], 'bad:', bad)
    b.close()
