// ffmpeg assembly: segments, transitions, narration + music mix, caption burn-in,
// aspect-ratio variants, thumbnail, GIF and chapter metadata.
import fs from "node:fs";
import path from "node:path";
import { FORMATS } from "./storyboard.mjs";
import { chunkCue } from "./captions.mjs";
import { spawnSync } from "node:child_process";
import { concatFile, filterScriptArgs, mkdirp, probeDuration, run } from "./util.mjs";

// Screencast frames are JPEGs (full-range yuvj420p). TV converts them to the limited range every player expects;
// without it the files come out tagged yuvj420p / color_range=pc, which some browsers refuse or show washed out.
const TV = "scale=out_range=tv,format=yuv420p";
const TVA = "scale=out_range=tv,format=yuva420p";   // the same for caption images laid over the video
const X264 = (fast) => ["-c:v", "libx264", "-preset", fast ? "veryfast" : "medium", "-crf", fast ? "24" : "18", "-pix_fmt", "yuv420p", "-color_range", "tv"];

// pad: extra seconds of frozen last frame (used to land a cut exactly on its target length)
// frame: {inset, color} shows the recording smaller, centred on a flat colour ("product shot")
export function frameFilter(width, height, frame) {
  if (!frame?.inset || frame.inset >= 1) return `scale=${width}:${height}:flags=lanczos`;
  const w = even(width * frame.inset), h = even(height * frame.inset);
  const color = String(frame.color || "#000000").replace(/^#/, "0x");
  return `scale=${w}:${h}:flags=lanczos,pad=${width}:${height}:(ow-iw)/2:(oh-ih)/2:color=${color}`;
}

// badge: {png, spans: [{start, end}]} overlays a small image (the ⏩ fast-forward mark) top right during those spans
export async function encodeFrames(concat, out, { width, height, fps, duration, fast, pad = 0, frame, badge }) {
  const tp = pad > 0.01 ? `,tpad=stop_mode=clone:stop_duration=${pad.toFixed(3)}` : "";
  const chain = `fps=${fps},${frameFilter(width, height, frame)},${TV}${tp}`;
  const on = badge?.spans?.length ? badge.spans.map((s) => `between(t,${s.start.toFixed(3)},${s.end.toFixed(3)})`).join("+") : null;
  const m = Math.round(height * 0.035);
  await run("ffmpeg", ["-y", "-v", "error", "-f", "concat", "-safe", "0", "-i", concat, ...(on ? ["-i", badge.png, "-filter_complex",
    `[0:v]${chain}[b];[b][1:v]overlay=x=W-w-${m}:y=${m}:enable='${on}',format=yuv420p[v]`, "-map", "[v]"] : ["-vf", chain]), "-t", (duration + pad).toFixed(3),
    ...X264(fast), "-r", String(fps), "-an", out]);
  return out;
}

// Freeze the last frame of an already encoded segment for `pad` seconds (cached segments are stored unpadded).
export async function padSegment(src, out, { pad, fps, fast, duration }) {
  // a negative pad trims the closing hold (beat sync may pull a cut earlier)
  await run("ffmpeg", ["-y", "-v", "error", "-i", src, "-vf", `${pad > 0 ? `tpad=stop_mode=clone:stop_duration=${pad.toFixed(3)},` : ""}format=yuv420p`,
    "-t", (duration + pad).toFixed(3), ...X264(fast), "-r", String(fps), "-an", out]);
  return out;
}

// A video-clip scene: fit the clip into the frame over a blurred copy of itself; freeze the
// last frame if narration runs longer than the clip.
export async function encodeClip(scene, out, { width, height, fps, duration, fast, pad = 0 }) {
  duration += pad;
  const ss = scene.start ? ["-ss", String(scene.start)] : [];
  await run("ffmpeg", ["-y", "-v", "error", ...ss, "-i", scene.src, "-filter_complex",
    `[0:v]fps=${fps},split[a][b];[a]scale=${width}:${height}:force_original_aspect_ratio=increase,crop=${width}:${height},boxblur=30:2,eq=brightness=-0.1[bg];` +
    `[b]scale=${width}:${height}:force_original_aspect_ratio=decrease[fg];[bg][fg]overlay=(W-w)/2:(H-h)/2,tpad=stop_mode=clone:stop_duration=${duration.toFixed(2)},${TV}[v]`,
    "-map", "[v]", "-t", duration.toFixed(3), ...X264(fast), "-r", String(fps), "-an", out]);
  return out;
}

const XFADE = new Set(["fade", "fadeblack", "fadewhite", "dissolve", "slideleft", "slideright", "slideup", "slidedown",
  "smoothleft", "smoothright", "smoothup", "smoothdown", "wipeleft", "wiperight", "circleopen", "circleclose", "radial", "pixelize", "zoomin"]);
export const xfadeName = (t) => (t === "slide" ? "slideleft" : t === "none" || t === "cut" ? "fade" : XFADE.has(t) ? t : "fade");

// segs: [{file, duration}], transitions: [{type, duration}] already clamped (length n-1)
export async function joinSegments(segs, transitions, starts, out, { fps, fast }) {
  if (segs.length === 1) { fs.copyFileSync(segs[0].file, out); return out; }
  const inputs = segs.flatMap((s) => ["-i", s.file]);
  let chain = "", prev = "[0:v]";
  for (let i = 1; i < segs.length; i++) {
    const tr = transitions[i - 1];
    const label = i === segs.length - 1 ? "[v]" : `[x${i}]`;
    chain += `${prev}[${i}:v]xfade=transition=${xfadeName(tr.type)}:duration=${tr.duration.toFixed(3)}:offset=${starts[i].toFixed(3)}${label};`;
    prev = label;
  }
  await run("ffmpeg", ["-y", "-v", "error", ...inputs, "-filter_complex", chain.replace(/;$/, ""), "-map", "[v]",
    ...X264(fast), "-r", String(fps), out]);
  return out;
}

// Place every narration line at its absolute time, normalize loudness, optionally add
// music that ducks under the voice (sidechain compression).
export async function mixAudio(lines, total, out, { music, workDir, loudness = { target: -14, truePeak: -1 } }) {
  const mixed = path.join(workDir, "mix.wav");
  await mixRaw(lines, total, mixed, { music, workDir, loudness });
  await levelTo(mixed, out, loudness);
  return out;
}

// Measure the finished mix (EBU R128) and apply one static gain so it lands on the target; a limiter
// holds the true peak. Static gain keeps the dynamics the mix already has.
export async function levelTo(src, out, { target = -14, truePeak = -1 } = {}) {
  const r = spawnSync("ffmpeg", ["-hide_banner", "-nostats", "-i", src, "-af", "ebur128=peak=true:framelog=verbose", "-f", "null", "-"], { encoding: "utf8", maxBuffer: 64 << 20 });
  const sum = String(r.stderr).slice(String(r.stderr).lastIndexOf("Summary:"));
  const I = parseFloat(/I:\s+(-?[\d.]+)\s+LUFS/.exec(sum)?.[1] ?? "NaN");
  if (!Number.isFinite(I) || I <= -69) { fs.copyFileSync(src, out); return { gain: 0, measured: null }; }   // silence: nothing to level
  const gain = Math.max(-20, Math.min(20, target - I));
  const limit = Math.min(1, 10 ** ((truePeak - 0.6) / 20));
  // the limiter works on 4x oversampled audio so inter-sample peaks stay under the ceiling
  await run("ffmpeg", ["-y", "-v", "error", "-i", src, "-af",
    `volume=${gain.toFixed(2)}dB,aresample=192000,alimiter=limit=${limit.toFixed(4)}:level=disabled:attack=3:release=60,aresample=48000`, "-ar", "48000", out]);
  return { gain, measured: I };
}

async function mixRaw(lines, total, out, { music, workDir, loudness }) {
  const voice = path.join(workDir, "narration.wav");
  if (!lines.length) {
    await run("ffmpeg", ["-y", "-v", "error", "-f", "lavfi", "-i", "anullsrc=r=48000:cl=stereo", "-t", total.toFixed(3), voice]);
  } else {
    // amix of many inputs is fine; batches keep the command line sane
    const filterFile = path.join(workDir, "narration.filter");
    // l.volume: sound effects sit under the voice
    const parts = lines.map((l, i) => `[${i}:a]${l.volume != null ? `volume=${l.volume},` : ""}adelay=${Math.round(l.at * 1000)}:all=1[d${i}]`);
    const filter = parts.join(";\n") + ";\n" + lines.map((_, i) => `[d${i}]`).join("") +
      // bounded pad (not apad + atrim): an endless apad feeding loudnorm occasionally never terminated
      `amix=inputs=${lines.length}:normalize=0:dropout_transition=0,apad=whole_dur=${total.toFixed(3)},atrim=0:${total.toFixed(3)},` +
      `loudnorm=I=${loudness.target}:TP=${Math.min(-1.5, loudness.truePeak - 0.5)}:LRA=11,aresample=48000,aformat=channel_layouts=stereo[a]`;
    fs.writeFileSync(filterFile, filter);
    await run("ffmpeg", ["-y", "-v", "error", ...lines.flatMap((l) => ["-i", l.wav]), ...filterScriptArgs(filterFile),
      "-map", "[a]", "-t", total.toFixed(3), voice]);
  }
  if (!music?.file) { fs.copyFileSync(voice, out); return out; }
  if (!fs.existsSync(music.file)) throw new Error(`music file not found: ${music.file}`);
  const fadeOut = Math.max(0, total - 2.5).toFixed(2);
  const duck = music.duck === false ? `[m]anull[md]` :
    `[m][sc]sidechaincompress=threshold=${music.threshold ?? 0.03}:ratio=${music.ratio ?? 12}:attack=${music.attack ?? 30}:release=${music.release ?? 450}:makeup=1[md]`;
  await run("ffmpeg", ["-y", "-v", "error", "-i", voice, "-stream_loop", "-1", "-i", music.file, "-filter_complex",
    `[0:a]asplit[v][sc];[1:a]aresample=48000,aformat=channel_layouts=stereo,atrim=0:${total.toFixed(3)},volume=${music.volume},` +
    `afade=t=in:d=1.5,afade=t=out:st=${fadeOut}:d=2.5[m];${duck};[v][md]amix=inputs=2:normalize=0:duration=first,alimiter=limit=0.95[a]`,
    "-map", "[a]", "-t", total.toFixed(3), out]);
  return out;
}

export function formatSize(name, base) {
  const [a, b] = FORMATS[name];
  const long = Math.max(base.width, base.height), short = Math.min(base.width, base.height); // 1920, 1080
  if (a > b) return { w: long, h: even(long * b / a) };
  if (a === b) return { w: short, h: short };
  return { w: short, h: even(short * b / a) };
}
const even = (x) => Math.round(x / 2) * 2;

// The aspect name of the recorded master (16x9 normally, 9x16 for vertical-first styles).
export function masterAspect(base) {
  const r = base.width / base.height;
  let best = "16x9", err = Infinity;
  for (const [k, [a, b]] of Object.entries(FORMATS)) { const e = Math.abs(a / b - r); if (e < err) { err = e; best = k; } }
  return best;
}

// How the master is placed inside another output size.
export function layoutFor(fmt, size, base) {
  const ar = size.w / size.h, B = base.width / base.height;
  const vertical = size.h > size.w;
  if (Math.abs(ar - B) < 0.01) {
    return { filter: size.w === base.width ? null : `scale=${size.w}:${size.h}:flags=lanczos`, captionBottom: Math.round(size.h * (vertical ? 0.13 : 0.05)),
      geom: { s: size.w / base.width, ox: 0, oy: 0 } };
  }
  const fit = fmt.fit || "blur";
  if (fit === "crop") {
    const focus = fmt.focus ?? 0.5;
    let cw = base.width, ch = base.height;
    if (ar < B) cw = Math.min(base.width, even(base.height * ar)); else ch = Math.min(base.height, even(base.width / ar));
    const cx = Math.round((base.width - cw) * focus), cy = Math.round((base.height - ch) * (fmt.focusY ?? 0.5));
    return { filter: `crop=${cw}:${ch}:${cx}:${cy},scale=${size.w}:${size.h}:flags=lanczos`,
      captionBottom: Math.round(size.h * (vertical ? 0.12 : 0.06)), geom: { s: size.w / cw, ox: -cx * size.w / cw, oy: -cy * size.w / cw } };
  }
  // blur: whole frame fitted inside, blurred copy fills the rest; captions go under the video when there is room
  let fw = size.w, fh = even(size.w / B);
  if (fh > size.h) { fh = size.h; fw = even(size.h * B); }
  const x = Math.round((size.w - fw) / 2);
  const y = Math.max(0, Math.round((size.h - fh) / 2 - (fh < size.h ? size.h * 0.05 : 0)));
  const below = size.h - (y + fh);
  return {
    filter: `split[a][b];[a]scale=${size.w}:${size.h}:force_original_aspect_ratio=increase,crop=${size.w}:${size.h},boxblur=28:2,eq=brightness=-0.12[bg];` +
      `[b]scale=${fw}:${fh}:flags=lanczos[fg];[bg][fg]overlay=${x}:${y}`,
    captionBottom: below > size.h * 0.2 ? Math.max(Math.round(size.h * 0.06), below - Math.round(size.h * 0.16)) : Math.round(size.h * 0.06),
    geom: { s: fw / base.width, ox: x, oy: y },
  };
}

// Render caption cues to transparent PNGs with the browser (CJK-safe fonts, real line wrap).
export async function renderCaptionPNGs(browser, cues, size, dir, style = {}, { maxWidth } = {}) {
  mkdirp(dir);
  const ctx = await browser.newContext({ viewport: { width: size.w, height: size.h }, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  const fs_ = Math.round(Math.min(size.w, size.h) * (style.scale ?? 1) * (size.w > size.h ? 0.034 : size.w === size.h ? 0.042 : 0.046));
  // style.stroke: outlined meme-style text on no box
  const stroke = style.stroke ? `-webkit-text-stroke:${Math.max(2, Math.round(fs_ * 0.1))}px ${style.stroke};paint-order:stroke fill;text-shadow:0 ${Math.round(fs_ * 0.06)}px 0 ${style.stroke};` : "";
  await page.setContent(`<html><head><style>
    html,body{margin:0;background:transparent}
    #c{display:inline-block;max-width:${Math.round(Math.min(size.w * 0.86, maxWidth ?? Infinity))}px;padding:${Math.round(fs_ * 0.38)}px ${Math.round(fs_ * 0.8)}px;border-radius:${Math.round(fs_ * 0.4)}px;
      background:${style.background || "rgba(8,8,12,.78)"};color:${style.color || "#fff"};text-align:center;
      font:${style.weight || 650} ${fs_}px/1.38 ${style.font || `"Pretendard","Apple SD Gothic Neo","Noto Sans KR","Noto Sans CJK KR",ui-sans-serif,system-ui,-apple-system,sans-serif`};
      word-break:keep-all;letter-spacing:-.005em;text-shadow:0 1px 2px rgba(0,0,0,.5);${stroke}${style.uppercase ? "text-transform:uppercase;" : ""}}
  </style></head><body><div id="c"></div></body></html>`);
  await page.evaluate(() => document.fonts.ready);
  const out = [];
  for (let i = 0; i < cues.length; i++) {
    const f = path.join(dir, `cap${String(i).padStart(4, "0")}.png`);
    await page.evaluate((lines) => {
      const c = document.getElementById("c");
      c.textContent = "";
      lines.forEach((l, k) => { if (k) c.appendChild(document.createElement("br")); c.appendChild(document.createTextNode(l)); });
    }, cues[i].lines);
    // keep-all (Korean) can refuse to wrap: shrink the font until the box fits the allowed width
    const limit = Math.min(size.w * 0.86, maxWidth ?? Infinity) + 1;
    await page.evaluate(([limit, base]) => {
      const c = document.getElementById("c");
      let fsz = base;
      c.style.fontSize = fsz + "px";
      while (c.getBoundingClientRect().width > limit && fsz > base * 0.6) { fsz *= 0.94; c.style.fontSize = fsz + "px"; }
    }, [limit, fs_]);
    await page.locator("#c").screenshot({ path: f, omitBackground: true });
    const bb = await page.locator("#c").boundingBox();
    out.push({ ...cues[i], png: f, w: Math.round(bb.width), h: Math.round(bb.height) });
  }
  await ctx.close();
  return out;
}

// Word-highlighted captions: every caption chunk is rendered once per word (the same box, a
// different word lit), as full-width transparent strips. The strips form one image sequence
// (ffconcat with durations), so ffmpeg overlays a single caption track however many words there are.
//   words: {mode: highlight | pop, color, background, dim, scale}
export async function renderWordCaptions(browser, cues, size, dir, style = {}, words = {}, { maxWidth, total } = {}) {
  fs.rmSync(dir, { recursive: true, force: true });
  mkdirp(dir);
  const pop = words.mode === "pop";
  const fs_ = Math.round(Math.min(size.w, size.h) * (style.scale ?? 1) * (pop ? 1.25 : 1) * (size.w > size.h ? 0.034 : size.w === size.h ? 0.042 : 0.046));
  const stripH = Math.round(fs_ * (pop ? 3.4 : 5));
  const limit = Math.round(Math.min(size.w * 0.86, maxWidth ?? Infinity));
  const ctx = await browser.newContext({ viewport: { width: size.w, height: stripH }, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  const stroke = style.stroke ? `-webkit-text-stroke:${Math.max(2, Math.round(fs_ * 0.1))}px ${style.stroke};paint-order:stroke fill;text-shadow:0 ${Math.round(fs_ * 0.06)}px 0 ${style.stroke};` : "";
  const hl = words.color || "#ffd84d";
  const dim = words.dim ?? (style.stroke ? 1 : 0.62);
  const grow = words.scale ?? (pop ? 1.12 : 1);
  await page.setContent(`<html><head><style>
    html,body{margin:0;background:transparent;height:100%}
    body{display:flex;align-items:flex-end;justify-content:center}
    #c{display:inline-block;max-width:${limit}px;padding:${Math.round(fs_ * 0.38)}px ${Math.round(fs_ * 0.8)}px;border-radius:${Math.round(fs_ * 0.4)}px;
      background:${style.background || "rgba(8,8,12,.78)"};color:${style.color || "#fff"};text-align:center;
      font:${style.weight || 650} ${fs_}px/1.38 ${style.font || `"Pretendard","Apple SD Gothic Neo","Noto Sans KR","Noto Sans CJK KR",ui-sans-serif,system-ui,-apple-system,sans-serif`};
      word-break:keep-all;letter-spacing:-.005em;text-shadow:0 1px 2px rgba(0,0,0,.5);${stroke}${style.uppercase ? "text-transform:uppercase;" : ""}}
    .w{display:inline-block;white-space:nowrap;border-radius:${Math.round(fs_ * 0.18)}px}
    .w.todo{opacity:${dim}}
    .w.on{color:${hl};${words.background ? `background:${words.background};box-shadow:0 0 0 ${Math.round(fs_ * 0.12)}px ${words.background};` : ""}transform:scale(${grow})}
    #c.punch{transform:scale(1.1);transform-origin:50% 100%}
  </style></head><body><div id="c"></div></body></html>`);
  await page.evaluate(() => document.fonts.ready);
  const blank = path.join(dir, "blank.png");
  await page.evaluate(() => { document.getElementById("c").style.visibility = "hidden"; });
  await page.screenshot({ path: blank, omitBackground: true });
  await page.evaluate(() => { document.getElementById("c").style.visibility = ""; });

  const states = [];   // {png, start}
  const out = [];
  let n = 0;
  const shot = async (start) => {
    const f = path.join(dir, `w${String(n++).padStart(5, "0")}.png`);
    await page.screenshot({ path: f, omitBackground: true });
    states.push({ png: f, start });
  };
  let prevEnd = 0;
  for (const cue of cues) {
    if (!cue.words?.length || cue.end <= cue.start) continue;
    // build the box once; shrink the font until it fits (keep-all can refuse to wrap)
    const box = await page.evaluate(([ws, limit, base]) => {
      const c = document.getElementById("c");
      c.textContent = ""; c.className = "";
      let line = 0;
      ws.forEach((w, i) => {
        if (w.line !== line) { c.appendChild(document.createElement("br")); line = w.line; }
        const s = document.createElement("span");
        s.className = "w"; s.textContent = w.text; s.dataset.i = i;
        c.appendChild(s);
        if (w.glue) c.appendChild(document.createTextNode(w.glue));
      });
      let fsz = base;
      c.style.fontSize = fsz + "px";
      while (c.getBoundingClientRect().width > limit + 1 && fsz > base * 0.6) { fsz *= 0.94; c.style.fontSize = fsz + "px"; }
      const r = c.getBoundingClientRect();
      return { w: Math.round(r.width), h: Math.round(r.height) };
    }, [cue.words, limit, fs_]);
    if (cue.start > prevEnd + 0.02) states.push({ png: blank, start: prevEnd });
    for (let i = 0; i < cue.words.length; i++) {
      const start = Math.max(i === 0 ? cue.start : cue.words[i].start, cue.start);
      if (start >= cue.end) break;
      await page.evaluate(([i, punch]) => {
        const c = document.getElementById("c");
        c.className = punch ? "punch" : "";
        c.querySelectorAll(".w").forEach((s, k) => { s.className = "w" + (k === i ? " on" : k > i ? " todo" : ""); });
      }, [i, pop && i === 0]);
      await shot(start);
      if (pop && i === 0) {   // two-frame punch-in, then settle
        const settle = Math.min(start + 0.07, cue.end, cue.words[1]?.start ?? Infinity);
        if (settle > start + 0.03) { await page.evaluate(() => { document.getElementById("c").className = ""; }); await shot(settle); }
      }
    }
    prevEnd = cue.end;
    out.push({ text: cue.text, start: cue.start, end: cue.end, w: box.w, h: box.h });
  }
  await ctx.close();
  states.push({ png: blank, start: prevEnd });
  const seq = [];
  for (const st of [{ png: blank, start: 0 }, ...states].sort((a, b) => a.start - b.start)) {
    const last = seq[seq.length - 1];
    if (last && st.start <= last.start + 1e-4) seq[seq.length - 1] = st;   // same instant: the later state wins
    else if (!last || last.png !== st.png) seq.push(st);
  }
  const end = Math.max(total ?? 0, prevEnd + 0.5);
  let text = "ffconcat version 1.0\n";
  seq.forEach((s, i) => {
    const d = Math.max(0.001, (seq[i + 1]?.start ?? end) - s.start);
    text += `${concatFile(s.png)}\nduration ${d.toFixed(4)}\n`;
  });
  text += `${concatFile(blank)}\n`;   // the concat demuxer needs the last file repeated to honour its duration
  const concat = path.join(dir, "words.ffconcat");
  fs.writeFileSync(concat, text);
  return { concat, h: stripH, cues: out, states: seq.length };
}

export function captionCuesFor(cues, cols) {
  return cues.filter((c) => c.text).flatMap((c) => chunkCue(c, cols, 2));
}

// Final file for one aspect ratio: layout + burned captions + audio + chapters.
export async function renderFormat({ master, audio, out, size, layout, captions, captionTrack, chapterMeta, fast, workDir, fps }) {
  const inputs = ["-i", master, "-i", audio];
  let graph = `[0:v]${layout.filter ? layout.filter + "," : ""}${TV}[base]`;
  // Layouts that contain their own labelled graph need a different join.
  if (layout.filter && layout.filter.includes("[a]")) graph = `[0:v]${layout.filter}[pre];[pre]${TV}[base]`;
  let prev = "[base]";
  (captions || []).forEach((c, i) => {
    inputs.push("-i", c.png);
    const lbl = `[c${i}]`;
    graph += `;[${i + 2}:v]${TVA}[k${i}];${prev}[k${i}]overlay=x=(W-w)/2:y=H-h-${layout.captionBottom}:enable='between(t,${c.start.toFixed(3)},${c.end.toFixed(3)})'${lbl}`;
    prev = lbl;
  });
  let extra = (captions || []).length;
  if (captionTrack) {   // one image-sequence input for all word-highlight states
    inputs.push("-f", "concat", "-safe", "0", "-i", captionTrack.concat);
    graph += `;[${2 + extra}:v]fps=${fps},${TVA}[capw];${prev}[capw]overlay=x=0:y=H-h-${layout.captionBottom}:eof_action=pass[cw]`;
    prev = "[cw]";
    extra++;
  }
  const meta = chapterMeta ? ["-i", chapterMeta] : [];
  const metaIdx = 2 + extra;
  const graphFile = path.join(workDir, path.basename(out) + ".filter");
  fs.writeFileSync(graphFile, graph);
  await run("ffmpeg", ["-y", "-v", "error", ...inputs, ...meta, ...filterScriptArgs(graphFile),
    "-map", prev, "-map", "1:a", ...(chapterMeta ? ["-map_metadata", String(metaIdx), "-map_chapters", String(metaIdx)] : []),
    ...X264(fast), "-r", String(fps), "-c:a", "aac", "-b:a", "192k", "-movflags", "+faststart", "-shortest", out]);
  return out;
}

export function ffmetadata(title, chapters) {
  const esc = (s) => String(s).replace(/([=;#\\\n])/g, "\\$1");
  return ";FFMETADATA1\ntitle=" + esc(title) + "\n" + chapters.map((c) =>
    `\n[CHAPTER]\nTIMEBASE=1/1000\nSTART=${Math.round(c.start * 1000)}\nEND=${Math.round(c.end * 1000)}\ntitle=${esc(c.title)}\n`).join("");
}

export async function thumbnail(video, at, out, { width = 1280, height = 720 } = {}) {
  await run("ffmpeg", ["-y", "-v", "error", "-ss", Math.max(0, at).toFixed(3), "-i", video, "-frames:v", "1",
    "-vf", `scale=${width}:${height}:flags=lanczos`, out]);
  return out;
}

export async function gif(video, { start = 0, duration = 6, width = 640, fps = 12 }, out) {
  const total = probeDuration(video);
  const d = Math.min(duration, Math.max(1, total - start));
  await run("ffmpeg", ["-y", "-v", "error", "-ss", start.toFixed(3), "-t", d.toFixed(3), "-i", video, "-filter_complex",
    `fps=${fps},scale=${width}:-1:flags=lanczos,split[a][b];[a]palettegen=stats_mode=diff:max_colors=160[p];[b][p]paletteuse=dither=bayer:bayer_scale=4:diff_mode=rectangle`,
    "-loop", "0", out]);
  return out;
}
