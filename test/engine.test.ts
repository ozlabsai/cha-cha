import { test } from "node:test";
import assert from "node:assert/strict";
import { analyze, analyzeSlide } from "../src/engine.ts";
import { InputError } from "../src/normalize.ts";
import type { Rule } from "../src/types.ts";
import { deck, el, lint, slide } from "./helpers.ts";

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

const box = (y: number) => ({ x: 100, y, width: 100, height: 100 });
const inputError = (path: string) => (err: unknown) => err instanceof InputError && err.message.includes(path);

test("malformed input is rejected with its field path instead of hiding real defects", async () => {
  const sibling = deck([slide([
    el({ bounds: box(100), content: { text: "hi", overflow: true } }),
    el({ bounds: box(300), content: { text: 42 as unknown as string } }),
  ])]);
  await assert.rejects(analyze(sibling), inputError("slides[0].elements[1].content.text"));
  const paragraphs = deck([slide([el({ bounds: box(100), content: { paragraphs: [{ text: null as unknown as string }] } })])]);
  await assert.rejects(analyze(paragraphs), inputError("slides[0].elements[0].content.paragraphs"));
  const infinite = deck([slide([el({ bounds: { ...box(100), x: -20 } })], { width: JSON.parse("1e400") })]);
  await assert.rejects(analyze(infinite), inputError("slides[0].width"));
});

test("an invariant that crashes leaves the deck technically invalid", async () => {
  const boom: Rule = {
    id: "test.boom", description: "", kind: "invariant", defaultSeverity: "error", scope: "slide", detection: "deterministic",
    check() { throw new Error("boom"); },
  };
  const r = await analyze(deck([slide([])]), {}, [boom]);
  assert.deepEqual(r.runs.map((x) => x.state), ["execution-error"]);
  assert.equal(r.technicallyValid, false);
});

test("incremental selection rejects unknown slides and keeps deck finding ids stable", async () => {
  const DS = "deck.design-system-adherence";
  const colored = (id: string, color: string) => slide([el({ bounds: box(100), style: { color }, content: { text: "Hi" } })], { id });
  const p = deck([colored("s", "#eee"), colored("b", "#f00")], { designSystem: { colors: ["#000"] } });
  const ids = (r: Awaited<ReturnType<typeof analyze>>) =>
    r.diagnostics.filter((d) => d.ruleId === DS).map((d) => `${d.evidence[0].observed}=${d.id}`);

  const full = ids(await analyze(p));
  const incremental = [...ids(await analyzeSlide(p, "s")), ...ids(await analyzeSlide(p, "b"))];
  assert.equal(new Set(full.map((x) => x.split("=")[1])).size, 2);
  assert.deepEqual(incremental.sort(), full.sort());

  await assert.rejects(analyzeSlide(p, "typo"), inputError("typo"));
  await assert.rejects(analyze(p, { slides: [] }), inputError("config.slides"));
});
