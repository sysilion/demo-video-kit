# Storyboard reference

A storyboard is a YAML (or JSON) file. Paths are relative to the file. `${VAR}` and `${VAR:-default}` are filled in from the environment.

A variable's value is data: it may contain `#`, `:`, quotes or line breaks, and it cannot add keys or lists to the storyboard. As in a shell, the default also applies to an empty variable. An unquoted value that is a plain number (`5`, `-2`, `0.5`), `true`/`false` or empty once filled in has that type (`wait: ${SECS}`); quote it to keep text (`type: "${PIN}"`). Commands (`run` and `start` in `setup:`/`teardown:`, `server.command`, `voice.command`, `cache.fingerprint` `run`, and terminal `cmd`/`exec`) are not filled in by dvk: the shell expands the variable, so write `"${VAR}"` in double quotes there as in any script. The terminal scene still shows the filled-in command, except with `vhs: {live: true}`, where the real shell shows what is typed into it.

## Top level

| key | default | |
|---|---|---|
| `title`, `name` | file name | `name` names the output files |
| `lang`, `languages` | `en`, `[lang]` | any value can be a map `{en: ..., ko: ...}` keyed by these languages; build one with `--lang ko`, or all with `--lang all` |
| `style` | none | `clean`, `dev`, `promo`, `tutorial`, `shorts`, `dev-explainer-kr`, `whiteboard`, `keynote`, `news-brief`, `retro-terminal`, `meme-shorts`, or a custom name ([Styles](#styles)) |
| `styles` | | file with custom presets |
| `length` | none | target length: `30`, `30s`, `1m30s`, `teaser`/`short`/`standard`/`long`, or `{target: 30, autoVariants: simple, tolerance: 0.05}` |
| `voice` | edge | [Voices](#voices) |
| `video` | `{width: 1920, height: 1080, fps: 30}` | the recording size; `shorts` makes it 1080×1920 |
| `theme` | `{preset: dark}` | `preset`: dark, light, midnight or sunset; plus `accent`, `accent2`, `background`, `foreground`, `font`, `mono`, `mark` (highlighter colour) |
| `look` | from style | stage skin: `flat`, `whiteboard`, `keynote`, `news`, `crt`, `meme` |
| `chrome` | from style | overlay furniture on every scene: `{headline, ticker, label, tickerTag, scanlines, tint, memeBars}`; `chrome: false` on a scene turns it off there. Not drawn on `video` scenes or vhs terminals (they are separate clips), so use the HTML terminal (`vhs: false`) when the bar must stay up |
| `ticker` | chapter titles | items for a news ticker (a list, or a language map of lists) |
| `sfx` | from style | synthesized sound effects `{volume, transition, pop, punchline}` with sounds `pop`, `whoosh`, `ding`, `blip`, `click`; `sfx: false` silences them |
| `frame` | from style | `{inset: 0.85, color}` shows browser scenes smaller, centred on a flat colour |
| `pops` | from style | look of keyword pop-ups: `{scale, punch, background, color, accent}` |
| `transition` | `{type: fade, duration: 0.5}` | `fade`, `fadeblack`, `fadewhite`, `dissolve`, `slide`/`slideleft`/`slideright`/`slideup`/`slidedown`, `smoothleft`, `wipeleft`, `circleopen`, `radial`, `zoomin`, `none` |
| `timing` | `{lead: 0.4, gap: 0.35, hold: 0.6}` | silence before the first line, between lines, and after the last one |
| `voice.backend: mock` | | a silent placeholder of a plausible length, for CI and offline runs. `DVK_TTS=mock` forces it; `DVK_TTS_FALLBACK=mock` adds it after the storyboard's own fallback |
| `pronounce` | | `{"Fly.io": "Fly dot I O"}`: spoken text only; captions keep the original |
| `serve` | | a static directory served on a free port; use `{{base}}` in URLs |
| `baseUrl` | | used instead of `serve` for a live site |
| `server` | | `{command, cwd, url, ready, env, timeout}`: shorthand for a single `setup` start step |
| `setup`, `teardown` | | lists of steps, run before every build, pre-flight and review, and after them: `run: cmd` (+ `creates: path` to skip when done), `start: cmd` (+ `wait: url`, `timeout`, `log`, `name`), `http: {url, method, json, body, headers, expect}`, `wait: url`, `sleep: sec`. Each step takes `cwd` and `env` |
| `env` | | environment for setup steps |
| `cache` | on | per-scene render cache: `false`, or `{browser: auto / true / false, fingerprint: [path, {run: cmd}], maxAgeDays: 30}`. `fingerprint` lists what identifies the recorded app (files, directories, or a command whose output changes when the app does), which lets browser scenes of non-static apps be cached. A scene can set `cache: false`. See `--no-cache` and `dvk cache clean` |
| `cookies` | | `[{name, value, url}]` added to every browser scene |
| `safeZones` | built-in | extra or overridden platform zones: `{tiktok: [{name, x, y, w, h}]}` in a 1080×1920 (or 1080×1080) frame |
| `terminal` | | `{engine: vhs}` renders every terminal scene with vhs |
| `motion` | from style | `{ease: expo, spring, quint; stagger: 3–6 frames; enter: {rise, scale, duration}; background: {drift, grade, grain, vignette}; stillZoom}` |
| `captions` | burn + srt + vtt | `{burn, srt, vtt, maxChars, persistent, offset (fraction of height to lift them), words, style: {scale, background, color, font, weight, stroke, uppercase}}`; `captions: false` turns off burn-in |
| `captions.words` | from style | word-level captions: `highlight` (current word lit, upcoming words dimmed), `pop` or `{mode: pop, max: 1–3}` (a few words at a time), `false`. Options: `{mode, max, color, background, dim: 0–1, scale}`. Timing: edge-tts word boundaries, estimated for other voices. `--word-captions highlight\|pop\|off` overrides it. `<name>.words.vtt` is always written |
| `music` | | `{file, volume: 0.18, duck: true, ratio, threshold}` or just a path; bring your own track |
| `outputs` | `16x9` | `{formats: [16x9, 9x16, 1x1, 4x5 or {aspect, fit: blur or crop, focus: 0..1, platforms: [tiktok, reels, shorts] or false}], thumbnail: {scene, at}, gif: {scene, start, duration, width, fps}, chapters, webSafe: true (mp4s with video and audio streams only: no embedded chapter track; also `--web-safe`), timeline: true / false / {otio, fcpxml}, dir}`; use `false` to skip one |
| `check` | secrets on | `{forbid: [word, /regex/i], expect: [text], secrets, ocr: auto/true/false, sampleEvery: 1, preflightTimeout: 8, ignoreConsole: [regex], ignoreRequests: [regex]}` (the last two filter dry-run noise: console errors, failed third-party requests) |
| `qa` | on | the quality report at the end of a build: `{strict, minScore, loudness: {target: -14, truePeak: -1, tolerance: 1.5}, cps: {default: {warn, max}, ko: {...}}, contrast: {min: 4.5, fail: 3, samples: 8}, freeze: {max: 5}, silence: {gap: 5, dropout: 1.5}, av: {warn: 0.1, max: 0.5}}`; `qa: false` turns it off. `loudness.target` is also what the mix is levelled to |
| `idle` | off | idle and loading compression in browser and desktop scenes: `true`, `speed`, `cut`, or `{mode: speed, speed: 6, min: 1.2, badge: true}`. Can be set in a style and per scene (`idle: false` to keep one scene as recorded). Narrated spans, `pause:`s and the closing hold are never compressed |
| `music.beatSync` | off | `true` or `{window: 0.25, pops: false, meter: 4}`: move every cut to the nearest beat of the music within `window` seconds; `pops` puts keyword pops on downbeats |
| `translate` | | `{auto: true, glossary: [Term, {Term: {ja: …}}], fit: true, model}`. `auto` translates missing `languages` in memory at build time; `fit` re-fits a dubbed language to the original's length. See `dvk translate` |
| `voice: recorded`, `recording` | | your own voice: `recording: take.wav` (one take, aligned to the narration with whisper) or, per scene, `recording: [line1.wav, line2.wav]` / `recording: scene-take.wav`. `voice: {backend: recorded, tts: edge}` names the TTS used for lines that were not read; `voice: tts` on a scene keeps that scene synthesized. `recording` may be a language map |
| `publish` | | metadata for `dvk publish`: `{title, description, summary, tags, link, privacy: private, categoryId, x: {text}}` |
| `mask` | | regexes replaced with `••••••` in page text and terminal output |
| `badge` | | small corner label on every scene |
| `locale`, `timezone` | from lang | passed to the browser |

## Scenes

Every scene has these fields:

| key | |
|---|---|
| `id` | letters, digits, `-`, `_`; used by `dvk preview <id>` |
| `type` | `card`, `browser`, `desktop`, `terminal`, `code`, `image`, `video`, `diagram`, `punchline` (inferred if omitted) |
| `narration` | a string (split into sentences, one caption each), a list (one cue per item), or items like `{text, say, caption}`. Variants: `{short: ..., medium: ..., long: ...}` |
| `captions` | a list overriding the caption of each line, or `false` |
| `pronounce` | per-scene additions |
| `chapter` | chapter title (the first scene gets one automatically); `false` to skip |
| `priority`, `required`, `min`, `max` | used by the length planner (default priority 5; first and last scenes 8) |
| `hold`, `lead`, `gap`, `duration` | timing overrides; `duration` fixes the length |
| `transition` | transition into the next scene |
| `style`, `theme`, `card`, `cursor`, `zoom` | per-scene style overrides |
| `lowerThird` | `{title, subtitle, at: 0.6, hold: 4.5}` |
| `expect` | text that must be visible in this scene |
| `badge`, `mask` | per scene |
| `pops` | keyword pop-ups and reaction stickers: `[{text, emoji, cue or at, delay, pos: center/top/bottom/left/right/tl/tr/bl/br or [x%, y%], hold: 1.5, punch, scale, sfx}]`. Text and emoji only. Works on every scene type except `video` and vhs terminals |
| `look`, `chrome`, `frame`, `sfx` | per-scene overrides (`false` turns chrome, frame or sfx off) |
| `headline`, `top` | text for the news headline bar or the meme top bar (defaults: the current chapter) |

### card

`kicker`, `title`, `subtitle`, `bullets`, `logo`, `html`, `align: center`, and `reveal: narration | timed` (bullets appear with narration cues or on a timer). Inline markup: `**bold**`, `*accent*`, `` `code` ``.

### browser

`url`, `zoomPage` (CSS zoom for small pages), `css`, `setup` (JS run before recording), `waitUntil`, `actions`. Each action has one verb:

| action | |
|---|---|
| `goto: url` | |
| `click: selector` | eased, curved cursor move, then press with a ripple. Selectors are CSS, `text=Sign in`, or `{text: ..., exact: true}` |
| `hover: selector` | |
| `type: text` + `into: selector`, `delay` (ms/char), `clear`, `enter` | human rhythm: jitter, slower after spaces and punctuation |
| `press: Enter` | |
| `select: selector` + `value` | |
| `wait: 1.5` / `pause: 1.5` | seconds (values of 100 or more are treated as ms) |
| `waitFor: selector` or `{text}` or `{function: "js expr"}` + `timeout` | |
| `scroll: top` / `bottom` / `600` / `{to: selector, offset}` / `{by: 400}` | smooth |
| `highlight: selector` + `label`, `hold` | outlined box that follows the element |
| `spotlight: selector` + `hold` | dims everything else; `spotlight: false` clears |
| `zoom: selector` or `[x, y, w, h]` + `scale` (or `fit`), `ms` | smooth zoom centered on the target; `zoom: out` or `unzoom` resets |
| `lowerThird: title` or `{title, subtitle}` + `hold` | |
| `clear` | removes highlights, spotlight and the lower third |
| `cue: n` | waits until narration line `n` (0-based) starts |
| `eval: "js"` | |

Any action can also take `cue: n` or `at: seconds` to wait before running, `optional: true` to skip it when the target is absent, and `key: true` to mark the review sheet's key frame.

Targets can be a CSS selector, `text=Label`, `{text, exact}` or `{role: button, name: "Save" or "/regex/", exact}`. A `click` can also take `{x, y}` or `{js: "expression returning {x, y}"}`.

### terminal

`title`, `prompt`, `typeDelay`, `steps`. A step is either a string (run it and show its real output) or `{cmd, exec, cwd, env, output, run, allowFail, lineDelay, pause, think, maxLines, cue}`. `exec` is what actually runs when it differs from the `cmd` shown on screen. `output` replays scripted text without running anything. ANSI codes are stripped and `mask` patterns are applied.

With `vhs: true` (or `vhs: {theme, fontSize, typingSpeed, padding, margin, background, live, cwd}`), the scene is rendered by charmbracelet/vhs. Commands are typed into a real bash. By default each command replays its captured, masked output; `live: true` runs them instead.

### code

`code` or `file`, `lang`, `title`, `heading`, `fontSize`, and `focus: [{lines: "3-5", cue: 1}, {lines: null, at: 6}]` to dim everything except the focused lines. Add `mark: token` (or a list) to a focus entry for a highlighter sweep over that token, or `marks: [{text, cue | at, lines}]` on the scene.

### diagram

`title`, `nodes`, `edges`, `columns`, `colors`. Boxes and arrows drawn on the stage and revealed step by step.

- `nodes`: `[{id, label, sub, icon (emoji), color, x, y (0..1), cue | at, delay}]`, or plain strings (the id is the slugged label)
- `edges`: `[{from, to, label, cue | at, delay}]`, or strings like `"a -> b: label"`

Without `cue`/`at`, nodes appear in order, each followed by the arrows it completes, spread over the narration lines (0.55 s apart when there is no narration). Items that share a cue are staggered by 0.45 s. The look decides how they appear: they pop on `flat`, get drawn stroke by stroke on `whiteboard`, and fade slowly on `keynote`.

### punchline

`text`, `emoji`, `subtitle`, `pause` (silence after the line, default 0.9 s), `sound` (default: the style's `sfx.punchline`). One big line slams in for a joke or a reveal. The scene can be as short as 1.2 s.

### image

`src`, `title`, `fit: contain | cover`, `kenburns: false`.

### video

`src`, `start`, `duration` (seconds, or `clip` for the clip's own length). The clip is fitted over a blurred copy of itself and muted. If the narration runs longer, the last frame is held.

## Voices

```yaml
voice:
  backend: edge              # edge | say | piper | command
  voice: en-US-AriaNeural    # default for every language
  rate: "+5%"                # or 1.05
  en: { voice: en-US-AndrewNeural }
  ko: { voice: ko-KR-SunHiNeural, rate: "+8%" }
  fallback: say              # used when the primary fails; the whole build switches, so the voice stays consistent
  model: ./voices/en_US-amy-medium.onnx                  # piper
  command: kokoro-tts {text_file} {out} --voice {voice}  # command backend
```

Some good free edge voices (`dvk voices edge --lang ko` lists all of them):

- English: en-US-AriaNeural, AndrewNeural, BrianNeural, EmmaNeural, JennyNeural
- Korean: ko-KR-SunHiNeural (female), InJoonNeural (male), HyunsuMultilingualNeural
- Japanese: ja-JP-NanamiNeural
- Chinese: zh-CN-XiaoxiaoNeural

Offline `say` voices: Samantha (en), Yuna (ko).

### desktop (macOS)

Records one app window with scripted AppleScript actions; see the README for permissions.

| field | |
|---|---|
| `app` | application name (activated before recording); `process` if the System Events process name differs |
| `window` | part of the window title, when the app has several windows |
| `bounds` | `{x, y, width, height}` in points: place and size the window first |
| `launch`, `launchWait` | `false` to leave the app alone; seconds to wait after activating (1.0) |
| `setup`, `teardown` | AppleScript snippets run before and after (teardown always runs) |
| `recorder` | force one or an order: `sck`, `screencapture`, `avfoundation` |
| `fallback` | when recording is impossible (CI, Linux, no permission): `skip` (default), `card`, or a path to a clip or still |
| `timeout` | seconds allowed per AppleScript call (20) |
| `actions` | `keystroke: text` (+ `delay` ms per character), `key: cmd+shift+n` / `return` / `tab` / arrows, `click: {x, y}` (window-relative points), `menu: [Menu, Item, …]`, `activate`, `applescript: source`, `cue: n`, `pause: s`; each takes `at`, `after`, `optional` |

## Styles

| field | |
|---|---|
| `theme` | colors and fonts (see above) |
| `card` | `{align: center or left, titleScale, kinetic: true (words pop in), stepNumbers: true, typewriter: true, underline: true (hand-drawn)}` |
| `look`, `chrome`, `sfx`, `frame`, `pops` | see the top-level table |
| `vhs` | default vhs settings for terminal scenes, e.g. `{theme: Homebrew}` |
| `transition` | `{type, duration}` |
| `captions` | `{persistent, maxChars, offset, words: highlight or {mode: pop, max}, style: {scale, background, color, weight, font, stroke, uppercase}}` |
| `cursor` | `{speed, size}` |
| `zoom` | `{scale, ms}`: the default intensity for `zoom:` actions |
| `music` | `{volume, ratio}`: a higher ratio ducks more |
| `voice` | `{rate, edge: {en: ..., ko: ...}}` |
| `timing` | `{lead, gap, hold}` |
| `video`, `outputs` | e.g. `shorts` records at 1080×1920 and outputs 9x16 |

Precedence, lowest to highest: built-in preset, then custom preset, then storyboard fields, then the scene's `style:` and its own fields.

```yaml
# styles.yaml
brand:
  extends: promo
  theme: { accent: "#e11d48", font: "Pretendard, sans-serif" }
  voice: { rate: 1.05 }
clean:                 # redefining a built-in extends it
  transition: { duration: 0.8 }
```

## Commands beyond build

| command | |
|---|---|
| `dvk qa [storyboard \| video.mp4] [--strict]` | quality report: score and issues with timestamps (`qa.md`, `qa.json`) |
| `dvk translate [storyboard] --to en,ja [--glossary f] [--dry-run] [--build]` | fill in languages with Gemini, in place |
| `dvk studio [storyboard] [--port 4173]` | local preview and edit web app |
| `dvk clean <recording> [--dry-run] [--zoom] [--cuts f]` | cut list and cleaned mp4 from a narrated screen recording |
| `dvk style learn <file \| URL> --name x` | a custom preset measured from a reference video |
| `dvk beats <music>`, `dvk clicktrack <out.wav>` | what beat sync sees; a synthetic click track |
| `dvk mcp` | MCP server on stdio |
| `dvk publish --youtube \| --x [--dry-run] [--yes]` | metadata and upload, behind a confirmation |

## Pre-flight and review

- `dvk check --dry-run` runs `setup`, then every browser scene's actions with no waits or easing. It reports `scene step N (verb selector): kind: message` for missing elements, HTTP ≥ 400 or failed navigations and requests, and console errors (filter these with `check.ignoreConsole`). `dvk build` runs it first (`--no-preflight` to skip).
- `dvk review` writes contact sheets with the in, key and out frames of every scene, estimated timestamps, captions, and safe-zone mock-ups for each short-form output.

## Length planner

`dvk plan --duration 30` prints the plan. Each scene's length is modeled as `max(narration/rate + hold, actions + min(hold, 0.3), min)`. Action time is estimated from the actions themselves (cursor moves, typed characters, pauses, `cue` waits). For the output to fit, write `short` variants for long scenes, give the core scene a high `priority`, and mark scenes that must never be dropped as `required`. Variants of a scene whose actions use `cue:` must have the same number of lines.
