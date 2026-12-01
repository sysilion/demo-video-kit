// Storyboard draft generator: `dvk init --from <repo path | URL>`.
//
//   1. collect   repo: README, package metadata, routes, CLIs, static pages
//                URL:  crawl a few same-origin pages (headings, buttons, inputs, stable selectors)
//   2. draft     hook → flows → CTA, with narration and selectors. Deterministic templates by
//                default; `--llm gemini` (free tier, opt-in) rewrites the text and picks what to show.
//                Selectors always come from what was actually found on the page.
//   3. verify    run the pre-flight dry run on the draft; swap broken selectors for another
//                candidate, or mark the step optional and flag it.
import fs from "node:fs";
import path from "node:path";
import YAML from "yaml";
import { readGeminiKey } from "./shorten.mjs";
import { slug } from "./storyboard.mjs";
import { firstLine } from "./util.mjs";

const IGNORE = new Set(["node_modules", ".git", "dist", "build", "out", ".next", ".nuxt", ".venv", "venv", "__pycache__", "target", "vendor", ".dvk-cache", "coverage", ".turbo", ".cache"]);
const clean = (s) => String(s ?? "").replace(/!\[[^\]]*\]\([^)]*\)/g, "").replace(/\[([^\]]+)\]\([^)]*\)/g, "$1").replace(/<[^>]+>/g, "")
  .replace(/[*_`~]+/g, "").replace(/\s+/g, " ").trim();
const clip = (s, n) => (s.length > n ? s.slice(0, n - 1).replace(/\s+\S*$/, "") + "…" : s);
const firstSentence = (s) => (/^(.+?[.!?。])(\s|$)/.exec(s)?.[1] ?? s).trim();

// --- repo ----------------------------------------------------------------------------------
export function parseReadme(text) {
  const lines = String(text).split(/\r?\n/);
  const out = { title: "", intro: "", features: [], headings: [], code: [], commands: [] };
  let fence = null, para = [], section = "", bullets = {};
  const flush = () => {
    const p = clean(para.join(" ")); para = [];
    if (p && !out.intro && out.title && p.length > 20 && !/^(npm|pip|brew|git|\$)/.test(p)) out.intro = p;
  };
  for (const raw of lines) {
    const f = /^\s*(```|~~~)\s*([\w+-]*)/.exec(raw);
    if (f) {
      if (fence) { out.code.push({ lang: fence.lang, text: fence.body.join("\n").trimEnd(), section }); fence = null; }
      else { flush(); fence = { lang: f[2].toLowerCase(), body: [] }; }
      continue;
    }
    if (fence) { fence.body.push(raw); continue; }
    const h = /^(#{1,3})\s+(.+?)\s*#*$/.exec(raw);
    if (h) {
      flush();
      const t = clean(h[2]);
      if (h[1].length === 1 && !out.title) out.title = t; else if (t) out.headings.push(t);
      section = t;
      continue;
    }
    const b = /^\s*[-*+]\s+(.+)$/.exec(raw);
    if (b) { flush(); const t = clean(b[1]); if (t.length > 8) (bullets[section] ||= []).push(t); continue; }
    if (!raw.trim() || /^\s*(<|\[!\[|!\[|\|)/.test(raw)) { flush(); continue; }
    para.push(raw);
  }
  flush();
  // features: a section that says so, else bullets right under the title; never some later list (API notes, TODOs).
  // With neither, the sentences of the intro stand in.
  const featKey = Object.keys(bullets).find((k) => /feature|highlight|what (it|you)|why|기능|특징|장점/i.test(k)) ?? (bullets[out.title]?.length >= 2 ? out.title : null);
  out.features = (bullets[featKey] || []).slice(0, 5).map((t) => clip(t.replace(/\s*[:—–-]\s.*$/, (m) => (t.length > 70 ? "" : m)), 90));
  if (!out.features.length) {
    const sents = out.intro.split(/(?<=[.!?。])\s+/).map((s) => s.trim()).filter((s) => s.length > 12);
    if (sents.length >= 2) out.features = sents.slice(0, 4).map((s) => clip(s.replace(/[.。]$/, ""), 90));
  }
  const SHELL = new Set(["sh", "bash", "shell", "zsh", "console", "terminal", ""]);
  for (const c of out.code) {
    if (!SHELL.has(c.lang)) continue;
    const ls = c.text.split("\n").map((l) => l.trim()).filter((l) => l && !l.startsWith("#"));
    if (c.lang === "" && !ls.every((l) => /^(\$ |npm |npx |pnpm |yarn |pip |pipx |uvx? |brew |git |cd |cargo |go |docker |make |python3? |node |curl |\.\/|[a-z][\w-]* (--?\w|[a-z]))/.test(l))) continue;
    for (const l of ls) { const cmd = l.replace(/^\$\s+/, "").replace(/\s+#.*$/, ""); if (cmd.length < 120 && !out.commands.includes(cmd)) out.commands.push(cmd); }
  }
  return out;
}

function walk(dir, { max = 4000, depth = 6 } = {}) {
  const files = [];
  const go = (d, rel, lvl) => {
    if (files.length >= max || lvl > depth) return;
    let ents = [];
    try { ents = fs.readdirSync(d, { withFileTypes: true }); } catch { return; }
    for (const e of ents) {
      if (e.name.startsWith(".") && e.name !== ".github" || IGNORE.has(e.name)) continue;
      const r = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) go(path.join(d, e.name), r, lvl + 1); else if (e.isFile()) files.push(r);
    }
  };
  go(dir, "", 0);
  return files;
}

// Routes from file-system routers and from route declarations in source.
export function findRoutes(dir, files = walk(dir)) {
  const routes = new Map();
  const add = (p, file, kind) => { p = ("/" + p).replace(/\/+/g, "/").replace(/(.)\/$/, "$1"); if (!routes.has(p)) routes.set(p, { path: p, file, kind }); };
  for (const f of files) {
    let m;
    if ((m = /^(?:src\/)?app\/(.*?)\/?page\.(?:tsx|jsx|js|ts|mdx)$/.exec(f))) add(m[1].replace(/\([^)]*\)\/?/g, ""), f, "next-app");
    else if ((m = /^(?:src\/)?pages\/(?!api\/|_)(.*?)\.(?:tsx|jsx|js|ts|mdx|vue|astro)$/.exec(f))) add(m[1].replace(/(^|\/)index$/, ""), f, "pages");
    else if ((m = /^src\/routes\/(.*?)\/?\+page\.svelte$/.exec(f))) add(m[1], f, "sveltekit");
  }
  const SRC = /\.(?:[jt]sx?|mjs|cjs|py|go|rb|vue|svelte)$/;
  for (const f of files.filter((f) => SRC.test(f) && !/(^|\/)(test|tests|__tests__|spec)\//.test(f) && !/\.(test|spec)\./.test(f)).slice(0, 600)) {
    let text;
    try { const st = fs.statSync(path.join(dir, f)); if (st.size > 400_000) continue; text = fs.readFileSync(path.join(dir, f), "utf8"); } catch { continue; }
    for (const m of text.matchAll(/\b(?:app|router|r|api|server|fastify|blueprint|bp)\.(get|post|put|delete|patch|route|all)\(\s*["'`](\/[^"'`\s]*)["'`]/gi))
      add(m[2], f, m[1].toLowerCase() === "get" || m[1].toLowerCase() === "route" ? "http" : `http-${m[1].toLowerCase()}`);
    for (const m of text.matchAll(/@(?:app|router|api|bp)\.(get|post|put|delete|route)\(\s*["'](\/[^"'\s]*)["']/g)) add(m[2], f, m[1] === "get" || m[1] === "route" ? "http" : `http-${m[1]}`);
    for (const m of text.matchAll(/<Route\b[^>]*\bpath=["'{`]+(\/?[^"'`}\s]*)["'}`]/g)) add(m[1], f, "react-router");
    for (const m of text.matchAll(/\bpath:\s*["'`](\/[^"'`\s]*)["'`]\s*,\s*(?:element|component|loader|children|name)\b/g)) add(m[1], f, "router");
  }
  return [...routes.values()].filter((r) => !/[:*[\]{}<>]|\.\w+$/.test(r.path) || r.kind.startsWith("next") || r.kind === "pages").slice(0, 40);
}

export function scanRepo(dir) {
  dir = path.resolve(dir);
  const files = walk(dir);
  const read = (f) => { try { return fs.readFileSync(path.join(dir, f), "utf8"); } catch { return null; } };
  const readmeFile = files.find((f) => /^readme(\.\w+)?$/i.test(f));
  const readme = parseReadme(readmeFile ? read(readmeFile) : "");
  let pkg = null;
  try { pkg = JSON.parse(read("package.json")); } catch {}
  const py = read("pyproject.toml"), cargo = read("Cargo.toml"), gomod = read("go.mod");
  const toml = (t, k) => new RegExp(`^${k}\\s*=\\s*"([^"]*)"`, "m").exec(t || "")?.[1];
  const name = pkg?.name?.replace(/^@[^/]+\//, "") || toml(py, "name") || toml(cargo, "name") || /^module\s+\S*\/([^/\s]+)$/m.exec(gomod || "")?.[1] || path.basename(dir);
  const description = clean(pkg?.description || toml(py, "description") || toml(cargo, "description") || "");
  const clis = [...new Set([...(typeof pkg?.bin === "string" ? [name] : Object.keys(pkg?.bin || {})),
    ...[...(py || "").matchAll(/^\[project\.scripts\]\n((?:[\w-]+\s*=.*\n?)+)/gm)].flatMap((m) => m[1].split("\n").map((l) => l.split("=")[0].trim()).filter(Boolean))])];
  const repoUrl = typeof pkg?.repository === "string" ? pkg.repository.replace(/^github:/, "https://github.com/") : pkg?.repository?.url?.replace(/^git\+|\.git$/g, "") || null;
  // a static page that can be served as is
  const htmlDirs = ["site", "public", "docs", "www", "static", "demo", "."].filter((d) => files.includes(d === "." ? "index.html" : `${d}/index.html`));
  const example = files.find((f) => /(^|\/)(site|public)\/index\.html$/.test(f));
  const staticDir = htmlDirs[0] ?? (example ? path.dirname(example) : null);
  const scripts = pkg?.scripts || {};
  const dev = ["dev", "start", "serve", "preview"].find((k) => scripts[k]);
  const title = readme.title && readme.title.length <= 40 ? readme.title.replace(/\s*\(.*\)$/, "") : name;
  return {
    kind: "repo", dir, name, title, description, tagline: clip(firstSentence(description || readme.intro || ""), 110),
    intro: readme.intro, features: readme.features, headings: readme.headings.slice(0, 20), commands: readme.commands, code: readme.code,
    clis, repoUrl, homepage: pkg?.homepage || null, routes: findRoutes(dir, files), staticDir,
    dev: dev ? { script: dev, command: `npm run ${dev}` } : null, stack: [pkg && "node", py && "python", cargo && "rust", gomod && "go"].filter(Boolean),
    fileCount: files.length, named: !!(readme.title || pkg?.name || toml(py, "name") || toml(cargo, "name")),
  };
}

// --- site crawl ------------------------------------------------------------------------------
// Runs in the page. Collects headings and interactive elements with candidate selectors, most
// stable first: #id, data-testid, name/aria-label/placeholder, role+name, text, short CSS path.
/* c8 ignore start */
function collectInPage() {
  const vis = (el) => { const r = el.getBoundingClientRect(), cs = getComputedStyle(el); return r.width > 4 && r.height > 4 && cs.visibility !== "hidden" && cs.display !== "none" && +cs.opacity > 0.05; };
  const txt = (el) => (el.innerText || el.value || el.getAttribute("aria-label") || el.getAttribute("title") || "").replace(/\s+/g, " ").trim();
  const stable = (id) => !!id && /^[A-Za-z][\w-]*$/.test(id) && !/\d{4,}|^(radix|headlessui|react-aria|mui|ember|__)|[0-9a-f]{8,}/i.test(id);
  const uniq = (sel) => { try { return document.querySelectorAll(sel).length === 1; } catch { return false; } };
  const q = (v) => `"${String(v).replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
  const cssPath = (el) => {
    const parts = [];
    for (let n = el, d = 0; n && n.nodeType === 1 && n !== document.body && d < 5; n = n.parentElement, d++) {
      // anchored on an ancestor's id, never the element's own: this is the fallback for when that id goes away
      if (n !== el && stable(n.id) && uniq("#" + CSS.escape(n.id))) { parts.unshift("#" + CSS.escape(n.id)); break; }
      const tag = n.tagName.toLowerCase();
      const sibs = n.parentElement ? [...n.parentElement.children].filter((c) => c.tagName === n.tagName) : [n];
      parts.unshift(sibs.length > 1 ? `${tag}:nth-of-type(${sibs.indexOf(n) + 1})` : tag);
    }
    const sel = parts.join(" > ");
    return uniq(sel) ? sel : null;
  };
  const selectorsFor = (el, label) => {
    const out = [], tag = el.tagName.toLowerCase();
    if (stable(el.id) && uniq("#" + CSS.escape(el.id))) out.push("#" + CSS.escape(el.id));
    for (const a of ["data-testid", "data-test", "data-cy", "data-qa"]) { const v = el.getAttribute(a); if (v && uniq(`[${a}=${q(v)}]`)) out.push(`[${a}=${q(v)}]`); }
    for (const a of ["name", "aria-label", "placeholder"]) { const v = el.getAttribute(a); if (v && v.length < 60 && uniq(`${tag}[${a}=${q(v)}]`)) out.push(`${tag}[${a}=${q(v)}]`); }
    // only CSS: highlight, scroll and zoom resolve selectors inside the page
    if (tag === "a") { const h = el.getAttribute("href"); if (h && h.length < 80 && uniq(`a[href=${q(h)}]`)) out.push(`a[href=${q(h)}]`); }
    // class names, minus generated ones (CSS modules, styled-components, utility hashes)
    const cls = [...el.classList].filter((c) => /^[A-Za-z][\w-]*$/.test(c) && !/\d{3,}|^(css|sc|jsx|svelte|astro)-|_[A-Za-z0-9]{4,8}$|^[a-z]{1,3}-\[/.test(c)).slice(0, 2);
    if (cls.length && uniq(`${tag}.${cls.join(".")}`)) out.push(`${tag}.${cls.join(".")}`);
    const p = cssPath(el);
    if (p) out.push(p);
    return [...new Set(out)];
  };
  const labelOf = (el) => {
    const t = txt(el);
    if (t) return t;
    const id = el.id && document.querySelector(`label[for="${CSS.escape(el.id)}"]`);
    return (id && txt(id)) || el.getAttribute("placeholder") || el.getAttribute("name") || "";
  };
  const headings = [...document.querySelectorAll("h1,h2,h3")].filter(vis).map((h) => ({ level: +h.tagName[1], text: txt(h).slice(0, 120), selectors: selectorsFor(h, "") }))
    .filter((h) => h.text && h.selectors.length).slice(0, 14);
  const seen = new Set();
  const elements = [];
  for (const el of document.querySelectorAll("button, a[href], input:not([type=hidden]), textarea, select, [role=button], [role=tab], summary")) {
    if (!vis(el) || el.disabled) continue;
    const box = el.getBoundingClientRect();
    if (box.right < 0 || box.bottom + scrollY < 0 || box.left > innerWidth) continue;   // parked off-screen (skip links)
    const tag = el.tagName.toLowerCase();
    const label = labelOf(el).slice(0, 80);
    if (/^(skip to|skip navigation|본문 바로가기)/i.test(label)) continue;
    const kind = tag === "a" ? "link" : tag === "input" && !["button", "submit", "checkbox", "radio"].includes(el.type) || tag === "textarea" ? "input" : tag === "select" ? "select" : "button";
    const key = kind + "|" + label;
    if (!label || seen.has(key)) continue;
    seen.add(key);
    const selectors = selectorsFor(el, label);
    if (!selectors.length) continue;
    const r = el.getBoundingClientRect();
    let href = null;
    if (tag === "a") { try { href = new URL(el.getAttribute("href"), location.href).href; } catch {} }
    elements.push({ kind, label, selectors, href, type: el.type || null, placeholder: el.getAttribute("placeholder") || null,
      inNav: !!el.closest("nav, header, footer, aside, [role=navigation]"), inForm: !!el.closest("form"),
      primary: /primary|cta|btn-main|hero|get-?started/i.test(String(el.className || "")) || el.type === "submit", buttonish: tag !== "a" || /button|btn/i.test(String(el.className || "")),
      y: Math.round(r.top + scrollY), area: Math.round(r.width * r.height) });
    if (elements.length >= 60) break;
  }
  const meta = (n) => document.querySelector(`meta[name="${n}"], meta[property="${n}"]`)?.getAttribute("content") || "";
  return { title: document.title.trim(), description: (meta("description") || meta("og:description")).trim(), siteName: meta("og:site_name").trim(),
    lang: document.documentElement.lang || "", headings, elements, height: document.documentElement.scrollHeight };
}
/* c8 ignore stop */

const SKIP_LINK = /logout|log-out|signout|sign-out|delete|remove|unsubscribe|\.(pdf|zip|png|jpe?g|gif|svg|mp4|dmg|exe|xml|json)(\?|$)|^mailto:|^tel:|^javascript:/i;

export async function crawlSite(startUrl, { browser, maxPages = 4, timeout = 20000, log = () => {}, extraPaths = [] } = {}) {
  const origin = new URL(startUrl).origin;
  const ctx = await browser.newContext({ viewport: { width: 1920, height: 1080 } });
  const page = await ctx.newPage();
  const pages = [], queue = [startUrl, ...extraPaths.map((p) => new URL(p, origin).href)], seen = new Set();
  const norm = (u) => { const x = new URL(u); x.hash = ""; return x.href.replace(/\/$/, ""); };
  try {
    while (queue.length && pages.length < maxPages) {
      const u = queue.shift();
      if (seen.has(norm(u))) continue;
      seen.add(norm(u));
      try {
        const res = await page.goto(u, { waitUntil: "domcontentloaded", timeout });
        if (!res || res.status() >= 400 || !/html/.test(res.headers()["content-type"] || "html")) { log(`   skip ${u} (${res ? `HTTP ${res.status()}` : "no response"})`); continue; }
        await page.waitForLoadState("networkidle", { timeout: 5000 }).catch(() => {});
        if (new URL(page.url()).origin !== origin) continue;   // redirected off-site
        const info = await page.evaluate(collectInPage);
        const here = new URL(page.url());
        pages.push({ url: page.url(), path: here.pathname + here.search, ...info });
        log(`   crawled ${here.pathname}  "${clip(info.title, 50)}"  ${info.headings.length} headings, ${info.elements.length} elements`);
        const links = info.elements.filter((e) => e.kind === "link" && e.href && new URL(e.href).origin === origin && !SKIP_LINK.test(e.href))
          .sort((a, b) => (b.inNav - a.inNav) || a.y - b.y);
        for (const l of links) if (!seen.has(norm(l.href))) queue.push(l.href);
      } catch (e) { log(`   skip ${u} (${firstLine(e)})`); }
    }
  } finally { await ctx.close(); }
  if (!pages.length) throw new Error(`could not load ${startUrl}`);
  const first = pages[0];
  const h1 = first.headings.find((h) => h.level === 1)?.text;
  const { name, rest } = siteName(first, startUrl);
  return { kind: "site", url: startUrl, origin, name, title: clip(name, 40), tagline: clip(firstSentence(clean(first.description || rest || h1 || "")), 110), pages };
}

// "Brand | tagline", "tagline - Brand", og:site_name, or the host name: the brand is the short part.
export function siteName(page, url) {
  const host = new URL(url).hostname.replace(/^www\./, "");
  const parts = clean(page.title || "").split(/\s+[|·—–:-]\s+/).map((p) => p.trim()).filter(Boolean);
  const stem = host.split(".")[0].toLowerCase();
  const short = (p) => p.split(/\s+/).length <= 3 && p.length <= 28;
  const name = page.siteName || parts.find((p) => p.toLowerCase().replace(/\s+/g, "").includes(stem) && short(p)) || parts.find(short)
    || (parts.length === 1 && short(parts[0]) ? parts[0] : null) || host;
  return { name: clean(name), rest: parts.filter((p) => p !== name).sort((a, b) => b.length - a.length)[0] || "" };
}

// --- drafting ---------------------------------------------------------------------------------
const T = {
  en: {
    kicker: "Product demo", hook: (n, t) => [`Meet ${n}.`, t || "Here is what it does."], page: (t) => `This is ${t}.`, head: (h) => `${h}.`,
    type: (l) => `Type into ${l}, and it responds right away.`, click: (l) => `One click on ${l} is all it takes.`, look: (l) => `Note ${l}.`,
    features: "What you get", feat: (f) => `${f}.`, code: "Here is what it looks like in code.", term: "From the command line, it takes one command.",
    cta: (n, u) => [`Try ${n} today.`, ...(u ? [`Find it at ${u}.`] : [])], sample: "Ship the demo video", next: "Next up",
  },
  ko: {
    kicker: "제품 데모", hook: (n, t) => [`${n}, 지금 소개합니다.`, t || "어떤 일을 하는지 바로 보여드릴게요."], page: (t) => `${t} 화면입니다.`, head: (h) => `${h}.`,
    type: (l) => `${l}에 입력하면 바로 반응합니다.`, click: (l) => `${l} 버튼 한 번이면 됩니다.`, look: (l) => `${l} 부분을 봐 주세요.`,
    features: "핵심 기능", feat: (f) => `${f}.`, code: "코드로는 이렇게 생겼습니다.", term: "명령줄에서는 한 줄이면 됩니다.",
    cta: (n, u) => [`지금 바로 ${n}, 시작해 보세요.`, ...(u ? [`주소는 ${u} 입니다.`] : [])], sample: "데모 영상 만들기", next: "다음",
  },
};
const tr = (lang) => T[lang?.slice(0, 2)] || T.en;
const sentence = (s) => { s = clean(s).replace(/[.!?。…]+$/, ""); return s; };
const spokenUrl = (u) => String(u || "").replace(/^https?:\/\//, "").replace(/\/$/, "");

// How many flow scenes fit the target length.
export const flowCount = (duration) => (!duration ? 2 : duration <= 20 ? 1 : duration <= 45 ? 2 : 3);

// Pick what to show on a page: an input + its button when the page is ours to drive (local),
// otherwise the most prominent buttons/links. `focus` (indices into page.elements) overrides.
export function pickElements(page, { local = false, focus } = {}) {
  const els = page.elements;
  if (Array.isArray(focus)) { const p = focus.map((i) => els[i]).filter(Boolean).slice(0, 3); if (p.length) return p; }
  const DULL = /^(search|menu|close|toggle|open|next|previous|prev|back|more|accept|reject|ok|×|x)\b|cookie|theme|dark mode|light mode|language|sign ?in|log ?in|로그인|메뉴|검색|닫기/i;
  const score = (e) => (e.primary ? 4 : 0) + (e.buttonish ? 3 : 0) + (e.kind === "input" ? 2 : 0) + (e.inNav ? -4 : 0) + (DULL.test(e.label) ? -6 : 0)
    + Math.max(0, 3 - e.y / 600) + (e.label.length >= 3 && e.label.length <= 24 ? 1 : -1);
  const input = local ? els.find((e) => e.kind === "input" && ["text", "search", "email", "url", null, "textarea"].includes(e.type)) : null;
  const rest = els.filter((e) => e !== input && e.kind !== "select" && (local || e.kind !== "input")).sort((a, b) => score(b) - score(a));
  if (input) { const btn = rest.find((e) => e.kind === "button"); return [input, ...(btn ? [btn] : [])]; }
  return rest.slice(0, 2);
}

// One browser scene for a crawled page. Returns {scene, alts} where alts[i] lists the other
// selector candidates of action i (used to repair the draft after the dry run).
export function pageScene(page, id, { lang = "en", local = false, base, focus, first = false } = {}) {
  const t = tr(lang);
  const h1 = page.headings.find((h) => h.level === 1) || page.headings[0];
  const h2 = page.headings.find((h) => h !== h1 && h.level <= 3);
  const title = clip(sentence(h1?.text || page.title || page.path), 60);
  const actions = [], alts = [], lines = [t.page(title)];
  const push = (a, sel) => { actions.push(a); alts.push(sel ? sel.slice(1) : []); };
  if (h1) { push({ waitFor: h1.selectors[0] }, h1.selectors); push({ highlight: h1.selectors[0] }, h1.selectors); }
  const picks = pickElements(page, { local, focus });
  const typed = local && picks[0]?.kind === "input";
  if (typed) {
    const [input, btn] = picks;
    lines.push(t.type(clip(input.label, 30)));
    push({ cue: 1 }); push({ clear: true });
    push({ click: input.selectors[0] }, input.selectors);
    push({ type: t.sample });
    if (btn) push({ click: btn.selectors[0] }, btn.selectors); else push({ press: "Enter" });
    push({ pause: 1.2 });
  } else if (picks.length) {
    for (const [k, e] of picks.entries()) {
      lines.push(k === 0 ? t.click(clip(e.label, 30)) : t.look(clip(e.label, 30)));
      push({ cue: lines.length - 1 }); push({ clear: true });
      // remote sites: never click or submit; hover and point instead
      push({ hover: e.selectors[0] }, e.selectors);
      push({ highlight: e.selectors[0], label: clip(e.label, 24) }, e.selectors);
    }
  }
  if (h2) {
    lines.push(t.head(clip(sentence(h2.text), 80)));
    push({ cue: lines.length - 1 }); push({ clear: true });
    push({ scroll: { to: h2.selectors[0], offset: 160 } }, h2.selectors);
    push({ highlight: h2.selectors[0] }, h2.selectors);
  }
  push({ pause: 1 });
  const scene = { id, type: "browser", ...(first ? { chapter: title } : {}), url: local ? `{{base}}${page.path}` : base ? `{{base}}${page.path}` : page.url,
    narration: lines, actions };
  return { scene, alts };
}

/**
 * Deterministic draft. Returns {storyboard, alts: {sceneId: [[...candidates] per action]}, notes: [..]}.
 * opts: {lang, style, duration, serve (relative dir for a local static site), focus: {sceneId: [idx]}}
 */
export function draftStoryboard(info, { lang = "en", style = "clean", duration, serve, focus = {} } = {}) {
  const t = tr(lang);
  const notes = [], alts = {}, scenes = [];
  const name = info.title || info.name;
  const flows = flowCount(duration);
  const site = info.site || (info.kind === "site" ? info : null);
  const local = !!serve;
  const url = info.homepage || (site && !local ? site.url : null) || info.repoUrl || null;
  scenes.push({ id: "hook", type: "card", chapter: name, kicker: t.kicker, title: name, ...(info.tagline ? { subtitle: info.tagline } : {}),
    narration: t.hook(name, info.tagline ? sentence(info.tagline) + "." : ""), priority: 8 });
  if (site) {
    site.pages.slice(0, flows).forEach((p, i) => {
      const id = i === 0 ? "flow" : `flow${i + 1}`;
      const r = pageScene(p, id, { lang, local, base: !local, focus: focus[id], first: true });
      if (i === 0) Object.assign(r.scene, { priority: 9, required: true });
      scenes.push(r.scene); alts[id] = r.alts;
    });
  } else {
    if (info.features?.length) scenes.push({ id: "features", type: "card", chapter: t.features, kicker: t.features, bullets: info.features.slice(0, 4),
      narration: info.features.slice(0, Math.min(3, flows + 1)).map((f) => t.feat(sentence(clip(f, 90)))), priority: 9, required: true });
    const cli = info.clis?.[0];
    const cmds = (info.commands || []).filter((c) => !/^(cd|git clone|npm (i|install|link)|pip install|brew install|npx playwright install)/.test(c));
    const own = cmds.filter((c) => cli && new RegExp(`(^|\\s)${cli}(\\s|$)`).test(c));
    const show = own.slice(0, 3);   // only the project's own CLI: setup commands make a dull scene
    if (show.length && scenes.length < flows + 1) {
      scenes.push({ id: "cli", type: "terminal", chapter: "CLI", title: `${info.name} — zsh`,
        steps: show.map((c) => ({ cmd: c, run: false, output: "" })), narration: [t.term] });
      notes.push(`scene cli: commands come from the README and are not run (run: false, empty output). Set run: true to show real output.`);
    }
    const snippet = (info.code || []).find((c) => c.lang && !["sh", "bash", "shell", "zsh", "console", "terminal", "text", "txt"].includes(c.lang) && c.text.split("\n").length >= 3);
    if (snippet && scenes.length < flows + 1) scenes.push({ id: "code", type: "code", lang: snippet.lang, title: clip(snippet.section || info.name, 40),
      code: snippet.text.split("\n").slice(0, 16).join("\n"), narration: [t.code] });
    if (info.routes?.length) notes.push(`routes found (${info.routes.length}): ${info.routes.slice(0, 12).map((r) => r.path).join(", ")}. ` +
      `Start the app and re-run with --url http://localhost:PORT to draft browser scenes${info.dev ? ` (looks like: ${info.dev.command})` : ""}.`);
    if (scenes.length === 1) notes.push("nothing to show was found (no README features, commands or pages): add scenes by hand.");
  }
  scenes.push({ id: "cta", type: "card", align: "center", chapter: false, title: name, ...(url ? { subtitle: spokenUrl(url) } : {}), narration: t.cta(name, url ? spokenUrl(url) : ""), priority: 8 });
  const h1 = site?.pages[0]?.headings.find((h) => h.level === 1)?.text;
  const storyboard = {
    title: name, name: slug(info.name || name), lang, languages: [lang], style, ...(duration ? { length: `${duration}s` } : {}),
    voice: { backend: "edge", fallback: "say" },
    ...(local ? { serve } : site ? { baseUrl: site.origin } : {}),
    ...(info.kind === "repo" && info.dev && !local && site ? {} : {}),
    outputs: { formats: ["16x9"] },
    check: { expect: h1 && h1.length <= 40 && !/["\\]/.test(h1) ? [h1] : [], ...(site && !local ? { ignoreConsole: [".*"], ignoreRequests: [] } : {}) },
    scenes,
  };
  notes.unshift("template narration: rewrite it in your own words, or re-run with --llm gemini.");
  return { storyboard, alts, notes };
}

// --- Gemini (opt-in): rewrite the text, choose what to feature. Selectors stay ours. -----------
export function llmPrompt(info, storyboard, { lang, duration }) {
  const site = info.site || (info.kind === "site" ? info : null);
  const slim = {
    name: info.title || info.name, tagline: info.tagline, description: clip(info.description || info.intro || "", 500), features: info.features,
    pages: site?.pages.slice(0, 4).map((p) => ({ path: p.path, title: p.title, headings: p.headings.slice(0, 8).map((h) => h.text),
      elements: p.elements.slice(0, 30).map((e, i) => `${i}: ${e.kind} "${clip(e.label, 40)}"`) })),
  };
  const slots = Object.fromEntries(storyboard.scenes.map((s) => [s.id, { type: s.type, lines: s.narration.length, ...(s.title && s.type === "card" ? { title: s.title } : {}),
    ...(s.subtitle ? { subtitle: s.subtitle } : {}), ...(s.bullets ? { bullets: s.bullets } : {}), ...(s.url ? { page: s.url } : {}), current: s.narration }]));
  return `You write voice-over for a ${duration || 40}-second product demo video. Language: ${lang === "ko" ? "Korean (natural spoken 해요체, no translationese)" : "English"}.\n` +
    `Product facts (only use these; do not invent features, numbers or claims):\n${JSON.stringify(slim, null, 1)}\n\n` +
    `The storyboard has these scenes. For each scene write the narration: short spoken sentences, one claim each, at most 14 words, ` +
    `EXACTLY the given number of lines, in order (line i is spoken while step i happens). "hook" grabs attention with the problem or the promise; "cta" closes with what to do next.\n` +
    `${JSON.stringify(slots, null, 1)}\n\n` +
    `Scenes that list "bullets" may get better ones: the same number, at most 8 words each, facts only.\n` +
    `Answer with only JSON: {"tagline": "one line, max 12 words", "scenes": {"<scene id>": {"narration": ["..."], "subtitle": "optional, cards only", "bullets": ["optional, same count"]}}}`;
}

export async function refineWithGemini(info, draft, { lang = "en", duration, authFile, model = "gemini-2.5-flash-lite", fetchImpl = fetch } = {}) {
  const key = readGeminiKey(authFile);
  if (!key) return { ok: false, why: "no Gemini key (GEMINI_API_KEY or google.key in the auth file)" };
  let out;
  try {
    const res = await fetchImpl(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
      method: "POST", headers: { "content-type": "application/json", "x-goog-api-key": key },
      body: JSON.stringify({ contents: [{ parts: [{ text: llmPrompt(info, draft.storyboard, { lang, duration }) }] }], generationConfig: { temperature: 0.5, responseMimeType: "application/json" } }),
      signal: AbortSignal.timeout(45000),
    });
    if (!res.ok) return { ok: false, why: `gemini HTTP ${res.status}` };
    const j = await res.json();
    out = JSON.parse(j.candidates?.[0]?.content?.parts?.[0]?.text ?? "null");
  } catch (e) { return { ok: false, why: `gemini: ${firstLine(e)}` }; }
  return applyLlm(draft, out);
}

// Accept only what keeps the storyboard valid: same line counts, plain strings, sane lengths.
export function applyLlm(draft, out) {
  if (!out || typeof out !== "object" || typeof out.scenes !== "object") return { ok: false, why: "gemini: bad shape" };
  let applied = 0;
  const okLine = (x) => typeof x === "string" && x.trim() && x.length <= 220;
  for (const s of draft.storyboard.scenes) {
    const o = out.scenes[s.id];
    if (!o) continue;
    if (Array.isArray(o.narration) && o.narration.length === s.narration.length && o.narration.every(okLine)) { s.narration = o.narration.map((x) => x.trim()); applied++; }
    if (s.type === "card" && s.id !== "cta" && s.subtitle && okLine(o.subtitle) && o.subtitle.length <= 120 && !/\n/.test(o.subtitle)) s.subtitle = o.subtitle.trim();
    if (s.bullets && Array.isArray(o.bullets) && o.bullets.length === s.bullets.length && o.bullets.every((b) => okLine(b) && b.length <= 90)) s.bullets = o.bullets.map((b) => b.trim());
  }
  if (!applied) return { ok: false, why: "gemini: no usable narration" };
  const hook = draft.storyboard.scenes.find((s) => s.id === "hook");
  if (hook && okLine(out.tagline) && out.tagline.length <= 110 && !/\n/.test(out.tagline)) hook.subtitle = out.tagline.trim();
  draft.notes = draft.notes.filter((n) => !n.startsWith("template narration"));
  draft.notes.unshift(`narration written by Gemini (${applied}/${draft.storyboard.scenes.length} scenes): check every claim against the product.`);
  return { ok: true, applied };
}

// --- verify + repair ---------------------------------------------------------------------------
const VERBS = ["waitFor", "highlight", "click", "hover", "scroll", "zoom", "spotlight"];
const selOf = (a) => { const v = VERBS.find((k) => k in a); return v ? { verb: v, sel: v === "scroll" ? a.scroll?.to : a[v] } : null; };
const setSel = (a, verb, sel) => { if (verb === "scroll") a.scroll = { ...a.scroll, to: sel }; else a[verb] = sel; };
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/**
 * Applies dry-run problems to the draft. For a broken selector: the next untried candidate replaces
 * it everywhere in the scene; with none left the step becomes optional and is flagged.
 * Console noise and failed third-party requests on remote sites are added to the ignore lists.
 * Returns {changed, flagged: [..]}.
 */
export function repairDraft(draft, problems) {
  const flagged = [];
  let changed = false;
  const sb = draft.storyboard;
  for (const p of problems) {
    const scene = sb.scenes.find((s) => s.id === p.scene);
    if (!scene) continue;
    if ((p.kind === "selector" || p.kind === "action") && p.step) {
      const a = scene.actions?.[p.step - 1], cur = a && selOf(a);
      if (!cur) continue;
      const pool = draft.alts[scene.id]?.[p.step - 1] || [];
      const tried = ((draft.tried ||= {})[`${scene.id}:${JSON.stringify(cur.sel)}`] ||= []);
      const next = pool.find((c) => !same(c, cur.sel) && !tried.some((x) => same(x, c)));
      if (next !== undefined) {
        tried.push(next);
        for (const b of scene.actions) { const s = selOf(b); if (s && same(s.sel, cur.sel)) setSel(b, s.verb, next); }
        draft.tried[`${scene.id}:${JSON.stringify(next)}`] = [...tried, cur.sel];
        changed = true;
      } else if (!a.optional) {
        for (const b of scene.actions) { const s = selOf(b); if (s && same(s.sel, cur.sel)) b.optional = true; }
        flagged.push(`${scene.id} step ${p.step} (${cur.verb} ${typeof cur.sel === "string" ? cur.sel : JSON.stringify(cur.sel)}): not found in the dry run; marked optional — fix or remove it`);
        changed = true;
      }
    } else if (p.kind === "request" && sb.check.ignoreRequests) {
      const m = /https?:\/\/([^/\s]+)/.exec(p.message);
      const host = m?.[1];
      const own = sb.baseUrl && host === new URL(sb.baseUrl).host;
      if (host && !own) { const re = host.replace(/\./g, "\\."); if (!sb.check.ignoreRequests.includes(re)) { sb.check.ignoreRequests.push(re); changed = true; } }
      else flagged.push(`${scene.id}: ${p.message}`);
    } else if (p.kind !== "console" || !sb.check.ignoreConsole) flagged.push(`${scene.id}${p.step ? ` step ${p.step}` : ""}: ${p.kind}: ${p.message}`);
  }
  return { changed, flagged };
}

// relative when it is close by, absolute otherwise
export const nearPath = (from, to) => { const r = path.relative(from, to) || "."; return r.startsWith(`..${path.sep}..${path.sep}..`) ? to : r; };

export function toYaml(draft, { source, flagged = [], verified } = {}) {
  const head = [
    `# Draft storyboard generated by \`dvk init --from ${source}\`. Review it before building:`,
    `#   dvk review        key frames in seconds        dvk build        the video`,
    ...draft.notes.map((n) => `# - ${n}`),
    ...(verified === true ? ["# - dry run: every selector resolved (dvk check --dry-run)."] : verified === false ? ["# - dry run: FAILED, see the flagged steps below."] : ["# - dry run: not run (no browser scenes)."]),
    ...flagged.map((f) => `# ! ${f}`),
  ];
  return head.join("\n") + "\n" + YAML.stringify(draft.storyboard, { lineWidth: 0, aliasDuplicateObjects: false });
}

/**
 * The whole command. deps are injected so it can be tested without a network:
 *   launchBrowser, serveStatic(dir) → {url, close}, preflight(sb, {log}), loadStoryboard(file, opts)
 */
export async function initFrom(source, { dir, lang = "en", style, duration, llm, url, pages = 4, force = false, log = console.log, deps, authFile } = {}) {
  const isUrl = /^https?:\/\//i.test(source);
  if (!isUrl && !fs.existsSync(source)) throw new Error(`--from: ${source} is neither a URL nor an existing path`);
  let info, serve = null, closers = [];
  const browser = await deps.launchBrowser();
  try {
    if (isUrl) {
      log(`init: crawling ${source} (up to ${pages} same-origin pages)`);
      info = await crawlSite(source, { browser, maxPages: pages, log });
    } else {
      info = scanRepo(source);
      log(`init: read ${path.relative(process.cwd(), info.dir) || "."}: ${info.fileCount} files, ${info.features.length} features, ${info.commands.length} commands, ${info.routes.length} routes${info.clis.length ? `, CLI ${info.clis.join("/")}` : ""}`);
      if (url) {
        log(`init: crawling ${url}`);
        info.site = await crawlSite(url, { browser, maxPages: pages, log, extraPaths: info.routes.filter((r) => !r.kind.startsWith("http-") && !/[:[*]/.test(r.path)).slice(0, pages).map((r) => r.path) });
      } else if (info.staticDir) {
        const abs = path.join(info.dir, info.staticDir);
        const srv = await deps.serveStatic(abs);
        closers.push(srv.close);
        log(`init: static page found in ${info.staticDir}/, crawling it locally`);
        info.site = await crawlSite(srv.url + "/", { browser, maxPages: pages, log });
        info.site.pages.forEach((p) => { p.path = p.path === "/" ? "/index.html" : p.path; });
        serve = abs;
      }
    }
  } finally { for (const c of closers) await c(); await browser.close().catch(() => {}); }

  // a repo with no README title or package name takes its name from the page it serves
  if (info.kind === "repo" && info.site) {
    if (!info.named) Object.assign(info, { title: info.site.title, name: info.site.name });
    info.tagline ||= info.site.tagline;
  }
  const name = slug(info.name || info.title);
  dir = path.resolve(dir || `${name}-demo`);
  const file = path.join(dir, "storyboard.yaml");
  if (fs.existsSync(file) && !force) throw new Error(`${file} exists (use --force)`);
  fs.mkdirSync(dir, { recursive: true });
  const draft = draftStoryboard(info, { lang, style: style || "clean", duration, serve: serve ? nearPath(dir, serve) : undefined });
  if (llm && llm !== "off") {
    const r = await refineWithGemini(info, draft, { lang, duration, authFile });
    log(r.ok ? `init: Gemini rewrote the narration of ${r.applied} scene(s)` : `init: ${r.why}; keeping the template narration`);
  }

  // dry run → repair → dry run … (at most 4 rounds)
  let verified = null, flagged = [];
  const hasBrowser = draft.storyboard.scenes.some((s) => s.type === "browser");
  for (let round = 1; hasBrowser && round <= 4; round++) {
    fs.writeFileSync(file, toYaml(draft, { source, flagged, verified }));
    const sb = deps.loadStoryboard(file, {});
    const quiet = [];
    const pf = await deps.preflight(sb, { log: (m) => quiet.push(m), cache: false });
    if (pf.ok) { verified = true; log(`init: dry run passed${round > 1 ? ` after ${round - 1} repair round(s)` : ""}`); break; }
    const rep = repairDraft(draft, pf.problems);
    flagged.push(...rep.flagged.filter((f) => !flagged.includes(f)));
    verified = false;
    log(`init: dry run found ${pf.problems.length} problem(s); ${rep.changed ? "repairing" : "nothing left to repair"}`);
    if (!rep.changed) break;
  }
  fs.writeFileSync(file, toYaml(draft, { source, flagged, verified }));
  deps.loadStoryboard(file, {});   // the draft must at least parse
  return { file, dir, info, draft, verified, flagged };
}
