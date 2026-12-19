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
