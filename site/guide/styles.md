# 스타일과 길이

## 스타일 고르기

스타일은 색과 글꼴, 카드 배치, 전환, 자막 모양, 커서 속도, 확대 강도, 기본 음성과 말 빠르기를 한 묶음으로 정합니다. 스토리보드에 `style: clean`처럼 적거나 명령줄에서 `--style promo`로 줍니다. 둘 다 있으면 명령줄이 이깁니다.

```sh
dvk styles                              # 목록 보기
dvk build --style whiteboard
dvk preview app --style promo           # 장면 하나로 싸게 비교
```

<StyleGallery />

| 스타일 | 이럴 때 | 모양과 속도 | 한국어 음성 |
|---|---|---|---|
| `clean` | SaaS·랜딩 페이지 소개, 사내 데모 | 밝은 화면, 가운데 정렬 카드, 차분한 페이드 | SunHi, ×1.00 |
| `dev` | CLI·API·개발 도구 데모 | 어두운 화면, 고정폭 글꼴, 검은 화면을 거치는 전환 | InJoon, ×1.05 |
| `promo` | 출시 티저, 광고 | 강한 색, 튀어나오는 제목, 빠른 슬라이드 전환 | InJoon, ×1.10 |
| `tutorial` | 사용법, 온보딩 | 단계 번호, 화면에 머무는 자막, 느린 진행 | SunHi, ×0.94 |
| `shorts` | 제품 화면 그대로의 세로 숏폼 | 1080×1920으로 녹화, 큰 자막, 빠른 진행 | SunHi, ×1.12 |
| `dev-explainer-kr` | 빠르고 웃긴 한국어 개발 설명, "30초 만에 보는 X" | 평평한 크림색 바탕, 키워드 팝업, 코드 형광펜, 펀치라인, 효과음 | Hyunsu, ×1.14 |
| `whiteboard` | 개념·아키텍처 설명 | 손글씨 느낌, 다이어그램이 그려지듯 나타남 | SunHi, ×1.00 |
| `keynote` | 제품 공개, 발표 | 크고 가는 글자, 1초짜리 느린 페이드, 가운데 놓인 제품 화면 | InJoon, ×0.96 |
| `news-brief` | 변경 내역, 릴리스 노트, 주간 소식 | 헤드라인 바, 흐르는 자막 띠, 사실 위주의 짧은 문장 | InJoon, ×1.06 |
| `retro-terminal` | 재미있는 CLI 도구, 레트로 분위기 | 녹색 CRT, 주사선, 타자기 제목 | InJoon, ×1.00 |
| `meme-shorts` | 밈 느낌의 쇼츠·릴스·틱톡 | 1080×1920, 위쪽 바, 1~3단어씩 튀는 외곽선 자막, 이모지 | SunHi, ×1.14 |

고르는 요령은 이렇습니다. 먼저 **누가 보는지와 말투**로 고르고, 그다음에 내용으로 고릅니다. 다이어그램이 많으면 `whiteboard`나 `dev-explainer-kr`이 맞습니다. 실제 제품 화면은 `clean`, `keynote`, `dev`에서 잘 보입니다. 농담을 넣으려면 `punchline` 장면과 짧은 문장이 필요하므로 `dev-explainer-kr`이나 `meme-shorts`를 쓰세요.

### 스타일 고쳐 쓰기

스토리보드에 적은 값은 스타일보다 우선합니다. 장면마다 다른 스타일을 줄 수도 있습니다.

```yaml
style: clean
theme: { accent: "#e11d48" }       # 강조색만 바꿈
sfx: false                         # 효과음 끄기
scenes:
  - id: launch
    style: promo                   # 이 장면만 promo
```

자주 쓰는 조합은 파일로 빼 두고 `extends:`로 기본 스타일을 이어받습니다.

```yaml
# styles.yaml
brand:
  extends: promo
  theme: { accent: "#e11d48", font: "Pretendard, sans-serif" }
  voice: { rate: 1.05 }
```

```sh
dvk build --styles styles.yaml --style brand
```

참고 영상에서 스타일을 뽑아내는 방법은 [고급 기능](/guide/advanced#참고-영상에서-스타일-배우기)에 있습니다.

### 단어 강조 자막

`meme-shorts`와 `dev-explainer-kr`은 말하는 단어를 따라 자막이 밝아집니다. 다른 스타일에서는 직접 켭니다.

```yaml
captions: { words: highlight }     # 또는 pop: 1~3단어씩 표시 (세로 영상용)
```

```sh
dvk build --word-captions highlight    # highlight | pop | off
```

## 길이 맞추기

### 프리셋

| 목표 | 이름 | 보통의 구성 |
|---|---|---|
| 15초 | `teaser` | 제목, 핵심 데모, 마무리 |
| 30초 | `short` | 도입, 데모, 보조 장면 하나, 마무리 |
| 60초 | `standard` | 전체 둘러보기 |
| 90초 | `long` | 둘러보기에 구조나 코드 설명 추가 |

```yaml
length: 30s          # 30, 30s, 1m30s, teaser, short, standard, long
```

```sh
dvk build --duration 30
```

### `dvk plan`: 렌더링 없이 계획만

```sh
dvk plan --duration 30
```

```text
plan for 30s → 30.0s ✓ (±5%)  rate ×1.01  holds ×0.33  pauses ×0.75  transitions ×1.00
scene          prio  variant  narration  hold   duration
hook              8! short         2.0s   0.1s      2.1s
storyboard        7  medium        5.0s   0.1s      5.1s
app               9! medium        7.1s   0.1s      9.6s
pipeline          5  medium        6.4s   0.1s      6.5s
build             6  medium        4.5s   0.1s      4.6s
outro             8! short         2.9s   0.1s      3.0s
```

장면마다 어떤 문장 변형을 골랐는지, 말 빠르기와 정지 시간을 얼마나 조절했는지 보여 줍니다. `!`는 `required` 장면입니다.

### `--variants`: 여러 길이를 한 번에

```sh
dvk build --variants 15,30,60
```

결과는 `out/<이름>/<언어>-15s/`, `-30s/`, `-60s/`처럼 따로 저장됩니다.

### 길이를 줄이는 순서

1. 우선순위가 낮은 장면부터 `short` 문장 변형으로 바꿉니다.
2. 정지 시간, `pause`, 전환을 줄입니다.
3. 말을 최대 15%까지 빠르게 합니다.
4. 생략해도 되는 장면을 뺍니다. `required: true` 장면은 빼지 않습니다.

반대로 짧으면 `long` 변형, 조금 느린 말, 추가 정지 시간 순으로 늘립니다. 녹화 뒤 실제 길이가 넘치면 한 번 더 계획을 세우고, 결과는 목표의 ±5% 안에 들어옵니다. 맞추지 못하면 `report.json`에 이유가 남습니다.

### 잘 맞게 쓰는 법

```yaml
- id: app
  type: browser
  priority: 9                  # 높을수록 마지막까지 남음 (기본 5, 첫·끝 장면 8)
  required: true               # 절대 빼지 않음
  narration:
    short: [할 일을 입력하고., 맨 위에 추가됩니다.]
    medium:
      - 할 일을 입력하고 추가를 누르세요.
      - 목록 맨 위에 바로 추가됩니다.
  actions:
    - click: "#q"
    - cue: 1
```

동작에 `cue:`를 쓰는 장면은 변형마다 문장 수가 같아야 합니다. 변형을 직접 쓰기 번거로우면 자동으로 만들 수 있습니다.

```sh
dvk build --duration 30 --auto-variants simple   # 규칙으로 줄임
dvk build --duration 30 --auto-variants llm      # Gemini 무료 등급으로 줄임. 실패하면 simple
```
