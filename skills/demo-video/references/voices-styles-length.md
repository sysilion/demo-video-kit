# Voices, styles, length

## Voices (free)

| backend | when | notes |
|---|---|---|
| `edge` (default) | almost always | Microsoft neural voices through edge-tts. Needs internet, no key. `dvk voices edge --lang ko` lists them |
| `say` | offline on macOS | fallback by default; Yuna (ko) and Samantha (en) |
| `piper` | offline, Linux | `model: path/to/voice.onnx` |
| `command` | Kokoro or any other CLI | `command: kokoro-tts {text_file} {out} --voice {voice}` |

Picks:

- No voice available (CI, offline): `voice: { backend: mock }` or `DVK_TTS=mock` renders with silent narration of the right length, so timing and captions can still be checked.
- Korean: `ko-KR-SunHiNeural` (bright, female; good default), `ko-KR-InJoonNeural` (calm, male) or `ko-KR-HyunsuMultilingualNeural` (lively, male; used by `dev-explainer-kr`)
- English: `en-US-AndrewNeural` (warm, male), `en-US-AriaNeural` (clear, female), `en-US-EmmaNeural` (friendly; good for shorts), `en-US-BrianNeural` (developer content), `en-US-AvaNeural` (expressive; whiteboard), `en-US-ChristopherNeural` (news read)

Rate: `rate: "+5%"`. Stay between -10% and +15%. The length planner can raise it by up to 15%.

### Other languages and your own voice

- `dvk translate --to en,ja` adds languages; each one is read by an edge-tts voice of its own (18 languages have defaults: en, ko, ja, zh, es, fr, de, pt, it, ru, hi, id, vi, th, ar, tr, nl, pl). A voice pinned for one language (`voice: {voice: ko-KR-InJoonNeural}`) becomes the same-gender voice of the language being built; pin one per language with `voice: {ja: {voice: ja-JP-KeitaNeural}}`.
- A dubbed language is fitted to the length of the original (shorter variants, rate within natural bounds). Give long scenes `short` variants in every language so the planner has room.
- `voice: recorded` with `recording: take.m4a` uses the user's own voice: the take is aligned to the narration text with whisper, cut into lines, lightly denoised and levelled. Lines that were not read fall back to TTS, so ask for a retake of just those, or accept the mix.

## Styles

### Which style when

| you are making | pick | why |
|---|---|---|
| a SaaS or landing-page walkthrough, an internal demo | `clean` | neutral and calm; nothing distracts from the product |
| a CLI, API or devtool demo for developers | `dev` | dark, monospace, terminal-friendly |
| a launch teaser or ad | `promo` | bold kinetic titles, fast slides, louder music |
| a how-to or onboarding | `tutorial` | numbered steps, captions stay up, slower |
| a Korean dev explainer with jokes, "X in 30 seconds" | `dev-explainer-kr` | flat canvas, keyword pops, highlighter, punchlines, SFX, fast casual narration |
| a concept explainer (architecture, "how X works") | `whiteboard` | hand-drawn look; diagrams draw themselves in |
| a product reveal, a keynote-style announcement | `keynote` | large quiet type, slow fades, centred product shots |
| a changelog, release notes, a weekly update | `news-brief` | headline bar and ticker, short factual lines |
| a fun CLI or terminal tool, a retro brand | `retro-terminal` | green phosphor CRT, scanlines, typewriter titles |
| a meme-y Shorts, Reels or TikTok cut | `meme-shorts` | 9:16, top bar plus outlined captions, zoom punches, emoji reactions |
| a short-form cut that should look like the product | `shorts` | 9:16 and fast, without the meme styling |

Rules of thumb: pick by **audience and tone** first, then by content. A diagram-heavy piece works in `whiteboard` or `dev-explainer-kr`. A real product UI looks best in `clean`, `keynote` (inset as a product shot) or `dev`. Jokes need `punchline` scenes and short lines, so use `dev-explainer-kr` or `meme-shorts`, and for Korean narration follow [narration-casual-ko.md](narration-casual-ko.md).

### What each one does

| style | look and pacing | voice (en / ko), rate |
|---|---|---|
| `clean` | light, centered cards, 0.55s fades | Aria / SunHi, ×1.00 |
| `dev` | midnight theme, monospace, fade through black | Brian / InJoon, ×1.05 |
| `promo` | sunset colors, kinetic titles, 0.28s slide cuts, louder music | Andrew / InJoon, ×1.10 |
| `tutorial` | light, "Step N" badges, captions stay up, longer holds | Jenny / SunHi, ×0.94 |
| `shorts` | recorded at 1080×1920, big captions, quick slides | Emma / SunHi, ×1.12 |
| `dev-explainer-kr` | flat cream canvas (no gradient/grain), heavy type, `*accent*` as a marker band, 0.16s quick slides, spring pop-ins, `pops:` bounce, code `mark:` highlighter, pop/whoosh/ding SFX, 0.25s holds | Brian / **Hyunsu**, ×1.14 |
| `whiteboard` | off-white board, marker colours, hand font, title underline drawn in, diagram boxes stroked in, ✓ bullets, browser pages pinned at 86%, wipe transitions | Ava / SunHi, ×1.00 |
| `keynote` | black (or `theme: {preset: light}` near-white), large light-weight type, 1.0s fades through black, 1.6s entrances, browser pages centred at 80% | Andrew / InJoon, ×0.96 |
| `news-brief` | navy desk, red label, headline bar with the current chapter, scrolling ticker (`ticker:` items), captions lifted above it, slide-up cuts, soft blip SFX | Christopher / InJoon, ×1.06 |
| `retro-terminal` | green phosphor, glow, scanlines and flicker, typewriter titles, green-tinted browser pages, vhs `Homebrew` theme, pixelize transitions | Brian / InJoon, ×1.00 |
| `meme-shorts` | 1080×1920, black top bar with the chapter, outlined white captions that pop 1–3 words at a time, spring pops with zoom punch, emoji stickers, zoom-in cuts, SFX | Emma / SunHi, ×1.14 |

Sound effects (`sfx:`) are synthesized with ffmpeg at build time, so no audio files ship with the kit. They are: `pop`, `whoosh`, `ding`, `blip` and `click`. Turn them off with `sfx: false`, per scene with `sfx: false`, or per pop with `{sfx: false}`.

Override any field in the storyboard (`theme: {accent: "#e11d48"}`, `look: whiteboard`, `sfx: false`) or per scene (`style: promo`, `chrome: false`). Custom presets go in a `styles.yaml` file with `extends:`. Compare styles cheaply with `dvk preview <scene> --style promo`.

For `shorts`, browser pages render at a phone-like 1080-wide viewport, so check that the target site is responsive. Otherwise keep the 16:9 recording and output `9x16` with `fit: blur`.

## Length

| target | typical shape |
|---|---|
| 15s (teaser) | title, core demo, outro; short variants |
| 30s (short) | hook, demo, 1 supporting scene, outro |
| 60s (standard) | full tour |
| 90s (long) | tour plus architecture or code |

- `dvk plan --duration 30` shows variant choices, rate, trims, dropped scenes and the fitted total. It does not render anything.
- Planner order: short variants (low priority first), then trimming holds and pauses, then faster speech (≤ +15%), then dropping optional scenes. When a cut runs short, it uses long variants, then a calmer read, then extra hold.
- After recording, the build re-plans once if the real length runs over. The final length must be within ±5%; `report.json.length` says whether it was and why not.
- `--auto-variants simple` derives short lines deterministically. `--auto-variants llm` uses the Gemini free tier (key from `GEMINI_API_KEY` or `google.key` in the file `DVK_AUTH_FILE` points to, by default `~/.config/dvk/auth.json`) and falls back to simple on error.
- Several cuts in one run: `dvk build --variants 15,30,60`.

## A style from a reference

When the user points at a video and says "like this": `dvk style learn <file or URL> --name <x>` measures its cut rate, palette, background, caption position/size/treatment, speech rate and music, and writes `styles/<x>.yaml` plus notes. It is analysis only: nothing of the reference is copied, and the preset extends the nearest built-in style. Read the notes, adjust the preset by hand (the numbers are estimates), then build with `--styles styles/<x>.yaml --style <x>`.
