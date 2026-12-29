import type { Archetype, SemanticRole } from "../types.ts";
import { CHA } from "./extract.ts";

export interface ChaIntent {
  slide?: string;
  archetype?: Archetype;
  role?: SemanticRole;
  id?: string;
  decorative?: boolean;
  group?: string;
}

/** data-cha-* props to spread onto JSX: `<h1 {...chaAttrs({ role: "title" })}>`. */
export const chaAttrs = (intent: ChaIntent): Record<string, string> =>
  Object.fromEntries(Object.entries(intent).flatMap(([k, v]) =>
    v === undefined || v === false ? [] : [[CHA[k as keyof ChaIntent], String(v)]]));
