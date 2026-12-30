import { contrast, over, parseColor, toHex, type RGBA } from "../color.ts";
import { contains, inkBox, intersection, textElements, visibleElements } from "../geometry.ts";
import type { Element, Finding, Rule, Slide } from "../types.ts";

const imagery = (e: Element) => e.type === "image" || e.type === "video";
const fade = ([r, g, b, a]: RGBA, opacity: number): RGBA => [r, g, b, a * opacity];
/** Source-over onto a backdrop that may itself be translucent. */
function blend(fg: RGBA, bg: RGBA): RGBA {
  const a = fg[3] + bg[3] * (1 - fg[3]);
  return a ? [0, 1, 2].map((i) => (fg[i] * fg[3] + bg[i] * bg[3] * (1 - fg[3])) / a).concat(a) as RGBA : [0, 0, 0, 0];
}

/** Opaque color under the text box at its glyphs, or null when it can't be known (imagery, no background color, mixed backdrop). */
function backdropOf(text: Element, slide: Slide): RGBA | null {
  const base = parseColor(slide.background?.color);
  let bg = base && base[3] === 1 && !slide.background?.image ? base : null; // a gradient or bitmap is pixels, not one color
  const ink = (text.content?.measured && inkBox(text)?.box) || text.bounds; // empty frame space shows no glyphs
  const layers = visibleElements(slide)
    .filter((e) => e !== text && e.zIndex < text.zIndex && (imagery(e) || (parseColor(e.style.fill)?.[3] ?? 0) > 0) && intersection(e.bounds, ink))
    .sort((a, b) => a.zIndex - b.zIndex);
  for (const e of layers) {
    // ponytail: imagery or a layer edge under the ink means several backdrops; a later opaque fill restores certainty.
    if (imagery(e) || !contains(e.bounds, ink)) {
      bg = null;
      continue;
    }
    const fill = fade(parseColor(e.style.fill)!, e.style.opacity ?? 1);
    bg = fill[3] >= 1 ? fill : bg && over(fill, bg);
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
      if (!color) continue;
      // The box (own fill + glyphs) composites onto the backdrop as one layer at its opacity, so opacity applies once.
      const opacity = e.style.opacity ?? 1, fill = parseColor(e.style.fill) ?? [0, 0, 0, 0];
      const box = fade(fill, opacity);
      const backdrop = box[3] >= 1 ? box : backdropOf(e, slide!); // an opaque box hides what is behind it
      if (!backdrop) continue;
      evaluated++;
      const bg = over(box, backdrop), fg = over(fade(blend(color, fill), opacity), backdrop);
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
