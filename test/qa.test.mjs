import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { avIssues, boxContrast, captionChars, contrastRatio, cpsLimits, freezeIssues, loudnessIssues, parseBlack, parseEbur128, parseFreeze,
  parseSilence, readingSpeed, relLuminance, runQa, sceneAt, score, silenceIssues, toMarkdown } from "../src/qa.mjs";
import { levelTo } from "../src/compose.mjs";
import { has } from "../src/util.mjs";

test("ebur128 summary: integrated loudness, range and true peak; silence reads as -inf", () => {
  const out = `[Parsed_ebur128_0 @ 0x1] Summary:\n\n  Integrated loudness:\n    I:         -15.9 LUFS\n    Threshold: -26.2 LUFS\n\n  Loudness range:\n    LRA:         3.4 LU\n\n  True peak:\n    Peak:       -1.6 dBFS\n`;
  assert.deepEqual(parseEbur128(out), { integrated: -15.9, lra: 3.4, truePeak: -1.6 });
  assert.equal(parseEbur128(out.replace("-1.6", "-inf")).truePeak, -Infinity);
  assert.equal(parseEbur128("nothing"), null);
});

test("blackdetect, freezedetect and silencedetect logs become spans", () => {
  assert.deepEqual(parseBlack("[blackdetect @ 0x] black_start:1.5 black_end:3 black_duration:1.5"), [{ start: 1.5, end: 3 }]);
  const fz = "lavfi.freezedetect.freeze_start: 2\nlavfi.freezedetect.freeze_duration: 4\nlavfi.freezedetect.freeze_end: 6\nlavfi.freezedetect.freeze_start: 9";
  assert.deepEqual(parseFreeze(fz, 12), [{ start: 2, end: 6 }, { start: 9, end: 12 }]);   // still frozen at the end of the file
  assert.deepEqual(parseSilence("silence_start: -0.01\nsilence_end: 1.2 | silence_duration: 1.21\nsilence_start: 8", 10), [{ start: 0, end: 1.2 }, { start: 8, end: 10 }]);
});

test("reading speed: CJK-aware character counts and limits", () => {
  assert.equal(captionChars("Type a task", "en"), 11);
  assert.equal(captionChars("할 일을 입력", "ko"), 5);
  assert.ok(cpsLimits("ko").warn < cpsLimits("en").warn);
  assert.equal(cpsLimits("ja-JP").warn, cpsLimits("ja").warn);
  const en = readingSpeed([{ start: 0, end: 2, text: "Short one." }, { start: 2, end: 3, text: "This caption is far too long to read in one single second." }], "en");
  assert.equal(en.issues.length, 1);
  assert.equal(en.issues[0].severity, "error");
  assert.equal(en.issues[0].t, 2);
  // the same pace is fine in English and too fast in Korean
  const cue = [{ start: 0, end: 1, text: "가나다라마바사아자차카타파하" }];   // 14 characters in a second
  assert.equal(readingSpeed(cue, "ko").issues[0].severity, "warn");
  assert.equal(readingSpeed([{ start: 0, end: 1, text: "abcdefghijklmn" }], "en").issues.length, 0);
});

test("WCAG contrast: luminance, ratio, and text/background split of a pixel box", () => {
  assert.equal(Math.round(contrastRatio(relLuminance([255, 255, 255]), relLuminance([0, 0, 0]))), 21);
  const box = (text, bg, share = 0.2) => { const n = 400, b = Buffer.alloc(n * 3); for (let i = 0; i < n; i++) b.set(i < n * share ? text : bg, i * 3); return b; };
  const good = boxContrast(box([255, 255, 255], [10, 10, 14]));
  assert.ok(good.ratio > 15);
  assert.deepEqual(good.text, [255, 255, 255]);
  const bad = boxContrast(box([150, 150, 150], [120, 120, 120]));
  assert.ok(bad.ratio < 2, String(bad.ratio));
  assert.equal(boxContrast(box([9, 9, 9], [9, 9, 9])), null, "a flat box has no text to measure");
});

test("frozen picture: a warning in recordings, a note on cards, and planned pads do not count", () => {
  const scenes = [{ id: "intro", type: "card", start: 0, duration: 8 }, { id: "app", type: "browser", start: 8, duration: 12, pad: 0 }, { id: "end", type: "browser", start: 20, duration: 10, pad: 6 }];
  const out = freezeIssues([{ start: 1, end: 7.5 }, { start: 10, end: 17 }, { start: 23, end: 30 }], scenes);
  assert.deepEqual(out.map((i) => [i.scene, i.severity]), [["app", "warn"]]);
  assert.equal(sceneAt(scenes, 9).id, "app");
});

test("silence: gaps, dropouts under narration, and a fully silent track", () => {
  const narration = [{ start: 1, end: 5 }];
  const r = silenceIssues([{ start: 2, end: 4.5 }, { start: 10, end: 16 }, { start: 20, end: 21 }], { narration, total: 30 });
  assert.deepEqual(r.map((i) => i.kind), ["dropout", "silence"]);
  assert.equal(silenceIssues([{ start: 0, end: 30 }], { narration, total: 30 })[0].kind, "silent");
  assert.deepEqual(silenceIssues([{ start: 0, end: 30 }], { hasVoice: false, total: 30 }), []);
});

test("loudness, A/V mismatch and the score", () => {
  assert.deepEqual(loudnessIssues({ integrated: -14.3, truePeak: -1.4 }), []);
  assert.equal(loudnessIssues({ integrated: -16.5, truePeak: -1.4 })[0].severity, "warn");
  assert.equal(loudnessIssues({ integrated: -22, truePeak: 0.3 }).map((i) => i.severity).join(), "error,error");
  assert.deepEqual(loudnessIssues({ integrated: -70, truePeak: -Infinity }), [], "silence is reported once, by the silence check");
  assert.equal(avIssues(10, 10.05).length, 0);
  assert.equal(avIssues(10, 10.3)[0].severity, "warn");
  assert.equal(avIssues(10, 12)[0].severity, "error");
  assert.equal(score([{ severity: "error" }, { severity: "warn" }, { severity: "info" }]), 80);
});

const ff = (args) => { const r = spawnSync("ffmpeg", ["-y", "-v", "error", ...args], { encoding: "utf8" }); assert.equal(r.status, 0, r.stderr); };

test("levelTo lands a mix on -14 LUFS with the true peak under -1 dBTP", { skip: !has("ffmpeg") }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dvk-qa-"));
  const src = path.join(dir, "quiet.wav"), out = path.join(dir, "level.wav");
  ff(["-f", "lavfi", "-i", "sine=f=440:d=6", "-ar", "48000", "-ac", "2", src]);
  const r = await levelTo(src, out, { target: -14, truePeak: -1 });
  assert.ok(r.gain > 5);
  const m = parseEbur128(spawnSync("ffmpeg", ["-hide_banner", "-nostats", "-i", out, "-af", "ebur128=peak=true:framelog=verbose", "-f", "null", "-"], { encoding: "utf8" }).stderr);
  assert.ok(Math.abs(m.integrated + 14) < 1, `integrated ${m.integrated}`);
  assert.ok(m.truePeak <= -0.9, `peak ${m.truePeak}`);
});

test("runQa on a build directory: black frames, a stuck recording, loud audio and a fast caption are all reported with scenes", { skip: !has("ffmpeg") }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dvk-qa-"));
  fs.mkdirSync(path.join(dir, "work"));
  const video = path.join(dir, "demo.mp4");
  // 0-4s moving test pattern with a caption box, 4-6s black, 6-14s a frozen frame; tone throughout, then 5s silence
  ff(["-f", "lavfi", "-i", "testsrc2=s=640x360:r=25:d=4", "-f", "lavfi", "-i", "color=black:s=640x360:r=25:d=2", "-f", "lavfi", "-i", "testsrc2=s=640x360:r=25:d=0.04",
    "-f", "lavfi", "-i", "sine=f=330:d=9,volume=0.9", "-filter_complex",
    "[0:v]drawbox=x=170:y=300:w=300:h=40:color=0x202020:t=fill,drawbox=x=200:y=312:w=240:h=16:color=0x505050:t=fill[a];[2:v]tpad=stop_mode=clone:stop_duration=8[c];[a][1:v][c]concat=n=3:v=1[v];[3:a]apad=whole_dur=14[au]",
    "-map", "[v]", "-map", "[au]", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", "-t", "14", video]);
  fs.writeFileSync(path.join(dir, "report.json"), JSON.stringify({ title: "Demo", lang: "en", total: 14, files: { "16x9": video },
    scenes: [{ id: "intro", type: "card", start: 0, duration: 6 }, { id: "app", type: "browser", start: 6, duration: 8, pad: 0 }] }));
  fs.writeFileSync(path.join(dir, "work", "qa-inputs.json"), JSON.stringify({ video, size: { w: 640, h: 360 },
    captions: [{ start: 0.5, end: 1, text: "A caption that nobody could read in half a second." }],
    captionBoxes: [{ start: 1, end: 3, text: "low contrast", x: 170, y: 300, w: 300, h: 40 }],
    narration: [{ start: 0.4, end: 8, scene: "intro" }, { start: 10, end: 13, scene: "app" }], textBoxes: [] }));
  const logs = [];
  const r = await runQa({ dir, log: (m) => logs.push(m) });
  const kinds = r.issues.map((i) => i.kind);
  for (const k of ["loudness", "reading-speed", "contrast", "black", "frozen", "dropout"]) assert.ok(kinds.includes(k), `${k} missing from ${kinds}`);
  assert.equal(r.issues.find((i) => i.kind === "frozen").scene, "app");
  assert.equal(r.issues.find((i) => i.kind === "black").scene, "intro");
  assert.ok(r.issues.find((i) => i.kind === "dropout").t >= 9);
  assert.ok(r.score < 60 && r.ok, "not strict: the report never fails the build");
  assert.ok(fs.existsSync(r.files.json) && /\| frozen picture \|/.test(fs.readFileSync(r.files.markdown, "utf8")));
  assert.match(toMarkdown(r), /\[?app\]?/);
  const strict = await runQa({ dir, strict: true, log: () => {}, write: false });
  assert.equal(strict.ok, false);
});
