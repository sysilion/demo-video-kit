# Cleanup survey and plan (0.3.0 → 0.3.1)

The code grew over four feature rounds. This is a survey of what that left behind and the plan for
tidying it. Nothing here changes a CLI flag, a file format or what a build produces.

## Module map

| area | modules | lines (before) |
|---|---|---|
| CLI | `bin/dvk.mjs` | 405 |
| pipeline | `src/build.mjs` (servers, terminal capture, narration, length fitting, the build, check, pre-flight) | 761 |
| recording | `record.mjs`, `desktop.mjs`, `vhs.mjs`, `setup.mjs`, `stage/` | 483 + 337 + 102 + 109 |
| assembly | `compose.mjs`, `captions.mjs`, `timing.mjs`, `idle.mjs`, `beats.mjs`, `sfx.mjs`, `export.mjs` | 369 + 213 + 105 + 216 + 193 + 56 + 247 |
| storyboard | `storyboard.mjs`, `styles.mjs`, `motion.mjs`, `safezones.mjs`, `planner.mjs`, `shorten.mjs` | 366 + 247 + … |
| narration | `tts/index.mjs`, `voice.mjs`, `asr.mjs`, `translate.mjs` | 212 + 152 + 98 + 269 |
| verification | `check.mjs`, `qa.mjs`, `review.mjs`, `cache.mjs` | 91 + 321 + 202 + 194 |
| generators | `draft.mjs`, `pr.mjs`, `stylelearn.mjs`, `clean.mjs` | 574 + 344 + 336 + 337 |
| front ends | `studio.mjs` + `studio/app.html`, `mcp.mjs`, `publish.mjs` | 203 + 175 + 227 |

## Findings, ranked

1. **`src/build.mjs` does seven jobs in 761 lines.** The static server and `setup:` runner glue, terminal
   capture, narration, length fitting, the 450-line `build()` itself, the post-build check and the
   pre-flight all live in one file. The seams are clean (the helpers do not share state with `build()`),
   so they can move out without touching behavior: `serve.mjs`, `fit.mjs`, `verify.mjs`. `build.mjs`
   keeps re-exporting the old names.
2. **Four copies of the Gemini request.** `shorten.mjs`, `translate.mjs`, `draft.mjs` and `pr.mjs` each
   build the same `generateContent` call (URL, headers, JSON response mode) and pick the answer out of
   `candidates[0]`. The key lookup (`readGeminiKey`) sits in `shorten.mjs` and is imported by the other
   three. One `gemini.mjs` should own the key, the default model, the request and the answer parsing;
   retries, timeouts and error wording stay with each caller.
3. **Small helpers defined again and again.** Rounding to three decimals exists seven times (`r3` in
   beats, captions, clean, idle, voice; `round` in planner, record, timing). "First line of an error
   message" (`e.message.split("\n")[0]`) is written out 17 times. `path.join(baseDir, ".dvk-cache", kind)`
   is written out 16 times in 8 files. "Read a JSON file or fall back" is an inline try/catch in ten places.
   "The main mp4 of a report" is spelled three ways.
4. **The same estimate in two places.** `review.estimateTimeline` and `studio.quickEstimate` both compute
   a scene's estimated duration and the timeline from it; only the source of the line durations differs.
5. **Duplicated command plumbing between the CLI and the MCP server.** Both resolve `--llm`, add short
   variants, and prepare a review (filter, plan, apply, output folder) with copies of the same lines.
   `bin/dvk.mjs` also imports from four modules twice and keeps a 28-name value-flag list inline.
6. **Dead code and unused imports.** `idle.writeConcat` (never called), unused imports in `build.mjs`
   (`spawn`, `sleep`), `pr.mjs` (`slug`) and `test/pr.test.mjs` (`YAML`), a dynamic `import("./util.mjs")`
   inside `review.mjs` for a module it already imports statically, dynamic imports of `asr.mjs` and
   `shorten.mjs` in `dvk doctor` with nothing lazy about them.
7. **Inconsistent error handling at the top level.** `StoryboardError`, `TranslateError` and
   `PublishError` are each special-cased by `instanceof` in the CLI's catch; the prefix belongs to the
   error class.
8. **Riskiest code with no direct tests.** `serveStatic`, `startServers`' URL resolution,
   `captureTerminal` (masking, `allowFail`, `maxLines`), `applyPlan`, `printPlan`/`printTable`, the Gemini
   key lookup and the LLM shortening path have no unit tests; they are only exercised through whole
   builds. They get characterization tests before anything moves.
9. **Docs drift.** The README's module-level claims and the skill's commands need a pass against
   `dvk help`; `docs/` has no map of the source tree.
10. **Dependencies and config.** All three dependencies are used (`highlight.js`, `playwright`, `yaml`).
    `.gitignore` and the workflow are in use as written. Nothing to remove.

## Plan

Small commits, the full suite after each one.

1. Characterization tests for the untested pipeline helpers (finding 8).
2. Shared helpers in `util.mjs` (`round3`, `firstLine`, `readJson`, `cachePath`, `firstMp4`), then replace the copies (finding 3).
3. `gemini.mjs` (finding 2).
4. Split `build.mjs` into `serve.mjs`, `fit.mjs`, `verify.mjs`; break the largest inline blocks of
   `build()` into named functions (finding 1).
5. One scene-estimate helper for review and studio (finding 4).
6. CLI and MCP plumbing, error prefixes (findings 5 and 7).
7. Dead code and unused imports (finding 6).
8. Docs, version 0.3.1 (finding 9).

## Left alone on purpose

- **Exports used only by tests** (parsers such as `parseEbur128`, `sceneDuration`, `staggerDelay`,
  `parseFreezeSpans`): they are the unit-test surface, and external scripts may import them.
- **`record.mjs`, `compose.mjs`, `draft.mjs`, `stage/stage.html`**: long, but each is one job, and
  their behavior is only verifiable by rendering. Not worth the risk in a no-behavior-change pass.
- **The two `esc()` helpers** (`captions.mjs`, `review.mjs`) escape different character sets on purpose
  (VTT text vs. HTML attributes).
- **`qa.mjs` `r2` and `stylelearn.mjs` `r2`**: two decimals, and the QA one maps non-finite values to
  `null`; they are not the same function as the three-decimal rounding.
- **Line length.** The code base is written in long lines throughout; reflowing it would bury the real
  changes in the diff.

## What was done

| finding | result |
|---|---|
| 1 | `build.mjs` 761 → 558 lines. Moved out: `output.mjs` (output folder, report table), `servers.mjs` (static server, `setup:` glue), `terminal.mjs` (terminal capture), `narrate.mjs` (recorded voice + TTS, cues), `fit.mjs` (length fitting), `verify.mjs` (check, pre-flight). Inside `build()`, beat loading, the four per-scene recorders, the up-to-date shortcut and the timeline audio list are named functions. `build.mjs` re-exports every name it used to define. |
| 2 | `gemini.mjs` owns the key lookup, the default model, the request and the answer parsing; the four callers keep their own retries, timeouts and error wording. `shorten.mjs` still exports `readGeminiKey`. |
| 3 | `util.mjs` gained `round3`, `firstLine`, `readJson`, `cachePath` and `firstMp4`; the copies are gone. |
| 4 | `planner.estimateScene` and `planner.estimateStarts` serve both the review sheet and the studio preview. |
| 5 | `fit.withShortVariants` and `fit.fitForReview` replace the copies in the CLI, `build()` and the MCP server. The CLI has one value-flag list and one `--llm` resolver; its imports are static and sorted. |
| 6 | Removed `idle.writeConcat`, the unused `lineText` in `studio.mjs`, the unused `log` export of `util.mjs`, and six unused imports. |
| 7 | `StoryboardError`, `TranslateError` and `PublishError` carry a `label`; the CLI prints `label: message` for any labelled error. The output is unchanged. |
| 8 | New tests: `test/pipeline.test.mjs` (static server, URL resolution, terminal capture, plan application, the printed tables, the Gemini key lookup, LLM shortening), `test/cli.test.mjs` (parsing, exit codes, error prefixes, `init`, `plan`, `cache`, `clicktrack`, `beats`), and one for `refineWithGemini`. 177 → 191 tests. |
| 9 | README: a source layout table, the test list, the CI trigger. The skill and `docs/storyboard.md` were checked command by command and flag by flag against `dvk help` and needed no change. |

## Bugs found

- **`serveStatic` could serve files from a sibling folder.** It compared paths by string prefix, so with
  `serve: ./site`, a request for `/..%2fsite-private/key.txt` was answered from `site-private/`. Fixed in
  its own commit; requests outside the folder get 403.
- **`serveStatic` crashed the process on a malformed URL.** A bad percent escape (`/%zz`) threw inside the
  request handler. Fixed in the same commit; the answer is 400.

## Also changed

- The render workflow also runs when `src/`, `bin/`, `test/` or `package.json` change. Before, a push
  that only touched the source ran neither the tests nor a render.

## How it was checked

- `npm test` after every commit.
- A lint pass (`no-undef`, `no-unused-vars`) after every move. It is not part of the repo; it caught two
  references the tests did not reach (the aubio path in `beats.mjs`, the TTS fallback note in `narrate.mjs`).
- The report example (beat sync, idle compression, check, QA) and the main example fitted to 30 s were
  built from the tree before the cleanup and from the tree after it, with the mock voice. Same scenes, same
  files, same check and QA results; the scene timings differ by the same few tenths of a second as two
  builds of the same tree do (recording runs in real time).
