import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { analyzeChanges, clampDuration, parseTarget, postComment, prDemo, prMarkdown, prStoryboard, readDiff } from "../src/pr.mjs";
import { loadStoryboard, normalize } from "../src/storyboard.mjs";
import { preflight, serveStatic } from "../src/build.mjs";
import { launchBrowser } from "../src/record.mjs";
import { sh } from "../src/util.mjs";

const PAGE = (extra = "") => `<!doctype html><html><head><title>Acme</title></head><body><h1 id="h">Today</h1>
  <input id="q" placeholder="Add a task"><button id="add">Add</button>${extra}<ul id="list"></ul>
  <script>add.onclick=()=>{const li=document.createElement("li");li.textContent=q.value;list.appendChild(li)}</script></body></html>`;

// A small repo with a base commit on main and a feature branch on top of it.
function fixture() {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), "dvk-pr \"$(x)\" "));   // the path is data, never shell code
  const g = (...a) => { const r = spawnSync("git", ["-C", d, "-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false", ...a], { encoding: "utf8" }); assert.equal(r.status, 0, r.stderr); return r.stdout; };
  const w = (f, t) => { fs.mkdirSync(path.dirname(path.join(d, f)), { recursive: true }); fs.writeFileSync(path.join(d, f), t); };
  g("init", "-q", "-b", "main");
  w("package.json", JSON.stringify({ name: "acme", bin: { acme: "bin/acme.js" } }));
  w("bin/acme.js", `switch (cmd) {\n  case "add": add(); break;   // --list is old\n}\n`);
  w("site/index.html", PAGE());
  w("src/components/TaskList.jsx", "export default function TaskList() { return null }\n");
  w("README.md", "# Acme\n\nTasks.\n");
  g("add", "-A"); g("commit", "-q", "-m", "Initial");
  g("checkout", "-q", "-b", "feat/export-tasks");
  w("bin/acme.js", `switch (cmd) {\n  case "add": add(); break;   // --list is old\n  case "export": exportTasks(flags["--format"]); break;\n}\n`);
  w("site/index.html", PAGE(`<button id="export" style="background:#0a7;color:#fff;padding:20px">Export</button>`));
  w("src/components/TaskList.jsx", "// list\nimport React from 'react';\nexport default function TaskList({ tasks }) {\n  const done = tasks.filter((t) => t.done);\n  const open = tasks.filter((t) => !t.done);\n  return open.length + done.length;\n}\n");
  w("src/server.js", `app.get("/export", handler);\n`);
  w("test/export.test.js", "test('x', () => {});\n");
  w("package-lock.json", "{}\n");
  g("add", "-A"); g("commit", "-q", "-m", "Add task export");
  w("README.md", "# Acme\n\nTasks.\n\n## Export\n\nRun `acme export`.\n");
  g("add", "-A"); g("commit", "-q", "-m", "Document export");
  return d;
}

test("readDiff + analyzeChanges: new commands and flags, routes, components, tests, best snippet", () => {
  const d = fixture();
  const diff = readDiff(d, { base: "main" });
  assert.equal(diff.branch, "feat/export-tasks");
  assert.deepEqual(diff.subjects, ["Document export", "Add task export"]);
  const a = analyzeChanges(diff, { routesOf: (files) => (files.includes("src/server.js") ? ["/export"] : []) });
  assert.equal(a.title, "Export tasks");                    // several commits: named after the branch
  assert.equal(a.commits, 2);
  assert.equal(a.files, 6);                                 // the lock file is noise
  assert.deepEqual(a.commands, ["export"]);                 // "add" was already there
  assert.deepEqual(a.flags, ["--format"]);                  // "--list" was already there
  assert.deepEqual(a.components, ["TaskList"]);
  assert.deepEqual(a.routes, ["/export"]);
  assert.equal(a.tests, 1);
  assert.deepEqual(a.docs, ["README.md"]);
  assert.equal(a.snippet.file, "src/components/TaskList.jsx");
  assert.match(a.snippet.lines[0], /^export default function TaskList/);   // starts at the declaration, not the comment
  assert.equal(a.snippet.line, 3);
  assert.throws(() => readDiff(d, { base: "HEAD" }), /no commits on top/);
  assert.throws(() => readDiff(d, { base: "nope" }), /merge base/);
  assert.equal(analyzeChanges(readDiff(d, { base: "HEAD~1" })).title, "Document export");   // one commit: its subject
});

test("prStoryboard: 15–30 s, feature-focused, parses; before/after and a live flow when given", () => {
  const d = fixture();
  const diff = readDiff(d, { base: "main" });
  const a = analyzeChanges(diff, { routesOf: () => ["/export"] });
  assert.deepEqual([undefined, 5, 22, 90].map(clampDuration), [20, 15, 22, 30]);
  const sb = prStoryboard(diff, a, { lang: "en", duration: 90, extras: { cliName: "acme" } });
  assert.equal(sb.length.target, "30s");
  assert.deepEqual(sb.scenes.map((s) => s.id), ["hook", "changes", "code", "outro"]);
  assert.match(sb.scenes[1].bullets[0], /`acme export`/);
  assert.match(sb.scenes[0].subtitle, /5 files changed|6 files changed/);
  const n = normalize(sb, { baseDir: d });
  assert.equal(n.length, 30);
  assert.equal(n.outputs.timeline, false);
  const ko = prStoryboard(diff, a, { lang: "ko", extras: { beforeAfter: { before: "./before.png", after: "./after.png" },
    flow: { scene: { id: "x", type: "browser", url: "{{base}}/index.html", narration: ["a", "b"], actions: [{ waitFor: "#h" }, { cue: 1 }] } }, serve: "./site" } });
  assert.deepEqual(ko.scenes.map((s) => s.id), ["hook", "before", "after", "live", "changes", "outro"]);
  assert.equal(ko.scenes[2].transition, "wipeleft");
  assert.equal(ko.scenes[3].narration.length, 2);
  assert.match(ko.scenes[0].narration[1], /커밋 2개/);
  // nothing recognisable changed: fall back to the commit subjects and the diff itself
  const plain = prStoryboard(diff, { ...a, commands: [], flags: [], routes: [], components: [], docs: [], tests: 0, snippet: null }, {});
  assert.deepEqual(plain.scenes.map((s) => s.id), ["hook", "changes", "diff", "outro"]);
  assert.deepEqual(plain.scenes[1].bullets, ["Document export", "Add task export"]);
  assert.match(plain.scenes[2].steps[0].exec, /^git diff --stat [0-9a-f]{40}\.\.[0-9a-f]{40}/);
});

test("prMarkdown: GIF + mp4 link, facts table, hosted URLs when given", () => {
  const diff = { base: "main", branch: "feat/x", short: "abc1234" };
  const a = { title: "Add [export] | fast", files: 3, added: 40, deleted: 2, commits: 1, commands: ["export"], flags: ["--format"], routes: ["/a|b"], components: [], tests: 2 };
  const local = prMarkdown(a, diff, { gif: "/tmp/o/pr-demo.preview.gif", mp4: "/tmp/o/pr-demo.mp4", seconds: 20.4 });
  assert.match(local, /^### Demo: Add \[export\] \| fast\n\n!\[Add export \| fast\]\(pr-demo\.preview\.gif\)\n\n\[▶ Watch with narration \(mp4, 20s\)\]\(pr-demo\.mp4\)/);
  assert.match(local, /Drag the \.gif and \.mp4 into the comment box/);
  assert.match(local, /\| Changed \| 3 files \(\+40 −2\) in 1 commit \|/);
  assert.match(local, /\| Routes \| `\/a\\\|b` \|/);
  assert.ok(!local.includes("/tmp/o/"));                                     // no local paths leak into a comment
  const hosted = prMarkdown(a, diff, { gif: "/tmp/o/pr demo.gif", mp4: "/tmp/o/pr-demo.mp4", assetsUrl: "https://cdn.example/x/" });
  assert.match(hosted, /\]\(https:\/\/cdn\.example\/x\/pr%20demo\.gif\)/);
  assert.ok(!hosted.includes("Drag the"));
  assert.ok(!prMarkdown(a, diff, {}).includes("!["));
});

test("posting needs an explicit, well-formed target; gh is driven only through postComment", () => {
  assert.deepEqual(parseTarget("acme/tasks#12"), { repo: "acme/tasks", number: 12 });
  for (const bad of ["", "tasks#12", "acme/tasks", "acme/tasks#x", "https://github.com/acme/tasks/pull/12"]) assert.throws(() => parseTarget(bad), /owner\/repo#number/);
  const calls = [];
  const run = (cmd, args) => { calls.push([cmd, ...args].join(" ")); if (args[1] === "view") throw new Error("not found"); return "https://github.com/acme/tasks/pull/12#issuecomment-1\n"; };
  const c = postComment("acme/tasks#12", "/tmp/body.md", { run });
  assert.equal(calls.length, 0);                                               // nothing happens until post()
  assert.equal(c.post(), "https://github.com/acme/tasks/pull/12#issuecomment-1");
  assert.deepEqual(calls, ["gh pr comment 12 --repo acme/tasks --body-file /tmp/body.md"]);
  calls.length = 0;
  const up = postComment("acme/tasks#12", "/tmp/body.md", { run, upload: ["/o/d.gif", "/o/d.mp4"] });
  assert.equal(up.assetsUrl, "https://github.com/acme/tasks/releases/download/dvk-pr-12");
  assert.match(calls[1], /^gh release create dvk-pr-12 --repo acme\/tasks --prerelease/);
  assert.equal(calls[2], "gh release upload dvk-pr-12 /o/d.gif /o/d.mp4 --repo acme/tasks --clobber");
});

test("prDemo: before/after stills + a live flow for a changed static page; never posts without --comment", async () => {
  const d = fixture();
  const cmds = [];
  const run = (cmd, args, o) => { cmds.push(cmd); return sh(cmd, args, o); };
  const logs = [];
  const deps = { launchBrowser, serveStatic, loadStoryboard, preflight, build: async () => { throw new Error("build must not run with doBuild: false"); } };
  const r = await prDemo({ repo: d, base: "main", doBuild: false, log: (m) => logs.push(m), deps, run });
  assert.ok(cmds.length > 3 && cmds.every((c) => c === "git"), `only git ran: ${[...new Set(cmds)]}`);
  assert.equal(r.posted, null);
  assert.ok(fs.existsSync(path.join(r.dir, "before.png")) && fs.existsSync(path.join(r.dir, "after.png")));
  assert.ok(!fs.readFileSync(path.join(r.dir, "before.png")).equals(fs.readFileSync(path.join(r.dir, "after.png"))));
  const sb = loadStoryboard(r.storyboard, {});
  assert.deepEqual(sb.scenes.map((s) => s.id), ["hook", "before", "after", "live", "changes", "outro"]);
  assert.equal(sb.serve, path.join(fs.realpathSync(d), "site"));
  assert.ok((await preflight(sb, { log: () => {} })).ok);                     // the drafted flow really runs
  assert.match(fs.readFileSync(r.markdown, "utf8"), /### Demo: Export tasks/);
  // the output folder ignores itself; the repo stays clean
  assert.equal(spawnSync("git", ["-C", d, "status", "--porcelain"], { encoding: "utf8" }).stdout, "");
  await assert.rejects(prDemo({ repo: d, base: "main", doBuild: false, comment: "not-a-target", log: () => {}, deps, run }), /owner\/repo#number/);
});

test("prDemo --comment posts the snippet through gh, and only then", async () => {
  const d = fixture();
  const gh = [];
  const run = (cmd, args, o) => { if (cmd === "gh") { gh.push(args.join(" ")); return "https://github.com/acme/tasks/pull/7#issuecomment-9\n"; } return sh(cmd, args, o); };
  const deps = { launchBrowser, serveStatic, loadStoryboard, preflight, build: async () => { throw new Error("no build"); } };
  const r = await prDemo({ repo: d, base: "HEAD~1", doBuild: false, comment: "acme/tasks#7", log: () => {}, deps, run });
  assert.equal(gh.length, 1);
  assert.match(gh[0], /^pr comment 7 --repo acme\/tasks --body-file .*pr-demo\.md$/);
  assert.equal(r.posted, "https://github.com/acme/tasks/pull/7#issuecomment-9");
});
