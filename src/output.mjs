// Where a build writes its files, and the per-scene table printed after a build or a check.
import path from "node:path";
import { fmtClock } from "./util.mjs";

/**
 * out/<name>/<lang>[-<style>][-<N>s]/
 * @param {object} sb normalized storyboard
 * @param {{preview?: boolean, target?: number|null}} [opts] target: the length a cut was fitted to, in seconds
 * @returns {string}
 */
export function outDir(sb, { preview, target } = {}) {
  const tag = [sb.lang, sb.style, target ? `${target}s` : null].filter(Boolean).join("-");
  return path.join(sb.outputs.dir, sb.name, preview ? `preview-${tag}` : tag);
}

/** The per-scene table of a build report (report.scenes, report.total), one `log` call per row. */
export function printTable(report, log = console.log) {
  log("\n  scene          type      start   narration  actions  duration");
  for (const s of report.scenes) {
    log(`  ${s.id.padEnd(14)} ${s.type.padEnd(8)} ${fmtClock(s.start).padStart(6)}  ${s.narration.toFixed(1).padStart(8)}s ${s.actions.toFixed(1).padStart(7)}s ${s.duration.toFixed(1).padStart(8)}s`);
  }
  log(`  ${"total".padEnd(14)} ${"".padEnd(8)} ${"".padStart(6)}  ${"".padStart(9)} ${"".padStart(8)} ${report.total.toFixed(1).padStart(8)}s\n`);
}
