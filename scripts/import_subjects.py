"""Turn Bach's Well-Tempered Clavier fugue subjects (Humdrum **kern, one file per subject) into
games/data/subjects.json for the fugue levels.

Usage: python3 scripts/import_subjects.py <dir with wtc*-subject.krn>

Kept: duple meters (4/4, 2/2, 2/4); subjects with sixteenths are shown in doubled values
(a standard classroom move) so everything lands on the app's eighth-note grid. Skipped: triple
or compound meters, tuplets, thirty-seconds, subjects longer than four bars after doubling.
Notes: d = diatonic number (C4 = 28), a = accidental; durations in eighths; offset = rest
before the first note, in eighths.
"""
import json, re, sys, pathlib
from fractions import Fraction as F

LET = 'cdefgab'
NAMES = {'C': 0, 'D': 1, 'E': 2, 'F': 3, 'G': 4, 'A': 5, 'B': 6}


def pitch(tok):
    m = re.search(r'([a-gA-G]+)(#+|-+|n)?', tok)
    s, acc = m.group(1), m.group(2) or ''
    letter = LET.index(s[0].lower())
    octv = 4 + (len(s) - 1) if s[0].islower() else 3 - (len(s) - 1)
    a = acc.count('#') - acc.count('-')
    return octv * 7 + letter, a, acc != ''


def parse(path):
    lines = [l.rstrip('\n').split('\t')[0].strip() for l in open(path, encoding='utf8')]
    meta = {l.split(':', 1)[0][3:].strip(): l.split(':', 1)[1].strip() for l in lines if l.startswith('!!!')}
    meter = next(l for l in lines if re.match(r'^\*M\d', l))[2:]
    keyl = next(l for l in lines if re.match(r'^\*[a-gA-G][#-]?:$', l))[1:-1]
    sig = next(l for l in lines if l.startswith('*k['))[3:-1]
    events = []  # (dur in quarter notes as Fraction, 'r' | (d, a), tie_start, tie_end)
    for l in lines:
        if not l or l[0] in '!*=' or l == '.':
            continue
        m = re.match(r'^[\[\(\{]*(\d+)(\.*)', l)
        if not m:
            continue
        base = int(m.group(1))
        if base not in (1, 2, 4, 8, 16, 32):
            raise ValueError(f'tuplet {l}')
        d = F(4, base)
        dot = d
        for _ in m.group(2):
            dot /= 2
            d += dot
        if 'r' in l:
            events.append((d, 'r', False, False))
        else:
            events.append((d, pitch(l), '[' in l, ']' in l or '_' in l))
    return meta, meter, keyl, sig, events


def key_of(keyl):
    minor = keyl[0].islower()
    fin = NAMES[keyl[0].upper()]
    tacc = keyl.count('#') - keyl.count('-')
    return fin, tacc, minor


def sig_acc(sig):
    acc = {}
    for m in re.finditer(r'([a-g])(#|-)', sig):
        acc[LET.index(m.group(1))] = 1 if m.group(2) == '#' else -1
    return acc


def convert(path):
    meta, meter, keyl, sig, ev = parse(path)
    if meter not in ('4/4', '2/2', '2/4'):
        raise ValueError(f'meter {meter}')
    ks = sig_acc(sig)
    # merge ties, drop trailing rests, measure the leading rest
    notes, durs = [], []
    offset = F(0)
    i = 0
    while i < len(ev) and ev[i][1] == 'r':
        offset += ev[i][0]
        i += 1
    tied = False
    bar_acc = {}  # accidentals carry through the bar in notation; kern spells them explicitly
    body = ev[i:]
    while body and body[-1][1] == 'r':
        body.pop()
    if any(e[1] == 'r' for e in body):
        raise ValueError('rest inside the subject')
    for d, p, ts, te in body:
        if tied and te:
            durs[-1] += d
            tied = ts and not te or (ts and te)
            continue
        (dn, a, explicit) = p
        if not explicit:
            a = ks.get(dn % 7, 0)
        notes.append((dn, a))
        durs.append(d)
        tied = ts
    # quarters -> eighths; double if anything is shorter than an eighth
    vals = [x * 2 for x in durs] + [offset * 2]
    factor = 1
    if any(v.denominator != 1 for v in vals):
        factor = 2
        vals = [v * 2 for v in vals]
    if any(v.denominator != 1 for v in vals):
        raise ValueError('too fine')
    durs8 = [int(v) for v in vals[:-1]]
    off8 = int(vals[-1])
    # the source cuts each subject where the next voice enters, which can leave the first note
    # of the continuation dangling: end on the last note that starts on a beat, held at least
    # a quarter
    def start(i):
        return off8 + sum(durs8[:i])
    while len(durs8) > 4 and start(len(durs8) - 1) % 2 != 0:
        durs8.pop(); notes.pop()
    if durs8[-1] < 2:
        durs8[-1] = 2
    total = off8 + sum(durs8)
    if total > 5 * 8:
        raise ValueError(f'long ({total / 8:.1f} bars)')
    fin, tacc, minor = key_of(keyl)
    book = 'I' if 'Book I' == meta.get('OVM@ENG', '').strip() else 'II'
    src = f"Bach, WTC {book}, Fugue {meta.get('ONM', '').replace('no. ', 'no. ')} in {meta.get('OKY', '')}, {meta.get('SCT', '')}"
    return {'src': src, 'fin': fin, 'tacc': tacc, 'minor': minor, 'offset': off8, 'durs': durs8,
            'notes': [{'d': d, 'a': a} for d, a in notes], 'doubled': factor == 2, 'meter': meter}


out, skipped = [], []
for f in sorted(pathlib.Path(sys.argv[1]).glob('*.krn')):
    try:
        out.append(convert(f))
    except Exception as e:  # noqa
        skipped.append((f.name, str(e)))
dest = pathlib.Path(__file__).resolve().parent.parent / 'games' / 'data' / 'subjects.json'
dest.parent.mkdir(exist_ok=True)
dest.write_text(json.dumps(out, indent=1))
print(f'kept {len(out)}, skipped {len(skipped)}')
for s in skipped:
    print('  skip', *s)
