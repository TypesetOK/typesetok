import { invoke, isTauri } from '@tauri-apps/api/core';
import { t, i18n } from '../i18n';
import { el, iconButton, button, switchRow } from '../ui';
import { ModalController } from './ModalController';
import { inspectFontCapabilities, type FontCapabilitySummary } from '../engine/fontCapabilities';
import {
  DEFAULT_TRANSFER_OPTIONS,
  OVERLAP_STRESS_SAMPLES,
  buildNikudTransferPlan,
  formatCodepointHex,
  serializeTransferReportJson,
  type AnchorOverride,
  type NikudTransferMode,
  type NikudTransferOptions,
  type NikudTransferPlan,
  type ShevaNaTransferEncoding,
} from '../engine/nikudTransferEngine';

export interface NikudTransferModalCallbacks {
  onToast?: (msg: string) => void;
  onClose?: () => void;
  onFontBuilt?: (font: BuiltFont) => void;
}

export interface BuiltFont {
  family: string;
  originalFamily?: string;
  assetUrl: string;
}

const HEBREW_LETTERS = [
  'א', 'ב', 'ג', 'ד', 'ה', 'ו', 'ז', 'ח', 'ט', 'י', 'כ', 'ך', 'ל', 'מ', 'ם',
  'נ', 'ן', 'ס', 'ע', 'פ', 'ף', 'צ', 'ץ', 'ק', 'ר', 'ש', 'ת',
];

const MARK_OPTIONS: Array<{ ch: string; label: string }> = [
  { ch: '\u05B8', label: 'קמץ (U+05B8)' },
  { ch: '\u05C7', label: 'קמץ קטן (U+05C7)' },
  { ch: '\u05B0', label: 'שווא (U+05B0)' },
  { ch: '\u05C8', label: 'שווא נע (U+05C8)' },
  { ch: '\u05BC', label: 'דגש (U+05BC)' },
  { ch: '\u05C9', label: 'דגש חזק (U+05C9)' },
  { ch: '\u0591', label: 'אתנחתא (U+0591)' },
  { ch: '\u0596', label: 'טפחא (U+0596)' },
];

function toBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(binary);
}

export class NikudTransferModal {
  public element: HTMLElement;
  private callbacks: NikudTransferModalCallbacks;
  private isVisible = false;
  private modal: ModalController;
  private options: NikudTransferOptions = { ...DEFAULT_TRANSFER_OPTIONS, anchorOverrides: [] };
  private sourceBytes: Uint8Array | null = null;
  private targetBytes: Uint8Array | null = null;
  private sourceName = '';
  private targetName = '';
  private sourceCaps: FontCapabilitySummary | null = null;
  private targetCaps: FontCapabilitySummary | null = null;
  private plan: NikudTransferPlan | null = null;
  private errorMsg = '';
  private draftBase = 'ב';
  private draftMark = '\u05B8';
  private draftDx = 0;
  private draftDy = 0;

  constructor(callbacks: NikudTransferModalCallbacks = {}) {
    this.callbacks = callbacks;
    this.element = el('div', 'tok-overlay tok-transfer-overlay');
    this.modal = new ModalController(this.element, () => this.hide(), { closeOnBackdrop: true });
    i18n.onChange(() => {
      if (this.isVisible) this.render();
    });
  }

  public show(initialFontFamily?: string): void {
    this.isVisible = true;
    this.errorMsg = '';
    if (initialFontFamily && !this.targetName) {
      this.targetName = initialFontFamily;
    }
    this.element.classList.add('tok-open');
    this.render();
    this.modal.opened();
  }

  public hide(): void {
    if (!this.isVisible) return;
    this.isVisible = false;
    this.element.classList.remove('tok-open');
    this.modal.closed();
    this.callbacks.onClose?.();
  }

  private async handleFilePick(role: 'source' | 'target', file: File | null): Promise<void> {
    if (!file) return;
    this.errorMsg = '';
    this.plan = null;
    try {
      const buf = new Uint8Array(await file.arrayBuffer());
      const caps = inspectFontCapabilities(buf, file.name);
      if (role === 'source') {
        this.sourceBytes = buf;
        this.sourceName = file.name;
        this.sourceCaps = caps;
      } else {
        this.targetBytes = buf;
        this.targetName = file.name;
        this.targetCaps = caps;
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.errorMsg = msg;
      if (role === 'source') {
        this.sourceBytes = null;
        this.sourceCaps = null;
      } else {
        this.targetBytes = null;
        this.targetCaps = null;
      }
    }
    this.render();
  }

  private runPlan(): void {
    this.errorMsg = '';
    if (!this.options.licenseConfirmed) {
      this.errorMsg = 'יש לאשר תחילה את תנאי הרישוי של גופן המקור וגופן היעד.';
      this.render();
      return;
    }
    if (!this.sourceBytes || !this.targetBytes) {
      this.errorMsg = 'יש לבחור קובץ גופן מקור וקובץ גופן יעד (TTF או OTF).';
      this.render();
      return;
    }
    try {
      this.plan = buildNikudTransferPlan(
        this.sourceBytes,
        this.targetBytes,
        this.options,
        this.sourceName,
        this.targetName
      );
      this.callbacks.onToast?.('תכנית העברת הניקוד וסריקת ההתנגשויות הושלמו.');
    } catch (err) {
      this.errorMsg = err instanceof Error ? err.message : String(err);
      this.plan = null;
    }
    this.render();
  }

  private async buildFont(): Promise<void> {
    this.runPlan();
    if (!this.plan || !this.sourceBytes || !this.targetBytes) return;
    if (!isTauri()) {
      this.errorMsg = 'בניית קובץ גופן זמינה בתוכנה המותקנת בלבד.';
      this.render();
      return;
    }
    try {
      const result = await invoke<{
        assetUrl: string;
        report?: { family_name?: string };
        originalFamily?: string;
        added?: number[];
        unavailable?: number[];
      }>('tok_build_nikud_font', {
        sourceBase64: toBase64(this.sourceBytes),
        targetBase64: toBase64(this.targetBytes),
        targetName: this.targetName,
        options: this.options,
      });
      const family = result.report?.family_name;
      if (!family) throw new Error('הגופן נבנה אך לא ניתן לקרוא את שמו.');
      this.callbacks.onFontBuilt?.({ family, originalFamily: result.originalFamily, assetUrl: result.assetUrl });
      const missing = result.unavailable?.length
        ? ` חסרים בגופן המקור: ${result.unavailable.map(formatCodepointHex).join(', ')}`
        : '';
      this.callbacks.onToast?.(`הגופן "${family}" הותקן (${result.added?.length ?? 0} סימנים נוספו).${missing}`);
      this.hide();
    } catch (err) {
      this.errorMsg = err instanceof Error ? err.message : String(err);
      this.render();
    }
  }

  private exportReport(): void {
    if (!this.plan) return;
    const json = serializeTransferReportJson(this.plan);
    const blob = new Blob([json], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `nikud-transfer-report.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    this.callbacks.onToast?.('דוח JSON יוצא בהצלחה.');
  }

  private renderCapabilityTable(label: string, caps: FontCapabilitySummary | null): HTMLElement {
    const box = el('div', 'tok-transfer-cap-card');
    box.appendChild(el('div', 'tok-transfer-cap-title', undefined, label));
    if (!caps) {
      box.appendChild(el('div', 'tok-transfer-cap-empty', undefined, 'לא נטען קובץ TTF / OTF'));
      return box;
    }
    const rows: Array<[string, string]> = [
      ['פורמט', `${caps.format}${caps.isVariable ? ' (משתנה)' : ''}`],
      ['הרשאת הטמעה (fsType)', caps.isEmbeddable ? `מותר (0x${caps.fsType.toString(16).toUpperCase()})` : `מוגבל (0x${caps.fsType.toString(16).toUpperCase()})`],
      ['אותיות עבריות', `${caps.hebrewLettersPresent}/27`],
      ['סימני ניקוד', `${caps.niqqudPresent}/18`],
      ['טעמי מקרא', `${caps.taamimPresent}/31`],
      ['קמץ קטן (U+05C7)', caps.hasQamatsQatan ? 'נתמך' : 'חסר'],
      ['שווא נע (U+05C8 / ss06)', `${caps.hasShevaNa ? 'U+05C8' : 'ללא U+05C8'} | ${caps.hasSs06 ? 'ss06' : 'ללא ss06'}`],
      ['דגש חזק (U+05C9)', caps.hasDageshHazaq ? 'נתמך' : 'חסר'],
      ['נו״ן הפוכה (U+05C6)', caps.hasInvertedNun ? 'נתמך' : 'חסר'],
      ['מתיחת jalt (IvriType)', caps.hasJalt ? 'נתמך' : 'חסר (נסיגה לגאומטרי)'],
      ['GPOS mark / mkmk', `${caps.hasMark ? 'mark' : 'ללא mark'} / ${caps.hasMkmk ? 'mkmk' : 'ללא mkmk'}`],
    ];
    for (const [k, v] of rows) {
      const r = el('div', 'tok-transfer-cap-row');
      r.appendChild(el('span', 'tok-transfer-cap-key', undefined, k));
      r.appendChild(el('span', 'tok-transfer-cap-val', undefined, v));
      box.appendChild(r);
    }
    return box;
  }

  private render(): void {
    const focusKey = this.modal.captureFocus();
    this.element.innerHTML = '';
    const isEn = i18n.getLanguage() === 'en';
    this.element.dir = isEn ? 'ltr' : 'rtl';

    const card = el('div', 'tok-dialog tok-transfer-card');

    const head = el('div', 'tok-dialog-head');
    const headText = el('div', 'tok-dialog-head-text');
    headText.appendChild(el('h2', undefined, { 'data-modal-title': '' }, t('nikudTransferTitle')));
    headText.appendChild(el('p', 'tok-dialog-subtitle', undefined, t('nikudTransferSubtitle')));
    head.appendChild(headText);
    head.appendChild(iconButton('close', t('textCleanupCancel'), () => this.hide(), {
      attrs: { 'data-focus-key': 'close' },
    }));
    card.appendChild(head);

    const body = el('div', 'tok-dialog-body tok-transfer-body');

    // 1. License gate
    const licBox = el('label', 'tok-transfer-license');
    const licCheck = document.createElement('input');
    licCheck.type = 'checkbox';
    licCheck.checked = this.options.licenseConfirmed;
    licCheck.addEventListener('change', () => {
      this.options.licenseConfirmed = licCheck.checked;
      this.errorMsg = '';
    });
    licBox.appendChild(licCheck);
    licBox.appendChild(document.createTextNode(t('nikudTransferLicenseAck')));
    body.appendChild(licBox);

    // 2. Source & Target pickers
    const pickGrid = el('div', 'tok-transfer-grid');
    const makePicker = (role: 'source' | 'target', label: string, currentName: string) => {
      const col = el('div', 'tok-transfer-picker');
      col.appendChild(el('label', 'tok-transfer-label', undefined, label));
      const inp = document.createElement('input');
      inp.type = 'file';
      inp.accept = '.ttf,.otf';
      inp.addEventListener('change', () => {
        const f = inp.files?.[0] ?? null;
        void this.handleFilePick(role, f);
      });
      col.appendChild(inp);
      if (currentName) {
        col.appendChild(el('div', 'tok-transfer-file-name', undefined, currentName));
      }
      return col;
    };
    pickGrid.appendChild(makePicker('source', 'גופן מקור (עשיר בניקוד ובטעמים, TTF/OTF):', this.sourceName));
    pickGrid.appendChild(makePicker('target', 'גופן יעד (להוספת תמיכה, TTF/OTF):', this.targetName));
    body.appendChild(pickGrid);

    // Capability cards
    const capGrid = el('div', 'tok-transfer-grid');
    capGrid.appendChild(this.renderCapabilityTable('יכולות גופן מקור', this.sourceCaps));
    capGrid.appendChild(this.renderCapabilityTable('יכולות גופן יעד', this.targetCaps));
    body.appendChild(capGrid);

    // 3. Mode & special mark options
    const optsBox = el('div', 'tok-nakdan-controls');
    const modeRow = el('div', 'tok-nakdan-row');
    modeRow.appendChild(el('span', 'tok-nakdan-row-label', undefined, 'מצב פעולה:'));
    const modes: Array<{ id: NikudTransferMode; label: string }> = [
      { id: 'fullTransfer', label: 'תכנון העברה מלאה + חישוב עוגנים (GPOS/GSUB)' },
      { id: 'swapMarkOutlinesOnly', label: 'תכנון החלפת צורות סימנים בלבד' },
    ];
    for (const m of modes) {
      const lbl = el('label', 'tok-nakdan-radio-label');
      const r = document.createElement('input');
      r.type = 'radio';
      r.name = 'tok-transfer-mode';
      r.checked = this.options.mode === m.id;
      r.addEventListener('change', () => {
        if (r.checked) this.options.mode = m.id;
      });
      lbl.append(r, document.createTextNode(m.label));
      modeRow.appendChild(lbl);
    }
    optsBox.appendChild(modeRow);

    const encRow = el('div', 'tok-nakdan-row');
    encRow.appendChild(el('span', 'tok-nakdan-row-label', undefined, 'קידוד שווא נע:'));
    const encs: Array<{ id: ShevaNaTransferEncoding; label: string }> = [
      { id: 'ss06', label: 'OpenType ss06 (מומלץ — U+05B0 תקני)' },
      { id: 'unicode05c8', label: 'U+05C8 (מוסכמת IvriType לא תקנית — לא מוצגת בגופני מערכת)' },
    ];
    for (const e of encs) {
      const lbl = el('label', 'tok-nakdan-radio-label');
      const r = document.createElement('input');
      r.type = 'radio';
      r.name = 'tok-transfer-shevana';
      r.checked = this.options.shevaNaEncoding === e.id;
      r.addEventListener('change', () => {
        if (r.checked) this.options.shevaNaEncoding = e.id;
      });
      lbl.append(r, document.createTextNode(e.label));
      encRow.appendChild(lbl);
    }
    optsBox.appendChild(encRow);

    optsBox.appendChild(switchRow('כלול קמץ קטן (U+05C7)', this.options.includeQamatsQatan, (v) => {
      this.options.includeQamatsQatan = v;
    }));
    optsBox.appendChild(switchRow('כלול שווא נע (ss06 / U+05C8)', this.options.includeShevaNa, (v) => {
      this.options.includeShevaNa = v;
    }));
    optsBox.appendChild(switchRow('כלול דגש חזק (U+05C9 — מוסכמת IvriType לא תקנית, לא מוצגת בגופני מערכת)', this.options.includeDageshHazaq, (v) => {
      this.options.includeDageshHazaq = v;
    }));
    optsBox.appendChild(switchRow('השלם נו״ן הפוכה (U+05C6)', this.options.includeInvertedNun, (v) => {
      this.options.includeInvertedNun = v;
    }));
    body.appendChild(optsBox);

    // 4. Manual anchor override editor
    const anchorBox = el('div', 'tok-transfer-anchors');
    anchorBox.appendChild(el('div', 'tok-transfer-cap-title', undefined, 'דריסות עוגן ידניות (X/Y ביחידות גופן)'));
    const anchorRow = el('div', 'tok-transfer-anchor-row');

    const letterSel = document.createElement('select');
    for (const l of HEBREW_LETTERS) {
      const opt = document.createElement('option');
      opt.value = l;
      opt.textContent = l;
      opt.selected = l === this.draftBase;
      letterSel.appendChild(opt);
    }
    letterSel.addEventListener('change', () => { this.draftBase = letterSel.value; });

    const markSel = document.createElement('select');
    for (const m of MARK_OPTIONS) {
      const opt = document.createElement('option');
      opt.value = m.ch;
      opt.textContent = m.label;
      opt.selected = m.ch === this.draftMark;
      markSel.appendChild(opt);
    }
    markSel.addEventListener('change', () => { this.draftMark = markSel.value; });

    const dxInp = document.createElement('input');
    dxInp.type = 'number';
    dxInp.value = String(this.draftDx);
    dxInp.placeholder = 'dX';
    dxInp.addEventListener('input', () => { this.draftDx = Number(dxInp.value) || 0; });

    const dyInp = document.createElement('input');
    dyInp.type = 'number';
    dyInp.value = String(this.draftDy);
    dyInp.placeholder = 'dY';
    dyInp.addEventListener('input', () => { this.draftDy = Number(dyInp.value) || 0; });

    const addOvBtn = button('הוסף דריסה', {
      className: 'tok-btn tok-btn-secondary tok-btn-sm',
      onClick: () => {
        const next: AnchorOverride = {
          baseChar: this.draftBase,
          markChar: this.draftMark,
          dx: this.draftDx,
          dy: this.draftDy,
        };
        this.options.anchorOverrides = this.options.anchorOverrides.filter(
          (ov) => !(ov.baseChar === next.baseChar && ov.markChar === next.markChar)
        );
        this.options.anchorOverrides.push(next);
        this.render();
      },
    });
    anchorRow.append(letterSel, markSel, dxInp, dyInp, addOvBtn);
    anchorBox.appendChild(anchorRow);

    if (this.options.anchorOverrides.length > 0) {
      const list = el('div', 'tok-transfer-ov-list');
      for (const ov of this.options.anchorOverrides) {
        const row = el('div', 'tok-transfer-ov-item');
        const sample = el('span', 'tok-transfer-sample', { dir: 'rtl' }, `${ov.baseChar}${ov.markChar}`);
        row.appendChild(sample);
        row.appendChild(el('span', undefined, undefined, `dX=${ov.dx}, dY=${ov.dy}`));
        row.appendChild(button('הסר', {
          className: 'tok-btn tok-btn-ghost tok-btn-sm',
          onClick: () => {
            this.options.anchorOverrides = this.options.anchorOverrides.filter((x) => x !== ov);
            this.render();
          },
        }));
        list.appendChild(row);
      }
      anchorBox.appendChild(list);
    }

    // Stress-test preview line
    anchorBox.appendChild(
      el(
        'div',
        'tok-transfer-cap-empty',
        undefined,
        'דוגמאות תצוגה לבדיקת עוגנים (תווים U+05C8/U+05C9 אינם תקניים ב-Unicode ועשויים להופיע כריבוע בגופני מערכת):'
      )
    );
    const previewStrip = el('div', 'tok-transfer-preview-strip', { dir: 'rtl' });
    for (const s of OVERLAP_STRESS_SAMPLES) {
      const chip = el('span', 'tok-transfer-sample-chip', { title: s.label }, s.text);
      previewStrip.appendChild(chip);
    }
    anchorBox.appendChild(previewStrip);
    body.appendChild(anchorBox);

    if (this.errorMsg) {
      body.appendChild(el('div', 'tok-transfer-error', undefined, this.errorMsg));
    }

    if (this.plan) {
      const repBox = el('div', 'tok-transfer-report');
      repBox.appendChild(
        el(
          'div',
          'tok-transfer-cap-title',
          undefined,
          `דוח תכנון: ${this.plan.codepointsToTransfer.length} תווים להעברה | ${this.plan.overlaps.length} התראות | ${this.plan.appliedOverrides.length} דריסות עוגן`
        )
      );
      if (this.plan.warnings.length > 0) {
        for (const w of this.plan.warnings) {
          repBox.appendChild(el('div', 'tok-transfer-warn', undefined, w));
        }
      }
      if (this.plan.codepointsToTransfer.length > 0) {
        repBox.appendChild(
          el(
            'div',
            'tok-transfer-cap-empty',
            undefined,
            `תווים להשלמה: ${this.plan.codepointsToTransfer.slice(0, 16).map(formatCodepointHex).join(', ')}${this.plan.codepointsToTransfer.length > 16 ? '...' : ''}`
          )
        );
      }
      for (const ov of this.plan.overlaps) {
        repBox.appendChild(
          el('div', ov.severity === 'error' ? 'tok-transfer-error' : 'tok-transfer-warn', undefined, `${ov.sample} — ${ov.reason}`)
        );
      }
      body.appendChild(repBox);
    }

    card.appendChild(body);

    const footer = el('div', 'tok-dialog-foot tok-nakdan-foot');
    footer.appendChild(button(t('textCleanupCancel'), {
      className: 'tok-btn tok-btn-secondary',
      onClick: () => this.hide(),
    }));
    const exportBtn = button('ייצוא דוח JSON', {
      className: 'tok-btn tok-btn-secondary',
      onClick: () => this.exportReport(),
    });
    exportBtn.disabled = !this.plan;
    footer.appendChild(exportBtn);
    footer.appendChild(button('נתח ובנה תכנית העברה', {
      className: 'tok-btn tok-btn-secondary',
      onClick: () => this.runPlan(),
    }));
    footer.appendChild(button('בנה, התקן והחל במסמך', {
      className: 'tok-btn tok-btn-primary',
      onClick: () => void this.buildFont(),
    }));
    card.appendChild(footer);

    this.element.appendChild(card);
    this.modal.afterRender(focusKey);
  }
}
