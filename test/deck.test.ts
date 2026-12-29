import { test } from "node:test";
import assert from "node:assert/strict";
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
