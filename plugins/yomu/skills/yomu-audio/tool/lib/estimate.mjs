// Duration estimation for yomu-audio: estimate the output length from a lesson
// script BEFORE synthesizing (rough is fine). Used by the length cap:
// if the estimate exceeds config.length.max_minutes the build stops and asks
// instead of silently producing an over-long file.
// A lesson for estimation is a flat list of timed items:
//   { kind: "speech", lang, text, speed?, words? }   (spoken)
//   { kind: "pause", seconds }                       (silence)
//   { kind: "gap" }                                  (inter-segment gap)
// Rates live in config.estimation and are calibrated from real runs.

const SMALL_KANA = new Set(["ゃ", "ゅ", "ょ", "ぁ", "ぃ", "ぅ", "ぇ", "ぉ", "ゎ"]);

export function countMoras(jaText) {
  let n = 0;
  for (const ch of jaText) {
    if (ch >= "ぁ" && ch <= "ん") { if (!SMALL_KANA.has(ch)) n++; }
    else if (ch >= "ァ" && ch <= "ン") { if (!"ャュョァィゥェォヮ".includes(ch)) n++; }
    else if (/[\u4e00-\u9fff]/.test(ch)) n += 2; // kanji: rough, ~2 mora each
    // punctuation / spaces add nothing
  }
  return n;
}

export function estimateSeconds(items, cfg) {
  const est = cfg.estimation;
  const speed = cfg.speed || { ja: 1, en: 1, zh: 1 };
  let total = 0;
  const lines = [];
  for (const it of items) {
    if (it.kind === "pause") { total += it.seconds; lines.push(`pause ${it.seconds.toFixed(1)}s`); continue; }
    if (it.kind === "gap") { total += est.gap_sec; continue; }
    let s = 0;
    if (it.lang === "ja") s = countMoras(it.text) / est.ja_mora_per_sec / (it.speed ?? speed.ja);
    else if (it.lang === "en") s = it.text.split(/\s+/).filter(Boolean).length / (est.en_words_per_min / 60) / (it.speed ?? speed.en);
    else if (it.lang === "zh") s = [...it.text].filter((c) => c.trim()).length / (est.zh_chars_per_min / 60) / (it.speed ?? speed.zh);
    total += s;
    lines.push(`${it.lang} ${s.toFixed(1)}s: ${it.text.slice(0, 40)}`);
  }
  return { seconds: total * est.margin, rawSeconds: total, lines };
}

/** Check the estimate against the cap. Returns { ok, message }. */
export function checkLength(estimate, cfg, overrides = {}) {
  const maxMinutes = overrides.max_minutes ?? cfg.length?.max_minutes ?? 30;
  const target = overrides.target_minutes ?? cfg.length?.target_minutes ?? null;
  const estMin = estimate.seconds / 60;
  const notes = [];
  if (target && Math.abs(estMin - target) / target > 0.2) {
    notes.push(`estimate ${estMin.toFixed(1)} min vs target ${target} min (off by more than 20%)`);
  }
  if (maxMinutes > 0 && estMin > maxMinutes) {
    return { ok: false, message: `estimated ${estMin.toFixed(1)} min exceeds the length cap of ${maxMinutes} min — shorten the material or raise max_minutes (0 = no limit).` };
  }
  if (notes.length) return { ok: true, message: notes.join("; ") };
  return { ok: true, message: "" };
}
