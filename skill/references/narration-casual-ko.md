# Writing casual Korean narration (dev-explainer-kr, meme-shorts)

Use this tone for a fast, funny Korean dev explainer: a friend who codes explaining something over a
coffee. It goes with `style: dev-explainer-kr` (and `meme-shorts`). The style supplies the speed and
the voice. Write lines that sound right at that speed.

## Register

- Use spoken, casual Korean. Pick one register for the whole video:
  - **반말 구어체**: "바로 맨 위에 꽂혀.", "이게 끝임." This is punchier and suits shorts.
  - **가벼운 해요체**: "바로 맨 위에 꽂혀요.", "이게 끝이에요." This is safer for a wider audience.
- Never use 합니다/습니다 announcer endings. They undo the tone immediately.
- Noun-ending lines ("체크하면 진행률 쭉.", "설정 끝.") are fine for beats that land a point.

## Shape of a line

- One idea per line, 8–20 syllables. At +14% speed, one line takes 1.5–3 s, which is one visual beat.
- Start a step with a spoken connector, such as "자,", "근데", "그래서", "아무튼". Use each one at most
  once per scene.
- **Ask, then answer.** A rhetorical question is followed by a short, flat answer on the next line:
  "로딩? 그런 거 없음." The pop-up appears on the answer, not on the question.
- Explain with everyday comparisons ("설정 파일 = 체크리스트 한 장"), not with jargon stacked on jargon.
- Numbers go up front: "4개 중 2개 끝." rather than "완료된 항목은 총 네 개 중 두 개입니다."

## Jokes and punchlines

- Deliver the joke **deadpan**, in the same flat voice. Let the visual and the pause do the timing:
  put the joke in a `punchline` scene (`text`, optional `emoji`, `pause: 0.9`).
- Self-deprecation about developers works ("만든 사람도 할 일 미룸"). Avoid punching down, people's
  appearance, politics, or memes about real people.
- Use at most one punchline per 20–30 s. A video made only of jokes stops explaining anything.
- End on a short callback to the opening line instead of a summary list.

## On-screen text

- `pops:` show **2–6 characters of keyword** each: the word the line hinges on ("로딩 0초", "설정 끝").
  Don't repeat the whole caption.
- Use emoji as reactions (😎 🫠 🤯 👀). Use one per pop, and none on every line.
- Put the key token in code into `focus: [{lines, mark: token}]` so the highlighter lands on it while
  the line names it.
- Captions already show every line, so card titles stay short and question-shaped ("할 일 앱을 **또** 만들었다고?").

## Make it your own

These are tone rules, not a script to copy. Don't borrow any channel's recurring catchphrases, intro
lines or sign-offs. Write your own, about your product. If a line would only be funny to someone who
knows a particular creator, cut it.

## Example (Tasklet, 30 s)

```yaml
narration:
  ko:
    - 할 일 앱이 또 나왔다고? 근데 이건 좀 달라.      # question → twist
    - 자, 할 일 하나 쓰고 추가 누르면,
    - 로딩? 그런 거 없음. 바로 맨 위에 꽂혀.           # pop: "로딩 0초"
    - 설정은 이게 끝. storage는 local.                 # mark: '"local"'
    - 참고로 만든 사람도 할 일은 미룸.                 # punchline scene
    - 태스클릿. 할 일 미루기 전에 일단 깔아 봐.         # callback ending
```

Pronunciation: English tokens in Korean lines often need `pronounce:` (`storage: 스토리지`,
`CLI: C L I`). Listen to `dvk preview <scene>` once.
