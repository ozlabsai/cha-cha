import type { AnalysisResult } from "./types.ts";

const ICON = { error: "✖", warning: "▲", suggestion: "◆", info: "·" } as const;
const tty = process.stdout.isTTY && !process.env.NO_COLOR;
const paint = (code: number, s: string) => (tty ? `\x1b[${code}m${s}\x1b[0m` : s);
const COLOR = { error: 31, warning: 33, suggestion: 36, info: 90 } as const;

export function formatTerminal(r: AnalysisResult, showSuppressed = false): string {
  const lines: string[] = [];
  let slide = "";
  for (const d of r.diagnostics) {
    if (d.status === "suppressed" && !showSuppressed) continue;
    const s = d.location.slideIds.join(", ");
    if (s !== slide) lines.push("", paint(1, s)), (slide = s);
    const where = d.location.elementIds?.length ? paint(90, ` [${d.location.elementIds.join(", ")}]`) : "";
    const tag = d.status === "suppressed" ? paint(90, " (suppressed)") : "";
    const fix = d.suggestions.some((f) => f.safety === "safe") ? paint(32, " · safe fix") : "";
    lines.push(`  ${paint(COLOR[d.severity], ICON[d.severity] + " " + d.severity.padEnd(10))} ${d.message}${where}${tag}${fix}`);
    lines.push(paint(90, `    ${d.ruleId} — ${d.explanation}`));
  }
  const active = r.diagnostics.filter((d) => d.status === "active");
  const count = (sev: string) => active.filter((d) => d.severity === sev).length;
  const errored = r.runs.filter((x) => x.state === "execution-error");
  lines.push("", `${count("error")} errors, ${count("warning")} warnings, ${count("suggestion")} suggestions` +
    (r.technicallyValid ? "" : paint(31, ` · technically invalid (${r.blockingIssues.length} blocking)`)));
  for (const e of errored) lines.push(paint(31, `rule ${e.ruleId} failed on ${e.slideId ?? "deck"}: ${e.error}`));
  return lines.join("\n");
}
