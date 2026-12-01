// Editable timeline export: OpenTimelineIO (.otio JSON) and FCPXML next to the mp4, so a build
// can be finished by hand in DaVinci Resolve or Final Cut Pro.
//
//   V1  scene segments (clean, no burned captions) with the build's transitions
//   A1+ narration lines at their exact times, sound effects, music
//   captions as a caption/subtitle lane (FCPXML <caption>; OTIO: a disabled "Captions" track)
//   chapter markers
//
// Everything is laid out on whole frames. A transition of length x between two scenes is centred
// on the cut: each neighbour gives up x/2 of visible time and keeps it as a handle.
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

const f2 = (t, fps) => Math.round(t * fps);

/**
 * Pure layout: seconds in, frames out.
 * scenes: [{id, file, start, duration, title?}]  transitions: [{type, duration}] (n-1)
 * audio: [{kind: narration|sfx|music, file, at, duration, name, volume?}]
 * captions: [{start, end, text}]  chapters: [{title, start}]
 */
export function layoutTimeline({ scenes, transitions = [], audio = [], captions = [], chapters = [], fps, total }) {
  const wantTotal = f2(total, fps);
  const cuts = [0];
  for (let i = 0; i < scenes.length - 1; i++) {
    const x = transitions[i]?.type && transitions[i].type !== "none" ? transitions[i].duration : 0;
    cuts.push(f2(scenes[i + 1].start + x / 2, fps));
  }
  cuts.push(wantTotal);
  // clips are laid end to end; a segment a frame shorter than planned just moves the next cut
  const clips = [];
  let t = 0;
  scenes.forEach((s, i) => {
    const mediaF = Math.max(1, f2(s.duration, fps));
    const src = Math.min(Math.max(0, t - f2(s.start, fps)), mediaF - 1);   // where in the segment the visible part begins
    const duration = Math.max(1, Math.min(cuts[i + 1] - t, mediaF - src));
    clips.push({ id: s.id, name: s.title || s.id, file: s.file, start: t, duration, src, media: mediaF });
    t += duration;
  });
  const totalF = t;
  const trs = [];
  for (let i = 0; i < scenes.length - 1; i++) {
    const t = transitions[i];
    if (!t?.type || t.type === "none") continue;
    const want = f2(t.duration, fps);
    // handles: frames that exist beyond the visible part of each neighbour
    const tail = clips[i].media - (clips[i].src + clips[i].duration), head = clips[i + 1].src;
    const half = Math.min(Math.floor(want / 2), tail, head, Math.floor(clips[i].duration / 2), Math.floor(clips[i + 1].duration / 2));
    if (half >= 1) trs.push({ after: i, type: t.type, at: clips[i + 1].start, in: half, out: half });
  }
  // audio: whole frames, lanes so that overlapping clips never share a track
  const lanes = { narration: [], sfx: [], music: [] };
  for (const a of [...audio].sort((x, y) => x.at - y.at)) {
    const start = Math.min(f2(a.at, fps), totalF - 1), dur = Math.max(1, Math.min(Math.floor(a.duration * fps + 1e-6) || 1, totalF - start));
    const group = lanes[a.kind] || (lanes[a.kind] = []);
    let lane = group.find((l) => l.end <= start);
    if (!lane) group.push((lane = { end: 0, items: [] }));
    lane.items.push({ ...a, start, duration: dur });
    lane.end = start + dur;
  }
  const tracks = Object.entries(lanes).flatMap(([kind, ls]) => ls.map((l, i) => ({ kind, name: `${kind[0].toUpperCase()}${kind.slice(1)}${ls.length > 1 ? ` ${i + 1}` : ""}`, items: l.items })));
  const caps = [];
  for (const c of captions) {
    const start = Math.max(f2(c.start, fps), caps.length ? caps[caps.length - 1].start + caps[caps.length - 1].duration : 0);
    const end = Math.min(totalF, Math.max(start + 1, f2(c.end, fps)));
    if (end > start && c.text) caps.push({ text: c.text, lines: c.lines || [c.text], start, duration: end - start });
  }
  const marks = chapters.map((c) => ({ title: c.title, at: Math.min(totalF - 1, f2(c.start, fps)) }));
  return { fps, total: totalF, clips, transitions: trs, audio: tracks, captions: caps, chapters: marks };
}

// --- OpenTimelineIO ---------------------------------------------------------------------------
const rt = (frames, fps) => ({ OTIO_SCHEMA: "RationalTime.1", rate: fps, value: frames });
const range = (start, duration, fps) => ({ OTIO_SCHEMA: "TimeRange.1", start_time: rt(start, fps), duration: rt(duration, fps) });
const url = (f) => pathToFileURL(f).href;
const clip = (name, file, src, duration, mediaFrames, fps, metadata = {}) => ({
  OTIO_SCHEMA: "Clip.2", name, metadata, effects: [], markers: [], enabled: true, source_range: range(src, duration, fps),
  active_media_reference_key: "DEFAULT_MEDIA",
  media_references: { DEFAULT_MEDIA: file
    ? { OTIO_SCHEMA: "ExternalReference.1", name: path.basename(file), metadata: {}, available_range: range(0, mediaFrames, fps), available_image_bounds: null, target_url: url(file) }
    : { OTIO_SCHEMA: "MissingReference.1", name: "", metadata: {}, available_range: null, available_image_bounds: null } },
});
const gap = (duration, fps) => ({ OTIO_SCHEMA: "Gap.1", name: "", metadata: {}, effects: [], markers: [], enabled: true, source_range: range(0, duration, fps) });
const track = (name, kind, children, extra = {}) => ({ OTIO_SCHEMA: "Track.1", name, kind, metadata: {}, effects: [], markers: [], enabled: true, source_range: null, children, ...extra });
// items [{start, duration, node}] → children with gaps, padded to the timeline length
function withGaps(items, total, fps) {
  const out = [];
  let t = 0;
  for (const it of items) {
    if (it.start > t) out.push(gap(it.start - t, fps));
    out.push(it.node);
    t = it.start + it.duration;
  }
  if (t < total) out.push(gap(total - t, fps));
  return out;
}

export function toOTIO(L, { title = "demo", meta = {} } = {}) {
  const fps = L.fps;
  const video = [];
  L.clips.forEach((c, i) => {
    video.push(clip(c.name, c.file, c.src, c.duration, c.media, fps, { dvk: { scene: c.id } }));
    const t = L.transitions.find((x) => x.after === i);
    if (t) video.push({ OTIO_SCHEMA: "Transition.1", name: t.type, metadata: { dvk: { type: t.type } }, transition_type: "SMPTE_Dissolve",
      in_offset: rt(t.in, fps), out_offset: rt(t.out, fps) });
  });
  const audio = L.audio.map((tr) => track(tr.name, "Audio", withGaps(tr.items.map((a) => ({ start: a.start, duration: a.duration,
    node: clip(a.name, a.file, 0, a.duration, Math.max(a.duration, Math.floor(a.mediaDuration * fps) || a.duration), fps, { dvk: { kind: a.kind, ...(a.volume != null ? { volume: a.volume } : {}) } }) })), L.total, fps)));
  // OTIO has no subtitle item: captions ride on a disabled video track (clip name = text). Import the .srt for a real subtitle track.
  const caps = track("Captions", "Video", withGaps(L.captions.map((c) => ({ start: c.start, duration: c.duration,
    node: clip(c.text, null, 0, c.duration, c.duration, fps, { dvk: { caption: c.text, lines: c.lines } }) })), L.total, fps), { enabled: false });
  const marker = (m) => ({ OTIO_SCHEMA: "Marker.2", name: m.title, color: "GREEN", comment: "chapter", metadata: { dvk: { chapter: m.title } }, marked_range: range(m.at, 1, fps) });
  return {
    OTIO_SCHEMA: "Timeline.1", name: title, metadata: { dvk: meta }, global_start_time: rt(0, fps),
    tracks: { OTIO_SCHEMA: "Stack.1", name: "tracks", metadata: {}, effects: [], markers: L.chapters.map(marker), enabled: true, source_range: null,
      children: [track("Scenes", "Video", video), ...(L.captions.length ? [caps] : []), ...audio] },
  };
}

// --- FCPXML 1.9 (Final Cut Pro 10.4.9+, DaVinci Resolve) -----------------------------------------
const x = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const gcd = (a, b) => (b ? gcd(b, a % b) : a);

export function toFCPXML(L, { title = "demo", width = 1920, height = 1080, lang = "en" } = {}) {
  const fps = L.fps;
  const T = (frames) => { if (!frames) return "0s"; const g = gcd(frames, fps); return fps / g === 1 ? `${frames / g}s` : `${frames / g}/${fps / g}s`; };
  let rid = 1;
  const res = [`    <format id="r1" name="FFVideoFormat${height}p${fps}" frameDuration="${T(1)}" width="${width}" height="${height}" colorSpace="1-1-1 (Rec. 709)"/>`];
  const assets = new Map();
  const asset = (file, frames, video) => {
    if (assets.has(file)) return assets.get(file);
    const id = `r${++rid}`;
    res.push(`    <asset id="${id}" name="${x(path.basename(file, path.extname(file)))}" start="0s" duration="${T(frames)}" ` +
      (video ? `hasVideo="1" format="r1" videoSources="1"` : `hasAudio="1" audioSources="1" audioChannels="2" audioRate="48000"`) +
      `>\n      <media-rep kind="original-media" src="${x(url(file))}"/>\n    </asset>`);
    assets.set(file, id);
    return id;
  };
  let fx = null;
  const lines = [];
  const capRole = `iTT?captionFormat=ITT.${x(lang)}`;
  L.clips.forEach((c, i) => {
    const ref = asset(c.file, c.media, true);
    const end = c.start + c.duration;
    const inClip = (it) => it.start >= c.start && (it.start < end || i === L.clips.length - 1);
    const local = (frames) => T(c.src + frames - c.start);   // children are placed in the parent's source time
    const kids = [];
    let lane = 0;
    for (const tr of L.audio) {
      lane--;
      for (const a of tr.items.filter(inClip)) {
        const aref = asset(a.file, Math.max(a.duration, Math.floor(a.mediaDuration * fps) || a.duration), false);
        kids.push(`          <asset-clip ref="${aref}" lane="${lane}" name="${x(a.name)}" offset="${local(a.start)}" start="0s" duration="${T(a.duration)}" audioRole="${a.kind === "narration" ? "dialogue" : a.kind === "music" ? "music" : "effects"}"` +
          (a.volume != null && a.volume !== 1 ? `>\n            <adjust-volume amount="${(20 * Math.log10(Math.max(0.001, a.volume))).toFixed(1)}dB"/>\n          </asset-clip>` : "/>"));
      }
    }
    for (const cap of L.captions.filter(inClip)) {
      kids.push(`          <caption lane="1" name="${x(cap.text)}" offset="${local(cap.start)}" duration="${T(cap.duration)}" role="${capRole}">\n` +
        `            <text>${x(cap.lines.join("\n"))}</text>\n          </caption>`);
    }
    for (const m of L.chapters.filter((m) => m.at >= c.start && m.at < end)) {
      kids.push(`          <chapter-marker start="${local(m.at)}" duration="${T(1)}" value="${x(m.title)}" posterOffset="0s"/>`);
    }
    // order required by the DTD: connected clips and captions first, markers last (already in that order)
    lines.push(`        <asset-clip ref="${ref}" name="${x(c.name)}" offset="${T(c.start)}" start="${T(c.src)}" duration="${T(c.duration)}" format="r1" tcFormat="NDF"` +
      (kids.length ? `>\n${kids.join("\n")}\n        </asset-clip>` : "/>"));
    const t = L.transitions.find((t) => t.after === i);
    if (t) {
      if (!fx) { fx = `r${++rid}`; res.push(`    <effect id="${fx}" name="Cross Dissolve" uid="FxPlug:4731E73A-8DAC-4113-9A30-AE85B1761265"/>`); }
      lines.push(`        <transition name="Cross Dissolve" offset="${T(t.at - t.in)}" duration="${T(t.in + t.out)}">\n          <filter-video ref="${fx}" name="Cross Dissolve"/>\n        </transition>`);
    }
  });
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE fcpxml>
<fcpxml version="1.9">
  <resources>
${res.join("\n")}
  </resources>
  <library>
    <event name="${x(title)}">
      <project name="${x(title)}">
        <sequence format="r1" duration="${T(L.total)}" tcStart="0s" tcFormat="NDF" audioLayout="stereo" audioRate="48k">
          <spine>
${lines.map((l) => "    " + l.replace(/\n/g, "\n    ")).join("\n")}
          </spine>
        </sequence>
      </project>
    </event>
  </library>
</fcpxml>
`;
}

// Structural checks shared by the build and the tests (no external parser needed).
export function validateTimeline(L) {
  const problems = [];
  let t = 0;
  L.clips.forEach((c, i) => {
    if (c.start !== t) problems.push(`clip ${c.id} starts at frame ${c.start}, expected ${t}`);
    if (c.duration < 1) problems.push(`clip ${c.id} is empty`);
    if (c.src + c.duration > c.media) problems.push(`clip ${c.id} runs past its media (${c.src}+${c.duration} > ${c.media})`);
    t = c.start + c.duration;
    if (i === L.clips.length - 1 && t !== L.total) problems.push(`video ends at frame ${t}, timeline is ${L.total}`);
  });
  for (const tr of L.audio) {
    let e = 0;
    for (const a of tr.items) {
      if (a.start < e) problems.push(`${tr.name}: ${a.name} overlaps the previous clip`);
      if (a.start + a.duration > L.total) problems.push(`${tr.name}: ${a.name} runs past the end`);
      e = a.start + a.duration;
    }
  }
  let e = 0;
  for (const c of L.captions) { if (c.start < e) problems.push(`caption "${c.text.slice(0, 20)}" overlaps`); e = c.start + c.duration; }
  return problems;
}

const linkOrCopy = (src, dst) => {
  fs.rmSync(dst, { force: true });
  try { fs.linkSync(src, dst); } catch { fs.copyFileSync(src, dst); }
};

/**
 * Writes <dir>/timeline/<name>.otio + .fcpxml and collects the media they point at in
 * <dir>/timeline/media/ (hard links where possible), so the folder can be moved as one piece.
 */
export function exportTimeline({ dir, name, title, lang, size, fps, total, scenes, transitions, audio, captions, chapters, formats = { otio: true, fcpxml: true }, meta }) {
  const out = path.join(dir, "timeline"), media = path.join(out, "media");
  fs.rmSync(out, { recursive: true, force: true });
  fs.mkdirSync(media, { recursive: true });
  const place = (file, as) => { const dst = path.join(media, as); linkOrCopy(file, dst); return dst; };
  const sc = scenes.map((s, i) => ({ ...s, file: place(s.file, `${String(i + 1).padStart(2, "0")}-${s.id}.mp4`) }));
  const count = {};
  const au = audio.map((a) => {
    const n = (count[a.kind] = (count[a.kind] || 0) + 1);
    const base = a.kind === "narration" ? `narration-${String(n).padStart(3, "0")}${a.scene ? `-${a.scene}` : ""}` : a.kind === "music" ? "music" : `sfx-${a.name}`;
    return { ...a, file: place(a.file, base + path.extname(a.file)) };
  });
  const L = layoutTimeline({ scenes: sc, transitions, audio: au, captions, chapters, fps, total });
  const problems = validateTimeline(L);
  if (problems.length) throw new Error(`timeline export: ${problems.join("; ")}`);
  const files = {};
  if (formats.otio !== false) { files.otio = path.join(out, `${name}.otio`); fs.writeFileSync(files.otio, JSON.stringify(toOTIO(L, { title, meta }), null, 2)); }
  if (formats.fcpxml !== false) { files.fcpxml = path.join(out, `${name}.fcpxml`); fs.writeFileSync(files.fcpxml, toFCPXML(L, { title, width: size.w, height: size.h, lang })); }
  return { files, layout: L };
}
