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

test("synthAll: the same line several times at once is synthesized once", { skip: !has("ffmpeg") }, async () => {
  const dir = tmp();
  let calls = 0;
  backends.counting = (o) => { calls++; return backends.mock(o); };
  try {
    const voice = { backend: "counting", voice: "x", rate: 1, fallback: null };
    const [a, b] = await Promise.all([synthAll(["Done.", "Done.", "Next.", "Done."], voice, dir, { env: {} }), synthAll(["Done."], voice, dir, { env: {} })]);
    assert.equal(calls, 2);
    assert.equal(new Set([a.results[0].wav, a.results[1].wav, a.results[3].wav, b.results[0].wav]).size, 1);
    assert.ok(a.results.every((r) => r.duration > 0.5));
    assert.deepEqual(fs.readdirSync(dir).filter((f) => /\.(tmp|part)/.test(f)), []);
  } finally { delete backends.counting; }
});

// Stand-ins on PATH that record how they were called.
const withBin = async (name, script, fn) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dvk bin $(x) \"q\" "));
  fs.writeFileSync(path.join(dir, name), `#!/bin/sh\n${script}\n`, { mode: 0o755 });
  const saved = process.env.PATH;
  process.env.PATH = `${dir}:${saved}`;
  try { return await fn(dir); } finally { process.env.PATH = saved; }
};

test("say: a line that starts with a dash is text, not an option", async () => {
  await withBin("say", 'while [ $# -gt 0 ]; do case "$1" in -v|-r) shift;; -o) out="$2"; shift;; -f) in="$2"; shift;; *) echo "bad option $1" >&2; exit 1;; esac; shift; done; cat "$in" > "$out"', async (dir) => {
    const out = await backends.say({ text: "--watch does it", tmp: path.join(dir, "k.tmp"), voice: { voice: "V", rate: 1 } });
    assert.equal(fs.readFileSync(out, "utf8"), "--watch does it");
  });
});

test("piper: paths with quotes and $( ) are passed as they are, the text on stdin", async () => {
  await withBin("piper", 'printf "%s|" "$2" > "$4"; cat >> "$4"', async (dir) => {
    const model = path.join(dir, "m$(x)\".onnx");
    const out = await backends.piper({ text: "Hello.", tmp: path.join(dir, "k.tmp"), voice: { model } });
    assert.equal(fs.readFileSync(out, "utf8"), `${model}|Hello.`);
  });
});

test("command voice: a new value of a variable in the command is a new recording", { skip: !has("ffmpeg") }, async () => {
  const dir = tmp(), voice = { backend: "command", voice: "x", command: 'ffmpeg -v error -f lavfi -i sine=d="${DVK_TEST_SECS}" {out}' };
  try {
    process.env.DVK_TEST_SECS = "1";
    const a = await synth("Hi.", voice, dir);
    process.env.DVK_TEST_SECS = "2";
    const b = await synth("Hi.", voice, dir);
    assert.ok(a.duration < 1.2 && b.duration > 1.8, `${a.duration} ${b.duration}`);
  } finally { delete process.env.DVK_TEST_SECS; }
});
