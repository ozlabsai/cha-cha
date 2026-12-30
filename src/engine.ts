import { findException, resolve } from "./config.ts";
import { REFERENCE_WIDTH } from "./geometry.ts";
import { InputError, normalize, normalizeConfig } from "./normalize.ts";
import { allRules } from "./rules/index.ts";
import type {
  AnalysisResult, Config, Diagnostic, Presentation, Rule, RuleContext, RuleRun, Severity, Slide,
} from "./types.ts";

export const ENGINE_VERSION = "0.1.0";
const SEVERITY_ORDER: Severity[] = ["error", "warning", "suggestion", "info"];
const lesser = (a: Severity, b?: Severity) => (b && SEVERITY_ORDER.indexOf(b) > SEVERITY_ORDER.indexOf(a) ? b : a);

/** Runs every applicable rule (spec §9.2 stages 1–3, 6–7, 10–11 for deterministic rules). */
export async function analyze(input: unknown, config: Config = {}, rules: Rule[] = allRules): Promise<AnalysisResult> {
  config = normalizeConfig(config);
  const presentation = normalize(input);
  const designSystem = { ...presentation.designSystem, ...config.designSystem };
  const delivery = config.context?.delivery ?? presentation.context?.delivery ?? "screen-share";
  const wanted = config.slides;
  if (wanted && !(Array.isArray(wanted) && wanted.length)) throw new InputError("config.slides must be a non-empty array of slide ids");
  const unknown = wanted?.find((id) => !presentation.slides.some((s) => s.id === id));
  if (unknown !== undefined) throw new InputError(`config.slides: unknown slide id "${unknown}"`);
  const slides = wanted ? presentation.slides.filter((s) => wanted.includes(s.id)) : presentation.slides;
  const selected = new Set(slides.map((s) => s.id));

  const diagnostics: Diagnostic[] = [];
  const runs: RuleRun[] = [];
  const blocking = new Set<Diagnostic>();
  let incomplete = false;

  async function run(rule: Rule, slide?: Slide) {
    const eff = resolve(rule, config, slide);
    const record = (state: RuleRun["state"], error?: string) => runs.push({ ruleId: rule.id, slideId: slide?.id, state, error });
    if (eff.severity === "off") return record("suppressed");
    const archetype = slide?.context?.archetype;
    if (archetype && rule.excludedArchetypes?.includes(archetype)) return record("not-applicable");

    const ctx: RuleContext = {
      presentation, designSystem, delivery, slide,
      scale: (slide ?? slides[0])?.width / REFERENCE_WIDTH || 1, options: eff.options,
    };
    let result;
    try {
      result = await rule.check(ctx);
    } catch (err) {
      incomplete ||= rule.kind === "invariant";
      return record("execution-error", err instanceof Error ? err.message : String(err));
    }
    if (typeof result === "string") return record(result);

    // Deck rules see the whole deck. Number findings before keeping those touching the selected slides,
    // so a finding keeps its id across full and incremental runs.
    const findings = result.map((f, n) => ({ f, n })).filter(({ f }) => f.location.slideIds.some((id) => selected.has(id)));
    let active = 0;
    findings.forEach(({ f, n }) => {
      const d: Diagnostic = {
        ...f,
        id: `${rule.id}:${slide?.id ?? "deck"}:${n}`,
        ruleId: rule.id,
        // A finding may only downgrade: the configured severity is the ceiling.
        severity: lesser(eff.severity as Severity, f.severity),
        scope: rule.scope,
        status: "active",
        suggestions: f.suggestions ?? [],
      };
      const ex = findException(rule, d, config.exceptions);
      if (ex) Object.assign(d, { status: "suppressed", suppressedBy: ex });
      else active++;
      // spec §13.3: blocking uses the rule's native severity, never the configured display severity.
      if (!ex && rule.kind === "invariant" && (f.severity ?? rule.defaultSeverity) === "error" && d.confidence >= 0.8) blocking.add(d);
      diagnostics.push(d);
    });
    record(active ? "fail" : findings.length ? "suppressed" : "pass");
  }

  for (const rule of rules) {
    if (rule.scope === "deck") await run(rule);
    else for (const slide of slides) await run(rule, slide);
  }

  const order = new Map(slides.map((s) => [s.id, s.index]));
  diagnostics.sort((a, b) =>
    (order.get(a.location.slideIds[0]) ?? 0) - (order.get(b.location.slideIds[0]) ?? 0) ||
    SEVERITY_ORDER.indexOf(a.severity) - SEVERITY_ORDER.indexOf(b.severity));

  const blockingIssues = diagnostics.filter((d) => blocking.has(d));

  // An invariant that could not run leaves the analysis incomplete, and incomplete is never certified clean.
  const technicallyValid = blockingIssues.length === 0 && !incomplete;
  return { diagnostics, runs, blockingIssues, technicallyValid, engineVersion: ENGINE_VERSION };
}

/** Incremental: analyze one slide (deck rules still see the full deck). */
export const analyzeSlide = (input: Presentation, slideId: string, config: Config = {}) =>
  analyze(input, { ...config, slides: [slideId] });
