// Narration audio for a set of lines: the user's recorded voice where there is one, TTS for the rest.
import fs from "node:fs";
import path from "node:path";
import { buildCues } from "./timing.mjs";
import { synthAll } from "./tts/index.mjs";
import { cachePath, firstLine } from "./util.mjs";
import { atRate, lineKey } from "./voice.mjs";

/**
 * Lines spoken by the user (voice: recorded) come from their recording; the rest is synthesized.
 * One synthAll call covers every TTS line, so a fallback voice applies to the whole video.
 * @param {object} sb normalized storyboard
 * @param {{scene: object, line: {text: string, say: string}}[]} pairs
 * @param {Map<string, object>|null} recorded lines found in the user's recording (voice.prepareRecorded)
 * @param {object} [opts] passed to synthAll (onFallback, …)
 * @returns {Promise<{results: {wav: string, duration: number, words?: object[]}[], voice: object, recorded: number, synthesized: number}>}
 */
export async function speak(sb, pairs, recorded, opts = {}) {
  const res = new Array(pairs.length), tts = [];
  for (let i = 0; i < pairs.length; i++) {
    const hit = recorded?.get(lineKey(pairs[i].scene.id, pairs[i].line.text));
    if (hit) res[i] = await atRate(hit, sb.voice.planRate ?? 1);
    else tts.push(i);
  }
  let voice = sb.voice;
  if (tts.length) {
    const r = await synthAll(tts.map((i) => pairs[i].line.say), sb.voice, cachePath(sb.baseDir, "tts"), opts);
    tts.forEach((i, k) => { res[i] = r.results[k]; });
    voice = r.voice;
  }
  return { results: res, voice, recorded: pairs.length - tts.length, synthesized: tts.length };
}

/**
 * Synthesize the chosen lines (at the planned rate) and lay out cues per scene. Writes work/narration.json.
 * @returns {Promise<{narr: Record<string, {audio: number, cues: object[]}>, voice: object}>} narr is keyed by scene id
 */
export async function narrate(sb, scenes, log, work, recorded) {
  const pairs = scenes.flatMap((s) => s.lines.map((line) => ({ scene: s, line })));
  const own = recorded ? pairs.filter((p) => recorded.has(lineKey(p.scene.id, p.line.text))).length : 0;
  log(`2/6 narration: ${pairs.length} lines${own ? `, ${own} in your recorded voice${own < pairs.length ? `, ${pairs.length - own}` : ""}` : ""}${own < pairs.length ? ` via ${sb.voice.backend} (${sb.voice.voice}${sb.voice.rate !== 1 ? `, rate ×${sb.voice.rate.toFixed(2)}` : ""})` : ""}`);
  const { results, voice } = await speak(sb, pairs, recorded, {
    onFallback: (e, fb) => log(`   ! ${sb.voice.backend} failed (${firstLine(e)}); falling back to ${fb.backend} (${fb.voice})`),
  });
  if (voice.backend === "mock" && own < pairs.length) log("   ! narration is a silent placeholder (mock TTS): timing and captions are estimated");
  let k = 0;
  const narr = {};
  for (const s of scenes) {
    const r = results.slice(k, k + s.lines.length); k += s.lines.length;
    const { cues, audio } = buildCues(r.map((x) => x.duration), { lead: s.lead ?? sb.timing.lead, gap: s.gap ?? sb.timing.gap });
    narr[s.id] = { audio, cues: cues.map((c, i) => ({ ...c, text: s.lines[i].caption, said: s.lines[i].say, wav: r[i].wav, words: r[i].words })) };
  }
  fs.writeFileSync(path.join(work, "narration.json"), JSON.stringify({ voice, narr }, null, 2));
  return { narr, voice: { ...voice, recordedLines: own, ttsLines: pairs.length - own } };
}
