#!/usr/bin/env node
// dvk: demo-video-kit CLI
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadStoryboard, StoryboardError } from "../src/storyboard.mjs";
import { applyPlan, build, captureTerminal, outDir, planFit, preflight, printPlan, runCheck, serveStatic, startServers } from "../src/build.mjs";
import { initFrom } from "../src/draft.mjs";
import { prDemo } from "../src/pr.mjs";
import { captureHelper, desktopSupport } from "../src/desktop.mjs";
import { launchBrowser } from "../src/record.mjs";
import { review } from "../src/review.mjs";
import { parseLength } from "../src/planner.mjs";
import { PRESETS } from "../src/styles.mjs";
import { addShortVariants } from "../src/shorten.mjs";
import { pronounce } from "../src/storyboard.mjs";
import { listVoices } from "../src/tts/index.mjs";
import { has } from "../src/util.mjs";
import { cacheInfo, cleanCache, fmtBytes } from "../src/cache.mjs";
import { runQa } from "../src/qa.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const USAGE = `dvk — scripted demo videos from a storyboard

usage:
  dvk init [dir] [--lang ko] [--style clean]   scaffold a storyboard + local demo page
  dvk init [dir] --from <repo path | URL> [--lang ko|en] [--style ..] [--duration 30] [--llm gemini]
            [--url http://localhost:3000] [--pages 4]   draft a storyboard (hook, flows, CTA) from a repo's
                                      README/metadata/routes or by crawling a site, then dry-run and repair it
  dvk pr [--base main] [--head HEAD] [--repo .] [--lang ko|en] [--style dev] [--duration 20] [--llm gemini]
            [--url http://localhost:3000] [--no-build] [--out dir]
            [--comment owner/repo#n [--assets-url URL | --upload]]
                                      demo video for a pull request: reads the git diff, finds the affected routes,
                                      components and CLI, builds a 15–30s video + a markdown snippet (GIF + mp4 link).
                                      Posts to the PR only with --comment
  dvk build [storyboard] [--lang ko|all] [--style promo] [--duration 30] [--variants 15,30,60]
            [--auto-variants simple|llm] [--only a,b] [--fast] [--no-check] [--no-preflight]
            [--word-captions highlight|pop|off]   karaoke captions: current word lit, or 1–3 word pops
            [--no-cache]                          re-record every scene (default: unchanged scenes are reused)
            [--strict] [--no-qa]                  the quality report runs last; --strict fails the build on any warning
  dvk qa [storyboard | video.mp4] [--lang ko] [--strict]   quality report for the last build: loudness (-14 LUFS /
                                      -1 dBTP), caption reading speed, contrast, black and frozen frames, silence
                                      gaps, A/V mismatch → score + issues with timestamps (qa.json, qa.md)
  dvk cache [storyboard]              what the render cache holds
  dvk cache clean [storyboard] [--all]   drop cached scene recordings and dry runs (--all: narration, LLM, SFX too)
  dvk review [storyboard] [--style ..] [--duration ..] [--only a,b]   contact sheet of key frames + cuts
                                      with safe zones, in seconds, before the full render
  dvk plan [storyboard] --duration 30 [--style ..] [--auto-variants ..]   fitted timeline, no rendering
  dvk styles                          list style presets
  dvk preview <scene>[,scene] [storyboard] [--lang ko]   fast half-res render of some scenes
  dvk check [storyboard] [--lang ko] [--no-ocr]          re-run verification on the last build
  dvk check --dry-run [storyboard]    pre-flight: run browser actions fast, report missing selectors,
                                      failed navigations and console errors (build runs this first)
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
    else if (["lang", "only", "out", "style", "styles", "duration", "variants", "auto-variants", "length", "word-captions", "from", "llm", "url", "pages", "base", "head", "repo", "comment", "assets-url"].includes(k)) flags[k] = argv[++i];
    else flags[k] = true;
  } else pos.push(a);
}
const cmd = pos.shift();

function load(file, lang) {
  const f = file || (fs.existsSync("storyboard.yaml") ? "storyboard.yaml" : fs.existsSync("storyboard.yml") ? "storyboard.yml" : "storyboard.json");
  if (!fs.existsSync(f)) throw new StoryboardError(`storyboard not found: ${f}`);
  return loadStoryboard(f, { lang, style: flags.style, styles: flags.styles, length: flags.duration ?? flags.length,
    words: flags["word-captions"] === undefined ? undefined : flags["word-captions"] === true ? "highlight" : flags["word-captions"] });
}
function langsOf(file) {
  const sb = load(file);
  if (flags.lang === "all") return sb.languages;
  return [flags.lang || sb.lang];
}

async function main() {
  switch (cmd) {
    case "init": {
      if (flags.from) {
        const llm = flags.llm === true ? "gemini" : flags.llm ?? process.env.DVK_LLM;
        const r = await initFrom(flags.from, { dir: pos[0], lang: flags.lang || "en", style: flags.style, duration: flags.duration ? parseLength(flags.duration) : undefined,
          llm, url: flags.url, pages: flags.pages ? Number(flags.pages) : 4, force: !!flags.force,
          deps: { launchBrowser, serveStatic, preflight, loadStoryboard } });
        console.log(`\ndraft: ${r.file}`);
        for (const n of r.draft.notes) console.log(`  · ${n}`);
        for (const f of r.flagged) console.log(`  ! ${f}`);
        console.log(r.verified === true ? "  ✓ check --dry-run passed on the draft" : r.verified === false ? "  ✗ check --dry-run still fails: fix the flagged steps" : "  - no browser scenes to dry-run");
        const shown = path.relative(process.cwd(), r.file).startsWith("../..") ? r.file : path.relative(process.cwd(), r.file);
        console.log(`next: dvk review ${shown}  &&  dvk build ${shown}`);
        if (r.verified === false) process.exit(1);
        return;
      }
      const dir = path.resolve(pos[0] || ".");
      fs.mkdirSync(path.join(dir, "site"), { recursive: true });
      const tpl = path.join(HERE, "..", "templates");
      const sbFile = path.join(dir, "storyboard.yaml");
      if (fs.existsSync(sbFile) && !flags.force) throw new Error(`${sbFile} exists (use --force)`);
      let sbText = fs.readFileSync(path.join(tpl, "storyboard.yaml"), "utf8");
      if (flags.lang) sbText = sbText.replace(/^lang: en$/m, `lang: ${flags.lang}`);
      if (flags.style) sbText = sbText.replace(/^style: clean/m, `style: ${flags.style}`);
      fs.writeFileSync(sbFile, sbText);
      if (!fs.existsSync(path.join(dir, "site", "index.html"))) fs.copyFileSync(path.join(tpl, "site", "index.html"), path.join(dir, "site", "index.html"));
      console.log(`created ${sbFile} and site/index.html\nnext: cd ${path.relative(process.cwd(), dir) || "."} && dvk preview intro && dvk build`);
      return;
    }
    case "pr": {
      const llm = flags.llm === true ? "gemini" : flags.llm ?? process.env.DVK_LLM;
      const r = await prDemo({ repo: flags.repo || ".", base: flags.base || "main", head: flags.head || "HEAD", lang: flags.lang || "en", style: flags.style,
        duration: flags.duration ? parseLength(flags.duration) : undefined, llm, url: flags.url, out: flags.out, comment: flags.comment,
        assetsUrl: flags["assets-url"], upload: !!flags.upload, doBuild: !flags["no-build"],
        deps: { launchBrowser, serveStatic, loadStoryboard, preflight, build: (sb, o) => build(sb, { ...o, cache: !flags["no-cache"] }) } });
      console.log(`\nstoryboard: ${r.storyboard}`);
      if (r.files.mp4) console.log(`video:      ${r.files.mp4}\ngif:        ${r.files.gif}`);
      console.log(`snippet:    ${r.markdown}`);
      console.log(r.posted != null ? `posted to ${flags.comment}` : "not posted (pass --comment owner/repo#n to post it with gh)");
      console.log("\n" + fs.readFileSync(r.markdown, "utf8"));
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
      const targets = flags.variants ? String(flags.variants).split(",").map((v) => parseLength(v)) : [undefined];
      const summary = [];
      if (!flags["no-preflight"]) {
        const pf = await preflight(load(pos[0], langsOf(pos[0])[0]), { cache: !flags["no-cache"] });
        if (!pf.ok) { console.error("✗ preflight failed; fix the storyboard (or pass --no-preflight)"); process.exit(1); }
      }
      for (const lang of langsOf(pos[0])) {
        for (const target of targets) {
          const sb = load(pos[0], lang);
          try {
            const r = await build(sb, { fast: !!flags.fast, check: !flags["no-check"], only: flags.only?.split(","), target, autoVariants: flags["auto-variants"], cache: !flags["no-cache"],
              qa: flags["no-qa"] || flags.only ? false : flags.strict ? "strict" : true });
            summary.push(r);
          } catch (e) { if (!e.report) throw e; console.error(`✗ ${e.message}`); summary.push(e.report); failed = true; }
        }
      }
      if (summary.length > 1) {
        console.log("built:");
        for (const r of summary) console.log(`  ${r.lang}${r.style ? " " + r.style : ""}${r.length ? ` ${r.length.target}s→${r.total.toFixed(1)}s ${r.length.within ? "✓" : "✗"}` : ` ${r.total.toFixed(1)}s`}  ${Object.values(r.files).find((f) => f.endsWith(".mp4"))}`);
      }
      if (summary.some((r) => r.length && !r.length.within)) failed = true;
      if (failed) process.exit(1);
      return;
    }
    case "plan": {
      const sb = load(pos[0], flags.lang);
      const target = sb.length;
      if (!target) throw new Error("usage: dvk plan [storyboard] --duration 30   (or set length: in the storyboard)");
      let scenes = sb.scenes;
      const mode = flags["auto-variants"] ?? sb.lengthOpts.autoVariants;
      if (mode && mode !== "off") {
        scenes = scenes.map((s) => ({ ...s }));
        await addShortVariants(scenes, { mode, lang: sb.lang, cacheDir: path.join(sb.baseDir, ".dvk-cache", "llm"), log: console.log,
          authFile: sb.lengthOpts.authFile, pronounce: (t, s) => pronounce(t, s.dict) });
      }
      // terminal output size matters for the estimate; use declared output only (no command runs here)
      const p = await planFit(sb, scenes, target, {});
      console.log(`${sb.title} [${sb.lang}${sb.style ? `, style ${sb.style}` : ""}] voice ${sb.voice.voice}`);
      printPlan(p);
      if (!p.within) process.exit(1);
      return;
    }
    case "review": {
      let sb = load(pos[0], flags.lang);
      let scenes = sb.scenes;
      if (flags.only) scenes = scenes.filter((s) => flags.only.split(",").includes(s.id));
      if (sb.length) { const p = await planFit(sb, scenes, sb.length); ({ scenes, sb } = applyPlan(sb, scenes, p)); }
      const dir = path.join(outDir(sb, { target: sb.length }), "review");
      const r = await review(sb, { scenes, dir, startServers, captureTerminal });
      if (r.problems.length) process.exit(1);
      return;
    }
    case "styles": {
      for (const [k, v] of Object.entries(PRESETS)) console.log(`${k.padEnd(17)} ${v.description}`);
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
      if (flags["dry-run"]) {
        const r = await preflight(sb);
        if (!r.ok) process.exit(1);
        return;
      }
      const dir = outDir(sb, { target: sb.length });
      if (!fs.existsSync(path.join(dir, "report.json"))) throw new Error(`no build found in ${dir}; run dvk build first`);
      const r = await runCheck(sb, { dir, ocr: flags["no-ocr"] ? false : undefined });
      if (!r.ok) process.exit(1);
      return;
    }
    case "qa": {
      if (pos[0] && /\.(mp4|mov|mkv|webm)$/i.test(pos[0])) {
        const r = await runQa({ video: path.resolve(pos[0]), lang: flags.lang || "en", strict: !!flags.strict });
        console.log(JSON.stringify({ score: r.score, counts: r.counts, metrics: r.metrics }, null, 2));
        if (!r.ok) process.exit(1);
        return;
      }
      const sb = load(pos[0], flags.lang);
      const r = await runQa({ dir: outDir(sb, { target: sb.length }), config: sb.qa || {}, strict: !!flags.strict || sb.qa?.strict });
      if (!r.ok) process.exit(1);
      return;
    }
    case "cache": {
      const clean = pos[0] === "clean";
      if (clean) pos.shift();
      const sb = load(pos[0], flags.lang);
      if (clean) {
        const removed = cleanCache(sb.baseDir, { all: !!flags.all });
        if (!removed.length) console.log("cache is already empty");
        for (const r of removed) console.log(`removed ${r.name.padEnd(10)} ${String(r.files).padStart(5)} files  ${fmtBytes(r.bytes)}`);
        return;
      }
      const info = cacheInfo(sb.baseDir);
      console.log(info.root);
      for (const k of info.kinds) console.log(`  ${k.name.padEnd(10)} ${String(k.files).padStart(5)} files  ${fmtBytes(k.bytes).padStart(9)}  ${k.what}`);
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
      const ds = desktopSupport();
      console.log(`${ds.ok ? "✓" : "-"} desktop    ${ds.ok ? `macOS window recording (${captureHelper() ? "ScreenCaptureKit helper" : "screencapture; swiftc would enable the ScreenCaptureKit helper"}); needs Screen Recording + Accessibility for this terminal` : ds.why}`);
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
