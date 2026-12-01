// Small process/file helpers shared by the pipeline.
import { spawn, spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export function sh(cmd, args, opts = {}) {
  const r = spawnSync(cmd, args, { encoding: "utf8", maxBuffer: 64 << 20, ...opts });
  if (r.error) throw new Error(`${cmd}: ${r.error.message}`);
  if (r.status !== 0) throw new Error(`${cmd} ${args.join(" ").slice(0, 400)}\n${(r.stderr || "").slice(-2000)}`);
  return r.stdout;
}

// async variant for long ffmpeg runs (keeps the event loop free)
export function run(cmd, args, opts = {}) {
  return new Promise((resolve, reject) => {
    const p = spawn(cmd, args, { stdio: ["ignore", "pipe", "pipe"], ...opts });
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
