# Contributing

Bug reports, storyboards that break, new styles and scene types are all welcome. For anything larger than a fix, open an issue first so the shape can be agreed before you write it.

By taking part you agree to the [code of conduct](CODE_OF_CONDUCT.md). Security problems go through [SECURITY.md](SECURITY.md), not the issue tracker.

## Setup

You need Node 22 or newer and ffmpeg. Everything else is optional and only used by the feature that names it.

```sh
git clone https://github.com/sysilion/demo-video-kit && cd demo-video-kit
npm install
node bin/dvk.mjs doctor --fix     # checks the tools and downloads Chromium for Playwright
brew install ffmpeg tesseract tesseract-lang uv vhs   # macOS; tesseract, uv and vhs are optional
npm link                          # optional: puts this checkout's `dvk` on your PATH
```

Installing runs no scripts. The browser comes from `dvk doctor --fix` or `npx playwright install chromium`.

Build the bundled example to see the whole pipeline work:

```sh
npm run example                   # writes examples/self-contained/out/
```

## Layout

| path | what is there |
|---|---|
| `bin/dvk.mjs` | the CLI: argument parsing and one `case` per command |
| `src/` | the pipeline: storyboard parsing, timing and planning, TTS, recording, composition, QA, and the optional tools (translate, clean, style learn, studio, MCP, publish); the README's "Source layout" table goes module by module |
| `src/stage/` | the page that renders card, code, terminal, image, diagram and punchline scenes, and the overlay injected into browser scenes |
| `templates/` | what `dvk init` copies |
| `examples/` | storyboards the render workflow builds on every push |
| `skills/demo-video/` | the agent skill (`skill/` is a symlink to it) |
| `docs/storyboard.md` | the storyboard reference |
| `site/` | the onboarding site (VitePress), deployed by the `pages` workflow; not part of the npm package |
| `test/` | `node:test` files, one per area |

## Tests

```sh
npm test                               # everything
node --test test/planner.test.mjs      # one file
```

The tests need no network and no API key. Voices, Gemini, the desktop recorder and the upload APIs are replaced by stand-ins; some tests drive headless Chromium against local pages, so Chromium has to be installed. CI runs them on every pull request with Node 22, so avoid APIs newer than that.

A change in behaviour needs a test. For something you can only judge by eye (motion, a new look), build a storyboard that shows it and say in the pull request what you looked at; `dvk review` gives a contact sheet without a full render.

## Commits and pull requests

- One change per commit. The subject is an English sentence in the imperative that says what the change does for someone using dvk, for example `Add dvk clean: tidy up a narrated screen recording` or `Bound the narration mix pad so ffmpeg always terminates`. A leading area is fine when it helps (`Render workflow: ...`, `QA: ...`). No type prefixes such as `feat:`.
- Use the body for the why, when the subject does not carry it.
- Add a line to `CHANGELOG.md` under **Unreleased**, in the section that fits (Added, Changed, Fixed, Removed).
- When the change shows in the storyboard or the CLI, update `README.md`, `docs/storyboard.md` and the skill in `skills/demo-video/`.
- Rebase on `main` instead of merging it in.

Two rules hold for every change: dvk depends only on free tools (a paid API may be an option, never a requirement), and nothing is uploaded or posted without a confirmation.

## Adding a style preset

A style is data. To try one without touching the code, write it in a YAML file and pass it with `--styles`:

```yaml
# styles/ours.yaml
ours:
  extends: clean
  description: Our launch look
  theme: { preset: dark, accent: "#ff5a36" }
  transition: { type: fade, duration: 0.4 }
```

```sh
dvk build --styles styles/ours.yaml --style ours
```

To add a built-in preset:

1. Add an entry to `PRESETS` in `src/styles.mjs`. Start from the preset closest to what you want and change only what differs: `theme`, `card`, `transition`, `captions`, `cursor`, `zoom`, `music`, `voice`, `motion`, `timing`, and for the newer looks `look`, `chrome`, `sfx`, `frame` and `pops`. The comment at the top of the file explains each layer and the order in which presets, custom files, storyboard fields and scene overrides win.
2. If the preset needs a new `look` (a stage skin), add its CSS to `src/stage/stage.html` and `src/stage/overlay.js` and its canvas colour to `LOOK_BG` in `src/styles.mjs`. Reuse an existing look when you can.
3. Name it after what it is for, not after a channel or brand, and give it a one-line `description`: `dvk styles` prints it.
4. Add it to `test/presets.test.mjs`, to the style table in `README.md`, and to the "which style when" table in `skills/demo-video/SKILL.md` and `skills/demo-video/references/voices-styles-length.md`.
5. Build `examples/self-contained/storyboard.yaml` with `--style <name>` in 16:9 and 9:16 and check captions, safe zones and contrast in the QA report.

## Adding a scene type

A scene type touches each stage of the pipeline once:

1. **Parse** — `src/storyboard.mjs`: add the name to `SCENE_TYPES`, validate its fields in the `switch` on the type (throw a `StoryboardError` that says which scene and what is missing) and set its defaults.
2. **Time** — `src/planner.mjs`: estimate how long the scene's own motion takes, so that it can be fitted to its narration and to a target length.
3. **Render** — `src/stage/stage.html` for a scene drawn in HTML (a branch on `scene.type`, following the [motion rules](skills/demo-video/references/motion-rules.md)); `src/record.mjs` if it needs its own recording path, as `browser` and `desktop` have.
4. **Check** — `src/qa.mjs`: add it to `STATIC_TYPES` if it holds still, so a long hold is reported as a note and not as a frozen recording.
5. **Test** — parsing and errors in `test/storyboard.test.mjs`, timing in `test/planner.test.mjs`, and a render test if it has its own recording path.
6. **Document** — `docs/storyboard.md`, `skills/demo-video/references/storyboard-cheatsheet.md`, and a scene in one of the examples so the render workflow builds it.

Give the scene a fallback when it depends on something a CI runner lacks (the `desktop` scene's `fallback: card` is the model).

## Releases

Maintainers: move the Unreleased entries under a new version heading in `CHANGELOG.md`, bump `version` in `package.json` (`npm version --no-git-tag-version <x.y.z>` also updates the lock file), commit, tag `v<x.y.z>` and publish a GitHub Release from the tag. The `publish` workflow then sends the package to npm.
