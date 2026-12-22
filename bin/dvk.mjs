#!/usr/bin/env node
// dvk: demo-video-kit CLI
import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import YAML from "yaml";
import { findAsr } from "../src/asr.mjs";
import { analyzeBeats, clickTrack } from "../src/beats.mjs";
import { build, captureTerminal, outDir, planFit, preflight, printPlan, runCheck, serveStatic, startServers } from "../src/build.mjs";
import { cacheInfo, cleanCache, fmtBytes } from "../src/cache.mjs";
import { clean } from "../src/clean.mjs";
import { captureHelper, desktopSupport } from "../src/desktop.mjs";
import { initFrom } from "../src/draft.mjs";
import { fitForReview, withShortVariants } from "../src/fit.mjs";
import { interrupted } from "../src/lifecycle.mjs";
import { authFilePath, readGeminiKey } from "../src/gemini.mjs";
import { serve as serveMcp } from "../src/mcp.mjs";
import { parseLength } from "../src/planner.mjs";
import { prDemo } from "../src/pr.mjs";
import { publish } from "../src/publish.mjs";
import { runQa } from "../src/qa.mjs";
import { launchBrowser } from "../src/record.mjs";
import { estimateTimeline, review } from "../src/review.mjs";
import { loadStoryboard, StoryboardError } from "../src/storyboard.mjs";
import { studio } from "../src/studio.mjs";
import { learnStyle } from "../src/stylelearn.mjs";
import { PRESETS } from "../src/styles.mjs";
import { autoTranslate, translateFile } from "../src/translate.mjs";
import { listVoices } from "../src/tts/index.mjs";
import { has, readJson } from "../src/util.mjs";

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
            [--web-safe]                          mp4s for a web page: video and audio streams only (no embedded chapter track)
  dvk translate [storyboard] --to en,ja [--glossary terms.yaml] [--dry-run] [--build]
                                      translate narration, captions and card text with Gemini (cached; {placeholders},
                                      code and glossary terms are kept) and write the language maps into the YAML.
                                      Each language gets a matching edge-tts voice and is re-fitted to the original length.
                                      Or set  translate: {auto: true}  and list  languages: [ko, en, ja]
  dvk clean <recording.mp4> [--dry-run] [--transcript [words.json]] [--lang en] [--zoom [1.6]] [--no-captions]
            [--cuts edited.cuts.json] [--out dir]
                                      clean up a screen recording you narrated: whisper transcript, then cuts for filler
                                      words, retakes, long pauses and idle stretches → an editable cut list (JSON + OTIO)
                                      and a cleaned mp4 with captions. --dry-run only shows the proposed cuts
  dvk qa [storyboard | video.mp4] [--lang ko] [--strict]   quality report for the last build: loudness (-14 LUFS /
                                      -1 dBTP), caption reading speed, contrast, black and frozen frames, silence
                                      gaps, A/V mismatch → score + issues with timestamps (qa.json, qa.md)
  dvk cache [storyboard]              what the render cache holds
  dvk cache clean [storyboard] [--all]   drop cached scene recordings and dry runs (--all: narration, LLM, SFX too)
  dvk review [storyboard] [--style ..] [--duration ..] [--only a,b]   contact sheet of key frames + cuts
                                      with safe zones, in seconds, before the full render
  dvk plan [storyboard] --duration 30 [--style ..] [--auto-variants ..]   fitted timeline, no rendering
  dvk styles                          list style presets
  dvk style learn <video file | URL> --name my-style [--out styles] [--no-asr]
                                      measure a reference video (cut rate, palette, background, caption position/size/
                                      treatment, speech rate, music) and write a custom preset YAML + notes. Analysis only:
                                      URLs are fetched with yt-dlp into a temp folder that is deleted; nothing is copied
  dvk preview <scene>[,scene] [storyboard] [--lang ko]   fast half-res render of some scenes
  dvk check [storyboard] [--lang ko] [--no-ocr]          re-run verification on the last build
  dvk check --dry-run [storyboard]    pre-flight: run browser actions fast, report missing selectors,
                                      failed navigations and console errors (build runs this first)
  dvk validate [storyboard]           parse + print scene summary, no rendering
  dvk publish [storyboard] --youtube | --x [--privacy private|unlisted|public] [--dry-run] [--yes] [--lang ko]
                                      title, description, tags and chapters from the storyboard and the last build, then
                                      upload: YouTube Data API (OAuth device flow, token in ~/.config/dvk, privacy defaults
                                      to private), X only when its API credentials are configured. Always shows a summary
                                      and asks before uploading (--yes to confirm up front); --dry-run uploads nothing
  dvk studio [storyboard] [--port 4173] [--lang ko] [--open]
                                      local web app: scene timeline with thumbnails, player for the last build and per-scene
                                      clips, inline editing of narration/style/duration with a live plan preview, re-render
                                      (scene cache), QA issues that jump to their timestamp. Edits the YAML in place and
                                      keeps comments. Listens on 127.0.0.1 only
  dvk mcp                             MCP server on stdio (tools: init_from, plan, review, check, build, qa, list_styles,
                                      translate).  claude mcp add dvk -- npx -y github:sysilion/demo-video-kit mcp
  dvk beats <music file>              tempo and beat times of a music file (what music.beatSync aligns cuts to)
  dvk clicktrack <out.wav> [--bpm 120] [--seconds 16]   write a synthetic click track (for trying beat sync; no music is bundled)
  dvk voices [edge|say] [--lang ko]   list TTS voices
  dvk doctor [--fix]                  check external tools (--fix downloads the Chromium build Playwright needs)
  dvk --version                       print the version

storyboard defaults to ./storyboard.yaml`;

// flags that take a value (--flag value or --flag=value); every other flag is a boolean
const VALUE_FLAGS = new Set(["lang", "only", "out", "style", "styles", "duration", "variants", "auto-variants", "length", "word-captions", "from", "llm", "url", "pages",
  "base", "head", "repo", "comment", "assets-url", "to", "glossary", "name", "privacy", "cuts", "port", "music", "bpm", "seconds"]);
// … and the ones among them that also work without: --llm (gemini), --word-captions (highlight)
const BARE_VALUE_FLAGS = new Set(["llm", "word-captions"]);
const argv = process.argv.slice(2);
const flags = {}, pos = [];
for (let i = 0; i < argv.length; i++) {
  const a = argv[i];
  if (a.startsWith("--")) {
    const eq = a.indexOf("="), k = a.slice(2, eq < 0 ? undefined : eq);   // the value may contain "=" itself
    if (eq >= 0) flags[k] = a.slice(eq + 1);
    else if (VALUE_FLAGS.has(k)) {
      const next = argv[i + 1];
      if (next !== undefined && !next.startsWith("--")) flags[k] = argv[++i];
      else if (BARE_VALUE_FLAGS.has(k)) flags[k] = true;
      else { console.error(`usage: --${k} needs a value (--${k} <value> or --${k}=<value>)`); process.exit(2); }
    }
    // flags that may or may not take a value: --transcript [words.json], --zoom [1.8]
    else if (k === "transcript" && /\.(json)$/i.test(argv[i + 1] || "")) flags[k] = argv[++i];
    else if (k === "zoom" && /^\d+(\.\d+)?$/.test(argv[i + 1] || "")) flags[k] = parseFloat(argv[++i]);
    else flags[k] = true;
  } else pos.push(a);
}
const cmd = pos.shift();
if (flags.version || cmd === "version" || cmd === "-v" || cmd === "-V") {
  console.log(JSON.parse(fs.readFileSync(path.join(HERE, "..", "package.json"), "utf8")).version);
  process.exit(0);
}
// --llm gemini | --llm (gemini) | DVK_LLM
const llmFlag = () => (flags.llm === true ? "gemini" : flags.llm ?? process.env.DVK_LLM);

const sbFile = (file) => {
  const f = file || (fs.existsSync("storyboard.yaml") ? "storyboard.yaml" : fs.existsSync("storyboard.yml") ? "storyboard.yml" : "storyboard.json");
  if (!fs.existsSync(f)) throw new StoryboardError(`storyboard not found: ${f}`);
  return f;
};
// `translate: {auto: true}`: languages without text are translated in memory (cached), nothing is written
const autoRaw = new Map();
async function load(file, lang) {
  const f = sbFile(file);
  let raw;
  if (lang && lang !== "all") {
    const k = `${path.resolve(f)}|${lang}`;
    if (!autoRaw.has(k)) {
      const r = await autoTranslate(f, { to: [lang], log: console.log });
      if (r?.edits) console.log(`translate: ${lang} filled in automatically (${r.stats[lang].strings} strings, ${r.stats[lang].cached} cached)`);
      autoRaw.set(k, r?.raw);
    }
    raw = autoRaw.get(k);
  }
  return loadStoryboard(f, { lang, raw, style: flags.style, styles: flags.styles, length: flags.duration ?? flags.length,
    words: flags["word-captions"] === undefined ? undefined : flags["word-captions"] === true ? "highlight" : flags["word-captions"] });
}
async function langsOf(file) {
  const sb = await load(file);
  if (flags.lang === "all") return sb.languages;
  return [flags.lang || sb.lang];
}
// A dubbed language is re-fitted to the length of the original (shorter variants, a slightly faster read)
const fitCache = new Map();
async function fitTarget(file, sb) {
  if (!sb.translate.fit || sb.lang === sb.defaultLang || sb.length) return undefined;
  const k = path.resolve(sbFile(file));
  if (!fitCache.has(k)) {
    const base = await load(file, sb.defaultLang);
    // the original's real length when it has been built, its estimate otherwise
    const total = readJson(path.join(outDir(base), "report.json"))?.total;
    fitCache.set(k, Math.round((total ?? (await estimateTimeline(base, base.scenes)).total) * 10) / 10);
  }
  return fitCache.get(k);
}

async function main() {
  switch (cmd) {
    case "init": {
      if (flags.from) {
        const r = await initFrom(flags.from, { dir: pos[0], lang: flags.lang || "en", style: flags.style, duration: flags.duration ? parseLength(flags.duration) : undefined,
          llm: llmFlag(), url: flags.url, pages: flags.pages ? Number(flags.pages) : 4, force: !!flags.force,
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
      const r = await prDemo({ repo: flags.repo || ".", base: flags.base || "main", head: flags.head || "HEAD", lang: flags.lang || "en", style: flags.style,
        duration: flags.duration ? parseLength(flags.duration) : undefined, llm: llmFlag(), url: flags.url, out: flags.out, comment: flags.comment,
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
      const sb = await load(pos[0], flags.lang);
      console.log(`${sb.title} [${sb.lang}] voice=${sb.voice.backend}:${sb.voice.voice} formats=${sb.outputs.formats.map((f) => f.aspect || f).join(",")}`);
      for (const s of sb.scenes) console.log(`  ${s.id.padEnd(14)} ${s.type.padEnd(8)} ${s.lines.length} line(s)${s.actions ? `, ${s.actions.length} action(s)` : ""}  ${s.lines[0]?.text?.slice(0, 60) || ""}`);
      return;
    }
    case "build": {
      let failed = false;
      const targets = flags.variants ? String(flags.variants).split(",").map((v) => parseLength(v)) : [undefined];
      const summary = [];
      if (!flags["no-preflight"]) {
        const pf = await preflight(await load(pos[0], (await langsOf(pos[0]))[0]), { cache: !flags["no-cache"] });
        if (!pf.ok) { console.error("✗ preflight failed; fix the storyboard (or pass --no-preflight)"); process.exit(1); }
      }
      for (const lang of await langsOf(pos[0])) {
        for (const target of targets) {
          const sb = await load(pos[0], lang);
          if (flags["web-safe"]) sb.outputs.webSafe = true;
          try {
            const fit = target === undefined ? await fitTarget(pos[0], sb) : undefined;
            if (fit) console.log(`translate: fitting ${lang} to the ${sb.defaultLang} length (${fit}s)`);
            const r = await build(sb, { fast: !!flags.fast, check: !flags["no-check"], only: flags.only?.split(","), target: target ?? fit, fitted: target === undefined && !!fit, autoVariants: flags["auto-variants"], cache: !flags["no-cache"],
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
      const sb = await load(pos[0], flags.lang);
      const target = sb.length;
      if (!target) throw new Error("usage: dvk plan [storyboard] --duration 30   (or set length: in the storyboard)");
      let scenes = sb.scenes;
      const mode = flags["auto-variants"] ?? sb.lengthOpts.autoVariants;
      if (mode && mode !== "off") scenes = await withShortVariants(sb, scenes, mode, console.log);
      // terminal output size matters for the estimate; use declared output only (no command runs here)
      const p = await planFit(sb, scenes, target, {});
      console.log(`${sb.title} [${sb.lang}${sb.style ? `, style ${sb.style}` : ""}] voice ${sb.voice.voice}`);
      printPlan(p);
      if (!p.within) process.exit(1);
      return;
    }
    case "review": {
      const { sb, scenes, dir } = await fitForReview(await load(pos[0], flags.lang), flags.only?.split(","));
      const r = await review(sb, { scenes, dir, startServers, captureTerminal });
      if (r.problems.length) process.exit(1);
      return;
    }
    case "publish": {
      const sb = await load(pos[0], flags.lang);
      const r = await publish(sb, { dir: outDir(sb, { target: sb.length }), youtube: !!flags.youtube, x: !!flags.x, yes: !!flags.yes, dryRun: !!flags["dry-run"],
        privacy: flags.privacy === true ? undefined : flags.privacy });
      if (r.cancelled) process.exit(1);
      return;
    }
    case "beats": {
      if (!pos[0]) throw new Error("usage: dvk beats <music file>");
      const a = analyzeBeats(path.resolve(pos[0]));
      console.log(`${a.bpm ?? "?"} BPM, ${a.beats.length} beats, ${a.downbeats.length} downbeats in ${a.duration.toFixed(1)}s (${a.engine})`);
      console.log(a.beats.slice(0, 16).map((b) => b.toFixed(2)).join(" ") + (a.beats.length > 16 ? " …" : ""));
      return;
    }
    case "clicktrack": {
      if (!pos[0]) throw new Error("usage: dvk clicktrack <out.wav> [--bpm 120] [--seconds 16]");
      const f = clickTrack(path.resolve(pos[0]), { bpm: Number(flags.bpm) || 120, seconds: Number(flags.seconds) || 16 });
      console.log(f);
      return;
    }
    case "studio": {
      const st = await studio(sbFile(pos[0]), { port: flags.port ? Number(flags.port) : 4173, lang: flags.lang });
      if (flags.open && has("open")) spawn("open", [st.url], { stdio: "ignore", detached: true }).unref();
      await new Promise(() => {});   // until Ctrl+C
      return;
    }
    case "mcp": {
      await serveMcp();
      return;
    }
    case "style": {
      if (pos[0] !== "learn" || !pos[1]) throw new Error("usage: dvk style learn <video file or URL> --name my-style [--out styles]");
      await learnStyle(pos[1], { name: flags.name === true ? undefined : flags.name, out: flags.out || "styles", asr: !flags["no-asr"] });
      return;
    }
    case "styles": {
      for (const [k, v] of Object.entries(PRESETS)) console.log(`${k.padEnd(17)} ${v.description}`);
      return;
    }
    case "preview": {
      const ids = (pos.shift() || "").split(",").filter(Boolean);
      if (!ids.length) throw new Error("usage: dvk preview <scene>[,scene] [storyboard]");
      const sb = await load(pos[0], flags.lang);
      const r = await build(sb, { preview: ids, check: false });
      console.log(r.files["16x9"]);
      return;
    }
    case "check": {
      const sb = await load(pos[0], flags.lang);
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
    case "translate": {
      const f = sbFile(pos[0]);
      const to = flags.to && flags.to !== true ? String(flags.to).split(",").map((x) => x.trim()).filter(Boolean) : undefined;
      const glossary = flags.glossary ? YAML.parse(fs.readFileSync(flags.glossary, "utf8")) : undefined;
      const r = await translateFile(f, { to, glossary, write: !flags["dry-run"] });
      console.log(`${flags["dry-run"] ? "would write" : r.edits ? "wrote" : "nothing to add to"} ${f}: ${r.edits} field(s), languages: [${r.languages.join(", ")}]`);
      if (flags["dry-run"]) { console.log(r.text); return; }
      const base = await load(f, r.from);
      const ref = await estimateTimeline(base, base.scenes);
      console.log(`  ${r.from.padEnd(3)} ${ref.total.toFixed(1)}s  voice ${base.voice.voice}`);
      for (const lang of r.to) {
        const sb = await load(f, lang);
        const est = await estimateTimeline(sb, sb.scenes);
        console.log(`  ${lang.padEnd(3)} ${est.total.toFixed(1)}s  voice ${sb.voice.voice}  (${est.total > ref.total ? "+" : ""}${(est.total - ref.total).toFixed(1)}s before fitting)`);
      }
      if (flags.build) for (const lang of r.to) {
        const sb = await load(f, lang);
        const target = sb.length ?? Math.round(ref.total * 10) / 10;
        await build(sb, { target, fitted: !sb.length, check: !flags["no-check"], cache: !flags["no-cache"], qa: !flags["no-qa"] });
      } else console.log(`next: dvk build ${f} --lang ${r.to.join(" | ")}   (add --duration ${Math.round(ref.total)} to fit the ${r.from} length, or run dvk translate --build)`);
      return;
    }
    case "clean": {
      if (!pos[0]) throw new Error("usage: dvk clean <recording.mp4> [--dry-run] [--transcript [words.json]] [--zoom] [--cuts file.json]");
      await clean(pos[0], { out: flags.out, lang: flags.lang, dryRun: !!flags["dry-run"], zoom: flags.zoom, captions: flags["no-captions"] ? false : undefined,
        transcript: typeof flags.transcript === "string" ? flags.transcript : undefined, writeTranscript: flags.transcript === true, cuts: flags.cuts });
      return;
    }
    case "qa": {
      if (pos[0] && /\.(mp4|mov|mkv|webm)$/i.test(pos[0])) {
        const r = await runQa({ video: path.resolve(pos[0]), lang: flags.lang || "en", strict: !!flags.strict });
        console.log(JSON.stringify({ score: r.score, counts: r.counts, metrics: r.metrics }, null, 2));
        if (!r.ok) process.exit(1);
        return;
      }
      const sb = await load(pos[0], flags.lang);
      const r = await runQa({ dir: outDir(sb, { target: sb.length }), config: sb.qa || {}, strict: !!flags.strict || sb.qa?.strict });
      if (!r.ok) process.exit(1);
      return;
    }
    case "cache": {
      const clean = pos[0] === "clean";
      if (clean) pos.shift();
      const sb = await load(pos[0], flags.lang);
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
        ["uvx", "brew install uv  (runs edge-tts without installing)"], ["say", "macOS only (offline fallback voice)"], ["piper", "pipx install piper-tts  (optional)"],
        ["yt-dlp", "brew install yt-dlp  (optional: dvk style learn <URL>)"], ["aubio", "brew install aubio  (optional: beat detection; a built-in detector is used without it)"]];
      for (const [t, hint, req] of tools) console.log(`${has(t) ? "✓" : req ? "✗" : "-"} ${t.padEnd(10)} ${has(t) || hint}`);
      const asr = findAsr();
      console.log(`${asr ? "✓" : "-"} whisper    ${asr ? (asr.kind === "whisper.cpp" ? `${asr.cmd} (${asr.model})` : `faster-whisper via ${asr.py.join(" ")}`) : "optional (voice: recorded, dvk clean): brew install whisper-cpp + a ggml model, or pip install faster-whisper"}`);
      console.log(`${readGeminiKey() ? "✓" : "-"} gemini     ${readGeminiKey() ? "key found (translate, --llm, --auto-variants llm)" : `optional: GEMINI_API_KEY or google.key in ${authFilePath()} (dvk translate, --llm gemini)`}`);
      const ds = desktopSupport();
      console.log(`${ds.ok ? "✓" : "-"} desktop    ${ds.ok ? `macOS window recording (${captureHelper() ? "ScreenCaptureKit helper" : "screencapture; swiftc would enable the ScreenCaptureKit helper"}); needs Screen Recording + Accessibility for this terminal` : ds.why}`);
      // No postinstall downloads the browser: `dvk doctor --fix` (or `npx playwright install chromium`) does.
      try {
        const { chromium } = await import("playwright");
        let exe = chromium.executablePath();
        if (!fs.existsSync(exe) && flags.fix) {
          const { createRequire } = await import("node:module");
          const { spawnSync } = await import("node:child_process");
          const cli = path.join(path.dirname(createRequire(import.meta.url).resolve("playwright/package.json")), "cli.js");
          console.log("  chromium   not downloaded yet: running playwright install chromium");
          spawnSync(process.execPath, [cli, "install", "chromium"], { stdio: "inherit" });
          exe = chromium.executablePath();
        }
        if (fs.existsSync(exe)) console.log(`✓ chromium   ${exe}`);
        else { console.log("✗ chromium   not downloaded: dvk doctor --fix  (or npx playwright install chromium)"); process.exitCode = 1; }
      } catch { console.log("✗ playwright  not installed: npm install  (then dvk doctor --fix)"); process.exitCode = 1; }
      return;
    }
    default:
      console.log(USAGE);
      if (cmd && cmd !== "help" && cmd !== "--help") process.exit(2);
  }
}

main().catch((e) => {
  if (interrupted()) return;   // stopped by a signal: its handler finishes the teardown and exits
  // errors the user can act on carry a label and print as one line; anything else is a bug and prints its stack
  console.error(e.label ? `${e.label}: ${e.message}` : e.stack || e.message);
  process.exit(1);
});
