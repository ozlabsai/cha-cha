import type { Rule } from "../types.ts";
import { geometryRules } from "./geometry.ts";
import { layoutRules } from "./layout.ts";
import { typographyRules } from "./typography.ts";
import { colorRules } from "./color.ts";
import { cognitionRules } from "./cognition.ts";
import { deckRules } from "./deck.ts";

export const allRules: Rule[] = [
  ...geometryRules, ...layoutRules, ...typographyRules, ...colorRules, ...cognitionRules, ...deckRules,
];
