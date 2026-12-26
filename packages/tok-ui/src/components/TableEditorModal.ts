import { ModalController } from './ModalController';
import { el, button, iconButton, selectField } from '../ui';
import { i18n, t } from '../i18n';

export interface TableCellData {
  text: string;
  shading_color?: string;
}

export interface TableRowData {
  cells: TableCellData[];
  is_header: boolean;
}

export interface TableMergeData {
  row: number;
  col: number;
  row_span: number;
  col_span: number;
}

export interface TableBlockData {
  rows: TableRowData[];
  col_widths: number[];
  rules: 'All' | 'RowsOnly' | 'None';
  merges: TableMergeData[];
}

export interface TableEditorModalCallbacks {
  getTables: () => Array<{ paragraphId: string; label: string; table: TableBlockData }>;
  onSaveTable: (paragraphId: string | null, table: TableBlockData) => void;
  onNotify?: (message: string) => void;
}

export class TableEditorModal {
  public element: HTMLElement;
  private modal: ModalController;
  private callbacks: TableEditorModalCallbacks;
  private isVisible = false;

  private existingTables: Array<{ paragraphId: string; label: string; table: TableBlockData }> = [];
  private targetParagraphId: string | null = null;
  private table: TableBlockData = this.createEmptyTable();
  private selStart: { r: number; c: number } | null = null;
  private selEnd: { r: number; c: number } | null = null;

  constructor(callbacks: TableEditorModalCallbacks) {
    this.callbacks = callbacks;
    this.element = el('div', 'tok-overlay tok-table-editor-overlay');
    this.modal = new ModalController(this.element, () => this.hide(), { closeOnBackdrop: true });
    i18n.onChange(() => {
      this.element.dir = i18n.getDirection();
      if (this.isVisible) this.render();
    });
  }

  private createEmptyTable(): TableBlockData {
    return {
      rows: [
        {
          is_header: true,
          cells: [
            { text: t('tableEditorDefaultColA') },
            { text: t('tableEditorDefaultColB') },
            { text: t('tableEditorDefaultColC') },
          ],
        },
        { is_header: false, cells: [{ text: '' }, { text: '' }, { text: '' }] },
        { is_header: false, cells: [{ text: '' }, { text: '' }, { text: '' }] },
      ],
      col_widths: [],
      rules: 'All',
      merges: [],
    };
  }

  public show(): void {
    this.existingTables = this.callbacks.getTables();
    if (this.existingTables.length > 0) {
      this.targetParagraphId = this.existingTables[0].paragraphId;
      this.table = JSON.parse(JSON.stringify(this.existingTables[0].table)) as TableBlockData;
    } else {
      this.targetParagraphId = null;
      this.table = this.createEmptyTable();
    }
    this.selStart = { r: 0, c: 0 };
    this.selEnd = { r: 0, c: 0 };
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

  private colCount(): number {
    return this.table.rows[0]?.cells.length || 3;
  }

  private addRow(): void {
    const cols = this.colCount();
    this.table.rows.push({
      is_header: false,
      cells: Array.from({ length: cols }, () => ({ text: '' })),
    });
    this.render();
  }

  private deleteSelectedRow(): void {
    if (this.table.rows.length <= 1) return;
    const r = this.selStart ? Math.min(this.selStart.r, this.table.rows.length - 1) : this.table.rows.length - 1;
    this.table.rows.splice(r, 1);
    this.table.merges = (this.table.merges || [])
      .filter((m) => !(r >= m.row && r < m.row + m.row_span))
      .map((m) => (m.row > r ? { ...m, row: m.row - 1 } : m));
    const clampedR = Math.max(0, Math.min(r, this.table.rows.length - 1));
    this.selStart = { r: clampedR, c: this.selStart?.c ?? 0 };
    this.selEnd = { ...this.selStart };
    this.render();
  }

  private addColumn(): void {
    for (const row of this.table.rows) {
      row.cells.push({ text: '' });
    }
    if (this.table.col_widths.length > 0) {
      const equal = 1 / this.colCount();
      this.table.col_widths = Array.from({ length: this.colCount() }, () => Number(equal.toFixed(3)));
    }
    this.render();
  }

  private deleteSelectedColumn(): void {
    const cols = this.colCount();
    if (cols <= 1) return;
    const c = this.selStart ? Math.min(this.selStart.c, cols - 1) : cols - 1;
    for (const row of this.table.rows) {
      row.cells.splice(c, 1);
    }
    if (this.table.col_widths.length === cols) {
      this.table.col_widths.splice(c, 1);
      const sum = this.table.col_widths.reduce((a, b) => a + b, 0);
      if (sum > 0) {
        this.table.col_widths = this.table.col_widths.map((w) => Number((w / sum).toFixed(3)));
      }
    }
    this.table.merges = (this.table.merges || [])
      .filter((m) => !(c >= m.col && c < m.col + m.col_span))
      .map((m) => (m.col > c ? { ...m, col: m.col - 1 } : m));
    const clampedC = Math.max(0, Math.min(c, this.colCount() - 1));
    this.selStart = { r: this.selStart?.r ?? 0, c: clampedC };
    this.selEnd = { ...this.selStart };
    this.render();
  }

  private mergeSelected(): void {
    if (!this.selStart || !this.selEnd) return;
    const r0 = Math.min(this.selStart.r, this.selEnd.r);
    const r1 = Math.max(this.selStart.r, this.selEnd.r);
    const c0 = Math.min(this.selStart.c, this.selEnd.c);
    const c1 = Math.max(this.selStart.c, this.selEnd.c);
    const row_span = r1 - r0 + 1;
    const col_span = c1 - c0 + 1;
    if (row_span === 1 && col_span === 1) return;

    this.table.merges = (this.table.merges || []).filter(
      (m) => m.row + m.row_span <= r0 || m.row > r1 || m.col + m.col_span <= c0 || m.col > c1
    );
    this.table.merges.push({ row: r0, col: c0, row_span, col_span });
    this.render();
  }

  private unmergeAll(): void {
    this.table.merges = [];
    this.render();
  }

  private isCellSelected(r: number, c: number): boolean {
    if (!this.selStart || !this.selEnd) return false;
    const r0 = Math.min(this.selStart.r, this.selEnd.r);
    const r1 = Math.max(this.selStart.r, this.selEnd.r);
    const c0 = Math.min(this.selStart.c, this.selEnd.c);
    const c1 = Math.max(this.selStart.c, this.selEnd.c);
    return r >= r0 && r <= r1 && c >= c0 && c <= c1;
  }

  private render(): void {
    const focusKey = this.modal.captureFocus();
    this.element.innerHTML = '';

    const dialog = el('div', 'tok-dialog tok-modal-card', {
      style: 'max-width:860px;width:95%;margin:auto;',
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
        t('tableEditorTitle')
      )
    );
    head.appendChild(iconButton('close', t('close'), () => this.hide(), { size: 16 }));
    dialog.appendChild(head);

    const body = el('div', 'tok-modal-form', {
      dir: i18n.getDirection(),
      style: 'padding:16px 20px;display:flex;flex-direction:column;gap:12px;max-height:76vh;overflow:auto;',
    });

    // Multi-table selector (when document has tables or user wants a new table)
    if (this.existingTables.length > 0) {
      const options = [
        ...this.existingTables.map((item, idx) => ({
          value: item.paragraphId,
          label: item.label || `${idx + 1}. ${item.table.rows.length}x${item.table.rows[0]?.cells.length || 0}`,
        })),
        { value: '__new__', label: t('tableEditorNewTableOption') },
      ];
      body.appendChild(
        selectField(
          t('tableEditorSelectTable'),
          options,
          this.targetParagraphId ?? '__new__',
          (val) => {
            if (val === '__new__') {
              this.targetParagraphId = null;
              this.table = this.createEmptyTable();
            } else {
              const found = this.existingTables.find((x) => x.paragraphId === val);
              if (found) {
                this.targetParagraphId = found.paragraphId;
                this.table = JSON.parse(JSON.stringify(found.table)) as TableBlockData;
              }
            }
            this.selStart = { r: 0, c: 0 };
            this.selEnd = { r: 0, c: 0 };
            this.render();
          }
        )
      );
    }

    const topControls = el('div', undefined, {
      style: 'display:flex;flex-wrap:wrap;gap:8px;align-items:center;justify-content:space-between;',
    });

    const leftBtns = el('div', undefined, { style: 'display:flex;gap:6px;flex-wrap:wrap;' });
    leftBtns.appendChild(button(t('tableEditorAddRow'), { className: 'tok-btn', onClick: () => this.addRow() }));
    leftBtns.appendChild(button(t('tableEditorDelRow'), { className: 'tok-btn', onClick: () => this.deleteSelectedRow() }));
    leftBtns.appendChild(button(t('tableEditorAddCol'), { className: 'tok-btn', onClick: () => this.addColumn() }));
    leftBtns.appendChild(button(t('tableEditorDelCol'), { className: 'tok-btn', onClick: () => this.deleteSelectedColumn() }));
    leftBtns.appendChild(button(t('tableEditorMergeCells'), { className: 'tok-btn', onClick: () => this.mergeSelected() }));
    leftBtns.appendChild(button(t('tableEditorUnmergeAll'), { className: 'tok-btn', onClick: () => this.unmergeAll() }));
    topControls.appendChild(leftBtns);

    topControls.appendChild(
      selectField(
        t('tableEditorRulesLabel'),
        [
          { value: 'All', label: t('tableEditorRulesAll') },
          { value: 'RowsOnly', label: t('tableEditorRulesRowsOnly') },
          { value: 'None', label: t('tableEditorRulesNone') },
        ],
        this.table.rules || 'All',
        (v) => {
          this.table.rules = v as TableBlockData['rules'];
        }
      )
    );
    body.appendChild(topControls);

    // Column widths & selected-cell shading bar
    const styleBar = el('div', undefined, {
      style: 'display:flex;flex-wrap:wrap;gap:12px;align-items:center;padding:8px 10px;background:var(--tok-bg-surface-2);border-radius:6px;font-size:12px;',
    });
    const cols = this.colCount();
    const widthsWrap = el('div', undefined, { style: 'display:flex;gap:6px;align-items:center;flex-wrap:wrap;' });
    widthsWrap.appendChild(el('span', undefined, { style: 'color:var(--tok-text-secondary);' }, t('tableEditorColWidthsLabel')));
    const currentWidths =
      this.table.col_widths.length === cols
        ? this.table.col_widths
        : Array.from({ length: cols }, () => Number((1 / cols).toFixed(3)));
    for (let ci = 0; ci < cols; ci++) {
      const wIn = el('input', 'tok-input', {
        type: 'number',
        min: '5',
        max: '90',
        step: '1',
        value: String(Math.round((currentWidths[ci] || 1 / cols) * 100)),
        style: 'width:54px;height:24px;font-size:11px;padding:0 4px;',
      }) as HTMLInputElement;
      wIn.onchange = () => {
        const pct = Math.max(5, Math.min(90, parseFloat(wIn.value) || 20));
        const next = currentWidths.slice();
        next[ci] = pct / 100;
        const sum = next.reduce((a, b) => a + b, 0);
        this.table.col_widths = next.map((v) => Number((v / sum).toFixed(3)));
      };
      widthsWrap.appendChild(wIn);
    }
    styleBar.appendChild(widthsWrap);

    if (this.selStart) {
      const activeCell = this.table.rows[this.selStart.r]?.cells[this.selStart.c];
      if (activeCell) {
        const shadeWrap = el('div', undefined, { style: 'display:flex;gap:6px;align-items:center;' });
        shadeWrap.appendChild(el('span', undefined, { style: 'color:var(--tok-text-secondary);' }, t('tableEditorShadingLabel')));
        const colorIn = el('input', 'tok-input', {
          type: 'color',
          value: activeCell.shading_color || '#f1f5f9',
          style: 'width:34px;height:24px;padding:1px;',
        }) as HTMLInputElement;
        colorIn.oninput = () => {
          activeCell.shading_color = colorIn.value;
          this.render();
        };
        shadeWrap.appendChild(colorIn);
        shadeWrap.appendChild(
          button(t('tableEditorClearShading'), {
            className: 'tok-btn tok-btn-xs',
            onClick: () => {
              delete activeCell.shading_color;
              this.render();
            },
          })
        );
        styleBar.appendChild(shadeWrap);
      }
    }
    body.appendChild(styleBar);

    body.appendChild(
      el(
        'div',
        undefined,
        { style: 'font-size:11px;color:var(--tok-text-muted);' },
        t('tableEditorHint')
      )
    );

    const tableEl = el('table', undefined, {
      dir: i18n.getDirection(),
      style: 'width:100%;border-collapse:collapse;background:var(--tok-bg-surface-2);',
    });

    const merges = this.table.merges || [];
    this.table.rows.forEach((row, rIdx) => {
      const tr = el('tr');
      const hdrTd = el('td', undefined, {
        style: 'width:76px;padding:4px;border:1px solid var(--tok-border-subtle);text-align:center;',
      });
      const hdrChk = el('input', undefined, {
        type: 'checkbox',
        title: t('tableEditorHeaderRowTitle'),
      }) as HTMLInputElement;
      hdrChk.checked = Boolean(row.is_header);
      hdrChk.onchange = () => {
        row.is_header = hdrChk.checked;
      };
      hdrTd.appendChild(hdrChk);
      hdrTd.appendChild(el('span', undefined, { style: 'font-size:11px;margin-inline-start:4px;' }, t('tableEditorHeaderLabel')));
      tr.appendChild(hdrTd);

      row.cells.forEach((cell, cIdx) => {
        const covered = merges.some(
          (m) =>
            rIdx >= m.row &&
            rIdx < m.row + m.row_span &&
            cIdx >= m.col &&
            cIdx < m.col + m.col_span &&
            !(rIdx === m.row && cIdx === m.col)
        );
        if (covered) return;
        const mergeOrigin = merges.find((m) => m.row === rIdx && m.col === cIdx);
        const bg = this.isCellSelected(rIdx, cIdx)
          ? 'var(--tok-accent-soft)'
          : cell.shading_color || 'transparent';
        const td = el('td', undefined, {
          colspan: mergeOrigin ? String(mergeOrigin.col_span) : '1',
          rowspan: mergeOrigin ? String(mergeOrigin.row_span) : '1',
          style: `border:1px solid var(--tok-border-subtle);padding:4px;background:${bg};`,
        });
        const inp = el('input', 'tok-input', {
          type: 'text',
          value: cell.text,
          'data-focus-key': `cell-${rIdx}-${cIdx}`,
          style: `width:100%;min-width:90px;border:none;background:transparent;color:var(--tok-text-primary);font-weight:${row.is_header ? '700' : '400'};`,
        }) as HTMLInputElement;
        inp.onclick = (e) => {
          if (e.shiftKey && this.selStart) {
            this.selEnd = { r: rIdx, c: cIdx };
          } else {
            this.selStart = { r: rIdx, c: cIdx };
            this.selEnd = { r: rIdx, c: cIdx };
          }
          this.render();
        };
        inp.oninput = () => {
          cell.text = inp.value;
        };
        td.appendChild(inp);
        tr.appendChild(td);
      });
      tableEl.appendChild(tr);
    });

    const tableWrap = el('div', undefined, { style: 'width:100%;overflow-x:auto;' });
    tableWrap.appendChild(tableEl);
    body.appendChild(tableWrap);
    dialog.appendChild(body);

    const footer = el('div', 'tok-modal-footer', {
      style:
        'display:flex;justify-content:flex-end;gap:8px;padding:12px 20px;border-top:1px solid var(--tok-border-subtle);',
    });
    footer.appendChild(button(t('tableEditorCancel'), { className: 'tok-btn', onClick: () => this.hide() }));
    footer.appendChild(
      button(this.targetParagraphId ? t('tableEditorUpdate') : t('tableEditorInsert'), {
        className: 'tok-btn tok-btn-primary',
        onClick: () => {
          this.callbacks.onSaveTable(this.targetParagraphId, this.table);
          this.callbacks.onNotify?.(t('tableEditorSaved'));
          this.hide();
        },
      })
    );
    dialog.appendChild(footer);

    this.element.appendChild(dialog);
    this.modal.afterRender(focusKey);
  }
}
