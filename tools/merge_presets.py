import json, os, shutil, statistics as st, copy

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
P = lambda pid: json.load(open(os.path.join(ROOT, 'presets', pid, 'preset.json')))
OUT = 'gibon-shorts-all'
SOURCES = ['gibon-shorts', 'gibon-shorts-2', 'gibon-shorts-3', 'gibon-shorts-4']

FACTS = {
    'gibon-shorts':   dict(winY=421, winH=1044, capUp=135, len=29.8, shot=1.40, punch=7.2,  z=1.32, push=3.1, pauseMax=0.47, rate=7.7,  enter=0.68),
    'gibon-shorts-2': dict(winY=522, winH=835,  capUp=117, len=15.6, shot=1.30, punch=12.4, z=1.09, push=7.9, pauseMax=0.37, rate=7.3,  enter=0.37),
    'gibon-shorts-3': dict(winY=464, winH=995,  capUp=78,  len=18.3, shot=1.00, punch=12.4, z=1.15, push=5.6, pauseMax=0.26, rate=None, enter=0.74),
    'gibon-shorts-4': dict(winY=520, winH=972,  capUp=84,  len=21.1, shot=1.47, punch=11.8, z=1.11, push=4.5, pauseMax=0.45, rate=7.86, enter=0.62),
}
med = lambda k: st.median([FACTS[s][k] for s in SOURCES if FACTS[s].get(k) is not None])

S = {pid: P(pid) for pid in SOURCES}
GAP = 52
FONTS = {
    'titleHeavy': {'family': 'PretendardExtraBold', 'file': ['Pretendard-ExtraBold.otf'], 'get': 'cloud/setup.sh (npm pretendard, OFL)'},
    'titleBold': {'family': 'IBMPlexSansKRBold', 'file': ['IBMPlexSansKR-Bold.ttf'], 'get': 'cloud/setup.sh (Google Fonts, OFL)'},
    'titleSlab': {'family': 'DoHyeon', 'file': ['DoHyeon-Regular.ttf', 'DoHyeon.ttf'], 'get': 'cloud/setup.sh (Google Fonts, OFL)'},
}
K = {pid: S[pid]['captions']['kinds'] for pid in SOURCES}

WHY = {
    'base': 'gibon-shorts: the root every other set extends (canvas 1080x1920 60 fps, cut / audio rules, fonts, framing)',
    'layout': 'median of all sets: window top, height and caption height above the window bottom',
    'title': 'user 2026-12-06: the reference look (white heavy gothic + yellow line) reads mass-produced. Title only at the top: a large bold white setup line, then the hook on a slightly tilted slab in the main character colour (hair colour; no border - user), setup line in Pretendard ExtraBold (heavier than the first pick), else the platform colour (chzzk green, soop blue), else yellow; text dark or white by contrast; the two lines close but not touching',
    'group': 'user 2026-12-06: group and names under the window, apart from the title (fx.swap puts them on top). The group logo when the episode has one, else the group word in a heavy gothic with a vertical gradient (group colour -> white) as in 25 of 25 gibon-shorts-4 references; names under it in each speaker colour',
    'line': 'gibon-shorts-3 look as the default: speaker-colour gradient fill + black edge + white outer edge reads on any background (bright game screens too) and tells speakers apart (per-speaker colour is in 2 of 4 sets and the newest two)',
    'lineSoft': 'gibon-shorts-4 look kept as a choice: white fill, speaker-colour stroke - softer, for pastel scenes',
    'enter': 'gibon-shorts-3 entrance (rise 10 px + 4 % scale, 0.12 s) is the default of kind line (74 %, the most common share); user 2026-12-06 asked for variety, so every entrance and motion of the four sets is a named anim and every look of the four sets is a kind (<kind><n>) to choose per line',
    'shout': 'up-down shake of gibon-shorts-4 (2 of 3 sets that shake go up-down), moderate amplitude so the line stays readable',
    'context': 'small bracket note above the line (gibon-shorts-3, in 20 of 24) + black-on-white narration (gibon-shorts-4) + full-size bracket state captions in the line style (3 sets)',
    'extras': 'chat cards, picture pop and the pop sound (gibon-shorts-2); giant laugh (gibon-shorts-2); angry red gradient, pink handwriting, lyrics and the yellow tag under the window (gibon-shorts-4); date credit (gibon-shorts-3)',
    'pacing': 'medians of all sets (length, shot, longest pause, speech rate); speed-up rule of gibon-shorts-2 with the median rate as target',
    'effects': 'punch-in rate and size are medians (3 of 4 sets agree on about 12 per minute and 1.1-1.15); cut hit rgbSplit (gibon-shorts-4) and sticker (gibon-shorts-2) kept for key moments',
}

g1, g2, g3, g4 = (S[s] for s in SOURCES)
y = round(med('winY')); h = round(med('winH')); aspect = round(1080 / h, 4); bottom = y + h
capY = round(bottom - med('capUp'))
T3 = g3['title']; size = T3['size']; pitch = size * T3['lineGap']

kinds = {}
kinds['line'] = copy.deepcopy(K['gibon-shorts-3']['line'])
kinds['react'] = copy.deepcopy(K['gibon-shorts-3']['react'])
kinds['lineSoft'] = copy.deepcopy(K['gibon-shorts-4']['line'])
kinds['shout'] = copy.deepcopy(K['gibon-shorts-3']['shout']); kinds['shout']['anim'] = copy.deepcopy(K['gibon-shorts-4']['shout']['anim'])
kinds['angry'] = copy.deepcopy(K['gibon-shorts-4']['angry'])
kinds['narration'] = copy.deepcopy(K['gibon-shorts-4']['narration'])
kinds['note'] = copy.deepcopy(K['gibon-shorts-3']['note']); kinds['note']['y'] = capY - 93
kinds['handPink'] = copy.deepcopy(K['gibon-shorts-4']['hand'])
kinds['lyric'] = copy.deepcopy(K['gibon-shorts-4']['lyric'])
kinds['laugh'] = copy.deepcopy(K['gibon-shorts-2']['laugh'])
kinds['cutePink'] = copy.deepcopy(K['gibon-shorts-2']['cutePink'])
kinds['tag'] = copy.deepcopy(K['gibon-shorts-4']['tag']); kinds['tag']['y'] = bottom + 56
kinds['credit'] = copy.deepcopy(K['gibon-shorts-3']['credit']); kinds['credit']['y'] = bottom + 300; kinds['credit']['size'] = 60

def dmerge(a, b):
    for k, v in b.items():
        if isinstance(v, dict) and isinstance(a.get(k), dict): dmerge(a[k], v)
        else: a[k] = copy.deepcopy(v)
    return a
strip = lambda d: {k: v for k, v in d.items() if k not in ('basis', 'use')}
VARIANTS = {}
FROM = {(3, 'line'), (3, 'react'), (4, 'line'), (4, 'angry'), (4, 'narration'), (3, 'note'), (4, 'hand'), (4, 'lyric'), (2, 'laugh'), (2, 'cutePink'), (2, 'note')}
for n, pid in enumerate(SOURCES, 1):
    srcCap = S[pid]['layout'].get('captionY') or g1['layout']['captionY']
    for k, v in K[pid].items():
        if k in ('credit', 'tag'): continue
        full = dmerge(copy.deepcopy(K['gibon-shorts'].get(k, {})) if pid != 'gibon-shorts' else {}, v)
        if not full.get('font') and not full.get('look') and not full.get('fill'): continue
        if 'y' in full: full['y'] = round(capY + (full['y'] - srcCap))
        if (n, k) in FROM: continue
        full['use'] = f"{k} of 기본 쇼츠 {n} - " + (v.get('use') or full.get('use') or '')
        VARIANTS[f'{k}{n}'] = full
kinds.update(VARIANTS)
ANIMS = {
    'still': {'type': 'fade', 'inMs': 0, 'use': 'no entrance - plain lines between moving ones (gibon-shorts 1/2 plain lines)'},
    'fadeIn': {'type': 'fade', 'inMs': 60, 'use': 'soft 60 ms fade (handwriting in gibon-shorts 4)'},
    'slideUp': {**g1['captions']['anims']['slideUp'], 'use': 'slides up 50 px with blur (gibon-shorts 1) - a new topic, a punchline coming in'},
    'bounce': {**g2['captions']['anims']['bounce'], 'ms': 140, 'basis': g2['captions']['anims']['bounce']['basis'] + '; 200 -> 140 ms (user 2026-12-06: entrances felt slow), near the measured median', 'use': 'drops in and wobbles 1.5 times (gibon-shorts 2) - reactions, cute lines, other people'},
    'rise': {**strip(K['gibon-shorts-3']['line']['anim']), 'use': 'rises 10 px and settles once (gibon-shorts 3) - the default speech entrance'},
    'settle': {**strip(K['gibon-shorts-4']['line']['anim']), 'use': 'starts 4 % larger and settles without overshoot (gibon-shorts 4) - calm lines, narration'},
    'shake': {**strip(K['gibon-shorts-4']['shout']['anim']), 'use': 'up-down shake while shown (gibon-shorts 4) - panic, pain'},
    'shakeBig': {**strip(K['gibon-shorts-2']['shout']['anim']), 'use': 'large shake with scale jumps (gibon-shorts 2) - the loudest scream only'},
    'shakeSide': {**strip(K['gibon-shorts-3']['shout']['anim']), 'use': 'sideways shake (gibon-shorts 3) - trembling, cold, shivering'},
}
speech = [FACTS[s]['rate'] for s in SOURCES if FACTS[s]['rate']]
OUTP = {
    'id': OUT, 'name': '기본 쇼츠', 'aliases': ['기본 쇼츠 통합'], 'extends': 'gibon-shorts', 'version': 2, 'visibility': 'private',
    'description': 'Integrated gibon-shorts: black canvas, title at the top (bold white setup, hook on a tilted slab in the platform colour), group logo or styled group name and speaker names under the window, '
                   'a tall full-width window, captions in each speaker\'s colour at the window bottom that pop in, bracket notes for context, '
                   'chat cards, stickers, a yellow tag under the window; about one shot per 1.3 s with punch-ins on key lines.',
    'sources': SOURCES,
    'why': WHY,
    'layout': {'window': {'x': 0, 'y': y, 'w': 1080}, 'cropAspect': aspect, 'face': [540, y + round(h * 0.45)], 'captionY': capY,
               'maxTextWidth': 1010, 'basis': f"median of {len(SOURCES)} sets (same yardstick): window top {y}, height {h}, caption {round(med('capUp'))} px above the window bottom"},
    'fonts': {'round': copy.deepcopy(g3['fonts']['round']), **FONTS},
    'title': {**{k: v for k, v in T3.items() if k != 'basis'}, 'centerY': y - 222, 'bottomCenterY': bottom + 124, 'gapToWindow': GAP, 'lineGap': 1.32,
              'keyColor': '$accent', 'accentDefault': T3['keyColor'], 'platformColors': {'chzzk': '#00E68E', 'soop': '#4A8CFF'},
              'setup': {'font': 'titleHeavy', 'size': 112, 'fill': '#FFFFFF', 'outline': None},
              'key': {'font': 'titleSlab', 'size': 136, 'outline': None,
                      'box': {'fill': '$accent', 'text': '$ink', 'padX': 30, 'padY': 18, 'radius': 14, 'rot': -2.5}},
              'group': None,
              'basis': 'design chosen by the user on stills (2026-12-06); platform colours are the app\'s platform tones (guess, not brand-measured); yellow = gibon-shorts-3 lemon (measured)'},
    'ident': {'centerY': bottom + 134, 'topCenterY': y - 242, 'gap': 28, 'gapToWindow': GAP, 'stack': 150, 'logo': {'h': 120, 'maxW': 560},
              'platformMark': {'font': 'titleHeavy', 'size': 92, 'tracking': 0.14, 'text': {'chzzk': 'CHZZK', 'soop': 'SOOP'},
                               'colors': {'chzzk': '#00E68E', 'soop': '#4A8CFF'}, 'glow': {'blur': 12, 'opacity': 0.5},
                               'logo': {'chzzk': 'logos/chzzk.png', 'soop': 'logos/soop.png'}, 'logoH': 96},
              'soloName': 132,
              'date': {'font': 'body', 'size': 60, 'fill': '#E6E6E6', 'gap': 70},
              'group': {'font': 'title', 'size': 104, 'gradient': ['$groupShift', '$group', '$groupPale'], 'glow': {'color': '$group', 'blur': 14, 'opacity': 0.55}, 'outline': None},
              'name': {'font': 'round', 'size': 104, 'fill': '$accent', 'outline': {'width': 5, 'color': '$point'}},
              'basis': 'group word style from 25 gibon-shorts-4 references (heavy gothic, vertical gradient); user 2026-12-06: one hue, no white - lighter group colour at the top to the group colour (fx.groupColor, else the main character colour). Group, second round: three stops (group colour hue-shifted 28 deg and lightened -> group colour -> pale tint 72 % to white, never white) + a soft glow in the group colour, closer to the reference lavender-to-pale feel. No group: the platform wordmark image (logos/chzzk.png = the official English wordmark from the CHZZK brand guide, green; logos/soop.png = the site logo for dark backgrounds; user 2026-12-06: English logos), the text mark only if the file is missing; no group and no platform: names alone, larger. Names: BMJUA in the speaker colour softened 15 % to white; edge by contrast (user): a vivid fill gets a pale edge of its own hue, a pale fill gets a strong edge (the point colour when it is saturated, else the fill darkened). Title and this block sit the same distance (GAP) from the window (user: match the top and bottom margins). Sizes checked on a still'},
    'brand': {'background': None, 'credit': copy.deepcopy(g3['brand']['credit']),
              'basis': 'under the window: group and names (ident), then the date (gibon-shorts-3, 24 of 24) - optional; no comment line (user 2026-12-06)'},
    'captions': {
        'defaultKind': 'line',
        'markColors': {**g1['captions']['markColors'], 'yellow': g3['captions']['markColors']['yellow'], 'red': g3['captions']['markColors']['red']},
        'speakerColors': {},
        'anims': ANIMS,
        'rules': {**g3['captions']['rules'], **{k: v for k, v in g4['captions']['rules'].items() if k in ('songs', 'angry', 'cute')},
                  'narration': g4['captions']['rules']['context'].replace('kind narration', 'kind narration (or the small note above the line, kind note)')},
        'kinds': kinds},
    'chat': {**copy.deepcopy(g2['chat']), 'popSec': 0.09, 'popBasis': 'user 2026-12-06: chat cards came in slowly (scale 0.7 -> 1 linear over 0.14 s) - now 0.6 -> 1 in 0.09 s with a small overshoot (guess)'},
    'chatLooks': {'chzzk': {'name': '치지직', 'height': 230, 'bg': {'file': 'icons/chzzk_card.png', 'size': [1260, 525], 'slice': [470, 70]},
                            'textX': 213, 'padRight': 40, 'font': 'body', 'size1': 62, 'size2': 62, 'lineGap': 1.0, 'textAlign': 'center', 'vAlign': 'ink',
                            'textColor': '#000000', 'scale': 1, 'y': 700, 'maxWidth': 1000, 'popSec': 0.09,
                            'use': 'fx.json chats entry "look": "chzzk" - card picture from the source, text stays live text (never bake text into an image)',
                            'basis': 'user 2026-12-12: the supplied CHZZK chat screenshot with background and text removed is the card (left 470 px = rim + logo tile, right 70 px = corner cap, middle stretched; all three from the one picture so rim and white line up); font = the donation card font (user), no outline (user: letters looked smudged with one); text centred on its ink (user: top and bottom margins uneven); size guess'}},
    'sounds': copy.deepcopy(g2['sounds']),
    'pacing': {'typicalTotalSec': round(med('len')), 'targetTotalSec': [12, 35], 'shotMedianSec': round(med('shot'), 2), 'maxPauseSec': round(med('pauseMax'), 2),
               'speedUp': {**{k: v for k, v in g2['pacing']['speedUp'].items() if k != 'basis'}, 'target': round(st.median(speech), 2),
                           'basis': f"median speech rate of the sets where it could be measured ({', '.join(map(str, speech))}); the floor rule of gibon-shorts-2"},
               'basis': 'medians of every set (same yardstick)'},
    'effects': {
        'animation': {'punchIn': f"{round(med("punch"), 1)} per minute, median z {med('z')}", 'push': f"{med('push')} per minute",
                      'cutHit': g4['effects']['animation']['cutHit'], 'captionIn': f"{round(med('enter') * 100)} % of lines enter with a short move (median of sets)"},
        'sticker': copy.deepcopy(g2['effects']['sticker']),
        'basis': 'medians of every set (same yardstick)'},
    'guidance': [
        'Title only at the top: setup / «hook|yellow». The slab takes the main character\'s hair colour (fx.json speakerColors; main = fx.json "main", else the first speakerColors entry) with its point colour as the edge (fx.json pointColors); without them the platform colour (edit.json "platform": chzzk | soop), else yellow. No situation text under the window.',
        'Under the window: the group (fx.json "group"; "groupLogo" = a logo file in the episode folder when one exists; "groupColor" for the gradient) and the speakers\' names (fx.json "names", else caption speakers). fx.json "swap": true puts them on top and the title below.',
        'Every line in the speaker\'s colour: set fx.json speakerColors per person (hair or image colour). Use lineSoft for a softer look on pastel scenes.',
        'Lines pop in and sit at one height; panicked lines shake (kind shout); a giant ㅋㅋ (laugh) for a big laugh.',
        'Vary the captions (user 2026-12-06): every look of 기본 쇼츠 1-4 is a kind here (curated names, plus <kind><n> = that kind of set n, e.g. line1, shout2, other2, cute1, hook1, sound1, talk1) and every entrance / motion is a named anim (captions.anims: still, fadeIn, slideUp, bounce, rise, settle, shake, shakeBig, shakeSide). Choose per line by what the line does (calm, reaction, punchline, scream, cute, aside, sound); give one line another entrance with fx.json {"type": "anim", "name": "<anim>", "at": ["<line>"]}. No single kind or anim for a whole video; avoid more than three lines in a row with the same anim; keep one look per speaker colour so speakers stay apart.',
        'Context: a small bracket note above the line (note) or black-on-white narration (narration); state captions in brackets in the speaker style.',
        f"Edit at about one shot per {round(med('shot'), 1)} s with a punch-in on key lines (z about {med('z')}); mark one or two key cuts with rgbSplit.",
        'Chat or donation cards as cards (fx.json chats - they get the pop sound); a cut-out sticker for a big reaction.',
        'Date under the names only when the source is a VOD (its broadcast date) or the user gave a date: fx.json "date": "YYYY. MM. DD."; otherwise no date.',
    ],
    'basis': f"integrated from {len(SOURCES)} measured presets ({', '.join(SOURCES)}); see why and docs/기본쇼츠_통합분석.md",
}
od = os.path.join(ROOT, 'presets', OUT); os.makedirs(od, exist_ok=True)
for sub in ('icons', 'sfx'):
    src = os.path.join(ROOT, 'presets', 'gibon-shorts-2', sub)
    if os.path.isdir(src): shutil.copytree(src, os.path.join(od, sub), dirs_exist_ok=True)
json.dump(OUTP, open(os.path.join(od, 'preset.json'), 'w'), ensure_ascii=False, indent=1)
print(f'{OUT}: window y {y} h {h} (aspect {aspect}), captionY {capY}, shot {med("shot")} s, '
      f'punch {med("punch")}/min z {med("z")}, rate {st.median(speech)} -> presets/{OUT}/preset.json')
