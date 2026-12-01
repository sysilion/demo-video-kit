// Use your own voice: a recording per narration line, or one long take that is aligned to the
// script. The take is transcribed with word timestamps (whisper), the script is aligned to the
// transcript character by character (forced alignment, tolerant of misheard words), and the take
// is cut into lines, lightly denoised and levelled. Those lines then drive timing and captions
// exactly like synthesized ones; lines that were not found fall back to TTS.
import fs from "node:fs";
import path from "node:path";
import { transcribe, ASR_HINT } from "./asr.mjs";
import { hash, mkdirp, probeDuration, round3, run } from "./util.mjs";

export const letters = (s) => [...String(s).toLowerCase().normalize("NFKC")].filter((ch) => /[\p{L}\p{N}]/u.test(ch));

/**
 * Forced alignment of script lines to a word-timed transcript.
 * Character-level global alignment (free ends on the transcript side), so "Tasklet" still lines up
 * with a misheard "Task Lit", and speech that is not in the script (asides, retakes) is skipped.
 * @returns per line: {start, end, coverage, first, last} (word indices) or null when the line was not said
 */
export function alignLines(lines, words, { minCoverage = 0.6 } = {}) {
  const ref = [], refLine = [];
  lines.forEach((l, i) => { for (const ch of letters(l)) { ref.push(ch); refLine.push(i); } });
  const hyp = [], hypWord = [];
  words.forEach((w, i) => { for (const ch of letters(w.text)) { hyp.push(ch); hypWord.push(i); } });
  const N = ref.length, M = hyp.length;
  if (!N || !M) return lines.map(() => null);
  if (N * M > 60e6) throw new Error(`recording too long to align in one piece (${N}×${M} characters): give each scene its own take`);
  const W = M + 1, MATCH = 2, MIS = -1, GAP = -1;
  const sc = new Int32Array((N + 1) * W), bt = new Uint8Array((N + 1) * W);   // bt: 1 diag, 2 up (skip ref), 3 left (skip hyp)
  for (let i = 1; i <= N; i++) { sc[i * W] = i * GAP; bt[i * W] = 2; }
  for (let j = 1; j <= M; j++) bt[j] = 3;                                      // leading transcript is free
  for (let i = 1; i <= N; i++) {
    for (let j = 1; j <= M; j++) {
      const d = sc[(i - 1) * W + j - 1] + (ref[i - 1] === hyp[j - 1] ? MATCH : MIS);
      const u = sc[(i - 1) * W + j] + GAP;
      const l = sc[i * W + j - 1] + (i === N ? 0 : GAP);                       // trailing transcript is free
      if (d >= u && d >= l) { sc[i * W + j] = d; bt[i * W + j] = 1; } else if (u >= l) { sc[i * W + j] = u; bt[i * W + j] = 2; } else { sc[i * W + j] = l; bt[i * W + j] = 3; }
    }
  }
  const hit = lines.map(() => ({ n: 0, first: Infinity, last: -1 }));
  for (let i = N, j = M; i > 0 || j > 0;) {
    const b = bt[i * W + j];
    if (b === 1) { if (ref[i - 1] === hyp[j - 1]) { const h = hit[refLine[i - 1]], w = hypWord[j - 1]; h.n++; h.first = Math.min(h.first, w); h.last = Math.max(h.last, w); } i--; j--; }
    else if (b === 2) i--; else j--;
  }
  const total = lines.map((l) => letters(l).length);
  return hit.map((h, i) => {
    const coverage = total[i] ? h.n / total[i] : 0;
    if (h.last < 0 || coverage < minCoverage) return null;
    return { start: words[h.first].start, end: words[h.last].end, coverage: round3(coverage), first: h.first, last: h.last };
  });
}

// Cut points with a little air around each line, never reaching into a neighbour.
export function lineSpans(aligned, total, { pre = 0.08, post = 0.14 } = {}) {
  const got = aligned.map((a, i) => (a ? { ...a, i } : null)).filter(Boolean).sort((a, b) => a.start - b.start);
  const out = aligned.map(() => null);
  got.forEach((a, k) => {
    const prev = got[k - 1], next = got[k + 1];
    const start = Math.max(0, a.start - pre, prev ? (prev.end + a.start) / 2 : 0);
    const end = Math.min(total, a.end + post, next ? (a.end + next.start) / 2 : total);
    out[a.i] = { ...a, cutStart: round3(start), cutEnd: round3(Math.max(end, start + 0.05)) };
  });
  return out;
}

// Light clean-up: rumble filter, gentle spectral denoise, loudness to a common level, silence trimmed at both ends.
export const cleanFilter = ({ denoise = true, normalize = true } = {}) => ["highpass=f=70",
  ...(denoise ? ["afftdn=nr=10:nf=-45"] : []), ...(normalize ? ["loudnorm=I=-18:TP=-2:LRA=11"] : []),
  "silenceremove=start_periods=1:start_threshold=-45dB:start_silence=0.04", "areverse", "silenceremove=start_periods=1:start_threshold=-45dB:start_silence=0.08", "areverse"].join(",");

const fp = (f) => { const st = fs.statSync(f); return [path.resolve(f), st.size, Math.round(st.mtimeMs)]; };

// Cut [start, end] out of a recording (or take the whole file) and clean it. Returns {wav, duration, lead}:
// `lead` is how much silence the trim removed at the front (word times shift by it).
export async function cutLine(src, { start = null, end = null, cacheDir, denoise, normalize } = {}) {
  const key = hash("voice2", fp(src), start, end, denoise ?? true, normalize ?? true);
  const wav = path.join(mkdirp(cacheDir), `${key}.wav`), meta = path.join(cacheDir, `${key}.json`);
  if (fs.existsSync(wav) && fs.existsSync(meta)) return JSON.parse(fs.readFileSync(meta, "utf8"));
  const seek = start != null ? ["-ss", start.toFixed(3), "-t", (end - start).toFixed(3)] : [];
  const head = path.join(cacheDir, `${key}.head.wav`);
  const f = cleanFilter({ denoise, normalize });
  await run("ffmpeg", ["-y", "-v", "error", ...seek, "-i", src, "-af", f, "-ar", "48000", "-ac", "1", wav]);
  // same chain without the tail trim: the difference in length is what the front trim removed
  await run("ffmpeg", ["-y", "-v", "error", ...seek, "-i", src, "-af", f.split(",areverse")[0], "-ar", "48000", "-ac", "1", head]);
  const rawLen = start != null ? end - start : probeDuration(src);
  const out = { wav, duration: probeDuration(wav), lead: round3(Math.max(0, rawLen - probeDuration(head))) };
  fs.rmSync(head, { force: true });
  fs.writeFileSync(meta, JSON.stringify(out));
  return out;
}

// Word boundaries of one line, relative to its cleaned wav.
export const lineWords = (words, a, cut) => words.slice(a.first, a.last + 1).map((w) => ({ text: w.text,
  start: round3(Math.min(cut.duration, Math.max(0, w.start - a.cutStart - cut.lead))), end: round3(Math.min(cut.duration, Math.max(0, w.end - a.cutStart - cut.lead))) }));

// The planner may ask for a slightly faster or slower read: time-stretch without changing the pitch.
export async function atRate(line, rate, cacheDir) {
  if (!rate || Math.abs(rate - 1) < 0.015) return line;
  const r = Math.min(1.5, Math.max(0.7, rate));
  const wav = line.wav.replace(/\.wav$/, `.x${r.toFixed(3)}.wav`);
  if (!fs.existsSync(wav)) await run("ffmpeg", ["-y", "-v", "error", "-i", line.wav, "-af", `atempo=${r.toFixed(4)}`, "-ar", "48000", "-ac", "1", wav]);
  void cacheDir;
  return { wav, duration: probeDuration(wav), words: line.words?.map((w) => ({ text: w.text, start: round3(w.start / r), end: round3(w.end / r) })) ?? null, recorded: true };
}

export const lineKey = (sceneId, text) => `${sceneId}\u0000${String(text).replace(/\s+/g, " ").trim()}`;

/**
 * Everything recorded for a storyboard: Map(lineKey → {wav, duration, words, recorded: true}).
 * sb.recording: {take, denoise, normalize}; scene.recording: {take} | {lines: [file|null]}.
 * @param deps.transcribe for tests
 */
export async function prepareRecorded(sb, scenes, { cacheDir = path.join(sb.baseDir, ".dvk-cache", "voice"), log = () => {}, deps = {} } = {}) {
  const out = new Map();
  const tr = deps.transcribe || transcribe;
  const opts = { denoise: sb.recording?.denoise, normalize: sb.recording?.normalize };
  const linesOf = (s) => [...new Set([...(s.lines || []), ...Object.values(s.variants || {}).flat()].map((l) => l.text))];
  let missing = 0, found = 0;
  const fromTake = async (take, group, what) => {
    if (!fs.existsSync(take)) { log(`   ! recorded voice: ${take} not found; ${what} uses the TTS voice`); return; }
    const t = await tr(take, { lang: sb.lang, cacheDir: path.join(sb.baseDir, ".dvk-cache", "asr"), prompt: group.flatMap((g) => g.lines).join(" ").slice(0, 800) });
    if (!t) { log(`   ! recorded voice: no speech recognition available to align ${path.basename(take)}; ${what} uses the TTS voice. To fix: ${ASR_HINT}`); return; }
    // the chosen lines of every scene, in order: that is what was read. Other variants are looked up afterwards.
    const flat = group.flatMap((g) => g.scene.lines.map((l) => ({ id: g.scene.id, text: l.text })));
    const spans = lineSpans(alignLines(flat.map((x) => x.text), t.words, { minCoverage: sb.recording?.minCoverage ?? 0.6 }), probeDuration(take));
    for (let i = 0; i < flat.length; i++) {
      const a = spans[i];
      if (!a) { missing++; log(`   ! recorded voice: "${flat[i].text.slice(0, 50)}" was not found in ${path.basename(take)}; using TTS for it`); continue; }
      const cut = await cutLine(take, { start: a.cutStart, end: a.cutEnd, cacheDir, ...opts });
      out.set(lineKey(flat[i].id, flat[i].text), { wav: cut.wav, duration: cut.duration, words: lineWords(t.words, a, cut), recorded: true, coverage: a.coverage });
      found++;
    }
  };
  const perScene = scenes.filter((s) => s.recording);
  for (const s of perScene) {
    if (s.recording.take) { await fromTake(s.recording.take, [{ scene: s, lines: linesOf(s) }], `scene ${s.id}`); continue; }
    for (let i = 0; i < s.lines.length; i++) {
      const f = s.recording.lines?.[i];
      if (!f || !fs.existsSync(f)) { missing++; if (f) log(`   ! recorded voice: ${f} not found; using TTS for line ${i + 1} of ${s.id}`); continue; }
      const cut = await cutLine(f, { cacheDir, ...opts });
      let words = null;
      try { const t = await tr(f, { lang: sb.lang, cacheDir: path.join(sb.baseDir, ".dvk-cache", "asr"), prompt: s.lines[i].text }); if (t?.words?.length) words = t.words.map((w) => ({ text: w.text, start: round3(Math.max(0, w.start - cut.lead)), end: round3(Math.min(cut.duration, Math.max(0, w.end - cut.lead))) })); } catch {}
      out.set(lineKey(s.id, s.lines[i].text), { wav: cut.wav, duration: cut.duration, words, recorded: true });
      found++;
    }
  }
  const rest = scenes.filter((s) => !s.recording && s.voiceMode !== "tts" && s.lines.length);
  if (sb.recording?.take && rest.length) await fromTake(sb.recording.take, rest.map((s) => ({ scene: s, lines: linesOf(s) })), "the storyboard");
  out.stats = { found, missing };
  return out;
}
