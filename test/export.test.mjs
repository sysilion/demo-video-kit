import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { exportTimeline, layoutTimeline, toFCPXML, toOTIO, validateTimeline } from "../src/export.mjs";
import { has } from "../src/util.mjs";

const FPS = 30;
// three scenes: 5s, 8s, 4s with a 0.5s fade and a hard cut → starts 0, 4.5, 12.5; total 16.5
const input = (dir = "/tmp/dvk") => ({
  fps: FPS, total: 16.5,
  scenes: [{ id: "intro", file: `${dir}/seg-intro.mp4`, start: 0, duration: 5, title: "Intro" },
    { id: "app", file: `${dir}/seg-app.mp4`, start: 4.5, duration: 8 }, { id: "outro", file: `${dir}/seg-outro.mp4`, start: 12.5, duration: 4 }],
  transitions: [{ type: "fade", duration: 0.5 }, { type: "none", duration: 0 }],
  audio: [{ kind: "narration", file: `${dir}/a.wav`, at: 0.4, duration: 2.03, mediaDuration: 2.03, name: "Meet <Tasklet> & co.", scene: "intro" },
    { kind: "narration", file: `${dir}/b.wav`, at: 4.9, duration: 3.5, mediaDuration: 3.5, name: "할 일을 입력하세요.", scene: "app" },
    { kind: "narration", file: `${dir}/c.wav`, at: 8.2, duration: 1.0, mediaDuration: 1.0, name: "overlaps b", scene: "app" },
    { kind: "sfx", file: `${dir}/pop.wav`, at: 4.4, duration: 0.3, mediaDuration: 0.3, name: "pop", volume: 0.5 },
    { kind: "music", file: `${dir}/m.mp3`, at: 0, duration: 10, mediaDuration: 10, name: "m.mp3", volume: 0.18 },
    { kind: "music", file: `${dir}/m.mp3`, at: 10, duration: 6.5, mediaDuration: 10, name: "m.mp3", volume: 0.18 }],
  captions: [{ start: 0.4, end: 2.43, text: "Meet <Tasklet> & co.", lines: ["Meet <Tasklet>", "& co."] }, { start: 4.9, end: 8.4, text: "할 일을 입력하세요.", lines: ["할 일을 입력하세요."] }],
  chapters: [{ title: "Intro", start: 0 }, { title: "Demo \"live\"", start: 4.5 }],
});

test("layoutTimeline: clips end to end on whole frames, transition centred on the cut with handles", () => {
  const L = layoutTimeline(input());
  assert.deepEqual(validateTimeline(L), []);
  assert.equal(L.total, 495);
  // the 0.5 s fade is centred at 4.75 s: intro shows 0–4.75, app starts 0.25 s into its segment
  assert.deepEqual(L.clips.map((c) => [c.id, c.start, c.duration, c.src]), [["intro", 0, 143, 0], ["app", 143, 232, 8], ["outro", 375, 120, 0]]);
  assert.deepEqual(L.transitions, [{ after: 0, type: "fade", at: 143, in: 7, out: 7 }]);
  // handles exist on both sides
  assert.ok(L.clips[0].media - (L.clips[0].src + L.clips[0].duration) >= 7 && L.clips[1].src >= 7);
  // overlapping narration goes to a second lane; music is contiguous on one
  assert.deepEqual(L.audio.map((t) => [t.name, t.items.length]), [["Narration 1", 2], ["Narration 2", 1], ["Sfx", 1], ["Music", 2]]);
  assert.deepEqual(L.chapters, [{ title: "Intro", at: 0 }, { title: 'Demo "live"', at: 135 }]);
  assert.deepEqual(L.captions.map((c) => [c.start, c.duration]), [[12, 61], [147, 105]]);
});

test("layoutTimeline tolerates a segment that is a frame short", () => {
  const i = input();
  i.scenes[1].duration = 7.9;   // media ends before the planned cut
  const L = layoutTimeline(i);
  assert.deepEqual(validateTimeline(L), []);
  assert.equal(L.clips[2].start, L.clips[1].start + L.clips[1].duration);
});

test("toOTIO: schema objects, equal track lengths, transition between clips, chapter markers", () => {
  const L = layoutTimeline(input());
  const o = toOTIO(L, { title: "Demo" });
  assert.equal(o.OTIO_SCHEMA, "Timeline.1");
  const tracks = o.tracks.children;
  assert.deepEqual(tracks.map((t) => [t.name, t.kind]), [["Scenes", "Video"], ["Captions", "Video"], ["Narration 1", "Audio"], ["Narration 2", "Audio"], ["Sfx", "Audio"], ["Music", "Audio"]]);
  assert.equal(tracks[1].enabled, false);
  const len = (t) => t.children.filter((c) => c.OTIO_SCHEMA !== "Transition.1").reduce((n, c) => n + c.source_range.duration.value, 0);
  for (const t of tracks) assert.equal(len(t), 495, t.name);
  assert.deepEqual(tracks[0].children.map((c) => c.OTIO_SCHEMA), ["Clip.2", "Transition.1", "Clip.2", "Clip.2"]);
  const app = tracks[0].children[2];
  assert.equal(app.source_range.start_time.value, 8);
  assert.equal(app.media_references.DEFAULT_MEDIA.target_url, "file:///tmp/dvk/seg-app.mp4");
  assert.equal(app.media_references.DEFAULT_MEDIA.available_range.duration.value, 240);
  assert.deepEqual(o.tracks.markers.map((m) => [m.name, m.marked_range.start_time.value]), [["Intro", 0], ['Demo "live"', 135]]);
  assert.equal(tracks[1].children.find((c) => c.OTIO_SCHEMA === "Clip.2").name, "Meet <Tasklet> & co.");
  JSON.parse(JSON.stringify(o));
});

test("toFCPXML: assets resolve, spine is contiguous, captions/markers/audio are connected, text is escaped", () => {
  const L = layoutTimeline(input());
  const xml = toFCPXML(L, { title: "Demo & co", lang: "ko" });
  const ids = [...xml.matchAll(/<(?:asset|format|effect) id="(r\d+)"/g)].map((m) => m[1]);
  assert.equal(new Set(ids).size, ids.length);
  for (const m of xml.matchAll(/ ref="(r\d+)"/g)) assert.ok(ids.includes(m[1]), m[1]);
  assert.match(xml, /<fcpxml version="1\.9">/);
  assert.match(xml, /<sequence format="r1" duration="33\/2s"/);
  const spine = [...xml.matchAll(/^ {12}<asset-clip ref="r\d+" name="[^"]*" offset="([^"]+)" start="([^"]+)" duration="([^"]+)"/gm)].map((m) => m.slice(1));
  assert.deepEqual(spine, [["0s", "0s", "143/30s"], ["143/30s", "4/15s", "116/15s"], ["25/2s", "0s", "4s"]]);
  assert.match(xml, /<transition name="Cross Dissolve" offset="68\/15s" duration="7\/15s">/);
  assert.match(xml, /<caption lane="1" name="Meet &lt;Tasklet&gt; &amp; co\." offset="2\/5s" duration="61\/30s" role="iTT\?captionFormat=ITT\.ko">/);
  assert.match(xml, /<chapter-marker start="0s" duration="1\/30s" value="Intro"/);
  assert.match(xml, /value="Demo &quot;live&quot;"/);
  assert.match(xml, /audioRole="dialogue"/);
  assert.match(xml, /<adjust-volume amount="-6\.0dB"\/>/);
  assert.equal((xml.match(/media-rep/g) || []).length, 3 + 5);     // m.mp3 is one asset used twice
  assert.ok(!/NaN|undefined/.test(xml));
  if (has("xmllint")) {
    const r = spawnSync("xmllint", ["--noout", "-"], { input: xml, encoding: "utf8" });
    assert.equal(r.status, 0, r.stderr);
  }
});

test("exportTimeline writes both files and gathers the media next to them", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dvk-export-"));
  const src = path.join(dir, "work"); fs.mkdirSync(src);
  const i = input(src);
  for (const f of new Set([...i.scenes.map((s) => s.file), ...i.audio.map((a) => a.file)])) fs.writeFileSync(f, path.basename(f));
  const r = exportTimeline({ dir, name: "demo", title: "Demo", lang: "en", size: { w: 1920, h: 1080 }, ...i });
  assert.deepEqual(Object.keys(r.files), ["otio", "fcpxml"]);
  const media = fs.readdirSync(path.join(dir, "timeline", "media")).sort();
  assert.deepEqual(media, ["01-intro.mp4", "02-app.mp4", "03-outro.mp4", "music.mp3", "narration-001-intro.wav", "narration-002-app.wav", "narration-003-app.wav", "sfx-pop.wav"]);
  const o = JSON.parse(fs.readFileSync(r.files.otio, "utf8"));
  const first = o.tracks.children[0].children[0].media_references.DEFAULT_MEDIA.target_url;
  assert.ok(first.endsWith("/timeline/media/01-intro.mp4"));
  assert.ok(fs.readFileSync(r.files.fcpxml, "utf8").includes("/timeline/media/02-app.mp4"));
  const only = exportTimeline({ dir, name: "demo", title: "Demo", lang: "en", size: { w: 1920, h: 1080 }, ...i, formats: { fcpxml: false } });
  assert.deepEqual(Object.keys(only.files), ["otio"]);
  fs.rmSync(dir, { recursive: true, force: true });
});

// Real parsers, when they are around: OpenTimelineIO (python) for the .otio.
test("the .otio loads in OpenTimelineIO", { skip: spawnSync("python3", ["-c", "import opentimelineio"]).status !== 0 && "opentimelineio not installed" }, () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dvk-otio-"));
  const f = path.join(dir, "t.otio");
  fs.writeFileSync(f, JSON.stringify(toOTIO(layoutTimeline(input()), { title: "Demo" })));
  const r = spawnSync("python3", ["-c", "import sys, opentimelineio as o; t = o.adapters.read_from_file(sys.argv[1]); print(o.opentime.to_seconds(t.duration()), len(t.tracks))", f], { encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout.trim(), "16.5 6");
});
