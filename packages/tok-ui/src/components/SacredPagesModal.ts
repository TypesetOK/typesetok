import { ModalController } from './ModalController';
import { el, button, iconButton, selectField, switchRow } from '../ui';
import { i18n } from '../i18n';
import { getHostBridge } from '../platform/hostBridge.js';

export type SacredDedicationKind =
  | 'ilui_nishmat'
  | 'refuah_shleima'
  | 'hatzlacha'
  | 'general_dedication'
  | 'approbation';

export interface SacredPagesCallbacks {
  onInsertDedication: (spec: {
    kind: SacredDedicationKind;
    heading: string;
    honoree: string;
    parents_line: string;
    date_line: string;
    body_lines: string[];
    ornament_id?: string;
    ornament_asset_path?: string;
    start_on_odd_page: boolean;
  }) => void;
  onInsertDivider: (spec: {
    title: string;
    subtitle: string;
    ornament_id?: string;
    start_on_odd_page: boolean;
  }) => void;
}

const ORNAMENT_OPTIONS = [
  { value: '', label: 'ללא עיטור' },
  { value: 'menorah_divider', label: 'עיטור מנורה קלאסי' },
  { value: 'crown_torah', label: 'כתר תורה' },
  { value: 'memorial_candle_single', label: 'נר נשמה קלאסי' },
  { value: 'memorial_candle_stand', label: 'נר נשמה עם פמוט ומעמד' },
  { value: 'floral_parasha', label: 'עיטור פרחים' },
  { value: 'star_tailpiece', label: 'עיטור סיום כוכב' },
  { value: 'scroll_branch_classic', label: 'ענפי גלילה קלאסיים' },
  { value: 'laurel_divider', label: 'ענפי זית ודפנה' },
  { value: 'vine_arabesque', label: 'ערבסקה מעוגלת' },
];

export class SacredPagesModal {
  public element: HTMLElement;
  private modal: ModalController;
  private callbacks: SacredPagesCallbacks;
  private isVisible = false;
  private shellBuilt = false;
  private mode: 'dedication' | 'divider' | 'approbation' = 'dedication';

  private dedKind: Exclude<SacredDedicationKind, 'approbation'> = 'ilui_nishmat';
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
  private ornamentAssetPath = '';
  private ornamentAssetLabel = '';
  private startOnOdd = true;

  // Persistent shell DOM refs (avoids full innerHTML teardown / flicker).
  private bodyEl!: HTMLElement;
  private tabDedBtn!: HTMLButtonElement;
  private tabDivBtn!: HTMLButtonElement;
  private tabApprobBtn!: HTMLButtonElement;
  private dedPanel!: HTMLElement;
  private approbPanel!: HTMLElement;
  private divPanel!: HTMLElement;
  private headingInput!: HTMLInputElement;
  private customAssetStatus!: HTMLElement;
  private clearCustomAssetBtn!: HTMLButtonElement;

  constructor(callbacks: SacredPagesCallbacks) {
    this.callbacks = callbacks;
    this.element = el('div', 'tok-overlay tok-sacred-pages-overlay');
    this.modal = new ModalController(this.element, () => this.hide(), { closeOnBackdrop: true });
    i18n.onChange(() => {
      this.element.dir = i18n.getDirection();
      if (this.bodyEl) this.bodyEl.dir = i18n.getDirection();
    });
  }

  public show(): void {
    this.isVisible = true;
    this.element.dir = i18n.getDirection();
    if (!this.shellBuilt) {
      this.buildShell();
      this.shellBuilt = true;
    }
    this.bodyEl.dir = i18n.getDirection();
    this.syncVisibility();
    this.element.classList.add('tok-open');
    this.modal.opened();
  }

  public hide(): void {
    if (!this.isVisible) return;
    this.isVisible = false;
    this.element.classList.remove('tok-open');
    this.modal.closed();
  }

  private buildShell(): void {
    const dialog = el('div', 'tok-dialog tok-modal-card', {
      style: 'max-width:540px;width:90%;margin:auto;'
    });
    const head = el('div', 'tok-modal-header', {
      style: 'display:flex;align-items:center;justify-content:space-between;padding:16px 20px;border-bottom:1px solid var(--tok-border-subtle);'
    });
    head.appendChild(el('h2', undefined, { 'data-modal-title': 'true', style: 'margin:0;font-size:17px;font-weight:700;' }, 'עמודי שער, הקדשה, הנצחה והסכמות'));
    head.appendChild(iconButton('close', 'סגור', () => this.hide(), { size: 16 }));
    dialog.appendChild(head);

    this.bodyEl = el('div', 'tok-modal-form', { dir: i18n.getDirection(), style: 'padding:16px 20px;display:flex;flex-direction:column;gap:12px;' });

    const tabs = el('div', 'tok-seg tok-seg-compact');
    this.tabDedBtn = el('button', 'tok-seg-btn', { type: 'button' }, 'הקדשה / עילוי נשמת') as HTMLButtonElement;
    this.tabDivBtn = el('button', 'tok-seg-btn', { type: 'button' }, 'חוצץ / שער') as HTMLButtonElement;
    this.tabApprobBtn = el('button', 'tok-seg-btn', { type: 'button' }, 'הסכמות') as HTMLButtonElement;
    this.tabDedBtn.addEventListener('click', () => { this.mode = 'dedication'; this.syncVisibility(); });
    this.tabDivBtn.addEventListener('click', () => { this.mode = 'divider'; this.syncVisibility(); });
    this.tabApprobBtn.addEventListener('click', () => { this.mode = 'approbation'; this.syncVisibility(); });
    tabs.append(this.tabDedBtn, this.tabDivBtn, this.tabApprobBtn);
    this.bodyEl.appendChild(tabs);

    // Dedication panel
    this.dedPanel = el('div', undefined, { style: 'display:flex;flex-direction:column;gap:10px;' });
    this.dedPanel.appendChild(selectField('סוג הקדשה', [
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
      this.headingInput.value = this.heading;
    }));

    const headingField = this.textField('כותרת עליונה', this.heading, (v) => { this.heading = v; });
    this.headingInput = headingField.querySelector('input') as HTMLInputElement;
    this.dedPanel.appendChild(headingField);
    this.dedPanel.appendChild(this.textField('שם המונצח / המוקדש', this.honoree, (v) => { this.honoree = v; }, 'למשל: הרה״ח ר׳ ישראל ב״ר אברהם ז״ל'));
    this.dedPanel.appendChild(this.textField('שורת הורים / משפחה', this.parentsLine, (v) => { this.parentsLine = v; }));
    this.dedPanel.appendChild(this.textField('תאריך עברי / פטירה', this.dateLine, (v) => { this.dateLine = v; }, 'למשל: נלב״ע י״ד באדר תשפ״ד'));
    this.dedPanel.appendChild(this.textField('שורות סיום / פסוק', this.bodyText, (v) => { this.bodyText = v; }));
    this.bodyEl.appendChild(this.dedPanel);

    // Approbation panel
    this.approbPanel = el('div', undefined, { style: 'display:flex;flex-direction:column;gap:10px;' });
    this.approbPanel.appendChild(this.textField('כותרת ההסכמה', this.approbTitle, (v) => { this.approbTitle = v; }, 'למשל: הסכמת הגאון שליט״א'));
    this.approbPanel.appendChild(this.textField('שם המסכים / התואר', this.approbAuthor, (v) => { this.approbAuthor = v; }));
    const approbWrap = el('div', undefined, { style: 'display:flex;flex-direction:column;gap:4px;' });
    approbWrap.appendChild(el('label', 'tok-field-label', undefined, 'נוסח ההסכמה'));
    const ta = el('textarea', 'tok-input', { rows: '5', placeholder: 'הדביקו או כתבו את נוסח ההסכמה...', style: 'resize:vertical;min-height:96px;' }) as HTMLTextAreaElement;
    ta.value = this.approbBody;
    ta.addEventListener('input', () => { this.approbBody = ta.value; });
    approbWrap.appendChild(ta);
    this.approbPanel.appendChild(approbWrap);
    this.bodyEl.appendChild(this.approbPanel);

    // Divider panel
    this.divPanel = el('div', undefined, { style: 'display:flex;flex-direction:column;gap:10px;' });
    this.divPanel.appendChild(this.textField('כותרת השער / החוצץ', this.divTitle, (v) => { this.divTitle = v; }));
    this.divPanel.appendChild(this.textField('כותרת משנה', this.divSubtitle, (v) => { this.divSubtitle = v; }));
    this.bodyEl.appendChild(this.divPanel);

    // Ornament selector + optional custom image upload
    this.bodyEl.appendChild(selectField('עיטור מרכזי / נר נשמה', ORNAMENT_OPTIONS, this.ornamentId, (v) => {
      this.ornamentId = v;
    }));

    const uploadRow = el('div', undefined, { style: 'display:flex;align-items:center;gap:8px;flex-wrap:wrap;' });
    const uploadBtn = button('העלאת תמונה מותאמת (לוגו / נר / עיטור)', {
      className: 'tok-btn tok-btn-secondary tok-btn-sm',
      icon: 'image',
      onClick: () => { void this.pickCustomImage(); }
    });
    this.clearCustomAssetBtn = button('הסר תמונה', {
      className: 'tok-btn tok-btn-ghost tok-btn-sm',
      onClick: () => {
        this.ornamentAssetPath = '';
        this.ornamentAssetLabel = '';
        this.syncCustomAssetUi();
      }
    }) as HTMLButtonElement;
    this.customAssetStatus = el('span', 'tok-muted', { style: 'font-size:12px;' });
    uploadRow.append(uploadBtn, this.clearCustomAssetBtn, this.customAssetStatus);
    this.bodyEl.appendChild(uploadRow);
    this.syncCustomAssetUi();

    this.bodyEl.appendChild(switchRow('פתיחה בעמוד אי־זוגי (ימני בספר עברי)', this.startOnOdd, (v) => { this.startOnOdd = v; }));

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
            ornament_asset_path: this.ornamentAssetPath || undefined,
            start_on_odd_page: this.startOnOdd,
          });
        } else if (this.mode === 'approbation') {
          this.callbacks.onInsertDedication({
            kind: 'approbation',
            heading: this.approbTitle || 'הסכמה',
            honoree: this.approbAuthor,
            parents_line: '',
            date_line: '',
            body_lines: this.approbBody.split('\n').map((s) => s.trim()).filter(Boolean),
            ornament_id: this.ornamentId || undefined,
            ornament_asset_path: this.ornamentAssetPath || undefined,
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
    this.bodyEl.appendChild(footer);

    dialog.appendChild(this.bodyEl);
    this.element.appendChild(dialog);
  }

  private syncVisibility(): void {
    this.tabDedBtn.setAttribute('aria-pressed', String(this.mode === 'dedication'));
    this.tabDivBtn.setAttribute('aria-pressed', String(this.mode === 'divider'));
    this.tabApprobBtn.setAttribute('aria-pressed', String(this.mode === 'approbation'));
    this.dedPanel.style.display = this.mode === 'dedication' ? 'flex' : 'none';
    this.approbPanel.style.display = this.mode === 'approbation' ? 'flex' : 'none';
    this.divPanel.style.display = this.mode === 'divider' ? 'flex' : 'none';
  }

  private syncCustomAssetUi(): void {
    const hasAsset = Boolean(this.ornamentAssetPath);
    this.clearCustomAssetBtn.hidden = !hasAsset;
    this.customAssetStatus.textContent = hasAsset ? `תמונה מותאמת: ${this.ornamentAssetLabel || this.ornamentAssetPath}` : '';
  }

  private async pickCustomImage(): Promise<void> {
    const host = getHostBridge();
    if (host.has('showOpenDialog') && host.has('importImageAsset')) {
      try {
        const picked = await host.showOpenDialog({
          filters: [{ name: 'Images', extensions: ['png', 'jpg', 'jpeg', 'webp', 'svg', 'gif'] }]
        });
        if (!picked) return;
        const imported = await host.importImageAsset(picked);
        if (imported?.assetPath) {
          this.ornamentAssetPath = imported.previewUrl || imported.assetPath;
          this.ornamentAssetLabel = imported.name || imported.fileName || imported.assetPath;
          this.syncCustomAssetUi();
        }
      } catch (err) {
        console.warn('[SacredPagesModal] Failed to import custom image:', err);
      }
      return;
    }
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'image/png,image/jpeg,image/webp,image/svg+xml';
    input.addEventListener('change', () => {
      const file = input.files?.[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = () => {
        this.ornamentAssetPath = String(reader.result || '');
        this.ornamentAssetLabel = file.name;
        this.syncCustomAssetUi();
      };
      reader.readAsDataURL(file);
    });
    input.click();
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
