# Style research: fast, casual Korean dev explainers (코딩애플)

Analysis notes for the `dev-explainer-kr` preset. The source is the general technique of a popular
Korean developer explainer channel, studied from four popular uploads from 2026 (each about
5 minutes long, 590k–780k views): metadata, auto-generated Korean subtitles, thumbnails, and frames
sampled at low resolution (360p, one frame every 2–10 s). Nothing from the videos is kept in this repo or
shipped with the kit: no frames, logo, channel name, characters, thumbnails, jingle, music, voice,
fonts or catchphrases. The scratch files were deleted after the analysis. Everything below
describes the techniques in our own words.

## What makes it recognizable

The format is one person talking fast and dry over a plain screen, with a steady stream of small
visual gags. The humor comes from the gap between a serious technical topic and very casual,
everyday comparisons. Production is deliberately low-key: the jokes land because the visuals
stay simple.

## Pacing and cuts

- Videos run about 5 minutes and cover one topic: a news item, an incident, or a technology explained from zero.
- Measured visual changes (ffmpeg scene detection at a 0.25 threshold) came out at 26–85 per video,
  an average of one every **3.5–11 seconds**. The real rhythm is faster, because many changes are
  small elements added onto an unchanged background (an arrow, a label, a sticker), which scene
  detection does not count. In the denser videos something new appears every **1.5–3 seconds**.
- There are almost no transition effects. Visuals change on hard cuts, or items pop onto the same canvas.
- The narration hardly pauses. Sentences flow into each other and the next visual comes in mid-sentence.

## Narration tone

- Speech is fast: about **6.8–7.8 Korean syllables per second** across the four videos. A default
  neural voice at normal speed manages about 5.5–6.
- The register is casual polite speech (해요체 mixed with plain -다 endings), full of spoken connectors:
  "근데" (32 times in the samples), "자," to start a step, "아무튼" to wrap up a digression. It is not
  strictly 반말, but it reads like a friend talking.
- Rhetorical questions set up each explanation ("…어떻게 확인할까요?"), and the very next line answers them.
- Abstract ideas get mundane comparisons: a key is "a password made of numbers", and earning money
  becomes "buying rice with it". Internet slang and gamer slang appear sparingly.
- Punchlines are deadpan. A joke is delivered in the same flat voice, and a reaction visual does the
  timing for it. A video often ends on a dry callback to its opening joke instead of a summary.
- There is self-deprecation and mild sarcasm about big tech, but no shouting and no hype words.

## Text, captions and emphasis

- **No burned-in subtitles.** On-screen text is sparse: short labels next to things, quoted inner
  thoughts in quotation marks ("…"), small "▼"-style headings over a screenshot, numbered section
  titles ("2. ...") centered on black.
- Emphasis inside screenshots: a **red rectangle** around the key line, and a black or white
  **highlight band** behind a key quote, like a marker swipe.
- Arrows (→, ←) with a two- or three-word label connect concepts. Formulas and numbers sit on plain
  backgrounds, labeled with arrows.
- Text is small and understated: mostly plain sans-serif in white on black. Thumbnails use one large
  object on a black background and almost no text.

## Background and layout

- A **flat solid background**, black in the recent uploads (white in older ones), with no gradients,
  textures or frames.
- One centered element at a time: a screenshot, a cut-out photo, a chart or a curve, at about 30–50% of
  the frame and surrounded by empty space.
- Browser and editor screen recordings are shown full-frame when the actual UI matters, then it cuts back to the flat canvas.
- Diagrams are built **step by step** on the same canvas: first one box, then an arrow, then a second
  box, then a label. Charts grow one bar at a time.

## Transitions, sound and inserts

- Hard cuts, and elements that simply appear: an occasional quick scale-in, never decorative wipes.
- Small reaction inserts, such as a cut-out face, a meme-style sticker or a short clip, are placed in a
  corner next to the topic for a beat and then removed. They provide most of the humor.
- Sound design is minimal. Narration dominates and there is little to no music bed. Short effects are
  rare and sit low in the mix.
- Structure: a cold open (a hook or a joke about the topic, no title card), a fast explanation in
  numbered sections, a brief aside, then a deadpan closing line. A sponsor or course mention lives in
  the description rather than in a long outro.

## Typical scene length

| element | typical on screen |
|---|---|
| a single visual (screenshot, sticker, chart state) | 1.5–4 s |
| a step-by-step diagram | 8–20 s, with a new element every 1–3 s |
| a full-frame screen recording | 5–15 s |
| a numbered section title card | about 1 s |

## How this maps to `dev-explainer-kr`

| observed technique | preset feature |
|---|---|
| flat solid canvas, one element centered | `look: flat` (no gradient, grain or vignette), centered cards |
| new element every 1.5–3 s, hard cuts | 0.15 s quick slide transitions, short holds (0.25 s), +14% speech rate |
| step-by-step diagrams | `diagram` scene type: nodes and arrows revealed per narration cue |
| marker band and red box on key text | highlighter sweep on code tokens (`focus: {mark: ...}`), marker underline on `*accent*` |
| rhetorical question, then deadpan answer | `punchline` scene type: one big line, short silence, a small sound |
| small reaction inserts | `pops:` with text or emoji only (no images, no faces) |
| fast casual narration | a lively ko-KR voice (`ko-KR-HyunsuMultilingualNeural`) at +14%, plus a narration guide |

The owner also asked for big bold keyword pop-ups with a scale bounce and for pop/whoosh/ding sound
effects. That is **louder than the studied channel**, which keeps text small and sound sparse. Both
are deliberate choices of this preset, not traits copied from the channel.

## Deliberately not imitated

- Channel name, logo, mascot or character art, intro and outro, and course plugs.
- Exact catchphrases and recurring jokes. The narration guide gives tone rules and our own example lines instead.
- The voice. We use a stock Microsoft neural voice, and nothing resembles the creator's voice.
- Third-party meme images, anime stills and cut-out photos of people. These are copyrighted and
  out of scope for a kit, so reactions are text and emoji only.
- The black canvas as a brand signature. The preset defaults to a light cream canvas and
  `theme: {preset: dark}` switches it. Users can choose either.
- Thumbnail composition.
