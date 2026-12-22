// Storyboard loading: YAML/JSON -> validated, normalized, localized object.
import fs from "node:fs";
import path from "node:path";
import YAML from "yaml";
import { splitSentences } from "./timing.mjs";
import { deepMerge, isObj, loadCustomStyles, resolveStyle, styleDefaults } from "./styles.mjs";
import { parseLength, VARIANTS } from "./planner.mjs";
import { normalizeSteps } from "./setup.mjs";
import { normalizeDesktopAction } from "./desktop.mjs";
import { normalizeIdle } from "./idle.mjs";
import { normalizeBeatSync } from "./beats.mjs";
import { ENV_VAR, expandEnv } from "./util.mjs";

export { expandEnv };

export const SCENE_TYPES = ["card", "browser", "terminal", "image", "video", "code", "punchline", "diagram", "desktop"];
export const ACTIONS = ["goto", "click", "type", "press", "hover", "wait", "waitFor", "scroll", "highlight",
  "spotlight", "zoom", "unzoom", "lowerThird", "clear", "cue", "pause", "eval", "select"];
export const FORMATS = { "16x9": [16, 9], "9x16": [9, 16], "1x1": [1, 1], "4x5": [4, 5] };

// edge-tts neural voices per language: [female, male]. A dubbed language gets the voice of the same gender.
export const EDGE_VOICES = {
  en: ["en-US-AriaNeural", "en-US-AndrewNeural"], ko: ["ko-KR-SunHiNeural", "ko-KR-InJoonNeural"], ja: ["ja-JP-NanamiNeural", "ja-JP-KeitaNeural"],
  zh: ["zh-CN-XiaoxiaoNeural", "zh-CN-YunxiNeural"], es: ["es-ES-ElviraNeural", "es-ES-AlvaroNeural"], fr: ["fr-FR-DeniseNeural", "fr-FR-HenriNeural"],
  de: ["de-DE-KatjaNeural", "de-DE-ConradNeural"], pt: ["pt-BR-FranciscaNeural", "pt-BR-AntonioNeural"], it: ["it-IT-ElsaNeural", "it-IT-DiegoNeural"],
  ru: ["ru-RU-SvetlanaNeural", "ru-RU-DmitryNeural"], hi: ["hi-IN-SwaraNeural", "hi-IN-MadhurNeural"], id: ["id-ID-GadisNeural", "id-ID-ArdiNeural"],
  vi: ["vi-VN-HoaiMyNeural", "vi-VN-NamMinhNeural"], th: ["th-TH-PremwadeeNeural", "th-TH-NiwatNeural"], ar: ["ar-SA-ZariyahNeural", "ar-SA-HamedNeural"],
  tr: ["tr-TR-EmelNeural", "tr-TR-AhmetNeural"], nl: ["nl-NL-ColetteNeural", "nl-NL-MaartenNeural"], pl: ["pl-PL-ZofiaNeural", "pl-PL-MarekNeural"],
};
const MALE = /-(Andrew|Brian|Guy|Christopher|Eric|Roger|Steffan|Davis|Tony|Jason|Ryan|Thomas|William|InJoon|Hyunsu|BongJin|GookMin|Keita|Daichi|Naoki|Yunxi|Yunyang|Yunjian|Alvaro|Jorge|Henri|Conrad|Killian|Florian|Antonio|Diego|Dmitry|Madhur|Ardi|NamMinh|Niwat|Hamed|Ahmet|Maarten|Marek)/;
// A voice named for another language (ko-KR-InJoonNeural while building ja) → that language's voice of the same gender.
export function matchVoice(name, lang) {
  const m = /^([a-z]{2,3})-[A-Za-z]{2,4}-/.exec(String(name || ""));
  const l2 = String(lang).slice(0, 2);
  if (!m || m[1] === l2) return name || undefined;
  const v = EDGE_VOICES[l2];
  return v ? v[MALE.test(name) ? 1 : 0] : name;
}
const DEFAULT_VOICES = {
  edge: Object.fromEntries(Object.entries(EDGE_VOICES).map(([k, v]) => [k, v[0]])),
  say: { en: "Samantha", ko: "Yuna", ja: "Kyoko", zh: "Tingting", es: "Mónica", fr: "Thomas", de: "Anna", pt: "Luciana", it: "Alice" },
};

export class StoryboardError extends Error { label = "storyboard error"; }

export function loadStoryboard(file, opts = {}) {
  const abs = path.resolve(file);
  // opts.raw: an already parsed storyboard (auto-translation fills in languages in memory)
  const raw = opts.raw ?? parseStoryboard(fs.readFileSync(abs, "utf8"), { json: abs.endsWith(".json") });
  return normalize(raw, { ...opts, baseDir: path.dirname(abs), file: abs });
}

// While parsing, a placeholder is a token of private-use characters: valid anywhere a value may stand.
const TOKEN = /\uE000(\d+)\uE001/g;
// how the string around a token was quoted, put in front of it while its placeholders are still tokens
const PLAIN = "\uE002", DOUBLE = "\uE003", SINGLE = "\uE004";
const STYLE = { PLAIN, QUOTE_DOUBLE: DOUBLE, QUOTE_SINGLE: SINGLE };

/**
 * YAML or JSON text → plain object, with ${VAR} filled in after parsing: a variable's value is data. It
 * cannot add keys, end up in a comment or show up in a parse error. An unquoted value that is a
 * number, true/false or empty once filled in keeps that type (`wait: ${SECS}`). Command strings are
 * left as written, for the shell to expand from the same environment (`cmdRaw` of a terminal step).
 */
export function parseStoryboard(text, { json = false, env = process.env } = {}) {
  const vars = [];
  const tokens = text.replace(ENV_VAR, (v) => `\uE000${vars.push(v) - 1}\uE001`);
  let raw;
  try {
    if (json) raw = JSON.parse(tokens.replace(/"((?:\\.|[^"\\])*)"|\uE000\d+\uE001/g, (m, str) => (str === undefined ? `"${PLAIN}${m}"` : str.includes("\uE000") ? `"${DOUBLE}${str}"` : m)));
    else {
      const doc = YAML.parseDocument(tokens);
      if (doc.errors.length) throw doc.errors[0];
      YAML.visit(doc, { Scalar(_, node) {
        if (typeof node.value !== "string" || !node.value.includes("\uE000")) return;
        node.value = (node.type === "PLAIN" && node.tag ? "" : STYLE[node.type] ?? "") + node.value;   // !!str ${X} is text
      } });
      raw = doc.toJS();
    }
  } catch (e) {
    const named = (s) => String(s).replace(/[\uE002-\uE004]/g, "").replace(TOKEN, (t, i) => vars[i] ?? t);
    e.message = named(e.message); e.stack = named(e.stack);
    throw e;
  }
  if (!vars.length) return raw;

  // the string with its placeholders back; escapes in a default mean what they mean in the quotes around it
  const asWritten = (s) => {
    const style = /^[\uE002-\uE004]/.test(s) ? s[0] : "";
    return s.slice(style.length).replace(TOKEN, (t, i) => (vars[i] ?? t).replace(/^(\$\{\w+:-)([^]*)\}$/, (_, head, d) =>
      `${head}${style === DOUBLE ? unquote(`"${d}"`, d) : style === SINGLE ? d.replaceAll("''", "'") : d}}`));
  };
  const fill = (s) => {
    const written = asWritten(s), v = expandEnv(written, env);
    if (s[0] !== PLAIN) return v;
    // title: ${T:-"Hello: world"}: the default was written as a quoted value of its own
    if (/^(["'])[^]*\1$/.test(v) && written === `\${${/^\$\{(\w+)/.exec(written)?.[1]}:-${v}}`) return unquote(v, v);
    return plainValue(v);
  };
  const langs = [].concat(raw?.languages ?? [], raw?.lang ?? []);
  const walk = (v, at) => {
    const where = at.filter((k) => !langs.includes(k)).join("/");
    const step = /^scenes\/\d+\/steps\/\d+$/.test(where);
    if (typeof v === "string") {
      if (COMMANDS.some((re) => re.test(where))) return asWritten(v);
      // a terminal step shows its command filled in and runs it as written
      return step && v.includes("\uE000") ? { cmd: fill(v), run: true, cmdRaw: asWritten(v) } : fill(v);
    }
    if (Array.isArray(v)) return v.map((x, i) => walk(x, [...at, i]));
    if (!isObj(v)) return v;
    const out = Object.fromEntries(Object.entries(v).map(([k, x]) => [expandEnv(asWritten(k), env), walk(x, [...at, k])]));
    if (step && v.cmd != null && JSON.stringify(v.cmd).includes("\uE000"))
      out.cmdRaw = isObj(v.cmd) ? Object.fromEntries(Object.entries(v.cmd).map(([l, c]) => [l, asWritten(String(c))])) : asWritten(String(v.cmd));
    return out;
  };
  return walk(raw, []);
}

// Strings that are handed to `sh -c` with the environment they need.
const COMMANDS = [/^(setup|teardown)\/\d+(\/(run|start))?$/, /^server\/command$/, /^voice\/command$/, /^cache\/fingerprint\/\d+\/run$/, /^scenes\/\d+\/steps\/\d+\/exec$/];

function unquote(quoted, fallback) {
  try { return String(YAML.parse(quoted)); } catch { return fallback; }
}

// What an unquoted YAML value means. Digits that would not survive as a number (007, +82…, 1e5) stay text.
function plainValue(v) {
  const t = v.trim();
  if (/^(~|null|Null|NULL)?$/.test(t)) return null;
  if (/^(true|True|TRUE|false|False|FALSE)$/.test(t)) return t[0].toLowerCase() === "t";
  if (/^-?((0|[1-9]\d*)(\.\d+)?|\.\d+)$/.test(t) && Math.abs(Number(t)) <= Number.MAX_SAFE_INTEGER) return Number(t);
  return v;
}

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

// 1.1 | "+10%" | "-5%" → multiplier
export function rateMul(r) {
  if (r == null || r === "") return 1;
  if (typeof r === "number") return r > 0 && r <= 3 ? r : 1;
  const m = /^([+-]?\d+(?:\.\d+)?)%$/.exec(String(r).trim());
  if (m) return 1 + parseFloat(m[1]) / 100;
  const n = parseFloat(r);
  return n > 0 && n <= 3 ? n : 1;
}

const STYLE_KEYS = ["theme", "captions", "timing", "video", "outputs", "card", "cursor", "zoom", "motion", "chrome", "sfx", "frame", "pops", "vhs", "idle"];

export function normalize(raw, { baseDir = process.cwd(), lang, file = "", style, styles, length, words } = {}) {
  if (!raw || typeof raw !== "object") throw new StoryboardError("storyboard is empty");
  const languages = raw.languages || [raw.lang || "en"];
  const defLang = raw.lang || languages[0];
  lang = lang || defLang;
  if (!languages.includes(lang)) throw new StoryboardError(`language "${lang}" is not in languages: [${languages}]`);
  const sb0 = localize(raw, lang, languages, defLang);
  const resolve = (p) => (p == null ? p : /^[a-z]+:\/\//i.test(p) ? p : path.resolve(baseDir, p));

  // style preset: CLI --style beats storyboard `style:`; explicit storyboard fields beat the preset
  let custom = {}, st = {};
  try {
    custom = { ...loadCustomStyles(sb0.styles, baseDir), ...(styles ? loadCustomStyles(styles, process.cwd()) : {}) };
    st = resolveStyle(style ?? sb0.style, custom);
  } catch (e) { throw new StoryboardError(e.message); }
  const defs = styleDefaults(st);
  const sb = { ...sb0 };
  for (const k of STYLE_KEYS) if (defs[k] !== undefined && sb0[k] !== false) sb[k] = deepMerge(defs[k], isObj(sb0[k]) ? sb0[k] : undefined);
  sb.look = sb0.look ?? defs.look ?? null;
  if (sb0.sfx === false) sb.sfx = null;
  const strTr = (t) => (typeof t === "string" && t !== "none" ? { type: t } : t);
  if (defs.transition && sb0.transition !== false && sb0.transition !== "none") sb.transition = deepMerge(defs.transition, strTr(sb0.transition));

  const video = { width: 1920, height: 1080, fps: 30, ...(sb.video || {}) };
  // voice: recorded (or {backend: recorded, take, tts}): your own voice; the TTS settings stay as the fallback for missing lines
  const voiceRaw = sb.voice === "recorded" ? { backend: "recorded" } : sb.voice || {};
  const ownVoice = voiceRaw.backend === "recorded";
  const voiceCfg = ownVoice ? { ...voiceRaw, backend: voiceRaw.tts || "edge" } : voiceRaw;
  const recRaw = isObj(sb.recording) ? sb.recording : sb.recording ? { take: sb.recording } : {};
  const take = recRaw.take ?? voiceRaw.take;
  if (ownVoice && !take && !(sb.scenes || []).some((x) => x?.recording)) throw new StoryboardError("voice: recorded needs `recording: <file>` (one take), or `recording:` on the scenes");
  const backend = voiceCfg.backend || "edge";
  const perLang = { ...(voiceCfg[lang] || {}) };
  if (typeof voiceCfg[lang] === "string") Object.assign(perLang, { voice: voiceCfg[lang] });
  const voice = {
    backend,
    // an explicit per-language voice wins; a voice pinned for another language (or the style's voice for its
    // own languages) is swapped for the matching voice of this language, same gender
    voice: perLang.voice || (backend === "edge" ? matchVoice(voiceCfg.voice, lang) : voiceCfg.voice) || st.voice?.[backend]?.[lang.slice(0, 2)] ||
      (backend === "edge" && matchVoice(Object.values(st.voice?.[backend] || {})[0], lang)) ||
      DEFAULT_VOICES[backend]?.[lang.slice(0, 2)] || DEFAULT_VOICES[backend]?.en,
    rate: rateMul(perLang.rate ?? voiceCfg.rate ?? st.voice?.rate),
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
    const type = s.type || (s.app ? "desktop" : s.url || s.actions ? "browser" : s.steps ? "terminal" : s.code || s.file ? "code" : s.nodes ? "diagram" : "card");
    if (!SCENE_TYPES.includes(type)) throw new StoryboardError(`${where}: unknown type "${type}" (use ${SCENE_TYPES.join(", ")})`);
    const id = String(s.id || `${type}${i + 1}`);
    if (!/^[\w-]+$/.test(id)) throw new StoryboardError(`${where}: id must be letters, digits, - or _`);
    if (ids.has(id)) throw new StoryboardError(`${where}: duplicate id "${id}"`);
    ids.add(id);
    const dict = { ...globalDict, ...(s.pronounce || {}) };
    // narration variants {short, medium, long} for the length planner
    let variants = null;
    if (isObj(s.narration) && Object.keys(s.narration).length && Object.keys(s.narration).every((k) => VARIANTS.includes(k))) {
      variants = Object.fromEntries(Object.entries(s.narration).map(([k, v]) => [k, narrationLines(v, dict)]));
      const counts = new Set(Object.values(variants).map((v) => v.length));
      const usesCues = JSON.stringify([s.actions, s.steps, s.focus] ?? "").includes('"cue"');
      if (counts.size > 1 && usesCues) throw new StoryboardError(`${where}: narration variants must have the same number of lines when actions use cue:`);
    }
    const lines = variants ? (variants.medium ?? variants.long ?? variants.short) : narrationLines(s.narration, dict);
    if (Array.isArray(s.captions)) {
      if (s.captions.length !== lines.length)
        throw new StoryboardError(`${where}: captions has ${s.captions.length} entries but narration has ${lines.length} lines`);
      s.captions.forEach((c, k) => (lines[k].caption = c));
    } else if (s.captions === false) lines.forEach((l) => (l.caption = null));
    // per-scene style overrides (name or object) on top of the global style
    let sst = {};
    try { sst = s.style ? resolveStyle(s.style, custom) : {}; } catch (e) { throw new StoryboardError(`${where}: ${e.message}`); }
    const scene = { ...s, id, type, index: i, lines, variants, dict, chapter: s.chapter === undefined ? (i === 0 ? s.title || id : undefined) : s.chapter,
      priority: s.priority ?? (i === 0 || i === sb.scenes.length - 1 ? 8 : 5), required: !!s.required,
      card: deepMerge(deepMerge(sb.card || {}, sst.card || {}), s.card || {}),
      cursor: deepMerge(deepMerge(sb.cursor || {}, sst.cursor || {}), s.cursor || {}),
      zoomStyle: deepMerge(deepMerge(sb.zoom || {}, sst.zoom || {}), {}),
      theme: deepMerge(sst.theme || {}, s.theme || {}),
      motion: deepMerge(deepMerge(sb.motion || {}, sst.motion || {}), s.motion || {}),
      look: s.look ?? sst.look ?? sb.look ?? null,
      chrome: pickLabel(deepMerge(deepMerge(sb.chrome || {}, sst.chrome || {}), isObj(s.chrome) ? s.chrome : {}), lang, s.chrome === false),
      frame: s.frame === false ? null : deepMerge(deepMerge(sb.frame || {}, sst.frame || {}), isObj(s.frame) ? s.frame : {}),
      popStyle: deepMerge(deepMerge(sb.pops || {}, sst.pops || {}), {}),
      pops: normalizePops(s.pops, where),
      recording: Array.isArray(s.recording) ? { lines: s.recording.map((f) => (f ? resolve(f) : null)) } : s.recording ? { take: resolve(isObj(s.recording) ? s.recording.take : s.recording) } : null,
      voiceMode: s.voice === "tts" ? "tts" : s.voice === "recorded" ? "recorded" : undefined,
      idle: wrapSteps(() => normalizeIdle(s.idle ?? sst.idle ?? (sb0.idle === false ? null : sb.idle ?? sb0.idle))) };
    if (scene.frame && !Object.keys(scene.frame).length) scene.frame = null;
    if (type === "punchline") { if (s.hold === undefined) scene.hold = s.pause ?? 0.9; if (s.min === undefined) scene.min = 1.2; }
    if (s.zoom !== undefined && s.type !== "browser") scene.zoomStyle = deepMerge(scene.zoomStyle, s.zoom);
    if (sst.transition && s.transition === undefined) s.transition = sst.transition;
    scene.transition = s.transition === undefined ? tr
      : s.transition === "none" || s.transition === false ? { type: "none", duration: 0 }
      : { ...tr, ...(typeof s.transition === "string" ? { type: s.transition } : s.transition) };
    if (scene.voiceMode === "recorded" && !scene.recording && !take) throw new StoryboardError(`${where}: voice: recorded needs \`recording:\` (a file per line, or one take)`);
    if (scene.recording?.lines && scene.recording.lines.length > lines.length) throw new StoryboardError(`${where}: recording has ${scene.recording.lines.length} files but narration has ${lines.length} lines`);
    validateScene(scene, where, resolve);
    return scene;
  });

  return {
    file, baseDir, lang, languages, defaultLang: defLang,
    translate: { auto: !!(raw.auto ?? raw.translate?.auto), fit: isObj(raw.translate) || raw.auto ? raw.translate?.fit !== false : false },
    title: sb.title || path.basename(file || "demo", path.extname(file || "")),
    name: sb.name || slug(sb.title || path.basename(file || "demo", path.extname(file || ""))),
    video, voice, theme: { preset: "dark", ...(sb.theme || {}) },
    recording: take || ownVoice ? { take: take ? resolve(take) : null, denoise: recRaw.denoise ?? voiceRaw.denoise ?? true, normalize: recRaw.normalize ?? voiceRaw.normalize ?? true,
      minCoverage: recRaw.minCoverage ?? 0.6 } : null,
    serve: sb.serve ? resolve(sb.serve) : null,
    baseUrl: sb.baseUrl || null,
    timing: { lead: 0.4, gap: 0.35, hold: 0.6, ...(sb.timing || {}) },
    style: typeof (style ?? sb0.style) === "string" ? (style ?? sb0.style) : (style ?? sb0.style) ? "custom" : null,
    length: parseLengthSafe(length ?? sb0.length),
    lengthOpts: isObj(sb0.length) ? sb0.length : {},
    card: sb.card || {}, cursor: sb.cursor || {}, zoom: sb.zoom || {}, motion: sb.motion || {},
    look: sb.look, chrome: pickLabel(sb.chrome || {}, lang), frame: sb.frame || null, pops: sb.pops || {}, vhsStyle: sb.vhs || null,
    sfx: sb.sfx && sb.sfx !== false ? sb.sfx : null,
    ticker: Array.isArray(sb.ticker) ? sb.ticker.map(String) : typeof sb.ticker === "string" ? [sb.ticker] : null,
    captions: { burn: true, srt: true, vtt: true, maxChars: lang.startsWith("ko") || lang.startsWith("ja") || lang.startsWith("zh") ? 36 : 44,
      position: "bottom", ...(sb.captions === false ? { burn: false } : sb.captions || {}), ...(words !== undefined ? { words } : {}) },
    music: sb.music ? { volume: st.music?.volume ?? 0.18, ratio: st.music?.ratio, duck: true, ...(typeof sb.music === "string" ? { file: sb.music } : sb.music), file: resolve(sb.music.file || sb.music), beatSync: normalizeBeatSync(sb.music.beatSync) } : null,
    outputs: { formats, thumbnail: outputs.thumbnail ?? {}, gif: outputs.gif ?? {}, chapters: outputs.chapters ?? true, webSafe: !!outputs.webSafe, timeline: outputs.timeline ?? true, dir: resolve(outputs.dir || "out") },
    check: { secrets: true, ocr: "auto", forbid: [], expect: [], sampleEvery: 1, ...(sb.check || {}) },
    badge: sb.badge,
    mask: sb.mask || [],
    locale: sb.locale, timezone: sb.timezone,
    server: sb.server ? { ...sb.server, cwd: sb.server.cwd ? resolve(sb.server.cwd) : baseDir } : null,
    setup: wrapSteps(() => normalizeSteps(sb.setup, "setup", resolve)),
    teardown: wrapSteps(() => normalizeSteps(sb.teardown, "teardown", resolve)),
    env: sb.env || {},
    safeZones: sb.safeZones || {},
    terminal: sb.terminal || {},
    cookies: sb.cookies || [],
    cache: sb.cache ?? true,
    publish: isObj(sb.publish) ? sb.publish : {},
    qa: sb.qa === false ? false : isObj(sb.qa) ? sb.qa : {},
    loudness: { target: sb.qa?.loudness?.target ?? -14, truePeak: sb.qa?.loudness?.truePeak ?? -1 },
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
    case "punchline":
      if (!s.text && !s.emoji) throw new StoryboardError(`${where}: punchline needs \`text\` (and optionally \`emoji\`)`);
      break;
    case "diagram": {
      if (!Array.isArray(s.nodes) || !s.nodes.length) throw new StoryboardError(`${where}: diagram needs a non-empty \`nodes:\` list`);
      s.nodes = s.nodes.map((n, k) => {
        const node = typeof n === "string" ? { label: n } : { ...n };
        if (!node.label) throw new StoryboardError(`${where} node #${k + 1}: needs label`);
        node.id = String(node.id ?? slug(node.label));
        return node;
      });
      const ids = new Set(s.nodes.map((n) => n.id));
      s.edges = (s.edges || []).map((e, k) => {
        let edge = e;
        if (typeof e === "string") {
          const m = /^\s*(.+?)\s*->\s*(.+?)\s*(?::\s*(.*))?$/.exec(e);
          if (!m) throw new StoryboardError(`${where} edge #${k + 1}: use "a -> b" or {from, to}`);
          edge = { from: m[1], to: m[2], label: m[3] };
        }
        for (const end of ["from", "to"]) if (!ids.has(String(edge[end])))
          throw new StoryboardError(`${where} edge #${k + 1}: unknown node "${edge[end]}" (have: ${[...ids].join(", ")})`);
        return { ...edge, from: String(edge.from), to: String(edge.to) };
      });
      break;
    }
    case "video": need("src"); s.src = resolve(s.src); break;
    case "desktop":
      need("app");
      try { s.actions = (s.actions || []).map((a, k) => normalizeDesktopAction(a, `${where} action #${k + 1}`)); }
      catch (e) { throw new StoryboardError(e.message.startsWith(where) ? e.message : `${where}: ${e.message}`); }
      break;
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

function wrapSteps(f) {
  try { return f(); } catch (e) { throw new StoryboardError(e.message); }
}

function parseLengthSafe(v) {
  try { return parseLength(isObj(v) ? v.target : v); } catch (e) { throw new StoryboardError(e.message); }
}

// keyword pop-ups: [{text | emoji, cue | at, pos, hold, punch}]
export function normalizePops(pops, where = "scene") {
  if (pops == null) return [];
  if (!Array.isArray(pops)) throw new StoryboardError(`${where}: pops must be a list`);
  return pops.map((p, k) => {
    const pop = typeof p === "string" ? { text: p } : { ...p };
    if (!pop.text && !pop.emoji) throw new StoryboardError(`${where} pop #${k + 1}: needs text or emoji`);
    if (pop.cue == null && pop.at == null) pop.at = 0.3 + k * 0.8;
    return pop;
  });
}

// chrome.label may be a language map ({en, ko}); off → {}
function pickLabel(chrome, lang, off = false) {
  if (off || !chrome) return {};
  const out = { ...chrome };
  if (isObj(out.label)) out.label = out.label[lang] ?? out.label[lang.slice(0, 2)] ?? out.label.en ?? Object.values(out.label)[0];
  return out;
}

export const slug = (s) => String(s).toLowerCase().normalize("NFKD").replace(/[^\w]+/g, "-").replace(/^-|-$/g, "") || "demo";
