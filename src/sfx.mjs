// Sound effects synthesized with ffmpeg's lavfi sources: no samples ship with the kit.
// A style's `sfx:` maps events to sounds: {volume, transition, pop, punchline}; false/null = silent.
import fs from "node:fs";
import path from "node:path";
import { mkdirp, run } from "./util.mjs";

// name → lavfi graph producing a short mono clip
export const SOUNDS = {
  // quick falling chirp with a fast decay: a "bloop"
  pop: "aevalsrc=exprs='0.9*sin(2*PI*(240+2200*exp(-38*t))*t)*exp(-26*t)':s=48000:d=0.2",
  // band-passed pink noise swelling in and out
  whoosh: "anoisesrc=d=0.5:c=pink:r=48000:a=0.7,bandpass=f=1500:width_type=h:w=1400,afade=t=in:d=0.26:curve=qsin,afade=t=out:st=0.26:d=0.24:curve=qsin",
  // bell-ish partials with long decays
  ding: "aevalsrc=exprs='0.5*sin(2*PI*1568*t)*exp(-3.2*t)+0.25*sin(2*PI*3136*t)*exp(-5*t)+0.12*sin(2*PI*4704*t)*exp(-7*t)':s=48000:d=1.2",
  // short two-tone UI blip
  blip: "aevalsrc=exprs='0.45*sin(2*PI*880*t)*exp(-24*t)+0.3*sin(2*PI*1320*t)*exp(-24*t)':s=48000:d=0.16",
  // keyboard-ish click
  click: "anoisesrc=d=0.035:c=white:r=48000:a=0.8,highpass=f=1800,afade=t=out:d=0.035",
};
// how far before the event a sound should start (a whoosh peaks mid-way)
export const LEAD = { whoosh: 0.22, pop: 0, ding: 0, blip: 0, click: 0 };

export const sfxArgs = (name, out) => {
  if (!SOUNDS[name]) throw new Error(`unknown sound effect "${name}" (have: ${Object.keys(SOUNDS).join(", ")})`);
  return ["-y", "-v", "error", "-f", "lavfi", "-i", SOUNDS[name], "-ac", "1", "-ar", "48000", out];
};

export async function ensureSfx(name, dir) {
  mkdirp(dir);
  const out = path.join(dir, `sfx-${name}.wav`);
  if (!fs.existsSync(out)) await run("ffmpeg", sfxArgs(name, out));
  return out;
}

/**
 * Timed sound events for a cut.
 * @param scenes normalized scenes in order (with transition, pops, type, sfx)
 * @param starts scene start times in the final video
 * @param cuesById {sceneId: [{start}]} narration cues
 * @param cfg the style's sfx config
 * @returns [{name, at, volume}]
 */
export function sfxEvents(scenes, starts, cuesById, cfg, popTime) {
  if (!cfg) return [];
  const vol = cfg.volume ?? 0.5;
  const ev = [];
  const add = (name, at, v = vol) => { if (name && SOUNDS[name]) ev.push({ name, at: Math.max(0, +(at - (LEAD[name] ?? 0)).toFixed(3)), volume: v }); };
  scenes.forEach((s, i) => {
    if (s.sfx === false) return;
    const own = typeof s.sfx === "object" && s.sfx ? { ...cfg, ...s.sfx } : cfg;
    if (i > 0 && s.transition?.type !== "none" && scenes[i - 1].transition?.type !== "none") add(own.transition, starts[i]);
    for (const p of s.pops || []) if (p.sfx !== false) add(typeof p.sfx === "string" ? p.sfx : own.pop, starts[i] + popTime(p, cuesById[s.id] || []));
    if (s.type === "punchline") add(s.sound ?? own.punchline, starts[i] + 0.12);
  });
  return ev.sort((a, b) => a.at - b.at);
}
