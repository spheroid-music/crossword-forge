# Headless playtest of the solver app. Run from repo root with: python3 -m http.server 8765 & python3 scripts/playtest.py
import json, sys
from playwright.sync_api import sync_playwright
P=json.load(open('puzzles/2026-11-29.json'))
errs=[]
with sync_playwright() as p:
    b=p.chromium.launch()
    for name,vp,touch in [('desktop',{'width':1280,'height':900},False),('phone',{'width':390,'height':844},True)]:
        ctx=b.new_context(viewport=vp,has_touch=touch,is_mobile=touch,device_scale_factor=2)
        pg=ctx.new_page(); pg.on('pageerror',lambda e:errs.append(str(e))); pg.on('console',lambda m: m.type=='error' and errs.append(m.text))
        pg.goto('http://localhost:8765/build/index.html#p-2026-11-29'); pg.wait_for_timeout(800)
        if name=='desktop':
            # type first across answer and a rebus
            pg.keyboard.type('SSN'); 
            # go to 20A: click its clue
            pg.click('#cl-20A'); pg.keyboard.type('PEDALSTEEL'); pg.keyboard.press('Escape'); pg.keyboard.type('GUITAR'); pg.keyboard.press('Enter')
            pg.wait_for_timeout(200)
            print('status', pg.inner_text('#status'))
            v=pg.evaluate("JSON.parse(localStorage.getItem('xw-2026-11-29')).v.slice(45,56)")
            print('row3', v)
            pg.click('#b-check'); pg.click('[data-a=check-all]'); pg.wait_for_timeout(300)
        pg.screenshot(path=f'work/shot_{name}.png')
        if name=='phone':
            pg.tap('.c[data-i="16"]'); pg.tap('[data-k=A]'); pg.wait_for_timeout(100)
            pg.screenshot(path=f'work/shot_{name}2.png', full_page=True)
    # full solve test: fill all answers via localStorage-free path: type every across
    ctx=b.new_context(viewport={'width':1280,'height':900}); pg=ctx.new_page(); pg.on('pageerror',lambda e:errs.append(str(e)))
    pg.goto('http://localhost:8765/build/index.html#p-2026-11-29-mini'); pg.wait_for_timeout(600)
    M=json.load(open('puzzles/2026-11-29-mini.json'))
    for e in M['across']:
        pg.click(f"#cl-{e['num']}A"); pg.keyboard.type(e['answer'])
    pg.wait_for_timeout(400)
    print('mini done modal:', pg.is_visible('#m-done'), pg.inner_text('#done-h'))
    pg.screenshot(path='work/shot_mini_done.png')
    b.close()
print('errors', errs)
