# Yomu linguistic evidence adapter (experimental, local)

This is an opt-in, read-only CLI/Python API, not an automatic feature in Yomu's
browser reader or sync workflow. It does not require an LLM, private token,
learner archive or Lichtung board.

Build the database using the pinned pipeline in
[MonyeHi/yomu-data / research/japanese-linguistic-graph-v1](https://github.com/MonyeHi/yomu-data/tree/research/japanese-linguistic-graph-v1/linguistic-graph)
(the repository is private). Do not publish the generated database; see its
license audit. Point this query at your local file:

    python scripts/linguistic-graph/query.py --db /path/to/graph.sqlite 食べる
    python scripts/linguistic-graph/query.py --db /path/to/graph.sqlite はし --limit 5
    python scripts/linguistic-graph/query.py --db /path/to/graph.sqlite 食べました
    python scripts/linguistic-graph/query.py --db /path/to/graph.sqlite 橋 --reading はし
    YOMU_LINGUISTIC_DB=/path/to/graph.sqlite python scripts/linguistic-graph/test_query.py

Each response includes exact-match candidates, senses (including restrictions),
matched form type, independent concepts (grammar/kanji/radical), typed
relationships, source metadata and explicit truncation. Reading filters narrow
entries, not senses; inspect individual sense restrictions before selecting.
Source IDs for corpus witnesses are references, not text or teacher endorsement.
The CLI uses Python stdlib only and opens SQLite in read-only mode.

A future Yomu/Lichtung consumer should:
1. Resolve the learner record to candidate JMdict entry and then sense, using
   reading, context and uncertainty. Never merge the learner's own IDs blindly.
2. Pass only qualified candidate evidence to the existing pedagogical decision
   layer. Keep scores/learning state in the learner archive, not here.
3. Allow missing matches and ambiguous results; continue existing flow.
4. Retain source provenance, draft flags and relation methods.

The existing `scripts/knowledge/` workflow derives private, learner-specific
recommendations. It remains unchanged; no new automatic workflow or network
transmission is installed.
