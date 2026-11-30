import test from "node:test";
import assert from "node:assert/strict";
import { buildCues, chapters, clampTransition, placeCues, sceneDuration, splitSentences, timeline } from "../src/timing.mjs";

test("splitSentences: english, korean, decimals and domains", () => {
  assert.deepEqual(splitSentences("Hello there. It's 3.5x faster on fly.io! Right?"),
    ["Hello there.", "It's 3.5x faster on fly.io!", "Right?"]);
  assert.deepEqual(splitSentences("안녕하세요. 데모입니다."), ["안녕하세요.", "데모입니다."]);
  assert.deepEqual(splitSentences("你好。再见！"), ["你好。", "再见！"]);
  assert.deepEqual(splitSentences("  no punctuation  "), ["no punctuation"]);
  assert.deepEqual(splitSentences(""), []);
});

test("buildCues: lead-in, gaps, total", () => {
  const { cues, audio } = buildCues([1.0, 2.0, 0.5], { lead: 0.4, gap: 0.35 });
  assert.deepEqual(cues.map((c) => [c.start, c.end]), [[0.4, 1.4], [1.75, 3.75], [4.1, 4.6]]);
  assert.equal(audio, 4.6);
  assert.deepEqual(buildCues([]), { cues: [], audio: 0 });
});

test("sceneDuration: narration vs actions vs minimum", () => {
  assert.equal(sceneDuration({ audio: 5, actions: 2, hold: 0.6 }), 5.6);
  assert.equal(sceneDuration({ audio: 3, actions: 8, hold: 0.6 }), 8.3);
  assert.equal(sceneDuration({ audio: 0.5, actions: 0, hold: 0.6, min: 2 }), 2);
  assert.equal(sceneDuration({ audio: 3, fixed: 10 }), 10);
  assert.equal(sceneDuration({ audio: 12, fixed: 10 }), 12, "narration is never cut");
});

test("timeline: transitions overlap neighbours and are clamped", () => {
  const t = timeline([4, 6, 5], [0.5, 0.5]);
  assert.deepEqual(t.starts, [0, 3.5, 9]);
  assert.equal(t.total, 14);
  assert.equal(clampTransition(2, 2, 10), 0.8);
  assert.equal(clampTransition(0, 5, 5), 0);
  assert.deepEqual(timeline([3]).starts, [0]);
  assert.equal(timeline([3, 3], [0]).total, 6);
});

test("placeCues shifts cues by scene start", () => {
  const out = placeCues([[{ start: 0.4, end: 1, text: "a" }], [{ start: 0.4, end: 2, text: "b" }]], [0, 3.5]);
  assert.deepEqual(out.map((c) => [c.start, c.end, c.scene]), [[0.4, 1, 0], [3.9, 5.5, 1]]);
});

test("chapters: first at 0, short ones merged, end filled", () => {
  const scenes = [{ chapter: "Intro" }, { chapter: "Demo" }, {}, { chapter: "Deep dive" }, { chapter: false }];
  const ch = chapters(scenes, [0, 4, 20, 30, 50], 60);
  assert.deepEqual(ch.map((c) => [c.title, c.start, c.end]), [["Intro", 0, 30], ["Deep dive", 30, 60]]);
  const ch2 = chapters([{ chapter: "A" }, { chapter: "B" }], [0, 12], 30);
  assert.deepEqual(ch2.map((c) => c.start), [0, 12]);
  assert.deepEqual(chapters([{}], [0], 5), []);
});
