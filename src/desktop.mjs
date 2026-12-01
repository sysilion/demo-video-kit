// Desktop app recording (macOS): a `desktop` scene records one app window while scripted
// AppleScript actions run in sync with the narration.
//
//   - id: notes
//     type: desktop
//     app: TextEdit                 # activated (and launched) before recording
//     window: Untitled              # optional: part of the window title
//     bounds: { x: 120, y: 90, width: 1280, height: 800 }   # optional: place the window first
//     fallback: skip                # when it cannot be recorded (CI, Linux, no permission): skip | card | ./clip.mp4 | ./still.png
//     actions:
//       - keystroke: "Hello from dvk"      # typed with a human rhythm
//       - key: cmd+b                       # return, tab, escape, arrows, cmd+shift+n …
//       - cue: 1                           # wait for narration line 2
//       - menu: [Format, Font, Bold]
//       - click: { x: 200, y: 120 }        # points, relative to the window
//       - applescript: 'tell application "TextEdit" to set bounds of front window to {0, 0, 900, 600}'
//       - pause: 1
//
// Recorders, best first: a ScreenCaptureKit helper (window capture, compiled once with swiftc),
// `screencapture -v` on the window rectangle, ffmpeg avfoundation cropped to it.
// macOS asks once for Screen Recording (the recorder) and Accessibility (keystrokes and clicks),
// both for the terminal app that runs dvk.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { has, mkdirp, sh, sleep } from "./util.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const DESKTOP_ACTIONS = ["activate", "keystroke", "key", "click", "menu", "applescript", "wait", "pause", "cue"];

// --- can we record here? --------------------------------------------------------------------
// Returns {ok} or {ok: false, why}. CI and non-macOS never record; DVK_DESKTOP=off forces a skip.
export function desktopSupport({ platform = process.platform, env = process.env, hasCmd = has } = {}) {
  if (env.DVK_DESKTOP === "off") return { ok: false, why: "DVK_DESKTOP=off" };
  if (platform !== "darwin") return { ok: false, why: `desktop recording needs macOS (this is ${platform})` };
  if (env.CI && env.DVK_DESKTOP !== "on") return { ok: false, why: "running in CI (no screen to record)" };
  if (!hasCmd("osascript")) return { ok: false, why: "osascript not found" };
  return { ok: true };
}

// What a desktop scene becomes when it cannot be recorded: null (dropped), a card, or an image/video scene.
export function fallbackScene(scene, why, { baseDir = process.cwd() } = {}) {
  const fb = scene.fallback ?? "skip";
  if (fb === "skip" || fb === false) return null;
  const keep = { id: scene.id, index: scene.index, lines: scene.lines, variants: scene.variants, dict: scene.dict, chapter: scene.chapter, priority: scene.priority,
    required: scene.required, transition: scene.transition, card: scene.card, cursor: scene.cursor, zoomStyle: scene.zoomStyle, theme: scene.theme, motion: scene.motion,
    look: scene.look, chrome: scene.chrome, frame: scene.frame, popStyle: scene.popStyle, pops: scene.pops || [], hold: scene.hold, lowerThird: scene.lowerThird };
  if (fb === "card") return { ...keep, type: "card", title: scene.title || scene.app, subtitle: scene.subtitle || "", kicker: scene.kicker };
  const src = path.resolve(baseDir, String(fb));
  if (!fs.existsSync(src)) throw new Error(`desktop scene ${scene.id}: fallback file not found: ${src}`);
  return /\.(png|jpe?g|webp|gif)$/i.test(src) ? { ...keep, type: "image", src, fit: scene.fit } : { ...keep, type: "video", src, duration: scene.duration };
}

// --- AppleScript ------------------------------------------------------------------------------
export const asString = (s) => `"${String(s).replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
const KEYCODES = { return: 36, enter: 76, tab: 48, space: 49, delete: 51, backspace: 51, escape: 53, esc: 53, left: 123, right: 124, down: 125, up: 126,
  home: 115, end: 119, pageup: 116, pagedown: 121, f1: 122, f2: 120, f3: 99, f4: 118, f5: 96, f6: 97, f7: 98, f8: 100, f9: 101, f10: 109, f11: 103, f12: 111 };
const MODS = { cmd: "command down", command: "command down", ctrl: "control down", control: "control down", alt: "option down", opt: "option down", option: "option down", shift: "shift down" };

// "cmd+shift+n" | "return" → the System Events statement
export function keyStatement(combo) {
  const parts = String(combo).toLowerCase().split("+").map((p) => p.trim()).filter(Boolean);
  const key = parts.pop();
  const mods = parts.map((m) => { if (!MODS[m]) throw new Error(`unknown modifier "${m}" in key: ${combo}`); return MODS[m]; });
  const using = mods.length ? ` using {${mods.join(", ")}}` : "";
  if (key in KEYCODES) return `key code ${KEYCODES[key]}${using}`;
  if ([...key].length === 1) return `keystroke ${asString(key)}${using}`;
  throw new Error(`unknown key "${key}" in key: ${combo}`);
}

// One action → AppleScript source (null for actions that only wait). win = {x, y} window origin in points.
export function actionScript(a, { app, win = { x: 0, y: 0 } } = {}) {
  const se = (body) => `tell application "System Events"\n${body}\nend tell`;
  switch (a.verb) {
    case "activate": return `tell application ${asString(a.activate === true || a.activate == null ? app : a.activate)} to activate`;
    case "keystroke": {
      const text = String(a.keystroke);
      const d = (a.delay ?? 55) / 1000;
      if (d <= 0) return se(`  keystroke ${asString(text)}`);
      // one character at a time, so typing is visible; a little slower after spaces and punctuation
      return se(`  repeat with ch in (characters of ${asString(text)})\n    keystroke (ch as text)\n    if (ch as text) is in {" ", ",", "."} then\n      delay ${(d * 1.8).toFixed(3)}\n    else\n      delay ${d.toFixed(3)}\n    end if\n  end repeat`);
    }
    case "key": return se(`  ${keyStatement(a.key)}`);
    case "click": {
      const p = a.click;
      if (!p || typeof p.x !== "number" || typeof p.y !== "number") throw new Error("desktop click needs {x, y} (points, relative to the window)");
      return se(`  click at {${Math.round(win.x + p.x)}, ${Math.round(win.y + p.y)}}`);
    }
    case "menu": {
      const items = [].concat(a.menu).map(String);
      if (items.length < 2) throw new Error("desktop menu needs [Menu, Item, …]");
      let ref = `menu bar item ${asString(items[0])} of menu bar 1`;
      let chain = `menu item ${asString(items[1])} of menu ${asString(items[0])} of ${ref}`;
      for (let i = 2; i < items.length; i++) chain = `menu item ${asString(items[i])} of menu ${asString(items[i - 1])} of ${chain}`;
      return se(`  tell process ${asString(a.process || app)}\n    click ${chain}\n  end tell`);
    }
    case "applescript": return String(a.applescript);
    default: return null;
  }
}

export function normalizeDesktopAction(a, where) {
  if (typeof a === "string") a = { [a]: true };
  if (!a || typeof a !== "object") throw new Error(`${where}: action must be a mapping`);
  const verbs = Object.keys(a).filter((k) => DESKTOP_ACTIONS.includes(k));
  if (verbs.length !== 1) throw new Error(`${where}: desktop action needs exactly one of ${DESKTOP_ACTIONS.join(", ")} (got ${Object.keys(a).join(", ")})`);
  const out = { ...a, verb: verbs[0] };
  actionScript(out, { app: "App" });   // validates keys, clicks and menus at load time
  return out;
}

const secs = (v) => (v >= 100 ? v / 1000 : v);

// Runs the actions against the scene clock. `osa(script)` executes AppleScript; errors carry the action.
export async function runDesktopActions(scene, { cues = [], clock, osa, win, wait = sleep, warn = () => {} }) {
  for (const [i, a] of (scene.actions || []).entries()) {
    if (a.at != null) await wait(Math.max(0, a.at - clock()) * 1000);
    if (a.verb === "cue") { const t = cues[a.cue]?.start; if (t != null) await wait(Math.max(0, t - clock()) * 1000); continue; }
    if (a.verb === "wait" || a.verb === "pause") { await wait(secs(a[a.verb]) * 1000 * (scene.pauseScale ?? 1)); continue; }
    const script = actionScript(a, { app: scene.app, win });
    try { await osa(script); }
    catch (e) {
      const msg = e.message.split("\n").find((l) => /error|not allowed|assistive/i.test(l)) || e.message.split("\n")[0];
      const hint = /not allowed|assistive|1002|-25211/i.test(e.message) ? " (grant Accessibility to your terminal: System Settings → Privacy & Security → Accessibility)" : "";
      if (!a.optional) throw new Error(`desktop scene ${scene.id} action #${i + 1} (${a.verb}): ${msg.trim()}${hint}`);
      warn(`${scene.id} action #${i + 1} (${a.verb}) failed: ${msg.trim()}`);
    }
    await wait((a.after ?? 0.25) * 1000);
  }
}

// --- windows ----------------------------------------------------------------------------------
const JXA_WINDOWS = `ObjC.import("CoreGraphics"); JSON.stringify(ObjC.deepUnwrap(ObjC.castRefToObject($.CGWindowListCopyWindowInfo(1 | 16, 0))).map(function (w) {
  return { id: w.kCGWindowNumber, app: w.kCGWindowOwnerName, pid: w.kCGWindowOwnerPID, layer: w.kCGWindowLayer, title: w.kCGWindowName || "", alpha: w.kCGWindowAlpha,
    x: w.kCGWindowBounds.X, y: w.kCGWindowBounds.Y, width: w.kCGWindowBounds.Width, height: w.kCGWindowBounds.Height }; }))`;
const JXA_SCREENS = `ObjC.import("AppKit"); JSON.stringify(ObjC.unwrap($.NSScreen.screens).map(function (s) { var f = s.frame; return { x: f.origin.x, y: f.origin.y, width: f.size.width, height: f.size.height, scale: s.backingScaleFactor }; }))`;

// onScreen: only what is visible on the current Space; false lists every window (other Spaces, minimized).
export const listWindows = (run = sh, onScreen = true) => JSON.parse(run("osascript", ["-l", "JavaScript", "-e", onScreen ? JXA_WINDOWS : JXA_WINDOWS.replace("1 | 16", "16")]));

// The app's frontmost normal window (CGWindowList is front-to-back), optionally by title.
// `pid` wins over the name: window owner names are localized ("계산기" for Calculator), process ids are not.
export function pickWindow(windows, { app, title, pid }) {
  const norm = (s) => String(s).toLowerCase();
  const mine = windows.filter((w) => w.layer === 0 && w.width >= 80 && w.height >= 60 && (w.alpha ?? 1) > 0 && (pid ? w.pid === pid : norm(w.app) === norm(app)));
  return (title ? mine.find((w) => norm(w.title).includes(norm(title))) : null) ?? (title ? null : mine[0]) ?? null;
}

// Window rectangle (points, global top-left origin) → crop in pixels of the screen that holds it.
// screens: NSScreen frames (bottom-left origin, primary first). Returns {index, x, y, w, h, scale} with even sizes.
export function cropFor(win, screens) {
  const primaryH = screens[0].height;
  const top = (s) => primaryH - (s.y + s.height);                    // the screen's top edge in top-left coordinates
  const cx = win.x + win.width / 2, cy = win.y + win.height / 2;
  let index = screens.findIndex((s) => cx >= s.x && cx < s.x + s.width && cy >= top(s) && cy < top(s) + s.height);
  if (index < 0) index = 0;
  const s = screens[index], k = s.scale || 1;
  const x0 = Math.max(0, win.x - s.x), y0 = Math.max(0, win.y - top(s));
  const x1 = Math.min(s.width, win.x - s.x + win.width), y1 = Math.min(s.height, win.y - top(s) + win.height);
  const even = (v) => Math.max(2, Math.floor(v / 2) * 2);
  return { index, x: Math.round(x0 * k), y: Math.round(y0 * k), w: even((x1 - x0) * k), h: even((y1 - y0) * k), scale: k };
}

// --- recorders --------------------------------------------------------------------------------
// The ScreenCaptureKit helper, compiled once into ~/.cache/dvk (null when swiftc is missing or fails).
let helperPath;
export function captureHelper({ run = sh, cacheDir = path.join(os.homedir(), ".cache", "dvk") } = {}) {
  if (helperPath !== undefined) return helperPath;
  const src = path.join(HERE, "desktop", "capture.swift");
  const bin = path.join(cacheDir, "dvk-capture");
  try {
    if (!fs.existsSync(bin) || fs.statSync(bin).mtimeMs < fs.statSync(src).mtimeMs) {
      if (!has("swiftc")) return (helperPath = null);
      mkdirp(cacheDir);
      run("swiftc", ["-O", src, "-o", bin]);
    }
    return (helperPath = bin);
  } catch { return (helperPath = null); }
}

// Which recorder to use and how to start it. kind: sck | screencapture | avfoundation
export function recorderCommand(kind, { win, crop, out, fps = 30, helper, screenDevice }) {
  if (kind === "sck") return { cmd: helper, args: ["--window", String(win.id), "--out", out, "--fps", String(fps)], file: out, ready: /^started /m, cropped: true };
  if (kind === "screencapture") {
    const file = out.replace(/\.mp4$/, ".mov");
    return { cmd: "screencapture", args: ["-v", "-x", "-C", "-R", `${Math.round(win.x)},${Math.round(win.y)},${Math.round(win.width)},${Math.round(win.height)}`, file], file, ready: null, cropped: true };
  }
  if (kind === "avfoundation") return { cmd: "ffmpeg", args: ["-y", "-v", "error", "-progress", "pipe:1", "-f", "avfoundation", "-capture_cursor", "1", "-framerate", String(fps), "-pixel_format", "uyvy422",
    "-i", `${screenDevice}:none`, "-vf", `crop=${crop.w}:${crop.h}:${crop.x}:${crop.y}`, "-c:v", "libx264", "-preset", "ultrafast", "-crf", "16", "-pix_fmt", "yuv420p", out], file: out, ready: /frame=\s*[1-9]/, cropped: true };
  throw new Error(`unknown desktop recorder "${kind}"`);
}

// "Capture screen N" device index for ffmpeg avfoundation
export function avScreenDevice(listing, screenIndex = 0) {
  const m = [...String(listing).matchAll(/\[(\d+)\]\s+Capture screen (\d+)/g)].find((m) => +m[2] === screenIndex);
  return m ? +m[1] : null;
}

function startRecorder(spec) {
  const p = spawn(spec.cmd, spec.args, { stdio: ["pipe", "pipe", "pipe"] });
  let out = "", err = "", exited = null;
  p.stdout.on("data", (d) => (out += d));
  p.stderr.on("data", (d) => (err += d));
  p.on("error", (e) => { exited = { error: e }; });
  p.on("close", (code) => { exited = exited || { code }; });
  return {
    // resolves when the first frame is in (or after a settle time for recorders that do not say), with the wall time of that moment
    async ready(timeout = 8000) {
      const t0 = Date.now();
      while (Date.now() - t0 < timeout) {
        if (exited) throw new Error(`${path.basename(spec.cmd)} exited${exited.code != null ? ` (code ${exited.code})` : ""}: ${(err || exited.error?.message || "").trim().split("\n").slice(-2).join(" ")}`);
        if (spec.ready ? spec.ready.test(out) : Date.now() - t0 > 1200) {
          const m = /^started ([\d.]+)/m.exec(out);
          return m ? parseFloat(m[1]) * 1000 : Date.now();
        }
        await sleep(40);
      }
      p.kill("SIGKILL");
      throw new Error(`${path.basename(spec.cmd)} did not start recording within ${timeout / 1000}s: ${err.trim().split("\n").slice(-2).join(" ")}`);
    },
    async stop() {
      if (!exited) {
        if (spec.cmd === "ffmpeg") p.stdin.write("q"); else p.kill("SIGINT");
        for (let i = 0; i < 200 && !exited; i++) await sleep(50);
        if (!exited) { p.kill("SIGKILL"); await sleep(200); }
      }
      return { out, err };
    },
  };
}

/**
 * Record a desktop scene. Returns {file, duration, actionsEnd, lead, recorder, window} where `lead`
 * is how far into the file the scene clock starts.
 * deps (all optional, for tests): {run, osa, start(spec) → {ready, stop}, helper, probe(file) → seconds, wait}
 */
export async function recordDesktop(scene, opts = {}) {
  const run = opts.deps?.run || sh;
  const osa = opts.deps?.osa || (async (script) => run("osascript", ["-e", script], { timeout: (scene.timeout ?? 20) * 1000 }));
  try { return await recordDesktopOnce(scene, opts); }
  finally {   // teardown always runs, also when the recording failed half-way
    for (const s of [].concat(scene.teardown ?? [])) { try { await osa(String(s)); } catch {} }
  }
}

async function recordDesktopOnce(scene, { cues = [], audio = 0, dir, hold = 0.6, fps = 30, warn = () => {}, deps = {} } = {}) {
  const run = deps.run || sh, wait = deps.wait || sleep;
  // every AppleScript call is bounded: a permission prompt nobody answers must not hang the build
  const osa = deps.osa || (async (script) => run("osascript", ["-e", script], { timeout: (scene.timeout ?? 20) * 1000 }));
  // an app that has just launched may refuse its first events: retry briefly
  const patient = async (script, tries = 6) => {
    for (let i = 0; ; i++) {
      try { return await osa(script); } catch (e) { if (i >= tries - 1) throw e; await wait(500); }
    }
  };
  let pid = null;
  const findWindow = async (tries = 24) => {
    for (let i = 0; i < tries; i++) {
      if (!pid) { try { pid = parseInt(await osa(`tell application "System Events" to get unix id of process ${asString(scene.process || scene.app)}`), 10) || null; } catch {} }
      const w = pickWindow(listWindows(run), { app: scene.process || scene.app, title: scene.window, pid });
      if (w) return w;
      await wait(250);
    }
    return null;
  };
  mkdirp(dir);
  // 1) bring the app up, run its setup, find the window, place it
  if (scene.launch !== false) {
    await patient(`tell application ${asString(scene.app)} to activate`);
    await wait((scene.launchWait ?? 1.0) * 1000);
  }
  for (const s of [].concat(scene.setup ?? [])) { await patient(String(s)); await wait(300); }
  let win = await findWindow();
  if (!win) {
    let elsewhere = false;
    try { elsewhere = !!pickWindow(listWindows(run, false), { app: scene.process || scene.app, title: scene.window, pid }); } catch {}
    throw new Error(`desktop scene ${scene.id}: ` + (elsewhere
      ? `the "${scene.app}" window is not on the visible desktop (another Space, a full-screen app in front, or a locked screen)`
      : `no window found for app "${scene.app}"${scene.window ? ` with a title containing "${scene.window}"` : ""}`));
  }
  if (scene.bounds) {
    const b = scene.bounds;
    try {
      await patient(`tell application "System Events" to tell process ${asString(scene.process || scene.app)}\n  set position of front window to {${b.x ?? 80}, ${b.y ?? 60}}\n  set size of front window to {${b.width ?? 1280}, ${b.height ?? 800}}\nend tell`, 3);
      await wait(400);
      win = (await findWindow(4)) || win;
    } catch (e) { warn(`${scene.id}: could not place the window (${e.message.split("\n").pop().trim().slice(0, 120)})`); }
  }
  const screens = JSON.parse(run("osascript", ["-l", "JavaScript", "-e", JXA_SCREENS]));
  const crop = cropFor(win, screens);

  // 2) pick a recorder: the first that starts wins
  const helper = deps.helper !== undefined ? deps.helper : captureHelper({ run });
  const order = [].concat(scene.recorder ?? [helper ? "sck" : null, "screencapture", "avfoundation"]).filter(Boolean);
  const out = path.join(dir, "desktop.mp4");
  let rec = null, spec = null, firstFrame = 0, kind = null;
  const errors = [];
  for (const k of order) {
    try {
      let screenDevice = null;
      if (k === "avfoundation") {
        let listing = "";
        try { run("ffmpeg", ["-hide_banner", "-f", "avfoundation", "-list_devices", "true", "-i", ""]); } catch (e) { listing = e.message; }
        screenDevice = avScreenDevice(listing, crop.index);
        if (screenDevice == null) throw new Error("ffmpeg lists no screen capture device");
      }
      if (k === "sck" && !helper) throw new Error("the ScreenCaptureKit helper is not available (needs swiftc)");
      spec = recorderCommand(k, { win, crop, out, fps, helper, screenDevice });
      fs.rmSync(spec.file, { force: true });
      rec = (deps.start || startRecorder)(spec);
      firstFrame = await rec.ready();
      kind = k;
      break;
    } catch (e) { errors.push(`${k}: ${e.message.split("\n")[0]}`); rec = null; }
  }
  if (!rec) throw new Error(`desktop scene ${scene.id}: no recorder could start (${errors.join("; ")}). Grant Screen Recording to your terminal: System Settings → Privacy & Security → Screen Recording`);
  for (const e of errors) warn(`${scene.id}: ${e}; trying the next recorder`);

  // 3) scene clock: actions in sync with the narration cues
  const t0 = Date.now();
  const clock = () => (Date.now() - t0) / 1000;
  let actionsEnd = 0, failure = null;
  try {
    await runDesktopActions(scene, { cues, clock, osa, win, wait, warn });
    actionsEnd = clock();
    const want = scene.duration != null ? Math.max(scene.duration, audio) : Math.max(audio + (scene.hold ?? hold), actionsEnd + 0.3, scene.min ?? 2);
    if (want > clock()) await wait((want - clock()) * 1000);
  } catch (e) { failure = e; }
  const duration = clock();
  await rec.stop();
  if (failure) throw failure;
  if (!fs.existsSync(spec.file) || fs.statSync(spec.file).size < 1000) throw new Error(`desktop scene ${scene.id}: ${kind} wrote no video (Screen Recording permission?)`);
  return { file: spec.file, duration: Math.round(duration * 1000) / 1000, actionsEnd: Math.round(actionsEnd * 1000) / 1000,
    lead: Math.max(0, (t0 - firstFrame) / 1000), recorder: kind, window: { id: win.id, width: win.width, height: win.height } };
}
