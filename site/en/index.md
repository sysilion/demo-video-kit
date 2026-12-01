---
layout: home
title: demo-video-kit
titleTemplate: Demo videos from a YAML storyboard

hero:
  name: demo-video-kit
  text: Demo videos from one storyboard file
  tagline: Describe the scenes and the narration in YAML. dvk synthesizes the voice, records a real browser session to fit it, and renders an MP4 with captions and transitions. Every tool it uses is free.
  actions:
    - theme: brand
      text: First video in 5 minutes
      link: /en/guide/quickstart
    - theme: alt
      text: Browse the styles
      link: /en/guide/styles
    - theme: alt
      text: GitHub
      link: https://github.com/sysilion/demo-video-kit

features:
  - icon: 🎙️
    title: Narration first
    details: Every line is synthesized and measured before anything is recorded, so each scene is recorded to fit its voice.
  - icon: 🎬
    title: Real screens
    details: A browser, a macOS app window or a terminal, driven by the script, with an eased cursor, typing, zooms and highlights.
  - icon: 🎨
    title: 11 styles
    details: From a calm SaaS walkthrough to a vertical meme cut. Change --style and build the same storyboard again.
  - icon: ⏱️
    title: Fits a length
    details: Give --duration 30 and the planner picks narration variants, speech rate and holds to land within ±5%.
  - icon: ✅
    title: Checked
    details: The build fails if a secret shows up on screen. A quality report scores loudness, caption speed, contrast and frozen frames.
  - icon: 🤖
    title: Agent-ready
    details: Ships with a Claude Code skill and an MCP server, so an agent can go from a repo to a finished video.
---

## Style gallery

One storyboard, built once per style.

<StyleGallery />

## What it looks like

```sh
dvk init my-demo && cd my-demo
dvk build
dvk build --style promo --duration 30
```

```yaml
title: Tasklet
style: clean
serve: ./site                  # served locally; use {{base}} in URLs
scenes:
  - id: intro
    type: card
    title: Tasklet
    narration: Meet Tasklet.
  - id: app
    type: browser
    url: "{{base}}/index.html"
    narration: ["Type a task, and press add.", It lands at the top of your list.]
    actions:
      - click: "#q"
      - type: Ship the demo video
      - click: "#add"
      - cue: 1                 # wait for narration line 2
      - highlight: "#list li:first-child"
```

Start with the [quick start](/en/guide/quickstart): install to first video in about five minutes. [Styles and length](/en/guide/styles) says which style to use when.
