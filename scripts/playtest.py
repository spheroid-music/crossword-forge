"""Headless playtest of the solver app: solves a puzzle by typing every across answer.

Usage (repo root, server on :8765):  python3 scripts/playtest.py 2026-11-30 2026-11-30-mini
Rebus answers ([BASS]) are entered with Escape + letters + Enter.
"""
import json, re, sys
from playwright.sync_api import sync_playwright

ids = sys.argv[1:] or []
errs = []


def type_answer(pg, ans):
    for part in re.findall(r'\[[A-Z]+\]|[A-Z]', ans):
        if part.startswith('['):
            pg.keyboard.press('Escape'); pg.keyboard.type(part[1:-1]); pg.keyboard.press('Enter')
        else:
            pg.keyboard.type(part)


with sync_playwright() as p:
    b = p.chromium.launch()
    for pid in ids:
        P = json.load(open(f'puzzles/{pid}.json'))
        for name, vp, touch in [('desktop', {'width': 1280, 'height': 900}, False), ('phone', {'width': 390, 'height': 844}, True)]:
            ctx = b.new_context(viewport=vp, has_touch=touch, is_mobile=touch, device_scale_factor=2)
            pg = ctx.new_page()
            pg.on('pageerror', lambda e: errs.append(str(e)))
            pg.on('console', lambda m: m.type == 'error' and errs.append(m.text))
            pg.goto(f'http://localhost:8765/build/index.html#p-{pid}'); pg.wait_for_timeout(800)
            pg.screenshot(path=f'work/shot_{pid}_{name}.png')
            if name == 'desktop':
                for e in P['across']:
                    pg.click(f"#cl-{e['num']}A")
                    sol = P['solution']; C = P['cols']
                    toks = [sol[r * C + c] if isinstance(sol[0], str) and len(sol) == P['rows'] * C else sol[r][c] for r, c in e['cells']]
                    type_answer(pg, ''.join(t if len(t) == 1 else f'[{t}]' for t in toks))
                pg.wait_for_timeout(500)
                print(pid, 'solved modal:', pg.is_visible('#m-done'), '|', pg.inner_text('#done-h') if pg.is_visible('#m-done') else '')
                pg.screenshot(path=f'work/shot_{pid}_done.png')
            ctx.close()
    b.close()
print('errors', errs)
