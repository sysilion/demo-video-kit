// Pure timing math: narration cues, scene lengths, transition-aware timeline, chapters.
// Everything is in seconds. No I/O here so it is unit-testable.
import { round3 } from "./util.mjs";

export const DEFAULTS = { lead: 0.4, gap: 0.35, hold: 0.6, minScene: 2.0 };

// Split a paragraph into caption-sized sentences. Keeps the terminal punctuation.
// Handles English (". ! ?"), Korean/Japanese/Chinese full stops, and ellipses,
// but does not split decimals ("3.5"), versions ("v1.2") or domains ("fly.io").
export function splitSentences(text) {
  const s = String(text ?? "").replace(/\s+/g, " ").trim();
  if (!s) return [];
  const out = [];
  let cur = "";
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    cur += ch;
    const next = s[i + 1];
    if ("。！？".includes(ch)) { out.push(cur.trim()); cur = ""; continue; }
    if (".!?…".includes(ch) && (next === undefined || next === " ")) {
      // swallow closing quotes/brackets
      out.push(cur.trim());
      cur = "";
    }
  }
  if (cur.trim()) out.push(cur.trim());
  return out.filter(Boolean);
}

// lineDurations: seconds of each synthesized line.
// Returns cue windows relative to scene start and the narration length (incl. lead-in and trailing gap).
export function buildCues(lineDurations, { lead = DEFAULTS.lead, gap = DEFAULTS.gap } = {}) {
  const cues = [];
  let t = lead;
  lineDurations.forEach((d, i) => {
    cues.push({ index: i, start: round(t), end: round(t + d) });
    t += d + (i < lineDurations.length - 1 ? gap : 0);
  });
  return { cues, audio: round(lineDurations.length ? t : 0) };
}

// The scene lasts until both narration and on-screen actions are done, plus a hold.
export function sceneDuration({ audio = 0, actions = 0, hold = DEFAULTS.hold, min = DEFAULTS.minScene, fixed } = {}) {
  if (fixed != null) return round(Math.max(fixed, audio));
  return round(Math.max(audio + hold, actions + Math.min(hold, 0.3), min));
}

// A transition between scene i and i+1 overlaps both; it can't eat more than
// 40% of either neighbour (otherwise narration would overlap).
export function clampTransition(x, a, b) {
  if (!x || x <= 0) return 0;
  return round(Math.min(x, 0.4 * a, 0.4 * b));
}

// durations: [d0, d1, ...]; transitions: [x0 (between 0 and 1), x1, ...] (length n-1).
// Returns per-scene start offsets in the final video and the total length.
export function timeline(durations, transitions = []) {
  const starts = [];
  const xs = [];
  let t = 0;
  durations.forEach((d, i) => {
    starts.push(round(t));
    if (i < durations.length - 1) {
      const x = clampTransition(transitions[i] ?? 0, d, durations[i + 1]);
      xs.push(x);
      t += d - x;
    } else t += d;
  });
  return { starts, transitions: xs, total: round(t) };
}

// Captions shift with their scene's start offset.
export function placeCues(sceneCues, starts) {
  const out = [];
  sceneCues.forEach((cues, i) => {
    for (const c of cues) out.push({ ...c, scene: i, start: round(c.start + starts[i]), end: round(c.end + starts[i]) });
  });
  return out;
}

// Chapters: one per scene that declares a chapter (or every scene when all=true).
// YouTube requires the first chapter at 0:00 and each at least 10s long, so short
// neighbours are merged into the previous chapter.
export function chapters(scenes, starts, total, { minLength = 10 } = {}) {
  const raw = [];
  scenes.forEach((s, i) => {
    if (s.chapter === false) return;
    const title = s.chapter || null;
    if (!title) return;
    raw.push({ title, start: starts[i] });
  });
  if (!raw.length) return [];
  raw[0].start = 0;
  const merged = [];
  for (const c of raw) {
    const prev = merged[merged.length - 1];
    if (prev && c.start - prev.start < minLength) continue;
    merged.push({ ...c });
  }
  // the last chapter must also be long enough
  while (merged.length > 1 && total - merged[merged.length - 1].start < minLength) merged.pop();
  merged.forEach((c, i) => (c.end = round(i < merged.length - 1 ? merged[i + 1].start : total)));
  return merged;
}

export const round = round3;
