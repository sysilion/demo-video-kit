# Quick start

From nothing to a first video in about five minutes. The steps are written for macOS and are the same on Linux.

## 1. Prerequisites

| Tool | Needed | Used for |
|---|---|---|
| Node.js 20+ | yes | running dvk |
| ffmpeg | yes | encoding, assembly, loudness |
| uv | recommended | runs the free `edge-tts` voices through `uvx` |
| tesseract, tesseract-lang | optional | OCR check of the finished frames |
| vhs | optional | terminal scenes in a real terminal |

```sh
brew install ffmpeg tesseract tesseract-lang uv vhs
```

Only ffmpeg is required. A missing optional tool turns off just its own feature.

## 2. Install

```sh
git clone https://github.com/sysilion/demo-video-kit && cd demo-video-kit
npm install && npx playwright install chromium
npm link          # puts `dvk` on your PATH
```

## 3. Check the tools: `dvk doctor`

```sh
dvk doctor
```

`✓` marks a tool that was found and `-` one that was not. `edge-tts` can show `-` as long as `uvx` shows `✓`. You need `ffmpeg` and `chromium`.

## 4. Scaffold: `dvk init`

```sh
dvk init my-demo
cd my-demo
```

This writes `storyboard.yaml` and a practice page, `site/index.html`, with three scenes: a title card, a browser recording and an outro card.

To start from a product you already have:

```sh
dvk init my-demo --from ../my-app        # reads the README, routes and CLI
dvk init my-demo --from https://my.app
```

## 5. Build: `dvk build`

```sh
dvk build
```

The build runs a pre-flight of every browser action, synthesizes the narration, records each scene, assembles the cut, renders the outputs, then checks the result and writes a quality report. The practice storyboard takes a minute or two.

Faster checks before a full render:

```sh
dvk check --dry-run     # missing selectors, failed navigations, console errors
dvk review              # a contact sheet of key frames
dvk preview intro       # one scene at half resolution
```

## 6. Result

Everything lands in `out/<name>/<lang>/`:

| File | |
|---|---|
| `<name>.mp4` | 1920×1080 with burned captions and chapters |
| `<name>.srt`, `.vtt`, `.words.vtt` | captions, word-timed cues |
| `<name>.thumbnail.png` | 1280×720 |
| `<name>.preview.gif` | looping preview of the main scene |
| `<name>.chapters.txt` | YouTube chapter list |
| `report.json` | per-scene timing and the check result |
| `qa.md`, `qa.json` | quality score and issues |
| `timeline/` | editable timeline for DaVinci Resolve and Final Cut Pro |

Add vertical and square cuts with `outputs: { formats: [16x9, 9x16, 1x1] }`.

## Next

- Edit a scene and run `dvk build` again: only changed scenes are re-recorded.
- [Writing a storyboard](/en/guide/storyboard): scene types with examples to copy
- [Styles and length](/en/guide/styles): `--style`, `--duration`, `--variants`
- [Using it as an agent skill](/en/guide/agent-skill): hand the work to Claude Code
