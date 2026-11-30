import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { PRESETS, canvasColor, resolveStyle } from "../src/styles.mjs";
import { normalize, normalizePops, StoryboardError } from "../src/storyboard.mjs";
import { LEAD, SOUNDS, sfxArgs, sfxEvents } from "../src/sfx.mjs";
import { frameFilter } from "../src/compose.mjs";
import { chromeFor, popTime } from "../src/record.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const NEW = ["dev-explainer-kr", "whiteboard", "keynote", "news-brief", "retro-terminal", "meme-shorts"];
const sbOf = (raw, opts = {}) => normalize({ scenes: [{ title: "a" }], ...raw }, { baseDir: ROOT, ...opts });

test("new presets exist, have a look the stage knows, and resolve", () => {
  const html = fs.readFileSync(path.join(ROOT, "src/stage/stage.html"), "utf8");
  for (const k of NEW) {
    const p = PRESETS[k];
    assert.ok(p?.description, k);
    assert.ok(p.look && html.includes(`[data-dvk-look=${p.look}]`), `${k}: stage CSS for look ${p.look}`);
    assert.ok(p.voice?.edge?.en && p.voice?.edge?.ko, `${k}: voices`);
    const sb = sbOf({}, { style: k });
    assert.equal(sb.look, p.look);
    assert.equal(sb.scenes[0].look, p.look);
  }
  assert.ok(!NEW.some((k) => /coding|apple/i.test(k + PRESETS[k].description)), "no channel name in preset names");
});

test("dev-explainer-kr: lively ko voice, faster rate, flat canvas, sfx", () => {
  const sb = sbOf({ lang: "ko" }, { style: "dev-explainer-kr" });
  assert.equal(sb.voice.voice, "ko-KR-HyunsuMultilingualNeural");
  assert.ok(sb.voice.rate > 1.05 && sb.voice.rate <= 1.15);
  assert.equal(sb.motion.background.grain, 0);
  assert.deepEqual(Object.keys(sb.sfx).sort(), ["pop", "punchline", "transition", "volume"]);
  assert.ok(sb.scenes[0].transition.duration <= 0.2, "fast cuts");
});

test("presets are overridable: storyboard fields, look, sfx: false, scene chrome: false", () => {
  const sb = sbOf({ look: "whiteboard", sfx: false, theme: { preset: "light" }, voice: { ko: { voice: "ko-KR-SunHiNeural" } }, lang: "ko",
    scenes: [{ title: "a" }, { title: "b", chrome: false, look: "crt" }] }, { style: "news-brief" });
  assert.equal(sb.look, "whiteboard");
  assert.equal(sb.sfx, null);
  assert.equal(sb.theme.preset, "light");
  assert.equal(sb.voice.voice, "ko-KR-SunHiNeural");
  assert.equal(sb.scenes[0].chrome.headline, true);
  assert.equal(sb.scenes[0].chrome.label, "브리핑", "language map label");
  assert.deepEqual(sb.scenes[1].chrome, {});
  assert.equal(sb.scenes[1].look, "crt");
  const ext = resolveStyle({ extends: "keynote", theme: { preset: "light" } });
  assert.equal(ext.theme.preset, "light");
  assert.equal(canvasColor(ext.theme, "keynote"), "#fbfbfd");
  assert.equal(canvasColor(PRESETS.keynote.theme, "keynote"), "#000000");
  assert.equal(canvasColor(PRESETS["retro-terminal"].theme, "crt"), "#020c05");
});

test("meme-shorts is vertical-first with outlined captions", () => {
  const sb = sbOf({}, { style: "meme-shorts" });
  assert.equal(sb.video.height, 1920);
  assert.deepEqual(sb.outputs.formats, ["9x16"]);
  assert.equal(sb.captions.style.stroke, "#000");
  assert.equal(sb.scenes[0].popStyle.punch, true);
});

test("punchline and diagram scenes validate", () => {
  const sb = sbOf({ scenes: [
    { id: "j", type: "punchline", text: "lol", narration: "Joke." },
    { id: "d", nodes: ["Browser", { id: "s", label: "Sync" }], edges: ["browser -> s: merges"] },
  ] });
  assert.equal(sb.scenes[0].hold, 0.9);
  assert.equal(sb.scenes[0].min, 1.2);
  assert.equal(sb.scenes[1].type, "diagram", "inferred from nodes");
  assert.deepEqual(sb.scenes[1].edges[0], { from: "browser", to: "s", label: "merges" });
  assert.throws(() => sbOf({ scenes: [{ type: "punchline" }] }), StoryboardError);
  assert.throws(() => sbOf({ scenes: [{ type: "diagram", nodes: ["a"], edges: ["a -> zzz"] }] }), /unknown node "zzz"/);
  assert.throws(() => sbOf({ scenes: [{ type: "diagram", nodes: [] }] }), /nodes/);
});

test("pops normalize and time off cues", () => {
  const p = normalizePops(["Hi", { emoji: "😎", cue: 1 }]);
  assert.equal(p[0].at, 0.3);
  assert.equal(popTime(p[1], [{ start: 0.2 }, { start: 2 }]), 2.15);
  assert.throws(() => normalizePops([{ cue: 0 }]), /text or emoji/);
  assert.throws(() => normalizePops("x"), /list/);
});

test("sfx: synthesized sources only, events for transitions, pops and punchlines", () => {
  for (const [k, src] of Object.entries(SOUNDS)) assert.match(src, /^(aevalsrc|anoisesrc)=/, k);
  assert.ok(sfxArgs("pop", "/tmp/x.wav").includes("lavfi"));
  assert.throws(() => sfxArgs("airhorn", "x"), /unknown sound/);
  const scenes = [
    { id: "a", type: "card", transition: { type: "fade" } },
    { id: "b", type: "browser", transition: { type: "fade" }, pops: [{ text: "x", cue: 0 }, { text: "y", at: 1, sfx: false }] },
    { id: "c", type: "punchline", transition: { type: "fade" } },
    { id: "d", type: "card", sfx: false, transition: { type: "fade" } },
  ];
  const ev = sfxEvents(scenes, [0, 4, 9, 12], { b: [{ start: 0.5 }] }, { volume: 0.4, transition: "whoosh", pop: "pop", punchline: "ding" }, popTime);
  assert.deepEqual(ev.map((e) => [e.name, e.at]), [
    ["whoosh", +(4 - LEAD.whoosh).toFixed(3)], ["pop", 4.65], ["whoosh", +(9 - LEAD.whoosh).toFixed(3)], ["ding", 9.12]]);
  assert.ok(ev.every((e) => e.volume === 0.4));
  assert.deepEqual(sfxEvents(scenes, [0, 4, 9, 12], {}, null, popTime), []);
});

test("frame inset pads on the canvas colour", () => {
  assert.equal(frameFilter(1920, 1080, null), "scale=1920:1080:flags=lanczos");
  assert.equal(frameFilter(1920, 1080, { inset: 0.8, color: "#fbfaf5" }), "scale=1536:864:flags=lanczos,pad=1920:1080:(ow-iw)/2:(oh-ih)/2:color=0xfbfaf5");
});

test("chrome: headline carries the chapter forward, ticker defaults to chapters, meme bar skips cards", () => {
  const sb = sbOf({ title: "T", scenes: [
    { id: "i", title: "Hello", chapter: "Intro" }, { id: "c", code: "x", chapter: "Code" }, { id: "t", steps: ["ls"] }, { id: "o", title: "Bye", chapter: false },
  ] }, { style: "news-brief" });
  const c = chromeFor(sb.scenes[2], sb, { offset: 7 });
  assert.equal(c.headlineText, "Code");
  assert.deepEqual(c.tickerItems, ["Intro", "Hello", "Code", "Bye"]);
  assert.equal(c.tickerOffset, 7);
  assert.equal(chromeFor(sb.scenes[3], sb).headlineText, "Bye");
  const m = sbOf({ scenes: [{ id: "a", title: "x" }, { id: "b", code: "y", chapter: "Sync" }, { id: "c", code: "z" }] }, { style: "meme-shorts" });
  assert.equal(chromeFor(m.scenes[0], m).top, null);
  assert.equal(chromeFor(m.scenes[1], m).top, "Sync");
  assert.equal(chromeFor(m.scenes[2], m).top, null);
  assert.equal(chromeFor(sbOf({ scenes: [{ title: "a" }] }).scenes[0], sbOf({})), null, "plain styles add no chrome");
});

test("casual example parses in both languages", async () => {
  const { loadStoryboard } = await import("../src/storyboard.mjs");
  for (const lang of ["ko", "en"]) {
    const sb = loadStoryboard(path.join(ROOT, "examples/self-contained/storyboard-casual.yaml"), { lang });
    assert.ok(sb.scenes.find((s) => s.type === "punchline"));
    assert.ok(sb.scenes.find((s) => s.type === "diagram").nodes.every((n) => typeof n.label === "string"));
  }
});
