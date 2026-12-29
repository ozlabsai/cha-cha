// JSON adapter: validate untrusted input and fill defaults (spec §8.1, §8.2 "Structured JSON").
import type { Element, Presentation } from "./types.ts";

export class InputError extends Error {}

type Range = readonly [ok: (n: number) => boolean, rule: string];
const ANY: Range = [() => true, ""];
const POSITIVE: Range = [(n) => n > 0, " > 0"];
const NON_NEGATIVE: Range = [(n) => n >= 0, " >= 0"];
const UNIT: Range = [(n) => n >= 0 && n <= 1, " in [0, 1]"];
const SIZE = ["width", "height"], SIDES = ["top", "right", "bottom", "left"];

// Every numeric model field, by path from the element. Absent is fine; anything else (strings, NaN, null) is rejected,
// since NaN makes every rule comparison false and the check silently passes. `keys`: an object whose keys are all
// required numbers; `bare`: a plain number is accepted too (padding is `number | sides`).
const NUMERIC: { path: string; range: Range; keys?: string[]; bare?: boolean }[] = [
  { path: "zIndex", range: ANY },
  { path: "rotation", range: ANY },
  { path: "style.fontSize", range: POSITIVE },
  { path: "style.fontWeight", range: ANY },
  { path: "style.lineHeight", range: ANY },
  { path: "style.letterSpacing", range: ANY },
  { path: "style.opacity", range: UNIT },
  { path: "style.radius", range: ANY },
  { path: "style.padding", range: ANY, keys: SIDES, bare: true },
  { path: "content.measured", range: NON_NEGATIVE, keys: SIZE },
  { path: "content.intrinsic", range: NON_NEGATIVE, keys: SIZE },
];

function checkNumber(v: unknown, path: string, [ok, rule]: Range) {
  if (!(typeof v === "number" && Number.isFinite(v) && ok(v))) throw new InputError(`${path} must be a finite number${rule}`);
}

function checkNumeric(e: Element, ew: string) {
  for (const { path, range, keys, bare = !keys } of NUMERIC) {
    const v = path.split(".").reduce<any>((o, k) => o?.[k], e);
    if (v === undefined) continue;
    if (keys && v !== null && typeof v === "object") for (const k of keys) checkNumber(v[k], `${ew}.${path}.${k}`, range);
    else if (bare) checkNumber(v, `${ew}.${path}`, range);
    else throw new InputError(`${ew}.${path} must be an object of finite ${keys!.join("/")}`);
  }
  e.content?.paragraphs?.forEach((x, k) => x.level !== undefined && checkNumber(x.level, `${ew}.content.paragraphs[${k}].level`, ANY));
}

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
      const out = { ...e, zIndex: e.zIndex ?? j, style: e.style ?? {}, visible: e.visible ?? true };
      checkNumeric(out, ew);
      return out;
    });
    return { ...s, index: s.index ?? i, elements };
  });
  return { ...p, id: p.id ?? "presentation", slides };
}
