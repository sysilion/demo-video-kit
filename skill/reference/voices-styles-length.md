# Voices, styles, length

## Voices (free)

| backend | when | notes |
|---|---|---|
| `edge` (default) | almost always | Microsoft neural voices through edge-tts. Needs internet, no key. `dvk voices edge --lang ko` lists them |
| `say` | offline on macOS | fallback by default; Yuna (ko) and Samantha (en) |
| `piper` | offline, Linux | `model: path/to/voice.onnx` |
| `command` | Kokoro or any other CLI | `command: kokoro-tts {text_file} {out} --voice {voice}` |

Picks:

- Korean: `ko-KR-SunHiNeural` (bright, female; good default) or `ko-KR-InJoonNeural` (calm, male)
- English: `en-US-AndrewNeural` (warm, male), `en-US-AriaNeural` (clear, female), `en-US-EmmaNeural` (friendly; good for shorts), `en-US-BrianNeural` (developer content)

Rate: `rate: "+5%"`. Stay between -10% and +15%. The length planner can raise it by up to 15%.

## Styles

| style | use for | look and pacing |
|---|---|---|
| `clean` | SaaS, landing pages, internal demos | light, centered cards, 0.55s fades, normal speech |
| `dev` | CLIs, APIs, developer tools | midnight theme, monospace, fade through black, +5% speech |
| `promo` | launches, social posts, ads | sunset colors, kinetic titles, 0.28s slide cuts, +10% speech, louder music |
| `tutorial` | how-tos, onboarding | light, "Step N" badges, captions stay up, -6% speech, longer holds |
| `shorts` | YouTube Shorts, Reels, TikTok | recorded at 1080×1920, big captions, quick slides, +12% speech |

Override any field in the storyboard (`theme: {accent: "#e11d48"}`) or per scene (`style: promo`). Custom presets go in a `styles.yaml` file with `extends:`. Compare styles cheaply with `dvk preview <scene> --style promo`.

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
- `--auto-variants simple` derives short lines deterministically. `--auto-variants llm` uses the Gemini free tier (key from `GEMINI_API_KEY` or `google.key` in `~/proj/auth.json`) and falls back to simple on error.
- Several cuts in one run: `dvk build --variants 15,30,60`.
