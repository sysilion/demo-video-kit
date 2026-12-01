# Troubleshooting and FAQ

Start with `dvk doctor`: it lists the tools it found and the recorder it will use.

## macOS permissions

Only `desktop` scenes (app windows) need them. Browser scenes need none.

| Permission | Where | For |
|---|---|---|
| Screen Recording | System Settings → Privacy & Security → Screen & System Audio Recording | recording the window |
| Accessibility | System Settings → Privacy & Security → Accessibility | keystrokes, clicks, window placement |
| Automation | the prompt shown the first time an app is controlled | AppleScript control |

Grant them to the **terminal app** that runs `dvk` (Terminal, iTerm, VS Code…), then quit and reopen it.

If recording still fails:

- The window has to be on the visible desktop: not on another Space, not behind a full-screen app.
- The screen must be unlocked.
- A scene that cannot be recorded is left out with a warning and the rest builds as usual. `fallback: card` puts a card in its place.

## Korean, Japanese or Chinese text shows as boxes

Captions and cards are drawn by the browser (Chromium), so the system needs fonts for those scripts. macOS has them. On Linux and in CI:

```sh
sudo apt-get install -y fonts-noto-cjk fonts-noto-color-emoji
```

To use a particular font, install it and name it in the theme:

```yaml
theme: { font: "Pretendard, sans-serif" }
```

## OCR misses Korean text

The check reads frames of the finished video with tesseract, which needs the Korean data.

```sh
brew install tesseract-lang                 # macOS
sudo apt-get install -y tesseract-ocr-kor   # Ubuntu
```

The build log then shows `tesseract eng+kor`. Page text, narration, captions and terminal output are checked even without OCR. `dvk check --no-ocr` or `check: { ocr: false }` skips just the OCR.

## edge-tts

- **`dvk doctor` shows `-` for edge-tts**: fine as long as `uvx` shows `✓`; it runs as `uvx edge-tts`. With neither, `brew install uv` or `pipx install edge-tts`.
- **No network**: edge-tts is an online service. When it fails, the whole video switches to macOS `say` (`voice: { fallback: say }`). Rebuild when the network is back.
- **CI or offline, no voice needed**: `DVK_TTS=mock` produces silent narration of the right length, so timing and captions can still be checked.
- **Listing voices**: `dvk voices edge --lang en`.
- **A word sounds wrong**: add `pronounce: { "Fly.io": "Fly dot I O" }`. Captions keep the original.

Synthesized lines are cached in `.dvk-cache/`, so the same line is not fetched twice.

## FAQ

### A selector is not found

`dvk check --dry-run` names the scene, the step and the selector. Switch to `text=Visible label` or `{role: button, name: "Save"}`, or add `optional: true` for an element that only sometimes appears.

### The narration ends while the screen keeps moving (or the other way round)

A scene lasts as long as the longer of its narration and its actions. For a long silence, add narration or use `pause:` less. If actions are cut off, tie them to a line with `cue:`.

### The UI text is too small

Set `zoomPage: 1.4` on the scene. To focus on one part, use `zoom: "#selector"` and later `zoom: out`.

### Screens differ between builds

Move the state into `setup:`: a fresh database and seed calls, so the pre-flight, the review and the build each start from scratch.

### I changed the app but the old screen shows

The render cache does not know the app changed. Build once with `dvk build --no-cache`, or say what identifies the app:

```yaml
cache: { fingerprint: [../app/src, { run: "git -C ../app rev-parse HEAD" }] }
```

### The length misses the target

Look at `dvk plan --duration 30` first. Give long scenes a `short` variant and the core scene a high `priority`. The reason for a miss is in `report.json` under `length.notes`.

### Captions sit under the buttons in a vertical cut

9:16 and 1:1 outputs keep captions out of the TikTok, Reels and Shorts UI areas, and the check fails when text falls inside one. `dvk review` shows the areas in red. Change `fit` or `focus`, or narrow `platforms:`.

### Terminal scenes look fake

`brew install vhs`, then `vhs: true` on the scene renders it in a real terminal. Without vhs the HTML terminal is used.

### Is it really all free?

Yes: Playwright/Chromium, ffmpeg, edge-tts (no key), macOS `say` and tesseract. The optional translation and draft rewriting use Gemini's free tier, and voice alignment uses whisper. No music is bundled; bring your own track.

### Does it run on Windows?

It is tested on macOS and Linux. `desktop` scenes are macOS only; elsewhere their `fallback` is used.

### I found a bug

Open a [GitHub issue](https://github.com/sysilion/demo-video-kit/issues) with the output of `dvk doctor` and the build log.
