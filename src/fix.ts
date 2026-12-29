// Fix application with validate-after-fix and undo (spec §12).
import { analyze } from "./engine.ts";
import { normalize } from "./normalize.ts";
import type { AnalysisResult, Config, Diagnostic, FixOperation, FixSuggestion, Presentation } from "./types.ts";

const RANK = { safe: 0, review: 1, unsafe: 2 } as const;

export interface AppliedFix { diagnosticId: string; fix: FixSuggestion; undo: FixOperation[] }
export interface FixResult {
  presentation: Presentation;
  applied: AppliedFix[];
  rejected: { diagnosticId: string; fix: FixSuggestion; reason: string }[];
}

const BOX = new Set(["x", "y", "width", "height"]);

/**
 * Applies ops in place and returns their inverse. Checks every op before writing, so a bad batch changes nothing.
 * A null value deletes the key: the inverse records keys that were absent as null, which survives JSON.
 */
export function applyOperations(p: Presentation, ops: FixOperation[]): FixOperation[] {
  const targets = ops.map((op) => {
    const el = p.slides.find((s) => s.id === op.slideId)?.elements.find((e) => e.id === op.elementId);
    if (!el) throw new Error(`fix targets unknown element ${op.slideId}/${op.elementId}`);
    if (op.op === "set-style") return el.style as Record<string, unknown>;
    if (el.locked) throw new Error(`fix would ${op.op} locked element ${op.slideId}/${op.elementId}`);
    if (!Object.entries(op.to).every(([k, v]) => BOX.has(k) && Number.isFinite(v))) {
      throw new Error(`invalid ${op.op} of ${op.slideId}/${op.elementId}: ${JSON.stringify(op.to)}`);
    }
    return el.bounds as unknown as Record<string, unknown>;
  });
  return ops.map((op, i) => {
    const target = targets[i];
    const prev = Object.fromEntries(Object.keys(op.to).map((k) => [k, target[k] ?? null]));
    for (const [k, v] of Object.entries(op.to)) if (v == null) delete target[k]; else target[k] = v;
    return { ...op, to: prev };
  }).reverse();
}

/** A finding's identity across analyses. The evidence axis tells apart one element's findings on x and on y. */
const key = (d: Diagnostic) => {
  const axis = d.evidence.map((e) => (e.observed as { axis?: unknown } | null | undefined)?.axis).find((a) => a !== undefined) ?? "";
  return `${d.ruleId}|${d.location.slideIds.join(",")}|${[...(d.location.elementIds ?? [])].sort().join(",")}|${axis}`;
};
const LEVEL = ["info", "suggestion", "warning", "error"];
const PROBLEM = LEVEL.indexOf("warning"), BLOCKING = LEVEL.length;
/**
 * The worst level of each active finding: its displayed severity, or BLOCKING when it blocks. Blocking follows native
 * severity (spec §13.3), so a config downgrade cannot hide a new blocker. A rule that crashed blocks too: it leaves the
 * analysis incomplete.
 */
function levels(r: AnalysisResult) {
  const blocking = new Set(r.blockingIssues);
  const out = new Map<string, number>();
  for (const d of r.diagnostics) {
    if (d.status === "active") out.set(key(d), Math.max(blocking.has(d) ? BLOCKING : LEVEL.indexOf(d.severity), out.get(key(d)) ?? -1));
  }
  for (const run of r.runs) if (run.state === "execution-error") out.set(`${run.ruleId}|${run.slideId ?? "deck"}|execution-error`, BLOCKING);
  return out;
}

export async function applyFixes(
  input: unknown,
  opts: { diagnosticIds?: string[]; safety?: keyof typeof RANK; validate?: boolean } = {},
  config: Config = {},
): Promise<FixResult> {
  const presentation = structuredClone(normalize(input));
  const max = RANK[opts.safety ?? "safe"];
  const result: FixResult = { presentation, applied: [], rejected: [] };
  const initial = await analyze(presentation, config);
  // Validate on the touched slides only; deck rules still see the whole deck, the engine filters their findings.
  const analyzeOn = (slides: string[]) => analyze(presentation, { ...config, slides });

  const pick = (d: Diagnostic) => d.suggestions.find((s) => RANK[s.safety] <= max && s.operations.length);
  const scope = (d: Diagnostic, fix: FixSuggestion) => [...new Set([...d.location.slideIds, ...fix.operations.map((o) => o.slideId)])];

  const todo = initial.diagnostics.filter((d) => d.status === "active" && pick(d) && (!opts.diagnosticIds || opts.diagnosticIds.includes(d.id)));
  for (const d of todo) {
    const reject = (fix: FixSuggestion, reason: string) => result.rejected.push({ diagnosticId: d.id, fix, reason });
    const before = opts.validate === false ? initial : await analyzeOn(scope(d, pick(d)!));
    // Earlier fixes may have resolved this finding or changed its fix, so act on its current state.
    const now = before.diagnostics.find((x) => x.status === "active" && key(x) === key(d));
    if (!now) continue;
    const fix = pick(now);
    if (!fix) { reject(now.suggestions[0] ?? pick(d)!, `no longer ${opts.safety ?? "safe"} after earlier fixes`); continue; }
    // An exception on this rule for a moved element marks its position as intended.
    const exempt = fix.operations.find((o) => before.diagnostics.some((x) => x.status === "suppressed" && x.ruleId === d.ruleId &&
      x.location.slideIds.includes(o.slideId) && x.location.elementIds?.includes(o.elementId)));
    if (exempt) { reject(fix, `moves ${exempt.elementId}, whose ${d.ruleId} finding has an exception`); continue; }
    let undo: FixOperation[];
    try {
      undo = applyOperations(presentation, fix.operations);
    } catch (err) {
      reject(fix, (err as Error).message);
      continue;
    }
    if (opts.validate === false) { result.applied.push({ diagnosticId: d.id, fix, undo }); continue; }
    const old = levels(before);
    const after = levels(await analyzeOn(scope(d, fix)));
    const introduced = [...after].filter(([k, l]) => l >= PROBLEM && l > (old.get(k) ?? -1)).map(([k]) => k);
    const resolved = !after.has(key(d));
    if (introduced.length || !resolved) {
      applyOperations(presentation, undo);
      reject(fix, introduced.length ? `introduces ${introduced.join("; ")}` : "does not resolve the diagnostic");
    } else {
      result.applied.push({ diagnosticId: d.id, fix, undo });
    }
  }
  return result;
}

/** Roll back applied fixes (newest first). */
export function revertFixes(p: Presentation, applied: AppliedFix[]): Presentation {
  const out = structuredClone(p);
  for (const a of [...applied].reverse()) applyOperations(out, a.undo);
  return out;
}
