// Word-duration cache for Kokoro karaoke timings.
// The bottleneck is per-word isolated synthesis (N+1 syntheses per sentence).
// Common words repeat across lessons, so measured durations are cached and
// reused. DURATIONS ONLY (a float per word) — never audio — so the file stays
// tiny (a few hundred KB for thousands of words).
//   key: "<sid>|<speed>|<tts form>" (the form actually synthesized, lowercase)
//   value: { seconds, lastUsed }
// Bound: 20,000 entries max; when exceeded, least-recently-used entries are
// pruned back to 18,000. Invalidated ONLY when the voice model or the
// lexicon changes (fingerprint = mtime+size of model.onnx and
// lexicon-en-us.txt); a fingerprint mismatch discards the whole cache.
import { readFileSync, writeFileSync, mkdirSync, existsSync, statSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";

const TOOL_DIR = path.dirname(path.dirname(new URL(import.meta.url).pathname));
export const CACHE_FILE = path.join(TOOL_DIR, "cache", "word-durations.json");
const MAX_ENTRIES = 20000;
const PRUNE_TO = 18000;

const MODELS = path.join(homedir(), "workspace/tools/drawcast-v2/models");

function fingerprint() {
  try {
    const m = statSync(path.join(MODELS, "kokoro-en-v0_19/model.onnx"));
    const l = statSync(path.join(MODELS, "lexicon-en-us.txt"));
    return `model:${m.mtimeMs}:${m.size}|lex:${l.mtimeMs}:${l.size}`;
  } catch { return "unknown"; }
}

let cache = null;
let dirty = false;
export let stats = { hit: 0, miss: 0 };

function load() {
  if (cache) return cache;
  cache = { fingerprint: fingerprint(), entries: {} };
  try {
    if (existsSync(CACHE_FILE)) {
      const saved = JSON.parse(readFileSync(CACHE_FILE, "utf8"));
      if (saved.fingerprint === cache.fingerprint && saved.entries) cache.entries = saved.entries;
    }
  } catch { /* corrupt cache -> start fresh */ }
  return cache;
}

export function wordDurationKey(sid, speed, form) {
  return `${sid}|${speed}|${String(form).toLowerCase()}`;
}

export function getWordDuration(key) {
  const c = load();
  const e = c.entries[key];
  if (!e) { stats.miss++; return null; }
  stats.hit++;
  e.lastUsed = new Date().toISOString();
  dirty = true;
  return e.seconds;
}

export function setWordDuration(key, seconds) {
  const c = load();
  c.entries[key] = { seconds, lastUsed: new Date().toISOString() };
  dirty = true;
}

export function saveWordDurationCache() {
  if (!cache || !dirty) return { entries: cache ? Object.keys(cache.entries).length : 0, saved: false };
  const c = load();
  const keys = Object.keys(c.entries);
  if (keys.length > MAX_ENTRIES) {
    keys.sort((a, b) => (c.entries[a].lastUsed < c.entries[b].lastUsed ? -1 : 1));
    for (const k of keys.slice(0, keys.length - PRUNE_TO)) delete c.entries[k];
  }
  try {
    mkdirSync(path.dirname(CACHE_FILE), { recursive: true });
    writeFileSync(CACHE_FILE, JSON.stringify(c));
    dirty = false;
    return { entries: Object.keys(c.entries).length, saved: true };
  } catch { return { entries: Object.keys(c.entries).length, saved: false }; }
}
