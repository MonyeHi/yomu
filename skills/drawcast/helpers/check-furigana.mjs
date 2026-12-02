/**
 * check-furigana.mjs — hard gate: every non-mastered word must be VISIBLE on the board.
 *
 * Rule (Monye, 2026-12-01 — after he found 中には missing from the s7 video):
 * before a 板书 script is rendered, every Japanese word in it is looked up in
 * the Yomu archive. A word is NON-MASTERED when its archive status is
 * `learning` or `encountered`, or it is absent from the archive. For every
 * non-mastered word, ALL of these must hold:
 *   (a) the word has its own board line/chunk, and that line carries its
 *       reading in parentheses right after the kanji, e.g. 中（なか）には,
 *       待（ま）つ, 直（なお）そう, 自分（じぶん）たち.
 *       (The board draws plain text, so parenthetical readings are the
 *       mechanism — there is no ruby on the board.)
 *   (b) the step that lists the word has a `ja` field containing the word,
 *       so it is read aloud in Japanese.
 * Mastered (`known`) words stay plain, no parenthetical reading. The
 * full-sentence display lines (the sentence shown whole in the first/last
 * steps) stay plain; the annotation lives on the chunk/word lines — but a
 * word in the full sentence must still be taught on a chunk line somewhere.
 *
 * Phrases/compounds are segmented into the archive's lemmas where possible
 * (中には -> 中 なか; 待つのではなく -> 待つ まつ). If a reading is missing
 * from the archive, the checker flags it as needing a Jisho lookup rather
 * than guessing. Particles, auxiliaries and grammatical set phrases never
 * require annotation (see EXEMPT).
 *
 * Usage: node check-furigana.mjs <script.drawcast.json>
 * Exit 0 = pass, 1 = violations found (each printed as one line).
 *
 * Environment: YOMU_DATA_DIR = the learner's Yomu data directory (the one
 * containing archive/v1), or the archive/v1 directory itself.
 * Default: ~/workspace/yomu-data.
 */
import { readFileSync, readdirSync, existsSync } from "node:fs";
import path from "node:path";
import os from "node:os";

const YOMU_DATA_DIR =
  process.env.YOMU_DATA_DIR ?? path.join(os.homedir(), "workspace", "yomu-data");
// Accept either the data directory or its archive/v1 subdirectory (the
// semantic-search tool takes the latter), so one YOMU_DATA_DIR works for both.
const ARCHIVE_DIR = YOMU_DATA_DIR.endsWith(path.join("archive", "v1"))
  ? path.join(YOMU_DATA_DIR, "learning")
  : path.join(YOMU_DATA_DIR, "archive", "v1", "learning");

/** Particles, auxiliaries and grammatical set phrases: never need annotation. */
const EXEMPT = new Set([
  "は", "が", "を", "に", "へ", "と", "で", "の", "も", "から", "まで", "より",
  "や", "か", "ね", "よ", "さ", "え", "だけ", "しか", "ばかり", "など", "なんて",
  "って", "たら", "れば", "ば", "ても", "でも", "ながら", "たり", "だり", "し",
  "て", "ます", "です", "だ", "である",
  "とする", "として", "ている", "てある", "てみる", "ておく", "ていく", "てくる",
  "られる", "れる", "せる", "させる", "たい",
  // Particle combinations that the archive stores as lemmas.
  "には", "ので", "のに",
]);

/** Single-kana lemmas are particles/endings, never taught words. */
function isSingleKana(lemma) {
  return lemma.length === 1 && isKana(lemma);
}

const KANA = /[\u3040-\u30ff]/;
const KANJI = /[\u4e00-\u9fff々]/;
const JP_RUN = /[\u3040-\u30ff\u4e00-\u9fff々]+/g;
const PAREN_READING = /（[^）]*）/g;

function isKana(s) {
  return [...s].every((c) => KANA.test(c));
}
function hasKanji(s) {
  return [...s].some((c) => KANJI.test(c));
}
/** U-verb / ru-verb endings: lemma minus its last kana is the stem. */
function verbStem(lemma) {
  if (lemma.length < 2) return null;
  const last = lemma[lemma.length - 1];
  if (!"うくすつぬぶむるぐずぢづ".includes(last)) return null;
  const stem = lemma.slice(0, -1);
  return hasKanji(stem) ? stem : null; // kana-only stems (し, い, な) match spuriously
}
function stemReading(reading, lemma) {
  // Reading's last kana corresponds to the lemma's last kana for regular verbs.
  if (!reading || !isKana(reading[reading.length - 1])) return null;
  return reading.slice(0, -1);
}

/* ------------------------------------------------------------------ */
/* Archive                                                             */
/* ------------------------------------------------------------------ */

/** lemma -> { readings: Set<string>, statuses: Set<string> } */
function loadArchive() {
  const map = new Map();
  if (!existsSync(ARCHIVE_DIR)) {
    throw new Error(`archive not found: ${ARCHIVE_DIR} (set YOMU_DATA_DIR)`);
  }
  for (const f of readdirSync(ARCHIVE_DIR).filter((x) => x.endsWith(".jsonl"))) {
    for (const line of readFileSync(path.join(ARCHIVE_DIR, f), "utf8").split("\n")) {
      if (!line.trim()) continue;
      let rec;
      try {
        rec = JSON.parse(line);
      } catch {
        continue;
      }
      const d = rec.data;
      if (!d || typeof d !== "object") continue;
      const lemma = d.lemma || d.word;
      if (!lemma || typeof lemma !== "string") continue;
      let e = map.get(lemma);
      if (!e) {
        e = { readings: new Set(), statuses: new Set() };
        map.set(lemma, e);
      }
      if (d.reading) e.readings.add(d.reading);
      if (d.status) e.statuses.add(d.status);
    }
  }
  return map;
}

/* ------------------------------------------------------------------ */
/* Vocabulary: lemmas + verb stems, longest-match first                */
/* ------------------------------------------------------------------ */

function buildVocabulary(archive) {
  // form -> { lemma, reading, kind: 'lemma' | 'stem' }
  const vocab = new Map();
  const add = (form, lemma, reading, kind) => {
    if (!form || vocab.has(form)) return;
    vocab.set(form, { lemma, reading, kind });
  };

  // Two passes: lemmas first, stems second, so a surface form shared by a
  // lemma and a verb stem (助け = noun 助け / stem of 助ける) resolves to the
  // lemma. A stem entry is only added when no lemma owns the form.
  for (const [lemma, e] of archive) {
    const readings = [...e.readings].filter(Boolean);
    if (readings.length > 0) {
      for (const r of readings) add(lemma, lemma, r, "lemma");
    } else {
      // No reading: decompose into component lemmas that do have readings
      // (e.g. 中には -> 中 なか + には). If that fails, the word is flagged
      // later as needing a Jisho lookup — never guessed.
      const parts = decompose(lemma, archive);
      if (parts) {
        for (const p of parts) {
          const pe = archive.get(p);
          if (pe) for (const r of [...pe.readings].filter(Boolean)) add(p, p, r, "lemma");
        }
      } else {
        // Keep the unreadable lemma so its presence is reported, not skipped.
        add(lemma, lemma, "", "lemma");
      }
    }
  }
  for (const [lemma, e] of archive) {
    const readings = [...e.readings].filter(Boolean);
    if (readings.length === 0) continue;
    const stem = verbStem(lemma);
    if (!stem) continue;
    for (const r of readings) {
      const sr = stemReading(r, lemma);
      if (sr) add(stem, lemma, sr, "stem");
    }
  }
  // Longest form first so 人たち wins over 人, 中には over 中.
  return [...vocab.entries()].sort((a, b) => b[0].length - a[0].length);
}

/** Split a reading-less phrase into archive lemmas; null if it cannot be fully covered. */
function decompose(phrase, archive) {
  const parts = [];
  let i = 0;
  while (i < phrase.length) {
    let matched = null;
    for (let len = phrase.length - i; len >= 1; len--) {
      const cand = phrase.slice(i, i + len);
      const e = archive.get(cand);
      if (e && [...e.readings].some(Boolean)) {
        matched = cand;
        break;
      }
    }
    if (!matched) return null;
    parts.push(matched);
    i += matched.length;
  }
  return parts;
}

/* ------------------------------------------------------------------ */
/* Tokenize a Japanese run into archive words                          */
/* ------------------------------------------------------------------ */

function tokenizeRun(run, vocab) {
  const tokens = [];
  const uncovered = [];
  let i = 0;
  let open = -1; // start of an uncovered kanji stretch
  const flush = (end) => {
    if (open >= 0 && end > open) uncovered.push(run.slice(open, end));
    open = -1;
  };
  while (i < run.length) {
    let hit = null;
    for (const [form, info] of vocab) {
      if (run.startsWith(form, i)) {
        hit = { form, ...info, at: i };
        break;
      }
    }
    if (hit) {
      flush(i);
      tokens.push(hit);
      i += hit.form.length;
    } else {
      if (KANJI.test(run[i]) && open < 0) open = i;
      if (!KANJI.test(run[i])) flush(i);
      i++;
    }
  }
  flush(run.length);
  return { tokens, uncovered };
}

/** All { tokens, uncovered } found in a text's Japanese runs. */
function scanText(text, vocab) {
  const tokens = [];
  const uncovered = [];
  for (const m of text.matchAll(JP_RUN)) {
    const r = tokenizeRun(m[0], vocab);
    tokens.push(...r.tokens);
    uncovered.push(...r.uncovered);
  }
  return { tokens, uncovered };
}

/* ------------------------------------------------------------------ */
/* Annotation check: does a board line carry lemma（reading）?         */
/* ------------------------------------------------------------------ */

function hasAnnotation(lines, lemma, readings, archive) {
  const joined = lines.join("\n");
  for (const reading of readings) {
    if (joined.includes(`${lemma}（${reading}）`)) return true;
    // Verb stem form: 直（なお） for 直す/なおす, 待（ま） for 待つ/まつ.
    const stem = verbStem(lemma);
    if (stem) {
      const sr = stemReading(reading, lemma);
      if (sr && joined.includes(`${stem}（${sr}）`)) return true;
    }
    // Prefix split: 自分（じぶん）たち for 自分たち/じぶんたち — the
    // annotation sits on a leading component lemma, the rest is kana.
    for (let k = 1; k < lemma.length; k++) {
      const prefix = lemma.slice(0, k);
      const suffix = lemma.slice(k);
      const pe = archive.get(prefix);
      if (!pe || !hasKanji(prefix)) continue;
      for (const pr of [...pe.readings].filter(Boolean)) {
        const suffixReading = isKana(suffix)
          ? suffix
          : [...(archive.get(suffix)?.readings ?? [])][0];
        if (suffixReading && pr + suffixReading === reading && joined.includes(`${prefix}（${pr}）`)) {
          return true;
        }
      }
    }
  }
  return false;
}

/** Does a ja string contain the word (lemma verbatim, or its kanji stem)? */
function jaContains(ja, lemma) {
  if (ja.includes(lemma)) return true;
  const stem = verbStem(lemma);
  return stem ? ja.includes(stem) : false;
}

/* ------------------------------------------------------------------ */
/* Main                                                                */
/* ------------------------------------------------------------------ */

const scriptPath = process.argv[2];
if (!scriptPath) {
  console.error("usage: node check-furigana.mjs <script.drawcast.json>");
  process.exit(2);
}
const script = JSON.parse(readFileSync(scriptPath, "utf8"));
const archive = loadArchive();
const vocab = buildVocabulary(archive);

const stripParens = (s) => s.replace(PAREN_READING, "");
const boardLines = (step) =>
  (step.do ?? [])
    .filter((a) => (a.add ?? a.update) && typeof (a.add ?? a.update).text === "string")
    .map((a) => (a.add ?? a.update).text);
const jaTexts = (step) =>
  step.ja === undefined ? [] : Array.isArray(step.ja) ? step.ja : [step.ja];

const allJa = script.steps.flatMap(jaTexts);
const fullSentence = allJa.reduce((a, b) => (b.length > a.length ? b : a), "");
const isDisplayLine = (line) =>
  fullSentence !== "" && (line.includes(fullSentence) || stripParens(line).includes(fullSentence));

const violations = [];
const taught = new Map(); // lemma -> true when annotated + spoken in a chunk step
const flagged = new Set(); // lemmas already reported by a per-step check
const globalWords = new Map(); // non-mastered lemmas in the full sentence

// Words in the full-sentence display lines / full-sentence ja (global check).
if (fullSentence) {
  for (const t of scanText(fullSentence, vocab).tokens) {
    if (EXEMPT.has(t.lemma) || isSingleKana(t.lemma)) continue;
    const e = archive.get(t.lemma);
    if (e?.statuses.has("known")) continue;
    if (!globalWords.has(t.lemma)) {
      globalWords.set(t.lemma, { readings: e ? [...e.readings] : [], status: e ? [...e.statuses].join("/") : "absent" });
    }
  }
}

for (const [si, step] of script.steps.entries()) {
  const lines = boardLines(step);
  const chunkLines = lines.filter((l) => !isDisplayLine(l));
  const ja = jaTexts(step).join("");
  const stepNo = si + 1;

  // A step with no Japanese chunk content whose ja is empty or the whole
  // sentence is a display step (first/last): its words are taught in the
  // chunk steps, not here. The global check below covers them.
  const hasJapaneseChunk = scanText(stripParens(chunkLines.join("\n")), vocab).tokens.length > 0;
  if (!hasJapaneseChunk && (ja === "" || ja === fullSentence)) continue;

  const { tokens } = scanText(stripParens(chunkLines.join("\n")) + "\n" + ja, vocab);
  const seen = new Map(); // lemma -> token (first occurrence in this step)
  for (const t of tokens) {
    if (!seen.has(t.lemma)) seen.set(t.lemma, t);
  }
  // Words in ja but not on any chunk board line of this step.
  const boardTokens = new Set(scanText(stripParens(chunkLines.join("\n")), vocab).tokens.map((t) => t.lemma));

  for (const [lemma, t] of seen) {
    if (EXEMPT.has(lemma) || isSingleKana(lemma)) continue;
    const e = archive.get(lemma);
    if (e?.statuses.has("known")) continue; // mastered: stays plain
    if (!t.reading) {
      flagged.add(lemma);
      violations.push(
        `step ${stepNo}: ${lemma} — no reading in the archive; look it up (Jisho) and add it, do not guess`,
      );
      continue;
    }
    const readings = [...e.readings].filter(Boolean);
    const annotated = hasAnnotation(chunkLines, lemma, readings, archive);
    const spoken = ja !== "" && jaContains(ja, lemma);
    const listed = boardTokens.has(lemma);
    if (!listed) {
      flagged.add(lemma);
      violations.push(
        `step ${stepNo}: ${lemma} (${readings.join("/")}， ${[...e.statuses].join("/")}) — in the Japanese audio but not listed separately on the board`,
      );
    }
    if (listed && !annotated) {
      flagged.add(lemma);
      violations.push(
        `step ${stepNo}: ${lemma} (${readings.join("/")}， ${[...e.statuses].join("/")}) — on the board without its reading in parentheses, e.g. ${lemma}（${readings[0]}）`,
      );
    }
    if (!spoken) {
      flagged.add(lemma);
      violations.push(
        `step ${stepNo}: ${lemma} (${readings.join("/")}， ${[...e.statuses].join("/")}) — not in this step's ja, so it is never read aloud in Japanese`,
      );
    }
    if (annotated && spoken) taught.set(lemma, true);
  }
}

// Global: every non-mastered word in the full sentence must be taught
// (annotated + spoken) on a chunk line somewhere in the script. Words already
// reported by a per-step check are not repeated here.
for (const [lemma, info] of globalWords) {
  if (!taught.has(lemma) && !flagged.has(lemma)) {
    violations.push(
      `full sentence: ${lemma} (${info.readings.join("/") || "no reading"}， ${info.status}) — never taught with a reading on a chunk line`,
    );
  }
}

// Uncovered kanji anywhere in the script's Japanese text: no archive word
// covers them, so no reading is known — flag, never guess.
{
  const allText = script.steps
    .flatMap((s) => [...boardLines(s), ...jaTexts(s)])
    .join("\n");
  const { uncovered } = scanText(stripParens(allText), vocab);
  for (const u of [...new Set(uncovered)]) {
    violations.push(`uncovered kanji: ${u} — no archive word covers this; look up the reading (Jisho) and add it to the archive`);
  }
}

if (violations.length === 0) {
  console.log(`check-furigana: PASS — ${scriptPath}`);
  process.exit(0);
}
console.log(`check-furigana: FAIL — ${violations.length} violation(s) in ${scriptPath}`);
for (const v of violations) console.log(`  ✗ ${v}`);
process.exit(1);
