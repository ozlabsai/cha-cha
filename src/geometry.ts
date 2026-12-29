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

// ponytail: keyed on the array identity; a caller that pushes into slide.elements in place gets a stale map.
const idMaps = new WeakMap<Element[], Map<string, Element>>();

export const ancestors = (el: Element, slide: Slide): Element[] => {
  let byId = idMaps.get(slide.elements);
  if (!byId) idMaps.set(slide.elements, (byId = new Map(slide.elements.map((e) => [e.id, e]))));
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

/** Content elements with a real footprint: the set geometry rules compare. */
export const eligible = (slide: Slide) =>
  contentElements(slide).filter((e) => e.bounds.width > 0 && e.bounds.height > 0);

/** Signed per-axis gaps: positive = separated by that much, negative = projections overlap by that much. */
export const gaps = (a: Box, b: Box) => ({ dx: -projectionOverlap(a, b, "x"), dy: -projectionOverlap(a, b, "y") });

/** Bounds inset by style.padding: where text lays out. */
export function textFrame(el: Element): Box {
  const p = el.style.padding ?? 0;
  const { top, right: r, bottom: b, left } = typeof p === "number" ? { top: p, right: p, bottom: p, left: p } : p;
  const { x, y, width, height } = el.bounds;
  return { x: x + left, y: y + top, width: width - left - r, height: height - top - b };
}

const CJK = "\\u2e80-\\u9fff\\uac00-\\ud7af\\uf900-\\ufaff\\uff00-\\uffef";
const TOKENS = new RegExp(`(\\s+)|([${CJK}])|[^\\s${CJK}]+`, "gu");
// ponytail: uncalibrated low-end char widths (em per char); calibrate against rendered decks.
const FONT_CLASSES: [string, RegExp, number][] = [
  ["mono", /mono|courier|consol|menlo/i, 0.6],
  ["condensed", /condensed|narrow|compressed/i, 0.38],
  ["serif", /^(?!.*sans).*(serif|times|georgia|garamond)/i, 0.42],
  ["sans", /(?:)/, 0.45],
];

export interface TextEstimate { lines: number; lineH: number; singleLineW: number; fontClass: string; charFactor: number }

/** Greedy word-wrap estimate of the text's line count; null without a font size. */
export function estimateText(el: Element): TextEstimate | null {
  const { fontSize, lineHeight = 1.2, fontFamily = "" } = el.style;
  const W = textFrame(el).width;
  if (!fontSize || W <= 0) return null;
  const text = textOf(el);
  const [fontClass, , factor] = FONT_CLASSES.find(([, re]) => re.test(fontFamily))!;
  const charFactor = /\p{Lu}/u.test(text) && !/\p{Ll}/u.test(text) ? factor * 1.25 : factor;
  const cw = fontSize * charFactor;
  let lines = 0, singleLineW = 0;
  for (const para of text.split("\n")) {
    lines++;
    let x = 0, unwrapped = 0, spaced = false;
    for (const [tok, space, cjk] of para.matchAll(TOKENS)) {
      if (space) { spaced = true; continue; }
      const w = cjk ? fontSize : tok.length * cw;
      const sp = spaced ? cw : 0;
      spaced = false;
      unwrapped += (unwrapped ? sp : 0) + w;
      if (x && x + sp + w <= W) { x += sp + w; continue; }
      if (x) lines++;
      const n = Math.ceil(w / W); // a word wider than the line breaks across n lines
      lines += n - 1;
      x = w - (n - 1) * W;
    }
    singleLineW = Math.max(singleLineW, unwrapped);
  }
  return { lines, lineH: lineHeight <= 3 ? fontSize * lineHeight : lineHeight, singleLineW, fontClass, charFactor };
}

/** Where the glyphs sit: measured or estimated size, placed in the text frame by its alignment. */
export function inkBox(el: Element): { box: Box; basis: "measured" | "estimate" } | null {
  const f = textFrame(el);
  const m = el.content?.measured;
  const est = m ? null : estimateText(el);
  if (!m && !est) return null;
  const width = m ? m.width : est!.lines === 1 ? Math.min(f.width, est!.singleLineW) : f.width;
  const height = m ? m.height : est!.lines * est!.lineH;
  const slack = (free: number, align = "") => (["center", "middle"].includes(align) ? free / 2 : ["right", "bottom"].includes(align) ? free : 0);
  return {
    box: { x: f.x + slack(f.width - width, el.style.textAlign), y: f.y + slack(f.height - height, el.style.verticalAlign), width, height },
    basis: m ? "measured" : "estimate",
  };
}
