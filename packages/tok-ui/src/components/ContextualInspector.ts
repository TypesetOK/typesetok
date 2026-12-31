import {
  SelectionMode,
  DocumentSettings,
  TextFrameData,
  TypographySettings,
  FootnoteApparatusConfigData,
  FootnoteNumberingStyle,
  GrepRuleData,
  MultiFlowAnchorLink,
  PageNumberingSettings,
  PageNumberingMethod,
  PageNumberingPlacement,
  PageNumberOrnamentId,
  createDefaultPageNumbering
} from '../types';
import { getBuiltinGrepRules, getDefaultMultiApparatusConfigs } from '../engine/documentBridge';
import type { PreflightReport } from '../engine/typesetBridge';
import { IconName } from '../icons';
import { t, tf, i18n } from '../i18n';
import { el, icon, button, iconButton, switchRow, segmented, selectField } from '../ui';
import { DOCUMENT_FONTS, DEFAULT_DOCUMENT_FONT, FONT_WEIGHT_BOLD, FONT_WEIGHT_REGULAR, getAvailableFonts, onFontsChanged } from '../fonts';
import { createFontPicker } from './FontPicker';
import {
  VECTOR_ORNAMENTS,
  ORNAMENT_COLOR_PRESETS,
  OrnamentAlignmentMode,
  OrnamentPlacementMode,
  OrnamentRefData,
  ParagraphStylePatch,
  findVectorOrnament,
  getFootnoteSeparatorOrnaments,
  getVectorOrnamentAspectRatio,
  normalizeOrnamentPlacement,
  renderInlineOrnamentSvg
} from 'tok-story-editor';
import {
  TORAH_BINDINGS,
  TORAH_BINDING_ORDER,
  resolveRecentBookCover,
  resizeCoverImageFile,
  type TorahBindingChoice
} from '../utils/torahCover';

/**
 * Parses a scrubber field such as "11.5 pt", "-3 מ"מ" or "12,5". Returns null when no
 * number is present. (parseInt used to truncate 11.5pt to 11 on every edit/drag.)
 */
export function parseScrubberValue(text: string): number | null {
  const m = String(text).replace(',', '.').match(/-?\d+(?:\.\d+)?/);
  if (!m) return null;
  const v = parseFloat(m[0]);
  return Number.isFinite(v) ? v : null;
}

/** Clamps to [min, max] and rounds to one decimal place. */
export function clampScrubberValue(v: number, min: number, max: number): number {
  return Math.round(Math.max(min, Math.min(max, v)) * 10) / 10;
}

export function formatScrubberValue(v: number, unit: string): string {
  return `${Math.round(v * 10) / 10} ${unit}`;
}

export type ManualMarkType = 'dibur' | 'citation' | 'rashi' | 'bold' | 'highlight' | 'clear';
export type InspectorTab = 'numbering' | 'document' | 'frame' | 'typography' | 'marking' | 'advanced';
export type InspectorPanelMode = 'steps' | 'settings';

export interface InspectorCallbacks {
  onDocumentChange: (settings: Partial<DocumentSettings>) => void;
  onFrameChange: (geometry: Partial<TextFrameData>) => void;
  onTypographyChange: (typo: Partial<TypographySettings>) => void;
  onSyncStyleToken: () => void;
  onNormalizeNiqqud: () => void;
  onOpenTextCleanup?: () => void;
  onOpenNakdan?: () => void;
  onManualMark?: (markType: ManualMarkType) => void;
  onAlignFrames: (alignType: string) => void;
  onOpenSettings?: () => void;
  onOpenWhatsNew?: () => void;
  onToggleCollapse?: (collapsed: boolean) => void;
  onGrepRulesChange?: (rules: GrepRuleData[]) => void;
  onFootnoteApparatusesChange?: (apparatuses: FootnoteApparatusConfigData[]) => void;
  onMultiFlowAnchorsChange?: (anchors: MultiFlowAnchorLink[]) => void;
  onOpenSacredPages?: () => void;
  onOpenTorahIndex?: () => void;
  onOpenOrnamentsPicker?: () => void;
  onInsertImageFromFile?: () => void;
  onOpenImageProperties?: () => void;
  onOpenTableEditor?: () => void;
  onImageInlineChange?: (patch: { wrapMode?: string; marginMm?: number; borderWidthPt?: number; opacity?: number }) => void;
  onDeleteSelectedImage?: () => void;
  onTableInlineChange?: (patch: { borderStyle?: string; cellPaddingPt?: number }) => void;
  onInsertSectionDivider?: (dividerText: string, label: string) => void;
  onInsertVectorOrnament?: (ornamentId: string, label: string) => void;
  onOrnamentInlineChange?: (paraId: string, patch: Partial<OrnamentRefData>) => void;
  onOrnamentDelete?: (paraId: string) => void;
  onOrnamentMove?: (paraId: string, direction: 'up' | 'down') => void;
  onApplyTemplate?: (templateId: string) => void;
  onPreviewTemplate?: (templateId: string | null) => void;
  onPanelModeChange?: (mode: InspectorPanelMode) => void;
  onOpenTableOfContents?: () => void;
}

const FLOW_COLORS: Record<string, string> = { gemara: '#1E4A9E', rashi: '#B45309', tosafot: '#15803D', notes: '#7C3AED' };

export class ContextualInspector {
  public element: HTMLElement;
  private availableFlows: Array<{ id: string; name: string; color?: string }> = [];
  private mode: SelectionMode = 'zero';
  private activeTab: InspectorTab = 'marking';
  private savedScrollTop = 0;
  private callbacks: InspectorCallbacks;
  private isCollapsed = false;
  private wizardStep = 1;
  private panelMode: InspectorPanelMode = 'steps';
  private completedWizardSteps: Set<number> = new Set();
  private activeTemplateId = 'prose';
  private renderedStructureSig = '';
  private shellMounted = false;
  private bodyInitialized = false;
  private lastRenderedCollapsed = false;
  private mainCol: HTMLElement | null = null;
  private mainInner: HTMLElement | null = null;
  private collapseBtn: HTMLElement | null = null;
  private stepsTabBtn: HTMLElement | null = null;
  private settingsTabBtn: HTMLElement | null = null;
  private bodyEl: HTMLElement | null = null;
  private railEl: HTMLElement | null = null;
  private stepsExpandBtn: HTMLElement | null = null;
  private lastCollapseDir = '';
  private lastStepsExpandDir = '';
  private railButtons: Map<InspectorTab, { btn: HTMLElement; labelEl: HTMLElement }> = new Map();
  private hoverPreviewTimer: ReturnType<typeof setTimeout> | null = null;
  private activeScrubbers = 0;
  private isPointerDown = false;
  private pendingExternalRender = false;
  private pendingFlushTimer: ReturnType<typeof setTimeout> | null = null;
  private lastMultiFlowSig = '';
  private grepRules: GrepRuleData[] = getBuiltinGrepRules();
  private footnoteApparatuses: FootnoteApparatusConfigData[] = [];
  private multiFlowAnchors: MultiFlowAnchorLink[] = [];
  private flowParagraphSummaries: Record<string, Array<{ id: string; preview: string }>> = {};
  private selectedImageInfo: { assetPath: string; dpi: number; wrapMode: string; marginMm: number; borderWidthPt: number; opacity?: number } | null = null;
  private selectedTableInfo: { paraId?: string; borderStyle: string; cellPaddingPt: number } | null = null;
  private selectedOrnamentInfo: { paraId: string; ornament: OrnamentRefData; patch?: ParagraphStylePatch } | null = null;

  private documentSettings: DocumentSettings = {
    title: 'מסמך ללא שם',
    pageSize: '17x24',
    pageWidthMm: 170,
    pageHeightMm: 240,
    marginTopMm: 18,
    marginBottomMm: 22,
    marginInsideMm: 20,
    marginOutsideMm: 15,
    columns: 1,
    columnGapMm: 5,
    baselineGridPt: 13,
    baselineOffsetPt: 48,
    gematriaFormat: 'talmudic',
    preflightStatus: 'clean',
    pageNumbering: createDefaultPageNumbering(DEFAULT_DOCUMENT_FONT)
  };

  private preflightReport: PreflightReport | null = null;

  private selectedFrame: TextFrameData = {
    id: 'frame-1',
    xMm: 35,
    yMm: 45,
    widthMm: 100,
    heightMm: 140,
    rotationDeg: 0,
    flowId: 'gemara',
    columns: 1,
    columnGapMm: 0,
    insetTopMm: 3,
    insetBottomMm: 3,
    insetRightMm: 4,
    insetLeftMm: 4,
    verticalAlign: 'top',
    nextFrameId: '',
    text: ''
  };

  private typographySettings: TypographySettings = {
    fontFamily: DEFAULT_DOCUMENT_FONT,
    fontSizePt: 15,
    fontWeight: FONT_WEIGHT_REGULAR,
    lineHeightPt: 19,
    paragraphSpacingPt: 8,
    firstLineIndentMm: 0,
    alignment: 'justify',
    styleTokenId: 'main-text',
    styleTokenName: 'טקסט ראשי',
    isOverride: false,
    justification: {
      tier1WordSpacingMin: 85,
      tier1WordSpacingMax: 125,
      tier2OheltaremEnabled: false,
      tier2OheltaremMaxStretch: 120,
      tier2OheltaremLetters: ['א', 'ה', 'ל', 'ת', 'ר', 'ם'],
      tier3MicroTrackingRange: 2
    },
    knuthPlassEnabled: true,
    normalizeNiqqud: true,
    shieldDivineNames: true,
    keepLinesTogether: 2
  };

  constructor(callbacks: InspectorCallbacks) {
    this.callbacks = callbacks;
    this.element = document.createElement('aside');
    this.element.className = 'tok-inspector-bar';
    this.element.dir = i18n.getDirection();
    this.element.setAttribute('aria-label', t('inspAriaLabel'));

    i18n.onChange(() => {
      this.element.dir = i18n.getDirection();
      this.element.setAttribute('aria-label', t('inspAriaLabel'));
      this.render();
    });

    const onPointerRelease = () => {
      if (!this.isPointerDown) return;
      this.isPointerDown = false;
      this.scheduleDeferredExternalRender();
    };
    this.element.addEventListener('pointerdown', () => {
      this.isPointerDown = true;
    }, true);
    this.element.addEventListener('mousedown', () => {
      this.isPointerDown = true;
    }, true);
    window.addEventListener('pointerup', onPointerRelease, true);
    window.addEventListener('mouseup', onPointerRelease, true);
    window.addEventListener('pointercancel', onPointerRelease, true);
    window.addEventListener('blur', onPointerRelease);

    this.element.addEventListener('focusout', (e: FocusEvent) => {
      if (!this.pendingExternalRender || this.activeScrubbers > 0) return;
      const related = e.relatedTarget as Node | null;
      if (related && this.element.contains(related)) return;
      if (this.isPointerDown) return;
      this.scheduleDeferredExternalRender();
    });

    onFontsChanged(() => {
      if (this.panelMode === 'settings' && this.activeTab === 'typography' && !this.isCollapsed) {
        this.renderFromExternalUpdate();
      }
    });
    this.render();
  }

  private scheduleDeferredExternalRender(): void {
    if (!this.pendingExternalRender || this.activeScrubbers > 0 || this.isPointerDown) return;
    if (this.pendingFlushTimer) clearTimeout(this.pendingFlushTimer);
    this.pendingFlushTimer = setTimeout(() => {
      this.pendingFlushTimer = null;
      if (
        this.pendingExternalRender &&
        this.activeScrubbers === 0 &&
        !this.isPointerDown &&
        !this.element.contains(document.activeElement)
      ) {
        this.pendingExternalRender = false;
        this.render();
      }
    }, 0);
  }

  private renderFromExternalUpdate(): void {
    const hasActiveFocus = typeof document !== 'undefined' && this.element.contains(document.activeElement);
    if (this.activeScrubbers > 0 || this.isPointerDown || hasActiveFocus) {
      this.pendingExternalRender = true;
      return;
    }
    this.pendingExternalRender = false;
    this.render();
  }

  public resetForClosedDocument(): void {
    if (this.hoverPreviewTimer) {
      clearTimeout(this.hoverPreviewTimer);
      this.hoverPreviewTimer = null;
    }
    if (this.pendingFlushTimer) {
      clearTimeout(this.pendingFlushTimer);
      this.pendingFlushTimer = null;
    }
    this.activeScrubbers = 0;
    this.isPointerDown = false;
    this.pendingExternalRender = false;
    this.mode = 'zero';
    this.activeTemplateId = 'prose';
    this.preflightReport = null;
    this.flowParagraphSummaries = {};
    this.multiFlowAnchors = [];
    this.lastMultiFlowSig = '';
    this.lastModeSig = '';
    this.documentSettings.title = 'מסמך ללא שם';
    this.documentSettings.coverImage = undefined;
    this.documentSettings.coverSubtitle = undefined;
    this.documentSettings.coverBinding = 'auto';
    this.render();
  }

  public getPanelMode(): InspectorPanelMode {
    return this.panelMode;
  }

  public toggleCollapse(): void {
    this.setCollapsed(!this.isCollapsed);
  }

  public setCollapsed(collapsed: boolean): void {
    this.isCollapsed = collapsed;
    if (this.isCollapsed) {
      this.element.classList.add('tok-collapsed');
    } else {
      this.element.classList.remove('tok-collapsed');
    }
    this.callbacks.onToggleCollapse?.(this.isCollapsed);
    this.render();
  }

  public isInspectorCollapsed(): boolean {
    return this.isCollapsed;
  }

  public setMode(mode: SelectionMode, frameData?: Partial<TextFrameData>, typoData?: Partial<TypographySettings>): void {
    this.mode = mode;
    if (frameData) Object.assign(this.selectedFrame, frameData);
    if (typoData) {
      const { justification: incomingJust, ...restTypo } = typoData;
      Object.assign(this.typographySettings, restTypo);
      if (incomingJust) {
        const prevLetters = this.typographySettings.justification?.tier2OheltaremLetters;
        this.typographySettings.justification = {
          ...this.typographySettings.justification,
          ...incomingJust,
          tier2OheltaremLetters: Array.isArray(incomingJust.tier2OheltaremLetters)
            ? [...incomingJust.tier2OheltaremLetters]
            : Array.isArray(prevLetters)
              ? [...prevLetters]
              : ['א', 'ה', 'ל', 'ת', 'ר', 'ם']
        };
      }
    }
    // Selection changes fire very often (every caret move in the story editor).
    // Rebuilding the whole panel when nothing changed or while interacting can freeze or drop focus.
    const f = this.selectedFrame;
    const typo = this.typographySettings;
    const j = typo.justification;
    const sig = `${mode}|${f.id}|${f.xMm}|${f.yMm}|${f.widthMm}|${f.heightMm}|${f.rotationDeg}|${f.flowId}|${f.columns}|${f.columnGapMm}|${f.verticalAlign}|${f.isLocked ? 1 : 0}|${typo.fontFamily}|${typo.fontSizePt}|${typo.fontWeight}|${typo.lineHeightPt}|${typo.paragraphSpacingPt}|${typo.firstLineIndentMm}|${typo.alignment}|${typo.styleTokenId}|${typo.isOverride ? 1 : 0}|${typo.dropCap ? 1 : 0}|${typo.hangFirstWordLines ?? 0}|${typo.centerLastLine ? 1 : 0}|${typo.knuthPlassEnabled ? 1 : 0}|${typo.normalizeNiqqud ? 1 : 0}|${typo.shieldDivineNames ? 1 : 0}|${typo.keepLinesTogether}|${j?.tier1WordSpacingMin}|${j?.tier1WordSpacingMax}|${j?.tier2OheltaremEnabled ? 1 : 0}|${j?.tier2OheltaremMaxStretch}|${j?.tier2OheltaremLetters?.join('') ?? ''}|${j?.tier3MicroTrackingRange}`;
    if (sig === this.lastModeSig) return;
    const structSig = `${this.panelMode}|${this.activeTab}|${this.mode}|${this.isCollapsed ? 1 : 0}|${this.wizardStep}`;
    if (structSig === this.renderedStructureSig && this.patchVisibleFieldValues()) {
      this.lastModeSig = sig;
      return;
    }
    this.lastModeSig = sig;
    this.renderFromExternalUpdate();
  }

  public getMode(): SelectionMode {
    return this.mode;
  }

  /** Current document setup (shared with the export dialog). */
  public getDocumentSettings(): DocumentSettings {
    return { ...this.documentSettings };
  }

  public setDocumentSettings(settings: Partial<DocumentSettings>): void {
    const entries = Object.entries(settings) as Array<[keyof DocumentSettings, unknown]>;
    const hasMeaningfulChange = entries.some(([k, v]) => {
      if (k === 'justification') return true;
      return this.documentSettings[k] !== v;
    });
    if (!hasMeaningfulChange) return;
    Object.assign(this.documentSettings, settings);
    if (settings.justification) {
      this.typographySettings.justification = {
        ...this.typographySettings.justification,
        ...settings.justification,
        tier2OheltaremLetters: settings.justification.tier2OheltaremLetters
          ? [...settings.justification.tier2OheltaremLetters]
          : [...this.typographySettings.justification.tier2OheltaremLetters]
      };
    }
    if (this.mode === 'zero' || this.mode === 'text-edit') {
      const hasCoverUpdate =
        settings.coverImage !== undefined ||
        settings.coverBinding !== undefined ||
        settings.coverSubtitle !== undefined;
      const structSig = `${this.panelMode}|${this.activeTab}|${this.mode}|${this.isCollapsed ? 1 : 0}|${this.wizardStep}`;
      if (!hasCoverUpdate && structSig === this.renderedStructureSig && this.patchVisibleFieldValues()) {
        return;
      }
      this.renderFromExternalUpdate();
    }
  }

  public setMultiFlowContext(
    flows: Record<string, Array<{ id: string; text?: string }>>,
    anchors: MultiFlowAnchorLink[]
  ): void {
    const summaries: Record<string, Array<{ id: string; preview: string }>> = {};
    for (const [fid, paras] of Object.entries(flows || {})) {
      summaries[fid] = (paras || []).map((p, i) => {
        const clean = (p.text || '').replace(/<[^>]+>/g, '').trim();
        const preview = clean ? `${i + 1}. ${clean.slice(0, 26)}${clean.length > 26 ? '…' : ''}` : `${i + 1}. (פסקה ריקה)`;
        return { id: p.id, preview };
      });
    }
    this.flowParagraphSummaries = summaries;
    this.multiFlowAnchors = [...(anchors || [])];
    if (this.panelMode === 'settings' && this.activeTab === 'advanced' && !this.isCollapsed) {
      const sig = JSON.stringify([summaries, this.multiFlowAnchors]);
      if (sig !== this.lastMultiFlowSig) {
        this.lastMultiFlowSig = sig;
        this.renderFromExternalUpdate();
      }
    }
  }

  public getTypographySettings(): TypographySettings {
    const letters = this.typographySettings.justification?.tier2OheltaremLetters;
    return {
      ...this.typographySettings,
      justification: {
        ...this.typographySettings.justification,
        tier2OheltaremLetters: Array.isArray(letters) ? [...letters] : ['א', 'ה', 'ל', 'ת', 'ר', 'ם']
      }
    };
  }

  public setTypographySettings(typo: Partial<TypographySettings>): void {
    const { justification: incomingJust, ...rest } = typo;
    Object.assign(this.typographySettings, rest);
    if (incomingJust) {
      const prevLetters = this.typographySettings.justification?.tier2OheltaremLetters;
      this.typographySettings.justification = {
        ...this.typographySettings.justification,
        ...incomingJust,
        tier2OheltaremLetters: Array.isArray(incomingJust.tier2OheltaremLetters)
          ? [...incomingJust.tier2OheltaremLetters]
          : Array.isArray(prevLetters)
            ? [...prevLetters]
            : ['א', 'ה', 'ל', 'ת', 'ר', 'ם']
      };
    }
    if (this.mode === 'text-edit') {
      this.renderFromExternalUpdate();
    }
  }

  public setDocumentTitle(title: string): void {
    const trimmed = title.trim();
    if (!trimmed || this.documentSettings.title === trimmed) return;
    this.documentSettings.title = trimmed;
    if (this.mode === 'zero') {
      this.render();
    }
  }

  public setPreflightReport(report: PreflightReport | null): void {
    this.preflightReport = report;
    if (report) {
      this.documentSettings.preflightStatus =
        report.overall_status === 'Fail'
          ? 'error'
          : report.overall_status === 'Warning'
          ? 'warning'
          : 'clean';
    }
  }

  public getSelectedFrameId(): string {
    return this.selectedFrame.id;
  }

  public setSelectedImage(info: { assetPath: string; dpi: number; paragraphId?: string } | null): void {
    this.selectedImageInfo = info ? { ...info, wrapMode: 'Inline', marginMm: 3, borderWidthPt: 0, opacity: 100 } : null;
    if (info) {
      this.selectedTableInfo = null;
      this.selectedOrnamentInfo = null;
    }
    this.render();
  }

  public setSelectedTable(info: { paraId?: string } | null): void {
    this.selectedTableInfo = info ? { ...info, borderStyle: 'all', cellPaddingPt: 4 } : null;
    if (info) {
      this.selectedImageInfo = null;
      this.selectedOrnamentInfo = null;
    }
    this.render();
  }

  public setSelectedOrnament(
    info: { paraId: string; ornament: OrnamentRefData; patch?: ParagraphStylePatch } | null
  ): void {
    this.selectedOrnamentInfo = info
      ? {
          paraId: info.paraId,
          ornament: { ...info.ornament },
          patch: info.patch ? { ...info.patch } : undefined
        }
      : null;
    if (info) {
      this.selectedImageInfo = null;
      this.selectedTableInfo = null;
    }
    this.renderFromExternalUpdate();
  }

  public setActiveTemplate(templateId: string): void {
    if (!templateId || this.activeTemplateId === templateId) return;
    this.activeTemplateId = templateId;
    if (this.panelMode === 'steps') {
      this.render();
    }
  }

  public setFlows(flows: Array<{ id: string; name: string; color?: string }>): void {
    this.availableFlows = flows;
    if (this.mode === 'text-frame' || this.mode === 'text-edit') {
      this.render();
    }
  }

  public setGrepRules(rules?: GrepRuleData[]): void {
    const presets = getBuiltinGrepRules();
    if (!rules || rules.length === 0) {
      this.grepRules = presets;
    } else {
      const merged = [...rules];
      for (const preset of presets) {
        if (!merged.some((r) => r.id === preset.id)) {
          merged.push(preset);
        }
      }
      this.grepRules = merged;
    }
    this.render();
  }

  public getGrepRules(): GrepRuleData[] {
    return [...this.grepRules];
  }

  public setFootnoteApparatuses(apparatuses?: FootnoteApparatusConfigData[]): void {
    this.footnoteApparatuses = apparatuses ? [...apparatuses] : [];
    this.render();
  }

  public getFootnoteApparatuses(): FootnoteApparatusConfigData[] {
    return [...this.footnoteApparatuses];
  }

  private flowName(flowId: string): string {
    const canonical = (flowId === 'main' || flowId === 'primary') ? 'gemara' : flowId;
    const fromAvailable = this.availableFlows.find((f) => f.id === canonical || f.id === flowId);
    if (fromAvailable?.name) return fromAvailable.name;
    const keys: Record<string, string> = { gemara: 'inspFlowGemara', rashi: 'inspFlowRashi', tosafot: 'inspFlowTosafot', notes: 'inspFlowNotes' };
    return keys[canonical] ? t(keys[canonical]) : (keys[flowId] ? t(keys[flowId]) : flowId);
  }

  private getContainer(): HTMLElement {
    return this.element.querySelector<HTMLElement>('.tok-inspector-body') || this.element;
  }

  private lastModeSig = '';

  private lastNonScrubberSig = '';

  private computeNonScrubberSig(): string {
    const t = this.typographySettings;
    const d = this.documentSettings;
    return JSON.stringify([
      this.selectedFrame,
      t.fontFamily,
      t.fontWeight,
      t.alignment,
      t.dropCap,
      t.trackingEm,
      t.firstLineIndentMm,
      t.paragraphSpacingPt,
      t.kerning,
      t.direction,
      d.columns,
      d.columnGapMm,
      d.pageSize,
      d.pageWidthMm,
      d.pageHeightMm,
      d.bindingRight,
      d.drawColumnRule,
      t.justification,
    ]);
  }

  private patchVisibleFieldValues(): boolean {
    const nonScrubberSig = this.computeNonScrubberSig();
    if (nonScrubberSig !== this.lastNonScrubberSig) {
      return false;
    }
    const body = this.element.querySelector<HTMLElement>('.tok-inspector-body');
    if (!body) return false;
    const setScrubber = (key: string, val: number, unit: string) => {
      const inp = body.querySelector<HTMLInputElement>(`[data-focus-key="${key}"]`);
      if (inp && document.activeElement !== inp) {
        inp.value = formatScrubberValue(val, unit);
      }
    };
    setScrubber('margin-top', this.documentSettings.marginTopMm, 'מ"מ');
    setScrubber('margin-bottom', this.documentSettings.marginBottomMm, 'מ"מ');
    setScrubber('margin-inside', this.documentSettings.marginInsideMm, 'מ"מ');
    setScrubber('margin-outside', this.documentSettings.marginOutsideMm, 'מ"מ');
    setScrubber('font-size', this.typographySettings.fontSizePt, 'pt');
    setScrubber('line-height', this.typographySettings.lineHeightPt, 'pt');
    return true;
  }

  private getRailTabs(): { id: InspectorTab; label: string; icon: IconName }[] {
    return [
      { id: 'marking', label: t('inspTabMarking'), icon: 'edit' },
      { id: 'typography', label: t('inspTabTypo'), icon: 'typography' },
      { id: 'document', label: t('inspTabDoc'), icon: 'pages' },
      { id: 'numbering', label: t('inspTabNumbering'), icon: 'file' },
      { id: 'frame', label: t('inspTabFrame'), icon: 'frame' },
      { id: 'advanced', label: t('inspTabAdvanced'), icon: 'settings' }
    ];
  }

  /** Mounts the persistent main pane + tool rail once so toggling only animates content. */
  private ensureShell(): void {
    if (this.shellMounted) return;
    this.shellMounted = true;

    this.mainCol = el('div', 'tok-inspector-main', { id: 'tok-inspector-main' });
    this.mainInner = el('div', 'tok-inspector-main-inner');

    const topBar = el('div', 'tok-inspector-top-bar');
    this.collapseBtn = el('button', 'tok-btn tok-btn-ghost tok-insp-toggle-btn', {
      type: 'button',
      title: t('inspCollapse'),
      'aria-label': t('inspCollapse')
    });
    this.collapseBtn.addEventListener('click', () => this.toggleCollapse());
    topBar.appendChild(this.collapseBtn);

    const modeSeg = el('div', 'tok-seg tok-seg-compact', { role: 'tablist', 'aria-label': 'מצב פאנל עיצוב' });
    this.stepsTabBtn = el('button', 'tok-seg-btn', {
      type: 'button',
      role: 'tab',
      'aria-selected': String(this.panelMode === 'steps'),
      'aria-pressed': String(this.panelMode === 'steps')
    }, 'צעד אחר צעד');
    this.stepsTabBtn.addEventListener('click', () => {
      if (this.panelMode !== 'steps') {
        this.panelMode = 'steps';
        this.savedScrollTop = 0;
        this.render();
        this.callbacks.onPanelModeChange?.('steps');
      }
    });
    this.settingsTabBtn = el('button', 'tok-seg-btn', {
      type: 'button',
      role: 'tab',
      'aria-selected': String(this.panelMode === 'settings'),
      'aria-pressed': String(this.panelMode === 'settings')
    }, 'הגדרות');
    this.settingsTabBtn.addEventListener('click', () => {
      if (this.panelMode !== 'settings') {
        this.panelMode = 'settings';
        this.savedScrollTop = 0;
        this.render();
        this.callbacks.onPanelModeChange?.('settings');
      }
    });
    modeSeg.appendChild(this.stepsTabBtn);
    modeSeg.appendChild(this.settingsTabBtn);
    topBar.appendChild(modeSeg);
    this.mainInner.appendChild(topBar);

    this.bodyEl = el('div', 'tok-inspector-body');
    this.mainInner.appendChild(this.bodyEl);
    this.mainCol.appendChild(this.mainInner);

    this.railEl = el('nav', 'tok-insp-rail', { 'aria-label': t('inspInspectorTitle') });
    this.stepsExpandBtn = el('button', 'tok-btn tok-btn-ghost tok-insp-toggle-btn', {
      type: 'button',
      title: t('inspExpand'),
      'aria-label': t('inspExpand')
    });
    this.stepsExpandBtn.addEventListener('click', () => this.toggleCollapse());

    for (const tab of this.getRailTabs()) {
      const btn = el('button', 'tok-rail-btn', {
        type: 'button',
        'data-insp-tab': tab.id,
        'aria-controls': 'tok-inspector-main',
        title: tab.label
      });
      btn.appendChild(icon(tab.icon, 20));
      const labelEl = el('span', undefined, undefined, tab.label);
      btn.appendChild(labelEl);
      btn.addEventListener('click', () => {
        if (this.panelMode === 'settings' && this.activeTab === tab.id && !this.isCollapsed) {
          this.setCollapsed(true);
          return;
        }
        const modeChanged = this.panelMode !== 'settings';
        this.panelMode = 'settings';
        this.activeTab = tab.id;
        this.savedScrollTop = 0;
        if (modeChanged) this.callbacks.onPanelModeChange?.('settings');
        if (this.isCollapsed) {
          this.setCollapsed(false);
        } else {
          this.render();
        }
      });
      this.railButtons.set(tab.id, { btn, labelEl });
      this.railEl.appendChild(btn);
    }

    this.element.appendChild(this.mainCol);
    this.element.appendChild(this.railEl);
  }

  private syncTopBar(): void {
    if (this.collapseBtn) {
      this.collapseBtn.setAttribute('title', t('inspCollapse'));
      this.collapseBtn.setAttribute('aria-label', t('inspCollapse'));
      const dir = i18n.getDirection();
      if (this.lastCollapseDir !== dir) {
        this.lastCollapseDir = dir;
        this.collapseBtn.innerHTML = '';
        const collapseIcon: IconName = dir === 'rtl' ? 'chevronLeft' : 'chevronRight';
        this.collapseBtn.appendChild(icon(collapseIcon, 16));
      }
    }
    this.stepsTabBtn?.setAttribute('aria-selected', String(this.panelMode === 'steps'));
    this.stepsTabBtn?.setAttribute('aria-pressed', String(this.panelMode === 'steps'));
    this.settingsTabBtn?.setAttribute('aria-selected', String(this.panelMode === 'settings'));
    this.settingsTabBtn?.setAttribute('aria-pressed', String(this.panelMode === 'settings'));
  }

  private syncRail(): void {
    if (!this.railEl) return;
    this.railEl.setAttribute('aria-label', t('inspInspectorTitle'));

    const isStepsCollapsed = this.panelMode === 'steps' && this.isCollapsed;
    if (this.stepsExpandBtn) {
      if (isStepsCollapsed) {
        this.stepsExpandBtn.setAttribute('title', t('inspExpand'));
        this.stepsExpandBtn.setAttribute('aria-label', t('inspExpand'));
        const dir = i18n.getDirection();
        if (this.lastStepsExpandDir !== dir) {
          this.lastStepsExpandDir = dir;
          this.stepsExpandBtn.innerHTML = '';
          this.stepsExpandBtn.appendChild(icon(dir === 'rtl' ? 'chevronRight' : 'chevronLeft', 16));
        }
        if (!this.stepsExpandBtn.parentElement) {
          this.railEl.appendChild(this.stepsExpandBtn);
        }
      } else if (this.stepsExpandBtn.parentElement) {
        this.stepsExpandBtn.remove();
      }
    }

    const showTabs = this.panelMode === 'settings';
    for (const tab of this.getRailTabs()) {
      const entry = this.railButtons.get(tab.id);
      if (!entry) continue;
      entry.btn.style.display = showTabs ? '' : 'none';
      entry.btn.setAttribute('title', tab.label);
      entry.btn.setAttribute('aria-label', tab.label);
      entry.labelEl.textContent = tab.label;
      const isActive = !this.isCollapsed && this.panelMode === 'settings' && this.activeTab === tab.id;
      entry.btn.setAttribute('aria-pressed', String(isActive));
      entry.btn.setAttribute('aria-expanded', String(isActive));
    }
  }

  private render(): void {
    this.lastModeSig = '';
    this.lastNonScrubberSig = this.computeNonScrubberSig();
    this.renderedStructureSig = `${this.panelMode}|${this.activeTab}|${this.mode}|${this.isCollapsed ? 1 : 0}|${this.wizardStep}`;

    const wasCollapsed = this.lastRenderedCollapsed;
    this.lastRenderedCollapsed = this.isCollapsed;

    this.ensureShell();

    if (this.bodyEl && !wasCollapsed && !this.isCollapsed) {
      this.savedScrollTop = this.bodyEl.scrollTop;
    }

    this.element.classList.toggle('tok-collapsed', this.isCollapsed);
    this.element.classList.toggle('tok-insp-no-rail', this.panelMode === 'steps' && !this.isCollapsed);
    this.mainCol?.setAttribute('aria-hidden', String(this.isCollapsed));

    this.syncTopBar();
    this.syncRail();

    // Keep existing body DOM mounted while collapsing so the content slides closed smoothly.
    if (this.isCollapsed && this.bodyInitialized) {
      return;
    }
    if (!this.bodyEl) return;

    const body = this.bodyEl;
    body.innerHTML = '';
    this.bodyInitialized = true;

    if (this.panelMode === 'steps') {
      this.renderStepByStepWizard(body);
    } else {
      this.renderContextHeader(body);
      if (this.selectedOrnamentInfo) {
        this.appendContextualOrnamentCard(body);
      } else if (this.mode === 'image-frame' && this.selectedImageInfo) {
        this.appendContextualImageCard(body);
      } else if (this.selectedTableInfo) {
        this.appendContextualTableCard(body);
      }
      if (this.activeTab === 'marking') {
        this.appendManualMarkingSection(body);
      }
      if (this.activeTab === 'typography') {
        this.appendTypographySection(body);
      }
      if (this.activeTab === 'document') {
        this.appendDocumentSection(body);
      }
      if (this.activeTab === 'numbering') {
        this.appendPageNumberingCard(body);
      }
      if (this.activeTab === 'frame') {
        this.appendFrameSection(body);
      }
      if (this.activeTab === 'advanced') {
        this.appendMultiFlowLinksCard(body);
        this.appendLiveGrepCard(body);
        this.appendMultiApparatusCard(body);
      }
    }
    body.appendChild(el('div', 'tok-insp-spacer'));

    if (this.savedScrollTop > 0) {
      body.scrollTop = this.savedScrollTop;
    }
  }

  private createTipQ(tipText: string): HTMLElement {
    return el('span', 'tok-tip-q', {
      tabindex: '0',
      role: 'note',
      'aria-label': tipText,
      'data-tip': tipText,
      title: tipText
    }, '?');
  }

  private renderStepByStepWizard(body: HTMLElement): void {
    const wrap = el('div', 'tok-wiz-steps-wrap');
    const doneCount = this.completedWizardSteps.size;

    const progBox = el('div', 'tok-wiz-prog-box');
    const progRow = el('div', 'tok-wiz-prog-row');
    progRow.appendChild(el('span', undefined, { style: 'font-weight:600;font-size:12px;' }, `${doneCount} מתוך 8 שלבים`));
    progRow.appendChild(el('span', undefined, { style: 'font-size:11px;color:var(--tok-text-muted);' }, `${Math.round((doneCount / 8) * 100)}%`));
    progBox.appendChild(progRow);
    const barTrack = el('div', 'tok-wiz-prog-track');
    const barFill = el('div', 'tok-wiz-prog-fill', { style: `width:${(doneCount / 8) * 100}%` });
    barTrack.appendChild(barFill);
    progBox.appendChild(barTrack);
    wrap.appendChild(progBox);

    const steps: { num: number; title: string }[] = [
      { num: 1, title: '1. עיצוב' },
      { num: 2, title: '2. עמוד' },
      { num: 3, title: '3. כותרת עליונה' },
      { num: 4, title: '4. פסקאות' },
      { num: 5, title: '5. סגנונות' },
      { num: 6, title: '6. הערות' },
      { num: 7, title: '7. שער' },
      { num: 8, title: '8. תוכן' }
    ];

    for (const st of steps) {
      const isOpen = this.wizardStep === st.num;
      const isDone = this.completedWizardSteps.has(st.num);
      const card = el('div', `tok-wiz-step-card${isOpen ? ' is-open' : ''}${isDone ? ' is-done' : ''}`);

      const head = el('button', 'tok-wiz-step-head', { type: 'button', 'aria-expanded': String(isOpen) });
      const headLeft = el('span', 'tok-wiz-step-title-wrap');
      headLeft.appendChild(el('span', 'tok-wiz-step-check', undefined, isDone ? '✓' : ''));
      headLeft.appendChild(el('span', undefined, undefined, st.title));
      head.appendChild(headLeft);
      head.appendChild(icon(isOpen ? 'chevronUp' : 'chevronDown', 12));
      head.addEventListener('click', () => {
        this.wizardStep = isOpen ? 0 : st.num;
        this.render();
      });
      card.appendChild(head);

      if (isOpen) {
        const content = el('div', 'tok-wiz-step-body');
        this.populateWizardStepBody(st.num, content);
        const doneBtn = button(isDone ? 'הושלם' : 'סמן שלב כהושלם', {
          className: `tok-btn tok-btn-xs ${isDone ? 'tok-btn-ghost' : 'tok-btn-primary'}`,
          attrs: { style: 'margin-top:8px;align-self:flex-start;' },
          onClick: () => {
            if (isDone) this.completedWizardSteps.delete(st.num);
            else {
              this.completedWizardSteps.add(st.num);
              if (st.num < 8) this.wizardStep = st.num + 1;
            }
            this.render();
          }
        });
        content.appendChild(doneBtn);
        card.appendChild(content);
      }
      wrap.appendChild(card);
    }

    body.appendChild(wrap);
  }

  private populateWizardStepBody(stepNum: number, container: HTMLElement): void {
    if (stepNum === 1) {
      container.appendChild(el('p', 'tok-wiz-hint', undefined, 'העבר עכבר כדי לראות על העמוד, לחץ כדי להחיל'));
      const grid = el('div', 'tok-wiz-tpl-grid');
      const templates: { id: string; title: string; desc: string }[] = [
        { id: 'prose', title: 'ספר קריאה', desc: 'טקסט רציף, טור אחד או שניים' },
        { id: 'notes', title: 'ספר עיון', desc: 'טקסט ראשי עם הערות שוליים בתחתית' },
        { id: 'gemara', title: 'צורת הדף', desc: 'גמרא במרכז, רש״י ותוספות מהצדדים' },
        { id: 'mikraot', title: 'מקראות גדולות', desc: 'ארבעה טורים מקבילים של מקרא ומפרשים' },
        { id: 'bulletin', title: 'עלון שבועי', desc: 'שני טורים מקבילים ומסגרת הודעות בתחתית' }
      ];
      for (const tpl of templates) {
        const card = el('button', `tok-wiz-tpl-card${this.activeTemplateId === tpl.id ? ' is-active' : ''}`, {
          type: 'button',
          'aria-pressed': String(this.activeTemplateId === tpl.id)
        });
        card.appendChild(el('strong', undefined, undefined, tpl.title));
        card.appendChild(el('span', undefined, undefined, tpl.desc));
        card.addEventListener('mouseenter', () => {
          if (this.hoverPreviewTimer) clearTimeout(this.hoverPreviewTimer);
          this.hoverPreviewTimer = setTimeout(() => {
            this.callbacks.onPreviewTemplate?.(tpl.id);
          }, 450);
        });
        card.addEventListener('mouseleave', () => {
          if (this.hoverPreviewTimer) {
            clearTimeout(this.hoverPreviewTimer);
            this.hoverPreviewTimer = null;
          }
          this.callbacks.onPreviewTemplate?.(null);
        });
        card.addEventListener('click', () => {
          if (this.hoverPreviewTimer) {
            clearTimeout(this.hoverPreviewTimer);
            this.hoverPreviewTimer = null;
          }
          this.activeTemplateId = tpl.id;
          this.completedWizardSteps.add(1);
          this.callbacks.onApplyTemplate?.(tpl.id);
          this.render();
        });
        grid.appendChild(card);
      }
      container.appendChild(grid);
    } else if (stepNum === 2) {
      this.appendDocumentSection(container, true);
    } else if (stepNum === 3) {
      const headerOn = this.documentSettings.runningHeaderEnabled ?? true;
      const sw = switchRow('הצג כותרת עליונה', headerOn, (on) => {
        this.documentSettings.runningHeaderEnabled = on;
        this.callbacks.onDocumentChange({ runningHeaderEnabled: on } as Partial<DocumentSettings>);
        this.completedWizardSteps.add(3);
        this.render();
      });
      container.appendChild(sw);
      if (!headerOn) return;

      const rh = this.documentSettings.runningHeader ?? {
        rectoRule: 'CurrentSectionTitle' as const,
        versoRule: 'DocumentTitle' as const,
        rectoFolio: 'OuterMargin' as const,
        versoFolio: 'OuterMargin' as const,
        suppressFirstPage: true,
        separator: ' – ',
      };
      const updateRh = (patch: Partial<NonNullable<DocumentSettings['runningHeader']>>, rerender = false) => {
        const next = { ...rh, ...patch };
        this.documentSettings.runningHeader = next;
        this.callbacks.onDocumentChange({ runningHeader: next } as Partial<DocumentSettings>);
        this.completedWizardSteps.add(3);
        if (rerender) this.render();
      };

      const ruleOptions = [
        { value: 'DocumentTitle', label: 'שם הספר' },
        { value: 'CurrentSectionTitle', label: 'שם הפרק / השער' },
        { value: 'FirstAndLastMarkerRange', label: 'טווח סימנים/פרקים בעמוד (א׳–ג׳)' },
        { value: 'FirstMarkerOnPage', label: 'סימן/פרק ראשון בעמוד' },
        { value: 'LastMarkerOnPage', label: 'סימן/פרק אחרון בעמוד' },
        { value: 'Static', label: 'טקסט קבוע' },
      ];
      // The engine's recto is an odd page, which in a Hebrew book is the left-hand one.
      container.appendChild(el('div', 'tok-inspector-sub', undefined, 'בעמוד השמאלי (אי-זוגי)'));
      container.appendChild(
        selectField(
          'כותרת עמוד ימני (Recto)',
          ruleOptions,
          rh.rectoRule,
          (v) => updateRh({ rectoRule: v as NonNullable<DocumentSettings['runningHeader']>['rectoRule'] }, true)
        )
      );
      if (rh.rectoRule === 'Static') {
        const inp = el('input', 'tok-input', {
          type: 'text',
          value: rh.rectoStatic ?? '',
          placeholder: 'טקסט לכותרת ימין',
        }) as HTMLInputElement;
        inp.onchange = () => updateRh({ rectoStatic: inp.value });
        container.appendChild(inp);
      }

      container.appendChild(el('div', 'tok-inspector-sub', undefined, 'בעמוד הימני (זוגי)'));
      container.appendChild(
        selectField(
          'כותרת עמוד שמאלי (Verso)',
          ruleOptions,
          rh.versoRule,
          (v) => updateRh({ versoRule: v as NonNullable<DocumentSettings['runningHeader']>['versoRule'] }, true)
        )
      );
      if (rh.versoRule === 'Static') {
        const inp = el('input', 'tok-input', {
          type: 'text',
          value: rh.versoStatic ?? '',
          placeholder: 'טקסט לכותרת שמאל',
        }) as HTMLInputElement;
        inp.onchange = () => updateRh({ versoStatic: inp.value });
        container.appendChild(inp);
      }

      container.appendChild(
        switchRow('הסתר כותרת בעמוד פתיחת פרק', rh.suppressFirstPage ?? true, (on) =>
          updateRh({ suppressFirstPage: on })
        )
      );
    } else if (stepNum === 4) {
      this.appendTypographyCard(container);
      this.appendAlignCard(container);
      this.appendJustificationCard(container);
      this.appendDropCapCard(container);
    } else if (stepNum === 5) {
      this.appendStyleTokenCard(container);
      this.appendFlowBreakCard(container);
      this.appendSectionDividerCard(container);
    } else if (stepNum === 6) {
      this.appendMultiApparatusCard(container);
    } else if (stepNum === 7) {
      const tRow = el('div', 'tok-wiz-field-row');
      tRow.appendChild(el('label', undefined, undefined, 'שם הספר בשער'));
      const tIn = el('input', 'tok-input', { type: 'text', value: this.documentSettings.title }) as HTMLInputElement;
      tIn.addEventListener('change', () => {
        if (tIn.value.trim()) {
          this.callbacks.onDocumentChange({ title: tIn.value.trim() });
          this.completedWizardSteps.add(7);
        }
      });
      tRow.appendChild(tIn);
      container.appendChild(tRow);

      const aRow = el('div', 'tok-wiz-field-row');
      aRow.appendChild(el('label', undefined, undefined, t('wizAuthor')));
      const aIn = el('input', 'tok-input', { type: 'text', value: this.documentSettings.author || '' }) as HTMLInputElement;
      aIn.addEventListener('change', () => {
        const trimmed = aIn.value.trim();
        this.documentSettings.author = trimmed || undefined;
        this.callbacks.onDocumentChange({ author: trimmed });
        this.completedWizardSteps.add(7);
      });
      aRow.appendChild(aIn);
      container.appendChild(aRow);

      this.appendCoverControls(container);
    } else if (stepNum === 8) {
      this.appendPageNumberingCard(container);
      if (this.callbacks.onOpenTableOfContents) {
        const tocCard = this.createCard('תוכן עניינים');
        tocCard.appendChild(button('בניית תוכן עניינים', {
          className: 'tok-btn tok-btn-block tok-btn-sm',
          onClick: () => this.callbacks.onOpenTableOfContents?.()
        }));
        container.appendChild(tocCard);
      }
    }
  }

  private renderContextHeader(c: HTMLElement): void {
    if (this.mode === 'text-frame') {
      const flow = this.selectedFrame.flowId;
      c.appendChild(this.createHeader(t('inspSelected'), this.flowName(flow), `${t('inspTextFrame')} · ${this.selectedFrame.id}`, 'frame', FLOW_COLORS[flow]));
    } else if (this.mode === 'text-edit') {
      c.appendChild(this.createHeader(t('inspSelected'), this.typographySettings.styleTokenName, t('inspTypography'), 'typography'));
    } else if (this.mode === 'multi') {
      c.appendChild(this.createHeader(t('inspSelected'), t('inspMulti'), t('inspMultiCount'), 'layers'));
    } else {
      c.appendChild(this.createHeader(t('inspNothingSelected'), this.documentSettings.title, `${t('inspDocTitle')} · ${t('inspDocSubtitle')}`, 'file'));
    }
  }

  // =========================================================================
  // Section 1: Manual Word Marking & Sacred Text Tools
  // =========================================================================
  private appendManualMarkingSection(c: HTMLElement): void {
    const markCard = this.createCard(t('inspMarkingTitle'));
    markCard.appendChild(el('div', 'tok-inspector-sub', undefined, t('inspMarkingSub')));
    const grid = el('div', 'tok-marking-grid');
    const marks: Array<{ id: ManualMarkType; label: string; cls?: string }> = [
      { id: 'dibur', label: t('inspMarkDibur') },
      { id: 'citation', label: t('inspMarkCitation') },
      { id: 'rashi', label: t('inspMarkRashi') },
      { id: 'bold', label: t('inspMarkBold') },
      { id: 'highlight', label: t('inspMarkHighlight') },
      { id: 'clear', label: t('inspMarkClear') }
    ];
    for (const m of marks) {
      grid.appendChild(button(m.label, {
        className: `tok-btn tok-btn-sm ${m.cls || 'tok-btn-secondary'}`,
        attrs: { 'data-manual-mark': m.id },
        onClick: () => this.callbacks.onManualMark?.(m.id)
      }));
    }
    markCard.appendChild(grid);
    c.appendChild(markCard);

    this.appendSectionDividerCard(c);

    const sacredCard = this.createCard(t('inspSacred'));
    sacredCard.appendChild(button(t('menuTextCleanup'), {
      className: 'tok-btn tok-btn-block tok-btn-sm',
      icon: 'sparkle',
      iconSize: 14,
      onClick: () => this.callbacks.onOpenTextCleanup?.()
    }));
    sacredCard.appendChild(button(t('menuNakdan'), {
      className: 'tok-btn tok-btn-block tok-btn-sm',
      icon: 'sparkle',
      iconSize: 14,
      onClick: () => this.callbacks.onOpenNakdan?.()
    }));
    sacredCard.appendChild(button(t('inspNormalize'), {
      className: 'tok-btn tok-btn-block tok-btn-sm',
      icon: 'sparkle',
      iconSize: 14,
      onClick: () => this.callbacks.onNormalizeNiqqud()
    }));
    const isHeSac = i18n.getLanguage() === 'he';
    sacredCard.appendChild(switchRow(isHeSac ? 'נרמול ניקוד קבוע (שמירה ועימוד)' : 'Persistent Niqqud Normalization', Boolean(this.typographySettings.normalizeNiqqud), (v) => {
      this.typographySettings.normalizeNiqqud = v;
      this.callbacks.onTypographyChange({ normalizeNiqqud: v });
    }));
    sacredCard.appendChild(switchRow(t('inspDivineShield'), this.typographySettings.shieldDivineNames, (v) => {
      this.typographySettings.shieldDivineNames = v;
      this.callbacks.onTypographyChange({ shieldDivineNames: v });
    }));
    c.appendChild(sacredCard);
  }

  // =========================================================================
  // Section 2: Document Setup (page size, margins, baseline grid, columns)
  // =========================================================================
  private appendSacredWizardCard(c: HTMLElement): void {
    const card = this.createCard(`אשף עיצוב לספר קודש (שלב ${this.wizardStep} מתוך 4)`);
    const stepLabels = [
      '1. גודל וכריכה',
      '2. טורים ומפריד',
      '3. גופן וחלון פתיחה',
      '4. עמודי שער והקדשה'
    ];
    const desc = el('div', 'tok-inspector-sub', undefined, stepLabels[this.wizardStep - 1]);
    card.appendChild(desc);

    if (this.wizardStep === 1) {
      card.appendChild(button('קבע פורמט ספר קודש קלאסי (17×24 + כריכה מימין)', {
        className: 'tok-btn tok-btn-primary tok-btn-block tok-btn-sm',
        onClick: () => {
          this.documentSettings.pageSize = '17x24';
          this.documentSettings.pageWidthMm = 170;
          this.documentSettings.pageHeightMm = 240;
          this.documentSettings.bindingRight = true;
          this.callbacks.onDocumentChange({
            pageSize: '17x24',
            pageWidthMm: 170,
            pageHeightMm: 240,
            bindingRight: true
          });
          this.render();
        }
      }));
    } else if (this.wizardStep === 2) {
      card.appendChild(button('2 טורים מאוזנים + קו הפרדה + מפריד הערות 33%', {
        className: 'tok-btn tok-btn-primary tok-btn-block tok-btn-sm',
        onClick: () => {
          this.documentSettings.columns = 2;
          this.documentSettings.columnDistribution = 'balanced';
          this.documentSettings.drawColumnRule = true;
          this.documentSettings.footnoteSeparatorPct = 33;
          this.callbacks.onDocumentChange({
            columns: 2,
            columnDistribution: 'balanced',
            drawColumnRule: true,
            footnoteSeparatorPct: 33
          });
          this.render();
        }
      }));
    } else if (this.wizardStep === 3) {
      card.appendChild(button('החל חלון פתיחה (2 שורות) + שורה אחרונה ממורכזת', {
        className: 'tok-btn tok-btn-primary tok-btn-block tok-btn-sm',
        onClick: () => {
          this.typographySettings.hangFirstWordLines = 3;
          this.typographySettings.centerLastLine = true;
          this.callbacks.onTypographyChange({
            hangFirstWordLines: 3,
            centerLastLine: true,
            isOverride: true
          });
          this.render();
        }
      }));
    } else {
      card.appendChild(button('פתח אשף עמודי הקדשה / שער / חוצץ', {
        className: 'tok-btn tok-btn-primary tok-btn-block tok-btn-sm',
        onClick: () => this.callbacks.onOpenSacredPages?.()
      }));
      card.appendChild(button(i18n.getLanguage() === 'he' ? 'הוסף תמונה מהמחשב...' : 'Insert Image from Computer...', {
        className: 'tok-btn tok-btn-secondary tok-btn-block tok-btn-sm',
        attrs: { style: 'margin-top:6px;' },
        onClick: () => this.callbacks.onInsertImageFromFile?.()
      }));
    }

    const nav = el('div', undefined, { style: 'display:flex;justify-content:space-between;gap:6px;margin-top:8px;' });
    nav.appendChild(button('הקודם', {
      className: 'tok-btn tok-btn-sm',
      attrs: { disabled: this.wizardStep <= 1 },
      onClick: () => {
        if (this.wizardStep > 1) {
          this.wizardStep -= 1;
          this.render();
        }
      }
    }));
    nav.appendChild(button(this.wizardStep < 4 ? 'הבא' : 'סיום', {
      className: 'tok-btn tok-btn-sm',
      onClick: () => {
        this.wizardStep = this.wizardStep < 4 ? this.wizardStep + 1 : 1;
        this.render();
      }
    }));
    card.appendChild(nav);
    c.appendChild(card);
  }

  private appendCoverControls(host: HTMLElement): void {
    const isHe = i18n.getLanguage() === 'he';
    const resolved = resolveRecentBookCover({
      name: this.documentSettings.title || 'ספר',
      title: this.documentSettings.title,
      author: this.documentSettings.author,
      templateId: this.documentSettings.templateType,
      coverImage: this.documentSettings.coverImage,
      coverSubtitle: this.documentSettings.coverSubtitle,
      coverBinding: this.documentSettings.coverBinding
    });

    // Preview + active status row
    const previewRow = el('div', 'tok-insp-cover-row');
    const thumb = el('div', 'tok-insp-cover-thumb', {
      'aria-hidden': 'true',
      style: `background:linear-gradient(155deg, ${resolved.binding.bgTop}, ${resolved.binding.bgBottom});`
    });
    if (resolved.kind === 'real' && resolved.imageSrc) {
      const img = el('img', undefined, {
        src: resolved.imageSrc,
        alt: resolved.title,
        referrerpolicy: 'no-referrer'
      });
      img.addEventListener('error', () => img.remove());
      thumb.appendChild(img);
    } else {
      thumb.appendChild(el('span', undefined, {
        style: `width:22px;height:1px;background:${resolved.binding.foil};opacity:0.75;`
      }));
    }
    previewRow.appendChild(thumb);

    const statusCol = el('div', undefined, { style: 'display:flex;flex-direction:column;gap:2px;min-width:0;flex:1;' });
    statusCol.appendChild(el('div', undefined, { style: 'font-size:12px;font-weight:600;color:var(--tok-text-primary);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;' },
      resolved.kind === 'real' ? t('inspCoverRealActive') : (isHe ? resolved.binding.labelHe : resolved.binding.labelEn)
    ));
    statusCol.appendChild(el('div', 'tok-inspector-sub', { style: 'margin:0;' }, t('inspCoverDesc')));
    previewRow.appendChild(statusCol);
    host.appendChild(previewRow);

    // Binding leather color selector
    const currentChoice: TorahBindingChoice = this.documentSettings.coverBinding || 'auto';
    host.appendChild(el('div', 'tok-inspector-sub', undefined, t('inspCoverBinding')));
    const swatches = el('div', 'tok-insp-cover-swatches', { role: 'group', 'aria-label': t('inspCoverBinding') });
    const autoBtn = el('button', 'tok-cover-swatch-btn tok-cover-swatch-auto', {
      type: 'button',
      'aria-pressed': String(currentChoice === 'auto'),
      'data-cover-binding': 'auto',
      title: t('inspCoverBindingAuto')
    }, t('inspCoverBindingAuto'));
    autoBtn.addEventListener('click', () => {
      this.documentSettings.coverBinding = 'auto';
      this.callbacks.onDocumentChange({ coverBinding: 'auto' });
      this.completedWizardSteps.add(7);
      this.render();
    });
    swatches.appendChild(autoBtn);

    for (const bid of TORAH_BINDING_ORDER) {
      const preset = TORAH_BINDINGS[bid];
      const label = isHe ? preset.labelHe : preset.labelEn;
      const btn = el('button', 'tok-cover-swatch-btn', {
        type: 'button',
        'aria-label': label,
        'aria-pressed': String(currentChoice === bid),
        'data-cover-binding': bid,
        title: label,
        style: `background:linear-gradient(155deg, ${preset.bgTop}, ${preset.bgBottom});`
      });
      btn.addEventListener('click', () => {
        this.documentSettings.coverBinding = bid;
        this.callbacks.onDocumentChange({ coverBinding: bid });
        this.completedWizardSteps.add(7);
        this.render();
      });
      swatches.appendChild(btn);
    }
    host.appendChild(swatches);

    // Optional subtitle on cover
    const subWrap = el('div', 'tok-field');
    subWrap.appendChild(el('label', 'tok-field-label', undefined, t('inspCoverSubtitle')));
    const subIn = el('input', 'tok-input', {
      type: 'text',
      value: this.documentSettings.coverSubtitle || '',
      placeholder: t('inspCoverSubtitlePlaceholder'),
      'data-focus-key': 'cover-subtitle'
    }) as HTMLInputElement;
    subIn.addEventListener('change', () => {
      const trimmed = subIn.value.trim();
      this.documentSettings.coverSubtitle = trimmed || undefined;
      this.callbacks.onDocumentChange({ coverSubtitle: trimmed || '' });
      this.completedWizardSteps.add(7);
      this.render();
    });
    subWrap.appendChild(subIn);
    host.appendChild(subWrap);

    // Upload real cover image / remove image
    const fileInput = el('input', 'tok-visually-hidden', {
      type: 'file',
      accept: 'image/png,image/jpeg,image/webp,image/svg+xml',
      'aria-label': t('inspCoverUpload')
    }) as HTMLInputElement;
    fileInput.addEventListener('change', async () => {
      const file = fileInput.files?.[0];
      if (!file) return;
      try {
        const dataUrl = await resizeCoverImageFile(file);
        if (!dataUrl || !dataUrl.startsWith('data:image/')) return;
        this.documentSettings.coverImage = dataUrl;
        this.callbacks.onDocumentChange({ coverImage: dataUrl });
        this.completedWizardSteps.add(7);
        this.render();
      } catch (err) {
        console.warn('[TOK] Failed to read cover image:', err);
      }
    });

    const actionRow = el('div', 'tok-cover-action-row');
    actionRow.appendChild(fileInput);
    actionRow.appendChild(button(resolved.kind === 'real' ? t('inspCoverReplace') : t('inspCoverUpload'), {
      className: 'tok-btn tok-btn-secondary tok-btn-sm',
      icon: 'image',
      iconSize: 13,
      attrs: { 'data-action': 'choose-cover-image' },
      onClick: () => fileInput.click()
    }));
    if (resolved.kind === 'real') {
      actionRow.appendChild(button(t('inspCoverRemove'), {
        className: 'tok-btn tok-btn-ghost tok-btn-sm',
        icon: 'trash',
        iconSize: 13,
        attrs: { 'data-action': 'remove-cover-image' },
        onClick: () => {
          this.documentSettings.coverImage = undefined;
          this.callbacks.onDocumentChange({ coverImage: '' });
          this.render();
        }
      }));
    }
    host.appendChild(actionRow);
  }

  private appendDocumentSection(c: HTMLElement, inSteps = false): void {
    // The step-by-step panel shows page setup only: the cover has its own step.
    if (!inSteps) {
      this.appendSacredWizardCard(c);

      // 0. Shelf Book Cover & Binding
      const coverCard = this.createCard(t('inspCoverTitle'));
      this.appendCoverControls(coverCard);
      c.appendChild(coverCard);
    }

    // 1. Page size
    const sizeCard = this.createCard(t('inspPageSize'));
    const presets = [
      { id: '17x24', name: t('inspPresetSefer'), w: 170, h: 240 },
      { id: 'Crown', name: t('inspPresetCrown'), w: 165, h: 235 },
      { id: 'A4', name: t('inspPresetA4'), w: 210, h: 297 },
      { id: 'B5', name: t('inspPresetB5'), w: 176, h: 250 },
      { id: '15x21', name: t('inspPreset15x21'), w: 150, h: 210 },
      { id: '12x17', name: t('inspPreset12x17'), w: 120, h: 170 },
      { id: 'A5', name: t('inspPresetA5'), w: 148, h: 210 }
    ];
    const sizeOptions = presets.map((p) => ({ value: p.id, label: p.name }));
    if (this.documentSettings.pageSize === 'Custom') sizeOptions.push({ value: 'Custom', label: t('inspPresetCustom') });
    sizeCard.appendChild(selectField(t('inspPageSize'), sizeOptions, this.documentSettings.pageSize, (value) => {
      const found = presets.find((p) => p.id === value);
      if (!found) return;
      this.documentSettings.pageSize = found.id as DocumentSettings['pageSize'];
      this.documentSettings.pageWidthMm = found.w;
      this.documentSettings.pageHeightMm = found.h;
      this.callbacks.onDocumentChange({ pageSize: this.documentSettings.pageSize, pageWidthMm: found.w, pageHeightMm: found.h });
      this.render();
    }));
    sizeCard.appendChild(this.row(
      this.createScrubber(t('inspWidth'), this.documentSettings.pageWidthMm, t('unitMm'), 50, 400, (v) => {
        this.documentSettings.pageWidthMm = v;
        this.callbacks.onDocumentChange({ pageWidthMm: v });
      }),
      this.createScrubber(t('inspHeight'), this.documentSettings.pageHeightMm, t('unitMm'), 50, 500, (v) => {
        this.documentSettings.pageHeightMm = v;
        this.callbacks.onDocumentChange({ pageHeightMm: v });
      })
    ));
    c.appendChild(sizeCard);

    // 2. Graded margins
    const marginCard = this.createCard(t('inspGradedMargins'));
    marginCard.appendChild(this.row(
      this.createScrubber(t('inspTop'), this.documentSettings.marginTopMm, t('unitMm'), 5, 80, (v) => {
        this.documentSettings.marginTopMm = v;
        this.callbacks.onDocumentChange({ marginTopMm: v });
      }),
      this.createScrubber(t('inspBottom'), this.documentSettings.marginBottomMm, t('unitMm'), 5, 80, (v) => {
        this.documentSettings.marginBottomMm = v;
        this.callbacks.onDocumentChange({ marginBottomMm: v });
      })
    ));
    marginCard.appendChild(this.row(
      this.createScrubber(t('inspInside'), this.documentSettings.marginInsideMm, t('unitMm'), 5, 80, (v) => {
        this.documentSettings.marginInsideMm = v;
        this.callbacks.onDocumentChange({ marginInsideMm: v });
      }),
      this.createScrubber(t('inspOutside'), this.documentSettings.marginOutsideMm, t('unitMm'), 5, 80, (v) => {
        this.documentSettings.marginOutsideMm = v;
        this.callbacks.onDocumentChange({ marginOutsideMm: v });
      })
    ));
    c.appendChild(marginCard);

    // 3. Baseline grid
    const gridCard = this.createCard(t('inspBaselineGrid'));
    gridCard.appendChild(this.row(
      this.createScrubber(t('inspLineStep'), this.documentSettings.baselineGridPt, 'pt', 8, 30, (v) => {
        this.documentSettings.baselineGridPt = v;
        this.callbacks.onDocumentChange({ baselineGridPt: v });
      }),
      this.createScrubber(t('inspTopOffset'), this.documentSettings.baselineOffsetPt, 'pt', 0, 100, (v) => {
        this.documentSettings.baselineOffsetPt = v;
        this.callbacks.onDocumentChange({ baselineOffsetPt: v });
      })
    ));
    c.appendChild(gridCard);

    // 3b. Columns & Layout Distribution
    const colCard = this.createCard(t('inspColumnsTitle'));
    colCard.appendChild(el('div', 'tok-inspector-sub', undefined, t('inspColumnsCount')));
    colCard.appendChild(segmented(t('inspColumnsCount'), [
      { id: '1', label: '1' },
      { id: '2', label: '2' },
      { id: '3', label: '3' },
      { id: '4', label: '4' }
    ], String(this.documentSettings.columns || 1), (id) => {
      const columns = Number(id);
      this.documentSettings.columns = columns;
      this.callbacks.onDocumentChange({ columns });
      this.render();
    }, { fill: true }));
    colCard.appendChild(this.createScrubber(t('inspColumnGap'), this.documentSettings.columnGapMm ?? 5, t('unitMm'), 0, 30, (v) => {
      this.documentSettings.columnGapMm = v;
      this.callbacks.onDocumentChange({ columnGapMm: v });
    }));
    colCard.appendChild(el('div', 'tok-inspector-sub', undefined, t('inspColumnDist')));
    colCard.appendChild(segmented(t('inspColumnDist'), [
      { id: 'balanced', label: t('inspColumnBalanced') },
      { id: 'sequential', label: t('inspColumnSequential') }
    ], this.documentSettings.columnDistribution || 'balanced', (id) => {
      const dist = id as 'balanced' | 'sequential';
      this.documentSettings.columnDistribution = dist;
      this.callbacks.onDocumentChange({ columnDistribution: dist });
    }, { fill: true }));
    colCard.appendChild(switchRow(t('inspDrawColumnRule'), Boolean(this.documentSettings.drawColumnRule), (v) => {
      this.documentSettings.drawColumnRule = v;
      this.callbacks.onDocumentChange({ drawColumnRule: v });
    }, { focusKey: 'draw-column-rule' }));
    colCard.appendChild(switchRow('כריכה מימין (ספר עברי)', Boolean(this.documentSettings.bindingRight), (v) => {
      this.documentSettings.bindingRight = v;
      this.callbacks.onDocumentChange({ bindingRight: v });
    }, { focusKey: 'binding-right' }));
    c.appendChild(colCard);
  }

  // =========================================================================
  // Section 3: Frame Geometry, Flow & Alignment
  // =========================================================================
  private appendContextualImageCard(c: HTMLElement): void {
    const info = this.selectedImageInfo;
    if (!info) return;
    const isHe = i18n.getLanguage() === 'he';
    const card = this.createCard(isHe ? 'מאפייני תמונה (הקשר ישיר)' : 'Image Properties');
    if (info.assetPath) {
      card.appendChild(el('div', 'tok-inspector-sub', { dir: 'ltr', style: 'overflow:hidden;text-overflow:ellipsis;white-space:nowrap;' }, `${info.assetPath} (${info.dpi || 300} DPI)`));
    }
    card.appendChild(selectField(isHe ? 'גלישת טקסט סביב תמונה' : 'Text Wrap', [
      { value: 'Inline', label: isHe ? 'בתוך השורה' : 'Inline' },
      { value: 'WrapAround', label: isHe ? 'גלישת טקסט מסביב' : 'Wrap Around' },
      { value: 'WrapLeft', label: isHe ? 'טקסט משמאל' : 'Wrap Left' },
      { value: 'WrapRight', label: isHe ? 'טקסט מימין' : 'Wrap Right' },
      { value: 'TopAndBottom', label: isHe ? 'מעל ומתחת' : 'Top & Bottom' }
    ], info.wrapMode, (val) => {
      info.wrapMode = val;
      this.callbacks.onImageInlineChange?.({ wrapMode: val });
    }));
    card.appendChild(this.row(
      this.createScrubber(isHe ? 'מרווח גלישה' : 'Standoff', info.marginMm, t('unitMm'), 0, 20, (v) => {
        info.marginMm = v;
        this.callbacks.onImageInlineChange?.({ marginMm: v });
      }),
      this.createScrubber(isHe ? 'עובי מסגרת' : 'Border', info.borderWidthPt, 'pt', 0, 10, (v) => {
        info.borderWidthPt = v;
        this.callbacks.onImageInlineChange?.({ borderWidthPt: v });
      })
    ));
    card.appendChild(this.createScrubber(isHe ? 'שקיפות' : 'Opacity', info.opacity ?? 100, '%', 5, 100, (v) => {
      info.opacity = v;
      this.callbacks.onImageInlineChange?.({ opacity: v / 100 });
    }));
    if (this.callbacks.onOpenImageProperties) {
      card.appendChild(button(isHe ? 'עריכת תמונה וחיתוך מלאה...' : 'Full Image & Crop Editor...', {
        className: 'tok-btn tok-btn-secondary tok-btn-block tok-btn-sm',
        onClick: () => this.callbacks.onOpenImageProperties?.()
      }));
    }
    if (this.callbacks.onDeleteSelectedImage) {
      card.appendChild(button(isHe ? 'מחיקת תמונה' : 'Delete Image', {
        className: 'tok-btn tok-btn-block tok-btn-sm',
        attrs: { style: 'margin-top:6px;color:var(--tok-status-error);' },
        onClick: () => this.callbacks.onDeleteSelectedImage?.()
      }));
    }
    c.appendChild(card);
  }

  private appendContextualTableCard(c: HTMLElement): void {
    const info = this.selectedTableInfo;
    if (!info) return;
    const isHe = i18n.getLanguage() === 'he';
    const card = this.createCard(isHe ? 'מאפייני טבלה (הקשר ישיר)' : 'Table Properties');
    card.appendChild(selectField(isHe ? 'גבולות טבלה' : 'Table Borders', [
      { value: 'all', label: isHe ? 'כל הגבולות' : 'All Borders' },
      { value: 'horizontal', label: isHe ? 'קווים אופקיים בלבד' : 'Horizontal Only' },
      { value: 'none', label: isHe ? 'ללא גבולות' : 'No Borders' }
    ], info.borderStyle, (val) => {
      info.borderStyle = val;
      this.callbacks.onTableInlineChange?.({ borderStyle: val });
    }));
    card.appendChild(this.createScrubber(isHe ? 'ריפוד תאים' : 'Cell Padding', info.cellPaddingPt, 'pt', 0, 24, (v) => {
      info.cellPaddingPt = v;
      this.callbacks.onTableInlineChange?.({ cellPaddingPt: v });
    }));
    if (this.callbacks.onOpenTableEditor) {
      card.appendChild(button(isHe ? 'עורך תאי טבלה מלא...' : 'Full Table Editor...', {
        className: 'tok-btn tok-btn-secondary tok-btn-block tok-btn-sm',
        onClick: () => this.callbacks.onOpenTableEditor?.()
      }));
    }
    c.appendChild(card);
  }

  private appendFrameSection(c: HTMLElement): void {

    // 1. Geometry
    const geoCard = this.createCard(t('inspGeometry'));
    geoCard.appendChild(this.row(
      this.createScrubber(t('inspPosX'), this.selectedFrame.xMm, t('unitMm'), 0, 300, (v) => {
        this.selectedFrame.xMm = v;
        this.callbacks.onFrameChange({ id: this.selectedFrame.id, xMm: v });
      }),
      this.createScrubber(t('inspPosY'), this.selectedFrame.yMm, t('unitMm'), 0, 400, (v) => {
        this.selectedFrame.yMm = v;
        this.callbacks.onFrameChange({ id: this.selectedFrame.id, yMm: v });
      })
    ));
    geoCard.appendChild(this.row(
      this.createScrubber(t('inspWidthW'), this.selectedFrame.widthMm, t('unitMm'), 10, 300, (v) => {
        this.selectedFrame.widthMm = v;
        this.callbacks.onFrameChange({ id: this.selectedFrame.id, widthMm: v });
      }),
      this.createScrubber(t('inspHeightH'), this.selectedFrame.heightMm, t('unitMm'), 10, 400, (v) => {
        this.selectedFrame.heightMm = v;
        this.callbacks.onFrameChange({ id: this.selectedFrame.id, heightMm: v });
      })
    ));
    geoCard.appendChild(this.createScrubber(i18n.getLanguage() === 'he' ? 'סיבוב' : 'Rotation', this.selectedFrame.rotationDeg ?? 0, '°', -180, 180, (v) => {
      this.selectedFrame.rotationDeg = v;
      this.callbacks.onFrameChange({ id: this.selectedFrame.id, rotationDeg: v });
    }));

    const isLocked = Boolean(this.selectedFrame.isLocked);
    geoCard.appendChild(button(isLocked ? t('inspUnlockFrame') : t('inspLockFrame'), {
      className: `tok-btn tok-btn-block tok-btn-sm ${isLocked ? 'tok-btn-warning' : 'tok-btn-secondary'}`,
      icon: isLocked ? 'lock' : 'unlock',
      iconSize: 14,
      onClick: () => {
        this.selectedFrame.isLocked = !isLocked;
        this.callbacks.onFrameChange({ id: this.selectedFrame.id, isLocked: this.selectedFrame.isLocked });
        this.render();
      }
    }));
    c.appendChild(geoCard);

    // 2. Flow & threading
    const flowCard = this.createCard(t('inspFlowThreading'));
    const flowList = this.availableFlows.length > 0
      ? this.availableFlows
      : [
          { id: 'gemara', name: this.flowName('gemara') },
          { id: 'rashi', name: this.flowName('rashi') },
          { id: 'tosafot', name: this.flowName('tosafot') },
          { id: 'notes', name: this.flowName('notes') }
        ];
    const flows = flowList.map((f) => ({ value: f.id, label: f.name }));
    flowCard.appendChild(selectField(t('inspFlowThreading'), flows, this.selectedFrame.flowId, (value) => {
      this.selectedFrame.flowId = value as TextFrameData['flowId'];
      this.callbacks.onFrameChange({ id: this.selectedFrame.id, flowId: this.selectedFrame.flowId });
      this.render();
    }));
    flowCard.appendChild(this.row(
      this.createScrubber(t('inspColumns'), this.selectedFrame.columns || 1, '', 1, 6, (v) => {
        const cols = Math.max(1, Math.round(v));
        this.selectedFrame.columns = cols;
        this.callbacks.onFrameChange({ id: this.selectedFrame.id, columns: cols });
      }),
      this.createScrubber(t('inspColumnGap'), this.selectedFrame.columnGapMm ?? 4, t('unitMm'), 0, 30, (v) => {
        this.selectedFrame.columnGapMm = v;
        this.callbacks.onFrameChange({ id: this.selectedFrame.id, columnGapMm: v });
      })
    ));
    const isHeFlow = i18n.getLanguage() === 'he';
    const threadRow = el('div', undefined, { style: 'display:flex;align-items:center;gap:6px;margin-top:6px' });
    threadRow.appendChild(el('span', undefined, { style: 'font-size:12px;color:var(--tok-text-secondary);white-space:nowrap' }, t('inspThreading')));
    const nextInput = el('input', 'tok-input', {
      type: 'text',
      dir: 'ltr',
      placeholder: t('inspNone'),
      style: 'flex:1;min-width:0;height:26px;font-size:12px'
    }) as HTMLInputElement;
    nextInput.value = this.selectedFrame.nextFrameId || '';
    nextInput.addEventListener('change', () => {
      const val = nextInput.value.trim() || undefined;
      this.selectedFrame.nextFrameId = val;
      this.callbacks.onFrameChange({ id: this.selectedFrame.id, nextFrameId: val });
      this.render();
    });
    threadRow.appendChild(nextInput);
    if (this.selectedFrame.nextFrameId) {
      threadRow.appendChild(button(isHeFlow ? 'נתק' : 'Unlink', {
        className: 'tok-btn tok-btn-sm',
        onClick: () => {
          this.selectedFrame.nextFrameId = undefined;
          this.callbacks.onFrameChange({ id: this.selectedFrame.id, nextFrameId: undefined });
          this.render();
        }
      }));
    }
    flowCard.appendChild(threadRow);
    c.appendChild(flowCard);

    // 3. Insets & vertical alignment
    const insetCard = this.createCard(t('inspInsets'));
    insetCard.appendChild(this.row(
      this.createScrubber(t('inspTop'), this.selectedFrame.insetTopMm, t('unitMm'), 0, 30, (v) => {
        this.selectedFrame.insetTopMm = v;
        this.callbacks.onFrameChange({ id: this.selectedFrame.id, insetTopMm: v });
      }),
      this.createScrubber(t('inspBottom'), this.selectedFrame.insetBottomMm, t('unitMm'), 0, 30, (v) => {
        this.selectedFrame.insetBottomMm = v;
        this.callbacks.onFrameChange({ id: this.selectedFrame.id, insetBottomMm: v });
      })
    ));
    const rightInset = this.createScrubber(t('inspRight'), this.selectedFrame.insetRightMm, t('unitMm'), 0, 30, (v) => {
      this.selectedFrame.insetRightMm = v;
      this.callbacks.onFrameChange({ id: this.selectedFrame.id, insetRightMm: v });
    });
    const leftInset = this.createScrubber(t('inspLeft'), this.selectedFrame.insetLeftMm, t('unitMm'), 0, 30, (v) => {
      this.selectedFrame.insetLeftMm = v;
      this.callbacks.onFrameChange({ id: this.selectedFrame.id, insetLeftMm: v });
    });
    insetCard.appendChild(i18n.getDirection() === 'rtl' ? this.row(rightInset, leftInset) : this.row(leftInset, rightInset));

    insetCard.appendChild(el('div', 'tok-inspector-sub', undefined, t('inspVAlign')));
    insetCard.appendChild(segmented(t('inspVAlign'), [
      { id: 'top', label: t('inspTop') },
      { id: 'center', label: t('inspCenter') },
      { id: 'bottom', label: t('inspBottom') },
      { id: 'justify', label: t('inspJustify') }
    ], this.selectedFrame.verticalAlign, (id) => {
      this.selectedFrame.verticalAlign = id;
      this.callbacks.onFrameChange({ id: this.selectedFrame.id, verticalAlign: id });
    }, { fill: true }));
    c.appendChild(insetCard);

    // 3b. Multi-frame alignment & distribution
    const alignDistCard = this.createCard(t('inspAlignDist'));
    const grid = el('div', undefined, { style: 'display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:6px' });
    const actions = [
      { id: 'align-right', label: t('inspAlignRight') },
      { id: 'align-center', label: t('inspAlignCenter') },
      { id: 'align-left', label: t('inspAlignLeft') },
      { id: 'align-top', label: t('inspAlignTop') },
      { id: 'align-middle', label: t('inspAlignMiddle') },
      { id: 'align-bottom', label: t('inspAlignBottom') }
    ];
    for (const a of actions) {
      grid.appendChild(button(a.label, { className: 'tok-btn tok-btn-sm', onClick: () => this.callbacks.onAlignFrames(a.id) }));
    }
    alignDistCard.appendChild(grid);
    alignDistCard.appendChild(button(t('inspDistribute'), {
      className: 'tok-btn tok-btn-primary tok-btn-block tok-btn-sm',
      onClick: () => this.callbacks.onAlignFrames('distribute-v')
    }));
    const isHe = i18n.getLanguage() === 'he';
    alignDistCard.appendChild(button(isHe ? 'פזר אופקית במרווחים שווים' : 'Distribute Horizontally', {
      className: 'tok-btn tok-btn-block tok-btn-sm',
      onClick: () => this.callbacks.onAlignFrames('distribute-h')
    }));
    c.appendChild(alignDistCard);

    // 4. L-Shape & Polygon Frame Geometry
    const polyCard = this.createCard(isHe ? 'צורת מסגרת (L-Shape / מצולע)' : 'L-Shape & Polygon Frame');
    polyCard.appendChild(switchRow(isHe ? 'הפעל מסגרת מצולעת / L-Shape' : 'Enable L-Shape / Polygon', Boolean(this.selectedFrame.isLShaped), (v) => {
      this.selectedFrame.isLShaped = v;
      if (v && (!this.selectedFrame.polygonVertices || this.selectedFrame.polygonVertices.length < 3)) {
        const w = this.selectedFrame.widthMm || 120;
        const h = this.selectedFrame.heightMm || 180;
        this.selectedFrame.polygonVertices = [
          { xMm: 0, yMm: 0 },
          { xMm: w, yMm: 0 },
          { xMm: w, yMm: Math.round(h * 0.45) },
          { xMm: Math.round(w * 0.5), yMm: Math.round(h * 0.45) },
          { xMm: Math.round(w * 0.5), yMm: h },
          { xMm: 0, yMm: h }
        ];
      }
      this.callbacks.onFrameChange({
        id: this.selectedFrame.id,
        isLShaped: this.selectedFrame.isLShaped,
        polygonVertices: this.selectedFrame.polygonVertices
      });
      this.render();
    }));
    if (this.selectedFrame.isLShaped) {
      const w = this.selectedFrame.widthMm || 120;
      const h = this.selectedFrame.heightMm || 180;
      const presetRow = el('div', undefined, { style: 'display:flex;gap:6px;flex-wrap:wrap;' });
      presetRow.appendChild(button(isHe ? 'L ימני' : 'Right L', {
        className: 'tok-btn tok-btn-sm',
        onClick: () => {
          this.selectedFrame.polygonVertices = [
            { xMm: 0, yMm: 0 }, { xMm: w, yMm: 0 }, { xMm: w, yMm: h },
            { xMm: Math.round(w * 0.5), yMm: h }, { xMm: Math.round(w * 0.5), yMm: Math.round(h * 0.45) }, { xMm: 0, yMm: Math.round(h * 0.45) }
          ];
          this.callbacks.onFrameChange({ id: this.selectedFrame.id, isLShaped: true, polygonVertices: this.selectedFrame.polygonVertices });
          this.render();
        }
      }));
      presetRow.appendChild(button(isHe ? 'L שמאלי' : 'Left L', {
        className: 'tok-btn tok-btn-sm',
        onClick: () => {
          this.selectedFrame.polygonVertices = [
            { xMm: 0, yMm: 0 }, { xMm: w, yMm: 0 }, { xMm: w, yMm: Math.round(h * 0.45) },
            { xMm: Math.round(w * 0.5), yMm: Math.round(h * 0.45) }, { xMm: Math.round(w * 0.5), yMm: h }, { xMm: 0, yMm: h }
          ];
          this.callbacks.onFrameChange({ id: this.selectedFrame.id, isLShaped: true, polygonVertices: this.selectedFrame.polygonVertices });
          this.render();
        }
      }));
      polyCard.appendChild(presetRow);

      const verts = this.selectedFrame.polygonVertices || [];
      verts.forEach((v, idx) => {
        const row = el('div', undefined, { style: 'display:flex;align-items:center;gap:4px;' });
        row.appendChild(el('span', undefined, { style: 'font-size:11px;color:var(--tok-text-muted);width:20px;' }, `V${idx + 1}`));
        const xIn = el('input', 'tok-input', { type: 'number', value: String(v.xMm), style: 'height:24px;font-size:11px;' }) as HTMLInputElement;
        const yIn = el('input', 'tok-input', { type: 'number', value: String(v.yMm), style: 'height:24px;font-size:11px;' }) as HTMLInputElement;
        xIn.onchange = () => {
          v.xMm = parseFloat(xIn.value) || 0;
          this.callbacks.onFrameChange({ id: this.selectedFrame.id, isLShaped: true, polygonVertices: [...verts] });
        };
        yIn.onchange = () => {
          v.yMm = parseFloat(yIn.value) || 0;
          this.callbacks.onFrameChange({ id: this.selectedFrame.id, isLShaped: true, polygonVertices: [...verts] });
        };
        row.append(xIn, yIn);
        if (verts.length > 3) {
          row.appendChild(iconButton('close', isHe ? 'הסר קודקוד' : 'Remove vertex', () => {
            verts.splice(idx, 1);
            this.callbacks.onFrameChange({ id: this.selectedFrame.id, isLShaped: true, polygonVertices: [...verts] });
            this.render();
          }, { size: 11, className: 'tok-btn tok-btn-ghost tok-btn-xs' }));
        }
        polyCard.appendChild(row);
      });
      polyCard.appendChild(button(isHe ? '+ הוסף קודקוד' : '+ Add Vertex', {
        className: 'tok-btn tok-btn-sm',
        onClick: () => {
          verts.push({ xMm: Math.round(w * 0.5), yMm: Math.round(h * 0.5) });
          this.selectedFrame.polygonVertices = verts;
          this.callbacks.onFrameChange({ id: this.selectedFrame.id, isLShaped: true, polygonVertices: [...verts] });
          this.render();
        }
      }));
    }
    c.appendChild(polyCard);
  }

  private appendTypographyCard(c: HTMLElement): void {
    const fontCard = this.createCard(t('inspFontSpacing'));
    const current = this.typographySettings.fontFamily || DEFAULT_DOCUMENT_FONT;
    const fontPicker = createFontPicker({
      value: current,
      ariaLabel: t('hudFont'),
      onChange: (value) => {
        this.typographySettings.fontFamily = value;
        this.typographySettings.isOverride = true;
        this.callbacks.onTypographyChange({ fontFamily: value, isOverride: true });
        this.render();
      }
    });
    const fontFieldWrap = el('div', 'tok-field');
    fontFieldWrap.append(el('span', 'tok-field-label', undefined, t('hudFont')), fontPicker.element);
    fontCard.appendChild(fontFieldWrap);
    const weight = this.typographySettings.fontWeight >= 600 ? FONT_WEIGHT_BOLD : FONT_WEIGHT_REGULAR;
    fontCard.appendChild(segmented(t('inspWeight'), [
      { id: String(FONT_WEIGHT_REGULAR), label: t('inspWeightRegular') },
      { id: String(FONT_WEIGHT_BOLD), label: t('inspWeightBold') },
    ], String(weight), (id) => {
      const fontWeight = Number(id);
      this.typographySettings.fontWeight = fontWeight;
      this.typographySettings.isOverride = true;
      this.callbacks.onTypographyChange({ fontWeight, isOverride: true });
      this.render();
    }, { fill: true, focusPrefix: 'weight' }));
    fontCard.appendChild(this.row(
      this.createScrubber(t('inspFontSize'), this.typographySettings.fontSizePt, 'pt', 6, 72, (v) => {
        this.typographySettings.fontSizePt = v;
        this.typographySettings.isOverride = true;
        this.callbacks.onTypographyChange({ fontSizePt: v, isOverride: true });
      }),
      this.createScrubber(t('inspLeading'), this.typographySettings.lineHeightPt, 'pt', 8, 90, (v) => {
        this.typographySettings.lineHeightPt = v;
        this.typographySettings.isOverride = true;
        this.callbacks.onTypographyChange({ lineHeightPt: v, isOverride: true });
      })
    ));
    const isHeTypo = i18n.getLanguage() === 'he';
    fontCard.appendChild(this.row(
      this.createScrubber(isHeTypo ? 'ריווח תווים' : 'Tracking', Math.round((this.typographySettings.trackingEm ?? 0) * 100), '%', -10, 50, (v) => {
        const em = Math.round(v) / 100;
        this.typographySettings.trackingEm = em;
        this.typographySettings.isOverride = true;
        this.callbacks.onTypographyChange({ trackingEm: em, isOverride: true });
      }),
      this.createScrubber(isHeTypo ? 'מרווח פסקאות' : 'Para Spacing', this.typographySettings.paragraphSpacingPt ?? 0, 'pt', 0, 48, (v) => {
        this.typographySettings.paragraphSpacingPt = v;
        this.typographySettings.isOverride = true;
        this.callbacks.onTypographyChange({ paragraphSpacingPt: v, isOverride: true });
      })
    ));
    fontCard.appendChild(this.row(
      this.createScrubber(isHeTypo ? 'כניסת שורה א׳' : 'First Indent', this.typographySettings.firstLineIndentMm ?? 0, t('unitMm'), 0, 30, (v) => {
        this.typographySettings.firstLineIndentMm = v;
        this.typographySettings.isOverride = true;
        this.callbacks.onTypographyChange({ firstLineIndentMm: v, isOverride: true });
      }),
      this.createScrubber(isHeTypo ? 'יתומים ואלמנות' : 'Orphan/Widow', this.typographySettings.keepLinesTogether ?? 2, '', 1, 5, (v) => {
        const lines = Math.max(1, Math.round(v));
        this.typographySettings.keepLinesTogether = lines;
        this.typographySettings.isOverride = true;
        this.callbacks.onTypographyChange({ keepLinesTogether: lines, isOverride: true });
      })
    ));
    fontCard.appendChild(segmented(isHeTypo ? 'כיוון פסקה' : 'Direction', [
      { id: 'RTL', label: 'RTL (ימין לשמאל)' },
      { id: 'LTR', label: 'LTR (שמאל לימין)' }
    ], this.typographySettings.direction || 'RTL', (id) => {
      const dir = id as 'RTL' | 'LTR';
      this.typographySettings.direction = dir;
      this.typographySettings.isOverride = true;
      this.callbacks.onTypographyChange({ direction: dir, isOverride: true });
    }, { fill: true }));
    fontCard.appendChild(switchRow(isHeTypo ? 'ריווח זוגות אותיות (Kerning)' : 'Kerning', this.typographySettings.kerning !== false, (v) => {
      this.typographySettings.kerning = v;
      this.typographySettings.isOverride = true;
      this.callbacks.onTypographyChange({ kerning: v, isOverride: true });
    }));
    fontCard.appendChild(switchRow(isHeTypo ? 'איזון פסקה אופטימלי (Knuth-Plass)' : 'Knuth-Plass Line Breaking', this.typographySettings.knuthPlassEnabled !== false, (v) => {
      this.typographySettings.knuthPlassEnabled = v;
      this.callbacks.onTypographyChange({ knuthPlassEnabled: v });
    }));
    c.appendChild(fontCard);
  }

  private appendContextualOrnamentCard(c: HTMLElement): void {
    const info = this.selectedOrnamentInfo;
    if (!info) return;
    const isHe = i18n.getLanguage() === 'he';
    const orn = info.ornament;
    const card = this.createCard(isHe ? 'עריכת עיטור הפרדה' : 'Divider Ornament');

    const preview = el('div', 'tok-ornament-insp-preview');
    if (orn.color) preview.style.color = orn.color;
    preview.innerHTML = renderInlineOrnamentSvg(orn.ornamentId, { className: 'tok-ornament-insp-svg' });
    card.appendChild(preview);

    const applyPatch = (patch: Partial<OrnamentRefData>) => {
      Object.assign(orn, patch);
      this.callbacks.onOrnamentInlineChange?.(info.paraId, patch);
      if (patch.color !== undefined) {
        preview.style.color = patch.color || '';
      }
      if (patch.ornamentId !== undefined) {
        preview.innerHTML = renderInlineOrnamentSvg(patch.ornamentId, { className: 'tok-ornament-insp-svg' });
      }
    };

    card.appendChild(selectField(
      isHe ? 'סגנון עיטור' : 'Style',
      VECTOR_ORNAMENTS.map((item) => ({
        value: item.id,
        label: isHe ? item.labelHe : item.labelEn
      })),
      orn.ornamentId,
      (ornamentId) => {
        const spec = findVectorOrnament(ornamentId);
        if (spec) {
          const nextW = orn.widthPt || spec.defaultWidthPt;
          const aspect = spec.defaultHeightPt > 0 ? spec.defaultWidthPt / spec.defaultHeightPt : 6;
          applyPatch({
            ornamentId,
            widthPt: nextW,
            heightPt: Math.round((nextW / aspect) * 10) / 10
          });
        } else {
          applyPatch({ ornamentId });
        }
      }
    ));

    const currentAlign: OrnamentAlignmentMode = orn.alignment || 'Center';
    card.appendChild(segmented(
      isHe ? 'מיקום אופקי' : 'Alignment',
      [
        { id: 'Right', label: isHe ? 'ימין' : 'Right', icon: 'alignRight' },
        { id: 'Center', label: isHe ? 'מרכז' : 'Center', icon: 'alignCenter' },
        { id: 'Left', label: isHe ? 'שמאל' : 'Left', icon: 'alignLeft' }
      ],
      currentAlign,
      (id) => applyPatch({ alignment: id as OrnamentAlignmentMode }),
      { fill: true, iconOnly: true }
    ));

    const currentPlacement = normalizeOrnamentPlacement(orn.placement);
    card.appendChild(selectField(
      isHe ? 'עיגון בעמוד' : 'Placement',
      [
        { value: 'AfterParagraph', label: isHe ? 'אחרי הפסקה הקודמת' : 'After Paragraph' },
        { value: 'BeforeParagraph', label: isHe ? 'לפני הפסקה הבאה' : 'Before Paragraph' },
        { value: 'SectionHeaderFrame', label: isHe ? 'כותרת פרק / מקטע' : 'Section Header' },
        { value: 'SectionFooterVignette', label: isHe ? 'עיטור סיום פרק' : 'Section Tailpiece' }
      ],
      currentPlacement,
      (val) => applyPatch({ placement: val as OrnamentPlacementMode })
    ));

    const aspect = getVectorOrnamentAspectRatio(orn.ornamentId);
    const widthVal = Math.round(orn.widthPt || 160);
    card.appendChild(this.createScrubber(isHe ? 'רוחב עיטור' : 'Width', widthVal, 'pt', 40, 360, (w) => {
      const safeW = Math.round(w);
      const safeH = Math.round((safeW / Math.max(0.5, aspect)) * 10) / 10;
      applyPatch({ widthPt: safeW, heightPt: safeH });
    }));

    card.appendChild(this.row(
      this.createScrubber(isHe ? 'מרווח מעל' : 'Space Before', orn.spaceBeforePt ?? info.patch?.spaceBeforePt ?? 8, 'pt', 0, 48, (v) => {
        applyPatch({ spaceBeforePt: Math.round(v) });
      }),
      this.createScrubber(isHe ? 'מרווח מתחת' : 'Space After', orn.spaceAfterPt ?? info.patch?.spaceAfterPt ?? 8, 'pt', 0, 48, (v) => {
        applyPatch({ spaceAfterPt: Math.round(v) });
      })
    ));

    const colorWrap = el('div', 'tok-ornament-color-section');
    colorWrap.appendChild(el('span', 'tok-inspector-sub', undefined, isHe ? 'צבע עיטור' : 'Color'));
    const swatches = el('div', 'tok-ornament-color-row');
    for (const preset of ORNAMENT_COLOR_PRESETS) {
      const sw = document.createElement('button');
      sw.type = 'button';
      sw.className = 'tok-ornament-swatch';
      if ((orn.color || '#1C1B18').toLowerCase() === preset.value.toLowerCase()) {
        sw.classList.add('tok-active');
      }
      sw.style.backgroundColor = preset.value;
      sw.title = isHe ? preset.labelHe : preset.labelEn;
      sw.setAttribute('aria-label', sw.title);
      sw.addEventListener('click', () => {
        applyPatch({ color: preset.value });
        this.render();
      });
      swatches.appendChild(sw);
    }
    const colorInput = document.createElement('input');
    colorInput.type = 'color';
    colorInput.className = 'tok-ornament-color-input';
    colorInput.value = /^#[0-9a-fA-F]{6}$/.test(orn.color || '') ? (orn.color as string) : '#1C1B18';
    colorInput.title = isHe ? 'צבע מותאם אישית' : 'Custom color';
    colorInput.addEventListener('input', () => applyPatch({ color: colorInput.value }));
    swatches.appendChild(colorInput);
    colorWrap.appendChild(swatches);
    card.appendChild(colorWrap);

    const moveRow = el('div', 'tok-ornament-actions-row');
    moveRow.appendChild(button(isHe ? 'הזז למעלה' : 'Move Up', {
      className: 'tok-btn tok-btn-sm tok-btn-secondary',
      icon: 'chevronUp',
      iconSize: 13,
      attrs: { 'data-ornament-action': 'move-up' },
      onClick: () => this.callbacks.onOrnamentMove?.(info.paraId, 'up')
    }));
    moveRow.appendChild(button(isHe ? 'הזז למטה' : 'Move Down', {
      className: 'tok-btn tok-btn-sm tok-btn-secondary',
      icon: 'chevronDown',
      iconSize: 13,
      attrs: { 'data-ornament-action': 'move-down' },
      onClick: () => this.callbacks.onOrnamentMove?.(info.paraId, 'down')
    }));
    card.appendChild(moveRow);

    card.appendChild(button(isHe ? 'מחק עיטור' : 'Delete Ornament', {
      className: 'tok-btn tok-btn-sm tok-btn-danger tok-btn-block',
      icon: 'trash',
      iconSize: 14,
      attrs: { 'data-ornament-action': 'delete' },
      onClick: () => {
        this.callbacks.onOrnamentDelete?.(info.paraId);
        this.selectedOrnamentInfo = null;
        this.render();
      }
    }));

    c.appendChild(card);
  }

  private appendSectionDividerCard(c: HTMLElement): void {
    const isHe = i18n.getLanguage() === 'he';
    const card = this.createCard(isHe ? 'עיטורי הפרדה וקטוריים' : 'Vector Divider Ornaments');
    card.appendChild(el('div', 'tok-inspector-sub', undefined,
      isHe ? 'עיטורים וקטוריים חדים לעורך, לתצוגה ולייצוא PDF' : 'Crisp vector ornaments for editor, preview, and PDF export'
    ));
    const grid = el('div', 'tok-divider-svg-grid');
    for (const orn of VECTOR_ORNAMENTS) {
      const label = isHe ? orn.labelHe : orn.labelEn;
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'tok-divider-svg-btn';
      btn.setAttribute('data-ornament-id', orn.id);
      btn.title = label;
      btn.setAttribute('aria-label', label);
      btn.innerHTML = renderInlineOrnamentSvg(orn.id, { className: 'tok-divider-btn-svg' });
      btn.addEventListener('click', () => {
        if (this.callbacks.onInsertVectorOrnament) {
          this.callbacks.onInsertVectorOrnament(orn.id, label);
        } else {
          this.callbacks.onInsertSectionDivider?.(orn.id, label);
        }
      });
      grid.appendChild(btn);
    }
    card.appendChild(grid);
    if (this.callbacks.onOpenOrnamentsPicker) {
      card.appendChild(button(isHe ? 'ספריית עיטורים מלאה...' : 'Full Ornaments Library...', {
        className: 'tok-btn tok-btn-sm tok-btn-secondary tok-btn-block',
        attrs: { style: 'margin-top:6px;', 'data-open-ornaments-library': 'true' },
        onClick: () => this.callbacks.onOpenOrnamentsPicker?.()
      }));
    }
    c.appendChild(card);
  }

  private appendAlignCard(c: HTMLElement): void {
    const isHe = i18n.getLanguage() === 'he';
    const alignCard = this.createCard(t('inspAlignTitle'));
    alignCard.appendChild(segmented(t('inspAlignTitle'), [
      { id: 'right', label: t('hudAlignRight'), icon: 'alignRight' },
      { id: 'center', label: t('hudAlignCenter'), icon: 'alignCenter' },
      { id: 'left', label: t('inspAlignLeft'), icon: 'alignLeft' },
      { id: 'justify', label: t('hudAlignJustify'), icon: 'alignJustify' },
      { id: 'justify-all', label: isHe ? 'יישור מלא (כולל שורה אחרונה)' : 'Justify All (incl. last line)', icon: 'alignJustifyAll' },
      { id: 'goblet', label: isHe ? 'גביע הפוך (משולש מתכנס)' : 'Inverted Goblet (tapered)', icon: 'alignGoblet' }
    ], this.typographySettings.alignment, (id) => {
      this.typographySettings.alignment = id;
      this.callbacks.onTypographyChange({ alignment: id });
    }, { fill: true, iconOnly: true }));
    c.appendChild(alignCard);
  }

  // =========================================================================
  // Section 4: Typography, Drop Cap & 3-Tier Justification
  // =========================================================================
  private appendTypographySection(c: HTMLElement): void {
    this.appendStyleTokenCard(c);
    this.appendTypographyCard(c);
    this.appendAlignCard(c);
    this.appendFlowBreakCard(c);
    this.appendJustificationCard(c);
    this.appendDropCapCard(c);
  }

  private appendStyleTokenCard(c: HTMLElement): void {
    const styleCard = this.createCard(t('inspStyleToken'));
    const tokenRow = el('div', 'tok-status-line');
    tokenRow.appendChild(el('span', undefined, { style: 'font-size:13px;font-weight:600;color:var(--tok-accent-text)' }, this.typographySettings.styleTokenName));
    if (this.typographySettings.isOverride) {
      tokenRow.appendChild(el('span', 'tok-badge tok-badge-warning', undefined, t('inspLocalOverride')));
    }
    styleCard.appendChild(tokenRow);
    styleCard.appendChild(button(t('inspSyncStyle'), {
      className: 'tok-btn tok-btn-block tok-btn-sm',
      icon: 'refresh',
      iconSize: 14,
      onClick: () => {
        this.typographySettings.isOverride = false;
        this.callbacks.onSyncStyleToken();
        this.render();
      }
    }));
    c.appendChild(styleCard);
  }

  /** Column span, page break before the paragraph, and column-end rule. */
  private appendFlowBreakCard(c: HTMLElement): void {
    const spanCard = this.createCard(t('inspColumnsTitle'));
    spanCard.appendChild(switchRow(t('inspSpanAllColumns'), this.typographySettings.columnSpan === 'SpanAllColumns', (v) => {
      const span = v ? 'SpanAllColumns' : 'SingleColumn';
      this.typographySettings.columnSpan = span;
      this.callbacks.onTypographyChange({ columnSpan: span });
    }, { focusKey: 'span-all-columns' }));
    spanCard.appendChild(el('div', 'tok-inspector-sub', undefined, 'פתיחת עמוד לפני פסקה'));
    spanCard.appendChild(segmented('פתיחת עמוד', [
      { id: 'Auto', label: 'רציף' },
      { id: 'Page', label: 'עמוד חדש' },
      { id: 'OddPage', label: 'אי־זוגי' },
      { id: 'EvenPage', label: 'זוגי' }
    ], this.typographySettings.breakBefore || 'Auto', (id) => {
      const brk = id as 'Auto' | 'Page' | 'OddPage' | 'EvenPage';
      this.typographySettings.breakBefore = brk;
      this.callbacks.onTypographyChange({ breakBefore: brk, isOverride: true });
    }, { fill: true }));
    spanCard.appendChild(switchRow('התר סיום טור בכותרת (לא בעמוד)', Boolean(this.typographySettings.mayEndColumn), (v) => {
      this.typographySettings.mayEndColumn = v;
      this.callbacks.onTypographyChange({ mayEndColumn: v });
    }, { focusKey: 'may-end-column' }));
    c.appendChild(spanCard);
  }

  private appendJustificationCard(c: HTMLElement): void {
    const j = this.typographySettings.justification;
    const justCard = this.createCard(t('inspJustify3'));
    justCard.appendChild(el('div', 'tok-inspector-sub', undefined, t('inspTier1')));
    justCard.appendChild(this.row(
      this.createScrubber(t('inspMin'), j.tier1WordSpacingMin, '%', 60, 100, (v) => {
        j.tier1WordSpacingMin = v;
        this.callbacks.onTypographyChange({ justification: j });
      }),
      this.createScrubber(t('inspMax'), j.tier1WordSpacingMax, '%', 100, 160, (v) => {
        j.tier1WordSpacingMax = v;
        this.callbacks.onTypographyChange({ justification: j });
      })
    ));

    justCard.appendChild(el('div', 'tok-inspector-sub', undefined, t('inspTier2')));
    justCard.appendChild(switchRow(t('inspEnableStretch'), j.tier2OheltaremEnabled, (v) => {
      j.tier2OheltaremEnabled = v;
      this.callbacks.onTypographyChange({ justification: j });
    }));
    const letters = el('div', 'tok-letter-chips', { role: 'group', 'aria-label': t('inspTier2') });
    for (const l of ['א', 'ה', 'ל', 'ת', 'ר', 'ם', 'ד', 'ך']) {
      const on = j.tier2OheltaremLetters.includes(l);
      const chip = el('button', 'tok-letter-chip', { type: 'button', 'aria-pressed': String(on) }, l);
      chip.addEventListener('click', () => {
        const idx = j.tier2OheltaremLetters.indexOf(l);
        if (idx >= 0) j.tier2OheltaremLetters.splice(idx, 1);
        else j.tier2OheltaremLetters.push(l);
        chip.setAttribute('aria-pressed', String(idx < 0));
        this.callbacks.onTypographyChange({ justification: j });
      });
      letters.appendChild(chip);
    }
    justCard.appendChild(letters);
    justCard.appendChild(this.createScrubber(t('inspMaxStretch'), j.tier2OheltaremMaxStretch, '%', 100, 180, (v) => {
      j.tier2OheltaremMaxStretch = v;
      this.callbacks.onTypographyChange({ justification: j });
    }));

    justCard.appendChild(el('div', 'tok-inspector-sub', undefined, t('inspTier3')));
    justCard.appendChild(this.createScrubber(t('inspTrackingRange'), j.tier3MicroTrackingRange, '%', 0, 5, (v) => {
      j.tier3MicroTrackingRange = v;
      this.callbacks.onTypographyChange({ justification: j });
    }));
    c.appendChild(justCard);
  }

  private appendDropCapCard(c: HTMLElement): void {
    const dc = this.typographySettings.dropCap || {
      enabled: false,
      lines: 3,
      charactersCount: 1,
      wholeWord: true,
      fontWeight: FONT_WEIGHT_BOLD,
      marginPt: 2.5
    };
    const commitDropCap = (patch: Partial<typeof dc>, rerender = false) => {
      const next = { ...dc, ...patch };
      this.typographySettings.dropCap = next;
      this.typographySettings.isOverride = true;
      this.callbacks.onTypographyChange({ dropCap: next, isOverride: true });
      if (rerender) this.render();
    };

    // One opening word, two sizes: enlarged (drop cap) or text size with a window
    // under it (engine `hang_first_word_lines`, which counts the word's own line).
    const hang = this.typographySettings.hangFirstWordLines ?? 0;
    const textSize = !dc.enabled && hang >= 2;
    const setTextSizeWindow = (lines: number) => {
      this.typographySettings.hangFirstWordLines = lines;
      if (this.typographySettings.dropCap) this.typographySettings.dropCap.enabled = false;
      this.typographySettings.isOverride = true;
      this.callbacks.onTypographyChange({ hangFirstWordLines: lines, isOverride: true });
    };

    const dcCard = this.createCard(t('inspDropCapTitle'));
    dcCard.appendChild(switchRow(t('inspDropCapEnable'), dc.enabled || textSize, (v) => {
      if (v) {
        commitDropCap({ enabled: true }, true);
        return;
      }
      const next = { ...dc, enabled: false };
      this.typographySettings.dropCap = next;
      this.typographySettings.hangFirstWordLines = 0;
      this.typographySettings.isOverride = true;
      this.callbacks.onTypographyChange({ dropCap: next, hangFirstWordLines: 0, isOverride: true });
      this.render();
    }, { focusKey: 'drop-cap-enable' }));

    if (dc.enabled || textSize) {
      const sizeRow = segmented(t('inspOpeningWordSize'), [
        { id: 'big', label: t('inspOpeningWordBig') },
        { id: 'text', label: t('inspOpeningWordText') }
      ], textSize ? 'text' : 'big', (id) => {
        if (id === 'text') {
          setTextSizeWindow(Math.max(2, dc.lines));
          this.render();
        } else {
          commitDropCap({ enabled: true, wholeWord: true, lines: Math.max(2, Math.min(4, hang || dc.lines)) }, true);
        }
      }, { fill: true, focusPrefix: 'opening-word-size' });
      const sizeLabel = el('div', 'tok-inspector-sub', undefined, t('inspOpeningWordSize'));
      sizeLabel.appendChild(this.createTipQ(t('tipOpeningWordSize')));
      dcCard.appendChild(sizeLabel);
      dcCard.appendChild(sizeRow);
    }

    if (dc.enabled || textSize) {
      // With no paragraph selected: section openers only, or every paragraph.
      const scope = this.typographySettings.openerScope ?? 'sections';
      dcCard.appendChild(el('div', 'tok-inspector-sub', undefined, t('inspOpenerScope')));
      dcCard.appendChild(segmented(t('inspOpenerScope'), [
        { id: 'sections', label: t('inspOpenerScopeSections') },
        { id: 'all', label: t('inspOpenerScopeAll') }
      ], scope, (id) => {
        this.typographySettings.openerScope = id;
        const opener = textSize
          ? { hangFirstWordLines: hang }
          : { dropCap: { ...dc, enabled: true } };
        this.callbacks.onTypographyChange({ ...opener, openerScope: id, isOverride: true });
      }, { fill: true, focusPrefix: 'opener-scope' }));
    }

    if (textSize) {
      // Counted under the word; the engine counts the word's own line too.
      dcCard.appendChild(this.createScrubber(t('inspLinesUnderWord'), Math.max(1, hang - 1), '', 1, 5, (v) => {
        setTextSizeWindow(Math.round(v) + 1);
      }));
    }

    if (dc.enabled) {
      dcCard.appendChild(switchRow(t('inspDropCapWholeWord'), dc.wholeWord, (v) => {
        commitDropCap({ wholeWord: v }, true);
      }, { focusKey: 'drop-cap-whole-word' }));

      dcCard.appendChild(this.row(
        this.createScrubber(t('inspDropCapLines'), dc.lines, '', 2, 4, (v) => {
          commitDropCap({ lines: Math.round(v) });
        }),
        this.createScrubber(t('inspDropCapMargin'), dc.marginPt, 'pt', 0, 24, (v) => {
          commitDropCap({ marginPt: v });
        })
      ));

      if (!dc.wholeWord) {
        dcCard.appendChild(this.createScrubber(t('inspDropCapChars'), dc.charactersCount, '', 1, 8, (v) => {
          commitDropCap({ charactersCount: Math.round(v) });
        }));
      }

      const dcFontPicker = createFontPicker({
        value: dc.fontFamily || '',
        ariaLabel: t('inspDropCapFont'),
        emptyOption: { value: '', label: t('inspDropCapInheritFont') },
        onChange: (value) => {
          commitDropCap({ fontFamily: value || undefined });
        }
      });
      const dcFontWrap = el('div', 'tok-field');
      dcFontWrap.append(el('span', 'tok-field-label', undefined, t('inspDropCapFont')), dcFontPicker.element);
      dcCard.appendChild(dcFontWrap);

      const dcWeight = dc.fontWeight >= 600 ? FONT_WEIGHT_BOLD : FONT_WEIGHT_REGULAR;
      dcCard.appendChild(segmented(t('inspWeight'), [
        { id: String(FONT_WEIGHT_REGULAR), label: t('inspWeightRegular') },
        { id: String(FONT_WEIGHT_BOLD), label: t('inspWeightBold') }
      ], String(dcWeight), (id) => {
        commitDropCap({ fontWeight: Number(id) }, true);
      }, { fill: true, focusPrefix: 'dc-weight' }));

      dcCard.appendChild(this.createScrubber(t('inspDropCapSize'), dc.fontSizePt ?? 0, 'pt', 0, 120, (v) => {
        commitDropCap({ fontSizePt: v > 0 ? v : undefined });
      }));
    }

    // The paragraph's last line belongs with its opening: both shape the paragraph's outline.
    dcCard.appendChild(switchRow(t('inspCenterLastLine'), Boolean(this.typographySettings.centerLastLine), (v) => {
      this.typographySettings.centerLastLine = v;
      this.callbacks.onTypographyChange({ centerLastLine: v, isOverride: true });
    }, { focusKey: 'center-last-line' }));

    c.appendChild(dcCard);
  }

  private appendPageNumberingCard(c: HTMLElement): void {
    const isHe = i18n.getLanguage() === 'he';
    const pn: PageNumberingSettings = this.documentSettings.pageNumbering || createDefaultPageNumbering(DEFAULT_DOCUMENT_FONT);
    const commitPn = (patch: Partial<PageNumberingSettings>, rerender = false) => {
      const next: PageNumberingSettings = { ...pn, ...patch };
      this.documentSettings.pageNumbering = next;
      this.callbacks.onDocumentChange({ pageNumbering: next });
      if (rerender) this.render();
    };

    const card = this.createCard(isHe ? 'מספור עמודים ועיטורים' : 'Page Numbering & Ornaments');
    card.appendChild(switchRow(isHe ? 'הצג מספור עמודים' : 'Enable page numbers', pn.enabled, (v) => {
      commitPn({ enabled: v }, true);
    }, { focusKey: 'page-numbering-enable' }));

    if (pn.enabled) {
      const methods: Array<{ value: PageNumberingMethod; label: string }> = [
        { value: 'hebrew-gematria', label: isHe ? 'גימטריה עם גרש (א׳, ב׳)' : 'Hebrew Gematria (א׳, ב׳)' },
        { value: 'hebrew-plain', label: isHe ? 'אותיות עבריות (א, ב)' : 'Hebrew Letters (א, ב)' },
        { value: 'arabic', label: isHe ? 'ספרות רגילות (1, 2, 3)' : 'Arabic Numerals (1, 2, 3)' },
        { value: 'gemara-daf-amud', label: isHe ? 'דף ועמוד גמרא (ב., ב:)' : 'Gemara Daf/Amud (ב., ב:)' },
        { value: 'roman-upper', label: isHe ? 'רומיות גדולות (I, II, III)' : 'Roman Upper (I, II, III)' },
        { value: 'roman-lower', label: isHe ? 'רומיות קטנות (i, ii, iii)' : 'Roman Lower (i, ii, iii)' }
      ];
      card.appendChild(selectField(isHe ? 'שיטת מספור' : 'Numbering method', methods, pn.method, (v) => {
        const method = v as PageNumberingMethod;
        const startNumber = method === 'gemara-daf-amud' ? 2 : 1;
        commitPn({ method, startNumber }, true);
      }));

      const placements: Array<{ value: PageNumberingPlacement; label: string }> = [
        { value: 'bottom-center', label: isHe ? 'תחתית — מרכז' : 'Bottom — Center' },
        { value: 'bottom-outer', label: isHe ? 'תחתית — פינה חיצונית' : 'Bottom — Outer Corner' },
        { value: 'top-center', label: isHe ? 'ראש — מרכז' : 'Top — Center' },
        { value: 'top-outer', label: isHe ? 'ראש — פינה חיצונית' : 'Top — Outer Corner' }
      ];
      card.appendChild(selectField(isHe ? 'מיקום המספור' : 'Placement', placements, pn.placement, (v) => {
        commitPn({ placement: v as PageNumberingPlacement });
      }));

      const pnFontPicker = createFontPicker({
        value: pn.fontFamily || DEFAULT_DOCUMENT_FONT,
        ariaLabel: isHe ? 'גופן מספור' : 'Number font',
        onChange: (v) => {
          commitPn({ fontFamily: v });
        }
      });
      const pnFontWrap = el('div', 'tok-field');
      pnFontWrap.append(el('span', 'tok-field-label', undefined, isHe ? 'גופן מספור' : 'Number font'), pnFontPicker.element);
      card.appendChild(pnFontWrap);

      card.appendChild(this.row(
        this.createScrubber(isHe ? 'גודל' : 'Size', pn.fontSizePt || 10, 'pt', 6, 24, (v) => {
          commitPn({ fontSizePt: v });
        }),
        this.createScrubber(isHe ? 'התחלה מ-' : 'Start at', pn.startNumber || 1, '', 1, 999, (v) => {
          commitPn({ startNumber: Math.max(1, Math.round(v)) });
        })
      ));

      const ornaments: Array<{ value: PageNumberOrnamentId; label: string }> = [
        { value: 'none', label: isHe ? 'ללא עיטור' : 'None' },
        { value: 'folio_cartouche', label: isHe ? 'מסגרת כרטוש מעוטרת' : 'Folio Cartouche Frame' },
        { value: 'folio_scroll', label: isHe ? 'מגילת קלף' : 'Scroll Cartouche' },
        { value: 'folio_circle', label: isHe ? 'עיגול מעוטר' : 'Ornamented Circle' },
        { value: 'folio_ring', label: isHe ? 'טבעת פנינים כפולה' : 'Double Beaded Ring' },
        { value: 'folio_diamond', label: isHe ? 'מעוין כפול' : 'Double Diamond' },
        { value: 'folio_octagon', label: isHe ? 'מתומן מסורתי' : 'Traditional Octagon' },
        { value: 'folio_shield', label: isHe ? 'מגן קלאסי' : 'Classical Shield' },
        { value: 'folio_brackets', label: isHe ? 'כנפי עיטור' : 'Winged Brackets' },
        { value: 'folio_crown', label: isHe ? 'כתר ומסגרת' : 'Crowned Frame' },
        { value: 'folio_star', label: isHe ? 'מגן דוד למספור' : 'Star of David' },
        { value: 'folio_laurel', label: isHe ? 'זר עלי זית' : 'Olive Wreath' }
      ];
      card.appendChild(selectField(isHe ? 'עיטור וקטורי' : 'Vector Ornament', ornaments, pn.ornamentId || 'none', (v) => {
        const ornamentId = v as PageNumberOrnamentId;
        // The number always sits inside its frame.
        commitPn({ ornamentId, ornamentEmbedNumber: ornamentId !== 'none' }, true);
      }));
    }
    c.appendChild(card);
  }

  private appendMultiFlowLinksCard(c: HTMLElement): void {
    const isHe = i18n.getLanguage() === 'he';
    const card = this.createCard(isHe ? 'קשרי תזרימים (עיגון לעמוד)' : 'Inter-Flow Links (Co-Pagination)');
    card.appendChild(el('p', 'tok-panel-note', { style: 'margin:0 0 8px;font-size:11.5px;color:var(--tok-text-muted);' },
      isHe
        ? 'קשר בין פסקה בטקסט הראשי לפירוש או הערה כדי שיופיעו יחד באותו עמוד ויקבעו את סגנון העימוד.'
        : 'Link a main-flow paragraph to commentary or footnote paragraphs so they always stay on the same page.'
    ));

    // List existing links
    if (this.multiFlowAnchors.length > 0) {
      const list = el('div', undefined, { style: 'display:flex;flex-direction:column;gap:4px;margin-bottom:8px;max-height:140px;overflow-y:auto;' });
      this.multiFlowAnchors.forEach((link, idx) => {
        const row = el('div', undefined, {
          style: 'display:flex;align-items:center;justify-content:space-between;gap:6px;padding:4px 6px;border-radius:4px;background:var(--tok-bg-surface-2,rgba(0,0,0,0.04));font-size:11px;'
        });
        const pMeta = this.availableFlows.find((f) => f.id === link.primaryFlowId);
        const cMeta = this.availableFlows.find((f) => f.id === link.commentaryFlowId);
        const pSummary = (this.flowParagraphSummaries[link.primaryFlowId] || []).find((p) => p.id === link.primaryNodeId);
        const cSummary = (this.flowParagraphSummaries[link.commentaryFlowId] || []).find((p) => p.id === link.commentaryNodeId);
        const label = pSummary && cSummary
          ? `${pMeta?.name || link.primaryFlowId} (${pSummary.preview.split('.')[0]}) ↔ ${cMeta?.name || link.commentaryFlowId} (${cSummary.preview.split('.')[0]})`
          : (link.label || `${pMeta?.name || link.primaryFlowId} ↔ ${cMeta?.name || link.commentaryFlowId}`);
        row.appendChild(el('span', undefined, {
          style: 'overflow:hidden;text-overflow:ellipsis;white-space:nowrap;',
          title: pSummary && cSummary ? `${pSummary.preview} ↔ ${cSummary.preview}` : label
        }, label));
        const delBtn = iconButton('close', isHe ? 'הסר קשר' : 'Remove link', () => {
          const next = this.multiFlowAnchors.filter((_, i) => i !== idx);
          this.multiFlowAnchors = next;
          this.callbacks.onMultiFlowAnchorsChange?.(next);
          this.render();
        }, { size: 12 });
        row.appendChild(delBtn);
        list.appendChild(row);
      });
      card.appendChild(list);
      if (this.multiFlowAnchors.length > 1) {
        card.appendChild(button(isHe ? 'נקה את כל הקשרים' : 'Clear All Links', {
          className: 'tok-btn tok-btn-ghost tok-btn-block tok-btn-xs',
          onClick: () => {
            this.multiFlowAnchors = [];
            this.callbacks.onMultiFlowAnchorsChange?.([]);
            this.render();
          }
        }));
      }
    }

    const primaryFlow = this.flowParagraphSummaries['gemara']?.length
      ? 'gemara'
      : (this.flowParagraphSummaries['main']?.length
          ? 'main'
          : (this.availableFlows.find((f) => (this.flowParagraphSummaries[f.id]?.length || 0) > 0)?.id || 'gemara'));
    const primaryParas = this.flowParagraphSummaries[primaryFlow] || [];
    const targetFlows = Object.keys(this.flowParagraphSummaries).filter(
      (fid) => fid !== primaryFlow && (this.flowParagraphSummaries[fid]?.length || 0) > 0
    );

    if (primaryParas.length > 0 && targetFlows.length > 0) {
      const targetFlowSel = el('select', 'tok-input');
      for (const fid of targetFlows) {
        const flowMeta = this.availableFlows.find((f) => f.id === fid);
        targetFlowSel.appendChild(el('option', undefined, { value: fid }, flowMeta?.name || fid));
      }
      const primaryParaSel = el('select', 'tok-input');
      for (const p of primaryParas) {
        primaryParaSel.appendChild(el('option', undefined, { value: p.id }, p.preview));
      }
      const targetParaSel = el('select', 'tok-input');
      const refreshTargetParas = () => {
        targetParaSel.innerHTML = '';
        for (const p of this.flowParagraphSummaries[targetFlowSel.value] || []) {
          targetParaSel.appendChild(el('option', undefined, { value: p.id }, p.preview));
        }
      };
      targetFlowSel.addEventListener('change', refreshTargetParas);
      refreshTargetParas();

      card.appendChild(primaryParaSel);
      card.appendChild(targetFlowSel);
      card.appendChild(targetParaSel);

      card.appendChild(button(isHe ? 'קשר פסקאות לאותו עמוד' : 'Link Paragraphs to Same Page', {
        className: 'tok-btn tok-btn-primary tok-btn-block tok-btn-sm',
        icon: 'plus',
        iconSize: 13,
        onClick: () => {
          const pId = primaryParaSel.value;
          const cFlow = targetFlowSel.value;
          const cId = targetParaSel.value;
          if (!pId || !cFlow || !cId) return;
          const pName = this.availableFlows.find((f) => f.id === primaryFlow)?.name || primaryFlow;
          const cName = this.availableFlows.find((f) => f.id === cFlow)?.name || cFlow;
          const pIdx = primaryParas.findIndex((p) => p.id === pId) + 1;
          const cIdx = (this.flowParagraphSummaries[cFlow] || []).findIndex((p) => p.id === cId) + 1;
          const next: MultiFlowAnchorLink[] = [
            ...this.multiFlowAnchors.filter((l) => l.commentaryNodeId !== cId),
            {
              anchorId: `anc-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
              primaryFlowId: primaryFlow,
              primaryNodeId: pId,
              commentaryFlowId: cFlow,
              commentaryNodeId: cId,
              label: `${pName} #${pIdx} ↔ ${cName} #${cIdx}`
            }
          ];
          this.multiFlowAnchors = next;
          this.callbacks.onMultiFlowAnchorsChange?.(next);
          this.render();
        }
      }));

      card.appendChild(button(isHe ? 'קשר אוטומטי לפי סדר פסקאות' : 'Auto-link by Paragraph Order', {
        className: 'tok-btn tok-btn-secondary tok-btn-block tok-btn-sm',
        onClick: () => {
          const cFlow = targetFlowSel.value;
          const cParas = this.flowParagraphSummaries[cFlow] || [];
          const pName = this.availableFlows.find((f) => f.id === primaryFlow)?.name || primaryFlow;
          const cName = this.availableFlows.find((f) => f.id === cFlow)?.name || cFlow;
          const next = [...this.multiFlowAnchors];
          const count = Math.min(primaryParas.length, cParas.length);
          for (let i = 0; i < count; i++) {
            const cId = cParas[i].id;
            if (next.some((l) => l.commentaryNodeId === cId)) continue;
            next.push({
              anchorId: `anc-auto-${i}-${Date.now()}`,
              primaryFlowId: primaryFlow,
              primaryNodeId: primaryParas[i].id,
              commentaryFlowId: cFlow,
              commentaryNodeId: cId,
              label: `${pName} #${i + 1} ↔ ${cName} #${i + 1}`
            });
          }
          this.multiFlowAnchors = next;
          this.callbacks.onMultiFlowAnchorsChange?.(next);
          this.render();
        }
      }));
    } else {
      card.appendChild(el('p', 'tok-panel-note', { style: 'margin:0;font-size:11px;color:var(--tok-text-muted);' },
        isHe
          ? 'קשרי תזרימים זמינים כאשר יש תוכן בתזרים הראשי ובתזרים פירוש/הערות נוסף (גמרא, מקראות גדולות או הערות שוליים).'
          : 'Inter-flow links become available when both a primary flow and at least one commentary or footnote flow contain paragraphs.'
      ));
    }
    c.appendChild(card);
  }

  private appendMultiApparatusCard(c: HTMLElement): void {
    const appCard = this.createCard(t('inspMultiApparatusTitle'));
    appCard.appendChild(el('div', 'tok-inspector-sub', undefined, t('inspMultiApparatusSub')));

    const hasDual = this.footnoteApparatuses.length >= 2;
    appCard.appendChild(button(t('inspMultiApparatusPresetDual'), {
      className: `tok-btn tok-btn-block tok-btn-sm ${hasDual ? 'tok-btn-primary' : 'tok-btn-secondary'}`,
      icon: 'layers',
      iconSize: 14,
      attrs: { 'data-action': 'enable-dual-apparatus' },
      onClick: () => {
        this.footnoteApparatuses = getDefaultMultiApparatusConfigs();
        this.callbacks.onFootnoteApparatusesChange?.([...this.footnoteApparatuses]);
        this.render();
      }
    }));
    if (this.footnoteApparatuses.length > 0) {
      appCard.appendChild(button('חזרה למדור הערות אחד', {
        className: 'tok-btn tok-btn-block tok-btn-sm tok-btn-secondary',
        attrs: { 'data-action': 'disable-multi-apparatus', style: 'margin-top:6px;' },
        onClick: () => {
          this.footnoteApparatuses = [];
          this.callbacks.onFootnoteApparatusesChange?.([]);
          this.render();
        }
      }));
    }

    appCard.appendChild(button('+ הוסף מערכת הערות מותאמת', {
      className: 'tok-btn tok-btn-secondary tok-btn-block tok-btn-sm',
      onClick: () => {
        const idx = this.footnoteApparatuses.length + 1;
        this.footnoteApparatuses.push({
          id: `app_${Date.now().toString(36)}`,
          name: `מערכת הערות ${idx}`,
          numbering_style: 'Symbols',
          columns: 1,
          column_gap_pt: 10,
          max_height_ratio: 0.4,
          draw_separator_rule: true,
          font_family: DEFAULT_DOCUMENT_FONT,
          font_size_pt: 9.5,
          line_height_pt: 12
        });
        this.callbacks.onFootnoteApparatusesChange?.([...this.footnoteApparatuses]);
        this.render();
      }
    }));

    for (let appIdx = 0; appIdx < this.footnoteApparatuses.length; appIdx++) {
      const app = this.footnoteApparatuses[appIdx];
      const item = el('div', 'tok-apparatus-row', {
        'data-apparatus-id': app.id,
        style: 'display:flex;flex-direction:column;gap:6px;padding:8px;border:1px solid var(--tok-border-subtle);border-radius:6px;margin-top:6px;'
      });
      const head = el('div', undefined, { style: 'display:flex;justify-content:space-between;align-items:center;font-size:12px;font-weight:600;gap:6px;' });
      head.appendChild(el('span', undefined, undefined, app.name));
      const numBadge = app.numbering_style === 'HebrewGematria'
        ? 'א, ב, ג'
        : app.numbering_style === 'ArabicNumerals'
          ? '1, 2, 3'
          : app.numbering_style === 'Symbols'
            ? '*, †'
            : 'ללא מספור';
      const headRight = el('div', undefined, { style: 'display:flex;align-items:center;gap:4px;' });
      headRight.appendChild(el('span', 'tok-badge', { style: 'font-size:10px;' }, `${numBadge} · ${app.columns} טורים`));
      if (this.footnoteApparatuses.length > 1) {
        headRight.appendChild(iconButton('trash', 'הסר מערכת הערות', () => {
          this.footnoteApparatuses.splice(appIdx, 1);
          this.callbacks.onFootnoteApparatusesChange?.([...this.footnoteApparatuses]);
          this.render();
        }, { size: 12, className: 'tok-btn tok-btn-ghost tok-btn-sm' }));
      }
      head.appendChild(headRight);
      item.appendChild(head);

      const controls = el('div', undefined, { style: 'display:flex;gap:6px;align-items:center;flex-wrap:wrap;' });
      const colToggle = button(app.columns === 2 ? '2 טורים' : 'טור 1', {
        className: 'tok-btn tok-btn-sm',
        attrs: { 'data-apparatus-cols-toggle': app.id },
        onClick: () => {
          app.columns = app.columns === 2 ? 1 : 2;
          this.callbacks.onFootnoteApparatusesChange?.([...this.footnoteApparatuses]);
          this.render();
        }
      });
      controls.appendChild(colToggle);
      controls.appendChild(selectField('סגנון מספור', [
        { value: 'HebrewGematria', label: 'אותיות (א, ב, ג)' },
        { value: 'ArabicNumerals', label: 'ספרות (1, 2, 3)' },
        { value: 'Symbols', label: 'סמלים (*, †, ‡)' },
        { value: 'Unnumbered', label: 'ללא מספור' }
      ], app.numbering_style, (val) => {
        app.numbering_style = val as FootnoteNumberingStyle;
        this.callbacks.onFootnoteApparatusesChange?.([...this.footnoteApparatuses]);
        this.render();
      }));
      item.appendChild(controls);

      const availFonts = getAvailableFonts().map((f) => ({ value: f.family, label: f.label }));
      item.appendChild(selectField('גופן הערות', availFonts, app.font_family || DEFAULT_DOCUMENT_FONT, (val) => {
        app.font_family = val;
        this.callbacks.onFootnoteApparatusesChange?.([...this.footnoteApparatuses]);
      }));
      item.appendChild(this.row(
        this.createScrubber('גודל גופן', app.font_size_pt ?? 9.5, 'pt', 6, 20, (v) => {
          app.font_size_pt = v;
          this.callbacks.onFootnoteApparatusesChange?.([...this.footnoteApparatuses]);
        }),
        this.createScrubber('גובה שורה', app.line_height_pt ?? 12, 'pt', 7, 28, (v) => {
          app.line_height_pt = v;
          this.callbacks.onFootnoteApparatusesChange?.([...this.footnoteApparatuses]);
        })
      ));
      item.appendChild(this.createScrubber('גובה מקסימלי בעמוד', Math.round((app.max_height_ratio ?? 0.4) * 100), '%', 10, 85, (v) => {
        app.max_height_ratio = Math.round(v) / 100;
        this.callbacks.onFootnoteApparatusesChange?.([...this.footnoteApparatuses]);
      }));
      appCard.appendChild(item);
    }

    appCard.appendChild(el('div', 'tok-inspector-sub', { style: 'margin-top:8px;' }, 'מפריד ורווחי הערות שוליים'));
    appCard.appendChild(this.row(
      this.createScrubber('רוחב קו מפריד', this.documentSettings.footnoteSeparatorPct ?? 33, '%', 10, 100, (v) => {
        const pct = Math.round(v);
        this.documentSettings.footnoteSeparatorPct = pct;
        this.callbacks.onDocumentChange({ footnoteSeparatorPct: pct });
      }),
      this.createScrubber('רווח מעל הערות', this.documentSettings.footnoteGapPt ?? 6, 'pt', 0, 36, (v) => {
        this.documentSettings.footnoteGapPt = v;
        this.callbacks.onDocumentChange({ footnoteGapPt: v });
      })
    ));
    appCard.appendChild(this.row(
      this.createScrubber('רווח בין הערות', this.documentSettings.footnoteParaGapPt ?? 0, 'pt', 0, 24, (v) => {
        this.documentSettings.footnoteParaGapPt = v;
        this.callbacks.onDocumentChange({ footnoteParaGapPt: v });
      }),
      selectField('עיטור למפריד', [
        { value: '', label: 'ללא עיטור (קו חלק)' },
        ...getFootnoteSeparatorOrnaments().map((orn) => ({
          value: orn.id,
          label: i18n.getLanguage() === 'he' ? orn.labelHe : orn.labelEn
        }))
      ], this.documentSettings.footnoteSeparatorOrnament || '', (val) => {
        this.documentSettings.footnoteSeparatorOrnament = val;
        this.callbacks.onDocumentChange({ footnoteSeparatorOrnament: val });
      })
    ));

    // Sidenotes / Marginalia
    appCard.appendChild(el('div', 'tok-inspector-sub', { style: 'margin-top:8px;' }, t('inspSidenotesSub')));
    const currentSidenoteSide = this.documentSettings.sidenoteMarginSide || 'outer';
    appCard.appendChild(selectField(t('inspSidenotesSide'), [
      { value: 'outer', label: t('inspSidenotesOuter') },
      { value: 'spine', label: t('inspSidenotesSpine') },
      { value: 'right', label: t('inspSidenotesRight') },
      { value: 'left', label: t('inspSidenotesLeft') }
    ], currentSidenoteSide, (side) => {
      const typedSide = side as 'outer' | 'spine' | 'right' | 'left';
      this.documentSettings.sidenoteMarginSide = typedSide;
      this.callbacks.onDocumentChange({ sidenoteMarginSide: typedSide });
    }));

    c.appendChild(appCard);

    // Sacred Engine Tools (torah_index, tanakh/masoretic, optical_margin, hyphenation)
    const toolsCard = this.createCard(t('inspSacredToolsTitle'));
    const opticalEnabled = this.documentSettings.opticalMarginEnabled ?? true;
    toolsCard.appendChild(switchRow(t('inspOpticalMargin'), opticalEnabled, (v) => {
      this.documentSettings.opticalMarginEnabled = v;
      this.callbacks.onDocumentChange({ opticalMarginEnabled: v });
    }, { description: t('inspOpticalMarginDesc') }));
    const masoreticEnabled = this.documentSettings.masoreticTypography ?? true;
    toolsCard.appendChild(switchRow(t('inspMasoretic'), masoreticEnabled, (v) => {
      this.documentSettings.masoreticTypography = v;
      this.callbacks.onDocumentChange({ masoreticTypography: v });
      this.render();
    }, { description: t('inspMasoreticDesc') }));
    if (masoreticEnabled) {
      const isHeMas = i18n.getLanguage() === 'he';
      const opts = this.documentSettings.masoreticOptions || {
        contextualAlternates: true,
        rareCantillation: true,
        poeticAccentsEmet: false,
        invertedNun: true
      };
      const updateMasOpt = (patch: Partial<typeof opts>) => {
        const next = { ...opts, ...patch };
        this.documentSettings.masoreticOptions = next;
        this.callbacks.onDocumentChange({ masoreticOptions: next });
      };
      const subBox = el('div', undefined, { style: 'padding-inline-start:12px;border-inline-start:2px solid var(--tok-border-subtle);margin:4px 0 6px;display:flex;flex-direction:column;gap:4px' });
      subBox.appendChild(switchRow(isHeMas ? 'טעמי אמ״ת (תהלים, משלי, איוב)' : 'Sifrei Emet Poetic Accents', opts.poeticAccentsEmet, (v) => updateMasOpt({ poeticAccentsEmet: v })));
      subBox.appendChild(switchRow(isHeMas ? 'טעמים נדירים' : 'Rare Cantillation Marks', opts.rareCantillation, (v) => updateMasOpt({ rareCantillation: v })));
      subBox.appendChild(switchRow(isHeMas ? 'אלטרנטיבות הקשריות (calt)' : 'Contextual Alternates (calt)', opts.contextualAlternates, (v) => updateMasOpt({ contextualAlternates: v })));
      subBox.appendChild(switchRow(isHeMas ? 'נו״ן הפוכה' : 'Inverted Nun', opts.invertedNun, (v) => updateMasOpt({ invertedNun: v })));
      toolsCard.appendChild(subBox);
    }
    const currentHyphenPolicy = this.documentSettings.hyphenationPolicy || 'off';
    toolsCard.appendChild(selectField(t('inspHyphenPolicy'), [
      { value: 'off', label: t('inspHyphenOff') },
      { value: 'maqaf', label: t('inspHyphenMaqaf') },
      { value: 'morphological', label: t('inspHyphenMorph') }
    ], currentHyphenPolicy, (val) => {
      const policy = val as 'off' | 'maqaf' | 'morphological';
      this.documentSettings.hyphenationPolicy = policy;
      this.callbacks.onDocumentChange({ hyphenationPolicy: policy });
    }));
    const currentLastLineRatio = String(this.documentSettings.lastLineMinWidthRatio ?? 0);
    toolsCard.appendChild(selectField('אילוץ שורה אחרונה (רוחב מינימלי)', [
      { value: '0', label: 'כבוי' },
      { value: '0.25', label: '25%' },
      { value: '0.4', label: '40%' },
      { value: '0.55', label: '55%' },
      { value: '0.7', label: '70%' }
    ], currentLastLineRatio, (val) => {
      const ratio = Number(val) || 0;
      this.documentSettings.lastLineMinWidthRatio = ratio;
      this.documentSettings.lastLineMinWords = ratio > 0 ? 2 : 0;
      this.callbacks.onDocumentChange({
        lastLineMinWidthRatio: ratio,
        lastLineMinWords: ratio > 0 ? 2 : 0
      });
    }));
    toolsCard.appendChild(switchRow('מנוע עימוד מסונכרן (Co-Pagination)', Boolean(this.documentSettings.useCoPaginationEngine), (enabled) => {
      this.documentSettings.useCoPaginationEngine = enabled;
      this.callbacks.onDocumentChange({ useCoPaginationEngine: enabled });
    }, { focusKey: 'co-pagination-engine' }));
    toolsCard.appendChild(switchRow('מיקום גליפים מדויק במסך (תואם PDF)', Boolean(this.documentSettings.glyphExactRendering), (enabled) => {
      this.documentSettings.glyphExactRendering = enabled;
      this.callbacks.onDocumentChange({ glyphExactRendering: enabled });
    }, { focusKey: 'glyph-exact-rendering' }));
    toolsCard.appendChild(switchRow('מעקב שינויים (Track Changes)', Boolean(this.documentSettings.trackChangesEnabled), (enabled) => {
      this.documentSettings.trackChangesEnabled = enabled;
      this.callbacks.onDocumentChange({ trackChangesEnabled: enabled });
    }, { focusKey: 'track-changes-enabled' }));
    toolsCard.appendChild(selectField('תצוגת מעקב שינויים', [
      { value: 'Final', label: 'סופי (ללא סימונים)' },
      { value: 'Markup', label: 'סימון שינויים' },
      { value: 'Original', label: 'טקסט מקור' }
    ], this.documentSettings.trackChangesView || 'Final', (val) => {
      const mode = val as 'Final' | 'Markup' | 'Original';
      this.documentSettings.trackChangesView = mode;
      this.callbacks.onDocumentChange({ trackChangesView: mode });
    }));
    toolsCard.appendChild(button(t('inspBuildTorahIndex'), {
      className: 'tok-btn tok-btn-secondary tok-btn-block tok-btn-sm',
      onClick: () => {
        this.callbacks.onOpenTorahIndex?.();
      }
    }));
    c.appendChild(toolsCard);
  }

  private appendLiveGrepCard(c: HTMLElement): void {
    const grepCard = this.createCard(t('inspLiveGrepTitle'));
    grepCard.appendChild(el('div', 'tok-inspector-sub', undefined, t('inspLiveGrepSub')));

    for (const rule of this.grepRules) {
      const row = switchRow(rule.name, rule.enabled, (enabled) => {
        rule.enabled = enabled;
        this.callbacks.onGrepRulesChange?.([...this.grepRules]);
      }, { focusKey: `grep-${rule.id}` });
      row.setAttribute('data-grep-rule-id', rule.id);
      if (!rule.id.startsWith('grep-custom-')) {
        grepCard.appendChild(row);
        continue;
      }
      // User-added rules can be removed again; the built-in presets can only be switched on or off.
      const removable = el('div', 'tok-grep-rule-row');
      removable.appendChild(row);
      removable.appendChild(iconButton('trash', t('inspLiveGrepRemove'), () => {
        this.grepRules = this.grepRules.filter((r) => r.id !== rule.id);
        this.callbacks.onGrepRulesChange?.([...this.grepRules]);
        this.render();
      }, { size: 14, className: 'tok-icon-btn tok-grep-rule-remove', attrs: { 'data-action': 'remove-grep-rule', 'data-grep-remove-id': rule.id } }));
      grepCard.appendChild(removable);
    }

    const customWrap = el('div', 'tok-grep-custom-wrap', { style: 'display:flex;flex-direction:column;gap:6px;margin-top:8px;padding-top:6px;border-top:1px solid var(--tok-border-subtle);' });
    customWrap.appendChild(el('div', 'tok-inspector-sub', undefined, t('inspLiveGrepNewRule')));
    const patternInput = el('input', 'tok-input', {
      type: 'text',
      dir: 'ltr',
      placeholder: t('inspLiveGrepPlaceholder'),
      'aria-label': t('inspLiveGrepNewRule'),
      'data-grep-custom-pattern': 'true'
    });
    const patternError = el('div', 'tok-grep-error', { role: 'alert', hidden: true });
    patternInput.addEventListener('input', () => {
      patternError.hidden = true;
      patternInput.removeAttribute('aria-invalid');
    });
    const styleSelect = el('select', 'tok-select', { 'data-grep-custom-style': 'true' });
    for (const opt of [
      { id: 'parens-80', label: t('inspLiveGrepStyleCitation') },
      { id: 'bold-700', label: t('inspLiveGrepStyleBold') },
      { id: 'rashi-font', label: t('inspLiveGrepStyleRashi') }
    ]) {
      const o = el('option', undefined, { value: opt.id }, opt.label);
      styleSelect.appendChild(o);
    }
    const addBtn = button(t('inspLiveGrepAddBtn'), {
      className: 'tok-btn tok-btn-block tok-btn-sm',
      icon: 'plus',
      iconSize: 14,
      attrs: { 'data-action': 'add-grep-rule' },
      onClick: () => {
        const pat = patternInput.value.trim();
        if (!pat) return;
        try {
          // Same flags the live evaluator uses, so a pattern accepted here always runs.
          new RegExp(pat, 'gu');
        } catch {
          patternError.textContent = t('inspLiveGrepInvalid');
          patternError.hidden = false;
          patternInput.setAttribute('aria-invalid', 'true');
          return;
        }
        const mode = styleSelect.value;
        const newRule: GrepRuleData = {
          id: `grep-custom-${Date.now()}`,
          name: tf('inspLiveGrepCustomName', { p: pat }),
          pattern: pat,
          target_style_id: `char-custom-${mode}`,
          format: mode === 'parens-80'
            ? { character_style_id: 'char-citation-parens', font_scale: 0.80, color: { DeviceCmyk: { c: 0, m: 0, y: 0, k: 0.65 } } }
            : mode === 'rashi-font'
              ? { character_style_id: 'char-rashi', font_family: 'Noto Rashi Hebrew', font_weight: 700 }
              : { character_style_id: 'char-bold', font_weight: 700 },
          enabled: true
        };
        this.grepRules.push(newRule);
        patternInput.value = '';
        this.callbacks.onGrepRulesChange?.([...this.grepRules]);
        this.render();
      }
    });
    customWrap.appendChild(patternInput);
    customWrap.appendChild(el('div', 'tok-inspector-sub', undefined, t('inspLiveGrepPatternHint')));
    customWrap.appendChild(patternError);
    customWrap.appendChild(styleSelect);
    customWrap.appendChild(addBtn);
    grepCard.appendChild(customWrap);

    c.appendChild(grepCard);
  }

  // =========================================================================
  // Value scrubber: label above (drag it to change the value), unit inside the field
  // =========================================================================
  private createScrubber(
    label: string,
    initialVal: number,
    unit: string,
    min: number,
    max: number,
    onChange: (val: number) => void
  ): HTMLElement {
    const wrap = el('div', 'tok-field tok-scrubber-field');
    const id = `tok-scrub-${Math.random().toString(36).slice(2, 9)}`;
    const lbl = el('label', 'tok-field-label tok-scrub', { for: id, title: t('inspScrubHint') }, label);
    wrap.appendChild(lbl);

    const box = el('div', 'tok-field-box');
    const input = el('input', 'tok-input tok-input-number', { id, type: 'text', inputmode: 'decimal' });
    input.value = String(Math.round(initialVal * 10) / 10);
    box.appendChild(input);
    box.appendChild(el('span', 'tok-field-unit', { 'aria-hidden': 'true' }, unit));
    wrap.appendChild(box);

    let isDragging = false;
    let startX = 0;
    let startVal = initialVal;
    let lastVal = initialVal;

    const show = (v: number) => {
      input.value = formatScrubberValue(v, unit).replace(` ${unit}`, '');
    };
    const commit = (v: number) => {
      show(v);
      if (v !== lastVal) {
        lastVal = v;
        onChange(v);
      }
    };

    const onMouseMove = (e: MouseEvent) => {
      if (!isDragging) return;
      const rtl = getComputedStyle(wrap).direction === 'rtl';
      const dx = rtl ? startX - e.clientX : e.clientX - startX;
      commit(clampScrubberValue(startVal + Math.round(dx / 3), min, max));
    };
    const onMouseUp = () => {
      if (!isDragging) return;
      isDragging = false;
      this.activeScrubbers = Math.max(0, this.activeScrubbers - 1);
      document.body.style.cursor = '';
      window.removeEventListener('mousemove', onMouseMove);
      window.removeEventListener('mouseup', onMouseUp);
      window.removeEventListener('blur', onMouseUp);
      document.removeEventListener('visibilitychange', onVisibilityCancel);
      if (this.pendingExternalRender && this.activeScrubbers === 0) {
        this.pendingExternalRender = false;
        this.render();
      }
    };
    const onVisibilityCancel = () => {
      if (document.hidden) onMouseUp();
    };
    lbl.addEventListener('mousedown', (e) => {
      if (e.button !== 0) return;
      isDragging = true;
      this.activeScrubbers++;
      startX = e.clientX;
      startVal = parseScrubberValue(input.value) ?? lastVal;
      document.body.style.cursor = 'ew-resize';
      window.addEventListener('mousemove', onMouseMove);
      window.addEventListener('mouseup', onMouseUp);
      window.addEventListener('blur', onMouseUp);
      document.addEventListener('visibilitychange', onVisibilityCancel);
      e.preventDefault();
    });

    input.addEventListener('change', () => {
      const parsed = parseScrubberValue(input.value);
      if (parsed === null) {
        show(lastVal);
        return;
      }
      commit(clampScrubberValue(parsed, min, max));
    });

    input.addEventListener('keydown', (e: KeyboardEvent) => {
      // Allow control and navigation keys
      if (
        e.key === 'Backspace' ||
        e.key === 'Delete' ||
        e.key === 'Tab' ||
        e.key === 'Escape' ||
        e.key === 'Enter' ||
        e.key === 'ArrowLeft' ||
        e.key === 'ArrowRight' ||
        e.key === 'Home' ||
        e.key === 'End' ||
        e.ctrlKey ||
        e.metaKey ||
        e.altKey
      ) {
        if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
          e.preventDefault();
          const step = (e.shiftKey ? 10 : 1) * (e.key === 'ArrowUp' ? 1 : -1);
          commit(clampScrubberValue((parseScrubberValue(input.value) ?? lastVal) + step, min, max));
        }
        return;
      }

      // Restrict input: allow only digits and decimal point
      if (!/^[0-9.]$/.test(e.key)) {
        e.preventDefault();
        return;
      }

      // Prevent duplicate decimal points
      if (e.key === '.') {
        const val = input.value;
        const selStart = input.selectionStart ?? 0;
        const selEnd = input.selectionEnd ?? 0;
        const selected = val.slice(selStart, selEnd);
        if (val.includes('.') && !selected.includes('.')) {
          e.preventDefault();
        }
      }
    });

    input.addEventListener('beforeinput', (e: any) => {
      if (e.data) {
        if (!/^[0-9.]+$/.test(e.data)) {
          e.preventDefault();
          return;
        }
        if (e.data.includes('.')) {
          const val = input.value;
          const selStart = input.selectionStart ?? 0;
          const selEnd = input.selectionEnd ?? 0;
          const selected = val.slice(selStart, selEnd);
          if (val.includes('.') && !selected.includes('.')) {
            e.preventDefault();
          }
        }
      }
    });

    input.addEventListener('input', () => {
      const sanitized = input.value.replace(/[^0-9.]/g, '').replace(/(\..*?)\./g, '$1');
      if (input.value !== sanitized) {
        input.value = sanitized;
      }
    });

    return wrap;
  }

  private row(a: HTMLElement, b: HTMLElement): HTMLElement {
    const r = el('div', 'tok-field-row');
    r.append(a, b);
    return r;
  }

  private createCard(title: string): HTMLElement {
    const card = el('section', 'tok-inspector-card');
    card.appendChild(el('h3', 'tok-inspector-card-header', undefined, title));
    return card;
  }

  private createHeader(eyebrow: string, title: string, subtitle: string, iconName: IconName, swatch?: string): HTMLElement {
    const header = el('div', 'tok-insp-head');
    header.appendChild(el('span', 'tok-insp-eyebrow', undefined, eyebrow));
    const titleRow = el('div', 'tok-insp-title');
    if (swatch) {
      const sw = el('span', 'tok-swatch', { 'aria-hidden': 'true' });
      sw.style.background = swatch;
      titleRow.appendChild(sw);
    } else {
      const ic = icon(iconName, 16);
      ic.style.color = 'var(--tok-accent-text)';
      titleRow.appendChild(ic);
    }
    titleRow.appendChild(el('h2', undefined, undefined, title));
    header.appendChild(titleRow);
    header.appendChild(el('span', 'tok-insp-sub', undefined, subtitle));
    return header;
  }

  private createStatusRow(label: string, value: string, color: string): HTMLElement {
    const row = el('div', 'tok-status-line');
    row.appendChild(el('span', undefined, undefined, label));
    const v = el('span', undefined, undefined, value);
    v.style.color = color;
    row.appendChild(v);
    return row;
  }
}
