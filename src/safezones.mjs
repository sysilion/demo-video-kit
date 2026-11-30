// Short-form safe zones: areas covered by the TikTok / Reels / Shorts UI (captions, buttons,
// account name, progress bar). Rects are in a 1080x1920 (9:16) or 1080x1080 (1:1) frame and
// scale to the actual output size. Approximate and conservative; override in the storyboard:
//   safeZones: { tiktok: [{name: right, x: 930, y: 700, w: 150, h: 740}] }
//   outputs: { formats: [{aspect: 9x16, platforms: [tiktok, shorts]}] }

export const ZONES = {
  "9x16": {
    tiktok: [{ name: "top bar", x: 0, y: 0, w: 1080, h: 130 }, { name: "caption + nav", x: 0, y: 1440, w: 1080, h: 480 },
      { name: "action buttons", x: 940, y: 700, w: 140, h: 740 }],
    reels: [{ name: "top bar", x: 0, y: 0, w: 1080, h: 220 }, { name: "caption + nav", x: 0, y: 1500, w: 1080, h: 420 },
      { name: "action buttons", x: 960, y: 900, w: 120, h: 600 }],
    shorts: [{ name: "top bar", x: 0, y: 0, w: 1080, h: 160 }, { name: "title + channel", x: 0, y: 1540, w: 1080, h: 380 },
      { name: "action buttons", x: 950, y: 860, w: 130, h: 680 }],
  },
  "1x1": {
    feed: [{ name: "top", x: 0, y: 0, w: 1080, h: 60 }, { name: "bottom", x: 0, y: 960, w: 1080, h: 120 }],
  },
  "4x5": {
    feed: [{ name: "top", x: 0, y: 0, w: 1080, h: 70 }, { name: "bottom", x: 0, y: 1210, w: 1080, h: 140 }],
  },
};
const DEFAULT_PLATFORMS = { "9x16": ["tiktok", "reels", "shorts"], "1x1": ["feed"], "4x5": ["feed"] };
const REF = { "9x16": [1080, 1920], "1x1": [1080, 1080], "4x5": [1080, 1350] };

// → [{platform, name, x, y, w, h}] in output pixels
export function zonesFor(fmt, size, custom = {}) {
  if (fmt.safeZones === false || fmt.platforms === false) return [];
  const table = { ...(ZONES[fmt.aspect] || {}), ...custom };
  const platforms = fmt.platforms ?? DEFAULT_PLATFORMS[fmt.aspect] ?? [];
  const [rw, rh] = REF[fmt.aspect] || [size.w, size.h];
  const sx = size.w / rw, sy = size.h / rh;
  return platforms.flatMap((p) => {
    if (!table[p]) throw new Error(`unknown safe-zone platform "${p}" (have: ${Object.keys(table).join(", ")})`);
    return table[p].map((z) => ({ platform: p, name: z.name, x: z.x * sx, y: z.y * sy, w: z.w * sx, h: z.h * sy }));
  });
}

export const intersects = (a, b, tol = 2) =>
  a.x + a.w > b.x + tol && b.x + b.w > a.x + tol && a.y + a.h > b.y + tol && b.y + b.h > a.y + tol;

// Where captions may go: above every bottom band, clear of side columns.
export function captionArea(zones, size) {
  const bottom = Math.max(0, ...zones.filter((z) => z.y + z.h >= size.h - 1 && z.w >= size.w * 0.5).map((z) => z.h));
  const side = Math.max(0, ...zones.filter((z) => z.w < size.w * 0.5).map((z) => z.w));
  return { bottom: bottom ? bottom + Math.round(size.h * 0.012) : 0, maxWidth: Math.round(size.w - 2 * (side + size.w * 0.03)) };
}

// Map a rect from recording-viewport pixels into an output frame using the layout geometry.
export const mapRect = (r, g) => ({ x: g.ox + r.x * g.s, y: g.oy + r.y * g.s, w: r.w * g.s, h: r.h * g.s });

// boxes: [{scene, t, kind, text, x, y, w, h}] (viewport px) → intrusions
export function findIntrusions(boxes, zones, geom, size) {
  const out = [], seen = new Set();
  for (const b of boxes) {
    const m = mapRect(b, geom);
    // only what is actually inside the frame (crop layouts cut parts away)
    if (m.x + m.w <= 0 || m.y + m.h <= 0 || m.x >= size.w || m.y >= size.h) continue;
    for (const z of zones) {
      if (!intersects(m, z)) continue;
      const key = `${b.scene}|${b.kind}|${b.text}|${z.platform}|${z.name}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({ scene: b.scene, t: b.t, kind: b.kind, text: (b.text || "").slice(0, 40), platform: z.platform, zone: z.name });
    }
  }
  return out;
}
