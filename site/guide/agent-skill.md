# 에이전트 스킬로 쓰기

dvk에는 Claude Code용 스킬과 MCP 서버가 들어 있습니다. 스킬은 에이전트에게 **작업 순서**를 알려 주고(제품 파악 → 스토리보드 → 사전 점검 → 검토 → 빌드 → 품질 확인), MCP 서버는 dvk 명령을 **도구**로 내놓습니다. 하나만 써도 되고 같이 써도 됩니다.

## 스킬 설치

먼저 [빠른 시작](/guide/quickstart)대로 dvk를 설치한 다음, 저장소의 `skill/` 폴더를 Claude Code 스킬 폴더에 넣습니다.

```sh
# demo-video-kit 저장소 폴더에서
mkdir -p ~/.claude/skills
ln -s "$PWD/skill" ~/.claude/skills/demo-video      # 저장소를 갱신하면 스킬도 따라옴
# 또는 복사: cp -R skill ~/.claude/skills/demo-video
```

한 프로젝트에서만 쓰려면 그 프로젝트의 `.claude/skills/demo-video`에 넣으세요. Claude Code를 다시 시작하면 `demo-video` 스킬이 목록에 보입니다.

스킬 안에는 이런 파일이 있습니다.

| 파일 | 내용 |
|---|---|
| `SKILL.md` | 작업 순서, 스타일 선택표, 고치는 요령 |
| `references/storyboard-cheatsheet.md` | 스토리보드 문법 요약 |
| `references/voices-styles-length.md` | 음성, 스타일, 길이 선택 기준 |
| `references/narration-casual-ko.md` | 한국어 구어체 내레이션 쓰는 법 |
| `references/motion-rules.md` | 직접 HTML을 넣을 때의 모션 규칙 |

## 이렇게 시켜 보세요

스킬은 "데모 영상", "소개 영상", "홍보 영상", "튜토리얼 영상", "쇼츠" 같은 말에 반응합니다.

```text
이 저장소 데모 영상 만들어. 30초, 한국어로.
```

```text
https://my.app 소개 영상 만들어 줘. keynote 스타일로 60초, 영어 버전도 같이.
```

```text
방금 만든 영상을 쇼츠로도 뽑아 줘. meme-shorts 스타일, 15초.
```

```text
이 PR 데모 영상 만들어. 올리지는 말고 스니펫만 보여 줘.
```

```text
qa.md에 나온 경고 고쳐서 다시 빌드해.
```

에이전트는 보통 이렇게 진행합니다.

1. README나 페이지를 읽고 영상이 보여 줄 3~5가지를 정합니다.
2. `dvk init --from`으로 초안을 만들고 내레이션을 고쳐 씁니다.
3. `dvk check --dry-run`으로 셀렉터를 확인합니다.
4. `dvk review`로 검토용 이미지를 만들어 직접 보고 고칩니다.
5. `dvk build`를 실행하고 검사 결과와 `qa.md`를 읽습니다.
6. MP4 경로, 장면별 길이, 품질 점수를 보고합니다.

게시는 요청했을 때만 합니다. 에이전트는 먼저 `dvk publish --youtube --dry-run`으로 요약을 보여 주고, 사용자가 확인해야 실제로 올립니다.

## MCP 서버 연결

```sh
claude mcp add dvk -- dvk mcp                                          # dvk가 PATH에 있을 때 (npm link)
claude mcp add dvk -- npx -y github:sysilion/demo-video-kit mcp        # 설치 없이
```

설치 없이 쓰는 경우에는 `npx playwright install chromium`을 한 번 실행해 두세요.

다른 MCP 클라이언트에서는 설정 파일에 이렇게 적습니다.

```json
{
  "mcpServers": {
    "dvk": { "command": "dvk", "args": ["mcp"] }
  }
}
```

제공하는 도구는 여덟 개입니다.

| 도구 | 하는 일 |
|---|---|
| `init_from` | 저장소나 URL에서 스토리보드 초안 작성 |
| `plan` | 목표 길이에 맞춘 계획 (렌더링 없음) |
| `review` | 검토용 이미지 생성 |
| `check` | 사전 점검 또는 마지막 빌드 검사 |
| `build` | 영상 빌드 |
| `qa` | 품질 리포트 |
| `list_styles` | 스타일 목록 |
| `translate` | 번역 |

도구마다 한 줄 요약, 절대 경로, 구조화된 상세 결과를 돌려줍니다. 로그는 stderr로 나가고, 오래 걸리는 빌드는 진행 알림을 보냅니다. 업로드는 일부러 도구로 만들지 않았습니다.
