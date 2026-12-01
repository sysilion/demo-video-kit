// Style presets: one name bundles theme, card layout, transitions, captions, cursor/zoom
// intensity, music ducking, pacing and voice defaults, plus the "look" layer of the newer presets:
//   look    stage skin: flat | whiteboard | keynote | news | crt | meme (CSS in stage.html/overlay.js)
//   chrome  overlay furniture on every scene: headline bar, ticker, scanlines, tint, meme bars
//   sfx     synthesized sound effects (src/sfx.mjs) for transitions, pops and punchlines
//   frame   browser scenes shown inset on a flat colour ("product shot")
//   pops    look of keyword pop-ups (`pops:` on a scene)
// Precedence (low → high):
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
  "dev-explainer-kr": {
    description: "Fast, funny Korean dev explainer: flat canvas, keyword pops, highlighter, SFX",
    look: "flat",
    theme: { preset: "light", accent: "#ff3b30", accent2: "#1c64f2", background: "#f4f1ea", foreground: "#141414", mark: "rgba(255,214,10,.85)",
      font: '"Pretendard","Apple SD Gothic Neo","Noto Sans KR",ui-sans-serif,system-ui,sans-serif' },
    card: { align: "center", titleScale: 1.3, kinetic: true },
    transition: { type: "smoothleft", duration: 0.16 },
    captions: { maxChars: 26, words: { mode: "highlight", color: "#ffd60a" }, style: { scale: 1.12, background: "rgba(20,20,20,.9)", weight: 800 } },
    cursor: { speed: 1.6, size: 1.2 },
    zoom: { scale: 2.0, ms: 420 },
    music: { volume: 0.1, ratio: 12 },
    voice: { rate: 1.14, edge: { en: "en-US-BrianNeural", ko: "ko-KR-HyunsuMultilingualNeural" } },
    motion: { ease: "spring", stagger: 3, enter: { rise: 0, scale: 0.72, duration: 0.42 }, background: { drift: 0, grade: 0, grain: 0, vignette: 0 }, stillZoom: 1.0 },
    timing: { lead: 0.12, gap: 0.12, hold: 0.25 },
    pops: { scale: 1, punch: false, background: "#141414", color: "#ffffff", accent: "#ffd60a" },
    sfx: { volume: 0.55, transition: "whoosh", pop: "pop", punchline: "ding" },
    vhs: { theme: "Catppuccin Latte" },
  },
  whiteboard: {
    description: "Hand-drawn whiteboard: marker colours, strokes that draw themselves in",
    look: "whiteboard",
    theme: { preset: "light", accent: "#1f4fd8", accent2: "#e03131", background: "#fbfaf5", foreground: "#1d1d1f", mark: "rgba(47,158,68,.32)",
      font: '"Chalkboard SE","Marker Felt","Nanum Pen Script","Apple SD Gothic Neo",cursive' },
    card: { align: "left", titleScale: 1, kinetic: false, underline: true },
    transition: { type: "wiperight", duration: 0.5 },
    captions: { style: { scale: 1, background: "rgba(255,255,255,.94)", color: "#1d1d1f", weight: 700,
      font: '"Chalkboard SE","Marker Felt","Apple SD Gothic Neo",sans-serif' } },
    cursor: { speed: 0.9, size: 1.1 },
    zoom: { scale: 1.6, ms: 1000 },
    music: { volume: 0.1, ratio: 12 },
    voice: { rate: 1.0, edge: { en: "en-US-AvaNeural", ko: "ko-KR-SunHiNeural" } },
    motion: { ease: "quint", stagger: 5, enter: { rise: 10, scale: 1, duration: 0.8 }, background: { drift: 0, grade: 0, grain: 0.025, vignette: 0.06 }, stillZoom: 1.02 },
    timing: { lead: 0.4, gap: 0.35, hold: 0.8 },
    frame: { inset: 0.86 },
    vhs: { theme: "Catppuccin Latte" },
  },
  keynote: {
    description: "Minimal keynote: large type, slow elegant fades, centred product shots",
    look: "keynote",
    theme: { preset: "dark", accent: "#f5f5f7", accent2: "#2997ff",
      font: '"SF Pro Display",-apple-system,"Helvetica Neue","Apple SD Gothic Neo",sans-serif' },
    card: { align: "center", titleScale: 1.4, kinetic: false },
    transition: { type: "fadeblack", duration: 1.0 },
    captions: { style: { scale: 0.9, background: "rgba(0,0,0,.45)", weight: 500 } },
    cursor: { speed: 0.8, size: 1 },
    zoom: { scale: 1.5, ms: 1500 },
    music: { volume: 0.12, ratio: 12 },
    voice: { rate: 0.96, edge: { en: "en-US-AndrewNeural", ko: "ko-KR-InJoonNeural" } },
    motion: { ease: "quint", stagger: 6, enter: { rise: 14, scale: 1, duration: 1.6 }, background: { drift: 0.2, grade: 0, grain: 0, vignette: 0.12 }, stillZoom: 1.015 },
    timing: { lead: 0.6, gap: 0.5, hold: 1.2 },
    frame: { inset: 0.8 },
  },
  "news-brief": {
    description: "Changelog / release-note brief: headline bar, ticker, quick factual pacing",
    look: "news",
    chrome: { headline: true, ticker: true, label: { en: "BRIEF", ko: "브리핑" } },
    theme: { preset: "midnight", accent: "#ef4444", accent2: "#fbbf24", background: "#0a1228",
      font: '"Helvetica Neue","Inter","Apple SD Gothic Neo",ui-sans-serif,system-ui,sans-serif' },
    card: { align: "left", titleScale: 0.95, kinetic: false },
    transition: { type: "slideup", duration: 0.3 },
    captions: { offset: 0.085, style: { scale: 0.95, background: "rgba(8,14,32,.92)", weight: 650 } },
    cursor: { speed: 1.2, size: 1 },
    zoom: { scale: 1.7, ms: 650 },
    music: { volume: 0.1, ratio: 14 },
    voice: { rate: 1.06, edge: { en: "en-US-ChristopherNeural", ko: "ko-KR-InJoonNeural" } },
    motion: { ease: "expo", stagger: 3, enter: { rise: 18, scale: 1, duration: 0.5 }, background: { drift: 0.3, grade: 0.06, grain: 0.02, vignette: 0.2 }, stillZoom: 1.02 },
    timing: { lead: 0.25, gap: 0.2, hold: 0.4 },
    sfx: { volume: 0.3, transition: "blip" },
    vhs: { theme: "TokyoNight" },
  },
  "retro-terminal": {
    description: "CRT green phosphor: scanlines, glow, typewriter text",
    look: "crt",
    chrome: { scanlines: true, tint: true },
    theme: { preset: "dark", accent: "#39ff6a", accent2: "#ffb000", background: "#020c05", foreground: "#8dffa8", mark: "rgba(57,255,106,.3)",
      font: '"D2Coding","SF Mono",Menlo,"Apple SD Gothic Neo",monospace', mono: '"D2Coding","SF Mono",Menlo,monospace' },
    card: { align: "left", titleScale: 0.85, kinetic: false, typewriter: true },
    transition: { type: "pixelize", duration: 0.4 },
    captions: { style: { scale: 0.95, background: "rgba(0,14,5,.92)", color: "#8dffa8", weight: 600,
      font: '"D2Coding","SF Mono",Menlo,"Apple SD Gothic Neo",monospace' } },
    cursor: { speed: 1, size: 1 },
    zoom: { scale: 1.8, ms: 700 },
    music: { volume: 0.1, ratio: 14 },
    voice: { rate: 1.0, edge: { en: "en-US-BrianNeural", ko: "ko-KR-InJoonNeural" } },
    motion: { ease: "quint", stagger: 4, enter: { rise: 0, scale: 1, duration: 0.25 }, background: { drift: 0, grade: 0, grain: 0.08, vignette: 0.6 }, stillZoom: 1.0 },
    timing: { lead: 0.35, gap: 0.3, hold: 0.6 },
    sfx: { volume: 0.35, transition: "blip" },
    vhs: { theme: "Homebrew", background: "#020c05" },
  },
  "meme-shorts": {
    description: "Vertical meme cut: top/bottom caption bars, zoom punches, emoji reactions",
    look: "meme",
    chrome: { memeBars: true },
    video: { width: 1080, height: 1920 },
    outputs: { formats: ["9x16"] },
    theme: { preset: "dark", accent: "#ffe600", accent2: "#ff3d7f", background: "#0d0d0d",
      font: '"Pretendard","Apple SD Gothic Neo","Noto Sans KR",ui-sans-serif,system-ui,sans-serif' },
    card: { align: "center", titleScale: 1.4, kinetic: true },
    transition: { type: "zoomin", duration: 0.2 },
    captions: { maxChars: 22, words: { mode: "pop", max: 3, color: "#ffe600" }, style: { scale: 1.45, background: "transparent", stroke: "#000", color: "#fff", weight: 900,
      font: '"Impact","Arial Black","Apple SD Gothic Neo",sans-serif' } },
    cursor: { speed: 1.5, size: 1.3 },
    zoom: { scale: 1.8, ms: 450 },
    music: { volume: 0.2, ratio: 8 },
    voice: { rate: 1.14, edge: { en: "en-US-EmmaNeural", ko: "ko-KR-SunHiNeural" } },
    motion: { ease: "spring", stagger: 3, enter: { rise: 30, scale: 0.8, duration: 0.45 }, background: { drift: 0.6, grade: 0.1, grain: 0.05, vignette: 0.35 }, stillZoom: 1.06 },
    timing: { lead: 0.1, gap: 0.1, hold: 0.22 },
    pops: { scale: 1.15, punch: true, background: "#ffe600", color: "#0d0d0d", accent: "#ff3d7f" },
    sfx: { volume: 0.55, transition: "whoosh", pop: "pop", punchline: "ding" },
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
  for (const k of ["theme", "transition", "captions", "timing", "video", "outputs", "card", "cursor", "zoom", "motion",
    "look", "chrome", "sfx", "frame", "pops", "vhs", "idle"]) if (st[k]) out[k] = st[k];
  if (st.voice) out.voice = st.voice;
  if (st.music) out.musicStyle = st.music;
  return out;
}

// Flat colour behind a style's canvas (frame padding, VHS margin): explicit background, else the theme's.
export const THEME_BG = { dark: "#0e0d12", light: "#f7f6f2", midnight: "#070b18", sunset: "#1a0f14" };
export const LOOK_BG = { keynote: { dark: "#000000", light: "#fbfbfd" } };
export function canvasColor(theme = {}, look) {
  const p = theme.preset || "dark";
  return theme.background || LOOK_BG[look]?.[p] || THEME_BG[p] || THEME_BG.dark;
}
