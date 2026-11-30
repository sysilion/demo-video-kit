// The pipeline: narration first, then record each scene to fit it, then assemble.
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { spawn } from "node:child_process";
import { buildCues, chapters as makeChapters, clampTransition, placeCues, timeline, round } from "./timing.mjs";
import { synthAll } from "./tts/index.mjs";
import { launchBrowser, recordScene } from "./record.mjs";
import { captionCuesFor, encodeClip, encodeFrames, ffmetadata, formatSize, gif, joinSegments, layoutFor, mixAudio,
  renderCaptionPNGs, renderFormat, thumbnail } from "./compose.mjs";
import { toSRT, toVTT } from "./captions.mjs";
import { findForbidden, findMissing, ocrVideo } from "./check.mjs";
import { fmtClock, mkdirp, probeDuration, sh, sleep } from "./util.mjs";

export function outDir(sb, { preview } = {}) {
  return path.join(sb.outputs.dir, sb.name, preview ? `preview-${sb.lang}` : sb.lang);
}

const MIME = { ".html": "text/html; charset=utf-8", ".css": "text/css", ".js": "text/javascript", ".json": "application/json",
  ".png": "image/png", ".jpg": "image/jpeg", ".svg": "image/svg+xml", ".webp": "image/webp", ".woff2": "font/woff2", ".ico": "image/x-icon" };

// Static file server for `serve: ./site` → {{base}} in URLs.
function serveStatic(dir) {
  return new Promise((resolve) => {
    const srv = http.createServer((req, res) => {
      let p = decodeURIComponent(new URL(req.url, "http://x").pathname);
      let f = path.join(dir, p);
      if (!f.startsWith(dir)) { res.writeHead(403).end(); return; }
      if (fs.existsSync(f) && fs.statSync(f).isDirectory()) f = path.join(f, "index.html");
      if (!fs.existsSync(f)) { res.writeHead(404).end("not found"); return; }
      res.writeHead(200, { "content-type": MIME[path.extname(f)] || "application/octet-stream" });
      fs.createReadStream(f).pipe(res);
    });
    srv.listen(0, "127.0.0.1", () => resolve({ url: `http://127.0.0.1:${srv.address().port}`, close: () => srv.close() }));
  });
}

async function startServers(sb, log) {
  const closers = [];
  let base = sb.baseUrl;
  if (sb.serve) {
    const s = await serveStatic(sb.serve);
    closers.push(s.close);
    base = base || s.url;
    log(`   serving ${path.relative(process.cwd(), sb.serve) || "."} at ${s.url}`);
  }
  const app = sb.server;
  if (app?.command) {
    const p = spawn("sh", ["-c", app.command], { cwd: app.cwd, stdio: "ignore",
      env: { ...process.env, ...(app.env || {}) }, detached: true });
    closers.push(() => { try { process.kill(-p.pid); } catch {} });
    const ready = app.ready || app.url;
    for (let i = 0; i < (app.timeout ?? 60) * 4; i++) {
      try { if ((await fetch(ready)).ok) break; } catch {}
      await sleep(250);
    }
    base = base || app.url;
  }
  const resolveUrl = (u) => String(u).replaceAll("{{base}}", base || "").replace(/^\//, base ? base + "/" : "/");
  return { resolveUrl, close: () => closers.forEach((c) => c()) };
}

// Terminal steps with `run: true` execute for real (before recording) so the video shows true output.
function captureTerminal(scene, sb) {
  const mask = [...(sb.mask || []), ...(scene.mask || [])].map((m) => new RegExp(m, "g"));
  return scene.steps.map((st) => {
    let out = st.output ?? "";
    if (st.run && st.cmd) {
      try {
        out = sh("sh", ["-c", st.exec || st.cmd], { cwd: st.cwd || sb.baseDir, env: { ...process.env, ...(st.env || {}), FORCE_COLOR: "0", NO_COLOR: "1" } });
      } catch (e) {
        if (!st.allowFail) throw new Error(`terminal step failed: ${st.cmd}\n${e.message}`);
        out = e.message.split("\n").slice(1).join("\n");
      }
    }
    out = String(out).replace(/\x1b\[[0-9;]*[A-Za-z]/g, "").replace(/\s+$/, "");
    for (const re of mask) out = out.replace(re, "••••••");
    let lines = out ? out.split("\n") : [];
    if (st.maxLines && lines.length > st.maxLines) lines = [...lines.slice(0, st.maxLines), "…"];
    return { ...st, lines };
  });
}

async function narrate(sb, log, work) {
  const cache = path.join(sb.baseDir, ".dvk-cache", "tts");
  const flat = sb.scenes.flatMap((s) => s.lines.map((l) => l.say));
  log(`2/6 narration: ${flat.length} lines via ${sb.voice.backend} (${sb.voice.voice})`);
  const { results, voice } = await synthAll(flat, sb.voice, cache, {
    onFallback: (e, fb) => log(`   ! ${sb.voice.backend} failed (${e.message.split("\n")[0]}); falling back to ${fb.backend} (${fb.voice})`),
  });
  let k = 0;
  const narr = {};
  for (const s of sb.scenes) {
    const r = results.slice(k, k + s.lines.length); k += s.lines.length;
    const { cues, audio } = buildCues(r.map((x) => x.duration), { lead: s.lead ?? sb.timing.lead, gap: s.gap ?? sb.timing.gap });
    narr[s.id] = { audio, cues: cues.map((c, i) => ({ ...c, text: s.lines[i].caption, said: s.lines[i].say, wav: r[i].wav })) };
  }
  fs.writeFileSync(path.join(work, "narration.json"), JSON.stringify({ voice, narr }, null, 2));
  return { narr, voice };
}

export async function build(sb, { preview = null, fast = false, check = true, log = console.log, only } = {}) {
  const t00 = Date.now();
  const scenes = preview ? sb.scenes.filter((s) => preview.includes(s.id)) : only ? sb.scenes.filter((s) => only.includes(s.id)) : sb.scenes;
  if (!scenes.length) throw new Error(`no scene matches ${preview || only} (have: ${sb.scenes.map((s) => s.id).join(", ")})`);
  const isPreview = !!preview;
  fast = fast || isPreview;
  const dir = mkdirp(outDir(sb, { preview: isPreview }));
  const work = mkdirp(path.join(dir, "work"));
  const base = isPreview ? { ...sb.video, width: Math.round(sb.video.width / 2), height: Math.round(sb.video.height / 2) } : sb.video;
  const sbx = { ...sb, scenes };
  log(`dvk ${isPreview ? "preview" : "build"}: ${sb.title} [${sb.lang}] → ${dir}`);

  log("1/6 prepare");
  const term = {};
  for (const s of scenes) if (s.type === "terminal") term[s.id] = captureTerminal(s, sb);
  const { narr, voice } = await narrate(sbx, log, work);

  const srv = await startServers(sb, log);
  const browser = await launchBrowser();
  const segs = [], recs = {};
  const warn = (m) => log(`   ! ${m}`);
  try {
    log(`3/6 recording ${scenes.length} scene(s)`);
    const encodes = [];
    for (const s of scenes) {
      const n = narr[s.id];
      const seg = path.join(work, `seg-${s.id}.mp4`);
      let duration, actionsEnd = 0, text = "";
      if (s.type === "video") {
        const clipLen = probeDuration(s.src) - (s.start || 0);
        duration = round(s.duration === "clip" ? Math.max(clipLen, n.audio) : s.duration ?? Math.max(n.audio + (s.hold ?? sb.timing.hold), 2));
        encodes.push(encodeClip(s, seg, { ...base, duration, fast }));
      } else {
        const rec = await recordScene(browser, s, sb, { cues: n.cues, audio: n.audio, dir: path.join(work, `rec-${s.id}`),
          scale: isPreview ? 0.5 : 1, warn, resolveUrl: srv.resolveUrl, termSteps: term[s.id] });
        duration = rec.duration; actionsEnd = rec.actionsEnd; text = rec.text;
        encodes.push(encodeFrames(rec.concat, seg, { ...base, duration, fast }));
        if (rec.frames < duration * 3 && s.type === "browser") warn(`${s.id}: only ${rec.frames} frames captured`);
      }
      if (n.audio > duration + 0.05) warn(`${s.id}: narration (${n.audio}s) longer than scene (${duration}s)`);
      recs[s.id] = { duration, actionsEnd, audio: n.audio, text };
      segs.push({ id: s.id, file: seg, duration });
      log(`   ${s.id.padEnd(14)} ${s.type.padEnd(8)} narration ${n.audio.toFixed(1).padStart(5)}s  actions ${actionsEnd.toFixed(1).padStart(5)}s  → ${duration.toFixed(1)}s`);
    }
    await Promise.all(encodes);

    log("4/6 assemble");
    const fps = sb.video.fps;
    const wantX = scenes.slice(0, -1).map((s) => (s.transition.type === "none" || isPreview ? 1 / fps : s.transition.duration));
    const tl = timeline(segs.map((s) => s.duration), wantX);
    const trs = tl.transitions.map((x, i) => ({ type: isPreview ? "none" : scenes[i].transition.type, duration: Math.max(x, 1 / fps) }));
    const master = path.join(work, "master.mp4");
    await joinSegments(segs, trs, tl.starts, master, { fps, fast });
    const total = round(probeDuration(master));

    const lines = scenes.flatMap((s, i) => narr[s.id].cues.map((c) => ({ wav: c.wav, at: tl.starts[i] + c.start })));
    const audio = path.join(work, "audio.m4a.wav");
    await mixAudio(lines, total, audio, { music: isPreview ? null : sb.music, workDir: work });

    // captions
    const placed = placeCues(scenes.map((s) => narr[s.id].cues), tl.starts).filter((c) => c.text);
    const outputs = { files: {} };
    const stem = path.join(dir, sb.name);
    const srtCues = captionCuesFor(placed, sb.captions.maxChars);
    if (sb.captions.srt !== false) fs.writeFileSync(`${stem}.srt`, toSRT(srtCues)), (outputs.files.srt = `${stem}.srt`);
    if (sb.captions.vtt !== false) fs.writeFileSync(`${stem}.vtt`, toVTT(srtCues)), (outputs.files.vtt = `${stem}.vtt`);

    // chapters
    const chs = makeChapters(scenes, tl.starts, total, { minLength: sb.outputs.chapters?.minLength ?? (isPreview ? 0 : 10) });
    let chapterMeta = null;
    if (sb.outputs.chapters !== false && chs.length) {
      fs.writeFileSync(`${stem}.chapters.txt`, chs.map((c) => `${fmtClock(c.start)} ${c.title}`).join("\n") + "\n");
      outputs.files.chapters = `${stem}.chapters.txt`;
      chapterMeta = path.join(work, "chapters.ffmeta");
      fs.writeFileSync(chapterMeta, ffmetadata(sb.title, chs));
    }

    log("5/6 render outputs");
    const formats = (isPreview ? ["16x9"] : sb.outputs.formats).map((f) => (typeof f === "string" ? { aspect: f } : f));
    for (const fmt of formats) {
      const size = isPreview ? { w: base.width, h: base.height } : formatSize(fmt.aspect, sb.video);
      const layout = layoutFor(fmt, size, base);
      let caps = [];
      if (sb.captions.burn !== false && placed.length) {
        const cols = Math.round(sb.captions.maxChars * (size.w < size.h ? 0.62 : size.w === size.h ? 0.8 : 1));
        caps = await renderCaptionPNGs(browser, captionCuesFor(placed, cols), size, path.join(work, `caps-${fmt.aspect}`), sb.captions.style);
      }
      const file = fmt.aspect === "16x9" ? `${stem}.mp4` : `${stem}-${fmt.aspect}.mp4`;
      await renderFormat({ master, audio, out: file, size, layout, captions: caps, chapterMeta, fast, workDir: work, fps });
      outputs.files[fmt.aspect] = file;
      log(`   ${fmt.aspect.padEnd(5)} ${size.w}x${size.h}  ${file}`);
    }
    const main = outputs.files["16x9"] || Object.values(outputs.files).find((f) => f.endsWith(".mp4"));

    if (!isPreview) {
      const th = sb.outputs.thumbnail;
      if (th !== false) {
        const i = th.scene ? scenes.findIndex((s) => s.id === th.scene) : Math.max(0, scenes.findIndex((s) => s.type === "card"));
        const at = tl.starts[Math.max(0, i)] + (th.at ?? Math.min(2.5, segs[Math.max(0, i)].duration * 0.6));
        outputs.files.thumbnail = await thumbnail(master, at, `${stem}.thumbnail.png`);
      }
      const g = sb.outputs.gif;
      if (g !== false) {
        const i = g.scene ? scenes.findIndex((s) => s.id === g.scene) : scenes.findIndex((s) => s.type === "browser");
        const start = g.start ?? (i >= 0 ? tl.starts[i] : 0);
        outputs.files.gif = await gif(main, { start, duration: g.duration ?? 8, width: g.width ?? 720, fps: g.fps ?? 12 }, `${stem}.preview.gif`);
      }
    }

    const report = {
      title: sb.title, lang: sb.lang, voice: { backend: voice.backend, voice: voice.voice }, total,
      built: new Date().toISOString(), seconds: round((Date.now() - t00) / 1000), preview: isPreview,
      scenes: scenes.map((s, i) => ({ id: s.id, type: s.type, start: tl.starts[i], duration: recs[s.id].duration,
        narration: recs[s.id].audio, actions: recs[s.id].actionsEnd, lines: s.lines.length })),
      chapters: chs, files: outputs.files,
    };
    const texts = Object.fromEntries(scenes.map((s) => [s.id, {
      dom: recs[s.id].text, narration: s.lines.map((l) => l.say).join("\n"), captions: s.lines.map((l) => l.caption || "").join("\n"),
      terminal: (term[s.id] || []).map((st) => [st.cmd, ...st.lines].join("\n")).join("\n"),
    }]));
    fs.writeFileSync(path.join(dir, "report.json"), JSON.stringify(report, null, 2));
    fs.writeFileSync(path.join(work, "texts.json"), JSON.stringify(texts, null, 2));
    log(`6/6 done in ${report.seconds}s: ${main} (${fmtClock(total)}, ${total.toFixed(1)}s)`);
    printTable(report, log);
    if (check && !isPreview) {
      const res = await runCheck(sb, { dir, log });
      report.check = res;
      fs.writeFileSync(path.join(dir, "report.json"), JSON.stringify(report, null, 2));
      if (!res.ok) { const e = new Error(`check failed: ${res.problems.length} problem(s)`); e.report = report; throw e; }
    }
    return report;
  } finally {
    await browser.close().catch(() => {});
    srv.close();
  }
}

export function printTable(report, log = console.log) {
  log("\n  scene          type      start   narration  actions  duration");
  for (const s of report.scenes) {
    log(`  ${s.id.padEnd(14)} ${s.type.padEnd(8)} ${fmtClock(s.start).padStart(6)}  ${s.narration.toFixed(1).padStart(8)}s ${s.actions.toFixed(1).padStart(7)}s ${s.duration.toFixed(1).padStart(8)}s`);
  }
  log(`  ${"total".padEnd(14)} ${"".padEnd(8)} ${"".padStart(6)}  ${"".padStart(9)} ${"".padStart(8)} ${report.total.toFixed(1).padStart(8)}s\n`);
}

// Runs against an existing build directory (report.json + texts.json + the mp4).
export async function runCheck(sb, { dir = outDir(sb), log = console.log, ocr } = {}) {
  const report = JSON.parse(fs.readFileSync(path.join(dir, "report.json"), "utf8"));
  const texts = JSON.parse(fs.readFileSync(path.join(dir, "work", "texts.json"), "utf8"));
  const cfg = sb.check;
  const sources = [];
  for (const [scene, t] of Object.entries(texts)) {
    sources.push({ kind: "dom", scene, where: `${scene} (page text)`, text: t.dom });
    sources.push({ kind: "narration", scene, where: `${scene} (narration)`, text: t.narration });
    sources.push({ kind: "captions", scene, where: `${scene} (captions)`, text: t.captions });
    if (t.terminal) sources.push({ kind: "dom", scene, where: `${scene} (terminal output)`, text: t.terminal });
  }
  const video = report.files["16x9"] || Object.values(report.files).find((f) => String(f).endsWith(".mp4"));
  const useOcr = ocr ?? cfg.ocr;
  let ocrInfo = "off";
  if (useOcr !== false && video) {
    log(`check: OCR every ${cfg.sampleEvery}s of ${path.basename(video)}`);
    const r = await ocrVideo(video, { every: cfg.sampleEvery, lang: sb.lang, workDir: path.join(dir, "work"),
      scenes: report.scenes, starts: report.scenes.map((s) => s.start) });
    if (r.skipped) { ocrInfo = r.skipped; if (useOcr === true) throw new Error(r.skipped); }
    else {
      ocrInfo = `${r.frames.length} frames, tesseract ${r.langs.join("+")}` + (r.missingLangs.length ? ` (missing: ${r.missingLangs.join(",")}; brew install tesseract-lang)` : "");
      for (const f of r.frames) sources.push({ kind: "ocr", scene: f.scene, where: `${f.scene} @${fmtClock(f.t)} (OCR)`, text: f.text });
    }
  }
  const forbidden = findForbidden(sources, { forbid: cfg.forbid || [], secrets: cfg.secrets !== false });
  const expected = [
    ...(cfg.expect || []).map((e) => (typeof e === "string" ? { text: e } : e)),
    ...sb.scenes.flatMap((s) => (s.expect || []).map((e) => ({ text: e, scene: s.id }))),
  ].filter((e) => !e.scene || texts[e.scene]);
  const missing = findMissing(sources, expected);
  const problems = [
    ...forbidden.map((h) => `FORBIDDEN ${h.rule}: "${h.match}" in ${h.where}`),
    ...missing.map((m) => `MISSING expected text "${m.text}"${m.scene ? ` in scene ${m.scene}` : ""}`),
  ];
  log(`check: ${sources.length} text sources (OCR: ${ocrInfo}), ${expected.length} expectations`);
  for (const p of problems) log(`  ✗ ${p}`);
  if (!problems.length) log("  ✓ no forbidden strings, all expected text found");
  printTable(report, log);
  return { ok: !problems.length, problems, ocr: ocrInfo };
}
