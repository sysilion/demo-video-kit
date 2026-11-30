// Caption text helpers: CJK-aware wrapping and SRT/VTT writers.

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
