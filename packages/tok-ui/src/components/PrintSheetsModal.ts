import { ModalController } from './ModalController';
import { i18n, t, tf } from '../i18n';
import { el, button, iconButton, segmented } from '../ui';
import { SIGNATURE_SIZES, planSignatures } from '../utils/printSheets.js';

export interface PrintSheetsModalCallbacks {
  getPageCount: () => number;
}

/** Print-signature calculator: signatures needed, blank pages left over, and possible savings. */
export class PrintSheetsModal {
  public readonly element: HTMLElement;
  private readonly modal: ModalController;
  private visible = false;
  private pages = 0;
  private size = 16;
  private results: HTMLElement | null = null;

  constructor(private readonly callbacks: PrintSheetsModalCallbacks) {
    this.element = el('div', 'tok-overlay tok-sheets-overlay');
    this.modal = new ModalController(this.element, () => this.hide(), { closeOnBackdrop: true });
    i18n.onChange(() => {
      if (this.visible) this.mount();
    });
  }

  public show(): void {
    this.visible = true;
    this.pages = this.callbacks.getPageCount();
    this.mount();
    this.element.classList.add('tok-open');
    this.modal.opened();
  }

  public hide(): void {
    if (!this.visible) return;
    this.visible = false;
    this.element.classList.remove('tok-open');
    this.modal.closed();
  }

  private mount(): void {
    const focusKey = this.modal.captureFocus();
    this.element.dir = i18n.getDirection();
    const dialog = el('div', 'tok-dialog tok-tool-dialog', { style: 'width:560px' });

    const head = el('div', 'tok-dialog-head');
    const headText = el('div', 'tok-dialog-head-text');
    headText.append(
      el('h2', undefined, { 'data-modal-title': '' }, t('sheetsTitle')),
      el('p', undefined, undefined, t('sheetsSubtitle'))
    );
    head.append(headText, iconButton('close', t('close'), () => this.hide()));

    const body = el('div', 'tok-tool-body');
    const pagesField = el('label', 'tok-field');
    const input = el('input', 'tok-input', { type: 'number', min: 1, max: 5000, step: 1, value: this.pages, 'data-focus-key': 'pages' });
    input.addEventListener('input', () => {
      this.pages = Number(input.value) || 0;
      this.syncResults();
    });
    pagesField.append(el('span', 'tok-field-label', undefined, t('sheetsPages')), input);

    const sizeField = el('div', 'tok-field');
    sizeField.append(
      el('span', 'tok-field-label', undefined, t('sheetsSignatureSize')),
      segmented(
        t('sheetsSignatureSize'),
        SIGNATURE_SIZES.map((n) => ({ id: String(n), label: String(n) })),
        String(this.size),
        (id) => {
          this.size = Number(id);
          this.syncResults();
        },
        { fill: true, focusPrefix: 'size' }
      )
    );
    this.results = el('div', 'tok-sheets-results', { 'aria-live': 'polite' });
    body.append(pagesField, sizeField, this.results);

    const foot = el('div', 'tok-dialog-foot');
    foot.append(el('span', 'tok-grow'), button(t('close'), { className: 'tok-btn tok-btn-primary', onClick: () => this.hide() }));
    dialog.append(head, body, foot);
    this.element.replaceChildren(dialog);
    this.syncResults();
    this.modal.afterRender(focusKey);
  }

  private syncResults(): void {
    if (!this.results) return;
    const plan = planSignatures(this.pages, this.size);
    this.results.replaceChildren();
    if (plan.pages === 0) return;

    const stats = el('div', 'tok-sheets-stats');
    for (const [value, label] of [
      [plan.signatures, t('sheetsCount')],
      [plan.blankPages, t('sheetsBlank')],
      [plan.pagesInLast, t('sheetsInLast')]
    ] as const) {
      const stat = el('div', 'tok-sheets-stat');
      stat.append(el('strong', undefined, undefined, value.toLocaleString()), el('span', undefined, undefined, label));
      stats.appendChild(stat);
    }

    const strip = el('div', 'tok-sheets-strip', { 'aria-hidden': 'true' });
    for (let i = 0; i < plan.signatureSize; i++) {
      strip.appendChild(el('span', i < plan.pagesInLast ? 'is-used' : undefined));
    }

    const advice = plan.blankPages === 0
      ? t('sheetsAdviceFull')
      : plan.trimToSave > 0
        ? tf('sheetsAdviceTrim', { n: plan.trimToSave, blank: plan.blankPages })
        : tf('sheetsAdviceUse', { blank: plan.blankPages });
    this.results.append(stats, el('div', 'tok-field-label', undefined, t('sheetsLastSignature')), strip, el('p', 'tok-sheets-advice', undefined, advice));
  }
}
