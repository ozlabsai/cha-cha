import { textElements, textOf, wordCount } from "../geometry.ts";
import type { Delivery, Element, Finding, Rule, SemanticRole } from "../types.ts";

// ponytail: delivery factors are uncalibrated guesses; tune against real viewing conditions.
const DELIVERY_FACTOR: Record<Delivery, number> = {
  "live-stage": 1.15, "screen-share": 1, "self-read": 0.85, print: 0.75, digital: 0.85,
};

const FLOOR_OPTION: Partial<Record<SemanticRole, string>> = {
  body: "bodyPx", title: "bodyPx", subtitle: "bodyPx", headline: "bodyPx", display: "bodyPx",
  "secondary-body": "secondaryPx", caption: "captionPx", source: "sourcePx",
};

const at = (slideId: string, e: Element) => ({ slideIds: [slideId], elementIds: [e.id], bounds: [e.bounds] });

const scaleAdherence: Rule = {
  id: "typography.scale-adherence",
  description: "Font sizes deviate from the defined type scale.",
  kind: "design-contract",
  defaultSeverity: "warning",
  scope: "slide",
  detection: "deterministic",
  check({ slide, designSystem, scale }) {
    const tokens = (designSystem.typography ?? []).filter((t) => t.fontSize !== undefined);
    const texts = textElements(slide!);
    const sized = texts.filter((e) => e.style.fontSize !== undefined);
    if (!tokens.length || (texts.length && !sized.length)) return "insufficient-data";
    return sized.flatMap((e): Finding[] => {
      const size = e.style.fontSize!;
      const dist = (t: (typeof tokens)[number]) => Math.abs(size - t.fontSize! * scale);
      const nearest = tokens.reduce((a, b) => (dist(b) < dist(a) ? b : a));
      if (dist(nearest) <= scale) return [];
      return [{
        confidence: 1,
        location: at(slide!.id, e),
        message: `Font size ${size}px is not on the type scale`,
        explanation: "Off-scale sizes blur the hierarchy and drift from the design system.",
        evidence: [{ type: "font-size", observed: size, expected: nearest.fontSize! * scale, details: `nearest token "${nearest.name}"` }],
      }];
    });
  },
};

const minimumSize: Rule = {
  id: "typography.minimum-size",
  description: "Text is too small for its role and delivery medium.",
  kind: "heuristic",
  defaultSeverity: "warning",
  scope: "slide",
  detection: "deterministic",
  defaultOptions: { bodyPx: 28, secondaryPx: 24, captionPx: 18, sourcePx: 14 },
  check({ slide, delivery, scale, options }) {
    const floored = textElements(slide!).flatMap((e) => {
      const key = e.role ? FLOOR_OPTION[e.role] : wordCount(textOf(e)) >= 8 ? "bodyPx" : undefined;
      return key ? [{ e, key }] : [];
    });
    const sized = floored.filter(({ e }) => e.style.fontSize !== undefined);
    if (floored.length && !sized.length) return "insufficient-data";
    return sized.flatMap(({ e, key }): Finding[] => {
      const size = e.style.fontSize!;
      const min = (options[key] as number) * DELIVERY_FACTOR[delivery] * scale;
      if (size >= min) return [];
      return [{
        confidence: 1,
        location: at(slide!.id, e),
        message: `Text at ${size}px is below the ${+min.toFixed(1)}px minimum`,
        explanation: `Small text is hard to read for ${delivery} delivery.`,
        evidence: [{ type: "font-size", observed: size, expected: `>= ${+min.toFixed(1)}` }],
      }];
    });
  },
};

const familyCount: Rule = {
  id: "typography.family-count",
  description: "Unmotivated proliferation of font families.",
  kind: "heuristic",
  defaultSeverity: "warning",
  scope: "slide",
  detection: "deterministic",
  defaultOptions: { maxFamilies: 3 },
  check({ slide, designSystem, options }) {
    const all = textElements(slide!);
    const texts = all.filter((e) => e.style.fontFamily);
    if (all.length && !texts.length) return "insufficient-data";
    const families = new Map(texts.map((e) => [e.style.fontFamily!.toLowerCase(), e.style.fontFamily!]));
    const max = options.maxFamilies as number;
    const findings: Finding[] = [];
    if (families.size > max) {
      findings.push({
        confidence: 1,
        location: { slideIds: [slide!.id], elementIds: texts.map((e) => e.id), bounds: texts.map((e) => e.bounds) },
        message: `${families.size} font families on one slide`,
        explanation: "Many typefaces compete for attention and look unintentional.",
        evidence: [{ type: "font-families", observed: [...families.values()], expected: `<= ${max}` }],
      });
    }
    const allowed = designSystem.fontFamilies?.map((f) => f.toLowerCase());
    if (!allowed?.length) return findings;
    for (const e of texts) {
      if (allowed.includes(e.style.fontFamily!.toLowerCase())) continue;
      findings.push({
        confidence: 1,
        location: at(slide!.id, e),
        message: `Font family "${e.style.fontFamily}" is outside the design system`,
        explanation: "Unapproved typefaces break visual consistency.",
        evidence: [{ type: "font-family", observed: e.style.fontFamily, expected: designSystem.fontFamilies }],
      });
    }
    return findings;
  },
};

const wordBreak: Rule = {
  id: "typography.word-break",
  description: "A word is split across two lines mid-word.",
  kind: "invariant",
  defaultSeverity: "error",
  scope: "slide",
  detection: "deterministic",
  check({ slide }) {
    const all = textElements(slide!);
    const measured = all.filter((e) => e.content?.brokenWords);
    if (all.length && !measured.length) return "insufficient-data"; // no renderer saw the lines (e.g. plain JSON)
    return measured.flatMap((e): Finding[] => {
      const broken = e.content!.brokenWords!;
      if (!broken.length) return [];
      return [{
        confidence: 1,
        location: at(slide!.id, e),
        message: broken.map((b) => `"${b.word}" is split mid-word across lines ("${b.word.slice(0, b.at)} / ${b.word.slice(b.at)}")`).join("; "),
        explanation: "A word cut in two without a hyphen reads as a typo. Widen the box, shrink the text, or allow hyphenation.",
        evidence: [{ type: "broken-words", observed: broken }],
      }];
    });
  },
};

const HEADINGS = new Set<SemanticRole>(["title", "subtitle", "headline", "display"]);

const textWrap: Rule = {
  id: "typography.text-wrap",
  description: "Text wraps without a CSS text-wrap that avoids orphans and ragged lines.",
  kind: "heuristic",
  defaultSeverity: "warning",
  scope: "slide",
  detection: "deterministic",
  defaultOptions: { accept: ["pretty", "balance"], minWords: 2 },
  check({ slide, options }) {
    const accept = options.accept as string[];
    // Footers and page numbers sit on one line by design; one word has nowhere to wrap.
    const wrapping = textElements(slide!).filter((e) =>
      e.role !== "navigation" && e.style.textWrap !== "nowrap" && wordCount(textOf(e)) >= (options.minWords as number));
    const observed = wrapping.filter((e) => e.style.textWrap);
    if (wrapping.length && !observed.length) return "insufficient-data"; // no renderer reported CSS (e.g. plain JSON)
    return observed.flatMap((e): Finding[] => {
      const value = e.style.textWrap!;
      if (accept.includes(value)) return [];
      const want = e.role && HEADINGS.has(e.role) ? "balance" : "pretty";
      return [{
        confidence: 0.9,
        location: at(slide!.id, e),
        message: `${e.id} wraps with text-wrap: ${value}`,
        explanation: "Greedy wrapping leaves a lone word on the last line and ragged line lengths. " +
          "text-wrap: pretty avoids orphans in body text; balance evens out heading lines.",
        evidence: [{ type: "text-wrap", observed: value, expected: accept }],
        suggestions: [{ description: `Set text-wrap: ${want} on ${e.id}`, safety: "review", operations: [] }],
      }];
    });
  },
};

export const typographyRules: Rule[] = [scaleAdherence, minimumSize, familyCount, wordBreak, textWrap];
