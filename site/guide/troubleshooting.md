# 문제 해결과 FAQ

막히면 먼저 `dvk doctor`를 실행해 보세요. 어떤 도구를 찾았고 어떤 녹화 방식이 쓰일지 알려 줍니다.

## macOS 권한

`desktop` 장면(앱 창 녹화)에만 해당합니다. 브라우저 장면은 권한이 필요 없습니다.

| 권한 | 어디서 | 왜 |
|---|---|---|
| 화면 기록 | 시스템 설정 → 개인정보 보호 및 보안 → 화면 및 시스템 오디오 녹음 | 창 녹화 |
| 손쉬운 사용 | 시스템 설정 → 개인정보 보호 및 보안 → 손쉬운 사용 | 키 입력, 클릭, 창 배치 |
| 자동화 | 앱을 처음 조작할 때 뜨는 확인 창 | AppleScript로 앱 제어 |

권한은 `dvk`를 실행하는 **터미널 앱**에 줍니다(Terminal, iTerm, VS Code 등). 준 뒤에는 터미널을 완전히 종료하고 다시 여세요.

그래도 녹화가 안 되면 다음을 확인하세요.

- 창이 보이는 데스크톱에 있어야 합니다. 다른 Space에 있거나 전체 화면 앱 뒤에 있으면 안 됩니다.
- 화면이 잠겨 있으면 안 됩니다.
- 녹화에 실패한 장면은 경고와 함께 빠지고 나머지는 그대로 빌드됩니다. `fallback: card`를 주면 카드로 대체됩니다.

## 한글이 네모(□)로 나와요

자막과 카드는 브라우저(Chromium)가 그리므로 시스템에 한글 글꼴이 있어야 합니다. macOS에는 기본으로 있습니다. Linux나 CI에서는 설치하세요.

```sh
sudo apt-get install -y fonts-noto-cjk fonts-noto-color-emoji
```

특정 글꼴을 쓰려면 시스템에 설치한 뒤 테마에 적습니다.

```yaml
theme: { font: "Pretendard, sans-serif" }
```

## 한국어 OCR이 글자를 못 읽어요

검사 단계는 완성된 영상의 프레임을 tesseract로 읽습니다. 한국어 데이터가 없으면 한글을 놓칩니다.

```sh
brew install tesseract-lang                 # macOS
sudo apt-get install -y tesseract-ocr-kor   # Ubuntu
```

설치되면 빌드 로그에 `tesseract eng+kor`가 보입니다. OCR이 없어도 페이지 글자, 내레이션, 자막, 터미널 출력은 검사합니다. OCR만 건너뛰려면 `dvk check --no-ocr`나 `check: { ocr: false }`를 쓰세요.

## edge-tts 음성이 안 나와요

- **`dvk doctor`에 edge-tts가 `-`로 나옴**: `uvx`가 `✓`면 문제없습니다. `uvx edge-tts`로 자동 실행됩니다. 둘 다 없으면 `brew install uv`나 `pipx install edge-tts`를 실행하세요.
- **인터넷이 안 됨**: edge-tts는 온라인 서비스입니다. 실패하면 영상 전체가 macOS `say`로 넘어갑니다(`voice: { fallback: say }`). 목소리가 달라졌다면 네트워크가 돌아온 뒤 다시 빌드하세요.
- **CI나 오프라인에서 음성 없이 돌리고 싶음**: `DVK_TTS=mock`이 길이만 맞는 무음 내레이션을 만듭니다. 타이밍과 자막은 그대로 확인할 수 있습니다.
- **음성 목록**: `dvk voices edge --lang ko`. 한국어는 `ko-KR-SunHiNeural`(밝은 여성), `ko-KR-InJoonNeural`(차분한 남성), `ko-KR-HyunsuMultilingualNeural`(활기찬 남성)이 있습니다.
- **발음이 이상함**: `pronounce: { API: 에이피아이 }`를 추가하세요. 자막은 원문 그대로 나옵니다.

합성한 음성은 `.dvk-cache/`에 저장되므로 같은 문장은 다시 받지 않습니다.

## 자주 묻는 질문

### 셀렉터를 못 찾는다고 나와요

`dvk check --dry-run`이 장면, 단계, 셀렉터를 알려 줍니다. `text=보이는 글자`나 `{role: button, name: "저장"}`으로 바꾸거나, 가끔만 나타나는 요소에는 `optional: true`를 붙이세요.

### 내레이션이 끝났는데 화면이 계속 움직여요 (또는 반대)

장면 길이는 내레이션과 동작 중 긴 쪽에 맞춰집니다. 침묵이 길면 문장을 더하거나 `pause:`를 줄이세요. 동작이 잘리면 `cue:`를 넣어 문장에 묶으세요.

### 화면 글자가 너무 작아요

장면에 `zoomPage: 1.4`를 주세요. 한 부분만 키우려면 `zoom: "#selector"` 뒤에 `zoom: out`을 씁니다.

### 빌드할 때마다 화면이 달라요

상태를 `setup:`으로 옮기세요. DB 초기화와 시드 호출을 넣으면 사전 점검, 검토, 빌드가 모두 같은 상태에서 시작합니다.

### 고쳤는데 예전 화면이 나와요

렌더 캐시가 앱이 바뀐 것을 모르는 경우입니다. `dvk build --no-cache`로 한 번 빌드하거나, 무엇이 앱을 식별하는지 알려 주세요.

```yaml
cache: { fingerprint: [../app/src, { run: "git -C ../app rev-parse HEAD" }] }
```

### 길이가 목표와 달라요

`dvk plan --duration 30`으로 계획을 먼저 보세요. 긴 장면에 `short` 변형을 쓰고, 핵심 장면에 높은 `priority`를 주면 맞추기 쉬워집니다. 맞추지 못한 이유는 `report.json`의 `length.notes`에 있습니다.

### 세로 영상에서 자막이 버튼에 가려져요

9:16과 1:1 출력은 틱톡, 릴스, 쇼츠의 UI 영역을 피해서 자막을 놓고, 글자가 그 영역에 들어가면 검사가 실패합니다. `dvk review`가 영역을 빨갛게 표시해 줍니다. `fit`이나 `focus`를 바꾸거나 `platforms:`를 줄여 보세요.

### 터미널 장면이 가짜처럼 보여요

`brew install vhs` 후 장면에 `vhs: true`를 주면 실제 터미널로 렌더링합니다. vhs가 없으면 HTML 터미널로 대체됩니다.

### 정말 다 무료인가요?

네. Playwright/Chromium, ffmpeg, edge-tts(키 불필요), macOS `say`, tesseract를 씁니다. 선택 기능인 번역과 초안 다듬기는 Gemini 무료 등급을, 녹음 정렬은 whisper를 씁니다. 음악은 들어 있지 않으니 직접 준비한 파일을 쓰세요.

### Windows에서도 되나요?

macOS와 Linux에서 테스트합니다. `desktop` 장면은 macOS 전용이고, 다른 환경에서는 `fallback`으로 대체됩니다.

### 문제를 찾았어요

[GitHub 이슈](https://github.com/sysilion/demo-video-kit/issues)에 `dvk doctor` 출력과 빌드 로그를 함께 올려 주세요.
