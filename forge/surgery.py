"""Fix letters, blank boxes, refill, rank. Used from ad-hoc scripts while polishing."""
import json,sys
sys.path.insert(0,'.')
from forge.grid import Grid, EMPTY
from forge import engine
from forge.pick import dupes
def run(grid_text, sets={}, boxes=[], keep=[], want=30, seconds=25, show=3, floor=60):
    g=Grid.parse(grid_text)
    prot=set()
    for s in g.slots:
        if g.word(s) in keep: prot.update(s.cells)
    for (r0,r1,c0,c1) in boxes:
        for r in range(r0,r1+1):
            for c in range(c0,c1+1):
                if g.cells[r][c]!='#' and len(g.cells[r][c])==1 and (r,c) not in prot: g.cells[r][c]=EMPTY
    for (r,c),v in sets.items(): g.cells[r][c]=v
    g.index()
    fills=engine.fill(g,seconds=seconds,want=want)
    fills.sort(key=lambda f:(len(dupes(f['entries'])),sum(e['score']<floor for e in f['entries']),-f['avg']))
    for f in fills[:show]:
        weak=[f"{e['answer']}({e['score']})" for e in f['entries'] if e['score']<floor]
        print(f"avg {f['avg']:.1f} n={len(fills)} weak {len(weak)}: {' '.join(weak)}")
        print(Grid.parse(f['grid']).pretty()); print()
    return fills
