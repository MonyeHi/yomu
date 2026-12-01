// VOICEVOX client for yomu-audio: speak Japanese and return exact per-word timings.
// The engine's audio_query gives a predicted duration for every mora (consonant +
// vowel length). Words are matched against the mora stream by their pronunciation
// (kana), so each word's start/end is exact — no forced alignment needed.
// Engine: ~/workspace/tools/voicevox/engine/linux-cpu-x64/run, API :50021.
// Default speaker 2 = 四国めたん ノーマル (Monye's default); speaker 8 = 春日部つむぎ.
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";

const ENGINE_DIR = process.env.VOICEVOX_ENGINE_DIR
  || path.join(homedir(), "workspace/tools/voicevox/engine/linux-cpu-x64");
const ENGINE_URL = process.env.VOICEVOX_URL || "http://127.0.0.1:50021";

// Pronunciation of particles as VOICEVOX speaks them (reading in the script is
// the dictionary form; the spoken form differs for these three).
export const PARTICLE_READING = { "は": "わ", "へ": "え", "を": "お" };

// Kana whose vowel is え / お (for the two long-vowel spellings VOICEVOX
// realises phonetically: え+い is spoken エ, and う after an お-vowel is オ).
const E_VOWEL = new Set(["え", "け", "せ", "て", "ね", "へ", "め", "れ", "げ", "ぜ", "で", "べ", "ぺ"]);
const O_VOWEL = new Set(["お", "こ", "そ", "と", "の", "ほ", "も", "よ", "ろ", "ご", "ぞ", "ど", "ぼ", "ぽ", "を", "ょ"]);
function moraMatches(moraText, expectedKana, prevExpectedKana) {
  const want = toKatakana(expectedKana);
  if (moraText === want) return true;
  if (expectedKana === "い" && prevExpectedKana && E_VOWEL.has(prevExpectedKana) && moraText === "エ") return true;
  if (expectedKana === "う" && prevExpectedKana && O_VOWEL.has(prevExpectedKana) && moraText === "オ") return true;
  return false;
}

const HIRA_START = 0x3041, KATA_START = 0x30a1;
const toKatakana = (s) => [...s].map((c) => {
  const cp = c.codePointAt(0);
  return cp >= HIRA_START && cp < HIRA_START + 0x60
    ? String.fromCodePoint(cp + (KATA_START - HIRA_START)) : c;
}).join("");

export async function engineUp() {
  try {
    const r = await fetch(`${ENGINE_URL}/version`, { signal: AbortSignal.timeout(3000) });
    return r.ok;
  } catch { return false; }
}

export async function ensureEngine() {
  if (await engineUp()) return;
  const run = path.join(ENGINE_DIR, "run");
  if (!existsSync(run)) throw new Error(`VOICEVOX engine not found at ${run}`);
  console.log("starting VOICEVOX engine…");
  const child = spawn(run, [], { cwd: ENGINE_DIR, detached: true, stdio: ["ignore", "ignore", "ignore"] });
  child.unref();
  const started = Date.now();
  while (Date.now() - started < 120000) {
    await new Promise((r) => setTimeout(r, 2000));
    if (await engineUp()) { console.log("VOICEVOX engine is up."); return; }
  }
  throw new Error("VOICEVOX engine did not come up (see ~/workspace/tools/voicevox/engine.log)");
}

export async function audioQuery(text, speaker) {
  const q = new URLSearchParams({ text, speaker: String(speaker) });
  const res = await fetch(`${ENGINE_URL}/audio_query?${q}`, { method: "POST", signal: AbortSignal.timeout(120000) });
  if (!res.ok) throw new Error(`audio_query failed (${res.status}) for: ${text}`);
  return res.json();
}

export async function synthesizeWav(text, speaker, speedScale = 1) {
  const query = await audioQuery(text, speaker);
  if (speedScale !== 1) query.speedScale = speedScale;
  const res = await fetch(`${ENGINE_URL}/synthesis?speaker=${speaker}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(query),
    signal: AbortSignal.timeout(120000),
  });
  if (!res.ok) throw new Error(`synthesis failed (${res.status}) for: ${text}`);
  return { wav: Buffer.from(await res.arrayBuffer()), query };
}

/** Seconds of a 16-bit PCM WAV buffer. */
export function wavSeconds(buf) {
  const dataAt = buf.indexOf(Buffer.from("data"));
  if (dataAt < 0) throw new Error("not a WAV file");
  const dataSize = buf.readUInt32LE(dataAt + 4);
  const fmtAt = buf.indexOf(Buffer.from("fmt "));
  const channels = buf.readUInt16LE(fmtAt + 10);
  const sampleRate = buf.readUInt32LE(fmtAt + 12);
  const bits = buf.readUInt16LE(fmtAt + 22);
  return dataSize / (sampleRate * channels * (bits / 8));
}

/**
 * Map an audio_query to per-word timings.
 * words: [{ text, reading }] where reading is hiragana as PRONOUNCED
 * (は -> わ, を -> お, へ -> え; use PARTICLE_READING when building the list).
 * Matching is per mora, with two phonetic tolerances VOICEVOX applies:
 *   え + い is spoken エ (せい -> セエ), and う after an お-row kana is spoken
 *   オ (きょう -> キョオ). A mora is accepted when it matches the expected kana
 *   strictly, or through one of those two equivalences.
 * Returns { words: [{ text, reading, start, end }], duration, ok, reason }.
 * Times are seconds relative to the start of the WAV (including the leading
 * prePhonemeLength silence). Durations are divided by speedScale.
 * On mismatch returns ok:false and the caller must fall back to sentence-level.
 */
export function moraWordTimings(query, words, speedScale = 1) {
  const scale = (s) => s / speedScale;
  let t = scale(query.prePhonemeLength ?? 0);
  // Flatten moras in order, keeping pause moras as gaps.
  const stream = [];
  for (const ap of query.accent_phrases) {
    for (const m of ap.moras) {
      const dur = scale((m.consonant_length || 0) + (m.vowel_length || 0));
      stream.push({ text: m.text, start: t, end: t + dur });
      t += dur;
    }
    if (ap.pause_mora) t += scale(ap.pause_mora.vowel_length || 0);
  }
  const computed = t + scale(query.postPhonemeLength ?? 0);

  const out = [];
  let i = 0; // index into stream
  for (const w of words) {
    const reading = PARTICLE_READING[w.reading] ?? w.reading;
    const startIdx = i;
    let p = 0; // index into reading (hiragana chars)
    while (p < reading.length) {
      if (i >= stream.length) {
        return { words: [], duration: computed, ok: false, reason: `ran out of moras for "${w.text}" at kana ${p} of "${reading}"` };
      }
      const mora = stream[i];
      const take = mora.text.length; // kana consumed by this mora (1, or 2 for きょ etc.)
      const chunk = reading.slice(p, p + take);
      if (chunk.length < take) {
        return { words: [], duration: computed, ok: false, reason: `reading "${reading}" too short for mora "${mora.text}" in "${w.text}"` };
      }
      // Compare chunk kana-by-kana against the mora text.
      for (let k = 0; k < take; k++) {
        const prevKana = p + k > 0 ? reading[p + k - 1] : null;
        if (!moraMatches(mora.text[k], chunk[k], prevKana)) {
          return { words: [], duration: computed, ok: false, reason: `mora mismatch for "${w.text}" (reading ${w.reading}): mora "${mora.text}" vs kana "${chunk}" at position ${p}` };
        }
      }
      p += take;
      i++;
    }
    out.push({ text: w.text, reading: w.reading, start: stream[startIdx].start, end: stream[i - 1].end });
  }
  if (i < stream.length) {
    const leftover = stream.slice(i).map((m) => m.text).join("");
    return { words: [], duration: computed, ok: false, reason: `unconsumed moras after last word: "${leftover}"` };
  }
  return { words: out, duration: computed, ok: true };
}
