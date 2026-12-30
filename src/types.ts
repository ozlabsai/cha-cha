// Normalized presentation model + rule/diagnostic contracts (spec §6, §8.1, §9.1, §11).

export type Severity = "error" | "warning" | "suggestion" | "info";
export type RuleKind = "invariant" | "design-contract" | "heuristic" | "aesthetic";
export type RuleScope = "element" | "group" | "slide" | "sequence" | "deck";
export type Detection = "deterministic" | "visual" | "semantic" | "hybrid";
export type RuleState = "pass" | "fail" | "not-applicable" | "insufficient-data" | "suppressed" | "execution-error";

export type Delivery = "live-stage" | "screen-share" | "self-read" | "print" | "digital";

export type Archetype =
  | "cover" | "manifesto" | "section-divider" | "hero-metric" | "standard-content"
  | "comparison" | "process" | "architecture" | "data-visualization" | "timeline"
  | "team" | "gallery" | "financial-table" | "appendix";

export type ElementType =
  | "text" | "shape" | "image" | "icon" | "line" | "connector" | "chart"
  | "table" | "diagram" | "video" | "group" | "vector";

export type SemanticRole =
  | "headline" | "display" | "title" | "subtitle" | "body" | "secondary-body" | "caption" | "source"
  | "primary-metric" | "supporting-metric" | "annotation" | "navigation" | "decoration" | "illustration";

export interface Box { x: number; y: number; width: number; height: number }

export interface ElementStyle {
  fontFamily?: string;
  fontSize?: number;        // px
  fontWeight?: number;
  lineHeight?: number;      // multiplier of fontSize
  letterSpacing?: number;
  color?: string;           // text color
  fill?: string;            // background fill of shape/text box
  opacity?: number;
  clip?: boolean;           // element clips its children (overflow hidden / mask)
  radius?: number;
  textAlign?: "left" | "center" | "right" | "justify";
  verticalAlign?: "top" | "middle" | "bottom";
  /** CSS line breaking: `text-wrap-style`, or `nowrap` when the text never wraps. Absent: not observed. */
  textWrap?: "wrap" | "nowrap" | "balance" | "pretty" | "stable";
  /** Inner text inset (px). Adapters fold PPTX insets / CSS padding in here. */
  padding?: number | { top: number; right: number; bottom: number; left: number };
  stroke?: string;
  autoShrink?: boolean;
}

export interface Paragraph { text: string; level?: number; bullet?: boolean }

export interface ElementContent {
  text?: string;
  paragraphs?: Paragraph[];
  /** Rendered text metrics from an adapter that can measure (HTML/PPTX). Trusted over estimates. */
  measured?: { width: number; height: number };
  /** Adapter-observed overflow (e.g. DOM scrollHeight > clientHeight). Trusted over estimates. */
  overflow?: boolean;
  /**
   * Words the renderer split across two lines with no hyphen, soft hyphen or line break at the split
   * (e.g. "QUARTERL / Y"). `word.slice(0, at)` is the part left on the first line. Absent: not measured.
   */
  brokenWords?: { word: string; at: number }[];
  /** Intrinsic pixel size of a raster/vector asset. */
  intrinsic?: { width: number; height: number };
  src?: string;
}

export interface Element {
  id: string;
  type: ElementType;
  role?: SemanticRole;
  bounds: Box;
  zIndex: number;
  style: ElementStyle;
  content?: ElementContent;
  parentId?: string;
  groupId?: string;
  visible: boolean;
  /** Author-locked: fixes must never move or resize it (spec §8.1). */
  locked?: boolean;
  decorative?: boolean;
  rotation?: number;        // degrees; v0 rules skip rotated elements
  metadata?: Record<string, unknown>;
}

export interface SlideContext {
  archetype?: Archetype;
  intent?: string;
  primaryMessage?: string;
  primaryElementIds?: string[];
}

export interface Slide {
  id: string;
  index: number;
  width: number;
  height: number;
  background?: { color?: string; image?: string };
  elements: Element[];
  context?: SlideContext;
  notes?: string;
}

export interface TypographyToken { name: string; role?: SemanticRole; fontFamily?: string; fontSize?: number; fontWeight?: number }

export interface DesignSystem {
  colors?: string[];
  typography?: TypographyToken[];
  fontFamilies?: string[];
  spacing?: number[];
  radii?: number[];
  strictness?: "strict" | "flexible" | "exploratory";
}

export interface PresentationContext {
  purpose?: string;
  delivery?: Delivery;
  audience?: string;
  locale?: string;
  readingDirection?: "ltr" | "rtl";
}

export interface Presentation {
  id: string;
  context?: PresentationContext;
  designSystem?: DesignSystem;
  slides: Slide[];
}

// ---------- configuration (spec §10) ----------

export type RuleSetting = Severity | "off" | [Severity | "off", Record<string, unknown>?];

export interface RuleException {
  rule: string;                 // rule id or namespace prefix ("layout.*")
  target?: { slideId?: string; elementId?: string };
  reason: string;
  origin?: "author" | "ai";
  approved?: boolean;           // required to suppress invariants
}

export interface Config {
  context?: PresentationContext;
  designSystem?: DesignSystem;
  rules?: Record<string, RuleSetting>;
  overrides?: { archetype: Archetype; rules: Record<string, RuleSetting> }[];
  exceptions?: RuleException[];
  slides?: string[];            // restrict to these slide ids
}

// ---------- diagnostics (spec §11) ----------

export interface Evidence { type: string; observed?: unknown; expected?: unknown; details?: string }

export interface FixOperation {
  op: "move" | "resize" | "set-style";
  elementId: string;
  slideId: string;
  /** New values. For move/resize: partial Box; for set-style: partial ElementStyle. */
  to: Record<string, unknown>;
}

export interface FixSuggestion {
  description: string;
  safety: "safe" | "review" | "unsafe";
  operations: FixOperation[];
}

export interface Diagnostic {
  id: string;
  ruleId: string;
  severity: Severity;
  confidence: number;
  scope: RuleScope;
  location: { slideIds: string[]; elementIds?: string[]; bounds?: Box[] };
  message: string;
  explanation: string;
  evidence: Evidence[];
  suggestions: FixSuggestion[];
  status: "active" | "suppressed";
  suppressedBy?: RuleException;
}

/** What a rule returns per violation; the engine fills id/ruleId/severity/scope/status. */
export type Finding = Omit<Diagnostic, "id" | "ruleId" | "severity" | "scope" | "status" | "suggestions" | "suppressedBy">
  & { severity?: Severity; suggestions?: FixSuggestion[] };

// ---------- rules (spec §9.1) ----------

export interface RuleContext {
  presentation: Presentation;
  designSystem: DesignSystem;
  delivery: Delivery;
  /** Set for slide-scoped rules. */
  slide?: Slide;
  /** slide.width / 1920 — multiply reference-px thresholds by this. */
  scale: number;
  options: Record<string, unknown>;
}

export type RuleResult = Finding[] | "not-applicable" | "insufficient-data";

export interface Rule {
  id: string;
  description: string;
  kind: RuleKind;
  defaultSeverity: Severity;
  scope: "slide" | "deck";
  detection: Detection;
  defaultOptions?: Record<string, unknown>;
  excludedArchetypes?: Archetype[];
  check(ctx: RuleContext): RuleResult | Promise<RuleResult>;
}

export interface RuleRun { ruleId: string; slideId?: string; state: RuleState; error?: string }

export interface AnalysisResult {
  diagnostics: Diagnostic[];
  runs: RuleRun[];
  blockingIssues: Diagnostic[];
  technicallyValid: boolean;
  engineVersion: string;
}
