import { t, i18n, Language } from '../i18n';
import { el, icon, iconButton, button } from '../ui';
import { ModalController } from './ModalController';
import { UpdatesStateManager } from '../updates/updatesManager';
import { ChangelogEntry, HighlightCard } from '../updates/types';
import { IconName } from '../icons';

export interface MajorUpdateModalCallbacks {
  onClose: () => void;
  onExploreAll: () => void;
}

export class MajorUpdateModal {
  public element: HTMLElement;
  private callbacks: MajorUpdateModalCallbacks;
  private isVisible = false;
  private renderedKey = '';
  private modal: ModalController;
  private stateManager: UpdatesStateManager;
  private currentEntry?: ChangelogEntry;

  constructor(callbacks: MajorUpdateModalCallbacks, customManager?: UpdatesStateManager) {
    this.callbacks = callbacks;
    this.stateManager = customManager || UpdatesStateManager.getInstance();
    this.element = el('div', 'tok-overlay tok-major-update-overlay');

    this.modal = new ModalController(this.element, () => this.hide(), { closeOnBackdrop: false });

    i18n.onChange(() => {
      this.renderedKey = '';
      if (this.isVisible) this.render();
    });
  }

  public show(targetVersion?: string): void {
    if (targetVersion) {
      this.currentEntry = this.stateManager.getEntry(targetVersion);
    } else {
      this.currentEntry = this.stateManager.getLatestMajorEntry() || this.stateManager.getLatestEntry();
    }

    if (!this.currentEntry) return;

    this.isVisible = true;
    this.element.classList.add('tok-open');
    const nextKey = `${this.currentEntry.version}|${i18n.getLanguage()}`;
    if (this.renderedKey !== nextKey) {
      this.render();
    }
    this.modal.opened();
  }

  public hide(): void {
    if (!this.isVisible) return;

    if (this.currentEntry) {
      this.stateManager.markVersionAsSeen(this.currentEntry.version);
    }

    this.isVisible = false;
    this.element.classList.remove('tok-open');
    this.modal.closed();
    this.callbacks.onClose();
  }

  public isOpen(): boolean {
    return this.isVisible;
  }

  public render(): void {
    if (!this.currentEntry) return;

    const focusKey = this.modal.captureFocus();
    this.renderedKey = `${this.currentEntry.version}|${i18n.getLanguage()}`;
    this.element.innerHTML = '';
    this.element.dir = i18n.getDirection();
    const lang: Language = i18n.getLanguage();

    const dialog = el('div', 'tok-dialog tok-major-dialog');
    dialog.setAttribute('role', 'dialog');
    dialog.setAttribute('aria-modal', 'false');
    dialog.setAttribute('aria-label', t('whatsNewMajorTitle'));

    // Compact header
    const head = el('header', 'tok-major-head');
    const headTitleWrap = el('div', 'tok-major-head-row');
    headTitleWrap.appendChild(el('span', 'tok-major-version-pill', { dir: 'ltr' }, `v${this.currentEntry.version}`));
    headTitleWrap.appendChild(el('h2', 'tok-major-head-title', { 'data-modal-title': '' }, t('whatsNewMajorTitle')));
    head.appendChild(headTitleWrap);

    head.appendChild(iconButton('close', t('aboutClose'), () => this.hide(), {
      attrs: { 'data-focus-key': 'close-x' }
    }));
    dialog.appendChild(head);

    // Compact body: only major highlights (never full commit/fix list)
    const body = el('div', 'tok-major-body');
    const mainTitle = el('div', 'tok-major-main-title', undefined, this.currentEntry.title[lang] || this.currentEntry.title.en);
    if (mainTitle.textContent) {
      body.appendChild(mainTitle);
    }

    const highlights = this.currentEntry.highlights || [];
    if (highlights.length > 0) {
      const list = el('ul', 'tok-major-list');
      for (const cardData of highlights.slice(0, 3)) {
        list.appendChild(this.createShowcaseCard(cardData, lang));
      }
      body.appendChild(list);
    } else {
      const summaryText = this.currentEntry.summary[lang] || this.currentEntry.summary.en;
      if (summaryText) {
        body.appendChild(el('p', 'tok-major-summary', undefined, summaryText));
      }
    }

    dialog.appendChild(body);

    // Compact footer
    const foot = el('footer', 'tok-major-foot');
    const exploreBtn = button(t('whatsNewExploreAll'), {
      className: 'tok-btn tok-btn-sm',
      attrs: { 'data-focus-key': 'explore-all' },
      onClick: () => {
        this.hide();
        this.callbacks.onExploreAll();
      }
    });
    foot.appendChild(exploreBtn);

    foot.appendChild(el('span', 'tok-grow'));

    const gotItBtn = button(t('whatsNewGotIt'), {
      className: 'tok-btn tok-btn-primary tok-btn-sm',
      attrs: { 'data-focus-key': 'got-it' },
      onClick: () => this.hide()
    });
    foot.appendChild(gotItBtn);

    dialog.appendChild(foot);
    this.element.appendChild(dialog);

    this.modal.afterRender(focusKey);
  }

  private createShowcaseCard(card: HighlightCard, lang: Language): HTMLElement {
    const item = el('li', 'tok-major-item');
    item.appendChild(icon((card.icon as IconName) || 'sparkle', 14));
    const textWrap = el('div', 'tok-major-item-text');
    textWrap.appendChild(el('strong', 'tok-major-item-title', undefined, card.title[lang] || card.title.en));
    const desc = card.description[lang] || card.description.en;
    if (desc) {
      textWrap.appendChild(el('span', 'tok-major-item-desc', undefined, desc));
    }
    item.appendChild(textWrap);
    return item;
  }
}
