# 고급 기능

기본 빌드에 익숙해지면 꺼내 쓰는 기능들입니다. 각 항목은 짧은 예제로 시작합니다.

## 품질 리포트 (qa)

```sh
dvk qa                    # 마지막 빌드를 다시 측정
dvk qa video.mp4          # 아무 영상이나
dvk build --strict        # 경고가 하나라도 있으면 빌드 실패
```

`dvk build`는 끝날 때 완성된 파일을 측정해서 `qa.md`와 `qa.json`을 씁니다. 100점 만점의 점수와 문제 목록이 나오고, 문제마다 시각과 장면 이름이 붙습니다. 오류는 15점, 경고는 5점을 깎습니다.

| 항목 | 기본 기준 |
|---|---|
| 음량 | -14 LUFS ±1.5, 트루 피크 -1 dBTP 이하 |
| 자막 읽기 속도 | 한국어는 초당 12자에서 경고, 16자에서 오류 (라틴 문자는 20 / 25) |
| 자막 대비 | 4.5:1 이상, 3:1 미만이면 오류 |
| 검은 화면 | 없어야 함 |
| 멈춘 화면 | 브라우저·데스크톱·터미널·영상 장면에서 5초 넘게 멈추면 경고 |
| 무음 | 5초 이상의 공백, 내레이션이 있어야 할 자리의 1.5초 무음 |
| 음성·영상 길이 | 0.1초 이내 |

```yaml
qa: { strict: true, minScore: 80, cps: { ko: { warn: 13, max: 17 } } }   # qa: false로 끔
```

## 대기 구간 압축 (idle)

```yaml
idle: { mode: speed, speed: 6 }     # 최상위, 스타일, 장면 어디에나
```

브라우저와 데스크톱 녹화에서 아무 일도 없는 구간을 빨리 감고 ⏩ 표시를 붙입니다. `idle: cut`은 그 구간을 잘라 냅니다. 페이지 로딩이나 `waitFor`처럼 스피너가 돌아서 화면이 움직이는 대기도 잡아냅니다. 내레이션이 나오는 구간, 일부러 넣은 `pause:`, 마지막 정지 시간은 건드리지 않습니다.

옵션은 `{mode: speed | cut, speed: 6, min: 1.2, badge: true | false | "글자"}`이고, 장면에 `idle: false`를 주면 그 장면은 녹화한 그대로 둡니다.

## 번역과 더빙

```sh
dvk translate --to en,ja --dry-run      # 무엇이 번역될지만 보기
dvk translate --to en,ja --build        # 번역하고 바로 빌드
```

내레이션, 자막, 카드 글자를 언어별 맵으로 바꿔 YAML에 직접 써 넣습니다. 주석은 그대로 남습니다. 번역은 Gemini 무료 등급을 쓰며(`GEMINI_API_KEY`), `{placeholder}`, <code v-pre>{{base}}</code>, `` `code` ``, URL, 용어집 단어는 보호됩니다. 번역 결과는 초안이니 빌드 전에 읽어 보세요.

```yaml
languages: [ko, en, ja]
translate:
  glossary: [Tasklet, { CLI: { ja: コマンドライン } }]   # 그대로 둘 이름, 언어별 대응어
  auto: true                                            # 빌드할 때 메모리에서 번역 (파일은 그대로)
```

언어마다 맞는 edge-tts 음성이 자동으로 붙고, 더빙한 영상은 원본 길이에 맞춰집니다. 키가 없으면 `{ko: …, en: …}`을 손으로 적으면 됩니다.

## 참고 영상에서 스타일 배우기

```sh
dvk style learn reference.mp4 --name ours     # URL도 가능 (yt-dlp 필요)
dvk build --styles styles/ours.yaml --style ours
```

참고 영상을 **측정만** 합니다: 컷 빈도, 주요 색, 배경 종류, 자막 위치와 크기, 말 빠르기, 배경 음악 유무. 결과는 가장 가까운 기본 스타일을 이어받는 `styles/ours.yaml`과 수치를 적은 `ours.notes.md`입니다. 참고 영상의 화면, 로고, 글자, 소리는 저장하지도 재사용하지도 않습니다.

## 스튜디오

```sh
dvk studio --open         # 기본 포트 4173
```

마지막 손질을 위한 로컬 웹 앱입니다. 장면 타임라인과 썸네일, 마지막 빌드와 장면별 클립 재생, 내레이션·스타일·길이 편집과 실시간 계획 미리보기, "이 장면만 다시 렌더링" 버튼, 누르면 해당 시각으로 이동하는 품질 문제 목록이 있습니다. 편집 내용은 YAML에 바로 저장되고 주석은 유지됩니다. 서버는 127.0.0.1에서만 열립니다.

## MCP 서버

```sh
claude mcp add dvk -- dvk mcp
```

`init_from`, `plan`, `review`, `check`, `build`, `qa`, `list_styles`, `translate`를 MCP 도구로 내놓습니다. 설정은 [에이전트 스킬로 쓰기](/guide/agent-skill#mcp-서버-연결)를 보세요.

## 내 목소리로 녹음

```yaml
voice: recorded
recording: ./voice/take.m4a          # 스토리보드 전체를 한 번에 읽은 녹음
scenes:
  - id: intro
    narration: [태스클릿을 소개합니다., 방해하지 않는 할 일 목록이에요.]
  - id: app
    recording: [app-1.wav, app-2.wav]   # 문장마다 파일 하나도 가능
```

녹음을 whisper로 받아쓴 뒤 내레이션 문장에 글자 단위로 맞춥니다. 제품 이름을 잘못 알아듣거나 중간에 딴말을 해도 흐트러지지 않습니다. 문장별로 자르고 잡음을 줄이고 음량을 맞춘 다음, 합성 음성과 똑같이 타이밍과 단어 자막에 씁니다. 읽지 않은 문장은 TTS로 대체되고 빌드 로그에 표시됩니다. whisper.cpp나 faster-whisper가 필요합니다.

## 화면 녹화 정리 (clean)

```sh
dvk clean talk.mp4 --dry-run                 # 자를 곳만 보기
dvk clean talk.mp4 --zoom --lang ko          # 정리한 영상 만들기
dvk clean talk.mp4 --cuts talk-clean/talk.cuts.json   # 고친 컷 목록 적용
```

스토리보드 없이, 직접 말하면서 찍은 화면 녹화를 다듬습니다. "음", "어" 같은 군말, 다시 말한 문장(마지막 것만 남김), 긴 침묵, 화면이 멈춘 구간을 찾아 자릅니다. 조용하지만 화면이 바쁜 구간은 4배속으로 돌립니다. 결과는 고칠 수 있는 `cuts.json`, 편집기용 `.otio`, `.srt`, 자막이 들어간 `.clean.mp4`입니다.

## 음악 박자에 맞추기 (beat sync)

```yaml
music:
  file: ./track.mp3                  # 직접 준비한 음악 (기본 제공 음악 없음)
  beatSync: { window: 0.25, pops: true }
```

음악의 박자를 찾아서 모든 장면 전환을 ±250ms 안의 가장 가까운 박자로 옮깁니다. 내레이션은 자르거나 옮기지 않습니다. `pops: true`면 키워드 팝업도 강박에 맞춥니다.

```sh
dvk beats track.mp3                       # 감지한 템포와 박자
dvk clicktrack click.wav --bpm 120        # 시험용 클릭 트랙 만들기
```

## 게시 (publish)

```sh
dvk publish --youtube --dry-run     # 제목, 설명, 태그, 챕터만 확인. 아무것도 올리지 않음
dvk publish --youtube               # 올리기 전에 물어봄
dvk publish --x
```

제목, 설명, 태그, 챕터는 스토리보드와 마지막 빌드에서 가져오고 `publish:`로 덮어쓸 수 있습니다. 요약은 항상 보여 주며, `--yes`나 직접 입력한 `yes` 없이는 올리지 않습니다.

- **YouTube**: Google Cloud 콘솔에서 "TV 및 제한된 입력 기기" 유형의 OAuth 클라이언트를 무료로 만들어 `DVK_YOUTUBE_CLIENT_ID`와 `DVK_YOUTUBE_CLIENT_SECRET`으로 줍니다. 공개 범위는 기본이 **비공개**이고 `--privacy unlisted|public`으로 바꿉니다.
- **X**: API 자격 증명(`X_API_KEY` 등)이 있을 때만 동작하고, 없으면 건너뜁니다.

## 그 밖에

- **PR 데모**: `dvk pr --base main`이 현재 브랜치의 변경 내용을 읽어 15~30초 영상, GIF, 붙여 넣을 마크다운을 만듭니다. `--comment owner/repo#123`을 줄 때만 PR에 올립니다.
- **렌더 캐시**: 바뀌지 않은 장면은 `.dvk-cache/scenes/`에서 재사용합니다. `dvk cache`로 확인하고 `dvk cache clean`으로 비웁니다.
- **편집용 타임라인**: 빌드마다 `timeline/`에 OpenTimelineIO와 FCPXML 파일이 생깁니다. DaVinci Resolve나 Final Cut Pro에서 열어 마무리할 수 있습니다.
- **GitHub Actions**: [`render.yml`](https://github.com/sysilion/demo-video-kit/blob/main/.github/workflows/render.yml)을 복사하면 저장소에서 영상을 렌더링하고 결과를 아티팩트로 받습니다. 유료 서비스나 시크릿이 필요 없습니다.
