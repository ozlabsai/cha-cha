// cha-cha benchmark: `node bench/bench.ts [--quick]`. No deps; seeded synthetic decks.
import { cpus } from "node:os";
import { performance } from "node:perf_hooks";
import { analyze, analyzeSlide } from "../src/engine.ts";
import { applyFixes } from "../src/fix.ts";
import { normalize } from "../src/normalize.ts";
import { allRules } from "../src/rules/index.ts";
import type { Element, Presentation, Slide } from "../src/types.ts";

const QUICK = process.argv.includes("--quick");
const RUNS = QUICK ? 5 : 30, WARMUP = QUICK ? 2 : 5;

// ---------- seeded generator ----------

function rng(seed: number) { // mulberry32
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const WORDS = ("revenue growth quarter customers platform launch market retention pipeline strategy margin team " +
  "product roadmap pricing enterprise adoption churn forecast region partners onboarding velocity hiring cost").split(" ");
const DS = {
  colors: ["#111111", "#ffffff", "#2563eb", "#f3f4f6", "#6b7280"],
  fontFamilies: ["Inter"],
  spacing: [8, 16, 24, 32, 48, 64],
  typography: [{ name: "title", fontSize: 56 }, { name: "h", fontSize: 32 }, { name: "body", fontSize: 28 }, { name: "cap", fontSize: 20 }],
};

/** A 1920×1080 slide of ~n elements: title, subtitle, a grid of cards (shape + heading + body, grouped), images, footer. */
function makeSlide(r: () => number, si: number, n: number, defect: boolean): Slide {
  const words = (k: number) => Array.from({ length: k }, () => WORDS[(r() * WORDS.length) | 0]).join(" ");
  const els: Element[] = [];
  let z = 0;
  const add = (e: Omit<Element, "zIndex" | "visible">) => els.push({ zIndex: z++, visible: true, ...e });
  const text = (id: string, x: number, y: number, w: number, h: number, size: number, k: number, extra: Partial<Element> = {}) =>
    add({ id, type: "text", bounds: { x, y, width: w, height: h },
      style: { fontFamily: "Inter", fontSize: size, lineHeight: 1.2, color: "#111111" },
      content: { text: words(k) }, ...extra });

  text("title", 96, 64, 1728, 90, 56, 6, { role: "title" });
  text("subtitle", 96, 170, 1728, 50, 28, 10, { role: "subtitle" });
  add({ id: "footer", type: "text", role: "source", bounds: { x: 96, y: 1010, width: 600, height: 30 },
    style: { fontFamily: "Inter", fontSize: 20, color: "#6b7280" }, content: { text: "Source: internal data" } });

  // Cards are 4 elements (group container + shape + heading + body); fill the rest with images.
  const cards = Math.max(1, Math.floor((n - 3) / 4.5));
  const images = Math.max(0, n - 3 - cards * 4);
  const cols = Math.ceil(Math.sqrt(cards * 1.8)), rows = Math.ceil(cards / cols);
  const gx = 32, top = 250, W = 1728, H = 700;
  const cw = (W - gx * (cols - 1)) / cols, ch = (H - gx * (rows - 1)) / rows;
  for (let c = 0; c < cards; c++) {
    const x = 96 + (c % cols) * (cw + gx), y = top + Math.floor(c / cols) * (ch + gx), g = `g${c}`;
    add({ id: g, type: "group", bounds: { x, y, width: cw, height: ch }, style: {} });
    add({ id: `card${c}`, type: "shape", parentId: g, groupId: g, bounds: { x, y, width: cw, height: ch }, style: { fill: "#f3f4f6", radius: 12 } });
    // Word counts sized to fit (~9 chars/word at 0.45em/char), so a clean deck lints mostly clean.
    const hs = Math.min(32, ch / 4), bs = Math.min(28, ch / 6), tw = cw - 48, bh = ch - 48 - hs * 1.8;
    const fit = (w: number, h: number, fs: number) => Math.floor(Math.floor(h / (fs * 1.2)) * w / (fs * 0.45 * 9));
    text(`h${c}`, x + 24, y + 24, tw, hs * 1.6, hs, Math.max(1, Math.min(3, fit(tw, hs * 1.6, hs))), { parentId: `card${c}`, groupId: g, role: "subtitle" });
    text(`b${c}`, x + 24, y + 24 + hs * 1.8, tw, bh, bs, Math.max(4, Math.floor(fit(tw, bh, bs) * (0.5 + 0.4 * r()))),
      { parentId: `card${c}`, groupId: g, role: "body" });
  }
  for (let i = 0; i < images; i++) { // thumbnails in a strip under the subtitle, right side
    const w = 120, x = 1824 - (i % 10 + 1) * (w + 16), y = 230 + Math.floor(i / 10) * 8;
    add({ id: `img${i}`, type: "image", bounds: { x, y, width: w, height: 12 },
      style: {}, content: { src: `img${i}.png`, intrinsic: { width: 1000, height: 100 } } });
  }
  // Near-alignment defect: knock one card heading a few px off the shared left edge.
  if (defect) { const h = els.find((e) => e.id === "h0")!; h.bounds = { ...h.bounds, x: h.bounds.x + 3 + ((r() * 4) | 0) }; }
  return { id: `s${si}`, index: si, width: 1920, height: 1080, background: { color: "#ffffff" }, elements: els };
}

const makeDeck = (slides: number, n: number, defects = false, seed = 42): Presentation => {
  const r = rng(seed);
  return { id: "bench", designSystem: DS, context: { delivery: "screen-share" },
    slides: Array.from({ length: slides }, (_, i) => makeSlide(r, i, n, defects)) };
};

// ---------- timing ----------

async function time(fn: () => unknown, runs = RUNS, warmup = WARMUP) {
  for (let i = 0; i < warmup; i++) await fn();
  const t: number[] = [];
  for (let i = 0; i < runs; i++) { const s = performance.now(); await fn(); t.push(performance.now() - s); }
  t.sort((a, b) => a - b);
  return { median: t[t.length >> 1], p95: t[Math.min(t.length - 1, Math.ceil(t.length * 0.95) - 1)] };
}
const f = (x: number) => (x >= 100 ? x.toFixed(0) : x >= 10 ? x.toFixed(1) : x.toFixed(2));
const row = (...cells: (string | number)[]) => console.log(`| ${cells.join(" | ")} |`);

// ---------- runs ----------

console.log(`# cha-cha bench\n\n${cpus()[0].model}, Node ${process.version}, ${RUNS} runs after ${WARMUP} warmup\n`);
const SLIDES = 100;

console.log("## Full deck and incremental (100 slides)\n");
row("elements/slide", "analyze deck median ms", "p95", "**ms/slide**", "analyzeSlide median ms", "p95", "normalize ms", "structuredClone ms");
row("---", "---", "---", "---", "---", "---", "---", "---");
const decks = new Map<number, Presentation>();
for (const n of [10, 30, 80]) {
  const deck = makeDeck(SLIDES, n);
  decks.set(n, deck);
  const full = await time(() => analyze(deck));
  const inc = await time(() => analyzeSlide(deck, "s50"));
  const norm = await time(() => normalize(deck));
  const clone = await time(() => structuredClone(deck));
  row(`${n} (actual ${deck.slides[0].elements.length})`, f(full.median), f(full.p95), `**${f(full.median / SLIDES)}**`,
    f(inc.median), f(inc.p95), f(norm.median), f(clone.median));
}

console.log("\n## Per-rule cost, ms per slide (each rule alone via analyze(deck, {}, [rule]), 100 slides)\n");
const sizes = [10, 30, 80];
const baseline = new Map<number, number>();
for (const n of sizes) baseline.set(n, (await time(() => analyze(decks.get(n)!, {}, []))).median);
const perRule: { id: string; ms: number[] }[] = [];
for (const rule of allRules) {
  const ms: number[] = [];
  for (const n of sizes) ms.push(((await time(() => analyze(decks.get(n)!, {}, [rule]))).median - baseline.get(n)!) / SLIDES);
  perRule.push({ id: rule.id, ms });
}
perRule.sort((a, b) => b.ms[1] - a.ms[1]);
const total30 = perRule.reduce((s, r) => s + Math.max(0, r.ms[1]), 0);
row("rule", ...sizes.map((n) => `${n} el`), "share @30", "growth 10→80");
row("---", ...sizes.map(() => "---"), "---", "---");
row("(engine + normalize, no rules)", ...sizes.map((n) => f(baseline.get(n)! / SLIDES)), "", "");
for (const r of perRule)
  row(r.id, ...r.ms.map(f), `${((100 * Math.max(0, r.ms[1])) / total30).toFixed(0)}%`, r.ms[0] > 0.005 ? `${(r.ms[2] / r.ms[0]).toFixed(0)}×` : "-");

console.log("\n## applyFixes, safety \"safe\" (one near-alignment defect per slide)\n");
row("deck", "median ms", "p95", "fixes applied", "rejected", "ms/fix");
row("---", "---", "---", "---", "---", "---");
for (const slides of [10, 30]) {
  const deck = makeDeck(slides, 30, true, 7);
  const res = await applyFixes(deck, { safety: "safe" });
  const t = await time(() => applyFixes(deck, { safety: "safe" }), QUICK ? 2 : 5, 1);
  row(`${slides} slides × 30 el`, f(t.median), f(t.p95), res.applied.length, res.rejected.length, f(t.median / Math.max(1, res.applied.length + res.rejected.length)));
}
