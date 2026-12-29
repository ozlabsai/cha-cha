import { readFileSync, writeFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { analyze } from "./engine.ts";
import { applyFixes } from "./fix.ts";
import { normalizeConfig } from "./normalize.ts";
import { formatTerminal } from "./report.ts";

const USAGE = `usage:
  cha-cha check <deck.json> [--config cha-cha.json] [--slides id1,id2] [--format terminal|json] [--show-suppressed]
  cha-cha fix   <deck.json> [--config cha-cha.json] [--out fixed.json]   (applies safe fixes, validated)

exit codes: 0 clean · 1 errors or blocking issues · 2 usage/input error`;

const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: {
    config: { type: "string", short: "c" },
    slides: { type: "string" },
    format: { type: "string", default: "terminal" },
    out: { type: "string", short: "o" },
    safe: { type: "boolean" },
    "show-suppressed": { type: "boolean" },
    help: { type: "boolean", short: "h" },
  },
});

const [cmd, file] = positionals;
if (values.help || !file || !["check", "fix"].includes(cmd)) {
  console.error(USAGE);
  process.exit(values.help ? 0 : 2);
}

try {
  const deck = JSON.parse(readFileSync(file, "utf8"));
  const config = normalizeConfig(values.config ? JSON.parse(readFileSync(values.config, "utf8")) : {});
  if (values.slides) config.slides = values.slides.split(",");

  if (cmd === "fix") {
    const r = await applyFixes(deck, { safety: "safe" }, config);
    const out = values.out ?? file;
    writeFileSync(out, JSON.stringify(r.presentation, null, 2) + "\n");
    console.log(`applied ${r.applied.length} fix(es), rejected ${r.rejected.length} → ${out}`);
    for (const x of r.rejected) console.log(`  skipped ${x.diagnosticId}: ${x.reason}`);
  } else {
    const r = await analyze(deck, config);
    console.log(values.format === "json" ? JSON.stringify(r, null, 2) : formatTerminal(r, values["show-suppressed"]));
    const errors = r.diagnostics.some((d) => d.status === "active" && d.severity === "error");
    process.exit(errors || !r.technicallyValid ? 1 : 0);
  }
} catch (err) {
  console.error(`cha-cha: ${(err as Error).message}`);
  process.exit(2);
}
