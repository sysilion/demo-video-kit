# Using it as an agent skill

dvk ships with a Claude Code skill and an MCP server. The skill teaches an agent the **workflow** (understand the product → storyboard → dry run → review → build → read the quality report); the MCP server exposes dvk's commands as **tools**. Use either, or both.

## Install the skill

Install dvk first ([quick start](/en/guide/quickstart)), then put the repo's `skill/` folder where Claude Code looks for skills.

```sh
# in the demo-video-kit folder
mkdir -p ~/.claude/skills
ln -s "$PWD/skill" ~/.claude/skills/demo-video      # follows the repo when you update it
# or copy it: cp -R skill ~/.claude/skills/demo-video
```

For one project only, put it in that project's `.claude/skills/demo-video`. Restart Claude Code and the `demo-video` skill is listed.

| File | |
|---|---|
| `SKILL.md` | the workflow, a style table, how to iterate |
| `references/storyboard-cheatsheet.md` | storyboard syntax in one page |
| `references/voices-styles-length.md` | choosing a voice, a style and a length |
| `references/narration-casual-ko.md` | writing casual Korean narration |
| `references/motion-rules.md` | motion rules for custom HTML |

## Prompts to try

The skill answers to "demo video", "promo video", "product walkthrough video", "intro video", "explainer video", and the Korean "데모 영상 만들어".

```text
Make a demo video of this repo. 30 seconds, in English.
```

```text
Make an intro video for https://my.app in the keynote style, 60 seconds, with a Korean version too.
```

```text
Cut a vertical short from that video: meme-shorts, 15 seconds.
```

```text
Make a demo for this PR. Don't post it, just show me the snippet.
```

```text
Fix the warnings in qa.md and build again.
```

The agent usually works like this:

1. Reads the README or the pages and decides on the 3 to 5 things the video should prove.
2. Drafts with `dvk init --from` and rewrites the narration.
3. Runs `dvk check --dry-run` to verify the selectors.
4. Renders the review sheet with `dvk review`, looks at it and fixes the storyboard.
5. Runs `dvk build` and reads the check result and `qa.md`.
6. Reports the MP4 paths, the per-scene timing and the quality score.

It publishes only when asked: it shows the summary from `dvk publish --youtube --dry-run` first and uploads after you confirm.

## MCP server

```sh
claude mcp add dvk -- dvk mcp                                          # dvk on your PATH (npm link)
claude mcp add dvk -- npx -y github:sysilion/demo-video-kit mcp        # without installing
```

Without an install, run `npx playwright install chromium` once.

For other MCP clients:

```json
{
  "mcpServers": {
    "dvk": { "command": "dvk", "args": ["mcp"] }
  }
}
```

| Tool | |
|---|---|
| `init_from` | draft a storyboard from a repo or a URL |
| `plan` | the fitted timeline for a target length, no rendering |
| `review` | the review sheet |
| `check` | the dry run, or the check of the last build |
| `build` | build the video |
| `qa` | the quality report |
| `list_styles` | the style presets |
| `translate` | translate a storyboard |

Each tool returns a one-line summary, absolute file paths and structured details. Logs go to stderr and long builds send progress notifications. Uploading is deliberately not a tool.
