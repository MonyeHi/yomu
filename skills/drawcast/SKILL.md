---
name: drawcast
description: Make a narrated whiteboard video (MP4) in which an Excalidraw diagram is drawn step by step while a voice explains it, in Mandarin or English. Use when asked for an explainer video, an animated diagram, a narrated walkthrough of an architecture, algorithm or process, or a video version of an Excalidraw sketch. The AI writes a compact JSON script (cheap in tokens); speech, drawing and encoding all run locally.
---

# drawcast

drawcast renders a JSON script (narration plus timed Excalidraw drawing actions) into an MP4 with a
locally synthesized voice. You write the script; the `drawcast` command checks and renders it.

## Install location

Drawcast itself is not in this skill; it is installed separately. The directory
where you installed Drawcast is referred to below as `$DRAWCAST_HOME`; set the
`DRAWCAST_HOME` env var to it so the helpers find the install. Run the CLI as
`node $DRAWCAST_HOME/dist/cli.js <command>`. Node >= 22.12 (verified on
Node 24). v2 has no built-in voices: narration is synthesized separately
(Kokoro / ZipVoice, below) and passed to `render` with `--narration`. The
helpers for all of this live in `helpers/` in this skill;
`helpers/render-checked.mjs` is the enforced entry point for 板书 videos
(checks first, then synthesis, render, mix — see Steps).

Environment variables the helpers read; set the ones whose locations differ
from a conventional layout under your home directory:

| Variable | Meaning |
|---|---|
| `DRAWCAST_HOME` | Drawcast v2 install (contains `dist/cli.js`, `models/`, `node_modules/sherpa-onnx-node`) |
| `DRAWCAST_V1_HOME` | old v0.1.0 install (ZipVoice assets, narration checker tokenizer) |
| `DRAWCAST_CACHE_DIR` | model cache root; ZipVoice model + vocos in its `models/` subdir |
| `DRAWCAST_BROWSER` | headless Chrome binary for render/snapshot |
| `YOMU_DATA_DIR` | learner's Yomu data dir (furigana gate) |
| `VOICEVOX_ENGINE_DIR` | dir containing the VOICEVOX `run` binary |
| `VOICEVOX_URL` | VOICEVOX engine API base (default `http://127.0.0.1:50021`) |

## 首次安装 (first-use setup)

When asked to generate a video and Drawcast is not installed, install it first
instead of failing. Models and engines are large and are NOT in the repo; they
download at first use.

1. Clone Drawcast into `$DRAWCAST_HOME`: `MonyeHi/drawcast` if you have access
   (private repo, needs the owner's auth — it already carries the `ja` field
   and narration helpers). Otherwise clone upstream
   `https://github.com/gaojude/drawcast` at tag `v2.0.0` (MIT) and apply this
   skill's `ja-field.patch` (`git apply ja-field.patch` in the clone) — without
   it, scripts carrying a `ja` field fail the format check.
2. Build: `cd $DRAWCAST_HOME && npm install && npm install sherpa-onnx-node@^2.0.3 && npm run build`.
   (Upstream `package.json` does not list sherpa-onnx-node; the narration
   helpers need it in `$DRAWCAST_HOME/node_modules`.)
3. Kokoro model (English narration, the default): put the sherpa-onnx
   `kokoro-en-v0_19` package at `$DRAWCAST_HOME/models/kokoro-en-v0_19/`
   (`model.onnx`, `voices.bin`, `tokens.txt`) and the English lexicon at
   `$DRAWCAST_HOME/models/lexicon-en-us.txt`, then add the `imasu` entry to
   the lexicon (see Kokoro OOV below). Exact download source for the
   sherpa-onnx package: to-confirm (the model README points at
   https://huggingface.co/hexgrad/Kokoro-82M). Do not invent a URL; if you
   cannot obtain the package, say so and stop — no English narration without it.
4. ZipVoice model (only if Mandarin narration is needed): download
   `https://github.com/k2-fsa/sherpa-onnx/releases/download/tts-models/sherpa-onnx-zipvoice-distill-int8-zh-en-emilia.tar.bz2`
   and `https://github.com/k2-fsa/sherpa-onnx/releases/download/vocoder-models/vocos_24khz.onnx`
   into `$DRAWCAST_CACHE_DIR/models/` (untar the first there; ~180 MB total).
   ZipVoice also needs the v0.1.0 tree at `$DRAWCAST_V1_HOME` for
   `assets/lexicon-en.txt.gz` and `assets/voices/{sol,lin}.wav`, and
   `helpers/check-narration.mjs` needs its `src/voice/*.ts`. Where to obtain
   the v0.1.0 tree: to-confirm.
5. VOICEVOX engine (Japanese audio): install the VOICEVOX Engine build for
   your OS (verified: 0.26.2, `linux-cpu-x64`; ~4 GB, OS-specific builds) and
   point `VOICEVOX_ENGINE_DIR` at the directory containing its `run` binary;
   `helpers/voicevox-ja.mjs` starts it on demand. Exact download source:
   to-confirm. Without the engine there are no Japanese clips — say so
   honestly instead of silently dropping the `ja` audio. Needs system
   `ffmpeg`/`ffprobe` on PATH.
6. Headless Chrome (~283 MB) downloads on first render/snapshot. If that
   download is blocked in your environment, point `DRAWCAST_BROWSER` at an
   existing chrome-headless-shell binary. v2 encodes with its bundled
   `ffmpeg-static`.
7. Verify with a tiny test render (one short step, English narration, no
   `ja`) through `helpers/render-checked.mjs` before promising real videos.

Rendering takes roughly as long as the video is; speech is cached, so
re-rendering after changing only the drawing is faster.

## Steps

For a 板书 video, the enforced entry point is
`node helpers/render-checked.mjs <script.drawcast.json> <output.mp4>` — it runs
the checks below in order and refuses to render on any failure. The steps are
what it does, and the manual equivalent. `drawcast <command>` below means
`node $DRAWCAST_HOME/dist/cli.js <command>`.

1. Run `drawcast guide` and read all of it. It is the reference for the script format, and it is the
   version that matches the installed command. Do not write a script from memory.
2. Decide what the video should show before writing JSON: what goes on the canvas, in what order, and
   what is said as each part appears. Aim for one idea per step.
3. Write the script to `<name>.drawcast.json`. Do NOT put a top-level `"voice"` key in it — v2
   removed built-in voices and rejects the key; the narration voice is chosen by the synthesis
   step below, not the script.
4. If the script has `ja` (Japanese audio, below), run `node helpers/voicevox-ja.mjs prepare` before step 5 —
   it sets the pauses the Japanese clips need.
5. Run `drawcast check <file>` and fix every error and warning it reports.
   Then run `node helpers/check-diagrams.mjs <file>` (in this skill)
   and fix every violation — a lines-only script blocks the render (see the
   diagrams rule below). Then run `node check-furigana.mjs <file>` in the same
   directory and fix every violation it reports — a non-mastered word without
   its board reading or its `ja` clip blocks the render (see the furigana
   rule below). Order is structural first: format, then diagrams, then
   furigana — `render-checked.mjs` enforces the same order.
6. Run `drawcast snapshot <file>` and look at the PNG it writes. Fix anything that overlaps, is cut
   off, or is hard to read, then check again. Use `--step <n>` to see the canvas partway through.
7. Synthesize the narration (see "Narration engines" below): `drawcast narration export <file>`
   writes a sentence request; run `helpers/kokoro-narrate.mjs` (English) or `helpers/zipvoice-narrate.mjs`
   (Mandarin) on it to produce per-sentence WAVs and a result JSON.
8. Run `drawcast render <file> --narration <result.json>`. It prints the path of the MP4.
9. If the script has `ja`, run `node helpers/voicevox-ja.mjs mix <rendered.mp4> <script>` after step 8 — the render
   alone leaves silent gaps; the mix fills them with the Japanese speech. Give the `-ja.mp4`
   path to the user.

## Voice and language defaults

Default: English narration with Kokoro, female voice **af_heart** (sid 0 in the
kokoro-en-v0_19 package — its default female voice), via `kokoro-narrate.mjs`.
Monye chose it on 2026-11-30 after listening to Kokoro vs ZipVoice sol on the same
s10 script. Board writing: Japanese for the target-language content, English for
labels, headings and short explanations. Mandarin narration only if the user asks
for it — then ZipVoice **lin** via `zipvoice-narrate.mjs --voice lin` (the female
Mandarin voice). ZipVoice **sol** (`--voice sol`, the default) is the English
fallback if Kokoro ever fails. Do not re-render an existing video just to change
its language. Never put a `"voice"` key in a script — v2 rejects it.

## Narration engines (v2 — no built-in TTS)

`drawcast narration export <script>` writes a request JSON: `{ version: 1,
fingerprint, steps: [{ sentences: [{ id, text, tokens }] }] }`. A synthesis
helper reads it, speaks every sentence to a WAV, and writes a result JSON
`{ version: 1, fingerprint, sentences: [{ id, audio }] }` (audio paths relative
to the result file). `render` checks the fingerprint matches the script, then
uses the recordings. `startMs`/`endMs`/`tokenStartsMs` are optional — omit them;
v2 times the words itself.

Helpers (all in `helpers/` in this skill; set `DRAWCAST_HOME` to the Drawcast install):

- `node helpers/kokoro-narrate.mjs <request.json> <wav-out-dir> <result.json>` — English,
  Kokoro (sherpa-onnx kokoro-en-v0_19, sid 0 = af_heart). The default.
- `node helpers/zipvoice-narrate.mjs <request.json> <wav-out-dir> <result.json> [--voice sol|lin]`
  — ZipVoice (the cached sherpa-onnx-zipvoice-distill-int8-zh-en-emilia model,
  reference voices in the v0.1.0 install's `assets/voices/`, under `$DRAWCAST_V1_HOME`). `--voice lin` for
  Mandarin, `--voice sol` (default) for English. Mandarin fallback and English
  fallback. Its tokenization is ported 1:1 from v0.1.0, so Mandarin speech matches
  the old pipeline (including the 多音字 and tone-sandhi behaviour below).
- `wav-io.mjs` — shared WAV read/write used by both helpers.

Timing reference (7-step s10 script, 14 sentences, 2026-11-30): Kokoro synthesis
~69–79 s, ZipVoice ~166 s; render ~23 s and mix ~6 s either way; whole video
~111 s with Kokoro vs ~195 s with ZipVoice. Kokoro also speaks faster (43 s of
audio vs 51 s), so its video runs shorter.

### Kokoro OOV preprocessing — words it skips silently

Kokoro's frontend skips words it cannot phonemize instead of guessing, and
sherpa-onnx logs `Skip unknown token` / OOV for them. Check the synthesis
stderr for `Skip` after every run — zero such lines is the pass condition.
`helpers/kokoro-narrate.mjs` preprocesses the sentence text before synthesis:

- Em/en dash (`—`, `–`) → `", "` — the dash is an OOV skip (found in s2.1 and
  s3.2 of the s10 script, 2026-11-30). Add new problem characters here, not in
  the scripts.
- `imasu` is spoken, not respelled: it has a lexicon entry in
  `$DRAWCAST_HOME/models/lexicon-en-us.txt`
  (`imasu || i m ɑ s uː`, "ee-mah-soo", added 2026-11-30). To add another word,
  append a line in the same `word || space-separated phones` format, in sorted
  position. Caveat: the `ˈ` stress marker must attach to the preceding consonant
  (`sˈ`, `lˈ` — as in `sushi`, `hello`); a vowel-initial `ˈi` is an unknown token
  and gets skipped, so for a vowel-initial stressed syllable omit the marker.
  Verify a new entry by synthesizing the word and checking stderr has no `Skip`
  line and the WAV is longer than the skipped version.

## Referring to Japanese words naturally (Mandarin/English narration)

Neither narration voice can say Japanese: kana in `say` are silently dropped, and
kanji are read with the voice's own language's pronunciation (Mandarin for ZipVoice;
Kokoro's English frontend skips them). So the canvas shows the real Japanese; the
narration refers to it without having to pronounce it. Never put raw kana or kanji
in `say` expecting a Japanese reading.

### Vary the handle — never "这个词" / "this word" twice in a row

Refer to the same word a different way each time, using what is true about it:

- by meaning: 表示"吃"的那个动词 / the verb that means "to eat"
- by position: 句子开头的那个 / the one at the start of the sentence
- by form: 带长音的那个 / the one with the long vowel; 五段动词的那个
- by role: 做主语的那个 / the one doing the subject's job
- by contrast: 跟刚才那个相对的 / the opposite of the one before
- by example: "我吃饭"里的动词 / the verb in "I eat rice"
- by pointing: 看这里 / look here — with a `point` action on the word

Let the drawing and the pointer carry the reference whenever they can: if the word
appears on the canvas at the same moment, the narration often needs no verbal handle
at all — say what happens to it, not what it is called.

### When the sound itself must be spoken

Only when the listener needs to hear roughly what the word sounds like, use a
sound-alike spelling — and always show the real kana on the canvas at the same moment,
so ear and eye connect. Both tricks are recognizable, neither teaches correct
pronunciation; never present the approximation as the pronunciation.

- Mandarin narration: Chinese characters that sound like the Japanese, using
  the STANDARD transliteration, not an ad-hoc pick: う = 乌, え = 埃, ら行 =
  拉莱鲁罗 (ら = 拉, れ = 莱, る = 鲁). Do not use 诶 for え (it is an
  interjection, "hey") or 啦 for ら (neutral tone) — both sounded wrong in the
  first videos (2026-11-24). Mandarin tones, approximate.
- English narration: respell the romaji as ONE word, the way it sounds: 食べる as
  "taberoo" (verified through the guesser: it reads "tah-BEH-roo"), こんにちは as
  "koneechee wa". Do not hyphenate syllables ("tah-beh-roo"): each piece gets its own
  stress and comes out staccato.

Use these sparingly — a narration full of respellings turns into a spelling lesson. One
spoken handle per word is enough; after that, refer by meaning, position, or pointing.

### Japanese audio with VOICEVOX — the `ja` field

Neither narration voice can say Japanese, but the listener should still HEAR the Japanese —
not just a respelling. VOICEVOX (local engine, free, no key) speaks real Japanese. A step
can carry a `ja` field: the Japanese to speak in that step's pause, as text or a list of
texts. The renderer ignores `ja`; the helper speaks it. (The `ja` field is a local
addition to v2, ported from the v0.1.0 patch — see the install section.)

```json
{ "say": "Listen to the whole sentence first.", "ja": "国連開発計画の横須賀恭子代表は、「被害がとても大きく、復興には何年もかかります。」", "do": [ ... ] }
```

Workflow (helper: `node helpers/voicevox-ja.mjs` in this skill):

1. Write the script with `ja` on the steps where hearing the Japanese matters.
2. `node voicevox-ja.mjs prepare <script>` — starts the VOICEVOX engine if it is not
   running, synthesizes every `ja` (default speaker 2, 四国めたん ノーマル; `--speaker N`
   to change), saves the WAVs in `.ja/` next to the script (re-running reuses them),
   measures each clip, and sets the step's `pause` to fit it (clip + 0.3 s). It also
   writes `.ja/<name>.manifest.json`.
3. `drawcast check`, `snapshot`, narration export + synthesis, `render --narration`
   as usual. The render leaves a silent gap after each such step's narration.
4. `node voicevox-ja.mjs mix <rendered.mp4> <script>` — finds the long silences in
   the rendered video and overlays each Japanese clip into its gap, 0.35 s after the
   narration ends. Writes a NEW file (`<rendered>-ja.mp4`); never overwrites. If the
   number of gaps does not match the manifest, it refuses to mix — check the pauses
   and re-render.

When to use `ja`: the full sentence once, so he hears it whole, and key words as they
are introduced (one per step, spoken as the word appears on the canvas). Do not put
`ja` on every step — only where hearing the Japanese itself matters. The English
narration still refers to words naturally (by meaning, position, or pointing); the
Japanese clip is the hearing, not the explanation.

Engine: the `run` binary in `$VOICEVOX_ENGINE_DIR`, API on `http://127.0.0.1:50021`
(override with `VOICEVOX_URL`; verified with VOICEVOX Engine 0.26.2). The helper starts it on demand; it
stays running afterwards. If a video is ever published or shared publicly, credit
VOICEVOX and the voice used, as its terms require.

### Non-mastered words must be visible on the board — furigana rule (2026-12-01)

Monye found 中には missing from the s7 video: the word was only explained
in English narration, never shown with a reading and never read aloud in
Japanese. Rule from now on, for every 板书 script:

- Before authoring/rendering, look up every Japanese word's status in the
  Yomu archive (`$YOMU_DATA_DIR/archive/v1/learning/*.jsonl`,
  `data.{lemma, reading, status}`): `known` = 已掌握, `learning` = 学习中,
  `encountered` = 已遇见. A word is **non-mastered** when its status is
  `learning` or `encountered`, or it is absent from the archive.
- For EVERY non-mastered word, all three must hold:
  (a) it has its own board line/chunk, and that line carries its reading in
  parentheses right after the kanji — 中（なか）には, 待（ま）つ,
  直（なお）そう, 自分（じぶん）たち. The board draws plain text, so
  parenthetical readings are the mechanism; there is no ruby on the board.
  (b) the step that lists the word has a `ja` field containing the word, so
  it is read aloud in Japanese.
  Mastered (`known`) words stay plain, no parenthetical reading.
- The full-sentence display lines (the sentence shown whole in the first/last
  steps) stay plain; the annotation lives on the chunk/word lines. But a word
  in the full sentence must still be taught on a chunk line somewhere.
- Phrases/compounds segment into the archive's lemmas (中には → 中 なか;
  待つのではなく → 待つ まつ). If a reading is missing from the archive,
  look it up (Jisho) — never guess.

This is enforced by code, not just by this paragraph: `check-furigana.mjs`
(in `helpers/` in this skill) takes a
script JSON, looks up every word, and exits non-zero listing every
violation. Run it before rendering; `render-checked.mjs` runs it third —
after the format check and the diagrams gate — and refuses to render on
failure. The render must not proceed on a failing check — fix the script,
never skip the gate.

### Diagrams, not just lines of text — diagrams rule (2026-12-01)

The visual format is the DEFAULT for all new videos (see "Visual diagrams"
below), but until now it was only a written rule — and the s7 v2 furigana
re-render (2026-12-01) proved it: it passed the furigana gate and still came
out lines-of-text style, because nothing checked for diagrams. Rule from now
on: a script is **lines-only** and the render is refused when it contains no
diagram element at all, or its diagram elements appear in only one step.
A diagram element is any added/updated canvas element whose `type` is not
`"text"` — rectangle, ellipse, arrow, line, or any future shape type.
Plain text never counts against the script (titles, glosses and labels are
text by nature). `point` / `send` / `pulse` animate existing elements and do
not count.

This is enforced by code: `helpers/check-diagrams.mjs` (in this skill)
takes a script JSON and exits non-zero listing what is missing.
`render-checked.mjs` runs it as the second check, after the format check
and before the furigana gate, and before any synthesis or render work. Fix
the script — draw the structure, the merge, the chain — never skip the gate.

Stated limit: the check guarantees "the video draws diagrams", it cannot
judge whether the diagrams are good, clear, or the right pattern for the
point. A script with two stray arrows passes; the snapshot review is still
the eye check.

### Anti-patterns

- "这个词……这个词……这个词" / "this word … this word … this word" in consecutive steps.
- Raw kana in `say` (silence) or kanji in `say` (Mandarin reading).
- Respelling every Japanese word instead of referring to it.
- Naming the word when the pointer and drawing already show which one it is.

## Narration quality: polyphonic characters and pauses

(Mandarin via ZipVoice only — Kokoro's English narration has no Chinese characters.
ZipVoice's tokenization is ported 1:1 from v0.1.0, so everything below still applies
to Mandarin scripts.)

### 多音字 (polyphonic characters) — the voice cannot use context

The Chinese lexicon lists exactly ONE reading per character (68,037 lines), and
the tokenizer takes the first entry. Dictionary words carry their own correct
tones (音乐, 重新, 假期 are fine as words), but a 多音字 standing alone — or in
a combination the dictionary does not list — always gets the lexicon's single
reading, whatever the sentence means. Three characters have a hardcoded
standalone override in the ported tokenizer: 长 → cháng, 得 → de (neutral),
地 → de (neutral). There is no way to ask for another reading: the fix is to
rewrite the sentence so the character is gone.

Real misreads from the first video (found by running the tokenizer over the
narration, 2026-11-24): "得单独记" came out as neutral "de" (needed děi);
"长这样" came out as cháng (needed zhǎng). Fixed by rewriting: "要单独记住",
"变化之后是这个样子".

Watchlist — the traps most likely in teaching narration (what the voice actually
says alone): 得 [de, never děi], 长 [cháng, never zhǎng], 行 [xíng, never háng],
重 [zhòng], 还 [hái], 乐 [lè], 和 [hé], 说 [shuō], 看 [kàn], 假 [jiǎ],
更 [gèng], 都 [dōu], 场 [chǎng], 地 [de, never dì]. When one appears, ask: is
the needed reading the lexicon's? If not, rewrite — do not hope the model
guesses.

Verify before rendering: `node helpers/check-narration.mjs <script>` (it reads the v0.1.0 drawcast
tree (`$DRAWCAST_V1_HOME`) — it runs the same tokenization the ZipVoice
helper ports) prints the exact tokens the voice will use for every step and flags
watchlist characters. Read the tones of anything flagged.

### Third-tone sandhi across word boundaries

The tokenizer applies tone sandhi only INSIDE a dictionary word or segmented
word — never across a word boundary. So two third-tone characters next to each
other in different words are both spoken as full third tones, which sounds
wrong (real speech always raises the first). There is no way to force the
sandhi: rewrite to break the pair apart. Found in the second video
(2026-11-24, confirmed by the probe): 有两个 (yǒu liǎng) → "不规则的就两个";
两点 (liǎng diǎn) → "要注意两件事"; 口语里 (yǔ lǐ) → "口语还有个…".
`check-narration.mjs` flags adjacent tone-3 pairs as `tone3:` — the script
must show `-` on every step before rendering.

### Pauses — sentences need room to breathe

In v2 the sentence timing comes from the recorded narration audio itself — the
0.35 s gap between steps (`STEP_GAP` in `src/player/compile.ts`) is unchanged, and
`pause` still works the same way (verified 2026-11-30: LEAD_IN 0.5, STEP_GAP 0.35,
TAIL 1.0, same as v0.1.0). That is too tight for teaching. Two skill-level
controls, no code change needed:

- `pause` after a step adds that many seconds of silence. For teaching, put
  `"pause": 0.8` after most steps, `1.0`–`1.2` after a step where a rule lands or
  an example finishes. (`voicevox-ja prepare` overwrites `pause` with the Japanese
  clip length + 0.3 s on steps that have `ja`.)
- Prefer one sentence per step when the sentence is a complete thought that
  deserves a breath. Keep two or three sentences in a step only when they flow
  as one breath (a setup and its immediate payoff).

A silent step (`{ "duration": 0.8 }` with no `say`) also works for a beat with
nothing happening, but `pause` is usually enough.

## Visual diagrams

This is the DEFAULT for all new videos — Monye chose it on 2026-11-30 after watching the s10 visual demo ("much better"). Lines of words are the fallback. When the point is a structure, a change, or a sequence, draw it. Patterns that worked in the s10 visual demo
(the s10 visual demo, script `s10-visual.drawcast.json`):

- Structure boxes + particles on arrows: one box per chunk (nouns blue, verb
  green), arrows between them carrying the particle as the label (は/に/を).
  A role word above each box (topic / to whom / what / doing what), an English
  gloss below. `point` each box as it is named; `send` a dot along the arrows
  for the reading flow.
- Merge diagrams for compounds and rendaku: part boxes + `+` + arrow → result
  box, reading and meaning under it. For rendaku add a yellow badge with the
  voicing (くに → ぐに, "voiced: k → g") and a small parallel row
  (人 + 人 → ひとびと).
- Chain for verb forms and time: boxes in a row with arrows
  (求める → 求めて → 求めています), a gloss under each, a label above the last
  ("ongoing action").
- Before/after morph for corrections: the wrong reading in red with a line
  struck through it, arrow → the right reading in green. Or `update` the text
  in place (duration 0 switches it in the same frame).
- One picture, built up: keep the structure diagram on screen for the whole
  video and do the detail work in a strip below it (y 440–600); `remove` each
  detail before the next. End on the whole picture.
- Check the sheet: `check` catches overlaps, but only the eye catches a label
  covering its arrow (keep arrows between boxes at least ~80 units long) or a
  reading grazing its box. Take `snapshot --step` close-ups of the busy steps.

Warning — pauses and the `ja` mix: `voicevox-ja mix` matches Japanese clips
to the long silences in the render. A manual `pause` on a step WITHOUT `ja`
creates a silence the mixer can mistake for a `ja` gap, shifting every later
clip one step early (happened on the first visual s10 build). Rule: in a
script that uses `ja` + mix, give a `pause` only to steps that have `ja`;
other steps get no pause — the 0.35 s step gap is enough.

## Notes

- Narration languages: English (Kokoro af_heart) and Mandarin (ZipVoice lin).
  Japanese is spoken by VOICEVOX through the `ja` field (see above) — never put
  raw kana or kanji in `say` expecting a Japanese reading.
- English words inside a Chinese sentence are less reliable than either language alone (about two in
  three recognised in the authors' tests); prefer single-language sentences where it matters.
- Word timing inside a sentence comes from the recorded narration audio (v2 can
  also take per-token timings in the result JSON, but the helpers omit them and
  v2 estimates them itself).
- There is no audio besides the narration.
- Every re-render gets a NEW filename — overwriting made his app show the cached
  first version (2026-11-24). The mix step already writes a new file (`-ja.mp4`);
  the render output itself must also be a fresh name each time.
- If a command fails, read its message: it says what is missing.
- Nothing is sent anywhere: speech, drawing and encoding all happen locally.
