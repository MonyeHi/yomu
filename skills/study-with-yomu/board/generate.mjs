// Generator: build a Yomu interactive template bundle (v2).
//
// Usage: node generate.mjs [bundleDir] [outDir] [videoPath]
//   bundleDir: a directory with data/player-data.json + audio/ + player/
//              (same shape as ~/workspace/drawcast-interactive-test)
//              Default: ~/workspace/drawcast-interactive-test
//   outDir:    where the bundle is produced. Default: <this dir>/dist
//   videoPath: the lesson's Drawcast MP4 (optional). If omitted, the
//              generator looks for the lesson's visual MP4 in
//              ~/workspace/drawcast-videos/v2-test/ and in the Drawcast
//              goal files dir. If none is found, the list page is still
//              generated with the 视频 button disabled (videoUrl null).
//
// What it produces (ONE bundle — the local output and the published
// Pages copy are byte-identical; publishing is just copying these files):
//   outDir/index.html            lesson list page (root; from src/list.html)
//   outDir/video/<name>.mp4      the lesson's Drawcast MP4 (if found)
//   outDir/board/index.html      the interactive board (from src/index.html)
//   outDir/board/app.js          board bundle (esbuild, same flags as v1)
//   outDir/board/app.css         Excalidraw CSS (must stay byte-identical)
//   outDir/board/*.woff2         Assistant fonts (emitted by esbuild)
//   outDir/board/player/         Excalidraw player assets
//   outDir/board/data/           player-data.json (lesson bundle)
//   outDir/board/audio/          per-step narration audio
//
// The board is self-contained under /board/ so its relative asset paths
// (./player/, ./data/, ./audio/, ./app.js) resolve from its subpath —
// no absolute paths, so the same bundle works on GitHub Pages (at a
// repo subpath) and locally over HTTP. Dev files (src/, *.mjs,
// node_modules, dbg-*) are never copied into the bundle.
//
// The generator never handles API keys: the DeepSeek key lives only in
// the user's browser localStorage, entered in the template's settings panel.
import { cp, mkdir, readFile, readdir, writeFile, access } from "node:fs/promises";
import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const TEMPLATE_DIR = path.dirname(fileURLToPath(import.meta.url));
const bundleDir = path.resolve(process.argv[2] || path.join(TEMPLATE_DIR, "..", "drawcast-interactive-test"));
const outDir = path.resolve(process.argv[3] || path.join(TEMPLATE_DIR, "dist"));
const videoArg = process.argv[4] ? path.resolve(process.argv[4]) : null;

const exists = async (p) => {
  try {
    await access(p);
    return true;
  } catch {
    return false;
  }
};

const dataPath = path.join(bundleDir, "data", "player-data.json");
if (!(await exists(dataPath))) {
  console.error(`bundle has no data/player-data.json: ${bundleDir}`);
  process.exit(1);
}
const data = JSON.parse(await readFile(dataPath, "utf8"));
const lessonTitle = data.title || "lesson";
const m = lessonTitle.match(/s\d+/i);
const lessonId = m ? m[0].toLowerCase() : lessonTitle.toLowerCase().replace(/[^\w-]+/g, "-").slice(0, 40);

// Find the lesson's visual MP4: the given path, else the known workspace
// locations. Prefer a filename carrying both the lesson id and "visual".
async function findVideo() {
  if (videoArg) {
    if (await exists(videoArg)) return videoArg;
    console.error(`given video not found: ${videoArg}`);
    return null;
  }
  const dirs = [
    path.join(process.env.HOME || "~", "workspace", "drawcast-videos", "v2-test"),
    path.join(process.env.HOME || "~", "workspace", "goals", "drawcast-japanese-grammar-videos", "files"),
  ];
  for (const dir of dirs) {
    let names = [];
    try {
      names = await readdir(dir);
    } catch {
      continue;
    }
    const mp4s = names.filter((n) => /\.mp4$/i.test(n) && n.toLowerCase().includes(lessonId));
    if (!mp4s.length) continue;
    const visual = mp4s.filter((n) => n.toLowerCase().includes("visual"));
    const pick = visual[0] || mp4s[0];
    return path.join(dir, pick);
  }
  return null;
}

const videoPath = await findVideo();
let videoUrl = null;
const boardDir = path.join(outDir, "board");
await mkdir(boardDir, { recursive: true });

// 1. Lesson list page (root index).
const esc = (s) => JSON.stringify(s).slice(1, -1);
const listSrc = await readFile(path.join(TEMPLATE_DIR, "src", "list.html"), "utf8");
let listOut = listSrc.replaceAll("{{LESSON_TITLE}}", esc(lessonTitle));
if (videoPath) {
  const base = path.basename(videoPath);
  await mkdir(path.join(outDir, "video"), { recursive: true });
  await cp(videoPath, path.join(outDir, "video", base));
  videoUrl = `./video/${base}`;
  console.log(`video: ${videoPath} -> ${videoUrl}`);
} else {
  console.log(`video: none found for ${lessonId} (list page will show 视频（未生成）)`);
}
listOut = listOut.replaceAll("{{VIDEO_URL_JSON}}", JSON.stringify(videoUrl));
await writeFile(path.join(outDir, "index.html"), listOut);
console.log(`list: ${path.join(outDir, "index.html")} (lessonId=${lessonId} title=${lessonTitle})`);

// 2. Board page (subpath /board/).
const indexSrc = await readFile(path.join(TEMPLATE_DIR, "src", "index.html"), "utf8");
const indexOut = indexSrc
  .replaceAll("{{LESSON_ID}}", esc(lessonId))
  .replaceAll("{{LESSON_TITLE}}", esc(lessonTitle))
  .replace("<title>互动板书 · s10（Yomu 模板）</title>", `<title>互动板书 · ${lessonId}（Yomu 模板）</title>`);
await writeFile(path.join(boardDir, "index.html"), indexOut);
console.log(`board: ${path.join(boardDir, "index.html")}`);

// 3. Build app.js (+ app.css + fonts) with esbuild, into board/.
const esbuild = path.join(TEMPLATE_DIR, "node_modules", ".bin", "esbuild");
const build = spawnSync(
  esbuild,
  [path.join(TEMPLATE_DIR, "src", "template.jsx"), "--bundle", "--outfile=app.js", "--jsx=automatic", "--minify", "--loader:.woff2=file", "--conditions=production"],
  { cwd: boardDir, stdio: "inherit" },
);
if (build.status !== 0) {
  console.error("esbuild failed");
  process.exit(build.status || 1);
}

// 4. Copy the bundle assets into board/.
const playerSrc = (await exists(path.join(bundleDir, "player")))
  ? path.join(bundleDir, "player")
  : path.join(TEMPLATE_DIR, "player");
await cp(playerSrc, path.join(boardDir, "player"), { recursive: true });
await cp(path.join(bundleDir, "data"), path.join(boardDir, "data"), { recursive: true });
await cp(path.join(bundleDir, "audio"), path.join(boardDir, "audio"), { recursive: true });
console.log(`bundle ready in ${outDir} (lesson ${lessonId}, ${data.script?.steps?.length ?? "?"} steps, video: ${videoUrl || "none"})`);
console.log(`serve it over HTTP, e.g.: cd ${outDir} && python3 -m http.server 8903`);
