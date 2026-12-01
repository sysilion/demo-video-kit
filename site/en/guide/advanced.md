# Advanced features

What to reach for once the basic build is familiar. Each section starts with a short example.

## Quality report (qa)

```sh
dvk qa                    # measure the last build again
dvk qa video.mp4          # or any video
dvk build --strict        # fail the build on any warning
```

`dvk build` ends by measuring the finished file and writing `qa.md` and `qa.json`: a score out of 100 and a list of issues, each with a timestamp and the scene it falls in. An error costs 15 points, a warning 5.

| Measure | Default limit |
|---|---|
| Loudness | -14 LUFS ±1.5, true peak at most -1 dBTP |
| Caption reading speed | warn / error above 20 / 25 characters per second (Latin scripts), 12 / 16 (Korean) |
| Caption contrast | at least 4.5:1, error below 3:1 |
| Black frames | none |
| Frozen picture | a warning after 5 s in a browser, desktop, terminal or video scene |
| Silence | gaps of 5 s or more; 1.5 s of silence where narration should play |
| A/V length | within 0.1 s |

```yaml
qa: { strict: true, minScore: 80, cps: { default: { warn: 21, max: 26 } } }   # qa: false turns it off
```

## Idle compression

```yaml
idle: { mode: speed, speed: 6 }     # top level, in a style, or per scene
```

Stretches of a browser or desktop recording where nothing happens are played fast with a ⏩ badge; `idle: cut` removes them. It also catches waits whose spinner keeps the pixels moving (page loads, `waitFor`). Narrated spans, deliberate `pause:`s and the closing hold stay at real time.

Options: `{mode: speed | cut, speed: 6, min: 1.2, badge: true | false | "text"}`. `idle: false` on a scene keeps it as recorded.

## Translation and dubbing

```sh
dvk translate --to ko,ja --dry-run      # show what would be translated
dvk translate --to ko,ja --build        # translate, then build
```

Narration, captions and card text become language maps, written into the YAML in place with comments kept. Translation uses Gemini's free tier (`GEMINI_API_KEY`); `{placeholders}`, <code v-pre>{{base}}</code>, `` `code` ``, URLs and glossary terms are protected. Treat the result as a draft and read it before building.

```yaml
languages: [en, ko, ja]
translate:
  glossary: [Tasklet, { CLI: { ja: コマンドライン } }]   # names to keep, per-language terms
  auto: true                                            # translate in memory at build time
```

Each language gets a matching edge-tts voice, and a dubbed cut is fitted to the length of the original. Without a key, write `{en: …, ko: …}` by hand.

## Learning a style from a reference video

```sh
dvk style learn reference.mp4 --name ours     # or a URL (needs yt-dlp)
dvk build --styles styles/ours.yaml --style ours
```

Analysis only. The reference is measured: cut rate, dominant palette, background type, caption position and size, speech rate, whether a music bed plays. The result is `styles/ours.yaml`, a preset extending the nearest built-in style, plus `ours.notes.md` with the numbers. No frame, logo, text or audio of the reference is stored or reused.

## Studio

```sh
dvk studio --open         # port 4173 by default
```

A local web app for the last mile: a scene timeline with thumbnails, a player for the last build and each scene's clip, inline editing of narration, style and duration with a live plan preview, a "re-render this scene" button, and the QA issues, which jump to their timestamp. Edits are written into the YAML and comments survive. It listens on 127.0.0.1 only.

## MCP server

```sh
claude mcp add dvk -- dvk mcp
```

Exposes `init_from`, `plan`, `review`, `check`, `build`, `qa`, `list_styles` and `translate` as MCP tools. See [using it as an agent skill](/en/guide/agent-skill#mcp-server).

## Your own voice

```yaml
voice: recorded
recording: ./voice/take.m4a          # one take for the whole storyboard
scenes:
  - id: intro
    narration: [Meet Tasklet., A to-do list that stays out of your way.]
  - id: app
    recording: [app-1.wav, app-2.wav]   # or a file per line
```

The take is transcribed with whisper and aligned to the narration text character by character, so a misheard product name or an aside does not throw it off. It is cut into lines, lightly denoised and levelled, and those lines drive timing and word captions exactly as synthesized ones do. A line that was not read falls back to TTS, and the build says which. Needs whisper.cpp or faster-whisper.

## Cleaning up a screen recording

```sh
dvk clean talk.mp4 --dry-run                 # only show the proposed cuts
dvk clean talk.mp4 --zoom                    # write the cleaned video
dvk clean talk.mp4 --cuts talk-clean/talk.cuts.json   # apply an edited cut list
```

For a recording you narrated yourself, with no storyboard. It proposes cuts for filler words, retakes (the last take stays), long pauses and idle stretches; a silent stretch where the screen is busy is played 4× instead. It writes an editable `cuts.json`, an `.otio` timeline, an `.srt`, and a `.clean.mp4` with burned captions.

## Beat-synced music

```yaml
music:
  file: ./track.mp3                  # your own file: no music is bundled
  beatSync: { window: 0.25, pops: true }
```

The beats of the track are detected and every scene cut moves to the nearest one within ±250 ms. Narration is never cut and never moves. With `pops: true`, keyword pops near a downbeat land on it.

```sh
dvk beats track.mp3                       # the tempo and beats it found
dvk clicktrack click.wav --bpm 120        # a click track to try it with
```

## Publishing

```sh
dvk publish --youtube --dry-run     # title, description, tags, chapters; uploads nothing
dvk publish --youtube               # asks before uploading
dvk publish --x
```

The metadata comes from the storyboard and the last build; `publish:` overrides it. The summary is always shown and nothing is uploaded without `--yes` or a typed `yes`.

- **YouTube**: create a free OAuth client of type "TVs and Limited Input devices" in the Google Cloud console and give it as `DVK_YOUTUBE_CLIENT_ID` and `DVK_YOUTUBE_CLIENT_SECRET`. Privacy defaults to **private**; `--privacy unlisted|public` changes it.
- **X**: only when API credentials (`X_API_KEY` and the rest) are configured; otherwise it is skipped.

## Also

- **PR demos**: `dvk pr --base main` reads the branch's diff and builds a 15–30s video, a GIF and a markdown snippet. It posts to the PR only with `--comment owner/repo#123`.
- **Render cache**: unchanged scenes are reused from `.dvk-cache/scenes/`. `dvk cache` shows it, `dvk cache clean` empties it.
- **Editable timeline**: every build writes OpenTimelineIO and FCPXML files to `timeline/`, for DaVinci Resolve and Final Cut Pro.
- **GitHub Actions**: copy [`render.yml`](https://github.com/sysilion/demo-video-kit/blob/main/.github/workflows/render.yml) to render in your own repository and get the videos as artifacts. No paid service, no secret.
