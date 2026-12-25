import { ModalController } from './ModalController';
import { el, button, iconButton, selectField, switchRow } from '../ui';
import { i18n } from '../i18n';

export interface SacredPagesCallbacks {
  onInsertDedication: (spec: {
    kind: 'ilui_nishmat' | 'refuah_shleima' | 'hatzlacha' | 'general_dedication';
    heading: string;
    honoree: string;
    parents_line: string;
    date_line: string;
    body_lines: string[];
    ornament_id?: string;
    start_on_odd_page: boolean;
  }) => void;
  onInsertDivider: (spec: {
    title: string;
    subtitle: string;
    ornament_id?: string;
    start_on_odd_page: boolean;
  }) => void;
}

export class SacredPagesModal {
  public element: HTMLElement;
  private modal: ModalController;
  private callbacks: SacredPagesCallbacks;
  private isVisible = false;
  private mode: 'dedication' | 'divider' | 'approbation' = 'dedication';

  private dedKind: 'ilui_nishmat' | 'refuah_shleima' | 'hatzlacha' | 'general_dedication' = 'ilui_nishmat';
  private heading = 'לעילוי נשמת';
  private honoree = '';
  private parentsLine = '';
  private dateLine = '';
  private bodyText = 'ת.נ.צ.ב.ה';
  private divTitle = 'חלק ראשון';
  private divSubtitle = '';
  private approbTitle = 'הסכמת הרב';
  private approbAuthor = '';
  private approbBody = '';
  private ornamentId = 'menorah_divider';
  private startOnOdd = true;

  constructor(callbacks: SacredPagesCallbacks) {
    this.callbacks = callbacks;
    this.element = el('div', 'tok-overlay tok-sacred-pages-overlay');
    this.modal = new ModalController(this.element, () => this.hide(), { closeOnBackdrop: true });
    i18n.onChange(() => {
      this.element.dir = i18n.getDirection();
      if (this.isVisible) this.render();
    });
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

  private render(): void {
    const focusKey = this.modal.captureFocus();
    this.element.innerHTML = '';

    const dialog = el('div', 'tok-dialog tok-modal-card', {
      style: 'max-width:540px;width:90%;margin:auto;'
    });
    const head = el('div', 'tok-modal-header', {
      style: 'display:flex;align-items:center;justify-content:space-between;padding:16px 20px;border-bottom:1px solid var(--tok-border-subtle);'
    });
    head.appendChild(el('h2', undefined, { 'data-modal-title': 'true', style: 'margin:0;font-size:17px;font-weight:700;' }, 'עמודי שער, הקדשה וחוצץ'));
    head.appendChild(iconButton('close', 'סגור', () => this.hide(), { size: 16 }));
    dialog.appendChild(head);

    const body = el('div', 'tok-modal-form', { dir: i18n.getDirection(), style: 'padding:16px 20px;display:flex;flex-direction:column;gap:12px;' });

    const tabs = el('div', 'tok-seg tok-seg-compact');
    const bDed = el('button', 'tok-seg-btn', { type: 'button', 'aria-pressed': String(this.mode === 'dedication') }, 'הקדשה / עילוי נשמת');
    const bDiv = el('button', 'tok-seg-btn', { type: 'button', 'aria-pressed': String(this.mode === 'divider') }, 'חוצץ / שער');
    const bApprob = el('button', 'tok-seg-btn', { type: 'button', 'aria-pressed': String(this.mode === 'approbation') }, 'הסכמות');
    bDed.addEventListener('click', () => { this.mode = 'dedication'; this.render(); });
    bDiv.addEventListener('click', () => { this.mode = 'divider'; this.render(); });
    bApprob.addEventListener('click', () => { this.mode = 'approbation'; this.render(); });
    tabs.append(bDed, bDiv, bApprob);
    body.appendChild(tabs);

    if (this.mode === 'dedication') {
      body.appendChild(selectField('סוג הקדשה', [
        { value: 'ilui_nishmat', label: 'לעילוי נשמת' },
        { value: 'refuah_shleima', label: 'לרפואה שלמה' },
        { value: 'hatzlacha', label: 'להצלחת / לכבוד' },
        { value: 'general_dedication', label: 'הקדשה כללית' }
      ], this.dedKind, (v) => {
        this.dedKind = v as typeof this.dedKind;
        if (v === 'ilui_nishmat') this.heading = 'לעילוי נשמת';
        else if (v === 'refuah_shleima') this.heading = 'לרפואה שלמה';
        else if (v === 'hatzlacha') this.heading = 'מוקדש להצלחת';
        else this.heading = 'הקדשה';
        this.render();
      }));

      body.appendChild(this.textField('כותרת עליונה', this.heading, (v) => { this.heading = v; }));
      body.appendChild(this.textField('שם המונצח / המוקדש', this.honoree, (v) => { this.honoree = v; }, 'למשל: הרה״ח ר׳ ישראל ב״ר אברהם ז״ל'));
      body.appendChild(this.textField('שורת הורים / משפחה', this.parentsLine, (v) => { this.parentsLine = v; }));
      body.appendChild(this.textField('תאריך עברי / פטירה', this.dateLine, (v) => { this.dateLine = v; }, 'למשל: נלב״ע י״ד באדר תשפ״ד'));
      body.appendChild(this.textField('שורות סיום / פסוק', this.bodyText, (v) => { this.bodyText = v; }));
    } else if (this.mode === 'approbation') {
      body.appendChild(this.textField('כותרת ההסכמה', this.approbTitle, (v) => { this.approbTitle = v; }, 'למשל: הסכמת הגאון שליט״א'));
      body.appendChild(this.textField('שם המסכים / התואר', this.approbAuthor, (v) => { this.approbAuthor = v; }));
      const wrap = el('div', undefined, { style: 'display:flex;flex-direction:column;gap:4px;' });
      wrap.appendChild(el('label', 'tok-field-label', undefined, 'נוסח ההסכמה'));
      const ta = el('textarea', 'tok-input', { rows: '5', placeholder: 'הדביקו או כתבו את נוסח ההסכמה...', style: 'resize:vertical;min-height:96px;' }) as HTMLTextAreaElement;
      ta.value = this.approbBody;
      ta.addEventListener('input', () => { this.approbBody = ta.value; });
      wrap.appendChild(ta);
      body.appendChild(wrap);
    } else {
      body.appendChild(this.textField('כותרת השער / החוצץ', this.divTitle, (v) => { this.divTitle = v; }));
      body.appendChild(this.textField('כותרת משנה', this.divSubtitle, (v) => { this.divSubtitle = v; }));
    }

    body.appendChild(selectField('עיטור מרכזי', [
      { value: '', label: 'ללא עיטור' },
      { value: 'menorah_divider', label: 'עיטור מנורה קלאסי' },
      { value: 'crown_torah', label: 'כתר תורה' },
      { value: 'floral_parasha', label: 'עיטור פרחים' },
      { value: 'star_tailpiece', label: 'עיטור סיום כוכב' },
      { value: 'scroll_branch_classic', label: 'ענפי גלילה קלאסיים' },
      { value: 'olive_laurel_wreath', label: 'ענפי זית ודפנה' },
      { value: 'arabesque_diamond', label: 'ערבסקה יהלום' },
    ], this.ornamentId, (v) => { this.ornamentId = v; }));

    body.appendChild(switchRow('פתיחה בעמוד אי־זוגי (ימני בספר עברי)', this.startOnOdd, (v) => { this.startOnOdd = v; }));

    const footer = el('div', undefined, { style: 'display:flex;justify-content:flex-end;gap:8px;margin-top:8px;' });
    footer.appendChild(button('ביטול', { className: 'tok-btn tok-btn-secondary', onClick: () => this.hide() }));
    footer.appendChild(button('הוסף לספר', {
      className: 'tok-btn tok-btn-primary',
      onClick: () => {
        if (this.mode === 'dedication') {
          this.callbacks.onInsertDedication({
            kind: this.dedKind,
            heading: this.heading,
            honoree: this.honoree,
            parents_line: this.parentsLine,
            date_line: this.dateLine,
            body_lines: this.bodyText.split('\n').map((s) => s.trim()).filter(Boolean),
            ornament_id: this.ornamentId || undefined,
            start_on_odd_page: this.startOnOdd,
          });
        } else if (this.mode === 'approbation') {
          this.callbacks.onInsertDedication({
            kind: 'general_dedication',
            heading: this.approbTitle || 'הסכמה',
            honoree: this.approbAuthor,
            parents_line: '',
            date_line: '',
            body_lines: this.approbBody.split('\n').map((s) => s.trim()).filter(Boolean),
            ornament_id: this.ornamentId || undefined,
            start_on_odd_page: this.startOnOdd,
          });
        } else {
          this.callbacks.onInsertDivider({
            title: this.divTitle,
            subtitle: this.divSubtitle,
            ornament_id: this.ornamentId || undefined,
            start_on_odd_page: this.startOnOdd,
          });
        }
        this.hide();
      }
    }));
    body.appendChild(footer);

    dialog.appendChild(body);
    this.element.appendChild(dialog);
    this.modal.afterRender(focusKey);
  }

  private textField(label: string, value: string, onChange: (val: string) => void, placeholder = ''): HTMLElement {
    const wrap = el('div', undefined, { style: 'display:flex;flex-direction:column;gap:4px;' });
    wrap.appendChild(el('label', 'tok-field-label', undefined, label));
    const input = el('input', 'tok-input', { type: 'text', value, placeholder }) as HTMLInputElement;
    input.addEventListener('input', () => onChange(input.value));
    wrap.appendChild(input);
    return wrap;
  }
}
