import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { actionScript, asString, avScreenDevice, cropFor, desktopSupport, fallbackScene, keyStatement, normalizeDesktopAction, pickWindow,
  recordDesktop, recorderCommand, runDesktopActions } from "../src/desktop.mjs";
import { normalize, StoryboardError } from "../src/storyboard.mjs";
import { build, preflightDesktop, resolveDesktop } from "../src/build.mjs";
import { estimateActions } from "../src/planner.mjs";
import { sceneCacheable } from "../src/cache.mjs";
import { has, probeDuration, sh } from "../src/util.mjs";

const SB = (scene, extra = {}) => normalize({ title: "Desk", video: { width: 480, height: 270, fps: 15 }, check: { ocr: false },
  outputs: { formats: ["16x9"], gif: false, thumbnail: false, timeline: false }, scenes: [{ id: "intro", title: "Hi" }, scene], ...extra }, { baseDir: os.tmpdir() });
const DESK = { id: "app", type: "desktop", app: "TextEdit", actions: [{ keystroke: "Hello" }, { cue: 0 }, { key: "cmd+b" }, { menu: ["Format", "Font", "Bold"] }, { click: { x: 10, y: 20 } }, { pause: 0.2 }] };

test("desktopSupport: macOS only, never in CI unless forced, can be switched off", () => {
  const yes = () => "/usr/bin/osascript";
  assert.deepEqual(desktopSupport({ platform: "darwin", env: {}, hasCmd: yes }), { ok: true });
  assert.match(desktopSupport({ platform: "linux", env: {}, hasCmd: yes }).why, /needs macOS \(this is linux\)/);
  assert.match(desktopSupport({ platform: "darwin", env: { CI: "true" }, hasCmd: yes }).why, /CI/);
  assert.equal(desktopSupport({ platform: "darwin", env: { CI: "true", DVK_DESKTOP: "on" }, hasCmd: yes }).ok, true);
  assert.equal(desktopSupport({ platform: "darwin", env: { DVK_DESKTOP: "off" }, hasCmd: yes }).ok, false);
  assert.equal(desktopSupport({ platform: "darwin", env: {}, hasCmd: () => null }).ok, false);
});

test("storyboard: desktop scenes validate their app and actions", () => {
  const sb = SB(DESK);
  assert.equal(sb.scenes[1].type, "desktop");
  assert.deepEqual(sb.scenes[1].actions.map((a) => a.verb), ["keystroke", "cue", "key", "menu", "click", "pause"]);
  assert.equal(SB({ id: "x", app: "Notes" }).scenes[1].type, "desktop");                       // inferred from `app`
  assert.throws(() => SB({ id: "x", type: "desktop" }), /needs `app`/);
  assert.throws(() => SB({ ...DESK, actions: [{ goto: "http://x" }] }), StoryboardError);
  assert.throws(() => SB({ ...DESK, actions: [{ key: "hyper+x" }] }), /unknown modifier "hyper"/);
  assert.throws(() => SB({ ...DESK, actions: [{ click: "#button" }] }), /click needs \{x, y\}/);
  assert.equal(sceneCacheable(sb.scenes[1], sb, { ok: true }), false);                         // a live screen is never cached
  assert.ok(estimateActions(sb.scenes[1], [1.5]).total > 1.5);
});

test("AppleScript generation: escaping, keys, menus, window-relative clicks", () => {
  assert.equal(asString('say "hi" \\ there'), '"say \\"hi\\" \\\\ there"');
  assert.equal(keyStatement("cmd+shift+n"), 'keystroke "n" using {command down, shift down}');
  assert.equal(keyStatement("return"), "key code 36");
  assert.equal(keyStatement("alt+left"), "key code 123 using {option down}");
  assert.throws(() => keyStatement("cmd+banana"), /unknown key/);
  const ctx = { app: "TextEdit", win: { x: 100, y: 50 } };
  assert.equal(actionScript({ verb: "activate" }, ctx), 'tell application "TextEdit" to activate');
  assert.match(actionScript({ verb: "keystroke", keystroke: 'a "b"', delay: 40 }, ctx), /repeat with ch in \(characters of "a \\"b\\""\)[\s\S]*delay 0\.040/);
  assert.equal(actionScript({ verb: "keystroke", keystroke: "fast", delay: 0 }, ctx), 'tell application "System Events"\n  keystroke "fast"\nend tell');
  assert.match(actionScript({ verb: "click", click: { x: 10, y: 20 } }, ctx), /click at \{110, 70\}/);
  assert.match(actionScript({ verb: "menu", menu: ["Format", "Font", "Bold"] }, ctx),
    /tell process "TextEdit"\n    click menu item "Bold" of menu "Font" of menu item "Font" of menu "Format" of menu bar item "Format" of menu bar 1/);
  assert.equal(actionScript({ verb: "applescript", applescript: "beep" }, ctx), "beep");
  assert.equal(actionScript({ verb: "pause", pause: 1 }, ctx), null);
  assert.equal(normalizeDesktopAction("activate", "x").verb, "activate");
});

test("runDesktopActions: waits for cues, runs scripts in order, optional steps survive, permission errors explain themselves", async () => {
  let now = 0;
  const calls = [];
  const ctx = { cues: [{ start: 2 }, { start: 5 }], clock: () => now, wait: async (ms) => { now += ms / 1000; }, win: { x: 0, y: 0 } };
  const scene = { id: "s", app: "TextEdit", actions: [{ verb: "keystroke", keystroke: "a" }, { verb: "cue", cue: 1 }, { verb: "key", key: "return" }, { verb: "pause", pause: 500 }] };
  await runDesktopActions(scene, { ...ctx, osa: async (s) => { calls.push([Math.round(now * 100) / 100, s.split("\n")[1].trim()]); } });
  assert.equal(calls[0][0], 0);
  assert.equal(calls[1][0], 5);                                    // "return" waited for narration line 2
  assert.equal(calls[1][1], "key code 36");
  assert.ok(Math.abs(now - 5.75) < 1e-6);                          // + after (0.25) + pause 500ms
  const denied = async () => { throw new Error("osascript\nexecution error: System Events got an error: osascript is not allowed to send keystrokes. (1002)"); };
  await assert.rejects(runDesktopActions(scene, { ...ctx, osa: denied }), /action #1 \(keystroke\).*not allowed.*Accessibility/s);
  const warns = [];
  await runDesktopActions({ ...scene, actions: [{ verb: "key", key: "tab", optional: true }] }, { ...ctx, osa: denied, warn: (m) => warns.push(m) });
  assert.equal(warns.length, 1);
});

test("pickWindow prefers the process id (owner names are localized); cropFor maps points to screen pixels", () => {
  const wins = [{ id: 1, app: "Dock", pid: 9, layer: 20, width: 1440, height: 80, x: 0, y: 820 }, { id: 2, app: "계산기", pid: 42, layer: 0, title: "", width: 230, height: 408, x: 100, y: 200 },
    { id: 3, app: "TextEdit", pid: 7, layer: 0, title: "Untitled", width: 600, height: 400, x: 50, y: 60 }, { id: 4, app: "TextEdit", pid: 7, layer: 0, title: "notes.txt", width: 600, height: 400, x: 80, y: 90 },
    { id: 5, app: "TextEdit", pid: 7, layer: 0, title: "tiny", width: 20, height: 20, x: 0, y: 0 }];
  assert.equal(pickWindow(wins, { app: "Calculator" }), null);
  assert.equal(pickWindow(wins, { app: "Calculator", pid: 42 }).id, 2);
  assert.equal(pickWindow(wins, { app: "textedit" }).id, 3);                 // frontmost first
  assert.equal(pickWindow(wins, { app: "TextEdit", title: "notes" }).id, 4);
  assert.equal(pickWindow(wins, { app: "TextEdit", title: "missing" }), null);
  // primary 1440x900 @2x; a second 1920x1080 @1x display above it (NSScreen y = 900, i.e. top-left y = -1080)
  const screens = [{ x: 0, y: 0, width: 1440, height: 900, scale: 2 }, { x: -240, y: 900, width: 1920, height: 1080, scale: 1 }];
  assert.deepEqual(cropFor({ x: 100, y: 200, width: 231, height: 409 }, screens), { index: 0, x: 200, y: 400, w: 462, h: 818, scale: 2 });
  assert.deepEqual(cropFor({ x: 0, y: -1000, width: 800, height: 600 }, screens), { index: 1, x: 240, y: 80, w: 800, h: 600, scale: 1 });
  assert.deepEqual(cropFor({ x: 1300, y: 800, width: 400, height: 300 }, screens), { index: 0, x: 2600, y: 1600, w: 280, h: 200, scale: 2 });   // clipped to the screen
});

test("recorder commands: ScreenCaptureKit helper, screencapture on the window rectangle, ffmpeg avfoundation with a crop", () => {
  const win = { id: 77, x: 100.4, y: 200, width: 640, height: 480 }, crop = { index: 1, x: 200, y: 400, w: 1280, h: 960 };
  const sck = recorderCommand("sck", { win, crop, out: "/t/desktop.mp4", fps: 30, helper: "/c/dvk-capture" });
  assert.deepEqual([sck.cmd, ...sck.args], ["/c/dvk-capture", "--window", "77", "--out", "/t/desktop.mp4", "--fps", "30"]);
  assert.ok(sck.ready.test("started 1764590000.12\n"));
  const sc = recorderCommand("screencapture", { win, crop, out: "/t/desktop.mp4" });
  assert.deepEqual(sc.args, ["-v", "-x", "-C", "-R", "100,200,640,480", "/t/desktop.mov"]);
  assert.equal(sc.file, "/t/desktop.mov");
  const av = recorderCommand("avfoundation", { win, crop, out: "/t/desktop.mp4", fps: 30, screenDevice: 3 });
  assert.equal(av.cmd, "ffmpeg");
  assert.ok(av.args.join(" ").includes("-f avfoundation -capture_cursor 1 -framerate 30") && av.args.includes("3:none") && av.args.includes("crop=1280:960:200:400"));
  assert.throws(() => recorderCommand("vhs", { win, crop, out: "x" }), /unknown desktop recorder/);
  const listing = "[AVFoundation indev @ 0x1] AVFoundation video devices:\n[AVFoundation indev @ 0x1] [0] FaceTime HD Camera\n[AVFoundation indev @ 0x1] [2] Capture screen 0\n[AVFoundation indev @ 0x1] [3] Capture screen 1\n";
  assert.equal(avScreenDevice(listing, 1), 3);
  assert.equal(avScreenDevice(listing, 5), null);
});

test("fallbacks when a desktop scene cannot be recorded: skip, card, clip or still", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dvk-desk-"));
  fs.writeFileSync(path.join(dir, "clip.mp4"), "x"); fs.writeFileSync(path.join(dir, "still.png"), "x");
  const sb = SB({ ...DESK, narration: "Typing into a real app." });
  const s = sb.scenes[1];
  assert.equal(fallbackScene(s, "CI"), null);
  const card = fallbackScene({ ...s, fallback: "card" }, "CI");
  assert.deepEqual([card.type, card.title, card.id, card.lines.length], ["card", "TextEdit", "app", 1]);
  assert.equal(fallbackScene({ ...s, fallback: "./clip.mp4" }, "CI", { baseDir: dir }).type, "video");
  assert.equal(fallbackScene({ ...s, fallback: "./still.png" }, "CI", { baseDir: dir }).type, "image");
  assert.throws(() => fallbackScene({ ...s, fallback: "./nope.mp4" }, "CI", { baseDir: dir }), /fallback file not found/);
  const logs = [];
  const linux = { ok: false, why: "desktop recording needs macOS (this is linux)" };
  assert.deepEqual(resolveDesktop(sb, sb.scenes, (m) => logs.push(m), linux).map((x) => x.id), ["intro"]);
  assert.match(logs[0], /app: desktop recording skipped \(desktop recording needs macOS.*scene dropped/);
  assert.deepEqual(resolveDesktop(sb, sb.scenes.map((x) => ({ ...x, fallback: "card" })), () => {}, linux).map((x) => x.type), ["card", "card"]);
  assert.equal(resolveDesktop(sb, sb.scenes, () => {}, { ok: true }), sb.scenes);
  // dry run: a missing app is a problem on a Mac that can record, and nothing at all elsewhere
  assert.deepEqual(preflightDesktop(sb.scenes, { support: linux }), []);
  assert.deepEqual(preflightDesktop(sb.scenes, { support: { ok: true }, run: () => { throw new Error("no app"); } }).map((p) => [p.scene, p.kind]), [["app", "app"]]);
  assert.deepEqual(preflightDesktop(sb.scenes, { support: { ok: true }, run: () => "com.apple.TextEdit" }), []);
});

// The whole recording path with a mock recorder: a fake window list, fake AppleScript, and a "recorder"
// that writes a real clip with ffmpeg so the result can be composed like any other scene.
function mockDeps({ windows, failFirst = false, osaLog = [] } = {}) {
  const run = (cmd, args, o) => {
    if (cmd === "osascript" && args[0] === "-l") return /NSScreen/.test(args[3]) ? JSON.stringify([{ x: 0, y: 0, width: 1440, height: 900, scale: 2 }]) : JSON.stringify(windows);
    if (cmd === "ffmpeg" && args.includes("-list_devices")) throw new Error("[0] Capture screen 0");
    return sh(cmd, args, o);
  };
  const started = [];
  const start = (spec) => {
    started.push(spec);
    return {
      async ready() {
        if (failFirst && started.length === 1) throw new Error("screencapture exited (code 1): capture error");
        return Date.now() - 350;                                    // the first frame landed 0.35 s before the scene clock starts
      },
      async stop() {
        const size = /crop=(\d+):(\d+)/.exec(spec.args.join(" ")) || [0, 320, 200];
        sh("ffmpeg", ["-y", "-v", "error", "-f", "lavfi", "-i", `testsrc=size=${size[1]}x${size[2]}:rate=15`, "-t", "3", "-pix_fmt", "yuv420p", spec.file]);
        return { out: "", err: "" };
      },
    };
  };
  return { deps: { run, start, helper: null, osa: async (s) => { osaLog.push(s); return /unix id/.test(s) ? "42\n" : ""; } }, started, osaLog };
}
const WINDOWS = [{ id: 5, app: "텍스트 편집기", pid: 42, layer: 0, title: "Untitled", alpha: 1, x: 100, y: 80, width: 320, height: 200 }];

test("recordDesktop with a mock recorder: window by pid, recorder fallback order, setup/teardown, clock offset", { skip: !has("ffmpeg") }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dvk-desk-"));
  const scene = { id: "app", app: "TextEdit", setup: ["tell application \"TextEdit\" to make new document"], teardown: ["tell application \"TextEdit\" to quit"],
    actions: [{ verb: "keystroke", keystroke: "Hi" }, { verb: "pause", pause: 0.1 }], min: 0.5, hold: 0.1 };
  const m = mockDeps({ windows: WINDOWS, failFirst: true });
  const warns = [];
  const r = await recordDesktop(scene, { audio: 0.6, dir, deps: m.deps, warn: (w) => warns.push(w) });
  assert.equal(r.recorder, "avfoundation");                                       // screencapture failed first → next recorder
  assert.match(warns[0], /screencapture: .*capture error; trying the next recorder/);
  assert.deepEqual(m.started.map((s) => s.cmd), ["screencapture", "ffmpeg"]);
  assert.ok(m.started[1].args.includes("crop=640:400:200:160") && m.started[1].args.includes("0:none"));   // 320x200 pt window @2x
  assert.equal(r.window.id, 5);
  assert.ok(r.lead >= 0.3 && r.lead < 1);
  assert.ok(r.duration >= 0.65 && r.actionsEnd > 0 && r.actionsEnd <= r.duration, JSON.stringify(r));
  assert.ok(probeDuration(r.file) > 2);
  assert.equal(m.osaLog[0], 'tell application "TextEdit" to activate');
  assert.match(m.osaLog[1], /make new document/);
  assert.equal(m.osaLog.at(-1), 'tell application "TextEdit" to quit');
  // no window on the visible desktop: a clear error, and teardown still runs
  const none = mockDeps({ windows: [] });
  await assert.rejects(recordDesktop({ ...scene, id: "gone", launchWait: 0 }, { dir, deps: { ...none.deps, wait: async () => {} } }), /no window found for app "TextEdit"/);
  assert.equal(none.osaLog.at(-1), 'tell application "TextEdit" to quit');
  // every recorder fails: the error names them and the permission to grant
  const dead = mockDeps({ windows: WINDOWS });
  dead.deps.start = () => ({ ready: async () => { throw new Error("capture error"); }, stop: async () => ({}) });
  await assert.rejects(recordDesktop(scene, { dir, deps: dead.deps }), /no recorder could start \(screencapture: capture error; avfoundation: capture error\).*Screen Recording/);
});

test("build: a desktop scene recorded by the mock recorder is composed into the video, trimmed to the scene clock", { skip: !has("ffmpeg") }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dvk-desk-"));
  const sb = normalize({ title: "Desk", video: { width: 480, height: 270, fps: 15 }, check: { ocr: false }, outputs: { formats: ["16x9"], gif: false, thumbnail: false, timeline: false },
    scenes: [{ id: "intro", title: "Hi" }, { id: "app", type: "desktop", app: "TextEdit", min: 1.5, actions: [{ keystroke: "Hello" }, { pause: 0.2 }] }] }, { baseDir: dir });
  const m = mockDeps({ windows: WINDOWS });
  const logs = [];
  const r = await build(sb, { check: false, fast: true, log: (l) => logs.push(l), desktop: { support: { ok: true }, deps: m.deps } });
  assert.deepEqual(r.scenes.map((s) => [s.id, s.type]), [["intro", "card"], ["app", "desktop"]]);
  assert.ok(r.scenes[1].duration >= 1.4 && r.scenes[1].duration < 3);
  assert.ok(logs.some((l) => /app\s+desktop.*\(screencapture\)/.test(l)));
  assert.equal(r.cache.uncacheable.join(), "app");                               // recorded live every time
  assert.ok(Math.abs(probeDuration(r.files["16x9"]) - r.total) < 0.2);
  fs.rmSync(dir, { recursive: true, force: true });
});

test("build: a desktop scene that cannot be recorded is skipped (Linux/CI) and the video still builds", { skip: !has("ffmpeg") }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dvk-desk-"));
  const sb = normalize({ title: "Desk", video: { width: 480, height: 270, fps: 15 }, check: { ocr: false }, outputs: { formats: ["16x9"], gif: false, thumbnail: false, timeline: false },
    scenes: [{ id: "intro", title: "Hi" }, { id: "app", type: "desktop", app: "TextEdit", actions: [{ keystroke: "Hello" }] }, { id: "outro", title: "Bye" }] }, { baseDir: dir });
  const old = process.env.DVK_DESKTOP;
  process.env.DVK_DESKTOP = "off";                                                // what CI and non-macOS hosts look like
  try {
    const logs = [];
    const r = await build(sb, { check: false, fast: true, log: (m) => logs.push(m) });
    assert.deepEqual(r.scenes.map((s) => s.id), ["intro", "outro"]);
    assert.ok(logs.some((l) => /app: desktop recording skipped \(DVK_DESKTOP=off\); scene dropped/.test(l)));
    assert.ok(fs.existsSync(r.files["16x9"]));
  } finally { if (old === undefined) delete process.env.DVK_DESKTOP; else process.env.DVK_DESKTOP = old; fs.rmSync(dir, { recursive: true, force: true }); }
});
