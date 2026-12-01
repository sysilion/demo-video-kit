// Learn a style from a reference video: `dvk style learn <file | URL> --name foo`.
// Analysis only. The video (downloaded with yt-dlp for URLs, into a temp folder that is deleted
// afterwards) is measured, never reused: cut rate, dominant palette, background type, caption
// position/size/treatment (OCR boxes, the recognised text is thrown away), speech rate and
// whether music plays. The result is a custom preset YAML plus notes with the numbers.
// No frame, logo, text or audio of the reference ends up in the output.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import YAML from "yaml";
import { boxContrast } from "./qa.mjs";
import { tesseractLangs } from "./check.mjs";
import { analyzeBeats, decodePcm } from "./beats.mjs";
import { transcribe } from "./asr.mjs";
import { has, mkdirp, sh } from "./util.mjs";

const r2 = (x) => Math.round(x * 100) / 100;
const hex = ([r, g, b]) => "#" + [r, g, b].map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, "0")).join("");
const lum = ([r, g, b]) => 0.299 * r + 0.587 * g + 0.114 * b;
const median = (a) => { const s = [...a].sort((x, y) => x - y); return s.length ? s[s.length >> 1] : null; };

// --- cuts -----------------------------------------------------------------------------------
// Flat UI videos barely move ffmpeg's scene score, so cuts are read from small grey thumbnails:
// `wide` is how different the picture is from 0.8 s earlier, `step` from the previous sample.
// A shot change is a local peak of `wide`; when one step carries most of it, it is a hard cut,
// otherwise a dissolve/slide whose length is the run of steps around the peak.
export function changeSignal(file, { duration, fps = 5, w = 48, h = 27 } = {}) {
  const r = spawnSync("ffmpeg", ["-v", "error", ...(duration ? ["-t", String(duration)] : []), "-i", file, "-vf", `fps=${fps},scale=${w}:${h},format=gray`, "-f", "rawvideo", "-"], { maxBuffer: 1 << 30 });
  if (r.status !== 0) return [];
  const n = Math.floor(r.stdout.length / (w * h)), k = Math.round(fps * 0.8), out = [];
  const diff = (i, j) => { let d = 0; const a = i * w * h, b = j * w * h; for (let p = 0; p < w * h; p++) d += Math.abs(r.stdout[a + p] - r.stdout[b + p]); return d / (w * h) / 255; };
  for (let i = 1; i < n; i++) out.push({ t: r2(i / fps), wide: i >= k ? diff(i - k, i) : 0, step: diff(i - 1, i) });
  return out;
}
export function findCuts(samples, { threshold, minGap = 1.2 } = {}) {
  const cuts = [];
  if (threshold == null) {   // a picture that only fills part of the frame (letterboxed, blurred bars) moves the numbers less
    const sorted = samples.map((x) => x.wide).sort((a, b) => a - b);
    threshold = Math.max(0.02, Math.min(0.055, 0.65 * (sorted[Math.floor(sorted.length * 0.98)] ?? 0)));
  }
  const dt = samples.length > 1 ? samples[1].t - samples[0].t : 0.2;
  for (let i = 0; i < samples.length; i++) {
    const s = samples[i];
    if (s.wide < threshold) continue;
    const near = samples.filter((x) => Math.abs(x.t - s.t) <= minGap);
    if (near.some((x) => x.wide > s.wide || (x.wide === s.wide && x.t < s.t))) continue;   // not the peak of its neighbourhood
    const win = samples.filter((x) => x.t <= s.t + 1e-9 && x.t > s.t - 0.8 - 1e-9);
    const top = Math.max(...win.map((x) => x.step));
    const moving = win.filter((x) => x.step >= 0.008).length;
    cuts.push(top >= 0.6 * s.wide ? { t: r2(s.t - (win.length - 1 - win.findIndex((x) => x.step === top)) * dt), kind: "cut" }
      : { t: r2(s.t - 0.4), kind: "dissolve", duration: r2(Math.min(1.2, Math.max(0.2, moving * dt))) });
  }
  return cuts;
}

// --- colour ---------------------------------------------------------------------------------
// frames: [Buffer rgb24]. 12-bit histogram over everything → the colours that fill the screen.
export function palette(frames, { top = 5, minDist = 48 } = {}) {
  const hist = new Map();
  let n = 0;
  for (const f of frames) for (let i = 0; i + 2 < f.length; i += 3) { const k = ((f[i] >> 4) << 8) | ((f[i + 1] >> 4) << 4) | (f[i + 2] >> 4); hist.set(k, (hist.get(k) || 0) + 1); n++; }
  const cols = [...hist.entries()].sort((a, b) => b[1] - a[1]).map(([k, c]) => ({ rgb: [((k >> 8) & 15) * 17, ((k >> 4) & 15) * 17, (k & 15) * 17], share: c / n }));
  const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
  const out = [];
  for (const c of cols) {
    const near = out.find((o) => dist(o.rgb, c.rgb) < minDist);
    if (near) near.share += c.share; else if (out.length < 24) out.push({ ...c });
  }
  out.sort((a, b) => b.share - a.share);
  const sat = (c) => { const mx = Math.max(...c), mn = Math.min(...c); return mx ? (mx - mn) / mx : 0; };
  const accent = out.filter((c) => c.share >= 0.002 && sat(c.rgb) >= 0.45 && Math.max(...c.rgb) >= 110).sort((a, b) => sat(b.rgb) * Math.sqrt(b.share) - sat(a.rgb) * Math.sqrt(a.share))[0];
  return { colors: out.slice(0, top).map((c) => ({ hex: hex(c.rgb), share: r2(c.share) })), background: hex(out[0].rgb), dark: lum(out[0].rgb) < 128, accent: accent ? hex(accent.rgb) : null };
}

// The frame's border tells what sits behind the content: one flat colour, a gradient, or pictures/footage.
export function backgroundType(frame, w, h) {
  const px = (x, y) => { const i = (y * w + x) * 3; return [frame[i], frame[i + 1], frame[i + 2]]; };
  const ring = [], m = Math.max(1, Math.round(Math.min(w, h) * 0.06));
  // local roughness: neighbouring border pixels differ a lot on footage, hardly on a gradient
  let rough = 0, pairs = 0;
  for (let y = 0; y < h; y += 2) for (let x = 0; x < w; x += 2) if (x < m || y < m || x >= w - m || y >= h - m) {
    const p = px(x, y);
    ring.push(p);
    if (x + 1 < w) { rough += Math.abs(lum(p) - lum(px(x + 1, y))); pairs++; }
  }
  rough /= pairs || 1;
  const L = ring.map(lum), mean = L.reduce((a, b) => a + b, 0) / L.length;
  const sd = Math.sqrt(L.reduce((a, b) => a + (b - mean) ** 2, 0) / L.length);
  return { type: sd < 7 ? "flat" : rough < 4 ? "gradient" : "footage", luminance: Math.round(mean), sd: r2(sd) };
}

// --- captions (from OCR boxes; the text itself is not kept) ----------------------------------
// lines: [{frame, x, y, w, h, words, upper}] in 0..1 of the frame; returns the band where centred, changing text lives.
export function captionBand(lines, frames) {
  const centred = lines.filter((l) => Math.abs(l.x + l.w / 2 - 0.5) < 0.14 && l.words >= 1 && l.h > 0.012 && l.h < 0.16);
  if (!centred.length) return null;
  // windows 14% of the frame tall, sliding: a two-line caption must not fall into two bins
  const bands = Array.from({ length: 37 }, (_, i) => ({ c: 0.05 + i * 0.025, frames: new Set(), lines: [] }));
  for (const l of centred) for (const b of bands) if (Math.abs(l.y + l.h / 2 - b.c) <= 0.07) { b.frames.add(l.frame); b.lines.push(l); }
  // captions: one text size in every frame, wording that changes, and usually near the bottom or top edge.
  // A title or body copy in the middle changes size from scene to scene; a logo never changes shape.
  const cv = (xs) => { const m_ = xs.reduce((a, b) => a + b, 0) / xs.length; return Math.sqrt(xs.reduce((a, b) => a + (b - m_) ** 2, 0) / xs.length) / (m_ || 1); };
  const score = (b, i) => (b.frames.size < 2 ? 0 : b.frames.size * (new Set(b.lines.map((l) => `${l.words}:${Math.round(l.w * 40)}`)).size / b.lines.length + 0.25)
    / (1 + 6 * cv(b.lines.map((l) => l.h))) * (b.c >= 0.7 || b.c <= 0.2 ? 1.5 : 1));
  let best = 0;
  for (let i = 1; i < bands.length; i++) if (score(bands[i], i) > score(bands[best], best)) best = i;
  const b = bands[best];
  if (b.frames.size < Math.max(2, frames * 0.15)) return null;
  const y = median(b.lines.map((l) => l.y + l.h / 2));
  return { y: r2(y), position: y < 0.33 ? "top" : y > 0.62 ? "bottom" : "center", height: [...b.lines.map((l) => l.h)].sort((p_, q_) => p_ - q_)[Math.floor(b.lines.length * 0.3)], coverage: r2(b.frames.size / frames),
    words: median(b.lines.map((l) => l.words)), uppercase: b.lines.filter((l) => l.upper).length / b.lines.length >= 0.6, lines: b.lines };
}

export function parseTsv(tsv, W, H, frame, yOff = 0) {
  const groups = new Map();
  for (const row of String(tsv).split("\n").slice(1)) {
    const c = row.split("\t");
    if (c.length < 12 || c[0] !== "5") continue;
    const conf = parseFloat(c[10]), text = c[11].trim();
    if (!(conf >= 55) || !/[\p{L}\p{N}]/u.test(text)) continue;
    const key = `${c[2]}.${c[3]}.${c[4]}`;
    const b = { x: +c[6], y: +c[7] + yOff, w: +c[8], h: +c[9], text };
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(b);
  }
  return [...groups.values()].map((ws) => {
    const x0 = Math.min(...ws.map((b) => b.x)), y0 = Math.min(...ws.map((b) => b.y)), x1 = Math.max(...ws.map((b) => b.x + b.w)), y1 = Math.max(...ws.map((b) => b.y + b.h));
    const text = ws.map((b) => b.text).join("");
    const cased = [...text].filter((ch) => ch.toLowerCase() !== ch.toUpperCase());
    return { frame, x: x0 / W, y: y0 / H, w: (x1 - x0) / W, h: (y1 - y0) / H, words: ws.length, upper: cased.length >= 3 && cased.every((ch) => ch === ch.toUpperCase()), px: { x: x0, y: y0, w: x1 - x0, h: y1 - y0 } };
  });
}

// --- sound ----------------------------------------------------------------------------------
// Short-time level in dB per 50 ms. A track that never goes quiet between phrases has a music bed.
export function soundProfile(pcm, rate) {
  const win = Math.round(rate * 0.05), db = [];
  for (let i = 0; i + win <= pcm.length; i += win) { let e = 0; for (let k = 0; k < win; k++) e += pcm[i + k] ** 2; db.push(10 * Math.log10(e / win + 1e-10)); }
  if (!db.length) return { silent: 1, floor: -100, level: -100, music: false, syllableRate: null, speech: 0 };
  const s = [...db].sort((a, b) => a - b);
  const q = (p) => s[Math.min(s.length - 1, Math.floor(p * s.length))];
  const level = q(0.9), floor = q(0.1);
  const silent = db.filter((d) => d < -50).length / db.length;
  // syllable-ish peaks of the level curve, in the loud parts
  let peaks = 0, loud = 0;
  for (let i = 1; i < db.length - 1; i++) { if (db[i] > level - 18) loud++; if (db[i] > level - 14 && db[i] > db[i - 1] + 1 && db[i] >= db[i + 1]) peaks++; }
  return { silent: r2(silent), floor: Math.round(floor), level: Math.round(level), music: silent < 0.04 && level - floor < 22 && floor > -48,
    syllableRate: loud ? r2(peaks / (loud * 0.05)) : null, speech: r2(loud * 0.05) };
}

// --- measurements → preset ------------------------------------------------------------------
export function toPreset(m, { name, source }) {
  const vertical = m.video.height > m.video.width;
  const fast = m.cuts.averageShot != null && m.cuts.averageShot < 3;
  const preset = { description: `Learned from ${source} (analysis only: pacing, colours, caption treatment)`,
    extends: vertical ? "shorts" : fast ? "promo" : m.palette.dark ? "dev" : "clean" };
  preset.theme = { preset: m.palette.dark ? "dark" : "light", ...(m.background.type === "footage" ? {} : { background: m.palette.background }), ...(m.palette.accent ? { accent: m.palette.accent } : {}) };
  const dissolves = m.cuts.list.filter((c) => c.kind === "dissolve");
  preset.transition = dissolves.length > m.cuts.list.length / 2 ? { type: "fade", duration: Math.min(0.9, Math.max(0.25, r2(median(dissolves.map((c) => c.duration)) ?? 0.5))) }
    : m.cuts.list.length ? { type: fast ? "none" : "fadeblack", duration: fast ? 0 : 0.3 } : { type: "fade", duration: 0.5 };
  const shot = m.cuts.averageShot ?? 6;
  preset.timing = { lead: shot < 3 ? 0.2 : 0.4, gap: shot < 3 ? 0.2 : shot < 7 ? 0.3 : 0.4, hold: shot < 3 ? 0.3 : shot < 7 ? 0.55 : 0.8 };
  if (m.captions) {
    const c = m.captions, style = { scale: Math.min(2.2, Math.max(0.7, r2(c.heightRatio / 0.034 / 0.82))), color: c.color };
    if (c.treatment === "box") style.background = c.plate; else { style.background = "transparent"; style.stroke = c.outline; }
    if (c.uppercase) style.uppercase = true;
    preset.captions = { position: c.position, ...(c.position === "center" ? { offset: 0.42 } : c.position === "top" ? { offset: 0.8 } : {}), style,
      ...(c.wordsPerCaption <= 3 ? { words: { mode: "pop", max: Math.max(1, Math.round(c.wordsPerCaption)) } } : {}) };
  }
  if (m.speech.rate) preset.voice = { rate: m.speech.rate };
  if (m.music.present) preset.music = { volume: 0.14 };
  if (vertical) preset.video = { width: 1080, height: 1920 };
  return { [name]: preset };
}

export function notes(m, { name, source, file }) {
  const c = m.captions;
  return [`# Style "${name}"`, "", `Learned from \`${source}\` by measuring it. Nothing from the reference (frames, logos, text, audio) is stored or reused.`, "",
    `Use it: \`styles: ${file}\` and \`style: ${name}\` in a storyboard, or \`dvk build --styles ${file} --style ${name}\`.`, "",
    "| measured | value |", "|---|---|",
    `| video | ${m.video.width}×${m.video.height}, ${m.video.duration.toFixed(1)}s analysed |`,
    `| cuts | ${m.cuts.list.length} (${m.cuts.perMinute}/min), average shot ${m.cuts.averageShot ?? "n/a"}s; ${m.cuts.list.filter((x) => x.kind === "dissolve").length} soft transition(s) |`,
    `| palette | ${m.palette.colors.map((x) => `${x.hex} ${Math.round(x.share * 100)}%`).join(", ")} |`,
    `| background | ${m.background.type}, ${m.palette.dark ? "dark" : "light"} (${m.palette.background})${m.palette.accent ? `, accent ${m.palette.accent}` : ""} |`,
    `| captions | ${c ? `${c.position} (${Math.round(c.y * 100)}% down), text height ${(c.heightRatio * 100).toFixed(1)}% of the frame, ${c.treatment === "box" ? `on a ${c.plate} plate` : "outlined, no plate"}, ${c.color} text, ~${c.wordsPerCaption} word(s) at a time${c.uppercase ? ", uppercase" : ""}; on screen in ${Math.round(c.coverage * 100)}% of the sampled frames` : m.ocr ? "none found" : "not measured (tesseract not installed)"} |`,
    `| speech | ${m.speech.wpm ? `${m.speech.wpm} words/min (${m.speech.method})` : m.speech.syllableRate ? `~${m.speech.syllableRate} syllables/s (estimated from the audio level)` : "none"}${m.speech.rate ? ` → voice rate ×${m.speech.rate}` : ""} |`,
    `| music | ${m.music.present ? `yes${m.music.bpm ? `, about ${Math.round(m.music.bpm)} BPM` : ""} (the track never goes quiet: floor ${m.music.floor} dB)` : "no bed detected"} |`, "",
    "Tune the preset by hand: these are estimates.", ""].join("\n");
}

// --- the run --------------------------------------------------------------------------------
export function download(url, dir, { seconds = 180, run = spawnSync } = {}) {
  if (!has("yt-dlp")) throw new Error("yt-dlp is needed for URLs (brew install yt-dlp); or pass a local file");
  const r = run("yt-dlp", ["--no-playlist", "--quiet", "--no-warnings", "-f", "bv*[height<=480]+ba/b[height<=480]/b", "--download-sections", `*0-${seconds}`,
    "--merge-output-format", "mp4", "-o", path.join(dir, "ref.%(ext)s"), url], { encoding: "utf8" });
  const f = fs.readdirSync(dir).map((x) => path.join(dir, x)).find((x) => /\.(mp4|mkv|webm|mov)$/i.test(x));
  if (r.status !== 0 || !f) throw new Error(`yt-dlp could not fetch ${url}: ${String(r.stderr || "").trim().split("\n").pop() || "no video"}`);
  return f;
}

const rawFrame = (file, t, w, h) => {
  const r = spawnSync("ffmpeg", ["-v", "error", "-ss", t.toFixed(2), "-i", file, "-frames:v", "1", "-vf", `scale=${w}:${h}`, "-f", "rawvideo", "-pix_fmt", "rgb24", "-"], { maxBuffer: 64 << 20 });
  return r.status === 0 && r.stdout.length >= w * h * 3 ? r.stdout.subarray(0, w * h * 3) : null;
};

export async function measure(file, { seconds = 180, samples = 24, log = () => {}, asr = true, tmp } = {}) {
  const j = JSON.parse(sh("ffprobe", ["-v", "error", "-show_entries", "stream=codec_type,width,height:format=duration", "-of", "json", file]));
  const v = (j.streams || []).find((s) => s.codec_type === "video");
  if (!v) throw new Error(`${file}: no video stream`);
  const hasAudio = (j.streams || []).some((s) => s.codec_type === "audio");
  const duration = Math.min(parseFloat(j.format.duration), seconds);
  const m = { video: { width: v.width, height: v.height, duration } };

  log("  cuts…");
  const list = findCuts(changeSignal(file, { duration }));
  m.cuts = { list, perMinute: r2(list.length / (duration / 60)), averageShot: list.length ? r2(duration / (list.length + 1)) : null };

  log("  colours…");
  const n = Math.max(4, Math.min(samples, Math.floor(duration)));
  const times = Array.from({ length: n }, (_, i) => (i + 0.5) * duration / n);
  const sw = 160, shh = Math.max(2, Math.round(160 * v.height / v.width / 2) * 2);
  const small = times.map((t) => rawFrame(file, t, sw, shh)).filter(Boolean);
  m.palette = palette(small);
  const bgs = small.map((f) => backgroundType(f, sw, shh));
  const count = (k) => bgs.filter((b) => b.type === k).length;
  m.background = { type: ["flat", "gradient", "footage"].sort((a, b) => count(b) - count(a))[0], luminance: median(bgs.map((b) => b.luminance)) };

  // captions: OCR boxes on larger frames; pixels around the caption lines give the treatment
  m.ocr = !!has("tesseract");
  m.captions = null;
  if (m.ocr) {
    log("  captions (OCR)…");
    const W = v.width >= v.height ? 1280 : 720, H = Math.round(W * v.height / v.width / 2) * 2;
    const langs = tesseractLangs().filter((l) => ["eng", "kor", "jpn"].includes(l));
    const lines = [], big = [];
    times.forEach((t, i) => {
      const f = rawFrame(file, t, W, H);
      big.push(f);
      if (!f) return;
      // three overlapping horizontal strips, each read as one block: a caption plate at the edge of a busy frame
      // is missed by whole-page layout analysis but read reliably this way
      const found = [];
      for (const [a0, a1] of [[0, 0.36], [0.3, 0.7], [0.64, 1]]) {
        const y0 = Math.round(a0 * H), y1 = Math.round(a1 * H);
        const ppm = path.join(tmp, `f${i}-${y0}.ppm`);
        fs.writeFileSync(ppm, Buffer.concat([Buffer.from(`P6\n${W} ${y1 - y0}\n255\n`), f.subarray(y0 * W * 3, y1 * W * 3)]));
        const r = spawnSync("tesseract", [ppm, "stdout", "-l", langs.length ? langs.join("+") : "eng", "--psm", "6", "tsv"], { encoding: "utf8", env: { ...process.env, OMP_THREAD_LIMIT: "1" } });
        fs.rmSync(ppm, { force: true });
        if (r.status !== 0) continue;
        for (const l of parseTsv(r.stdout, W, H, i, y0)) {
          const k = found.findIndex((o) => Math.abs(o.y + o.h / 2 - l.y - l.h / 2) < Math.max(o.h, l.h) * 0.6 && o.x < l.x + l.w && l.x < o.x + o.w);
          if (k < 0) found.push(l); else if (l.words > found[k].words) found[k] = l;   // a line in the overlap of two strips: keep the fuller reading
        }
      }
      lines.push(...found);
    });
    const band = captionBand(lines, times.length);
    if (band) {
      const looks = [];
      for (const l of band.lines.slice(0, 12)) {
        const f = big[l.frame];
        const pad = Math.round(l.px.h * 0.18);
        const x = Math.max(0, l.px.x - pad), y = Math.max(0, l.px.y - pad), w = Math.min(W - x, l.px.w + 2 * pad), h = Math.min(H - y, l.px.h + 2 * pad);
        const crop = Buffer.alloc(w * h * 3);
        for (let yy = 0; yy < h; yy++) f.copy(crop, yy * w * 3, ((y + yy) * W + x) * 3, ((y + yy) * W + x + w) * 3);
        const c = boxContrast(crop);
        if (!c) continue;
        // a plate is one colour right around the letters; text laid over footage has a varied surround
        const around = [];
        for (let i = 0; i + 2 < crop.length; i += 3) { const p = [crop[i], crop[i + 1], crop[i + 2]]; if (Math.hypot(p[0] - c.text[0], p[1] - c.text[1], p[2] - c.text[2]) > 110) around.push(lum(p)); }
        const mid = median(around) ?? 0;
        const sd = around.length ? 1 - around.filter((v_) => Math.abs(v_ - mid) < 26).length / around.length : 1;   // share of the surround that is not the plate colour
        looks.push({ text: c.text, bg: c.background, sd });
      }
      if (looks.length) {
        const med = (k, ch) => median(looks.map((l) => l[k][ch]));
        const text = [0, 1, 2].map((ch) => med("text", ch)), bg = [0, 1, 2].map((ch) => med("bg", ch));
        const box = median(looks.map((l) => l.sd)) < 0.25 && Math.hypot(...bg.map((x, i) => x - parseInt(m.palette.background.slice(1 + i * 2, 3 + i * 2), 16))) > 28;
        m.captions = { position: band.position, y: band.y, heightRatio: Math.round(band.height * v.height / Math.min(v.width, v.height) * 1000) / 1000, coverage: band.coverage, wordsPerCaption: band.words, uppercase: band.uppercase,
          treatment: box ? "box" : "outline", color: lum(text) > 140 ? "#ffffff" : hex(text), plate: `rgba(${bg.map(Math.round).join(",")},.85)`, outline: lum(text) > 140 ? "#000000" : "#ffffff" };
      }
    }
  }

  m.speech = { wpm: null, syllableRate: null, rate: null, method: null };
  m.music = { present: false, bpm: null, floor: null };
  if (hasAudio) {
    log("  sound…");
    const clip = path.join(tmp, "audio.wav");
    spawnSync("ffmpeg", ["-y", "-v", "error", "-t", String(Math.min(duration, 120)), "-i", file, "-vn", "-ac", "1", "-ar", "16000", clip]);
    const p = soundProfile(decodePcm(clip, 11025), 11025);
    m.music = { present: p.music, floor: p.floor, bpm: null };
    if (p.music) { try { const b = analyzeBeats(clip, { engine: "js" }); if (b.beats.length >= 8) m.music.bpm = b.bpm; } catch {} }
    m.speech.syllableRate = p.speech > 2 ? p.syllableRate : null;
    let t = null;
    if (asr && p.speech > 2) { try { t = await transcribe(clip, { lang: "auto" }); } catch (e) { log(`  ! speech recognition failed (${e.message.split("\n")[0]}); estimating the speech rate from the audio level`); } }
    if (t?.words?.length >= 8) {
      // words per minute over the time people are actually talking (pauses longer than 0.6 s do not count)
      let talk = 0;
      t.words.forEach((w, i) => { talk += w.end - w.start + (i && w.start - t.words[i - 1].end < 0.6 ? Math.max(0, w.start - t.words[i - 1].end) : 0); });
      const cjk = /^(ko|ja|zh)/.test(t.language || "");
      const units = cjk ? t.words.reduce((n_, w) => n_ + [...w.text].filter((ch) => /\p{L}/u.test(ch)).length, 0) : t.words.length;
      m.speech.wpm = Math.round(units / (talk / 60));
      m.speech.method = `${t.engine}, ${t.language}${cjk ? ", characters/min" : ""}`;
      // the edge voices read about 180 words (or 330 Korean/Japanese characters) a minute at rate 1
      m.speech.rate = Math.min(1.25, Math.max(0.85, r2(m.speech.wpm / (cjk ? 330 : 180))));
    } else if (m.speech.syllableRate) {
      m.speech.method = "audio level";
      m.speech.rate = Math.min(1.25, Math.max(0.85, r2(m.speech.syllableRate / 4.2)));
    }
  }
  if (m.captions) delete m.captions.lines;
  return m;
}

export async function learnStyle(source, { name, out = "styles", log = console.log, seconds = 180, asr = true, deps = {} } = {}) {
  if (!name || !/^[\w-]+$/.test(name)) throw new Error("usage: dvk style learn <video file or URL> --name my-style   (letters, digits, - and _)");
  const isUrl = /^https?:\/\//i.test(source);
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "dvk-style-"));
  try {
    log(`style learn: ${isUrl ? source : path.basename(source)} → "${name}"${isUrl ? " (downloading a low-resolution copy for analysis; it is deleted afterwards)" : ""}`);
    const file = isUrl ? (deps.download || download)(source, tmp, { seconds }) : path.resolve(source);
    if (!fs.existsSync(file)) throw new Error(`video not found: ${file}`);
    const m = await (deps.measure || measure)(file, { seconds, log, asr, tmp });
    const label = isUrl ? source : path.basename(source);
    const dir = mkdirp(path.resolve(out));
    const yamlFile = path.join(dir, `${name}.yaml`), notesFile = path.join(dir, `${name}.notes.md`);
    const preset = toPreset(m, { name, source: label });
    const shown = path.relative(process.cwd(), yamlFile).startsWith("..") ? yamlFile : path.relative(process.cwd(), yamlFile);
    fs.writeFileSync(yamlFile, `# Learned style: measured from a reference video, nothing of it is copied.\n# Use: styles: ${shown}  +  style: ${name}\n` + YAML.stringify(preset, { lineWidth: 0 }));
    fs.writeFileSync(notesFile, notes(m, { name, source: label, file: shown }));
    log(`  ${yamlFile}\n  ${notesFile}`);
    return { preset, measurements: m, files: { yaml: yamlFile, notes: notesFile } };
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
}
