import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { clipFilter, frameGaps, idleSpans, mapFrom, normalizeIdle, parseFreezeSpans, planIdle, remapConcat, remapCues, subtract, timeMap, union } from "../src/idle.mjs";
import { normalize } from "../src/storyboard.mjs";
import { build } from "../src/build.mjs";
import { has, probeDuration } from "../src/util.mjs";

test("normalizeIdle: off by default, shorthand forms, bounds", () => {
  assert.equal(normalizeIdle(undefined), null);
  assert.equal(normalizeIdle(false), null);
  assert.equal(normalizeIdle("off"), null);
  assert.deepEqual(normalizeIdle(true), { mode: "speed", speed: 6, min: 1.2, edge: 0.2, badge: true });
  assert.equal(normalizeIdle("cut").mode, "cut");
  assert.equal(normalizeIdle({ speed: 99 }).speed, 16);
  assert.equal(normalizeIdle(8).speed, 8);
  assert.throws(() => normalizeIdle({ mode: "warp" }), /speed, cut or off/);
});

test("span arithmetic", () => {
  assert.deepEqual(union([{ start: 3, end: 5 }, { start: 0, end: 1 }, { start: 4, end: 7 }]), [{ start: 0, end: 1 }, { start: 3, end: 7 }]);
  assert.deepEqual(subtract([{ start: 0, end: 10 }], [{ start: 2, end: 3 }, { start: 9, end: 12 }]), [{ start: 0, end: 2 }, { start: 3, end: 9 }]);
  assert.deepEqual(frameGaps([0, 0.1, 0.2, 4.2, 4.3], 8, 1.2), [{ start: 0.2, end: 4.2 }, { start: 4.3, end: 8 }]);
});

test("idleSpans: still stretches and logged waits, minus narration, pauses, the first beat and the closing hold", () => {
  const cfg = normalizeIdle(true);
  const spans = idleSpans({ still: [{ start: 2, end: 7 }, { start: 12, end: 20 }], waits: [{ start: 8, end: 11 }, { start: 0, end: 0.5 }],
    protect: [{ start: 4, end: 5 }], duration: 20, tail: 16, cfg });
  // 2-7 loses its edges and the narrated second (the pieces left are 1.8s and 1.8s); the wait 8-11 counts although pixels moved; the tail stays
  assert.deepEqual(spans, [{ start: 2.2, end: 4 }, { start: 5, end: 6.8 }, { start: 8.2, end: 10.8 }, { start: 12.2, end: 16 }]);
});

test("timeMap: speed-up and cut, with a cap on what may be removed", () => {
  const spans = [{ start: 2, end: 8 }, { start: 10, end: 13 }];
  const tm = timeMap(spans, { mode: "speed", speed: 6 });
  assert.equal(tm.saved, 7.5);
  assert.equal(tm.map(2), 2);
  assert.equal(tm.map(8), 3);            // 6s of idle now takes 1s
  assert.equal(tm.map(9), 4);
  assert.equal(tm.map(20), 12.5);
  assert.deepEqual(tm.spans[1], { start: 10, end: 13, to: 5, factor: 6, toEnd: 5.5 });
  const cut = timeMap(spans, { mode: "cut", speed: 6 });
  assert.equal(cut.map(8), 2);
  assert.equal(cut.saved, 9);
  const capped = timeMap(spans, { mode: "cut" }, { maxSaved: 4.5 });
  assert.equal(capped.saved, 4.5);
  assert.equal(capped.factor, 2);
  // the stored spans reproduce the clock (cache hits)
  const again = mapFrom(tm.spans);
  for (const t of [0, 2, 5, 8, 9.5, 12, 13, 20]) assert.ok(Math.abs(again(t) - tm.map(t)) < 0.002, `t=${t}`);
});

test("planIdle keeps narration in sync: cues move, never stretch, and nothing narrated is compressed", () => {
  const cues = [{ index: 0, start: 0.4, end: 2.4 }, { index: 1, start: 9, end: 11 }];
  const p = planIdle({ still: [{ start: 3, end: 8.5 }], cues, audio: 11, duration: 12, actionsEnd: 9.5, cfg: normalizeIdle({ speed: 4 }) });
  assert.deepEqual(p.spans.map((s) => [s.start, s.end]), [[3.2, 8.3]]);
  assert.equal(p.saved, 3.825);
  assert.equal(p.cues[0].start, 0.4);
  assert.equal(p.cues[1].start, 5.175);
  assert.equal(p.cues[1].end - p.cues[1].start, 2);
  assert.equal(p.duration, 8.175);
  assert.equal(p.audio, 7.175);
  // narration over the whole stretch: nothing to do
  assert.equal(planIdle({ still: [{ start: 3, end: 8.5 }], cues: [{ start: 2.5, end: 9 }], audio: 9, duration: 12, actionsEnd: 9, cfg: normalizeIdle(true) }), null);
  assert.equal(planIdle({ still: [{ start: 3, end: 8.5 }], cues, duration: 12, cfg: null }), null);
  assert.deepEqual(remapCues([{ start: 9, end: 11 }], p.map), [{ start: 5.175, end: 7.175 }]);
});

test("remapConcat re-times change-only frames; clipFilter builds trim/setpts pieces", () => {
  const frames = [{ t: -0.1, f: "a.jpg" }, { t: 1, f: "b.jpg" }, { t: 7, f: "c.jpg" }];
  const tm = timeMap([{ start: 1, end: 7 }], { mode: "speed", speed: 6 });
  assert.equal(remapConcat(frames, 9, tm.map), "ffconcat version 1.0\nfile 'a.jpg'\nduration 1.0000\nfile 'b.jpg'\nduration 1.0000\nfile 'c.jpg'\nduration 2.0000\nfile 'c.jpg'\n");
  assert.equal(clipFilter(tm.spans, { offset: 0.5, duration: 9 }),
    "[0:v]trim=start=0.500:end=1.500,setpts=(PTS-STARTPTS)/1[p0];[0:v]trim=start=1.500:end=7.500,setpts=(PTS-STARTPTS)/6[p1];[0:v]trim=start=7.500:end=9.500,setpts=(PTS-STARTPTS)/1[p2];[p0][p1][p2]concat=n=3:v=1:a=0[v]");
  assert.equal(clipFilter(timeMap([{ start: 1, end: 7 }], { mode: "cut" }).spans, { duration: 9 }).match(/trim=/g).length, 2);
  assert.deepEqual(parseFreezeSpans("lavfi.freezedetect.freeze_start: 1.5\nlavfi.freezedetect.freeze_end: 6\nlavfi.freezedetect.freeze_start: 8", 10), [{ start: 1.5, end: 6 }, { start: 8, end: 10 }]);
});

test("idle is set per storyboard, style or scene", () => {
  const sb = (extra, scene = {}) => normalize({ title: "T", scenes: [{ id: "a", url: "http://localhost:1/", ...scene }, { id: "b", title: "x" }], ...extra });
  assert.equal(sb({}).scenes[0].idle, null);
  assert.equal(sb({ idle: true }).scenes[0].idle.speed, 6);
  assert.equal(sb({ idle: { speed: 8 } }, { idle: false }).scenes[0].idle, null);
  assert.equal(sb({ style: { extends: "clean", idle: "cut" } }).scenes[0].idle.mode, "cut");
  assert.equal(sb({}, { idle: { mode: "cut", min: 2 } }).scenes[0].idle.min, 2);
  assert.throws(() => sb({}, { idle: { mode: "x" } }), /idle.mode/);
});

test("build: a slow page is fast-forwarded, narration stays in sync, the cached segment keeps the result", { skip: !has("ffmpeg") }, async () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), "dvk-idle-"));
  fs.mkdirSync(path.join(d, "site"));
  // a spinner turns for 7s (pixels keep changing: only the recorder's wait log knows it is a wait), then the result appears
  fs.writeFileSync(path.join(d, "site", "index.html"), `<style>@keyframes s{to{transform:rotate(360deg)}}#sp{width:40px;height:40px;border:6px solid #999;border-top-color:#333;border-radius:50%;animation:s 1s linear infinite}</style>
    <h1>Report</h1><div id="sp"></div><script>setTimeout(() => { document.getElementById("sp").remove(); document.body.insertAdjacentHTML("beforeend", '<p id="done">Ready</p>'); }, 7000)</script>`);
  const sbOf = (idle) => normalize({ title: "Idle demo", serve: "./site", check: { ocr: false }, qa: false, voice: { backend: "mock" }, idle,
    outputs: { formats: ["16x9"], gif: false, thumbnail: false, timeline: false }, video: { width: 480, height: 270, fps: 15 },
    scenes: [{ id: "web", url: "{{base}}/index.html", narration: ["Open the report.", "There it is."], actions: [{ waitFor: "#done" }, { cue: 1 }] }] }, { baseDir: d });
  const logs = [];
  const plain = await build(sbOf(false), { check: false, fast: true, log: () => {} });
  const r = await build(sbOf({ speed: 8 }), { check: false, fast: true, log: (m) => logs.push(m) });
  const sc = r.scenes[0];
  assert.ok(sc.idle.saved > 2, `saved ${sc.idle.saved}`);
  assert.ok(sc.duration < plain.scenes[0].duration - 2, `${sc.duration} vs ${plain.scenes[0].duration}`);
  assert.ok(Math.abs(probeDuration(r.files["16x9"]) - sc.duration) < 0.5, `file ${probeDuration(r.files["16x9"])} vs scene ${sc.duration}`);
  assert.ok(logs.some((l) => /web: 1 idle span\(s\).*played ×8/.test(l)), logs.join("\n"));
  // narration plays through the start of the wait at real time: its captions do not move, and the scene still covers them
  const srt = (f) => fs.readFileSync(f, "utf8").match(/(\d\d:\d\d:\d\d,\d{3}) --> /g).map((x) => { const [h, m, sec] = x.slice(0, 12).replace(",", ".").split(":"); return +h * 3600 + +m * 60 + +sec; });
  assert.deepEqual(srt(r.files.srt), srt(plain.files.srt));
  assert.ok(sc.duration >= sc.narration + 0.3, `${sc.duration} covers narration ${sc.narration}`);
  const again = await build(sbOf({ speed: 8 }), { check: false, fast: true, log: () => {}, cache: true });
  assert.equal(again.scenes[0].duration, sc.duration);
});

test("desktop clips: the still stretch is found and the clip is re-timed", { skip: !has("ffmpeg") }, async () => {
  const { spawnSync } = await import("node:child_process");
  const { compressClip, stillSpans } = await import("../src/idle.mjs");
  const d = fs.mkdtempSync(path.join(os.tmpdir(), "dvk-idle-"));
  const src = path.join(d, "desk.mp4"), out = path.join(d, "desk.idle.mp4");
  const r = spawnSync("ffmpeg", ["-y", "-v", "error", "-f", "lavfi", "-i", "testsrc2=s=320x180:r=15:d=2", "-f", "lavfi", "-i", "testsrc2=s=320x180:r=15:d=2",
    "-filter_complex", "[0:v]tpad=stop_mode=clone:stop_duration=6[a];[a][1:v]concat=n=2:v=1[v]", "-map", "[v]", "-c:v", "libx264", "-pix_fmt", "yuv420p", src], { encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  const still = await stillSpans(src, { offset: 0.5, min: 1.2, total: 10 });
  assert.equal(still.length, 1);
  assert.ok(Math.abs(still[0].start - 1.5) < 0.3 && Math.abs(still[0].end - 7.5) < 0.3, JSON.stringify(still));
  const p = planIdle({ still, cues: [{ start: 0.2, end: 1.2 }], audio: 1.2, duration: 9.5, actionsEnd: 9, cfg: normalizeIdle({ speed: 6 }) });
  await compressClip(src, out, p.spans, { offset: 0.5, duration: 9.5, fps: 15 });
  assert.ok(Math.abs(probeDuration(out) - p.duration) < 0.25, `${probeDuration(out)} vs ${p.duration}`);
  assert.ok(p.duration < 6);
});

test("stillSpans: a few moving pixels (a caret, typed text) are movement; a truly static picture is still", { skip: !has("ffmpeg") }, async () => {
  const { spawnSync } = await import("node:child_process");
  const { stillSpans } = await import("../src/idle.mjs");
  const d = fs.mkdtempSync(path.join(os.tmpdir(), "dvk-idle-"));
  const f = path.join(d, "caret.mp4");
  // a 6x6 dot wanders for the first 4 seconds of an otherwise flat 8-second picture
  const r = spawnSync("ffmpeg", ["-y", "-v", "error", "-f", "lavfi", "-i", "color=c=0xf4f4f0:s=1280x720:r=20:d=8", "-f", "lavfi", "-i", "color=c=0x202020:s=6x6:r=20:d=8",
    "-filter_complex", "[0:v][1:v]overlay=x='400+150*t':y=300:enable='lt(t,4)'", "-c:v", "libx264", "-pix_fmt", "yuv420p", f], { encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  const s = await stillSpans(f, { min: 1.2, total: 8 });
  assert.equal(s.length, 1, JSON.stringify(s));
  assert.ok(Math.abs(s[0].start - 4) < 0.5 && Math.abs(s[0].end - 8) < 0.3, JSON.stringify(s));
});
