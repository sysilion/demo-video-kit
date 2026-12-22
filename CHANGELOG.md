# Changelog

All notable changes to this project are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Changed

- Node 22 or newer is required (Node 20 is past its end of life, and the tests ran on 22 only).
- **The default Gemini key file moved** from `~/proj/auth.json` to `~/.config/dvk/auth.json` (or `$XDG_CONFIG_HOME/dvk/auth.json`). `GEMINI_API_KEY` and `DVK_AUTH_FILE` work as before; to keep the old file, set `DVK_AUTH_FILE=~/proj/auth.json`.
- `${VAR}` in a storyboard is filled in after parsing, so a value with `#`, `:`, quotes or line breaks stays one value and can no longer add keys, and a parse error no longer shows it. Three things follow: a list or a mapping can no longer come out of a variable, an empty variable takes the `:-` default, and commands (`run:`, `start:`, `cmd`, …) are expanded by the shell instead of dvk, so `'${VAR}'` in single quotes stays as written and a variable that holds a whole command line needs `eval "$VAR"`.
- A flag that needs a value (`--lang`, `--out`, …) reports a usage error when there is none.
- Scene encodes run a few at a time (half the number of CPU cores) instead of all at once.
- The tests run on every pull request (`ci.yml`), and the render workflow fails when a build fails.

### Fixed

- Ctrl+C (and SIGTERM or a closed terminal) stops the `setup:` services and runs `teardown:` before dvk exits, also while setup is still going (a setup command that is running is stopped with everything it started). The same happens when the browser cannot be started.
- The same narration line twice in a row could make the first build fail: two workers wrote the same temporary files.
- A scene that failed to record left a timer running, which kept `dvk mcp` alive after its client had gone.
- `--flag=value` keeps a value that contains `=` (`--url=http://localhost:3000/?tab=1`).
- Narration that starts with a dash works with the `say` voice, and paths with quotes, `$` or backticks work with `piper`, `dvk pr` and recordings.
- Videos are encoded as limited-range `yuv420p` (they were tagged full-range `yuvj420p`, which some browsers and players handle badly).

### Added

- `dvk build --web-safe` (or `outputs: {webSafe: true}`): mp4s with only a video and an audio stream, without the embedded chapter track, for use in a web page.

## [0.3.1] - 2026-12-02

### Added

- The package is published to npm as `demo-video-kit`: `npm install -g demo-video-kit`. Installing runs no scripts.
- `dvk --version`, and `dvk doctor --fix`, which downloads the Chromium build Playwright needs. `dvk doctor` now reports a missing browser and exits with 1.
- The skill installs with `npx skills add sysilion/demo-video-kit`, `gh skill install sysilion/demo-video-kit demo-video`, or as a Claude Code plugin (`claude plugin marketplace add sysilion/demo-video-kit`, then `claude plugin install demo-video@demo-video-kit`).
- A publish workflow that sends a GitHub Release to npm with provenance.
- `CHANGELOG.md`, `CONTRIBUTING.md`, `CODE_OF_CONDUCT.md`, `SECURITY.md`, and issue and pull request templates.
- An onboarding site in Korean and English (`site/`, VitePress), deployed to GitHub Pages.

### Changed

- The skill moved from `skill/` to `skills/demo-video/`. `skill/` remains as a symlink.
- Translation requests are retried when Gemini is briefly overloaded.
- The render workflow retries apt and the browser install, and also runs when `src/`, `bin/`, `test/` or `package.json` change.
- Internal tidy-up with no change in behaviour: `src/build.mjs` is split into `output`, `servers`, `terminal`, `narrate`, `fit` and `verify` modules (it still exports the same names), the Gemini request lives in `src/gemini.mjs`, and repeated helpers are shared. See [docs/CLEANUP.md](docs/CLEANUP.md).

### Fixed

- The static server behind `serve:` could answer a request such as `/..%2fsite-private/key.txt` from a folder next to the served one whose name starts the same way. It now answers 403.
- A malformed percent escape in a URL no longer stops the static server (and the build with it); it answers 400.

## [0.3.0] - 2026-12-01

### Added

- `dvk qa`: an automatic quality report (`qa.md`, `report.json`) at the end of every build, covering loudness, caption reading speed, text contrast, black and frozen frames and silence gaps, with a score.
- Idle compression: still and loading stretches in browser and desktop recordings are found by local change and shortened.
- Beat-synced music: the beats of the music bed are detected (aubio, or a built-in detector) and cuts are nudged onto them. `dvk beats` prints what was detected and `dvk clicktrack` writes a test track.
- `dvk translate`: translation and dubbing of a storyboard with Gemini's free tier, with a glossary and a cache; `translate: {auto: true}` fills in missing languages at build time.
- Recorded narration: `voice: recorded` aligns your own voice to the script with whisper.
- `dvk clean`: tidies a narrated screen recording by cutting fillers, retakes and long pauses, and writes a cut list.
- `dvk style learn`: measures a reference video (cut rate, palette, captions, speech rate) and writes a custom style preset. Nothing of the reference is stored.
- `dvk mcp`: an MCP server on stdio, so agents can scaffold, check, build and review.
- `dvk studio`: a local web app to preview and edit a storyboard.
- `dvk publish`: YouTube and X upload with title, description, tags and chapters, only after a confirmation; `--dry-run` shows what would be sent.
- A weekly-report example storyboard, built by the render workflow together with its QA score.

### Fixed

- QA crops on even pixel sizes, and reports on-screen text contrast as a note and not as a warning.
- Three tests no longer depend on the machine they run on.

## [0.2.0] - 2026-12-01

### Added

- Six style presets: `dev-explainer-kr`, `whiteboard`, `keynote`, `news-brief`, `retro-terminal` and `meme-shorts`, with the `diagram` and `punchline` scene types, keyword pops and sound effects they use.
- Word-level highlighted captions and word-timed VTT.
- An incremental render cache: only scenes whose inputs changed are recorded again.
- Editable timeline export as OpenTimelineIO and FCPXML.
- `dvk init --from <repo | URL>`: drafts a storyboard from a repository or by crawling a site, then dry-runs it and repairs broken selectors.
- `dvk pr`: a short demo of what a pull request changes, with an optional PR comment.
- `desktop` scenes: record a macOS app window with scripted keystrokes, menus and clicks.
- A GitHub Actions workflow that renders the examples, and a mock voice (`DVK_TTS_FALLBACK=mock`) for runners that cannot reach the voice service.

### Changed

- The tests run with an explicit glob, so they work on Node 20 and 22.

### Fixed

- Cache savings are reported without counting parallel encodes twice.
- The OCR check limits tesseract to one thread per process.
- The log-detective example seeds its sample data in `setup:` and keeps its Korean subtitle clear of the 9:16 action-button zone.

## [0.1.0] - 2026-12-01

The first version: a YAML storyboard goes in, a narrated MP4 comes out.

### Added

- Storyboard parser, timing math and captions (SRT, VTT, burned in), with narration synthesized first and each scene recorded to fit it.
- Pluggable voices: edge-tts neural voices, macOS `say`, piper, or a custom command.
- Scene recording through a CDP screencast with a cursor, highlights and zoom; `card`, `browser`, `terminal`, `code`, `image` and `video` scenes.
- ffmpeg assembly with transitions and a ducked music bed, 9:16 and 1:1 cuts, a thumbnail, a GIF and chapters, plus a check for leaked secrets and expected text.
- Style presets (`clean`, `dev`, `promo`, `tutorial`, `shorts`), a length planner (`--duration`) and short narration variants.
- `setup:` and `teardown:`: commands, services with health checks, HTTP seeds and cookies, so every build starts from the same state.
- A pre-flight dry run of browser scenes (`dvk check --dry-run`), run before every build.
- Short-form safe zones: caption placement and a text-box intrusion check per platform.
- `dvk review`: a contact sheet of key frames, cuts and safe zones before rendering.
- Motion rules: easing presets, staggered entrances, layered backgrounds and a slow push-in on stills.
- Real terminal scenes through charmbracelet/vhs, with the HTML terminal as a fallback.
- `dvk init`, the self-contained Tasklet example, and the log-detective and Chicle example storyboards.
- The `demo-video` agent skill, the README and the storyboard reference.

### Fixed

- Captions shrink to fit the safe width.
- The narration mix pad is bounded, so ffmpeg always terminates.

[Unreleased]: https://github.com/sysilion/demo-video-kit/compare/v0.3.1...HEAD
[0.3.1]: https://github.com/sysilion/demo-video-kit/compare/v0.3.0...v0.3.1
[0.3.0]: https://github.com/sysilion/demo-video-kit/compare/v0.2.0...v0.3.0
[0.2.0]: https://github.com/sysilion/demo-video-kit/compare/v0.1.0...v0.2.0
[0.1.0]: https://github.com/sysilion/demo-video-kit/releases/tag/v0.1.0
