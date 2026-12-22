import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { appFingerprint, cacheConfig, cacheInfo, cleanCache, fingerprintPath, markPreflight, preflightKey, preflightPassed,
  SceneCache, sceneCacheable, sceneKey } from "../src/cache.mjs";
import { normalize } from "../src/storyboard.mjs";
import { build } from "../src/build.mjs";
import { has } from "../src/util.mjs";

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "dvk-cache-"));
const sbOf = (dir, extra = {}) => normalize({ title: "Cache demo", serve: "./site", check: { ocr: false },
  outputs: { formats: ["16x9"], gif: false, thumbnail: false }, video: { width: 480, height: 270, fps: 15 },
  scenes: [{ id: "a", title: "One" }, { id: "b", title: "Two" }, { id: "web", url: "{{base}}/index.html", actions: [{ waitFor: "h1" }] }], ...extra }, { baseDir: dir });
function site(dir, html = "<h1>Hello</h1>") {
  fs.mkdirSync(path.join(dir, "site"), { recursive: true });
  fs.writeFileSync(path.join(dir, "site", "index.html"), html);
}

test("fingerprintPath follows content, not timestamps", () => {
  const d = tmp(); site(d);
  const a = fingerprintPath(path.join(d, "site"));
  const now = new Date(Date.now() + 5000);
  fs.utimesSync(path.join(d, "site", "index.html"), now, now);
  assert.equal(fingerprintPath(path.join(d, "site")), a);
  fs.writeFileSync(path.join(d, "site", "index.html"), "<h1>Changed</h1>");
  assert.notEqual(fingerprintPath(path.join(d, "site")), a);
  assert.equal(fingerprintPath(path.join(d, "nope")), "missing");
});

test("sceneKey: stable for equal inputs, changes with scene, style, narration, terminal output and app", () => {
  const d = tmp(); site(d);
  const sb = sbOf(d);
  const wav = path.join(d, "l.wav"); fs.writeFileSync(wav, "audio-1");
  const base = { cues: [{ start: 0.4, end: 1.4, wav }], audio: 1.4, app: appFingerprint(sb) };
  const k = (scene = sb.scenes[0], s = sb, o = {}) => sceneKey(scene, s, { ...base, ...o });
  assert.equal(k(), k());
  assert.equal(k(), k({ ...sb.scenes[0], index: 7, variants: { short: [] } }));          // position and unused variants do not matter
  assert.notEqual(k(), k({ ...sb.scenes[0], title: "Other" }));
  assert.notEqual(k(), k(sb.scenes[0], { ...sb, theme: { ...sb.theme, accent: "#f00" } }));
  assert.notEqual(k(), k(sb.scenes[0], sb, { cues: [{ start: 0.4, end: 1.5, wav }] }));
  assert.notEqual(k(), k(sb.scenes[0], sb, { termSteps: [{ cmd: "ls", lines: ["a"] }] }));
  assert.equal(k(), k(sb.scenes[0], { ...sb, captions: { burn: false } }));               // captions are burned later
  const wav2 = path.join(d, "l2.wav"); fs.writeFileSync(wav2, "audio-2, re-synthesized");
  assert.notEqual(k(), k(sb.scenes[0], sb, { cues: [{ start: 0.4, end: 1.4, wav: wav2 }] }));
  // browser scenes depend on the app; cards do not
  const web = sb.scenes[2], before = k(web), card = k();
  fs.writeFileSync(path.join(d, "site", "index.html"), "<h1>v2</h1>");
  const app2 = appFingerprint(sbOf(d));
  assert.notEqual(sceneKey(web, sb, { ...base, app: app2 }), before);
  assert.equal(sceneKey(sb.scenes[0], sb, { ...base, app: app2 }), card);
});

test("browser scenes are cached only when the app can be fingerprinted", () => {
  const d = tmp(); site(d);
  const local = sbOf(d);
  assert.equal(sceneCacheable(local.scenes[2], local, appFingerprint(local)), true);
  assert.equal(sceneCacheable(local.scenes[0], local, appFingerprint(local)), true);
  assert.equal(sceneCacheable({ ...local.scenes[0], cache: false }, local, appFingerprint(local)), false);
  const ext = sbOf(d, { scenes: [{ id: "web", url: "https://example.com/" }] });
  assert.equal(sceneCacheable(ext.scenes[0], ext, appFingerprint(ext)), false);
  const svc = sbOf(d, { setup: [{ start: "node server.js", wait: "http://127.0.0.1:1/" }] });
  assert.equal(appFingerprint(svc).ok, false);
  assert.match(appFingerprint(svc).why, /fingerprint/);
  // an explicit fingerprint (paths or a command) makes any app cacheable, and follows its output
  const fp = (cmd) => appFingerprint(sbOf(d, { setup: svc.setup, cache: { fingerprint: ["./site", { run: cmd }] } }));
  assert.equal(fp("echo rev1").ok, true);
  assert.notEqual(fp("echo rev1").value, fp("echo rev2").value);
  assert.equal(fp("exit 3").ok, false);
  assert.equal(cacheConfig(false).enabled, false);
  assert.equal(appFingerprint(sbOf(d, { cache: { browser: false } })).ok, false);
  const live = { id: "t", type: "terminal", vhs: { live: true } };
  assert.equal(sceneCacheable(live, local, appFingerprint(local)), false);
});

test("SceneCache put/get/prune, preflight markers, cache info and clean", () => {
  const d = tmp(); site(d);
  const c = new SceneCache(d);
  const seg = path.join(d, "seg.mp4"); fs.writeFileSync(seg, "video");
  assert.equal(c.get("k1"), null);
  c.put("k1", seg, { duration: 2, cost: 9 });
  assert.equal(c.get("k1").meta.cost, 9);
  assert.equal(fs.readFileSync(c.get("k1").seg, "utf8"), "video");
  const old = new Date(Date.now() - 40 * 86400e3);
  c.put("k2", seg, { duration: 1 });
  fs.utimesSync(path.join(c.dir, "k2.json"), old, old);
  assert.equal(c.prune(30), 1);
  assert.equal(c.get("k2"), null);
  assert.ok(c.get("k1"));
  const sb = sbOf(d);
  const key = preflightKey(sb, sb.scenes);
  assert.ok(key);
  assert.equal(preflightPassed(sb, key), false);
  markPreflight(sb, key);
  assert.equal(preflightPassed(sb, key), true);
  fs.writeFileSync(path.join(d, "site", "index.html"), "<h1>new</h1>");
  assert.notEqual(preflightKey(sbOf(d), sb.scenes), key);                                 // the app changed: dry run again
  assert.equal(preflightKey(sbOf(d, { cache: false }), sb.scenes), null);
  fs.mkdirSync(path.join(d, ".dvk-cache", "tts"), { recursive: true });
  fs.writeFileSync(path.join(d, ".dvk-cache", "tts", "x.wav"), "1234");
  assert.equal(cacheInfo(d).kinds.find((k) => k.name === "scenes").files, 2);
  assert.deepEqual(cleanCache(d).map((r) => r.name), ["scenes", "preflight"]);            // narration is kept
  assert.equal(cacheInfo(d).kinds.find((k) => k.name === "tts").files, 1);
  assert.deepEqual(cleanCache(d, { all: true }).map((r) => r.name), ["tts"]);
});

test("build: second run reuses every scene; editing one scene re-records only that one; --no-cache records all", { skip: !has("ffmpeg") }, async () => {
  const d = tmp(); site(d);
  const logs = [];
  const run = (extra, opts) => build(sbOf(d, extra), { check: false, fast: true, log: (m) => logs.push(m), ...opts });
  const r1 = await run();
  assert.deepEqual(r1.cache.recorded.sort(), ["a", "b", "web"]);
  assert.equal(r1.cache.hits, 0);
  const mp4 = r1.files["16x9"];
  const built = fs.statSync(mp4).mtimeMs;

  const r2 = await run();
  assert.equal(r2.cache.upToDate, true);
  assert.equal(r2.cache.hits, 3);
  assert.equal(fs.statSync(mp4).mtimeMs, built);                                          // outputs untouched
  assert.ok(r2.seconds < r1.seconds);
  assert.ok(r2.cache.saved > 0);
  assert.ok(logs.some((l) => /3\/3 scenes reused/.test(l)));

  const edited = { scenes: [{ id: "a", title: "One" }, { id: "b", title: "Two, edited" }, { id: "web", url: "{{base}}/index.html", actions: [{ waitFor: "h1" }] }] };
  const r3 = await run(edited);
  assert.deepEqual(r3.cache.reused.sort(), ["a", "web"]);
  assert.deepEqual(r3.cache.recorded, ["b"]);
  assert.ok(!r3.cache.upToDate);
  assert.ok(fs.statSync(mp4).mtimeMs > built);                                            // re-composed

  fs.writeFileSync(path.join(d, "site", "index.html"), "<h1>Hello again</h1>");           // the app changed
  const r4 = await run(edited);
  assert.deepEqual(r4.cache.recorded, ["web"]);

  const r5 = await run(edited, { cache: false });
  assert.equal(r5.cache.enabled, false);
  fs.rmSync(d, { recursive: true, force: true });
});

test("a variable used in a command is part of the cache keys", () => {
  const saved = process.env.DVK_TEST_SET;
  const sb = { baseDir: os.tmpdir(), cache: { browser: true }, setup: [{ kind: "run", run: 'seed "${DVK_TEST_SET}"' }] };
  try {
    process.env.DVK_TEST_SET = "one";
    const one = appFingerprint(sb).value;
    assert.equal(appFingerprint(sb).value, one);
    process.env.DVK_TEST_SET = "two";
    assert.notEqual(appFingerprint(sb).value, one);
  } finally { if (saved === undefined) delete process.env.DVK_TEST_SET; else process.env.DVK_TEST_SET = saved; }
});
