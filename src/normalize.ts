// JSON adapter: validate untrusted input and fill defaults (spec §8.1, §8.2 "Structured JSON").
import type { Config, ElementStyle, ElementType, Presentation, Severity } from "./types.ts";

export class InputError extends Error {}

// A field's contract: throw an InputError naming `path` unless `v` has the right shape. Absent (undefined) optional
// fields are skipped by `obj`; anything else, null included, must match, since a malformed value read as "absent"
// (or NaN, which makes every rule comparison false) silently passes the checks.
type Check = (v: unknown, path: string) => void;

function fail(path: string, what: string): never {
  throw new InputError(`${path} must be ${what}`);
}
const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const is = (ok: (v: unknown) => boolean, what: string): Check => (v, path) => { if (!ok(v)) fail(path, what); };
// Record<Union, true> makes the compiler keep each runtime list in step with its type.
const oneOf = (values: Record<string, true>): Check => is((v) => typeof v === "string" && Object.hasOwn(values, v), `one of ${Object.keys(values).join(", ")}`);

type Range = readonly [ok: (n: number) => boolean, rule: string];
const num = ([ok, rule]: Range = [() => true, ""]): Check =>
  is((v) => typeof v === "number" && Number.isFinite(v) && ok(v), `a finite number${rule}`);
const POSITIVE: Range = [(n) => n > 0, " > 0"];
const NON_NEGATIVE: Range = [(n) => n >= 0, " >= 0"];
const UNIT: Range = [(n) => n >= 0 && n <= 1, " in [0, 1]"];

const STRING = is((v) => typeof v === "string", "a string");
const OBJECT = is(isObject, "an object");

/** A plain object whose listed fields pass their checks; `required` fields must be present. */
const obj = (fields: Record<string, Check>, required: string[] = []): Check => {
  const entries = Object.entries(fields); // once per shape, not per value: normalize runs on every analyze
  return (v, path) => {
    if (!isObject(v)) fail(path, "an object");
    for (const [k, check] of entries) if (v[k] !== undefined || required.includes(k)) check(v[k], `${path}.${k}`);
  };
};
const arrayOf = (item: Check): Check => (v, path) => {
  if (!Array.isArray(v)) fail(path, "an array");
  (v as unknown[]).forEach((x, i) => item(x, `${path}[${i}]`));
};
/** An object with arbitrary keys, each value passing `value`. */
const recordOf = (value: Check): Check => (v, path) => {
  OBJECT(v, path);
  for (const [k, x] of Object.entries(v as object)) value(x, `${path}[${JSON.stringify(k)}]`);
};

const ELEMENT_TYPES: Record<ElementType, true> = {
  text: true, shape: true, image: true, icon: true, line: true, connector: true, chart: true,
  table: true, diagram: true, video: true, group: true, vector: true,
};
const TEXT_WRAPS: Record<NonNullable<ElementStyle["textWrap"]>, true> = { wrap: true, nowrap: true, balance: true, pretty: true, stable: true };
const SEVERITIES: Record<Severity | "off", true> = { error: true, warning: true, suggestion: true, info: true, off: true };

const SIZE = obj({ width: num(NON_NEGATIVE), height: num(NON_NEGATIVE) }, ["width", "height"]);
const SIDES = obj({ top: num(), right: num(), bottom: num(), left: num() }, ["top", "right", "bottom", "left"]);

const ELEMENT = obj({
  type: oneOf(ELEMENT_TYPES), role: STRING, parentId: STRING, groupId: STRING,
  zIndex: num(), rotation: num(), metadata: OBJECT,
  style: obj({
    fontSize: num(POSITIVE), fontWeight: num(), lineHeight: num(), letterSpacing: num(),
    opacity: num(UNIT), radius: num(), textWrap: oneOf(TEXT_WRAPS),
    padding: (v, path) => (typeof v === "number" ? num() : SIDES)(v, path),
  }),
  content: obj({
    text: STRING,
    paragraphs: arrayOf(obj({ text: STRING, level: num() }, ["text"])),
    measured: SIZE, intrinsic: SIZE,
    brokenWords: arrayOf(obj({ word: STRING, at: num(POSITIVE) }, ["word", "at"])),
  }),
});
const SLIDE = obj({ background: OBJECT, context: OBJECT });
const DESIGN_SYSTEM = obj({
  colors: arrayOf(STRING), fontFamilies: arrayOf(STRING), spacing: arrayOf(num()), radii: arrayOf(num()), typography: arrayOf(OBJECT),
});
const PRESENTATION = obj({ context: OBJECT, designSystem: DESIGN_SYSTEM });

const RULE_SETTING: Check = (v, path) => {
  if (!Array.isArray(v)) return oneOf(SEVERITIES)(v, path);
  if (v.length < 1 || v.length > 2) fail(path, "[severity, options?]");
  oneOf(SEVERITIES)(v[0], `${path}[0]`);
  if (v[1] !== undefined) OBJECT(v[1], `${path}[1]`);
};
const RULES = recordOf(RULE_SETTING);
const CONFIG = obj({
  context: OBJECT,
  designSystem: DESIGN_SYSTEM,
  rules: RULES,
  overrides: arrayOf(obj({ archetype: STRING, rules: RULES }, ["archetype", "rules"])),
  // `approved` stays unchecked: only a literal `true` suppresses an invariant (config.ts), so other values fail safe.
  exceptions: arrayOf(obj({ rule: STRING, reason: STRING, target: OBJECT, origin: oneOf({ author: true, ai: true }) }, ["rule", "reason"])),
  slides: arrayOf(STRING),
});

/** Validates a user config (spec §10). Returns it unchanged; throws an InputError naming the bad field. */
export function normalizeConfig(config: unknown): Config {
  CONFIG(config, "config");
  return config as Config;
}

export function normalize(input: unknown): Presentation {
  const p = input as Presentation;
  if (!p || typeof p !== "object" || !Array.isArray(p.slides)) throw new InputError("presentation.slides must be an array");
  PRESENTATION(p, "presentation");
  const slideIds = new Set<string>();
  const slides = p.slides.map((s, i) => {
    const where = `slides[${i}]`;
    if (!s || typeof s.id !== "string") throw new InputError(`${where}.id must be a string`);
    if (slideIds.has(s.id)) throw new InputError(`duplicate slide id "${s.id}"`);
    slideIds.add(s.id);
    for (const k of ["width", "height"] as const) {
      if (!(Number.isFinite(s[k]) && s[k] > 0)) throw new InputError(`${where}.${k} must be a finite positive number`);
    }
    SLIDE(s, where);
    if (!Array.isArray(s.elements)) throw new InputError(`${where}.elements must be an array`);
    const ids = new Set<string>();
    const elements = s.elements.map((e, j) => {
      const ew = `${where}.elements[${j}]`;
      if (!e || typeof e.id !== "string") throw new InputError(`${ew}.id must be a string`);
      if (ids.has(e.id)) throw new InputError(`${where}: duplicate element id "${e.id}"`);
      ids.add(e.id);
      const b = e.bounds;
      if (!b || ![b.x, b.y, b.width, b.height].every(Number.isFinite)) throw new InputError(`${ew}.bounds must have finite x/y/width/height`);
      ELEMENT(e, ew);
      return { ...e, zIndex: e.zIndex ?? j, style: e.style ?? {}, visible: e.visible ?? true };
    });
    return { ...s, index: s.index ?? i, elements };
  });
  return { ...p, id: p.id ?? "presentation", slides };
}
