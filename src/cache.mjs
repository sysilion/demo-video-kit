// Incremental per-scene render cache.
//
// A scene's encoded segment is reused when nothing that goes into it has changed: the scene
// definition, the resolved style, its narration audio (content hash + cue timing), captured
// terminal output, the app it records (where that can be fingerprinted) and dvk's own code.
//
//   <storyboard dir>/.dvk-cache/scenes/<key>.mp4 + <key>.json   {duration, actionsEnd, text, boxes, cost}
//   <storyboard dir>/.dvk-cache/preflight/<key>.ok              a dry run that passed with these inputs
//
// Browser scenes are cached only when the app is known not to have changed:
//   - `serve: ./site` with {{base}} URLs and no services: the directory is hashed, or
//   - `cache: {fingerprint: [paths..., {run: "git -C ../app rev-parse HEAD"}]}` says what to hash, or
//   - `cache: {browser: true}` (you take responsibility).
// Anything else (an external URL, an app started by `setup:`) is re-recorded every build.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { sh } from "./util.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SKIP = new Set(["node_modules", ".git", "out", ".dvk-cache", ".DS_Store"]);
const sha = (...parts) => {
  const h = crypto.createHash("sha1");
  for (const p of parts) h.update(typeof p === "string" || Buffer.isBuffer(p) ? p : JSON.stringify(p)), h.update("\0");
  return h.digest("hex");
};
export const digest = (...parts) => sha(...parts).slice(0, 20);

const fileMemo = new Map();
// Content hash of a file, or of every file under a directory (names + contents, sorted).
export function fingerprintPath(p) {
  let st;
  try { st = fs.statSync(p); } catch { return "missing"; }
  if (st.isDirectory()) {   // never memoized: a directory's own mtime does not change when a file inside is rewritten
    const parts = [];
    for (const name of fs.readdirSync(p).sort()) if (!SKIP.has(name)) parts.push(name, fingerprintPath(path.join(p, name)));
    return sha("dir", ...parts);
  }
  const memoKey = `${p}:${st.ino}:${st.mtimeMs}:${st.ctimeMs}:${st.size}`;
  if (fileMemo.has(memoKey)) return fileMemo.get(memoKey);
  const out = st.size > (64 << 20) ? sha("big", st.size, st.mtimeMs)   // large media: size + mtime
    : sha("file", fs.readFileSync(p));
  fileMemo.set(memoKey, out);
  return out;
}

// dvk itself: package version + every source file, so a new release or a local edit invalidates.
let codeFp;
export function codeFingerprint() {
  if (codeFp) return codeFp;
  let version = "0";
  try { version = JSON.parse(fs.readFileSync(path.join(HERE, "..", "package.json"), "utf8")).version; } catch {}
  return (codeFp = digest(version, fingerprintPath(HERE)));
}
export const dvkVersion = () => { try { return JSON.parse(fs.readFileSync(path.join(HERE, "..", "package.json"), "utf8")).version; } catch { return "0"; } };

// cache: false | true | {scenes, browser: "auto" | true | false, fingerprint: [path | {run}]}
export function cacheConfig(v) {
  if (v === false) return { enabled: false, browser: false, fingerprint: [] };
  const o = v && typeof v === "object" ? v : {};
  return { enabled: o.scenes !== false, browser: o.browser ?? "auto", fingerprint: [].concat(o.fingerprint ?? []) };
}

const isLocalUrl = (u) => typeof u === "string" && (u.startsWith("{{base}}") || /^\/(?!\/)/.test(u));

// What the recorded app looks like right now. `ok` says whether browser scenes may be cached.
export function appFingerprint(sb, { run = sh } = {}) {
  const cfg = cacheConfig(sb.cache);
  const parts = [];
  for (const f of cfg.fingerprint) {
    if (f && typeof f === "object" && f.run) {
      try { parts.push("run", f.run, run("sh", ["-c", f.run], { cwd: sb.baseDir }).trim()); }
      catch (e) { return { ok: false, value: null, why: `fingerprint command failed: ${f.run}` }; }
    } else parts.push("path", String(f), fingerprintPath(path.resolve(sb.baseDir, String(f))));
  }
  if (sb.serve) parts.push("serve", fingerprintPath(sb.serve));
  parts.push("setup", sb.setup || [], sb.teardown || [], sb.server || null, sb.env || {}, sb.baseUrl || null, sb.cookies || []);
  const value = digest(...parts);
  if (cfg.browser === false) return { ok: false, value, why: "cache.browser is off" };
  if (cfg.browser === true || cfg.fingerprint.length) return { ok: true, value };
  const services = (sb.setup || []).length || sb.server;
  if (!sb.serve || services || sb.baseUrl) return { ok: false, value, why: "the app is not a static `serve:` directory (add cache.fingerprint to cache browser scenes)" };
  return { ok: true, value };
}

// A browser scene is cacheable when the app is fingerprinted and every URL it visits is local to it.
export function sceneCacheable(scene, sb, app) {
  if (scene.cache === false) return false;
  if (scene.type === "terminal" && typeof scene.vhs === "object" && scene.vhs?.live) return false;   // live shell output
  if (scene.type === "desktop") return false;                                                         // a live screen
  if (scene.type !== "browser") return true;
  if (!app.ok) return false;
  const cfg = cacheConfig(sb.cache);
  if (cfg.browser === true || cfg.fingerprint.length) return true;
  const urls = [scene.url, ...(scene.actions || []).map((a) => a.goto)].filter(Boolean);
  return urls.every(isLocalUrl);
}

const STYLE_FIELDS = ["video", "theme", "timing", "lang", "locale", "timezone", "look", "chrome", "motion", "cursor", "zoom", "frame",
  "pops", "badge", "mask", "ticker", "vhsStyle", "terminal"];

// Everything that decides what a scene's segment looks like and how long it is.
export function sceneKey(scene, sb, { cues = [], audio = 0, termSteps, app, offset = 0, scale = 1, fast = false, extra } = {}) {
  const { variants, index, ...def } = scene;   // unused variants and position do not change the picture
  const style = Object.fromEntries(STYLE_FIELDS.map((k) => [k, sb[k] ?? null]));
  const narration = cues.map((c) => [c.start, c.end, c.wav ? fingerprintPath(c.wav) : null]);
  const files = [];
  if (scene.type === "image" || scene.type === "video") files.push(fingerprintPath(scene.src));
  if (scene.logo) files.push(fingerprintPath(path.resolve(sb.baseDir, scene.logo)));
  const ticker = sb.ticker?.length ? Math.round(offset * 1000) : 0;   // a ticker scrolls across cuts
  return digest(codeFingerprint(), def, style, narration, audio, termSteps?.map((s) => [s.cmd, s.lines]) ?? null,
    scene.type === "browser" ? app?.value : null, files, ticker, scale, fast, extra ?? null);
}

export class SceneCache {
  constructor(baseDir) { this.dir = path.join(baseDir, ".dvk-cache", "scenes"); }
  get(key) {
    const seg = path.join(this.dir, `${key}.mp4`), metaFile = path.join(this.dir, `${key}.json`);
    if (!fs.existsSync(seg) || !fs.existsSync(metaFile)) return null;
    try {
      const meta = JSON.parse(fs.readFileSync(metaFile, "utf8"));
      const now = new Date();
      fs.utimesSync(metaFile, now, now);   // last used, for pruning
      return { seg, meta };
    } catch { return null; }
  }
  put(key, segFile, meta) {
    fs.mkdirSync(this.dir, { recursive: true });
    const seg = path.join(this.dir, `${key}.mp4`);
    fs.copyFileSync(segFile, seg + ".part");
    fs.renameSync(seg + ".part", seg);
    fs.writeFileSync(path.join(this.dir, `${key}.json`), JSON.stringify(meta));
    return seg;
  }
  // Drop entries not used for `days` (run after each build so the cache cannot grow without bound).
  prune(days = 14) {
    if (!fs.existsSync(this.dir)) return 0;
    const limit = Date.now() - days * 86400e3;
    let n = 0;
    for (const f of fs.readdirSync(this.dir)) {
      if (!f.endsWith(".json")) continue;
      if (fs.statSync(path.join(this.dir, f)).mtimeMs < limit) {
        fs.rmSync(path.join(this.dir, f), { force: true });
        fs.rmSync(path.join(this.dir, f.replace(/\.json$/, ".mp4")), { force: true });
        n++;
      }
    }
    return n;
  }
}

// Pre-flight results: a dry run that passed is not repeated while its inputs are unchanged.
export function preflightKey(sb, scenes) {
  const app = appFingerprint(sb);
  const browser = scenes.filter((s) => s.type === "browser");
  if (!cacheConfig(sb.cache).enabled || !browser.every((s) => sceneCacheable(s, sb, app))) return null;
  return digest(codeFingerprint(), app.value, browser.map(({ variants, index, lines, ...s }) => s), sb.check?.ignoreConsole ?? null, sb.video, sb.lang);
}
const preflightFile = (sb, key) => path.join(sb.baseDir, ".dvk-cache", "preflight", `${key}.ok`);
export const preflightPassed = (sb, key) => !!key && fs.existsSync(preflightFile(sb, key));
export function markPreflight(sb, key) {
  if (!key) return;
  fs.mkdirSync(path.dirname(preflightFile(sb, key)), { recursive: true });
  fs.writeFileSync(preflightFile(sb, key), new Date().toISOString());
}

const KINDS = { scenes: "recorded scene segments", preflight: "passed dry runs", tts: "narration audio", llm: "LLM answers", sfx: "sound effects" };
function dirSize(d) {
  let bytes = 0, files = 0;
  if (!fs.existsSync(d)) return { bytes, files };
  for (const e of fs.readdirSync(d, { withFileTypes: true })) {
    const p = path.join(d, e.name);
    if (e.isDirectory()) { const r = dirSize(p); bytes += r.bytes; files += r.files; }
    else { bytes += fs.statSync(p).size; files++; }
  }
  return { bytes, files };
}
export function cacheInfo(baseDir) {
  const root = path.join(baseDir, ".dvk-cache");
  return { root, kinds: Object.entries(KINDS).map(([name, what]) => ({ name, what, ...dirSize(path.join(root, name)) })) };
}
// `dvk cache clean`: render caches only (scenes, preflight); `all` also removes narration, LLM and SFX.
export function cleanCache(baseDir, { all = false } = {}) {
  const root = path.join(baseDir, ".dvk-cache");
  const removed = [];
  for (const name of all ? Object.keys(KINDS) : ["scenes", "preflight"]) {
    const d = path.join(root, name);
    const { bytes, files } = dirSize(d);
    if (files || fs.existsSync(d)) { fs.rmSync(d, { recursive: true, force: true }); removed.push({ name, bytes, files }); }
  }
  return removed;
}
export const fmtBytes = (b) => (b >= 1 << 30 ? `${(b / (1 << 30)).toFixed(1)} GB` : b >= 1 << 20 ? `${(b / (1 << 20)).toFixed(1)} MB` : `${Math.ceil(b / 1024)} KB`);
