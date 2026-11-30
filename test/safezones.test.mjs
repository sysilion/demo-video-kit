import test from "node:test";
import assert from "node:assert/strict";
import { captionArea, findIntrusions, intersects, zonesFor } from "../src/safezones.mjs";
import { layoutFor } from "../src/compose.mjs";

const V = { w: 1080, h: 1920 };

test("zones per platform, scaled, configurable", () => {
  const all = zonesFor({ aspect: "9x16" }, V);
  assert.deepEqual([...new Set(all.map((z) => z.platform))], ["tiktok", "reels", "shorts"]);
  assert.equal(zonesFor({ aspect: "9x16", platforms: ["tiktok"] }, { w: 540, h: 960 })[1].h, 240, "scaled to output");
  assert.equal(zonesFor({ aspect: "16x9" }, { w: 1920, h: 1080 }).length, 0);
  assert.equal(zonesFor({ aspect: "9x16", safeZones: false }, V).length, 0);
  const custom = zonesFor({ aspect: "9x16", platforms: ["mine"] }, V, { mine: [{ name: "logo", x: 0, y: 0, w: 200, h: 200 }] });
  assert.equal(custom[0].name, "logo");
  assert.throws(() => zonesFor({ aspect: "9x16", platforms: ["myspace"] }, V), /unknown safe-zone platform/);
});

test("caption area clears the tallest bottom band and side buttons", () => {
  const a = captionArea(zonesFor({ aspect: "9x16" }, V), V);
  assert.ok(a.bottom >= 480, `bottom ${a.bottom}`);
  assert.ok(a.maxWidth <= 1080 - 2 * 140);
  assert.deepEqual(captionArea([], V), { bottom: 0, maxWidth: 1015 });
});

test("text boxes mapped through the 9:16 blur layout are checked against zones", () => {
  const geom = layoutFor({ aspect: "9x16" }, V, { width: 1920, height: 1080 }).geom;
  const zones = zonesFor({ aspect: "9x16", platforms: ["tiktok"] }, V);
  const boxes = [
    { scene: "a", t: 1, kind: "text", text: "centre", x: 700, y: 500, w: 500, h: 60 },        // middle: safe
    { scene: "a", t: 2, kind: "highlight", text: "Save", x: 1750, y: 600, w: 150, h: 60 },    // far right: under the buttons
    { scene: "a", t: 2, kind: "highlight", text: "Save", x: 1750, y: 600, w: 150, h: 60 },    // duplicate
  ];
  const hits = findIntrusions(boxes, zones, geom, V);
  assert.deepEqual(hits.map((h) => [h.kind, h.zone]), [["highlight", "action buttons"]]);
  assert.ok(intersects({ x: 0, y: 0, w: 10, h: 10 }, { x: 5, y: 5, w: 10, h: 10 }));
  assert.ok(!intersects({ x: 0, y: 0, w: 10, h: 10 }, { x: 9, y: 9, w: 10, h: 10 }), "within tolerance");
});
