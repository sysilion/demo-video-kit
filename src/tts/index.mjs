// Pluggable TTS. Every backend writes a 48 kHz mono WAV with leading/trailing silence trimmed,
// so measured durations are exactly the spoken part and timing stays tight.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { has, hash, mkdirp, probeDuration, run, sh } from "../util.mjs";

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
    await run("say", ["-v", voice.voice, "-r", String(wpm), "-o", aiff, text]);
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
    await run("sh", ["-c", `"${bin}" --model "${voice.model}" --output_file "${wav}" < "${txt}"`]);
    return wav;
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

// Synthesize one line, cached by (backend, voice, rate, pitch, text). Returns the trimmed wav,
// its duration and, when the backend reports them (edge), word boundaries relative to the
// trimmed wav: [{text, start, end}]. Other backends return words: null (timing is estimated).
export async function synth(text, voice, cacheDir) {
  const be = backends[voice.backend];
  if (!be) throw new Error(`unknown TTS backend "${voice.backend}" (use ${Object.keys(backends)})`);
  mkdirp(cacheDir);
  const key = hash(voice.backend, voice.voice, pct(voice.rate), voice.pitch, voice.model, voice.command, text);
  const wav = path.join(cacheDir, `${key}.wav`);
  const wordsFile = path.join(cacheDir, `${key}.words.json`);
  if (!fs.existsSync(wav) || !fs.existsSync(wordsFile)) {
    const tmp = path.join(cacheDir, `${key}.tmp`);
    const res = await be({ text, tmp, voice });
    const src = typeof res === "string" ? res : res.file;
    let words = typeof res === "string" ? null : res.words;
    await toWav(src, wav + ".part.wav");
    if (words?.length) {
      // the wav loses its leading silence; shift the boundaries by what was cut
      const head = tmp + ".head.wav";
      await run("ffmpeg", ["-y", "-v", "error", "-i", src, "-af", TRIM_START, "-ar", "48000", "-ac", "1", head]);
      const cut = Math.max(0, probeDuration(src) - probeDuration(head));
      const dur = probeDuration(wav + ".part.wav");
      words = shiftWords(words, cut, dur);
    }
    fs.renameSync(wav + ".part.wav", wav);
    fs.writeFileSync(wordsFile, JSON.stringify(words?.length ? words : null));
    for (const f of fs.readdirSync(cacheDir)) if (f.startsWith(`${key}.tmp`)) fs.rmSync(path.join(cacheDir, f), { force: true });
  }
  let words = null;
  try { words = JSON.parse(fs.readFileSync(wordsFile, "utf8")); } catch {}
  return { wav, duration: probeDuration(wav), words };
}

export function shiftWords(words, cut, dur) {
  const r = (x) => Math.round(Math.min(dur, Math.max(0, x - cut)) * 1000) / 1000;
  return words.map((w) => ({ text: w.text, start: r(w.start), end: r(w.end) }));
}

// Synthesize all lines; if the primary backend fails anywhere, redo everything with the
// fallback so the whole video keeps one consistent voice.
export async function synthAll(lines, voice, cacheDir, { onFallback, concurrency = 4 } = {}) {
  const go = async (v) => {
    const res = new Array(lines.length);
    let i = 0;
    const worker = async () => { while (i < lines.length) { const k = i++; res[k] = await synth(lines[k], v, cacheDir); } };
    await Promise.all(Array.from({ length: Math.min(concurrency, lines.length) }, worker));
    return res;
  };
  try {
    return { results: await go(voice), voice };
  } catch (e) {
    if (!voice.fallback || voice.fallback === voice.backend) throw e;
    const fb = { ...voice, backend: voice.fallback, voice: voice.fallbackVoice, rate: voice.rate };
    onFallback?.(e, fb);
    return { results: await go(fb), voice: fb };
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
