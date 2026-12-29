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
