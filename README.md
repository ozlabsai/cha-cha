# cha-cha

cha-cha is a linter for presentation slides. It finds layout and design defects such as overflowing text, colliding elements, off-canvas content, low contrast, near-miss alignment, and drift from your design tokens. It reads a JSON model of the deck, or the slides your app has already rendered in the browser, and returns typed diagnostics with evidence, a confidence score, and, where one exists, a validated fix. It is deterministic and has no runtime dependencies.

## Quickstart

cha-cha needs Node 23.6 or later. It ships TypeScript source and runs it through Node's built-in type stripping, so there is no build step.

Node refuses to strip types from files inside `node_modules`. For the CLI and the Node API, run cha-cha from a checkout:

```sh
git clone https://github.com/ozlabsai/cha-cha
cd cha-cha
npm link          # puts `cha-cha` on your PATH, pointing at this checkout
```

To use the Node API from another project, install the checkout by path. npm links a path install, so Node loads the files from the checkout:

```sh
npm install ../cha-cha
```

A bundler compiles the TypeScript itself, so a browser app can install cha-cha any way, for example `npm install github:ozlabsai/cha-cha`.

Lint the sample deck:

```sh
cha-cha check examples/deck.json
```

```text
intro
  ✖ error      Text in body overflows its box [body]
    geometry.text-overflow — Overflowing text gets clipped or collides with neighbors.
  ✖ error      Text contrast 2.54:1 is below 3:1 [source]
    color.text-contrast — Low-contrast text is unreadable for many viewers, especially when projected.
  ▲ warning    source left is 4px off the alignment shared by 2 element(s) [source] · safe fix
    geometry.near-alignment — A near-miss alignment reads as a mistake; snap it or make the offset deliberate.

2 errors, 1 warnings, 0 suggestions · technically invalid (1 blocking)
```

### CLI reference

```text
cha-cha check <deck.json> [--config cha-cha.json] [--slides id1,id2] [--format terminal|json] [--show-suppressed]
cha-cha fix   <deck.json> [--config cha-cha.json] [--out fixed.json]
```

| Flag | Effect |
| --- | --- |
| `-c`, `--config` | Path to a [config file](#configuration). |
| `--slides` | Lint only these slide ids. Deck rules still read the whole deck. An unknown id is an input error. |
| `--format json` | Print the full `AnalysisResult` as JSON. Use this from a generator. |
| `--show-suppressed` | Also print diagnostics that an exception suppressed. |
| `-o`, `--out` | `fix` only. Write the fixed deck here. Without it, `fix` overwrites the input file. |

| Exit code | Meaning |
| --- | --- |
| `0` | No active `error` diagnostic and the deck is technically valid. |
| `1` | At least one active `error` diagnostic, or the deck is not technically valid. |
| `2` | Usage error, unreadable file, bad JSON, an invalid deck or config such as `slides[0].width must be a finite positive number`, or an unknown id in `--slides`. |

### Node API

```js
import { readFileSync } from "node:fs";
import { analyze } from "cha-cha";

const deck = JSON.parse(readFileSync("deck.json", "utf8"));
const result = await analyze(deck, { rules: { "geometry.tangency": "off" } });
console.log(result.technicallyValid, result.blockingIssues.map((d) => d.ruleId));
for (const d of result.diagnostics) console.log(d.severity, d.ruleId, d.location.elementIds, d.message);
```

`cha-cha` exports `analyze`, `analyzeSlide(deck, slideId, config)` (an unknown `slideId` throws `InputError`), `applyFixes`, `revertFixes`, `applyOperations`, `normalize`, `InputError`, `allRules`, `formatTerminal`, `ENGINE_VERSION`, and every type in [`src/types.ts`](src/types.ts).

## Input model

A deck is a `Presentation`. This is the smallest useful deck:

```json
{
  "slides": [
    {
      "id": "s1",
      "width": 1920,
      "height": 1080,
      "elements": [
        {
          "id": "title",
          "type": "text",
          "role": "title",
          "bounds": { "x": 120, "y": 96, "width": 1680, "height": 100 },
          "style": { "fontSize": 72, "fontFamily": "Arial", "color": "#111827" },
          "content": { "text": "Quarterly results" }
        }
      ]
    }
  ]
}
```

cha-cha validates the deck before any rule runs, and rejects bad input with exit code `2` or an `InputError` whose message names the field, such as `slides[0].elements[2].style.fontSize must be a finite number > 0`. A slide needs a string `id`, a finite positive `width` and `height`, and an `elements` array. An element needs a string `id` and finite `bounds`. Ids must be unique. Optional fields must have the right shape when present: numbers such as `zIndex`, `style.fontSize`, `style.opacity` (0 to 1), and `content.measured` must be finite, `type` must be an element type, and object fields must be objects. A malformed value is an error, never read as absent. cha-cha fills `zIndex` from array order, `visible` as `true`, and `style` as `{}`.

Coordinates are pixels in the slide's own space, with the origin at the top left. Thresholds are defined on a 1920-wide slide and scale by `slide.width / 1920`.

| Field | What it drives |
| --- | --- |
| `slide.context.archetype` | Word budgets and per-archetype config. One of `cover`, `manifesto`, `section-divider`, `hero-metric`, `standard-content`, `comparison`, `process`, `architecture`, `data-visualization`, `timeline`, `team`, `gallery`, `financial-table`, `appendix`. |
| `slide.background.color` | The base color for contrast. Colors are hex, `rgb()`, `rgba()`, `oklab()`, or `oklch()`. A `slide.background.image` makes the base unknown. |
| `element.type` | `text`, `shape`, `image`, `icon`, `line`, `connector`, `chart`, `table`, `diagram`, `video`, `group`, or `vector`. Rules pick elements by type. |
| `element.role` | `title`, `body`, `caption`, `source`, and others in `SemanticRole`. Sets the minimum font size. `source`, `navigation`, and `annotation` text is left out of word counts. `decoration` excludes the element from content rules. |
| `element.parentId` | Nesting. Rules skip ancestor and descendant pairs. A parent with `style.clip` clips its children. |
| `element.groupId` | Elements that belong together, for `layout.group-spacing`. |
| `element.decorative` | Excludes the element from content rules. |
| `element.visible`, `element.rotation` | Hidden or rotated elements are skipped. |
| `element.locked` | `true` means fixes never move or resize this element. |
| `element.style` | `fontSize`, `fontFamily`, `fontWeight`, `lineHeight` (a multiple of `fontSize`), `color`, `fill`, `opacity`, `padding`, `clip`, `stroke`, `textAlign`, `verticalAlign`, `textWrap` (`wrap`, `nowrap`, `balance`, `pretty` or `stable`, for `typography.text-wrap`), and `autoShrink` (skips the overflow check). |
| `element.content.text`, `content.paragraphs` | Text. Paragraphs carry `bullet` and `level` for the list rules. |
| `element.content.overflow` | Overflow that your renderer observed. `geometry.text-overflow` trusts it first. |
| `element.content.measured` | Rendered text size. Trusted next. Without either, cha-cha estimates the text size from font metrics, with lower confidence. |
| `element.content.intrinsic` | Natural size of an image. `geometry.distortion` needs it. |
| `element.content.brokenWords` | Words your renderer split mid-word across lines, as `{ word, at }` with `word.slice(0, at)` on the first line. `[]` means measured and clean. `typography.word-break` needs it. |
| `presentation.context.delivery` | `live-stage`, `screen-share` (the default), `self-read`, `print`, or `digital`. Scales the minimum font sizes and word budgets. |
| `presentation.designSystem` | `colors`, `fontFamilies`, `typography` tokens with `fontSize`, and `spacing`. The design-contract rules compare against these. |

### Output

`analyze` and `cha-cha check --format json` return an `AnalysisResult`:

| Field | Meaning |
| --- | --- |
| `diagnostics` | Every finding, sorted by slide, then by severity. |
| `runs` | One entry per rule per slide, with `state`: `pass`, `fail`, `not-applicable`, `insufficient-data`, `suppressed`, or `execution-error`. `insufficient-data` means the rule had something to judge but no input it could use, such as text with no font size. It is not a pass. |
| `blockingIssues` | Diagnostics from `invariant` rules that are `error` at the rule's own severity, have confidence 0.8 or more, and are not suppressed by an approved exception. Config severities don't change this list. |
| `technicallyValid` | `true` when `blockingIssues` is empty and no `invariant` rule ended in `execution-error`. |
| `engineVersion` | The engine version string. |

Each `Diagnostic` has `id` (`<ruleId>:<slideId>:<n>`), `ruleId`, `severity`, `confidence` (0 to 1), `scope`, `location` (`slideIds`, `elementIds`, `bounds`), `message`, `explanation`, `evidence` (observed and expected values), `suggestions` (fixes), `status` (`active` or `suppressed`), and `suppressedBy`.

## Configuration

Pass a config with `--config` or as the second argument to `analyze`:

```json
{
  "context": { "delivery": "live-stage" },
  "designSystem": { "spacing": [8, 16, 24, 32, 48, 64], "fontFamilies": ["Arial"] },
  "rules": {
    "cognition.word-density": ["warning", { "maxWords": 40 }],
    "geometry.tangency": "off",
    "typography.minimum-size": "error"
  },
  "overrides": [
    { "archetype": "appendix", "rules": { "typography.minimum-size": "suggestion" } }
  ],
  "exceptions": [
    { "rule": "color.text-contrast", "target": { "slideId": "intro", "elementId": "source" }, "reason": "Footnote style approved by brand", "approved": true },
    { "rule": "layout.*", "reason": "Layout rules are noisy for this template" }
  ]
}
```

| Key | Behavior |
| --- | --- |
| `rules` | Per rule, `"error"`, `"warning"`, `"suggestion"`, `"info"`, `"off"`, or `[severity, options]`. Options merge over the rule's defaults, listed in [Rules](#rules). The configured severity is a ceiling. A rule can lower the severity of one finding, for example when the finding rests on an estimate, but never raise it. For `invariant` rules, a setting changes only the displayed severity. See below. |
| `overrides` | Settings for slides of one archetype. They apply after `rules`. Deck rules ignore them. |
| `exceptions` | Suppress matching diagnostics. `rule` is a rule id or a prefix such as `layout.*`. `target` narrows the exception to a `slideId` or an `elementId`. `reason` is required. Suppressed diagnostics stay in `diagnostics` with `status: "suppressed"`. |
| `designSystem` | Merges over the deck's own `designSystem`. |
| `context.delivery` | Overrides the deck's delivery. |
| `slides` | Lint only these slide ids, the same as `--slides`. An unknown id is an input error. |

cha-cha validates the config like the deck, and rejects a bad one naming the field, such as `config.exceptions[0].reason must be a string`.

`invariant` rules can't be turned off by a severity setting. Setting one to a lower severity changes only how its diagnostics display, and `"off"` displays them as `info`. The rule still runs, and `blockingIssues` and `technicallyValid` use the rule's own severity. The only way to suppress an invariant diagnostic is an exception with `"approved": true`, the boolean. Any other value, or no value, leaves the diagnostic active.

A diagnostic can name several elements, such as an overlapping pair, or several slides, such as one off-system color used on three slides. Exceptions suppress it only when they cover all of it: each element it names is targeted by a matching exception, or one matching exception has no `elementId` and its `slideId`, if set, matches every slide. An `elementId` target never covers a diagnostic that spans slides, because element ids are unique only within a slide.

## Fixes

```sh
cha-cha fix examples/deck.json --out fixed.json
```

```text
applied 1 fix(es), rejected 0 → fixed.json
```

`fix` applies only fixes marked `safe`, one at a time. Before each fix it analyzes the deck again and acts on the finding's current fix, because an earlier fix may have resolved the finding or changed its fix. After each fix it analyzes again, and keeps the fix only when the target diagnostic is gone and nothing got worse: no new `warning` or `error`, no finding raised in severity, and no new blocking issue. Blocking is judged by the rule's own severity, so a config downgrade can't hide one. Otherwise it rolls the fix back and prints the diagnostic as skipped, with the reason.

A fix is a list of operations: `move` or `resize` change `bounds`, and `set-style` changes `style`. A batch that fails partway writes nothing. Today only `geometry.near-alignment` suggests fixes, and its fix moves the element together with its descendants. Fixes never move or resize an element with `locked: true`. They also never move an element when an exception suppresses its finding from the same rule, because the exception marks its position as intended. A fix is marked `review` instead of `safe` when the alignment only wins a tie-break, when the element already aligns with others, or when the move creates an overlap or pushes the element off the canvas.

From code, `applyFixes` returns undo operations, and `revertFixes` rolls them back. Both return a normalized copy of the deck and leave their input unchanged:

```js
import { applyFixes, revertFixes } from "cha-cha";

const { presentation, applied, rejected } = await applyFixes(deck, { safety: "safe" });
const original = revertFixes(presentation, applied);
```

`applyFixes(deck, opts, config)` takes `safety` (`"safe"`, `"review"`, or `"unsafe"`, the highest level to apply), `diagnosticIds` to fix only those diagnostics, and `validate: false` to skip the re-analysis.

## React and the browser

`cha-cha/browser` lints slides in the page that rendered them. It reads the live DOM: layout boxes, computed styles, rendered text size, observed overflow, and image sizes. It does not render anything and does not touch Node APIs.

Mark slides and intent with `chaAttrs`, then call `lintDom` after the slides render:

```tsx
import { chaAttrs, lintDom } from "cha-cha/browser";
import { useEffect } from "react";

export function ResultsSlide() {
  useEffect(() => {
    document.fonts.ready
      .then(() => lintDom(document))
      .then((result) => result.diagnostics.forEach((d) => console.warn(d.ruleId, d.message)));
  }, []);

  return (
    <section
      {...chaAttrs({ slide: "results", archetype: "standard-content" })}
      style={{ position: "relative", width: 1920, height: 1080, background: "#ffffff", textWrap: "pretty" }}
    >
      <h1 {...chaAttrs({ role: "title" })} style={{ position: "absolute", left: 120, top: 96, margin: 0, fontSize: 72, textWrap: "balance" }}>
        Quarterly results
      </h1>
      <p
        {...chaAttrs({ id: "summary", role: "body" })}
        style={{ position: "absolute", left: 120, top: 260, width: 800, height: 120, margin: 0, fontSize: 40 }}
      >
        Revenue grew twelve percent while operating costs stayed flat, so margins expanded in every region.
      </p>
    </section>
  );
}
```

This slide logs `geometry.text-overflow Text in summary overflows its box`, because three lines of 40px text don't fit the 120px box.

`chaAttrs` returns `data-cha-*` props and drops keys that are `undefined` or `false`. For example, `chaAttrs({ slide: "results", archetype: "standard-content" })` returns `{ "data-cha-slide": "results", "data-cha-archetype": "standard-content" }`.

| `chaAttrs` key | Attribute | Put it on | Effect |
| --- | --- | --- | --- |
| `slide` | `data-cha-slide` | The slide root | Marks a slide. The value is the slide id. An empty value gives `slide-<index>`. |
| `archetype` | `data-cha-archetype` | The slide root | Sets `slide.context.archetype`. |
| `role` | `data-cha-role` | Any element | Sets `element.role`. The element is extracted even when it paints nothing. |
| `id` | `data-cha-id` | Any element | A stable id for diagnostics. Without it, the id is a DOM path such as `div:2/p:0`. |
| `decorative` | `data-cha-decorative` | Any element | Excludes the element from content rules. |
| `group` | `data-cha-group` | Any element | Sets `element.groupId`. |

`lintDom(root?, config?, opts?)` is `analyze(extractDeck(root, opts), config)`. `extractDeck(root?, opts?)` returns the `Presentation` without linting it. The entry also exports `analyze`, `applyFixes`, and `chaAttrs`.

How extraction works:

- Coordinates are relative to the slide root, in the slide's own CSS pixels. cha-cha undoes CSS transforms on each axis, so a 1920-wide slide scaled to fit a 1280-wide window still reads as 1920 wide.
- An element becomes an `image`, `vector`, `video`, or `table` by its tag (a `<canvas>` is an `image`). It becomes `text` when it holds its own text, an `image` when it has a `background-image`, and a `shape` when it paints a background color, border, or shadow. An unpainted element with `overflow: hidden` or `clip` becomes a `group`, because it still clips its children. Other elements that paint nothing are skipped unless they carry a `data-cha-*` attribute or match a `roles` selector.
- A text element measures only its own words, including inline children such as `<b>`. A nested block is its own element.
- `geometry.text-overflow` uses the DOM's own overflow result for block-level text, so those findings get confidence 1.
- cha-cha expects slide text to set `text-wrap: pretty`, or `balance` on headings. The extractor reads it as `style.textWrap`, and `typography.text-wrap` warns on text that wraps greedily. `white-space: nowrap` text is skipped.
- CSS rotation, from `transform` or `rotate`, carries onto the element and its descendants. Geometry rules skip rotated elements.
- A slide with a background image or gradient has no single background color, so text placed directly on it gets no contrast verdict.
- An `<img>` gets its natural size only with `object-fit: fill`. Other `object-fit` values keep the aspect ratio, so there is no distortion to report.
- Slides with zero size, such as `display: none` slides in a one-at-a-time viewer, are skipped. Render every slide to lint the whole deck.
- Wait for fonts and images to load before you lint. Text size changes when a web font arrives.

### Existing markup without `data-cha-*`

`ExtractOptions` maps markup that you can't or don't want to change:

```js
import { lintDom } from "cha-cha/browser";

const result = await lintDom(document, {}, {
  slideSelector: ".deck-slide",
  slideIdAttr: "data-id",
  archetypeAttr: "data-layout",
  archetypes: { "big-number": "hero-metric" },
  canvasWidth: 1920,
  roles: [
    [".deck-title", "title"],
    [".deck-footnote", "source"],
    [".deck-backdrop", "decoration"],
  ],
});
```

| Option | Default | Effect |
| --- | --- | --- |
| `slideSelector` | `[data-cha-slide]` | Selects slide roots. |
| `slideIdAttr` | `data-cha-slide` | Attribute that holds the slide id. |
| `archetypeAttr` | `data-cha-archetype` | Attribute that holds the archetype. |
| `archetypes` | none | Maps your markup's layout names to cha-cha archetypes. Unmapped values pass through as they are. |
| `roles` | none | `[selector, role]` pairs. The first match wins, and `data-cha-role` overrides it. A matched element is always extracted. |
| `canvasWidth` | The slide's layout width | The width that coordinates scale to. Set it when slides lay out at a different size than the design, for example with container units. |

[`examples/react-deck`](examples/react-deck) is a working Vite and React deck with planted defects. Its `e2e.mjs` lints it in headless Chromium and checks the findings.

## Rules

Kinds:

- `invariant`: the slide is broken. These rules default to `error` and can block. Config can't turn them off. Only an `approved` exception suppresses them.
- `design-contract`: the slide deviates from your `designSystem`. Without tokens, the run is `insufficient-data`.
- `heuristic`: a judgment call. These rules default to `warning`, except `layout.safe-margins`, which defaults to `suggestion` because it was right on only 2 of 20 findings on 164 real slides. Set it to `"warning"` to restore the old default.

| Rule | Kind | Default | What it catches | Default options |
| --- | --- | --- | --- | --- |
| `geometry.out-of-bounds` | invariant | error | Content extends past the canvas. An image or shape that touches two canvas edges is treated as a bleed and reported as a warning. | `tolerance: 1` |
| `geometry.clipping` | invariant | error | Content extends past a clipping ancestor and is cut off. Text without a fill or border is judged by its glyphs, not its box. | `tolerance: 1` |
| `geometry.text-overflow` | invariant | error | Text does not fit its box. Findings from an estimate below confidence 0.75 are warnings. | `tolerance: 1` |
| `geometry.overlap` | invariant | error | Content elements collide. Captions inside an image and members of one group are allowed. | `minArea: 100`, `minSide: 4`, `cardDepth: 8`, `epsilon: 1` |
| `geometry.distortion` | invariant | error | An image is stretched away from its intrinsic aspect ratio. | `tolerance: 0.02` |
| `color.text-contrast` | invariant | error | Insufficient foreground and background contrast, using WCAG ratios, against the layers under the text's glyphs. Opacity fades the text. Text over an image, a gradient, or a layer edge gets no verdict. | `normalText: 4.5`, `largeText: 3` |
| `typography.word-break` | invariant | error | A word is split across two lines with no hyphen, soft hyphen or line break at the split, such as "QUARTERL / Y". Only an adapter that sees rendered lines (the DOM extractor) can tell, so plain JSON decks get `insufficient-data`. | none |
| `geometry.near-alignment` | heuristic | warning | An element sits a few pixels off an alignment its neighbors share. Suggests a fix. Skips `navigation`, and doesn't relate nearby elements that sit in different painted panels. | `tolerance: 0.5`, `minOffset: 2`, `maxOffset: 8`, `proximity: 240` |
| `geometry.tangency` | heuristic | warning | Two visible edges almost touch. A gap that repeats is treated as a gutter. | `abut: 0.5`, `maxGap: 12`, `gutterTolerance: 1`, `minCrossOverlap: 0.25` |
| `layout.safe-margins` | heuristic | suggestion | Content is too close to the canvas edge. Text is judged by its glyphs. Skips `navigation` (footers and page numbers) and `manifesto` and `gallery` slides. | `horizontalRatio: 0.03`, `verticalRatio: 0.03` |
| `layout.group-spacing` | heuristic | warning | A group's members sit farther apart than the group sits from its neighbors. | `ratio: 1.2`, `minDifference: 8` |
| `typography.minimum-size` | heuristic | warning | Text is too small for its role and delivery. | `bodyPx: 28`, `secondaryPx: 24`, `captionPx: 18`, `sourcePx: 14` |
| `typography.text-wrap` | heuristic | warning | Text of two or more words wraps without `text-wrap: pretty` or `balance`, so lines break greedily and can leave a lone word on the last line. Skips `nowrap` text and `navigation`. Needs `style.textWrap`, which the DOM extractor reads, so plain JSON decks get `insufficient-data`. | `accept: ["pretty","balance"]`, `minWords: 2` |
| `typography.family-count` | heuristic | warning | Too many font families on one slide, or a family outside `designSystem.fontFamilies`. | `maxFamilies: 3` |
| `cognition.word-density` | heuristic | warning | More words than the archetype's budget. Skipped for `financial-table` and `appendix`. | `maxWords`: the archetype budget, 60 by default |
| `cognition.bullet-count` | heuristic | warning | A list has too many top-level bullets. | `maxBullets: 5` |
| `cognition.bullet-depth` | heuristic | warning | A list nests too deep. Skipped for `appendix`. | `maxDepth: 1` |
| `deck.layout-streak` | heuristic | warning | Several consecutive slides repeat the same layout. Deck scope. | `reviewAfter: 3`, `minIoU: 0.7`, `minSimilarity: 0.8` |
| `layout.spacing-system` | design-contract | warning | A gap between neighbors is not one of `designSystem.spacing`. | `tolerancePx: 2`, `maxGapPx: 200` |
| `typography.scale-adherence` | design-contract | warning | A font size is not on the `designSystem.typography` scale. | none |
| `deck.design-system-adherence` | design-contract | warning | A color or font family is outside `designSystem.colors` or `fontFamilies`. Deck scope. | `colorDistance: 6` |

Pixel options are on the 1920-wide reference scale. To print the rules from the code:

```sh
node -e 'import("./src/index.ts").then(({ allRules }) => allRules.forEach((r) => console.log(r.id, r.kind, r.defaultSeverity, JSON.stringify(r.defaultOptions ?? {}))))'
```

## Design principles

- **Precision over recall.** A false error costs more than a missed one, because a generator acts on every finding. When a rule can't be sure, it stays silent or lowers its confidence. For example, `geometry.overlap` skips text whose ink box is unknown. `geometry.near-alignment` stays silent when an element sits between two equally supported alignments. Only invariant errors with confidence 0.8 or more block.
- **Report missing data instead of guessing.** A rule that can't judge a slide records `not-applicable` or `insufficient-data` in `runs` instead of a finding. For example, `color.text-contrast` doesn't judge text over an image, and `layout.spacing-system` needs `designSystem.spacing`.
- **Trust the renderer over estimates.** Observed overflow beats measured text size, which beats a font-metric estimate. Text-fit and overlap findings record their basis in `evidence`.
- **Deterministic.** The same deck and config give the same diagnostics, in the same order. A rule that throws is recorded as `execution-error`, and the other rules still run.

## Development

```sh
npm install
npm run check                   # typecheck and tests
npm test                        # tests only
npm run bench                   # benchmark, 30 runs per case; add -- --quick for 5
cd examples/react-deck && npm install && npm run e2e   # browser e2e in headless Chromium
```

Measured speed, from [`bench/RESULTS.md`](bench/RESULTS.md). It uses synthetic 1920×1080 decks of 100 slides. Each number is the median over several 30-run benchmarks on an Apple M4 Pro with Node 24.22.3, at commit `07397d1`.

| Case | Median |
| --- | --- |
| Full analysis, 30 elements per slide | 0.30 ms per slide |
| `analyzeSlide`, one slide of 30 elements | 2.9 ms |
| Full analysis, 80 elements per slide | 1.27 ms per slide |
| `applyFixes`, 30 slides with one fix each | 97 ms |

Every `analyze` validates the whole deck first, so `analyzeSlide` and `applyFixes` pay for the deck's size as well as their slides. `bench/RESULTS.md` breaks down where the time goes.

## License

MIT. See [LICENSE](LICENSE).
