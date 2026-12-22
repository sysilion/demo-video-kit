# 스토리보드 작성

스토리보드는 YAML 파일 하나입니다. 맨 위에 영상 전체 설정을 적고 `scenes:` 아래에 장면을 순서대로 적습니다. 경로는 스토리보드 파일 기준이고, `${VAR}`는 환경 변수로 치환됩니다. 명령(`run:`, `start:`, 터미널 `cmd`) 안에서는 셸이 직접 확장하므로 큰따옴표로 감싸세요.

이 페이지는 자주 쓰는 것만 다룹니다. 모든 필드는 [스토리보드 레퍼런스](https://github.com/sysilion/demo-video-kit/blob/main/docs/storyboard.md)(영문)에 있습니다.

## 기본 뼈대

```yaml
title: Tasklet
name: tasklet                  # 출력 파일 이름
lang: ko
languages: [ko, en]            # 어떤 값이든 {ko: ..., en: ...}로 쓸 수 있음
style: clean
voice:
  backend: edge                # edge | say | piper | command | mock
  ko: { voice: ko-KR-SunHiNeural }
  fallback: say                # edge-tts가 안 될 때
serve: ./site                  # 정적 폴더를 띄우고 {{base}}로 참조
pronounce: { CLI: 씨엘아이 }    # 읽는 방법만 바꿈. 자막은 원문 그대로
outputs:
  formats: [16x9, 9x16]
check:
  forbid: [password]           # 화면이나 자막에 나오면 빌드 실패
  expect: [Tasklet]            # 반드시 보여야 하는 글자

scenes:
  - id: intro
    type: card
    title: Tasklet
    narration: 태스클릿을 소개합니다.
```

실제 서비스를 녹화할 때는 `serve` 대신 `baseUrl: https://my.app`을 씁니다.

## 모든 장면에 공통인 필드

| 필드 | 설명 |
|---|---|
| `id` | 장면 이름. `dvk preview <id>`, `--only a,b`에서 씁니다 |
| `type` | `card`, `browser`, `desktop`, `terminal`, `code`, `image`, `video`, `diagram`, `punchline` |
| `narration` | 문자열(문장 단위로 자막이 나뉨), 목록(항목마다 자막 하나), 또는 `{short, medium, long}` 변형 |
| `chapter` | 챕터 제목. `false`면 챕터를 만들지 않음 |
| `priority`, `required` | 길이를 맞출 때 무엇을 먼저 줄일지 ([길이 맞추기](/guide/styles#길이-맞추기)) |
| `pops` | 키워드 팝업과 이모지 스티커 |
| `expect` | 이 장면에서 보여야 하는 글자 |

내레이션은 짧은 구어체 문장으로, 한 문장에 주장 하나만 담는 편이 좋습니다.

::: warning YAML 목록 안의 쉼표
`narration: [검색어를 입력하면, 결과가 나옵니다.]`는 항목이 **두 개**입니다. 쉼표가 들어간 문장은 따옴표로 감싸세요: `["검색어를 입력하면, 결과가 나옵니다."]`
:::

## card: 제목과 글머리표

```yaml
- id: hook
  type: card
  kicker: 3분 걸리던 일
  title: "**3초**면 끝납니다"          # **굵게**, *강조색*, `코드`
  subtitle: Acme가 *자동으로* 처리해요.
  bullets: [오프라인 우선, 기기 간 동기화, 작은 CLI]
  reveal: narration                    # 글머리표를 내레이션에 맞춰 표시 (timed: 일정 간격)
  narration: 3분 걸리던 일, Acme로는 3초면 끝납니다.
```

## browser: 실제 브라우저 녹화

```yaml
- id: app
  type: browser
  url: "{{base}}/index.html"
  zoomPage: 1.45                       # 1080p에서 글자가 작으면 페이지를 키움
  narration:
    - 할 일을 입력하고 추가를 누르세요.
    - 목록 맨 위에 바로 추가됩니다.
    - 체크하면 진행률이 바로 바뀌어요.
  actions:
    - click: "#q"
    - type: 데모 영상 공개하기
    - click: "#add"
    - cue: 1                           # 두 번째 문장(0부터 셈)이 시작될 때까지 대기
    - highlight: "#list li:first-child"
      label: 새 항목
      key: true                        # 검토용 이미지의 핵심 프레임
    - cue: 2
    - clear
    - click: "#list li:nth-child(2) .box"
    - zoom: "#stats"
      scale: 1.7
    - pause: 1.2
    - zoom: out
```

자주 쓰는 동작입니다.

| 동작 | 설명 |
|---|---|
| `goto: url` | 페이지 이동 |
| `click: 셀렉터`, `hover: 셀렉터` | 커서가 곡선으로 움직여 누름 |
| `type: 글자` (+ `into`, `clear`, `enter`) | 사람처럼 리듬을 두고 입력 |
| `press: Enter` | 키 입력 |
| `waitFor: 셀렉터` | 요소가 나타날 때까지 대기 |
| `scroll: bottom` / `600` / `{to: 셀렉터}` | 부드러운 스크롤 |
| `highlight: 셀렉터` (+ `label`) | 요소를 따라다니는 테두리 |
| `spotlight: 셀렉터` | 나머지를 어둡게 |
| `zoom: 셀렉터` (+ `scale`), `zoom: out` | 확대와 복귀 |
| `cue: n` | n번째 내레이션 문장이 시작될 때까지 대기 |
| `pause: 1.5` | 초 단위 대기 |

셀렉터는 CSS, `text=로그인`, `{role: button, name: "저장"}` 형태를 모두 받습니다. 어떤 동작에든 `optional: true`를 붙이면 대상이 없을 때 건너뜁니다.

앱 서버가 필요하면 `setup:`으로 띄우고 데이터를 초기화하세요. 빌드할 때마다 같은 화면에서 시작합니다.

```yaml
setup:
  - run: rm -f data/demo.db && ./seed.sh
  - start: npm run dev -- --port 5173
    wait: http://127.0.0.1:5173/health
teardown: [rm -rf tmp]
```

## terminal: 터미널

```yaml
- id: cli
  type: terminal
  title: zsh — tasklet
  prompt: "~/tasklet $"
  vhs: true                            # vhs가 있으면 실제 터미널, 없으면 HTML 터미널
  steps:
    - tasklet --version                # 실제로 실행하고 출력을 보여 줌
    - cmd: tasklet stats               # 화면에 보이는 명령
      exec: node stats.mjs             # 실제로 실행하는 명령
    - cmd: tasklet sync
      output: "✓ 12 files synced"      # 실행하지 않고 적어 둔 출력을 재생
  narration: 주간 통계를 보는 CLI도 있습니다.
```

## code: 코드와 형광펜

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
    - { lines: "2", cue: 0, mark: '"local"' }   # 2번 줄만 밝게, "local"에 형광펜
    - { lines: "3", cue: 1, mark: peers }
  narration:
    - 설정은 작은 파일 하나예요. 저장소는 기기 안에 둡니다.
    - 피어를 추가하면 기기끼리 동기화돼요.
```

`code:` 대신 `file: ./config.ts`로 파일을 읽을 수도 있습니다.

## diagram: 상자와 화살표

```yaml
- id: arch
  type: diagram
  title: 동기화 방식
  nodes:
    - { id: browser, icon: "💾", label: 브라우저, sub: 로컬 저장소, cue: 0 }
    - { id: sync, icon: "🔀", label: 동기화 엔진, sub: 변경 사항 합치기, cue: 1 }
    - { id: devices, icon: "📱", label: 내 기기들, sub: 휴대폰 · 노트북, cue: 2 }
  edges:
    - { from: browser, to: sync, cue: 1 }
    - { from: sync, to: devices, cue: 2 }
  narration: [먼저 기기에 저장하고., 엔진이 변경 사항을 합쳐서., 다른 기기에 보냅니다.]
```

`cue`를 생략하면 내레이션 문장에 맞춰 차례로 나타납니다. `whiteboard` 스타일에서는 선이 손으로 그리듯 그려집니다.

## punchline: 한 줄 강조

```yaml
- id: joke
  type: punchline
  emoji: "🫠"
  text: 근데 만든 사람도 할 일 미룸
  pause: 0.9                           # 문장 뒤의 정적
  narration: 참고로 만든 사람도 할 일은 미룸.
```

## image, video: 이미지와 영상 클립

```yaml
- id: shot
  type: image
  src: ./assets/dashboard.png
  fit: contain                         # contain | cover
  narration: 대시보드는 이렇게 생겼습니다.

- id: clip
  type: video
  src: ./assets/demo.mp4
  start: 3
  duration: 6                          # clip으로 쓰면 클립 길이 그대로
  narration: 직접 찍어 둔 영상도 끼워 넣을 수 있어요.
```

## desktop: macOS 앱 창

```yaml
- id: notes
  type: desktop
  app: TextEdit
  bounds: { x: 120, y: 90, width: 1280, height: 800 }
  setup: ['tell application "TextEdit" to make new document']
  teardown: ['tell application "TextEdit" to close front document saving no']
  fallback: card                       # 녹화할 수 없을 때: skip | card | 클립이나 이미지 경로
  narration: [메모를 앱에 바로 입력하고., 단축키로 굵게 만듭니다.]
  actions:
    - keystroke: "Ship the demo video"
    - cue: 1
    - key: cmd+a
    - key: cmd+b
    - menu: [Format, Font, Bigger]
```

화면 기록과 손쉬운 사용 권한이 필요합니다. [문제 해결](/guide/troubleshooting#macos-권한)을 참고하세요. Linux와 CI에서는 `fallback`으로 대체됩니다.

## pops: 키워드 팝업

`video`와 vhs 터미널을 뺀 모든 장면에 붙일 수 있습니다. 글자와 이모지만 됩니다.

```yaml
pops:
  - { text: 로딩 0초, cue: 1, pos: tr }               # 두 번째 문장에, 오른쪽 위
  - { emoji: "😎", text: "2 / 4", cue: 2, pos: br, delay: 1.2 }
```

`pos`는 `center`, `top`, `bottom`, `left`, `right`, `tl`, `tr`, `bl`, `br` 또는 `[x%, y%]`입니다.

## 여러 언어

글자가 들어가는 값은 언어별 맵으로 쓸 수 있습니다.

```yaml
languages: [ko, en]
scenes:
  - id: intro
    type: card
    title: Tasklet
    subtitle: { ko: 방해하지 않는 할 일 목록, en: A to-do list that stays out of your way }
    narration: { ko: 태스클릿을 소개합니다., en: Meet Tasklet. }
```

`dvk build --lang all`이 언어마다 영상을 만듭니다. 번역을 자동으로 채우는 방법은 [고급 기능](/guide/advanced#번역과-더빙)에 있습니다.

## 예제 스토리보드

- [`examples/self-contained/storyboard.yaml`](https://github.com/sysilion/demo-video-kit/blob/main/examples/self-contained/storyboard.yaml): 카드, 브라우저, 다이어그램, 코드, 터미널을 모두 쓰는 한·영 예제
- [`examples/self-contained/storyboard-casual.yaml`](https://github.com/sysilion/demo-video-kit/blob/main/examples/self-contained/storyboard-casual.yaml): `dev-explainer-kr` 스타일의 팝업, 형광펜, 펀치라인
- [`site/media-src/intro.yaml`](https://github.com/sysilion/demo-video-kit/blob/main/site/media-src/intro.yaml): 이 사이트 첫 화면의 소개 영상
