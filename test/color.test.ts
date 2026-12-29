import { test } from "node:test";
import assert from "node:assert/strict";
import { el, lint, slide } from "./helpers.ts";

const id = "color.text-contrast";
const bounds = { x: 200, y: 200, width: 600, height: 100 };
const text = (color: string, style: object = {}) => el({ bounds, zIndex: 5, style: { color, ...style }, content: { text: "Hi" } });

test("text-contrast: pass, fail, large-text boundary", async () => {
  assert.equal((await lint(slide([text("#000000")]), id)).active.length, 0);
  assert.equal((await lint(slide([text("#888888", { fontSize: 23 })]), id)).active.length, 1);
  assert.equal((await lint(slide([text("#888888", { fontSize: 24 })]), id)).active.length, 0);
});

test("text-contrast: uses the containing fill, composites alpha, gives up on images", async () => {
  const behind = (p: object) => el({ bounds, type: "shape", zIndex: 1, ...p });
  assert.equal((await lint(slide([behind({ style: { fill: "#000000" } }), text("#000000")]), id)).active.length, 1);
  assert.equal((await lint(slide([behind({ style: { fill: "rgba(0,0,0,0.1)" } }), text("#000000")]), id)).active.length, 0);
  assert.deepEqual((await lint(slide([behind({ type: "image" }), text("#000000")]), id)).states, ["insufficient-data"]);
});

test("text-contrast: invariant needs an approved exception", async () => {
  const s = slide([text("#eeeeee")]);
  const exception = { rule: id, reason: "watermark" };
  assert.equal((await lint(s, id, { exceptions: [exception] })).active.length, 1);
  assert.equal((await lint(s, id, { exceptions: [{ ...exception, approved: true }] })).active.length, 0);
});

test("text-contrast: the background is what sits behind the ink, not the empty text frame", async () => {
  const run = (inkWidth: number) => lint(slide([
    el({ type: "shape", zIndex: 0, style: { fill: "#000000" }, bounds: { x: 200, y: 200, width: 300, height: 60 } }),
    el({ zIndex: 1, bounds: { x: 200, y: 200, width: 400, height: 36 }, style: { color: "#ffffff" },
      content: { text: "Title", measured: { width: inkWidth, height: 36 } } }),
  ]), id);
  assert.deepEqual((await run(59.27)).states, ["pass"]);
  assert.deepEqual((await run(350)).states, ["insufficient-data"]); // ink straddles the card edge
});

test("text-contrast: glyph opacity fades the text, slide imagery is unknown until an opaque fill covers it", async () => {
  const faded = await lint(slide([text("#000000", { opacity: 0.1 })]), id);
  assert.equal(faded.active.length, 1);
  assert.equal(faded.active[0].evidence[0].observed, 1.25);

  const gradient = { color: "#ffffff", image: "linear-gradient(#000, #000)" };
  assert.deepEqual((await lint(slide([text("#ffffff")], { background: gradient }), id)).states, ["insufficient-data"]);
  const card = el({ bounds, type: "shape", zIndex: 1, style: { fill: "#000000" } });
  assert.deepEqual((await lint(slide([card, text("#ffffff")], { background: gradient }), id)).states, ["pass"]);
});

test("text-contrast: a translucent text box composites fill and glyphs as one layer", async () => {
  // White on a black box at 50% over white: glyphs stay white, the box reads mid-grey, 3.98:1 (large text needs 3).
  // Fading fill and glyphs separately would give 2.17:1.
  const box = text("#ffffff", { fill: "#000000", opacity: 0.5, fontSize: 24 });
  assert.deepEqual((await lint(slide([box]), id)).states, ["pass"]);
  const small = await lint(slide([text("#ffffff", { fill: "#000000", opacity: 0.5 })]), id);
  assert.equal(small.active[0].evidence[0].observed, 3.98);
});
