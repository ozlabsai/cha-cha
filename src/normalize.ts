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
    for (const k of ["width", "height"] as const) {
      if (!(Number.isFinite(s[k]) && s[k] > 0)) throw new InputError(`${where}.${k} must be a finite positive number`);
    }
    if (!Array.isArray(s.elements)) throw new InputError(`${where}.elements must be an array`);
    const ids = new Set<string>();
    const elements = s.elements.map((e, j) => {
      const ew = `${where}.elements[${j}]`;
      if (!e || typeof e.id !== "string") throw new InputError(`${ew}.id must be a string`);
      if (ids.has(e.id)) throw new InputError(`${where}: duplicate element id "${e.id}"`);
      ids.add(e.id);
      const b = e.bounds;
      if (!b || ![b.x, b.y, b.width, b.height].every(Number.isFinite)) throw new InputError(`${ew}.bounds must have finite x/y/width/height`);
      const c = e.content;
      if (c?.text != null && typeof c.text !== "string") throw new InputError(`${ew}.content.text must be a string`);
      if (c?.paragraphs != null && !(Array.isArray(c.paragraphs) && c.paragraphs.every((x) => typeof x?.text === "string"))) {
        throw new InputError(`${ew}.content.paragraphs must be an array of { text: string }`);
      }
      return { ...e, zIndex: e.zIndex ?? j, style: e.style ?? {}, visible: e.visible ?? true };
    });
    return { ...s, index: s.index ?? i, elements };
  });
  return { ...p, id: p.id ?? "presentation", slides };
}
