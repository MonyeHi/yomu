// Subtitle generation for yomu-audio: .srt + .vtt (transcript of what is spoken)
// and .ass (for video burn-in, karaoke or plain).
// Word-level cues for Japanese and English (timings from the TTS modules);
// sentence-level cues for Mandarin (ZipVoice gives no word timings).
// A segment: { lang, text, words: [{text,start,end}], translation?, start, end }
// where start/end are absolute seconds in the final audio and each word's
// start/end are absolute too. Translation text (if any) is shown as a second
// line in the video only — the .srt/.vtt carry the spoken words.

export function fmtSrt(t) {
  const ms = Math.max(0, Math.round(t * 1000));
  const h = String(Math.floor(ms / 3600000)).padStart(2, "0");
  const m = String(Math.floor(ms / 60000) % 60).padStart(2, "0");
  const s = String(Math.floor(ms / 1000) % 60).padStart(2, "0");
  const r = String(ms % 1000).padStart(3, "0");
  return `${h}:${m}:${s},${r}`;
}

export function fmtVtt(t) {
  return fmtSrt(t).replace(",", ".");
}

export function fmtAss(t) {
  const cs = Math.max(0, Math.round(t * 100));
  const h = Math.floor(cs / 360000);
  const m = String(Math.floor(cs / 6000) % 60).padStart(2, "0");
  const s = String(Math.floor(cs / 100) % 60).padStart(2, "0");
  const r = String(cs % 100).padStart(2, "0");
  return `${h}:${m}:${s}.${r}`;
}

function escapeAss(s) {
  return s.replace(/\{/g, "(").replace(/\}/g, ")");
}

/** One cue per word (ja/en) or per segment (zh). Returns the .srt text. */
export function buildSrt(segments) {
  const cues = [];
  for (const seg of segments) {
    if (seg.lang === "zh") {
      cues.push({ start: seg.start, end: seg.end, text: seg.text });
    } else {
      for (const w of seg.words) cues.push({ start: w.start, end: w.end, text: w.text });
    }
  }
  cues.sort((a, b) => a.start - b.start);
  return cues.map((c, i) => `${i + 1}\n${fmtSrt(c.start)} --> ${fmtSrt(c.end)}\n${c.text}\n`).join("\n");
}

/** Same cues as .srt, in WebVTT format. */
export function buildVtt(segments) {
  const cues = [];
  for (const seg of segments) {
    if (seg.lang === "zh") {
      cues.push({ start: seg.start, end: seg.end, text: seg.text });
    } else {
      for (const w of seg.words) cues.push({ start: w.start, end: w.end, text: w.text });
    }
  }
  cues.sort((a, b) => a.start - b.start);
  return "WEBVTT\n\n" + cues.map((c) => `${fmtVtt(c.start)} --> ${fmtVtt(c.end)}\n${c.text}\n`).join("\n");
}

/**
 * ASS for burn-in. Two styles, keyed by ROLE (not by spoken-vs-translation):
 *
 * Root cause of the old size-jumping bug: styles were keyed by spoken line
 * (Main, 44pt) vs translation line (Trans, 30pt). In a JA segment the
 * Japanese was Main (44) and the English Trans (30); in an EN segment the
 * roles flipped — Japanese shrank to 30, English grew to 44 — and, with
 * bottom-center alignment, the Trans line (MarginV 132) rendered ABOVE the
 * Main line (MarginV 64), so the translation sat on top of the Japanese.
 *
 * Fixed layout: the Japanese line is ALWAYS on top at a fixed size, the
 * translation line ALWAYS below at a fixed (slightly smaller, slightly
 * grayer) size, in every segment, whatever language is spoken. Each role
 * has two styles — plain (non-spoken line, renders in its role colour) and
 * karaoke (spoken line, {\k} syllables render in the role colour before
 * their time and in the highlight colour once sung). Plain text without
 * {\k} tags renders in PrimaryColour, so a single style per role cannot
 * serve both — hence the four styles below.
 *
 * Sizes/margins in config are 720p pixels and scale with the video height,
 * so the layout looks identical at 720p and 1080p.
 *
 * No flash inside a sentence: a JA segment and its EN translation are one
 * sentence, so both lines stay on screen continuously across the pair —
 * the JA line runs karaoke then plain white, the EN line runs plain then
 * karaoke — and the block only blanks in the gap between sentences.
 * A karaoke event always starts at its own audio start (the {\k} clock is
 * relative to the event start); plain events fill the rest of the pair.
 *
 * Punctuation rides with its word but never highlights: the {\k} span
 * covers only the word itself; the punctuation is emitted beside it with
 * PrimaryColour overridden to the role's base colour. Japanese punctuation
 * is recovered by aligning words against the sentence text (the lesson's
 * words[] carry no punctuation — that is why 、 。 used to appear only
 * after the whole sentence was read); English punctuation is split off
 * the display word (it used to sit inside the {\k} span and turn yellow
 * with its word). .srt/.vtt are untouched — they stay per-word transcript
 * cues without attached punctuation.
 * `highlightPunctuation: true` (default since 2026-12-01 — Monye compared
 * the v5 trial against v4 and picked highlighted punctuation) puts the
 * punctuation INSIDE the {\k} span, so it turns highlight colour together
 * with its word. `false` restores the old behaviour: punctuation attached
 * to its word but kept in the base colour, never highlighted.
 */
const DEFAULT_SUB_STYLE = {
  ja: { fontSize: 44, color: "#FFFFFF", bold: true, marginV: 170 },
  // TR marginV 103 puts the translation ~48px below the Japanese line at
  // 720p (JA band bottom ~543, TR band top ~591) — about half the v2 gap.
  translation: { fontSize: 34, color: "#CFCFCF", bold: false, marginV: 103 },
  highlight: "#FFCC00",
  marginL: 40,
  marginR: 40,
  // true = punctuation inside the {\k} span, turns highlight colour with
  // its word (default since 2026-12-01 — Monye picked the v5 trial over v4).
  // false = punctuation attached to its word but kept in the base colour,
  // never highlighted (the old behaviour).
  highlightPunctuation: true,
};

function hexToAss(hex) {
  const m = /^#?([0-9a-fA-F]{6})$/.exec(String(hex).trim());
  if (!m) throw new Error(`bad subtitle color ${hex} — use #RRGGBB`);
  const [r, g, b] = [m[1].slice(0, 2), m[1].slice(2, 4), m[1].slice(4, 6)];
  return `&H00${b}${g}${r}`.toUpperCase();
}

function mergeSubStyle(s = {}) {
  const d = DEFAULT_SUB_STYLE;
  const role = (r) => ({ ...d[r], ...(s[r] || {}) });
  return {
    ja: role("ja"),
    translation: role("translation"),
    highlight: s.highlight ?? d.highlight,
    marginL: s.marginL ?? d.marginL,
    marginR: s.marginR ?? d.marginR,
    highlightPunctuation: s.highlightPunctuation ?? d.highlightPunctuation,
  };
}

/**
 * Split one display word into leading punctuation + core + trailing
 * punctuation. English display words already carry their punctuation
 * ("world.", "approaches,"); the {\k} span must cover only the core.
 */
function splitWordPunct(text) {
  const m = /^([^A-Za-z0-9'\u2019]*)(.*?)([^A-Za-z0-9'\u2019]*)$/.exec(text);
  if (!m) return { lead: "", core: text, punct: "" };
  return { lead: m[1], core: m[2], punct: m[3] };
}

/**
 * Japanese: recover each word's punctuation by aligning the words against
 * seg.text in order. The lesson's words[] carry no punctuation, so the gap
 * after a word (up to the next word, or the end of the text) is that word's
 * trailing punctuation; the gap before the first word is leading
 * punctuation. Returns null when the words cannot be aligned — the caller
 * then falls back to bare words (old behaviour) rather than misplacing
 * punctuation.
 */
function jaWordPunct(seg) {
  let pos = 0;
  const parts = [];
  for (const w of seg.words) {
    const idx = seg.text.indexOf(w.text, pos);
    if (idx === -1) return null;
    parts.push({ core: w.text, gap: seg.text.slice(pos, idx) });
    pos = idx + w.text.length;
  }
  const tail = seg.text.slice(pos);
  return parts.map((p, i) => ({
    lead: i === 0 ? p.gap : "",
    core: p.core,
    punct: i + 1 < parts.length ? parts[i + 1].gap : tail,
  }));
}

export function buildAss(segments, style = "karaoke", width = 1280, height = 720, subStyle = {}) {
  const st = mergeSubStyle(subStyle);
  const scale = height / 720;
  const jaFs = Math.round(st.ja.fontSize * scale);
  const trFs = Math.round(st.translation.fontSize * scale);
  const jaMv = Math.round(st.ja.marginV * scale);
  const trMv = Math.round(st.translation.marginV * scale);
  const jaCol = hexToAss(st.ja.color);
  const trCol = hexToAss(st.translation.color);
  const hiCol = hexToAss(st.highlight);
  const styleLine = (name, fs, primary, secondary, bold, mv) =>
    `Style: ${name},Noto Sans CJK JP,${fs},${primary},${secondary},&H80000000,&H00000000,${bold ? 1 : 0},0,0,0,100,100,0,0,1,${name.startsWith("JA") ? 2 : 1},0,2,${st.marginL},${st.marginR},${mv},1`;
  const head = `[Script Info]
ScriptType: v4.00+
PlayResX: ${width}
PlayResY: ${height}
ScaledBorderAndShadow: yes
WrapStyle: 0

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
${styleLine("JAK", jaFs, hiCol, jaCol, st.ja.bold, jaMv)}
${styleLine("JA", jaFs, jaCol, jaCol, st.ja.bold, jaMv)}
${styleLine("TRK", trFs, hiCol, trCol, st.translation.bold, trMv)}
${styleLine("TR", trFs, trCol, trCol, st.translation.bold, trMv)}

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
`;
  const lines = [];
  const dialogueAt = (start, end, styleName, text) =>
    `Dialogue: 0,${fmtAss(start)},${fmtAss(end)},${styleName},,0,0,0,,${text}`;
  // {\k} duration for a word = until the NEXT word starts (not the word's
  // own end), so gaps and pauses stay inside the just-spoken word's window
  // and the karaoke clock stays aligned with the audio. The last word runs
  // to the segment end. (A plain word-duration sum drifts ahead whenever
  // the clip has leading silence or an internal pause, e.g. 、.)
  // Karaoke applies to the SPOKEN line only, whichever role it is.
  // NOTE: a karaoke event must START at its audio start — the {\k} clock
  // is relative to the event start, so a karaoke event that starts early
  // would sing its words early. Contiguous plain events cover the rest.
  // Punctuation rides with its word. By default (highlightPunctuation:
  // true) it rides INSIDE the {\k} span and turns highlight colour with
  // its word. With highlightPunctuation: false it is emitted beside the
  // span with PrimaryColour overridden to the role's base colour, then the
  // override is reset to the highlight colour before the next word. (Punctuation
  // left out of the karaoke text entirely — as Japanese 、 。 were, because
  // the lesson's words[] carry no punctuation — would not show at all until
  // the plain event after the sentence.) JA punctuation is recovered by
  // aligning the words against seg.text; EN punctuation is split off the
  // display word.
  const karaokeText = (seg, baseCol) => {
    const parts = seg.lang === "ja" ? jaWordPunct(seg) : null;
    const list = parts ?? seg.words.map((w) => splitWordPunct(w.text));
    return list.map((p, i) => {
      const nextStart = seg.words[i + 1]?.start ?? seg.end;
      const k = Math.max(1, Math.round((nextStart - seg.words[i].start) * 100));
      if (st.highlightPunctuation) {
        return `{\\k${k}}${escapeAss(p.lead + p.core + p.punct)}`;
      }
      let out = "";
      if (p.lead) out += `{\\1c${baseCol}&}${escapeAss(p.lead)}{\\1c${hiCol}&}`;
      out += `{\\k${k}}${escapeAss(p.core)}`;
      if (p.punct) out += `{\\1c${baseCol}&}${escapeAss(p.punct)}{\\1c${hiCol}&}`;
      return out;
    }).join(seg.lang === "ja" ? "" : " ");
  };
  const isKaraoke = (seg) => style === "karaoke" && seg.lang !== "zh" && seg.words?.length;
  for (let i = 0; i < segments.length; i++) {
    const seg = segments[i];
    const next = segments[i + 1];
    // One sentence = a JA segment + its EN translation read right after
    // it. Pair them: both lines stay on screen continuously from the JA
    // start to the EN end, so the original→translation transition never
    // blanks (no flash) — only the gap between sentences blanks the block.
    // Detected by content (the EN text IS the JA segment's translation),
    // never by position, so dialogue turns that merely alternate languages
    // are never merged.
    const pair =
      seg.lang === "ja" && seg.translation && next?.lang === "en" && next.text === seg.translation
        ? next
        : null;
    if (pair) {
      i++; // consume the EN segment
      // Japanese line (top): karaoke while spoken, then plain white through
      // the pause and the translation read. At seg.end its highlight resets
      // yellow→white in one frame — the karaoke reset, not a blank.
      if (isKaraoke(seg)) {
        lines.push(dialogueAt(seg.start, seg.end, "JAK", karaokeText(seg, jaCol)));
        lines.push(dialogueAt(seg.end, pair.end, "JA", escapeAss(seg.text)));
      } else {
        lines.push(dialogueAt(seg.start, pair.end, "JA", escapeAss(seg.text)));
      }
      // Translation line (bottom): plain while the original is spoken,
      // karaoke while it is read aloud. Same text and colour at the join,
      // so the TR→TRK switch is invisible until the first word sings.
      if (isKaraoke(pair)) {
        lines.push(dialogueAt(seg.start, pair.start, "TR", escapeAss(pair.text)));
        lines.push(dialogueAt(pair.start, pair.end, "TRK", karaokeText(pair, trCol)));
      } else {
        lines.push(dialogueAt(seg.start, pair.end, "TR", escapeAss(pair.text)));
      }
      continue;
    }
    const spoken = isKaraoke(seg) ? karaokeText(seg, seg.lang === "ja" ? jaCol : trCol) : escapeAss(seg.text);
    if (seg.lang === "ja") {
      // Japanese spoken (top, karaoke if enabled), translation below.
      lines.push(dialogueAt(seg.start, seg.end, isKaraoke(seg) ? "JAK" : "JA", spoken));
      if (seg.translation) lines.push(dialogueAt(seg.start, seg.end, "TR", escapeAss(seg.translation)));
    } else {
      // Translation spoken (below, karaoke if enabled), Japanese original on top.
      if (seg.translation) lines.push(dialogueAt(seg.start, seg.end, "JA", escapeAss(seg.translation)));
      lines.push(dialogueAt(seg.start, seg.end, isKaraoke(seg) ? "TRK" : "TR", spoken));
    }
  }
  return head + lines.join("\n") + "\n";
}
