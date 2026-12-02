// yomu-audio build: lesson script -> spoken audio (local TTS) + timed subtitles
// (+ optional subtitle video), then auto-index into embed-search (in-scope types).
// Two phases (Monye, 2026-12-01):
//   1. Script phase: generate the script, write <basename>.script.txt, STOP.
//      The txt goes to Monye for review (edit or confirm). No dictionary
//      lookups happen before this step — the wait stays short.
//   2. Synthesis phase: after he confirms, parse the (possibly edited) txt,
//      run the homograph auto-scan (dictionary APIs, TTS-only annotations),
//      then synthesize -> subtitles -> video as before. The applied +
//      flagged annotations are printed for the delivery message.
// Usage:
//   node build.mjs <lesson.json> [--script-only | --skip-review]
//     [--skip-scan] [--out-dir DIR] [--max-minutes N] [--target-minutes N]
//     [--video|--no-video] [--style karaoke|plain] [--quality 720p|1080p]
//     [--estimate-only] [--skip-index]
//   node build.mjs <basename>.script.txt [same options]  (synthesis phase)
// Exit codes: 0 ok, 2 usage/synthesis error, 3 estimate exceeds the length
// cap (stop and ask), 4 script written, awaiting review (not an error).
//
// Lesson JSON: { title, type, translation_lang?, material?, segments? }
//   type: article-reading | listening-practice | dialogue | shadowing |
//         vocab-review | grammar-lesson | dictation | review-roundup
//   segments (when given directly): [{ lang, text, words?, translation?, speaker?, speed?, pron?, kanaIdx? }]
//   otherwise built from type + material by the builders below.
//   A segment's `words` (Japanese only) is [{ text, reading }] with reading as
//   PRONOUNCED hiragana (は -> わ, を -> お, へ -> え); VOICEVOX mora timings
//   are mapped onto them. Without `words` a Japanese segment falls back to
//   sentence-level timing.
//   `pron` (English segments / translations) is { word: IPA } — per-word
//   pronunciation annotation, TTS input only (see lib/pronounce.mjs).
//   `kanaIdx` (Japanese segments) is [indices into words[]] — those words
//   are forced to kana in the TTS input (homograph fix, see lib/homographs.mjs).
//
// File naming: {summary}-{type}[-{notable}]-{YYYYMMDD} shared by all files of
// one lesson (.mp3/.srt/.vtt/.mp4/.lesson.json/.manifest.json/.script.txt).
//   summary = lesson.title (4-8 chars, accurate — never invent a wrong one)
//   type    = Chinese label of the audio type
//   notable = only non-default settings that change the output (e.g. 英译 for
//             translation_lang en, 0.75速 for a changed speed); omitted when
//             everything is default, so names stay short.
//   collision (same material+type+date): append -2, -3.
import { spawn, execFile } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync, readdirSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { estimateSeconds, checkLength } from "./lib/estimate.mjs";
import { buildSrt, buildVtt, buildAss } from "./lib/subtitles.mjs";
import { renderVideo } from "./lib/video.mjs";
import { serializeLesson, parseScriptTxt } from "./lib/script-txt.mjs";
import { scanLesson, formatAnnotationReport, forceKanaText } from "./lib/homographs.mjs";
import { saveWordDurationCache, stats as wordCacheStats } from "./lib/word-cache.mjs";
import * as vv from "./lib/voicevox.mjs";
import * as kokoro from "./lib/kokoro.mjs";
import { synthesizeZh } from "./lib/zipvoice.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const HOME = homedir();
const TOOL_DIR = HERE;
const OUT_DEFAULT = path.join(HOME, "workspace/your_files");
const LESSONS_DIR = path.join(TOOL_DIR, "lessons");
const EMBED_SEARCH = path.join(HOME, "workspace/tools/embed-search");
const FFMPEG = process.env.FFMPEG || "ffmpeg";

const TYPE_LABEL = {
  "article-reading": "文章朗读", "listening-practice": "听力练习", "dialogue": "对话",
  "shadowing": "跟读练习", "vocab-review": "词汇复习", "grammar-lesson": "语法讲解",
  "dictation": "听写练习", "review-roundup": "复习串讲",
};
// Types whose lessons are indexed into embed-search (lesson-level items).
// Skipped: article-reading (articles + sentences already indexed), shadowing
// and dictation (their content is the archive sentences themselves).
const INDEXED_TYPES = new Set(["grammar-lesson", "dialogue", "review-roundup", "vocab-review", "listening-practice"]);

const args = process.argv.slice(2);
const opt = (name, def) => { const i = args.indexOf(name); return i !== -1 && args[i + 1] ? args[i + 1] : def; };
const has = (name) => args.includes(name);

function run(cmd, cmdArgs) {
  return new Promise((resolve, reject) => {
    const p = spawn(cmd, cmdArgs, { stdio: ["ignore", "pipe", "pipe"] });
    let out = "", err = "";
    p.stdout.on("data", (d) => { out += d; });
    p.stderr.on("data", (d) => { err += d; });
    p.on("error", reject);
    p.on("close", (code) => (code === 0 ? resolve({ out, err }) : reject(new Error(`${cmd} exited ${code}: ${err.slice(-2000)}`))));
  });
}

function ffprobeSeconds(file) {
  return new Promise((resolve, reject) => {
    execFile("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "default=noprint_wrappers=1:nokey=1", file],
      (e, stdout) => (e ? reject(e) : resolve(parseFloat(stdout.trim()))));
  });
}

function loadConfig() {
  const cfg = JSON.parse(readFileSync(path.join(TOOL_DIR, "config.json"), "utf8"));
  return cfg;
}

// ---------- lesson -> play items ----------
// Play items: { kind: "speech", lang, text, words?, translation?, speaker?, speed? }
//             { kind: "pause", seconds }
//             { kind: "gap" }  (inter-segment gap from config)
// Only speech items become subtitle segments.
function seg(lang, text, extra = {}) { return { kind: "speech", lang, text, ...extra }; }

function buildPlayItems(lesson, cfg) {
  const tr = lesson.translation_lang ?? cfg.translation.lang;
  const readTr = lesson.read_translation ?? cfg.translation.read_aloud;
  const genTr = lesson.generate_translation ?? cfg.translation.generate;
  const t = lesson.type;
  const m = lesson.material || {};
  const items = [];
  const push = (x) => items.push(x);
  const gap = () => items.push({ kind: "gap" });

  if (lesson.segments) {
    // Direct segments (used by the test lesson and by hand-written lessons).
    for (const s of lesson.segments) {
      push(seg(s.lang, s.text, { words: s.words, translation: s.translation, speaker: s.speaker, speed: s.speed, pron: s.pron, kanaIdx: s.kanaIdx }));
      gap();
    }
    return items;
  }

  const trText = (s) => (genTr ? s.translation : undefined);
  const trSpeech = (s) => (genTr && readTr && s.translation ? seg(tr === "en" ? "en" : "zh", s.translation, { translation: s.text, pron: s.pron }) : null);

  if (t === "article-reading") {
    for (const s of m.sentences || []) {
      push(seg("ja", s.ja, { words: s.words, translation: trText(s), kanaIdx: s.kanaIdx }));
      gap();
      const trSeg = trSpeech(s);
      if (trSeg) { push(trSeg); gap(); }
    }
  } else if (t === "listening-practice") {
    // Phase 1: questions with no translation read (else the answer is given
    // away). Phase 2: review — replay + translation + explanation.
    const pauseSec = m.answer_pause_sec ?? 10;
    for (const q of m.questions || []) {
      push(seg("ja", q.audio.ja, { words: q.audio.words, kanaIdx: q.kanaIdx }));
      push({ kind: "pause", seconds: pauseSec });
      gap();
    }
    for (const q of m.questions || []) {
      push(seg("ja", q.audio.ja, { words: q.audio.words, translation: trText(q), kanaIdx: q.kanaIdx }));
      gap();
      const trSeg = trSpeech(q);
      if (trSeg) { push(trSeg); gap(); }
      if (q.explanation) { push(seg(tr, q.explanation)); gap(); }
    }
  } else if (t === "dialogue") {
    for (const turn of m.turns || []) {
      const sp = turn.speaker === "B" ? (turn.lang === "ja" ? "ja2" : "en2") : turn.lang;
      push(seg(turn.lang, turn.text, { words: turn.words, translation: trText(turn), speaker: sp, pron: turn.pron, kanaIdx: turn.kanaIdx }));
      gap();
    }
  } else if (t === "shadowing") {
    const sh = cfg.shadowing;
    const chunks = chunkText(m, sh);
    for (const c of chunks) {
      // Estimate the chunk's normal-speed duration for the repeat pause
      // (pause_multiplier x normal duration); replaced by real timing later.
      c.normalSec = estimateSeconds([{ kind: "speech", lang: "ja", text: c.text }], cfg).seconds;
    }
    const prompt = sh.prompt;
    for (const c of chunks) {
      push(seg("ja", c.text, { words: c.words, speed: 1 }));
      gap();
      push(seg("ja", c.text, { words: c.words, speed: sh.slow_speed }));
      gap();
      if (genTr && readTr && c.translation) { push(seg(tr, c.translation)); gap(); }
      push(seg("en", prompt));
      push({ kind: "pause", seconds: Math.round(c.normalSec * sh.pause_multiplier * 10) / 10 });
      gap();
    }
    if (sh.final_readthrough && m.text) {
      push(seg("ja", m.text, { words: m.words, kanaIdx: m.kanaIdx }));
      gap();
    }
  } else if (t === "vocab-review") {
    for (const w of m.words || []) {
      push(seg("ja", w.word, { words: [{ text: w.word, reading: w.reading }], translation: w.meaning, kanaIdx: w.kanaIdx }));
      gap();
      if (genTr && readTr) { push(seg(tr, w.meaning, { pron: w.pron })); gap(); }
      if (w.example) {
        push(seg("ja", w.example.ja, { words: w.example.words, translation: w.example.translation, kanaIdx: w.example.kanaIdx }));
        gap();
        const trSeg = trSpeech(w.example);
        if (trSeg) { push(trSeg); gap(); }
      }
    }
  } else if (t === "grammar-lesson") {
    if (m.explanation) { push(seg(tr, m.explanation)); gap(); }
    for (const ex of m.examples || []) {
      push(seg("ja", ex.ja, { words: ex.words, translation: trText(ex), kanaIdx: ex.kanaIdx }));
      gap();
      const trSeg = trSpeech(ex);
      if (trSeg) { push(trSeg); gap(); }
    }
  } else if (t === "dictation") {
    const pauseSec = m.pause_sec ?? 8;
    for (const s of m.sentences || []) {
      push(seg("ja", s.ja, { words: s.words, kanaIdx: s.kanaIdx }));
      push({ kind: "pause", seconds: pauseSec });
      push(seg("ja", s.ja, { words: s.words, kanaIdx: s.kanaIdx }));
      gap();
      const trSeg = trSpeech(s);
      if (trSeg) { push(trSeg); gap(); }
    }
  } else if (t === "review-roundup") {
    for (const it of m.items || []) {
      push(seg("ja", it.ja, { words: it.words, translation: it.correction, kanaIdx: it.kanaIdx }));
      gap();
      if (genTr && readTr && it.correction) { push(seg(tr, it.correction, { pron: it.pron })); gap(); }
    }
  } else {
    throw new Error(`unknown type: ${t} (use segments directly or one of the 8 types)`);
  }
  // Drop the trailing gap.
  while (items.length && items[items.length - 1].kind === "gap") items.pop();
  return items;
}

// Split shadowing material into chunks. m: { text, words, translation? }.
// chunk_mode "phrase": break at 、。 boundaries, then group words; "words":
// groups of chunk_words; "sentence": one chunk per sentence.
function chunkText(m, sh) {
  const words = m.words || [];
  if (sh.chunk_mode === "sentence" || !words.length) {
    const parts = (m.text || "").split(/(?<=。)/).map((s) => s.trim()).filter(Boolean);
    return parts.map((p) => ({ text: p, words: words.filter((w) => p.includes(w.text)), normalSec: 0 }));
  }
  const chunks = [];
  let cur = [];
  const flush = () => { if (cur.length) chunks.push(cur); cur = []; };
  for (const w of words) {
    cur.push(w);
    const boundary = /[、。]$/.test(w.text) || (sh.chunk_mode === "phrase" && cur.length >= sh.chunk_words);
    if (sh.chunk_mode === "words" ? cur.length >= sh.chunk_words : boundary) flush();
  }
  flush();
  return chunks.map((ws) => ({ text: ws.map((w) => w.text).join(""), words: ws, normalSec: 0 }));
}

// ---------- synthesis ----------
// Speech items are synthesized by a small worker pool (concurrency 2): a
// VOICEVOX (HTTP, separate process) job and a Kokoro (CPU-bound) job overlap
// instead of serializing. Results are assembled in timeline order. The VM is
// CPU-limited (1.5 shared cores), so no wider parallelism — 2 is the sweet
// spot, and Kokoro's blocking generate calls serialize among themselves
// anyway. needWordTimings=false (plain style) skips all per-word timing
// work: JA skips the mora mapper, EN skips per-word isolated synthesis.
async function synthesizeItems(items, cfg, workDir, needWordTimings = true) {
  const needJa = items.some((i) => i.kind === "speech" && i.lang === "ja");
  const needEn = items.some((i) => i.kind === "speech" && i.lang === "en");
  const needZh = items.some((i) => i.kind === "speech" && i.lang === "zh");
  if (needJa) await vv.ensureEngine();
  if (needEn) await kokoro.loadKokoro();

  const zhTexts = items.filter((i) => i.kind === "speech" && i.lang === "zh");
  let zhClips = new Map();
  if (needZh) {
    const out = await synthesizeZh(zhTexts.map((s, i) => ({ id: `zh${i}`, text: s.text })), workDir);
    out.forEach((c) => zhClips.set(c.id, c));
  }

  const results = new Array(items.length); // clips, in timeline order
  // ZH clips are pre-synthesized above; assign them by position up front
  // (a shared counter inside the pool would race between workers).
  const zhByPos = new Map();
  {
    let zi = 0;
    items.forEach((it, i) => { if (it.kind === "speech" && it.lang === "zh") zhByPos.set(i, zhClips.get(`zh${zi++}`)); });
  }
  const speechIdx = items.map((it, i) => (it.kind === "speech" ? i : -1)).filter((i) => i >= 0);

  async function synthOne(pos) {
    const item = items[pos];
    const speed = item.speed ?? cfg.speed[item.lang] ?? 1;
    if (item.lang === "ja") {
      const speaker = cfg.voices[item.speaker ?? "ja"] ?? 2;
      // TTS text: homograph words forced to kana (kanaIdx) — display text
      // stays kanji; the mora->word mapper uses item.words (readings), so
      // timings are unaffected by the forcing.
      const ttsText = item.kanaIdx?.length && item.words?.length
        ? forceKanaText(item.text, item.words, new Set(item.kanaIdx)) : item.text;
      if (ttsText !== item.text) console.log(`  kana-forced TTS text: "${ttsText.slice(0, 40)}"`);
      const { wav, query } = await vv.synthesizeWav(ttsText, speaker, speed);
      const file = path.join(workDir, `ja-${pos}.wav`);
      writeFileSync(file, wav);
      const seconds = vv.wavSeconds(wav);
      let words = null;
      if (needWordTimings && item.words?.length) {
        const mapped = vv.moraWordTimings(query, item.words, speed);
        if (mapped.ok) {
          words = mapped.words;
          if (Math.abs(mapped.duration - seconds) > 0.15) {
            console.log(`  warn: VOICEVOX timing drift for "${item.text.slice(0, 20)}": computed ${mapped.duration.toFixed(2)} vs wav ${seconds.toFixed(2)}`);
          }
        } else {
          console.log(`  warn: word timing failed for "${item.text.slice(0, 20)}" (${mapped.reason}) — sentence-level fallback`);
        }
      }
      return { wav: file, seconds, item, words: words ?? [{ text: item.text, start: 0, end: seconds }] };
    } else if (item.lang === "en") {
      const sid = cfg.voices[item.speaker ?? "en"] ?? 0;
      // pron annotations are applied to the TTS input only (respelling);
      // the returned words carry display (plain) + tts (spoken) forms, and
      // timings are measured from the annotated audio (see kokoro.mjs).
      const { audio, words, seconds } = await kokoro.synthesizeWithWordTimings(item.text, sid, speed, item.pron ?? null, { needWordTimings });
      const file = path.join(workDir, `en-${pos}.wav`);
      await kokoro.writeWav(file, audio);
      return { wav: file, seconds, item, words };
    } else if (item.lang === "zh") {
      const c = zhByPos.get(pos);
      return { wav: c.wav, seconds: c.seconds, item, words: [{ text: item.text, start: 0, end: c.seconds }] };
    }
    throw new Error(`unknown speech lang: ${item.lang}`);
  }

  // Bounded pool: 2 workers over the speech items, results in order.
  let next = 0;
  async function worker() {
    while (next < speechIdx.length) {
      const pos = speechIdx[next++];
      results[pos] = await synthOne(pos);
      console.log(`  ${items[pos].lang} ${results[pos].seconds?.toFixed(2) ?? "?"}s: ${items[pos].text.slice(0, 40)}`);
    }
  }
  await Promise.all([worker(), worker()]);
  const clips = items.map((it, i) => (it.kind === "speech" ? results[i] : it));
  return clips;
}

// Concatenate clips + silences into one mp3. parts: clips and {kind:"pause"|"gap"}.
async function concatAudio(clips, outMp3, workDir) {
  const inputs = [];
  const filters = [];
  const labels = [];
  let n = 0;
  const silFiles = new Map();
  async function silenceFile(sec) {
    const key = sec.toFixed(2);
    if (silFiles.has(key)) return silFiles.get(key);
    const f = path.join(workDir, `sil-${key}.wav`);
    await run(FFMPEG, ["-y", "-v", "error", "-f", "lavfi", "-i", "anullsrc=r=48000:cl=stereo", "-t", key, "-c:a", "pcm_s16le", f]);
    silFiles.set(key, f);
    return f;
  }
  for (const c of clips) {
    let file;
    if (c.kind === "pause") file = await silenceFile(c.seconds);
    else if (c.kind === "gap") file = await silenceFile(0.4);
    else file = c.wav;
    inputs.push("-i", file);
    filters.push(`[${n}:a]aformat=sample_rates=48000:channel_layouts=stereo[a${n}]`);
    labels.push(`[a${n}]`);
    n++;
  }
  const filter = `${filters.join(";")};${labels.join("")}concat=n=${n}:v=0:a=1[out]`;
  await run(FFMPEG, ["-y", "-v", "error", ...inputs, "-filter_complex", filter, "-map", "[out]", "-c:a", "libmp3lame", "-b:a", "192k", outMp3]);
  return outMp3;
}

function dateStr(d = new Date()) {
  return `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, "0")}${String(d.getDate()).padStart(2, "0")}`;
}

function notableConfig(lesson, cfg, runOpts) {
  const parts = [];
  const trLang = lesson.translation_lang ?? cfg.translation.lang;
  if (trLang !== cfg.translation.lang) {
    if (trLang === "en") parts.push("英译");
    else if (trLang === "zh") parts.push("中译");
    else parts.push(`${trLang}译`);
  }
  const jaSpeed = cfg.speed.ja;
  if (jaSpeed !== 1) parts.push(`${jaSpeed}速`);
  if (runOpts.style && runOpts.style !== (cfg.video.style || "karaoke")) parts.push(runOpts.style);
  return parts.join("");
}

function resolveBasename(lesson, cfg, runOpts, outDir) {
  const summary = lesson.title;
  const type = TYPE_LABEL[lesson.type] || lesson.type;
  const notable = notableConfig(lesson, cfg, runOpts);
  const date = dateStr();
  let base = notable ? `${summary}-${type}-${notable}-${date}` : `${summary}-${type}-${date}`;
  let candidate = base;
  let i = 2;
  while (existsSync(path.join(outDir, `${candidate}.mp3`)) || existsSync(path.join(outDir, `${candidate}.mp4`)) || existsSync(path.join(outDir, `${candidate}.script.txt`))) {
    candidate = `${base}-${i++}`;
  }
  return candidate;
}

async function main() {
  const inputFile = args.find((a) => !a.startsWith("--"));
  if (!inputFile) { console.error("usage: node build.mjs <lesson.json | <basename>.script.txt> [options]"); process.exit(2); }
  const cfg = loadConfig();
  const isScriptTxt = inputFile.endsWith(".txt");
  const runOpts = {
    outDir: opt("--out-dir", OUT_DEFAULT),
    maxMinutes: opt("--max-minutes", null) ? parseFloat(opt("--max-minutes")) : null,
    targetMinutes: opt("--target-minutes", null) ? parseFloat(opt("--target-minutes")) : null,
    video: has("--video") ? true : has("--no-video") ? false : null, // null = take from config / script header
    style: opt("--style", null),
    quality: opt("--quality", null),
    estimateOnly: has("--estimate-only"),
    skipIndex: has("--skip-index"),
    skipReview: has("--skip-review"),
    scriptOnly: has("--script-only"),
    skipScan: has("--skip-scan"),
  };
  mkdirSync(runOpts.outDir, { recursive: true });
  mkdirSync(LESSONS_DIR, { recursive: true });

  // ---- Load the lesson (JSON, or a reviewed script txt) ----
  let lesson;
  let headerSettings = null;
  let scriptFile = null;
  if (isScriptTxt) {
    const parsed = parseScriptTxt(readFileSync(inputFile, "utf8"));
    lesson = parsed.lesson;
    headerSettings = parsed.settings;
    scriptFile = path.resolve(inputFile);
  } else {
    lesson = JSON.parse(readFileSync(inputFile, "utf8"));
  }
  if (!TYPE_LABEL[lesson.type]) throw new Error(`unknown type: ${lesson.type}`);

  // Effective run settings: config <- script header <- CLI flags.
  const eff = {
    speed: { ...cfg.speed, ...(headerSettings?.speed ?? {}) },
    voices: { ...cfg.voices, ...(headerSettings?.voices ?? {}) },
    translation: { ...cfg.translation, ...(headerSettings?.translation ?? {}) },
    // Config first, script header overrides only the level: the old order
    // ({...header.subtitles}) dropped cfg.subtitles.style on the txt path,
    // so config.json style changes silently had no effect there.
    subtitles: { ...cfg.subtitles, ...(headerSettings?.subtitles ?? {}) },
    video: {
      enabled: runOpts.video ?? headerSettings?.video?.enabled ?? cfg.video.enabled,
      style: runOpts.style ?? headerSettings?.video?.style ?? cfg.video.style ?? "karaoke",
      quality: runOpts.quality ?? headerSettings?.video?.quality ?? cfg.video.quality ?? "720p",
    },
    maxMinutes: runOpts.maxMinutes ?? headerSettings?.lengthMax ?? cfg.length.max_minutes,
    targetMinutes: runOpts.targetMinutes ?? cfg.length.target_minutes,
  };
  // Apply the effective settings back onto cfg for the builders below.
  cfg.speed = eff.speed; cfg.voices = eff.voices; cfg.translation = eff.translation;
  cfg.subtitles = eff.subtitles;
  if (headerSettings?.translationLang) lesson.translation_lang = headerSettings.translationLang;

  // ---- Phase 1: script review (JSON input only, unless skipped) ----
  // The txt is generated from the assembled play items (so the estimate in
  // the header is real), then the build STOPS — Monye reviews the txt first.
  // No dictionary lookups happen before this step.
  // Basename: from a script txt, the txt's own filename carries it (stable
  // identifier — a title edit inside the txt does not rename the outputs);
  // from JSON, resolve it fresh (collision check includes .script.txt so a
  // second script-only run never overwrites the first txt).
  const basename = isScriptTxt
    ? path.basename(inputFile).replace(/\.script\.txt$/, "")
    : resolveBasename(lesson, cfg, { style: eff.video.style }, runOpts.outDir);
  const items0 = buildPlayItems(lesson, cfg);
  const est0 = estimateSeconds(items0, cfg);
  if (!isScriptTxt && (runOpts.scriptOnly || (cfg.script_review !== false && !runOpts.skipReview && !runOpts.estimateOnly))) {
    const txt = serializeLesson(lesson, cfg, { video: eff.video.enabled, style: eff.video.style, quality: eff.video.quality, maxMinutes: eff.maxMinutes }, basename, est0.seconds);
    const txtFile = path.join(runOpts.outDir, `${basename}.script.txt`);
    writeFileSync(txtFile, txt);
    console.log(`estimate: ${(est0.seconds / 60).toFixed(1)} min (${est0.seconds.toFixed(0)}s)`);
    console.log(`\nAWAITING REVIEW (exit 4 — not an error): script written to ${txtFile}`);
    console.log(`Send the txt to Monye; after he confirms (or sends back an edited txt), run:`);
    console.log(`  node build.mjs ${txtFile}${eff.video.enabled ? " --video" : ""}`);
    process.exit(4);
  }

  // ---- Phase 2: homograph auto-scan (post-confirmation only) ----
  // Attaches per-word IPA annotations (EN, TTS-only respelling) and kana
  // forcing (JA) to the lesson. Explicit PRON in the script is never
  // overridden. The report is printed for the delivery message.
  let scan = { applied: [], flagged: [], skipped: true };
  if (!runOpts.skipScan && cfg.homographs?.enabled !== false) {
    console.log("homograph auto-scan (dictionary APIs)…");
    scan = await scanLesson(lesson, cfg);
    console.log(formatAnnotationReport(scan));
  } else {
    console.log("homograph auto-scan skipped.");
  }

  // ---- Assemble, estimate, enforce the length cap ----
  const items = buildPlayItems(lesson, cfg);
  const est = estimateSeconds(items, cfg);
  console.log(`estimate: ${(est.seconds / 60).toFixed(1)} min (${est.seconds.toFixed(0)}s, incl. ${Math.round((cfg.estimation.margin - 1) * 100)}% margin)`);
  const check = checkLength(est, cfg, { max_minutes: eff.maxMinutes, target_minutes: eff.targetMinutes });
  if (!check.ok) { console.error(`STOP: ${check.message}`); process.exit(3); }
  if (check.message) console.log(`note: ${check.message}`);
  if (runOpts.estimateOnly) { console.log("estimate only — not synthesizing."); return; }

  const workDir = path.join(TOOL_DIR, "work", basename);
  mkdirSync(workDir, { recursive: true });
  console.log(`lesson: ${basename} (${lesson.type}, video ${eff.video.enabled ? "on" : "off"}, style ${eff.video.style})`);

  // 2. Synthesize + build the timeline.
  // Plain style needs no per-word timings (karaoke off) — the isolated
  // syntheses are skipped entirely (see synthesizeItems).
  const needWordTimings = eff.video.style !== "plain";
  if (!needWordTimings) console.log("plain style: sentence-level timings only (no per-word synthesis).");
  const clips = await synthesizeItems(items, cfg, workDir, needWordTimings);
  const cacheSaved = saveWordDurationCache();
  console.log(`word-duration cache: ${wordCacheStats.hit} hit, ${wordCacheStats.miss} miss, ${cacheSaved.entries} entries${cacheSaved.saved ? " (saved)" : ""}`);
  let t = 0;
  const segments = []; // subtitle segments with absolute word times
  for (const c of clips) {
    if (c.kind === "pause") { t += c.seconds; continue; }
    if (c.kind === "gap") { t += 0.4; continue; }
    const start = t;
    // Timed words carry display (plain, for subtitles) + tts (the form
    // actually spoken, e.g. the respelled token) — windows map to display
    // words by position; timings are measured from the annotated audio.
    const words = c.words.map((w) => ({ text: w.text, tts: w.tts ?? w.text, start: start + w.start, end: start + w.end }));
    segments.push({ lang: c.item.lang, text: c.item.text, words, translation: c.item.translation, start, end: start + c.seconds });
    t += c.seconds;
  }
  const totalSec = t;
  console.log(`total audio: ${totalSec.toFixed(1)}s (${(totalSec / 60).toFixed(2)} min)`);

  // 3. Audio + subtitles.
  const mp3 = path.join(runOpts.outDir, `${basename}.mp3`);
  await concatAudio(clips, mp3, workDir);
  const mp3Sec = await ffprobeSeconds(mp3);
  const srt = path.join(runOpts.outDir, `${basename}.srt`);
  const vtt = path.join(runOpts.outDir, `${basename}.vtt`);
  writeFileSync(srt, buildSrt(segments));
  writeFileSync(vtt, buildVtt(segments));
  console.log(`wrote ${mp3} (${mp3Sec.toFixed(1)}s)`);
  console.log(`wrote ${srt}, ${vtt}`);

  // 4. Optional video.
  let mp4 = null;
  if (eff.video.enabled) {
    const ass = path.join(workDir, `${basename}.ass`);
    const [w, h] = eff.video.quality === "1080p" ? [1920, 1080] : [1280, 720];
    writeFileSync(ass, buildAss(segments, eff.video.style, w, h, cfg.subtitles.style));
    mp4 = path.join(runOpts.outDir, `${basename}.mp4`);
    await renderVideo({ audio: mp3, ass, out: mp4, width: w, height: h, crf: cfg.video.crf ?? 23, duration: mp3Sec });
    const vSec = await ffprobeSeconds(mp4);
    console.log(`wrote ${mp4} (${vSec.toFixed(1)}s, ${eff.video.quality}, ${eff.video.style})`);
  }

  // 5. Save lesson script + manifest (the embed-search plugin reads these).
  const lessonRecord = {
    title: lesson.title, type: lesson.type, translation_lang: lesson.translation_lang ?? cfg.translation.lang,
    basename, createdAt: new Date().toISOString(), durationSec: Math.round(mp3Sec * 10) / 10,
    files: { mp3, srt, vtt, mp4 },
    config: { speed: cfg.speed, voices: cfg.voices, translation: cfg.translation, subtitles: cfg.subtitles, video: { enabled: eff.video.enabled, quality: eff.video.quality, style: eff.video.style } },
    material: lesson.material ?? null, segments: lesson.segments ?? null,
    // Homograph annotations (pronunciation AND meaning, for the record):
    // applied = [{lang, word, ipa, pos, gloss, respelling?, reading?, readings?, source?, sentence}],
    // flagged = [{lang, word, reason, candidates?, meanings?, ...}].
    // The heads-up about these goes out DURING generation (scan report
    // above), not in the delivery message (Monye, 2026-12-01).
    annotations: { applied: scan.applied, flagged: scan.flagged },
    scriptFile,
    timeline: segments,
  };
  writeFileSync(path.join(LESSONS_DIR, `${basename}.lesson.json`), JSON.stringify(lessonRecord, null, 2));
  writeFileSync(path.join(runOpts.outDir, `${basename}.manifest.json`), JSON.stringify(lessonRecord, null, 2));
  console.log(`saved lesson record: ${basename}.lesson.json`);

  // 6. Auto-index into embed-search (in-scope types only; the plugin skips the rest).
  if (!runOpts.skipIndex && INDEXED_TYPES.has(lesson.type)) {
    console.log("indexing lesson into embed-search (collection yomu-audio)…");
    try {
      const { out } = await run("node", [path.join(EMBED_SEARCH, "index.mjs"), "--collection", "yomu-audio"]);
      console.log(out.trim().split("\n").slice(-3).join("\n"));
    } catch (e) {
      console.log(`  warn: auto-index failed (lesson files are fine; re-run manually: cd ${EMBED_SEARCH} && node index.mjs --collection yomu-audio) — ${e.message.split("\n")[0]}`);
    }
  } else if (!runOpts.skipIndex) {
    console.log(`not indexed: type ${lesson.type} is out of the embed-search scope (article-reading / shadowing / dictation are already covered by the yomu index).`);
  }
  console.log(`\ndone: ${basename} (${mp3Sec.toFixed(1)}s)`);
}

main().catch((e) => { console.error(`error: ${e.message}`); process.exit(e.message.includes("exceeds the length cap") ? 3 : 2); });
