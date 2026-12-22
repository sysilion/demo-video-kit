// Characterization tests for the CLI entry point: argument parsing, exit codes and error prefixes.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const SB = path.join(ROOT, "examples", "self-contained", "storyboard.yaml");
const dvk = (args, opts = {}) => {
  const r = spawnSync(process.execPath, [path.join(ROOT, "bin", "dvk.mjs"), ...args], { encoding: "utf8", cwd: opts.cwd || ROOT,
    env: { ...process.env, DVK_TTS: "mock", GEMINI_API_KEY: "", DVK_AUTH_FILE: path.join(os.tmpdir(), "dvk-no-auth.json"), ...(opts.env || {}) } });
  return { code: r.status, out: r.stdout, err: r.stderr };
};

test("help, no command and an unknown command", () => {
  const help = dvk(["help"]);
  assert.equal(help.code, 0);
  assert.match(help.out, /^dvk — scripted demo videos from a storyboard\n\nusage:\n  dvk init/);
  assert.match(help.out, /storyboard defaults to \.\/storyboard\.yaml\n$/);
  assert.equal(dvk([]).code, 0);
  assert.equal(dvk([]).out, help.out);
  assert.equal(dvk(["--help"]).out, help.out);
  const bad = dvk(["nope"]);
  assert.equal(bad.code, 2);
  assert.equal(bad.out, help.out);
});

test("validate: scene summary; --lang and --lang=ko; --style", () => {
  const en = dvk(["validate", SB]);
  assert.equal(en.code, 0);
  const lines = en.out.trimEnd().split("\n");
  assert.match(lines[0], /^.+ \[en\] voice=\w+:\S+ formats=16x9,9x16,1x1$/);
  assert.match(lines[1], /^ {2}\S+ +card +\d+ line\(s\)/);
  const ko = dvk(["validate", SB, "--lang", "ko"]), ko2 = dvk(["validate", "--lang=ko", SB]);
  assert.match(ko.out, /\[ko\] voice=/);
  assert.equal(ko.out, ko2.out, "--flag value and --flag=value are the same; flags may come before positionals");
  assert.notEqual(dvk(["validate", SB, "--style", "promo"]).out, "");
});

test("errors: prefixes and exit codes", () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), "dvk-cli-"));
  const missing = dvk(["validate"], { cwd: d });
  assert.equal(missing.code, 1);
  assert.equal(missing.err, "storyboard error: storyboard not found: storyboard.json\n");
  const noBuild = dvk(["check", SB, "--lang", "xx"]);
  assert.equal(noBuild.code, 1);
  assert.match(noBuild.err, /^storyboard error: /);
  for (const [args, re] of [[["beats"], /usage: dvk beats <music file>/], [["clean"], /usage: dvk clean <recording\.mp4>/], [["style", "learn"], /usage: dvk style learn/], [["preview"], /usage: dvk preview <scene>/]]) {
    const r = dvk(args, { cwd: d });
    assert.equal(r.code, 1);
    assert.match(r.err, re);
  }
  const noLen = dvk(["plan", SB]);
  assert.equal(noLen.code, 1);
  assert.match(noLen.err, /usage: dvk plan \[storyboard\] --duration 30/);
  // translating without a key: the TranslateError prefix
  fs.writeFileSync(path.join(d, "storyboard.yaml"), "title: T\nlang: ko\nscenes:\n  - id: a\n    type: card\n    title: 안녕하세요\n    narration: 반갑습니다.\n");
  const tr = dvk(["translate", "--to", "en"], { cwd: d });
  assert.equal(tr.code, 1);
  assert.match(tr.err, /^translate: translating to en needs a Gemini key/);
  const pub = dvk(["publish", "--youtube", "--privacy", "everyone"], { cwd: d });
  assert.equal(pub.code, 1);
  assert.equal(pub.err, "publish: --privacy must be one of private, unlisted, public\n");
});

test("plan, styles, cache, clicktrack and init", () => {
  const plan = dvk(["plan", SB, "--duration", "30", "--auto-variants", "simple"]);
  assert.match(plan.out, /^.+ \[en, style \w+\] voice \S+\n\n {2}plan for 30s → /);
  assert.match(plan.out, /\n {2}scene {10}prio {2}variant {2}narration {2}hold {3}duration\n/);
  assert.ok([0, 1].includes(plan.code));
  const styles = dvk(["styles"]);
  assert.match(styles.out, /^clean {13}\S/m);
  assert.match(styles.out, /^dev-explainer-kr {2}\S/m);
  const d = fs.mkdtempSync(path.join(os.tmpdir(), "dvk-cli-"));
  const init = dvk(["init", "demo", "--lang", "ko", "--style", "promo"], { cwd: d });
  assert.equal(init.code, 0);
  assert.match(init.out, /created .*storyboard\.yaml and site\/index\.html\nnext: cd demo && dvk preview intro && dvk build\n$/);
  const text = fs.readFileSync(path.join(d, "demo", "storyboard.yaml"), "utf8");
  assert.match(text, /^lang: ko$/m);
  assert.match(text, /^style: promo/m);
  assert.ok(fs.existsSync(path.join(d, "demo", "site", "index.html")));
  const again = dvk(["init", "demo"], { cwd: d });
  assert.equal(again.code, 1);
  assert.match(again.err, /storyboard\.yaml exists \(use --force\)/);
  assert.equal(dvk(["init", "demo", "--force"], { cwd: d }).code, 0);
  const cache = dvk(["cache"], { cwd: path.join(d, "demo") });
  assert.match(cache.out, /\.dvk-cache\n {2}scenes +\d+ files/);
  assert.equal(dvk(["cache", "clean"], { cwd: path.join(d, "demo") }).out, "cache is already empty\n");
  const wav = path.join(d, "click.wav");
  const ct = dvk(["clicktrack", wav, "--bpm", "100", "--seconds=2"]);
  assert.equal(ct.out, `${wav}\n`);
  assert.ok(fs.statSync(wav).size > 1000);
  assert.match(dvk(["beats", wav]).out, /^\S+ BPM, \d+ beats, \d+ downbeats in 2\.0s \(\w[\w.-]*\)\n/);
});

test("flags: a value may contain =, and a flag that needs a value says so", () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), "dvk-cli-"));
  const r = dvk(["init", "x", "--from=./a=b=c"], { cwd: d });
  assert.match(r.err, /--from: \.\/a=b=c is neither/);
  for (const args of [["validate", SB, "--lang"], ["build", SB, "--lang", "--fast"]]) {
    const m = dvk(args);
    assert.equal(m.code, 2);
    assert.equal(m.err, "usage: --lang needs a value (--lang <value> or --lang=<value>)\n");
  }
  assert.equal(dvk(["validate", SB, "--word-captions"]).code, 0, "--word-captions works without a value");
});
