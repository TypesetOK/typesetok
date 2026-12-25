/**
 * StoryToolbar — Responsive, single-row, categorized toolbar and calm sub-bar
 * for the TypesetOK Story Editor.
 *
 * Key guarantees:
 * - Never wraps onto a second line at any pane width (wide / medium / compact / narrow).
 * - Progressive collapse moves controls cleanly into emphasized category triggers
 *   with compact floating popovers mounted on document.body (RTL/LTR viewport-clamped).
 * - Uniform 34px control height, 16px clean SVG icons, zero emojis.
 * - Free editable font size input (6–96pt, 0.5pt step) with preset dropdown.
 * - Smart Flow switcher popover and searchable Font picker popover.
 * - Narrow sub-bar for non-editing metadata (unboxed stats, contrast indicator,
 *   editor UI view zoom, and "Show on page" trigger).
 */

import { i18n, t, tf } from '../i18n.js';
import { createIconElement, type IconName } from '../icons.js';
import {
  DOCUMENT_FONTS,
  getAvailableFonts,
  getRecentFonts,
  getSafeFontStack,
  onFontsChanged,
  recordRecentFont,
  type FontEntry
} from '../fonts.js';
import {
  computeToolbarPopoverPosition,
  EDITOR_TEXT_COLOR_PRESETS,
  formatFontSizePt,
  getStoryToolbarTier,
  parseFontSizeInput,
  STORY_FONT_SIZE_MAX_PT,
  STORY_FONT_SIZE_MIN_PT,
  STORY_FONT_SIZE_PRESETS,
  type StoryToolbarTier
} from '../utils/storyToolbarLayout.js';

export type StoryAlignmentValue =
  | 'Right'
  | 'Center'
  | 'Left'
  | 'Justified'
  | 'JustifiedAll'
  | 'InvertedGoblet';

export type StoryDirectionValue = 'Rtl' | 'Ltr';

export interface StoryToolbarFlowItem {
  id: string;
  name: string;
  color: string;
  paraCount: number;
}

export interface StoryToolbarFormatState {
  bold: boolean;
  italic: boolean;
  underline: boolean;
  fontFamily: string;
  fontSizePt: number;
  color: string | null;
  alignment: StoryAlignmentValue;
  direction: StoryDirectionValue;
  centerLastLine: boolean;
}

export interface StoryToolbarStatsState {
  words: number;
  chars: number;
  paras: number;
  uiFontPx: number;
  contrastAdjusted?: boolean;
  contrastRatio?: number;
}

export interface StoryToolbarCallbacks {
  onSelectFlow: (flowId: string) => void;
  onManageFlows: () => void;
  onToggleFormat: (style: 'bold' | 'italic' | 'underline') => void;
  onClearFormat: (clearParagraphPatch: boolean) => void;
  onSelectFontFamily: (family: string) => void;
  onSelectFontSize: (pt: number) => void;
  onSelectColor: (hex: string | null) => void;
  onSelectAlignment: (alignment: StoryAlignmentValue) => void;
  onToggleCenterLastLine: () => void;
  onIndent: () => void;
  onOutdent: () => void;
  onToggleDirection: (dir: StoryDirectionValue) => void;
  onOpenFindReplace: () => void;
  onOpenCleanupWizard: () => void;
  onStepUiZoom: (deltaPx: number) => void;
  onOpenStatsDialog: () => void;
  onShowOnPage: () => void;
}

type PopoverKind = 'flow' | 'font' | 'size' | 'color' | 'format' | 'align' | 'tools' | null;

const ALIGNMENT_META: ReadonlyArray<{
  value: StoryAlignmentValue;
  icon: IconName;
  labelKey: Parameters<typeof t>[0];
  shortLabelKey: Parameters<typeof t>[0];
}> = [
  { value: 'Right', icon: 'alignRight', labelKey: 'storyAlignRight', shortLabelKey: 'storyAlignRightShort' },
  { value: 'Center', icon: 'alignCenter', labelKey: 'storyAlignCenter', shortLabelKey: 'storyAlignCenterShort' },
  { value: 'Left', icon: 'alignLeft', labelKey: 'storyAlignLeft', shortLabelKey: 'storyAlignLeftShort' },
  { value: 'Justified', icon: 'alignJustify', labelKey: 'storyAlignJustify', shortLabelKey: 'storyAlignJustifyShort' },
  { value: 'JustifiedAll', icon: 'alignJustifyAll', labelKey: 'storyAlignJustifyAll', shortLabelKey: 'storyAlignJustifyAllShort' },
  { value: 'InvertedGoblet', icon: 'alignGoblet', labelKey: 'storyAlignGoblet', shortLabelKey: 'storyAlignGobletShort' }
];

function mk<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
  attrs?: Record<string, string>,
  text?: string
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (attrs) {
    for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
  }
  if (text !== undefined) node.textContent = text;
  return node;
}

function getAlignmentMeta(value: StoryAlignmentValue) {
  return ALIGNMENT_META.find((m) => m.value === value) || ALIGNMENT_META[3];
}

function isEmbeddedFont(family: string): boolean {
  const norm = family.trim().toLowerCase();
  return DOCUMENT_FONTS.some((f) => f.family.trim().toLowerCase() === norm);
}

export class StoryToolbar {
  public readonly element: HTMLElement;
  public readonly subbarElement: HTMLElement;

  private readonly callbacks: StoryToolbarCallbacks;
  private resizeObserver: ResizeObserver | null = null;
  private unsubscribeFonts: (() => void) | null = null;
  private currentTier: StoryToolbarTier = 'wide';

  // Cached state for instant popover rendering and sync
  private flows: StoryToolbarFlowItem[] = [];
  private activeFlowId = 'gemara';
  private activeFlowName = '';
  private activeFlowColor = 'var(--tok-accent-text)';
  private formatState: StoryToolbarFormatState = {
    bold: false,
    italic: false,
    underline: false,
    fontFamily: DOCUMENT_FONTS[0].family,
    fontSizePt: 15,
    color: null,
    alignment: 'Justified',
    direction: 'Rtl',
    centerLastLine: false
  };
  private statsState: StoryToolbarStatsState = {
    words: 0,
    chars: 0,
    paras: 0,
    uiFontPx: 19,
    contrastAdjusted: false
  };

  // Active floating popover
  private openPopover: PopoverKind = null;
  private popoverEl: HTMLElement | null = null;
  private activeTriggerEl: HTMLElement | null = null;

  // Primary toolbar refs
  private flowBtn!: HTMLButtonElement;
  private flowSwatch!: HTMLSpanElement;
  private flowLabel!: HTMLSpanElement;

  private fontBtn!: HTMLButtonElement;
  private fontLabel!: HTMLSpanElement;

  private sizeWrap!: HTMLElement;
  private sizeInput!: HTMLInputElement;
  private sizeDropdownBtn!: HTMLButtonElement;
  private sizeStepDownBtn!: HTMLButtonElement;
  private sizeStepUpBtn!: HTMLButtonElement;

  private boldBtn!: HTMLButtonElement;
  private italicBtn!: HTMLButtonElement;
  private underlineBtn!: HTMLButtonElement;
  private colorBtn!: HTMLButtonElement;
  private colorSwatchBar!: HTMLSpanElement;
  private clearFmtBtn!: HTMLButtonElement;
  private formatMenuBtn!: HTMLButtonElement;
  private formatMenuSwatch!: HTMLSpanElement;

  private alignInlineButtons = new Map<StoryAlignmentValue, HTMLButtonElement>();
  private centerLastInlineBtn!: HTMLButtonElement;
  private outdentInlineBtn!: HTMLButtonElement;
  private indentInlineBtn!: HTMLButtonElement;
  private dirInlineBtn!: HTMLButtonElement;
  private alignMenuBtn!: HTMLButtonElement;
  private alignMenuIconWrap!: HTMLSpanElement;

  private findInlineBtn!: HTMLButtonElement;
  private cleanupInlineBtn!: HTMLButtonElement;
  private toolsMenuBtn!: HTMLButtonElement;

  // Sub-bar refs
  private statsBtn!: HTMLButtonElement;
  private uiZoomValueEl!: HTMLSpanElement;
  private showOnPageBtn!: HTMLButtonElement;

  constructor(callbacks: StoryToolbarCallbacks) {
    this.callbacks = callbacks;

    this.element = mk('div', 'tok-story-toolbar', {
      role: 'toolbar',
      'aria-label': t('storyToolbar'),
      'data-tier': this.currentTier
    });

    this.subbarElement = mk('div', 'tok-story-subbar', {
      role: 'region',
      'aria-label': t('storyToolbar'),
      'data-tier': this.currentTier
    });

    this.buildPrimaryToolbar();
    this.buildSubbar();
    this.bindGlobalListeners();
    this.unsubscribeFonts = onFontsChanged(() => {
      if (this.openPopover === 'font') {
        this.renderFontPopoverBody();
      }
    });
    this.syncFormatUI();
    this.syncFlowUI();
    this.syncStatsUI();
  }

  private buildPrimaryToolbar(): void {
    // 1. Flow switcher group
    const flowGroup = mk('div', 'tok-st-group tok-st-group-flow');
    this.flowBtn = mk('button', 'tok-st-btn tok-st-flow-btn', {
      type: 'button',
      'aria-haspopup': 'menu',
      'aria-expanded': 'false',
      title: t('storyFlowSelectTitle')
    });
    this.flowSwatch = mk('span', 'tok-st-flow-swatch', { 'aria-hidden': 'true' });
    this.flowLabel = mk('span', 'tok-st-flow-label');
    const flowChev = createIconElement('chevronDown', 12, 'tok-st-chev');
    this.flowBtn.append(this.flowSwatch, this.flowLabel, flowChev);
    this.flowBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      this.togglePopover('flow', this.flowBtn);
    });
    flowGroup.appendChild(this.flowBtn);
    this.element.appendChild(flowGroup);

    this.element.appendChild(mk('span', 'tok-st-divider tok-st-div-after-flow', { 'aria-hidden': 'true' }));

    // 2. Font & free font size group
    const typeGroup = mk('div', 'tok-st-group tok-st-group-type');

    this.fontBtn = mk('button', 'tok-st-btn tok-st-font-btn', {
      type: 'button',
      'aria-haspopup': 'dialog',
      'aria-expanded': 'false',
      'aria-label': t('storyFontFamilyLabel'),
      title: t('storyFontFamilyLabel')
    });
    const fontIcon = createIconElement('typography', 15, 'tok-st-font-icon');
    this.fontLabel = mk('span', 'tok-st-font-label');
    const fontChev = createIconElement('chevronDown', 12, 'tok-st-chev');
    this.fontBtn.append(fontIcon, this.fontLabel, fontChev);
    this.fontBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      this.togglePopover('font', this.fontBtn);
    });

    // Editable free font size control (6-96pt) + dropdown presets + optional steppers
    this.sizeWrap = mk('div', 'tok-st-size-wrap', {
      role: 'group',
      'aria-label': t('storyFontSizeInput')
    });

    this.sizeStepDownBtn = mk('button', 'tok-st-size-step tok-st-size-step-wide', {
      type: 'button',
      title: t('storyFontSizeStepDown'),
      'aria-label': t('storyFontSizeStepDown')
    });
    this.sizeStepDownBtn.appendChild(createIconElement('minus', 12));
    this.sizeStepDownBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      this.commitFontSize(this.formatState.fontSizePt - 1);
    });

    this.sizeInput = mk('input', 'tok-st-size-input', {
      type: 'text',
      inputmode: 'decimal',
      autocomplete: 'off',
      spellcheck: 'false',
      'aria-label': t('storyFontSizeInput'),
      title: t('storyFontSizeInput')
    });
    this.sizeInput.addEventListener('focus', () => {
      this.sizeInput.select();
    });
    this.sizeInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        this.applyInputFontSize();
        this.sizeInput.blur();
      } else if (e.key === 'Escape') {
        e.preventDefault();
        this.sizeInput.value = formatFontSizePt(this.formatState.fontSizePt);
        this.sizeInput.blur();
      } else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
        e.preventDefault();
        const step = e.shiftKey ? 0.5 : 1;
        const delta = e.key === 'ArrowUp' ? step : -step;
        const base = parseFontSizeInput(this.sizeInput.value) ?? this.formatState.fontSizePt;
        this.commitFontSize(base + delta);
      }
    });
    this.sizeInput.addEventListener('blur', () => {
      this.applyInputFontSize();
    });

    this.sizeDropdownBtn = mk('button', 'tok-st-size-chev', {
      type: 'button',
      'aria-haspopup': 'listbox',
      'aria-expanded': 'false',
      title: t('storyFontSizePresets'),
      'aria-label': t('storyFontSizePresets')
    });
    this.sizeDropdownBtn.appendChild(createIconElement('chevronDown', 11));
    this.sizeDropdownBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      this.togglePopover('size', this.sizeWrap);
    });

    this.sizeStepUpBtn = mk('button', 'tok-st-size-step tok-st-size-step-wide', {
      type: 'button',
      title: t('storyFontSizeStepUp'),
      'aria-label': t('storyFontSizeStepUp')
    });
    this.sizeStepUpBtn.appendChild(createIconElement('plus', 12));
    this.sizeStepUpBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      this.commitFontSize(this.formatState.fontSizePt + 1);
    });

    this.sizeWrap.append(
      this.sizeStepDownBtn,
      this.sizeInput,
      this.sizeDropdownBtn,
      this.sizeStepUpBtn
    );

    typeGroup.append(this.fontBtn, this.sizeWrap);
    this.element.appendChild(typeGroup);

    this.element.appendChild(mk('span', 'tok-st-divider tok-st-div-after-type', { 'aria-hidden': 'true' }));

    // 3. Text Formatting group (inline on wide/medium; collapsed trigger on compact/narrow)
    const fmtGroup = mk('div', 'tok-st-group tok-st-group-format');
    const fmtInline = mk('div', 'tok-st-inline tok-st-format-inline');

    this.boldBtn = this.makeIconBtn('bold', t('storyBold'), () => this.callbacks.onToggleFormat('bold'));
    this.italicBtn = this.makeIconBtn('italic', t('storyItalic'), () => this.callbacks.onToggleFormat('italic'));
    this.underlineBtn = this.makeIconBtn('underline', t('storyUnderline'), () => this.callbacks.onToggleFormat('underline'));

    this.colorBtn = mk('button', 'tok-st-btn tok-st-color-btn', {
      type: 'button',
      'aria-haspopup': 'dialog',
      'aria-expanded': 'false',
      title: t('storyColorLabel'),
      'aria-label': t('storyColorLabel')
    });
    const colorGlyph = mk('span', 'tok-st-color-glyph', { 'aria-hidden': 'true' }, 'א');
    this.colorSwatchBar = mk('span', 'tok-st-color-bar', { 'aria-hidden': 'true' });
    this.colorBtn.append(colorGlyph, this.colorSwatchBar);
    this.colorBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      this.togglePopover('color', this.colorBtn);
    });

    this.clearFmtBtn = this.makeIconBtn('clearFormat', t('storyClearFormat'), (ev) => {
      this.callbacks.onClearFormat(ev.shiftKey);
    });

    fmtInline.append(this.boldBtn, this.italicBtn, this.underlineBtn, this.colorBtn, this.clearFmtBtn);

    // Collapsed Format category button (compact & narrow)
    this.formatMenuBtn = mk('button', 'tok-st-btn tok-st-cat-btn tok-st-format-trigger', {
      type: 'button',
      'aria-haspopup': 'dialog',
      'aria-expanded': 'false',
      title: t('storyFormatGroup'),
      'aria-label': t('storyFormatGroup')
    });
    const fmtTriggerGlyphWrap = mk('span', 'tok-st-fmt-trigger-inner', { 'aria-hidden': 'true' });
    fmtTriggerGlyphWrap.appendChild(mk('span', 'tok-st-color-glyph', undefined, 'א'));
    this.formatMenuSwatch = mk('span', 'tok-st-color-bar');
    fmtTriggerGlyphWrap.appendChild(this.formatMenuSwatch);
    this.formatMenuBtn.append(fmtTriggerGlyphWrap, createIconElement('chevronDown', 12, 'tok-st-chev'));
    this.formatMenuBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      this.togglePopover('format', this.formatMenuBtn);
    });

    fmtGroup.append(fmtInline, this.formatMenuBtn);
    this.element.appendChild(fmtGroup);

    this.element.appendChild(mk('span', 'tok-st-divider tok-st-div-after-format', { 'aria-hidden': 'true' }));

    // 4. Alignment & Paragraph group (inline all 6 + para tools on wide; collapsed active alignment on medium/compact/narrow)
    const alignGroup = mk('div', 'tok-st-group tok-st-group-align');
    const alignInline = mk('div', 'tok-st-inline tok-st-align-inline');

    for (const meta of ALIGNMENT_META) {
      const btn = this.makeIconBtn(meta.icon, t(meta.labelKey), () => {
        this.callbacks.onSelectAlignment(meta.value);
      });
      this.alignInlineButtons.set(meta.value, btn);
      alignInline.appendChild(btn);
    }

    alignInline.appendChild(mk('span', 'tok-st-divider tok-st-divider-soft', { 'aria-hidden': 'true' }));

    this.centerLastInlineBtn = this.makeIconBtn('centerLastLine', t('storyCenterLastLine'), () => {
      this.callbacks.onToggleCenterLastLine();
    });
    this.outdentInlineBtn = this.makeIconBtn('outdent', t('storyOutdent'), () => {
      this.callbacks.onOutdent();
    });
    this.indentInlineBtn = this.makeIconBtn('indent', t('storyIndent'), () => {
      this.callbacks.onIndent();
    });
    this.dirInlineBtn = this.makeIconBtn('directionRtl', t('storyDirectionRtl'), () => {
      const next: StoryDirectionValue = this.formatState.direction === 'Rtl' ? 'Ltr' : 'Rtl';
      this.callbacks.onToggleDirection(next);
    });

    alignInline.append(
      this.centerLastInlineBtn,
      this.outdentInlineBtn,
      this.indentInlineBtn,
      this.dirInlineBtn
    );

    // Collapsed Alignment & Paragraph category button (shows active alignment icon + chevron)
    this.alignMenuBtn = mk('button', 'tok-st-btn tok-st-cat-btn tok-st-align-trigger', {
      type: 'button',
      'aria-haspopup': 'dialog',
      'aria-expanded': 'false',
      title: t('storyAlignGroup'),
      'aria-label': t('storyAlignGroup')
    });
    this.alignMenuIconWrap = mk('span', 'tok-st-align-active-icon', { 'aria-hidden': 'true' });
    this.alignMenuBtn.append(this.alignMenuIconWrap, createIconElement('chevronDown', 12, 'tok-st-chev'));
    this.alignMenuBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      this.togglePopover('align', this.alignMenuBtn);
    });

    alignGroup.append(alignInline, this.alignMenuBtn);
    this.element.appendChild(alignGroup);

    this.element.appendChild(mk('span', 'tok-st-divider tok-st-div-after-align', { 'aria-hidden': 'true' }));

    // 5. Tools group (Find & Replace, Cleanup Wizard)
    const toolsGroup = mk('div', 'tok-st-group tok-st-group-tools');
    const toolsInline = mk('div', 'tok-st-inline tok-st-tools-inline');

    this.findInlineBtn = this.makeIconBtn('search', t('storyFindReplace'), () => {
      this.callbacks.onOpenFindReplace();
    });
    this.cleanupInlineBtn = this.makeIconBtn('sparkle', t('storyCleanupWizard'), () => {
      this.callbacks.onOpenCleanupWizard();
    });
    toolsInline.append(this.findInlineBtn, this.cleanupInlineBtn);

    this.toolsMenuBtn = mk('button', 'tok-st-btn tok-st-cat-btn tok-st-tools-trigger', {
      type: 'button',
      'aria-haspopup': 'menu',
      'aria-expanded': 'false',
      title: t('storyToolsGroup'),
      'aria-label': t('storyToolsGroup')
    });
    this.toolsMenuBtn.append(
      createIconElement('tools', 16),
      createIconElement('chevronDown', 12, 'tok-st-chev')
    );
    this.toolsMenuBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      this.togglePopover('tools', this.toolsMenuBtn);
    });

    toolsGroup.append(toolsInline, this.toolsMenuBtn);
    this.element.appendChild(toolsGroup);
  }

  private buildSubbar(): void {
    // Unboxed stats clickable to open detailed text statistics modal
    this.statsBtn = mk('button', 'tok-st-subbar-stats', {
      type: 'button',
      title: t('storyStatsTooltip'),
      'aria-label': t('storyStatsTooltip')
    });
    this.statsBtn.addEventListener('click', () => this.callbacks.onOpenStatsDialog());

    const spacer = mk('span', 'tok-grow', { 'aria-hidden': 'true' });

    // Quiet editor UI display scale control (separate from print pt size!)
    const zoomGroup = mk('div', 'tok-st-subbar-zoom', {
      role: 'group',
      title: t('storyUiZoomTitle'),
      'aria-label': t('storyUiZoomTitle')
    });
    const zoomLabel = mk('span', 'tok-st-subbar-label', undefined, t('storyUiZoomLabel'));
    const zoomOutBtn = mk('button', 'tok-st-subbar-btn', {
      type: 'button',
      title: t('storyFontSmaller'),
      'aria-label': t('storyFontSmaller')
    }, 'א⁻');
    zoomOutBtn.addEventListener('click', () => this.callbacks.onStepUiZoom(-1));

    this.uiZoomValueEl = mk('span', 'tok-st-subbar-zoom-val', undefined, '19px');

    const zoomInBtn = mk('button', 'tok-st-subbar-btn', {
      type: 'button',
      title: t('storyFontLarger'),
      'aria-label': t('storyFontLarger')
    }, 'א⁺');
    zoomInBtn.addEventListener('click', () => this.callbacks.onStepUiZoom(1));

    zoomGroup.append(zoomLabel, zoomOutBtn, this.uiZoomValueEl, zoomInBtn);

    const subDiv = mk('span', 'tok-st-subbar-divider', { 'aria-hidden': 'true' });

    this.showOnPageBtn = mk('button', 'tok-st-subbar-page-btn', {
      type: 'button',
      title: t('storyShowOnPage'),
      'aria-label': t('storyShowOnPage')
    });
    this.showOnPageBtn.append(
      createIconElement('canvas', 14),
      mk('span', 'tok-st-subbar-page-label', undefined, t('storyShowOnPage'))
    );
    this.showOnPageBtn.addEventListener('click', () => this.callbacks.onShowOnPage());

    this.subbarElement.append(this.statsBtn, spacer, zoomGroup, subDiv, this.showOnPageBtn);
  }

  private makeIconBtn(
    iconName: IconName,
    label: string,
    onClick: (ev: MouseEvent) => void
  ): HTMLButtonElement {
    const btn = mk('button', 'tok-st-btn tok-st-icon-btn', {
      type: 'button',
      title: label,
      'aria-label': label,
      'aria-pressed': 'false'
    });
    btn.appendChild(createIconElement(iconName, 16));
    btn.addEventListener('click', (ev) => {
      onClick(ev);
    });
    return btn;
  }

  private applyInputFontSize(): void {
    const parsed = parseFontSizeInput(this.sizeInput.value);
    if (parsed === null) {
      this.sizeInput.value = formatFontSizePt(this.formatState.fontSizePt);
      return;
    }
    this.sizeInput.value = formatFontSizePt(parsed);
    if (Math.abs(parsed - this.formatState.fontSizePt) > 0.01) {
      this.commitFontSize(parsed);
    }
  }

  private commitFontSize(rawPt: number): void {
    const clamped = Math.max(
      STORY_FONT_SIZE_MIN_PT,
      Math.min(STORY_FONT_SIZE_MAX_PT, Math.round(rawPt * 2) / 2)
    );
    this.formatState = { ...this.formatState, fontSizePt: clamped };
    this.sizeInput.value = formatFontSizePt(clamped);
    this.callbacks.onSelectFontSize(clamped);
  }

  /** Attaches a ResizeObserver to the Story Editor pane to collapse progressively without wrapping. */
  public observeContainer(container: HTMLElement): void {
    this.resizeObserver?.disconnect();
    const update = (width: number) => {
      const next = getStoryToolbarTier(width);
      if (next !== this.currentTier) {
        this.currentTier = next;
        this.element.dataset.tier = next;
        this.subbarElement.dataset.tier = next;
        this.closePopover();
      }
    };
    const initialW = container.getBoundingClientRect().width;
    if (initialW > 0) update(initialW);
    if (typeof ResizeObserver !== 'undefined') {
      this.resizeObserver = new ResizeObserver((entries) => {
        for (const entry of entries) {
          const w = entry.contentRect.width;
          if (w > 0) update(w);
        }
      });
      this.resizeObserver.observe(container);
    }
  }

  public getTier(): StoryToolbarTier {
    return this.currentTier;
  }

  public setFlows(flows: StoryToolbarFlowItem[], activeFlowId: string, activeName: string, activeColor?: string): void {
    this.flows = flows;
    this.activeFlowId = activeFlowId;
    this.activeFlowName = activeName;
    this.activeFlowColor = activeColor || flows.find((f) => f.id === activeFlowId)?.color || 'var(--tok-accent-text)';
    this.syncFlowUI();
    if (this.openPopover === 'flow') {
      this.renderFlowPopoverBody();
    }
  }

  public setFormatState(next: Partial<StoryToolbarFormatState>): void {
    this.formatState = { ...this.formatState, ...next };
    this.syncFormatUI();
    if (!this.popoverEl) return;
    if (this.openPopover === 'align') this.syncAlignPopoverUI(this.popoverEl);
    if (this.openPopover === 'format') this.syncFormatPopoverUI(this.popoverEl);
    if (this.openPopover === 'color') this.syncColorSectionUI(this.popoverEl);
    if (this.openPopover === 'size') this.syncSizePopoverUI(this.popoverEl);
  }

  public setStats(next: Partial<StoryToolbarStatsState>): void {
    this.statsState = { ...this.statsState, ...next };
    this.syncStatsUI();
  }

  private syncFlowUI(): void {
    this.flowSwatch.style.background = this.activeFlowColor;
    this.flowLabel.textContent = this.activeFlowName;
    this.flowBtn.setAttribute('aria-label', tf('storyFlowChip', { name: this.activeFlowName }));
  }

  private syncFormatUI(): void {
    const f = this.formatState;

    // Font trigger
    this.fontLabel.textContent = f.fontFamily;
    this.fontBtn.title = `${t('storyFontFamilyLabel')}: ${f.fontFamily}`;

    // Font size input (do not clobber while user is actively typing)
    if (document.activeElement !== this.sizeInput) {
      this.sizeInput.value = formatFontSizePt(f.fontSizePt);
    }

    // Inline format buttons
    this.setToggleState(this.boldBtn, f.bold);
    this.setToggleState(this.italicBtn, f.italic);
    this.setToggleState(this.underlineBtn, f.underline);

    const swatchColor = f.color || 'var(--tok-text-primary)';
    this.colorSwatchBar.style.background = swatchColor;
    this.formatMenuSwatch.style.background = swatchColor;
    const fmtActive = f.bold || f.italic || f.underline || Boolean(f.color);
    this.formatMenuBtn.classList.toggle('is-active', fmtActive);

    // Inline alignments + active alignment icon on collapsed trigger
    for (const [value, btn] of this.alignInlineButtons.entries()) {
      this.setToggleState(btn, f.alignment === value);
    }
    const activeAlignMeta = getAlignmentMeta(f.alignment);
    this.alignMenuIconWrap.replaceChildren(createIconElement(activeAlignMeta.icon, 16));
    this.alignMenuBtn.title = `${t('storyAlignGroup')}: ${t(activeAlignMeta.labelKey)}`;
    this.alignMenuBtn.setAttribute('aria-label', `${t('storyAlignGroup')}: ${t(activeAlignMeta.labelKey)}`);

    this.setToggleState(this.centerLastInlineBtn, f.centerLastLine);
    const isLtr = f.direction === 'Ltr';
    this.dirInlineBtn.replaceChildren(createIconElement(isLtr ? 'directionLtr' : 'directionRtl', 16));
    this.dirInlineBtn.title = isLtr ? t('storyDirectionLtr') : t('storyDirectionRtl');
    this.dirInlineBtn.setAttribute('aria-label', isLtr ? t('storyDirectionLtr') : t('storyDirectionRtl'));
    this.setToggleState(this.dirInlineBtn, isLtr);
  }

  private setToggleState(btn: HTMLButtonElement, active: boolean): void {
    btn.classList.toggle('is-active', active);
    btn.setAttribute('aria-pressed', String(active));
  }

  private syncStatsUI(): void {
    const { words, chars, paras, uiFontPx, contrastAdjusted, contrastRatio } = this.statsState;
    const parts = [
      tf('storyWordsCount', { n: words.toLocaleString() }),
      tf('storyCharsCount', { n: chars.toLocaleString() }),
      tf('storyParasCount', { n: paras.toLocaleString() })
    ];
    if (contrastAdjusted) {
      parts.push(t('storyContrastAdjusted'));
    }
    this.statsBtn.textContent = parts.join('  ·  ');
    this.statsBtn.title = contrastAdjusted && contrastRatio
      ? `${t('storyStatsTooltip')} · ${t('storyContrastAdjusted')} (${contrastRatio}:1)`
      : t('storyStatsTooltip');
    this.uiZoomValueEl.textContent = `${Math.round(uiFontPx)}px`;
  }

  // ---------------------------------------------------------------------------
  // Popover Management
  // ---------------------------------------------------------------------------

  private togglePopover(kind: Exclude<PopoverKind, null>, trigger: HTMLElement): void {
    if (this.openPopover === kind) {
      this.closePopover();
      return;
    }
    this.closePopover();
    this.openPopover = kind;
    this.activeTriggerEl = trigger;
    trigger.setAttribute('aria-expanded', 'true');
    trigger.classList.add('is-open');

    const pop = mk('div', `tok-st-popover tok-st-popover-${kind}`, {
      role: kind === 'flow' || kind === 'tools' ? 'menu' : 'dialog',
      dir: i18n.getDirection()
    });
    pop.addEventListener('click', (e) => e.stopPropagation());
    this.popoverEl = pop;
    document.body.appendChild(pop);

    switch (kind) {
      case 'flow':
        this.renderFlowPopoverBody();
        break;
      case 'font':
        this.renderFontPopoverBody();
        break;
      case 'size':
        this.renderSizePopoverBody();
        break;
      case 'color':
        this.renderColorPopoverBody();
        break;
      case 'format':
        this.renderFormatPopoverBody();
        break;
      case 'align':
        this.renderAlignPopoverBody();
        break;
      case 'tools':
        this.renderToolsPopoverBody();
        break;
    }

    this.positionPopover(trigger, pop);
  }

  private positionPopover(trigger: HTMLElement, pop: HTMLElement): void {
    const anchor = trigger.getBoundingClientRect();
    const measuredW = pop.offsetWidth || 220;
    const measuredH = pop.offsetHeight || 260;
    const pos = computeToolbarPopoverPosition({
      anchor: { left: anchor.left, top: anchor.top, width: anchor.width, height: anchor.height },
      popoverWidth: measuredW,
      popoverHeight: measuredH,
      viewportWidth: window.innerWidth,
      viewportHeight: window.innerHeight,
      isRtl: i18n.getDirection() === 'rtl'
    });
    pop.style.left = `${pos.left}px`;
    pop.style.top = `${pos.top}px`;
    pop.style.maxWidth = `${pos.maxWidth}px`;
    pop.style.maxHeight = `${pos.maxHeight}px`;
  }

  public closePopover(): void {
    if (this.popoverEl) {
      this.popoverEl.remove();
      this.popoverEl = null;
    }
    if (this.activeTriggerEl) {
      this.activeTriggerEl.setAttribute('aria-expanded', 'false');
      this.activeTriggerEl.classList.remove('is-open');
      this.activeTriggerEl = null;
    }
    this.openPopover = null;
  }

  private renderFlowPopoverBody(): void {
    if (!this.popoverEl) return;
    this.popoverEl.replaceChildren();
    this.popoverEl.appendChild(mk('div', 'tok-st-pop-title', undefined, t('storyFlowSelectTitle')));

    const list = mk('div', 'tok-st-pop-list');
    for (const flow of this.flows) {
      const active = flow.id === this.activeFlowId;
      const row = mk('button', `tok-st-pop-item${active ? ' is-active' : ''}`, {
        type: 'button',
        role: 'menuitemradio',
        'aria-checked': String(active)
      });
      const sw = mk('span', 'tok-st-flow-swatch', { 'aria-hidden': 'true' });
      sw.style.background = flow.color || 'var(--tok-accent-text)';
      const name = mk('span', 'tok-st-pop-item-label', undefined, flow.name);
      const count = mk('span', 'tok-st-pop-item-meta', undefined, String(flow.paraCount));
      const checkWrap = mk('span', 'tok-st-pop-check', { 'aria-hidden': 'true' });
      if (active) checkWrap.appendChild(createIconElement('check', 14));
      row.append(sw, name, count, checkWrap);
      row.addEventListener('click', () => {
        this.callbacks.onSelectFlow(flow.id);
        this.closePopover();
      });
      list.appendChild(row);
    }
    this.popoverEl.appendChild(list);

    this.popoverEl.appendChild(mk('div', 'tok-st-pop-sep'));
    const manageBtn = mk('button', 'tok-st-pop-item tok-st-pop-footer-btn', {
      type: 'button',
      role: 'menuitem'
    });
    manageBtn.append(createIconElement('flows', 14), mk('span', 'tok-st-pop-item-label', undefined, t('storyManageFlows')));
    manageBtn.addEventListener('click', () => {
      this.closePopover();
      this.callbacks.onManageFlows();
    });
    this.popoverEl.appendChild(manageBtn);
  }

  private renderFontPopoverBody(): void {
    if (!this.popoverEl) return;
    this.popoverEl.replaceChildren();

    const searchWrap = mk('div', 'tok-st-font-search-wrap');
    searchWrap.appendChild(createIconElement('search', 14, 'tok-st-font-search-icon'));
    const searchInput = mk('input', 'tok-st-font-search', {
      type: 'text',
      placeholder: t('storyFontSearch'),
      'aria-label': t('storyFontSearch'),
      autocomplete: 'off'
    });
    searchWrap.appendChild(searchInput);

    const listEl = mk('div', 'tok-st-font-list');
    this.popoverEl.append(searchWrap, listEl);

    const drawList = (query: string) => {
      listEl.replaceChildren();
      const q = query.trim().toLowerCase();
      const allFonts = getAvailableFonts();
      const all = q
        ? allFonts.filter((f) => f.family.toLowerCase().includes(q) || f.label.toLowerCase().includes(q))
        : allFonts;
      if (all.length === 0) {
        listEl.appendChild(mk('div', 'tok-st-pop-empty', undefined, t('storyFontNoMatch')));
        return;
      }

      const recentNames = q ? [] : getRecentFonts();
      const recent: FontEntry[] = [];
      for (const name of recentNames) {
        const match = allFonts.find((f) => f.family.toLowerCase() === name.toLowerCase());
        if (match) recent.push(match);
      }

      const embedded: FontEntry[] = [];
      const system: FontEntry[] = [];
      for (const f of all) {
        if (isEmbeddedFont(f.family)) embedded.push(f);
        else system.push(f);
      }

      const addGroup = (title: string, items: FontEntry[], markEmbedded: boolean) => {
        if (items.length === 0) return;
        listEl.appendChild(mk('div', 'tok-st-pop-section', undefined, title));
        for (const font of items) {
          const active = font.family.toLowerCase() === this.formatState.fontFamily.toLowerCase();
          const row = mk('button', `tok-st-pop-item tok-st-font-item${active ? ' is-active' : ''}`, {
            type: 'button',
            'aria-pressed': String(active),
            style: 'content-visibility:auto;contain-intrinsic-size:auto 32px;'
          });
          const labelSpan = mk('span', 'tok-st-font-sample', undefined, font.label || font.family);
          labelSpan.style.fontFamily = getSafeFontStack(font.family);
          row.appendChild(labelSpan);
          if (markEmbedded) {
            row.appendChild(mk('span', 'tok-st-pop-item-meta', undefined, t('storyFontEmbeddedBadge')));
          }
          const checkWrap = mk('span', 'tok-st-pop-check', { 'aria-hidden': 'true' });
          if (active) checkWrap.appendChild(createIconElement('check', 14));
          row.appendChild(checkWrap);
          row.addEventListener('click', () => {
            recordRecentFont(font.family);
            this.callbacks.onSelectFontFamily(font.family);
            this.closePopover();
          });
          listEl.appendChild(row);
        }
      };

      if (recent.length > 0) {
        addGroup(i18n.getLanguage() === 'en' ? 'Recent' : 'בשימוש לאחרונה', recent, false);
      }
      addGroup(t('storyFontsEmbedded'), embedded, true);
      addGroup(t('storyFontsSystem'), system, false);
    };

    drawList('');
    searchInput.addEventListener('input', () => drawList(searchInput.value));
    requestAnimationFrame(() => searchInput.focus());
  }

  private renderSizePopoverBody(): void {
    if (!this.popoverEl) return;
    this.popoverEl.replaceChildren();

    const stepRow = mk('div', 'tok-st-size-pop-steps');
    const minusBtn = mk('button', 'tok-st-pop-chip-btn', { type: 'button', 'aria-label': t('storyFontSizeStepDown') });
    minusBtn.append(createIconElement('minus', 14), mk('span', undefined, undefined, '−1pt'));
    minusBtn.addEventListener('click', () => this.commitFontSize(this.formatState.fontSizePt - 1));

    const plusBtn = mk('button', 'tok-st-pop-chip-btn', { type: 'button', 'aria-label': t('storyFontSizeStepUp') });
    plusBtn.append(createIconElement('plus', 14), mk('span', undefined, undefined, '+1pt'));
    plusBtn.addEventListener('click', () => this.commitFontSize(this.formatState.fontSizePt + 1));

    stepRow.append(minusBtn, plusBtn);
    this.popoverEl.append(stepRow, mk('div', 'tok-st-pop-sep'));

    const grid = mk('div', 'tok-st-size-grid', { role: 'listbox' });
    for (const pt of STORY_FONT_SIZE_PRESETS) {
      const active = Math.abs(this.formatState.fontSizePt - pt) < 0.05;
      const opt = mk('button', `tok-st-size-opt${active ? ' is-active' : ''}`, {
        type: 'button',
        role: 'option',
        'data-pt': String(pt),
        'aria-selected': String(active)
      }, `${pt}`);
      opt.addEventListener('click', () => {
        this.commitFontSize(pt);
        this.closePopover();
      });
      grid.appendChild(opt);
    }
    this.popoverEl.appendChild(grid);
  }

  private syncSizePopoverUI(root: ParentNode): void {
    root.querySelectorAll<HTMLButtonElement>('.tok-st-size-opt').forEach((opt) => {
      const pt = Number(opt.dataset.pt);
      const active = Number.isFinite(pt) && Math.abs(this.formatState.fontSizePt - pt) < 0.05;
      opt.classList.toggle('is-active', active);
      opt.setAttribute('aria-selected', String(active));
    });
  }

  private syncColorSectionUI(root: ParentNode): void {
    const activeHex = (this.formatState.color || '').toLowerCase();
    root.querySelectorAll<HTMLButtonElement>('.tok-st-color-swatch').forEach((sw) => {
      const active = Boolean(activeHex) && sw.dataset.hex === activeHex;
      sw.classList.toggle('is-active', active);
      sw.setAttribute('aria-pressed', String(active));
    });
    const nativeInput = root.querySelector<HTMLInputElement>('.tok-st-color-native');
    if (nativeInput && document.activeElement !== nativeInput) {
      const nextVal = this.formatState.color && /^#[0-9a-f]{6}$/i.test(this.formatState.color)
        ? this.formatState.color
        : '#1B1A17';
      if (nativeInput.value.toLowerCase() !== nextVal.toLowerCase()) {
        nativeInput.value = nextVal;
      }
    }
  }

  private syncFormatPopoverUI(root: ParentNode): void {
    const map: Record<string, boolean> = {
      bold: this.formatState.bold,
      italic: this.formatState.italic,
      underline: this.formatState.underline
    };
    root.querySelectorAll<HTMLButtonElement>('button[data-fmt]').forEach((btn) => {
      const key = btn.dataset.fmt;
      if (key && key in map) {
        this.setToggleState(btn, map[key]);
      }
    });
    this.syncColorSectionUI(root);
  }

  private syncAlignPopoverUI(root: ParentNode): void {
    root.querySelectorAll<HTMLButtonElement>('button[data-align]').forEach((btn) => {
      this.setToggleState(btn, btn.dataset.align === this.formatState.alignment);
    });
    const centerLast = root.querySelector<HTMLButtonElement>('button[data-para="centerLastLine"]');
    if (centerLast) this.setToggleState(centerLast, this.formatState.centerLastLine);
    const rtlBtn = root.querySelector<HTMLButtonElement>('button[data-para="Rtl"]');
    if (rtlBtn) this.setToggleState(rtlBtn, this.formatState.direction === 'Rtl');
    const ltrBtn = root.querySelector<HTMLButtonElement>('button[data-para="Ltr"]');
    if (ltrBtn) this.setToggleState(ltrBtn, this.formatState.direction === 'Ltr');
  }

  private buildColorSection(closeOnPick: boolean): HTMLElement {
    const frag = mk('div', 'tok-st-color-section');
    frag.appendChild(mk('div', 'tok-st-pop-title', undefined, t('storyColorPresets')));

    const grid = mk('div', 'tok-st-color-grid');
    for (const preset of EDITOR_TEXT_COLOR_PRESETS) {
      const label = t(preset.labelKey);
      const active = (this.formatState.color || '').toLowerCase() === preset.hex.toLowerCase();
      const sw = mk('button', `tok-st-color-swatch${active ? ' is-active' : ''}`, {
        type: 'button',
        'data-hex': preset.hex.toLowerCase(),
        title: label,
        'aria-label': label,
        'aria-pressed': String(active)
      });
      sw.style.background = preset.hex;
      sw.addEventListener('click', () => {
        this.callbacks.onSelectColor(preset.hex);
        if (closeOnPick) this.closePopover();
      });
      grid.appendChild(sw);
    }
    frag.appendChild(grid);

    const actions = mk('div', 'tok-st-color-actions');
    const customLabel = mk('label', 'tok-st-pop-chip-btn tok-st-color-custom-btn');
    const nativeInput = mk('input', 'tok-st-color-native', {
      type: 'color',
      value: this.formatState.color && /^#[0-9a-f]{6}$/i.test(this.formatState.color)
        ? this.formatState.color
        : '#1B1A17',
      'aria-label': t('storyColorCustom')
    });
    nativeInput.addEventListener('input', () => {
      this.callbacks.onSelectColor(nativeInput.value);
    });
    customLabel.append(mk('span', undefined, undefined, t('storyColorCustom')), nativeInput);

    const resetBtn = mk('button', 'tok-st-pop-chip-btn', {
      type: 'button',
      title: t('storyColorReset')
    }, t('storyColorReset'));
    resetBtn.addEventListener('click', () => {
      this.callbacks.onSelectColor(null);
      if (closeOnPick) this.closePopover();
    });

    actions.append(customLabel, resetBtn);
    frag.appendChild(actions);
    return frag;
  }

  private renderColorPopoverBody(): void {
    if (!this.popoverEl) return;
    this.popoverEl.replaceChildren(this.buildColorSection(true));
  }

  private renderFormatPopoverBody(): void {
    if (!this.popoverEl) return;
    this.popoverEl.replaceChildren();
    this.popoverEl.appendChild(mk('div', 'tok-st-pop-title', undefined, t('storyFormatGroup')));

    const row = mk('div', 'tok-st-pop-icon-row');
    const bBtn = this.makeIconBtn('bold', t('storyBold'), () => this.callbacks.onToggleFormat('bold'));
    bBtn.dataset.fmt = 'bold';
    const iBtn = this.makeIconBtn('italic', t('storyItalic'), () => this.callbacks.onToggleFormat('italic'));
    iBtn.dataset.fmt = 'italic';
    const uBtn = this.makeIconBtn('underline', t('storyUnderline'), () => this.callbacks.onToggleFormat('underline'));
    uBtn.dataset.fmt = 'underline';
    const cBtn = this.makeIconBtn('clearFormat', t('storyClearFormat'), (ev) => {
      this.callbacks.onClearFormat(ev.shiftKey);
      this.closePopover();
    });
    this.setToggleState(bBtn, this.formatState.bold);
    this.setToggleState(iBtn, this.formatState.italic);
    this.setToggleState(uBtn, this.formatState.underline);
    row.append(bBtn, iBtn, uBtn, cBtn);

    this.popoverEl.append(row, mk('div', 'tok-st-pop-sep'), this.buildColorSection(false));
  }

  private renderAlignPopoverBody(): void {
    if (!this.popoverEl) return;
    this.popoverEl.replaceChildren();
    this.popoverEl.appendChild(mk('div', 'tok-st-pop-title', undefined, t('storyAlignGroup')));

    const grid = mk('div', 'tok-st-align-grid');
    for (const meta of ALIGNMENT_META) {
      const active = this.formatState.alignment === meta.value;
      const fullLabel = t(meta.labelKey);
      const btn = mk('button', `tok-st-align-opt${active ? ' is-active' : ''}`, {
        type: 'button',
        'data-align': meta.value,
        title: fullLabel,
        'aria-label': fullLabel,
        'aria-pressed': String(active)
      });
      btn.append(
        createIconElement(meta.icon, 17),
        mk('span', 'tok-st-align-opt-label', undefined, t(meta.shortLabelKey))
      );
      btn.addEventListener('click', () => {
        this.callbacks.onSelectAlignment(meta.value);
        this.closePopover();
      });
      grid.appendChild(btn);
    }
    this.popoverEl.append(grid, mk('div', 'tok-st-pop-sep'));

    this.popoverEl.appendChild(mk('div', 'tok-st-pop-title', undefined, t('storyParagraphGroup')));

    const paraRow = mk('div', 'tok-st-pop-icon-row');
    const centerLastBtn = this.makeIconBtn('centerLastLine', t('storyCenterLastLine'), () => {
      this.callbacks.onToggleCenterLastLine();
    });
    centerLastBtn.dataset.para = 'centerLastLine';
    this.setToggleState(centerLastBtn, this.formatState.centerLastLine);
    const outdentBtn = this.makeIconBtn('outdent', t('storyOutdent'), () => this.callbacks.onOutdent());
    const indentBtn = this.makeIconBtn('indent', t('storyIndent'), () => this.callbacks.onIndent());
    const rtlBtn = this.makeIconBtn('directionRtl', t('storyDirectionRtl'), () => {
      this.callbacks.onToggleDirection('Rtl');
    });
    rtlBtn.dataset.para = 'Rtl';
    this.setToggleState(rtlBtn, this.formatState.direction === 'Rtl');
    const ltrBtn = this.makeIconBtn('directionLtr', t('storyDirectionLtr'), () => {
      this.callbacks.onToggleDirection('Ltr');
    });
    ltrBtn.dataset.para = 'Ltr';
    this.setToggleState(ltrBtn, this.formatState.direction === 'Ltr');
    paraRow.append(centerLastBtn, outdentBtn, indentBtn, rtlBtn, ltrBtn);

    this.popoverEl.appendChild(paraRow);
  }

  private renderToolsPopoverBody(): void {
    if (!this.popoverEl) return;
    this.popoverEl.replaceChildren();
    this.popoverEl.appendChild(mk('div', 'tok-st-pop-title', undefined, t('storyToolsGroup')));

    const findItem = mk('button', 'tok-st-pop-item', { type: 'button', role: 'menuitem' });
    findItem.append(createIconElement('search', 16), mk('span', 'tok-st-pop-item-label', undefined, t('storyFindReplace')));
    findItem.addEventListener('click', () => {
      this.closePopover();
      this.callbacks.onOpenFindReplace();
    });

    const cleanupItem = mk('button', 'tok-st-pop-item', { type: 'button', role: 'menuitem' });
    cleanupItem.append(createIconElement('sparkle', 16), mk('span', 'tok-st-pop-item-label', undefined, t('storyCleanupWizard')));
    cleanupItem.addEventListener('click', () => {
      this.closePopover();
      this.callbacks.onOpenCleanupWizard();
    });

    this.popoverEl.append(findItem, cleanupItem);
  }

  private readonly onDocPointerDown = (e: Event) => {
    if (!this.openPopover) return;
    const target = e.target as Node | null;
    if (this.popoverEl?.contains(target)) return;
    if (this.activeTriggerEl?.contains(target)) return;
    this.closePopover();
  };

  private readonly onDocKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'Escape' && this.openPopover) {
      e.preventDefault();
      e.stopPropagation();
      const trigger = this.activeTriggerEl;
      this.closePopover();
      trigger?.focus();
    }
  };

  private readonly onWinResize = () => {
    if (this.openPopover && this.activeTriggerEl && this.popoverEl) {
      this.positionPopover(this.activeTriggerEl, this.popoverEl);
    }
  };

  private bindGlobalListeners(): void {
    document.addEventListener('pointerdown', this.onDocPointerDown);
    document.addEventListener('keydown', this.onDocKeyDown, true);
    window.addEventListener('resize', this.onWinResize);
  }

  public destroy(): void {
    this.closePopover();
    this.resizeObserver?.disconnect();
    this.unsubscribeFonts?.();
    document.removeEventListener('pointerdown', this.onDocPointerDown);
    document.removeEventListener('keydown', this.onDocKeyDown, true);
    window.removeEventListener('resize', this.onWinResize);
  }
}
