// WCAG 2.x relative luminance and contrast.
export type RGBA = [number, number, number, number];

export function parseColor(s: string | undefined): RGBA | null {
  if (!s) return null;
  s = s.trim().toLowerCase();
  if (s === "transparent") return [0, 0, 0, 0];
  let m = s.match(/^#([0-9a-f]{3,8})$/);
  if (m) {
    let h = m[1];
    if (h.length === 3 || h.length === 4) h = [...h].map((c) => c + c).join("");
    if (h.length !== 6 && h.length !== 8) return null;
    const n = (i: number) => parseInt(h.slice(i, i + 2), 16);
    return [n(0), n(2), n(4), h.length === 8 ? n(6) / 255 : 1];
  }
  m = s.match(/^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)(?:[\s,/]+([\d.]+%?))?\s*\)$/);
  if (m) {
    const a = m[4] === undefined ? 1 : m[4].endsWith("%") ? parseFloat(m[4]) / 100 : parseFloat(m[4]);
    return [+m[1], +m[2], +m[3], a];
  }
  // Chromium serializes color-mix() results as oklab()/oklch().
  m = s.match(/^ok(lab|lch)\(\s*([-\d.]+%?)\s+([-\d.]+%?)\s+([-\d.]+)(%|deg)?\s*(?:\/\s*([\d.]+%?))?\s*\)$/);
  if (m) {
    const num = (v: string, pct: number) => (v.endsWith("%") ? (parseFloat(v) / 100) * pct : parseFloat(v));
    const L = num(m[2], 1);
    let a = num(m[3], 0.4), b = m[5] === "%" ? (parseFloat(m[4]) / 100) * 0.4 : parseFloat(m[4]);
    if (m[1] === "lch") {
      const h = (b * Math.PI) / 180;
      [a, b] = [a * Math.cos(h), a * Math.sin(h)];
    }
    const alpha = m[6] === undefined ? 1 : num(m[6], 1);
    return [...oklabToSrgb(L, a, b), alpha] as RGBA;
  }
  return null;
}

/** OKLab → gamma sRGB 0–255, clamped to gamut (Ottosson's matrices). */
function oklabToSrgb(L: number, a: number, b: number): number[] {
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  const lin = [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ];
  const gamma = (c: number) => (c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055);
  return lin.map((c) => Math.min(1, Math.max(0, gamma(c))) * 255);
}

/** Composite `fg` over opaque `bg`. */
export const over = (fg: RGBA, bg: RGBA): RGBA =>
  [0, 1, 2].map((i) => fg[i] * fg[3] + bg[i] * (1 - fg[3])).concat(1) as RGBA;

export function luminance([r, g, b]: RGBA): number {
  const lin = (c: number) => ((c /= 255) <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}

export function contrast(a: RGBA, b: RGBA): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

export const toHex = ([r, g, b]: RGBA) => "#" + [r, g, b].map((c) => Math.round(c).toString(16).padStart(2, "0")).join("");
