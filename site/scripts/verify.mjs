#!/usr/bin/env node
// Checks a built or deployed copy of the site with Playwright (run from the repo root, which has playwright).
//   node site/scripts/verify.mjs [base URL] [screenshot dir]
// Every page must return 200, load no failing asset, have no broken link, play its videos,
// fit a phone viewport and render Korean text.
import { chromium, devices } from 'playwright';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';

const asked = (process.argv[2] || 'https://sysilion.github.io/demo-video-kit/').replace(/\/?$/, '/');
// Follow redirects first (the github.io address may forward to a custom domain), then crawl from where it lands.
const landed = await fetch(asked);
const base = landed.url.replace(/\/?$/, '/');
console.log(`${asked} → ${landed.status} ${base}`);
const shots = process.argv[3] || 'site-screenshots';
mkdirSync(shots, { recursive: true });
const origin = new URL(base).origin;
const problems = [];
const note = (msg) => { problems.push(msg); console.log(`  ✗ ${msg}`); };

const browser = await chromium.launch();
const desktop = await browser.newContext({ viewport: { width: 1440, height: 900 } });
const mobile = await browser.newContext({ ...devices['iPhone 13'] });

const queue = [base, `${base}en/`];
const seen = new Set();
const links = new Map(); // url -> page that links to it
const pages = [];

while (queue.length) {
  const url = queue.shift();
  const key = url.replace(/#.*$/, '');
  if (seen.has(key)) continue;
  seen.add(key);
  const page = await desktop.newPage();
  const bad = [];
  page.on('response', (r) => { if (r.status() >= 400) bad.push(`${r.status()} ${r.url()}`); });
  page.on('requestfailed', (r) => { if (!/ERR_ABORTED/.test(r.failure()?.errorText || '')) bad.push(`failed ${r.url()} ${r.failure()?.errorText}`); });
  page.on('pageerror', (e) => bad.push(`js error: ${e.message}`));
  const res = await page.goto(key, { waitUntil: 'networkidle' });
  const status = res?.status();
  const title = await page.title();
  const info = await page.evaluate(() => ({
    hrefs: [...document.querySelectorAll('a[href]')].map((a) => a.href),
    hangul: (document.body.innerText.match(/[가-힣]/g) || []).length,
    h1: document.querySelector('h1')?.innerText || '',
    videos: document.querySelectorAll('video').length,
    brokenImages: [...document.images].filter((i) => i.complete && !i.naturalWidth).map((i) => i.src),
  }));
  // Videos: play each one and make sure the clock moves.
  const played = await page.evaluate(async () => {
    const out = [];
    for (const v of document.querySelectorAll('video')) {
      v.muted = true;
      v.scrollIntoView({ block: 'center' });
      try {
        await v.play();
        await new Promise((r) => setTimeout(r, 900));
        out.push({ src: v.currentSrc, ok: v.currentTime > 0.2 && v.videoWidth > 0, w: v.videoWidth, h: v.videoHeight, d: v.duration });
        v.pause();
      } catch (e) { out.push({ src: v.currentSrc, ok: false, err: String(e) }); }
    }
    return out;
  });
  for (const v of played) if (!v.ok) note(`${key}: video does not play: ${v.src} ${v.err || ''}`);
  if (status !== 200) note(`${key}: HTTP ${status}`);
  for (const b of bad) note(`${key}: ${b}`);
  for (const b of info.brokenImages) note(`${key}: broken image ${b}`);
  for (const href of info.hrefs) {
    const clean = href.replace(/#.*$/, '');
    if (!/^https?:/.test(clean)) continue;
    if (!links.has(clean)) links.set(clean, key);
    if (status === 200 && clean.startsWith(base) && !/\.(mp4|webm|jpg|png|svg)$/.test(clean)) queue.push(clean);
  }
  // Phone viewport: no sideways scroll.
  const m = await mobile.newPage();
  await m.goto(key, { waitUntil: 'networkidle' });
  const overflow = await m.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  if (overflow > 1) note(`${key}: ${overflow}px horizontal overflow on a phone`);
  const isKo = !key.startsWith(`${base}en/`);
  if (isKo && info.hangul < 50) note(`${key}: Korean text missing (${info.hangul} Hangul characters)`);
  if (key === base || key === `${base}en/`) {
    const tag = key === base ? 'home-ko' : 'home-en';
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.screenshot({ path: join(shots, `${tag}-desktop.png`), fullPage: true });
    await m.screenshot({ path: join(shots, `${tag}-mobile.png`), fullPage: true });
  }
  pages.push({ url: key, status, title, h1: info.h1.trim(), hangul: info.hangul, videos: played.length, playing: played.filter((v) => v.ok).length, overflow });
  console.log(`${status} ${key}  "${info.h1.trim() || title}"  hangul=${info.hangul} videos=${played.filter((v) => v.ok).length}/${played.length} mobileOverflow=${overflow}`);
  await page.close();
  await m.close();
}

// Korean glyphs: the page font must have them (no fallback to tofu).
{
  const page = await desktop.newPage();
  await page.goto(base, { waitUntil: 'networkidle' });
  const font = await page.evaluate(async () => {
    await document.fonts.ready;
    return { pretendard: document.fonts.check('16px "Pretendard Variable"', '한글'), family: getComputedStyle(document.body).fontFamily.slice(0, 60) };
  });
  console.log(`font: ${font.family}  Pretendard has Hangul: ${font.pretendard}`);
  // Both codecs of the hero are served.
  for (const ext of ['mp4', 'webm', 'jpg']) {
    const r = await page.request.get(`${base}media/hero-ko.${ext}`);
    console.log(`hero-ko.${ext}: ${r.status()} ${r.headers()['content-type']} ${(Number(r.headers()['content-length'] || 0) / 1024).toFixed(0)} KB`);
    if (r.status() !== 200) note(`hero-ko.${ext}: HTTP ${r.status()}`);
  }
  await page.close();
}

// Links: internal ones were crawled; fetch the rest (assets and external).
const api = await desktop.request;
let checked = 0;
for (const [url, from] of links) {
  if (seen.has(url)) continue;
  checked++;
  try {
    let r = await api.get(url, { timeout: 20000, maxRedirects: 5 });
    for (let i = 0; r.status() === 429 && i < 4; i++) { // GitHub rate-limits anonymous page fetches
      await new Promise((done) => setTimeout(done, 20000));
      r = await api.get(url, { timeout: 20000, maxRedirects: 5 });
    }
    if (r.status() >= 400) note(`${from}: link ${url} → HTTP ${r.status()}`);
  } catch (e) { note(`${from}: link ${url} → ${e.message.split('\n')[0]}`); }
  await new Promise((done) => setTimeout(done, 400));
}
console.log(`\n${pages.length} pages, ${links.size} distinct links (${checked} fetched besides the crawled pages), origin ${origin}`);
console.log(problems.length ? `${problems.length} problem(s)` : 'no problems');
await browser.close();
process.exit(problems.length ? 1 : 0);
