import { test } from "node:test";
import assert from "node:assert/strict";
import { el, lint, slide } from "./helpers.ts";
import type { Config } from "../src/types.ts";

const OOB = "geometry.out-of-bounds";
const offCanvas = () => slide([el({ id: "a", bounds: { x: -20, y: 100, width: 100, height: 100 }, content: { text: "Hi" } })]);

test("invariants: only literal approved:true suppresses; config changes display, never blocking", async () => {
  const configs: Config[] = [
    { exceptions: [{ rule: OOB, reason: "test", approved: JSON.parse('"false"') }] },
    { rules: { [OOB]: "off" } },
    { rules: { [OOB]: "suggestion" } },
  ];
  for (const config of configs) {
    const r = await lint(offCanvas(), OOB, config);
    assert.equal(r.active.length, 1, JSON.stringify(config));
    assert.equal(r.result.technicallyValid, false, JSON.stringify(config));
  }
  const approved = await lint(offCanvas(), OOB, { exceptions: [{ rule: OOB, reason: "crop", approved: true }] });
  assert.equal(approved.result.technicallyValid, true);
});
