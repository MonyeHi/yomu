/**
 * check-narration.mjs — show exactly what the voice will say for a script.
 *
 * The Chinese lexicon lists ONE reading per character, so a 多音字 standing
 * alone always gets that reading whatever the sentence means. This prints the
 * tokens (initials/finals with tones) for every step's narration, and flags
 * any watchlist character present so its tones can be checked by eye.
 *
 * Usage: node check-narration.mjs <script.drawcast.json>
 *
 * Needs the v0.1.0 Drawcast tree (its tokenizer is the ground truth for what
 * ZipVoice will say) and Node with TypeScript type-stripping (Node 24+).
 * Environment:
 *   DRAWCAST_V1_HOME   the v0.1.0 install (src/voice/*.ts, assets/).
 *                      Default: ~/workspace/tools/drawcast.
 *   DRAWCAST_CACHE_DIR model cache root; the ZipVoice lexicon lives in its
 *                      models/ subdir. Default: ~/.cache/drawcast.
 */
import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import path from "node:path";
import os from "node:os";
import { pathToFileURL } from "node:url";

const V1_HOME =
  process.env.DRAWCAST_V1_HOME ?? path.join(os.homedir(), "workspace", "tools", "drawcast");
const CACHE_MODELS = path.join(
  process.env.DRAWCAST_CACHE_DIR ?? path.join(os.homedir(), ".cache", "drawcast"),
  "models",
);
const { parseDictionary, toTokens } = await import(
  pathToFileURL(path.join(V1_HOME, "src/voice/tokenize.ts")).href
);
const { normalize } = await import(pathToFileURL(path.join(V1_HOME, "src/voice/normalize.ts")).href);

/** Characters whose needed reading often differs from the lexicon's single entry. */
const WATCHLIST = new Set([
  "得", "长", "行", "重", "还", "乐", "和", "说", "看", "假", "更", "都", "场", "地",
  "曾", "差", "处", "倒", "发", "给", "号", "华", "为", "系", "校", "血", "中", "种", "数", "率",
]);

const english = parseDictionary(gunzipSync(readFileSync(path.join(V1_HOME, "assets", "lexicon-en.txt.gz"))).toString("utf8"));
const chinese = parseDictionary(
  readFileSync(
    path.join(CACHE_MODELS, "sherpa-onnx-zipvoice-distill-int8-zh-en-emilia/lexicon.txt"),
    "utf8",
  ),
);
const lexicon = { get: (w) => english.get(w)?.join(" ") };

const script = JSON.parse(readFileSync(process.argv[2], "utf8"));
for (const [i, step] of script.steps.entries()) {
  if (!step.say) continue;
  const norm = normalize(step.say, lexicon);
  const tokens = toTokens(norm.text, { english, chinese });
  const flagged = [...new Set([...step.say].filter((c) => WATCHLIST.has(c)))];
  // Adjacent third tones across a word boundary: the tokenizer does tone sandhi
  // only inside a word, so two tone-3 finals in a row (with no punctuation
  // between) will be spoken as 3+3, which sounds wrong. Find them by eye here.
  const tone3Pairs = [];
  let prev = null;
  for (const [at, tok] of tokens.entries()) {
    if (/^[,\.;\?! ]$/.test(tok)) {
      prev = null;
      continue;
    }
    const m = tok.match(/([1-5])$/);
    if (!m) continue;
    if (prev?.tone === 3 && m[1] === "3") tone3Pairs.push(`tokens ${prev.at}-${at}`);
    prev = { tone: Number(m[1]), at };
  }
  console.log(`--- step ${i + 1}: ${step.say}`);
  console.log(`tokens: ${tokens.join(" ")}`);
  console.log(`watch: ${flagged.length ? flagged.join(" ") : "-"}`);
  console.log(`tone3: ${tone3Pairs.length ? tone3Pairs.join(", ") : "-"}`);
}
