"""Render counterpoint playback offline and compare plain tones with the singers.

Run from the repo root with the repo served on :8765. Usage: python3 scripts/render_playback.py [level ids...]
For each level (default s3 4v1 harm proj) it seeds the model answer, captures the Play list, renders it
through an OfflineAudioContext (swapped in for AudioContext) with choir tuning, prints RMS and peak, and
writes work/sing_<level>_<plain|voices><TAG>.wav. Math.random is seeded (renders repeat exactly);
PRE='js' runs before rendering (e.g. PRE='AU.BREATH={puff:0,steady:0}' TAG=_nobreath to A/B a feature). Useful for checking loudness/clipping and for spectrograms.
"""
import os, sys, base64, wave
_src = open(os.path.join(os.path.dirname(__file__), "playtest_ladder.py")).read()
exec(_src.split("\nerrs = []")[0])
from playwright.sync_api import sync_playwright
LV = sys.argv[1:] or ['s3', '4v1', 'harm', 'proj']
JS = """async ([voice, pre]) => {
  let seed = 12345; Math.random = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
  if (pre) eval(pre);
  const list = window.__list;
  const SR = 22050, dur = Math.min(60, Math.max(...list.filter(x=>!x.mute).map(x => x.t + x.dur)) * 1.6 + 1.5);
  const off = new OfflineAudioContext(1, Math.ceil(SR * dur), SR);
  const AC = window.AudioContext; window.AudioContext = function () { return off };
  AU.ctx = null; AU.voices = () => voice === 'voices'; AU.tuning = () => 'choir';
  AU.build(); window.AudioContext = AC;
  AU.play0(list);
  const buf = await off.startRendering(), d = buf.getChannelData(0);
  let ss = 0, pk = 0, over = 0; for (const v of d) { ss += v * v; pk = Math.max(pk, Math.abs(v)); if (Math.abs(v) > 0.5) over++ }
  AU.ctx = null;
  const pcm = new Int16Array(d.length); for (let i = 0; i < d.length; i++) pcm[i] = Math.max(-1, Math.min(1, d[i])) * 32767;
  let bin = ''; const u8 = new Uint8Array(pcm.buffer); for (let i = 0; i < u8.length; i += 0x8000) bin += String.fromCharCode(...u8.subarray(i, i + 0x8000));
  return { rms: Math.sqrt(ss / d.length), peak: pk, over: over / d.length, sr: SR, b64: btoa(bin) };
}"""
with sync_playwright() as p:
    b=p.chromium.launch(); pg=b.new_page()
    pg.on('pageerror', lambda e: print('PAGEERR', e))
    pg.goto('http://localhost:8765/build/index.html#fux'); pg.wait_for_timeout(600)
    for k,v in seeds().items(): pg.evaluate(f"localStorage.setItem({json.dumps(k)}, {json.dumps(json.dumps(v))})")
    pg.reload(); pg.wait_for_timeout(800)
    pg.evaluate("AU.play0 = AU.play.bind(AU); AU.play = l => { window.__list = l; return [] }; 0")
    for lid in LV:
        pg.evaluate(f'CPV.select({IDS.index(lid)})'); pg.wait_for_timeout(250); pg.click('#cp-play'); pg.wait_for_timeout(50)
        for v in ['plain', 'voices']:
            r = pg.evaluate(JS, [v, os.environ.get('PRE', '')])
            print(f"{lid:6} {v:7} rms {r['rms']:.3f} peak {r['peak']:.3f}  over 0.5: {100*r['over']:.1f}%")
            with wave.open(f'work/sing_{lid}_{v}{os.environ.get("TAG","")}.wav','wb') as w:
                w.setnchannels(1); w.setsampwidth(2); w.setframerate(r['sr']); w.writeframes(base64.b64decode(r['b64']))
    b.close()
