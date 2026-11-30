import test from "node:test";
import assert from "node:assert/strict";
import { estimateActions, parseLength, plan, sceneLength } from "../src/planner.mjs";
import { shortenLine, shortenSimple } from "../src/shorten.mjs";
import { deepMerge, PRESETS, resolveStyle } from "../src/styles.mjs";
import { normalize, rateMul } from "../src/storyboard.mjs";

const sc = (id, audio, extra = {}) => ({ id, audio: typeof audio === "number" ? { medium: audio } : audio, hold: 0.6, transition: 0.5, ...extra });

test("parseLength accepts numbers, units, clock and presets", () => {
  assert.equal(parseLength(30), 30);
  assert.equal(parseLength("45s"), 45);
  assert.equal(parseLength("1m30s"), 90);
  assert.equal(parseLength("1:30"), 90);
  assert.equal(parseLength("2m"), 120);
  assert.equal(parseLength("short"), 30);
  assert.equal(parseLength("teaser"), 15);
  assert.equal(parseLength(null), null);
  assert.throws(() => parseLength("soon"));
});

test("plan: picks shorter variants for low-priority scenes first", () => {
  const scenes = [
    sc("intro", { short: 2, medium: 4, long: 8 }, { priority: 8 }),
    sc("demo", { short: 6, medium: 10, long: 14 }, { priority: 9 }),
    sc("extra", { short: 3, medium: 7 }, { priority: 2 }),
  ];
  const p = plan(scenes, 20);
  assert.ok(p.within, JSON.stringify(p));
  const v = Object.fromEntries(p.scenes.map((s) => [s.id, s.variant]));
  assert.equal(v.extra, "short", "lowest priority shortened first");
  assert.ok(Math.abs(p.total - 20) <= 1);
});

test("plan: drops lowest-priority optional scenes but never required ones", () => {
  const scenes = [sc("a", 5, { required: true }), sc("b", 5, { priority: 1 }), sc("c", 5, { priority: 3 }), sc("d", 5, { required: true })];
  const p = plan(scenes, 14);
  assert.deepEqual(p.dropped, ["b"]);
  assert.ok(p.within);
  const q = plan(scenes, 3);
  assert.ok(!q.within, "two required 5s scenes can't fit 3s");
  assert.ok(q.scenes.find((s) => s.id === "a").included && q.scenes.find((s) => s.id === "d").included);
  assert.match(q.notes.at(-1), /cannot shorten/);
});

test("plan: speeds narration up within bounds before dropping", () => {
  const scenes = [sc("a", 10, { required: true }), sc("b", 10, { required: true })];
  const p = plan(scenes, 18.5);
  assert.ok(p.rate > 1 && p.rate <= 1.15, `rate ${p.rate}`);
  assert.ok(p.within);
  assert.deepEqual(p.dropped, []);
});

test("plan: fills a long target with long variants, slower read, then padding", () => {
  const scenes = [sc("a", { medium: 5, long: 9 }), sc("b", 5)];
  const p = plan(scenes, 30);
  assert.equal(p.scenes[0].variant, "long");
  assert.ok(p.rate < 1 && p.rate >= 0.87);
  assert.ok(Math.abs(p.total - 30) < 0.05, `total ${p.total}`);
  assert.ok(p.scenes.some((s) => s.extra > 0));
});

test("plan: action-bound scenes and trims", () => {
  const s = sc("ui", 3, { actions: 8, pauses: 4, required: true });
  assert.equal(sceneLength(s, { variant: { ui: "medium" }, rate: 1, holdScale: 1, pauseScale: 1, extra: {}, included: { ui: true } }), 12.3);
  const p = plan([s], 10.5);
  assert.ok(p.pauseScale < 1, "pauses trimmed");
  assert.ok(p.within, JSON.stringify(p));
});

test("plan: respects max and fixed", () => {
  const p = plan([sc("a", 2, { max: 4 }), sc("b", 2, { fixed: 6 })], 40);
  assert.ok(p.scenes[0].duration <= 4.01);
  assert.equal(p.scenes[1].duration, 6);
  assert.ok(!p.within);
  assert.match(p.notes.join(" "), /cannot lengthen/);
});

test("estimateActions: cues, typing and pauses", () => {
  const scene = { type: "browser", actions: [
    { verb: "click", click: "#q" }, { verb: "type", type: "hello world" }, { verb: "cue", cue: 1 }, { verb: "pause", pause: 2 },
  ] };
  const e = estimateActions(scene, [0.4, 6]);
  assert.ok(Math.abs(e.total - 8) < 0.01, `${e.total}`);
  assert.equal(e.pauses, 2);
  assert.ok(estimateActions(scene, [0.4, 6], { pauseScale: 0.5 }).total < e.total);
  assert.equal(estimateActions({ type: "card", bullets: ["a", "b"] }).total, 2.2);
});

test("shortenSimple keeps line count and trims", () => {
  assert.equal(shortenLine("So, this is fast. It is also tiny."), "This is fast.");
  assert.equal(shortenLine("Short."), "Short.");
  assert.equal(shortenLine("그리고 이제 데이터를 저장합니다. 동기화도 됩니다."), "데이터를 저장합니다.");
  const out = shortenSimple([{ text: "One. Two.", say: "One. Two.", caption: "One. Two." }, { text: "Three.", say: "Three.", caption: null }]);
  assert.equal(out.length, 2);
  assert.equal(out[0].text, "One.");
  assert.equal(out[1].caption, null);
});

test("styles: presets, extends, per-field and per-scene overrides", () => {
  for (const k of ["clean", "dev", "promo", "tutorial", "shorts"]) assert.ok(PRESETS[k]);
  const custom = { brand: { extends: "promo", theme: { accent: "#ff0000" } }, clean: { transition: { duration: 1 } } };
  const b = resolveStyle("brand", custom);
  assert.equal(b.theme.accent, "#ff0000");
  assert.equal(b.theme.preset, "sunset", "inherits promo");
  assert.equal(resolveStyle("clean", custom).transition.duration, 1);
  assert.equal(resolveStyle("clean", custom).transition.type, "fade", "redefining a built-in extends it");
  assert.throws(() => resolveStyle("nope"), /unknown style/);
  assert.deepEqual(deepMerge({ a: { b: 1, c: 2 } }, { a: { c: 3 } }), { a: { b: 1, c: 3 } });

  const sb = normalize({ style: "promo", theme: { accent: "#123456" }, transition: "fade",
    scenes: [{ title: "a" }, { title: "b", style: "tutorial" }, { title: "c", card: { align: "left" } }] }, { baseDir: "." });
  assert.equal(sb.theme.accent, "#123456", "storyboard field beats preset");
  assert.equal(sb.theme.preset, "sunset");
  assert.equal(sb.scenes[0].transition.type, "fade");
  assert.equal(sb.scenes[0].transition.duration, 0.28, "string transition keeps preset speed");
  assert.equal(sb.scenes[1].card.stepNumbers, true, "scene style");
  assert.equal(sb.scenes[1].theme.preset, "light");
  assert.equal(sb.scenes[2].card.align, "left");
  assert.equal(sb.scenes[2].card.kinetic, true);
  assert.equal(sb.voice.rate, 1.1);
  assert.equal(sb.voice.voice, "en-US-AndrewNeural");
  const cli = normalize({ style: "promo", scenes: [{ title: "a" }] }, { baseDir: ".", style: "shorts" });
  assert.equal(cli.style, "shorts");
  assert.equal(cli.video.height, 1920);
  assert.deepEqual(cli.outputs.formats, ["9x16"]);
});

test("rateMul", () => {
  assert.equal(rateMul("+10%"), 1.1);
  assert.equal(rateMul("-5%"), 0.95);
  assert.equal(rateMul(1.2), 1.2);
  assert.equal(rateMul(undefined), 1);
});

test("narration variants parse and must agree on line count when cues are used", () => {
  const sb = normalize({ scenes: [{ title: "a", narration: { short: "Hi.", long: "Hello there. Welcome." } }] }, { baseDir: "." });
  assert.deepEqual(Object.keys(sb.scenes[0].variants), ["short", "long"]);
  assert.equal(sb.scenes[0].lines.length, 2, "defaults to medium, else long");
  assert.throws(() => normalize({ scenes: [{ url: "x", actions: [{ cue: 1 }], narration: { short: ["a"], medium: ["a", "b"] } }] }, { baseDir: "." }), /same number of lines/);
});
