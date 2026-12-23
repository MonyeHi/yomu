"""Read-only local Japanese linguistic evidence retrieval for Yomu/Lichtung."""
import argparse
import json
from pathlib import Path
import sqlite3
import unicodedata

def decode(row):
    result=dict(row)
    for k in ('data','evidence','metadata'):
        if k in result:
            result[k]=json.loads(result[k])
    return result

def lookup(db_path, term, *, limit=10, edge_limit=15, reading=None):
    if not isinstance(term,str) or not term.strip() or len(term)>200:
        raise ValueError('Expected a nonempty Japanese lookup term of at most 200 characters')
    if not 1<=limit<=50 or not 1<=edge_limit<=100:
        raise ValueError('Limits outside supported ranges')
    term=unicodedata.normalize('NFC',term.strip())
    with sqlite3.connect(Path(db_path).resolve().as_uri()+'?mode=ro',uri=True) as db:
        db.row_factory=sqlite3.Row
        meta={r['key']:json.loads(r['value']) for r in db.execute('SELECT * FROM meta')}
        if meta.get('schema_version')!=1:
            raise ValueError('Unsupported linguistic graph schema')
        condition='a.term=?'
        params=[term]
        if reading is not None:
            condition+=" AND EXISTS(SELECT 1 FROM alias b WHERE b.word=a.word AND b.kind='reading' AND b.term=?)"
            params.append(unicodedata.normalize('NFC',reading))
        unique=f'SELECT DISTINCT a.word FROM alias a WHERE {condition}'
        total=db.execute(f'SELECT count(*) FROM ({unique})',params).fetchone()[0]
        words=db.execute(f'SELECT n.* FROM node n JOIN ({unique}) a ON a.word=n.id ORDER BY n.id LIMIT ?',(*params,limit)).fetchall()
        def edges(node_id):
            # Return separate relation groups rather than burying uncommon evidence
            # under numerous conjugations or sentence references.
            groups=db.execute('SELECT DISTINCT rel FROM edge WHERE src=? OR dst=? ORDER BY rel',(node_id,node_id))
            result={}
            for (rel,) in groups:
                rows=db.execute("""SELECT e.*,n.kind AS neighbor_kind,n.label AS neighbor_label
                    FROM edge e JOIN node n ON n.id=CASE WHEN e.src=? THEN e.dst ELSE e.src END
                    WHERE (e.src=? OR e.dst=?) AND e.rel=?
                    ORDER BY e.src,e.dst,e.source LIMIT ?""",(node_id,node_id,node_id,rel,edge_limit+1)).fetchall()
                result[rel]={'truncated':len(rows)>edge_limit,'items':[decode(r) for r in rows[:edge_limit]]}
            return result
        results=[]
        for w in words:
            candidate=decode(w)
            candidate['matched_aliases']=[dict(r) for r in db.execute('SELECT kind,original FROM alias WHERE term=? AND word=? ORDER BY kind,original',(term,w['id']))]
            candidate['senses']=[]
            for s in db.execute("""SELECT n.* FROM edge e JOIN node n ON e.dst=n.id
                WHERE e.src=? AND e.rel='has_sense' ORDER BY CAST(substr(n.id,instr(n.id,':sense:')+7) AS INTEGER)""",(w['id'],)):
                sense=decode(s)
                sense['relations']=edges(s['id'])
                candidate['senses'].append(sense)
            candidate['forms']=[decode(r) for r in db.execute("""SELECT n.* FROM edge e JOIN node n ON e.dst=n.id
                WHERE e.src=? AND e.rel IN ('has_writing','has_reading') ORDER BY n.id""",(w['id'],))]
            candidate['relations']=edges(w['id'])
            results.append(candidate)
        # Exact grammar/kanji/radical lookup, independent of word candidates.
        concepts=[decode(r) for r in db.execute("""SELECT * FROM node WHERE label=? AND kind IN
            ('grammar','kanji','radical') ORDER BY id LIMIT ?""",(term,limit+1))]
        for item in concepts[:limit]:
            item['relations']=edges(item['id'])
        sources=[decode(r) for r in db.execute('SELECT * FROM source ORDER BY path')]
        # Metadata tags may be large. Retain attribution, hashes, method warnings; not entire tag dictionaries.
        for s in sources:
            s['metadata']={k:v for k,v in s['metadata'].items() if k in
                ('source','source_url','license','source_version','attribution','warnings','filter')}
        return {'schema_version':1,'graph':meta,'term':term,'reading_filter':reading,
                'candidate_count':total,'truncated':total>limit,'candidates':results,
                'concepts':concepts[:limit],'concepts_truncated':len(concepts)>limit,
                'interpretation':'Candidates and relations are linguistic evidence, not chosen senses, mastery or learning recommendations.',
                'sources':sources}

def main():
    p=argparse.ArgumentParser()
    p.add_argument('--db',required=True)
    p.add_argument('term')
    p.add_argument('--reading')
    p.add_argument('--limit',type=int,default=10)
    p.add_argument('--edge-limit',type=int,default=15)
    a=p.parse_args()
    print(json.dumps(lookup(a.db,a.term,reading=a.reading,limit=a.limit,edge_limit=a.edge_limit),ensure_ascii=False,indent=2))

if __name__=='__main__':
    main()
