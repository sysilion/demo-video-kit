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
    for (const id of ["dvk-lt", "dvk-badge", "dvk-step"]) { const el = document.getElementById(id); if (el && vis(el) && (id !== "dvk-lt" || el.classList.contains("on"))) add(id.slice(4), el); }
    document.querySelectorAll(".scene .kicker, .scene h1, .scene .sub, .scene ul.bul li.show, .scene .stagetitle").forEach((el) => {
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
