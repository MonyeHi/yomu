// yomu-audio script txt — human-readable, round-trippable lesson script.
//   serializeLesson(lesson, cfg, runOpts, basename, estimateSec) -> txt string
//   parseScriptTxt(text) -> { lesson, settings }
// The txt is the review checkpoint: generate it, hand it to Monye, he edits
// or confirms, then synthesis runs from the (possibly edited) txt.
// PRON: lines carry a per-word pronunciation as IPA (e.g. PRON: live=lɪv).
// The annotation goes into the TTS input ONLY (as a verified respelling —
// see lib/pronounce.mjs); the body text, subtitles and display always keep
// the plain word. PRON keys are `word` (all occurrences) or `word#N`
// (Nth occurrence, 1-based). An unknown IPA character or an unverified
// respelling fails loudly at parse/synthesis time, never silently.
// Rules: one block per segment/item, in order. Block header `[label] LANG`
// (label = 1, Q1, T1, W1, E1, R1, S1 — labels are display only, ORDER is
// what matters). Text is exactly one line right after the header. Directives
// (WORDS:, TR:, SPEAKER:, PRON:, EXPLANATION:, MEANING:, EXAMPLE:,
// EXAMPLE WORDS:, EXAMPLE TR:, CORRECTION:, WORD:) are only valid in their
// block kinds. Any line that cannot be parsed throws an Error naming the
// line number — content is never silently dropped.

const DIRECTIVE = /^(WORDS|TR|SPEAKER|PRON|EXPLANATION|MEANING|EXAMPLE WORDS|EXAMPLE TR|EXAMPLE|CORRECTION|WORD):\s?(.*)$/;
const HEADER_RE = /^\[([^\]]+)\]\s*(JA|EN|ZH|TEXT|WORD|EXPLANATION)?\s*$/;
const SETTING_RE = /^#\s*([a-z_]+):\s*(.*)$/;

import { validateIpa } from "./pronounce.mjs";

function esc(s) { return String(s ?? ""); }

function wordsLine(words) {
  if (!words?.length) return null;
  for (const w of words) {
    if (/[|=]/.test(w.text) || /[|=]/.test(w.reading)) {
      throw new Error(`cannot serialize word "${w.text}=${w.reading}" — text/reading must not contain | or =`);
    }
  }
  return `WORDS: ${words.map((w) => `${w.text}=${w.reading}`).join(" | ")}`;
}

function parseWords(value, lineNo) {
  if (!value.trim()) return [];
  return value.split("|").map((part, i) => {
    const p = part.trim();
    const eq = p.indexOf("=");
    if (eq <= 0 || eq === p.length - 1) {
      throw new Error(`line ${lineNo}: bad WORDS entry "${p}" (expected word=reading)`);
    }
    return { text: p.slice(0, eq).trim(), reading: p.slice(eq + 1).trim() };
  });
}

function parsePron(value, lineNo) {
  // PRON: live=lɪv | read#2=rɛd — word=IPA pairs; IPA is validated here,
  // and the respelling lookup happens at synthesis (unknown respelling
  // fails loudly there — never silently uses the wrong pronunciation).
  const out = {};
  if (!value.trim()) return out;
  for (const part of value.split("|")) {
    const p = part.trim();
    const eq = p.indexOf("=");
    if (eq <= 0 || eq === p.length - 1) {
      throw new Error(`line ${lineNo}: bad PRON entry "${p}" (expected word=IPA, e.g. live=lɪv)`);
    }
    const word = p.slice(0, eq).trim();
    const ipa = p.slice(eq + 1).trim();
    try {
      validateIpa(ipa);
    } catch (e) {
      throw new Error(`line ${lineNo}: ${e.message}`);
    }
    out[word] = ipa;
  }
  return out;
}

function pronLine(pron) {
  if (!pron || !Object.keys(pron).length) return null;
  return `PRON: ${Object.entries(pron).map(([w, s]) => `${w}=${s}`).join(" | ")}`;
}

function blockHeader(label, lang) { return `[${label}]${lang ? ` ${lang}` : ""}`; }

function segBlock(i, s) {
  const lines = [blockHeader(i, s.lang.toUpperCase()), esc(s.text)];
  const w = wordsLine(s.words);
  if (w) lines.push(w);
  if (s.translation !== undefined && s.translation !== null && s.translation !== "") lines.push(`TR: ${esc(s.translation)}`);
  if (s.speaker) lines.push(`SPEAKER: ${esc(s.speaker)}`);
  const p = pronLine(s.pron);
  if (p) lines.push(p);
  return lines.join("\n");
}

function typeNote(type) {
  switch (type) {
    case "listening-practice":
      return "# note: question phase reads JA only (no translation, so the answer is not given away); review phase replays JA + translation + explanation.";
    case "dialogue":
      return "# note: SPEAKER A = main voice, B = second voice (ja2/en2).";
    case "shadowing":
      return "# note: chunks are derived from the TEXT block at build time (config chunk_mode / chunk_words); edit the text, not the chunks.";
    case "dictation":
      return "# note: each sentence is read, then a pause, then read again, then the translation.";
    case "article-reading":
      return "# note: EN blocks are the spoken translations of the JA blocks above them; if you change a translation, change both the TR line and the matching EN block.";
    default:
      return null;
  }
}

export function serializeLesson(lesson, cfg, runOpts, basename, estimateSec) {
  const trLang = lesson.translation_lang ?? cfg.translation.lang;
  const genTr = lesson.generate_translation ?? cfg.translation.generate;
  const readTr = lesson.read_translation ?? cfg.translation.read_aloud;
  const maxMin = runOpts.maxMinutes ?? cfg.length.max_minutes;
  const video = runOpts.video ? `on ${runOpts.style} ${runOpts.quality}` : "off";
  const lines = [
    "# yomu-audio script — review this file, edit if needed, then confirm to synthesize.",
    `# title: ${esc(lesson.title)}`,
    `# type: ${lesson.type}`,
    `# source: ${lesson.segments ? "segments" : "material"}`,
    `# translation_lang: ${trLang}`,
    `# translation: generate=${genTr} read_aloud=${readTr}`,
    `# speed: ja=${cfg.speed.ja} en=${cfg.speed.en} zh=${cfg.speed.zh}`,
    `# voices: ja=${cfg.voices.ja} ja2=${cfg.voices.ja2} en=${cfg.voices.en} en2=${cfg.voices.en2} zh=${cfg.voices.zh}`,
    `# subtitles: ${cfg.subtitles.level}`,
    `# subtitle style: JA ${cfg.subtitles.style?.ja?.fontSize ?? 44} ${cfg.subtitles.style?.ja?.color ?? "#FFFFFF"} / TR ${cfg.subtitles.style?.translation?.fontSize ?? 34} ${cfg.subtitles.style?.translation?.color ?? "#CFCFCF"} (display only — change in config.json)`,
    `# video: ${video}`,
    `# length: max ${maxMin === 0 ? "unlimited" : `${maxMin} min`}, estimate ~${(estimateSec / 60).toFixed(1)} min`,
    `# basename: ${basename}`,
    "# note: blocks are in order; numbers are labels only. To delete a segment, delete its whole block. To reorder, move the whole block.",
  ];
  if (lesson.material?.answer_pause_sec !== undefined) lines.push(`# answer_pause: ${lesson.material.answer_pause_sec}s`);
  if (lesson.material?.pause_sec !== undefined) lines.push(`# pause: ${lesson.material.pause_sec}s`);
  const note = typeNote(lesson.type);
  if (note) lines.push(note);
  lines.push("");

  const blocks = [];
  if (lesson.segments) {
    lesson.segments.forEach((s, i) => blocks.push(segBlock(i + 1, s)));
  } else {
    const m = lesson.material || {};
    const t = lesson.type;
    if (t === "article-reading") {
      (m.sentences || []).forEach((s, i) => {
        const b = [blockHeader(`S${i + 1}`, "JA"), esc(s.ja)];
        const w = wordsLine(s.words); if (w) b.push(w);
        if (s.translation) b.push(`TR: ${esc(s.translation)}`);
        const p = pronLine(s.pron); if (p) b.push(p);
        blocks.push(b.join("\n"));
      });
    } else if (t === "listening-practice") {
      (m.questions || []).forEach((q, i) => {
        const b = [blockHeader(`Q${i + 1}`, "JA"), esc(q.audio.ja)];
        const w = wordsLine(q.audio.words); if (w) b.push(w);
        if (q.translation) b.push(`TR: ${esc(q.translation)}`);
        if (q.explanation) b.push(`EXPLANATION: ${esc(q.explanation)}`);
        const p = pronLine(q.pron); if (p) b.push(p);
        blocks.push(b.join("\n"));
      });
    } else if (t === "dialogue") {
      (m.turns || []).forEach((turn, i) => {
        const b = [blockHeader(`T${i + 1}`, turn.lang.toUpperCase()), esc(turn.text)];
        const w = wordsLine(turn.words); if (w) b.push(w);
        if (turn.translation) b.push(`TR: ${esc(turn.translation)}`);
        b.push(`SPEAKER: ${esc(turn.speaker)}`);
        const p = pronLine(turn.pron); if (p) b.push(p);
        blocks.push(b.join("\n"));
      });
    } else if (t === "shadowing") {
      const b = [blockHeader(1, "TEXT"), esc(m.text || "")];
      const w = wordsLine(m.words); if (w) b.push(w);
      if (m.translation) b.push(`TR: ${esc(m.translation)}`);
      const p = pronLine(m.pron); if (p) b.push(p);
      blocks.push(b.join("\n"));
    } else if (t === "vocab-review") {
      (m.words || []).forEach((w, i) => {
        const b = [blockHeader(`W${i + 1}`), `WORD: ${esc(w.word)} = ${esc(w.reading)}`, `MEANING: ${esc(w.meaning)}`];
        if (w.example) {
          b.push(`EXAMPLE: ${esc(w.example.ja)}`);
          const ew = wordsLine(w.example.words); if (ew) b.push(`EXAMPLE WORDS: ${ew.slice("WORDS: ".length)}`);
          if (w.example.translation) b.push(`EXAMPLE TR: ${esc(w.example.translation)}`);
        }
        const p = pronLine(w.pron); if (p) b.push(p);
        blocks.push(b.join("\n"));
      });
    } else if (t === "grammar-lesson") {
      if (m.explanation) blocks.push([blockHeader(0, "EXPLANATION"), esc(m.explanation)].join("\n"));
      (m.examples || []).forEach((ex, i) => {
        const b = [blockHeader(`E${i + 1}`, "JA"), esc(ex.ja)];
        const w = wordsLine(ex.words); if (w) b.push(w);
        if (ex.translation) b.push(`TR: ${esc(ex.translation)}`);
        const p = pronLine(ex.pron); if (p) b.push(p);
        blocks.push(b.join("\n"));
      });
    } else if (t === "dictation") {
      (m.sentences || []).forEach((s, i) => {
        const b = [blockHeader(`S${i + 1}`, "JA"), esc(s.ja)];
        const w = wordsLine(s.words); if (w) b.push(w);
        if (s.translation) b.push(`TR: ${esc(s.translation)}`);
        const p = pronLine(s.pron); if (p) b.push(p);
        blocks.push(b.join("\n"));
      });
    } else if (t === "review-roundup") {
      (m.items || []).forEach((it, i) => {
        const b = [blockHeader(`R${i + 1}`, "JA"), esc(it.ja)];
        const w = wordsLine(it.words); if (w) b.push(w);
        if (it.correction) b.push(`CORRECTION: ${esc(it.correction)}`);
        const p = pronLine(it.pron); if (p) b.push(p);
        blocks.push(b.join("\n"));
      });
    } else {
      throw new Error(`cannot serialize type ${t} as material (use segments)`);
    }
  }
  if (!blocks.length) throw new Error("nothing to serialize — lesson has no segments or material");
  lines.push(blocks.join("\n\n"));
  return lines.join("\n") + "\n";
}

// ---------- parsing ----------

function parseBoolPair(value, lineNo, keys) {
  const out = {};
  for (const part of value.trim().split(/\s+/)) {
    if (!part) continue;
    const eq = part.indexOf("=");
    if (eq <= 0) throw new Error(`line ${lineNo}: bad setting "${part}" (expected key=value)`);
    const k = part.slice(0, eq), v = part.slice(eq + 1);
    if (!keys.includes(k)) throw new Error(`line ${lineNo}: unknown setting "${k}"`);
    if (v !== "true" && v !== "false") throw new Error(`line ${lineNo}: "${k}" must be true/false, got "${v}"`);
    out[k] = v === "true";
  }
  return out;
}

function parseKeyValues(value, lineNo, keys) {
  const out = {};
  for (const part of value.trim().split(/\s+/)) {
    if (!part) continue;
    const eq = part.indexOf("=");
    if (eq <= 0) throw new Error(`line ${lineNo}: bad setting "${part}" (expected key=value)`);
    out[part.slice(0, eq)] = part.slice(eq + 1);
  }
  for (const k of Object.keys(out)) {
    if (!keys.includes(k)) throw new Error(`line ${lineNo}: unknown setting "${k}"`);
  }
  return out;
}

export function parseScriptTxt(text) {
  const rawLines = text.split(/\r?\n/);
  const header = {};
  const blocks = []; // { label, lang, lineNo, lines: [{key, value, lineNo}] , text }
  let cur = null;
  let seenBlock = false;
  const err = (lineNo, msg) => { throw new Error(`script txt line ${lineNo}: ${msg}`); };

  for (let i = 0; i < rawLines.length; i++) {
    const lineNo = i + 1;
    const line = rawLines[i];
    const trimmed = line.trim();
    if (trimmed === "") continue;
    if (trimmed.startsWith("#")) {
      const m = trimmed.match(SETTING_RE);
      if (m && !seenBlock) header[m[1]] = { value: m[2], lineNo };
      continue; // comments anywhere are ignored
    }
    const hm = trimmed.match(HEADER_RE);
    if (hm && !DIRECTIVE.test(trimmed)) {
      seenBlock = true;
      cur = { label: hm[1], lang: hm[2] || null, lineNo, text: null, dirs: [] };
      blocks.push(cur);
      continue;
    }
    if (!cur) err(lineNo, `text outside any block: "${trimmed.slice(0, 60)}"`);
    if (cur.text === null && !DIRECTIVE.test(trimmed)) {
      cur.text = line; // text is exactly one line, verbatim (no trim of inner spaces)
      continue;
    }
    const dm = trimmed.match(DIRECTIVE);
    if (dm) { cur.dirs.push({ key: dm[1], value: dm[2], lineNo }); continue; }
    err(lineNo, `unrecognized line "${trimmed.slice(0, 60)}" — expected a block header, a directive (WORDS:/TR:/SPEAKER:/PRON:/…), or a blank line`);
  }

  // ---- header settings ----
  const need = (k) => {
    if (!(k in header)) throw new Error(`script txt is missing required header "# ${k}:"`);
    return header[k].value;
  };
  const title = need("title");
  const type = need("type");
  const source = (header.source?.value || "segments").trim();
  if (!["segments", "material"].includes(source)) {
    throw new Error(`script txt line ${header.source.lineNo}: "# source:" must be segments or material, got "${source}"`);
  }
  const settings = { speed: null, voices: null, translation: null, subtitles: null, video: null, lengthMax: null };
  if (header.translation_lang) {
    const v = header.translation_lang.value.trim();
    if (!["zh", "en"].includes(v)) throw new Error(`script txt line ${header.translation_lang.lineNo}: translation_lang must be zh or en, got "${v}"`);
    settings.translationLang = v;
  }
  if (header.translation) {
    const kv = parseBoolPair(header.translation.value, header.translation.lineNo, ["generate", "read_aloud"]);
    settings.translation = { generate: kv.generate ?? true, read_aloud: kv.read_aloud ?? true };
  }
  if (header.speed) {
    const kv = parseKeyValues(header.speed.value, header.speed.lineNo, ["ja", "en", "zh"]);
    settings.speed = {};
    for (const [k, v] of Object.entries(kv)) {
      const n = parseFloat(v);
      if (!Number.isFinite(n) || n <= 0) throw new Error(`script txt line ${header.speed.lineNo}: speed ${k} must be a positive number, got "${v}"`);
      settings.speed[k] = n;
    }
  }
  if (header.voices) {
    const kv = parseKeyValues(header.voices.value, header.voices.lineNo, ["ja", "ja2", "en", "en2", "zh"]);
    settings.voices = {};
    for (const [k, v] of Object.entries(kv)) {
      if (k === "zh") { settings.voices.zh = v; continue; }
      const n = parseInt(v, 10);
      if (!Number.isInteger(n)) throw new Error(`script txt line ${header.voices.lineNo}: voice ${k} must be an integer id, got "${v}"`);
      settings.voices[k] = n;
    }
  }
  if (header.subtitles) {
    const v = header.subtitles.value.trim();
    if (!["word", "sentence"].includes(v)) throw new Error(`script txt line ${header.subtitles.lineNo}: subtitles must be word or sentence, got "${v}"`);
    settings.subtitles = { level: v };
  }
  if (header.video) {
    const v = header.video.value.trim();
    if (v === "off") settings.video = { enabled: false };
    else {
      const parts = v.split(/\s+/);
      if (parts[0] !== "on" || parts.length !== 3) throw new Error(`script txt line ${header.video.lineNo}: video must be "off" or "on <karaoke|plain> <720p|1080p>", got "${v}"`);
      if (!["karaoke", "plain"].includes(parts[1])) throw new Error(`script txt line ${header.video.lineNo}: video style must be karaoke or plain, got "${parts[1]}"`);
      if (!["720p", "1080p"].includes(parts[2])) throw new Error(`script txt line ${header.video.lineNo}: video quality must be 720p or 1080p, got "${parts[2]}"`);
      settings.video = { enabled: true, style: parts[1], quality: parts[2] };
    }
  }
  if (header.length) {
    const m = header.length.value.match(/max\s+(\S+)\s+min/);
    if (m) {
      if (m[1] === "unlimited") settings.lengthMax = 0;
      else {
        const n = parseFloat(m[1]);
        if (!Number.isFinite(n) || n < 0) throw new Error(`script txt line ${header.length.lineNo}: length max must be a number of minutes or unlimited, got "${m[1]}"`);
        settings.lengthMax = n;
      }
    }
  }
  const scalarHeader = (k) => {
    if (!header[k]) return undefined;
    const m = header[k].value.match(/^([\d.]+)s$/);
    if (!m) throw new Error(`script txt line ${header[k].lineNo}: "# ${k}:" must look like "8s", got "${header[k].value}"`);
    return parseFloat(m[1]);
  };
  const answerPause = scalarHeader("answer_pause");
  const pauseSec = scalarHeader("pause");

  // ---- blocks ----
  if (!blocks.length) throw new Error("script txt has no blocks — nothing to synthesize");
  const dir = (b, key) => b.dirs.find((d) => d.key === key);
  const dirs = (b, key) => b.dirs.filter((d) => d.key === key);
  const checkDirs = (b, allowed, what) => {
    for (const d of b.dirs) {
      if (!allowed.includes(d.key)) err(d.lineNo, `"${d.key}:" is not valid in a ${what} block (allowed: ${allowed.join(", ") || "none"})`);
    }
  };
  const needText = (b, what) => {
    if (b.text === null || b.text.trim() === "") err(b.lineNo, `${what} block [${b.label}] has no text line`);
    return b.text;
  };

  const lesson = { title, type };
  if (settings.translationLang) lesson.translation_lang = settings.translationLang;
  if (settings.translation) {
    lesson.generate_translation = settings.translation.generate;
    lesson.read_translation = settings.translation.read_aloud;
  }

  if (source === "segments") {
    const segments = [];
    for (const b of blocks) {
      if (!["JA", "EN", "ZH"].includes(b.lang)) err(b.lineNo, `block [${b.label}] in a segments script must be JA, EN or ZH, got "${b.lang ?? "(none)"}"`);
      checkDirs(b, ["WORDS", "TR", "SPEAKER", "PRON"], "segment");
      if (b.lang === "JA" && dirs(b, "WORDS").length > 1) err(b.lineNo, "duplicate WORDS: line in one block");
      if (dirs(b, "TR").length > 1) err(b.lineNo, "duplicate TR: line in one block");
      const s = { lang: b.lang.toLowerCase(), text: needText(b, "segment") };
      const w = dir(b, "WORDS"); if (w) s.words = parseWords(w.value, w.lineNo);
      const tr = dir(b, "TR"); if (tr) s.translation = tr.value;
      const sp = dir(b, "SPEAKER"); if (sp) s.speaker = sp.value;
      const pr = dir(b, "PRON"); if (pr) s.pron = parsePron(pr.value, pr.lineNo);
      segments.push(s);
    }
    lesson.segments = segments;
    return { lesson, settings };
  }

  // material source
  const m = {};
  const jaItem = (b, what, extraKeys) => {
    checkDirs(b, ["WORDS", "TR", "PRON", ...extraKeys], what);
    if (b.lang !== "JA") err(b.lineNo, `${what} block [${b.label}] must be JA, got "${b.lang ?? "(none)"}"`);
    if (dirs(b, "WORDS").length > 1) err(b.lineNo, "duplicate WORDS: line in one block");
    if (dirs(b, "TR").length > 1) err(b.lineNo, "duplicate TR: line in one block");
    const it = { ja: needText(b, what) };
    const w = dir(b, "WORDS"); if (w) it.words = parseWords(w.value, w.lineNo);
    const tr = dir(b, "TR"); if (tr) it.translation = tr.value;
    const pr = dir(b, "PRON"); if (pr) it.pron = parsePron(pr.value, pr.lineNo);
    return it;
  };
  if (type === "article-reading" || type === "dictation") {
    m.sentences = blocks.map((b) => jaItem(b, type === "dictation" ? "dictation sentence" : "article sentence", []));
    if (pauseSec !== undefined) m.pause_sec = pauseSec;
  } else if (type === "listening-practice") {
    m.questions = blocks.map((b) => {
      checkDirs(b, ["WORDS", "TR", "EXPLANATION", "PRON"], "question");
      if (b.lang !== "JA") err(b.lineNo, `question block [${b.label}] must be JA, got "${b.lang ?? "(none)"}"`);
      const q = { audio: { ja: needText(b, "question") } };
      const w = dir(b, "WORDS"); if (w) q.audio.words = parseWords(w.value, w.lineNo);
      const tr = dir(b, "TR"); if (tr) q.translation = tr.value;
      const ex = dir(b, "EXPLANATION"); if (ex) q.explanation = ex.value;
      const pr = dir(b, "PRON"); if (pr) q.pron = parsePron(pr.value, pr.lineNo);
      return q;
    });
    if (answerPause !== undefined) m.answer_pause_sec = answerPause;
  } else if (type === "dialogue") {
    m.turns = blocks.map((b) => {
      checkDirs(b, ["WORDS", "TR", "SPEAKER", "PRON"], "dialogue turn");
      if (!["JA", "EN", "ZH"].includes(b.lang)) err(b.lineNo, `dialogue block [${b.label}] must be JA, EN or ZH, got "${b.lang ?? "(none)"}"`);
      const sp = dir(b, "SPEAKER");
      if (!sp) err(b.lineNo, `dialogue block [${b.label}] is missing its SPEAKER: line`);
      const turn = { speaker: sp.value, lang: b.lang.toLowerCase(), text: needText(b, "dialogue turn") };
      const w = dir(b, "WORDS"); if (w) turn.words = parseWords(w.value, w.lineNo);
      const tr = dir(b, "TR"); if (tr) turn.translation = tr.value;
      const pr = dir(b, "PRON"); if (pr) turn.pron = parsePron(pr.value, pr.lineNo);
      return turn;
    });
  } else if (type === "shadowing") {
    if (blocks.length !== 1) throw new Error(`shadowing script must have exactly one TEXT block, found ${blocks.length}`);
    const b = blocks[0];
    if (b.lang !== "TEXT") err(b.lineNo, `shadowing block must be TEXT, got "${b.lang ?? "(none)"}"`);
    checkDirs(b, ["WORDS", "TR", "PRON"], "shadowing");
    m.text = needText(b, "shadowing");
    const w = dir(b, "WORDS"); if (w) m.words = parseWords(w.value, w.lineNo);
    const tr = dir(b, "TR"); if (tr) m.translation = tr.value;
    const pr = dir(b, "PRON"); if (pr) m.pron = parsePron(pr.value, pr.lineNo);
  } else if (type === "vocab-review") {
    m.words = blocks.map((b) => {
      if (b.lang !== null) err(b.lineNo, `vocab block [${b.label}] takes no language tag`);
      checkDirs(b, ["WORD", "MEANING", "EXAMPLE", "EXAMPLE WORDS", "EXAMPLE TR", "PRON"], "vocab");
      const wd = dir(b, "WORD");
      if (!wd) err(b.lineNo, `vocab block [${b.label}] is missing its WORD: line`);
      const eq = wd.value.indexOf("=");
      if (eq <= 0 || eq === wd.value.length - 1) err(wd.lineNo, `bad WORD: line "${wd.value}" (expected word = reading)`);
      const mn = dir(b, "MEANING");
      if (!mn) err(b.lineNo, `vocab block [${b.label}] is missing its MEANING: line`);
      const item = { word: wd.value.slice(0, eq).trim(), reading: wd.value.slice(eq + 1).trim(), meaning: mn.value };
      const ex = dir(b, "EXAMPLE");
      if (ex) {
        item.example = { ja: ex.value };
        const ew = dir(b, "EXAMPLE WORDS"); if (ew) item.example.words = parseWords(ew.value, ew.lineNo);
        const et = dir(b, "EXAMPLE TR"); if (et) item.example.translation = et.value;
      }
      const pr = dir(b, "PRON"); if (pr) item.pron = parsePron(pr.value, pr.lineNo);
      return item;
    });
  } else if (type === "grammar-lesson") {
    const expl = blocks.find((b) => b.lang === "EXPLANATION");
    if (expl) {
      checkDirs(expl, [], "explanation");
      m.explanation = needText(expl, "explanation");
    }
    m.examples = blocks.filter((b) => b.lang !== "EXPLANATION").map((b) => jaItem(b, "grammar example", []));
  } else if (type === "review-roundup") {
    m.items = blocks.map((b) => {
      const it = jaItem(b, "review item", ["CORRECTION"]);
      const c = dir(b, "CORRECTION"); if (c) it.correction = c.value;
      return it;
    });
  } else {
    throw new Error(`unknown type in script txt header: ${type}`);
  }
  lesson.material = m;
  return { lesson, settings };
}
