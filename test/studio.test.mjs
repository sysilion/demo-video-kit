import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import YAML from "yaml";
import { applySceneEdit, narrationPath, quickEstimate, studio } from "../src/studio.mjs";
import { loadStoryboard } from "../src/storyboard.mjs";
import { build } from "../src/build.mjs";
import { launchBrowser } from "../src/record.mjs";
import { has } from "../src/util.mjs";

const SRC = `# demo storyboard
title: Studio demo
lang: en
languages: [en, ko]
scenes:
  - id: intro            # the opener
    title: Hello
    narration:           # variants for the planner
      short:
        en: Hi.
        ko: 안녕.
      medium:
        en: Hello there. Welcome to the demo.   # the line people hear first
        ko: 안녕하세요. 데모에 오신 걸 환영합니다.
  - id: list
    title: Steps
    narration:
      - First, open the app.   # keep it short
      - Then press the button.
  - id: end
    title: Bye
    style: dev
    duration: 4
    narration: That is all.
`;

test("narrationPath walks language maps and variants; applySceneEdit keeps comments and structure", () => {
  const doc = YAML.parseDocument(SRC);
  const raw = doc.toJS();
  assert.deepEqual(narrationPath(raw, 0, "ko", ["en", "ko"]), { path: ["scenes", 0, "narration", "medium", "ko"], value: "안녕하세요. 데모에 오신 걸 환영합니다.", variant: "medium" });
  assert.deepEqual(narrationPath(raw, 1, "en", ["en", "ko"]).path, ["scenes", 1, "narration"]);

  applySceneEdit(doc, 0, { narration: ["Hello again.", "Welcome back."] }, "en");
  applySceneEdit(doc, 1, { narration: ["First, launch the app.", "Then press the big button."], style: "promo", duration: 6.5 }, "en");
  applySceneEdit(doc, 2, { narration: ["That is everything."], style: null, duration: null }, "en");
  const out = doc.toString({ lineWidth: 0 });
  for (const c of ["# demo storyboard", "# the opener", "# variants for the planner", "# the line people hear first", "# keep it short"]) assert.ok(out.includes(c), `comment lost: ${c}`);
  const j = YAML.parse(out);
  assert.equal(j.scenes[0].narration.medium.en, "Hello again. Welcome back.", "a paragraph stays a paragraph");
  assert.equal(j.scenes[0].narration.medium.ko, "안녕하세요. 데모에 오신 걸 환영합니다.", "other languages are untouched");
  assert.equal(j.scenes[0].narration.short.en, "Hi.");
  assert.deepEqual(j.scenes[1].narration, ["First, launch the app.", "Then press the big button."]);
  assert.deepEqual([j.scenes[1].style, j.scenes[1].duration], ["promo", 6.5]);
  assert.ok(!("style" in j.scenes[2]) && !("duration" in j.scenes[2]));
  assert.equal(j.scenes[2].narration, "That is everything.");
  // a list that changes length is rewritten as a list
  applySceneEdit(doc, 1, { narration: ["One.", "Two.", "Three."] }, "en");
  assert.deepEqual(YAML.parse(doc.toString()).scenes[1].narration, ["One.", "Two.", "Three."]);
  assert.throws(() => applySceneEdit(doc, 9, { style: "x" }, "en"), /no scene #10/);
});

const get = (url, headers = {}) => new Promise((resolve, reject) => {
  const u = new URL(url);
  http.get({ host: u.hostname, port: u.port, path: u.pathname + u.search, headers }, (res) => { let b = ""; res.on("data", (d) => (b += d)); res.on("end", () => resolve({ status: res.statusCode, headers: res.headers, body: b })); }).on("error", reject);
});

test("dvk studio: timeline, player, live plan, save to YAML, re-render from the cache, QA jump; local requests only", { skip: !has("ffmpeg"), timeout: 240000 }, async () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), "dvk-studio-"));
  const file = path.join(d, "storyboard.yaml");
  fs.writeFileSync(file, `# studio test\ntitle: Studio demo\nlang: en\nvoice: { backend: mock }\nvideo: { width: 320, height: 180, fps: 15 }\ncheck: { ocr: false }\n` +
    `qa: { cps: { default: { warn: 4, max: 90 } } }   # so the report has something to show\noutputs: { formats: [16x9], gif: false, thumbnail: false, timeline: false }\n` +
    `scenes:\n  - id: intro   # the opener\n    title: Hello\n    narration: This is the first scene of the demo.\n  - id: end\n    title: Bye\n    narration:\n      - And this is the last one.   # closing line\n`);
  await build(loadStoryboard(file), { check: false, log: () => {} });   // the same settings the studio renders with, so its cache applies
  const st = await studio(file, { port: 0, log: () => {} });
  const browser = await launchBrowser();
  try {
    // --- only our own page may talk to the server
    assert.equal((await get(st.url + "api/state", { host: "evil.example" })).status, 403);
    assert.equal((await get(st.url + "api/state", { origin: "http://evil.example" })).status, 403);
    assert.equal((await get(st.url + "media/..%2F..%2Fstoryboard.yaml")).status, 404);
    const state = JSON.parse((await get(st.url + "api/state")).body);
    assert.equal(state.scenes.length, 2);
    assert.ok(state.build.video && state.qa.issues.length >= 1);
    const range = await get(st.url + state.build.video.slice(1), { range: "bytes=0-99" });
    assert.equal(range.status, 206);
    assert.equal(range.headers["content-range"].split("/")[0], "bytes 0-99");

    // --- the page
    const page = await browser.newPage({ viewport: { width: 1200, height: 900 } });
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.goto(st.url);
    await page.waitForSelector("#timeline .scene");
    assert.equal(await page.locator("#timeline .scene").count(), 2);
    assert.match(await page.locator("#total").textContent(), /s built/);
    assert.match(await page.locator("#qa-score").textContent(), /QA \d+\/100/);
    await page.waitForFunction(() => document.querySelector("#timeline img")?.naturalWidth > 0);          // thumbnails load
    // the player points at the last build; where the browser can decode H.264 (not every Chromium build can) it really plays
    assert.match(await page.locator("#video").getAttribute("data-src"), /^\/media\/Studio-demo\.mp4|^\/media\/studio-demo\.mp4/);
    const canPlay = await page.evaluate(() => document.createElement("video").canPlayType('video/mp4; codecs="avc1.42E01E"') !== "");
    const full = state.build.total;
    if (canPlay) {
      await page.waitForFunction(() => document.getElementById("video").readyState >= 1);
      assert.ok(Math.abs((await page.evaluate(() => document.getElementById("video").duration)) - full) < 0.3);
    }

    // per-scene clip
    await page.locator('#timeline .scene[data-id="end"]').click();
    await page.locator("#show-clip").click();
    await page.waitForFunction(() => /seg-end\.mp4/.test(document.getElementById("video").dataset.src));
    if (canPlay) await page.waitForFunction((d) => { const v = document.getElementById("video"); return v.readyState >= 1 && v.duration < d - 0.5; }, full);
    await page.locator("#show-full").click();

    // QA issue → the player jumps to its timestamp
    const t = Number(await page.locator("#qa .issue").last().getAttribute("data-t"));
    await page.locator("#qa .issue").last().click();
    await page.waitForFunction(() => /studio-demo\.mp4/i.test(document.getElementById("video").dataset.src));
    if (canPlay) await page.waitForFunction((t) => Math.abs(document.getElementById("video").currentTime - t) < 0.3, t);

    // edit: live plan preview, then save in place
    assert.equal(await page.locator("#narration").inputValue(), "And this is the last one.");
    assert.ok(await page.locator("#save").isDisabled());
    await page.locator("#narration").fill("And this is the very last scene of this demo, with a much longer closing line than before.");
    await page.waitForFunction(() => /scene .*\(\+\d/.test(document.getElementById("plan").textContent));
    assert.match(await page.locator("#plan").textContent(), /video \d+\.\ds/);
    await page.locator("#save").click();
    await page.waitForFunction(() => document.getElementById("status").textContent === "saved");
    const text = fs.readFileSync(file, "utf8");
    assert.match(text, /- And this is the very last scene of this demo, with a much longer closing line than before\./);
    for (const c of ["# studio test", "# the opener", "# so the report has something to show", "# closing line"]) assert.ok(text.includes(c), `comment lost: ${c}`);
    await page.waitForFunction(() => !document.getElementById("stale").hidden);

    // re-render: only the edited scene is recorded again
    await page.locator("#rerender").click();
    await page.waitForFunction(() => /^rendered: re-recorded end, reused intro/.test(document.getElementById("status").textContent), null, { timeout: 120000 });
    await page.waitForFunction(() => document.getElementById("stale").hidden);
    const after = JSON.parse((await get(st.url + "api/state")).body);
    assert.ok(after.build.total > state.build.total + 1, `${after.build.total} vs ${state.build.total}`);
    // an edit that would break the storyboard is refused and the file stays as it is
    const bad = await page.evaluate(async () => (await fetch("/api/scene/0", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ style: "no-such-style" }) })).status);
    assert.equal(bad, 400);
    assert.ok(!fs.readFileSync(file, "utf8").includes("no-such-style"));
    assert.deepEqual(errors, []);
    assert.ok(quickEstimate(loadStoryboard(file)).total > 5);
  } finally { await browser.close(); await st.close(); }
});
