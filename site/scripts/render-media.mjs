#!/usr/bin/env node
// Renders the site's media with dvk itself and compresses it for the web.
//   node site/scripts/render-media.mjs [hero] [styles] [style-name ...]
// Output: site/public/media/{hero-ko,hero-en}.{mp4,webm,jpg} and styles/<style>.{mp4,webm,jpg}
import { execFileSync } from 'node:child_process';
import { mkdirSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '../..');
const src = resolve(here, '../media-src');
const out = resolve(here, '../public/media');
const dvk = join(root, 'bin/dvk.mjs');
const STYLES = ['clean', 'dev', 'promo', 'tutorial', 'shorts', 'dev-explainer-kr', 'whiteboard', 'keynote', 'news-brief', 'retro-terminal', 'meme-shorts'];
const VERTICAL = new Set(['shorts', 'meme-shorts']);

const run = (cmd, args) => execFileSync(cmd, args, { stdio: ['ignore', 'inherit', 'inherit'] });
const ff = (args) => execFileSync('ffmpeg', ['-y', '-loglevel', 'error', ...args], { stdio: 'inherit' });

function findBuild(name, prefix) {
  const base = join(src, 'out', name);
  const dir = readdirSync(base).filter((d) => d === prefix || d.startsWith(prefix + '-')).sort((a, b) => a.length - b.length)[0];
  const files = readdirSync(join(base, dir)).filter((f) => f.endsWith('.mp4'));
  const file = files.find((f) => f === `${name}.mp4`) || files.find((f) => f.startsWith(name));
  if (!file) throw new Error(`no mp4 in ${join(base, dir)}`);
  return join(base, dir, file);
}

function encode(input, stem, { width, start = 0, duration, audio = false, crf = 30 }) {
  mkdirSync(dirname(stem), { recursive: true });
  const cut = [...(start ? ['-ss', String(start)] : []), ...(duration ? ['-t', String(duration)] : [])];
  const vf = `scale=${width}:-2:flags=lanczos:out_range=tv,fps=24,format=yuv420p`;
  // Web-safe MP4: limited-range yuv420p, High@4.0, AAC-LC, and nothing but one video and one audio stream
  // (no chapter or data track), with the index at the front.
  ff([...cut, '-i', input, '-map', '0:v:0', ...(audio ? ['-map', '0:a:0?'] : []), '-map_chapters', '-1', '-map_metadata', '-1', '-sn', '-dn',
    '-vf', vf, '-c:v', 'libx264', '-preset', 'slow', '-crf', String(crf), '-pix_fmt', 'yuv420p', '-color_range', 'tv',
    '-profile:v', 'high', '-level:v', '4.0', '-movflags', '+faststart',
    ...(audio ? ['-c:a', 'aac', '-profile:a', 'aac_low', '-b:a', '96k', '-ac', '2', '-ar', '48000'] : ['-an']), `${stem}.mp4`]);
  ff([...cut, '-i', input, '-map', '0:v:0', ...(audio ? ['-map', '0:a:0?'] : []), '-map_chapters', '-1', '-map_metadata', '-1', '-sn', '-dn',
    '-vf', vf, '-c:v', 'libvpx-vp9', '-crf', String(crf + 8), '-b:v', '0', '-row-mt', '1', '-pix_fmt', 'yuv420p', '-color_range', 'tv',
    ...(audio ? ['-c:a', 'libopus', '-b:a', '64k'] : ['-an']), `${stem}.webm`]);
}
const poster = (input, stem, at, width) =>
  ff(['-ss', String(at), '-i', input, '-frames:v', '1', '-vf', `scale=${width}:-2:flags=lanczos`, '-q:v', '4', `${stem}.jpg`]);

const args = process.argv.slice(2);
const wantHero = !args.length || args.includes('hero');
const styles = args.includes('styles') || !args.length ? STYLES : args.filter((a) => STYLES.includes(a));

if (wantHero) {
  run('node', [dvk, 'build', join(src, 'intro.yaml'), '--lang', 'all']);
  for (const lang of ['ko', 'en']) {
    const mp4 = findBuild('dvk-intro', lang);
    encode(mp4, join(out, `hero-${lang}`), { width: 1280, audio: true, crf: 27 });
    poster(mp4, join(out, `hero-${lang}`), 1.6, 1280);
  }
}
for (const style of styles) {
  run('node', [dvk, 'build', join(src, 'gallery.yaml'), '--lang', 'ko', '--style', style, '--no-check']);
  const mp4 = findBuild('gallery', `ko-${style}`);
  const stem = join(out, 'styles', style);
  const width = VERTICAL.has(style) ? 360 : 640;
  encode(mp4, stem, { width, start: 0.4, duration: 7.6, crf: 31 });
  poster(mp4, stem, 1.25, width);
}
