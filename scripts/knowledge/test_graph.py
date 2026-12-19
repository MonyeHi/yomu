from graph import analyze
words=['食べる','食べた','食品','食事','朝食']+['試験'+str(i) for i in range(12)]
rows=[dict(id=str(i),kind='learning',data=dict(lemma=w,meaning='exam' if i>4 else w,status='known')) for i,w in enumerate(words)]
g=analyze(rows,{},lambda terms:['test']*len(terms))
assert any(e['kind']=='morphology' for e in g['edges'])
assert any(c['title']=='食' for c in g['candidates'])
for r in rows:
    edges=[e for e in g['edges'] if r['id'] in [e['a'],e['b']]]
    assert sum(bool(e.get('model')) for e in edges)<=2
    assert sum(e['kind']=='semantic' for e in edges)<=5
assert analyze(rows,g)==g
print('Graph checks passed')

from semantic import discover
import numpy as np
import base64
import json

def pair(reading):
    return [dict(id=str(i),kind='learning',data=dict(lemma=w,reading=r))
            for i,(w,r) in enumerate([('火',reading),('花火','はなび')])]

plain=analyze(pair('か'),{})['edges'][0]
supported=analyze(pair('ひ'),{},lambda _:['invented'])['edges'][0]
assert 'originSource' not in plain and 'originSource' in supported
assert supported['score']==round(plain['score']+.02,4) and 'explanation' not in supported
assert not analyze(pair('か'),{},similarities=[('0','1',.79)])['edges'][0].get('originSource')
def fake(texts):
    for text in texts:
        yield base64.b64encode(np.array([1,2,3],dtype='int8')).decode()
words={r['id']:r['data'] for r in pair('ひ')}
cache={}
first=list(discover(words,{},cache,fake))
assert len(first)==1
assert first==list(discover(words,cache,{},lambda _:1/0))
assert not list(discover({}, {}, {}))
print('Provenance cap and incremental embeddings passed')
