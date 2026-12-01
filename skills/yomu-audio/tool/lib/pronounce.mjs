// Per-word pronunciation annotation for Kokoro (English) — TTS input only.
// Background (verified 2026-12-01, do not re-derive by guessing):
// - Our sherpa-onnx Kokoro (>= v2.0.0) phonemizes from the LEXICON ONLY.
//   espeak-ng is deprecated and ignored ("espeak-ng is no longer used");
//   the espeak-ng-data dir in the model folder is dead weight.
// - Inline phoneme syntax does NOT work in this build:
//   * [[...]] (espeak): token is OOV-skipped, and an input consisting only of
//     OOV tokens SEGFAULTS the native process (exit 139, uncatchable).
//   * [...] (misaki IPA): token is OOV-skipped, the word keeps the lexicon
//     pronunciation (verified: "people can live [lɪv] in safe places" has
//     exactly the baseline duration 1.956s).
// - The working mechanism is PHONETIC RESPELLING in the TTS input only:
//   replace the word with a different token the lexicon pronounces with the
//   wanted phones (e.g. live -> liv for /lɪv/). Subtitles and display text
//   always keep the plain word.
// - The lexicon itself is NEVER edited for this (a global entry cannot
//   distinguish verb "live" /lɪv/ from adjective "live" /laɪv/).
// - Every respelling below was verified: the token IS in the lexicon with
//   exactly the phones shown, and the respelled sentence is audibly shorter
//   (live 1.956s -> liv 1.881s). Add a new entry ONLY after the same two
//   checks (lexicon line + duration comparison); never guess a respelling.
// - SAFETY: synthesizing a text with zero lexicon tokens segfaults. Every
//   English word is validated against the lexicon before isolated synthesis
//   (see checkWordsInLexicon); an unknown word fails loudly with the word
//   named instead of crashing the build.
import { readFileSync, existsSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";

const LEXICON = path.join(homedir(), "workspace/tools/drawcast-v2/models/lexicon-en-us.txt");

// word -> { IPA (no slashes) -> respelled token } — verified entries only.
export const RESPELLINGS = {
  live: { "lɪv": "liv" },   // lexicon: liv || lˈ ɪ v ; live || lˈ a ɪ v (noun/adj, the default)
  read: { "rɛd": "red" },   // past tense; present /riːd/ is the lexicon default, needs no respelling
  lead: { "lɛd": "led" },   // noun; verb /liːd/ is the lexicon default
};

// IPA characters the annotation format accepts (stress, length, syllable dot).
const IPA_CHARS = new Set("abdefghijklmnoprstuvwxzæɑɔəɛɪʊʃʒθðŋˈˌː.".split(""));

export function validateIpa(ipa) {
  if (!ipa || typeof ipa !== "string") throw new Error(`bad IPA annotation "${ipa}" (expected e.g. lɪv)`);
  for (const c of ipa) {
    if (!IPA_CHARS.has(c)) throw new Error(`IPA annotation "${ipa}" contains unsupported character "${c}"`);
  }
  return ipa;
}

let lexiconWords = null;
let lexiconPhones = null;

function loadLexicon() {
  if (lexiconWords) return;
  lexiconWords = new Set();
  lexiconPhones = new Map();
  for (const line of readFileSync(LEXICON, "utf8").split("\n")) {
    const i = line.indexOf(" || ");
    if (i <= 0) continue;
    const word = line.slice(0, i).trim();
    const phones = line.slice(i + 4).trim();
    if (!word.includes(" ")) {
      lexiconWords.add(word.toLowerCase());
      if (!lexiconPhones.has(word.toLowerCase())) lexiconPhones.set(word.toLowerCase(), phones);
    }
  }
}

export function lexiconHas(word) { loadLexicon(); return lexiconWords.has(String(word).toLowerCase()); }

/** Lexicon phone string for a word, or null (first single-word entry wins). */
export function lexiconPhonesFor(word) { loadLexicon(); return lexiconPhones.get(String(word).toLowerCase()) ?? null; }

/** Normalize a phone/IPA string for comparison: drop stress marks and spaces, ɹ -> r. */
export function normalizePhones(s) {
  return String(s).replace(/[ˈˌ\s]/g, "").replace(/ɹ/g, "r");
}

/**
 * Respelled token for (word, IPA). Throws if there is no VERIFIED respelling
 * — the caller must then flag the word (delivery list) instead of guessing.
 */
export function lookupRespelling(word, ipa) {
  validateIpa(ipa);
  const entry = RESPELLINGS[word.toLowerCase()]?.[ipa];
  if (!entry) {
    throw new Error(`no verified respelling for "${word}" as /${ipa}/ — add one to lib/pronounce.mjs RESPELLINGS only after verifying it (lexicon line + duration check); refusing to guess`);
  }
  loadLexicon();
  if (!lexiconWords.has(entry)) {
    throw new Error(`respelling "${entry}" for "${word}" /${ipa}/ is not in the lexicon — it would be skipped (or crash isolated synthesis); remove it from RESPELLINGS`);
  }
  return entry;
}

/**
 * Apply per-word pronunciation annotations to TTS input ONLY.
 * pron: { word: ipa } (all occurrences) or { "word#N": ipa } (Nth occurrence, 1-based).
 * Returns the TTS text; the display text is untouched by the caller.
 */
export function applyPron(text, pron) {
  if (!pron || !Object.keys(pron).length) return text;
  const counts = {};
  return text.replace(/[A-Za-z]+(?:'[A-Za-z]+)?/g, (tok) => {
    const bare = tok.toLowerCase();
    const n = (counts[bare] = (counts[bare] || 0) + 1);
    const key = pron[`${bare}#${n}`] !== undefined ? `${bare}#${n}` : (pron[bare] !== undefined ? bare : null);
    if (!key) return tok;
    return lookupRespelling(bare, pron[key]);
  });
}

/**
 * OOV guard: every bare English word in the text must be a lexicon word
 * (isolated synthesis of an OOV-only input segfaults the native process).
 * Possessives ("people's" -> people) and common contractions are handled;
 * pure numbers are skipped (Kokoro tokenizes digits on its own path).
 * Throws naming the first unknown word.
 */
export function checkWordsInLexicon(text) {
  loadLexicon();
  const words = String(text).split(/\s+/).map((w) => w.replace(/^[^A-Za-z0-9']+|[^A-Za-z0-9']+$/g, "")).filter(Boolean);
  for (const w of words) {
    if (/^\d+$/.test(w)) continue;
    const lower = w.toLowerCase();
    if (lexiconWords.has(lower)) continue;
    if (lower.endsWith("'s") && lexiconWords.has(lower.slice(0, -2))) continue;
    if (lower.endsWith("'") && lexiconWords.has(lower.slice(0, -1))) continue;
    if (lower.includes("'") && lexiconWords.has(lower.split("'")[0])) continue;
    throw new Error(`Kokoro OOV word "${w}" — not in the lexicon; isolated synthesis would crash the build (segfault). Reword it, or add a lexicon entry (see drawcast skill).`);
  }
}
