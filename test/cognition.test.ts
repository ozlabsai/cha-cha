import { test } from "node:test";
import assert from "node:assert/strict";
import { el, lint, slide } from "./helpers.ts";

const bounds = { x: 200, y: 200, width: 600, height: 400 };
const words = (n: number, p: object = {}) => el({ bounds, content: { text: "w ".repeat(n) }, ...p });
const bullets = (levels: number[]) =>
  el({ bounds, content: { paragraphs: levels.map((level) => ({ text: "item", level, bullet: true })) } });

test("word-density: budgets, boundary, exclusions", async () => {
  const id = "cognition.word-density";
  assert.equal((await lint(slide([words(60), words(9, { role: "source" })]), id)).active.length, 0);
  assert.equal((await lint(slide([words(61)]), id)).active.length, 1);
  assert.equal((await lint(slide([words(16)], { context: { archetype: "cover" } }), id)).active.length, 1);
  assert.equal((await lint(slide([words(90)]), id, { context: { delivery: "self-read" } })).active.length, 0);
  assert.equal((await lint(slide([words(20)]), id, { rules: { [id]: ["warning", { maxWords: 10 }] } })).active.length, 1);
  assert.deepEqual((await lint(slide([words(500)], { context: { archetype: "appendix" } }), id)).states, ["not-applicable"]);
});

test("bullet-count: pass at 5, fail at 6, nested not counted", async () => {
  const run = (levels: number[]) => lint(slide([bullets(levels)]), "cognition.bullet-count");
  assert.equal((await run([0, 0, 0, 0, 0, 1])).active.length, 0);
  assert.equal((await run([0, 0, 0, 0, 0, 0])).active.length, 1);
});

test("bullet-depth: pass at 1, fail at 2", async () => {
  const run = (levels: number[]) => lint(slide([bullets(levels)]), "cognition.bullet-depth");
  assert.equal((await run([0, 1])).active.length, 0);
  assert.equal((await run([0, 2])).active.length, 1);
});
