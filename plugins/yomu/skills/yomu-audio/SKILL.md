---
name: yomu-audio
description: Generate spoken Japanese audio lessons from a script with local TTS (VOICEVOX Japanese, Kokoro English, ZipVoice Mandarin) plus timed subtitles (.srt/.vtt) and an optional karaoke subtitle video. Use when Monye asks for an audio lesson, listening practice, shadowing, a read-aloud, or a video with subtitles for Japanese study. Local only — no NotebookLM, no usage limits.
version: 1.0.0
---

# yomu-audio — local TTS audio lessons with timed subtitles

Script (JSON) → spoken audio (local TTS) → word-level timings → mp3 + .srt/.vtt
→ optional subtitle video (ffmpeg burn-in, karaoke word highlight). After a
lesson is generated it is auto-indexed into embed-search (in-scope types only).

## When to use it

- Monye asks for an audio lesson, a read-aloud, listening practice, shadowing,
  a dialogue, a vocab/grammar review, dictation, or a review roundup.
- He wants a **video with subtitles** for a lesson (karaoke word highlight).
- He wants to listen at work — audio lessons have no usage limit and any length.

## Rules (his, do not bend)

- **Confirmation rule**: when starting a generation, if he did NOT say "use
  default settings", ask whether to use the default config and let him clarify
  (type, speed, voices, material, length) before running. If he says use
  defaults, run with `config.json` as-is.
- **Two checkpoints, kept distinct**: (1) the **config confirmation** above
  (before the script is generated); (2) the **script confirmation** — after
  the script is generated, he gets the review txt (see "Script review") and
  confirms or edits it; only then does synthesis run. Never merge the two
  into one ask.
- **Script review ON by default**: `script_review: true` in config.json.
  `--skip-review` bypasses it, only for quick runs he explicitly asks for.
  When he supplies the script directly (no auto-generation), no review step
  is needed.
- **Audio must be easy**: review/familiar material only, simple Japanese, slow
  and clear (his NotebookLM audio test verdict, 2026-11-30 — he could not
  understand most of it). Never build a lesson from brand-new hard material.
- **Local only.** Read `~/workspace/yomu-data` read-only (never write to it).
  Do not touch existing media files. Keep everything under `~/workspace`.
- **File naming**: `{summary}-{type}[-{notable}]-{YYYYMMDD}` shared by all files
  of one lesson (.mp3/.srt/.vtt/.mp4/.manifest.json). Summary = short accurate
  summary of the material (4–8 chars). Type = the Chinese type label. Notable =
  only non-default settings that change the output (e.g. `英译`, `0.75速`);
  omit when everything is default. Collision: append -2, -3. **Accuracy**:
  the Nepal article is about the landslide aftermath and rebuilding lives
  （ネパールの土石流から3か月 生活の再建が難しい状況） — it is NOT an
  earthquake; never call it 尼泊尔地震.
- **Media library**: do NOT register a lesson in the media library space until
  Monye has verified the file himself and confirmed. When he confirms, the
  registration step is: source `yomu`, tag the card with the audio type
  （文章朗读/听力练习/…), and add a small button on the card to expand the exact
  config used for that generation (speed, voices, subtitle level, video
  on/off, translation settings). NOTE (open item, 2026-11-30): the space
  currently accepts source `yomu-audio` (added for this skill); Monye wants
  the source marked `yomu` — align the two when the first lesson is
  registered (rename the space's source value to `yomu`, or confirm
  `yomu-audio` is fine).

## The 8 audio types

| id | label | material |
|---|---|---|
| `article-reading` | 文章朗读 | sentences: `{ ja, words, translation }` — JA read, then translation read aloud |
| `listening-practice` | 听力练习 | questions: `{ audio: { ja, words }, explanation }` — question phase: JA only + answer pause (default 10 s, translation NOT read); review phase: replay + translation + explanation |
| `dialogue` | 对话 | turns: `{ speaker: A/B, lang, text, words }` — A = main voice, B = second voice (ja2/en2) |
| `shadowing` | 跟读练习 | `{ text, words, translation }` — per chunk: normal (1.0x) → slow (0.75x) → translation (if enabled) → prompt "Please repeat after me" → blank pause (pause_multiplier × chunk normal duration) → next chunk; then one full normal-speed read-through |
| `vocab-review` | 词汇复习 | words: `{ word, reading, meaning, example? }` — JA word → meaning (translation lang) → example |
| `grammar-lesson` | 语法讲解 | `{ explanation, examples: [{ ja, words, translation }] }` — explanation in the translation language, then examples |
| `dictation` | 听写练习 | sentences: `{ ja, words, translation }` — JA read → pause (default 8 s) → JA read again → translation reveal |
| `review-roundup` | 复习串讲 | items: `{ ja, words, correction }` — JA target + correction (translation lang); can draw on his mistakes from the archive |

## Workflow (two-phase — script review first, synthesis second)

```bash
cd ~/workspace/tools/yomu-audio
# 1. Write a lesson JSON (see "Lesson script format" below), or build one
#    from material with the type builders in build.mjs.
# 2. Estimate first (no synthesis) — the cap check runs here too:
node build.mjs <lesson.json> --estimate-only
# 3. Script phase — generate the script, write the review txt, STOP (exit 4):
node build.mjs <lesson.json> --script-only
#    → writes <basename>.script.txt in the outputs dir. Send the txt to
#      Monye in chat; he confirms or sends back an edited txt.
# 4. Synthesis phase — parse the txt (or the confirmed lesson), run the
#    homograph scan, then synthesize → subtitles → video:
node build.mjs <basename>.script.txt --video
#    --max-minutes N / --target-minutes N override the config length settings.
#    --style plain = whole sentences, no word highlight (and no per-word
#    synthesis — see "Performance").
#    --quality 1080p for 1920x1080. --skip-scan skips the homograph scan.
#    --skip-review bypasses the review stop (JSON input only, quick runs).
# Outputs land in ~/workspace/your_files/ (mp3, srt, vtt, mp4, manifest.json);
# the lesson record goes to lessons/<basename>.lesson.json.
# 5. Verify (see "Verification"), then deliver the file in chat.
#    Do NOT register in the media library until he confirms (see Rules).
# Note: a plain `node build.mjs <lesson.json>` (no --script-only) also stops
# at the review txt when script_review is on — the txt is the default gate.
```

## Script review — the txt format

`node build.mjs <lesson.json> --script-only` writes `<basename>.script.txt`
(same basename as the outputs, same dir) and exits 4 ("awaiting review" —
not an error). The txt is the script Monye reads and edits:

- **Header** (`#` comment lines): title, type, source, translation lang,
  translation generate/read_aloud, speeds, voices, subtitle level, video
  on/off + style + quality, length cap + estimate, basename, and edit notes.
  The header settings are parsed back and applied (config ← header ← CLI).
- **Body**: one block per segment, in order, blank-line separated. Block
  header `[N] LANG` (N is a display label only — ORDER is what matters),
  then the text on exactly one line, then type-specific directives:
  `WORDS: a=b | c=d` (JA word readings), `TR:` (translation),
  `SPEAKER:` (dialogue), `PRON: word=IPA` (explicit pronunciation — see
  "Homographs"), `EXPLANATION:`, `MEANING:`, `EXAMPLE:`, `CORRECTION:`.
  Per-type shapes: article-reading/dictation `[S#] JA` + TR; listening
  `[Q#] JA` + TR + EXPLANATION; dialogue `[T#] LANG` + SPEAKER; shadowing
  a single `[1] TEXT`; vocab `[W#]` + WORD/MEANING/EXAMPLE; grammar
  `[0] EXPLANATION` + `[E#] JA`; review `[R#] JA` + CORRECTION.

```txt
# yomu-audio script — review this file, edit if needed, then confirm to synthesize.
# title: 尼泊尔生活重建
# type: article-reading
# translation_lang: en
# translation: generate=true read_aloud=true
# speed: ja=1 en=1 zh=1
# voices: ja=2 ja2=8 en=0 en2=1 zh=lin
# subtitles: word
# video: off
# length: max 30 min, estimate ~0.4 min
# basename: 尼泊尔生活重建-文章朗读-英译-20261130

[3] JA
冬に向かっていて、人々が安全な場所で暮らせるようにすることが大切です。
WORDS: 冬=ふゆ | 人々=ひとびと | 安全=あんぜん | 大切=たいせつ | です=です
TR: As winter approaches, it is important that people can live in safe places.

[4] EN
As winter approaches, it is important that people can live in safe places.
TR: 冬に向かっていて、人々が安全な場所で暮らせるようにすることが大切です。
```

- **Edits flow through**: change a word, fix a translation, delete a whole
  block, or reorder blocks — the parse rebuilds the lesson from the txt.
  Re-running the same txt replaces its outputs (basename comes from the txt
  filename, so a title edit inside never renames the outputs).
- **Strict parsing**: a line that cannot be parsed fails the build with a
  clear error naming the line number — content is never silently dropped.
  A type change that breaks the block shape also fails loudly.
- **No annotation section in the txt**: the review txt is plain script only.
  Homograph annotations are applied AFTER his confirmation (see below).

## Homographs — per-word pronunciation annotations (TTS only)

**The bug that started this** (2026-11-30): Kokoro read "live" in "people
can live in a safe place" as /laɪv/ (noun, "live broadcast") instead of
/lɪv/ (verb). Root cause: the sherpa-onnx Kokoro phonemizer is
**lexicon-only** (espeak-ng is deprecated/ignored in this build; the
`espeak-ng-data` dir is dead weight). The lexicon entry `live || lˈ a ɪ v`
holds the noun form, so the verb is misread. **The lexicon must NOT be
edited** — a global entry cannot distinguish senses.

**What the build honors (verified, do not re-derive by guessing)**:
- `[[...]]` (espeak phoneme blocks): NOT honored — the token is OOV-skipped,
  and an input of only OOV tokens **segfaults** the native process (exit 139,
  uncatchable). `[...]` (misaki IPA): NOT honored — token skipped, "live"
  stays /laɪv/ (sentence duration unchanged at 1.956 s).
- **Respelling WORKS**: replace the word in the TTS input with a different
  token the lexicon pronounces the wanted way — "liv" is in the lexicon as
  `liv || lˈ ɪ v`; "live" → "liv" shortens the sentence 1.956 s → 1.881 s.
  Subtitles/display always keep the plain word; only the TTS input changes.

**Mechanism**: the script carries an optional per-word IPA
(`PRON: word=IPA` in the txt, or `pron: { word: "ipa" }` on a segment).
`lib/pronounce.mjs` maps IPA → respelling (verified entries only — see
below); the respelling goes into the TTS text, the display word is kept for
subtitles/ASS. Each occurrence is decided by its meaning in that sentence.

**Respelling table** (`lib/pronounce.mjs`, `RESPELLINGS` — verified entries
only; add a new entry only after the same two checks: lexicon line +
duration comparison):

| word | IPA | respelling | note |
|---|---|---|---|
| live | /lɪv/ (verb) | `liv` | lexicon default is /laɪv/ |
| read | /rɛd/ (past) | `red` | lexicon default is present /riːd/ |
| lead | /lɛd/ (noun, metal) | `led` | lexicon default is verb /liːd/ |

No verified respelling exists for close /kloʊz/ ("cloze" is not in the
lexicon) or wind /waɪnd/ ("wynd" is not in the lexicon) — those are flagged,
never guessed.

**OOV segfault guard**: `lib/pronounce.mjs` validates every English word
against the lexicon before isolated synthesis (`checkWordsInLexicon` —
possessives/contractions handled, pure numbers skipped) and fails loudly
naming the word, so a zero-lexicon-token input never reaches the native
process.

**Auto-scan (Monye's rule, 2026-12-01)** — runs AFTER the script is
confirmed, BEFORE synthesis:
1. Script generated → review txt (plain script only) → send to Monye
   immediately. No dictionary lookups before this step — the wait stays short.
2. Monye confirms (or sends back edits).
3. Only then the scan runs (dictionary fetch), IPA annotations are applied,
   and a short heads-up is sent during generation (e.g. `改了 live →
   /lɪv/（动词）`) — then synthesis proceeds DIRECTLY. No blocking
   confirmation round for annotations, no annotation list in the delivery
   message (his rationale: the homograph judgment is almost never wrong).
4. He checks the finished audio/video. If he finds a pronunciation problem,
   STOP whatever is running, fix the script, re-generate. Correction is
   post-hoc, not a pre-generation gate.
- **Explicit PRON in the script is never overridden** by the scan.
- Annotations are stored in the lesson record/manifest under
  `annotations: { applied, flagged }` (word, IPA, POS, gloss, respelling,
  sentence). The build log prints the heads-up lines
  (`改了 X →...` / `注意 X 未改：...`).

**Detection rule (Monye, 2026-12-01 — the accent trap)**: a word counts as
a homograph ONLY when DIFFERENT meanings / parts of speech carry DIFFERENT
pronunciations (live verb /lɪv/ vs noun /laɪv/; read present /riːd/ vs past
/rɛd/). Same meaning with multiple phonetic variants (UK/US, stressed/weak
— can /kæn/ vs /kən/) is **accent variation, not a homograph**: the
American pronunciation is picked silently (Kokoro voice is af_heart, en-us;
the lexicon is en-us) with no annotation and no notification.

**English detection — curated table only.** The Free Dictionary API cannot
support the rule: its phonetics are entry-level, unlinked to meanings/POS
(verified on "can": 2 phonetics, 3 meanings, no link between them) — it
cannot tell an accent variant from a true homograph, so it is NOT consulted
for detection. Detection is by the curated table in config
(`homographs.defaults` — one entry per word: IPA + POS + gloss, the
dominant sense in his material). A word not in the table is never flagged;
a genuinely new homograph is added to the table (with a verified respelling)
when it shows up in material. The scan applies the default only when it
differs from the lexicon pronunciation (normalized phone comparison); when
they already match (read, wind, lead, bass, tear) no action is taken. A word
whose default has no verified respelling (close) is FLAGGED. Verified:
"can" is NOT flagged; "live" IS flagged/applied (verb /lɪv/); "early"
(/ˈɜː.li/ vs /ˈɝli/ — UK/US variants of the same meaning) is NOT flagged.
Note: the table default is the dominant sense — if a sentence uses the
other sense (e.g. "live broadcast"), add an explicit `PRON:` in the script.

**Japanese detection — Jisho + primary-reading filter.** Jisho
(`https://jisho.org/api/v1/search/words?keyword=<word>`, no key) returns
readings; a word with multiple distinct readings is a candidate (e.g. 生,
方, 日, 大人). **Jisho 403s the default Node fetch User-Agent** (verified
2026-12-01: curl works, bare fetch gets 403 + HTML) — `lib/homographs.mjs`
sends a browser User-Agent. Matching is by exact word OR the lesson's
reading (Jisho lists する under kanji 為る). Fallback: the yomu-data archive
(`learning/*.jsonl`, group by lemma, distinct readings) with an okurigana
filter (an all-kana word's reading is itself; otherwise the reading must end
with the word's trailing kana — the archive stores inflected forms under the
plain lemma, e.g. する with reading すれば). **Primary-reading filter**:
Jisho returns entries in commonness order — if the lesson's reading IS the
first (primary) reading, OpenJTalk already reads it that way, so kana
forcing is a no-op and the word is skipped silently (keeps the heads-up free
of words never at risk, e.g. 先生 せんせい, 人々 ひとびと, 安全 あんぜん).
Only a non-primary reading gets forced. The fix is **kana input**: the TTS
text replaces the kanji word with its hiragana reading (verified 2026-12-01:
`あの方` → OpenJTalk reads ホウ; `あのかた` → カタ). user_dict was rejected
(global engine state, not per-occurrence); audio_query accent_phrases is the
fallback if kana input ever stops working. Verified end to end: 方→かた,
日→ひ applied; 先生/今日 correctly skipped.

**Meaning-aware extraction**: each annotation carries IPA + POS + short
gloss, and the gloss is what decides the choice and is shown in the
heads-up (e.g. `live → /lɪv/（verb，to be alive; to reside）`). Both fields
are stored in the lesson record, not just the IPA.

**Timestamp rule**: the annotation changes what TTS says but must NOT shift
the timeline — timings are measured from the ANNOTATED audio (/lɪv/ is
shorter than /laɪv/, so timing from the unannotated word would be wrong);
each timed window maps back to its DISPLAY word by position/identity, never
by matching the annotation text. Words are tracked as
`{display, tts, start, end}`; per-word isolated synthesis uses the annotated
form; whole-sentence synthesis uses the annotated text; subtitles/ASS use
display words with those windows. Verified on the re-rendered test video
(RMS/energy check): the "live" cue 16.472–16.767 s has speech energy
(RMS 0.0493, silence floor 0.0003) across the whole window, and every other
word's window keeps its speech energy (RMS 0.016–0.061, matching the old
render) — no window shifted out of place.

## Performance (Monye asked how to make generation faster)

- **Word-duration cache** (`cache/word-durations.json`): DURATIONS ONLY (a
  float per word), never audio — a few hundred bytes per hundred words.
  Key `<sid>|<speed>|<tts form>` (lowercase). On a hit, the per-word
  isolated synthesis is skipped and the duration reused. Cap **20,000
  entries** with LRU pruning back to 18,000; `lastUsed` recorded per entry.
  Invalidated only if the voice model/lexicon changes (fingerprint =
  mtime+size of model.onnx and lexicon-en-us.txt; mismatch discards the
  whole cache). After the test-video re-render: **2,895 bytes, 36 entries**.
- **Plain-style skip**: `video.style === "plain"` needs only sentence-level
  timings, so no per-word synthesis runs at all (verified: 0 cache
  hits/misses on a plain run).
- **Dictionary lookups**: one request per UNIQUE word in the script (per-run
  memo + persistent cache `cache/dict-cache.json`, 12,850 bytes after the
  test runs — JA Jisho entries; EN no longer fetches, see the detection
  rule). No expiry.
- **Concurrency**: `synthesizeItems` runs speech jobs through a 2-worker
  pool (VOICEVOX HTTP + Kokoro CPU-bound overlap; results assembled in
  timeline order). VM is CPU-limited (1.5 shared cores) — no wider
  parallelism by design.
- **Measured (test-video re-render, 2026-12-01)**: synthesis phase 27.5 s
  end to end (script-only phase 0.1 s); word-duration cache **23 hit,
  0 miss** — 23 per-word syntheses saved on that run. Plain-style run:
  26.5 s with 0 per-word syntheses. The first-ever run of a lesson pays the
  full per-word cost; repeat/common words get faster.

## Length control

- Length is primarily driven by how much material is chosen (one sentence, one
  article, N words), but there is also an explicit cap in config:
  `length.max_minutes` (default 30, 0 = no limit) and a per-run target
  (`--target-minutes N`, or `length.target_minutes` in config, default null).
- `build.mjs` estimates the output duration from the script **before**
  synthesizing (rough estimate: JA by mora count, EN by word count, ZH by
  character count, plus pauses/gaps, ×1.15 margin). If the estimate exceeds
  the cap, the build **stops with exit code 3 and asks** — it never silently
  produces an over-long file. If the estimate is >20% off the target, it
  prints a warning and continues. Video is the same length as audio, so one
  length setting covers both.

## Lesson script format

```json
{
  "title": "尼泊尔生活重建",            // summary used in the file name
  "type": "article-reading",
  "translation_lang": "en",              // default: config.translation.lang (zh)
  "segments": [                          // direct segments (or use material + a type builder)
    {
      "lang": "ja",
      "text": "政府は、世界の国々に協力を求めています。",
      "words": [                          // Japanese only; reading = as PRONOUNCED hiragana
        { "text": "政府", "reading": "せいふ" },
        { "text": "は", "reading": "は" }   // は -> わ, を -> お, へ -> え handled by the mapper
      ],
      "translation": "The government is seeking cooperation from countries around the world."
    },
    { "lang": "en", "text": "The government is seeking cooperation from countries around the world.",
      "translation": "政府は、世界の国々に協力を求めています。" }
  ]
}
```

- A segment's `translation` is shown as a second line in the video for the
  whole segment. Translation segments are separate speech segments (their own
  word timings).
- Without `words`, a Japanese segment falls back to sentence-level timing (one
  cue for the whole sentence) — acceptable, but give `words` whenever the
  reading is known (archive words have it).
- For type-built lessons, use `material` instead of `segments` (shapes in the
  types table above); `build.mjs` assembles the segments.

## Config reference (`~/workspace/tools/yomu-audio/config.json`)

| key | default | notes |
|---|---|---|
| `speed.ja/en/zh` | 1.0 / 1.0 / 1.0 | per-language, adjustable per run |
| `voices.ja` | 2 （四国めたん） | VOICEVOX speaker id |
| `voices.ja2` | 8 （春日部つむぎ） | dialogue second voice |
| `voices.en` | 0 (Kokoro af_heart) | sid in kokoro-en-v0_19 (11 speakers; sid 1 = second voice) |
| `voices.en2` | 1 | dialogue second voice |
| `voices.zh` | lin | ZipVoice Mandarin |
| `translation.generate` | true | write the translation into the script |
| `translation.read_aloud` | true | speak the translation (separate switch) |
| `translation.lang` | zh | zh or en; listening-practice question phase defaults read_aloud OFF, review phase ON |
| `script_review` | true | two-phase build: JSON input stops at the review txt (exit 4) unless `--skip-review` |
| `homographs.enabled` | true | master switch for the auto-scan (post-confirmation) |
| `homographs.en.enabled` | true | EN scan kill-switch (detection = curated `defaults` table only) |
| `homographs.ja.enabled` | true | JA scan kill-switch (Jisho + archive fallback) |
| `homographs.ja.api` / `timeout_ms` | jisho.org / 8000 | Jisho endpoint; browser User-Agent required (see "Homographs") |
| `homographs.defaults` | 7 entries | per-word dominant sense: `{ ipa, pos, gloss }` — live /lɪv/ verb, read /riːd/ verb, wind /wɪnd/ noun, lead /liːd/ verb, close /kloʊz/ verb, bass /beɪs/ noun, tear /tɪər/ verb |
| `shadowing.chunk_mode` | phrase | words / phrase / sentence |
| `shadowing.chunk_words` | 4 | words per chunk in words/phrase mode |
| `shadowing.pause_multiplier` | 2 | blank pause = multiplier × chunk normal duration (range 2–3) |
| `shadowing.slow_speed` | 0.75 | slow example speed |
| `shadowing.prompt` | "Please repeat after me" | spoken in English (Kokoro) before each repeat pause |
| `shadowing.final_readthrough` | true | one full normal-speed read-through at the end |
| `subtitles.level` | word (ja/en), sentence (zh) | |
| `subtitles.style.ja.fontSize` / `color` / `bold` / `marginV` | 44 / #FFFFFF / true / 170 | Japanese line: fixed size/colour/position, always on top |
| `subtitles.style.translation.fontSize` / `color` / `bold` / `marginV` | 34 / #CFCFCF / false / 103 | translation line: fixed, slightly smaller + grayer, always below; marginV 103 puts it ~48px under the Japanese at 720p (about half the v2 gap) |
| `subtitles.style.highlight` | #FFCC00 | karaoke sung-word colour (both roles) |
| `subtitles.style.highlightPunctuation` | true | `true` (default) = punctuation rides INSIDE the `{\k}` span and turns highlight colour with its word (JA 、 。, EN , .); `false` = attached to its word but kept in the base colour, never highlighted |
| `subtitles.style.marginL` / `marginR` | 40 / 40 | side margins; sizes + margins are 720p px and scale with video height |
| `video.enabled` | false | per-run `--video` / `--no-video` overrides |
| `video.quality` | 720p | 720p / 1080p |
| `video.crf` | 23 | x264 quality |
| `video.style` | karaoke | karaoke (word highlight) / plain (whole sentences) |
| `length.max_minutes` | 30 | cap; 0 = no limit; estimate over the cap stops the build |
| `length.target_minutes` | null | per-run `--target-minutes N` overrides |
| `estimation.ja_mora_per_sec` | 7.0 | calibrated from real VOICEVOX runs (measured 7.8–8.5; 7.0 stays conservative) |
| `estimation.en_words_per_min` | 160 | calibrated from real Kokoro runs (measured ~175) |
| `estimation.zh_chars_per_min` | 240 | rough (ZipVoice) |
| `estimation.gap_sec` | 0.4 | silence between segments |
| `estimation.margin` | 1.15 | estimate safety margin |
| `defaults.type` | article-reading | |

## Subtitle styles (video)

Styles are keyed by **role**, not by spoken-vs-translation (the old bug:
styles were Main = spoken 44pt vs Trans = translation 30pt, so in a JA
segment the Japanese was 44 and the English 30, in an EN segment the sizes
flipped, and the translation sat ABOVE the Japanese because Trans MarginV
132 > Main MarginV 64 with bottom-center alignment — Monye, 2026-12-01).

- **Japanese line** (`subtitles.style.ja`): fixed size/colour, ALWAYS on top
  (larger MarginV), in every segment, whatever language is spoken.
- **Translation line** (`subtitles.style.translation`): fixed size/colour,
  ALWAYS below, slightly smaller (34 vs 44) and slightly grayer (#CFCFCF vs
  #FFFFFF) than the Japanese, so the Japanese has higher visual importance.
  Gap to the Japanese line is ~48px at 720p (translation marginV 103, JA
  marginV 170 — about half the v2 gap of ~96px; Monye, 2026-12-01). The
  Japanese line never moves; the gap is set by translation marginV alone.
- **No flash inside a sentence** (Monye, 2026-12-01): a JA segment and its
  EN translation are one sentence, so both lines stay on screen
  continuously across the pair — the JA line runs karaoke then plain white,
  the EN line runs plain then karaoke — and the block only blanks in the
  0.4s gap between sentences. Pairing is detected by content (the EN text
  IS the JA segment's translation), never by position, so dialogue turns
  that merely alternate languages are never merged. A karaoke event always
  starts at its own audio start (the `{\k}` clock is relative to the event
  start); plain events fill the rest of the pair. At the JA→EN join the JA
  highlight resets yellow→white in one frame — the karaoke reset, not a
  blank; the translation line is pixel-identical across the join.
- **Punctuation rides with its word and highlights with it** (Monye,
  2026-12-01 — he compared the v5 trial against v4 and picked highlighted
  punctuation as the default): the punctuation rides INSIDE the `{\k}`
  span, so `は、` turns yellow together as `は` is sung, and the comma
  after `approaches` turns yellow with the word. `false` restores the old
  behaviour (punctuation attached to its word but kept in the base colour,
  never highlighted). Japanese punctuation is recovered by aligning the
  words against the sentence text in order (the lesson's `words[]` carry no
  punctuation — that is why `、` `。` used to appear only after the whole
  sentence was read; alignment failure falls back to bare words rather than
  misplacing punctuation). English punctuation is split off the display word
  before being placed inside the `{\k}` span. `.srt`/`.vtt` are untouched —
  per-word transcript cues without attached punctuation.
- **Karaoke** applies to the SPOKEN line only, whichever role it is (EN
  segments highlight the English line; the Japanese original above stays
  plain white). Sung words turn `subtitles.style.highlight` yellow; upcoming
  words stay in their role colour. Plain style: whole lines, no highlight.
- Implementation (`lib/subtitles.mjs`, `buildAss`): four ASS styles — `JAK`
  / `JA` (spoken / plain Japanese) and `TRK` / `TR` (spoken / plain
  translation). Four are needed because un-tagged text renders in
  PrimaryColour while `{\k}` syllables render in Secondary before their time
  and Primary once sung, so one style per role cannot serve both. Sizes and
  margins are 720p pixels and scale with the video height (1080p = ×1.5).
  All values live in `config.json` (`subtitles.style`); the review txt header
  shows the active values as a display-only line.

## Word timings — how they work (and how they were verified)

- **Japanese (VOICEVOX)**: `audio_query` returns exact per-mora durations.
  `lib/voicevox.mjs` maps moras onto words by pronunciation, with two
  phonetic tolerances: え+い spoken エ (e.g. せい→セエ) and う after an
  お-vowel spoken オ (e.g. きょう→キョオ). Particle readings は→わ/へ→え/を→お
  are normalized. The sentence audio is always synthesized whole (prosody
  stays natural); timings are computed from the query, then checked against
  the WAV length. Verified on the Nepal s10 sentence: WAV 3.680 s vs computed
  3.691 s (diff 0.011 s), all 9 words mapped; at 0.75x (shadowing slow):
  4.917 s vs 4.922 s (diff 0.004 s). If a word list cannot be mapped, the
  segment falls back to sentence-level timing with a warning — never a crash.
- **English (Kokoro)**: sherpa-onnx exposes only `generate` — no word
  timings. Fallback: per-word isolated synthesis to measure each word's
  duration, scaled proportionally to fit the whole-sentence audio
  (`lib/kokoro.mjs`). Verified on the two test translations: every word window
  contains speech energy (RMS 0.022–0.092, no silent windows), 0 `Skip` lines.
  Accuracy is approximate (±~0.15 s per word), good enough for karaoke.
  Per-word durations are cached (`cache/word-durations.json`, durations only
  — see "Performance"); plain style skips per-word synthesis entirely.
  Words are tracked as `{display, tts, start, end}` — the `tts` form is the
  respelled token when a homograph annotation applies, `display` is the plain
  word used in subtitles (see "Homographs" for the timestamp rule).
  `checkWordsInLexicon` guards the OOV segfault: every English word is
  validated against the lexicon before isolated synthesis.
- **Mandarin (ZipVoice)**: sentence-level only (no word timings). The wrapper
  (`lib/zipvoice.mjs`) reuses the drawcast-v2 helper. Lightly tested — the
  test lesson has no Mandarin; verify on the first Mandarin lesson.
- **Karaoke burn-in**: ffmpeg `ass` filter, font **Noto Sans CJK JP** (present
  on the system — `fc-list:lang=ja` shows 30 entries; no install needed).
  libass `{\k}` semantics (verified with a minimal test): a syllable is drawn
  in the PRIMARY colour once its time has started, and in the SECONDARY colour
  before that — so Primary = the sung colour (yellow), Secondary = upcoming
  (white). The `{\k}` duration for a word is **until the next word starts**
  (not the word's own end), so gaps/pauses stay inside the just-spoken word's
  window and the highlight stays in time. (Using plain word durations drifts
  ~0.3 s ahead mid-sentence whenever the clip has leading silence or a 、
  pause — caught and fixed during the test build; verified by pixel sampling
  at t=1.2: yellow = 政府は世界, exactly the words started so far.)
- **Kokoro OOV rule** (from the drawcast skill): Kokoro silently skips words
  it cannot phonemize — check the build log for `Skip` lines after every
  synthesis (zero = pass). Never put raw kana/kanji in English narration.
  `imasu` has a lexicon entry. The only expected stderr line is a harmless
  sherpa-onnx deprecation warning about `--kokoro-lang`.

## Auto-indexing into embed-search

After a successful build, `build.mjs` runs `node index.mjs --collection
yomu-audio` (incremental — only the new lesson is embedded) for in-scope
types. The plugin (`~/workspace/tools/embed-search/collections/yomu-audio.mjs`)
reads `lessons/*.lesson.json`; each item carries title, type, material
summary, spoken content + translations, the config used, and the file paths
(audio/subtitles/video) so a search hit leads straight to the file.

**Scope (Monye, 2026-11-30)**: index **语法讲解, 对话, 复习串讲, 词汇复习,
听力练习**. SKIP **文章朗读** (article text + sentences already in the yomu
index), **跟读练习** and **听写练习** (their content is the archive sentences
themselves, already indexed). The test video is 文章朗读, so it is NOT indexed
— that is intended. Search lessons with:
`cd ~/workspace/tools/embed-search && node search.mjs "<query>" --collection yomu-audio`.

## Verification (do this for every new lesson type, and spot-check each build)

1. mp3 and mp4 durations match (ffprobe, within ~0.05 s).
2. .srt cues: first word starts at the clip's first mora, last word ends near
   the clip end; no cue is silent (spot-check ≥2 timestamps against the audio).
3. Video frames at ≥2 known times: the highlighted word matches the audio at
   that time; the translation line is present; the Japanese line is the same
   size in JA-spoken and EN-spoken segments, on top, and the translation is
   the same (smaller, grayer) size in both, below (see "Subtitle styles").
   Gap JA–TR ≈ 48px at 720p. Frames around a JA→EN join inside a sentence
   show both lines present with no blank; a frame in the gap between
   sentences shows no subtitles at all.
4. English translation is present in the audio and the subtitles.
5. Build log: 0 `Skip` lines; no word-timing fallback warnings (or explain them).
6. The file plays (ffprobe + one frame extraction).

## Files

- Skill: `~/workspace/custom-skills/yomu-audio/SKILL.md` (this file)
- Tool: `~/workspace/tools/yomu-audio/` — `config.json`, `build.mjs`,
  `lib/{voicevox,kokoro,zipvoice,subtitles,video,estimate,script-txt,pronounce,homographs,word-cache}.mjs`,
  `cache/{dict-cache.json,word-durations.json}` (dictionary + duration caches),
  `lessons/` (lesson records, the embed-search source), `work/` (per-build
  scratch: WAVs, .ass), `examples/` (lesson JSON examples: test-nepal-lesson,
  test-homographs-lesson)
- Outputs: `~/workspace/your_files/<basename>.{mp3,srt,vtt,mp4,manifest.json}`
- Embed-search plugin: `~/workspace/tools/embed-search/collections/yomu-audio.mjs`

## Pitfalls

- VOICEVOX engine is detached and may not survive a VM restart — `ensureEngine`
  restarts it on demand (it did so during the test build). If it fails to start,
  check `~/workspace/tools/voicevox/engine.log`.
- Kokoro per-word synthesis multiplies synthesis time on a first run
  (~50 s for 2 sentences + 23 words) — but the word-duration cache reuses
  durations across lessons, so repeat/common words cost nothing; plain style
  skips per-word synthesis entirely. The re-rendered test video took 27.5 s
  end to end with 23 cache hits.
- mp3 encoding adds ~0.05 s of padding; subtitle times are relative to the
  build timeline, so a cue can be ~50 ms early — imperceptible.
- The build is deterministic for the same lesson + config (same durations on
  re-run), but a re-run with the same basename collides — `build.mjs` appends
  -2/-3 automatically; delete the old outputs first if you mean to replace them.
- ZipVoice Mandarin: the 多音字 / third-tone-sandhi rules from the drawcast
  skill apply (run `~/workspace/tools/drawcast/check-narration.mjs` on a
  Mandarin script if in doubt).
- Never read media file contents during the weekly cleanup check (atime) — use
  find/stat only. (Unrelated to synthesis, but the same files are involved.)
