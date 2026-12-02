// Synthesize every sentence of a v2 `drawcast narration export` request with Kokoro
// (sherpa-onnx-node, model kokoro-en-v0_19 in $DRAWCAST_HOME/models) and write the v2
// narration result JSON. Canonical helper for the drawcast v2 pipeline (2026-11-30).
// Usage: node kokoro-narrate.mjs <request.json> <wav-out-dir> <result.json>
// Environment: DRAWCAST_HOME = where Drawcast v2 is installed (contains models/
// and node_modules/sherpa-onnx-node). Default: ~/workspace/tools/drawcast-v2.
// Voice: sid 0 ("af" in this v0.19 package's metadata — the package's default female
// voice, the one v1.0 names af_heart). Chosen by Monye 2026-11-30 after listening
// to Kokoro vs ZipVoice sol on the same s10 script.
// Preprocessing (Kokoro drops unknown words silently — sherpa-onnx logs OOV):
//   - em/en dash (—, –) -> ", " — the dash is an OOV skip (seen in s2.1, 2026-11-30)
//   - "imasu" is NOT respelled: it has a lexicon entry (see
//     $DRAWCAST_HOME/models/lexicon-en-us.txt, added 2026-11-30:
//     `imasu || i m ɑ s uː`, "ee-mah-soo"), so it is spoken.
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { createRequire } from "node:module";
import { trimSilence, writeWav } from "./wav-io.mjs";

// Words Kokoro's frontend skips instead of speaking (sherpa-onnx OOV): replace them
// with punctuation the frontend handles. Add new cases here, not in the scripts.
function preprocess(text) {
  return text
    .replace(/[—–]/g, ", ")
    .replace(/\s+/g, " ")
    .trim();
}

const [requestFile, outDir, resultFile] = process.argv.slice(2);
if (!requestFile || !outDir || !resultFile) {
  console.error("usage: node synth-kokoro.mjs <request.json> <wav-out-dir> <result.json>");
  process.exit(2);
}

const DRAWCAST_HOME =
  process.env.DRAWCAST_HOME ?? path.join(os.homedir(), "workspace", "tools", "drawcast-v2");
const MODELS = path.join(DRAWCAST_HOME, "models");
const KOKORO = path.join(MODELS, "kokoro-en-v0_19");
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

const request = JSON.parse(await readFile(requestFile, "utf8"));
await mkdir(outDir, { recursive: true });

const t0 = Date.now();
const tts = new sherpa.OfflineTts({
  model: {
    kokoro: {
      model: path.join(KOKORO, "model.onnx"),
      voices: path.join(KOKORO, "voices.bin"),
      tokens: path.join(KOKORO, "tokens.txt"),
      lexicon: path.join(MODELS, "lexicon-en-us.txt"),
      lang: "en-us",
    },
    numThreads: Math.max(1, Math.min(4, os.availableParallelism())),
    provider: "cpu",
  },
});
console.log(`kokoro loaded in ${((Date.now() - t0) / 1000).toFixed(1)}s, sampleRate=${tts.sampleRate}, speakers=${tts.numSpeakers}`);

const sentences = [];
let totalSeconds = 0;
for (const step of request.steps) {
  for (const s of step.sentences) {
    const text = preprocess(s.text);
    if (text !== s.text) console.log(`  ${s.id} preprocessed: "${s.text}" -> "${text}"`);
    const t1 = Date.now();
    const out = tts.generate({ text, sid: 0, speed: 1 });
    if (!out.samples?.length) throw new Error(`Kokoro produced no audio for ${s.id}: "${s.text}"`);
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
console.log(`kokoro: ${sentences.length} sentences, ${totalSeconds.toFixed(1)}s audio, total ${((Date.now() - t0) / 1000).toFixed(1)}s`);
