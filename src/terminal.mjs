// Terminal scenes: what each step prints, captured before recording.
import { sh } from "./util.mjs";

// Terminal steps with `run: true` execute for real (before recording) so the video shows true output.
export function captureTerminal(scene, sb) {
  const mask = [...(sb.mask || []), ...(scene.mask || [])].map((m) => new RegExp(m, "g"));
  return scene.steps.map((st) => {
    let out = st.output ?? "";
    if (st.run && st.cmd) {
      try {
        out = sh("sh", ["-c", st.exec || st.cmd], { cwd: st.cwd || sb.baseDir, env: { ...process.env, ...(st.env || {}), FORCE_COLOR: "0", NO_COLOR: "1" } });
      } catch (e) {
        if (!st.allowFail) throw new Error(`terminal step failed: ${st.cmd}\n${e.message}`);
        out = e.message.split("\n").slice(1).join("\n");
      }
    }
    out = String(out).replace(/\x1b\[[0-9;]*[A-Za-z]/g, "").replace(/\s+$/, "");
    for (const re of mask) out = out.replace(re, "••••••");
    let lines = out ? out.split("\n") : [];
    if (st.maxLines && lines.length > st.maxLines) lines = [...lines.slice(0, st.maxLines), "…"];
    return { ...st, lines };
  });
}
