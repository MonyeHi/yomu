/**
 * render-checked.mjs — the enforced entry point for rendering a 板书 video.
 *
 * Three checks run FIRST, in order from most structural to most detailed,
 * before any synthesis or render work:
 *   1. drawcast check — the format check: the script must be well-formed
 *      (valid elements, ids, references, layout). A malformed script is
 *      refused before anything else is looked at.
 *   2. check-diagrams.mjs — the script must draw diagrams (visual format),
 *      not just lines of text.
 *   3. check-furigana.mjs — every non-mastered word must be visible on the
 *      board with its reading and read aloud in Japanese.
 * Any check failing refuses the render and nothing is synthesized or
 * rendered. Do not bypass this wrapper with a direct `drawcast render` —
 * the checks are the point.
 *
 * Pipeline (all local): drawcast check -> diagrams gate -> furigana gate ->
 * voicevox-ja prepare (if the script has `ja`) -> narration export ->
 * synthesis (Kokoro af_heart by default, ZipVoice sol/lin with --narrator)
 * -> render -> voicevox-ja mix (if `ja`). The mix writes <output>-ja.mp4;
 * that is the file to deliver.
 *
 * Usage:
 *   node render-checked.mjs <script.drawcast.json> <output.mp4> [--narrator kokoro|sol|lin]
 *
 * Environment:
 *   DRAWCAST_HOME    where Drawcast v2 is installed (contains dist/cli.js
 *                    and models/). Default: ~/workspace/tools/drawcast-v2.
 *   DRAWCAST_BROWSER headless Chrome binary. Default: the cached
 *                    chrome-headless-shell under ~/.cache/drawcast when it
 *                    exists; otherwise unset, so Drawcast resolves (and on
 *                    first render downloads) its own browser.
 *   YOMU_DATA_DIR    passed through to check-furigana (see that file).
 *   VOICEVOX_ENGINE_DIR / VOICEVOX_URL  passed through to voicevox-ja.
 *
 * Output basename must be brand-new every re-render (chat client caches by
 * name). The wrapper never overwrites an existing output file.
 */
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import os from "node:os";

const HERE = import.meta.dirname;
const DRAWCAST_HOME =
  process.env.DRAWCAST_HOME ?? path.join(os.homedir(), "workspace", "tools", "drawcast-v2");
const CACHED_BROWSER = path.join(
  os.homedir(),
  ".cache/drawcast/browser/chrome-headless-shell/linux-158.0.8127.88/chrome-headless-shell-linux64/chrome-headless-shell",
);
const BROWSER = process.env.DRAWCAST_BROWSER ?? (existsSync(CACHED_BROWSER) ? CACHED_BROWSER : undefined);

const [scriptArg, outputArg, ...rest] = process.argv.slice(2);
if (!scriptArg || !outputArg) {
  console.error("usage: node render-checked.mjs <script.drawcast.json> <output.mp4> [--narrator kokoro|sol|lin]");
  process.exit(2);
}
const script = path.resolve(scriptArg);
const output = path.resolve(outputArg);
let narrator = "kokoro";
for (let i = 0; i < rest.length; i++) {
  if (rest[i] === "--narrator" && rest[i + 1]) narrator = rest[++i];
}
if (!["kokoro", "sol", "lin"].includes(narrator)) {
  console.error(`unknown narrator: ${narrator} (kokoro|sol|lin)`);
  process.exit(2);
}
if (!output.endsWith(".mp4")) {
  console.error("output must end in .mp4");
  process.exit(2);
}
if (existsSync(output)) {
  console.error(`refusing to overwrite existing output: ${output} (use a brand-new name)`);
  process.exit(2);
}

const env = { ...process.env, ...(BROWSER ? { DRAWCAST_BROWSER: BROWSER } : {}) };

function run(cmd, args, opts = {}) {
  const r = spawnSync(cmd, args, { stdio: opts.capture ? ["inherit", "inherit", "pipe"] : "inherit", encoding: "utf8", env, cwd: opts.cwd });
  if (opts.capture) return r;
  if (r.status !== 0) {
    console.error(`FAILED: ${cmd} ${args.join(" ")} (exit ${r.status})`);
    process.exit(r.status ?? 1);
  }
  return r;
}

const base = path.basename(script, ".drawcast.json");
const workDir = path.dirname(script);
const requestJson = path.join(workDir, `${base}.narration.request.json`);
const wavDir = path.join(workDir, `${base}.narration-wavs`);
const resultJson = path.join(workDir, `${base}.narration.result.json`);
const mixedOut = output.replace(/\.mp4$/, "-ja.mp4");

// 1. Format check — a malformed script is refused before anything else.
console.log("== drawcast check ==");
run("node", ["dist/cli.js", "check", script], { cwd: DRAWCAST_HOME });

// 2. Diagrams gate — lines-only scripts are refused before any work.
console.log("== gate: check-diagrams ==");
run("node", [path.join(HERE, "check-diagrams.mjs"), script]);

// 3. Furigana gate — the render does not proceed on a failing check.
console.log("== gate: check-furigana ==");
run("node", [path.join(HERE, "check-furigana.mjs"), script]);

const scriptJson = JSON.parse(readFileSync(script, "utf8"));
const hasJa = scriptJson.steps.some((s) => s.ja !== undefined && s.ja !== "");

// 4. Japanese clips + pauses.
if (hasJa) {
  console.log("== voicevox-ja prepare ==");
  run("node", [path.join(HERE, "voicevox-ja.mjs"), "prepare", script]);
}

// 5. Narration request + synthesis.
console.log("== narration export ==");
run("node", ["dist/cli.js", "narration", "export", script, "-o", requestJson], { cwd: DRAWCAST_HOME });
console.log(`== synthesis (${narrator}) ==`);
const synth =
  narrator === "kokoro"
    ? [path.join(HERE, "kokoro-narrate.mjs"), requestJson, wavDir, resultJson]
    : [path.join(HERE, "zipvoice-narrate.mjs"), requestJson, wavDir, resultJson, "--voice", narrator];
const synthRes = run("node", synth, { cwd: DRAWCAST_HOME, capture: true });
const stderr = synthRes.stderr ?? "";
if (synthRes.status !== 0) {
  console.error(`FAILED: synthesis (exit ${synthRes.status})`);
  if (stderr) console.error(stderr.slice(-2000));
  process.exit(synthRes.status ?? 1);
}
const skips = stderr.split("\n").filter((l) => /skip/i.test(l));
if (skips.length > 0) {
  console.error(`FAILED: synthesis skipped words (Kokoro OOV) — ${skips.length} Skip line(s):`);
  for (const l of skips.slice(0, 10)) console.error(`  ${l}`);
  process.exit(1);
}
console.log("synthesis: zero Skip lines");

// 6. Render.
console.log("== render ==");
run("node", ["dist/cli.js", "render", script, "--narration", resultJson, "-o", output], { cwd: DRAWCAST_HOME });

// 7. Mix the Japanese clips in.
let finalOut = output;
if (hasJa) {
  console.log("== voicevox-ja mix ==");
  if (existsSync(mixedOut)) {
    console.error(`refusing to overwrite existing output: ${mixedOut} (use a brand-new name)`);
    process.exit(2);
  }
  run("node", [path.join(HERE, "voicevox-ja.mjs"), "mix", output, script, mixedOut]);
  finalOut = mixedOut;
}

console.log(`DONE: ${finalOut}`);
