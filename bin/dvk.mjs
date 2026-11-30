#!/usr/bin/env node
// dvk: demo-video-kit CLI
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadStoryboard, StoryboardError } from "../src/storyboard.mjs";
import { build, outDir, runCheck } from "../src/build.mjs";
import { listVoices } from "../src/tts/index.mjs";
import { has } from "../src/util.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const USAGE = `dvk — scripted demo videos from a storyboard

usage:
  dvk init [dir] [--lang ko]          scaffold a storyboard + local demo page
  dvk build [storyboard] [--lang ko|all] [--only a,b] [--fast] [--no-check]
  dvk preview <scene>[,scene] [storyboard] [--lang ko]   fast half-res render of some scenes
  dvk check [storyboard] [--lang ko] [--no-ocr]          re-run verification on the last build
  dvk validate [storyboard]           parse + print scene summary, no rendering
  dvk voices [edge|say] [--lang ko]   list TTS voices
  dvk doctor                          check external tools

storyboard defaults to ./storyboard.yaml`;

const argv = process.argv.slice(2);
const flags = {}, pos = [];
for (let i = 0; i < argv.length; i++) {
  const a = argv[i];
  if (a.startsWith("--")) {
    const [k, v] = a.slice(2).split("=");
    if (v !== undefined) flags[k] = v;
    else if (["lang", "only", "out"].includes(k)) flags[k] = argv[++i];
    else flags[k] = true;
  } else pos.push(a);
}
const cmd = pos.shift();

function load(file, lang) {
  const f = file || (fs.existsSync("storyboard.yaml") ? "storyboard.yaml" : fs.existsSync("storyboard.yml") ? "storyboard.yml" : "storyboard.json");
  if (!fs.existsSync(f)) throw new StoryboardError(`storyboard not found: ${f}`);
  return loadStoryboard(f, { lang });
}
function langsOf(file) {
  const sb = load(file);
  if (flags.lang === "all") return sb.languages;
  return [flags.lang || sb.lang];
}

async function main() {
  switch (cmd) {
    case "init": {
      const dir = path.resolve(pos[0] || ".");
      fs.mkdirSync(path.join(dir, "site"), { recursive: true });
      const tpl = path.join(HERE, "..", "templates");
      const sbFile = path.join(dir, "storyboard.yaml");
      if (fs.existsSync(sbFile) && !flags.force) throw new Error(`${sbFile} exists (use --force)`);
      let sbText = fs.readFileSync(path.join(tpl, "storyboard.yaml"), "utf8");
      if (flags.lang) sbText = sbText.replace(/^lang: en$/m, `lang: ${flags.lang}`);
      fs.writeFileSync(sbFile, sbText);
      if (!fs.existsSync(path.join(dir, "site", "index.html"))) fs.copyFileSync(path.join(tpl, "site", "index.html"), path.join(dir, "site", "index.html"));
      console.log(`created ${sbFile} and site/index.html\nnext: cd ${path.relative(process.cwd(), dir) || "."} && dvk preview intro && dvk build`);
      return;
    }
    case "validate": {
      const sb = load(pos[0], flags.lang);
      console.log(`${sb.title} [${sb.lang}] voice=${sb.voice.backend}:${sb.voice.voice} formats=${sb.outputs.formats.map((f) => f.aspect || f).join(",")}`);
      for (const s of sb.scenes) console.log(`  ${s.id.padEnd(14)} ${s.type.padEnd(8)} ${s.lines.length} line(s)${s.actions ? `, ${s.actions.length} action(s)` : ""}  ${s.lines[0]?.text?.slice(0, 60) || ""}`);
      return;
    }
    case "build": {
      let failed = false;
      for (const lang of langsOf(pos[0])) {
        const sb = load(pos[0], lang);
        try {
          await build(sb, { fast: !!flags.fast, check: !flags["no-check"], only: flags.only?.split(",") });
        } catch (e) { if (!e.report) throw e; console.error(`✗ ${e.message}`); failed = true; }
      }
      if (failed) process.exit(1);
      return;
    }
    case "preview": {
      const ids = (pos.shift() || "").split(",").filter(Boolean);
      if (!ids.length) throw new Error("usage: dvk preview <scene>[,scene] [storyboard]");
      const sb = load(pos[0], flags.lang);
      const r = await build(sb, { preview: ids, check: false });
      console.log(r.files["16x9"]);
      return;
    }
    case "check": {
      const sb = load(pos[0], flags.lang);
      const dir = outDir(sb);
      if (!fs.existsSync(path.join(dir, "report.json"))) throw new Error(`no build found in ${dir}; run dvk build first`);
      const r = await runCheck(sb, { dir, ocr: flags["no-ocr"] ? false : undefined });
      if (!r.ok) process.exit(1);
      return;
    }
    case "voices": {
      const lines = await listVoices(pos[0] || "edge", flags.lang);
      console.log(lines.join("\n"));
      return;
    }
    case "doctor": {
      const tools = [["ffmpeg", "brew install ffmpeg", true], ["ffprobe", "brew install ffmpeg", true],
        ["tesseract", "brew install tesseract tesseract-lang  (optional, OCR check)"], ["edge-tts", "pipx install edge-tts  (or brew install uv: uvx edge-tts is used automatically)"],
        ["uvx", "brew install uv  (runs edge-tts without installing)"], ["say", "macOS only (offline fallback voice)"], ["piper", "pipx install piper-tts  (optional)"]];
      for (const [t, hint, req] of tools) console.log(`${has(t) ? "✓" : req ? "✗" : "-"} ${t.padEnd(10)} ${has(t) || hint}`);
      try { const { chromium } = await import("playwright"); console.log(`✓ chromium   ${chromium.executablePath()}`); }
      catch { console.log("✗ playwright  npm install && npx playwright install chromium"); }
      return;
    }
    default:
      console.log(USAGE);
      if (cmd && cmd !== "help" && cmd !== "--help") process.exit(2);
  }
}

main().catch((e) => {
  console.error(e instanceof StoryboardError ? `storyboard error: ${e.message}` : e.stack || e.message);
  process.exit(1);
});
