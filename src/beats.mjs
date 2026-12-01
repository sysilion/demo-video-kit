// Beat-synced music: find the beats of a user-supplied track, then nudge scene cuts onto them.
// Detection uses aubio when it is installed; otherwise a small onset detector written here
// (ffmpeg decodes to PCM, then energy flux → tempo by autocorrelation → beat phase), no numpy.
// The alignment is pure: each cut may move to the nearest beat within a window (±250 ms) by
// holding the outgoing scene a little longer, or shortening its closing hold when there is
// slack after the narration. Narration is never cut and never moves inside its scene.
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { has, hash, mkdirp } from "./util.mjs";

const r3 = (x) => Math.round(x * 1000) / 1000;

// music.beatSync: true | {window, pops, meter}  →  config or null
export function normalizeBeatSync(v) {
  if (!v) return null;
  const o = v === true ? {} : { ...v };
  return { window: Math.min(0.5, Math.max(0.02, Number(o.window ?? 0.25))), pops: !!o.pops, meter: Math.max(1, Math.round(o.meter ?? 4)) };
}

// --- detection ------------------------------------------------------------------------------
export function decodePcm(file, rate = 11025) {
  const r = spawnSync("ffmpeg", ["-v", "error", "-i", file, "-ac", "1", "-ar", String(rate), "-f", "s16le", "-"], { maxBuffer: 512 << 20 });
  if (r.status !== 0) throw new Error(`could not decode ${file}: ${String(r.stderr).slice(-300)}`);
  const n = r.stdout.length >> 1, pcm = new Float32Array(n);
  for (let i = 0; i < n; i++) pcm[i] = r.stdout.readInt16LE(i * 2) / 32768;
  return pcm;
}

// Onset strength per hop: half-wave rectified rise of the log energy of the pre-emphasised signal.
export function onsetEnvelope(pcm, { frame = 512, hop = 128 } = {}) {
  const n = Math.max(0, Math.floor((pcm.length - frame) / hop));
  const energy = new Float32Array(n), env = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    let e = 0;
    for (let k = 1; k < frame; k++) { const d = pcm[i * hop + k] - 0.95 * pcm[i * hop + k - 1]; e += d * d; }
    energy[i] = Math.log1p(1000 * e / frame);
  }
  for (let i = 1; i < n; i++) env[i] = Math.max(0, energy[i] - energy[i - 1]);
  return { env, energy };
}

// Tempo from the autocorrelation of the onset envelope, 60–200 BPM with a mild preference for ~120.
export function detectTempo(env, hopRate, { min = 60, max = 200 } = {}) {
  const n = env.length;
  let mean = 0;
  for (let i = 0; i < n; i++) mean += env[i];
  mean /= n || 1;
  const lo = Math.max(2, Math.floor(hopRate * 60 / max)), hi = Math.min(n - 2, Math.ceil(hopRate * 60 / min));
  const acf = (lag) => { let s = 0; for (let i = 0; i + lag < n; i++) s += (env[i] - mean) * (env[i + lag] - mean); return s / (n - lag); };
  let best = null;
  const vals = [];
  for (let lag = lo; lag <= hi; lag++) {
    const bpm = hopRate * 60 / lag;
    const v = acf(lag) * Math.exp(-0.5 * (Math.log2(bpm / 120) / 0.9) ** 2);
    vals[lag] = v;
    if (!best || v > best.v) best = { lag, v };
  }
  if (!best || best.v <= 0) return null;
  // parabolic refinement between neighbouring lags
  const a = vals[best.lag - 1] ?? best.v, b = best.v, c = vals[best.lag + 1] ?? best.v;
  const off = a - 2 * b + c !== 0 ? 0.5 * (a - c) / (a - 2 * b + c) : 0;
  const period = (best.lag + Math.max(-0.5, Math.min(0.5, off))) / hopRate;
  return { bpm: r3(60 / period), period };
}

// Beat times: best phase of a regular grid, each beat pulled to the local onset peak so slow drift is followed.
export function trackBeats(env, hopRate, period, { meter = 4, energy, lead = 0 } = {}) {
  const P = period * hopRate, n = env.length;
  if (!(P > 1) || n < P) return { beats: [], downbeats: [] };
  let bestPhase = 0, bestScore = -1;
  for (let ph = 0; ph < Math.floor(P); ph++) {
    let s = 0;
    for (let t = ph; t < n; t += P) { const i = Math.round(t); s += Math.max(env[i - 1] ?? 0, env[i] ?? 0, env[i + 1] ?? 0); }
    if (s > bestScore) { bestScore = s; bestPhase = ph; }
  }
  const beats = [];
  const reach = Math.max(1, Math.round(P * 0.08));
  let t = bestPhase;
  while (t < n) {
    let pk = Math.round(t), pv = -1;
    for (let i = Math.max(0, Math.round(t) - reach); i <= Math.min(n - 1, Math.round(t) + reach); i++) if (env[i] > pv) { pv = env[i]; pk = i; }
    const at = pv > 0.25 * (bestScore / Math.max(1, n / P)) ? pk : t;   // weak beat: stay on the grid
    beats.push(at);
    t = at + P;
  }
  // downbeat: the position in the bar that carries the most energy
  const e = energy || env;
  let down = 0, downScore = -1;
  for (let j = 0; j < meter; j++) {
    let s = 0, c = 0;
    for (let k = j; k < beats.length; k += meter) { const i = Math.round(beats[k]); s += Math.max(e[i] ?? 0, e[i + 1] ?? 0, e[i + 2] ?? 0); c++; }
    if (c && s / c > downScore) { downScore = s / c; down = j; }
  }
  // the envelope rises in the first analysis frame that reaches the onset: add the frame's reach (`lead` seconds)
  const sec = (i) => r3(i / hopRate + lead);
  return { beats: beats.map(sec), downbeats: beats.filter((_, k) => k % meter === down).map(sec) };
}

export function parseAubio(stdout) {
  return String(stdout).split("\n").map((l) => parseFloat(l)).filter((x) => Number.isFinite(x) && x >= 0);
}

/** @returns {{bpm, beats:number[], downbeats:number[], duration, engine}} cached by file content */
export function analyzeBeats(file, { cacheDir, meter = 4, engine, aubio = has("aubio") ? ["aubio", "beat"] : has("aubiotrack") ? ["aubiotrack", "-i"] : null } = {}) {
  if (!fs.existsSync(file)) throw new Error(`music file not found: ${file}`);
  const st = fs.statSync(file);
  const cache = cacheDir ? path.join(mkdirp(cacheDir), `${hash("beats-3", path.resolve(file), st.size, Math.round(st.mtimeMs), meter, engine ?? !!aubio)}.json`) : null;
  if (cache && fs.existsSync(cache)) { try { return JSON.parse(fs.readFileSync(cache, "utf8")); } catch {} }
  const rate = 11025, hop = 128, hopRate = rate / hop;
  const pcm = decodePcm(file, rate);
  const duration = r3(pcm.length / rate);
  let out = null;
  if (aubio && engine !== "js") {
    const r = spawnSync(aubio[0], [...aubio.slice(1), file], { encoding: "utf8" });
    const beats = r.status === 0 ? parseAubio(r.stdout) : [];
    if (beats.length >= 4) {
      const gaps = beats.slice(1).map((b, i) => b - beats[i]).sort((a, b) => a - b);
      out = { engine: "aubio", bpm: r3(60 / gaps[gaps.length >> 1]), beats: beats.map(r3), downbeats: beats.filter((_, k) => k % meter === 0).map(r3), duration };
    }
  }
  if (!out) {
    const { env, energy } = onsetEnvelope(pcm, { hop });
    const tempo = detectTempo(env, hopRate);
    if (!tempo) out = { engine: "onset", bpm: null, beats: [], downbeats: [], duration };
    else out = { engine: "onset", bpm: tempo.bpm, ...trackBeats(env, hopRate, tempo.period, { meter, energy, lead: (512 - hop / 2) / rate }), duration };
  }
  if (cache) fs.writeFileSync(cache, JSON.stringify(out));
  return out;
}

// The music loops under the video: repeat the beat list until `total` seconds are covered.
export function beatGrid(a, total) {
  const out = { beats: [], downbeats: [] };
  if (!a?.beats?.length || !(a.duration > 0)) return out;
  for (const k of ["beats", "downbeats"]) for (let off = 0; off < total + 1; off += a.duration) for (const b of a[k]) if (b + off <= total + 1) out[k].push(r3(b + off));
  return out;
}

export function nearest(sorted, t) {
  if (!sorted.length) return null;
  let lo = 0, hi = sorted.length - 1;
  while (lo < hi) { const m = (lo + hi) >> 1; if (sorted[m] < t) lo = m + 1; else hi = m; }
  return lo > 0 && Math.abs(sorted[lo - 1] - t) <= Math.abs(sorted[lo] - t) ? sorted[lo - 1] : sorted[lo];
}

/**
 * Move each cut to a beat. Causal: a cut only depends on the scenes before it, so the same
 * answer comes out while recording scene by scene and afterwards over the whole timeline.
 * @param scenes [{duration, x, slack}]  x: transition into the next scene (the cut is at its middle);
 *               slack: seconds of closing hold that may be trimmed (after narration and actions)
 * @returns {deltas:number[], aligned, shifts:number[]}  delta[k] is added to scene k's length
 */
export function alignCuts(scenes, beats, { window = 0.25 } = {}) {
  const deltas = scenes.map(() => 0), shifts = [];
  let t = 0, D = 0, aligned = 0;
  for (let k = 0; k < scenes.length - 1; k++) {
    const s = scenes[k];
    const cut = t + s.duration - (s.x || 0) / 2;          // on the original timeline
    t += s.duration - (s.x || 0);
    const cands = beats.filter((b) => Math.abs(b - cut) <= window + 1e-9).sort((a, b) => Math.abs(a - cut) - Math.abs(b - cut));
    let done = false;
    for (const b of cands) {
      const delta = b - cut - D;                           // what this scene must grow (or shrink) by
      if (delta < -Math.max(0, s.slack ?? 0) - 1e-9) continue;
      deltas[k] = r3(delta); D += delta; aligned++; done = true;
      break;
    }
    shifts.push(done ? r3(D) : null);
  }
  return { deltas, aligned, cuts: Math.max(0, scenes.length - 1), shifts };
}

// A pop that falls within the window of a downbeat lands on it.
export function snapToBeat(t, downbeats, window = 0.25) {
  const b = nearest(downbeats, t);
  return b != null && Math.abs(b - t) <= window ? b : t;
}

// A click track for tests and demos: short sine bursts on every beat, a higher and louder one on the downbeat.
// Written as 16-bit PCM WAV with no external tool. Nothing here is copied from any recording.
export function clickTrack(file, { bpm = 120, seconds = 16, meter = 4, rate = 44100, volume = 0.5 } = {}) {
  const n = Math.round(seconds * rate), pcm = new Int16Array(n), period = 60 / bpm;
  for (let k = 0; k * period < seconds; k++) {
    const down = k % meter === 0, f = down ? 1320 : 880, amp = volume * (down ? 1 : 0.55), start = Math.round(k * period * rate), len = Math.round(0.045 * rate);
    for (let i = 0; i < len && start + i < n; i++) pcm[start + i] += Math.round(32767 * amp * Math.sin(2 * Math.PI * f * i / rate) * Math.exp(-i / (0.012 * rate)));
  }
  const head = Buffer.alloc(44);
  head.write("RIFF", 0); head.writeUInt32LE(36 + n * 2, 4); head.write("WAVEfmt ", 8); head.writeUInt32LE(16, 16); head.writeUInt16LE(1, 20); head.writeUInt16LE(1, 22);
  head.writeUInt32LE(rate, 24); head.writeUInt32LE(rate * 2, 28); head.writeUInt16LE(2, 32); head.writeUInt16LE(16, 34); head.write("data", 36); head.writeUInt32LE(n * 2, 40);
  fs.writeFileSync(file, Buffer.concat([head, Buffer.from(pcm.buffer)]));
  return file;
}
