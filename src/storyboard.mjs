// Storyboard loading: YAML/JSON -> validated, normalized, localized object.
import fs from "node:fs";
import path from "node:path";
import YAML from "yaml";
import { splitSentences } from "./timing.mjs";

export const SCENE_TYPES = ["card", "browser", "terminal", "image", "video", "code"];
export const ACTIONS = ["goto", "click", "type", "press", "hover", "wait", "waitFor", "scroll", "highlight",
  "spotlight", "zoom", "unzoom", "lowerThird", "clear", "cue", "pause", "eval", "select"];
export const FORMATS = { "16x9": [16, 9], "9x16": [9, 16], "1x1": [1, 1], "4x5": [4, 5] };

const DEFAULT_VOICES = {
  edge: { en: "en-US-AriaNeural", ko: "ko-KR-SunHiNeural", ja: "ja-JP-NanamiNeural", zh: "zh-CN-XiaoxiaoNeural" },
  say: { en: "Samantha", ko: "Yuna", ja: "Kyoko", zh: "Tingting" },
};

export class StoryboardError extends Error {}

export function loadStoryboard(file, opts = {}) {
  const abs = path.resolve(file);
  const text = expandEnv(fs.readFileSync(abs, "utf8"));
  const raw = abs.endsWith(".json") ? JSON.parse(text) : YAML.parse(text);
  return normalize(raw, { ...opts, baseDir: path.dirname(abs), file: abs });
}

// ${VAR} and ${VAR:-default} are expanded from the environment before parsing.
export const expandEnv = (text, env = process.env) =>
  text.replace(/\$\{([A-Z_][A-Z0-9_]*)(?::-([^}]*))?\}/g, (_, k, d) => env[k] ?? d ?? "");

// Pick the value for `lang` out of a language map like {en: "...", ko: "..."}.
// Only objects whose keys are all declared languages count as maps.
export function localize(v, lang, languages, fallback) {
  if (Array.isArray(v)) return v.map((x) => localize(x, lang, languages, fallback));
  if (v && typeof v === "object") {
    const keys = Object.keys(v);
    if (keys.length && keys.every((k) => languages.includes(k))) {
      const pick = v[lang] ?? v[fallback] ?? v[keys[0]];
      return localize(pick, lang, languages, fallback);
    }
    return Object.fromEntries(keys.map((k) => [k, localize(v[k], lang, languages, fallback)]));
  }
  return v;
}

// Apply pronunciation overrides (longest key first, whole-token match where possible).
export function pronounce(text, dict = {}) {
  let out = text;
  for (const k of Object.keys(dict).sort((a, b) => b.length - a.length)) {
    const esc = k.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const re = /^\w/.test(k) && /\w$/.test(k) ? new RegExp(`(?<![\\w-])${esc}(?![\\w-])`, "g") : new RegExp(esc, "g");
    out = out.replace(re, dict[k]);
  }
  return out;
}

// narration: string (split into sentences) | [string | {text, say, caption}] (one cue per item)
//   ->  [{text, say, caption}]
export function narrationLines(n, dict) {
  if (n == null || n === "") return [];
  const items = Array.isArray(n) ? n : splitSentences(n);
  return items.flatMap((it) => {
    if (typeof it === "string") return [{ text: it.trim(), say: pronounce(it.trim(), dict), caption: it.trim() }];
    if (it && typeof it === "object" && it.text) {
      return [{ text: it.text, say: it.say ?? pronounce(it.text, dict), caption: it.caption === undefined ? it.text : it.caption }];
    }
    throw new StoryboardError(`bad narration line: ${JSON.stringify(it)}`);
  });
}

export function normalize(raw, { baseDir = process.cwd(), lang, file = "" } = {}) {
  if (!raw || typeof raw !== "object") throw new StoryboardError("storyboard is empty");
  const languages = raw.languages || [raw.lang || "en"];
  const defLang = raw.lang || languages[0];
  lang = lang || defLang;
  if (!languages.includes(lang)) throw new StoryboardError(`language "${lang}" is not in languages: [${languages}]`);
  const sb = localize(raw, lang, languages, defLang);
  const resolve = (p) => (p == null ? p : /^[a-z]+:\/\//i.test(p) ? p : path.resolve(baseDir, p));

  const video = { width: 1920, height: 1080, fps: 30, ...(sb.video || {}) };
  const voiceCfg = sb.voice || {};
  const backend = voiceCfg.backend || "edge";
  const perLang = { ...(voiceCfg[lang] || {}) };
  if (typeof voiceCfg[lang] === "string") Object.assign(perLang, { voice: voiceCfg[lang] });
  const voice = {
    backend,
    voice: perLang.voice || voiceCfg.voice || DEFAULT_VOICES[backend]?.[lang.slice(0, 2)] || DEFAULT_VOICES[backend]?.en,
    rate: perLang.rate ?? voiceCfg.rate,
    pitch: perLang.pitch ?? voiceCfg.pitch,
    fallback: voiceCfg.fallback === undefined ? "say" : voiceCfg.fallback,
    fallbackVoice: perLang.fallbackVoice || DEFAULT_VOICES.say[lang.slice(0, 2)] || "Samantha",
    model: resolve(perLang.model || voiceCfg.model),
    command: voiceCfg.command,
  };
  const globalDict = sb.pronounce || {};
  const tr = sb.transition === false || sb.transition === "none" ? { type: "none", duration: 0 }
    : { type: "fade", duration: 0.5, ...(typeof sb.transition === "string" ? { type: sb.transition } : sb.transition || {}) };

  const outputs = sb.outputs || {};
  const formats = outputs.formats || ["16x9"];
  for (const f of formats) {
    const name = typeof f === "string" ? f : f.aspect;
    if (!FORMATS[name]) throw new StoryboardError(`unknown output format "${name}" (use ${Object.keys(FORMATS)})`);
  }

  if (!Array.isArray(sb.scenes) || !sb.scenes.length) throw new StoryboardError("storyboard needs a non-empty `scenes:` list");
  const ids = new Set();
  const scenes = sb.scenes.map((s, i) => {
    const where = `scene #${i + 1}${s?.id ? ` (${s.id})` : ""}`;
    if (!s || typeof s !== "object") throw new StoryboardError(`${where}: must be a mapping`);
    const type = s.type || (s.url || s.actions ? "browser" : s.steps ? "terminal" : s.code || s.file ? "code" : "card");
    if (!SCENE_TYPES.includes(type)) throw new StoryboardError(`${where}: unknown type "${type}" (use ${SCENE_TYPES.join(", ")})`);
    const id = String(s.id || `${type}${i + 1}`);
    if (!/^[\w-]+$/.test(id)) throw new StoryboardError(`${where}: id must be letters, digits, - or _`);
    if (ids.has(id)) throw new StoryboardError(`${where}: duplicate id "${id}"`);
    ids.add(id);
    const dict = { ...globalDict, ...(s.pronounce || {}) };
    const lines = narrationLines(s.narration, dict);
    if (Array.isArray(s.captions)) {
      if (s.captions.length !== lines.length)
        throw new StoryboardError(`${where}: captions has ${s.captions.length} entries but narration has ${lines.length} lines`);
      s.captions.forEach((c, k) => (lines[k].caption = c));
    } else if (s.captions === false) lines.forEach((l) => (l.caption = null));
    const scene = { ...s, id, type, index: i, lines, chapter: s.chapter === undefined ? (i === 0 ? s.title || id : undefined) : s.chapter };
    scene.transition = s.transition === undefined ? tr
      : s.transition === "none" || s.transition === false ? { type: "none", duration: 0 }
      : { ...tr, ...(typeof s.transition === "string" ? { type: s.transition } : s.transition) };
    validateScene(scene, where, resolve);
    return scene;
  });

  return {
    file, baseDir, lang, languages, title: sb.title || path.basename(file || "demo", path.extname(file || "")),
    name: sb.name || slug(sb.title || path.basename(file || "demo", path.extname(file || ""))),
    video, voice, theme: { preset: "dark", ...(sb.theme || {}) },
    serve: sb.serve ? resolve(sb.serve) : null,
    baseUrl: sb.baseUrl || null,
    timing: { lead: 0.4, gap: 0.35, hold: 0.6, ...(sb.timing || {}) },
    captions: { burn: true, srt: true, vtt: true, maxChars: lang.startsWith("ko") || lang.startsWith("ja") || lang.startsWith("zh") ? 36 : 44,
      position: "bottom", ...(sb.captions === false ? { burn: false } : sb.captions || {}) },
    music: sb.music ? { volume: 0.18, duck: true, ...(typeof sb.music === "string" ? { file: sb.music } : sb.music), file: resolve(sb.music.file || sb.music) } : null,
    outputs: { formats, thumbnail: outputs.thumbnail ?? {}, gif: outputs.gif ?? {}, chapters: outputs.chapters ?? true, dir: resolve(outputs.dir || "out") },
    check: { secrets: true, ocr: "auto", forbid: [], expect: [], sampleEvery: 1, ...(sb.check || {}) },
    badge: sb.badge,
    mask: sb.mask || [],
    locale: sb.locale, timezone: sb.timezone,
    server: sb.server ? { ...sb.server, cwd: sb.server.cwd ? resolve(sb.server.cwd) : baseDir } : null,
    scenes,
  };
}

function validateScene(s, where, resolve) {
  const need = (k) => { if (s[k] == null) throw new StoryboardError(`${where}: ${s.type} scene needs \`${k}\``); };
  switch (s.type) {
    case "card":
      if (!s.title && !s.subtitle && !s.bullets && !s.html) throw new StoryboardError(`${where}: card needs title, subtitle, bullets or html`);
      if (s.bullets && !Array.isArray(s.bullets)) throw new StoryboardError(`${where}: bullets must be a list`);
      break;
    case "browser":
      if (!s.url && !(s.actions || []).some((a) => a.goto)) throw new StoryboardError(`${where}: browser scene needs \`url\` or a goto action`);
      s.actions = (s.actions || []).map((a, k) => normalizeAction(a, `${where} action #${k + 1}`));
      break;
    case "terminal":
      need("steps");
      s.steps = s.steps.map((st, k) => {
        if (typeof st === "string") st = { cmd: st, run: true };
        if (!st.cmd && !st.output) throw new StoryboardError(`${where} step #${k + 1}: needs cmd or output`);
        return { run: st.output == null, ...st, cwd: st.cwd ? resolve(st.cwd) : undefined };
      });
      break;
    case "image": need("src"); s.src = resolve(s.src); break;
    case "video": need("src"); s.src = resolve(s.src); break;
    case "code":
      if (!s.code && !s.file) throw new StoryboardError(`${where}: code scene needs \`code\` or \`file\``);
      if (s.file) { s.code = fs.readFileSync(resolve(s.file), "utf8"); s.lang = s.lang || path.extname(s.file).slice(1); }
      break;
  }
}

export function normalizeAction(a, where) {
  if (typeof a === "string") {
    if (a === "unzoom") return { unzoom: true, verb: "unzoom" };
    if (a === "clear") return { clear: true, verb: "clear" };
    throw new StoryboardError(`${where}: unknown action "${a}"`);
  }
  if (!a || typeof a !== "object") throw new StoryboardError(`${where}: action must be a mapping`);
  const verbs = Object.keys(a).filter((k) => ACTIONS.includes(k));
  if (verbs.length !== 1) throw new StoryboardError(`${where}: action needs exactly one of ${ACTIONS.join(", ")} (got ${Object.keys(a).join(", ")})`);
  const verb = verbs[0];
  if (verb === "type" && typeof a.type === "string" && !a.into && !a.selector) {
    // {type: "text"} types into the focused element
  }
  return { ...a, verb };
}

export const slug = (s) => String(s).toLowerCase().normalize("NFKD").replace(/[^\w]+/g, "-").replace(/^-|-$/g, "") || "demo";
