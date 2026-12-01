// Idle and loading compression for recorded scenes.
// A browser recording is a list of change-only frames, so "nothing moved" is simply a long gap
// between two frames; the recorder also logs the spans it spent waiting for a page load, a
// selector or the network (a spinner keeps the pixels moving, the log still knows it is a wait).
// Those stretches are played fast (with an optional ⏩ badge) or cut, and the scene's clock is
// re-mapped so narration cues, captions and the timeline stay in sync. Anything narration covers,
// deliberate pauses and the closing hold are kept at real time.
// Desktop recordings are a video file: there the low-motion spans come from ffmpeg's freezedetect.
import fs from "node:fs";
import { spawn } from "node:child_process";
import { round3, run } from "./util.mjs";

export const IDLE_DEFAULTS = { mode: "speed", speed: 6, min: 1.2, edge: 0.2, badge: true };

// idle: true | "speed" | "cut" | "off" | {mode, speed, min, badge}  →  config or null (off)
export function normalizeIdle(v) {
  if (v == null || v === false || v === "off" || v === "none") return null;
  const o = v === true ? {} : typeof v === "string" ? { mode: v } : typeof v === "number" ? { speed: v } : { ...v };
  if (o.mode === "off" || o.mode === false) return null;
  const cfg = { ...IDLE_DEFAULTS, ...o };
  if (!["speed", "cut"].includes(cfg.mode)) throw new Error(`idle.mode must be speed, cut or off (got "${cfg.mode}")`);
  cfg.speed = Math.min(16, Math.max(1.5, Number(cfg.speed) || IDLE_DEFAULTS.speed));
  cfg.min = Math.max(0.3, Number(cfg.min) || IDLE_DEFAULTS.min);
  return cfg;
}

// [{start, end}] → sorted, merged
export function union(spans) {
  const out = [];
  for (const s of [...spans].filter((s) => s.end > s.start).sort((a, b) => a.start - b.start)) {
    const last = out[out.length - 1];
    if (last && s.start <= last.end + 1e-6) last.end = Math.max(last.end, s.end); else out.push({ start: s.start, end: s.end });
  }
  return out;
}
export function subtract(spans, holes) {
  let out = union(spans);
  for (const h of union(holes)) out = out.flatMap((s) => (h.end <= s.start || h.start >= s.end ? [s]
    : [{ start: s.start, end: h.start }, { start: h.end, end: s.end }].filter((x) => x.end - x.start > 1e-6)));
  return out;
}

// Gaps between change-only frames (times relative to the scene start).
export function frameGaps(times, duration, min) {
  const t = [...times].filter((x) => x < duration).sort((a, b) => a - b);
  const out = [];
  for (let i = 0; i < t.length; i++) {
    const a = Math.max(0, t[i]), b = i < t.length - 1 ? t[i + 1] : duration;
    if (b - a >= min) out.push({ start: a, end: b });
  }
  return out;
}

/**
 * Which spans of a scene may be compressed.
 * @param still  [{start,end}] low-motion spans (frame gaps or freezedetect)
 * @param waits  [{start,end}] spans the recorder spent waiting for a load/selector/network
 * @param protect [{start,end}] narration, deliberate pauses
 * @param tail   scene time after which the closing hold starts (kept)
 */
export function idleSpans({ still = [], waits = [], protect = [], duration, tail = duration, cfg = IDLE_DEFAULTS }) {
  const cand = union([...still, ...waits.filter((w) => w.end - w.start >= cfg.min)]).map((s) => ({ start: s.start + cfg.edge, end: s.end - cfg.edge }));
  const keep = [...protect, { start: -1, end: 0.3 }, { start: Math.min(tail, duration), end: duration + 1 }];
  return subtract(cand, keep).filter((s) => s.end - s.start >= cfg.min).map((s) => ({ start: round3(s.start), end: round3(s.end) }));
}

// Spans + mode → a piecewise-linear clock: map(t) is where scene time t lands after compression.
// `maxSaved` caps how much may be removed (a scene must keep its minimum length).
export function timeMap(spans, cfg = IDLE_DEFAULTS, { maxSaved = Infinity } = {}) {
  const len = spans.reduce((n, s) => n + (s.end - s.start), 0);
  let factor = cfg.mode === "cut" ? Infinity : cfg.speed;
  let saved = len * (1 - 1 / factor);
  if (saved > maxSaved) { factor = maxSaved <= 0 ? 1 : 1 / (1 - maxSaved / len); saved = Math.max(0, maxSaved); }
  let shift = 0;
  const out = spans.map((s) => {
    const o = { start: s.start, end: s.end, to: round3(s.start - shift), factor: Number.isFinite(factor) ? round3(factor) : null };
    shift += (s.end - s.start) * (1 - 1 / factor);
    o.toEnd = round3(s.end - shift);
    return o;
  });
  const map = (t) => {
    let d = 0;
    for (const s of out) {
      if (t <= s.start) break;
      d += (Math.min(t, s.end) - s.start) * (1 - 1 / factor);
    }
    return round3(t - d);
  };
  return { spans: factor > 1.001 ? out : [], map, saved: round3(factor > 1.001 ? saved : 0), factor };
}

// map() rebuilt from stored spans (cache hits)
export function mapFrom(spans) {
  return (t) => {
    let d = 0;
    for (const s of spans || []) {
      if (t <= s.start) break;
      const len = s.end - s.start, f = (Math.min(t, s.end) - s.start) / len;
      d += f * (len - (s.toEnd - s.to));
    }
    return round3(t - d);
  };
}

// Narration is never inside a compressed span, so a cue keeps its length and only moves.
export const remapCues = (cues, map) => cues.map((c) => { const start = map(c.start); return { ...c, start, end: round3(start + (c.end - c.start)) }; });

// ffconcat for change-only frames ([{t, f}], t relative to the scene start) through the new clock.
export function remapConcat(frames, duration, map) {
  const sorted = [...frames].sort((a, b) => a.t - b.t);
  let first = 0;
  for (let i = 0; i < sorted.length; i++) if (sorted[i].t <= 0) first = i;
  const used = sorted.slice(first).filter((f) => f.t < duration);
  if (!used.length) throw new Error("no frames captured");
  const end = map(duration);
  const lines = ["ffconcat version 1.0"];
  used.forEach((fr, i) => {
    const a = map(Math.max(fr.t, 0)), b = i < used.length - 1 ? map(Math.max(used[i + 1].t, 0)) : end;
    if (b - a <= 0 && i < used.length - 1) return;
    lines.push(`file '${fr.f}'`, `duration ${Math.max(0, b - a).toFixed(4)}`);
  });
  lines.push(`file '${used[used.length - 1].f}'`);
  return lines.join("\n") + "\n";
}

/**
 * Plan the compression of one recorded scene. Pure: returns null when nothing is worth compressing.
 * @returns {{spans, saved, duration, actionsEnd, cues, map}}
 */
export function planIdle({ still = [], waits = [], pauses = [], cues = [], audio = 0, duration, actionsEnd = 0, min = 2, hold = 0.6, cfg }) {
  if (!cfg) return null;
  const protect = [...cues.map((c) => ({ start: c.start - 0.15, end: c.end + 0.2 })), ...pauses];
  const tail = Math.max(actionsEnd, audio);
  const spans = idleSpans({ still, waits, protect, duration, tail, cfg });
  if (!spans.length) return null;
  const tm = timeMap(spans, cfg, { maxSaved: duration - Math.max(min, 0.5) });
  if (tm.saved < 0.3) return null;
  void hold;
  return { spans: tm.spans, saved: tm.saved, factor: tm.factor, map: tm.map, duration: round3(duration - tm.saved), actionsEnd: tm.map(actionsEnd),
    audio: tm.map(audio), cues: remapCues(cues, tm.map) };
}

// Low-motion spans of a video file (desktop recordings), relative to `offset` seconds into it.
export function parseFreezeSpans(stderr, total) {
  const out = [];
  let start = null;
  for (const m of String(stderr).matchAll(/freezedetect\.freeze_(start|end):\s*([\d.]+)/g)) {
    if (m[1] === "start") start = +m[2];
    else if (start != null) { out.push({ start, end: +m[2] }); start = null; }
  }
  if (start != null && total > start) out.push({ start, end: total });
  return out;
}
// Spans of a video where nothing moves, not even locally. ffmpeg's freezedetect averages over the
// whole frame, so a blinking caret or typed text counts as "frozen" there; here a frame is active as
// soon as a few pixels of a small grey thumbnail change. Times are relative to `offset` seconds in.
export function stillSpans(file, { offset = 0, min = 1.2, total, fps = 5, w = 320, h = 180, pixels = 3, delta = 14 } = {}) {
  return new Promise((resolve) => {
    const p = spawn("ffmpeg", ["-v", "error", "-i", file, "-vf", `fps=${fps},scale=${w}:${h},format=gray`, "-f", "rawvideo", "-"], { stdio: ["ignore", "pipe", "ignore"] });
    const size = w * h, spans = [];
    let prev = null, buf = Buffer.alloc(0), n = 0, start = 0;
    const frame = (cur) => {
      if (prev) {
        let cnt = 0;
        for (let i = 0; i < size && cnt < pixels; i++) if (Math.abs(cur[i] - prev[i]) > delta) cnt++;
        if (cnt >= pixels) { const t = n / fps; if (t - start >= min) spans.push({ start, end: t }); start = t; }   // movement between frame n-1 and n
      }
      prev = Buffer.from(cur); n++;
    };
    p.stdout.on("data", (d) => { buf = buf.length ? Buffer.concat([buf, d]) : d; let o = 0; for (; buf.length - o >= size; o += size) frame(buf.subarray(o, o + size)); buf = buf.subarray(o); });
    p.on("error", () => resolve([]));
    p.on("close", () => {
      const end = Math.min(total ?? n / fps, n / fps);
      if (end - start >= min) spans.push({ start, end });
      resolve(spans.map((x) => ({ start: Math.round((x.start - offset) * 1000) / 1000, end: Math.round((Math.min(x.end, total ?? x.end) - offset) * 1000) / 1000 })).filter((x) => x.end > 0 && x.end - x.start >= min));
    });
  });
}

// ffmpeg filter graph that plays `spans` of a clip fast (or drops them): trim + setpts per piece, then concat.
export function clipFilter(spans, { offset = 0, duration }) {
  const pieces = [];
  let t = 0;
  for (const s of spans) {
    if (s.start > t) pieces.push({ start: t, end: s.start, factor: 1 });
    if (s.factor) pieces.push({ start: s.start, end: s.end, factor: s.factor });   // factor null: cut
    t = s.end;
  }
  if (duration > t) pieces.push({ start: t, end: duration, factor: 1 });
  const parts = pieces.map((p, i) => `[0:v]trim=start=${(p.start + offset).toFixed(3)}:end=${(p.end + offset).toFixed(3)},setpts=(PTS-STARTPTS)/${p.factor}[p${i}]`);
  return `${parts.join(";")};${pieces.map((_, i) => `[p${i}]`).join("")}concat=n=${pieces.length}:v=1:a=0[v]`;
}
export async function compressClip(src, out, spans, { offset = 0, duration, fps = 30 }) {
  await run("ffmpeg", ["-y", "-v", "error", "-i", src, "-filter_complex", clipFilter(spans, { offset, duration }), "-map", "[v]",
    "-r", String(fps), "-c:v", "libx264", "-preset", "veryfast", "-crf", "16", "-pix_fmt", "yuv420p", "-an", out]);
  return out;
}

// The ⏩ badge: a small transparent PNG, drawn with the browser so the glyph and fonts match the rest.
export async function renderBadge(browser, file, { factor = 6, height = 1080, text } = {}) {
  const fs_ = Math.round(height * 0.026);
  const ctx = await browser.newContext({ viewport: { width: Math.round(fs_ * 12), height: Math.round(fs_ * 4) }, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  const label = text ?? `${Number.isFinite(factor) && factor ? `${Math.round(factor)}×` : ""}`;
  await page.setContent(`<html><body style="margin:0;background:transparent"><div id="b" style="display:inline-flex;align-items:center;gap:${Math.round(fs_ * 0.35)}px;
    padding:${Math.round(fs_ * 0.3)}px ${Math.round(fs_ * 0.7)}px;border-radius:${fs_}px;background:rgba(10,10,14,.72);color:#fff;
    font:650 ${fs_}px/1.2 ui-sans-serif,system-ui,-apple-system,"Noto Sans",sans-serif"><svg width="${fs_}" height="${fs_}" viewBox="0 0 24 24" fill="#fff"><path d="M3 5l8 7-8 7V5zm10 0l8 7-8 7V5z"/></svg><span></span></div></body></html>`);
  await page.evaluate((t) => { document.querySelector("#b span").textContent = t; }, label);
  await page.locator("#b").screenshot({ path: file, omitBackground: true });
  await ctx.close();
  return file;
}

export const idleSummary = (r) => `${r.spans.length} idle span(s), ${r.spans.reduce((n, s) => n + (s.end - s.start), 0).toFixed(1)}s ${r.factor && Number.isFinite(r.factor) ? `played ×${Math.round(r.factor * 10) / 10}` : "cut"}, ${r.saved.toFixed(1)}s saved`;
export const writeConcat = (file, text) => fs.writeFileSync(file, text);
