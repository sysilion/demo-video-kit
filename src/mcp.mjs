// `dvk mcp`: a Model Context Protocol server over stdio, so an agent can draft, plan, review,
// check, build, QA and translate demo videos as tools. Newline-delimited JSON-RPC 2.0, no SDK
// dependency. Everything the tools log goes to stderr (stdout carries only protocol messages);
// results are short summaries with absolute file paths.
import fs from "node:fs";
import path from "node:path";
import readline from "node:readline";
import { loadStoryboard } from "./storyboard.mjs";
import { applyPlan, build, captureTerminal, outDir, planFit, preflight, runCheck, serveStatic, startServers } from "./build.mjs";
import { initFrom } from "./draft.mjs";
import { launchBrowser } from "./record.mjs";
import { estimateTimeline, review } from "./review.mjs";
import { parseLength } from "./planner.mjs";
import { loadCustomStyles, PRESETS } from "./styles.mjs";
import { runQa } from "./qa.mjs";
import { autoTranslate, translateFile } from "./translate.mjs";
import { dvkVersion } from "./cache.mjs";

const PROTOCOLS = ["2025-06-18", "2025-03-26", "2024-11-05"];
const str = (description) => ({ type: "string", description });
const SB = str("Path to the storyboard (YAML or JSON), absolute or relative to the server's working directory");
const COMMON = { lang: str("Language to use (one of the storyboard's `languages`)"), style: str("Style preset name (see list_styles)"),
  duration: { type: ["number", "string"], description: "Target length: seconds, or 30s / 1m30s / short / standard" } };

export const TOOLS = [
  { name: "list_styles", description: "List the style presets a storyboard can use (built-in, plus the custom ones of a storyboard when given).",
    inputSchema: { type: "object", properties: { storyboard: SB } } },
  { name: "init_from", description: "Draft a storyboard (hook, flows, call to action) from a repository path or a site URL, then dry-run and repair it. Returns the storyboard path.",
    inputSchema: { type: "object", required: ["source"], properties: { source: str("Repository path or http(s) URL"), dir: str("Folder to write storyboard.yaml into"),
      lang: str("ko or en"), style: COMMON.style, duration: COMMON.duration, llm: str("\"gemini\" to refine the narration with Gemini (needs a key)"),
      url: str("URL of the running app when the source is a repository"), pages: { type: "number", description: "Pages to crawl (default 4)" }, force: { type: "boolean", description: "Overwrite an existing storyboard" } } } },
  { name: "plan", description: "Fit a storyboard into a target length without rendering: narration variants, rate, holds, dropped scenes. Without a duration, returns the estimated timeline.",
    inputSchema: { type: "object", required: ["storyboard"], properties: { storyboard: SB, ...COMMON } } },
  { name: "review", description: "Render a contact sheet (first, key and last frame of every scene, cuts, safe zones) in seconds, before a full build. Returns the sheet images.",
    inputSchema: { type: "object", required: ["storyboard"], properties: { storyboard: SB, ...COMMON, only: { type: "array", items: { type: "string" }, description: "Scene ids" } } } },
  { name: "check", description: "dryRun: run every browser action fast and report missing selectors, failed navigations and console errors. Otherwise: verify the last build (forbidden strings, secrets, expected text, OCR).",
    inputSchema: { type: "object", required: ["storyboard"], properties: { storyboard: SB, lang: COMMON.lang, dryRun: { type: "boolean", description: "Pre-flight instead of checking the last build" }, ocr: { type: "boolean" } } } },
  { name: "build", description: "Render the video: narration, recording, captions, formats, timeline export, check and QA. Takes minutes. Returns the output files and a summary.",
    inputSchema: { type: "object", required: ["storyboard"], properties: { storyboard: SB, ...COMMON, only: { type: "array", items: { type: "string" }, description: "Scene ids to build" },
      fast: { type: "boolean", description: "Faster, lower-quality encode" }, strict: { type: "boolean", description: "Fail when the QA report has warnings" }, cache: { type: "boolean", description: "false re-records every scene" },
      preflight: { type: "boolean", description: "false skips the dry run" }, check: { type: "boolean" } } } },
  { name: "qa", description: "Quality report for the last build of a storyboard, or for any video file: loudness, caption reading speed, contrast, black/frozen frames, silence, A/V mismatch. Returns a score and issues with timestamps.",
    inputSchema: { type: "object", properties: { storyboard: SB, video: str("A video file to analyse instead of a storyboard's last build"), lang: COMMON.lang, strict: { type: "boolean" } } } },
  { name: "translate", description: "Translate narration, captions and card text into more languages with Gemini and write them into the storyboard (placeholders, code and glossary terms are kept). dryRun returns the YAML without writing.",
    inputSchema: { type: "object", required: ["storyboard", "to"], properties: { storyboard: SB, to: { type: "array", items: { type: "string" }, description: "Target languages, e.g. [\"en\", \"ja\"]" },
      glossary: { type: ["array", "object"], description: "Terms to keep or map: [\"Tasklet\"] or {\"CLI\": {\"ja\": \"コマンドライン\"}}" }, dryRun: { type: "boolean" } } } },
];

const abs = (p) => path.resolve(String(p));
async function load(a) {
  const file = abs(a.storyboard);
  if (!fs.existsSync(file)) throw new Error(`storyboard not found: ${file}`);
  let raw;
  if (a.lang) raw = (await autoTranslate(file, { to: [a.lang], log: console.error }))?.raw;
  return loadStoryboard(file, { lang: a.lang, raw, style: a.style, length: a.duration });
}
const mp4s = (files) => Object.fromEntries(Object.entries(files || {}).filter(([, f]) => typeof f === "string"));

export const HANDLERS = {
  async list_styles(a) {
    const styles = Object.entries(PRESETS).map(([name, v]) => ({ name, description: v.description, builtIn: true }));
    if (a.storyboard) {
      const sb = await load(a);
      try { const doc = (await import("yaml")).default.parse(fs.readFileSync(sb.file, "utf8")); for (const [name, v] of Object.entries(loadCustomStyles(doc.styles, sb.baseDir))) styles.push({ name, description: v.description || "custom", builtIn: false }); } catch {}
      return { summary: `${styles.length} styles; the storyboard uses ${sb.style || "no preset"}`, current: sb.style, styles };
    }
    return { summary: `${styles.length} built-in styles`, styles };
  },
  async init_from(a, { log }) {
    const r = await initFrom(a.source, { dir: a.dir, lang: a.lang || "en", style: a.style, duration: a.duration != null ? parseLength(a.duration) : undefined, llm: a.llm, url: a.url,
      pages: a.pages ?? 4, force: !!a.force, log, deps: { launchBrowser, serveStatic, preflight, loadStoryboard } });
    return { summary: `drafted ${r.file}: ${r.verified === true ? "dry run passed" : r.verified === false ? "dry run still fails, fix the flagged steps" : "no browser scenes to dry-run"}`,
      storyboard: r.file, verified: r.verified, notes: r.draft.notes, flagged: r.flagged };
  },
  async plan(a) {
    const sb = await load(a);
    if (!sb.length) {
      const est = await estimateTimeline(sb, sb.scenes);
      return { summary: `estimated ${est.total.toFixed(1)}s over ${est.scenes.length} scenes (no target length: pass duration to fit one)`, total: est.total,
        scenes: est.scenes.map((s) => ({ id: s.id, start: s.start, duration: s.duration, narration: s.audio })) };
    }
    const p = await planFit(sb, sb.scenes, sb.length, {});
    return { summary: `plan for ${p.target}s → ${p.total.toFixed(1)}s ${p.within ? "(fits)" : "(does NOT fit)"}; rate ×${p.rate}${p.dropped.length ? `; dropped: ${p.dropped.join(", ")}` : ""}`, ...p };
  },
  async review(a, { log }) {
    let sb = await load(a), scenes = sb.scenes;
    if (a.only?.length) scenes = scenes.filter((s) => a.only.includes(s.id));
    if (sb.length) { const p = await planFit(sb, scenes, sb.length); ({ scenes, sb } = applyPlan(sb, scenes, p)); }
    const dir = path.join(outDir(sb, { target: sb.length }), "review");
    const r = await review(sb, { scenes, dir, startServers, captureTerminal, log });
    return { summary: `${r.sheets.length} sheet(s), estimated ${r.estimate.total.toFixed(1)}s, ${r.problems.length} problem(s)`, dir, sheets: r.sheets, problems: r.problems, total: r.estimate.total };
  },
  async check(a, { log }) {
    const sb = await load(a);
    if (a.dryRun) { const r = await preflight(sb, { log }); return { summary: r.ok ? "dry run passed" : `${r.problems.length} problem(s) in the dry run`, ok: r.ok, problems: r.problems }; }
    const dir = outDir(sb, { target: sb.length });
    if (!fs.existsSync(path.join(dir, "report.json"))) throw new Error(`no build found in ${dir}; run build first`);
    const r = await runCheck(sb, { dir, log, ocr: a.ocr });
    return { summary: r.ok ? "check passed" : `${r.problems.length} problem(s)`, ...r, dir };
  },
  async build(a, { log }) {
    const sb = await load(a);
    if (a.preflight !== false) { const pf = await preflight(sb, { log, cache: a.cache !== false }); if (!pf.ok) return { summary: `preflight failed: ${pf.problems.length} problem(s); nothing was rendered`, ok: false, problems: pf.problems }; }
    let report, failure = null;
    try { report = await build(sb, { log, only: a.only?.length ? a.only : undefined, fast: !!a.fast, check: a.check !== false, cache: a.cache !== false, qa: a.only?.length ? false : a.strict ? "strict" : true }); }
    catch (e) { if (!e.report) throw e; report = e.report; failure = e.message; }
    const video = Object.values(report.files).find((f) => String(f).endsWith(".mp4"));
    return { summary: `${failure ? `FAILED (${failure}) ` : ""}${report.total.toFixed(1)}s, ${report.scenes.length} scenes, voice ${report.voice.backend}:${report.voice.voice}` +
      `${report.qa ? `, QA ${report.qa.score}/100` : ""}${report.length ? `, target ${report.length.target}s ${report.length.within ? "met" : "missed"}` : ""} → ${video}`,
      ok: !failure, video, dir: path.dirname(video), files: mp4s(report.files), total: report.total, scenes: report.scenes.map((s) => ({ id: s.id, type: s.type, start: s.start, duration: s.duration })),
      qa: report.qa, check: report.check ? { ok: report.check.ok, problems: report.check.problems } : undefined, cache: report.cache?.enabled ? { reused: report.cache.reused, recorded: report.cache.recorded } : undefined };
  },
  async qa(a, { log }) {
    if (!a.storyboard && !a.video) throw new Error("qa needs `storyboard` (its last build) or `video` (any file)");
    let r;
    if (a.video) r = await runQa({ video: abs(a.video), lang: a.lang || "en", strict: !!a.strict, log });
    else { const sb = await load(a); r = await runQa({ dir: outDir(sb, { target: sb.length }), config: sb.qa || {}, strict: !!a.strict || sb.qa?.strict, log }); }
    return { summary: `score ${r.score}/100: ${r.counts.error} error(s), ${r.counts.warn} warning(s)`, score: r.score, ok: r.ok, counts: r.counts, metrics: r.metrics,
      issues: r.issues.map((i) => ({ t: i.t, end: i.end, scene: i.scene, severity: i.severity, kind: i.kind, message: i.message })), files: r.files, video: r.video };
  },
  async translate(a, { log }) {
    const r = await translateFile(abs(a.storyboard), { to: a.to, glossary: a.glossary, write: !a.dryRun, log });
    return { summary: `${a.dryRun ? "would add" : "added"} ${r.edits} field(s) for ${r.to.join(", ")}; languages: ${r.languages.join(", ")}`, storyboard: r.file, languages: r.languages, edits: r.edits, stats: r.stats,
      ...(a.dryRun ? { yaml: r.text } : {}) };
  },
};

// One JSON-RPC message in, zero or one out. `send` also carries progress notifications.
export async function handle(msg, send) {
  const { id, method, params = {} } = msg;
  const reply = (result) => id !== undefined && send({ jsonrpc: "2.0", id, result });
  const fail = (code, message) => id !== undefined && send({ jsonrpc: "2.0", id, error: { code, message } });
  switch (method) {
    case "initialize":
      return reply({ protocolVersion: PROTOCOLS.includes(params.protocolVersion) ? params.protocolVersion : PROTOCOLS[0], capabilities: { tools: { listChanged: false } },
        serverInfo: { name: "dvk", title: "demo-video-kit", version: dvkVersion() },
        instructions: "Scripted product demo videos from a YAML storyboard. Typical flow: init_from → review → build → qa. Paths in results are absolute." });
    case "ping": return reply({});
    case "tools/list": return reply({ tools: TOOLS });
    case "tools/call": {
      const h = HANDLERS[params.name];
      if (!h) return fail(-32602, `unknown tool: ${params.name}`);
      const token = params._meta?.progressToken;
      let n = 0;
      const log = (line) => { process.stderr.write(`${line}\n`); if (token !== undefined) send({ jsonrpc: "2.0", method: "notifications/progress", params: { progressToken: token, progress: ++n, message: String(line).trim().slice(0, 200) } }); };
      try {
        const out = await h(params.arguments || {}, { log });
        const { summary, ...rest } = out;
        return reply({ content: [{ type: "text", text: `${summary}\n\n${JSON.stringify(rest, null, 2)}` }], structuredContent: out, isError: out.ok === false && params.name === "build" ? true : false });
      } catch (e) {
        return reply({ content: [{ type: "text", text: `${params.name} failed: ${e.message}` }], isError: true });
      }
    }
    default:
      if (id === undefined) return;   // notifications (initialized, cancelled, …) need no answer
      return fail(-32601, `method not found: ${method}`);
  }
}

export function serve({ input = process.stdin, output = process.stdout } = {}) {
  // anything a tool prints must not reach stdout: that stream is the protocol
  console.log = (...a) => console.error(...a);
  const send = (m) => output.write(`${JSON.stringify(m)}\n`);
  const rl = readline.createInterface({ input, crlfDelay: Infinity });
  let queue = Promise.resolve();
  rl.on("line", (line) => {
    if (!line.trim()) return;
    let msg;
    try { msg = JSON.parse(line); } catch { send({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "parse error" } }); return; }
    // tool calls run one at a time (they share the browser, caches and output folders); everything else answers at once
    if (msg.method === "tools/call") queue = queue.then(() => handle(msg, send)).catch((e) => console.error(e));
    else handle(msg, send).catch((e) => console.error(e));
  });
  return new Promise((resolve) => rl.on("close", () => queue.then(resolve)));
}
