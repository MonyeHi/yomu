// Kokoro client for yomu-audio: synthesize English and return per-word timings.
// sherpa-onnx exposes no word timestamps (OfflineTts has only generate /
// generateAsync), so word timings come from per-word isolated synthesis:
// each word is spoken alone to measure its duration, then the durations are
// scaled proportionally to fit the whole-sentence audio. The sentence audio
// itself is always synthesized whole, so prosody stays natural.
// Voice: sid 0 = af_heart (Monye's pick, 2026-11-30). sid 1 = second voice in
// the kokoro-en-v0_19 package (dialogue second voice; verify by ear).
// Kokoro silently skips words it cannot phonemize — check the run log for
// `Skip` lines after every synthesis (zero = pass).
import { createRequire } from "node:module";
import { homedir } from "node:os";
import path from "node:path";
import { applyPron, checkWordsInLexicon } from "./pronounce.mjs";
import { getWordDuration, setWordDuration, wordDurationKey, stats as cacheStats } from "./word-cache.mjs";

export { cacheStats };

const DRAWCAST_V2 = path.join(homedir(), "workspace/tools/drawcast-v2");
const MODELS = path.join(DRAWCAST_V2, "models");
const KOKORO = path.join(MODELS, "kokoro-en-v0_19");

let tts = null;
let wavIo = null;

export async function loadKokoro() {
  if (tts) return tts;
  const require = createRequire(path.join(DRAWCAST_V2, "kokoro-narrate.mjs"));
  const sherpa = require("sherpa-onnx-node");
  wavIo = await import(path.join(DRAWCAST_V2, "wav-io.mjs"));
  const t0 = Date.now();
  tts = new sherpa.OfflineTts({
    model: {
      kokoro: {
        model: path.join(KOKORO, "model.onnx"),
        voices: path.join(KOKORO, "voices.bin"),
        tokens: path.join(KOKORO, "tokens.txt"),
        lexicon: path.join(MODELS, "lexicon-en-us.txt"),
        lang: "en-us",
      },
      numThreads: 4,
      provider: "cpu",
    },
  });
  console.log(`kokoro loaded in ${((Date.now() - t0) / 1000).toFixed(1)}s, sampleRate=${tts.sampleRate}, speakers=${tts.numSpeakers}`);
  return tts;
}

// Preprocess exactly like kokoro-narrate.mjs (same OOV rules).
export function preprocess(text) {
  return text.replace(/[—–]/g, ", ").replace(/\s+/g, " ").trim();
}

/**
 * Synthesize one text; returns trimmed audio { samples, sampleRate, seconds }.
 * pron (optional): { word: IPA } per-word annotations — applied to the TTS
 * input ONLY (respelling, see lib/pronounce.mjs); the caller keeps the plain
 * text for subtitles. The returned audio is the ANNOTATED form.
 */
export async function synthesize(text, sid = 0, speed = 1, pron = null) {
  await loadKokoro();
  const clean = preprocess(applyPron(text, pron));
  const out = tts.generate({ text: clean, sid, speed });
  if (!out.samples?.length) throw new Error(`Kokoro produced no audio for: "${text}"`);
  const audio = wavIo.trimSilence({ samples: Float32Array.from(out.samples), sampleRate: out.sampleRate });
  return { samples: audio.samples, sampleRate: audio.sampleRate, seconds: audio.samples.length / audio.sampleRate };
}

/** Split a sentence into words (keeps the spoken word; strips punctuation for timing). */
export function splitWords(text) {
  return preprocess(text).split(/\s+/).filter(Boolean).map((w) => ({
    text: w,
    bare: w.replace(/^[^A-Za-z0-9']+|[^A-Za-z0-9']+$/g, "") || w,
  }));
}

/**
 * Whole-sentence synthesis + per-word timings (proportional scaling).
 * Returns { audio, words: [{ display, text, tts, start, end }], seconds }.
 * Times are seconds relative to the trimmed sentence audio start.
 * TIMESTAMP RULE (2026-12-01): timings are measured from the ANNOTATED
 * audio (the actually spoken form — e.g. /lɪv/ is shorter than /laɪv/, so
 * timing from the unannotated word would be wrong). Each window maps back
 * to its DISPLAY word by position, never by matching the annotation text:
 * `display` is the plain word (subtitles/ASS use this), `tts` is the form
 * actually spoken (respelled token or the plain word). Per-word isolated
 * synthesis uses the annotated form; the whole sentence uses the annotated
 * text. Before the isolated loop, every word is validated against the
 * lexicon — an OOV-only isolated synthesis segfaults the native process.
 * Word durations are cached (lib/word-cache.mjs, durations only, keyed by
 * sid|speed|tts form) — a hit skips the isolated synthesis entirely.
 * When opts.needWordTimings is false (plain style — no karaoke), no per-word
 * synthesis runs at all: a single sentence-level window is returned.
 */
export async function synthesizeWithWordTimings(text, sid = 0, speed = 1, pron = null, opts = {}) {
  const audio = await synthesize(text, sid, speed, pron);
  const words = splitWords(text);
  if (words.length === 1 || opts.needWordTimings === false) {
    if (words.length === 1) {
      const one = words[0];
      return { audio, words: [{ display: one.text, text: one.text, tts: ttsForm(one, pron), start: 0, end: audio.seconds }], seconds: audio.seconds };
    }
    // Plain style: one sentence-level window; tts is the annotated sentence.
    const ttsText = preprocess(applyPron(text, pron));
    return { audio, words: [{ display: text, text, tts: ttsText, start: 0, end: audio.seconds }], seconds: audio.seconds };
  }
  // OOV guard first: an isolated OOV-only synthesis crashes (segfault), so
  // fail loudly with the word named instead of crashing mid-build.
  checkWordsInLexicon(text);
  const durations = [];
  for (const w of words) {
    const form = ttsForm(w, pron);
    const key = wordDurationKey(sid, speed, form);
    const cached = getWordDuration(key);
    if (cached !== null) { durations.push(cached); continue; }
    const one = form === w.bare ? await synthesize(w.bare, sid, speed) : await synthesize(form, sid, speed);
    durations.push(one.seconds);
    setWordDuration(key, one.seconds);
  }
  const total = durations.reduce((a, b) => a + b, 0);
  const scale = total > 0 ? audio.seconds / total : 0;
  let t = 0;
  const timed = words.map((w, i) => {
    const d = durations[i] * scale;
    const out = { display: w.text, text: w.text, tts: ttsForm(w, pron), start: t, end: t + d };
    t += d;
    return out;
  });
  // Fix float drift on the last word.
  timed[timed.length - 1].end = audio.seconds;
  return { audio, words: timed, seconds: audio.seconds };
}

/** The TTS form of one word: the respelled token if annotated, else the bare word. */
function ttsForm(word, pron) {
  if (!pron || !Object.keys(pron).length) return word.bare;
  return applyPron(word.bare, pron);
}

/** RMS energy of a Float32Array slice (for timing verification). */
export function rms(samples, startSec, endSec, sampleRate) {
  const a = Math.max(0, Math.floor(startSec * sampleRate));
  const b = Math.min(samples.length, Math.floor(endSec * sampleRate));
  if (b <= a) return 0;
  let s = 0;
  for (let i = a; i < b; i++) s += samples[i] * samples[i];
  return Math.sqrt(s / (b - a));
}

export function writeWav(file, audio) {
  return wavIo.writeWav(file, audio);
}
