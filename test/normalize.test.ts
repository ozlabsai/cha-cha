import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { InputError, normalize, normalizeConfig } from "../src/normalize.ts";

// One element that sets every numeric field the model has.
const full = () => ({
  id: "a", type: "text", bounds: { x: 0, y: 0, width: 400, height: 100 }, zIndex: 3, rotation: 0,
  style: { fontSize: 40, fontWeight: 700, lineHeight: 1.2, letterSpacing: -0.5, opacity: 0.8, radius: 4, padding: { top: 1, right: 2, bottom: 3, left: 4 },
    textWrap: "pretty" },
  content: { paragraphs: [{ text: "hi", level: 1 }], measured: { width: 120, height: 48 }, intrinsic: { width: 0, height: 0 },
    brokenWords: [{ word: "QUARTERLY", at: 8 }] },
});
const deckWith = (element: object) => ({ slides: [{ id: "s", width: 1920, height: 1080, elements: [element] }] });
const throwsAt = (run: () => unknown, path: string) =>
  assert.throws(run, (e: unknown) => e instanceof InputError && e.message.startsWith(`${path} must be`), path);
const rejects = (element: object, path: string) => throwsAt(() => normalize(deckWith(element)), `slides[0].elements[0].${path}`);
const cliWithConfig = (config: unknown) => {
  const dir = mkdtempSync(join(tmpdir(), "cha-cha-"));
  writeFileSync(join(dir, "deck.json"), JSON.stringify(deckWith(full())));
  writeFileSync(join(dir, "config.json"), JSON.stringify(config));
  return spawnSync(process.execPath, ["bin/cha-cha.js", "check", join(dir, "deck.json"), "--config", join(dir, "config.json")], { encoding: "utf8" });
};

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

test("textWrap is one of the CSS wrap values", () => {
  const el = full();
  for (const textWrap of ["wrap", "nowrap", "balance", "stable"]) normalize(deckWith({ ...el, style: { ...el.style, textWrap } }));
  rejects({ ...el, style: { ...el.style, textWrap: "auto" } }, "style.textWrap");
  rejects({ ...el, style: { ...el.style, textWrap: true } }, "style.textWrap");
});

test("measured and intrinsic need non-negative finite width and height", () => {
  const el = full();
  rejects({ ...el, content: { ...el.content, measured: { width: 120, height: "48" } } }, "content.measured.height");
  rejects({ ...el, content: { ...el.content, measured: 48 } }, "content.measured");
  rejects({ ...el, content: { ...el.content, intrinsic: { width: -1, height: 10 } } }, "content.intrinsic.width");
});

test("brokenWords entries need a string word and a positive offset", () => {
  const el = full();
  rejects({ ...el, content: { ...el.content, brokenWords: "QUARTERLY" } }, "content.brokenWords");
  rejects({ ...el, content: { ...el.content, brokenWords: [{ at: 8 }] } }, "content.brokenWords[0].word");
  rejects({ ...el, content: { ...el.content, brokenWords: [{ word: "QUARTERLY", at: 0 }] } }, "content.brokenWords[0].at");
  rejects({ ...el, content: { ...el.content, brokenWords: [{ word: "QUARTERLY", at: "8" }] } }, "content.brokenWords[0].at");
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

// Every object-shaped field the model and config have, set to a valid value.
const kitchenSinkDeck = () => ({
  id: "deck",
  context: { purpose: "pitch", delivery: "live-stage" },
  designSystem: {
    colors: ["#000", "#fff"], fontFamilies: ["Inter"], spacing: [8, 16], radii: [0, 4],
    typography: [{ name: "h1", role: "headline", fontSize: 64 }], strictness: "strict",
  },
  slides: [{
    id: "s", width: 1920, height: 1080, background: { color: "#fff" }, context: { archetype: "cover", intent: "open" },
    elements: [
      { id: "g", type: "group", bounds: { x: 0, y: 0, width: 1920, height: 1080 } },
      { ...full(), role: "headline", parentId: "g", groupId: "g", metadata: { source: "figma" } },
    ],
  }],
});
const kitchenSinkConfig = () => ({
  context: { delivery: "screen-share" },
  designSystem: { colors: ["#000"] },
  rules: { "layout.safe-margins": "warning", "geometry.out-of-bounds": ["error", { tolerance: 1 }], "deck.design-system-adherence": ["off"], "color.contrast": "off" },
  overrides: [{ archetype: "cover", rules: { "layout.safe-margins": "off" } }],
  exceptions: [{ rule: "layout.*", reason: "bleed", target: { slideId: "s", elementId: "a" }, origin: "author", approved: true }],
  slides: ["s"],
});

test("a kitchen-sink deck and config pass unchanged", () => {
  const deck = kitchenSinkDeck();
  assert.deepEqual(normalize(deck).slides[0].context, deck.slides[0].context);
  assert.deepEqual(normalize(deck).designSystem, deck.designSystem);
  const config = kitchenSinkConfig();
  assert.deepEqual(normalizeConfig(config), kitchenSinkConfig());
});

test("element object fields must be plain objects", () => {
  rejects({ ...full(), style: "big" }, "style");
  rejects({ ...full(), style: null }, "style");
  rejects({ ...full(), content: 42 }, "content");
  rejects({ ...full(), content: { measured: [] } }, "content.measured");
  rejects({ ...full(), metadata: ["x"] }, "metadata");
});

test("element type is an ElementType; role, parentId, groupId are strings", () => {
  rejects({ ...full(), type: "textbox" }, "type");
  rejects({ ...full(), role: 1 }, "role");
  rejects({ ...full(), parentId: 7 }, "parentId");
  rejects({ ...full(), groupId: { id: "g" } }, "groupId");
});

test("content text and paragraphs are typed", () => {
  rejects({ ...full(), content: { text: 5 } }, "content.text");
  rejects({ ...full(), content: { paragraphs: "hi" } }, "content.paragraphs");
  rejects({ ...full(), content: { paragraphs: [{ level: 1 }] } }, "content.paragraphs[0].text");
});

test("slide background and context must be plain objects", () => {
  const withSlide = (patch: object) => () => normalize({ slides: [{ ...deckWith(full()).slides[0], ...patch }] });
  throwsAt(withSlide({ background: "#fff" }), "slides[0].background");
  throwsAt(withSlide({ context: "cover" }), "slides[0].context");
});

test("presentation context and design system are typed", () => {
  const withDeck = (patch: object) => () => normalize({ ...deckWith(full()), ...patch });
  throwsAt(withDeck({ context: "pitch" }), "presentation.context");
  throwsAt(withDeck({ designSystem: [] }), "presentation.designSystem");
  throwsAt(withDeck({ designSystem: { colors: "red" } }), "presentation.designSystem.colors");
  throwsAt(withDeck({ designSystem: { fontFamilies: ["Inter", 3] } }), "presentation.designSystem.fontFamilies[1]");
  throwsAt(withDeck({ designSystem: { spacing: [8, "16"] } }), "presentation.designSystem.spacing[1]");
  throwsAt(withDeck({ designSystem: { radii: [NaN] } }), "presentation.designSystem.radii[0]");
  throwsAt(withDeck({ designSystem: { typography: ["h1"] } }), "presentation.designSystem.typography[0]");
});

test("config rules are a severity, off, or [severity, options?]", () => {
  const withRule = (setting: unknown) => () => normalizeConfig({ rules: { "a.b": setting } });
  throwsAt(() => normalizeConfig({ rules: ["a.b"] }), "config.rules");
  throwsAt(withRule("fatal"), 'config.rules["a.b"]');
  throwsAt(withRule(true), 'config.rules["a.b"]');
  throwsAt(withRule([]), 'config.rules["a.b"]');
  throwsAt(withRule(["error", {}, 1]), 'config.rules["a.b"]');
  throwsAt(withRule(["loud"]), 'config.rules["a.b"][0]');
  throwsAt(withRule(["error", 3]), 'config.rules["a.b"][1]');
});

test("config overrides, exceptions and slides are typed", () => {
  throwsAt(() => normalizeConfig(null), "config");
  throwsAt(() => normalizeConfig({ overrides: { archetype: "cover" } }), "config.overrides");
  throwsAt(() => normalizeConfig({ overrides: [{ rules: {} }] }), "config.overrides[0].archetype");
  throwsAt(() => normalizeConfig({ overrides: [{ archetype: "cover" }] }), "config.overrides[0].rules");
  throwsAt(() => normalizeConfig({ overrides: [{ archetype: "cover", rules: { x: "loud" } }] }), 'config.overrides[0].rules["x"]');
  throwsAt(() => normalizeConfig({ exceptions: [{ rule: "x" }] }), "config.exceptions[0].reason");
  throwsAt(() => normalizeConfig({ exceptions: [{ reason: "r" }] }), "config.exceptions[0].rule");
  throwsAt(() => normalizeConfig({ exceptions: [{ rule: "x", reason: "r", target: "s" }] }), "config.exceptions[0].target");
  throwsAt(() => normalizeConfig({ exceptions: [{ rule: "x", reason: "r", origin: "bot" }] }), "config.exceptions[0].origin");
  throwsAt(() => normalizeConfig({ slides: "s" }), "config.slides");
  throwsAt(() => normalizeConfig({ designSystem: { colors: "red" } }), "config.designSystem.colors");
});

test("CLI exits 2 naming the bad config field, and accepts a valid one", () => {
  const bad = cliWithConfig({ rules: { "color.contrast": "loud" } });
  assert.equal(bad.status, 2);
  assert.match(bad.stderr, /config\.rules\["color\.contrast"\] must be one of error, warning, suggestion, info, off/);
  assert.notEqual(cliWithConfig(kitchenSinkConfig()).status, 2);
});
