import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { activitySamples, clean, cleanCaptions, cutFilter, findFillers, findRetakes, isRetake, proposeCuts, segmentsOf, toOtio, utterances, zoomFilter, zoomWindows } from "../src/clean.mjs";
import { has, probeDuration } from "../src/util.mjs";

const W = (list) => list.map(([text, start, end]) => ({ text, start, end }));
// "So, um, open the settings. [pause] Click the — click the export button. [long pause] You know, it saves a file. It saves a file."
const WORDS = W([["So,", 0.5, 0.7], ["um,", 0.8, 1.1], ["open", 1.3, 1.6], ["the", 1.6, 1.7], ["settings.", 1.7, 2.3],
  ["Click", 3.0, 3.3], ["the", 3.3, 3.4],
  ["click", 4.3, 4.6], ["the", 4.6, 4.7], ["export", 4.7, 5.1], ["button.", 5.1, 5.6],
  ["You", 9.6, 9.7], ["know,", 9.7, 9.9], ["it", 10.0, 10.1], ["saves", 10.1, 10.4], ["a", 10.4, 10.5], ["file.", 10.5, 10.9],
  ["It", 11.6, 11.7], ["saves", 11.7, 12.0], ["a", 12.0, 12.1], ["file.", 12.1, 12.5]]);

test("fillers per language, single words and pairs", () => {
  assert.deepEqual(findFillers(WORDS, "en").map((f) => f.text), ["um,", "You know,"]);
  assert.deepEqual(findFillers(W([["음", 0, 0.2], ["설정을", 0.3, 0.8], ["그러니까", 1, 1.4], ["엽니다", 1.5, 2]]), "ko").map((f) => f.first), [0, 2]);
  assert.deepEqual(findFillers(W([["Hum", 0, 0.2]]), "en"), []);
});

test("retakes: a restart, an abandoned start and a repeated sentence; different sentences stay", () => {
  const u = utterances(WORDS, { skip: new Set([1, 11, 12]) });
  assert.deepEqual(u.map((x) => x.text), ["So, open the settings.", "Click the", "click the export button.", "it saves a file.", "It saves a file."]);
  assert.equal(isRetake(u[1], u[2]), "restart");
  assert.equal(isRetake(u[3], u[4]), "restart");
  assert.equal(isRetake(u[0], u[1]), null);
  const tok = (t, complete = true) => ({ tokens: t.split(" "), complete });
  assert.equal(isRetake(tok("then we", false), tok("then you pick a folder")), "abandoned");
  assert.equal(isRetake(tok("the export is really fast"), tok("really the export is fast")), "repeat");
  assert.equal(isRetake(tok("open the settings page"), tok("open the export dialog now")), null, "two words in common are not half of the sentence");
  assert.deepEqual(findRetakes(u).map((x) => x.text), ["Click the", "it saves a file."]);
});

test("proposeCuts: fillers, retakes and pauses become one sorted cut list; motion during silence is sped up, not cut", () => {
  const frozen = [{ start: 5.7, end: 7.2 }, { start: 12.6, end: 16 }];   // 7.2-9.5: the cursor moves while nobody talks
  const cuts = proposeCuts({ words: WORDS, duration: 16, frozen, lang: "en", opts: { activeMin: 1.5 } });
  const brief = cuts.map((c) => `${c.action} ${c.start}-${c.end} ${c.reason}`);
  assert.deepEqual(brief, ["cut 0.76-1.24 filler", "cut 2.9-3.5 retake", "cut 5.8-7.2 pause", "speed 7.4-9.3 silent activity", "cut 9.5-9.94 filler", "cut 9.96-11 retake", "cut 12.7-15.7 pause"]);
  assert.equal(cuts[1].text, "Click the");
  for (let i = 1; i < cuts.length; i++) assert.ok(cuts[i].start >= cuts[i - 1].end - 1e-9, "no overlaps");
  // without a transcript only idle stretches are cut, and nothing is sped up
  const idle = proposeCuts({ words: [], duration: 16, frozen: [{ start: 4, end: 9 }] });
  assert.deepEqual(idle, [{ start: 4, end: 9, action: "cut", reason: "idle" }]);
});

test("segmentsOf: the kept ranges, the new clock, and disabled cuts", () => {
  const cuts = [{ start: 2, end: 4, action: "cut" }, { start: 6, end: 10, action: "speed", speed: 4 }, { start: 12, end: 13, action: "cut", enabled: false }];
  const s = segmentsOf(cuts, 14);
  assert.deepEqual(s.segments.map((x) => [x.start, x.end, x.speed, x.at]), [[0, 2, 1, 0], [4, 6, 1, 2], [6, 10, 4, 4], [10, 14, 1, 5]]);
  assert.equal(s.duration, 9);
  assert.deepEqual([s.map(1), s.map(3), s.map(5), s.map(8), s.map(12.5)], [1, 2, 3, 4.5, 7.5]);
  const f = cutFilter(s.segments, { audio: true });
  assert.match(f, /\[0:v\]trim=start=6:end=10,setpts=\(PTS-STARTPTS\)\/4\[v2\]/);
  assert.match(f, /atrim=start=6:end=10,asetpts=PTS-STARTPTS,volume=0.4,atempo=2,atempo=2,afade/);
  assert.match(f, /concat=n=4:v=1:a=1\[v\]\[a\]$/);
  assert.match(cutFilter(s.segments, { audio: false }), /concat=n=4:v=1:a=0\[v\]$/);
});

test("captions follow the surviving words on the new clock; the OTIO keeps the source ranges", () => {
  const cuts = proposeCuts({ words: WORDS, duration: 16, frozen: [{ start: 5.7, end: 9.5 }, { start: 12.6, end: 16 }] });
  const seg = segmentsOf(cuts, 16);
  const cues = cleanCaptions(WORDS, cuts, seg.map);
  assert.deepEqual(cues.map((c) => c.text), ["So, open the settings.", "click the export button.", "It saves a file."]);
  assert.ok(cues.every((c, i) => c.end > c.start && (!i || c.start >= cues[i - 1].end - 1e-9)));
  assert.ok(cues[2].end <= seg.duration + 0.5);
  const o = toOtio({ source: "/tmp/rec.mp4", duration: 16, fps: 30, segments: seg.segments });
  assert.equal(o.OTIO_SCHEMA, "Timeline.1");
  const v = o.tracks.children[0].children;
  assert.equal(v.length, seg.segments.length);
  assert.equal(v[1].source_range.start_time.value, Math.round(seg.segments[1].start * 30));
  assert.equal(v[0].media_references.DEFAULT_MEDIA.target_url, "file:///tmp/rec.mp4");
});

test("zoomWindows: activity that stays in one place becomes a zoom; scattered or brief activity does not", () => {
  const at = (t, x, y) => ({ t, x, y });
  const samples = [at(0.2, 0.2, 0.8), null, at(0.6, 0.8, 0.1),                       // scattered
    ...Array.from({ length: 15 }, (_, i) => at(2 + i * 0.2, 0.7 + (i % 3) * 0.01, 0.3)),   // 2.0-4.8 typing top right
    null, null, null, null, null, null, null, null, at(7, 0.2, 0.2), at(7.2, 0.2, 0.2)];   // too brief
  const z = zoomWindows(samples, { total: 10 });
  assert.equal(z.length, 1);
  assert.deepEqual([z[0].start, z[0].end], [1.7, 5.5]);
  assert.ok(Math.abs(z[0].cx - 0.71) < 0.02 && z[0].cy === 0.3);
  const f = zoomFilter(z, { w: 1280, h: 720, fps: 30 });
  assert.match(f, /^zoompan=z='1\+0\.600\*clip\(\(it-1\.7\)\/0\.45,0,1\)\*clip\(\(5\.5-it\)\/0\.45,0,1\)'/);
  assert.match(f, /d=1:s=1280x720:fps=30$/);
  assert.equal(zoomFilter([], { w: 1, h: 1, fps: 1 }), null);
});

// A "screen recording": a moving pattern while talking, a frozen frame during pauses; a small box moves in one corner near the end.
function fakeRecording(dir) {
  const f = path.join(dir, "rec.mp4");
  const r = spawnSync("ffmpeg", ["-y", "-v", "error", "-f", "lavfi", "-i", "testsrc2=s=640x360:r=20:d=16", "-f", "lavfi", "-i", "sine=f=300:d=16", "-filter_complex",
    // frozen 5.7-9.5 and 12.6-16 (the frame at that instant is held)
    "[0:v]split=3[a][b][c];[a]trim=0:5.7,setpts=PTS-STARTPTS[a1];[b]trim=5.7:8.8,setpts=PTS-STARTPTS,select='eq(n,0)',tpad=stop_mode=clone:stop_duration=3.75,trim=0:3.8,setpts=PTS-STARTPTS[b1];" +
    "[c]trim=9.5:12.6,setpts=PTS-STARTPTS,tpad=stop_mode=clone:stop_duration=3.4[c1];[a1][b1][c1]concat=n=3:v=1,trim=0:16[v];[1:a]volume='if(between(t,0.5,2.3)+between(t,3,3.4)+between(t,4.3,5.6)+between(t,9.6,10.9)+between(t,11.6,12.5),1,0)':eval=frame[au]",
    "-map", "[v]", "-map", "[au]", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", "-t", "16", f], { encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  fs.writeFileSync(path.join(dir, "words.json"), JSON.stringify(WORDS));
  return f;
}

test("dvk clean: --dry-run writes nothing; the real run writes a cut list, OTIO, SRT and a shorter mp4; an edited cut list is honoured", { skip: !has("ffmpeg") }, async () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), "dvk-clean-"));
  const rec = fakeRecording(d);
  const logs = [];
  const dry = await clean(rec, { transcript: path.join(d, "words.json"), dryRun: true, log: (m) => logs.push(m) });
  assert.ok(!fs.existsSync(path.join(d, "rec-clean")), "dry run leaves no files");
  assert.ok(dry.cuts.length >= 5 && dry.cleaned < 10, `${dry.cuts.length} cuts, ${dry.cleaned}s`);
  assert.match(logs.join("\n"), /cut\s+filler: "um,"/);
  assert.match(logs.join("\n"), /16\.0s → \d+\.\ds/);

  const r = await clean(rec, { transcript: path.join(d, "words.json"), log: () => {}, burn: false });
  assert.ok(Math.abs(probeDuration(r.files.video) - r.cleaned) < 0.4, `${probeDuration(r.files.video)} vs ${r.cleaned}`);
  const list = JSON.parse(fs.readFileSync(r.files.cuts, "utf8"));
  assert.equal(list.cuts.length, r.cuts.length);
  assert.ok(list.cuts.every((c) => c.enabled === true));
  assert.equal(JSON.parse(fs.readFileSync(r.files.otio, "utf8")).tracks.children.length, 2);
  assert.match(fs.readFileSync(r.files.srt, "utf8"), /So, open the settings\./);
  assert.ok(!/um,|Click the\n/.test(fs.readFileSync(r.files.srt, "utf8")));

  // keep the retake after all: disable that cut and render from the edited list
  list.cuts.find((c) => /retake/.test(c.reason)).enabled = false;
  const edited = path.join(d, "edited.json");
  fs.writeFileSync(edited, JSON.stringify(list));
  const r2 = await clean(rec, { cuts: edited, log: () => {}, burn: false, out: path.join(d, "v2") });
  assert.ok(r2.cleaned > r.cleaned + 0.4, `${r2.cleaned} vs ${r.cleaned}`);
  assert.ok(Math.abs(probeDuration(r2.files.video) - r2.cleaned) < 0.4);
});

test("activitySamples finds where a small thing moves", { skip: !has("ffmpeg") }, () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), "dvk-clean-"));
  const f = path.join(d, "box.mp4");
  const r = spawnSync("ffmpeg", ["-y", "-v", "error", "-f", "lavfi", "-i", "color=c=0x202830:s=640x360:r=20:d=4", "-f", "lavfi", "-i", "color=c=white:s=24x24:r=20:d=4",
    "-filter_complex", "[0:v][1:v]overlay=x='460+20*sin(6*t)':y='70+10*cos(5*t)'", "-c:v", "libx264", "-pix_fmt", "yuv420p", f], { encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  const s = activitySamples(f).filter(Boolean);
  assert.ok(s.length >= 10, `${s.length} samples`);
  const z = zoomWindows(activitySamples(f), { total: 4 });
  assert.equal(z.length, 1);
  assert.ok(Math.abs(z[0].cx - 0.74) < 0.06 && Math.abs(z[0].cy - 0.23) < 0.06, JSON.stringify(z[0]));
});
