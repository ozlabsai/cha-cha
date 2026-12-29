import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { InputError, normalize } from "../src/normalize.ts";

// One element that sets every numeric field the model has.
const full = () => ({
  id: "a", type: "text", bounds: { x: 0, y: 0, width: 400, height: 100 }, zIndex: 3, rotation: 0,
  style: { fontSize: 40, fontWeight: 700, lineHeight: 1.2, letterSpacing: -0.5, opacity: 0.8, radius: 4, padding: { top: 1, right: 2, bottom: 3, left: 4 } },
  content: { paragraphs: [{ text: "hi", level: 1 }], measured: { width: 120, height: 48 }, intrinsic: { width: 0, height: 0 } },
});
const deckWith = (element: object) => ({ slides: [{ id: "s", width: 1920, height: 1080, elements: [element] }] });
const rejects = (element: object, path: string) =>
  assert.throws(() => normalize(deckWith(element)), (e: unknown) => e instanceof InputError && e.message.startsWith(`slides[0].elements[0].${path} must be`));

test("a deck setting every numeric field normalizes unchanged", () => {
  const el = full();
  assert.deepEqual(normalize(deckWith(el)).slides[0].elements[0], { ...el, visible: true });
  assert.equal(normalize(deckWith({ ...el, style: { ...el.style, padding: 8 } })).slides[0].elements[0].style.padding, 8);
});

test("element-level numbers must be finite", () => {
  rejects({ ...full(), zIndex: "2" }, "zIndex");
  rejects({ ...full(), rotation: NaN }, "rotation");
});

test("style numbers reject strings and out-of-range values", () => {
  const el = full();
  rejects({ ...el, style: { ...el.style, fontSize: "40px" } }, "style.fontSize");
  rejects({ ...el, style: { ...el.style, fontSize: 0 } }, "style.fontSize");
  rejects({ ...el, style: { ...el.style, fontWeight: "bold" } }, "style.fontWeight");
  rejects({ ...el, style: { ...el.style, lineHeight: null } }, "style.lineHeight");
  rejects({ ...el, style: { ...el.style, letterSpacing: Infinity } }, "style.letterSpacing");
  rejects({ ...el, style: { ...el.style, opacity: 1.5 } }, "style.opacity");
  rejects({ ...el, style: { ...el.style, radius: "4" } }, "style.radius");
});

test("padding is a finite number or four finite sides", () => {
  const el = full();
  rejects({ ...el, style: { ...el.style, padding: "8px" } }, "style.padding");
  rejects({ ...el, style: { ...el.style, padding: { top: 1, right: 2, bottom: 3 } } }, "style.padding.left");
});

test("measured and intrinsic need non-negative finite width and height", () => {
  const el = full();
  rejects({ ...el, content: { ...el.content, measured: { width: 120, height: "48" } } }, "content.measured.height");
  rejects({ ...el, content: { ...el.content, measured: 48 } }, "content.measured");
  rejects({ ...el, content: { ...el.content, intrinsic: { width: -1, height: 10 } } }, "content.intrinsic.width");
});

test("paragraph level must be finite", () => {
  rejects({ ...full(), content: { paragraphs: [{ text: "x" }, { text: "y", level: "2" }] } }, "content.paragraphs[1].level");
});

test("CLI exits 2 naming the bad field", () => {
  const file = join(mkdtempSync(join(tmpdir(), "cha-cha-")), "deck.json");
  writeFileSync(file, JSON.stringify(deckWith({ ...full(), style: { fontSize: "40px" } })));
  const r = spawnSync(process.execPath, ["bin/cha-cha.js", "check", file], { encoding: "utf8" });
  assert.equal(r.status, 2);
  assert.match(r.stderr, /slides\[0\]\.elements\[0\]\.style\.fontSize must be a finite number > 0/);
});
