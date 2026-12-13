import { ModalController } from './ModalController';
import { el, button, iconButton, selectField, switchRow } from '../ui';
import { i18n } from '../i18n';

export interface MasterPageItem {
  id: string;
  name: string;
  based_on?: string | null;
  margin_top_mm?: number | null;
  margin_bottom_mm?: number | null;
  margin_inner_mm?: number | null;
  margin_outside_mm?: number | null;
  columns?: number | null;
  column_gap_pt?: number | null;
  suppress_running_header: boolean;
  suppress_page_number: boolean;
}

export interface MasterPagesModalCallbacks {
  getDocumentJson: () => {
    master_pages?: MasterPageItem[];
    sections?: Array<{ id: string; title: string; master_page_id?: string }>;
  };
  onApplyMasterPages: (
    masterPages: MasterPageItem[],
    sectionAssignments: Record<number, string>
  ) => void;
  onNotify?: (message: string) => void;
}

export class MasterPagesModal {
  public element: HTMLElement;
  private modal: ModalController;
  private callbacks: MasterPagesModalCallbacks;
  private isVisible = false;

  private masterPages: MasterPageItem[] = [];
  private selectedIdx = 0;
  private sections: Array<{ title: string; master_page_id: string }> = [];

  constructor(callbacks: MasterPagesModalCallbacks) {
    this.callbacks = callbacks;
    this.element = el('div', 'tok-overlay tok-master-pages-overlay');
    this.modal = new ModalController(this.element, () => this.hide(), { closeOnBackdrop: false, docked: true });
    i18n.onChange(() => {
      this.element.dir = i18n.getDirection();
      if (this.isVisible) this.render();
    });
  }

  public show(): void {
    const doc = this.callbacks.getDocumentJson();
    this.masterPages =
      Array.isArray(doc.master_pages) && doc.master_pages.length > 0
        ? doc.master_pages.map((m) => ({ ...m }))
        : [
            {
              id: 'default',
              name: 'עמוד אב ראשי',
              based_on: null,
              columns: 1,
              suppress_running_header: false,
              suppress_page_number: false,
            },
            {
              id: 'chapter-first',
              name: 'פתיחת פרק / שער',
              based_on: 'default',
              margin_top_mm: 32,
              suppress_running_header: true,
              suppress_page_number: false,
            },
            {
              id: 'two-column',
              name: 'גוף הספר (דו-טורי)',
              based_on: 'default',
              columns: 2,
              column_gap_pt: 16,
              suppress_running_header: false,
              suppress_page_number: false,
            },
          ];
    this.sections = (doc.sections || []).map((s, idx) => ({
      title: s.title || `מדור ${idx + 1}`,
      master_page_id: s.master_page_id || 'default',
    }));
    this.selectedIdx = 0;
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

  private addMasterPage(): void {
    const idx = this.masterPages.length + 1;
    this.masterPages.push({
      id: `master-${idx}`,
      name: `עמוד אב ${idx}`,
      based_on: 'default',
      suppress_running_header: false,
      suppress_page_number: false,
    });
    this.selectedIdx = this.masterPages.length - 1;
    this.render();
  }

  private applyChanges(): void {
    const assignments: Record<number, string> = {};
    this.sections.forEach((sec, idx) => {
      assignments[idx] = sec.master_page_id;
    });
    this.callbacks.onApplyMasterPages(this.masterPages, assignments);
    this.callbacks.onNotify?.('הגדרות עמודי האב נשמרו והוחלו על הספר');
    this.hide();
  }

  private render(): void {
    const focusKey = this.modal.captureFocus();
    this.element.innerHTML = '';

    const dialog = el('div', 'tok-dialog tok-modal-card', {
      style: 'max-width:740px;width:92%;margin:auto;',
    });

    const head = el('div', 'tok-modal-header', {
      style:
        'display:flex;align-items:center;justify-content:space-between;padding:16px 20px;border-bottom:1px solid var(--tok-border-subtle);',
    });
    const isHe = i18n.getLanguage() === 'he';
    head.appendChild(
      el(
        'h2',
        undefined,
        { 'data-modal-title': 'true', style: 'margin:0;font-size:17px;font-weight:700;' },
        isHe ? 'עמודי אב (Master Pages)' : 'Master Pages'
      )
    );
    head.appendChild(iconButton('close', isHe ? 'סגור' : 'Close', () => this.hide(), { size: 16 }));
    dialog.appendChild(head);

    const body = el('div', 'tok-modal-form', {
      dir: i18n.getDirection(),
      style: 'padding:16px 20px;display:grid;grid-template-columns:220px 1fr;gap:16px;max-height:74vh;overflow:auto;',
    });

    // Left list of Master Pages
    const listCol = el('div', undefined, {
      style: 'display:flex;flex-direction:column;gap:8px;border-inline-end:1px solid var(--tok-border-subtle);padding-inline-end:14px;',
    });
    listCol.appendChild(el('strong', undefined, { style: 'font-size:13px;' }, 'רשימת עמודי אב'));
    this.masterPages.forEach((mp, idx) => {
      const btn = el(
        'button',
        'tok-btn',
        {
          type: 'button',
          style: `text-align:start;justify-content:space-between;padding:8px 10px;border-radius:6px;border:1px solid ${
            idx === this.selectedIdx ? 'var(--tok-accent-primary)' : 'var(--tok-border-subtle)'
          };background:${idx === this.selectedIdx ? 'var(--tok-bg-surface-2)' : 'transparent'};`,
        },
        mp.name
      );
      btn.onclick = () => {
        this.selectedIdx = idx;
        this.render();
      };
      listCol.appendChild(btn);
    });
    listCol.appendChild(
      button('+ עמוד אב חדש', {
        className: 'tok-btn',
        onClick: () => this.addMasterPage(),
      })
    );
    body.appendChild(listCol);

    // Right editor
    const editCol = el('div', undefined, { style: 'display:flex;flex-direction:column;gap:10px;' });
    const cur = this.masterPages[this.selectedIdx];
    if (cur) {
      const nameField = el('div', 'tok-field');
      nameField.appendChild(el('label', 'tok-field-label', undefined, 'שם עמוד האב'));
      const nameIn = el('input', 'tok-input', { type: 'text', value: cur.name }) as HTMLInputElement;
      nameIn.oninput = () => {
        cur.name = nameIn.value;
      };
      nameField.appendChild(nameIn);
      editCol.appendChild(nameField);

      const basedOnOptions = [
        { value: '', label: 'ללא ירושה (עמוד בסיס)' },
        ...this.masterPages
          .filter((m) => m.id !== cur.id)
          .map((m) => ({ value: m.id, label: m.name })),
      ];
      editCol.appendChild(
        selectField(
          'מבוסס על (ירושה)',
          basedOnOptions,
          cur.based_on || '',
          (v) => {
            cur.based_on = v || null;
          }
        )
      );

      const numGrid = el('div', undefined, {
        style: 'display:grid;grid-template-columns:1fr 1fr;gap:10px;',
      });
      const mkNum = (label: string, val: number | null | undefined, onSet: (n: number | null) => void) => {
        const wrap = el('div', 'tok-field');
        wrap.appendChild(el('label', 'tok-field-label', undefined, label));
        const inp = el('input', 'tok-input', {
          type: 'number',
          value: val != null ? String(val) : '',
          placeholder: 'ברירת מחדל',
        }) as HTMLInputElement;
        inp.onchange = () => {
          const parsed = parseFloat(inp.value);
          onSet(Number.isFinite(parsed) ? parsed : null);
        };
        wrap.appendChild(inp);
        return wrap;
      };
      numGrid.appendChild(mkNum('שוליים עליונים (מ"מ)', cur.margin_top_mm, (v) => (cur.margin_top_mm = v)));
      numGrid.appendChild(mkNum('שוליים תחתונים (מ"מ)', cur.margin_bottom_mm, (v) => (cur.margin_bottom_mm = v)));
      numGrid.appendChild(mkNum('שוליים פנימיים (מ"מ)', cur.margin_inner_mm, (v) => (cur.margin_inner_mm = v)));
      numGrid.appendChild(mkNum('שוליים חיצוניים (מ"מ)', cur.margin_outside_mm, (v) => (cur.margin_outside_mm = v)));
      numGrid.appendChild(mkNum('מספר טורים', cur.columns, (v) => (cur.columns = v ? Math.max(1, Math.round(v)) : null)));
      numGrid.appendChild(mkNum('מרווח בין טורים (נק׳)', cur.column_gap_pt, (v) => (cur.column_gap_pt = v)));
      editCol.appendChild(numGrid);

      if (this.masterPages.length > 1 && cur.id !== 'default') {
        editCol.appendChild(
          button('מחק עמוד אב זה', {
            className: 'tok-btn tok-btn-sm',
            attrs: { style: 'color:var(--tok-status-error,#DC2626);align-self:flex-start;' },
            onClick: () => {
              const removedId = cur.id;
              this.masterPages.splice(this.selectedIdx, 1);
              for (const sec of this.sections) {
                if (sec.master_page_id === removedId) sec.master_page_id = this.masterPages[0]?.id || 'default';
              }
              this.selectedIdx = Math.max(0, this.selectedIdx - 1);
              this.render();
            },
          })
        );
      }

      editCol.appendChild(
        switchRow('הסתר כותרת רצה בעמוד אב זה', cur.suppress_running_header, (v) => {
          cur.suppress_running_header = v;
        })
      );
      editCol.appendChild(
        switchRow('הסתר מספור עמוד בעמוד אב זה', cur.suppress_page_number, (v) => {
          cur.suppress_page_number = v;
        })
      );

      if (this.sections.length > 0) {
        editCol.appendChild(
          el('strong', undefined, { style: 'font-size:13px;margin-top:6px;' }, 'שיוך מדורים/פרקים לעמודי אב')
        );
        const secList = el('div', undefined, {
          style: 'display:flex;flex-direction:column;gap:6px;max-height:140px;overflow:auto;',
        });
        this.sections.forEach((sec, sIdx) => {
          const row = el('div', undefined, {
            style: 'display:flex;align-items:center;justify-content:space-between;gap:8px;',
          });
          row.appendChild(el('span', undefined, { style: 'font-size:12px;' }, sec.title));
          const sel = el('select', 'tok-input', { style: 'width:190px;font-size:12px;' }) as HTMLSelectElement;
          for (const mp of this.masterPages) {
            const opt = el('option', undefined, { value: mp.id }, mp.name) as HTMLOptionElement;
            if (mp.id === sec.master_page_id) opt.selected = true;
            sel.appendChild(opt);
          }
          sel.onchange = () => {
            this.sections[sIdx].master_page_id = sel.value;
          };
          row.appendChild(sel);
          secList.appendChild(row);
        });
        editCol.appendChild(secList);
      }
    }
    body.appendChild(editCol);
    dialog.appendChild(body);

    const footer = el('div', 'tok-modal-footer', {
      style:
        'display:flex;justify-content:flex-end;gap:8px;padding:12px 20px;border-top:1px solid var(--tok-border-subtle);',
    });
    footer.appendChild(button('ביטול', { className: 'tok-btn', onClick: () => this.hide() }));
    footer.appendChild(
      button('החל עמודי אב', {
        className: 'tok-btn tok-btn-primary',
        onClick: () => this.applyChanges(),
      })
    );
    dialog.appendChild(footer);

    this.element.appendChild(dialog);
    this.modal.afterRender(focusKey);
  }
}
