# Security

## Supported versions

Fixes go into the latest release. Please check that the problem is still there on the newest version before reporting.

## Reporting a vulnerability

Report it privately: open a [private security advisory](https://github.com/sysilion/demo-video-kit/security/advisories/new) (Security → Report a vulnerability). Please don't open a public issue for it.

Include what you can of:

- the dvk version (`dvk --version`), OS and Node version
- a storyboard or command that reproduces it
- what an attacker gains

You should get a reply within a week. Once a fix is released, the advisory is published and you are credited unless you ask not to be.

## What counts

dvk runs the commands, URLs and scripts that a storyboard names (`setup:`, `terminal` steps, `browser` actions), so a storyboard is code: only build storyboards you trust. That is by design and is not a vulnerability. These are:

- a secret listed under `mask:` that still shows up in a video, caption, log or report
- `dvk publish` uploading without the confirmation, or sending a token somewhere other than the platform's API
- `dvk studio` or `dvk mcp` reading or writing files outside the project they were started in, or the studio being reachable from another machine
- command injection through values that are meant to be data, such as narration text, file names or translated strings
