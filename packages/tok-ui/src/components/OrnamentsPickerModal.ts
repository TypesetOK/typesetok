import { ModalController } from './ModalController';
import { el, button } from '../ui';
import { getHostBridge } from '../platform/hostBridge.js';

export interface LocalOrnamentEntry {
  id: string;
  name: string;
  path: string;
  format: string;
  size_bytes: number;
}

const BUILTIN_ORNAMENTS: Array<{ id: string; label: string }> = [
  { id: 'menorah_divider', label: 'עיטור אמצעי קלאסי' },
  { id: 'crown_torah', label: 'כתר תורה' },
  { id: 'floral_parasha', label: 'עיטור פרשה / פרחים' },
  { id: 'star_tailpiece', label: 'כוכב סיום חבורה' },
  { id: 'folio_cartouche', label: 'מסגרת קרטוש' },
];

export class OrnamentsPickerModal {
  private modal: ModalController;
  private onSelect: (ornamentId: string, assetPath?: string) => void;
  private localEntries: LocalOrnamentEntry[] = [];

  constructor(onSelect: (ornamentId: string, assetPath?: string) => void) {
    this.onSelect = onSelect;
    this.modal = new ModalController({
      id: 'tok-ornaments-picker-modal',
      title: 'ספריית עיטורים מקומית (PNG / JPEG / SVG)',
      maxWidth: '520px',
    });
  }

  public async show(): Promise<void> {
    await this.loadLocal();
    this.render();
    this.modal.open();
  }

  private async loadLocal(): Promise<void> {
    try {
      const bridge = getHostBridge();
      const res = await bridge.invoke?.<LocalOrnamentEntry[]>('tok_list_local_ornaments');
      if (Array.isArray(res)) {
        this.localEntries = res;
      }
    } catch {
      this.localEntries = [];
    }
  }

  private render(): void {
    const body = el('div', undefined, { dir: 'rtl', style: 'display:flex;flex-direction:column;gap:12px;' });

    body.appendChild(el('div', 'tok-inspector-sub', undefined, 'עיטורים מובנים לספרי קודש'));
    const builtinGrid = el('div', undefined, { style: 'display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px;' });
    for (const item of BUILTIN_ORNAMENTS) {
      builtinGrid.appendChild(button(item.label, {
        className: 'tok-btn tok-btn-secondary tok-btn-sm',
        onClick: () => {
          this.onSelect(item.id);
          this.modal.close();
        }
      }));
    }
    body.appendChild(builtinGrid);

    body.appendChild(el('div', 'tok-inspector-sub', { style: 'margin-top:4px;' }, 'עיטורים מקומיים מהמחשב (PNG / JPEG / SVG)'));
    if (this.localEntries.length === 0) {
      body.appendChild(el('div', 'tok-muted-note', undefined, 'לא נמצאו עיטורים בתיקייה המקומית. ניתן לייבא קובץ מהמחשב.'));
    } else {
      const localList = el('div', undefined, { style: 'display:flex;flex-direction:column;gap:6px;max-height:180px;overflow:auto;' });
      for (const entry of this.localEntries) {
        localList.appendChild(button(`${entry.name} (.${entry.format})`, {
          className: 'tok-btn tok-btn-sm',
          onClick: () => {
            this.onSelect(entry.id, entry.path);
            this.modal.close();
          }
        }));
      }
      body.appendChild(localList);
    }

    const actions = el('div', undefined, { style: 'display:flex;justify-content:space-between;gap:8px;margin-top:8px;' });
    actions.appendChild(button('ייבא עיטור מקובץ...', {
      className: 'tok-btn tok-btn-primary tok-btn-sm',
      onClick: async () => {
        try {
          const bridge = getHostBridge();
          const picked = await bridge.invoke?.<string | null>('tok_show_import_dialog');
          if (picked) {
            await bridge.invoke?.('tok_import_local_ornament', { filePath: picked });
            await this.loadLocal();
            this.render();
          }
        } catch {
          // Ignore cancel
        }
      }
    }));
    actions.appendChild(button('סגור', {
      className: 'tok-btn tok-btn-secondary tok-btn-sm',
      onClick: () => this.modal.close()
    }));
    body.appendChild(actions);

    this.modal.setBody(body);
  }
}
