// PR demo mode: `dvk pr [--base main]`.
//
// Reads the git diff, works out what it touches (routes, components, CLI commands and flags,
// docs, tests), drafts a short feature-focused storyboard (15–30 s; before/after stills when a
// static page changed), builds it, and writes a markdown snippet (GIF + mp4 link) for the PR.
// Nothing is posted anywhere unless --comment owner/repo#n is given.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import YAML from "yaml";
import { applyLlm, crawlSite, findRoutes, nearPath, pageScene, scanRepo } from "./draft.mjs";
import { readGeminiKey } from "./shorten.mjs";
import { slug } from "./storyboard.mjs";
import { sh } from "./util.mjs";

const git = (repo, args, run = sh) => run("git", ["-C", repo, ...args]).replace(/\s+$/, "");
const clip = (s, n) => (s.length > n ? s.slice(0, n - 1).trimEnd() + "…" : s);

// --- git -------------------------------------------------------------------------------------
export function readDiff(repo, { base = "main", head = "HEAD", run = sh } = {}) {
  const g = (...a) => git(repo, a, run);
  const root = g("rev-parse", "--show-toplevel");
  let from;
  try { from = g("merge-base", base, head); } catch { throw new Error(`pr: cannot find a merge base of "${base}" and "${head}" (is --base right? try --base HEAD~1)`); }
  const to = g("rev-parse", head);
  if (from === to) throw new Error(`pr: ${head} has no commits on top of ${base}; use --base HEAD~1 to demo the last commit`);
  const range = `${from}..${to}`;
  const status = Object.fromEntries(g("diff", "--name-status", "--no-renames", range).split("\n").filter(Boolean).map((l) => { const [s, ...p] = l.split("\t"); return [p.join("\t"), s[0]]; }));
  const files = g("diff", "--numstat", "--no-renames", range).split("\n").filter(Boolean).map((l) => {
    const [a, d, ...p] = l.split("\t"); const file = p.join("\t");
    return { path: file, status: status[file] || "M", added: a === "-" ? 0 : +a, deleted: d === "-" ? 0 : +d, binary: a === "-" };
  });
  const patches = {};
  for (const f of files.filter((f) => !f.binary && f.status !== "D").slice(0, 80)) {
    try { patches[f.path] = g("diff", "--no-color", "-U2", range, "--", f.path).slice(0, 200_000); } catch {}
  }
  // what CLI files looked like before, to tell new commands and flags from ones that were already there
  const before = {};
  for (const f of files.filter((f) => f.status === "M" && CLI_FILE.test(f.path)).slice(0, 12)) {
    try { before[f.path] = g("show", `${from}:${f.path}`).slice(0, 400_000); } catch {}
  }
  const subjects = g("log", "--format=%s", "--no-merges", range).split("\n").filter(Boolean);
  let branch = "";
  try { branch = g("rev-parse", "--abbrev-ref", head).replace(/^(origin|upstream)\//, ""); } catch {}
  return { root, base, head, from, to, range, files, patches, before, subjects, branch: branch === "HEAD" ? "" : branch, short: to.slice(0, 7) };
}

// --- analysis (pure) ---------------------------------------------------------------------------
const TEST = /(^|\/)(tests?|__tests__|spec|e2e)\/|\.(test|spec)\.[a-z]+$/i;
const DOC = /\.(md|mdx|rst|txt)$|(^|\/)docs?\//i;
const NOISE = /(^|\/)(package-lock\.json|yarn\.lock|pnpm-lock\.yaml|uv\.lock|Cargo\.lock|go\.sum)$|\.(snap|map|min\.js)$/;
const SOURCE = /\.([cm]?[jt]sx?|py|go|rs|rb|java|kt|swift|vue|svelte|php|cs|c|cc|cpp|h|sh)$/;
const CLI_FILE = /(^|\/)(bin|cli|cmd|commands?)\/|cli\.[a-z]+$|__main__\.py$/;
const DECL = /^\s*(export\s+)?(default\s+)?(async\s+)?(function\b|class\b|def\s|func\s|fn\s|pub\s+fn\s|(const|let)\s+\w+\s*=\s*(async\s*)?(\(|function))/;
const addedLines = (patch) => String(patch || "").split("\n").filter((l) => l.startsWith("+") && !l.startsWith("+++")).map((l) => l.slice(1));

export function analyzeChanges(diff, { routesOf = () => [] } = {}) {
  const files = diff.files.filter((f) => !NOISE.test(f.path));
  const src = files.filter((f) => SOURCE.test(f.path) && !TEST.test(f.path));
  const commands = new Set(), flags = new Set(), components = new Set(), docs = new Set();
  for (const f of src) {
    const add = addedLines(diff.patches[f.path]);
    const cliFile = CLI_FILE.test(f.path);
    const was = diff.before?.[f.path] || "";
    const isNew = (s) => !was.includes(s);
    for (const l of add) {
      let m;
      if (cliFile && (m = /^\s*case\s+["']([a-z][\w-]*)["']\s*:/.exec(l)) && isNew(m[0].trim())) commands.add(m[1]);
      if ((m = /\.command\(\s*["'`]([a-z][\w-]*)/.exec(l)) || (m = /add_parser\(\s*["']([a-z][\w-]*)/.exec(l)) || (m = /\bUse:\s*"([a-z][\w-]*)/.exec(l))) commands.add(m[1]);
      if (cliFile || /add_argument|\.option\(|flags?\b/i.test(l)) for (const x of l.matchAll(/(?<![\w-])(--[a-z][a-z0-9-]{2,})/g)) if (isNew(x[1])) flags.add(x[1]);
    }
    const c = /(^|\/)components?\/(?:.*\/)?([A-Z]\w+)\.(tsx|jsx|vue|svelte)$/.exec(f.path) || /(^|\/)([A-Z]\w+)\.(tsx|jsx|vue|svelte)$/.exec(f.path);
    if (c) components.add(c[2]);
  }
  for (const f of files.filter((f) => DOC.test(f.path))) {
    docs.add(path.basename(f.path));
  }
  const routes = routesOf(files.filter((f) => f.status !== "D").map((f) => f.path));
  const tests = files.filter((f) => TEST.test(f.path));
  const added = files.reduce((n, f) => n + f.added, 0), deleted = files.reduce((n, f) => n + f.deleted, 0);
  // the hunk worth showing: the longest run of added lines in a source file
  let best = null;
  for (const f of src) {
    let run = [], start = 0, line = 0;
    // code beats comments and imports; the excerpt starts at the first declaration in the run
    const flush = () => {
      const body = run.filter((l) => l.trim() && !/^\s*(\/\/|#|\*|\/\*|import\b|from\b.*\bimport\b|use\b|package\b)/.test(l));
      if (body.length >= 3 && (!best || body.length > best.size)) {
        const strong = run.findIndex((l) => /^\s*(export\s+(default\s+)?)?(async\s+)?(function|class)\b|^\s*(def|func|fn|pub fn)\s/.test(l));
        const at = Math.max(0, strong >= 0 ? strong : run.findIndex((l) => DECL.test(l)));
        best = { file: f.path, lines: run.slice(at), size: body.length, line: start + at };
      }
      run = [];
    };
    for (const l of String(diff.patches[f.path] || "").split("\n")) {
      const h = /^@@ -\d+(?:,\d+)? \+(\d+)/.exec(l);
      if (h) { flush(); line = +h[1] - 1; continue; }
      if (l.startsWith("+++") || l.startsWith("---")) continue;
      if (l.startsWith("+")) { line++; if (!run.length) start = line; run.push(l.slice(1)); }
      else { flush(); if (!l.startsWith("-")) line++; }
    }
    flush();
  }
  const title = diff.subjects.length === 1 ? diff.subjects[0] : diff.branch && !/^(main|master|develop|HEAD)$/.test(diff.branch)
    ? diff.branch.replace(/^[\w.-]+\//, "").replace(/[-_]+/g, " ").replace(/^\w/, (c) => c.toUpperCase()) : diff.subjects[diff.subjects.length - 1] || `Changes in ${diff.short}`;
  return { title: clip(title, 70), files: files.length, added, deleted, commits: diff.subjects.length, subjects: diff.subjects,
    commands: [...commands].slice(0, 6), flags: [...flags].slice(0, 6), components: [...components].slice(0, 6), routes: routes.slice(0, 6),
    docs: [...docs].slice(0, 4), tests: tests.length, snippet: best && { ...best, lines: best.lines.slice(0, 14) },
    areas: [...new Set(src.map((f) => f.path.split("/").slice(0, -1).join("/") || "."))].slice(0, 5) };
}

const P = {
  en: {
    kicker: "PR demo", stats: (a) => `${a.files} file${a.files === 1 ? "" : "s"} changed · +${a.added} −${a.deleted} · ${a.commits} commit${a.commits === 1 ? "" : "s"}`,
    hook: (a) => [`${a.title}.`, `${a.files} files changed, in ${a.commits} commit${a.commits === 1 ? "" : "s"}.`], what: "What changed", whatSay: "Here is what changed.",
    cli: "New commands", flags: "New flags", routes: "Routes", comps: "Components", docs: "Docs", tests: (n) => `${n} test file${n === 1 ? "" : "s"} touched`,
    sayCli: (c) => `New on the command line: ${c}.`, sayRoutes: (r) => `It touches ${r}.`, sayComps: (c) => `Updated components: ${c}.`, sayTests: (n) => `With ${n} test file${n === 1 ? "" : "s"}.`,
    diff: "The diff at a glance.", code: (f) => `The core of it is in ${f}.`, before: "Before.", after: "And after.", live: "Here it is, running.",
    outro: "Ready for review", outroSay: "Ready for review.",
  },
  ko: {
    kicker: "PR 데모", stats: (a) => `파일 ${a.files}개 변경 · +${a.added} −${a.deleted} · 커밋 ${a.commits}개`,
    hook: (a) => ["이번 변경을 소개합니다.", `커밋 ${a.commits}개에서 파일 ${a.files}개가 바뀌었습니다.`], what: "무엇이 바뀌었나", whatSay: "바뀐 내용은 이렇습니다.",
    cli: "새 명령", flags: "새 옵션", routes: "라우트", comps: "컴포넌트", docs: "문서", tests: (n) => `테스트 파일 ${n}개 변경`,
    sayCli: (c) => `새 명령이 생겼습니다. ${c}.`, sayRoutes: (r) => `${r} 경로가 영향을 받습니다.`, sayComps: (c) => `${c} 컴포넌트가 바뀌었습니다.`, sayTests: (n) => `테스트 파일도 ${n}개 함께 바뀌었습니다.`,
    diff: "변경 내역을 한눈에 봅니다.", code: (f) => `핵심은 ${f} 파일에 있습니다.`, before: "바뀌기 전입니다.", after: "그리고 바뀐 뒤입니다.", live: "실제로 동작하는 모습입니다.",
    outro: "리뷰 부탁드립니다", outroSay: "리뷰 부탁드립니다.",
  },
};

export const clampDuration = (d) => Math.min(30, Math.max(15, Math.round(d || 20)));

/**
 * The PR storyboard: hook → what changed → (before/after stills) → (live flow) → diff / code → outro.
 * extras: {cliName, beforeAfter: {before, after} image paths, flow: {scene} from pageScene, serve, baseUrl}
 */
export function prStoryboard(diff, a, { lang = "en", style = "dev", duration, extras = {} } = {}) {
  const t = P[lang.slice(0, 2)] || P.en;
  const cli = extras.cliName ? `${extras.cliName} ` : "";
  const bullets = [], say = [t.whatSay];
  if (a.commands.length) { bullets.push(`**${t.cli}**: ${a.commands.map((c) => `\`${cli}${c}\``).join(", ")}`); say.push(t.sayCli(a.commands.map((c) => `${cli}${c}`).slice(0, 3).join(", "))); }
  if (a.routes.length) { bullets.push(`**${t.routes}**: ${a.routes.map((r) => `\`${r}\``).join(", ")}`); say.push(t.sayRoutes(a.routes.slice(0, 2).join(", "))); }
  if (a.components.length) { bullets.push(`**${t.comps}**: ${a.components.join(", ")}`); if (say.length < 3) say.push(t.sayComps(a.components.slice(0, 3).join(", "))); }
  if (a.flags.length) bullets.push(`**${t.flags}**: ${a.flags.map((f) => `\`${f}\``).join(" ")}`);
  if (a.docs.length && bullets.length < 4) bullets.push(`**${t.docs}**: ${a.docs.join(", ")}`);
  if (a.tests && bullets.length < 4) { bullets.push(t.tests(a.tests)); if (say.length < 3) say.push(t.sayTests(a.tests)); }
  if (!bullets.length) for (const s of a.subjects.slice(0, 3)) bullets.push(clip(s, 80));
  const scenes = [{ id: "hook", type: "card", chapter: false, kicker: `${t.kicker} · ${diff.branch || diff.short}`, title: a.title, subtitle: t.stats(a), narration: t.hook(a), priority: 9, required: true }];
  if (extras.beforeAfter) {
    scenes.push({ id: "before", type: "image", src: extras.beforeAfter.before, fit: "contain", chapter: false, lowerThird: { title: lang.startsWith("ko") ? "변경 전" : "Before", subtitle: diff.base, at: 0.2, hold: 2 }, narration: [t.before], priority: 8 });
    scenes.push({ id: "after", type: "image", src: extras.beforeAfter.after, fit: "contain", chapter: false, transition: "wipeleft", lowerThird: { title: lang.startsWith("ko") ? "변경 후" : "After", subtitle: diff.branch || diff.short, at: 0.2, hold: 2 }, narration: [t.after], priority: 8, required: true });
  }
  if (extras.flow) scenes.push({ ...extras.flow.scene, id: "live", chapter: false, narration: [t.live, ...extras.flow.scene.narration.slice(1)], priority: 8 });
  scenes.push({ id: "changes", type: "card", chapter: false, kicker: t.what, bullets: bullets.slice(0, 4), narration: say.slice(0, 3), priority: 8, required: !extras.beforeAfter });
  if (a.snippet && !extras.flow) scenes.push({ id: "code", type: "code", chapter: false, title: `${a.snippet.file}:${a.snippet.line}`, lang: path.extname(a.snippet.file).slice(1) || "txt",
    code: a.snippet.lines.map((l) => (l.length > 110 ? l.slice(0, 107) + "…" : l)).join("\n"), narration: [t.code(path.basename(a.snippet.file))], priority: 5 });
  else if (!extras.flow && !extras.beforeAfter) scenes.push({ id: "diff", type: "terminal", chapter: false, title: "git", steps: [{ cmd: `git diff --stat ${diff.base}...${diff.head === "HEAD" ? "" : diff.head}`.trim(),
    exec: `git diff --stat ${diff.from}..${diff.to} | tail -12`, cwd: diff.root, run: true }], narration: [t.diff], priority: 4 });
  scenes.push({ id: "outro", type: "card", align: "center", chapter: false, title: t.outro, subtitle: `\`${diff.base}\` ← \`${diff.branch || diff.short}\``, narration: [t.outroSay], priority: 6 });
  const target = clampDuration(duration);
  return {
    title: a.title, name: "pr-demo", lang, languages: [lang], style, length: { target: `${target}s`, tolerance: 0.2 },
    voice: { backend: "edge", fallback: "say" },
    ...(extras.serve ? { serve: extras.serve } : extras.baseUrl ? { baseUrl: extras.baseUrl } : {}),
    outputs: { formats: ["16x9"], gif: { start: 0, duration: Math.min(target, 20), width: 640, fps: 10 }, chapters: false, timeline: false },
    check: { ocr: false, ...(extras.baseUrl ? { ignoreConsole: [".*"] } : {}) },
    scenes,
  };
}

// --- markdown ------------------------------------------------------------------------------------
export function prMarkdown(a, diff, { gif, mp4, seconds, assetsUrl } = {}) {
  const u = (f) => (f ? (assetsUrl ? `${assetsUrl.replace(/\/$/, "")}/${encodeURIComponent(path.basename(f))}` : path.basename(f)) : null);
  const rows = [["Changed", `${a.files} file${a.files === 1 ? "" : "s"} (+${a.added} −${a.deleted}) in ${a.commits} commit${a.commits === 1 ? "" : "s"}`]];
  const code = (xs) => xs.map((x) => `\`${x}\``).join(", ");
  if (a.commands.length) rows.push(["Commands", code(a.commands)]);
  if (a.flags.length) rows.push(["Flags", code(a.flags)]);
  if (a.routes.length) rows.push(["Routes", code(a.routes)]);
  if (a.components.length) rows.push(["Components", a.components.join(", ")]);
  if (a.tests) rows.push(["Tests", `${a.tests} file${a.tests === 1 ? "" : "s"}`]);
  const esc = (s) => String(s).replace(/\|/g, "\\|");
  return [
    `### Demo: ${a.title}`, "",
    ...(gif ? [`![${a.title.replace(/[[\]]/g, "")}](${u(gif)})`, ""] : []),
    ...(mp4 ? [`[▶ Watch with narration (mp4${seconds ? `, ${Math.round(seconds)}s` : ""})](${u(mp4)})`, ""] : []),
    ...(!assetsUrl && (gif || mp4) ? ["<!-- Drag the .gif and .mp4 into the comment box: GitHub uploads them and replaces these names with URLs. -->", ""] : []),
    "| | |", "|---|---|", ...rows.map(([k, v]) => `| ${k} | ${esc(v)} |`), "",
    `<sub>Generated by [demo-video-kit](https://github.com/sysilion/demo-video-kit) from \`${diff.base}...${diff.branch || diff.short}\` (${diff.short}).</sub>`, "",
  ].join("\n");
}

// owner/repo#123 → {repo, number}
export function parseTarget(s) {
  const m = /^([\w.-]+\/[\w.-]+)#(\d+)$/.exec(String(s || "").trim());
  if (!m) throw new Error(`--comment wants owner/repo#number (got "${s}")`);
  return { repo: m[1], number: +m[2] };
}

// Posting is the only outward-facing step and only ever runs from here, with an explicit target.
export function postComment(target, bodyFile, { run = sh, upload = [], tag } = {}) {
  const { repo, number } = parseTarget(target);
  let assetsUrl = null;
  if (upload.length) {
    tag = tag || `dvk-pr-${number}`;
    let exists = true;
    try { run("gh", ["release", "view", tag, "--repo", repo, "--json", "tagName"]); } catch { exists = false; }
    if (!exists) run("gh", ["release", "create", tag, "--repo", repo, "--prerelease", "--title", `PR #${number} demo assets`, "--notes", `Demo video assets for #${number}, uploaded by dvk pr.`]);
    run("gh", ["release", "upload", tag, ...upload, "--repo", repo, "--clobber"]);
    assetsUrl = `https://github.com/${repo}/releases/download/${tag}`;
  }
  return { assetsUrl, post: () => run("gh", ["pr", "comment", String(number), "--repo", repo, "--body-file", bodyFile]).trim() };
}

async function geminiPr(a, draft, { lang, authFile, model = "gemini-2.5-flash-lite", fetchImpl = fetch }) {
  const key = readGeminiKey(authFile);
  if (!key) return { ok: false, why: "no Gemini key" };
  const slots = Object.fromEntries(draft.storyboard.scenes.map((s) => [s.id, { type: s.type, lines: s.narration.length, current: s.narration }]));
  const prompt = `You narrate a 20-second demo video for a pull request. Language: ${lang === "ko" ? "Korean (natural spoken 해요체)" : "English"}.\n` +
    `Facts (use only these): ${JSON.stringify({ title: a.title, commits: a.subjects.slice(0, 12), commands: a.commands, flags: a.flags, routes: a.routes, components: a.components, tests: a.tests, files: a.files })}\n` +
    `Write the narration for each scene: short spoken sentences, at most 12 words, EXACTLY the given number of lines.\n${JSON.stringify(slots)}\n` +
    `Answer with only JSON: {"scenes": {"<id>": {"narration": ["..."]}}}`;
  try {
    const res = await fetchImpl(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, { method: "POST",
      headers: { "content-type": "application/json", "x-goog-api-key": key },
      body: JSON.stringify({ contents: [{ parts: [{ text: prompt }] }], generationConfig: { temperature: 0.4, responseMimeType: "application/json" } }), signal: AbortSignal.timeout(45000) });
    if (!res.ok) return { ok: false, why: `gemini HTTP ${res.status}` };
    return applyLlm(draft, JSON.parse((await res.json()).candidates?.[0]?.content?.parts?.[0]?.text ?? "null"));
  } catch (e) { return { ok: false, why: `gemini: ${e.message.split("\n")[0]}` }; }
}

// Screenshot the same page from the base revision and from the working tree.
async function beforeAfter(diff, info, dir, { deps, log }) {
  const changed = diff.files.filter((f) => f.path.startsWith(info.staticDir === "." ? "" : info.staticDir + "/") && /\.(html?|css|js|svg|png|jpe?g|webp)$/i.test(f.path) && !f.path.includes("node_modules/"));
  if (!info.staticDir || !changed.length) return null;
  const rel = info.staticDir === "." ? "" : info.staticDir;
  const baseDir = fs.mkdtempSync(path.join(os.tmpdir(), "dvk-pr-base-"));
  try {
    try { sh("sh", ["-c", `git -C "${diff.root}" archive ${diff.from} ${rel ? `"${rel}"` : "."} | tar -x -C "${baseDir}"`]); }
    catch { return null; }   // the page did not exist before: nothing to compare
    const htmlChanged = changed.find((f) => /\.html?$/i.test(f.path));
    const page = htmlChanged ? path.relative(rel || ".", htmlChanged.path) : "index.html";
    if (!fs.existsSync(path.join(baseDir, rel, page))) return null;
    const browser = await deps.launchBrowser();
    const shots = {};
    try {
      for (const [k, root] of [["before", path.join(baseDir, rel)], ["after", path.join(diff.root, rel)]]) {
        const srv = await deps.serveStatic(root);
        const ctx = await browser.newContext({ viewport: { width: 1920, height: 1080 } });
        const pg = await ctx.newPage();
        await pg.goto(`${srv.url}/${page}`, { waitUntil: "load" });
        await pg.waitForTimeout(300);
        shots[k] = path.join(dir, `${k}.png`);
        await pg.screenshot({ path: shots[k] });
        await ctx.close(); await srv.close();
      }
    } finally { await browser.close().catch(() => {}); }
    if (fs.readFileSync(shots.before).equals(fs.readFileSync(shots.after))) { log(`pr: ${page} looks the same before and after; skipping the before/after stills`); return null; }
    log(`pr: before/after stills of ${rel ? rel + "/" : ""}${page}`);
    return { ...shots, page: "/" + page };
  } finally { fs.rmSync(baseDir, { recursive: true, force: true }); }
}

/**
 * The whole command. deps: {launchBrowser, serveStatic, loadStoryboard, build, preflight}
 * Returns {dir, storyboard, markdown, files, analysis, posted}.
 */
export async function prDemo({ repo = ".", base = "main", head = "HEAD", lang = "en", style, duration, llm, url, out, comment, assetsUrl, upload = false,
  doBuild = true, log = console.log, deps, run = sh, authFile } = {}) {
  if (comment) parseTarget(comment);   // fail before any work when the target is malformed
  const diff = readDiff(repo, { base, head, run });
  const info = scanRepo(diff.root);
  const a = analyzeChanges(diff, { routesOf: (files) => findRoutes(diff.root, files).map((r) => r.path) });
  log(`pr: ${diff.base}...${diff.branch || diff.short}: ${a.commits} commit(s), ${a.files} file(s), +${a.added} −${a.deleted}`);
  log(`pr: affected: ${[a.commands.length && `commands ${a.commands.join(", ")}`, a.flags.length && `flags ${a.flags.join(" ")}`, a.routes.length && `routes ${a.routes.join(", ")}`,
    a.components.length && `components ${a.components.join(", ")}`, a.tests && `${a.tests} test file(s)`].filter(Boolean).join("; ") || "no routes, components or CLI changes detected"}`);
  const dir = path.resolve(out || path.join(diff.root, ".dvk-pr", diff.short));
  fs.mkdirSync(dir, { recursive: true });
  if (!out) fs.writeFileSync(path.join(diff.root, ".dvk-pr", ".gitignore"), "*\n");   // never shows up in git status

  const extras = { cliName: info.clis[0] };
  const ba = await beforeAfter(diff, info, dir, { deps, log });
  if (ba) extras.beforeAfter = { before: "./before.png", after: "./after.png" };
  // a live flow on the page that changed (local static page), or on --url for an app that is running
  if (ba || url) {
    const browser = await deps.launchBrowser();
    let srv = null;
    try {
      if (url) {
        const site = await crawlSite(url, { browser, maxPages: 2, log, extraPaths: a.routes.filter((r) => !/[:[*]/.test(r)) });
        const pg = site.pages.find((p) => a.routes.includes(p.path)) || site.pages[0];
        extras.flow = pageScene(pg, "live", { lang, base: true });
        extras.baseUrl = site.origin;
      } else {
        const root = path.join(diff.root, info.staticDir === "." ? "" : info.staticDir);
        srv = await deps.serveStatic(root);
        const site = await crawlSite(srv.url + ba.page, { browser, maxPages: 1, log });
        site.pages[0].path = ba.page;
        extras.flow = pageScene(site.pages[0], "live", { lang, local: true });
        extras.serve = nearPath(dir, root);
      }
    } catch (e) { log(`pr: no live flow (${e.message.split("\n")[0]})`); }
    finally { await srv?.close(); await browser.close().catch(() => {}); }
  }

  const draft = { storyboard: prStoryboard(diff, a, { lang, style: style || "dev", duration, extras }), notes: [], alts: {} };
  if (llm && llm !== "off") { const r = await geminiPr(a, draft, { lang, authFile }); log(r.ok ? `pr: Gemini rewrote the narration of ${r.applied} scene(s)` : `pr: ${r.why}; keeping the template narration`); }
  const file = path.join(dir, "storyboard.yaml");
  fs.writeFileSync(file, `# PR demo storyboard generated by \`dvk pr --base ${base}\` for ${diff.range.slice(0, 7)}..${diff.short}. Edit and rebuild with: dvk build ${path.basename(file)}\n` +
    YAML.stringify(draft.storyboard, { lineWidth: 0, aliasDuplicateObjects: false }));
  let sb = deps.loadStoryboard(file, {});
  const result = { dir, storyboard: file, analysis: a, diff, files: {}, posted: null };

  if (doBuild) {
    if (sb.scenes.some((s) => s.type === "browser")) {
      const pf = await deps.preflight(sb, { log: () => {}, cache: false });
      if (!pf.ok) {   // a flow that does not run is dropped rather than failing the PR demo
        log(`pr: the live flow failed its dry run (${pf.problems[0].message}); building without it`);
        draft.storyboard.scenes = draft.storyboard.scenes.filter((s) => s.type !== "browser");
        fs.writeFileSync(file, YAML.stringify(draft.storyboard, { lineWidth: 0, aliasDuplicateObjects: false }));
        sb = deps.loadStoryboard(file, {});
      }
    }
    const report = await deps.build(sb, { log, check: true });
    result.report = report;
    result.files = { mp4: report.files["16x9"], gif: report.files.gif, thumbnail: report.files.thumbnail };
  }
  const mdFile = path.join(dir, "pr-demo.md");
  const write = (au) => fs.writeFileSync(mdFile, prMarkdown(a, diff, { gif: result.files.gif, mp4: result.files.mp4, seconds: result.report?.total, assetsUrl: au }));
  write(assetsUrl);
  result.markdown = mdFile;

  if (comment) {
    // explicit --comment only. Media needs a URL: --assets-url, or --upload (a prerelease on the target repo).
    const media = [result.files.gif, result.files.mp4].filter(Boolean);
    const c = postComment(comment, mdFile, { run, upload: upload && !assetsUrl ? media : [] });
    const au = assetsUrl || c.assetsUrl;
    if (au) write(au);
    else fs.writeFileSync(mdFile, prMarkdown(a, diff, { seconds: result.report?.total }) + (media.length ? "\n_The demo video was rendered locally; attach the GIF/mp4 to this thread to share it._\n" : ""));
    result.posted = c.post();
    log(`pr: comment posted to ${comment}${result.posted ? `: ${result.posted}` : ""}`);
    if (!au) write(assetsUrl);   // keep the local snippet with file names for manual use
  }
  return result;
}
