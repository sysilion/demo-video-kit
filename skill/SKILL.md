---
name: demo-video
description: Make a narrated product demo, intro or promo video from a product, repo or URL with demo-video-kit (dvk). It writes a YAML storyboard covering title cards, a real browser session, terminal output, code and images; picks free neural TTS voices (Korean included), a style and a target length; then builds, checks and iterates. Use when asked for "데모 영상 만들어", "소개 영상", "홍보 영상", "튜토리얼 영상", "쇼츠 만들어", "demo video", "promo video", "product walkthrough video", "intro video", "explainer video", or a 30-second or 60-second cut.
---

# Demo videos with dvk

`dvk` turns a storyboard into an MP4. It synthesizes the narration first, records each scene to fit it, and adds captions, transitions, 9:16 and 1:1 cuts, a thumbnail, a GIF and chapters. It then checks the result for secrets and for expected text. Repo: https://github.com/sysilion/demo-video-kit

## Setup (once)

```sh
command -v dvk || (git clone https://github.com/sysilion/demo-video-kit ~/demo-video-kit && cd ~/demo-video-kit \
  && npm install && npx playwright install chromium && npm link)
dvk doctor      # needs ffmpeg; tesseract and uv are optional: brew install ffmpeg tesseract tesseract-lang uv
```

## Workflow

1. **Understand the product.** Read its README and landing page, or the app itself. Decide which 3 to 5 things the video should prove. One idea per scene.
2. **Scaffold.** Run `dvk init <dir> [--lang ko] [--style clean]`, then edit `<dir>/storyboard.yaml`. Use [reference/storyboard-cheatsheet.md](references/storyboard-cheatsheet.md) for the syntax.
   - Use **real UI** wherever possible: a `browser` scene with `url` and `actions`, `serve: ./site` for local static pages, or `server:` to start the app. Use `terminal` steps that really run, so the output is genuine.
   - Shape: hook or title card, then the core demo scene (`priority: 9`), then 1 to 3 supporting scenes, then an outro card with the URL.
   - Write narration as short spoken sentences, one claim each. Use `cue: n` so on-screen actions happen as the line is spoken.
   - Add `pronounce:` for acronyms, domains and versions (e.g. `SRE: S R E`, `Fly.io: Fly dot I O`).
   - Put real secrets in `mask:` and banned words in `check.forbid`. Product names you expect on screen go in `check.expect`.
3. **Choose voice, style and length.** See [reference/voices-styles-length.md](references/voices-styles-length.md).
   - Korean: `ko: { voice: ko-KR-SunHiNeural }` (female) or `ko-KR-InJoonNeural` (male). English: `en-US-AndrewNeural` or `en-US-AriaNeural`.
   - Style by purpose: SaaS or landing page → `clean`; CLI or developer tool → `dev`; launch or social → `promo`; how-to → `tutorial`; Shorts or Reels → `shorts`.
   - Length: product page 60s, social 30s, teaser 15s. Write `short` and `long` narration variants for the main scenes, or pass `--auto-variants simple|llm`.
4. **Preview fast.** Run `dvk preview <scene-id>` (half resolution, no extras). Extract a few frames to look at: `ffmpeg -i <mp4> -vf fps=1/2,scale=640:-1,tile=4x2 -frames:v 1 /tmp/t.png`. Then fix selectors, zoom targets and pacing.
5. **Plan the length.** Run `dvk plan --duration 30 [--style promo]`. If it reports ✗, add short variants, lower the priority of optional scenes, or trim actions.
6. **Build.** Run `dvk build [--lang all] [--style X] [--duration 30 | --variants 15,30,60]`. Outputs go to `out/<name>/<lang>[-style][-Ns]/`: `<name>.mp4`, `-9x16.mp4`, `.srt`/`.vtt`, `.thumbnail.png`, `.preview.gif`, `.chapters.txt`, `report.json`.
7. **Check.** The build runs the check automatically and exits non-zero on a forbidden string, a secret or missing expected text. To re-run it alone: `dvk check [--lang ko]`. Never ship a video that failed the check: fix the source and mask, then rebuild.
8. **Report.** Give the absolute paths of the MP4s, the per-scene table and the total from the build log, and anything in `report.json.length.notes`.

## Iterating

- **Narration finishes before the actions do,** leaving long silence: add narration, or use `pause:` less. **Actions are cut off:** add a `cue:` or a later line.
- **Wrong word sounds:** add a `pronounce:` entry, or give the line as `{text: ..., say: ...}`.
- **The page is too small at 1080p:** set `zoomPage: 1.4` on the scene. To focus on a detail: `zoom: "#selector"` and later `zoom: out`.
- **A selector isn't found:** the build log prints `! highlight: no element...`. Use `text=Visible label`.
- **edge-tts is offline:** the build falls back to macOS `say` for the whole video. Rebuild when the network is back. TTS is cached in `.dvk-cache/`.
- **OCR misses Korean text:** `brew install tesseract-lang`. Page text is checked even without OCR.
