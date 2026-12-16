// Fux species-counterpoint checker: a line-for-line port of games/src/cpt.rs.
// Keep the two in sync; `node scripts/parity.mjs` compares them on random lines.
// Times are in eighth notes (bar = 8). Notes are {d, a}: diatonic number (C0 = 0)
// and accidental (-1, 0, +1).
const CPT = (() => {
  const BAR = 8;
  const LS = [0, 2, 4, 5, 7, 9, 11];
  const LETTERS = ['C', 'D', 'E', 'F', 'G', 'A', 'B'];
  const mod = (x, m) => ((x % m) + m) % m;
  const fdiv = (x, m) => Math.floor(x / m);
  const midi = n => 12 * fdiv(n.d, 7) + LS[mod(n.d, 7)] + n.a + 12;
  const letter = n => mod(n.d, 7);
  const name = n => LETTERS[letter(n)] + (n.a === 1 ? '#' : n.a === -1 ? 'b' : '') + fdiv(n.d, 7);
  const same = (x, y) => !!x && !!y && x.d === y.d && x.a === y.a;

  function harm(x, y) {
    const mx = midi(x), my = midi(y);
    const [lo, hi] = (my > mx || (my === mx && y.d >= x.d)) ? [x, y] : [y, x];
    const dd = hi.d - lo.d, dm = midi(hi) - midi(lo);
    const k = mod(dd, 7), s = mod(dm, 12);
    return {
      dd, dm, k, s,
      consonant: (k === 0 && s === 0) || (k === 2 && (s === 3 || s === 4)) || (k === 4 && s === 7) || (k === 5 && (s === 8 || s === 9)),
      perfect: (k === 0 && s === 0) || (k === 4 && s === 7),
      unison: dd === 0 && dm === 0,
      fifth: k === 4 && s === 7,
      octOrUni: k === 0 && s === 0,
      imperfect: (k === 2 && (s === 3 || s === 4)) || (k === 5 && (s === 8 || s === 9)),
    };
  }
  function mel(a, b) {
    const dd = b.d - a.d, dm = midi(b) - midi(a), ad = Math.abs(dd), am = Math.abs(dm);
    let allowed;
    switch (ad) {
      case 0: allowed = am === 0; break;
      case 1: allowed = am === 1 || am === 2; break;
      case 2: allowed = am === 3 || am === 4; break;
      case 3: allowed = am === 5; break;
      case 4: allowed = am === 7; break;
      case 5: allowed = dd > 0 && dm === 8; break;
      case 7: allowed = am === 12; break;
      default: allowed = false;
    }
    return { dd, dm, step: ad === 1 && (am === 1 || am === 2), leap: ad >= 2, repeat: dd === 0 && dm === 0, dir: Math.sign(dm), allowed };
  }
  const fictaLetter = m => ({ 1: 0, 4: 3, 5: 4 })[m];
  // musica ficta for the 6th (Aeolian F# G# A): see raised6_ok in cpt.rs
  function raised6Ok(mode, p, next) {
    const fl = fictaLetter(mode); if (fl === undefined) return false;
    const l6 = (mode + 5) % 7, aug2 = mod(LS[fl] + 1 - LS[l6], 12) === 3;
    return p.a === 1 && letter(p) === l6 && aug2 && (!next || (next.d === p.d + 1 && next.a === 1));
  }
  const MODE_NAMES = ['Ionian', 'Dorian', 'Phrygian', 'Lydian', 'Mixolydian', 'Aeolian', 'Locrian'];

  function fixedRhythm(species, bars, restStart) {
    const r = [];
    for (let b = 0; b < bars; b++) {
      if (b === bars - 1) { r.push([[8, 'a']]); continue; }
      if (species === 1) r.push([[8, 'a']]);
      else if (species === 2) r.push(b === 0 && restStart ? [[4, 'r'], [4, 'a']] : [[4, 'a'], [4, 'a']]);
      else if (species === 3) r.push(b === 0 && restStart ? [[2, 'r'], [2, 'a'], [2, 'a'], [2, 'a']] : [[2, 'a'], [2, 'a'], [2, 'a'], [2, 'a']]);
      else if (species === 4) r.push(b === 0 ? [[4, 'r'], [4, 'a']] : [[4, 't'], [4, 'a']]);
      else r.push([[4, 'a'], [4, 'a']]);
    }
    return r;
  }
  const TEMPLATES = [
    ['h h', [[4, 'a'], [4, 'a']]], ['h q q', [[4, 'a'], [2, 'a'], [2, 'a']]], ['q q h', [[2, 'a'], [2, 'a'], [4, 'a']]],
    ['q q q q', [[2, 'a'], [2, 'a'], [2, 'a'], [2, 'a']]], ['h q e e', [[4, 'a'], [2, 'a'], [1, 'a'], [1, 'a']]],
    ['q e e q q', [[2, 'a'], [1, 'a'], [1, 'a'], [2, 'a'], [2, 'a']]], ['t h', [[4, 't'], [4, 'a']]], ['t q q', [[4, 't'], [2, 'a'], [2, 'a']]],
    ['r h', [[4, 'r'], [4, 'a']]], ['r q q', [[4, 'r'], [2, 'a'], [2, 'a']]],
  ];
  const attackCount = r => r.flat().filter(x => x[1] === 'a').length;

  function build(r, pitches) {
    const ev = []; let ai = 0, last = null;
    r.forEach((bar, b) => {
      let t = b * BAR;
      for (const [dur, kind] of bar) {
        let p = null;
        if (kind === 'a') { p = pitches[ai] || null; ai++; last = p; } else if (kind === 't') p = last;
        ev.push({ p, start: t, dur, kind });
        t += dur;
      }
    });
    return ev;
  }
  const barsEqual = (x, y) => JSON.stringify(x) === JSON.stringify(y);

  function check(ch, r, pitches, full) {
    const ev = build(r, pitches);
    const sp = ch.species, bars = ch.cf.length;
    const cfAt = e => ch.cf[fdiv(e.start, BAR)];
    const out = [];
    const push = (rule, err, at, msg) => { if (!out.some(i => i.rule === rule && i.at === at)) out.push({ rule, err, at, msg }); };
    const sounding = ev.map((e, i) => i).filter(i => ev[i].kind !== 'r');
    const att = ev.map((e, i) => i).filter(i => ev[i].kind === 'a');
    const fl = fictaLetter(ch.mode);
    const penAtt = att.length >= 2 ? att[att.length - 2] : null;
    const anteAtt = att.length >= 3 ? att[att.length - 3] : null;
    const finalEv = att[att.length - 1];

    for (const i of sounding) {
      const p = ev[i].p; if (!p) continue;
      const c = cfAt(ev[i]);
      if (ev[i].kind === 'a' && p.a !== 0) {
        const ok = (p.a === 1 && letter(p) === fl && i === penAtt) || (i === anteAtt && raised6Ok(ch.mode, p, penAtt === null ? null : ev[penAtt].p));
        if (!ok) push('chromatic', true, i, `${name(p)} is outside the mode (only the cadential leading tone is raised, plus in Aeolian the 6th just before it)`);
      }
      if ((ch.above && midi(p) < midi(c)) || (!ch.above && midi(p) > midi(c))) push('cross', true, i, 'the voices cross');
      if (harm(c, p).dd > 11) push('spacing', false, i, 'voices more than a twelfth apart');
    }
    const known = att.map(i => ev[i].p).filter(Boolean);
    if (known.length >= 2) {
      const ds = known.map(n => n.d);
      if (Math.max(...ds) - Math.min(...ds) > 9) push('range', false, att[0], 'melodic range wider than a tenth');
    }

    let run = [];
    for (let w = 0; w + 1 < att.length; w++) {
      const a = att[w], b = att[w + 1];
      const pa = ev[a].p, pb = ev[b].p;
      if (!pa || !pb) { run = []; continue; }
      const m = mel(pa, pb);
      if (m.repeat) push('repeat', sp !== 1, b, sp === 1 ? 'repeated note' : 'repeated note (strike it or tie it)');
      else if (!m.allowed) push('melodic', true, b, `forbidden melodic interval ${name(pa)} → ${name(pb)}`);
      if (Math.abs(m.dd) >= 4) {
        const c = att[w + 2];
        if (c !== undefined && ev[c].p) {
          const n = mel(pb, ev[c].p);
          if (!(n.step && n.dir === -m.dir)) push('recover', false, c, 'large leap not recovered by a step back');
        }
      }
      if (m.leap) {
        const prev = run[run.length - 1];
        if (prev) {
          if (prev[1] === m.dir) {
            const total = harm(ev[prev[0]].p, pb);
            if (run.length >= 2 && run[run.length - 2][1] === m.dir) push('leaps', true, b, 'three leaps in the same direction');
            else if (!total.consonant || total.dm > 12) push('outline', true, b, 'two leaps outline a dissonance');
          } else run = [];
        }
        run.push([a, m.dir, m.dm]);
      } else run = [];
    }
    for (let w = 0; w + 3 < att.length; w++) {
      const ps = [0, 1, 2, 3].map(k => ev[att[w + k]].p);
      if (ps.every(Boolean) && same(ps[0], ps[2]) && same(ps[1], ps[3]) && !same(ps[0], ps[1])) push('oscillate', false, att[w + 3], 'the line wobbles back and forth between two notes');
    }

    const nxt = i => sounding.find(j => j > i);
    const prv = i => { for (let k = sounding.length - 1; k >= 0; k--) if (sounding[k] < i) return sounding[k]; return undefined; };
    for (const i of sounding) {
      const p = ev[i].p; if (!p) continue;
      const c = cfAt(ev[i]);
      const h = harm(c, p);
      const downbeat = ev[i].start % BAR === 0;
      if (h.unison && i !== att[0] && i !== finalEv && (sp === 1 || downbeat)) push('unison', true, i, 'unison in the middle of the line');
      if (ev[i].dur === 1 && ![2, 3, 6, 7].includes(ev[i].start % BAR)) push('eighths', true, i, 'eighth notes belong on the 2nd or 4th quarter');
      if (h.consonant) continue;
      if (sp === 1) { push('diss', true, i, 'dissonance (first species allows consonances only)'); continue; }
      if (ev[i].kind === 't') {
        const a = prv(i);
        const prep = harm(ch.cf[fdiv(ev[a].start, BAR)], p);
        if (!prep.consonant) push('susp', true, i, 'suspension not prepared by a consonance');
        const num = ch.above ? p.d - c.d : c.d - p.d;
        const k = mod(num, 7);
        if (ch.above) {
          // a lone 9–8 is fine (Izzy, 2026-12-15: 7–6 and 4–3 are better because they resolve to imperfect
          // consonances, which is an aim, not a fault). Two in a row are octaves on successive attacks, which the
          // parallels check already calls an error.
          if (!(k === 6 || k === 3 || (k === 1 && num >= 8))) push('susp', true, i, 'only 7–6, 4–3 and 9–8 suspensions above the cantus');
        } else if (k !== 1) push('susp', true, i, 'below the cantus only the 2–3 (9–10) suspension resolves well');
        const n = nxt(i);
        if (n !== undefined && ev[n].p) {
          const m = mel(p, ev[n].p);
          const hn = harm(ch.cf[fdiv(ev[n].start, BAR)], ev[n].p);
          if (!(m.step && m.dm < 0 && hn.consonant)) push('susp', true, i, 'suspension must resolve down by step to a consonance');
        }
        continue;
      }
      if (downbeat) { push('diss', true, i, 'dissonance on the downbeat'); continue; }
      // a bar where the chain of ties is broken follows second species (Fux)
      const broken = sp === 4 && ev[i].start >= BAR && ev.some(e => e.start === fdiv(ev[i].start, BAR) * BAR && e.kind === 'a');
      if (sp === 4 && !broken) { push('upbeat-diss', true, i, 'in fourth species the attacks must be consonant'); continue; }
      const a = prv(i), n = nxt(i);
      if (a === undefined || n === undefined) continue;
      const pa = ev[a].p, pn = ev[n].p;
      if (!pa || !pn) continue;
      const mp = mel(pa, p), mn = mel(p, pn);
      if (mp.step && mn.step && mp.dir === mn.dir) continue;
      if (mp.step && mn.step && mp.dir === -mn.dir && ev[i].dur <= 2) { push('neighbor', false, i, 'neighbor-note dissonance (Fux prefers passing tones)'); continue; }
      if (ev[i].dur === 2 && ev[i].start % BAR === 2 && mp.step && mp.dm < 0 && mn.dd === -2) {
        const hn = harm(ch.cf[fdiv(ev[n].start, BAR)], pn);
        const j = nxt(n);
        const after = j !== undefined ? ev[j].p : null;
        let turns = null;
        if (after) { const m2 = mel(pn, after); turns = m2.step && m2.dm > 0; }
        if (hn.consonant && turns !== false) continue;
      }
      push('diss', true, i, 'dissonance must be a passing tone');
    }

    const firstIn = b => { const i = ev.findIndex(e => e.start === b * BAR); return i < 0 ? undefined : i; };
    const lastBefore = b => { for (let i = ev.length - 1; i >= 0; i--) if (ev[i].start < b * BAR) return i; return undefined; };
    for (let b = 1; b < bars; b++) {
      const y = firstIn(b), x = lastBefore(b);
      if (y === undefined || x === undefined) continue;
      if (ev[y].kind === 't' || ev[x].kind === 'r') continue;
      const px = ev[x].p, py = ev[y].p; if (!px || !py) continue;
      const hx = harm(ch.cf[b - 1], px), hy = harm(ch.cf[b], py);
      const cm = mel(ch.cf[b - 1], ch.cf[b]), pm = mel(px, py);
      const sameKind = hx.perfect && hy.perfect && hx.fifth === hy.fifth;
      if (sameKind && !pm.repeat) push('par', true, y, `consecutive ${hy.fifth ? 'fifths' : 'octaves'}`);
      else if (hy.perfect && !pm.repeat && pm.dir === cm.dir) push('hidden', sp === 1, y, 'similar motion into a perfect consonance (hidden fifth/octave)');
    }
    // fourth species: each break in the chain of ties is a style note
    if (sp === 4) for (let b = 1; b < bars - 1; b++) {
      const y = firstIn(b);
      if (y !== undefined && ev[y].kind === 'a') push('lig', false, y, 'the chain of ties breaks here (second species for a bar): Fux allows it only when no tie works');
    }
    if (sp >= 2) {
      for (let b = 1; b < bars; b++) {
        let x, y;
        if (sp === 4) {
          x = ev.findIndex(e => e.start === (b - 1) * BAR + 4 && e.kind === 'a'); y = ev.findIndex(e => e.start === b * BAR + 4 && e.kind === 'a');
          if (x < 0) x = undefined; if (y < 0) y = undefined;
        } else { x = firstIn(b - 1); y = firstIn(b); }
        if (x === undefined || y === undefined) continue;
        if (ev[x].kind === 'r' || ev[y].kind === 't' || ev[x].kind === 't') continue;
        const px = ev[x].p, py = ev[y].p; if (!px || !py) continue;
        const hx = harm(cfAt(ev[x]), px), hy = harm(cfAt(ev[y]), py);
        if (hx.perfect && hy.perfect && hx.fifth === hy.fifth && !same(px, py)) {
          // Fux (Gradus, 2nd species): a skip of a third or less between them is "hardly existing", so the ear still
          // hears the parallels (error); a larger leap "causes the ear to forget" the first one (fine, no note). His
          // third species raises no objection: three moving quarters separate them. Florid bars follow whichever species
          // they behave like (quarters = third). Izzy, 2026-12-13: "bring it in line with fux".
          let wide = false, atk = 0;
          for (let j = x; j < y; j++) {
            if (ev[j].kind === 'a') atk++;
            if (ev[j].kind === 'a' && ev[j + 1] && ev[j + 1].p && ev[j].p && Math.abs(mel(ev[j].p, ev[j + 1].p).dd) >= 3) wide = true;
          }
          const fine = sp === 3 || (sp !== 4 && (wide || (sp === 5 && atk >= 3)));
          if (!fine) push('par-db', true, y, `${hy.fifth ? 'fifths' : 'octaves'} on successive ${sp === 4 ? 'attacks' : 'downbeats'}`);
        }
      }
    }
    if (sp === 1) {
      let runN = 0, prev = null;
      for (const i of att) {
        const p = ev[i].p; if (!p) { runN = 0; prev = null; continue; }
        const h = harm(cfAt(ev[i]), p);
        if (h.imperfect && prev === h.k) { runN++; if (runN === 3) push('imperfect-run', false, i, 'more than three parallel thirds or sixths in a row'); }
        else runN = 0;
        prev = h.imperfect ? h.k : null;
      }
    }
    if (ev[att[0]].p) {
      const h = harm(cfAt(ev[att[0]]), ev[att[0]].p);
      if (!h.perfect || (!ch.above && h.fifth)) push('start', true, att[0], ch.above ? 'begin on a unison, fifth or octave' : 'below the cantus, begin on a unison or octave');
    }
    const complete = att.every(i => ev[i].p);
    // ending and cadence: judged as soon as their own notes are written
    const f = ev[finalEv].p;
    if (f && !harm(ch.cf[bars - 1], f).octOrUni) push('end', true, finalEv, 'end on a unison or octave');
    if (penAtt !== null && ev[penAtt].p) {
      const pq = ev[penAtt].p;
      if (f) {
        const hq = harm(cfAt(ev[penAtt]), pq);
        const shape = ch.above ? (hq.k === 5 && hq.s === 9) : (hq.k === 2 && hq.s === 3);
        if (!shape || !mel(pq, f).step) push('cadence', true, penAtt, ch.above ? 'cadence: a major sixth opening by step to the octave' : 'cadence: a minor third closing by step to the unison/octave');
      }
      if (letter(pq) === fl && pq.a === 0) push('leading', true, penAtt, 'raise the leading tone at the cadence');
    }
    // whole-line style notes wait for the complete line
    if (full && complete) {
      const mx = Math.max(...known.map(midi));
      if (known.filter(n => midi(n) === mx).length > 1) push('climax', false, att[0], 'the high point appears more than once');
      if (sp === 5) {
        let s = 1;
        for (let b = 1; b < bars - 1; b++) {
          if (barsEqual(r[b], r[b - 1])) { s++; if (s === 3) push('variety', false, ev.findIndex(e => e.start === b * BAR), 'three bars in a row with the same rhythm'); }
          else s = 1;
        }
      }
    }
    if (ch.inv) {
      // the inverted pair, checked up to the cadence (the last two bars are free)
      const sh = ch.above ? -ch.inv : ch.inv;
      const flip = { ...ch, above: !ch.above, inv: null, lo: ch.lo + sh, hi: ch.hi + sh };
      // the moved line keeps its accidentals (ficta only ever raises: a raised 6th or leading tone stays raised)
      const moved = pitches.map(p => p ? { d: p.d + sh, a: p.a } : null);
      const cut = (bars - 2) * BAR;
      for (const is of check(flip, r, moved, full)) {
        if (!INV_RULES.includes(is.rule) || ev[is.at].start >= cut) continue;
        push('inv-' + is.rule, is.err || is.rule === 'cross', is.at, 'inverted: ' + is.msg);
      }
    }
    out.sort((p, q) => p.at - q.at || (q.err - p.err));
    return out;
  }
  const INV_RULES = ['diss', 'susp', 'upbeat-diss', 'par', 'hidden', 'par-db', 'cross'];
  return { BAR, LETTERS, MODE_NAMES, midi, name, letter, harm, mel, fictaLetter, fixedRhythm, TEMPLATES, attackCount, build, check, mod, fdiv, raised6Ok };
})();
if (typeof module !== 'undefined') module.exports = CPT;
