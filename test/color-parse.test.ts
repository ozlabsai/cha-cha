import { test } from "node:test";
import assert from "node:assert/strict";
import { parseColor } from "../src/color.ts";

const near = (s: string, rgba: number[]) => {
  const got = parseColor(s);
  assert.ok(got, `${s} parsed`);
  got.forEach((v, i) => assert.ok(Math.abs(v - rgba[i]) <= (i < 3 ? 1 : 0.001), `${s}: got ${got}, want ${rgba}`));
};

test("parseColor: oklab() endpoints, mid grey, percentage L and alpha", () => {
  near("oklab(1 0 0)", [255, 255, 255, 1]);
  near("oklab(0 0 0)", [0, 0, 0, 1]);
  near("oklab(0.5 0 0)", [99.1, 99.1, 99.1, 1]); // L³ = 0.125 linear → sRGB 0.3885
  near("oklab(50% 0 0 / 0.5)", [99.1, 99.1, 99.1, 0.5]);
  near("oklab(0.627955 0.224863 0.125846)", [255, 0, 0, 1]); // sRGB red
});

test("parseColor: oklch() matches oklab and reference values", () => {
  near("oklch(0.627955 0.257683 29.2339)", [255, 0, 0, 1]);
  near("oklch(40.101% 0.12332 21.555)", [125.1, 35.4, 40.5, 1]); // CSS Color 4 example
  near("oklch(0.7 0.1 200deg / 25%)", parseColor("oklab(0.7 -0.0940 -0.0342)")!.slice(0, 3).concat(0.25));
});

test("parseColor: out-of-gamut oklab clamps, junk is rejected", () => {
  near("oklab(0.9 0.4 0.4)", [255, parseColor("oklab(0.9 0.4 0.4)")![1], 0, 1]);
  assert.equal(parseColor("oklab(0.5 0)"), null);
  assert.equal(parseColor("lab(50 0 0)"), null);
});
