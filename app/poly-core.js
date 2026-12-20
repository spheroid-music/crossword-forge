// Multi-voice counterpoint + chorale checker: a line-for-line port of games/src/poly.rs
// (plus the stretto builder from levels.rs). Keep them in sync:
//   games/target/release/dailies parity-poly && node scripts/parity.mjs work/parity.json work/parity-poly.json
// Uses CPT (cpt-core.js) for intervals and event building.
const POLY = (() => {
  const C = (typeof CPT !== 'undefined') ? CPT : require('./cpt-core.js');
  const { BAR, midi, name, harm, mel, build, mod, fictaLetter } = C;
  const LS = [0, 2, 4, 5, 7, 9, 11];
  const letter = n => mod(n.d, 7);
  const same = (x, y) => !!x && !!y && x.d === y.d && x.a === y.a;
  const pc = n => mod(midi(n), 12);
  const pcName = q => ['C', 'C♯', 'D', 'E♭', 'E', 'F', 'F♯', 'G', 'A♭', 'A', 'B♭', 'B'][mod(q, 12)];

  // ---------------------------------------------------------------- keys
  const home = cfg => ({ tonal: cfg.tonal, fin: cfg.fin, tacc: cfg.tacc, minor: cfg.minor });
  function keyAt(cfg, t) {
    let r = null;
    for (const x of (cfg.keys || [])) if (x.t <= t) r = x;
    return r ? { tonal: cfg.tonal, fin: r.fin, tacc: r.tacc, minor: r.minor } : home(cfg);
  }
  function keyAcc(k, l) {
    if (!k.tonal) return 0;
    const steps = k.minor ? [0, 2, 3, 5, 7, 8, 10] : [0, 2, 4, 5, 7, 9, 11];
    const j = (l + 7 - k.fin) % 7;
    const want = LS[k.fin] + k.tacc + steps[j];
    return mod(want - LS[l] + 6, 12) - 6;
  }
  const tonicPc = k => mod(LS[k.fin] + (k.tonal ? k.tacc : 0), 12);
  const keyLabel = k => 'CDEFGAB'[k.fin] + (k.tacc === 1 ? '♯' : k.tacc === -1 ? '♭' : '') + (k.minor ? ' minor' : ' major');
  const degree = (k, n) => (letter(n) + 7 - k.fin) % 7;
  // diatonic transposition within a key (sequences, inversion at the 10th/12th): a raised note stays
  // raised (leading tones in applied-dominant chains), a lowered one doesn't (C7's B♭ a step up is
  // D7's C, not C♭); by whole octaves it's exact
  function transpose(k, n, dd) {
    const d = n.d + dd;
    if (mod(dd, 7) === 0) return { d, a: n.a };
    const raised = Math.max(0, Math.min(1, n.a - keyAcc(k, letter(n))));
    return { d, a: keyAcc(k, mod(d, 7)) + raised };
  }
  function shift(n, dd, semis) {
    const d = n.d + dd;
    return { d, a: midi(n) + semis - midi({ d, a: 0 }) };
  }
  function mirror(k, n, m) { const d = m - n.d; return { d, a: keyAcc(k, mod(d, 7)) } }
  const minorThirdMode = f => f === 1 || f === 2 || f === 5;
  function pitchOk(k, n, penult, last) {
    const base = keyAcc(k, letter(n));
    if (k.tonal) {
      const deg = degree(k, n);
      return n.a === base || (k.minor && (deg === 5 || deg === 6) && n.a === base + 1);
    }
    return n.a === 0
      || (n.a === 1 && penult && letter(n) === fictaLetter(k.fin))
      || (n.a === 1 && last && minorThirdMode(k.fin) && letter(n) === (k.fin + 2) % 7);
  }
  function keyChords(k) {
    const out = [];
    for (let deg = 0; deg < 7; deg++) {
      const pcs = [0, 1, 2, 3].map(j => {
        const l = (k.fin + deg + 2 * j) % 7;
        let a = keyAcc(k, l);
        if (k.minor && (l + 7 - k.fin) % 7 === 6) a += 1;
        return mod(LS[l] + a, 12);
      });
      out.push({ pcs: pcs.slice(0, 3), degree: deg, fig: '' });
      out.push({ pcs, degree: deg, fig: '' });
    }
    return out;
  }
  function identify(k, pcs) {
    for (const c of keyChords(k)) {
      if (pcs.every(p => c.pcs.includes(p)) && pcs.includes(c.pcs[0]) && pcs.includes(c.pcs[1])) {
        if (c.pcs.length === 4 && !pcs.includes(c.pcs[3])) continue;
        return c;
      }
    }
    return null;
  }

  // ---------------------------------------------------------------- assembly
  const attacks = r => r.flat().filter(x => x[1] === 'a').length;
  function assemble(p, user) {
    const out = p.voices.map((pv, v) => {
      const n = attacks(pv.rhythm), row = [];
      for (let i = 0; i < n; i++) {
        const g = pv.given[i];
        row.push(g ? g : ((user[v] && user[v][i]) || null));
      }
      return row;
    });
    const hk = home(p.cfg);
    for (let pass = 0; pass < 2; pass++) {
      for (let v = 0; v < p.voices.length; v++) {
        for (const c of (p.voices[v].copies || [])) {
          for (let k = 0; k < c.count; k++) {
            const src = out[c.src][c.from + k] || null;
            let val = null;
            if (src) {
              if (c.mirror !== null && c.mirror !== undefined) val = mirror(hk, src, c.mirror);
              else if (c.semis !== null && c.semis !== undefined) val = shift(src, c.dd, c.semis);
              else val = transpose(hk, src, c.dd);
            }
            if (c.to + k < out[v].length) out[v][c.to + k] = val;
          }
        }
      }
    }
    return out;
  }
  function editable(p) {
    return p.voices.map(pv => {
      const n = attacks(pv.rhythm), row = [];
      for (let i = 0; i < n; i++) row.push(!pv.given[i] && !(pv.copies || []).some(c => i >= c.to && i < c.to + c.count));
      return row;
    });
  }

  // ---------------------------------------------------------------- checker
  // free style: which leaps Fux forbids but Bach uses. 0 = not special, 1 = fine, 2 = style note
  function freeLeap(m) {
    const d = Math.abs(m.dd), s = Math.abs(m.dm);
    if (d === 0 && s === 1) return 1;
    if (d === 5 && (s === 8 || s === 9)) return 1;
    if (d === 3 && s === 4) return 1;
    if (d === 4 && s === 6) return 1;
    if (d === 6 && s === 9) return 1;
    if (d === 6 && s === 10) return 2;
    return 0;
  }
  // notes whose letters stack in thirds (a triad or seventh chord outline)
  const tertian = ns => { const ls = ns.map(n => mod(n.d, 7)); return ls.some(r => ls.every(l => [0, 2, 4, 6].includes(mod(l - r, 7)))) };
  const covering = (ev, t) => { const i = ev.findIndex(e => e.start <= t && t < e.start + e.dur); return i < 0 ? null : i };
  const INV_RULES = ['diss', 'susp', 'par', 'hidden', 'cross'];

  function check(p, notes, full) {
    const cfg = p.cfg, hk = home(cfg), nv = p.voices.length;
    const evs = p.voices.map((pv, v) => build(pv.rhythm, notes[v]));
    const out = [];
    const push = (rule, err, v, at, msg) => { if (!out.some(i => i.rule === rule && i.v === v && i.at === at)) out.push({ rule, err, v, at, msg }) };
    const times = [...new Set(evs.flat().map(e => e.start))].sort((a, b) => a - b);
    const endT = Math.max(0, ...evs.flat().map(e => e.start + e.dur));
    const sound = (v, t) => {
      const i = covering(evs[v], t);
      if (i === null || evs[v][i].kind === 'r' || !evs[v][i].p) return null;
      return [i, evs[v][i].p];
    };
    const settled = (v, t) => { const i = covering(evs[v], t); return i === null ? true : (evs[v][i].kind === 'r' || !!evs[v][i].p) };
    const isPed = (v, t) => { const w = p.voices[v].pedal; return !!w && w[0] <= t && t < w[1] };
    // the lowest voice that counts as the bass (a pedal point doesn't)
    const bassAt = t => { for (let v = nv - 1; v >= 0; v--) if (sound(v, t) && !isPed(v, t)) return v; return null };
    const crossingErr = !!cfg.satb || (cfg.inv !== null && cfg.inv !== undefined);
    const free = !!cfg.free && !cfg.block;
    // harmonic counterpoint: the chord in force at t (index into cfg.chords)
    const CH = cfg.chords || [], harmonic = CH.length > 0;
    const chordIx = t => { for (let k = CH.length - 1; k >= 0; k--) if (CH[k].t <= t) return k; return null };
    const inChord = (t, n) => { const k = chordIx(t); return k === null ? true : CH[k].chord.pcs.includes(pc(n)) };
    const arpeggio = (ta, a, tb, b) => harmonic && chordIx(ta) === chordIx(tb) && inChord(ta, a) && inChord(tb, b);

    // --- per voice: vocabulary and melody
    const ltSpans = []; // modal levels: where each voice holds the raised cadential leading tone [start, end, v, i]
    for (let v = 0; v < nv; v++) {
      const ev = evs[v];
      const att = ev.map((e, i) => i).filter(i => ev[i].kind === 'a');
      const pen = att.length >= 2 ? att[att.length - 2] : null;
      const ante = att.length >= 3 ? att[att.length - 3] : null;
      const last = att.length ? att[att.length - 1] : null;
      for (let w = 0; w < att.length; w++) {
        const i = att[w], n = ev[i].p;
        const r6 = n && !cfg.tonal && i === ante && C.raised6Ok(cfg.fin, n, pen === null ? null : ev[pen].p);
        const kk = keyAt(cfg, ev[i].start);
        // free style: a chromatic passing tone, or a chromatic leading tone resolving by half step
        let freeOk = false;
        if (free && n) {
          const prv = w > 0 ? ev[att[w - 1]].p : null;
          if (w + 1 >= att.length) freeOk = false;
          else if (!ev[att[w + 1]].p) freeOk = true; // not written yet
          else {
            const nx = ev[att[w + 1]].p, mn = mel(n, nx), sig = keyAcc(kk, letter(n));
            const passing = !!prv && (() => { const mp = mel(prv, n); return Math.abs(mp.dm) === 1 && Math.abs(mn.dm) === 1 && mp.dm === mn.dm })();
            freeOk = passing || (n.a > sig && mn.dm === 1 && mn.dd === 1) || (n.a < sig && mn.dm === -1 && mn.dd === -1);
          }
        }
        if (n && !r6 && !freeOk && !pitchOk(kk, n, i === pen, i === last)) {
          const what = cfg.tonal ? 'key (only the raised 6th and 7th of minor are allowed)' : 'mode (only the cadential leading tone, the Aeolian 6th just before it, and a final major third are raised)';
          push('chromatic', true, v, i, `${name(n)} is outside the ${what}`);
        }
      }
      // modal (Fux): the raised leading tone is ficta, raised only because it leads up into the final, so it must
      // step up to the final (Izzy, 2026-12-19: a G♯ leaping to C♯ in A Aeolian got through, even in a model answer)
      if (!cfg.tonal && !free && !harmonic && pen !== null && ev[pen].p) {
        const n = ev[pen].p, kk = keyAt(cfg, ev[pen].start);
        if (n.a === 1 && letter(n) === fictaLetter(kk.fin)) {
          const nx = last !== null ? ev[last].p : null;
          if (nx && nx.d !== n.d + 1) push('lt-res', true, v, pen, 'the raised leading tone must rise to the final');
          let end = ev[pen].start + ev[pen].dur; for (let k = pen + 1; k < ev.length && ev[k].kind === 't'; k++) end += ev[k].dur;
          ltSpans.push([ev[pen].start, end, v, pen]);
        }
      }
      if (cfg.tonal) {
        for (let w = 0; w < att.length; w++) {
          const n = ev[att[w]].p; if (!n) continue;
          const kk = keyAt(cfg, ev[att[w]].start);
          if (!kk.minor) continue;
          if (n.a !== keyAcc(kk, letter(n)) + 1) continue;
          const nx = w + 1 < att.length ? ev[att[w + 1]].p : null;
          const deg = degree(kk, n);
          if (deg === 5) {
            if (nx && !(nx.d === n.d + 1 && nx.a === keyAcc(kk, letter(nx)) + 1)) push('minor6', true, v, att[w], 'a raised 6th belongs in a line rising to the raised 7th (melodic minor)');
          } else if (deg === 6 && !cfg.block) {
            if (nx && nx.d !== n.d + 1) push('minor7', false, v, att[w], 'the raised 7th wants to rise to the tonic');
          }
        }
      }
      let run = [];
      for (let w = 0; w + 1 < att.length; w++) {
        const a = att[w], b = att[w + 1], pa = ev[a].p, pb = ev[b].p;
        if (!pa || !pb) { run = []; continue }
        let rest = false; for (let k = a + 1; k < b; k++) if (ev[k].kind === 'r') rest = true;
        if (rest) { run = []; continue }
        const m = mel(pa, pb);
        const fl = free ? freeLeap(m) : 0;
        if (arpeggio(ev[a].start, pa, ev[b].start, pb) && !m.repeat) {
          if (Math.abs(m.dd) > 7) push('melodic', true, v, b, `leap wider than an octave ${name(pa)} → ${name(pb)}`);
          run = []; continue;
        }
        if (m.repeat) { if (!cfg.block && !free) push('repeat', false, v, b, 'repeated note') }
        else if (!m.allowed) {
          if (fl === 1) { }
          else if (fl === 2) push('leap7', false, v, b, 'a leap of a minor seventh (Bach uses it inside a chord outline)');
          else if (cfg.tonal && Math.abs(m.dd) === 5 && (Math.abs(m.dm) === 8 || Math.abs(m.dm) === 9)) push('leap6', false, v, b, 'a leap of a sixth (fine, but use it sparingly)');
          else push('melodic', true, v, b, `forbidden melodic interval ${name(pa)} → ${name(pb)}`);
        }
        if (Math.abs(m.dd) >= 4 && w + 2 < att.length) {
          const c = att[w + 2], q = ev[c].p;
          if (q) { const n2 = mel(pb, q); if (!(n2.step && n2.dir === -m.dir)) push('recover', false, v, c, 'large leap not recovered by a step back') }
        }
        if (m.leap) {
          if (run.length) {
            const [pe, pdir] = run[run.length - 1];
            if (pdir === m.dir) {
              if (run.length >= 2 && run[run.length - 2][1] === m.dir) { if (!(free && tertian([ev[run[run.length - 2][0]].p, ev[pe].p, pa, pb]))) push('leaps', true, v, b, 'three leaps in the same direction') }
              else { const tot = harm(ev[pe].p, pb); if ((!tot.consonant || tot.dm > 12) && !(free && tertian([ev[pe].p, pa, pb]))) push('outline', true, v, b, 'two leaps outline a dissonance') }
            } else run = [];
          }
          run.push([a, m.dir]);
        } else run = [];
      }
    }

    // --- rhythmic independence (countersubject): not the subject's rhythm, bar for bar
    if (cfg.indep) {
      const [u, sv] = cfg.indep;
      if (u < nv && sv < nv) {
        const at = (v, b) => evs[v].filter(e => e.kind === 'a' && Math.floor(e.start / BAR) === b).map(e => e.start);
        for (let b = 0; b < Math.floor((endT + BAR - 1) / BAR); b++) {
          const a = at(u, b), x = at(sv, b);
          if (a.length >= 3 && a.length === x.length && a.every((t, k) => t === x[k])) {
            const i = evs[u].findIndex(e => e.kind === 'a' && Math.floor(e.start / BAR) === b);
            push('lockstep', false, u, i, 'your rhythm moves in lockstep with the subject here: move while it holds, hold while it moves');
          }
        }
      }
    }

    // --- crossing, spacing, ranges
    const RNG = [[60, 79], [55, 74], [48, 67], [40, 62]];
    for (const t of times) {
      for (let v = 0; v + 1 < nv; v++) {
        const x = sound(v, t), y = sound(v + 1, t);
        if (!x || !y) continue;
        const [i, a] = x, [j, b] = y;
        const onsetV = evs[v][i].start === t;
        const cv = onsetV ? v : v + 1, ci = onsetV ? i : j;
        if (midi(a) < midi(b)) push('cross', crossingErr, cv, ci, `${p.voices[v].name} crosses below ${p.voices[v + 1].name}`);
        const gap = midi(a) - midi(b);
        if (cfg.satb) {
          if (v < 2 && gap > 12) push('spacing', true, cv, ci, 'more than an octave between neighbouring upper voices');
          if (v === 2 && gap > 19) push('spacing', false, cv, ci, 'tenor and bass more than a twelfth apart');
        } else if (v + 2 < nv && gap > 19) push('spacing', false, cv, ci, 'upper voices more than a twelfth apart');
      }
      if (cfg.satb) {
        for (let v = 0; v < Math.min(nv, 4); v++) {
          const x = sound(v, t);
          if (x && evs[v][x[0]].start === t && (midi(x[1]) < RNG[v][0] || midi(x[1]) > RNG[v][1])) push('range', false, v, x[0], `${name(x[1])} is outside the usual ${p.voices[v].name.toLowerCase()} range`);
        }
      }
    }

    // --- dissonance treatment (counterpoint)
    // is event i of voice v dissonant against what sounds with it?
    const dissOf = (v, i) => {
      const ev = evs[v], pn = ev[i].p, t = ev[i].start;
      if (!pn || isPed(v, t)) return false;
      const bass = bassAt(t); if (bass === null) return false;
      for (let w = 0; w < nv; w++) {
        if (w === v || isPed(w, t)) continue;
        const j = covering(evs[w], t); if (j === null) continue;
        const ew = evs[w][j];
        if (ew.kind === 'r' || !ew.p) continue;
        if (ev[i].kind === 'a' && ew.kind === 't' && ew.start === t) continue;
        const h = harm(pn, ew.p);
        if ((v === bass || w === bass) ? !h.consonant : (h.k === 1 || h.k === 6 || (!h.consonant && h.k !== 3 && h.k !== 4))) return true;
      }
      return false;
    };
    if (harmonic) {
      // every voice above the bass: chord tones are free; anything else must be a recognised
      // non-chord tone (Kirnberger's incidental dissonance); chord sevenths resolve down
      const step = m => m.step || (m.dd === 0 && Math.abs(m.dm) === 1);
      for (let v = 0; v < nv - 1; v++) {
        const ev = evs[v];
        for (let i = 0; i < ev.length; i++) {
          if (ev[i].kind === 'r') continue;
          const pn = ev[i].p; if (!pn) continue;
          const t = ev[i].start, k = chordIx(t); if (k === null) continue;
          const c = CH[k].chord;
          let nxt = null; for (let j = i + 1; j < ev.length; j++) if (ev[j].kind === 'a' || ev[j].kind === 'r') { nxt = j; break }
          const nxtN = nxt === null || ev[nxt].kind === 'r' ? null : ev[nxt].p;
          if (c.pcs.includes(pc(pn))) {
            if (c.pcs.length === 4 && pc(pn) === c.pcs[3] && ev[i].kind === 'a' && nxt !== null && nxtN) {
              const m = mel(pn, nxtN);
              if (chordIx(ev[nxt].start) !== k && !(m.dm < 0 && step(m)) && !m.repeat) push('7th-res', true, v, nxt, "the chord's seventh resolves down by step");
            }
            continue;
          }
          const prv = i > 0 && ev[i - 1].kind !== 'r' ? ev[i - 1].p : null;
          // undefined = unknown yet, null = a rest or the end, [j, n] = a note
          const follow = nxt === null || ev[nxt].kind === 'r' ? null : (ev[nxt].p ? [nxt, ev[nxt].p] : undefined);
          if (ev[i].kind === 't') {
            let ha = null; for (let j = i - 1; j >= 0; j--) if (ev[j].kind === 'a') { ha = j; break }
            const heldOk = ha !== null && inChord(ev[ha].start, pn);
            if (follow === undefined) continue;
            if (!(follow && heldOk && step(mel(pn, follow[1])) && mel(pn, follow[1]).dm < 0)) push('susp', true, v, i, `${name(pn)} is held into a chord it doesn't belong to: a suspension is held from a chord tone and resolves down by step`);
            continue;
          }
          if (!prv) { push('nct', true, v, i, `${name(pn)} isn't in the chord: begin (or re-enter) on a chord tone`); continue }
          if (follow === undefined) continue;
          if (follow === null) { push('nct', true, v, i, `${name(pn)} isn't in the chord and never resolves`); continue }
          const [j, pz] = follow;
          const mp = mel(prv, pn), mn = mel(pn, pz), strong = t % 4 === 0;
          const passing = step(mp) && step(mn) && mp.dir === mn.dir;
          const neighbor = step(mp) && step(mn) && mp.dir === -mn.dir;
          const appog = step(mn) && inChord(ev[j].start, pz);
          const escape = !strong && step(mp) && Math.abs(mn.dd) >= 2 && Math.abs(mn.dd) <= 3 && mp.dir === -mn.dir && inChord(ev[j].start, pz);
          const anticip = !strong && mn.repeat && chordIx(ev[j].start) !== k && inChord(ev[j].start, pz);
          if (!(passing || neighbor || appog || escape || anticip)) push('nct', true, v, i, `${name(pn)} isn't in the chord (${c.pcs.map(pcName).join('–')}) and isn't a passing tone, neighbor, appoggiatura, escape tone, suspension or anticipation`);
        }
      }
    }
    // diminution: the frame note sounds on its downbeat (or right after an appoggiatura there)
    if ((cfg.frame || []).length && (cfg.frame_v || 0) < nv) {
      const v = cfg.frame_v || 0, ev = evs[v];
      for (const f of cfg.frame) {
        const i = covering(ev, f.t); if (i === null) continue;
        if (ev[i].kind === 'r') { push('frame', true, v, i, `the frame's ${name(f.n)} belongs on this downbeat`); continue }
        const pn = ev[i].p; if (!pn) continue;
        if (pc(pn) === pc(f.n)) continue;
        let nj = null; for (let j = i + 1; j < ev.length; j++) if (ev[j].kind === 'a' && ev[j].start < f.t + 4) { nj = j; break }
        if (nj !== null && !ev[nj].p) continue; // not written yet
        const q = nj === null ? null : ev[nj].p;
        const m = q ? mel(pn, q) : null;
        if (!(q && pc(q) === pc(f.n) && (m.step || (m.dd === 0 && Math.abs(m.dm) === 1)))) push('frame', true, v, i, `the frame's ${name(f.n)} belongs on this downbeat (or right after an appoggiatura)`);
      }
    }
    if (!cfg.block && !harmonic) {
      for (let v = 0; v < nv; v++) {
        const ev = evs[v], sp = p.voices[v].species || 0;
        for (let i = 0; i < ev.length; i++) {
          if (ev[i].kind === 'r') continue;
          const pn = ev[i].p; if (!pn) continue;
          const t = ev[i].start;
          if (sp > 0 && ev[i].kind === 'a' && ev[i].dur === 1 && ![2, 3, 6, 7].includes(t % BAR)) push('eighths', true, v, i, 'eighth notes belong on the 2nd or 4th quarter');
          const bass = bassAt(t);
          if (bass === null) continue;
          if (!dissOf(v, i)) continue;
          let prv = null; for (let k = i - 1; k >= 0; k--) if (ev[k].kind !== 'r') { prv = k; break }
          let nxt = null; for (let k = i + 1; k < ev.length; k++) if (ev[k].kind !== 'r') { nxt = k; break }
          if (ev[i].kind === 't') {
            if (sp > 0 && prv !== null && dissOf(v, prv)) push('susp', true, v, i, 'suspension not prepared by a consonance');
            if (v !== bass) {
              const bn = sound(bass, t)[1], num = mod(pn.d - bn.d, 7);
              if (!(num === 6 || num === 3 || num === 1)) push('susp', true, v, i, 'suspensions above the bass: 7–6, 4–3 or 9–8');
            }
            if (nxt !== null && ev[nxt].p) { const m = mel(pn, ev[nxt].p); if (!(m.step && m.dm < 0)) push('susp', true, v, i, 'a suspension must resolve down by step') }
            continue;
          }
          if (free) {
            // Bach's free style: accented dissonance on the downbeat when short and resolved by step;
            // on weaker beats passing, neighbor, cambiata, escape, anticipation, appoggiatura
            const stp = m => m.step || (m.dd === 0 && Math.abs(m.dm) === 1);
            let gb = prv === null; if (!gb) for (let k = prv + 1; k < i; k++) if (ev[k].kind === 'r') gb = true;
            const pa = gb ? null : ev[prv].p;
            let ga = nxt === null; if (!ga) for (let k = i + 1; k < nxt; k++) if (ev[k].kind === 'r') ga = true;
            if (ga) { push('diss', true, v, i, 'a dissonance must resolve (here a rest or the end follows it)'); continue }
            const pz = ev[nxt].p; if (!pz) continue;
            const mn = mel(pn, pz), resolves = stp(mn) && !dissOf(v, nxt);
            if (t % BAR === 0) {
              if (!(ev[i].dur <= 2 && resolves)) push('diss', true, v, i, 'dissonance on the downbeat: a suspension, or a quarter-or-shorter appoggiatura or accented passing tone resolving by step to a consonance');
              continue;
            }
            if (pa) {
              const mp = mel(pa, pn);
              if (stp(mp) && stp(mn)) continue;
              if (ev[i].dur === 2 && t % BAR === 2 && mp.step && mp.dm < 0 && mn.dd === -2) continue;
              if (stp(mp) && Math.abs(mn.dd) >= 2 && Math.abs(mn.dd) <= 3 && mp.dir === -mn.dir && !dissOf(v, nxt)) continue;
            }
            if (ev[i].dur <= 2 && (mn.repeat || resolves)) continue;
            push('diss', true, v, i, 'dissonance must be a passing tone, neighbor, cambiata, escape tone, anticipation or appoggiatura');
            continue;
          }
          if (t % BAR === 0) { push('diss', true, v, i, 'dissonance on the downbeat'); continue }
          // a bar where the chain of ties is broken follows second species (Fux; Izzy 2026-12-14 for 3-4 voices)
          const broken = sp === 4 && t >= BAR && ev.some(e => e.start === Math.floor(t / BAR) * BAR && e.kind === 'a');
          if (sp === 4 && !broken) { push('upbeat-diss', true, v, i, 'in fourth species the attacks must be consonant'); continue }
          if (prv === null || nxt === null) { push('diss', true, v, i, 'a dissonance must be approached and left by step'); continue }
          let gap = false;
          for (let k = prv + 1; k < i; k++) if (ev[k].kind === 'r') gap = true;
          for (let k = i + 1; k < nxt; k++) if (ev[k].kind === 'r') gap = true;
          if (gap) { push('diss', true, v, i, 'a dissonance must be approached and left by step'); continue }
          const pa = ev[prv].p, pz = ev[nxt].p;
          if (!pa || !pz) continue;
          const mp = mel(pa, pn), mn = mel(pn, pz);
          if (mp.step && mn.step && mp.dir === mn.dir) continue;
          if (mp.step && mn.step && mp.dir === -mn.dir && ev[i].dur <= 2) { push('neighbor', false, v, i, 'neighbor-note dissonance (passing tones are smoother)'); continue }
          if (ev[i].dur === 2 && t % BAR === 2 && mp.step && mp.dm < 0 && mn.dd === -2) continue;
          push('diss', true, v, i, 'dissonance must be a passing tone');
        }
      }
    }

    // fourth species: each break in the chain of ties is a style note (as in two voices)
    for (let v = 0; v < nv; v++) {
      if ((p.voices[v].species || 0) !== 4) continue;
      const ev = evs[v], nb = p.voices[v].rhythm.length;
      for (let b = 1; b < nb - 1; b++) {
        const i = ev.findIndex(e => e.start === b * BAR);
        if (i >= 0 && ev[i].kind === 'a') push('lig', false, v, i, 'the chain of ties breaks here (second species for a bar): Fux allows it only when no tie works');
      }
    }

    // modal cadence: only one voice carries the raised leading tone (a doubled leading tone is a fault)
    for (let a = 0; a < ltSpans.length; a++) for (let b = a + 1; b < ltSpans.length; b++) {
      const A = ltSpans[a], B = ltSpans[b];
      if (A[0] < B[1] && B[0] < A[1]) { const L = A[0] >= B[0] ? A : B; push('double-lt', true, L[2], L[3], 'the leading tone is doubled') }
    }

    // --- parallels and hidden perfects
    for (let a = 0; a < nv; a++) for (let b = a + 1; b < nv; b++) {
      let prev = null;
      for (const t of times) {
        const x = sound(a, t), y = sound(b, t);
        if (!x || !y) { prev = null; continue }
        if (isPed(a, t) || isPed(b, t)) { prev = null; continue }
        const [ia, na] = x, [ib, nb] = y;
        if (prev) {
          const [pa, pb] = prev, movedA = !same(pa, na), movedB = !same(pb, nb);
          if (movedA && movedB) {
            const hx = harm(pa, pb), hy = harm(na, nb);
            const [v, at] = evs[a][ia].start === t ? [a, ia] : [b, ib];
            if (hx.perfect && hy.perfect && hx.fifth === hy.fifth) push('par', true, v, at, `consecutive ${hy.fifth ? 'fifths' : 'octaves'} (${p.voices[a].name} and ${p.voices[b].name})`);
            else if (a === 0 && b === nv - 1 && hy.perfect && mel(pa, na).dir === mel(pb, nb).dir) {
              const err = cfg.tonal ? (!!cfg.block && mel(pa, na).leap) : !!cfg.strict;
              push('hidden', err, v, at, 'outer voices move in similar motion into a perfect interval');
            }
          }
        }
        prev = [na, nb];
      }
    }

    // --- Fux: perfects on successive downbeats around a moving line (style note)
    for (let a = 0; a < nv; a++) for (let b = a + 1; b < nv; b++) {
      const sa = p.voices[a].species || 0, sb = p.voices[b].species || 0, mv = x => x === 2 || x === 3 || x === 5;
      const mover = mv(sa) ? a : mv(sb) ? b : null;
      if (mover === null) continue;
      const down = (v, bar) => { const i = evs[v].findIndex(e => e.start === bar * BAR && e.kind === 'a' && e.p); return i < 0 ? null : i };
      const bars = Math.floor(endT / BAR);
      for (let bar = 1; bar < bars; bar++) {
        const xa = down(a, bar - 1), xb = down(b, bar - 1), ya = down(a, bar), yb = down(b, bar);
        if (xa === null || xb === null || ya === null || yb === null) continue;
        const pa = evs[a][xa].p, pb = evs[b][xb].p, na = evs[a][ya].p, nb = evs[b][yb].p;
        const hx = harm(pa, pb), hy = harm(na, nb);
        if (hx.perfect && hy.perfect && hx.fifth === hy.fifth && !same(pa, na) && !same(pb, nb)) {
          // Fux: with more voices the rules relax ("as the number of voices increases, the rules are to be less
          // rigorously observed"); in three parts a short-skip pair is "occasionally acceptable". So only the
          // second-species case (no leap of a 4th+ in the moving line, no run of quarters) costs a style note.
          const sp = p.voices[mover].species, e = evs[mover], x = mover === a ? xa : xb, y = mover === a ? ya : yb;
          let wide = false, atk = 0;
          for (let j = x; j < y; j++) {
            if (e[j].kind === 'a') atk++;
            if (e[j].kind === 'a' && e[j + 1] && e[j + 1].p && e[j].p && Math.abs(mel(e[j].p, e[j + 1].p).dd) >= 3) wide = true;
          }
          const fine = sp === 3 || wide || (sp === 5 && atk >= 3);
          if (!fine) push('par-db', false, mover, y, `${hy.fifth ? 'fifths' : 'octaves'} on successive downbeats (${p.voices[a].name} and ${p.voices[b].name})`);
        }
      }
    }

    // --- empty sonorities
    if (!cfg.block && nv >= 3) {
      for (const t of times) {
        if (t % BAR !== 0 || t === 0 || t + BAR >= endT) continue;
        let all = true; for (let v = 0; v < nv; v++) if (!sound(v, t)) all = false;
        if (!all) continue;
        // a suspension stands for its resolution (Fux judges the sonority by what the dissonance resolves to; Izzy,
        // 2026-12-13): a tied-over note making a 2nd/7th with some voice, or dissonant with the bass, is replaced by
        // the next note of its voice
        const bass = bassAt(t), at = []; for (let v = 0; v < nv; v++) at.push(sound(v, t));
        const heard = at.map(([i, n], v) => {
          if (evs[v][i].kind !== 't') return n;
          let susp = false;
          for (let w = 0; w < nv; w++) if (w !== v) {
            const h = harm(n, at[w][1]);
            if (h.k === 1 || h.k === 6 || ((v === bass || w === bass) && !h.consonant)) susp = true;
          }
          const nx = evs[v][i + 1];
          return susp && nx && nx.kind === 'a' && nx.p ? nx.p : n;
        });
        const bn = heard[bass];
        let imp = false; for (let v = 0; v < nv; v++) if (v !== bass && harm(heard[v], bn).imperfect) imp = true;
        if (!imp) {
          let pick = null;
          for (let v = 0; v < nv; v++) { const i = sound(v, t)[0]; if (evs[v][i].start === t) { pick = [v, i]; break } }
          if (!pick) pick = [0, sound(0, t)[0]];
          push('empty', false, pick[0], pick[1], 'no third or sixth in this sonority');
        }
      }
    }

    // --- chorale
    if (cfg.block) {
      const lt = mod(tonicPc(hk) + 11, 12), bv = nv - 1;
      const bat = evs[bv].map((e, i) => i).filter(i => evs[bv][i].kind === 'a');
      const chords = [];
      const figs = cfg.figures || [];
      for (const t of times) {
        let all = true; for (let v = 0; v < nv; v++) if (!sound(v, t)) all = false;
        if (!all) { chords.push([t, null]); continue }
        const ns = []; for (let v = 0; v < nv; v++) ns.push(sound(v, t)[1]);
        const pcs = ns.map(pc);
        const bi = sound(bv, t)[0];
        const kk = bat.indexOf(bi);
        const fig = kk >= 0 && figs[kk] ? figs[kk] : null;
        let chord;
        if (fig) {
          if (pcs.some(q => !fig.pcs.includes(q))) push('figure', true, bv, bi, `a note outside the figured chord (${fig.fig === '' ? '5/3' : fig.fig})`);
          else if (fig.pcs.length === 4 && !pcs.includes(fig.pcs[3])) push('figure', true, bv, bi, 'the figured seventh is missing');
          chord = fig;
        } else {
          chord = identify(hk, pcs);
          if (!chord) push('chord', true, bv, bi, "these notes don't spell a chord of the key");
        }
        if (chord) {
          if (!pcs.includes(chord.pcs[1])) push('incomplete', true, bv, bi, 'the chord has no third');
          if ((chord.degree === 4 || chord.degree === 6) && pcs.filter(q => q === lt).length > 1) push('double-lt', true, bv, bi, 'doubled leading tone');
          if (chord.pcs.length === 4 && pcs.filter(q => q === chord.pcs[3]).length > 1) push('double-7', true, bv, bi, 'doubled chordal seventh');
          if (chord.pcs.length === 3 && pc(ns[bv]) === chord.pcs[2] && chord.degree !== 0) push('six-four', false, bv, bi, 'a six-four chord other than the cadential one');
        }
        chords.push([t, chord]);
      }
      for (let w = 0; w + 1 < chords.length; w++) {
        const [t0, c0] = chords[w], [t1, c1] = chords[w + 1];
        if (!c0 || !c1) continue;
        for (let v = 0; v < nv; v++) {
          const x = sound(v, t0), y = sound(v, t1);
          if (!x || !y) continue;
          const a = x[1], [ib, b] = y, m = mel(a, b);
          if (pc(a) === lt && (c0.degree === 4 || c0.degree === 6) && c1.degree === 0 && m.dm !== 1) push('lt-res', v === 0 || v === nv - 1, v, ib, 'the leading tone should rise to the tonic');
          if (c0.pcs.length === 4 && pc(a) === c0.pcs[3] && !(m.dm === -1 || m.dm === -2) && !(m.repeat && c1.pcs.includes(pc(a)))) push('7th-res', true, v, ib, 'the chordal seventh must resolve down by step');
        }
      }
      if (cfg.start && chords.length && chords[0][1] && chords[0][1].degree !== 0) push('start', true, bv, sound(bv, chords[0][0])[0], 'begin on the tonic chord');
      if (cfg.end && chords.length >= 2) {
        const n = chords.length, [tl, lastC] = chords[n - 1], penC = chords[n - 2][1];
        if (lastC && penC) {
          const [bi, bn] = sound(bv, tl);
          if (lastC.degree !== 0 || pc(bn) !== tonicPc(hk) || penC.degree !== 4) push('cadence', true, bv, bi, 'end with an authentic cadence: V (or V7) to I, both in root position');
          const [si, sn] = sound(0, tl);
          if (pc(sn) !== tonicPc(hk)) push('pac', false, 0, si, 'the soprano usually ends on the tonic');
        }
      }
    }

    // --- counterpoint: opening and close
    if (!cfg.block && cfg.start) {
      const scheduled = (v, t) => { const i = covering(evs[v], t); return i !== null && evs[v][i].kind !== 'r' };
      const t = times.find(t => { let c = 0; for (let v = 0; v < nv; v++) if (scheduled(v, t)) c++; return c >= 2 });
      if (t !== undefined) {
        let ok = true; for (let v = 0; v < nv; v++) if (!settled(v, t)) ok = false;
        if (ok) {
          const bass = bassAt(t), bn = sound(bass, t)[1];
          for (let v = 0; v < nv; v++) {
            if (v === bass) continue;
            const x = sound(v, t); if (!x) continue;
            const h = harm(x[1], bn);
            if (!(h.perfect || (nv >= 3 && h.imperfect && h.k === 2))) push('start', true, v, x[0], nv >= 3 ? 'begin with octaves and fifths (a third is fine too)' : 'begin on a perfect consonance');
          }
        }
      }
    }
    if (!cfg.block && cfg.start && !cfg.tonal && nv >= 3) {
      const ev = evs[nv - 1], i = ev.findIndex(e => e.kind === 'a');
      if (i >= 0 && ev[i].p && pc(ev[i].p) !== tonicPc(hk)) push('start', true, nv - 1, i, 'the lowest voice begins on the final');
    }
    // ending and cadence: judged as soon as the final sonority (and the notes into it) are written
    const sched = (v, t) => { const i = covering(evs[v], t); return i !== null && evs[v][i].kind !== 'r' };
    let tl = 0;
    for (const t of times) { let c = 0; for (let v = 0; v < nv; v++) if (sched(v, t)) c++; if (c >= 2) tl = t }
    let finalKnown = true, nsound = 0;
    for (let v = 0; v < nv; v++) { if (!settled(v, tl)) finalKnown = false; if (sound(v, tl)) nsound++ }
    if (!cfg.block && cfg.end && finalKnown && nsound >= 2) {
      const fin = tonicPc(hk), bass = bassAt(tl), [bi, bn] = sound(bass, tl);
      if (pc(bn) !== fin) push('end', true, bass, bi, 'the lowest voice must end on the final');
      for (let v = 0; v < nv; v++) {
        const x = sound(v, tl); if (!x) continue;
        const rel = mod(pc(x[1]) - fin, 12);
        if (!(rel === 0 || rel === 7 || (rel === 4 && nv >= 3))) push('end', true, v, x[0], nv >= 3 ? 'close on the final, its fifth, or a major third' : 'close on the final or its fifth');
      }
      let up = false, down = false, known = true;
      for (let v = 0; v < nv; v++) {
        const ev = evs[v], li = covering(ev, tl);
        if (li === null || ev[li].kind === 'r') continue;
        let pi = null; for (let k = li - 1; k >= 0; k--) if (ev[k].kind === 'a') { pi = k; break }
        if (pi === null) continue;
        const a = ev[pi].p, b = ev[li].p; if (!a || !b) { known = false; continue }
        const m = mel(a, b);
        if (pc(b) === fin && m.step) {
          if (m.dm > 0) {
            up = true;
            const unraised = cfg.tonal ? (!!cfg.minor && degree(hk, a) === 6 && a.a === keyAcc(hk, letter(a))) : (letter(a) === fictaLetter(cfg.fin) && a.a === 0);
            if (unraised) push('leading', true, v, pi, 'raise the leading tone at the cadence');
          } else down = true;
        }
      }
      if (known && !(up && down)) push('cadence', true, bass, bi, 'cadence: one voice steps up to the final while another steps down to it');
    }

    // --- arrivals (fugue episodes and links): the tonic chord of the new key, from its dominant
    for (const ar of (cfg.arrive || [])) {
      const t = ar.t, k = { tonal: cfg.tonal, fin: ar.fin, tacc: ar.tacc, minor: ar.minor };
      const ton = tonicPc(k), triad = [ton, (ton + (k.minor ? 3 : 4)) % 12, (ton + 7) % 12];
      const here = []; for (let v = 0; v < nv; v++) if (sound(v, t)) here.push(v);
      let allSet = true; for (let v = 0; v < nv; v++) if (!settled(v, t)) allSet = false;
      if (!here.length || !allSet) continue;
      const nm = keyLabel(k);
      const b0 = bassAt(t), [bv, bi] = b0 !== null ? [b0, sound(b0, t)[0]] : [here[0], sound(here[0], t)[0]];
      const pcs = here.map(v => pc(sound(v, t)[1]));
      if (pcs.some(q => !triad.includes(q)) || !pcs.includes(ton)) { push('arrive', true, bv, bi, `arrive on the tonic chord of ${nm} here`); continue }
      let known = true, ok = false;
      for (const v of here) {
        const ev = evs[v], i = covering(ev, t);
        if (i === null || ev[i].start !== t || ev[i].kind !== 'a') continue;
        const j = covering(ev, t - 1);
        if (j === null || ev[j].kind === 'r') continue;
        const a = ev[j].p, bn = ev[i].p;
        if (!a || !bn) { known = false; continue }
        if (pc(bn) === ton && pc(a) === (ton + 11) % 12 && bn.d === a.d + 1) ok = true;
        if (v === bassAt(t) && pc(bn) === ton && pc(a) === (ton + 7) % 12) ok = true;
      }
      if (known && !ok) push('arrive', true, bv, bi, `reach ${nm} from its dominant: the leading tone rising to the tonic, or the bass falling 5 to 1`);
    }

    // --- tonal answer
    if (cfg.answer) {
      const ans = cfg.answer, ev = evs[ans.v];
      const att = ev.map((e, i) => i).filter(i => ev[i].kind === 'a');
      let off = null;
      for (let k = 0; k < ans.notes.length; k++) {
        const ei = att[ans.from + k]; if (ei === undefined) break;
        const u = ev[ei].p; if (!u) continue;
        const want = ans.notes[k];
        if (off === null) off = Math.round((u.d - want.d) / 7) * 7;
        if (u.d !== want.d + off || u.a !== want.a) push('answer', true, ans.v, ei, ans.tonal[k] ? "tonal answer: in the head, the subject's 5̂ is answered by 1̂ (and 1̂ by 5̂)" : "real answer here: the subject's note, a fifth higher");
      }
    }

    // --- invertible
    if (cfg.inv !== null && cfg.inv !== undefined) {
      const q = { cfg: { ...cfg, inv: null, answer: null, start: false, end: false, arrive: [] }, voices: [p.voices[1], p.voices[0]] };
      const moved = notes[0].map(n => n ? transpose(hk, n, cfg.inv) : null);
      for (const is of check(q, [notes[1], moved], full)) {
        if (!INV_RULES.includes(is.rule)) continue;
        const v = 1 - is.v;
        push('inv-' + is.rule, is.err || is.rule === 'cross', v, is.at, 'inverted: ' + is.msg);
      }
    }
    out.sort((x, y) => x.v - y.v || x.at - y.at || (y.err - x.err) || (x.rule < y.rule ? -1 : x.rule > y.rule ? 1 : 0));
    return out;
  }

  // ---------------------------------------------------------------- stretto (levels.rs)
  function place(durs, notes, offset, bars) {
    const total = bars * BAR, r = Array.from({ length: bars }, () => []), given = [];
    const put = (t, d, k) => {
      while (d > 0) {
        const b = Math.floor(t / BAR), room = BAR - t % BAR, x = Math.min(d, room);
        r[b].push([x, k]); t += x; d -= x;
        if (k === 'a') k = 't';
      }
    };
    let t = 0;
    if (offset > 0) { put(0, offset, 'r'); t = offset }
    durs.forEach((d, i) => { put(t, d, 'a'); given.push(notes[i]); t += d });
    if (t < total) put(t, total - t, 'r');
    return [r, given];
  }
  function strettoPuzzle(cfg, durs, notes, delay, dd, offset = 0) {
    const len = durs.reduce((a, b) => a + b, 0);
    const bars = Math.floor((offset + delay + len + BAR - 1) / BAR);
    const hk = home(cfg);
    const moved = notes.map(n => transpose(hk, n, dd));
    const [lr, lg] = place(durs, notes, offset, bars), [fr, fg] = place(durs, moved, offset + delay, bars);
    const mk = (nm, r, g) => ({ name: nm, rhythm: r, given: g, copies: [], lo: 0, hi: 70 });
    const lead = mk('Subject', lr, lg), foll = mk('Stretto entry', fr, fg);
    return { cfg: { ...cfg, start: false, end: false }, voices: dd > 0 ? [foll, lead] : [lead, foll] };
  }
  const errors = v => v.filter(i => i.err).length;
  return { home, keyAt, keyAcc, keyLabel, tonicPc, degree, transpose, shift, attacks, assemble, editable, check, errors, place, strettoPuzzle, pc };
})();
if (typeof module !== 'undefined') module.exports = POLY;
