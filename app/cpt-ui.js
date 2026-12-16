// Counterpoint ladder UI. Inlined into index.html by scripts/build_app.py
// (runs inside the app's main block: $, store, esc, toast, md, info, confirmBox, getJSON exist).
//   SCORE shared renderer: wraps the piece onto systems that fit the box, interval/motion labels
//   CPV  two-voice species editor (levels 1-8, incl. invertible)
//   PLV  multi-voice editor (levels 9-24) and read-only staff for the stretto hunt
//   HUNT stretto hunt controller
//   LAD  the ladder: level chips, daily puzzle + "next" bank puzzles, progress

// ---------------------------------------------------------------- audio
const AU = {
  ctx: null,
  // everything goes through a pre-gain, a hard compressor and a make-up gain: loud, but four
  // voices at once still don't clip
  build() {
    try {
      // 'playback' lets iPhones play through the ring/silent switch (WebKit 16.4+)
      try { if (navigator.audioSession) navigator.audioSession.type = 'playback' } catch (e) { }
      const c = this.ctx = new (window.AudioContext || window.webkitAudioContext)();
      const comp = c.createDynamicsCompressor();
      // gentle "glue" compression (AU.OUT.comp). It was 12:1 with a 3 ms attack on 3.6x input: fast enough to pump inside
      // a single cycle of a low note, which Izzy heard as distortion.
      const CO = this.OUT.comp;
      comp.threshold.value = CO.threshold; comp.knee.value = CO.knee; comp.ratio.value = CO.ratio; comp.attack.value = CO.attack; comp.release.value = CO.release;
      this.out = c.createGain(); this.out.gain.value = this.OUT.in;
      const post = c.createGain(); post.gain.value = this.OUT.post;
      // expr: an expression gain AFTER the compressor, so swells (the fermata's crescendo) aren't flattened by it
      this.expr = c.createGain();
      // last stop: a peak limiter (waveshaper). Exactly linear up to OUT.knee (no distortion at normal levels), then a
      // tanh knee that approaches full scale, so only true peaks are touched and nothing hard-clips. The input is scaled
      // by 1/3 so the curve covers inputs up to 3x full scale.
      const lim = c.createWaveShaper(), lin = c.createGain(); lin.gain.value = 1 / 3;
      const K = this.OUT.knee, curve = new Float32Array(8192);
      for (let i = 0; i < curve.length; i++) {
        const x = (i / (curve.length - 1) * 2 - 1) * 3, a = Math.abs(x);
        curve[i] = Math.sign(x) * (a <= K ? a : K + (1 - K) * Math.tanh((a - K) / (1 - K)));
      }
      lim.curve = curve; lim.oversample = '2x';
      this.out.connect(comp); comp.connect(this.expr); this.expr.connect(post);
      if (this.OUT.limit) { post.connect(lin); lin.connect(lim); lim.connect(c.destination) } else post.connect(c.destination);
      this.final = this.OUT.limit ? lim : post; // VIDEO records from here (exactly what you hear)
      this.comp = comp;
      // custom timbres: more harmonics than a sine or triangle, far fewer than a saw
      const wave = (n, p) => { const re = new Float32Array(n + 1), im = new Float32Array(n + 1); for (let k = 1; k <= n; k++) im[k] = 1 / Math.pow(k, p); return c.createPeriodicWave(re, im) };
      this.waves = { bright: wave(10, 1.35), warm: wave(6, 1.9), vox: wave(48, 1.1) };
      // sung vowels (AU.sing): each run builds its own formant bank from AU.FORM (so a soprano's first formant can
      // follow her pitch), feeding one shared voice bus: dry to the output plus a room (convolution reverb).
      this.voxBus = c.createGain(); this.voxBus.connect(this.out);
      // Lissajous scope taps (SCOPE): two analysers, x = the bass voice's real signal, y = all the other voices'
      // summed, both dry (the shared room would mix them). An analyser is only guaranteed to run when something
      // pulls it, so each feeds a silent gain into the destination.
      this.scopeX = c.createAnalyser(); this.scopeY = c.createAnalyser();
      const mute0 = c.createGain(); mute0.gain.value = 0; mute0.connect(c.destination);
      for (const a of [this.scopeX, this.scopeY]) { a.fftSize = 2048; a.connect(mute0) }
      // the room: a generated impulse response, no file to download. Stereo noise with an exponential decay
      // (RT60 = ROOM.rt), a short pre-delay, and a one-pole low-pass that closes as the tail goes on, since high
      // frequencies die first in a stone room. Two independent channels give width.
      const R = this.ROOM, sr = c.sampleRate, len = Math.ceil(sr * (R.rt * 1.15 + R.pre));
      const ir = c.createBuffer(2, len, sr), pre = Math.round(R.pre * sr);
      for (let ch = 0; ch < 2; ch++) {
        const d = ir.getChannelData(ch); let y = 0, e = 0;
        for (let i = pre; i < len; i++) {
          const t = (i - pre) / sr, k = 0.85 * Math.exp(-t / (R.rt * 0.35)) + 0.06;
          y += k * ((Math.random() * 2 - 1) - y);
          d[i] = y * Math.exp(-6.91 * t / R.rt); e += d[i] * d[i];
        }
        const nrm = 1 / Math.sqrt(e); for (let i = pre; i < len; i++) d[i] *= nrm;
      }
      // the room is fed AFTER the compressor and returns after it too: a compressor in front of a reverb tail
      // releases when the singers cut off and swells the tail (Izzy heard it). revSend is opened by play() for sung
      // playback only, so plain tones and the steel game stay dry.
      const conv = c.createConvolver(); conv.normalize = false; conv.buffer = ir;
      this.revSend = c.createGain(); this.revSend.gain.value = 0;
      const wet = c.createGain(); wet.gain.value = R.wet;
      comp.connect(this.revSend); this.revSend.connect(conv); conv.connect(wet); wet.connect(this.expr);
      // breath: 2 s of white noise, looped, shared by every run
      const nb = c.createBuffer(1, sr * 2, sr), nd = nb.getChannelData(0);
      for (let i = 0; i < nd.length; i++) nd[i] = Math.random() * 2 - 1;
      this.noise = nb;
    } catch (e) {
      // say why (it used to fail silently, which hid a Firefox-only problem on 2026-12-14)
      console.error('[Sales Panel] audio setup failed:', e && e.name, e && e.message, e && e.stack);
      this.setupError = e; this.ctx = null;
    }
  },
  // Phones suspend a page's audio when you switch apps, lock the screen or another app plays
  // ('suspended', or 'interrupted' on iOS). Wake it on every use; if it stays stuck, start a
  // fresh one so the next tap plays without a reload.
  get() {
    if (this.ctx && this.ctx.state === 'closed') this.ctx = null;
    if (!this.ctx) this.build();
    const c = this.ctx;
    if (!c) {
      // no Web Audio at all (a privacy add-on or setting can hide it per site): say so once instead of failing silently
      if (!(window.AudioContext || window.webkitAudioContext) && !this.warned && typeof toast === 'function') {
        this.warned = true; toast('This browser is blocking audio for this page (Web Audio is turned off, often by a privacy add-on).', 6000);
      }
      return null;
    }
    if (c.state !== 'running') {
      try { c.resume().catch(() => { }) } catch (e) { }
      clearTimeout(this.stuck);
      this.stuck = setTimeout(() => { if (this.ctx === c && c.state !== 'running') { try { c.close() } catch (e) { } this.ctx = null } }, 500);
    }
    return c;
  },
  // Pythagorean pitch (the anchor for the bass): a spelled note sits k pure fifths (3/2) from the final/tonic on the
  // line of fifths (F C G D A E B, sharps +7, flats -7), folded into the octave nearest its
  // equal-tempered pitch. So G# and Ab differ, major thirds are 81/64, fifths are pure.
  key: { letter: 0, acc: 0 },
  setKey(letter, acc = 0) { this.key = { letter, acc } },
  hz(n) {
    const FIFTH = [0, 2, 4, -1, 1, 3, 5]; // C D E F G A B on the line of fifths
    const L = ((n.d % 7) + 7) % 7, K = this.key;
    const k = (FIFTH[L] + 7 * n.a) - (FIFTH[K.letter] + 7 * K.acc);
    const ref = 440 * Math.pow(2, (60 + [0, 2, 4, 5, 7, 9, 11][K.letter] + K.acc - 69) / 12); // the final near middle C
    const et = 440 * Math.pow(2, (CPT.midi(n) - 69) / 12);
    const r = Math.pow(3, k), oct = Math.round(Math.log2(ref * r / et));
    return ref * r / Math.pow(2, oct);
  },
  // tuning (Settings): 'choir' = least-squares choir (default, Izzy 2026-12-14), 'equal' = equal temperament,
  // 'just' = adaptive just intonation, 'pyth' = Pythagorean
  tuning() { return (typeof S !== 'undefined' && S.tuning) || 'choir' },
  // a lone note: equal temperament, or the key's Pythagorean pitch (the anchor just intonation builds on)
  base(n) { return this.tuning() === 'equal' ? 440 * Math.pow(2, (CPT.midi(n) - 69) / 12) : this.hz(n) },
  // the pure (5-limit) ratio of the interval from lo up to hi, by its spelling
  JI: { '0,0': 1, '0,1': 25 / 24, '0,-1': 24 / 25, '1,1': 16 / 15, '1,2': 9 / 8, '1,3': 75 / 64, '2,3': 6 / 5, '2,4': 5 / 4, '3,4': 32 / 25, '3,5': 4 / 3, '3,6': 45 / 32,
    '4,6': 64 / 45, '4,7': 3 / 2, '4,8': 25 / 16, '5,8': 8 / 5, '5,9': 5 / 3, '6,9': 128 / 75, '6,10': 16 / 9, '6,11': 15 / 8 },
  ratio(lo, hi) {
    const dd = hi.d - lo.d, dm = CPT.midi(hi) - CPT.midi(lo);
    if (dd < 0) return 1 / this.ratio(hi, lo);
    const oct = Math.floor(dd / 7), r = this.JI[`${dd - 7 * oct},${dm - 12 * oct}`];
    return (r || Math.pow(2, (dm - 12 * oct) / 12)) * Math.pow(2, oct);
  },
  // adaptive just intonation: the bass keeps the key's pure-fifth (Pythagorean) pitch; every other note is
  // tuned pure against the lowest note sounding when it starts. Held notes keep their pitch. Items:
  // { n, a, b } = note, onset and end (in eighths).
  freqs(list) {
    const f = list.map(x => this.base(x.n));
    if (this.tuning() === 'choir') return this.choir(list);
    if (this.tuning() !== 'just') return f;
    const mid = list.map(x => CPT.midi(x.n));
    const ord = list.map((x, i) => i).sort((i, j) => list[i].a - list[j].a || mid[i] - mid[j]);
    const done = [];
    for (const i of ord) {
      let lo = -1;
      for (const j of done) if (list[j].a <= list[i].a && list[i].a < list[j].b && (lo < 0 || mid[j] < mid[lo])) lo = j;
      if (lo >= 0 && mid[lo] <= mid[i]) f[i] = f[lo] * this.ratio(list[lo].n, list[i].n);
      done.push(i);
    }
    return f;
  },
  // choir tuning, in two steps.
  // 1. A floating solve of the whole passage, as a choir balances its pulls. Every note gets an unknown offset
  //    (cents from equal temperament) and one weighted equation per relationship:
  //      vertical  simultaneous notes want their pure ratio (weight: consonance x overlap time)
  //      melodic   consecutive notes of one voice lean toward the Pythagorean step (mel). With no melodic pull the
  //                comma lands in odd steps (161c whole tones, which Izzy disliked); mel = 0.1 keeps every step within
  //                ~10-14c of a real size (just or Pythagorean) for chords ~1-4c off pure on average. Dissonances get
  //                no target (other = 0). A repeated note stays put (hold, strong), which is what forces real drift.
  //      anchor    only the opening bass is pinned (to the key's pitch), so commas pile up as drift, like a real choir
  //    All equations are linear in cents: weighted least squares, solved by conjugate gradient (sparse, ~ms).
  // 2. Drift correction: d = how far the last sonority's bass landed from the key's pitch. play() sends every
  //    oscillator's detune through one shared bend that ramps linearly from 0 to -d between the first and last
  //    onsets. Everything sounding moves together, so every instant keeps the solver's pure ratios, and the
  //    end comes home. Returns freqs with .bend = { a0, a1, d } (eighths, cents).
  // Items need { n, a, b, v }: note, onset, end (eighths) and voice. Tune the weights in AU.CH.
  CH: { vert: 1, mel: 0.1, hold: 6, anchor: 4, free: 1e-4,
    cons: { '0,0': 1, '4,7': 1, '3,5': 0.7, '2,3': 0.8, '2,4': 0.8, '5,8': 0.8, '5,9': 0.8 }, other: 0 },
  choir(list) {
    const n = list.length, K = this.CH, mid = list.map(x => CPT.midi(x.n)), et = mid.map(m => 100 * (m - 69));
    const ref = list.map((x, i) => 1200 * Math.log2(this.hz(x.n) / 440) - et[i]); // key pitch, cents from ET
    if (n < 2) return list.map((x, i) => 440 * Math.pow(2, (et[i] + ref[i]) / 1200));
    const ei = [], ej = [], ew = [], diag = new Float64Array(n), b = new Float64Array(n);
    const edge = (i, j, d, w) => { ei.push(i); ej.push(j); ew.push(w); diag[i] += w; diag[j] += w; b[j] += w * d; b[i] -= w * d };
    const ord = list.map((x, i) => i).sort((i, j) => list[i].a - list[j].a || mid[i] - mid[j]);
    // vertical: every pair that sounds together
    for (let p = 0; p < n; p++) {
      const i = ord[p];
      for (let q = p + 1; q < n; q++) {
        const j = ord[q]; if (list[j].a >= list[i].b) break;
        const ov = Math.min(list[i].b, list[j].b) - list[j].a; if (ov <= 0) continue;
        const [lo, hi] = mid[i] <= mid[j] ? [i, j] : [j, i];
        const dd = (((list[hi].n.d - list[lo].n.d) % 7) + 7) % 7, dm = (((mid[hi] - mid[lo]) % 12) + 12) % 12;
        const c = K.cons[`${dd},${dm}`] || K.other, T = 1200 * Math.log2(this.ratio(list[lo].n, list[hi].n));
        edge(lo, hi, T - (et[hi] - et[lo]), K.vert * c * Math.min(2, Math.max(0.25, ov / 4)));
      }
    }
    // melodic: consecutive notes of each voice
    const byV = new Map();
    for (const i of ord) { const v = list[i].v == null ? 0 : list[i].v; if (!byV.has(v)) byV.set(v, []); byV.get(v).push(i) }
    for (const ch of byV.values()) for (let k = 1; k < ch.length; k++) {
      const i = ch[k - 1], j = ch[k];
      // a repeated note is held steady (a choir keeps common tones still), other steps lean Pythagorean
      edge(i, j, ref[j] - ref[i], mid[i] === mid[j] && list[i].n.d === list[j].n.d ? K.hold : K.mel);
    }
    // the lowest note of the first and of the last sonority
    const a0 = list[ord[0]].a, a1 = list[ord[n - 1]].a;
    const low = a => { let k = -1; for (let i = 0; i < n; i++) if (list[i].a <= a && a < list[i].b && (k < 0 || mid[i] < mid[k])) k = i; return k };
    const f0 = low(a0), f1 = low(a1);
    // anchor the opening bass hard, everything else only enough to keep the system solvable
    for (let i = 0; i < n; i++) { const w = i === f0 ? K.anchor : K.free; diag[i] += w; b[i] += w * ref[i] }
    // conjugate gradient with a Jacobi preconditioner (diag = edge weights + anchor, so the Laplacian is exact)
    const mul = (x, y) => { for (let i = 0; i < n; i++) y[i] = diag[i] * x[i]; for (let e = 0; e < ei.length; e++) { y[ei[e]] -= ew[e] * x[ej[e]]; y[ej[e]] -= ew[e] * x[ei[e]] } };
    const x = new Float64Array(n), r = Float64Array.from(b), z = r.map((v, i) => v / diag[i]), pp = Float64Array.from(z), Ap = new Float64Array(n);
    let rz = 0; for (let i = 0; i < n; i++) rz += r[i] * z[i];
    for (let it = 0; it < 600 && rz > 1e-12; it++) {
      mul(pp, Ap); let pAp = 0; for (let i = 0; i < n; i++) pAp += pp[i] * Ap[i];
      const al = rz / pAp; let rz2 = 0;
      for (let i = 0; i < n; i++) { x[i] += al * pp[i]; r[i] -= al * Ap[i]; z[i] = r[i] / diag[i]; rz2 += r[i] * z[i] }
      const be = rz2 / rz; rz = rz2; for (let i = 0; i < n; i++) pp[i] = z[i] + be * pp[i];
    }
    const f = list.map((_, i) => 440 * Math.pow(2, (et[i] + x[i]) / 1200));
    if (f0 >= 0 && f1 >= 0 && a1 > a0) f.bend = { a0, a1, d: (x[f1] - ref[f1]) - (x[f0] - ref[f0]) };
    return f;
  },
  // schedule a whole passage at once, so each note can be tuned against what sounds with it.
  // Items: { n, a, b, v, t, dur, type, vol, mute, cont } (a, b in eighths; t, dur in seconds). Callers pass the
  // WHOLE passage even when playing from a bar, so a bar always tunes the same: notes before the start come
  // with mute (tuned, not played); a tied note carried into the start comes with cont (plays its parent's pitch).
  // the ending: a ritardando into the final note and a fermata on it (and the opening note held a touch long, R.open). Time is warped on the eighth-note axis:
  // local tempo factor k(a) = 1 + slow*u^2 over the last `len` eighths before the final onset (u: 0 -> 1), then the
  // final note's slot is stretched by (1 + slow) * fermata. W(a) = seconds at eighth a (closed form of the integral).
  RIT: { len: 12, slow: 0.4, fermata: 1.5, open: 0.2 },
  warp(list) {
    let p = list[0], q = list[0], a1 = -Infinity, end = -Infinity;
    for (const x of list) { if (x.a < p.a) p = x; if (x.a > q.a) q = x; a1 = Math.max(a1, x.a); end = Math.max(end, x.b) }
    const rate = q.a > p.a ? (q.t - p.t) / (q.a - p.a) : 0.2, aS = p.a - p.t / rate, R = this.RIT;
    const L = Math.max(0, Math.min(R.len, a1 - p.a)), aR = a1 - L;
    // the opening: the first sonority's slot (up to the next onset) is held a touch long (R.open), a breath to settle
    let a0n = Infinity; for (const x of list) if (x.a > p.a && x.a < a0n) a0n = x.a;
    const Lf = a0n < Infinity && a0n < aR + 1e-9 ? a0n - p.a : 0;
    const W = a => {
      let w = a + R.open * Math.min(Math.max(a - p.a, 0), Lf);
      if (a > aR && L > 0) { const u = (Math.min(a, a1) - aR) / L; w += R.slow * L * u * u * u / 3 }
      if (a > a1) w += ((1 + R.slow) * R.fermata - 1) * (a - a1);
      return rate * w;
    };
    const W0 = W(aS), total = W(end) - W0;
    // seconds since Play -> eighths (for the playhead); after the fermata, time runs on at the plain rate
    const at = sec => {
      if (sec >= total) return end + (sec - total) / rate;
      let lo = aS, hi = end; for (let k = 0; k < 40; k++) { const m = (lo + hi) / 2; if (W(m) - W0 < sec) lo = m; else hi = m }
      return lo;
    };
    return { W: a => W(a) - W0, rate, aS, end, total, at };
  },
  play(list0) {
    // re-time the passage for the ritardando and fermata (durations keep each note's articulation gap)
    const tw = this.timing = this.warp(list0);
    const list = list0.map(x => {
      const slot = (x.b - x.a) * tw.rate, art = slot > 0 ? x.dur / slot : 0.95, fin = x.b >= tw.end;
      return Object.assign({}, x, { t: tw.W(x.a), dur: (tw.W(x.b) - tw.W(x.a)) * (fin ? 1 : art), fin, src: x });
    });
    const core = list.filter(x => !x.cont), f = this.freqs(core);
    const hz = list.map(x => {
      if (!x.cont) return f[core.indexOf(x)];
      const k = core.findIndex(y => y.v === x.v && y.a <= x.a && x.a < y.b);
      return k >= 0 ? f[k] : this.base(x.n);
    });
    // scope routing (Izzy): at every onset, the LOWEST WRITTEN pitch sounding goes to x and every other voice to y,
    // so with the bass still unwritten the tenor is x against the alto and soprano. Each voice gets a tap that splits
    // into an x gain and a y gain, switched at the onsets. What feeds a tap is the voice's silent sine twin (sing/tone).
    this.taps = new Map();
    if (this.get() && this.scopeX) {
      const c0 = this.ctx.currentTime, snd = list.map((x, i) => i).filter(i => !list[i].mute);
      for (const i of snd) {
        const v = list[i].v; if (this.taps.has(v)) continue;
        const tin = this.ctx.createGain(), gx = this.ctx.createGain(), gy = this.ctx.createGain();
        tin.connect(gx); tin.connect(gy);
        gx.gain.value = 0; gy.gain.value = 1; this.taps.set(v, { i: tin, gx, gy });
        gx.connect(this.scopeX); gy.connect(this.scopeY);
      }
      const ons = [...new Set(snd.map(i => list[i].a))].sort((a, b) => a - b);
      for (const a of ons) {
        const now = snd.filter(i => list[i].a <= a && a < list[i].b);
        if (!now.length) continue;
        const lo = now.reduce((m, i) => hz[i] < hz[m] ? i : m), at = c0 + Math.max(0, list[snd.find(i => list[i].a === a)].t);
        for (const [v, q] of this.taps) { const isX = v === list[lo].v; q.gx.gain.setValueAtTime(isX ? 1 : 0, at); q.gy.gain.setValueAtTime(isX ? 0 : 1, at) }
      }
    }
    const c = this.get(), B = f.bend; let bus = null;
    if (c && B && Math.abs(B.d) > 0.05 && c.createConstantSource) {
      // the bend runs on the passage's (warped) clock: tw.W(a) = seconds after Play at which eighth a sounds
      const aS = tw.aS, bendAt = a => -B.d * Math.min(1, Math.max(0, (a - B.a0) / (B.a1 - B.a0)));
      const now = c.currentTime, end = Math.max(...list.map(x => x.t + x.dur));
      bus = c.createConstantSource(); bus.offset.setValueAtTime(bendAt(aS), now);
      if (aS < B.a0) bus.offset.setValueAtTime(0, now + tw.W(B.a0));
      if (aS < B.a1) bus.offset.linearRampToValueAtTime(bendAt(B.a1), now + tw.W(B.a1));
      bus.start(now); bus.stop(now + end + 1);
    }
    // the fermata's crescendo rides on expr (after the compressor): settle ~4 dB under, swell back to full at the cutoff
    if (c && this.expr) {
      const E = this.expr.gain, now = c.currentTime; E.cancelScheduledValues(now); E.setValueAtTime(1, now);
      const fins = list.filter(x => x.fin && !x.mute);
      if (fins.length) {
        const ft = now + Math.min(...fins.map(x => x.t)), te = now + Math.max(...fins.map(x => x.t + x.dur)), fd = te - ft;
        E.setValueAtTime(1, ft); E.linearRampToValueAtTime(0.66, ft + Math.min(0.35, 0.15 * fd)); E.linearRampToValueAtTime(1, te);
        E.setValueAtTime(1, te + 0.3);
      }
    }
    // a final sonority with no third in it (unisons, fifths, octaves only), in any number of voices, is held straight,
    // with no vibrato (Izzy; first for two voices, then 3 and 4): a bare open sonority shimmers on its own.
    // "A third" = any pair of final notes a third or sixth apart (the sixth is the third inverted)
    const fins = list.filter(x => x.fin && !x.mute), fm = fins.map(x => CPT.midi(x.n));
    let third = false;
    for (let i = 0; i < fm.length; i++) for (let j = i + 1; j < fm.length; j++) if ([3, 4, 8, 9].includes(Math.abs(fm[i] - fm[j]) % 12)) third = true;
    this.straightEnd = fins.length >= 2 && !third;
    if (c && this.revSend) this.revSend.gain.setValueAtTime(this.voices() ? 1 : 0, c.currentTime);
    const out = this.voices() && this.voxBus ? this.sing(list, hz, bus)
      : list.map((x, i) => x.mute ? null : this.tone(hz[i], x.t, x.dur, x.type, x.vol, true, bus, this.tap(x.v)));
    if (bus) out.push(bus);
    return out;
  },
  // the scope tap a voice feeds (play() switches it between x and y at every onset)
  tap(v) { const q = this.taps && this.taps.get(v); return q ? q.i : null },
  // Settings → Counterpoint sound: 'voices' (default, sung) or 'plain' (the old tones)
  voices() { return !(typeof S !== 'undefined' && S.voice === 'plain') },
  // sung playback. Each voice's legato run is ONE oscillator (a singer doesn't restart the tone per note), so:
  //   portamento  pitch glides into each new note, straddling the beat (40% before, 60% after). Measured sung
  //               transitions run ~130-170 ms (Saitou-style F0 studies, ICPhS 1995); ours are shorter (VX.glide)
  //               and never more than a quarter of the shorter note, since these are exercises, not lieder.
  //   vibrato     a per-voice LFO on detune (rate 4.9-5.5 Hz: choral singers measured ~5.1 Hz, slower than solo,
  //               Mann 2014). Choral singers start notes straight and let vibrato in later (vibrato over ~62% of
  //               the note in choir vs 78% solo), and blend wants it narrow: ±VX.depth cents, fading in from 38%
  //               of each note (and never sooner than 0.22 s), out before the next transition, none on short notes.
  //   envelope    soft 60 ms onset, a small swell toward the middle of each note, a slight dip to re-articulate a
  //               new note (deeper for a repeated pitch), 70 ms release at the end of the run.
  //   vowel       a formant bank per run (AU.FORM, five formants; a soprano's F1 follows her pitch)
  //   brightness  a low-pass whose cutoff follows the level envelope (AU.BR): louder = brighter, as voices are
  //   breath      vowel-shaped noise: a faint stream under the tone, no "h" attacks
  //   room        everything goes to AU.voxBus: dry plus a generated cathedral-ish reverb (AU.ROOM)
  //   No random pitch wander or extra detuned singers (Izzy: the choir tuning stays exactly as solved).
  // Every oscillator's detune also takes the choir bend (bus), so drift correction still moves everything together.
  // output stage: gain after the compressor, and the final limiter (limit: false only for measuring)
  // post was 2.0: that pushed peaks to ~1.5 and kept the limiter distorting about a fifth of the time (Izzy heard it)
  OUT: { in: 1.6, post: 1.3, limit: true, knee: 0.85, comp: { threshold: -24, knee: 12, ratio: 3, attack: 0.02, release: 0.3 } },
  VX: { glide: 0.11, depth: 17, rate: [4.9, 5.5] },
  // vowel "ah": F1-F3 are Peterson & Barney's (1952) averages (men's below middle C, women's above); F4/F5 are typical
  // upper formants (not from that study), quieter, and add the "voice" shimmer above 3 kHz a plain filter lacks.
  // [frequency, gain]. A soprano's F1 rises to follow her pitch once it climbs past it (formant tuning).
  FORM: { lo: [[730, 1], [1090, 0.5], [2440, 0.18], [3350, 0.08], [4200, 0.04]],
          hi: [[850, 1], [1220, 0.5], [2810, 0.18], [3900, 0.08], [4750, 0.04]] },
  ROOM: { rt: 2.1, pre: 0.022, wet: 0.14 }, // wet 0.24 -> 0.14 (Izzy: dial it back)
  // brightness follows loudness: a low-pass on the source, cutoff = BR.base * (level/vol)^BR.k (louder = brighter)
  BR: { lo: 2300, hi: 3100, k: 1.3, min: 500 },
  // breath: noise through the same vowel, a faint stream under the tone (no "h" attacks: Izzy)
  BREATH: { steady: 0.07 },
  sing(list, hz, bus) {
    const c = this.get(); if (!c) return [];
    const now = c.currentTime, V = this.VX, out = [];
    const byV = new Map();
    list.forEach((x, i) => { if (x.mute) return; const k = x.v == null ? 0 : x.v; if (!byV.has(k)) byV.set(k, []); byV.get(k).push(i) });
    let vi = 0;
    for (const ix of byV.values()) {
      ix.sort((i, j) => list[i].t - list[j].t);
      const rate = V.rate[0] + (V.rate[1] - V.rate[0]) * ((vi++ * 0.37 + Math.random() * 0.3) % 1);
      // split into legato runs: the next note starts where this one's slot ends
      const runs = []; let cur = [];
      for (const i of ix) {
        const p = cur[cur.length - 1];
        if (p != null && list[i].a > list[p].b + 1e-6) { runs.push(cur); cur = [] }
        cur.push(i);
      }
      if (cur.length) runs.push(cur);
      for (const run of runs) {
        const x0 = list[run[0]], last = list[run[run.length - 1]];
        const mids = run.map(i => CPT.midi(list[i].n)).sort((a, b) => a - b), reg = mids[mids.length >> 1] < 60 ? 'lo' : 'hi';
        // the chain: source -> g (level) -> lp (brightness, follows level) -> this run's "ah" formant bank -> voice bus
        //            breath noise -> hp -> bg (its own envelope) -> the same formant bank, so the breath is vowel-shaped
        const F = this.FORM[reg], bank = c.createGain(), sum = c.createGain(); sum.gain.value = 2.9; sum.connect(this.voxBus);
        let f1 = null;
        for (const [fhz, amp] of F) {
          const bp = c.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = fhz; bp.Q.value = fhz / (60 + fhz * 0.04);
          const fg = c.createGain(); fg.gain.value = amp; bank.connect(bp); bp.connect(fg); fg.connect(sum);
          if (!f1) f1 = bp;
        }
        // a little of the source below the formants keeps the low harmonics (and the pitch) solid
        const lowp = c.createBiquadFilter(); lowp.type = 'lowpass'; lowp.frequency.value = 500; const dg = c.createGain(); dg.gain.value = 0.12;
        bank.connect(lowp); lowp.connect(dg); dg.connect(sum);
        const o = c.createOscillator(), g = c.createGain(), lp = c.createBiquadFilter(), lfo = c.createOscillator(), dep = c.createGain();
        lp.type = 'lowpass'; lp.Q.value = 0.5;
        o.setPeriodicWave(this.waves.vox); o.connect(g); g.connect(lp); lp.connect(bank);
        lfo.type = 'sine'; lfo.frequency.value = rate; lfo.connect(dep); dep.connect(o.detune); dep.gain.value = 0;
        if (bus) bus.connect(o.detune);
        // the scope's twin (Izzy): a pure sine, never heard, with exactly this singer's pitch moves (the same
        // frequency automation, vibrato and choir bend) but no vowel, breath or room, feeding only the scope tap
        const tp = this.tap(x0.v), os = tp ? c.createOscillator() : null, gs = os ? c.createGain() : null;
        if (os) { os.type = 'sine'; dep.connect(os.detune); if (bus) bus.connect(os.detune); os.connect(gs); gs.connect(tp) }
        const FQ = (m, v, t) => { o.frequency[m](v, t); if (os) os.frequency[m](v, t) };
        const vol = (x0.vol || 0.12) * 1.0, T = i => now + list[i].t;
        // level envelope: every point moves the gain and the brightness together (louder = brighter, like a voice)
        const B = this.BR, base = B[reg], fc = v => Math.max(B.min, base * Math.pow(Math.max(v, 0) / vol, B.k));
        const env = (v, t, set) => {
          if (set) { g.gain.setValueAtTime(v, t); lp.frequency.setValueAtTime(fc(v), t) }
          else { g.gain.linearRampToValueAtTime(v, t); lp.frequency.linearRampToValueAtTime(fc(v), t) }
        };
        // breath: a looped noise source with its own envelope (a faint stream under the tone)
        const nz = c.createBufferSource(), hp = c.createBiquadFilter(), bg = c.createGain(), BR = this.BREATH;
        nz.buffer = this.noise; nz.loop = true; hp.type = 'highpass'; hp.frequency.value = 700;
        nz.connect(hp); hp.connect(bg); bg.connect(bank);
        // slot of note k: from its start to the next note's start (or its own duration for the last one)
        const end = k => k + 1 < run.length ? T(run[k + 1]) : T(run[k]) + list[run[k]].dur;
        const t0 = T(run[0]);
        FQ('setValueAtTime', hz[run[0]], t0);
        if (gs) { gs.gain.setValueAtTime(0, t0); gs.gain.linearRampToValueAtTime(1, t0 + 0.06) }
        env(0, t0, true); env(vol * 0.8, t0 + 0.06);
        // no breath attack (Izzy): the breath only lives inside the tone, fading in with it
        bg.gain.setValueAtTime(0, t0); bg.gain.linearRampToValueAtTime(vol * BR.steady, t0 + 0.06);
        // formant tuning: a high voice's F1 rises with her pitch once the pitch passes it (1.08 x f0)
        const tuneF1 = (f, t) => { if (reg === 'hi') f1.frequency.setValueAtTime(Math.max(F[0][0], f * 1.08), t) };
        tuneF1(hz[run[0]], t0);
        dep.gain.setValueAtTime(0, t0);
        for (let k = 0; k < run.length; k++) {
          const i = run[k], s0 = T(i), s1 = end(k), d = s1 - s0;
          if (k > 0) {
            const p = run[k - 1], pd = s0 - T(p), same = Math.abs(1200 * Math.log2(hz[i] / hz[p])) < 3;
            // re-articulate: a slight dip (a repeated pitch needs a clearer one, like a new syllable)
            env(vol * 0.85, s0); env(vol * (same ? 0.4 : 0.68), s0 + 0.03); env(vol * 0.82, s0 + 0.09);
            if (!same) {
              const gl = Math.min(V.glide * (hz[i] > hz[p] ? 1.15 : 0.9), 0.25 * Math.min(pd, d));
              FQ('setValueAtTime', hz[p], s0 - 0.4 * gl);
              FQ('exponentialRampToValueAtTime', hz[i], s0 + 0.6 * gl);
            }
            tuneF1(hz[i], s0);
          }
          // swell toward the middle of the note, ease off toward its end (the fermata does its own swell below)
          const fin = list[i].fin && k === run.length - 1;
          if (d > 0.3 && !fin) { env(vol, s0 + 0.45 * d); env(vol * 0.88, s1 - 0.04) }
          // vibrato: only on notes long enough to carry it
          if (d >= 0.55 && !(fin && this.straightEnd)) {
            const on = s0 + Math.max(0.22, 0.38 * d), full = Math.min(on + 0.3, s1 - 0.12), off = s1 - 0.08;
            if (full > on) {
              const D = V.depth * (0.85 + Math.random() * 0.3);
              dep.gain.setValueAtTime(0, on); dep.gain.linearRampToValueAtTime(D, full);
              // the fermata's vibrato opens up a little with its crescendo and rides through the cutoff
              if (fin) dep.gain.linearRampToValueAtTime(D * 1.35, s1);
              else { dep.gain.setValueAtTime(D, Math.max(full, off - 0.06)); dep.gain.linearRampToValueAtTime(0, off) }
            }
          }
        }
        const tEnd = end(run.length - 1);
        if (last.fin) {
          // the fermata swells into a clean cutoff (Izzy): the crescendo itself is on AU.expr (see play()); here just a
          // little more voice into the cutoff, then a short release
          const ft = T(run[run.length - 1]), fd = tEnd - ft;
          // (the crescendo also opens the tone up: brighter into the cutoff, as a real swell does)
          env(vol * 0.85, ft + 0.25 * fd); g.gain.linearRampToValueAtTime(vol * 1.1, tEnd);
          lp.frequency.linearRampToValueAtTime(fc(vol * 1.45), tEnd);
          env(0, tEnd + 0.09);
        } else { env(vol * 0.8, tEnd - 0.02); env(0, tEnd + 0.07) }
        bg.gain.setTargetAtTime(0, tEnd, 0.03);
        o.start(t0); lfo.start(t0); nz.start(t0, Math.random() * 1.5); o.stop(tEnd + 0.15); lfo.stop(tEnd + 0.15); nz.stop(tEnd + 0.2);
        out.push(o, lfo, nz);
        if (os) { gs.gain.setValueAtTime(1, tEnd); gs.gain.linearRampToValueAtTime(0, tEnd + 0.07); os.start(t0); os.stop(tEnd + 0.15); out.push(os) }
      }
    }
    return out;
  },
  // reset the expression gain (Stop in the middle of a fermata must not leave everything quieter)
  // also closes the reverb send (only its input: a tail already ringing finishes), so later tones stay dry
  calm() {
    const c = this.ctx; if (!c || !this.expr) return;
    this.expr.gain.cancelScheduledValues(c.currentTime); this.expr.gain.setValueAtTime(1, c.currentTime);
    if (this.revSend) this.revSend.gain.setValueAtTime(0, c.currentTime);
  },
  note(n, t, dur, type, vol) {
    this.calm();
    if (this.voices() && this.get() && this.voxBus) return this.sing([{ n, v: 0, a: 0, b: 1, t, dur, type, vol }], [this.base(n)], null)[0];
    return this.tone(this.base(n), t, dur, type, vol, true);
  },
  tone(m, t, dur, type = 'triangle', vol = 0.16, isHz = false, bus = null, tap = null) {
    const c = this.get(); if (!c) return;
    const o = c.createOscillator(), g = c.createGain(), f = isHz ? m : 440 * Math.pow(2, (m - 69) / 12);
    // 'triangle' (your notes) and 'sine' (given notes) use the custom timbres
    const w = this.waves && (type === 'triangle' ? this.waves.bright : type === 'sine' ? this.waves.warm : null);
    if (w) o.setPeriodicWave(w); else o.type = type;
    o.frequency.value = f; if (bus) bus.connect(o.detune); o.connect(g); g.connect(this.out || c.destination);
    const t0 = c.currentTime + t;
    // the scope's silent sine twin (same pitch, same bend, same on/off)
    if (tap) {
      const os = c.createOscillator(), gs = c.createGain(); os.type = 'sine'; os.frequency.value = f; if (bus) bus.connect(os.detune);
      os.connect(gs); gs.connect(tap); gs.gain.setValueAtTime(0, t0); gs.gain.linearRampToValueAtTime(1, t0 + 0.012);
      gs.gain.setTargetAtTime(0, t0 + Math.max(0.05, dur - 0.06), 0.03); os.start(t0); os.stop(t0 + dur + 0.3);
      o.addEventListener('ended', () => { try { os.stop() } catch (e) { } });
    }
    g.gain.setValueAtTime(0, t0); g.gain.linearRampToValueAtTime(vol, t0 + 0.012);
    g.gain.setTargetAtTime(vol * 0.55, t0 + 0.05, 0.25); g.gain.setTargetAtTime(0, t0 + Math.max(0.05, dur - 0.06), 0.03);
    o.start(t0); o.stop(t0 + dur + 0.3);
    return o;
  },
};
for (const ev of ['pointerdown', 'keydown', 'touchend']) document.addEventListener(ev, () => { if (AU.ctx && AU.ctx.state !== 'running') AU.get() }, { capture: true, passive: true });
document.addEventListener('visibilitychange', () => { if (!document.hidden && AU.ctx && AU.ctx.state !== 'running') { try { AU.ctx.resume().catch(() => { }) } catch (e) { } } });
// hand-drawn keypad icons (24x24, currentColor)
const ICON = (() => {
  const svg = b => `<svg viewBox="0 0 24 24" width="26" height="26" aria-hidden="true">${b}</svg>`;
  const head = fill => `<ellipse cx="9" cy="17.5" rx="4.6" ry="3.3" transform="rotate(-22 9 17.5)" ${fill ? 'fill="currentColor"' : 'fill="none" stroke="currentColor" stroke-width="1.9"'}/>`;
  const stem = '<path d="M13.2 16.4V3.2" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/>';
  return {
    whole: svg('<ellipse cx="12" cy="14" rx="6" ry="4.2" fill="none" stroke="currentColor" stroke-width="2.2"/>'),
    half: svg(head(false) + stem),
    quarter: svg(head(true) + stem),
    dot: svg('<ellipse cx="9" cy="17.5" rx="4.6" ry="3.3" transform="rotate(-22 9 17.5)" fill="none" stroke="currentColor" stroke-width="1.4" opacity=".45"/><circle cx="18.2" cy="17" r="2.4" fill="currentColor"/>'),
    eighth: svg(head(true) + stem + '<path d="M13.2 3.2c.4 3 4.8 4.4 4.6 8.6-.1 1.4-.6 2.4-1.2 3.2.4-3.4-1.6-5.4-3.4-6" fill="currentColor"/>'),
    halfRest: svg('<path d="M4 13.5h16" stroke="currentColor" stroke-width="1.2" opacity=".55"/><rect x="7.2" y="9.4" width="9.6" height="4.1" rx=".6" fill="currentColor"/>'),
    eighthRest: svg('<circle cx="9.2" cy="8.6" r="2.3" fill="currentColor"/><path d="M15.4 8.2 10.6 21.4M15.4 8.2c-2.4 2.6-5.4 2.6-6.4.2" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>'),
    quarterRest: svg('<path d="M10.2 2.6l5.3 5.6-3.4 3.9 4.4 5.1c-2.9-1.2-5.3-.3-3.3 3.9-3.9-2.3-4.6-6.4-.3-5.9L8.3 10l3.4-3.6z" fill="currentColor"/>'),
    tie: svg('<path d="M3 9.5c4 7 14 7 18 0-4.6 4.6-13.4 4.6-18 0z" fill="currentColor" stroke="currentColor" stroke-width="1" stroke-linejoin="round"/>'),
    sharp: svg('<path d="M9.6 2.5v19M14.4 2.5v19" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/><path d="M5.5 9.6 18.5 7v3.1L5.5 12.7zM5.5 15.6 18.5 13v3.1L5.5 18.7z" fill="currentColor"/>'),
    flat: svg('<path d="M8.4 2v19.4" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/><path d="M8.4 21.4c3.6-1.9 7.6-4.6 7.4-8-.2-2.9-3.9-3.1-7.4-.4" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linejoin="round"/>'),
    natural: svg('<path d="M8.6 2v14.6M15.4 7.4V22" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/><path d="M8.6 8.6 15.4 7v3.2l-6.8 1.6zM8.6 14.8l6.8-1.6v3.2l-6.8 1.6z" fill="currentColor"/>'),
    // staff rests, in staff spaces (the path is drawn on the same 24 grid)
    qrestPath: 'M10.2 2.6l5.3 5.6-3.4 3.9 4.4 5.1c-2.9-1.2-5.3-.3-3.3 3.9-3.9-2.3-4.6-6.4-.3-5.9L8.3 10l3.4-3.6z',
    erestPath: 'M15.4 8.2 10.6 21.4M15.4 8.2c-2.4 2.6-5.4 2.6-6.4.2',
  };
})();
// after a solve, the main Next lights up (the verdict no longer carries its own)
function glowNext(on) { const b = $('cp-next'); if (b) b.classList.toggle('go', !!on) }
// the Check toggle: when on, mistakes show live (remembered across levels and visits)
const CHK = { on: !!store.get('xw-cp-check', false), set(v) { this.on = v; store.set('xw-cp-check', v) } };
const starsFor = warns => warns === 0 ? 3 : warns <= 2 ? 2 : 1;
// judge a line: returns the verdict; on a first clean solve calls onFirst()
function judgeLine(issues, missing, s, onSolved, onFirst) {
  const errs = issues.filter(i => i.err).length, warns = issues.length - errs;
  if (missing) return { ok: false, text: `${missing} note${missing > 1 ? 's' : ''} to go · ${errs ? `${errs} error${errs === 1 ? '' : 's'} so far` : 'no errors so far'}` };
  if (errs) return { ok: false, text: `${errs} error${errs === 1 ? '' : 's'} to fix${warns ? `, ${warns} style note${warns === 1 ? '' : 's'}` : ''}` };
  const stars = starsFor(warns), first = !s.solved, better = stars > (s.stars || 0);
  s.solved = true; s.stars = Math.max(s.stars || 0, stars);
  if (first || better) { onSolved(s.stars, first); if (first) onFirst() }
  return { ok: true, text: `Correct! ${'★'.repeat(stars)}${warns ? ` · ${warns} style note${warns === 1 ? '' : 's'} (fix them for more stars)` : ' Flawless.'}` };
}
const STAFF_CSS = `<style>.sl{stroke:var(--ink2);stroke-width:1}.led{stroke:var(--ink2);stroke-width:1}.bl{stroke:var(--ink2);stroke-width:1}
  .fill{fill:var(--ink)}.open{fill:none;stroke:var(--ink);stroke-width:1.6}.stem{stroke:var(--ink);stroke-width:1.3;fill:none}.acc{fill:var(--ink)}
  .cf.fill,.gv.fill{fill:var(--ink2)}.cf.open,.gv.open{stroke:var(--ink2)}.stem.cf,.stem.gv{stroke:var(--ink2)}.acc.cf,.acc.gv{fill:var(--ink2)}
  .cp.fill,.us.fill{fill:var(--blue)}.cp.open,.us.open{stroke:var(--blue)}.stem.cp,.stem.us{stroke:var(--blue)}.acc.cp,.acc.us{fill:var(--blue)}
  .cy.fill{fill:var(--purple)}.cy.open{stroke:var(--purple)}.stem.cy{stroke:var(--purple)}.acc.cy{fill:var(--purple)}
  .fr.open{stroke:var(--ink2);opacity:.45;stroke-width:1.6}.acc.fr{fill:var(--ink2);opacity:.45}
  .dotn{fill:var(--ink)}.dotn.cf,.dotn.gv{fill:var(--ink2)}.dotn.cp,.dotn.us{fill:var(--blue)}.dotn.cy{fill:var(--purple)}
  .selband{fill:var(--cur);opacity:.3}.halo{fill:var(--cur);opacity:.9}.ghost{fill:none;stroke:var(--blue);stroke-width:1.5;stroke-dasharray:3 2}
  .tie{fill:none;stroke-width:1.4}.tie.us,.tie.cp{stroke:var(--blue)}.tie.gv,.tie.cf{stroke:var(--ink2)}.tie.cy{stroke:var(--purple)}
  .mk-e{fill:none;stroke:var(--red);stroke-width:2}.mk-w{fill:none;stroke:var(--orange);stroke-width:2;stroke-dasharray:4 2}
  .ph{fill:var(--orange);opacity:.18}.rest{fill:var(--ink2)}
  .fig,.vlab,.iv,.mo,.rc{font-family:"Source Sans 3",Inter,sans-serif;text-anchor:middle}.fig{fill:var(--ink);font-weight:600}.vlab{fill:var(--mute);font-weight:600;text-anchor:start}
  .iv,.mo{fill:var(--red);font-weight:800}
  .rcell{fill:var(--bg1);stroke:var(--bg3)}.rcell.dis{opacity:.45}.rc{fill:var(--ink);font-family:"Noto Music","Source Sans 3",Inter,sans-serif}</style>`;

// ---------------------------------------------------------------- shared renderer
// spec: { bars, sig, staves:[{clef, voices:[v]}], voices:[{name, ev:[{start,dur,kind,p,cls}]}],
//         acc(n) -> '♯'|'♭'|'♮'|'', pairs:[[upper, lower]], figs:[{t, lines}], sel:{t,dur,v}|null,
//         marks:[{v,i,err}], rcells:[{label,dis}]|null }
const SCORE = (() => {
  const C = CPT;
  const BOT = { treble: 30, bass: 18 };
  const SIGPOS = { 1: { treble: [38, 35, 39, 36, 33, 37, 34], bass: [24, 21, 25, 22, 19, 23, 20] }, '-1': { treble: [34, 37, 33, 36, 32, 35, 31], bass: [20, 23, 19, 22, 18, 21, 17] } };

  function layout(spec, W, H, opts) {
    const ns = spec.staves.length;
    const staffOf = v => spec.staves.findIndex(st => st.voices.includes(v));
    // interval rows sit above each system, motion rows below it (one row per pair of voices)
    const np = spec.pairs.length;
    const rc = spec.rcells ? 2.6 : 0;
    const figs = spec.figs && spec.figs.length ? 3.0 : 0;
    const top = 2.6 + rc + np * 1.3, gap = ns > 2 ? 4.0 : 4.4, bottom = 2.4 + figs + np * 1.25 + 1.6;
    const U = top + ns * 4 + (ns - 1) * gap + bottom;
    // spacing comes from the exercise (spec.minDur) when given, so editing never re-flows the systems
    const durs = spec.voices.flatMap(v => v.ev.filter(e => e.kind !== 'r').map(e => e.dur));
    const minDur = spec.minDur || (durs.length ? Math.min(...durs) : 8);
    const f = minDur >= 8 ? 0.5 : minDur >= 4 ? 0.8 : minDur >= 2 ? 1.1 : 1.4;
    const barU = 8 * f + 2.2, sig = Math.abs(spec.sig || 0), leftU = 4.7 + sig * 0.95 + (sig ? 0.5 : 0);
    // fixed system breaks, so nothing ever moves while you edit: four bars a system, five when
    // that just takes in the final bar, 10 bars as 5 + 5, and never a system of 1 or 2 bars
    // phones (body.phone): two bars a line, and the size comes from the width alone (the page scrolls), so the
    // music is about twice as big as squeezing four bars a line into whatever height was left (Izzy, 2026-12-14);
    // the box scrolls (SCORE.reveal), and a system shrinks to fit one whole system in the box, never below ls 6.2
    const phone = typeof document !== 'undefined' && document.body.classList.contains('phone');
    if (phone || (opts && opts.one)) {
      // phones (Izzy, 2026-12-14): the whole exercise on ONE line that slides sideways (SCORE.reveal keeps the
      // current bar in the middle, with the bar before and after it in view), sized by the box height; the
      // minimap under it (SCORE.mini) shows every voice's contour and where the view is
      const ls = Math.max(4.2, Math.min((H - 6) / U, 10)), left = leftU * ls;
      const bw0 = Math.max(barU * ls, (W - 8) / 3);
      return { ls, U, n: 1, per: spec.bars, sys: [spec.bars], start: [0], bw: [bw0], left, barW: bw0, ppe: (bw0 - 2.1 * ls) / 8,
        W: Math.ceil(left + spec.bars * bw0 + ls + 8), H: U * ls + 2, top, gap, rc, figs, ns, staffOf, bars: spec.bars, one: true };
    }
    const sys = systemsFor(spec.bars, phone ? 2 : 4), per = Math.max(...sys), n = sys.length;
    const ls = Math.max(4.5, Math.min((W - 6) / (leftU + per * barU + 1), phone ? Math.max(H / U, 6.2) : H / (n * U), phone ? 10 : 11)), left = leftU * ls;
    const bw = sys.map(k => (W - 6 - left - ls) / k), start = sys.map((_, i) => sys.slice(0, i).reduce((a, b) => a + b, 0));
    const barW = Math.min(...bw);
    return { ls, U, n, per, sys, start, bw, left, barW, ppe: (barW - 2.1 * ls) / 8, W, H: n * U * ls + 2, top, gap, rc, figs, ns, staffOf, bars: spec.bars };
  }
  function systemsFor(N, per = 4) {
    if (per === 2) {
      // phones: two bars a line; an odd count puts three on the last line (never a lone bar)
      if (N <= 3) return [N];
      const out = []; for (let left = N; left > 0; left -= 2) out.push(Math.min(2, left));
      if (out[out.length - 1] === 1) { out.pop(); out[out.length - 1] += 1 }
      return out;
    }
    if (N <= 5) return [N];
    if (N === 10) return [5, 5];
    const out = []; let left = N;
    while (left > 0) { const k = Math.min(4, left); out.push(k); left -= k }
    const last = out[out.length - 1];
    if (last === 1) { out.pop(); out[out.length - 1] += 1 }
    else if (last === 2) { out.pop(); out[out.length - 1] = 3; out.push(3) }
    return out;
  }
  const sysOf = (g, b) => { let s = 0; while (s + 1 < g.n && g.start[s + 1] <= b) s++; return s };
  const sysTop = (g, s) => s * g.U * g.ls;
  const staffTop = (g, s, si) => sysTop(g, s) + (g.top + si * (4 + g.gap)) * g.ls;
  function pos(g, t) {
    const b = Math.min(g.bars - 1, Math.floor(t / 8)), s = sysOf(g, b), col = b - g.start[s];
    return { s, x: g.left + col * g.bw[s] + 1.1 * g.ls + (t - b * 8) * g.ppe };
  }
  const yOf = (g, s, si, clef, d) => staffTop(g, s, si) + 4 * g.ls - (d - BOT[clef]) * g.ls / 2;

  function noteSvg(g, top, y, x, n, dur, cls, up, acc) {
    const ls = g.ls, bot = top + 4 * ls;
    let h = '';
    for (let ly = bot + ls; ly <= y + 0.1; ly += ls) h += `<line x1="${x - ls}" x2="${x + ls}" y1="${ly}" y2="${ly}" class="led"/>`;
    for (let ly = top - ls; ly >= y - 0.1; ly -= ls) h += `<line x1="${x - ls}" x2="${x + ls}" y1="${ly}" y2="${ly}" class="led"/>`;
    h += `<ellipse cx="${x}" cy="${y}" rx="${ls * 0.62}" ry="${ls * 0.44}" transform="rotate(-20 ${x} ${y})" class="${cls} ${dur < 4 ? 'fill' : 'open'}"/>`;
    // augmentation dot (dotted quarter, half, whole), nudged into a space when the note sits on a line
    if (dur === 3 || dur === 6 || dur === 12) {
      const onLine = Math.abs(((bot - y) / ls) % 1) < 0.25 || Math.abs(((bot - y) / ls) % 1) > 0.75;
      h += `<circle cx="${x + ls * 1.05}" cy="${y - (onLine ? ls * 0.5 : 0)}" r="${ls * 0.17}" class="dotn ${cls}"/>`;
    }
    if (up === null) up = y > top + 2 * ls;
    if (dur < 8) {
      const sx = up ? x + ls * 0.58 : x - ls * 0.58, sy2 = up ? y - 3.3 * ls : y + 3.3 * ls;
      h += `<line x1="${sx}" x2="${sx}" y1="${y}" y2="${sy2}" class="stem ${cls}"/>`;
      if (dur === 1) h += `<path d="M${sx} ${sy2} q ${ls * 0.9} ${up ? ls * 0.9 : -ls * 0.9} ${ls * 0.5} ${up ? ls * 2 : -ls * 2}" class="stem ${cls}"/>`;
    }
    if (acc) h += `<text x="${x - ls * 1.55}" y="${y + ls * 0.4}" class="acc ${cls}" font-size="${ls * 1.45}">${acc}</text>`;
    return h;
  }
  function restSvg(g, top, x, dur, up) {
    const ls = g.ls, off = up === null ? 0 : up ? -ls : ls;
    let h = '', t = 0;
    for (const piece of [8, 4, 2, 1]) while (dur - t >= piece) {
      const xx = x + t * g.ppe;
      if (piece === 8) h += `<rect x="${xx - ls * 0.6}" y="${top + ls + off}" width="${ls * 1.2}" height="${ls * 0.5}" class="rest"/>`;
      else if (piece === 4) h += `<rect x="${xx - ls * 0.6}" y="${top + 1.5 * ls + off}" width="${ls * 1.2}" height="${ls * 0.5}" class="rest"/>`;
      else if (piece === 2) h += `<path d="${ICON.qrestPath}" class="rest" transform="translate(${xx - ls * 0.95} ${top + 0.35 * ls + off}) scale(${ls / 6.8})"/>`;
      else h += `<g transform="translate(${xx - ls * 0.95} ${top + 0.6 * ls + off}) scale(${ls / 7.5})"><circle cx="9.2" cy="8.6" r="2.3" class="rest"/><path d="${ICON.erestPath}" fill="none" stroke="var(--ink2)" stroke-width="2" stroke-linecap="round"/></g>`;
      t += piece;
    }
    return h;
  }
  // reduced interval number and its class
  function ivl(u, l) {
    const h = C.harm(u, l), n = h.dd % 7 === 0 && h.dd > 0 ? 8 : h.dd % 7 + 1;
    return { n, cls: h.perfect ? 'p' : h.imperfect ? 'i' : 'd', h };
  }
  function motion(pu, pl, u, l) {
    const mu = C.midi(u) - C.midi(pu), ml = C.midi(l) - C.midi(pl);
    if (!mu && !ml) return null;
    if (!mu || !ml) return 'obl';
    if (Math.sign(mu) !== Math.sign(ml)) return 'con';
    return C.harm(pu, pl).dd === C.harm(u, l).dd ? 'par' : 'sim';
  }
  const sounding = (ev, t) => { for (const e of ev) if (e.start <= t && t < e.start + e.dur) return e.kind === 'r' || !e.p ? null : e; return null };

  // phones: the score box scrolls (keys and totals stay put), so keep a time point's system in view.
  // Called after drawing (the selection) and from the playhead timers.
  function reveal(g, t) {
    if (typeof document === 'undefined' || !document.body.classList.contains('phone')) return;
    const wrap = document.getElementById('cp-wrap'), svg = document.getElementById('cp-staff');
    if (!wrap || !svg || !g || !svg.clientWidth) return;
    if (g.one) {
      // keep bar b in the middle: the bar before it at the left edge (the start shows the clef)
      const b = Math.max(0, Math.min(g.bars - 1, Math.floor(t / 8)));
      const x = b <= 1 ? 0 : g.left + (b - 1) * g.bw[0] - Math.max(0, (wrap.clientWidth - 3 * g.bw[0]) / 2);
      const L = Math.max(0, Math.min(Math.round(x), wrap.scrollWidth - wrap.clientWidth));
      if (Math.abs(L - wrap.scrollLeft) > 2 && L !== wrap._goal) { wrap._goal = L; wrap.scrollTo({ left: L, behavior: 'smooth' }); setTimeout(() => { if (wrap._goal === L) wrap._goal = undefined }, 600) }
      return;
    }
    const k = svg.clientWidth / g.W, s = sysOf(g, Math.min(g.bars - 1, Math.floor(t / 8)));
    const y0 = sysTop(g, s) * k, y1 = y0 + g.U * g.ls * k;
    if (y0 < wrap.scrollTop + 4) wrap.scrollTop = Math.max(0, y0 - 4);
    else if (y1 > wrap.scrollTop + wrap.clientHeight - 4) wrap.scrollTop = y1 - y0 + 8 > wrap.clientHeight ? Math.max(0, y0 - 4) : y1 - wrap.clientHeight + 4;
  }
  // phones: a strip under the score with every voice's contour (the voice you're writing in the accent colour)
  // and a box for what the score shows; tap or drag it to move the view
  function mini(spec, g) {
    const el = typeof document !== 'undefined' && document.getElementById('cp-mini'), wrap = document.getElementById('cp-wrap');
    if (!el || !wrap) return;
    if (!g || !g.one) { el.innerHTML = ''; return }
    const T = g.bars * 8, ds = spec.voices.flatMap(v => v ? v.ev.filter(e => e.p).map(e => e.p.d) : []);
    const lo = Math.min(...ds, 99) - 1, hi = Math.max(...ds, 0) + 1, span = Math.max(4, hi - lo);
    const X = t => (g.left + (t / 8) * g.bw[0]) / g.W * 1000, Y = d => 2 + (1 - (d - lo) / span) * 26;
    let h = '';
    for (let b = 1; b < g.bars; b++) h += `<line x1="${X(b * 8)}" x2="${X(b * 8)}" y1="0" y2="30" class="mbar"/>`;
    spec.voices.forEach((v, i) => {
      if (!v) return;
      const me = spec.sel && spec.sel.v === i;
      let path = '';
      for (const e of v.ev) if (e.p) path += `M${X(e.start).toFixed(1)} ${Y(e.p.d).toFixed(1)}H${X(e.start + e.dur).toFixed(1)}`;
      if (path) h += `<path d="${path}" class="mline${me ? ' me' : ''}"/>`;
    });
    el.innerHTML = `<svg viewBox="0 0 1000 30" preserveAspectRatio="none">${h}</svg><div class="mbox" id="cp-mbox"></div>`;
    const box = () => {
      const b = document.getElementById('cp-mbox'); if (!b) return;
      const sw = wrap.scrollWidth || 1;
      b.style.left = (wrap.scrollLeft / sw * 100) + '%'; b.style.width = (wrap.clientWidth / sw * 100) + '%';
    };
    box();
    if (!el._wired) {
      el._wired = true;
      // the box changes height when rows above it come and go (rhythm row, voice buttons): redraw to fit
      let lastH = wrap.clientHeight;
      new ResizeObserver(() => { const h = wrap.clientHeight; if (Math.abs(h - lastH) > 3 && document.body.classList.contains('phone')) { lastH = h; if (SCORE._redraw) requestAnimationFrame(() => SCORE._redraw()) } }).observe(wrap);
      wrap.addEventListener('scroll', () => { const b = document.getElementById('cp-mbox'); if (b) { const sw = wrap.scrollWidth || 1; b.style.left = (wrap.scrollLeft / sw * 100) + '%'; b.style.width = (wrap.clientWidth / sw * 100) + '%' } }, { passive: true });
      const go = ev => {
        const r = el.getBoundingClientRect(), f = (ev.clientX - r.left) / r.width;
        wrap._goal = undefined; wrap.scrollTo({ left: f * wrap.scrollWidth - wrap.clientWidth / 2 });
      };
      el.addEventListener('pointerdown', ev => { el.setPointerCapture(ev.pointerId); go(ev) });
      el.addEventListener('pointermove', ev => { if (el.hasPointerCapture(ev.pointerId)) go(ev) });
    }
  }
  function draw(svg, spec, g) {
    const ls = g.ls;
    svg.setAttribute('width', g.W); svg.setAttribute('height', g.H); svg.setAttribute('viewBox', `0 0 ${g.W} ${g.H}`);
    let h = STAFF_CSS;
    // selection band (under everything)
    if (spec.sel) {
      const p = pos(g, spec.sel.t), si = g.staffOf(spec.sel.v);
      const w = Math.max(ls * 2.2, Math.min(spec.sel.dur * g.ppe, g.barW - ls));
      h += `<rect x="${p.x - ls * 1.1}" y="${sysTop(g, p.s) + ls * 0.4}" width="${w}" height="${g.U * ls - ls * 0.8}" rx="5" class="selband"/>`;
      const e = sounding(spec.voices[spec.sel.v].ev, spec.sel.t);
      const clef = spec.staves[si].clef;
      if (e && e.start === spec.sel.t) h += `<circle cx="${p.x}" cy="${yOf(g, p.s, si, clef, e.p.d)}" r="${ls * 1.05}" class="halo"/>`;
    }
    h += `<g id="cp-ph"></g>`;
    // systems: staves, clefs, signatures, barlines, rhythm cells
    for (let s = 0; s < g.n; s++) {
      const b0 = g.start[s], b1 = b0 + g.sys[s], end = g.left + (b1 - b0) * g.bw[s];
      spec.staves.forEach((st, si) => {
        const top = staffTop(g, s, si);
        for (let i = 0; i < 5; i++) h += `<line x1="2" x2="${end}" y1="${top + i * ls}" y2="${top + i * ls}" class="sl"/>`;
        const tr = st.clef === 'treble';
        // placed from measured Noto Music metrics (2026-12-15; the font now ships with the app, pwa/): 𝄞 rises 1.34 em
        // above its baseline and drops 0.40 em below, so at 4.0 ls it spans 1.5 spaces above the staff to 1.5 below;
        // 𝄢 sits 0.10-0.90 em above its baseline, so at 4.25 ls it runs from the top line down 3.4 spaces, dots
        // either side of the F line. (The old numbers had the bass clef a space above its staff.)
        h += `<text x="${ls * 0.6}" y="${top + (tr ? 3.9 : 3.73) * ls}" class="clef" font-size="${ls * (tr ? 4.0 : 4.25)}" fill="var(--ink)">${tr ? '𝄞' : '𝄢'}</text>`;
        if (spec.sig) {
          const ps = SIGPOS[spec.sig > 0 ? 1 : '-1'][st.clef];
          for (let i = 0; i < Math.abs(spec.sig); i++) h += `<text x="${ls * 4.4 + i * ls * 0.95}" y="${top + 4 * ls - (ps[i] - BOT[st.clef]) * ls / 2 + ls * 0.4}" class="acc" font-size="${ls * 1.45}">${spec.sig > 0 ? '♯' : '♭'}</text>`;
        }
        if (s === 0 && st.voices.length === 1 && spec.voices[st.voices[0]].name) h += `<text x="2" y="${top - ls * 1.3}" class="vlab" font-size="${ls * 1.0}">${esc(spec.voices[st.voices[0]].name)}</text>`;
      });
      const yA = staffTop(g, s, 0), yB = staffTop(g, s, g.ns - 1) + 4 * ls;
      h += `<line x1="2" x2="2" y1="${yA}" y2="${yB}" class="bl"/>`;
      for (let b = b0 + 1; b <= b1; b++) {
        const x = g.left + (b - b0) * g.bw[s];
        h += `<line x1="${x}" x2="${x}" y1="${yA}" y2="${yB}" class="bl" ${b === g.bars ? 'stroke-width="3"' : ''}/>`;
      }
      if (spec.rcells) for (let b = b0; b < b1; b++) {
        const rc = spec.rcells[b], x = g.left + (b - b0) * g.bw[s], y = sysTop(g, s) + ls * 0.5;
        h += `<rect x="${x + ls * 0.3}" y="${y}" width="${g.bw[s] - ls * 0.6}" height="${ls * 2}" rx="${ls * 0.5}" class="rcell${rc.dis ? ' dis' : ''}"/><text x="${x + g.bw[s] / 2}" y="${y + ls * 1.45}" class="rc" font-size="${ls * 1.3}">${esc(rc.label)}</text>`;
      }
    }
    // frame notes (diminution): grey whole notes under the line you write
    if (spec.ghosts) for (const f of spec.ghosts) {
      const si = g.staffOf(f.v), st = spec.staves[si], p = pos(g, f.t), top = staffTop(g, p.s, si);
      h += noteSvg(g, top, yOf(g, p.s, si, st.clef, f.p.d), p.x, f.p, 8, 'fr', null, spec.acc(f.p, f.v));
    }
    // notes
    const xy = spec.voices.map(() => []);
    spec.voices.forEach((vc, v) => {
      const si = g.staffOf(v), st = spec.staves[si], up = st.voices.length > 1 ? st.voices[0] === v : null;
      vc.ev.forEach((e, i) => {
        const p = pos(g, e.start), top = staffTop(g, p.s, si);
        if (e.kind === 'r') { xy[v][i] = { x: p.x, y: top + 2 * ls, s: p.s }; h += restSvg(g, top, p.x, e.dur, up); return }
        if (!e.p) { xy[v][i] = { x: p.x, y: top + 2 * ls, s: p.s }; return }
        const y = yOf(g, p.s, si, st.clef, e.p.d);
        xy[v][i] = { x: p.x, y, s: p.s };
        if (e.kind === 't' && i > 0 && xy[v][i - 1]) {
          const pv = xy[v][i - 1], dn = up === null ? y < top + 2 * ls : !up, oy = dn ? -ls * 0.8 : ls * 0.8, cy = dn ? -ls : ls;
          if (pv.s === p.s) h += `<path d="M${pv.x + ls * 0.5} ${y + oy} Q ${(pv.x + p.x) / 2} ${y + oy + cy} ${p.x - ls * 0.5} ${y + oy}" class="tie ${e.cls}"/>`;
          else {
            const yp = pv.y + oy, ex = g.left + g.sys[pv.s] * g.bw[pv.s];
            h += `<path d="M${pv.x + ls * 0.5} ${yp} Q ${(pv.x + ex) / 2} ${yp + cy} ${ex} ${yp}" class="tie ${e.cls}"/>`;
            h += `<path d="M${g.left - ls} ${y + oy} Q ${(g.left + p.x) / 2} ${y + oy + cy} ${p.x - ls * 0.5} ${y + oy}" class="tie ${e.cls}"/>`;
          }
        }
        h += noteSvg(g, top, y, p.x, e.p, e.dur, e.cls, up, spec.acc(e.p, v));
      });
    });
    // figures under the bass
    if (spec.figs && spec.figs.length) {
      const si = g.ns - 1;
      for (const f of spec.figs) {
        // below the staff, or below a low bass note and its ledger lines
        const bv = spec.voices.length - 1, bi = spec.voices[bv].ev.findIndex(e => e.start === f.t && e.kind !== 'r'), ny = bi >= 0 && xy[bv][bi] ? xy[bv][bi].y : 0;
        const p = pos(g, f.t), y0 = Math.max(staffTop(g, p.s, si) + 4 * ls + 1.9 * ls, ny + 1.9 * ls);
        f.lines.forEach((line, j) => { h += `<text x="${p.x}" y="${y0 + j * ls * 1.15}" class="fig" font-size="${ls * 1.15}">${esc(line)}</text>` });
      }
    }
    // interval numbers above the system, motion letters (O C S) below it, under the second note
    const fs = Math.min(1.15 * ls, Math.max(0.85 * ls, g.ppe * 1.7));
    spec.pairs.forEach(([u, l], k) => {
      const times = [...new Set([...spec.voices[u].ev, ...spec.voices[l].ev].filter(e => e.kind !== 'r').map(e => e.start))].sort((a, b) => a - b);
      const yI = s => sysTop(g, s) + (g.rc + 1.25 + k * 1.3) * ls;
      const yM = s => staffTop(g, s, g.ns - 1) + (4 + 2.4 + g.figs + 1.0 + k * 1.25) * ls;
      if (spec.pairs.length > 1) for (let s = 0; s < g.n; s++) {
        const nm = v => (spec.voices[v].name || '?')[0];
        h += `<text x="2" y="${yI(s)}" class="vlab" font-size="${ls * 0.9}">${esc(nm(u) + '–' + nm(l))}</text><text x="2" y="${yM(s)}" class="vlab" font-size="${ls * 0.9}">${esc(nm(u) + '–' + nm(l))}</text>`;
      }
      let prev = null;
      for (const t of times) {
        const eu = sounding(spec.voices[u].ev, t), el = sounding(spec.voices[l].ev, t);
        if (!eu || !el) { prev = null; continue }
        const p = pos(g, t), iv = ivl(eu.p, el.p);
        h += `<text x="${p.x}" y="${yI(p.s)}" class="iv" font-size="${fs}">${iv.n}</text>`;
        if (prev) {
          const m = motion(prev.u, prev.l, eu.p, el.p);
          // oblique motion against a held note is only worth naming at a barline (suspensions)
          if (m && (m !== 'obl' || t % 8 === 0)) h += `<text x="${p.x}" y="${yM(p.s)}" class="mo" font-size="${fs * 0.95}">${m === 'con' ? 'C' : m === 'obl' ? 'O' : m === 'par' ? 'P' : 'S'}</text>`;
        }
        prev = { u: eu.p, l: el.p };
      }
    });
    // issue rings
    for (const m of spec.marks || []) {
      const q = xy[m.v] && xy[m.v][m.i]; if (!q) continue;
      h += `<circle cx="${q.x}" cy="${q.y}" r="${ls * 1.15}" class="${m.err ? 'mk-e' : 'mk-w'}"/>`;
    }
    svg.innerHTML = h;
  }
  // what did a tap hit? -> {s, si, t, rcell}
  function hit(g, x, y) {
    const s = Math.max(0, Math.min(g.n - 1, Math.floor(y / (g.U * g.ls)))), ls = g.ls;
    const col = Math.max(0, Math.min(g.sys[s] - 1, Math.floor((x - g.left) / g.bw[s])));
    const b = Math.min(g.bars - 1, g.start[s] + col);
    const t = b * 8 + Math.max(0, Math.min(7.99, (x - (g.left + col * g.bw[s] + 1.1 * ls)) / g.ppe + 0.5));
    let si = 0, bd = 1e9;
    for (let i = 0; i < g.ns; i++) { const d = Math.abs(y - (staffTop(g, s, i) + 2 * ls)); if (d < bd) { bd = d; si = i } }
    const rcell = y - sysTop(g, s) < (g.top - 2.4) * ls && y - sysTop(g, s) > 0 ? b : null;
    return { s, si, t, rcell };
  }
  function playhead(g, t) {
    const p = pos(g, Math.min(t, g.bars * 8 - 0.01));
    return `<rect x="${p.x - 2}" y="${sysTop(g, p.s) + g.ls * 0.4}" width="4" height="${g.U * g.ls - g.ls * 0.8}" class="ph"/>`;
  }
  // nearest note with letter L (0 = C) to a reference, preferring the voice's range
  function nearest(L, ref, lo, hi) {
    const c = [];
    for (let d = ref - 6; d <= ref + 6; d++) if (C.mod(d, 7) === L) c.push(d);
    c.sort((a, b) => Math.abs(a - ref) - Math.abs(b - ref));
    return c.find(d => d >= lo - 3 && d <= hi + 3) ?? c[0];
  }
  return { layout, draw, hit, pos, playhead, nearest, reveal, mini };
})();

// Lissajous scope (Izzy, 2026-12-14). During playback: every voice has a silent sine twin running alongside it with
// exactly its pitch moves (frequency automation incl. glides, the vibrato LFO, the choir bend; no vowel, breath or
// room), and the scope analyses those (AU.scopeX = the lowest written pitch sounding, AU.scopeY = the others summed,
// re-routed at every onset). So it moves in real time with the tuning, vibrato and glides, but draws clean figures:
// pure intervals hold still, tempered ones turn at their beat rate. Per-axis auto gain. Editing or paused: an
// idealized, still preview (set/preview): sines in pure tuning. Phones: beside the minimap; wider screens: right of the note keys. Tap it to cover the score
// box, tap again to go back.
const SCOPE = (() => {
  let raf = 0, live = false, bx = null, by = null;
  let items = [], t = 0;
  // editing / paused: an IDEALIZED preview of the sonority at the cursor (Izzy): sines in pure tuning, i.e. every
  // written note at its pure (5-limit, by spelling: AU.ratio) ratio to the lowest written note. It never moves.
  function set(list, at) { items = list.filter(x => !x.cont); t = at; kick() }
  function at() { if (!live) { live = true; own.x = own.y = 0 } kick() }
  function back() { live = false; kick() }
  // frequency ratios to the lowest written note sounding at the cursor (lowest first)
  function sounding() {
    const now = items.filter(x => x.a <= t + 1e-6 && t < x.b);
    if (!now.length) return [];
    const lo = now.reduce((m, x) => CPT.midi(x.n) < CPT.midi(m.n) ? x : m);
    return now.map(x => x === lo ? 1 : AU.ratio(lo.n, x.n)).sort((a, b) => a - b);
  }
  function preview(c, cx, cy, r) {
    const fs = sounding();
    if (fs.length < 2) return;
    // pure ratios repeat within the lowest note's denominator count of cycles (at most 128 for 5-limit spellings
    // here); 16 cycles covers every consonance, and a dissonance just draws as a tangle
    const fb = fs[0], up = fs.slice(1), Tw = 16 / fb, TAU = 2 * Math.PI, N = r > 60 ? 5000 : 1600, p0 = up.map(() => 0), b0 = 0;
    c.beginPath();
    for (let k = 0; k <= N; k++) {
      const tau = Tw * k / N, x = Math.sin(TAU * (b0 + fb * tau));
      let y = 0;
      for (let j = 0; j < up.length; j++) y += Math.sin(TAU * (p0[j] + up[j] * tau));
      y /= up.length;
      const X = cx + r * x, Y = cy - r * y;
      if (k) c.lineTo(X, Y); else c.moveTo(X, Y);
    }
    c.stroke();
  }
  function kick() { if (!raf && typeof requestAnimationFrame !== 'undefined') raf = requestAnimationFrame(frame) }
  // tap the scope: it covers the score box (the score is hidden under it); tap again to go back
  function place() {
    const cv = document.getElementById('cp-scope'), wrap = document.getElementById('cp-wrap');
    if (!cv || !wrap) return;
    // phones: beside the minimap; wider screens: a square to the right of the note keys, as tall as the two key rows
    const phone = document.body.classList.contains('phone');
    const home = phone ? document.querySelector('.cp-minirow') : document.getElementById('cp-scope-slot');
    if (home && cv.parentNode !== home) home.appendChild(cv);
    const cols = document.querySelector('.cp-keycols');
    const side = !phone && cols ? Math.max(60, cols.offsetHeight - 8) : 0;
    const big = document.body.classList.contains('scope-big') && wrap.offsetParent;
    if (big) {
      const r = wrap.getBoundingClientRect();
      Object.assign(cv.style, { position: 'fixed', left: r.left + 'px', top: r.top + 'px', width: r.width + 'px', height: r.height + 'px', zIndex: 30 });
    } else if (side) Object.assign(cv.style, { position: '', left: '', top: '', zIndex: '', width: side + 'px', height: side + 'px' });
    else cv.removeAttribute('style');
    kick();
  }
  if (typeof document !== 'undefined') document.addEventListener('click', ev => {
    if (!ev.target.closest || !ev.target.closest('#cp-scope')) return;
    document.body.classList.toggle('scope-big'); place();
  });
  if (typeof window !== 'undefined') window.addEventListener('resize', () => place());
  function frame(now) {
    raf = 0;
    const cv = document.getElementById('cp-scope');
    if (!cv || !cv.getClientRects().length) return; // hidden (offsetParent is null for the fixed big scope)
    const dpr = window.devicePixelRatio || 1, W = cv.clientWidth, H = cv.clientHeight;
    if (cv.width !== Math.round(W * dpr) || cv.height !== Math.round(H * dpr)) { cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr) }
    const c = cv.getContext('2d');
    c.setTransform(dpr, 0, 0, dpr, 0, 0); c.clearRect(0, 0, W, H);
    const cx = W / 2, cy = H / 2, r = Math.min(W, H) * 0.42;
    c.strokeStyle = 'rgba(42,46,51,.12)'; c.lineWidth = 1;
    c.beginPath(); c.moveTo(cx, cy - r); c.lineTo(cx, cy + r); c.moveTo(cx - r, cy); c.lineTo(cx + r, cy); c.stroke();
    c.strokeStyle = 'rgba(42,46,51,.85)'; c.lineWidth = r > 60 ? 1.2 : 0.9; c.lineJoin = 'round';
    if (!live || !AU.scopeX) { preview(c, cx, cy, r); return }
    paint(c, cx, cy, r);
    raf = requestAnimationFrame(frame);
  }
  // the live figure from the analysers (also drawn into the score video, which keeps its own peaks in `pk`)
  const own = { x: 0, y: 0 };
  function paint(c, cx, cy, r, pk = own) {
    if (!AU.scopeX) return;
    const n = AU.scopeX.fftSize;
    if (!bx || bx.length !== n) { bx = new Float32Array(n); by = new Float32Array(n) }
    AU.scopeX.getFloatTimeDomainData(bx); AU.scopeY.getFloatTimeDomainData(by);
    // per-axis auto gain: follow the peak up at once, let it fall slowly (so the figure doesn't pump)
    let mx = 0, my = 0;
    for (let i = 0; i < n; i++) { const a = Math.abs(bx[i]), b = Math.abs(by[i]); if (a > mx) mx = a; if (b > my) my = b }
    pk.x = Math.max(mx, pk.x * 0.97); pk.y = Math.max(my, pk.y * 0.97);
    const kx = pk.x > 1e-4 ? r / pk.x : 0, ky = pk.y > 1e-4 ? r / pk.y : 0;
    if (kx || ky) {
      c.beginPath();
      for (let i = 0; i < n; i++) { const X = cx + kx * bx[i], Y = cy - ky * by[i]; if (i) c.lineTo(X, Y); else c.moveTo(X, Y) }
      c.stroke();
    }
  }
  return { set, at, back, place, paint };
})();
if (typeof window !== 'undefined') window.SCOPE = SCOPE;

// ---------------------------------------------------------------- score video (Izzy, 2026-12-14: "for when I'm proud
// of my work"). ⋯ → Make a video: plays the exercise once from the top and records a 1080x1920 (9:16) canvas plus
// exactly what you hear (AU.final -> a MediaStreamDestination). Clean engraving (white page, black notes, no Sales
// Panel look, no selection, marks or interval rows): the whole exercise on one line (SCORE.layout(..., {one:true}))
// rendered once as an image at 1080 px per three bars, sliding so the playhead sits 40% across, and below it the
// live Lissajous scope (SCOPE.paint). MP4 where the browser records it (Safari), else WebM. The SVG is drawn into the
// canvas as an image, which can't see the page's web fonts, so the clef/accidental and label fonts (shipped with the
// app in pwa/) are inlined as data URLs.
const VIDEO = (() => {
  const W = 1080, H = 1920, NS = 'http://www.w3.org/2000/svg';
  const PAL = { ink: '#111418', ink2: '#2b3036', mute: '#6b7178', bg: '#ffffff', bg1: '#ffffff', bg2: '#f1f3f5', bg3: '#c9ced3',
    blue: '#1e63b5', red: '#c0392b', orange: '#d9822b', green: '#2f8a4c', yellow: '#b58900', purple: '#7b4bb5', aqua: '#2a8a86', gray: '#7b838b' };
  let fonts = null, busy = false;
  // the fonts ship with the app (pwa/*.woff2, OFL: Noto Music for clefs/accidentals, Source Sans 3 for labels),
  // same-origin, inlined into the SVG as data URLs
  const FONTS = [['Noto Music', 'noto-music-music.woff2', 400], ['Noto Music', 'noto-music-latin.woff2', 400],
    ['Source Sans 3', 'source-sans-3-400.woff2', 400], ['Source Sans 3', 'source-sans-3-600.woff2', 600]];
  async function fontCSS() {
    if (fonts !== null) return fonts;
    let css = '';
    for (const [fam, file, wt] of FONTS) {
      try {
        const r = await fetch(new URL(file, location.href)); if (!r.ok) continue;
        const d = await new Promise(ok => { const fr = new FileReader(); fr.onload = () => ok(fr.result); r.blob().then(b => fr.readAsDataURL(b)) });
        css += `@font-face{font-family:"${fam}";font-weight:${wt};src:url(${d}) format("woff2")}`;
      } catch (e) { }
    }
    // the page's stylesheet (which sets these fonts on the live score) doesn't reach an SVG drawn as an image
    css += 'text.clef,text.acc,.rc{font-family:"Noto Music",serif}text.fig,text.vlab{font-family:"Source Sans 3",sans-serif}';
    return fonts = css;
  }
  async function scoreImage(sp, k) {
    const g = SCORE.layout(sp, 393, 250, { one: true });
    const svg = document.createElementNS(NS, 'svg');
    SCORE.draw(svg, sp, g);
    let src = svg.outerHTML.replace(/var\(--([a-z0-9]+)[^)]*\)/g, (m, n) => PAL[n] || PAL.ink);
    const css = await fontCSS();
    src = src.replace(/^<svg[^>]*>/, `<svg xmlns="${NS}" width="${Math.ceil(g.W * k)}" height="${Math.ceil(g.H * k)}" viewBox="0 0 ${g.W} ${g.H}"><style>${css}</style>`);
    const url = URL.createObjectURL(new Blob([src], { type: 'image/svg+xml' }));
    const img = new Image();
    await new Promise((ok, no) => { img.onload = ok; img.onerror = no; img.src = url });
    return { img, g, url };
  }
  function pickType() {
    // H.264 MP4 first (Safari; plays and posts anywhere); otherwise WebM. Plain 'video/mp4' comes last: Chrome
    // accepts it but records VP9 inside, which iPhones may not play
    const T = ['video/mp4;codecs=avc1.42E01E,mp4a.40.2', 'video/mp4;codecs=avc1', 'video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm', 'video/mp4'];
    return T.find(t => window.MediaRecorder && MediaRecorder.isTypeSupported(t)) || '';
  }
  function overlay() {
    const o = document.createElement('div'); o.className = 'vid-ov';
    o.innerHTML = `<div class="vid-box"><div class="vid-head"><b id="vid-title">Recording…</b><button class="btn mini" id="vid-x">Cancel</button></div>
      <div class="vid-stage"></div><div class="vid-bar"><i id="vid-prog"></i></div><div class="vid-act" id="vid-act"></div></div>`;
    document.body.appendChild(o); return o;
  }
  // sp: the editor's spec; play(): starts playback from the top; playing(): still sounding?; stop(): stops it; name: file name
  async function make({ sp, play, playing, stop, name }) {
    if (busy) return;
    const c = AU.get();
    if (!c || !AU.final || !window.MediaRecorder || !HTMLCanvasElement.prototype.captureStream) {
      if (typeof toast === 'function') toast('This browser can\'t record video here.', 4000); return;
    }
    busy = true;
    const o = overlay(), cv = document.createElement('canvas'); cv.width = W; cv.height = H; o.querySelector('.vid-stage').appendChild(cv);
    let cancelled = false, rec = null, dest = null, raf = 0;
    const finish = () => { busy = false; cancelAnimationFrame(raf); if (dest) { try { AU.final.disconnect(dest) } catch (e) { } } };
    o.querySelector('#vid-x').onclick = () => { cancelled = true; try { stop() } catch (e) { } if (rec && rec.state !== 'inactive') rec.stop(); else { finish(); o.remove() } };
    const k = W / 393, x = cv.getContext('2d');
    const { img, g, url } = await scoreImage({ ...sp, sel: null, marks: [], pairs: [], rcells: null }, k);
    // the music is the focus (Izzy): the score strip sits in the vertical middle; the scope is a small afterthought,
    // centred in the space under it
    const SH = Math.min(img.height, 760), SY = Math.round((H - SH) / 2), scopeR = 110, scopeY = Math.round(SY + SH + (H - SY - SH) / 2);
    const total = sp.bars * 8, pk = { x: 0, y: 0 };
    let t0 = 0, started = false, endAt = 0;
    const draw = () => {
      const t = started && AU.timing ? AU.timing.at((performance.now() - t0) / 1000) : 0;
      x.fillStyle = PAL.bg; x.fillRect(0, 0, W, H);
      const px = SCORE.pos(g, Math.min(t, total)).x * k;
      const off = Math.max(0, Math.min(px - W * 0.4, img.width - W));
      x.drawImage(img, -off, SY + (SH - img.height) / 2);
      if (started && t <= total) { x.fillStyle = 'rgba(217,130,43,.16)'; x.fillRect(px - off - 14, SY, 28, SH) }
      // scope: faint cross, then the live figure
      x.strokeStyle = 'rgba(17,20,24,.08)'; x.lineWidth = 1.5;
      x.beginPath(); x.moveTo(W / 2, scopeY - scopeR); x.lineTo(W / 2, scopeY + scopeR); x.moveTo(W / 2 - scopeR, scopeY); x.lineTo(W / 2 + scopeR, scopeY); x.stroke();
      x.strokeStyle = 'rgba(17,20,24,.55)'; x.lineWidth = 1.6; x.lineJoin = 'round';
      if (started) SCOPE.paint(x, W / 2, scopeY, scopeR * 0.92, pk);
      const pr = o.querySelector('#vid-prog'); if (pr) pr.style.width = Math.min(100, t / total * 100) + '%';
    };
    draw();
    dest = c.createMediaStreamDestination(); AU.final.connect(dest);
    const type = pickType(), stream = new MediaStream([...cv.captureStream(30).getVideoTracks(), ...dest.stream.getAudioTracks()]);
    rec = new MediaRecorder(stream, type ? { mimeType: type, videoBitsPerSecond: 6e6 } : { videoBitsPerSecond: 6e6 });
    const chunks = []; rec.ondataavailable = e => { if (e.data && e.data.size) chunks.push(e.data) };
    rec.onstop = () => {
      finish(); URL.revokeObjectURL(url);
      if (cancelled || !chunks.length) { o.remove(); return }
      const mime = rec.mimeType || type || 'video/webm', ext = mime.includes('mp4') ? 'mp4' : 'webm';
      const blob = new Blob(chunks, { type: mime }), vu = URL.createObjectURL(blob), file = `${name}.${ext}`;
      o.querySelector('#vid-title').textContent = 'Your video';
      o.querySelector('.vid-stage').innerHTML = `<video src="${vu}" controls playsinline></video>`;
      const act = o.querySelector('#vid-act');
      act.innerHTML = `<a class="btn" href="${vu}" download="${file}">Save ${ext.toUpperCase()}</a>` +
        (navigator.canShare && navigator.canShare({ files: [new File([blob], file, { type: mime })] }) ? `<button class="btn" id="vid-share">Share…</button>` : '') +
        (ext === 'webm' ? `<span class="vid-note">This browser records WebM. Safari on iPhone records MP4, which posts anywhere.</span>` : '');
      const sh = o.querySelector('#vid-share'); if (sh) sh.onclick = () => navigator.share({ files: [new File([blob], file, { type: mime })] }).catch(() => { });
      const xb = o.querySelector('#vid-x'); xb.textContent = 'Close'; xb.onclick = () => { URL.revokeObjectURL(vu); o.remove() };
    };
    rec.start(250);
    // a beat of silence on screen, then play from the top; stop 1.5 s after the music ends (the room's tail)
    setTimeout(() => { if (cancelled) return; play(); t0 = performance.now(); started = true }, 600);
    const loop = () => {
      draw();
      if (started && !playing() && !endAt) endAt = performance.now() + 1500;
      if (endAt && performance.now() > endAt) { if (rec.state !== 'inactive') rec.stop(); return }
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
  }
  return { make };
})();
if (typeof window !== 'undefined') window.VIDEO = VIDEO;
const boxSize = () => { const w = $('cp-wrap'); return [Math.max(240, w.clientWidth - 2), Math.max(document.body.classList.contains('phone') ? 60 : 150, w.clientHeight - 2)] };

// ---------------------------------------------------------------- two-voice species (levels 1-8)
// ---------------------------------------------------------------- fifth species: rhythm chosen as you go
// Shared by both editors. R = rhythm (per bar [dur, kind]), B = pitches per bar (one per attack).
// Bars always add up: unwritten time is filled with empty attacks. Ties only start a bar after a
// half note; rests only at the very start; the last bar is a whole note.
const RHY = (() => {
  // free8: eighths anywhere, not just in pairs on the 2nd/4th quarter (Fux).
  // lead: Bach-style lines: any run of opening rests (half, quarter, eighth) and ties from any note
  // that ends at the barline. Fux keeps one opening half/quarter rest and ties from a half on beat 3.
  let free8 = false, lead = false;
  const barEvents = (R, B, b) => { let x = 0, k = 0; return R[b].map(([d, kind]) => { const e = { x, dur: d, kind, p: kind === 'a' ? B[b][k++] : null }; x += d; return e }) };
  const setBar = (R, B, b, evs) => { R[b] = evs.map(e => [e.dur, e.kind]); B[b] = evs.filter(e => e.kind === 'a').map(e => e.p || null) };
  function pieces(from, to, first) {
    const out = []; let t = from;
    while (t < to) { const sz = [4, 2, 1].find(z => t % z === 0 && t + z <= to); out.push({ x: t, dur: sz, kind: 'a', p: null }); t += sz }
    if (first && out.length) { out[0].kind = first.kind; out[0].p = first.p }
    return out;
  }
  function write(R, B, b, x, d, kind, p) {
    const out = [];
    for (const e of barEvents(R, B, b)) {
      const end = e.x + e.dur;
      if (end <= x || e.x >= x + d) { out.push(e); continue }
      if (e.x < x) out.push(...pieces(e.x, x, e));
      if (end > x + d) out.push(...pieces(x + d, end, null));
    }
    out.push({ x, dur: d, kind, p });
    out.sort((a, b2) => a.x - b2.x);
    setBar(R, B, b, out);
    // a tie needs a half note right before it
    for (let k = 1; k < R.length; k++) {
      if (R[k][0][1] !== 't') continue;
      const pv = R[k - 1][R[k - 1].length - 1];
      if (!(pv[1] !== 'r' && (lead || pv[0] === 4))) { const ev = barEvents(R, B, k); ev[0].kind = 'a'; ev[0].p = null; setBar(R, B, k, ev) }
    }
  }
  // a value that runs past the barline becomes tied notes (or rests, bar by bar)
  function span(R, B, b, x, d, kind, p) {
    let left = d, bb = b, xx = x, k = kind, pp = p;
    while (left > 0 && bb < R.length) {
      const len = Math.min(left, 8 - xx);
      write(R, B, bb, xx, len, k, pp);
      left -= len; bb++; xx = 0;
      if (k === 'a') { k = 't'; pp = null }
    }
  }
  const fresh = bars => Array.from({ length: bars }, (_, b) => b === 0 ? [[4, 'r'], [4, 'a']] : b === bars - 1 ? [[8, 'a']] : [[4, 'a'], [4, 'a']]);
  const toBars = (R, flat) => { let k = 0; return R.map(bar => bar.filter(x => x[1] === 'a').map(() => flat[k++] || null)) };
  // cu = { sl, b, x, last } for the selected slot
  const setFree8 = b => { free8 = !!b };
  // Bach-style lines (lead): any value from a whole note (dotted too) down to an eighth, at any eighth, tied over
  // barlines as needed, up to the final bar. Fux: inside the bar, eighths in pairs on the weak quarters.
  const LEAD_D = [1, 2, 3, 4, 6, 8, 12];
  const durOk = (d, cu) => {
    if (!cu || cu.last) return false;
    if (lead && cu.nb) return LEAD_D.includes(d) && (d !== 1 || free8) && cu.b * 8 + cu.x + d <= (cu.nb - 1) * 8;
    return cu.x + d <= 8 && (d === 1 ? free8 || [2, 3, 6, 7].includes(cu.x) : d >= 3 ? cu.x % 2 === 0 : true);
  };
  const canTie = (R, cu) => !!cu && !cu.sl.rest && cu.b < R.length - 2 && (lead ? cu.x + cu.sl.dur === 8 : cu.x === 4 && cu.sl.dur === 4);
  // how long the tied-over part is: Fux a half note, Bach-style the same value as the note
  const tieLen = cu => lead ? cu.sl.dur : 4;
  // the tie key in Fux's florid line cycles: untied -> tied for a half -> tied for a quarter -> untied
  // (a half on beat 3 tied into a quarter on 1: Izzy, 2026-12-13). Returns [length, kind] to write.
  const tieCycle = (nb, cu) => nb[0][1] !== 't' ? [tieLen(cu), 't'] : !lead && nb[0][0] === 4 ? [2, 't'] : [nb[0][0], 'a'];
  const setLead = b => { lead = !!b };
  const restLen = d => lead ? d : (d >= 4 ? 4 : 2);
  const canRest = (cu, dur, R) => {
    if (!cu) return false;
    if (!lead) return cu.sl.start === 0 && dur >= 2;
    // Bach-style: a rest of the chosen value anywhere before the final bar
    return durOk(restLen(dur), cu);
  };
  // opts.dots: offer dotted halves and quarters (canons; Fux's florid line has none)
  // the note a tie applies to: the selected one, or the one just written before the cursor
  // (when the cursor is the first note of the bar after it), so "type, then tie" works
  const tieTarget = (R, cu, prev) => canTie(R, cu) ? cu : prev && cu && prev.b + 1 === cu.b && !prev.sl.rest && canTie(R, prev) ? prev : null;
  function keys(el, R, cu, dur, on, opts = {}) {
    const tt = tieTarget(R, cu, opts.prev);
    const tieOn = !!tt && R[tt.b + 1][0][1] === 't';
    const ct = !!tt, dotted = dur === 6 || dur === 3 || dur === 12, base = dotted ? dur / 1.5 : dur;
    el.hidden = false;
    el.innerHTML = [...(lead ? [[8, ICON.whole, 'whole note']] : []), [4, ICON.half, 'half note'], [2, ICON.quarter, 'quarter note'], [1, ICON.eighth, 'eighth note']].map(([d, g, nm]) =>
      `<button class="nk rk" data-d="${d}" aria-pressed="${base === d}" aria-label="${nm}" ${durOk(d, cu) || (cu && cu.last) ? '' : 'disabled'}>${g}</button>`).join('')
      + (opts.dots ? `<button class="nk rk" data-k="dot" aria-pressed="${dotted}" aria-label="dotted" ${dotted || (base >= 2 && durOk(base * 1.5, cu)) ? '' : 'disabled'}>${ICON.dot}</button>` : '')
      + (() => { const rl = restLen(dur), nm = rl >= 4 ? 'half' : rl >= 2 ? 'quarter' : 'eighth';
        return `<button class="nk rk" data-k="rest" aria-label="${nm} rest" ${canRest(cu, dur, R) ? '' : 'disabled'}>${rl >= 4 ? ICON.halfRest : rl >= 2 ? ICON.quarterRest : ICON.eighthRest}</button>` })()
      + `<button class="nk rk" data-k="tie" aria-pressed="${!!(ct && tieOn)}" aria-label="tie into the next bar" ${ct ? '' : 'disabled'}>${ICON.tie}</button>`;
    // a value key picks the plain value (like notation software); the dot then dots it
    el.querySelectorAll('[data-d]').forEach(k => k.onclick = () => on.dur(+k.dataset.d));
    const dk = el.querySelector('[data-k=dot]'); if (dk) dk.onclick = () => on.dur(dotted ? base : base * 1.5);
    el.querySelector('[data-k=rest]').onclick = on.rest;
    el.querySelector('[data-k=tie]').onclick = on.tie;
  }
  return { barEvents, setBar, write, span, fresh, toBars, durOk, canTie, tieTarget, tieLen, tieCycle, canRest, restLen, keys, setFree8, setLead };
})();

const CPV = (() => {
  const C = CPT;
  let c = null, s = null, save = null, solvedCb = null, sel = 0, live = false, showModel = false, flip = false, issues = [], verdict = null, playing = [], playTimer = null, g = null;
  const defaultR5 = c => RHY.fresh(c.cf.length);
  const emptyBars = r => r.map(bar => bar.filter(x => x[1] === 'a').map(() => null));
  const shiftOf = () => c.above ? -c.inv : c.inv;

  function load(ch, state, saveFn, onSolved) {
    RHY.setFree8(false); RHY.setLead(false);
    stop(); c = ch; s = state; save = saveFn; solvedCb = onSolved;
    AU.setKey(c.mode, 0);
    if (!s.rhythm) s.rhythm = c.rhythm || defaultR5(c);
    if (!s.bars) s.bars = emptyBars(s.rhythm);
    showModel = false; flip = false; verdict = null; dur = 4;
    sel = Math.max(0, slots().findIndex(z => !z.rest));
    tools(); refresh();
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
    return flip ? f.map(p => p ? { d: p.d + shiftOf(), a: p.a } : null) : f;
  };
  const readonly = () => showModel || flip;
  function slots() {
    const out = []; let t = 0;
    rhythm().forEach((bar, b) => { let k = 0; for (const [dur, kind] of bar) { if (kind === 'a') { out.push({ b, k, start: t, dur }); k++ } else if (kind === 'r' && c.species === 5) out.push({ b, start: t, dur, rest: true }); t += dur } });
    return out;
  }
  function evaluate(full) {
    if (flip) {
      const f = showModel ? c.model.pitches : s.bars.flat();
      issues = C.check(c, rhythm(), f, full).filter(i => i.rule.startsWith('inv-'));
    } else issues = C.check(ch(), rhythm(), flat(), full);
  }
  function refresh() {
    if (showModel || flip) { evaluate(showModel); verdict = null }
    else if (CHK.on) {
      const fl = flat(), missing = fl.filter(x => !x).length;
      issues = C.check(c, rhythm(), fl, missing === 0);
      const was = s.solved;
      verdict = judgeLine(issues, missing, s, solvedCb, () => play(true));
      if (s.solved !== was) save();
    } else { issues = []; verdict = null }
    $('cp-rhythm').style.display = 'none';
    draw(); issueList(); rhythmKeys(); LAD.buttons({ live: CHK.on, model: showModel });
  }

  // --- fifth species: note values chosen as you go (like notation software); see RHY
  let dur = 4;
  const write = (b, x, d, kind, p) => RHY.write(s.rhythm, s.bars, b, x, d, kind, p);
  function cursor(k = sel) { const sl = slots()[k]; return sl ? { sl, b: sl.b, x: sl.start % 8, last: sl.b === s.rhythm.length - 1 } : null }
  const slotIndex = cu => slots().findIndex(z => z.start === cu.b * 8 + cu.x && !z.rest);
  function selectAt(t) { const i = slots().findIndex(z => z.start >= t); sel = i < 0 ? slots().length - 1 : i }
  const durOk = RHY.durOk;
  function rhythmKeys() {
    const el = $('cp-rhy');
    if ((c.species === 2 || c.species === 3) && !readonly()) {
      // Fux allows either opening: on the downbeat, or after a half (2nd species) / quarter (3rd) rest
      const len = c.species === 2 ? 4 : 2, on = s.rhythm[0][0][1] === 'r';
      el.hidden = false;
      el.innerHTML = `<button class="nk rk" data-k="orest" aria-pressed="${on}" aria-label="start after a rest">${len === 4 ? ICON.halfRest : ICON.quarterRest}</button>`
        + `<span class="rk-note">${on ? 'Starting after a rest. Tap to start on the downbeat instead.' : 'Starting on the downbeat. Tap to start after a rest instead.'}</span>`;
      el.querySelector('[data-k=orest]').onclick = () => { write(0, 0, len, on ? 'a' : 'r', null); selectAt(on ? 0 : len); verdict = null; save(); refresh() };
      return;
    }
    if (c.species === 4 && !readonly()) {
      // fourth species: the chain of ties, which Fux lets you break when no tie works
      const cu = cursor(), ct = RHY.canTie(s.rhythm, cu), on = ct && s.rhythm[cu.b + 1][0][1] === 't';
      el.hidden = false;
      el.innerHTML = `<button class="nk rk" data-k="tie" aria-pressed="${on}" aria-label="tie into the next bar" ${ct ? '' : 'disabled'}>${ICON.tie}</button>`
        + `<span class="rk-note">${!ct ? 'Select a note on beat 3 to tie or untie it.' : on ? 'Tied over the barline. Tap to break the chain here.' : 'Chain broken: the next bar is second species. Tap to tie again.'}</span>`;
      el.querySelector('[data-k=tie]').onclick = tie;
      return;
    }
    if (c.species !== 5 || readonly()) { el.hidden = true; el.innerHTML = ''; return }
    RHY.keys(el, s.rhythm, cursor(), dur, { dur: setDur, rest, tie }, { prev: sel > 0 ? cursor(sel - 1) : null });
  }
  // a note-value key sets the value for the next notes and reshapes the selected one (keeping its pitch)
  function setDur(d) {
    dur = d;
    const cu = cursor();
    if (cu && !cu.last && durOk(d, cu)) {
      const cur = cu.sl.k !== undefined ? s.bars[cu.b][cu.sl.k] : null;
      write(cu.b, cu.x, d, 'a', cur); selectAt(cu.b * 8 + cu.x); verdict = null; save();
    }
    refresh();
  }
  function rest() {
    const cu = cursor(); if (!cu || cu.sl.start !== 0) return;
    write(0, 0, dur >= 4 ? 4 : 2, 'r', null); selectAt(dur >= 4 ? 4 : 2); verdict = null; save(); refresh();
  }
  // lastTie: the tie key pressed again right after a tie (cursor not moved) keeps working on that tie,
  // so repeated presses cycle it instead of tying the next note
  let lastTie = null;
  function tie() {
    const again = lastTie && lastTie.sel === sel && s.rhythm[lastTie.src.b + 1][0][1] === 't';
    const cu = again ? cursor(lastTie.si) : RHY.tieTarget(s.rhythm, cursor(), sel > 0 ? cursor(sel - 1) : null); if (!cu) return;
    const nb = s.rhythm[cu.b + 1];
    // fourth species: tie or untie a half. Florid: untied -> half -> quarter -> untied (RHY.tieCycle)
    const [len, kind] = c.species === 5 ? RHY.tieCycle(nb, cu) : nb[0][1] === 't' ? [4, 'a'] : [4, 't'];
    write(cu.b + 1, 0, len, kind, null);
    if (kind === 't') selectAt((cu.b + 1) * 8 + len); // carry on after the tied note
    lastTie = kind === 't' ? { sel, src: cu, si: slotIndex(cu) } : null;
    verdict = null; save(); refresh();
  }
  // species 5: write a pitch with the chosen value at the cursor, then move past it
  function florid(n) {
    const cu = cursor(); if (!cu) return false;
    if (cu.last) return setNote(n);
    if (n && (n.d < c.lo - 4 || n.d > c.hi + 4)) { toast('That’s out of range for this line'); return false }
    const d = durOk(dur, cu) ? dur : [4, 2, 1].find(z => durOk(z, cu)) || 2;
    write(cu.b, cu.x, d, 'a', n); verdict = null; save();
    if (n) AU.note(n, 0, 0.5);
    selectAt(cu.b * 8 + cu.x + d); refresh(); return 'moved';
  }

  // --- drawing
  function spec() {
    const k = ch(), cpV = k.above ? 0 : 1, cfV = 1 - cpV;
    const cfEv = k.cf.map((n, b) => ({ start: b * 8, dur: 8, kind: 'a', p: n, cls: 'cf' }));
    const cpEv = C.build(rhythm(), flat()).map(e => ({ ...e, cls: 'cp' }));
    const voices = [];
    voices[cpV] = { name: '', ev: cpEv }; voices[cfV] = { name: '', ev: cfEv };
    const sl = slots()[sel];
    return {
      bars: k.cf.length, sig: 0, minDur: { 1: 8, 2: 4, 3: 2, 4: 4, 5: 2 }[k.species], staves: [{ clef: 'treble', voices: [0] }, { clef: 'bass', voices: [1] }], voices,
      acc: n => n.a === 1 ? '♯' : n.a === -1 ? '♭' : '', pairs: [[0, 1]], figs: [],
      sel: !readonly() && sl ? { t: sl.start, dur: sl.dur, v: cpV } : null,
      marks: issues.map(i => ({ v: cpV, i: i.at, err: i.err })), rcells: null,
    };
  }
  function draw() {
    const sp = spec(), [W, H] = boxSize();
    g = SCORE.layout(sp, W, H);
    SCORE.draw($('cp-staff'), sp, g);
    SCORE.mini(sp, g); SCORE._redraw = draw;
    SCOPE.set(passage(0), sp.sel ? sp.sel.t : 0); SCOPE.place();
    if (sp.sel) SCORE.reveal(g, sp.sel.t);
  }
  function issueList() {
    const el = $('cp-issues'), ev = C.build(rhythm(), flat());
    let head = '';
    glowNext(!showModel && verdict && verdict.ok);
    if (showModel) head = `<div class="verdict">Model answer (one of many). <button class="btn mini" data-back>Back to yours</button></div>`;
    else if (flip) head = `<div class="verdict">Your line moved ${({ 7: 'an octave', 9: 'a tenth', 11: 'a twelfth' })[c.inv]} to the other side of the cantus (read only). The last two bars are free.</div>`;
    else if (verdict) head = `<div class="verdict ${verdict.ok ? 'ok' : ''}">${esc(verdict.text)}</div>`;
    else if (!CHK.on) head = c.species === 5
      ? `<div class="cp-info">Pick a note value, then tap note names: each note takes the chosen value and the cursor moves past it. A value key also reshapes the selected note. Rests only at the start; ties from a half note into the next bar (tap the tie key again to hold it for a quarter instead of a half).</div>`
      : `<div class="cp-info">Tap a note name to write the selected note; it moves on by itself. Turn on Check to see mistakes as you write.</div>`;
    el.innerHTML = head + issues.map(i => `<div class="iss ${i.err ? 'e' : 'w'}" data-at="${i.at}"><i></i><b>bar ${Math.floor(ev[i.at].start / 8) + 1}</b><span>${esc(i.msg)}</span></div>`).join('');
  }

  // --- editing
  function curNote() { const sl = slots()[sel]; return sl && !sl.rest ? s.bars[sl.b][sl.k] : null }
  function setNote(n) {
    if (readonly()) return false;
    const sl = slots()[sel]; if (!sl) return false;
    if (n && (n.d < c.lo - 4 || n.d > c.hi + 4)) { toast('That’s out of range for this line'); return false }
    if (sl.rest) write(sl.b, sl.start % 8, sl.dur, 'a', n); // a rest becomes a note (or an empty spot)
    else s.bars[sl.b][sl.k] = n;
    verdict = null; save();
    if (n) AU.note(n, 0, 0.5);
    refresh(); return true;
  }
  // the last written note before the cursor
  function prevFilled() {
    const sl = slots()[sel]; if (!sl) return null;
    let p = null; for (const e of C.build(s.rhythm, s.bars.flat())) { if (e.start >= sl.start) break; if (e.kind === 'a' && e.p) p = e.p }
    return p;
  }
  function defaultNote() {
    const sl = slots()[sel], pf = prevFilled();
    if (pf) return { d: pf.d, a: 0 };
    return { d: c.cf[sl.b].d + (c.above ? 4 : -7), a: 0 };
  }
  function refNote() { return prevFilled() || curNote() || defaultNote() }
  function letter(L) {
    if (readonly() || !slots()[sel]) return;
    const d = SCORE.nearest(L, refNote().d, c.lo, c.hi);
    if (c.species === 5) { const r = florid({ d, a: 0 }); if (r === true && sel < slots().length - 1) move(1); return }
    if (setNote({ d, a: 0 }) && sel < slots().length - 1) move(1);
  }
  function acc(a) { const n = curNote(); if (n) setNote({ d: n.d, a }) }
  function octave(k) { const n = curNote(); if (n) setNote({ d: n.d + 7 * k, a: n.a }) }
  function step(dd) { const n = curNote() || defaultNote(); setNote({ d: n.d + (curNote() ? dd : 0), a: 0 }) }
  function move(k) { const n = slots().length; sel = Math.max(0, Math.min(n - 1, sel + k)); refresh() }
  function clearAll() {
    if (readonly()) return;
    confirmBox('Clear your line?', 'All your notes in this exercise are erased. Stars you already earned stay.').then(y => {
      if (!y) return;
      if (c.species === 5) s.rhythm = JSON.parse(JSON.stringify(c.rhythm || defaultR5(c)));
      s.bars = emptyBars(s.rhythm);
      sel = Math.max(0, slots().findIndex(z => !z.rest)); save(); refresh();
    });
  }
  // Check is a toggle: on = mistakes marked live
  function check() {
    CHK.set(!CHK.on);
    if (CHK.on) { s.checks = (s.checks || 0) + 1; save() }
    refresh();
  }
  function stop() { SCOPE.back(); AU.calm(); playing.forEach(o => { try { o.stop() } catch (e) { } }); playing = []; clearInterval(playTimer); const ph = $('cp-ph'); if (ph) ph.innerHTML = ''; $('cp-play').textContent = '▶\uFE0E Play' }
  // the whole passage as AU.play items (so a bar tunes the same wherever playback starts); notes before s0 are muted.
  // SCOPE uses the same list (s0 = 0) so the scope shows exactly the tuning playback would use
  function passage(s0) {
    const ev = C.build(rhythm(), flat()), e8 = 0.21, list = [];
    ch().cf.forEach((n, b) => list.push({ v: 'cf', n, a: b * 8, b: b * 8 + 8, t: (b * 8 - s0) * e8, dur: 8 * e8 * 0.98, type: 'sine', vol: 0.12, mute: b * 8 < s0 }));
    ev.forEach((e, i) => {
      const cont = e.kind === 't' && e.start === s0;
      if (!e.p || !(e.kind === 'a' || cont)) return;
      let dur = e.dur; const nx = ev[i + 1]; if (nx && nx.kind === 't') dur += nx.dur;
      list.push({ v: 'u', n: e.p, a: e.start, b: e.start + dur, t: (e.start - s0) * e8, dur: dur * e8 * 0.95, type: 'triangle', vol: 0.15, mute: e.start < s0, cont });
    });
    return list;
  }
  // plays from the start of the highlighted bar (or from the top)
  function play(fromTop) {
    if (playing.length) { stop(); return }
    const sl = slots()[sel], s0 = fromTop || readonly() || !sl ? 0 : sl.b * 8, e8 = 0.21;
    const list = passage(s0);
    playing = AU.play(list).filter(Boolean);
    $('cp-play').textContent = '■ Stop';
    const t0 = performance.now(), total = c.cf.length * 8;
    playTimer = setInterval(() => {
      const t = AU.timing ? AU.timing.at((performance.now() - t0) / 1000) : s0 + (performance.now() - t0) / 1000 / e8;
      if (t > total + 1.5) { stop(); return }
      const ph = $('cp-ph'); if (ph && g) { ph.innerHTML = SCORE.playhead(g, t); SCORE.reveal(g, t) } SCOPE.at(t)
    }, 40);
  }

  // --- engine interface for LAD
  function cmd(k) {
    if (k[0] === 'L' && k.length === 2) letter(+k[1]);
    else if (k === 'flat') acc(-1); else if (k === 'nat') acc(0); else if (k === 'sharp') acc(1);
    else if (k === 'oct-') octave(-1); else if (k === 'oct+') octave(1);
    else if (k === 'up') step(1); else if (k === 'down') step(-1); else if (k === 'prev') move(-1); else if (k === 'next') move(1);
    else if (k === 'del') setNote(null);
    else if (k === 'clear') clearAll();
    else if (k === 'play') play();
    else if (k === 'video') { if (playing.length) stop(); VIDEO.make({ sp: spec(), play: () => play(true), playing: () => playing.length > 0, stop, name: 'counterpoint-' + new Date().toISOString().slice(0, 10) }) }
    else if (k === 'check') check();
    else if (k === 'model') {
      if (!showModel && !s.solved) confirmBox('Show the model answer?', 'You can still solve it yourself afterwards.').then(y => { if (y) { showModel = true; refresh() } });
      else { showModel = !showModel; refresh() }
    }
  }
  // a tap selects (it never writes a pitch); on fifth species the cells above the bars change the rhythm
  function tap(ev) {
    if (readonly() || !g) return;
    const svg = $('cp-staff'), r = svg.getBoundingClientRect();
    const hp = SCORE.hit(g, (ev.clientX - r.left) * (g.W / r.width), (ev.clientY - r.top) * (g.H / r.height));
    let best = 0, bd = 1e9;
    slots().forEach((sl, i) => { const d = Math.abs(sl.start + Math.min(sl.dur, 2) / 2 - hp.t); if (d < bd) { bd = d; best = i } });
    sel = best; refresh();
  }
  function issueClick(at) {
    if (readonly()) return;
    const evs = C.build(rhythm(), flat());
    let a = at; while (a > 0 && evs[a].kind === 't') a--;
    const i = slots().findIndex(z => z.start === evs[a].start); if (i >= 0) sel = i; refresh();
  }
  function key(ev) {
    const k = ev.key;
    if (k === 'ArrowUp') { ev.preventDefault(); step(1) } else if (k === 'ArrowDown') { ev.preventDefault(); step(-1) }
    else if (k === 'ArrowLeft') { ev.preventDefault(); move(-1) } else if (k === 'ArrowRight' || k === 'Tab') { ev.preventDefault(); move(1) }
    else if (k === 'Backspace' || k === 'Delete') { ev.preventDefault(); setNote(null) }
    else if (k === ' ') { ev.preventDefault(); play() } else if (k === 'Enter') { ev.preventDefault(); check() }
    else if (k === '#') acc(1); else if (k === '-') acc(-1); else if (k === '=') acc(0);
    else if (k === ',' || k === '<') octave(-1); else if (k === '.' || k === '>') octave(1);
    else if (c.species === 5 && /^[543]$/.test(k)) setDur({ 5: 4, 4: 2, 3: 1 }[k]);
    else if (c.species === 5 && k === '0') rest(); else if (c.species === 5 && (k === 't' || k === 'T')) tie();
    else if (/^[a-gA-G]$/.test(k)) { ev.preventDefault(); letter('CDEFGAB'.indexOf(k.toUpperCase())) }
  }
  function rhythmClick() { }
  function redraw() { if (c) draw() }
  return { load, cmd, tap, key, issueClick, rhythmClick, redraw, stop };
})();

// ---------------------------------------------------------------- multi-voice editor (levels 9-24)
const PLV = (() => {
  const P = POLY, C = CPT;
  let D = null, p = null, s = null, save = null, solvedCb = null, ro = false, av = 0, sel = 0, live = false, showModel = false, issues = [], verdict = null, playing = [], playTimer = null, ed = [], hk = null, staves = [], g = null;
  // florid (fifth-species) voices: you choose the rhythm; it lives in s.fr[v], the pitches in s.user[v]
  let free = [], dur = 4, harmonic = false, bach = false, flip = false;
  // a bar picked just for listening (nothing to write there): { t, v }; Play starts from it
  let listen = null;

  function load(pz, state, saveFn, onSolved, opts = {}) {
    stop(); D = pz; p = pz.puzzle; s = state; save = saveFn; solvedCb = onSolved; ro = !!opts.readonly; showModel = false; flip = false; listen = null;
    hk = P.home(p.cfg); staves = pz.staves; ed = P.editable(p);
    harmonic = (p.cfg.chords || []).length > 0;
    // Bach-style lines (harmonic counterpoint, free countersubject): eighths anywhere, any opening rests
    bach = harmonic || !!p.cfg.indep || !!p.cfg.free; RHY.setFree8(bach); RHY.setLead(bach);
    free = p.voices.map((pv, v) => !ro && (pv.free || pv.species === 5) && !(pv.copies || []).length && ed[v].some(Boolean));
    if (free.some(Boolean)) {
      s.fr = s.fr || {};
      free.forEach((f, v) => { if (f && !s.fr[v]) { s.fr[v] = freshFor(v); if (s.user) s.user[v] = null } });
    }
    AU.setKey(p.cfg.fin, p.cfg.tonal ? p.cfg.tacc : 0);
    if (!s.user) s.user = p.voices.map(() => null);
    syncUser();
    ed = P.editable(cur());
    av = ed.findIndex(r => r.some(Boolean)); if (av < 0) av = 0;
    sel = 0; showModel = false; verdict = null; issues = opts.issues || []; dur = 4;
    if (free[av]) sel = Math.max(0, slots().findIndex(z => !z.rest));
    tools(); refresh();
  }
  // a free voice's starting rhythm: its locked bars as given, then half notes, a whole at the end
  function freshFor(v) {
    const pv = p.voices[v], L = pv.lock || 0, n = pv.rhythm.length;
    if (!L && harmonic) return Array.from({ length: n }, (_, b) => b === n - 1 ? [[8, 'a']] : [[4, 'a'], [4, 'a']]);
    if (!L) return RHY.fresh(n);
    return pv.rhythm.map((bar, b) => b < L ? bar.map(e => [...e]) : b === n - 1 ? [[8, 'a']] : [[4, 'a'], [4, 'a']]);
  }
  // a free voice keeps the given notes of its locked bars
  function lockGiven(v) {
    const pv = p.voices[v], k = P.attacks(pv.rhythm.slice(0, pv.lock || 0)), g = Array(P.attacks(s.fr[v])).fill(null);
    for (let i = 0; i < k && i < g.length; i++) g[i] = pv.given[i];
    return g;
  }
  // the same line in note values f times as long, re-barred and tied (mirrors levels.rs)
  function scaleR(bars, f) {
    const out = Array.from({ length: bars.length * f }, () => []); let t = 0;
    for (const bar of bars) for (const [d, k] of bar) {
      let tt = t * f, dd = d * f, kk = k;
      while (dd > 0) { const b = Math.floor(tt / 8), x = Math.min(dd, 8 - tt % 8); out[b].push([x, kk]); tt += x; dd -= x; if (kk === 'a') kk = 't' }
      t += d;
    }
    return out;
  }
  // a canon's follower follows the leader you are writing: rest, your opening bars (doubled in
  // augmentation), then its own coda
  function follower() {
    const c = D.canon, lead = s.fr[c.lead], pf = p.voices[c.foll];
    const body = c.aug > 1 ? scaleR(lead.slice(0, c.m), c.aug) : lead.slice(0, c.m).map(b => b.map(e => [...e]));
    const rhythm = [...Array.from({ length: c.delay }, () => [[8, 'r']]), ...body, ...pf.rhythm.slice(-c.coda)];
    const count = P.attacks(lead.slice(0, c.m));
    return { ...pf, rhythm, given: Array(P.attacks(rhythm)).fill(null), copies: pf.copies.map(cp => ({ ...cp, count })) };
  }
  // the puzzle as written: free voices take your rhythm (the model keeps its own)
  // invertible counterpoint: the first voice moved by cfg.inv to the other side of the second (read only)
  const canFlip = () => !ro && p.cfg.inv !== null && p.cfg.inv !== undefined && p.voices.length >= 2;
  function flipped() {
    const q = base(), n = P.assemble(q, user()), dd = p.cfg.inv;
    const moved = n[0].map(x => x ? P.transpose(hk, x, dd) : null);
    const cfg = { ...p.cfg, inv: null, answer: null, start: false, end: false, arrive: [], indep: null };
    const voices = [{ ...q.voices[1], given: n[1], copies: [] }, { ...q.voices[0], name: 'Inverted ' + q.voices[0].name, given: moved, copies: [], free: false }, ...q.voices.slice(2).map((v, k) => ({ ...v, given: n[k + 2], copies: [] }))];
    return { cfg, voices };
  }
  // clefs for the inverted view: by the notes' register, or the voice's own clef while it's empty
  const origClef = v => { const st = staves.find(x => x.voices.includes(v)); return st ? st.clef : 'treble' };
  const flipStaves = q => q.voices.map((v, i) => { const ns = v.given.filter(Boolean), o = i === 0 ? 1 : i === 1 ? 0 : i; return { clef: ns.length ? (ns.reduce((a, x) => a + x.d, 0) / ns.length < 26 ? 'bass' : 'treble') : origClef(o), voices: [i] } });
  function cur() { return flip ? flipped() : base() }
  // fourth species in 3-4 voices (Izzy, 2026-12-14): bars where you broke the chain of ties (s.lig[v] = bar
  // indices) start with an attack, so that bar follows second species; the given notes make room for it
  const ligBars = v => (s && s.lig && s.lig[v]) || [];
  function broke(pv, bars) {
    const rhythm = pv.rhythm.map((bar, b) => bars.includes(b) && bar[0][1] === 't' ? [[bar[0][0], 'a'], ...bar.slice(1)] : bar);
    const given = []; let k = 0;
    pv.rhythm.forEach((bar, b) => bar.forEach((e, j) => {
      if (j === 0 && e[1] === 't' && bars.includes(b)) given.push(null);
      else if (e[1] === 'a') given.push(pv.given[k++]);
    }));
    return { ...pv, rhythm, given };
  }
  function base() {
    const lig = p.voices.some((pv, v) => ligBars(v).length);
    if (showModel || (!free.some(Boolean) && !lig)) return p;
    const voices = p.voices.map((pv, v) => free[v] ? { ...pv, rhythm: s.fr[v], given: lockGiven(v) } : ligBars(v).length ? broke(pv, ligBars(v)) : pv);
    if (D.canon && free[D.canon.lead]) voices[D.canon.foll] = follower();
    return { cfg: p.cfg, voices };
  }
  // keep each voice's notes in step with its (possibly changed) rhythm; a canon follower keeps its coda
  function syncUser() {
    if (showModel) return;
    base().voices.forEach((pv, v) => {
      const n = P.attacks(pv.rhythm), u = s.user[v];
      if (u && u.length === n) return;
      if (D.canon && v === D.canon.foll) {
        const codaN = P.attacks(p.voices[v].rhythm.slice(-D.canon.coda)), keep = (u || []).slice(-codaN);
        s.user[v] = [...Array(Math.max(0, n - codaN)).fill(null), ...(keep.length === codaN ? keep : Array(codaN).fill(null))];
      } else s.user[v] = Array.from({ length: n }, (_, i) => (u && u[i]) || null);
    });
  }
  // melodic style notes on notes you can't change (a given subject's leaps) are just noise
  const MEL = new Set(['recover', 'leap6', 'repeat', 'leaps', 'outline', 'minor7']);
  function prune(is) {
    const q = cur();
    return is.filter(i => {
      if (i.err || !MEL.has(i.rule)) return true;
      const flat = q.voices[i.v].rhythm.flat();
      if (!flat[i.at] || flat[i.at][1] !== 'a') return true;
      const k = flat.slice(0, i.at).filter(e => e[1] === 'a').length;
      return !q.voices[i.v].given[k];
    });
  }
  const editVoices = () => ed.map((r, v) => r.some(Boolean) ? v : -1).filter(v => v >= 0);
  function tools() {
    const el = $('cp-tools'), vs = editVoices();
    el.innerHTML = (ro || vs.length < 2 || flip ? '' : vs.map(v => `<button class="vchip" data-v="${v}" aria-pressed="${v === av}">${esc(p.voices[v].name.split(' ')[0])}</button>`).join(''))
      + (canFlip() ? `<button class="vchip" id="pl-flip" aria-pressed="${flip}" title="Your line moved to the other side, as the inversion check hears it">⇅ Inverted</button>` : '');
    el.querySelectorAll('[data-v]').forEach(b => b.onclick = () => { setVoice(+b.dataset.v) });
    const fb = $('pl-flip'); if (fb) fb.onclick = () => { flip = !flip; verdict = null; tools(); refresh() };
  }
  function setVoice(v, t) {
    listen = null;
    if (t === undefined) t = (slots()[sel] || {}).start || 0;
    av = v; const sl = slots(); let best = 0;
    sl.forEach((x, i) => { if (Math.abs(x.start - t) < Math.abs(sl[best].start - t)) best = i });
    if (sl[best] && sl[best].rest && sl[best + 1]) best++; // land on the first note, not the opening rest
    sel = best; tools(); refresh();
  }
  const user = () => showModel ? D.model : s.user;
  const notes = () => flip ? P.assemble(cur(), cur().voices.map(() => [])) : P.assemble(cur(), user());
  const readonly = () => ro || showModel || flip;
  function events() { const n = notes(); return cur().voices.map((v, i) => C.build(v.rhythm, n[i])) }
  function slots(v = av) {
    const out = [], q = cur(), e = P.editable(q)[v], fl = free[v] && !showModel; let t = 0, k = 0;
    q.voices[v].rhythm.forEach((bar, b) => { for (const [d, kind] of bar) { if (kind === 'a') { if (e[k]) out.push({ v, k, b, start: t, dur: d }); k++ } else if (kind === 'r' && fl) out.push({ v, b, start: t, dur: d, rest: true }); t += d } });
    return out;
  }
  function evaluate(full) { if (!ro) issues = prune(P.check(cur(), notes(), full)) }
  function refresh() {
    syncUser();
    ed = P.editable(cur());
    if (sel >= slots().length) sel = Math.max(0, slots().length - 1);
    if (!ro) {
      if (showModel || flip) { evaluate(true); verdict = null }
      else if (CHK.on) {
        const n = notes(); let missing = 0;
        ed.forEach((r, v) => r.forEach((e, k) => { if (e && !n[v][k]) missing++ }));
        issues = prune(P.check(cur(), n, missing === 0));
        const was = s.solved;
        verdict = judgeLine(issues, missing, s, solvedCb, () => play(true));
        if (s.solved !== was) save();
      } else { issues = []; verdict = null }
    }
    $('cp-rhythm').style.display = 'none';
    draw(); issueList(); rhythmKeys(); if (!ro) LAD.buttons({ live: CHK.on, model: showModel });
  }
  function signature() { if (!hk.tonal) return 0; let n = 0; for (let l = 0; l < 7; l++) n += P.keyAcc(hk, l); return n }
  function accSym(n) { const k = P.keyAcc(hk, C.mod(n.d, 7)); return n.a === k ? '' : n.a === 1 ? '♯' : n.a === -1 ? '♭' : '♮' }
  function role(v, k) {
    if (ed[v][k]) return 'us';
    if ((cur().voices[v].copies || []).some(c => k >= c.to && k < c.to + c.count)) return 'cy';
    return 'gv';
  }
  function spec() {
    const evs = events(), q = cur(), nv = q.voices.length;
    const voices = evs.map((ev, v) => {
      let k = -1;
      return { name: q.voices[v].name.split(' ')[0], ev: ev.map(e => { if (e.kind === 'a') k++; return { ...e, cls: flip ? (v === 1 ? 'us' : 'gv') : role(v, Math.max(0, k)) } }) };
    });
    const figs = [];
    if ((p.cfg.figures || []).some(Boolean)) {
      let k = 0;
      for (const e of evs[nv - 1]) if (e.kind === 'a') { const f = p.cfg.figures[k++]; if (f && f.fig) figs.push({ t: e.start, lines: f.fig.split('/') }) }
    }
    const sl = slots()[sel];
    const pairs = []; for (let v = 0; v + 1 < nv; v++) pairs.push([v, v + 1]);
    return {
      bars: p.voices[0].rhythm.length, sig: signature(), staves: flip ? flipStaves(q) : staves, voices, acc: n => accSym(n), pairs, figs, minDur: fixedMin(),
      ghosts: (p.cfg.frame || []).map(f => ({ v: p.cfg.frame_v || 0, t: f.t, p: f.n })),
      sel: readonly() ? null : listen ? { t: listen.t, dur: 8, v: listen.v } : sl ? { t: sl.start, dur: sl.dur, v: av } : null,
      marks: issues.map(i => ({ v: i.v, i: i.at, err: i.err })), rcells: null,
    };
  }
  // note spacing from the exercise itself (any free voice may use eighths), never from what's written so far
  function fixedMin() {
    if (free.some(Boolean)) return 1;
    const ds = p.voices.flatMap(v => v.rhythm.flat().filter(e => e[1] !== 'r').map(e => e[0]));
    return ds.length ? Math.min(...ds) : 8;
  }
  function draw() {
    const sp = spec(), [W, H] = boxSize();
    g = SCORE.layout(sp, W, H);
    SCORE.draw($('cp-staff'), sp, g);
    SCORE.mini(sp, g); SCORE._redraw = draw;
    SCOPE.set(passage(0), sp.sel ? sp.sel.t : 0); SCOPE.place();
    if (sp.sel) SCORE.reveal(g, sp.sel.t);
  }
  function issueList() {
    if (ro) return;
    const el = $('cp-issues'), evs = events();
    let head = '';
    glowNext(!showModel && verdict && verdict.ok);
    if (showModel) head = `<div class="verdict">Model answer (one of many). <button class="btn mini" data-back>Back to yours</button></div>`;
    else if (flip) head = `<div class="verdict">Your line ${({ '-7': 'an octave lower', '-9': 'a tenth lower', '-11': 'a twelfth lower', '7': 'an octave higher' })[p.cfg.inv] || 'moved'}, on the other side of the ${esc(p.voices[1].name.split(' ')[0].toLowerCase())} voice (read only). <button class="btn mini" data-unflip>Back</button></div>`;
    else if (verdict) head = `<div class="verdict ${verdict.ok ? 'ok' : ''}">${esc(verdict.text)}</div>`;
    else if (!CHK.on) head = free[av] && D.canon
      ? `<div class="cp-info">Pick a note value (the dot makes it dotted), then tap note names. The follower copies your rhythm and notes automatically. Eighths go anywhere, and any note ending at the barline can tie into the next bar: type it, then tap the tie.</div>`
      : free[av] && harmonic
      ? `<div class="cp-info">${(p.cfg.frame || []).length ? 'Grey whole notes are the frame: each must sound on its downbeat (or right after an appoggiatura). ' : ''}Pick a note value (eighths anywhere, the dot makes it dotted), then tap note names. Chord tones are free; anything else must be a passing tone, neighbor, appoggiatura, escape tone, suspension or anticipation.</div>`
      : free[av] && bach
      ? `<div class="cp-info">Pick a note value (eighths anywhere, the dot makes it dotted), then tap note names. To come in late, write rests first: pick a value and tap the rest key (half + eighth puts you on the and of 3).</div>`
      : free[av]
      ? `<div class="cp-info">This line is florid: pick a note value, then tap note names. Each note takes the chosen value and the cursor moves past it. Rests only at the start; ties from a half note into the next bar (tap the tie key again to hold it for a quarter instead of a half).</div>`
      : `<div class="cp-info">Blue notes are yours, purple ones copy another voice. Tap a staff to pick a voice and spot, then use the note names.</div>`;
    el.innerHTML = head + issues.map(i => `<div class="iss ${i.err ? 'e' : 'w'}" data-at="${i.at}" data-v="${i.v}"><i></i><b>${esc(p.voices[i.v].name.split(' ')[0])} · bar ${Math.floor(evs[i.v][i.at].start / 8) + 1}</b><span>${esc(i.msg)}</span></div>`).join('');
  }

  // --- editing
  const curNote = () => { const sl = slots()[sel]; return sl && !sl.rest ? s.user[av][sl.k] : null };
  function setNote(n) {
    listen = null;
    if (readonly()) return false;
    const sl = slots()[sel]; if (!sl) return false;
    const pv = p.voices[av];
    if (n && (n.d < pv.lo - 4 || n.d > pv.hi + 4)) { toast('That’s out of range for this voice'); return false }
    if (sl.rest) writeFree(sl.b, sl.start % 8, sl.dur, 'a', n); // a rest becomes a note (or an empty spot)
    else s.user[av][sl.k] = n;
    verdict = null; save();
    if (n) AU.note(n, 0, 0.5);
    refresh(); return true;
  }
  // --- florid voices (see RHY)
  function writeFree(b, x, d, kind, n) {
    const B = RHY.toBars(s.fr[av], s.user[av]);
    RHY.span(s.fr[av], B, b, x, d, kind, n);
    s.user[av] = B.flat();
  }
  function cursor(k = sel) { const sl = slots()[k]; return sl ? { sl, b: sl.b, x: sl.start % 8, last: sl.b === s.fr[av].length - 1, nb: s.fr[av].length } : null }
  const slotIndex = cu => slots().findIndex(z => z.start === cu.b * 8 + cu.x && !z.rest);
  function selectAt(t) { const i = slots().findIndex(z => z.start >= t); sel = i < 0 ? slots().length - 1 : i }
  function rhythmKeys() {
    const el = $('cp-rhy');
    if (!ro && !readonly() && !free[av] && p.voices[av].species === 4) {
      // fourth species: the chain of ties, which Fux lets you break when no tie works (as in two voices)
      const sl = ligTarget(), R = cur().voices[av].rhythm;
      const ct = !!sl, on = ct && R[sl.b + 1][0][1] === 't';
      el.hidden = false;
      el.innerHTML = `<button class="nk rk" data-k="tie" aria-pressed="${on}" aria-label="tie into the next bar" ${ct ? '' : 'disabled'}>${ICON.tie}</button>`
        + `<span class="rk-note">${!ct ? 'Select a note on beat 3 to tie or untie it.' : on ? 'Tied over the barline. Tap to break the chain here.' : 'Chain broken: the next bar is second species. Tap to tie again.'}</span>`;
      el.querySelector('[data-k=tie]').onclick = ligTie;
      return;
    }
    if (ro || !free[av] || readonly()) { if (!ro) { el.hidden = true; el.innerHTML = '' } return }
    RHY.keys(el, s.fr[av], cursor(), dur, { dur: setDur, rest, tie }, { dots: !!D.canon || harmonic || !!D.dots, prev: sel > 0 ? cursor(sel - 1) : null });
  }
  function setDur(d) {
    dur = d;
    const cu = cursor();
    if (cu && !cu.last && RHY.durOk(d, cu)) {
      const n = cu.sl.rest ? null : s.user[av][cu.sl.k];
      writeFree(cu.b, cu.x, d, 'a', n); selectAt(cu.b * 8 + cu.x); verdict = null; save();
    }
    refresh();
  }
  function rest() {
    const cu = cursor(); if (!free[av] || !RHY.canRest(cu, dur, s.fr[av])) return;
    const d = RHY.restLen(dur), b = bach ? cu.b : 0, x = bach ? cu.x : 0;
    writeFree(b, x, d, 'r', null); selectAt(b * 8 + x + d); verdict = null; save(); refresh();
  }
  // break or remake the tie from the selected beat-3 note into the next bar (fourth-species voices)
  // the beat-3 note the tie key works on: the selected one, or (right after breaking) the one before the selected
  // downbeat of a broken bar, so a second press puts the tie back
  function ligTarget() {
    const ss = slots(), sl = ss[sel], R = cur().voices[av].rhythm;
    const ok = z => !!z && z.start % 8 === 4 && z.dur === 4 && z.b < R.length - 2;
    if (ok(sl)) return sl;
    if (sl && sl.start % 8 === 0 && ligBars(av).includes(sl.b) && ok(ss[sel - 1])) return ss[sel - 1];
    return null;
  }
  function ligTie() {
    const sl = ligTarget(), R = cur().voices[av].rhythm;
    if (!sl) return;
    const b = sl.b + 1, on = R[b][0][1] === 't';
    // the attack index of bar b's downbeat: your notes after it shift by one
    const k = R.slice(0, b).flat().filter(e => e[1] === 'a').length;
    s.lig = s.lig || {}; const L = new Set(ligBars(av));
    if (on) { L.add(b); s.user[av].splice(k, 0, null) } else { L.delete(b); s.user[av].splice(k, 1) }
    s.lig[av] = [...L].sort((x, y) => x - y);
    selectAtT(on ? b * 8 : sl.start); // broken: on to the new downbeat note, which you write next
    verdict = null; save(); refresh();
  }
  const selectAtT = t => { const i = slots().findIndex(z => z.start >= t && !z.rest); sel = i < 0 ? slots().length - 1 : i };
  let lastTie = null; // as in CPV: a repeated tie press keeps cycling the tie it just made
  function tie() {
    const again = lastTie && lastTie.sel === sel && lastTie.av === av && s.fr[av][lastTie.src.b + 1][0][1] === 't';
    const cu = again ? cursor(lastTie.si) : free[av] && RHY.tieTarget(s.fr[av], cursor(), sel > 0 ? cursor(sel - 1) : null); if (!cu) return;
    const [len, kind] = RHY.tieCycle(s.fr[av][cu.b + 1], cu);
    writeFree(cu.b + 1, 0, len, kind, null);
    if (kind === 't') selectAt((cu.b + 1) * 8 + len); // carry on after the tied note
    lastTie = kind === 't' ? { sel, av, src: cu, si: slotIndex(cu) } : null;
    verdict = null; save(); refresh();
  }
  // a pitch with the chosen value at the cursor, then move past it
  function florid(n) {
    listen = null;
    const cu = cursor(); if (!cu) return false;
    if (cu.last) return setNote(n);
    const pv = p.voices[av];
    if (n && (n.d < pv.lo - 4 || n.d > pv.hi + 4)) { toast('That’s out of range for this voice'); return false }
    // the chosen value if it fits here, else the length of the spot you're on
    const d = RHY.durOk(dur, cu) ? dur : cu.sl.dur;
    writeFree(cu.b, cu.x, d, 'a', n); verdict = null; save();
    if (n) AU.note(n, 0, 0.5);
    selectAt(cu.b * 8 + cu.x + d); refresh(); return 'moved';
  }
  const natural = (d, t) => P.keyAcc(P.keyAt(p.cfg, t), C.mod(d, 7));
  // the last written note before the cursor (by time, so it works across rhythm edits)
  function refNote() {
    const sl = slots()[sel], ev = events()[av];
    let pf = null; for (const e of ev) { if (e.start >= sl.start) break; if (e.kind === 'a' && e.p) pf = e.p }
    if (pf) return pf;
    const c = curNote(); if (c) return c;
    return { d: Math.round((p.voices[av].lo + p.voices[av].hi) / 2), a: 0 };
  }
  function letter(L) {
    const sl = slots()[sel]; if (readonly() || !sl) return;
    const pv = p.voices[av], d = SCORE.nearest(L, refNote().d, pv.lo, pv.hi), n = { d, a: natural(d, sl.start) };
    if (free[av]) { if (florid(n) === true && sel < slots().length - 1) move(1); return }
    if (setNote(n) && sel < slots().length - 1) move(1);
  }
  function acc(a) { const n = curNote(); if (n) setNote({ d: n.d, a }) }
  function octave(k) { const n = curNote(); if (n) setNote({ d: n.d + 7 * k, a: n.a }) }
  function step(dd) {
    const n = curNote(), sl = slots()[sel]; if (!sl) return;
    const d = (n || refNote()).d + (n ? dd : 0);
    setNote({ d, a: natural(d, sl.start) });
  }
  function move(k) { listen = null; const n = slots().length; sel = Math.max(0, Math.min(n - 1, sel + k)); refresh() }
  function clearAll() {
    if (readonly()) return;
    confirmBox('Clear your notes?', 'All your notes in this exercise are erased. Stars you already earned stay.').then(y => {
      if (!y) return;
      free.forEach((f, v) => { if (f) s.fr[v] = freshFor(v) });
      s.lig = {};
      s.user = cur().voices.map(v => Array(P.attacks(v.rhythm)).fill(null));
      sel = 0; if (free[av]) sel = Math.max(0, slots().findIndex(z => !z.rest)); save(); refresh();
    });
  }
  // Check is a toggle: on = mistakes marked live
  function check() {
    if (ro) return;
    CHK.set(!CHK.on);
    if (CHK.on) { s.checks = (s.checks || 0) + 1; save() }
    refresh();
  }
  function stop() { SCOPE.back(); AU.calm(); playing.forEach(o => { try { o.stop() } catch (e) { } }); playing = []; clearInterval(playTimer); const ph = $('cp-ph'); if (ph) ph.innerHTML = ''; const b = $('cp-play'); if (b) b.textContent = '▶\uFE0E Play' }
  // the whole passage as AU.play items (so a bar tunes the same wherever playback starts); notes before s0 are muted.
  // list.end = the last eighth. SCOPE uses the same list (s0 = 0)
  function passage(s0) {
    const evs = events(), e8 = p.cfg.block ? 0.26 : 0.21;
    let end = 0; const list = [];
    evs.forEach((ev, v) => ev.forEach((e, i) => {
      end = Math.max(end, e.start + e.dur);
      const cont = e.kind === 't' && e.start === s0;
      if (!e.p || !(e.kind === 'a' || cont)) return;
      let dur = e.dur; for (let j = i + 1; j < ev.length && ev[j].kind === 't'; j++) dur += ev[j].dur;
      const r = flip ? (v === 1 ? 'us' : 'gv') : role(v, Math.max(0, ev.slice(0, i + 1).filter(x => x.kind === 'a').length - 1));
      list.push({ v, n: e.p, a: e.start, b: e.start + dur, t: (e.start - s0) * e8, dur: dur * e8 * 0.95, type: r === 'us' ? 'triangle' : 'sine', vol: r === 'us' ? 0.13 : 0.1, mute: e.start < s0, cont });
    }));
    list.end = end;
    return list;
  }
  // plays from the start of the highlighted bar (or from the top)
  function play(fromTop) {
    if (playing.length) { stop(); return }
    // the answer level always plays from the top, so you hear the subject and then your answer
    const sl = slots()[sel], s0 = fromTop === true || readonly() || D.level === 'ans' ? 0 : listen ? listen.t : !sl ? 0 : Math.floor(sl.start / 8) * 8;
    const e8 = p.cfg.block ? 0.26 : 0.21, list = passage(s0), end = list.end;
    playing = AU.play(list).filter(Boolean);
    $('cp-play').textContent = '■ Stop';
    const t0 = performance.now();
    playTimer = setInterval(() => {
      const t = AU.timing ? AU.timing.at((performance.now() - t0) / 1000) : s0 + (performance.now() - t0) / 1000 / e8;
      if (t > end + 1.5) { stop(); return }
      const ph = $('cp-ph'); if (ph && g) { ph.innerHTML = SCORE.playhead(g, t); SCORE.reveal(g, t) } SCOPE.at(t)
    }, 40);
  }
  function cmd(k) {
    if (k[0] === 'L' && k.length === 2) letter(+k[1]);
    else if (k === 'flat') acc(-1); else if (k === 'nat') acc(0); else if (k === 'sharp') acc(1);
    else if (k === 'oct-') octave(-1); else if (k === 'oct+') octave(1);
    else if (k === 'up') step(1); else if (k === 'down') step(-1); else if (k === 'prev') move(-1); else if (k === 'next') move(1);
    else if (k === 'del') setNote(null);
    else if (k === 'clear') clearAll();
    else if (k === 'play') play();
    else if (k === 'video') { if (playing.length) stop(); VIDEO.make({ sp: spec(), play: () => play(true), playing: () => playing.length > 0, stop, name: 'counterpoint-' + new Date().toISOString().slice(0, 10) }) }
    else if (k === 'check') check();
    else if (k === 'model') {
      if (!showModel && !s.solved) confirmBox('Show the model answer?', 'You can still solve it yourself afterwards.').then(y => { if (y) { showModel = true; refresh() } });
      else { showModel = !showModel; refresh() }
    }
  }
  // a tap picks the voice (by staff) and the spot; it never writes a pitch
  function tap(ev) {
    if (readonly() || !g) return;
    const svg = $('cp-staff'), r = svg.getBoundingClientRect();
    const hp = SCORE.hit(g, (ev.clientX - r.left) * (g.W / r.width), (ev.clientY - r.top) * (g.H / r.height));
    // only voices with something to write in this bar: a follower's copied bars or a given opening bar
    // don't pull the cursor away; tapping them marks the bar for listening instead
    const bar = Math.floor(hp.t / 8);
    const cands = staves[hp.si].voices.filter(v => ed[v].some(Boolean) && slots(v).some(sl => Math.floor(sl.start / 8) === bar));
    if (!cands.length) { listen = { t: bar * 8, v: staves[hp.si].voices[0] }; refresh(); return }
    listen = null;
    let v = cands.includes(av) ? av : cands[0];
    if (cands.length > 1) {
      // two editable voices on one staff: the upper or lower half of the staff picks
      const y = (ev.clientY - r.top) * (g.H / r.height);
      const staffMid = g.U * g.ls * hp.s + (g.top + hp.si * (4 + g.gap)) * g.ls + 2 * g.ls;
      v = y < staffMid ? cands[0] : cands[cands.length - 1];
    }
    av = v; tools();
    let bi = 0, bx = 1e9;
    slots().forEach((sl, i) => { const d = Math.abs(sl.start + Math.min(sl.dur, 2) / 2 - hp.t); if (d < bx) { bx = d; bi = i } });
    sel = bi; refresh();
  }
  function issueClick(at, v) {
    listen = null;
    if (readonly() || !ed[v] || !ed[v].some(Boolean)) return;
    const evs = events()[v];
    let a = at; while (a > 0 && evs[a].kind !== 'a') a--;
    const k = evs.slice(0, a).filter(e => e.kind === 'a').length;
    av = v; tools();
    const sl = slots(); const i = sl.findIndex(x => x.k >= k); sel = i < 0 ? sl.length - 1 : i;
    refresh();
  }
  function key(ev) {
    const k = ev.key;
    if (k === 'ArrowUp') { ev.preventDefault(); step(1) } else if (k === 'ArrowDown') { ev.preventDefault(); step(-1) }
    else if (k === 'ArrowLeft') { ev.preventDefault(); move(-1) } else if (k === 'ArrowRight' || k === 'Tab') { ev.preventDefault(); move(1) }
    else if (k === 'Backspace' || k === 'Delete') { ev.preventDefault(); setNote(null) }
    else if (k === ' ') { ev.preventDefault(); play() } else if (k === 'Enter') { ev.preventDefault(); check() }
    else if (k === '#' || k === '3') acc(1); else if (k === '-') acc(-1); else if (k === '=') acc(0);
    else if (k === ',' || k === '<') octave(-1); else if (k === '.' || k === '>') octave(1);
    else if (/^[1-4]$/.test(k)) { const vs = editVoices(); if (vs[+k - 1] !== undefined) setVoice(vs[+k - 1]) }
    else if (free[av] && k === '0') rest(); else if (free[av] && (k === 't' || k === 'T')) tie();
    else if (/^[a-gA-G]$/.test(k)) { ev.preventDefault(); letter('CDEFGAB'.indexOf(k.toUpperCase())) }
  }
  function redraw() { if (p) draw() }
  function unflip() { if (flip) { flip = false; tools(); refresh() } }
  return { load, cmd, tap, key, issueClick, redraw, stop, play, unflip };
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
    const p = POLY.strettoPuzzle(D.cfg, D.durs, D.notes, 0, 0, D.offset || 0);
    const q = { cfg: p.cfg, voices: [p.voices[0]] };
    PLV.load({ puzzle: q, staves: staves(q), model: [[]] }, {}, () => { }, () => { }, { readonly: true });
  }
  function show(k) {
    const [a, b] = k.split('-').map(Number);
    const p = POLY.strettoPuzzle(D.cfg, D.durs, D.notes, D.delays[b], D.dds[a], D.offset || 0);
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
    $('cp-play').textContent = '▶\uFE0E Play';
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
// ---------------------------------------------------------------- the weekly fugue
// One short three-voice fugue a week: Monday's exposition through Sunday's final entry, one
// section a day. Each section starts from your own last bar of the section before.
const PROJ = (() => {
  const P = POLY, WD = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
  let all = null, week = 0, today = 0, view = 0, D = null, key = '', k = 0, onSolved = null, playing = [], timer = null;
  const short = t => t.replace('Middle entry', 'Entry').replace('Stretto over the pedal', 'Stretto').replace('Final entry and coda', 'Finale');
  const secKey = i => `${key}-${i}`;
  const stOf = i => store.get(secKey(i), {});
  const unlocked = () => view < week ? 7 : today + 1;
  // section i, its context bar replaced by your own last bar of section i-1 once that bar is written
  function section(i) {
    const sec = D.sections[i];
    if (!sec.ctx || i === 0) return sec;
    const prev = section(i - 1), pn = P.assemble(prev.puzzle, stOf(i - 1).user || []);
    const q = JSON.parse(JSON.stringify(sec));
    q.puzzle.voices.forEach((pv, v) => {
      const pr = prev.puzzle.voices[v].rhythm, nb = P.attacks(pr.slice(0, -1)), nl = P.attacks(pr.slice(-1));
      const last = pn[v].slice(nb, nb + nl);
      if (last.length === nl && last.every(Boolean)) for (let a = 0; a < nl; a++) pv.given[a] = last[a];
    });
    return q;
  }
  function load(pz, cb) {
    all = pz.all; week = pz.week; today = pz.wday; onSolved = cb;
    view = Math.min(week, store.get('xw-proj-view', week)); if (view < 0) view = week;
    openWeek();
  }
  function openWeek() {
    stop();
    const n = ((view % all.length) + all.length) % all.length;
    D = all[n]; key = `xw-proj-${view}`;
    const done = D.sections.map((_, i) => !!stOf(i).solved);
    const first = done.findIndex((x, i) => !x && i < unlocked());
    k = first < 0 ? Math.min(unlocked(), 7) - 1 : first;
    open(k);
  }
  function strip() {
    const el = $('cp-proj'), un = unlocked(), done = D.sections.map((_, i) => !!stOf(i).solved), nd = done.filter(Boolean).length;
    const mon = new Date(Date.parse('2026-11-30T12:00:00') + view * 7 * 864e5);
    el.hidden = false;
    el.innerHTML = `<div class="proj-top"><b>Week of ${mon.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}</b><span class="sp">${esc(D.key)} · ${nd}/7</span>`
      + `<button class="btn mini" data-w="-1" ${view <= 0 ? 'disabled' : ''} aria-label="earlier week">‹</button><button class="btn mini" data-w="1" ${view >= week ? 'disabled' : ''} aria-label="later week">›</button>`
      + `<button class="btn mini" id="proj-play" aria-label="play the whole fugue so far">${playing.length ? '■' : '▶\uFE0E All'}</button></div>`
      + `<div class="proj-days">` + D.sections.map((sec, i) => `<button class="pday ${done[i] ? 'done' : ''}" data-s="${i}" aria-selected="${i === k}" ${i < un ? '' : 'disabled'} title="${esc(sec.title)}"><b>${WD[i]}</b><small>${esc(short(sec.title))}</small></button>`).join('') + `</div>`;
    el.querySelectorAll('[data-s]').forEach(b => b.onclick = () => open(+b.dataset.s));
    el.querySelectorAll('[data-w]').forEach(b => b.onclick = () => { view = Math.max(0, Math.min(week, view + +b.dataset.w)); store.set('xw-proj-view', view); openWeek() });
    $('proj-play').onclick = playAll;
  }
  function open(i) {
    k = i; stop();
    const sec = section(i), st = stOf(i);
    $('cp-info').textContent = `${sec.title}. ${sec.sub}${i > 0 ? ' (Bar 1 is where you left off.)' : ''}`;
    PLV.load({ ...sec, level: 'proj' }, st, () => store.set(secKey(i), st), (stars, first) => { strip(); if (onSolved) onSolved(stars, first) });
    strip();
  }
  function nextSection() { if (k + 1 < unlocked()) open(k + 1); else toast(k + 1 < 7 ? `${WD[k + 1]}'s section unlocks ${WD[k + 1]}` : 'That was the last section: play the whole fugue!') }
  function stop() { AU.calm(); playing.forEach(o => { try { o.stop() } catch (e) { } }); playing = []; clearInterval(timer); const b = $('proj-play'); if (b) b.textContent = '▶\uFE0E All' }
  // every section you've written so far, one after another (context bars play once)
  function playAll() {
    if (playing.length) { stop(); return }
    PLV.stop();
    AU.setKey(D.cfg.fin, D.cfg.tacc);
    const e8 = 0.2; let off = 0, end = 0; const list = [];
    for (let i = 0; i < unlocked(); i++) {
      const sec = section(i), pz = sec.puzzle, nn = P.assemble(pz, stOf(i).user || []), skip = sec.ctx ? 8 : 0;
      pz.voices.forEach((pv, v) => {
        const ev = CPT.build(pv.rhythm, nn[v]);
        ev.forEach((e, j) => {
          if (e.kind !== 'a' || !e.p || e.start < skip) return;
          let d = e.dur; for (let q = j + 1; q < ev.length && ev[q].kind === 't'; q++) d += ev[q].dur;
          list.push({ v, n: e.p, a: off + e.start - skip, b: off + e.start - skip + d, t: (off + e.start - skip) * e8, dur: d * e8 * 0.95, type: 'triangle', vol: 0.1 });
        });
      });
      off += pz.voices[0].rhythm.length * 8 - skip;
    }
    end = off * e8;
    playing = AU.play(list).filter(Boolean);
    const b = $('proj-play'); if (b) b.textContent = '■';
    const t0 = performance.now();
    timer = setInterval(() => { if ((performance.now() - t0) / 1000 > (AU.timing ? AU.timing.total : end) + 1.5) stop() }, 250);
  }
  function hide() { stop(); $('cp-proj').hidden = true; $('cp-proj').innerHTML = '' }
  return { load, hide, nextSection, stop };
})();

const LAD = (() => {
  const L = (id, chip, title, blurb) => ({ id, chip, title, blurb });
  const GROUPS = [
    ['Two voices · Fux', [L('s1', '1', 'First species', 'Note against note.'), L('s2', '2', 'Second species', 'Two half notes against each whole.'), L('s3', '3', 'Third species', 'Four quarters against each whole.'), L('s4', '4', 'Fourth species', 'Syncopation: ties and suspensions.'), L('s5', '5', 'Fifth species', 'Florid: you choose the rhythm bar by bar.')]],
    ['Invertible counterpoint', [L('inv8', '8ve', 'Invertible at the octave', 'Your line must also work an octave down, on the other side of the cantus. Fifths become fourths!'), L('inv10', '10th', 'Invertible at the tenth', 'Moved a tenth: parallel thirds and sixths turn into octaves and fifths.'), L('inv12', '12th', 'Invertible at the twelfth', 'Second species, moved a twelfth: sixths become sevenths.')]],
    ['Three voices · Fux', [L('3v1', '3·Ⅰ', 'Three voices, first species', 'Two lines against the cantus, whole notes. Aim for full triads.'), L('3v2', '3·Ⅱ', 'Three voices, one in second species', 'One voice moves in halves.'), L('3v3', '3·Ⅲ', 'Three voices, one in third species', 'One voice in quarters: passing tones and the cambiata against two whole-note lines.'), L('3v4', '3·Ⅳ', 'Three voices, one in fourth species', 'One voice syncopates: suspensions against two others.'), L('3v5', '3·Ⅴ', 'Three voices, one in fifth species', 'One florid line: you choose its rhythm as you go.')]],
    ['Four voices · Fux', [L('4v1', '4·Ⅰ', 'Four voices, first species', 'Three lines against the cantus.'), L('4v2', '4·Ⅱ', 'Four voices, one in second species', 'One voice in halves, three in whole notes.'), L('4v3', '4·Ⅲ', 'Four voices, one in third species', 'One voice in quarters, three in whole notes.'), L('4v4', '4·Ⅳ', 'Four voices, one in fourth species', 'One voice syncopates against three.'), L('4v5', '4·Ⅴ', 'Four voices, one in fifth species', 'One florid line, rhythm chosen as you go, against three.')]],
    ['Canon', [L('can8', 'C8', 'Canon at the octave', 'You write the leader; the follower copies it a bar later, an octave down.'), L('can5', 'C5', 'Canon at the fifth', 'The follower answers a fifth lower.'), L('canr', 'C♫', 'Canon in florid rhythm', 'Mixed rhythms, still strict imitation.'), L('cani', 'C⇅', 'Canon by inversion', 'The follower mirrors your line upside down.'), L('cana', 'C×2', 'Canon by augmentation', 'The follower plays your opening in doubled note values while you carry on.')]],
    ['Chorale · SATB', [L('fb', 'FB', 'Figured bass: triads', 'Realize the figures in soprano, alto and tenor.'), L('fb7', 'FB7', 'Figured bass: sevenths and 6/4', 'Seventh chords resolve; the cadential six-four.'), L('harm', 'Har', 'Harmonize a chorale melody', 'Soprano given: write alto, tenor and bass.')]],
    ['Toward Bach', [L('dim', 'Dim', 'Diminution', 'Turn a whole-note frame into a florid line: each frame note stays on its downbeat, the figures connect them.'), L('hc', 'HC', 'Harmonic counterpoint', 'A florid line over a figured bass. Dissonance is judged against the chord, so it can fall on the beat.'), L('hc7', 'HC7', 'Harmonic counterpoint: two chords a bar', 'Faster harmony with sevenths and the cadential 6/4. Suspensions over the barline, anticipations into the cadence.')]],
    ['Fugue', [L('ans', 'Ans', 'The answer', 'Write the answer to a subject: real, or tonal?'), L('cs', 'CS', 'Invertible countersubject', 'Write a countersubject that works above and below the subject.'), L('expo', 'Expo', 'Three-voice exposition', 'Answer, countersubject, and a free voice against the third entry.'), L('link', 'Link', 'The link', 'A bar or two from the dominant back to the tonic for the third entry.'), L('seq', 'Seq', 'Sequential episode', 'A model bar on a fragment of the subject, sequenced for you: make every step work.'), L('modep', 'Mod', 'Modulating episode', 'Sequence a fragment, then steer into a new key and cadence there.'), L('invep', 'Inv', 'Invertible episode', 'A two-voice sequence that also works with the voices swapped.'), L('mid', 'Mid', 'Middle entry', 'The subject in a related key, with two free voices that settle there.'), L('str', 'Str', 'Stretto hunt', 'Find every delay and interval where the subject overlaps itself.'), L('pedal', 'Ped', 'Pedal point and stretto', 'The climax: subject and stretto over a dominant pedal, then the final cadence.'), L('proj', 'Wk', 'The weekly fugue', 'One section a day, Monday to Sunday: a short complete fugue every week.')]],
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
    // levels are remembered by id (older saves stored an index into the 24-level list)
    const OLD = ['s1', 's2', 's3', 's4', 's5', 'inv8', 'inv10', 'inv12', '3v1', '3v2', '3v4', '4v1', '4v2', 'can8', 'can5', 'canr', 'cani', 'fb', 'fb7', 'harm', 'ans', 'cs', 'str', 'expo'];
    const id = lad.lid || (Number.isInteger(lad.li) ? OLD[lad.li] : null) || store.get('xw-ladder-last-id', null) || OLD[store.get('xw-ladder-last', 0)];
    li = Math.max(0, LV.findIndex(x => x.id === id));
    await select(li);
  }
  // today's result for a level: stars for the day's puzzle, extra = bonus puzzles solved
  function res(l, lad = getLad()) {
    const i = LV.findIndex(x => x.id === l.id), r = { ...(lad.res && lad.res[l.id] || {}) };
    const daily = dayFile && store.get('xw-' + dayFile.id, null);
    if (!r.stars && i < 5 && daily && daily.ch && daily.ch[i] && daily.ch[i].solved) r.stars = daily.ch[i].stars;
    return r;
  }
  const dotsFor = (ls, lad, cur) => ls.map(l => `<i class="${res(l, lad).stars ? 'ok' : ''}${l.id === cur ? ' cur' : ''}"></i>`).join('');
  // the level bar: ‹ number · title › over the group's progress dots
  function header() {
    const lv = LV[li], lad = getLad(), grp = GROUPS.find(([g]) => g === lv.group);
    $('cp-num').textContent = li + 1;
    $('cp-title').textContent = lv.title;
    const past = day && day !== todayStr() ? ' · ' + new Date(day + 'T12:00:00').toLocaleDateString(undefined, { month: 'short', day: 'numeric' }) : '';
    $('cp-group').textContent = lv.group.replace(' · Fux', '').replace(' · SATB', '') + past;
    $('cp-dots').innerHTML = dotsFor(grp[1], lad, lv.id);
    $('cp-prevlv').disabled = li === 0; $('cp-nextlv').disabled = li === LV.length - 1;
  }
  async function bank(id) {
    if (!banks[id]) banks[id] = await getJSON('lv/' + id + '.json');
    return banks[id].puzzles;
  }
  // the j-th puzzle of the day for a level: species levels start with the day's own file
  async function puzzleFor(lv, j) {
    if (lv.id === 'proj') {
      const ps = await bank('proj'), di = dayIdx();
      return { kind: 'project', all: ps, week: Math.max(0, Math.floor((di - 1) / 7)), wday: di < 1 ? 0 : (di - 1) % 7 };
    }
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
    lad.lid = lv.id; lad.js[lv.id] = j; store.set(ladKey(), lad); store.set('xw-ladder-last-id', lv.id);
    CPV.stop(); PLV.stop(); glowNext(false);
    header();
    $('cp-bonus').textContent = j ? `+${j}` : '';
    $('cp-bonus').title = j ? `bonus puzzle ${j}` : '';
    $('cp-info').textContent = 'Loading…';
    let pz;
    try { pz = await puzzleFor(lv, j) } catch (e) { $('cp-info').textContent = 'Could not load this level.'; return }
    if (tok !== loadTok) return;
    PROJ.hide();
    $('cp-rhy').hidden = true;
    $('cp-hunt').hidden = true; $('cp-hunt').innerHTML = '';
    const onSolved = (stars, first) => solved(lv, j, stars, first);
    if (pz.kind === 'project') {
      st = { lv, j, pz, s: {} };
      eng = PLV; PROJ.load(pz, onSolved);
      document.body.classList.remove('hunting');
      return;
    }
    const [s, save] = stateFor(pz);
    st = { lv, j, pz, s };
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
    header();
  }
  async function next() {
    if (!st) return;
    if (st.pz.kind === 'project') { PROJ.nextSection(); return }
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
    $('cp-clear').hidden = hunt;
    $('cp-check').textContent = hunt ? 'It works!' : 'Check';
    $('cp-check').setAttribute('aria-pressed', hunt ? 'true' : String(!!o.live));
    $('cp-model').textContent = hunt ? 'Reveal all' : 'Model answer';
    if (hunt) $('cp-info').textContent = `${st.pz.ch.key} · found ${o.found} of ${o.total}. Tap a cell to hear that entry, then decide.`;
    else $('cp-model').setAttribute('aria-pressed', !!o.model);
  }
  // the level map: every group with today's progress, the current group open
  function levels() {
    const s = stats(), lad = getLad(), cur = LV[li];
    const done = LV.filter(l => res(l, lad).stars).length, stars = LV.reduce((a, l) => a + (res(l, lad).stars || 0), 0);
    const html = `<div class="lsum"><span><b>${done}</b> of ${LV.length} levels today</span><span><b>${stars}</b> ★</span></div>`
      + GROUPS.map(([g, ls]) => {
        const k = ls.filter(l => res(l, lad).stars).length;
        return `<details class="lmap"${g === cur.group ? ' open' : ''}><summary>${esc(g)}<span class="dots">${dotsFor(ls, lad, cur.id)}</span><small>${k}/${ls.length}</small></summary>`
          + ls.map(l => {
            const i = LV.findIndex(x => x.id === l.id), r = res(l, lad);
            return `<button class="lv-row${i === li ? ' cur' : ''}" data-i="${i}"><b>${i + 1}. ${esc(l.title)}</b><span>${esc(l.blurb)}</span><em>${r.stars ? '★'.repeat(r.stars) + ' today · ' : ''}${s[l.id] || 0} solved</em></button>`;
          }).join('') + '</details>';
      }).join('');
    info('The counterpoint ladder', `<p>A fresh puzzle at every level each day, from first species to fugue. <b>Next ›</b> serves more at the same level; the weekly fugue adds a section a day.</p>` + html);
    document.querySelectorAll('#info-b .lv-row').forEach(b => b.onclick = () => { $('m-info').classList.remove('on'); select(+b.dataset.i) });
  }
  // the rule sheets, by style: Fux strict (modal), Bach chorale, harmonic counterpoint, Bach free style
  const RULES = {
    fuxMel: `**Melody (every voice)**
- Steps and leaps of a 3rd, 4th, 5th, rising minor 6th or octave. No tritones or sevenths; no augmented 2nd (6̂ to raised 7̂ in minor). In tonal levels a sixth leap is allowed but costs a style note.
- Recover leaps of a 5th or more by step; no three leaps one way; two leaps in a row must outline a consonance.
- Minor keys: a raised 6th must rise to the raised 7th (melodic minor); the raised 7th wants to rise to the tonic.`,
    fuxVoices: `**Between voices (errors)**
- No parallel (or contrary) fifths or octaves between any pair.
- Dissonance: consonant on the downbeat; on weak beats, passing tones (neighbors and the cambiata are allowed, neighbors cost a star). Ties may suspend a dissonance (7–6, 4–3, 9–8 above the bass; 2–3 in the bass) that resolves down by step. Fourths count as consonant between upper voices.
- Begin with the bass on the final (a third above is fine), end on the final with a cadence: one voice steps up to it (raised leading tone), another steps down. A major third in the last chord is allowed.
- The moving voice follows its species: 3rd species quarters pass (or make a cambiata); 4th species attacks are consonant and every dissonant tie is prepared by a consonance; 5th species eighths go on the 2nd or 4th quarter. Fifths or octaves on successive downbeats cost a style note only when the moving line is in half notes and doesn't leap a 4th or more between them; Fux relaxes the rules as voices are added, and quarters (third species) separate them enough. Each downbeat sonority should hold a third or sixth over the bass (a style note if not); a suspension counts as the note it resolves to.`,
    chorale: `**Voice leading**
- Melodic intervals as in strict style: no tritones, sevenths or augmented 2nds; a sixth leap costs a style note.
- No parallel (or contrary) fifths or octaves; no hidden 5ths/8ves between soprano and bass when the soprano leaps.

**Chorale**
- Every chord matches its figure (or is a chord of the key), has its third, no doubled leading tone or seventh. Sevenths resolve down by step; the leading tone rises to the tonic in outer voices.
- Soprano–alto and alto–tenor within an octave; no crossing. End V(7)–I in root position.`,
    harmonic: `**Toward Bach: harmonic counterpoint**
- Dissonance is judged against the **chord** (from the figures), not interval by interval, so it may fall on the beat. Chord tones are free, and leaps between tones of the same chord (arpeggios) skip the leap rules.
- Any other note must be one of: **passing tone** (step in, step on, same direction), **neighbor** (step out and back), **appoggiatura** (any approach, resolving by step onto a chord tone), **escape tone** (off the beat: step in, leap of a 3rd or 4th the other way onto a chord tone), **anticipation** (off the beat: the next chord's tone, repeated as the chord arrives), or **suspension** (a chord tone tied into the next chord, resolving down by step).
- Begin on a chord tone; a chord's seventh resolves down by step when the harmony moves; end on the tonic chord, reached from the dominant.
- **Diminution:** each grey frame note sounds on its downbeat (any octave), or right after a downbeat appoggiatura that resolves into it.

**Melody (Bach)**
- Diminished 7ths, 5ths and 4ths are fine; a minor 7th costs a style note; augmented intervals (the augmented 2nd, the tritone as an augmented 4th) are still out.
- Chromatic notes: as chromatic passing tones (F–F♯–G) or as leading tones resolving by half step (a raised 4th rising to the 5th, a lowered 7th falling to the 6th).`,
    free: `**Melody (Bach)**
- Steps, leaps up to the octave, sixths either way, and the diminished 7th, 5th and 4th. A minor 7th costs a style note; augmented intervals (the augmented 2nd, the tritone as an augmented 4th) are errors.
- Leaps that outline one chord (a triad or seventh chord) are free, however many in a row; otherwise no three leaps one way, and two leaps must outline a consonance. Big leaps still want recovering by step (style note). Repeated notes are fine.
- Chromatic notes: as chromatic passing tones (F–F♯–G) or as leading tones resolving by half step (a raised 4th rising to the 5th, a lowered 7th falling to the 6th). Minor keys: a raised 6th rises to the raised 7th.

**Dissonance (free style)**
- **Downbeat:** a prepared suspension resolving down by step (7–6, 4–3, 9–8 above the bass; 2–3 in the bass), or a short appoggiatura or accented passing tone (a quarter or less, which is an eighth in Bach's values) resolving by step to a consonance.
- **Other beats:** passing tones (chromatic too), neighbors, the cambiata, escape tones (step in, leap a 3rd or 4th the other way onto a consonance), anticipations, and short appoggiaturas.
- No parallel (or contrary) fifths or octaves; hidden 5ths/8ves in the outer voices cost a style note.`,
    canon: `**Canon**
- The follower copies the leader exactly (a bar later, at its interval; in augmentation, in doubled note values). Your leader's rhythm is yours: the dot gives dotted halves and quarters, eighths go anywhere, and any note ending at the barline can be tied over.`,
    fugue: `**Fugue**
- The answer is the subject a fifth higher, in the dominant key (real), except in the head: if the subject opens on 5̂, or leaps between 1̂ and 5̂ at the start, those opening 5̂s are answered by 1̂ (and 1̂s by 5̂). That's the tonal answer. Everything from the first other note on is real, so the mutation always falls on a leap: 5̂ up to 1̂ becomes 1̂ up to 5̂, a fourth becomes a fifth.
- An invertible countersubject must also work an octave lower, under the subject. Its rhythm is yours: move while the subject holds and hold while it moves. A bar of three or more notes in exactly the subject's rhythm costs a style note (lockstep).
- Links and episodes **arrive**: on the new key's tonic chord, reached from its dominant (the leading tone rising, or the bass falling 5 to 1).
- Sequences: purple notes copy your model bar a step (or a third) further each time. The joins between steps are checked like any other notes, so the model bar has to lead smoothly into its own copy.
- A pedal point may clash with anything; above it, the lowest moving voice counts as the bass.
- Middle entries in another key use that key's notes (a minor key's raised 6th and 7th included).`,
    weekly: `**The weekly fugue**
- Monday's exposition through Sunday's final entry: one section a day. Each section starts with your own last bar from the day before (once you've written it). ▶ All plays everything so far; ‹ › visit earlier weeks.`,
    foot: `*Style notes (orange) cost stars, not the solve. Tell me if a rule doesn't match your training and I'll change it.*`,
  };
  function rules() {
    const lv = st && st.lv;
    if (lv && lv.id[0] === 's' || lv && lv.id.startsWith('inv')) {
      info('Fux strict: the rules I check', md(`**Everywhere (errors)**
- Begin on a perfect consonance (below the cantus: unison or octave only). End on a unison or octave.
- Cadence: a major sixth opening to the octave (above) or a minor third closing to the unison (below), both voices by step. Raise the leading tone in D, G and A modes (C♯, F♯, G♯). In A Aeolian the 6th may be raised too when it steps straight up to it (F♯–G♯–A), to avoid the augmented 2nd. No other accidentals.
- No parallel fifths or octaves (contrary octaves count too); no unisons mid-line on strong beats; no voice crossing.
- Melodic intervals: m2, M2, m3, M3, P4, P5, rising m6, P8. No three leaps in one direction; two leaps must outline a consonance.
- **1st species:** consonances only; hidden fifths/octaves are errors.
- **2nd:** downbeats consonant; weak halves consonant or passing. Fifths/octaves on successive downbeats only if the line leaps a 4th or more between them (Fux: a smaller skip is \"hardly existing\", so the ear still hears the parallels; a larger one makes it forget the first).
- **3rd:** first quarter consonant; dissonances as passing tones or the nota cambiata. Fifths/octaves on successive downbeats are fine: three moving quarters separate them.
- **4th:** attacks consonant; dissonant ties prepared and resolved down by step: 7–6 or 4–3 above (the strongest, resolving to a third or sixth; a 9–8 is fine too, but never two in a row: that's octaves), 2–3 below. When no tie works, Fux lets you break the chain: select a beat-3 note and tap the tie key. That bar follows second species; return to ties as soon as you can (each break costs a style note).
- **5th:** each note follows its species' rule by rhythm; eighths only in pairs on the 2nd/4th quarter. Successive downbeat fifths/octaves: a bar in quarters separates them; a bar in halves needs a leap of a 4th or more. Ties go from a half note on beat 3 into the next bar, held for a half or a quarter (tap the tie key again to switch); a quarter is never tied forward.
- **Invertible:** the same line, moved an octave/tenth/twelfth to the other side of the cantus, must also pass the harmonic rules (dissonance, parallels, crossing), up to the cadence. Use **⇅ Inverted** to look at it.

**Style notes (cost stars, not the solve)**
Unrecovered big leaps, repeated climax, a melodic range over a tenth, voices more than a twelfth apart, more than three parallel 3rds/6ths, hidden perfects (2nd–5th species), neighbor tones, a broken chain of ties (4th), 9–8 suspensions, wobbling between two notes, three identical rhythms in a row.`));
    } else {
      const g = lv ? lv.group : '';
      const [style, parts] = /voices · Fux/.test(g) ? ['Fux strict, three and four voices (modal)', [RULES.fuxMel, RULES.fuxVoices]]
        : /Chorale/.test(g) ? ['Bach chorale (four-part harmony)', [RULES.chorale]]
        : /Toward Bach/.test(g) ? ['Bach: harmonic counterpoint', [RULES.harmonic]]
        : /Canon/.test(g) ? ['Bach free style: canon', [RULES.free, RULES.canon]]
        : ['Bach free style: fugue', [RULES.free, RULES.fugue, ...(lv && lv.id === 'proj' ? [RULES.weekly] : [])]];
      info('Rules for this level', md(`*Style: ${style}*\n\n` + parts.join('\n\n') + '\n\n' + RULES.foot));
    }
  }

  // wiring (once)
  $('cp-prevlv').onclick = () => { if (li > 0) select(li - 1) };
  $('cp-nextlv').onclick = () => { if (li < LV.length - 1) select(li + 1) };
  $('cp-map').onclick = levels;
  $('cp-more').onclick = ev => { ev.stopPropagation(); const d = $('cp-drop'), o = d.classList.contains('open'); closeDrops(); if (!o) d.classList.add('open') };
  $('cp-past').onclick = () => { location.hash = 'archive-cpt' };
  for (const [k, ic] of [['flat', ICON.flat], ['nat', ICON.natural], ['sharp', ICON.sharp]]) { const b = document.querySelector(`#view-cpt [data-c=${k}]`); if (b) b.innerHTML = ic }
  $('cp-rules').onclick = rules;
  $('cp-next').onclick = next;
  $('cp-rhythm').addEventListener('click', ev => { const b = ev.target.closest('.rcell'); if (b && !b.disabled && eng === CPV) CPV.rhythmClick(+b.dataset.b) });
  $('cp-wrap').addEventListener('scroll', () => { $('cp-rhythm').scrollLeft = $('cp-wrap').scrollLeft });
  $('cp-staff').addEventListener('pointerdown', ev => { if (eng && eng.tap) eng.tap(ev) });
  document.querySelectorAll('#view-cpt [data-c]').forEach(b => b.addEventListener('click', () => { if (eng) eng.cmd(b.dataset.c) }));
  $('cp-issues').addEventListener('click', ev => {
    if (ev.target.closest('[data-back]')) { if (eng) eng.cmd('model'); return }
    if (ev.target.closest('[data-unflip]')) { if (eng && eng.unflip) eng.unflip(); return }
    const it = ev.target.closest('.iss'); if (it && eng && eng.issueClick && it.dataset.at !== undefined) eng.issueClick(+it.dataset.at, +it.dataset.v);
  });
  document.addEventListener('keydown', ev => {
    if ($('view-cpt').hidden || document.querySelector('.modal.on') || ev.ctrlKey || ev.metaKey || ev.altKey || !eng || !eng.key) return;
    if (ev.key === 'n' || ev.key === 'N') { if (ev.shiftKey) { ev.preventDefault(); next(); return } }
    eng.key(ev);
  });
  new ResizeObserver(() => { if (eng && !$('view-cpt').hidden && eng.redraw) eng.redraw() }).observe($('cp-wrap'));
  const stop = () => { CPV.stop(); PLV.stop() };
  // for the Sales Panel totals bar: levels solved today
  const solvedCount = () => { if (!day) return 0; const lad = getLad(); return LV.filter(l => res(l, lad).stars).length };
  return { open, buttons, stop, next, select, solvedCount, levelCount: () => LV.length };
})();
window.CPV = LAD;
window.AU = AU;
