import { parseColor, toHex } from "../color.ts";
import type { Finding, Rule } from "../types.ts";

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

export const deckRules: Rule[] = [designSystemAdherence];
