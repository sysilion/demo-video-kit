import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { backends, mockDuration, pct, synth, synthAll } from "../src/tts/index.mjs";
import { has } from "../src/util.mjs";

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "dvk-tts-"));

test("mockDuration grows with the text, counts CJK double, follows the rate", () => {
  assert.equal(mockDuration("Hi."), 0.6);
  const en = mockDuration("Type a task, and press add.");
  assert.ok(en > 1.4 && en < 2.2, String(en));
  assert.ok(mockDuration("할 일을 입력하고, 추가 버튼을 누르세요.") > en);
  assert.ok(Math.abs(mockDuration("Type a task, and press add.", 2) - en / 2) < 1e-9);
  assert.equal(pct(1.1), "+10%");
});

test("mock backend: silent wav of the estimated length, untrimmed, cached, no word boundaries", { skip: !has("ffmpeg") }, async () => {
  const dir = tmp();
  const voice = { backend: "mock", voice: "mock", rate: 1 };
  const text = "Type a task, and press add.";
  const r = await synth(text, voice, dir);
  assert.ok(Math.abs(r.duration - mockDuration(text)) < 0.05, `${r.duration}`);   // silence survives (no silence trim)
  assert.equal(r.words, null);
  const again = await synth(text, voice, dir);
  assert.equal(again.wav, r.wav);
  assert.deepEqual(fs.readdirSync(dir).filter((f) => f.includes(".tmp")), []);
});

test("synthAll: storyboard fallback first, then DVK_TTS_FALLBACK; DVK_TTS overrides the backend", { skip: !has("ffmpeg") }, async () => {
  const dir = tmp();
  backends.broken = async () => { throw new Error("service unreachable"); };
  backends.alsobroken = async () => { throw new Error("`say` is macOS only"); };
  try {
    const voice = { backend: "broken", voice: "x", rate: 1, fallback: "alsobroken", fallbackVoice: "y" };
    const seen = [];
    const r = await synthAll(["One.", "Two."], voice, dir, { env: { DVK_TTS_FALLBACK: "mock" }, onFallback: (e, fb) => seen.push([e.message, fb.backend]) });
    assert.equal(r.voice.backend, "mock");
    assert.deepEqual(seen, [["service unreachable", "alsobroken"], ["`say` is macOS only", "mock"]]);
    assert.equal(r.results.length, 2);
    assert.ok(r.results.every((x) => x.duration >= 0.55 && fs.existsSync(x.wav)));
    await assert.rejects(synthAll(["One."], voice, dir, { env: {} }), /macOS only/);                 // no mock unless asked for
    const forced = await synthAll(["One."], voice, dir, { env: { DVK_TTS: "mock" } });
    assert.equal(forced.voice.backend, "mock");
    await assert.rejects(synthAll(["One."], { ...voice, fallback: null }, dir, { env: {} }), /service unreachable/);
  } finally { delete backends.broken; delete backends.alsobroken; }
});
