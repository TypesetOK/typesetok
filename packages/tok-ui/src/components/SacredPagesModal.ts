import { ModalController } from './ModalController';
import { el, button, selectField, switchRow } from '../ui';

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
  private modal: ModalController;
  private callbacks: SacredPagesCallbacks;
  private mode: 'dedication' | 'divider' = 'dedication';

  private dedKind: 'ilui_nishmat' | 'refuah_shleima' | 'hatzlacha' | 'general_dedication' = 'ilui_nishmat';
  private heading = 'לעילוי נשמת';
  private honoree = '';
  private parentsLine = '';
  private dateLine = '';
  private bodyText = 'ת.נ.צ.ב.ה';
  private divTitle = 'חלק ראשון';
  private divSubtitle = '';
  private ornamentId = 'menorah_divider';
  private startOnOdd = true;

  constructor(callbacks: SacredPagesCallbacks) {
    this.callbacks = callbacks;
    this.modal = new ModalController({
      id: 'tok-sacred-pages-modal',
      title: 'עמודי שער, הקדשה וחוצץ',
      maxWidth: '540px',
    });
  }

  public show(): void {
    this.render();
    this.modal.open();
  }

  public hide(): void {
    this.modal.close();
  }

  private render(): void {
    const body = el('div', 'tok-modal-form', { dir: 'rtl', style: 'display:flex;flex-direction:column;gap:12px;' });

    const tabs = el('div', 'tok-seg tok-seg-compact');
    const bDed = el('button', 'tok-seg-btn', { type: 'button', 'aria-pressed': String(this.mode === 'dedication') }, 'דף הקדשה / עילוי נשמת');
    const bDiv = el('button', 'tok-seg-btn', { type: 'button', 'aria-pressed': String(this.mode === 'divider') }, 'דף חוצץ / שער');
    bDed.addEventListener('click', () => { this.mode = 'dedication'; this.render(); });
    bDiv.addEventListener('click', () => { this.mode = 'divider'; this.render(); });
    tabs.appendChild(bDed);
    tabs.appendChild(bDiv);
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
    } else {
      body.appendChild(this.textField('כותרת השער / החוצץ', this.divTitle, (v) => { this.divTitle = v; }));
      body.appendChild(this.textField('כותרת משנה', this.divSubtitle, (v) => { this.divSubtitle = v; }));
    }

    body.appendChild(selectField('עיטור מרכזי', [
      { value: '', label: 'ללא עיטור' },
      { value: 'menorah_divider', label: 'עיטור אמצעי קלאסי' },
      { value: 'crown_torah', label: 'כתר תורה' },
      { value: 'floral_parasha', label: 'עיטור פרחים' }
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

    this.modal.setBody(body);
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
