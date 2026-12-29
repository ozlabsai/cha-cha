import { analyze } from "../src/engine.ts";
import type { Config, Element, Presentation, Slide } from "../src/types.ts";

let n = 0;
export const el = (p: Partial<Element> & { bounds: Element["bounds"] }): Element =>
  ({ id: `e${n++}`, type: "text", zIndex: 0, style: {}, visible: true, ...p });

export const slide = (elements: Element[], p: Partial<Slide> = {}): Slide =>
  ({ id: `s${n++}`, index: 0, width: 1920, height: 1080, background: { color: "#ffffff" }, elements, ...p });

export const deck = (slides: Slide[], p: Partial<Presentation> = {}): Presentation =>
  ({ id: "deck", slides: slides.map((s, i) => ({ ...s, index: i })), ...p });

/** Analyze and return diagnostics of one rule (all statuses) plus that rule's run states. */
export async function lint(p: Presentation | Slide, ruleId: string, config: Config = {}) {
  const pres = "slides" in p ? p : deck([p]);
  const r = await analyze(pres, config);
  return {
    all: r.diagnostics.filter((d) => d.ruleId === ruleId),
    active: r.diagnostics.filter((d) => d.ruleId === ruleId && d.status === "active"),
    states: r.runs.filter((x) => x.ruleId === ruleId).map((x) => x.state),
    result: r,
  };
}
