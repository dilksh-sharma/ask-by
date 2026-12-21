"""Tests Ask By's odds on real finished work from three public Jira sites.

Download first, into this folder (nothing is stored in git), for each site and startAt = 0, 100, 200 ...
  curl -G SITE/rest/api/2/search --data-urlencode 'jql=duedate is not EMPTY AND resolved >= "2015-01-01" ORDER BY key' \\
    -d startAt=0 -d maxResults=100 -d expand=changelog -d fields=duedate,resolutiondate,project -o c_atl_0.json
Sites: atl https://jira.atlassian.com, mdb https://jira.mongodb.org, mar https://jira.mariadb.org
Then: python backtest.py

Every item is judged against its planned date: the first due date it was given, or the current one if that
is earlier. Each is predicted only from up to 50 items finished on an earlier day, with the app's minimum of 8.
"""
import glob, json, statistics as st
from bisect import bisect_left
from collections import defaultdict
from concurrent.futures import ProcessPoolExecutor
from datetime import date

day = lambda s: date.fromisoformat(s[:10])

def read(f):
    rows = {}
    for i in json.load(open(f, encoding='utf-8'))['issues']:
        x = i['fields']
        if not (x['duedate'] and x['resolutiondate']): continue
        changes = sorted((h['created'], t.get('from'), t.get('to')) for h in i['changelog']['histories'] for t in h['items'] if t['field'] == 'duedate')
        first = next((v for v in [c[1] for c in changes[:1]] + [c[2] for c in changes] if v), x['duedate'])
        now, done = day(x['duedate']), day(x['resolutiondate'])
        planned = min(day(first), now)
        rows[f.split('_')[1] + ':' + i['key']] = (f.split('_')[1] + ':' + x['project']['key'], done, (done - now).days, (done - planned).days)
    return rows

def report(name, projects):
    for label, ix in (('dates Jira shows now', 2), ('planned dates (Ask By)', 3)):
        for spare in (2, 7, 14):
            seen, late, fine, room, usual = [], [], [], [], []
            for v in projects:
                days = [x[1] for x in v]
                for x in v:
                    k = bisect_left(days, x[1])
                    past = sorted(p[ix] for p in v[max(0, k - 50):k])
                    if len(past) < 8: continue
                    seen.append((sum(p <= spare for p in past) / len(past), x[3] <= spare))
                    typical = max(0, past[(len(past) - 1) // 2])
                    (late if typical else fine).append(x[3] > 0)
                    usual.append(x[3] <= typical)
                    room.append(x[3] <= max(0, past[-(-len(past) * 3 // 4) - 1]))
            if not seen: continue
            bands = [[s for s in seen if lo <= s[0] < hi] for lo, hi in ((0, .5), (.5, .75), (.75, .9), (.9, 2))]
            print(f'{name:9} {label:23} spare {spare:2}: said {st.mean(q for q, _ in seen):.0%} made it, {st.mean(y for _, y in seen):.0%} did | '
                  + ' '.join(f'{st.mean(q for q, _ in b):.0%}>{st.mean(y for _, y in b):.0%} ({len(b)})' for b in bands if b))
        print(f'{name:9} {label:23} usually late: next late {st.mean(late or [0]):.0%} of {len(late)}; otherwise {st.mean(fine or [0]):.0%} of {len(fine)} | '
              f'made it with room for the usual delay {st.mean(usual):.0%}, with room for three in four {st.mean(room):.0%}')

if __name__ == '__main__':
    with ProcessPoolExecutor(6) as pool: items = {k: v for r in pool.map(read, glob.glob('c_*.json')) for k, v in r.items()}
    by = defaultdict(list)
    for x in items.values(): by[x[0]].append(x)
    for v in by.values(): v.sort(key=lambda x: x[1])
    on_time = [x for x in items.values() if x[2] <= 0]
    print(len(items), 'items;', sum(x[2] < x[3] for x in items.values()), 'had the date pushed back;', len(on_time), 'look on time, and', sum(x[3] > 0 for x in on_time), 'of those were late')
    tested = {p: v for p, v in by.items() if any(bisect_left([y[1] for y in v], x[1]) >= 8 for x in v)}
    print(sum(bisect_left([y[1] for y in v], x[1]) >= 8 for v in tested.values() for x in v), 'tested in', len(tested), 'projects')
    report('all', list(tested.values()))
    for site in ('atl', 'mdb', 'mar'): report(site, [v for p, v in tested.items() if p.startswith(site)])
