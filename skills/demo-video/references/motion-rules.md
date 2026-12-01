# Motion rules

dvk applies these to cards, code, terminal and image scenes, and to the overlay: cursor, highlights, zoom and lower-thirds. The values live in `src/motion.mjs`, and `test/motion.test.mjs` enforces them. Follow the same rules in any custom `html:` you put in a card.

1. **Never use linear easing.** Every move uses a preset:
   - `expo` = `cubic-bezier(.16,1,.3,1)`, easeOutExpo, the default: arrives fast, settles long
   - `spring` = `cubic-bezier(.34,1.56,.64,1)`, overshoots then settles; use for promo and shorts, and for kinetic titles
   - `quint` = `cubic-bezier(.22,1,.36,1)`, softer, for dev
   - camera moves (zoom, pan) use easeInOutCubic; ambient drift uses easeInOutSine

   Do not use `linear`, or the bare `ease`, `ease-in` or `ease-out` keywords.
2. **Entrances combine three things:** fade (opacity 0→1), rise (`translateY(28px)`→0) and scale (`.965`→1), about 0.9s long. A fade alone looks cheap. A slide alone looks mechanical.
3. **Stagger elements by 3 to 6 frames** (`--stagger`, 4 frames by default = 133ms at 30fps): the kicker, then the title, then the subtitle, then the logo or window. Kinetic titles stagger word by word. Bullets reveal on their narration cue.
4. **Never use a flat background.** Stack four layers:
   - a drifting two-tone gradient: 24s, alternating, easeInOutSine
   - a soft-light colour grade from the accent colours
   - film grain: animated SVG noise at 2–8% opacity
   - a vignette

   Tune them per style with `motion.background: {drift, grade, grain, vignette}`. Use `grain: 0` for UI-heavy screenshots that must stay crisp.

   **Exception:** the `flat` look (`dev-explainer-kr`) is deliberately a plain, still canvas. There the motion lives in the foreground: elements pop in with the spring, keywords bounce, and cuts come every 2–4 s. Don't use it for slow, ambient pieces.
5. **Stills never sit dead.** Cards push in slowly (`stillZoom`, 1.02–1.07 over the scene), and images get a Ken Burns zoom.
6. **Highlights pop with the spring.** Overlays enter with expo, and camera zooms use in-out so they don't jolt.
7. **One allowed linear move:** a news ticker scrolls at constant speed (`news-brief`). Everything else eases.
8. **Timing comes from narration.** Pace actions with `cue:`. Leave 0.3–1.0s of hold after the last line, and keep transitions between 0.25s (promo/shorts) and 0.6s (tutorial).

Per style, in `motion:`:

| style | ease | stagger | grain | vignette | still zoom |
|---|---|---|---|---|---|
| clean | expo | 4f | .035 | .20 | 1.03 |
| dev | quint | 3f | .06 | .40 | 1.03 |
| promo | spring | 5f | .08 | .45 | 1.07 |
| tutorial | expo | 6f | .02 | .15 | 1.02 |
| shorts | spring | 3f | .06 | .35 | 1.06 |
| dev-explainer-kr | spring | 3f | 0 (flat) | 0 | 1.00 |
| whiteboard | quint | 5f | .025 | .06 | 1.02 |
| keynote | quint | 6f | 0 | .12 | 1.015 |
| news-brief | expo | 3f | .02 | .20 | 1.02 |
| retro-terminal | quint | 4f | .08 | .60 | 1.00 |
| meme-shorts | spring | 3f | .05 | .35 | 1.06 |

Override per storyboard or per scene, for example: `motion: { ease: spring, stagger: 5, background: { grain: 0 } }`.
