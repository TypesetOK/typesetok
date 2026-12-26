import { ModalController } from './ModalController';
import { i18n, t } from '../i18n';
import { el, button, iconButton } from '../ui';
import {
  COMMUNITY_CATALOG,
  CommunityCatalogItem,
  CommunityItemKind,
  getCommunityItemAuthor,
  getCommunityItemDescription,
  getCommunityItemTags,
  getCommunityItemTitle,
  getInstalledCommunityIds,
  markCommunityItemInstalled,
} from '../services/communityCatalog';

export interface CommunityStoreModalCallbacks {
  onApplyTemplate: (item: CommunityCatalogItem) => void;
  onApplyGrepRecipe: (item: CommunityCatalogItem) => void;
  onInstallPlugin: (item: CommunityCatalogItem) => void;
  onNotify?: (message: string, kind?: 'info' | 'success' | 'error') => void;
}

export class CommunityStoreModal {
  public element: HTMLElement;
  private modal: ModalController;
  private callbacks: CommunityStoreModalCallbacks;
  private isVisible = false;
  private activeTab: CommunityItemKind = 'template';
  private searchQuery = '';
  private customItems: CommunityCatalogItem[] = [];

  constructor(callbacks: CommunityStoreModalCallbacks) {
    this.callbacks = callbacks;
    this.element = el('div', 'tok-overlay tok-community-store-overlay');
    this.modal = new ModalController(this.element, () => this.hide(), { closeOnBackdrop: true });
  }

  public show(): void {
    this.isVisible = true;
    this.element.dir = i18n.getDirection();
    this.render();
    this.element.classList.add('tok-open');
    this.modal.opened();
  }

  public hide(): void {
    if (!this.isVisible) return;
    this.isVisible = false;
    this.element.classList.remove('tok-open');
    this.modal.closed();
  }

  private handleInstallOrApply(item: CommunityCatalogItem): void {
    if (item.kind === 'template') {
      markCommunityItemInstalled(item.id);
      this.callbacks.onApplyTemplate(item);
      this.render();
    } else if (item.kind === 'grep') {
      markCommunityItemInstalled(item.id);
      this.callbacks.onApplyGrepRecipe(item);
      this.render();
    } else {
      this.callbacks.onInstallPlugin(item);
    }
  }

  private render(): void {
    const focusKey = this.modal.captureFocus();
    this.element.innerHTML = '';

    const dialog = el('div', 'tok-dialog tok-modal-card', {
      style: 'max-width:780px;width:94%;margin:auto;',
    });

    const head = el('div', 'tok-modal-header', {
      style:
        'display:flex;align-items:center;justify-content:space-between;padding:16px 20px;border-bottom:1px solid var(--tok-border-subtle);',
    });
    head.appendChild(
      el(
        'h2',
        undefined,
        { 'data-modal-title': 'true', style: 'margin:0;font-size:17px;font-weight:700;' },
        t('communityTitle')
      )
    );
    head.appendChild(iconButton('close', t('close'), () => this.hide(), { size: 16 }));
    dialog.appendChild(head);

    const body = el('div', 'tok-modal-form', {
      dir: i18n.getDirection(),
      style: 'padding:16px 20px;display:flex;flex-direction:column;gap:12px;max-height:76vh;overflow:auto;',
    });

    const topBar = el('div', undefined, {
      style: 'display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;',
    });
    const tabs = el('div', 'tok-seg tok-seg-compact');
    const mkTab = (kind: CommunityItemKind, label: string) => {
      const b = el(
        'button',
        'tok-seg-btn',
        { type: 'button', 'aria-pressed': String(this.activeTab === kind) },
        label
      );
      b.onclick = () => {
        this.activeTab = kind;
        this.render();
      };
      return b;
    };
    tabs.appendChild(mkTab('template', t('communityTabTemplates')));
    tabs.appendChild(mkTab('grep', t('communityTabGrep')));
    tabs.appendChild(mkTab('plugin', t('communityTabPlugins')));
    topBar.appendChild(tabs);

    const searchIn = el('input', 'tok-input', {
      type: 'search',
      value: this.searchQuery,
      placeholder: t('communitySearchPlaceholder'),
      style: 'width:220px;',
    }) as HTMLInputElement;
    searchIn.oninput = () => {
      this.searchQuery = searchIn.value;
      this.render();
    };
    topBar.appendChild(searchIn);
    body.appendChild(topBar);

    const lang = i18n.getLanguage();
    const installed = getInstalledCommunityIds();
    const q = this.searchQuery.trim().toLowerCase();
    const allItems = [...COMMUNITY_CATALOG, ...this.customItems].filter((i) => {
      if (i.kind !== this.activeTab) return false;
      if (!q) return true;
      return (
        getCommunityItemTitle(i, lang).toLowerCase().includes(q) ||
        getCommunityItemDescription(i, lang).toLowerCase().includes(q) ||
        getCommunityItemTags(i, lang).some((tag) => tag.toLowerCase().includes(q)) ||
        i.title.toLowerCase().includes(q) ||
        i.titleEn.toLowerCase().includes(q)
      );
    });

    const grid = el('div', undefined, {
      style: 'display:grid;grid-template-columns:1fr 1fr;gap:10px;',
    });

    if (allItems.length === 0) {
      grid.appendChild(
        el(
          'div',
          undefined,
          { style: 'grid-column:1 / -1;color:var(--tok-text-muted);text-align:center;padding:24px 0;' },
          t('communityEmpty')
        )
      );
    } else {
      for (const item of allItems) {
        const isInstalled = installed.has(item.id);
        const card = el('div', undefined, {
          style:
            'border:1px solid var(--tok-border-subtle);border-radius:8px;padding:12px;display:flex;flex-direction:column;gap:8px;background:var(--tok-bg-surface-2);',
        });
        const cardHead = el('div', undefined, {
          style: 'display:flex;justify-content:space-between;align-items:flex-start;gap:8px;',
        });
        cardHead.appendChild(el('strong', undefined, { style: 'font-size:14px;' }, getCommunityItemTitle(item, lang)));
        cardHead.appendChild(
          el(
            'span',
            undefined,
            { style: 'font-size:11px;color:var(--tok-text-muted);flex-shrink:0;' },
            `v${item.version}`
          )
        );
        card.appendChild(cardHead);
        card.appendChild(
          el('div', undefined, { style: 'font-size:12px;color:var(--tok-text-secondary);line-height:1.45;' }, getCommunityItemDescription(item, lang))
        );
        const meta = el('div', undefined, {
          style: 'display:flex;justify-content:space-between;align-items:center;margin-top:auto;padding-top:4px;',
        });
        meta.appendChild(
          el('span', undefined, { style: 'font-size:11px;color:var(--tok-text-muted);' }, getCommunityItemAuthor(item, lang))
        );
        const actionLabel =
          item.kind === 'template'
            ? t(isInstalled ? 'communityApplyTemplateAgain' : 'communityApplyTemplate')
            : item.kind === 'grep'
              ? t(isInstalled ? 'communityAddGrepAgain' : 'communityAddGrep')
              : lang === 'en'
                ? 'Manual install only'
                : 'התקנה ידנית בלבד';
        meta.appendChild(
          button(actionLabel, {
            className: isInstalled || item.kind === 'plugin' ? 'tok-btn' : 'tok-btn tok-btn-primary',
            onClick: () => this.handleInstallOrApply(item),
          })
        );
        card.appendChild(meta);
        grid.appendChild(card);
      }
    }

    body.appendChild(grid);
    dialog.appendChild(body);

    const footer = el('div', 'tok-modal-footer', {
      style:
        'display:flex;justify-content:flex-end;gap:8px;padding:12px 20px;border-top:1px solid var(--tok-border-subtle);',
    });
    footer.appendChild(button(t('close'), { className: 'tok-btn tok-btn-primary', onClick: () => this.hide() }));
    dialog.appendChild(footer);

    this.element.appendChild(dialog);
    this.modal.afterRender(focusKey);
  }
}
