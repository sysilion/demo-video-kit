import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { EASINGS, motionVars, staggerDelay } from "../src/motion.mjs";
import { PRESETS } from "../src/styles.mjs";
import { normalize } from "../src/storyboard.mjs";

// split on commas outside parentheses
const topLevel = (s) => { const out = []; let depth = 0, cur = ""; for (const ch of s) { if (ch === "(") depth++; if (ch === ")") depth--; if (ch === "," && !depth) { out.push(cur); cur = ""; } else cur += ch; } out.push(cur); return out; };
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

test("no linear (or default) easing anywhere in the stage or overlay", () => {
  for (const f of ["src/stage/stage.html", "src/stage/overlay.js"]) {
    const css = fs.readFileSync(path.join(ROOT, f), "utf8");
    const decls = [...css.matchAll(/(?:animation|transition)\s*:\s*([^;}"`]+)/g)].map((m) => m[1]);
    assert.ok(decls.length >= 4, f);
    for (const d of decls) {
      if (/^none$/.test(d.trim()) || /^\$\{/.test(d.trim())) continue;
      // the one exception: a news ticker scrolls at constant speed (documented in motion-rules.md)
      if (/^dvk-tick\b/.test(d.trim())) continue;
      assert.ok(!/\blinear\b(?!-gradient)/.test(d), `${f}: linear easing in "${d}"`);
      assert.ok(!/(^|[\s,])(ease|ease-in|ease-out|ease-in-out)([\s,]|$)/.test(d), `${f}: default easing keyword in "${d}"`);
      for (const part of topLevel(d)) {
        if (/\b(\d*\.?\d+m?s)\b/.test(part) && !/blink|steps\(|grain/.test(part))
          assert.ok(/cubic-bezier|var\(--(ease|E)/.test(part) || /var\(--E\)/.test(part), `${f}: missing easing preset in "${part.trim()}"`);
      }
    }
  }
});

test("background layers and slow still zoom exist", () => {
  const html = fs.readFileSync(path.join(ROOT, "src/stage/stage.html"), "utf8");
  for (const id of ["bg", "grade", "grain", "vig"]) assert.match(html, new RegExp(`id="${id}"`));
  assert.match(html, /@keyframes push/);
  assert.match(html, /translateY\(var\(--enter-rise[^)]*\)\) scale\(var\(--enter-scale/, "entrance = fade + rise + scale");
});

test("stagger stays within 3–6 frames", () => {
  assert.equal(motionVars({ stagger: 1 })["--stagger"], (3 / 30).toFixed(4) + "s");
  assert.equal(motionVars({ stagger: 12 })["--stagger"], (6 / 30).toFixed(4) + "s");
  assert.equal(motionVars({}, 60)["--stagger"], (4 / 60).toFixed(4) + "s");
  assert.equal(staggerDelay(2, { stagger: 5 }), +(0.12 + 10 / 30).toFixed(4));
  assert.equal(motionVars({ ease: "spring" })["--ease"], EASINGS.spring);
  assert.equal(motionVars({ ease: "linear" })["--ease"], EASINGS.expo, "unknown/linear falls back to expo");
});

test("every style preset carries motion settings; storyboard and scene override them", () => {
  for (const [k, p] of Object.entries(PRESETS)) {
    assert.ok(p.motion && EASINGS[p.motion.ease], k);
    assert.ok(p.motion.stagger >= 3 && p.motion.stagger <= 6, k);
  }
  const sb = normalize({ style: "promo", motion: { background: { grain: 0 } }, scenes: [{ title: "a" }, { title: "b", motion: { ease: "expo" } }] }, { baseDir: "." });
  assert.equal(sb.motion.ease, "spring");
  assert.equal(sb.motion.background.grain, 0);
  assert.equal(sb.motion.background.vignette, 0.45);
  assert.equal(sb.scenes[1].motion.ease, "expo");
});
