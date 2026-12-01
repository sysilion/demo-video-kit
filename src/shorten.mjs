// Auto-generated short narration variants (opt-in). Line count is always preserved so
// `cue: n` references in actions keep working.
//   simple: deterministic trimming (first sentence, drop asides and trailing clauses)
//   llm:    Gemini (free tier) rewrite, cached; falls back to simple on any failure
import fs from "node:fs";
import path from "node:path";
import { GEMINI_MODEL, geminiAnswer, geminiRequest, readGeminiKey } from "./gemini.mjs";
import { splitSentences } from "./timing.mjs";
import { hash, mkdirp } from "./util.mjs";

const FILLERS = /^(so|now|then|and|also|plus|well|okay|ok|here|next|first|finally|of course|in fact|basically)[,\s]+/i;
const KO_FILLERS = /^(그리고|이제|자|그럼|또한|먼저|마지막으로|사실)\s*,?\s*/;

export function shortenLine(text) {
  let t = String(text).trim();
  const sents = splitSentences(t);
  if (sents.length > 1) t = sents[0];
  t = t.replace(/\s*\([^)]*\)/g, "").replace(/\s+—[^—]*—/g, "");
  for (let prev = null; prev !== t;) { prev = t; t = t.replace(FILLERS, "").replace(KO_FILLERS, ""); }
  const words = t.split(/\s+/);
  if (words.length > 10) {
    // cut a trailing ", and/which/so ..." clause when the head can stand alone
    const m = /^(.{12,}?)(,\s+(and|which|so|but|while|where|with)\b.*|,\s+[^,]+)$/i.exec(t);
    if (m && m[1].split(/\s+/).length >= Math.ceil(words.length * 0.45)) t = m[1].replace(/[,;:]$/, "");
  }
  t = t.charAt(0).toUpperCase() + t.slice(1);
  if (!/[.!?。！？…]$/.test(t)) t += /[가-힣]$/.test(t) ? "." : ".";
  return t.length < String(text).trim().length ? t : String(text).trim();
}

export const shortenSimple = (lines) => lines.map((l) => {
  const text = shortenLine(l.text);
  return { text, say: text === l.text ? l.say : shortenLine(l.say), caption: l.caption == null ? null : text };
});

export { readGeminiKey };   // its home is gemini.mjs; kept here for existing importers

async function geminiShorten(lines, lang, key, model) {
  const prompt = `You edit voice-over narration for a product demo video. Rewrite each line to be about 40-60% shorter, ` +
    `keeping the same language (${lang}), meaning, product names and numbers. Keep the same number of lines, in order. ` +
    `Answer with only a JSON array of strings.\n\n${JSON.stringify(lines.map((l) => l.text))}`;
  const res = await geminiRequest(prompt, { key, model });
  if (!res.ok) throw new Error(`gemini HTTP ${res.status}`);
  const out = await geminiAnswer(res);
  if (!Array.isArray(out) || out.length !== lines.length || out.some((x) => typeof x !== "string" || !x.trim())) throw new Error("gemini: bad shape");
  return out.map((t) => t.trim());
}

// Adds `short` (and keeps medium) to scenes that have no variants. Mutates scenes.
export async function addShortVariants(scenes, { mode = "simple", lang = "en", cacheDir, authFile, model = GEMINI_MODEL, log = () => {}, pronounce = (t) => t } = {}) {
  const key = mode === "llm" ? readGeminiKey(authFile) : null;
  if (mode === "llm" && !key) log("   ! no Gemini key found (google.key in auth file or GEMINI_API_KEY); using simple shortening");
  for (const s of scenes) {
    if (s.variants || !s.lines.length) continue;
    let short;
    if (key) {
      const c = path.join(mkdirp(cacheDir), `${hash(model, lang, s.lines.map((l) => l.text))}.json`);
      try {
        const texts = fs.existsSync(c) ? JSON.parse(fs.readFileSync(c, "utf8")) : await geminiShorten(s.lines, lang, key, model);
        fs.writeFileSync(c, JSON.stringify(texts));
        short = texts.map((t, i) => ({ text: t, say: pronounce(t, s), caption: s.lines[i].caption == null ? null : t }));
      } catch (e) { log(`   ! ${s.id}: LLM shortening failed (${e.message}); using simple`); }
    }
    short ||= shortenSimple(s.lines);
    if (short.some((l, i) => l.text !== s.lines[i].text)) s.variants = { short, medium: s.lines };
  }
}
