import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadStoryboard, localize, narrationLines, normalize, pronounce, StoryboardError } from "../src/storyboard.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const base = (scenes, extra = {}) => normalize({ title: "T", scenes, ...extra }, { baseDir: ROOT });

test("pronounce: whole-token replacement, longest first", () => {
  const d = { "Fly.io": "Fly dot I O", SRE: "S R E", "p95": "P 95" };
  assert.equal(pronounce("A Fly.io SRE agent, p95 up", d), "A Fly dot I O S R E agent, P 95 up");
  assert.equal(pronounce("SREs and PRESRE", { SRE: "S R E" }), "SREs and PRESRE");
});

test("narration: string splits into sentences, list items stay whole, objects keep overrides", () => {
  assert.deepEqual(narrationLines("One. Two.", {}).map((l) => l.text), ["One.", "Two."]);
  assert.deepEqual(narrationLines(["One. Still one."], {}).map((l) => l.text), ["One. Still one."]);
  const [l] = narrationLines([{ text: "Uses k8s.", say: "Uses kubernetes.", caption: "Uses K8s." }], {});
  assert.deepEqual(l, { text: "Uses k8s.", say: "Uses kubernetes.", caption: "Uses K8s." });
  assert.equal(narrationLines(["Run SRE"], { SRE: "S R E" })[0].say, "Run S R E");
});

test("localize picks language maps only when keys are declared languages", () => {
  const langs = ["en", "ko"];
  assert.deepEqual(localize({ title: { en: "Hi", ko: "안녕" }, scroll: { to: "#x" } }, "ko", langs, "en"),
    { title: "안녕", scroll: { to: "#x" } });
  assert.equal(localize({ en: "Hi" }, "ko", langs, "en"), "Hi", "falls back to default language");
});

test("normalize: infers types, ids, defaults and voices per language", () => {
  const sb = normalize({
    title: "My Demo", languages: ["en", "ko"],
    voice: { backend: "edge", ko: { voice: "ko-KR-InJoonNeural" } },
    scenes: [
      { title: "Hello", narration: { en: "Hi there.", ko: "안녕하세요." } },
      { url: "https://example.com", actions: [{ click: "#a" }, "unzoom"] },
      { steps: ["ls"] },
    ],
  }, { baseDir: ROOT, lang: "ko" });
  assert.equal(sb.name, "my-demo");
  assert.deepEqual(sb.scenes.map((s) => s.type), ["card", "browser", "terminal"]);
  assert.deepEqual(sb.scenes.map((s) => s.id), ["card1", "browser2", "terminal3"]);
  assert.equal(sb.scenes[0].lines[0].text, "안녕하세요.");
  assert.equal(sb.voice.voice, "ko-KR-InJoonNeural");
  assert.equal(sb.voice.fallbackVoice, "Yuna");
  assert.equal(sb.scenes[1].actions[0].verb, "click");
  assert.equal(sb.scenes[1].actions[1].verb, "unzoom");
  assert.equal(sb.scenes[2].steps[0].run, true);
  assert.equal(sb.scenes[0].chapter, "Hello", "first scene becomes a chapter");
  assert.equal(sb.captions.maxChars, 36, "narrower captions for CJK");
  const en = normalize({ scenes: [{ title: "x" }] }, { baseDir: ROOT });
  assert.equal(en.voice.voice, "en-US-AriaNeural");
});

test("normalize: transitions merge global and per-scene", () => {
  const sb = base([{ title: "a", transition: "slideleft" }, { title: "b", transition: "none" }, { title: "c" }],
    { transition: { type: "fade", duration: 0.7 } });
  assert.deepEqual(sb.scenes.map((s) => [s.transition.type, s.transition.duration]), [["slideleft", 0.7], ["none", 0], ["fade", 0.7]]);
});

test("normalize: caption overrides", () => {
  const sb = base([{ title: "a", narration: ["One.", "Two."], captions: ["1", "2"] }, { title: "b", narration: "x.", captions: false }]);
  assert.deepEqual(sb.scenes[0].lines.map((l) => l.caption), ["1", "2"]);
  assert.equal(sb.scenes[1].lines[0].caption, null);
});

test("normalize: helpful errors", () => {
  const bad = [
    [{ scenes: [] }, /non-empty/],
    [{ scenes: [{ type: "hologram" }] }, /unknown type/],
    [{ scenes: [{ id: "a", title: "x" }, { id: "a", title: "y" }] }, /duplicate id/],
    [{ scenes: [{ type: "browser" }] }, /needs `url`/],
    [{ scenes: [{ url: "x", actions: [{ click: "#a", type: "b" }] }] }, /exactly one/],
    [{ scenes: [{ title: "x", narration: ["a"], captions: ["1", "2"] }] }, /captions has 2/],
    [{ outputs: { formats: ["3x2"] }, scenes: [{ title: "x" }] }, /unknown output format/],
    [{ scenes: [{ title: "x" }] }, /not in languages/, "ko"],
  ];
  for (const [raw, re, lang] of bad) assert.throws(() => normalize(raw, { baseDir: ROOT, lang }), (e) => e instanceof StoryboardError && re.test(e.message));
});

test("examples parse in every language", () => {
  for (const f of ["examples/self-contained/storyboard.yaml", "examples/log-detective.yaml", "templates/storyboard.yaml"]) {
    const first = loadStoryboard(path.join(ROOT, f));
    for (const lang of first.languages) {
      const sb = loadStoryboard(path.join(ROOT, f), { lang });
      assert.ok(sb.scenes.length > 0, f);
      for (const s of sb.scenes) for (const l of s.lines) assert.equal(typeof l.say, "string", `${f} ${s.id}`);
    }
  }
});

test("expandEnv", async () => {
  const { expandEnv } = await import("../src/storyboard.mjs");
  assert.equal(expandEnv("a ${X} ${Y:-def} ${Z:-}", { X: "1" }), "a 1 def ");
});
