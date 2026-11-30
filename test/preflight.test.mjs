import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { normalize } from "../src/storyboard.mjs";
import { preflight } from "../src/build.mjs";

// Real headless Chromium against a local static page; takes a few seconds.
test("preflight reports scene, step and selector for missing elements, bad navigations and console errors", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dvk-pf-"));
  fs.mkdirSync(path.join(dir, "site"));
  fs.writeFileSync(path.join(dir, "site", "index.html"),
    `<button id="ok">ok</button><input id="q"><script>document.getElementById("ok").onclick=()=>console.error("boom from click")</script>`);
  const sb = normalize({
    serve: "./site",
    scenes: [
      { id: "good", url: "{{base}}/index.html", actions: [{ click: "#q" }, { type: "hi" }, { highlight: "#q" }, { pause: 5 }, { cue: 2 }] },
      { id: "missing", url: "{{base}}/index.html", actions: [{ click: "#q" }, { click: "#nope" }] },
      { id: "markmiss", url: "{{base}}/index.html", actions: [{ zoom: ".gone" }] },
      { id: "optional", url: "{{base}}/index.html", actions: [{ click: "#nope", optional: true }] },
      { id: "nav", url: "{{base}}/missing.html", actions: [] },
      { id: "console", url: "{{base}}/index.html", actions: [{ click: "#ok" }] },
    ],
    check: { preflightTimeout: 1.5 },
  }, { baseDir: dir });
  const t0 = Date.now();
  const r = await preflight(sb, { log: () => {} });
  assert.ok(Date.now() - t0 < 30000, "fast: no pauses or cue waits");
  const by = (id) => r.problems.filter((p) => p.scene === id);
  assert.equal(by("good").length, 0, JSON.stringify(by("good")));
  assert.equal(by("optional").length, 0);
  assert.deepEqual(by("missing").map((p) => [p.step, p.verb, p.selector, p.kind]), [[2, "click", "#nope", "selector"]]);
  assert.equal(by("markmiss")[0].selector, ".gone");
  assert.ok(by("nav").some((p) => /404/.test(p.message)));
  assert.ok(by("console").some((p) => p.kind === "console" && /boom/.test(p.message)));
  assert.equal(r.ok, false);
});
