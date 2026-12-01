// Automatic quality report for a finished build: loudness (EBU R128), caption reading speed,
// caption/text contrast (WCAG), black and frozen frames, silence gaps and audio dropouts, and
// audio/video length mismatch. Every issue carries a timestamp and the scene it falls in.
// The parsers and scoring are pure (unit-tested); the measurements run ffmpeg once over the file.
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fmtClock, sh } from "./util.mjs";

export const QA_DEFAULTS = {
  loudness: { target: -14, truePeak: -1, tolerance: 1.5 },
  // characters per second: warn above `warn`, error above `max`. CJK scripts carry more per character.
  // Narration-paced captions sit a little above subtitle guidelines (17-20 for Latin scripts), hence the margins.
  cps: { default: { warn: 20, max: 25 }, ko: { warn: 12, max: 16 }, ja: { warn: 10, max: 13 }, zh: { warn: 9, max: 12 } },
  contrast: { min: 4.5, fail: 3, samples: 8 },
  black: { min: 0.4 },
  freeze: { max: 5, static: 12, noise: -50 },
  silence: { gap: 5, dropout: 1.5, noise: -50 },
  av: { warn: 0.1, max: 0.5 },
  minScore: 0,
};
const STATIC_TYPES = new Set(["card", "image", "code", "punchline", "diagram"]);
const PENALTY = { error: 15, warn: 5, info: 0 };

const num = (re, s) => { const m = re.exec(s); return m ? parseFloat(m[1]) : null; };
const r2 = (x) => (x == null || !Number.isFinite(x) ? null : Math.round(x * 100) / 100);

// --- parsers for ffmpeg's stderr -----------------------------------------------------------
// ebur128 prints a "Summary:" block at the end; -70 LUFS / -inf mean digital silence.
export function parseEbur128(stderr) {
  const s = String(stderr);
  const sum = s.slice(s.lastIndexOf("Summary:"));
  if (!sum.startsWith("Summary:")) return null;
  const peak = /Peak:\s+(-?inf|-?[\d.]+)\s+dBFS/i.exec(sum);
  return {
    integrated: num(/I:\s+(-?[\d.]+)\s+LUFS/, sum),
    lra: num(/LRA:\s+(-?[\d.]+)\s+LU/, sum),
    truePeak: peak ? (/inf/i.test(peak[1]) ? -Infinity : parseFloat(peak[1])) : null,
  };
}

export function parseBlack(stderr) {
  return [...String(stderr).matchAll(/black_start:([\d.]+)\s+black_end:([\d.]+)/g)].map((m) => ({ start: +m[1], end: +m[2] }));
}

// freezedetect reports start, then duration + end (the end is missing when the file ends frozen).
export function parseFreeze(stderr, total = null) {
  const out = [];
  let cur = null;
  for (const m of String(stderr).matchAll(/freezedetect\.freeze_(start|end|duration):\s*([\d.]+)/g)) {
    if (m[1] === "start") { if (cur) out.push(cur); cur = { start: +m[2], end: null }; }
    else if (m[1] === "end" && cur) { cur.end = +m[2]; out.push(cur); cur = null; }
  }
  if (cur) out.push(cur);
  return out.map((f) => ({ start: f.start, end: f.end ?? total ?? f.start })).filter((f) => f.end > f.start);
}

export function parseSilence(stderr, total = null) {
  const out = [];
  let start = null;
  for (const m of String(stderr).matchAll(/silence_(start|end):\s*(-?[\d.]+)/g)) {
    if (m[1] === "start") start = Math.max(0, +m[2]);
    else if (start != null) { out.push({ start, end: +m[2] }); start = null; }
  }
  if (start != null && total != null && total > start) out.push({ start, end: total });
  return out;
}

// --- reading speed --------------------------------------------------------------------------
const CJK = /^(ko|ja|zh)/;
export function cpsLimits(lang = "en", cfg = QA_DEFAULTS.cps) {
  const all = { ...QA_DEFAULTS.cps, ...(cfg || {}) };
  return all[lang] || all[String(lang).slice(0, 2)] || all.default;
}
// Latin scripts count spaces (they take reading time); CJK counts written characters only.
export const captionChars = (text, lang = "en") => {
  const t = String(text ?? "").replace(/\s+/g, " ").trim();
  return [...(CJK.test(lang) ? t.replace(/\s/g, "") : t)].length;
};
export function readingSpeed(cues, lang = "en", cfg) {
  const lim = cpsLimits(lang, cfg);
  const issues = [];
  let worst = 0, sum = 0, n = 0;
  for (const c of cues || []) {
    const d = c.end - c.start, chars = captionChars(c.text ?? (c.lines || []).join(" "), lang);
    if (!chars || d <= 0) continue;
    const cps = chars / d;
    worst = Math.max(worst, cps); sum += cps; n++;
    if (cps > lim.warn) issues.push({ kind: "reading-speed", severity: cps > lim.max ? "error" : "warn", t: c.start, end: c.end, value: r2(cps),
      message: `caption reads at ${cps.toFixed(1)} characters/s (limit ${cps > lim.max ? lim.max : lim.warn} for ${lang}): "${String(c.text ?? c.lines?.join(" ")).slice(0, 48)}"` });
  }
  return { issues, metrics: { lang, limit: lim, max: r2(worst), mean: n ? r2(sum / n) : null, cues: n } };
}

// --- contrast (WCAG 2.x) --------------------------------------------------------------------
const lin = (v) => { const c = v / 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
export const relLuminance = ([r, g, b]) => 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
export const contrastRatio = (a, b) => { const [hi, lo] = a > b ? [a, b] : [b, a]; return (hi + 0.05) / (lo + 0.05); };

// Text vs. background inside a box of raw RGB pixels: split the pixels in two with Otsu's threshold
// and compare the median colour of each side. Returns null when the box is flat (no text found).
export function boxContrast(rgb) {
  const n = Math.floor(rgb.length / 3);
  if (n < 16) return null;
  const hist = new Array(256).fill(0), luma = new Uint8Array(n);
  for (let i = 0; i < n; i++) { const y = Math.round(0.299 * rgb[i * 3] + 0.587 * rgb[i * 3 + 1] + 0.114 * rgb[i * 3 + 2]); luma[i] = y; hist[y]++; }
  let sum = 0;
  for (let i = 0; i < 256; i++) sum += i * hist[i];
  let wB = 0, sumB = 0, best = -1, thr = 127;
  for (let t = 0; t < 256; t++) {
    wB += hist[t]; if (!wB) continue;
    const wF = n - wB; if (!wF) break;
    sumB += t * hist[t];
    const mB = sumB / wB, mF = (sum - sumB) / wF, v = wB * wF * (mB - mF) ** 2;
    if (v > best) { best = v; thr = t; }
  }
  const side = [[], []];
  for (let i = 0; i < n; i++) side[luma[i] > thr ? 1 : 0].push(i);
  if (Math.min(side[0].length, side[1].length) < n * 0.015) return null;
  const median = (idx) => [0, 1, 2].map((ch) => { const v = idx.map((i) => rgb[i * 3 + ch]).sort((a, b) => a - b); return v[v.length >> 1]; });
  const dark = median(side[0]), light = median(side[1]);
  // the smaller side is the text
  const textIsLight = side[1].length < side[0].length;
  return { ratio: r2(contrastRatio(relLuminance(dark), relLuminance(light))), text: textIsLight ? light : dark, background: textIsLight ? dark : light };
}

function cropPixels(video, t, box, size) {
  // even numbers only: the crop works on 4:2:0 video and would round odd sizes by itself
  const ev = (v) => Math.floor(v / 2) * 2;
  const x = ev(Math.max(0, box.x)), y = ev(Math.max(0, box.y));
  const w = ev(Math.max(2, Math.min(size.w - x, box.w))), h = ev(Math.max(2, Math.min(size.h - y, box.h)));
  if (w < 4 || h < 4) return null;
  const r = spawnSync("ffmpeg", ["-v", "error", "-ss", Math.max(0, t).toFixed(3), "-i", video, "-frames:v", "1",
    "-vf", `crop=${w}:${h}:${x}:${y}`, "-f", "rawvideo", "-pix_fmt", "rgb24", "-"], { maxBuffer: 64 << 20 });
  return r.status === 0 && r.stdout.length >= w * h * 3 ? r.stdout.subarray(0, w * h * 3) : null;
}

const pickEvenly = (arr, n) => (arr.length <= n ? arr : Array.from({ length: n }, (_, i) => arr[Math.round(i * (arr.length - 1) / (n - 1))]));

// --- helpers --------------------------------------------------------------------------------
export function sceneAt(scenes, t) {
  let hit = null;
  for (const s of scenes || []) if (t >= s.start - 1e-6) hit = s;
  return hit;
}
const overlap = (a, b) => Math.max(0, Math.min(a.end, b.end) - Math.max(a.start, b.start));

// Frozen picture: expected on cards and stills, suspicious on live recordings (a stuck loading screen).
// A scene's planned tail pad (frozen hold to land on a target length) does not count.
export function freezeIssues(freezes, scenes, cfg = QA_DEFAULTS.freeze) {
  const out = [];
  for (const f of freezes) {
    for (const s of scenes) {
      const sEnd = s.start + s.duration;
      const span = { start: Math.max(f.start, s.start), end: Math.min(f.end, sEnd - (s.pad || 0)) };
      const d = span.end - span.start;
      const live = !STATIC_TYPES.has(s.type);
      if (d >= (live ? cfg.max : cfg.static)) out.push({ kind: "frozen", severity: live ? "warn" : "info", t: r2(span.start), end: r2(span.end), scene: s.id, value: r2(d),
        message: live ? `picture frozen for ${d.toFixed(1)}s in a ${s.type} recording (stuck loading screen?)` : `static picture for ${d.toFixed(1)}s` });
    }
  }
  return out;
}

// Silence: a gap is a long silent stretch anywhere; a dropout is silence where narration should be playing.
export function silenceIssues(silences, { narration = [], total = 0, cfg = QA_DEFAULTS.silence, hasVoice = true } = {}) {
  const out = [];
  if (!hasVoice) return out;
  const silent = silences.reduce((n, s) => n + (s.end - s.start), 0);
  if (total > 0 && silent >= total * 0.98) return [{ kind: "silent", severity: "warn", t: 0, end: total, message: "the audio track is silent (placeholder narration, or the voice failed)" }];
  for (const s of silences) {
    const cover = narration.reduce((n, c) => Math.max(n, overlap(s, { start: c.start + 0.1, end: c.end - 0.1 })), 0);
    if (cover >= cfg.dropout) out.push({ kind: "dropout", severity: "error", t: r2(s.start), end: r2(s.end), value: r2(cover), message: `audio dropout: ${cover.toFixed(1)}s of silence where narration is expected` });
    else if (s.end - s.start >= cfg.gap) out.push({ kind: "silence", severity: "warn", t: r2(s.start), end: r2(s.end), value: r2(s.end - s.start), message: `${(s.end - s.start).toFixed(1)}s of silence` });
  }
  return out;
}

export function loudnessIssues(m, cfg = QA_DEFAULTS.loudness) {
  if (!m || m.integrated == null || m.integrated <= -69) return [];
  const out = [];
  const off = m.integrated - cfg.target;
  if (Math.abs(off) > cfg.tolerance) out.push({ kind: "loudness", severity: Math.abs(off) > cfg.tolerance * 2 ? "error" : "warn", t: 0, value: m.integrated,
    message: `integrated loudness ${m.integrated.toFixed(1)} LUFS is ${Math.abs(off).toFixed(1)} LU ${off > 0 ? "above" : "below"} the ${cfg.target} LUFS target` });
  if (m.truePeak != null && m.truePeak > cfg.truePeak + 0.05) out.push({ kind: "true-peak", severity: m.truePeak > 0 ? "error" : "warn", t: 0, value: m.truePeak,
    message: `true peak ${m.truePeak.toFixed(1)} dBTP exceeds ${cfg.truePeak} dBTP` });
  return out;
}

export function avIssues(v, a, cfg = QA_DEFAULTS.av) {
  if (v == null || a == null) return a == null && v != null ? [{ kind: "av-mismatch", severity: "error", t: 0, message: "the file has no audio stream" }] : [];
  const d = Math.abs(v - a);
  return d > cfg.warn ? [{ kind: "av-mismatch", severity: d > cfg.max ? "error" : "warn", t: r2(Math.min(v, a)), value: r2(d),
    message: `audio (${a.toFixed(2)}s) and video (${v.toFixed(2)}s) lengths differ by ${d.toFixed(2)}s` }] : [];
}

export function score(issues) {
  return Math.max(0, 100 - issues.reduce((n, i) => n + (PENALTY[i.severity] ?? 0), 0));
}

export function toMarkdown(r) {
  const m = r.metrics;
  const fmt = (v, unit) => (v == null ? "n/a" : v === -Infinity ? `-inf ${unit}` : `${v} ${unit}`);
  const lines = [`# QA report: ${r.title || path.basename(r.video)}`, "",
    `**Score ${r.score}/100** · ${r.counts.error} error(s), ${r.counts.warn} warning(s), ${r.counts.info} note(s) · ${path.basename(r.video)} (${fmtClock(r.duration)})`, "",
    "| measure | value | target |", "|---|---|---|",
    `| integrated loudness | ${fmt(m.loudness?.integrated, "LUFS")} | ${r.config.loudness.target} LUFS ±${r.config.loudness.tolerance} |`,
    `| true peak | ${fmt(m.loudness?.truePeak, "dBTP")} | ≤ ${r.config.loudness.truePeak} dBTP |`,
    `| loudness range | ${fmt(m.loudness?.lra, "LU")} | |`,
    `| caption reading speed | ${m.reading.max == null ? "n/a" : `max ${m.reading.max}, mean ${m.reading.mean} cps`} | ≤ ${m.reading.limit.warn} cps (${m.reading.lang}) |`,
    `| caption contrast | ${m.contrast.captions.min == null ? "n/a" : `min ${m.contrast.captions.min}:1 over ${m.contrast.captions.samples} sample(s)`} | ≥ ${r.config.contrast.min}:1 |`,
    `| on-screen text contrast | ${m.contrast.text.min == null ? "n/a" : `min ${m.contrast.text.min}:1 over ${m.contrast.text.samples} sample(s)`} | ≥ ${r.config.contrast.fail}:1 |`,
    `| black frames | ${m.black.count} span(s), ${m.black.seconds}s | none |`,
    `| frozen picture | ${m.freeze.count} span(s), longest ${m.freeze.longest}s | < ${r.config.freeze.max}s in recordings |`,
    `| silence | ${m.silence.count} span(s), ${m.silence.seconds}s | gaps < ${r.config.silence.gap}s |`,
    `| audio / video length | ${m.av.audio ?? "n/a"}s / ${m.av.video ?? "n/a"}s | within ${r.config.av.warn}s |`, ""];
  if (!r.issues.length) lines.push("No issues found.");
  else {
    lines.push("| time | scene | severity | issue |", "|---|---|---|---|");
    for (const i of r.issues) lines.push(`| ${fmtClock(i.t ?? 0)}${i.end != null && i.end - (i.t ?? 0) >= 1 ? `–${fmtClock(i.end)}` : ""} | ${i.scene || ""} | ${i.severity} | ${String(i.message).replace(/\|/g, "\\|")} |`);
  }
  return lines.join("\n") + "\n";
}

function mergeCfg(over) {
  const out = {};
  for (const [k, v] of Object.entries(QA_DEFAULTS)) out[k] = v && typeof v === "object" ? { ...v, ...(over?.[k] && typeof over[k] === "object" ? over[k] : {}) } : over?.[k] ?? v;
  return out;
}

function streamDurations(file) {
  const j = JSON.parse(sh("ffprobe", ["-v", "error", "-show_entries", "stream=codec_type,duration:format=duration", "-of", "json", file]));
  const d = (t) => { const s = (j.streams || []).find((x) => x.codec_type === t); return s ? parseFloat(s.duration ?? j.format?.duration) : null; };
  return { video: d("video"), audio: d("audio"), format: parseFloat(j.format?.duration) };
}

// One pass over the file: black + frozen frames on the picture, loudness + silence on the sound.
export function analyze(video, cfg, { hasAudio = true } = {}) {
  const vf = `blackdetect=d=${cfg.black.min}:pic_th=0.995:pix_th=0.08,freezedetect=n=${cfg.freeze.noise}dB:d=2`;
  const af = `ebur128=peak=true:framelog=verbose,silencedetect=n=${cfg.silence.noise}dB:d=${Math.min(cfg.silence.dropout, cfg.silence.gap, 0.5)}`;
  const args = ["-hide_banner", "-nostats", "-i", video, "-filter_complex", hasAudio ? `[0:v]${vf}[v];[0:a]${af}[a]` : `[0:v]${vf}[v]`,
    "-map", "[v]", ...(hasAudio ? ["-map", "[a]"] : []), "-f", "null", "-"];
  const r = spawnSync("ffmpeg", args, { encoding: "utf8", maxBuffer: 256 << 20 });
  if (r.status !== 0) throw new Error(`qa: ffmpeg analysis failed\n${String(r.stderr).slice(-1500)}`);
  return r.stderr;
}

// Runs against a build directory (report.json + work/qa-inputs.json + the master mp4), or any video file.
export async function runQa({ dir, video, lang = "en", config, log = console.log, strict = false, write = true } = {}) {
  const cfg = mergeCfg(config);
  let report = null, inputs = {};
  if (dir) {
    try { report = JSON.parse(fs.readFileSync(path.join(dir, "report.json"), "utf8")); } catch { throw new Error(`no build found in ${dir}; run dvk build first`); }
    try { inputs = JSON.parse(fs.readFileSync(path.join(dir, "work", "qa-inputs.json"), "utf8")); } catch {}
    video ||= inputs.video || Object.values(report.files || {}).find((f) => String(f).endsWith(".mp4"));
    lang = report.lang || lang;
  }
  if (!video || !fs.existsSync(video)) throw new Error(`qa: video not found${video ? `: ${video}` : ""}`);
  const scenes = report?.scenes || [];
  const dur = streamDurations(video);
  const total = dur.format || dur.video || 0;
  const stderr = analyze(video, cfg, { hasAudio: dur.audio != null });
  const loud = dur.audio != null ? parseEbur128(stderr) : null;
  const blacks = parseBlack(stderr), freezes = parseFreeze(stderr, total), silences = dur.audio != null ? parseSilence(stderr, total) : [];

  const issues = [];
  issues.push(...loudnessIssues(loud, cfg.loudness));
  const reading = readingSpeed(inputs.captions || [], lang, config?.cps);
  issues.push(...reading.issues);
  for (const b of blacks) issues.push({ kind: "black", severity: b.end - b.start >= 1.5 ? "error" : "warn", t: r2(b.start), end: r2(b.end), value: r2(b.end - b.start), message: `black frames for ${(b.end - b.start).toFixed(1)}s` });
  issues.push(...freezeIssues(freezes, scenes.length ? scenes : [{ id: null, type: "video", start: 0, duration: total }], cfg.freeze));
  issues.push(...silenceIssues(silences, { narration: inputs.narration || [], total, cfg: cfg.silence, hasVoice: dur.audio != null && (!dir || (inputs.narration || []).length > 0) }));
  issues.push(...avIssues(dur.video, dur.audio, cfg.av));

  // contrast under caption boxes and on-screen text, sampled from the rendered frames
  const size = inputs.size;
  const contrast = { captions: { min: null, samples: 0 }, text: { min: null, samples: 0 } };
  if (size) {
    const sample = (list, key, minRatio, sev, what) => {
      for (const b of pickEvenly(list, cfg.contrast.samples)) {
        const px = cropPixels(video, b.t, b, size);
        const c = px && boxContrast(px);
        if (!c) continue;
        contrast[key].samples++;
        contrast[key].min = contrast[key].min == null ? c.ratio : Math.min(contrast[key].min, c.ratio);
        if (c.ratio < minRatio) issues.push({ kind: "contrast", severity: sev(c.ratio), t: r2(b.t), value: c.ratio, message: `${what} contrast ${c.ratio}:1 is below ${minRatio}:1: "${String(b.text || "").slice(0, 40)}"` });
      }
    };
    sample((inputs.captionBoxes || []).map((c) => ({ ...c, t: (c.start + c.end) / 2 })), "captions", cfg.contrast.min, (r) => (r < cfg.contrast.fail ? "error" : "warn"), "caption");
    sample((inputs.textBoxes || []).filter((b) => b.w >= 24 && b.h >= 12), "text", cfg.contrast.fail, () => "info", "on-screen text");   // a note: stage text animates in and sits on gradients, the sample can catch it mid-fade
  }

  for (const i of issues) if (i.scene === undefined) { const s = sceneAt(scenes, i.t ?? 0); if (s?.id) i.scene = s.id; }
  issues.sort((a, b) => (a.t ?? 0) - (b.t ?? 0) || (PENALTY[b.severity] ?? 0) - (PENALTY[a.severity] ?? 0));
  const counts = { error: 0, warn: 0, info: 0 };
  for (const i of issues) counts[i.severity]++;
  const sumLen = (xs) => r2(xs.reduce((n, x) => n + (x.end - x.start), 0));
  const result = {
    title: report?.title, video, lang, duration: r2(total), score: score(issues), counts, strict: !!strict,
    ok: !(strict && (counts.error + counts.warn > 0)) && score(issues) >= cfg.minScore,
    metrics: {
      loudness: loud && { integrated: loud.integrated, truePeak: loud.truePeak, lra: loud.lra },
      reading: reading.metrics, contrast,
      black: { count: blacks.length, seconds: sumLen(blacks) },
      freeze: { count: freezes.length, longest: r2(freezes.reduce((n, f) => Math.max(n, f.end - f.start), 0)) },
      silence: { count: silences.length, seconds: sumLen(silences) },
      av: { video: r2(dur.video), audio: r2(dur.audio) },
    },
    issues, config: cfg, checked: new Date().toISOString(),
  };
  if (write && dir) {
    result.files = { json: path.join(dir, "qa.json"), markdown: path.join(dir, "qa.md") };
    fs.writeFileSync(result.files.json, JSON.stringify(result, (k, v) => (v === -Infinity ? null : v), 2));
    fs.writeFileSync(result.files.markdown, toMarkdown(result));
  }
  log(`qa: score ${result.score}/100 (${counts.error} error, ${counts.warn} warning, ${counts.info} note)` +
    (loud?.integrated != null && loud.integrated > -69 ? `  loudness ${loud.integrated.toFixed(1)} LUFS, peak ${Number.isFinite(loud.truePeak) ? loud.truePeak.toFixed(1) : "-inf"} dBTP` : ""));
  for (const i of issues.filter((i) => i.severity !== "info")) log(`  ${i.severity === "error" ? "✗" : "!"} ${fmtClock(i.t ?? 0)} ${i.scene ? `[${i.scene}] ` : ""}${i.message}`);
  if (result.files) log(`  report: ${result.files.markdown}`);
  return result;
}
