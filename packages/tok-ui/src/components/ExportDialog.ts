import { t, tf, i18n } from '../i18n';
import type { PreflightReport } from '../engine/typesetBridge';
import { el, iconButton, button, switchRow, segmented, group, selectField } from '../ui';
import { ModalController } from './ModalController';
import { confirmDialog } from './ConfirmDialog';
import { getHostBridge } from '../platform/hostBridge.js';

export type ExportFormat = 'pdfx1a' | 'pdfx4' | 'pdf';
export type ExportRange = 'all' | 'spread' | 'range';

export interface ExportOptions {
  format: ExportFormat;
  range: ExportRange;
  fromPage: number;
  toPage: number;
  bleed: boolean;
  cropMarks: boolean;
  registrationMarks: boolean;
  colorProfile: 'fogra39' | 'fogra51' | 'iso-coated-v2' | 'gracol' | 'swop';
  impositionBooklet?: boolean;
  impositionRtl?: boolean;
  renderingIntent?: 'perceptual' | 'relative-colorimetric' | 'saturation' | 'absolute-colorimetric';
  softProofEnabled?: boolean;
  /** Reorder PDF streams for Fast Web View (Annex F linearization). */
  fastWebView?: boolean;
  fileName: string;
}

export interface ExportDialogContext {
  documentTitle: string;
  pageCount: number;
  /** Labels of the pages of the current spread, e.g. ["ב׳", "ג׳"]. */
  spreadLabels: string[];
  preflightStatus: 'clean' | 'warning' | 'error';
  preflightReport?: PreflightReport | null;
  /**
   * The pages of the current spread exactly as the page viewer draws them (detached copies),
   * right-hand page first. Missing when the viewer cannot provide them.
   */
  previewSheets?: HTMLElement[];
}

export interface ExportDialogCallbacks {
  onExport: (options: ExportOptions) => void;
  /** Renders the real PDF with these options and shows it before anything is saved. */
  onPreviewPdf?: (options: ExportOptions) => void;
  /** Opens the full print-check dialog (the export dialog is closed first and reopened after). */
  onShowPreflight?: () => void;
  /** Fired when the format or bleed changes, so the print check can follow the export settings. */
  onSettingsChange?: (settings: { format: ExportFormat; bleed: boolean }) => void;
}

/** Folder part of a path, or '' when it has none. */
function dirName(path: string): string {
  const i = Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\'));
  return i > 0 ? path.slice(0, i) : '';
}

function baseName(path: string): string {
  return path.slice(Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\')) + 1);
}

function joinPath(dir: string, name: string): string {
  if (!dir) return name;
  const sep = dir.includes('\\') && !dir.includes('/') ? '\\' : '/';
  return dir.endsWith('/') || dir.endsWith('\\') ? `${dir}${name}` : `${dir}${sep}${name}`;
}

/** "פרויקט.tok" -> "פרויקט.pdf" */
export function defaultExportFileName(documentTitle: string): string {
  const base = documentTitle.replace(/\.tok$/i, '').replace(/[\\/:*?"<>|]+/g, '').replace(/[\s—–-]+/g, '-').replace(/^-+|-+$/g, '');
  return `${base || 'TypesetOK'}.pdf`;
}

const FORMATS: { id: ExportFormat; code: string; titleKey: string; descKey: string; recommended?: boolean }[] = [
  { id: 'pdfx1a', code: 'PDF/X-1a', titleKey: 'exportX1aTitle', descKey: 'exportX1aDesc', recommended: true },
  { id: 'pdfx4', code: 'PDF/X-4', titleKey: 'exportX4Title', descKey: 'exportX4Desc' },
  { id: 'pdf', code: 'PDF', titleKey: 'exportScreenTitle', descKey: 'exportScreenDesc' }
];

/** Pixel width the real page preview is fitted to. */
const PREVIEW_WIDTH_PX = 252;

interface ExportRefs {
  subtitle: HTMLElement;
  formatDesc: HTMLElement;
  formatGroup: HTMLElement;
  rangeGroup: HTMLElement;
  rangeExtra: HTMLElement;
  rangeFromInput: HTMLInputElement;
  rangeToInput: HTMLInputElement;
  rangeInputsWrap: HTMLElement;
  rangeSummary: HTMLElement;
  profileSelect: HTMLSelectElement;
  intentSelect: HTMLSelectElement;
  bleedSwitch: HTMLButtonElement | null;
  cropSwitch: HTMLButtonElement | null;
  regSwitch: HTMLButtonElement | null;
  impositionSwitch: HTMLButtonElement | null;
  nameInput: HTMLInputElement;
  saveDirLabel: HTMLElement;
  preview: HTMLElement;
  spreadLabel: HTMLElement;
  checkSlot: HTMLElement;
}

export class ExportDialog {
  public element: HTMLElement;
  private callbacks: ExportDialogCallbacks;
  private modal: ModalController;
  private isVisible = false;
  private mountedLang = '';
  private refs: ExportRefs | null = null;
  /** Folder the PDF is written to unless the user picks another one (the projects folder). */
  private saveDir = '';
  private context: ExportDialogContext = { documentTitle: '', pageCount: 0, spreadLabels: [], preflightStatus: 'clean', preflightReport: null };
  private options: ExportOptions = {
    format: 'pdfx1a',
    range: 'all',
    fromPage: 1,
    toPage: 1,
    bleed: true,
    cropMarks: true,
    registrationMarks: false,
    colorProfile: 'fogra39',
    fileName: ''
  };

  constructor(callbacks: ExportDialogCallbacks) {
    this.callbacks = callbacks;
    this.element = el('div', 'tok-overlay tok-export-overlay');
    this.modal = new ModalController(this.element, () => this.hide(), { closeOnBackdrop: true });
    i18n.onChange(() => {
      if (this.isVisible) {
        this.ensureMounted(true);
        this.syncContext();
        this.syncOptions();
      }
    });
  }

  public show(context: ExportDialogContext): void {
    const docChanged = context.documentTitle !== this.context.documentTitle;
    this.context = context;
    if (docChanged || !this.options.fileName) this.options.fileName = defaultExportFileName(context.documentTitle);
    this.options.toPage = Math.min(Math.max(this.options.toPage, 1), Math.max(1, context.pageCount));
    if (docChanged) this.options.toPage = Math.max(1, context.pageCount);
    this.isVisible = true;
    this.element.classList.add('tok-open');
    this.ensureMounted(false);
    this.syncContext();
    this.syncOptions();
    this.modal.opened();
    if (!this.saveDir) void this.loadDefaultSaveDir();
  }

  /** The PDF is saved in the TypesetOK projects folder by default. */
  private async loadDefaultSaveDir(): Promise<void> {
    try {
      const host = getHostBridge();
      if (!host.has('getProjectsDir')) return;
      const dir = await host.getProjectsDir();
      if (dir && !this.saveDir) {
        this.saveDir = dir;
        if (this.isVisible) this.syncSaveDir();
      }
    } catch {
      /* without a known folder the host decides where a bare file name goes */
    }
  }

  /** Final output path: the chosen folder (projects folder by default) plus the file name. */
  private outputPath(): string {
    const o = this.options;
    let name = o.fileName.trim() || defaultExportFileName(this.context.documentTitle);
    if (!/\.pdf$/i.test(name)) name += '.pdf';
    o.fileName = name;
    o.fromPage = Math.min(o.fromPage, o.toPage);
    o.toPage = Math.max(o.fromPage, o.toPage);
    return joinPath(this.saveDir, name);
  }

  public hide(): void {
    if (!this.isVisible) return;
    this.isVisible = false;
    this.element.classList.remove('tok-open');
    this.modal.closed();
  }

  private ensureMounted(forceRebuild: boolean): void {
    const lang = i18n.getLanguage();
    if (!forceRebuild && this.refs && this.mountedLang === lang) return;
    const focusKey = forceRebuild ? this.modal.captureFocus() : null;
    this.mountedLang = lang;
    this.element.innerHTML = '';
    this.element.dir = i18n.getDirection();
    const o = this.options;

    const card = el('div', 'tok-dialog tok-export-card');

    const head = el('div', 'tok-dialog-head');
    const headText = el('div', 'tok-dialog-head-text');
    headText.appendChild(el('h2', undefined, { 'data-modal-title': '' }, t('exportTitle')));
    const subtitle = el('p');
    headText.appendChild(subtitle);
    head.appendChild(headText);
    head.appendChild(iconButton('close', t('exportCancel'), () => this.hide(), { attrs: { 'data-focus-key': 'close' } }));
    card.appendChild(head);

    const body = el('div', 'tok-dialog-body');

    const form = el('div', 'tok-export-form');
    form.style.gap = '14px';

    const fmtBox = el('div', undefined, { style: 'display:flex;flex-direction:column;gap:6px' });
    const formatGroup = segmented(
      t('exportFormat'),
      FORMATS.map((f) => ({ id: f.id, label: f.recommended ? `${f.code} ★` : f.code })),
      o.format,
      (id) => {
        o.format = id;
        this.callbacks.onSettingsChange?.({ format: o.format, bleed: o.bleed });
        this.syncOptions();
      },
      { fill: true, focusPrefix: 'format' }
    );
    fmtBox.appendChild(formatGroup);
    const formatDesc = el('span', undefined, { style: 'font-size:12px;color:var(--tok-text-secondary)' });
    fmtBox.appendChild(formatDesc);
    form.appendChild(group(t('exportFormat'), fmtBox));

    const rangeRow = el('div', undefined, { style: 'display:flex;align-items:center;gap:12px;flex-wrap:wrap' });
    const rangeGroup = segmented(t('exportPages'), [
      { id: 'all', label: t('exportAllPages') },
      { id: 'spread', label: t('exportCurrentSpread') },
      { id: 'range', label: t('exportRange') }
    ], o.range, (id) => {
      o.range = id;
      this.syncRange();
    }, { focusPrefix: 'range' });
    rangeRow.appendChild(rangeGroup);

    const rangeExtra = el('div', undefined, { style: 'display:contents' });
    const rangeInputsWrap = el('div', undefined, { style: 'display:none;align-items:center;gap:12px;flex-wrap:wrap' });
    const makeNum = (labelKey: string, key: string, set: (v: number) => void) => {
      const wrap = el('label', undefined, { style: 'display:flex;align-items:center;gap:6px;font-size:12px;color:var(--tok-text-secondary)' });
      wrap.appendChild(el('span', undefined, undefined, t(labelKey)));
      const input = el('input', 'tok-input tok-input-number', { type: 'number', min: '1', max: '1', 'data-focus-key': key }) as HTMLInputElement;
      input.style.width = '72px';
      input.addEventListener('change', () => {
        const max = Math.max(1, this.context.pageCount);
        const v = Math.max(1, Math.min(max, parseInt(input.value, 10) || 1));
        input.value = String(v);
        set(v);
      });
      wrap.appendChild(input);
      return { wrap, input };
    };
    const fromField = makeNum('exportRangeFrom', 'range-from', (v) => {
      o.fromPage = v;
      if (o.fromPage > o.toPage) o.toPage = o.fromPage;
      this.syncRange();
    });
    const toField = makeNum('exportRangeTo', 'range-to', (v) => {
      o.toPage = v;
      if (o.toPage < o.fromPage) o.fromPage = o.toPage;
      this.syncRange();
    });
    rangeInputsWrap.appendChild(fromField.wrap);
    rangeInputsWrap.appendChild(toField.wrap);
    const rangeSummary = el('span', undefined, { style: 'font-size:12px;color:var(--tok-text-secondary)' });
    rangeExtra.appendChild(rangeInputsWrap);
    rangeExtra.appendChild(rangeSummary);
    rangeRow.appendChild(rangeExtra);
    form.appendChild(group(t('exportPages'), rangeRow));

    const two = el('div', undefined, { style: 'display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:20px;align-items:start' });
    const marks = el('div', undefined, { style: 'display:flex;flex-direction:column;gap:2px' });
    const bleedRow = switchRow(t('exportBleed'), o.bleed, (v) => {
      o.bleed = v;
      this.callbacks.onSettingsChange?.({ format: o.format, bleed: o.bleed });
    }, { focusKey: 'bleed' });
    const cropRow = switchRow(t('exportCropMarks'), o.cropMarks, (v) => (o.cropMarks = v), { focusKey: 'crop' });
    const regRow = switchRow(t('exportRegMarks'), o.registrationMarks, (v) => (o.registrationMarks = v), { focusKey: 'reg' });
    marks.appendChild(bleedRow);
    marks.appendChild(cropRow);
    marks.appendChild(regRow);
    two.appendChild(group(t('exportMarks'), marks));
    const profileSelect = selectField(t('exportProfile'), [
      { value: 'fogra39', label: t('exportProfileFogra39') },
      { value: 'fogra51', label: t('exportProfileFogra51') },
      { value: 'iso-coated-v2', label: t('exportProfileIsoCoated') },
      { value: 'gracol', label: t('exportProfileGracol') },
      { value: 'swop', label: t('exportProfileSwop') }
    ], o.colorProfile, (v) => (o.colorProfile = v as ExportOptions['colorProfile']), { 'data-focus-key': 'profile', disabled: o.format === 'pdf' });
    two.appendChild(group(t('exportProfile'), profileSelect));
    form.appendChild(two);

    const prepressAdv = el('div', undefined, { style: 'display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:16px;align-items:start' });
    const impBox = el('div', undefined, { style: 'display:flex;flex-direction:column;gap:2px' });
    const impositionRow = switchRow(t('exportImpositionBooklet'), Boolean(o.impositionBooklet), (v) => {
      o.impositionBooklet = v;
      if (v && o.impositionRtl === undefined) o.impositionRtl = true;
    }, { focusKey: 'imposition-booklet' });
    const fastWebRow = switchRow(
      i18n.getLanguage() === 'en'
        ? 'Fast Web View (linearized PDF)'
        : 'PDF לתצוגה מהירה באינטרנט (Fast Web View)',
      Boolean(o.fastWebView),
      (v) => { o.fastWebView = v; },
      { focusKey: 'fast-web-view' }
    );
    impBox.appendChild(impositionRow);
    impBox.appendChild(fastWebRow);
    prepressAdv.appendChild(group(t('exportImpositionSection'), impBox));
    const intentSelect = selectField(t('exportRenderingIntent'), [
      { value: 'relative-colorimetric', label: t('exportIntentRelative') },
      { value: 'perceptual', label: t('exportIntentPerceptual') },
      { value: 'saturation', label: t('exportIntentSaturation') },
      { value: 'absolute-colorimetric', label: t('exportIntentAbsolute') }
    ], o.renderingIntent || 'relative-colorimetric', (v) => (o.renderingIntent = v as ExportOptions['renderingIntent']), { 'data-focus-key': 'rendering-intent' });
    prepressAdv.appendChild(group(t('exportRenderingIntent'), intentSelect));
    form.appendChild(prepressAdv);

    const fileBox = el('div', undefined, { style: 'display:flex;flex-direction:column;gap:6px' });
    const nameWrap = el('div', undefined, { style: 'display:flex;align-items:center;gap:6px' });
    const nameInput = el('input', 'tok-input', { id: 'tok-export-name', type: 'text', 'data-focus-key': 'file-name', spellcheck: 'false', 'aria-label': t('exportFileName') }) as HTMLInputElement;
    nameInput.style.flex = '1';
    nameInput.style.minWidth = '0';
    nameInput.addEventListener('input', () => (o.fileName = nameInput.value));
    nameWrap.appendChild(nameInput);
    if (getHostBridge().has('showSaveDialog')) {
      nameWrap.appendChild(button(t('exportBrowse'), {
        className: 'tok-btn tok-btn-sm',
        icon: 'folder',
        attrs: { 'data-focus-key': 'browse-export-file', title: t('exportChooseLocation') },
        onClick: async () => {
          const host = getHostBridge();
          if (!host.has('showSaveDialog')) return;
          const path = await host.showSaveDialog({
            defaultPath: joinPath(this.saveDir, o.fileName.trim() || defaultExportFileName(this.context.documentTitle)),
            filters: [{ name: 'PDF Document', extensions: ['pdf'] }]
          });
          if (path) {
            this.saveDir = dirName(path) || this.saveDir;
            o.fileName = baseName(path);
            this.syncFileInputs();
          }
        }
      }));
    }
    fileBox.appendChild(nameWrap);
    const saveDirLabel = el('span', undefined, {
      dir: 'ltr',
      style: 'display:none;font-size:12px;color:var(--tok-text-secondary);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;text-align:start'
    });
    fileBox.appendChild(saveDirLabel);
    form.appendChild(group(t('exportFileName'), fileBox));
    body.appendChild(form);

    const side = el('aside', 'tok-export-side', { 'aria-label': t('exportCheckAria') });
    const preview = el('div', 'tok-export-preview', { role: 'img' });
    preview.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      e.stopPropagation();
    });
    side.appendChild(preview);
    const spreadLabel = el('span', undefined, { style: 'text-align:center;font-size:12px;color:var(--tok-text-secondary)' });
    side.appendChild(spreadLabel);
    const checkSlot = el('div', undefined, { style: 'display:contents' });
    side.appendChild(checkSlot);
    body.appendChild(side);
    card.appendChild(body);

    const foot = el('div', 'tok-dialog-foot');
    foot.appendChild(el('span', 'tok-grow'));
    foot.appendChild(button(t('exportCancel'), { attrs: { 'data-focus-key': 'cancel' }, onClick: () => this.hide() }));
    if (this.callbacks.onPreviewPdf) {
      foot.appendChild(button(t('exportPdfPreviewBtn'), {
        icon: 'eye',
        attrs: { 'data-focus-key': 'preview-pdf' },
        onClick: () => {
          const path = this.outputPath();
          this.hide();
          this.callbacks.onPreviewPdf?.({ ...o, fileName: path });
        }
      }));
    }
    foot.appendChild(button(t('exportGo'), {
      className: 'tok-btn tok-btn-primary',
      icon: 'export',
      attrs: { 'data-focus-key': 'export' },
      onClick: async () => {
        if (this.context.preflightStatus === 'error') {
          const proceed = await confirmDialog({
            title: t('statusPreflightErrors'),
            message: t('exportPreflightProceedConfirm'),
            confirmLabel: t('exportGo'),
            cancelLabel: t('exportCancel'),
            danger: true
          });
          if (!proceed) return;
        }
        const path = this.outputPath();
        this.hide();
        this.callbacks.onExport({ ...o, fileName: path });
      }
    }));
    card.appendChild(foot);

    this.element.appendChild(card);

    this.refs = {
      subtitle,
      formatDesc,
      formatGroup,
      rangeGroup,
      rangeExtra,
      rangeFromInput: fromField.input,
      rangeToInput: toField.input,
      rangeInputsWrap,
      rangeSummary,
      profileSelect,
      intentSelect,
      bleedSwitch: bleedRow.querySelector<HTMLButtonElement>('[role="switch"]'),
      cropSwitch: cropRow.querySelector<HTMLButtonElement>('[role="switch"]'),
      regSwitch: regRow.querySelector<HTMLButtonElement>('[role="switch"]'),
      impositionSwitch: impositionRow.querySelector<HTMLButtonElement>('[role="switch"]'),
      nameInput,
      saveDirLabel,
      preview,
      spreadLabel,
      checkSlot
    };
    this.modal.afterRender(focusKey);
  }

  private syncContext(): void {
    const r = this.refs;
    if (!r) return;
    r.subtitle.textContent = tf('exportSubtitle', {
      doc: this.context.documentTitle.replace(/\.tok$/i, ''),
      n: this.context.pageCount
    });
    const maxPage = String(Math.max(1, this.context.pageCount));
    r.rangeFromInput.setAttribute('max', maxPage);
    r.rangeToInput.setAttribute('max', maxPage);
    const spreadText = this.context.spreadLabels.join(' – ');
    r.preview.setAttribute('aria-label', `${t('exportPreview')}: ${spreadText}`);
    r.preview.replaceChildren(this.buildPagePreview());
    r.spreadLabel.textContent = spreadText;
    r.checkSlot.replaceChildren(this.buildCheckSummary());
    this.syncSaveDir();
  }

  private syncOptions(): void {
    const r = this.refs;
    if (!r) return;
    const o = this.options;
    const chosen = FORMATS.find((f) => f.id === o.format) ?? FORMATS[0];
    r.formatDesc.textContent = `${t(chosen.titleKey)} — ${t(chosen.descKey)}`;
    r.formatGroup.querySelectorAll<HTMLButtonElement>('.tok-seg-btn').forEach((btn) => {
      btn.setAttribute('aria-pressed', String(btn.dataset.focusKey === `format-${o.format}`));
    });
    r.profileSelect.value = o.colorProfile;
    r.profileSelect.disabled = o.format === 'pdf';
    if (o.format === 'pdf') r.profileSelect.setAttribute('disabled', '');
    else if (typeof r.profileSelect.removeAttribute === 'function') r.profileSelect.removeAttribute('disabled');
    r.intentSelect.value = o.renderingIntent || 'relative-colorimetric';
    r.bleedSwitch?.setAttribute('aria-checked', String(o.bleed));
    r.cropSwitch?.setAttribute('aria-checked', String(o.cropMarks));
    r.regSwitch?.setAttribute('aria-checked', String(o.registrationMarks));
    r.impositionSwitch?.setAttribute('aria-checked', String(Boolean(o.impositionBooklet)));
    this.syncRange();
    this.syncFileInputs();
  }

  private syncRange(): void {
    const r = this.refs;
    if (!r) return;
    const o = this.options;
    r.rangeGroup.querySelectorAll<HTMLButtonElement>('.tok-seg-btn').forEach((btn) => {
      btn.setAttribute('aria-pressed', String(btn.dataset.focusKey === `range-${o.range}`));
    });
    if (o.range === 'range') {
      r.rangeInputsWrap.style.display = 'flex';
      r.rangeSummary.style.display = 'none';
      r.rangeFromInput.value = String(o.fromPage);
      r.rangeToInput.value = String(o.toPage);
    } else {
      r.rangeInputsWrap.style.display = 'none';
      r.rangeSummary.style.display = '';
      r.rangeSummary.textContent = o.range === 'all'
        ? tf('welcomePagesCount', { n: this.context.pageCount })
        : this.context.spreadLabels.join(' – ');
    }
  }

  private syncFileInputs(): void {
    const r = this.refs;
    if (!r) return;
    if (r.nameInput.value !== this.options.fileName) {
      r.nameInput.value = this.options.fileName;
    }
    this.syncSaveDir();
  }

  private syncSaveDir(): void {
    const r = this.refs;
    if (!r) return;
    if (this.saveDir) {
      r.saveDirLabel.style.display = '';
      r.saveDirLabel.title = this.saveDir;
      r.saveDirLabel.textContent = `${t('exportSaveIn')}: ${this.saveDir}`;
    } else {
      r.saveDirLabel.style.display = 'none';
      r.saveDirLabel.textContent = '';
    }
  }

  /** The current spread as the page viewer draws it, scaled to the side column. */
  private buildPagePreview(): HTMLElement {
    const sheets = this.context.previewSheets ?? [];
    const sizes = sheets.map((s) => ({
      w: Number(s.dataset.widthPt) || s.offsetWidth || 1,
      h: Number(s.dataset.heightPt) || s.offsetHeight || 1
    }));
    if (sheets.length === 0) {
      return el('div', undefined, { style: 'color:var(--tok-text-secondary);font-size:12px;padding:24px 0' }, t('exportPreview'));
    }
    const PT_TO_PX = 96 / 72;
    const totalWidthPx = sizes.reduce((n, s) => n + s.w * PT_TO_PX, 0);
    const scale = Math.min(1, PREVIEW_WIDTH_PX / totalWidthPx);
    const spread = el('div');
    spread.dir = 'rtl';
    sheets.forEach((sheet, i) => {
      const holder = el('div', undefined, {
        style: `position:relative;flex:none;overflow:hidden;width:${(sizes[i].w * PT_TO_PX * scale).toFixed(2)}px;height:${(sizes[i].h * PT_TO_PX * scale).toFixed(2)}px;`
      });
      sheet.style.position = 'absolute';
      sheet.style.top = '0';
      sheet.style.left = '0';
      sheet.style.margin = '0';
      sheet.style.transformOrigin = '0 0';
      sheet.style.transform = `scale(${scale})`;
      holder.appendChild(sheet);
      spread.appendChild(holder);
    });
    return spread;
  }

  /** One badge, the error/warning counts and a link to the full print-check dialog. */
  private buildCheckSummary(): HTMLElement {
    const report = this.context.preflightReport;
    const status: 'clean' | 'warning' | 'error' = report
      ? report.overall_status === 'Fail'
        ? 'error'
        : report.overall_status === 'Warning'
        ? 'warning'
        : 'clean'
      : this.context.preflightStatus;
    const card = el('div', 'tok-card', { style: 'display:flex;flex-direction:column;gap:12px;padding:16px' });
    const head = el('div', 'tok-check-head', { style: 'display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:8px' });
    head.appendChild(el('span', undefined, undefined, t('exportCheckTitle')));
    const badgeClass = status === 'clean' ? 'tok-badge-success' : status === 'warning' ? 'tok-badge-warning' : 'tok-badge-error';
    const badge = el('span', `tok-badge ${badgeClass}`);
    badge.appendChild(el('span', 'tok-dot', { 'aria-hidden': 'true' }));
    badge.appendChild(el('span', undefined, undefined, status === 'clean' ? t('inspReadyForPrint') : status === 'warning' ? t('exportCheckWarnings') : t('exportCheckErrors')));
    head.appendChild(badge);
    card.appendChild(head);
    if (report && Array.isArray(report.checks) && status !== 'clean') {
      const e = report.checks.filter((c) => c.status === 'Fail').length;
      const w = report.checks.filter((c) => c.status === 'Warning').length;
      card.appendChild(el('span', undefined, { style: 'font-size:12px;color:var(--tok-text-secondary)' }, tf('exportCheckCounts', { e, w })));
    }
    if (this.callbacks.onShowPreflight) {
      card.appendChild(button(t('exportCheckDetails'), {
        className: 'tok-btn tok-btn-sm',
        attrs: { 'data-focus-key': 'show-preflight' },
        onClick: () => {
          this.hide();
          this.callbacks.onShowPreflight?.();
        }
      }));
    }
    return card;
  }
}
