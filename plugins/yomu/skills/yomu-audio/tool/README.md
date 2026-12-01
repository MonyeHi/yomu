# yomu-audio — runbook

> **Portability note:** this tool runs on the author's VM as-is. It is NOT
> self-contained: it needs the VOICEVOX engine, the drawcast-v2 helpers +
> models (`kokoro-narrate.mjs`, `zipvoice-narrate.mjs`, `wav-io.mjs`,
> `models/kokoro-en-v0_19`, `lexicon-en-us.txt`), system ffmpeg with the
> `ass` filter, and the Noto Sans CJK JP font — none of which are in this
> repo. See "Setup" below for the paths it expects.


Local TTS audio lessons with timed subtitles (+ optional karaoke video).
Skill doc: `~/workspace/custom-skills/yomu-audio/SKILL.md` (workflow, types,
config, verification). This file is the tool-side runbook: setup, commands,
file layout, troubleshooting.

## Setup (already done on this VM)

- Node (v24) + system ffmpeg 7.0.2-static (`/usr/bin/ffmpeg`, with `ass` and
  `subtitles` filters, libx264, libmp3lame, aac).
- VOICEVOX engine 0.26.2 at `~/workspace/tools/voicevox/engine/linux-cpu-x64/`,
  API http://127.0.0.1:50021 — started on demand by `lib/voicevox.mjs`
  (`ensureEngine`), log `~/workspace/tools/voicevox/engine.log`.
- Kokoro + ZipVoice helpers reused from `~/workspace/tools/drawcast-v2/`
  (`kokoro-narrate.mjs`, `zipvoice-narrate.mjs`, `wav-io.mjs`); models in
  `~/workspace/tools/drawcast-v2/models/` (kokoro-en-v0_19, lexicon-en-us.txt).
  No extra npm install needed for yomu-audio itself (`package.json` has no
  dependencies; the libs import drawcast-v2's helpers by absolute path).
- CJK font for burn-in: **Noto Sans CJK JP** (system font, `fc-list:lang=ja`
  shows 30 entries). No install needed.

## Commands

```bash
cd ~/workspace/tools/yomu-audio
# Estimate only (no synthesis; enforces the length cap):
node build.mjs <lesson.json> --estimate-only
# Script phase — write the review txt and STOP (exit 4, awaiting review):
node build.mjs <lesson.json> --script-only
# Synthesis phase — parse the (confirmed/edited) txt, run the homograph
# scan, then synthesize → subtitles → video:
node build.mjs <basename>.script.txt --video
# One-shot (JSON input stops at the review txt when script_review is on;
# --skip-review bypasses it for quick runs he explicitly asks for):
node build.mjs <lesson.json> --skip-review --video --style karaoke --quality 720p
# Options: --out-dir DIR (default ~/workspace/your_files)
#          --max-minutes N / --target-minutes N (override config.length)
#          --no-video (force no video) / --style plain / --quality 1080p
#          --skip-index (skip the embed-search auto-index step)
#          --skip-scan (skip the homograph auto-scan)
# Test lesson (Nepal s10 + s5, English translations, video on):
node build.mjs examples/test-nepal-lesson.json --script-only
node build.mjs ~/workspace/your_files/尼泊尔生活重建-文章朗读-英译-20261130.script.txt --video
# Homograph test lesson (JA 方/日 kana forcing, EN explicit PRON read/lead):
node build.mjs examples/test-homographs-lesson.json --skip-review --skip-index
```

Exit codes: 0 ok, 2 usage/synthesis error, 3 estimate exceeds `max_minutes`
(stop and ask — never silently produce an over-long file), **4 script written,
awaiting review** (not an error).

## File layout

| path | what |
|---|---|
| `config.json` | all defaults (speed, voices, translation, shadowing, subtitles, video, length, estimation, script_review, homographs) |
| `build.mjs` | orchestrator: assemble → estimate/cap → (script txt + stop) → scan → synthesize → concat → subtitles → video → record → auto-index |
| `lib/voicevox.mjs` | VOICEVOX client + mora→word timing mapper |
| `lib/kokoro.mjs` | Kokoro client + per-word timings (isolated synthesis + scaling) |
| `lib/zipvoice.mjs` | ZipVoice Mandarin wrapper (sentence-level timings) |
| `lib/subtitles.mjs` | .srt / .vtt / .ass (karaoke + plain) |
| `lib/video.mjs` | ffmpeg burn-in + frame extraction |
| `lib/estimate.mjs` | duration estimation + length-cap check |
| `lib/script-txt.mjs` | review-txt serialize/parse (strict, line-numbered errors) |
| `lib/pronounce.mjs` | per-word IPA → respelling table + lexicon validation (OOV segfault guard) |
| `lib/homographs.mjs` | post-confirmation auto-scan (EN curated table, JA Jisho + archive, kana forcing) |
| `lib/word-cache.mjs` | word-duration cache (durations only, 20k cap, LRU, model fingerprint) |
| `cache/dict-cache.json` | dictionary cache (JA Jisho entries; EN no longer fetches) |
| `cache/word-durations.json` | word-duration cache (2,895 bytes / 36 entries after the test re-render) |
| `lessons/*.lesson.json` | lesson records (title, type, config used, timeline, file paths, annotations) — the embed-search plugin reads these |
| `work/<basename>/` | per-build scratch (segment WAVs, silence WAVs, .ass) — safe to delete after delivery |
| `examples/` | lesson JSON examples (test lesson: Nepal s10 + s5; homograph test: 方/日 + read/lead) |
| outputs | `~/workspace/your_files/<basename>.{mp3,srt,vtt,mp4,manifest.json,script.txt,lesson.json}` |

File naming: `{summary}-{type}[-{notable}]-{YYYYMMDD}` (see SKILL.md).
Collision: appends -2, -3 automatically.

## Auto-indexing (embed-search)

- After a successful build of an in-scope type (grammar-lesson, dialogue,
  review-roundup, vocab-review, listening-practice), build.mjs runs
  `node index.mjs --collection yomu-audio` in `~/workspace/tools/embed-search`
  (incremental — only the new lesson is embedded). Out-of-scope types
  (article-reading, shadowing, dictation) are skipped with a log line.
- Plugin: `~/workspace/tools/embed-search/collections/yomu-audio.mjs` (reads
  `lessons/*.lesson.json`). Search: `node search.mjs "<query>" --collection yomu-audio`.
- Rebuild manually: `cd ~/workspace/tools/embed-search && node index.mjs --collection yomu-audio`
  (0.8 s when unchanged; model loads only when something new needs embedding).
- If the auto-index step fails, the lesson files are still fine — the build
  only warns; re-run the command above.

## Homographs & performance (added 2026-12-01; full detail in SKILL.md)

- **Order**: script txt (plain, no lookups) → Monye confirms → homograph
  scan → heads-up line during generation (`改了 live → /lɪv/（动词）`) →
  synthesis. No second confirmation round; correction is post-hoc.
- **EN**: detection = curated table only (`homographs.defaults` in
  config.json). Accent/stress variants are NOT homographs (can /kæn/ vs
  /kən/ → pick American silently, no annotation). The Free Dictionary API is
  NOT used for detection (entry-level phonetics, no meaning/POS grouping).
  Pronunciation is applied by **respelling** in the TTS input only
  (`live` → `liv`); `[[...]]` and `[...]` inline phonemes are NOT honored
  by our sherpa-onnx Kokoro build (and all-OOV input segfaults it — the
  lexicon validator in `lib/pronounce.mjs` guards this). Lexicon untouched.
- **JA**: Jisho (browser User-Agent required — bare Node fetch gets 403) +
  yomu-data archive fallback; kana forcing in the TTS text only; primary-
  reading filter skips words OpenJTalk already reads correctly.
- **Caches**: `cache/word-durations.json` (durations only, 20k cap, LRU,
  invalidated by model/lexicon fingerprint) and `cache/dict-cache.json`
  (dictionary results). Plain style (`--style plain`) needs no per-word
  synthesis at all. Synthesis runs through a 2-worker pool.

## Subtitle styles (video; fixed 2026-12-01)

Styles are keyed by **role**, not spoken-vs-translation: the Japanese line is
always on top at a fixed size (44pt, white, bold, marginV 170), the translation
line always below at a fixed size, slightly smaller (34pt) and slightly grayer
(#CFCFCF), marginV 103 — ~48px under the Japanese at 720p, about half the v2
gap of ~96px (Monye, 2026-12-01; the Japanese line never moves). No flash
inside a sentence: a JA segment and its EN translation are paired by content
and both lines stay on screen continuously across the pair (JA karaoke then
plain, EN plain then karaoke); the block only blanks in the gap between
sentences. Previously the styles were Main = spoken 44pt vs Trans = translation
30pt, so both lines grew/shrank on every language switch and the translation
sat above the Japanese. Karaoke highlights the spoken line only, whichever role
it is (sung words turn `highlight` #FFCC00 yellow). Punctuation rides with
its word and highlights with it (Monye, 2026-12-01 — he compared the v5
trial against v4 and picked highlighted punctuation as the default): the
punctuation rides INSIDE the `{\k}` span, so `は、` turns yellow together
with `は` and the comma after `approaches` turns yellow with the word.
Japanese `、` `。` are recovered by aligning the words against the sentence
text (the lesson's `words[]` carry no punctuation, which is why they used
to appear only after the whole sentence was read), and English punctuation
is split off the display word before being placed inside the span.
`subtitles.style.highlightPunctuation: false` restores the old behaviour
(punctuation attached to its word but kept in the base colour, never
highlighted).
All values in `config.json → subtitles.style` (sizes/margins are 720p px, scale with video
height); the review txt header shows the active values. See SKILL.md for the
four-style (`JAK`/`JA`/`TRK`/`TR`) implementation note.

## Verification checklist (per build)

1. `ffprobe` mp3 and mp4 durations match (within ~0.05 s).
2. .srt cues line up with the audio (spot-check ≥2 timestamps).
3. Extract video frames at ≥2 known times; the highlighted word matches the
   audio; the translation line is present; the Japanese line is the same size
   in JA-spoken and EN-spoken segments, on top, and the translation is the
   same (smaller, grayer) size in both, below. Gap JA–TR ≈ 48px at 720p (TR
   band top − JA band bottom). Frames around a JA→EN join inside a sentence
   show both lines present with no blank; a frame in the gap between
   sentences shows no subtitles at all. Punctuation rides with its word and
   highlights with it (default): mid-sentence `、` is visible next to its
   word in yellow as the word is sung, the sentence-final `。`/`.` turns
   yellow with the last word, and the English `,`/`.` turn yellow with
   their words.
4. Build log: 0 `Skip` lines (Kokoro OOV); no unexpected timing warnings.
5. File plays.
6. Homograph heads-up lines in the log match the manifest `annotations`
   (applied/flagged); annotated words' SRT cues still cover speech (RMS
   check on the window vs silence floor).

Verified on the test lesson (2026-11-30): 18.2 s, 48 cues, mp3 18.235 s /
mp4 18.233 s, karaoke verified by pixel sampling at t=1.2 (yellow =
政府は世界, exactly the words started so far), VOICEVOX 0.75x timing
4.917 s vs computed 4.922 s, 0 Skip lines. Files:
`~/workspace/your_files/尼泊尔生活重建-文章朗读-英译-20261130.{mp3,srt,vtt,mp4}`.

Re-rendered with the /lɪv/ fix (2026-12-01, via the script-review flow):
same basename; EN2 4.01 s (was 4.09 s); "live" SRT cue 16.472–16.767 s with
speech energy RMS 0.0493 (silence floor 0.0003), all other word windows
unchanged in energy; synthesis 27.5 s with 23 word-duration cache hits,
0 misses. Old outputs backed up to `/tmp/yomu-audio-old-test-video/`.

Re-rendered with the role-based subtitle styles (2026-12-01): new basename
`尼泊尔生活重建-文章朗读-英译-20261130-v2` (never sent before — the old
basename was already sent in chat, so it could not be reused). Frames at
t=1.2 (JA) and t=15.0 (EN) verified by pixel analysis: JA band y=515–543,
height 29, base colour ~(225,225,229) in BOTH frames; TR band y=639–663,
height 25, base colour ~177 gray in BOTH frames — JA always on top, larger
and whiter; translation always below, smaller and grayer; no size change on
language switch. mp4 18.157 s / mp3 18.157 s; EN2 still 4.01 s (/lɪv/ fix
intact); 0 Skip lines; 23 cache hits, 0 misses.

Re-rendered with the tighter gap + no-flash pairing (2026-12-01): new basename
`尼泊尔生活重建-文章朗读-英译-20261130-v3`. Translation marginV 55 → 103;
JA/EN segments of one sentence are now paired by content, so both lines stay
on screen continuously across the JA→EN join (only sentence switches blank).
Frames verified by pixel analysis: t=1.2 JA band y=516–543, TR band y=592–610
(gap 49px, was 96px); t=15.0 JA y=515–543, TR y=592–610 (gap 49px) — JA
position unchanged, gap halved in both segments. Around the s10 JA→EN join
(3.68s): frames at 3.633/3.666 show JA yellow + TR gray, frames at 3.70/3.80/
4.05/4.15 show JA white + TR gray, all with both lines present at the same
positions — no blank; the only change is the JA highlight resetting
yellow→white in one frame, and the TR line is pixel-identical across the join.
Sentence switch: t=7.90 (in the 7.78–8.18 gap) shows no subtitles, t=8.25
shows sentence 2. EN2 still 4.01 s (/lɪv/ intact); 0 Skip lines; 23 cache
hits, 0 misses. Also fixed: `build.mjs` now merges config subtitles.style
with the script header instead of dropping it on the txt path.

Re-rendered with punctuation attached to its word, never highlighted
(2026-12-01): new basename `尼泊尔生活重建-文章朗读-英译-20261130-v4`.
Cause: the karaoke text was built from `words[]` only, and the lesson's
words carry no Japanese punctuation, so `、` `。` appeared only in the plain
event after the sentence; English punctuation sat inside the `{\k}` span, so
the comma after `approaches` turned yellow with the word. Fix
(`lib/subtitles.mjs`, `karaokeText`): the `{\k}` span covers only the word;
punctuation is emitted beside it with PrimaryColour overridden (`\1c`) to
the role's base colour — JA punctuation recovered by aligning words against
the sentence text, EN punctuation split off the display word. Frames
verified visually: t=1.2 and t=2.0 `政府は、` with `、` white next to yellow
`は` (and `。` white at the end); t=3.5 the whole sentence yellow except
`、` `。` white; t=14.5 `approaches` yellow with the comma gray; t=17.5 the
whole EN line yellow except the comma after `approaches` and the period
after `places`, both gray. EN2 still 4.01 s (/lɪv/ intact); 0 Skip lines;
23 cache hits, 0 misses. .srt/.vtt unchanged (per-word cues).

Trial: punctuation highlighted with its word (2026-12-01): new basename
`尼泊尔生活重建-文章朗读-英译-20261130-v5`. New config switch
`subtitles.style.highlightPunctuation` (default `false` at the time); the
trial render ran with it ON (config restored to `false` right after — the
v5 manifest records `true`). When ON, the punctuation rides INSIDE the
`{\k}` span: `{\k48}は、` `{\k46}approaches,` — no `\1c` overrides. Frames
verified visually: t=1.2 `政府は、` with `、` yellow together with `は`
(v4: white); t=14.5 `approaches,` with the comma yellow together with
`approaches` (v4: gray). EN2 still 4.01 s (/lɪv/ intact); 0 Skip lines;
23 cache hits, 0 misses. Monye compared v4 and v5 and picked the
highlighted version — the default is now `true` in both `config.json` and
`DEFAULT_SUB_STYLE`; `false` restores the v4 no-highlight behaviour.

## Troubleshooting

- `VOICEVOX engine failed to start` → check `~/workspace/tools/voicevox/engine.log`;
  the engine binary is at `~/workspace/tools/voicevox/engine/linux-cpu-x64/`.
- `Skip` lines in the build log → Kokoro dropped a word (OOV). Reword the
  English (avoid the unknown word) or add a lexicon entry (see drawcast skill).
- `word timing failed ... sentence-level fallback` → the Japanese word list
  could not be mapped onto the moras (usually a wrong reading). Fix the
  reading in the lesson JSON and rebuild.
- Build interrupted mid-run (e.g. VM restart) → the media files written so
  far may be complete but the lesson record/manifest missing. Delete the
  outputs for that basename and re-run the build (deterministic; same durations).
- `estimate exceeds the length cap` (exit 3) → shorten the material or raise
  `max_minutes` (0 = no limit). Do not silently override the cap.
