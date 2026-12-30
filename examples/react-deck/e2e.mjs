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

  // Review repros: fragments in bare 1920×1080 slides, linted on their own host, which is then removed.
  // Every case runs, so one failure doesn't hide the rest.
  const failures = [];
  const check = async (label, run) => {
    try {
      ok(`${label}: ${await run()}`);
    } catch (err) {
      failures.push(label);
      console.log(`not ok - ${label}\n#   ${err.message.replace(/\s+/g, " ").slice(0, 300)}`);
    }
  };
  const slide = (html, style = "", id = "s", attrs = "") =>
    `<section data-cha-slide="${id}" ${attrs} style="width:1920px;height:1080px;position:relative;background:white;font:32px/40px Arial;${style}">${html}</section>`;
  const lintHtml = (html, opts) => page.evaluate(async ({ html, opts }) => {
    const host = document.body.appendChild(document.createElement("div"));
    host.innerHTML = html;
    await Promise.all([...host.querySelectorAll("img")].map((img) => img.decode()));
    try {
      return { deck: window.chacha.extractDeck(host, opts), result: await window.chacha.lintDom(host, undefined, opts) };
    } finally {
      host.remove();
    }
  }, { html, opts });
  const diags = (result, ruleId) => result.diagnostics.filter((d) => d.ruleId === ruleId);
  const words = (slide) => slide.elements.reduce((n, e) => n + (e.content?.text?.split(/\s+/).filter(Boolean).length ?? 0), 0);

  await check("#7 an unpainted overflow:hidden wrapper still clips", async () => {
    const { result } = await lintHtml(slide(`<div style="width:200px;height:100px;overflow:hidden"><div style="margin-left:180px;width:150px">HELLO</div></div>`));
    const [clip] = diags(result, "geometry.clipping");
    assert.ok(clip, "no geometry.clipping diagnostic");
    assert.equal(result.technicallyValid, false);
    return `${clip.severity} ${clip.message}`;
  });

  await check("#8 glyph opacity fades text contrast", async () => {
    const { deck, result } = await lintHtml(slide(`<div style="opacity:0.1">Hello</div>`));
    const text = deck.slides[0].elements.find((e) => e.type === "text");
    assert.equal(text.style.opacity, 0.1);
    const [low] = diags(result, "color.text-contrast");
    assert.ok(low && near(low.evidence[0].observed, 1.25), JSON.stringify(low?.evidence));
    return `style.opacity ${text.style.opacity}, ${low.message} (${low.evidence[0].details})`;
  });

  await check("#8 a gradient slide background leaves contrast unknown", async () => {
    const { deck, result } = await lintHtml(slide(`<div style="color:white">Hello</div>`, "background:white linear-gradient(black,black)"));
    assert.equal(deck.slides[0].background.color, undefined, `background ${JSON.stringify(deck.slides[0].background)}`);
    assert.deepEqual(diags(result, "color.text-contrast").map((d) => d.message), []);
    const run = result.runs.find((r) => r.ruleId === "color.text-contrast");
    assert.equal(run.state, "insufficient-data");
    return `background ${JSON.stringify(deck.slides[0].background)}, color.text-contrast ${run.state}`;
  });

  await check("#10 an absolute decoration doesn't inflate its parent's text", async () => {
    const { deck, result } = await lintHtml(slide(`<div style="position:relative;width:300px;height:60px;overflow:hidden">Title` +
      `<div data-cha-decorative style="position:absolute;left:250px;top:0;width:100px;height:100px;background:blue"></div></div>`));
    const title = deck.slides[0].elements.find((e) => e.type === "text");
    assert.deepEqual(diags(result, "geometry.text-overflow").map((d) => d.message), []);
    assert.ok(title.content.measured.width < 300 && title.content.measured.height <= 60, JSON.stringify(title.content));
    return `title measured ${JSON.stringify(title.content.measured)}, no text-overflow`;
  });

  await check("#10 a nested block's words are counted once", async () => {
    const { deck } = await lintHtml(slide(`<div>Label<div>${"word ".repeat(30)}</div></div>`));
    assert.equal(words(deck.slides[0]), 31);
    return `${words(deck.slides[0])} words`;
  });

  await check("#11 rotation is carried, not read as distortion", async () => {
    const svg = "data:image/svg+xml," + encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="200" height="100"><rect width="200" height="100" fill="red"/></svg>`);
    const { deck, result } = await lintHtml(slide(
      `<img src="${svg}" width="200" height="100" style="position:absolute;left:300px;top:300px;transform:rotate(90deg)">` +
      `<div style="position:absolute;left:800px;top:300px;rotate:90deg"><img src="${svg}" width="200" height="100"></div>`));
    const imgs = deck.slides[0].elements.filter((e) => e.type === "image");
    assert.deepEqual(diags(result, "geometry.distortion").map((d) => d.message), []);
    assert.deepEqual(imgs.map((e) => e.rotation), [90, 90]);
    return `img rotations ${imgs.map((e) => e.rotation)} (transform, inherited individual rotate), no distortion`;
  });

  const box = `<div style="width:200px;height:100px">Hello</div>`;
  await check("#17 a collapsed slide is skipped, the rest still lint", async () => {
    const { deck, result } = await lintHtml(slide(box, "transform:scale(0)", "collapsed") + slide(box, "", "shown"));
    assert.deepEqual(deck.slides.map((s) => s.id), ["shown"]);
    assert.ok(result.runs.length);
    return `slides ${deck.slides.map((s) => s.id)}, ${result.runs.length} rule runs`;
  });

  await check("#17 non-uniform slide scale is undone per axis", async () => {
    const { deck } = await lintHtml(slide(box, "transform:scale(.5,.25)"));
    const { bounds } = deck.slides[0].elements[0];
    assert.ok(near(bounds.width, 200) && near(bounds.height, 100), JSON.stringify(bounds));
    return `bounds ${JSON.stringify(bounds)}`;
  });

  await check("ExtractOptions.archetypes maps layout names, unmapped values pass through", async () => {
    const layouts = ["numbers", "cover", "constructor"];
    const { deck } = await lintHtml(layouts.map((l) => slide("", "", l, `data-cha-archetype="${l}"`)).join(""), { archetypes: { numbers: "hero-metric" } });
    const read = deck.slides.map((s) => s.context?.archetype);
    assert.deepEqual(read, ["hero-metric", "cover", "constructor"]);
    return layouts.map((l, i) => `${l} → ${read[i]}`).join(", ");
  });

  const narrow = (text, style = "") => `<h2 style="position:absolute;left:100px;top:100px;width:220px;margin:0;font:64px/72px Arial;${style}">${text}</h2>`;
  await check("word-break: a narrow title cut mid-word is an error", async () => {
    const { deck, result } = await lintHtml(slide(narrow("QUARTERLY REVIEW", "overflow-wrap:anywhere")));
    const [title] = deck.slides[0].elements;
    const [cut] = diags(result, "typography.word-break");
    assert.ok(cut && cut.severity === "error" && cut.confidence === 1, JSON.stringify(cut));
    // 64px Arial: "QUAR" is 185px wide and "QUART" 224px, past the 220px box.
    assert.deepEqual(title.content.brokenWords[0], { word: "QUARTERLY", at: 4 }, JSON.stringify(title.content.brokenWords));
    return cut.message;
  });

  await check("word-break: wraps at spaces, hyphens, soft hyphens and <br> are clean", async () => {
    const { deck, result } = await lintHtml(slide([
      narrow("A QUARTERLY REVIEW OF IT"), narrow("STATE-OF-THE-ART"), narrow("QUAR&shy;TERLYREVIEW"), narrow("QUAR<br>TERLY"),
    ].join("")));
    const texts = deck.slides[0].elements;
    assert.ok(texts.every((e) => e.content.measured.height > 72), `every case wraps: ${texts.map((e) => e.content.measured.height)}`);
    assert.deepEqual(texts.map((e) => e.content.brokenWords), [[], [], [], []]);
    assert.deepEqual(diags(result, "typography.word-break"), []);
    return `${texts.length} wrapped titles, brokenWords all [], rule ${result.runs.find((r) => r.ruleId === "typography.word-break").state}`;
  });

  await check("text-wrap: the sample deck sets pretty, balance on headings", async () => {
    const wraps = new Set(deck.slides.flatMap((s) => s.elements.filter((e) => e.type === "text").map((e) => `${e.role}:${e.style.textWrap}`)));
    assert.deepEqual(diags(result, "typography.text-wrap"), []);
    assert.ok(result.runs.filter((r) => r.ruleId === "typography.text-wrap").every((r) => r.state === "pass"));
    return [...wraps].join(", ");
  });

  await check("text-wrap: pretty passes, default wrapping warns, nowrap is skipped", async () => {
    const p = (id, style) => `<p data-cha-id="${id}" style="width:600px;margin:0;${style}">Quarterly results by region</p>`;
    const { deck, result } = await lintHtml(slide(p("pretty", "text-wrap:pretty") + p("greedy", "") + p("single-line", "white-space:nowrap")));
    assert.deepEqual(deck.slides[0].elements.map((e) => e.style.textWrap), ["pretty", "wrap", "nowrap"]);
    const found = diags(result, "typography.text-wrap");
    assert.deepEqual(found.map((d) => d.location.elementIds), [["greedy"]]);
    assert.equal(found[0].severity, "warning");
    return `${found[0].message}; ${found[0].suggestions[0].description}`;
  });

  assert.deepEqual(failures, [], "review repro cases failed");
} finally {
  await browser.close();
  await new Promise((done) => server.httpServer.close(done));
}
