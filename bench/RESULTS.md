# cha-cha deterministic linter: benchmark results

`npm run bench` (`node bench/bench.ts`, `--quick` for 5 runs). The numbers are medians of 30 runs after 5 warmup runs.
Machine: Apple M4 Pro, 48 GB, macOS (Darwin 25.5), Node v24.22.3. Commit base: d1bb02e.

Decks are seeded and synthetic: 1920×1080 slides with a title, subtitle and source footer, a grid of grouped cards
(group, filled shape, heading text, body text sized to fit), plus thumbnail images. A clean deck produces about 3 findings
per slide (word budget, one footer in the margin, one thumbnail near-miss), so the cost of building diagnostics is realistic.

## Verdict against the spec

| target | headline case (100 slides × 30 elements) | result |
| --- | --- | --- |
| < 500 ms per slide, full deterministic analysis | **0.92 ms/slide** (92 ms for the deck, p95 99 ms) | met, ~540× headroom |
| < 200 ms, incremental check of one slide | **1.98 ms** (`analyzeSlide`, p95 2.3 ms) | met, ~100× headroom |
| dense case, 80 elements per slide | 14.9 ms/slide full, 18.5 ms incremental | met, but cubic growth (below) |

## Full deck and incremental (100 slides)

| elements/slide | analyze deck median ms | p95 | **ms/slide** | analyzeSlide median ms | p95 | normalize ms | structuredClone ms |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 10 | 12.9 | 15.6 | **0.13** | 0.56 | 0.72 | 0.14 | 1.29 |
| 30 | 92.4 | 98.9 | **0.92** | 1.98 | 2.28 | 0.44 | 3.47 |
| 80 | 1494 | 1622 | **14.9** | 18.5 | 19.2 | 1.17 | 9.64 |

## Per-rule cost (ms per slide; each rule alone via `analyze(deck, {}, [rule])`, no-rule baseline subtracted)

| rule | 10 el | 30 el | 80 el | share @30 | growth 10→80 |
| --- | --- | --- | --- | --- | --- |
| (engine + normalize, no rules) | 0.00 | 0.00 | 0.01 |  |  |
| geometry.overlap | 0.03 | 0.34 | 6.21 | 38% | 209× |
| layout.group-spacing | 0.01 | 0.27 | 5.91 | 30% | 669× |
| geometry.near-alignment | 0.02 | 0.13 | 1.24 | 14% | 73× |
| geometry.tangency | 0.01 | 0.05 | 1.25 | 6% | 190× |
| geometry.clipping | 0.00 | 0.02 | 0.13 | 2% | - |
| color.text-contrast | 0.01 | 0.02 | 0.07 | 2% | 13× |
| layout.spacing-system | 0.00 | 0.02 | 0.08 | 2% | - |
| geometry.text-overflow | 0.01 | 0.01 | 0.02 | 2% | 2× |
| all 11 other rules | ≤ 0.01 each | ≤ 0.01 each | ≤ 0.01 each | ≤ 1% each | - |

## applyFixes, safety "safe" (one near-alignment defect per slide, 30 elements)

| deck | median ms | p95 | fixes applied / rejected | ms per fix |
| --- | --- | --- | --- | --- |
| 10 slides | 108 | 112 | 10 / 0 | 10.8 |
| 30 slides | 910 | 1100 | 30 / 0 | 30.3 |
| 100 slides (one run, not in bench) | 10 038 | | 100 / 0 | 100 |

## What limits each number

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

## Recommended fixes (the lead assigns; this task changed no rules or engine code)

1. **Cache the id→element Map per slide in `ancestors`** (3 lines in `src/geometry.ts`, using a `WeakMap` keyed on `slide.elements`).
   I tried it in a scratch copy and ran `--quick`: 30 elements went from 0.92 to **0.32 ms/slide** (2.9×), and 80 elements from 14.9 to
   **1.25 ms/slide** (12×). The pairwise rules drop back to O(n²): overlap grows 14× and group-spacing 37× from 10 to 80 elements.
   This is not required to meet the targets. It removes the cubic term before denser decks or DOM-extracted slides with
   deep nesting arrive.
2. **In `applyFixes`, re-analyze only the slides the fix touches:** `analyze(p, { ...config, slides: opSlideIds })`, and
   compare problems on those slides only. Deck rules still see the whole deck, because the engine filters by slide only after `check`. That makes
   each fix O(1 slide), so a 100-slide fix pass drops from about 10 s to about 0.2 s.
