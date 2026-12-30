import { test } from "node:test";
import assert from "node:assert/strict";
import { applyFixes, applyOperations, revertFixes } from "../src/fix.ts";
import { normalize } from "../src/normalize.ts";
import type { Element } from "../src/types.ts";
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

/** A 100×100 "Hi" text box with a fixed id, as in the review repros. */
const box = (id: string, x: number, y: number, p: Partial<Element> = {}) =>
  el({ id, bounds: { x, y, width: 100, height: 100 }, content: { text: "Hi" }, ...p });
/** Unpainted shapes expose every anchor (text exposes one per axis), so near-alignment sees all edges. */
const shape = (id: string, x: number, y: number, p: Partial<Element> = {}) => box(id, x, y, { type: "shape", content: {}, ...p });
const one = (elements: Element[]) => deck([slide(elements, { id: "s" })]);
const xy = (p: { slides: { elements: Element[] }[] }, id: string) => {
  const b = p.slides[0].elements.find((e) => e.id === id)!.bounds;
  return [b.x, b.y];
};

test("applyOperations: a batch with a bad operation writes nothing", () => {
  const p = normalize(one([box("t", 100, 100)]));
  const move = (elementId: string) => ({ op: "move" as const, slideId: "s", elementId, to: { x: 123 } });
  assert.throws(() => applyOperations(p, [move("t"), move("missing")]), /unknown element/);
  assert.throws(() => applyOperations(p, [move("t"), { ...move("t"), to: { x: Number.NaN } }]), /invalid move/);
  assert.deepEqual(xy(p, "t"), [100, 100]);
});

test("applyOperations: undo of a style change deletes keys that were absent, even after a JSON round trip", () => {
  const p = normalize(one([box("t", 100, 100)]));
  const undo = applyOperations(p, [{ op: "set-style", slideId: "s", elementId: "t", to: { color: "#000" } }]);
  applyOperations(p, JSON.parse(JSON.stringify(undo)));
  assert.deepEqual(p.slides[0].elements[0].style, {});
});

const col = () => [shape("a", 120, 100), shape("b", 120, 300), shape("c", 124, 500)];

test("applyFixes never moves a locked element", async () => {
  const [a, b, c] = col();
  const r = await applyFixes(one([a, b, { ...c, locked: true }]));
  assert.equal(r.applied.length, 0);
  assert.deepEqual(xy(r.presentation, "c"), [124, 500]);
  assert.match(r.rejected[0].reason, /locked/);
});

test("applyFixes leaves an element alone when its near-alignment finding has an exception, even as a moved descendant", async () => {
  const kid = el({ id: "kid", type: "icon", parentId: "c", content: {}, bounds: { x: 164, y: 520, width: 40, height: 40 } });
  const input = one([...col(), kid, shape("d", 160, 700), shape("f", 160, 900)]);
  const r = await applyFixes(input, {}, { exceptions: [{ rule: NA, target: { elementId: "kid" }, reason: "intentional" }] });
  assert.equal(r.applied.length, 0);
  assert.deepEqual(xy(r.presentation, "kid"), [164, 520]);
  assert.deepEqual(xy(r.presentation, "c"), [124, 500]);
  assert.match(r.rejected[0].reason, /kid.*exception/);
});

test("applyFixes rejects a snap that turns a warning into a blocker, even when config displays the rule as info", async () => {
  // Snapping the image off x=0 ends its two-edge bleed: its out-of-bounds warning becomes a blocking error.
  const input = one([shape("a", 4, 200), shape("b", 4, 400), box("i", 0, -10, { type: "image", content: {} })]);
  for (const config of [{}, { rules: { "geometry.out-of-bounds": "info" as const } }]) {
    const r = await applyFixes(input, {}, config);
    assert.equal(r.applied.length, 0);
    assert.deepEqual(xy(r.presentation, "i"), [0, -10]);
    assert.match(r.rejected[0].reason, /introduces geometry\.out-of-bounds/);
  }
});

test("applyFixes applies both snaps of an element that is off on x and on y", async () => {
  const r = await applyFixes(one([box("a", 120, 100), box("b", 120, 300), box("c", 400, 500), box("d", 600, 500), box("t", 124, 504)]));
  assert.equal(r.applied.length, 2);
  assert.deepEqual(xy(r.presentation, "t"), [120, 500]);
});

test("applyFixes re-checks each fix after earlier ones: a snap that would now collide is not applied", async () => {
  // Each icon snap alone leaves 3px clear; both together overlap by 5px (icon×icon is not an overlap finding).
  const icon = (id: string, x: number) => box(id, x, 500, { type: "icon", content: {} });
  const input = one([shape("a", 128, 100), shape("b", 128, 300), shape("c", 223, 100), shape("d", 223, 300), icon("i", 120), icon("j", 231)]);
  const r = await applyFixes(input);
  const [ix] = xy(r.presentation, "i"), [jx] = xy(r.presentation, "j");
  assert.equal(r.applied.length, 1);
  assert.ok(ix + 100 <= jx, `icons collide: i at ${ix}, j at ${jx}`);
  assert.match(r.rejected[0].reason, /no longer safe/);
});
