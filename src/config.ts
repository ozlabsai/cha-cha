import type { Config, Diagnostic, Rule, RuleException, RuleSetting, Severity, Slide } from "./types.ts";

export interface Effective { severity: Severity | "off"; options: Record<string, unknown> }

function parse(s: RuleSetting | undefined): Partial<Effective> {
  if (s === undefined) return {};
  if (typeof s === "string") return { severity: s };
  return { severity: s[0], options: s[1] ?? {} };
}

/** default → config.rules → archetype override (deck rules ignore archetype overrides). */
export function resolve(rule: Rule, config: Config, slide?: Slide): Effective {
  const layers = [parse(config.rules?.[rule.id])];
  const archetype = slide?.context?.archetype;
  if (archetype) for (const o of config.overrides ?? []) if (o.archetype === archetype) layers.push(parse(o.rules[rule.id]));
  let eff: Effective = { severity: rule.defaultSeverity, options: { ...rule.defaultOptions } };
  for (const l of layers) eff = { severity: l.severity ?? eff.severity, options: { ...eff.options, ...l.options } };
  // spec §13.3: config only changes how an invariant displays. It still runs; the engine blocks on native severity.
  if (rule.kind === "invariant" && eff.severity === "off") eff.severity = "info";
  return eff;
}

const ruleMatches = (pattern: string, id: string) =>
  pattern === id || (pattern.endsWith(".*") && id.startsWith(pattern.slice(0, -1)));

/**
 * An exception that covers this diagnostic. Invariants need `approved: true` (spec §10.4).
 * Targets cover only what lies wholly inside them: a finding naming several elements is covered
 * only when each of its elements is targeted by some applicable exception.
 */
export function findException(rule: Rule, d: Diagnostic, exceptions: RuleException[] = []): RuleException | undefined {
  const { slideIds, elementIds = [] } = d.location;
  const applicable = exceptions.filter((ex) => {
    if (!ruleMatches(ex.rule, rule.id)) return false;
    if (rule.kind === "invariant" && ex.approved !== true) return false;
    const t = ex.target ?? {};
    if (t.slideId !== undefined && !slideIds.every((id) => id === t.slideId)) return false;
    // Element ids are unique per slide only, so an element target never covers a multi-slide finding.
    return t.elementId === undefined || slideIds.length === 1;
  });
  const whole = applicable.find((ex) => ex.target?.elementId === undefined);
  if (whole) return whole;
  const targeting = (id: string) => applicable.find((ex) => ex.target?.elementId === id);
  return elementIds.length && elementIds.every(targeting) ? targeting(elementIds[0]) : undefined;
}
