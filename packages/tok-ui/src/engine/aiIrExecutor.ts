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
}

export function buildAiDocumentSnapshot(input: AiSnapshotInput): Record<string, unknown> {
  const { documentState, activeFlowId, activePageIndex, pageCount, preflightStatus } = input;
  const s = documentState.settings;

  const flowsSummary: Record<string, unknown> = {};
  for (const [flowId, paras] of Object.entries(documentState.flows || {})) {
    const list = Array.isArray(paras) ? paras : [];
    flowsSummary[flowId] = {
      paragraphCount: list.length,
      paragraphs: list.slice(0, MAX_PARAS_PER_FLOW_IN_SNAPSHOT).map((p) => ({
        id: p.id,
        styleId: p.styleId,
        textPreview:
          p.text.length > MAX_TEXT_PREVIEW_CHARS
            ? `${p.text.slice(0, MAX_TEXT_PREVIEW_CHARS)}...`
            : p.text,
        ...(p.patch ? { patch: p.patch } : {}),
      })),
    };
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
}

export interface AiIrExecutionResult {
  appliedCount: number;
  failed: Array<{ op: string; reason: string }>;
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
        default:
          failed.push({ op: action.op, reason: `Unsupported IR op '${action.op}'` });
          continue;
      }
      appliedCount++;
    } catch (err: any) {
      failed.push({ op: action.op, reason: err?.message ?? String(err) });
    }
  }

  return { appliedCount, failed };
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
