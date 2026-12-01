"""Playwright run over the whole counterpoint ladder.

Seeds each level's first puzzle with its model answer, then checks it in the app,
which must say "Correct!". Serve the repo root first:  python3 -m http.server 8765
"""
import json
from playwright.sync_api import sync_playwright

IDS = ["s1", "s2", "s3", "s4", "s5", "inv8", "inv10", "inv12", "3v1", "3v2", "3v3", "3v4", "3v5", "4v1", "4v2", "4v3", "4v4", "4v5",
       "can8", "can5", "canr", "cani", "cana", "fb", "fb7", "harm", "dim", "hc", "hc7", "ans", "cs", "expo", "link", "seq", "modep", "invep", "mid", "str",
       "pedal", "proj"]
import datetime, os, zoneinfo
# the ladder serves bank item (dayIdx*7 + j) % N, dayIdx counted from 2026-11-29
DATE = os.environ.get('LADDER_DATE') or datetime.datetime.now(zoneinfo.ZoneInfo('America/Los_Angeles')).date().isoformat()
DAY_IDX = (datetime.date.fromisoformat(DATE) - datetime.date(2026, 11, 29)).days
DAY = json.load(open(f'puzzles/{DATE}-cpt.json'))


def bars_of(rhythm, pitches):
    out, k = [], 0
    for bar in rhythm:
        n = sum(1 for x in bar if x[1] == 'a')
        out.append(pitches[k:k + n])
        k += n
    return out


def seeds():
    st = {}
    daily = {'ci': 0, 'ch': [{'rhythm': c['model']['rhythm'], 'bars': bars_of(c['model']['rhythm'], c['model']['pitches'])} for c in DAY['challenges']]}
    st[f'xw-{DATE}-cpt'] = daily
    for lid in IDS[5:]:
        ps = json.load(open(f'puzzles/lv/{lid}.json'))['puzzles']
        if lid == 'proj':
            # the weekly fugue: every section unlocked so far, seeded with its model
            week, wday = max(0, (DAY_IDX - 1) // 7), (0 if DAY_IDX < 1 else (DAY_IDX - 1) % 7)
            pz = ps[week % len(ps)]
            for k in range(wday + 1):
                st[f'xw-proj-{week}-{k}'] = {'user': pz['sections'][k]['model']}
            continue
        n = (DAY_IDX * 7) % len(ps)
        pz = ps[n]
        key = f'xw-lv-{lid}-{n}'
        if pz['kind'] == 'species':
            st[key] = {'rhythm': pz['model']['rhythm'], 'bars': bars_of(pz['model']['rhythm'], pz['model']['pitches'])}
        elif pz['kind'] == 'stretto':
            cells = [f'{a}-{b}' for a, row in enumerate(pz['ok']) for b, ok in enumerate(row) if ok]
            st[key] = {'found': cells[:-1], 'wrong': [], 'cur': cells[-1]}
        else:
            st[key] = {'user': pz['model']}
            # florid voices keep their own rhythm in the state
            fr = {v: pv['rhythm'] for v, pv in enumerate(pz['puzzle']['voices']) if (pv.get('species') == 5 or pv.get('free')) and not pv.get('copies')}
            if fr:
                st[key]['fr'] = fr
    return st


errs = []
with sync_playwright() as p:
    b = p.chromium.launch()
    for name, vp, touch in [('phone', {'width': 393, 'height': 760}, True), ('desk', {'width': 1280, 'height': 860}, False)]:
        ctx = b.new_context(viewport=vp, has_touch=touch, is_mobile=touch, device_scale_factor=2)
        pg = ctx.new_page()
        pg.on('pageerror', lambda e: errs.append(name + ': ' + str(e)))
        pg.goto('http://localhost:8765/build/index.html#fux')
        pg.wait_for_timeout(600)
        for k, v in seeds().items():
            pg.evaluate(f"localStorage.setItem({json.dumps(k)}, {json.dumps(json.dumps(v))})")
        pg.reload()
        pg.wait_for_timeout(800)
        res = []
        for i, lid in enumerate(IDS):
            pg.evaluate(f'CPV.select({i})')
            pg.wait_for_timeout(350)
            # Check is a toggle (remembered across levels): only switch it on if it's off
            if lid == 'str' or pg.get_attribute('#cp-check', 'aria-pressed') != 'true':
                pg.click('#cp-check')
            pg.wait_for_timeout(200)
            txt = pg.inner_text('#cp-issues').split('\n')[0] if lid != 'str' else pg.inner_text('#cp-info')
            ok = 'Correct' in txt or (lid == 'str' and 'found' in txt)
            res.append((lid, ok, txt[:60]))
            if lid in ('s5', '3v5', 'canr', 'cana', 'harm', 'dim', 'hc', 'hc7', 'str', 'expo', 'ans', 'link', 'seq', 'modep', 'invep', 'mid', 'pedal', 'proj'):
                pg.screenshot(path=f'work/l_{name}_{lid}.png')
            over = pg.evaluate("document.documentElement.scrollHeight-innerHeight")
            if over > 1:
                res.append((lid, False, f'page overflow {over}px'))
        bad = [r for r in res if not r[1]]
        print(name, f'{len(res) - len(bad)}/{len(res)} ok')
        for r in bad:
            print('  FAIL', r)
        # navigation: ‹ › between levels, the map, the ⋯ menu; bonus puzzle + inverted view
        pg.evaluate('CPV.select(4)'); pg.wait_for_timeout(300)
        pg.click('#cp-nextlv'); pg.wait_for_timeout(300)
        print(name, '› ->', pg.inner_text('#cp-num'), pg.inner_text('#cp-title'))
        pg.click('#cp-flip'); pg.wait_for_timeout(200)
        pg.screenshot(path=f'work/l_{name}_inv_flip.png')
        pg.click('#cp-next'); pg.wait_for_timeout(500)
        print(name, 'next ->', pg.inner_text('#cp-title'), pg.inner_text('#cp-bonus'))
        pg.click('#cp-prevlv'); pg.wait_for_timeout(300)
        print(name, '‹ ->', pg.inner_text('#cp-num'), pg.inner_text('#cp-title'))
        pg.click('#cp-more'); pg.wait_for_timeout(150)
        pg.screenshot(path=f'work/l_{name}_more.png')
        pg.click('#cp-model'); pg.wait_for_timeout(200)
        print(name, 'model ->', pg.inner_text('#cp-issues').split('\n')[0][:50])
        pg.click('[data-back]'); pg.wait_for_timeout(200)
        pg.click('#cp-map'); pg.wait_for_timeout(200)
        pg.screenshot(path=f'work/l_{name}_levels.png')
        pg.click('#m-info details:has(.lv-row[data-i="30"]) summary'); pg.wait_for_timeout(200)
        pg.click('#m-info .lv-row[data-i="30"]'); pg.wait_for_timeout(400)
        print(name, 'map ->', pg.inner_text('#cp-num'), pg.inner_text('#cp-title'))
        ctx.close()
    b.close()
print('errors', errs)
