// Mandarin synthesis for yomu-audio via the drawcast-v2 ZipVoice helper.
// Sentence-level timings only (ZipVoice gives no word timings): each sentence
// is synthesized to a WAV and its duration is measured.
// Voice: lin (Mandarin female, Monye's pick). The helper reuses the v0.1.0
// tokenizer, so the 多音字 / tone-sandhi rules from the drawcast skill apply:
// avoid standalone 多音字, rewrite third-tone pairs across word boundaries.
// (Run ~/workspace/tools/drawcast/check-narration.mjs on the script first if
// in doubt — it flags watchlist characters and tone3 pairs.)
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";

const DRAWCAST_V2 = path.join(homedir(), "workspace/tools/drawcast-v2");

function run(cmd, args) {
  return new Promise((resolve, reject) => {
    const p = spawn(cmd, args, { stdio: ["ignore", "pipe", "pipe"] });
    let out = "", err = "";
    p.stdout.on("data", (d) => { out += d; });
    p.stderr.on("data", (d) => { err += d; });
    p.on("error", reject);
    p.on("close", (code) => (code === 0 ? resolve({ out, err }) : reject(new Error(`${cmd} exited ${code}: ${err.slice(-2000)}`))));
  });
}

function wavSeconds(buf) {
  const dataAt = buf.indexOf(Buffer.from("data"));
  const dataSize = buf.readUInt32LE(dataAt + 4);
  const fmtAt = buf.indexOf(Buffer.from("fmt "));
  const channels = buf.readUInt16LE(fmtAt + 10);
  const sampleRate = buf.readUInt32LE(fmtAt + 12);
  const bits = buf.readUInt16LE(fmtAt + 22);
  return dataSize / (sampleRate * channels * (bits / 8));
}

/**
 * Synthesize Mandarin sentences. sentences: [{ id, text }].
 * Returns [{ id, wav, seconds }]. Uses a scratch dir under workDir.
 */
export async function synthesizeZh(sentences, workDir) {
  if (!sentences.length) return [];
  const dir = path.join(workDir, "zh");
  mkdirSync(dir, { recursive: true });
  const request = {
    version: 1,
    fingerprint: `yomu-audio-zh-${Date.now()}`,
    steps: [{ sentences: sentences.map((s) => ({ id: s.id, text: s.text, tokens: [] })) }],
  };
  const reqFile = path.join(dir, "request.json");
  const resultFile = path.join(dir, "result.json");
  writeFileSync(reqFile, JSON.stringify(request, null, 2));
  const { err } = await run("node", [path.join(DRAWCAST_V2, "zipvoice-narrate.mjs"), reqFile, dir, resultFile, "--voice", "lin"]);
  if (/Skip/i.test(err)) console.log("  warning: ZipVoice log mentions Skip — check the output above.");
  const result = JSON.parse(readFileSync(resultFile, "utf8"));
  return result.sentences.map((s) => {
    const wav = path.join(dir, path.basename(s.audio));
    if (!existsSync(wav)) throw new Error(`ZipVoice produced no audio for ${s.id}`);
    return { id: s.id, wav, seconds: wavSeconds(readFileSync(wav)) };
  });
}
