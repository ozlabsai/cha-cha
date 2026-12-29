import { ancestors, bottom, contentElements, eligible, gap, inkBox, intersection, projectionOverlap, right } from "../geometry.ts";
import type { Element, Finding, Rule } from "../types.ts";

const safeMargins: Rule = {
  id: "layout.safe-margins",
  description: "Critical content is too close to the canvas edge.",
  kind: "heuristic",
  // ponytail: measured 10% precision (2 TP / 20) on 164 real slides, most hits a design's own 28-36px column inset.
  // Policy: a heuristic under 50% over 10+ hits drops one step. Configure "warning" to restore it.
  defaultSeverity: "suggestion",
  scope: "slide",
  detection: "deterministic",
  // ponytail: 3% is calibrated on one real design system's insets; configurable per deck. 0.02 cleared every
  // false positive there but risks overfitting to that one system.
  defaultOptions: { horizontalRatio: 0.03, verticalRatio: 0.03 },
  excludedArchetypes: ["manifesto", "gallery"],
  check({ slide, options, scale }) {
    const { width, height } = slide!;
    const eps = 0.5 * scale; // an element sitting exactly on the margin passes despite sub-pixel layout
    const mx = width * (options.horizontalRatio as number) - eps;
    const my = height * (options.verticalRatio as number) - eps;
    // Page numbers and footers belong in the margin band.
    return contentElements(slide!).filter((e) => e.role !== "navigation").flatMap((e): Finding[] => {
      // Touching or crossing the edge is bleed / out-of-bounds, handled elsewhere.
      const { x, y, width: w, height: h } = e.bounds;
      if (x <= 0 || y <= 0 || x + w >= width || y + h >= height) return [];
      // Measured text: test where the glyphs sit, not the (often much wider) block box.
      const b = e.content?.measured ? inkBox(e)!.box : e.bounds;
      const distances = { left: b.x, right: width - right(b), top: b.y, bottom: height - bottom(b) };
      const sides = Object.entries(distances).filter(([side, d]) => d < (side === "left" || side === "right" ? mx : my));
      if (!sides.length) return [];
      return [{
        confidence: 1,
        location: { slideIds: [slide!.id], elementIds: [e.id], bounds: [b] },
        message: `Content intrudes into the ${sides.map(([s]) => s).join("/")} safe margin`,
        explanation: "Content near the edge feels cramped and may be cropped by projectors or displays.",
        evidence: [{ type: "margin", observed: Object.fromEntries(sides), expected: { horizontal: mx + eps, vertical: my + eps } }],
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

/** Widest edge of the members' minimum spanning tree (Prim, O(n²)): the largest gap holding the group together. */
function widestLink(els: Element[]) {
  const dist = els.map((e) => gap(els[0].bounds, e.bounds)), from = els.map(() => 0), done = els.map((_, i) => i === 0);
  let widest = { d: 0, pair: [els[0], els[0]] };
  for (let k = 1; k < els.length; k++) {
    const j = dist.reduce((best, d, i) => (!done[i] && (best < 0 || d < dist[best]) ? i : best), -1);
    done[j] = true;
    if (dist[j] >= widest.d) widest = { d: dist[j], pair: [els[from[j]], els[j]] };
    els.forEach((e, i) => {
      const d = gap(els[j].bounds, e.bounds);
      if (!done[i] && d < dist[i]) [dist[i], from[i]] = [d, j];
    });
  }
  return widest;
}

const groupSpacing: Rule = {
  id: "layout.group-spacing",
  description: "A group's members sit farther apart than the group sits from its neighbors.",
  kind: "heuristic",
  defaultSeverity: "warning",
  scope: "slide",
  detection: "deterministic",
  defaultOptions: { ratio: 1.2, minDifference: 8 },
  check({ slide, scale, options }) {
    const s = slide!;
    const els = eligible(s);
    const groups = new Map<string, Element[]>();
    for (const e of els) if (e.groupId) groups.set(e.groupId, [...(groups.get(e.groupId) ?? []), e]);
    return [...groups].flatMap(([groupId, members]): Finding[] => {
      if (members.length < 2) return [];
      const outsiders = els.filter((o) => !members.includes(o) && o.type !== "line" && o.type !== "connector" &&
        !members.some((m) => ancestors(m, s).includes(o) || intersection(m.bounds, o.bounds)));
      if (!outsiders.length) return [];
      const intra = widestLink(members);
      let ext = { d: Infinity, pair: [members[0], outsiders[0]] };
      for (const m of members) for (const o of outsiders) {
        const d = gap(m.bounds, o.bounds);
        if (d < ext.d) ext = { d, pair: [m, o] };
      }
      if (intra.d < (options.ratio as number) * ext.d || intra.d - ext.d < (options.minDifference as number) * scale) return [];
      const ids = (list: Element[]) => list.map((e) => e.id);
      return [{
        confidence: 0.75,
        location: { slideIds: [s.id], elementIds: ids(members), bounds: members.map((m) => m.bounds) },
        message: `Group ${groupId} is looser inside (${+intra.d.toFixed(1)}px) than to ${ext.pair[1].id} (${+ext.d.toFixed(1)}px)`,
        explanation: "Proximity signals belonging; a gap inside the group wider than the gap outside it breaks the grouping.",
        evidence: [{
          type: "group-spacing",
          observed: {
            groupId, memberIds: ids(members), intraGap: +intra.d.toFixed(2), intraPair: ids(intra.pair),
            extGap: +ext.d.toFixed(2), extPair: ids(ext.pair), ratio: +(intra.d / ext.d).toFixed(2),
          },
          expected: { maxRatio: options.ratio },
        }],
      }];
    });
  },
};

export const layoutRules: Rule[] = [safeMargins, spacingSystem, groupSpacing];
