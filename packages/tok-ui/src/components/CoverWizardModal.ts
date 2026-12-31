import { ModalController } from './ModalController';
import { i18n, t, tf } from '../i18n';
import { el, button, iconButton, segmented, selectField, switchRow } from '../ui';
import { friendlyErrorText } from '../utils/friendlyErrors';
import { MIN_SPINE_TEXT_MM, PAPER_STOCKS, computeCoverGeometry, type CoverGeometry } from '../utils/coverGeometry.js';
import { blurbOverflows, buildCoverSvg, estimateTextWidth, type CoverContent, type MeasureText } from '../utils/coverArtwork.js';
import { parseIsbn13 } from '../utils/isbnBarcode.js';
import { TORAH_BINDINGS, TORAH_BINDING_ORDER, resolveTorahBinding, type TorahBindingChoice, type TorahBindingId } from '../utils/torahCover.js';
import type { MockupArtwork } from './BookMockupModal';
import { coverFontCss, createTextMeasurer, downloadBlob, rasterizeCover } from '../services/coverExport.js';
import { getHostBridge } from '../platform/hostBridge.js';
import { OrnamentsPickerModal } from './OrnamentsPickerModal';

export interface CoverWizardDocument {
  documentId: string;
  title: string;
  subtitle: string;
  author: string;
  binding: TorahBindingChoice | undefined;
  pageCount: number;
  pageWidthMm: number;
  pageHeightMm: number;
}

export interface CoverWizardCallbacks {
  getDocument: () => CoverWizardDocument;
  onOpenMockup: () => void;
  onNotify: (message: string, isError?: boolean) => void;
}

interface CoverForm {
  title: string;
  subtitle: string;
  author: string;
  blurb: string;
  isbn: string;
  frontImage: string | null;
  binding: TorahBindingId;
  pageCount: number;
  paperId: string;
  caliperMm: number;
  allowanceMm: number;
  bleedMm: number;
  spineReadsDown: boolean;
  marks: boolean;
}

/** Full wrap cover (back, spine, front) sized from the page count and paper, with an ISBN barcode. */
export class CoverWizardModal {
  public readonly element: HTMLElement;
  private readonly modal: ModalController;
  private visible = false;
  private busy = false;
  private doc!: CoverWizardDocument;
  private form!: CoverForm;
  private measure: MeasureText = estimateTextWidth;
  private preview!: HTMLElement;
  private sizeLine!: HTMLElement;
  private warnings!: HTMLElement;
  private isbnNote!: HTMLElement;
  private caliperInput!: HTMLInputElement;
  private exportBtns: HTMLButtonElement[] = [];

  constructor(private readonly callbacks: CoverWizardCallbacks) {
    this.element = el('div', 'tok-overlay tok-cover-overlay');
    this.modal = new ModalController(this.element, () => this.hide());
    i18n.onChange(() => {
      if (this.visible) this.mount();
    });
  }

  /** The current cover for the 3D view, whether or not this dialog was ever opened. */
  public async artwork(): Promise<MockupArtwork> {
    if (!this.visible) this.prepare();
    await this.loadFonts();
    const geometry = this.geometry();
    const binding = TORAH_BINDINGS[this.form.binding];
    return { title: this.form.title.trim(), geometry, boardColor: binding.spineBg, svg: buildCoverSvg(geometry, this.content(), binding, {}, this.measure) };
  }

  private loadFonts(): Promise<unknown> {
    return Promise.all(['400', '700'].map((w) => document.fonts?.load(`${w} 20px 'Frank Ruhl Libre'`, 'אב')));
  }

  private prepare(): void {
    const doc = this.callbacks.getDocument();
    // Text typed here survives closing the dialog, for as long as the same document is open.
    const sameDocument = this.form && this.doc.documentId === doc.documentId;
    this.doc = doc;
    if (sameDocument) {
      this.form.pageCount = doc.pageCount;
    } else {
      this.form = {
        title: doc.title,
        subtitle: doc.subtitle,
        author: doc.author,
        blurb: '',
        isbn: '',
        frontImage: null,
        binding: resolveTorahBinding(doc.title, undefined, doc.binding).id,
        pageCount: doc.pageCount,
        paperId: 'offset-80',
        caliperMm: 0.104,
        allowanceMm: 0.6,
        bleedMm: 3,
        spineReadsDown: true,
        marks: true
      };
    }
    this.measure = createTextMeasurer() ?? estimateTextWidth;
  }

  public show(): void {
    this.prepare();
    this.visible = true;
    this.mount();
    this.element.classList.add('tok-open');
    this.modal.opened();
    // Measure again once both weights are loaded, so line breaks match the final font.
    void this.loadFonts().then(() => {
      if (this.visible) this.sync();
    });
  }

  public hide(): void {
    if (!this.visible) return;
    this.visible = false;
    this.element.classList.remove('tok-open');
    this.modal.closed();
  }

  private geometry(): CoverGeometry {
    return computeCoverGeometry({
      pageWidthMm: this.doc.pageWidthMm,
      pageHeightMm: this.doc.pageHeightMm,
      pageCount: this.form.pageCount,
      caliperMm: this.form.caliperMm,
      coverAllowanceMm: this.form.allowanceMm,
      bleedMm: this.form.bleedMm,
      rtl: true
    });
  }

  private content(): CoverContent {
    const f = this.form;
    return {
      title: f.title.trim(),
      subtitle: f.subtitle.trim(),
      author: f.author.trim(),
      blurb: f.blurb.trim(),
      isbn: parseIsbn13(f.isbn),
      frontImage: f.frontImage,
      spineReadsDown: f.spineReadsDown
    };
  }

  private sync(): void {
    const g = this.geometry();
    const content = this.content();
    const svg = buildCoverSvg(g, content, TORAH_BINDINGS[this.form.binding], { guides: true }, this.measure);
    this.preview.innerHTML = svg;
    const node = this.preview.querySelector('svg');
    node?.removeAttribute('width');
    node?.removeAttribute('height');
    node?.setAttribute('role', 'img');
    node?.setAttribute('aria-label', t('coverPreview'));
    this.sizeLine.textContent = tf('coverSizeLine', { spine: g.spineMm.toFixed(1), w: g.widthMm.toFixed(1), h: g.heightMm.toFixed(1) });

    const isbnInvalid = this.form.isbn.trim() !== '' && content.isbn === null;
    this.isbnNote.textContent = isbnInvalid ? t('coverIsbnInvalid') : '';
    const notes: string[] = [];
    if (g.spineMm < MIN_SPINE_TEXT_MM) notes.push(tf('coverSpineTooThin', { min: MIN_SPINE_TEXT_MM }));
    if (blurbOverflows(g.back, content, this.measure)) notes.push(t('coverBlurbTooLong'));
    this.warnings.replaceChildren(...notes.map((text) => el('p', undefined, undefined, text)));
  }

  private field(labelText: string, control: HTMLElement): HTMLElement {
    const field = el('label', 'tok-field');
    field.append(el('span', 'tok-field-label', undefined, labelText), control);
    return field;
  }

  private textField(key: 'title' | 'subtitle' | 'author' | 'isbn', labelText: string): HTMLElement {
    const input = el('input', 'tok-input', { type: 'text', value: this.form[key], 'data-focus-key': key, dir: key === 'isbn' ? 'ltr' : 'auto' });
    input.addEventListener('input', () => {
      this.form[key] = input.value;
      this.sync();
    });
    return this.field(labelText, input);
  }

  private numberField(key: 'pageCount' | 'caliperMm' | 'allowanceMm' | 'bleedMm', labelText: string, max: number, step: number): { field: HTMLElement; input: HTMLInputElement } {
    const input = el('input', 'tok-input', { type: 'number', min: 0, max, step, value: this.form[key], 'data-focus-key': key });
    input.addEventListener('input', () => {
      this.form[key] = Math.min(max, Math.max(0, Number(input.value) || 0));
      this.sync();
    });
    return { field: this.field(labelText, input), input };
  }

  private mount(): void {
    const focusKey = this.modal.captureFocus();
    const f = this.form;
    this.element.dir = i18n.getDirection();
    const dialog = el('div', 'tok-dialog tok-tool-dialog tok-cover-dialog');

    const head = el('div', 'tok-dialog-head');
    const headText = el('div', 'tok-dialog-head-text');
    headText.append(
      el('h2', undefined, { 'data-modal-title': '' }, t('coverTitle')),
      el('p', undefined, undefined, t('coverSubtitle'))
    );
    head.append(headText, iconButton('close', t('close'), () => this.hide()));

    const formEl = el('div', 'tok-cover-form', { 'data-scroll-key': 'form' });
    const blurb = el('textarea', 'tok-input tok-cover-blurb', { rows: 4, dir: 'auto', 'data-focus-key': 'blurb' });
    blurb.value = f.blurb;
    blurb.addEventListener('input', () => {
      f.blurb = blurb.value;
      this.sync();
    });

    const swatches = el('div', 'tok-insp-cover-swatches', { role: 'group', 'aria-label': t('inspCoverBinding') });
    for (const id of TORAH_BINDING_ORDER) {
      const preset = TORAH_BINDINGS[id];
      const label = i18n.getLanguage() === 'he' ? preset.labelHe : preset.labelEn;
      const swatch = el('button', 'tok-cover-swatch-btn', {
        type: 'button', title: label, 'aria-label': label, 'aria-pressed': String(id === f.binding), style: `background:${preset.swatchHex}`
      });
      swatch.addEventListener('click', () => {
        f.binding = id;
        swatches.querySelectorAll('button').forEach((b) => b.setAttribute('aria-pressed', String(b === swatch)));
        this.sync();
      });
      swatches.appendChild(swatch);
    }

    const picker = el('input', undefined, { type: 'file', accept: 'image/png,image/jpeg,image/webp', hidden: true });
    const clearImage = button(t('coverImageClear'), {
      attrs: { hidden: f.frontImage === null },
      onClick: () => {
        f.frontImage = null;
        clearImage.hidden = true;
        this.sync();
      }
    });
    picker.addEventListener('change', () => {
      const file = picker.files?.[0];
      picker.value = '';
      if (!file) return;
      const reader = new FileReader();
      reader.onload = () => {
        f.frontImage = String(reader.result);
        clearImage.hidden = false;
        this.sync();
      };
      reader.onerror = () => this.callbacks.onNotify(friendlyErrorText(reader.error), true);
      reader.readAsDataURL(file);
    });
    const imageRow = el('div', 'tok-cover-row');
    const pickOrnamentBtn = button(i18n.getLanguage() === 'he' ? 'ספריית עיטורים' : 'Ornaments library', {
      icon: 'sparkle',
      onClick: () => {
        const pickerModal = new OrnamentsPickerModal((_ornId, assetPath) => {
          if (assetPath) {
            f.frontImage = assetPath;
            clearImage.hidden = false;
            this.sync();
          }
          pickerModal.element.remove();
        });
        document.body.appendChild(pickerModal.element);
        void pickerModal.show();
      }
    });
    const pickCoverBtn = button(t('coverImagePick'), {
      icon: 'image',
      onClick: async () => {
        const host = getHostBridge();
        if (host.has('showOpenDialog') && host.has('importImageAsset')) {
          try {
            const picked = await host.showOpenDialog({
              filters: [{ name: 'Images', extensions: ['png', 'jpg', 'jpeg', 'webp', 'gif'] }]
            });
            if (picked) {
              const imported = await host.importImageAsset(picked);
              if (imported?.previewUrl || imported?.assetPath) {
                // Store binary asset URL instead of large base64 strings in localStorage.
                f.frontImage = imported.previewUrl || imported.assetPath;
                clearImage.hidden = false;
                this.sync();
                return;
              }
            }
            return;
          } catch (err) {
            this.callbacks.onNotify(friendlyErrorText(err), true);
            return;
          }
        }
        picker.click();
      }
    });
    imageRow.append(pickCoverBtn, pickOrnamentBtn, clearImage, picker);

    const caliper = this.numberField('caliperMm', t('coverCaliper'), 1, 0.001);
    this.caliperInput = caliper.input;
    const paper = selectField(t('coverPaper'), PAPER_STOCKS.map((s) => ({ value: s.id, label: t(s.labelKey) })), f.paperId, (id) => {
      f.paperId = id;
      f.caliperMm = PAPER_STOCKS.find((s) => s.id === id)!.caliperMm;
      this.caliperInput.value = String(f.caliperMm);
      this.sync();
    });
    const measures = el('div', 'tok-field-row');
    measures.append(
      this.numberField('pageCount', t('sheetsPages'), 5000, 1).field,
      this.field(t('coverPaper'), paper),
      caliper.field,
      this.numberField('allowanceMm', t('coverAllowance'), 20, 0.1).field,
      this.numberField('bleedMm', t('coverBleed'), 20, 0.5).field
    );
    const spineDir = el('div', 'tok-field');
    spineDir.append(
      el('span', 'tok-field-label', undefined, t('coverSpineDirection')),
      segmented(t('coverSpineDirection'), [
        { id: 'down', label: t('coverSpineDown') },
        { id: 'up', label: t('coverSpineUp') }
      ], f.spineReadsDown ? 'down' : 'up', (id) => {
        f.spineReadsDown = id === 'down';
        this.sync();
      }, { fill: true, focusPrefix: 'spine' })
    );
    this.isbnNote = el('p', 'tok-cover-error', { 'aria-live': 'polite' });
    formEl.append(
      this.textField('title', t('coverFieldTitle')),
      this.textField('subtitle', t('coverFieldSubtitle')),
      this.textField('author', t('coverFieldAuthor')),
      this.field(t('coverFieldBlurb'), blurb),
      this.textField('isbn', t('coverFieldIsbn')),
      this.isbnNote,
      swatches,
      imageRow,
      measures,
      spineDir,
      switchRow(t('coverMarks'), f.marks, (v) => { f.marks = v; }, { focusKey: 'marks' })
    );

    this.preview = el('div', 'tok-cover-preview');
    this.sizeLine = el('p', 'tok-cover-size', { 'aria-live': 'polite' });
    this.warnings = el('div', 'tok-cover-warnings', { 'aria-live': 'polite' });
    const side = el('div', 'tok-cover-side');
    side.append(this.preview, this.sizeLine, this.warnings, el('p', 'tok-cover-hint', undefined, t('coverHint')));

    const body = el('div', 'tok-cover-body');
    body.append(formEl, side);

    const png = button(t('coverExportPng'), { attrs: { 'data-focus-key': 'png' }, onClick: () => void this.export('png') });
    const svg = button(t('coverExportSvg'), { className: 'tok-btn tok-btn-primary', attrs: { 'data-focus-key': 'svg' }, onClick: () => void this.export('svg') });
    this.exportBtns = [png, svg];
    const foot = el('div', 'tok-dialog-foot');
    foot.append(button(t('mockupOpen'), { attrs: { 'data-focus-key': 'mockup' }, onClick: () => this.callbacks.onOpenMockup() }), el('span', 'tok-grow'), png, svg);

    dialog.append(head, body, foot);
    this.element.replaceChildren(dialog);
    this.sync();
    this.modal.afterRender(focusKey);
  }

  private async export(format: 'svg' | 'png'): Promise<void> {
    if (this.busy) return;
    if (this.form.isbn.trim() && !parseIsbn13(this.form.isbn)) {
      this.callbacks.onNotify(t('coverIsbnInvalid'), true);
      return;
    }
    this.busy = true;
    this.exportBtns.forEach((b) => { b.disabled = true; });
    try {
      const g = this.geometry();
      const marks = this.form.marks;
      const draw = (fontCss?: string) => buildCoverSvg(g, this.content(), TORAH_BINDINGS[this.form.binding], { marks, fontCss }, this.measure);
      const blob = format === 'svg'
        ? new Blob([draw(await coverFontCss())], { type: 'image/svg+xml;charset=utf-8' })
        : await rasterizeCover(draw());
      const base = (this.form.title.trim() || 'cover').replace(/[\\/:*?"<>|]+/g, '_');
      downloadBlob(blob, `${base}-cover.${format}`);
      this.callbacks.onNotify(t('coverExported'));
    } catch (err) {
      console.error('[COVER] Export failed:', err);
      this.callbacks.onNotify(tf('coverExportError', { error: friendlyErrorText(err) }), true);
    } finally {
      this.busy = false;
      this.exportBtns.forEach((b) => { b.disabled = false; });
    }
  }
}
