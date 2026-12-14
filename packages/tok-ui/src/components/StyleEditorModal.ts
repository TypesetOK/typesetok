import { i18n, t } from '../i18n';
import { el, iconButton, button } from '../ui';
import { ModalController } from './ModalController';
import { MultiFlowItem, StyleToken } from '../types';
import { FONT_WEIGHT_REGULAR, getAvailableFonts, getSafeFontStack } from '../fonts';

export interface StyleEditorModalCallbacks {
  onSave: (style: StyleToken, isNew: boolean) => void;
  onDelete?: (styleId: string) => void;
  onCancel?: () => void;
}

export class StyleEditorModal {
  public element: HTMLElement;
  private modal: ModalController;
  private callbacks: StyleEditorModalCallbacks;
  private isVisible = false;

  private draft: StyleToken | null = null;
  private isNew = false;
  private flows: MultiFlowItem[] = [];

  constructor(callbacks: StyleEditorModalCallbacks) {
    this.callbacks = callbacks;
    this.element = el('div', 'tok-overlay tok-style-editor-overlay');
    this.modal = new ModalController(this.element, () => this.cancel(), { closeOnBackdrop: true });

    i18n.onChange(() => {
      this.element.dir = i18n.getDirection();
      if (this.isVisible) this.render();
    });
  }

  public show(style: StyleToken | null, flows: MultiFlowItem[], isNew = false, defaultFlowId = 'gemara'): void {
    this.isNew = isNew || !style;
    this.flows = flows;
    if (style) {
      this.draft = {
        lineHeightPt: Number((style.fontSizePt * 1.4).toFixed(1)),
        spaceBeforePt: 0,
        spaceAfterPt: 2,
        firstLineIndentPt: 0,
        alignment: 'Justified',
        color: '#000000',
        keepWithNext: false,
        ...style
      };
    } else {
      this.draft = {
        id: `style-custom-${Date.now().toString(36)}`,
        name: t('styleCustomDefaultName'),
        fontFamily: 'Frank Ruhl Libre',
        fontSizePt: 13,
        fontWeight: FONT_WEIGHT_REGULAR,
        flowId: defaultFlowId,
        lineHeightPt: 18.5,
        spaceBeforePt: 0,
        spaceAfterPt: 2,
        firstLineIndentPt: 0,
        alignment: 'Justified',
        color: '#000000',
        keepWithNext: false,
        isCustom: true
      };
    }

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

  private cancel(): void {
    this.hide();
    this.callbacks.onCancel?.();
  }

  private render(): void {
    const focusKey = this.modal.captureFocus();
    this.element.innerHTML = '';
    if (!this.draft) return;
    const d = this.draft;
    const isHe = i18n.getLanguage() === 'he';

    const dialog = el('div', 'tok-dialog tok-modal-card', {
      style: 'max-width:520px;width:94%;margin:auto;max-height:90vh;display:flex;flex-direction:column;'
    });

    // Header
    const head = el('div', 'tok-modal-header', {
      style: 'display:flex;align-items:center;justify-content:space-between;padding:14px 20px;border-bottom:1px solid var(--tok-border-subtle);'
    });
    const titleWrap = el('div');
    titleWrap.appendChild(el('h2', undefined, { id: 'tok-style-editor-h', 'data-modal-title': 'true', style: 'margin:0 0 2px;font-size:16px;font-weight:700;' },
      this.isNew ? (isHe ? 'יצירת סגנון חדש' : 'Create New Style') : (isHe ? `עריכת סגנון: ${d.name}` : `Edit Style: ${d.name}`)
    ));
    titleWrap.appendChild(el('p', undefined, { style: 'margin:0;font-size:11.5px;color:var(--tok-text-muted);' },
      isHe ? 'התאם גופן, מידות, יישור ומרווחים — השינוי יחול על כל הפסקאות בסגנון זה.' : 'Customize font, sizing, alignment and spacing — updates all paragraphs using this style.'
    ));
    head.appendChild(titleWrap);
    head.appendChild(iconButton('close', isHe ? 'סגור' : 'Close', () => this.cancel(), { size: 16 }));
    dialog.appendChild(head);

    // Body
    const body = el('div', 'tok-modal-body', {
      style: 'padding:16px 20px;overflow-y:auto;display:flex;flex-direction:column;gap:12px;'
    });

    const previewBox = el('div', undefined, {
      dir: isHe ? 'rtl' : 'ltr',
      style: 'padding:12px 14px;border-radius:8px;border:1px solid var(--tok-border-subtle);background:var(--tok-paper, #FFFEFB);color:var(--tok-ink, #1A1814);min-height:54px;'
    });
    const previewText = el('div', undefined, undefined,
      isHe
        ? 'דוגמה חיה: וַיְהִי בִּימֵי שְׁפֹט הַשֹּׁפְטִים וַיְהִי רָעָב בָּאָרֶץ, כָּל הַמְעַמֵּד סֵפֶר בְּדִקְדּוּק מְזַכֶּה אֶת הָרַבִּים.'
        : 'Live preview: Typography shapes clarity, rhythm, and balanced page composition.'
    );
    previewBox.appendChild(previewText);

    const syncPreview = () => {
      previewText.style.fontFamily = getSafeFontStack(d.fontFamily);
      previewText.style.fontSize = `${d.fontSizePt}pt`;
      previewText.style.fontWeight = String(d.fontWeight);
      previewText.style.lineHeight = `${d.lineHeightPt || d.fontSizePt * 1.4}pt`;
      previewText.style.color = d.color || 'var(--tok-ink, #1A1814)';
      previewText.style.textAlign =
        d.alignment === 'Center' ? 'center' :
        d.alignment === 'Left' ? 'left' :
        d.alignment === 'Right' ? 'right' : 'justify';
      previewText.style.textIndent = `${d.firstLineIndentPt || 0}pt`;
    };
    syncPreview();

    const fieldRow = (labelText: string, control: HTMLElement): HTMLElement => {
      const wrap = el('label', undefined, { style: 'display:flex;flex-direction:column;gap:4px;font-size:12px;flex:1;min-width:0;' });
      wrap.appendChild(el('span', undefined, { style: 'color:var(--tok-text-secondary);font-weight:600;' }, labelText));
      wrap.appendChild(control);
      return wrap;
    };

    const twoCol = (...children: HTMLElement[]): HTMLElement => {
      const row = el('div', 'tok-two-col-grid');
      for (const ch of children) row.appendChild(ch);
      return row;
    };

    // Row 1: Name + Target Flow
    const nameInput = el('input', 'tok-input', { type: 'text', value: d.name }) as HTMLInputElement;
    nameInput.addEventListener('input', () => {
      d.name = nameInput.value;
    });

    const flowSel = el('select', 'tok-select') as HTMLSelectElement;
    flowSel.appendChild(el('option', undefined, { value: '' }, isHe ? 'כל התזרימים (גלובלי)' : 'All Flows (Global)'));
    for (const f of this.flows) {
      const opt = el('option', undefined, { value: f.id }, f.name);
      if (f.id === d.flowId) opt.selected = true;
      flowSel.appendChild(opt);
    }
    if (!d.flowId) flowSel.value = '';
    flowSel.addEventListener('change', () => {
      d.flowId = flowSel.value;
    });
    body.appendChild(twoCol(fieldRow(isHe ? 'שם הסגנון' : 'Style Name', nameInput), fieldRow(isHe ? 'שיוך לתזרים' : 'Target Flow', flowSel)));

    // Row 2: Font Family + Font Weight
    const fontSel = el('select', 'tok-select') as HTMLSelectElement;
    const fonts = getAvailableFonts();
    if (!fonts.some((f) => f.family.toLowerCase() === d.fontFamily.toLowerCase())) {
      fontSel.appendChild(el('option', undefined, { value: d.fontFamily }, d.fontFamily));
    }
    for (const f of fonts) {
      const opt = el('option', undefined, { value: f.family }, f.label);
      if (f.family.toLowerCase() === d.fontFamily.toLowerCase()) opt.selected = true;
      fontSel.appendChild(opt);
    }
    fontSel.addEventListener('change', () => {
      d.fontFamily = fontSel.value;
      syncPreview();
    });

    const weightSel = el('select', 'tok-select') as HTMLSelectElement;
    const weights = [
      { v: 300, l: isHe ? 'דק (300)' : 'Light (300)' },
      { v: 400, l: isHe ? 'רגיל (400)' : 'Regular (400)' },
      { v: 500, l: isHe ? 'בינוני (500)' : 'Medium (500)' },
      { v: 600, l: isHe ? 'חצי מודגש (600)' : 'SemiBold (600)' },
      { v: 700, l: isHe ? 'מודגש (700)' : 'Bold (700)' },
      { v: 800, l: isHe ? 'כבד (800)' : 'ExtraBold (800)' },
      { v: 900, l: isHe ? 'שחור (900)' : 'Black (900)' }
    ];
    for (const w of weights) {
      const opt = el('option', undefined, { value: String(w.v) }, w.l);
      if (w.v === d.fontWeight) opt.selected = true;
      weightSel.appendChild(opt);
    }
    weightSel.addEventListener('change', () => {
      d.fontWeight = parseInt(weightSel.value, 10) || 400;
      syncPreview();
    });
    body.appendChild(twoCol(fieldRow(isHe ? 'גופן' : 'Font Family', fontSel), fieldRow(isHe ? 'משקל גופן' : 'Font Weight', weightSel)));

    // Row 3: Font Size + Line Height
    const sizeInput = el('input', 'tok-input', { type: 'number', min: '6', max: '72', step: '0.5', value: String(d.fontSizePt) }) as HTMLInputElement;
    const lhInput = el('input', 'tok-input', { type: 'number', min: '6', max: '120', step: '0.5', value: String(d.lineHeightPt ?? Number((d.fontSizePt * 1.4).toFixed(1))) }) as HTMLInputElement;
    sizeInput.addEventListener('input', () => {
      const val = parseFloat(sizeInput.value);
      if (Number.isFinite(val) && val >= 6) {
        d.fontSizePt = val;
        syncPreview();
      }
    });
    lhInput.addEventListener('input', () => {
      const val = parseFloat(lhInput.value);
      if (Number.isFinite(val) && val >= 6) {
        d.lineHeightPt = val;
        syncPreview();
      }
    });
    body.appendChild(twoCol(fieldRow(isHe ? 'גודל גופן (pt)' : 'Font Size (pt)', sizeInput), fieldRow(isHe ? 'גובה שורה (pt)' : 'Line Height (pt)', lhInput)));

    // Row 4: Alignment + Color
    const alignSel = el('select', 'tok-select') as HTMLSelectElement;
    const aligns: Array<{ v: NonNullable<StyleToken['alignment']>; l: string }> = [
      { v: 'Justified', l: isHe ? 'מיושר לשני הצדדים' : 'Justified' },
      { v: 'Right', l: isHe ? 'ימין' : 'Right' },
      { v: 'Center', l: isHe ? 'מרכז' : 'Center' },
      { v: 'Left', l: isHe ? 'שמאל' : 'Left' }
    ];
    for (const a of aligns) {
      const opt = el('option', undefined, { value: a.v }, a.l);
      if (a.v === (d.alignment || 'Justified')) opt.selected = true;
      alignSel.appendChild(opt);
    }
    alignSel.addEventListener('change', () => {
      d.alignment = alignSel.value as StyleToken['alignment'];
      syncPreview();
    });

    const colorInput = el('input', 'tok-input', { type: 'color', value: d.color || '#000000', style: 'height:32px;padding:2px;' }) as HTMLInputElement;
    colorInput.addEventListener('input', () => {
      d.color = colorInput.value;
      syncPreview();
    });
    body.appendChild(twoCol(fieldRow(isHe ? 'יישור' : 'Alignment', alignSel), fieldRow(isHe ? 'צבע טקסט' : 'Text Color', colorInput)));

    // Row 5: Space Before + Space After
    const sbInput = el('input', 'tok-input', { type: 'number', min: '0', max: '120', step: '0.5', value: String(d.spaceBeforePt ?? 0) }) as HTMLInputElement;
    const saInput = el('input', 'tok-input', { type: 'number', min: '0', max: '120', step: '0.5', value: String(d.spaceAfterPt ?? 2) }) as HTMLInputElement;
    sbInput.addEventListener('input', () => {
      const v = parseFloat(sbInput.value);
      d.spaceBeforePt = Number.isFinite(v) ? Math.max(0, v) : 0;
    });
    saInput.addEventListener('input', () => {
      const v = parseFloat(saInput.value);
      d.spaceAfterPt = Number.isFinite(v) ? Math.max(0, v) : 0;
    });
    body.appendChild(twoCol(fieldRow(isHe ? 'מרווח לפני פסקה (pt)' : 'Space Before (pt)', sbInput), fieldRow(isHe ? 'מרווח אחרי פסקה (pt)' : 'Space After (pt)', saInput)));

    // Row 6: First Line Indent + Keep With Next
    const indentInput = el('input', 'tok-input', { type: 'number', min: '0', max: '120', step: '1', value: String(d.firstLineIndentPt ?? 0) }) as HTMLInputElement;
    indentInput.addEventListener('input', () => {
      const v = parseFloat(indentInput.value);
      d.firstLineIndentPt = Number.isFinite(v) ? Math.max(0, v) : 0;
      syncPreview();
    });

    const kwnWrap = el('label', undefined, { style: 'display:flex;align-items:center;gap:8px;font-size:12px;padding-top:18px;cursor:pointer;' });
    const kwnCb = el('input', undefined, { type: 'checkbox' }) as HTMLInputElement;
    kwnCb.checked = Boolean(d.keepWithNext);
    kwnCb.addEventListener('change', () => {
      d.keepWithNext = kwnCb.checked;
    });
    kwnWrap.appendChild(kwnCb);
    kwnWrap.appendChild(el('span', undefined, undefined, isHe ? 'השאר עם הפסקה הבאה' : 'Keep with next paragraph'));
    body.appendChild(twoCol(fieldRow(isHe ? 'הזחת שורה ראשונה (pt)' : 'First Line Indent (pt)', indentInput), kwnWrap));

    body.appendChild(previewBox);
    dialog.appendChild(body);

    // Footer
    const foot = el('div', 'tok-modal-footer', {
      style: 'display:flex;align-items:center;justify-content:space-between;gap:8px;padding:12px 20px;border-top:1px solid var(--tok-border-subtle);'
    });
    const leftGroup = el('div');
    if (!this.isNew && d.isCustom && this.callbacks.onDelete) {
      leftGroup.appendChild(button(isHe ? 'מחק סגנון' : 'Delete Style', {
        className: 'tok-btn tok-btn-ghost tok-btn-sm',
        icon: 'trash',
        iconSize: 13,
        onClick: () => {
          const id = d.id;
          this.hide();
          this.callbacks.onDelete?.(id);
        }
      }));
    }
    foot.appendChild(leftGroup);

    const rightGroup = el('div', undefined, { style: 'display:flex;gap:8px;' });
    rightGroup.appendChild(button(isHe ? 'ביטול' : 'Cancel', {
      className: 'tok-btn tok-btn-secondary tok-btn-sm',
      onClick: () => this.cancel()
    }));
    rightGroup.appendChild(button(isHe ? 'שמור והחל' : 'Save & Apply', {
      className: 'tok-btn tok-btn-primary tok-btn-sm',
      icon: 'check',
      iconSize: 13,
      onClick: () => {
        const cleanName = (d.name || '').trim() || (isHe ? 'סגנון ללא שם' : 'Untitled Style');
        const result: StyleToken = { ...d, name: cleanName };
        this.hide();
        this.callbacks.onSave(result, this.isNew);
      }
    }));
    foot.appendChild(rightGroup);
    dialog.appendChild(foot);

    this.element.appendChild(dialog);
    this.modal.afterRender(focusKey);
  }
}
