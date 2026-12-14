import { i18n } from '../i18n';
import { el, iconButton, button, switchRow } from '../ui';
import { ModalController } from './ModalController';
import { FONT_WEIGHT_BOLD, FONT_WEIGHT_REGULAR, getAvailableFonts, getSafeFontStack } from '../fonts';

export interface CharacterStyleToken {
  id: string;
  name: string;
  fontFamily?: string;
  fontSizePt?: number;
  fontScale?: number;
  fontWeight?: number;
  italic?: boolean;
  underline?: boolean;
  trackingEm?: number;
  color?: string;
}

export interface CharacterStyleEditorCallbacks {
  getCharacterStyles: () => CharacterStyleToken[];
  onSave: (styles: CharacterStyleToken[]) => void;
  onApplyToSelection?: (style: CharacterStyleToken) => void;
}

export class CharacterStyleEditorModal {
  public element: HTMLElement;
  private modal: ModalController;
  private callbacks: CharacterStyleEditorCallbacks;
  private isVisible = false;
  private styles: CharacterStyleToken[] = [];
  private selectedIdx = 0;

  constructor(callbacks: CharacterStyleEditorCallbacks) {
    this.callbacks = callbacks;
    this.element = el('div', 'tok-overlay tok-char-style-overlay');
    this.modal = new ModalController(this.element, () => this.hide(), { closeOnBackdrop: true });

    i18n.onChange(() => {
      this.element.dir = i18n.getDirection();
      if (this.isVisible) this.render();
    });
  }

  public show(): void {
    const existing = this.callbacks.getCharacterStyles();
    this.styles = existing.length > 0
      ? existing.map((s) => ({ ...s }))
      : [
          { id: 'char-emphasis', name: 'הדגשה (מודגש)', fontWeight: FONT_WEIGHT_BOLD },
          { id: 'char-citation', name: 'מראי מקומות', fontScale: 0.85, italic: true, color: '#475569' },
          { id: 'char-rashi-inline', name: 'דיבור המתחיל', fontWeight: FONT_WEIGHT_BOLD, trackingEm: 0.02 }
        ];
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

  private render(): void {
    const focusKey = this.modal.captureFocus();
    const isHe = i18n.getLanguage() === 'he';
    this.element.innerHTML = '';

    const dialog = el('div', 'tok-dialog tok-modal-card', {
      style: 'max-width:720px;width:92%;margin:auto;'
    });

    const head = el('div', 'tok-modal-header', {
      style: 'display:flex;align-items:center;justify-content:space-between;padding:16px 20px;border-bottom:1px solid var(--tok-border-subtle);'
    });
    head.appendChild(el('h2', undefined, { 'data-modal-title': 'true', style: 'margin:0;font-size:17px;font-weight:700;' },
      isHe ? 'עורך סגנונות תו (Character Styles)' : 'Character Styles Editor'
    ));
    head.appendChild(iconButton('close', isHe ? 'סגור' : 'Close', () => this.hide(), { size: 16 }));
    dialog.appendChild(head);

    const body = el('div', 'tok-modal-form', {
      style: 'padding:16px 20px;display:grid;grid-template-columns:210px 1fr;gap:16px;max-height:72vh;overflow:auto;'
    });

    // List column
    const listCol = el('div', undefined, {
      style: 'display:flex;flex-direction:column;gap:8px;border-inline-end:1px solid var(--tok-border-subtle);padding-inline-end:14px;'
    });
    listCol.appendChild(el('strong', undefined, { style: 'font-size:13px;' }, isHe ? 'סגנונות תו' : 'Character Styles'));
    this.styles.forEach((st, idx) => {
      const btn = el('button', 'tok-btn', {
        type: 'button',
        'data-focus-key': `char-${idx}`,
        style: `text-align:start;justify-content:space-between;padding:8px 10px;border-radius:6px;border:1px solid ${
          idx === this.selectedIdx ? 'var(--tok-accent-primary)' : 'var(--tok-border-subtle)'
        };background:${idx === this.selectedIdx ? 'var(--tok-bg-surface-2)' : 'transparent'};`
      }, st.name);
      btn.onclick = () => {
        this.selectedIdx = idx;
        this.render();
      };
      listCol.appendChild(btn);
    });
    listCol.appendChild(button(isHe ? '+ סגנון תו חדש' : '+ New Character Style', {
      className: 'tok-btn tok-btn-sm',
      onClick: () => {
        this.styles.push({
          id: `char-${Date.now().toString(36)}`,
          name: isHe ? `סגנון תו ${this.styles.length + 1}` : `Character Style ${this.styles.length + 1}`,
          fontWeight: FONT_WEIGHT_REGULAR
        });
        this.selectedIdx = this.styles.length - 1;
        this.render();
      }
    }));
    body.appendChild(listCol);

    // Editor column
    const editCol = el('div', undefined, { style: 'display:flex;flex-direction:column;gap:10px;' });
    const cur = this.styles[this.selectedIdx];
    if (cur) {
      const previewEl = el('div', undefined, {
        dir: 'rtl',
        style: 'padding:12px;border:1px solid var(--tok-border-subtle);border-radius:6px;background:var(--tok-paper,#fff);color:var(--tok-ink,#111);text-align:center;'
      }, '״ויאמר ה׳ אל משה״ — מראי מקומות (שמות ג, ב)');
      const updatePreview = () => {
        previewEl.style.fontFamily = cur.fontFamily ? getSafeFontStack(cur.fontFamily) : 'var(--tok-font-hebrew-body)';
        previewEl.style.fontSize = cur.fontSizePt ? `${cur.fontSizePt}pt` : `${Math.round(14 * (cur.fontScale || 1) * 10) / 10}pt`;
        previewEl.style.fontWeight = String(cur.fontWeight ?? FONT_WEIGHT_REGULAR);
        previewEl.style.fontStyle = cur.italic ? 'italic' : 'normal';
        previewEl.style.textDecoration = cur.underline ? 'underline' : 'none';
        previewEl.style.letterSpacing = cur.trackingEm ? `${cur.trackingEm}em` : 'normal';
        previewEl.style.color = cur.color || 'var(--tok-ink, #111)';
      };
      updatePreview();
      editCol.appendChild(previewEl);

      const nameWrap = el('div', 'tok-field');
      nameWrap.appendChild(el('label', 'tok-field-label', undefined, isHe ? 'שם הסגנון' : 'Style Name'));
      const nameIn = el('input', 'tok-input', { type: 'text', value: cur.name }) as HTMLInputElement;
      nameIn.oninput = () => {
        cur.name = nameIn.value;
      };
      nameWrap.appendChild(nameIn);
      editCol.appendChild(nameWrap);

      const fontWrap = el('div', 'tok-field');
      fontWrap.appendChild(el('label', 'tok-field-label', undefined, isHe ? 'גופן (אופציונלי — ריק יורש מהפסקה)' : 'Font (empty inherits)'));
      const fontSel = el('select', 'tok-select') as HTMLSelectElement;
      fontSel.appendChild(el('option', undefined, { value: '' }, isHe ? 'ירושה מהפסקה' : 'Inherit from paragraph'));
      for (const f of getAvailableFonts()) {
        const opt = el('option', undefined, { value: f.family }, f.label) as HTMLOptionElement;
        if (cur.fontFamily === f.family) opt.selected = true;
        fontSel.appendChild(opt);
      }
      fontSel.onchange = () => {
        cur.fontFamily = fontSel.value || undefined;
        updatePreview();
      };
      fontWrap.appendChild(fontSel);
      editCol.appendChild(fontWrap);

      const grid = el('div', 'tok-two-col-grid');
      const sizeWrap = el('div', 'tok-field');
      sizeWrap.appendChild(el('label', 'tok-field-label', undefined, isHe ? 'גודל גופן (נק׳, 0 לירושה)' : 'Font Size (pt, 0 inherit)'));
      const sizeIn = el('input', 'tok-input', { type: 'number', step: '0.5', min: '0', max: '72', value: String(cur.fontSizePt ?? 0) }) as HTMLInputElement;
      sizeIn.onchange = () => {
        const v = parseFloat(sizeIn.value);
        cur.fontSizePt = Number.isFinite(v) && v > 0 ? v : undefined;
        updatePreview();
      };
      sizeWrap.appendChild(sizeIn);
      grid.appendChild(sizeWrap);

      const scaleWrap = el('div', 'tok-field');
      scaleWrap.appendChild(el('label', 'tok-field-label', undefined, isHe ? 'קנה מידה יחסי (%)' : 'Relative Scale (%)'));
      const scaleIn = el('input', 'tok-input', { type: 'number', step: '5', min: '50', max: '200', value: String(Math.round((cur.fontScale ?? 1) * 100)) }) as HTMLInputElement;
      scaleIn.onchange = () => {
        const v = parseFloat(scaleIn.value);
        cur.fontScale = Number.isFinite(v) && v !== 100 ? v / 100 : undefined;
        updatePreview();
      };
      scaleWrap.appendChild(scaleIn);
      grid.appendChild(scaleWrap);

      const trackWrap = el('div', 'tok-field');
      trackWrap.appendChild(el('label', 'tok-field-label', undefined, isHe ? 'ריווח תווים (em)' : 'Tracking (em)'));
      const trackIn = el('input', 'tok-input', { type: 'number', step: '0.01', min: '-0.2', max: '0.5', value: String(cur.trackingEm ?? 0) }) as HTMLInputElement;
      trackIn.onchange = () => {
        const v = parseFloat(trackIn.value);
        cur.trackingEm = Number.isFinite(v) && v !== 0 ? v : undefined;
        updatePreview();
      };
      trackWrap.appendChild(trackIn);
      grid.appendChild(trackWrap);

      const colorWrap = el('div', 'tok-field');
      colorWrap.appendChild(el('label', 'tok-field-label', undefined, isHe ? 'צבע טקסט' : 'Text Color'));
      const colorIn = el('input', 'tok-input', { type: 'color', value: cur.color || '#111111', style: 'padding:2px;' }) as HTMLInputElement;
      colorIn.oninput = () => {
        cur.color = colorIn.value;
        updatePreview();
      };
      colorWrap.appendChild(colorIn);
      grid.appendChild(colorWrap);
      editCol.appendChild(grid);

      editCol.appendChild(switchRow(isHe ? 'מודגש (Bold)' : 'Bold', (cur.fontWeight ?? 400) >= 600, (v) => {
        cur.fontWeight = v ? FONT_WEIGHT_BOLD : FONT_WEIGHT_REGULAR;
        updatePreview();
      }));
      editCol.appendChild(switchRow(isHe ? 'נטוי (Italic)' : 'Italic', Boolean(cur.italic), (v) => {
        cur.italic = v;
        updatePreview();
      }));
      editCol.appendChild(switchRow(isHe ? 'קו תחתון (Underline)' : 'Underline', Boolean(cur.underline), (v) => {
        cur.underline = v;
        updatePreview();
      }));

      const actionRow = el('div', undefined, { style: 'display:flex;gap:8px;margin-top:4px;' });
      if (this.callbacks.onApplyToSelection) {
        actionRow.appendChild(button(isHe ? 'החל על הטקסט המסומן' : 'Apply to Selection', {
          className: 'tok-btn tok-btn-secondary tok-btn-sm',
          onClick: () => this.callbacks.onApplyToSelection?.({ ...cur })
        }));
      }
      if (this.styles.length > 1) {
        actionRow.appendChild(button(isHe ? 'מחק סגנון' : 'Delete Style', {
          className: 'tok-btn tok-btn-sm',
          attrs: { style: 'color:var(--tok-status-error,#DC2626);' },
          onClick: () => {
            this.styles.splice(this.selectedIdx, 1);
            this.selectedIdx = Math.max(0, this.selectedIdx - 1);
            this.render();
          }
        }));
      }
      editCol.appendChild(actionRow);
    }
    body.appendChild(editCol);
    dialog.appendChild(body);

    const foot = el('div', 'tok-dialog-foot');
    foot.appendChild(el('span', 'tok-grow'));
    foot.appendChild(button(isHe ? 'ביטול' : 'Cancel', { onClick: () => this.hide() }));
    foot.appendChild(button(isHe ? 'שמור סגנונות תו' : 'Save Character Styles', {
      className: 'tok-btn tok-btn-primary',
      onClick: () => {
        this.callbacks.onSave(this.styles.map((s) => ({ ...s })));
        this.hide();
      }
    }));
    dialog.appendChild(foot);
    this.element.appendChild(dialog);
    this.modal.afterRender(focusKey);
  }
}
