import {
  VECTOR_ORNAMENTS,
  ORNAMENT_CATEGORY_LABELS,
  OrnamentCategory,
  renderInlineOrnamentSvg
} from 'tok-story-editor';
import { ModalController } from './ModalController';
import { i18n, t } from '../i18n';
import { el, button, iconButton } from '../ui';
import { getHostBridge } from '../platform/hostBridge.js';

export interface LocalOrnamentEntry {
  id: string;
  name: string;
  path: string;
  format: string;
  size_bytes: number;
}

const CATEGORY_ORDER: OrnamentCategory[] = ['flourish', 'rule', 'sacred', 'tailpiece'];

export class OrnamentsPickerModal {
  public element: HTMLElement;
  private modal: ModalController;
  private onSelect: (ornamentId: string, assetPath?: string) => void;
  private localEntries: LocalOrnamentEntry[] = [];
  private isVisible = false;
  private activeCategory: OrnamentCategory | 'all' = 'all';

  constructor(onSelect: (ornamentId: string, assetPath?: string) => void) {
    this.onSelect = onSelect;
    this.element = el('div', 'tok-overlay tok-ornaments-picker-overlay');
    this.modal = new ModalController(this.element, () => this.hide(), { closeOnBackdrop: true });
  }

  public async show(): Promise<void> {
    await this.loadLocal();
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

  private async loadLocal(): Promise<void> {
    try {
      const bridge = getHostBridge();
      const res = await bridge.listLocalOrnaments?.();
      if (Array.isArray(res)) {
        this.localEntries = res;
      }
    } catch {
      this.localEntries = [];
    }
  }

  private render(): void {
    const focusKey = this.modal.captureFocus();
    const isHe = i18n.getLanguage() === 'he';
    this.element.innerHTML = '';

    const dialog = el('div', 'tok-dialog tok-modal-card tok-ornaments-picker-dialog');
    const head = el('div', 'tok-modal-header tok-ornaments-picker-header');
    head.appendChild(
      el('h2', undefined, { 'data-modal-title': 'true', style: 'margin:0;font-size:17px;font-weight:700;' }, t('ornamentsTitle'))
    );
    head.appendChild(iconButton('close', t('close'), () => this.hide(), { size: 16 }));
    dialog.appendChild(head);

    const body = el('div', 'tok-modal-body tok-ornaments-picker-body', { dir: i18n.getDirection() });

    // Category filter bar
    const filterBar = el('div', 'tok-ornament-cat-bar');
    const allBtn = button(isHe ? 'הכל' : 'All', {
      className: `tok-btn tok-btn-sm ${this.activeCategory === 'all' ? 'tok-btn-primary' : 'tok-btn-secondary'}`,
      attrs: { 'data-ornament-filter': 'all' },
      onClick: () => {
        this.activeCategory = 'all';
        this.render();
      }
    });
    filterBar.appendChild(allBtn);

    for (const cat of CATEGORY_ORDER) {
      const label = isHe ? ORNAMENT_CATEGORY_LABELS[cat].he : ORNAMENT_CATEGORY_LABELS[cat].en;
      filterBar.appendChild(
        button(label, {
          className: `tok-btn tok-btn-sm ${this.activeCategory === cat ? 'tok-btn-primary' : 'tok-btn-secondary'}`,
          attrs: { 'data-ornament-filter': cat },
          onClick: () => {
            this.activeCategory = cat;
            this.render();
          }
        })
      );
    }
    body.appendChild(filterBar);

    // Built-in vector ornament cards
    const catsToShow = this.activeCategory === 'all' ? CATEGORY_ORDER : [this.activeCategory];
    for (const cat of catsToShow) {
      const items = VECTOR_ORNAMENTS.filter((o) => o.category === cat);
      if (items.length === 0) continue;

      const sectionTitle = isHe ? ORNAMENT_CATEGORY_LABELS[cat].he : ORNAMENT_CATEGORY_LABELS[cat].en;
      body.appendChild(el('div', 'tok-ornament-cat-heading', undefined, sectionTitle));

      const grid = el('div', 'tok-ornament-picker-grid');
      for (const item of items) {
        const card = document.createElement('button');
        card.type = 'button';
        card.className = 'tok-ornament-picker-card';
        card.setAttribute('data-ornament-pick', item.id);
        card.title = isHe ? item.labelHe : item.labelEn;

        const preview = el('div', 'tok-ornament-picker-preview');
        preview.innerHTML = renderInlineOrnamentSvg(item.id, { className: 'tok-ornament-picker-svg' });
        card.appendChild(preview);

        const caption = el('span', 'tok-ornament-picker-label', undefined, isHe ? item.labelHe : item.labelEn);
        card.appendChild(caption);

        card.addEventListener('click', () => {
          this.onSelect(item.id);
          this.hide();
        });
        grid.appendChild(card);
      }
      body.appendChild(grid);
    }

    // Local custom assets
    body.appendChild(el('div', 'tok-ornament-cat-heading', { style: 'margin-top:8px;' }, t('ornamentsLocalHeader')));
    if (this.localEntries.length === 0) {
      body.appendChild(el('div', 'tok-muted-note', undefined, t('ornamentsLocalEmpty')));
    } else {
      const localList = el('div', 'tok-ornament-local-list');
      for (const entry of this.localEntries) {
        localList.appendChild(
          button(`${entry.name} (.${entry.format})`, {
            className: 'tok-btn tok-btn-sm tok-btn-secondary',
            onClick: () => {
              this.onSelect(entry.id, entry.path);
              this.hide();
            }
          })
        );
      }
      body.appendChild(localList);
    }

    const actions = el('div', 'tok-ornament-picker-actions');
    actions.appendChild(
      button(t('ornamentsImportBtn'), {
        className: 'tok-btn tok-btn-primary tok-btn-sm',
        onClick: async () => {
          try {
            const bridge = getHostBridge();
            const picked = await bridge.showImportDialog({
              filters: [{ name: 'Images', extensions: ['png', 'jpg', 'jpeg', 'svg'] }]
            });
            if (picked) {
              await bridge.importLocalOrnament?.(picked);
              await this.loadLocal();
              this.render();
            }
          } catch {
            // User canceled dialog
          }
        }
      })
    );
    actions.appendChild(
      button(t('close'), {
        className: 'tok-btn tok-btn-secondary tok-btn-sm',
        onClick: () => this.hide()
      })
    );
    body.appendChild(actions);

    dialog.appendChild(body);
    this.element.appendChild(dialog);
    this.modal.afterRender(focusKey);
  }
}
