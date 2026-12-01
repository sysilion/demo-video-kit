// Caption text helpers: CJK-aware wrapping and SRT/VTT writers.
import { round3 } from "./util.mjs";

// Display width: CJK, Hangul and full-width forms count as 2 columns.
export function charWidth(ch) {
  const c = ch.codePointAt(0);
  if ((c >= 0x1100 && c <= 0x115f) || (c >= 0x2e80 && c <= 0xa4cf) || (c >= 0xac00 && c <= 0xd7a3) ||
      (c >= 0xf900 && c <= 0xfaff) || (c >= 0xfe30 && c <= 0xfe4f) || (c >= 0xff00 && c <= 0xff60) ||
      (c >= 0xffe0 && c <= 0xffe6) || (c >= 0x1f300 && c <= 0x1faff)) return 2;
  return 1;
}
export const textWidth = (s) => [...s].reduce((w, ch) => w + charWidth(ch), 0);

// Greedy word wrap on spaces (Korean uses spaces between words too); words longer than
// the limit (e.g. Chinese/Japanese with no spaces) are broken by character.
// Then balance: if it wraps to 2 lines, move the break so both lines are similar.
export function wrap(text, maxCols = 42, maxLines = 2) {
  const words = String(text).trim().split(/\s+/).filter(Boolean);
  const lines = [];
  let cur = "";
  const push = () => { if (cur) lines.push(cur); cur = ""; };
  for (let w of words) {
    while (textWidth(w) > maxCols) {
      push();
      let head = "";
      for (const ch of w) { if (textWidth(head + ch) > maxCols) break; head += ch; }
      lines.push(head);
      w = w.slice(head.length);
    }
    const cand = cur ? cur + " " + w : w;
    if (textWidth(cand) > maxCols) { push(); cur = w; } else cur = cand;
  }
  push();
  if (lines.length === 2) return balance(words, maxCols) || lines;
  if (lines.length > maxLines) {
    // too long for one caption: caller should split; keep it readable anyway
    return lines;
  }
  return lines;
}

function balance(words, maxCols) {
  let best = null;
  for (let i = 1; i < words.length; i++) {
    const a = words.slice(0, i).join(" "), b = words.slice(i).join(" ");
    const wa = textWidth(a), wb = textWidth(b);
    if (wa > maxCols || wb > maxCols) continue;
    const score = Math.abs(wa - wb) + (wa < wb ? 0 : 0.5); // prefer a slightly longer bottom line
    if (!best || score < best.score) best = { score, lines: [a, b] };
  }
  return best?.lines;
}

// Split a caption that would need more than maxLines into time-proportional chunks.
export function chunkCue(cue, maxCols = 42, maxLines = 2) {
  const lines = wrap(cue.text, maxCols, maxLines);
  if (lines.length <= maxLines) return [{ ...cue, lines }];
  const groups = [];
  for (let i = 0; i < lines.length; i += maxLines) groups.push(lines.slice(i, i + maxLines));
  const total = groups.reduce((n, g) => n + textWidth(g.join(" ")), 0);
  let t = cue.start;
  return groups.map((g, i) => {
    const d = (cue.end - cue.start) * textWidth(g.join(" ")) / total;
    const out = { ...cue, text: g.join(" "), lines: g, start: t, end: i === groups.length - 1 ? cue.end : t + d };
    t += d;
    return out;
  });
}

const ts = (s, sep) => {
  const ms = Math.round(Math.max(0, s) * 1000);
  const h = Math.floor(ms / 3600000), m = Math.floor(ms / 60000) % 60, sec = Math.floor(ms / 1000) % 60;
  const p = (n, w = 2) => String(n).padStart(w, "0");
  return `${p(h)}:${p(m)}:${p(sec)}${sep}${p(ms % 1000, 3)}`;
};

export function toSRT(cues) {
  return cues.map((c, i) => `${i + 1}\n${ts(c.start, ",")} --> ${ts(c.end, ",")}\n${c.lines.join("\n")}\n`).join("\n");
}

export function toVTT(cues) {
  return "WEBVTT\n\n" + cues.map((c) => `${ts(c.start, ".")} --> ${ts(c.end, ".")}\n${c.lines.join("\n")}\n`).join("\n");
}

// --- word-level timing (karaoke captions) -------------------------------------------------

const CJK_NOSPACE = /[぀-ヿ㐀-鿿豈-﫿]/;   // kana + han (Korean uses spaces)
const speakable = (s) => [...String(s)].filter((ch) => /[\p{L}\p{N}]/u.test(ch));
// How long a piece takes to say, relatively: letters and digits count, punctuation does not.
export const wordWeight = (s) => speakable(s).reduce((n, ch) => n + (charWidth(ch) === 2 ? 2 : 1), 0) || 0.5;

// One caption line -> pieces [{text, glue}] (glue = what separates it from the next piece).
// Space-separated scripts split on spaces; Japanese/Chinese runs are segmented into words so
// a highlight never lands on half a line. Punctuation stays attached to the word before it.
export function tokenize(line, lang = "en") {
  const out = [];
  const words = String(line).trim().split(/\s+/).filter(Boolean);
  words.forEach((w, i) => {
    const last = i === words.length - 1;
    if (!CJK_NOSPACE.test(w) || typeof Intl?.Segmenter !== "function") { out.push({ text: w, glue: last ? "" : " " }); return; }
    const seg = [...new Intl.Segmenter(lang, { granularity: "word" }).segment(w)];
    const parts = [];
    for (const s of seg) {
      if (s.isWordLike || !parts.length) parts.push(s.segment); else parts[parts.length - 1] += s.segment;
    }
    parts.forEach((p, k) => out.push({ text: p, glue: k === parts.length - 1 ? (last ? "" : " ") : "" }));
  });
  return out;
}

// Spread `pieces` (strings) over a line that lasts `dur` seconds. With `tts` word boundaries
// ([{text, start, end}] from the voice), time is warped through them: a piece's position in the
// line, measured in spoken characters, is looked up in the real word timings. That keeps pauses
// where the voice paused even when captions and spoken text are tokenized differently
// (pronunciation overrides, CJK segmentation). Without `tts` the estimate is proportional.
export function timeWords(pieces, dur, tts) {
  const w = pieces.map(wordWeight);
  const total = w.reduce((a, b) => a + b, 0) || 1;
  const ref = (tts && tts.length ? tts : [{ text: pieces.join(""), start: 0, end: dur }])
    .map((t) => ({ start: Math.max(0, Math.min(dur, t.start)), end: Math.max(0, Math.min(dur, t.end)), w: wordWeight(t.text) }));
  const rTotal = ref.reduce((a, b) => a + b.w, 0) || 1;
  const cum = [0];
  for (const r of ref) cum.push(cum[cum.length - 1] + r.w / rTotal);
  const at = (f, end) => {
    let k = 0;
    // start of a piece takes the word that begins at f; end of a piece the word that finishes there
    while (k < ref.length - 1 && (end ? cum[k + 1] < f - 1e-9 : cum[k + 1] <= f + 1e-9)) k++;
    const span = cum[k + 1] - cum[k] || 1;
    return ref[k].start + Math.min(1, Math.max(0, (f - cum[k]) / span)) * (ref[k].end - ref[k].start);
  };
  let acc = 0;
  const out = pieces.map((text, i) => {
    const f0 = acc / total; acc += w[i];
    return { text, start: round3(at(f0, false)), end: round3(at(acc / total, true)) };
  });
  // monotonic, no zero-length words
  out.forEach((o, i) => {
    if (i && o.start < out[i - 1].start) o.start = out[i - 1].start;
    if (o.end < o.start + 0.04) o.end = round3(Math.min(dur, o.start + 0.04));
  });
  return out;
}

// A narration cue {text, start, end, words?: tts boundaries relative to the line} ->
// caption chunks of at most maxLines lines, each with timed words:
//   [{...cue, text, lines, start, end, words: [{text, glue, line, start, end}]}]  (absolute times)
// Chunks change on a word boundary rather than at a proportional guess.
export function wordCues(cue, maxCols = 42, maxLines = 2, { lang = "en" } = {}) {
  const lines = wrap(cue.text, maxCols, maxLines);
  const toks = lines.flatMap((l, li) => tokenize(l, lang).map((t, k, a) => ({ ...t, line: li, glue: k === a.length - 1 ? "" : t.glue })));
  if (!toks.length) return [];
  const timed = timeWords(toks.map((t) => t.text), Math.max(0.05, cue.end - cue.start), cue.words);
  const words = toks.map((t, i) => ({ ...t, start: round3(cue.start + timed[i].start), end: round3(cue.start + timed[i].end) }));
  const out = [];
  for (let i = 0; i < lines.length; i += maxLines) {
    const ws = words.filter((w) => w.line >= i && w.line < i + maxLines).map((w) => ({ ...w, line: w.line - i }));
    out.push({ ...cue, text: lines.slice(i, i + maxLines).join(" "), lines: lines.slice(i, i + maxLines), words: ws });
  }
  out.forEach((c, i) => {
    c.start = i === 0 ? cue.start : c.words[0].start;
    c.end = i === out.length - 1 ? cue.end : out[i + 1].words[0].start;
  });
  return out;
}

// Pop mode for shorts: 1–3 words on screen at a time. Groups never cross a line's own
// punctuation pause and stay inside maxCols.
export function popCues(cue, max = 2, maxCols = 18, { lang = "en" } = {}) {
  max = Math.min(3, Math.max(1, Math.round(max)));
  const all = wordCues(cue, 10000, 1, { lang });
  if (!all.length) return [];
  const words = all[0].words;
  const groups = [];
  let cur = [];
  const flush = () => { if (cur.length) groups.push(cur); cur = []; };
  for (const w of words) {
    const text = cur.map((x) => x.text + x.glue).join("") + w.text;
    if (cur.length >= max || (cur.length && textWidth(text) > maxCols)) flush();
    cur.push(w);
    if (/[.!?…。！？,，、:;]$/.test(w.text)) flush();
  }
  flush();
  return groups.map((g, i) => {
    const ws = g.map((w, k) => ({ ...w, line: 0, glue: k === g.length - 1 ? "" : w.glue || " " }));
    const text = ws.map((w) => w.text + w.glue).join("");
    return { ...cue, text, lines: [text], words: ws, start: i === 0 ? cue.start : g[0].start,
      end: i === groups.length - 1 ? cue.end : groups[i + 1][0].start };
  });
}

// captions.words: false | true | "highlight" | "pop" | {mode, max, color, background, dim, scale}
export function wordsConfig(v) {
  if (!v || v === "off" || v === "plain") return null;
  const o = typeof v === "object" ? { ...v } : { mode: v === true ? "highlight" : String(v) };
  if (o.mode === false || o.mode === "off") return null;
  o.mode = o.mode === "pop" ? "pop" : "highlight";
  if (o.mode === "pop") o.max = Math.min(3, Math.max(1, Math.round(o.max ?? 2)));
  return o;
}

// WebVTT with inline word timestamps (karaoke cues): players that understand them highlight
// word by word, the rest show the whole line.
export function toWordVTT(cues) {
  return "WEBVTT\n\n" + cues.map((c) => {
    const lines = [];
    c.words.forEach((w, i) => {
      const stamp = i === 0 || w.start <= c.start ? "" : `<${ts(w.start, ".")}>`;
      lines[w.line] = (lines[w.line] ?? "") + `${stamp}<c>${esc(w.text)}</c>${w.glue}`;
    });
    return `${ts(c.start, ".")} --> ${ts(c.end, ".")}\n${lines.map((l) => (l ?? "").trimEnd()).join("\n")}\n`;
  }).join("\n");
}
const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
