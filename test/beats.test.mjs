import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { alignCuts, analyzeBeats, beatGrid, clickTrack, nearest, normalizeBeatSync, parseAubio, snapToBeat } from "../src/beats.mjs";
import { normalize } from "../src/storyboard.mjs";
import { build } from "../src/build.mjs";
import { has } from "../src/util.mjs";

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "dvk-beats-"));

test("beatSync config and aubio output parsing", () => {
  assert.equal(normalizeBeatSync(undefined), null);
  assert.deepEqual(normalizeBeatSync(true), { window: 0.25, pops: false, meter: 4 });
  assert.deepEqual(normalizeBeatSync({ window: 2, pops: true, meter: 3 }), { window: 0.5, pops: true, meter: 3 });
  assert.deepEqual(parseAubio("0.512000\n1.011000\n\nnot a number\n1.5"), [0.512, 1.011, 1.5]);
  assert.equal(nearest([0, 0.5, 1, 1.5], 0.8), 1);
  assert.equal(snapToBeat(1.9, [0, 2, 4]), 2);
  assert.equal(snapToBeat(1.2, [0, 2, 4]), 1.2);
});

for (const bpm of [120, 96, 140]) {
  test(`onset detector finds tempo, beats and downbeats of a ${bpm} BPM click track`, { skip: !has("ffmpeg") }, () => {
    const d = tmp();
    const file = clickTrack(path.join(d, "click.wav"), { bpm, seconds: 16 });
    const a = analyzeBeats(file, { cacheDir: path.join(d, "cache"), engine: "js" });
    assert.equal(a.engine, "onset");
    assert.ok(Math.abs(a.bpm - bpm) < 1.5, `bpm ${a.bpm}`);
    const period = 60 / bpm;
    const off = (t, p) => Math.abs(t - Math.round(t / p) * p);
    assert.ok(a.beats.length >= Math.floor(16 / period) - 2, `${a.beats.length} beats`);
    assert.ok(a.beats.every((b) => off(b, period) < 0.02), `beats off the grid: ${a.beats.filter((b) => off(b, period) >= 0.02)}`);
    assert.ok(a.downbeats.every((b) => off(b, period * 4) < 0.02), `downbeats ${a.downbeats}`);
    assert.deepEqual(analyzeBeats(file, { cacheDir: path.join(d, "cache"), engine: "js" }), a, "cached");
  });
}

test("beatGrid repeats the beats while the music loops", () => {
  const g = beatGrid({ beats: [0, 0.5, 1, 1.5], downbeats: [0], duration: 2 }, 5);
  assert.deepEqual(g.beats.slice(0, 9), [0, 0.5, 1, 1.5, 2, 2.5, 3, 3.5, 4]);
  assert.deepEqual(g.downbeats, [0, 2, 4]);
  assert.deepEqual(beatGrid(null, 5).beats, []);
});

test("alignCuts: cuts move to the nearest beat within the window, narration is never cut, the drift stays bounded", () => {
  const beats = Array.from({ length: 80 }, (_, i) => i * 0.5);
  // cut 1 at 4.9 → 5.0 (+0.1); cut 2 at 9.25+0.1: originally 9.25 → nearest beat 9.0 or 9.5; needs slack to go back
  const scenes = [{ duration: 4.9, x: 0, slack: 0.5 }, { duration: 4.35, x: 0, slack: 0 }, { duration: 3.6, x: 0, slack: 1 }, { duration: 5, x: 0, slack: 0 }];
  const r = alignCuts(scenes, beats, { window: 0.25 });
  assert.equal(r.aligned, 3);
  const t = []; let acc = 0;
  scenes.forEach((s, i) => { acc += s.duration + r.deltas[i]; t.push(Math.round(acc * 1000) / 1000); });
  assert.deepEqual(t.slice(0, 3), [5, 9.5, 13]);       // every cut on a beat
  assert.ok(r.deltas[2] < 0, "a cut may move earlier when the closing hold has slack");
  assert.ok(r.shifts.every((d) => Math.abs(d) <= 0.25));
  // no slack and the only beat in reach is earlier: the cut stays
  const stuck = alignCuts([{ duration: 5.1, x: 0, slack: 0 }, { duration: 3 }], [5, 10], { window: 0.25 });
  assert.deepEqual(stuck.deltas, [0, 0]);
  assert.equal(stuck.aligned, 0);
  // a crossfade is centred on the beat
  const xf = alignCuts([{ duration: 5.2, x: 0.6, slack: 0 }, { duration: 3 }], beats, { window: 0.25 });
  assert.equal(xf.deltas[0], 0.1);                       // 5.2 - 0.3 = 4.9 → 5.0
  // causal: the first deltas do not change when scenes are appended (the build relies on this while recording)
  assert.deepEqual(alignCuts([...scenes.slice(0, 2), { duration: 0 }], beats, { window: 0.25 }).deltas.slice(0, 2), r.deltas.slice(0, 2));
});

test("build with beatSync: every cut of the finished video sits on a beat of the click track", { skip: !has("ffmpeg") }, async () => {
  const d = tmp();
  clickTrack(path.join(d, "click.wav"), { bpm: 120, seconds: 8 });   // shorter than the video: it loops
  const sb = normalize({ title: "Beat demo", check: { ocr: false }, qa: false, voice: { backend: "mock" }, transition: "none",
    music: { file: "click.wav", beatSync: { pops: true } }, sfx: { pop: "pop" },
    outputs: { formats: ["16x9"], gif: false, thumbnail: false, timeline: false }, video: { width: 320, height: 180, fps: 20 },
    scenes: [{ id: "a", title: "One", narration: "First scene of three." }, { id: "b", title: "Two", narration: "The second one is a little longer than that.", pops: [{ text: "Pop", at: 1.1 }] },
      { id: "c", title: "Three", narration: "Done." }] }, { baseDir: d });
  assert.deepEqual(sb.music.beatSync, { window: 0.25, pops: true, meter: 4 });
  const logs = [];
  const r = await build(sb, { check: false, fast: true, log: (m) => logs.push(m) });
  assert.equal(r.beats.aligned, 2, logs.join("\n"));
  assert.ok(Math.abs(r.beats.bpm - 120) < 1.5);
  for (const s of r.scenes.slice(1)) {
    const off = Math.abs(s.start + 0.025 - Math.round((s.start + 0.025) / 0.5) * 0.5);   // the cut is the middle of a one-frame join
    assert.ok(off < 0.045, `scene ${s.id} starts at ${s.start}, ${off.toFixed(3)}s off the beat`);
  }
  // narration is intact: every scene still covers its narration
  for (const s of r.scenes) assert.ok(s.duration >= s.narration, `${s.id}: ${s.duration} < ${s.narration}`);
  assert.ok(logs.some((l) => /beat sync: 2\/2 cuts moved onto a beat/.test(l)));
});
