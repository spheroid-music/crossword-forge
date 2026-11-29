import json
from playwright.sync_api import sync_playwright
errs=[]
C=json.load(open('puzzles/2026-11-29-cpt.json')); S=json.load(open('puzzles/2026-11-29-steel.json'))
with sync_playwright() as p:
    b=p.chromium.launch()
    for name,vp,touch in [('phone',{'width':393,'height':700},True),('desk',{'width':1280,'height':860},False)]:
        ctx=b.new_context(viewport=vp,has_touch=touch,is_mobile=touch,device_scale_factor=2)
        pg=ctx.new_page(); pg.on('pageerror',lambda e:errs.append(name+': '+str(e)))
        pg.goto('http://localhost:8765/build/index.html#fux'); pg.wait_for_timeout(900)
        # place a note by tapping the staff, then load model answers for all 5 into storage
        box=pg.locator('#cp-staff').bounding_box()
        (pg.tap if touch else pg.click)('#cp-staff', position={'x':box['width']*0.12 if box['width']<2000 else 80,'y':box['height']*0.3})
        pg.wait_for_timeout(200)
        pg.screenshot(path=f'work/g_{name}_cpt1.png')
        st={'ci':0,'ch':[]}
        for c in C['challenges']:
            r=c['model']['rhythm']; ps=c['model']['pitches']; bars=[];k=0
            for bar in r:
                n=sum(1 for x in bar if x[1]=='a'); bars.append(ps[k:k+n]); k+=n
            st['ch'].append({'rhythm':r,'bars':bars,'solved':False,'stars':0,'checks':0})
        pg.evaluate(f"localStorage.setItem('xw-2026-11-29-cpt', {json.dumps(json.dumps(st))})")
        pg.reload(); pg.wait_for_timeout(800)
        res=[]
        for i in range(5):
            pg.click(f'#cp-chips .chip[data-i="{i}"]'); pg.click('#cp-check'); pg.wait_for_timeout(150)
            res.append(pg.inner_text('.verdict'))
        print(name,'cpt verdicts:',res)
        pg.click(f'#cp-chips .chip[data-i="4"]'); pg.wait_for_timeout(100)
        pg.screenshot(path=f'work/g_{name}_cpt5.png')
        m=pg.evaluate("document.documentElement.scrollHeight-innerHeight"); print(name,'cpt page overflow',m)
        # steel: play first voicing
        pg.goto('http://localhost:8765/build/index.html#steel'); pg.wait_for_timeout(700)
        v=[x for x in S['voicings'] if not x['p0']][3]
        for _ in range(v['fret']): pg.click('#st-fp')
        for f in v['combo']: pg.click(f'.st-btns [data-f="{f}"]')
        for s in v['strings']:
            el=pg.locator(f'.str[data-s="{s}"]')
            el.tap() if touch else el.click()
        pg.wait_for_timeout(200)
        print(name,'steel:',pg.inner_text('#st-msg'),'|',pg.inner_text('#st-found'),'/',pg.inner_text('#st-total'),'| voicing',v)
        m=pg.evaluate("document.documentElement.scrollHeight-innerHeight"); print(name,'steel overflow',m)
        pg.screenshot(path=f'work/g_{name}_steel.png')
        pg.goto('http://localhost:8765/build/index.html#archive'); pg.wait_for_timeout(500)
        print(name,'archive cards',pg.locator('.card').count())
        ctx.close()
    b.close()
print('errors',errs)
