import React, { useCallback, useEffect, useRef, useState} from "react";
import { createRoot} from "react-dom/client";
import { Excalidraw} from "@excalidraw/excalidraw";
import "@excalidraw/excalidraw/index.css";

// Yomu interactive template v2 (s10 visual script).
//
// v2 changes over v1:
// - Play hides the top toolbar AND the bottom panel (slide away) and
// enables a touch lock: taps on the board do nothing (no word card, no
// seek, no pause). A tap anywhere surfaces the takeover button
// (floating); tapping it pauses, restores the toolbar and panel, and
// unlocks. Takeover is the ONLY exit during playback.
// - Ask UI is a floating input box at the bottom (input only, prefilled
// with the click question). No centered-popup ask dialog.
// - Answers come back as strict JSON drawcast scripts and are rendered as
// Drawcast on the target node as a NEW branch: the model's elements
// (an answer card near the target node, an arrow from the target) play
// as the branch's steps. While the answer streams, only a loading icon
// shows at the target node. On stream complete the JSON is validated;
// on failure it retries once with the error fed back; if it still
// fails, a "copy details" button appears and the question stays in the
// input for retry. Unvalidated elements are never rendered.
// - The DeepSeek request carries a context pack (full lesson script,
// current branch's prior Q&A/steps, click info, target node bbox,
// board size, visible elements) and hard rules (Japanese verbatim,
// furigana rule, element types, bounds). Each step carries say
// (display text, may contain Japanese) + saySafe (narration-safe, NO
// kana/kanji — the validator checks this) + ja.
// - Branches still live in localStorage (keyed by lesson) and export as
// JSON for the Yomu archive. The original branch is never modified.
// - The board is served from the bundle's /board/ subpath; the bundle
// root is the lesson list page (one sentence, three buttons: 对话 /
// 白板 / 视频). See src/list.html.
//
// Editing during playback is blocked by restoring the timeline's elements
// whenever onChange reports a change that is not the timeline's own feed.
// Takeover lifts the guard.

const DATA_URL = "./data/player-data.json";
const BOARD_W = 1920;
const BOARD_H = 1080;
const SYNC_MS = 66;

const STATUS_ZH = { known: "已掌握", learning: "学习中", encountered: "已遇见"};

// Branches: each branch step plays for a fixed length (no audio yet —
// the agent phase adds narration from saySafe + ja). Original branch
// steps are never changed.
const BRANCH_STEP_SECS = 10;
const LS_BRANCHES = (lessonId) => `yomu-template:branches:${lessonId}`;
const LS_KEY = "yomu-template:deepseek-key";
const DEEPSEEK_URL = "https://api.deepseek.com/chat/completions";
const DEEPSEEK_MODEL = "deepseek-chat";

const KANA_KANJI = /[\u3040-\u309f\u30a0-\u30ff\u4e00-\u9fff]/;
const ALLOWED_ELEMENT_TYPES = ["text", "rectangle", "ellipse", "arrow", "line"];
const MAX_ANSWER_STEPS = 8;
const MAX_ELEMENTS_PER_STEP = 12;

// System prompt for in-template DeepSeek answers. The model MUST output
// a strict JSON drawcast script — no prose, no markdown fences. The
// Japanese-verbatim rule is a hard rule: never romaji, never homophone
// substitutes. saySafe is the narration-safe version of the step text:
// it must not contain any hiragana, katakana or kanji (the validator
// enforces this), because the future narration voice cannot speak raw
// Japanese script — Japanese words are referenced by meaning, position
// or form instead.
const SYSTEM_PROMPT =
"你是一位日语老师，用中文回答。回答要教学，不要只做总结。\n" +
"你必须只输出一个 JSON 对象，不要输出任何其他文字、不要用 markdown 代码块包裹。JSON 结构：\n" +
'{"steps": [{"say": "显示文本（可含日文原文）", "saySafe": "旁白安全版（绝对不要含假名、片假名、汉字；日文词用意思、位置或拼读方式指代，例如 the word for world）", "ja": "这一步教的日语句子（有则填，没有填空字符串）", "elements": [{"id": "card", "type": "text|rectangle|ellipse|arrow|line", "x": 0, "y": 0, "width": 0, "height": 0, "text": "文字", "fontSize": 28, "points": [[0, 0], [0, 0]]}]}]}\n' +
"规则：\n" +
"- 日语永远用日语原文书写（例如 います、せいふ），绝对不要用罗马音或同音字代替原文（不要写 imasu 这类拼写）。\n" +
"- saySafe 里绝对不要出现假名、片假名、汉字。\n" +
"- 未掌握的词（状态为 学习中 或 已遇见）在板上要写成自己的行，并带上括号读音，例如 中（なか）。\n" +
"- elements 只允许 text / rectangle / ellipse / arrow / line；所有坐标必须在 1920x1080 白板内；答案卡放在目标节点附近，并用 arrow 从目标节点连到答案卡；不要和现有元素重叠。\n" +
"- steps 不超过 5 步，每步不超过 8 个元素；每步的 say 讲清一个点。";

// Sentences of a lesson, derived from the script: distinct ja values
// that are full sentences (end with 。/？/！). The lesson list page
// uses the same rule, so the two stay in sync.
function deriveSentences(script) {
const seen = new Set();
const out = [];
(script?.steps || []).forEach((s, i) => {
const ja = (s.ja || "").trim();
if (!ja || seen.has(ja)) return;
if (/[。？！]/.test(ja)) {
seen.add(ja);
out.push({ ja, step: i + 1});
}
});
return out;
}

function waitForPlayer(timeoutMs = 15000) {
return new Promise((resolve, reject) => {
const start = Date.now();
const check = () => {
if (window.drawcast) return resolve(window.drawcast);
if (Date.now() - start > timeoutMs) return reject(new Error("播放器没有加载出来（window.drawcast 不存在）"));
setTimeout(check, 100);
};
check();
});
}

const fmt = (t) => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, "0")}`;

function elBBox(el) {
if (typeof el.width === "number" && typeof el.height === "number") {
return { x: el.x, y: el.y, w: el.width, h: el.height};
}
const pts = el.points || [];
if (pts.length) {
const xs = pts.map((p) => el.x + p[0]);
const ys = pts.map((p) => el.y + p[1]);
const x0 = Math.min(...xs), x1 = Math.max(...xs);
const y0 = Math.min(...ys), y1 = Math.max(...ys);
return { x: x0, y: y0, w: Math.max(1, x1 - x0), h: Math.max(1, y1 - y0)};
}
return { x: el.x || 0, y: el.y || 0, w: 0, h: 0};
}

// When an element appears, in seconds from its step's start. A do op's
// `at` names the narration token the element is drawn on (e.g.
// "government"); the token's time comes from stepAudio. Returns null
// when the element appears at the step start (no `at`) or the token
// isn't found — the caller then falls back to a small offset.
function appearTime(script, stepAudio, stepIdx, elementId) {
const step = script?.steps?.[stepIdx];
if (!step) return null;
let at = null;
for (const op of step.do || []) {
const adds = Array.isArray(op.add) ? op.add : op.add ? [op.add] : [];
if (adds.some((el) => el.id === elementId)) { at = op.at; break; }
}
if (at == null || at === "") return null;
const firstWord = String(at).trim().split(/\s+/)[0].toLowerCase();
const tokens = stepAudio?.[stepIdx]?.tokens || [];
const idx = tokens.findIndex((tk) => String(tk.token || "").toLowerCase() === firstWord);
if (idx < 0) return null;
// The element is drawn once the token has been spoken — the next
// token's start (the token's end). Fall back to the token's own time.
const next = tokens[idx + 1];
return next ? next.t : tokens[idx].t;
}

// The first rectangle/ellipse in a step (the frame around the sentence,
// when there is one) — a usable anchor bbox when the target is a text
// element with no width/height of its own.
function firstBoxDef(script, stepIdx) {
const step = script?.steps?.[stepIdx];
if (!step) return null;
for (const op of step.do || []) {
const adds = Array.isArray(op.add) ? op.add : op.add ? [op.add] : [];
for (const el of adds) {
if ((el.type === "rectangle" || el.type === "ellipse") && typeof el.width === "number" && typeof el.height === "number") return el;
}
}
return null;
}

// Element definition from the script's do/add ops (source of truth for
// positions, used when there is no live hit element — e.g. the
// lesson-list deep link). Text elements have no width/height in the
// script, so only rectangle/ellipse defs carry a usable bbox.
function elementDefById(script, id) {
for (const s of script?.steps || []) {
for (const op of s.do || []) {
// A do op's `add` is one element object OR an array of them.
const adds = Array.isArray(op.add) ? op.add : op.add ? [op.add] : [];
for (const el of adds) {
if (el.id === id) return el;
}
}
}
return null;
}

function signature(els) {
return JSON.stringify(
els.map((e) => [
e.id,
Math.round(e.x || 0),
Math.round(e.y || 0),
Math.round(e.width || 0),
Math.round(e.height || 0),
e.opacity?? 100,
e.text?? e.label?? "",
(e.points || []).length,
]),
);
}

function questionFor(card) {
const first = card.entries?.[0];
const head = first
? `在 s10 板书第 ${card.step} 步里，「${first.lemma}」（${first.reading}，${first.meaning}，${STATUS_ZH[first.status] || first.status || ""}）是什么意思？能再讲讲吗？`
: `在 s10 板书第 ${card.step} 步里，画面上的「${card.label || "这里"}」是什么意思？`;
const lines = [head, "", "\u3010\u70b9\u51fb\u4fe1\u606f\u3011"];
lines.push(
typeof card.t === "number"
? `时间：第 ${card.t.toFixed(1)} 秒（${fmt(card.t)}）`
: "时间：—",
);
lines.push(
card.stepStart!= null && card.stepEnd!= null
? `步骤：第 ${card.step} 步（${card.stepStart.toFixed(1)}–${card.stepEnd.toFixed(1)} 秒）`
: `步骤：第 ${card.step} 步`,
);
lines.push(
`元素：${card.id || "?"} · ${card.type || "?"}${card.label? ` · 「${card.label}」`: ""}`,
);
lines.push(
card.entries?.length
? `词：${card.entries
.map(
(en) =>
`${en.lemma}${en.reading? `（${en.reading}）`: ""} ${en.meaning} · ${STATUS_ZH[en.status] || en.status || ""}`,
)
.join("；")}`
: "词：（这个图形没有对应的单词）",
);
if (card.say) lines.push(`这一步在讲：${card.say}`);
return lines.join("\n");
}

function sentenceQuestion(sentence, step) {
return `在 s10 板书第 ${step} 步里，「${sentence.ja}」这句话是什么意思？能再讲讲吗？\n\n\u3010\u70b9\u51fb\u4fe1\u606f\u3011\n步骤：第 ${step} 步\n句子：${sentence.ja}`;
}

// Validate a DeepSeek answer script. Returns {ok, errors, script}.
// Never render elements that fail this check.
function validateAnswerScript(raw) {
const errors = [];
let text = (raw || "").trim();
text = text.replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "").trim();
let obj = null;
try {
obj = JSON.parse(text);
} catch (e) {
return { ok: false, errors: ["不是有效的 JSON：" + String(e?.message || e)], script: null};
}
if (!obj || typeof obj!== "object" || Array.isArray(obj)) {
return { ok: false, errors: ["顶层必须是 JSON 对象"], script: null};
}
const steps = obj.steps;
if (!Array.isArray(steps) || steps.length === 0) {
return { ok: false, errors: ["steps 必须是非空数组"], script: null};
}
if (steps.length > MAX_ANSWER_STEPS) errors.push(`steps 最多 ${MAX_ANSWER_STEPS} 步`);
steps.forEach((s, i) => {
const n = i + 1;
if (!s || typeof s!== "object") {
errors.push(`第 ${n} 步不是对象`);
return;
}
if (typeof s.say!== "string" ||!s.say.trim()) errors.push(`第 ${n} 步缺少 say`);
if (typeof s.saySafe!== "string" ||!s.saySafe.trim()) errors.push(`第 ${n} 步缺少 saySafe`);
else if (KANA_KANJI.test(s.saySafe)) errors.push(`第 ${n} 步 saySafe 含有假名/汉字`);
if (typeof s.ja!== "string") errors.push(`第 ${n} 步 ja 必须是字符串`);
if (!Array.isArray(s.elements)) {
errors.push(`第 ${n} 步 elements 必须是数组`);
return;
}
if (s.elements.length > MAX_ELEMENTS_PER_STEP) errors.push(`第 ${n} 步 elements 最多 ${MAX_ELEMENTS_PER_STEP} 个`);
s.elements.forEach((e, j) => {
const m = j + 1;
if (!e || typeof e!== "object") {
errors.push(`第 ${n} 步第 ${m} 个元素不是对象`);
return;
}
if (!ALLOWED_ELEMENT_TYPES.includes(e.type)) {
errors.push(`第 ${n} 步第 ${m} 个元素类型不允许：${e.type}`);
return;
}
if (typeof e.x!== "number" || typeof e.y!== "number" ||!isFinite(e.x) ||!isFinite(e.y)) {
errors.push(`第 ${n} 步第 ${m} 个元素缺少坐标`);
return;
}
if (e.x < 0 || e.x > BOARD_W || e.y < 0 || e.y > BOARD_H) errors.push(`第 ${n} 步第 ${m} 个元素坐标出界`);
if (e.type === "text" || e.type === "rectangle" || e.type === "ellipse") {
if (typeof e.width!== "number" || typeof e.height!== "number" || e.width <= 0 || e.height <= 0) {
errors.push(`第 ${n} 步第 ${m} 个元素缺少宽高`);
} else if (e.x + e.width > BOARD_W || e.y + e.height > BOARD_H) {
errors.push(`第 ${n} 步第 ${m} 个元素超出白板`);
}
if (e.type === "text" && (typeof e.text!== "string" ||!e.text.trim())) {
errors.push(`第 ${n} 步第 ${m} 个文本元素缺少 text`);
}
}
if (e.type === "arrow" || e.type === "line") {
if (
!Array.isArray(e.points) ||
e.points.length < 2 ||
!e.points.every((p) => Array.isArray(p) && p.length === 2 && p.every((v) => typeof v === "number" && isFinite(v)))
) {
errors.push(`第 ${n} 步第 ${m} 个箭头缺少 points`);
}
}
});
});
return errors.length? { ok: false, errors, script: null}: { ok: true, errors: [], script: obj};
}

// Canned mock answers for testing (no real key needed).
// dsMock=1: a valid JSON script about 世界 (answer card below b2, with
// an explicit arrow; step 2 has no arrow, so the template adds the
// connector — both paths are exercised).
// dsMock=bad: a JSON whose saySafe contains kana, so validation fails
// (exercises retry-once + copy-details).
const MOCK_GOOD_JSON = JSON.stringify({
steps: [
{
say: "「世界」读作 せかい，意思是“世界”。它是一个名词，表示地球上所有的国家和地区。",
saySafe: "The word for world is read se-ka-i. It is a noun for all the countries and places on Earth.",
ja: "世界の国々",
elements: [
{ id: "card", type: "rectangle", x: 365, y: 480, width: 560, height: 260, backgroundColor: "#fff9db"},
{ id: "title", type: "text", x: 390, y: 505, width: 510, height: 50, text: "世界（せかい）", fontSize: 36},
{ id: "body", type: "text", x: 390, y: 565, width: 510, height: 140, text: "意思是“世界”，地球上所有的国家和地区", fontSize: 28},
{ id: "link", type: "arrow", x: 480, y: 370, points: [[0, 0], [0, 110]]},
],
},
{
say: "「世界の国々」就是“世界各国”，の 把两个名词连起来。",
saySafe: "The phrase for the countries of the world joins the two nouns with the particle no.",
ja: "",
elements: [
{ id: "card2", type: "rectangle", x: 985, y: 480, width: 560, height: 200, backgroundColor: "#fff9db"},
{ id: "body2", type: "text", x: 1010, y: 510, width: 510, height: 140, text: "世界の国々（くにぐに）= 世界各国", fontSize: 28},
],
},
],
});
const MOCK_BAD_JSON = JSON.stringify({
steps: [
{
say: "世界的意思是“世界”。",
saySafe: "The word せかい means world.",
ja: "",
elements: [{ id: "c", type: "rectangle", x: 100, y: 100, width: 200, height: 100}],
},
],
});

// Stream a DeepSeek chat completion, calling onToken per content chunk.
// With?dsMock=1 in the URL, returns the canned valid JSON stream;
//?dsMock=bad returns a canned invalid one (test only — the real-key
// test happens on the phone).
async function streamDeepSeek({ key, messages, signal, onToken}) {
const mock = new URLSearchParams(window.location.search).get("dsMock");
if (mock === "1" || mock === "bad") {
const full = mock === "bad"? MOCK_BAD_JSON: MOCK_GOOD_JSON;
for (let i = 0; i < full.length; i += 200) {
if (signal?.aborted) throw new DOMException("aborted", "AbortError");
await new Promise((r) => setTimeout(r, 100));
onToken(full.slice(i, i + 200));
}
return;
}
const res = await fetch(DEEPSEEK_URL, {
method: "POST",
headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json"},
body: JSON.stringify({ model: DEEPSEEK_MODEL, stream: true, messages}),
signal,
});
if (!res.ok) {
let detail = "";
try {
detail = (await res.json())?.error?.message || "";
} catch {}
throw new Error(`DeepSeek 请求失败（HTTP ${res.status}）${detail? `：${detail}`: ""}`);
}
const reader = res.body.getReader();
const decoder = new TextDecoder();
let buf = "";
for (;;) {
const { done, value} = await reader.read();
if (done) break;
buf += decoder.decode(value, { stream: true});
const parts = buf.split("\n\n");
buf = parts.pop();
for (const p of parts) {
const line = p.trim();
if (!line.startsWith("data:")) continue;
const d = line.slice(5).trim();
if (d === "[DONE]") return;
try {
const c = JSON.parse(d)?.choices?.[0]?.delta?.content;
if (c) onToken(c);
} catch {}
}
}
}

// Normalize one model-provided element into a full Excalidraw element.
// Model element ids are namespaced per branch+step so they can never
// collide with the original script's ids (which the wordIndex uses).
function normalizeBranchElement(e, branchId, idx) {
const base = {
angle: 0,
strokeColor: "#1e1e1e",
backgroundColor: "transparent",
fillStyle: "solid",
strokeWidth: 2,
strokeStyle: "solid",
roughness: 1,
opacity: 100,
groupIds: [],
frameId: null,
roundness: null,
seed: 1,
version: 1,
versionNonce: 1,
isDeleted: false,
boundElements: null,
updated: 1,
link: null,
locked: false,
};
const id = `br-${branchId}-s${idx}-${e.id || "el"}`;
if (e.type === "text") {
return {
...base,
id,
type: "text",
x: e.x,
y: e.y,
width: e.width,
height: e.height,
text: e.text,
originalText: e.text,
fontSize: e.fontSize || 32,
fontFamily: 5,
textAlign: "left",
verticalAlign: "top",
lineHeight: 1.25,
containerId: null,
};
}
if (e.type === "rectangle" || e.type === "ellipse") {
return {
...base,
id,
type: e.type,
x: e.x,
y: e.y,
width: e.width,
height: e.height,
backgroundColor: e.backgroundColor || "#fff9db",
roundness: e.type === "rectangle"? { type: 3}: null,
};
}
if (e.type === "arrow" || e.type === "line") {
const pts = e.points || [[0, 0], [100, 0]];
const xs = pts.map((p) => p[0]);
const ys = pts.map((p) => p[1]);
return {
...base,
id,
type: e.type,
x: e.x,
y: e.y,
width: Math.max(1, Math.max(...xs) - Math.min(...xs)),
height: Math.max(0, Math.max(...ys) - Math.min(...ys)),
points: pts,
strokeColor: e.strokeColor || "#1971c2",
startBinding: null,
endBinding: null,
startArrowhead: e.type === "arrow"? "arrow": null,
endArrowhead: e.type === "arrow"? "arrow": null,
};
}
return null;
}

// Connector arrow from the target node's bbox edge to the answer card's
// bbox edge. Added only when the step provides no arrow/line itself, so
// the answer is always visibly linked to the node it answers.
function connectorArrow(targetBBox, cardEl, branchId, idx) {
if (!targetBBox ||!cardEl) return null;
const tb = targetBBox;
const tcx = tb.x + tb.w / 2;
const tcy = tb.y + tb.h / 2;
const ccx = cardEl.x + cardEl.width / 2;
const ccy = cardEl.y + cardEl.height / 2;
let x1, y1, x2, y2;
if (ccx > tb.x + tb.w) {
x1 = tb.x + tb.w;
y1 = tcy;
x2 = cardEl.x;
y2 = ccy;
} else if (ccx < tb.x) {
x1 = tb.x;
y1 = tcy;
x2 = cardEl.x + cardEl.width;
y2 = ccy;
} else if (ccy > tb.y + tb.h) {
x1 = tcx;
y1 = tb.y + tb.h;
x2 = ccx;
y2 = cardEl.y;
} else if (ccy < tb.y) {
x1 = tcx;
y1 = tb.y;
x2 = ccx;
y2 = cardEl.y + cardEl.height;
} else {
return null;
}
return {
angle: 0,
strokeColor: "#1971c2",
backgroundColor: "transparent",
fillStyle: "solid",
strokeWidth: 2,
strokeStyle: "solid",
roughness: 1,
opacity: 100,
groupIds: [],
frameId: null,
roundness: null,
seed: 1,
version: 1,
versionNonce: 1,
isDeleted: false,
boundElements: null,
updated: 1,
link: null,
locked: false,
id: `br-${branchId}-s${idx}-connector`,
type: "arrow",
x: x1,
y: y1,
width: Math.abs(x2 - x1),
height: Math.abs(y2 - y1),
points: [[0, 0], [x2 - x1, y2 - y1]],
startBinding: null,
endBinding: null,
startArrowhead: null,
endArrowhead: "arrow",
};
}

// Elements shown while the playhead is inside a branch step: the
// model's own elements (normalized), a tag line, and a connector arrow
// from the target node when the step has none. Steps with no elements
// fall back to a template-generated text element with the step's say
// (template-owned, so it needs no validation).
function branchSceneElements(branch, idx, step) {
const base = {
angle: 0,
strokeColor: "#1e1e1e",
backgroundColor: "transparent",
fillStyle: "solid",
strokeWidth: 2,
strokeStyle: "solid",
roughness: 1,
opacity: 100,
groupIds: [],
frameId: null,
roundness: null,
seed: 1,
version: 1,
versionNonce: 1,
isDeleted: false,
boundElements: null,
updated: 1,
link: null,
locked: false,
};
const tag = `分支 · ${branch.name}（第 ${idx + 1}/${branch.steps.length} 步）`;
const els = [
{
...base,
id: `branch-${branch.id}-s${idx}-tag`,
type: "text",
x: 120,
y: 60,
width: 900,
height: 40,
text: tag,
originalText: tag,
fontSize: 24,
fontFamily: 5,
textAlign: "left",
verticalAlign: "top",
lineHeight: 1.25,
containerId: null,
},
];
const stepEls = (step.elements || [])
.map((e) => normalizeBranchElement(e, branch.id, idx))
.filter(Boolean);
els.push(...stepEls);
if (!stepEls.length) {
const text = step.ja? `${step.say}\n${step.ja}`: step.say;
els.push({
...base,
id: `branch-${branch.id}-s${idx}-text`,
type: "text",
x: 120,
y: 300,
width: 1680,
height: 400,
text,
originalText: text,
fontSize: 36,
fontFamily: 5,
textAlign: "left",
verticalAlign: "top",
lineHeight: 1.25,
containerId: null,
});
}
if (branch.targetBBox &&!stepEls.some((e) => e.type === "arrow" || e.type === "line")) {
const card = stepEls.find((e) => e.type === "rectangle" || e.type === "ellipse") || stepEls[0];
const arrow = connectorArrow(branch.targetBBox, card, branch.id, idx);
if (arrow) els.push(arrow);
}
return els;
}

// Copy with a textarea fallback for browsers where clipboard.writeText
// is unavailable (permissions, no user activation, older webviews).
async function copyText(text) {
try {
await navigator.clipboard.writeText(text);
return true;
} catch {
try {
const ta = document.createElement("textarea");
ta.value = text;
document.body.appendChild(ta);
ta.select();
document.execCommand("copy");
ta.remove();
return true;
} catch {
return false;
}
}
}

function App() {
const [status, setStatus] = useState("loading"); // loading | ready | error
const [error, setError] = useState("");
const [data, setData] = useState(null);
const [schedule, setSchedule] = useState(null);
const [initialElements, setInitialElements] = useState(null);
const [playing, setPlaying] = useState(false);
const [touchLocked, setTouchLocked] = useState(false);
const [showTakeoverFab, setShowTakeoverFab] = useState(false);
const [currentStep, setCurrentStep] = useState(0);
const [inspector, setInspector] = useState(null);
const [takeover, setTakeover] = useState(false);
const [copied, setCopied] = useState(false);
const [branches, setBranches] = useState([]);
const [activeBranchId, setActiveBranchId] = useState("");
const [askOpen, setAskOpen] = useState(false);
const [askQuestion, setAskQuestion] = useState("");
const [asking, setAsking] = useState(false);
const [askError, setAskError] = useState("");
const [askRetries, setAskRetries] = useState(0);
const [askCopyDetails, setAskCopyDetails] = useState("");
const [askTarget, setAskTarget] = useState(null);
const [askSpinnerPos, setAskSpinnerPos] = useState(null);
const [settingsOpen, setSettingsOpen] = useState(false);
const [apiKey, setApiKey] = useState("");
const [branchMsg, setBranchMsg] = useState("");

const seekRef = useRef(null);
const timeRef = useRef(null);
const clockRef = useRef({ anchor: null, offset: 0});
const audioRef = useRef({ en: [], ja: []});
const stepRef = useRef(0);
const playingRef = useRef(false);
const touchLockedRef = useRef(false);
const takeoverRef = useRef(false);
const askingRef = useRef(false);
const dataRef = useRef(null);
const scheduleRef = useRef(null);
const rafRef = useRef(0);
const loopBeatRef = useRef(0);
const excalApiRef = useRef(null);
const lastFedSigRef = useRef("");
const lastFedElementsRef = useRef(null);
const lastSyncRef = useRef(0);
const pauseTRef = useRef(0);
const editedRef = useRef(null);
const inspectorRef = useRef(null);
const lastHitRef = useRef(null);
const branchesRef = useRef([]);
const activeBranchRef = useRef("");
const askAbortRef = useRef(null);
const askTargetRef = useRef(null);
const testStateRef = useRef({});
const lessonIdRef = useRef("lesson");

const now = useCallback(() => {
const c = clockRef.current;
if (c.anchor === null) return c.offset;
return c.offset + (performance.now() - c.anchor) / 1000;
}, []);

const pauseAllAudio = useCallback(() => {
for (const a of [...audioRef.current.en,...audioRef.current.ja]) {
if (a &&!a.paused) a.pause();
}
}, []);

// One place that owns the playing state: playing on also locks touch
// and hides the toolbar + bottom panel (CSS.wrap.playing); playing
// off unlocks and restores them. Takeover is the only exit while
// playing, so nothing else calls this with true.
const setPlayingState = useCallback((v) => {
playingRef.current = v;
setPlaying(v);
touchLockedRef.current = v;
setTouchLocked(v);
setShowTakeoverFab(false);
}, []);

const syncAudio = useCallback((t) => {
const s = scheduleRef.current, d = dataRef.current;
if (!s ||!d) return;
d.enAudio.forEach((en, i) => {
const a = audioRef.current.en[i];
if (!a ||!en) return;
const start = s.stepStarts[i], end = start + en.duration;
if (t >= start && t < end) {
const off = t - start;
if (a.paused) {
if (Math.abs(a.currentTime - off) > 0.6) {
a.currentTime = Math.min(off, Math.max(0, en.duration - 0.05));
}
a.play().catch(() => {});
} else if (Math.abs(a.currentTime - off) > 0.6) {
a.currentTime = off;
}
} else if (!a.paused) {
a.pause();
}
});
d.jaAudio.forEach((ja) => {
const i = ja.step - 1;
const a = audioRef.current.ja[i];
if (!a) return;
const en = d.enAudio[i];
const start = s.stepStarts[i] + (en? en.duration: 0) + 0.35;
const end = start + ja.duration;
if (t >= start && t < end) {
const off = t - start;
if (a.paused) {
if (Math.abs(a.currentTime - off) > 0.6) {
a.currentTime = Math.min(off, Math.max(0, ja.duration - 0.05));
}
a.play().catch(() => {});
} else if (Math.abs(a.currentTime - off) > 0.6) {
a.currentTime = off;
}
} else if (!a.paused) {
a.pause();
}
});
}, []);

const stepAt = useCallback((t) => {
const s = scheduleRef.current;
if (!s) return 0;
let idx = 0;
for (let i = 0; i < s.stepStarts.length; i++) {
if (t >= s.stepStarts[i]) idx = i;
}
return idx;
}, []);

// Extended timeline: the original steps plus the active branch's steps
// appended after the original duration. The original branch is never
// modified — switching branches only changes which extra steps are
// appended. Refs (not state) so the playback loop always sees the
// current branch without re-subscribing.
const activeBranch = useCallback(() => {
const id = activeBranchRef.current;
return branchesRef.current.find((b) => b.id === id) || null;
}, []);
const extSteps = useCallback(() => {
const d = dataRef.current;
if (!d) return [];
const br = activeBranch();
return br? [...d.script.steps,...br.steps]: d.script.steps;
}, [activeBranch]);
const extStepStarts = useCallback(() => {
const s = scheduleRef.current;
if (!s) return [];
const br = activeBranch();
const starts = [...s.stepStarts];
if (br) {
let t = s.duration;
for (let i = 0; i < br.steps.length; i++) {
starts.push(t);
t += BRANCH_STEP_SECS;
}
}
return starts;
}, [activeBranch]);
const extDuration = useCallback(() => {
const s = scheduleRef.current;
if (!s) return 0;
const br = activeBranch();
return s.duration + (br? br.steps.length * BRANCH_STEP_SECS: 0);
}, [activeBranch]);
const extStepAt = useCallback(
(t) => {
const starts = extStepStarts();
let idx = 0;
for (let i = 0; i < starts.length; i++) if (t >= starts[i]) idx = i;
return idx;
},
[extStepStarts],
);

const syncElements = useCallback(
(t, force) => {
const api = excalApiRef.current;
if (!api || takeoverRef.current) return;
const br = activeBranch();
const origDur = scheduleRef.current?.duration?? 0;
if (br && t >= origDur - 0.01) {
const idx = Math.min(br.steps.length - 1, Math.floor((t - origDur) / BRANCH_STEP_SECS));
const els = branchSceneElements(br, idx, br.steps[idx]);
const sig = signature(els);
if (!force && sig === lastFedSigRef.current) return;
try {
api.updateScene({ elements: els});
} catch (e) {
window.__boardErrors?.push("updateScene: " + String(e?.message || e));
return;
}
lastFedSigRef.current = sig;
lastFedElementsRef.current = els;
return;
}
let els;
try {
els = window.drawcast.elements(t);
} catch (e) {
window.__boardErrors?.push("elements: " + String(e?.message || e));
return;
}
const sig = signature(els);
if (!force && sig === lastFedSigRef.current) return;
try {
api.updateScene({ elements: els});
} catch (e) {
window.__boardErrors?.push("updateScene: " + String(e?.message || e));
return;
}
lastFedSigRef.current = sig;
lastFedElementsRef.current = els;
}, []);

// Keep the test hook's state-derived values fresh (the __boardTest
// object is created once, so it reads them through this ref).
useEffect(() => {
testStateRef.current = {
showTakeoverFab,
askRetries,
askError,
askCopyDetails: !!askCopyDetails,
askSpinnerPos: !!askSpinnerPos,
};
});

// Load data, prepare the player page, build the schedule.
useEffect(() => {
(async () => {
try {
const res = await fetch(DATA_URL);
if (!res.ok) throw new Error(`读不到 ${DATA_URL}（HTTP ${res.status}）`);
const d = await res.json();
dataRef.current = d;
setData(d);
const player = await waitForPlayer();
await player.prepare({ script: d.script, images: {}, math: {}, output: d.output});
const sch = await player.load(d.stepAudio);
scheduleRef.current = sch;
setSchedule(sch);
audioRef.current.en = d.enAudio.map((en) =>
en? Object.assign(new Audio(en.url), { preload: "auto"}): null,
);
audioRef.current.ja = d.jaAudio.reduce((acc, ja) => {
acc[ja.step - 1] = Object.assign(new Audio(ja.url), { preload: "auto"});
return acc;
}, []);
setInitialElements(player.elements(0));
setStatus("ready");
// Lesson identity + saved branches (localStorage, this device only)
// + the DeepSeek key (localStorage, this device only, never in a file).
lessonIdRef.current = d.title || "lesson";
try {
const saved = JSON.parse(localStorage.getItem(LS_BRANCHES(lessonIdRef.current)) || "[]");
if (Array.isArray(saved)) {
// v1 branches have text-only steps (no elements/saySafe);
// normalize so they still play (template-generated text).
const norm = saved.map((b) => ({
...b,
steps: (b.steps || []).map((s) => ({
say: s.say || "",
saySafe: s.saySafe || "",
ja: s.ja || "",
elements: Array.isArray(s.elements)? s.elements: [],
})),
}));
branchesRef.current = norm;
setBranches(norm);
}
} catch {}
try {
setApiKey(localStorage.getItem(LS_KEY) || "");
} catch {}
window.__boardErrors = [];
window.__boardTest = {
getState: () => ({
t: now(),
playing: playingRef.current,
touchLocked: touchLockedRef.current,
showTakeoverFab: testStateRef.current.showTakeoverFab,
takeover: takeoverRef.current,
step: stepRef.current + 1,
duration: scheduleRef.current?.duration,
stepStarts: scheduleRef.current?.stepStarts,
loopBeatMsAgo: Math.round(performance.now() - loopBeatRef.current),
errors: window.__boardErrors,
lastHit: lastHitRef.current,
inspectorId: inspectorRef.current?.id?? null,
branches: branchesRef.current.length,
activeBranchId: activeBranchRef.current,
extDuration: extDuration(),
extSteps: extSteps().length,
lastFed: (lastFedElementsRef.current || []).map((e) => e.id),
asking: askingRef.current,
askRetries: testStateRef.current.askRetries,
askError: testStateRef.current.askError,
askCopyDetails: testStateRef.current.askCopyDetails,
askTargetId: askTargetRef.current?.id?? null,
loadingIcon: askingRef.current && testStateRef.current.askSpinnerPos,
lastBranchSteps: (activeBranch()?.steps || []).map((s) => ({
say: s.say,
saySafe: s.saySafe,
ja: s.ja,
elements: (s.elements || []).length,
})),
sentences: deriveSentences(dataRef.current?.script),
audio: {
en: audioRef.current.en.map((a) =>
a
? { paused: a.paused, currentTime: +a.currentTime.toFixed(2), readyState: a.readyState, seeking: a.seeking}
: null,
),
ja: audioRef.current.ja.map((a) =>
a
? { paused: a.paused, currentTime: +a.currentTime.toFixed(2), readyState: a.readyState, seeking: a.seeking}
: null,
),
},
}),
// Viewport coords of an element's centre, for the smoke test.
// For arrows/lines the bbox centre may sit off the stroke (bent
// arrows), so use the midpoint of the longest segment instead.
elementScreen: (id) => {
const api = excalApiRef.current;
if (!api) return null;
const els = lastFedElementsRef.current || [];
const el = els.find((e) => e.id === id);
if (!el) return null;
const st = api.getAppState();
const rect = document.querySelector(".excal-wrap")?.getBoundingClientRect();
if (!rect) return null;
// appState.zoom is { value} in this Excalidraw version.
const zoom = typeof st.zoom === "object"? st.zoom.value: st.zoom;
let cx, cy;
const pts = el.points || [];
if (el.type === "arrow" || el.type === "line") {
let best = null, bestLen = -1;
for (let i = 0; i + 1 < pts.length; i++) {
const dx = pts[i + 1][0] - pts[i][0], dy = pts[i + 1][1] - pts[i][1];
const len = dx * dx + dy * dy;
if (len > bestLen) { bestLen = len; best = i;}
}
if (best!== null) {
cx = el.x + (pts[best][0] + pts[best + 1][0]) / 2;
cy = el.y + (pts[best][1] + pts[best + 1][1]) / 2;
}
}
if (cx === undefined) {
const b = elBBox(el);
cx = b.x + b.w / 2;
cy = b.y + b.h / 2;
}
return {
x: Math.round((cx + st.scrollX) * zoom + rect.left),
y: Math.round((cy + st.scrollY) * zoom + rect.top),
};
},
// Scene coords -> viewport coords, for probes.
sceneToScreen: (sx, sy) => {
const api = excalApiRef.current;
if (!api) return null;
const st = api.getAppState();
const rect = document.querySelector(".excal-wrap")?.getBoundingClientRect();
if (!rect) return null;
const zoom = typeof st.zoom === "object"? st.zoom.value: st.zoom;
return {
x: Math.round((sx + st.scrollX) * zoom + rect.left),
y: Math.round((sy + st.scrollY) * zoom + rect.top),
};
},
// Raw Excalidraw view state, for transform probes.
appState: () => {
const api = excalApiRef.current;
if (!api) return null;
const st = api.getAppState();
const rect = document.querySelector(".excal-wrap")?.getBoundingClientRect();
return {
scrollX: st.scrollX,
scrollY: st.scrollY,
zoom: typeof st.zoom === "object"? st.zoom.value: st.zoom,
rect: rect? { left: rect.left, top: rect.top, width: rect.width, height: rect.height}: null,
};
},
};
} catch (e) {
setError(String(e?.message || e));
setStatus("error");
}
})();
}, []);

// Fit the whole 1920x1080 board into the container, deterministically.
// (scrollToContent is a race: it fits only the elements present when it
// runs, and the API callback may fire after a one-shot timeout — across
// runs it produced zoom 1, zoom ~0.19, and different offsets. So compute
// the fit from the known canvas size and set it explicitly, retrying
// until the read-back matches.)
const fitBoard = useCallback(() => {
const api = excalApiRef.current;
const rect = document.querySelector(".excal-wrap")?.getBoundingClientRect();
if (!api ||!rect) return false;
const z = Math.min(rect.width / BOARD_W, rect.height / BOARD_H);
// Excalidraw's canvas transform is screen = zoom * (scene + scroll)
// (scroll is in scene units, applied before the scale) — so to centre
// the board, scroll = (container - board*zoom) / (2*zoom).
const sx = (rect.width - BOARD_W * z) / (2 * z);
const sy = (rect.height - BOARD_H * z) / (2 * z);
try {
api.updateScene({ appState: { zoom: { value: z}, scrollX: sx, scrollY: sy}});
} catch {
return false;
}
return true;
}, []);

useEffect(() => {
if (status!== "ready" ||!initialElements) return;
// The API callback fires when the editor mounts; fit then, and retry a
// few times until the view read-back matches (the editor initialises
// asynchronously, so a single call may not stick).
const wanted = () => {
const rect = document.querySelector(".excal-wrap")?.getBoundingClientRect();
if (!rect) return null;
return Math.min(rect.width / BOARD_W, rect.height / BOARD_H);
};
const timers = [];
const tryFit = () => {
if (!fitBoard()) return;
const z = wanted();
const got = excalApiRef.current?.getAppState()?.zoom;
const gv = typeof got === "object"? got?.value: got;
if (z!== null && gv!== undefined && Math.abs(gv - z) > 0.01) {
// Not applied yet — try again shortly.
timers.push(setTimeout(tryFit, 400));
}
};
timers.push(setTimeout(tryFit, 150));
timers.push(setTimeout(tryFit, 700));
timers.push(setTimeout(tryFit, 1600));
return () => timers.forEach(clearTimeout);
}, [status, initialElements, fitBoard]);

// Screen rotation / window resize: re-fit the 1920x1080 board.
useEffect(() => {
if (status!== "ready") return;
const onResize = () => fitBoard();
window.addEventListener("resize", onResize);
window.addEventListener("orientationchange", onResize);
return () => {
window.removeEventListener("resize", onResize);
window.removeEventListener("orientationchange", onResize);
};
}, [status, fitBoard]);

// Playing changes the layout (toolbar + bottom panel slide away, the
// board grows) — re-fit a few times across the CSS transition.
useEffect(() => {
if (status!== "ready") return;
const timers = [setTimeout(fitBoard, 50), setTimeout(fitBoard, 200), setTimeout(fitBoard, 450)];
return () => timers.forEach(clearTimeout);
}, [playing, status, fitBoard]);

// Lesson-list deep link:?sentence=N (&ask=1) seeks to the sentence's
// step, selects its first word element as the ask target, and opens
// the ask input prefilled with a sentence question.
useEffect(() => {
if (status !== "ready" || !data) return;
const q = new URLSearchParams(window.location.search);
const sIdx = q.get("sentence");
if (sIdx === null) return;
const sentences = deriveSentences(data.script);
const sent = sentences[parseInt(sIdx, 10)];
if (!sent) return;
const starts = scheduleRef.current?.stepStarts || [];
const stepStart = starts[sent.step - 1] ?? 0;
if (q.get("ask") === "1") {
const entries = Object.values(data.wordIndex || {}).filter((e) => e.step === sent.step);
// Prefer an entry that carries word entries (the sentence text
// itself); among those, prefer one with a usable box.
const withWords = entries.filter((e) => (e.entries || []).length > 0);
const pool = withWords.length ? withWords : entries;
const withBox = pool.find((e) => {
const def = elementDefById(data.script, e.id);
return def && typeof def.width === "number" && typeof def.height === "number";
});
const pick = withBox || pool[0];
if (pick) {
// Seek to just after the target element is drawn (its `at` token),
// so the sentence is actually on the board when the user lands —
// elements are drawn in sync with the narration, and the board is
// empty at the step start.
const appear = appearTime(data.script, data.stepAudio, sent.step - 1, pick.id);
const t = stepStart + (appear != null ? appear + 0.5 : 1.0);
seekTo(t);
const def = elementDefById(data.script, pick.id);
const box = firstBoxDef(data.script, sent.step - 1);
const bbox =
def && typeof def.width === "number"
? { x: def.x, y: def.y, w: def.width, h: def.height }
: box
? { x: box.x, y: box.y, w: box.width, h: box.height }
: { x: 660, y: 400, w: 600, h: 200 };
const card = {
...pick,
id: pick.id,
type: pick.type || "",
t,
stepStart,
stepEnd: starts[sent.step] ?? null,
bbox,
};
inspectorRef.current = card;
setInspector(card);
setAskQuestion(sentenceQuestion(sent, sent.step));
setAskOpen(true);
return;
}
}
seekTo(stepStart);
// eslint-disable-next-line react-hooks/exhaustive-deps
}, [status, data]);

// The playback loop: wall-clock time drives the timeline; the live board
// follows via updateScene; audio follows the schedule.
useEffect(() => {
if (status!== "ready") return;
let alive = true;
const loop = () => {
if (!alive) return;
try {
const dur = extDuration();
let t = now();
if (playingRef.current && t >= dur) {
clockRef.current = { anchor: null, offset: dur};
setPlayingState(false);
pauseAllAudio();
t = dur;
}
const tt = Math.min(t, dur);
if (performance.now() - lastSyncRef.current >= SYNC_MS) {
lastSyncRef.current = performance.now();
syncElements(tt, false);
}
const s = extStepAt(tt);
if (s!== stepRef.current) {
stepRef.current = s;
setCurrentStep(s);
}
if (playingRef.current) syncAudio(tt);
if (seekRef.current) seekRef.current.value = String(tt);
if (timeRef.current) timeRef.current.textContent = `${fmt(tt)} / ${fmt(dur)}`;
loopBeatRef.current = performance.now();
} catch (e) {
window.__boardErrors.push(String(e?.message || e));
}
if (alive) rafRef.current = requestAnimationFrame(loop);
};
rafRef.current = requestAnimationFrame(loop);
return () => {
alive = false;
cancelAnimationFrame(rafRef.current);
};
}, [status, now, extStepAt, extDuration, syncAudio, pauseAllAudio, syncElements, setPlayingState]);

const togglePlay = () => {
if (!scheduleRef.current) return;
if (askingRef.current || takeoverRef.current) return;
const dur = scheduleRef.current.duration;
if (playingRef.current) {
clockRef.current = { anchor: null, offset: now()};
setPlayingState(false);
pauseAllAudio();
} else {
let t = now();
if (t >= dur - 0.05) t = 0;
clockRef.current = { anchor: performance.now(), offset: t};
setPlayingState(true);
syncAudio(now()); // inside the tap, so playback is allowed
}
};

const seekTo = (t) => {
const dur = extDuration();
t = Math.max(0, Math.min(dur, t));
const wasPlaying = playingRef.current;
clockRef.current = wasPlaying? { anchor: performance.now(), offset: t}: { anchor: null, offset: t};
pauseAllAudio();
syncElements(t, true);
if (wasPlaying) syncAudio(t);
};

// Clicks come from Excalidraw's own hit test (onPointerDown).
// While the touch lock is on (playing), a tap does nothing except
// surface the takeover button — no word card, no seek, no pause.
const onBoardPointerDown = (_tool, st) => {
if (touchLockedRef.current && playingRef.current) {
setShowTakeoverFab(true);
return;
}
const id = st.hit?.element?.id?? null;
lastHitRef.current = id;
if (!id) {
inspectorRef.current = null;
setInspector(null);
return;
}
const t = now();
const sch = scheduleRef.current;
const si = stepRef.current;
const ctx = {
t,
stepStart: sch?.stepStarts?.[si]?? null,
stepEnd: sch?.stepEnds?.[si]?? null,
bbox: elBBox(st.hit.element),
};
const entry = dataRef.current?.wordIndex?.[id];
if (!entry) {
inspectorRef.current = {
id,
step: si + 1,
label: st.hit.element?.text?? st.hit.element?.label?? "",
entries: [],
say: dataRef.current?.script.steps[si]?.say?? "",
type: st.hit.element?.type?? "",
...ctx,
};
setInspector(inspectorRef.current);
return;
}
inspectorRef.current = {
...entry,
id: entry.id || id,
type: entry.type || st.hit.element?.type || "",
...ctx,
};
setInspector(inspectorRef.current);
};

// During playback the timeline owns the elements: any change that is not
// the timeline's own feed is a user edit, and the timeline puts its own
// elements back. In takeover the user's edits are kept (in editedRef).
const onBoardChange = (elements, _appState, files) => {
if (takeoverRef.current) {
editedRef.current = { t: pauseTRef.current, elements, appState: _appState, files};
return;
}
const sig = signature(elements);
if (sig!== lastFedSigRef.current) {
const back = lastFedElementsRef.current;
if (back) {
try {
excalApiRef.current?.updateScene({ elements: back});
} catch {}
}
}
if (inspectorRef.current &&!elements.some((e) => e.id === inspectorRef.current.id)) {
inspectorRef.current = null;
setInspector(null);
}
};

const copyQuestion = async () => {
if (!inspector) return;
const q = questionFor(inspector);
try {
await navigator.clipboard.writeText(q);
} catch {
const ta = document.createElement("textarea");
ta.value = q;
document.body.appendChild(ta);
ta.select();
document.execCommand("copy");
ta.remove();
}
setCopied(true);
setTimeout(() => setCopied(false), 2000);
};

// Ask input: prefill the question from the selected card, if any.
const openAsk = () => {
if (playingRef.current) {
clockRef.current = { anchor: null, offset: now()};
setPlayingState(false);
pauseAllAudio();
}
if (inspector) setAskQuestion(questionFor(inspector));
setAskError("");
setAskCopyDetails("");
setAskOpen(true);
};

const closeAsk = () => {
if (askingRef.current) stopAsk();
setAskOpen(false);
};

// The context pack: everything DeepSeek needs to answer with the
// lesson in mind — full lesson script, the current branch's prior
// Q&A/steps, click info, target node bbox, board size, and the
// elements visible on the board right now (so it avoids overlap).
const buildAskMessages = (question, target) => {
const d = dataRef.current;
const lines = ["", `课：${d.title}`];
d.script.steps.forEach((s, i) => {
lines.push(`第 ${i + 1} 步：${s.say || ""}${s.ja? `（日语：${s.ja}）`: ""}`);
});
const br = activeBranch();
if (br) {
lines.push("", `分支：${br.name}`, `问题：${br.question}`);
br.steps.forEach((s, i) => lines.push(`第 ${i + 1} 步：${s.say || ""}`));
}
lines.push("", questionFor(target));
const b = target.bbox;
if (b) lines.push(`目标节点位置：x=${Math.round(b.x)} y=${Math.round(b.y)} w=${Math.round(b.w)} h=${Math.round(b.h)}（白板 1920x1080）`);
const visible = (lastFedElementsRef.current || []).map((e) => {
const bb = elBBox(e);
return `${e.id} · ${e.type} · x=${Math.round(bb.x)} y=${Math.round(bb.y)} w=${Math.round(bb.w)} h=${Math.round(bb.h)}${e.text || e.label? ` · 「${String(e.text || e.label).slice(0, 24)}」`: ""}`;
});
lines.push("",...visible.slice(0, 40));
lines.push("", "问题：" + question);
return [
{ role: "system", content: SYSTEM_PROMPT},
{ role: "user", content: lines.join("\n")},
];
};

// Position of the loading icon: the target node's centre in screen
// coords, relative to the board container.
const computeSpinnerPos = useCallback((target) => {
const api = excalApiRef.current;
if (!api ||!target?.bbox) return null;
const st = api.getAppState();
const rect = document.querySelector(".excal-wrap")?.getBoundingClientRect();
if (!rect) return null;
const zoom = typeof st.zoom === "object"? st.zoom.value: st.zoom;
const cx = target.bbox.x + target.bbox.w / 2;
const cy = target.bbox.y + target.bbox.h / 2;
return { x: Math.round((cx + st.scrollX) * zoom), y: Math.round((cy + st.scrollY) * zoom)};
}, []);

useEffect(() => {
if (asking && askTarget) setAskSpinnerPos(computeSpinnerPos(askTarget));
else setAskSpinnerPos(null);
}, [asking, askTarget, computeSpinnerPos]);

const askDeepSeek = async () => {
if (askingRef.current) return;
const q = askQuestion.trim();
if (!q) {
setAskError("先写一个问题，或先点一下白板上的词。");
return;
}
if (new URLSearchParams(window.location.search).get("dsMock")!== "1" && new URLSearchParams(window.location.search).get("dsMock")!== "bad" &&!apiKey) {
setAskError("先在设置里填写 DeepSeek API key（只保存在本机浏览器）。");
return;
}
const target = inspectorRef.current;
if (!target) {
setAskError("先点一下白板上的词，再提问。");
return;
}
askingRef.current = true;
setAsking(true);
setAskError("");
setAskCopyDetails("");
setAskRetries(0);
askTargetRef.current = target;
setAskTarget(target);
const ctrl = new AbortController();
askAbortRef.current = ctrl;
const messages = buildAskMessages(q, target);
const runStream = async (msgs) => {
let raw = "";
await streamDeepSeek({ key: apiKey, messages: msgs, signal: ctrl.signal, onToken: (c) => { raw += c;}});
return raw;
};
let raw = "";
let check = { ok: false, errors: [], script: null};
try {
raw = await runStream(messages);
check = validateAnswerScript(raw);
if (!check.ok) {
// Retry once, with the validation error fed back to the model.
setAskRetries(1);
const retryMsgs = [
...messages,
{ role: "user", content: `你的上一次回答没有通过格式检查：${check.errors.join("；")}。请只输出修正后的 JSON，不要加任何其他文字。`},
];
raw = await runStream(retryMsgs);
check = validateAnswerScript(raw);
}
} catch (e) {
if (e?.name!== "AbortError") setAskError(String(e?.message || e));
askingRef.current = false;
setAsking(false);
askAbortRef.current = null;
return;
}
askingRef.current = false;
setAsking(false);
askAbortRef.current = null;
if (!check.ok) {
setAskError(`回答没有通过格式检查：${check.errors.join("；")}`);
setAskCopyDetails(
JSON.stringify(
{
question: q,
errors: check.errors,
rawResponse: raw.slice(0, 4000),
lessonId: lessonIdRef.current,
targetId: target.id,
at: new Date().toISOString(),
},
null,
2,
),
);
return;
}
saveBranchFromScript(check.script, q, target, raw);
};

const stopAsk = () => askAbortRef.current?.abort();

const copyAskDetails = async () => {
if (!askCopyDetails) return;
if (await copyText(askCopyDetails)) setAskError("详细信息已复制。");
};

// Save a validated answer script as a NEW branch. The original branch
// is never modified — branch steps are appended after the original
// timeline, and the answer is drawn on the target node.
const saveBranchFromScript = (script, question, target, raw) => {
const word = target?.entries?.[0]?.lemma || target?.label || "提问";
const br = {
id: `br-${Date.now()}`,
name: `问答 · 第${target?.step?? stepRef.current + 1}步 · ${word}`,
createdAt: new Date().toISOString(),
parentStep: target?.step?? stepRef.current + 1,
question,
answer: raw,
answerJson: script,
steps: script.steps.map((s) => ({
say: s.say,
saySafe: s.saySafe,
ja: s.ja || "",
elements: Array.isArray(s.elements)? s.elements: [],
})),
targetId: target?.id || null,
targetBBox: target?.bbox || null,
};
const next = [...branchesRef.current, br];
branchesRef.current = next;
setBranches(next);
try {
localStorage.setItem(LS_BRANCHES(lessonIdRef.current), JSON.stringify(next));
} catch {}
setActiveBranchId(br.id);
activeBranchRef.current = br.id;
setBranchMsg(`已保存为分支「${br.name}」，原版没有改动。`);
setTimeout(() => setBranchMsg(""), 4000);
// Jump to the first branch step so the answer is drawn at once.
const starts = extStepStarts();
const first = starts[dataRef.current.script.steps.length];
if (typeof first === "number") seekTo(first);
};

const switchBranch = (id) => {
setActiveBranchId(id);
activeBranchRef.current = id;
const t = now();
const dur = extDuration();
if (t > dur) seekTo(dur);
else syncElements(t, true);
};

const exportBranches = async () => {
const text = JSON.stringify(branchesRef.current, null, 2);
if (await copyText(text)) {
setBranchMsg("分支 JSON 已复制，去聊天里粘贴即可存档进 Yomu。");
} else {
setBranchMsg("复制失败，请用“下载分支 JSON”。");
}
setTimeout(() => setBranchMsg(""), 4000);
};

const downloadBranches = () => {
const blob = new Blob([JSON.stringify(branchesRef.current, null, 2)], { type: "application/json"});
const a = document.createElement("a");
a.href = URL.createObjectURL(blob);
a.download = `yomu-branches-${lessonIdRef.current.replace(/[^\w-]+/g, "-")}.json`;
a.click();
setTimeout(() => URL.revokeObjectURL(a.href), 5000);
};

const clearBranches = () => {
branchesRef.current = [];
setBranches([]);
setActiveBranchId("");
activeBranchRef.current = "";
try {
localStorage.removeItem(LS_BRANCHES(lessonIdRef.current));
} catch {}
};

// API key: localStorage on this device only. Never written to any file.
const onKeyChange = (v) => {
setApiKey(v);
try {
if (v) localStorage.setItem(LS_KEY, v);
else localStorage.removeItem(LS_KEY);
} catch {}
};

const enterTakeover = () => {
const t = now();
pauseTRef.current = t;
if (playingRef.current) {
clockRef.current = { anchor: null, offset: t};
}
setPlayingState(false);
pauseAllAudio();
const ed = editedRef.current;
if (ed && Math.abs(ed.t - t) < 1.5) {
try {
excalApiRef.current?.updateScene({ elements: ed.elements, appState: ed.appState, files: ed.files});
} catch {}
}
takeoverRef.current = true;
setTakeover(true);
};

const exitTakeover = () => {
takeoverRef.current = false;
setTakeover(false);
const t = pauseTRef.current;
syncElements(t, true);
clockRef.current = { anchor: performance.now(), offset: t};
setPlayingState(true);
syncAudio(t);
};

if (status === "loading") {
return (
<div className="wrap">
<p>正在加载板书播放器…</p>
</div>
);
}
if (status === "error") {
return (
<div className="wrap">
<p>加载失败：{error}</p>
<p>请把这句话发给 Muse。</p>
</div>
);
}

const dur = extDuration();
const steps = extSteps();
const starts = extStepStarts();
const step = steps[currentStep];
const origLen = data.script.steps.length;
const curBranch = branches.find((b) => b.id === activeBranchId) || null;
return (
<div className={`wrap${playing? " playing": ""}${takeover? " takeover": ""}`}>
<header className={playing ? "toolbar toolbar-hidden" : "toolbar"}>
<button onClick={togglePlay} disabled={takeover || asking} title={playing? "暂停": "播放"} aria-label={playing? "暂停": "播放"}>
{playing? "⏸": "▶"}
</button>
<button
onClick={takeover? exitTakeover: enterTakeover}
title={takeover? "继续播放": "接管白板"}
aria-label="接管白板"
>
{takeover? "↩": "✋"}
</button>
<select
value={currentStep}
onChange={(e) => seekTo(starts[parseInt(e.target.value, 10)])}
disabled={takeover}
title="步骤"
aria-label="步骤"
>
{steps.map((s, i) => (
<option key={i} value={i}>
{i < origLen
? `第${i + 1}步 · ${data.jaAudio.find((j) => j.step === i + 1)?.text || (s.say || "").slice(0, 12)}`
: `分支 · 步骤 ${i - origLen + 1}`}
</option>
))}
</select>
<select value={activeBranchId} onChange={(e) => switchBranch(e.target.value)} title="分支" aria-label="分支">
<option value="">原版</option>
{branches.map((b) => (
<option key={b.id} value={b.id}>
{b.name}
</option>
))}
</select>
<button onClick={openAsk} title="提问" aria-label="提问">
?
</button>
<button onClick={() => setSettingsOpen((v) =>!v)} title="设置" aria-label="设置">
⚙
</button>
<span ref={timeRef} className="time">
0:00 / {fmt(dur)}
</span>
</header>

<div className={playing ? "head head-hidden" : "head"}>
<h1>互动板书 · {lessonIdRef.current}（Yomu 模板）</h1>
<p className="sub">
{data.title} · {origLen} 步{curBranch? ` ＋ 分支 ${curBranch.steps.length} 步`: ""} · 约 {Math.round(dur)}{" "}
秒
</p>
</div>

<div className={playing ? "excal-wrap excal-wrap-tall" : "excal-wrap"} onDoubleClickCapture={(e) => { if (!takeoverRef.current) { e.preventDefault(); e.stopPropagation();}}}>
<Excalidraw
excalidrawAPI={(api) => { excalApiRef.current = api;}}
initialData={{
elements: initialElements,
appState: { viewBackgroundColor: data.script.canvas?.background?? "#ffffff"},
}}
viewModeEnabled={false}
onPointerDown={onBoardPointerDown}
onChange={onBoardChange}
/>
{asking && askSpinnerPos? (
<div className="loading-spinner" style={{ left: askSpinnerPos.x, top: askSpinnerPos.y}} title="正在生成…" />
): null}
{playing ? (
<div className="board-lock" onPointerDown={() => setShowTakeoverFab(true)} />
): null}
</div>

<div className={playing ? "below below-hidden" : "below"}>
<div className="caption">{step?.say || ""}</div>

<input
ref={seekRef}
type="range"
min={0}
max={dur}
step={0.1}
defaultValue={0}
className="seek"
disabled={takeover}
onChange={(e) => seekTo(parseFloat(e.target.value))}
/>

{branchMsg? <p className="note">{branchMsg}</p>: null}

{inspector &&!takeover && (
<div className="inspector">
<div className="ins-head">
第 {inspector.step} 步 · {inspector.label || inspector.type || "图形"}
{inspector.type? <span className="dim"> · {inspector.type}</span>: null}
{typeof inspector.t === "number"? <span className="dim"> · {fmt(inspector.t)}</span>: null}
</div>
{inspector.entries?.length? (
<div className="entries">
{inspector.entries.map((en, i) => (
<div className="entry" key={i}>
<span className="word">{en.lemma}</span>
{en.reading? <span className="reading">（{en.reading}）</span>: null}
<span className="meaning">{en.meaning}</span>
<span className={`pill ${en.status}`}>{STATUS_ZH[en.status] || en.status}</span>
</div>
))}
</div>
): (
<div className="dim">这个图形没有对应的单词，点击看看它在讲什么。</div>
)}
{inspector.say? <div className="say">这一步在讲：{inspector.say}</div>: null}
<div className="ask-actions">
<button onClick={openAsk}>问这个词</button>
<button onClick={copyQuestion}>{copied? "已复制，去聊天里粘贴": "复制问题去问 Muse"}</button>
</div>
</div>
)}

{settingsOpen && (
<div className="settings">
<div className="ask-head">
设置
<button className="x" onClick={() => setSettingsOpen(false)} title="关闭">
✕
</button>
</div>
<label className="dim">DeepSeek API key（只保存在本机浏览器，不会写进任何文件）</label>
<input
type="password"
value={apiKey}
onChange={(e) => onKeyChange(e.target.value)}
placeholder="sk-…"
autoComplete="off"
/>
<div className="ask-actions">
<button onClick={exportBranches}>复制分支 JSON</button>
<button onClick={downloadBranches}>下载分支 JSON</button>
<button onClick={clearBranches}>清除本课分支</button>
</div>
<p className="dim">
分支：{branches.length} 个 · 本课：{lessonIdRef.current}
</p>
</div>
)}

{takeover && (
<p className="note">已接管：可以拖动、修改白板。点「继续播放」回到讲解；接管时的修改下次再接管同一位置时还在，但不会改原脚本。</p>
)}
<p className="note">点白板上的词可以看读音和意思，问问题会画成新分支长在那个词上。分支存在本机，可导出存档进 Yomu。</p>
</div>

{askOpen && (
<div className="askbar">
<input
type="text"
value={askQuestion}
autoFocus
onChange={(e) => setAskQuestion(e.target.value)}
onKeyDown={(e) => { if (e.key === "Enter") askDeepSeek();}}
placeholder="问这个词…"
aria-label="提问"
/>
<button onClick={askDeepSeek} disabled={asking}>
问
</button>
{asking? <button onClick={stopAsk}>停</button>: null}
<button className="x" onClick={closeAsk} title="关闭">
✕
</button>
{askError? (
<div className="ask-err">
<span>{askError}</span>
{askCopyDetails? <button onClick={copyAskDetails}>复制详细信息</button>: null}
</div>
): null}
</div>
)}

{playing && showTakeoverFab? (
<button className="takeover-fab" onClick={enterTakeover}>
接管
</button>
): null}
</div>
);
}

createRoot(document.getElementById("root")).render(<App />);
