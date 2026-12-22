// Pluggable TTS. Every backend writes a 48 kHz mono WAV with leading/trailing silence trimmed,
// so measured durations are exactly the spoken part and timing stays tight.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { expandEnv, has, hash, mapLimit, mkdirp, probeDuration, readJson, run, sh } from "../util.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));

const TRIM_START = "silenceremove=start_periods=1:start_threshold=-50dB:start_silence=0.05";
const TRIM = TRIM_START + "," +
  "areverse,silenceremove=start_periods=1:start_threshold=-50dB:start_silence=0.08,areverse";

async function toWav(src, dst) {
  await run("ffmpeg", ["-y", "-v", "error", "-i", src, "-af", TRIM, "-ar", "48000", "-ac", "1", dst]);
}

let edgeCmd;
function edgeCommand() {
  if (edgeCmd !== undefined) return edgeCmd;
  if (has("edge-tts")) edgeCmd = ["edge-tts"];
  else if (has("uvx")) edgeCmd = ["uvx", "edge-tts"];
  else if (has("pipx")) edgeCmd = ["pipx", "run", "edge-tts"];
  else {
    try { sh("python3", ["-c", "import edge_tts"]); edgeCmd = ["python3", "-m", "edge_tts"]; } catch { edgeCmd = null; }
  }
  return edgeCmd;
}

// A Python that can `import edge_tts`, for word boundaries (the CLI only reports sentences).
let edgePy;
export function edgePython() {
  if (edgePy !== undefined) return edgePy;
  edgePy = null;
  const bin = has("edge-tts");
  if (bin) {
    try {  // pipx/pip console script: its shebang is the interpreter that has the package
      const m = /^#!\s*(\S+python\S*)/.exec(fs.readFileSync(bin, "utf8").split("\n")[0]);
      if (m && fs.existsSync(m[1])) edgePy = [m[1]];
    } catch {}
  }
  if (!edgePy) { try { sh("python3", ["-c", "import edge_tts"]); edgePy = ["python3"]; } catch {} }
  if (!edgePy && has("uvx")) edgePy = ["uvx", "--from", "edge-tts", "python"];
  return edgePy;
}

// voice.rate is a multiplier (1.1 = 10% faster); edge-tts wants "+10%"
export const pct = (r) => {
  if (r == null || r === "") return "+0%";
  if (typeof r === "number") { const p = Math.round((r - 1) * 100); return `${p >= 0 ? "+" : ""}${p}%`; }
  return /^[+-]/.test(r) ? r : `+${r}`;
};

export const backends = {
  // Microsoft Edge "Read aloud" neural voices. Free, no key, needs internet.
  async edge({ text, tmp, voice }) {
    const cmd = edgeCommand();
    if (!cmd) throw new Error("edge-tts not found (pip install edge-tts, or brew install uv to use uvx)");
    const mp3 = tmp + ".mp3";
    const args = [...cmd.slice(1), "--voice", voice.voice, `--rate=${pct(voice.rate)}`, `--text=${text}`, "--write-media", mp3];
    if (voice.pitch) args.push(`--pitch=${voice.pitch}`);
    const py = voice.words === false ? null : edgePython();
    let lastErr;
    for (let i = 0; i < 3; i++) {  // the service occasionally drops a connection
      try {
        if (py) {
          // word boundaries come from the library; a failure here falls through to the plain CLI
          const txt = tmp + ".txt", json = tmp + ".json";
          fs.writeFileSync(txt, text);
          try {
            await run(py[0], [...py.slice(1), path.join(HERE, "edge_words.py"), voice.voice, pct(voice.rate), voice.pitch || "", txt, mp3, json]);
            return { file: mp3, words: JSON.parse(fs.readFileSync(json, "utf8")) };
          } catch (e) { lastErr = e; }
        }
        await run(cmd[0], args); return mp3;
      } catch (e) { lastErr = e; await new Promise((r) => setTimeout(r, 800 * (i + 1))); }
    }
    throw lastErr;
  },
  // macOS built-in, offline.
  async say({ text, tmp, voice }) {
    if (!has("say")) throw new Error("`say` is macOS only");
    const aiff = tmp + ".aiff";
    let wpm = 180;
    if (typeof voice.rate === "number") wpm = Math.round(180 * voice.rate);
    const txt = tmp + ".txt";
    fs.writeFileSync(txt, text);   // from a file: a line that starts with a dash is not an option
    await run("say", ["-v", voice.voice, "-r", String(wpm), "-o", aiff, "-f", txt]);
    return aiff;
  },
  // Piper (https://github.com/rhasspy/piper): local, offline, fast. voice.model = path to .onnx
  async piper({ text, tmp, voice }) {
    const bin = has("piper") || has("piper-tts");
    if (!bin) throw new Error("piper not found (pipx install piper-tts)");
    if (!voice.model) throw new Error("piper needs voice.model: path/to/voice.onnx");
    const wav = tmp + ".raw.wav";
    const txt = tmp + ".txt";
    fs.writeFileSync(txt, text);
    const input = fs.openSync(txt, "r");
    try { await run(bin, ["--model", voice.model, "--output_file", wav], { stdio: [input, "pipe", "pipe"] }); }
    finally { fs.closeSync(input); }
    return wav;
  },
  // Placeholder for CI and offline runs: silence of a plausible length, so timing, captions and
  // the whole pipeline still work when no voice can be reached. Nothing is spoken.
  async mock({ text, tmp, voice }) {
    const wav = tmp + ".mock.wav";
    await run("ffmpeg", ["-y", "-v", "error", "-f", "lavfi", "-i", "anullsrc=r=48000:cl=mono", "-t", mockDuration(text, voice.rate).toFixed(3), wav]);
    return { file: wav, words: null, raw: true };
  },
  // Any CLI (e.g. Kokoro): voice.command with {text_file} {out} {voice} placeholders.
  async command({ text, tmp, voice }) {
    if (!voice.command) throw new Error("command backend needs voice.command");
    const txt = tmp + ".txt", out = tmp + ".out.wav";
    fs.writeFileSync(txt, text);
    const q = (s) => `'${String(s).replace(/'/g, "'\\''")}'`;
    const cmd = voice.command.replaceAll("{text_file}", q(txt)).replaceAll("{out}", q(out)).replaceAll("{voice}", q(voice.voice || ""))
      .replaceAll("{model}", q(voice.model || ""));
    await run("sh", ["-c", cmd]);
    return out;
  },
};

// How long a line would take to say: ~14 characters per second (CJK counts double), a beat per pause.
export function mockDuration(text, rate = 1) {
  const chars = [...String(text)].reduce((n, ch) => n + (/[\p{L}\p{N}]/u.test(ch) ? (ch.codePointAt(0) > 0x2e7f ? 2 : 1) : 0), 0);
  const pauses = (String(text).match(/[,.;:!?。、，]/g) || []).length;
  return Math.max(0.6, (chars * 0.07 + pauses * 0.18) / (typeof rate === "number" && rate > 0 ? rate : 1));
}

// The command still holds ${VAR} for the shell to expand: a new value is a new voice.
const lineHash = (text, voice) => hash(voice.backend, voice.voice, pct(voice.rate), voice.pitch, voice.model, voice.command && expandEnv(voice.command), text);

// Synthesize one line, cached by (backend, voice, rate, pitch, text). Returns the trimmed wav,
// its duration and, when the backend reports them (edge), word boundaries relative to the
// trimmed wav: [{text, start, end}]. Other backends return words: null (timing is estimated).
// The same line asked for twice at once is synthesized once; the temporary files have names of
// their own, so another dvk process working on the same line does not get in the way either.
const inFlight = new Map();
let tmpId = 0;
export async function synth(text, voice, cacheDir) {
  const be = backends[voice.backend];
  if (!be) throw new Error(`unknown TTS backend "${voice.backend}" (use ${Object.keys(backends)})`);
  mkdirp(cacheDir);
  const key = lineHash(text, voice);
  const wav = path.join(cacheDir, `${key}.wav`);
  const wordsFile = path.join(cacheDir, `${key}.words.json`);
  if (!inFlight.has(wav)) {
    if (fs.existsSync(wav) && fs.existsSync(wordsFile)) return { wav, duration: probeDuration(wav), words: readJson(wordsFile) };
    inFlight.set(wav, synthTo({ wav, wordsFile }, { be, text, voice, cacheDir, key }).finally(() => inFlight.delete(wav)));
  }
  await inFlight.get(wav);
  return { wav, duration: probeDuration(wav), words: readJson(wordsFile) };
}

async function synthTo({ wav, wordsFile }, { be, text, voice, cacheDir, key }) {
  const name = `${key}.tmp-${process.pid}-${++tmpId}`, tmp = path.join(cacheDir, name), part = `${tmp}.part.wav`;
  try {
    const res = await be({ text, tmp, voice });
    const src = typeof res === "string" ? res : res.file;
    let words = typeof res === "string" ? null : res.words;
    // `raw` output (the mock's silence) must not go through the silence trim
    if (res.raw) await run("ffmpeg", ["-y", "-v", "error", "-i", src, "-ar", "48000", "-ac", "1", part]);
    else await toWav(src, part);
    if (words?.length) {
      // the wav loses its leading silence; shift the boundaries by what was cut
      const head = tmp + ".head.wav";
      await run("ffmpeg", ["-y", "-v", "error", "-i", src, "-af", TRIM_START, "-ar", "48000", "-ac", "1", head]);
      const cut = Math.max(0, probeDuration(src) - probeDuration(head));
      const dur = probeDuration(part);
      words = shiftWords(words, cut, dur);
    }
    fs.writeFileSync(`${tmp}.words.json`, JSON.stringify(words?.length ? words : null));
    fs.renameSync(part, wav);
    fs.renameSync(`${tmp}.words.json`, wordsFile);
  } finally {
    // ours, and what a killed run left behind for this line
    const stale = (f) => f.startsWith(`${key}.tmp`) && Date.now() - (fs.statSync(path.join(cacheDir, f), { throwIfNoEntry: false })?.mtimeMs ?? 0) > 3600e3;
    for (const f of fs.readdirSync(cacheDir)) if (f.startsWith(`${name}.`) || stale(f)) fs.rmSync(path.join(cacheDir, f), { force: true });
  }
}

export function shiftWords(words, cut, dur) {
  const r = (x) => Math.round(Math.min(dur, Math.max(0, x - cut)) * 1000) / 1000;
  return words.map((w) => ({ text: w.text, start: r(w.start), end: r(w.end) }));
}

// Length of a line if it has been synthesized before (no network, no synthesis): for live previews.
export function cachedDuration(text, voice, cacheDir) {
  const wav = path.join(cacheDir, `${lineHash(text, voice)}.wav`);
  try { return fs.existsSync(wav) ? probeDuration(wav) : null; } catch { return null; }
}

// Synthesize all lines; if the primary backend fails anywhere, redo everything with the
// fallback so the whole video keeps one consistent voice.
//   DVK_TTS=<backend>            use this backend instead of the storyboard's (DVK_TTS=mock for offline runs)
//   DVK_TTS_FALLBACK=<backend>   one more fallback after the storyboard's own (DVK_TTS_FALLBACK=mock in CI)
export async function synthAll(lines, voice, cacheDir, { onFallback, concurrency = 4, env = process.env } = {}) {
  const go = (v) => mapLimit(lines, concurrency, (line) => synth(line, v, cacheDir));
  const first = env.DVK_TTS && backends[env.DVK_TTS] ? { ...voice, backend: env.DVK_TTS } : voice;
  const chain = [...new Set([voice.fallback, env.DVK_TTS_FALLBACK].filter((b) => b && b !== first.backend))];
  let v = first;
  for (let i = 0; ; i++) {
    try {
      return { results: await go(v), voice: v };
    } catch (e) {
      if (i >= chain.length) throw e;
      const fb = { ...voice, backend: chain[i], voice: chain[i] === voice.fallback ? voice.fallbackVoice : chain[i], rate: voice.rate };
      onFallback?.(e, fb);
      v = fb;
    }
  }
}

export async function listVoices(backend = "edge", lang) {
  if (backend === "edge") {
    const cmd = edgeCommand();
    if (!cmd) throw new Error("edge-tts not found");
    const out = await run(cmd[0], [...cmd.slice(1), "--list-voices"]);
    return out.split("\n").filter((l) => !lang || l.toLowerCase().startsWith(lang.toLowerCase()));
  }
  if (backend === "say") {
    const out = sh("say", ["-v", "?"]);
    return out.split("\n").filter((l) => !lang || l.includes(`${lang}_`));
  }
  return [];
}
