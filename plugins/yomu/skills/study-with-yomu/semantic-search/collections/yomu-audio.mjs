// Collection plugin: yomu-audio lessons (generated audio lessons).
// One lesson-level item per generated lesson, so a search hit leads straight
// to the lesson's audio/subtitles/video files.
// Scope (Monye, 2026-11-30): index 语法讲解, 对话, 复习串讲, 词汇复习, 听力练习.
// SKIP 文章朗读 (article text + sentences already indexed in the yomu
// collection), 跟读练习 and 听写练习 (their content is the archive sentences
// themselves, already indexed). The plugin enforces the scope by type, so an
// out-of-scope lesson is simply not extracted.
// Source: lesson records written by yomu-audio/build.mjs into
// ~/workspace/tools/yomu-audio/lessons/<basename>.lesson.json
// (env override YOMU_AUDIO_LESSONS_DIR). Incremental via the shared indexer.
import fs from "node:fs";
import path from "node:path";
import { homedir } from "node:os";

export const model = "Xenova/paraphrase-multilingual-MiniLM-L12-v2";
export const typeLabels = {
  "grammar-lesson": "语法讲解",
  "dialogue": "对话",
  "review-roundup": "复习串讲",
  "vocab-review": "词汇复习",
  "listening-practice": "听力练习",
};

const LESSONS_DIR = process.env.YOMU_AUDIO_LESSONS_DIR
  || path.join(homedir(), "workspace/tools/yomu-audio/lessons");

function materialSummary(lesson) {
  const m = lesson.material;
  if (!m) return "";
  if (typeof m === "string") return m;
  if (m.summary) return m.summary;
  const bits = [];
  if (m.sentences) bits.push(`${m.sentences.length} 句`);
  if (m.words) bits.push(`${m.words.length} 词`);
  if (m.turns) bits.push(`${m.turns.length} 轮对话`);
  if (m.questions) bits.push(`${m.questions.length} 题`);
  if (m.items) bits.push(`${m.items.length} 项`);
  if (m.examples) bits.push(`${m.examples.length} 例`);
  if (m.point) bits.push(`要点：${m.point}`);
  return bits.join("，");
}

function configText(cfg) {
  if (!cfg) return "";
  const parts = [];
  if (cfg.speed) parts.push(`语速 日${cfg.speed.ja ?? 1} 英${cfg.speed.en ?? 1} 中${cfg.speed.zh ?? 1}`);
  if (cfg.translation) parts.push(`翻译 ${cfg.translation.lang ?? "zh"}${cfg.translation.read_aloud ? " 朗读" : " 不朗读"}`);
  if (cfg.video) parts.push(cfg.video.enabled ? `视频 ${cfg.video.quality ?? ""} ${cfg.video.style ?? ""}` : "无视频");
  return parts.join("；");
}

export function extractItems() {
  if (!fs.existsSync(LESSONS_DIR)) return [];
  const files = fs.readdirSync(LESSONS_DIR).filter((f) => f.endsWith(".lesson.json"));
  const items = [];
  for (const f of files) {
    let lesson;
    try { lesson = JSON.parse(fs.readFileSync(path.join(LESSONS_DIR, f), "utf8")); }
    catch { continue; }
    if (!typeLabels[lesson.type]) continue; // out of scope (e.g. 文章朗读)
    const spoken = (lesson.timeline || lesson.segments || [])
      .map((s) => (s.translation ? `${s.text}\n${s.translation}` : s.text))
      .join("\n");
    const summary = materialSummary(lesson);
    const text = [
      lesson.title,
      `类型：${typeLabels[lesson.type]}`,
      summary ? `内容：${summary}` : "",
      spoken,
      configText(lesson.config) ? `配置：${configText(lesson.config)}` : "",
    ].filter(Boolean).join("\n");
    const fileList = Object.values(lesson.files || {}).filter(Boolean);
    items.push({
      id: `lesson:${lesson.basename}`,
      type: lesson.type,
      title: `${lesson.title}（${typeLabels[lesson.type]}）`,
      text,
      source: fileList.length ? fileList.join("\n") : lesson.basename,
      meta: {
        type: lesson.type,
        durationSec: lesson.durationSec ?? null,
        createdAt: lesson.createdAt ?? null,
        files: lesson.files ?? {},
        config: lesson.config ?? {},
      },
    });
  }
  return items;
}
