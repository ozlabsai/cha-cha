import { test } from "node:test";
import assert from "node:assert/strict";
import { analyze } from "../src/engine.ts";
import { applyFixes } from "../src/fix.ts";
import { geometryRules } from "../src/rules/geometry.ts";
import type { Element } from "../src/types.ts";
import { deck, el, lint, slide } from "./helpers.ts";

const obs = (d: { evidence: { observed?: unknown }[] }) => d.evidence[0].observed as Record<string, any>;

// ---------- near-alignment (spec §1; 1920×1080, text 600×100 left-aligned) ----------

const NA = "geometry.near-alignment";
const column = (xs: number[], w = 600, h = 100, ys = [100, 300, 500, 700]) =>
  xs.map((x, i) => el({ bounds: { x, y: ys[i], width: w, height: h } }));
const FAIL = () => slide(column([120, 120, 120, 124]));
const NO_SAFE_FIX = () => slide([...column([120, 120, 120, 124]), el({ type: "shape", bounds: { x: 0, y: 700, width: 122, height: 100 } })]);

test("near-alignment: 4px miss against a 3-element column fails with a safe snap", async () => {
  const s = FAIL();
  const { active } = await lint(s, NA);
  assert.equal(active.length, 1);
  const [d] = active;
  assert.deepEqual(d.location.elementIds, [s.elements[3].id]);
  assert.equal(d.confidence, 0.9);
  assert.equal(obs(d).value, 124);
  assert.equal(d.evidence[0].expected, 120);
  assert.equal(obs(d).delta, -4);
  assert.equal(d.suggestions[0].safety, "safe");
  assert.deepEqual(d.suggestions[0].operations, [{ op: "move", slideId: s.id, elementId: s.elements[3].id, to: { x: 120 } }]);
});

test("near-alignment: imperceptible (0.3), deliberate (80px) and unrelated offsets pass", async () => {
  assert.equal((await lint(slide(column([120, 120, 120.3])), NA)).active.length, 0);
  assert.equal((await lint(slide(column([120, 120, 120, 200])), NA)).active.length, 0);
  const unrelated = [...column([120, 120], 600, 100, [100, 200]), el({ type: "image", bounds: { x: 124, y: 700, width: 600, height: 100 } })];
  assert.equal((await lint(slide(unrelated), NA)).active.length, 0);
});

test("near-alignment: a snap that creates an overlap is only offered for review", async () => {
  const { active } = await lint(NO_SAFE_FIX(), NA);
  assert.equal(active.length, 1);
  assert.equal(active[0].suggestions[0].safety, "review");
});

test("near-alignment: thresholds scale with the canvas", async () => {
  const run = (x: number) =>
    lint(slide(column([80, 80, 80, x], 400, 66, [60, 200, 340, 480]), { width: 1280, height: 720 }), NA);
  assert.equal((await run(82)).active.length, 1); // 3 ref px
  assert.equal((await run(81)).active.length, 0); // 1.5 ref px
});

test("near-alignment fix end to end: safe snap applies and resolves; review-only fix is not applied", async () => {
  const s = FAIL();
  const fixed = await applyFixes(deck([s]));
  assert.equal(fixed.applied.length, 1);
  assert.equal(fixed.presentation.slides[0].elements[3].bounds.x, 120);
  assert.equal((await lint(fixed.presentation, NA)).active.length, 0);

  const none = await applyFixes(deck([NO_SAFE_FIX()]), { safety: "safe" });
  assert.equal(none.applied.length, 0);
});

// ---------- overlap (spec §2) ----------

const OV = "geometry.overlap";
const text = (x: number, y: number, w: number, h: number, t: string, p: Partial<Element> = {}) =>
  el({ bounds: { x, y, width: w, height: h }, style: { fontSize: 40 }, content: { text: t }, ...p });

test("overlap: padded frames overlapping with clear ink pass", async () => {
  const s = slide([text(100, 100, 800, 200, "Hello"), text(100, 180, 800, 100, "World")]);
  assert.equal((await lint(s, OV)).active.length, 0);
});

test("overlap: wrapped text ink running into the next text fails", async () => {
  const s = slide([text(100, 100, 800, 200, Array(20).fill("abcde").join(" ")), text(100, 200, 800, 200, "Hello world")]);
  const { active } = await lint(s, OV);
  assert.equal(active.length, 1);
  assert.equal(active[0].confidence, 0.8);
  assert.deepEqual(obs(active[0]).intersection, { x: 100, y: 200, w: 198, h: 44, area: 8712 });
});

test("overlap: measured text partially over an image fails", async () => {
  const s = slide([
    el({ type: "image", bounds: { x: 0, y: 0, width: 960, height: 1080 } }),
    text(900, 400, 600, 120, "Caption", { content: { text: "Caption", measured: { width: 600, height: 120 } } }),
  ]);
  const { active } = await lint(s, OV);
  assert.equal(active.length, 1);
  assert.equal(active[0].confidence, 0.95);
  assert.equal(obs(active[0]).intersection.w, 60);
  assert.equal(obs(active[0]).intersection.h, 120);
});

test("overlap: text inside a card or caption inside an image passes; text straddling a card edge fails", async () => {
  const card = el({ type: "shape", style: { fill: "#eeeeee" }, bounds: { x: 100, y: 100, width: 800, height: 400 } });
  const image = el({ type: "image", bounds: { x: 1000, y: 100, width: 800, height: 600 } });
  const inside = slide([card, text(140, 140, 720, 100, "Hello"), image, text(1040, 600, 400, 60, "Caption", { style: { fontSize: 32 } })]);
  assert.equal((await lint(inside, OV)).active.length, 0);
  const straddle = await lint(slide([card, text(800, 200, 300, 48, "abcdefghijklmn")]), OV);
  assert.equal(straddle.active.length, 1);
  assert.equal(straddle.active[0].confidence, 0.75);
  assert.equal((await lint(slide([card, text(654, 200, 300, 48, "abcdefghijklmn")]), OV)).active.length, 0); // sticks out 6px < 8
});

// ---------- tangency (spec §3) ----------

const TG = "geometry.tangency";
const card = (x: number) => el({ type: "shape", style: { fill: "#eeeeee" }, bounds: { x, y: 300, width: 400, height: 300 } });

test("tangency: 6px gap between cards fails", async () => {
  const { active } = await lint(slide([card(100), card(506)]), TG);
  assert.equal(active.length, 1);
  assert.equal(active[0].confidence, 0.8);
  assert.equal(obs(active[0]).gap, 6);
});

test("tangency: abutting, sub-threshold, clear gaps, gutters and text boxes pass", async () => {
  for (const g of [0, 0.3, 24]) assert.equal((await lint(slide([card(100), card(500 + g)]), TG)).active.length, 0, `gap ${g}`);
  assert.equal((await lint(slide([card(100), card(512), card(924)]), TG)).active.length, 0);
  const texts = [100, 506].map((x) => el({ bounds: { x, y: 300, width: 400, height: 300 } }));
  assert.equal((await lint(slide(texts), TG)).active.length, 0);
});

// ---------- text-overflow (spec §4; sans, line-height 1.2) ----------

const TO = "geometry.text-overflow";
const box = (t: string, fontSize: number, width: number, height: number, content = {}) =>
  slide([el({ bounds: { x: 100, y: 100, width, height }, style: { fontSize }, content: { text: t, ...content } })]);
const words = (n: number) => Array(n).fill("abcde").join(" ");

test("text-overflow: estimate passes a fitting line and the 4-line boundary, fails 7 lines in 3", async () => {
  assert.equal((await lint(box("Quarterly revenue grew 12%", 40, 1000, 60), TO)).active.length, 0);
  assert.equal((await lint(box(words(32), 28, 600, 134), TO)).active.length, 0);
  const { active } = await lint(box(words(50), 28, 600, 100), TO);
  assert.equal(active.length, 1);
  assert.equal(active[0].confidence, 0.85);
  assert.equal(active[0].severity, "error");
  assert.equal(obs(active[0]).estLines, 7);
  assert.equal(obs(active[0]).capacity, 3);
});

test("text-overflow: measured height and adapter truth are trusted", async () => {
  const measured = (height: number) => lint(box("Hi", 40, 600, 120, { measured: { width: 100, height } }), TO);
  const over = await measured(130);
  assert.equal(over.active.length, 1);
  assert.equal(over.active[0].confidence, 1);
  assert.equal((await measured(120.5)).active.length, 0);
  assert.equal((await lint(box("Hi", 40, 600, 120, { overflow: true }), TO)).active.length, 1);
  assert.equal((await lint(box(words(50), 28, 600, 100, { overflow: false }), TO)).active.length, 0);
});

// ---------- out-of-bounds, clipping, distortion ----------

const OOB = "geometry.out-of-bounds";

test("out-of-bounds: overhang past tolerance fails; a two-edge image bleed is only a warning", async () => {
  const at = (x: number, type: Element["type"] = "text") => slide([el({ type, bounds: { x, y: 200, width: 400, height: 200 } })]);
  assert.equal((await lint(at(-1), OOB)).active.length, 0);
  const off = await lint(at(-10), OOB);
  assert.equal(off.active.length, 1);
  assert.equal(off.active[0].severity, "error");
  const bleed = await lint(slide([el({ type: "image", bounds: { x: -20, y: -20, width: 800, height: 600 } })]), OOB);
  assert.equal(bleed.active[0].severity, "warning");
});

test("out-of-bounds: an invariant is suppressed only by an approved exception", async () => {
  const s = slide([el({ bounds: { x: -50, y: 200, width: 400, height: 200 } })]);
  const exception = { rule: OOB, target: { elementId: s.elements[0].id }, reason: "intentional crop" };
  assert.equal((await lint(s, OOB, { exceptions: [exception] })).active.length, 1);
  assert.deepEqual((await lint(s, OOB, { exceptions: [{ ...exception, approved: true }] })).states, ["suppressed"]);
});

test("clipping: child past a clipping parent fails; inside or unclipped passes", async () => {
  const run = (childX: number, clip = true) => {
    const parent = el({ type: "shape", style: { clip }, bounds: { x: 100, y: 100, width: 400, height: 400 } });
    return lint(slide([parent, el({ parentId: parent.id, bounds: { x: childX, y: 200, width: 100, height: 100 } })]), "geometry.clipping");
  };
  assert.equal((await run(450)).active.length, 1);
  assert.equal((await run(300)).active.length, 0);
  assert.equal((await run(450, false)).active.length, 0);
});

test("distortion: stretched image fails, proportional passes, missing data reported", async () => {
  const id = "geometry.distortion";
  const img = (width: number, intrinsic?: { width: number; height: number }) =>
    el({ type: "image", bounds: { x: 100, y: 100, width, height: 300 }, content: { intrinsic } });
  assert.equal((await lint(slide([img(400, { width: 800, height: 600 })]), id)).active.length, 0);
  assert.equal((await lint(slide([img(404, { width: 800, height: 600 })]), id)).active.length, 0); // 1%
  assert.equal((await lint(slide([img(500, { width: 800, height: 600 })]), id)).active.length, 1);
  assert.deepEqual((await lint(slide([img(500)]), id)).states, ["insufficient-data"]);
  assert.deepEqual((await lint(slide([el({ bounds: { x: 0, y: 0, width: 10, height: 10 } })]), id)).states, ["not-applicable"]);
});

test("inclusive thresholds survive floating-point noise (exact boundary flags or passes; just outside does the opposite)", async () => {
  const img = (width: number) => slide([el({ type: "image", bounds: { x: 100, y: 100, width, height: 100 }, content: { intrinsic: { width: 100, height: 100 } } })]);
  for (const w of [102, 98]) assert.equal((await lint(img(w), "geometry.distortion")).active.length, 0, `2% at ${w}`);
  for (const w of [102.1, 97.9]) assert.equal((await lint(img(w), "geometry.distortion")).active.length, 1, `>2% at ${w}`);

  // 1280 wide: 1 ref px = 2/3 px. Near-alignment flags offsets in [2, 8] ref px.
  const run = (refOff: number) =>
    lint(slide(column([80, 80, 80 + (refOff * 2) / 3], 400, 66, [100, 300, 500]), { width: 1280, height: 720 }), NA);
  assert.equal((await run(2)).active.length, 1, "exactly 2 ref px");
  assert.equal((await run(8)).active.length, 1, "exactly 8 ref px");
  assert.equal((await run(1.9)).active.length, 0, "1.9 ref px");
  assert.equal((await run(8.1)).active.length, 0, "8.1 ref px");
});

test("overlap and tangency test geometry before lineage: deeply nested, disjoint content stays fast", async () => {
  // 480 disjoint 55×45 boxes (alternating text and filled shape), each under a 60-deep chain of groups.
  const elements: Element[] = [];
  for (let i = 0; i < 480; i++) {
    const bounds = { x: 60 * (i % 30), y: 50 * Math.floor(i / 30), width: 55, height: 45 };
    let parentId: string | undefined;
    for (let d = 0; d < 60; d++) elements.push(el({ type: "group", bounds, ...(parentId && { parentId }), id: (parentId = `g${i}.${d}`) }));
    elements.push(el({ type: i % 2 ? "text" : "shape", parentId, bounds, style: { fontSize: 16, fill: "#000" }, content: { text: "Hi" } }));
  }
  const rules = geometryRules.filter((r) => r.id === OV || r.id === "geometry.tangency");
  const t = performance.now();
  const r = await analyze(deck([slide(elements)]), {}, rules);
  const ms = performance.now() - t;
  assert.equal(r.diagnostics.length, 0);
  assert.ok(ms < 250, `took ${ms.toFixed(0)}ms`);
});

test("text-overflow and overlap report insufficient data when coinciding text has no size, ink or adapter verdict", async () => {
  const bare = (content: object = {}) => slide([0, 1].map(() => el({ role: "body", bounds: { x: 100, y: 100, width: 100, height: 100 }, content: { text: "Hi", ...content } })));
  assert.deepEqual((await lint(bare(), TO)).states, ["insufficient-data"]);
  assert.deepEqual((await lint(bare(), OV)).states, ["insufficient-data"]);
  assert.deepEqual((await lint(bare({ overflow: false }), TO)).states, ["pass"]); // adapter verdict is evaluable
  assert.deepEqual((await lint(bare({ measured: { width: 30, height: 20 } }), OV)).states, ["fail"]);
  // Unknown ink whose frame meets nothing is no candidate: still a pass.
  const apart = slide([el({ bounds: { x: 100, y: 100, width: 100, height: 100 }, content: { text: "Hi" } }),
    el({ bounds: { x: 900, y: 100, width: 100, height: 100 }, content: { text: "Hi" } })]);
  assert.deepEqual((await lint(apart, OV)).states, ["pass"]);
});

test("clipping: plain text is tested by its measured ink, a painted text box by its bounds", async () => {
  // A 300×60 clipping card holding a 400px-wide text frame whose ink is only 59px wide.
  const run = (inkWidth: number, style: object = {}) => {
    const card = el({ type: "shape", style: { fill: "#000000", clip: true }, bounds: { x: 200, y: 200, width: 300, height: 60 } });
    const title = el({ parentId: card.id, bounds: { x: 200, y: 200, width: 400, height: 36 }, style: { color: "#ffffff", ...style },
      content: { text: "Title", measured: { width: inkWidth, height: 36 } } });
    return lint(slide([card, title]), "geometry.clipping");
  };
  assert.equal((await run(59.27)).active.length, 0);
  assert.equal((await run(350)).active.length, 1);
  assert.equal((await run(59.27, { fill: "#333333" })).active.length, 1);
});

// ---------- near-alignment across panels, navigation ----------

const panels = () => {
  const left = el({ type: "shape", style: { fill: "#eeeeee" }, bounds: { x: 100, y: 100, width: 800, height: 600 } });
  const right = el({ type: "shape", style: { fill: "#eeeeee" }, bounds: { x: 960, y: 100, width: 800, height: 600 } });
  return { left, right, heading: (panel: Element, x: number, y: number, p: Partial<Element> = {}) =>
    el({ parentId: panel.id, bounds: { x, y, width: 700, height: 60 }, content: { text: "Heading" }, ...p }) };
};

test("near-alignment: headings 4px apart in different filled panels are unrelated", async () => {
  const { left, right, heading } = panels();
  assert.equal((await lint(slide([left, right, heading(left, 140, 200), heading(right, 1000, 204)]), NA)).active.length, 0);
});

test("near-alignment: a 4px miss within one panel still flags, through an unpainted wrapper", async () => {
  const { left, right, heading } = panels();
  const wrapper = el({ type: "group", parentId: left.id, bounds: { x: 140, y: 300, width: 700, height: 60 } });
  const body = el({ parentId: wrapper.id, bounds: { x: 144, y: 300, width: 700, height: 60 }, content: { text: "Body" } });
  const { active } = await lint(slide([left, right, heading(left, 140, 200), wrapper, body]), NA);
  assert.equal(active.length, 1);
  assert.equal(obs(active[0]).relation, "proximity");
});

test("near-alignment: navigation (footers, page numbers) is skipped", async () => {
  const nav = (role?: Element["role"]) => el({ role, bounds: { x: 124, y: 700, width: 200, height: 40 }, content: { text: "12" } });
  assert.equal((await lint(slide([...column([120, 120, 120]), nav()]), NA)).active.length, 1);
  assert.equal((await lint(slide([...column([120, 120, 120]), nav("navigation")]), NA)).active.length, 0);
});

// ---------- near-alignment: anchors the other element lacks ----------

test("near-alignment: an image 4px off a text column is flagged; text lacking center/right anchors doesn't count as aligned", async () => {
  const s = slide([...column([4, 4]), el({ type: "image", bounds: { x: 0, y: 500, width: 600, height: 100 } })]);
  const { active } = await lint(s, NA);
  assert.deepEqual(active.map((d) => d.location.elementIds), [[s.elements[2].id]]);
  assert.equal(obs(active[0]).delta, 4);
});
