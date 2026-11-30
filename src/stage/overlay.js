// Injected into every recorded page. Draws a visible cursor with click ripples, element
// highlight/spotlight, lower-third labels and a corner badge on a layer that lives on <html>
// (outside <body>), so zooming <body> never moves or scales the overlay itself.
(() => {
  if (window.__dvk) return;
  const css = `
  :root{--E:var(--ease-expo,cubic-bezier(.16,1,.3,1))}
  #dvk-layer{position:fixed;inset:0;pointer-events:none;z-index:2147483647;font-family:var(--dvk-font, "Pretendard","Apple SD Gothic Neo","Noto Sans KR","Noto Sans CJK KR",ui-sans-serif,system-ui,-apple-system,sans-serif)}
  #dvk-cursor{position:absolute;left:0;top:0;width:34px;height:34px;transform:translate(-200px,-200px);will-change:transform;
    filter:drop-shadow(0 2px 4px rgba(0,0,0,.45));transition:opacity .3s var(--ease-expo,cubic-bezier(.16,1,.3,1))}
  #dvk-cursor svg{transform:scale(var(--dvk-cursor-scale,1));transform-origin:4px 3px}
  #dvk-cursor.press svg{transform:scale(.86);transform-origin:4px 3px}
  .dvk-ripple{position:absolute;width:24px;height:24px;margin:-12px 0 0 -12px;border-radius:50%;border:3px solid var(--dvk-accent,#a78bfa);
    background:color-mix(in srgb,var(--dvk-accent,#a78bfa) 25%,transparent);animation:dvk-rip .65s var(--ease-expo,cubic-bezier(.16,1,.3,1)) forwards}
  @keyframes dvk-rip{to{transform:scale(3.4);opacity:0}}
  .dvk-hl{position:absolute;border:4px solid var(--dvk-accent,#a78bfa);border-radius:12px;box-shadow:0 0 0 6px color-mix(in srgb,var(--dvk-accent,#a78bfa) 28%,transparent),0 10px 40px rgba(0,0,0,.35);
    opacity:0;transform:scale(1.06);transition:opacity .4s var(--E), transform .5s var(--ease-spring,cubic-bezier(.34,1.56,.64,1)), left .25s var(--E), top .25s var(--E), width .25s var(--E), height .25s var(--E)}
  .dvk-hl.on{transform:none}
  .dvk-hl.on{opacity:1}
  .dvk-hl .lbl{position:absolute;left:-4px;top:-50px;white-space:nowrap;background:var(--dvk-accent,#a78bfa);color:#111;font-weight:700;font-size:22px;padding:6px 14px;border-radius:9px}
  .dvk-spot{position:absolute;border-radius:14px;box-shadow:0 0 0 200vmax rgba(5,5,10,.62);opacity:0;transition:opacity .45s var(--E), left .3s var(--E), top .3s var(--E), width .3s var(--E), height .3s var(--E)}
  .dvk-spot.on{opacity:1}
  #dvk-lt{position:absolute;left:72px;bottom:var(--dvk-lt-bottom,190px);display:flex;flex-direction:column;gap:4px;padding:18px 30px 18px 26px;
    background:rgba(12,12,18,.86);border-left:8px solid var(--dvk-accent,#a78bfa);border-radius:6px 14px 14px 6px;color:#fff;
    transform:translateX(-120%);opacity:0;transition:transform .7s var(--E),opacity .5s var(--E);box-shadow:0 12px 40px rgba(0,0,0,.35)}
  #dvk-lt.on{transform:none;opacity:1}
  #dvk-lt b{font-size:34px;font-weight:750;letter-spacing:-.01em}#dvk-lt span{font-size:24px;color:#cfcbd8}
  #dvk-step{position:absolute;top:26px;left:30px;display:none;align-items:center;gap:12px;font-size:22px;font-weight:650;color:#fff;background:rgba(12,12,18,.8);padding:8px 18px 8px 8px;border-radius:999px}
  #dvk-step i{font-style:normal;display:grid;place-items:center;width:34px;height:34px;border-radius:50%;background:var(--dvk-accent,#a78bfa);color:#111;font-weight:800}
  @media (max-aspect-ratio:1/1){#dvk-step{top:10vh}#dvk-badge{top:10vh;right:15vw}#dvk-lt{bottom:30vh;left:6vw}}
  /* keyword pop-ups and reaction stickers (text/emoji only) */
  .dvk-pop{position:absolute;display:flex;flex-direction:column;align-items:center;gap:.6vmin;transform:translate(-50%,-50%) rotate(var(--rot,0deg)) scale(0);opacity:0;
    animation:dvk-pop-in .42s var(--ease-spring,cubic-bezier(.34,1.56,.64,1)) forwards}
  .dvk-pop.out{animation:dvk-pop-out .22s cubic-bezier(.55,0,1,.45) forwards}
  @keyframes dvk-pop-in{0%{opacity:0;transform:translate(-50%,-50%) rotate(var(--rot,0deg)) scale(.2)}60%{opacity:1;transform:translate(-50%,-50%) rotate(var(--rot,0deg)) scale(calc(var(--pop-scale,1) * 1.16))}
    to{opacity:1;transform:translate(-50%,-50%) rotate(var(--rot,0deg)) scale(var(--pop-scale,1))}}
  @keyframes dvk-pop-out{from{opacity:1;transform:translate(-50%,-50%) rotate(var(--rot,0deg)) scale(var(--pop-scale,1))}to{opacity:0;transform:translate(-50%,-50%) rotate(var(--rot,0deg)) scale(.6)}}
  .dvk-pop .e{font-size:11vmin;line-height:1;filter:drop-shadow(0 .6vmin 0 rgba(0,0,0,.25))}
  .dvk-pop .t{font-size:var(--pop-size,6.2vmin);font-weight:900;letter-spacing:-.02em;line-height:1.1;padding:.22em .55em;border-radius:.28em;white-space:nowrap;
    background:var(--pop-bg,#141414);color:var(--pop-fg,#fff);box-shadow:.12em .12em 0 var(--pop-accent,var(--dvk-accent,#a78bfa))}
  [data-dvk-look=whiteboard] .dvk-pop .t{background:transparent;color:var(--accent2,#e03131);box-shadow:none;border:.08em solid currentColor;border-radius:.6em .4em .7em .35em;font-family:var(--font)}
  [data-dvk-look=keynote] .dvk-pop .t{background:rgba(20,20,22,.7);backdrop-filter:blur(12px);font-weight:600;box-shadow:none}
  [data-dvk-look=news] .dvk-pop .t{background:var(--dvk-accent,#ef4444);color:#fff;border-radius:3px;box-shadow:none;text-transform:uppercase;letter-spacing:.04em}
  [data-dvk-look=crt] .dvk-pop .t{background:#020c05;color:#8dffa8;border:3px solid #8dffa8;border-radius:0;box-shadow:0 0 18px rgba(57,255,106,.5);font-family:var(--mono,monospace)}
  [data-dvk-look=meme] .dvk-pop .t{text-shadow:none}
  /* chrome: news headline bar + ticker */
  #dvk-head{position:absolute;left:0;right:0;top:0;height:8.4vh;display:flex;align-items:stretch;background:rgba(6,12,28,.94);border-bottom:.45vh solid var(--dvk-accent,#ef4444);
    color:#fff;font-weight:750;font-size:3.2vh;letter-spacing:-.005em;transform:translateY(-100%);animation:dvk-down .5s var(--E) .1s forwards}
  #dvk-head .lab{display:flex;align-items:center;padding:0 2.2vw;background:var(--dvk-accent,#ef4444);font-weight:850;letter-spacing:.12em;font-size:2.7vh}
  #dvk-head .hl{display:flex;align-items:center;padding:0 2vw;white-space:nowrap;overflow:hidden}
  #dvk-head .clk{margin-left:auto;display:flex;align-items:center;padding:0 2vw;color:#c7cbe0;font-weight:600;font-variant-numeric:tabular-nums}
  @keyframes dvk-down{to{transform:none}}
  #dvk-tick{position:absolute;left:0;right:0;bottom:0;height:6vh;display:flex;align-items:center;overflow:hidden;background:#f4f4f6;color:#0a1228;font-weight:700;font-size:2.6vh;white-space:nowrap}
  #dvk-tick .tag{flex:none;height:100%;display:flex;align-items:center;padding:0 1.6vw;background:#0a1228;color:#fbbf24;font-weight:850;letter-spacing:.1em;z-index:1}
  #dvk-tick .run{display:inline-block;padding-left:2vw;animation:dvk-tick var(--tick-dur,40s) linear infinite;animation-delay:var(--tick-delay,0s)}
  #dvk-tick .run span{margin-right:3vw}#dvk-tick .run span::before{content:"▪";color:var(--dvk-accent,#ef4444);margin-right:1vw}
  @keyframes dvk-tick{to{transform:translateX(-50%)}}
  /* chrome: CRT scanlines, flicker, curvature shading */
  #dvk-crt{position:absolute;inset:0;background:repeating-linear-gradient(to bottom,rgba(0,0,0,.28) 0,rgba(0,0,0,.28) 1px,transparent 2px,transparent 4px);mix-blend-mode:multiply;animation:dvk-flick 3.2s steps(1) infinite}
  #dvk-crt::after{content:"";position:absolute;inset:0;background:radial-gradient(ellipse at center,transparent 58%,rgba(0,0,0,.55) 100%);box-shadow:inset 0 0 8vmin rgba(0,0,0,.7)}
  @keyframes dvk-flick{0%{opacity:.95}7%{opacity:.82}8%{opacity:.95}53%{opacity:.9}54%{opacity:.97}}
  /* chrome: meme top bar */
  #dvk-meme{position:absolute;left:0;right:0;top:12.5vh;min-height:9vh;display:flex;align-items:center;justify-content:center;padding:1.6vh 6vw;background:#000;color:#fff;
    font:900 4.4vh/1.15 "Impact","Arial Black",var(--dvk-font,sans-serif);text-align:center;letter-spacing:.01em;text-transform:uppercase;word-break:keep-all;
    transform:scaleY(0);transform-origin:top;animation:dvk-bar .35s var(--ease-spring,cubic-bezier(.34,1.56,.64,1)) forwards}
  @keyframes dvk-bar{to{transform:none}}
  @media (min-aspect-ratio:1/1){#dvk-meme{top:0;min-height:11vh;font-size:5.4vh;padding:1.4vh 8vw}}
  #dvk-badge{position:absolute;top:26px;right:30px;font-size:20px;font-weight:500;color:#e6e2da;background:rgba(0,0,0,.55);padding:7px 16px;border-radius:999px;display:none}
  `;
  const S = (window.__dvk = { cursor: { x: -200, y: -200 }, zoom: { s: 1, tx: 0, ty: 0 } });
  let layer;
  function ensure() {
    if (layer && layer.isConnected) return layer;
    const st = document.createElement("style");
    st.textContent = css;
    document.documentElement.appendChild(st);
    layer = document.createElement("div");
    layer.id = "dvk-layer";
    layer.innerHTML = `<div id="dvk-lt"><b></b><span></span></div><div id="dvk-badge"></div><div id="dvk-step"><i></i><span></span></div>
      <div id="dvk-cursor" style="opacity:0"><svg width="34" height="34" viewBox="0 0 34 34"><path d="M4 3 L4 27 L10.5 21 L15 31 L19.5 29 L15 19.5 L24 19.5 Z"
      fill="#fff" stroke="#111" stroke-width="2" stroke-linejoin="round"/></svg></div>`;
    document.documentElement.appendChild(layer); // sibling of <body>: unaffected by body zoom
    return layer;
  }
  const $ = (id) => (ensure(), document.getElementById(id));
  const moveCursor = (x, y) => {
    S.cursor = { x, y };
    const c = $("dvk-cursor");
    c.style.opacity = 1;
    c.style.transform = `translate(${x - 4}px,${y - 3}px)`;
  };
  addEventListener("mousemove", (e) => moveCursor(e.clientX, e.clientY), true);
  addEventListener("mousedown", (e) => {
    $("dvk-cursor").classList.add("press");
    const r = document.createElement("div");
    r.className = "dvk-ripple";
    r.style.left = e.clientX + "px"; r.style.top = e.clientY + "px";
    ensure().appendChild(r);
    setTimeout(() => r.remove(), 800);
  }, true);
  addEventListener("mouseup", () => $("dvk-cursor").classList.remove("press"), true);

  const resolveEl = (sel) => typeof sel === "string" ? (document.querySelector(sel) || findText(sel)) : sel;
  function findText(text) {
    if (!text) return null;
    const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let n; (n = w.nextNode());) if (n.textContent.includes(text)) return n.parentElement;
    return null;
  }
  // Boxes that follow their element through scrolls and zooms.
  const tracked = new Set();
  function track(box, el, pad) {
    const upd = () => {
      if (!box.isConnected) return tracked.delete(upd);
      const r = el.getBoundingClientRect();
      Object.assign(box.style, { left: r.left - pad + "px", top: r.top - pad + "px", width: r.width + 2 * pad + "px", height: r.height + 2 * pad + "px" });
    };
    tracked.add(upd); upd();
  }
  (function loop() { tracked.forEach((f) => f()); requestAnimationFrame(loop); })();

  S.highlight = (sel, { label = "", pad = 8 } = {}) => {
    const el = resolveEl(sel); if (!el) return false;
    const box = document.createElement("div");
    box.className = "dvk-hl";
    if (label) box.innerHTML = `<div class="lbl"></div>`, (box.firstChild.textContent = label);
    ensure().appendChild(box);
    track(box, el, pad);
    requestAnimationFrame(() => box.classList.add("on"));
    return true;
  };
  S.spotlight = (sel, { pad = 14 } = {}) => {
    const el = resolveEl(sel); if (!el) return false;
    const box = document.createElement("div");
    box.className = "dvk-spot";
    ensure().insertBefore(box, ensure().firstChild);
    track(box, el, pad);
    requestAnimationFrame(() => box.classList.add("on"));
    return true;
  };
  S.clearMarks = () => document.querySelectorAll(".dvk-hl,.dvk-spot").forEach((b) => {
    b.classList.remove("on"); setTimeout(() => b.remove(), 500);
  });
  S.lowerThird = (title, sub = "") => {
    const lt = $("dvk-lt");
    if (!title) return lt.classList.remove("on");
    lt.querySelector("b").textContent = title;
    lt.querySelector("span").textContent = sub;
    lt.querySelector("span").style.display = sub ? "" : "none";
    lt.classList.add("on");
  };
  S.step = (n, title) => { const s = $("dvk-step"); s.querySelector("i").textContent = n; s.querySelector("span").textContent = title || `Step ${n}`; s.style.display = "flex"; };
  S.badge = (text) => { const b = $("dvk-badge"); b.textContent = text || ""; b.style.display = text ? "block" : "none"; };

  // Keyword pop-up / reaction sticker. pos: center top bottom left right tl tr bl br, or [x%, y%].
  const POS = { center: [50, 46], top: [50, 27], bottom: [50, 64], left: [27, 46], right: [73, 46], tl: [27, 28], tr: [73, 28], bl: [27, 64], br: [73, 64] };
  let popN = 0;
  S.pop = (p, style = {}) => {
    const el = document.createElement("div");
    el.className = "dvk-pop";
    const vertical = innerHeight > innerWidth;
    let [x, y] = Array.isArray(p.pos) ? p.pos : POS[p.pos || "center"] || POS.center;
    if (vertical && !Array.isArray(p.pos)) { x = 50 + (x - 50) * 0.7; y = y < 40 ? Math.max(y, 30) : y > 55 ? Math.min(y, 62) : y; }
    el.style.left = x + "%"; el.style.top = y + "%";
    el.style.setProperty("--rot", `${p.rotate ?? [-4, 3, -2, 5, -3][popN++ % 5]}deg`);
    if (style.scale || p.scale) el.style.setProperty("--pop-scale", String((p.scale ?? 1) * (style.scale ?? 1)));
    for (const [k, v] of [["--pop-bg", p.background ?? style.background], ["--pop-fg", p.color ?? style.color], ["--pop-accent", p.accent ?? style.accent]]) if (v) el.style.setProperty(k, v);
    if (p.emoji) { const e = document.createElement("div"); e.className = "e"; e.textContent = p.emoji; el.appendChild(e); }
    if (p.text) { const t = document.createElement("div"); t.className = "t"; t.textContent = p.text; el.appendChild(t); }
    ensure().appendChild(el);
    const hold = (p.hold ?? 1.5) * 1000;
    setTimeout(() => { el.classList.add("out"); setTimeout(() => el.remove(), 260); }, hold);
    if (p.punch ?? style.punch) S.punch();
    return true;
  };
  // Zoom punch: a quick scale bump. Uses the independent `scale` property so it composes with zoomTo().
  S.punch = (amount = 1.07, ms = 320) => {
    const t = document.getElementById("root") || document.body;
    t.animate([{ scale: "1" }, { scale: String(amount), offset: 0.35 }, { scale: "1" }], { duration: ms, easing: "cubic-bezier(.34,1.56,.64,1)" });
  };
  // Persistent furniture for a look: {look, headline, label, ticker: [..], tickerOffset, scanlines, tint, memeBars, top, stage}
  S.chrome = (c = {}) => {
    const L = ensure();
    if (c.look) document.documentElement.setAttribute("data-dvk-look", c.look);
    for (const id of ["dvk-head", "dvk-tick", "dvk-crt", "dvk-meme"]) document.getElementById(id)?.remove();
    if (c.headline && c.headlineText) {
      const h = document.createElement("div"); h.id = "dvk-head";
      h.innerHTML = `<div class="lab"></div><div class="hl"></div><div class="clk"></div>`;
      h.querySelector(".lab").textContent = c.label || "BRIEF";
      h.querySelector(".hl").textContent = c.headlineText;
      h.querySelector(".clk").textContent = c.clock || "";
      L.insertBefore(h, L.firstChild);
    }
    if (c.ticker && c.tickerItems?.length) {
      const t = document.createElement("div"); t.id = "dvk-tick";
      const items = [...c.tickerItems, ...c.tickerItems];
      t.innerHTML = `<div class="tag"></div><div class="run"></div>`;
      t.querySelector(".tag").textContent = c.tickerTag || "LATEST";
      const run = t.querySelector(".run");
      for (const it of [...items, ...items]) { const s = document.createElement("span"); s.textContent = it; run.appendChild(s); }
      t.style.setProperty("--tick-dur", `${Math.max(20, c.tickerItems.length * 9)}s`);
      t.style.setProperty("--tick-delay", `${-(c.tickerOffset || 0)}s`);
      L.insertBefore(t, L.firstChild);
      document.documentElement.style.setProperty("--dvk-lt-bottom", "17vh");
    }
    if (c.scanlines) { const s = document.createElement("div"); s.id = "dvk-crt"; L.insertBefore(s, L.firstChild); }
    if (c.tint && !c.stage && document.body) document.body.style.filter = "sepia(1) hue-rotate(65deg) saturate(2.3) brightness(.86) contrast(1.15)";
    if (c.memeBars && c.top) { const m = document.createElement("div"); m.id = "dvk-meme"; m.textContent = c.top; L.insertBefore(m, L.firstChild); }
  };
  // Smooth zoom: scale <body> so the target's centre lands in the viewport centre,
  // clamped so we never show past the page edges.
  S.zoomTo = (target, { scale = 1.8, ms = 900 } = {}) => {
    const b = document.body, W = innerWidth, H = innerHeight;
    const prev = b.style.transform;
    b.style.transition = "none"; b.style.transform = "none"; b.style.transformOrigin = "0 0";
    let r;
    if (Array.isArray(target)) r = { left: target[0], top: target[1], width: target[2], height: target[3] };
    else { const el = resolveEl(target); if (!el) { b.style.transform = prev; return false; } r = el.getBoundingClientRect(); }
    const br = b.getBoundingClientRect();
    if (scale === "fit") scale = Math.min(W / (r.width + 120), H / (r.height + 120), 3);
    const s = Math.max(1, scale);
    const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
    let tx = W / 2 - br.left - s * (cx - br.left), ty = H / 2 - br.top - s * (cy - br.top);
    // shown region in untransformed viewport coords must stay inside [0,W]x[0,H]
    const minT = (V, bo) => V - bo - s * (V - bo), maxT = (bo) => -bo + s * bo;
    tx = Math.min(Math.max(tx, minT(W, br.left)), maxT(br.left));
    ty = Math.min(Math.max(ty, minT(H, br.top)), maxT(br.top));
    b.style.transform = prev; void b.offsetWidth;
    // translate() on a CSS-zoomed body is in zoomed units
    const z = parseFloat(getComputedStyle(b).zoom) || 1;
    b.style.transition = `transform ${ms}ms var(--ease-cam, cubic-bezier(.65,0,.35,1))`;
    b.style.transform = `translate(${tx / z}px,${ty / z}px) scale(${s})`;
    S.zoom = { s, tx, ty };
    return true;
  };
  S.unzoom = ({ ms = 800 } = {}) => {
    const b = document.body;
    b.style.transition = `transform ${ms}ms var(--ease-cam, cubic-bezier(.65,0,.35,1))`;
    b.style.transform = "translate(0px,0px) scale(1)";
    S.zoom = { s: 1, tx: 0, ty: 0 };
  };
  // Redact text matching patterns (e.g. tokens) in text nodes and inputs, continuously.
  S.mask = (patterns, replacement = "••••••") => {
    const res = patterns.map((p) => new RegExp(p, "g"));
    const fix = (root) => {
      const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
      for (let n; (n = w.nextNode());) {
        let t = n.textContent, o = t;
        for (const re of res) t = t.replace(re, replacement);
        if (t !== o) n.textContent = t;
      }
    };
    const go = () => document.body && fix(document.body);
    go();
    new MutationObserver(go).observe(document.documentElement, { subtree: true, childList: true, characterData: true });
  };
  // On-screen text boxes (for short-form safe-zone checks): overlay labels plus stage text,
  // measured per text line so centred short text isn't reported as full-width.
  S.boxes = () => {
    const out = [];
    const vis = (el) => { const cs = getComputedStyle(el); return cs.display !== "none" && cs.visibility !== "hidden" && parseFloat(cs.opacity) > 0.05; };
    const add = (kind, el, text) => {
      for (const r of el.getClientRects()) if (r.width > 2 && r.height > 2)
        out.push({ kind, text: (text ?? el.textContent ?? "").trim().slice(0, 60), x: r.left, y: r.top, w: r.width, h: r.height });
    };
    document.querySelectorAll(".dvk-hl.on").forEach((b) => { add("highlight", b, b.textContent || "highlight"); });
    document.querySelectorAll(".dvk-pop:not(.out) .t, .dvk-pop:not(.out) .e").forEach((el) => add("pop", el));
    for (const id of ["dvk-head", "dvk-meme"]) { const el = document.getElementById(id); if (el) add(id.slice(4), el); }
    for (const id of ["dvk-lt", "dvk-badge", "dvk-step"]) { const el = document.getElementById(id); if (el && vis(el) && (id !== "dvk-lt" || el.classList.contains("on"))) add(id.slice(4), el); }
    document.querySelectorAll(".scene .kicker, .scene h1, .scene .sub, .scene ul.bul li.show, .scene .stagetitle, .scene.pl .big, .scene.pl .small").forEach((el) => {
      if (!vis(el)) return;
      const range = document.createRange();
      range.selectNodeContents(el);
      for (const r of range.getClientRects()) if (r.width > 2 && r.height > 2)
        out.push({ kind: "text", text: el.textContent.trim().slice(0, 60), x: r.left, y: r.top, w: r.width, h: r.height });
    });
    return out;
  };
  S.text = () => (document.body?.innerText || "") + "\n" + [...document.querySelectorAll("input,textarea")].map((i) => i.value).join("\n");
  S.theme = (vars) => { for (const [k, v] of Object.entries(vars || {})) document.documentElement.style.setProperty(k, v); };
})();
