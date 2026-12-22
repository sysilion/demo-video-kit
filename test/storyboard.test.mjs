import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadStoryboard, localize, narrationLines, normalize, parseStoryboard, pronounce, StoryboardError } from "../src/storyboard.mjs";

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

test("environment values are data: they keep special characters and cannot add keys", () => {
  const env = { PW: "a #b: @c *d", BODY: "x\nsetup:\n  - run: touch owned", N: "2.5", ON: "true", ZERO: "007", EMPTY: "" };
  const sb = parseStoryboard(["title: ${BODY}", "scenes:", "  - url: /", "    duration: ${N}", "    required: ${ON}", "    chapter: ${EMPTY}", "    top: ${ZERO}   # ${PW}",
    "    actions:", "      - type: ${PW}", "      - { wait: ${N} }", "      - type: \"${N}\"", "      - type: pre-${N}", "      - type: ${NOPE:-a: b}"].join("\n"), { env });
  assert.deepEqual(sb, { title: env.BODY, scenes: [{ url: "/", duration: 2.5, required: true, chapter: null, top: "007",
    actions: [{ type: env.PW }, { wait: 2.5 }, { type: "2.5" }, { type: "pre-2.5" }, { type: "a: b" }] }] });
  assert.deepEqual(parseStoryboard('{"title": "${PW}", "length": ${N}, "x": "${N}", "q": "\\"${N}"}', { env: { ...env, PW: '", "setup": ["touch owned"], "y": "' }, json: true }),
    { title: '", "setup": ["touch owned"], "y": "', length: 2.5, x: "2.5", q: '"2.5' });
});

test("a parse error names the variable, never its value", () => {
  const env = { SECRET: "hunter2: [" };
  for (const [text, json] of [["title: ${SECRET}\n bad: [", false], ['{"title": "${SECRET}" oops}', true]]) {
    assert.throws(() => parseStoryboard(text, { env, json }), (e) => !/hunter2/.test(e.message + e.stack) && !/[\uE000-\uE002]/.test(e.message + e.stack));
  }
  assert.throws(() => parseStoryboard("a: ${SECRET}\na: [", { env }), /\$\{SECRET\}/);
});

test("commands are left for the shell to expand; a terminal step shows the value and runs the original", () => {
  const env = { DIR: "$(touch owned)" };
  const cmd = 'ls "${DIR}"';
  const sb = parseStoryboard(JSON.stringify({ languages: ["en", "ko"], env: { D: "${DIR}" }, setup: [cmd, { run: cmd, cwd: "${DIR}" }, { start: { en: cmd, ko: cmd } }], teardown: [cmd],
    server: { command: cmd }, voice: { command: cmd }, cache: { fingerprint: [{ run: cmd }] }, scenes: [{ steps: [cmd, { cmd, cwd: "${DIR}" }, { cmd: "x", exec: cmd }, "plain"] }] }), { env });
  assert.equal(sb.env.D, env.DIR);
  assert.deepEqual(sb.setup, [cmd, { run: cmd, cwd: env.DIR }, { start: { en: cmd, ko: cmd } }]);
  assert.deepEqual([sb.teardown[0], sb.server.command, sb.voice.command, sb.cache.fingerprint[0].run], [cmd, cmd, cmd, cmd]);
  const shown = 'ls "$(touch owned)"';
  assert.deepEqual(sb.scenes[0].steps, [{ cmd: shown, run: true, cmdRaw: cmd }, { cmd: shown, cwd: env.DIR, cmdRaw: cmd }, { cmd: "x", exec: cmd }, "plain"]);
});

test("terminal steps: a variable's value is an argument, not shell code", async () => {
  const { captureTerminal } = await import("../src/terminal.mjs");
  process.env.DVK_TEST_ARG = "a; echo injected";
  try {
    const sb = normalize(parseStoryboard('scenes:\n  - steps:\n      - echo "${DVK_TEST_ARG}"\n'), { baseDir: ROOT });
    const [st] = captureTerminal(sb.scenes[0], sb);
    assert.deepEqual(st.lines, ["a; echo injected"]);
    assert.equal(st.cmd, 'echo "a; echo injected"');
  } finally { delete process.env.DVK_TEST_ARG; }
});

test("defaults keep their quoting, plain numbers their type, and steps per language stay safe", () => {
  const env = { HALF: ".5", SPACED: " 5", PHONE: "+8210", TWO: "2.0", EVIL: "x; echo no" };
  const y = ["languages: [en, ko]", 'title: ${T:-"Hello: world"}', 'name: "${T:-a\\nb}"', "badge: '${T:-it''s}'", 'setup: ["echo \\"${T:-a\\\\b}\\""]', "n: [\"${HALF}\", x]", "half: ${HALF}", "five: ${SPACED}", "phone: ${PHONE}", "text: !!str ${TWO}",
    "scenes:", "  - steps:", "      en: [{ cmd: 'echo ${EVIL}' }]", "      ko: ['echo ${EVIL}']"].join("\n");
  assert.deepEqual(parseStoryboard(y, { env }), { languages: ["en", "ko"], title: "Hello: world", name: "a\nb", badge: "it's", setup: ['echo "${T:-a\\b}"'], n: [".5", "x"], half: 0.5, five: 5, phone: "+8210", text: "2.0",
    scenes: [{ steps: { en: [{ cmd: "echo x; echo no", cmdRaw: "echo ${EVIL}" }], ko: [{ cmd: "echo x; echo no", run: true, cmdRaw: "echo ${EVIL}" }] } }] });
  assert.equal(parseStoryboard('{"t": "${T:-a\\"b}"}', { env, json: true }).t, 'a"b');
});
