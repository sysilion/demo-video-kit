# Storyboard reference

A storyboard is a YAML (or JSON) file. Paths are relative to the file. `${VAR}` and `${VAR:-default}` are expanded from the environment before parsing.

## Top level

| key | default | |
|---|---|---|
| `title`, `name` | file name | `name` names the output files |
| `lang`, `languages` | `en`, `[lang]` | any value can be a map `{en: ..., ko: ...}` keyed by these languages; build one with `--lang ko`, or all with `--lang all` |
| `style` | none | `clean`, `dev`, `promo`, `tutorial`, `shorts`, or a custom name ([Styles](#styles)) |
| `styles` | | file with custom presets |
| `length` | none | target length: `30`, `30s`, `1m30s`, `teaser`/`short`/`standard`/`long`, or `{target: 30, autoVariants: simple, tolerance: 0.05}` |
| `voice` | edge | [Voices](#voices) |
| `video` | `{width: 1920, height: 1080, fps: 30}` | the recording size; `shorts` makes it 1080×1920 |
| `theme` | `{preset: dark}` | `preset`: dark, light, midnight or sunset; plus `accent`, `accent2`, `background`, `foreground`, `font`, `mono` |
| `transition` | `{type: fade, duration: 0.5}` | `fade`, `fadeblack`, `fadewhite`, `dissolve`, `slide`/`slideleft`/`slideright`/`slideup`/`slidedown`, `smoothleft`, `wipeleft`, `circleopen`, `radial`, `zoomin`, `none` |
| `timing` | `{lead: 0.4, gap: 0.35, hold: 0.6}` | silence before the first line, between lines, and after the last one |
| `pronounce` | | `{"Fly.io": "Fly dot I O"}`: spoken text only; captions keep the original |
| `serve` | | a static directory served on a free port; use `{{base}}` in URLs |
| `baseUrl` | | used instead of `serve` for a live site |
| `server` | | `{command, cwd, url, ready, env, timeout}`: starts an app before recording and stops it afterwards |
| `captions` | burn + srt + vtt | `{burn, srt, vtt, maxChars, persistent, style: {scale, background, color, font, weight}}`; `captions: false` turns off burn-in |
| `music` | | `{file, volume: 0.18, duck: true, ratio, threshold}` or just a path; bring your own track |
| `outputs` | `16x9` | `{formats: [16x9, 9x16, 1x1, 4x5 or {aspect, fit: blur or crop, focus: 0..1}], thumbnail: {scene, at}, gif: {scene, start, duration, width, fps}, chapters, dir}`; use `false` to skip one |
| `check` | secrets on | `{forbid: [word, /regex/i], expect: [text], secrets, ocr: auto/true/false, sampleEvery: 1}` |
| `mask` | | regexes replaced with `••••••` in page text and terminal output |
| `badge` | | small corner label on every scene |
| `locale`, `timezone` | from lang | passed to the browser |

## Scenes

Every scene has these fields:

| key | |
|---|---|
| `id` | letters, digits, `-`, `_`; used by `dvk preview <id>` |
| `type` | `card`, `browser`, `terminal`, `code`, `image`, `video` (inferred if omitted) |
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

Any action can also take `cue: n` or `at: seconds` to wait before running.

### terminal

`title`, `prompt`, `typeDelay`, `steps`. A step is either a string (run it and show its real output) or `{cmd, exec, cwd, env, output, run, allowFail, lineDelay, pause, think, maxLines, cue}`. `exec` is what actually runs when it differs from the `cmd` shown on screen. `output` replays scripted text without running anything. ANSI codes are stripped and `mask` patterns are applied.

### code

`code` or `file`, `lang`, `title`, `heading`, `fontSize`, and `focus: [{lines: "3-5", cue: 1}, {lines: null, at: 6}]` to dim everything except the focused lines.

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

## Styles

| field | |
|---|---|
| `theme` | colors and fonts (see above) |
| `card` | `{align: center or left, titleScale, kinetic: true (words pop in), stepNumbers: true}` |
| `transition` | `{type, duration}` |
| `captions` | `{persistent, maxChars, style: {scale, background, weight, font}}` |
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

## Length planner

`dvk plan --duration 30` prints the plan. Each scene's length is modeled as `max(narration/rate + hold, actions + min(hold, 0.3), min)`. Action time is estimated from the actions themselves (cursor moves, typed characters, pauses, `cue` waits). For the output to fit, write `short` variants for long scenes, give the core scene a high `priority`, and mark scenes that must never be dropped as `required`. Variants of a scene whose actions use `cue:` must have the same number of lines.
