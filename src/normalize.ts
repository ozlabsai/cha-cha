// JSON adapter: validate untrusted input and fill defaults (spec §8.1, §8.2 "Structured JSON").
import type { Presentation } from "./types.ts";

export class InputError extends Error {}

export function normalize(input: unknown): Presentation {
  const p = input as Presentation;
  if (!p || typeof p !== "object" || !Array.isArray(p.slides)) throw new InputError("presentation.slides must be an array");
  const slideIds = new Set<string>();
  const slides = p.slides.map((s, i) => {
    const where = `slides[${i}]`;
    if (!s || typeof s.id !== "string") throw new InputError(`${where}.id must be a string`);
    if (slideIds.has(s.id)) throw new InputError(`duplicate slide id "${s.id}"`);
    slideIds.add(s.id);
    if (!(s.width > 0 && s.height > 0)) throw new InputError(`${where}: width/height must be positive numbers`);
    if (!Array.isArray(s.elements)) throw new InputError(`${where}.elements must be an array`);
    const ids = new Set<string>();
    const elements = s.elements.map((e, j) => {
      const ew = `${where}.elements[${j}]`;
      if (!e || typeof e.id !== "string") throw new InputError(`${ew}.id must be a string`);
      if (ids.has(e.id)) throw new InputError(`${where}: duplicate element id "${e.id}"`);
      ids.add(e.id);
      const b = e.bounds;
      if (!b || ![b.x, b.y, b.width, b.height].every(Number.isFinite)) throw new InputError(`${ew}.bounds must have finite x/y/width/height`);
      return { ...e, zIndex: e.zIndex ?? j, style: e.style ?? {}, visible: e.visible ?? true };
    });
    return { ...s, index: s.index ?? i, elements };
  });
  return { ...p, id: p.id ?? "presentation", slides };
}
