// Pre-render review sheet: stills of each scene's first frame, key frame and last frame
// (so every cut is visible as "out of A" next to "into B"), with estimated timestamps,
// captions, and short-form safe zones drawn over a 9:16 / 1:1 mock-up. Rendered without
// TTS playback or screen capture, so it takes seconds rather than minutes.
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { launchBrowser, runActions, setupScene } from "./record.mjs";
import { buildCues, timeline, round } from "./timing.mjs";
import { estimateActions } from "./planner.mjs";
import { synthAll } from "./tts/index.mjs";
import { formatSize, layoutFor } from "./compose.mjs";
import { captionArea, zonesFor } from "./safezones.mjs";
import { fmtClock, mkdirp, sleep } from "./util.mjs";

const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

// Estimated per-scene timing from cached TTS durations and action estimates.
export async function estimateTimeline(sb, scenes, { tts = true } = {}) {
  const cache = path.join(sb.baseDir, ".dvk-cache", "tts");
  const out = [];
  for (const s of scenes) {
    let durs = s.lines.map((l) => Math.max(1, l.say.length / (sb.lang.startsWith("ko") ? 7 : 15)));
    if (tts && s.lines.length) {
      try { durs = (await synthAll(s.lines.map((l) => l.say), sb.voice, cache)).results.map((r) => r.duration); } catch {}
    }
    const { cues, audio } = buildCues(durs, { lead: s.lead ?? sb.timing.lead, gap: s.gap ?? sb.timing.gap });
    const actions = estimateActions(s, cues.map((c) => c.start), { cursorSpeed: s.cursor?.speed ?? 1 }).total;
    const hold = s.hold ?? sb.timing.hold;
    const d = typeof s.duration === "number" ? Math.max(s.duration, audio) : Math.max(audio + hold, actions + Math.min(hold, 0.3), s.min ?? 2);
    out.push({ id: s.id, cues: cues.map((c, i) => ({ ...c, text: s.lines[i].caption })), audio, actions, duration: round(d) });
  }
  const tl = timeline(out.map((o) => o.duration), scenes.slice(0, -1).map((s) => (s.transition.type === "none" ? 0 : s.transition.duration)));
  out.forEach((o, i) => (o.start = tl.starts[i]));
  return { scenes: out, total: tl.total };
}

// key frames show the scene's first keyword pop-up, if any
const showPop = (page, scene) => scene.pops?.length
  ? page.evaluate(([p, st]) => window.__dvk.pop({ ...p, hold: 3600 }, st), [scene.pops[0], scene.popStyle || {}]).then(() => sleep(120)).catch(() => {})
  : Promise.resolve();

// Which action is the key frame: the one marked `key: true`, else ~60% through, skipping trailing resets.
export function keyActionIndex(actions = []) {
  const marked = actions.findIndex((a) => a.key);
  if (marked >= 0) return marked;
  const real = actions.map((a, i) => [a, i]).filter(([a]) => !["cue", "pause", "wait", "clear", "unzoom"].includes(a.verb) && !(a.verb === "zoom" && (a.zoom === "out" || a.zoom === false)));
  if (!real.length) return actions.length - 1;
  return real[Math.min(real.length - 1, Math.floor(real.length * 0.6))][1];
}

async function stillsFor(browser, scene, sb, { resolveUrl, termSteps, dir, problems }) {
  const shots = {};
  const shot = async (page, k) => {
    const f = path.join(dir, `${scene.id}-${k}.jpg`);
    await page.screenshot({ path: f, type: "jpeg", quality: 82 });
    shots[k] = f;
  };
  if (scene.type === "video") {
    // first / middle / last frame of the clip
    const { run } = await import("./util.mjs");
    for (const [k, at] of [["in", (scene.start || 0) + 0.05], ["key", (scene.start || 0) + 2], ["out", null]]) {
      const f = path.join(dir, `${scene.id}-${k}.jpg`);
      const args = at == null ? ["-sseof", "-0.2"] : ["-ss", String(at)];
      await run("ffmpeg", ["-y", "-v", "error", ...args, "-i", scene.src, "-frames:v", "1", "-vf", `scale=${sb.video.width}:${sb.video.height}:force_original_aspect_ratio=decrease,pad=${sb.video.width}:${sb.video.height}:(ow-iw)/2:(oh-ih)/2`, f]).catch(() => {});
      if (fs.existsSync(f)) shots[k] = f;
    }
    return shots;
  }
  const set = await setupScene(browser, scene, sb, { resolveUrl, termSteps, watch: true, still: true });
  const { ctx, page } = set;
  try {
    await sleep(150);
    if (scene.type !== "browser") {
      await shot(page, "in");
      // fast-forward the stage timeline: all cues "now", terminal output instant
      await page.evaluate(([s, o]) => window.__play(s, s.lines?.map(() => ({ start: 0 })) || [], o),
        [{ ...scene, typeDelay: 0.01 }, { steps: (termSteps || []).map((st) => ({ ...st, lineDelay: 0, pause: 0, think: 0 })), pauseScale: 0 }]);
      await sleep(250);
      await showPop(page, scene);
      await shot(page, "key");
      await shot(page, "out");
    } else {
      await shot(page, "in");
      const acts = scene.actions || [];
      const k = keyActionIndex(acts);
      const state = { mouse: { x: 900, y: 600 }, dry: true, timeout: 8000 };
      const actx = { cues: [], clock: () => 1e9, state, warn: () => {}, url: resolveUrl };
      actx.miss = (m) => problems.push({ scene: scene.id, message: m });
      try {
        await runActions(page, { ...scene, actions: acts.slice(0, k + 1) }, actx);
        await sleep(250);
        await showPop(page, scene);
        await shot(page, "key");
        await runActions(page, { ...scene, actions: acts.slice(k + 1) }, actx);
        await sleep(250);
        await shot(page, "out");
      } catch (e) {
        problems.push({ scene: scene.id, message: `step ${(actx.step?.index ?? 0) + 1} (${actx.step?.verb}): ${e.message.split("\n")[0]}` });
        if (!shots.key) await shot(page, "key");
        await shot(page, "out");
      }
    }
    problems.push(...set.problems.map((p) => ({ scene: scene.id, message: `${p.kind}: ${p.message}` })));
  } finally { await ctx.close(); }
  return shots;
}

function sheetHtml({ sb, rows, mocks, total, problems, page, pages }) {
  const W = 420, H = Math.round(W * sb.video.height / sb.video.width);
  const cell = (f, label, cap) => `<figure><div class="ph" style="width:${W}px;height:${H}px">${f ? `<img src="${pathToFileURL(f).href}">` : "<i>no frame</i>"}
    ${cap ? `<div class="cap">${esc(cap)}</div>` : ""}</div><figcaption>${label}</figcaption></figure>`;
  const mock = (m, f) => {
    if (!m || !f) return "";
    const s = 300 / m.size.w, mh = Math.round(m.size.h * s);
    const g = m.geom;
    const fg = `left:${g.ox * s}px;top:${g.oy * s}px;width:${sb.video.width * g.s * s}px;height:${sb.video.height * g.s * s}px`;
    const zones = m.zones.map((z) => `<div class="zone" style="left:${z.x * s}px;top:${z.y * s}px;width:${z.w * s}px;height:${z.h * s}px" title="${esc(z.platform)}"></div>`).join("");
    const capB = m.captionBottom * s;
    return `<figure><div class="mock" style="width:300px;height:${mh}px">
      <img class="bg" src="${pathToFileURL(f).href}"><img class="fg" style="${fg}" src="${pathToFileURL(f).href}">${zones}
      <div class="capbox" style="bottom:${capB}px;max-width:${m.maxWidth * s}px">caption</div></div>
      <figcaption>${m.aspect} · ${esc([...new Set(m.zones.map((z) => z.platform))].join(", ") || "no safe zones")}</figcaption></figure>`;
  };
  return `<!doctype html><html><head><meta charset="utf-8"><style>
  body{margin:0;padding:28px 32px;background:#101014;color:#e9e7f0;font:15px/1.4 "Pretendard","Apple SD Gothic Neo",system-ui,sans-serif;width:max-content}
  h1{font-size:22px;margin:0 0 4px}.meta{color:#9a97a6;margin-bottom:18px}
  .row{display:flex;gap:14px;align-items:flex-start;padding:14px 0;border-top:1px solid #2a2833}
  .id{width:150px;flex:none}.id b{display:block;font-size:18px}.id span{color:#9a97a6;font-size:13px;display:block}
  figure{margin:0}.ph{position:relative;background:#000;overflow:hidden;border-radius:6px;outline:1px solid #2a2833}
  .ph img{width:100%;height:100%;object-fit:contain;display:block}
  .cap{position:absolute;left:50%;bottom:6%;transform:translateX(-50%);max-width:86%;background:rgba(0,0,0,.75);color:#fff;font-size:11px;padding:3px 8px;border-radius:4px;text-align:center;word-break:keep-all}
  figcaption{color:#9a97a6;font-size:12px;margin-top:4px}
  .cut{align-self:center;color:#f0b44c;font-size:22px;padding:0 2px}
  .mock{position:relative;overflow:hidden;border-radius:10px;outline:1px solid #2a2833;background:#000}
  .mock .bg{position:absolute;inset:0;width:100%;height:100%;object-fit:cover;filter:blur(10px) brightness(.6)}
  .mock .fg{position:absolute}
  .zone{position:absolute;background:rgba(255,60,60,.28);outline:1px dashed rgba(255,90,90,.9)}
  .capbox{position:absolute;left:50%;transform:translateX(-50%);background:rgba(0,0,0,.8);color:#fff;font-size:10px;padding:3px 10px;border-radius:4px;outline:1px solid #7cf}
  .probs{margin-top:16px;color:#ff8080}.probs li{margin:2px 0}
  </style></head><body>
  <h1>${esc(sb.title)} · review ${pages > 1 ? `${page}/${pages}` : ""}</h1>
  <div class="meta">${esc(sb.lang)}${sb.style ? ` · style ${esc(sb.style)}` : ""} · ~${fmtClock(total)} (${total.toFixed(1)}s, estimated) · in = first frame after the cut, key = key frame, out = last frame before the next cut · red = platform UI</div>
  ${rows.map((r) => `<div class="row"><div class="id"><b>${esc(r.id)}</b><span>${esc(r.type)}</span><span>${fmtClock(r.start)}–${fmtClock(r.start + r.duration)} · ${r.duration.toFixed(1)}s</span>
    <span>narration ${r.audio.toFixed(1)}s · actions ~${r.actions.toFixed(1)}s</span></div>
    ${cell(r.shots.in, `in @${fmtClock(r.start)}`, r.firstCap)}${cell(r.shots.key, "key", r.keyCap)}${cell(r.shots.out, `out @${fmtClock(r.start + r.duration)}`, r.lastCap)}
    ${r.next ? `<div class="cut">✂<br><small style="font-size:11px">→ ${esc(r.next)}</small></div>` : ""}
    ${mocks.map((m) => mock(m, r.shots.key)).join("")}</div>`).join("")}
  ${problems.length ? `<ul class="probs">${problems.map((p) => `<li>✗ ${esc(p.scene)}: ${esc(p.message)}</li>`).join("")}</ul>` : ""}
  </body></html>`;
}

export async function review(sb, { scenes = sb.scenes, dir, log = console.log, startServers, captureTerminal, perPage = 6 } = {}) {
  // a desktop scene cannot be staged: the sheet shows a placeholder card for it
  scenes = scenes.map((s) => (s.type === "desktop" ? { ...s, type: "card", title: s.title || s.app, subtitle: "desktop recording", actions: undefined } : s));
  mkdirp(dir);
  for (const f of fs.readdirSync(dir)) if (/\.(jpg|png|html)$/.test(f)) fs.rmSync(path.join(dir, f));
  log(`review: ${scenes.length} scene(s) → ${dir}`);
  const est = await estimateTimeline(sb, scenes);
  const srv = await startServers(sb, log);
  const browser = await launchBrowser();
  const problems = [];
  const rows = [];
  try {
    for (const [i, s] of scenes.entries()) {
      const termSteps = s.type === "terminal" ? captureTerminal(s, sb) : undefined;
      const shots = await stillsFor(browser, s, sb, { resolveUrl: srv.resolveUrl, termSteps, dir, problems });
      const e = est.scenes[i];
      const caps = e.cues.filter((c) => c.text);
      rows.push({ id: s.id, type: s.type, start: e.start, duration: e.duration, audio: e.audio, actions: e.actions, shots,
        firstCap: caps[0]?.text, keyCap: caps[Math.floor(caps.length / 2)]?.text, lastCap: caps.at(-1)?.text, next: scenes[i + 1]?.id });
      log(`   ${s.id.padEnd(14)} ${fmtClock(e.start)}  ${e.duration.toFixed(1)}s`);
    }
    const mocks = sb.outputs.formats.map((f) => (typeof f === "string" ? { aspect: f } : f)).filter((f) => f.aspect !== "16x9")
      .map((fmt) => {
        const size = formatSize(fmt.aspect, sb.video);
        const lay = layoutFor(fmt, size, sb.video);
        const zones = zonesFor(fmt, size, sb.safeZones);
        const area = captionArea(zones, size);
        return { aspect: fmt.aspect, size, geom: lay.geom, zones, captionBottom: Math.max(lay.captionBottom, area.bottom), maxWidth: zones.length ? area.maxWidth : size.w * 0.86 };
      });
    const pages = Math.ceil(rows.length / perPage);
    const sheets = [];
    const page = await browser.newPage({ viewport: { width: 1200, height: 800 }, deviceScaleFactor: 1 });
    for (let p = 0; p < pages; p++) {
      const html = path.join(dir, `review-${p + 1}.html`);
      fs.writeFileSync(html, sheetHtml({ sb, rows: rows.slice(p * perPage, (p + 1) * perPage), mocks, total: est.total,
        problems: p === pages - 1 ? problems : [], page: p + 1, pages }));
      await page.goto(pathToFileURL(html).href);
      await page.evaluate(() => Promise.all([...document.images].map((i) => i.complete || new Promise((r) => (i.onload = i.onerror = r)))));
      const png = path.join(dir, `review-${p + 1}.png`);
      await page.screenshot({ path: png, fullPage: true });
      sheets.push(png);
    }
    for (const p of problems) log(`  ✗ ${p.scene}: ${p.message}`);
    log(`review sheet${sheets.length > 1 ? "s" : ""}:\n${sheets.map((s) => "  " + s).join("\n")}`);
    return { sheets, problems, estimate: est };
  } finally {
    await browser.close().catch(() => {});
    await srv.close();
  }
}
