// Style presets: one name bundles theme, card layout, transitions, captions, cursor/zoom
// intensity, music ducking, pacing and voice defaults. Precedence (low → high):
//   built-in preset < custom preset file < storyboard top-level fields < scene `style:` overrides.
import fs from "node:fs";
import path from "node:path";
import YAML from "yaml";

export const PRESETS = {
  clean: {
    description: "Minimal SaaS: light, centered, calm fades",
    theme: { preset: "light", accent: "#4f46e5", accent2: "#0ea5e9" },
    card: { align: "center", titleScale: 1, kinetic: false },
    transition: { type: "fade", duration: 0.55 },
    captions: { style: { scale: 1, background: "rgba(20,20,28,.72)" } },
    cursor: { speed: 1, size: 1 },
    zoom: { scale: 1.6, ms: 950 },
    music: { volume: 0.14, ratio: 10 },
    voice: { rate: 1.0, edge: { en: "en-US-AriaNeural", ko: "ko-KR-SunHiNeural" } },
    motion: { ease: "expo", stagger: 4, background: { drift: 0.8, grade: 0.1, grain: 0.035, vignette: 0.2 }, stillZoom: 1.03 },
    timing: { lead: 0.4, gap: 0.35, hold: 0.7 },
  },
  dev: {
    description: "Dark, terminal-heavy, monospace headings",
    theme: { preset: "midnight", accent: "#34d399", accent2: "#60a5fa",
      font: '"JetBrains Mono","SF Mono",ui-monospace,Menlo,"D2Coding","Apple SD Gothic Neo",monospace' },
    card: { align: "left", titleScale: 0.9, kinetic: false },
    transition: { type: "fadeblack", duration: 0.35 },
    captions: { style: { scale: 0.95, background: "rgba(0,0,0,.82)", font: '"JetBrains Mono","SF Mono",ui-monospace,Menlo,"Apple SD Gothic Neo",monospace', weight: 600 } },
    cursor: { speed: 1.25, size: 0.9 },
    zoom: { scale: 1.9, ms: 700 },
    music: { volume: 0.1, ratio: 14 },
    voice: { rate: 1.05, edge: { en: "en-US-BrianNeural", ko: "ko-KR-InJoonNeural" } },
    motion: { ease: "quint", stagger: 3, background: { drift: 0.6, grade: 0.14, grain: 0.06, vignette: 0.4 }, stillZoom: 1.03 },
    timing: { lead: 0.3, gap: 0.3, hold: 0.5 },
  },
  promo: {
    description: "Bold, fast cuts, big kinetic text",
    theme: { preset: "sunset", accent: "#fb923c", accent2: "#facc15" },
    card: { align: "center", titleScale: 1.3, kinetic: true },
    transition: { type: "slideleft", duration: 0.28 },
    captions: { style: { scale: 1.15, background: "rgba(0,0,0,.6)", weight: 800 } },
    cursor: { speed: 1.5, size: 1.1 },
    zoom: { scale: 2.1, ms: 600 },
    music: { volume: 0.26, ratio: 6 },
    voice: { rate: 1.1, edge: { en: "en-US-AndrewNeural", ko: "ko-KR-InJoonNeural" } },
    motion: { ease: "spring", stagger: 5, enter: { rise: 40, scale: 0.92, duration: 0.75 }, background: { drift: 1.6, grade: 0.22, grain: 0.08, vignette: 0.45 }, stillZoom: 1.07 },
    timing: { lead: 0.2, gap: 0.2, hold: 0.3 },
  },
  tutorial: {
    description: "Slower, numbered steps, persistent captions",
    theme: { preset: "light", accent: "#0f766e", accent2: "#2563eb" },
    card: { align: "left", titleScale: 0.95, kinetic: false, stepNumbers: true },
    transition: { type: "fade", duration: 0.6 },
    captions: { persistent: true, style: { scale: 1.05, background: "rgba(10,30,30,.8)" } },
    cursor: { speed: 0.75, size: 1.15 },
    zoom: { scale: 1.6, ms: 1100 },
    music: { volume: 0.08, ratio: 16 },
    voice: { rate: 0.94, edge: { en: "en-US-JennyNeural", ko: "ko-KR-SunHiNeural" } },
    motion: { ease: "expo", stagger: 6, enter: { rise: 20, scale: 0.98, duration: 1.0 }, background: { drift: 0.5, grade: 0.06, grain: 0.02, vignette: 0.15 }, stillZoom: 1.02 },
    timing: { lead: 0.5, gap: 0.55, hold: 1.1 },
  },
  shorts: {
    description: "Vertical-first 9:16, large captions, quick pacing",
    video: { width: 1080, height: 1920 },
    outputs: { formats: ["9x16"] },
    theme: { preset: "dark", accent: "#f472b6", accent2: "#38bdf8" },
    card: { align: "center", titleScale: 1.35, kinetic: true },
    transition: { type: "slideup", duration: 0.25 },
    captions: { maxChars: 30, style: { scale: 1.4, background: "rgba(0,0,0,.7)", weight: 800 } },
    cursor: { speed: 1.4, size: 1.3 },
    zoom: { scale: 1.7, ms: 600 },
    music: { volume: 0.22, ratio: 8 },
    voice: { rate: 1.12, edge: { en: "en-US-EmmaNeural", ko: "ko-KR-SunHiNeural" } },
    motion: { ease: "spring", stagger: 3, enter: { rise: 36, scale: 0.94, duration: 0.7 }, background: { drift: 1.4, grade: 0.18, grain: 0.06, vignette: 0.35 }, stillZoom: 1.06 },
    timing: { lead: 0.15, gap: 0.15, hold: 0.25 },
  },
};

export const isObj = (v) => v && typeof v === "object" && !Array.isArray(v);
export function deepMerge(a, b) {
  if (!isObj(a) || !isObj(b)) return b === undefined ? a : b;
  const out = { ...a };
  for (const [k, v] of Object.entries(b)) out[k] = isObj(v) && isObj(a[k]) ? deepMerge(a[k], v) : v === undefined ? a[k] : v;
  return out;
}

export function loadCustomStyles(file, baseDir) {
  if (!file) return {};
  const abs = path.resolve(baseDir, file);
  const text = fs.readFileSync(abs, "utf8");
  return abs.endsWith(".json") ? JSON.parse(text) : YAML.parse(text) || {};
}

// name | {extends, ...fields} → fully merged preset
export function resolveStyle(spec, custom = {}, seen = []) {
  if (!spec) return {};
  if (typeof spec === "string") {
    if (seen.includes(spec)) throw new Error(`style "${spec}" extends itself`);
    const def = custom[spec] ?? PRESETS[spec];
    if (!def) throw new Error(`unknown style "${spec}" (built-in: ${Object.keys(PRESETS).join(", ")}${Object.keys(custom).length ? `; custom: ${Object.keys(custom).join(", ")}` : ""})`);
    // a custom preset may extend another one; reusing a built-in name extends that built-in
    let base = {};
    if (def.extends) base = resolveStyle(def.extends, custom, [...seen, spec]);
    else if (custom[spec] && PRESETS[spec]) base = PRESETS[spec];
    const { extends: _e, ...rest } = def;
    return deepMerge(base, rest);
  }
  if (isObj(spec)) {
    const { extends: ext, ...rest } = spec;
    return deepMerge(ext ? resolveStyle(ext, custom, seen) : {}, rest);
  }
  throw new Error(`bad style: ${JSON.stringify(spec)}`);
}

// Turn a preset into storyboard defaults (top-level fields the storyboard can override).
export function styleDefaults(st) {
  const out = {};
  for (const k of ["theme", "transition", "captions", "timing", "video", "outputs", "card", "cursor", "zoom", "motion"]) if (st[k]) out[k] = st[k];
  if (st.voice) out.voice = st.voice;
  if (st.music) out.musicStyle = st.music;
  return out;
}
