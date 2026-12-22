# demo-video-kit (`dvk`)

**Docs and quick start: <https://sysilion.github.io/demo-video-kit/>** (한국어 · English)

Scripted product demo videos from a YAML storyboard. You describe the scenes (title cards, a real browser session, a macOS app window, terminal output, code, images or clips) plus the narration. `dvk` synthesizes the narration first, records each scene to fit it, and renders a finished video with captions, transitions, music ducking, vertical and square cuts, a thumbnail, a GIF and chapters. It then checks the result for leaked secrets and for text that should have appeared. Every build ends with a quality report: loudness, caption reading speed, contrast, black or frozen frames, silence gaps.

Everything it uses is free: Playwright/Chromium, ffmpeg, Microsoft Edge neural voices via `edge-tts` (no key needed), macOS `say` as an offline fallback, and tesseract for OCR. Optional extras are free too: Gemini's free tier for translation and drafts, whisper (whisper.cpp or faster-whisper) for your own voice and for cleaning recordings, yt-dlp for learning a style from a URL, aubio for beat detection (a built-in detector is used without it).

```sh
dvk init my-demo && cd my-demo            # or: dvk init my-demo --from ../my-app   (or --from https://my.app)
dvk check --dry-run        # run every browser action fast: missing selectors, bad navigations, console errors
dvk review                 # contact sheet of key frames, cuts and short-form safe zones, in seconds
dvk preview app            # fast half-resolution render of one scene
dvk build --lang all       # English and Korean cuts
dvk build --style promo --variants 15,30,60
dvk check                  # re-run verification on the last build
dvk pr --base main         # a 15–30s demo of the current pull request, with a GIF and a markdown snippet

dvk qa                     # quality report of the last build: score + issues with timestamps (also runs at the end of build)
dvk translate --to en,ja   # translate narration, captions and card text; each language gets a matching voice
dvk studio                 # local web app: timeline, player, inline editing with a live plan, re-render, QA issues
dvk clean talk.mp4         # tidy a narrated screen recording: fillers, retakes, pauses → cut list + cleaned mp4
dvk style learn ref.mp4 --name ours   # measure a reference video and write a custom style preset
dvk mcp                    # MCP server (stdio) for agents
dvk publish --youtube --dry-run       # title, description, tags, chapters; uploads only after a confirmation
```

## Install

```sh
brew install ffmpeg tesseract tesseract-lang uv vhs   # tesseract: OCR check; uv: runs edge-tts via uvx; vhs: real terminal scenes (all optional except ffmpeg)
npm install -g demo-video-kit                     # puts `dvk` on your PATH
dvk doctor --fix                                  # checks the tools and downloads Chromium for Playwright
```

Installing runs no scripts, so the browser is not downloaded until you ask for it: `dvk doctor --fix` does it, and so does `npx playwright install chromium`. To try it without installing, use `npx demo-video-kit doctor --fix`. For the tip of `main` rather than the latest release, install `github:sysilion/demo-video-kit` in place of `demo-video-kit`.

From a clone instead:

```sh
git clone https://github.com/sysilion/demo-video-kit && cd demo-video-kit
npm install && npx playwright install chromium
npm link
```

### As an agent skill

The `demo-video` skill in [`skills/demo-video`](skills/demo-video) teaches a coding agent to write the storyboard, build, check and iterate. Install it with whichever tool you use:

```sh
npx skills add sysilion/demo-video-kit                     # skills CLI: Claude Code, Codex, Cursor, Gemini CLI and others
gh skill install sysilion/demo-video-kit demo-video        # GitHub CLI (preview)

claude plugin marketplace add sysilion/demo-video-kit      # Claude Code plugin
claude plugin install demo-video@demo-video-kit
```

Inside Claude Code the same thing is `/plugin install demo-video --marketplace sysilion/demo-video-kit`. `skill/` at the top of the repository is a symlink to `skills/demo-video`, kept for existing setups that point at it.

`edge-tts` runs through `uvx` automatically. You can also `pipx install edge-tts`. Node 22+ is required.

Optional, each used only by the feature named: whisper for `voice: recorded` and `dvk clean` (`brew install whisper-cpp` plus a ggml model, or faster-whisper, which runs through `uvx` on its own), `brew install yt-dlp` for `dvk style learn <URL>`, `brew install aubio` for beat detection. `dvk doctor` lists what is there.

## How it works

0. **Set up, pre-flight, review.** `setup:` starts the app, resets and seeds its data, and waits on health URLs. `teardown:` cleans up afterwards. Every build therefore starts from identical screens. The pre-flight runs all browser actions headless in seconds and stops the build on a missing selector, a failed navigation or a console error. `dvk review` renders stills instead of video, so the problems can be fixed before the slow render.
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
| `<name>.words.vtt` | word-timed WebVTT (karaoke cues with inline timestamps) |
| `timeline/<name>.otio`, `timeline/<name>.fcpxml` | editable timeline for DaVinci Resolve and Final Cut Pro, with its media in `timeline/media/` |
| `<name>.thumbnail.png` | 1280×720 |
| `<name>.preview.gif` | looping preview of the main demo scene |
| `<name>.chapters.txt` | YouTube chapter list |
| `report.json` | per-scene start, narration, action and total durations, length fit, check result |
| `qa.md`, `qa.json` | the quality report: score, measurements and issues with timestamps and scene ids |

## Drafting a storyboard from a repo or a URL

`dvk init [dir] --from <repo path | URL>` writes a first draft so you start from something that already runs:

- **From a repo** it reads the README (title, intro, features, commands, code), package metadata (`package.json`, `pyproject.toml`, `Cargo.toml`, `go.mod`), routes (Next.js/Nuxt/SvelteKit file routes, Express/Fastify/Flask/FastAPI and React Router declarations) and CLIs. A static page in the repo (`site/`, `public/`, `docs/`…) is served and crawled locally. For an app that needs a server, start it and add `--url http://localhost:3000`; the routes it found are crawled first. The repo is only read; the draft goes to `dir`.
- **From a URL** it crawls a few same-origin pages with Playwright (`--pages 4`), collecting headings, buttons, links, inputs and a ranked list of selectors for each: `#id`, `data-testid`, `name`/`aria-label`/`placeholder`, `href`, stable classes, then a short structural path. Generated ids and CSS-module classes are skipped.

The draft is a hook card, one to three flows (by `--duration`), and a CTA card, with narration in `--lang ko|en` and the chosen `--style`. On a local page the flow really types and clicks; on a remote site it only hovers, highlights and scrolls, so nothing is submitted to someone else's server. Narration comes from deterministic templates. With `--llm gemini` (or `DVK_LLM=gemini`; free tier, key from `GEMINI_API_KEY` or [the auth file](#the-gemini-key)) Gemini rewrites the hook, the narration and the bullets from the collected facts; the line counts, URLs and selectors stay as collected, so the model cannot invent a step. Without a key, or if the call fails, the template text is kept.

Before it finishes, `init --from` runs `dvk check --dry-run` on the draft. A selector that does not resolve is replaced by the element's next candidate; when none is left the step is marked `optional: true` and flagged in a comment at the top of the file and in the command output. Third-party requests that fail on a real site go to `check.ignoreRequests`. The exit code is non-zero if the dry run still fails.

## PR demo mode

`dvk pr [--base main]` makes a 15–30 second demo of a pull request, to paste into its description:

```sh
dvk pr --base main                      # in the repo, on the PR branch (--base HEAD~1 demos the last commit)
dvk pr --base main --lang ko --llm gemini --duration 25
dvk pr --base main --url http://localhost:3000        # also record the affected route of a running app
```

It reads the diff from the merge base and works out what the change touches with heuristics: new CLI commands and flags (compared with the base version of the file, so existing ones are not reported), routes (file-system routes and route declarations in the changed files), components, docs and tests. From that it drafts a feature-focused storyboard: a hook card with the title and the size of the change, a "what changed" card, the most substantial added code (or `git diff --stat`), and an outro. When a static page in the repo changed, it screenshots the page at the base revision and now, and shows **before** and **after** stills followed by a live flow on the new page. `--llm gemini` rewrites the narration from those facts (optional; templates otherwise). The video is fitted to `--duration` (default 20, clamped to 15–30).

Outputs go to `.dvk-pr/<sha>/`, which ignores itself in git: `storyboard.yaml` (edit and `dvk build` it again), the mp4, a GIF of the whole cut, and `pr-demo.md`:

```md
### Demo: Add task export
![Add task export](pr-demo.preview.gif)
[▶ Watch with narration (mp4, 20s)](pr-demo.mp4)
| Changed | 6 files (+48 −3) in 2 commits |
| Commands | `export` |
```

Paste the snippet into the PR and drag the two files into the comment box; GitHub uploads them and fills in the URLs. **Nothing is posted unless you pass `--comment owner/repo#123`**, which posts the snippet with `gh pr comment`. A posted comment needs URLs for the media: give `--assets-url https://…/dir` if you host the files yourself, or `--upload` to put them on a prerelease `dvk-pr-<n>` of that repo with `gh release upload`. With neither, the comment carries the summary table and says the video was rendered locally.

## Word-highlighted captions

`captions: {words: highlight}` (or `--word-captions highlight`) lights up the word being spoken, karaoke-style: words already said stay bright and upcoming ones are dimmed. `words: {mode: pop, max: 2}` shows only 1–3 words at a time with a small punch-in, for shorts. `meme-shorts` (pop) and `dev-explainer-kr` (highlight) turn it on by default; `captions: {words: false}` or `--word-captions off` turns it off.

Timing comes from edge-tts `WordBoundary` events, shifted by the silence that is trimmed from each line. Other voices (`say`, Piper, a custom command) get an estimate proportional to the spoken characters. When a caption and the spoken text are tokenized differently (a `pronounce:` override, Japanese or Chinese without spaces), time is still warped through the real boundaries, so pauses land where the voice paused. Korean splits on spaces, Japanese and Chinese are segmented into words with `Intl.Segmenter`, and a word is never broken across lines. Every build also writes `<name>.words.vtt`, whatever the burn-in mode.

## Editable timeline

Every build also writes `timeline/<name>.otio` (OpenTimelineIO) and `timeline/<name>.fcpxml` (FCPXML 1.9), so the cut can be finished by hand: File → Import → Timeline in DaVinci Resolve, or File → Import → XML in Final Cut Pro. The timeline holds:

- one video clip per scene, from the clean segments (no burned-in captions), with the build's transitions as cross dissolves centred on each cut
- every narration line as its own audio clip at its exact time, sound effects and music on separate tracks, with their levels
- captions as a caption lane in FCPXML (iTT role); OTIO has no subtitle item, so they sit on a disabled `Captions` track with the text as clip names (import the `.srt` in Resolve for a native subtitle track)
- chapter markers

The media is collected in `timeline/media/` (hard links, so it costs no space) and referenced by absolute `file://` URLs; relink if you move the folder. The FCPXML validates against Apple's FCPXML 1.9 DTD and both files load in OpenTimelineIO's parsers. Turn it off with `outputs: {timeline: false}`, or pick one with `{timeline: {fcpxml: false}}`.

## Incremental render cache

Recording is the slow part, so each scene's encoded segment is cached in `.dvk-cache/scenes/` under a hash of everything that goes into it: the scene definition, the resolved style, the narration audio (content hash and cue timing), captured terminal output, the app it records, and dvk's own version and source. On the next build, unchanged scenes are reused and only the changed ones are re-recorded; the video is then re-composed. When nothing changed at all, the outputs are left alone and the build returns in about a second. A dry run that already passed with the same inputs is not repeated either. The build log and `report.json` (`cache`) say which scenes were reused and how much time that saved.

Browser scenes are cached only when the app is known not to have changed: a static `serve:` directory is hashed automatically. For an app started by `setup:` or an external URL, say what to hash with `cache: {fingerprint: [../app/src, {run: "git -C ../app rev-parse HEAD"}]}`; without it those scenes are re-recorded every build. `cache: false` (top level or per scene) and `--no-cache` turn it off, `dvk cache` shows what is stored, and `dvk cache clean [--all]` empties it. Entries unused for 30 days are pruned.

## Review sheet

`dvk review` writes `out/<name>/<tag>/review/review-N.png`. For each scene it shows the first frame after the cut, the key frame (the action marked `key: true`) and the last frame before the next cut, with estimated timestamps and captions. Next to these, it shows the key frame laid out in every 9:16, 1:1 and 4:5 output, with the TikTok, Reels and Shorts UI areas in red and the caption position marked.

## Short-form safe zones

9:16 and 1:1 outputs keep captions out of the platform UI: the caption bar, the action buttons and the top bar. Captions are placed above the tallest bottom band and kept narrower than the button column. Every on-screen text box is also tracked during recording: highlights, labels, lower-thirds, badges and card text. Each one is mapped through the output's crop or blur layout, and the check fails if any of them falls inside a zone. Platforms are configurable per output (`{aspect: 9x16, platforms: [tiktok, reels, shorts]}`), and zones can be overridden with `safeZones:`.

## Motion

Cards, code, terminal and image scenes follow [motion rules](skills/demo-video/references/motion-rules.md):

- spring and easeOutExpo presets, never linear easing
- entrances that combine fade, rise and scale
- elements staggered 3–6 frames apart
- a layered background: drifting gradient, colour grade, film grain and vignette
- a slow push-in on stills

Styles tune each of these.

## Terminal scenes with vhs

With [vhs](https://github.com/charmbracelet/vhs) installed (`brew install vhs`), `vhs: true` renders a terminal scene in a real shell and terminal emulator. The tape is generated from the steps; commands are typed, and their output is the output captured and masked during prepare, or `vhs: {live: true}` runs them. The scene is composited like a clip and timed to the narration. Without vhs, the HTML terminal is used.

## Desktop app scenes (macOS)

A `desktop` scene records a native app window while scripted actions run in sync with the narration:

```yaml
- id: notes
  type: desktop
  app: TextEdit
  bounds: { x: 120, y: 90, width: 1280, height: 800 }    # place the window first (optional)
  setup: ['tell application "TextEdit" to make new document']
  teardown: ['tell application "TextEdit" to close front document saving no']
  fallback: card                # when it cannot be recorded: skip (default) | card | ./clip.mp4 | ./still.png
  narration: [Notes are typed straight into the app., One shortcut makes them bold.]
  actions:
    - keystroke: "Ship the demo video"      # typed with a human rhythm
    - cue: 1                                # wait for narration line 2
    - key: cmd+a
    - key: cmd+b
    - menu: [Format, Font, Bigger]
    - click: { x: 240, y: 160 }             # points, relative to the window
    - pause: 1
```

The window is found through CGWindowList by process id (owner names are localized, so "Calculator" may be listed as "계산기"), and recorded with the first recorder that starts: a small ScreenCaptureKit helper (`src/desktop/capture.swift`, compiled once with `swiftc` into `~/.cache/dvk/`; captures only that window, even when another window overlaps it), then `screencapture -v` on the window rectangle, then ffmpeg `avfoundation` cropped to it. The clip is trimmed to the scene clock and composed like any other scene. Actions are AppleScript: `keystroke`, `key`, `click`, `menu`, `activate`, raw `applescript`, plus `cue`, `pause` and `optional: true`.

**Permissions.** macOS asks once, for the terminal app that runs `dvk`: *Screen Recording* (System Settings → Privacy & Security → Screen Recording) for the recorder, and *Accessibility* (same pane) for keystrokes, clicks and window placement; controlling an app also triggers an *Automation* prompt the first time. Restart the terminal after granting them. `dvk doctor` shows which recorder will be used. The window has to be on the visible desktop: not on another Space, not behind a full-screen app, and the screen must be unlocked.

**Elsewhere.** On Linux, in CI (`CI` set) or with `DVK_DESKTOP=off`, desktop scenes are not attempted: each one is replaced by its `fallback:` or dropped, and the rest of the video builds as usual. The same happens when a recording fails at build time (no permission, no window): the build warns, leaves the scene out and carries on. Desktop scenes are never cached.

## Styles

`style: clean` in the storyboard, or `--style promo` on the command line (the flag wins). A style bundles theme colors and fonts, card layout, transition type and speed, caption look, cursor speed and size, zoom intensity, music ducking, pacing and default voices. Any field you set in the storyboard overrides the preset, and a scene can take its own `style:`.

| style | for |
|---|---|
| `clean` | minimal SaaS: light, centered cards, calm fades |
| `dev` | dark, monospace, terminal-heavy, quick fade-through-black |
| `promo` | bold colors, kinetic titles, fast slide cuts, louder music |
| `tutorial` | slower narration, numbered steps, captions that stay on screen |
| `shorts` | vertical-first 1080×1920 recording, big captions, quick pacing |
| `dev-explainer-kr` | fast, funny Korean dev explainer: flat canvas, bouncing keyword pop-ups, highlighter on code, step-by-step diagrams, punchlines, synthesized SFX |
| `whiteboard` | hand-drawn concept explainer: marker colors, strokes that draw themselves in |
| `keynote` | minimal: large type, slow fades, centered product shots (dark or light) |
| `news-brief` | changelogs and release notes: headline bar, ticker, quick factual pacing |
| `retro-terminal` | CRT green phosphor, scanlines, typewriter titles |
| `meme-shorts` | vertical meme cut: top bar, outlined captions, zoom punches, emoji reactions |

The newer styles come with two scene types, `diagram` (boxes and arrows revealed per narration cue) and `punchline` (one big line plus a pause). They also add `pops:` (text or emoji pop-ups on any scene), code highlighter marks, and sound effects synthesized with ffmpeg, with no samples shipped. `examples/self-contained/storyboard-casual.yaml` shows all of them. The style research behind `dev-explainer-kr` is in [docs/style-research/](docs/style-research/coding-apple-notes.md).

Custom presets go in a file referenced by `styles: ./styles.yaml` (or `--styles`), and can `extends:` a built-in one. See [docs/storyboard.md](docs/storyboard.md#styles).

## Length

`--duration 30` (or `length: 30s`, `teaser`/`short`/`standard`/`long` = 15/30/60/90) fits the video to a target. `dvk plan --duration 30` prints the fitted timeline without rendering, and `dvk build --variants 15,30,60` renders several cuts.

The planner uses these levers in order:

1. `short` narration variants, lowest-`priority` scenes first
2. shorter holds, pauses and transitions
3. faster speech, at most +15%
4. dropping optional scenes (`required: true` scenes are never dropped)

When the result runs short, it uses `long` variants, a slightly calmer read, then extra hold. After recording, it checks the real length. If the cut runs over, it re-plans once with measured timings. Any remaining gap is padded with frozen frames, so the cut lands within ±5%, or `report.json` explains why it couldn't.

There is no need to write variants by hand: `--auto-variants simple` trims deterministically, and `--auto-variants llm` asks Gemini's free tier for shorter lines, falling back to `simple` if that fails. 
### The Gemini key

The optional Gemini features look for a key in this order, and never print it:

1. the `GEMINI_API_KEY` environment variable
2. `google.key` (or `gemini.key`) in the JSON file that `DVK_AUTH_FILE` points to
3. the same field in `~/.config/dvk/auth.json` (`$XDG_CONFIG_HOME/dvk/auth.json` when that is set): `{"google": {"key": "..."}}`

## Quality report

`dvk build` ends with `dvk qa`, and `dvk qa [storyboard | video.mp4]` runs it on its own. It measures the finished file and writes `qa.md` and `qa.json`: a score out of 100 and a list of issues, each with a timestamp and the scene it falls in.

| measure | how | default limits |
|---|---|---|
| loudness | EBU R128 (`ebur128`): integrated LUFS and true peak | -14 LUFS ±1.5, ≤ -1 dBTP. The mix is levelled to this target with one measured gain and a true-peak limiter |
| caption reading speed | characters per second of every caption cue | warn / error above 20 / 25 (Latin scripts), 12 / 16 (Korean), 10 / 13 (Japanese), 9 / 12 (Chinese) |
| caption contrast | WCAG ratio of the pixels under sampled caption boxes (text vs. plate) | ≥ 4.5:1, error below 3:1 |
| on-screen text contrast | the same for sampled title and card text | a note below 3:1 |
| black frames | `blackdetect` | none |
| frozen picture | `freezedetect`; more than 5 s in a browser, desktop, terminal or video scene is a warning (a stuck loading screen) | cards and stills are expected to stand still |
| silence | gaps of 5 s or more; 1.5 s of silence where narration should be playing is a dropout | |
| A/V length | audio vs. video stream duration | within 0.1 s |

Errors cost 15 points, warnings 5. `--strict` (or `qa: {strict: true}`) fails the build on any warning; `qa: {minScore: 80}` sets a floor; every limit can be changed under `qa:` (`loudness`, `cps`, `contrast`, `freeze`, `silence`, `av`); `qa: false` or `--no-qa` turns it off.

## Idle and loading compression

```yaml
idle: { mode: speed, speed: 6 }     # top level, in a style, or per scene; `idle: cut` removes the stretch instead
```

Inside browser and desktop recordings, stretches where nothing happens are played fast (4–8× is a good range) with a small ⏩ badge, or cut. They are found two ways: long gaps between the recorder's change-only frames, and the recorder's own log of waits (page loads, `waitFor`), which also catches a loading screen whose spinner keeps the pixels moving. The scene clock is re-mapped, so cues, captions, the timeline and the cache stay in sync. Anything the narration covers stays at real time, and so do deliberate `pause:`s and the closing hold, so compression applies to waits that outlast the narration. Options: `{mode: speed | cut, speed: 6, min: 1.2 (shortest stretch, s), badge: true | false | "text"}`; `idle: false` on a scene keeps it as recorded.

## Beat-synced music

```yaml
music:
  file: ./track.mp3                 # your own file: no music is bundled
  beatSync: { window: 0.25, pops: true }
```

The beats and tempo of the track are detected (with `aubio` when installed, otherwise a small onset detector written in plain JS on PCM decoded by ffmpeg), and every scene cut moves to the nearest beat within ±250 ms. A cut moves later by holding the outgoing scene, or earlier by giving up closing hold the scene has to spare; narration is never cut and never moves inside its scene. With `pops: true`, keyword pops that fall near a downbeat land on it and sound a little louder. `dvk beats track.mp3` prints what was detected; `dvk clicktrack click.wav --bpm 120` writes a synthetic click track to try it with.

## Translation and dubbing

```sh
dvk translate storyboard.yaml --to en,ja [--glossary terms.yaml] [--dry-run] [--build]
```

Narration, captions and card text (titles, bullets, chapters, labels, pops, typed text) become language maps, written into the YAML in place with comments kept. Translation uses Gemini's free tier (key from `GEMINI_API_KEY` or [the auth file](#the-gemini-key)) and is cached per string. Before a string is sent, `{placeholders}`, `{{base}}`, `${VARS}`, `` `code` ``, URLs and glossary terms are replaced by tokens, and a translation is only accepted when every token comes back; otherwise the source text stays. `translate: {glossary: [Tasklet, {CLI: {ja: コマンドライン}}]}` keeps or maps product terms. Without a key the command fails with the reason and shows how to add the text by hand.

Each language gets an edge-tts voice of its own: a voice pinned for one language (`ko-KR-InJoonNeural`) is swapped for the same-gender voice of the language being built, and 18 languages have defaults. A dubbed language is then fitted to the length of the original through the planner (shorter variants, a slightly faster or calmer read), so every cut lands on the same timing. Instead of running the command, set `translate: {auto: true}` and list `languages: [ko, en, ja]`: missing languages are translated in memory at build time, nothing is written.

## Your own voice

```yaml
voice: recorded
recording: ./voice/take.m4a         # one long take for the whole storyboard
scenes:
  - id: intro
    narration: [Meet Tasklet., A to-do list that stays out of your way.]
  - id: app
    recording: [app-1.wav, app-2.wav]   # or a file per line (or one take per scene: recording: app.wav)
```

A take is transcribed with whisper word timestamps and force-aligned to the narration text, character by character, so a misheard product name or an aside between lines does not throw it off. It is cut into lines, lightly denoised and levelled, and those lines drive timing and word captions exactly as synthesized ones do. A line that was not read (or a missing file) falls back to the TTS voice, and the build says which. Needs whisper.cpp or faster-whisper for takes; a transcript you already have works too, as `<take>.words.json` (`[{text, start, end}]`).

## Cleaning up a screen recording

```sh
dvk clean talk.mp4 --dry-run        # only show the proposed cuts
dvk clean talk.mp4 [--zoom] [--lang ko] [--transcript [words.json]] [--no-captions]
dvk clean talk.mp4 --cuts talk-clean/talk.cuts.json     # apply an edited cut list
```

For a recording you narrated yourself. It is transcribed (whisper), then cuts are proposed for filler words (um, uh, 음, 어, えーと …), retakes (a sentence started again, abandoned or repeated: the last take stays), long pauses, and idle stretches where nothing moves; a silent stretch where the screen is busy is played 4× instead. It writes `<name>.cuts.json` (editable: flip `enabled`, move times, add cuts), `<name>.otio` (the kept ranges over the original file, for an editor), `<name>.srt`, and `<name>.clean.mp4` with burned captions. `--zoom` zooms in where the on-screen activity stays in one place (typing, a form).

## Learning a style from a reference video

```sh
dvk style learn reference.mp4 --name ours        # or a URL (fetched with yt-dlp, analysed, deleted)
dvk build --styles styles/ours.yaml --style ours
```

Analysis only. The reference is measured: cut rate and whether cuts are hard or soft, dominant palette, background type, caption position, size and treatment (plate or outline; from OCR boxes on frames, the recognised text is discarded), speech rate (whisper when available, otherwise estimated from the audio level) and whether a music bed plays. The result is `styles/<name>.yaml`, a custom preset that extends the nearest built-in style, plus `<name>.notes.md` with the numbers. No frame, logo, text or audio of the reference is stored or reused.

## Studio

```sh
dvk studio storyboard.yaml [--port 4173] [--lang ko] [--open]
```

A local web app for the last mile: a scene timeline with thumbnails and durations, a player for the last build and for each scene's clip, an inline editor for narration, style and duration with a live plan preview, a "re-render this scene" button (unchanged scenes come from the scene cache), and the QA issues, which jump to their timestamp when clicked. Edits are written into the YAML in place through its document model, so comments survive; an edit that would break the storyboard is refused. The server listens on 127.0.0.1 only and rejects requests with a foreign `Host` or `Origin`.

## MCP server

```sh
claude mcp add dvk -- dvk mcp                                          # dvk on your PATH (npm link)
claude mcp add dvk -- npx -y demo-video-kit mcp        # or without installing (run `npx -y demo-video-kit doctor --fix` once)
```

`dvk mcp` speaks the Model Context Protocol on stdio and exposes `init_from`, `plan`, `review`, `check`, `build`, `qa`, `list_styles` and `translate`. Each tool returns a one-line summary, absolute file paths and the details as structured content. Logs go to stderr; long builds send progress notifications. For other clients: `{"mcpServers": {"dvk": {"command": "dvk", "args": ["mcp"]}}}`. Uploading is deliberately not a tool.

## Publishing

```sh
dvk publish --youtube --dry-run     # show the title, description, tags and chapters; upload nothing
dvk publish --youtube               # asks before uploading; --yes confirms up front
dvk publish --x
```

The title, description, tags, chapters (from `<name>.chapters.txt`, when YouTube would accept them: three or more, 10 s each) and post text come from the storyboard and the last build; `publish: {title, description, tags, link, privacy, x: {text}}` overrides any of them. The summary is always shown and nothing is uploaded without `--yes` or a typed `yes` at an interactive prompt.

- **YouTube**: the Data API with the OAuth device flow. Create a free OAuth client of type "TVs and Limited Input devices" in the Google Cloud console and give it as `DVK_YOUTUBE_CLIENT_ID` / `DVK_YOUTUBE_CLIENT_SECRET` or `~/.config/dvk/youtube-client.json`. The token is stored in `~/.config/dvk/youtube-token.json` (mode 0600). Privacy defaults to **private**; `--privacy unlisted|public` changes it.
- **X**: only when API credentials are configured (`X_API_KEY`, `X_API_SECRET`, `X_ACCESS_TOKEN`, `X_ACCESS_SECRET`, or `~/.config/dvk/x.json`); otherwise it is skipped with a note.

## Rendering on GitHub Actions

[`.github/workflows/render.yml`](.github/workflows/render.yml) renders the example storyboards on every push that touches `examples/`, `templates/`, the source (`src/`, `bin/`, `package.json`) or the workflow, and on demand (Actions → render → Run workflow, optionally with your own storyboard path, language and extra `dvk build` flags). It installs ffmpeg, CJK fonts, tesseract, Chromium and edge-tts on a stock Ubuntu runner, builds each storyboard in its own matrix job, and uploads the mp4s, captions, thumbnails, the editable timeline and `report.json` as artifacts. npm, the Playwright browser and the narration cache are cached between runs. The job summary lists each video with its length, voice and check result.

It needs no paid service and no secret. If the runner cannot reach the voice service, narration falls back to a silent placeholder of the right length (`DVK_TTS_FALLBACK=mock`), so the render still completes and the summary says so. `DVK_TTS=mock` forces that placeholder, which is also handy for offline work. A `GEMINI_API_KEY` repository secret is optional: with it, the `draft` job writes its storyboard with Gemini; without it the deterministic templates are used. The job fails when a build, its check or its QA report fails.

The tests have a workflow of their own, [`ci.yml`](.github/workflows/ci.yml), which runs on every pull request and every push to `main`: on Linux, and, on a macOS runner, compile the ScreenCaptureKit helper and run the desktop-scene tests.

To use it in your own repository, copy the workflow, install dvk in it (`npm install demo-video-kit`) and point the matrix at your storyboards.

## Storyboard

```yaml
title: Tasklet
lang: en
languages: [en, ko]            # any text can be {en: ..., ko: ...}
style: clean
voice:
  backend: edge                # edge | say | piper | command | mock (silent placeholder for CI)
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

- [`examples/self-contained/`](examples/self-contained/storyboard.yaml): a local static page with cards, a live browser session, a step-by-step diagram, code and a terminal, in English and Korean, with length variants. No services needed except edge-tts.
- [`examples/self-contained/storyboard-report.yaml`](examples/self-contained/storyboard-report.yaml): a slow report page with idle compression, cuts on the beat of a synthetic click track, the QA report, and English added by `dvk translate`.
- [`examples/log-detective.yaml`](examples/log-detective.yaml): a port of a hand-written intro video, with a real app server, real CLI output, an LLM answer streamed in the browser, and secret masking.
- [`examples/chicle.yaml`](examples/chicle.yaml): a port of the Chicle demo, in Korean. `setup:` builds synthetic media, starts a FastAPI backend with a patched network edge and a Vite frontend, and health-checks both. The storyboard also uses role selectors, clicks computed from chart axes, an API-fetched overlay and a 9:16 Shorts cut.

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
- a verification step: secrets, banned words, expected text, OCR of the final frames, and short-form safe zones
- a pre-flight dry run of every browser action, and a review sheet before rendering
- setup and teardown with health checks and seeding, for identical screens on every build
- motion rules (spring/expo easing, staggered entrances, layered backgrounds) and real terminals through vhs
- styles, length fitting, multi-language builds, and a quick `preview`
- word-highlighted captions from the voice's own word timings, and word-timed VTT
- an incremental per-scene cache, so a rebuild only re-records what changed
- an editable timeline (OpenTimelineIO and FCPXML) for finishing in Resolve or Final Cut
- drafts from a repo or a URL (`init --from`), PR demos (`dvk pr`), macOS app windows (`desktop` scenes), and a GitHub Actions render
- a quality report on every build, idle and loading compression, cuts on the beat of your music
- translation and dubbing, your own recorded voice, clean-up of narrated screen recordings, styles learned from a reference
- a local studio, an MCP server for agents, and guarded uploads to YouTube and X

## Tests

```sh
npm test
```

These cover the storyboard parser, timing math, planner, styles, motion rules, safe zones, setup and teardown, VHS tapes, caption wrapping, SRT/VTT output and the checker, the pipeline helpers (static server, URL resolution, terminal capture, plan tables) and the CLI itself (argument parsing, exit codes, error messages), plus word-level captions, the render cache, the timeline export, the draft generator, PR demos, desktop scenes (with a mock recorder) and the mock voice, plus the quality report, idle compression, beat detection and alignment, translation (with a stand-in for Gemini), recorded-voice alignment, recording clean-up, style learning, the MCP server (through a client harness), the studio (driven with Playwright) and publishing (against a mock API: nothing is ever uploaded). The pre-flight, review, draft, cache and PR tests drive headless Chromium against local pages; none of them needs the network.

## Source layout

`dvk help` lists every command and flag. The code behind them:

| | |
|---|---|
| `bin/dvk.mjs` | the CLI: argument parsing and one `case` per command |
| `src/storyboard.mjs`, `styles.mjs`, `motion.mjs`, `safezones.mjs` | loading and normalizing a storyboard, style presets, motion rules, platform safe zones |
| `src/build.mjs` | `build()`: prepare, narrate, record each scene, assemble, render the outputs, write `report.json` |
| `src/narrate.mjs`, `tts/`, `voice.mjs`, `asr.mjs` | narration: TTS backends and their cache, the user's recorded voice, whisper alignment |
| `src/fit.mjs`, `planner.mjs`, `shorten.mjs` | length fitting: estimates, the planner, short narration variants |
| `src/servers.mjs`, `setup.mjs`, `terminal.mjs` | what a recording runs against: the static server, `setup:`/`teardown:`, captured terminal output |
| `src/lifecycle.mjs` | stops services, teardown and the browser when dvk is interrupted |
| `src/record.mjs`, `stage/`, `desktop.mjs`, `desktop/`, `vhs.mjs` | recorders: headless Chromium, the stage page, macOS windows, vhs |
| `src/compose.mjs`, `captions.mjs`, `timing.mjs`, `idle.mjs`, `beats.mjs`, `sfx.mjs`, `export.mjs` | assembly: ffmpeg graphs, captions, timeline math, idle compression, beat sync, sound effects, OTIO/FCPXML |
| `src/verify.mjs`, `check.mjs`, `qa.mjs`, `review.mjs`, `output.mjs` | pre-flight and check, forbidden/expected text and OCR, the quality report, the review sheet, output paths |
| `src/cache.mjs` | the per-scene render cache and its fingerprints |
| `src/draft.mjs`, `pr.mjs`, `translate.mjs`, `gemini.mjs` | storyboard drafts, PR demos, translation, and the one place that talks to Gemini |
| `src/clean.mjs`, `stylelearn.mjs` | cleaning a narrated recording, learning a style from a reference video |
| `src/studio.mjs`, `studio/`, `mcp.mjs`, `publish.mjs` | the local studio, the MCP server, uploads |
| `src/util.mjs` | process, file and number helpers shared by all of the above |

[docs/CLEANUP.md](docs/CLEANUP.md) records the 0.3.1 tidy-up: what was surveyed, what moved, and what was left alone.

## License

MIT
