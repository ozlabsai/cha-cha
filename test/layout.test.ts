import { test } from "node:test";
import assert from "node:assert/strict";
import { el, lint, slide } from "./helpers.ts";

const box = (x: number, y = 200) => el({ bounds: { x, y, width: 100, height: 100 } });

test("safe-margins: pass, boundary, fail, bleed skipped", async () => {
  const run = (x: number) => lint(slide([box(x)]), "layout.safe-margins");
  assert.equal((await run(300)).active.length, 0);
  assert.equal((await run(96)).active.length, 0);
  assert.equal((await run(95)).active.length, 1);
  assert.equal((await run(0)).active.length, 0);
});

test("spacing-system: token, tolerance, off-token, no tokens", async () => {
  const id = "layout.spacing-system";
  const config = { designSystem: { spacing: [24] } };
  const run = (gap: number) => lint(slide([box(200), box(300 + gap)]), id, config);
  assert.equal((await run(24)).active.length, 0);
  assert.equal((await run(26)).active.length, 0);
  assert.equal((await run(40)).active.length, 1);
  assert.equal((await run(201)).active.length, 0);
  assert.equal((await lint(slide([box(200), box(200, 340)]), id, config)).active.length, 1);
  assert.deepEqual((await lint(slide([box(200)]), id)).states, ["insufficient-data"]);
});

test("group-spacing: loose group next to a close outsider fails at ratio 1.2 and 8px", async () => {
  const run = (labelY: number, outsiderX = 220) => lint(slide([
    el({ type: "icon", groupId: "g1", bounds: { x: 100, y: 100, width: 80, height: 80 } }),
    el({ groupId: "g1", bounds: { x: 100, y: labelY, width: 80, height: 40 } }),
    el({ type: "shape", bounds: { x: outsiderX, y: 100, width: 80, height: 80 } }),
  ]), "layout.group-spacing");
  const fail = await run(260); // intra 80 vs ext 40
  assert.equal(fail.active.length, 1);
  assert.equal((fail.active[0].evidence[0].observed as { intraGap: number }).intraGap, 80);
  assert.equal((await run(196)).active.length, 0); // intra 16
  assert.equal((await run(226)).active.length, 0); // intra 46 < 1.2 × 40
  assert.equal((await run(228)).active.length, 1); // intra 48
  assert.equal((await run(280, 270)).active.length, 0); // intra 100 vs ext 90: ratio 1.11
  assert.equal((await run(186, 184)).active.length, 0); // intra 6 vs ext 4: ratio 1.5 but only 2px apart
});
