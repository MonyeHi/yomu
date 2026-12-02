// Semantic + regex search over a local collection index.
// Usage:
//   node search.mjs "<query>" [--collection <name>] [--top N] [--json]
//                    [--semantic-only] [--regex-only]
//   --collection defaults to yomu.
// Semantic = cosine similarity on multilingual embeddings (local model).
// Regex   = character match on title + text (query used as a RegExp; if it
//           fails to compile, treated as a literal string).
// This file is collection-agnostic: item types and labels come from the
// collection module; the index file is index-<collection>.json.
import { pipeline, env } from '@xenova/transformers';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const DIR = path.dirname(fileURLToPath(import.meta.url));
// Model cache lives inside the tool dir by default; override with
// EMBED_SEARCH_CACHE_DIR when the tool moves (e.g. shared cache, small disk).
env.cacheDir = process.env.EMBED_SEARCH_CACHE_DIR || path.join(DIR, 'models');
env.allowLocalModels = false;

const args = process.argv.slice(2);
const opt = (name, def) => { const i = args.indexOf(name); return i !== -1 && args[i + 1] ? args[i + 1] : def; };
const query = args.find((a) => !a.startsWith('--'));
const collName = opt('--collection', 'yomu');
const topN = parseInt(opt('--top', '8'), 10) || 8;
const asJson = args.includes('--json');
const semOnly = args.includes('--semantic-only');
const reOnly = args.includes('--regex-only');
if (!query) { console.error('Usage: node search.mjs "<query>" [--collection <name>] [--top N] [--json]'); process.exit(1); }

const coll = await import(`./collections/${collName}.mjs`).catch(() => ({ model: null, typeLabels: {} }));
const MODEL = coll.model || 'Xenova/paraphrase-multilingual-MiniLM-L12-v2';
const TYPE = coll.typeLabels || {};

const indexPath = path.join(DIR, `index-${collName}.json`);
const legacyPath = path.join(DIR, 'index.json');
const index = JSON.parse(fs.readFileSync(fs.existsSync(indexPath) ? indexPath : legacyPath, 'utf-8'));
if (index.model !== MODEL) console.error(`[warn] index built with ${index.model}, searching with ${MODEL}`);

function makeRegex(q) {
  try { return new RegExp(q, 'i'); }
  catch { return new RegExp(q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i'); }
}
const re = makeRegex(query);
function regexHit(item) {
  const hay = `${item.title}\n${item.text}`;
  const m = hay.match(re);
  if (!m) return null;
  const i = m.index ?? 0;
  const start = Math.max(0, i - 25);
  return (start > 0 ? '…' : '') + hay.slice(start, i + m[0].length + 35).replace(/\n/g, ' ') + '…';
}

let qvec = null;
if (!reOnly) {
  const extractor = await pipeline('feature-extraction', MODEL, { quantized: true, pooling: 'mean', normalize: true });
  qvec = (await extractor([query], { pooling: 'mean', normalize: true })).tolist()[0];
}
const dot = (a, b) => { let s = 0; for (let i = 0; i < a.length; i++) s += a[i] * b[i]; return s; };

const results = [];
for (const item of index.items) {
  const sem = qvec ? dot(qvec, item.vector) : -1;
  const snippet = semOnly ? null : regexHit(item);
  if (semOnly && sem < 0.05) continue;
  if (reOnly && !snippet) continue;
  if (!semOnly && !reOnly && sem < 0.05 && !snippet) continue;
  results.push({ item, sem, snippet, score: sem + (snippet ? 0.25 : 0) });
}
results.sort((a, b) => b.score - a.score);
const top = results.slice(0, topN);

if (asJson) {
  console.log(JSON.stringify(top.map(({ item, sem, snippet }) => ({
    id: item.id, type: item.type, title: item.title, source: item.source,
    meta: item.meta, semantic: +sem.toFixed(3), regex: !!snippet, snippet: snippet || '',
    text: item.text.slice(0, 300),
  })), null, 2));
  process.exit(0);
}

console.log(`查询：${query}  （集合 ${collName}，索引 ${index.count} 条，模型 ${MODEL}）`);
console.log(`语义命中 ${results.filter((r) => r.sem >= 0.05).length} 条，字符命中 ${results.filter((r) => r.snippet).length} 条\n`);
top.forEach(({ item, sem, snippet }, i) => {
  const tags = [sem >= 0.05 ? `语义 ${sem.toFixed(2)}` : null, snippet ? '字符' : null].filter(Boolean).join(' + ');
  console.log(`${i + 1}. [${TYPE[item.type] || item.type}] ${item.title}  (${tags})`);
  if (item.source) console.log(`   来源：${item.source}`);
  if (item.meta?.status) console.log(`   状态：${item.meta.status}${item.meta.jlpt ? ' · ' + item.meta.jlpt : ''}`);
  console.log(`   ${snippet || item.text.slice(0, 120).replace(/\n/g, ' ')}`);
  console.log(`   id: ${item.id}`);
});
if (!top.length) console.log('（无匹配。试试换个词，或用 --regex-only / --semantic-only 单独查）');
