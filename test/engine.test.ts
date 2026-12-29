import { test } from "node:test";
import assert from "node:assert/strict";
import { el, lint, slide } from "./helpers.ts";

const offCanvas = () => slide([el({ type: "text", bounds: { x: 1800, y: 200, width: 400, height: 100 }, content: { text: "hi" }, style: { fontSize: 40 } })]);

test("configured severity is a ceiling a finding cannot raise", async () => {
  const r = await lint(offCanvas(), "geometry.out-of-bounds", { rules: { "geometry.out-of-bounds": "suggestion" } });
  assert.ok(r.active.length > 0);
  assert.ok(r.active.every((d) => d.severity === "suggestion"));
});

test("diagnostics always carry a suggestions array", async () => {
  const r = await lint(offCanvas(), "geometry.out-of-bounds");
  assert.ok(r.active.every((d) => Array.isArray(d.suggestions)));
});
