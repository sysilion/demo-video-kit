// Characterization tests for the pipeline helpers around build(): the static server, URL
// resolution, terminal capture, plan application and the printed tables.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { applyPlan, captureTerminal, outDir, printPlan, printTable, serveStatic, startServers } from "../src/build.mjs";
import { authFilePath } from "../src/gemini.mjs";
import { remapConcat } from "../src/idle.mjs";
import { framesToConcat } from "../src/record.mjs";
import { addShortVariants, readGeminiKey } from "../src/shorten.mjs";
import { has, mapLimit, sh } from "../src/util.mjs";

const tmp = (p = "dvk-pipe-") => fs.mkdtempSync(path.join(os.tmpdir(), p));

test("outDir: <dir>/<name>/<lang>[-style][-Ns], preview- prefix", () => {
  const sb = { lang: "ko", style: "promo", name: "demo", outputs: { dir: "/o" } };
  assert.equal(outDir(sb), path.join("/o", "demo", "ko-promo"));
  assert.equal(outDir(sb, { target: 30 }), path.join("/o", "demo", "ko-promo-30s"));
  assert.equal(outDir({ ...sb, style: undefined }, { preview: true }), path.join("/o", "demo", "preview-ko"));
});

test("serveStatic: files, index.html for directories, content types, 404", async () => {
  const d = tmp();
  fs.mkdirSync(path.join(d, "sub"));
  fs.writeFileSync(path.join(d, "index.html"), "<p>home</p>");
  fs.writeFileSync(path.join(d, "sub", "index.html"), "<p>sub</p>");
  fs.writeFileSync(path.join(d, "a b.json"), "{}");
  fs.writeFileSync(path.join(d, "x.bin"), "x");
  const s = await serveStatic(d);
  try {
    assert.match(s.url, /^http:\/\/127\.0\.0\.1:\d+$/);
    let r = await fetch(`${s.url}/`);
    assert.equal(r.status, 200);
    assert.equal(r.headers.get("content-type"), "text/html; charset=utf-8");
    assert.equal(await r.text(), "<p>home</p>");
    assert.equal(await (await fetch(`${s.url}/sub/?q=1`)).text(), "<p>sub</p>");
    r = await fetch(`${s.url}/a%20b.json`);
    assert.equal(r.headers.get("content-type"), "application/json");
    assert.equal((await fetch(`${s.url}/x.bin`)).headers.get("content-type"), "application/octet-stream");
    r = await fetch(`${s.url}/nope.html`);
    assert.equal(r.status, 404);
    assert.equal(await r.text(), "not found");
  } finally { s.close(); }
});

test("startServers: {{base}} and root-relative URLs resolve against the static server", async () => {
  const d = tmp();
  fs.writeFileSync(path.join(d, "index.html"), "ok");
  const lines = [];
  const srv = await startServers({ serve: d, baseDir: d }, (l) => lines.push(l));
  try {
    assert.match(srv.base, /^http:\/\/127\.0\.0\.1:\d+$/);
    assert.equal(srv.resolveUrl("{{base}}/a"), `${srv.base}/a`);
    assert.equal(srv.resolveUrl("/a?b=1"), `${srv.base}/a?b=1`);
    assert.equal(srv.resolveUrl("https://example.com/x"), "https://example.com/x");
    assert.equal(srv.resolveUrl("//cdn/x"), "//cdn/x");
    assert.match(lines[0], /^ {3}serving .* at http:\/\/127\.0\.0\.1:\d+$/);
  } finally { await srv.close(); }
  // an explicit baseUrl wins; without any base, {{base}} is empty and root-relative stays as it is
  const fixed = await startServers({ baseUrl: "http://app.test", baseDir: d }, () => {});
  assert.equal(fixed.resolveUrl("/p"), "http://app.test/p");
  await fixed.close();
  const none = await startServers({ baseDir: d }, () => {});
  assert.equal(none.resolveUrl("{{base}}/p"), "/p");
  assert.equal(none.resolveUrl("/p"), "/p");
  await none.close();
});

test("captureTerminal: declared output, real runs, masks, maxLines, allowFail", () => {
  const d = tmp();
  const sb = { baseDir: d, mask: ["tok_\\w+"] };
  const scene = { mask: ["secret"], steps: [
    { cmd: "echo hi", output: "one\ntwo  \n" },
    { cmd: "printf", run: true, exec: "printf 'a\\nb\\nc\\nd\\n'", maxLines: 2 },
    { cmd: "show", run: true, exec: "printf '\\033[31mred\\033[0m tok_abc secret'" },
    { cmd: "pwd", run: true },
    { cmd: "bad", run: true, exec: "echo oops >&2; exit 3", allowFail: true },
    { cmd: "none" },
  ] };
  const out = captureTerminal(scene, sb);
  assert.deepEqual(out[0].lines, ["one", "two"]);
  assert.deepEqual(out[1].lines, ["a", "b", "…"]);
  assert.deepEqual(out[2].lines, ["red •••••• ••••••"]);
  assert.equal(out[3].lines[0], fs.realpathSync(d));
  assert.deepEqual(out[4].lines, ["oops"]);
  assert.deepEqual(out[5].lines, []);
  assert.equal(out[1].cmd, "printf", "the step's own fields are kept");
  assert.throws(() => captureTerminal({ steps: [{ cmd: "boom", run: true, exec: "exit 1" }] }, sb), /terminal step failed: boom/);
});

const PLAN = { target: 30, total: 29.4, within: true, tolerance: 0.05, rate: 1.1, holdScale: 0.5, pauseScale: 0.8, transScale: 0.5, notes: ["dropped extra"], dropped: ["extra"],
  scenes: [{ id: "intro", priority: 5, required: true, included: true, variant: "short", narration: 4.2, hold: 0.5, extra: 0.2, duration: 5 },
    { id: "extra", priority: 2, required: false, included: false }] };

test("applyPlan: keeps included scenes, picks the variant, scales rate, pauses and transitions", () => {
  const short = [{ text: "s" }], medium = [{ text: "m" }];
  const scenes = [{ id: "intro", lines: medium, variants: { short, medium }, transition: { type: "fade", duration: 0.4 } },
    { id: "extra", lines: medium, transition: { type: "none", duration: 0 } }];
  const r = applyPlan({ voice: { rate: 1.2, voice: "v" } }, scenes, PLAN);
  assert.equal(r.scenes.length, 1);
  assert.deepEqual(r.scenes[0], { id: "intro", lines: short, variants: { short, medium }, variant: "short", hold: 0.3, pauseScale: 0.8,
    transition: { type: "fade", duration: 0.2 }, plannedExtra: 0.2 });
  assert.equal(r.sb.voice.planRate, 1.1);
  assert.ok(Math.abs(r.sb.voice.rate - 1.32) < 1e-9);
});

test("printPlan and printTable: the tables as they are logged", () => {
  const a = [];
  printPlan(PLAN, (l) => a.push(l));
  assert.deepEqual(a, [
    "\n  plan for 30s → 29.4s ✓ (±5%)  rate ×1.10  holds ×0.50  pauses ×0.80  transitions ×0.50",
    "  scene          prio  variant  narration  hold   duration",
    "  intro             5! short         4.2s   0.5s      5.0s",
    "  extra             2  dropped",
    "  · dropped extra",
    "",
  ]);
  const b = [];
  printTable({ total: 65.25, scenes: [{ id: "intro", type: "card", start: 0, narration: 4.2, actions: 0, duration: 5 }, { id: "demo", type: "browser", start: 61.5, narration: 3, actions: 2.75, duration: 3.75 }] }, (l) => b.push(l));
  assert.deepEqual(b, [
    "\n  scene          type      start   narration  actions  duration",
    "  intro          card      00:00       4.2s     0.0s      5.0s",
    "  demo           browser   01:01       3.0s     2.8s      3.8s",
    "  total                                                  65.3s\n",
  ]);
});

test("readGeminiKey: environment first, then google.key or gemini.key in the auth file", () => {
  const d = tmp();
  const saved = { k: process.env.GEMINI_API_KEY, f: process.env.DVK_AUTH_FILE };
  delete process.env.GEMINI_API_KEY; delete process.env.DVK_AUTH_FILE;
  try {
    const a = path.join(d, "a.json"), b = path.join(d, "b.json"), bad = path.join(d, "bad.json");
    fs.writeFileSync(a, JSON.stringify({ google: { key: "g1" }, gemini: { key: "g2" } }));
    fs.writeFileSync(b, JSON.stringify({ gemini: { key: "g2" } }));
    fs.writeFileSync(bad, "{nope");
    assert.equal(readGeminiKey(a), "g1");
    assert.equal(readGeminiKey(b), "g2");
    assert.equal(readGeminiKey(bad), null);
    assert.equal(readGeminiKey(path.join(d, "missing.json")), null);
    process.env.DVK_AUTH_FILE = b;
    assert.equal(readGeminiKey(), "g2");
    process.env.GEMINI_API_KEY = "env";
    assert.equal(readGeminiKey(a), "env");
  } finally {
    for (const [k, v] of [["GEMINI_API_KEY", saved.k], ["DVK_AUTH_FILE", saved.f]]) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
  }
});

test("addShortVariants: simple trimming, and the Gemini path (request shape, cache, fallback)", async () => {
  const LONG = "Open the board. Second point that goes on.";
  const mk = () => [{ id: "a", lines: [{ text: LONG, say: LONG, caption: LONG }] },
    { id: "b", lines: [{ text: "Short.", say: "Short.", caption: null }] }, { id: "c", lines: [] }];
  const simple = mk();
  await addShortVariants(simple, { mode: "simple" });
  assert.deepEqual(simple[0].variants.short, [{ text: "Open the board.", say: "Open the board.", caption: "Open the board." }]);
  assert.equal(simple[0].variants.medium, simple[0].lines);
  assert.equal(simple[1].variants, undefined, "nothing shorter: no variants");

  const d = tmp();
  const auth = path.join(d, "auth.json");
  fs.writeFileSync(auth, JSON.stringify({ google: { key: "KEY" } }));
  const saved = { k: process.env.GEMINI_API_KEY, fetch: globalThis.fetch };
  delete process.env.GEMINI_API_KEY;
  const calls = [];
  let answer = (texts) => texts.map((t) => `short ${t.length}`);
  globalThis.fetch = async (url, init) => {
    const body = JSON.parse(init.body);
    calls.push({ url, init, body });
    const texts = JSON.parse(body.contents[0].parts[0].text.split("\n\n").pop());
    const out = answer(texts);
    return out === 500 ? { ok: false, status: 500 } : { ok: true, status: 200, json: async () => ({ candidates: [{ content: { parts: [{ text: JSON.stringify(out) }] } }] }) };
  };
  try {
    const cacheDir = path.join(d, "llm"), logs = [];
    const llm = mk();
    await addShortVariants(llm, { mode: "llm", lang: "en", cacheDir, authFile: auth, log: (l) => logs.push(l), pronounce: (t) => t.toUpperCase() });
    assert.equal(calls.length, 2);
    assert.equal(calls[0].url, "https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash-lite:generateContent");
    assert.equal(calls[0].init.method, "POST");
    assert.deepEqual(calls[0].init.headers, { "content-type": "application/json", "x-goog-api-key": "KEY" });
    assert.deepEqual(calls[0].body.generationConfig, { temperature: 0.2, responseMimeType: "application/json" });
    assert.ok(calls[0].init.signal instanceof AbortSignal);
    assert.deepEqual(llm[0].variants.short, [{ text: `short ${LONG.length}`, say: `SHORT ${LONG.length}`, caption: `short ${LONG.length}` }]);
    assert.deepEqual(llm[1].variants.short, [{ text: "short 6", say: "SHORT 6", caption: null }]);
    // cached: no request the second time
    await addShortVariants(mk(), { mode: "llm", lang: "en", cacheDir, authFile: auth });
    assert.equal(calls.length, 2);
    // a bad answer or an HTTP error falls back to simple trimming, with a note
    answer = () => ["one", "too many"];
    const bad = mk();
    await addShortVariants(bad, { mode: "llm", lang: "ko", cacheDir, authFile: auth, log: (l) => logs.push(l) });
    assert.equal(bad[0].variants.short[0].text, "Open the board.");
    answer = () => 500;
    await addShortVariants(mk(), { mode: "llm", lang: "ja", cacheDir, authFile: auth, log: (l) => logs.push(l) });
    assert.deepEqual(logs, ["   ! a: LLM shortening failed (gemini: bad shape); using simple", "   ! b: LLM shortening failed (gemini: bad shape); using simple",
      "   ! a: LLM shortening failed (gemini HTTP 500); using simple", "   ! b: LLM shortening failed (gemini HTTP 500); using simple"]);
    // no key: a note, then simple trimming
    const nokey = [];
    await addShortVariants(mk(), { mode: "llm", cacheDir, authFile: path.join(d, "none.json"), log: (l) => nokey.push(l) });
    assert.deepEqual(nokey, ["   ! no Gemini key found (google.key in auth file or GEMINI_API_KEY); using simple shortening"]);
  } finally {
    globalThis.fetch = saved.fetch;
    if (saved.k !== undefined) process.env.GEMINI_API_KEY = saved.k;
  }
});

test("serveStatic: stays inside its directory, and survives a malformed URL", async () => {
  const d = tmp();
  fs.mkdirSync(path.join(d, "site"));
  fs.mkdirSync(path.join(d, "site-private"));
  fs.writeFileSync(path.join(d, "site", "index.html"), "home");
  fs.writeFileSync(path.join(d, "site-private", "key.txt"), "secret");
  fs.writeFileSync(path.join(d, "top.txt"), "secret");
  const s = await serveStatic(path.join(d, "site"));
  try {
    // an encoded slash survives URL normalization; a sibling folder sharing the name prefix must not be reachable
    let r = await fetch(`${s.url}/..%2fsite-private/key.txt`);
    assert.equal(r.status, 403);
    assert.notEqual(await r.text(), "secret");
    assert.equal((await fetch(`${s.url}/..%2ftop.txt`)).status, 403);
    assert.equal((await fetch(`${s.url}/%zz`)).status, 400);
    assert.equal(await (await fetch(`${s.url}/`)).text(), "home", "still serving after the bad requests");
  } finally { s.close(); }
});

test("readGeminiKey: the default file is in the dvk config folder", () => {
  const d = tmp(), saved = {};
  for (const k of ["GEMINI_API_KEY", "DVK_AUTH_FILE", "XDG_CONFIG_HOME"]) { saved[k] = process.env[k]; delete process.env[k]; }
  try {
    assert.equal(authFilePath(), path.join(os.homedir(), ".config", "dvk", "auth.json"));
    process.env.XDG_CONFIG_HOME = d;
    fs.mkdirSync(path.join(d, "dvk"));
    fs.writeFileSync(path.join(d, "dvk", "auth.json"), JSON.stringify({ google: { key: "g" } }));
    assert.equal(readGeminiKey(), "g");
  } finally { for (const [k, v] of Object.entries(saved)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; } }
});

test("mapLimit: keeps order, never runs more than the limit, starts nothing after a failure", async () => {
  let now = 0, most = 0;
  const out = await mapLimit([5, 1, 4, 2, 3], 2, async (x, i) => { most = Math.max(most, ++now); await new Promise((r) => setTimeout(r, x)); now--; return `${i}:${x}`; });
  assert.deepEqual(out, ["0:5", "1:1", "2:4", "3:2", "4:3"]);
  assert.equal(most, 2);
  const seen = [];
  await assert.rejects(mapLimit([1, 2, 3, 4], 1, async (x) => { seen.push(x); if (x === 2) throw new Error("no"); }), /no/);
  assert.deepEqual(seen, [1, 2]);
});

test("ffconcat lists: a quote in the path survives", { skip: !has("ffmpeg") }, async () => {
  const d = path.join(tmp(), "Bob's demos");
  fs.mkdirSync(d);
  const f = path.join(d, "f0.jpg"), list = path.join(d, "l.ffconcat");
  sh("ffmpeg", ["-y", "-v", "error", "-f", "lavfi", "-i", "color=red:s=64x64", "-frames:v", "1", f]);
  for (const text of [framesToConcat([{ t: 0, f }], 0, 1), remapConcat([{ t: 0, f }], 1, (t) => t)]) {
    fs.writeFileSync(list, text);
    sh("ffmpeg", ["-v", "error", "-f", "concat", "-safe", "0", "-i", list, "-f", "null", "-"]);
  }
});
