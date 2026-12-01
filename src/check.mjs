// Verification: forbidden strings (secrets, banned words) and expected text, checked
// against the narration/captions, captured DOM text, terminal output and OCR of sampled frames.
import fs from "node:fs";
import path from "node:path";
import { has, mkdirp, run, sh } from "./util.mjs";

// Common credential shapes. Kept specific to avoid false alarms on normal prose.
export const SECRET_PATTERNS = [
  ["AWS access key", /\b(AKIA|ASIA)[0-9A-Z]{16}\b/],
  ["GitHub token", /\b(gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{40,})\b/],
  ["OpenAI/Anthropic key", /\bsk-(ant-|proj-)?[A-Za-z0-9_-]{20,}\b/],
  ["Google API key", /\bAIza[0-9A-Za-z_-]{35}\b/],
  ["Slack token", /\bxox[abprs]-[A-Za-z0-9-]{10,}\b/],
  ["Stripe key", /\b(sk|rk)_(live|test)_[A-Za-z0-9]{16,}\b/],
  ["Private key block", /-----BEGIN [A-Z ]*PRIVATE KEY-----/],
  ["JWT", /\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/],
  ["Bearer header", /\bBearer\s+[A-Za-z0-9._~+/-]{24,}=*/],
  ["Password assignment", /\b(password|passwd|secret|api[_-]?key)\s*[:=]\s*["']?[^\s"']{8,}/i],
];

// "word" -> case-insensitive substring; "/re/flags" -> regex
export function toMatcher(p) {
  if (p instanceof RegExp) return p;
  const m = /^\/(.+)\/([a-z]*)$/.exec(p);
  if (m) return new RegExp(m[1], m[2]);
  return new RegExp(String(p).replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i");
}

const norm = (s) => String(s).toLowerCase().replace(/\s+/g, " ");

export function findForbidden(sources, { forbid = [], secrets = true }) {
  const pats = [...(secrets ? SECRET_PATTERNS : []), ...forbid.map((f) => [`forbidden "${f}"`, toMatcher(f)])];
  const hits = [];
  for (const src of sources) {
    for (const [name, re] of pats) {
      const m = re.exec(src.text);
      if (m) hits.push({ rule: name, where: src.where, scene: src.scene, match: redact(m[0]) });
    }
  }
  return hits;
}
const redact = (s) => (s.length > 10 ? s.slice(0, 6) + "…" + s.slice(-2) : s);

// expected: [{text, scene?}] must appear in on-screen text (DOM or OCR) of that scene (or anywhere)
export function findMissing(sources, expected) {
  const screen = sources.filter((s) => s.kind === "dom" || s.kind === "ocr");
  return expected.filter((e) => {
    const re = toMatcher(e.text);
    const pool = screen.filter((s) => !e.scene || s.scene === e.scene);
    // OCR is fuzzy: also accept a whitespace-insensitive match
    return !pool.some((s) => re.test(s.text) || norm(s.text).replace(/ /g, "").includes(norm(e.text).replace(/ /g, "")));
  });
}

export function tesseractLangs() {
  if (!has("tesseract")) return null;
  try {
    return sh("tesseract", ["--list-langs"]).split("\n").slice(1).map((s) => s.trim()).filter(Boolean);
  } catch { return null; }
}

// Sample frames every `every` seconds and OCR them (parallel).
export async function ocrVideo(video, { every = 1, lang = "en", workDir, scenes = [], starts = [] }) {
  const langs = tesseractLangs();
  if (!langs) return { skipped: "tesseract not installed (brew install tesseract)" };
  const want = ["eng"];
  const map = { ko: "kor", ja: "jpn", zh: "chi_sim" };
  if (map[lang.slice(0, 2)]) want.push(map[lang.slice(0, 2)]);
  const use = want.filter((l) => langs.includes(l));
  const missing = want.filter((l) => !langs.includes(l));
  const dir = mkdirp(path.join(workDir, "ocr"));
  for (const f of fs.readdirSync(dir)) fs.rmSync(path.join(dir, f));
  await run("ffmpeg", ["-y", "-v", "error", "-i", video, "-vf", `fps=1/${every},scale=1920:-2`, path.join(dir, "s%05d.png")]);
  const files = fs.readdirSync(dir).filter((f) => f.endsWith(".png")).sort();
  const results = new Array(files.length);
  let i = 0;
  const worker = async () => {
    while (i < files.length) {
      const k = i++;
      // one thread per process: several tesseracts each spinning up OpenMP threads fight over the cores
      // (a 40-frame check took 10 minutes on a 4-core CI runner, seconds with the limit)
      const text = await run("tesseract", [path.join(dir, files[k]), "-", "-l", use.join("+"), "--psm", "11"], { env: { ...process.env, OMP_THREAD_LIMIT: "1" } }).catch(() => "");
      const t = k * every + every / 2;
      let scene = scenes[0]?.id;
      starts.forEach((s, j) => { if (t >= s) scene = scenes[j].id; });
      results[k] = { t, scene, text };
    }
  };
  await Promise.all(Array.from({ length: 4 }, worker));
  return { frames: results, langs: use, missingLangs: missing };
}
