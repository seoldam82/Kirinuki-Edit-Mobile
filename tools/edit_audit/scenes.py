# -*- coding: utf-8 -*-
import json, csv

K = [(k['s'], k['e']) for k in json.load(open('edit.json', encoding='utf-8'))['keep']]
SP = json.load(open('edit.json', encoding='utf-8')).get('speed', 1.0)
rows = [r for r in csv.DictReader(open('captions.csv', encoding='utf-8-sig')) if r['speaker'] != '제목']
hms = lambda s: sum(f * float(v) for f, v in zip((3600, 60, 1), s.split(':')))
L = [(hms(r['start']) / SP, r['text']) for r in rows]
E = [(hms(r['start']) / SP, hms(r['end']) / SP) for r in rows]

acc, bad = 0.0, 0
print('컷 자리마다 - 그때 자막이 바뀌는가')
for s, e in K[:-1]:
    acc += e - s
    j = acc / SP
    d, t, x = min((abs(t - j), t, x) for t, x in L)
    over = any(a + 0.02 < j < b - 0.12 for a, b in E)
    ok = d <= 0.25 or not over
    bad += not ok
    print('  컷 %5.2f초  가장 가까운 자막 %5.2f (%+.2f) %-20s%s'
          % (j, t, t - j, x, '' if ok else '  <== 줄 한가운데를 지나간다'))
print('')
print('줄 한가운데를 지나가는 컷 %d개' % bad)
