import { test } from "node:test";
import assert from "node:assert/strict";
import { el, lint, slide } from "./helpers.ts";

const bounds = { x: 200, y: 200, width: 600, height: 100 };
const text = (style: object, p: object = {}) => el({ bounds, style, content: { text: "Hello" }, ...p });
const designSystem = { typography: [{ name: "body", fontSize: 28 }], fontFamilies: ["Inter"] };

test("scale-adherence: pass, boundary, fail, no tokens", async () => {
  const run = (fontSize: number) => lint(slide([text({ fontSize })]), "typography.scale-adherence", { designSystem });
  assert.equal((await run(28)).active.length, 0);
  assert.equal((await run(29)).active.length, 0);
  assert.equal((await run(31)).active.length, 1);
  assert.deepEqual((await lint(slide([text({ fontSize: 31 })]), "typography.scale-adherence")).states, ["insufficient-data"]);
});

test("minimum-size: floors by role, delivery factor, unknown role", async () => {
  const id = "typography.minimum-size";
  const run = (fontSize: number, p: object = { role: "body" }, config = {}) =>
    lint(slide([text({ fontSize }, p)]), id, config);
  assert.equal((await run(28)).active.length, 0);
  assert.equal((await run(27)).active.length, 1);
  assert.equal((await run(27, { role: "body" }, { context: { delivery: "print" } })).active.length, 0);
  assert.equal((await run(10, {})).active.length, 0);
  assert.equal((await run(10, { content: { text: "one two three four five six seven eight" } })).active.length, 1);
});

test("minimum-size: exception suppresses", async () => {
  const r = await lint(slide([text({ fontSize: 12 }, { role: "body" })]), "typography.minimum-size",
    { exceptions: [{ rule: "typography.*", reason: "legal" }] });
  assert.deepEqual(r.states, ["suppressed"]);
});

test("family-count: pass at limit, fail above, outside design system", async () => {
  const run = (fonts: string[], config = {}) =>
    lint(slide(fonts.map((fontFamily) => text({ fontFamily }))), "typography.family-count", config);
  assert.equal((await run(["A", "B", "C"])).active.length, 0);
  assert.equal((await run(["A", "B", "C", "D"])).active.length, 1);
  assert.equal((await run(["inter", "Comic"], { designSystem })).active.length, 1);
});

test("typography rules report insufficient data, not a pass, when no text carries the needed style", async () => {
  const bare = () => slide([text({}, { role: "body" }), text({}, { role: "body" })]);
  for (const id of ["typography.scale-adherence", "typography.minimum-size", "typography.family-count"]) {
    assert.deepEqual((await lint(bare(), id, { designSystem })).states, ["insufficient-data"], id);
  }
  // One evaluable candidate is enough for a verdict.
  const mixed = slide([text({}, { role: "body" }), text({ fontSize: 28, fontFamily: "Inter" }, { role: "body" })]);
  for (const id of ["typography.scale-adherence", "typography.minimum-size", "typography.family-count"]) {
    assert.deepEqual((await lint(mixed, id, { designSystem })).states, ["pass"], id);
  }
});

test("word-break: fails on a measured split, passes on none, insufficient data when unmeasured", async () => {
  const id = "typography.word-break";
  const run = (content: object) => lint(slide([text({}, { content: { text: "QUARTERLY REVIEW", ...content } })]), id);
  const broken = await run({ brokenWords: [{ word: "QUARTERLY", at: 8 }] });
  assert.equal(broken.active.length, 1);
  assert.equal(broken.active[0].severity, "error");
  assert.equal(broken.active[0].confidence, 1);
  assert.match(broken.active[0].message, /"QUARTERLY".*"QUARTERL \/ Y"/);
  assert.equal(broken.result.technicallyValid, false);
  assert.deepEqual((await run({ brokenWords: [] })).states, ["pass"]);
  assert.deepEqual((await run({})).states, ["insufficient-data"]);
});

test("text-wrap: accepts pretty and balance, warns on greedy wrapping, skips what can't wrap", async () => {
  const id = "typography.text-wrap";
  const two = { content: { text: "Quarterly results" } };
  const run = (textWrap?: string, p: object = two, config = {}) => lint(slide([text(textWrap ? { textWrap } : {}, p)]), id, config);
  for (const ok of ["pretty", "balance"]) assert.deepEqual((await run(ok)).states, ["pass"], ok);
  for (const bad of ["wrap", "stable"]) {
    const { active } = await run(bad);
    assert.equal(active.length, 1, bad);
    assert.equal(active[0].severity, "warning");
    assert.match(active[0].message, new RegExp(`text-wrap: ${bad}`));
    assert.match(active[0].suggestions[0].description, /text-wrap: pretty/);
  }
  assert.match((await run("wrap", { ...two, role: "title" })).active[0].suggestions[0].description, /text-wrap: balance/);
  assert.deepEqual((await run("wrap", {})).active, [], "one word");
  assert.deepEqual((await run("nowrap")).active, []);
  assert.deepEqual((await run("wrap", { ...two, role: "navigation" })).active, []);
  assert.deepEqual((await run()).states, ["insufficient-data"]);
  assert.equal((await run("balance", two, { rules: { [id]: ["warning", { accept: ["pretty"] }] } })).active.length, 1);
  assert.deepEqual((await run("wrap", two, { rules: { [id]: ["warning", { accept: ["wrap"] }] } })).states, ["pass"]);
});
