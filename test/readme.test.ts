import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { allRules } from "../src/index.ts";

// The README's rule table is the public contract: its kinds, default severities, options and skipped archetypes
// must match the code.
test("README rule table matches the rules in code", () => {
  const readme = readFileSync(new URL("../README.md", import.meta.url), "utf8");
  const section = readme.slice(readme.indexOf("\n## Rules"), readme.indexOf("\n## Design principles"));
  const rows = new Map(section.split("\n").filter((l) => l.startsWith("| `"))
    .map((l) => l.replace(/^\| | \|$/g, "").split(" | "))
    .map(([id, kind, severity, what, options]) => [id.slice(1, -1), { kind, severity, what, options }]));
  assert.deepEqual([...rows.keys()].sort(), allRules.map((r) => r.id).sort());
  for (const r of allRules) {
    const row = rows.get(r.id)!;
    assert.equal(row.kind, r.kind, r.id);
    assert.equal(row.severity, r.defaultSeverity, r.id);
    for (const [k, v] of Object.entries(r.defaultOptions ?? {})) {
      const shown = `\`${k}: ${Array.isArray(v) ? JSON.stringify(v) : v}\``;
      assert.ok(row.options.includes(shown), `${r.id} ${shown}`);
    }
    for (const a of r.excludedArchetypes ?? []) assert.ok(row.what.includes(`\`${a}\``), `${r.id} skips ${a}`);
  }
});
