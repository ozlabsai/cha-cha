import { parseColor } from "../color.ts";
import {
  ancestors, area, bottom, contains, eligible, estimateText, gaps, inkBox, intersection, right, textElements,
  textFrame, textOf, visibleElements,
} from "../geometry.ts";
import type { Box, Element, Finding, FixSuggestion, Rule, Slide } from "../types.ts";

const at = (slide: Slide, ...els: Element[]) =>
  ({ slideIds: [slide.id], elementIds: els.map((e) => e.id), bounds: els.map((e) => e.bounds) });
const r2 = (n: number) => +n.toFixed(2);
/** a ≤ b, forgiving float noise relative to the operands (thresholds scaled by 2/3 are inexact). */
const le = (a: number, b: number) => a <= b + 1e-9 * Math.max(1, Math.abs(a), Math.abs(b));
/** One is an ancestor of the other. */
const lineage = (a: Element, b: Element, s: Slide) => ancestors(a, s).includes(b) || ancestors(b, s).includes(a);
/** Has a visible fill or stroke, so its edges read as edges. */
const painted = (e: Element) => [e.style.fill, e.style.stroke].some((c) => (parseColor(c)?.[3] ?? 0) > 0);
const notLine = (e: Element) => e.type !== "line" && e.type !== "connector";

// ---------- near-alignment ----------

type Axis = "x" | "y";
type Edge = "left" | "centerX" | "right" | "top" | "centerY" | "bottom";
const EDGES: Record<Axis, Edge[]> = { x: ["left", "centerX", "right"], y: ["top", "centerY", "bottom"] };
const TEXT_EDGE: Record<string, Edge> = { center: "centerX", right: "right", middle: "centerY", bottom: "bottom" };

/** Anchor positions (raw px). Text aligns by one anchor per axis on its text frame, picked by its alignment. */
function anchors(e: Element): Partial<Record<Edge, number>> {
  const b = e.type === "text" ? textFrame(e) : e.bounds;
  const all = { left: b.x, centerX: b.x + b.width / 2, right: right(b), top: b.y, centerY: b.y + b.height / 2, bottom: bottom(b) };
  if (e.type !== "text") return all;
  const h = TEXT_EDGE[e.style.textAlign ?? ""] ?? "left", v = TEXT_EDGE[e.style.verticalAlign ?? ""] ?? "top";
  return { [h]: all[h], [v]: all[v] };
}

/** Single-linkage clusters of sorted values; a cluster's value is its median. */
function cluster(points: { v: number; e: Element }[], tol: number) {
  const groups: (typeof points)[] = [];
  for (const p of [...points].sort((a, b) => a.v - b.v)) {
    const g = groups.at(-1);
    if (g && le(p.v - g.at(-1)!.v, tol)) g.push(p);
    else groups.push([p]);
  }
  return groups.map((g) => ({ v: (g[(g.length - 1) >> 1].v + g[g.length >> 1].v) / 2, members: g.map((p) => p.e) }));
}

/** Alignment authority: title first, then larger, then higher, then further left. */
const rank = (a: Element, b: Element) =>
  +(b.role === "title") - +(a.role === "title") || area(b.bounds) - area(a.bounds) || a.bounds.y - b.bounds.y || a.bounds.x - b.bounds.x;
const leader = (els: Element[]) => [...els].sort(rank)[0];

const nearAlignment: Rule = {
  id: "geometry.near-alignment",
  description: "An element sits a few pixels off an alignment its neighbors share.",
  kind: "heuristic",
  defaultSeverity: "warning",
  scope: "slide",
  detection: "deterministic",
  defaultOptions: { tolerance: 0.5, minOffset: 2, maxOffset: 8, proximity: 240 },
  check({ slide, scale, options }) {
    const s = slide!;
    const [tol, lo, hi, near] = ["tolerance", "minOffset", "maxOffset", "proximity"].map((k) => (options[k] as number) * scale);
    const all = eligible(s);
    const els = all.filter((e) => notLine(e) && e.role !== "navigation"); // footers and page numbers align to the page, not content
    // The panel an element sits in: its nearest painted or image ancestor (undefined = the slide itself).
    const panel = new Map(els.map((e) => [e, ancestors(e, s).find((a) => a.type === "image" || painted(a))]));
    const anchorOf = new Map(els.map((e) => [e, anchors(e)]));
    const clusters = Object.fromEntries(Object.values(EDGES).flat().map((k) =>
      [k, cluster(els.flatMap((e) => (anchorOf.get(e)![k] === undefined ? [] : [{ v: anchorOf.get(e)![k]!, e }])), tol)]));

    const relation = (e: Element, r: Element, axis: Axis) => {
      if (contains(e.bounds, r.bounds) || contains(r.bounds, e.bounds) || lineage(e, r, s)) return null;
      if ((e.parentId && e.parentId === r.parentId) || (e.groupId && e.groupId === r.groupId)) return "sibling";
      if (e.role && e.type === r.type && e.role === r.role) return "same-role";
      const { dx, dy } = gaps(e.bounds, r.bounds);
      return le(Math.max(0, axis === "x" ? dy : dx), near) && panel.get(e) === panel.get(r) ? "proximity" : null;
    };

    const findings: Finding[] = [];
    for (const e of els) for (const axis of ["x", "y"] as const) {
      const mine = anchorOf.get(e)!;
      const edges = EDGES[axis].filter((k) => mine[k] !== undefined);
      const exact = edges.map((k) => els.filter((o) => { const v = anchorOf.get(o)![k]; return o !== e && v !== undefined && le(Math.abs(v - mine[k]!), tol); }));
      const ownGroup = [e, ...exact.reduce((a, b) => (b.length > a.length ? b : a), [])];
      const own = ownGroup.length;

      const hits = edges.flatMap((edge) => {
        const a = mine[edge]!;
        const cands = clusters[edge].filter((c) => !c.members.includes(e) && le(lo, Math.abs(c.v - a)) &&
          le(Math.abs(c.v - a), hi) && c.members.some((r) => relation(e, r, axis)));
        if (!cands.length) return [];
        const best = cands.reduce((p, q) => (q.members.length > p.members.length ? q : p));
        const support = best.members.length;
        if (cands.some((c) => c !== best && c.members.length === support)) return []; // between two alignments: ambiguous
        if (support < own || (support === own && rank(leader(best.members), leader(ownGroup)) >= 0)) return [];
        return [{ edge, a, best, support, delta: best.v - a }];
      });
      hits.sort((p, q) => q.support - p.support || Math.abs(p.delta) - Math.abs(q.delta) ||
        EDGES[axis].indexOf(p.edge) - EDGES[axis].indexOf(q.edge));
      if (!hits.length) continue;
      const { edge, a, best, support, delta } = hits[0];

      const confidence = support > own ? 0.9 : 0.75;
      const moved = { ...e.bounds, [axis]: e.bounds[axis] + delta };
      const canvas = { x: 0, y: 0, width: s.width, height: s.height };
      const review = [
        confidence < 0.9 && "the target alignment only wins a tie-break",
        own > 1 && `${e.id} is already aligned with ${own - 1} other element(s)`,
        all.some((o) => o !== e && !lineage(e, o, s) && !intersection(e.bounds, o.bounds) && intersection(moved, o.bounds)) &&
          "the move creates a new overlap",
        contains(canvas, e.bounds) && !contains(canvas, moved) && "the move pushes it off the canvas",
      ].filter((x) => x !== false);
      const fix: FixSuggestion = {
        description: `Move ${e.id} ${r2(delta)}px on ${axis} to align its ${edge} with ${best.members.map((m) => m.id).join(", ")}` +
          (review.length ? ` (review: ${review.join("; ")})` : ""),
        safety: review.length ? "review" : "safe",
        operations: [e, ...s.elements.filter((d) => ancestors(d, s).includes(e))].map((d) =>
          ({ op: "move", slideId: s.id, elementId: d.id, to: { [axis]: d.bounds[axis] + delta } })),
      };
      findings.push({
        confidence,
        location: at(s, e),
        message: `${e.id} ${edge} is ${r2(Math.abs(delta))}px off the alignment shared by ${support} element(s)`,
        explanation: "A near-miss alignment reads as a mistake; snap it or make the offset deliberate.",
        evidence: [{
          type: "alignment",
          observed: {
            elementId: e.id, axis, edge, value: r2(a), delta: r2(delta), deltaRef: r2(delta / scale),
            alignedWith: best.members.map((m) => m.id), relation: best.members.map((r) => relation(e, r, axis)).find(Boolean),
          },
          expected: r2(best.v),
        }],
        suggestions: [fix],
      });
    }
    return findings;
  },
};

// ---------- overlap ----------

type Cls = "T" | "V" | "I" | "C" | "S";
const ORDER = "TVICS";
const classOf = (e: Element): Cls | null =>
  e.type === "text" ? (textOf(e).trim() ? "T" : null)
  : e.type === "chart" || e.type === "table" ? "V"
  : e.type === "image" ? "I"
  : e.type === "icon" ? "C"
  : e.type === "shape" && painted(e) ? "S" : null;

const partial = (a: Box, b: Box, eps: number) => !contains(a, b, eps) && !contains(b, a, eps);
/** Text overlaid fully inside a visual (a caption) is intended. */
const notCaption = (t: Box, v: Box, eps: number) => !contains(v, t, eps);
/** Which overlapping class pairs are defects; `a` is the earlier class in ORDER, text boxes are ink. Unlisted pairs never flag. */
const OVERLAP_DEFECT: Record<string, (a: Box, b: Box, eps: number, card: number) => boolean> = {
  TT: () => true,
  TV: notCaption,
  TI: notCaption,
  TC: partial,
  TS: (t, sh, eps, card) => partial(t, sh, eps) && area(sh) >= area(t) &&
    Math.max(sh.x - t.x, right(t) - right(sh), sh.y - t.y, bottom(t) - bottom(sh)) >= card, // straddles a card edge
  VV: partial,
  VI: partial,
};

const overlap: Rule = {
  id: "geometry.overlap",
  description: "Content elements collide.",
  kind: "invariant",
  defaultSeverity: "error",
  scope: "slide",
  detection: "deterministic",
  defaultOptions: { minArea: 100, minSide: 4, cardDepth: 8, epsilon: 1 },
  check({ slide, scale, options }) {
    const s = slide!;
    const [minSide, card, eps] = ["minSide", "cardDepth", "epsilon"].map((k) => (options[k] as number) * scale);
    const minArea = (options.minArea as number) * scale * scale;
    const items = eligible(s).filter(notLine).flatMap((e): { e: Element; cls: Cls; box?: Box; basis: string }[] => {
      const cls = classOf(e);
      if (cls !== "T") return cls ? [{ e, cls, box: e.bounds, basis: "bounds" }] : [];
      const ink = inkBox(e); // box undefined: unknown ink
      return [{ e, cls, box: ink?.box, basis: ink?.basis ?? "unknown" }];
    }).sort((p, q) => ORDER.indexOf(p.cls) - ORDER.indexOf(q.cls));

    const findings: Finding[] = [];
    let checked = 0, unknown = 0;
    items.forEach((a, i) => items.slice(i + 1).forEach((b) => {
      const key = a.cls + b.cls;
      const hit = a.box && b.box ? intersection(a.box, b.box) : null;
      // Candidates are defect pairs whose ink or frames meet: cheap geometry first, lineage only for those.
      if (!OVERLAP_DEFECT[key] || (!hit && !intersection(a.e.bounds, b.e.bounds))) return;
      if ((a.e.groupId && a.e.groupId === b.e.groupId) || lineage(a.e, b.e, s)) return;
      if (!a.box || !b.box) return void unknown++; // unknown ink: precision over recall, skip
      checked++;
      if (!hit || area(hit) < minArea || Math.min(hit.width, hit.height) < (key === "TS" ? card : minSide)) return;
      if (!OVERLAP_DEFECT[key](a.box, b.box, eps, card)) return;
      const texts = [a, b].filter((x) => x.cls === "T");
      const basis = !texts.length ? "bounds" : texts.some((x) => x.basis === "estimate") ? "ink-estimate" : "ink-measured";
      findings.push({
        confidence: key === "TS" ? 0.75 : basis === "ink-estimate" ? 0.8 : 0.95,
        location: at(s, a.e, b.e),
        message: `${a.e.id} overlaps ${b.e.id} (${r2(hit.width)}×${r2(hit.height)}px)`,
        explanation: "Colliding content hides information and looks broken.",
        evidence: [{
          type: "overlap",
          observed: {
            aId: a.e.id, bId: b.e.id, classes: key, basis,
            intersection: { x: r2(hit.x), y: r2(hit.y), w: r2(hit.width), h: r2(hit.height), area: r2(area(hit)) },
          },
        }],
      });
    }));
    return unknown && !checked ? "insufficient-data" : findings;
  },
};

// ---------- tangency ----------

const tangency: Rule = {
  id: "geometry.tangency",
  description: "Two visible edges almost touch: abut them or open a real gap.",
  kind: "heuristic",
  defaultSeverity: "warning",
  scope: "slide",
  detection: "deterministic",
  defaultOptions: { abut: 0.5, maxGap: 12, gutterTolerance: 1, minCrossOverlap: 0.25 },
  check({ slide, scale, options }) {
    const s = slide!;
    const [abut, maxGap, gutter] = ["abut", "maxGap", "gutterTolerance"].map((k) => (options[k] as number) * scale);
    const els = eligible(s).filter((e) => ["image", "chart", "table"].includes(e.type) || (e.type === "shape" && painted(e)));
    const pairs = els.flatMap((a, i) => els.slice(i + 1).flatMap((b) => {
      const { dx, dy } = gaps(a.bounds, b.bounds); // containment and diagonals fail both axis tests
      const axis = dx > 0 && dy < 0 ? "x" : dy > 0 && dx < 0 ? "y" : null;
      if (!axis) return [];
      const [d, cross, extent] = axis === "x" ? [dx, -dy, "height"] as const : [dy, -dx, "width"] as const;
      if (le(d, abut) || !le(d, maxGap) || cross < (options.minCrossOverlap as number) * Math.min(a.bounds[extent], b.bounds[extent])) return [];
      return lineage(a, b, s) ? [] : [{ a, b, axis, d }];
    }));
    // A repeated gap is a gutter, not an accident.
    return pairs.filter((p) => !pairs.some((q) => q !== p && le(Math.abs(q.d - p.d), gutter))).map(({ a, b, axis, d }): Finding => ({
      confidence: d <= 6 * scale ? 0.8 : 0.6,
      location: at(s, a, b),
      message: `${a.id} and ${b.id} are ${r2(d)}px apart: almost touching`,
      explanation: "A hairline gap reads as a misplaced edge; abut the elements or separate them clearly.",
      evidence: [{ type: "gap", observed: { aId: a.id, bId: b.id, axis, gap: r2(d), gapRef: r2(d / scale) }, expected: { abut, minGap: maxGap } }],
    }));
  },
};

// ---------- text-overflow ----------

const textOverflow: Rule = {
  id: "geometry.text-overflow",
  description: "Text does not fit its box.",
  kind: "invariant",
  defaultSeverity: "error",
  scope: "slide",
  detection: "deterministic",
  defaultOptions: { tolerance: 1 },
  check({ slide, scale, options }) {
    const s = slide!;
    const tol = (options.tolerance as number) * scale;
    const texts = textElements(s).filter((e) => e.bounds.height > 0);
    const judged = texts.filter((e) => e.style.autoShrink || e.content?.overflow !== undefined || e.content?.measured || estimateText(e));
    if (texts.length && !judged.length) return "insufficient-data";
    return judged.flatMap((e): Finding[] => {
      const { width, height } = e.bounds;
      if (e.style.autoShrink) return [];
      const flag = (confidence: number, observed: Record<string, unknown>, expected: unknown): Finding[] => [{
        confidence,
        ...(confidence < 0.75 && { severity: "warning" as const }),
        location: at(s, e),
        message: `Text in ${e.id} overflows its box`,
        explanation: "Overflowing text gets clipped or collides with neighbors.",
        evidence: [{ type: "text-fit", observed, expected }],
      }];
      const c = e.content!;
      if (c.overflow !== undefined) return c.overflow ? flag(1, { basis: "adapter" }, { overflow: false }) : [];
      if (c.measured) {
        const fits = le(c.measured.height, height + tol) && le(c.measured.width, width + tol);
        return fits ? [] : flag(1, { basis: "measured", ...c.measured }, { width, height });
      }
      const est = estimateText(e);
      if (!est) return [];
      const capacity = Math.floor((textFrame(e).height + 0.25 * est.lineH) / est.lineH);
      if (est.lines <= capacity) return [];
      return flag(r2(Math.min(0.85, 0.55 + 0.1 * (est.lines - capacity))), {
        basis: "estimate", estLines: est.lines, capacity, lineH: r2(est.lineH), estHeight: r2(est.lines * est.lineH),
        boxHeight: height, fontClass: est.fontClass, charFactor: est.charFactor,
      }, { maxLines: capacity });
    });
  },
};

// ---------- out-of-bounds, clipping, distortion ----------

const outOfBounds: Rule = {
  id: "geometry.out-of-bounds",
  description: "Content extends past the canvas.",
  kind: "invariant",
  defaultSeverity: "error",
  scope: "slide",
  detection: "deterministic",
  defaultOptions: { tolerance: 1 },
  check({ slide, scale, options }) {
    const s = slide!;
    const tol = (options.tolerance as number) * scale;
    return eligible(s).flatMap((e): Finding[] => {
      const b = e.bounds;
      const past = { left: -b.x, top: -b.y, right: right(b) - s.width, bottom: bottom(b) - s.height };
      const sides = Object.entries(past).filter(([, d]) => !le(d, tol));
      if (!sides.length) return [];
      // An image or shape touching two canvas edges is most likely a deliberate bleed.
      const bleed = (e.type === "image" || e.type === "shape") && Object.values(past).filter((d) => d >= 0).length >= 2;
      return [{
        confidence: 1,
        ...(bleed && { severity: "warning" as const }),
        location: at(s, e),
        message: `${e.id} extends past the ${sides.map(([side]) => side).join("/")} canvas edge`,
        explanation: "Off-canvas content is cropped when presented.",
        evidence: [{ type: "bounds", observed: Object.fromEntries(sides.map(([k, d]) => [k, r2(d)])), expected: { maxOverhang: tol } }],
      }];
    });
  },
};

const clipping: Rule = {
  id: "geometry.clipping",
  description: "Content extends past a clipping ancestor and is cut off.",
  kind: "invariant",
  defaultSeverity: "error",
  scope: "slide",
  detection: "deterministic",
  defaultOptions: { tolerance: 1 },
  check({ slide, scale, options }) {
    const s = slide!;
    const tol = (options.tolerance as number) * scale;
    return eligible(s).flatMap((e): Finding[] => {
      // Unpainted text shows only its glyphs; a painted box shows its whole frame.
      const box = (e.type === "text" && !painted(e) && e.content?.measured && inkBox(e)?.box) || e.bounds;
      const clip = ancestors(e, s).find((a) => a.style.clip && !contains(a.bounds, box, tol));
      if (!clip) return [];
      return [{
        confidence: 1,
        location: at(s, e, clip),
        message: `${e.id} is cut off by clipping container ${clip.id}`,
        explanation: "Clipped content hides part of the element.",
        evidence: [{ type: "clip", observed: box, expected: clip.bounds }],
      }];
    });
  },
};

const distortion: Rule = {
  id: "geometry.distortion",
  description: "An image is stretched away from its intrinsic aspect ratio.",
  kind: "invariant",
  defaultSeverity: "error",
  scope: "slide",
  detection: "deterministic",
  defaultOptions: { tolerance: 0.02 },
  check({ slide, options }) {
    const s = slide!;
    const images = visibleElements(s).filter((e) => e.type === "image" || e.type === "icon");
    if (!images.length) return "not-applicable";
    const sized = images.filter((e) => e.content?.intrinsic?.width && e.content.intrinsic.height && e.bounds.width > 0 && e.bounds.height > 0);
    if (!sized.length) return "insufficient-data";
    return sized.flatMap((e): Finding[] => {
      const { width, height } = e.content!.intrinsic!;
      const rendered = e.bounds.width / e.bounds.height, intrinsic = width / height;
      if (le(Math.abs(rendered / intrinsic - 1), options.tolerance as number)) return [];
      return [{
        confidence: 1,
        location: at(s, e),
        message: `${e.id} is stretched (${r2(rendered)} vs intrinsic ${r2(intrinsic)} aspect ratio)`,
        explanation: "Distorted images look careless; scale proportionally and crop instead.",
        evidence: [{ type: "aspect-ratio", observed: r2(rendered), expected: r2(intrinsic) }],
      }];
    });
  },
};

export const geometryRules: Rule[] = [outOfBounds, clipping, textOverflow, overlap, nearAlignment, tangency, distortion];
