# Styles and length

## Picking a style

A style bundles colors and fonts, card layout, transitions, the caption look, cursor speed, zoom intensity, and a default voice and speech rate. Set `style: clean` in the storyboard or pass `--style promo`; the flag wins.

```sh
dvk styles                              # list them
dvk build --style whiteboard
dvk preview app --style promo           # compare cheaply on one scene
```

<StyleGallery />

| Style | Use it for | Look and pacing | English voice |
|---|---|---|---|
| `clean` | SaaS and landing-page walkthroughs, internal demos | light, centered cards, calm fades | Aria, ×1.00 |
| `dev` | CLI, API and devtool demos | dark, monospace, fades through black | Brian, ×1.05 |
| `promo` | launch teasers, ads | bold colors, kinetic titles, fast slide cuts | Andrew, ×1.10 |
| `tutorial` | how-tos, onboarding | step numbers, captions that stay up, slower | Jenny, ×0.94 |
| `shorts` | short-form that looks like the product | recorded at 1080×1920, big captions, quick | Emma, ×1.12 |
| `dev-explainer-kr` | fast, funny Korean dev explainers | flat cream canvas, keyword pops, code highlighter, punchlines, SFX | Brian, ×1.14 |
| `whiteboard` | concept and architecture explainers | hand-drawn look, diagrams draw themselves in | Ava, ×1.00 |
| `keynote` | product reveals, announcements | large light type, slow one-second fades, centred product shots | Andrew, ×0.96 |
| `news-brief` | changelogs, release notes, weekly updates | headline bar, ticker, short factual lines | Christopher, ×1.06 |
| `retro-terminal` | fun CLI tools, a retro brand | green CRT, scanlines, typewriter titles | Brian, ×1.00 |
| `meme-shorts` | meme-style Shorts, Reels, TikTok | 1080×1920, top bar, outlined captions popping 1–3 words, emoji | Emma, ×1.14 |

Pick by **audience and tone** first, then by content. A diagram-heavy piece works in `whiteboard` or `dev-explainer-kr`. A real product UI looks best in `clean`, `keynote` or `dev`. Jokes need `punchline` scenes and short lines, so use `dev-explainer-kr` or `meme-shorts`.

### Adjusting a style

Anything set in the storyboard overrides the style, and a scene can take its own.

```yaml
style: clean
theme: { accent: "#e11d48" }       # only the accent color
sfx: false                         # no sound effects
scenes:
  - id: launch
    style: promo                   # this scene only
```

Keep a combination you reuse in a file, extending a built-in style:

```yaml
# styles.yaml
brand:
  extends: promo
  theme: { accent: "#e11d48", font: "Inter, sans-serif" }
  voice: { rate: 1.05 }
```

```sh
dvk build --styles styles.yaml --style brand
```

A preset can also be [measured from a reference video](/en/guide/advanced#learning-a-style-from-a-reference-video).

### Word-highlighted captions

`meme-shorts` and `dev-explainer-kr` light up the word being spoken. Turn it on elsewhere:

```yaml
captions: { words: highlight }     # or pop: 1–3 words at a time, for vertical cuts
```

```sh
dvk build --word-captions highlight    # highlight | pop | off
```

## Fitting a length

### Presets

| Target | Name | Typical shape |
|---|---|---|
| 15s | `teaser` | title, core demo, outro |
| 30s | `short` | hook, demo, one supporting scene, outro |
| 60s | `standard` | the full tour |
| 90s | `long` | the tour plus architecture or code |

```yaml
length: 30s          # 30, 30s, 1m30s, teaser, short, standard, long
```

```sh
dvk build --duration 30
```

### `dvk plan`: the plan without rendering

```sh
dvk plan --duration 30
```

```text
plan for 30s → 30.0s ✓ (±5%)  rate ×1.01  holds ×0.33  pauses ×0.75  transitions ×1.00
scene          prio  variant  narration  hold   duration
hook              8! short         2.0s   0.1s      2.1s
storyboard        7  medium        5.0s   0.1s      5.1s
app               9! medium        7.1s   0.1s      9.6s
pipeline          5  medium        6.4s   0.1s      6.5s
build             6  medium        4.5s   0.1s      4.6s
outro             8! short         2.9s   0.1s      3.0s
```

It shows which narration variant each scene got and how far the speech rate and holds were adjusted. `!` marks a `required` scene.

### `--variants`: several cuts in one run

```sh
dvk build --variants 15,30,60
```

Each cut gets its own folder: `out/<name>/<lang>-15s/`, `-30s/`, `-60s/`.

### What the planner does, in order

1. Switches to `short` narration variants, lowest-priority scenes first.
2. Shortens holds, pauses and transitions.
3. Speeds the voice up, by 15% at most.
4. Drops optional scenes. A `required: true` scene is never dropped.

When a cut runs short it uses `long` variants, a slightly calmer read, then extra hold. After recording it re-plans once if the real length runs over, and the result lands within ±5% of the target; when it cannot, `report.json` says why.

### Writing for it

```yaml
- id: app
  type: browser
  priority: 9                  # higher stays longer (default 5; first and last scenes 8)
  required: true               # never dropped
  narration:
    short: [Type a task., It lands on top.]
    medium:
      - Type a task, and press add.
      - It lands at the top of your list.
  actions:
    - click: "#q"
    - cue: 1
```

Variants of a scene whose actions use `cue:` need the same number of lines. You can also have the variants written for you:

```sh
dvk build --duration 30 --auto-variants simple   # trimmed by rule
dvk build --duration 30 --auto-variants llm      # Gemini free tier; falls back to simple
```
