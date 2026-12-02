#!/usr/bin/env node
/**
 * voicevox-ja.mjs — speak the Japanese in a drawcast script with VOICEVOX.
 *
 * A drawcast step can carry a `ja` field (Japanese text, or a list of texts).
 * The built-in voice cannot say Japanese, so this helper:
 *
 *   prepare <script.drawcast.json> [--speaker N]
 *     - makes sure the VOICEVOX engine is running (starts it if needed)
 *     - synthesizes every step's `ja` with VOICEVOX, saves the WAVs next to
 *       the script in `.ja/`, and measures each clip's length
 *     - sets each such step's `pause` to fit its clip (clip + 0.3 s), so the
 *       rendered video leaves a silent gap after the English narration
 *     - writes a manifest `.ja/<name>.manifest.json` for the mix step
 *
 *   mix <rendered.mp4> <script.drawcast.json> [out.mp4]
 *     - finds the long silences in the rendered video (the gaps) and overlays
 *       each Japanese clip into its gap, 0.35 s after the narration ends
 *     - writes a new MP4 (never overwrites); default name is `<rendered>-ja.mp4`
 *
 * The engine is the local VOICEVOX Engine (free, no key). Environment:
 *   VOICEVOX_ENGINE_DIR  directory containing the engine `run` binary.
 *                        Default: ~/workspace/tools/voicevox/engine/linux-cpu-x64.
 *   VOICEVOX_URL         engine API base. Default: http://127.0.0.1:50021.
 * Needs ffmpeg/ffprobe on PATH. Default speaker is 2 (四国めたん ノーマル).
 */
import { spawn, execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync, rmSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";

const exec = promisify(execFile);
const ENGINE_DIR = process.env.VOICEVOX_ENGINE_DIR || path.join(homedir(), "workspace/tools/voicevox/engine/linux-cpu-x64");
const ENGINE_URL = process.env.VOICEVOX_URL || "http://127.0.0.1:50021";
const GAP_OFFSET = 0.35; // seconds after the narration ends before the Japanese starts
const TAIL_BUFFER = 0.3; // extra seconds in the pause after the Japanese ends

const sha = (s) => createHash("sha256").update(s).digest("hex").slice(0, 16);

async function engineUp() {
  try {
    const r = await fetch(`${ENGINE_URL}/version`, { signal: AbortSignal.timeout(3000) });
    return r.ok;
  } catch {
    return false;
  }
}

async function ensureEngine() {
  if (await engineUp()) return;
  const run = path.join(ENGINE_DIR, "run");
  if (!existsSync(run)) throw new Error(`VOICEVOX engine not found at ${run}`);
  console.log("starting VOICEVOX engine…");
  const log = path.join(path.dirname(path.dirname(ENGINE_DIR)), "engine.log");
  const child = spawn(run, [], { cwd: ENGINE_DIR, detached: true, stdio: ["ignore", "ignore", "ignore"] });
  child.unref();
  const started = Date.now();
  while (Date.now() - started < 120000) {
    await new Promise((r) => setTimeout(r, 2000));
    if (await engineUp()) {
      console.log("VOICEVOX engine is up.");
      return;
    }
  }
  throw new Error(`VOICEVOX engine did not come up (see ${log})`);
}

async function synthesize(text, speaker) {
  const q = new URLSearchParams({ text, speaker: String(speaker) });
  const queryRes = await fetch(`${ENGINE_URL}/audio_query?${q}`, { method: "POST", signal: AbortSignal.timeout(120000) });
  if (!queryRes.ok) throw new Error(`audio_query failed (${queryRes.status}) for: ${text}`);
  const query = await queryRes.json();
  const synRes = await fetch(`${ENGINE_URL}/synthesis?speaker=${speaker}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(query),
    signal: AbortSignal.timeout(120000),
  });
  if (!synRes.ok) throw new Error(`synthesis failed (${synRes.status}) for: ${text}`);
  return Buffer.from(await synRes.arrayBuffer());
}

/** Seconds of a 16-bit PCM WAV buffer. */
function wavSeconds(buf) {
  const dataAt = buf.indexOf(Buffer.from("data"));
  if (dataAt < 0) throw new Error("not a WAV file");
  const dataSize = buf.readUInt32LE(dataAt + 4);
  const fmtAt = buf.indexOf(Buffer.from("fmt "));
  const channels = buf.readUInt16LE(fmtAt + 10);
  const sampleRate = buf.readUInt32LE(fmtAt + 12);
  const bits = buf.readUInt16LE(fmtAt + 22);
  return dataSize / (sampleRate * channels * (bits / 8));
}

async function run(cmd, args, opts = {}) {
  return exec(cmd, args, { maxBuffer: 64 * 1024 * 1024, ...opts });
}

async function ffprobeSeconds(file) {
  const { stdout } = await run("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "default=noprint_wrappers=1:nokey=1", file]);
  return parseFloat(stdout.trim());
}

/** Normalize a WAV to 48 kHz stereo (what the mix expects). */
async function normalizeWav(src, dst) {
  await run("ffmpeg", ["-y", "-v", "error", "-i", src, "-ar", "48000", "-ac", "2", "-c:a", "pcm_s16le", dst]);
}

async function silenceWav(dst, seconds = 0.25) {
  await run("ffmpeg", ["-y", "-v", "error", "-f", "lavfi", "-i", `anullsrc=r=48000:cl=stereo`, "-t", String(seconds), "-c:a", "pcm_s16le", dst]);
}

/** Concatenate WAVs with a short silence between parts. */
async function concatWavs(parts, dst, workDir) {
  if (parts.length === 1) {
    await normalizeWav(parts[0], dst);
    return;
  }
  const sil = path.join(workDir, "sil-0.25.wav");
  if (!existsSync(sil)) await silenceWav(sil);
  const normed = [];
  for (let i = 0; i < parts.length; i++) {
    const n = path.join(workDir, `part-${i}.wav`);
    await normalizeWav(parts[i], n);
    normed.push(n);
  }
  const inputs = [];
  const labels = [];
  normed.forEach((n, i) => {
    inputs.push("-i", n);
    labels.push(`[${i * 2}:a]`);
    if (i < normed.length - 1) {
      inputs.push("-i", sil);
      labels.push(`[${i * 2 + 1}:a]`);
    }
  });
  const filter = `${labels.join("")}concat=n=${labels.length}:v=0:a=1[a]`;
  await run("ffmpeg", ["-y", "-v", "error", ...inputs, "-filter_complex", filter, "-map", "[a]", "-c:a", "pcm_s16le", dst]);
}

async function prepare(scriptPath, speaker) {
  const abs = path.resolve(scriptPath);
  const script = JSON.parse(readFileSync(abs, "utf8"));
  const dir = path.dirname(abs);
  const base = path.basename(abs, ".drawcast.json");
  const jaDir = path.join(dir, ".ja");
  mkdirSync(jaDir, { recursive: true });

  const jobs = [];
  script.steps.forEach((step, i) => {
    if (step.ja === undefined) return;
    const texts = Array.isArray(step.ja) ? step.ja : [step.ja];
    jobs.push({ step: i + 1, texts });
  });
  if (!jobs.length) {
    console.log("no `ja` in any step — nothing to do.");
    return;
  }

  await ensureEngine();
  const manifest = [];
  for (const job of jobs) {
    const key = sha(`${speaker}\0${job.texts.join("\0")}`);
    const wav = path.join(jaDir, `${base}-${key}.wav`);
    let duration;
    if (existsSync(wav)) {
      duration = wavSeconds(readFileSync(wav));
      console.log(`step ${job.step}: cached ${job.texts.join(" / ")} (${duration.toFixed(2)} s)`);
    } else {
      const parts = [];
      for (const [j, text] of job.texts.entries()) {
        const raw = path.join(jaDir, `raw-${key}-${j}.wav`);
        writeFileSync(raw, await synthesize(text, speaker));
        parts.push(raw);
      }
      await concatWavs(parts, wav, jaDir);
      for (const p of parts) rmSync(p, { force: true });
      duration = wavSeconds(readFileSync(wav));
      console.log(`step ${job.step}: ${job.texts.join(" / ")} → ${duration.toFixed(2)} s`);
    }
    const step = script.steps[job.step - 1];
    const need = duration + TAIL_BUFFER;
    step.pause = Math.max(step.pause ?? 0, Math.round(need * 100) / 100);
    manifest.push({ step: job.step, wav, duration: Math.round(duration * 1000) / 1000, pause: step.pause, text: job.texts.join(" / ") });
  }

  writeFileSync(abs, JSON.stringify(script, null, 2) + "\n");
  const manifestPath = path.join(jaDir, `${base}.manifest.json`);
  writeFileSync(manifestPath, JSON.stringify({ speaker, clips: manifest }, null, 2) + "\n");
  console.log(`\npauses set in ${path.basename(abs)}; manifest: ${manifestPath}`);
  console.log("next: drawcast check, snapshot, render, then: voicevox-ja mix <rendered.mp4> <script>");
}

async function mix(mp4Path, scriptPath, outPath) {
  const absMp4 = path.resolve(mp4Path);
  const absScript = path.resolve(scriptPath);
  const dir = path.dirname(absScript);
  const base = path.basename(absScript, ".drawcast.json");
  const manifestPath = path.join(dir, ".ja", `${base}.manifest.json`);
  if (!existsSync(manifestPath)) throw new Error(`no manifest at ${manifestPath} — run prepare first.`);
  const { clips } = JSON.parse(readFileSync(manifestPath, "utf8"));
  if (!clips.length) throw new Error("manifest has no clips.");

  const total = await ffprobeSeconds(absMp4);
  const { stderr } = await run("ffmpeg", ["-i", absMp4, "-af", `silencedetect=noise=-50dB:d=0.5`, "-f", "null", "-"]);
  // silence_start and silence_end arrive on separate log lines; pair them in order.
  const starts = [...stderr.matchAll(/silence_start: ([\d.]+)/g)].map((m) => parseFloat(m[1]));
  const ends = [...stderr.matchAll(/silence_end: ([\d.]+)/g)].map((m) => parseFloat(m[1]));
  const silences = starts.map((s, i) => ({ start: s, end: ends[i] })).filter((s) => s.end !== undefined && s.end - s.start >= 0.5);
  // Match each clip to the next silence whose length fits its gap (0.35 s step gap +
  // its pause; the last gap may run 1.0 s longer, merged with the video's tail).
  // Plain pauses that fit no clip are skipped, never mistaken for a gap.
  const gaps = [];
  let scan = 0;
  for (const clip of clips) {
    const expected = 0.35 + clip.pause;
    let found = null;
    while (scan < silences.length) {
      const s = silences[scan++];
      const len = s.end - s.start;
      if (len >= expected - 0.25 && len <= expected + 1.25) {
        found = s;
        break;
      }
    }
    if (!found) {
      console.log(`expected a ~${expected.toFixed(2)} s gap for step ${clip.step} (${clip.text}), silences found:`);
      silences.forEach((s) => console.log(`  ${s.start.toFixed(2)}–${s.end.toFixed(2)} s (${(s.end - s.start).toFixed(2)} s)`));
      throw new Error("could not find the gap for a clip — not mixing blindly.");
    }
    gaps.push(found);
  }

  const out = outPath ? path.resolve(outPath) : absMp4.replace(/\.mp4$/i, "-ja.mp4");
  if (out === absMp4) throw new Error("refusing to overwrite the rendered video; give a different output name.");
  const args = ["-y", "-i", absMp4];
  const delayed = [];
  clips.forEach((clip, i) => {
    args.push("-i", clip.wav);
    const atMs = Math.round((gaps[i].start + GAP_OFFSET) * 1000);
    delayed.push(`[${i + 1}:a]aresample=48000,aformat=channel_layouts=stereo,adelay=${atMs}|${atMs}[ja${i}]`);
  });
  const amixInputs = ["[0:a]aformat=channel_layouts=stereo[a0]", ...delayed].join(";");
  const all = ["[a0]", ...clips.map((_, i) => `[ja${i}]`)].join("");
  const filter = `${amixInputs};${all}amix=inputs=${clips.length + 1}:normalize=0[aout]`;
  args.push("-filter_complex", filter, "-map", "0:v", "-map", "[aout]", "-c:v", "copy", "-c:a", "aac", "-b:a", "192k", out);
  await run("ffmpeg", args);
  const outDur = await ffprobeSeconds(out);
  console.log(`mixed ${clips.length} Japanese clip(s) into ${path.basename(out)} (${outDur.toFixed(1)} s, source was ${total.toFixed(1)} s)`);
}

const [cmd, ...rest] = process.argv.slice(2);
const speakerIdx = rest.indexOf("--speaker");
const speaker = speakerIdx >= 0 ? Number(rest[speakerIdx + 1]) : 2;
const positional = speakerIdx >= 0 ? rest.filter((_, i) => i !== speakerIdx && i !== speakerIdx + 1) : rest;
try {
  if (cmd === "prepare" && positional[0]) await prepare(positional[0], speaker);
  else if (cmd === "mix" && positional[0] && positional[1]) await mix(positional[0], positional[1], positional[2]);
  else {
    console.log("usage:\n  voicevox-ja prepare <script.drawcast.json> [--speaker N]\n  voicevox-ja mix <rendered.mp4> <script.drawcast.json> [out.mp4]");
    process.exit(1);
  }
} catch (e) {
  console.error(`error: ${e.message}`);
  process.exit(1);
}
