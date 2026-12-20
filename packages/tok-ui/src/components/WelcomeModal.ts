import { t, tf, i18n } from '../i18n';
import { el, icon, iconButton, button, appIcon } from '../ui';
import { toHebrewGematria } from '../gematria';
import { confirmDialog } from './ConfirmDialog';
import { ModalController } from './ModalController';
import { fillAppVersion } from '../appInfo';
import { BatchQueuedFile, isSupportedImportFileName } from '../engine/batchFileOrder';
import { createQueuedFileFromPath, createQueuedFileFromWebFile } from './BatchImportModal';
import { getHostBridge } from '../platform/hostBridge.js';
import {
  RecentProject,
  isDemoProject,
  purgeAllDemoProjects,
  formatProjectTimestamp,
  getRecentProjects,
  addRecentProject,
  updateProjectClosedTime,
  removeRecentProject,
  renameRecentProject,
} from '../services/recentProjectsStore';
import {
  resolveRecentBookCover,
  torahCoverEmblemSvg,
  type ResolvedBookCover
} from '../utils/torahCover';

export {
  RecentProject,
  isDemoProject,
  purgeAllDemoProjects,
  formatProjectTimestamp,
  getRecentProjects,
  addRecentProject,
  updateProjectClosedTime,
  removeRecentProject,
  renameRecentProject,
};

export interface WelcomeModalCallbacks {
  /** Opens the New Book wizard; `wordFirst` preselects the Word source, `files` are dropped import files. */
  onNewBook: (options: { wordFirst?: boolean; files?: BatchQueuedFile[] }) => void;
  /** Open a .tok file; `path` is set when a book on the shelf was chosen or a file was dropped. */
  onOpenProject: (path?: string) => void;
  onClose: () => void;
  onOpenSettings?: () => void;
  onOpenAbout?: () => void;
  onOpenGuide?: () => void;
  onExitApp?: () => void;
}

const SHELF_LIMIT = 12;

/** Deterministic hash value per book title (kept exported for deterministic cover selection & tests). */
export function coverHue(title: string): number {
  return [...title].reduce((a, c) => (a * 31 + (c.codePointAt(0) || 0)) % 360, 20);
}

const bookTitle = (rec: RecentProject) => rec.name.replace(/\.tok$/i, '');

/**
 * Start screen ("shelf"): new book, book from Word, open book, and the recent books
 * as covers with a live search by title or author.
 */
export class WelcomeModal {
  public element: HTMLElement;
  private callbacks: WelcomeModalCallbacks;
  private isVisible = false;
  private hasOpenDocument = false;
  private modal: ModalController;
  private query = '';
  private shelf: HTMLElement | null = null;
  private searchWrap: HTMLElement | null = null;
  private clockTimer: ReturnType<typeof setInterval> | null = null;
  private clockTimeEl: HTMLElement | null = null;
  private clockDateEl: HTMLElement | null = null;
  private footClockEl: HTMLElement | null = null;

  constructor(callbacks: WelcomeModalCallbacks) {
    this.callbacks = callbacks;
    this.element = el('div', 'tok-welcome-overlay');
    this.element.dir = i18n.getDirection();

    this.modal = new ModalController(this.element, () => this.close());

    i18n.onChange(() => {
      this.element.dir = i18n.getDirection();
      if (this.isVisible) this.render();
    });

    // A dropped .tok file opens; dropped Word/text files start a new book with them.
    this.element.addEventListener('dragover', (e) => {
      if (!e.dataTransfer?.types.includes('Files')) return;
      e.preventDefault();
      this.element.querySelector('.tok-book-more, .tok-shelf-dropzone')?.classList.add('tok-drag');
    });
    this.element.addEventListener('dragleave', (e) => {
      if (e.target === this.element || !this.element.contains(e.relatedTarget as Node)) {
        this.element.querySelector('.tok-book-more, .tok-shelf-dropzone')?.classList.remove('tok-drag');
      }
    });
    this.element.addEventListener('drop', (e) => {
      this.element.querySelector('.tok-book-more, .tok-shelf-dropzone')?.classList.remove('tok-drag');
      const files = Array.from(e.dataTransfer?.files ?? []);
      if (!files.length) return;
      e.preventDefault();
      e.stopPropagation();
      const docs = files.filter((f) => isSupportedImportFileName(f.name) && !f.name.startsWith('~$'));
      if (docs.length) {
        this.callbacks.onNewBook({
          wordFirst: true,
          files: docs.map((f) => {
            const p = (f as File & { path?: string }).path;
            return p ? createQueuedFileFromPath(p) : createQueuedFileFromWebFile(f);
          })
        });
        return;
      }
      const file = files[0];
      const path = (file as File & { path?: string }).path || file.name;
      this.hide();
      this.callbacks.onOpenProject(path);
    });
  }

  public setHasOpenDocument(hasDoc: boolean): void {
    this.hasOpenDocument = hasDoc;
    if (this.isVisible) this.render();
  }

  public show(): void {
    this.isVisible = true;
    this.element.classList.add('tok-open');
    this.render();
    this.modal.opened();
  }

  public hide(): void {
    if (this.clockTimer) {
      clearInterval(this.clockTimer);
      this.clockTimer = null;
    }
    if (!this.isVisible) return;
    this.isVisible = false;
    this.element.classList.remove('tok-open');
    this.modal.closed();
  }

  private close(): void {
    if (!this.hasOpenDocument) {
      this.exitFromWindowButton();
      return;
    }
    this.hide();
    this.callbacks.onClose();
  }

  private exitFromWindowButton(): void {
    const host = getHostBridge();
    if (host.has('closeWindow')) {
      void host.closeWindow();
      return;
    }
    if (this.callbacks.onExitApp) {
      this.callbacks.onExitApp();
    } else if (this.hasOpenDocument) {
      this.hide();
      this.callbacks.onClose();
    }
  }

  private updateClock(): void {
    if (!this.clockTimeEl || !this.clockDateEl) return;
    const now = new Date();
    const hh = String(now.getHours()).padStart(2, '0');
    const mm = String(now.getMinutes()).padStart(2, '0');
    this.clockTimeEl.textContent = `${hh}:${mm}`;
    let dateText = now.toLocaleDateString('he-IL');
    try {
      const weekday = new Intl.DateTimeFormat('he-IL', { weekday: 'long' }).format(now);
      const parts = new Intl.DateTimeFormat('he-IL-u-ca-hebrew', {
        day: 'numeric',
        month: 'long',
        year: 'numeric',
      }).formatToParts(now);
      const dayNum = Number(parts.find((p) => p.type === 'day')?.value || 0);
      const monthName = parts.find((p) => p.type === 'month')?.value || '';
      const yearNum = Number(parts.find((p) => p.type === 'year')?.value || 0);
      if (dayNum > 0 && monthName && yearNum > 0) {
        const dayHeb = toHebrewGematria(dayNum);
        const yearHeb = toHebrewGematria(yearNum % 1000);
        dateText = `${weekday}, ${dayHeb} ב${monthName} ${yearHeb}`;
      }
    } catch {
      // Fallback to standard locale date
    }
    this.clockDateEl.textContent = dateText;
    if (this.footClockEl) {
      this.footClockEl.textContent = `${hh}:${mm} · ${dateText}`;
    }
  }

  private render(): void {
    const focusKey = this.modal.captureFocus();
    this.renderContent();
    this.modal.afterRender(focusKey);
  }

  private renderContent(): void {
    this.element.innerHTML = '';

    // ---- Top strip: brand, settings/about, standard window controls ----
    const topStrip = el('div', 'tok-welcome-top', { 'data-tauri-drag-region': '' });
    topStrip.addEventListener('dblclick', (e) => {
      if (e.target === topStrip) {
        const host = getHostBridge();
        if (host.has('maximizeWindow')) void host.maximizeWindow();
      }
    });
    topStrip.appendChild(appIcon(24, 15));
    topStrip.appendChild(el('span', 'tok-brand-name', undefined, t('appName')));
    topStrip.appendChild(el('span', 'tok-grow', { 'data-tauri-drag-region': '' }));

    const winControls = el('div', 'tok-window-controls');

    const minBtn = el('button', 'tok-win-btn tok-win-min', { type: 'button', title: 'מזער', 'aria-label': 'Minimize' });
    minBtn.innerHTML = '<svg viewBox="0 0 10 10"><line x1="1" y1="5" x2="9" y2="5" stroke-width="1.2" stroke-linecap="round"/></svg>';
    minBtn.addEventListener('click', () => {
      const host = getHostBridge();
      if (host.has('minimizeWindow')) void host.minimizeWindow();
    });

    const maxBtn = el('button', 'tok-win-btn tok-win-max', { type: 'button', title: 'הגדל/שחזר', 'aria-label': 'Maximize' });
    maxBtn.innerHTML = '<svg viewBox="0 0 10 10"><rect x="1.5" y="1.5" width="7" height="7" fill="none" stroke-width="1.1"/></svg>';
    maxBtn.addEventListener('click', () => {
      const host = getHostBridge();
      if (host.has('maximizeWindow')) void host.maximizeWindow();
    });

    const closeLabel = t('exitApp');
    const closeBtn = el('button', 'tok-win-btn tok-win-close', { type: 'button', title: closeLabel, 'aria-label': closeLabel });
    closeBtn.innerHTML = '<svg viewBox="0 0 10 10"><line x1="2" y1="2" x2="8" y2="8" stroke-width="1.2" stroke-linecap="round"/><line x1="8" y1="2" x2="2" y2="8" stroke-width="1.2" stroke-linecap="round"/></svg>';
    closeBtn.addEventListener('click', () => this.exitFromWindowButton());

    winControls.appendChild(minBtn);
    winControls.appendChild(maxBtn);
    winControls.appendChild(closeBtn);
    topStrip.appendChild(winControls);
    this.element.appendChild(topStrip);

    // ---- Body ----
    const body = el('div', 'tok-welcome-body');
    const card = el('div', 'tok-welcome-card tok-shelf');

    const head = el('header', 'tok-shelf-head');
    head.appendChild(appIcon(40, 26));
    head.appendChild(el('h1', undefined, { id: 'tok-welcome-h', 'data-modal-title': '' }, t('appName')));
    card.appendChild(head);

    const actions = el('div', 'tok-shelf-actions');
    actions.appendChild(button(t('shelfNewBook'), {
      className: 'tok-btn tok-btn-primary tok-shelf-big',
      icon: 'plus',
      attrs: { 'data-focus-key': 'new-book' },
      onClick: () => this.callbacks.onNewBook({ wordFirst: false })
    }));
    actions.appendChild(button(t('shelfOpenExistingBook'), {
      className: 'tok-btn tok-shelf-big',
      icon: 'folder',
      attrs: { 'data-focus-key': 'open-book' },
      onClick: () => this.callbacks.onOpenProject()
    }));
    card.appendChild(actions);

    const shelfHead = el('div', 'tok-shelf-bar');
    shelfHead.appendChild(el('h2', undefined, { id: 'tok-recent-h' }, t('shelfRecentBooks')));
    const searchWrap = el('label', 'tok-shelf-search');
    this.searchWrap = searchWrap;
    searchWrap.appendChild(icon('search', 14));
    const search = el('input', 'tok-input', {
      type: 'search',
      placeholder: t('shelfSearch'),
      'aria-label': t('shelfSearch'),
      'data-focus-key': 'shelf-search'
    }) as HTMLInputElement;
    search.value = this.query;
    search.addEventListener('input', () => {
      this.query = search.value;
      this.drawShelf();
    });
    searchWrap.appendChild(search);
    shelfHead.appendChild(searchWrap);
    card.appendChild(shelfHead);

    this.shelf = el('div', 'tok-shelf-grid', { role: 'list', 'aria-labelledby': 'tok-recent-h' });
    card.appendChild(this.shelf);
    this.drawShelf();

    body.appendChild(card);
    this.element.appendChild(body);

    const clockWrap = el('div', 'tok-welcome-clock', { 'aria-hidden': 'true' });
    this.clockTimeEl = el('div', 'tok-welcome-clock-time');
    this.clockDateEl = el('div', 'tok-welcome-clock-date');
    clockWrap.appendChild(this.clockTimeEl);
    clockWrap.appendChild(this.clockDateEl);
    this.element.appendChild(clockWrap);

    // ---- Footer: user guide, version, compact clock (narrow viewports), settings and about ----
    // Per project rules, Settings and About always sit at the physical bottom-left.
    const foot = el('footer', 'tok-welcome-foot');
    if (i18n.getLanguage() === 'en') {
      foot.style.flexDirection = 'row-reverse';
    }
    const guide = button(t('userGuide'), { className: 'tok-link', icon: 'help', iconSize: 15, onClick: () => this.callbacks.onOpenGuide?.() });
    foot.appendChild(guide);
    const verSpan = el('span');
    fillAppVersion(verSpan, (v) => tf('welcomeVersion', { v }));
    foot.appendChild(verSpan);
    this.footClockEl = el('span', 'tok-welcome-foot-clock', { 'aria-hidden': 'true' });
    foot.appendChild(this.footClockEl);
    foot.appendChild(el('span', 'tok-grow'));
    const corner = el('div', 'tok-shelf-corner');
    corner.appendChild(button(t('sidebarSettings'), { className: 'tok-link', attrs: { 'data-focus-key': 'settings' }, onClick: () => this.callbacks.onOpenSettings?.() }));
    corner.appendChild(button(t('sidebarAbout'), { className: 'tok-link', attrs: { 'data-focus-key': 'about' }, onClick: () => this.callbacks.onOpenAbout?.() }));
    foot.appendChild(corner);
    this.element.appendChild(foot);

    this.updateClock();
    if (this.clockTimer) clearInterval(this.clockTimer);
    this.clockTimer = setInterval(() => this.updateClock(), 15_000);
  }

  private drawShelf(): void {
    const shelf = this.shelf;
    if (!shelf) return;
    shelf.replaceChildren();
    const all = getRecentProjects();
    if (this.searchWrap) {
      this.searchWrap.style.display = all.length > 0 ? '' : 'none';
    }
    const q = this.query.trim().toLowerCase();
    const matches = all.filter((r) => !q || bookTitle(r).toLowerCase().includes(q) || (r.author || '').toLowerCase().includes(q));
    const list = q ? matches : matches.slice(0, SHELF_LIMIT);

    if (!list.length) {
      shelf.appendChild(el('div', 'tok-recent-empty', { role: 'listitem' }, t(all.length ? 'shelfNoMatch' : 'shelfEmpty')));
    }
    for (const rec of list) shelf.appendChild(this.bookCard(rec));

    if (all.length === 0) {
      const dropBtn = el('button', 'tok-dropzone tok-shelf-dropzone', { type: 'button', role: 'listitem', 'data-focus-key': 'shelf-more' });
      dropBtn.appendChild(icon('upload', 18));
      dropBtn.appendChild(el('span', undefined, undefined, t('shelfDropHint')));
      dropBtn.addEventListener('click', () => this.callbacks.onOpenProject());
      shelf.appendChild(dropBtn);
      return;
    }

    const more = el('button', 'tok-book tok-book-more', { type: 'button', role: 'listitem', 'data-focus-key': 'shelf-more' });
    more.appendChild(icon('upload', 18));
    more.appendChild(el('span', 'tok-book-more-label', undefined, t('shelfMoreBooks')));
    more.appendChild(el('span', 'tok-book-more-hint', undefined, t('shelfDropHintShort')));
    more.addEventListener('click', () => this.callbacks.onOpenProject());
    shelf.appendChild(more);
  }

  private renderTorahCoverFace(cover: HTMLElement, resolved: ResolvedBookCover): void {
    cover.classList.remove('tok-book-cover-real');
    cover.classList.add('tok-book-cover-torah');
    cover.setAttribute('data-binding', resolved.binding.id);

    const frame = el('div', 'tok-cover-frame');
    const emblem = el('div', 'tok-cover-ornament');
    emblem.innerHTML = torahCoverEmblemSvg(resolved.title);
    frame.appendChild(emblem);

    frame.appendChild(el('div', 'tok-cover-title', undefined, resolved.title));
    if (resolved.subtitle) {
      frame.appendChild(el('div', 'tok-cover-subtitle', undefined, resolved.subtitle));
    }
    frame.appendChild(el('div', 'tok-cover-rule'));
    if (resolved.author) {
      frame.appendChild(el('div', 'tok-cover-author', undefined, resolved.author));
    }
    cover.appendChild(frame);
  }

  private bookCard(rec: RecentProject): HTMLElement {
    const title = bookTitle(rec);
    const resolved = resolveRecentBookCover(rec);
    const item = el('div', 'tok-book', { role: 'listitem' });
    const open = el('button', 'tok-book-open', { type: 'button', title: rec.path || title, 'data-focus-key': `book-${rec.path || rec.name}` });

    const cover = el('div', 'tok-book-cover', {
      'aria-hidden': 'true',
      'data-binding': resolved.binding.id
    });
    cover.style.setProperty('--tok-cover-bg-top', resolved.binding.bgTop);
    cover.style.setProperty('--tok-cover-bg-bottom', resolved.binding.bgBottom);
    cover.style.setProperty('--tok-cover-spine', resolved.binding.spineBg);
    cover.style.setProperty('--tok-cover-foil', resolved.binding.foil);
    cover.style.setProperty('--tok-cover-foil-soft', resolved.binding.foilSoft);
    cover.style.setProperty('--tok-cover-ink', resolved.binding.ink);
    cover.style.setProperty('--tok-cover-ink-muted', resolved.binding.inkMuted);

    cover.appendChild(el('div', 'tok-cover-spine'));
    cover.appendChild(el('div', 'tok-cover-pages-edge'));

    if (resolved.kind === 'real' && resolved.imageSrc) {
      cover.classList.add('tok-book-cover-real');
      const img = el('img', 'tok-cover-real-img', {
        src: resolved.imageSrc,
        alt: resolved.title,
        referrerpolicy: 'no-referrer',
        loading: 'lazy'
      }) as HTMLImageElement;
      img.addEventListener('error', () => {
        img.remove();
        this.renderTorahCoverFace(cover, resolved);
      });
      cover.appendChild(img);
    } else {
      this.renderTorahCoverFace(cover, resolved);
    }

    open.appendChild(cover);
    const nameSpan = el('span', 'tok-book-name', undefined, title);
    open.appendChild(nameSpan);
    const pagesText = typeof rec.pages === 'number' && Number.isFinite(rec.pages)
      ? tf('welcomePagesCount', { n: rec.pages })
      : '';
    const metaText = [pagesText, rec.time].filter(Boolean).join(' · ');
    if (metaText) {
      open.appendChild(el('span', 'tok-book-meta', undefined, metaText));
    }
    open.addEventListener('click', () => {
      this.hide();
      this.callbacks.onOpenProject(rec.path || rec.name);
    });
    item.appendChild(open);

    const actions = el('div', 'tok-book-actions');
    const startInlineRename = () => {
      const input = el('input', 'tok-rename-input', { type: 'text', value: title, 'aria-label': t('shelfRename') }) as HTMLInputElement;
      let done = false;
      const finish = (save: boolean) => {
        if (done) return;
        done = true;
        const trimmed = input.value.trim();
        if (save && trimmed && trimmed !== title) renameRecentProject(rec.name, `${trimmed}.tok`);
        this.drawShelf();
      };
      input.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          finish(true);
        } else if (e.key === 'Escape') {
          e.preventDefault();
          finish(false);
        }
      });
      input.addEventListener('blur', () => finish(true));
      nameSpan.replaceWith(input);
      input.focus();
      input.select();
    };
    actions.appendChild(iconButton('edit', t('shelfRename'), startInlineRename, { size: 13 }));
    actions.appendChild(iconButton('close', t('shelfRemove'), async () => {
      const confirmed = await confirmDialog({
        title: t('shelfRemove'),
        message: tf('shelfRemoveConfirm', { name: title }),
        detail: t('shelfRemoveDetail'),
        confirmLabel: t('shelfRemove'),
        cancelLabel: t('shelfCancel'),
        danger: true
      });
      if (confirmed) {
        removeRecentProject(rec.path || rec.name);
        this.drawShelf();
      }
    }, { size: 13 }));
    item.appendChild(actions);
    return item;
  }

  /**
   * Shown when a book on the shelf no longer exists at its path: locate it or drop it from the shelf.
   */
  public showMissingFile(pathOrName: string): void {
    const rec = getRecentProjects().find((r) => r.path === pathOrName || r.name === pathOrName);
    const title = rec ? bookTitle(rec) : (pathOrName.split(/[\\/]/).pop() || pathOrName).replace(/\.tok$/i, '');
    if (!this.isVisible) this.show();

    const overlay = el('div', 'tok-overlay tok-open tok-confirm-overlay', { role: 'dialog', 'aria-modal': 'true' });
    overlay.dir = i18n.getDirection();
    const dialog = el('div', 'tok-dialog', { style: 'width:440px;max-width:calc(100vw - 48px);' });
    const head = el('div', 'tok-dialog-head');
    const headText = el('div', 'tok-dialog-head-text');
    const h = el('h2', undefined, { id: 'tok-missing-title' }, t('missingFileTitle'));
    headText.appendChild(h);
    head.appendChild(headText);
    dialog.appendChild(head);
    overlay.setAttribute('aria-labelledby', 'tok-missing-title');

    const bodyEl = el('div', 'tok-dialog-body', { style: 'flex-direction:column;gap:8px;padding:24px 28px;' });
    bodyEl.appendChild(el('p', undefined, { style: 'font-size:14px;line-height:1.55;' }, tf('missingFileBody', { name: title })));
    bodyEl.appendChild(el('p', 'tok-missing-path', { dir: 'ltr' }, pathOrName));
    dialog.appendChild(bodyEl);

    const finish = () => {
      document.removeEventListener('keydown', onKey, true);
      overlay.remove();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        finish();
      }
    };
    const foot = el('div', 'tok-dialog-foot');
    foot.appendChild(el('span', 'tok-grow'));
    foot.appendChild(button(t('missingFileRemove'), {
      className: 'tok-btn',
      onClick: () => {
        removeRecentProject(rec?.path || pathOrName);
        finish();
        this.drawShelf();
      }
    }));
    const locate = button(t('missingFileLocate'), {
      className: 'tok-btn tok-btn-primary',
      onClick: () => {
        removeRecentProject(rec?.path || pathOrName);
        finish();
        this.drawShelf();
        this.callbacks.onOpenProject();
      }
    });
    foot.appendChild(locate);
    dialog.appendChild(foot);
    overlay.appendChild(dialog);
    overlay.addEventListener('mousedown', (e) => {
      if (e.target === overlay) finish();
    });
    document.body.appendChild(overlay);
    document.addEventListener('keydown', onKey, true);
    locate.focus();
  }
}
