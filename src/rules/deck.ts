import { parseColor, toHex } from "../color.ts";
import { area, eligible, intersection, REFERENCE_WIDTH, textOf } from "../geometry.ts";
import type { Box, Element, Finding, Rule } from "../types.ts";

const designSystemAdherence: Rule = {
  id: "deck.design-system-adherence",
  description: "Slides deviate from shared design tokens.",
  kind: "design-contract",
  defaultSeverity: "warning",
  scope: "deck",
  detection: "deterministic",
  defaultOptions: { colorDistance: 6 },
  check({ presentation, designSystem, options }) {
    const palette = (designSystem.colors ?? []).flatMap((c) => { const p = parseColor(c); return p ? [p] : []; });
    const fonts = designSystem.fontFamilies?.map((f) => f.toLowerCase()) ?? [];
    if (!palette.length && !fonts.length) return "insufficient-data";

    // One entry per distinct off-token value, collecting everywhere it appears.
    const off = new Map<string, { type: "color" | "font-family"; value: string; slides: Set<string>; elements: Set<string> }>();
    const add = (type: "color" | "font-family", value: string, slideId: string, elementId: string) => {
      const key = `${type}:${value.toLowerCase()}`;
      const hit = off.get(key) ?? { type, value, slides: new Set<string>(), elements: new Set<string>() };
      off.set(key, hit);
      hit.slides.add(slideId);
      hit.elements.add(elementId);
    };
    for (const s of presentation.slides) {
      for (const e of s.elements.filter((x) => x.visible)) {
        for (const raw of [e.style.color, e.style.fill]) {
          const c = palette.length ? parseColor(raw) : null;
          if (!c || c[3] === 0) continue;
          const near = palette.some((p) => Math.hypot(c[0] - p[0], c[1] - p[1], c[2] - p[2]) <= (options.colorDistance as number));
          if (!near) add("color", toHex(c), s.id, e.id);
        }
        const font = e.style.fontFamily;
        if (font && fonts.length && !fonts.includes(font.toLowerCase())) add("font-family", font, s.id, e.id);
      }
    }
    return [...off.values()].map(({ type, value, slides, elements }): Finding => ({
      confidence: 1,
      location: { slideIds: [...slides], elementIds: [...elements] },
      message: `Off-system ${type} ${value} on ${slides.size} slide(s)`,
      explanation: "Values outside the shared tokens erode a consistent identity across the deck.",
      evidence: [{ type, observed: value, expected: type === "color" ? designSystem.colors : designSystem.fontFamilies }],
    }));
  },
};

const iou = (a: Box, b: Box) => {
  const i = area(intersection(a, b) ?? { x: 0, y: 0, width: 0, height: 0 });
  return i / (area(a) + area(b) - i);
};

const layoutStreak: Rule = {
  id: "deck.layout-streak",
  description: "Consecutive slides repeat the same layout.",
  kind: "heuristic",
  defaultSeverity: "warning",
  scope: "deck",
  detection: "deterministic",
  defaultOptions: { reviewAfter: 3, minIoU: 0.7, minSimilarity: 0.8 },
  check({ presentation, options }) {
    const slides = presentation.slides;
    // Fingerprint: top-level elements as (kind, box in reference px).
    const prints = slides.map((s) => eligible(s).filter((e) => !e.parentId).map((e) => {
      const k = REFERENCE_WIDTH / s.width, b = e.bounds;
      return { e, kind: e.role ?? e.type, box: { x: b.x * k, y: b.y * k, width: b.width * k, height: b.height * k } };
    }));
    /** Near-identical neighbors, or null. Same title text means a build/continuation, not a streak. */
    const link = (A: (typeof prints)[number], B: (typeof prints)[number]) => {
      if (A.length < 2 || B.length < 2) return null;
      const pairs = A.flatMap((a) => B.filter((b) => b.kind === a.kind).map((b) => ({ a, b, iou: iou(a.box, b.box) })))
        .filter((p) => p.iou >= (options.minIoU as number)).sort((p, q) => q.iou - p.iou);
      const used = new Set<Element>(), matched: typeof pairs = [];
      for (const p of pairs) {
        if (used.has(p.a.e) || used.has(p.b.e)) continue;
        used.add(p.a.e).add(p.b.e);
        matched.push(p);
      }
      const sim = (2 * matched.length) / (A.length + B.length);
      if (sim < (options.minSimilarity as number) || matched.some((p) => p.a.kind === "title" && textOf(p.a.e) === textOf(p.b.e))) return null;
      return { sim, kinds: matched.map((p) => p.a.kind) };
    };

    const findings: Finding[] = [];
    let run = [0], sims: number[] = [], kinds = new Set<string>();
    for (let i = 1; i <= slides.length; i++) {
      const l = i < slides.length ? link(prints[i - 1], prints[i]) : null;
      if (l) {
        run.push(i);
        sims.push(+l.sim.toFixed(2));
        l.kinds.forEach((k) => kinds.add(k));
        continue;
      }
      if (run.length >= (options.reviewAfter as number)) {
        const slideIds = run.map((j) => slides[j].id);
        findings.push({
          confidence: 0.7,
          location: { slideIds },
          message: `${run.length} consecutive slides share the same layout`,
          explanation: "A long run of identical layouts flattens pacing; vary the composition to signal a change of beat.",
          evidence: [{ type: "layout-streak", observed: { slideIds, pairSims: sims, sharedKinds: [...kinds] }, expected: { maxRun: (options.reviewAfter as number) - 1 } }],
        });
      }
      [run, sims, kinds] = [[i], [], new Set()];
    }
    return findings;
  },
};

export const deckRules: Rule[] = [designSystemAdherence, layoutStreak];
