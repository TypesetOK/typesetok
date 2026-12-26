import { ModalController } from './ModalController';
import { el, button, iconButton, selectField, switchRow } from '../ui';
import { i18n, t, tf } from '../i18n';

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
    this.modal = new ModalController(this.element, () => this.hide(), { closeOnBackdrop: true });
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
              name: t('masterPagesDefaultMain'),
              based_on: null,
              columns: 1,
              suppress_running_header: false,
              suppress_page_number: false,
            },
            {
              id: 'chapter-first',
              name: t('masterPagesDefaultChapter'),
              based_on: 'default',
              margin_top_mm: 32,
              suppress_running_header: true,
              suppress_page_number: false,
            },
            {
              id: 'two-column',
              name: t('masterPagesDefaultTwoCol'),
              based_on: 'default',
              columns: 2,
              column_gap_pt: 16,
              suppress_running_header: false,
              suppress_page_number: false,
            },
          ];
    this.sections = (doc.sections || []).map((s, idx) => ({
      title: s.title || tf('masterPagesSectionFallback', { n: idx + 1 }),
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
      name: tf('masterPagesNewName', { n: idx }),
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
    this.callbacks.onNotify?.(t('masterPagesSaved'));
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
    head.appendChild(
      el(
        'h2',
        undefined,
        { 'data-modal-title': 'true', style: 'margin:0;font-size:17px;font-weight:700;' },
        t('masterPagesTitle')
      )
    );
    head.appendChild(iconButton('close', t('close'), () => this.hide(), { size: 16 }));
    dialog.appendChild(head);

    const body = el('div', 'tok-modal-form tok-split-editor-body', {
      dir: i18n.getDirection(),
    });

    const listCol = el('div', 'tok-split-editor-list');
    listCol.appendChild(el('strong', undefined, { style: 'font-size:13px;' }, t('masterPagesListTitle')));
    this.masterPages.forEach((mp, idx) => {
      const btn = el(
        'button',
        'tok-btn',
        {
          type: 'button',
          'data-focus-key': `mp-${idx}`,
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
      button(t('masterPagesAddBtn'), {
        className: 'tok-btn',
        onClick: () => this.addMasterPage(),
      })
    );
    body.appendChild(listCol);

    const editCol = el('div', undefined, { style: 'display:flex;flex-direction:column;gap:10px;' });
    const cur = this.masterPages[this.selectedIdx];
    if (cur) {
      const nameField = el('div', 'tok-field');
      nameField.appendChild(el('label', 'tok-field-label', undefined, t('masterPagesNameLabel')));
      const nameIn = el('input', 'tok-input', { type: 'text', value: cur.name }) as HTMLInputElement;
      nameIn.oninput = () => {
        cur.name = nameIn.value;
      };
      nameField.appendChild(nameIn);
      editCol.appendChild(nameField);

      const basedOnOptions = [
        { value: '', label: t('masterPagesBasedOnNone') },
        ...this.masterPages
          .filter((m) => m.id !== cur.id)
          .map((m) => ({ value: m.id, label: m.name })),
      ];
      editCol.appendChild(
        selectField(
          t('masterPagesBasedOnLabel'),
          basedOnOptions,
          cur.based_on || '',
          (v) => {
            cur.based_on = v || null;
          }
        )
      );

      const numGrid = el('div', 'tok-two-col-grid');
      const mkNum = (label: string, val: number | null | undefined, onSet: (n: number | null) => void) => {
        const wrap = el('div', 'tok-field');
        wrap.appendChild(el('label', 'tok-field-label', undefined, label));
        const inp = el('input', 'tok-input', {
          type: 'number',
          value: val != null ? String(val) : '',
          placeholder: t('masterPagesDefaultPlaceholder'),
        }) as HTMLInputElement;
        inp.onchange = () => {
          const parsed = parseFloat(inp.value);
          onSet(Number.isFinite(parsed) ? parsed : null);
        };
        wrap.appendChild(inp);
        return wrap;
      };
      numGrid.appendChild(mkNum(t('masterPagesMarginTop'), cur.margin_top_mm, (v) => (cur.margin_top_mm = v)));
      numGrid.appendChild(mkNum(t('masterPagesMarginBottom'), cur.margin_bottom_mm, (v) => (cur.margin_bottom_mm = v)));
      numGrid.appendChild(mkNum(t('masterPagesMarginInner'), cur.margin_inner_mm, (v) => (cur.margin_inner_mm = v)));
      numGrid.appendChild(mkNum(t('masterPagesMarginOuter'), cur.margin_outside_mm, (v) => (cur.margin_outside_mm = v)));
      numGrid.appendChild(mkNum(t('masterPagesColumns'), cur.columns, (v) => (cur.columns = v ? Math.max(1, Math.round(v)) : null)));
      numGrid.appendChild(mkNum(t('masterPagesColGap'), cur.column_gap_pt, (v) => (cur.column_gap_pt = v)));
      editCol.appendChild(numGrid);

      if (this.masterPages.length > 1 && cur.id !== 'default') {
        editCol.appendChild(
          button(t('masterPagesDeleteBtn'), {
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
        switchRow(t('masterPagesSuppressHeader'), cur.suppress_running_header, (v) => {
          cur.suppress_running_header = v;
        })
      );
      editCol.appendChild(
        switchRow(t('masterPagesSuppressFolio'), cur.suppress_page_number, (v) => {
          cur.suppress_page_number = v;
        })
      );

      if (this.sections.length > 0) {
        editCol.appendChild(
          el('strong', undefined, { style: 'font-size:13px;margin-top:6px;' }, t('masterPagesAssignTitle'))
        );
        const secList = el('div', undefined, {
          style: 'display:flex;flex-direction:column;gap:6px;max-height:140px;overflow:auto;',
        });
        this.sections.forEach((sec, sIdx) => {
          const row = el('div', undefined, {
            style: 'display:flex;align-items:center;justify-content:space-between;gap:8px;',
          });
          row.appendChild(el('span', undefined, { style: 'font-size:12px;' }, sec.title));
          const sel = el('select', 'tok-select tok-select-sm', { style: 'flex:0 1 190px;min-width:120px;max-width:100%;font-size:12px;' }) as HTMLSelectElement;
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
    footer.appendChild(button(t('tableEditorCancel'), { className: 'tok-btn', onClick: () => this.hide() }));
    footer.appendChild(
      button(t('masterPagesApplyBtn'), {
        className: 'tok-btn tok-btn-primary',
        onClick: () => this.applyChanges(),
      })
    );
    dialog.appendChild(footer);

    this.element.appendChild(dialog);
    this.modal.afterRender(focusKey);
  }
}
