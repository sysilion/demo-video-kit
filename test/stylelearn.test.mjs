import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import YAML from "yaml";
import { backgroundType, captionBand, findCuts, learnStyle, notes, palette, parseTsv, soundProfile, toPreset } from "../src/stylelearn.mjs";
import { normalize } from "../src/storyboard.mjs";
import { has } from "../src/util.mjs";

test("findCuts: peaks of the change signal; one big step is a hard cut, a run of small steps a dissolve", () => {
  const sig = [];
  for (let i = 1; i <= 100; i++) sig.push({ t: i / 5, wide: 0.004, step: 0.001 });
  const set = (t, wide, step) => Object.assign(sig.find((x) => Math.abs(x.t - t) < 1e-9), { wide, step });
  set(4, 0.2, 0.2); set(4.2, 0.2, 0); set(4.4, 0.2, 0); set(4.6, 0.2, 0);                        // a hard cut at 4.0 stays visible for 0.8 s
  set(10, 0.03, 0.03); set(10.2, 0.06, 0.03); set(10.4, 0.09, 0.03); set(10.6, 0.09, 0.02); set(10.8, 0.06, 0);   // a dissolve
  set(15, 0.03, 0.02);                                                                            // a small move inside a shot
  const cuts = findCuts(sig, { threshold: 0.055 });
  assert.deepEqual(cuts.map((c) => [c.kind, c.t]), [["cut", 4], ["dissolve", 10]]);
  assert.ok(cuts[1].duration >= 0.4 && cuts[1].duration <= 1);
  assert.equal(findCuts(sig).length, 2, "the threshold adapts to the signal");
});

test("palette, background type", () => {
  const frame = (bg, accent, share = 0.05) => { const n = 1000, b = Buffer.alloc(n * 3); for (let i = 0; i < n; i++) b.set(i < n * share ? accent : bg, i * 3); return b; };
  const p = palette([frame([14, 13, 18], [80, 70, 230]), frame([14, 13, 18], [250, 250, 250])]);
  assert.equal(p.background, "#000011");
  assert.equal(p.dark, true);
  assert.equal(p.accent, "#5544ee");
  assert.ok(p.colors[0].share > 0.8);
  const w = 40, h = 24, flat = Buffer.alloc(w * h * 3, 240), grad = Buffer.alloc(w * h * 3), noise = Buffer.alloc(w * h * 3);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { grad.fill(40 + x * 2, (y * w + x) * 3, (y * w + x) * 3 + 3); noise.fill((x * 37 + y * 91) % 255, (y * w + x) * 3, (y * w + x) * 3 + 3); }
  assert.equal(backgroundType(flat, w, h).type, "flat");
  assert.equal(backgroundType(grad, w, h).type, "gradient");
  assert.equal(backgroundType(noise, w, h).type, "footage");
});

test("captionBand: centred text of one size that keeps changing near the bottom wins over titles and a static logo", () => {
  const lines = [];
  for (let f = 0; f < 20; f++) {
    lines.push({ frame: f, x: 0.03, y: 0.03, w: 0.1, h: 0.03, words: 1, upper: true });                              // logo, top left
    if (f % 4 === 0) lines.push({ frame: f, x: 0.3, y: 0.4, w: 0.4, h: 0.05 + (f % 3) * 0.03, words: 2, upper: false });   // titles of different sizes
    if (f % 5 !== 0) lines.push({ frame: f, x: 0.5 - (0.15 + (f % 4) * 0.03), y: 0.88, w: 0.3 + (f % 4) * 0.06, h: 0.032, words: 4 + (f % 3), upper: false });
    if (f % 2 === 0) lines.push({ frame: f, x: 0.5 - 0.1, y: 0.925, w: 0.2, h: 0.032, words: 3, upper: false });     // second caption line
  }
  const b = captionBand(lines, 20);
  assert.equal(b.position, "bottom");
  assert.ok(b.y > 0.86 && b.y < 0.95, String(b.y));
  assert.equal(b.height, 0.032);
  assert.ok(b.coverage >= 0.8);
  assert.equal(captionBand(lines.filter((l) => l.y < 0.1), 20), null, "a corner logo is not a caption");
  const tsv = "level\tpage\tblock\tpar\tline\tword\tleft\ttop\twidth\theight\tconf\ttext\n5\t1\t1\t1\t1\t1\t400\t20\t80\t24\t93\tHELLO\n5\t1\t1\t1\t1\t2\t490\t20\t90\t24\t91\tWORLD\n5\t1\t2\t1\t1\t1\t10\t5\t20\t10\t30\tnoise\n";
  const [l] = parseTsv(tsv, 1000, 500, 3, 400);
  assert.deepEqual([l.frame, l.words, l.upper, l.x, l.y, l.w], [3, 2, true, 0.4, 0.84, 0.18]);
  assert.equal(l.text, undefined, "recognised text is not kept");
});

test("soundProfile: speech with pauses vs. a bed that never stops", () => {
  const rate = 8000, n = rate * 8;
  const speech = new Float32Array(n), bed = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const t = i / rate, talking = t % 2 < 1.4, syl = 0.5 + 0.5 * Math.sin(2 * Math.PI * 4 * t);
    speech[i] = talking ? 0.3 * syl * Math.sin(2 * Math.PI * 220 * t) : 0;
    bed[i] = speech[i] + 0.05 * Math.sin(2 * Math.PI * 110 * t);
  }
  const a = soundProfile(speech, rate), b = soundProfile(bed, rate);
  assert.equal(a.music, false);
  assert.ok(a.silent > 0.2);
  assert.ok(a.syllableRate > 3 && a.syllableRate < 6, String(a.syllableRate));
  assert.equal(b.music, true);
});

const M = { video: { width: 1080, height: 1920, duration: 30 }, cuts: { list: [{ t: 2, kind: "cut" }, { t: 4, kind: "cut" }, { t: 6.5, kind: "dissolve", duration: 0.4 }], perMinute: 6, averageShot: 2.4 },
  palette: { colors: [{ hex: "#101018", share: 0.7 }], background: "#101018", dark: true, accent: "#ffcc00" }, background: { type: "flat", luminance: 16 }, ocr: true,
  captions: { position: "center", y: 0.5, heightRatio: 0.06, coverage: 0.8, wordsPerCaption: 2, uppercase: true, treatment: "outline", color: "#ffffff", plate: "rgba(0,0,0,.85)", outline: "#000000" },
  speech: { wpm: 198, syllableRate: 4.8, rate: 1.1, method: "faster-whisper, en" }, music: { present: true, bpm: 120.2, floor: -30 } };

test("toPreset turns measurements into a preset that loads as a custom style; notes carry numbers only", () => {
  const preset = toPreset(M, { name: "punchy", source: "ref.mp4" });
  const p = preset.punchy;
  assert.equal(p.extends, "shorts");
  assert.deepEqual(p.theme, { preset: "dark", background: "#101018", accent: "#ffcc00" });
  assert.deepEqual(p.transition, { type: "none", duration: 0 });
  assert.deepEqual(p.captions.words, { mode: "pop", max: 2 });
  assert.equal(p.captions.style.stroke, "#000000");
  assert.equal(p.captions.style.uppercase, true);
  assert.ok(p.captions.style.scale > 1.5);
  assert.deepEqual(p.voice, { rate: 1.1 });
  assert.deepEqual(p.video, { width: 1080, height: 1920 });
  const d = fs.mkdtempSync(path.join(os.tmpdir(), "dvk-style-"));
  fs.writeFileSync(path.join(d, "punchy.yaml"), YAML.stringify(preset));
  const sb = normalize({ title: "T", styles: "punchy.yaml", style: "punchy", scenes: [{ id: "a", title: "x", narration: "Hi." }] }, { baseDir: d });
  assert.equal(sb.theme.accent, "#ffcc00");
  assert.equal(sb.video.height, 1920);
  assert.equal(sb.voice.rate, 1.1);
  assert.equal(sb.captions.words.mode, "pop");
  const n = notes(M, { name: "punchy", source: "ref.mp4", file: "styles/punchy.yaml" });
  assert.match(n, /198 words\/min/);
  assert.match(n, /about 120 BPM/);
  assert.match(n, /Nothing from the reference/);
});

test("learnStyle on a generated clip: cuts, palette and a usable preset; URL downloads go to a temp folder that is removed", { skip: !has("ffmpeg") }, async () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), "dvk-style-"));
  const ref = path.join(d, "ref.mp4");
  // three flat scenes (navy, navy with an orange panel, light), hard cuts at 3 s and 6 s, a tone with pauses
  const r = spawnSync("ffmpeg", ["-y", "-v", "error", "-f", "lavfi", "-i", "color=c=0x101830:s=640x360:r=20:d=3", "-f", "lavfi", "-i", "color=c=0x101830:s=640x360:r=20:d=3",
    "-f", "lavfi", "-i", "color=c=0xf4f4f0:s=640x360:r=20:d=3", "-f", "lavfi", "-i", "sine=f=220:d=9", "-filter_complex",
    "[1:v]drawbox=x=120:y=80:w=400:h=200:color=0xff7a1a:t=fill[b];[0:v][b][2:v]concat=n=3:v=1[v];[3:a]volume='if(lt(mod(t,2),1.3),1,0)':eval=frame[a]",
    "-map", "[v]", "-map", "[a]", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", ref], { encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  const logs = [];
  const out = await learnStyle(ref, { name: "navy", out: path.join(d, "styles"), asr: false, log: (m) => logs.push(m) });
  const m = out.measurements;
  assert.deepEqual(m.cuts.list.map((c) => [c.kind, Math.round(c.t)]), [["cut", 3], ["cut", 6]]);
  assert.equal(m.palette.dark, true);
  assert.match(m.palette.accent, /^#(ff|ee)[5-9]/);
  assert.equal(m.music.present, false);
  assert.equal(m.captions, null);
  const y = YAML.parse(fs.readFileSync(out.files.yaml, "utf8"));
  assert.equal(y.navy.theme.preset, "dark");
  assert.ok(fs.readFileSync(out.files.notes, "utf8").includes("| cuts | 2 "));
  assert.ok(!JSON.stringify(y).includes("ref.mp4".replace(".mp4", "-frame")));
  // a URL: the downloader is asked for a file inside a temp folder, which is gone afterwards
  let tmpSeen = null;
  const viaUrl = await learnStyle("https://video.example/watch?v=1", { name: "from-url", out: path.join(d, "styles"), asr: false, log: () => {},
    deps: { download: (url, dir) => { tmpSeen = dir; const f = path.join(dir, "ref.mp4"); fs.copyFileSync(ref, f); return f; } } });
  assert.ok(tmpSeen && !fs.existsSync(tmpSeen), "temp download removed");
  assert.equal(viaUrl.measurements.cuts.list.length, 2);
  assert.match(fs.readFileSync(viaUrl.files.yaml, "utf8"), /Learned from https:\/\/video\.example/);
  await assert.rejects(learnStyle(ref, { name: "bad name!" }), /--name/);
});
