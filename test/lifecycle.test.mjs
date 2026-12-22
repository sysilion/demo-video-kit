// Services, teardown and recorder loops are cleaned up when a build fails or is stopped from outside.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { build, captureTerminal, preflight, startServers } from "../src/build.mjs";
import { launchBrowser, recordScene } from "../src/record.mjs";
import { review } from "../src/review.mjs";
import { normalize } from "../src/storyboard.mjs";
import { has } from "../src/util.mjs";

const DVK = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "bin", "dvk.mjs");
const up = (port) => fetch(`http://127.0.0.1:${port}/`).then(() => true, () => false);

// A project with a background service and a teardown that leaves a mark.
function project({ setup = [], actions = [] } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dvk-life-"));
  const port = 20000 + Math.floor(Math.random() * 20000);
  fs.mkdirSync(path.join(dir, "site"));
  fs.writeFileSync(path.join(dir, "site", "index.html"), "<h1>hi</h1>");
  const raw = { title: "T", serve: "./site", outputs: { dir: "out" }, scenes: [{ id: "a", url: "{{base}}/", actions }],
    setup: [{ start: `node -e "require('http').createServer((q,r)=>r.end('x')).listen(${port})"`, wait: `http://127.0.0.1:${port}/`, timeout: 20 }, ...setup],
    teardown: ["sleep 0.5 && echo done > torn-down"] };
  fs.writeFileSync(path.join(dir, "storyboard.json"), JSON.stringify(raw));
  return { dir, port, raw, tornDown: () => fs.existsSync(path.join(dir, "torn-down")) };
}

for (const [name, go] of [
  ["build", (sb, deps) => build(sb, { log: () => {}, deps, cache: false })],
  ["preflight", (sb, deps) => preflight(sb, { log: () => {}, deps })],
  ["review", (sb, deps) => review(sb, { dir: path.join(sb.baseDir, "review"), log: () => {}, startServers, captureTerminal, deps })],
]) {
  test(`${name}: a browser that does not start leaves no service behind`, { skip: !has("ffmpeg") }, async () => {
    const p = project();
    let wasUp = false;
    const deps = { launchBrowser: async () => { wasUp = await up(p.port); throw new Error("no chromium"); } };
    await assert.rejects(go(normalize(p.raw, { baseDir: p.dir }), deps), /no chromium/);
    assert.ok(wasUp, "the service was running");
    assert.equal(await up(p.port), false, "service stopped");
    assert.ok(p.tornDown(), "teardown ran");
  });
}

for (const [where, signal, code, args, opts, ready] of [
  ["during setup", "SIGINT", 130, ["check", "--dry-run"], { setup: [{ run: "sleep 4; echo late > late" }] }, /setup: sleep 4/],
  ["during a recording", "SIGTERM", 143, ["preview", "a"], { actions: [{ pause: 30 }] }, /3\/6 recording/],
]) {
  test(`${signal} ${where}: services stop, teardown runs, exit code ${code}`, { skip: !has("ffmpeg") }, async () => {
    const p = project(opts);
    const c = spawn(process.execPath, [DVK, ...args], { cwd: p.dir, env: { ...process.env, DVK_TTS: "mock" } });
    let out = "";
    const closed = new Promise((r) => c.on("close", (code) => r(code)));
    await new Promise((resolve, reject) => {
      const on = (d) => { out += d; if (ready.test(out)) resolve(); };
      c.stdout.on("data", on); c.stderr.on("data", on);
      closed.then(() => reject(new Error(`exited early: ${out}`)));
    });
    await new Promise((r) => setTimeout(r, 1000));
    assert.ok(await up(p.port), "the service is running");
    c.kill(signal);
    c.kill(signal);   // npx passes a Ctrl+C on: the same signal twice is one
    assert.equal(await closed, code, out);
    assert.equal(await up(p.port), false, "service stopped");
    assert.ok(p.tornDown(), "teardown ran to its end");
    if (opts.setup) { await new Promise((r) => setTimeout(r, 3500)); assert.ok(!fs.existsSync(path.join(p.dir, "late")), "the setup command was stopped too"); }
  });
}

test("recordScene: a failing action closes the page and stops the sampler; the browser stays usable", async () => {
  const p = project();
  const browser = await launchBrowser();
  let ctx;
  const spy = { newContext: async (o) => (ctx = await browser.newContext(o)) };
  try {
    const sb = normalize({ ...p.raw, scenes: [{ id: "a", url: "data:text/html,<h1>hi</h1>", lowerThird: { title: "T", at: 0.1 }, actions: [{ eval: "(() => { throw new Error('boom') })()" }] }] }, { baseDir: p.dir });
    await assert.rejects(recordScene(spy, sb.scenes[0], sb, { cues: [], audio: 0, dir: path.join(p.dir, "rec"), resolveUrl: (u) => u, warn: () => {} }), /boom/);
    assert.equal(browser.contexts().length, 0, "context closed");
    await assert.rejects(ctx.newPage());
  } finally { await browser.close(); }
  await new Promise((r) => setTimeout(r, 300));   // an unhandled rejection of the lower third would fail this test
});
