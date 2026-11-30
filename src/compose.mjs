// ffmpeg assembly: segments, transitions, narration + music mix, caption burn-in,
// aspect-ratio variants, thumbnail, GIF and chapter metadata.
import fs from "node:fs";
import path from "node:path";
import { FORMATS } from "./storyboard.mjs";
import { chunkCue } from "./captions.mjs";
import { filterScriptArgs, mkdirp, probeDuration, run } from "./util.mjs";

const X264 = (fast) => ["-c:v", "libx264", "-preset", fast ? "veryfast" : "medium", "-crf", fast ? "24" : "18", "-pix_fmt", "yuv420p"];

// pad: extra seconds of frozen last frame (used to land a cut exactly on its target length)
// frame: {inset, color} shows the recording smaller, centred on a flat colour ("product shot")
export function frameFilter(width, height, frame) {
  if (!frame?.inset || frame.inset >= 1) return `scale=${width}:${height}:flags=lanczos`;
  const w = even(width * frame.inset), h = even(height * frame.inset);
  const color = String(frame.color || "#000000").replace(/^#/, "0x");
  return `scale=${w}:${h}:flags=lanczos,pad=${width}:${height}:(ow-iw)/2:(oh-ih)/2:color=${color}`;
}

export async function encodeFrames(concat, out, { width, height, fps, duration, fast, pad = 0, frame }) {
  const tp = pad > 0.01 ? `,tpad=stop_mode=clone:stop_duration=${pad.toFixed(3)}` : "";
  await run("ffmpeg", ["-y", "-v", "error", "-f", "concat", "-safe", "0", "-i", concat,
    "-vf", `fps=${fps},${frameFilter(width, height, frame)},format=yuv420p${tp}`, "-t", (duration + pad).toFixed(3),
    ...X264(fast), "-r", String(fps), "-an", out]);
  return out;
}

// A video-clip scene: fit the clip into the frame over a blurred copy of itself; freeze the
// last frame if narration runs longer than the clip.
export async function encodeClip(scene, out, { width, height, fps, duration, fast, pad = 0 }) {
  duration += pad;
  const ss = scene.start ? ["-ss", String(scene.start)] : [];
  await run("ffmpeg", ["-y", "-v", "error", ...ss, "-i", scene.src, "-filter_complex",
    `[0:v]fps=${fps},split[a][b];[a]scale=${width}:${height}:force_original_aspect_ratio=increase,crop=${width}:${height},boxblur=30:2,eq=brightness=-0.1[bg];` +
    `[b]scale=${width}:${height}:force_original_aspect_ratio=decrease[fg];[bg][fg]overlay=(W-w)/2:(H-h)/2,tpad=stop_mode=clone:stop_duration=${duration.toFixed(2)},format=yuv420p[v]`,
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
export async function mixAudio(lines, total, out, { music, workDir }) {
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
      `loudnorm=I=-16:TP=-1.5:LRA=11,aresample=48000,aformat=channel_layouts=stereo[a]`;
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

export function captionCuesFor(cues, cols) {
  return cues.filter((c) => c.text).flatMap((c) => chunkCue(c, cols, 2));
}

// Final file for one aspect ratio: layout + burned captions + audio + chapters.
export async function renderFormat({ master, audio, out, size, layout, captions, chapterMeta, fast, workDir, fps }) {
  const inputs = ["-i", master, "-i", audio];
  let graph = `[0:v]${layout.filter ? layout.filter + "," : ""}format=yuv420p[base]`;
  // Layouts that contain their own labelled graph need a different join.
  if (layout.filter && layout.filter.includes("[a]")) graph = `[0:v]${layout.filter}[pre];[pre]format=yuv420p[base]`;
  let prev = "[base]";
  (captions || []).forEach((c, i) => {
    inputs.push("-i", c.png);
    const lbl = `[c${i}]`;
    graph += `;${prev}[${i + 2}:v]overlay=x=(W-w)/2:y=H-h-${layout.captionBottom}:enable='between(t,${c.start.toFixed(3)},${c.end.toFixed(3)})'${lbl}`;
    prev = lbl;
  });
  const meta = chapterMeta ? ["-i", chapterMeta] : [];
  const metaIdx = 2 + (captions || []).length;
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
