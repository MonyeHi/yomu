/**
 * check-diagrams.mjs — hard gate: a 板书 script must DRAW diagrams, not
 * just lines of text.
 *
 * Rule (Monye, 2026-12-01 — the s7 v2 furigana re-render came out
 * lines-of-text style because the render gate only checked furigana):
 * the visual-diagrams format is the DEFAULT for all new videos (since
 * 2026-11-30), so a script is refused when it is lines-only. A script
 * PASSES when diagram elements appear in at least 2 of its steps, and
 * FAILS (exit 1) when:
 *   (a) it contains no diagram element at all, or
 *   (b) its diagram elements appear in only one step (e.g. a single
 *       decorative frame around an otherwise text-only video).
 *
 * A "diagram element" is any added/updated canvas element whose `type`
 * is not "text" — rectangle, ellipse, arrow, line, or any future shape
 * type. Plain text elements never count against the script: full-sentence
 * title lines, glosses, role words and labels are text by nature, and a
 * video may legitimately be mostly text as long as it draws diagrams too.
 * `point` / `send` / `pulse` actions animate existing elements and do not
 * count (the element they act on was counted in the step that drew it).
 *
 * LIMIT — stated honestly: this check guarantees "the video draws
 * diagrams", it cannot judge whether the diagrams are good, clear, or
 * the right pattern for the point. A script with two stray arrows passes;
 * the snapshot review in the skill is still the eye check. Keep the rule
 * simple rather than pretending it measures quality.
 *
 * Calibration (2026-12-01, against the scripts on disk):
 *   FAIL — nepal-undp-s7.drawcast.json and nepal-undp-s7-v2-furigana.drawcast.json
 *          (12 text elements, 0 diagram elements, every step lines-only),
 *          and every other Nepal sentence script (s4–s6, s8–s10) plus
 *          okuri-mukae (all 0 diagram elements).
 *   PASS — v2-test/s10-visual.drawcast.json (18 rectangles, 9 arrows,
 *          1 line, across 6 of 7 steps), potential-form.drawcast.json
 *          (7 transformation arrows across 4 steps), and all upstream
 *          examples/promos (diagram elements in >= 2 steps each).
 *
 * Usage: node check-diagrams.mjs <script.drawcast.json>
 * Exit 0 = pass, 1 = lines-only (each missing piece printed as one line).
 */
import { readFileSync } from "node:fs";

/** Element types that are drawing, not text. Anything that is not "text"
 *  counts — so a future shape type passes without a code change. */
function isDiagramElement(el) {
  return el && typeof el === "object" && typeof el.type === "string" && el.type !== "text";
}

/** Flatten an action's added/updated element(s): `add` may be one element
 *  or an array of them (the visual scripts add a box + its labels together). */
function actionElements(action) {
  const el = action.add ?? action.update;
  if (!el) return [];
  return Array.isArray(el) ? el : [el];
}

const scriptPath = process.argv[2];
if (!scriptPath) {
  console.error("usage: node check-diagrams.mjs <script.drawcast.json>");
  process.exit(2);
}
const script = JSON.parse(readFileSync(scriptPath, "utf8"));
const steps = Array.isArray(script.steps) ? script.steps : [];

let diagramTotal = 0;
let textTotal = 0;
const stepsWithDiagrams = [];
const diagramTypes = new Map();
for (const [si, step] of steps.entries()) {
  let stepDiagrams = 0;
  for (const action of step.do ?? []) {
    for (const el of actionElements(action)) {
      if (!el.type) continue;
      if (isDiagramElement(el)) {
        stepDiagrams++;
        diagramTotal++;
        diagramTypes.set(el.type, (diagramTypes.get(el.type) ?? 0) + 1);
      } else {
        textTotal++;
      }
    }
  }
  if (stepDiagrams > 0) stepsWithDiagrams.push(si + 1);
}

const typeSummary = [...diagramTypes.entries()]
  .map(([t, n]) => `${n} ${t}${n > 1 ? "s" : ""}`)
  .join(", ");

if (diagramTotal === 0) {
  console.log(`check-diagrams: FAIL — ${scriptPath}`);
  console.log(`  ✗ lines-only: ${textTotal} text element(s) across ${steps.length} step(s), 0 diagram elements`);
  console.log(`  ✗ add structure boxes, arrows, merge diagrams or chains (see the "Visual diagrams" section of the drawcast skill)`);
  process.exit(1);
}
if (stepsWithDiagrams.length < 2) {
  console.log(`check-diagrams: FAIL — ${scriptPath}`);
  console.log(`  ✗ diagrams appear in only 1 step (step ${stepsWithDiagrams[0]}: ${typeSummary}) — a single frame or arrow does not make a diagram video`);
  console.log(`  ✗ draw diagrams in at least 2 steps (structure boxes, arrows, merge diagrams or chains)`);
  process.exit(1);
}
console.log(
  `check-diagrams: PASS — ${scriptPath} (${diagramTotal} diagram element(s): ${typeSummary}; in ${stepsWithDiagrams.length} of ${steps.length} steps)`,
);
process.exit(0);
