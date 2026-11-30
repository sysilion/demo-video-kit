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
    focus: [{ lines: "2-3", cue: 0 }]
    narration: 설정은 파일 하나면 충분합니다.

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
