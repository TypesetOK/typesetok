import { MultiFlowItem, StyleToken, PageThumbnailItem } from '../types';
import { t, tf, i18n } from '../i18n';
import { IconName } from '../icons';
import { el, icon, iconButton, button } from '../ui';
import { groupIntoSpreads, isRectoPage, isRightHandPage } from './SpreadCanvas';
import { FONT_WEIGHT_BOLD, FONT_WEIGHT_REGULAR } from '../fonts';
import { showContextMenu } from './ContextMenu';

export interface OutlineHeadingItem {
  id: string;
  title: string;
  numberLabel?: string;
  depth: number;
  targetParagraphId?: string;
}

export interface StructureBarCallbacks {
  onSelectPage: (pageIndex: number) => void;
  onAddPage: () => void;
  onInsertBlankPageBefore?: (pageIndex: number) => void;
  onInsertBlankPageAfter?: (pageIndex: number) => void;
  onDuplicatePage?: (pageIndex: number) => void;
  onMovePage?: (pageIndex: number, direction: 'up' | 'down') => void;
  onDeletePage?: (pageIndex: number) => void;
  onSelectFlow: (flowId: string) => void;
  onAddFlow?: () => void;
  onSelectStyle: (styleId: string) => void;
  onEditStyle?: (style: StyleToken) => void;
  onCreateStyle?: () => void;
  onApplyStyleToFlow?: (styleId: string, flowId: string) => void;
  onToggleLayer: (layerId: string, visible: boolean) => void;
  onLockLayer?: (layerId: string, locked: boolean) => void;
  onChangeTemplate?: () => void;
  onOpenSettings?: () => void;
  onOpenAbout?: () => void;
  /** The side panel was opened or closed from the rail. */
  onPanelToggle?: (open: boolean) => void;
  onActiveTabChange?: (tab: TabId, open: boolean) => void;
  onSelectHeading?: (item: OutlineHeadingItem) => void;
  onInsertHeading?: () => void;
  onDeleteHeading?: (nodeId: string) => void;
  onReorderHeading?: (nodeId: string, newIndex: number) => void;
  onRecalculateHeadings?: () => void;
}

type TabId = 'pages' | 'flows' | 'styles' | 'outline' | 'layers';

/** Mini drawing of a page sheet with header rule and text frame boundaries. */
function pageThumbDrawing(_rightHandPage: boolean): string {
  return `
    <i class="tr" style="top:5px;left:5px;right:5px;height:1px;opacity:0.6"></i>
    <div style="position:absolute;top:10px;bottom:6px;left:6px;right:6px;border:1px dashed var(--tok-border-strong);border-radius:2px;opacity:0.4;"></div>`;
}

const THUMB_PT_TO_PX = 96 / 72;
/** Width of the thumbnail content box (the 50px thumb minus its 1px borders). */
const THUMB_INNER_WIDTH_PX = 48;

/** Height of a thumbnail that keeps the real page proportions. */
function thumbHeightPx(p: PageThumbnailItem): number | null {
  if (!p.widthPt || !p.heightPt) return null;
  return Math.round((THUMB_INNER_WIDTH_PX + 2) * (p.heightPt / p.widthPt));
}

/** Replaces the generic drawing with the page itself, scaled down. Static: no ids, no frames, no pointer events. */
function mountPageMiniature(thumb: HTMLElement, p: PageThumbnailItem): void {
  const html = p.htmlContent;
  const widthPt = p.widthPt || 482;
  const heightPt = p.heightPt || 680;
  if (!html || !html.trim()) {
    // Blank or empty page: clear the generic wireframe so the thumbnail reflects an actual blank page.
    thumb.textContent = '';
    return;
  }
  const engine = html.includes('tok-page-layout-rust');
  const mini = el('div', 'tok-thumb-mini', { 'aria-hidden': 'true' });
  mini.style.width = `${widthPt}pt`;
  mini.style.height = `${heightPt}pt`;
  mini.style.transform = `scale(${THUMB_INNER_WIDTH_PX / (widthPt * THUMB_PT_TO_PX)})`;
  const sheet = el('div', engine ? 'tok-page-sheet tok-page-engine-layout' : 'tok-page-sheet');
  sheet.style.width = `${widthPt}pt`;
  sheet.style.height = `${heightPt}pt`;
  if (engine) sheet.style.padding = '0';
  const content = el('div', 'tok-page-content', {
    style: engine ? 'position:absolute;inset:0;overflow:hidden;' : 'flex:1;min-height:0;overflow:hidden;'
  });
  content.innerHTML = html;
  // The canvas owns these identifiers; a second copy in the DOM must not be found by its lookups.
  content.querySelectorAll<HTMLElement>('[id],[data-para-id],[data-frame-id],.tok-interactive-frame').forEach((n) => {
    n.removeAttribute('id');
    n.removeAttribute('data-para-id');
    n.removeAttribute('data-frame-id');
    n.classList.remove('tok-interactive-frame');
  });
  sheet.appendChild(content);
  mini.appendChild(sheet);
  thumb.textContent = '';
  thumb.appendChild(mini);
}

/**
 * Leading side of the workbench: an icon rail (pages, flows, styles, layers, settings,
 * about) and the panel it controls. Clicking the active rail item hides the panel.
 */
export class StructureBar {
  public element: HTMLElement;
  private callbacks: StructureBarCallbacks;
  private activeTab: TabId = 'pages';
  private panelOpen = true;
  private activePageIndex = 0;
  private activeFlowId = 'gemara';
  private outlineHeadings: OutlineHeadingItem[] = [];
  private activeStyleId: string | null = null;
  private pages: PageThumbnailItem[] = [];
  /** Miniatures are drawn only for thumbnails that scroll into view (books can have hundreds of pages). */
  private thumbObserver: IntersectionObserver | null = null;
  private pendingMiniatures = new Map<Element, () => void>();
  private rail!: HTMLElement;
  private panel!: HTMLElement;

  private flows: MultiFlowItem[] = [
    { id: 'gemara', name: 'גמרא (ראשי)', color: '#1E4A9E', role: 'מרכז העמוד', wordCount: 0, isActive: true },
    { id: 'rashi', name: 'רש"י', color: '#B45309', role: 'פירוש פנימי', wordCount: 0, isActive: false },
    { id: 'tosafot', name: 'תוספות', color: '#15803D', role: 'פירוש חיצוני', wordCount: 0, isActive: false },
    { id: 'notes', name: 'הערות שוליים', color: '#7C3AED', role: 'תחתית העמוד', wordCount: 0, isActive: false }
  ];

  private styles: StyleToken[] = [
    { id: 'style-gemara-heading', name: 'כותרת פרק', fontFamily: 'Frank Ruhl Libre', fontSizePt: 20, fontWeight: FONT_WEIGHT_BOLD, flowId: 'gemara', lineHeightPt: 26, spaceBeforePt: 10, spaceAfterPt: 6, alignment: 'Center', keepWithNext: true },
    { id: 'style-gemara-main', name: 'גמרא ראשי', fontFamily: 'Frank Ruhl Libre', fontSizePt: 13.5, fontWeight: FONT_WEIGHT_BOLD, flowId: 'gemara', lineHeightPt: 20.9, spaceBeforePt: 0, spaceAfterPt: 2, alignment: 'Justified' },
    { id: 'style-rashi-body', name: 'רש"י רציף', fontFamily: 'Noto Rashi Hebrew', fontSizePt: 10.5, fontWeight: FONT_WEIGHT_REGULAR, flowId: 'rashi', lineHeightPt: 15.5, spaceBeforePt: 0, spaceAfterPt: 2, alignment: 'Justified' },
    { id: 'style-dibur-hamatchil', name: 'דיבור המתחיל', fontFamily: 'Frank Ruhl Libre', fontSizePt: 12, fontWeight: FONT_WEIGHT_BOLD, flowId: 'rashi', lineHeightPt: 17, spaceBeforePt: 2, spaceAfterPt: 2, alignment: 'Justified' },
    { id: 'style-tosafot-body', name: 'תוספות רציף', fontFamily: 'Noto Rashi Hebrew', fontSizePt: 10.5, fontWeight: FONT_WEIGHT_REGULAR, flowId: 'tosafot', lineHeightPt: 15.5, spaceBeforePt: 0, spaceAfterPt: 2, alignment: 'Justified' },
    { id: 'style-footnotes', name: 'הערות שוליים', fontFamily: 'Frank Ruhl Libre', fontSizePt: 9, fontWeight: FONT_WEIGHT_REGULAR, flowId: 'notes', lineHeightPt: 12.6, spaceBeforePt: 0, spaceAfterPt: 1.5, alignment: 'Justified' },
    { id: 'normal', name: 'גוף הטקסט רגיל', fontFamily: 'Frank Ruhl Libre', fontSizePt: 11, fontWeight: FONT_WEIGHT_REGULAR, flowId: '', lineHeightPt: 14.5, spaceBeforePt: 0, spaceAfterPt: 2, alignment: 'Justified' },
    { id: 'default-body', name: 'גוף הטקסט', fontFamily: 'Frank Ruhl Libre', fontSizePt: 11, fontWeight: FONT_WEIGHT_REGULAR, flowId: '', lineHeightPt: 14.5, spaceBeforePt: 0, spaceAfterPt: 2, alignment: 'Justified' }
  ];

  /** `lockable: false` hides the lock: that layer holds nothing the user could move yet. */
  private layers: { id: string; name: string; hint: string; visible: boolean; locked: boolean; lockable?: boolean }[] = [
    { id: 'text-main', name: 'שכבת טקסט ראשי', hint: 'מסגרת הטקסט הראשי בעמוד', visible: true, locked: false },
    { id: 'text-commentary', name: 'שכבת פירושים', hint: 'מסגרות הפירושים וההערות', visible: true, locked: false },
    { id: 'decorations', name: 'עיטורים ומסגרות', hint: 'עיטורי העמוד, כותרות ומספור', visible: true, locked: false, lockable: false },
    { id: 'guides', name: 'קווי עזר ושוליים', hint: 'מלבן השוליים ורשת השורות (מוצגים רק כשהם מופעלים בתפריט התצוגה)', visible: true, locked: false, lockable: false }
  ];

  constructor(callbacks: StructureBarCallbacks) {
    this.callbacks = callbacks;
    this.element = el('div', 'tok-structure');
    this.element.style.display = 'flex';
    this.element.style.flex = 'none';
    this.element.style.height = '100%';
    this.element.style.maxHeight = '100%';
    this.element.style.minHeight = '0';
    this.element.style.alignSelf = 'stretch';
    this.element.style.overflow = 'hidden';
    this.element.dir = i18n.getDirection();

    i18n.onChange(() => {
      this.element.dir = i18n.getDirection();
      this.render();
    });

    this.render();
  }

  public getActiveTab(): TabId {
    return this.activeTab;
  }

  public setPages(pages: PageThumbnailItem[], activeIndex = 0): void {
    const samePages =
      this.pages.length === pages.length &&
      this.pages.every((prev, i) => {
        const next = pages[i];
        return (
          prev.pageIndex === next.pageIndex &&
          prev.gematria === next.gematria &&
          prev.widthPt === next.widthPt &&
          prev.heightPt === next.heightPt &&
          prev.htmlContent === next.htmlContent
        );
      });
    this.pages = pages;
    this.activePageIndex = activeIndex;
    if (this.activeTab === 'pages') {
      if (samePages) {
        this.highlightActivePage();
      } else {
        this.renderPanel();
      }
    }
  }

  public setActivePage(pageIndex: number): void {
    this.activePageIndex = pageIndex;
    if (this.activeTab === 'pages') this.highlightActivePage();
  }

  /** Mirrors the flow chosen elsewhere (e.g. the story editor's flow chip). */
  public setActiveFlow(flowId: string): void {
    this.activeFlowId = flowId;
    this.flows.forEach((f) => (f.isActive = f.id === flowId));
    if (this.activeTab === 'flows') this.renderPanel();
  }

  public updateFlowWordCounts(counts: Record<string, number>): void {
    for (const f of this.flows) {
      if (typeof counts[f.id] === 'number') {
        f.wordCount = counts[f.id];
      }
    }
    if (this.activeTab === 'flows') this.renderPanel();
  }

  public getVisibleStyles(): StyleToken[] {
    const activeFlowIds = new Set<string>(this.flows.map((f) => f.id));
    return this.styles.filter((s) => !s.flowId || activeFlowIds.has(s.flowId));
  }

  public addStyle(style: StyleToken): void {
    const idx = this.styles.findIndex((s) => s.id === style.id);
    if (idx >= 0) {
      this.styles[idx] = { ...style };
    } else {
      this.styles.push({ ...style });
    }
    if (this.activeTab === 'styles') this.renderPanel();
  }

  public updateStyle(style: StyleToken): void {
    this.addStyle(style);
  }

  public removeStyle(styleId: string): void {
    this.styles = this.styles.filter((s) => s.id !== styleId);
    if (this.activeTab === 'styles') this.renderPanel();
  }

  public getStyles(): StyleToken[] {
    return this.styles.map((s) => ({ ...s }));
  }

  public setStyles(styles: StyleToken[]): void {
    if (!styles || styles.length === 0) return;
    for (const s of styles) {
      const idx = this.styles.findIndex((existing) => existing.id === s.id);
      if (idx >= 0) {
        this.styles[idx] = { ...this.styles[idx], ...s };
      } else {
        this.styles.push({ ...s });
      }
    }
    if (this.activeTab === 'styles') this.renderPanel();
  }

  public setActiveStyleId(styleId?: string | null): void {
    const next = styleId || null;
    if (this.activeStyleId === next) return;
    this.activeStyleId = next;
    if (this.activeTab === 'styles') this.renderPanel();
  }

  public addFlow(flow: MultiFlowItem): void {
    if (!this.flows.some((f) => f.id === flow.id)) {
      this.flows.push({ ...flow });
      this.setActiveFlow(flow.id);
      if (this.activeTab === 'flows') this.renderPanel();
    }
  }

  public setFlows(flows: MultiFlowItem[]): void {
    this.flows = flows.map((f) => ({ ...f }));
    if (!this.flows.some((f) => f.id === this.activeFlowId)) {
      this.activeFlowId = this.flows[0]?.id || 'gemara';
    }
    this.flows.forEach((f) => (f.isActive = f.id === this.activeFlowId));
    if (this.activeTab === 'flows') this.renderPanel();
  }

  public getFlows(): MultiFlowItem[] {
    return this.flows.map((f) => ({ ...f }));
  }

  public getLayers(): { id: string; name: string; visible: boolean; locked: boolean }[] {
    return this.layers.map((l) => ({ ...l }));
  }

  public setLayerVisibility(layerId: string, visible: boolean): void {
    const layer = this.layers.find((l) => l.id === layerId);
    if (!layer) return;
    layer.visible = visible;
    if (this.activeTab === 'layers') this.renderPanel();
  }

  public setOutlineHeadings(items: OutlineHeadingItem[]): void {
    this.outlineHeadings = items;
    if (this.activeTab === 'outline') this.renderPanel();
  }

  public setLayerLocked(layerId: string, locked: boolean): void {
    const layer = this.layers.find((l) => l.id === layerId);
    if (!layer) return;
    layer.locked = locked;
    if (this.activeTab === 'layers') this.renderPanel();
  }

  /** Opens/closes the side panel (the rail always stays). */
  public setPanelOpen(open: boolean): void {
    this.panelOpen = open;
    this.panel.hidden = !open;
    this.updateRail();
  }

  public isPanelOpen(): boolean {
    return this.panelOpen;
  }

  /** Opens the panel on a given tab. */
  public showTab(tab: TabId): void {
    this.activeTab = tab;
    this.setPanelOpen(true);
    this.renderPanel();
  }

  private render(): void {
    this.element.innerHTML = '';

    // ---- Rail ----
    this.rail = el('nav', 'tok-rail', { 'aria-label': t('railLabel') });
    const tabs: { id: TabId; label: string; icon: IconName }[] = [
      { id: 'pages', label: t('sidebarPages'), icon: 'pages' },
      { id: 'flows', label: t('sidebarFlows'), icon: 'flows' },
      { id: 'styles', label: t('sidebarStyles'), icon: 'typography' },
      { id: 'outline', label: i18n.getLanguage() === 'he' ? 'כותרות' : 'Outline', icon: 'list' },
      { id: 'layers', label: t('sidebarLayers'), icon: 'layers' }
    ];
    for (const tab of tabs) {
      const b = el('button', 'tok-rail-btn', { type: 'button', 'data-tab': tab.id, 'aria-controls': 'tok-side-panel' });
      b.appendChild(icon(tab.icon, 20));
      b.appendChild(el('span', undefined, undefined, tab.label));
      b.addEventListener('click', () => {
        if (this.activeTab === tab.id && this.panelOpen) {
          this.setPanelOpen(false);
          this.callbacks.onPanelToggle?.(false);
          this.callbacks.onActiveTabChange?.(this.activeTab, false);
          return;
        }
        const wasOpen = this.panelOpen;
        this.activeTab = tab.id;
        this.setPanelOpen(true);
        this.renderPanel();
        if (!wasOpen) this.callbacks.onPanelToggle?.(true);
        this.callbacks.onActiveTabChange?.(this.activeTab, true);
      });
      this.rail.appendChild(b);
    }
    this.rail.appendChild(el('div', 'tok-rail-spacer'));

    this.element.appendChild(this.rail);

    // ---- Panel ----
    this.panel = el('aside', 'tok-structure-bar', { id: 'tok-side-panel' });
    this.panel.hidden = !this.panelOpen;
    this.element.appendChild(this.panel);

    this.updateRail();
    this.renderPanel();
  }

  private updateRail(): void {
    this.rail?.querySelectorAll<HTMLElement>('.tok-rail-btn[data-tab]').forEach((b) => {
      const on = this.panelOpen && b.dataset.tab === this.activeTab;
      b.setAttribute('aria-pressed', String(on));
      b.setAttribute('aria-expanded', String(on));
    });
  }

  private panelHeader(title: string, count?: number, action?: HTMLElement): HTMLElement {
    const head = el('div', 'tok-panel-head');
    head.appendChild(el('h2', undefined, undefined, title));
    if (count !== undefined) head.appendChild(el('span', 'tok-badge-count', undefined, String(count)));
    head.appendChild(el('span', 'tok-grow'));
    if (action) head.appendChild(action);
    const collapseIcon: IconName = i18n.getDirection() === 'rtl' ? 'chevronRight' : 'chevronLeft';
    head.appendChild(iconButton(collapseIcon, t('railHidePanel'), () => {
      this.setPanelOpen(false);
      this.callbacks.onPanelToggle?.(false);
      this.callbacks.onActiveTabChange?.(this.activeTab, false);
    }, { size: 16, className: 'tok-icon-btn tok-panel-collapse-btn', attrs: { style: 'width:28px;height:28px' } }));
    return head;
  }

  private renderPanel(): void {
    if (!this.panel) return;
    this.panel.innerHTML = '';
    const titles: Record<TabId, string> = {
      pages: t('sidebarPages'),
      flows: t('structureFlowsTitle'),
      styles: t('structureStylesTitle'),
      outline: i18n.getLanguage() === 'he' ? 'עץ כותרות ומספור' : 'Heading Outline',
      layers: t('structureLayersTitle')
    };
    this.panel.setAttribute('aria-label', titles[this.activeTab]);

    const body = el('div', 'tok-structure-body');
    if (this.activeTab === 'pages') {
      const add = iconButton('plus', t('sidebarAddPage'), () => this.callbacks.onAddPage(), { size: 17, attrs: { 'aria-keyshortcuts': 'Control+Enter', style: 'width:30px;height:30px' } });
      this.panel.appendChild(this.panelHeader(titles.pages, this.pages.length, add));
      this.renderPagesView(body);
    } else if (this.activeTab === 'flows') {
      const changeBtn = this.callbacks.onChangeTemplate
        ? iconButton('templateBook', t('structureChangeTemplate'), () => this.callbacks.onChangeTemplate?.(), {
            size: 16,
            attrs: { style: 'width:28px;height:28px' }
          })
        : undefined;
      this.panel.appendChild(this.panelHeader(titles.flows, this.flows.length, changeBtn));
      this.renderFlowsView(body);
    } else if (this.activeTab === 'styles') {
      const visibleStyles = this.getVisibleStyles();
      const addStyleBtn = this.callbacks.onCreateStyle
        ? iconButton('plus', i18n.getLanguage() === 'he' ? 'צור סגנון חדש' : 'New Style', () => this.callbacks.onCreateStyle?.(), {
            size: 16,
            attrs: { style: 'width:28px;height:28px' }
          })
        : undefined;
      this.panel.appendChild(this.panelHeader(titles.styles, visibleStyles.length, addStyleBtn));
      this.renderStylesView(body);
    } else if (this.activeTab === 'outline') {
      const addHeadingBtn = this.callbacks.onInsertHeading
        ? iconButton('plus', i18n.getLanguage() === 'he' ? 'הוסף כותרת' : 'Add Heading', () => this.callbacks.onInsertHeading?.(), {
            size: 16,
            attrs: { style: 'width:28px;height:28px' }
          })
        : undefined;
      this.panel.appendChild(this.panelHeader(titles.outline, this.outlineHeadings.length, addHeadingBtn));
      this.renderOutlineView(body);
    } else {
      this.panel.appendChild(this.panelHeader(titles.layers, this.layers.length));
      this.renderLayersView(body);
    }
    this.panel.appendChild(body);
  }

  /** Thumbnail label: page label + spread side. */
  private pageDescription(p: PageThumbnailItem): string {
    const side = t(isRightHandPage(p.pageIndex) ? 'structureSpreadRight' : 'structureSpreadLeft');
    return `${p.label || tf('structurePageLabel', { g: p.gematria })} · ${tf('structurePageNumber', { n: p.pageIndex + 1 })} · ${side}`;
  }

  private observeMiniature(thumb: HTMLElement, p: PageThumbnailItem): void {
    const mount = () => mountPageMiniature(thumb, p);
    if (typeof IntersectionObserver === 'undefined') {
      mount();
      return;
    }
    if (!this.thumbObserver) {
      this.thumbObserver = new IntersectionObserver((entries, observer) => {
        for (const entry of entries) {
          if (!entry.isIntersecting) continue;
          observer.unobserve(entry.target);
          const run = this.pendingMiniatures.get(entry.target);
          this.pendingMiniatures.delete(entry.target);
          run?.();
        }
      }, { rootMargin: '200px' });
    }
    this.pendingMiniatures.set(thumb, mount);
    this.thumbObserver.observe(thumb);
  }

  private renderPagesView(container: HTMLElement): void {
    this.thumbObserver?.disconnect();
    this.thumbObserver = null;
    this.pendingMiniatures.clear();
    if (this.pages.length === 0) {
      container.appendChild(el('p', 'tok-panel-note', undefined, i18n.getLanguage() === 'en' ? 'No pages to display' : 'אין עמודים להצגה'));
      return;
    }
    const list = el('div', 'tok-pages-list', { role: 'list' });
    list.style.display = 'flex';
    list.style.flexDirection = 'column';
    list.style.gap = '4px';

    for (const spread of groupIntoSpreads(this.pages.length)) {
      const items = spread.map((pos) => this.pages[pos]).filter(Boolean);
      const card = el('div', 'tok-spread-card', { role: 'listitem' });
      const sheets = el('div', 'tok-spread-pages');
      // A lone first page is a recto and sits on the left: keep an empty slot on the right.
      if (spread.length === 1 && isRectoPage(spread[0])) {
        sheets.appendChild(el('span', 'tok-thumb tok-thumb-empty', { 'aria-hidden': 'true' }));
      }
      for (const p of items) {
        const thumb = el('button', 'tok-thumb tok-page-card', {
          type: 'button',
          'data-page-index': p.pageIndex,
          'aria-label': this.pageDescription(p),
          title: this.pageDescription(p)
        });
        thumb.innerHTML = pageThumbDrawing(isRightHandPage(p.pageIndex));
        const thumbHeight = thumbHeightPx(p);
        if (thumbHeight) thumb.style.height = `${thumbHeight}px`;
        this.observeMiniature(thumb, p);
        thumb.addEventListener('click', () => {
          this.activePageIndex = p.pageIndex;
          this.highlightActivePage();
          this.callbacks.onSelectPage(p.pageIndex);
        });
        thumb.addEventListener('contextmenu', (e: MouseEvent) => {
          e.preventDefault();
          e.stopPropagation();
          this.openPageContextMenu(p, thumb, e.clientX, e.clientY);
        });
        sheets.appendChild(thumb);
      }
      card.appendChild(sheets);
      card.appendChild(el('span', 'tok-spread-label', undefined, items.map((p) => p.gematria).join(' – ')));
      list.appendChild(card);
    }
    container.appendChild(list);
    this.highlightActivePage();
  }

  private openPageContextMenu(p: PageThumbnailItem, thumb: HTMLElement, x: number, y: number): void {
    const total = this.pages.length;
    const isOnlyPage = total <= 1;
    const isFirst = p.pageIndex <= 0;
    const isLast = p.pageIndex >= total - 1;
    const pageLabel = p.label || tf('structurePageLabel', { g: p.gematria });

    thumb.setAttribute('data-context-open', 'true');
    showContextMenu({
      x,
      y,
      ariaLabel: `${t('ctxMenuPageLabel')} — ${pageLabel}`,
      onClose: () => {
        thumb.removeAttribute('data-context-open');
      },
      items: [
        {
          id: 'page-go-to',
          label: `${t('ctxMenuPageGoTo')} (${p.gematria})`,
          icon: 'eye',
          onSelect: () => {
            this.activePageIndex = p.pageIndex;
            this.highlightActivePage();
            this.callbacks.onSelectPage(p.pageIndex);
          },
        },
        { type: 'separator', id: 'sep-page-insert' },
        {
          id: 'page-insert-blank-after',
          label: t('ctxMenuPageInsertBlankAfter'),
          icon: 'plus',
          onSelect: () => {
            if (this.callbacks.onInsertBlankPageAfter) {
              this.callbacks.onInsertBlankPageAfter(p.pageIndex);
            } else {
              this.callbacks.onAddPage();
            }
          },
        },
        {
          id: 'page-insert-blank-before',
          label: t('ctxMenuPageInsertBlankBefore'),
          icon: 'documentEmpty',
          onSelect: () => {
            if (this.callbacks.onInsertBlankPageBefore) {
              this.callbacks.onInsertBlankPageBefore(p.pageIndex);
            } else {
              this.callbacks.onAddPage();
            }
          },
        },
        {
          id: 'page-duplicate',
          label: t('ctxMenuPageDuplicate'),
          icon: 'copy',
          disabled: !this.callbacks.onDuplicatePage,
          onSelect: () => this.callbacks.onDuplicatePage?.(p.pageIndex),
        },
        { type: 'separator', id: 'sep-page-move' },
        {
          id: 'page-move-up',
          label: t('ctxMenuPageMoveUp'),
          icon: 'arrowUp',
          disabled: !this.callbacks.onMovePage || isFirst,
          onSelect: () => this.callbacks.onMovePage?.(p.pageIndex, 'up'),
        },
        {
          id: 'page-move-down',
          label: t('ctxMenuPageMoveDown'),
          icon: 'arrowDown',
          disabled: !this.callbacks.onMovePage || isLast,
          onSelect: () => this.callbacks.onMovePage?.(p.pageIndex, 'down'),
        },
        { type: 'separator', id: 'sep-page-delete' },
        {
          id: 'page-delete',
          label: t('ctxMenuPageDelete'),
          icon: 'trash',
          danger: true,
          disabled: !this.callbacks.onDeletePage || isOnlyPage,
          title: isOnlyPage ? t('ctxMenuPageDeleteLastHint') : undefined,
          onSelect: () => this.callbacks.onDeletePage?.(p.pageIndex),
        },
      ],
    });
  }

  private highlightActivePage(): void {
    this.panel.querySelectorAll<HTMLElement>('.tok-thumb[data-page-index]').forEach((thumb) => {
      const on = parseInt(thumb.dataset.pageIndex || '-1', 10) === this.activePageIndex;
      if (on) thumb.setAttribute('aria-current', 'page');
      else thumb.removeAttribute('aria-current');
    });
    const body = this.panel.querySelector<HTMLElement>('.tok-structure-body');
    this.panel.querySelectorAll<HTMLElement>('.tok-spread-card').forEach((card) => {
      const on = !!card.querySelector('[aria-current="page"]');
      card.classList.toggle('tok-active', on);
      if (on && this.panelOpen && !this.panel.hidden) {
        if (body && body.clientHeight > 0) {
          const cardTop = card.offsetTop - body.offsetTop;
          const cardBottom = cardTop + card.offsetHeight;
          if (cardTop < body.scrollTop) {
            body.scrollTop = cardTop;
          } else if (cardBottom > body.scrollTop + body.clientHeight) {
            body.scrollTop = Math.max(0, cardBottom - body.clientHeight);
          }
        } else {
          card.scrollIntoView?.({ block: 'nearest' });
        }
      }
    });
  }

  private renderFlowsView(container: HTMLElement): void {
    for (const f of this.flows) {
      const on = f.id === this.activeFlowId;
      const row = el('button', 'tok-list-row', { type: 'button', 'aria-pressed': String(on) });
      const sw = el('span', 'tok-swatch', { 'aria-hidden': 'true' });
      sw.style.background = f.color;
      row.appendChild(sw);
      const main = el('span', 'tok-list-main');
      main.appendChild(el('span', 'tok-list-title', undefined, f.name));
      main.appendChild(el('span', 'tok-list-sub', undefined, `${t('structureFlowPosition')}: ${f.role}`));
      row.appendChild(main);
      row.appendChild(el('span', 'tok-list-meta', undefined, `${f.wordCount.toLocaleString()} ${t('statusWords')}`));
      row.addEventListener('click', () => {
        this.setActiveFlow(f.id);
        this.callbacks.onSelectFlow(f.id);
      });
      container.appendChild(row);
    }
    container.appendChild(el('p', 'tok-panel-note', undefined, t('structureFlowsDesc')));
    if (this.callbacks.onAddFlow) {
      const addRow = el('div', undefined, { style: 'padding: 6px 4px 2px; display: flex; justify-content: center;' });
      const addBtn = button(t('structureAddFlowCompact'), {
        className: 'tok-btn tok-btn-secondary tok-btn-xs',
        icon: 'plus',
        iconSize: 12,
        onClick: () => this.callbacks.onAddFlow?.()
      });
      addRow.appendChild(addBtn);
      container.appendChild(addRow);
    }
  }

  private renderStylesView(container: HTMLElement): void {
    const isHe = i18n.getLanguage() === 'he';
    const visibleStyles = this.getVisibleStyles();
    for (const s of visibleStyles) {
      const isSelected = this.activeStyleId === s.id;
      const row = el('div', 'tok-list-row', {
        role: 'button',
        tabindex: '0',
        'aria-pressed': String(isSelected),
        style: 'cursor:pointer;display:flex;align-items:center;gap:6px;'
      });
      const main = el('span', 'tok-list-main', { style: 'flex:1;min-width:0;' });
      const titleStyle = `font-weight:${s.fontWeight};font-family:"${s.fontFamily}",serif;${s.color && s.color !== '#000000' ? `color:${s.color};` : ''}`;
      main.appendChild(el('span', 'tok-list-title', { style: titleStyle }, s.name));
      const alignShort = s.alignment === 'Center' ? ' · מרכז' : s.alignment === 'Right' ? ' · ימין' : s.alignment === 'Left' ? ' · שמאל' : '';
      main.appendChild(el('span', 'tok-list-sub', { dir: 'ltr', style: 'text-align:start' }, `${s.fontFamily} · ${s.fontWeight} · ${s.fontSizePt}pt${isHe ? alignShort : ''}`));
      row.appendChild(main);

      const flow = this.flows.find((f) => f.id === s.flowId);
      if (flow) {
        const sw = el('span', 'tok-swatch', { title: flow.name, 'aria-hidden': 'true' });
        sw.style.background = flow.color;
        row.appendChild(sw);
      }

      if (this.callbacks.onEditStyle) {
        const editBtn = iconButton('edit', isHe ? 'ערוך סגנון' : 'Edit style', (e) => {
          e?.stopPropagation?.();
          this.callbacks.onEditStyle?.({ ...s });
        }, { size: 13, attrs: { style: 'width:24px;height:24px;flex:none;' } });
        editBtn.addEventListener('click', (e) => e.stopPropagation());
        row.appendChild(editBtn);
      }

      if (this.callbacks.onApplyStyleToFlow) {
        const targetFlowId = s.flowId || this.activeFlowId;
        const applyAllBtn = iconButton('check', isHe ? 'החל על כל התזרים' : 'Apply to entire flow', (e) => {
          e?.stopPropagation?.();
          this.callbacks.onApplyStyleToFlow?.(s.id, targetFlowId);
        }, { size: 13, attrs: { style: 'width:24px;height:24px;flex:none;' } });
        applyAllBtn.addEventListener('click', (e) => e.stopPropagation());
        row.appendChild(applyAllBtn);
      }

      const activate = () => {
        this.activeStyleId = s.id;
        this.callbacks.onSelectStyle(s.id);
        this.renderPanel();
      };
      row.addEventListener('click', activate);
      row.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          activate();
        }
      });
      container.appendChild(row);
    }

    container.appendChild(el('p', 'tok-panel-note', undefined,
      isHe
        ? 'לחץ על סגנון להחלה על הפסקה הפעילה, על העיפרון לעריכת הגדרות הסגנון, או על ✓ להחלה על כל התזרים.'
        : 'Click a style to apply to the active paragraph, the pencil to edit its properties, or ✓ to apply to the entire flow.'
    ));
  }

  private renderOutlineView(container: HTMLElement): void {
    const isEn = i18n.getLanguage() === 'en';
    if (this.callbacks.onRecalculateHeadings) {
      const recalc = button(isEn ? 'Recalculate numbering' : 'חשב מספור מחדש', {
        className: 'tok-btn tok-btn-secondary tok-btn-block tok-btn-sm',
        onClick: () => this.callbacks.onRecalculateHeadings?.()
      });
      recalc.style.marginBottom = '8px';
      container.appendChild(recalc);
    }
    if (this.outlineHeadings.length === 0) {
      container.appendChild(
        el('div', 'tok-list-sub', { style: 'padding:12px;text-align:center;' }, isEn ? 'No headings in outline yet.' : 'אין כותרות בעץ המסמך עדיין.')
      );
      return;
    }
    this.outlineHeadings.forEach((h, idx) => {
      const row = el('div', 'tok-list-row', {
        style: `padding-inline-start:${8 + h.depth * 14}px;display:flex;align-items:center;gap:6px;`
      });
      const label = h.numberLabel ? `${h.numberLabel}: ${h.title}` : h.title;
      const titleBtn = el('button', 'tok-list-main', {
        type: 'button',
        style: 'background:none;border:0;text-align:start;cursor:pointer;flex:1;padding:0;color:inherit;'
      });
      titleBtn.appendChild(el('span', 'tok-list-title', undefined, label));
      titleBtn.addEventListener('click', () => this.callbacks.onSelectHeading?.(h));
      row.appendChild(titleBtn);

      if (this.callbacks.onReorderHeading && idx > 0) {
        row.appendChild(iconButton('arrowUp', isEn ? 'Move up' : 'העלה', () => this.callbacks.onReorderHeading?.(h.id, idx - 1), { size: 13 }));
      }
      if (this.callbacks.onDeleteHeading) {
        row.appendChild(iconButton('trash', isEn ? 'Delete' : 'מחק', () => this.callbacks.onDeleteHeading?.(h.id), { size: 13 }));
      }
      container.appendChild(row);
    });
  }

  private renderLayersView(container: HTMLElement): void {
    const desc = el('div', 'tok-layers-desc', {
      style: 'padding: 8px 10px; margin: 4px 6px 10px; font-size: 11.5px; line-height: 1.5; color: var(--tok-text-secondary); background: var(--tok-bg-surface-2); border-radius: 6px; border: 1px solid var(--tok-border-subtle);'
    }, t('structureLayersDesc'));
    container.appendChild(desc);

    for (const l of this.layers) {
      const row = el('div', 'tok-list-row');

      const eye = iconButton(l.visible ? 'eye' : 'eyeOff', '', undefined, { size: 16, attrs: { style: 'width:28px;height:28px' } });
      const syncEye = () => {
        const label = t(l.visible ? 'structureHideLayer' : 'structureShowLayer');
        eye.replaceChildren(icon(l.visible ? 'eye' : 'eyeOff', 16));
        eye.title = label;
        eye.setAttribute('aria-label', `${label}: ${l.name}`);
        eye.setAttribute('aria-pressed', String(l.visible));
        eye.style.color = l.visible ? 'var(--tok-text-primary)' : 'var(--tok-text-muted)';
      };
      eye.addEventListener('click', () => {
        l.visible = !l.visible;
        syncEye();
        subSpan.textContent = statusText();
        this.callbacks.onToggleLayer(l.id, l.visible);
      });
      syncEye();
      row.appendChild(eye);

      const main = el('span', 'tok-list-main');
      main.appendChild(el('span', 'tok-list-title', undefined, l.name));
      const lockable = l.lockable !== false;
      const statusText = () => {
        const vis = t(l.visible ? 'structureLayerVisible' : 'structureLayerHidden');
        return lockable ? `${vis} · ${t(l.locked ? 'structureLayerLocked' : 'structureLayerUnlocked')}` : vis;
      };
      const subSpan = el('span', 'tok-list-sub', undefined, statusText());
      main.appendChild(subSpan);
      main.appendChild(el('span', 'tok-list-sub', { style: 'opacity:0.75;white-space:normal;' }, l.hint));
      row.appendChild(main);

      const lock = iconButton(l.locked ? 'lock' : 'unlock', '', undefined, { size: 16, attrs: { style: 'width:28px;height:28px' } });
      const syncLock = () => {
        const label = t(l.locked ? 'structureUnlockLayer' : 'structureLockLayer');
        lock.replaceChildren(icon(l.locked ? 'lock' : 'unlock', 16));
        lock.title = label;
        lock.setAttribute('aria-label', `${label}: ${l.name}`);
        lock.setAttribute('aria-pressed', String(l.locked));
        lock.style.color = l.locked ? 'var(--tok-status-warning)' : 'var(--tok-text-muted)';
      };
      lock.addEventListener('click', () => {
        l.locked = !l.locked;
        syncLock();
        subSpan.textContent = statusText();
        this.callbacks.onLockLayer?.(l.id, l.locked);
      });
      syncLock();
      if (lockable) row.appendChild(lock);

      container.appendChild(row);
    }
  }
}
