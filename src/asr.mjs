// Speech recognition with word timestamps, for aligning a recorded voice-over and cleaning up
// screen recordings. Free and local: whisper.cpp (`whisper-cli`) or faster-whisper (an installed
// Python package, or run through `uvx`). A sidecar `<audio>.words.json` is used when present, so a
// transcript made elsewhere (or by hand) works without any engine.
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { has, mkdirp, run, sh } from "./util.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));

function whisperCppModel(env) {
  if (env.DVK_WHISPER_MODEL && fs.existsSync(env.DVK_WHISPER_MODEL)) return env.DVK_WHISPER_MODEL;
  for (const d of [path.join(os.homedir(), ".cache", "whisper.cpp"), path.join(os.homedir(), ".cache", "whisper"), "/opt/homebrew/share/whisper-cpp", "/usr/local/share/whisper-cpp", "/usr/share/whisper.cpp/models"]) {
    if (!fs.existsSync(d)) continue;
    const m = fs.readdirSync(d).filter((f) => /^ggml-.*\.bin$/.test(f)).sort((a, b) => rank(a) - rank(b))[0];
    if (m) return path.join(d, m);
  }
  return null;
}
const rank = (f) => { const i = ["large-v3-turbo", "medium", "small", "base", "tiny"].findIndex((k) => f.includes(k)); return i < 0 ? 9 : i; };

let found;
// Which engine can run here: {kind: "whisper.cpp", cmd, model} | {kind: "faster-whisper", py: [...]} | null
export function findAsr({ env = process.env, hasCmd = has, pyHas = (py) => { try { sh(py, ["-c", "import faster_whisper"]); return true; } catch { return false; } }, fresh = false } = {}) {
  if (env.DVK_ASR === "off" || env.DVK_ASR === "none") return null;
  if (found !== undefined && !fresh) return found;
  let r = null;
  const cpp = hasCmd("whisper-cli") || hasCmd("whisper-cpp");
  const model = cpp ? whisperCppModel(env) : null;
  const want = env.DVK_ASR;
  if (cpp && model && want !== "faster-whisper") r = { kind: "whisper.cpp", cmd: cpp, model };
  else if (hasCmd("python3") && pyHas("python3")) r = { kind: "faster-whisper", py: ["python3"] };
  else if (hasCmd("uvx")) r = { kind: "faster-whisper", py: ["uvx", "--from", "faster-whisper", "python"] };
  if (!fresh) found = r;
  return r;
}

export const ASR_HINT = "install whisper.cpp (brew install whisper-cpp, plus a ggml model in ~/.cache/whisper.cpp or DVK_WHISPER_MODEL), " +
  "or faster-whisper (pip install faster-whisper; with uv installed it runs through uvx on its own), or put a transcript next to the file as <name>.words.json";

// whisper.cpp JSON (-oj with -ml 1 -sow: one word per segment) → words
export function parseWhisperCpp(json) {
  const j = typeof json === "string" ? JSON.parse(json) : json;
  const words = [];
  for (const s of j.transcription || []) {
    const text = String(s.text || "").trim();
    if (!text || /^\[.*\]$/.test(text)) continue;   // [BLANK_AUDIO], [MUSIC]
    words.push({ text, start: (s.offsets?.from ?? 0) / 1000, end: (s.offsets?.to ?? 0) / 1000 });
  }
  return { language: j.result?.language, words };
}

// Accepts [{text,start,end}], {words: [...]}, or whisper-style {segments: [{words: [{word,start,end}]}]}
export function normalizeWords(j) {
  const list = Array.isArray(j) ? j : j.words || (j.segments || []).flatMap((s) => s.words || []);
  return list.map((w) => ({ text: String(w.text ?? w.word ?? "").trim(), start: +w.start, end: +w.end })).filter((w) => w.text && Number.isFinite(w.start) && w.end >= w.start);
}

const fileHash = (f) => crypto.createHash("sha1").update(fs.readFileSync(f)).digest("hex").slice(0, 20);

/**
 * @returns {{words: [{text,start,end}], text, language, engine}} or null when no engine is available
 */
export async function transcribe(file, { lang = "auto", cacheDir, model, prompt, engine } = {}) {
  if (!fs.existsSync(file)) throw new Error(`audio not found: ${file}`);
  const side = `${file}.words.json`;
  if (fs.existsSync(side)) {
    const words = normalizeWords(JSON.parse(fs.readFileSync(side, "utf8")));
    return { words, text: words.map((w) => w.text).join(" "), language: lang, engine: "sidecar" };
  }
  const eng = engine === undefined ? findAsr() : engine;
  if (!eng) return null;
  const l2 = lang === "auto" ? "auto" : String(lang).slice(0, 2);
  const m = model || process.env.DVK_ASR_MODEL || (eng.kind === "whisper.cpp" ? eng.model : "base");
  const cache = cacheDir ? path.join(mkdirp(cacheDir), `${fileHash(file)}-${eng.kind}-${path.basename(String(m))}-${l2}.json`) : null;
  if (cache && fs.existsSync(cache)) { try { return JSON.parse(fs.readFileSync(cache, "utf8")); } catch {} }
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "dvk-asr-"));
  let out;
  try {
    if (eng.kind === "whisper.cpp") {
      const wav = path.join(tmp, "a.wav");
      await run("ffmpeg", ["-y", "-v", "error", "-i", file, "-ac", "1", "-ar", "16000", "-c:a", "pcm_s16le", wav]);
      await run(eng.cmd, ["-m", eng.model, "-f", wav, "-oj", "-of", path.join(tmp, "out"), "-ml", "1", "-sow", ...(l2 === "auto" ? ["-l", "auto"] : ["-l", l2]), ...(prompt ? ["--prompt", prompt] : [])]);
      out = parseWhisperCpp(fs.readFileSync(path.join(tmp, "out.json"), "utf8"));
    } else {
      const json = path.join(tmp, "out.json"), pf = path.join(tmp, "prompt.txt");
      if (prompt) fs.writeFileSync(pf, prompt);
      await run(eng.py[0], [...eng.py.slice(1), path.join(HERE, "asr", "fw_words.py"), file, l2, String(m), json, ...(prompt ? [pf] : [])]);
      out = JSON.parse(fs.readFileSync(json, "utf8"));
    }
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
  const res = { words: normalizeWords(out), text: normalizeWords(out).map((w) => w.text).join(" "), language: out.language || l2, engine: eng.kind };
  if (cache) fs.writeFileSync(cache, JSON.stringify(res));
  return res;
}
