import { bottom, contentElements, projectionOverlap, right } from "../geometry.ts";
import type { Element, Finding, Rule } from "../types.ts";

const safeMargins: Rule = {
  id: "layout.safe-margins",
  description: "Critical content is too close to the canvas edge.",
  kind: "heuristic",
  defaultSeverity: "warning",
  scope: "slide",
  detection: "deterministic",
  defaultOptions: { horizontalRatio: 0.05, verticalRatio: 0.05 },
  excludedArchetypes: ["manifesto", "gallery"],
  check({ slide, options }) {
    const { width, height } = slide!;
    const mx = width * (options.horizontalRatio as number);
    const my = height * (options.verticalRatio as number);
    return contentElements(slide!).flatMap((e): Finding[] => {
      const b = e.bounds;
      // Touching or crossing the edge is bleed / out-of-bounds, handled elsewhere.
      if (b.x <= 0 || b.y <= 0 || right(b) >= width || bottom(b) >= height) return [];
      const distances = { left: b.x, right: width - right(b), top: b.y, bottom: height - bottom(b) };
      const sides = Object.entries(distances).filter(([side, d]) => d < (side === "left" || side === "right" ? mx : my));
      if (!sides.length) return [];
      return [{
        confidence: 1,
        location: { slideIds: [slide!.id], elementIds: [e.id], bounds: [b] },
        message: `Content intrudes into the ${sides.map(([s]) => s).join("/")} safe margin`,
        explanation: "Content near the edge feels cramped and may be cropped by projectors or displays.",
        evidence: [{ type: "margin", observed: Object.fromEntries(sides), expected: { horizontal: mx, vertical: my } }],
      }];
    });
  },
};

const spacingSystem: Rule = {
  id: "layout.spacing-system",
  description: "Spacing values deviate from established spacing tokens.",
  kind: "design-contract",
  defaultSeverity: "warning",
  scope: "slide",
  detection: "deterministic",
  defaultOptions: { tolerancePx: 2, maxGapPx: 200 },
  check({ slide, designSystem, scale, options }) {
    if (!designSystem.spacing?.length) return "insufficient-data";
    const tokens = designSystem.spacing.map((t) => t * scale);
    const tolerance = (options.tolerancePx as number) * scale;
    const maxGap = (options.maxGapPx as number) * scale;
    const elements = contentElements(slide!);
    const findings: Finding[] = [];
    for (const a of elements) {
      for (const [axis, cross, start, end] of [["x", "y", "x", right], ["y", "x", "y", bottom]] as const) {
        // Nearest sibling after `a` on this axis that shares a cross-axis span.
        let next: Element | undefined;
        for (const b of elements) {
          if (b === a || b.parentId !== a.parentId || b.bounds[start] < end(a.bounds)) continue;
          if (projectionOverlap(a.bounds, b.bounds, cross) <= 0) continue;
          if (!next || b.bounds[start] < next.bounds[start]) next = b;
        }
        if (!next) continue;
        const gap = next.bounds[start] - end(a.bounds);
        if (gap <= 0 || gap > maxGap || tokens.some((t) => Math.abs(gap - t) <= tolerance)) continue;
        findings.push({
          confidence: 1,
          location: { slideIds: [slide!.id], elementIds: [a.id, next.id], bounds: [a.bounds, next.bounds] },
          message: `${axis === "x" ? "Horizontal" : "Vertical"} gap of ${+gap.toFixed(1)}px is not a spacing token`,
          explanation: "Arbitrary spacing weakens rhythm and reads as accidental.",
          evidence: [{ type: "gap", observed: +gap.toFixed(1), expected: tokens }],
        });
      }
    }
    return findings;
  },
};

export const layoutRules: Rule[] = [safeMargins, spacingSystem];
