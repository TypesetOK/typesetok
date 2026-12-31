import { ViewMode } from '../types';
import { t, i18n } from '../i18n';
import { el, icon, iconButton, kbd, button, appIcon } from '../ui';
import { getHostBridge } from '../platform/hostBridge.js';
import { createWindowControls, type WindowControlsHandle } from './windowControls';

export type WorkspaceMode = 'writing' | 'typesetting';

export interface TopSystemBarCallbacks {
  onMenuAction: (action: string, data?: unknown) => void;
  onOpenCommandPalette: (anchorEl?: HTMLElement | null) => void;
  onViewModeChange: (mode: ViewMode) => void;
  onWorkspaceModeChange?: (mode: WorkspaceMode) => void;
  onExportPdf?: () => void;
  onOpenProjects?: () => void;
  onToggleLanguage?: () => void;
  onOpenSettings?: () => void;
  onOpenAbout?: () => void;
  onOpenWhatsNew?: () => void;
  onUndo?: () => void;
  onRedo?: () => void;
  onRenameDocument?: (newTitle: string) => void;
}

type MenuItem =
  | { type: 'separator' }
  | { labelKey: string; shortcut?: string; action: string }
  | { labelKey?: string; labelHe: string; labelEn: string; children: Array<{ labelKey: string; shortcut?: string; action: string }> };

// Only shortcuts that are actually bound (Electron menu accelerators) are shown.
const MENU_ITEMS: MenuItem[] = [
  { labelKey: 'topBarProjects', shortcut: 'Ctrl+Shift+P', action: 'open-projects' },
  { labelKey: 'menuNewDocument', shortcut: 'Ctrl+N', action: 'new-document' },
  { labelKey: 'menuOpenDocument', shortcut: 'Ctrl+O', action: 'open-document' },
  { labelKey: 'menuImportDocument', shortcut: 'Ctrl+I', action: 'import-document' },
  { labelKey: 'menuBatchImport', action: 'batch-import' },
  { labelKey: 'menuSave', shortcut: 'Ctrl+S', action: 'save-document' },
  { labelKey: 'menuSaveAs', shortcut: 'Ctrl+Shift+S', action: 'save-as' },
  { labelKey: 'menuRenameDocument', shortcut: 'F2', action: 'rename-document' },
  { labelKey: 'menuCloseDocument', shortcut: 'Ctrl+W', action: 'close-document' },
  { type: 'separator' },
  {
    labelHe: 'עיבוד ותיקון טקסט',
    labelEn: 'Text & Proofing',
    children: [
      { labelKey: 'menuTextCleanup', shortcut: 'Ctrl+Shift+C', action: 'open-text-cleanup' },
      { labelKey: 'menuNakdan', action: 'open-nakdan' },
      { labelKey: 'menuTranslate', action: 'open-translate' },
      { labelKey: 'menuAiAssistant', shortcut: 'Ctrl+Shift+A', action: 'open-ai-assistant' },
      { labelKey: 'menuNormalizeNiqqud', action: 'normalize-hebrew' },
      { labelKey: 'menuShieldDivineNames', action: 'shield-divine-names' },
      { labelKey: 'menuRecalcGematria', action: 'recalculate-gematria' }
    ]
  },
  {
    labelHe: 'מבנה ספר ושערים',
    labelEn: 'Book Structure',
    children: [
      { labelKey: 'menuMasterPages', action: 'open-master-pages' },
      { labelKey: 'menuCharacterStyles', action: 'open-character-styles' },
      { labelKey: 'menuToc', action: 'open-toc' },
      { labelKey: 'menuTorahIndex', action: 'open-torah-index' },
      { labelKey: 'menuImageProperties', action: 'open-image-properties' },
      { labelKey: 'menuTableEditor', action: 'open-table-editor' },
      { labelKey: 'menuCoverWizard', action: 'open-cover-wizard' },
      { labelKey: 'menuBookMockup', action: 'open-book-mockup' },
      { labelKey: 'menuPrintSheets', action: 'open-print-sheets' },
      { labelKey: 'menuBookOptimizer', action: 'open-book-optimizer' }
    ]
  },
  {
    labelHe: 'תצוגה ובקרה',
    labelEn: 'View & Review',
    children: [
      { labelKey: 'menuFocusMode', shortcut: 'F9', action: 'toggle-focus-mode' },
      { labelKey: 'menuBookFlip', action: 'open-book-flip' },
      { labelKey: 'menuLineQuality', action: 'toggle-line-quality' },
      { labelKey: 'menuVersionTimeline', action: 'open-version-timeline' },
      { labelKey: 'menuProofReview', action: 'open-proof-review' }
    ]
  },
  {
    labelHe: 'כלים מתקדמים',
    labelEn: 'Advanced Tools',
    children: [
      { labelKey: 'menuOtzariaVerify', action: 'open-otzaria-verify' },
      { labelKey: 'menuVisualDiff', action: 'open-visual-diff' },
      { labelKey: 'menuOfflineOcr', action: 'open-offline-ocr' },
      { labelKey: 'menuCommunityStore', action: 'open-community-store' },
      { labelKey: 'menuWhatsNew', action: 'open-whats-new' }
    ]
  },
  { type: 'separator' },
  { labelHe: 'הדפסה מהירה', labelEn: 'Print', shortcut: 'Ctrl+P', action: 'print-document' } as any,
  { labelKey: 'menuExportPdf', shortcut: 'Ctrl+E', action: 'export-pdf' },
  { labelKey: 'menuExportEpub3', action: 'export-epub3' },
  { type: 'separator' },
  { labelKey: 'menuExit', shortcut: 'Ctrl+Q', action: 'quit-app' }
];

/**
 * App slim title bar & system controls:
 * - Center: Brand icon + TypesetOK + ' - ' + Document Title (with inline rename and dirty status)
 * - Window controls: Minimize, Maximize/Restore, Close
 * - Side actions: Quick file menu, View switcher, Search pill, Undo/Redo
 */
export class TopSystemBar {
  public element: HTMLElement;
  private currentMode: ViewMode = 'canvas';
  private workspaceMode: WorkspaceMode = 'typesetting';
  private callbacks: TopSystemBarCallbacks;
  private activeDropdown: HTMLElement | null = null;
  private activeSubmenu: HTMLElement | null = null;
  private activeAnchor: HTMLElement | null = null;
  private documentTitle = '';
  private hasOpenDocument = false;
  private isDirty = false;
  private pageLabel = '';
  private pageLabelEl: HTMLElement | null = null;
  private pageSepEl: HTMLElement | null = null;
  private titleNameEl: HTMLElement | null = null;
  private saveBadgeEl: HTMLElement | null = null;
  private renderedHasDoc: boolean | null = null;
  private undoBtn?: HTMLButtonElement;
  private redoBtn?: HTMLButtonElement;
  private toolbarEl?: HTMLElement;
  private windowControls: WindowControlsHandle | null = null;

  constructor(callbacks: TopSystemBarCallbacks) {
    this.callbacks = callbacks;
    this.element = document.createElement('div');
    this.element.className = 'tok-top-shell';
    this.element.dir = i18n.getDirection();

    i18n.onChange(() => {
      this.element.dir = i18n.getDirection();
      this.render();
    });

    this.render();

    // Close an open dropdown on click outside or Escape.
    document.addEventListener('pointerdown', (e) => {
      if (this.activeDropdown && !this.element.contains(e.target as Node)) this.closeDropdown();
    }, true);
    document.addEventListener('keydown', (e) => {
      if (this.activeDropdown && e.key === 'Escape') this.closeDropdown();
    });
  }

  public setHasOpenDocument(hasDoc: boolean): void {
    if (this.hasOpenDocument === hasDoc) return;
    this.hasOpenDocument = hasDoc;
    if (!hasDoc) {
      this.documentTitle = '';
      this.pageLabel = '';
      this.isDirty = false;
    }
    this.render();
  }

  public setDocumentTitle(title: string, isDirty: boolean = false): void {
    const prevHasDoc = this.renderedHasDoc;
    this.documentTitle = title;
    this.isDirty = isDirty;
    if (title) this.hasOpenDocument = true;
    const nextHasDoc = this.hasOpenDocument || Boolean(this.documentTitle);
    if (prevHasDoc !== null && prevHasDoc === nextHasDoc) {
      this.syncTitleAndDirtyDom();
      return;
    }
    this.render();
  }

  private syncTitleAndDirtyDom(): void {
    const hasDoc = this.hasOpenDocument || Boolean(this.documentTitle);
    if (!hasDoc) return;
    if (this.titleNameEl && !this.titleNameEl.querySelector('input')) {
      const cleanTitle = (this.documentTitle || 'ללא שם').replace(/\.tok$/i, '');
      this.titleNameEl.textContent = cleanTitle;
    }
    if (this.saveBadgeEl) {
      const label = this.isDirty ? t('topBarUnsaved') : t('topBarSaved');
      this.saveBadgeEl.textContent = label;
      this.saveBadgeEl.title = label;
      this.saveBadgeEl.classList.toggle('is-dirty', this.isDirty);
    }
    if (this.pageLabelEl) {
      this.pageLabelEl.textContent = this.pageLabel;
      this.pageLabelEl.hidden = !this.pageLabel;
    }
    if (this.pageSepEl) {
      this.pageSepEl.hidden = !this.pageLabel;
    }
  }

  public setDirty(isDirty: boolean): void {
    if (this.isDirty === isDirty) return;
    this.isDirty = isDirty;
    this.syncTitleAndDirtyDom();
  }

  public setWorkspaceMode(mode: WorkspaceMode): void {
    this.workspaceMode = mode;
    const isSplit = this.currentMode === 'split';
    this.element.querySelectorAll<HTMLButtonElement>('[data-workspace-mode]').forEach((b) => {
      const on = !isSplit && b.dataset.workspaceMode === mode;
      b.setAttribute('aria-pressed', String(on));
    });
    const splitBtn = this.element.querySelector<HTMLButtonElement>('[data-view-split]');
    if (splitBtn) {
      splitBtn.setAttribute('aria-pressed', String(isSplit));
    }
  }

  /** Current page shown next to the document name (e.g. "דף ב׳ ע״ב"). */
  public setPageLabel(label: string): void {
    this.pageLabel = label;
    if (this.pageLabelEl) {
      this.pageLabelEl.textContent = label;
      this.pageLabelEl.hidden = !label;
      const sep = this.pageLabelEl.previousElementSibling as HTMLElement | null;
      if (sep?.classList.contains('tok-doc-title-sep')) sep.hidden = !label;
    }
  }

  public setViewMode(mode: ViewMode): void {
    this.currentMode = mode;
    const wsMode: WorkspaceMode = mode === 'story' ? 'writing' : 'typesetting';
    this.setWorkspaceMode(wsMode);
    this.element.querySelectorAll<HTMLButtonElement>('[data-view]').forEach((b) => {
      const on = b.dataset.view === mode;
      b.setAttribute('aria-pressed', String(on));
    });
  }

  public setHistoryState(canUndo: boolean, canRedo: boolean): void {
    if (this.undoBtn) {
      this.undoBtn.disabled = !canUndo;
      this.undoBtn.style.opacity = canUndo ? '1' : '0.4';
    }
    if (this.redoBtn) {
      this.redoBtn.disabled = !canRedo;
      this.redoBtn.style.opacity = canRedo ? '1' : '0.4';
    }
  }

  public setUndoRedo(canUndo: boolean, canRedo: boolean): void {
    this.setHistoryState(canUndo, canRedo);
  }

  public startRenaming(): void {
    if (!this.hasOpenDocument && !this.documentTitle) return;
    const titleEl = this.element.querySelector<HTMLElement>('.tok-doc-title-name');
    if (!titleEl || titleEl.querySelector('input')) return;

    const currentTitle = this.documentTitle.replace(/\.tok$/i, '');
    const input = document.createElement('input');
    input.type = 'text';
    input.value = currentTitle;
    input.className = 'tok-input tok-doc-title-input';
    input.setAttribute('aria-label', t('renameDocumentTooltip'));
    input.style.width = `${Math.max(120, currentTitle.length * 9 + 20)}px`;
    input.style.height = '26px';
    input.style.fontSize = '13px';
    input.style.padding = '0 6px';

    let committed = false;
    const commit = () => {
      if (committed) return;
      committed = true;
      const next = input.value.trim();
      if (next && next !== currentTitle) {
        this.callbacks.onRenameDocument?.(next);
      } else {
        titleEl.textContent = currentTitle;
      }
    };

    const cancel = () => {
      if (committed) return;
      committed = true;
      titleEl.textContent = currentTitle;
    };

    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        commit();
      } else if (e.key === 'Escape') {
        e.preventDefault();
        cancel();
      }
    });

    input.addEventListener('blur', () => commit());

    titleEl.replaceChildren(input);
    input.focus();
    input.select();
  }

  private render(): void {
    this.closeDropdown();
    this.windowControls?.destroy();
    this.windowControls = null;
    this.element.innerHTML = '';

    // ---- 1. Separate Studio Window Title Bar (matches Welcome screen) ----
    const titleBar = el('div', 'tok-studio-titlebar', { 'data-tauri-drag-region': '' });
    titleBar.addEventListener('dblclick', (e) => {
      const target = e.target as HTMLElement;
      if (target === titleBar || target.classList.contains('tok-grow')) {
        this.toggleMaximize();
      }
    });

    const brand = el('button', 'tok-brand-btn', {
      type: 'button',
      title: t('topBarProjects'),
      'aria-label': `TypesetOK · ${t('topBarProjects')}`
    });
    brand.appendChild(appIcon(24, 15));
    brand.appendChild(el('span', 'tok-brand-name', undefined, t('appName')));
    brand.addEventListener('click', () => this.callbacks.onOpenProjects?.());
    titleBar.appendChild(brand);

    titleBar.appendChild(el('span', 'tok-grow', { 'data-tauri-drag-region': '' }));

    this.windowControls = createWindowControls({
      closeLabel: t('winClose'),
      onMinimize: () => { void this.minimizeWindow(); },
      onMaximize: () => { void this.toggleMaximize(); },
      onClose: () => { void this.closeWindow(); }
    });
    titleBar.appendChild(this.windowControls.element);
    this.element.appendChild(titleBar);

    // ---- 2. Studio Action Toolbar ----
    const toolbar = el('header', 'tok-top-bar');
    this.toolbarEl = toolbar;

    const start = el('div', 'tok-top-side');

    const menuBtn = el('button', 'tok-btn tok-menu-btn', {
      type: 'button',
      'data-tour': 'file-menu',
      'aria-haspopup': 'menu',
      'aria-expanded': 'false',
      title: t('topBarFileAndMenu')
    });
    menuBtn.appendChild(icon('folder', 14));
    menuBtn.appendChild(el('span', undefined, undefined, t('topBarFileAndMenu')));
    menuBtn.appendChild(icon('chevronDown', 10));
    menuBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      this.toggleQuickMenu(menuBtn);
    });
    start.appendChild(menuBtn);

    const wsModes: { id: WorkspaceMode; label: string }[] = [
      { id: 'writing', label: t('wsModeWriting') },
      { id: 'typesetting', label: t('wsModeTypesetting') }
    ];
    const wsGroup = el('div', 'tok-seg tok-seg-compact', { role: 'group', 'aria-label': t('wsModeGroupLabel'), 'data-tour': 'workspace-modes' });
    for (const wm of wsModes) {
      const wb = el('button', 'tok-seg-btn', {
        type: 'button',
        'aria-pressed': String(this.currentMode !== 'split' && this.workspaceMode === wm.id),
        'data-workspace-mode': wm.id,
        'aria-keyshortcuts': 'F6',
        title: `${wm.label} (F6)`
      }, wm.label);
      wb.addEventListener('click', () => {
        if (this.currentMode === 'split') {
          const next: ViewMode = wm.id === 'writing' ? 'story' : 'canvas';
          this.setViewMode(next);
          this.callbacks.onViewModeChange(next);
          return;
        }
        this.setWorkspaceMode(wm.id);
        this.callbacks.onWorkspaceModeChange?.(wm.id);
      });
      wsGroup.appendChild(wb);
    }
    const splitBtn = el('button', 'tok-seg-btn', {
      type: 'button',
      'aria-pressed': String(this.currentMode === 'split'),
      'data-view-split': 'true',
      title: t('wsModeSplitTitle')
    }, t('wsModeSplit'));
    splitBtn.addEventListener('click', () => {
      const next: ViewMode = this.currentMode === 'split' ? (this.workspaceMode === 'writing' ? 'story' : 'canvas') : 'split';
      this.setViewMode(next);
      this.callbacks.onViewModeChange(next);
    });
    wsGroup.appendChild(splitBtn);
    start.appendChild(wsGroup);

    const search = el('button', 'tok-search-pill', { type: 'button', 'data-tour': 'command-palette', 'aria-keyshortcuts': 'Control+K' });
    search.appendChild(icon('search', 14));
    search.appendChild(el('span', undefined, undefined, t('topBarSearchPlaceholder')));
    search.addEventListener('click', () => this.callbacks.onOpenCommandPalette(search));
    start.appendChild(search);

    const undo = iconButton('undo', t('topBarUndo'), () => this.callbacks.onUndo?.(), { attrs: { 'aria-keyshortcuts': 'Control+Z', style: 'width:28px;height:28px;padding:0;' }, size: 14, className: 'tok-btn tok-btn-ghost tok-btn-sm' });
    const redo = iconButton('redo', t('topBarRedo'), () => this.callbacks.onRedo?.(), { attrs: { 'aria-keyshortcuts': 'Control+Y', style: 'width:28px;height:28px;padding:0;' }, size: 14, className: 'tok-btn tok-btn-ghost tok-btn-sm' });
    undo.disabled = true;
    undo.style.opacity = '0.4';
    redo.disabled = true;
    redo.style.opacity = '0.4';
    this.undoBtn = undo;
    this.redoBtn = redo;
    if (i18n.getDirection() === 'rtl') {
      undo.replaceChildren(icon('redo', 14));
      redo.replaceChildren(icon('undo', 14));
    }
    start.appendChild(undo);
    start.appendChild(redo);

    toolbar.appendChild(start);

    // ---- Center: Document Title + Save Badge + Page Label ----
    const center = el('div', 'tok-top-center');

    const hasDoc = this.hasOpenDocument || Boolean(this.documentTitle);
    this.renderedHasDoc = hasDoc;
    const cleanTitle = hasDoc ? (this.documentTitle || 'ללא שם').replace(/\.tok$/i, '') : t('topBarNoDocument');

    const titleSpan = el('span', 'tok-doc-title-name', hasDoc ? {
      tabindex: '0',
      role: 'button',
      title: t('renameDocumentTooltip'),
      style: 'cursor: pointer; border-radius: 3px; padding: 1px 4px;'
    } : {
      style: 'opacity: 0.65; padding: 1px 4px;'
    }, cleanTitle);
    this.titleNameEl = titleSpan;
    if (hasDoc) {
      titleSpan.addEventListener('dblclick', (e) => {
        e.stopPropagation();
        this.startRenaming();
      });
      titleSpan.addEventListener('keydown', (e) => {
        if (e.key === 'F2' || e.key === 'Enter') {
          e.preventDefault();
          this.startRenaming();
        }
      });
    }
    center.appendChild(titleSpan);

    if (hasDoc) {
      this.saveBadgeEl = el('span', `tok-save-badge${this.isDirty ? ' is-dirty' : ''}`, {
        title: this.isDirty ? t('topBarUnsaved') : t('topBarSaved')
      }, this.isDirty ? t('topBarUnsaved') : t('topBarSaved'));
      center.appendChild(this.saveBadgeEl);
    } else {
      this.saveBadgeEl = null;
    }

    const pageSep = el('span', 'tok-doc-title-sep', { 'aria-hidden': 'true' }, ' / ');
    pageSep.hidden = !(hasDoc && this.pageLabel);
    this.pageSepEl = pageSep;
    center.appendChild(pageSep);
    this.pageLabelEl = el('span', 'tok-doc-title-page', undefined, hasDoc ? this.pageLabel : '');
    this.pageLabelEl.hidden = !(hasDoc && this.pageLabel);
    center.appendChild(this.pageLabelEl);

    toolbar.appendChild(center);

    const end = el('div', 'tok-top-side');
    if (this.hasOpenDocument && this.callbacks.onExportPdf) {
      end.appendChild(button(t('menuExportPdf'), {
        className: 'tok-btn tok-btn-primary tok-btn-sm',
        icon: 'export',
        attrs: {
          title: `${t('menuExportPdf')} (Ctrl+E)`,
          'aria-keyshortcuts': 'Control+E',
          'data-tour': 'export-top'
        },
        onClick: () => this.callbacks.onExportPdf?.()
      }));
    }
    toolbar.appendChild(end);

    this.element.appendChild(toolbar);
  }

  private async minimizeWindow(): Promise<void> {
    const host = getHostBridge();
    if (host.has('minimizeWindow')) {
      await host.minimizeWindow();
    }
  }

  private async toggleMaximize(): Promise<void> {
    const host = getHostBridge();
    if (host.has('maximizeWindow')) {
      await host.maximizeWindow();
    }
  }

  private async closeWindow(): Promise<void> {
    const host = getHostBridge();
    if (host.has('closeWindow')) {
      await host.closeWindow();
    } else {
      this.callbacks.onMenuAction('quit-app');
    }
  }

  private toggleQuickMenu(anchorBtn: HTMLElement): void {
    if (this.activeDropdown) {
      this.closeDropdown();
      return;
    }

    const dropdown = el('div', 'tok-quick-menu', { role: 'menu', 'aria-label': t('topBarFileAndMenu') });
    const hostEl = this.toolbarEl || this.element;
    if (i18n.getDirection() === 'rtl') {
      dropdown.style.right = `${Math.max(0, hostEl.clientWidth - (anchorBtn.offsetLeft + anchorBtn.offsetWidth))}px`;
    } else {
      dropdown.style.left = `${Math.max(0, anchorBtn.offsetLeft)}px`;
    }

    const rows: HTMLButtonElement[] = [];
    let activeSubOwner: HTMLElement | null = null;
    const closeSubmenu = () => {
      if (this.activeSubmenu) {
        this.activeSubmenu.remove();
        this.activeSubmenu = null;
      }
      if (activeSubOwner) {
        activeSubOwner.setAttribute('aria-expanded', 'false');
        activeSubOwner = null;
      }
    };
    const isRtl = i18n.getDirection() === 'rtl';
    const isHe = i18n.getLanguage() === 'he';

    for (const item of MENU_ITEMS) {
      if ('type' in item) {
        dropdown.appendChild(el('div', 'tok-quick-menu-sep', { role: 'separator' }));
        continue;
      }
      if ('children' in item) {
        const subWrap = el('div', undefined, { style: 'position:relative;' });
        const row = el('button', 'tok-quick-menu-item', {
          type: 'button',
          role: 'menuitem',
          'aria-haspopup': 'menu',
          'aria-expanded': 'false',
          tabindex: '-1'
        });
        row.appendChild(el('span', undefined, undefined, isHe ? item.labelHe : item.labelEn));
        row.appendChild(el('span', undefined, { style: 'font-size:11px;opacity:0.7;' }, isRtl ? '‹' : '›'));

        let subOpenedByHover = false;
        let subOpenedAt = 0;
        const openSub = (byHover: boolean) => {
          closeSubmenu();
          subOpenedByHover = byHover;
          subOpenedAt = Date.now();
          const sub = el('div', 'tok-quick-menu tok-quick-submenu', {
            role: 'menu',
            style: 'position:fixed;top:0;left:0;min-width:210px;z-index:1000;'
          });
          for (const child of item.children) {
            const cRow = el('button', 'tok-quick-menu-item', { type: 'button', role: 'menuitem', tabindex: '-1' });
            cRow.appendChild(el('span', undefined, undefined, t(child.labelKey)));
            if (child.shortcut) cRow.appendChild(kbd(child.shortcut));
            cRow.addEventListener('mouseenter', () => cRow.focus());
            cRow.addEventListener('click', () => {
              this.closeDropdown();
              this.callbacks.onMenuAction(child.action);
            });
            sub.appendChild(cRow);
          }
          hostEl.appendChild(sub);
          const ddRect = dropdown.getBoundingClientRect();
          const rowRect = row.getBoundingClientRect();
          const subW = sub.offsetWidth || 210;
          const subH = sub.offsetHeight || 160;
          const preferredLeft = isRtl ? ddRect.left - subW - 4 : ddRect.right + 4;
          const fallbackLeft = isRtl ? ddRect.right + 4 : ddRect.left - subW - 4;
          const left = preferredLeft >= 8 && preferredLeft + subW <= window.innerWidth - 8
            ? preferredLeft
            : Math.max(8, Math.min(window.innerWidth - subW - 8, fallbackLeft));
          const top = Math.max(8, Math.min(window.innerHeight - subH - 8, rowRect.top));
          sub.style.left = `${left}px`;
          sub.style.top = `${top}px`;
          this.activeSubmenu = sub;
          activeSubOwner = row;
          row.setAttribute('aria-expanded', 'true');
        };

        row.addEventListener('mouseenter', () => {
          row.focus();
          if (activeSubOwner !== row || !this.activeSubmenu) {
            openSub(true);
          }
        });
        row.addEventListener('click', (ev) => {
          ev.stopPropagation();
          if (activeSubOwner === row && this.activeSubmenu) {
            if (subOpenedByHover && Date.now() - subOpenedAt < 750) {
              subOpenedByHover = false;
              return;
            }
            closeSubmenu();
          } else {
            openSub(false);
          }
        });
        subWrap.appendChild(row);
        rows.push(row);
        dropdown.appendChild(subWrap);
        continue;
      }

      const row = el('button', 'tok-quick-menu-item', { type: 'button', role: 'menuitem', tabindex: '-1' });
      const leafLabel = item.labelKey ? t(item.labelKey) : (i18n.getLanguage() === 'en' ? (item as any).labelEn : (item as any).labelHe);
      row.appendChild(el('span', undefined, undefined, leafLabel));
      if (item.shortcut) row.appendChild(kbd(item.shortcut));
      row.addEventListener('mouseenter', () => {
        closeSubmenu();
        row.focus();
      });
      row.addEventListener('click', () => {
        this.closeDropdown();
        this.callbacks.onMenuAction(item.action);
      });
      rows.push(row);
      dropdown.appendChild(row);
    }

    dropdown.addEventListener('keydown', (e) => {
      const idx = rows.indexOf(document.activeElement as HTMLButtonElement);
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        const delta = e.key === 'ArrowDown' ? 1 : -1;
        rows[(idx + delta + rows.length) % rows.length].focus();
      } else if (e.key === 'Home' || e.key === 'End') {
        e.preventDefault();
        rows[e.key === 'Home' ? 0 : rows.length - 1].focus();
      } else if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        this.closeDropdown();
        anchorBtn.focus();
      } else if (e.key === 'Tab') {
        this.closeDropdown();
      }
    });

    hostEl.appendChild(dropdown);
    this.activeDropdown = dropdown;
    anchorBtn.setAttribute('aria-expanded', 'true');
    this.activeAnchor = anchorBtn;
    if (document.activeElement === anchorBtn) rows[0]?.focus();
  }

  private closeDropdown(): void {
    if (this.activeSubmenu) {
      this.activeSubmenu.remove();
      this.activeSubmenu = null;
    }
    if (this.activeDropdown) {
      this.activeDropdown.remove();
      this.activeDropdown = null;
    }
    if (this.activeAnchor) {
      this.activeAnchor.setAttribute('aria-expanded', 'false');
      this.activeAnchor = null;
    }
  }
}
