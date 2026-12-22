# Writing a storyboard

A storyboard is one YAML file: settings for the whole video at the top, then the scenes in order under `scenes:`. Paths are relative to the file, and `${VAR}` is filled in from the environment. In a command (`run:`, `start:`, terminal `cmd`) the shell expands it, so put it in double quotes there.

This page covers what you use most. Every field is in the [storyboard reference](https://github.com/sysilion/demo-video-kit/blob/main/docs/storyboard.md).

## Skeleton

```yaml
title: Tasklet
name: tasklet                  # names the output files
lang: en
languages: [en, ko]            # any value can be {en: ..., ko: ...}
style: clean
voice:
  backend: edge                # edge | say | piper | command | mock
  en: { voice: en-US-AriaNeural }
  fallback: say                # when edge-tts cannot be reached
serve: ./site                  # a static folder, served locally → {{base}}
pronounce: { CLI: C L I }      # spoken text only; captions keep the original
outputs:
  formats: [16x9, 9x16]
check:
  forbid: [password]           # fails the build if it appears on screen or in captions
  expect: [Tasklet]            # text that must be visible

scenes:
  - id: intro
    type: card
    title: Tasklet
    narration: Meet Tasklet.
```

For a live site, use `baseUrl: https://my.app` instead of `serve`.

## Fields every scene has

| Field | |
|---|---|
| `id` | the scene's name, used by `dvk preview <id>` and `--only a,b` |
| `type` | `card`, `browser`, `desktop`, `terminal`, `code`, `image`, `video`, `diagram`, `punchline` |
| `narration` | a string (one caption per sentence), a list (one caption per item), or `{short, medium, long}` variants |
| `chapter` | chapter title; `false` for none |
| `priority`, `required` | what the length planner trims first ([length](/en/guide/styles#fitting-a-length)) |
| `pops` | keyword pop-ups and emoji stickers |
| `expect` | text that must be visible in this scene |

Write narration as short spoken sentences, one claim each.

::: warning Commas inside a YAML list
`narration: [Type a task, and press add.]` is **two** items. Quote a sentence that contains a comma: `["Type a task, and press add."]`
:::

## card

```yaml
- id: hook
  type: card
  kicker: It used to take 3 minutes
  title: "Done in **3 seconds**"       # **bold**, *accent*, `code`
  subtitle: Acme handles it *for you*.
  bullets: [Offline-first, Syncs across devices, Tiny CLI]
  reveal: narration                    # bullets appear with narration cues (timed: on a timer)
  narration: What took three minutes now takes three seconds.
```

## browser

```yaml
- id: app
  type: browser
  url: "{{base}}/index.html"
  zoomPage: 1.45                       # enlarge a small page for 1080p
  narration:
    - Type a task, and press add.
    - It lands at the top of your list.
    - Tick a box and the progress updates.
  actions:
    - click: "#q"
    - type: Ship the demo video
    - click: "#add"
    - cue: 1                           # wait for narration line 2 (0-based)
    - highlight: "#list li:first-child"
      label: New
      key: true                        # key frame on the review sheet
    - cue: 2
    - clear
    - click: "#list li:nth-child(2) .box"
    - zoom: "#stats"
      scale: 1.7
    - pause: 1.2
    - zoom: out
```

| Action | |
|---|---|
| `goto: url` | navigate |
| `click: selector`, `hover: selector` | an eased, curved cursor move, then a press |
| `type: text` (+ `into`, `clear`, `enter`) | typed with a human rhythm |
| `press: Enter` | a key |
| `waitFor: selector` | wait for an element |
| `scroll: bottom` / `600` / `{to: selector}` | smooth scroll |
| `highlight: selector` (+ `label`) | an outline that follows the element |
| `spotlight: selector` | dims everything else |
| `zoom: selector` (+ `scale`), `zoom: out` | zoom in and back |
| `cue: n` | wait until narration line `n` starts |
| `pause: 1.5` | seconds |

Selectors can be CSS, `text=Sign in` or `{role: button, name: "Save"}`. Any action takes `optional: true` to be skipped when its target is absent.

Start an app and reset its data with `setup:`, so every build begins from the same screens.

```yaml
setup:
  - run: rm -f data/demo.db && ./seed.sh
  - start: npm run dev -- --port 5173
    wait: http://127.0.0.1:5173/health
teardown: [rm -rf tmp]
```

## terminal

```yaml
- id: cli
  type: terminal
  title: zsh — tasklet
  prompt: "~/tasklet $"
  vhs: true                            # a real terminal through vhs; the HTML terminal otherwise
  steps:
    - tasklet --version                # really runs; its output is shown
    - cmd: tasklet stats               # what is shown
      exec: node stats.mjs             # what runs
    - cmd: tasklet sync
      output: "✓ 12 files synced"      # scripted output, nothing runs
  narration: There's a CLI too, for your weekly numbers.
```

## code

```yaml
- id: code
  type: code
  title: tasklet.config.js
  lang: javascript
  code: |
    export default {
      storage: "local",
      sync: { peers: ["laptop", "phone"] },
    };
  focus:
    - { lines: "2", cue: 0, mark: '"local"' }   # dim the rest, highlighter on "local"
    - { lines: "3", cue: 1, mark: peers }
  narration:
    - Configuration is one small file. Storage stays local.
    - Add peers to sync between your devices.
```

`file: ./config.ts` reads the code from a file instead.

## diagram

```yaml
- id: arch
  type: diagram
  title: How sync works
  nodes:
    - { id: browser, icon: "💾", label: Browser, sub: local storage, cue: 0 }
    - { id: sync, icon: "🔀", label: Sync engine, sub: merges changes, cue: 1 }
    - { id: devices, icon: "📱", label: Your devices, sub: phone · laptop, cue: 2 }
  edges:
    - { from: browser, to: sync, cue: 1 }
    - { from: sync, to: devices, cue: 2 }
  narration: [Saved locally first., The engine merges the changes., Every device gets them.]
```

Without `cue`, nodes appear in order across the narration lines. In the `whiteboard` style the strokes are drawn in.

## punchline

```yaml
- id: joke
  type: punchline
  emoji: "🫠"
  text: The developer still procrastinates
  pause: 0.9                           # silence after the line
  narration: Fun fact. The developer still procrastinates.
```

## image and video

```yaml
- id: shot
  type: image
  src: ./assets/dashboard.png
  fit: contain                         # contain | cover
  narration: This is the dashboard.

- id: clip
  type: video
  src: ./assets/demo.mp4
  start: 3
  duration: 6                          # or clip, for the clip's own length
  narration: A clip you shot yourself fits in too.
```

## desktop (macOS)

```yaml
- id: notes
  type: desktop
  app: TextEdit
  bounds: { x: 120, y: 90, width: 1280, height: 800 }
  setup: ['tell application "TextEdit" to make new document']
  teardown: ['tell application "TextEdit" to close front document saving no']
  fallback: card                       # when it cannot be recorded: skip | card | a clip or still
  narration: [Notes are typed straight into the app., One shortcut makes them bold.]
  actions:
    - keystroke: "Ship the demo video"
    - cue: 1
    - key: cmd+a
    - key: cmd+b
    - menu: [Format, Font, Bigger]
```

It needs Screen Recording and Accessibility permission: see [troubleshooting](/en/guide/troubleshooting#macos-permissions). On Linux and in CI the `fallback` is used.

## pops

Keyword pop-ups go on every scene type except `video` and vhs terminals. Text and emoji only.

```yaml
pops:
  - { text: 0s loading, cue: 1, pos: tr }                # on line 2, top right
  - { emoji: "😎", text: "2 / 4", cue: 2, pos: br, delay: 1.2 }
```

`pos` is `center`, `top`, `bottom`, `left`, `right`, `tl`, `tr`, `bl`, `br` or `[x%, y%]`.

## Several languages

```yaml
languages: [en, ko]
scenes:
  - id: intro
    type: card
    title: Tasklet
    subtitle: { en: A to-do list that stays out of your way, ko: 방해하지 않는 할 일 목록 }
    narration: { en: Meet Tasklet., ko: 태스클릿을 소개합니다. }
```

`dvk build --lang all` renders one video per language. [Translation](/en/guide/advanced#translation-and-dubbing) can fill the other languages in.

## Example storyboards

- [`examples/self-contained/storyboard.yaml`](https://github.com/sysilion/demo-video-kit/blob/main/examples/self-contained/storyboard.yaml): cards, a browser session, a diagram, code and a terminal, in English and Korean
- [`examples/self-contained/storyboard-casual.yaml`](https://github.com/sysilion/demo-video-kit/blob/main/examples/self-contained/storyboard-casual.yaml): pops, highlighter and a punchline in `dev-explainer-kr`
- [`site/media-src/intro.yaml`](https://github.com/sysilion/demo-video-kit/blob/main/site/media-src/intro.yaml): the intro video on this site's home page
