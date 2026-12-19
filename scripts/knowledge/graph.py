"""Derived knowledge only. Rebuild bounded neighborhoods from cached analyses."""
import hashlib
import json
import math
import re
from collections import defaultdict
from sudachipy import dictionary
from origins import corroboration

VERSION = 1
ALGORITHM = 3
LIMIT = dict(morphology=4, semantic=5, component=3, context=3, ai=2)
MINIMUM = .70
MARGIN = .05


def digest(value):
    return hashlib.sha256(json.dumps(value, sort_keys=True).encode()).hexdigest()


def analyze(rows, previous, ask=None, similarities=()):
    words = {}
    for row in rows:
        data = row['data']
        if row['kind'] != 'learning' or not data.get('lemma') or data.get('contextEnabled') is False:
            continue
        if row.get('deleted') and row['deleted'] >= max(row.get('clock', {}).values(), default=''):
            continue
        words[row['id']] = data
    previous = previous if previous.get('version') == VERSION else {}
    cache, buckets, titles = {}, defaultdict(list), defaultdict(list)
    tokenizer = None
    for i, d in sorted(words.items()):
        title = d['lemma']
        titles[title].append(i)
        examples = [x['ja'] for x in d.get('examples') or [] if isinstance(x, dict) and x.get('ja')]
        key = digest([title, examples, d.get('meaning'), d.get('reading'), d.get('status')])
        record = previous.get('analysis', {}).get(i, {})
        if record.get('key') != key:
            tokenizer = tokenizer or dictionary.Dictionary().tokenizer()
            def bases(s):
                return [t.dictionary_form() for t in tokenizer.tokenize(s)
                        if t.part_of_speech()[0] in ('名詞','動詞','形容詞','形状詞') and not t.is_oov()]
            record = dict(key=key, lemma=title, bases=bases(title),
                          context=sorted({x for s in examples[:8] for x in bases(s)}))
        cache[i] = record
        for c in sorted(set(re.findall('[一-龯]', title))):
            buckets['component', c].append(i)
        if d.get('wordGroupId'):
            buckets['group', d['wordGroupId']].append(i)
        for gloss in re.split('[,、;；，]', d.get('meaning') or ''):
            gloss = gloss.strip().casefold()
            if 2 <= len(gloss) <= 36:
                buckets['meaning', gloss].append(i)

    pairs = {}
    def link(a,b,kind,score,reason,verified=False):
        if a == b or score < MINIMUM:
            return
        pair = tuple(sorted((a,b)))
        if score > pairs.get(pair, {}).get('score', 0):
            pairs[pair] = dict(a=a,b=b,kind=kind,score=score,evidence=reason,verified=verified)

    def unique(term):
        ids = titles.get(term, [])
        return ids[0] if len(ids)==1 else None

    frequency=defaultdict(int)
    for record in cache.values():
        for term in record['context']:
            frequency[term]+=1
    for i, r in cache.items():
        if len(r['bases'])==1 and unique(r['bases'][0]):
            link(i,unique(r['bases'][0]),'morphology',.97,'Sudachi dictionary form')
        for t in r['context']:
            if unique(t):
                # Very common words provide little evidence of a meaningful link.
                specificity=1-math.log(frequency[t])/math.log(max(2,len(words)))
                mutual=r['lemma'] in cache[unique(t)]['context']
                link(i,unique(t),'context',round(.44+.38*specificity+.11*mutual,3),'Occurs in a saved example')
    for a,b,similarity in similarities:
        if a in words and b in words and similarity>=.88:
            link(a,b,'semantic',round(.70+.14*(similarity-.88)/.12,4),
                 f'Multilingual MiniLM similarity {similarity:.2f}')
    candidates = []
    for (kind,key), ids in buckets.items():
        if kind != 'component':
            for j,a in enumerate(ids):
                for b in ids[j+1:j+7]:
                    if kind=='group':
                        link(a,b,'morphology',.99,'Explicit Yomu word group',True)
                    else:
                        link(a,b,'semantic',.86,'Shared definition')
            continue
        if key in titles:
            if unique(key):
                for i in ids:
                    link(i,unique(key),'component',.82,'Contains this written character')
            continue
        # Written overlap alone is not evidence of historical etymology.
        size=len({words[i]['lemma'] for i in ids})
        if size<3:
            continue
        known=sum(words[i].get('status')=='known' for i in ids)/len(ids)
        relevance=sum(min(10,words[i].get('seenCount') or 0) for i in ids)/(10*len(ids))
        richness=len({words[i].get('meaning') for i in ids})/len(ids)
        transfer=min(1,math.log1p(size)/4)
        gain=.35*transfer+.2*richness+.2*relevance+.25*(1-1/size)
        # Estimate bridges between distinct dictionary roots. Discount repeated
        # senses, and use limited exposure when little is already mastered.
        roots={root for i in ids for root in cache[i]['bases']}
        bridge=min(1,len(roots)/size)
        compression=1-1/size
        gain=.7*gain+.15*bridge+.15*compression
        readiness=.55+.45*known
        interference=(len(ids)-size)/len(ids)
        cost=.3*(1-richness)
        value=gain*readiness/(1+cost+interference)
        candidates.append(dict(title=key,support=ids,value=round(value,4),count=size))

    # Corroboration never establishes an edge or clears the minimum threshold.
    for (a,b),edge in pairs.items():
        source=corroboration(words[a],words[b])
        if source:
            edge['originSource']=source
            edge['score']=min(1,round(edge['score']+.02,4))
    ai = dict(previous.get('ai', {}))
    pending = []
    for pair, edge in sorted(pairs.items(),key=lambda x:-x[1]['score']):
        if edge['verified'] or edge.get('originSource'):
            continue
        key=digest([edge['kind'],pair,[cache[i]['key'] for i in pair]])
        edge['key']=key
        if key not in ai and len(pending)<12:
            pending.append((key,[words[i]['lemma'][:40] for i in pair]))
    if ask and pending:
        for j,reason in enumerate(ask([terms for _,terms in pending])):
            if j<len(pending) and isinstance(reason,str) and len(reason)<=100:
                ai[pending[j][0]]=reason
    used={}
    for edge in pairs.values():
        key=edge.get('key')
        if key in ai:
            used[key]=ai[key]
            if ai[key]:
                edge.update(model='DeepSeek',explanation=ai[key])
            elif edge['kind']=='semantic':
                edge['score']=0

    old={(e['a'],e['b'],e['kind']) for e in previous.get('edges',[])}
    def priority(e):
        return e['score']+MARGIN*((e['a'],e['b'],e['kind']) in old)
    counts=defaultdict(int)
    edges=[]
    for e in sorted(pairs.values(),key=priority,reverse=True):
        limits=[(i,e['kind']) for i in (e['a'],e['b'])]
        if e.get('model'):
            limits.extend((i,'ai') for i in (e['a'],e['b']))
        if e['score']<MINIMUM or any(counts[i,k]>=LIMIT[k] for i,k in limits):
            continue
        edges.append(e)
        for item in limits:
            counts[item]+=1
    # Greedy marginal coverage discounts overlapping explanations.
    ranked, covered=[],set()
    readiness=sum(d.get('status')=='known' for d in words.values())/max(1,len(words))
    budget=min(40,math.ceil(len(words)*(.005+.015*readiness)))
    while candidates and len(ranked)<budget:
        def marginal(c):
            return c['value']*len(set(c['support'])-covered)/len(c['support'])
        best=max(candidates,key=marginal)
        if marginal(best)<.22:
            break
        candidates.remove(best)
        covered.update(best['support'])
        ranked.append(best)
    return dict(version=VERSION,algorithm=ALGORITHM,analysis=cache,edges=edges,candidates=ranked,ai=used)
