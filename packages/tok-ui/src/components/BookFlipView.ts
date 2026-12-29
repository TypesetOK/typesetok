import { ModalController } from './ModalController';
import { i18n, t, tf } from '../i18n';
import { el, iconButton } from '../ui';
import { groupIntoSpreads, isRightHandPage } from './SpreadCanvas';

export interface BookFlipViewCallbacks {
  getPageCount: () => number;
  getPageSize: () => { widthPt: number; heightPt: number };
  /** Draws a page into `host` (already in the document), at its natural size in points. */
  renderPage: (pagePosition: number, host: HTMLElement) => void;
  onClose: (pagePosition: number) => void;
}

const PT_TO_PX = 96 / 72;
const TURN_MS = 620;

/** Full-window reading preview: facing pages, right to left, with a page-turn animation. */
export class BookFlipView {
  public readonly element: HTMLElement;
  private readonly modal: ModalController;
  private readonly stage = el('div', 'tok-flip-stage');
  private readonly book = el('div', 'tok-flip-book', { dir: 'ltr' });
  private readonly label = el('span', 'tok-flip-label', { 'aria-live': 'polite' });
  private readonly slider = el('input', 'tok-flip-slider', { type: 'range', min: 0, step: 1 });
  private nextBtn!: HTMLButtonElement;
  private prevBtn!: HTMLButtonElement;
  private spreads: number[][] = [];
  private current = 0;
  private visible = false;
  private finishTurn: (() => void) | null = null;

  constructor(private readonly callbacks: BookFlipViewCallbacks) {
    this.element = el('div', 'tok-overlay tok-flip-overlay');
    this.modal = new ModalController(this.element, () => this.hide());
    this.element.addEventListener('keydown', (e) => this.onKey(e));
    this.slider.addEventListener('input', () => this.goTo(Number(this.slider.value), false));
    window.addEventListener('resize', () => {
      if (this.visible) this.fit();
    });
  }

  public show(pagePosition: number): void {
    const count = this.callbacks.getPageCount();
    if (count === 0) return;
    this.visible = true;
    this.spreads = groupIntoSpreads(count);
    this.current = Math.max(0, this.spreads.findIndex((s) => s.includes(pagePosition)));
    this.mount();
    this.element.classList.add('tok-open');
    this.fit();
    this.draw();
    this.modal.opened();
  }

  public hide(): void {
    if (!this.visible) return;
    this.finishTurn?.();
    this.visible = false;
    this.element.classList.remove('tok-open');
    this.book.replaceChildren();
    this.modal.closed();
    this.callbacks.onClose(this.spreads[this.current]?.[0] ?? 0);
  }

  private mount(): void {
    this.element.dir = i18n.getDirection();
    const head = el('div', 'tok-flip-head');
    head.append(
      el('h2', undefined, { 'data-modal-title': '' }, t('flipTitle')),
      this.label,
      iconButton('close', t('close'), () => this.hide())
    );
    // The book is bound on the right, so the next page is always to the left, in any UI language.
    this.nextBtn = iconButton('chevronLeft', t('flipNext'), () => this.goTo(this.current + 1), { size: 26, className: 'tok-flip-nav' });
    this.prevBtn = iconButton('chevronRight', t('flipPrev'), () => this.goTo(this.current - 1), { size: 26, className: 'tok-flip-nav' });
    this.stage.dir = 'ltr';
    this.stage.replaceChildren(this.nextBtn, this.book, this.prevBtn);
    this.slider.max = String(this.spreads.length - 1);
    this.slider.dir = 'rtl';
    this.slider.setAttribute('aria-label', t('flipSlider'));
    this.element.replaceChildren(head, this.stage, this.slider);
    this.modal.afterRender(null);
  }

  private fit(): void {
    const { widthPt, heightPt } = this.callbacks.getPageSize();
    const w = widthPt * PT_TO_PX;
    const h = heightPt * PT_TO_PX;
    const scale = Math.max(0.1, Math.min((window.innerWidth - 180) / (2 * w), (window.innerHeight - 150) / h));
    this.book.style.setProperty('--flip-w', `${w * scale}px`);
    this.book.style.setProperty('--flip-h', `${h * scale}px`);
    this.book.style.setProperty('--flip-scale', String(scale));
  }

  private onKey(e: KeyboardEvent): void {
    const target = e.key === 'ArrowLeft' || e.key === 'PageDown' ? this.current + 1
      : e.key === 'ArrowRight' || e.key === 'PageUp' ? this.current - 1
      : e.key === 'Home' ? 0
      : e.key === 'End' ? this.spreads.length - 1
      : null;
    if (target === null) return;
    e.preventDefault();
    this.goTo(target);
  }

  private goTo(index: number, animate = true): void {
    if (index < 0 || index >= this.spreads.length) return;
    this.finishTurn?.();
    if (index === this.current) return;
    const from = this.current;
    this.current = index;
    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
      || Boolean(document.querySelector('.tok-reduced-motion'));
    if (animate && !reduced && Math.abs(index - from) === 1) this.turn(from, index);
    else this.draw();
    this.syncControls();
  }

  private pageOn(spread: number, side: 'left' | 'right'): number | undefined {
    return this.spreads[spread]?.find((p) => isRightHandPage(p) === (side === 'right'));
  }

  private half(side: 'left' | 'right', page: number | undefined, parent: HTMLElement): HTMLElement {
    const half = el('div', `tok-flip-half tok-flip-${side}${page === undefined ? ' is-empty' : ''}`);
    parent.appendChild(half);
    if (page !== undefined) {
      const sheet = el('div', 'tok-flip-sheet');
      half.appendChild(sheet);
      this.callbacks.renderPage(page, sheet);
    }
    return half;
  }

  private draw(): void {
    this.book.replaceChildren();
    this.half('left', this.pageOn(this.current, 'left'), this.book);
    this.half('right', this.pageOn(this.current, 'right'), this.book);
    this.syncControls();
  }

  /** Forward, the left leaf lifts and lands on the right; backward is the mirror image. */
  private turn(from: number, to: number): void {
    const forward = to > from;
    const lifting = forward ? 'left' : 'right';
    const landing = forward ? 'right' : 'left';
    this.book.replaceChildren();
    this.half(lifting, this.pageOn(to, lifting), this.book);
    this.half(landing, this.pageOn(from, landing), this.book);
    const leaf = el('div', `tok-flip-leaf tok-flip-${lifting}`);
    this.book.appendChild(leaf);
    this.half(lifting, this.pageOn(from, lifting), leaf).classList.add('tok-flip-front');
    this.half(landing, this.pageOn(to, landing), leaf).classList.add('tok-flip-back');

    const animation = leaf.animate(
      [{ transform: 'rotateY(0deg)' }, { transform: `rotateY(${forward ? 180 : -180}deg)` }],
      { duration: TURN_MS, easing: 'cubic-bezier(.45, .05, .35, 1)', fill: 'forwards' }
    );
    this.finishTurn = () => {
      this.finishTurn = null;
      animation.onfinish = null;
      animation.cancel();
      this.draw();
    };
    animation.onfinish = () => this.finishTurn?.();
  }

  private syncControls(): void {
    const pages = (this.spreads[this.current] ?? []).map((p) => p + 1);
    this.label.textContent = tf('flipPosition', { pages: pages.join('\u2013'), total: this.callbacks.getPageCount() });
    this.slider.value = String(this.current);
    this.nextBtn.disabled = this.current >= this.spreads.length - 1;
    this.prevBtn.disabled = this.current <= 0;
  }
}
