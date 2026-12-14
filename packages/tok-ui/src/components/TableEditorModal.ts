import { ModalController } from './ModalController';
import { el, button, iconButton, selectField } from '../ui';
import { i18n } from '../i18n';

export interface TableCellData {
  text: string;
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
        { is_header: true, cells: [{ text: 'עמודה א׳' }, { text: 'עמודה ב׳' }, { text: 'עמודה ג׳' }] },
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

  private addRow(): void {
    const cols = this.table.rows[0]?.cells.length || 3;
    this.table.rows.push({
      is_header: false,
      cells: Array.from({ length: cols }, () => ({ text: '' })),
    });
    this.render();
  }

  private addColumn(): void {
    for (const row of this.table.rows) {
      row.cells.push({ text: '' });
    }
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
        'עורך טבלאות RTL מתקדם'
      )
    );
    head.appendChild(iconButton('close', 'סגור', () => this.hide(), { size: 16 }));
    dialog.appendChild(head);

    const body = el('div', 'tok-modal-form', {
      dir: i18n.getDirection(),
      style: 'padding:16px 20px;display:flex;flex-direction:column;gap:12px;max-height:76vh;overflow:auto;',
    });

    const topControls = el('div', undefined, {
      style: 'display:flex;flex-wrap:wrap;gap:8px;align-items:center;justify-content:space-between;',
    });

    const leftBtns = el('div', undefined, { style: 'display:flex;gap:6px;flex-wrap:wrap;' });
    leftBtns.appendChild(button('+ שורה', { className: 'tok-btn', onClick: () => this.addRow() }));
    leftBtns.appendChild(button('+ עמודה', { className: 'tok-btn', onClick: () => this.addColumn() }));
    leftBtns.appendChild(button('מזג תאים נבחרים', { className: 'tok-btn', onClick: () => this.mergeSelected() }));
    leftBtns.appendChild(button('פצל מיזוגים', { className: 'tok-btn', onClick: () => this.unmergeAll() }));
    topControls.appendChild(leftBtns);

    topControls.appendChild(
      selectField(
        'קווי טבלה',
        [
          { value: 'All', label: 'כל הגבולות' },
          { value: 'RowsOnly', label: 'קווי שורות בלבד' },
          { value: 'None', label: 'ללא גבולות' },
        ],
        this.table.rules || 'All',
        (v) => {
          this.table.rules = v as TableBlockData['rules'];
        }
      )
    );
    body.appendChild(topControls);

    body.appendChild(
      el(
        'div',
        undefined,
        { style: 'font-size:11px;color:var(--tok-text-muted);' },
        'לחץ על תא לבחירה, או החזק Shift ולחץ על תא נוסף לבחירת טווח למיזוג.'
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
        title: 'שורת כותרת חוזרת במעבר עמוד',
      }) as HTMLInputElement;
      hdrChk.checked = Boolean(row.is_header);
      hdrChk.onchange = () => {
        row.is_header = hdrChk.checked;
      };
      hdrTd.appendChild(hdrChk);
      hdrTd.appendChild(el('span', undefined, { style: 'font-size:11px;margin-inline-start:4px;' }, 'כותרת'));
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
        const td = el('td', undefined, {
          colspan: mergeOrigin ? String(mergeOrigin.col_span) : '1',
          rowspan: mergeOrigin ? String(mergeOrigin.row_span) : '1',
          style: `border:1px solid var(--tok-border-subtle);padding:4px;background:${
            this.isCellSelected(rIdx, cIdx) ? 'var(--tok-accent-soft)' : 'transparent'
          };`,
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
    footer.appendChild(button('ביטול', { className: 'tok-btn', onClick: () => this.hide() }));
    footer.appendChild(
      button(this.targetParagraphId ? 'עדכן טבלה' : 'הוסף טבלה לספר', {
        className: 'tok-btn tok-btn-primary',
        onClick: () => {
          this.callbacks.onSaveTable(this.targetParagraphId, this.table);
          this.callbacks.onNotify?.('הטבלה נשמרה בהצלחה');
          this.hide();
        },
      })
    );
    dialog.appendChild(footer);

    this.element.appendChild(dialog);
    this.modal.afterRender(focusKey);
  }
}
