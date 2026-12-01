import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { applyLlm, crawlSite, draftStoryboard, findRoutes, flowCount, initFrom, llmPrompt, pageScene, parseReadme, pickElements, refineWithGemini, repairDraft,
  scanRepo, siteName, toYaml } from "../src/draft.mjs";
import { loadStoryboard, normalize } from "../src/storyboard.mjs";
import { preflight, serveStatic } from "../src/build.mjs";
import { launchBrowser } from "../src/record.mjs";
import YAML from "yaml";

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "dvk-draft-"));
const write = (dir, files) => { for (const [f, t] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true }); fs.writeFileSync(path.join(dir, f), t); } };
const README = `# Acme Tasks\n\n[![ci](https://x/badge.svg)](https://x)\n\nAcme Tasks is a **tiny** to-do app that syncs offline. It never loses a task.\n\n## Features\n\n- Offline first: works on a plane\n- Shared lists with [live cursors](https://x)\n- Keyboard driven\n\n## Install\n\n\`\`\`sh\nnpm install -g acme-tasks\n$ acme add "Ship it"   # adds a task\nacme sync\n\`\`\`\n\n## API notes\n\n- GET /v1/tasks returns everything\n- count is ignored\n- cursors are opaque\n\n\`\`\`js\nimport { add } from "acme-tasks";\nawait add("Ship it");\nconsole.log("done");\n\`\`\`\n`;
const PAGE = `<!doctype html><html lang="en"><head><title>Acme Tasks — Today</title><meta name="description" content="A tiny to-do app. Syncs offline."></head><body>
  <a href="#main" style="position:absolute;left:-9999px">Skip to main content</a>
  <nav><a href="/about.html">About</a><button id="menu">Menu</button></nav>
  <h1 id="h">Today</h1><form onsubmit="return false"><input id="q" placeholder="Add a task"><button id="add" type="submit">Add</button></form>
  <ul id="list"></ul><h2 id="stats">Progress</h2><a class="btn primary" href="/pricing.html">See pricing</a>
  <script>add.onclick=()=>{const li=document.createElement("li");li.textContent=q.value;list.appendChild(li)}</script></body></html>`;

test("parseReadme: title, intro, features from the Features section, shell commands, code blocks", () => {
  const r = parseReadme(README);
  assert.equal(r.title, "Acme Tasks");
  assert.equal(r.intro, "Acme Tasks is a tiny to-do app that syncs offline. It never loses a task.");
  assert.deepEqual(r.features, ["Offline first: works on a plane", "Shared lists with live cursors", "Keyboard driven"]);
  assert.deepEqual(r.commands, ["npm install -g acme-tasks", 'acme add "Ship it"', "acme sync"]);
  assert.equal(r.code.find((c) => c.lang === "js").text.split("\n").length, 3);
  // no Features section: never fall back to some later list; use the intro's sentences
  const r2 = parseReadme(README.replace("## Features", "## Notes for later").replace(/- (Offline|Shared|Keyboard)[^\n]*\n/g, ""));
  assert.deepEqual(r2.features, ["Acme Tasks is a tiny to-do app that syncs offline", "It never loses a task"]);
});

test("findRoutes + scanRepo: file-system routes, declared routes, package metadata, CLI, static dir", () => {
  const d = tmp();
  write(d, { "README.md": README, "package.json": JSON.stringify({ name: "@acme/acme-tasks", description: "A tiny to-do app. Syncs offline.", bin: { acme: "bin/acme.js" },
    scripts: { dev: "vite" }, repository: "github:acme/tasks", homepage: "https://acme.example" }),
    "app/page.tsx": "", "app/(marketing)/pricing/page.tsx": "", "app/settings/[id]/page.tsx": "", "pages/about.vue": "", "pages/api/x.ts": "",
    "src/server.js": `app.get("/health", h); app.post("/api/tasks", h); router.get('/tasks/:id', h)`, "api/main.py": `@app.get("/stats")\ndef s(): pass`,
    "src/App.jsx": `<Route path="/board" element={<B/>} />`, "node_modules/x/app/page.tsx": "", "public/index.html": PAGE });
  const routes = findRoutes(d).map((r) => r.path).sort();
  assert.deepEqual(routes, ["/", "/about", "/api/tasks", "/board", "/health", "/pricing", "/settings/[id]", "/stats"]);
  const info = scanRepo(d);
  assert.equal(info.name, "acme-tasks");
  assert.equal(info.title, "Acme Tasks");
  assert.equal(info.tagline, "A tiny to-do app.");
  assert.deepEqual(info.clis, ["acme"]);
  assert.equal(info.repoUrl, "https://github.com/acme/tasks");
  assert.equal(info.staticDir, "public");
  assert.equal(info.dev.command, "npm run dev");
  assert.equal(info.named, true);
});

test("siteName finds the brand in a title, flowCount scales with the target", () => {
  assert.equal(siteName({ title: "Fast and reliable end-to-end testing for modern web apps | Playwright" }, "https://playwright.dev").name, "Playwright");
  assert.equal(siteName({ title: "Acme Tasks — Today" }, "https://acme.example").name, "Acme Tasks");
  assert.equal(siteName({ title: "Welcome to our very long home page title", siteName: "Acme" }, "https://acme.example").name, "Acme");
  assert.equal(siteName({ title: "" }, "https://www.acme.example/x").name, "acme.example");
  assert.deepEqual([undefined, 15, 30, 60].map(flowCount), [2, 1, 2, 3]);
});

const page = () => ({ url: "https://acme.example/", path: "/", title: "Acme", headings: [{ level: 1, text: "Today", selectors: ["#h", "main > h1"] }, { level: 2, text: "Progress", selectors: ["#stats"] }],
  elements: [{ kind: "button", label: "Menu", selectors: ["#menu"], inNav: true, y: 10, buttonish: true },
    { kind: "input", label: "Add a task", selectors: ["#q", 'input[placeholder="Add a task"]'], type: "text", y: 120 },
    { kind: "button", label: "Add", selectors: ["#add", "form > button"], primary: true, buttonish: true, y: 120 },
    { kind: "link", label: "See pricing", selectors: ['a[href="/pricing.html"]', "a.btn.primary"], primary: true, buttonish: true, y: 400, href: "https://acme.example/pricing.html" }] });

test("pickElements / pageScene: local pages are driven, remote pages are only pointed at", () => {
  assert.deepEqual(pickElements(page(), { local: true }).map((e) => e.label), ["Add a task", "Add"]);
  assert.deepEqual(pickElements(page(), {}).map((e) => e.label), ["Add", "See pricing"]);       // never the nav menu, never an input
  assert.deepEqual(pickElements(page(), { focus: [3, 99] }).map((e) => e.label), ["See pricing"]);
  const local = pageScene(page(), "flow", { lang: "en", local: true });
  assert.equal(local.scene.url, "{{base}}/");
  assert.deepEqual(local.scene.actions.map((a) => Object.keys(a)[0]), ["waitFor", "highlight", "cue", "clear", "click", "type", "click", "pause", "cue", "clear", "scroll", "highlight", "pause"]);
  assert.deepEqual(local.alts[4], ['input[placeholder="Add a task"]']);
  const remote = pageScene(page(), "flow", { lang: "ko", base: true });
  const verbs = remote.scene.actions.map((a) => Object.keys(a)[0]);
  assert.ok(!verbs.includes("click") && !verbs.includes("type") && !verbs.includes("press"));
  assert.ok(verbs.includes("hover"));
  // every cue points at an existing narration line
  for (const s of [local.scene, remote.scene]) for (const a of s.actions) if ("cue" in a) assert.ok(a.cue < s.narration.length);
  assert.match(remote.scene.narration[0], /화면입니다/);
});

test("draftStoryboard: hook → flows → CTA parses as a storyboard (site, repo without pages, ko/en, duration)", () => {
  const site = { kind: "site", url: "https://acme.example/", origin: "https://acme.example", name: "Acme", title: "Acme", tagline: "A tiny to-do app.", pages: [page(), { ...page(), path: "/pricing.html", url: "https://acme.example/pricing.html" }] };
  const d = draftStoryboard(site, { lang: "ko", style: "promo", duration: 30 });
  assert.deepEqual(d.storyboard.scenes.map((s) => s.id), ["hook", "flow", "flow2", "cta"]);
  assert.equal(d.storyboard.length, "30s");
  assert.equal(d.storyboard.baseUrl, "https://acme.example");
  assert.deepEqual(d.storyboard.check.ignoreConsole, [".*"]);
  const sb = normalize(YAML.parse(toYaml(d, { source: "https://acme.example" })), {});
  assert.equal(sb.style, "promo");
  assert.equal(sb.length, 30);
  assert.equal(sb.scenes[1].type, "browser");
  assert.equal(draftStoryboard(site, { duration: 15 }).storyboard.scenes.length, 3);
  // a repo with a CLI and no pages: features card, terminal scene (not run), code scene; routes are reported
  const repo = { kind: "repo", name: "acme-tasks", title: "Acme Tasks", tagline: "A tiny to-do app.", ...parseReadme(README), clis: ["acme"], routes: [{ path: "/board", kind: "router" }],
    dev: { command: "npm run dev" }, repoUrl: "https://github.com/acme/tasks" };
  const r = draftStoryboard(repo, { lang: "en", duration: 60 });
  assert.deepEqual(r.storyboard.scenes.map((s) => s.id), ["hook", "features", "cli", "code", "cta"]);
  assert.deepEqual(r.storyboard.scenes[2].steps.map((s) => [s.cmd, s.run]), [['acme add "Ship it"', false], ["acme sync", false]]);
  assert.ok(r.notes.some((n) => /routes found \(1\): \/board.*--url/.test(n)));
  assert.equal(r.storyboard.scenes.at(-1).subtitle, "github.com/acme/tasks");
  normalize(YAML.parse(toYaml(r, { source: "." })), {});
});

test("applyLlm keeps the storyboard valid: same line counts only, no invented structure", () => {
  const site = { kind: "site", url: "https://acme.example/", origin: "https://acme.example", name: "Acme", title: "Acme", tagline: "A tiny to-do app.", pages: [page()] };
  const d = draftStoryboard(site, { lang: "en" });
  const flowLines = d.storyboard.scenes[1].narration.length, before = [...d.storyboard.scenes[1].narration];
  assert.match(llmPrompt(site, d.storyboard, { lang: "ko", duration: 30 }), /EXACTLY the given number of lines/);
  assert.equal(applyLlm(d, { scenes: { flow: { narration: ["one line too few"] } } }).ok, false);
  assert.deepEqual(d.storyboard.scenes[1].narration, before);
  const r = applyLlm(d, { tagline: "Tasks that never get lost", scenes: { hook: { narration: ["Lost a task again?", "Meet Acme."] },
    flow: { narration: Array.from({ length: flowLines }, (_, i) => `Line ${i}.`), actions: [{ click: "#evil" }], url: "https://evil.example" }, cta: { narration: ["x".repeat(400)], subtitle: "evil.example" } } });
  assert.deepEqual(r, { ok: true, applied: 2 });
  assert.equal(d.storyboard.scenes[0].subtitle, "Tasks that never get lost");
  assert.equal(d.storyboard.scenes[1].narration[0], "Line 0.");
  assert.equal(d.storyboard.scenes[1].url, "{{base}}/");                       // selectors and URLs stay ours
  assert.ok(!JSON.stringify(d.storyboard).includes("evil"));
  assert.match(d.notes[0], /written by Gemini/);
  assert.equal(applyLlm(d, "nope").ok, false);
});

test("repairDraft: next candidate everywhere, then optional + flagged; third-party requests are ignored", () => {
  const site = { kind: "site", url: "https://acme.example/", origin: "https://acme.example", name: "Acme", title: "Acme", tagline: "", pages: [page()] };
  const d = draftStoryboard(site, { lang: "en" });
  const acts = d.storyboard.scenes[1].actions;
  const step = acts.findIndex((a) => a.waitFor === "#h") + 1;
  let r = repairDraft(d, [{ scene: "flow", step, kind: "selector", message: "Timeout" }]);
  assert.equal(r.changed, true);
  assert.equal(acts[step - 1].waitFor, "main > h1");
  assert.equal(acts[step].highlight, "main > h1");                               // the same element in the next step moved too
  r = repairDraft(d, [{ scene: "flow", step, kind: "selector", message: "Timeout" }]);
  assert.equal(acts[step - 1].optional, true);
  assert.match(r.flagged[0], /flow step 1 \(waitFor main > h1\).*optional/);
  r = repairDraft(d, [{ scene: "flow", kind: "request", message: "GET https://stats.tracker.io/c.js failed: net::ERR" }, { scene: "flow", kind: "request", message: "GET https://acme.example/api → HTTP 500" },
    { scene: "flow", kind: "console", message: "noise" }]);
  assert.deepEqual(d.storyboard.check.ignoreRequests, ["stats\\.tracker\\.io"]);
  assert.deepEqual(r.flagged, ["flow: GET https://acme.example/api → HTTP 500"]);
});

test("crawlSite + initFrom on a local static site: stable selectors, passing dry run, repo untouched", async () => {
  const repo = tmp(), out = path.join(tmp(), "demo");
  write(repo, { "README.md": README, "site/index.html": PAGE, "site/about.html": `<html><head><title>About — Acme Tasks</title></head><body><h1 id="a">About us</h1><a href="/index.html">Home</a></body></html>`,
    "site/pricing.html": `<html><head><title>Pricing</title></head><body><h1>Pricing</h1></body></html>` });
  const before = fs.readdirSync(repo).sort();
  const logs = [];
  const r = await initFrom(repo, { dir: out, lang: "ko", duration: 30, log: (m) => logs.push(m), deps: { launchBrowser, serveStatic, preflight, loadStoryboard } });
  assert.equal(r.verified, true, logs.join("\n"));
  assert.deepEqual(r.flagged, []);
  assert.deepEqual(fs.readdirSync(repo).sort(), before);                           // read-only on the source
  const home = r.info.site.pages[0];
  assert.deepEqual(home.headings.map((h) => h.selectors[0]), ["#h", "#stats"]);
  assert.ok(!home.elements.some((e) => /skip to/i.test(e.label)));
  assert.equal(home.elements.find((e) => e.label === "See pricing").selectors[0], 'a[href="/pricing.html"]');
  assert.ok(r.info.site.pages.length >= 2);                                         // followed same-origin links
  const sb = loadStoryboard(r.file, {});
  assert.equal(sb.lang, "ko");
  assert.equal(sb.length, 30);
  assert.deepEqual(sb.scenes.map((s) => s.type), ["card", "browser", "browser", "card"]);
  assert.ok(sb.scenes[1].actions.some((a) => a.verb === "type"));                  // local page: really driven
  assert.equal(sb.serve, path.join(repo, "site"));
  assert.match(fs.readFileSync(r.file, "utf8"), /^# Draft storyboard generated by `dvk init --from/);
  await assert.rejects(initFrom(repo, { dir: out, deps: { launchBrowser, serveStatic, preflight, loadStoryboard } }), /exists \(use --force\)/);
});

test("initFrom repairs a draft whose dry run fails, and flags what it cannot fix", async () => {
  const repo = tmp(), out = path.join(tmp(), "demo");
  write(repo, { "index.html": PAGE });
  let calls = 0;
  const flaky = async (sb) => {   // first dry run: the h1 selector "broke"; later: one step is beyond repair
    calls++;
    const flow = sb.scenes.find((s) => s.id === "flow");
    if (calls === 1) return { ok: false, problems: [{ scene: "flow", step: 1, kind: "selector", message: "Timeout" }] };
    const stuck = flow.actions.findIndex((a) => a.verb === "scroll") + 1;
    if (!flow.actions[stuck - 1].optional) return { ok: false, problems: [{ scene: "flow", step: stuck, kind: "selector", message: "Timeout" }] };
    return { ok: true, problems: [] };
  };
  const logs = [];
  const r = await initFrom(repo, { dir: out, log: (m) => logs.push(m), deps: { launchBrowser, serveStatic, preflight: flaky, loadStoryboard } });
  assert.equal(r.verified, true);
  assert.ok(calls >= 3);
  const flow = r.draft.storyboard.scenes.find((s) => s.id === "flow");
  assert.notEqual(flow.actions[0].waitFor, "#h");                                  // swapped for another candidate
  assert.equal(flow.actions.find((a) => a.scroll).optional, true);
  assert.equal(r.flagged.length, 1);
  assert.match(fs.readFileSync(r.file, "utf8"), /^# ! flow step \d+ \(scroll /m);
  assert.equal(r.info.title, "Acme Tasks");                                        // unnamed repo: named after its page
});

test("refineWithGemini: request shape, and failures reported as {ok: false, why}", async () => {
  const site = { kind: "site", url: "https://acme.example/", origin: "https://acme.example", name: "Acme", title: "Acme", tagline: "A tiny to-do app.", pages: [page()] };
  const d = draftStoryboard(site, { lang: "en" });
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dvk-llm-"));
  const auth = path.join(dir, "auth.json");
  fs.writeFileSync(auth, JSON.stringify({ google: { key: "KEY" } }));
  const saved = process.env.GEMINI_API_KEY;
  delete process.env.GEMINI_API_KEY;
  try {
    assert.deepEqual(await refineWithGemini(site, d, { authFile: path.join(dir, "none.json") }), { ok: false, why: "no Gemini key (GEMINI_API_KEY or google.key in the auth file)" });
    const calls = [];
    const reply = (text) => async (url, init) => { calls.push({ url, init }); return { ok: true, status: 200, json: async () => ({ candidates: [{ content: { parts: [{ text }] } }] }) }; };
    const r = await refineWithGemini(site, d, { lang: "en", duration: 30, authFile: auth, fetchImpl: reply(JSON.stringify({ scenes: { hook: { narration: d.storyboard.scenes[0].narration.map((_, i) => `Hook ${i}.`) } } })) });
    assert.deepEqual(r, { ok: true, applied: 1 });
    assert.equal(d.storyboard.scenes[0].narration[0], "Hook 0.");
    assert.equal(calls[0].url, "https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash-lite:generateContent");
    assert.deepEqual(calls[0].init.headers, { "content-type": "application/json", "x-goog-api-key": "KEY" });
    const body = JSON.parse(calls[0].init.body);
    assert.deepEqual(body.generationConfig, { temperature: 0.5, responseMimeType: "application/json" });
    assert.match(body.contents[0].parts[0].text, /30-second product demo video/);
    assert.deepEqual(await refineWithGemini(site, d, { authFile: auth, fetchImpl: async () => ({ ok: false, status: 429 }) }), { ok: false, why: "gemini HTTP 429" });
    assert.deepEqual(await refineWithGemini(site, d, { authFile: auth, fetchImpl: async () => { throw new Error("socket hang up\nat x"); } }), { ok: false, why: "gemini: socket hang up" });
    assert.deepEqual(await refineWithGemini(site, d, { authFile: auth, fetchImpl: reply("[1]") }), { ok: false, why: "gemini: bad shape" });
    assert.equal((await refineWithGemini(site, d, { authFile: auth, fetchImpl: reply("{not json") })).ok, false);
  } finally { if (saved !== undefined) process.env.GEMINI_API_KEY = saved; }
});
