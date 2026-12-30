# cha-cha deterministic linter: benchmark results

`npm run bench` (`node bench/bench.ts`, `--quick` for 5 runs). Each run reports medians of 30 runs after 5 warmup runs.
Machine: Apple M4 Pro (14 cores), 48 GB, macOS (Darwin 25.5), Node v24.22.3. Commit: 07397d1 (V2 review fixes, then
the `normalize` fix below), against the previous results at cbb529c.

The machine was shared with other jobs during this run (load average 15 to 41), so a single run moved by up to 50%.
The numbers below are therefore the median, and the range, across interleaved runs: each round ran cbb529c from a
second worktree, then 07397d1, so both saw the same load. `applyFixes`, `analyzeSlide` and `normalize` were also
measured in CPU time (`process.cpuUsage`), which contention doesn't inflate; those runs agree within ±5% per side.

Decks are seeded and synthetic: 1920×1080 slides with a title, subtitle and source footer, a grid of grouped cards
(group, filled shape, heading text, body text sized to fit), plus thumbnail images. A clean deck produces about 3 findings
per slide (word budget, one footer in the margin, one thumbnail near-miss), so the cost of building diagnostics is realistic.

## Verdict against the spec (07397d1)

| target | headline case (100 slides × 30 elements) | result |
| --- | --- | --- |
| < 500 ms per slide, full deterministic analysis | **0.30 ms/slide** (range 0.26–0.52 over 5 runs) | met, ~1600× headroom |
| < 200 ms, incremental check of one slide | **2.9 ms** (`analyzeSlide`, range 2.4–3.6) | met, ~70× headroom |
| dense case, 80 elements per slide | 1.27 ms/slide full, 9.0 ms incremental | met |

## V2 changes: cbb529c → 07397d1

Wall-clock medians over interleaved runs (cbb529c: 7 runs, 07397d1: 5), then CPU-time medians (4 rounds each, 15 to 60
calls per round).

| case | cbb529c | 07397d1 | change | cause |
| --- | --- | --- | --- | --- |
| full analysis, 30 el/slide | 0.36 ms/slide | 0.30 ms/slide | none (inside the spread) | |
| full analysis, 80 el/slide | 1.38 ms/slide | 1.27 ms/slide | none | |
| `normalize`, 100 slides × 30 el | 0.51 ms | 1.52 ms | **+200%** | strict input validation (V2e, V2f) |
| `analyzeSlide`, 30 el | 1.66 ms | 2.90 ms | **+75%** | `normalize` of the whole deck: +1.0 of +1.24 ms |
| `applyFixes`, 30 slides | 54 ms | 97 ms (range 69–126) | **+78%** | `normalize` in each of ~62 analyses |
| CPU: `normalize`, 100 × 30 | 0.47 ms | 1.63 ms | +250% | |
| CPU: `analyzeSlide`, 30 el | 2.2 ms | 3.7 ms | +65% | |
| CPU: `applyFixes`, 30 slides | 83 ms | 125 ms | +50% | |

**Why `normalize` costs 3× more.** V2 made it check every optional field's shape and finiteness and name the bad field
(`slides[0].elements[2].style.fontSize must be …`), instead of checking only ids and bounds. That is a walk over every
field of every element, building a path string per checked field. It runs on every `analyze`, over the whole deck, even
when only one slide is selected. Before 07397d1 it cost 6× the old `normalize` (2.7 ms): a CPU profile of `analyzeSlide`
put 42% of self time in `obj()`'s closure (`src/normalize.ts`), which rebuilt `Object.entries(fields)` for every object
it checked. 07397d1 builds that list once per shape, which halved it (2.7 → 1.5 ms) and took `analyzeSlide` from 4.4 to 2.9 ms.

**Where `applyFixes`' +42 ms CPU goes.** A CPU profile of 20 calls on each commit, self time per call: `src/normalize.ts`
13.7 → 36.8 ms (+23), the rules and geometry helpers +5 together (the V2 contrast backdrop and ink-box work, spread
thinly), the rest under 1 ms each. Fixes applied and rejected are unchanged (30 / 0). Each fix analyzes its slides twice,
before (V2b: act on the finding's current fix) and after, and each analysis normalizes the whole deck, so `normalize`
dominates.

**Ceiling and next step.** Both regressions are bounded: `normalize` is linear in elements, and the targets keep 70× or
more headroom. If incremental latency matters later, the next step is to normalize once per `applyFixes` pass and
skip it on the internal re-analyses, which are trusted input. Building path strings only on failure would cut the rest.

## Full deck and incremental (100 slides), one run of 07397d1

| elements/slide | analyze deck median ms | p95 | **ms/slide** | analyzeSlide median ms | p95 | normalize ms | structuredClone ms |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 10 (actual 10) | 12.9 | 21.2 | **0.13** | 1.28 | 4.34 | 0.59 | 1.47 |
| 30 (actual 30) | 34.5 | 38.4 | **0.35** | 3.10 | 4.13 | 1.52 | 5.23 |
| 80 (actual 80) | 136 | 181 | **1.36** | 8.96 | 10.6 | 4.28 | 11.0 |

## Per-rule cost (ms per slide; each rule alone via `analyze(deck, {}, [rule])`, no-rule baseline subtracted), same run

Under this load, values at or below 0.02 ms are noise.

| rule | 10 el | 30 el | 80 el | share @30 | growth 10→80 |
| --- | --- | --- | --- | --- | --- |
| (engine + normalize, no rules) | 0.00 | 0.01 | 0.04 |  |  |
| geometry.near-alignment | 0.02 | 0.09 | 0.51 | 24% | 26× |
| layout.group-spacing | 0.01 | 0.05 | 0.31 | 13% | 60× |
| color.text-contrast | 0.01 | 0.03 | 0.14 | 9% | 23× |
| geometry.text-overflow | 0.02 | 0.03 | 0.05 | 8% | 2× |
| geometry.overlap | 0.01 | 0.03 | 0.13 | 8% | 9× |
| layout.spacing-system | 0.00 | 0.02 | 0.13 | 6% | - |
| geometry.distortion | 0.00 | 0.02 | 0.02 | 5% | - |
| layout.safe-margins | 0.00 | 0.02 | 0.04 | 5% | - |
| typography.minimum-size | 0.00 | 0.01 | 0.02 | 3% | - |
| geometry.out-of-bounds | 0.00 | 0.01 | 0.02 | 3% | - |
| geometry.tangency | 0.00 | 0.01 | 0.03 | 2% | - |
| deck.layout-streak | 0.00 | 0.01 | 0.02 | 2% | - |
| geometry.clipping | 0.00 | 0.01 | 0.03 | 2% | - |
| cognition.word-density | 0.00 | 0.01 | 0.02 | 2% | - |
| typography.scale-adherence | 0.00 | 0.01 | 0.02 | 2% | - |
| deck.design-system-adherence | 0.00 | 0.01 | 0.02 | 2% | - |
| cognition.bullet-count | 0.00 | 0.01 | 0.03 | 1% | - |
| cognition.bullet-depth | 0.00 | 0.00 | 0.02 | 1% | - |
| typography.family-count | 0.00 | 0.00 | 0.01 | 1% | - |

## applyFixes, safety "safe" (one near-alignment defect per slide, 30 elements), same run

| deck | median ms | p95 | fixes applied | rejected | ms/fix |
| --- | --- | --- | --- | --- | --- |
| 10 slides × 30 el | 24.1 | 25.7 | 10 | 0 | 2.41 |
| 30 slides × 30 el | 97.1 | 113 | 30 | 0 | 3.24 |

# History

## Before/after the P1 fixes (same machine, full 30-run bench)

| case | before (030fe84) | after (cbb529c) | speedup |
| --- | --- | --- | --- |
| full analysis, 30 el/slide | 0.98 ms/slide | **0.35 ms/slide** | 2.8× |
| full analysis, 80 el/slide | 15.0 ms/slide | **1.25 ms/slide** | 12× |
| `analyzeSlide`, 80 el | 19.0 ms | **4.69 ms** | 4× |
| `applyFixes`, 30 slides × 30 el | 1171 ms (39 ms/fix) | **50.3 ms (1.7 ms/fix)** | 23× |

`53b5cff` caches the id→element map in `ancestors` (cubic → quadratic). `cbb529c` makes `applyFixes` validate each fix
against the slides it touches instead of the whole deck. Fixes applied/rejected are unchanged (30 / 0).

## What limits each number (analysis of the first run at d1bb02e; fixes 1 and 2 below have since landed)

**Full analysis: `ancestors()` dominates.** A CPU profile of the 80-element deck shows 67% of self time inside
`ancestors` (`src/geometry.ts:63`). It builds `new Map(slide.elements…)` on every call, which costs O(n). The pairwise rules call it
through `lineage()` once per pair, which turns O(n²) loops into O(n³):
- `geometry.overlap` calls `lineage` for each pair of overlap-eligible items (`src/rules/geometry.ts:183`).
- `layout.group-spacing` calls `ancestors(m)` for each member × outsider pair in every group (`src/rules/layout.ts:103`), which is groups × n × members × n.
- `geometry.tangency` calls `lineage` for each pair of painted or visual elements (`src/rules/geometry.ts:222`).
- `geometry.near-alignment` calls `lineage` inside `relation()` for each candidate cluster member.

The growth column agrees. 8× more elements cost group-spacing 669×, which is cubic (8³ = 512). Overlap and tangency grow
about n^2.5, because the class-pair filter skips most pairs before `lineage` runs. The rules without pairwise work grow linearly or less.
At 30 elements no rule is above 50%: overlap (38%) and group-spacing (30%) together make up about 70% of the time.

**Incremental: fixed overhead, not rules.** `analyzeSlide` (1.98 ms) costs about 2× one slide's share of a full run. It still
normalizes the whole deck (0.44 ms) and runs both deck rules over every slide, then filters their findings to the selected slide.
At 30 elements that overhead is about 1 ms, and the slide's own rules take the rest.

**applyFixes: quadratic in deck size.** Each fix it tries triggers a full `analyze` of the whole deck (`src/fix.ts:51`, already
marked `ponytail:`). So the cost is fixes × slides × per-slide cost: 10 slides take 0.1 s, 30 take 0.9 s and 100 take 10 s. The spec gives no target
for fixes, but this is the only path that grows with deck size squared.

**Ruled out:**
- JIT warmup: 5 warmup runs are excluded, and p95 is within about 10% of the median.
- `normalize`: 0.44 ms for the whole 100-slide deck, under 0.5% of `analyze`.
- `structuredClone`: it runs only in `applyFixes`, once per call (3.5 ms of 910 ms).
- The engine itself: with no rules it costs ≤ 0.01 ms/slide.
- Garbage collection: 2% of the profile.

## Recommended fixes (both landed in P1: 1 = 53b5cff, 2 = cbb529c)

1. **Cache the id→element Map per slide in `ancestors`** (3 lines in `src/geometry.ts`, using a `WeakMap` keyed on `slide.elements`).
   I tried it in a scratch copy and ran `--quick`: 30 elements went from 0.92 to **0.32 ms/slide** (2.9×), and 80 elements from 14.9 to
   **1.25 ms/slide** (12×). The pairwise rules drop back to O(n²): overlap grows 14× and group-spacing 37× from 10 to 80 elements.
   This is not required to meet the targets. It removes the cubic term before denser decks or DOM-extracted slides with
   deep nesting arrive.
2. **In `applyFixes`, re-analyze only the slides the fix touches:** `analyze(p, { ...config, slides: opSlideIds })`, and
   compare problems on those slides only. Deck rules still see the whole deck, because the engine filters by slide only after `check`. That makes
   each fix O(1 slide), so a 100-slide fix pass drops from about 10 s to about 0.2 s.
