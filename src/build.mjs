// The pipeline: narration first, then record each scene to fit it, then assemble.
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { spawn } from "node:child_process";
import { buildCues, chapters as makeChapters, placeCues, timeline, round } from "./timing.mjs";
import { estimateActions, plan } from "./planner.mjs";
import { addShortVariants } from "./shorten.mjs";
import { pronounce } from "./storyboard.mjs";
import { runSetup } from "./setup.mjs";
import { hasVhs, renderVhs } from "./vhs.mjs";
import { synthAll } from "./tts/index.mjs";
import { launchBrowser, popTime, preflightScene, recordScene } from "./record.mjs";
import { ensureSfx, sfxEvents } from "./sfx.mjs";
import { canvasColor } from "./styles.mjs";
import { captionCuesFor, encodeClip, encodeFrames, ffmetadata, formatSize, gif, joinSegments, layoutFor, masterAspect, mixAudio,
  padSegment, renderCaptionPNGs, renderFormat, renderWordCaptions, thumbnail } from "./compose.mjs";
import { popCues, toSRT, toVTT, toWordVTT, wordCues, wordsConfig } from "./captions.mjs";
import { findForbidden, findMissing, ocrVideo } from "./check.mjs";
import { captionArea, findIntrusions, intersects, zonesFor } from "./safezones.mjs";
import { fmtClock, mkdirp, probeDuration, sh, sleep } from "./util.mjs";
import { exportTimeline } from "./export.mjs";
import { runQa } from "./qa.mjs";
import { atRate, lineKey, prepareRecorded } from "./voice.mjs";
import { alignCuts, analyzeBeats, beatGrid, nearest, snapToBeat } from "./beats.mjs";
import { compressClip, frameGaps, idleSummary, mapFrom, planIdle, remapConcat, remapCues, renderBadge, stillSpans } from "./idle.mjs";
import { desktopSupport, fallbackScene, recordDesktop } from "./desktop.mjs";
import { appFingerprint, cacheConfig, codeFingerprint, digest, fingerprintPath, markPreflight, preflightKey, preflightPassed,
  SceneCache, sceneCacheable, sceneKey } from "./cache.mjs";

// out/<name>/<lang>[-<style>][-<N>s]/
export function outDir(sb, { preview, target } = {}) {
  const tag = [sb.lang, sb.style, target ? `${target}s` : null].filter(Boolean).join("-");
  return path.join(sb.outputs.dir, sb.name, preview ? `preview-${tag}` : tag);
}

const MIME = { ".html": "text/html; charset=utf-8", ".css": "text/css", ".js": "text/javascript", ".json": "application/json",
  ".png": "image/png", ".jpg": "image/jpeg", ".svg": "image/svg+xml", ".webp": "image/webp", ".woff2": "font/woff2", ".ico": "image/x-icon" };

// Static file server for `serve: ./site` → {{base}} in URLs.
export function serveStatic(dir) {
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

// setup: steps (services, seeds) + legacy `server:` + static `serve:`; returns URL resolver and closer.
export async function startServers(sb, log) {
  const closers = [];
  let base = sb.baseUrl;
  if (sb.serve) {
    const s = await serveStatic(sb.serve);
    closers.push(s.close);
    base = base || s.url;
    log(`   serving ${path.relative(process.cwd(), sb.serve) || "."} at ${s.url}`);
  }
  const steps = [...(sb.server?.command ? [{ kind: "start", start: sb.server.command, cwd: sb.server.cwd, env: sb.server.env,
    wait: sb.server.ready || sb.server.url, timeout: sb.server.timeout, name: "server" }] : []), ...(sb.setup || [])];
  if (steps.length || sb.teardown?.length) {
    try {
      const st = await runSetup(steps, sb.teardown, { cwd: sb.baseDir, env: sb.env, log });
      closers.push(st.close);
    } catch (e) { for (const c of closers) await c(); throw e; }
  }
  if (sb.server?.url) base = base || sb.server.url;
  const resolveUrl = (u) => String(u).replaceAll("{{base}}", base || "").replace(/^\/(?!\/)/, base ? base + "/" : "/");
  return { resolveUrl, base, close: async () => { for (const c of closers.reverse()) await c(); } };
}

// Terminal steps with `run: true` execute for real (before recording) so the video shows true output.
export function captureTerminal(scene, sb) {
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

const TTS_CACHE = (sb) => path.join(sb.baseDir, ".dvk-cache", "tts");

// Lines spoken by the user (voice: recorded) come from their recording; the rest is synthesized.
// One synthAll call covers every TTS line, so a fallback voice applies to the whole video.
export async function speak(sb, pairs, recorded, opts = {}) {
  const res = new Array(pairs.length), tts = [];
  for (let i = 0; i < pairs.length; i++) {
    const hit = recorded?.get(lineKey(pairs[i].scene.id, pairs[i].line.text));
    if (hit) res[i] = await atRate(hit, sb.voice.planRate ?? 1);
    else tts.push(i);
  }
  let voice = sb.voice;
  if (tts.length) {
    const r = await synthAll(tts.map((i) => pairs[i].line.say), sb.voice, TTS_CACHE(sb), opts);
    tts.forEach((i, k) => { res[i] = r.results[k]; });
    voice = r.voice;
  }
  return { results: res, voice, recorded: pairs.length - tts.length, synthesized: tts.length };
}

// Synthesize the chosen lines (at the planned rate) and lay out cues per scene.
async function narrate(sb, scenes, log, work, recorded) {
  const pairs = scenes.flatMap((s) => s.lines.map((line) => ({ scene: s, line })));
  const own = recorded ? pairs.filter((p) => recorded.has(lineKey(p.scene.id, p.line.text))).length : 0;
  log(`2/6 narration: ${pairs.length} lines${own ? `, ${own} in your recorded voice${own < pairs.length ? `, ${pairs.length - own}` : ""}` : ""}${own < pairs.length ? ` via ${sb.voice.backend} (${sb.voice.voice}${sb.voice.rate !== 1 ? `, rate ×${sb.voice.rate.toFixed(2)}` : ""})` : ""}`);
  const { results, voice } = await speak(sb, pairs, recorded, {
    onFallback: (e, fb) => log(`   ! ${sb.voice.backend} failed (${e.message.split("\n")[0]}); falling back to ${fb.backend} (${fb.voice})`),
  });
  if (voice.backend === "mock" && own < pairs.length) log("   ! narration is a silent placeholder (mock TTS): timing and captions are estimated");
  let k = 0;
  const narr = {};
  for (const s of scenes) {
    const r = results.slice(k, k + s.lines.length); k += s.lines.length;
    const { cues, audio } = buildCues(r.map((x) => x.duration), { lead: s.lead ?? sb.timing.lead, gap: s.gap ?? sb.timing.gap });
    narr[s.id] = { audio, cues: cues.map((c, i) => ({ ...c, text: s.lines[i].caption, said: s.lines[i].say, wav: r[i].wav, words: r[i].words })) };
  }
  fs.writeFileSync(path.join(work, "narration.json"), JSON.stringify({ voice, narr }, null, 2));
  return { narr, voice: { ...voice, recordedLines: own, ttsLines: pairs.length - own } };
}

// --- length fitting ----------------------------------------------------------------------
// Synthesizes every narration variant at the base rate (cached), estimates action time and
// runs the planner. `corr` carries measured/estimated ratios from a previous recording pass.
export async function planFit(sb, scenes, target, { log = () => {}, corr = {}, recorded } = {}) {
  const est = [];
  for (const s of scenes) {
    const vars = s.variants || { medium: s.lines };
    const audio = {}, cueStarts = {};
    for (const [v, lines] of Object.entries(vars)) {
      const { results } = await speak(sb, lines.map((line) => ({ scene: s, line })), recorded);
      const { cues, audio: a } = buildCues(results.map((r) => r.duration), { lead: s.lead ?? sb.timing.lead, gap: s.gap ?? sb.timing.gap });
      audio[v] = a * (corr[s.id]?.audio ?? 1);
      cueStarts[v] = cues.map((c) => c.start);
    }
    let fixedClip = null;
    if (s.type === "video" && s.duration === "clip") fixedClip = probeDuration(s.src) - (s.start || 0);
    const c = corr[s.id]?.actions ?? 1;
    est.push({
      id: s.id, priority: s.priority, required: s.required, min: s.min, max: s.max,
      fixed: typeof s.duration === "number" ? s.duration : fixedClip,
      hold: s.hold ?? sb.timing.hold,
      transition: s.transition.type === "none" ? 0 : s.transition.duration,
      audio,
      actionsFor: (v, rate, pauseScale) => c * estimateActions(s, (cueStarts[v] || []).map((t) => t / rate),
        { pauseScale, cursorSpeed: s.cursor?.speed ?? 1 }).total,
    });
  }
  const opts = { ...(sb.lengthOpts.rate ? { rate: sb.lengthOpts.rate } : {}), ...(sb.lengthOpts.tolerance ? { tolerance: sb.lengthOpts.tolerance } : {}) };
  return plan(est, target, opts);
}

export function applyPlan(sb, scenes, p) {
  const keep = scenes.filter((s) => p.scenes.find((x) => x.id === s.id)?.included);
  const out = keep.map((s) => {
    const ps = p.scenes.find((x) => x.id === s.id);
    const lines = s.variants?.[ps.variant] ?? s.lines;
    return { ...s, lines, variant: ps.variant, hold: ps.hold - ps.extra, pauseScale: p.pauseScale,
      transition: { ...s.transition, duration: s.transition.duration * p.transScale }, plannedExtra: ps.extra };
  });
  return { scenes: out, sb: { ...sb, voice: { ...sb.voice, rate: sb.voice.rate * p.rate, planRate: p.rate } } };
}

export function printPlan(p, log = console.log) {
  log(`\n  plan for ${p.target}s → ${p.total.toFixed(1)}s ${p.within ? "✓" : "✗"} (±${Math.round(p.tolerance * 100)}%)  ` +
    `rate ×${p.rate.toFixed(2)}  holds ×${p.holdScale.toFixed(2)}  pauses ×${p.pauseScale.toFixed(2)}  transitions ×${p.transScale.toFixed(2)}`);
  log("  scene          prio  variant  narration  hold   duration");
  for (const s of p.scenes) {
    log(`  ${s.id.padEnd(14)} ${String(s.priority).padStart(4)}${s.required ? "!" : " "} ${s.included ? (s.variant || "-").padEnd(7) : "dropped"}` +
      (s.included ? `  ${s.narration.toFixed(1).padStart(8)}s ${s.hold.toFixed(1).padStart(5)}s ${s.duration.toFixed(1).padStart(8)}s` : ""));
  }
  for (const n of p.notes) log(`  · ${n}`);
  log("");
}

// Desktop scenes can only be recorded on a Mac with a screen. Elsewhere (CI, Linux) each one is
// replaced by its `fallback:` (a card, a clip, a still) or dropped, and the build carries on.
export function resolveDesktop(sb, scenes, log = () => {}, support = desktopSupport()) {
  if (support.ok || !scenes.some((s) => s.type === "desktop")) return scenes;
  return scenes.flatMap((s) => {
    if (s.type !== "desktop") return [s];
    const fb = fallbackScene(s, support.why, { baseDir: sb.baseDir });
    log(`   ! ${s.id}: desktop recording skipped (${support.why}); ${fb ? `using its fallback (${fb.type})` : "scene dropped"}`);
    return fb ? [fb] : [];
  });
}

// Step numbers for styles that want them (tutorial): every scene except intro/outro cards.
function numberSteps(scenes) {
  let n = 0;
  return scenes.map((s, i) => {
    const edge = (i === 0 || i === scenes.length - 1) && s.type === "card";
    return s.card?.stepNumbers && !edge ? { ...s, step: ++n } : s;
  });
}

// fitted: the target is a dubbed language's fit to the original length, not a cut of its own (same output folder)
export async function build(sb, { preview = null, fast = false, check = true, qa = true, log = console.log, only, target, fitted = false, autoVariants, cache = true, desktop = {} } = {}) {
  const t00 = Date.now();
  let scenes = preview ? sb.scenes.filter((s) => preview.includes(s.id)) : only ? sb.scenes.filter((s) => only.includes(s.id)) : sb.scenes;
  if (!scenes.length) throw new Error(`no scene matches ${preview || only} (have: ${sb.scenes.map((s) => s.id).join(", ")})`);
  const isPreview = !!preview;
  fast = fast || isPreview;
  target = isPreview ? null : target ?? sb.length;
  const dir = mkdirp(outDir(sb, { preview: isPreview, target: fitted ? null : target }));
  const work = mkdirp(path.join(dir, "work"));
  const base = isPreview ? { ...sb.video, width: Math.round(sb.video.width / 2), height: Math.round(sb.video.height / 2) } : sb.video;
  log(`dvk ${isPreview ? "preview" : "build"}: ${sb.title} [${sb.lang}${sb.style ? `, style ${sb.style}` : ""}${target ? `, ${target}s` : ""}] → ${dir}`);

  log("1/6 prepare");
  scenes = resolveDesktop(sb, scenes, log, desktop.support);   // `desktop` = {support, deps}: injected by tests
  if (!scenes.length) throw new Error("nothing to build: every scene was a desktop scene that cannot be recorded here");
  const skipped = [];
  const term = {};
  for (const s of scenes) if (s.type === "terminal") term[s.id] = captureTerminal(s, sb);
  // terminal line counts feed the action estimates
  scenes = scenes.map((s) => (s.type === "terminal" ? { ...s, steps: s.steps.map((st, i) => ({ ...st, lines: term[s.id][i].lines })) } : s));
  const mode = autoVariants ?? sb.lengthOpts.autoVariants;
  if (target && mode && mode !== "off") {
    scenes = scenes.map((s) => ({ ...s }));
    await addShortVariants(scenes, { mode, lang: sb.lang, cacheDir: path.join(sb.baseDir, ".dvk-cache", "llm"), log,
      authFile: sb.lengthOpts.authFile, pronounce: (t, s) => pronounce(t, s.dict) });
  }

  // your own voice: cut the take into lines (or load the per-line files); missing lines stay with TTS
  let recorded = null;
  if (sb.recording || scenes.some((s) => s.recording)) {
    recorded = await prepareRecorded(sb, scenes, { log });
    log(`   recorded voice: ${recorded.stats.found} line(s) from your recording${recorded.stats.missing ? `, ${recorded.stats.missing} fall back to TTS` : ""}`);
  }
  // incremental render cache: unchanged scenes reuse their recorded segment
  const useCache = cache && cacheConfig(sb.cache).enabled;
  const scache = useCache ? new SceneCache(sb.baseDir) : null;
  const app = useCache ? appFingerprint(sb) : null;
  const cstats = { enabled: useCache, hits: 0, misses: 0, saved: 0, reused: [], recorded: [], uncacheable: [] };

  const warn = (m) => log(`   ! ${m}`);
  // beat sync: the beats of the user's music file; cuts are nudged onto them after recording
  let beat = null;
  const bs = !isPreview && sb.music?.beatSync;
  if (bs) {
    try {
      const a = analyzeBeats(sb.music.file, { cacheDir: path.join(sb.baseDir, ".dvk-cache", "beats"), meter: bs.meter });
      if (a.beats.length >= 4) { beat = { ...bs, analysis: a, grid: beatGrid(a, 3600) }; log(`   music: ${a.bpm} BPM, ${a.beats.length} beats in ${a.duration.toFixed(1)}s (${a.engine}); cuts snap to the beat within ±${Math.round(bs.window * 1000)} ms`); }
      else warn(`beat sync: no steady beat found in ${path.basename(sb.music.file)}; cuts stay where they are`);
    } catch (e) { warn(`beat sync skipped: ${e.message.split("\n")[0]}`); }
  }
  const xOf = (s) => (s.transition.type === "none" ? 1 / sb.video.fps : s.transition.duration);
  const slackOf = (r) => Math.max(0, r.duration - Math.max(r.audio ?? 0, r.actionsEnd ?? 0) - 0.15);
  const srv = await startServers(sb, log);
  const browser = await launchBrowser();
  try {
    let plan_ = null, sbp = sb, run_ = null, corr = {};
    for (let pass = 1; pass <= (target ? 2 : 1); pass++) {
      let use = scenes;
      if (target) {
        plan_ = await planFit(sb, scenes, target, { log, corr, recorded });
        if (pass === 1 || !plan_.within) printPlan(plan_, log);
        ({ scenes: use, sb: sbp } = applyPlan(sb, scenes, plan_));
      }
      use = numberSteps(use);
      const { narr, voice } = await narrate(sbp, use, log, work, recorded);
      log(`3/6 recording ${use.length} scene(s)${pass > 1 ? " (pass 2, re-fitted with measured timings)" : ""}`);
      const recs = {};
      let elapsed = 0;   // running time, so a ticker keeps scrolling across cuts
      const recScene = {}, cutsSoFar = [];
      for (const s0 of use) {
        let s = s0;
        const n = narr[s.id];
        // pops near a downbeat land on it (the scene's start on the final timeline is known while recording)
        if (beat?.pops && s.pops?.length) s = { ...s, pops: s.pops.map((p) => {
          const at = popTime(p, n.cues), snapped = snapToBeat(elapsed + at, beat.grid.downbeats, beat.window);
          return snapped === elapsed + at ? p : { ...p, cue: undefined, delay: undefined, at: round(Math.max(0, snapped - elapsed)), onBeat: true };
        }) };
        recScene[s.id] = s;
        const useVhs = s.type === "terminal" && (s.vhs ?? (sb.terminal?.engine === "vhs")) && s.vhs !== false;
        if (useVhs && !hasVhs()) warn(`${s.id}: vhs not installed (brew install vhs); using the HTML terminal`);
        const key = scache && sceneCacheable(s, sb, app) ? sceneKey(s, sbp, { cues: n.cues, audio: n.audio, termSteps: term[s.id], app, offset: elapsed,
          scale: isPreview ? 0.5 : 1, fast, extra: { base, vhs: !!(useVhs && hasVhs()), hold: sb.timing.hold } }) : null;
        const hit = key ? scache.get(key) : null;
        const tRec = Date.now();
        if (hit) {
          recs[s.id] = { ...hit.meta, audio: n.audio, cachedSeg: hit.seg, key };
          if (hit.meta.idle?.spans?.length) { const m = mapFrom(hit.meta.idle.spans); n.cues = remapCues(n.cues, m); n.audio = recs[s.id].audio = m(n.audio); }   // the cached segment is already compressed
        } else if (useVhs && hasVhs()) {
          const tp = s.theme?.preset ?? sb.theme.preset;
          const vs = { ...(sb.vhsStyle || {}), ...(typeof s.vhs === "object" ? s.vhs : {}) };
          if (!vs.background && (sb.theme.background || s.look)) vs.background = canvasColor({ ...sb.theme, ...(s.theme || {}) }, s.look);
          const r = await renderVhs({ ...s, vhs: vs }, term[s.id], sbp, { dir: path.join(work, `vhs-${s.id}`), audio: n.audio, cueStarts: n.cues.map((c) => c.start), preset: tp });
          const duration = round(Math.max(r.duration, n.audio + (s.hold ?? sb.timing.hold)));
          recs[s.id] = { duration, actionsEnd: round(r.duration), audio: n.audio, clip: r.file,
            text: (term[s.id] || []).map((st) => [st.cmd, ...st.lines].join("\n")).join("\n") };
        } else if (s.type === "desktop") {
          // a live screen: when it cannot be recorded after all (permission, missing window) the scene is left out
          try {
            const r = await recordDesktop(s, { cues: n.cues, audio: n.audio, dir: path.join(work, `desktop-${s.id}`), hold: sb.timing.hold, fps: sb.video.fps, warn, deps: desktop.deps });
            recs[s.id] = { duration: r.duration, actionsEnd: r.actionsEnd, audio: n.audio, clip: r.file, clipStart: r.lead, text: "", recorder: r.recorder };
            // low-motion stretches of the screen recording (nothing moved while an app loaded): fast-forward or cut
            if (s.idle && typeof s.duration !== "number") {
              const still = await (desktop.deps?.stillSpans || stillSpans)(r.file, { offset: r.lead, min: s.idle.min, total: r.lead + r.duration });
              const pl = planIdle({ still, cues: n.cues, audio: n.audio, duration: r.duration, actionsEnd: r.actionsEnd, min: s.min ?? 2, cfg: s.idle });
              if (pl) {
                const out = path.join(work, `desktop-${s.id}`, "desktop.idle.mp4");
                await (desktop.deps?.compressClip || compressClip)(r.file, out, pl.spans, { offset: r.lead, duration: r.duration, fps: sb.video.fps });
                Object.assign(recs[s.id], { clip: out, clipStart: 0, duration: pl.duration, actionsEnd: pl.actionsEnd, idle: { spans: pl.spans, saved: pl.saved } });
                n.cues = pl.cues; n.audio = recs[s.id].audio = pl.audio;
                log(`   ${s.id}: ${idleSummary(pl)}`);
              }
            }
          } catch (e) {
            warn(`${e.message.split("\n")[0]}; scene left out`);
            skipped.push(s.id);
            continue;
          }
        } else if (s.type === "video") {
          const clipLen = probeDuration(s.src) - (s.start || 0);
          const duration = round(s.duration === "clip" ? Math.max(clipLen, n.audio) : s.duration ?? Math.max(n.audio + (s.hold ?? sb.timing.hold), 2));
          recs[s.id] = { duration, actionsEnd: 0, audio: n.audio, text: "" };
        } else {
          const rec = await recordScene(browser, s, sbp, { cues: n.cues, audio: n.audio, dir: path.join(work, `rec-${s.id}`),
            scale: isPreview ? 0.5 : 1, warn, resolveUrl: srv.resolveUrl, termSteps: term[s.id], offset: elapsed });
          recs[s.id] = { duration: rec.duration, actionsEnd: rec.actionsEnd, audio: n.audio, text: rec.text, concat: rec.concat, boxes: rec.boxes };
          // idle and loading compression: long gaps between change-only frames plus the recorder's wait log
          if (s.idle && s.type === "browser" && typeof s.duration !== "number") {
            const ev = rec.capture.events;
            const pl = planIdle({ still: frameGaps(rec.capture.frames.map((f) => f.t), rec.duration, s.idle.min), waits: ev.filter((e) => e.kind === "wait"),
              pauses: ev.filter((e) => e.kind === "pause"), cues: n.cues, audio: n.audio, duration: rec.duration, actionsEnd: rec.actionsEnd, min: s.min ?? 2, cfg: s.idle });
            if (pl) {
              fs.writeFileSync(rec.concat, remapConcat(rec.capture.frames, rec.duration, pl.map));
              const fast_ = s.idle.badge !== false && s.idle.mode === "speed" ? pl.spans.map((x) => ({ start: x.to, end: x.toEnd })).filter((x) => x.end - x.start >= 0.12) : [];
              const badge = fast_.length ? { png: await renderBadge(browser, path.join(work, `rec-${s.id}`, "ff.png"), { factor: pl.factor, height: base.height, text: typeof s.idle.badge === "string" ? s.idle.badge : undefined }), spans: fast_ } : null;
              Object.assign(recs[s.id], { duration: pl.duration, actionsEnd: pl.actionsEnd, badge, idle: { spans: pl.spans, saved: pl.saved },
                boxes: (rec.boxes || []).map((b) => ({ ...b, t: pl.map(b.t) })) });
              n.cues = pl.cues; n.audio = recs[s.id].audio = pl.audio;
              log(`   ${s.id}: ${idleSummary(pl)}`);
            }
          }
          if (rec.frames < rec.duration * 3 && s.type === "browser") warn(`${s.id}: only ${rec.frames} frames captured`);
        }
        const r = recs[s.id];
        if (!hit) { r.key = key; r.recSecs = (Date.now() - tRec) / 1000; }
        elapsed += r.duration - (s.transition.type === "none" ? 0 : s.transition.duration);
        if (beat && !target) {   // the cut out of this scene will be nudged onto a beat: later scenes start that much later/earlier
          cutsSoFar.push({ duration: r.duration, x: xOf(s), slack: slackOf(r) });
          elapsed += alignCuts([...cutsSoFar, { duration: 0 }], beat.grid.beats, beat).deltas[cutsSoFar.length - 1];
        }
        if (n.audio > r.duration + 0.05) warn(`${s.id}: narration (${n.audio}s) longer than scene (${r.duration}s)`);
        log(`   ${s.id.padEnd(14)} ${s.type.padEnd(8)} narration ${n.audio.toFixed(1).padStart(5)}s  actions ${r.actionsEnd.toFixed(1).padStart(5)}s  → ${r.duration.toFixed(1)}s${hit ? "  (cached)" : ""}${r.recorder ? `  (${r.recorder})` : ""}`);
      }
      use = use.map((s) => recScene[s.id] ?? s);
      if (skipped.length) use = use.filter((s) => recs[s.id]);
      if (!use.length) throw new Error("nothing was recorded");
      run_ = { use, narr, voice, recs };
      if (!target) break;
      const fps = sb.video.fps;
      const measured = timeline(use.map((s) => recs[s.id].duration), use.slice(0, -1).map((s) => (s.transition.type === "none" ? 1 / fps : s.transition.duration))).total;
      if (measured <= target * (1 + plan_.tolerance) || pass === 2) break;
      // over target: learn how far off the estimates were, and re-plan once
      for (const s of use) {
        const ps = plan_.scenes.find((x) => x.id === s.id);
        corr[s.id] = {
          actions: clampRatio(((corr[s.id]?.actions ?? 1) * (recs[s.id].actionsEnd + 0.05)) / Math.max(0.3, ps.actions + 0.05)),
          audio: clampRatio(((corr[s.id]?.audio ?? 1) * (narr[s.id].audio + 0.05)) / Math.max(0.3, ps.narration + 0.05)),
        };
      }
      log(`   measured ${measured.toFixed(1)}s > ${target}s; re-planning with measured timings`);
    }
    const { use, narr, voice, recs } = run_;
    scenes = use;

    const fps = sb.video.fps;
    const durations = scenes.map((s) => recs[s.id].duration);
    const wantX = scenes.slice(0, -1).map((s) => (s.transition.type === "none" || isPreview ? 1 / fps : s.transition.duration));
    // landing on target: spread any shortfall as frozen hold, weighted by priority
    const pads = Object.fromEntries(scenes.map((s) => [s.id, 0]));
    if (target) {
      const short = target - timeline(durations, wantX).total;
      if (short > 0.02) {
        const w = scenes.reduce((n, s) => n + (s.priority ?? 5), 0);
        for (const s of scenes) pads[s.id] = short * (s.priority ?? 5) / w;
      }
    }
    let beatInfo = null;
    if (beat) {
      const al = alignCuts(scenes.map((s, i) => ({ duration: durations[i] + pads[s.id], x: xOf(s), slack: slackOf(recs[s.id]) + pads[s.id] })), beat.grid.beats, beat);
      scenes.forEach((s, i) => { pads[s.id] += al.deltas[i]; });
      beatInfo = { bpm: beat.analysis.bpm, engine: beat.analysis.engine, window: beat.window, cuts: al.cuts, aligned: al.aligned,
        maxShift: round(Math.max(0, ...al.shifts.filter((x) => x != null).map(Math.abs))) };
      log(`   beat sync: ${al.aligned}/${al.cuts} cuts moved onto a beat (largest shift ${Math.round(beatInfo.maxShift * 1000)} ms)`);
    }
    const tRecorded = Date.now();

    // Nothing changed since the last build of this directory: every scene came from the cache and
    // the assembly inputs (captions, music, outputs, check) are identical → the files are up to date.
    const buildKey = useCache && scenes.every((s) => recs[s.id].key) ? digest(codeFingerprint(),
      scenes.map((s) => [s.id, recs[s.id].key, s.transition, s.priority, s.chapter, s.lines, round(pads[s.id])]), target ?? null, sb.title, sb.captions,
      sb.music ? [sb.music, fingerprintPath(sb.music.file)] : null, sb.outputs, sb.sfx, sb.safeZones, sb.check, sb.loudness, sb.qa ?? null, fast, isPreview) : null;
    const reportFile = path.join(dir, "report.json");
    if (buildKey && scenes.every((s) => recs[s.id].cachedSeg) && fs.existsSync(reportFile)) {
      let prev = null;
      try { prev = JSON.parse(fs.readFileSync(reportFile, "utf8")); } catch {}
      const files = Object.values(prev?.files || {});
      if (prev?.cache?.buildKey === buildKey && files.length && files.every((f) => fs.existsSync(f)) && (!check || isPreview || prev.check?.ok) && (!qa || isPreview || sb.qa === false || (prev.qa && (prev.qa.ok && (qa !== "strict" || prev.qa.strict))))) {
        const seconds = round((Date.now() - t00) / 1000);
        // measured: how long the last full build of this directory took, minus this run
        const saved = round(Math.max(0, (prev.cache.fullBuildSeconds ?? prev.seconds ?? 0) - seconds));
        const report = { ...prev, seconds, cache: { ...prev.cache, enabled: true, hits: scenes.length, misses: 0, reused: scenes.map((s) => s.id), recorded: [],
          uncacheable: [], saved, upToDate: true } };
        fs.writeFileSync(reportFile, JSON.stringify(report, null, 2));
        const main = prev.files[masterAspect(sb.video)] || files.find((f) => f.endsWith(".mp4"));
        log(`4/6 assemble: nothing changed, outputs are up to date`);
        log(`6/6 done in ${seconds}s: ${main} (${fmtClock(prev.total)}, ${prev.total.toFixed(1)}s)`);
        printTable(report, log);
        log(`  cache: ${scenes.length}/${scenes.length} scenes reused, assembly${check ? " and check" : ""} skipped; saved ~${saved.toFixed(0)}s (--no-cache to rebuild)\n`);
        return report;
      }
    }

    log("4/6 assemble");
    const segs = await Promise.all(scenes.map(async (s) => {
      const seg = path.join(work, `seg-${s.id}.mp4`);
      const r = recs[s.id];
      const pad = pads[s.id];
      if (r.cachedSeg) {
        if (Math.abs(pad) > 0.01) await padSegment(r.cachedSeg, seg, { pad, fps, fast, duration: r.duration });
        else fs.copyFileSync(r.cachedSeg, seg);
        // recordings run one after another, encodes run side by side: skipping them saves the sum of the first and the longest of the second
        cstats.hits++; cstats.saved += r.recCost ?? r.cost ?? 0; cstats.encSaved = Math.max(cstats.encSaved ?? 0, r.encCost ?? 0); cstats.reused.push(s.id);
        return { id: s.id, file: seg, duration: round(r.duration + pad) };
      }
      // cacheable scenes are encoded without the pad (the pad depends on the other scenes), then padded
      const tEnc = Date.now();
      const split = r.key && Math.abs(pad) > 0.01;
      const raw = split ? path.join(work, `seg-${s.id}.raw.mp4`) : seg;
      const p = split ? 0 : pad;
      if (r.clip) await encodeClip({ ...s, src: r.clip, start: r.clipStart ?? 0 }, raw, { ...base, duration: r.duration, fast, pad: p });
      else if (s.type === "video") await encodeClip(s, raw, { ...base, duration: r.duration, fast, pad: p });
      else await encodeFrames(r.concat, raw, { ...base, duration: r.duration, fast, pad: p,
        badge: r.badge, frame: s.type === "browser" && s.frame ? { ...s.frame, color: s.frame.color ?? canvasColor({ ...sb.theme, ...(s.theme || {}) }, s.look) } : null });
      if (r.key) {
        scache.put(r.key, raw, { duration: r.duration, actionsEnd: r.actionsEnd, text: r.text, boxes: r.boxes, idle: r.idle,
          recCost: round(r.recSecs ?? 0), encCost: round((Date.now() - tEnc) / 1000), scene: s.id, stored: new Date().toISOString() });
        if (split) await padSegment(raw, seg, { pad, fps, fast, duration: r.duration });
        cstats.misses++; cstats.recorded.push(s.id);
      } else if (useCache) cstats.uncacheable.push(s.id);
      return { id: s.id, file: seg, duration: round(r.duration + pad) };
    }));
    const tl = timeline(segs.map((s) => s.duration), wantX);
    const trs = tl.transitions.map((x, i) => ({ type: isPreview ? "none" : scenes[i].transition.type, duration: Math.max(x, 1 / fps) }));
    const master = path.join(work, "master.mp4");
    await joinSegments(segs, trs, tl.starts, master, { fps, fast });
    const total = round(probeDuration(master));

    const lines = scenes.flatMap((s, i) => narr[s.id].cues.map((c) => ({ wav: c.wav, at: tl.starts[i] + c.start })));
    // synthesized sound effects (transitions, pops, punchlines) when the style asks for them
    const sfx = sfxEvents(scenes, tl.starts, Object.fromEntries(scenes.map((s) => [s.id, narr[s.id].cues])), sb.sfx, popTime);
    // downbeat emphasis: a pop that lands on a downbeat sounds a little louder
    if (beat?.pops) for (const e of sfx) { const b = e.name === "pop" ? nearest(beat.grid.downbeats, e.at) : null; if (b != null && Math.abs(b - e.at) <= 0.06) e.volume = round((e.volume ?? 1) * 1.4); }
    for (const e of sfx) lines.push({ wav: await ensureSfx(e.name, path.join(sb.baseDir, ".dvk-cache", "sfx")), at: e.at, volume: e.volume, sfx: e.name });
    if (sfx.length) log(`   sound effects: ${sfx.length} (${[...new Set(sfx.map((e) => e.name))].join(", ")})`);
    const audio = path.join(work, "audio.m4a.wav");
    await mixAudio(lines, total, audio, { music: isPreview ? null : sb.music, workDir: work, loudness: sb.loudness });

    // captions (tutorial-style persistent captions stay up until the next line)
    let placed = placeCues(scenes.map((s) => narr[s.id].cues), tl.starts).filter((c) => c.text);
    if (sb.captions.persistent) placed = placed.map((c, i) => {
      const next = placed[i + 1];
      const sceneEnd = tl.starts[c.scene] + segs[c.scene].duration - 0.25;
      return { ...c, end: round(Math.max(c.end, next && next.scene === c.scene ? next.start - 0.05 : sceneEnd)) };
    });
    const outputs = { files: {} };
    let qaIn = {};
    const stem = path.join(dir, sb.name);
    const srtCues = captionCuesFor(placed, sb.captions.maxChars);
    if (sb.captions.srt !== false) fs.writeFileSync(`${stem}.srt`, toSRT(srtCues)), (outputs.files.srt = `${stem}.srt`);
    if (sb.captions.vtt !== false) fs.writeFileSync(`${stem}.vtt`, toVTT(srtCues)), (outputs.files.vtt = `${stem}.vtt`);
    // word-timed VTT (karaoke cues): real edge-tts word boundaries, estimated for other voices
    const wordsCfg = wordsConfig(sb.captions.words);
    const timedBy = placed.some((c) => c.words?.length) ? "tts word boundaries" : "estimated";
    if (sb.captions.vtt !== false && placed.length) {
      fs.writeFileSync(`${stem}.words.vtt`, toWordVTT(placed.flatMap((c) => wordCues(c, sb.captions.maxChars, 2, { lang: sb.lang }))));
      outputs.files.wordsVtt = `${stem}.words.vtt`;
    }
    if (wordsCfg && sb.captions.burn !== false) log(`   captions: word ${wordsCfg.mode}${wordsCfg.mode === "pop" ? ` (≤${wordsCfg.max} words)` : ""}, timing from ${timedBy}`);

    // chapters
    const chs = makeChapters(scenes, tl.starts, total, { minLength: sb.outputs.chapters?.minLength ?? (isPreview || target && target < 60 ? 0 : 10) });
    let chapterMeta = null;
    if (sb.outputs.chapters !== false && chs.length) {
      fs.writeFileSync(`${stem}.chapters.txt`, chs.map((c) => `${fmtClock(c.start)} ${c.title}`).join("\n") + "\n");
      outputs.files.chapters = `${stem}.chapters.txt`;
      chapterMeta = path.join(work, "chapters.ffmeta");
      fs.writeFileSync(chapterMeta, ffmetadata(sb.title, chs));
    }

    log("5/6 render outputs");
    const mAspect = masterAspect(sb.video);
    const formats = (isPreview ? [mAspect] : sb.outputs.formats).map((f) => (typeof f === "string" ? { aspect: f } : f));
    const safety = [];
    for (const fmt of formats) {
      const size = isPreview ? { w: base.width, h: base.height } : formatSize(fmt.aspect, sb.video);
      const layout = layoutFor(fmt, size, base);
      // short-form safe zones: captions are placed clear of them, text boxes are checked
      const zones = isPreview ? [] : zonesFor(fmt, size, sb.safeZones);
      const area = captionArea(zones, size);
      if (area.bottom) layout.captionBottom = Math.max(layout.captionBottom, area.bottom);
      // styles with bottom furniture (a news ticker) lift captions on the master aspect
      if (sb.captions.offset && fmt.aspect === mAspect) layout.captionBottom = Math.max(layout.captionBottom, Math.round(size.h * sb.captions.offset));
      let caps = [], track = null;
      if (sb.captions.burn !== false && placed.length) {
        const cols = Math.max(14, Math.min(60, Math.round(sb.captions.maxChars * (size.w < size.h ? 0.62 : size.w === size.h ? 0.8 : 1) * (mAspect === "9x16" ? 1.6 : 1) / (sb.captions.style?.scale ?? 1) ** 0.5)));
        const capDir = path.join(work, `caps-${fmt.aspect}`);
        const copts = { maxWidth: zones.length ? area.maxWidth : undefined };
        if (wordsCfg) {
          const wc = placed.flatMap((c) => (wordsCfg.mode === "pop" ? popCues(c, wordsCfg.max, Math.round(cols * 0.5), { lang: sb.lang }) : wordCues(c, cols, 2, { lang: sb.lang })));
          track = await renderWordCaptions(browser, wc, size, capDir, sb.captions.style, wordsCfg, { ...copts, total });
          caps = track.cues;
        } else caps = await renderCaptionPNGs(browser, captionCuesFor(placed, cols), size, capDir, sb.captions.style, copts);
      }
      if (zones.length) {
        const geom = layoutFor(fmt, size, sb.video).geom;
        const boxes = scenes.flatMap((s, i) => (recs[s.id].boxes || []).map((b) => ({ ...b, t: round(tl.starts[i] + b.t) })));
        for (const hit of findIntrusions(boxes, zones, geom, size)) safety.push({ format: fmt.aspect, ...hit });
        for (const c of caps) {
          const r = { x: (size.w - c.w) / 2, y: size.h - c.h - layout.captionBottom, w: c.w, h: c.h };
          const z = zones.find((z) => intersects(r, z));
          if (z) safety.push({ format: fmt.aspect, kind: "caption", text: c.text.slice(0, 40), t: c.start, platform: z.platform, zone: z.name });
        }
      }
      if (fmt.aspect === mAspect) qaIn = { size, captionBoxes: caps.map((c) => ({ start: c.start, end: c.end, text: c.text, x: Math.round((size.w - c.w) / 2), y: size.h - c.h - layout.captionBottom, w: c.w, h: c.h })) };
      const file = fmt.aspect === mAspect ? `${stem}.mp4` : `${stem}-${fmt.aspect}.mp4`;
      await renderFormat({ master, audio, out: file, size, layout, captions: track ? [] : caps, captionTrack: track, chapterMeta, fast, workDir: work, fps });
      outputs.files[fmt.aspect] = file;
      log(`   ${fmt.aspect.padEnd(5)} ${size.w}x${size.h}  ${file}`);
    }
    const main = outputs.files[mAspect] || Object.values(outputs.files).find((f) => f.endsWith(".mp4"));

    if (!isPreview) {
      const th = sb.outputs.thumbnail;
      if (th !== false) {
        const i = th.scene ? scenes.findIndex((s) => s.id === th.scene) : Math.max(0, scenes.findIndex((s) => s.type === "card"));
        const at = tl.starts[Math.max(0, i)] + (th.at ?? Math.min(2.5, segs[Math.max(0, i)].duration * 0.6));
        const tsize = mAspect === "9x16" ? { width: 720, height: 1280 } : { width: 1280, height: 720 };
        outputs.files.thumbnail = await thumbnail(master, at, `${stem}.thumbnail.png`, tsize);
      }
      const g = sb.outputs.gif;
      if (g !== false) {
        const i = g.scene ? scenes.findIndex((s) => s.id === g.scene) : scenes.findIndex((s) => s.type === "browser");
        const start = g.start ?? (i >= 0 ? tl.starts[i] : 0);
        outputs.files.gif = await gif(main, { start, duration: g.duration ?? 8, width: g.width ?? (mAspect === "9x16" ? 405 : 720), fps: g.fps ?? 12 }, `${stem}.preview.gif`);
      }
    }

    const tAssembled = Date.now();
    cstats.saved = round(cstats.saved + (cstats.encSaved ?? 0));
    delete cstats.encSaved;
    // editable timeline (OTIO + FCPXML) next to the mp4: clean segments, narration, sfx, music, captions, chapters
    const tlCfg = sb.outputs.timeline;
    if (!isPreview && tlCfg !== false) {
      try {
        const au = scenes.flatMap((s, i) => narr[s.id].cues.map((c) => ({ kind: "narration", file: c.wav, at: tl.starts[i] + c.start, duration: c.end - c.start,
          mediaDuration: c.end - c.start, name: c.text || c.said || s.id, scene: s.id })));
        for (const l of lines.filter((l) => l.sfx)) { const d = probeDuration(l.wav); au.push({ kind: "sfx", file: l.wav, at: l.at, duration: d, mediaDuration: d, name: l.sfx, volume: l.volume }); }
        if (sb.music?.file && fs.existsSync(sb.music.file)) {
          const md = probeDuration(sb.music.file);
          for (let at = 0; md > 0.5 && at < total - 0.1; at += md) au.push({ kind: "music", file: sb.music.file, at, duration: Math.min(md, total - at), mediaDuration: md, name: path.basename(sb.music.file), volume: sb.music.volume });
        }
        const mSize = formatSize(mAspect, sb.video);
        const ex = exportTimeline({ dir, name: sb.name, title: sb.title, lang: sb.lang, size: mSize, fps, total,
          scenes: segs.map((g, i) => ({ id: g.id, file: g.file, start: tl.starts[i], duration: g.duration, title: typeof scenes[i].chapter === "string" ? scenes[i].chapter : g.id })),
          transitions: trs.map((t, i) => (scenes[i].transition.type === "none" || t.duration <= 1.5 / fps ? { type: "none", duration: 0 } : t)),
          audio: au, captions: srtCues, chapters: chs, formats: typeof tlCfg === "object" ? tlCfg : {}, meta: { lang: sb.lang, style: sb.style, built: new Date().toISOString() } });
        Object.assign(outputs.files, ex.files);
        log(`   timeline  ${Object.values(ex.files).map((f) => path.relative(dir, f)).join(", ")}  (${ex.layout.clips.length} clips, ${ex.layout.audio.length} audio tracks, ${ex.layout.captions.length} captions, ${ex.layout.chapters.length} markers)`);
      } catch (e) { warn(`timeline export skipped: ${e.message.split("\n")[0]}`); }
    }

    const report = {
      cache: useCache ? { ...cstats, buildKey, fullBuildSeconds: round((Date.now() - t00) / 1000 + cstats.saved) } : { enabled: false },
      timings: { record: round((tRecorded - t00) / 1000), assemble: round((tAssembled - tRecorded) / 1000) },
      title: sb.title, lang: sb.lang, style: sb.style, voice: { backend: voice.backend, voice: voice.voice, rate: round(voice.rate ?? 1), ...(voice.recordedLines ? { recorded: voice.recordedLines, synthesized: voice.ttsLines } : {}) }, total,
      built: new Date().toISOString(), seconds: round((Date.now() - t00) / 1000), preview: isPreview,
      scenes: scenes.map((s, i) => ({ id: s.id, type: s.type, start: tl.starts[i], duration: segs[i].duration,
        narration: recs[s.id].audio, actions: recs[s.id].actionsEnd, pad: round(pads[s.id]), lines: s.lines.length, variant: s.variant,
        ...(recs[s.id].idle ? { idle: { saved: recs[s.id].idle.saved, spans: recs[s.id].idle.spans.length } } : {}) })),
      chapters: chs, files: outputs.files, safeZones: safety, ...(beatInfo ? { beats: beatInfo } : {}),
    };
    if (target) {
      const off = (total - target) / target;
      report.length = { target, total, offBy: round(off), within: Math.abs(off) <= plan_.tolerance, dropped: plan_.dropped, notes: plan_.notes, rate: plan_.rate };
    }
    const texts = Object.fromEntries(scenes.map((s) => [s.id, {
      dom: recs[s.id].text, narration: s.lines.map((l) => l.say).join("\n"), captions: s.lines.map((l) => l.caption || "").join("\n"),
      terminal: (term[s.id] || []).map((st) => [st.cmd, ...st.lines].join("\n")).join("\n"),
    }]));
    fs.writeFileSync(path.join(dir, "report.json"), JSON.stringify(report, null, 2));
    fs.writeFileSync(path.join(work, "texts.json"), JSON.stringify(texts, null, 2));
    // what `dvk qa` needs besides the file itself: caption cues and boxes, narration windows, on-screen text boxes
    fs.writeFileSync(path.join(work, "qa-inputs.json"), JSON.stringify({ video: main, ...qaIn,
      captions: srtCues.map((c) => ({ start: c.start, end: c.end, text: c.lines.join(" ") })),
      narration: voice.backend === "mock" && !voice.recordedLines ? [] : scenes.flatMap((s, i) => narr[s.id].cues.map((c) => ({ start: round(tl.starts[i] + c.start), end: round(tl.starts[i] + c.end), scene: s.id }))),
      // sampled a moment after the text first appears (entrance animations), but never past its own scene
      textBoxes: scenes.flatMap((s, i) => (recs[s.id].boxes || []).filter((b) => b.kind === "text").map((b) => ({ ...b, scene: s.id,
        t: round(tl.starts[i] + Math.max(b.t, Math.min(b.t + 0.8, segs[i].duration - 1))) }))),
    }, null, 2));
    log(`6/6 done in ${report.seconds}s: ${main} (${fmtClock(total)}, ${total.toFixed(1)}s)`);
    printTable(report, log);
    if (report.length) {
      const L = report.length;
      log(L.within ? `  length ✓ ${total.toFixed(1)}s for a ${target}s target (${(L.offBy * 100).toFixed(1)}%)`
        : `  length ✗ ${total.toFixed(1)}s for a ${target}s target (${(L.offBy * 100).toFixed(1)}%): ${L.notes.join("; ") || "estimates were off"}`);
    }
    if (useCache) {
      const n = scenes.length;
      log(`  cache: ${cstats.hits}/${n} scenes reused${cstats.hits ? `, saved ~${cstats.saved.toFixed(0)}s of recording and encoding` : ""}` +
        (cstats.uncacheable.length ? `; not cacheable: ${cstats.uncacheable.join(", ")}${app.why ? ` (${app.why})` : ""}` : ""));
      scache.prune(sb.cache?.maxAgeDays ?? 30);
    }
    if (check && !isPreview) {
      const tCheck = Date.now();
      const res = await runCheck(sb, { dir, log });
      report.check = res;
      report.timings.check = round((Date.now() - tCheck) / 1000);
      report.seconds = round((Date.now() - t00) / 1000);
      if (report.cache.enabled) report.cache.fullBuildSeconds = round(report.seconds + report.cache.saved);
      fs.writeFileSync(path.join(dir, "report.json"), JSON.stringify(report, null, 2));
      if (!res.ok) { const e = new Error(`check failed: ${res.problems.length} problem(s)`); e.report = report; throw e; }
    }
    // quality report (loudness, reading speed, contrast, black/frozen frames, silence); --strict fails the build
    if (qa && !isPreview && sb.qa !== false) {
      const q = await runQa({ dir, config: sb.qa, strict: qa === "strict" || sb.qa?.strict, log });
      report.qa = { score: q.score, counts: q.counts, ok: q.ok, strict: q.strict, files: q.files };
      Object.assign(report.files, { qa: q.files.markdown });
      report.seconds = round((Date.now() - t00) / 1000);
      fs.writeFileSync(path.join(dir, "report.json"), JSON.stringify(report, null, 2));
      if (!q.ok) { const e = new Error(`qa failed: score ${q.score}/100, ${q.counts.error} error(s), ${q.counts.warn} warning(s)`); e.report = report; throw e; }
    }
    return report;
  } finally {
    await browser.close().catch(() => {});
    await srv.close();
  }
}

const clampRatio = (x) => Math.min(3, Math.max(0.5, x));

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
  const video = report.files[masterAspect(sb.video)] || Object.values(report.files).find((f) => String(f).endsWith(".mp4"));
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
    ...(report.safeZones || []).map((z) => `SAFE ZONE ${z.format} ${z.platform} "${z.zone}": ${z.kind}${z.text ? ` "${z.text}"` : ""}` +
      `${z.scene ? ` in scene ${z.scene}` : ""} @${fmtClock(z.t)}`),
    ...forbidden.map((h) => `FORBIDDEN ${h.rule}: "${h.match}" in ${h.where}`),
    ...missing.map((m) => `MISSING expected text "${m.text}"${m.scene ? ` in scene ${m.scene}` : ""}`),
  ];
  log(`check: ${sources.length} text sources (OCR: ${ocrInfo}), ${expected.length} expectations`);
  for (const p of problems) log(`  ✗ ${p}`);
  if (!problems.length) log("  ✓ no forbidden strings, all expected text found");
  printTable(report, log);
  return { ok: !problems.length, problems, ocr: ocrInfo };
}

// Desktop scenes in the dry run: on a Mac that can record, the app must exist. Elsewhere they are skipped anyway.
export function preflightDesktop(scenes, { support = desktopSupport(), run = sh } = {}) {
  if (!support.ok) return [];
  const problems = [];
  for (const s of scenes.filter((s) => s.type === "desktop")) {
    try { run("osascript", ["-e", `id of application "${String(s.app).replace(/["\\]/g, "")}"`]); }
    catch { problems.push({ scene: s.id, kind: "app", message: `application "${s.app}" not found` }); }
  }
  return problems;
}

// dvk check --dry-run (and the first step of dvk build): run all browser actions fast.
// With `cache`, a dry run that already passed with identical inputs (scenes, app fingerprint, dvk) is skipped.
export async function preflight(sb, { log = console.log, scenes = sb.scenes, cache = false } = {}) {
  const browserScenes = scenes.filter((s) => s.type === "browser");
  const deskProblems = preflightDesktop(scenes);
  for (const p of deskProblems) log(`  ✗ ${p.scene}: ${p.kind}: ${p.message}`);
  if (!browserScenes.length) return { ok: !deskProblems.length, problems: deskProblems };
  const pkey = preflightKey(sb, scenes);
  if (cache && preflightPassed(sb, pkey)) {
    log("preflight: unchanged since the last passing dry run, skipped (--no-cache to re-run)");
    return { ok: true, problems: [], skipped: true };
  }
  const t0 = Date.now();
  log(`preflight: ${browserScenes.length} browser scene(s), dry run`);
  const srv = await startServers(sb, log);
  const browser = await launchBrowser();
  const problems = [...deskProblems];
  try {
    for (const s of browserScenes) {
      const p = await preflightScene(browser, s, sb, { resolveUrl: srv.resolveUrl, timeout: (sb.check.preflightTimeout ?? 8) * 1000,
        ignoreConsole: sb.check.ignoreConsole || [], ignoreRequests: sb.check.ignoreRequests || [] });
      problems.push(...p);
      log(`   ${p.length ? "✗" : "✓"} ${s.id}`);
    }
  } finally {
    await browser.close().catch(() => {});
    await srv.close();
  }
  for (const p of problems) {
    log(`  ✗ ${p.scene}${p.step ? ` step ${p.step} (${p.verb}${p.selector ? ` ${p.selector}` : ""})` : ""}: ${p.kind}: ${p.message}`);
  }
  if (!problems.length) { log(`  ✓ preflight passed in ${((Date.now() - t0) / 1000).toFixed(1)}s`); markPreflight(sb, pkey); }
  return { ok: !problems.length, problems };
}
