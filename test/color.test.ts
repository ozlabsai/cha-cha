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
