// Verification around a build: the check of a finished build (forbidden strings, secrets, expected
// text, OCR, safe zones) and the pre-flight dry run of browser and desktop scenes.
import fs from "node:fs";
import path from "node:path";
import { markPreflight, preflightKey, preflightPassed } from "./cache.mjs";
import { findForbidden, findMissing, ocrVideo } from "./check.mjs";
import { masterAspect } from "./compose.mjs";
import { desktopSupport } from "./desktop.mjs";
import { outDir, printTable } from "./output.mjs";
import { launchBrowser, preflightScene } from "./record.mjs";
import { startServers } from "./servers.mjs";
import { firstMp4, fmtClock, sh } from "./util.mjs";

/**
 * Runs against an existing build directory (report.json + texts.json + the mp4).
 * @param {object} sb normalized storyboard
 * @param {{dir?: string, log?: Function, ocr?: boolean}} [opts] ocr: true requires OCR, false skips it, undefined follows check.ocr
 * @returns {Promise<{ok: boolean, problems: string[], ocr: string}>}
 */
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
  const video = report.files[masterAspect(sb.video)] || firstMp4(report.files);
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

/**
 * dvk check --dry-run (and the first step of dvk build): run all browser actions fast.
 * With `cache`, a dry run that already passed with identical inputs (scenes, app fingerprint, dvk) is skipped.
 * @param {object} sb normalized storyboard
 * @param {{log?: Function, scenes?: object[], cache?: boolean, deps?: {launchBrowser?: Function}}} [opts] deps: injected by tests
 * @returns {Promise<{ok: boolean, problems: {scene: string, kind: string, message: string, step?: number, verb?: string, selector?: string}[], skipped?: boolean}>}
 */
export async function preflight(sb, { log = console.log, scenes = sb.scenes, cache = false, deps = {} } = {}) {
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
  let browser;
  const problems = [...deskProblems];
  try {
    browser = await (deps.launchBrowser || launchBrowser)();
    for (const s of browserScenes) {
      const p = await preflightScene(browser, s, sb, { resolveUrl: srv.resolveUrl, timeout: (sb.check.preflightTimeout ?? 8) * 1000,
        ignoreConsole: sb.check.ignoreConsole || [], ignoreRequests: sb.check.ignoreRequests || [] });
      problems.push(...p);
      log(`   ${p.length ? "✗" : "✓"} ${s.id}`);
    }
  } finally {
    await browser?.close().catch(() => {});
    await srv.close();
  }
  for (const p of problems) {
    log(`  ✗ ${p.scene}${p.step ? ` step ${p.step} (${p.verb}${p.selector ? ` ${p.selector}` : ""})` : ""}: ${p.kind}: ${p.message}`);
  }
  if (!problems.length) { log(`  ✓ preflight passed in ${((Date.now() - t0) / 1000).toFixed(1)}s`); markPreflight(sb, pkey); }
  return { ok: !problems.length, problems };
}
