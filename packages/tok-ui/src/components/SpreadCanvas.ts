import { drawLineGuides } from './baselineGuides';
import { PageDescriptor, computeActiveWindow } from 'tok-viewer';
import { CanvasPageRenderer, type RendererMode } from './CanvasPageRenderer.js';
import { hitTestPageLayoutPt } from './CanvasWysiwygInput.js';
import type { PageLayoutBox } from '../engine/typesetBridge.js';
import { SelectionMode, TextFrameData, createDefaultPageNumbering } from '../types';
import type { PageNumberingSettings } from '../types';
import { formatPageNumber } from '../gematria';
import { t, tf, i18n } from '../i18n';
import { el, icon, iconButton } from '../ui';
import type { IconName } from '../icons';
import { alignFrames, FrameAlignType, FrameRect } from '../utils/frameAlignment';
import { hostSettings } from '../platform/hostSettings.js';
import { fitJustifiedLines } from '../engine/lineFit';
import {
  getStageBarTier,
  getCapsuleTier,
  clampFloatingRect,
  computeCapsulePopoverPosition,
  computeCanvasPadding,
  type StageBarTier
} from '../utils/responsiveLayout';

/**
 * Spread geometry for a right-to-left bound book.
 *
 * The first page (index 0) is a recto and stands alone; after it pages pair up as
 * (1,2), (3,4), ... In an RTL book the recto (front of the leaf, amud aleph) is the
 * LEFT page of an open spread and the verso (amud bet) is the RIGHT page, so:
 *   - even index -> recto, ע״א, left side
 *   - odd index  -> verso, ע״ב, right side
 * These helpers are the single source of truth for the canvas and the page list.
 */
export function isRectoPage(pageIndex: number, bindingRight = false): boolean {
  return bindingRight ? pageIndex % 2 === 1 : pageIndex % 2 === 0;
}

export function isRightHandPage(pageIndex: number, bindingRight = false): boolean {
  return !isRectoPage(pageIndex, bindingRight);
}

/** Groups page positions into spreads, each listed right-to-left: [[0], [1, 2], [3, 4], ...]. */
export function groupIntoSpreads(pageCount: number): number[][] {
  const spreads: number[][] = [];
  if (pageCount <= 0) return spreads;
  spreads.push([0]);
  for (let i = 1; i < pageCount; i += 2) {
    spreads.push(i + 1 < pageCount ? [i, i + 1] : [i]);
  }
  return spreads;
}

/** Page sheet size in CSS px (17×24 cm proportions). */
export const PAGE_WIDTH_PX = 480;
export const PAGE_HEIGHT_PX = 678;
export const MIN_ZOOM = 25;
export const MAX_ZOOM = 400;
const MM_TO_PT = 72 / 25.4;
const PT_TO_MM = 25.4 / 72;

/** Zoom (percent) at which a full spread fits the visible canvas area. */
export function fitZoom(viewportWidth: number, viewportHeight: number, pageWidth = PAGE_WIDTH_PX, pageHeight = PAGE_HEIGHT_PX, isSinglePage = false): number {
  const ptToPx = 96 / 72;
  const pageWPx = pageWidth * ptToPx;
  const pageHPx = pageHeight * ptToPx;
  const targetW = isSinglePage ? pageWPx : (2 * pageWPx);

  const availW = Math.max(100, viewportWidth - 40);
  const availH = Math.max(100, viewportHeight - 124);

  const z = Math.min(availW / targetW, availH / pageHPx) * 100;
  if (!Number.isFinite(z)) return 100;
  return Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, Math.floor(z)));
}

/** Escapes HTML entities to prevent XSS injection when interpolating strings into innerHTML. */
export function escapeHtml(str: string): string {
  if (!str) return '';
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

type FlowId = 'gemara' | 'rashi' | 'tosafot' | 'notes';

interface FrameParams {
  id: string;
  title: string;
  flowId: FlowId;
  className: string;
  label?: string;
  text: string;
}

export interface CanvasMargins {
  marginTopMm: number;
  marginBottomMm: number;
  marginInsideMm: number;
  marginOutsideMm: number;
}

export type StageViewMode = 'page' | 'spread' | 'grid' | 'continuous';

export interface SpreadCanvasCallbacks {
  onSelectionModeChange: (mode: SelectionMode, frame?: TextFrameData) => void;
  onRequestActionHud: (x: number, y: number, initialValues?: any) => void;
  onDismissActionHud: () => void;
  onPageChange: (pageIndex: number) => void;
  /** The zoom changed from the canvas's own controls. */
  onZoomChange?: (zoomPercent: number) => void;
  /** User clicked on an interactive text frame on the canvas. */
  onSelectFrameFlow?: (flowId: string, paraId?: string) => void;
  /** User clicked on a placed image or table on the canvas. */
  onSelectImage?: (info: { assetPath: string; dpi: number; paragraphId?: string }) => void;
  /** User dragged or resized a placed image directly on the canvas. */
  onImageGeometryChange?: (
    info: { assetPath: string; paragraphId?: string },
    delta: { dxPt?: number; dyPt?: number; widthPt?: number; heightPt?: number },
    commit: boolean
  ) => void;
  /** Returns links attached to a paragraph so canvas preview links are directly clickable. */
  getParagraphLinks?: (paraId: string) => string[];
  /** User clicked a hyperlink or footnote link on the canvas preview. */
  onOpenLink?: (url: string) => void;
  onSelectTable?: (paraId?: string) => void;
  /** User double clicked on an interactive text frame on the canvas. */
  onFrameDoubleClick?: (flowId: string, paraId?: string, frameEl?: HTMLElement) => void;
  /** Floating editing capsule actions. */
  onInsertFootnote?: () => void;
  onInsertChar?: (char: string) => void;
  onInsertOrnament?: () => void;
  onSetParagraphStyle?: (styleId: string) => void;
  /** User dragged a margin/column guide directly on the canvas. */
  onMarginsDragChange?: (margins: CanvasMargins, commit: boolean) => void;
  /** User dragged or resized a text frame on the canvas. */
  onFrameGeometryChange?: (geometry: TextFrameData, commit: boolean) => void;
  /** User toggled Split Book View to inspect two locations in the same book side by side. */
  onToggleSplitBook?: () => void;
}

export class SpreadCanvas {
  /** Outer shell (scroll area + floating zoom control). */
  public element: HTMLElement;
  private scroller: HTMLElement;
  private callbacks: SpreadCanvasCallbacks;
  private zoomPercent = 100;
  private hasAutoFitted = false;
  private showMargins = true;
  private margins: CanvasMargins = {
    marginTopMm: 18,
    marginBottomMm: 22,
    marginInsideMm: 20,
    marginOutsideMm: 15
  };
  private showBaseline = false;
  private showJustificationHeatmap = false;
  private activePageIndex = 0;
  private bindingRight = false;

  public setBindingRight(bindingRight: boolean): void {
    if (this.bindingRight !== bindingRight) {
      this.bindingRight = bindingRight;
    }
  }
  private pages: PageDescriptor[] = [];
  private selectedFrameId: string | null = null;
  private selectedFrameIds: Set<string> = new Set();
  private frameRects: Map<string, FrameRect> = new Map();
  private frameOverrides: Record<string, Partial<TextFrameData>> = {};

  public setFrameOverrides(overrides: Record<string, Partial<TextFrameData>> | undefined): void {
    this.frameOverrides = overrides ? { ...overrides } : {};
    for (const [id, geom] of Object.entries(this.frameOverrides)) {
      this.applyFrameGeometry({ ...geom, id });
    }
  }

  private getSheetPxToPt(sheet: HTMLElement, sheetRect: DOMRect, zoom: number): number {
    const widthPt = parseFloat(sheet.dataset.widthPt || '') || PAGE_WIDTH_PX;
    const unscaledPx = sheetRect.width / (zoom || 1);
    return unscaledPx > 0 ? widthPt / unscaledPx : 72 / 96;
  }
  private lockedFrameIds: Set<string> = new Set();
  private activeInlineEditEl: HTMLElement | null = null;
  private activeInlineEditFrame: HTMLElement | null = null;
  private layerVisibility: Record<string, boolean> = {
    'text-main': true,
    'text-commentary': true,
    decorations: true,
    guides: true
  };
  private layerLocks: Record<string, boolean> = {
    'text-main': false,
    'text-commentary': false,
    decorations: false,
    guides: true
  };
  private innerContainer!: HTMLElement;
  /** Takes the scaled size of the pages so the scroll area matches what is drawn. */
  private zoomBox!: HTMLElement;
  private lastReportedPage = -1;
  private scrollRaf = 0;
  private programmaticScroll = false;
  private scrollSettleTimer = 0;
  private baselineGridPt = 13;
  private baselineOffsetPt = 48;
  private pageNumbering: PageNumberingSettings | null = createDefaultPageNumbering();
  private resizeObserver: ResizeObserver | null = null;
  private shellResizeObserver: ResizeObserver | null = null;
  private onWindowPointerMove: ((e: PointerEvent) => void) | null = null;
  private onWindowPointerUp: (() => void) | null = null;
  private onDocPointerDown: ((e: PointerEvent) => void) | null = null;
  private onDocKeyDown: ((e: KeyboardEvent) => void) | null = null;
  private sheetEntries: Map<number, { sheet: HTMLElement; page: PageDescriptor; position: number; hydrated: boolean }> = new Map();
  private rendererMode: RendererMode = 'canvas';
  private canvasRenderers: Map<number, CanvasPageRenderer> = new Map();

  public getRendererMode(): RendererMode {
    return this.rendererMode;
  }

  public setRendererMode(mode: RendererMode): void {
    if (this.rendererMode === mode) return;
    this.rendererMode = mode;
    for (const r of this.canvasRenderers.values()) {
      r.destroy();
    }
    this.canvasRenderers.clear();
    this.lastSpreadPageCount = -1;
    if (this.pages.length > 0) {
      this.renderSpreads();
    }
  }

  constructor(callbacks: SpreadCanvasCallbacks) {
    this.callbacks = callbacks;
    this.element = el('div', 'tok-canvas-shell');
    this.scroller = el('main', 'tok-canvas-container', { dir: 'rtl', tabindex: '-1' });
    this.element.appendChild(this.scroller);

    this.renderContainer();
    this.bindEvents();

    try {
      const savedGuides = hostSettings.get('tok_canvas_guides');
      if (savedGuides) {
        const parsed = JSON.parse(savedGuides);
        if (typeof parsed.margins === 'boolean') this.showMargins = parsed.margins;
        if (typeof parsed.baseline === 'boolean') this.showBaseline = parsed.baseline;
      }
      const savedZoom = hostSettings.get('tok_canvas_zoom');
      if (savedZoom) {
        const z = parseInt(savedZoom, 10);
        if (z >= MIN_ZOOM && z <= MAX_ZOOM) this.zoomPercent = z;
      }
    } catch (err) {
      console.warn('[CANVAS] Failed to restore canvas preferences:', err);
    }

    i18n.onChange(() => {
      this.scroller.setAttribute('aria-label', t('canvasAria'));
      this.syncResponsiveBars();
      this.updateStageBar();
      this.syncStageViewTrigger();
      if (this.pages.length) this.renderSpreads();
    });

    if (typeof ResizeObserver !== 'undefined') {
      this.resizeObserver = new ResizeObserver(() => {
        if (!this.programmaticScroll && this.pages.length > 0 && this.scroller.clientWidth > 0) {
          this.centerActivePage(false);
        }
      });
      this.resizeObserver.observe(this.scroller);

      this.shellResizeObserver = new ResizeObserver(() => {
        this.syncResponsiveBars();
      });
      this.shellResizeObserver.observe(this.element);
    }

    this.onDocPointerDown = (e: PointerEvent) => {
      const target = e.target as Node | null;
      if (this.capsulePopover && target && !this.capsuleEl.contains(target)) {
        this.closeCapsulePopover();
      }
      if (this.stageMenuPopover && target && !this.zoomHud.contains(target)) {
        this.closeStageMenu();
      }
    };
    this.onDocKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (this.capsulePopover) this.closeCapsulePopover();
        if (this.stageMenuPopover) this.closeStageMenu();
      }
    };
    document.addEventListener('pointerdown', this.onDocPointerDown);
    document.addEventListener('keydown', this.onDocKeyDown);
    requestAnimationFrame(() => this.syncResponsiveBars());
  }

  public destroy(): void {
    if (this.scrollSettleTimer) {
      clearTimeout(this.scrollSettleTimer);
      this.scrollSettleTimer = 0;
    }
    if (this.scrollRaf) {
      cancelAnimationFrame(this.scrollRaf);
      this.scrollRaf = 0;
    }
    if (this.resizeObserver) {
      this.resizeObserver.disconnect();
      this.resizeObserver = null;
    }
    if (this.shellResizeObserver) {
      this.shellResizeObserver.disconnect();
      this.shellResizeObserver = null;
    }
    if (this.onWindowPointerMove) {
      window.removeEventListener('pointermove', this.onWindowPointerMove);
      this.onWindowPointerMove = null;
    }
    if (this.onWindowPointerUp) {
      window.removeEventListener('pointerup', this.onWindowPointerUp);
      this.onWindowPointerUp = null;
    }
    if (this.onDocPointerDown) {
      document.removeEventListener('pointerdown', this.onDocPointerDown);
      this.onDocPointerDown = null;
    }
    if (this.onDocKeyDown) {
      document.removeEventListener('keydown', this.onDocKeyDown);
      this.onDocKeyDown = null;
    }
    this.sheetEntries.clear();
    for (const r of this.canvasRenderers.values()) {
      r.destroy();
    }
    this.canvasRenderers.clear();
    this.element.remove();
  }

  public getActiveWindow(): { start: number; end: number } {
    return computeActiveWindow(this.activePageIndex, this.pages.length);
  }

  private syncActiveVirtualWindow(): void {
    const win = computeActiveWindow(this.activePageIndex, this.pages.length);
    const bufferStart = Math.max(0, win.start - 2);
    const bufferEnd = Math.min(Math.max(0, this.pages.length - 1), win.end + 2);
    let hydratedAny = false;

    for (const [idx, entry] of this.sheetEntries.entries()) {
      const inWindow = idx >= win.start && idx <= win.end;
      const shouldHydrate = idx >= bufferStart && idx <= bufferEnd;
      entry.sheet.classList.toggle('tok-page-mounted', inWindow);
      entry.sheet.dataset.virtualMounted = String(inWindow);

      if (shouldHydrate && !entry.hydrated) {
        this.hydratePageSheet(entry.sheet, entry.page, entry.position);
        entry.hydrated = true;
        hydratedAny = true;
      } else if (!shouldHydrate && entry.hydrated) {
        entry.sheet.innerHTML = '';
        entry.hydrated = false;
      }
    }

    if (hydratedAny) {
      this.updateGuides();
      this.applyLayerStates();
    }
  }

  public setPages(pages: PageDescriptor[], activeIndex = 0): void {
    this.pages = pages;
    if (pages.length === 0) {
      this.hasAutoFitted = false;
    }
    this.activePageIndex = activeIndex;
    this.lastReportedPage = activeIndex;
    this.renderSpreads();
    // After layout: fit the first spread to the window once, then reveal the active page.
    requestAnimationFrame(() => {
      if (!this.hasAutoFitted && this.scroller.clientWidth > 0) {
        this.hasAutoFitted = true;
        this.fitToWindow();
      }
      if (!this.programmaticScroll) this.revealPage(this.activePageIndex, false, false);
    });
    this.updateStageBar();
  }

  /**
   * Detached copy of a page exactly as the page viewer draws it (engine layout, justified lines),
   * without guides or selection handles. Used by dialogs that preview the real page, e.g. export.
   * Returns null when the page is not drawn right now (outside the active window).
   */
  public cloneRenderedSheet(pageIndex: number): HTMLElement | null {
    const entry = this.sheetEntries.get(pageIndex);
    if (!entry || !entry.hydrated) return null;
    const copy = entry.sheet.cloneNode(true) as HTMLElement;
    const srcCanvases = entry.sheet.querySelectorAll<HTMLCanvasElement>('canvas.tok-canvas-page-surface');
    const dstCanvases = copy.querySelectorAll<HTMLCanvasElement>('canvas.tok-canvas-page-surface');
    srcCanvases.forEach((srcCanvas, idx) => {
      const dstCanvas = dstCanvases[idx];
      if (!dstCanvas) return;
      dstCanvas.width = srcCanvas.width;
      dstCanvas.height = srcCanvas.height;
      const ctx = dstCanvas.getContext('2d');
      if (ctx) ctx.drawImage(srcCanvas, 0, 0);
    });
    copy.querySelectorAll('canvas.tok-canvas-caret-overlay, .tok-guides-layer, .tok-resize-handle, .tok-frame-tag').forEach((n) => n.remove());
    copy.querySelectorAll('.tok-selected').forEach((n) => n.classList.remove('tok-selected'));
    copy.setAttribute('aria-hidden', 'true');
    copy.style.pointerEvents = 'none';
    return copy;
  }

  public scrollToPage(pageIndex: number): void {
    this.activePageIndex = pageIndex;
    this.syncActiveVirtualWindow();
    // While the smooth scroll runs, the pages it passes must not be reported; the
    // target is reported right away and tracking resumes once scrolling settles.
    this.programmaticScroll = true;
    this.armScrollSettle();
    if (this.lastReportedPage !== pageIndex) {
      this.lastReportedPage = pageIndex;
      this.callbacks.onPageChange(pageIndex);
    }
    this.updateStageBar();
    this.revealPage(pageIndex, true, true);
  }

  private armScrollSettle(): void {
    if (this.scrollSettleTimer) clearTimeout(this.scrollSettleTimer);
    this.scrollSettleTimer = window.setTimeout(() => {
      this.scrollSettleTimer = 0;
      this.programmaticScroll = false;
    }, 200);
  }

  /**
   * Scrolls only the canvas so that the page is vertically centered (optional) and
   * horizontally fully visible.
   */
  public revealPage(pageIndex: number, smooth: boolean, centerVertically: boolean, centerHorizontally = true): void {
    const sheet = this.innerContainer.querySelector<HTMLElement>(`.tok-page-sheet[data-page-index="${pageIndex}"]`);
    if (!sheet) return;
    const s = sheet.getBoundingClientRect();
    const c = this.scroller.getBoundingClientRect();
    const margin = 16;
    let dx = 0;
    if (centerHorizontally || s.width + 2 * margin >= c.width) {
      dx = s.left + s.width / 2 - (c.left + c.width / 2);
    } else if (s.left < c.left + margin) {
      dx = s.left - (c.left + margin);
    } else if (s.right > c.right - margin) {
      dx = s.right - (c.right - margin);
    }
    let dy = 0;
    if (centerVertically) {
      dy = s.top + s.height / 2 - (c.top + c.height / 2);
    } else if (s.top < c.top) {
      dy = s.top - c.top - margin;
    } else if (s.bottom > c.bottom) {
      dy = Math.min(s.bottom - c.bottom + margin, s.top - c.top - margin);
    }
    if (dx || dy) this.scroller.scrollBy({ left: dx, top: dy, behavior: smooth ? 'smooth' : 'auto' });
  }

  public centerActivePage(smooth = false): void {
    this.revealPage(this.activePageIndex, smooth, true, true);
  }

  private zoomHud!: HTMLElement;
  private zoomDisplayBtn!: HTMLButtonElement;
  private stageViewMode: StageViewMode = 'spread';
  private stageTier: StageBarTier = 'full';
  private stagePageInput!: HTMLInputElement;
  private stageTotalEl!: HTMLElement;
  private stageViewBtns: Map<StageViewMode, HTMLButtonElement> = new Map();
  private stageViewMenuBtns: Map<StageViewMode, HTMLButtonElement> = new Map();
  private stageViewTriggerBtn?: HTMLButtonElement;
  private stageViewTriggerLabel?: HTMLElement;
  private stageViewTriggerIcon?: HTMLElement;
  private stageMenuPopover: HTMLElement | null = null;
  private splitBookBtn?: HTMLButtonElement;
  private splitBookMenuBtn?: HTMLButtonElement;
  private splitBookActive = false;

  public getActivePageIndex(): number {
    return this.activePageIndex;
  }

  public setSplitBookActive(active: boolean): void {
    this.splitBookActive = active;
    if (this.splitBookBtn) {
      this.splitBookBtn.setAttribute('aria-pressed', String(active));
    }
    if (this.splitBookMenuBtn) {
      this.splitBookMenuBtn.setAttribute('aria-pressed', String(active));
    }
    this.closeCapsulePopover();
    this.closeStageMenu();
    requestAnimationFrame(() => this.syncResponsiveBars());
  }
  private capsuleEl!: HTMLElement;
  private capsulePopover: HTMLElement | null = null;

  private getStageViewMeta(mode: StageViewMode): { label: string; icon: IconName } {
    const isHe = i18n.getLanguage() === 'he';
    switch (mode) {
      case 'page':
        return { label: isHe ? 'עמוד' : 'Page', icon: 'pages' };
      case 'spread':
        return { label: isHe ? 'פריסה' : 'Spread', icon: 'templateBook' };
      case 'grid':
        return { label: isHe ? 'רשת' : 'Grid', icon: 'layers' };
      case 'continuous':
        return { label: isHe ? 'רציף' : 'Scroll', icon: 'list' };
    }
  }

  public setStageViewMode(mode: StageViewMode): void {
    if (this.stageViewMode === mode) return;
    this.stageViewMode = mode;
    this.innerContainer.classList.toggle('tok-stage-page', mode === 'page');
    this.innerContainer.classList.toggle('tok-stage-grid', mode === 'grid');
    this.innerContainer.classList.toggle('tok-stage-continuous', mode === 'continuous');
    this.stageViewBtns.forEach((btn, m) => {
      btn.setAttribute('aria-pressed', String(m === mode));
    });
    this.stageViewMenuBtns.forEach((btn, m) => {
      btn.setAttribute('aria-pressed', String(m === mode));
    });
    this.syncStageViewTrigger();
    this.closeStageMenu();
    this.renderSpreads();
    if (mode === 'grid') {
      this.setZoom(35);
    } else if (mode === 'page' || mode === 'spread') {
      requestAnimationFrame(() => this.fitToWindow());
    }
  }

  public getStageViewMode(): StageViewMode {
    return this.stageViewMode;
  }

  private syncStageViewTrigger(): void {
    const meta = this.getStageViewMeta(this.stageViewMode);
    if (this.stageViewTriggerLabel) {
      this.stageViewTriggerLabel.textContent = meta.label;
    }
    if (this.stageViewTriggerIcon) {
      this.stageViewTriggerIcon.replaceChildren(icon(meta.icon, 13));
    }
    if (this.stageViewTriggerBtn) {
      const isHe = i18n.getLanguage() === 'he';
      this.stageViewTriggerBtn.title = isHe ? `תצוגת עמודים: ${meta.label}` : `Page View: ${meta.label}`;
    }
  }

  private updateStageBar(): void {
    if (this.stagePageInput) {
      this.stagePageInput.value = String(this.pages.length ? this.activePageIndex + 1 : 0);
      this.stagePageInput.max = String(Math.max(1, this.pages.length));
    }
    if (this.stageTotalEl) {
      const isCompact = this.stageTier !== 'full';
      const isHe = i18n.getLanguage() === 'he';
      this.stageTotalEl.textContent = isCompact
        ? `/ ${this.pages.length}`
        : `${isHe ? 'מתוך' : 'of'} ${this.pages.length}`;
    }
  }

  public setZoom(zoom: number): void {
    this.zoomPercent = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, Math.round(zoom)));
    try {
      hostSettings.set('tok_canvas_zoom', String(this.zoomPercent));
    } catch (err) {
      console.warn('[CANVAS] Failed to persist zoom level:', err);
    }
    if (this.innerContainer) {
      this.innerContainer.style.transform = `scale(${this.zoomPercent / 100})`;
      this.updateZoomBox();
    }
    this.updateZoomHud();
  }

  public getZoom(): number {
    return this.zoomPercent;
  }

  /** Zooms so one full spread fits the visible area. */
  public fitToWindow(): void {
    if (this.scroller.clientWidth <= 0 || this.scroller.clientHeight <= 0) return;
    const pageIndex = this.activePageIndex;
    const page = this.pages[pageIndex] || this.pages[0];
    const pageWidth = page?.widthPt || PAGE_WIDTH_PX;
    const pageHeight = page?.heightPt || PAGE_HEIGHT_PX;

    const ptToPx = 96 / 72;
    const pageWPx = pageWidth * ptToPx;
    const viewportW = this.scroller.clientWidth;
    // In split view, single-page view, or narrow canvas, fit a single page to fill the screen comfortably
    const isSinglePage = (pageIndex === 0) || (this.pages.length <= 1) || (viewportW < 1.6 * pageWPx);

    this.applyUserZoom(fitZoom(this.scroller.clientWidth, this.scroller.clientHeight, pageWidth, pageHeight, isSinglePage));
  }

  private applyUserZoom(z: number): void {
    this.setZoom(z);
    this.callbacks.onZoomChange?.(this.zoomPercent);
    requestAnimationFrame(() => this.revealPage(this.activePageIndex, false, true));
  }

  public setMargins(margins: Partial<CanvasMargins>): void {
    if (typeof margins.marginTopMm === 'number') this.margins.marginTopMm = margins.marginTopMm;
    if (typeof margins.marginBottomMm === 'number') this.margins.marginBottomMm = margins.marginBottomMm;
    if (typeof margins.marginInsideMm === 'number') this.margins.marginInsideMm = margins.marginInsideMm;
    if (typeof margins.marginOutsideMm === 'number') this.margins.marginOutsideMm = margins.marginOutsideMm;
    this.updateGuides();
  }

  public getMargins(): CanvasMargins {
    return { ...this.margins };
  }

  public applyMarginGuideStyles(guideEl: HTMLElement, pageIndex: number): void {
    const isRecto = isRectoPage(pageIndex);
    const top = this.margins.marginTopMm;
    const bottom = this.margins.marginBottomMm;
    const left = isRecto ? this.margins.marginInsideMm : this.margins.marginOutsideMm;
    const right = isRecto ? this.margins.marginOutsideMm : this.margins.marginInsideMm;
    guideEl.style.top = `${top}mm`;
    guideEl.style.bottom = `${bottom}mm`;
    guideEl.style.left = `${left}mm`;
    guideEl.style.right = `${right}mm`;
    guideEl.style.inset = `${top}mm ${right}mm ${bottom}mm ${left}mm`;
    this.ensureMarginDragHandles(guideEl, pageIndex);
  }

  private ensureMarginDragHandles(guideEl: HTMLElement, pageIndex: number): void {
    if (guideEl.dataset.handlesAttached === 'true') return;
    guideEl.dataset.handlesAttached = 'true';

    const edges: Array<{ edge: 'top' | 'bottom' | 'left' | 'right'; css: string }> = [
      { edge: 'top', css: 'top:-3px;left:0;right:0;height:6px;cursor:ns-resize;' },
      { edge: 'bottom', css: 'bottom:-3px;left:0;right:0;height:6px;cursor:ns-resize;' },
      { edge: 'left', css: 'top:0;bottom:0;left:-3px;width:6px;cursor:ew-resize;' },
      { edge: 'right', css: 'top:0;bottom:0;right:-3px;width:6px;cursor:ew-resize;' },
    ];

    for (const { edge, css } of edges) {
      const handle = el('div', `tok-margin-handle tok-margin-handle-${edge}`, {
        'data-margin-edge': edge,
        style: `position:absolute;${css}pointer-events:auto;background:transparent;z-index:12;`,
      });
      handle.addEventListener('mouseenter', () => {
        handle.style.background = 'rgba(37, 99, 235, 0.28)';
      });
      handle.addEventListener('mouseleave', () => {
        if (!handle.dataset.dragging) handle.style.background = 'transparent';
      });
      handle.addEventListener('mousedown', (e) => {
        e.preventDefault();
        e.stopPropagation();
        handle.dataset.dragging = '1';
        const isRecto = isRectoPage(pageIndex);
        const startX = e.clientX;
        const startY = e.clientY;
        const startMargins = this.getMargins();
        const scale = Math.max(0.1, (this.zoomPercent || 100) / 100);
        const pxPerMm = (96 / 25.4) * scale;

        const readout = el('div', 'tok-margin-readout', {
          style: [
            'position:fixed',
            `left:${e.clientX + 12}px`,
            `top:${e.clientY + 12}px`,
            'background:var(--tok-bg-surface-1, #0f172a)',
            'color:var(--tok-text-inverse, #fff)',
            'background:#0f172a',
            'color:#ffffff',
            'padding:3px 8px',
            'border-radius:4px',
            'font-size:11px',
            'font-weight:600',
            'pointer-events:none',
            'z-index:9999',
          ].join(';'),
        });
        document.body.appendChild(readout);

        const clampMm = (v: number) => Math.round(Math.max(4, Math.min(80, v)) * 10) / 10;

        const onMove = (me: MouseEvent) => {
          const dxMm = (me.clientX - startX) / pxPerMm;
          const dyMm = (me.clientY - startY) / pxPerMm;
          let activeValMm = 0;
          if (edge === 'top') {
            activeValMm = clampMm(startMargins.marginTopMm + dyMm);
            this.margins.marginTopMm = activeValMm;
          } else if (edge === 'bottom') {
            activeValMm = clampMm(startMargins.marginBottomMm - dyMm);
            this.margins.marginBottomMm = activeValMm;
          } else if (edge === 'left') {
            if (isRecto) {
              activeValMm = clampMm(startMargins.marginInsideMm + dxMm);
              this.margins.marginInsideMm = activeValMm;
            } else {
              activeValMm = clampMm(startMargins.marginOutsideMm + dxMm);
              this.margins.marginOutsideMm = activeValMm;
            }
          } else {
            if (isRecto) {
              activeValMm = clampMm(startMargins.marginOutsideMm - dxMm);
              this.margins.marginOutsideMm = activeValMm;
            } else {
              activeValMm = clampMm(startMargins.marginInsideMm - dxMm);
              this.margins.marginInsideMm = activeValMm;
            }
          }
          const pt = activeValMm * (72 / 25.4);
          readout.textContent = `${activeValMm.toFixed(1)} mm (${pt.toFixed(1)} pt)`;
          readout.style.left = `${me.clientX + 12}px`;
          readout.style.top = `${me.clientY + 12}px`;
          this.updateGuides();
          this.callbacks.onMarginsDragChange?.(this.getMargins(), false);
        };

        const onUp = () => {
          delete handle.dataset.dragging;
          handle.style.background = 'transparent';
          readout.remove();
          document.removeEventListener('mousemove', onMove);
          document.removeEventListener('mouseup', onUp);
          this.callbacks.onMarginsDragChange?.(this.getMargins(), true);
        };

        document.addEventListener('mousemove', onMove);
        document.addEventListener('mouseup', onUp);
      });
      guideEl.appendChild(handle);
    }
  }

  public setBaselineGrid(pt: number, offsetPt?: number): void {
    if (pt > 0) this.baselineGridPt = pt;
    if (typeof offsetPt === 'number' && offsetPt >= 0) this.baselineOffsetPt = offsetPt;
    this.updateGuides();
  }

  public toggleMarginsGuide(): void {
    this.showMargins = !this.showMargins;
    this.saveGuides();
    this.updateGuides();
  }

  public toggleBaselineGuide(): void {
    this.showBaseline = !this.showBaseline;
    this.saveGuides();
    this.updateGuides();
  }

  public toggleJustificationHeatmap(): boolean {
    this.setShowJustificationHeatmap(!this.showJustificationHeatmap);
    return this.showJustificationHeatmap;
  }

  /** Draws a page into a detached sheet for a read-only view, leaving the live page and its renderer alone. */
  public renderStaticPage(position: number, host: HTMLElement): void {
    const page = this.pages[position];
    if (!page) return;
    const sheet = el('div', 'tok-page-sheet tok-page-static', { inert: true, 'aria-hidden': 'true' });
    sheet.style.width = `${page.widthPt || PAGE_WIDTH_PX}pt`;
    sheet.style.height = `${page.heightPt || PAGE_HEIGHT_PX}pt`;
    host.appendChild(sheet);
    const live = this.canvasRenderers.get(page.pageIndex);
    this.canvasRenderers.delete(page.pageIndex);
    this.hydratePageSheet(sheet, page, position);
    this.canvasRenderers.get(page.pageIndex)?.setShowHeatmap(false);
    if (live) this.canvasRenderers.set(page.pageIndex, live);
    else this.canvasRenderers.delete(page.pageIndex);
  }

  /** Scrolls to a line and frames it; null removes the frame. `rect` is in page points. */
  public markLine(target: { pagePosition: number; rect: { x: number; y: number; width: number; height: number } } | null): void {
    this.innerContainer.querySelectorAll('.tok-line-marker').forEach((n) => n.remove());
    if (!target) return;
    this.scrollToPage(target.pagePosition);
    const sheet = this.innerContainer.querySelector<HTMLElement>(`.tok-page-sheet[data-page-index="${target.pagePosition}"]`);
    if (!sheet) return;
    const { x, y, width, height } = target.rect;
    const marker = el('div', 'tok-line-marker', {
      'aria-hidden': 'true',
      style: `left:${x - 2}pt;top:${y}pt;width:${width + 4}pt;height:${height * 1.3}pt;`
    });
    sheet.appendChild(marker);
    const m = marker.getBoundingClientRect();
    const c = this.scroller.getBoundingClientRect();
    this.scroller.scrollBy({
      left: m.left + m.width / 2 - (c.left + c.width / 2),
      top: m.top + m.height / 2 - (c.top + c.height / 2),
      behavior: 'smooth'
    });
  }

  public setShowJustificationHeatmap(enabled: boolean): void {
    this.showJustificationHeatmap = enabled;
    this.innerContainer.classList.toggle('tok-heatmap-active', enabled);
    for (const renderer of this.canvasRenderers.values()) {
      renderer.setShowHeatmap(enabled);
    }
  }

  public getShowJustificationHeatmap(): boolean {
    return this.showJustificationHeatmap;
  }

  private saveGuides(): void {
    try {
      hostSettings.set('tok_canvas_guides', JSON.stringify({ margins: this.showMargins, baseline: this.showBaseline }));
    } catch (err) {
      console.warn('[CANVAS] Failed to persist guide preferences:', err);
    }
  }

  public getGuides(): { margins: boolean; baseline: boolean } {
    return { margins: this.showMargins, baseline: this.showBaseline };
  }

  /** Updates the active page text frames in real time as the user types in the editor. */
  public updateActivePageText(paragraphs: { id: string; styleId: string; text: string }[], flowId = 'gemara'): void {
    const pageIndex = this.activePageIndex;
    const page = this.pages[pageIndex];
    if (!page) return;

    const sheet = this.innerContainer.querySelector<HTMLElement>(`.tok-page-sheet[data-page-index="${pageIndex}"]`);
    if (!sheet) return;

    const html = paragraphs
      .map((p) => `<p data-para-id="${escapeHtml(p.id)}" class="${p.styleId ? `tok-style-${escapeHtml(p.styleId)}` : ''}" style="margin:0 0 0.6em;line-height:1.55;">${escapeHtml(p.text) || '&nbsp;'}</p>`)
      .join('');

    page.htmlContent = html;

    const frameInner = sheet.querySelector<HTMLElement>(`.tok-interactive-frame[data-flow-id="${flowId}"] .tok-frame-text`);
    if (frameInner) {
      frameInner.innerHTML = html;
      return;
    }

    let contentEl = sheet.querySelector<HTMLElement>('.tok-page-content');
    if (!contentEl) {
      contentEl = el('div', 'tok-page-content', { style: 'flex: 1; min-height: 0; overflow: hidden; padding: 24px 28px;' });
      const foot = sheet.querySelector('.tok-page-foot');
      sheet.insertBefore(contentEl, foot);
    }
    contentEl.innerHTML = html;
  }

  public setPageNumbering(settings?: PageNumberingSettings | null): void {
    this.pageNumbering = settings ? { ...settings } : createDefaultPageNumbering();
  }

  private closeCapsulePopover(): void {
    if (this.capsulePopover) {
      this.capsulePopover.remove();
      this.capsulePopover = null;
    }
  }

  private closeStageMenu(): void {
    if (this.stageMenuPopover) {
      this.stageMenuPopover.remove();
      this.stageMenuPopover = null;
    }
    this.stageViewTriggerBtn?.setAttribute('aria-expanded', 'false');
  }

  private positionPopoverRelativeToHost(
    popover: HTMLElement,
    anchorBtn: HTMLElement,
    hostBar: HTMLElement,
    prefer: 'down' | 'up'
  ): void {
    popover.style.visibility = 'hidden';
    hostBar.appendChild(popover);

    const stageRect = this.element.getBoundingClientRect();
    const hostRect = hostBar.getBoundingClientRect();
    const anchorRect = anchorBtn.getBoundingClientRect();
    const popWidth = popover.offsetWidth || 160;
    const popHeight = popover.offsetHeight || 120;

    if (stageRect.width > 0 && stageRect.height > 0) {
      const pos = computeCapsulePopoverPosition({
        anchorInContainer: {
          left: anchorRect.left - stageRect.left,
          top: anchorRect.top - stageRect.top,
          width: anchorRect.width,
          height: anchorRect.height
        },
        capsuleInContainer: {
          left: hostRect.left - stageRect.left,
          top: hostRect.top - stageRect.top,
          width: hostRect.width,
          height: hostRect.height
        },
        popoverWidth: popWidth,
        popoverHeight: popHeight,
        container: {
          width: stageRect.width,
          height: stageRect.height
        },
        prefer,
        isRtl: i18n.getDirection() === 'rtl',
        margin: 8,
        gap: 8
      });
      popover.style.left = `${pos.left}px`;
      popover.style.top = `${pos.top}px`;
      popover.style.bottom = 'auto';
      popover.dataset.direction = pos.direction;
    }
    popover.style.visibility = '';
  }

  private syncResponsiveBars(): void {
    const w = this.element.clientWidth;
    const h = this.element.clientHeight;
    if (w <= 0) return;

    const nextStageTier = getStageBarTier(w);
    const nextCapsuleTier = getCapsuleTier(w);
    const tierChanged = this.stageTier !== nextStageTier;
    this.stageTier = nextStageTier;

    this.element.dataset.stageTier = nextStageTier;
    this.element.dataset.capsuleTier = nextCapsuleTier;

    if (h > 0) {
      const pad = computeCanvasPadding(w, h);
      this.element.style.setProperty('--tok-canvas-pad-top', `${pad.top}px`);
      this.element.style.setProperty('--tok-canvas-pad-bottom', `${pad.bottom}px`);
      this.element.style.setProperty('--tok-canvas-pad-inline', `${pad.horizontal}px`);
    }

    if (tierChanged) {
      this.updateStageBar();
      this.closeStageMenu();
    }

    if (this.zoomHud && this.zoomHud.dataset.dragged === 'true' && h > 0) {
      const stageRect = this.element.getBoundingClientRect();
      const barRect = this.zoomHud.getBoundingClientRect();
      if (stageRect.width > 0 && stageRect.height > 0 && barRect.width > 0) {
        const clamped = clampFloatingRect(
          {
            left: parseFloat(this.zoomHud.style.left) || (barRect.left - stageRect.left),
            top: parseFloat(this.zoomHud.style.top) || (barRect.top - stageRect.top),
            width: barRect.width,
            height: barRect.height
          },
          { width: stageRect.width, height: stageRect.height },
          8
        );
        this.zoomHud.style.left = `${clamped.left}px`;
        this.zoomHud.style.top = `${clamped.top}px`;
      }
    }
  }

  private renderContainer(): void {
    this.scroller.innerHTML = '';
    this.scroller.setAttribute('aria-label', t('canvasAria'));
    this.zoomBox = el('div', 'tok-zoom-box');
    this.innerContainer = el('div', 'tok-spreads-wrapper');
    this.zoomBox.appendChild(this.innerContainer);
    this.scroller.appendChild(this.zoomBox);

    // 1. Floating Editing Capsule independently anchored at top-center of stage
    this.buildStageCapsule();

    // 2. Floating Stage Bar centered at bottom of the stage (draggable & responsive)
    this.zoomHud = el('div', 'tok-stage-bar', {
      role: 'toolbar',
      'aria-label': 'סרגל במה תחתון',
      'data-tour': 'stage-bar'
    });

    const dragHandle = el('span', 'tok-stage-drag-handle', {
      title: 'גרור להזזת הסרגל (לחיצה כפולה לאיפוס)',
      'aria-label': 'גרור להזזת הסרגל'
    });
    dragHandle.appendChild(icon('grip', 12));
    this.zoomHud.appendChild(dragHandle);
    this.enableStageBarDrag(this.zoomHud, dragHandle);

    const prevPageBtn = iconButton('chevronRight', 'עמוד קודם', () => {
      if (this.activePageIndex > 0) this.scrollToPage(this.activePageIndex - 1);
    }, { size: 13, className: 'tok-btn tok-btn-ghost tok-btn-xs tok-stage-icon-btn' });
    this.zoomHud.appendChild(prevPageBtn);

    const pageWrap = el('div', 'tok-stage-page-nav');
    pageWrap.appendChild(el('span', 'tok-stage-page-word', undefined, 'עמוד'));
    this.stagePageInput = el('input', 'tok-stage-page-input', {
      type: 'number',
      min: '1',
      max: String(Math.max(1, this.pages.length)),
      value: '1',
      'aria-label': 'מספר עמוד'
    }) as HTMLInputElement;
    this.stagePageInput.addEventListener('change', () => {
      const target = parseInt(this.stagePageInput.value, 10) - 1;
      if (Number.isFinite(target) && target >= 0 && target < this.pages.length) {
        this.scrollToPage(target);
      } else {
        this.updateStageBar();
      }
    });
    pageWrap.appendChild(this.stagePageInput);
    this.stageTotalEl = el('span', 'tok-stage-page-total', undefined, `מתוך ${this.pages.length}`);
    pageWrap.appendChild(this.stageTotalEl);
    this.zoomHud.appendChild(pageWrap);

    const nextPageBtn = iconButton('chevronLeft', 'עמוד הבא', () => {
      if (this.activePageIndex + 1 < this.pages.length) this.scrollToPage(this.activePageIndex + 1);
    }, { size: 13, className: 'tok-btn tok-btn-ghost tok-btn-xs tok-stage-icon-btn' });
    this.zoomHud.appendChild(nextPageBtn);

    this.zoomHud.appendChild(el('span', 'tok-stage-sep', { 'aria-hidden': 'true' }));

    const zoomOut = iconButton('minus', 'הקטנת תצוגה (Ctrl+-)', () => this.applyUserZoom(this.zoomPercent - 10), {
      size: 12,
      className: 'tok-btn tok-btn-ghost tok-btn-xs tok-stage-round-btn'
    });
    this.zoomHud.appendChild(zoomOut);

    this.zoomDisplayBtn = el('button', 'tok-btn tok-btn-ghost tok-btn-xs tok-stage-zoom-val', {
      type: 'button',
      title: 'איפוס ל-100% (Ctrl+0)'
    }, `${this.zoomPercent}%`) as HTMLButtonElement;
    this.zoomDisplayBtn.addEventListener('click', () => {
      if (this.zoomPercent === 100) this.fitToWindow();
      else this.applyUserZoom(100);
    });
    this.zoomHud.appendChild(this.zoomDisplayBtn);

    const zoomIn = iconButton('plus', 'הגדלת תצוגה (Ctrl++)', () => this.applyUserZoom(this.zoomPercent + 10), {
      size: 12,
      className: 'tok-btn tok-btn-ghost tok-btn-xs tok-stage-round-btn'
    });
    this.zoomHud.appendChild(zoomIn);

    const isHe = i18n.getLanguage() === 'he';
    const fitBtn = el('button', 'tok-btn tok-btn-ghost tok-btn-xs tok-guided-hide tok-stage-fit-inline', {
      type: 'button',
      title: isHe ? 'התאמה מלאה לחלון' : 'Fit to window'
    });
    fitBtn.appendChild(icon('fit', 12));
    fitBtn.appendChild(el('span', 'tok-stage-fit-label', undefined, isHe ? 'התאם לחלון' : 'Fit'));
    fitBtn.addEventListener('click', () => this.fitToWindow());
    this.zoomHud.appendChild(fitBtn);

    this.zoomHud.appendChild(el('span', 'tok-stage-sep tok-guided-hide', { 'aria-hidden': 'true' }));

    // Full-width inline view mode segmented group (visible in 'full' tier >= 720px)
    const inlineViewsWrap = el('div', 'tok-stage-views-inline tok-guided-hide');
    const viewGroup = el('div', 'tok-seg tok-seg-compact', { role: 'group', 'aria-label': isHe ? 'תצוגת עמודים' : 'Page view' });
    const viewOrder: StageViewMode[] = ['page', 'spread', 'grid', 'continuous'];
    this.stageViewBtns.clear();
    for (const viewId of viewOrder) {
      const meta = this.getStageViewMeta(viewId);
      const vb = el('button', 'tok-seg-btn', {
        type: 'button',
        'aria-pressed': String(this.stageViewMode === viewId)
      }, meta.label) as HTMLButtonElement;
      vb.addEventListener('click', () => this.setStageViewMode(viewId));
      this.stageViewBtns.set(viewId, vb);
      viewGroup.appendChild(vb);
    }
    inlineViewsWrap.appendChild(viewGroup);

    if (this.callbacks.onToggleSplitBook) {
      const splitBookBtn = el('button', 'tok-seg-btn tok-stage-split-btn', {
        type: 'button',
        'aria-pressed': String(this.splitBookActive),
        title: i18n.getLanguage() === 'he' ? 'פיצול תצוגת ספר (שני מיקומים במקביל)' : 'Split Book View (two locations side by side)'
      }, i18n.getLanguage() === 'he' ? 'פיצול ספר' : 'Split Book') as HTMLButtonElement;
      splitBookBtn.addEventListener('click', () => this.callbacks.onToggleSplitBook?.());
      this.splitBookBtn = splitBookBtn;
      inlineViewsWrap.appendChild(splitBookBtn);
    }
    this.zoomHud.appendChild(inlineViewsWrap);

    // Compact / Minimal popover trigger (visible when stage width < 720px)
    const metaActive = this.getStageViewMeta(this.stageViewMode);
    const trigger = el('button', 'tok-btn tok-btn-ghost tok-btn-xs tok-stage-view-trigger tok-guided-hide', {
      type: 'button',
      'aria-haspopup': 'true',
      'aria-expanded': 'false'
    }) as HTMLButtonElement;
    const triggerIcon = el('span', 'tok-stage-trigger-icon');
    triggerIcon.appendChild(icon(metaActive.icon, 13));
    const triggerLabel = el('span', 'tok-stage-trigger-label', undefined, metaActive.label);
    trigger.appendChild(triggerIcon);
    trigger.appendChild(triggerLabel);
    trigger.appendChild(icon('chevronUp', 11));
    trigger.addEventListener('click', (e) => {
      e.stopPropagation();
      this.toggleStageMenu(trigger);
    });
    this.stageViewTriggerBtn = trigger;
    this.stageViewTriggerIcon = triggerIcon;
    this.stageViewTriggerLabel = triggerLabel;
    this.syncStageViewTrigger();
    this.zoomHud.appendChild(trigger);

    this.element.appendChild(this.zoomHud);
  }

  private toggleStageMenu(anchorBtn: HTMLButtonElement): void {
    if (this.stageMenuPopover) {
      this.closeStageMenu();
      return;
    }
    this.closeCapsulePopover();

    const isHe = i18n.getLanguage() === 'he';
    const pop = el('div', 'tok-stage-menu-popover', {
      role: 'menu',
      'aria-label': isHe ? 'מצב תצוגת עמודים' : 'Page View Options'
    });
    const preventStealFocus = (node: HTMLElement) => {
      node.addEventListener('mousedown', (e) => e.preventDefault());
    };

    pop.appendChild(el('div', 'tok-stage-menu-heading', undefined, isHe ? 'תצוגת עמודים' : 'Page View'));

    this.stageViewMenuBtns.clear();
    const viewOrder: StageViewMode[] = ['page', 'spread', 'grid', 'continuous'];
    for (const viewId of viewOrder) {
      const meta = this.getStageViewMeta(viewId);
      const item = el('button', 'tok-capsule-pop-item tok-stage-menu-item', {
        type: 'button',
        role: 'menuitemradio',
        'aria-pressed': String(this.stageViewMode === viewId)
      }) as HTMLButtonElement;
      item.appendChild(icon(meta.icon, 13));
      item.appendChild(el('span', undefined, undefined, meta.label));
      preventStealFocus(item);
      item.addEventListener('click', () => {
        this.setStageViewMode(viewId);
        this.closeStageMenu();
      });
      this.stageViewMenuBtns.set(viewId, item);
      pop.appendChild(item);
    }

    pop.appendChild(el('div', 'tok-stage-menu-divider'));

    const fitMenuItem = el('button', 'tok-capsule-pop-item tok-stage-menu-item', {
      type: 'button',
      role: 'menuitem'
    });
    fitMenuItem.appendChild(icon('fit', 13));
    fitMenuItem.appendChild(el('span', undefined, undefined, isHe ? 'התאם לחלון' : 'Fit to Window'));
    preventStealFocus(fitMenuItem);
    fitMenuItem.addEventListener('click', () => {
      this.fitToWindow();
      this.closeStageMenu();
    });
    pop.appendChild(fitMenuItem);

    if (this.callbacks.onToggleSplitBook) {
      const splitMenuItem = el('button', 'tok-capsule-pop-item tok-stage-menu-item', {
        type: 'button',
        role: 'menuitemcheckbox',
        'aria-pressed': String(this.splitBookActive)
      }) as HTMLButtonElement;
      splitMenuItem.appendChild(icon('split', 13));
      splitMenuItem.appendChild(el('span', undefined, undefined, isHe ? 'פיצול ספר' : 'Split Book'));
      preventStealFocus(splitMenuItem);
      splitMenuItem.addEventListener('click', () => {
        this.callbacks.onToggleSplitBook?.();
        this.closeStageMenu();
      });
      this.splitBookMenuBtn = splitMenuItem;
      pop.appendChild(splitMenuItem);
    }

    this.stageMenuPopover = pop;
    anchorBtn.setAttribute('aria-expanded', 'true');
    this.positionPopoverRelativeToHost(pop, anchorBtn, this.zoomHud, 'up');
  }

  private enableStageBarDrag(bar: HTMLElement, handle: HTMLElement): void {
    let dragging = false;
    let startX = 0;
    let startY = 0;
    let origLeft = 0;
    let origTop = 0;

    const resetPos = () => {
      delete bar.dataset.dragged;
      bar.style.left = '';
      bar.style.top = '';
      bar.style.bottom = '';
      bar.style.transform = '';
    };

    handle.addEventListener('dblclick', (e) => {
      e.stopPropagation();
      resetPos();
    });

    bar.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      const target = e.target as HTMLElement | null;
      if (target?.closest('.tok-stage-menu-popover')) return;
      const onHandle = Boolean(target?.closest('.tok-stage-drag-handle'));
      const onInteractive = Boolean(target?.closest('button, input, select, a'));
      if (!onHandle && onInteractive) return;

      const stageRect = this.element.getBoundingClientRect();
      const barRect = bar.getBoundingClientRect();
      if (stageRect.width === 0 || stageRect.height === 0) return;

      dragging = true;
      startX = e.clientX;
      startY = e.clientY;
      origLeft = barRect.left - stageRect.left;
      origTop = barRect.top - stageRect.top;

      bar.dataset.dragged = 'true';
      bar.style.left = `${origLeft}px`;
      bar.style.top = `${origTop}px`;
      bar.style.bottom = 'auto';
      bar.style.transform = 'none';
      bar.classList.add('is-dragging');
      bar.setPointerCapture?.(e.pointerId);
      e.preventDefault();
    });

    bar.addEventListener('pointermove', (e) => {
      if (!dragging) return;
      const stageRect = this.element.getBoundingClientRect();
      const barRect = bar.getBoundingClientRect();
      const clamped = clampFloatingRect(
        {
          left: origLeft + (e.clientX - startX),
          top: origTop + (e.clientY - startY),
          width: barRect.width,
          height: barRect.height
        },
        { width: stageRect.width, height: stageRect.height },
        8
      );
      bar.style.left = `${clamped.left}px`;
      bar.style.top = `${clamped.top}px`;
    });

    const stopDrag = (e: PointerEvent) => {
      if (!dragging) return;
      dragging = false;
      bar.classList.remove('is-dragging');
      bar.releasePointerCapture?.(e.pointerId);
    };
    bar.addEventListener('pointerup', stopDrag);
    bar.addEventListener('pointercancel', stopDrag);
  }

  private buildStageCapsule(): void {
    this.capsuleEl = el('div', 'tok-stage-capsule', {
      role: 'toolbar',
      'aria-label': t('capsuleToolbarLabel')
    });

    const preventStealFocus = (node: HTMLElement) => {
      node.addEventListener('mousedown', (e) => e.preventDefault());
    };

    const addCapsuleBtn = (
      iconName: IconName,
      label: string,
      onClick: (btn: HTMLElement) => void,
      trailingIcon?: IconName
    ) => {
      const btn = el('button', 'tok-capsule-btn', {
        type: 'button',
        title: label,
        'aria-label': label
      });
      btn.appendChild(icon(iconName, 13));
      btn.appendChild(el('span', 'tok-capsule-btn-label', undefined, label));
      if (trailingIcon) {
        btn.appendChild(icon(trailingIcon, 10));
      }
      preventStealFocus(btn);
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        onClick(btn);
      });
      this.capsuleEl.appendChild(btn);
      return btn;
    };

    addCapsuleBtn('edit', t('capsuleNote'), () => {
      this.closeCapsulePopover();
      this.callbacks.onInsertFootnote?.();
    });

    addCapsuleBtn('typography', t('capsuleChar'), (btn) => {
      if (this.capsulePopover?.dataset.kind === 'char') {
        this.closeCapsulePopover();
        return;
      }
      this.closeCapsulePopover();
      this.closeStageMenu();
      const pop = el('div', 'tok-capsule-popover', { 'data-kind': 'char' });
      const chars: { ch: string; label: string; title: string }[] = [
        { ch: '׳', label: '׳', title: 'גרש' },
        { ch: '״', label: '״', title: 'גרשיים' },
        { ch: '־', label: '־', title: 'מקף עליון' },
        { ch: '–', label: '–', title: 'קו מפריד' },
        { ch: '׃', label: '׃', title: 'סוף פסוק' },
        { ch: '…', label: '…', title: 'שלוש נקודות' },
        { ch: '\u00A0', label: 'רווח', title: 'רווח קשיח' }
      ];
      for (const item of chars) {
        const cb = el('button', 'tok-capsule-pop-btn', { type: 'button', title: item.title }, item.label);
        preventStealFocus(cb);
        cb.addEventListener('click', () => {
          this.callbacks.onInsertChar?.(item.ch);
          this.closeCapsulePopover();
        });
        pop.appendChild(cb);
      }
      this.capsulePopover = pop;
      this.positionPopoverRelativeToHost(pop, btn, this.capsuleEl, 'down');
    });

    const isHeCap = i18n.getLanguage() === 'he';
    addCapsuleBtn('image', isHeCap ? 'תמונה' : 'Image', () => {
      this.closeCapsulePopover();
      this.callbacks.onInsertOrnament?.();
    });

    addCapsuleBtn('list', isHeCap ? 'סגנון' : 'Style', (btn) => {
      if (this.capsulePopover?.dataset.kind === 'style') {
        this.closeCapsulePopover();
        return;
      }
      this.closeCapsulePopover();
      this.closeStageMenu();
      const pop = el('div', 'tok-capsule-popover tok-capsule-popover-col', { 'data-kind': 'style' });
      const styles: { id: string; label: string }[] = [
        { id: 'body', label: isHeCap ? 'גוף טקסט' : 'Body Text' },
        { id: 'heading-1', label: isHeCap ? 'כותרת ראשית' : 'Heading 1' },
        { id: 'heading-2', label: isHeCap ? 'כותרת משנה' : 'Heading 2' },
        { id: 'quote', label: isHeCap ? 'ציטוט' : 'Quote' },
        { id: 'footnote', label: isHeCap ? 'הערה' : 'Footnote' }
      ];
      for (const st of styles) {
        const sb = el('button', 'tok-capsule-pop-item', { type: 'button' }, st.label);
        preventStealFocus(sb);
        sb.addEventListener('click', () => {
          this.callbacks.onSetParagraphStyle?.(st.id);
          this.closeCapsulePopover();
        });
        pop.appendChild(sb);
      }
      this.capsulePopover = pop;
      this.positionPopoverRelativeToHost(pop, btn, this.capsuleEl, 'down');
    }, 'chevronDown');

    this.element.appendChild(this.capsuleEl);
  }

  private updateZoomHud(): void {
    if (this.zoomDisplayBtn) {
      this.zoomDisplayBtn.textContent = `${this.zoomPercent}%`;
    }
  }

  /** offsetWidth/Height are the unscaled layout size (transforms don't change them). */
  private updateZoomBox(): void {
    const z = this.zoomPercent / 100;
    this.zoomBox.style.width = `${this.innerContainer.offsetWidth * z}px`;
    this.zoomBox.style.height = `${this.innerContainer.offsetHeight * z}px`;
  }

  private lastSpreadMode: StageViewMode | null = null;
  private lastSpreadPageCount = -1;

  private renderSpreads(): void {
    const singleMode = this.stageViewMode === 'page' || this.stageViewMode === 'grid' || this.stageViewMode === 'continuous';

    // Differential update: reuse spread rows and page sheets when structure matches.
    if (
      this.pages.length > 0 &&
      this.lastSpreadPageCount === this.pages.length &&
      this.lastSpreadMode === this.stageViewMode &&
      this.sheetEntries.size === this.pages.length &&
      this.innerContainer.children.length > 0
    ) {
      let updatedAny = false;
      for (let i = 0; i < this.pages.length; i++) {
        const nextPage = this.pages[i];
        const pageIdx = nextPage.pageIndex ?? i;
        const entry = this.sheetEntries.get(pageIdx);
        if (!entry) {
          updatedAny = false;
          this.lastSpreadPageCount = -1;
          break;
        }
        const prev = entry.page;
        const changed =
          prev.htmlContent !== nextPage.htmlContent ||
          prev.widthPt !== nextPage.widthPt ||
          prev.heightPt !== nextPage.heightPt ||
          prev.gematriaNumber !== nextPage.gematriaNumber ||
          prev.layoutBox !== nextPage.layoutBox;
        entry.page = nextPage;
        entry.position = i;
        if (changed) {
          const w = nextPage.widthPt || PAGE_WIDTH_PX;
          const h = nextPage.heightPt || PAGE_HEIGHT_PX;
          entry.sheet.style.width = `${w}pt`;
          entry.sheet.style.height = `${h}pt`;
          entry.sheet.dataset.widthPt = String(w);
          entry.sheet.dataset.heightPt = String(h);
          if (entry.hydrated) {
            const existingRenderer = this.canvasRenderers.get(pageIdx);
            if (existingRenderer) {
              existingRenderer.destroy();
              this.canvasRenderers.delete(pageIdx);
            }
            entry.sheet.innerHTML = '';
            this.hydratePageSheet(entry.sheet, nextPage, i);
            updatedAny = true;
          }
        }
      }
      if (this.lastSpreadPageCount === this.pages.length) {
        this.updateZoomBox();
        if (updatedAny) {
          this.updateGuides();
          this.applyLayerStates();
        }
        this.syncActiveVirtualWindow();
        return;
      }
    }

    for (const r of this.canvasRenderers.values()) {
      r.destroy();
    }
    this.canvasRenderers.clear();
    this.innerContainer.innerHTML = '';
    this.sheetEntries.clear();
    this.lastSpreadMode = this.stageViewMode;
    this.lastSpreadPageCount = this.pages.length;
    if (this.pages.length === 0) {
      const emptyState = el('div', 'tok-canvas-empty', {
        style: 'display:flex;flex-direction:column;align-items:center;justify-content:center;min-height:300px;gap:12px;color:var(--tok-text-muted);font-size:14px;padding:40px;'
      });
      emptyState.appendChild(icon('pages', 32));
      emptyState.appendChild(el('div', undefined, { style: 'font-weight:600;' }, 'אין עמודים להצגה'));
      this.innerContainer.appendChild(emptyState);
      this.updateZoomBox();
      return;
    }

    const groups = singleMode
      ? this.pages.map((_, idx) => [idx])
      : groupIntoSpreads(this.pages.length);

    for (const spread of groups) {
      const spreadRow = el('div', spread.length === 1 ? 'tok-spread-row tok-single' : 'tok-spread-row');
      if (!singleMode && spread.length === 1 && isRectoPage(spread[0])) {
        const firstPage = this.pages[spread[0]];
        const pageWidth = firstPage?.widthPt || PAGE_WIDTH_PX;
        spreadRow.style.justifyContent = 'flex-end';
        spreadRow.style.width = `${2 * pageWidth}pt`;
      }
      for (const pos of spread) {
        spreadRow.appendChild(this.createPageSheet(this.pages[pos], pos));
      }
      this.innerContainer.appendChild(spreadRow);
    }

    this.updateZoomBox();
    this.updateGuides();
    this.syncActiveVirtualWindow();
    this.applyLayerStates();
  }

  private flowToLayerId(flowId: string): string {
    return flowId === 'gemara' || flowId === 'main' ? 'text-main' : 'text-commentary';
  }

  private defaultFrameRect(frameId: string, flowId: string): FrameRect {
    switch (flowId) {
      case 'rashi':
        return { id: frameId, x: 150, y: 45, w: 55, h: 240, width: 55, height: 240 };
      case 'tosafot':
        return { id: frameId, x: 10, y: 45, w: 55, h: 240, width: 55, height: 240 };
      case 'notes':
        return { id: frameId, x: 35, y: 290, w: 110, h: 45, width: 110, height: 45 };
      case 'gemara':
      default:
        return { id: frameId, x: 35, y: 45, w: 110, h: 240, width: 110, height: 240 };
    }
  }

  private ensureFrameRect(frame: HTMLElement, frameId: string, flowId: string): FrameRect {
    const existing = this.frameRects.get(frameId);
    if (existing) {
      this.syncFrameElementRect(frame, existing);
      return existing;
    }
    const parseStyleNum = (val: string | undefined, fallback: number): number => {
      if (!val) return fallback;
      const n = parseFloat(val);
      return Number.isFinite(n) ? n : fallback;
    };
    const defaults = this.defaultFrameRect(frameId, flowId);
    const w = parseStyleNum(frame.style.width || frame.dataset.rectW, defaults.w);
    const h = parseStyleNum(frame.style.height || frame.dataset.rectH, defaults.h);
    const rect: FrameRect = {
      id: frameId,
      x: parseStyleNum(frame.style.left || frame.dataset.rectX, defaults.x),
      y: parseStyleNum(frame.style.top || frame.dataset.rectY, defaults.y),
      w,
      h,
      width: w,
      height: h
    };
    this.frameRects.set(frameId, rect);
    this.syncFrameElementRect(frame, rect);
    return rect;
  }

  private syncFrameElementRect(frame: HTMLElement, rect: FrameRect): void {
    frame.dataset.rectX = String(rect.x);
    frame.dataset.rectY = String(rect.y);
    frame.dataset.rectW = String(rect.w);
    frame.dataset.rectH = String(rect.h);
  }

  private createPageSheet(page: PageDescriptor, position: number): HTMLElement {
    const isRecto = isRectoPage(position);
    const amud = isRecto ? 'ע״א' : 'ע״ב';
    const sheet = el('article', 'tok-page-sheet', { 'data-page-index': page.pageIndex, 'aria-label': `${tf('structurePageLabel', { g: page.gematriaNumber })} ${amud}` });

    const pageWidthPt = page.widthPt || PAGE_WIDTH_PX;
    const pageHeightPt = page.heightPt || PAGE_HEIGHT_PX;
    sheet.style.width = `${pageWidthPt}pt`;
    sheet.style.height = `${pageHeightPt}pt`;
    sheet.dataset.widthPt = String(pageWidthPt);
    sheet.dataset.heightPt = String(pageHeightPt);

    // Click on page background clears frame selection (zero selection).
    sheet.addEventListener('click', (e) => {
      if (e.target === sheet) {
        this.clearFrameSelection();
        this.callbacks.onSelectionModeChange('zero');
        this.callbacks.onDismissActionHud();
      }
    });

    const pageIdx = page.pageIndex ?? position;
    this.sheetEntries.set(pageIdx, { sheet, page, position, hydrated: false });
    return sheet;
  }

  private hydratePageSheet(sheet: HTMLElement, page: PageDescriptor, position: number): void {
    // Ensure images & ornaments inside the page render below text layers and fake-bold renders cleanly
    sheet.style.setProperty('--tok-fake-bold-stroke', '0.03em currentColor');
    const isRecto = isRectoPage(position, this.bindingRight);
    const isRightPage = isRightHandPage(position, this.bindingRight);
    const amud = isRecto ? 'ע״א' : 'ע״ב';

    // Shading along the spine (the inner edge).
    const spine = el('div', 'tok-page-spine', { 'aria-hidden': 'true', 'data-layer-id': 'decorations' });
    spine.style[isRightPage ? 'left' : 'right'] = '0';
    spine.style.background = `linear-gradient(to ${isRightPage ? 'left' : 'right'}, rgba(40,30,10,.10), rgba(40,30,10,0))`;
    sheet.appendChild(spine);

    // 1. Page number / folio rendering (only when enabled in PageNumberingSettings; matches PDF export).
    const isBlankPage = Boolean(page.htmlContent && page.htmlContent.includes('tok-page-blank'));
    const pn = this.pageNumbering;
    if (pn && pn.enabled && pn.method !== 'none' && !(pn.suppressOnBlankPages !== false && isBlankPage)) {
      const formattedNo = formatPageNumber(page.pageIndex ?? position, pn) || page.gematriaNumber;
      if (formattedNo) {
        const isTop = pn.placement === 'top-center' || pn.placement === 'top-outer';
        const isOuter = pn.placement === 'top-outer' || pn.placement === 'bottom-outer';
        const folioWrap = el('div', 'tok-page-folio-overlay', {
          'aria-hidden': 'true',
          'data-layer-id': 'decorations',
          dir: 'rtl',
          style: [
            'position: absolute',
            isTop ? 'top: 10pt' : 'bottom: 10pt',
            isOuter ? (isRightPage ? 'right: 22pt' : 'left: 22pt') : 'left: 0; right: 0; display: flex; justify-content: center',
            'pointer-events: none',
            'z-index: 6',
            `font-family: '${pn.fontFamily || 'Frank Ruhl Libre'}', serif`,
            `font-size: ${pn.fontSizePt || 10}pt`,
            pn.color ? `color: ${pn.color}` : 'color: #1C1B18',
            'unicode-bidi: isolate'
          ].join('; ')
        });

        const ornId = pn.ornamentId || 'none';
        const ORNAMENT_SVGS: Record<string, string> = {
          folio_circle: `<svg viewBox="0 0 40 40" width="100%" height="100%" aria-hidden="true"><circle cx="20" cy="20" r="17.5" fill="none" stroke="currentColor" stroke-width="1.4"/><circle cx="20" cy="20" r="14" fill="none" stroke="currentColor" stroke-width="0.6"/><polygon points="20,1.5 22,4.5 20,7.5 18,4.5" fill="currentColor"/><polygon points="20,32.5 22,35.5 20,38.5 18,35.5" fill="currentColor"/><circle cx="4.5" cy="20" r="1.4" fill="currentColor"/><circle cx="35.5" cy="20" r="1.4" fill="currentColor"/></svg>`,
          folio_ring: `<svg viewBox="0 0 40 40" width="100%" height="100%" aria-hidden="true"><circle cx="20" cy="20" r="18" fill="none" stroke="currentColor" stroke-width="1.4"/><circle cx="20" cy="20" r="14.5" fill="none" stroke="currentColor" stroke-width="0.9"/><circle cx="20" cy="3.8" r="1.1" fill="currentColor"/><circle cx="31.5" cy="8.5" r="1.1" fill="currentColor"/><circle cx="36.2" cy="20" r="1.1" fill="currentColor"/><circle cx="31.5" cy="31.5" r="1.1" fill="currentColor"/><circle cx="20" cy="36.2" r="1.1" fill="currentColor"/><circle cx="8.5" cy="31.5" r="1.1" fill="currentColor"/><circle cx="3.8" cy="20" r="1.1" fill="currentColor"/><circle cx="8.5" cy="8.5" r="1.1" fill="currentColor"/></svg>`,
          folio_diamond: `<svg viewBox="0 0 40 40" width="100%" height="100%" aria-hidden="true"><polygon points="20,2 38,20 20,38 2,20" fill="none" stroke="currentColor" stroke-width="1.4"/><polygon points="20,6.5 33.5,20 20,33.5 6.5,20" fill="none" stroke="currentColor" stroke-width="0.75"/><circle cx="20" cy="2" r="1.5" fill="currentColor"/><circle cx="38" cy="20" r="1.5" fill="currentColor"/><circle cx="20" cy="38" r="1.5" fill="currentColor"/><circle cx="2" cy="20" r="1.5" fill="currentColor"/></svg>`,
          folio_cartouche: `<svg viewBox="0 0 120 36" width="100%" height="100%" aria-hidden="true"><path d="M16 18 Q24 5 40 6 L80 6 Q96 5 104 18 Q96 31 80 30 L40 30 Q24 31 16 18 Z" fill="none" stroke="currentColor" stroke-width="1.3"/><path d="M22 18 Q28 9 41 9.5 L79 9.5 Q92 9 98 18 Q92 27 79 26.5 L41 26.5 Q28 27 22 18 Z" fill="none" stroke="currentColor" stroke-width="0.6"/><circle cx="10" cy="18" r="2.2" fill="currentColor"/><circle cx="110" cy="18" r="2.2" fill="currentColor"/><line x1="2" y1="18" x2="6" y2="18" stroke="currentColor" stroke-width="1.1"/><line x1="114" y1="18" x2="118" y2="18" stroke="currentColor" stroke-width="1.1"/></svg>`,
          folio_scroll: `<svg viewBox="0 0 120 36" width="100%" height="100%" aria-hidden="true"><path d="M20 9 L100 9 Q110 9 110 18 Q110 27 100 27 L20 27 Q10 27 10 18 Q10 9 20 9 Z" fill="none" stroke="currentColor" stroke-width="1.3"/><path d="M16 9 Q10 4 6 10 Q3 15 8 18 Q3 21 6 26 Q10 32 16 27" fill="none" stroke="currentColor" stroke-width="1.1"/><path d="M104 9 Q110 4 114 10 Q117 15 112 18 Q117 21 114 26 Q110 32 104 27" fill="none" stroke="currentColor" stroke-width="1.1"/><circle cx="60" cy="6" r="1.4" fill="currentColor"/><circle cx="60" cy="30" r="1.4" fill="currentColor"/></svg>`,
          folio_octagon: `<svg viewBox="0 0 40 40" width="100%" height="100%" aria-hidden="true"><rect x="7" y="7" width="26" height="26" fill="none" stroke="currentColor" stroke-width="1.2"/><polygon points="20,2 38,20 20,38 2,20" fill="none" stroke="currentColor" stroke-width="1.2"/><circle cx="20" cy="20" r="11.5" fill="none" stroke="currentColor" stroke-width="0.6"/></svg>`,
          folio_shield: `<svg viewBox="0 0 44 40" width="100%" height="100%" aria-hidden="true"><path d="M8 7 Q22 3 36 7 L36 21 Q36 32 22 37 Q8 32 8 21 Z" fill="none" stroke="currentColor" stroke-width="1.4"/><path d="M11.5 10 Q22 6.8 32.5 10 L32.5 20.5 Q32.5 29.5 22 33.5 Q11.5 29.5 11.5 20.5 Z" fill="none" stroke="currentColor" stroke-width="0.65"/><circle cx="22" cy="5.2" r="1.4" fill="currentColor"/></svg>`,
          folio_brackets: `<svg viewBox="0 0 120 32" width="100%" height="100%" aria-hidden="true"><path d="M8 16 Q18 9 28 16 Q18 23 8 16 Z M28 16 L40 16 M35 8 Q29 16 35 24" fill="none" stroke="currentColor" stroke-width="1.3"/><path d="M112 16 Q102 9 92 16 Q102 23 112 16 Z M92 16 L80 16 M85 8 Q91 16 85 24" fill="none" stroke="currentColor" stroke-width="1.3"/><circle cx="5" cy="16" r="1.6" fill="currentColor"/><circle cx="115" cy="16" r="1.6" fill="currentColor"/></svg>`,
          folio_crown: `<svg viewBox="0 0 120 40" width="100%" height="100%" aria-hidden="true"><path d="M46 11 L43 5 L53 8 L60 3 L67 8 L77 5 L74 11 Z" fill="currentColor"/><path d="M24 23 Q30 13 44 13 L76 13 Q90 13 96 23 Q90 33 76 33 L44 33 Q30 33 24 23 Z" fill="none" stroke="currentColor" stroke-width="1.3"/><circle cx="17" cy="23" r="1.8" fill="currentColor"/><circle cx="103" cy="23" r="1.8" fill="currentColor"/></svg>`,
          folio_star: `<svg viewBox="0 0 40 40" width="100%" height="100%" aria-hidden="true"><polygon points="20,2.5 35,28.5 5,28.5" fill="none" stroke="currentColor" stroke-width="1.2"/><polygon points="20,37.5 5,11.5 35,11.5" fill="none" stroke="currentColor" stroke-width="1.2"/><circle cx="20" cy="20" r="8.2" fill="none" stroke="currentColor" stroke-width="0.6"/></svg>`,
          folio_laurel: `<svg viewBox="0 0 100 36" width="100%" height="100%" aria-hidden="true"><path d="M36 28 Q22 24 20 12 M64 28 Q78 24 80 12" fill="none" stroke="currentColor" stroke-width="1.2"/><path d="M22 14 Q16 12 18 8 Q23 10 22 14 Z M23 20 Q16 20 17 16 Q22 16 23 20 Z M28 26 Q22 27 22 23 Q27 22 28 26 Z" fill="currentColor"/><path d="M78 14 Q84 12 82 8 Q77 10 78 14 Z M77 20 Q84 20 83 16 Q78 16 77 20 Z M72 26 Q78 27 78 23 Q73 22 72 26 Z" fill="currentColor"/><circle cx="50" cy="30" r="1.6" fill="currentColor"/></svg>`,
          crown_torah: `<svg viewBox="0 0 120 40" width="100%" height="100%" aria-hidden="true"><path d="M18 32 L10 14 L34 22 L60 6 L86 22 L110 14 L102 32 Z" fill="none" stroke="currentColor" stroke-width="1.4"/><rect x="20" y="34" width="80" height="2.5" rx="1.2" fill="currentColor"/></svg>`,
          menorah_divider: `<svg viewBox="0 0 120 32" width="100%" height="100%" aria-hidden="true"><line x1="6" y1="16" x2="40" y2="16" stroke="currentColor" stroke-width="1.3"/><line x1="80" y1="16" x2="114" y2="16" stroke="currentColor" stroke-width="1.3"/><ellipse cx="60" cy="16" rx="16" ry="11" fill="none" stroke="currentColor" stroke-width="1.2"/></svg>`,
          floral_parasha: `<svg viewBox="0 0 100 32" width="100%" height="100%" aria-hidden="true"><path d="M12 16 Q24 9 34 16 Q24 23 12 16 Z M88 16 Q76 9 66 16 Q76 23 88 16 Z" fill="none" stroke="currentColor" stroke-width="1.4"/><ellipse cx="50" cy="16" rx="14" ry="11" fill="none" stroke="currentColor" stroke-width="1.2"/></svg>`,
          star_tailpiece: `<svg viewBox="0 0 60 60" width="100%" height="100%" aria-hidden="true"><polygon points="30,6 51,42 9,42" fill="none" stroke="currentColor" stroke-width="1.6"/><polygon points="30,54 9,18 51,18" fill="none" stroke="currentColor" stroke-width="1.6"/></svg>`
        };

        let reservedFolioInsetPt = 0;
        let reservedFolioSide: 'left' | 'right' | null = null;
        if (ornId !== 'none' && ORNAMENT_SVGS[ornId]) {
          const w = pn.ornamentWidthPt || 72;
          const h = pn.ornamentHeightPt || 22;
          const autoEmbedOrns = new Set([
            'folio_brackets',
            'folio_cartouche',
            'folio_scroll',
            'folio_crown',
            'folio_laurel',
            'folio_circle',
            'folio_ring',
            'folio_diamond',
            'folio_octagon',
            'folio_shield',
            'folio_star'
          ]);
          const embedNumber = typeof pn.ornamentEmbedNumber === 'boolean'
            ? pn.ornamentEmbedNumber
            : autoEmbedOrns.has(ornId);
          const badge = el('div', 'tok-folio-ornament-wrap', {
            style: `position: relative; width: ${w}pt; height: ${h}pt; display: inline-flex; align-items: center; justify-content: center;`
          });
          badge.innerHTML = ORNAMENT_SVGS[ornId];
          if (embedNumber) {
            const numSpan = el('span', 'tok-folio-ornament-num', {
              style: 'position: relative; z-index: 1; line-height: 1; font-weight: 600;'
            }, formattedNo);
            badge.style.position = 'relative';
            const svgEl = badge.querySelector('svg');
            if (svgEl) {
              svgEl.style.position = 'absolute';
              svgEl.style.inset = '0';
            }
            badge.appendChild(numSpan);
          } else {
            const numSpan = el('span', undefined, { style: 'margin-inline-start: 6pt;' }, formattedNo);
            folioWrap.appendChild(badge);
            folioWrap.appendChild(numSpan);
            sheet.appendChild(folioWrap);
            // skip default append below
            badge.dataset.appended = '1';
          }
          if (!badge.dataset.appended) {
            folioWrap.appendChild(badge);
            sheet.appendChild(folioWrap);
          }
          if (isTop && isOuter) {
            reservedFolioInsetPt = 22 + w + (embedNumber ? 0 : 28) + 8;
            reservedFolioSide = isRightPage ? 'right' : 'left';
          }
        } else {
          folioWrap.appendChild(el('span', undefined, undefined, formattedNo));
          sheet.appendChild(folioWrap);
          if (isTop && isOuter) {
            reservedFolioInsetPt = 48;
            reservedFolioSide = isRightPage ? 'right' : 'left';
          }
        }
        if (reservedFolioSide && reservedFolioInsetPt > 0) {
          sheet.dataset.folioSide = reservedFolioSide;
          sheet.dataset.folioInsetPt = String(reservedFolioInsetPt);
        }
      }
    }

    // 2. Page body: Canvas2D tile renderer + lightweight interactive hit-layer (default) or DOM layout.
    if (this.rendererMode === 'canvas' && page.layoutBox) {
      sheet.style.padding = '0';
      sheet.classList.add('tok-page-engine-layout', 'tok-page-canvas-mode');
      const box = page.layoutBox as PageLayoutBox;
      const renderer = new CanvasPageRenderer(box.dimensions.width, box.dimensions.height);
      renderer.setShowHeatmap(this.showJustificationHeatmap);
      const [surfaceCanvas, overlayCanvas] = renderer.getElements();
      sheet.appendChild(surfaceCanvas);
      sheet.appendChild(overlayCanvas);
      renderer.renderPage(box);
      this.canvasRenderers.set(page.pageIndex, renderer);

      // Lightweight interactive hit-layer: frame boxes, image/table hit targets, overset badges,
      // inline editing overlay mount, and drag/resize — zero text spans or fitJustifiedLines().
      const hitLayer = el('div', 'tok-page-content tok-canvas-hit-layer', {
        style: 'position: absolute; inset: 0; overflow: hidden; background: transparent;'
      });
      if (box.is_blank) {
        const notice = el('div', 'tok-blank-page-notice', {
          style: 'position: absolute; top: 50%; left: 0; right: 0; text-align: center; color: var(--tok-text-muted, #888); font-size: 11px; font-style: italic; opacity: 0.5; pointer-events: none;'
        }, t('canvasBlankPageNotice'));
        hitLayer.appendChild(notice);
      }
      const bindInteractiveImage = (
        imgHit: HTMLElement,
        assetPath: string,
        paraId: string | undefined,
        dpi: number,
        origX: number,
        origY: number,
        origW: number,
        origH: number
      ) => {
        imgHit.addEventListener('click', (e) => {
          e.stopPropagation();
          sheet.querySelectorAll('.tok-canvas-img-selected').forEach((n) => n.classList.remove('tok-canvas-img-selected'));
          imgHit.classList.add('tok-canvas-img-selected');
          this.callbacks.onSelectionModeChange('image-frame');
          this.callbacks.onSelectImage?.({ assetPath, dpi, paragraphId: paraId });
        });

        // Free drag to move image
        imgHit.addEventListener('mousedown', (e) => {
          if ((e.target as HTMLElement)?.classList.contains('tok-canvas-img-handle')) return;
          if (e.button !== 0 || !this.callbacks.onImageGeometryChange) return;
          e.stopPropagation();
          e.preventDefault();
          const startX = e.clientX;
          const startY = e.clientY;
          const pxPerPt = (sheet.getBoundingClientRect().width / Math.max(1, box.dimensions.width)) || 1;
          let moved = false;
          const onMove = (ev: MouseEvent) => {
            const dxPt = (ev.clientX - startX) / pxPerPt;
            const dyPt = (ev.clientY - startY) / pxPerPt;
            if (Math.abs(dxPt) > 1.5 || Math.abs(dyPt) > 1.5) {
              moved = true;
              imgHit.classList.add('tok-canvas-img-selected');
              imgHit.style.left = `${(origX + dxPt).toFixed(2)}pt`;
              imgHit.style.top = `${(origY + dyPt).toFixed(2)}pt`;
            }
          };
          const onUp = (ev: MouseEvent) => {
            document.removeEventListener('mousemove', onMove);
            document.removeEventListener('mouseup', onUp);
            if (!moved) return;
            const dxPt = (ev.clientX - startX) / pxPerPt;
            const dyPt = (ev.clientY - startY) / pxPerPt;
            this.callbacks.onImageGeometryChange?.(
              { assetPath, paragraphId: paraId },
              { dxPt, dyPt },
              true
            );
          };
          document.addEventListener('mousemove', onMove);
          document.addEventListener('mouseup', onUp);
        });

        // Corner resize handles (SE & SW)
        if (this.callbacks.onImageGeometryChange) {
          const seHandle = el('div', 'tok-canvas-img-handle', {
            style: 'right:-4px;bottom:-4px;cursor:nwse-resize;',
            title: 'שנה גודל תמונה'
          });
          seHandle.addEventListener('mousedown', (e) => {
            if (e.button !== 0) return;
            e.stopPropagation();
            e.preventDefault();
            const startX = e.clientX;
            const startY = e.clientY;
            const pxPerPt = (sheet.getBoundingClientRect().width / Math.max(1, box.dimensions.width)) || 1;
            const aspect = origH > 0 ? origW / origH : 1;
            const onMove = (ev: MouseEvent) => {
              const nw = Math.max(18, origW + (ev.clientX - startX) / pxPerPt);
              const nh = ev.shiftKey ? Math.max(18, origH + (ev.clientY - startY) / pxPerPt) : Math.max(18, nw / Math.max(0.1, aspect));
              imgHit.style.width = `${nw.toFixed(2)}pt`;
              imgHit.style.height = `${nh.toFixed(2)}pt`;
            };
            const onUp = (ev: MouseEvent) => {
              document.removeEventListener('mousemove', onMove);
              document.removeEventListener('mouseup', onUp);
              const nw = Math.max(18, origW + (ev.clientX - startX) / pxPerPt);
              const nh = ev.shiftKey ? Math.max(18, origH + (ev.clientY - startY) / pxPerPt) : Math.max(18, nw / Math.max(0.1, aspect));
              this.callbacks.onImageGeometryChange?.(
                { assetPath, paragraphId: paraId },
                { widthPt: nw, heightPt: nh },
                true
              );
            };
            document.addEventListener('mousemove', onMove);
            document.addEventListener('mouseup', onUp);
          });
          imgHit.appendChild(seHandle);
        }
      };

      for (const img of box.images || []) {
        const dpi = Math.round(Math.min(img.effective_dpi_x, img.effective_dpi_y));
        const imgHit = el('div', `tok-placed-image${dpi > 0 && dpi < 300 ? ' tok-low-dpi' : ''}`, {
          'data-asset-path': img.asset_path,
          'data-dpi': String(dpi),
          style: `position: absolute; left: ${img.rect.x.toFixed(2)}pt; top: ${img.rect.y.toFixed(2)}pt; width: ${img.rect.width.toFixed(2)}pt; height: ${img.rect.height.toFixed(2)}pt; pointer-events: auto; cursor: move; background: transparent;`
        });
        bindInteractiveImage(
          imgHit,
          img.asset_path,
          img.paragraph_id ? String(img.paragraph_id) : undefined,
          dpi,
          img.rect.x,
          img.rect.y,
          img.rect.width,
          img.rect.height
        );
        hitLayer.appendChild(imgHit);
      }
      for (const frame of box.frames || []) {
        const rawFlow = frame.flow_id || 'gemara';
        const flowId = (rawFlow === 'main' || rawFlow === 'primary') ? 'gemara' : (rawFlow as FlowId);
        const frameId = frame.frame_id || `frame_${page.pageIndex}_${flowId}`;
        const layerId = this.flowToLayerId(flowId);
        const fr = el('div', 'tok-interactive-frame tok-frame-rust tok-canvas-frame-hit', {
          'data-frame-id': frameId,
          'data-flow-id': flowId,
          'data-layer-id': layerId,
          'data-rect-x': String(frame.rect.x),
          'data-rect-y': String(frame.rect.y),
          'data-rect-w': String(frame.rect.width),
          'data-rect-h': String(frame.rect.height),
          style: `position: absolute; left: ${frame.rect.x.toFixed(2)}pt; top: ${frame.rect.y.toFixed(2)}pt; width: ${frame.rect.width.toFixed(2)}pt; height: ${frame.rect.height.toFixed(2)}pt; overflow: visible; background: transparent;`
        });
        this.ensureFrameRect(fr, frameId, flowId);

        let oversetLines = frame.overset_lines ?? 0;
        let oversetChars = frame.overset_chars ?? 0;
        let firstOversetParaId = '';
        for (const line of frame.lines || []) {
          if (line.table_row) {
            const row = line.table_row;
            const rowTop = Math.max(0, line.baseline_y - line.height);
            const rowH = Math.max(1, row.rect?.height || line.height);
            const rowW = Math.max(1, row.rect?.width || frame.rect.width);
            const rowHit = el('div', 'tok-table-row', {
              ...(line.paragraph_id ? { 'data-para-id': String(line.paragraph_id) } : {}),
              style: `position: absolute; top: ${rowTop.toFixed(2)}pt; left: 0; width: ${rowW.toFixed(2)}pt; height: ${rowH.toFixed(2)}pt; cursor: pointer; background: transparent;`
            });
            rowHit.addEventListener('click', (e) => {
              e.stopPropagation();
              this.callbacks.onSelectTable?.(rowHit.dataset.paraId);
            });
            fr.appendChild(rowHit);
          } else if (line.inline_image) {
            const img = line.inline_image;
            const imgTop = Math.max(0, line.baseline_y - line.height);
            const dpi = Math.round(Math.min(img.effective_dpi_x, img.effective_dpi_y));
            const imgHit = el('div', `tok-placed-image tok-inline-image${dpi > 0 && dpi < 300 ? ' tok-low-dpi' : ''}`, {
              'data-asset-path': img.asset_path,
              'data-dpi': String(dpi),
              style: `position: absolute; top: ${imgTop.toFixed(2)}pt; left: ${img.rect.x.toFixed(2)}pt; width: ${img.rect.width.toFixed(2)}pt; height: ${img.rect.height.toFixed(2)}pt; cursor: move; background: transparent;`
            });
            bindInteractiveImage(
              imgHit,
              img.asset_path,
              img.paragraph_id ? String(img.paragraph_id) : (line.paragraph_id ? String(line.paragraph_id) : undefined),
              dpi,
              img.rect.x,
              imgTop,
              img.rect.width,
              img.rect.height
            );
            fr.appendChild(imgHit);
          }
          if (line.paragraph_id && this.callbacks.getParagraphLinks && this.callbacks.onOpenLink) {
            const pLinks = this.callbacks.getParagraphLinks(String(line.paragraph_id));
            if (pLinks.length > 0) {
              const targetUrl = pLinks[0];
              const lTop = Math.max(0, line.baseline_y - line.height);
              const linkHit = el('button', 'tok-canvas-link-hit', {
                type: 'button',
                title: targetUrl,
                'data-link-url': targetUrl,
                style: `position: absolute; top: ${lTop.toFixed(2)}pt; left: ${(line.x_offset || 0).toFixed(2)}pt; width: ${Math.max(18, line.width || frame.rect.width).toFixed(2)}pt; height: ${Math.max(10, line.height || 12).toFixed(2)}pt; border: 0; padding: 0; background: transparent; cursor: pointer; pointer-events: auto;`
              });
              linkHit.addEventListener('click', (ev) => {
                ev.stopPropagation();
                this.callbacks.onOpenLink?.(targetUrl);
              });
              fr.appendChild(linkHit);
            }
          }
          if (line.baseline_y > frame.rect.height + 1) {
            oversetLines += 1;
            oversetChars += (line.text || '').length;
            if (!firstOversetParaId && line.paragraph_id) {
              firstOversetParaId = String(line.paragraph_id);
            }
          }
        }
        const hasOverset = Boolean(frame.has_overset || oversetLines > 0);
        if (hasOverset) {
          fr.dataset.overset = 'true';
          fr.dataset.oversetLines = String(oversetLines);
          fr.dataset.oversetChars = String(oversetChars);
          if (firstOversetParaId) fr.dataset.oversetParaId = firstOversetParaId;
          const isHe = i18n.getLanguage() === 'he';
          const detail = oversetLines > 0
            ? (isHe ? `${oversetLines} שורות (${oversetChars} תווים)` : `${oversetLines} lines (${oversetChars} chars)`)
            : (isHe ? 'חריגת גובה' : 'content overflow');
          const tooltip = isHe
            ? `טקסט חורג מהמסגרת: ${detail} — לחץ לקפיצה לטקסט החורג`
            : `Overset text: ${detail} — click to jump to overflowing text`;
          const badge = document.createElement('button');
          badge.type = 'button';
          badge.className = 'tok-overset-badge';
          badge.textContent = '+';
          badge.title = tooltip;
          badge.setAttribute('aria-label', tooltip);
          badge.style.cssText = 'position:absolute;bottom:4px;inset-inline-end:4px;width:18px;height:18px;border-radius:3px;background:#DC2626;color:#FFFFFF;border:1px solid #FFFFFF;font-weight:700;font-size:13px;line-height:1;display:inline-flex;align-items:center;justify-content:center;cursor:pointer;z-index:25;box-shadow:0 1px 3px rgba(0,0,0,0.35);padding:0;';
          badge.addEventListener('click', (ev) => {
            ev.stopPropagation();
            this.callbacks.onSelectFrameFlow?.(flowId, firstOversetParaId || undefined);
            this.callbacks.onFrameDoubleClick?.(flowId, firstOversetParaId || undefined, fr);
          });
          fr.appendChild(badge);
        }

        const resolveHitParaId = (ev: MouseEvent): string | undefined => {
          const sheetRect = sheet.getBoundingClientRect();
          if (sheetRect.width <= 0 || sheetRect.height <= 0) return undefined;
          const pxToPtX = box.dimensions.width / sheetRect.width;
          const pxToPtY = box.dimensions.height / sheetRect.height;
          const ptX = (ev.clientX - sheetRect.left) * pxToPtX;
          const ptY = (ev.clientY - sheetRect.top) * pxToPtY;
          return hitTestPageLayoutPt(box, ptX, ptY)?.paragraphId;
        };

        fr.addEventListener('dblclick', (e) => {
          e.stopPropagation();
          if (this.isLayerLocked(layerId) || !this.isLayerVisible(layerId)) return;
          const paraId = resolveHitParaId(e);
          this.callbacks.onFrameDoubleClick?.(flowId, paraId, fr);
        });

        fr.addEventListener('click', (e) => {
          e.stopPropagation();
          if (this.isLayerLocked(layerId) || !this.isLayerVisible(layerId)) return;
          const paraId = resolveHitParaId(e);

          this.selectFrame(
            fr,
            { id: frameId, title: this.flowTitle(flowId), flowId, className: '', text: '' },
            e.shiftKey
          );
          if (this.selectedFrameIds.size > 1) {
            this.callbacks.onSelectionModeChange('multi');
            return;
          }
          this.callbacks.onSelectFrameFlow?.(flowId, paraId);

          const rect = this.ensureFrameRect(fr, frameId, flowId);
          this.callbacks.onSelectionModeChange('text-frame', {
            id: frameId,
            xMm: rect.x,
            yMm: rect.y,
            widthMm: rect.w,
            heightMm: rect.h,
            rotationDeg: 0,
            flowId,
            columns: 1,
            columnGapMm: 0,
            insetTopMm: 3,
            insetBottomMm: 3,
            insetRightMm: 4,
            insetLeftMm: 4,
            verticalAlign: (fr.dataset.verticalAlign as TextFrameData['verticalAlign']) || 'top',
            isLocked: this.isFrameLocked(frameId),
            text: ''
          });
        });

        hitLayer.appendChild(fr);
      }
      sheet.appendChild(hitLayer);
    } else if (page.htmlContent && page.htmlContent.trim().length > 0) {
      const isEngineLayout = page.htmlContent.includes('tok-page-layout-rust');
      if (isEngineLayout) {
        sheet.style.padding = '0';
        sheet.classList.add('tok-page-engine-layout');
      }
      const content = el('div', 'tok-page-content', {
        style: isEngineLayout
          ? 'position: absolute; inset: 0; overflow: hidden;'
          : 'flex: 1; min-height: 0; overflow: hidden;'
      });
      content.innerHTML = page.htmlContent;
      sheet.appendChild(content);
      // Reserve horizontal clearance for outer top folio ornaments so running headers never overlap them.
      if (sheet.dataset.folioSide && sheet.dataset.folioInsetPt) {
        const side = sheet.dataset.folioSide;
        const inset = Number(sheet.dataset.folioInsetPt);
        if (Number.isFinite(inset) && inset > 0) {
          content.querySelectorAll<HTMLElement>('.tok-running-header').forEach((rhEl) => {
            if (side === 'right') {
              rhEl.style.paddingRight = `${inset}pt`;
            } else {
              rhEl.style.paddingLeft = `${inset}pt`;
            }
            rhEl.style.boxSizing = 'border-box';
          });
        }
      }
      if (isEngineLayout) {
        // Measuring needs the page in the document, and the final font metrics.
        if (document.fonts && document.fonts.status !== 'loaded') {
          void document.fonts.ready.then(() => {
            if (content.isConnected) fitJustifiedLines(content);
          });
        } else {
          requestAnimationFrame(() => {
            if (content.isConnected) fitJustifiedLines(content);
          });
        }
      }

      // Bind interactive clicks on placed images and tables
      content.querySelectorAll<HTMLElement>('.tok-placed-image').forEach((imgEl) => {
        imgEl.style.pointerEvents = 'auto';
        imgEl.style.cursor = 'pointer';
        imgEl.addEventListener('click', (e) => {
          e.stopPropagation();
          this.callbacks.onSelectionModeChange('image-frame');
          this.callbacks.onSelectImage?.({
            assetPath: imgEl.dataset.assetPath || '',
            dpi: Number(imgEl.dataset.dpi || 0)
          });
        });
      });
      content.querySelectorAll<HTMLElement>('.tok-table-row').forEach((rowEl) => {
        rowEl.style.cursor = 'pointer';
        rowEl.addEventListener('click', (e) => {
          e.stopPropagation();
          this.callbacks.onSelectTable?.(rowEl.dataset.paraId);
        });
      });

      // Bind interactive clicks on all frames inside the rendered multi-flow content
      const frames = content.querySelectorAll<HTMLElement>('.tok-interactive-frame');
      frames.forEach((fr, idx) => {
        const rawFlow = fr.dataset.flowId || 'gemara';
        const flowId = (rawFlow === 'main' || rawFlow === 'primary') ? 'gemara' : (rawFlow as FlowId);
        const frameId = fr.dataset.frameId || `frame-${page.pageIndex}-${flowId}-${idx}`;
        fr.dataset.frameId = frameId;
        fr.dataset.layerId = this.flowToLayerId(flowId);
        this.ensureFrameRect(fr, frameId, flowId);

        const attachOversetBadge = () => {
          if (fr.querySelector('.tok-overset-badge')) return;
          const textBox = fr.querySelector<HTMLElement>('.tok-frame-text') || fr;
          const domOverset = textBox.scrollHeight > textBox.clientHeight + 2;
          const engineOverset = fr.dataset.overset === 'true';
          if (!engineOverset && !domOverset) return;

          const linesCount = Number(fr.dataset.oversetLines || 0);
          const charsCount = Number(fr.dataset.oversetChars || 0);
          const oversetParaId = fr.dataset.oversetParaId;
          const isHe = i18n.getLanguage() === 'he';
          const detail = linesCount > 0
            ? (isHe ? `${linesCount} שורות (${charsCount} תווים)` : `${linesCount} lines (${charsCount} chars)`)
            : (isHe ? 'חריגת גובה' : 'content overflow');
          const tooltip = isHe
            ? `טקסט חורג מהמסגרת: ${detail} — לחץ לקפיצה לטקסט החורג`
            : `Overset text: ${detail} — click to jump to overflowing text`;

          const badge = document.createElement('button');
          badge.type = 'button';
          badge.className = 'tok-overset-badge';
          badge.textContent = '+';
          badge.title = tooltip;
          badge.setAttribute('aria-label', tooltip);
          badge.style.cssText = 'position:absolute;bottom:4px;inset-inline-end:4px;width:18px;height:18px;border-radius:3px;background:#DC2626;color:#FFFFFF;border:1px solid #FFFFFF;font-weight:700;font-size:13px;line-height:1;display:inline-flex;align-items:center;justify-content:center;cursor:pointer;z-index:25;box-shadow:0 1px 3px rgba(0,0,0,0.35);padding:0;';
          badge.addEventListener('click', (ev) => {
            ev.stopPropagation();
            this.callbacks.onSelectFrameFlow?.(flowId, oversetParaId);
            this.callbacks.onFrameDoubleClick?.(flowId, oversetParaId, fr);
          });
          fr.appendChild(badge);
        };
        if (fr.dataset.overset === 'true') {
          attachOversetBadge();
        } else {
          requestAnimationFrame(attachOversetBadge);
        }

        fr.addEventListener('dblclick', (e) => {
          e.stopPropagation();
          const layerId = fr.dataset.layerId || this.flowToLayerId(flowId);
          if (this.isLayerLocked(layerId) || !this.isLayerVisible(layerId)) return;
          const target = e.target as HTMLElement | null;
          const paraEl = target?.closest('[data-para-id]') as HTMLElement | null;
          const paraId = paraEl?.dataset?.paraId;
          this.callbacks.onFrameDoubleClick?.(flowId, paraId, fr);
        });

        fr.addEventListener('click', (e) => {
          e.stopPropagation();
          const layerId = fr.dataset.layerId || this.flowToLayerId(flowId);
          if (this.isLayerLocked(layerId) || !this.isLayerVisible(layerId)) return;

          const target = e.target as HTMLElement | null;
          const paraEl = target?.closest('[data-para-id]') as HTMLElement | null;
          const paraId = paraEl?.dataset?.paraId;

          this.selectFrame(
            fr,
            {
              id: frameId,
              title: this.flowTitle(flowId),
              flowId,
              className: '',
              text: ''
            },
            e.shiftKey
          );

          if (this.selectedFrameIds.size > 1) {
            this.callbacks.onSelectionModeChange('multi');
            return;
          }

          this.callbacks.onSelectFrameFlow?.(flowId, paraId);

          const rect = this.ensureFrameRect(fr, frameId, flowId);
          const sel = window.getSelection();
          if (sel && sel.toString().trim().length > 0) {
            this.callbacks.onSelectionModeChange('text-edit');
            this.callbacks.onRequestActionHud(e.clientX, e.clientY, {
              size: flowId === 'gemara' ? 14 : 11,
              bold: flowId === 'gemara',
              align: 'justify',
              style: flowId
            });
          } else {
            this.callbacks.onSelectionModeChange('text-frame', {
              id: frameId,
              xMm: rect.x,
              yMm: rect.y,
              widthMm: rect.w,
              heightMm: rect.h,
              rotationDeg: 0,
              flowId,
              columns: 1,
              columnGapMm: 0,
              insetTopMm: 3,
              insetBottomMm: 3,
              insetRightMm: 4,
              insetLeftMm: 4,
              verticalAlign: (fr.dataset.verticalAlign as TextFrameData['verticalAlign']) || 'top',
              isLocked: this.isFrameLocked(frameId),
              text: ''
            });
          }
        });
      });
    } else {
      const bodyFrame = this.createInteractiveFrame({
        id: `frame-main-${page.pageIndex}`,
        title: t('appMainText'),
        flowId: 'gemara',
        className: 'tok-frame-gemara',
        text: ''
      });
      bodyFrame.style.flex = '1';
      bodyFrame.style.minHeight = '0';
      sheet.appendChild(bodyFrame);
    }

    // 3. Running foot is now handled by the unified page numbering overlay above.

    // Guides (margin rectangle, baseline grid).
    const guides = el('div', 'tok-guides-layer', { 'aria-hidden': 'true', 'data-layer-id': 'guides' });
    const marginGuide = el('div', 'tok-guide-margin-rect');
    this.applyMarginGuideStyles(marginGuide, page.pageIndex ?? position);
    guides.appendChild(marginGuide);
    const baseline = el('div', 'tok-guide-baseline');
    this.applyMarginGuideStyles(baseline, page.pageIndex ?? position);
    guides.appendChild(baseline);
    sheet.appendChild(guides);
  }

  private createInteractiveFrame(params: FrameParams): HTMLElement {
    const layerId = this.flowToLayerId(params.flowId);
    const frame = el('div', 'tok-interactive-frame', {
      'data-frame-id': params.id,
      'data-flow-id': params.flowId,
      'data-layer-id': layerId
    });
    const inner = el('div', `tok-frame-text ${params.className}`);
    inner.innerHTML = (params.label ? `<div class="tok-frame-label" data-layer-id="decorations">${escapeHtml(params.label)}</div>` : '') + (params.text ? escapeHtml(params.text) : '');
    frame.appendChild(inner);
    this.ensureFrameRect(frame, params.id, params.flowId);

    frame.addEventListener('dblclick', (e) => {
      e.stopPropagation();
      if (this.isLayerLocked(layerId) || !this.isLayerVisible(layerId)) return;
      const target = e.target as HTMLElement | null;
      const paraEl = target?.closest('[data-para-id]') as HTMLElement | null;
      this.callbacks.onFrameDoubleClick?.(params.flowId, paraEl?.dataset?.paraId, frame);
    });

    frame.addEventListener('click', (e) => {
      e.stopPropagation();
      if (this.isLayerLocked(layerId) || !this.isLayerVisible(layerId)) return;

      this.selectFrame(frame, params, e.shiftKey);

      if (this.selectedFrameIds.size > 1) {
        this.callbacks.onSelectionModeChange('multi');
        return;
      }

      const rect = this.ensureFrameRect(frame, params.id, params.flowId);

      const sel = window.getSelection();
      if (sel && sel.toString().trim().length > 0) {
        // Text selected: floating text toolbar + text-edit inspector.
        this.callbacks.onSelectionModeChange('text-edit');
        this.callbacks.onRequestActionHud(e.clientX, e.clientY, {
          size: params.flowId === 'gemara' ? 15 : 11,
          bold: params.flowId === 'gemara',
          align: 'justify',
          style: params.flowId
        });
      } else {
        this.callbacks.onSelectionModeChange('text-frame', {
          id: params.id,
          xMm: rect.x,
          yMm: rect.y,
          widthMm: rect.w,
          heightMm: rect.h,
          rotationDeg: 0,
          flowId: params.flowId,
          columns: 1,
          columnGapMm: 0,
          insetTopMm: 3,
          insetBottomMm: 3,
          insetRightMm: 4,
          insetLeftMm: 4,
          verticalAlign: (frame.dataset.verticalAlign as TextFrameData['verticalAlign']) || 'top',
          isLocked: this.isFrameLocked(params.id),
          text: params.text
        });
      }
    });

    return frame;
  }

  public isFrameLocked(frameId: string): boolean {
    return this.lockedFrameIds.has(frameId);
  }

  public setFrameLocked(frameId: string, locked: boolean): void {
    if (locked) {
      this.lockedFrameIds.add(frameId);
    } else {
      this.lockedFrameIds.delete(frameId);
    }
    const frame = this.innerContainer.querySelector<HTMLElement>(`.tok-interactive-frame[data-frame-id="${frameId}"]`);
    if (frame) {
      frame.dataset.frameLocked = String(locked);
      frame.classList.toggle('tok-frame-locked', locked);
      const flowId = (frame.dataset.flowId || 'gemara') as FlowId;
      this.updateFrameTagAndHandles(frame, frameId, this.flowTitle(flowId), flowId, locked);
    }
  }

  public toggleFrameLock(frameId: string): boolean {
    const next = !this.isFrameLocked(frameId);
    this.setFrameLocked(frameId, next);
    const rect = this.frameRects.get(frameId);
    this.callbacks.onSelectionModeChange('text-frame', {
      id: frameId,
      xMm: rect?.x || 10,
      yMm: rect?.y || 45,
      widthMm: rect?.w || 110,
      heightMm: rect?.h || 240,
      rotationDeg: 0,
      flowId: 'gemara',
      columns: 1,
      columnGapMm: 0,
      insetTopMm: 3,
      insetBottomMm: 3,
      insetRightMm: 4,
      insetLeftMm: 4,
      verticalAlign: 'top',
      text: '',
      isLocked: next
    });
    return next;
  }

  private updateFrameTagAndHandles(
    frame: HTMLElement,
    frameId: string,
    title: string,
    flowId: FlowId,
    isLocked: boolean
  ): void {
    frame.querySelectorAll('.tok-frame-tag, .tok-resize-handle').forEach((el) => el.remove());

    // Frame tag with drag ability and lock toggle button
    const tag = el('span', 'tok-frame-tag', { 'data-frame-tag-id': frameId });
    const tagTitle = el('span', undefined, undefined, title);
    tag.appendChild(tagTitle);

    const lockBtn = el('button', 'tok-frame-lock-btn', {
      type: 'button',
      title: isLocked ? 'שחרר נעילת תיבה (ניתן להזזה)' : 'נעל מיקום תיבה',
      'aria-label': isLocked ? 'שחרר נעילת תיבה' : 'נעל תיבה'
    });
    lockBtn.appendChild(icon(isLocked ? 'lock' : 'unlock', 12));
    lockBtn.addEventListener('click', (ev) => {
      ev.stopPropagation();
      ev.preventDefault();
      this.toggleFrameLock(frameId);
    });
    tag.appendChild(lockBtn);
    frame.appendChild(tag);

    if (!isLocked) {
      this.attachFrameDrag(frame, tag, frameId);

      // Corner handles
      const corners: [string, string, string][] = [
        ['top', 'left', 'nwse-resize'],
        ['top', 'right', 'nesw-resize'],
        ['bottom', 'left', 'nesw-resize'],
        ['bottom', 'right', 'nwse-resize']
      ];
      for (const [v, h, cursor] of corners) {
        const handle = el('div', 'tok-resize-handle');
        handle.style[v as 'top' | 'bottom'] = '-7px';
        handle.style[h as 'left' | 'right'] = '-7px';
        handle.style.cursor = cursor;
        this.attachHandleResize(handle, v, h, frame, frameId);
        frame.appendChild(handle);
      }
    }
  }

  private attachFrameDrag(frame: HTMLElement, handleEl: HTMLElement, frameId: string): void {
    handleEl.addEventListener('pointerdown', (e: PointerEvent) => {
      if (this.isFrameLocked(frameId)) return;
      if (e.button !== 0) return;
      e.preventDefault();
      e.stopPropagation();

      const sheet = frame.closest<HTMLElement>('.tok-page-sheet');
      if (!sheet) return;

      const z = this.zoomPercent / 100;
      const sheetRect = sheet.getBoundingClientRect();
      const frameRect = frame.getBoundingClientRect();
      const pxToPt = this.getSheetPxToPt(sheet, sheetRect, z);

      const initLeftPt = (frameRect.left - sheetRect.left) / z * pxToPt;
      const initTopPt = (frameRect.top - sheetRect.top) / z * pxToPt;
      const widthPt = frameRect.width / z * pxToPt;
      const heightPt = frameRect.height / z * pxToPt;

      frame.style.position = 'absolute';
      frame.style.left = `${initLeftPt.toFixed(1)}pt`;
      frame.style.top = `${initTopPt.toFixed(1)}pt`;
      frame.style.width = `${widthPt.toFixed(1)}pt`;
      frame.style.height = `${heightPt.toFixed(1)}pt`;
      frame.style.margin = '0';
      frame.style.zIndex = '15';

      const startX = e.clientX;
      const startY = e.clientY;
      let lastFrameData: TextFrameData | null = null;

      const buildFrameData = (leftPt: number, topPt: number): TextFrameData => {
        const round1 = (v: number) => Math.round(v * 10) / 10;
        const override = this.frameOverrides[frameId];
        return {
          id: frameId,
          xMm: round1(leftPt * PT_TO_MM),
          yMm: round1(topPt * PT_TO_MM),
          widthMm: round1(widthPt * PT_TO_MM),
          heightMm: round1(heightPt * PT_TO_MM),
          rotationDeg: override?.rotationDeg ?? 0,
          flowId: (frame.dataset.flowId || 'gemara') as TextFrameData['flowId'],
          columns: override?.columns ?? 1,
          columnGapMm: override?.columnGapMm ?? 0,
          insetTopMm: override?.insetTopMm ?? 3,
          insetBottomMm: override?.insetBottomMm ?? 3,
          insetRightMm: override?.insetRightMm ?? 4,
          insetLeftMm: override?.insetLeftMm ?? 4,
          verticalAlign: (frame.dataset.verticalAlign as TextFrameData['verticalAlign']) || 'top',
          nextFrameId: override?.nextFrameId,
          text: '',
          isLocked: false
        };
      };

      const onPointerMove = (ev: PointerEvent) => {
        const dxPt = (ev.clientX - startX) / z * pxToPt;
        const dyPt = (ev.clientY - startY) / z * pxToPt;
        const curLeftPt = Math.max(0, initLeftPt + dxPt);
        const curTopPt = Math.max(0, initTopPt + dyPt);

        frame.style.left = `${curLeftPt.toFixed(1)}pt`;
        frame.style.top = `${curTopPt.toFixed(1)}pt`;

        const rect = this.ensureFrameRect(frame, frameId, frame.dataset.flowId || 'gemara');
        rect.x = Math.round(curLeftPt);
        rect.y = Math.round(curTopPt);
        this.frameRects.set(frameId, rect);
        this.syncFrameElementRect(frame, rect);

        lastFrameData = buildFrameData(curLeftPt, curTopPt);
        this.callbacks.onSelectionModeChange('text-frame', lastFrameData);
        this.callbacks.onFrameGeometryChange?.(lastFrameData, false);
      };

      const onPointerUp = () => {
        window.removeEventListener('pointermove', onPointerMove);
        window.removeEventListener('pointerup', onPointerUp);
        frame.style.zIndex = '';
        if (lastFrameData) {
          this.frameOverrides[frameId] = { ...this.frameOverrides[frameId], ...lastFrameData };
          this.callbacks.onFrameGeometryChange?.(lastFrameData, true);
        }
      };

      window.addEventListener('pointermove', onPointerMove);
      window.addEventListener('pointerup', onPointerUp);
    });
  }

  private attachHandleResize(handle: HTMLElement, v: string, h: string, frame: HTMLElement, frameId: string): void {
    handle.addEventListener('pointerdown', (e: PointerEvent) => {
      if (this.isFrameLocked(frameId)) return;
      if (e.button !== 0) return;
      e.preventDefault();
      e.stopPropagation();

      const sheet = frame.closest<HTMLElement>('.tok-page-sheet');
      if (!sheet) return;

      const z = this.zoomPercent / 100;
      const sheetRect = sheet.getBoundingClientRect();
      const frameRect = frame.getBoundingClientRect();
      const pxToPt = this.getSheetPxToPt(sheet, sheetRect, z);

      const initLeftPt = (frameRect.left - sheetRect.left) / z * pxToPt;
      const initTopPt = (frameRect.top - sheetRect.top) / z * pxToPt;
      const initWPt = frameRect.width / z * pxToPt;
      const initHPt = frameRect.height / z * pxToPt;

      frame.style.position = 'absolute';
      frame.style.left = `${initLeftPt.toFixed(1)}pt`;
      frame.style.top = `${initTopPt.toFixed(1)}pt`;
      frame.style.width = `${initWPt.toFixed(1)}pt`;
      frame.style.height = `${initHPt.toFixed(1)}pt`;
      frame.style.margin = '0';
      frame.style.zIndex = '15';

      const startX = e.clientX;
      const startY = e.clientY;
      let lastFrameData: TextFrameData | null = null;

      const onPointerMove = (ev: PointerEvent) => {
        const dxPt = (ev.clientX - startX) / z * pxToPt;
        const dyPt = (ev.clientY - startY) / z * pxToPt;

        let curLeftPt = initLeftPt;
        let curTopPt = initTopPt;
        let curWPt = initWPt;
        let curHPt = initHPt;

        if (h === 'right') {
          curWPt = Math.max(30, initWPt + dxPt);
        } else {
          const potentialW = initWPt - dxPt;
          if (potentialW >= 30) {
            curWPt = potentialW;
            curLeftPt = initLeftPt + dxPt;
          }
        }

        if (v === 'bottom') {
          curHPt = Math.max(25, initHPt + dyPt);
        } else {
          const potentialH = initHPt - dyPt;
          if (potentialH >= 25) {
            curHPt = potentialH;
            curTopPt = initTopPt + dyPt;
          }
        }

        frame.style.left = `${curLeftPt.toFixed(1)}pt`;
        frame.style.top = `${curTopPt.toFixed(1)}pt`;
        frame.style.width = `${curWPt.toFixed(1)}pt`;
        frame.style.height = `${curHPt.toFixed(1)}pt`;

        const rect = this.ensureFrameRect(frame, frameId, frame.dataset.flowId || 'gemara');
        rect.x = Math.round(curLeftPt);
        rect.y = Math.round(curTopPt);
        rect.w = Math.round(curWPt);
        rect.h = Math.round(curHPt);
        rect.width = rect.w;
        rect.height = rect.h;
        this.frameRects.set(frameId, rect);
        this.syncFrameElementRect(frame, rect);

        const round1 = (val: number) => Math.round(val * 10) / 10;
        const override = this.frameOverrides[frameId];
        lastFrameData = {
          id: frameId,
          xMm: round1(curLeftPt * PT_TO_MM),
          yMm: round1(curTopPt * PT_TO_MM),
          widthMm: round1(curWPt * PT_TO_MM),
          heightMm: round1(curHPt * PT_TO_MM),
          rotationDeg: override?.rotationDeg ?? 0,
          flowId: (frame.dataset.flowId || 'gemara') as TextFrameData['flowId'],
          columns: override?.columns ?? 1,
          columnGapMm: override?.columnGapMm ?? 0,
          insetTopMm: override?.insetTopMm ?? 3,
          insetBottomMm: override?.insetBottomMm ?? 3,
          insetRightMm: override?.insetRightMm ?? 4,
          insetLeftMm: override?.insetLeftMm ?? 4,
          verticalAlign: (frame.dataset.verticalAlign as TextFrameData['verticalAlign']) || 'top',
          nextFrameId: override?.nextFrameId,
          text: '',
          isLocked: false
        };
        this.callbacks.onSelectionModeChange('text-frame', lastFrameData);
        this.callbacks.onFrameGeometryChange?.(lastFrameData, false);
      };

      const onPointerUp = () => {
        window.removeEventListener('pointermove', onPointerMove);
        window.removeEventListener('pointerup', onPointerUp);
        frame.style.zIndex = '';
        if (lastFrameData) {
          this.frameOverrides[frameId] = { ...this.frameOverrides[frameId], ...lastFrameData };
          this.callbacks.onFrameGeometryChange?.(lastFrameData, true);
        }
      };

      window.addEventListener('pointermove', onPointerMove);
      window.addEventListener('pointerup', onPointerUp);
    });
  }

  private selectFrame(frame: HTMLElement, params: FrameParams, additive = false): void {
    if (additive) {
      if (this.selectedFrameIds.has(params.id)) {
        this.selectedFrameIds.delete(params.id);
        frame.classList.remove('tok-selected');
        frame.querySelectorAll('.tok-resize-handle, .tok-frame-tag').forEach((h) => h.remove());
        const remaining = Array.from(this.selectedFrameIds);
        this.selectedFrameId = remaining[remaining.length - 1] || null;
        return;
      }
    } else {
      this.clearFrameSelection();
    }
    this.selectedFrameId = params.id;
    this.selectedFrameIds.add(params.id);
    frame.classList.add('tok-selected');
    if (!frame.querySelector('.tok-frame-tag')) {
      frame.appendChild(el('span', 'tok-frame-tag', { 'aria-hidden': 'true' }, params.title));
    }

    // Corner handles
    const corners: [string, string, string][] = [
      ['top', 'left', 'nwse-resize'],
      ['top', 'right', 'nesw-resize'],
      ['bottom', 'left', 'nesw-resize'],
      ['bottom', 'right', 'nwse-resize']
    ];
    for (const [v, h, cursor] of corners) {
      const handle = el('div', 'tok-resize-handle');
      handle.style[v as 'top' | 'bottom'] = '-7px';
      handle.style[h as 'left' | 'right'] = '-7px';
      handle.style.cursor = cursor;
      frame.appendChild(handle);
    }
  }

  private clearFrameSelection(): void {
    this.innerContainer.querySelectorAll<HTMLElement>('.tok-interactive-frame.tok-selected').forEach((f) => {
      f.classList.remove('tok-selected');
      f.querySelectorAll('.tok-resize-handle, .tok-frame-tag').forEach((h) => h.remove());
    });
    this.selectedFrameId = null;
    this.selectedFrameIds.clear();
  }

  public getSelectedFrameIds(): string[] {
    return Array.from(this.selectedFrameIds);
  }

  public selectFramesByIds(frameIds: string[]): void {
    this.clearFrameSelection();
    for (const id of frameIds) {
      const frame = this.innerContainer.querySelector<HTMLElement>(`.tok-interactive-frame[data-frame-id="${id}"]`);
      if (frame) {
        const flowId = (frame.dataset.flowId || 'gemara') as FlowId;
        this.selectFrame(
          frame,
          { id, title: this.flowTitle(flowId), flowId, className: '', text: '' },
          true
        );
      } else {
        this.selectedFrameIds.add(id);
        this.selectedFrameId = id;
      }
    }
    if (this.selectedFrameIds.size > 1) {
      this.callbacks.onSelectionModeChange('multi');
    }
  }

  public alignSelectedFrames(alignType: FrameAlignType | string): { before: FrameRect[]; after: FrameRect[] } {
    let targetFrames: HTMLElement[] = [];
    if (this.selectedFrameIds.size >= 2) {
      for (const id of this.selectedFrameIds) {
        const f = this.innerContainer.querySelector<HTMLElement>(`.tok-interactive-frame[data-frame-id="${id}"]`);
        if (f) targetFrames.push(f);
      }
    }
    if (targetFrames.length < 2) {
      const activeSheet = this.innerContainer.querySelector<HTMLElement>(`.tok-page-sheet[data-page-index="${this.activePageIndex}"]`);
      if (activeSheet) {
        targetFrames = Array.from(activeSheet.querySelectorAll<HTMLElement>('.tok-interactive-frame')).filter((f) => {
          const lid = f.dataset.layerId || this.flowToLayerId(f.dataset.flowId || 'gemara');
          return this.isLayerVisible(lid) && !this.isLayerLocked(lid);
        });
      }
    }
    if (targetFrames.length < 2) {
      targetFrames = Array.from(this.innerContainer.querySelectorAll<HTMLElement>('.tok-interactive-frame')).filter((f) => {
        const lid = f.dataset.layerId || this.flowToLayerId(f.dataset.flowId || 'gemara');
        return this.isLayerVisible(lid) && !this.isLayerLocked(lid);
      });
    }

    const before: FrameRect[] = targetFrames.map((f, idx) => {
      const flowId = f.dataset.flowId || 'gemara';
      const id = f.dataset.frameId || `frame-${this.activePageIndex}-${flowId}-${idx}`;
      f.dataset.frameId = id;
      const rect = this.ensureFrameRect(f, id, flowId);
      return { ...rect };
    });

    const after = alignFrames(before, alignType);
    this.applyFrameRects(after);
    return { before, after };
  }

  public applyFrameRects(rects: FrameRect[]): void {
    for (const r of rects) {
      const w = r.w ?? r.width ?? 110;
      const h = r.h ?? r.height ?? 240;
      const normalized: FrameRect = { ...r, w, h, width: w, height: h };
      this.frameRects.set(r.id, normalized);
      const frame = this.innerContainer.querySelector<HTMLElement>(`.tok-interactive-frame[data-frame-id="${r.id}"]`);
      if (frame) {
        this.syncFrameElementRect(frame, normalized);
        frame.style.left = `${r.x}pt`;
        frame.style.top = `${r.y}pt`;
        frame.style.width = `${w}pt`;
        frame.style.height = `${h}pt`;
      }
    }
  }

  public applyFrameGeometry(geometry: Partial<TextFrameData>): void {
    const targetId = geometry.id || this.selectedFrameId;
    let frame: HTMLElement | null = null;
    if (targetId) {
      frame = this.innerContainer.querySelector<HTMLElement>(`.tok-interactive-frame[data-frame-id="${targetId}"]`);
    }
    if (!frame) {
      const activeSheet = this.innerContainer.querySelector<HTMLElement>(`.tok-page-sheet[data-page-index="${this.activePageIndex}"]`);
      frame = activeSheet?.querySelector<HTMLElement>('.tok-interactive-frame') || null;
    }
    if (!frame) return;

    if (geometry.isLocked !== undefined && targetId) {
      this.setFrameLocked(targetId, geometry.isLocked);
    }

    const frameId = frame.dataset.frameId || targetId || `frame-main-${this.activePageIndex}`;
    const flowId = frame.dataset.flowId || 'gemara';
    const rect = { ...this.ensureFrameRect(frame, frameId, flowId) };

    if (typeof geometry.xMm === 'number') {
      const xPt = geometry.xMm * MM_TO_PT;
      rect.x = Math.round(xPt);
      frame.style.left = `${xPt.toFixed(1)}pt`;
    }
    if (typeof geometry.yMm === 'number') {
      const yPt = geometry.yMm * MM_TO_PT;
      rect.y = Math.round(yPt);
      frame.style.top = `${yPt.toFixed(1)}pt`;
    }
    if (typeof geometry.widthMm === 'number') {
      const wPt = geometry.widthMm * MM_TO_PT;
      rect.w = Math.round(wPt);
      rect.width = rect.w;
      frame.style.width = `${wPt.toFixed(1)}pt`;
    }
    if (typeof geometry.heightMm === 'number') {
      const hPt = geometry.heightMm * MM_TO_PT;
      rect.h = Math.round(hPt);
      rect.height = rect.h;
      frame.style.height = `${hPt.toFixed(1)}pt`;
    }
    if (typeof geometry.rotationDeg === 'number') {
      frame.style.transform = geometry.rotationDeg ? `rotate(${geometry.rotationDeg}deg)` : '';
    }
    this.frameRects.set(frameId, rect);
    this.syncFrameElementRect(frame, rect);

    const textEl = frame.querySelector<HTMLElement>('.tok-frame-text') || frame;
    if (typeof geometry.columns === 'number' && geometry.columns >= 1) {
      textEl.style.columnCount = String(geometry.columns);
    }
    if (typeof geometry.columnGapMm === 'number' && geometry.columnGapMm >= 0) {
      textEl.style.columnGap = `${geometry.columnGapMm}mm`;
    }
    if (geometry.isLShaped && geometry.polygonVertices && geometry.polygonVertices.length >= 3) {
      const polyPoints = geometry.polygonVertices
        .map((v) => `${(v.xMm * MM_TO_PT).toFixed(1)}pt ${(v.yMm * MM_TO_PT).toFixed(1)}pt`)
        .join(', ');
      frame.style.clipPath = `polygon(${polyPoints})`;
    } else if (geometry.isLShaped === false) {
      frame.style.clipPath = '';
    }
    if (typeof geometry.insetTopMm === 'number') textEl.style.paddingTop = `${geometry.insetTopMm}mm`;
    if (typeof geometry.insetBottomMm === 'number') textEl.style.paddingBottom = `${geometry.insetBottomMm}mm`;
    if (typeof geometry.insetRightMm === 'number') textEl.style.paddingRight = `${geometry.insetRightMm}mm`;
    if (typeof geometry.insetLeftMm === 'number') textEl.style.paddingLeft = `${geometry.insetLeftMm}mm`;

    if (geometry.verticalAlign) {
      frame.dataset.verticalAlign = geometry.verticalAlign;
      const justifyMap: Record<TextFrameData['verticalAlign'], string> = {
        top: 'flex-start',
        center: 'center',
        bottom: 'flex-end',
        justify: 'space-between'
      };
      const justify = justifyMap[geometry.verticalAlign] || 'flex-start';
      frame.style.display = 'flex';
      frame.style.flexDirection = 'column';
      frame.style.justifyContent = justify;
      textEl.style.display = 'flex';
      textEl.style.flexDirection = 'column';
      textEl.style.justifyContent = justify;
      textEl.style.flex = '1';
    }
  }

  public setLayerVisibility(layerId: string, visible: boolean): void {
    this.layerVisibility[layerId] = visible;
    if (!visible) {
      this.innerContainer.querySelectorAll<HTMLElement>(`.tok-interactive-frame[data-layer-id="${layerId}"].tok-selected`).forEach((f) => {
        const fid = f.dataset.frameId;
        if (fid) this.selectedFrameIds.delete(fid);
        f.classList.remove('tok-selected');
        f.querySelectorAll('.tok-resize-handle, .tok-frame-tag').forEach((h) => h.remove());
      });
    }
    this.applyLayerStates();
  }

  public setLayerLocked(layerId: string, locked: boolean): void {
    this.layerLocks[layerId] = locked;
    if (locked) {
      this.innerContainer.querySelectorAll<HTMLElement>(`.tok-interactive-frame[data-layer-id="${layerId}"].tok-selected`).forEach((f) => {
        const fid = f.dataset.frameId;
        if (fid) this.selectedFrameIds.delete(fid);
        f.classList.remove('tok-selected');
        f.querySelectorAll('.tok-resize-handle, .tok-frame-tag').forEach((h) => h.remove());
      });
    }
    this.applyLayerStates();
  }

  public isLayerVisible(layerId: string): boolean {
    return this.layerVisibility[layerId] !== false;
  }

  public isLayerLocked(layerId: string): boolean {
    return Boolean(this.layerLocks[layerId]);
  }

  private applyLayerStates(): void {
    this.innerContainer.querySelectorAll<HTMLElement>('[data-layer-id]').forEach((elem) => {
      const lid = elem.dataset.layerId || '';
      const visible = this.isLayerVisible(lid);
      const locked = this.isLayerLocked(lid);
      elem.classList.toggle('tok-layer-hidden', !visible);
      elem.classList.toggle('tok-layer-locked', locked);
      elem.style.display = visible ? '' : 'none';
      if (elem.classList.contains('tok-interactive-frame')) {
        elem.style.pointerEvents = locked ? 'none' : '';
        elem.setAttribute('aria-disabled', String(locked));
      }
    });
  }

  private updateGuides(): void {
    this.innerContainer.querySelectorAll<HTMLElement>('.tok-guide-margin-rect').forEach((g) => {
      g.style.display = this.showMargins ? 'block' : 'none';
      const sheet = g.closest<HTMLElement>('.tok-page-sheet');
      if (sheet) {
        const pageIndex = parseInt(sheet.dataset.pageIndex || '0', 10);
        this.applyMarginGuideStyles(g, pageIndex);
      }
    });

    const stepPx = (this.baselineGridPt * 96) / 72;
    const offsetPx = (this.baselineOffsetPt * 96) / 72;
    const line = 'var(--tok-guide-baseline)';
    this.innerContainer.querySelectorAll<HTMLElement>('.tok-guide-baseline').forEach((g) => {
      g.style.display = this.showBaseline ? 'block' : 'none';
      if (!this.showBaseline) return;

      const sheet = g.closest<HTMLElement>('.tok-page-sheet');
      // With engine lines on the page, draw one rule per real line (exact alignment with the text).
      if (drawLineGuides(g, sheet, line)) {
        g.style.inset = '0';
        g.style.backgroundImage = 'none';
        return;
      }
      // Blank page: show a plain fixed grid inside the margins.
      const pageIndex = sheet ? parseInt(sheet.dataset.pageIndex || '0', 10) : 0;
      this.applyMarginGuideStyles(g, pageIndex);
      if (offsetPx > 0) {
        g.style.top = `${Math.max(0, offsetPx)}px`;
      }
      g.style.backgroundImage =
        `repeating-linear-gradient(to bottom, ${line} 0, ${line} 1px, transparent 1px, transparent ${stepPx}px)`;
    });
  }

  /** Index (PageDescriptor.pageIndex) of the page sheet closest to the viewport's vertical center using O(log N) binary search over spread rows. */
  private findCenteredPage(): number | null {
    const rows = this.innerContainer.children;
    if (rows.length === 0) return null;
    const z = this.zoomPercent / 100;
    const targetY = (this.scroller.scrollTop + this.scroller.clientHeight / 2) / (z || 1);

    // Binary search spread rows by offsetTop/offsetHeight (avoids O(N) getBoundingClientRect)
    let lo = 0;
    let hi = rows.length - 1;
    let bestRowIdx = 0;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      const row = rows[mid] as HTMLElement;
      const top = row.offsetTop;
      const bottom = top + row.offsetHeight;
      bestRowIdx = mid;
      if (targetY < top) {
        hi = mid - 1;
      } else if (targetY > bottom) {
        lo = mid + 1;
      } else {
        break;
      }
    }

    const row = rows[bestRowIdx] as HTMLElement;
    const sheets = row?.querySelectorAll<HTMLElement>('.tok-page-sheet[data-page-index]');
    if (!sheets || sheets.length === 0) return null;
    let best: number | null = null;
    sheets.forEach((sheet) => {
      const idx = parseInt(sheet.dataset.pageIndex as string, 10);
      if (best === null || idx === this.activePageIndex) {
        best = idx;
      }
    });
    return best;
  }

  private bindEvents(): void {
    // Canvas background click clears selection.
    this.scroller.addEventListener('click', (e) => {
      if (e.target === this.scroller || e.target === this.innerContainer || e.target === this.zoomBox) {
        this.clearFrameSelection();
        this.callbacks.onSelectionModeChange('zero');
        this.callbacks.onDismissActionHud();
      }
    });

    let lastSwipeTime = 0;

    // Trackpad gestures & mouse wheel:
    // 1. Two-finger pinch-to-zoom (wheel with e.ctrlKey)
    // 2. Two-finger horizontal swipe for page turning (when cursor is on pages, not on toolbars)
    this.scroller.addEventListener('wheel', (e: WheelEvent) => {
      if (e.ctrlKey) {
        e.preventDefault();
        let delta = 0;
        if (Math.abs(e.deltaY) < 25) {
          delta = e.deltaY < 0 ? 3 : -3;
        } else {
          delta = e.deltaY < 0 ? 10 : -10;
        }
        this.applyUserZoom(this.zoomPercent + delta);
        return;
      }

      // Trackpad two-finger swipe: only if cursor is over pages/canvas area and not on interactive bars
      const target = e.target as HTMLElement | null;
      const isOverPages = target && (target.closest('.tok-page-sheet') || target.closest('.tok-canvas-container'));
      if (isOverPages && Math.abs(e.deltaX) > 35 && Math.abs(e.deltaX) > Math.abs(e.deltaY) * 1.4) {
        const now = Date.now();
        if (now - lastSwipeTime > 350) {
          lastSwipeTime = now;
          const isRtl = i18n.getDirection() === 'rtl';
          const goNext = isRtl ? e.deltaX > 0 : e.deltaX < 0;
          if (goNext && this.activePageIndex + 1 < this.pages.length) {
            e.preventDefault();
            this.scrollToPage(this.activePageIndex + 1);
          } else if (!goNext && this.activePageIndex > 0) {
            e.preventDefault();
            this.scrollToPage(this.activePageIndex - 1);
          }
        }
      }
    }, { passive: false });

    // Report the page under the viewport center so the status bar and page list follow scrolling.
    this.scroller.addEventListener('scroll', () => {
      if (this.programmaticScroll) {
        this.armScrollSettle();
        return;
      }
      if (this.scrollRaf) return;
      this.scrollRaf = requestAnimationFrame(() => {
        this.scrollRaf = 0;
        const page = this.findCenteredPage();
        if (page === null || page === this.lastReportedPage) return;
        this.lastReportedPage = page;
        this.activePageIndex = page;
        this.syncActiveVirtualWindow();
        this.callbacks.onPageChange(page);
      });
    }, { passive: true });
  }

  /**
   * Opens an inline editing overlay directly inside a frame on the page.
   * Returns the mount container for the inline StoryEditor.
   */
  public startInlineEdit(frameEl: HTMLElement, flowId: string): HTMLElement | null {
    this.stopInlineEdit();
    if (!frameEl || !frameEl.isConnected) return null;
    const canonicalFlow = (flowId === 'main' || flowId === 'primary') ? 'gemara' : flowId;

    // Match the base typography of the frame so editing on the page feels seamless.
    const firstLine = frameEl.querySelector<HTMLElement>('.tok-line-box, p');
    const computed = window.getComputedStyle(firstLine || frameEl);

    const overlay = el('div', 'tok-inline-frame-editor', {
      'data-inline-flow-id': canonicalFlow
    });
    if (computed.fontFamily) overlay.style.fontFamily = computed.fontFamily;
    if (computed.fontSize) overlay.style.fontSize = computed.fontSize;
    if (computed.lineHeight && computed.lineHeight !== 'normal') {
      overlay.style.lineHeight = computed.lineHeight;
    }

    // Keep pointer, wheel, and keyboard events inside the inline editor from triggering
    // frame drag, canvas pan, or double-click handlers.
    for (const evt of ['click', 'dblclick', 'mousedown', 'pointerdown'] as const) {
      overlay.addEventListener(evt, (e) => e.stopPropagation());
    }

    frameEl.classList.add('tok-frame-editing');
    frameEl.appendChild(overlay);
    this.activeInlineEditEl = overlay;
    this.activeInlineEditFrame = frameEl;
    return overlay;
  }

  /** Closes the active inline frame editor overlay, if any. */
  public stopInlineEdit(): void {
    if (this.activeInlineEditEl) {
      this.activeInlineEditEl.remove();
      this.activeInlineEditEl = null;
    }
    if (this.activeInlineEditFrame) {
      this.activeInlineEditFrame.classList.remove('tok-frame-editing');
      this.activeInlineEditFrame = null;
    }
  }

  /** Whether an inline frame editor is currently active on the canvas. */
  public isInlineEditing(): boolean {
    return this.activeInlineEditEl !== null && this.activeInlineEditEl.isConnected;
  }

  private flowTitle(flowId: string): string {
    const canonical = (flowId === 'main' || flowId === 'primary') ? 'gemara' : flowId;
    switch (canonical) {
      case 'gemara':
        return 'טקסט ראשי';
      case 'rashi':
        return 'רש"י';
      case 'tosafot':
        return 'תוספות';
      case 'notes':
        return 'הערות ומסורת';
      default:
        return flowId;
    }
  }
}

