import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { normalizeSteps, runSetup } from "../src/setup.mjs";
import { normalize } from "../src/storyboard.mjs";

test("setup: run, creates-skip, start+health, http seed, teardown", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dvk-setup-"));
  const port = 20000 + Math.floor(Math.random() * 20000);
  const server = `node -e "let n=0;require('http').createServer((q,r)=>{if(q.method==='POST')n++;r.end(String(n))}).listen(${port})"`;
  const steps = normalizeSteps([
    { run: "echo made > made.txt" },
    { run: "echo again > made.txt", creates: "made.txt" },
    { start: server, wait: `http://127.0.0.1:${port}/`, timeout: 10 },
    { http: { url: `http://127.0.0.1:${port}/seed`, json: { a: 1 } } },
  ], "setup", (p) => path.resolve(dir, p));
  const teardown = normalizeSteps(["rm made.txt"], "teardown", (p) => path.resolve(dir, p));
  const s = await runSetup(steps, teardown, { cwd: dir, log: () => {} });
  assert.equal(fs.readFileSync(path.join(dir, "made.txt"), "utf8").trim(), "made", "creates: skipped the second run");
  assert.equal(await (await fetch(`http://127.0.0.1:${port}/`)).text(), "1", "seed request reached the service");
  await s.close();
  assert.ok(!fs.existsSync(path.join(dir, "made.txt")), "teardown ran");
  await assert.rejects(fetch(`http://127.0.0.1:${port}/`), "service stopped");
});

test("setup: failures are reported and services cleaned up", async () => {
  const steps = normalizeSteps([{ run: "exit 3" }], "setup", (p) => p);
  await assert.rejects(runSetup(steps, [], { cwd: os.tmpdir(), log: () => {} }), /setup failed/);
  const bad = normalizeSteps([{ start: "sleep 30", wait: "http://127.0.0.1:1/", timeout: 1 }], "setup", (p) => p);
  await assert.rejects(runSetup(bad, [], { cwd: os.tmpdir(), log: () => {} }), /timed out/);
  assert.throws(() => normalizeSteps([{ run: "a", start: "b" }], "setup", (p) => p), /exactly one/);
});

test("storyboard: setup/teardown/env/cookies normalize", () => {
  const sb = normalize({ setup: ["make seed", { start: "srv", wait: "http://x/health", cwd: "app" }], teardown: ["rm -rf tmp"],
    env: { A: "1" }, cookies: [{ name: "c", value: "v", url: "{{base}}" }], scenes: [{ title: "x" }] }, { baseDir: "/base" });
  assert.deepEqual(sb.setup.map((s) => s.kind), ["run", "start"]);
  assert.equal(sb.setup[1].cwd, "/base/app");
  assert.equal(sb.teardown[0].run, "rm -rf tmp");
  assert.equal(sb.env.A, "1");
  assert.equal(sb.cookies[0].name, "c");
});
