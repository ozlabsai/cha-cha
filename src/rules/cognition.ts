import { textElements, textOf, wordCount } from "../geometry.ts";
import type { Archetype, Element, Finding, Rule, Slide } from "../types.ts";

// spec §6.3; financial-table and appendix are flexible (excluded below).
const WORD_BUDGET: Partial<Record<Archetype, number>> = {
  cover: 15, manifesto: 25, "section-divider": 10, "hero-metric": 30, "standard-content": 60,
  comparison: 100, process: 80, architecture: 120, "data-visualization": 60, timeline: 100,
  team: 100, gallery: 30,
};

const UNCOUNTED = new Set(["source", "navigation", "annotation"]);

/** One finding per text element whose measured value exceeds `max`. */
const perElement = (
  slide: Slide, max: number, measure: (e: Element) => number, message: (n: number) => string, explanation: string,
): Finding[] =>
  textElements(slide).flatMap((e) => {
    const n = measure(e);
    return n <= max ? [] : [{
      confidence: 1,
      location: { slideIds: [slide.id], elementIds: [e.id], bounds: [e.bounds] },
      message: message(n),
      explanation,
      evidence: [{ type: "count", observed: n, expected: `<= ${max}` }],
    }];
  });

const wordDensity: Rule = {
  id: "cognition.word-density",
  description: "Text volume exceeds the slide's expected information budget.",
  kind: "heuristic",
  defaultSeverity: "warning",
  scope: "slide",
  detection: "deterministic",
  defaultOptions: {}, // maxWords unset → archetype budget
  excludedArchetypes: ["financial-table", "appendix"],
  check({ slide, delivery, options }) {
    const archetype = slide!.context?.archetype;
    const base = (options.maxWords as number | undefined) ?? (archetype && WORD_BUDGET[archetype]) ?? 60;
    const budget = base * (delivery === "self-read" ? 1.5 : 1);
    const counted = textElements(slide!).filter((e) => !UNCOUNTED.has(e.role ?? ""));
    const words = counted.reduce((sum, e) => sum + wordCount(textOf(e)), 0);
    if (words <= budget) return [];
    return [{
      confidence: 1,
      location: { slideIds: [slide!.id], elementIds: counted.map((e) => e.id) },
      message: `${words} words exceeds the budget of ${budget}`,
      explanation: "Dense text competes with the speaker and slows comprehension.",
      evidence: [{ type: "word-count", observed: words, expected: `<= ${budget}` }],
    }];
  },
};

const bulletCount: Rule = {
  id: "cognition.bullet-count",
  description: "A list contains too many independent items.",
  kind: "heuristic",
  defaultSeverity: "warning",
  scope: "slide",
  detection: "deterministic",
  defaultOptions: { maxBullets: 5 },
  check: ({ slide, options }) => perElement(
    slide!, options.maxBullets as number,
    (e) => e.content?.paragraphs?.filter((p) => p.bullet && !p.level).length ?? 0,
    (n) => `List has ${n} bullets`,
    "Long lists exceed what viewers can hold in mind at once.",
  ),
};

const bulletDepth: Rule = {
  id: "cognition.bullet-depth",
  description: "Nested lists introduce unnecessary complexity.",
  kind: "heuristic",
  defaultSeverity: "warning",
  scope: "slide",
  detection: "deterministic",
  defaultOptions: { maxDepth: 1 },
  excludedArchetypes: ["appendix"],
  check: ({ slide, options }) => perElement(
    slide!, options.maxDepth as number,
    (e) => Math.max(0, ...(e.content?.paragraphs?.map((p) => p.level ?? 0) ?? [])),
    (n) => `List nests to level ${n}`,
    "Deep nesting forces viewers to reconstruct an outline instead of listening.",
  ),
};

export const cognitionRules: Rule[] = [wordDensity, bulletCount, bulletDepth];
