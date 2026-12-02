// Synthesize every sentence of a v2 `drawcast narration export` request with ZipVoice
// (sherpa-onnx-node, the same engine + model the v0.1.0 pipeline uses) and write the
// v2 narration result JSON. Canonical helper for the drawcast v2 pipeline (2026-11-30).
// Usage: node zipvoice-narrate.mjs <request.json> <wav-out-dir> <result.json> [--voice sol|lin]
// Voice: --voice sol (default, English female) or lin (Mandarin female). ZipVoice is
// the Mandarin fallback and the sol fallback for English; Kokoro (kokoro-narrate.mjs)
// is the default for English narration, chosen by Monye 2026-11-30.
// Tokenization (normalize/guess/toTokens) is ported 1:1 from the v0.1.0 drawcast
// src/voice/{normalize,guess,tokenize}.ts so the speech matches the old pipeline.
// Environment:
//   DRAWCAST_HOME     where Drawcast v2 is installed (node_modules/sherpa-onnx-node).
//                     Default: ~/workspace/tools/drawcast-v2.
//   DRAWCAST_V1_HOME  the v0.1.0 install, for assets/lexicon-en.txt.gz and
//                     assets/voices/{sol,lin}.wav. Default: ~/workspace/tools/drawcast.
//   DRAWCAST_CACHE_DIR  model cache root; ZipVoice model + vocos live in its
//                     models/ subdir. Default: ~/.cache/drawcast.
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { createRequire } from "node:module";
import { gunzipSync } from "node:zlib";
import { readWav, trimSilence, writeWav } from "./wav-io.mjs";

const [requestFile, outDir, resultFile, ...rest] = process.argv.slice(2);
if (!requestFile || !outDir || !resultFile) {
  console.error("usage: node zipvoice-narrate.mjs <request.json> <wav-out-dir> <result.json> [--voice sol|lin]");
  process.exit(2);
}
const voiceArg = rest.find((a) => a.startsWith("--voice"))?.split("=")[1]
  ?? rest[rest.indexOf("--voice") + 1];
const VOICES = {
  sol: { wav: "sol.wav", transcript: "Hey there! Today we are going to look at something really interesting. Are you ready?" },
  lin: { wav: "lin.wav", transcript: "嗨，大家好！今天我们来聊一个特别有意思的话题，你准备好了吗？" },
};
const VOICE = VOICES[voiceArg ?? "sol"];
if (!VOICE) {
  console.error(`unknown voice: ${voiceArg} (use sol or lin)`);
  process.exit(2);
}

const DRAWCAST_HOME =
  process.env.DRAWCAST_HOME ?? path.join(os.homedir(), "workspace", "tools", "drawcast-v2");
const OLD = process.env.DRAWCAST_V1_HOME ?? path.join(os.homedir(), "workspace", "tools", "drawcast");
const CACHE = path.join(
  process.env.DRAWCAST_CACHE_DIR ?? path.join(os.homedir(), ".cache", "drawcast"),
  "models",
);
const ZV = path.join(CACHE, "sherpa-onnx-zipvoice-distill-int8-zh-en-emilia");
const STEPS = 8;

// ---- tokenize.ts (ported) ----
function parseDictionary(text) {
  const out = new Map();
  for (const line of text.split("\n")) {
    const [word, ...symbols] = line.trim().split(/\s+/);
    if (word && symbols.length && !out.has(word)) out.set(word, symbols);
  }
  return out;
}
const PUNCTUATION = { "，": ",", "、": ",", "；": ";", "：": ",", ":": ",", "。": ".", "？": "?", "！": "!", ",": ",", ".": ".", ";": ";", "?": "?", "!": "!" };
const PIECE = /[a-z]+(?:'[a-z]+)*|[㐀-鿿]+|[，、；：:。？！,.;?!]/g;
const MAX_WORD = 6;
const ALONE = { 长: ["ch0", "ang2"], 得: ["d0", "e5"], 地: ["d0", "e5"] };
const AFTER_ONE = "二三四五六七八九零月日号";
const BEFORE_ONE = "一二三四五六七八九零十百千万亿第";
const segmenter = new Intl.Segmenter("zh", { granularity: "word" });
const tone = (s) => Number(s.tokens.at(-1).at(-1));
const setTone = (s, t) => (s.tokens[s.tokens.length - 1] = s.tokens.at(-1).slice(0, -1) + t);
function chinese(run, words) {
  const wordAt = [];
  [...segmenter.segment(run)].forEach((s, n) => wordAt.push(...Array(s.segment.length).fill(n)));
  const syllables = [];
  for (let i = 0; i < run.length; ) {
    let length = Math.min(MAX_WORD, run.length - i);
    while (length > 1 && !words.has(run.slice(i, i + length))) length--;
    const word = run.slice(i, i + length);
    const tokens = (length === 1 && ALONE[word]) || words.get(word) || [];
    let start = 0, n = 0;
    tokens.forEach((token, at) => {
      if (!/[1-5]$/.test(token)) return;
      syllables.push({ character: word[n] ?? "", word: wordAt[i + n], tokens: tokens.slice(start, at + 1), inWord: length > 1 });
      n++;
      start = at + 1;
    });
    i += length;
  }
  const tones = syllables.map(tone);
  for (let i = 0; i < syllables.length - 1; i++) {
    const [s, next, previous] = [syllables[i], syllables[i + 1], syllables[i - 1]];
    if (s.inWord || s.word !== next.word) continue;
    if (s.character === "一") {
      const counted = AFTER_ONE.includes(next.character) || (previous && BEFORE_ONE.includes(previous.character));
      if (!counted) setTone(s, tones[i + 1] === 4 ? 2 : 4);
    } else if (s.character === "不") {
      if (tones[i + 1] === 4) setTone(s, 2);
    } else if (tones[i] === 3 && tones[i + 1] === 3) {
      setTone(s, 2);
    }
  }
  return syllables.flatMap((s) => s.tokens);
}
function toTokens(text, dict) {
  const out = [];
  let before = null;
  for (const piece of text.toLowerCase().match(PIECE) ?? []) {
    if (PUNCTUATION[piece]) {
      out.push(PUNCTUATION[piece]);
      before = null;
    } else if (piece.charCodeAt(0) < 128) {
      const symbols = dict.english.get(piece);
      if (!symbols) continue;
      if (before) out.push(" ");
      out.push(...symbols);
      before = "english";
    } else {
      out.push(...chinese(piece, dict.chinese));
      before = "chinese";
    }
  }
  return out;
}

// ---- guess.ts (ported) ----
const RULES = [
  [/tion/y, "ʃ ə n"], [/sion/y, "ʒ ə n"], [/ture$/y, "t ʃ ɚ"], [/(?<=[^aeiouy])le$/y, "ə l"],
  [/(?<=[sxz]|ch|sh)es$/y, "ɪ z"], [/(?<=[aeiouy].*)e$/y, ""],
  [/tch|ch/y, "t ʃ"], [/sh/y, "ʃ"], [/th/y, "θ"], [/ph/y, "f"], [/wh/y, "w"],
  [/ck|cc(?![eiy])/y, "k"], [/(?<!^)ng(?=[aeiouy])/y, "ŋ ɡ"], [/(?<!^)ng/y, "ŋ"],
  [/^[gk]n/y, "n"], [/^wr/y, "ɹ"], [/qu/y, "k w"], [/^x/y, "z"], [/x/y, "k s"],
  [/c(?=[eiy])/y, "s"], [/c/y, "k"], [/(?<=[aeiou])gh/y, ""], [/g(?=[eiy])|j/y, "d ʒ"],
  [/gg?h?/y, "ɡ"], [/y(?=[aeiou])/y, "j"], [/(?<=[aeiou])s(?=[aeiou])/y, "z"],
  [/([bdfklmnpstvz])\1?/y, "$1"], [/rr?/y, "ɹ"], [/[hw]/y, "$&"],
  [/ear/y, "ɪ ɹ"], [/ar(?![aeiouy])/y, "ɑ ː ɹ"], [/or(?![aeiouy])/y, "ɔ ː ɹ"], [/[eiu]r(?![aeiouy])/y, "ɚ"],
  [/ee|ea|ie(?!$)/y, "i ː"], [/oo|ue|ui/y, "u ː"], [/ow$|oa/y, "o ʊ"], [/ou|ow/y, "a ʊ"],
  [/ey$|ie$/y, "i"], [/ai|ay|ei|ey/y, "e ɪ"], [/au|aw/y, "ɔ ː"], [/oi|oy/y, "ɔ ɪ"], [/eu|ew/y, "j u ː"],
  [/i(?=[ao])/y, "i"],
  [/a(?=[^aeiouy]e$)/y, "e ɪ"], [/[iy](?=[^aeiouy]e$)/y, "a ɪ"], [/o(?=[^aeiouy]e$)/y, "o ʊ"],
  [/u(?=[^aeiouy]e$)/y, "u ː"], [/e(?=[^aeiouy]e$)/y, "i ː"],
  [/a$/y, "ə"], [/o$|o(?=[^aeiouy][aeiouy])/y, "o ʊ"], [/u$|u(?=[^aeiouy][aeiouy])/y, "u ː"],
  [/i$|(?<=[aeiou].*)y$/y, "i"], [/(?<=^[^aeiouy]+)y/y, "a ɪ"],
  [/a/y, "æ"], [/e/y, "ɛ"], [/[iy]/y, "ɪ"], [/o/y, "ɑ ː"], [/u/y, "ʌ"],
];
const VOWEL = /^[æɛɪɑʌəɚiueaoɔ]/;
const WEAK = new Set(["ə", "ɚ", "i", "ə l"]);
function guess(word) {
  const parts = [];
  for (let at = 0; at < word.length; ) {
    let length = 1;
    for (const [letters, phones] of RULES) {
      letters.lastIndex = at;
      const match = letters.exec(word);
      if (!match) continue;
      const said = phones.replace("$1", match[1] ?? "").replace("$&", match[0]);
      if (said) parts.push(said);
      length = match[0].length;
      break;
    }
    at += length;
  }
  const syllables = parts.flatMap((p, i) => (VOWEL.test(p) ? [i] : []));
  if (!syllables.length) return null;
  let stressed = syllables.length < 3 ? 0 : syllables.length - 2;
  while (stressed > 0 && WEAK.has(parts[syllables[stressed]])) stressed--;
  const at = syllables[stressed];
  parts[at] = `ˈ ${parts[at] === "ɚ" ? "ɜ ː" : parts[at]}`;
  return parts.join(" ");
}

// ---- normalize.ts (ported) ----
const isCjk = (s) => /[㐀-鿿豈-﫿]/.test(s);
const ONES = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve", "thirteen", "fourteen", "fifteen", "sixteen", "seventeen", "eighteen", "nineteen"];
const TENS = ["", "", "twenty", "thirty", "forty", "fifty", "sixty", "seventy", "eighty", "ninety"];
const ZH_DIGITS = "零一二三四五六七八九";
function englishInteger(n) {
  if (n < 20) return ONES[n];
  if (n < 100) return TENS[Math.floor(n / 10)] + (n % 10 ? ` ${ONES[n % 10]}` : "");
  if (n < 1000) return `${ONES[Math.floor(n / 100)]} hundred${n % 100 ? ` ${englishInteger(n % 100)}` : ""}`;
  for (const [size, name] of [[1e12, "trillion"], [1e9, "billion"], [1e6, "million"], [1e3, "thousand"]]) {
    if (n >= size) return `${englishInteger(Math.floor(n / size))} ${name}${n % size ? ` ${englishInteger(n % size)}` : ""}`;
  }
  return "";
}
function chineseSection(n) {
  let out = "", gap = false;
  for (const [size, unit] of [[1000, "千"], [100, "百"], [10, "十"], [1, ""]]) {
    const d = Math.floor(n / size) % 10;
    if (!d) { gap = out !== ""; continue; }
    out += (gap ? "零" : "") + ZH_DIGITS[d] + unit;
    gap = false;
  }
  return out;
}
function chineseInteger(n) {
  if (n === 0) return "零";
  let out = "";
  for (const [size, unit] of [[1e8, "亿"], [1e4, "万"], [1, ""]]) {
    const section = Math.floor(n / size) % 10000;
    if (!section) continue;
    out += (out && section < 1000 ? "零" : "") + chineseSection(section) + unit;
  }
  return out.replace(/^一十/, "十");
}
function readNumber(raw, chinese, asYear) {
  const [whole, fraction] = raw.split(".");
  const n = Number(whole);
  const digits = (s) => [...s].map((d) => (chinese ? ZH_DIGITS[Number(d)] : ONES[Number(d)])).join(chinese ? "" : " ");
  if (asYear || whole.length > 13 || (whole.length > 1 && whole.startsWith("0"))) return digits(whole) + (fraction ? (chinese ? "点" : " point ") + digits(fraction) : "");
  const integer = chinese ? chineseInteger(n) : englishInteger(n);
  if (!fraction) return integer;
  return chinese ? `${integer}点${digits(fraction)}` : `${integer} point ${digits(fraction)}`;
}
const SYMBOLS = { "%": ["percent", "百分号"], "&": ["and", "和"], "+": ["plus", "加"], "=": ["equals", "等于"], "@": ["at", "at"] };
const SUFFIXES = [["'s", "z"], ["s", "z"], ["es", "ɪ z"], ["ed", "d"], ["ing", "ɪ ŋ"], ["ly", "l i"], ["er", "ɚ"]];
function derive(word, lexicon) {
  for (const [suffix, phones] of SUFFIXES) {
    if (!word.endsWith(suffix) || word.length - suffix.length < 2) continue;
    const stem = word.slice(0, -suffix.length);
    for (const base of [stem, stem.replace(/(.)\1$/, "$1"), `${stem}e`]) {
      const known = lexicon.get(base);
      if (known) return `${known} ${phones}`;
    }
  }
  for (let i = word.length - 2; i >= 3; i--) {
    const head = lexicon.get(word.slice(0, i));
    const tail = head && lexicon.get(word.slice(i));
    if (tail) return `${head} ${tail}`;
  }
  return null;
}
const spell = (word) => [...word.replace(/[^a-z]/g, "")].map((c) => `ltr${c}`).join(" ");
function englishYear(n) {
  const [century, rest] = [Number(n.slice(0, 2)), Number(n.slice(2))];
  if (rest < 10) return century % 10 === 0 ? `${englishInteger(Number(n))}` : `${englishInteger(century)} oh ${ONES[rest]}`;
  return `${englishInteger(century)} ${englishInteger(rest)}`;
}
function normalize(text, lexicon) {
  const entries = new Map();
  const chinese = isCjk(text);
  let out = text
    .replace(/[‘’]/g, "'")
    .replace(/(\d),(?=\d{3}\b)/g, "$1")
    .replace(/(\d+(?:\.\d+)?)%/g, (_, n) => (chinese ? `百分之${readNumber(n, true, false)}` : `${readNumber(n, false, false)} percent`))
    .replace(/(\d+(?:\.\d+)?)(年)?/g, (_, n, year) => {
      const asYear = !n.includes(".") && n.length === 4 && (!!year || (!chinese && /^(1[5-9]|20)\d\d$/.test(n)));
      const said = !chinese && asYear ? englishYear(n) : readNumber(n, chinese, asYear);
      return chinese ? said + (year ?? "") : ` ${said} `;
    })
    .replace(/[%&+=@]/g, (c) => ` ${SYMBOLS[c][chinese ? 1 : 0]} `);
  out = out.replace(/([a-z])([A-Z])/g, "$1 $2");
  out = out.replace(/[A-Za-z]+(?:'[A-Za-z]+)*/g, (raw) => {
    const word = raw.toLowerCase();
    if (lexicon.get(word) && !(raw.length > 1 && raw === raw.toUpperCase() && raw.length <= 3)) return word;
    if ((raw === raw.toUpperCase() && raw.length <= 5) || !/[aeiouy]/.test(word)) return spell(word);
    if (lexicon.get(word)) return word;
    const phones = derive(word, lexicon) ?? guess(word);
    if (!phones) return spell(word);
    entries.set(word, phones);
    return word;
  });
  return { text: out.replace(/\s+/g, " ").trim(), entries };
}

// ---- main: ZipVoice synthesis ----
const request = JSON.parse(await readFile(requestFile, "utf8"));
await mkdir(outDir, { recursive: true });

const t0 = Date.now();
const english = gunzipSync(await readFile(path.join(OLD, "assets", "lexicon-en.txt.gz"))).toString("utf8");
const dict = {
  english: parseDictionary(english),
  chinese: parseDictionary(await readFile(path.join(ZV, "lexicon.txt"), "utf8")),
};
const lexicon = { get: (word) => dict.english.get(word)?.join(" ") };
const tokensOf = (text) => {
  const normalized = normalize(text, lexicon);
  for (const [word, phones] of normalized.entries) dict.english.set(word, phones.split(" "));
  return toTokens(normalized.text, dict);
};

// sherpa-onnx-node is installed in the Drawcast install, not next to this
// helper; resolve it from there first, then from this file's own tree.
function loadSherpa() {
  try {
    return createRequire(path.join(DRAWCAST_HOME, "package.json"))("sherpa-onnx-node");
  } catch {
    return createRequire(import.meta.url)("sherpa-onnx-node");
  }
}
const sherpa = loadSherpa();
const tts = new sherpa.OfflineTts({
  model: {
    zipvoice: {
      tokens: path.join(ZV, "tokens.txt"),
      encoder: path.join(ZV, "encoder.int8.onnx"),
      decoder: path.join(ZV, "decoder.int8.onnx"),
      vocoder: path.join(CACHE, "vocos_24khz.onnx"),
      lexicon: path.join(ZV, "lexicon.txt"),
    },
    numThreads: Math.max(1, Math.min(8, os.availableParallelism() - 1)),
    provider: "cpu",
  },
});
console.log(`zipvoice loaded in ${((Date.now() - t0) / 1000).toFixed(1)}s, sampleRate=${tts.sampleRate}, voice=${voiceArg ?? "sol"}`);

const clip = await readWav(path.join(OLD, "assets/voices", VOICE.wav));
const reference = tokensOf(VOICE.transcript);

const sentences = [];
let totalSeconds = 0;
for (const step of request.steps) {
  for (const s of step.sentences) {
    const t1 = Date.now();
    const tokens = tokensOf(s.text);
    if (!tokens.some((t) => /[^,.;?! ]/.test(t))) throw new Error(`There is nothing the voice can say in: "${s.text}"`);
    const out = await tts.generateAsync({
      text: "",
      sid: 0,
      speed: 1,
      enableExternalBuffer: false,
      generationConfig: new sherpa.GenerationConfig({
        referenceAudio: clip.samples,
        referenceSampleRate: clip.sampleRate,
        referenceText: VOICE.transcript,
        numSteps: STEPS,
        speed: 1,
        tokens: [reference, tokens],
      }),
    });
    if (!out.samples?.length) throw new Error(`The voice could not say: "${s.text}"`);
    const audio = trimSilence({ samples: Float32Array.from(out.samples), sampleRate: out.sampleRate });
    const file = path.join(outDir, `${s.id}.wav`);
    await writeWav(file, audio);
    const seconds = audio.samples.length / audio.sampleRate;
    totalSeconds += seconds;
    sentences.push({ id: s.id, audio: path.relative(path.dirname(path.resolve(resultFile)), file) });
    console.log(`  ${s.id} ${seconds.toFixed(2)}s (${((Date.now() - t1) / 1000).toFixed(2)}s) "${s.text.slice(0, 50)}"`);
  }
}

await writeFile(resultFile, JSON.stringify({ version: 1, fingerprint: request.fingerprint, sentences }, null, 2));
console.log(`zipvoice: ${sentences.length} sentences, ${totalSeconds.toFixed(1)}s audio, total ${((Date.now() - t0) / 1000).toFixed(1)}s`);
