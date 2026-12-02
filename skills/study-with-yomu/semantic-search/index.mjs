// Generic incremental indexer.
// Usage: node index.mjs [--collection <name>] [--force]
//   --collection  which collection to index (default: yomu)
//   --force       ignore the existing index and embed everything
//
// Incremental rule: each item is hashed (sha256 of id + text). On rebuild,
// vectors are reused for items whose hash is unchanged; only new or changed
// items are embedded; items that no longer exist are dropped from the index.
// A model change (or --force) is the only thing that forces a full recompute.
// The indexer knows nothing about any language or data layout — all of that
// lives in ./collections/<name>.mjs (see README).
import { pipeline, env } from '@xenova/transformers';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const DIR = path.dirname(fileURLToPath(import.meta.url));
// Model cache lives inside the tool dir by default; override with
// EMBED_SEARCH_CACHE_DIR when the tool moves (e.g. shared cache, small disk).
env.cacheDir = process.env.EMBED_SEARCH_CACHE_DIR || path.join(DIR, 'models');
env.allowLocalModels = false;

const DEFAULT_MODEL = 'Xenova/paraphrase-multilingual-MiniLM-L12-v2';
const args = process.argv.slice(2);
const opt = (name, def) => { const i = args.indexOf(name); return i !== -1 && args[i + 1] ? args[i + 1] : def; };
const collName = opt('--collection', 'yomu');
const force = args.includes('--force');

const coll = await import(`./collections/${collName}.mjs`);
const MODEL = coll.model || DEFAULT_MODEL;
const INDEX_PATH = path.join(DIR, `index-${collName}.json`);
const LEGACY_PATH = path.join(DIR, 'index.json'); // first index built pre-split

const hash = (item) => crypto.createHash('sha256').update(item.id + '\n' + item.text).digest('hex');

const fresh = coll.extractItems();
console.log(`collection "${collName}": ${fresh.length} items extracted`);

// Load previous index (per-collection file, else the legacy single file).
let prev = null;
for (const p of [INDEX_PATH, LEGACY_PATH]) {
  if (fs.existsSync(p)) { prev = JSON.parse(fs.readFileSync(p, 'utf-8')); break; }
}
let prevById = new Map();
if (prev && !force) {
  if (prev.model !== MODEL || prev.quantized !== true) {
    console.log(`model changed (${prev.model} -> ${MODEL}): full recompute`);
  } else {
    for (const it of prev.items || []) prevById.set(it.id, it);
  }
}

let reused = 0, dropped = 0;
let dim = prev?.dim || 384; // updated from real vectors when embedding runs
const toEmbed = [];
for (const item of fresh) {
  item.hash = hash(item);
  const old = prevById.get(item.id);
  // Legacy entries have no hash: recompute it from their stored text.
  if (old && (old.hash === item.hash || (!old.hash && hash({ id: old.id, text: old.text }) === item.hash))) {
    item.vector = old.vector;
    reused++;
  } else {
    toEmbed.push(item);
  }
}
if (prev) {
  const freshIds = new Set(fresh.map((x) => x.id));
  for (const id of prevById.keys()) if (!freshIds.has(id)) dropped++;
}
console.log(`reuse ${reused}, embed ${toEmbed.length}, drop ${dropped}`);

if (toEmbed.length) {
  const t0 = Date.now();
  const extractor = await pipeline('feature-extraction', MODEL, { quantized: true, pooling: 'mean', normalize: true });
  console.log(`model loaded in ${((Date.now() - t0) / 1000).toFixed(1)}s`);
  const BATCH = 32;
  for (let i = 0; i < toEmbed.length; i += BATCH) {
    const batch = toEmbed.slice(i, i + BATCH);
    const out = await extractor(batch.map((x) => x.text), { pooling: 'mean', normalize: true });
    const vecs = out.tolist();
    if (vecs[0]) dim = vecs[0].length; // real dimension, not assumed
    batch.forEach((item, j) => { item.vector = vecs[j]; });
    console.log(`  embedded ${Math.min(i + BATCH, toEmbed.length)}/${toEmbed.length}`);
  }
}

const byType = {};
for (const it of fresh) byType[it.type] = (byType[it.type] || 0) + 1;
const index = {
  collection: collName, model: MODEL, dim, quantized: true,
  createdAt: prev?.createdAt || new Date().toISOString(),
  updatedAt: new Date().toISOString(),
  count: fresh.length, byType, items: fresh,
};
fs.writeFileSync(INDEX_PATH, JSON.stringify(index));
if (fs.existsSync(LEGACY_PATH) && INDEX_PATH !== LEGACY_PATH) fs.unlinkSync(LEGACY_PATH);
console.log(`wrote ${INDEX_PATH} (${(fs.statSync(INDEX_PATH).size / 1048576).toFixed(1)} MB)`);
console.log('by type:', byType);
