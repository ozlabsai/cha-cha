import { contrast, over, parseColor, toHex, type RGBA } from "../color.ts";
import { contains, inkBox, intersection, textElements, visibleElements } from "../geometry.ts";
import type { Element, Finding, Rule, Slide } from "../types.ts";

const imagery = (e: Element) => e.type === "image" || e.type === "video";

/** Opaque color behind `text`'s glyphs, or null when it can't be known (imagery, no background color, mixed backdrop). */
function backgroundOf(text: Element, slide: Slide): RGBA | null {
  const base = parseColor(slide.background?.color);
  let bg = base && base[3] === 1 ? base : null;
  const ink = (text.content?.measured && inkBox(text)?.box) || text.bounds; // empty frame space shows no glyphs
  const layers = visibleElements(slide)
    .filter((e) => e !== text && e.zIndex < text.zIndex && (imagery(e) || (parseColor(e.style.fill)?.[3] ?? 0) > 0) && intersection(e.bounds, ink))
    .sort((a, b) => a.zIndex - b.zIndex);
  for (const e of [...layers, text]) { // the text box's own fill sits directly behind its glyphs
    // ponytail: imagery or a layer edge under the ink means several backdrops; a later opaque fill restores certainty.
    if (imagery(e) || (e !== text && !contains(e.bounds, ink))) {
      bg = null;
      continue;
    }
    const fill = parseColor(e.style.fill);
    if (!fill) continue;
    fill[3] *= e.style.opacity ?? 1;
    if (fill[3] >= 1) bg = fill;
    else if (bg) bg = over(fill, bg);
  }
  return bg;
}

const textContrast: Rule = {
  id: "color.text-contrast",
  description: "Insufficient foreground/background contrast.",
  kind: "invariant",
  defaultSeverity: "error",
  scope: "slide",
  detection: "deterministic",
  defaultOptions: { normalText: 4.5, largeText: 3 },
  check({ slide, scale, options }) {
    const texts = textElements(slide!);
    const findings: Finding[] = [];
    let evaluated = 0;
    for (const e of texts) {
      const color = parseColor(e.style.color);
      const bg = color && backgroundOf(e, slide!);
      if (!color || !bg) continue;
      evaluated++;
      const fg = over(color, bg);
      const { fontSize = 0, fontWeight = 400 } = e.style;
      const large = fontSize >= 24 * scale || (fontSize >= 18.66 * scale && fontWeight >= 700);
      const required = (large ? options.largeText : options.normalText) as number;
      const ratio = contrast(fg, bg);
      if (ratio >= required) continue;
      findings.push({
        confidence: 1,
        location: { slideIds: [slide!.id], elementIds: [e.id], bounds: [e.bounds] },
        message: `Text contrast ${ratio.toFixed(2)}:1 is below ${required}:1`,
        explanation: "Low-contrast text is unreadable for many viewers, especially when projected.",
        evidence: [{
          type: "contrast-ratio", observed: +ratio.toFixed(2), expected: required,
          details: `foreground ${toHex(fg)} on background ${toHex(bg)}`,
        }],
      });
    }
    return texts.length && !evaluated ? "insufficient-data" : findings;
  },
};

export const colorRules: Rule[] = [textContrast];
