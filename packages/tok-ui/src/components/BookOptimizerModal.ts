import { ModalController } from './ModalController';
import { i18n, t, tf } from '../i18n';
import { el, button, iconButton, segmented } from '../ui';
import { friendlyErrorText } from '../utils/friendlyErrors';
import { SIGNATURE_SIZES } from '../utils/printSheets.js';
import { optimizeLayout, type LayoutMeasure, type LayoutVariant, type Recommendation } from '../utils/layoutOptimizer.js';
import type { DocumentRootJson } from '../engine/documentBridge.js';
import type { PageLayoutBox } from '../engine/typesetBridge.js';

export interface BookOptimizerCallbacks {
  /** False when no layout engine is available (web preview). */
  canTypeset: () => boolean;
  getDocument: () => DocumentRootJson;
  typeset: (doc: DocumentRootJson) => Promise<PageLayoutBox[]>;
  /** The engine last typeset a trial variant: bring it back to the open document. */
  onTrialsFinished: () => void;
  apply: (root: DocumentRootJson, variant: LayoutVariant) => Promise<void>;
  onNotify: (message: string, isError?: boolean) => void;
}

type Phase = 'idle' | 'running' | 'done';

/** Tries dozens of small type and margin changes on the real engine and offers the best ones. */
export class BookOptimizerModal {
  public readonly element: HTMLElement;
  private readonly modal: ModalController;
  private visible = false;
  private phase: Phase = 'idle';
  private runId = 0;
  private applying = false;
  private signatureSize = 16;
  private root: DocumentRootJson | null = null;
  private outcome: { baseline: LayoutMeasure; recommendations: Recommendation[]; tried: number } | null = null;
  private progress: HTMLProgressElement | null = null;
  private progressText: HTMLElement | null = null;

  constructor(private readonly callbacks: BookOptimizerCallbacks) {
    this.element = el('div', 'tok-overlay tok-optimizer-overlay');
    this.modal = new ModalController(this.element, () => this.hide());
    i18n.onChange(() => {
      if (this.visible) this.render();
    });
  }

  public show(): void {
    this.visible = true;
    this.phase = 'idle';
    this.outcome = null;
    this.render();
    this.element.classList.add('tok-open');
    this.modal.opened();
  }

  public hide(): void {
    if (!this.visible || this.applying) return;
    this.runId++;
    this.visible = false;
    this.element.classList.remove('tok-open');
    this.modal.closed();
  }

  private async start(): Promise<void> {
    const id = ++this.runId;
    this.phase = 'running';
    this.outcome = null;
    this.render();
    try {
      this.root = this.callbacks.getDocument();
      const outcome = await optimizeLayout(this.root, {
        signatureSize: this.signatureSize,
        typeset: this.callbacks.typeset,
        isCancelled: () => id !== this.runId,
        onProgress: (done, total) => {
          if (id !== this.runId || !this.progress || !this.progressText) return;
          this.progress.max = total;
          this.progress.value = done;
          this.progressText.textContent = tf('optimizerProgress', { done, total });
        }
      });
      if (id === this.runId) {
        this.outcome = outcome;
        this.phase = 'done';
      }
    } catch (err) {
      console.error('[OPTIMIZER] Search failed:', err);
      if (id === this.runId) {
        this.phase = 'idle';
        this.callbacks.onNotify(tf('optimizerError', { error: friendlyErrorText(err) }), true);
      }
    } finally {
      this.callbacks.onTrialsFinished();
      if (this.visible && id === this.runId) this.render();
    }
  }

  private cancel(): void {
    this.runId++;
    this.phase = 'idle';
    this.render();
  }

  private async apply(rec: Recommendation): Promise<void> {
    if (!this.root || this.applying) return;
    this.applying = true;
    this.element.querySelectorAll('button').forEach((b) => { b.disabled = true; });
    try {
      await this.callbacks.apply(this.root, rec.variant);
      this.applying = false;
      this.hide();
      this.callbacks.onNotify(tf('optimizerApplied', { pages: rec.measure.pages }));
    } catch (err) {
      console.error('[OPTIMIZER] Apply failed:', err);
      this.callbacks.onNotify(tf('optimizerError', { error: friendlyErrorText(err) }), true);
    } finally {
      this.applying = false;
      if (this.visible) this.render();
    }
  }

  private render(): void {
    const focusKey = this.modal.captureFocus();
    this.progress = null;
    this.progressText = null;
    this.element.dir = i18n.getDirection();
    const dialog = el('div', 'tok-dialog tok-tool-dialog', { style: 'width:760px' });
    const head = el('div', 'tok-dialog-head');
    const headText = el('div', 'tok-dialog-head-text');
    headText.append(
      el('h2', undefined, { 'data-modal-title': '' }, t('optimizerTitle')),
      el('p', undefined, undefined, t('optimizerSubtitle'))
    );
    head.append(headText, iconButton('close', t('close'), () => this.hide()));

    const body = el('div', 'tok-tool-body');
    const foot = el('div', 'tok-dialog-foot');
    foot.appendChild(el('span', 'tok-grow'));
    if (!this.callbacks.canTypeset()) {
      body.appendChild(el('p', undefined, undefined, t('optimizerNeedsEngine')));
    } else if (this.phase === 'running') {
      this.progress = el('progress', 'tok-optimizer-progress', { 'aria-label': t('optimizerTitle') });
      this.progressText = el('p', undefined, { 'aria-live': 'off' }, t('optimizerStarting'));
      body.append(this.progress, this.progressText);
      foot.appendChild(button(t('cancel'), { attrs: { 'data-focus-key': 'main' }, onClick: () => this.cancel() }));
    } else {
      if (this.outcome) this.renderOutcome(body, this.outcome);
      else body.appendChild(el('p', undefined, undefined, t('optimizerIntro')));
      const field = el('div', 'tok-field');
      field.append(
        el('span', 'tok-field-label', undefined, t('sheetsSignatureSize')),
        segmented(t('sheetsSignatureSize'), SIGNATURE_SIZES.map((n) => ({ id: String(n), label: String(n) })), String(this.signatureSize), (id) => {
          this.signatureSize = Number(id);
        }, { fill: true, focusPrefix: 'size' })
      );
      body.appendChild(field);
      foot.appendChild(button(t(this.outcome ? 'optimizerAgain' : 'optimizerStart'), {
        className: this.outcome ? 'tok-btn' : 'tok-btn tok-btn-primary',
        attrs: { 'data-focus-key': 'main' },
        onClick: () => void this.start()
      }));
    }
    dialog.append(head, body, foot);
    this.element.replaceChildren(dialog);
    this.modal.afterRender(focusKey);
  }

  private renderOutcome(body: HTMLElement, outcome: NonNullable<BookOptimizerModal['outcome']>): void {
    const { baseline, recommendations, tried } = outcome;
    body.appendChild(el('p', undefined, undefined, tf('optimizerCurrent', {
      pages: baseline.pages, signatures: baseline.signatures, poor: baseline.poorLines, tried
    })));
    if (recommendations.length === 0) {
      body.appendChild(el('p', 'tok-sheets-advice', undefined, t('optimizerNothingBetter')));
      return;
    }
    const cards = el('div', 'tok-optimizer-cards');
    const titles = { economical: 'optimizerEconomical', balanced: 'optimizerBalanced', even: 'optimizerEven' } as const;
    const isBest = (rec: Recommendation) => rec.kind === 'balanced' || recommendations.length === 1;
    for (const rec of [...recommendations].sort((a, b) => Number(isBest(b)) - Number(isBest(a)))) {
      const best = isBest(rec);
      const card = el('section', best ? 'tok-optimizer-card tok-best' : 'tok-optimizer-card');
      const saved = baseline.signatures - rec.measure.signatures;
      const list = el('ul');
      for (const text of [
        saved > 0 ? tf('optimizerSaves', { n: saved }) : tf('optimizerSignatures', { n: rec.measure.signatures }),
        tf('optimizerEvenness', { n: evenness(rec.measure), before: evenness(baseline) }),
        ...(rec.measure.poorLines || baseline.poorLines ? [tf('optimizerPoor', { n: rec.measure.poorLines, before: baseline.poorLines })] : []),
        ...describeVariant(rec.variant)
      ]) list.appendChild(el('li', undefined, undefined, text));
      const pages = el('p', 'tok-optimizer-pages');
      const change = rec.measure.pages - baseline.pages;
      pages.append(el('strong', undefined, undefined, String(rec.measure.pages)), change ? tf('optimizerPages', { delta: signed(change) }) : t('optimizerSamePages'));
      card.append(
        el('h3', undefined, undefined, t(titles[rec.kind])),
        pages,
        list,
        button(t('optimizerApply'), { className: best ? 'tok-btn tok-btn-primary' : 'tok-btn tok-btn-secondary', attrs: { 'data-focus-key': `apply-${rec.kind}` }, onClick: () => void this.apply(rec) })
      );
      cards.appendChild(card);
    }
    body.append(cards, el('p', 'tok-cover-hint', undefined, t('optimizerUndoHint')));
  }
}

const evenness = (m: LayoutMeasure) => Math.round((1 - m.unevenness) * 100);

/** Left-to-right mark first, so the sign stays in front of the number in Hebrew text. */
function signed(n: number): string {
  return `\u200E${n > 0 ? '+' : n < 0 ? '\u2212' : ''}${Math.abs(Math.round(n * 10) / 10)}`;
}

function describeVariant(v: LayoutVariant): string[] {
  const out: string[] = [];
  if (v.fontScale !== 1) out.push(tf('optimizerFont', { delta: signed((v.fontScale - 1) * 100) }));
  if (v.leadingScale !== 1) out.push(tf('optimizerLeading', { delta: signed((v.leadingScale - 1) * 100) }));
  if (v.marginDeltaMm !== 0) out.push(tf('optimizerMargins', { delta: signed(v.marginDeltaMm) }));
  return out;
}
