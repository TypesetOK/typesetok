import { i18n, t, tf } from '../i18n';
import { el, iconButton } from '../ui';
import { analyzeLineQuality, type LineIssue, type LineQualityReport } from '../utils/lineQuality.js';
import type { PageLayoutBox } from '../engine/typesetBridge.js';

export interface LineQualityBarCallbacks {
  getPages: () => (PageLayoutBox | undefined)[];
  onToggle: (active: boolean) => void;
  /** Null clears the marker. */
  onFocusIssue: (issue: LineIssue | null) => void;
}

/** Floating bar over the page canvas: line quality totals and stepping between problem lines. */
export class LineQualityBar {
  public readonly element: HTMLElement;
  private report: LineQualityReport | null = null;
  private index = -1;
  private open = false;

  constructor(private readonly callbacks: LineQualityBarCallbacks) {
    this.element = el('div', 'tok-lq-bar', { role: 'toolbar', hidden: true });
    i18n.onChange(() => {
      if (this.open) this.render();
    });
  }

  public isOpen(): boolean {
    return this.open;
  }

  public toggle(): void {
    if (this.open) this.close();
    else this.show();
  }

  private show(): void {
    this.open = true;
    this.element.hidden = false;
    this.callbacks.onToggle(true);
    this.refresh();
  }

  public close(): void {
    if (!this.open) return;
    this.open = false;
    this.element.hidden = true;
    this.report = null;
    this.index = -1;
    this.callbacks.onFocusIssue(null);
    this.callbacks.onToggle(false);
  }

  /** Re-reads the layout after a repagination; the old marker no longer points at a real line. */
  public refresh(): void {
    if (!this.open) return;
    this.report = analyzeLineQuality(this.callbacks.getPages());
    this.index = -1;
    this.callbacks.onFocusIssue(null);
    this.render();
  }

  private step(delta: 1 | -1): void {
    const issues = this.report?.issues ?? [];
    if (issues.length === 0) return;
    this.index = this.index < 0
      ? (delta > 0 ? 0 : issues.length - 1)
      : (this.index + delta + issues.length) % issues.length;
    this.render(delta > 0 ? 'next' : 'prev');
    this.callbacks.onFocusIssue(issues[this.index]);
  }

  private render(focus?: 'next' | 'prev'): void {
    const report = this.report;
    if (!report) return;
    this.element.dir = i18n.getDirection();
    this.element.setAttribute('aria-label', t('lineQualityTitle'));
    this.element.replaceChildren();

    if (report.measured === 0) {
      this.element.appendChild(el('span', 'tok-lq-status', undefined, t('lineQualityNoData')));
    } else {
      for (const tier of ['good', 'warn', 'bad'] as const) {
        const chip = el('span', `tok-lq-chip tok-lq-${tier}`);
        chip.append(
          el('strong', undefined, undefined, report[tier].toLocaleString()),
          el('span', undefined, undefined, t(tier === 'good' ? 'lineQualityGood' : tier === 'warn' ? 'lineQualityWarn' : 'lineQualityBad'))
        );
        this.element.appendChild(chip);
      }
      const total = report.issues.length;
      const current = report.issues[this.index];
      const status = total === 0
        ? t('lineQualityAllGood')
        : current
          ? tf('lineQualityPosition', {
              i: this.index + 1,
              n: total,
              kind: t(current.kind === 'loose' ? 'lineQualityLoose' : 'lineQualityTight'),
              page: current.pagePosition + 1
            })
          : tf('lineQualityFound', { n: total });
      this.element.appendChild(el('span', 'tok-lq-status', { 'aria-live': 'polite' }, status));
      if (total > 0) {
        const prev = iconButton('chevronUp', t('lineQualityPrev'), () => this.step(-1), { size: 16 });
        const next = iconButton('chevronDown', t('lineQualityNext'), () => this.step(1), { size: 16 });
        this.element.append(prev, next);
        if (focus) (focus === 'next' ? next : prev).focus();
      }
    }
    this.element.appendChild(iconButton('close', t('close'), () => this.close(), { size: 16 }));
  }
}
