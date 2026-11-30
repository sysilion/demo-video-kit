import test from "node:test";
import assert from "node:assert/strict";
import { formatSize, layoutFor, masterAspect, xfadeName, ffmetadata } from "../src/compose.mjs";

const L = { width: 1920, height: 1080 }, V = { width: 1080, height: 1920 };

test("format sizes from a landscape or vertical master", () => {
  assert.deepEqual(formatSize("16x9", L), { w: 1920, h: 1080 });
  assert.deepEqual(formatSize("9x16", L), { w: 1080, h: 1920 });
  assert.deepEqual(formatSize("1x1", L), { w: 1080, h: 1080 });
  assert.deepEqual(formatSize("4x5", L), { w: 1080, h: 1350 });
  assert.deepEqual(formatSize("16x9", V), { w: 1920, h: 1080 });
  assert.equal(masterAspect(L), "16x9");
  assert.equal(masterAspect(V), "9x16");
});

test("layouts: same aspect is a no-op, crop and blur otherwise", () => {
  assert.equal(layoutFor({ aspect: "16x9" }, { w: 1920, h: 1080 }, L).filter, null);
  assert.match(layoutFor({ aspect: "9x16", fit: "crop", focus: 0 }, { w: 1080, h: 1920 }, L).filter, /^crop=608:1080:0:0,/);
  const blur = layoutFor({ aspect: "9x16" }, { w: 1080, h: 1920 }, L);
  assert.match(blur.filter, /boxblur/);
  assert.ok(blur.captionBottom > 200, "captions sit under the fitted video");
  assert.match(layoutFor({ aspect: "16x9" }, { w: 1920, h: 1080 }, V).filter, /scale=608:1080/, "vertical master pillarboxed");
});

test("xfade names and chapter metadata", () => {
  assert.equal(xfadeName("slide"), "slideleft");
  assert.equal(xfadeName("bogus"), "fade");
  assert.equal(ffmetadata("A=B", [{ title: "Intro", start: 0, end: 12.5 }]),
    ";FFMETADATA1\ntitle=A\\=B\n\n[CHAPTER]\nTIMEBASE=1/1000\nSTART=0\nEND=12500\ntitle=Intro\n");
});
