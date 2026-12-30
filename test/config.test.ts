import { test } from "node:test";
import assert from "node:assert/strict";
import { el, lint, slide } from "./helpers.ts";
import type { Config, RuleException } from "../src/types.ts";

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

test("an element-targeted exception covers a finding only when every element in it is covered", async () => {
  const DS = "deck.design-system-adherence";
  const red = { style: { color: "#f00" }, content: { text: "Hi" } };
  const s = slide([
    el({ id: "a", bounds: { x: 100, y: 100, width: 100, height: 100 }, ...red }),
    el({ id: "b", bounds: { x: 300, y: 300, width: 100, height: 100 }, ...red }),
  ], { id: "s" });
  const only = (elementId: string): RuleException => ({ rule: DS, target: { slideId: "s", elementId }, reason: "brand" });
  const run = (exceptions: RuleException[]) => lint(s, DS, { designSystem: { colors: ["#000"] }, exceptions });
  assert.equal((await run([only("a")])).active.length, 1);
  assert.equal((await run([only("a"), only("b")])).active.length, 0);

  const empty = await lint(offCanvas(), OOB, { exceptions: [{ rule: OOB, target: { elementId: "" }, reason: "x", approved: true }] });
  assert.equal(empty.active.length, 1);
});
