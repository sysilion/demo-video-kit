import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { estimateTimeline, keyActionIndex, review } from "../src/review.mjs";
import { normalize } from "../src/storyboard.mjs";
import { captureTerminal, startServers } from "../src/build.mjs";

test("keyActionIndex: explicit key, else ~60% through real actions", () => {
  const A = (...v) => v.map((verb) => ({ verb }));
  assert.equal(keyActionIndex([{ verb: "click" }, { verb: "zoom", key: true }, { verb: "click" }]), 1);
  assert.equal(keyActionIndex(A("click", "type", "click", "cue", "highlight", "pause", "clear", "unzoom")), 2);
  assert.equal(keyActionIndex([]), -1);
});

test("estimateTimeline without TTS is deterministic", async () => {
  const sb = normalize({ scenes: [{ title: "a", narration: "Hello there." }, { title: "b", narration: "Bye.", transition: "none" }] }, { baseDir: "." });
  const e = await estimateTimeline(sb, sb.scenes, { tts: false });
  assert.equal(e.scenes.length, 2);
  assert.equal(e.scenes[0].start, 0);
  assert.equal(e.scenes[1].start, 1.5, "2s scene minus a 0.5s fade");
  assert.ok(Math.abs(e.total - (e.scenes[1].start + e.scenes[1].duration)) < 1e-6);
});

test("review renders a contact sheet with safe-zone mock-ups (headless Chromium)", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dvk-rv-"));
  fs.mkdirSync(path.join(dir, "site"));
  fs.writeFileSync(path.join(dir, "site", "index.html"), `<h1 id="t">Hello</h1><button id="b">Go</button>`);
  const sb = normalize({
    serve: "./site", voice: { backend: "say" }, outputs: { formats: ["16x9", "9x16"] },
    scenes: [
      { id: "intro", title: "Review me", narration: [{ text: "Hi.", say: "Hi." }] },
      { id: "page", url: "{{base}}/index.html", actions: [{ click: "#b" }, { highlight: "#t" }, { click: "#missing" }] },
      { id: "term", steps: [{ cmd: "echo hi", output: "hi" }] },
    ],
    check: { preflightTimeout: 1 },
  }, { baseDir: dir });
  const out = path.join(dir, "review");
  const r = await review(sb, { dir: out, log: () => {}, startServers, captureTerminal });
  assert.equal(r.sheets.length, 1);
  assert.ok(fs.statSync(r.sheets[0]).size > 20000);
  for (const id of ["intro", "page", "term"]) for (const k of ["in", "key", "out"]) assert.ok(fs.existsSync(path.join(out, `${id}-${k}.jpg`)), `${id}-${k}`);
  assert.ok(r.problems.some((p) => p.scene === "page" && /missing|Timeout/i.test(p.message)), JSON.stringify(r.problems));
  assert.match(fs.readFileSync(path.join(out, "review-1.html"), "utf8"), /class="zone"/);
});
