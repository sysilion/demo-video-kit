// Clean up a human screen recording: transcribe it (whisper), then propose cuts for filler
// words, retakes (a sentence started again or repeated: the last take stays), long pauses and
// idle stretches (nothing moves, nothing is said). The proposal is an editable cut list (JSON)
// and an OTIO timeline over the original file; the render applies it, burns captions from the
// transcript and can zoom in where the on-screen activity is.
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { pathToFileURL } from "node:url";
import { ASR_HINT, normalizeWords, transcribe } from "./asr.mjs";
import { parseFreezeSpans, subtract, union } from "./idle.mjs";
import { chunkCue, toSRT, wrap } from "./captions.mjs";
import { filterScriptArgs, fmtClock, mkdirp, run, sh } from "./util.mjs";

const r3 = (x) => Math.round(x * 1000) / 1000;
export const CLEAN_DEFAULTS = { maxPause: 1.2, keepPause: 0.4, utterancePause: 0.7, idleMin: 2, activeMin: 4, activeSpeed: 4, edge: 0.3, fillers: true, retakes: true, pauses: true };

export const FILLERS = {
  en: ["um", "uh", "uhm", "umm", "er", "erm", "ah", "hmm", "mm", "mhm", "you know", "i mean"],
  ko: ["음", "어", "으", "아", "그", "저", "저기", "뭐랄까", "그니까", "그러니까"],
  ja: ["えー", "えーと", "えっと", "あの", "あのー", "その", "まあ", "うーん"],
};
const norm = (s) => String(s).toLowerCase().normalize("NFKC").replace(/[^\p{L}\p{N}' ]/gu, "").trim();

// --- transcript analysis --------------------------------------------------------------------
export function findFillers(words, lang = "en", extra = []) {
  const set = new Set([...(FILLERS[String(lang).slice(0, 2)] || FILLERS.en), ...extra].map(norm));
  const out = [];
  for (let i = 0; i < words.length; i++) {
    const two = i < words.length - 1 ? `${norm(words[i].text)} ${norm(words[i + 1].text)}` : null;
    let n = 0;
    if (two && set.has(two)) n = 2; else if (set.has(norm(words[i].text))) n = 1;
    if (!n) continue;
    out.push({ first: i, last: i + n - 1, text: words.slice(i, i + n).map((w) => w.text).join(" ") });
    i += n - 1;
  }
  return out;
}

// Runs of words split at sentence ends and at pauses.
export function utterances(words, { pause = CLEAN_DEFAULTS.utterancePause, skip = new Set() } = {}) {
  const out = [];
  let cur = null;
  words.forEach((w, i) => {
    if (skip.has(i)) return;
    if (cur && (w.start - words[cur.last].end >= pause || /[.!?。！？]$/.test(words[cur.last].text))) { out.push(cur); cur = null; }
    if (!cur) cur = { first: i, last: i, idx: [] };
    cur.last = i; cur.idx.push(i);
  });
  if (cur) out.push(cur);
  return out.map((u) => ({ ...u, start: words[u.first].start, end: words[u.last].end, text: u.idx.map((i) => words[i].text).join(" "),
    tokens: u.idx.map((i) => norm(words[i].text)).filter(Boolean), complete: /[.!?。！？]$/.test(words[u.last].text) }));
}

const close = (a, b) => a === b || (a.length >= 4 && b.length >= 4 && lev(a, b) <= 1);
function lev(a, b) {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...new Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
  return d[a.length][b.length];
}

// A is a retake of B (the next utterance) when B starts the same way (a restart), when A was
// abandoned mid-sentence and B picks up with the same word, or when both say nearly the same thing.
export function isRetake(a, b) {
  let same = 0;
  while (same < a.tokens.length && same < b.tokens.length && close(a.tokens[same], b.tokens[same])) same++;
  const short = Math.min(a.tokens.length, b.tokens.length);
  if (same >= 2 && (same >= Math.ceil(short * 0.6) || !a.complete)) return "restart";
  if (!a.complete && a.tokens.length <= 5 && same >= 1 && b.tokens.length >= a.tokens.length) return "abandoned";
  const A = new Set(a.tokens), B = new Set(b.tokens);
  const inter = [...A].filter((t) => B.has(t)).length;
  if (A.size >= 3 && inter / new Set([...A, ...B]).size >= 0.8) return "repeat";
  return null;
}
export function findRetakes(utts) {
  const out = [];
  for (let i = 0; i < utts.length - 1; i++) { const why = isRetake(utts[i], utts[i + 1]); if (why) out.push({ ...utts[i], why }); }
  return out;
}

/**
 * The proposed cut list.
 * @param words [{text,start,end}] (may be empty: then only idle stretches are found)
 * @param frozen [{start,end}] spans where the picture does not move
 * @returns [{start, end, action: "cut"|"speed", speed?, reason, text?}] sorted, non-overlapping
 */
export function proposeCuts({ words = [], duration, frozen = [], lang = "en", opts = {} }) {
  const o = { ...CLEAN_DEFAULTS, ...opts };
  const cuts = [];
  const gone = new Set();
  const span = (first, last) => {   // remove words first..last, and the short breath that ties them to a neighbour (long silences are the pause rule's job)
    const prev = words[first - 1], next = words[last + 1], a = words[first].start, b = words[last].end;
    return { start: r3(prev && a - prev.end < 0.5 ? Math.min(a, prev.end + 0.06) : Math.max(0, a - 0.1)), end: r3(next && next.start - b < 0.5 ? Math.max(b, next.start - 0.06) : Math.min(duration, b + 0.1)) };
  };
  if (o.fillers) for (const f of findFillers(words, lang, o.fillerWords || [])) { cuts.push({ ...span(f.first, f.last), action: "cut", reason: "filler", text: f.text }); for (let i = f.first; i <= f.last; i++) gone.add(i); }
  if (o.retakes) for (const u of findRetakes(utterances(words, { pause: o.utterancePause, skip: gone }))) {
    cuts.push({ ...span(u.first, u.last), action: "cut", reason: u.why === "repeat" ? "repeated sentence" : u.why === "abandoned" ? "abandoned sentence" : "retake", text: u.text });
    for (let i = u.first; i <= u.last; i++) gone.add(i);
  }
  if (o.pauses) {
    // silence between the words that stay (and before the first / after the last one)
    const kept = words.filter((_, i) => !gone.has(i));
    const edges = [0, ...kept.flatMap((w) => [w.start, w.end]), duration];
    for (let i = 0; i < edges.length; i += 2) {
      const a = edges[i], b = edges[i + 1];
      const lead = i === 0, tail = i === edges.length - 2;
      if (b - a < (words.length ? o.maxPause : o.idleMin)) continue;
      const inner = { start: a + (lead ? o.edge : o.keepPause / 2), end: b - (tail ? o.edge : o.keepPause / 2) };
      if (inner.end - inner.start < 0.2) continue;
      // while the picture is frozen nothing is lost by cutting; a silent stretch with motion is played fast
      const still = union(frozen.map((f) => ({ start: Math.max(f.start, inner.start), end: Math.min(f.end, inner.end) })).filter((f) => f.end - f.start >= 0.3));
      const prior = cuts.filter((c) => c.action === "cut");
      for (const s of subtract(still, prior)) if (s.end - s.start >= 0.3) cuts.push({ start: r3(s.start), end: r3(s.end), action: "cut", reason: words.length ? "pause" : "idle" });
      if (words.length) for (const s of subtract([inner], [...still, ...prior])) if (s.end - s.start >= o.activeMin) cuts.push({ start: r3(s.start + 0.2), end: r3(s.end - 0.2), action: "speed", speed: o.activeSpeed, reason: "silent activity" });
    }
  }
  // cuts win over speed-ups; merge what touches
  const hard = union(cuts.filter((c) => c.action === "cut"));
  const out = hard.map((h) => { const src = cuts.filter((c) => c.action === "cut" && c.start < h.end && c.end > h.start);
    return { start: r3(h.start), end: r3(h.end), action: "cut", reason: [...new Set(src.map((c) => c.reason))].join(" + "), ...(src.some((c) => c.text) ? { text: src.map((c) => c.text).filter(Boolean).join(" … ") } : {}) }; });
  for (const c of cuts.filter((c) => c.action === "speed")) for (const s of subtract([c], hard)) if (s.end - s.start >= 1) out.push({ ...c, start: r3(s.start), end: r3(s.end) });
  return out.sort((a, b) => a.start - b.start);
}

// Cut list → what plays: [{start, end, speed}] over the source, plus the clock that maps source time to output time.
export function segmentsOf(cuts, duration) {
  const on = cuts.filter((c) => c.enabled !== false);
  const segs = [];
  let t = 0;
  for (const c of [...on].sort((a, b) => a.start - b.start)) {
    if (c.start > t + 1e-6) segs.push({ start: r3(t), end: r3(c.start), speed: 1 });
    if (c.action === "speed") segs.push({ start: r3(Math.max(t, c.start)), end: r3(c.end), speed: c.speed || 4 });
    t = Math.max(t, c.end);
  }
  if (duration > t + 1e-6) segs.push({ start: r3(t), end: r3(duration), speed: 1 });
  let out = 0;
  for (const s of segs) { s.at = r3(out); out += (s.end - s.start) / s.speed; }
  const map = (x) => { let last = 0; for (const s of segs) { if (x < s.start) return s.at; if (x <= s.end) return r3(s.at + (x - s.start) / s.speed); last = s.at + (s.end - s.start) / s.speed; } return r3(last); };
  return { segments: segs.filter((s) => s.end - s.start > 0.02), duration: r3(out), map };
}

// Captions from the words that survive the cuts, on the new clock.
export function cleanCaptions(words, cuts, map, { maxChars = 42, gap = 0.7 } = {}) {
  const hard = cuts.filter((c) => c.enabled !== false && c.action === "cut");
  const kept = words.filter((w) => !hard.some((c) => (w.start + w.end) / 2 >= c.start && (w.start + w.end) / 2 <= c.end));
  const cues = [];
  let cur = null;
  for (const w of kept) {
    const start = map(w.start), end = Math.max(map(w.end), start + 0.05);
    if (cur && (start - cur.end > gap || /[.!?。！？]$/.test(cur.text) || wrap(`${cur.text} ${w.text}`, maxChars, 2).length > 2)) { cues.push(cur); cur = null; }
    if (!cur) cur = { start, end, text: w.text }; else { cur.text += ` ${w.text}`; cur.end = end; }
  }
  if (cur) cues.push(cur);
  return cues.flatMap((c) => chunkCue({ ...c, end: r3(Math.max(c.end + 0.15, c.start + 0.6)) }, maxChars, 2)).map((c, i, all) => ({ ...c, start: r3(c.start), end: r3(Math.min(c.end, all[i + 1]?.start ?? Infinity)) }));
}

// --- auto-zoom on activity ------------------------------------------------------------------
// samples: [{t, x, y}] centre of what changed on screen (0..1), or null when nothing or everything moved.
// A zoom is proposed where the activity stays in one area for a while (typing, clicking around a form).
export function zoomWindows(samples, { minLength = 1.5, radius = 0.16, maxGap = 1.2, scale = 1.6, total = Infinity } = {}) {
  const out = [];
  let g = null;
  const close_ = () => { if (g && g.end - g.start >= minLength) out.push({ start: r3(Math.max(0, g.start - 0.3)), end: r3(Math.min(total, g.end + 0.7)), cx: r3(g.sx / g.n), cy: r3(g.sy / g.n), scale }); g = null; };
  for (const s of samples) {
    if (!s) continue;
    if (g && (s.t - g.end > maxGap || Math.abs(s.x - g.sx / g.n) > radius || Math.abs(s.y - g.sy / g.n) > radius)) close_();
    if (!g) g = { start: s.t, end: s.t, sx: 0, sy: 0, n: 0 };
    g.end = s.t; g.sx += s.x; g.sy += s.y; g.n++;
  }
  close_();
  // neighbours that would overlap or leave no time to zoom out are merged when they look at the same place
  const merged = [];
  for (const z of out) {
    const p = merged[merged.length - 1];
    if (p && z.start - p.end < 0.9) { if (Math.abs(z.cx - p.cx) < radius && Math.abs(z.cy - p.cy) < radius) { p.end = z.end; continue; } z.start = r3(p.end + 0.9); if (z.end - z.start < minLength) continue; }
    merged.push({ ...z });
  }
  return merged;
}

export function activitySamples(video, { fps = 5, w = 96, h = 54 } = {}) {
  const r = spawnSync("ffmpeg", ["-v", "error", "-i", video, "-vf", `fps=${fps},scale=${w}:${h},format=gray`, "-f", "rawvideo", "-"], { maxBuffer: 1 << 30 });
  if (r.status !== 0) return [];
  const n = Math.floor(r.stdout.length / (w * h)), out = [];
  for (let f = 1; f < n; f++) {
    let cnt = 0, sx = 0, sy = 0;
    const a = (f - 1) * w * h, b = f * w * h;
    for (let i = 0; i < w * h; i++) if (Math.abs(r.stdout[b + i] - r.stdout[a + i]) > 22) { cnt++; sx += i % w; sy += Math.floor(i / w); }
    // a handful of pixels: a cursor, a caret, typed text. Half the screen: a page change, not a place to zoom.
    out.push(cnt >= 2 && cnt <= w * h * 0.12 ? { t: r3(f / fps), x: r3(sx / cnt / w), y: r3(sy / cnt / h) } : null);
  }
  return out;
}

// zoompan expressions: zoom and centre ease in and out of each window (windows do not overlap).
export function zoomFilter(zooms, { w, h, fps, ramp = 0.45 }) {
  if (!zooms.length) return null;
  const wk = (z) => `clip((it-${z.start})/${ramp},0,1)*clip((${z.end}-it)/${ramp},0,1)`;
  const Z = `1+${zooms.map((z) => `${(z.scale - 1).toFixed(3)}*${wk(z)}`).join("+")}`;
  const C = (k) => `0.5+${zooms.map((z) => `${(z[k] - 0.5).toFixed(4)}*${wk(z)}`).join("+")}`;
  return `zoompan=z='${Z}':x='clip((${C("cx")})*iw-iw/zoom/2,0,iw-iw/zoom)':y='clip((${C("cy")})*ih-ih/zoom/2,0,ih-ih/zoom)':d=1:s=${w}x${h}:fps=${fps}`;
}

// --- files ----------------------------------------------------------------------------------
export function toCutList({ source, duration, lang, engine, cuts, words }) {
  const seg = segmentsOf(cuts, duration);
  return { version: 1, source, duration: r3(duration), lang, transcript: engine || null,
    note: "Edit freely: set enabled to false to keep a stretch, move start/end, or add {start, end, action: cut}. Then: dvk clean <recording> --cuts <this file>",
    cuts: cuts.map((c) => ({ enabled: true, ...c })), result: { duration: seg.duration, removed: r3(duration - seg.duration) }, words };
}

const rt = (t, fps) => ({ OTIO_SCHEMA: "RationalTime.1", rate: fps, value: Math.round(t * fps) });
// The kept ranges as an OpenTimelineIO timeline over the original recording (speed-ups as LinearTimeWarp).
export function toOtio({ source, duration, fps = 30, segments, name = "cleaned" }) {
  const ref = { OTIO_SCHEMA: "ExternalReference.1", target_url: pathToFileURL(source).href, available_range: { OTIO_SCHEMA: "TimeRange.1", start_time: rt(0, fps), duration: rt(duration, fps) }, metadata: {}, name: null, available_image_bounds: null };
  const clip = (s, i, kind) => ({ OTIO_SCHEMA: "Clip.2", name: `${kind} ${i + 1}`, metadata: { dvk: { speed: s.speed } }, enabled: true, markers: [],
    effects: s.speed !== 1 ? [{ OTIO_SCHEMA: "LinearTimeWarp.1", name: "speed", effect_name: "LinearTimeWarp", time_scalar: s.speed, metadata: {} }] : [],
    source_range: { OTIO_SCHEMA: "TimeRange.1", start_time: rt(s.start, fps), duration: rt(s.end - s.start, fps) }, media_references: { DEFAULT_MEDIA: ref }, active_media_reference_key: "DEFAULT_MEDIA" });
  const track = (kind) => ({ OTIO_SCHEMA: "Track.1", name: kind, kind, metadata: {}, effects: [], markers: [], enabled: true, source_range: null, children: segments.map((s, i) => clip(s, i, kind)) });
  return { OTIO_SCHEMA: "Timeline.1", name, metadata: { dvk: { source, cleaned: true } }, global_start_time: rt(0, fps),
    tracks: { OTIO_SCHEMA: "Stack.1", name: "tracks", metadata: {}, effects: [], markers: [], enabled: true, source_range: null, children: [track("Video"), track("Audio")] } };
}

export function probe(file) {
  const j = JSON.parse(sh("ffprobe", ["-v", "error", "-show_entries", "stream=codec_type,width,height,r_frame_rate,duration:format=duration", "-of", "json", file]));
  const v = (j.streams || []).find((s) => s.codec_type === "video");
  if (!v) throw new Error(`${file}: no video stream`);
  const [a, b] = String(v.r_frame_rate || "30/1").split("/").map(Number);
  return { width: v.width, height: v.height, fps: Math.min(60, Math.round((a / (b || 1)) * 100) / 100) || 30, duration: parseFloat(j.format.duration), audio: (j.streams || []).some((s) => s.codec_type === "audio") };
}

export function frozenSpans(file, { min = 0.5, noise = -50, total } = {}) {
  const r = spawnSync("ffmpeg", ["-hide_banner", "-nostats", "-i", file, "-vf", `freezedetect=n=${noise}dB:d=${min}`, "-an", "-f", "null", "-"], { encoding: "utf8", maxBuffer: 64 << 20 });
  return r.status === 0 ? parseFreezeSpans(r.stderr, total) : [];
}

// The cut itself: trim/atrim per kept range (short audio fades hide the joins), then concat.
export function cutFilter(segments, { audio = true }) {
  const parts = [], labels = [];
  segments.forEach((s, i) => {
    parts.push(`[0:v]trim=start=${s.start}:end=${s.end},setpts=(PTS-STARTPTS)/${s.speed}[v${i}]`);
    if (audio) {
      const d = (s.end - s.start) / s.speed;
      const tempo = s.speed === 1 ? "" : `,volume=0.4${",atempo=2".repeat(Math.floor(Math.log2(s.speed)))}${2 ** Math.floor(Math.log2(s.speed)) !== s.speed ? `,atempo=${(s.speed / 2 ** Math.floor(Math.log2(s.speed))).toFixed(3)}` : ""}`;
      parts.push(`[0:a]atrim=start=${s.start}:end=${s.end},asetpts=PTS-STARTPTS${tempo},afade=t=in:d=0.012,afade=t=out:st=${Math.max(0, d - 0.012).toFixed(3)}:d=0.012[a${i}]`);
    }
    labels.push(`[v${i}]${audio ? `[a${i}]` : ""}`);
  });
  return `${parts.join(";\n")};\n${labels.join("")}concat=n=${segments.length}:v=1:a=${audio ? 1 : 0}[v]${audio ? "[a]" : ""}`;
}

const X264 = ["-c:v", "libx264", "-preset", "medium", "-crf", "18", "-pix_fmt", "yuv420p"];

/**
 * @param opts {out, lang, transcript (file), cuts (file), dryRun, zoom, captions, writeTranscript, deps: {transcribe, browser}}
 */
export async function clean(file, opts = {}) {
  const log = opts.log || console.log;
  const src = path.resolve(file);
  if (!fs.existsSync(src)) throw new Error(`recording not found: ${src}`);
  const info = probe(src);
  const stem = path.basename(src, path.extname(src));
  const outDir = path.resolve(opts.out || path.join(path.dirname(src), `${stem}-clean`));
  const lang = opts.lang || "en";
  let words = [], engine = null, cuts;
  if (opts.cuts) {   // an edited cut list: apply it as it is
    const j = JSON.parse(fs.readFileSync(opts.cuts, "utf8"));
    cuts = j.cuts; words = j.words || []; engine = j.transcript;
    log(`clean: ${path.basename(src)} with ${cuts.filter((c) => c.enabled !== false).length} cut(s) from ${opts.cuts}`);
  } else {
    if (typeof opts.transcript === "string") { words = normalizeWords(JSON.parse(fs.readFileSync(opts.transcript, "utf8"))); engine = "file"; }
    else if (info.audio) {
      const t = await (opts.deps?.transcribe || transcribe)(src, { lang, cacheDir: path.join(outDir, ".cache") });
      if (t) { words = t.words; engine = t.engine; }
      else log(`  ! no speech recognition available: only idle stretches are found. For fillers, retakes and pauses: ${ASR_HINT}`);
    }
    const frozen = frozenSpans(src, { total: info.duration });
    cuts = proposeCuts({ words, duration: info.duration, frozen, lang, opts: opts.options });
    log(`clean: ${path.basename(src)} (${fmtClock(info.duration)}, ${words.length} words${engine ? ` via ${engine}` : ""})`);
  }
  const seg = segmentsOf(cuts, info.duration);
  log("  start     end      action   reason");
  for (const c of cuts) log(`  ${c.start.toFixed(2).padStart(7)}  ${c.end.toFixed(2).padStart(7)}  ${(c.enabled === false ? "(kept)" : c.action === "speed" ? `×${c.speed}` : "cut").padEnd(7)}  ${c.reason || ""}${c.text ? `: "${c.text.slice(0, 60)}"` : ""}`);
  log(`  ${info.duration.toFixed(1)}s → ${seg.duration.toFixed(1)}s (${(info.duration - seg.duration).toFixed(1)}s removed, ${cuts.length} edit(s))`);
  const result = { source: src, duration: info.duration, cleaned: seg.duration, cuts, segments: seg.segments, words, engine, files: {} };
  if (opts.dryRun) return result;

  mkdirp(outDir);
  const cutList = toCutList({ source: src, duration: info.duration, lang, engine, cuts, words });
  result.files.cuts = path.join(outDir, `${stem}.cuts.json`);
  fs.writeFileSync(result.files.cuts, JSON.stringify(cutList, null, 2));
  result.files.otio = path.join(outDir, `${stem}.otio`);
  fs.writeFileSync(result.files.otio, JSON.stringify(toOtio({ source: src, duration: info.duration, fps: info.fps, segments: seg.segments, name: `${stem} (cleaned)` }), null, 2));
  const cues = opts.captions === false ? [] : cleanCaptions(words, cuts, seg.map, { maxChars: /^(ko|ja|zh)/.test(lang) ? 36 : 44 });
  if (cues.length) { result.files.srt = path.join(outDir, `${stem}.srt`); fs.writeFileSync(result.files.srt, toSRT(cues)); }
  if (opts.writeTranscript && words.length) { result.files.transcript = path.join(outDir, `${stem}.words.json`); fs.writeFileSync(result.files.transcript, JSON.stringify(words)); }
  if (opts.render === false) return result;

  // pass 1: the cut
  const final = path.join(outDir, `${stem}.clean.mp4`);
  const needsPass2 = !!opts.zoom || (cues.length > 0 && opts.burn !== false);
  const cutFile = needsPass2 ? path.join(outDir, `${stem}.cut.tmp.mp4`) : final;
  const graph = path.join(outDir, `${stem}.cut.filter`);
  fs.writeFileSync(graph, cutFilter(seg.segments, { audio: info.audio }));
  await run("ffmpeg", ["-y", "-v", "error", "-i", src, ...filterScriptArgs(graph), "-map", "[v]", ...(info.audio ? ["-map", "[a]", "-c:a", "aac", "-b:a", "192k"] : []),
    "-r", String(info.fps), ...X264.slice(0, 4), "-crf", needsPass2 ? "14" : "18", "-pix_fmt", "yuv420p", "-movflags", "+faststart", cutFile]);
  fs.rmSync(graph, { force: true });
  if (needsPass2) {
    // pass 2: zoom on activity, then captions on top
    let zooms = [];
    if (opts.zoom) {
      zooms = zoomWindows(activitySamples(cutFile), { total: seg.duration, scale: typeof opts.zoom === "number" ? opts.zoom : 1.6 });
      result.zooms = zooms;
      log(`  auto-zoom: ${zooms.length} window(s)${zooms.length ? ` at ${zooms.map((z) => fmtClock(z.start)).join(", ")}` : ""}`);
    }
    const even = (x) => Math.round(x / 2) * 2;
    const size = { w: even(info.width), h: even(info.height) };
    let caps = [];
    if (cues.length && opts.burn !== false) {
      const { renderCaptionPNGs } = await import("./compose.mjs");
      const browser = opts.deps?.browser || await (await import("./record.mjs")).launchBrowser();
      try { caps = await renderCaptionPNGs(browser, cues, size, path.join(outDir, ".caps"), opts.captionStyle || {}); }
      finally { if (!opts.deps?.browser) await browser.close().catch(() => {}); }
    }
    const zf = zoomFilter(zooms, { w: size.w, h: size.h, fps: info.fps });
    let g = `[0:v]${zf ? `${zf},` : ""}format=yuv420p[base]`, prev = "[base]";
    const inputs = ["-i", cutFile];
    caps.forEach((c, i) => { inputs.push("-i", c.png); g += `;\n${prev}[${i + 1}:v]overlay=x=(W-w)/2:y=H-h-${Math.round(size.h * 0.05)}:enable='between(t,${c.start.toFixed(3)},${c.end.toFixed(3)})'[c${i}]`; prev = `[c${i}]`; });
    const g2 = path.join(outDir, `${stem}.final.filter`);
    fs.writeFileSync(g2, g);
    await run("ffmpeg", ["-y", "-v", "error", ...inputs, ...filterScriptArgs(g2), "-map", prev, ...(info.audio ? ["-map", "0:a", "-c:a", "copy"] : []), "-r", String(info.fps), ...X264, "-movflags", "+faststart", final]);
    for (const f of [g2, cutFile]) fs.rmSync(f, { force: true });
    fs.rmSync(path.join(outDir, ".caps"), { recursive: true, force: true });
  }
  result.files.video = final;
  log(`  ${final}\n  ${result.files.cuts}  (edit and re-run with --cuts)\n  ${result.files.otio}${result.files.srt ? `\n  ${result.files.srt}` : ""}`);
  return result;
}
