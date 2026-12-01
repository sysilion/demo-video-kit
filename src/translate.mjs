// Auto translation of a storyboard: narration, captions and card text become language maps
// ({ko: …, en: …, ja: …}) with Gemini (free tier), cached per string. Placeholders, code and
// glossary terms are masked before the text leaves the machine and restored afterwards, so they
// come back untouched. `dvk translate` edits the YAML in place (comments are kept); with
// `translate: {auto: true}` the missing languages are filled in memory at build time.
import fs from "node:fs";
import path from "node:path";
import YAML from "yaml";
import { readGeminiKey } from "./shorten.mjs";
import { expandEnv } from "./storyboard.mjs";
import { hash, mkdirp } from "./util.mjs";

export class TranslateError extends Error {}

const VARIANTS = ["short", "medium", "long"];
const isObj = (v) => v && typeof v === "object" && !Array.isArray(v);
export const LANG_NAMES = { en: "English", ko: "Korean", ja: "Japanese", zh: "Chinese (Simplified)", es: "Spanish", fr: "French", de: "German", pt: "Portuguese (Brazil)",
  it: "Italian", ru: "Russian", hi: "Hindi", id: "Indonesian", vi: "Vietnamese", th: "Thai", ar: "Arabic", tr: "Turkish", nl: "Dutch", pl: "Polish" };

// --- masking --------------------------------------------------------------------------------
// glossary: ["Tasklet", …] (keep as is) | {Tasklet: {ja: "タスクレット"}, CLI: "CLI"}
export function normalizeGlossary(g) {
  const out = {};
  if (Array.isArray(g)) for (const t of g) { if (typeof t === "string") out[t] = null; else if (isObj(t)) Object.assign(out, normalizeGlossary(t)); }
  else if (isObj(g)) for (const [k, v] of Object.entries(g)) out[k] = v == null || v === true ? null : v;
  return out;
}

const TOKEN = /⟦(\d+)⟧/g;
const PROTECT = [/\{\{[^{}]*\}\}/g, /\$\{[^{}]*\}/g, /\{[\w.-]+\}/g, /`[^`]*`/g, /https?:\/\/[^\s)]+/g, /\b[\w.-]+@[\w-]+\.[\w.-]+\b/g];

// Replace placeholders ({name}, {{base}}, ${VAR}), inline code, URLs and glossary terms with ⟦n⟧ tokens.
export function mask(text, glossary = {}, to) {
  const tokens = [];
  let out = String(text);
  const put = (keep) => { tokens.push(keep); return `⟦${tokens.length - 1}⟧`; };
  for (const re of PROTECT) out = out.replace(re, (m) => put(m));
  for (const term of Object.keys(glossary).sort((a, b) => b.length - a.length)) {
    const esc = term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const re = /^\w/.test(term) && /\w$/.test(term) ? new RegExp(`(?<![\\w-])${esc}(?![\\w-])`, "g") : new RegExp(esc, "g");
    const g = glossary[term];
    const fixed = typeof g === "string" ? g : isObj(g) ? g[to] ?? g[String(to).slice(0, 2)] ?? term : term;
    out = out.replace(re, () => put(fixed));
  }
  return { masked: out, tokens };
}
export function unmask(text, tokens) {
  return String(text).replace(TOKEN, (_, i) => tokens[+i] ?? "");
}
// every token must come back exactly once
export function tokensIntact(translated, tokens) {
  const seen = [...String(translated).matchAll(TOKEN)].map((m) => +m[1]).sort((a, b) => a - b);
  return seen.length === tokens.length && seen.every((v, i) => v === i);
}
const hasWords = (s) => /\p{L}/u.test(String(s).replace(TOKEN, ""));

// --- which fields of a storyboard are text ----------------------------------------------------
export function isLangMap(v, langs) {
  if (!isObj(v)) return false;
  const k = Object.keys(v);
  return k.length > 0 && k.every((x) => langs.includes(x));
}
const containsMap = (v, langs) => isLangMap(v, langs) || (Array.isArray(v) ? v.some((x) => containsMap(x, langs)) : isObj(v) ? Object.values(v).some((x) => containsMap(x, langs)) : false);

// Paths ([key, index, …]) of every translatable value in the raw storyboard.
export function textSlots(raw) {
  const out = [];
  const add = (p, v) => { if (typeof v === "string" ? v.trim() : Array.isArray(v) || isObj(v)) out.push(p); };
  if (raw.name && raw.title) add(["title"], raw.title);   // the title names the output folder unless `name:` pins it
  if (raw.ticker) add(["ticker"], raw.ticker);
  const scene = (s, p) => {
    if (!isObj(s)) return;
    const codeLike = s.type === "code" || s.type === "terminal" || s.code || s.file || s.steps;
    for (const k of ["subtitle", "kicker", "bullets", "narration", "captions", "chapter", "text"]) if (s[k] != null && s[k] !== false && s[k] !== true) add([...p, k], s[k]);
    if (s.title != null && !codeLike) add([...p, "title"], s.title);
    const lt = (v, q) => { if (typeof v === "string") add(q, v); else if (isObj(v)) for (const k of ["title", "subtitle"]) if (v[k] != null) add([...q, k], v[k]); };
    lt(s.lowerThird, [...p, "lowerThird"]);
    (Array.isArray(s.pops) ? s.pops : []).forEach((x, i) => { if (typeof x === "string") add([...p, "pops", i], x); else if (isObj(x) && x.text != null) add([...p, "pops", i, "text"], x.text); });
    (Array.isArray(s.nodes) ? s.nodes : []).forEach((x, i) => { if (typeof x === "string") add([...p, "nodes", i], x); else if (isObj(x)) for (const k of ["label", "sub"]) if (x[k] != null) add([...p, "nodes", i, k], x[k]); });
    (Array.isArray(s.edges) ? s.edges : []).forEach((x, i) => { if (isObj(x) && x.label != null) add([...p, "edges", i, "label"], x.label); });
    (Array.isArray(s.actions) ? s.actions : []).forEach((a, i) => {
      if (!isObj(a)) return;
      if (a.type != null && (typeof a.type === "string" || isObj(a.type))) add([...p, "actions", i, "type"], a.type);
      if (a.label != null) add([...p, "actions", i, "label"], a.label);
      if (a.lowerThird) lt(a.lowerThird, [...p, "actions", i, "lowerThird"]);
    });
    if (isObj(s.fallback)) scene(s.fallback, [...p, "fallback"]);
  };
  (Array.isArray(raw.scenes) ? raw.scenes : []).forEach((s, i) => scene(s, ["scenes", i]));
  return out;
}

const getIn = (o, p) => p.reduce((v, k) => (v == null ? v : v[k]), o);
function setIn(o, p, value) {
  let cur = o;
  for (let i = 0; i < p.length - 1; i++) cur = cur[p[i]];
  cur[p[p.length - 1]] = value;
}

// The strings inside a plain (single-language) value, and the same value rebuilt from translations.
function leaves(v, out = []) {
  if (typeof v === "string") { if (v.trim()) out.push(v); }
  else if (Array.isArray(v)) v.forEach((x) => leaves(x, out));
  else if (isObj(v)) for (const [k, x] of Object.entries(v)) { if (VARIANTS.includes(k) || k === "text" || k === "caption" || k === "title" || k === "subtitle" || k === "label" || k === "sub") leaves(x, out); }
  return out;
}
function rebuild(v, T) {
  if (typeof v === "string") return v.trim() ? T(v) : v;
  if (Array.isArray(v)) return v.map((x) => rebuild(x, T));
  if (isObj(v)) {
    const o = {};
    for (const [k, x] of Object.entries(v)) {
      if (k === "say") continue;   // a pronunciation override belongs to the source language
      o[k] = VARIANTS.includes(k) || ["text", "caption", "title", "subtitle", "label", "sub"].includes(k) ? rebuild(x, T) : x;
    }
    return o;
  }
  return v;
}

/**
 * What has to be translated: [{path, kind: "add"|"wrap", source}] for each target language.
 * add:  an existing language map gets a new key        (path ends with the language)
 * wrap: a plain value becomes {from: value, to: …}
 */
export function planEdits(raw, { from, to, languages }) {
  const langs = [...new Set([...(languages || []), from, ...to])];
  const edits = [];
  const visit = (p) => {
    const v = getIn(raw, p);
    if (v == null || typeof v === "boolean" || typeof v === "number") return;
    if (isLangMap(v, langs)) {
      const source = v[from] ?? v[Object.keys(v)[0]];
      for (const t of to) if (v[t] === undefined && leaves(source).length) edits.push({ path: [...p, t], kind: "add", lang: t, source });
    } else if (containsMap(v, langs)) {
      if (Array.isArray(v)) v.forEach((_, i) => visit([...p, i]));
      else for (const k of Object.keys(v)) if (VARIANTS.includes(k) || ["text", "caption", "title", "subtitle", "label", "sub"].includes(k)) visit([...p, k]);
    } else if (leaves(v).length) edits.push({ path: p, kind: "wrap", source: v });
  };
  for (const p of textSlots(raw)) visit(p);
  return edits;
}

// --- Gemini ---------------------------------------------------------------------------------
export function translatePrompt(strings, { from, to }) {
  return `You translate text for a product demo video (voice-over narration, captions, titles on cards) from ${LANG_NAMES[from] || from} to ${LANG_NAMES[to] || to}.\n` +
    `Rules: natural spoken ${LANG_NAMES[to] || to}, about as long as the source; keep numbers; keep markdown markers (** and *) around the matching words; ` +
    `tokens like ⟦0⟧ stand for product names, placeholders and code: copy each one exactly, once, where it belongs; do not translate or drop them. ` +
    `Answer with only a JSON array of ${strings.length} strings, same order.\n\n${JSON.stringify(strings)}`;
}

async function gemini(prompt, { key, model, fetchImpl, retryDelay = 1500 }) {
  let res;
  for (let attempt = 0; ; attempt++) {   // the free tier is sometimes briefly overloaded: 5xx is retried, twice
    res = await fetchImpl(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
      method: "POST", headers: { "content-type": "application/json", "x-goog-api-key": key },
      body: JSON.stringify({ contents: [{ parts: [{ text: prompt }] }], generationConfig: { temperature: 0.2, responseMimeType: "application/json" } }),
      signal: AbortSignal.timeout(60000),
    });
    if (res.status < 500 || attempt >= 2) break;
    await new Promise((r) => setTimeout(r, retryDelay * (attempt + 1)));
  }
  if (!res.ok) throw new TranslateError(`Gemini answered HTTP ${res.status}${res.status === 429 ? " (free-tier rate limit: wait a minute and run again; finished strings are cached)" : ""}`);
  const j = await res.json();
  return JSON.parse(j.candidates?.[0]?.content?.parts?.[0]?.text ?? "null");
}

/**
 * Translate unique strings from → to. Cached per (model, languages, glossary, string).
 * @returns {Map<string,string>} plus .failed: strings left in the source language
 */
export async function translateStrings(strings, { from, to, glossary = {}, cacheDir, authFile, key, model = "gemini-2.5-flash-lite", fetchImpl = fetch, batch = 40, log = () => {}, retryDelay }) {
  const out = new Map(), todo = [];
  out.failed = []; out.cached = 0;
  const gkey = hash(glossary);
  const cfile = (s) => path.join(cacheDir, `${hash("tr1", model, from, to, gkey, s)}.json`);
  for (const s of [...new Set(strings)]) {
    if (!hasWords(mask(s, glossary, to).masked)) { out.set(s, unmask(mask(s, glossary, to).masked, mask(s, glossary, to).tokens)); continue; }
    if (cacheDir && fs.existsSync(cfile(s))) { try { out.set(s, JSON.parse(fs.readFileSync(cfile(s), "utf8")).text); out.cached++; continue; } catch {} }
    todo.push(s);
  }
  if (!todo.length) return out;
  key = key ?? readGeminiKey(authFile);
  if (!key) throw new TranslateError(`translating to ${to} needs a Gemini key (GEMINI_API_KEY, or google.key in the auth file). ` +
    `Without one, add the text by hand next to the source, e.g.  narration: { ${from}: "…", ${to}: "…" }  (${todo.length} string(s) are missing).`);
  if (cacheDir) mkdirp(cacheDir);
  const done = (s, t) => { out.set(s, t); if (cacheDir) fs.writeFileSync(cfile(s), JSON.stringify({ from, to, source: s, text: t })); };
  for (let i = 0; i < todo.length; i += batch) {
    const part = todo.slice(i, i + batch);
    const masked = part.map((s) => mask(s, glossary, to));
    let ans = null;
    try { ans = await gemini(translatePrompt(masked.map((m) => m.masked), { from, to }), { key, model, fetchImpl, retryDelay }); }
    catch (e) { if (e instanceof TranslateError) throw e; log(`   ! translation batch failed (${e.message}); retrying line by line`); }
    for (let k = 0; k < part.length; k++) {
      let t = Array.isArray(ans) && ans.length === part.length && typeof ans[k] === "string" ? ans[k].trim() : null;
      if (!t || !tokensIntact(t, masked[k].tokens)) {   // one more try, alone
        try { const one = await gemini(translatePrompt([masked[k].masked], { from, to }), { key, model, fetchImpl, retryDelay }); t = Array.isArray(one) && typeof one[0] === "string" ? one[0].trim() : null; } catch (e) { if (e instanceof TranslateError) throw e; t = null; }
      }
      if (t && tokensIntact(t, masked[k].tokens)) done(part[k], unmask(t, masked[k].tokens));
      else { out.failed.push(part[k]); out.set(part[k], part[k]); log(`   ! kept in ${from} (a placeholder was lost in translation): "${part[k].slice(0, 60)}"`); }
    }
  }
  return out;
}

// --- storyboard level -----------------------------------------------------------------------
async function resolveEdits(raw, { from, to, languages, glossary, ...opts }) {
  const edits = planEdits(raw, { from, to, languages });
  const tables = {};
  for (const t of to) {
    const strings = edits.filter((e) => e.kind === "wrap" || e.lang === t).flatMap((e) => leaves(e.source));
    tables[t] = await translateStrings(strings, { from, to: t, glossary, ...opts });
  }
  const out = [];
  for (const e of edits) {
    if (e.kind === "add") { out.push({ path: e.path, value: rebuild(e.source, (s) => tables[e.lang].get(s) ?? s) }); continue; }
    const value = { [from]: e.source };
    let changed = false;
    for (const t of to) { value[t] = rebuild(e.source, (s) => tables[t].get(s) ?? s); if (JSON.stringify(value[t]) !== JSON.stringify(e.source)) changed = true; }
    if (changed) out.push({ path: e.path, value });   // text that reads the same in every language stays plain
  }
  const stats = Object.fromEntries(to.map((t) => [t, { strings: tables[t].size, cached: tables[t].cached, failed: tables[t].failed.length }]));
  return { edits: out, stats };
}

export const translateConfig = (raw) => {
  const t = isObj(raw.translate) ? raw.translate : {};
  return { auto: !!(raw.auto ?? t.auto), fit: t.fit !== false, glossary: normalizeGlossary(t.glossary ?? raw.glossary), model: t.model, to: t.to };
};

/** `dvk translate`: fill in the target languages and rewrite the YAML in place, keeping comments. */
export async function translateFile(file, { to, glossary, write = true, log = console.log, ...opts } = {}) {
  const abs = path.resolve(file);
  if (abs.endsWith(".json")) throw new TranslateError("dvk translate edits YAML storyboards; convert the JSON file first");
  const doc = YAML.parseDocument(fs.readFileSync(abs, "utf8"));
  const raw = doc.toJS();
  const cfg = translateConfig(raw);
  const from = raw.lang || raw.languages?.[0] || "en";
  to = (to?.length ? to : cfg.to || (raw.languages || []).filter((l) => l !== from)).filter((l) => l !== from);
  if (!to.length) throw new TranslateError("no target language: dvk translate --to en,ja  (or list them in `languages:`)");
  const { edits, stats } = await resolveEdits(raw, { from, to, languages: raw.languages, glossary: { ...cfg.glossary, ...normalizeGlossary(glossary) }, model: cfg.model || undefined,
    cacheDir: path.join(path.dirname(abs), ".dvk-cache", "translate"), log, ...opts });
  for (const e of edits) doc.setIn(e.path, doc.createNode(e.value));
  const languages = [...new Set([...(raw.languages || [from]), ...to])];
  if (!raw.lang) doc.set("lang", from);
  doc.set("languages", doc.createNode(languages));
  const seq = doc.get("languages", true);
  if (seq) seq.flow = true;
  if (write && edits.length) fs.writeFileSync(abs, doc.toString({ lineWidth: 0 }));
  for (const t of to) log(`  ${t}: ${stats[t].strings} string(s), ${stats[t].cached} from cache${stats[t].failed ? `, ${stats[t].failed} kept in ${from}` : ""}`);
  return { file: abs, from, to, languages, edits: edits.length, stats, text: doc.toString({ lineWidth: 0 }) };
}

/** `translate: {auto: true}`: the raw storyboard with the missing texts of `to` filled in (nothing is written). */
export async function autoTranslate(file, { to, log = () => {}, ...opts } = {}) {
  const abs = path.resolve(file);
  const text = expandEnv(fs.readFileSync(abs, "utf8"));
  const raw = abs.endsWith(".json") ? JSON.parse(text) : YAML.parse(text);
  const cfg = translateConfig(raw);
  const from = raw.lang || raw.languages?.[0] || "en";
  const want = (to || raw.languages || []).filter((l) => l !== from);
  if (!cfg.auto || !want.length) return null;
  const { edits, stats } = await resolveEdits(raw, { from, to: want, languages: raw.languages, glossary: cfg.glossary, model: cfg.model || undefined,
    cacheDir: path.join(path.dirname(abs), ".dvk-cache", "translate"), log, ...opts });
  for (const e of edits) setIn(raw, e.path, e.value);
  raw.languages = [...new Set([...(raw.languages || [from]), ...want])];
  raw.lang = from;
  return { raw, stats, edits: edits.length };
}
