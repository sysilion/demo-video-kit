import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import YAML from "yaml";
import { autoTranslate, isLangMap, mask, normalizeGlossary, planEdits, textSlots, tokensIntact, translateFile, translateStrings, TranslateError, unmask } from "../src/translate.mjs";
import { loadStoryboard, matchVoice } from "../src/storyboard.mjs";

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "dvk-tr-"));

// A stand-in for Gemini: "translates" by wrapping each string, keeping tokens; records what it was sent.
function fakeGemini({ drop = false, calls = [] } = {}) {
  const f = async (url, init) => {
    const prompt = JSON.parse(init.body).contents[0].parts[0].text;
    const strings = JSON.parse(prompt.slice(prompt.lastIndexOf("\n\n") + 2));
    const to = /to (\w+)/.exec(prompt)[1];
    calls.push({ to, strings, key: init.headers["x-goog-api-key"] });
    const out = strings.map((s) => (drop ? s.replace(/⟦\d+⟧/g, "") : `[${to}] ${s}`));
    return { ok: true, status: 200, json: async () => ({ candidates: [{ content: { parts: [{ text: JSON.stringify(out) }] } }] }) };
  };
  f.calls = calls;
  return f;
}

test("mask keeps placeholders, code, URLs and glossary terms out of the translator's hands", () => {
  const g = normalizeGlossary(["Tasklet", { CLI: { ja: "コマンドライン" } }]);
  const m = mask("Open {{base}}/app in Tasklet, run `tasklet stats --week` from the CLI for {name}. See https://tasklet.example/docs", g, "ja");
  assert.equal(m.masked, "Open ⟦0⟧/app in ⟦4⟧, run ⟦2⟧ from the ⟦5⟧ for ⟦1⟧. See ⟦3⟧");
  assert.deepEqual(m.tokens, ["{{base}}", "{name}", "`tasklet stats --week`", "https://tasklet.example/docs", "Tasklet", "コマンドライン"]);
  assert.equal(unmask("⟦4⟧で⟦2⟧を実行 (⟦5⟧) ⟦0⟧ ⟦1⟧ ⟦3⟧", m.tokens), "Taskletで`tasklet stats --week`を実行 (コマンドライン) {{base}} {name} https://tasklet.example/docs");
  assert.ok(tokensIntact("⟦1⟧ ⟦0⟧ x ⟦2⟧⟦3⟧⟦4⟧⟦5⟧", m.tokens));
  assert.ok(!tokensIntact("⟦0⟧ ⟦0⟧ ⟦2⟧⟦3⟧⟦4⟧⟦5⟧", m.tokens), "a token lost or doubled is a failed translation");
  assert.equal(mask("Tasklets are not Tasklet", g, "ja").masked, "Tasklets are not ⟦0⟧", "whole words only");
});

const RAW = () => ({
  title: "Tasklet", name: "tasklet", lang: "ko", languages: ["ko", "en"],
  ticker: { ko: ["태스클릿 출시"], en: ["Tasklet ships"] },
  scenes: [
    { id: "intro", title: "Tasklet", subtitle: "방해하지 않는 **할 일** 목록", narration: { short: "소개합니다.", medium: ["소개합니다.", { text: "빠릅니다.", say: "빠름니다" }] },
      pops: ["와!", { text: { ko: "빠름", en: "Fast" }, emoji: "⚡" }] },
    { id: "app", url: "{{base}}/index.html", chapter: { ko: "추가", en: "Add" }, narration: { ko: ["입력하세요."], en: ["Type it."] }, expect: ["Tasklet"],
      lowerThird: { title: "Tasklet", subtitle: "로컬 녹화", at: 0.4 },
      actions: [{ click: "#q" }, { type: "데모 공개하기" }, { waitFor: { text: "데모 공개하기" } }, { highlight: "#list", label: "새 항목" }] },
    { id: "code", type: "code", title: "tasklet.config.js", code: "export default {}", narration: "설정은 `tasklet.config.js` 하나입니다." },
    { id: "arch", nodes: [{ id: "b", label: "브라우저", sub: "CRDT" }, "동기화"], edges: [{ from: "b", to: "동기화", label: "변경" }], title: "구조" },
  ],
});

test("textSlots lists what is text and leaves selectors, code, ids and expectations alone", () => {
  const slots = textSlots(RAW()).map((p) => p.join("."));
  for (const p of ["title", "ticker", "scenes.0.subtitle", "scenes.0.narration", "scenes.0.pops.0", "scenes.0.pops.1.text", "scenes.1.lowerThird.subtitle",
    "scenes.1.actions.1.type", "scenes.1.actions.3.label", "scenes.2.narration", "scenes.3.nodes.0.label", "scenes.3.nodes.1", "scenes.3.edges.0.label"]) assert.ok(slots.includes(p), `${p} missing`);
  for (const p of ["scenes.2.title", "scenes.2.code", "scenes.1.expect", "scenes.1.url", "scenes.1.actions.0.click", "scenes.1.actions.2.waitFor", "scenes.3.nodes.0.id"]) assert.ok(!slots.includes(p), `${p} must not be translated`);
  assert.ok(isLangMap({ ko: "a", en: "b" }, ["ko", "en"]) && !isLangMap({ short: "a" }, ["ko", "en"]));
});

test("planEdits: plain text is wrapped into a language map, existing maps only get the missing language", () => {
  const edits = planEdits(RAW(), { from: "ko", to: ["en", "ja"], languages: ["ko", "en"] });
  const by = Object.fromEntries(edits.map((e) => [e.path.join("."), e]));
  assert.equal(by["scenes.0.subtitle"].kind, "wrap");
  assert.equal(by["scenes.0.narration"].kind, "wrap", "variants without maps are translated as a whole (line counts stay equal)");
  assert.equal(by["scenes.1.narration.ja"].kind, "add");
  assert.ok(!by["scenes.1.narration.en"], "English is already there");
  assert.equal(by["scenes.0.pops.1.text.ja"].kind, "add");
  assert.deepEqual(by["ticker.ja"].source, ["태스클릿 출시"]);
});

test("translateFile writes language maps in place, keeps comments, placeholders and the glossary, and caches every string", async () => {
  const d = tmp(), f = path.join(d, "storyboard.yaml");
  fs.writeFileSync(f, `# my demo\ntitle: Tasklet\nname: tasklet\nlang: ko\ntranslate:\n  glossary: [Tasklet]\nscenes:\n  - id: intro   # the opener\n    title: Tasklet\n    subtitle: 방해하지 않는 할 일 목록\n` +
    `    narration:\n      - Tasklet을 소개합니다.   # keep this short\n      - "{count}개의 할 일을 \`tasklet add\`로 추가하세요."\n  - id: app\n    url: "{{base}}/index.html"\n    narration: { ko: 입력하세요., en: Type it. }\n    actions:\n      - type: 데모 공개하기\n`);
  const fetchImpl = fakeGemini();
  const r = await translateFile(f, { to: ["en", "ja"], key: "k", fetchImpl, log: () => {} });
  const text = fs.readFileSync(f, "utf8");
  assert.match(text, /^# my demo/);
  assert.match(text, /# the opener/);
  assert.match(text, /languages: \[ ?ko, en, ja ?\]/);
  const raw = YAML.parse(text);
  assert.equal(raw.scenes[0].title, "Tasklet", "a title that is only the product name stays plain");
  assert.deepEqual(raw.scenes[0].subtitle, { ko: "방해하지 않는 할 일 목록", en: "[English] 방해하지 않는 할 일 목록", ja: "[Japanese] 방해하지 않는 할 일 목록" });
  assert.equal(raw.scenes[0].narration.en[1], "[English] {count}개의 할 일을 `tasklet add`로 추가하세요.");
  assert.equal(raw.scenes[0].narration.ja[0], "[Japanese] Tasklet을 소개합니다.");
  assert.deepEqual(raw.scenes[1].narration, { ko: "입력하세요.", en: "Type it.", ja: "[Japanese] 입력하세요." });
  assert.deepEqual(raw.scenes[1].actions[0].type, { ko: "데모 공개하기", en: "[English] 데모 공개하기", ja: "[Japanese] 데모 공개하기" });
  // what was sent: masked tokens, never the placeholders or the product name
  const sent = fetchImpl.calls.flatMap((c) => c.strings).join("\n");
  assert.ok(!/Tasklet|\{count\}|tasklet add/.test(sent), sent);
  assert.match(sent, /⟦0⟧을 소개합니다/);
  // both languages load, with a voice of their own
  assert.equal(loadStoryboard(f, { lang: "ja" }).voice.voice, "ja-JP-NanamiNeural");
  assert.equal(loadStoryboard(f, { lang: "en" }).scenes[0].lines[0].text, "[English] Tasklet을 소개합니다.");
  // a second run asks nothing and changes nothing
  const before = fetchImpl.calls.length;
  const again = await translateFile(f, { to: ["en", "ja"], key: "k", fetchImpl, log: () => {} });
  assert.equal(fetchImpl.calls.length, before);
  assert.equal(again.edits, 0);
  assert.equal(r.stats.ja.failed, 0);
});

test("a translation that loses a placeholder is rejected and the source text is kept", async () => {
  const d = tmp();
  const logs = [];
  const m = await translateStrings(["{count}개 완료", "안녕하세요"], { from: "ko", to: "en", cacheDir: d, key: "k", fetchImpl: fakeGemini({ drop: true }), log: (l) => logs.push(l) });
  assert.equal(m.get("{count}개 완료"), "{count}개 완료");
  assert.deepEqual(m.failed, ["{count}개 완료"]);
  assert.match(logs.join("\n"), /placeholder was lost/);
});

test("no key: fails clearly and says how to add the text by hand; cached strings need no key", async () => {
  const d = tmp();
  const env = process.env.GEMINI_API_KEY; delete process.env.GEMINI_API_KEY;
  try {
    await assert.rejects(translateStrings(["안녕하세요"], { from: "ko", to: "ja", cacheDir: d, authFile: path.join(d, "none.json"), fetchImpl: fakeGemini() }),
      (e) => e instanceof TranslateError && /needs a Gemini key/.test(e.message) && /narration: \{ ko: "…", ja: "…" \}/.test(e.message));
    await translateStrings(["안녕하세요"], { from: "ko", to: "ja", cacheDir: d, key: "k", fetchImpl: fakeGemini() });
    const m = await translateStrings(["안녕하세요"], { from: "ko", to: "ja", cacheDir: d, authFile: path.join(d, "none.json"), fetchImpl: async () => { throw new Error("no network"); } });
    assert.equal(m.get("안녕하세요"), "[Japanese] 안녕하세요");
  } finally { if (env) process.env.GEMINI_API_KEY = env; }
});

test("auto: true fills missing languages in memory; the file is not touched", async () => {
  const d = tmp(), f = path.join(d, "storyboard.yaml");
  const src = `title: Demo\nlang: ko\nlanguages: [ko, en, ja]\ntranslate: { auto: true }\nscenes:\n  - id: a\n    title: 안녕\n    narration: 반갑습니다.\n`;
  fs.writeFileSync(f, src);
  const r = await autoTranslate(f, { to: ["ja"], key: "k", fetchImpl: fakeGemini() });
  assert.equal(fs.readFileSync(f, "utf8"), src);
  const sb = loadStoryboard(f, { lang: "ja", raw: r.raw });
  assert.equal(sb.scenes[0].lines[0].text, "[Japanese] 반갑습니다.");
  assert.equal(sb.scenes[0].title, "[Japanese] 안녕");
  assert.deepEqual([sb.translate.auto, sb.translate.fit, sb.defaultLang], [true, true, "ko"]);
  fs.writeFileSync(f, src.replace("translate: { auto: true }\n", ""));
  assert.equal(await autoTranslate(f, { to: ["ja"], key: "k", fetchImpl: fakeGemini() }), null);
});

test("matchVoice: a voice pinned for one language becomes the same-gender voice of another", () => {
  assert.equal(matchVoice("ko-KR-InJoonNeural", "ja"), "ja-JP-KeitaNeural");
  assert.equal(matchVoice("ko-KR-SunHiNeural", "en"), "en-US-AriaNeural");
  assert.equal(matchVoice("ko-KR-InJoonNeural", "ko"), "ko-KR-InJoonNeural");
  assert.equal(matchVoice("Samantha", "ja"), "Samantha");
  const d = tmp(), f = path.join(d, "s.yaml");
  fs.writeFileSync(f, `title: T\nlang: ko\nlanguages: [ko, ja, en]\nvoice: { voice: ko-KR-InJoonNeural, en: { voice: en-US-AvaNeural } }\nscenes: [{ id: a, title: x }]\n`);
  assert.equal(loadStoryboard(f, { lang: "ja" }).voice.voice, "ja-JP-KeitaNeural");
  assert.equal(loadStoryboard(f, { lang: "en" }).voice.voice, "en-US-AvaNeural", "an explicit per-language voice wins");
  assert.equal(loadStoryboard(f, { lang: "ko" }).voice.voice, "ko-KR-InJoonNeural");
});

test("a briefly overloaded service (HTTP 503) is retried; a lasting failure is reported", async () => {
  const d = tmp();
  let n = 0;
  const ok = fakeGemini();
  const flaky = async (url, init) => (++n < 3 ? { ok: false, status: 503, json: async () => ({}) } : ok(url, init));
  const m = await translateStrings(["안녕하세요"], { from: "ko", to: "en", cacheDir: d, key: "k", fetchImpl: flaky, retryDelay: 1 });
  assert.equal(m.get("안녕하세요"), "[English] 안녕하세요");
  assert.equal(n, 3);
  await assert.rejects(translateStrings(["다른 문장"], { from: "ko", to: "en", cacheDir: d, key: "k", retryDelay: 1, fetchImpl: async () => ({ ok: false, status: 503, json: async () => ({}) }) }), /HTTP 503/);
});
