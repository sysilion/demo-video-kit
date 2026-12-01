// Length fitting: estimate every scene, run the planner, apply its plan to the scenes.
import path from "node:path";
import { speak } from "./narrate.mjs";
import { outDir } from "./output.mjs";
import { estimateActions, plan } from "./planner.mjs";
import { addShortVariants } from "./shorten.mjs";
import { pronounce } from "./storyboard.mjs";
import { buildCues } from "./timing.mjs";
import { cachePath, probeDuration } from "./util.mjs";

/**
 * Synthesizes every narration variant at the base rate (cached), estimates action time and
 * runs the planner.
 * @param {object} sb normalized storyboard
 * @param {object[]} scenes
 * @param {number} target seconds
 * @param {{log?: Function, corr?: Record<string, {actions?: number, audio?: number}>, recorded?: Map<string, object>|null}} [opts]
 *   corr carries measured/estimated ratios from a previous recording pass
 * @returns {Promise<object>} the plan (planner.plan): per-scene variant, hold and duration; rate, scales, total, within, notes
 */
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

/**
 * Apply a plan: drop the scenes it left out, switch to the chosen narration variants, scale holds,
 * pauses, transitions and the voice rate.
 * @returns {{scenes: object[], sb: object}}
 */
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

/** Copies of the scenes with an auto-generated `short` narration variant where they have none (mode: simple | llm). */
export async function withShortVariants(sb, scenes, mode, log) {
  const out = scenes.map((s) => ({ ...s }));
  await addShortVariants(out, { mode, lang: sb.lang, cacheDir: cachePath(sb.baseDir, "llm"), log,
    authFile: sb.lengthOpts.authFile, pronounce: (t, s) => pronounce(t, s.dict) });
  return out;
}

/** What a review sheet shows: the chosen scenes, fitted to the target length when the storyboard has one, and its folder. */
export async function fitForReview(sb, only) {
  let scenes = only?.length ? sb.scenes.filter((s) => only.includes(s.id)) : sb.scenes;
  if (sb.length) { const p = await planFit(sb, scenes, sb.length); ({ scenes, sb } = applyPlan(sb, scenes, p)); }
  return { sb, scenes, dir: path.join(outDir(sb, { target: sb.length }), "review") };
}
