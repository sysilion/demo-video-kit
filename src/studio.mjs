// `dvk studio storyboard.yaml`: a local preview-and-edit web app.
//   timeline with thumbnails and durations · player for the last build and per-scene clips ·
//   inline editor (narration, style, duration) with a live plan preview · re-render (unchanged
//   scenes come from the scene cache) · QA issues that jump to their timestamp.
// Edits go into the YAML in place through the document model, so comments and layout survive.
// The server binds to 127.0.0.1 only and refuses requests that do not come from its own page.
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import YAML from "yaml";
import { expandEnv, loadStoryboard } from "./storyboard.mjs";
import { build as realBuild, outDir, planFit } from "./build.mjs";
import { buildCues, timeline, round } from "./timing.mjs";
import { estimateActions } from "./planner.mjs";
import { cachedDuration, mockDuration } from "./tts/index.mjs";
import { PRESETS, loadCustomStyles } from "./styles.mjs";
import { isLangMap } from "./translate.mjs";
import { mkdirp, run } from "./util.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const VARIANTS = ["short", "medium", "long"];
const isObj = (v) => v && typeof v === "object" && !Array.isArray(v);

// --- YAML edits -----------------------------------------------------------------------------
// Where a scene's narration for `lang` lives: through language maps and the variant that is in use.
export function narrationPath(raw, index, lang, languages) {
  const p = ["scenes", index, "narration"];
  let v = raw.scenes[index]?.narration, variant = null;
  for (let depth = 0; depth < 3 && isObj(v); depth++) {
    if (isLangMap(v, languages)) { p.push(lang); v = v[lang]; }
    else if (Object.keys(v).every((k) => VARIANTS.includes(k))) { variant = v.medium !== undefined ? "medium" : v.long !== undefined ? "long" : "short"; p.push(variant); v = v[variant]; }
    else break;
  }
  return { path: p, value: v, variant };
}
const lineText = (l) => (typeof l === "string" ? l : l?.text ?? "");

/** Apply {narration?: string[], style?: string|null, duration?: number|null} to scene `index` of a YAML document. */
export function applySceneEdit(doc, index, edit, lang) {
  const raw = doc.toJS();
  const languages = raw.languages || [raw.lang || "en"];
  if (!raw.scenes?.[index]) throw new Error(`no scene #${index + 1}`);
  if (edit.narration !== undefined) {
    const lines = edit.narration.map((l) => String(l).trim()).filter(Boolean);
    const { path: p, value: old } = narrationPath(raw, index, lang, languages);
    const node = doc.getIn(p, true);
    if (YAML.isScalar(node)) {
      // a paragraph stays a paragraph (the loader splits it into sentences); its comment stays on the node
      if (lines.length <= 1 || typeof old === "string") node.value = lines.join(" ");
      else doc.setIn(p, doc.createNode(lines));
    } else if (YAML.isSeq(node) && node.items.length === lines.length) {
      node.items.forEach((it, i) => { if (YAML.isScalar(it)) it.value = lines[i]; else if (YAML.isMap(it)) { it.set("text", lines[i]); if (it.has("say")) it.delete("say"); } });
    } else doc.setIn(p, lines.length === 1 && !Array.isArray(old) ? lines[0] : doc.createNode(lines));
  }
  const setOrDelete = (key, v) => { if (v === null || v === "" || v === undefined) doc.deleteIn(["scenes", index, key]); else doc.setIn(["scenes", index, key], v); };
  if (edit.style !== undefined) setOrDelete("style", edit.style);
  if (edit.duration !== undefined) setOrDelete("duration", edit.duration === null || edit.duration === "" ? null : Number(edit.duration));
  return doc;
}

// --- timeline estimate without synthesis (live preview) --------------------------------------
export function quickEstimate(sb) {
  const cache = path.join(sb.baseDir, ".dvk-cache", "tts");
  let guessed = 0;
  const scenes = sb.scenes.map((s) => {
    const durs = s.lines.map((l) => { const d = cachedDuration(l.say, sb.voice, cache); if (d == null) guessed++; return d ?? mockDuration(l.say, sb.voice.rate); });
    const { cues, audio } = buildCues(durs, { lead: s.lead ?? sb.timing.lead, gap: s.gap ?? sb.timing.gap });
    const actions = estimateActions(s, cues.map((c) => c.start), { cursorSpeed: s.cursor?.speed ?? 1 }).total;
    const hold = s.hold ?? sb.timing.hold;
    const d = typeof s.duration === "number" ? Math.max(s.duration, audio) : Math.max(audio + hold, actions + Math.min(hold, 0.3), s.min ?? 2);
    return { id: s.id, narration: round(audio), actions: round(actions), duration: round(d) };
  });
  const tl = timeline(scenes.map((s) => s.duration), sb.scenes.slice(0, -1).map((s) => (s.transition.type === "none" ? 0 : s.transition.duration)));
  scenes.forEach((s, i) => (s.start = tl.starts[i]));
  return { scenes, total: tl.total, guessed, target: sb.length || null, within: sb.length ? Math.abs(tl.total - sb.length) <= sb.length * 0.05 : null };
}

// --- server ---------------------------------------------------------------------------------
const MIME = { ".mp4": "video/mp4", ".jpg": "image/jpeg", ".png": "image/png", ".gif": "image/gif", ".vtt": "text/vtt", ".srt": "text/plain; charset=utf-8", ".json": "application/json", ".md": "text/markdown; charset=utf-8", ".txt": "text/plain; charset=utf-8" };

export async function studio(file, { port = 4173, lang, log = console.log, deps = {} } = {}) {
  const abs = path.resolve(file);
  if (!fs.existsSync(abs)) throw new Error(`storyboard not found: ${abs}`);
  if (abs.endsWith(".json")) throw new Error("dvk studio edits YAML storyboards");
  const build = deps.build || realBuild;
  const readDoc = () => YAML.parseDocument(fs.readFileSync(abs, "utf8"));
  const loadWith = (doc, l) => loadStoryboard(abs, { lang: l, raw: YAML.parse(expandEnv(doc.toString())) });
  let job = { running: false, log: [], done: false, error: null, result: null, id: 0 };

  const state = (l) => {
    const doc = readDoc();
    const sb = loadWith(doc, l);
    const raw = doc.toJS();
    const dir = outDir(sb, { target: sb.length });
    let report = null, qa = null;
    try { report = JSON.parse(fs.readFileSync(path.join(dir, "report.json"), "utf8")); } catch {}
    try { qa = JSON.parse(fs.readFileSync(path.join(dir, "qa.json"), "utf8")); } catch {}
    const est = quickEstimate(sb);
    const rel = (f) => (f && fs.existsSync(f) && path.resolve(f).startsWith(dir + path.sep) ? `/media/${path.relative(dir, f).split(path.sep).map(encodeURIComponent).join("/")}` : null);
    const main = report && Object.values(report.files || {}).find((f) => String(f).endsWith(".mp4"));
    let custom = {};
    try { custom = loadCustomStyles(raw.styles, sb.baseDir); } catch {}
    return {
      file: abs, title: sb.title, lang: sb.lang, languages: sb.languages, style: sb.style, length: sb.length, styles: [...Object.keys(PRESETS), ...Object.keys(custom)],
      scenes: sb.scenes.map((s, i) => {
        const built = report?.scenes.find((x) => x.id === s.id);
        const np = narrationPath(raw, i, sb.lang, sb.languages);
        const seg = path.join(dir, "work", `seg-${s.id}.mp4`);
        return { id: s.id, index: i, type: s.type, title: typeof s.chapter === "string" ? s.chapter : s.title || s.id, lines: s.lines.map((x) => x.text), variant: np.variant,
          style: typeof raw.scenes[i].style === "string" ? raw.scenes[i].style : "", duration: typeof raw.scenes[i].duration === "number" ? raw.scenes[i].duration : null,
          estimate: est.scenes[i], built: built ? { start: built.start, duration: built.duration } : null, clip: built ? rel(seg) : null, thumb: built ? `/api/thumb/${encodeURIComponent(s.id)}?v=${Date.parse(report.built) || 0}` : null };
      }),
      estimate: { total: est.total, target: est.target, within: est.within, guessed: est.guessed },
      build: report ? { video: rel(main), total: report.total, built: report.built, voice: report.voice, files: Object.fromEntries(Object.entries(report.files).map(([k, f]) => [k, rel(f)]).filter(([, u]) => u)),
        stale: fs.statSync(abs).mtimeMs > Date.parse(report.built) } : null,
      qa: qa ? { score: qa.score, counts: qa.counts, issues: qa.issues.map((i) => ({ t: i.t, end: i.end, scene: i.scene, severity: i.severity, kind: i.kind, message: i.message })) } : null,
      job: { running: job.running, id: job.id },
    };
  };

  const json = (res, code, body) => { res.writeHead(code, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" }); res.end(JSON.stringify(body)); };
  const readBody = (req) => new Promise((resolve, reject) => { let b = ""; req.on("data", (d) => { b += d; if (b.length > 2e6) reject(new Error("body too large")); }); req.on("end", () => { try { resolve(b ? JSON.parse(b) : {}); } catch (e) { reject(e); } }); });

  const srv = http.createServer(async (req, res) => {
    try {
      const addr = srv.address();
      // only our own page may talk to us: a foreign Host (DNS rebinding) or Origin (another site's script) is refused
      const hosts = [`127.0.0.1:${addr.port}`, `localhost:${addr.port}`];
      if (!hosts.includes(req.headers.host)) { res.writeHead(403).end("forbidden host"); return; }
      if (req.headers.origin && !hosts.some((h) => req.headers.origin === `http://${h}`)) { res.writeHead(403).end("forbidden origin"); return; }
      const url = new URL(req.url, `http://${req.headers.host}`);
      const l = url.searchParams.get("lang") || lang;
      if (req.method === "GET" && url.pathname === "/") { res.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" }); res.end(fs.readFileSync(path.join(HERE, "studio", "app.html"))); return; }
      if (req.method === "GET" && url.pathname === "/api/state") return json(res, 200, state(l));
      if (req.method === "GET" && url.pathname === "/api/job") return json(res, 200, { running: job.running, done: job.done, error: job.error, log: job.log.slice(-200), result: job.result, id: job.id });
      if (req.method === "GET" && url.pathname.startsWith("/api/thumb/")) {
        const sb = loadWith(readDoc(), l), dir = outDir(sb, { target: sb.length });
        const id = decodeURIComponent(url.pathname.slice("/api/thumb/".length));
        const report = JSON.parse(fs.readFileSync(path.join(dir, "report.json"), "utf8"));
        const sc = report.scenes.find((x) => x.id === id);
        const main = Object.values(report.files).find((f) => String(f).endsWith(".mp4"));
        if (!sc || !/^[\w-]+$/.test(id)) { res.writeHead(404).end(); return; }
        const out = path.join(mkdirp(path.join(dir, "work", "thumbs")), `${id}-${Date.parse(report.built) || 0}.jpg`);
        if (!fs.existsSync(out)) await run("ffmpeg", ["-y", "-v", "error", "-ss", (sc.start + Math.min(sc.duration * 0.6, 2.5)).toFixed(2), "-i", main, "-frames:v", "1", "-vf", "scale=320:-2", out]);
        res.writeHead(200, { "content-type": "image/jpeg", "cache-control": "max-age=3600" }); fs.createReadStream(out).pipe(res); return;
      }
      if (req.method === "GET" && url.pathname.startsWith("/media/")) {
        const sb = loadWith(readDoc(), l), dir = outDir(sb, { target: sb.length });
        const f = path.resolve(dir, decodeURIComponent(url.pathname.slice("/media/".length)));
        if (!f.startsWith(dir + path.sep) || !fs.existsSync(f) || !fs.statSync(f).isFile()) { res.writeHead(404).end("not found"); return; }
        const size = fs.statSync(f).size, type = MIME[path.extname(f)] || "application/octet-stream";
        const m = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range || "");
        if (m) {   // the player seeks with range requests
          const start = m[1] ? +m[1] : Math.max(0, size - +m[2]), end = m[1] && m[2] ? Math.min(+m[2], size - 1) : size - 1;
          if (start >= size) { res.writeHead(416, { "content-range": `bytes */${size}` }).end(); return; }
          res.writeHead(206, { "content-type": type, "content-range": `bytes ${start}-${end}/${size}`, "accept-ranges": "bytes", "content-length": end - start + 1, "cache-control": "no-store" });
          fs.createReadStream(f, { start, end }).pipe(res);
        } else { res.writeHead(200, { "content-type": type, "content-length": size, "accept-ranges": "bytes", "cache-control": "no-store" }); fs.createReadStream(f).pipe(res); }
        return;
      }
      if (req.method === "POST") {
        if (!/^application\/json/.test(req.headers["content-type"] || "")) { res.writeHead(415).end("json only"); return; }
        const body = await readBody(req);
        if (url.pathname === "/api/plan") {
          // the plan with unsaved edits applied in memory; `exact` synthesizes missing lines and runs the real planner
          const doc = readDoc();
          for (const [idx, e] of Object.entries(body.edits || {})) applySceneEdit(doc, +idx, e, l || doc.toJS().lang || "en");
          const sb = loadWith(doc, l);
          if (body.exact && sb.length) { const p = await planFit(sb, sb.scenes, sb.length, {}); return json(res, 200, { exact: true, total: p.total, target: p.target, within: p.within, rate: p.rate, dropped: p.dropped, notes: p.notes, scenes: p.scenes.map((s) => ({ id: s.id, duration: s.duration, narration: s.narration, included: s.included, variant: s.variant })) }); }
          return json(res, 200, { exact: false, ...quickEstimate(sb) });
        }
        const m = /^\/api\/scene\/(\d+)$/.exec(url.pathname);
        if (m) {
          const doc = readDoc();
          applySceneEdit(doc, +m[1], body, l || doc.toJS().lang || "en");
          const text = doc.toString({ lineWidth: 0 });
          loadStoryboard(abs, { lang: l, raw: YAML.parse(expandEnv(text)) });   // refuse an edit that breaks the storyboard
          fs.writeFileSync(abs, text);
          return json(res, 200, state(l));
        }
        if (url.pathname === "/api/render") {
          if (job.running) return json(res, 409, { error: "a render is already running" });
          const sb = loadWith(readDoc(), l);
          job = { running: true, log: [], done: false, error: null, result: null, id: job.id + 1, scene: body.scene || null };
          const mine = job;
          const push = (line) => { mine.log.push(String(line)); };
          push(body.scene ? `re-rendering "${body.scene}" (unchanged scenes come from the cache)` : "building");
          build(sb, { log: push, cache: true, check: body.check === true, qa: true })
            .then((r) => { mine.result = { total: r.total, recorded: r.cache?.recorded || [], reused: r.cache?.reused || [], upToDate: !!r.cache?.upToDate, qa: r.qa ? { score: r.qa.score } : null }; })
            .catch((e) => { mine.error = e.message.split("\n")[0]; push(`✗ ${e.message}`); })
            .finally(() => { mine.running = false; mine.done = true; });
          return json(res, 202, { started: true, id: job.id });
        }
      }
      res.writeHead(404).end("not found");
    } catch (e) { json(res, 400, { error: e.message.split("\n")[0] }); }
  });
  await new Promise((resolve, reject) => { srv.once("error", reject); srv.listen(port, "127.0.0.1", resolve); });
  const url = `http://127.0.0.1:${srv.address().port}/`;
  log(`dvk studio: ${url}  (${path.relative(process.cwd(), abs) || abs}; local only, Ctrl+C to stop)`);
  return { url, port: srv.address().port, close: () => new Promise((r) => srv.close(r)), idle: () => !job.running };
}
