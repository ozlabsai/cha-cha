// Serves the built deck, renders it in headless Chromium at 1280×720 (scale 2/3), runs lintDom(document) in the page.
import assert from "node:assert/strict";
import { chromium } from "playwright";
import { preview } from "vite";

const server = await preview({ logLevel: "silent" });
const browser = await chromium.launch();
const ok = (label) => console.log(`ok - ${label}`);
const near = (a, b) => Math.abs(a - b) <= 0.5;

try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  const pageErrors = [];
  page.on("pageerror", (err) => pageErrors.push(err.message));
  await page.goto(server.resolvedUrls.local[0]);
  await page.waitForFunction(() =>
    document.querySelectorAll("[data-cha-slide]").length === 3 && [...document.images].every((img) => img.complete && img.naturalWidth));
  const { result, deck, renderedWidth, ms } = await page.evaluate(async () => {
    const t = performance.now();
    const result = await window.chacha.lintDom(document);
    const ms = performance.now() - t;
    return { result, ms, deck: window.chacha.extractDeck(document), renderedWidth: document.querySelector("[data-cha-slide]").getBoundingClientRect().width };
  });
  for (const d of result.diagnostics) {
    console.log(`# ${d.location.slideIds.join(",")} ${d.severity} ${d.ruleId} [${d.location.elementIds ?? ""}] conf ${d.confidence}: ${d.message}`);
  }
  console.log(`# lintDom: ${deck.slides.length} slides, ${deck.slides.reduce((n, s) => n + s.elements.length, 0)} elements, ${ms.toFixed(1)}ms in page (first, cold call)`);

  assert.deepEqual(pageErrors, []);
  assert.deepEqual(result.runs.filter((r) => r.state === "execution-error"), []);
  ok("page loads the browser entry and every rule runs without an execution error");

  const find = (ruleId, elementId) => result.diagnostics.find((d) => d.ruleId === ruleId && d.location.elementIds?.includes(elementId));

  const overflow = find("geometry.text-overflow", "overflow-box");
  assert.ok(overflow, "text-overflow on overflow-box");
  assert.equal(overflow.confidence, 1);
  assert.equal(overflow.severity, "error");
  assert.equal(overflow.evidence[0].observed.basis, "adapter");
  ok(`geometry.text-overflow fires on overflow-box: ${overflow.severity}, confidence ${overflow.confidence}, basis ${overflow.evidence[0].observed.basis} (DOM-measured)`);

  const contrast = find("color.text-contrast", "faint-body");
  assert.ok(contrast, "text-contrast on faint-body");
  ok(`color.text-contrast fires on faint-body: ${contrast.evidence[0].observed}:1, ${contrast.evidence[0].details}`);

  const align = find("geometry.near-alignment", "step-4");
  assert.ok(align, "near-alignment on step-4");
  const { value, delta } = align.evidence[0].observed;
  assert.ok(near(value, 124) && near(align.evidence[0].expected, 120), `step-4 left ${value} vs ${align.evidence[0].expected}`);
  ok(`geometry.near-alignment fires on step-4: left ${value}, expected ${align.evidence[0].expected}, delta ${delta}`);

  const cleanErrors = result.diagnostics.filter((d) => d.status === "active" && d.severity === "error" && d.location.slideIds.includes("clean"));
  assert.deepEqual(cleanErrors, []);
  const cleanOther = result.diagnostics.filter((d) => d.location.slideIds.includes("clean")).length;
  ok(`clean slide has no errors (${cleanOther} non-error diagnostics)`);

  assert.ok(near(renderedWidth, 1280), `slide renders ${renderedWidth}px wide`);
  assert.ok(deck.slides.every((s) => s.width === 1920 && near(s.height, 1080)));
  const b = overflow.location.bounds[0];
  assert.ok(near(b.x, 120) && near(b.y, 260) && near(b.width, 800) && near(b.height, 120), JSON.stringify(b));
  const step4 = deck.slides[1].elements.find((e) => e.id === "step-4");
  assert.ok(near(step4.bounds.x, 124) && near(step4.style.fontSize, 40), JSON.stringify(step4));
  ok(`coordinates are 1920-space despite scale ${(renderedWidth / 1920).toFixed(3)}: overflow-box ${JSON.stringify(b)}, step-4 x ${step4.bounds.x}`);

  const chart = deck.slides[2].elements.find((e) => e.id === "chart");
  assert.deepEqual(chart.content.intrinsic, { width: 400, height: 200 });
  ok(`img intrinsic ${chart.content.intrinsic.width}×${chart.content.intrinsic.height} extracted (${chart.type})`);

  // ExtractOptions: a 960px container-unit slide (no transform, no data-cha-*) read into a 1280-wide canvas.
  const custom = await page.evaluate(() => {
    document.body.insertAdjacentHTML("beforeend", `<div class="deck-slide" data-id="d1" style="position:relative;width:960px;height:540px;container-type:inline-size;background:#fff">
      <div class="deck-title" style="position:absolute;left:7.5cqw;top:5cqw;font-size:4cqw"><span>Hello</span></div></div>`);
    return window.chacha.extractDeck(document, { slideSelector: ".deck-slide", slideIdAttr: "data-id", canvasWidth: 1280, roles: [[".deck-title", "title"]] });
  });
  const [extracted] = custom.slides;
  const title = extracted.elements.find((e) => e.role === "title");
  assert.ok(extracted.id === "d1" && extracted.width === 1280 && near(extracted.height, 720), JSON.stringify(extracted));
  assert.ok(title && title.type === "text" && near(title.bounds.x, 96) && near(title.style.fontSize, 51.2), JSON.stringify(extracted.elements));
  ok(`ExtractOptions: 960px container-unit slide reads as ${extracted.width}×${extracted.height}, title by selector at x ${title.bounds.x}, ${title.style.fontSize}px`);
} finally {
  await browser.close();
  await new Promise((done) => server.httpServer.close(done));
}
