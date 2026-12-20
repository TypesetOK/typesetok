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

const BUILTIN_ORNAMENTS: Array<{ id: string; labelKey: string }> = [
  { id: 'menorah_divider', labelKey: 'ornamentMenorah' },
  { id: 'crown_torah', labelKey: 'ornamentCrown' },
  { id: 'floral_parasha', labelKey: 'ornamentFloral' },
  { id: 'star_tailpiece', labelKey: 'ornamentStar' },
  { id: 'folio_cartouche', labelKey: 'ornamentCartouche' },
];

export class OrnamentsPickerModal {
  public element: HTMLElement;
  private modal: ModalController;
  private onSelect: (ornamentId: string, assetPath?: string) => void;
  private localEntries: LocalOrnamentEntry[] = [];
  private isVisible = false;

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
    this.element.innerHTML = '';

    const dialog = el('div', 'tok-dialog tok-modal-card', {
      style: 'max-width:520px;width:90%;max-height:88vh;margin:auto;'
    });
    const head = el('div', 'tok-modal-header', {
      style: 'display:flex;align-items:center;justify-content:space-between;padding:16px 20px;border-bottom:1px solid var(--tok-border-subtle);'
    });
    head.appendChild(el('h2', undefined, { 'data-modal-title': 'true', style: 'margin:0;font-size:17px;font-weight:700;' }, t('ornamentsTitle')));
    head.appendChild(iconButton('close', t('close'), () => this.hide(), { size: 16 }));
    dialog.appendChild(head);

    const body = el('div', 'tok-modal-body', { dir: i18n.getDirection(), style: 'padding:16px 20px;display:flex;flex-direction:column;gap:12px;' });

    body.appendChild(el('div', 'tok-inspector-sub', undefined, t('ornamentsBuiltinHeader')));
    const builtinGrid = el('div', undefined, { style: 'display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px;' });
    for (const item of BUILTIN_ORNAMENTS) {
      builtinGrid.appendChild(button(t(item.labelKey), {
        className: 'tok-btn tok-btn-secondary tok-btn-sm',
        onClick: () => {
          this.onSelect(item.id);
          this.hide();
        }
      }));
    }
    body.appendChild(builtinGrid);

    body.appendChild(el('div', 'tok-inspector-sub', { style: 'margin-top:4px;' }, t('ornamentsLocalHeader')));
    if (this.localEntries.length === 0) {
      body.appendChild(el('div', 'tok-muted-note', undefined, t('ornamentsLocalEmpty')));
    } else {
      const localList = el('div', undefined, { style: 'display:flex;flex-direction:column;gap:6px;max-height:180px;overflow:auto;' });
      for (const entry of this.localEntries) {
        localList.appendChild(button(`${entry.name} (.${entry.format})`, {
          className: 'tok-btn tok-btn-sm',
          onClick: () => {
            this.onSelect(entry.id, entry.path);
            this.hide();
          }
        }));
      }
      body.appendChild(localList);
    }

    const actions = el('div', undefined, { style: 'display:flex;justify-content:space-between;gap:8px;margin-top:8px;' });
    actions.appendChild(button(t('ornamentsImportBtn'), {
      className: 'tok-btn tok-btn-primary tok-btn-sm',
      onClick: async () => {
        try {
          const bridge = getHostBridge();
          const picked = await bridge.showImportDialog({
            filters: [{ name: 'Images', extensions: ['png', 'jpg', 'jpeg', 'svg'] }],
          });
          if (picked) {
            await bridge.importLocalOrnament?.(picked);
            await this.loadLocal();
            this.render();
          }
        } catch {
          // Ignore cancel
        }
      }
    }));
    actions.appendChild(button(t('close'), {
      className: 'tok-btn tok-btn-secondary tok-btn-sm',
      onClick: () => this.hide()
    }));
    body.appendChild(actions);

    dialog.appendChild(body);
    this.element.appendChild(dialog);
    this.modal.afterRender(focusKey);
  }
}
