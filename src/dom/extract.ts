// DOM adapter: reads slides the app already rendered into the Presentation model. Pure read, no DOM writes.
import { parseColor } from "../color.ts";
import type {
  Archetype, Box, Element as SlideElement, ElementContent, ElementStyle, ElementType, Presentation, SemanticRole, Slide,
} from "../types.ts";

/** The data-cha-* intent attributes (frozen contract). */
export const CHA = {
  slide: "data-cha-slide", archetype: "data-cha-archetype", role: "data-cha-role",
  id: "data-cha-id", decorative: "data-cha-decorative", group: "data-cha-group",
} as const;

export interface ExtractOptions {
  /** Selects slide roots. Default `[data-cha-slide]`. */
  slideSelector?: string;
  /** Attribute holding the slide id. Default `data-cha-slide`; empty or missing gives `slide-<index>`. */
  slideIdAttr?: string;
  /** Attribute holding the archetype. Default `data-cha-archetype`. */
  archetypeAttr?: string;
  /** CSS selector → role, first match wins; `data-cha-role` overrides. Matched nodes are always extracted. */
  roles?: Array<[selector: string, role: SemanticRole]>;
  /** Logical canvas width that coordinates and lengths scale to. Default: the slide's layout width. */
  canvasWidth?: number;
  /** Raw `archetypeAttr` value → archetype, for markup that names its own layouts. Unmapped values pass through. */
  archetypes?: Record<string, Archetype>;
}

const MEDIA: Record<string, ElementType> = { img: "image", svg: "vector", video: "video", canvas: "image", table: "table" };
/** Their children are not laid-out boxes. */
const LEAF = new Set(["img", "svg", "video", "canvas"]);
const SIDES = ["top", "right", "bottom", "left"] as const;
const ALIGN: Record<string, ElementStyle["textAlign"]> = {
  left: "left", right: "right", center: "center", justify: "justify", "-webkit-center": "center", start: "left", end: "right",
};
const NOWHERE: Box = { x: 0, y: 0, width: 0, height: 0 };

const round = (v: number) => Math.round(v * 100) / 100;
/** Unparseable colors (e.g. oklch) count as painted; computed `transparent` is rgba(0, 0, 0, 0). */
const painted = (color: string) => (parseColor(color)?.[3] ?? 1) > 0;
const sides = (cs: CSSStyleDeclaration, prop: (side: string) => string) => SIDES.map((s) => parseFloat(cs.getPropertyValue(prop(s))) || 0);
const clips = (cs: CSSStyleDeclaration) => /hidden|clip/.test(cs.overflowX + cs.overflowY);
/** Degrees the element turns its box, from `transform` and the individual `rotate` property. */
function turn(cs: CSSStyleDeclaration): number {
  // ponytail: a mirror (negative scale) reads as 180°, so geometry rules skip it rather than misjudge it.
  const { a, b } = new DOMMatrix(cs.transform);
  return (Math.atan2(b, a) * 180) / Math.PI + (parseFloat(cs.rotate.split(" ").pop()!) || 0);
}

/** el's own inline formatting context: text nodes, direct or inside inline descendants, and whether other boxes sit inside. */
function ownRuns(el: Element, own = { runs: [] as Text[], starts: [] as number[], text: "", mixed: false }) {
  for (const n of el.childNodes) {
    if (n.nodeType === 3) {
      own.runs.push(n as Text);
      own.starts.push(own.text.length); // where the run sits in `text`
      own.text += n.textContent;
    } else if (n instanceof Element) {
      const { display } = getComputedStyle(n);
      if (display === "inline" && n.localName !== "br") ownRuns(n, own);
      else if (display !== "none") {
        own.mixed ||= display !== "inline";
        own.text += "\n"; // a line break or a box between runs separates words
      }
    }
  }
  return own;
}

// ponytail: scripts that wrap between any two letters by design are never cut mid-word. Thai and kin wrap at
// dictionary word boundaries this can't see, so they are skipped too.
const WORD = /(?:(?![\p{sc=Han}\p{sc=Hiragana}\p{sc=Katakana}\p{sc=Hangul}\p{sc=Thai}\p{sc=Lao}\p{sc=Khmer}\p{sc=Myanmar}])[\p{L}\p{N}])+/gu;

/**
 * Words a line break splits. A word is a run of letters, so a space, hyphen, soft hyphen or `<br>` (a "\n" in `text`)
 * ends it, and a break there never counts. A word is split when its first and last letters sit on different lines.
 * Lines follow text order, so only a word that ends on a new line needs its first letter read: about one rect read
 * per word, and a per-letter scan only inside a split word to find where.
 */
function brokenWords({ runs, starts, text }: ReturnType<typeof ownRuns>, range: Range) {
  const glyph = (k: number) => { // text[k]'s box; the letter that opens a line also gets an empty rect on the line before
    let r = runs.length - 1;
    while (starts[r] > k) r--;
    range.setStart(runs[r], k - starts[r]);
    range.setEnd(runs[r], k - starts[r] + 1);
    const box = [...range.getClientRects()].at(-1);
    return box?.width ? box : undefined;
  };
  const below = (a: DOMRect | undefined, b: DOMRect | undefined) => !!a && !!b && b.top - a.top > Math.min(a.height, b.height) / 2;
  const found: { word: string; at: number }[] = [];
  let lastEnd: DOMRect | undefined;
  for (const { 0: word, index: from } of text.matchAll(WORD)) {
    const end = glyph(from + word.length - 1);
    const newLine = !lastEnd || below(lastEnd, end);
    lastEnd = end ?? lastEnd;
    if (word.length < 2 || !newLine || !below(glyph(from), end)) continue;
    let prev = glyph(from);
    for (let at = 1; at < word.length; at++) {
      const box = glyph(from + at);
      if (below(prev, box)) {
        found.push({ word, at });
        break;
      }
      prev = box ?? prev;
    }
  }
  return found;
}

/** Line breaking as authored. `text-wrap-style` (Chromium 130+, Safari 17.4+) first, then the older `text-wrap` longhand. */
function textWrap(cs: CSSStyleDeclaration): ElementStyle["textWrap"] {
  if (cs.getPropertyValue("text-wrap-mode") === "nowrap" || /^(nowrap|pre)$/.test(cs.whiteSpace)) return "nowrap";
  const v = cs.getPropertyValue("text-wrap-style") || cs.getPropertyValue("text-wrap"); // "" where neither exists
  return v ? ((v.match(/nowrap|balance|pretty|stable/)?.[0] ?? "wrap") as ElementStyle["textWrap"]) : undefined;
}

function kindOf(el: Element, cs: CSSStyleDeclaration, inText: boolean): ElementType | null {
  if (MEDIA[el.localName]) return MEDIA[el.localName];
  if (inText && cs.display === "inline") return null; // an inline run belongs to its text block
  if (ownRuns(el).runs.some((t) => t.data.trim())) return "text";
  // ponytail: gradient and bitmap backgrounds are pixels, not one fill color, so contrast can't trust them.
  if (cs.backgroundImage !== "none") return "image";
  if (painted(cs.backgroundColor) || sides(cs, (s) => `border-${s}-width`).some(Boolean) || cs.boxShadow !== "none") return "shape";
  return clips(cs) ? "group" : null; // an unpainted mask still cuts off its children
}

interface Parent { id?: string; path: string; opacity: number; z: number; rotation: number; inText: boolean }

function extractSlide(slide: HTMLElement, index: number, opts: ExtractOptions): Slide {
  const width = opts.canvasWidth ?? slide.offsetWidth;
  const layout = slide.offsetWidth / width; // layout px per canvas px (container-unit decks)
  const height = slide.offsetHeight / layout;
  const origin = slide.getBoundingClientRect();
  // Screen px per canvas px on each axis (adds scale-to-fit transforms, which may scale the axes differently).
  const sx = origin.width / width, sy = origin.height / height;
  const len = (px: number) => round(px / layout);
  const box = (r: DOMRect): Box => ({
    x: round((r.left - origin.left) / sx), y: round((r.top - origin.top) / sy),
    width: round(r.width / sx), height: round(r.height / sy),
  });
  const elements: SlideElement[] = [];

  const walk = (parent: Element, ctx: Parent) => [...parent.children].forEach((el, i) => {
    const cs = getComputedStyle(el);
    const shown = cs.display !== "none";
    const role = (el.getAttribute(CHA.role) || opts.roles?.find(([sel]) => el.matches(sel))?.[1]) as SemanticRole | undefined;
    const intent = !!role || [CHA.id, CHA.decorative, CHA.group].some((a) => el.hasAttribute(a));
    if (!shown && !intent) return; // nothing rendered, nothing asked for

    const path = `${ctx.path}${el.localName}:${i}`;
    const opacity = shown ? ctx.opacity * Number(cs.opacity) : 0;
    const z = cs.zIndex === "auto" ? ctx.z : ctx.z + Number(cs.zIndex);
    const rotation = (ctx.rotation + turn(cs)) % 360; // a turned ancestor turns its whole subtree
    const type = kindOf(el, cs, ctx.inText) ?? (intent ? "group" : null);
    let id = ctx.id;
    if (type) {
      id = el.getAttribute(CHA.id) || path;
      const bounds = shown ? box(el.getBoundingClientRect()) : NOWHERE;
      const border = sides(cs, (s) => `border-${s}-width`);
      const style: ElementStyle = {};
      if (painted(cs.backgroundColor)) style.fill = cs.backgroundColor;
      if (opacity < 1) style.opacity = round(opacity);
      if (clips(cs)) style.clip = true;
      const radius = cs.borderTopLeftRadius;
      if (!radius.includes("%") && parseFloat(radius)) style.radius = len(parseFloat(radius));
      const stroked = border.findIndex(Boolean);
      if (stroked >= 0) style.stroke = cs.getPropertyValue(`border-${SIDES[stroked]}-color`);

      let content: ElementContent | undefined;
      if (type === "text") {
        const fontSize = parseFloat(cs.fontSize), lineH = parseFloat(cs.lineHeight); // layout px; lineH NaN for "normal"
        // Text inset = padding + border: style.padding is where the text frame starts.
        const [top, right, bottom, left] = sides(cs, (s) => `padding-${s}`).map((p, k) => len(p + border[k]));
        const align = ALIGN[cs.textAlign];
        const flip = cs.direction === "rtl" && /^(start|end)$/.test(cs.textAlign);
        Object.assign(style, {
          fontSize: len(fontSize),
          fontFamily: cs.fontFamily.split(",")[0].trim().replace(/^["']|["']$/g, ""),
          fontWeight: Number(cs.fontWeight),
          lineHeight: round(lineH / fontSize) || undefined,
          color: cs.color,
          textAlign: flip ? (align === "left" ? "right" : "left") : align,
          padding: top || right || bottom || left ? { top, right, bottom, left } : undefined,
          textWrap: textWrap(cs),
        });
        // Measure only this block's own runs: a nested block or positioned box is its own element.
        const own = ownRuns(el);
        const { runs, text, mixed } = own;
        const range = el.ownerDocument.createRange();
        const rects = runs.flatMap((t) => (range.selectNodeContents(t), [...range.getClientRects()]));
        // One line box per rect row: a single-line block can't break a word, so it skips the per-char pass.
        const multiline = rects.some((r) => Math.abs(r.top - rects[0].top) > r.height / 2);
        const extent = (from: "left" | "top", to: "right" | "bottom") =>
          rects.length ? Math.max(...rects.map((r) => r[to])) - Math.min(...rects.map((r) => r[from])) : 0;
        const first = rects[0];
        // Under tight leading the glyph content area overhangs each line box, and Chrome counts it in both the
        // scroll size and range rects. Measure line boxes instead: drop the overhang, (content area - line-height) / 2.
        // ponytail: content area read off the first rect, capped at 1.5em; mixed font sizes in one block are approximate.
        const overhang = first && lineH ? Math.max(0, (Math.min((first.height * layout) / sy, 1.5 * fontSize) - lineH) / 2) : 0;
        content = {
          text: mixed ? text.replace(/\s+/g, " ").trim() : (el as HTMLElement).innerText,
          measured: { width: round(extent("left", "right") / sx), height: round(extent("top", "bottom") / sy - (2 * overhang) / layout) },
          // Inline boxes have no client/scroll size, and other boxes inside a block inflate it, so only
          // block-level text-only boxes get the adapter overflow verdict. The rest fall back to the measured runs.
          overflow: cs.display === "inline" || mixed ? undefined
            : el.scrollHeight - overhang > el.clientHeight + 1 || el.scrollWidth > el.clientWidth + 1,
          brokenWords: multiline ? brokenWords(own, range) : [],
        };
      }
      const img = el.localName === "img" ? (el as HTMLImageElement) : null;
      // object-fit other than fill keeps the aspect ratio by construction: no distortion to report.
      if (img?.naturalWidth && cs.objectFit === "fill") content = { intrinsic: { width: img.naturalWidth, height: img.naturalHeight } };

      const decorative = el.getAttribute(CHA.decorative);
      elements.push({
        id, type, role, bounds,
        // ponytail: paint order ≈ z-index layer then document order; ignores stacking-context nesting rules.
        zIndex: z * 1e6 + elements.length,
        style, content,
        parentId: ctx.id,
        groupId: el.getAttribute(CHA.group) || undefined,
        rotation: round(rotation) % 360 || undefined,
        visible: opacity > 0 && cs.visibility === "visible",
        decorative: decorative !== null && decorative !== "false" ? true : undefined,
      });
    }
    if (shown && !LEAF.has(el.localName)) {
      walk(el, { id, path: `${path}/`, opacity, z, rotation, inText: type === "text" || (ctx.inText && cs.display === "inline") });
    }
  });
  walk(slide, { path: "", opacity: 1, z: 0, rotation: 0, inText: false });

  const cs = getComputedStyle(slide);
  const raw = slide.getAttribute(opts.archetypeAttr ?? CHA.archetype);
  // Own keys only: page markup must not reach Object.prototype ("constructor", "__proto__").
  const archetype = (raw && opts.archetypes && Object.hasOwn(opts.archetypes, raw) ? opts.archetypes[raw] : raw) as Archetype | null;
  return {
    id: slide.getAttribute(opts.slideIdAttr ?? CHA.slide) || `slide-${index}`,
    index, width, height: round(height),
    // An image or gradient paints over the color, so the backdrop is unknown without pixels.
    background: cs.backgroundImage === "none" ? { color: cs.backgroundColor } : { image: cs.backgroundImage },
    elements,
    context: archetype ? { archetype } : undefined,
  };
}

/** Slides rendered under `root` (`[data-cha-slide]` roots by default), in document order. */
export function extractDeck(root: ParentNode = document, opts: ExtractOptions = {}): Presentation {
  const sel = opts.slideSelector ?? `[${CHA.slide}]`;
  const roots = [...root.querySelectorAll<HTMLElement>(sel)];
  if (root instanceof HTMLElement && root.matches(sel)) roots.unshift(root);
  // ponytail: unrendered slides (display:none in a one-at-a-time viewer, or a zero-scale transform) have no geometry,
  // so they are skipped.
  return {
    id: "dom",
    slides: roots.flatMap((el, i) => {
      const r = el.getBoundingClientRect();
      return el.offsetWidth && el.offsetHeight && r.width && r.height ? [extractSlide(el, i, opts)] : [];
    }),
  };
}
