import type { Box, Element, Slide } from "./types.ts";

export const REFERENCE_WIDTH = 1920;

export const right = (b: Box) => b.x + b.width;
export const bottom = (b: Box) => b.y + b.height;
export const area = (b: Box) => Math.max(0, b.width) * Math.max(0, b.height);

export function intersection(a: Box, b: Box): Box | null {
  const x = Math.max(a.x, b.x), y = Math.max(a.y, b.y);
  const w = Math.min(right(a), right(b)) - x, h = Math.min(bottom(a), bottom(b)) - y;
  return w > 0 && h > 0 ? { x, y, width: w, height: h } : null;
}

/** `inner` fully inside `outer`, with `tol` px slack. */
export const contains = (outer: Box, inner: Box, tol = 0) =>
  inner.x >= outer.x - tol && inner.y >= outer.y - tol &&
  right(inner) <= right(outer) + tol && bottom(inner) <= bottom(outer) + tol;

/** Length of overlap of the two boxes' projections on an axis (negative = separated). */
export const projectionOverlap = (a: Box, b: Box, axis: "x" | "y") =>
  axis === "x" ? Math.min(right(a), right(b)) - Math.max(a.x, b.x)
               : Math.min(bottom(a), bottom(b)) - Math.max(a.y, b.y);

/** Edge-to-edge distance between two boxes (0 if touching/overlapping). */
export function gap(a: Box, b: Box): number {
  const dx = Math.max(0, Math.max(a.x, b.x) - Math.min(right(a), right(b)));
  const dy = Math.max(0, Math.max(a.y, b.y) - Math.min(bottom(a), bottom(b)));
  return Math.hypot(dx, dy);
}

/** Covers ≥90% of the canvas: treated as background, not content. */
export const isBackground = (el: Element, slide: Slide) =>
  area(intersection(el.bounds, { x: 0, y: 0, width: slide.width, height: slide.height }) ?? { x: 0, y: 0, width: 0, height: 0 })
    >= 0.9 * slide.width * slide.height;

/** Elements v0 geometry rules reason about: visible, unrotated, not groups. */
export const visibleElements = (slide: Slide) =>
  slide.elements.filter((e) => e.visible && !e.rotation && e.type !== "group");

/** Non-decorative, non-background content. */
export const contentElements = (slide: Slide) =>
  visibleElements(slide).filter((e) => !e.decorative && e.role !== "decoration" && !isBackground(e, slide));

export const textOf = (el: Element): string =>
  el.content?.paragraphs?.map((p) => p.text).join("\n") ?? el.content?.text ?? "";

export const wordCount = (s: string) => s.split(/\s+/).filter(Boolean).length;

export const ancestors = (el: Element, slide: Slide): Element[] => {
  const byId = new Map(slide.elements.map((e) => [e.id, e]));
  const out: Element[] = [];
  for (let p = el.parentId && byId.get(el.parentId); p; p = p.parentId ? byId.get(p.parentId) : undefined) {
    if (out.includes(p)) break; // ponytail: cycle guard, input is untrusted
    out.push(p);
  }
  return out;
};

/** Visible, non-decorative elements that carry text. */
export const textElements = (slide: Slide) =>
  visibleElements(slide).filter((e) => !e.decorative && e.role !== "decoration" && textOf(e).trim());
