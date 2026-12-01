---
layout: home
title: demo-video-kit
titleTemplate: YAML로 만드는 데모 영상

hero:
  name: demo-video-kit
  text: 스토리보드 한 장으로 만드는 데모 영상
  tagline: 장면과 내레이션을 YAML로 적으면 dvk가 음성을 합성하고, 실제 브라우저를 녹화하고, 자막과 전환을 입혀 MP4로 내보냅니다. 쓰는 도구는 전부 무료입니다.
  actions:
    - theme: brand
      text: 5분 만에 첫 영상
      link: /guide/quickstart
    - theme: alt
      text: 스타일 둘러보기
      link: /guide/styles
    - theme: alt
      text: GitHub
      link: https://github.com/sysilion/demo-video-kit

features:
  - icon: 🎙️
    title: 내레이션이 먼저
    details: 문장마다 음성을 먼저 합성하고 길이를 잰 다음 그 길이에 맞춰 화면을 녹화합니다. 말과 화면이 어긋나지 않습니다.
  - icon: 🎬
    title: 진짜 화면 녹화
    details: 브라우저, macOS 앱 창, 터미널을 대본대로 조작하며 녹화합니다. 커서 이동, 타이핑, 확대, 강조 표시가 함께 들어갑니다.
  - icon: 🎨
    title: 스타일 11종
    details: 차분한 SaaS 소개부터 한국어 개발 설명 영상, 세로 쇼츠까지. 같은 스토리보드에 --style만 바꿔 다시 빌드합니다.
  - icon: ⏱️
    title: 길이 맞추기
    details: --duration 30처럼 목표 길이를 주면 문장 변형, 말 빠르기, 정지 시간을 조절해 ±5% 안으로 맞춥니다.
  - icon: ✅
    title: 검사와 품질 리포트
    details: API 키 같은 비밀값이 화면에 찍히면 빌드가 실패합니다. 음량, 자막 읽기 속도, 대비, 멈춘 화면도 점수로 알려 줍니다.
  - icon: 🤖
    title: 에이전트와 함께
    details: Claude Code 스킬과 MCP 서버가 들어 있습니다. "데모 영상 만들어"라고 하면 에이전트가 스토리보드부터 빌드까지 진행합니다.
---

## 스타일 갤러리

같은 스토리보드를 스타일만 바꿔 빌드한 결과입니다. 어떤 스타일을 언제 쓰는지는 [스타일과 길이](/guide/styles)에 정리했습니다.

<StyleGallery />

## 이렇게 씁니다

```sh
dvk init my-demo --lang ko && cd my-demo   # 스토리보드와 연습용 페이지 생성
dvk build                                  # 내레이션 → 녹화 → 합성 → 검사
dvk build --style promo --duration 30      # 스타일과 길이만 바꿔 다시
```

스토리보드는 이런 모양입니다.

```yaml
title: Tasklet
style: clean
serve: ./site                  # 이 폴더를 띄우고 {{base}}로 참조
scenes:
  - id: intro
    type: card
    title: Tasklet
    narration: 태스클릿을 소개합니다.
  - id: app
    type: browser
    url: "{{base}}/index.html"
    narration: [할 일을 입력하고 추가를 누르세요., 목록 맨 위에 바로 추가됩니다.]
    actions:
      - click: "#q"
      - type: 데모 영상 공개하기
      - click: "#add"
      - cue: 1                 # 두 번째 문장이 시작될 때까지 대기
      - highlight: "#list li:first-child"
```

[빠른 시작](/guide/quickstart)에서 설치부터 첫 영상까지 따라 해 보세요.
