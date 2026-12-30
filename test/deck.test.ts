import { test } from "node:test";
import assert from "node:assert/strict";
import type { Box } from "../src/types.ts";
import { deck, el, lint, slide } from "./helpers.ts";

const id = "deck.design-system-adherence";
const config = { designSystem: { colors: ["#000000"], fontFamilies: ["Inter"] } };
const s = (color: string, fontFamily = "inter") =>
  slide([el({ bounds: { x: 200, y: 200, width: 100, height: 100 }, style: { color, fontFamily, fill: "transparent" } })]);

test("design-system-adherence: pass, boundary, aggregated fail, no tokens", async () => {
  assert.equal((await lint(deck([s("#000000")]), id, config)).active.length, 0);
  assert.equal((await lint(deck([s("#060000")]), id, config)).active.length, 0);
  assert.equal((await lint(deck([s("#070000")]), id, config)).active.length, 1);
  const r = await lint(deck([s("#ff0000", "Comic"), s("#ff0000")]), id, config);
  assert.equal(r.active.length, 2);
  assert.equal(r.active[0].location.slideIds.length, 2);
  assert.deepEqual((await lint(deck([s("#000000")]), id)).states, ["insufficient-data"]);
});

test("slide-targeted exception does not suppress a deck finding spanning other slides", async () => {
  const a = slide([el({ bounds: { x: 200, y: 200, width: 400, height: 100 }, style: { color: "#ff00ff" } })]);
  const b = slide([el({ bounds: { x: 200, y: 200, width: 400, height: 100 }, style: { color: "#ff00ff" } })]);
  const p = deck([a, b], { designSystem: { colors: ["#000000"] } });
  const r = await lint(p, "deck.design-system-adherence", {
    exceptions: [{ rule: "deck.design-system-adherence", target: { slideId: a.id }, reason: "x" }],
  });
  assert.equal(r.active.length, 1);
});

const streak = "deck.layout-streak";
const titled = (title: string, body: Partial<Box> = {}) => slide([
  el({ role: "title", bounds: { x: 120, y: 80, width: 1680, height: 120 }, content: { text: title } }),
  el({ role: "body", bounds: { x: 120, y: 260, width: 1680, height: 700, ...body } }),
]);
const split = () => slide([
  el({ type: "image", bounds: { x: 0, y: 0, width: 960, height: 1080 } }),
  el({ bounds: { x: 1040, y: 200, width: 800, height: 600 } }),
]);

test("layout-streak: four identical layouts fail once, jitter included", async () => {
  const r = await lint(deck(["A", "B", "C", "D"].map((t) => titled(t))), streak);
  assert.equal(r.active.length, 1);
  assert.equal(r.active[0].location.slideIds.length, 4);
  const jitter = await lint(deck([titled("A"), titled("B"), titled("C", { height: 640 }), titled("D")]), streak);
  assert.equal(jitter.active.length, 1);
});

test("layout-streak: a different layout breaks the run; boundary at 3; same title is a build", async () => {
  assert.equal((await lint(deck([titled("A"), titled("B"), split(), titled("D")]), streak)).active.length, 0);
  assert.equal((await lint(deck([titled("A"), titled("B"), titled("C", { width: 800 }), titled("D")]), streak)).active.length, 0); // body IoU 0.48
  assert.equal((await lint(deck([titled("A"), titled("B"), titled("C")]), streak)).active.length, 1);
  assert.equal((await lint(deck([titled("A"), titled("B")]), streak)).active.length, 0);
  assert.equal((await lint(deck([titled("A"), titled("A"), titled("A")]), streak)).active.length, 0);
});
