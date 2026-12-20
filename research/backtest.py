"""Tests Ask By's odds on real finished work from three public Jira sites.

Download first, into this folder (nothing is stored in git), for each site and startAt = 0, 1000, 2000:
  curl -G SITE/rest/api/2/search --data-urlencode 'jql=duedate is not EMPTY AND resolved >= "2015-01-01" ORDER BY key' \\
    -d startAt=0 -d maxResults=1000 -d fields=duedate,resolutiondate,created,project,resolution -o d_atl_0.json
Sites: atl https://jira.atlassian.com, mdb https://jira.mongodb.org, mar https://jira.mariadb.org
Then: python backtest.py
"""
import json,glob,statistics as st
from datetime import date
from collections import defaultdict
items={}
for f in glob.glob('d_*.json'):
    try: d=json.load(open(f,encoding='utf-8'))
    except Exception: print('bad',f); continue
    if d['issues'] and d['startAt']==0: print(f,'total',d['total'],'page',len(d['issues']))
    site=f.split('_')[1]
    for i in d['issues']:
        x=i['fields']
        if x['duedate'] and x['resolutiondate']: items[site,i['key']]=(site+':'+x['project']['key'],date.fromisoformat(x['duedate']),date.fromisoformat(x['resolutiondate'][:10]))
P=defaultdict(list)
for p,due,fin in items.values(): P[p].append((fin,(fin-due).days))
print('items',len(items),'projects',len(P))
lowmed=lambda v:sorted(v)[(len(v)-1)//2]
rows=[]
for p,v in sorted(P.items()):
    v.sort()
    for k,(fin,late) in enumerate(v):
        prior=[l for f,l in v if f<fin][-50:]      # only work finished on an earlier day
        if len(prior)<8: continue                  # the app's own minimum
        e=max(0,lowmed(prior)); rows.append((p,late,e))
def rep(name,r):
    if not r: return
    a=[abs(l) for _,l,e in r]; b=[abs(l-e) for _,l,e in r]
    print(f"{name}: n={len(r)} projects={len({x[0] for x in r})} late={sum(l>0 for _,l,e in r)/len(r):.0%} | mean off: due {st.mean(a):.1f} est {st.mean(b):.1f} | median off: due {st.median(a)} est {st.median(b)} | est closer {sum(y<x for x,y in zip(a,b))/len(r):.0%} worse {sum(y>x for x,y in zip(a,b))/len(r):.0%}")
rep('ALL',rows)
w=[r for r in rows if r[2]>0]; z=[r for r in rows if r[2]==0]
rep('when app warns (usual delay >0)',w); rep('when app does not',z)
for p in sorted({r[0] for r in rows}): rep('  '+p,[r for r in rows if r[0]==p])

def share(r): return f"{sum(x[1]>0 for x in r)}/{len(r)} = {sum(x[1]>0 for x in r)/max(1,len(r)):.0%} late"
for name,keep in [('all',lambda p:1),('atlassian',lambda p:p[:3]=='atl'),('mongodb',lambda p:p[:3]=='mdb'),('mariadb',lambda p:p[:3]=='mar'),('all but MDEV',lambda p:p!='mar:MDEV'),('all but CONFSERVER+MDEV',lambda p:p not in('mar:MDEV','atl:CONFSERVER'))]:
    r=[x for x in rows if keep(x[0])]; print(f"{name:26} usually late: {share([x for x in r if x[2]>0])} | otherwise: {share([x for x in r if x[2]==0])}")
from collections import Counter; print(Counter(x[0] for x in rows if x[2]>0))
print('odds: share of earlier items that made it with S spare days, against what happened')
for S in (2,7,14):
    bins=defaultdict(list)
    for p,v in P.items():
        for fin,late in v:
            prior=[l for f,l in v if f<fin][-50:]
            if len(prior)<8: continue
            q=sum(l<=S for l in prior)/len(prior); bins[0 if q<.5 else 1 if q<.75 else 2 if q<.9 else 3].append((q,late<=S,p))
    print(S,' | '.join(f"said {sum(q for q,_,_ in b)/len(b):.0%} got {sum(y for _,y,_ in b)/len(b):.0%} (n={len(b)}, {len({p for *_,p in b})} projects)" for _,b in sorted(bins.items())))
