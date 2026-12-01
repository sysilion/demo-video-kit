// `dvk publish --youtube | --x`: title, description, tags and chapters from the storyboard and the
// build, then an upload through the YouTube Data API (OAuth device flow) or the X API.
// Safety first: the summary is ALWAYS shown, nothing is uploaded without `--yes` or a typed
// confirmation, YouTube privacy defaults to private, and --dry-run never touches the network.
// Tokens live in ~/.config/dvk (mode 0600). X is only used when its API credentials are configured.
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import readline from "node:readline";
import { fmtClock } from "./util.mjs";

export class PublishError extends Error {}
export const PRIVACY = ["private", "unlisted", "public"];
const cfgDir = (home = os.homedir()) => path.join(process.env.XDG_CONFIG_HOME || path.join(home, ".config"), "dvk");

// --- metadata -------------------------------------------------------------------------------
// "00:00 Intro" lines → [{start, title}]
export function parseChapters(text) {
  return String(text || "").split("\n").map((l) => /^\s*(?:(\d+):)?(\d{1,2}):(\d{2})\s+(.+?)\s*$/.exec(l)).filter(Boolean)
    .map((m) => ({ start: (+m[1] || 0) * 3600 + +m[2] * 60 + +m[3], title: m[4] }));
}
// YouTube shows chapters only when there are at least three, the first at 0:00, each 10 s or longer.
export function youtubeChapters(chs, total) {
  if (chs.length < 3 || chs[0].start !== 0) return [];
  for (let i = 0; i < chs.length; i++) if ((chs[i + 1]?.start ?? total) - chs[i].start < 10) return [];
  return chs;
}
const clip = (s, n) => { const a = [...String(s)]; return a.length <= n ? String(s) : a.slice(0, n - 1).join("").trimEnd() + "…"; };
const plain = (s) => String(s || "").replace(/\*\*?|__?|`/g, "").replace(/\s+/g, " ").trim();

export function buildMetadata(sb, { report, chaptersText = "", overrides = {} } = {}) {
  const p = { ...(sb.publish || {}), ...overrides };
  const total = report?.total ?? 0;
  const chapters = parseChapters(chaptersText);
  const lines = sb.scenes.flatMap((s) => s.lines.map((l) => l.text));
  const first = sb.scenes[0];
  const hook = plain(p.summary || first?.subtitle || lines.slice(0, 2).join(" "));
  const title = clip(plain(p.title || sb.title), 100);
  const yt = youtubeChapters(chapters, total);
  const stop = new Set(["the", "and", "for", "with", "that", "this", "your", "you", "from", "into", "are", "its", "it's", "a", "an", "of", "to", "in", "on", "is"]);
  const auto = [...new Set([...plain(sb.title).split(/\s+/), ...chapters.flatMap((c) => c.title.split(/\s+/)), "demo", sb.style === "tutorial" ? "tutorial" : "product demo"]
    .map((w) => w.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, "")).filter((w) => [...w].length >= 2 && !stop.has(w.toLowerCase())))];
  let tags = (p.tags || auto).map(String);
  while (tags.join(",").length > 480) tags = tags.slice(0, -1);   // YouTube: 500 characters over all tags
  const hashtags = tags.filter((t) => /^[\p{L}\p{N}]+$/u.test(t)).slice(0, 3).map((t) => `#${t}`);
  const description = clip(p.description || [hook, lines.length > 2 ? plain(lines.slice(2, 5).join(" ")) : "", p.link || "",
    yt.length ? yt.map((c) => `${fmtClock(c.start)} ${c.title}`).join("\n") : "", hashtags.join(" ")].filter(Boolean).join("\n\n"), 4900);
  const files = report?.files || {};
  const video = files["16x9"] || Object.values(files).find((f) => String(f).endsWith(".mp4")) || null;
  const xText = clip(p.x?.text || [title === hook ? title : `${title}: ${hook}`, p.link || ""].filter(Boolean).join(" "), 280);
  return { title, description, tags, chapters: yt, allChapters: chapters, language: sb.lang, duration: total, video, thumbnail: files.thumbnail || null, captions: files.srt || null,
    privacy: PRIVACY.includes(p.privacy) ? p.privacy : "private", categoryId: String(p.youtube?.categoryId ?? p.categoryId ?? "28"), madeForKids: !!p.madeForKids, x: { text: xText, video: p.x?.video || video } };
}

export function summary(meta, targets, { dryRun = false } = {}) {
  const out = [`publish${dryRun ? " (dry run: nothing will be uploaded)" : ""}`, `  video        ${meta.video || "(no build found)"}  ${meta.duration ? `(${fmtClock(meta.duration)})` : ""}`];
  if (targets.youtube) out.push("  YouTube", `    title      ${meta.title}`, `    privacy    ${meta.privacy}${meta.privacy === "private" ? "  (the default; --privacy unlisted|public to change)" : ""}`,
    `    tags       ${meta.tags.join(", ")}`, `    chapters   ${meta.chapters.length ? meta.chapters.map((c) => `${fmtClock(c.start)} ${c.title}`).join(" · ") : `none (YouTube needs 3+ chapters of 10s+; this build has ${meta.allChapters.length})`}`,
    `    thumbnail  ${meta.thumbnail || "none"}`, "    description", ...meta.description.split("\n").map((l) => `      ${l}`));
  if (targets.x) out.push("  X", `    post       ${meta.x.text}`, `    video      ${meta.x.video || "(none)"}${meta.duration > 140 ? "  ! longer than X's 2:20 limit" : ""}`);
  return out.join("\n");
}

// --yes, or a typed "yes" at an interactive prompt. Anything else (including a non-interactive shell) means no.
export async function confirm({ yes = false, input = process.stdin, output = process.stdout, question = "Upload now? Type yes to continue: " } = {}) {
  if (yes) return true;
  if (!input.isTTY) return false;
  const rl = readline.createInterface({ input, output });
  try { const a = await new Promise((res) => rl.question(question, res)); return /^(y|yes)$/i.test(String(a).trim()); } finally { rl.close(); }
}

// --- YouTube --------------------------------------------------------------------------------
const GOOGLE = { device: "https://oauth2.googleapis.com/device/code", token: "https://oauth2.googleapis.com/token",
  upload: "https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status", thumb: "https://www.googleapis.com/upload/youtube/v3/thumbnails/set" };
export const YT_SCOPE = "https://www.googleapis.com/auth/youtube";   // a scope the device flow accepts; override with DVK_YOUTUBE_SCOPE

export function youtubeClient({ env = process.env, dir = cfgDir() } = {}) {
  if (env.DVK_YOUTUBE_CLIENT_ID && env.DVK_YOUTUBE_CLIENT_SECRET) return { id: env.DVK_YOUTUBE_CLIENT_ID, secret: env.DVK_YOUTUBE_CLIENT_SECRET };
  try { const j = JSON.parse(fs.readFileSync(path.join(dir, "youtube-client.json"), "utf8")); const c = j.installed || j.web || j; if (c.client_id && c.client_secret) return { id: c.client_id, secret: c.client_secret }; } catch {}
  return null;
}
const form = (o) => new URLSearchParams(o).toString();
const post = (fetchImpl, url, body) => fetchImpl(url, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: form(body) });
function saveToken(file, t) {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  fs.writeFileSync(file, JSON.stringify(t, null, 2), { mode: 0o600 });
  fs.chmodSync(file, 0o600);
}

/** An access token: the stored one (refreshed when needed), or a new one through the device flow. */
export async function youtubeToken({ client, dir = cfgDir(), fetchImpl = fetch, log = console.log, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), now = Date.now, scope = process.env.DVK_YOUTUBE_SCOPE || YT_SCOPE } = {}) {
  if (!client) throw new PublishError("YouTube upload needs an OAuth client of type \"TVs and Limited Input devices\" from the Google Cloud console (free): set DVK_YOUTUBE_CLIENT_ID and DVK_YOUTUBE_CLIENT_SECRET, or save it as ~/.config/dvk/youtube-client.json");
  const file = path.join(dir, "youtube-token.json");
  let tok = null;
  try { tok = JSON.parse(fs.readFileSync(file, "utf8")); } catch {}
  if (tok?.access_token && tok.expires_at > now() + 60000) return tok.access_token;
  if (tok?.refresh_token) {
    const r = await post(fetchImpl, GOOGLE.token, { client_id: client.id, client_secret: client.secret, refresh_token: tok.refresh_token, grant_type: "refresh_token" });
    if (r.ok) { const j = await r.json(); tok = { ...tok, access_token: j.access_token, expires_at: now() + (j.expires_in || 3600) * 1000 }; saveToken(file, tok); return tok.access_token; }
  }
  const d = await post(fetchImpl, GOOGLE.device, { client_id: client.id, scope });
  if (!d.ok) throw new PublishError(`Google refused the device code request (HTTP ${d.status}): check the client id and that it is a "TVs and Limited Input devices" client`);
  const dev = await d.json();
  log(`\nTo let dvk upload to your YouTube channel, open\n  ${dev.verification_url || dev.verification_uri}\nand enter the code  ${dev.user_code}\n(waiting…)`);
  let wait = (dev.interval || 5) * 1000;
  for (const until = now() + (dev.expires_in || 1800) * 1000; now() < until;) {
    await sleep(wait);
    const r = await post(fetchImpl, GOOGLE.token, { client_id: client.id, client_secret: client.secret, device_code: dev.device_code, grant_type: "urn:ietf:params:oauth:grant-type:device_code" });
    const j = await r.json();
    if (j.access_token) { tok = { access_token: j.access_token, refresh_token: j.refresh_token, expires_at: now() + (j.expires_in || 3600) * 1000, scope: j.scope }; saveToken(file, tok); log(`authorised; token saved to ${file}`); return tok.access_token; }
    if (j.error === "slow_down") wait += 5000;
    else if (j.error !== "authorization_pending") throw new PublishError(`YouTube authorisation failed: ${j.error_description || j.error || `HTTP ${r.status}`}`);
  }
  throw new PublishError("YouTube authorisation timed out: the code was not entered in time");
}

export function youtubeBody(meta) {
  return { snippet: { title: meta.title, description: meta.description, tags: meta.tags, categoryId: meta.categoryId, defaultLanguage: meta.language, defaultAudioLanguage: meta.language },
    status: { privacyStatus: meta.privacy, selfDeclaredMadeForKids: meta.madeForKids } };
}

export async function youtubeUpload(meta, { token, fetchImpl = fetch, log = console.log } = {}) {
  const size = fs.statSync(meta.video).size;
  const init = await fetchImpl(GOOGLE.upload, { method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json; charset=UTF-8", "x-upload-content-type": "video/mp4", "x-upload-content-length": String(size) },
    body: JSON.stringify(youtubeBody(meta)) });
  if (!init.ok) throw new PublishError(`YouTube refused the upload (HTTP ${init.status}): ${(await init.text()).slice(0, 300)}`);
  const loc = init.headers.get("location");
  if (!loc) throw new PublishError("YouTube did not return an upload URL");
  const up = await fetchImpl(loc, { method: "PUT", headers: { "content-type": "video/mp4", "content-length": String(size) }, body: await fs.openAsBlob(meta.video), duplex: "half" });
  if (!up.ok) throw new PublishError(`YouTube upload failed (HTTP ${up.status}): ${(await up.text()).slice(0, 300)}`);
  const video = await up.json();
  const out = { id: video.id, url: `https://youtu.be/${video.id}`, privacy: video.status?.privacyStatus ?? meta.privacy, thumbnail: false };
  if (meta.thumbnail && fs.existsSync(meta.thumbnail)) {   // needs a verified channel: failing here does not undo the upload
    try { const t = await fetchImpl(`${GOOGLE.thumb}?videoId=${encodeURIComponent(video.id)}`, { method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "image/png" }, body: await fs.openAsBlob(meta.thumbnail), duplex: "half" });
      out.thumbnail = t.ok; if (!t.ok) log(`  ! thumbnail not set (HTTP ${t.status}; custom thumbnails need a verified channel)`); } catch (e) { log(`  ! thumbnail not set (${e.message})`); }
  }
  return out;
}

// --- X (OAuth 1.0a user context) ---------------------------------------------------------------
const pct = (s) => encodeURIComponent(String(s)).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
export function oauth1Header(method, url, params, creds, { nonce = crypto.randomBytes(16).toString("hex"), timestamp = Math.floor(Date.now() / 1000) } = {}) {
  const u = new URL(url);
  const oauth = { oauth_consumer_key: creds.key, oauth_nonce: nonce, oauth_signature_method: "HMAC-SHA1", oauth_timestamp: String(timestamp), oauth_token: creds.token, oauth_version: "1.0" };
  const all = [...Object.entries(oauth), ...Object.entries(params || {}), ...u.searchParams.entries()].map(([k, v]) => [pct(k), pct(v)]).sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : a[1] < b[1] ? -1 : 1));
  const base = [method.toUpperCase(), pct(u.origin + u.pathname), pct(all.map(([k, v]) => `${k}=${v}`).join("&"))].join("&");
  const sig = crypto.createHmac("sha1", `${pct(creds.secret)}&${pct(creds.tokenSecret)}`).update(base).digest("base64");
  return "OAuth " + Object.entries({ ...oauth, oauth_signature: sig }).sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, v]) => `${pct(k)}="${pct(v)}"`).join(", ");
}

export function xCredentials({ env = process.env, dir = cfgDir() } = {}) {
  let j = {};
  try { j = JSON.parse(fs.readFileSync(path.join(dir, "x.json"), "utf8")); } catch {}
  const c = { key: env.X_API_KEY || j.api_key, secret: env.X_API_SECRET || j.api_secret, token: env.X_ACCESS_TOKEN || j.access_token, tokenSecret: env.X_ACCESS_SECRET || j.access_secret };
  return c.key && c.secret && c.token && c.tokenSecret ? c : null;
}

const X = { upload: "https://upload.twitter.com/1.1/media/upload.json", tweet: "https://api.twitter.com/2/tweets" };
export async function xPost(meta, { creds, fetchImpl = fetch, log = console.log, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), chunk = 4 << 20 } = {}) {
  const file = meta.x.video, size = fs.statSync(file).size;
  const call = async (method, url, params, body, headers = {}) => {
    const r = await fetchImpl(url + (method === "GET" ? `?${form(params)}` : ""), { method, headers: { authorization: oauth1Header(method, url, body === undefined ? params : {}, creds), ...headers },
      body: method === "GET" ? undefined : body === undefined ? form(params) : body });
    if (!r.ok) throw new PublishError(`X API ${method} ${new URL(url).pathname} failed (HTTP ${r.status}): ${(await r.text()).slice(0, 300)}`);
    return r.status === 204 ? {} : r.json().catch(() => ({}));
  };
  const formHdr = { "content-type": "application/x-www-form-urlencoded" };
  const init = await call("POST", X.upload, { command: "INIT", total_bytes: String(size), media_type: "video/mp4", media_category: "tweet_video" }, undefined, formHdr);
  const id = init.media_id_string;
  const fd = fs.openSync(file, "r");
  try {
    for (let i = 0, off = 0; off < size; i++, off += chunk) {
      const buf = Buffer.alloc(Math.min(chunk, size - off));
      fs.readSync(fd, buf, 0, buf.length, off);
      const fdata = new FormData();
      fdata.set("command", "APPEND"); fdata.set("media_id", id); fdata.set("segment_index", String(i)); fdata.set("media", new Blob([buf], { type: "application/octet-stream" }));
      await call("POST", X.upload, {}, fdata);   // multipart bodies are not part of the signature
    }
  } finally { fs.closeSync(fd); }
  let st = (await call("POST", X.upload, { command: "FINALIZE", media_id: id }, undefined, formHdr)).processing_info;
  for (let n = 0; st && st.state !== "succeeded" && n < 60; n++) {
    if (st.state === "failed") throw new PublishError(`X could not process the video: ${st.error?.message || "unknown error"}`);
    await sleep((st.check_after_secs || 3) * 1000);
    st = (await call("GET", X.upload, { command: "STATUS", media_id: id })).processing_info;
  }
  const tw = await call("POST", X.tweet, {}, JSON.stringify({ text: meta.x.text, media: { media_ids: [id] } }), { "content-type": "application/json" });
  log(`  posted to X: ${tw.data?.id}`);
  return { id: tw.data?.id, url: tw.data?.id ? `https://x.com/i/status/${tw.data.id}` : null, mediaId: id };
}

// --- the command ----------------------------------------------------------------------------
/**
 * @param opts {dir, youtube, x, yes, dryRun, privacy, log, deps: {fetch, sleep, confirm, env, configDir}}
 */
export async function publish(sb, opts = {}) {
  const log = opts.log || console.log;
  const deps = opts.deps || {};
  const targets = { youtube: !!opts.youtube, x: !!opts.x };
  if (!targets.youtube && !targets.x) throw new PublishError("usage: dvk publish [storyboard] --youtube | --x [--privacy private|unlisted|public] [--dry-run] [--yes]");
  if (opts.privacy && !PRIVACY.includes(opts.privacy)) throw new PublishError(`--privacy must be one of ${PRIVACY.join(", ")}`);
  let report = null;
  try { report = JSON.parse(fs.readFileSync(path.join(opts.dir, "report.json"), "utf8")); } catch {}
  let chaptersText = "";
  try { chaptersText = fs.readFileSync(report.files.chapters, "utf8"); } catch {}
  const meta = buildMetadata(sb, { report, chaptersText, overrides: opts.privacy ? { privacy: opts.privacy } : {} });
  log(summary(meta, targets, { dryRun: !!opts.dryRun }));
  const dirCfg = deps.configDir || cfgDir();
  const xc = targets.x ? xCredentials({ env: deps.env || process.env, dir: dirCfg }) : null;
  if (targets.x && !xc) log("  ! X API credentials are not configured (X_API_KEY, X_API_SECRET, X_ACCESS_TOKEN, X_ACCESS_SECRET, or ~/.config/dvk/x.json): the X post is skipped");
  const result = { meta, targets, dryRun: !!opts.dryRun, uploaded: {} };
  if (opts.dryRun) {
    if (opts.dir && fs.existsSync(opts.dir)) { result.file = path.join(opts.dir, "publish.json"); fs.writeFileSync(result.file, JSON.stringify({ ...meta, targets, youtube: targets.youtube ? youtubeBody(meta) : undefined }, null, 2)); log(`  metadata written to ${result.file}`); }
    return result;
  }
  if (!meta.video || !fs.existsSync(meta.video)) throw new PublishError(`no built video to publish${opts.dir ? ` in ${opts.dir}` : ""}: run dvk build first`);
  if (targets.x && !xc && !targets.youtube) throw new PublishError("nothing to do: X credentials are not configured");
  const ok = await (deps.confirm || confirm)({ yes: !!opts.yes });
  if (!ok) { log("not uploaded (confirm with --yes, or answer yes at the prompt in an interactive terminal)"); result.cancelled = true; return result; }
  if (targets.youtube) {
    const token = await youtubeToken({ client: youtubeClient({ env: deps.env || process.env, dir: dirCfg }), dir: dirCfg, fetchImpl: deps.fetch || fetch, log, ...(deps.sleep ? { sleep: deps.sleep } : {}) });
    result.uploaded.youtube = await youtubeUpload(meta, { token, fetchImpl: deps.fetch || fetch, log });
    log(`  uploaded to YouTube (${result.uploaded.youtube.privacy}): ${result.uploaded.youtube.url}`);
  }
  if (targets.x && xc) result.uploaded.x = await xPost(meta, { creds: xc, fetchImpl: deps.fetch || fetch, log, ...(deps.sleep ? { sleep: deps.sleep } : {}) });
  return result;
}
