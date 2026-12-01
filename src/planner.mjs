// Length planner: fit a storyboard into a target duration without rendering.
// Levers, in order: shorter narration variants (lowest priority first), trimming holds /
// pauses / transitions, a faster TTS rate (natural bounds), dropping low-priority scenes.
// Leftover time is filled with extra hold on the most important scenes so the cut lands on target.
// Pure functions: durations come in, a plan comes out (unit-tested).
import { buildCues, sceneDuration, timeline } from "./timing.mjs";
import { round3 } from "./util.mjs";

export const LENGTH_PRESETS = { teaser: 15, short: 30, standard: 60, long: 90 };
export const VARIANTS = ["short", "medium", "long"];
export const DEFAULT_BOUNDS = { rate: [0.87, 1.15], fillRate: 0.93, hold: 0.2, pause: 0.5, transition: 0.6, tolerance: 0.05, minScene: 2 };

// 30 | "30" | "30s" | "1m" | "1m30s" | "1:30" | "short" → seconds
export function parseLength(v) {
  if (v == null || v === "" || v === false) return null;
  if (typeof v === "number") return v > 0 ? v : null;
  const s = String(v).trim().toLowerCase();
  if (LENGTH_PRESETS[s]) return LENGTH_PRESETS[s];
  let m;
  if ((m = /^(\d+(?:\.\d+)?)\s*s?$/.exec(s))) return +m[1];
  if ((m = /^(\d+):(\d{1,2})$/.exec(s))) return +m[1] * 60 + +m[2];
  if ((m = /^(?:(\d+)\s*m)?\s*(?:(\d+(?:\.\d+)?)\s*s)?$/.exec(s)) && (m[1] || m[2])) return (+m[1] || 0) * 60 + (+m[2] || 0);
  throw new Error(`bad length "${v}" (use 30, 30s, 1m30s, 1:30 or ${Object.keys(LENGTH_PRESETS).join("/")})`);
}

// Estimated on-screen time of one scene for a given state. Mirrors record.mjs:
//   max(narration + hold, actions + min(hold, .3), min)
export function sceneLength(sc, st) {
  const v = st.variant[sc.id];
  const audio = (sc.audio[v] ?? 0) / st.rate;
  const actions = typeof sc.actionsFor === "function" ? sc.actionsFor(v, st.rate, st.pauseScale)
    : (sc.actions ?? 0) + (sc.pauses ?? 0) * st.pauseScale;
  const hold = (sc.hold ?? 0.6) * st.holdScale + (st.extra[sc.id] || 0);
  let d = Math.max(audio + hold, actions + Math.min(hold, 0.3), sc.min ?? DEFAULT_BOUNDS.minScene);
  if (sc.fixed != null) d = Math.max(sc.fixed, audio);
  if (sc.max != null) d = Math.min(d, Math.max(sc.max, audio + 0.1, actions));
  return d;
}

export function totalLength(scenes, st) {
  const inc = scenes.filter((s) => st.included[s.id]);
  let t = 0;
  inc.forEach((s, i) => {
    const d = sceneLength(s, st);
    t += d;
    if (i < inc.length - 1) {
      const x = (s.transition ?? 0) * st.transScale;
      t -= Math.min(x, 0.4 * d, 0.4 * sceneLength(inc[i + 1], st));
    }
  });
  return t;
}

const variantsOf = (sc) => VARIANTS.filter((v) => sc.audio[v] != null);
const defaultVariant = (sc) => sc.variant || (sc.audio.medium != null ? "medium" : variantsOf(sc).at(-1));

/**
 * @param scenes [{id, priority=5, required, min, max, fixed, hold, transition, audio:{short,medium,long}, actions, pauses, actionsFor}]
 * @param target seconds
 */
export function plan(scenes, target, opts = {}) {
  const B = { ...DEFAULT_BOUNDS, ...opts };
  const tol = B.tolerance * target;
  const st = {
    included: Object.fromEntries(scenes.map((s) => [s.id, true])),
    variant: Object.fromEntries(scenes.map((s) => [s.id, defaultVariant(s)])),
    rate: 1, holdScale: 1, pauseScale: 1, transScale: 1, extra: {},
  };
  const notes = [];
  const total = () => totalLength(scenes, st);
  const prio = (s) => s.priority ?? 5;
  const byLow = () => scenes.filter((s) => st.included[s.id]).sort((a, b) => prio(a) - prio(b) || scenes.indexOf(b) - scenes.indexOf(a));

  const shrink = () => {
    // 1) shorter narration variants, lowest priority first, one notch at a time
    let changed = true;
    while (total() > target && changed) {
      changed = false;
      for (const s of byLow()) {
        const vs = variantsOf(s), i = vs.indexOf(st.variant[s.id]);
        if (i <= 0) continue;
        const before = total();
        st.variant[s.id] = vs[i - 1];
        // skip changes that buy nothing (e.g. the scene is bound by its on-screen actions)
        if (total() < before - 0.01) { changed = true; break; }
        st.variant[s.id] = vs[i];
      }
    }
    // 2) trim holds, pauses and transitions gradually
    for (let k = 0; k < 10 && total() > target; k++) {
      st.holdScale = Math.max(B.hold / 0.6, st.holdScale - 0.1);
      st.pauseScale = Math.max(B.pause, st.pauseScale - 0.05);
      st.transScale = Math.max(B.transition, st.transScale - 0.04);
    }
    // 3) faster narration, within natural bounds (binary search for the slowest rate that fits)
    if (total() > target) {
      let lo = st.rate, hi = B.rate[1];
      st.rate = hi;
      if (total() <= target) {
        for (let k = 0; k < 20; k++) { const mid = (lo + hi) / 2; st.rate = mid; if (total() > target) lo = mid; else hi = mid; }
        st.rate = hi;
      }
    }
  };

  shrink();
  // 4) drop optional scenes, lowest priority first. Among equals, drop the shortest scene that
  //    makes the cut fit on its own; otherwise the longest (frees the most time).
  const reset = () => {
    Object.assign(st, { rate: 1, holdScale: 1, pauseScale: 1, transScale: 1 });
    for (const s of scenes) st.variant[s.id] = defaultVariant(s);
  };
  const dropped = [];
  while (total() > target + tol) {
    const cands = byLow().filter((s) => !s.required);
    if (!cands.length) break;
    const low = prio(cands[0]);
    const tier = cands.filter((s) => prio(s) === low).map((s) => ({ s, d: sceneLength(s, st) }));
    const over = total() - target;
    const enough = tier.filter((x) => x.d >= over).sort((a, b) => a.d - b.d);
    const pick = (enough[0] || tier.sort((a, b) => b.d - a.d)[0]).s;
    st.included[pick.id] = false;
    dropped.push(pick);
    reset();
    shrink();
  }
  // 5) bring back dropped scenes that fit after all (most important first)
  for (const s of [...dropped].sort((a, b) => prio(b) - prio(a) || scenes.indexOf(a) - scenes.indexOf(b))) {
    const snap = JSON.stringify(st);
    st.included[s.id] = true;
    reset();
    shrink();
    if (total() > target + tol) Object.assign(st, JSON.parse(snap));
  }
  for (const s of scenes) if (!st.included[s.id]) notes.push(`dropped "${s.id}" (priority ${prio(s)})`);

  // Under target: prefer longer narration for important scenes, then pad holds.
  if (total() < target) {
    const byHigh = [...byLow()].reverse();
    let changed = true;
    while (changed) {
      changed = false;
      for (const s of byHigh) {
        const vs = variantsOf(s), i = vs.indexOf(st.variant[s.id]);
        if (i < 0 || i >= vs.length - 1) continue;
        const prev = st.variant[s.id], before = total();
        st.variant[s.id] = vs[i + 1];
        void before;
        if (total() > target) st.variant[s.id] = prev;
        else { changed = true; break; }
      }
    }
    // undo trims/speed-ups we no longer need
    for (const k of ["rate", "transScale", "pauseScale", "holdScale"]) {
      const want = 1, cur = st[k];
      if (cur === want) continue;
      st[k] = want;
      if (total() > target) {
        // binary search between cur and 1 for the gentlest setting that still fits
        let a = cur, b = want;
        for (let j = 0; j < 20; j++) { const m = (a + b) / 2; st[k] = m; if (total() > target) b = m; else a = m; }
        st[k] = a;
      }
    }
    // a slightly calmer read before resorting to padding
    if (total() < target && st.rate <= 1) {
      const lo = Math.max(B.rate[0], B.fillRate);
      st.rate = lo;
      if (total() > target) {
        let a = lo, b = 1;
        for (let j = 0; j < 20; j++) { const m = (a + b) / 2; st.rate = m; if (total() > target) a = m; else b = m; }
        st.rate = b;
      }
    }
    // pad: spread the remaining time as extra hold, weighted by priority
    let gap = target - total();
    for (let pass = 0; pass < 4 && gap > 0.01; pass++) {
      const inc = scenes.filter((s) => st.included[s.id] && (s.max == null || sceneLength(s, st) < s.max - 0.01) && s.fixed == null);
      if (!inc.length) break;
      const w = inc.reduce((n, s) => n + prio(s), 0);
      for (const s of inc) st.extra[s.id] = (st.extra[s.id] || 0) + gap * prio(s) / w;
      gap = target - total();
    }
  }

  const t = total();
  const within = Math.abs(t - target) <= tol;
  const padded = Object.values(st.extra).reduce((a, b) => a + b, 0);
  if (padded > 0.25 * target) notes.push(`${padded.toFixed(1)}s of extra hold added to reach ${target}s; add long narration variants for a richer cut`);
  if (!within) {
    const req = scenes.filter((s) => st.included[s.id]);
    if (t > target) {
      const slow = req.map((s) => ({ id: s.id, d: sceneLength(s, st) })).sort((a, b) => b.d - a.d)[0];
      notes.push(`cannot shorten below ${t.toFixed(1)}s: ${req.length} scene(s) left are required or minimal` +
        (slow ? `; longest is "${slow.id}" at ${slow.d.toFixed(1)}s` : "") +
        `. Add short narration variants, mark scenes optional (lower priority, not required), or lower min/actions.`);
    } else notes.push(`cannot lengthen to ${target}s: scenes hit their max; raise max or add long variants.`);
  }
  return {
    target, total: round3(t), within, tolerance: B.tolerance,
    rate: round3(st.rate), holdScale: round3(st.holdScale), pauseScale: round3(st.pauseScale), transScale: round3(st.transScale),
    scenes: scenes.map((s) => ({
      id: s.id, included: st.included[s.id], variant: st.variant[s.id], priority: prio(s), required: !!s.required,
      duration: st.included[s.id] ? round3(sceneLength(s, st)) : 0,
      narration: round3((s.audio[st.variant[s.id]] ?? 0) / st.rate),
      actions: round3(typeof s.actionsFor === "function" ? s.actionsFor(st.variant[s.id], st.rate, st.pauseScale) : (s.actions ?? 0) + (s.pauses ?? 0) * st.pauseScale),
      hold: round3((s.hold ?? 0.6) * st.holdScale + (st.extra[s.id] || 0)), extra: round3(st.extra[s.id] || 0),
    })),
    dropped: scenes.filter((s) => !st.included[s.id]).map((s) => s.id),
    notes,
  };
}


// --- action time estimates (seconds), used before anything is recorded ----------------------
// Returns {fixed, pauses} given cue start times; cues make actions wait for narration.
export function estimateActions(scene, cueStarts = [], { pauseScale = 1, cursorSpeed = 1 } = {}) {
  let t = 0, pauses = 0;
  const sec = (v, d) => (v == null ? d : v >= 100 ? v / 1000 : v);
  const atCue = (i) => { if (i != null && cueStarts[i] != null) t = Math.max(t, cueStarts[i]); };
  const move = 0.85 / cursorSpeed + 0.15;  // glide + scrollIntoView settle
  if (scene.type === "browser") {
    for (const a of scene.actions || []) {
      if (a.verb !== "cue") atCue(a.cue);
      if (a.at != null) t = Math.max(t, a.at);
      switch (a.verb) {
        case "goto": t += 1.2; break;
        case "click": t += move + 0.6; break;
        case "hover": t += move + 0.3; break;
        case "type": t += String(a.type).length * 0.083 + 0.3 + (a.into || a.selector ? move : 0); break;
        case "press": case "select": t += 0.3; break;
        case "scroll": t += 1.0; break;
        case "zoom": case "unzoom": t += 1.0; break;
        case "clear": t += 0.3; break;
        case "highlight": case "spotlight": { const h = sec(a.hold, 0); t += h * pauseScale; pauses += h; break; }
        case "wait": case "pause": {
          const v = a[a.verb];
          if (typeof v === "number") { const p = sec(v, 0); t += p * pauseScale; pauses += p; } else t += 1.5;
          break;
        }
        case "waitFor": t += 1.0; break;
        case "cue": atCue(a.cue); break;
      }
    }
  } else if (scene.type === "desktop") {
    for (const a of scene.actions || []) {
      if (a.verb === "cue") { atCue(a.cue); continue; }
      if (a.at != null) t = Math.max(t, a.at);
      if (a.verb === "keystroke") t += String(a.keystroke).length * ((a.delay ?? 55) / 1000 + 0.02) + 0.4;
      else if (a.verb === "wait" || a.verb === "pause") { const p = sec(a[a.verb], 0); t += p * pauseScale; pauses += p; }
      else t += 0.25 + (a.after ?? 0.25);
    }
  } else if (scene.type === "terminal") {
    for (const st of scene.steps || []) {
      atCue(st.cue);
      const lines = st.lines?.length ?? String(st.output ?? "").split("\n").length * (st.run ? 6 : 1);
      const ld = sec(st.lineDelay, Math.max(0.012, Math.min(0.07, 2.4 / Math.max(lines, 1))));
      const p = sec(st.pause, 0.6) + sec(st.think, 0.45);
      t += String(st.cmd || "").length * (scene.typeDelay ?? 42) / 1000 + lines * ld + p * pauseScale;
      pauses += p;
    }
  } else if (scene.type === "diagram") {
    const items = (scene.nodes?.length || 0) + (scene.edges?.length || 0);
    const cued = [...(scene.nodes || []), ...(scene.edges || [])].some((x) => x.cue != null || x.at != null);
    if (!cued && cueStarts.length < 2) t = 0.4 + items * 0.55;
    else if (!cued) t = cueStarts[cueStarts.length - 1] + 0.5;
    for (const x of [...(scene.nodes || []), ...(scene.edges || [])]) { atCue(x.cue); if (x.at != null) t = Math.max(t, x.at); }
    t += 0.8;
  } else if (scene.type === "punchline") {
    t = 0.6;
  } else if (scene.type === "card" && scene.bullets) {
    t = 1.1 + scene.bullets.length * 0.55;
  } else if (scene.type === "code") {
    for (const f of scene.focus || []) { atCue(f.cue); if (f.at != null) t = Math.max(t, f.at); }
  }
  return { total: t, pauses };
}

// --- estimates without recording (review sheet, studio preview) -------------------------------
/** One scene's cues, narration length, action time and duration, from the durations of its lines. */
export function estimateScene(s, timing, lineDurations) {
  const { cues, audio } = buildCues(lineDurations, { lead: s.lead ?? timing.lead, gap: s.gap ?? timing.gap });
  const actions = estimateActions(s, cues.map((c) => c.start), { cursorSpeed: s.cursor?.speed ?? 1 }).total;
  const duration = sceneDuration({ audio, actions, hold: s.hold ?? timing.hold, min: s.min ?? 2, fixed: typeof s.duration === "number" ? s.duration : undefined });
  return { cues, audio, actions, duration };
}

/** Scene starts and the total for estimated durations; a hard cut takes no time. */
export const estimateStarts = (scenes, durations) =>
  timeline(durations, scenes.slice(0, -1).map((s) => (s.transition.type === "none" ? 0 : s.transition.duration)));
