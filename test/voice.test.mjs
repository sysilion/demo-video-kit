import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { alignLines, cleanFilter, cutLine, letters, lineKey, lineSpans, lineWords, prepareRecorded } from "../src/voice.mjs";
import { findAsr, normalizeWords, parseWhisperCpp, transcribe } from "../src/asr.mjs";
import { normalize, StoryboardError } from "../src/storyboard.mjs";
import { build } from "../src/build.mjs";
import { has, probeDuration } from "../src/util.mjs";

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "dvk-voice-"));
const W = (list) => list.map(([text, start, end]) => ({ text, start, end }));

test("engine discovery and transcript formats", () => {
  const none = () => null;
  assert.equal(findAsr({ env: { DVK_ASR: "off" }, hasCmd: () => "/bin/x", fresh: true }), null);
  assert.equal(findAsr({ env: {}, hasCmd: none, fresh: true }), null);
  assert.deepEqual(findAsr({ env: {}, hasCmd: (c) => (c === "uvx" ? "/bin/uvx" : null), fresh: true }), { kind: "faster-whisper", py: ["uvx", "--from", "faster-whisper", "python"] });
  assert.deepEqual(findAsr({ env: {}, hasCmd: (c) => (c === "python3" ? "/bin/python3" : null), pyHas: () => true, fresh: true }), { kind: "faster-whisper", py: ["python3"] });
  const cpp = parseWhisperCpp({ result: { language: "en" }, transcription: [{ text: " Meet", offsets: { from: 0, to: 180 } }, { text: "[BLANK_AUDIO]", offsets: { from: 180, to: 400 } }, { text: " Tasklet.", offsets: { from: 400, to: 900 } }] });
  assert.deepEqual(cpp.words, W([["Meet", 0, 0.18], ["Tasklet.", 0.4, 0.9]]));
  assert.deepEqual(normalizeWords({ segments: [{ words: [{ word: " hi", start: 0, end: 0.2 }] }] }), W([["hi", 0, 0.2]]));
});

test("alignLines: script lines find their place in a transcript with misheard words, an aside and a missing line", () => {
  const words = W([["Okay,", 0, 0.3], ["take", 0.3, 0.5], ["two.", 0.5, 0.8],
    ["Meet", 1.2, 1.4], ["Task", 1.4, 1.7], ["Lit.", 1.7, 2.0],
    ["A", 2.6, 2.7], ["to-do", 2.7, 3.0], ["list", 3.0, 3.2], ["that", 3.2, 3.4], ["stays", 3.4, 3.7], ["out", 3.7, 3.9], ["of", 3.9, 4.0], ["your", 4.0, 4.2], ["way.", 4.2, 4.6],
    ["Tick", 6.0, 6.2], ["a", 6.2, 6.3], ["box,", 6.3, 6.6], ["and", 6.7, 6.8], ["it's", 6.8, 7.0], ["done.", 7.0, 7.4]]);
  const lines = ["Meet Tasklet.", "A to-do list that stays out of your way.", "It syncs across all of your devices.", "Tick a box, and it's done."];
  const a = alignLines(lines, words);
  assert.deepEqual(a.map((x) => x && [x.start, x.end]), [[1.2, 2.0], [2.6, 4.6], null, [6.0, 7.4]]);
  assert.ok(a[0].coverage >= 0.9 && a[1].coverage >= 0.9 && a[3].coverage === 1);
  const spans = lineSpans(a, 8);
  assert.deepEqual([spans[0].cutStart, spans[0].cutEnd], [1.12, 2.14]);
  assert.equal(spans[2], null);
  assert.ok(spans[1].cutStart >= 2.3 && spans[1].cutEnd <= 5.3, "cuts never reach into a neighbouring line");
  assert.deepEqual(lineWords(words, spans[0], { duration: 0.9, lead: 0.05 }).map((w) => w.start), [0.03, 0.23, 0.53]);
  assert.deepEqual(letters("할 일, 2개!"), ["할", "일", "2", "개"]);
  // Korean aligns the same way (no spaces needed between matching characters)
  const ko = alignLines(["할 일을 입력하세요.", "바로 추가됩니다."], W([["할일을", 0, 0.5], ["입력하세요", 0.5, 1.2], ["바로", 1.6, 1.9], ["추가됩니다", 1.9, 2.6]]));
  assert.deepEqual(ko.map((x) => [x.start, x.end]), [[0, 1.2], [1.6, 2.6]]);
  assert.match(cleanFilter(), /afftdn.*loudnorm/);
  assert.ok(!/afftdn|loudnorm/.test(cleanFilter({ denoise: false, normalize: false })));
});

test("storyboard: voice: recorded with a take, per-scene files, and clear errors", () => {
  const sb = normalize({ title: "T", voice: "recorded", recording: "./take.wav", scenes: [{ id: "a", title: "x", narration: "One. Two." },
    { id: "b", title: "y", narration: "Three.", recording: ["b1.wav"] }, { id: "c", title: "z", narration: "Four.", voice: "tts" }] }, { baseDir: "/p" });
  assert.equal(sb.recording.take, "/p/take.wav");
  assert.equal(sb.voice.backend, "edge", "the TTS voice stays configured as the fallback");
  assert.deepEqual(sb.scenes[1].recording, { lines: ["/p/b1.wav"] });
  assert.equal(sb.scenes[2].voiceMode, "tts");
  assert.throws(() => normalize({ title: "T", voice: "recorded", scenes: [{ id: "a", title: "x" }] }), StoryboardError);
  assert.throws(() => normalize({ title: "T", scenes: [{ id: "a", title: "x", narration: "One.", voice: "recorded" }] }), /needs `recording:`/);
  assert.throws(() => normalize({ title: "T", scenes: [{ id: "a", title: "x", narration: "One.", recording: ["a.wav", "b.wav"] }] }), /2 files but narration has 1/);
  const perLang = normalize({ title: "T", languages: ["ko", "en"], recording: { ko: "ko.wav", en: "en.wav" }, scenes: [{ id: "a", title: "x" }] }, { baseDir: "/p", lang: "en" });
  assert.equal(perLang.recording.take, "/p/en.wav");
});

// A "recording": three tones separated by silence, with a sidecar transcript that says where the words are.
function fakeTake(dir) {
  const take = path.join(dir, "take.wav");
  const r = spawnSync("ffmpeg", ["-y", "-v", "error", "-f", "lavfi", "-i",
    "aevalsrc='0.3*sin(2*PI*220*t)*between(t,1,2.2)+0.3*sin(2*PI*330*t)*between(t,3,4.5)+0.3*sin(2*PI*440*t)*between(t,6,6.8)':d=8:s=48000", take], { encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  fs.writeFileSync(`${take}.words.json`, JSON.stringify(W([["First", 1.0, 1.5], ["line.", 1.5, 2.2], ["The", 3.0, 3.3], ["second", 3.3, 3.9], ["line.", 3.9, 4.5], ["Unscripted", 6.0, 6.8]])));
  return take;
}

test("a sidecar transcript stands in for whisper; cutLine trims, cleans and reports the lead it removed", { skip: !has("ffmpeg") }, async () => {
  const d = tmp(), take = fakeTake(d);
  const t = await transcribe(take, { engine: null });
  assert.equal(t.engine, "sidecar");
  assert.equal(t.words.length, 6);
  const cut = await cutLine(take, { start: 0.9, end: 2.35, cacheDir: path.join(d, "c") });
  assert.ok(Math.abs(cut.duration - 1.26) < 0.12, `duration ${cut.duration}`);   // the tone plus the short margins the trim leaves
  assert.ok(Math.abs(cut.lead - 0.1) < 0.08, `lead ${cut.lead}`);
  assert.deepEqual(await cutLine(take, { start: 0.9, end: 2.35, cacheDir: path.join(d, "c") }), cut, "cached");
});

test("build with voice: recorded: the take drives timing and captions, a line that was not read falls back to TTS", { skip: !has("ffmpeg") }, async () => {
  const d = tmp(); fakeTake(d);
  const sb = normalize({ title: "Own voice", voice: { backend: "recorded", tts: "mock" }, recording: "take.wav", check: { ocr: false }, qa: false,
    outputs: { formats: ["16x9"], gif: false, thumbnail: false, timeline: false }, video: { width: 320, height: 180, fps: 15 },
    scenes: [{ id: "a", title: "One", narration: ["First line.", "The second line."] }, { id: "b", title: "Two", narration: "This sentence was never recorded." }] }, { baseDir: d });
  const rec = await prepareRecorded(sb, sb.scenes);
  assert.deepEqual(rec.stats, { found: 2, missing: 1 });
  const first = rec.get(lineKey("a", "First line."));
  assert.ok(Math.abs(first.duration - 1.2) < 0.15 && first.words.length === 2 && first.recorded);
  const logs = [];
  const r = await build(sb, { check: false, fast: true, log: (m) => logs.push(m) });
  assert.deepEqual([r.voice.recorded, r.voice.synthesized], [2, 1]);
  assert.match(logs.join("\n"), /recorded voice: 2 line\(s\) from your recording, 1 fall back to TTS/);
  assert.match(logs.join("\n"), /"This sentence was never recorded\." was not found/);
  // scene a: lead 0.4 + 1.2 + gap 0.35 + 1.5 → narration ≈ 3.45s, from the recording rather than an estimate
  assert.ok(Math.abs(r.scenes[0].narration - 3.45) < 0.3, `narration ${r.scenes[0].narration}`);
  const vtt = fs.readFileSync(r.files.wordsVtt, "utf8");
  assert.match(vtt, /First/);
  // the recorded tones are in the final mix (the mock TTS alone would be silent)
  const vol = spawnSync("ffmpeg", ["-hide_banner", "-i", r.files["16x9"], "-t", "3", "-af", "volumedetect", "-f", "null", "-"], { encoding: "utf8" }).stderr;
  assert.ok(parseFloat(/max_volume: (-?[\d.]+)/.exec(vol)[1]) > -30, vol.slice(-200));
  assert.ok(probeDuration(r.files["16x9"]) > 5);
});
