// What a recording runs against: the static file server for `serve:`, and the services, seeds and
// teardown of `setup:` / `server:`.
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { runSetup } from "./setup.mjs";

const MIME = { ".html": "text/html; charset=utf-8", ".css": "text/css", ".js": "text/javascript", ".json": "application/json",
  ".png": "image/png", ".jpg": "image/jpeg", ".svg": "image/svg+xml", ".webp": "image/webp", ".woff2": "font/woff2", ".ico": "image/x-icon" };

/**
 * Static file server for `serve: ./site` → {{base}} in URLs. Binds to 127.0.0.1 on a free port.
 * @param {string} dir
 * @returns {Promise<{url: string, close: () => void}>}
 */
export function serveStatic(dir) {
  const root = path.resolve(dir);
  return new Promise((resolve) => {
    const srv = http.createServer((req, res) => {
      let p;
      try { p = decodeURIComponent(new URL(req.url, "http://x").pathname); } catch { res.writeHead(400).end(); return; }
      let f = path.join(root, p);
      // inside the served folder only ("site-private" also starts with "site": compare whole path segments)
      if (f !== root && !f.startsWith(root + path.sep)) { res.writeHead(403).end(); return; }
      if (fs.existsSync(f) && fs.statSync(f).isDirectory()) f = path.join(f, "index.html");
      if (!fs.existsSync(f)) { res.writeHead(404).end("not found"); return; }
      res.writeHead(200, { "content-type": MIME[path.extname(f)] || "application/octet-stream" });
      fs.createReadStream(f).pipe(res);
    });
    srv.listen(0, "127.0.0.1", () => resolve({ url: `http://127.0.0.1:${srv.address().port}`, close: () => srv.close() }));
  });
}

/**
 * setup: steps (services, seeds) + legacy `server:` + static `serve:`.
 * @param {object} sb normalized storyboard
 * @param {(line: string) => void} log
 * @returns {Promise<{resolveUrl: (u: string) => string, base: string|undefined, close: () => Promise<void>}>}
 *   resolveUrl fills {{base}} and makes root-relative URLs absolute; close runs teardown and stops the servers
 */
export async function startServers(sb, log) {
  const closers = [];
  let base = sb.baseUrl;
  if (sb.serve) {
    const s = await serveStatic(sb.serve);
    closers.push(s.close);
    base = base || s.url;
    log(`   serving ${path.relative(process.cwd(), sb.serve) || "."} at ${s.url}`);
  }
  const steps = [...(sb.server?.command ? [{ kind: "start", start: sb.server.command, cwd: sb.server.cwd, env: sb.server.env,
    wait: sb.server.ready || sb.server.url, timeout: sb.server.timeout, name: "server" }] : []), ...(sb.setup || [])];
  if (steps.length || sb.teardown?.length) {
    try {
      const st = await runSetup(steps, sb.teardown, { cwd: sb.baseDir, env: sb.env, log });
      closers.push(st.close);
    } catch (e) { for (const c of closers) await c(); throw e; }
  }
  if (sb.server?.url) base = base || sb.server.url;
  const resolveUrl = (u) => String(u).replaceAll("{{base}}", base || "").replace(/^\/(?!\/)/, base ? base + "/" : "/");
  return { resolveUrl, base, close: async () => { for (const c of closers.reverse()) await c(); } };
}
