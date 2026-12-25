export type SelectionMode = 
  | 'zero' 
  | 'text-frame' 
  | 'text-edit' 
  | 'image-frame' 
  | 'multi';

export type ViewMode = 'canvas' | 'story' | 'split';

export interface DocumentSettings {
  title: string;
  /** Author name; written to the document metadata on save. */
  author?: string;
  /** Real book cover image (data URL or asset path) shown on the shelf and preserved in document metadata. */
  coverImage?: string;
  /** Optional subtitle stamped beneath the book title on the bound shelf cover. */
  coverSubtitle?: string;
  /** Binding leather/cloth style preset ('auto' picks deterministically from the curated Torah palette). */
  coverBinding?: 'auto' | 'burgundy' | 'navy' | 'mahogany' | 'obsidian' | 'olive';
  pageSize: '17x24' | 'A4' | 'B5' | 'Crown' | '15x21' | '12x17' | 'A5' | 'Custom';
  pageWidthMm: number;
  pageHeightMm: number;
  marginTopMm: number;
  marginBottomMm: number;
  marginInsideMm: number; // Inside spine margin in Hebrew RTL
  marginOutsideMm: number;
  columns: number;
  columnGapMm: number;
  columnDistribution?: 'balanced' | 'sequential';
  drawColumnRule?: boolean;
  /** Hebrew/RTL binding on the right edge (swaps odd/even inner/outer margins). */
  bindingRight?: boolean;
  /** Vertical gap (pt) above footnote band. */
  footnoteGapPt?: number;
  /** Extra vertical gap (pt) between footnote paragraphs. */
  footnoteParaGapPt?: number;
  /** Relative width (%) of the footnote separator line (5..100). */
  footnoteSeparatorPct?: number;
  /** Optional ornament id centered on the footnote separator line. */
  footnoteSeparatorOrnament?: string;
  /** User-approved preflight waivers. */
  preflightWaivers?: { code: string; reason?: string }[];
  /** Sacred-text proofreading (Divine Names check, spellcheck off by default). */
  sacredProofEnabled?: boolean;
  /** Whether running headers are displayed at the top of pages. */
  runningHeaderEnabled?: boolean;
  runningHeader?: {
    rectoRule: 'Static' | 'DocumentTitle' | 'CurrentSectionTitle' | 'FirstMarkerOnPage' | 'LastMarkerOnPage' | 'FirstAndLastMarkerRange';
    versoRule: 'Static' | 'DocumentTitle' | 'CurrentSectionTitle' | 'FirstMarkerOnPage' | 'LastMarkerOnPage' | 'FirstAndLastMarkerRange';
    rectoStatic?: string;
    versoStatic?: string;
    rectoFolio?: 'OuterMargin' | 'InnerSpine' | 'Centered' | 'Omit';
    versoFolio?: 'OuterMargin' | 'InnerSpine' | 'Centered' | 'Omit';
    suppressFirstPage?: boolean;
    separator?: string;
  };
  baselineGridPt: number;
  baselineOffsetPt: number;
  gematriaFormat: 'standard' | 'with-geresh' | 'talmudic';
  preflightStatus: 'clean' | 'warning' | 'error';
  pageNumbering?: PageNumberingSettings;
  templateType?: string;
  customTemplateId?: string;
  customTemplateName?: string;
  justification?: HebrewJustificationSettings;
  sidenoteMarginSide?: 'outer' | 'spine' | 'right' | 'left';
  opticalMarginEnabled?: boolean;
  masoreticTypography?: boolean;
  masoreticOptions?: {
    contextualAlternates: boolean;
    rareCantillation: boolean;
    poeticAccentsEmet: boolean;
    invertedNun: boolean;
  };
  normalizeNiqqud?: boolean;
  hyphenationPolicy?: 'off' | 'maqaf' | 'morphological';
  lastLineMinWidthRatio?: number;
  lastLineMinWords?: number;
  trackChangesEnabled?: boolean;
  trackChangesView?: 'Final' | 'Markup' | 'Original';
  useCoPaginationEngine?: boolean;
  glyphExactRendering?: boolean;
  cleanupOptions?: Record<string, unknown>;
}

export type PageNumberingMethod =
  | 'none'
  | 'hebrew-gematria'
  | 'hebrew-plain'
  | 'arabic'
  | 'gemara-daf-amud'
  | 'roman-upper'
  | 'roman-lower';

export type PageNumberingPlacement =
  | 'bottom-center'
  | 'bottom-outer'
  | 'top-center'
  | 'top-outer';

export type PageNumberOrnamentId =
  | 'none'
  | 'folio_cartouche'
  | 'folio_scroll'
  | 'folio_circle'
  | 'folio_ring'
  | 'folio_diamond'
  | 'folio_octagon'
  | 'folio_shield'
  | 'folio_brackets'
  | 'folio_crown'
  | 'folio_star'
  | 'folio_laurel'
  | 'crown_torah'
  | 'menorah_divider'
  | 'floral_parasha'
  | 'star_tailpiece';

export interface PageNumberingSettings {
  enabled: boolean;
  method: PageNumberingMethod;
  placement: PageNumberingPlacement;
  startNumber: number;
  fontFamily: string;
  fontSizePt: number;
  color?: string;
  prefix?: string;
  suffix?: string;
  ornamentId: PageNumberOrnamentId;
  ornamentEmbedNumber: boolean;
  ornamentWidthPt?: number;
  ornamentHeightPt?: number;
  suppressOnBlankPages?: boolean;
}

export function createDefaultPageNumbering(fontFamily = 'Frank Ruhl Libre'): PageNumberingSettings {
  return {
    enabled: true,
    method: 'hebrew-gematria',
    placement: 'bottom-center',
    startNumber: 1,
    fontFamily,
    fontSizePt: 10,
    ornamentId: 'none',
    ornamentEmbedNumber: false,
    suppressOnBlankPages: true
  };
}

export interface FrameGeometry {
  id: string;
  xMm: number;
  yMm: number;
  widthMm: number;
  heightMm: number;
  rotationDeg: number;
  isLocked?: boolean;
}

export interface TextFrameData extends FrameGeometry {
  flowId: 'gemara' | 'rashi' | 'tosafot' | 'notes';
  columns: number;
  columnGapMm: number;
  insetTopMm: number;
  insetBottomMm: number;
  insetRightMm: number;
  insetLeftMm: number;
  verticalAlign: 'top' | 'center' | 'bottom' | 'justify';
  nextFrameId?: string;
  text: string;
  polygonVertices?: PolygonVertex[];
  exclusions?: ExclusionZoneData[];
  isLShaped?: boolean;
}

export interface PolygonVertex {
  xMm: number;
  yMm: number;
}

export interface ExclusionZoneData {
  id: string;
  xMm: number;
  yMm: number;
  widthMm: number;
  heightMm: number;
  standoffMm: number;
}

export interface DropCapSettings {
  enabled: boolean;
  lines: number;
  charactersCount: number;
  wholeWord: boolean;
  fontFamily?: string;
  fontWeight: number;
  marginPt: number;
  fontSizePt?: number;
}

export interface HebrewJustificationSettings {
  tier1WordSpacingMin: number; // e.g. 80%
  tier1WordSpacingMax: number; // e.g. 130%
  tier2OheltaremEnabled: boolean;
  tier2OheltaremMaxStretch: number; // e.g. 120%
  tier2OheltaremLetters: string[]; // ['א', 'ה', 'ל', 'ת', 'ר', 'ם']
  tier3MicroTrackingRange: number; // ±2%
  tier2MaxStretchPercent?: number;
  tier3MicroTrackingMax?: number;
  tier2Letters?: string[];
}

export interface TypographySettings {
  fontFamily: string;
  fontSizePt: number;
  /** CSS weight, as ParagraphStyle.font_weight in the engine (400 regular, 700 bold). */
  fontWeight: number;
  lineHeightPt: number;
  paragraphSpacingPt: number;
  firstLineIndentMm: number;
  alignment: 'right' | 'center' | 'left' | 'justify' | 'justify-all' | 'goblet';
  styleTokenId: string;
  styleTokenName: string;
  isOverride: boolean;
  justification: HebrewJustificationSettings;
  knuthPlassEnabled: boolean;
  normalizeNiqqud: boolean;
  shieldDivineNames: boolean;
  columnSpan?: 'SingleColumn' | 'SpanAllColumns';
  keepLinesTogether: number; // Orphans/widows minimum lines
  dropCap?: DropCapSettings;
  centerLastLine?: boolean;
  hangFirstWordLines?: number;
  /** Which paragraphs an opening word applies to when no paragraph is selected. */
  openerScope?: 'sections' | 'all';
  breakBefore?: 'Auto' | 'Page' | 'OddPage' | 'EvenPage';
  mayEndColumn?: boolean;
  trackingEm?: number;
  kerning?: boolean;
  direction?: 'RTL' | 'LTR';
}

export interface MultiFlowItem {
  id: 'gemara' | 'rashi' | 'tosafot' | 'notes' | string;
  name: string;
  color: string;
  role: string;
  wordCount: number;
  isActive: boolean;
  layoutPlacement?: 'split-edges' | 'bottom' | 'margin-outer' | 'free';
}

export interface MultiFlowAnchorLink {
  anchorId: string;
  primaryFlowId: string;
  primaryNodeId: string;
  commentaryFlowId: string;
  commentaryNodeId: string;
  label?: string;
  cascadedPage?: number;
}

export type FootnoteNumberingStyle = 'HebrewGematria' | 'ArabicNumerals' | 'Symbols' | 'Unnumbered';

export interface FootnoteApparatusConfigData {
  id: string;
  name: string;
  numbering_style: FootnoteNumberingStyle;
  columns: number;
  column_gap_pt: number;
  max_height_ratio: number;
  draw_separator_rule: boolean;
  separator_length_ratio?: number;
  font_family?: string;
  font_size_pt?: number;
  line_height_pt?: number;
  placement?: 'FootOfPage' | 'EndOfSection' | 'EndOfBook';
}

export interface GrepRuleData {
  id: string;
  name: string;
  pattern: string;
  target_style_id?: string;
  format: {
    character_style_id?: string;
    font_family?: string;
    font_size_pt?: number;
    font_scale?: number;
    font_weight?: number;
    italic?: boolean;
    underline?: boolean;
    tracking_em?: number;
    color?: {
      DeviceCmyk?: { c: number; m: number; y: number; k: number };
      Rgb?: { r: number; g: number; b: number };
    };
  };
  enabled: boolean;
  scope_flow_id?: string;
}

export interface HeightBalanceSettings {
  enabled: boolean;
  maxLineExpansionMm: number;
  maxParagraphExpansionMm: number;
  minLinesForBalance: number;
  targetMode: 'tallest-column' | 'page-bottom' | 'average';
}

export interface MultiFlowSpreadStatus {
  spreadIndex: number;
  columnsCount: number;
  isBalanced: boolean;
  bottomBaselineMm: number;
  activeFlows: string[];
}

export interface StyleToken {
  id: string;
  name: string;
  fontFamily: string;
  fontSizePt: number;
  /** CSS weight, as ParagraphStyle.font_weight in the engine (400 regular, 700 bold). */
  fontWeight: number;
  flowId: string;
  lineHeightPt?: number;
  spaceBeforePt?: number;
  spaceAfterPt?: number;
  firstLineIndentPt?: number;
  alignment?: 'Justified' | 'Right' | 'Center' | 'Left';
  color?: string;
  keepWithNext?: boolean;
  isCustom?: boolean;
}

export interface PageThumbnailItem {
  pageIndex: number;
  gematria: string;
  label: string;
  // Right-hand page of its spread. In an RTL-bound book the right page is the verso
  // (ע"ב); use isRightHandPage()/isRectoPage() from components/SpreadCanvas to derive it.
  isSpreadRight: boolean;
  /** Rendered page body and size, used to draw a real miniature of the page. Absent: a generic sheet is drawn. */
  htmlContent?: string;
  widthPt?: number;
  heightPt?: number;
}

export type {
  HierarchyLevelJson,
  GematriaPunctuationJson,
  NumberingScopeJson,
  NumberingSchemeJson,
  DocumentHierarchyNodeJson,
  DocumentOutlineJson,
  LevelNumberingRuleJson,
  OutlineNumberingConfigJson
} from './engine/documentBridge.js';
