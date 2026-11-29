// Counterpoint and steel games. Inlined into index.html by scripts/build_app.py
// (runs inside the app's main block: $, store, esc, toast, md, info, confirmBox exist).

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

// ---------------------------------------------------------------- counterpoint
const CPV = (() => {
  const C = CPT;
  let D = null, ci = 0, st = null, sel = 0, live = false, showModel = false, issues = [], verdict = null, playing = [], playTimer = null;
  const key = () => 'xw-' + D.id;
  const ch = () => D.challenges[ci];
  const S = () => st.ch[ci];
  const save = () => store.set(key(), st);
  const defaultR5 = c => c.cf.map((_, b) => b === 0 ? [[4, 'r'], [4, 'a']] : b === c.cf.length - 1 ? [[8, 'a']] : [[4, 'a'], [4, 'a']]);
  const emptyBars = r => r.map(bar => bar.filter(x => x[1] === 'a').map(() => null));
  const SPN = ['', 'First species · note against note', 'Second species · two notes against one', 'Third species · four notes against one', 'Fourth species · syncopation (ties)', 'Fifth species · florid'];

  function open(p) {
    stop(); D = p; showModel = false; verdict = null;
    const saved = store.get(key(), null);
    st = saved && saved.ch && saved.ch.length === D.challenges.length ? saved : { ci: 0, ch: D.challenges.map(c => ({ rhythm: c.rhythm || defaultR5(c), bars: null, solved: false, stars: 0, checks: 0 })) };
    st.ch.forEach(s => { if (!s.bars) s.bars = emptyBars(s.rhythm) });
    ci = st.ci || 0; sel = 0;
    $('cp-title').textContent = 'Species Counterpoint';
    const d = new Date(D.date + 'T12:00:00');
    $('cp-meta').textContent = d.toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' }) + ' · Fux, strict';
    select(ci);
  }
  function select(i) {
    ci = i; st.ci = i; showModel = false; verdict = null; sel = Math.min(sel, slots().length - 1); if (sel < 0) sel = 0;
    const c = ch();
    $('cp-info').textContent = `${SPN[c.species]} · ${c.modeName} · counterpoint ${c.above ? 'above' : 'below'} the cantus`;
    refresh(); save();
    const w = $('cp-wrap'); w.scrollLeft = 0;
  }
  const rhythm = () => showModel ? ch().model.rhythm : S().rhythm;
  const flat = () => showModel ? ch().model.pitches : S().bars.flat();
  function slots() {
    const out = []; let t = 0;
    rhythm().forEach((bar, b) => { let k = 0; for (const [dur, kind] of bar) { if (kind === 'a') { out.push({ b, k, start: t, dur }); k++ } t += dur } });
    return out;
  }
  function chips() {
    $('cp-chips').innerHTML = D.challenges.map((c, i) => {
      const s = st.ch[i];
      return `<button class="chip" data-i="${i}" aria-selected="${i === ci}">${c.species}<span class="stars">${s.solved ? '★'.repeat(s.stars) : ''}</span></button>`
    }).join('');
  }
  function evaluate(full) { issues = C.check(ch(), rhythm(), flat(), full) }
  function refresh() {
    chips();
    if (live || verdict || showModel) evaluate(!!verdict || showModel); else issues = [];
    rhythmRow(); draw(); issueList();
    $('cp-live').setAttribute('aria-pressed', live);
    $('cp-model').setAttribute('aria-pressed', showModel);
  }

  // --- rhythm row for fifth species
  function validTemplates(b) {
    const r = S().rhythm, n = r.length;
    if (b === n - 1) return [];
    const prevHalf = b > 0 && r[b - 1].length && r[b - 1][r[b - 1].length - 1][0] === 4 && r[b - 1][r[b - 1].length - 1][1] !== 'r';
    return C.TEMPLATES.filter(([nm, bar]) => {
      if (bar[0][1] === 'r') return b === 0;
      if (bar[0][1] === 't') return b > 0 && prevHalf;
      return true;
    });
  }
  function rhythmRow() {
    const el = $('cp-rhythm');
    if (ch().species !== 5 || showModel) { el.innerHTML = ''; el.style.display = 'none'; return }
    el.style.display = 'flex';
    const g = geo();
    const r = S().rhythm;
    el.innerHTML = `<span style="width:${g.left}px;flex:none"></span>` + r.map((bar, b) => {
      const nm = (C.TEMPLATES.find(t => JSON.stringify(t[1]) === JSON.stringify(bar)) || ['whole'])[0];
      return `<button class="rcell" data-b="${b}" style="width:${g.barW}px" ${b === r.length - 1 ? 'disabled' : ''}>${esc(nm.replace(/h/g, '𝅗𝅥').replace(/q/g, '♩').replace(/e e/g, '♫').replace(/t/g, '⁀').replace(/r/g, '𝄽'))}</button>`;
    }).join('');
    el.scrollLeft = $('cp-wrap').scrollLeft;
  }
  function cycleTemplate(b) {
    const opts = validTemplates(b); if (!opts.length) return;
    const s = S(), cur = JSON.stringify(s.rhythm[b]);
    let i = opts.findIndex(t => JSON.stringify(t[1]) === cur);
    const next = opts[(i + 1) % opts.length][1];
    const old = s.bars[b];
    s.rhythm[b] = JSON.parse(JSON.stringify(next));
    const n = next.filter(x => x[1] === 'a').length;
    s.bars[b] = Array.from({ length: n }, (_, k) => old[k] || null);
    // a following tie needs this bar to end on a half note
    const nb = s.rhythm[b + 1];
    if (nb && nb[0][1] === 't') {
      const last = next[next.length - 1];
      if (!(last[0] === 4 && last[1] !== 'r')) { s.rhythm[b + 1] = [[4, 'a'], [4, 'a']]; s.bars[b + 1] = [null, s.bars[b + 1][s.bars[b + 1].length - 1] || null] }
    }
    verdict = null; save(); refresh();
  }

  // --- staff drawing
  function geo() {
    const sp = ch().species;
    const wrap = $('cp-wrap');
    const H = Math.max(170, wrap.clientHeight || 240);
    const ls = Math.max(7, Math.min(11, H / 19));
    const ppe = { 1: 5.5, 2: 8, 3: 11, 4: 8, 5: 13 }[sp] * ls / 9;
    const barW = Math.round(8 * ppe + ls * 2.2);
    const left = Math.round(ls * 4.2);
    const y0 = ls * 4.2, y1 = y0 + ls * 9.2;
    return { H, ls, ppe, barW, left, y0, y1, W: left + barW * ch().cf.length + ls * 2 };
  }
  // treble bottom line E4 (d=30), bass bottom line G2 (d=18)
  const yOf = (g, staff, d) => staff === 0 ? g.y0 + 4 * g.ls - (d - 30) * g.ls / 2 : g.y1 + 4 * g.ls - (d - 18) * g.ls / 2;
  const dOf = (g, staff, y) => staff === 0 ? Math.round((g.y0 + 4 * g.ls - y) / (g.ls / 2)) + 30 : Math.round((g.y1 + 4 * g.ls - y) / (g.ls / 2)) + 18;
  function note(g, staff, x, n, dur, cls, extra = '') {
    const y = yOf(g, staff, n.d), ls = g.ls;
    let h = '';
    // ledger lines
    const top = staff === 0 ? g.y0 : g.y1, bot = top + 4 * ls;
    for (let ly = bot + ls; ly <= y + 0.1; ly += ls) h += `<line x1="${x - ls}" x2="${x + ls}" y1="${ly}" y2="${ly}" class="led"/>`;
    for (let ly = top - ls; ly >= y - 0.1; ly -= ls) h += `<line x1="${x - ls}" x2="${x + ls}" y1="${ly}" y2="${ly}" class="led"/>`;
    const filled = dur <= 2;
    h += `<ellipse cx="${x}" cy="${y}" rx="${ls * 0.62}" ry="${ls * 0.44}" transform="rotate(-20 ${x} ${y})" class="${cls} ${filled ? 'fill' : 'open'}" ${extra}/>`;
    if (dur < 8) {
      const up = y > top + 2 * ls;
      const sx = up ? x + ls * 0.58 : x - ls * 0.58;
      const sy2 = up ? y - 3.4 * ls : y + 3.4 * ls;
      h += `<line x1="${sx}" x2="${sx}" y1="${y}" y2="${sy2}" class="stem ${cls}"/>`;
      if (dur === 1) h += `<path d="M${sx} ${sy2} q ${ls * 0.9} ${up ? ls * 0.9 : -ls * 0.9} ${ls * 0.5} ${up ? ls * 2 : -ls * 2}" class="stem ${cls}" fill="none"/>`;
    }
    if (n.a === 1) h += `<text x="${x - ls * 1.5}" y="${y + ls * 0.4}" class="acc ${cls}" font-size="${ls * 1.5}">♯</text>`;
    if (n.a === -1) h += `<text x="${x - ls * 1.4}" y="${y + ls * 0.4}" class="acc ${cls}" font-size="${ls * 1.5}">♭</text>`;
    return h;
  }
  function draw() {
    const g = geo(), c = ch(), svg = $('cp-staff');
    const cpStaff = c.above ? 0 : 1, cfStaff = 1 - cpStaff;
    svg.setAttribute('width', g.W); svg.setAttribute('viewBox', `0 0 ${g.W} ${g.H}`);
    let h = `<style>.sl{stroke:var(--ink2);stroke-width:1}.led{stroke:var(--ink2);stroke-width:1}.bl{stroke:var(--ink2);stroke-width:1}
      .cf.fill,.cp.fill{fill:var(--ink)}.cf.open,.cp.open{fill:none;stroke:var(--ink);stroke-width:1.6}.stem{stroke:var(--ink);stroke-width:1.3}
      .cp{}.cp.fill{fill:var(--blue)}.cp.open{stroke:var(--blue)}.stem.cp{stroke:var(--blue)}.acc{fill:var(--ink)}.acc.cp{fill:var(--blue)}
      .cf.fill{fill:var(--ink2)}.cf.open{stroke:var(--ink2)}.selband{fill:var(--cur);opacity:.35}.tie{fill:none;stroke:var(--blue);stroke-width:1.4}
      .mk-e{fill:var(--red)}.mk-w{fill:var(--orange)}.ph{fill:var(--orange);opacity:.18}</style>`;
    // staves
    for (const [top, glyph, dy] of [[g.y0, '𝄞', 3.1], [g.y1, '𝄢', 1.05]]) {
      for (let i = 0; i < 5; i++) h += `<line x1="0" x2="${g.W}" y1="${top + i * g.ls}" y2="${top + i * g.ls}" class="sl"/>`;
      h += `<text x="${g.ls * 0.5}" y="${top + dy * g.ls}" class="clef" font-size="${g.ls * (glyph === '𝄞' ? 4.4 : 3.6)}" fill="var(--ink)">${glyph}</text>`;
    }
    const sl = slots(), ev = C.build(rhythm(), flat());
    // selection band
    if (!showModel && sl[sel]) {
      const s0 = sl[sel], x = g.left + s0.b * g.barW + g.ls + (s0.start % 8) * g.ppe;
      h += `<rect x="${x - g.ls * 1.1}" y="${g.y0 - g.ls * 3}" width="${Math.max(g.ls * 2.2, s0.dur * g.ppe)}" height="${g.y1 + g.ls * 7 - g.y0}" rx="4" class="selband"/>`;
    }
    h += `<g id="cp-ph"></g>`;
    // bar lines
    for (let b = 0; b <= c.cf.length; b++) {
      const x = g.left + b * g.barW - g.ls * 0.2;
      h += `<line x1="${x}" x2="${x}" y1="${g.y0}" y2="${g.y1 + 4 * g.ls}" class="bl" ${b === c.cf.length ? 'stroke-width="3"' : ''}/>`;
    }
    // cantus
    c.cf.forEach((n, b) => { h += note(g, cfStaff, g.left + b * g.barW + g.ls, n, 8, 'cf') });
    // counterpoint
    const xs = [];
    ev.forEach((e, i) => {
      const b = Math.floor(e.start / 8), x = g.left + b * g.barW + g.ls + (e.start % 8) * g.ppe;
      xs[i] = x;
      if (e.kind === 'r') {
        const ry = (cpStaff === 0 ? g.y0 : g.y1) + 2 * g.ls;
        h += `<rect x="${x - g.ls * 0.6}" y="${ry - g.ls * 0.45}" width="${g.ls * 1.2}" height="${g.ls * 0.45}" fill="var(--ink)"/>`;
        return;
      }
      if (!e.p) return;
      if (e.kind === 't') {
        const px = xs[i - 1], y = yOf(g, cpStaff, e.p.d) + (cpStaff === 0 ? g.ls * 0.9 : -g.ls * 0.9);
        h += `<path d="M${px + g.ls * 0.5} ${y} Q ${(px + x) / 2} ${y + (cpStaff === 0 ? g.ls * 1.1 : -g.ls * 1.1)} ${x - g.ls * 0.5} ${y}" class="tie"/>`;
      }
      h += note(g, cpStaff, x, e.p, e.dur, 'cp');
    });
    // issue markers
    const markY = g.y1 + 4 * g.ls + g.ls * 2.2;
    for (const is of issues) if (xs[is.at] !== undefined) h += `<circle cx="${xs[is.at]}" cy="${is.err ? markY : markY + g.ls * 1.2}" r="${g.ls * 0.45}" class="${is.err ? 'mk-e' : 'mk-w'}"/>`;
    svg.innerHTML = h;
    svg.dataset.xs = JSON.stringify(xs);
  }
  function issueList() {
    const el = $('cp-issues');
    const ev = C.build(rhythm(), flat());
    let head = '';
    if (showModel) head = `<div class="verdict">Model answer (one of many). Tap Model again to go back to yours.</div>`;
    else if (verdict) head = `<div class="verdict ${verdict.ok ? 'ok' : ''}">${esc(verdict.text)}</div>`;
    else if (!live) head = `<div class="cp-info">Tap the staff to place notes, then press Check. Live hints show mistakes as you go.</div>`;
    el.innerHTML = head + issues.map(i => `<div class="iss ${i.err ? 'e' : 'w'}" data-at="${i.at}"><i></i><b>bar ${Math.floor(ev[i.at].start / 8) + 1}</b><span>${esc(i.msg)}</span></div>`).join('');
  }

  // --- editing
  function curNote() { const s = slots()[sel]; return s ? S().bars[s.b][s.k] : null }
  function setNote(n) {
    if (showModel) return;
    const s = slots()[sel]; if (!s) return;
    if (n) n = { d: Math.max(ch().lo, Math.min(ch().hi, n.d)), a: n.a };
    S().bars[s.b][s.k] = n; verdict = null; save();
    if (n) AU.tone(C.midi(n), 0, 0.5);
    refresh();
  }
  function defaultNote() {
    const s = slots()[sel], c = ch();
    const prevFilled = S().bars.flat().slice(0, sel).filter(Boolean).pop();
    if (prevFilled) return { d: prevFilled.d, a: 0 };
    const cf = c.cf[s.b];
    return { d: cf.d + (c.above ? 4 : -7), a: 0 };
  }
  function step(dd) { const n = curNote() || defaultNote(); setNote({ d: n.d + (curNote() ? dd : 0), a: 0 }) }
  function move(k) { const n = slots().length; sel = Math.max(0, Math.min(n - 1, sel + k)); scrollToSel(); refresh() }
  function scrollToSel() {
    const g = geo(), s = slots()[sel]; if (!s) return;
    const x = g.left + s.b * g.barW, w = $('cp-wrap');
    if (x < w.scrollLeft + g.left || x > w.scrollLeft + w.clientWidth - g.barW) w.scrollLeft = x - w.clientWidth / 3;
  }
  function check() {
    if (showModel) return;
    const s = S(), fl = flat();
    s.checks = (s.checks || 0) + 1;
    issues = C.check(ch(), rhythm(), fl, true);
    const errs = issues.filter(i => i.err).length, warns = issues.length - errs, missing = fl.filter(x => !x).length;
    if (missing) verdict = { ok: false, text: `${missing} note${missing > 1 ? 's' : ''} still empty · ${errs} error${errs === 1 ? '' : 's'} so far` };
    else if (errs) verdict = { ok: false, text: `${errs} error${errs === 1 ? '' : 's'} to fix${warns ? `, ${warns} style note${warns === 1 ? '' : 's'}` : ''}` };
    else {
      const stars = warns === 0 ? 3 : warns <= 2 ? 2 : 1;
      const first = !s.solved;
      s.solved = true; s.stars = Math.max(s.stars || 0, stars);
      verdict = { ok: true, text: `Correct! ${'★'.repeat(stars)}${warns ? ` · ${warns} style note${warns === 1 ? '' : 's'} (fix for more stars)` : ' Flawless.'}` };
      if (first) { play(); if (st.ch.every(c => c.solved)) setTimeout(() => toast('All five species done today. Bravissimo!', 3500), 600) }
    }
    save(); chips(); draw(); issueList();
  }
  function stop() { playing.forEach(o => { try { o.stop() } catch (e) { } }); playing = []; clearInterval(playTimer); const ph = $('cp-ph'); if (ph) ph.innerHTML = ''; $('cp-play').textContent = '▶ Play' }
  function play() {
    if (playing.length) { stop(); return }
    const c = ch(), ev = C.build(rhythm(), flat()), q = 0.42; // seconds per eighth... per quarter = 2 eighths
    const e8 = q / 2;
    c.cf.forEach((n, b) => playing.push(AU.tone(C.midi(n), b * 8 * e8, 8 * e8 * 0.98, 'sine', 0.12)));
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
      $('cp-ph').innerHTML = `<rect x="${x - 2}" y="${g.y0 - g.ls * 3}" width="4" height="${g.y1 + g.ls * 7 - g.y0}" class="ph"/>`;
    }, 40);
  }
  function rules() {
    info('Fux strict: the rules I check', md(`**Everywhere (errors)**
- Begin on a perfect consonance (below the cantus: unison or octave only). End on a unison or octave.
- Cadence: a major sixth opening to the octave (above) or a minor third closing to the unison (below), both voices by step. Raise the leading tone in D, G and A modes (C♯, F♯, G♯); no other accidentals.
- No parallel fifths or octaves (contrary octaves count too); no unisons mid-line on strong beats; no voice crossing.
- Melodic intervals: m2, M2, m3, M3, P4, P5, rising m6, P8. Never tritones, sevenths, major sixths or falling sixths. No three leaps in one direction; two leaps must outline a consonance.
- **1st species:** consonances only; hidden fifths/octaves are errors.
- **2nd:** downbeats consonant; weak halves consonant or passing. Fifths/octaves on successive downbeats only if the line leaps a 4th or more between them.
- **3rd:** first quarter consonant; dissonances as passing tones or the nota cambiata (neighbors get a style note).
- **4th:** attacks consonant; dissonant ties must be prepared and resolve down by step: 7–6 or 4–3 above, 2–3 below.
- **5th:** each note follows its species' rule by rhythm; eighths only in pairs on the 2nd/4th quarter.

**Style notes (cost stars, not the solve)**
Leaps of a 5th or more not recovered by step, repeated climax, range or spacing over a tenth, more than three parallel 3rds/6ths, hidden perfects (2nd–5th species), neighbor tones, 9–8 suspensions, wobbling between two notes, three identical rhythms in a row.

*If my Fux reading differs from your training, tell me and I'll change the engine.*`));
  }

  // --- wiring
  $('cp-chips').addEventListener('click', ev => { const b = ev.target.closest('.chip'); if (b) { stop(); sel = 0; select(+b.dataset.i) } });
  $('cp-rhythm').addEventListener('click', ev => { const b = ev.target.closest('.rcell'); if (b && !b.disabled) cycleTemplate(+b.dataset.b) });
  $('cp-wrap').addEventListener('scroll', () => { $('cp-rhythm').scrollLeft = $('cp-wrap').scrollLeft });
  $('cp-staff').addEventListener('pointerdown', ev => {
    if (showModel) return;
    const svg = $('cp-staff'), r = svg.getBoundingClientRect(), g = geo();
    const x = (ev.clientX - r.left) * (g.W / r.width), y = (ev.clientY - r.top) * (g.H / r.height);
    const sl = slots(); let best = 0, bd = 1e9;
    sl.forEach((s, i) => { const sx = g.left + s.b * g.barW + g.ls + (s.start % 8) * g.ppe; const d = Math.abs(sx - x); if (d < bd) { bd = d; best = i } });
    sel = best;
    const cpStaff = ch().above ? 0 : 1;
    const top = cpStaff === 0 ? g.y0 : g.y1;
    if (y > top - g.ls * 4 && y < top + g.ls * 8) {
      const cur = curNote();
      setNote({ d: dOf(g, cpStaff, y), a: cur && cur.d === dOf(g, cpStaff, y) ? cur.a : 0 });
    } else refresh();
  });
  document.querySelectorAll('#view-cpt [data-c]').forEach(b => b.addEventListener('click', () => {
    const c = b.dataset.c;
    if (c === 'up') step(1); else if (c === 'down') step(-1); else if (c === 'prev') move(-1); else if (c === 'next') move(1);
    else if (c === 'sharp') { const n = curNote(); if (n) setNote({ d: n.d, a: n.a === 1 ? 0 : 1 }) }
    else if (c === 'del') setNote(null);
    else if (c === 'play') play();
    else if (c === 'live') { live = !live; refresh() }
    else if (c === 'check') check();
    else if (c === 'model') {
      if (!showModel && !S().solved) confirmBox('Show the model answer?', 'You can still solve it yourself afterwards.').then(y => { if (y) { showModel = true; refresh() } });
      else { showModel = !showModel; refresh() }
    }
  }));
  $('cp-rules').onclick = rules;
  $('cp-issues').addEventListener('click', ev => {
    const it = ev.target.closest('.iss'); if (!it || showModel) return;
    const at = +it.dataset.at, evs = C.build(rhythm(), flat());
    let a = at; while (a > 0 && evs[a].kind !== 'a') a--;
    sel = evs.slice(0, a).filter(e => e.kind === 'a').length; scrollToSel(); refresh();
  });
  document.addEventListener('keydown', ev => {
    if ($('view-cpt').hidden || document.querySelector('.modal.on') || ev.ctrlKey || ev.metaKey || ev.altKey) return;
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
  });
  new ResizeObserver(() => { if (D && !$('view-cpt').hidden) { rhythmRow(); draw() } }).observe($('cp-wrap'));
  return { open, stop };
})();
window.CPV = CPV;

// ---------------------------------------------------------------- pedal steel
const STV = (() => {
  let D = null, st = null, fret = 0, on = new Set(), strs = [], vmap = new Map(), reveal = false;
  const SH = ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B'], FL = ['C', 'D♭', 'D', 'E♭', 'E', 'F', 'G♭', 'G', 'A♭', 'A', 'B♭', 'B'];
  const nm = m => (D && /♭/.test(D.chord) ? FL : SH)[((m % 12) + 12) % 12] + (Math.floor(m / 12) - 1);
  const pcn = m => (D && /♭/.test(D.chord) ? FL : SH)[((m % 12) + 12) % 12];
  const save = () => store.set('xw-' + D.id, st);
  const FEET = ['P0', 'A', 'B', 'C'], KNEES = ['LKL', 'LKR', 'RKL', 'RKR'];
  const vkey = (f, s, p) => `${f}|${s.join(',')}|${p.join(',')}`;
  const pool = () => D.voicings.filter(v => st.p0 || !v.p0);

  function open(p) {
    D = p; reveal = false;
    st = store.get('xw-' + D.id, null) || { found: [], p0: false };
    vmap = new Map(D.voicings.map(v => [vkey(v.fret, v.strings, v.pitches), v]));
    fret = 0; on = new Set(); strs = [];
    $('st-title').textContent = `Find every ${D.chord} grip`;
    const d = new Date(D.date + 'T12:00:00');
    $('st-meta').textContent = `${d.toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' })} · 3 strings · frets 0–11 · strings within a 6-string reach`;
    msg('Pick three strings. Slide the bar and work the pedals; any grip that sounds ' + D.chord + ' counts.');
    render();
  }
  function pitches() {
    const delta = Array(10).fill(0);
    for (const c of D.copedent.changes) if (on.has(c.name)) for (const [s, d] of c.pulls) if (Math.abs(d) > Math.abs(delta[s - 1])) delta[s - 1] = d;
    return D.copedent.open.map((m, i) => m + delta[i] + fret);
  }
  function pullLabel(i) {
    const out = [];
    for (const c of D.copedent.changes) if (on.has(c.name)) for (const [s, d] of c.pulls) if (s === i + 1) out.push(c.name);
    return out.join('+');
  }
  function toggle(name) {
    if (on.has(name)) on.delete(name);
    else {
      if (name === 'P0' && !st.p0) { toast('P0 is off. Turn it on with the P0 button below.'); return }
      const ex = { A: ['C'], C: ['A', 'P0'], B: ['P0'], P0: ['B', 'C'], LKL: ['LKR'], LKR: ['LKL'], RKL: ['RKR'], RKR: ['RKL'] }[name] || [];
      ex.forEach(x => on.delete(x)); on.add(name);
    }
    render(); evaluate(false);
  }
  function msg(t, cls = '') { const el = $('st-msg'); el.textContent = t; el.className = 'st-msg ' + cls }
  function evaluate(sound) {
    if (strs.length !== 3) return;
    const ps = pitches(), ss = [...strs].sort((a, b) => a - b), tri = ss.map(s => ps[s - 1]);
    if (sound) tri.slice().sort((a, b) => a - b).forEach((m, i) => AU.tone(m, i * 0.06, 1.4, 'sawtooth', 0.05));
    const want = new Set(D.intervals.map(i => (D.root + i) % 12)), got = new Set(tri.map(m => ((m % 12) + 12) % 12));
    const names = tri.slice().sort((a, b) => a - b).map(pcn).join(' ');
    if (got.size !== 3 || [...got].some(x => !want.has(x))) { msg(`${names}: not ${D.chord}`, 'bad'); return }
    const v = vmap.get(vkey(fret, ss, tri));
    if (!v) { msg(`${names} is ${D.chord}, but those strings span more than six`, 'bad'); return }
    if (v.p0 && !st.p0) { msg('Uses P0, which is switched off', 'bad'); return }
    const k = vkey(v.fret, v.strings, v.pitches), inv = ['root position', '1st inversion', '2nd inversion'][v.inversion];
    if (st.found.includes(k)) { msg(`Already found: ${inv}`, ''); return }
    st.found.push(k); save();
    msg(`Found! ${inv}${v.combo.length ? ' · ' + v.combo.join('+') : ' · open'}`, 'good');
    AU.tone(84, 0.25, 0.12, 'sine', 0.06); AU.tone(91, 0.32, 0.2, 'sine', 0.06);
    render();
    if (pool().every(v => st.found.includes(vkey(v.fret, v.strings, v.pitches)))) setTimeout(() => toast(`Every ${D.chord} grip found. Steel wizard!`, 3500), 400);
  }
  function render() {
    const ps = pitches(), P = pool();
    const found = P.filter(v => st.found.includes(vkey(v.fret, v.strings, v.pitches)));
    $('st-found').textContent = found.length; $('st-total').textContent = P.length;
    $('st-bar').style.width = (100 * found.length / Math.max(1, P.length)) + '%';
    $('st-fret').textContent = fret;
    const inv = [0, 1, 2].map(i => `${['Root', '1st', '2nd'][i]} ${found.filter(v => v.inversion === i).length}/${P.filter(v => v.inversion === i).length}`);
    $('st-inv').textContent = inv.join(' · ');
    const btn = f => `<button class="btn" data-f="${f}" aria-pressed="${on.has(f)}">${f}</button>`;
    $('st-feet').innerHTML = FEET.filter(f => f !== 'P0' || st.p0).map(btn).join('');
    $('st-knees').innerHTML = KNEES.map(btn).join('');
    $('st-strings').innerHTML = ps.map((m, i) => {
      const pl = pullLabel(i);
      return `<button class="str ${strs.includes(i + 1) ? 'on' : ''}" data-s="${i + 1}"><span class="sn">${i + 1}</span><span class="nn">${nm(m)}</span><span class="line"></span><span class="pl">${pl}</span></button>`;
    }).join('');
    const list = reveal ? P : found;
    const byFret = {};
    for (const v of list) (byFret[v.fret] = byFret[v.fret] || []).push(v);
    $('st-list').innerHTML = Object.keys(byFret).sort((a, b) => a - b).map(f => byFret[f].map(v => {
      const got = st.found.includes(vkey(v.fret, v.strings, v.pitches));
      return `<span class="fchip ${got ? '' : 'miss'}">${f}: ${v.strings.join('-')}${v.combo.length ? ' ' + v.combo.join('+') : ''}</span>`;
    }).join('')).join('') || '<span class="fchip miss">Found grips appear here</span>';
    $('st-p0').setAttribute('aria-pressed', st.p0);
  }
  function copedent() {
    const ps = D.copedent.open;
    const cols = D.copedent.changes.map(c => c.name);
    const rows = ps.map((m, i) => `<tr><td><b>${i + 1}</b></td><td>${SH[m % 12]}</td>${D.copedent.changes.map(c => { const p = c.pulls.find(x => x[0] === i + 1); return `<td>${p ? SH[(m + p[1]) % 12] : ''}</td>` }).join('')}</tr>`).join('');
    info('Copedent used', `<div style="overflow-x:auto"><table class="cope"><tr><th>Str</th><th>Open</th>${cols.map(c => `<th>${c}</th>`).join('')}</tr>${rows}</table></div>
      <p>E9, Buddy Emmons chart, no LKV. A and C are never pressed together, each knee moves one way at a time, and P0 (your planned pedal) works alone or with A. Grips use three strings within a six-string reach.</p>
      <p><i>If any pull is different on your guitar, tell me and I'll regenerate the hunts.</i></p>`);
  }
  for (const id of ['st-feet', 'st-knees']) $(id).addEventListener('click', ev => { const b = ev.target.closest('[data-f]'); if (b) toggle(b.dataset.f) });
  $('st-strings').addEventListener('pointerdown', ev => {
    const b = ev.target.closest('.str'); if (!b) return; ev.preventDefault();
    const s = +b.dataset.s;
    if (strs.includes(s)) strs = strs.filter(x => x !== s); else { strs.push(s); if (strs.length > 3) strs.shift() }
    AU.tone(pitches()[s - 1], 0, 0.9, 'sawtooth', 0.05);
    render(); if (strs.length === 3) evaluate(false); else msg(`${3 - strs.length} more string${strs.length === 2 ? '' : 's'}`);
  });
  const setFret = f => { fret = Math.max(0, Math.min(11, f)); render(); evaluate(true) };
  $('st-fm').onclick = () => setFret(fret - 1); $('st-fp').onclick = () => setFret(fret + 1);
  $('st-clear').onclick = () => { strs = []; on = new Set(); render(); msg('Pick three strings.') };
  $('st-cope').onclick = copedent;
  $('st-p0').onclick = () => { st.p0 = !st.p0; if (!st.p0) on.delete('P0'); save(); render() };
  $('st-reveal').onclick = async () => { if (reveal) { reveal = false; render(); return } if (await confirmBox('Show every grip?', 'Missing ones appear with a dashed outline. Your count stays as it is.')) { reveal = true; render() } };
  document.addEventListener('keydown', ev => {
    if ($('view-steel').hidden || document.querySelector('.modal.on')) return;
    if (ev.key === 'ArrowRight' || ev.key === 'ArrowUp') { ev.preventDefault(); setFret(fret + 1) }
    else if (ev.key === 'ArrowLeft' || ev.key === 'ArrowDown') { ev.preventDefault(); setFret(fret - 1) }
    else if (/^[0-9]$/.test(ev.key)) { const s = ev.key === '0' ? 10 : +ev.key; $('st-strings').children[s - 1].dispatchEvent(new PointerEvent('pointerdown', { bubbles: true })) }
  });
  return { open };
})();
window.STV = STV;
