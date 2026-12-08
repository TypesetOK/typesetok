import { t, tf, i18n } from '../i18n';
import { el, button } from '../ui';
import { hostSettings } from '../platform/hostSettings.js';

export interface TourStep {
  id: string;
  /** CSS selector of target element; omit for a centered welcome/intro step. */
  sel?: string;
  titleKey: string;
  bodyKey: string;
}

export interface GuidedTourOptions {
  steps: TourStep[];
  storageKey?: string;
  /** Optional predicate checked before auto-starting on first run. */
  canAutoStart?: () => boolean;
}

const DEFAULT_STORAGE_KEY = 'tok-tour-seen';
const RING_PAD = 4;
const CARD_GAP = 12;
const VIEWPORT_MARGIN = 8;

function clamp(val: number, min: number, max: number): number {
  if (max < min) return min;
  return Math.max(min, Math.min(max, val));
}

function isTargetVisible(sel: string): HTMLElement | null {
  const node = document.querySelector<HTMLElement>(sel);
  if (!node) return null;
  const r = node.getBoundingClientRect();
  if (r.width <= 4 || r.height <= 4) return null;
  return node;
}

/**
 * Interactive spotlight guided tour with smart auto-positioning,
 * keyboard navigation, focus trapping, and first-run persistence.
 */
export class GuidedTour {
  private allSteps: TourStep[];
  private activeSteps: TourStep[] = [];
  private storageKey: string;
  private canAutoStart?: () => boolean;

  private shadeEl: HTMLElement;
  private ringEl: HTMLElement;
  private cardEl: HTMLElement;
  private titleEl: HTMLElement;
  private progEl: HTMLElement;
  private bodyEl: HTMLElement;
  private skipBtn: HTMLButtonElement;
  private prevBtn: HTMLButtonElement;
  private nextBtn: HTMLButtonElement;

  private open = false;
  private index = 0;
  private autoTimer: ReturnType<typeof setTimeout> | null = null;
  private previousFocus: HTMLElement | null = null;

  private onKeyDownBound: (e: KeyboardEvent) => void;
  private onResizeBound: () => void;

  constructor(options: GuidedTourOptions) {
    this.allSteps = options.steps;
    this.storageKey = options.storageKey ?? DEFAULT_STORAGE_KEY;
    this.canAutoStart = options.canAutoStart;

    this.shadeEl = el('div', 'tok-tour-shade', { 'aria-hidden': 'true' });
    this.ringEl = el('div', 'tok-tour-ring', { 'aria-hidden': 'true' });

    this.cardEl = el('div', 'tok-tour-card', {
      role: 'dialog',
      'aria-modal': 'true',
      'aria-live': 'polite',
      'aria-labelledby': 'tok-tour-title',
      tabindex: '-1'
    });
    this.cardEl.dir = i18n.getDirection();

    const head = el('div', 'tok-tour-head');
    this.titleEl = el('h3', 'tok-tour-title', { id: 'tok-tour-title' });
    this.progEl = el('span', 'tok-tour-prog');
    head.appendChild(this.titleEl);
    head.appendChild(this.progEl);

    this.bodyEl = el('p', 'tok-tour-body');

    const foot = el('div', 'tok-tour-foot');
    this.skipBtn = el('button', 'tok-tour-skip', { type: 'button' }, t('tourSkip'));
    this.skipBtn.addEventListener('click', () => this.close(true));

    const actions = el('div', 'tok-tour-actions');
    this.prevBtn = button(t('tourPrev'), {
      className: 'tok-btn tok-btn-sm',
      onClick: () => this.prev()
    });
    this.nextBtn = button(t('tourNext'), {
      className: 'tok-btn tok-btn-primary tok-btn-sm',
      onClick: () => this.next()
    });
    actions.appendChild(this.prevBtn);
    actions.appendChild(this.nextBtn);

    foot.appendChild(this.skipBtn);
    foot.appendChild(actions);

    this.cardEl.appendChild(head);
    this.cardEl.appendChild(this.bodyEl);
    this.cardEl.appendChild(foot);

    this.onKeyDownBound = (e: KeyboardEvent) => this.handleKeyDown(e);
    this.onResizeBound = () => {
      if (this.open) this.positionCurrent();
    };

    i18n.onChange(() => {
      this.cardEl.dir = i18n.getDirection();
      if (this.open) this.renderStep();
    });
  }

  public mount(parent: HTMLElement): void {
    parent.appendChild(this.shadeEl);
    parent.appendChild(this.ringEl);
    parent.appendChild(this.cardEl);
  }

  public isOpen(): boolean {
    return this.open;
  }

  public hasSeen(): boolean {
    try {
      if (hostSettings.get(this.storageKey) === '1') return true;
      return typeof localStorage !== 'undefined' && localStorage.getItem(this.storageKey) === '1';
    } catch {
      return false;
    }
  }

  public markSeen(): void {
    try {
      hostSettings.set(this.storageKey, '1');
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem(this.storageKey, '1');
      }
    } catch {
      // Ignore storage errors in restricted environments.
    }
  }

  public startIfFirstTime(delayMs = 600): void {
    if (this.hasSeen() || this.open) return;
    if (this.autoTimer) {
      clearTimeout(this.autoTimer);
    }
    this.autoTimer = setTimeout(() => {
      this.autoTimer = null;
      if (this.hasSeen() || this.open) return;
      if (this.canAutoStart && !this.canAutoStart()) return;
      this.markSeen();
      this.start();
    }, delayMs);
  }

  public start(): void {
    if (this.autoTimer) {
      clearTimeout(this.autoTimer);
      this.autoTimer = null;
    }

    this.activeSteps = this.allSteps.filter((step) => {
      if (!step.sel) return true;
      return isTargetVisible(step.sel) !== null;
    });
    if (this.activeSteps.length === 0) return;

    this.previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    this.index = 0;
    this.open = true;

    this.shadeEl.classList.add('tok-open');
    this.cardEl.classList.add('tok-open');

    document.addEventListener('keydown', this.onKeyDownBound, true);
    window.addEventListener('resize', this.onResizeBound);

    this.renderStep();
    requestAnimationFrame(() => {
      if (this.open) {
        this.positionCurrent();
        this.nextBtn.focus();
      }
    });
  }

  public close(markAsSeen = true): void {
    if (!this.open) return;
    this.open = false;

    if (markAsSeen) {
      this.markSeen();
    }

    this.shadeEl.classList.remove('tok-open', 'dim');
    this.ringEl.classList.remove('tok-open');
    this.cardEl.classList.remove('tok-open');

    document.removeEventListener('keydown', this.onKeyDownBound, true);
    window.removeEventListener('resize', this.onResizeBound);

    if (this.previousFocus && document.contains(this.previousFocus)) {
      this.previousFocus.focus();
    }
    this.previousFocus = null;
  }

  public next(): void {
    if (!this.open) return;
    if (this.index >= this.activeSteps.length - 1) {
      this.close(true);
      return;
    }
    this.index += 1;
    this.renderStep();
    this.positionCurrent();
  }

  public prev(): void {
    if (!this.open || this.index <= 0) return;
    this.index -= 1;
    this.renderStep();
    this.positionCurrent();
  }

  public destroy(): void {
    if (this.autoTimer) {
      clearTimeout(this.autoTimer);
      this.autoTimer = null;
    }
    this.close(false);
    this.shadeEl.remove();
    this.ringEl.remove();
    this.cardEl.remove();
  }

  private renderStep(): void {
    const step = this.activeSteps[this.index];
    if (!step) return;

    const total = this.activeSteps.length;
    const isFirst = this.index === 0;
    const isLast = this.index === total - 1;

    this.titleEl.textContent = t(step.titleKey);
    this.progEl.textContent = tf('tourProgress', { current: this.index + 1, total });
    this.bodyEl.textContent = t(step.bodyKey);

    this.skipBtn.textContent = t('tourSkip');
    this.skipBtn.style.display = isLast ? 'none' : '';

    this.prevBtn.textContent = t('tourPrev');
    this.prevBtn.style.display = isFirst ? 'none' : '';

    this.nextBtn.textContent = isLast ? t('tourFinish') : t('tourNext');

    this.positionCurrent();
  }

  private positionCurrent(): void {
    const step = this.activeSteps[this.index];
    if (!step) return;

    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const cardRect = this.cardEl.getBoundingClientRect();
    const cw = cardRect.width || 316;
    const ch = cardRect.height || 160;

    const target = step.sel ? isTargetVisible(step.sel) : null;
    if (!target) {
      this.shadeEl.classList.add('dim');
      this.ringEl.classList.remove('tok-open');
      this.cardEl.style.left = `${Math.round(clamp((vw - cw) / 2, VIEWPORT_MARGIN, vw - cw - VIEWPORT_MARGIN))}px`;
      this.cardEl.style.top = `${Math.round(clamp((vh - ch) / 2, VIEWPORT_MARGIN, vh - ch - VIEWPORT_MARGIN))}px`;
      return;
    }

    this.shadeEl.classList.remove('dim');
    const tr = target.getBoundingClientRect();
    const ring = {
      left: tr.left - RING_PAD,
      top: tr.top - RING_PAD,
      width: tr.width + RING_PAD * 2,
      height: tr.height + RING_PAD * 2,
      right: tr.right + RING_PAD,
      bottom: tr.bottom + RING_PAD
    };

    this.ringEl.style.left = `${Math.round(ring.left)}px`;
    this.ringEl.style.top = `${Math.round(ring.top)}px`;
    this.ringEl.style.width = `${Math.round(ring.width)}px`;
    this.ringEl.style.height = `${Math.round(ring.height)}px`;
    this.ringEl.classList.add('tok-open');

    const centeredX = clamp(ring.left + (ring.width - cw) / 2, VIEWPORT_MARGIN, vw - cw - VIEWPORT_MARGIN);
    const centeredY = clamp(ring.top + (ring.height - ch) / 2, VIEWPORT_MARGIN, vh - ch - VIEWPORT_MARGIN);

    let left = centeredX;
    let top = centeredY;

    if (ring.bottom + CARD_GAP + ch <= vh - VIEWPORT_MARGIN) {
      top = ring.bottom + CARD_GAP;
    } else if (ring.top - CARD_GAP - ch >= VIEWPORT_MARGIN) {
      top = ring.top - CARD_GAP - ch;
    } else if (ring.left - CARD_GAP - cw >= VIEWPORT_MARGIN) {
      left = ring.left - CARD_GAP - cw;
    } else if (ring.right + CARD_GAP + cw <= vw - VIEWPORT_MARGIN) {
      left = ring.right + CARD_GAP;
    } else {
      top = clamp(ring.bottom + CARD_GAP, VIEWPORT_MARGIN, vh - ch - VIEWPORT_MARGIN);
    }

    this.cardEl.style.left = `${Math.round(left)}px`;
    this.cardEl.style.top = `${Math.round(top)}px`;
  }

  private handleKeyDown(e: KeyboardEvent): void {
    if (!this.open) return;

    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      this.close(true);
      return;
    }

    if (e.key === 'Tab') {
      const focusable = [this.skipBtn, this.prevBtn, this.nextBtn].filter(
        (btn) => btn.style.display !== 'none' && !btn.disabled
      );
      if (focusable.length === 0) return;
      e.preventDefault();
      e.stopPropagation();
      const idx = focusable.indexOf(document.activeElement as HTMLButtonElement);
      const delta = e.shiftKey ? -1 : 1;
      const nextIdx = idx === -1 ? 0 : (idx + delta + focusable.length) % focusable.length;
      focusable[nextIdx].focus();
      return;
    }

    const isRtl = i18n.getDirection() === 'rtl';
    const nextArrow = isRtl ? 'ArrowLeft' : 'ArrowRight';
    const prevArrow = isRtl ? 'ArrowRight' : 'ArrowLeft';

    if (e.key === 'Enter') {
      if (document.activeElement === this.skipBtn || document.activeElement === this.prevBtn) {
        return;
      }
      e.preventDefault();
      e.stopPropagation();
      this.next();
      return;
    }

    if (e.key === nextArrow || e.key === 'PageDown') {
      e.preventDefault();
      e.stopPropagation();
      this.next();
      return;
    }

    if (e.key === prevArrow || e.key === 'PageUp') {
      e.preventDefault();
      e.stopPropagation();
      this.prev();
    }
  }
}
