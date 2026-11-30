# demo-video-kit (`dvk`)

Scripted product demo videos from a YAML storyboard. You describe the scenes (title cards, a real browser session, terminal output, code, images or clips) plus the narration. `dvk` synthesizes the narration first, records each scene to fit it, and renders a finished video with captions, transitions, music ducking, vertical and square cuts, a thumbnail, a GIF and chapters. It then checks the result for leaked secrets and for text that should have appeared.

Everything it uses is free: Playwright/Chromium, ffmpeg, Microsoft Edge neural voices via `edge-tts` (no key needed), macOS `say` as an offline fallback, and tesseract for OCR.

```sh
dvk init my-demo && cd my-demo
dvk preview app            # fast half-resolution render of one scene
dvk build --lang all       # English and Korean cuts
dvk build --style promo --variants 15,30,60
dvk check                  # re-run verification on the last build
```

## Install

```sh
brew install ffmpeg tesseract tesseract-lang uv   # tesseract is optional (OCR check); uv lets dvk run edge-tts via uvx
git clone https://github.com/sysilion/demo-video-kit && cd demo-video-kit
npm install && npx playwright install chromium
npm link                                          # puts `dvk` on your PATH
dvk doctor
```

`edge-tts` runs through `uvx` automatically. You can also `pipx install edge-tts`. Node 20+ is required.

## How it works

1. **Narration first.** Every line is synthesized (cached by voice, rate and text), trimmed of leading and trailing silence, and measured. Lines become caption cues inside their scene: lead-in, then line, gap, line.
2. **Record to fit.** Each scene is recorded in headless Chromium through the CDP screencast, so frames are timestamped and the scene clock matches the narration clock. Actions can wait for a narration line with `cue: n`, and the scene ends once both the narration and the actions are done, plus a short hold.
3. **Assemble.** Segments are joined with `xfade` transitions. Narration lines are placed at absolute times, loudness-normalized, and mixed with optional music that ducks under the voice through sidechain compression. Captions are rendered as images by the browser, which keeps Korean, Japanese and Chinese text safe, and burned in after the crop. Each aspect ratio therefore gets its own correctly placed captions.
4. **Check.** Narration, captions, captured page text, terminal output and OCR of sampled frames are scanned for built-in secret patterns (AWS, GitHub, OpenAI/Anthropic, Google, Slack, Stripe, JWT, private keys) and for your `forbid` list. Every `expect` string must be visible. The build fails on any hit.

## Outputs

`out/<name>/<lang>[-<style>][-<N>s]/`:

| file | |
|---|---|
| `<name>.mp4` | 1920×1080 master with burned captions and embedded chapters |
| `<name>-9x16.mp4`, `<name>-1x1.mp4` | vertical (Shorts/Reels) and square cuts: `fit: blur` (default) or `fit: crop` with `focus` |
| `<name>.srt`, `<name>.vtt` | caption files (CJK-aware line wrapping) |
| `<name>.thumbnail.png` | 1280×720 |
| `<name>.preview.gif` | looping preview of the main demo scene |
| `<name>.chapters.txt` | YouTube chapter list |
| `report.json` | per-scene start, narration, action and total durations, length fit, check result |

## Styles

`style: clean` in the storyboard, or `--style promo` on the command line (the flag wins). A style bundles theme colors and fonts, card layout, transition type and speed, caption look, cursor speed and size, zoom intensity, music ducking, pacing and default voices. Any field you set in the storyboard overrides the preset, and a scene can take its own `style:`.

| style | for |
|---|---|
| `clean` | minimal SaaS: light, centered cards, calm fades |
| `dev` | dark, monospace, terminal-heavy, quick fade-through-black |
| `promo` | bold colors, kinetic titles, fast slide cuts, louder music |
| `tutorial` | slower narration, numbered steps, captions that stay on screen |
| `shorts` | vertical-first 1080×1920 recording, big captions, quick pacing |

Custom presets go in a file referenced by `styles: ./styles.yaml` (or `--styles`), and can `extends:` a built-in one. See [docs/storyboard.md](docs/storyboard.md#styles).

## Length

`--duration 30` (or `length: 30s`, `teaser`/`short`/`standard`/`long` = 15/30/60/90) fits the video to a target. `dvk plan --duration 30` prints the fitted timeline without rendering, and `dvk build --variants 15,30,60` renders several cuts.

The planner uses these levers in order:

1. `short` narration variants, lowest-`priority` scenes first
2. shorter holds, pauses and transitions
3. faster speech, at most +15%
4. dropping optional scenes (`required: true` scenes are never dropped)

When the result runs short, it uses `long` variants, a slightly calmer read, then extra hold. After recording, it checks the real length. If the cut runs over, it re-plans once with measured timings. Any remaining gap is padded with frozen frames, so the cut lands within ±5%, or `report.json` explains why it couldn't.

There is no need to write variants by hand: `--auto-variants simple` trims deterministically, and `--auto-variants llm` asks Gemini's free tier for shorter lines, falling back to `simple` if that fails. The Gemini key is read from `GEMINI_API_KEY` or `google.key` in `~/proj/auth.json`, and is never printed.

## Storyboard

```yaml
title: Tasklet
lang: en
languages: [en, ko]            # any text can be {en: ..., ko: ...}
style: clean
voice:
  backend: edge                # edge | say | piper | command
  ko: { voice: ko-KR-SunHiNeural }
serve: ./site                  # local static site → {{base}}
scenes:
  - id: intro
    type: card
    title: Tasklet
    subtitle: A to-do list that stays out of your way.
    narration: { en: Meet Tasklet., ko: 태스클릿을 소개합니다. }
  - id: app
    type: browser
    url: "{{base}}/index.html"
    narration: [Type a task, and press add., It lands at the top of your list.]
    actions:
      - click: "#q"
      - type: Ship the demo video
      - click: "#add"
      - cue: 1                   # wait for narration line 2
      - highlight: "#list li:first-child"
        label: New
      - zoom: "#stats"
```

Full reference: [docs/storyboard.md](docs/storyboard.md). Examples:

- [`examples/self-contained/`](examples/self-contained/storyboard.yaml): a local static page, every scene type, English and Korean, length variants. No services needed except edge-tts.
- [`examples/log-detective.yaml`](examples/log-detective.yaml): a port of a hand-written intro video, with a real app server, real CLI output, an LLM answer streamed in the browser, and secret masking.

## Compared with the hand-written original

The log-detective intro was a single 240-line script. Its pipeline was: macOS `say` narration, then Playwright `recordVideo`, then a captions overlay injected into the page, then an ffmpeg concat. `dvk` keeps that core idea (narration timing drives each recording) and adds:

- a declarative storyboard with validation and clear errors, so there is no code per video
- free neural voices (edge-tts, Korean included), with `say`, Piper or any CLI such as Kokoro as alternatives, caching, and automatic fallback when offline
- silence-trimmed TTS for tighter sync, plus `cue:` sync points inside actions
- CDP screencast capture with real frame timestamps instead of guessing the recording offset
- a visible cursor with eased, curved movement and click ripples; human-like typing rhythm; smooth zoom onto elements; highlight and spotlight that follow elements through scrolls; lower-thirds; step badges; a corner badge
- transitions (fade, slide, wipe and more), music with ducking, and loudness normalization
- SRT and VTT files; captions burned in after cropping, so they are placed correctly in 9:16 and 1:1
- thumbnail, GIF, chapters (a file and embedded in the MP4), and a duration report per scene
- a verification step: secrets, banned words, expected text, and OCR of the final frames
- styles, length fitting, multi-language builds, and a quick `preview`

## Tests

```sh
npm test
```

These cover the storyboard parser, timing math, planner, styles, caption wrapping, SRT/VTT output and the checker.

## License

MIT
