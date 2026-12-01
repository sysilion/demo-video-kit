import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { buildMetadata, confirm, oauth1Header, parseChapters, publish, PublishError, summary, xCredentials, youtubeBody, youtubeChapters, youtubeClient, youtubeToken } from "../src/publish.mjs";
import { normalize } from "../src/storyboard.mjs";

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "dvk-pub-"));
const SB = (extra = {}) => normalize({ title: "Tasklet", style: "clean", scenes: [
  { id: "intro", title: "Tasklet", subtitle: "A to-do list that **stays out of your way**.", chapter: "Intro", narration: "Meet Tasklet. A to-do list that stays out of your way." },
  { id: "app", title: "App", chapter: "Add a task", narration: "Type a task, and press add." }, { id: "sync", title: "Sync", chapter: "How sync works", narration: "It syncs to your devices." }], ...extra });

// A fake build directory with a tiny "video"
function fakeBuild(dir) {
  const video = path.join(dir, "tasklet.mp4"), thumb = path.join(dir, "tasklet.thumbnail.png"), ch = path.join(dir, "tasklet.chapters.txt");
  fs.writeFileSync(video, Buffer.alloc(3000, 7)); fs.writeFileSync(thumb, Buffer.alloc(100, 1));
  fs.writeFileSync(ch, "00:00 Intro\n00:12 Add a task\n00:31 How sync works\n");
  fs.writeFileSync(path.join(dir, "report.json"), JSON.stringify({ total: 48.2, files: { "16x9": video, thumbnail: thumb, chapters: ch } }));
  return { video, thumb };
}

// Records every request; answers from a script of [matcher, response].
function fakeFetch(routes) {
  const calls = [];
  const f = async (url, init = {}) => {
    calls.push({ url: String(url), method: init.method || "GET", headers: init.headers || {}, body: init.body });
    for (const [match, respond] of routes) if (match(String(url), init)) {
      const r = typeof respond === "function" ? respond(String(url), init, calls) : respond;
      return { ok: (r.status ?? 200) < 400, status: r.status ?? 200, headers: { get: (k) => (r.headers || {})[k.toLowerCase()] ?? null }, json: async () => r.json ?? {}, text: async () => JSON.stringify(r.json ?? {}) };
    }
    throw new Error(`unexpected request: ${init.method || "GET"} ${url}`);
  };
  f.calls = calls;
  return f;
}

test("chapters: parsed from the build, and only used when YouTube would accept them", () => {
  const ch = parseChapters("00:00 Intro\n00:12 Add a task\n1:02:03 Long one\nnot a chapter\n");
  assert.deepEqual(ch, [{ start: 0, title: "Intro" }, { start: 12, title: "Add a task" }, { start: 3723, title: "Long one" }]);
  assert.equal(youtubeChapters(ch.slice(0, 2), 60).length, 0, "fewer than three");
  assert.equal(youtubeChapters([{ start: 0, title: "a" }, { start: 5, title: "b" }, { start: 30, title: "c" }], 60).length, 0, "one shorter than 10 s");
  assert.equal(youtubeChapters([{ start: 0, title: "a" }, { start: 12, title: "b" }, { start: 31, title: "c" }], 48).length, 3);
});

test("metadata: title, description with chapters and hashtags, tags, private by default; storyboard overrides win", () => {
  const d = tmp(); const { video } = fakeBuild(d);
  const report = JSON.parse(fs.readFileSync(path.join(d, "report.json"), "utf8"));
  const m = buildMetadata(SB(), { report, chaptersText: fs.readFileSync(report.files.chapters, "utf8") });
  assert.equal(m.title, "Tasklet");
  assert.equal(m.privacy, "private");
  assert.equal(m.video, video);
  assert.match(m.description, /^A to-do list that stays out of your way\./);
  assert.match(m.description, /00:00 Intro\n00:12 Add a task\n00:31 How sync works/);
  assert.match(m.description, /#Tasklet/);
  assert.ok(m.tags.includes("Tasklet") && m.tags.includes("demo") && !m.tags.includes("a"));
  assert.ok(m.x.text.length <= 280 && m.x.text.startsWith("Tasklet: A to-do list"));
  assert.deepEqual(youtubeBody(m).status, { privacyStatus: "private", selfDeclaredMadeForKids: false });
  const o = buildMetadata(SB({ publish: { title: "Tasklet 1.4 is out", tags: ["todo", "productivity"], privacy: "unlisted", link: "https://tasklet.example", x: { text: "Tasklet 1.4 🎉" } } }), { report });
  assert.deepEqual([o.title, o.privacy, o.tags, o.x.text], ["Tasklet 1.4 is out", "unlisted", ["todo", "productivity"], "Tasklet 1.4 🎉"]);
  assert.match(o.description, /https:\/\/tasklet\.example/);
  assert.equal(buildMetadata(SB({ publish: { privacy: "everyone" } }), { report }).privacy, "private", "an unknown privacy value falls back to private");
  const s = summary(m, { youtube: true, x: true }, { dryRun: true });
  assert.match(s, /dry run: nothing will be uploaded/);
  assert.match(s, /privacy    private/);
});

test("confirm: --yes, a typed yes at a terminal, and never without either", async () => {
  assert.equal(await confirm({ yes: true }), true);
  assert.equal(await confirm({ yes: false, input: { isTTY: false } }), false, "a non-interactive shell cannot confirm");
});

test("--dry-run: summary and publish.json, no network and no token", async () => {
  const d = tmp(), cfg = tmp(); fakeBuild(d);
  const fetchImpl = fakeFetch([]);
  const logs = [];
  const r = await publish(SB(), { dir: d, youtube: true, x: true, dryRun: true, log: (m) => logs.push(m), deps: { fetch: fetchImpl, configDir: cfg, env: {}, confirm: async () => { throw new Error("must not ask"); } } });
  assert.equal(fetchImpl.calls.length, 0);
  assert.deepEqual(fs.readdirSync(cfg), []);
  assert.equal(JSON.parse(fs.readFileSync(r.file, "utf8")).youtube.status.privacyStatus, "private");
  assert.match(logs.join("\n"), /X API credentials are not configured/);
  assert.deepEqual(r.uploaded, {});
});

test("without confirmation nothing is uploaded; errors are clear", async () => {
  const d = tmp(), cfg = tmp(); fakeBuild(d);
  const fetchImpl = fakeFetch([]);
  const logs = [];
  const r = await publish(SB(), { dir: d, youtube: true, log: (m) => logs.push(m), deps: { fetch: fetchImpl, configDir: cfg, env: {}, confirm: async () => false } });
  assert.equal(r.cancelled, true);
  assert.equal(fetchImpl.calls.length, 0);
  assert.match(logs[0], /^publish\n  video/, "the summary is shown before asking");
  await assert.rejects(publish(SB(), { dir: d }), /--youtube \| --x/);
  await assert.rejects(publish(SB(), { dir: d, youtube: true, privacy: "secret" }), /--privacy must be one of/);
  await assert.rejects(publish(SB(), { dir: tmp(), youtube: true, yes: true, log: () => {} }), /no built video/);
  await assert.rejects(publish(SB(), { dir: d, youtube: true, yes: true, log: () => {}, deps: { fetch: fetchImpl, configDir: cfg, env: {} } }), (e) => e instanceof PublishError && /TVs and Limited Input devices/.test(e.message));
  await assert.rejects(publish(SB(), { dir: d, x: true, yes: true, log: () => {}, deps: { fetch: fetchImpl, configDir: cfg, env: {} } }), /X credentials are not configured/);
});

test("YouTube (mock API): device flow, token stored 0600 and reused, resumable upload as private, thumbnail", async () => {
  const d = tmp(), cfg = tmp(); const { video } = fakeBuild(d);
  let polls = 0;
  const fetchImpl = fakeFetch([
    [(u) => u.endsWith("/device/code"), { json: { device_code: "DEV", user_code: "ABCD-EFGH", verification_url: "https://www.google.com/device", interval: 1, expires_in: 600 } }],
    [(u, i) => u.endsWith("/token") && /device_code=DEV/.test(i.body), () => (++polls < 3 ? { status: 428, json: { error: "authorization_pending" } } : { json: { access_token: "AT1", refresh_token: "RT1", expires_in: 3600 } })],
    [(u, i) => u.endsWith("/token") && /grant_type=refresh_token/.test(i.body), { json: { access_token: "AT2", expires_in: 3600 } }],
    [(u, i) => u.includes("/upload/youtube/v3/videos") && i.method === "POST", { headers: { location: "https://upload.example/session/1" } }],
    [(u, i) => u === "https://upload.example/session/1" && i.method === "PUT", { json: { id: "vid123", status: { privacyStatus: "private" } } }],
    [(u) => u.includes("/thumbnails/set"), { json: {} }],
  ]);
  const logs = [], env = { DVK_YOUTUBE_CLIENT_ID: "cid", DVK_YOUTUBE_CLIENT_SECRET: "csecret" };
  const r = await publish(SB(), { dir: d, youtube: true, yes: true, log: (m) => logs.push(m), deps: { fetch: fetchImpl, configDir: cfg, env, sleep: async () => {} } });
  assert.deepEqual(r.uploaded.youtube, { id: "vid123", url: "https://youtu.be/vid123", privacy: "private", thumbnail: true });
  assert.match(logs.join("\n"), /enter the code {2}ABCD-EFGH/);
  assert.equal(polls, 3);
  const tokFile = path.join(cfg, "youtube-token.json");
  assert.equal(fs.statSync(tokFile).mode & 0o777, 0o600);
  assert.equal(JSON.parse(fs.readFileSync(tokFile, "utf8")).refresh_token, "RT1");
  const init = fetchImpl.calls.find((c) => c.url.includes("/upload/youtube/v3/videos"));
  assert.equal(init.headers.authorization, "Bearer AT1");
  assert.equal(init.headers["x-upload-content-length"], String(fs.statSync(video).size));
  const body = JSON.parse(init.body);
  assert.equal(body.status.privacyStatus, "private");
  assert.equal(body.snippet.title, "Tasklet");
  const put = fetchImpl.calls.find((c) => c.method === "PUT");
  assert.equal(put.body.size, 3000);
  // second run: the stored token is used, no device flow
  const before = fetchImpl.calls.length;
  assert.equal(await youtubeToken({ client: youtubeClient({ env }), dir: cfg, fetchImpl }), "AT1");
  assert.equal(fetchImpl.calls.length, before);
  // expired: refreshed with the refresh token
  assert.equal(await youtubeToken({ client: youtubeClient({ env }), dir: cfg, fetchImpl, now: () => Date.now() + 2 * 3600e3 }), "AT2");
  // a denied authorisation is reported
  const denied = fakeFetch([[(u) => u.endsWith("/device/code"), { json: { device_code: "D", user_code: "X", verification_url: "u", interval: 1 } }], [(u) => u.endsWith("/token"), { status: 400, json: { error: "access_denied" } }]]);
  await assert.rejects(youtubeToken({ client: { id: "a", secret: "b" }, dir: tmp(), fetchImpl: denied, log: () => {}, sleep: async () => {} }), /access_denied/);
  assert.deepEqual(youtubeClient({ env: {}, dir: tmp() }), null);
});

test("OAuth 1.0a signature matches the published example", () => {
  const creds = { key: "xvz1evFS4wEEPTGEFPHBog", secret: "kAcSOqF21Fu85e7zjz7ZN2U4ZRhfV3WpwPAoE3Z7kBw", token: "370773112-GmHxMAgYyLbNEtIKZeRNFsMKPR9EyMZeS9weJAEb", tokenSecret: "LswwdoUaIvS8ltyTt5jkRh4J50vUPVVHtR2YPi5kE" };
  const h = oauth1Header("POST", "https://api.twitter.com/1.1/statuses/update.json?include_entities=true", { status: "Hello Ladies + Gentlemen, a signed OAuth request!" }, creds,
    { nonce: "kYjzVBB8Y0ZFabxSWbWovY3uYSQ2pTgmZeNu2VS4cg", timestamp: 1318622958 });
  assert.match(h, /^OAuth oauth_consumer_key="xvz1evFS4wEEPTGEFPHBog", oauth_nonce=/);
  assert.match(h, /oauth_signature="hCtSmYh%2BiHYCEqBWrE7C7hYmtUk%3D"/);
});

test("X (mock API): only with credentials; chunked upload, wait for processing, then the post", async () => {
  const d = tmp(), cfg = tmp(); fakeBuild(d);
  assert.equal(xCredentials({ env: { X_API_KEY: "k" }, dir: cfg }), null, "all four values are needed");
  let status = 0;
  const fetchImpl = fakeFetch([
    [(u, i) => u.includes("media/upload.json") && i.method === "POST" && typeof i.body === "string" && /command=INIT/.test(i.body), { json: { media_id_string: "m1" } }],
    [(u, i) => u.includes("media/upload.json") && i.method === "POST" && typeof i.body !== "string", { status: 204 }],
    [(u, i) => u.includes("media/upload.json") && i.method === "POST" && /command=FINALIZE/.test(i.body), { json: { processing_info: { state: "pending", check_after_secs: 1 } } }],
    [(u, i) => u.includes("command=STATUS") && i.method === "GET", () => ({ json: { processing_info: { state: ++status < 2 ? "in_progress" : "succeeded" } } })],
    [(u) => u.endsWith("/2/tweets"), { json: { data: { id: "t99" } } }],
  ]);
  const env = { X_API_KEY: "k", X_API_SECRET: "s", X_ACCESS_TOKEN: "t", X_ACCESS_SECRET: "ts" };
  const r = await publish(SB(), { dir: d, x: true, yes: true, log: () => {}, deps: { fetch: fetchImpl, configDir: cfg, env, sleep: async () => {} } });
  assert.deepEqual(r.uploaded.x, { id: "t99", url: "https://x.com/i/status/t99", mediaId: "m1" });
  assert.deepEqual(fetchImpl.calls.map((c) => `${c.method} ${new URL(c.url).pathname}`), ["POST /1.1/media/upload.json", "POST /1.1/media/upload.json", "POST /1.1/media/upload.json", "GET /1.1/media/upload.json", "GET /1.1/media/upload.json", "POST /2/tweets"]);
  assert.ok(fetchImpl.calls.every((c) => /^OAuth oauth_consumer_key="k"/.test(c.headers.authorization)));
  assert.match(fetchImpl.calls[0].body, /total_bytes=3000&media_type=video%2Fmp4&media_category=tweet_video/);
  assert.deepEqual(JSON.parse(fetchImpl.calls.at(-1).body), { text: "Tasklet: A to-do list that stays out of your way.", media: { media_ids: ["m1"] } });
});
