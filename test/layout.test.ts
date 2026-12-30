import { test } from "node:test";
import assert from "node:assert/strict";
import { el, lint, slide } from "./helpers.ts";

const box = (x: number, y = 200) => el({ bounds: { x, y, width: 100, height: 100 } });

test("safe-margins: 3% default, 0.5px epsilon, bleed skipped", async () => {
  const run = (x: number, y = 200) => lint(slide([box(x, y)]), "layout.safe-margins");
  // 1920×1080: margins are 57.6 horizontal, 32.4 vertical.
  assert.equal((await run(300)).active.length, 0);
  assert.equal((await run(60)).active.length, 0); // inside the old 5% band, fine at 3%
  assert.equal((await run(57.6)).active.length, 0); // exactly on the margin
  assert.equal((await run(57.2)).active.length, 0); // within the epsilon
  assert.equal((await run(57)).active.length, 1);
  assert.equal((await run(300, 32)).active.length, 0);
  assert.equal((await run(300, 31.8)).active.length, 1);
  assert.equal((await run(0)).active.length, 0);
});

test("safe-margins: a suggestion by default, a warning when configured", async () => {
  const s = slide([box(20)]);
  assert.equal((await lint(s, "layout.safe-margins")).active[0].severity, "suggestion");
  const warned = await lint(s, "layout.safe-margins", { rules: { "layout.safe-margins": "warning" } });
  assert.equal(warned.active[0].severity, "warning");
});

test("safe-margins: footer page number in the margin band is skipped", async () => {
  const pageNumber = (role?: "navigation") => el({ role, bounds: { x: 1800, y: 1040, width: 60, height: 24 } });
  assert.equal((await lint(slide([pageNumber()]), "layout.safe-margins")).active.length, 1);
  assert.equal((await lint(slide([pageNumber("navigation")]), "layout.safe-margins")).active.length, 0);
});

test("safe-margins: measured text is tested by its ink, not its block box", async () => {
  // A short left-aligned label in a panel-wide box: the box reaches the right margin, the glyphs end far earlier.
  const label = (measured?: { width: number; height: number }) =>
    el({ bounds: { x: 100, y: 200, width: 1790, height: 40 }, content: { text: "Panel inset", measured } });
  const run = (e: ReturnType<typeof label>) => lint(slide([e]), "layout.safe-margins");
  assert.equal((await run(label())).active.length, 1);
  const ok = await run(label({ width: 400, height: 40 }));
  assert.equal(ok.active.length, 0);
  const right = await run(el({ ...label({ width: 400, height: 40 }), style: { textAlign: "right" } }));
  assert.equal(right.active.length, 1); // right-aligned ink sits on the block's right edge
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
