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
dvk doctor      # needs ffmpeg; optional: brew install tesseract tesseract-lang uv vhs
```

## Workflow

1. **Understand the product.** Read its README and landing page, or the app itself. Decide which 3 to 5 things the video should prove. One idea per scene.
2. **Scaffold.** Start from a draft when there is something to read: `dvk init <dir> --from <repo path | URL> [--lang ko|en] [--style X] [--duration 30] [--llm gemini]` reads the README, metadata, routes and pages (or crawls the site), drafts hook → flows → CTA with selectors it actually found, runs the dry run on it and repairs or flags broken selectors. For an app that needs a server, start it and add `--url http://localhost:PORT`. Treat the result as a draft: rewrite the narration (template text unless `--llm gemini`), check every claim, and replace the generic flows with the 3 to 5 things the video should prove. Otherwise run `dvk init <dir> [--lang ko] [--style clean]`. Then edit `<dir>/storyboard.yaml`. Use [references/storyboard-cheatsheet.md](references/storyboard-cheatsheet.md) for the syntax.
   - Use **real UI**: a `browser` scene with `url` and `actions`, plus a `terminal` scene whose steps really run (`vhs: true` gives a real terminal).
   - A native **macOS app** is a `desktop` scene (`app:`, AppleScript `actions:` such as `keystroke`, `key`, `menu`, `click`). It needs Screen Recording and Accessibility for the terminal, and the window on the visible desktop; give it `fallback: card` (or a clip) so builds on CI or Linux still work.
   - Make every build start from the same state with `setup:` and `teardown:`: start the app (`start:` + `wait:` health URL), reset or seed data (`run:`, `http:`), and generate fixtures (`creates:` skips work that is already done).
   - Shape: hook or title card, then the core demo scene (`priority: 9`, `required: true`), then 1 to 3 supporting scenes, then an outro card with the URL.
   - Write narration as short spoken sentences, one claim each. Use `cue: n` so actions happen as the line is spoken. Mark the money shot with `key: true`.
   - Add `pronounce:` for acronyms and domains. Put secrets in `mask:`, banned words in `check.forbid`, and must-see text in `check.expect`.
3. **Choose voice, style and length.** Use the "which style when" table in [references/voices-styles-length.md](references/voices-styles-length.md):

   | style | use it for |
   |---|---|
   | `clean` / `dev` / `promo` / `tutorial` / `shorts` | SaaS demos / devtools / launches / how-tos / plain 9:16 |
   | `dev-explainer-kr` | fast, funny Korean dev explainers: keyword pops, highlighter, punchlines, SFX |
   | `whiteboard` | concept and architecture explainers; diagrams draw themselves |
   | `keynote` | product reveals: big quiet type, slow fades, centred shots |
   | `news-brief` | changelogs and release notes: headline bar, ticker |
   | `retro-terminal` | fun CLI tools: CRT green, scanlines, typewriter |
   | `meme-shorts` | meme-y vertical cuts: top bar, outlined captions, zoom punches |

   The newer styles add scene types and props. Use `diagram` (boxes and arrows revealed per cue) for "how it works", `punchline` (one big line plus a pause) for a joke, `pops:` for 2–6-character keyword pop-ups or emoji reactions, and `focus: [{lines, mark: token}]` to highlight code. For casual Korean narration, follow [references/narration-casual-ko.md](references/narration-casual-ko.md). Motion is handled by the style; [references/motion-rules.md](references/motion-rules.md) has the rules for any custom `html:`.
4. **Dry run.** `dvk check --dry-run` runs every browser action in seconds. It fails with the scene, the step and the selector for a missing element, a failed navigation or a console error. Fix these first. `dvk build` also runs it.
5. **Review sheet, then fix, before the full render.** Run `dvk review [--style X] [--duration N]` (seconds, no TTS playback). Open each `review-N.png` it prints and **look at it**. For every scene it shows the first frame after the cut, the key frame and the last frame before the next cut, plus 9:16 and 1:1 mock-ups with the TikTok, Reels and Shorts UI areas in red. Check for:
   - empty or half-loaded screens, a wrong page, or a key frame that doesn't show the point of its narration
   - UI text too small to read at 1080p (fix with `zoomPage: 1.3`), and highlights or zooms on the wrong element
   - jarring cuts: two very different frames side by side with no reason
   - text, highlights or captions under the red safe zones (move them, change `fit`/`focus`, or narrow `platforms:`)
   - estimated timing that runs too long or too short

   Fix the storyboard and re-run `dvk review` until the sheet is clean. Only then render.
   Word captions: `meme-shorts` pops 1–3 words at a time and `dev-explainer-kr` highlights the spoken word. For any other style add `captions: {words: highlight}` (or `pop`), or pass `--word-captions highlight|pop|off`. Use `pop` only for 9:16 cuts with short lines.
6. **Preview fast** if motion needs checking: `dvk preview <scene-id>` renders at half resolution.
7. **Build.** Run `dvk build [--lang all] [--style X] [--duration 30 | --variants 15,30,60]`. The order is: pre-flight, then narration, then recording, then assembly, then the check, then the quality report. Outputs go to `out/<name>/<lang>[-style][-Ns]/`: `<name>.mp4`, `-9x16.mp4`, `-1x1.mp4`, `.srt`/`.vtt`/`.words.vtt`, `.thumbnail.png`, `.preview.gif`, `.chapters.txt`, `report.json`, `qa.md`, and `timeline/<name>.otio` + `.fcpxml` (open in DaVinci Resolve or Final Cut to finish the edit by hand).
8. **Check.** The build fails on a secret, a forbidden word, missing expected text, or text or captions inside a short-form safe zone. To re-run the check alone: `dvk check`. Never ship a video that failed the check.
9. **Read the quality report.** Open `qa.md` next to the mp4 (or run `dvk qa`). It scores the file and lists issues with timestamps and scene ids: loudness against -14 LUFS / -1 dBTP, captions that read too fast, low caption contrast, black frames, a frozen picture in a recording (a stuck loading screen), silence gaps and dropouts, audio/video length mismatch. Fix what it names: split or shorten a fast caption, add `idle: true` for a long wait, add narration or music over a silence. `dvk build --strict` fails on any warning.
10. **Report.** Give the absolute paths of the MP4s and the review sheet, the per-scene table and the total from the build log, the QA score and its issues, and anything in `report.json` under `length.notes` or `safeZones`.

## More than a build

- **Waits and loading screens:** `idle: true` (top level, style or scene) fast-forwards stretches where nothing happens and waits that outlast the narration, with a ⏩ badge; `idle: cut` removes them. Narrated spans stay at real time.
- **Music on the beat:** with the user's own track, `music: {file, beatSync: true}` moves every cut to the nearest beat (±250 ms) without touching narration. Never add music the user did not supply.
- **More languages:** `dvk translate --to en,ja` writes the translations into the storyboard (Gemini free tier; product names go in `translate: {glossary: [...]}`), each language gets a matching voice, and `dvk build --lang all` fits every dub to the original length. Read the translated lines before building: they are a draft. Without a key, add `{ko: …, en: …}` by hand.
- **The user's own voice:** `voice: recorded` + `recording: take.m4a`. The take is aligned to the narration with whisper; lines that were not read fall back to TTS and the build lists them.
- **A narrated screen recording instead of a storyboard:** `dvk clean talk.mp4 --dry-run` shows the cuts it would make (fillers, retakes, long pauses, idle stretches); without `--dry-run` it writes an editable `cuts.json`, an OTIO timeline and a cleaned mp4 with captions (`--zoom` follows on-screen activity). Show the proposed cuts before rendering when the recording matters.
- **"Make it look like this video":** `dvk style learn <file or URL> --name x` writes a custom preset from measurements only (cut rate, palette, captions, speech rate). Nothing is copied from the reference.
- **Hand-tuning:** `dvk studio` opens a local page with the timeline, the last build, inline editing with a live plan, re-render and the QA issues. Tell the user the URL; it edits the YAML in place.
- **Agents:** `claude mcp add dvk -- dvk mcp` exposes init_from, plan, review, check, build, qa, list_styles and translate as MCP tools.
- **Publishing:** only when the user asks for it. Always run `dvk publish --youtube --dry-run` first and show the summary. A real upload needs the user's own confirmation (`--yes` only when they said so in this conversation), is **private** unless they chose otherwise, and needs their OAuth client; X needs their API credentials. Never upload a video that failed the check or that the user has not seen.

## PR demos

For "make a demo for this PR" run `dvk pr --base <base branch> [--lang ko] [--llm gemini] [--url http://localhost:PORT]` in the repo on the PR branch. It reads the diff, finds the affected routes, components and CLI commands, and builds a 15–30s video with a GIF and `pr-demo.md` in `.dvk-pr/<sha>/`. Report the absolute paths and show the snippet. Edit `.dvk-pr/<sha>/storyboard.yaml` and `dvk build` it to refine. Posting is a separate, explicit step: only add `--comment owner/repo#n` (with `--assets-url` or `--upload` for the media) when the user asked for the comment to be posted.

## Iterating

- **Narration finishes before the actions do,** leaving long silence: add narration, or use `pause:` less. **Actions are cut off:** add a `cue:` or a later line.
- **Wrong word sounds:** add a `pronounce:` entry, or give the line as `{text: ..., say: ...}`.
- **The page is too small at 1080p:** set `zoomPage: 1.4` on the scene. To focus on a detail: `zoom: "#selector"` and later `zoom: out`.
- **A selector isn't found:** `dvk check --dry-run` names the scene, step and selector. Use `text=Visible label`, `{role: tab, name: "/Chat/"}`, or `optional: true` for elements that only sometimes appear.
- **Screens differ between builds:** move the state into `setup:` (fresh DB, seed calls), so the pre-flight, the review and the build each start from scratch.
- **Real terminal:** `brew install vhs`, then set `vhs: true` on terminal scenes. It falls back to the HTML terminal when vhs is missing.
- **Rebuilds are incremental.** Unchanged scenes are reused from `.dvk-cache/scenes`, so after editing one scene only that scene is re-recorded. If a browser scene shows stale UI, the app changed without dvk knowing: add `cache: {fingerprint: [../app/src]}` (or `{run: "git -C ../app rev-parse HEAD"}`), or build once with `--no-cache`. `dvk cache clean` empties it.
- **CI:** copy `.github/workflows/render.yml` to render storyboards on GitHub Actions and get the mp4s as artifacts; it needs no secrets and falls back to a silent placeholder voice (`DVK_TTS_FALLBACK=mock`) when edge-tts is unreachable.
- **edge-tts is offline:** the build falls back to macOS `say` for the whole video. Rebuild when the network is back. TTS is cached in `.dvk-cache/`.
- **OCR misses Korean text:** `brew install tesseract-lang`. Page text is checked even without OCR.
