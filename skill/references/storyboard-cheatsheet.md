# Storyboard cheatsheet

Full reference: `docs/storyboard.md` in the demo-video-kit repo.

```yaml
title: Acme
name: acme
lang: ko
languages: [ko, en]          # any value can be {ko: ..., en: ...}
style: clean
length: 60s                  # optional; or --duration
voice:
  backend: edge
  ko: { voice: ko-KR-SunHiNeural }
  en: { voice: en-US-AndrewNeural }
serve: ./site                # or baseUrl: https://acme.dev
setup:                       # identical screens every build; torn down afterwards
  - run: rm -f data/demo.db && ./seed.sh
  - start: npm run dev -- --port 5173
    wait: http://127.0.0.1:5173/health
  - http: { url: "http://127.0.0.1:5173/api/reset", json: { demo: true } }
teardown: [rm -rf tmp]
cookies: [{ name: consent, value: "yes", url: "http://127.0.0.1:5173" }]
pronounce: { API: 에이피아이 }
mask: ["sk-[A-Za-z0-9]+"]
outputs: { formats: [16x9, 9x16] }
check: { forbid: [password, "/token=\\w+/"], expect: [Acme] }

scenes:
  - id: hook
    type: card
    kicker: 3분 걸리던 일
    title: "**3초**면 끝납니다"
    subtitle: Acme가 *자동으로* 처리해요.
    narration:
      short: Acme로 3초면 끝납니다.
      medium: 3분 걸리던 일, Acme로는 3초면 끝납니다.

  - id: demo
    type: browser
    priority: 9
    required: true
    url: "{{base}}/"
    zoomPage: 1.3
    lowerThird: { title: Acme, subtitle: 실제 화면 }
    narration: [검색어를 입력하면, 결과가 바로 나옵니다., 필요한 항목만 골라 저장하세요.]
    actions:
      - click: "#search"
      - type: 회의록
      - press: Enter
      - waitFor: ".results li"
      - cue: 1
      - highlight: ".results li:first-child"
        label: 첫 결과
        key: true                            # key frame on the review sheet
      - cue: 2
      - clear
      - click: "text=저장"
      - zoom: ".toast"
        scale: 1.6
      - pause: 1
      - zoom: out

  - id: cli
    type: terminal
    priority: 4
    vhs: true                                # real terminal via vhs (falls back to HTML)
    steps:
      - acme --version                       # real command, real output
      - { cmd: acme sync, output: "✓ 12 files synced" }   # scripted
    narration: 터미널에서도 똑같이 쓸 수 있어요.

  - id: code
    type: code
    file: ./acme.config.ts
    focus: [{ lines: "2-3", cue: 0, mark: sync }]   # mark: highlighter sweep on a token
    pops: [{ text: 설정 끝, cue: 0, pos: br }]        # keyword pop-up (text/emoji only)
    narration: 설정은 파일 하나면 충분합니다.

  - id: how
    type: diagram                            # boxes + arrows revealed step by step
    title: 어떻게 동작하나요?
    nodes:
      - { id: app, label: 앱, icon: "📱", cue: 0 }
      - { id: api, label: API, sub: 서버, cue: 1 }
    edges: ["app -> api: 요청"]
    narration: [앱이 요청을 보내면, API가 처리합니다.]

  - id: joke
    type: punchline                          # big text + short pause, for jokes
    emoji: "🫠"
    text: 근데 문서는 아무도 안 읽음
    pause: 0.9
    narration: 참고로 문서는 아무도 안 읽어요.

  - id: outro
    type: card
    align: center
    title: Acme
    subtitle: acme.dev
    narration: 지금 acme.dev에서 시작하세요.
```

Action verbs: `goto click hover type press select wait pause waitFor scroll highlight spotlight zoom unzoom lowerThird clear cue eval`.
Targets: a CSS selector, `text=Label`, `{text: ..., exact: true}`, `{role: tab, name: "/regex/"}`, or for click `{x, y}` or `{js: "expr returning {x, y}"}`.
Action options: `cue: n`, `at: sec`, `optional: true`, `key: true`, `timeout: sec`.
Short-form output: `outputs: { formats: [16x9, { aspect: 9x16, platforms: [tiktok, reels, shorts], fit: blur }] }`.
Other scene types: `image` (`src`, `fit`, `kenburns`) and `video` (`src`, `start`, `duration: clip`).
Pops: `pops: [{text | emoji, cue | at, delay, pos: center/top/bottom/left/right/tl/tr/bl/br, hold, punch}]` on any scene except video.
News styles: `ticker: [item, ...]` at the top level; `headline:` per scene. Meme top bar: `top:` per scene.
Word captions: `captions: { words: highlight }` (karaoke: current word lit) or `{ words: { mode: pop, max: 2 } }` (1–3 words at a time, for shorts); `--word-captions highlight|pop|off`. On by default in `meme-shorts` and `dev-explainer-kr`.
Render cache: on by default; `cache: { fingerprint: [../app/src, { run: "git -C ../app rev-parse HEAD" }] }` lets browser scenes of a non-static app be reused; `cache: false` per scene or top level; `dvk build --no-cache`; `dvk cache clean`.
Editable timeline: `timeline/<name>.otio` and `.fcpxml` are written with every build (scene clips, narration, music, captions, chapter markers); `outputs: { timeline: false }` to skip.
Draft from a repo or URL: `dvk init demo --from ../app [--url http://localhost:3000]` or `--from https://site` with `--lang ko|en --style X --duration 30 [--llm gemini]`; it dry-runs the draft and repairs or flags selectors (`# !` lines at the top).
PR demo: `dvk pr --base main [--duration 20] [--lang ko] [--llm gemini] [--url http://localhost:3000]` → `.dvk-pr/<sha>/` with the mp4, GIF and `pr-demo.md`; posts only with `--comment owner/repo#n`.
Desktop app (macOS): `type: desktop`, `app: TextEdit`, `actions: [{keystroke: text}, {key: cmd+b}, {menu: [File, New]}, {click: {x, y}}, {cue: 1}, {pause: 1}]`, `bounds`, `setup`/`teardown` (AppleScript), `fallback: skip | card | ./clip.mp4`; skipped on CI and non-macOS.
Quality report: every build ends with `qa.md` / `qa.json` (score, issues with timestamps and scene ids: loudness vs -14 LUFS / -1 dBTP, caption reading speed, contrast, black/frozen frames, silence, A/V mismatch); `dvk qa`, `dvk build --strict`, `qa: { strict: true, minScore: 80 }`, `qa: false`.
Idle compression: `idle: { mode: speed, speed: 6 }` (top level, style or scene; `idle: cut`, `idle: false`) fast-forwards waits and still stretches that outlast the narration, with a ⏩ badge.
Beat sync: `music: { file: ./track.mp3, beatSync: { window: 0.25, pops: true } }` moves cuts onto beats (±250 ms) without touching narration; `dvk beats track.mp3`; `dvk clicktrack click.wav --bpm 120` for a test track.
Translate and dub: `dvk translate --to en,ja [--glossary terms.yaml] [--build]` writes `{ko: …, en: …}` maps in place (Gemini, cached; `{placeholders}`, code and glossary terms kept); or `translate: { auto: true, glossary: [Product] }` with `languages: [ko, en, ja]`.
Own voice: `voice: recorded` + `recording: ./take.m4a` (one take, whisper-aligned to the narration), or per scene `recording: [l1.wav, l2.wav]`; missing lines fall back to TTS.
Clean a recording: `dvk clean talk.mp4 --dry-run`, then `dvk clean talk.mp4 [--zoom]`; edit `talk-clean/talk.cuts.json` and re-run with `--cuts`.
Learn a style: `dvk style learn ref.mp4 --name ours` → `styles/ours.yaml` (+ notes); use with `styles: styles/ours.yaml` and `style: ours`.
Studio: `dvk studio storyboard.yaml` (timeline, player, inline editing with live plan, re-render, QA issues). MCP: `claude mcp add dvk -- dvk mcp`.
Publish: `dvk publish --youtube --dry-run` first; a real upload needs `--yes` or a typed confirmation and is private by default. `publish: { title, description, tags, link, privacy }`.
