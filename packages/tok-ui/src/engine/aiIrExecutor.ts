/**
 * TypesetOK AI Action IR Snapshot Builder, Human-Readable Describer,
 * Screenshot Capture Helper, and Deterministic Action Executor.
 *
 * Bridges validated Rust IR actions (`AiIrOp[]`) directly onto live
 * `MultiFlowDocumentState` and host callbacks without arbitrary eval or raw JSON mutation.
 */

import type { AiIrOp } from '../platform/hostBridge.js';
import type { MultiFlowDocumentState, TemplateType } from './FlowPaginator.js';
import type { DocumentSettings, FrameGeometry, TextFrameData } from '../types.js';
import { createDefaultPageNumbering } from '../types.js';
import type { ParagraphStylePatch, StoryParagraph } from 'tok-story-editor';

const MAX_PARAS_PER_FLOW_IN_SNAPSHOT = 20;
const MAX_TEXT_PREVIEW_CHARS = 160;
const PT_TO_MM = 25.4 / 72;

export interface AiSnapshotInput {
  documentState: MultiFlowDocumentState;
  activeFlowId: string;
  activePageIndex: number;
  pageCount: number;
  preflightStatus?: string;
  focusParaId?: string | null;
  availableFonts?: string[];
  preflightSummary?: Record<string, unknown>;
}

export function buildAiDocumentSnapshot(input: AiSnapshotInput): Record<string, unknown> {
  const {
    documentState,
    activeFlowId,
    activePageIndex,
    pageCount,
    preflightStatus,
    focusParaId,
    availableFonts,
    preflightSummary,
  } = input;
  const s = documentState.settings;

  const flowsSummary: Record<string, unknown> = {};
  const headingsOutline: Array<{ flowId: string; paraId: string; styleId: string; text: string }> = [];

  for (const [flowId, paras] of Object.entries(documentState.flows || {})) {
    const list = Array.isArray(paras) ? paras : [];
    // Window around the focused paragraph when it lies beyond the first 20 paragraphs.
    let sliceStart = 0;
    if (focusParaId && flowId === activeFlowId && list.length > MAX_PARAS_PER_FLOW_IN_SNAPSHOT) {
      const idx = list.findIndex((p) => p.id === focusParaId);
      if (idx >= MAX_PARAS_PER_FLOW_IN_SNAPSHOT) {
        sliceStart = Math.max(0, idx - Math.floor(MAX_PARAS_PER_FLOW_IN_SNAPSHOT / 2));
      }
    }
    const slice = list.slice(sliceStart, sliceStart + MAX_PARAS_PER_FLOW_IN_SNAPSHOT);

    flowsSummary[flowId] = {
      paragraphCount: list.length,
      ...(sliceStart > 0 ? { windowStartIndex: sliceStart } : {}),
      paragraphs: slice.map((p) => ({
        id: p.id,
        styleId: p.styleId,
        textPreview:
          p.text.length > MAX_TEXT_PREVIEW_CHARS
            ? `${p.text.slice(0, MAX_TEXT_PREVIEW_CHARS)}...`
            : p.text,
        ...(p.patch ? { patch: p.patch } : {}),
      })),
    };

    for (const p of list) {
      const sid = String(p.styleId || '').toLowerCase();
      if ((sid.includes('heading') || sid.includes('title')) && headingsOutline.length < 80) {
        headingsOutline.push({
          flowId,
          paraId: p.id,
          styleId: p.styleId,
          text: p.text.length > 100 ? `${p.text.slice(0, 100)}...` : p.text,
        });
      }
    }
  }

  const stylesSummary: Record<string, unknown> = {};
  if (documentState.styles && typeof documentState.styles === 'object') {
    for (const [id, st] of Object.entries(documentState.styles)) {
      if (!st || typeof st !== 'object') continue;
      stylesSummary[id] = st;
    }
  }

  return {
    title: documentState.title,
    templateType: documentState.templateType,
    activeFlowId,
    activePageIndex,
    pageCount,
    preflightStatus: preflightStatus ?? s?.preflightStatus ?? 'unknown',
    settings: s
      ? {
          author: s.author,
          coverSubtitle: s.coverSubtitle,
          coverBinding: s.coverBinding,
          pageSize: s.pageSize,
          pageWidthMm: s.pageWidthMm,
          pageHeightMm: s.pageHeightMm,
          marginTopMm: s.marginTopMm,
          marginBottomMm: s.marginBottomMm,
          marginInsideMm: s.marginInsideMm,
          marginOutsideMm: s.marginOutsideMm,
          columns: s.columns,
          columnGapMm: s.columnGapMm,
          columnDistribution: s.columnDistribution,
          drawColumnRule: s.drawColumnRule,
          bindingRight: s.bindingRight,
          baselineGridPt: s.baselineGridPt,
          baselineOffsetPt: s.baselineOffsetPt,
          runningHeaderEnabled: s.runningHeaderEnabled,
          runningHeader: s.runningHeader,
          pageNumbering: s.pageNumbering,
          footnoteGapPt: s.footnoteGapPt,
          footnoteParaGapPt: s.footnoteParaGapPt,
          footnoteSeparatorPct: s.footnoteSeparatorPct,
          footnoteSeparatorOrnament: s.footnoteSeparatorOrnament,
          opticalMarginEnabled: s.opticalMarginEnabled,
          masoreticTypography: s.masoreticTypography,
          masoreticOptions: s.masoreticOptions,
          normalizeNiqqud: s.normalizeNiqqud,
          hyphenationPolicy: s.hyphenationPolicy,
          sacredProofEnabled: s.sacredProofEnabled,
          justification: s.justification,
        }
      : null,
    styles: stylesSummary,
    flows: flowsSummary,
    ...(documentState.customFlowMetadata && Object.keys(documentState.customFlowMetadata).length > 0
      ? { customFlowMetadata: documentState.customFlowMetadata }
      : {}),
    ...((documentState as any).frameOverrides && Object.keys((documentState as any).frameOverrides).length > 0
      ? { frameOverrides: (documentState as any).frameOverrides }
      : {}),
    ...(Array.isArray(documentState.footnoteApparatuses) && documentState.footnoteApparatuses.length > 0
      ? { footnoteApparatuses: documentState.footnoteApparatuses }
      : {}),
    ...(Array.isArray(documentState.grepRules) && documentState.grepRules.length > 0
      ? { grepRules: documentState.grepRules }
      : {}),
    ...(Array.isArray((documentState as any).masterPages) && (documentState as any).masterPages.length > 0
      ? { masterPages: (documentState as any).masterPages }
      : {}),
    ...(headingsOutline.length > 0 ? { headingsOutline } : {}),
    ...(Array.isArray(availableFonts) && availableFonts.length > 0
      ? { availableFonts: availableFonts.slice(0, 100) }
      : {}),
    ...(preflightSummary ? { preflightSummary } : {}),
  };
}

function fmtPairs(entries: Array<[string, unknown]>): string {
  return entries
    .filter(([, v]) => v !== undefined && v !== null && v !== '')
    .map(([k, v]) => `${k}=${Array.isArray(v) ? v.join(',') : String(v)}`)
    .join(', ');
}

export function describeAiIrOp(action: AiIrOp, lang: 'he' | 'en' = 'he'): string {
  const isEn = lang === 'en';
  const op = action.op;
  switch (op) {
    case 'set_page_size':
      return isEn
        ? `Page size: ${action.widthMm}x${action.heightMm}mm${action.preset ? ` (${action.preset})` : ''}`
        : `גודל עמוד: ${action.widthMm}×${action.heightMm} מ"מ${action.preset ? ` (${action.preset})` : ''}`;
    case 'set_margins': {
      const details = fmtPairs([
        [isEn ? 'top' : 'עליון', action.topMm],
        [isEn ? 'bottom' : 'תחתון', action.bottomMm],
        [isEn ? 'inside' : 'פנימי', action.insideMm],
        [isEn ? 'outside' : 'חיצוני', action.outsideMm],
      ]);
      return isEn ? `Margins (mm): ${details}` : `שוליים (מ"מ): ${details}`;
    }
    case 'set_columns': {
      const extras = fmtPairs([
        [isEn ? 'gap' : 'רווח', action.gapMm !== undefined ? `${action.gapMm}mm` : undefined],
        [isEn ? 'dist' : 'חלוקה', action.distribution],
        [isEn ? 'rule' : 'קו מפריד', action.drawRule],
      ]);
      return isEn
        ? `Columns: ${action.count}${extras ? ` (${extras})` : ''}`
        : `טורים: ${action.count}${extras ? ` (${extras})` : ''}`;
    }
    case 'set_binding_right':
      return isEn
        ? `RTL right-edge binding: ${action.enabled ? 'On' : 'Off'}`
        : `כריכה ימנית (RTL): ${action.enabled ? 'פעיל' : 'כבוי'}`;
    case 'set_baseline_grid':
      return isEn
        ? `Baseline grid: ${action.gridPt}pt${action.offsetPt !== undefined ? ` (offset ${action.offsetPt}pt)` : ''}`
        : `רשת בסיס: ${action.gridPt}pt${action.offsetPt !== undefined ? ` (היסט ${action.offsetPt}pt)` : ''}`;
    case 'set_template':
      return isEn ? `Template: ${action.templateType}` : `תבנית עימוד: ${action.templateType}`;
    case 'set_page_numbering': {
      const details = fmtPairs([
        [isEn ? 'method' : 'שיטה', action.method],
        [isEn ? 'placement' : 'מיקום', action.placement],
        [isEn ? 'ornament' : 'עיטור', action.ornamentId],
        [isEn ? 'font' : 'גופן', action.fontFamily],
        [isEn ? 'size' : 'גודל', action.fontSizePt],
        [isEn ? 'color' : 'צבע', action.color],
      ]);
      return isEn
        ? `Page numbering: ${action.enabled ? 'On' : 'Off'}${details ? ` (${details})` : ''}`
        : `מספור עמודים: ${action.enabled ? 'פעיל' : 'כבוי'}${details ? ` (${details})` : ''}`;
    }
    case 'set_running_header': {
      const details = fmtPairs([
        [isEn ? 'recto' : 'עמוד ימין', action.rectoRule],
        [isEn ? 'verso' : 'עמוד שמאל', action.versoRule],
        [isEn ? 'recto folio' : 'מספור ימין', action.rectoFolio],
        [isEn ? 'verso folio' : 'מספור שמאל', action.versoFolio],
        [isEn ? 'suppress first' : 'הסתר בעמוד ראשון', action.suppressFirstPage],
      ]);
      return isEn
        ? `Running headers: ${action.enabled ? 'On' : 'Off'}${details ? ` (${details})` : ''}`
        : `כותרות רצות: ${action.enabled ? 'פעיל' : 'כבוי'}${details ? ` (${details})` : ''}`;
    }
    case 'set_footnotes': {
      const details = fmtPairs([
        [isEn ? 'gap' : 'מרווח', action.gapPt],
        [isEn ? 'para gap' : 'בין הערות', action.paraGapPt],
        [isEn ? 'rule %' : 'רוחב קו %', action.separatorPct],
      ]);
      return isEn ? `Footnotes: ${details}` : `הערות שוליים: ${details}`;
    }
    case 'set_typography_policy': {
      const details = fmtPairs([
        [isEn ? 'optical margin' : 'שוליים אופטיים', action.opticalMarginEnabled],
        [isEn ? 'masoretic' : 'מסורה', action.masoreticTypography],
        [isEn ? 'normalize niqqud' : 'נרמול ניקוד', action.normalizeNiqqud],
        [isEn ? 'hyphenation' : 'מיקוף', action.hyphenationPolicy],
        [isEn ? 'sacred proof' : 'הגהת שמות קודש', action.sacredProofEnabled],
      ]);
      return isEn ? `Typography policy: ${details}` : `מדיניות טיפוגרפיה: ${details}`;
    }
    case 'set_justification': {
      const details = fmtPairs([
        [isEn ? 'word spacing' : 'רווח מילים', action.tier1WordSpacing],
        [isEn ? 'stretch %' : 'מתיחת אותיות %', action.tier2MaxStretchPercent],
        [isEn ? 'tracking' : 'ריווח אותיות', action.tier3MicroTrackingMax],
      ]);
      return isEn ? `Hebrew justification: ${details}` : `יישור עברי: ${details}`;
    }
    case 'update_style': {
      const details = fmtPairs([
        [isEn ? 'font' : 'גופן', action.fontFamily],
        [isEn ? 'size' : 'גודל', action.fontSizePt],
        [isEn ? 'weight' : 'משקל', action.fontWeight],
        [isEn ? 'line' : 'גובה שורה', action.lineHeightPt],
        [isEn ? 'align' : 'יישור', action.alignment],
        [isEn ? 'color' : 'צבע', action.color],
        [isEn ? 'keepWithNext' : 'שמור עם הבאה', action.keepWithNext],
      ]);
      return isEn
        ? `Update style '${action.styleId}': ${details}`
        : `עדכון סגנון '${action.styleId}': ${details}`;
    }
    case 'apply_paragraph_style': {
      const details = fmtPairs([
        [isEn ? 'font' : 'גופן', action.fontFamily],
        [isEn ? 'size' : 'גודל', action.fontSizePt],
        [isEn ? 'align' : 'יישור', action.alignment],
        [isEn ? 'spaceAfter' : 'מרווח אחרי', action.spaceAfterPt],
        [isEn ? 'span' : 'פריסת טורים', action.columnSpan],
        [isEn ? 'break' : 'מעבר', action.breakBefore],
        [isEn ? 'tracking' : 'ריווח אותיות', action.trackingEm],
      ]);
      return isEn
        ? `Paragraph '${action.paraId}': ${details}`
        : `סגנון לפסקה '${action.paraId}': ${details}`;
    }
    case 'set_document_title':
      return isEn
        ? `Document metadata: ${fmtPairs([['title', action.title], ['author', action.author], ['subtitle', action.coverSubtitle], ['binding', action.coverBinding]])}`
        : `פרטי מסמך: ${fmtPairs([['כותרת', action.title], ['מחבר', action.author], ['כותרת משנה', action.coverSubtitle], ['כריכה', action.coverBinding]])}`;
    case 'replace_paragraph_text': {
      const txt = String(action.text ?? '');
      const preview = txt.length > 40 ? `${txt.slice(0, 40)}...` : txt;
      return isEn
        ? `Replace text in '${action.paraId}': "${preview}"`
        : `החלפת טקסט בפסקה '${action.paraId}': "${preview}"`;
    }
    case 'insert_paragraph': {
      const txt = String(action.text ?? '');
      const preview = txt.length > 40 ? `${txt.slice(0, 40)}...` : txt;
      return isEn
        ? `Insert paragraph: "${preview}"`
        : `הוספת פסקה: "${preview}"`;
    }
    case 'run_text_cleanup':
      return isEn ? 'Run deterministic Hebrew text cleanup' : 'הרצת ניקוי ותיקון טקסט עברי';
    case 'set_frame_geometry': {
      const details = fmtPairs([
        [isEn ? 'columns' : 'טורים', action.columns],
        ['x', action.xPt],
        ['y', action.yPt],
        ['w', action.widthPt],
        ['h', action.heightPt],
      ]);
      return isEn
        ? `Frame '${action.frameId}': ${details}`
        : `מסגרת '${action.frameId}': ${details}`;
    }
    case 'set_masoretic_options':
      return isEn ? 'Update Masoretic typography options' : 'עדכון הגדרות מסורה וטעמי מקרא';
    case 'configure_footnote_apparatus':
      return isEn
        ? `Footnote apparatus '${action.id}': ${fmtPairs([['cols', action.columns], ['size', action.fontSizePt], ['place', action.placement]])}`
        : `מערך הערות '${action.id}': ${fmtPairs([['טורים', action.columns], ['גודל', action.fontSizePt], ['מיקום', action.placement]])}`;
    case 'set_drop_cap':
      return isEn
        ? `Opening word on '${action.paraId}': ${action.enabled ? 'On' : 'Off'}`
        : `מילת פתיח בפסקה '${action.paraId}': ${action.enabled ? 'פעיל' : 'כבוי'}`;
    case 'set_paragraph_break':
      return isEn
        ? `Page break settings on '${action.paraId}'`
        : `מעבר עמוד בפסקה '${action.paraId}'`;
    case 'set_grep_rule':
      return isEn
        ? `GREP rule '${action.name}': ${action.pattern}`
        : `כלל GREP '${action.name}': ${action.pattern}`;
    case 'delete_paragraph':
      return isEn ? `Delete paragraph '${action.paraId}'` : `מחיקת פסקה '${action.paraId}'`;
    case 'move_paragraph':
      return isEn ? `Move paragraph '${action.paraId}'` : `הזזת פסקה '${action.paraId}'`;
    case 'add_flow':
      return isEn ? `Add flow '${action.name}' (${action.flowId})` : `הוספת תזרים '${action.name}' (${action.flowId})`;
    case 'set_active_flow':
      return isEn ? `Switch active flow to '${action.flowId}'` : `מעבר לתזרים '${action.flowId}'`;
    case 'insert_dedication_page':
      return isEn ? `Insert dedication page: ${action.heading}` : `הוספת עמוד הקדשה: ${action.heading}`;
    case 'insert_divider_page':
      return isEn ? `Insert divider page: ${action.title}` : `הוספת עמוד שער/הפרדה: ${action.title}`;
    case 'insert_toc':
      return isEn ? `Insert Table of Contents` : `הוספת תוכן עניינים אוטומטי`;
    case 'insert_torah_index':
      return isEn ? `Insert Torah index appendix` : `הוספת מפתח תורני אוטומטי`;
    case 'set_master_page':
      return isEn ? `Master page '${action.name}' (${action.id})` : `עמוד אב '${action.name}' (${action.id})`;
    case 'set_paragraph_style_id': {
      const target = Array.isArray(action.paraIds) ? `${action.paraIds.length} paras` : `'${action.paraId}'`;
      return isEn
        ? `Assign style '${action.styleId}' to ${target}`
        : `החלת סגנון '${action.styleId}' על ${target}`;
    }
    case 'batch_apply_paragraph_style':
      return isEn
        ? `Batch style update (${fmtPairs([['matchStyle', action.matchStyleId], ['pattern', action.matchPattern], ['style', action.styleId], ['size', action.fontSizePt]])})`
        : `עדכון סגנון מרובה (${fmtPairs([['לפי סגנון', action.matchStyleId], ['תבנית', action.matchPattern], ['סגנון יעד', action.styleId], ['גודל', action.fontSizePt]])})`;
    case 'duplicate_style':
      return isEn
        ? `Duplicate style '${action.sourceStyleId}' -> '${action.targetStyleId}'`
        : `שכפול סגנון '${action.sourceStyleId}' -> '${action.targetStyleId}'`;
    case 'delete_style':
      return isEn ? `Delete style '${action.styleId}'` : `מחיקת סגנון '${action.styleId}'`;
    case 'find_and_replace':
      return isEn
        ? `Find & replace "${action.find}" -> "${action.replace ?? ''}"`
        : `חיפוש והחלפה "${action.find}" -> "${action.replace ?? ''}"`;
    case 'vocalize_paragraph':
      return isEn
        ? `${action.strip ? 'Strip nikud' : 'Vocalize (Nakdan)'}${action.paraId ? ` on '${action.paraId}'` : ' on active flow'}`
        : `${action.strip ? 'הסרת ניקוד' : 'ניקוד אופליין (נקדן)'}${action.paraId ? ` בפסקה '${action.paraId}'` : ' בתזרים הפעיל'}`;
    case 'translate_paragraph':
      return isEn
        ? `Offline translate '${action.paraId}' (${action.direction})`
        : `תרגום אופליין לפסקה '${action.paraId}' (${action.direction})`;
    case 'apply_text_span_style':
      return isEn
        ? `Style "${action.matchText}" in '${action.paraId}'`
        : `עיצוב "${action.matchText}" בפסקה '${action.paraId}'`;
    case 'set_sidenote_margin_side':
      return isEn ? `Sidenote margin side: ${action.side}` : `צד הערות שוליים/צד: ${action.side}`;
    case 'assign_master_page':
      return isEn
        ? `Assign master page '${action.masterPageId}'`
        : `שיוך עמוד אב '${action.masterPageId}'`;
    case 'set_section_properties':
      return isEn
        ? `Section properties (${fmtPairs([['title', action.title], ['cols', action.columns], ['oddStart', action.startOnOddPage]])})`
        : `מאפייני פרק/סקציה (${fmtPairs([['כותרת', action.title], ['טורים', action.columns], ['עמוד אי-זוגי', action.startOnOddPage]])})`;
    case 'set_cover_and_frontmatter':
      return isEn
        ? `Cover & frontmatter (${fmtPairs([['title', action.title], ['author', action.author], ['binding', action.coverBinding]])})`
        : `כריכה ופתח דבר (${fmtPairs([['כותרת', action.title], ['מחבר', action.author], ['כריכה', action.coverBinding]])})`;
    case 'delete_grep_rule':
      return isEn ? `Delete GREP rule '${action.id}'` : `מחיקת כלל GREP '${action.id}'`;
    case 'toggle_grep_rule':
      return isEn
        ? `${action.enabled ? 'Enable' : 'Disable'} GREP rule '${action.id}'`
        : `${action.enabled ? 'הפעלת' : 'כיבוי'} כלל GREP '${action.id}'`;
    case 'add_preflight_waiver':
      return isEn
        ? `Add preflight waiver '${action.code}'`
        : `הוספת ויתור Preflight '${action.code}'`;
    case 'set_gematria_format':
      return isEn ? `Gematria format: ${action.format}` : `פורמט גימטריה: ${action.format}`;
    default:
      return `${op}`;
  }
}

export interface AiIrExecutionContext {
  documentState: MultiFlowDocumentState;
  activeFlowId: string;
  getDefaultSettings: () => DocumentSettings;
  applySettingsPatch: (patch: Partial<DocumentSettings>) => void;
  applyTemplate: (templateType: TemplateType) => void;
  applyFrameGeometry: (geometry: Partial<FrameGeometry> & Partial<Pick<TextFrameData, 'columns'>> & { id: string }) => void;
  getFlowParagraphs: (flowId: string) => StoryParagraph[];
  updateFlowParagraphs: (flowId: string, paragraphs: StoryParagraph[], description: string) => void;
  runCleanup: (opts: {
    normalizeNiqqud?: boolean;
    shieldDivineNames?: boolean;
    fixGershayim?: boolean;
    collapseSpaces?: boolean;
  }) => void;
  setActiveFlow?: (flowId: string) => void;
  insertDedicationPage?: (op: AiIrOp) => void;
  insertDividerPage?: (op: AiIrOp) => void;
  insertToc?: (op: AiIrOp) => void;
  insertTorahIndex?: (op: AiIrOp) => void;
  setMasterPage?: (op: AiIrOp) => void;
  vocalizeParagraph?: (op: AiIrOp) => void;
  translateParagraph?: (op: AiIrOp) => void;
  setSectionProperties?: (op: AiIrOp) => void;
}

export interface AiIrExecutionResult {
  appliedCount: number;
  failed: Array<{ op: string; reason: string }>;
  createdParaIds: string[];
}

function buildStylePatchFromAction(action: AiIrOp): ParagraphStylePatch {
  const patch: ParagraphStylePatch = {};
  if (typeof action.fontFamily === 'string') patch.fontFamily = action.fontFamily;
  if (typeof action.fontSizePt === 'number') patch.fontSizePt = action.fontSizePt;
  if (typeof action.fontWeight === 'number') patch.fontWeight = action.fontWeight;
  if (typeof action.lineHeightPt === 'number') patch.lineHeightPt = action.lineHeightPt;
  if (typeof action.spaceBeforePt === 'number') patch.spaceBeforePt = action.spaceBeforePt;
  if (typeof action.spaceAfterPt === 'number') patch.spaceAfterPt = action.spaceAfterPt;
  if (typeof action.firstLineIndentPt === 'number') patch.firstLineIndentPt = action.firstLineIndentPt;
  if (typeof action.alignment === 'string') patch.alignment = action.alignment as ParagraphStylePatch['alignment'];
  if (typeof action.direction === 'string') patch.direction = action.direction as ParagraphStylePatch['direction'];
  if (typeof action.color === 'string') patch.color = action.color;
  if (typeof action.centerLastLine === 'boolean') patch.centerLastLine = action.centerLastLine;
  if (typeof action.hangFirstWordLines === 'number') patch.hangFirstWordLines = action.hangFirstWordLines;
  if (action.columnSpan === 'SingleColumn' || action.columnSpan === 'SpanAllColumns') {
    patch.columnSpan = action.columnSpan;
  }
  return patch;
}

export function executeAiIrActions(
  actions: AiIrOp[],
  ctx: AiIrExecutionContext
): AiIrExecutionResult {
  let appliedCount = 0;
  const failed: Array<{ op: string; reason: string }> = [];
  const createdParaIds: string[] = [];

  for (const action of actions) {
    try {
      switch (action.op) {
        case 'set_page_size':
          ctx.applySettingsPatch({
            pageSize: (action.preset as DocumentSettings['pageSize']) || 'Custom',
            pageWidthMm: Number(action.widthMm),
            pageHeightMm: Number(action.heightMm),
          });
          break;
        case 'set_margins': {
          const patch: Partial<DocumentSettings> = {};
          if (typeof action.topMm === 'number') patch.marginTopMm = action.topMm;
          if (typeof action.bottomMm === 'number') patch.marginBottomMm = action.bottomMm;
          if (typeof action.insideMm === 'number') patch.marginInsideMm = action.insideMm;
          if (typeof action.outsideMm === 'number') patch.marginOutsideMm = action.outsideMm;
          ctx.applySettingsPatch(patch);
          break;
        }
        case 'set_columns': {
          const patch: Partial<DocumentSettings> = { columns: Number(action.count) };
          if (typeof action.gapMm === 'number') patch.columnGapMm = action.gapMm;
          if (action.distribution === 'balanced' || action.distribution === 'sequential') {
            patch.columnDistribution = action.distribution;
          }
          if (typeof action.drawRule === 'boolean') patch.drawColumnRule = action.drawRule;
          ctx.applySettingsPatch(patch);
          break;
        }
        case 'set_binding_right':
          ctx.applySettingsPatch({ bindingRight: Boolean(action.enabled) });
          break;
        case 'set_baseline_grid': {
          const patch: Partial<DocumentSettings> = { baselineGridPt: Number(action.gridPt) };
          if (typeof action.offsetPt === 'number') patch.baselineOffsetPt = action.offsetPt;
          ctx.applySettingsPatch(patch);
          break;
        }
        case 'set_template':
          ctx.applyTemplate(String(action.templateType) as TemplateType);
          break;
        case 'set_page_numbering': {
          const cur = ctx.documentState.settings?.pageNumbering ?? createDefaultPageNumbering();
          ctx.applySettingsPatch({
            pageNumbering: {
              ...cur,
              enabled: Boolean(action.enabled),
              ...(typeof action.method === 'string' ? { method: action.method as any } : {}),
              ...(typeof action.placement === 'string' ? { placement: action.placement as any } : {}),
              ...(typeof action.startNumber === 'number' ? { startNumber: action.startNumber } : {}),
              ...(typeof action.fontFamily === 'string' ? { fontFamily: action.fontFamily } : {}),
              ...(typeof action.fontSizePt === 'number' ? { fontSizePt: action.fontSizePt } : {}),
              ...(typeof action.color === 'string' ? { color: action.color } : {}),
              ...(typeof action.ornamentId === 'string' ? { ornamentId: action.ornamentId as any } : {}),
              ...(typeof action.ornamentEmbedNumber === 'boolean' ? { ornamentEmbedNumber: action.ornamentEmbedNumber } : {}),
              ...(typeof action.ornamentWidthPt === 'number' ? { ornamentWidthPt: action.ornamentWidthPt } : {}),
              ...(typeof action.ornamentHeightPt === 'number' ? { ornamentHeightPt: action.ornamentHeightPt } : {}),
            },
          });
          break;
        }
        case 'set_running_header': {
          const cur = ctx.documentState.settings?.runningHeader ?? {
            rectoRule: 'CurrentSectionTitle' as const,
            versoRule: 'DocumentTitle' as const,
          };
          ctx.applySettingsPatch({
            runningHeaderEnabled: Boolean(action.enabled),
            runningHeader: {
              ...cur,
              ...(typeof action.rectoRule === 'string' ? { rectoRule: action.rectoRule as any } : {}),
              ...(typeof action.versoRule === 'string' ? { versoRule: action.versoRule as any } : {}),
              ...(typeof action.rectoStatic === 'string' ? { rectoStatic: action.rectoStatic } : {}),
              ...(typeof action.versoStatic === 'string' ? { versoStatic: action.versoStatic } : {}),
              ...(typeof action.rectoFolio === 'string' ? { rectoFolio: action.rectoFolio as any } : {}),
              ...(typeof action.versoFolio === 'string' ? { versoFolio: action.versoFolio as any } : {}),
              ...(typeof action.suppressFirstPage === 'boolean' ? { suppressFirstPage: action.suppressFirstPage } : {}),
              ...(typeof action.separator === 'string' ? { separator: action.separator } : {}),
            },
          });
          break;
        }
        case 'set_footnotes': {
          const patch: Partial<DocumentSettings> = {};
          if (typeof action.gapPt === 'number') patch.footnoteGapPt = action.gapPt;
          if (typeof action.paraGapPt === 'number') patch.footnoteParaGapPt = action.paraGapPt;
          if (typeof action.separatorPct === 'number') patch.footnoteSeparatorPct = action.separatorPct;
          if (typeof action.separatorOrnament === 'string') patch.footnoteSeparatorOrnament = action.separatorOrnament;
          ctx.applySettingsPatch(patch);
          break;
        }
        case 'set_typography_policy': {
          const patch: Partial<DocumentSettings> = {};
          if (typeof action.opticalMarginEnabled === 'boolean') patch.opticalMarginEnabled = action.opticalMarginEnabled;
          if (typeof action.masoreticTypography === 'boolean') patch.masoreticTypography = action.masoreticTypography;
          if (typeof action.normalizeNiqqud === 'boolean') patch.normalizeNiqqud = action.normalizeNiqqud;
          if (typeof action.hyphenationPolicy === 'string') patch.hyphenationPolicy = action.hyphenationPolicy as any;
          if (typeof action.sacredProofEnabled === 'boolean') patch.sacredProofEnabled = action.sacredProofEnabled;
          ctx.applySettingsPatch(patch);
          break;
        }
        case 'set_justification': {
          const base = ctx.documentState.settings?.justification ?? ctx.getDefaultSettings().justification ?? {
            tier1WordSpacingMin: 80,
            tier1WordSpacingMax: 130,
            tier2OheltaremEnabled: true,
            tier2OheltaremMaxStretch: 120,
            tier2OheltaremLetters: ['א', 'ה', 'ל', 'ת', 'ר', 'ם'],
            tier3MicroTrackingRange: 2,
          };
          const stretch = typeof action.tier2MaxStretchPercent === 'number' ? action.tier2MaxStretchPercent : undefined;
          const tracking = typeof action.tier3MicroTrackingMax === 'number' ? action.tier3MicroTrackingMax : undefined;
          ctx.applySettingsPatch({
            justification: {
              ...base,
              ...(action.tier1WordSpacing === false
                ? { tier1WordSpacingMin: 100, tier1WordSpacingMax: 100 }
                : {}),
              ...(stretch !== undefined
                ? {
                    tier2OheltaremEnabled: stretch > 0,
                    tier2OheltaremMaxStretch: 100 + stretch,
                    tier2MaxStretchPercent: stretch,
                  }
                : {}),
              ...(tracking !== undefined
                ? {
                    tier3MicroTrackingRange: tracking,
                    tier3MicroTrackingMax: tracking,
                  }
                : {}),
              ...(Array.isArray(action.tier2Letters)
                ? {
                    tier2Letters: action.tier2Letters.map(String),
                    tier2OheltaremLetters: action.tier2Letters.map(String),
                  }
                : {}),
            },
          });
          break;
        }
        case 'update_style': {
          const styleId = String(action.styleId);
          if (styleId === '__proto__' || styleId === 'constructor' || styleId === 'prototype') {
            failed.push({ op: action.op, reason: `Disallowed styleId '${styleId}'` });
            continue;
          }
          const styles = ctx.documentState.styles ?? (ctx.documentState.styles = {});
          const prev = (Object.prototype.hasOwnProperty.call(styles, styleId) && styles[styleId] && typeof styles[styleId] === 'object')
            ? styles[styleId]
            : { id: styleId };
          styles[styleId] = {
            ...prev,
            id: styleId,
            ...(typeof action.name === 'string' ? { name: action.name } : {}),
            ...(typeof action.keepWithNext === 'boolean' ? { keepWithNext: action.keepWithNext } : {}),
            ...buildStylePatchFromAction(action),
          };
          break;
        }
        case 'apply_paragraph_style': {
          const flowId = typeof action.flowId === 'string' && action.flowId.trim()
            ? action.flowId.trim()
            : ctx.activeFlowId;
          const paraId = String(action.paraId);
          const paras = ctx.getFlowParagraphs(flowId);
          const idx = paras.findIndex((p) => p.id === paraId);
          if (idx < 0) {
            failed.push({ op: action.op, reason: `Paragraph '${paraId}' not found in flow '${flowId}'` });
            continue;
          }
          const patch = buildStylePatchFromAction(action);
          const extraPatch: Record<string, unknown> = {};
          if (typeof action.trackingEm === 'number') extraPatch.trackingEm = action.trackingEm;
          if (typeof action.breakBefore === 'string') extraPatch.breakBefore = action.breakBefore;
          const next = paras.map((p, i) =>
            i === idx ? { ...p, patch: { ...(p.patch || {}), ...patch, ...extraPatch } } : p
          );
          ctx.updateFlowParagraphs(flowId, next, `AI: ${action.op}`);
          break;
        }
        case 'set_document_title': {
          const patch: Partial<DocumentSettings> = {};
          if (typeof action.title === 'string') patch.title = action.title;
          if (typeof action.author === 'string') patch.author = action.author;
          if (typeof action.coverSubtitle === 'string') patch.coverSubtitle = action.coverSubtitle;
          if (typeof action.coverBinding === 'string') {
            patch.coverBinding = action.coverBinding as DocumentSettings['coverBinding'];
          }
          ctx.applySettingsPatch(patch);
          break;
        }
        case 'replace_paragraph_text': {
          const flowId = typeof action.flowId === 'string' && action.flowId.trim()
            ? action.flowId.trim()
            : ctx.activeFlowId;
          const paraId = String(action.paraId);
          const paras = ctx.getFlowParagraphs(flowId);
          const idx = paras.findIndex((p) => p.id === paraId);
          if (idx < 0) {
            failed.push({ op: action.op, reason: `Paragraph '${paraId}' not found in flow '${flowId}'` });
            continue;
          }
          const next = paras.map((p, i) =>
            i === idx ? { ...p, text: String(action.text), spans: [] } : p
          );
          ctx.updateFlowParagraphs(flowId, next, `AI: ${action.op}`);
          break;
        }
        case 'insert_paragraph': {
          const flowId = typeof action.flowId === 'string' && action.flowId.trim()
            ? action.flowId.trim()
            : ctx.activeFlowId;
          const paras = ctx.getFlowParagraphs(flowId);
          const newPara: StoryParagraph = {
            id: `ai-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
            styleId: typeof action.styleId === 'string' && action.styleId.trim()
              ? action.styleId.trim()
              : (paras[0]?.styleId || 'default-body'),
            text: String(action.text),
          };
          createdParaIds.push(newPara.id);
          const afterId = typeof action.afterParaId === 'string' ? action.afterParaId : undefined;
          const afterIdx = afterId ? paras.findIndex((p) => p.id === afterId) : -1;
          const next = afterIdx >= 0
            ? [...paras.slice(0, afterIdx + 1), newPara, ...paras.slice(afterIdx + 1)]
            : [...paras, newPara];
          ctx.updateFlowParagraphs(flowId, next, `AI: ${action.op}`);
          break;
        }
        case 'run_text_cleanup':
          ctx.runCleanup({
            normalizeNiqqud: action.normalizeNiqqud as boolean | undefined,
            shieldDivineNames: action.shieldDivineNames as boolean | undefined,
            fixGershayim: action.fixGershayim as boolean | undefined,
            collapseSpaces: action.collapseSpaces as boolean | undefined,
          });
          break;
        case 'set_frame_geometry': {
          const geom: Partial<FrameGeometry> & Partial<Pick<TextFrameData, 'columns'>> & { id: string } = {
            id: String(action.frameId),
          };
          if (typeof action.columns === 'number') geom.columns = action.columns;
          if (typeof action.xPt === 'number') geom.xMm = action.xPt * PT_TO_MM;
          if (typeof action.yPt === 'number') geom.yMm = action.yPt * PT_TO_MM;
          if (typeof action.widthPt === 'number') geom.widthMm = action.widthPt * PT_TO_MM;
          if (typeof action.heightPt === 'number') geom.heightMm = action.heightPt * PT_TO_MM;
          ctx.applyFrameGeometry(geom);
          break;
        }
        case 'set_masoretic_options': {
          const cur = ctx.documentState.settings?.masoreticOptions ?? {
            contextualAlternates: true,
            rareCantillation: false,
            poeticAccentsEmet: false,
            invertedNun: false,
          };
          ctx.applySettingsPatch({
            masoreticTypography: true,
            masoreticOptions: {
              contextualAlternates: typeof action.contextualAlternates === 'boolean' ? action.contextualAlternates : cur.contextualAlternates,
              rareCantillation: typeof action.rareCantillation === 'boolean' ? action.rareCantillation : cur.rareCantillation,
              poeticAccentsEmet: typeof action.poeticAccentsEmet === 'boolean' ? action.poeticAccentsEmet : cur.poeticAccentsEmet,
              invertedNun: typeof action.invertedNun === 'boolean' ? action.invertedNun : cur.invertedNun,
            },
          });
          break;
        }
        case 'configure_footnote_apparatus': {
          const list = ctx.documentState.footnoteApparatuses ?? (ctx.documentState.footnoteApparatuses = []);
          const id = String(action.id);
          const idx = list.findIndex((a) => a.id === id);
          const nextEntry = {
            ...(idx >= 0 ? list[idx] : {
              id,
              name: id,
              numbering_style: 'HebrewGematria' as const,
              columns: 1,
              column_gap_pt: 12,
              max_height_ratio: 0.45,
              draw_separator_rule: true,
            }),
            ...(typeof action.title === 'string' ? { name: action.title } : {}),
            ...(typeof action.columns === 'number' ? { columns: action.columns } : {}),
            ...(typeof action.columnGapPt === 'number' ? { column_gap_pt: action.columnGapPt } : {}),
            ...(typeof action.maxBandHeightRatio === 'number' ? { max_height_ratio: action.maxBandHeightRatio } : {}),
            ...(typeof action.separatorLengthRatio === 'number' ? { separator_length_ratio: action.separatorLengthRatio } : {}),
            ...(typeof action.fontFamily === 'string' ? { font_family: action.fontFamily } : {}),
            ...(typeof action.fontSizePt === 'number' ? { font_size_pt: action.fontSizePt } : {}),
            ...(typeof action.lineHeightPt === 'number' ? { line_height_pt: action.lineHeightPt } : {}),
            ...(action.placement === 'FootOfPage' || action.placement === 'EndOfSection' || action.placement === 'EndOfBook'
              ? { placement: action.placement as 'FootOfPage' | 'EndOfSection' | 'EndOfBook' }
              : {}),
          };
          if (idx >= 0) list[idx] = nextEntry;
          else list.push(nextEntry);
          break;
        }
        case 'set_drop_cap': {
          const flowId = typeof action.flowId === 'string' && action.flowId.trim() ? action.flowId.trim() : ctx.activeFlowId;
          const paraId = String(action.paraId);
          const paras = ctx.getFlowParagraphs(flowId);
          const idx = paras.findIndex((p) => p.id === paraId);
          if (idx < 0) {
            failed.push({ op: action.op, reason: `Paragraph '${paraId}' not found in flow '${flowId}'` });
            continue;
          }
          const next = paras.map((p, i) =>
            i === idx
              ? {
                  ...p,
                  patch: {
                    ...(p.patch || {}),
                    dropCap: {
                      enabled: Boolean(action.enabled),
                      lines: typeof action.lines === 'number' ? action.lines : 2,
                      charactersCount: typeof action.charactersCount === 'number' ? action.charactersCount : 1,
                      wholeWord: typeof action.wholeWord === 'boolean' ? action.wholeWord : true,
                      fontFamily: typeof action.fontFamily === 'string' ? action.fontFamily : undefined,
                      fontWeight: typeof action.fontWeight === 'number' ? action.fontWeight : 700,
                      marginPt: typeof action.marginPt === 'number' ? action.marginPt : 6,
                    },
                  },
                }
              : p
          );
          ctx.updateFlowParagraphs(flowId, next, `AI: ${action.op}`);
          break;
        }
        case 'set_paragraph_break': {
          const flowId = typeof action.flowId === 'string' && action.flowId.trim() ? action.flowId.trim() : ctx.activeFlowId;
          const paraId = String(action.paraId);
          const paras = ctx.getFlowParagraphs(flowId);
          const idx = paras.findIndex((p) => p.id === paraId);
          if (idx < 0) {
            failed.push({ op: action.op, reason: `Paragraph '${paraId}' not found in flow '${flowId}'` });
            continue;
          }
          const next = paras.map((p, i) =>
            i === idx
              ? {
                  ...p,
                  ...(typeof action.pageBreakBefore === 'boolean' ? { pageBreakBefore: action.pageBreakBefore } : {}),
                  ...(typeof action.isBlankPage === 'boolean' ? { isBlankPage: action.isBlankPage } : {}),
                }
              : p
          );
          ctx.updateFlowParagraphs(flowId, next, `AI: ${action.op}`);
          break;
        }
        case 'set_grep_rule': {
          const rules = ctx.documentState.grepRules ?? (ctx.documentState.grepRules = []);
          const id = String(action.id);
          const idx = rules.findIndex((r) => r.id === id);
          let colorObj: { Rgb: { r: number; g: number; b: number } } | undefined;
          if (typeof action.color === 'string' && /^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/.test(action.color.trim())) {
            const hex = action.color.trim().slice(1);
            const full = hex.length === 3 ? hex.split('').map((c) => c + c).join('') : hex;
            colorObj = {
              Rgb: {
                r: parseInt(full.slice(0, 2), 16) / 255,
                g: parseInt(full.slice(2, 4), 16) / 255,
                b: parseInt(full.slice(4, 6), 16) / 255,
              },
            };
          }
          const rule = {
            id,
            name: String(action.name),
            pattern: String(action.pattern),
            enabled: typeof action.enabled === 'boolean' ? action.enabled : true,
            ...(typeof action.targetStyleId === 'string' ? { target_style_id: action.targetStyleId } : {}),
            ...(typeof action.scopeFlowId === 'string' ? { scope_flow_id: action.scopeFlowId } : {}),
            format: {
              ...(typeof action.fontFamily === 'string' ? { font_family: action.fontFamily } : {}),
              ...(typeof action.fontSizePt === 'number' ? { font_size_pt: action.fontSizePt } : {}),
              ...(typeof action.fontWeight === 'number' ? { font_weight: action.fontWeight } : {}),
              ...(typeof action.italic === 'boolean' ? { italic: action.italic } : {}),
              ...(typeof action.underline === 'boolean' ? { underline: action.underline } : {}),
              ...(typeof action.trackingEm === 'number' ? { tracking_em: action.trackingEm } : {}),
              ...(colorObj ? { color: colorObj } : {}),
            },
          };
          if (idx >= 0) rules[idx] = rule;
          else rules.push(rule);
          break;
        }
        case 'set_commentary_sync_mode':
          ctx.applySettingsPatch({ commentarySyncMode: String(action.mode) } as any);
          break;
        case 'set_layout_template_preset': {
          const tpl = String(action.templateType) as TemplateType;
          ctx.applyTemplate(tpl);
          const patch: Partial<DocumentSettings> = {};
          if (typeof action.pagePreset === 'string') {
            patch.pageSize = action.pagePreset as DocumentSettings['pageSize'];
          }
          if (action.applyDefaultMargins !== false) {
            if (tpl === 'gemara' || tpl === 'mikraot') {
              patch.marginTopMm = 18;
              patch.marginBottomMm = 20;
              patch.marginInsideMm = 20;
              patch.marginOutsideMm = 16;
            }
          }
          if (Object.keys(patch).length > 0) ctx.applySettingsPatch(patch);
          break;
        }
        case 'insert_paragraphs_batch':
        case 'replace_flow_content': {
          const flowId = typeof action.flowId === 'string' && action.flowId.trim()
            ? action.flowId.trim()
            : ctx.activeFlowId;
          const existing = action.op === 'replace_flow_content' || action.replaceExisting === true
            ? []
            : ctx.getFlowParagraphs(flowId);
          const list = Array.isArray(action.paragraphs) ? action.paragraphs : [];
          const added: StoryParagraph[] = [];
          for (const rawItem of list) {
            const item = (rawItem || {}) as Record<string, unknown>;
            const txt = String(item.text || '');
            if (!txt.trim()) continue;
            const pid = `ai-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
            createdParaIds.push(pid);
            const p: StoryParagraph = {
              id: pid,
              styleId: typeof item.styleId === 'string' && item.styleId.trim()
                ? item.styleId.trim()
                : (existing[0]?.styleId || flowId),
              text: txt,
              ...(item.dropCap === true
                ? { patch: { dropCap: { enabled: true, lines: 2, charactersCount: 1, wholeWord: true, fontWeight: 700, marginPt: 6 } } }
                : {}),
            };
            added.push(p);
          }
          ctx.updateFlowParagraphs(flowId, [...existing, ...added], `AI: ${action.op}`);
          break;
        }
        case 'add_anchor':
          ctx.applySettingsPatch({ commentarySyncMode: 'manual' } as any);
          break;
        case 'clear_anchors':
          ctx.applySettingsPatch({ commentarySyncMode: 'continuous' } as any);
          break;
        case 'apply_span_style':
          // Handled directly by Rust engine; UI accepts cleanly without blocking batch.
          break;
        case 'delete_paragraph': {
          const flowId = typeof action.flowId === 'string' && action.flowId.trim() ? action.flowId.trim() : ctx.activeFlowId;
          const paraId = String(action.paraId);
          const paras = ctx.getFlowParagraphs(flowId);
          const idx = paras.findIndex((p) => p.id === paraId);
          if (idx < 0) {
            failed.push({ op: action.op, reason: `Paragraph '${paraId}' not found in flow '${flowId}'` });
            continue;
          }
          const next = paras.filter((p) => p.id !== paraId);
          ctx.updateFlowParagraphs(flowId, next, `AI: ${action.op}`);
          break;
        }
        case 'move_paragraph': {
          const flowId = typeof action.flowId === 'string' && action.flowId.trim() ? action.flowId.trim() : ctx.activeFlowId;
          const paraId = String(action.paraId);
          const paras = [...ctx.getFlowParagraphs(flowId)];
          const idx = paras.findIndex((p) => p.id === paraId);
          if (idx < 0) {
            failed.push({ op: action.op, reason: `Paragraph '${paraId}' not found in flow '${flowId}'` });
            continue;
          }
          const [moved] = paras.splice(idx, 1);
          const afterId = typeof action.afterParaId === 'string' ? action.afterParaId : undefined;
          const afterIdx = afterId ? paras.findIndex((p) => p.id === afterId) : -1;
          if (afterIdx >= 0) paras.splice(afterIdx + 1, 0, moved);
          else if (!afterId) paras.unshift(moved);
          else paras.push(moved);
          ctx.updateFlowParagraphs(flowId, paras, `AI: ${action.op}`);
          break;
        }
        case 'add_flow': {
          const flowId = String(action.flowId);
          if (flowId === '__proto__' || flowId === 'constructor' || flowId === 'prototype') {
            failed.push({ op: action.op, reason: `Disallowed flowId '${flowId}'` });
            continue;
          }
          if (!Object.prototype.hasOwnProperty.call(ctx.documentState.flows, flowId)) {
            ctx.documentState.flows[flowId] = [];
          }
          const meta = ctx.documentState.customFlowMetadata ?? (ctx.documentState.customFlowMetadata = {});
          const existingMeta = Object.prototype.hasOwnProperty.call(meta, flowId) ? meta[flowId] : undefined;
          meta[flowId] = {
            name: String(action.name),
            color: existingMeta?.color || '#8a5a2b',
            role: typeof action.role === 'string' ? action.role : 'commentary',
            placement: (typeof action.placement === 'string' ? action.placement : 'bottom') as any,
          };
          break;
        }
        case 'set_active_flow':
          if (ctx.setActiveFlow) {
            ctx.setActiveFlow(String(action.flowId));
          } else {
            failed.push({ op: action.op, reason: 'setActiveFlow handler not wired' });
            continue;
          }
          break;
        case 'insert_dedication_page':
          if (ctx.insertDedicationPage) {
            ctx.insertDedicationPage(action);
          } else {
            failed.push({ op: action.op, reason: 'insertDedicationPage handler not wired' });
            continue;
          }
          break;
        case 'insert_divider_page':
          if (ctx.insertDividerPage) {
            ctx.insertDividerPage(action);
          } else {
            failed.push({ op: action.op, reason: 'insertDividerPage handler not wired' });
            continue;
          }
          break;
        case 'insert_toc':
          if (ctx.insertToc) {
            ctx.insertToc(action);
          } else {
            failed.push({ op: action.op, reason: 'insertToc handler not wired' });
            continue;
          }
          break;
        case 'insert_torah_index':
          if (ctx.insertTorahIndex) {
            ctx.insertTorahIndex(action);
          } else {
            failed.push({ op: action.op, reason: 'insertTorahIndex handler not wired' });
            continue;
          }
          break;
        case 'set_master_page':
          if (ctx.setMasterPage) {
            ctx.setMasterPage(action);
          } else {
            const list = ((ctx.documentState as any).masterPages ?? ((ctx.documentState as any).masterPages = [])) as Array<Record<string, unknown>>;
            const id = String(action.id);
            const idx = list.findIndex((m) => m.id === id);
            if (idx >= 0) list[idx] = { ...list[idx], ...action };
            else list.push({ ...action });
          }
          break;
        case 'set_paragraph_style_id': {
          const flowId = typeof action.flowId === 'string' && action.flowId.trim() ? action.flowId.trim() : ctx.activeFlowId;
          const styleId = String(action.styleId);
          const targets = new Set<string>();
          if (typeof action.paraId === 'string' && action.paraId.trim()) targets.add(action.paraId.trim());
          if (Array.isArray(action.paraIds)) {
            for (const id of action.paraIds) targets.add(String(id));
          }
          const paras = ctx.getFlowParagraphs(flowId);
          let matched = 0;
          const next = paras.map((p) => {
            if (!targets.has(p.id)) return p;
            matched++;
            return { ...p, styleId };
          });
          if (matched === 0) {
            failed.push({ op: action.op, reason: `No matching paragraphs in flow '${flowId}'` });
            continue;
          }
          ctx.updateFlowParagraphs(flowId, next, `AI: ${action.op}`);
          break;
        }
        case 'batch_apply_paragraph_style': {
          const flowId = typeof action.flowId === 'string' && action.flowId.trim() ? action.flowId.trim() : ctx.activeFlowId;
          const matchStyle = typeof action.matchStyleId === 'string' ? action.matchStyleId.trim() : '';
          let rx: RegExp | null = null;
          if (typeof action.matchPattern === 'string' && action.matchPattern.trim()) {
            rx = new RegExp(action.matchPattern);
          }
          const patch = buildStylePatchFromAction(action);
          const extraPatch: Record<string, unknown> = {};
          if (typeof action.keepWithNext === 'boolean') extraPatch.keepWithNext = action.keepWithNext;
          const paras = ctx.getFlowParagraphs(flowId);
          let changed = 0;
          const next = paras.map((p) => {
            if (matchStyle && p.styleId !== matchStyle) return p;
            if (rx && !rx.test(p.text)) return p;
            changed++;
            return {
              ...p,
              ...(typeof action.styleId === 'string' && action.styleId.trim() ? { styleId: action.styleId.trim() } : {}),
              ...(Object.keys(patch).length > 0 || Object.keys(extraPatch).length > 0
                ? { patch: { ...(p.patch || {}), ...patch, ...extraPatch } }
                : {}),
            };
          });
          if (changed > 0) {
            ctx.updateFlowParagraphs(flowId, next, `AI: ${action.op}`);
          }
          break;
        }
        case 'duplicate_style': {
          const srcId = String(action.sourceStyleId);
          const dstId = String(action.targetStyleId);
          if (dstId === '__proto__' || dstId === 'constructor' || dstId === 'prototype') {
            failed.push({ op: action.op, reason: `Disallowed targetStyleId '${dstId}'` });
            continue;
          }
          const styles = ctx.documentState.styles ?? (ctx.documentState.styles = {});
          if (!Object.prototype.hasOwnProperty.call(styles, srcId)) {
            failed.push({ op: action.op, reason: `Source style '${srcId}' not found` });
            continue;
          }
          styles[dstId] = {
            ...styles[srcId],
            id: dstId,
            name: typeof action.name === 'string' ? action.name : dstId,
            ...buildStylePatchFromAction(action),
          };
          break;
        }
        case 'delete_style': {
          const styleId = String(action.styleId);
          if (styleId === 'default-body') {
            failed.push({ op: action.op, reason: `Cannot delete built-in style 'default-body'` });
            continue;
          }
          const styles = ctx.documentState.styles;
          if (!styles || !Object.prototype.hasOwnProperty.call(styles, styleId)) {
            failed.push({ op: action.op, reason: `Style '${styleId}' not found` });
            continue;
          }
          delete styles[styleId];
          break;
        }
        case 'find_and_replace': {
          const allFlows = !action.flowId || String(action.flowId).trim() === '*';
          const flowIds = allFlows ? Object.keys(ctx.documentState.flows || {}) : [String(action.flowId).trim()];
          const findStr = String(action.find);
          const replaceStr = String(action.replace ?? '');
          const isRegex = Boolean(action.isRegex);
          const maxReps = typeof action.maxReplacements === 'number' ? action.maxReplacements : 10_000;
          const rx = isRegex ? new RegExp(findStr, 'g') : null;
          let count = 0;

          for (const fid of flowIds) {
            if (count >= maxReps) break;
            const paras = ctx.getFlowParagraphs(fid);
            let dirty = false;
            const next = paras.map((p) => {
              if (count >= maxReps) return p;
              if (rx) {
                rx.lastIndex = 0;
                const updated = p.text.replace(rx, (m) => {
                  if (count >= maxReps) return m;
                  count++;
                  dirty = true;
                  return replaceStr;
                });
                return updated !== p.text ? { ...p, text: updated, spans: [] } : p;
              }
              if (!p.text.includes(findStr)) return p;
              let out = '';
              let rest = p.text;
              let localChanged = false;
              while (count < maxReps) {
                const pos = rest.indexOf(findStr);
                if (pos < 0) break;
                out += rest.slice(0, pos) + replaceStr;
                rest = rest.slice(pos + findStr.length);
                count++;
                localChanged = true;
              }
              out += rest;
              if (localChanged) {
                dirty = true;
                return { ...p, text: out, spans: [] };
              }
              return p;
            });
            if (dirty) {
              ctx.updateFlowParagraphs(fid, next, `AI: ${action.op}`);
            }
          }
          break;
        }
        case 'vocalize_paragraph':
          if (ctx.vocalizeParagraph) {
            ctx.vocalizeParagraph(action);
          } else {
            failed.push({ op: action.op, reason: 'vocalizeParagraph handler not wired' });
            continue;
          }
          break;
        case 'translate_paragraph':
          if (ctx.translateParagraph) {
            ctx.translateParagraph(action);
          } else {
            failed.push({ op: action.op, reason: 'translateParagraph handler not wired' });
            continue;
          }
          break;
        case 'apply_text_span_style': {
          const flowId = typeof action.flowId === 'string' && action.flowId.trim() ? action.flowId.trim() : ctx.activeFlowId;
          const paraId = String(action.paraId);
          const matchText = String(action.matchText);
          const all = Boolean(action.allOccurrences);
          const paras = ctx.getFlowParagraphs(flowId);
          const idx = paras.findIndex((p) => p.id === paraId);
          if (idx < 0) {
            failed.push({ op: action.op, reason: `Paragraph '${paraId}' not found in flow '${flowId}'` });
            continue;
          }
          const target = paras[idx];
          const newSpans = [...(target.spans || [])];
          let searchFrom = 0;
          let added = 0;
          const format: Record<string, unknown> = {};
          if (typeof action.fontFamily === 'string') format.fontFamily = action.fontFamily;
          if (typeof action.fontSizePt === 'number') format.fontSizePt = action.fontSizePt;
          if (typeof action.fontWeight === 'number') format.fontWeight = action.fontWeight;
          if (typeof action.italic === 'boolean') format.italic = action.italic;
          if (typeof action.underline === 'boolean') format.underline = action.underline;
          if (typeof action.trackingEm === 'number') format.trackingEm = action.trackingEm;
          if (typeof action.color === 'string') format.color = action.color;

          while (true) {
            const pos = target.text.indexOf(matchText, searchFrom);
            if (pos < 0) break;
            newSpans.push({ start: pos, end: pos + matchText.length, format } as any);
            added++;
            searchFrom = pos + matchText.length;
            if (!all) break;
          }
          if (added === 0) {
            failed.push({ op: action.op, reason: `Text '${matchText}' not found in paragraph '${paraId}'` });
            continue;
          }
          const next = paras.map((p, i) => (i === idx ? { ...p, spans: newSpans } : p));
          ctx.updateFlowParagraphs(flowId, next, `AI: ${action.op}`);
          break;
        }
        case 'set_sidenote_margin_side':
          ctx.applySettingsPatch({ sidenoteMarginSide: action.side as DocumentSettings['sidenoteMarginSide'] });
          break;
        case 'assign_master_page': {
          if (ctx.setSectionProperties) {
            ctx.setSectionProperties(action);
          } else {
            (ctx.documentState as any).assignedMasterPages = {
              ...((ctx.documentState as any).assignedMasterPages || {}),
              [String(action.sectionId ?? action.sectionIndex ?? 0)]: String(action.masterPageId),
            };
          }
          break;
        }
        case 'set_section_properties':
          if (ctx.setSectionProperties) {
            ctx.setSectionProperties(action);
          } else {
            const sections = ((ctx.documentState as any).sections ?? ((ctx.documentState as any).sections = [])) as Array<Record<string, unknown>>;
            const idx = typeof action.sectionIndex === 'number' ? action.sectionIndex : 0;
            if (!sections[idx]) sections[idx] = {};
            sections[idx] = { ...sections[idx], ...action };
          }
          break;
        case 'set_cover_and_frontmatter': {
          const patch: Partial<DocumentSettings> = {};
          if (typeof action.title === 'string') patch.title = action.title;
          if (typeof action.author === 'string') patch.author = action.author;
          if (typeof action.coverSubtitle === 'string') patch.coverSubtitle = action.coverSubtitle;
          if (typeof action.coverBinding === 'string') patch.coverBinding = action.coverBinding as DocumentSettings['coverBinding'];
          if (typeof action.suppressFirstPageHeader === 'boolean') {
            const cur = ctx.documentState.settings?.runningHeader ?? {
              rectoRule: 'CurrentSectionTitle' as const,
              versoRule: 'DocumentTitle' as const,
            };
            patch.runningHeader = { ...cur, suppressFirstPage: action.suppressFirstPageHeader };
          }
          ctx.applySettingsPatch(patch);
          break;
        }
        case 'delete_grep_rule': {
          const rules = ctx.documentState.grepRules ?? [];
          const id = String(action.id);
          const next = rules.filter((r) => r.id !== id);
          if (next.length === rules.length) {
            failed.push({ op: action.op, reason: `GREP rule '${id}' not found` });
            continue;
          }
          ctx.documentState.grepRules = next;
          break;
        }
        case 'toggle_grep_rule': {
          const rules = ctx.documentState.grepRules ?? [];
          const id = String(action.id);
          const rule = rules.find((r) => r.id === id);
          if (!rule) {
            failed.push({ op: action.op, reason: `GREP rule '${id}' not found` });
            continue;
          }
          rule.enabled = Boolean(action.enabled);
          break;
        }
        case 'add_preflight_waiver': {
          const existing = ctx.documentState.settings?.preflightWaivers ?? [];
          const code = String(action.code);
          const entry = { code, reason: typeof action.reason === 'string' ? action.reason : '' };
          const idx = existing.findIndex((w) => w.code === code);
          const next = idx >= 0 ? existing.map((w, i) => (i === idx ? entry : w)) : [...existing, entry];
          ctx.applySettingsPatch({ preflightWaivers: next });
          break;
        }
        case 'set_gematria_format':
          ctx.applySettingsPatch({ gematriaFormat: action.format as DocumentSettings['gematriaFormat'] });
          break;
        default:
          failed.push({ op: action.op, reason: `Unsupported IR op '${action.op}'` });
          continue;
      }
      appliedCount++;
    } catch (err: any) {
      failed.push({ op: action.op, reason: err?.message ?? String(err) });
    }
  }

  return { appliedCount, failed, createdParaIds };
}

export interface IrDiffPreviewItem {
  index: number;
  op: string;
  label: string;
  before?: string;
  after?: string;
}

/**
 * Computes human-readable before -> after preview labels for validated IR ops
 * before the user applies them to the live document.
 */
export function computeIrDiffPreview(
  actions: AiIrOp[],
  documentState: MultiFlowDocumentState,
  lang: 'he' | 'en' = 'he'
): IrDiffPreviewItem[] {
  const s = documentState.settings;
  const styles = documentState.styles || {};
  return actions.map((action, index) => {
    const label = describeAiIrOp(action, lang);
    let before: string | undefined;
    let after: string | undefined;
    switch (action.op) {
      case 'set_page_size':
        before = s ? `${s.pageWidthMm}x${s.pageHeightMm}mm` : undefined;
        after = `${action.widthMm}x${action.heightMm}mm`;
        break;
      case 'set_margins':
        before = s ? `${s.marginTopMm}/${s.marginBottomMm}/${s.marginInsideMm}/${s.marginOutsideMm}mm` : undefined;
        after = `${action.topMm ?? s?.marginTopMm ?? '-'}/${action.bottomMm ?? s?.marginBottomMm ?? '-'}/${action.insideMm ?? s?.marginInsideMm ?? '-'}/${action.outsideMm ?? s?.marginOutsideMm ?? '-'}mm`;
        break;
      case 'set_columns':
        before = s ? String(s.columns) : undefined;
        after = String(action.count);
        break;
      case 'set_baseline_grid':
        before = s ? `${s.baselineGridPt}pt` : undefined;
        after = `${action.gridPt}pt`;
        break;
      case 'set_template':
        before = documentState.templateType;
        after = String(action.templateType);
        break;
      case 'update_style': {
        const st = styles[String(action.styleId)] as Record<string, unknown> | undefined;
        if (st && typeof action.fontSizePt === 'number') {
          before = `${st.fontSizePt ?? '-'}pt`;
          after = `${action.fontSizePt}pt`;
        } else if (st && typeof action.fontFamily === 'string') {
          before = String(st.fontFamily ?? '-');
          after = action.fontFamily;
        }
        break;
      }
      case 'set_gematria_format':
        before = s?.gematriaFormat;
        after = String(action.format);
        break;
      case 'find_and_replace': {
        const findStr = String(action.find ?? '');
        let hits = 0;
        if (findStr) {
          const allFlows = !action.flowId || String(action.flowId) === '*';
          const flowIds = allFlows ? Object.keys(documentState.flows || {}) : [String(action.flowId)];
          for (const fid of flowIds) {
            for (const p of documentState.flows[fid] || []) {
              if (action.isRegex) {
                try {
                  const m = p.text.match(new RegExp(findStr, 'g'));
                  if (m) hits += m.length;
                } catch {
                  // ignore invalid preview regex
                }
              } else if (p.text.includes(findStr)) {
                hits += p.text.split(findStr).length - 1;
              }
            }
          }
        }
        before = lang === 'en' ? `${hits} matches` : `${hits} התאמות`;
        after = `"${action.replace ?? ''}"`;
        break;
      }
      default:
        break;
    }
    return { index, op: action.op, label, before, after };
  });
}

/**
 * Attempts to capture the active rendered page DOM node as a real PNG data URL via SVG foreignObject.
 * Returns `null` if the browser environment blocks canvas export or has no rendered page sheet.
 * Never fabricates or returns a placeholder image.
 */
export async function captureActivePageScreenshotBase64(
  pageEl: HTMLElement | null
): Promise<string | null> {
  if (!pageEl || typeof document === 'undefined' || typeof Image === 'undefined') {
    return null;
  }
  const rect = pageEl.getBoundingClientRect();
  const width = Math.round(rect.width);
  const height = Math.round(rect.height);
  if (width < 20 || height < 20) return null;

  const maxSide = 960;
  const scale = Math.min(1, maxSide / Math.max(width, height));
  const outW = Math.max(1, Math.round(width * scale));
  const outH = Math.max(1, Math.round(height * scale));

  try {
    const clone = pageEl.cloneNode(true) as HTMLElement;
    clone.querySelectorAll('script, iframe, object, embed').forEach((n) => n.remove());
    clone.setAttribute('xmlns', 'http://www.w3.org/1999/xhtml');
    clone.style.margin = '0';
    clone.style.transform = 'none';
    const serialized = new XMLSerializer().serializeToString(clone);
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><foreignObject width="100%" height="100%">${serialized}</foreignObject></svg>`;
    const svgDataUrl = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;

    const img = new Image();
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('screenshot timeout')), 2000);
      img.onload = () => {
        clearTimeout(timer);
        resolve();
      };
      img.onerror = () => {
        clearTimeout(timer);
        reject(new Error('screenshot render error'));
      };
      img.src = svgDataUrl;
    });

    const canvas = document.createElement('canvas');
    canvas.width = outW;
    canvas.height = outH;
    const ctx2d = canvas.getContext('2d');
    if (!ctx2d) return null;
    ctx2d.fillStyle = '#ffffff';
    ctx2d.fillRect(0, 0, outW, outH);
    ctx2d.drawImage(img, 0, 0, outW, outH);
    return canvas.toDataURL('image/png');
  } catch {
    return null;
  }
}
