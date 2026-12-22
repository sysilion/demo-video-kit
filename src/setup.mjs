// Seed / setup stage: commands, background services with health checks, HTTP seed calls,
// and teardown, so every build starts from identical app state.
//
//   setup:
//     - run: node make_media.mjs ./media     # one-shot; must succeed
//       creates: ./media/vod.mp4             # skipped when this path exists
//     - start: python demo_server.py --port 8765
//       name: api
//       wait: http://127.0.0.1:8765/health   # health check (GET → 2xx), polled
//       timeout: 60
//       log: ./out/api.log
//     - http: { method: POST, url: http://127.0.0.1:8765/seed, json: {...}, expect: 200 }
//     - wait: http://127.0.0.1:5174/
//   teardown:
//     - run: rm -rf ./tmp
import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import { closeOnExit, interrupted } from "./lifecycle.mjs";
import { firstLine, run, sleep } from "./util.mjs";

export const STEP_KINDS = ["run", "start", "http", "wait", "sleep"];

export function normalizeSteps(list, where, resolve) {
  if (list == null) return [];
  if (!Array.isArray(list)) throw new Error(`${where} must be a list`);
  return list.map((st, i) => {
    if (typeof st === "string") st = { run: st };
    // run/start/http are the action; `wait` is an action alone or a health check on `start`
    const main = ["run", "start", "http"].filter((k) => k in st);
    const kinds = main.length ? main : ["wait", "sleep"].filter((k) => k in st);
    if (kinds.length !== 1) throw new Error(`${where} step #${i + 1}: needs exactly one of ${STEP_KINDS.join(", ")}`);
    const out = { ...st, kind: kinds[0] };
    if (st.cwd) out.cwd = resolve(st.cwd);
    if (st.creates) out.creates = resolve(st.creates);
    if (st.log) out.log = resolve(st.log);
    return out;
  });
}

export async function waitHttp(url, { timeout = 60, proc } = {}) {
  const end = Date.now() + timeout * 1000;
  let last = "";
  while (Date.now() < end) {
    if (proc && proc.exitCode != null) throw new Error(`process exited (code ${proc.exitCode}) before ${url} was ready`);
    try {
      const r = await fetch(url, { signal: AbortSignal.timeout(3000) });
      if (r.ok) return;
      last = `HTTP ${r.status}`;
    } catch (e) { last = e.cause?.code || e.message; }
    await sleep(250);
  }
  throw new Error(`timed out after ${timeout}s waiting for ${url} (${last})`);
}

/**
 * Runs setup steps. Returns { close } which kills started services and runs teardown. close runs once;
 * a stop signal (Ctrl+C) runs it too, also while the steps are still going.
 */
export async function runSetup(steps, teardown, { cwd, env = {}, log = console.log } = {}) {
  const procs = [];   // services, and the command that is running right now: each leads its own process group
  const baseEnv = { ...process.env, ...env };
  const close = closeOnExit(async () => {
    const stopped = [...procs].reverse();
    for (const p of stopped) {
      try { process.kill(-p.pid, "SIGTERM"); } catch {}
    }
    await sleep(stopped.length ? 300 : 0);
    for (const p of stopped) { try { process.kill(-p.pid, "SIGKILL"); } catch {} }
    for (const st of teardown || []) {
      try { await exec(st); } catch (e) { log(`   ! teardown: ${firstLine(e)}`); }
    }
  });
  const exec = async (st) => {
    const stEnv = { ...baseEnv, ...(st.env || {}) };
    const dir = st.cwd || cwd;
    switch (st.kind) {
      case "run": {
        if (st.creates && fs.existsSync(st.creates)) { log(`   setup: skip (exists) ${st.run}`); return; }
        log(`   setup: ${st.name || st.run}`);
        let child;
        try { await run("sh", ["-c", st.run], { cwd: dir, env: stEnv, detached: true, onSpawn: (p) => procs.push(child = p) }); }
        finally { procs.splice(procs.indexOf(child), 1); }
        return;
      }
      case "start": {
        log(`   setup: start ${st.name || st.start}`);
        const out = st.log ? fs.openSync((fs.mkdirSync(path.dirname(st.log), { recursive: true }), st.log), "w") : "ignore";
        const p = spawn("sh", ["-c", st.start], { cwd: dir, env: stEnv, stdio: ["ignore", out, out], detached: true });
        procs.push(p);
        if (st.wait) await waitHttp(st.wait, { timeout: st.timeout ?? 60, proc: p });
        return;
      }
      case "wait": await waitHttp(st.wait, { timeout: st.timeout ?? 60 }); return;
      case "sleep": await sleep(st.sleep * 1000); return;
      case "http": {
        const h = typeof st.http === "string" ? { url: st.http } : st.http;
        const init = { method: h.method || (h.json || h.body ? "POST" : "GET"), headers: { ...(h.headers || {}) } };
        if (h.json !== undefined) { init.body = JSON.stringify(h.json); init.headers["content-type"] ||= "application/json"; }
        else if (h.body !== undefined) init.body = String(h.body);
        log(`   setup: ${init.method} ${h.url}`);
        const r = await fetch(h.url, { ...init, signal: AbortSignal.timeout((h.timeout ?? 30) * 1000) });
        const want = h.expect ?? "2xx";
        const ok = want === "2xx" ? r.ok : [].concat(want).includes(r.status);
        if (!ok) throw new Error(`${init.method} ${h.url} → HTTP ${r.status} (expected ${want})`);
        return;
      }
    }
  };
  try {
    for (const st of steps) {
      if (interrupted()) throw new Error("interrupted");
      await exec(st);
    }
  } catch (e) {
    await close();
    throw new Error(`setup failed: ${e.message}`);
  }
  return { close };
}
