import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { buildTape, q } from "../src/vhs.mjs";

test("tape: settings, hidden replay setup, typed commands, cue sleeps, narration fill", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dvk-vhs-"));
  const steps = [
    { cmd: "tasklet stats", lines: ["a", "b"] },
    { cmd: 'tasklet sync --to "phone"', lines: ["ok"], cue: 1 },
    { cmd: "./run.sh", lines: ["x"] },
  ];
  const { tape, estimate } = buildTape({ id: "cli", prompt: "~/t $" }, steps,
    { out: "/o/cli.mp4", dataDir: dir, preset: "light", audio: 12, hold: 0.5, cueStarts: [0.4, 6] });
  assert.match(tape, /^Output "\/o\/cli.mp4"/);
  assert.match(tape, /Set Theme "Catppuccin Latte"/);
  assert.match(tape, /Set Width 1920\nSet Height 1080/);
  assert.ok(tape.indexOf("Hide") < tape.indexOf("Show"));
  assert.match(tape, /Type 'tasklet sync --to "phone"'/, "quotes chosen to fit the text");
  const setup = fs.readFileSync(path.join(dir, "setup.sh"), "utf8");
  assert.match(setup, /export PS1='~\/t \$ '/);
  assert.match(setup, /^tasklet\(\) \{/m, "replay function for the command word");
  assert.ok(!/^\.\/run\.sh\(\)/m.test(setup), "paths are not turned into functions");
  assert.equal(fs.readFileSync(path.join(dir, "step-0.txt"), "utf8"), "a\nb\n");
  // second step waits for cue 1 (6s)
  const sleeps = [...tape.matchAll(/Sleep (\d+)ms/g)].map((m) => +m[1]);
  assert.ok(sleeps.some((s) => s > 3000), "a cue wait");
  assert.ok(Math.abs(estimate - 12.5) < 0.01, `fills narration + hold, got ${estimate}`);
});

test("q picks a free quote character", () => {
  assert.equal(q("a"), '"a"');
  assert.equal(q('say "hi"'), `'say "hi"'`);
  assert.equal(q(`it's "x"`), "`it's \"x\"`");
  assert.throws(() => q("`'\""));
});

test("buildTape: a live shell gets the command as written, a replay the filled-in one", () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "dvk-vhs-"));
  const steps = [{ cmd: "echo a; b", cmdRaw: "echo ${X}", lines: [] }];
  assert.match(buildTape({}, steps, { out: "o.mp4", dataDir, live: true }).tape, /^Type .echo \$\{X\}.$/m);
  assert.match(buildTape({}, steps, { out: "o.mp4", dataDir }).tape, /^Type .echo a; b.$/m);
});
