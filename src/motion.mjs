// Motion design rules, as data. Consumed by the stage (cards, code, terminal, image),
// the overlay (cursor, highlights, zoom, lower-thirds) and the style presets.
//   - never linear easing: every move uses one of these presets
//   - entrances combine fade + rise + scale
//   - staggered element timing, 3–6 frames apart
//   - layered backgrounds: drifting gradient, colour grade, film grain, vignette
//   - slow zoom (push-in) on stills
export const EASINGS = {
  expo: "cubic-bezier(.16,1,.3,1)",        // easeOutExpo: fast in, long settle (default)
  spring: "cubic-bezier(.34,1.56,.64,1)",  // overshoot then settle
  quint: "cubic-bezier(.22,1,.36,1)",      // easeOutQuint: softer than expo
  inout: "cubic-bezier(.65,0,.35,1)",      // easeInOutCubic: for camera moves (zoom/pan)
  sine: "cubic-bezier(.37,0,.63,1)",       // easeInOutSine: slow ambient drift
};

export const MOTION_DEFAULTS = {
  ease: "expo", stagger: 4, fps: 30, enter: { rise: 28, scale: 0.965, duration: 0.9 },
  background: { drift: 1, grade: 0.12, grain: 0.05, vignette: 0.3 }, stillZoom: 1.04,
};

export function motionVars(m = {}, fps = 30) {
  const mm = { ...MOTION_DEFAULTS, ...m, enter: { ...MOTION_DEFAULTS.enter, ...(m.enter || {}) },
    background: { ...MOTION_DEFAULTS.background, ...(m.background || {}) } };
  const frames = Math.min(6, Math.max(3, Math.round(mm.stagger)));   // the 3–6 frame rule
  const ease = EASINGS[mm.ease] || EASINGS.expo;
  return {
    "--ease": ease, "--ease-expo": EASINGS.expo, "--ease-spring": EASINGS.spring, "--ease-cam": EASINGS.inout, "--ease-drift": EASINGS.sine,
    "--stagger": `${(frames / fps).toFixed(4)}s`,
    "--enter-rise": `${mm.enter.rise}px`, "--enter-scale": String(mm.enter.scale), "--enter-dur": `${mm.enter.duration}s`,
    "--bg-drift": String(mm.background.drift), "--bg-grade": String(mm.background.grade),
    "--bg-grain": String(mm.background.grain), "--bg-vignette": String(mm.background.vignette),
    "--still-zoom": String(mm.stillZoom),
  };
}

// Delay of the i-th staggered element (seconds), base + i * stagger frames.
export const staggerDelay = (i, { stagger = 4, fps = 30, base = 0.12 } = {}) =>
  +(base + i * Math.min(6, Math.max(3, stagger)) / fps).toFixed(4);
