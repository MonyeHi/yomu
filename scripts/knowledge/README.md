# Knowledge discovery

The main-branch workflow polls MonyeHi/yomu-data every three hours and on manual dispatch. A private-repository push cannot directly trigger a separate public repository. Set Actions secrets YOMU_DATA_TOKEN (fine-grained token for yomu-data only, Contents read/write) and DEEPSEEK_API_KEY in MonyeHi/yomu. Protect main and review changes to the workflow and scripts before merging. Standard public hosted runners and DeepSeek have separate billing.

Only the Japanese lemma pairs (up to 12 per changed snapshot) go to DeepSeek for explanations and semantic filtering. No prompts, archive contents or generated artifacts go into public logs. The job reads the private learning shards and publishes derived/knowledge-v1.json and derived/minilm-v1.json in that private repository with a non-forced commit. No learning record is written. An unchanged shard manifest skips processing. Changed snapshots reread all shards and reuse unchanged Sudachi analyses. Manual rebuild invalidates the cache.

Word group membership is explicit. Dictionary forms, shared meanings, written components and example co-occurrence are reviewable evidence. Written components alone never prove etymology. The value heuristic rewards coverage, relevance, diversity and readiness with diminishing returns. Scores are not probabilities. Human edits and decisions belong to the board, outside the generated file.

For local validation install requirements.txt and run python test_graph.py. With gh authenticated, python sync.py outside Actions does a read-only check with no model calls.

The engine uses the pinned Xenova ONNX conversion of sentence-transformers/paraphrase-multilingual-MiniLM-L12-v2 (Apache-2.0 upstream, see https://huggingface.co/sentence-transformers/paraphrase-multilingual-MiniLM-L12-v2). Mean-pooled vectors are cached as signed bytes in the private repository. Only reciprocal top-five neighbours at cosine similarity ≥ 0.88 enter semantic review. Exact search uses bounded memory but quadratic compute. The model runs on the runner and only public model assets are fetched. Treat embeddings as private.

Reviewed entries in origins.py refer to Japanese-language entries at English Wiktionary (https://en.wiktionary.org/wiki/花火#Japanese, https://en.wiktionary.org/wiki/着物#Japanese, https://en.wiktionary.org/wiki/電話#Japanese). Only matching headwords and readings can add up to 0.02 to an already qualified link. No external text is copied. AI is excluded from these decisions.
