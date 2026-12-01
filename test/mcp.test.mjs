import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { handle, TOOLS } from "../src/mcp.mjs";
import { has } from "../src/util.mjs";

const BIN = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "bin", "dvk.mjs");

// A minimal MCP client: spawns `dvk mcp`, speaks newline-delimited JSON-RPC over stdio.
class Client {
  constructor(env = {}) {
    this.p = spawn(process.execPath, [BIN, "mcp"], { stdio: ["pipe", "pipe", "pipe"], env: { ...process.env, ...env } });
    this.next = 1; this.waiting = new Map(); this.notes = []; this.raw = []; this.buf = ""; this.stderr = "";
    this.p.stderr.on("data", (d) => (this.stderr += d));
    this.p.stdout.on("data", (d) => {
      this.buf += d;
      for (let i; (i = this.buf.indexOf("\n")) >= 0;) {
        const line = this.buf.slice(0, i); this.buf = this.buf.slice(i + 1);
        this.raw.push(line);
        const m = JSON.parse(line);   // every stdout line must be a protocol message
        if (m.id !== undefined && this.waiting.has(m.id)) { this.waiting.get(m.id)(m); this.waiting.delete(m.id); } else this.notes.push(m);
      }
    });
  }
  request(method, params) { const id = this.next++; this.p.stdin.write(JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n"); return new Promise((res) => this.waiting.set(id, res)); }
  notify(method, params) { this.p.stdin.write(JSON.stringify({ jsonrpc: "2.0", method, params }) + "\n"); }
  async call(name, args, meta) { const r = await this.request("tools/call", { name, arguments: args, ...(meta ? { _meta: meta } : {}) }); return r.result; }
  close() { this.p.stdin.end(); return new Promise((res) => this.p.on("close", res)); }
}

test("protocol: initialize, ping, tools/list, unknown methods (in-process)", async () => {
  const out = [];
  const send = (m) => out.push(m);
  await handle({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-03-26", capabilities: {}, clientInfo: { name: "t", version: "0" } } }, send);
  assert.equal(out[0].result.protocolVersion, "2025-03-26");
  assert.equal(out[0].result.serverInfo.name, "dvk");
  assert.ok(out[0].result.capabilities.tools);
  await handle({ jsonrpc: "2.0", id: 2, method: "initialize", params: { protocolVersion: "1999-01-01" } }, send);
  assert.equal(out[1].result.protocolVersion, "2025-06-18", "an unknown version gets the server's latest");
  await handle({ jsonrpc: "2.0", method: "notifications/initialized" }, send);
  assert.equal(out.length, 2, "notifications are not answered");
  await handle({ jsonrpc: "2.0", id: 3, method: "ping" }, send);
  assert.deepEqual(out[2].result, {});
  await handle({ jsonrpc: "2.0", id: 4, method: "tools/list" }, send);
  assert.deepEqual(out[3].result.tools.map((t) => t.name).sort(), ["build", "check", "init_from", "list_styles", "plan", "qa", "review", "translate"]);
  for (const t of TOOLS) { assert.equal(t.inputSchema.type, "object"); assert.ok(t.description.length > 30); }
  await handle({ jsonrpc: "2.0", id: 5, method: "resources/list" }, send);
  assert.equal(out[4].error.code, -32601);
  await handle({ jsonrpc: "2.0", id: 6, method: "tools/call", params: { name: "nope", arguments: {} } }, send);
  assert.equal(out[5].error.code, -32602);
});

test("dvk mcp over stdio: list styles, plan, translate errors, build, then qa of that build", { skip: !has("ffmpeg"), timeout: 180000 }, async () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), "dvk-mcp-"));
  const sbFile = path.join(d, "storyboard.yaml");
  fs.writeFileSync(sbFile, `title: MCP demo\nlang: en\nvoice: { backend: mock }\nvideo: { width: 320, height: 180, fps: 15 }\ncheck: { ocr: false }\noutputs: { formats: [16x9], gif: false, thumbnail: false, timeline: false }\n` +
    `scenes:\n  - id: a\n    title: Hello\n    narration: This is the first scene of the demo.\n  - id: b\n    title: Bye\n    narration: And this is the last one.\n`);
  const c = new Client({ DVK_AUTH_FILE: path.join(d, "no-auth.json"), GEMINI_API_KEY: "" });
  try {
    const init = await c.request("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "harness", version: "1" } });
    assert.equal(init.result.serverInfo.name, "dvk");
    c.notify("notifications/initialized");
    assert.equal((await c.request("tools/list")).result.tools.length, 8);

    const styles = await c.call("list_styles", {});
    assert.ok(styles.structuredContent.styles.some((s) => s.name === "clean"));
    assert.match(styles.content[0].text, /built-in styles/);

    const est = await c.call("plan", { storyboard: sbFile });
    assert.equal(est.isError, false);
    assert.equal(est.structuredContent.scenes.length, 2);
    const plan = await c.call("plan", { storyboard: sbFile, duration: 8 });
    assert.equal(plan.structuredContent.target, 8);
    assert.match(plan.content[0].text, /^plan for 8s/);

    const noKey = await c.call("translate", { storyboard: sbFile, to: ["ja"], dryRun: true });
    assert.equal(noKey.isError, true);
    assert.match(noKey.content[0].text, /needs a Gemini key/);
    const noBuild = await c.call("qa", { storyboard: sbFile });
    assert.equal(noBuild.isError, true);
    assert.match(noBuild.content[0].text, /run dvk build first/);
    const missing = await c.call("plan", { storyboard: path.join(d, "nope.yaml") });
    assert.match(missing.content[0].text, /storyboard not found/);

    // a ping is answered while the build runs; the build reports progress when asked to
    const building = c.call("build", { storyboard: sbFile, fast: true }, { progressToken: "b1" });
    const pong = await c.request("ping");
    assert.deepEqual(pong.result, {});
    const built = await building;
    assert.equal(built.isError, false, built.content[0].text);
    const b = built.structuredContent;
    assert.ok(path.isAbsolute(b.video) && fs.existsSync(b.video), b.video);
    assert.equal(b.scenes.length, 2);
    assert.ok(b.qa.score >= 0);
    assert.ok(c.notes.filter((n) => n.method === "notifications/progress" && n.params.progressToken === "b1").length >= 5);

    const qa = await c.call("qa", { storyboard: sbFile });
    assert.equal(qa.isError, false);
    assert.equal(qa.structuredContent.score, b.qa.score);
    assert.ok(fs.existsSync(qa.structuredContent.files.markdown));
    const chk = await c.call("check", { storyboard: sbFile, ocr: false });
    assert.equal(chk.structuredContent.ok, true);
  } finally { await c.close(); }
  assert.ok(c.raw.length > 10 && /dvk build: MCP demo/.test(c.stderr), "build logs go to stderr, stdout carries only JSON-RPC");
});
