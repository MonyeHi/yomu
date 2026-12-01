// Homograph auto-scan — runs AFTER the script is confirmed, BEFORE synthesis.
// Order (Monye, 2026-12-01): script txt goes out plain first (no dictionary
// lookups — the wait stays short); only after he confirms does this scan run;
// a short heads-up is sent during generation (e.g. "改了 live → /lɪv/（动词）");
// synthesis proceeds with no second blocking round. The annotation goes into
// the TTS input ONLY; display text, subtitles and the review txt stay plain.
//
// EN (Kokoro) — DETECTION RULE (Monye, 2026-12-01): a word is a homograph
// ONLY when different meanings / parts of speech carry different
// pronunciations (live verb /lɪv/ vs noun /laɪv/; read present /riːd/ vs
// past /rɛd/). Same meaning with multiple phonetic variants (UK/US,
// stressed/weak — can /kæn/ vs /kən/) is accent variation, NOT a homograph:
// the American pronunciation is picked silently (Kokoro voice is af_heart,
// en-us; the lexicon is en-us) with no annotation and no notification.
// The Free Dictionary API CANNOT support this rule — its phonetics are
// entry-level, unlinked to meanings/POS (verified on "can": 2 phonetics,
// 3 meanings, no link) — so detection is by the CURATED LOCAL TABLE ONLY
// (config homographs.defaults — each entry is one meaning/POS + IPA +
// gloss). A word not in the table is never flagged. The scan applies the
// curated default IPA only when it differs from the lexicon pronunciation
// (checked by normalizing both phone strings); when they already match, no
// action. A word whose default has no verified respelling (see
// lib/pronounce.mjs) is FLAGGED, not forced. Explicit PRON annotations
// already in the script are never overridden.
//
// JA (VOICEVOX): a word is a homograph candidate if Jisho returns > 1
// distinct reading for the exact word (fallback: the yomu-data archive —
// words with multiple sense records / readings). The fix is KANA INPUT:
// the TTS text replaces the kanji word with its hiragana reading (verified
// 2026-12-01: あの方 -> OpenJTalk reads ホウ; あのかた -> カタ). The reading
// comes from the lesson's words[] (archive data); a homograph word without
// a reading is FLAGGED. user_dict was rejected (global engine state, not
// per-occurrence); audio_query accent_phrases is the fallback if kana input
// ever stops working.
import { readFileSync, writeFileSync, mkdirSync, existsSync, readdirSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { lexiconPhonesFor, normalizePhones, lookupRespelling } from "./pronounce.mjs";

const TOOL_DIR = path.dirname(path.dirname(new URL(import.meta.url).pathname));
const CACHE_FILE = path.join(TOOL_DIR, "cache", "dict-cache.json");
const YOMU_DATA = process.env.YOMU_DATA_DIR || path.join(homedir(), "workspace/yomu-data/archive/v1");

let cache = null;
function loadCache() {
  if (cache) return cache;
  cache = { en: {}, ja: {} };
  try { if (existsSync(CACHE_FILE)) cache = JSON.parse(readFileSync(CACHE_FILE, "utf8")); } catch { /* corrupt cache -> start fresh */ }
  return cache;
}
function saveCache() {
  try {
    mkdirSync(path.dirname(CACHE_FILE), { recursive: true });
    writeFileSync(CACHE_FILE, JSON.stringify(cache, null, 2));
  } catch { /* cache is best-effort */ }
}

async function fetchJson(url, timeoutMs) {
  try {
    // Jisho 403s the default Node fetch User-Agent (verified 2026-12-01:
    // curl works, bare fetch gets 403 + HTML) — send a browser UA.
    const res = await fetch(url, {
      signal: AbortSignal.timeout(timeoutMs),
      headers: { "User-Agent": "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36", Accept: "application/json" },
    });
    if (!res.ok) return null;
    return await res.json();
  } catch { return null; }
}

function stripSlashes(s) { return String(s).replace(/^\/|\/$/g, ""); }

// Normalize a phonetic string so transcription variants of the SAME
// pronunciation compare equal: US/UK spellings, rhotic vs non-rhotic,
// syllabic consonants, optional segments, stress/length marks.
// e.g. /ˈɡʌvə(n)mənt/ and /ˈɡʌvɚ(n)mənt/ both -> ɡʌvəmənt (same word,
// not a homograph); /laɪv/ vs /lɪv/ stay distinct.
export function normalizePhonetic(s) {
  return String(s)
    // Rhotic (US) vs non-rhotic (UK) transcriptions of the same vowel:
    // /pɔɹt/ (US) and /pɔːt/ (UK) are the same pronunciation.
    .replace(/ɑɹ/g, "ɑː").replace(/ɔɹ/g, "ɔː").replace(/ɜɹ/g, "ɜː")
    .replace(/ɪɹ/g, "ɪə").replace(/ɛɹ/g, "ɛə").replace(/ʊɹ/g, "ʊə")
    .replace(/əɹ/g, "ə")
    .replace(/[ˈˌː\s()./]/g, "")
    .replace(/ɚ/g, "ə").replace(/ɝ/g, "ɜ").replace(/ɵ/g, "ɜ")
    .replace(/l̩/g, "əl").replace(/n̩/g, "ən").replace(/m̩/g, "əm")
    .replace(/ɹ/g, "r");
}

// ---------- English ----------
// DETECTION RULE (Monye, 2026-12-01 — the accent trap): a word counts as a
// homograph ONLY when DIFFERENT meanings / parts of speech carry DIFFERENT
// pronunciations (live verb /lɪv/ vs noun/adjective /laɪv/; read present
// /riːd/ vs past /rɛd/). Same meaning with multiple phonetic variants
// (UK/US, stressed/weak — e.g. can /kæn/ vs /kən/) is accent variation,
// NOT a homograph: the American pronunciation is picked silently (our
// Kokoro voice is af_heart, en-us; the lexicon is en-us) with no annotation
// and no notification.
// The Free Dictionary API CANNOT support this rule: its phonetics are
// entry-level, unlinked to meanings/POS (verified on "can": 2 phonetics,
// 3 meanings, no link between them). So detection is by the CURATED LOCAL
// TABLE ONLY (config homographs.defaults — each entry is one meaning/POS +
// IPA + gloss). The API is not consulted for detection. A word not in the
// table is never flagged; a genuinely new homograph must be added to the
// table (with a verified respelling) when it shows up in material.
async function scanEnglishWord(word, cfg) {
  const lower = word.toLowerCase();
  const def = cfg.homographs.defaults?.[lower];
  if (!def) return { action: "none", word: lower, reason: "not in the curated homograph list" };
  const lexPhones = lexiconPhonesFor(lower);
  if (lexPhones && normalizePhones(lexPhones) === normalizePhones(def.ipa)) {
    return { action: "none", word: lower, reason: "lexicon already speaks the default sense" };
  }
  try {
    const respell = lookupRespelling(lower, def.ipa);
    return { action: "apply", word: lower, ipa: def.ipa, pos: def.pos, gloss: def.gloss, respelling: respell };
  } catch (e) {
    return { action: "flag", word: lower, ipa: def.ipa, pos: def.pos, gloss: def.gloss, reason: e.message };
  }
}

// ---------- Japanese ----------
let archiveIndex = null;
function archiveReadings(word) {
  if (archiveIndex === null) {
    archiveIndex = new Map();
    const dir = path.join(YOMU_DATA, "learning");
    if (existsSync(dir)) {
      for (const f of readdirSync(dir).filter((x) => x.endsWith(".jsonl"))) {
        for (const line of readFileSync(path.join(dir, f), "utf8").split("\n")) {
          if (!line.trim()) continue;
          try {
            const r = JSON.parse(line).data;
            if (!r?.lemma || !r.reading) continue;
            if (!archiveIndex.has(r.lemma)) archiveIndex.set(r.lemma, new Set());
            archiveIndex.get(r.lemma).add(r.reading);
          } catch { /* skip bad line */ }
        }
      }
    }
  }
  const raw = archiveIndex.get(word);
  if (!raw) return [];
  // Okurigana filter: the archive stores sense records, and an inflected
  // form can sit under the plain lemma (する with reading すれば — the
  // conditional, not an alternative reading). A reading of the word as
  // written must respect its okurigana: an all-kana word's reading is
  // itself; otherwise the reading must end with the word's trailing kana.
  // (Pure-kanji words accept any kana reading.)
  const isKana = (c) => (c >= "\u3041" && c <= "\u3096") || (c >= "\u30a1" && c <= "\u30fa");
  const allKana = [...word].every(isKana);
  let trail = "";
  for (let i = word.length - 1; i >= 0 && isKana(word[i]); i--) trail = word[i] + trail;
  return [...raw].filter((r) => {
    if (allKana) return r === word;
    if (trail) return r.endsWith(trail);
    return true;
  });
}

async function jaLookup(word, reading, cfg) {
  const c = loadCache();
  if (c.ja[word]) return { ...c.ja[word], source: "cache" };
  const url = (cfg.homographs.ja.api || "https://jisho.org/api/v1/search/words?keyword=") + encodeURIComponent(word);
  const data = await fetchJson(url, cfg.homographs.ja.timeout_ms ?? 8000);
  if (!data || !Array.isArray(data.data)) return null;
  // Match the word itself OR the lesson's reading for it: Jisho entries for
  // する list the kanji form 為る with reading する, so word-only matching
  // misses it and the archive fallback then misfires on inflected forms.
  // firstReading = the reading of the first entry for this exact word
  // (Jisho returns entries in commonness order) — it is the reading
  // OpenJTalk most likely defaults to; if the lesson's reading IS the
  // primary one, kana forcing is a no-op and the word is skipped (keeps the
  // heads-up free of words that were never at risk, e.g. 先生 せんせい).
  const readings = new Set();
  let firstReading = null;
  for (const e of data.data) {
    for (const j of e.japanese || []) {
      if ((j.word === word || (reading && j.reading === reading)) && j.reading) readings.add(j.reading);
      if (firstReading === null && j.word === word && j.reading) firstReading = j.reading;
    }
  }
  const out = { readings: [...readings], firstReading };
  c.ja[word] = out;
  saveCache();
  return { ...out, source: "jisho" };
}

// Decide one Japanese word (surface form + the lesson's reading for it).
// Returns { action: "apply-kana" | "flag" | "none", ... }.
async function scanJapaneseWord(word, reading, cfg) {
  let found = cfg.homographs.ja.enabled ? await jaLookup(word, reading, cfg) : null;
  let readings = found?.readings ?? [];
  let source = found?.source ?? "none";
  if (!readings.length) {
    readings = archiveReadings(word);
    source = readings.length ? "archive" : "none";
  }
  if (readings.length < 2) return { action: "none", word, reason: readings.length ? "single reading" : "no reading data (Jisho + archive)" };
  if (!reading) return { action: "flag", word, readings, source, reason: "homograph but the lesson has no reading for it — cannot force kana" };
  // Jisho primary-reading filter: if the lesson's reading is the first
  // (most common) Jisho reading for the word, OpenJTalk already reads it
  // that way — forcing kana changes nothing, so skip it silently.
  // firstReading is set for Jisho entries whether fresh or from cache.
  if (found?.firstReading && reading === found.firstReading) {
    return { action: "none", word, reason: "lesson reading is the primary Jisho reading" };
  }
  return { action: "apply-kana", word, reading, readings, source };
}

/** Build the TTS text for a JA segment: homograph words (by index into words[]) become kana. */
export function forceKanaText(text, words, kanaIdx) {
  if (!kanaIdx?.size) return text;
  let out = "";
  let pos = 0;
  words.forEach((w, i) => {
    const idx = text.indexOf(w.text, pos);
    if (idx === -1) throw new Error(`cannot locate word "${w.text}" in "${text}" for kana forcing`);
    out += text.slice(pos, idx);
    out += kanaIdx.has(i) ? w.reading : w.text;
    pos = idx + w.text.length;
  });
  return out + text.slice(pos);
}

// ---------- lesson scan ----------
function enWordsOf(text) {
  return [...new Set(String(text).split(/\s+/).map((w) => w.replace(/^[^A-Za-z']+|[^A-Za-z']+$/g, "").toLowerCase()).filter((w) => w.length >= 2))];
}

export async function scanLesson(lesson, cfg) {
  const applied = [];
  const flagged = [];
  if (cfg.homographs?.enabled === false) return { applied, flagged, skipped: true };
  const seenApplied = new Set();
  const noteApplied = (e) => { const k = `${e.lang}:${e.word}:${e.ipa ?? e.reading}`; if (!seenApplied.has(k)) { seenApplied.add(k); applied.push(e); } };

  const trLang = lesson.translation_lang ?? cfg.translation.lang;
  // Per-run memo: one dictionary lookup per UNIQUE word (not per occurrence);
  // the disk cache (dict-cache.json) covers repeat lessons.
  const jaMemo = new Map();

  // EN: scan a text; attach pron annotations to `target` (a segment or item).
  // existingPron: annotations already in the script — never overridden.
  async function scanEnText(text, target, sentence) {
    if (!text || cfg.homographs.en?.enabled === false) return;
    const existing = target.pron ?? {};
    for (const w of enWordsOf(text)) {
      if (existing[w] !== undefined || existing[`${w}#1`] !== undefined) continue;
      const d = await scanEnglishWord(w, cfg);
      if (d.action === "apply") {
        target.pron = { ...(target.pron ?? {}), [w]: d.ipa };
        noteApplied({ lang: "en", word: w, ipa: d.ipa, pos: d.pos, gloss: d.gloss, respelling: d.respelling, sentence: sentence.slice(0, 40) });
      } else if (d.action === "flag") {
        flagged.push({ lang: "en", word: w, ipa: d.ipa ?? null, pos: d.pos ?? null, gloss: d.gloss ?? null, reason: d.reason, candidates: d.candidates ?? null, meanings: d.meanings ?? null, sentence: sentence.slice(0, 40) });
      }
    }
  }

  // JA: scan one item's words; mark homograph indices for kana forcing
  // (kanaIdx is set on `item` itself). `words` is the word list for `text`.
  async function scanJaItem(item, words, sentence) {
    if (!words?.length || cfg.homographs.ja?.enabled === false) return;
    const kanaIdx = new Set();
    for (let i = 0; i < words.length; i++) {
      const w = words[i];
      const key = `${w.text}|${w.reading}`;
      let d = jaMemo.get(key);
      if (!d) { d = await scanJapaneseWord(w.text, w.reading, cfg); jaMemo.set(key, d); }
      if (d.action === "apply-kana") {
        kanaIdx.add(i);
        noteApplied({ lang: "ja", word: w.text, reading: w.reading, readings: d.readings, source: d.source, sentence: sentence.slice(0, 40) });
      } else if (d.action === "flag") {
        flagged.push({ lang: "ja", word: w.text, readings: d.readings, source: d.source, reason: d.reason, sentence: sentence.slice(0, 40) });
      }
    }
    if (kanaIdx.size) item.kanaIdx = [...kanaIdx];
  }

  if (lesson.segments) {
    for (const s of lesson.segments) {
      if (s.lang === "en") await scanEnText(s.text, s, s.text);
      else if (s.lang === "ja") await scanJaItem(s, s.words, s.text);
    }
  } else {
    const m = lesson.material || {};
    const t = lesson.type;
    const jaItems = []; // { ja, words, translation?, item } — item is the material object to annotate
    if (t === "article-reading" || t === "dictation") (m.sentences || []).forEach((s) => jaItems.push({ ja: s.ja, words: s.words, translation: s.translation, item: s }));
    else if (t === "listening-practice") (m.questions || []).forEach((q) => jaItems.push({ ja: q.audio.ja, words: q.audio.words, translation: q.translation, item: q }));
    else if (t === "dialogue") (m.turns || []).forEach((turn) => jaItems.push({ ja: turn.text, words: turn.words, translation: turn.translation, item: turn, lang: turn.lang }));
    else if (t === "shadowing") { if (m.text) jaItems.push({ ja: m.text, words: m.words, translation: m.translation, item: m }); }
    else if (t === "vocab-review") (m.words || []).forEach((w) => { if (w.example) jaItems.push({ ja: w.example.ja, words: w.example.words, translation: w.example.translation, item: w.example }); });
    else if (t === "grammar-lesson") (m.examples || []).forEach((ex) => jaItems.push({ ja: ex.ja, words: ex.words, translation: ex.translation, item: ex }));
    else if (t === "review-roundup") (m.items || []).forEach((it) => jaItems.push({ ja: it.ja, words: it.words, translation: null, item: it }));

    for (const j of jaItems) {
      await scanJaItem(j.item, j.words, j.ja);
      if (j.translation && trLang === "en") await scanEnText(j.translation, j.item, j.translation);
      if (j.lang === "en") await scanEnText(j.ja, j.item, j.ja);
    }
    // Grammar explanations (translation lang) are prose, not homograph-prone
    // in his material — skipped deliberately.
  }
  return { applied, flagged, skipped: false };
}

// Short heads-up lines for the DURING-GENERATION notification (Monye,
// 2026-12-01): after the scan, before synthesis finishes, he gets one line
// per changed word (e.g. 改了 live → /lɪv/（动词）). No blocking round, no
// annotation list in the delivery message — if a pronunciation is wrong he
// catches it on the finished audio and asks for a re-render (post-hoc).
export function formatAnnotationReport(scan) {
  const lines = [];
  for (const a of scan.applied) {
    if (a.lang === "en") lines.push(`改了 ${a.word} → /${a.ipa}/（${a.pos}，${a.gloss}）`);
    else lines.push(`改了 ${a.word} → 读作 ${a.reading}（另有读法：${a.readings.join("、")}，${a.source}）`);
  }
  for (const f of scan.flagged) {
    if (f.lang === "en") {
      const cands = f.candidates ? `（候选：${f.candidates.map((c) => `/${c}/`).join("、")}）` : "";
      lines.push(`注意 ${f.word}${f.ipa ? ` → /${f.ipa}/（${f.pos}，${f.gloss}）` : ""} 未改：${f.reason}${cands}`);
    } else {
      lines.push(`注意 ${f.word} 未改：${f.reason}`);
    }
  }
  if (!lines.length) lines.push("没有多音字改动。");
  return lines.join("\n");
}
