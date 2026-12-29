import { test } from "node:test";
import assert from "node:assert/strict";
import { applyFixes, revertFixes } from "../src/fix.ts";
import { deck, el, lint, slide } from "./helpers.ts";

const NA = "geometry.near-alignment";
// Charts so a colliding move counts as an overlap (chart×chart is a defect pair; images and bare text are not).
const chart = (x: number, y: number, width = 600) => el({ type: "chart", bounds: { x, y, width, height: 100 } });
/** Three charts at x=120 and a fourth `x - 120` px off. */
const column = (x: number, width?: number) => [chart(120, 100, width), chart(120, 300, width), chart(120, 500, width), chart(x, 700, width)];
const bounds = (p: { slides: { elements: { bounds: unknown }[] }[] }) => p.slides.map((s) => s.elements.map((e) => e.bounds));

test("applyFixes: a safe snap is applied and resolves its diagnostic", async () => {
  const r = await applyFixes(deck([slide(column(124))]));
  assert.equal(r.applied.length, 1);
  assert.equal(r.presentation.slides[0].elements[3].bounds.x, 120);
  assert.equal((await lint(r.presentation, NA)).active.length, 0);
});

test("applyFixes: a snap that would introduce an overlap is rejected and the deck is unchanged", async () => {
  const input = deck([slide([...column(126), chart(0, 700, 126)])]);
  const r = await applyFixes(input, { safety: "review" });
  assert.equal(r.applied.length, 0);
  assert.equal(r.rejected.length, 1);
  assert.match(r.rejected[0].reason, /introduces geometry\.overlap/);
  assert.deepEqual(bounds(r.presentation), bounds(input));
});

test("revertFixes restores the exact original bounds", async () => {
  const input = deck([slide(column(123.37))]);
  const r = await applyFixes(input);
  assert.equal(r.applied.length, 1);
  assert.deepEqual(bounds(revertFixes(r.presentation, r.applied)), bounds(input));
});

test("applyFixes: a fix on slide A is not rejected because of problems on other slides", async () => {
  // Four identical slides form a layout streak. Fixing A shrinks it to B–D: a warning not on A must not block A's fix.
  const slides = [0, 1, 2, 3].map(() => slide(column(124, 10)));
  const r = await applyFixes(deck(slides));
  assert.equal(r.presentation.slides[0].elements[3].bounds.x, 120);
  assert.ok(r.applied.some((a) => a.fix.operations.every((o) => o.slideId === slides[0].id)));
});
