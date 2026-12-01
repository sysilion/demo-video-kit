# 빠른 시작

설치하고 첫 영상을 만드는 데 5분쯤 걸립니다. macOS 기준으로 설명하며, Linux에서도 같은 순서로 됩니다.

## 1. 준비물

| 도구 | 필요 여부 | 용도 |
|---|---|---|
| Node.js 20 이상 | 필수 | dvk 실행 |
| ffmpeg | 필수 | 인코딩, 합성, 음량 조정 |
| uv | 권장 | 무료 음성 합성 `edge-tts`를 `uvx`로 자동 실행 |
| tesseract, tesseract-lang | 선택 | 완성된 영상 프레임을 OCR로 검사 (한국어는 tesseract-lang 필요) |
| vhs | 선택 | 터미널 장면을 실제 터미널로 렌더링 |

```sh
brew install ffmpeg tesseract tesseract-lang uv vhs
```

ffmpeg 말고는 없어도 빌드가 됩니다. 없는 도구는 해당 기능만 건너뜁니다.

## 2. 설치

```sh
git clone https://github.com/sysilion/demo-video-kit && cd demo-video-kit
npm install && npx playwright install chromium
npm link          # dvk 명령을 PATH에 등록
```

## 3. 환경 확인: `dvk doctor`

```sh
dvk doctor
```

```text
✓ ffmpeg     /opt/homebrew/bin/ffmpeg
✓ ffprobe    /opt/homebrew/bin/ffprobe
✓ tesseract  /opt/homebrew/bin/tesseract
- edge-tts   pipx install edge-tts  (or brew install uv: uvx edge-tts is used automatically)
✓ uvx        /opt/homebrew/bin/uvx
✓ say        /usr/bin/say
✓ chromium   …/ms-playwright/chromium-…
```

`✓`는 찾은 도구, `-`는 없는 도구입니다. `edge-tts`가 `-`여도 `uvx`가 `✓`면 괜찮습니다. `ffmpeg`와 `chromium`만 `✓`면 다음으로 넘어가세요.

## 4. 스토리보드 만들기: `dvk init`

```sh
dvk init my-demo --lang ko
cd my-demo
```

`storyboard.yaml`과 연습용 페이지 `site/index.html`이 생깁니다. 장면은 셋입니다: 제목 카드, 브라우저 녹화, 마무리 카드.

이미 소개할 제품이 있다면 저장소나 URL에서 초안을 뽑을 수 있습니다.

```sh
dvk init my-demo --from ../my-app --lang ko     # README, 라우트, CLI를 읽어 초안 작성
dvk init my-demo --from https://my.app --lang ko
```

## 5. 빌드: `dvk build`

```sh
dvk build
```

빌드는 여섯 단계로 진행됩니다: 사전 점검(브라우저 동작을 빠르게 한 번 실행), 내레이션 합성, 장면 녹화, 합성, 출력 렌더링, 검사와 품질 리포트. 연습용 스토리보드는 1~2분이면 끝납니다.

빌드 전에 빠르게 확인하는 명령도 있습니다.

```sh
dvk check --dry-run     # 셀렉터 누락, 이동 실패, 콘솔 오류를 몇 초 만에 확인
dvk review              # 장면별 핵심 프레임을 한 장으로 모은 검토용 이미지
dvk preview intro       # 장면 하나를 절반 해상도로 빠르게 렌더링
```

## 6. 결과

결과물은 `out/<이름>/<언어>/`에 모입니다.

| 파일 | 내용 |
|---|---|
| `<이름>.mp4` | 자막이 들어간 1920×1080 영상 (챕터 포함) |
| `<이름>.srt`, `.vtt`, `.words.vtt` | 자막 파일, 단어 단위 타이밍 |
| `<이름>.thumbnail.png` | 1280×720 썸네일 |
| `<이름>.preview.gif` | 핵심 장면 미리보기 GIF |
| `<이름>.chapters.txt` | 유튜브 챕터 목록 |
| `report.json` | 장면별 시작 시각과 길이, 검사 결과 |
| `qa.md`, `qa.json` | 품질 점수와 문제 목록 |
| `timeline/` | DaVinci Resolve, Final Cut Pro에서 여는 편집용 타임라인 |

세로(9:16)와 정사각(1:1) 영상은 스토리보드의 `outputs.formats`에 추가하면 함께 나옵니다.

```yaml
outputs:
  formats: [16x9, 9x16, 1x1]
```

## 다음 단계

- 장면을 고치고 다시 `dvk build`하세요. 바뀐 장면만 다시 녹화합니다.
- [스토리보드 작성](/guide/storyboard): 장면 종류와 복사해서 쓸 수 있는 예제
- [스타일과 길이](/guide/styles): `--style`, `--duration`, `--variants`
- [에이전트 스킬로 쓰기](/guide/agent-skill): Claude Code에게 맡기기
