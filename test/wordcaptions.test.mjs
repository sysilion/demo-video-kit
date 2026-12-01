import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { popCues, timeWords, tokenize, toWordVTT, wordCues, wordsConfig } from "../src/captions.mjs";
import { shiftWords } from "../src/tts/index.mjs";
import { normalize } from "../src/storyboard.mjs";
import { renderWordCaptions } from "../src/compose.mjs";
import { launchBrowser } from "../src/record.mjs";

const TTS = [{ text: "Type", start: 0.1, end: 0.35 }, { text: "a", start: 0.36, end: 0.42 }, { text: "task", start: 0.44, end: 0.83 },
  { text: "and", start: 0.98, end: 1.08 }, { text: "press", start: 1.1, end: 1.38 }, { text: "add", start: 1.39, end: 1.74 }];

test("timeWords follows the voice's word boundaries, pauses included", () => {
  const w = timeWords(["Type", "a", "task,", "and", "press", "add."], 1.8, TTS);
  assert.deepEqual(w.map((x) => x.start), [0.1, 0.36, 0.44, 0.98, 1.1, 1.39]);
  assert.equal(w[2].end, 0.83);           // the comma pause stays a pause
  assert.equal(w[5].end, 1.74);
});

test("timeWords warps through boundaries when captions and speech are tokenized differently", () => {
  // caption "p95" is spoken as "P 95": two voice words, one caption word
  const w = timeWords(["p95", "latency"], 2, [{ text: "P", start: 0, end: 0.3 }, { text: "95", start: 0.3, end: 1.0 }, { text: "latency", start: 1.2, end: 1.9 }]);
  assert.equal(w[0].start, 0);
  assert.equal(w[0].end, 1.0);
  assert.equal(w[1].start, 1.2);
});

test("timeWords estimates by spoken characters without boundaries", () => {
  const w = timeWords(["aa", "bbbb", "cc"], 4);
  assert.deepEqual(w.map((x) => [x.start, x.end]), [[0, 1], [1, 3], [3, 4]]);
  for (let i = 1; i < w.length; i++) assert.ok(w[i].start >= w[i - 1].start);
});

test("tokenize: Korean splits on spaces, Japanese/Chinese are segmented, punctuation stays attached", () => {
  assert.deepEqual(tokenize("할 일을 입력하고, 추가", "ko").map((t) => t.text), ["할", "일을", "입력하고,", "추가"]);
  const ja = tokenize("今日は新しい機能です。", "ja");
  assert.ok(ja.length >= 3);
  assert.equal(ja.map((t) => t.text).join(""), "今日は新しい機能です。");
  assert.ok(ja.every((t) => t.glue === ""));
  assert.ok(ja.at(-1).text.endsWith("。"));
});

test("wordCues: chunks break on word boundaries and keep every word", () => {
  const cue = { text: "할 일을 입력하고, 추가 버튼을 누르세요.", start: 10, end: 13 };
  const cs = wordCues(cue, 16, 2, { lang: "ko" });
  assert.ok(cs.length >= 2);
  assert.equal(cs[0].start, 10);
  assert.equal(cs.at(-1).end, 13);
  for (let i = 1; i < cs.length; i++) assert.equal(cs[i].start, cs[i - 1].end);
  assert.equal(cs.flatMap((c) => c.words.map((w) => w.text)).join(" "), cue.text);
  for (const c of cs) { assert.ok(c.lines.length <= 2); for (const w of c.words) assert.ok(w.start >= c.start - 1e-6 && w.line < 2); }
});

test("popCues: at most N words, split after punctuation, contiguous", () => {
  const cs = popCues({ text: "Type a task, and press add.", start: 10, end: 11.8, words: TTS }, 2);
  assert.deepEqual(cs.map((c) => c.text), ["Type a", "task,", "and press", "add."]);
  assert.equal(cs[0].start, 10);
  assert.equal(cs[1].start, 10.44);
  assert.equal(cs.at(-1).end, 11.8);
  assert.ok(popCues({ text: "one two three four five six", start: 0, end: 3 }, 9).every((c) => c.words.length <= 3));
});

test("wordsConfig and style defaults", () => {
  assert.equal(wordsConfig(false), null);
  assert.equal(wordsConfig("off"), null);
  assert.equal(wordsConfig(true).mode, "highlight");
  assert.deepEqual(wordsConfig({ mode: "pop", max: 7 }), { mode: "pop", max: 3 });
  const sb = (extra, opts) => normalize({ title: "t", scenes: [{ title: "x", narration: "Hi." }], ...extra }, opts);
  assert.equal(wordsConfig(sb({}).captions.words), null);
  assert.equal(wordsConfig(sb({ style: "meme-shorts" }).captions.words).mode, "pop");
  assert.equal(wordsConfig(sb({ style: "dev-explainer-kr" }).captions.words).mode, "highlight");
  assert.equal(wordsConfig(sb({ style: "meme-shorts", captions: { words: false } }).captions.words), null);
  assert.equal(wordsConfig(sb({}, { words: "pop" }).captions.words).mode, "pop");
});

test("toWordVTT writes karaoke timestamps and escapes markup", () => {
  const vtt = toWordVTT(wordCues({ text: "a <b> c", start: 1, end: 2.5 }, 40, 2));
  assert.match(vtt, /^WEBVTT\n\n00:00:01\.000 --> 00:00:02\.500\n<c>a<\/c> <00:00:0\d\.\d{3}><c>&lt;b&gt;<\/c> <00:00:0\d\.\d{3}><c>c<\/c>\n/);
});

test("shiftWords moves boundaries by the trimmed lead-in and clamps to the wav", () => {
  assert.deepEqual(shiftWords([{ text: "a", start: 0.1, end: 0.4 }, { text: "b", start: 0.5, end: 1.3 }], 0.1, 1.0),
    [{ text: "a", start: 0, end: 0.3 }, { text: "b", start: 0.4, end: 1.0 }]);
});

test("renderWordCaptions: one strip per word state, one ffconcat track (Korean)", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dvk-words-"));
  const browser = await launchBrowser();
  try {
    const cues = wordCues({ text: "할 일을 입력하고, 추가 버튼을 누르세요.", start: 1, end: 4 }, 40, 2, { lang: "ko" });
    const size = { w: 640, h: 360 };
    const tr = await renderWordCaptions(browser, cues, size, dir, {}, { mode: "highlight" }, { total: 6 });
    const text = fs.readFileSync(tr.concat, "utf8");
    const files = [...text.matchAll(/^file '(.+)'$/gm)].map((m) => m[1]);
    const durs = [...text.matchAll(/^duration ([\d.]+)$/gm)].map((m) => +m[1]);
    assert.equal(files.filter((f) => /w\d+\.png$/.test(f)).length, 6);       // six words, six states
    assert.ok(files[0].endsWith("blank.png") && files.at(-1).endsWith("blank.png"));
    assert.ok(Math.abs(durs.reduce((a, b) => a + b, 0) - 6) < 0.01);         // the track covers the whole video
    assert.ok(Math.abs(durs[0] - 1) < 0.01);                                 // blank until the first cue
    assert.equal(tr.cues.length, 1);
    assert.ok(tr.cues[0].w > 100 && tr.cues[0].w <= size.w * 0.86 + 2 && tr.cues[0].h < tr.h);
    // states differ from each other (a different word is lit)
    const a = fs.readFileSync(files[1]), b = fs.readFileSync(files[2]);
    assert.ok(!a.equals(b));
  } finally { await browser.close(); fs.rmSync(dir, { recursive: true, force: true }); }
});
