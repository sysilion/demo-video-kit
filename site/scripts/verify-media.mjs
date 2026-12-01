#!/usr/bin/env node
// Plays the site's videos in Chromium, WebKit and Firefox (run from the repo root, which has playwright;
// `npx playwright install firefox webkit` once).
//   node site/scripts/verify-media.mjs [base URL]
// The hero must start on a click with sound on; the style loops must autoplay muted; the browser must pick the MP4;
// and every MP4 and WebM must also play when it is the only source.
import { chromium, firefox, webkit } from 'playwright';

const asked = (process.argv[2] || 'https://sysilion.github.io/demo-video-kit/').replace(/\/?$/, '/');
const base = (await fetch(asked)).url.replace(/\/?$/, '/');
const STYLES = ['clean', 'dev', 'promo', 'tutorial', 'shorts', 'dev-explainer-kr', 'whiteboard', 'keynote', 'news-brief', 'retro-terminal', 'meme-shorts'];
const files = ['hero-ko', 'hero-en', ...STYLES.map((s) => `styles/${s}`)];
let failed = 0;
const fail = (msg) => { failed++; console.log(`  ✗ ${msg}`); };

for (const [name, type] of Object.entries({ chromium, webkit, firefox })) {
  const browser = await type.launch();
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  const errors = [];
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await page.goto(base, { waitUntil: 'load' });

  // 1. Hero: a real click, sound on.
  const hero = page.locator('.dvk-hero-video video');
  await hero.scrollIntoViewIfNeeded();
  await hero.click({ position: { x: 300, y: 150 } });
  await page.waitForTimeout(400);
  const state = async () => hero.evaluate((v) => ({ paused: v.paused, muted: v.muted, t: v.currentTime, src: v.currentSrc.split('/').pop(),
    w: v.videoWidth, err: v.error?.message || null, ready: v.readyState }));
  if ((await state()).paused) await hero.evaluate((v) => v.play().catch((e) => { v.dataset.err = String(e); })); // a click that only focused the player
  await page.waitForTimeout(2000);
  const h = await state();
  const heroOk = !h.paused && !h.muted && h.t > 0.8 && h.w === 1280 && !h.err && h.src.endsWith('.mp4');
  console.log(`${name.padEnd(8)} hero after click: ${heroOk ? '✓' : '✗'} src=${h.src} t=${h.t.toFixed(2)} muted=${h.muted} paused=${h.paused} ${h.w}px ${h.err || ''}`);
  if (!heroOk) fail(`${name}: hero ${JSON.stringify(h)} ${await hero.evaluate((v) => v.dataset.err || '')}`);
  await hero.evaluate((v) => v.pause());

  // 2. Style loops: muted autoplay when scrolled into view.
  const loops = [];
  for (const s of STYLES) {
    const v = page.locator(`video[poster$="styles/${s}.jpg"]`);
    await v.scrollIntoViewIfNeeded();
    // lazy loops (preload="none") need a moment to fetch before the clock moves
    await v.evaluate((el) => new Promise((done) => { const t0 = Date.now(); (function poll() { el.currentTime > 0.3 || Date.now() - t0 > 6000 ? done() : setTimeout(poll, 100); })(); }));
    const r = await v.evaluate((el) => ({ paused: el.paused, t: el.currentTime, src: el.currentSrc.split('/').pop(), w: el.videoWidth, muted: el.muted, err: el.error?.message || null }));
    const ok = !r.paused && r.t > 0.3 && r.w > 0 && r.muted && r.src.endsWith('.mp4');
    loops.push(ok);
    if (!ok) fail(`${name}: loop ${s} ${JSON.stringify(r)}`);
  }
  console.log(`${name.padEnd(8)} muted autoplay loops: ${loops.filter(Boolean).length}/${loops.length} (mp4 picked)`);

  // 3. Each file on its own, both containers.
  for (const ext of ['mp4', 'webm']) {
    const res = await page.evaluate(async ({ files, ext }) => {
      const out = [];
      for (const f of files) {
        const v = document.createElement('video');
        v.muted = true; v.playsInline = true; v.src = `media/${f}.${ext}`;
        document.body.append(v);
        try {
          await v.play();
          await new Promise((r) => setTimeout(r, 700));
          out.push({ f, ok: v.currentTime > 0.2 && v.videoWidth > 0, t: v.currentTime });
        } catch (e) { out.push({ f, ok: false, err: String(e) }); }
        v.remove();
      }
      return out;
    }, { files, ext });
    const bad = res.filter((r) => !r.ok);
    console.log(`${name.padEnd(8)} ${ext} alone: ${res.length - bad.length}/${res.length}`);
    for (const b of bad) fail(`${name}: ${b.f}.${ext} ${b.err || `t=${b.t}`}`);
  }
  for (const e of errors) fail(`${name}: console error: ${e}`);
  await browser.close();
}
console.log(failed ? `${failed} problem(s)` : 'all videos play in chromium, webkit and firefox');
process.exit(failed ? 1 : 0);
