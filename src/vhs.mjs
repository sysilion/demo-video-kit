// Real terminal scenes through charmbracelet/vhs (brew install vhs): a tape is generated from
// the storyboard's steps, rendered by a real shell in a real terminal emulator, and composited
// like a video clip. Default is "replay": commands are typed for real, and each prints the output
// captured (and masked) during prepare, so the result is deterministic and secret-free.
// `vhs: {live: true}` runs the commands themselves instead.
import fs from "node:fs";
import path from "node:path";
import { has, mkdirp, probeDuration, run } from "./util.mjs";

export const hasVhs = () => !!has("vhs");

const THEME = { dark: "Catppuccin Mocha", light: "Catppuccin Latte", midnight: "TokyoNight", sunset: "GruvboxDark" };
const BG = { dark: "#0e0d12", light: "#f7f6f2", midnight: "#070b18", sunset: "#1a0f14" };

// Pick a VHS string quote that does not occur in the text.
export function q(text) {
  const t = String(text);
  for (const c of ['"', "'", "`"]) if (!t.includes(c)) return c + t + c;
  throw new Error(`vhs: cannot quote ${JSON.stringify(t)} (contains ", ' and \`)`);
}
const shq = (s) => `'${String(s).replace(/'/g, `'\\''`)}'`;
const ident = (w) => /^[A-Za-z_][\w-]*$/.test(w);

/**
 * @param steps terminal steps with captured `lines`
 * @returns {{tape: string, estimate: number}}
 */
export function buildTape(scene, steps, { out, dataDir, width = 1920, height = 1080, fps = 30, preset = "dark", audio = 0, hold = 0.6,
  cueStarts = [], live = false, env = {}, cwd, fontSize, typingMs } = {}) {
  const v = typeof scene.vhs === "object" ? scene.vhs : {};
  const typing = typingMs ?? v.typingSpeed ?? scene.typeDelay ?? 45;
  const L = [];
  L.push(`Output ${q(out)}`, `Set Shell "bash"`, `Set FontSize ${fontSize ?? v.fontSize ?? Math.round(Math.min(width, height) / 36)}`,
    `Set Width ${width}`, `Set Height ${height}`, `Set Framerate ${fps}`, `Set Padding ${v.padding ?? 36}`,
    `Set Margin ${v.margin ?? Math.round(Math.min(width, height) * 0.065)}`, `Set MarginFill ${q(v.background ?? BG[preset] ?? BG.dark)}`,
    `Set BorderRadius 16`, `Set WindowBar Colorful`, `Set Theme ${q(v.theme ?? THEME[preset] ?? THEME.dark)}`,
    `Set TypingSpeed ${typing}ms`, `Set CursorBlink false`);
  if (v.fontFamily) L.push(`Set FontFamily ${q(v.fontFamily)}`);
  // hidden setup: prompt, cwd, env, replay functions
  L.push("Hide");
  const prompt = (scene.prompt || "~/demo $").replace(/\s*$/, " ");
  const pre = [`export PS1=${shq(prompt)}`, "export PROMPT_COMMAND=", "export BASH_SILENCE_DEPRECATION_WARNING=1"];
  if (cwd) pre.push(`cd ${shq(cwd)}`);
  for (const [k, val] of Object.entries(env)) pre.push(`export ${k}=${shq(val)}`);
  const words = new Map();
  steps.forEach((st, i) => {
    if (!st.cmd) return;
    const w = st.cmd.trim().split(/\s+/)[0];
    const file = path.join(dataDir, `step-${i}.txt`);
    fs.writeFileSync(file, (st.lines || []).join("\n") + ((st.lines || []).length ? "\n" : ""));
    if (!live && ident(w)) {
      if (!words.has(w)) words.set(w, []);
      words.get(w).push(file);
    } else if (live && st.exec && st.exec !== st.cmd && ident(w)) {
      if (!words.has(w)) words.set(w, []);
      words.get(w).push({ exec: st.exec });
    }
  });
  for (const [w, list] of words) {
    // each call of `w` plays the next recorded output (replay) or runs the next exec (live)
    const arr = list.map((x) => (typeof x === "string" ? shq(x) : shq(x.exec))).join(" ");
    const lineDelay = 0.03;
    const body = live
      ? `__${w.replace(/-/g, "_")}_n=$((__${w.replace(/-/g, "_")}_n+1)); a=(${arr}); eval "\${a[$((__${w.replace(/-/g, "_")}_n-1))]}"`
      : `__${w.replace(/-/g, "_")}_n=$((__${w.replace(/-/g, "_")}_n+1)); a=(${arr}); while IFS= read -r l; do printf '%s\\n' "$l"; sleep ${lineDelay}; done < "\${a[$((__${w.replace(/-/g, "_")}_n-1))]}"`;
    pre.push(`${w}() { ${body}; }`);
  }
  const setupFile = path.join(dataDir, "setup.sh");
  fs.writeFileSync(setupFile, pre.join("\n") + "\n");
  L.push(`Type ${q(`source ${setupFile} && clear`)}`, "Enter", "Sleep 300ms", "Show");
  // visible part, with an estimate of elapsed time to honour cue: and fill the narration
  let t = 0;
  steps.forEach((st) => {
    const cue = st.cue != null ? cueStarts[st.cue] : null;
    if (cue != null && cue > t) { L.push(`Sleep ${Math.round((cue - t) * 1000)}ms`); t = cue; }
    if (st.cmd) {
      const typed = (live && st.cmdRaw) || st.cmd;   // a live shell runs what is typed: it expands ${VAR} itself
      L.push(`Type ${q(typed)}`, "Sleep 350ms", "Enter");
      t += typed.length * typing / 1000 + 0.35;
    }
    const n = (st.lines || []).length;
    const wait = (live ? (st.wait ?? 1.5) : n * 0.035 + 0.2) + (st.pause ?? 600) / 1000;
    L.push(`Sleep ${Math.round(wait * 1000)}ms`);
    t += wait;
  });
  const tail = Math.max(0.5, audio + hold - t);
  L.push(`Sleep ${Math.round(tail * 1000)}ms`);
  return { tape: L.join("\n") + "\n", estimate: t + tail };
}

export async function renderVhs(scene, steps, sb, { dir, audio, cueStarts, preset }) {
  mkdirp(dir);
  const out = path.join(dir, `${scene.id}.mp4`);
  const v = typeof scene.vhs === "object" ? scene.vhs : {};
  const cwd = v.cwd ? path.resolve(sb.baseDir, v.cwd) : steps.find((s) => s.cwd)?.cwd || sb.baseDir;
  const env = Object.assign({}, ...steps.map((s) => s.env || {}));
  const { tape } = buildTape(scene, steps, { out, dataDir: dir, width: sb.video.width, height: sb.video.height, fps: sb.video.fps,
    preset, audio, hold: scene.hold ?? sb.timing.hold, cueStarts, live: !!v.live, env, cwd });
  const tapeFile = path.join(dir, `${scene.id}.tape`);
  fs.writeFileSync(tapeFile, tape);
  await run("vhs", [tapeFile], { cwd: dir });
  return { file: out, duration: probeDuration(out), tape: tapeFile };
}
