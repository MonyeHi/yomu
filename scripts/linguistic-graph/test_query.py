"""Run on the actual graph built by yomu-data. No learner records required."""
import os
import sqlite3
import unittest
from query import lookup

DB=os.environ['YOMU_LINGUISTIC_DB']

class QueryTest(unittest.TestCase):
    def test_word_and_senses(self):
        result=lookup(DB,'食べる')
        self.assertTrue(result['candidates'])
        self.assertTrue(any(s['data']['gloss'] for c in result['candidates'] for s in c['senses']))
        self.assertTrue(any('generated_inflection' in c['relations'] for c in result['candidates']))
        self.assertTrue(result['sources'])
    def test_ambiguous_reading_and_limit(self):
        full=lookup(DB,'はし',limit=50)
        self.assertGreater(full['candidate_count'],1)
        small=lookup(DB,'はし',limit=1)
        self.assertTrue(small['truncated'])
        self.assertEqual(len(small['candidates']),1)
        self.assertFalse(lookup(DB,'橋',reading='ありえない')['candidates'])
    def test_generated_form(self):
        results=lookup(DB,'食べました')['candidates']
        self.assertTrue(any(c['label']=='食べる' and any(a['kind']=='generated_inflection' for a in c['matched_aliases']) for c in results))
    def test_unknown_and_no_injection(self):
        self.assertEqual(lookup(DB,"' OR 1=1 --")['candidate_count'],0)
        self.assertEqual(lookup(DB,'未知語XYZ123')['candidate_count'],0)
        with self.assertRaises(ValueError): lookup(DB,'')
    def test_kanji(self):
        res=lookup(DB,'食')
        self.assertTrue(any(c['kind']=='kanji' for c in res['concepts']))
    def test_draft_not_promoted(self):
        with sqlite3.connect(DB) as db:
            pattern=db.execute("SELECT label FROM node WHERE kind='grammar' LIMIT 1").fetchone()[0]
        self.assertEqual(lookup(DB,pattern)['concepts'][0]['data']['review_status'],'draft')
    def test_read_only(self):
        import hashlib
        from pathlib import Path
        before=hashlib.sha256(Path(DB).read_bytes()).digest()
        lookup(DB,'読む')
        self.assertEqual(before,hashlib.sha256(Path(DB).read_bytes()).digest())
if __name__=='__main__':
    unittest.main()
