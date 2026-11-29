// Counterpoint ladder UI. Inlined into index.html by scripts/build_app.py
// (runs inside the app's main block: $, store, esc, toast, md, info, confirmBox, getJSON exist).
//   CPV  two-voice species editor (levels 1-8, incl. invertible)
//   PLV  multi-voice editor (levels 9-24) and read-only staff for the stretto hunt
//   HUNT stretto hunt controller
//   LAD  the ladder: level chips, daily puzzle + "next" bank puzzles, progress

// ---------------------------------------------------------------- audio
const AU = {
  ctx: null,
  get() { if (!this.ctx) { try { this.ctx = new (window.AudioContext || window.webkitAudioContext)() } catch (e) { } } if (this.ctx && this.ctx.state === 'suspended') this.ctx.resume(); return this.ctx },
  tone(m, t, dur, type = 'triangle', vol = 0.16) {
    const c = this.get(); if (!c) return;
    const o = c.createOscillator(), g = c.createGain(), f = 440 * Math.pow(2, (m - 69) / 12);
    o.type = type; o.frequency.value = f; o.connect(g); g.connect(c.destination);
    const t0 = c.currentTime + t;
    g.gain.setValueAtTime(0, t0); g.gain.linearRampToValueAtTime(vol, t0 + 0.012);
    g.gain.setTargetAtTime(vol * 0.55, t0 + 0.05, 0.25); g.gain.setTargetAtTime(0, t0 + Math.max(0.05, dur - 0.06), 0.03);
    o.start(t0); o.stop(t0 + dur + 0.3);
    return o;
  },
};
const starsFor = warns => warns === 0 ? 3 : warns <= 2 ? 2 : 1;
const STAFF_CSS = `<style>.sl{stroke:var(--ink2);stroke-width:1}.led{stroke:var(--ink2);stroke-width:1}.bl{stroke:var(--ink2);stroke-width:1}
  .fill{fill:var(--ink)}.open{fill:none;stroke:var(--ink);stroke-width:1.6}.stem{stroke:var(--ink);stroke-width:1.3;fill:none}.acc{fill:var(--ink)}
  .cf.fill,.gv.fill{fill:var(--ink2)}.cf.open,.gv.open{stroke:var(--ink2)}.stem.cf,.stem.gv{stroke:var(--ink2)}.acc.cf,.acc.gv{fill:var(--ink2)}
  .cp.fill,.us.fill{fill:var(--blue)}.cp.open,.us.open{stroke:var(--blue)}.stem.cp,.stem.us{stroke:var(--blue)}.acc.cp,.acc.us{fill:var(--blue)}
  .cy.fill{fill:var(--purple)}.cy.open{stroke:var(--purple)}.stem.cy{stroke:var(--purple)}.acc.cy{fill:var(--purple)}
  .selband{fill:var(--cur);opacity:.35}.caret{fill:var(--cur);opacity:.85}.tie{fill:none;stroke-width:1.4}.tie.us,.tie.cp{stroke:var(--blue)}.tie.gv{stroke:var(--ink2)}.tie.cy{stroke:var(--purple)}
  .mk-e{fill:var(--red)}.mk-w{fill:var(--orange)}.ph{fill:var(--orange);opacity:.18}.rest{fill:var(--ink2)}  .fig{fill:var(--ink);font-family:Inter,sans-serif;font-weight:600}
  .vlab{fill:var(--mute);font-family:Inter,sans-serif;font-weight:600}</style>`;

// ---------------------------------------------------------------- two-voice species (levels 1-8)
const CPV = (() => {
  const C = CPT;
  let c = null, s = null, save = null, solvedCb = null, sel = 0, live = false, showModel = false, flip = false, issues = [], verdict = null, playing = [], playTimer = null;
  const defaultR5 = c => c.cf.map((_, b) => b === 0 ? [[4, 'r'], [4, 'a']] : b === c.cf.length - 1 ? [[8, 'a']] : [[4, 'a'], [4, 'a']]);
  const emptyBars = r => r.map(bar => bar.filter(x => x[1] === 'a').map(() => null));
  const shiftOf = () => c.above ? -c.inv : c.inv;

  function load(ch, state, saveFn, onSolved) {
    stop(); c = ch; s = state; save = saveFn; solvedCb = onSolved;
    if (!s.rhythm) s.rhythm = c.rhythm || defaultR5(c);
    if (!s.bars) s.bars = emptyBars(s.rhythm);
    sel = 0; showModel = false; flip = false; verdict = null;
    tools(); refresh(); $('cp-wrap').scrollLeft = 0;
  }
  function tools() {
    const el = $('cp-tools');
    el.innerHTML = c.inv ? `<button class="vchip" id="cp-flip" aria-pressed="${flip}">⇅ Inverted</button>` : '';
    const b = $('cp-flip'); if (b) b.onclick = () => { flip = !flip; verdict = null; tools(); refresh() };
  }
  const ch = () => flip ? { ...c, above: !c.above, inv: null, lo: c.lo + shiftOf(), hi: c.hi + shiftOf() } : c;
  const rhythm = () => showModel ? c.model.rhythm : s.rhythm;
  const flat = () => {
    const f = showModel ? c.model.pitches : s.bars.flat();
    return flip ? f.map(p => p ? { d: p.d + shiftOf(), a: 0 } : null) : f;
  };
  const readonly = () => showModel || flip;
  function slots() {
    const out = []; let t = 0;
    rhythm().forEach((bar, b) => { let k = 0; for (const [dur, kind] of bar) { if (kind === 'a') { out.push({ b, k, start: t, dur }); k++ } t += dur } });
    return out;
  }
  function evaluate(full) {
    if (flip) {
      // the inverted view shows what the inversion check found on the real line
      const f = showModel ? c.model.pitches : s.bars.flat();
      issues = C.check(c, rhythm(), f, full).filter(i => i.rule.startsWith('inv-'));
    } else issues = C.check(ch(), rhythm(), flat(), full);
  }
  function refresh() {
    if (live || verdict || showModel || flip) evaluate(!!verdict || showModel); else issues = [];
    rhythmRow(); draw(); issueList(); LAD.buttons({ live, model: showModel });
  }

  // --- fifth-species rhythm row
  function validTemplates(b) {
    const r = s.rhythm, n = r.length;
    if (b === n - 1) return [];
    const prevHalf = b > 0 && r[b - 1].length && r[b - 1][r[b - 1].length - 1][0] === 4 && r[b - 1][r[b - 1].length - 1][1] !== 'r';
    return C.TEMPLATES.filter(([nm, bar]) => bar[0][1] === 'r' ? b === 0 : bar[0][1] === 't' ? b > 0 && prevHalf : true);
  }
  function rhythmRow() {
    const el = $('cp-rhythm');
    if (c.species !== 5 || readonly()) { el.innerHTML = ''; el.style.display = 'none'; return }
    el.style.display = 'flex';
    const g = geo(), r = s.rhythm;
    el.innerHTML = `<span style="width:${g.left}px;flex:none"></span>` + r.map((bar, b) => {
      const nm = (C.TEMPLATES.find(t => JSON.stringify(t[1]) === JSON.stringify(bar)) || ['whole'])[0];
      return `<button class="rcell" data-b="${b}" style="width:${g.barW}px" ${b === r.length - 1 ? 'disabled' : ''}>${esc(nm.replace(/h/g, '𝅗𝅥').replace(/q/g, '♩').replace(/e e/g, '♫').replace(/t/g, '⁀').replace(/r/g, '𝄽'))}</button>`;
    }).join('');
    el.scrollLeft = $('cp-wrap').scrollLeft;
  }
  function cycleTemplate(b) {
    const opts = validTemplates(b); if (!opts.length) return;
    const cur = JSON.stringify(s.rhythm[b]);
    let i = opts.findIndex(t => JSON.stringify(t[1]) === cur);
    const next = opts[(i + 1) % opts.length][1], old = s.bars[b];
    s.rhythm[b] = JSON.parse(JSON.stringify(next));
    const n = next.filter(x => x[1] === 'a').length;
    s.bars[b] = Array.from({ length: n }, (_, k) => old[k] || null);
    const nb = s.rhythm[b + 1];
    if (nb && nb[0][1] === 't') {
      const last = next[next.length - 1];
      if (!(last[0] === 4 && last[1] !== 'r')) { s.rhythm[b + 1] = [[4, 'a'], [4, 'a']]; s.bars[b + 1] = [null, s.bars[b + 1][s.bars[b + 1].length - 1] || null] }
    }
    verdict = null; save(); refresh();
  }

  // --- staff
  function geo() {
    const sp = c.species, wrap = $('cp-wrap');
    const H = Math.max(170, wrap.clientHeight || 240);
    const ls = Math.max(7, Math.min(11, H / 19));
    const ppe = { 1: 5.5, 2: 8, 3: 11, 4: 8, 5: 13 }[sp] * ls / 9;
    const barW = Math.round(8 * ppe + ls * 2.2), left = Math.round(ls * 4.2);
    const y0 = ls * 4.2, y1 = y0 + ls * 9.2;
    return { H, ls, ppe, barW, left, y0, y1, W: left + barW * c.cf.length + ls * 2 };
  }
  const yOf = (g, staff, d) => staff === 0 ? g.y0 + 4 * g.ls - (d - 30) * g.ls / 2 : g.y1 + 4 * g.ls - (d - 18) * g.ls / 2;
  const dOf = (g, staff, y) => staff === 0 ? Math.round((g.y0 + 4 * g.ls - y) / (g.ls / 2)) + 30 : Math.round((g.y1 + 4 * g.ls - y) / (g.ls / 2)) + 18;
  function note(g, staff, x, n, dur, cls) {
    const y = yOf(g, staff, n.d), ls = g.ls;
    let h = '';
    const top = staff === 0 ? g.y0 : g.y1, bot = top + 4 * ls;
    for (let ly = bot + ls; ly <= y + 0.1; ly += ls) h += `<line x1="${x - ls}" x2="${x + ls}" y1="${ly}" y2="${ly}" class="led"/>`;
    for (let ly = top - ls; ly >= y - 0.1; ly -= ls) h += `<line x1="${x - ls}" x2="${x + ls}" y1="${ly}" y2="${ly}" class="led"/>`;
    h += `<ellipse cx="${x}" cy="${y}" rx="${ls * 0.62}" ry="${ls * 0.44}" transform="rotate(-20 ${x} ${y})" class="${cls} ${dur <= 2 ? 'fill' : 'open'}"/>`;
    if (dur < 8) {
      const up = y > top + 2 * ls, sx = up ? x + ls * 0.58 : x - ls * 0.58, sy2 = up ? y - 3.4 * ls : y + 3.4 * ls;
      h += `<line x1="${sx}" x2="${sx}" y1="${y}" y2="${sy2}" class="stem ${cls}"/>`;
      if (dur === 1) h += `<path d="M${sx} ${sy2} q ${ls * 0.9} ${up ? ls * 0.9 : -ls * 0.9} ${ls * 0.5} ${up ? ls * 2 : -ls * 2}" class="stem ${cls}"/>`;
    }
    if (n.a === 1) h += `<text x="${x - ls * 1.5}" y="${y + ls * 0.4}" class="acc ${cls}" font-size="${ls * 1.5}">♯</text>`;
    if (n.a === -1) h += `<text x="${x - ls * 1.4}" y="${y + ls * 0.4}" class="acc ${cls}" font-size="${ls * 1.5}">♭</text>`;
    return h;
  }
  function draw() {
    const g = geo(), k = ch(), svg = $('cp-staff');
    const cpStaff = k.above ? 0 : 1, cfStaff = 1 - cpStaff;
    svg.setAttribute('width', g.W); svg.setAttribute('viewBox', `0 0 ${g.W} ${g.H}`);
    let h = STAFF_CSS;
    for (const [top, glyph, dy] of [[g.y0, '𝄞', 3.1], [g.y1, '𝄢', 1.05]]) {
      for (let i = 0; i < 5; i++) h += `<line x1="0" x2="${g.W}" y1="${top + i * g.ls}" y2="${top + i * g.ls}" class="sl"/>`;
      h += `<text x="${g.ls * 0.5}" y="${top + dy * g.ls}" class="clef" font-size="${g.ls * (glyph === '𝄞' ? 4.4 : 3.6)}" fill="var(--ink)">${glyph}</text>`;
    }
    const sl = slots(), ev = C.build(rhythm(), flat());
    if (!readonly() && sl[sel]) {
      const s0 = sl[sel], x = g.left + s0.b * g.barW + g.ls + (s0.start % 8) * g.ppe;
      h += `<rect x="${x - g.ls * 1.1}" y="${g.y0 - g.ls * 3}" width="${Math.max(g.ls * 2.2, s0.dur * g.ppe)}" height="${g.y1 + g.ls * 7 - g.y0}" rx="4" class="selband"/>`;
    }
    h += `<g id="cp-ph"></g>`;
    for (let b = 0; b <= c.cf.length; b++) {
      const x = g.left + b * g.barW - g.ls * 0.2;
      h += `<line x1="${x}" x2="${x}" y1="${g.y0}" y2="${g.y1 + 4 * g.ls}" class="bl" ${b === c.cf.length ? 'stroke-width="3"' : ''}/>`;
    }
    c.cf.forEach((n, b) => { h += note(g, cfStaff, g.left + b * g.barW + g.ls, n, 8, 'cf') });
    const xs = [];
    ev.forEach((e, i) => {
      const b = Math.floor(e.start / 8), x = g.left + b * g.barW + g.ls + (e.start % 8) * g.ppe;
      xs[i] = x;
      if (e.kind === 'r') {
        const ry = (cpStaff === 0 ? g.y0 : g.y1) + 2 * g.ls;
        h += `<rect x="${x - g.ls * 0.6}" y="${ry - g.ls * 0.45}" width="${g.ls * 1.2}" height="${g.ls * 0.45}" class="rest"/>`;
        return;
      }
      if (!e.p) return;
      if (e.kind === 't') {
        const px = xs[i - 1], y = yOf(g, cpStaff, e.p.d) + (cpStaff === 0 ? g.ls * 0.9 : -g.ls * 0.9);
        h += `<path d="M${px + g.ls * 0.5} ${y} Q ${(px + x) / 2} ${y + (cpStaff === 0 ? g.ls * 1.1 : -g.ls * 1.1)} ${x - g.ls * 0.5} ${y}" class="tie cp"/>`;
      }
      h += note(g, cpStaff, x, e.p, e.dur, 'cp');
    });
    const markY = g.y1 + 4 * g.ls + g.ls * 2.2;
    for (const is of issues) if (xs[is.at] !== undefined) h += `<circle cx="${xs[is.at]}" cy="${is.err ? markY : markY + g.ls * 1.2}" r="${g.ls * 0.45}" class="${is.err ? 'mk-e' : 'mk-w'}"/>`;
    svg.innerHTML = h;
  }
  function issueList() {
    const el = $('cp-issues'), ev = C.build(rhythm(), flat());
    let head = '';
    if (showModel) head = `<div class="verdict">Model answer (one of many). Tap Model again to go back to yours.</div>`;
    else if (flip) head = `<div class="verdict">Your line moved ${({ 7: 'an octave', 9: 'a tenth', 11: 'a twelfth' })[c.inv]} to the other side of the cantus (read only). The last two bars are free.</div>`;
    else if (verdict) head = `<div class="verdict ${verdict.ok ? 'ok' : ''}">${esc(verdict.text)}${verdict.ok ? ' <button class="btn mini" data-next>Next ›</button>' : ''}</div>`;
    else if (!live) head = `<div class="cp-info">Tap the staff to place notes, then press Check. Hints show mistakes as you go.</div>`;
    el.innerHTML = head + issues.map(i => `<div class="iss ${i.err ? 'e' : 'w'}" data-at="${i.at}"><i></i><b>bar ${Math.floor(ev[i.at].start / 8) + 1}</b><span>${esc(i.msg)}</span></div>`).join('');
  }

  // --- editing
  function curNote() { const sl = slots()[sel]; return sl ? s.bars[sl.b][sl.k] : null }
  function setNote(n) {
    if (readonly()) return;
    const sl = slots()[sel]; if (!sl) return;
    if (n) n = { d: Math.max(c.lo, Math.min(c.hi, n.d)), a: n.a };
    s.bars[sl.b][sl.k] = n; verdict = null; save();
    if (n) AU.tone(C.midi(n), 0, 0.5);
    refresh();
  }
  function defaultNote() {
    const sl = slots()[sel];
    const prevFilled = s.bars.flat().slice(0, sel).filter(Boolean).pop();
    if (prevFilled) return { d: prevFilled.d, a: 0 };
    return { d: c.cf[sl.b].d + (c.above ? 4 : -7), a: 0 };
  }
  function step(dd) { const n = curNote() || defaultNote(); setNote({ d: n.d + (curNote() ? dd : 0), a: 0 }) }
  function move(k) { const n = slots().length; sel = Math.max(0, Math.min(n - 1, sel + k)); scrollToSel(); refresh() }
  function scrollToSel() {
    const g = geo(), sl = slots()[sel]; if (!sl) return;
    const x = g.left + sl.b * g.barW, w = $('cp-wrap');
    if (x < w.scrollLeft + g.left || x > w.scrollLeft + w.clientWidth - g.barW) w.scrollLeft = x - w.clientWidth / 3;
  }
  function check() {
    if (readonly()) return;
    const fl = flat();
    s.checks = (s.checks || 0) + 1;
    issues = C.check(c, rhythm(), fl, true);
    const errs = issues.filter(i => i.err).length, warns = issues.length - errs, missing = fl.filter(x => !x).length;
    if (missing) verdict = { ok: false, text: `${missing} note${missing > 1 ? 's' : ''} still empty · ${errs} error${errs === 1 ? '' : 's'} so far` };
    else if (errs) verdict = { ok: false, text: `${errs} error${errs === 1 ? '' : 's'} to fix${warns ? `, ${warns} style note${warns === 1 ? '' : 's'}` : ''}` };
    else {
      const stars = starsFor(warns), first = !s.solved;
      s.solved = true; s.stars = Math.max(s.stars || 0, stars);
      verdict = { ok: true, text: `Correct! ${'★'.repeat(stars)}${warns ? ` · ${warns} style note${warns === 1 ? '' : 's'} (fix them for more stars)` : ' Flawless.'}` };
      if (first) play();
      solvedCb(s.stars, first);
    }
    save(); draw(); issueList();
  }
  function stop() { playing.forEach(o => { try { o.stop() } catch (e) { } }); playing = []; clearInterval(playTimer); const ph = $('cp-ph'); if (ph) ph.innerHTML = ''; $('cp-play').textContent = '▶ Play' }
  function play() {
    if (playing.length) { stop(); return }
    const ev = C.build(rhythm(), flat()), e8 = 0.21;
    ch().cf.forEach((n, b) => playing.push(AU.tone(C.midi(n), b * 8 * e8, 8 * e8 * 0.98, 'sine', 0.12)));
    ev.forEach((e, i) => {
      if (e.kind !== 'a' || !e.p) return;
      let dur = e.dur; const nx = ev[i + 1]; if (nx && nx.kind === 't') dur += nx.dur;
      playing.push(AU.tone(C.midi(e.p), e.start * e8, dur * e8 * 0.95, 'triangle', 0.15));
    });
    playing = playing.filter(Boolean);
    $('cp-play').textContent = '■ Stop';
    const g = geo(), t0 = performance.now(), total = c.cf.length * 8 * e8 * 1000;
    playTimer = setInterval(() => {
      const t = (performance.now() - t0) / 1000 / e8, b = Math.floor(t / 8);
      if (t * e8 * 1000 > total + 300) { stop(); return }
      const x = g.left + b * g.barW + g.ls + (t % 8) * g.ppe;
      const ph = $('cp-ph'); if (ph) ph.innerHTML = `<rect x="${x - 2}" y="${g.y0 - g.ls * 3}" width="4" height="${g.y1 + g.ls * 7 - g.y0}" class="ph"/>`;
    }, 40);
  }

  // --- engine interface for LAD
  function cmd(k) {
    if (k === 'up') step(1); else if (k === 'down') step(-1); else if (k === 'prev') move(-1); else if (k === 'next') move(1);
    else if (k === 'sharp') { const n = curNote(); if (n) setNote({ d: n.d, a: n.a === 1 ? 0 : 1 }) }
    else if (k === 'del') setNote(null);
    else if (k === 'play') play();
    else if (k === 'live') { live = !live; refresh() }
    else if (k === 'check') check();
    else if (k === 'model') {
      if (!showModel && !s.solved) confirmBox('Show the model answer?', 'You can still solve it yourself afterwards.').then(y => { if (y) { showModel = true; refresh() } });
      else { showModel = !showModel; refresh() }
    }
  }
  function tap(ev) {
    if (readonly()) return;
    const svg = $('cp-staff'), r = svg.getBoundingClientRect(), g = geo();
    const x = (ev.clientX - r.left) * (g.W / r.width), y = (ev.clientY - r.top) * (g.H / r.height);
    let best = 0, bd = 1e9;
    slots().forEach((sl, i) => { const sx = g.left + sl.b * g.barW + g.ls + (sl.start % 8) * g.ppe; const d = Math.abs(sx - x); if (d < bd) { bd = d; best = i } });
    sel = best;
    const cpStaff = c.above ? 0 : 1, top = cpStaff === 0 ? g.y0 : g.y1;
    if (y > top - g.ls * 4 && y < top + g.ls * 8) {
      const cur = curNote(), d = dOf(g, cpStaff, y);
      setNote({ d, a: cur && cur.d === d ? cur.a : 0 });
    } else refresh();
  }
  function issueClick(at) {
    if (readonly()) return;
    const evs = C.build(rhythm(), flat());
    let a = at; while (a > 0 && evs[a].kind !== 'a') a--;
    sel = evs.slice(0, a).filter(e => e.kind === 'a').length; scrollToSel(); refresh();
  }
  function key(ev) {
    const k = ev.key;
    if (k === 'ArrowUp') { ev.preventDefault(); step(1) } else if (k === 'ArrowDown') { ev.preventDefault(); step(-1) }
    else if (k === 'ArrowLeft') { ev.preventDefault(); move(-1) } else if (k === 'ArrowRight' || k === 'Tab') { ev.preventDefault(); move(1) }
    else if (k === 'Backspace' || k === 'Delete') { ev.preventDefault(); setNote(null) }
    else if (k === ' ') { ev.preventDefault(); play() } else if (k === 'Enter') { ev.preventDefault(); check() }
    else if (k === '#' || k === '3') { const n = curNote(); if (n) setNote({ d: n.d, a: n.a === 1 ? 0 : 1 }) }
    else if (/^[a-gA-G]$/.test(k)) {
      ev.preventDefault();
      const L = 'CDEFGAB'.indexOf(k.toUpperCase()), ref = curNote() || defaultNote();
      let best = null; for (let d = ref.d - 4; d <= ref.d + 4; d++) if (C.mod(d, 7) === L) best = d;
      setNote({ d: best, a: 0 }); move(1);
    }
  }
  function rhythmClick(b) { if (!readonly()) cycleTemplate(b) }
  function redraw() { if (c) { rhythmRow(); draw() } }
  return { load, cmd, tap, key, issueClick, rhythmClick, redraw, stop };
})();

// ---------------------------------------------------------------- multi-voice editor (levels 9-24)
const PLV = (() => {
  const P = POLY, C = CPT;
  const BOT = { treble: 30, bass: 18 };
  const SIG = { 1: { treble: [38, 35, 39, 36, 33, 37, 34], bass: [24, 21, 25, 22, 19, 23, 20] }, '-1': { treble: [34, 37, 33, 36, 32, 35, 31], bass: [20, 23, 19, 22, 18, 21, 17] } };
  let D = null, p = null, s = null, save = null, solvedCb = null, ro = false, av = 0, sel = 0, live = false, showModel = false, issues = [], verdict = null, playing = [], playTimer = null, ed = [], hk = null, staves = [];
  const hasFigs = () => (p.cfg.figures || []).some(Boolean);

  function load(pz, state, saveFn, onSolved, opts = {}) {
    stop(); D = pz; p = pz.puzzle; s = state; save = saveFn; solvedCb = onSolved; ro = !!opts.readonly;
    hk = P.home(p.cfg); staves = pz.staves; ed = P.editable(p);
    if (!s.user) s.user = p.voices.map(v => Array(P.attacks(v.rhythm)).fill(null));
    av = ed.findIndex(r => r.some(Boolean)); if (av < 0) av = 0;
    sel = 0; showModel = false; verdict = null; issues = opts.issues || [];
    tools(); refresh(); $('cp-wrap').scrollLeft = 0;
  }
  const editVoices = () => ed.map((r, v) => r.some(Boolean) ? v : -1).filter(v => v >= 0);
  function tools() {
    const el = $('cp-tools'), vs = editVoices();
    el.innerHTML = ro || vs.length < 2 ? '' : vs.map(v => `<button class="vchip" data-v="${v}" aria-pressed="${v === av}">${esc(p.voices[v].name.split(' ')[0])}</button>`).join('');
    el.querySelectorAll('[data-v]').forEach(b => b.onclick = () => { setVoice(+b.dataset.v) });
  }
  function setVoice(v) {
    if (v === av) return;
    const t = (slots()[sel] || {}).start || 0;
    av = v; const sl = slots(); let best = 0;
    sl.forEach((x, i) => { if (Math.abs(x.start - t) < Math.abs(sl[best].start - t)) best = i });
    sel = best; tools(); refresh();
  }
  const user = () => showModel ? D.model : s.user;
  const notes = () => P.assemble(p, user());
  const readonly = () => ro || showModel;
  function events() { const n = notes(); return p.voices.map((v, i) => C.build(v.rhythm, n[i])) }
  function slots(v = av) {
    const out = []; let t = 0, k = 0;
    p.voices[v].rhythm.forEach((bar, b) => { for (const [dur, kind] of bar) { if (kind === 'a') { if (ed[v][k]) out.push({ v, k, b, start: t, dur }); k++ } t += dur } });
    return out;
  }
  function evaluate(full) { if (!ro) issues = P.check(p, notes(), full) }
  function refresh() {
    if (!ro) { if (live || verdict || showModel) evaluate(!!verdict || showModel); else issues = [] }
    $('cp-rhythm').style.display = 'none';
    draw(); issueList(); if (!ro) LAD.buttons({ live, model: showModel });
  }

  // --- geometry and drawing
  function geo() {
    const wrap = $('cp-wrap'), H = Math.max(170, wrap.clientHeight || 240), ns = staves.length;
    const ls = Math.max(5.5, Math.min(11, H / (ns * 8.4 + 1.6 + (hasFigs() ? 2.6 : 0))));
    const minDur = Math.min(...p.voices.flatMap(v => v.rhythm.flat().filter(x => x[1] !== 'r').map(x => x[0])));
    const f = minDur >= 8 ? 0.62 : minDur >= 4 ? 0.95 : minDur >= 2 ? 1.3 : 1.6;
    const ppe = ls * f, sig = signature(), sigW = Math.abs(sig) * ls * 0.95;
    const left = Math.round(ls * 4.2 + sigW + (sig ? ls * 0.6 : 0)), barW = Math.round(8 * ppe + ls * 2.2);
    const tops = staves.map((_, i) => ls * 4 + i * ls * 8.4);
    const bars = p.voices[0].rhythm.length;
    return { H, ls, ppe, barW, left, tops, bars, sig, W: left + barW * bars + ls * 2 };
  }
  function signature() { if (!hk.tonal) return 0; let n = 0; for (let l = 0; l < 7; l++) n += P.keyAcc(hk, l); return n }
  const staffOf = v => staves.findIndex(st => st.voices.includes(v));
  const yOf = (g, si, d) => g.tops[si] + 4 * g.ls - (d - BOT[staves[si].clef]) * g.ls / 2;
  const dOf = (g, si, y) => Math.round((g.tops[si] + 4 * g.ls - y) / (g.ls / 2)) + BOT[staves[si].clef];
  const xOf = (g, start) => g.left + Math.floor(start / 8) * g.barW + g.ls + (start % 8) * g.ppe;
  function accSym(n) { const k = P.keyAcc(hk, C.mod(n.d, 7)); return n.a === k ? '' : n.a === 1 ? '♯' : n.a === -1 ? '♭' : '♮' }
  function noteSvg(g, si, x, n, dur, cls, up) {
    const y = yOf(g, si, n.d), ls = g.ls, top = g.tops[si], bot = top + 4 * ls;
    let h = '';
    for (let ly = bot + ls; ly <= y + 0.1; ly += ls) h += `<line x1="${x - ls}" x2="${x + ls}" y1="${ly}" y2="${ly}" class="led"/>`;
    for (let ly = top - ls; ly >= y - 0.1; ly -= ls) h += `<line x1="${x - ls}" x2="${x + ls}" y1="${ly}" y2="${ly}" class="led"/>`;
    h += `<ellipse cx="${x}" cy="${y}" rx="${ls * 0.62}" ry="${ls * 0.44}" transform="rotate(-20 ${x} ${y})" class="${cls} ${dur <= 2 ? 'fill' : 'open'}"/>`;
    if (up === null) up = y > top + 2 * ls;
    if (dur < 8) {
      const sx = up ? x + ls * 0.58 : x - ls * 0.58, sy2 = up ? y - 3.3 * ls : y + 3.3 * ls;
      h += `<line x1="${sx}" x2="${sx}" y1="${y}" y2="${sy2}" class="stem ${cls}"/>`;
      if (dur === 1) h += `<path d="M${sx} ${sy2} q ${ls * 0.9} ${up ? ls * 0.9 : -ls * 0.9} ${ls * 0.5} ${up ? ls * 2 : -ls * 2}" class="stem ${cls}"/>`;
    }
    const a = accSym(n);
    if (a) h += `<text x="${x - ls * 1.55}" y="${y + ls * 0.4}" class="acc ${cls}" font-size="${ls * 1.45}">${a}</text>`;
    return h;
  }
  function restSvg(g, si, x, dur, up) {
    const ls = g.ls, top = g.tops[si], off = up === null ? 0 : up ? -ls : ls;
    let h = '', t = 0;
    for (const piece of [8, 4, 2, 1]) while (dur - t >= piece) {
      const xx = x + t * g.ppe;
      if (piece === 8) h += `<rect x="${xx - ls * 0.6}" y="${top + ls + off}" width="${ls * 1.2}" height="${ls * 0.5}" class="rest"/>`;
      else if (piece === 4) h += `<rect x="${xx - ls * 0.6}" y="${top + 1.5 * ls + off}" width="${ls * 1.2}" height="${ls * 0.5}" class="rest"/>`;
      else h += `<text x="${xx - ls * 0.45}" y="${top + 2.9 * ls + off}" class="rest clef" font-size="${ls * 3}">${piece === 2 ? '𝄽' : '𝄾'}</text>`;
      t += piece;
    }
    return h;
  }
  function role(v, k) {
    if (ed[v][k]) return 'us';
    if ((p.voices[v].copies || []).some(c => k >= c.to && k < c.to + c.count)) return 'cy';
    return 'gv';
  }
  function draw() {
    const g = geo(), svg = $('cp-staff'), evs = events();
    svg.setAttribute('width', g.W); svg.setAttribute('viewBox', `0 0 ${g.W} ${g.H}`);
    let h = STAFF_CSS;
    const yTop = g.tops[0] - g.ls * 3, yBot = g.tops[g.tops.length - 1] + g.ls * 7;
    // selection
    const sl = slots();
    if (!readonly() && sl[sel]) {
      const s0 = sl[sel], x = xOf(g, s0.start), si = staffOf(av);
      h += `<rect x="${x - g.ls * 1.1}" y="${yTop}" width="${Math.max(g.ls * 2.2, s0.dur * g.ppe)}" height="${yBot - yTop}" rx="4" class="selband"/>`;
      h += `<rect x="${x - g.ls * 1.1}" y="${g.tops[si] - g.ls * 2.2}" width="${g.ls * 2.2}" height="${g.ls * 0.5}" rx="2" class="caret"/>`;
    }
    h += `<g id="cp-ph"></g>`;
    staves.forEach((st, si) => {
      const top = g.tops[si];
      for (let i = 0; i < 5; i++) h += `<line x1="0" x2="${g.W}" y1="${top + i * g.ls}" y2="${top + i * g.ls}" class="sl"/>`;
      const tr = st.clef === 'treble';
      h += `<text x="${g.ls * 0.5}" y="${top + (tr ? 3.1 : 1.05) * g.ls}" class="clef" font-size="${g.ls * (tr ? 4.4 : 3.6)}" fill="var(--ink)">${tr ? '𝄞' : '𝄢'}</text>`;
      if (g.sig) {
        const pos = SIG[g.sig > 0 ? 1 : '-1'][st.clef];
        for (let i = 0; i < Math.abs(g.sig); i++) {
          const y = top + 4 * g.ls - (pos[i] - BOT[st.clef]) * g.ls / 2;
          h += `<text x="${g.ls * 3.6 + i * g.ls * 0.95}" y="${y + g.ls * 0.4}" class="acc" font-size="${g.ls * 1.45}">${g.sig > 0 ? '♯' : '♭'}</text>`;
        }
      }
      if (st.voices.length === 1) h += `<text x="${g.ls * 0.4}" y="${top - g.ls * 1.4}" class="vlab" font-size="${g.ls * 1.05}">${esc(p.voices[st.voices[0]].name.split(' ')[0])}</text>`;
    });
    for (let b = 0; b <= g.bars; b++) {
      const x = g.left + b * g.barW - g.ls * 0.2;
      h += `<line x1="${x}" x2="${x}" y1="${g.tops[0]}" y2="${g.tops[g.tops.length - 1] + 4 * g.ls}" class="bl" ${b === g.bars ? 'stroke-width="3"' : ''}/>`;
    }
    const xs = p.voices.map(() => []);
    p.voices.forEach((pv, v) => {
      const si = staffOf(v), st = staves[si], two = st.voices.length > 1, up = two ? st.voices[0] === v : null;
      let k = -1;
      evs[v].forEach((e, i) => {
        const x = xOf(g, e.start); xs[v][i] = x;
        if (e.kind === 'a') k++;
        if (e.kind === 'r') { h += restSvg(g, si, x, e.dur, up); return }
        if (!e.p) return;
        const cls = role(v, Math.max(0, k));
        if (e.kind === 't') {
          const px = xs[v][i - 1], dn = up === null ? yOf(g, si, e.p.d) < g.tops[si] + 2 * g.ls : !up;
          const y = yOf(g, si, e.p.d) + (dn ? -g.ls * 0.8 : g.ls * 0.8);
          h += `<path d="M${px + g.ls * 0.5} ${y} Q ${(px + x) / 2} ${y + (dn ? -g.ls : g.ls)} ${x - g.ls * 0.5} ${y}" class="tie ${cls}"/>`;
        }
        h += noteSvg(g, si, x, e.p, e.dur, cls, up);
      });
    });
    // figures under the bass
    if (hasFigs()) {
      const bv = p.voices.length - 1, si = staffOf(bv), y0 = g.tops[si] + 4 * g.ls + g.ls * 3.6;
      let k = 0;
      evs[bv].forEach((e, i) => {
        if (e.kind !== 'a') return;
        const f = p.cfg.figures[k++]; if (!f || !f.fig) return;
        f.fig.split('/').forEach((line, j) => { h += `<text x="${xs[bv][i] - g.ls * 0.5}" y="${y0 + j * g.ls * 1.15}" class="fig" font-size="${g.ls * 1.15}">${esc(line)}</text>` });
      });
    }
    // issue markers above each staff
    for (const is of issues) {
      const x = xs[is.v] && xs[is.v][is.at]; if (x === undefined) continue;
      const si = staffOf(is.v);
      h += `<circle cx="${x}" cy="${g.tops[si] - g.ls * (is.err ? 2.9 : 2.0)}" r="${g.ls * 0.42}" class="${is.err ? 'mk-e' : 'mk-w'}"/>`;
    }
    svg.innerHTML = h;
  }
  function issueList() {
    if (ro) return;
    const el = $('cp-issues'), evs = events();
    let head = '';
    if (showModel) head = `<div class="verdict">Model answer (one of many). Tap Model again to go back to yours.</div>`;
    else if (verdict) head = `<div class="verdict ${verdict.ok ? 'ok' : ''}">${esc(verdict.text)}${verdict.ok ? ' <button class="btn mini" data-next>Next ›</button>' : ''}</div>`;
    else if (!live) head = `<div class="cp-info">Blue notes are yours, purple ones copy another voice. Tap a staff to place notes, then Check.</div>`;
    el.innerHTML = head + issues.map(i => `<div class="iss ${i.err ? 'e' : 'w'}" data-at="${i.at}" data-v="${i.v}"><i></i><b>${esc(p.voices[i.v].name.split(' ')[0])} · bar ${Math.floor(evs[i.v][i.at].start / 8) + 1}</b><span>${esc(i.msg)}</span></div>`).join('');
  }

  // --- editing
  const curNote = () => { const sl = slots()[sel]; return sl ? s.user[av][sl.k] : null };
  function setNote(n) {
    if (readonly()) return;
    const sl = slots()[sel]; if (!sl) return;
    const pv = p.voices[av];
    if (n) n = { d: Math.max(pv.lo - 2, Math.min(pv.hi + 2, n.d)), a: n.a };
    s.user[av][sl.k] = n; verdict = null; save();
    if (n) AU.tone(C.midi(n), 0, 0.5);
    refresh();
  }
  const natural = (d, t) => P.keyAcc(P.keyAt(p.cfg, t), C.mod(d, 7));
  function defaultNote() {
    const sl = slots()[sel], row = notes()[av];
    for (let k = sl.k - 1; k >= 0; k--) if (row[k]) return { d: row[k].d, a: natural(row[k].d, sl.start) };
    const d = Math.round((p.voices[av].lo + p.voices[av].hi) / 2);
    return { d, a: natural(d, sl.start) };
  }
  function step(dd) {
    const n = curNote(), sl = slots()[sel]; if (!sl) return;
    const base = n || defaultNote(), d = base.d + (n ? dd : 0);
    setNote({ d, a: natural(d, sl.start) });
  }
  function sharp() {
    const n = curNote(), sl = slots()[sel]; if (!n || !sl) return;
    const k = natural(n.d, sl.start), cyc = [k, k + 1, k - 1].filter(a => Math.abs(a) <= 1);
    setNote({ d: n.d, a: cyc[(cyc.indexOf(n.a) + 1) % cyc.length] });
  }
  function move(k) { const n = slots().length; sel = Math.max(0, Math.min(n - 1, sel + k)); scrollToSel(); refresh() }
  function scrollToSel() {
    const g = geo(), sl = slots()[sel]; if (!sl) return;
    const x = xOf(g, sl.start), w = $('cp-wrap');
    if (x < w.scrollLeft + g.left || x > w.scrollLeft + w.clientWidth - g.barW) w.scrollLeft = x - w.clientWidth / 3;
  }
  function check() {
    if (readonly()) return;
    const n = notes();
    s.checks = (s.checks || 0) + 1;
    issues = P.check(p, n, true);
    let missing = 0; ed.forEach((r, v) => r.forEach((e, k) => { if (e && !n[v][k]) missing++ }));
    const errs = issues.filter(i => i.err).length, warns = issues.length - errs;
    if (missing) verdict = { ok: false, text: `${missing} note${missing > 1 ? 's' : ''} still empty · ${errs} error${errs === 1 ? '' : 's'} so far` };
    else if (errs) verdict = { ok: false, text: `${errs} error${errs === 1 ? '' : 's'} to fix${warns ? `, ${warns} style note${warns === 1 ? '' : 's'}` : ''}` };
    else {
      const stars = starsFor(warns), first = !s.solved;
      s.solved = true; s.stars = Math.max(s.stars || 0, stars);
      verdict = { ok: true, text: `Correct! ${'★'.repeat(stars)}${warns ? ` · ${warns} style note${warns === 1 ? '' : 's'} (fix them for more stars)` : ' Flawless.'}` };
      if (first) play();
      solvedCb(s.stars, first);
    }
    save(); draw(); issueList();
  }
  function stop() { playing.forEach(o => { try { o.stop() } catch (e) { } }); playing = []; clearInterval(playTimer); const ph = $('cp-ph'); if (ph) ph.innerHTML = ''; const b = $('cp-play'); if (b) b.textContent = '▶ Play' }
  function play() {
    if (playing.length) { stop(); return }
    const evs = events(), e8 = p.cfg.block ? 0.26 : 0.21;
    let end = 0;
    evs.forEach((ev, v) => ev.forEach((e, i) => {
      end = Math.max(end, e.start + e.dur);
      if (e.kind !== 'a' || !e.p) return;
      let dur = e.dur; for (let j = i + 1; j < ev.length && ev[j].kind === 't'; j++) dur += ev[j].dur;
      const r = role(v, ev.slice(0, i + 1).filter(x => x.kind === 'a').length - 1);
      playing.push(AU.tone(C.midi(e.p), e.start * e8, dur * e8 * 0.95, r === 'us' ? 'triangle' : 'sine', r === 'us' ? 0.13 : 0.1));
    }));
    playing = playing.filter(Boolean);
    $('cp-play').textContent = '■ Stop';
    const g = geo(), t0 = performance.now(), total = end * e8 * 1000;
    const yTop = g.tops[0] - g.ls * 3, yBot = g.tops[g.tops.length - 1] + g.ls * 7;
    playTimer = setInterval(() => {
      const t = (performance.now() - t0) / 1000 / e8;
      if (t * e8 * 1000 > total + 300) { stop(); return }
      const x = xOf(g, Math.floor(t)) + (t % 1) * g.ppe;
      const ph = $('cp-ph'); if (ph) ph.innerHTML = `<rect x="${x - 2}" y="${yTop}" width="4" height="${yBot - yTop}" class="ph"/>`;
    }, 40);
  }
  function cmd(k) {
    if (k === 'up') step(1); else if (k === 'down') step(-1); else if (k === 'prev') move(-1); else if (k === 'next') move(1);
    else if (k === 'sharp') sharp();
    else if (k === 'del') setNote(null);
    else if (k === 'play') play();
    else if (k === 'live') { live = !live; refresh() }
    else if (k === 'check') check();
    else if (k === 'model') {
      if (!showModel && !s.solved) confirmBox('Show the model answer?', 'You can still solve it yourself afterwards.').then(y => { if (y) { showModel = true; refresh() } });
      else { showModel = !showModel; refresh() }
    }
  }
  function tap(ev) {
    if (readonly()) return;
    const svg = $('cp-staff'), r = svg.getBoundingClientRect(), g = geo();
    const x = (ev.clientX - r.left) * (g.W / r.width), y = (ev.clientY - r.top) * (g.H / r.height);
    // which staff?
    let si = -1, bd = 1e9;
    g.tops.forEach((top, i) => { const d = Math.abs(y - (top + 2 * g.ls)); if (d < bd) { bd = d; si = i } });
    if (bd > g.ls * 6) return;
    const cands = staves[si].voices.filter(v => ed[v].some(Boolean));
    if (!cands.length) return;
    let v = cands.includes(av) ? av : cands[0];
    if (cands.length > 1 && !cands.includes(av)) {
      // nearest by pitch at this time
      const d = dOf(g, si, y), n = notes();
      let best = 1e9;
      for (const c of cands) { const row = n[c].filter(Boolean); const ref = row.length ? row[row.length - 1].d : (p.voices[c].lo + p.voices[c].hi) / 2; if (Math.abs(ref - d) < best) { best = Math.abs(ref - d); v = c } }
    }
    if (v !== av) { av = v; tools() }
    let bi = 0, bx = 1e9;
    slots().forEach((sl, i) => { const dx = Math.abs(xOf(g, sl.start) - x); if (dx < bx) { bx = dx; bi = i } });
    sel = bi;
    const d = dOf(g, si, y), cur = curNote(), sl = slots()[sel];
    setNote({ d, a: cur && cur.d === d ? cur.a : natural(d, sl.start) });
  }
  function issueClick(at, v) {
    if (readonly() || !ed[v] || !ed[v].some(Boolean)) return;
    const evs = events()[v];
    let a = at; while (a > 0 && evs[a].kind !== 'a') a--;
    const k = evs.slice(0, a).filter(e => e.kind === 'a').length;
    av = v; tools();
    const sl = slots(); const i = sl.findIndex(x => x.k >= k); sel = i < 0 ? sl.length - 1 : i;
    scrollToSel(); refresh();
  }
  function key(ev) {
    const k = ev.key;
    if (k === 'ArrowUp') { ev.preventDefault(); step(1) } else if (k === 'ArrowDown') { ev.preventDefault(); step(-1) }
    else if (k === 'ArrowLeft') { ev.preventDefault(); move(-1) } else if (k === 'ArrowRight' || k === 'Tab') { ev.preventDefault(); move(1) }
    else if (k === 'Backspace' || k === 'Delete') { ev.preventDefault(); setNote(null) }
    else if (k === ' ') { ev.preventDefault(); play() } else if (k === 'Enter') { ev.preventDefault(); check() }
    else if (k === '#' || k === '3') sharp();
    else if (/^[1-4]$/.test(k)) { const vs = editVoices(); if (vs[+k - 1] !== undefined) setVoice(vs[+k - 1]) }
    else if (/^[a-gA-G]$/.test(k)) {
      ev.preventDefault();
      const sl = slots()[sel]; if (!sl) return;
      const L = 'CDEFGAB'.indexOf(k.toUpperCase()), ref = curNote() || defaultNote();
      let best = null; for (let d = ref.d - 4; d <= ref.d + 4; d++) if (C.mod(d, 7) === L) best = d;
      setNote({ d: best, a: natural(best, sl.start) }); move(1);
    }
  }
  function redraw() { if (p) draw() }
  return { load, cmd, tap, key, issueClick, redraw, stop, play };
})();

// ---------------------------------------------------------------- stretto hunt
const HUNT = (() => {
  let D = null, s = null, save = null, solvedCb = null, cur = null, revealed = false;
  const DDN = { 7: '8ve above', 4: '5th above', 3: '4th above', '-3': '4th below', '-4': '5th below', '-7': '8ve below' };
  const keyOf = (a, b) => a + '-' + b;
  function load(pz, state, saveFn, onSolved) {
    D = pz; s = state; save = saveFn; solvedCb = onSolved; revealed = false;
    s.found = s.found || []; s.wrong = s.wrong || [];
    cur = s.cur || null;
    $('cp-tools').innerHTML = '';
    if (!cur) { showSubject(); $('cp-issues').innerHTML = `<div class="cp-info">That's the subject on its own. Tap a cell to hear it in stretto with itself; if it works, press “It works!”. Wrong guesses cost stars.</div>` } else show(cur);
    grid(); status();
  }
  function staves(p) { return p.voices.map((v, i) => ({ clef: v.given.filter(Boolean).reduce((a, n) => a + n.d, 0) / v.given.filter(Boolean).length >= 28 ? 'treble' : 'bass', voices: [i] })) }
  function showSubject() {
    const p = POLY.strettoPuzzle(D.cfg, D.durs, D.notes, 0, 0);
    const q = { cfg: p.cfg, voices: [p.voices[0]] };
    PLV.load({ puzzle: q, staves: staves(q), model: [[]] }, {}, () => { }, () => { }, { readonly: true });
  }
  function show(k) {
    const [a, b] = k.split('-').map(Number);
    const p = POLY.strettoPuzzle(D.cfg, D.durs, D.notes, D.delays[b], D.dds[a]);
    const judged = s.found.includes(k) || s.wrong.includes(k) || revealed;
    const iss = judged ? POLY.check(p, POLY.assemble(p, [[], []]), true) : [];
    PLV.load({ puzzle: p, staves: staves(p), model: [[], []] }, {}, () => { }, () => { }, { readonly: true, issues: iss });
    const el = $('cp-issues');
    const lab = `${DDN[D.dds[a]]}, after ${beats(D.delays[b])}`;
    if (!judged) el.innerHTML = `<div class="cp-info"><b>${lab}.</b> Listen and look: does the entry overlap the subject without parallels or badly treated dissonances? If so, tap “It works!”.</div>`;
    else {
      const ok = D.ok[a][b];
      el.innerHTML = `<div class="verdict ${ok ? 'ok' : ''}">${lab}: ${ok ? 'it works.' : 'it doesn’t work.'}</div>` + iss.filter(i => i.err).map(i => `<div class="iss e"><i></i><b>bar ${Math.floor(evOf(p, i).start / 8) + 1}</b><span>${esc(i.msg)}</span></div>`).join('');
    }
  }
  const evOf = (p, i) => CPT.build(p.voices[i.v].rhythm, POLY.assemble(p, [[], []])[i.v])[i.at];
  const beats = e => { const q = e / 2; return q === 1 ? '1 beat' : `${q} beats` };
  function grid() {
    const el = $('cp-hunt');
    el.hidden = false;
    let h = `<table class="hunt"><tr><th></th>${D.delays.map(d => `<th>${d / 2}</th>`).join('')}</tr>`;
    D.dds.forEach((dd, a) => {
      h += `<tr><th>${DDN[dd]}</th>` + D.delays.map((_, b) => {
        const k = keyOf(a, b), f = s.found.includes(k), w = s.wrong.includes(k), r = revealed && D.ok[a][b] && !f;
        return `<td><button class="hc${f ? ' f' : ''}${w ? ' w' : ''}${r ? ' r' : ''}${cur === k ? ' on' : ''}" data-k="${k}" aria-label="${DDN[dd]} after ${beats(D.delays[b])}">${f ? '✓' : w ? '✗' : r ? '•' : ''}</button></td>`;
      }).join('') + '</tr>';
    });
    el.innerHTML = h + `</table><div class="hunt-cap">columns: entry delay in beats</div>`;
    el.querySelectorAll('.hc').forEach(b => b.onclick = () => { cur = b.dataset.k; s.cur = cur; save(); PLV.stop(); show(cur); grid() });
  }
  function status() {
    $('cp-play').textContent = '▶ Play';
    LAD.buttons({ hunt: true, found: s.found.length, total: D.total });
  }
  function judge() {
    if (!cur || s.found.includes(cur) || s.wrong.includes(cur)) return;
    const [a, b] = cur.split('-').map(Number);
    if (D.ok[a][b]) { s.found.push(cur); AU.tone(84, 0, 0.15, 'sine', 0.1); AU.tone(88, 0.1, 0.25, 'sine', 0.1) }
    else s.wrong.push(cur);
    if (s.found.length === D.total && !s.solved) {
      const stars = s.wrong.length === 0 ? 3 : s.wrong.length <= 2 ? 2 : 1;
      s.solved = true; s.stars = stars; solvedCb(stars, true);
      toast(`All ${D.total} strettos found! ${'★'.repeat(stars)}`, 3000);
    }
    save(); show(cur); grid(); status();
  }
  function cmd(k) {
    if (k === 'play') PLV.play();
    else if (k === 'check') judge();
    else if (k === 'model') {
      if (revealed) { revealed = false; grid(); if (cur) show(cur); return }
      confirmBox('Reveal every working stretto?', 'They show as dots; you can still tap them to see why.').then(y => { if (y) { revealed = true; grid(); if (cur) show(cur) } });
    }
  }
  return { load, cmd };
})();

// ---------------------------------------------------------------- the ladder
const LAD = (() => {
  const L = (id, chip, title, blurb) => ({ id, chip, title, blurb });
  const GROUPS = [
    ['Two voices · Fux', [L('s1', '1', 'First species', 'Note against note.'), L('s2', '2', 'Second species', 'Two half notes against each whole.'), L('s3', '3', 'Third species', 'Four quarters against each whole.'), L('s4', '4', 'Fourth species', 'Syncopation: ties and suspensions.'), L('s5', '5', 'Fifth species', 'Florid: you choose the rhythm bar by bar.')]],
    ['Invertible counterpoint', [L('inv8', '8ve', 'Invertible at the octave', 'Your line must also work an octave down, on the other side of the cantus. Fifths become fourths!'), L('inv10', '10th', 'Invertible at the tenth', 'Moved a tenth: parallel thirds and sixths turn into octaves and fifths.'), L('inv12', '12th', 'Invertible at the twelfth', 'Second species, moved a twelfth: sixths become sevenths.')]],
    ['Three voices · Fux', [L('3v1', '3·Ⅰ', 'Three voices, first species', 'Two lines against the cantus, whole notes. Aim for full triads.'), L('3v2', '3·Ⅱ', 'Three voices, one in second species', 'One voice moves in halves.'), L('3v4', '3·Ⅳ', 'Three voices, one in fourth species', 'One voice syncopates: suspensions against two others.')]],
    ['Four voices · Fux', [L('4v1', '4·Ⅰ', 'Four voices, first species', 'Three lines against the cantus.'), L('4v2', '4·Ⅱ', 'Four voices, one in second species', 'One voice in halves, three in whole notes.')]],
    ['Canon', [L('can8', 'C8', 'Canon at the octave', 'You write the leader; the follower copies it a bar later, an octave down.'), L('can5', 'C5', 'Canon at the fifth', 'The follower answers a fifth lower.'), L('canr', 'C♫', 'Canon in florid rhythm', 'Mixed rhythms, still strict imitation.'), L('cani', 'C⇅', 'Canon by inversion', 'The follower mirrors your line upside down.')]],
    ['Chorale · SATB', [L('fb', 'FB', 'Figured bass: triads', 'Realize the figures in soprano, alto and tenor.'), L('fb7', 'FB7', 'Figured bass: sevenths and 6/4', 'Seventh chords resolve; the cadential six-four.'), L('harm', 'Har', 'Harmonize a chorale melody', 'Soprano given: write alto, tenor and bass.')]],
    ['Fugue', [L('ans', 'Ans', 'The answer', 'Write the answer to a subject: real, or tonal?'), L('cs', 'CS', 'Invertible countersubject', 'Write a countersubject that works above and below the subject.'), L('str', 'Str', 'Stretto hunt', 'Find every delay and interval where the subject overlaps itself.'), L('expo', 'Expo', 'Three-voice exposition', 'Answer, countersubject, and a free voice against the third entry.')]],
  ];
  const LV = GROUPS.flatMap(([g, ls]) => ls.map(l => ({ ...l, group: g })));
  const EPOCH = Date.parse('2026-11-29T12:00:00');
  let day = null, dayFile = null, li = 0, eng = null, st = null, banks = {}, loadTok = 0;
  const dayIdx = () => Math.round((Date.parse(day + 'T12:00:00') - EPOCH) / 864e5);
  const ladKey = () => 'xw-ladder-' + day;
  const getLad = () => store.get(ladKey(), { li: null, js: {} });
  const stats = () => store.get('xw-lv-stats', {});

  async function open(p) {
    dayFile = p; day = p.date;
    const lad = getLad();
    const last = store.get('xw-ladder-last', 0);
    li = lad.li !== null && lad.li !== undefined ? lad.li : last;
    chips(); await select(li);
  }
  function chips() {
    const lad = getLad();
    const daily = dayFile && store.get('xw-' + dayFile.id, null);
    $('cp-chips').innerHTML = GROUPS.map(([g, ls], gi) => `<span class="lgrp" title="${esc(g)}">` + ls.map(l => {
      const i = LV.findIndex(x => x.id === l.id), r = { ...(lad.res && lad.res[l.id] || {}) };
      if (!r.stars && i < 5 && daily && daily.ch && daily.ch[i] && daily.ch[i].solved) r.stars = daily.ch[i].stars;
      return `<button class="chip lchip" data-i="${i}" aria-selected="${i === li}" title="${esc(l.title)}">${esc(l.chip)}${r.stars ? `<span class="stars">${'★'.repeat(r.stars)}</span>` : ''}${r.extra ? `<sup>+${r.extra}</sup>` : ''}</button>`;
    }).join('') + '</span>').join('');
    const on = $('cp-chips').querySelector('[aria-selected=true]');
    if (on) on.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }
  async function bank(id) {
    if (!banks[id]) banks[id] = await getJSON('lv/' + id + '.json');
    return banks[id].puzzles;
  }
  // the j-th puzzle of the day for a level: species levels start with the day's own file
  async function puzzleFor(lv, j) {
    const sp = lv.id[0] === 's' && lv.id.length === 2;
    if (sp && j === 0 && dayFile.challenges) {
      const i = +lv.id[1] - 1;
      return { kind: 'species', ch: dayFile.challenges[i], key: 'xw-' + dayFile.id, daily: i };
    }
    const ps = await bank(lv.id), n = ((dayIdx() * 7 + j - (sp ? 1 : 0)) % ps.length + ps.length) % ps.length;
    const pz = ps[n];
    return { kind: pz.kind, ch: pz, key: `xw-lv-${lv.id}-${n}` };
  }
  function stateFor(pz) {
    if (pz.daily !== undefined) {
      const all = store.get(pz.key, null) || { ci: 0, ch: dayFile.challenges.map(() => ({})) };
      if (!all.ch || all.ch.length !== dayFile.challenges.length) all.ch = dayFile.challenges.map(() => ({}));
      return [all.ch[pz.daily], () => store.set(pz.key, all)];
    }
    const s = store.get(pz.key, {});
    return [s, () => store.set(pz.key, s)];
  }
  async function select(i, j) {
    li = i; const lv = LV[i], tok = ++loadTok;
    const lad = getLad(); lad.li = i; lad.js = lad.js || {};
    if (j === undefined) j = lad.js[lv.id] || 0;
    lad.js[lv.id] = j; store.set(ladKey(), lad); store.set('xw-ladder-last', i);
    chips(); CPV.stop(); PLV.stop();
    $('cp-title').textContent = lv.title;
    const d = new Date(day + 'T12:00:00');
    $('cp-meta').textContent = `Level ${i + 1} of ${LV.length} · ${lv.group} · ${d.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' })}${j ? ` · bonus ${j}` : ''}`;
    $('cp-info').textContent = 'Loading…';
    let pz;
    try { pz = await puzzleFor(lv, j) } catch (e) { $('cp-info').textContent = 'Could not load this level.'; return }
    if (tok !== loadTok) return;
    const [s, save] = stateFor(pz);
    st = { lv, j, pz, s };
    $('cp-hunt').hidden = true; $('cp-hunt').innerHTML = '';
    const onSolved = (stars, first) => solved(lv, j, stars, first);
    if (pz.kind === 'species') {
      const c = pz.ch;
      $('cp-info').textContent = `${c.modeName} · counterpoint ${c.above ? 'above' : 'below'} the cantus${c.inv ? ` · must invert at the ${({ 7: 'octave', 9: 'tenth', 11: 'twelfth' })[c.inv]}` : ''}`;
      eng = CPV; CPV.load(c, s, save, onSolved);
    } else if (pz.kind === 'stretto') {
      $('cp-info').textContent = `${pz.ch.key}. ${lv.blurb} Rows: interval of the entry. Columns: delay.`;
      eng = HUNT; HUNT.load(pz.ch, s, save, onSolved);
    } else {
      $('cp-info').textContent = pz.ch.sub;
      eng = PLV; PLV.load(pz.ch, s, save, onSolved);
    }
    document.body.classList.toggle('hunting', pz.kind === 'stretto');
  }
  function solved(lv, j, stars, first) {
    const lad = getLad(); lad.res = lad.res || {};
    const r = lad.res[lv.id] || { stars: 0, extra: 0 };
    if (j === 0) r.stars = Math.max(r.stars || 0, stars); else if (first) r.extra = (r.extra || 0) + 1;
    lad.res[lv.id] = r; store.set(ladKey(), lad);
    if (first) { const s = stats(); s[lv.id] = (s[lv.id] || 0) + 1; store.set('xw-lv-stats', s) }
    chips();
  }
  async function next() {
    if (!st) return;
    const lv = st.lv; let j = st.j + 1;
    // skip puzzles already solved on another day
    try {
      const ps = await bank(lv.id);
      for (let tries = 0; tries < ps.length; tries++, j++) {
        const pz = await puzzleFor(lv, j); const s = store.get(pz.key, {});
        if (!s.solved) break;
      }
    } catch (e) { }
    select(li, j);
  }
  function buttons(o) {
    const hunt = !!o.hunt;
    document.querySelectorAll('#view-cpt .cp-edit').forEach(e => e.hidden = hunt);
    $('cp-live').hidden = hunt;
    $('cp-check').textContent = hunt ? 'It works!' : 'Check';
    $('cp-model').textContent = hunt ? 'Reveal' : 'Model';
    if (hunt) $('cp-info').textContent = `${st.pz.ch.key} · found ${o.found} of ${o.total}. Tap a cell to hear that entry, then decide.`;
    else { $('cp-live').setAttribute('aria-pressed', !!o.live); $('cp-model').setAttribute('aria-pressed', !!o.model) }
  }
  function levels() {
    const s = stats(), lad = getLad();
    const html = GROUPS.map(([g, ls]) => `<h3 class="lv-h">${esc(g)}</h3>` + ls.map(l => {
      const i = LV.findIndex(x => x.id === l.id), r = lad.res && lad.res[l.id] || {};
      return `<button class="lv-row" data-i="${i}"><b>${i + 1}. ${esc(l.title)}</b><span>${esc(l.blurb)}</span><em>${r.stars ? '★'.repeat(r.stars) + ' today · ' : ''}${s[l.id] || 0} solved</em></button>`;
    }).join('')).join('');
    info('The counterpoint ladder', `<p>Every level has a fresh puzzle each day, in order from first species to fugue. <b>Next ›</b> keeps serving new ones (60 per level).</p>` + html);
    document.querySelectorAll('#info-b .lv-row').forEach(b => b.onclick = () => { $('m-info').classList.remove('on'); select(+b.dataset.i) });
  }
  const RULES = {
    poly: `**Melody (every voice)**
- Steps and leaps of a 3rd, 4th, 5th, rising minor 6th or octave. No tritones or sevenths; no augmented 2nd (6̂ to raised 7̂ in minor). In tonal levels a sixth leap is allowed but costs a style note.
- Recover leaps of a 5th or more by step; no three leaps one way; two leaps in a row must outline a consonance.
- Minor keys: a raised 6th must rise to the raised 7th (melodic minor); the raised 7th wants to rise to the tonic.

**Between voices (errors)**
- No parallel (or contrary) fifths or octaves between any pair. In chorales, hidden 5ths/8ves between soprano and bass with a soprano leap.
- Dissonance: consonant on the downbeat; on weak beats, passing tones (neighbors and the cambiata are allowed, neighbors cost a star). Ties may suspend a dissonance (7–6, 4–3, 9–8 above the bass; 2–3 in the bass) that resolves down by step. Fourths count as consonant between upper voices.
- Fux 3–4 voices: begin with the bass on the final (a third above is fine), end on the final with a cadence: one voice steps up to it (raised leading tone), another steps down. A major third in the last chord is allowed.

**Chorale**
- Every chord matches its figure (or is a chord of the key), has its third, no doubled leading tone or seventh. Sevenths resolve down by step; the leading tone rises to the tonic in outer voices.
- Soprano–alto and alto–tenor within an octave; no crossing. End V(7)–I in root position.

**Fugue**
- The answer is the subject a fifth higher, in the dominant key, except in the head: a 5̂ near the start is answered by 1̂ (tonal answer).
- An invertible countersubject must also work an octave lower, under the subject.

*Style notes (orange) cost stars, not the solve. Tell me if a rule doesn't match your training and I'll change it.*`,
  };
  function rules() {
    const lv = st && st.lv;
    if (lv && lv.id[0] === 's' || lv && lv.id.startsWith('inv')) {
      info('Fux strict: the rules I check', md(`**Everywhere (errors)**
- Begin on a perfect consonance (below the cantus: unison or octave only). End on a unison or octave.
- Cadence: a major sixth opening to the octave (above) or a minor third closing to the unison (below), both voices by step. Raise the leading tone in D, G and A modes (C♯, F♯, G♯); no other accidentals.
- No parallel fifths or octaves (contrary octaves count too); no unisons mid-line on strong beats; no voice crossing.
- Melodic intervals: m2, M2, m3, M3, P4, P5, rising m6, P8. No three leaps in one direction; two leaps must outline a consonance.
- **1st species:** consonances only; hidden fifths/octaves are errors.
- **2nd:** downbeats consonant; weak halves consonant or passing. Fifths/octaves on successive downbeats only if the line leaps a 4th or more between them.
- **3rd:** first quarter consonant; dissonances as passing tones or the nota cambiata.
- **4th:** attacks consonant; dissonant ties prepared and resolved down by step: 7–6 or 4–3 above, 2–3 below.
- **5th:** each note follows its species' rule by rhythm; eighths only in pairs on the 2nd/4th quarter.
- **Invertible:** the same line, moved an octave/tenth/twelfth to the other side of the cantus, must also pass the harmonic rules (dissonance, parallels, crossing), up to the cadence. Use **⇅ Inverted** to look at it.

**Style notes (cost stars, not the solve)**
Unrecovered big leaps, repeated climax, range or spacing over a tenth, more than three parallel 3rds/6ths, hidden perfects (2nd–5th species), neighbor tones, 9–8 suspensions, wobbling between two notes, three identical rhythms in a row.`));
    } else info('Rules for this level', md(RULES.poly));
  }

  // wiring (once)
  $('cp-chips').addEventListener('click', ev => { const b = ev.target.closest('.lchip'); if (b) select(+b.dataset.i) });
  $('cp-levels').onclick = levels;
  $('cp-rules').onclick = rules;
  $('cp-next').onclick = next;
  $('cp-rhythm').addEventListener('click', ev => { const b = ev.target.closest('.rcell'); if (b && !b.disabled && eng === CPV) CPV.rhythmClick(+b.dataset.b) });
  $('cp-wrap').addEventListener('scroll', () => { $('cp-rhythm').scrollLeft = $('cp-wrap').scrollLeft });
  $('cp-staff').addEventListener('pointerdown', ev => { if (eng && eng.tap) eng.tap(ev) });
  document.querySelectorAll('#view-cpt [data-c]').forEach(b => b.addEventListener('click', () => { if (eng) eng.cmd(b.dataset.c) }));
  $('cp-issues').addEventListener('click', ev => {
    if (ev.target.closest('[data-next]')) { next(); return }
    const it = ev.target.closest('.iss'); if (it && eng && eng.issueClick && it.dataset.at !== undefined) eng.issueClick(+it.dataset.at, +it.dataset.v);
  });
  document.addEventListener('keydown', ev => {
    if ($('view-cpt').hidden || document.querySelector('.modal.on') || ev.ctrlKey || ev.metaKey || ev.altKey || !eng || !eng.key) return;
    if (ev.key === 'n' || ev.key === 'N') { if (ev.shiftKey) { ev.preventDefault(); next(); return } }
    eng.key(ev);
  });
  new ResizeObserver(() => { if (eng && !$('view-cpt').hidden && eng.redraw) eng.redraw() }).observe($('cp-wrap'));
  const stop = () => { CPV.stop(); PLV.stop() };
  return { open, buttons, stop, next };
})();
window.CPV = LAD;
