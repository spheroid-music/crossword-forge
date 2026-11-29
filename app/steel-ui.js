// Pedal steel voicing hunt. Inlined into index.html by scripts/build_app.py.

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
