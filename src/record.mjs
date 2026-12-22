// Records one scene as a timestamped frame sequence using the CDP screencast,
// driving browser actions (or the built-in stage) in sync with narration cues.
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";
import { closeOnExit } from "./lifecycle.mjs";
import { concatFile, firstLine, mkdirp, round3, sleep } from "./util.mjs";
import { motionVars } from "./motion.mjs";
const realSleep = sleep;

const HERE = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);
export async function launchBrowser() {
  const { chromium } = await import("playwright");
  // Playwright's own signal handlers exit the process at once, which would cut a running teardown short
  const browser = await chromium.launch({ args: ["--font-render-hinting=none", "--disable-lcd-text", "--hide-scrollbars"],
    handleSIGINT: false, handleSIGTERM: false, handleSIGHUP: false });
  const close = closeOnExit(() => (browser.isConnected() ? browser.close() : undefined));
  browser.once("disconnected", () => { close().catch(() => {}); });
  return browser;
}

const THEMES = ["dark", "light", "midnight", "sunset"];
function themeVars(theme) {
  const v = {};
  if (theme.accent) v["--accent"] = theme.accent, v["--dvk-accent"] = theme.accent;
  if (theme.accent2) v["--accent2"] = theme.accent2;
  if (theme.background) v["--bg"] = theme.background;
  if (theme.foreground) v["--ink"] = theme.foreground;
  if (theme.font) v["--font"] = theme.font, v["--dvk-font"] = theme.font;
  if (theme.mono) v["--mono"] = theme.mono;
  if (theme.mark) v["--mark"] = theme.mark;
  return v;
}
const DEFAULT_ACCENT = { dark: "#a78bfa", light: "#6d28d9", midnight: "#60a5fa", sunset: "#fb923c" };

// Screencast frames -> files + timestamps. Frames only arrive when pixels change.
async function startCapture(page, dir, { width, height, quality = 92 }) {
  const cdp = await page.context().newCDPSession(page);
  const frames = [];
  let n = 0, writes = [];
  cdp.on("Page.screencastFrame", ({ data, metadata, sessionId }) => {
    cdp.send("Page.screencastFrameAck", { sessionId }).catch(() => {});
    const f = path.join(dir, `f${String(n++).padStart(6, "0")}.jpg`);
    frames.push({ t: metadata.timestamp, f });
    writes.push(fs.promises.writeFile(f, Buffer.from(data, "base64")));
  });
  await cdp.send("Page.startScreencast", { format: "jpeg", quality, maxWidth: width, maxHeight: height, everyNthFrame: 1 });
  return {
    frames,
    async stop() {
      await cdp.send("Page.stopScreencast").catch(() => {});
      await Promise.all(writes);
      await cdp.detach().catch(() => {});
    },
  };
}

// Build an ffconcat list covering [t0, t1] (epoch seconds) from change-only frames.
export function framesToConcat(frames, t0, t1) {
  const sorted = [...frames].sort((a, b) => a.t - b.t);
  let startIdx = 0;
  for (let i = 0; i < sorted.length; i++) if (sorted[i].t <= t0) startIdx = i;
  const used = sorted.slice(startIdx).filter((f) => f.t < t1);
  if (!used.length) throw new Error("no frames captured");
  const lines = ["ffconcat version 1.0"];
  used.forEach((fr, i) => {
    const start = Math.max(fr.t, t0);
    const end = i < used.length - 1 ? Math.max(used[i + 1].t, t0) : t1;
    const d = Math.max(0, end - start);
    if (d <= 0 && i < used.length - 1) return;
    lines.push(concatFile(fr.f), `duration ${d.toFixed(4)}`);
  });
  lines.push(concatFile(used[used.length - 1].f)); // concat demuxer quirk: repeat last frame
  return lines.join("\n") + "\n";
}

// Human-ish mouse path: eased movement with a slight arc, ~60 fps.
async function glide(page, from, to, ms) {
  const steps = Math.max(8, Math.round(ms / 16));
  const dx = to.x - from.x, dy = to.y - from.y;
  const bend = Math.min(80, Math.hypot(dx, dy) * 0.12) * (Math.random() < 0.5 ? -1 : 1);
  for (let i = 1; i <= steps; i++) {
    const t = i / steps, e = t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
    const arc = Math.sin(Math.PI * t) * bend;
    const nx = -dy / (Math.hypot(dx, dy) || 1), ny = dx / (Math.hypot(dx, dy) || 1);
    await page.mouse.move(from.x + dx * e + nx * arc, from.y + dy * e + ny * arc);
    await sleep(ms / steps);
  }
}

function target(page, a, key) {
  const sel = a[key] ?? a.selector;
  if (sel && typeof sel === "object" && sel.role) {
    const name = typeof sel.name === "string" && /^\/.+\/[a-z]*$/.test(sel.name) ? new RegExp(sel.name.slice(1, sel.name.lastIndexOf("/")), sel.name.slice(sel.name.lastIndexOf("/") + 1)) : sel.name;
    return page.getByRole(sel.role, { name, exact: !!sel.exact }).first();
  }
  if (typeof sel === "object" && sel.text) return page.getByText(sel.text, { exact: !!sel.exact }).first();
  if (typeof sel === "string" && sel.startsWith("text=")) return page.getByText(sel.slice(5)).first();
  return page.locator(sel).first();
}

// loc: a Playwright locator, or a point {x, y}
async function moveTo(page, loc, state) {
  let to;
  if (loc && typeof loc.x === "number") to = loc;
  else {
    await loc.waitFor({ state: "visible", timeout: state.dry ? state.timeout ?? 5000 : 15000 });
    await loc.scrollIntoViewIfNeeded().catch(() => {});
    if (!state.dry) await sleep(120);
    const b = await loc.boundingBox();
    if (!b) throw new Error("element has no box");
    to = { x: b.x + b.width / 2 + (Math.random() - 0.5) * Math.min(10, b.width / 4), y: b.y + b.height / 2 };
  }
  const from = state.mouse;
  const dist = Math.hypot(to.x - from.x, to.y - from.y);
  if (state.dry) await page.mouse.move(to.x, to.y);
  else await glide(page, from, to, Math.min(1100, 350 + dist * 0.45) / (state.cursorSpeed || 1));
  state.mouse = to;
  return to;
}

// Runs storyboard actions. `clock()` = seconds since scene start, `cues` = narration windows.
export async function runActions(page, scene, ctx) {
  const { cues, clock, state } = ctx;
  const dry = !!state.dry;             // preflight: no waiting, no easing, just "does it work?"
  const sleep = (ms) => (dry ? Promise.resolve() : realSleep(ms));
  const ps = scene.pauseScale ?? 1;   // the length planner may shorten waits
  const zs = scene.zoomStyle || {};
  const waitUntil = async (sec) => { const d = sec - clock(); if (d > 0) await sleep(d * 1000); };
  const tmo = (v) => (dry ? Math.min(v, state.timeout ?? 8000) : v);
  for (const [k, a] of scene.actions.entries()) {
    ctx.step = { index: k, verb: a.verb, action: a };
    if (a.optional) {
      const sel = a[a.verb];
      if ((typeof sel === "string" || (sel && (sel.role || sel.text))) && !(await target(page, a, a.verb).count().catch(() => 0))) continue;
    }
    if (a.cue != null && a.verb !== "cue") await waitUntil(cues[a.cue]?.start ?? 0);
    if (a.at != null) await waitUntil(a.at);
    const ms = (v, d) => (v == null ? d : v >= 100 ? v : v * 1000); // seconds (< 100) or ms
    // the recorder log: spans spent waiting (loads, selectors) and deliberate pauses, for idle compression
    const tA = clock();
    const kind = a.verb === "goto" || a.verb === "waitFor" || ((a.verb === "wait" || a.verb === "pause") && typeof a[a.verb] !== "number") ? "wait"
      : a.verb === "wait" || a.verb === "pause" || ((a.verb === "highlight" || a.verb === "spotlight") && a.hold) ? "pause" : null;
    try {
    switch (a.verb) {
      case "goto": {
        const r = await page.goto(ctx.url(a.goto), { waitUntil: a.waitUntil || "load" });
        if (r && r.status() >= 400) throw new Error(`navigation to ${a.goto} returned HTTP ${r.status()}`);
        break;
      }
      case "click": {
        const c = a.click;
        const loc = c && typeof c === "object" && (typeof c.x === "number" || c.js) ?
          (c.js ? await page.evaluate(c.js) : c) : target(page, a, "click");
        if (loc && loc.x == null && typeof loc.waitFor !== "function") throw new Error("click js must return {x, y}");
        const p = await moveTo(page, loc, state);
        await sleep(140);
        await page.mouse.down(); await sleep(90); await page.mouse.up();
        await sleep(a.after ?? 350);
        void p;
        break;
      }
      case "hover": await moveTo(page, target(page, a, "hover"), state); await sleep(a.after ?? 300); break;
      case "type": {
        const sel = a.into || a.selector;
        if (sel) {
          const loc = target(page, { s: sel }, "s");
          await moveTo(page, loc, state);
          await page.mouse.down(); await page.mouse.up();
          if (a.clear) await loc.fill("");
        }
        const base = a.delay ?? 55;
        if (dry) { await page.keyboard.type(String(a.type)); if (a.enter || a.submit) await page.keyboard.press("Enter"); break; }
        for (const ch of String(a.type)) {
          await page.keyboard.type(ch);
          // human rhythm: jitter, slower after spaces/punctuation, occasional micro-pause
          let d = base * (0.5 + Math.random());
          if (/[\s.,!?]/.test(ch)) d += base * 0.8;
          if (Math.random() < 0.04) d += 160;
          await sleep(d);
        }
        if (a.enter || a.submit) { await sleep(250); await page.keyboard.press("Enter"); }
        await sleep(a.after ?? 250);
        break;
      }
      case "press": await page.keyboard.press(a.press); await sleep(a.after ?? 250); break;
      case "select": await target(page, { s: a.select }, "s").selectOption(a.value); break;
      case "wait":
      case "pause": {
        const v = a[a.verb];
        if (typeof v === "number") await sleep(ms(v, 0) * ps);
        else if (v && typeof v === "object" && v.text) await page.getByText(v.text).first().waitFor({ timeout: tmo(ms(v.timeout, 60000)) });
        else if (v && typeof v === "object" && v.selector) await page.locator(v.selector).first().waitFor({ timeout: tmo(ms(v.timeout, 60000)) });
        else if (typeof v === "string") await page.locator(v).first().waitFor({ timeout: tmo(60000) });
        break;
      }
      case "waitFor": {
        const v = a.waitFor;
        if (typeof v === "string") await page.locator(v).first().waitFor({ timeout: tmo(ms(a.timeout, 60000)) });
        else if (v.text) await page.getByText(v.text).first().waitFor({ timeout: tmo(ms(a.timeout ?? v.timeout, 60000)) });
        else if (v.function) await page.waitForFunction(v.function, null, { timeout: tmo(ms(a.timeout ?? v.timeout, 60000)) });
        else if (v.selector) await page.locator(v.selector).first().waitFor({ timeout: tmo(ms(a.timeout ?? v.timeout, 60000)) });
        break;
      }
      case "cue": await waitUntil(cues[a.cue]?.start ?? 0); break;
      case "scroll": {
        const v = a.scroll;
        await page.evaluate((v) => {
          const behavior = "smooth";
          if (typeof v === "number") return scrollTo({ top: v, behavior });
          if (v === "bottom") return scrollTo({ top: document.body.scrollHeight, behavior });
          if (v === "top") return scrollTo({ top: 0, behavior });
          if (v.by != null) return scrollBy({ top: v.by, behavior });
          const sel = typeof v === "string" ? v : v.to;
          let el = null;
          if (sel.startsWith("text=")) {
            const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
            for (let n; (n = w.nextNode());) if (n.textContent.includes(sel.slice(5))) { el = n.parentElement; break; }
          } else el = document.querySelector(sel);
          if (!el) throw new Error(`scroll: no element for ${sel}`);
          if (el) scrollTo({ top: el.getBoundingClientRect().top + scrollY - (v.offset ?? 120), behavior });
        }, v);
        await sleep(a.after ?? 900);
        break;
      }
      case "highlight": {
        const ok = await page.evaluate(([s, o]) => window.__dvk.highlight(s, o), [selOf(a.highlight), { label: a.label, pad: a.pad }]);
        if (!ok) ctx.miss(`highlight: no element for ${JSON.stringify(a.highlight)}`);
        await sleep(ms(a.hold, 0) * ps);
        if (a.hold) await page.evaluate(() => window.__dvk.clearMarks());
        break;
      }
      case "spotlight": {
        if (a.spotlight === false || a.spotlight === "off") { await page.evaluate(() => window.__dvk.clearMarks()); break; }
        const ok = await page.evaluate(([s, o]) => window.__dvk.spotlight(s, o), [selOf(a.spotlight), { pad: a.pad }]);
        if (!ok) ctx.miss(`spotlight: no element for ${JSON.stringify(a.spotlight)}`);
        await sleep(ms(a.hold, 0) * ps);
        if (a.hold) await page.evaluate(() => window.__dvk.clearMarks());
        break;
      }
      case "zoom": {
        const z = a.zoom;
        const zms = a.ms ?? zs.ms ?? 900;
        if (z === false || z === "out" || z === 1) { await page.evaluate((o) => window.__dvk.unzoom(o), { ms: zms }); await sleep(zms); break; }
        const tgt = Array.isArray(z) ? z : selOf(typeof z === "object" && !Array.isArray(z) ? z.target ?? z : z);
        const ok = await page.evaluate(([t, o]) => window.__dvk.zoomTo(t, o), [tgt, { scale: a.scale ?? z.scale ?? zs.scale ?? 1.8, ms: zms }]);
        if (!ok) ctx.miss(`zoom: no element for ${JSON.stringify(z)}`);
        await sleep(zms + 100);
        break;
      }
      case "unzoom": { const zms = a.ms ?? zs.ms ?? 800; await page.evaluate((o) => window.__dvk.unzoom(o), { ms: zms }); await sleep(zms); break; }
      case "lowerThird": {
        const l = a.lowerThird;
        if (!l) await page.evaluate(() => window.__dvk.lowerThird(""));
        else await page.evaluate(([t, s]) => window.__dvk.lowerThird(t, s), typeof l === "string" ? [l, ""] : [l.title, l.subtitle || ""]);
        if (a.hold) { await sleep(ms(a.hold, 0)); await page.evaluate(() => window.__dvk.lowerThird("")); }
        break;
      }
      case "clear": await page.evaluate(() => { window.__dvk.clearMarks(); window.__dvk.lowerThird(""); }); await sleep(300); break;
      case "eval": await page.evaluate(a.eval); break;
    }
    } finally { if (kind && ctx.log) ctx.log({ kind, verb: a.verb, start: tA, end: clock() }); }
    if (ctx.snap) ctx.snap(await page.evaluate(() => window.__dvk.text()).catch(() => ""));
  }
}
// seconds from scene start at which a pop appears
export const popTime = (p, cues = []) => (p.cue != null ? (cues[p.cue]?.start ?? 0) + (p.delay ?? 0.15) : p.at ?? 0);

// Overlay chrome for a scene (news headline/ticker, CRT scanlines/tint, meme top bar), or null.
export function chromeFor(scene, sb, { offset = 0 } = {}) {
  const c = scene.chrome || {};
  const any = c.headline || c.ticker || c.scanlines || c.tint || c.memeBars;
  if (!any && !scene.look) return null;
  const scenes = sb.scenes || [];
  const idx = scenes.findIndex((s) => s.id === scene.id);
  // the headline carries the latest chapter forward, like a news lower bar
  let chapter = null;
  for (let i = idx; i >= 0; i--) {
    if (scenes[i].chapter === false && i === idx) break;   // chapter: false → use the scene's own title
    if (typeof scenes[i].chapter === "string") { chapter = scenes[i].chapter; break; }
  }
  const headlineText = scene.headline ?? chapter ?? (typeof scene.title === "string" ? scene.title.replace(/\*\*|\*|`/g, "") : null) ?? sb.title;
  const tickerItems = sb.ticker ?? [...new Set(scenes.flatMap((s) => [typeof s.chapter === "string" ? s.chapter : null,
    s.type === "card" && typeof s.title === "string" && s.title !== sb.title ? s.title.replace(/\*\*|\*|`/g, "") : null]).filter(Boolean))];
  // meme top bar: the scene's own chapter only, and never over a live page unless asked (`top:`)
  const top = scene.top ?? (["card", "punchline", "browser"].includes(scene.type) || typeof scene.chapter !== "string" ? null : scene.chapter);
  return { ...c, look: scene.look || "", headlineText, tickerItems, tickerOffset: offset, top, stage: scene.type !== "browser",
    tickerTag: c.tickerTag ?? (sb.lang?.startsWith("ko") ? "업데이트" : "LATEST") };
}
const selOf = (v) => (v && typeof v === "object" && v.text ? v.text : v);

/**
 * Record one scene.
 * @returns {{ concat: string, actionsEnd: number, duration: number, text: string }}
 */
export async function recordScene(browser, scene, sb, { cues, audio, dir, scale = 1, warn = console.warn, resolveUrl, termSteps, offset = 0 }) {
  const W = sb.video.width, H = sb.video.height;
  mkdirp(dir);
  fs.rmSync(dir, { recursive: true, force: true }); mkdirp(dir);
  const set = await setupScene(browser, scene, sb, { resolveUrl, audio, termSteps, offset });
  const { ctx, page } = set;
  scene = set.scene;
  const texts = [], boxes = [], events = [];
  let cap, sampler, sampling = true, t0, t1, actionsEnd;
  try {
    const state = { mouse: { x: W * 0.62, y: H * 0.7 }, cursorSpeed: scene.cursor?.speed ?? 1 };
    await sleep(250);

    // 2) roll camera
    const frameDir = mkdirp(path.join(dir, "frames"));
    cap = await startCapture(page, frameDir, { width: Math.round(W * scale), height: Math.round(H * scale) });
    for (let i = 0; i < 40 && !cap.frames.length; i++) await sleep(25);
    if (!cap.frames.length) await page.evaluate(() => { document.body.style.outline = "1px solid transparent"; });
    t0 = Date.now() / 1000;
    const clock = () => Date.now() / 1000 - t0;
    const badge = scene.badge ?? sb.badge;
    if (badge) await page.evaluate((b) => window.__dvk.badge(b), badge);
    if (scene.step && scene.type !== "card") await page.evaluate(([n, t]) => window.__dvk.step(n, t), [scene.step, typeof scene.chapter === "string" ? scene.chapter : ""]);
    const lt = scene.lowerThird;
    const lowerThird = lt ? (async () => {
      await sleep((lt.at ?? 0.6) * 1000);
      await page.evaluate(([t, s]) => window.__dvk.lowerThird(t, s), [lt.title || lt, lt.subtitle || ""]);
      await sleep((lt.hold ?? 4.5) * 1000);
      await page.evaluate(() => window.__dvk.lowerThird(""));
    })().catch(() => {}) : Promise.resolve();

    // sample on-screen text boxes for the safe-zone check
    sampler = (async () => {
      while (sampling) {
        const t = clock();
        const bs = await page.evaluate(() => window.__dvk.boxes()).catch(() => []);
        for (const b of bs) boxes.push({ ...b, t: round3(t), scene: scene.id });
        await sleep(400);
      }
    })();
    let action;
    if (scene.type === "browser") {
      action = runActions(page, scene, { cues, clock, state, warn, miss: warn, url: resolveUrl, snap: (t) => texts.push(t), log: (e) => events.push(e) });
    } else {
      action = page.evaluate(([s, c, o]) => window.__play(s, c, o), [scene, cues, { steps: termSteps, pauseScale: scene.pauseScale ?? 1 }]);
    }
    // keyword pop-ups and reaction stickers, timed to narration cues
    const pops = Promise.all((scene.pops || []).map(async (p) => {
      const at = popTime(p, cues);
      await sleep(Math.max(0, at - clock()) * 1000);
      await page.evaluate(([p, st]) => window.__dvk.pop(p, st), [p, scene.popStyle || {}]).catch(() => {});
    }));
    const fixed = scene.duration;
    await Promise.all([action, pops, sleep((fixed ?? 0) * 1000)]);
    actionsEnd = clock();
    const hold = scene.hold ?? sb.timing.hold;
    const want = fixed != null ? Math.max(fixed, audio) : Math.max(audio + hold, actionsEnd + Math.min(hold, 0.3), scene.min ?? 2);
    const rest = want - clock();
    if (rest > 0) await sleep(rest * 1000);
    await lowerThird;
    texts.push(await page.evaluate(() => window.__dvk.text()).catch(() => ""));
    sampling = false;
    await sampler;
    t1 = Date.now() / 1000;
    await cap.stop();
  } finally {   // a failed scene must not leave its sampler running: studio and the MCP server go on
    sampling = false;
    await sampler;
    await cap?.stop().catch(() => {});
    await ctx.close().catch(() => {});
  }
  const concat = path.join(dir, "frames.ffconcat");
  fs.writeFileSync(concat, framesToConcat(cap.frames, t0, t1));
  return { concat, actionsEnd: round3(actionsEnd), duration: round3(t1 - t0), frames: cap.frames.length, text: texts.join("\n---\n"), boxes: dedupeBoxes(boxes),
    capture: { frames: cap.frames.map((f) => ({ t: f.t - t0, f: f.f })), events } };
}

let hljsSrc;
function bundleHljs() {
  // Inline the CommonJS core + common languages into one browser script.
  if (hljsSrc) return hljsSrc;
  const dir = path.dirname(require.resolve("highlight.js/package.json"));
  const common = fs.readFileSync(path.join(dir, "lib", "common.js"), "utf8");
  const core = fs.readFileSync(path.join(dir, "lib", "core.js"), "utf8");
  const mods = {};
  for (const m of common.matchAll(/require\('\.\/languages\/([\w-]+)'\)/g)) {
    mods[m[1]] = fs.readFileSync(path.join(dir, "lib", "languages", `${m[1]}.js`), "utf8");
  }
  const defs = Object.entries(mods).map(([k, src]) =>
    `R["./languages/${k}"]=function(){var module={exports:{}};var exports=module.exports;${src}\nreturn module.exports;};`).join("\n");
  hljsSrc = `var R={};R["./core"]=function(){var module={exports:{}};var exports=module.exports;${core}\nreturn module.exports;};\n${defs}
var C={};function require(p){p=p.replace(/\\.js$/,"");if(!(p in C))C[p]=R[p]();return C[p];}
${common}`;
  return hljsSrc;
}
// keep one sample per (kind, text, ~position)
function dedupeBoxes(boxes) {
  const m = new Map();
  for (const b of boxes) {
    const k = `${b.kind}|${b.text}|${Math.round(b.x / 20)}|${Math.round(b.y / 20)}|${Math.round(b.w / 20)}`;
    if (!m.has(k)) m.set(k, b);
  }
  return [...m.values()];
}

// Opens a scene off-camera: a browser page (cookies, CSS, zoom, setup JS, mask) or the built-in
// stage (cards, terminal, code, image). With `watch`, collects console errors and failed requests.
export async function setupScene(browser, scene, sb, { resolveUrl, audio = 5, termSteps, viewport, watch = false, still = false, offset = 0 } = {}) {
  const W = sb.video.width, H = sb.video.height;
  const ctx = await browser.newContext({ viewport: viewport || { width: W, height: H }, deviceScaleFactor: 1,
    colorScheme: sb.theme.preset === "light" ? "light" : "dark",
    locale: scene.locale || sb.locale || (sb.lang === "ko" ? "ko-KR" : "en-US"), timezoneId: sb.timezone || undefined });
  await ctx.addInitScript({ path: path.join(HERE, "stage", "overlay.js") });
  // review stills: finish every animation/transition instantly
  if (still) await ctx.addInitScript({ content: `addEventListener("DOMContentLoaded",()=>{const s=document.createElement("style");s.textContent="*,*::before,*::after{animation-duration:1ms!important;animation-delay:0s!important;transition-duration:1ms!important;transition-delay:0s!important}";document.documentElement.appendChild(s)})` });
  const cookies = [...(sb.cookies || []), ...(scene.cookies || [])].map((c) => ({ ...c, url: c.url ? resolveUrl(c.url) : undefined }));
  if (cookies.length) await ctx.addCookies(cookies);
  const page = await ctx.newPage();
  const problems = [];
  const where = (extra) => ({ scene: scene.id, ...extra });
  if (watch) {
    page.on("console", (m) => { if (m.type() === "error") problems.push(where({ kind: "console", message: m.text().slice(0, 300) })); });
    page.on("pageerror", (e) => problems.push(where({ kind: "pageerror", message: e.message.slice(0, 300) })));
    page.on("requestfailed", (r) => {
      if (["document", "script", "xhr", "fetch"].includes(r.resourceType()))
        problems.push(where({ kind: "request", message: `${r.method()} ${r.url()} failed: ${r.failure()?.errorText}` }));
    });
    page.on("response", (r) => {
      if (r.status() >= 400 && ["document", "xhr", "fetch", "script"].includes(r.request().resourceType()))
        problems.push(where({ kind: "request", message: `${r.request().method()} ${r.url()} → HTTP ${r.status()}` }));
    });
  }
  const tp = scene.theme?.preset ?? sb.theme.preset;
  const preset = THEMES.includes(tp) ? tp : "dark";
  const vars = { "--dvk-accent": DEFAULT_ACCENT[preset], ...themeVars(sb.theme), ...themeVars(scene.theme || {}) };
  if (scene.cursor?.size) vars["--dvk-cursor-scale"] = String(scene.cursor.size);
  if (scene.type === "browser") {
    if (scene.url) {
      const r = await page.goto(resolveUrl(scene.url), { waitUntil: scene.waitUntil || "load" });
      if (r && r.status() >= 400) problems.push(where({ kind: "navigation", message: `${scene.url} → HTTP ${r.status()}` }));
    }
    if (scene.css) await page.addStyleTag({ content: scene.css });
    if (scene.zoomPage) await page.addStyleTag({ content: `body{zoom:${scene.zoomPage}}` });
    if (scene.setup) await page.evaluate(scene.setup);
  } else {
    await page.goto(pathToFileURL(path.join(HERE, "stage", "stage.html")).href);
    await page.evaluate((p) => document.documentElement.setAttribute("data-theme", p), preset);
    if (scene.type === "code") await page.addScriptTag({ content: `(function(){var module={exports:{}};var exports=module.exports;\n${bundleHljs()}\nwindow.hljs=module.exports;})();` });
    const opts = { duration: audio, steps: termSteps, pauseScale: scene.pauseScale ?? 1, stepLabel: sb.lang.startsWith("ko") ? "단계" : "Step",
      motionVars: motionVars(scene.motion || sb.motion, sb.video.fps), look: scene.look || "" };
    if (scene.type === "image") opts.src = pathToFileURL(scene.src).href;
    if (scene.type === "card" && scene.logo) scene = { ...scene, logo: pathToFileURL(path.resolve(sb.baseDir, scene.logo)).href };
    await page.evaluate(([s, o]) => window.__stage(s, o), [scene, opts]);
  }
  // easing presets for the overlay too (cursor, highlights, zoom), also on real web pages
  const mv = motionVars(scene.motion || sb.motion, sb.video.fps);
  await page.evaluate((v) => window.__dvk.theme(v), { ...vars, "--ease-expo": mv["--ease-expo"], "--ease-spring": mv["--ease-spring"], "--ease-cam": mv["--ease-cam"] });
  const chrome = chromeFor(scene, sb, { offset });
  if (chrome) await page.evaluate((c) => window.__dvk.chrome(c), chrome);
  const mask = [...(sb.mask || []), ...(scene.mask || [])];
  if (mask.length) await page.evaluate((m) => window.__dvk.mask(m), mask);
  await page.evaluate(() => document.fonts?.ready);
  return { ctx, page, problems, scene };
}

/**
 * Pre-flight: run every action of a browser scene headless and fast (no TTS, no capture,
 * no waits). Returns problems [{scene, step, verb, selector, kind, message}].
 */
export async function preflightScene(browser, scene, sb, { resolveUrl, timeout = 8000, ignoreConsole = [], ignoreRequests = [] } = {}) {
  let opened;
  try { opened = await setupScene(browser, scene, sb, { resolveUrl, watch: true }); }
  catch (e) { return [{ scene: scene.id, kind: "navigation", message: firstLine(e) }]; }
  const { ctx, page, problems } = opened;
  const state = { mouse: { x: 10, y: 10 }, dry: true, timeout };
  const actx = { cues: [], clock: () => 1e9, state, warn: () => {}, url: resolveUrl };
  actx.miss = (m) => problems.push(stepInfo(scene, actx.step, { kind: "selector", message: m }));
  try {
    await runActions(page, scene, actx);
  } catch (e) {
    problems.push(stepInfo(scene, actx.step, { kind: /Timeout|waiting for/i.test(e.message) ? "selector" : "action",
      message: firstLine(e).replace(/^\w+Error: /, "") }));
  }
  await sleep(300); // let late console errors arrive
  await ctx.close();
  const ign = ignoreConsole.map((r) => new RegExp(r, "i"));
  const ignReq = ignoreRequests.map((r) => new RegExp(r, "i"));   // third-party noise (analytics, ads) on real sites
  return problems.filter((p) => !(p.kind === "console" && ign.some((r) => r.test(p.message))) && !(p.kind === "request" && ignReq.some((r) => r.test(p.message))));
}

function stepInfo(scene, step, extra) {
  const a = step?.action || {};
  const sel = a[a.verb];
  return { scene: scene.id, step: step ? step.index + 1 : null, verb: step?.verb,
    selector: typeof sel === "string" ? sel : sel && typeof sel === "object" ? JSON.stringify(sel) : undefined, ...extra };
}
