// Small process/file helpers shared by the pipeline.
import { spawn, spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export function sh(cmd, args, opts = {}) {
  const r = spawnSync(cmd, args, { encoding: "utf8", maxBuffer: 64 << 20, ...opts });
  if (r.error) throw new Error(`${cmd}: ${r.error.message}`);
  if (r.status !== 0) throw new Error(`${cmd} ${args.join(" ").slice(0, 400)}\n${(r.stderr || "").slice(-2000)}`);
  return r.stdout;
}

// async variant for long ffmpeg runs (keeps the event loop free)
export function run(cmd, args, { onSpawn, ...opts } = {}) {
  return new Promise((resolve, reject) => {
    const p = spawn(cmd, args, { stdio: ["ignore", "pipe", "pipe"], ...opts });
    onSpawn?.(p);
    let out = "", err = "";
    p.stdout.on("data", (d) => (out += d));
    p.stderr.on("data", (d) => (err += d));
    p.on("error", reject);
    p.on("close", (code) => code === 0 ? resolve(out)
      : reject(new Error(`${cmd} ${args.join(" ").slice(0, 400)}\n${err.slice(-3000)}`)));
  });
}

export function has(cmd) {
  const r = spawnSync("sh", ["-c", `command -v ${cmd}`], { encoding: "utf8" });
  return r.status === 0 ? r.stdout.trim() : null;
}

export const probeDuration = (f) =>
  parseFloat(sh("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", f]));

export const hash = (...parts) =>
  crypto.createHash("sha1").update(JSON.stringify(parts)).digest("hex").slice(0, 16);

export const mkdirp = (d) => (fs.mkdirSync(d, { recursive: true }), d);

export const fmtClock = (s) => {
  s = Math.max(0, Math.floor(s));
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
  const p = (n) => String(n).padStart(2, "0");
  return h ? `${h}:${p(m)}:${p(sec)}` : `${p(m)}:${p(sec)}`;
};

/** Run `fn(item, index)` over the items, at most `limit` at a time. After a failure nothing new is started. */
export async function mapLimit(items, limit, fn) {
  const res = new Array(items.length);
  let i = 0, failed = false;
  const worker = async () => {
    while (i < items.length && !failed) {
      const k = i++;
      try { res[k] = await fn(items[k], k); } catch (e) { failed = true; throw e; }
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return res;
}

export const ENV_VAR = /\$\{([A-Z_][A-Z0-9_]*)(?::-([^}]*))?\}/g;
/** Fill ${VAR} and ${VAR:-default} in one string. As in a shell, an empty variable takes the default too. */
export const expandEnv = (text, env = process.env) => text.replace(ENV_VAR, (_, k, d) => env[k] || (d ?? ""));

/** The `file` line of an ffconcat list. A quote in the path is closed, escaped and reopened. */
export const concatFile = (f) => `file '${String(f).replaceAll("'", "'\\''")}'`;

/** First line of an error's message: what goes into a one-line warning. */
export const firstLine = (e) => String(e?.message ?? e).split("\n")[0];

/** Parse a JSON file; `fallback` when it is missing or broken. */
export function readJson(file, fallback = null) {
  try { return JSON.parse(fs.readFileSync(file, "utf8")); } catch { return fallback; }
}

/** <storyboard dir>/.dvk-cache[/<kind>]: tts, llm, sfx, beats, voice, asr, translate, scenes, preflight. */
export const cachePath = (baseDir, ...parts) => path.join(baseDir, ".dvk-cache", ...parts);

/** The first mp4 among a report's output files. */
export const firstMp4 = (files) => Object.values(files || {}).find((f) => String(f).endsWith(".mp4"));

/** Round to milliseconds (three decimals): every time on a timeline goes through this. */
export const round3 = (x) => Math.round(x * 1000) / 1000;

// ffmpeg >= 7 reads option values from files with "-/opt"; older builds use -filter_complex_script.
let ffMajor;
export function filterScriptArgs(file) {
  if (ffMajor === undefined) {
    try { ffMajor = parseInt(/version n?(\d+)/.exec(sh("ffmpeg", ["-version"]))?.[1] || "0", 10); } catch { ffMajor = 0; }
  }
  return ffMajor >= 7 ? ["-/filter_complex", file] : ["-filter_complex_script", file];
}
