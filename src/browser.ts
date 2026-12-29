// Browser entry: lint slides in the page that rendered them. Must never import report.ts, cli.ts, or node:*.
import { extractDeck, type ExtractOptions } from "./dom/extract.ts";
import { analyze } from "./engine.ts";
import type { AnalysisResult, Config } from "./types.ts";

export { analyze } from "./engine.ts";
export { applyFixes } from "./fix.ts";
export { extractDeck, type ExtractOptions } from "./dom/extract.ts";
export { chaAttrs, type ChaIntent } from "./dom/attrs.ts";
export type * from "./types.ts";

export const lintDom = (root: ParentNode = document, config?: Config, opts?: ExtractOptions): Promise<AnalysisResult> =>
  analyze(extractDeck(root, opts), config);
