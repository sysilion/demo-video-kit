import test from "node:test";
import assert from "node:assert/strict";
import { chunkCue, textWidth, toSRT, toVTT, wrap } from "../src/captions.mjs";
import { framesToConcat } from "../src/record.mjs";
import { findForbidden, findMissing } from "../src/check.mjs";

test("CJK counts double width", () => {
  assert.equal(textWidth("abc"), 3);
  assert.equal(textWidth("한글"), 4);
});

test("wrap balances two lines and respects width", () => {
  const lines = wrap("The trigger was a nightly report job that exhausted the shared pool", 42);
  assert.equal(lines.length, 2);
  for (const l of lines) assert.ok(textWidth(l) <= 42);
  assert.ok(Math.abs(textWidth(lines[0]) - textWidth(lines[1])) < 12);
  const ko = wrap("모든 데이터는 먼저 기기에 저장되고, 이후 다른 기기와 동기화됩니다.", 36);
  for (const l of ko) assert.ok(textWidth(l) <= 36);
  assert.deepEqual(wrap("short", 42), ["short"]);
  // no spaces (Chinese): broken by character
  assert.ok(wrap("这是一个没有空格的很长很长很长很长很长很长的句子", 20).every((l) => textWidth(l) <= 20));
});

test("chunkCue splits long cues proportionally in time", () => {
  const text = "word ".repeat(40).trim();
  const parts = chunkCue({ start: 10, end: 20, text }, 30, 2);
  assert.ok(parts.length > 1);
  assert.equal(parts[0].start, 10);
  assert.equal(parts.at(-1).end, 20);
  for (let i = 1; i < parts.length; i++) assert.ok(Math.abs(parts[i].start - parts[i - 1].end) < 1e-9);
});

test("SRT and VTT formatting", () => {
  const cues = [{ start: 0.4, end: 61.25, lines: ["Hello", "world"] }];
  assert.equal(toSRT(cues), "1\n00:00:00,400 --> 00:01:01,250\nHello\nworld\n");
  assert.ok(toVTT(cues).startsWith("WEBVTT\n\n00:00:00.400 --> 00:01:01.250\nHello\nworld"));
});

test("framesToConcat covers the window exactly", () => {
  const frames = [{ t: 99.5, f: "a" }, { t: 100.2, f: "b" }, { t: 101, f: "c" }, { t: 104, f: "late" }];
  const txt = framesToConcat(frames, 100, 102);
  const durs = [...txt.matchAll(/duration ([\d.]+)/g)].map((m) => +m[1]);
  assert.ok(Math.abs(durs.reduce((a, b) => a + b, 0) - 2) < 1e-6);
  assert.ok(txt.includes("file 'a'") && !txt.includes("late"));
});

test("check: secrets and forbidden words are caught, expectations verified", () => {
  const src = [
    { kind: "dom", scene: "a", where: "a", text: "token ghp_" + "x".repeat(36) + " and Lorem Ipsum" },
    { kind: "ocr", scene: "b", where: "b", text: "Welcome to Tas klet" },
  ];
  const hits = findForbidden(src, { forbid: ["lorem ipsum", "/hunter\\d/"] });
  assert.deepEqual(hits.map((h) => h.rule).sort(), ["GitHub token", 'forbidden "lorem ipsum"']);
  assert.ok(!hits[0].match.includes("x".repeat(20)), "matches are redacted in reports");
  assert.deepEqual(findMissing(src, [{ text: "Tasklet" }, { text: "Nope" }, { text: "Welcome", scene: "a" }]).map((m) => m.text), ["Nope", "Welcome"]);
  assert.equal(findForbidden([{ text: "a normal sentence about keys" }], {}).length, 0);
});
