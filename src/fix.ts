// Fix application with validate-after-fix and undo (spec §12).
import { analyze } from "./engine.ts";
import { normalize } from "./normalize.ts";
import type { Config, Diagnostic, FixOperation, FixSuggestion, Presentation } from "./types.ts";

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

const key = (d: Diagnostic) => `${d.ruleId}|${d.location.slideIds.join(",")}|${[...(d.location.elementIds ?? [])].sort().join(",")}`;
const problems = (ds: Diagnostic[]) =>
  new Set(ds.filter((d) => d.status === "active" && (d.severity === "error" || d.severity === "warning")).map(key));

export async function applyFixes(
  input: unknown,
  opts: { diagnosticIds?: string[]; safety?: keyof typeof RANK; validate?: boolean } = {},
  config: Config = {},
): Promise<FixResult> {
  const presentation = structuredClone(normalize(input));
  const max = RANK[opts.safety ?? "safe"];
  const result: FixResult = { presentation, applied: [], rejected: [] };
  const initial = (await analyze(presentation, config)).diagnostics;
  // Validate on the touched slides only; deck rules still see the whole deck, the engine filters their findings.
  const problemsOn = async (slides: string[]) => problems((await analyze(presentation, { ...config, slides })).diagnostics);

  const todo = initial.filter((d) => d.status === "active" && (!opts.diagnosticIds || opts.diagnosticIds.includes(d.id)));
  for (const d of todo) {
    const fix = d.suggestions.find((s) => RANK[s.safety] <= max && s.operations.length);
    if (!fix) continue;
    const touched = [...new Set(fix.operations.map((o) => o.slideId))];
    const old = opts.validate === false ? new Set<string>() : await problemsOn(touched);
    let undo: FixOperation[];
    try {
      undo = applyOperations(presentation, fix.operations);
    } catch (err) {
      result.rejected.push({ diagnosticId: d.id, fix, reason: (err as Error).message });
      continue;
    }
    if (opts.validate === false) { result.applied.push({ diagnosticId: d.id, fix, undo }); continue; }
    const after = await problemsOn(touched);
    const introduced = [...after].filter((k) => !old.has(k));
    const resolved = !after.has(key(d));
    if (introduced.length || !resolved) {
      applyOperations(presentation, undo);
      result.rejected.push({ diagnosticId: d.id, fix, reason: introduced.length ? `introduces ${introduced.join("; ")}` : "does not resolve the diagnostic" });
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
