import { t, tf, i18n } from '../i18n';
import { el, icon, button } from '../ui';
import { hostSettings } from '../platform/hostSettings.js';
import { UpdatesBellButton } from '../updates/UpdatesBellButton';
import { otzariaService } from '../services/otzariaService.js';
import type { OtzariaStatusReport } from '../platform/hostBridge.js';

export type DisplayUnit = 'mm' | 'pt';

export interface StatusBarCallbacks {
  onZoomChange: (zoomPercent: number) => void;
  onPageClick?: () => void;
  onPreflightClick: () => void;
  onWordCountClick?: () => void;
  onExportPdf?: () => void;
  onOpenTour?: () => void;
  onUnitChange?: (unit: DisplayUnit) => void;
  onOpenSettings?: () => void;
  onOpenAbout?: () => void;
  onOpenWhatsNew?: () => void;
}

export const ZOOM_PRESETS = [50, 75, 100, 125, 150, 200];

export type LayoutState = 'ready' | 'typesetting' | 'pending' | 'error';

export class StatusBar {
  public element: HTMLElement;
  private callbacks: StatusBarCallbacks;
  private pageLabel = '';
  private zoom = 100;
  private wordCount = 0;
  private activeFlow = '';
  private preflightStatus: 'clean' | 'warning' | 'error' = 'clean';

  // Live nodes updated in place by updateStats().
  private pageText!: HTMLElement;
  private countText!: HTMLElement;
  private flowText!: HTMLElement;
  private pfItem!: HTMLElement;
  private pfText!: HTMLElement;
  private busyItem!: HTMLElement;
  private busyText!: HTMLElement;
  private layoutDot!: HTMLElement;
  private layoutText!: HTMLElement;
  private unitBtn!: HTMLButtonElement;
  private unit: DisplayUnit = 'mm';
  private whatsNewBell?: UpdatesBellButton;
  private otzariaBtn?: HTMLButtonElement;
  private otzariaText?: HTMLElement;
  private otzariaDot?: HTMLElement;
  private unsubOtzaria?: () => void;
  private layoutState: LayoutState = 'ready';
  private layoutErrorDetail = '';

  constructor(callbacks: StatusBarCallbacks) {
    this.callbacks = callbacks;
    const savedUnit = hostSettings.get('tok_display_unit');
    if (savedUnit === 'pt' || savedUnit === 'mm') {
      this.unit = savedUnit;
    }
    this.element = document.createElement('footer');
    this.element.className = 'tok-status-bar';
    this.element.setAttribute('role', 'status');
    this.element.dir = i18n.getDirection();

    i18n.onChange(() => {
      this.element.dir = i18n.getDirection();
      this.build();
    });

    this.unsubOtzaria = otzariaService.onStatusChange((report) => {
      this.updateOtzariaStatus(report);
    });

    this.build();
  }

  private updateOtzariaStatus(report: OtzariaStatusReport | null): void {
    if (!this.otzariaText || !this.otzariaDot || !this.otzariaBtn) return;
    const status = report?.status ?? 'not_installed';
    let label = t('otzariaStatusNotInstalled');
    let color = 'var(--tok-text-muted)';
    if (status === 'available') {
      label = t('otzariaStatusAvailable');
      color = 'var(--tok-status-success)';
    } else if (status === 'installed_protocol_missing') {
      label = t('otzariaStatusPortable');
      color = 'var(--tok-status-warning, #d97706)';
    } else if (status === 'protocol_broken') {
      label = t('otzariaStatusBroken');
      color = 'var(--tok-status-error)';
    }
    this.otzariaText.textContent = label;
    this.otzariaDot.style.background = color;
    this.otzariaBtn.title = report?.executablePath
      ? `${label} (${report.executablePath})`
      : label;
  }

  public updateStats(params: {
    pageLabel?: string;
    zoom?: number;
    wordCount?: number;
    activeFlow?: string;
    preflightStatus?: 'clean' | 'warning' | 'error';
  }): void {
    if (params.pageLabel !== undefined) this.pageLabel = params.pageLabel;
    if (params.zoom !== undefined) this.zoom = params.zoom;
    if (params.wordCount !== undefined) this.wordCount = params.wordCount;
    if (params.activeFlow !== undefined) this.activeFlow = params.activeFlow;
    if (params.preflightStatus !== undefined) this.preflightStatus = params.preflightStatus;
    this.refresh();
  }

  public getPreflightStatus(): 'clean' | 'warning' | 'error' {
    return this.preflightStatus;
  }

  private temporaryStatusTimer: ReturnType<typeof setTimeout> | null = null;

  public setLayoutState(state: LayoutState, detail?: string): void {
    this.layoutState = state;
    this.layoutErrorDetail = detail || '';
    this.refresh();
  }

  public setBusy(busy: boolean, label?: string): void {
    if (busy) {
      this.layoutState = 'typesetting';
      this.refresh();
    }
    if (!this.busyItem || !this.busyText) return;
    if (this.temporaryStatusTimer) {
      clearTimeout(this.temporaryStatusTimer);
      this.temporaryStatusTimer = null;
    }
    this.busyItem.style.display = busy ? 'inline-flex' : 'none';
    if (label) {
      this.busyText.textContent = label;
    }
  }

  public setTemporaryStatus(label: string, durationMs = 2000): void {
    if (!this.busyItem || !this.busyText) return;
    if (this.temporaryStatusTimer) {
      clearTimeout(this.temporaryStatusTimer);
    }
    this.busyText.textContent = label;
    this.busyItem.style.display = 'inline-flex';
    this.temporaryStatusTimer = setTimeout(() => {
      if (this.busyItem) {
        this.busyItem.style.display = 'none';
      }
      this.temporaryStatusTimer = null;
    }, durationMs);
  }

  /** Writes the current state into the existing nodes. All values go in as text, never HTML. */
  private refresh(): void {
    this.pageText.textContent = this.pageLabel;
    if (this.layoutText && this.layoutDot) {
      if (this.layoutState === 'typesetting') {
        this.layoutDot.style.background = 'var(--tok-accent-primary)';
        this.layoutText.textContent = t('statusTypesetting');
      } else if (this.layoutState === 'pending') {
        this.layoutDot.style.background = 'var(--tok-status-warning, #F59E0B)';
        this.layoutText.textContent = t('statusPendingLayout');
      } else if (this.layoutState === 'error') {
        this.layoutDot.style.background = 'var(--tok-status-error, #EF4444)';
        this.layoutText.textContent = this.layoutErrorDetail || t('statusLayoutError');
      } else {
        this.layoutDot.style.background = 'var(--tok-status-success)';
        this.layoutText.textContent = this.pageLabel
          ? `${t('statusLayoutCurrent')} · ${this.pageLabel}`
          : t('statusLayoutCurrent');
      }
    }
    this.countText.textContent = `${this.wordCount.toLocaleString()} ${t('statusWords')}`;
    this.countText.title = t('statusTextLength');
    this.flowText.textContent = this.activeFlow;

    const cls = { clean: 'tok-status-ok', warning: 'tok-status-warn', error: 'tok-status-err' }[this.preflightStatus];
    this.pfItem.className = `tok-status-btn tok-status-preflight ${cls}`;
    this.pfText.textContent =
      this.preflightStatus === 'clean' ? t('statusPreflightClean')
        : this.preflightStatus === 'warning' ? t('statusPreflightWarnings')
          : t('statusPreflightErrors');
  }

  private build(): void {
    this.whatsNewBell?.destroy();
    this.whatsNewBell = undefined;
    this.element.innerHTML = '';

    // Start group (right in RTL): document metadata & live sync info
    const startGroup = el('div', 'tok-status-group');

    // Page indicator: opens the page view (it does NOT open command search)
    const pageItem = el('button', 'tok-status-btn tok-status-chip', {
      type: 'button',
      title: tf('structurePageLabel', { g: this.pageLabel })
    });
    pageItem.appendChild(icon('pages', 14));
    this.pageText = el('span');
    pageItem.appendChild(this.pageText);
    pageItem.addEventListener('click', () => {
      this.callbacks.onPageClick?.();
    });
    startGroup.appendChild(pageItem);

    // Word count button (opens detailed text statistics modal)
    const countBtn = el('button', 'tok-status-btn tok-status-chip', {
      type: 'button',
      title: t('statusTextLength')
    });
    this.countText = el('span');
    countBtn.appendChild(this.countText);
    countBtn.addEventListener('click', () => {
      this.callbacks.onWordCountClick?.();
    });
    startGroup.appendChild(countBtn);

    const flowItem = el('span', 'tok-status-meta tok-guided-hide');
    flowItem.appendChild(el('span', undefined, undefined, `${t('statusActiveFlow')}: `));
    this.flowText = el('strong');
    flowItem.appendChild(this.flowText);
    startGroup.appendChild(flowItem);

    const layoutStatus = el('span', 'tok-status-layout tok-guided-hide');
    this.layoutDot = el('span', 'tok-dot tok-status-inline-dot', { 'aria-hidden': 'true' });
    this.layoutText = el('span', undefined, undefined, t('statusLayoutCurrent'));
    layoutStatus.appendChild(this.layoutDot);
    layoutStatus.appendChild(this.layoutText);
    startGroup.appendChild(layoutStatus);

    this.otzariaBtn = el('button', 'tok-status-btn tok-status-chip tok-guided-hide', {
      type: 'button'
    }) as HTMLButtonElement;
    this.otzariaDot = el('span', 'tok-dot tok-status-inline-dot', { 'aria-hidden': 'true' });
    this.otzariaText = el('span');
    this.otzariaBtn.append(this.otzariaDot, this.otzariaText);
    this.otzariaBtn.addEventListener('click', () => {
      void otzariaService.refreshStatus(true);
      this.callbacks.onOpenSettings?.();
    });
    startGroup.appendChild(this.otzariaBtn);
    this.updateOtzariaStatus(otzariaService.getCachedStatus());

    this.element.appendChild(startGroup);
    this.element.appendChild(el('span', 'tok-grow'));

    // End group (left in RTL): units, print check pill, updates, settings & about
    const endGroup = el('div', 'tok-status-group tok-status-group-end');

    const unitText = () => `${t('statusUnitLabel')}: ${this.unit === 'mm' ? t('statusUnitMm') : t('statusUnitPt')}`;
    this.unitBtn = el('button', 'tok-status-btn tok-status-action tok-guided-hide', {
      type: 'button',
      title: t('statusUnitToggleTitle')
    }, unitText()) as HTMLButtonElement;
    this.unitBtn.addEventListener('click', () => {
      this.unit = this.unit === 'mm' ? 'pt' : 'mm';
      hostSettings.set('tok_display_unit', this.unit);
      this.unitBtn.textContent = unitText();
      this.callbacks.onUnitChange?.(this.unit);
    });
    endGroup.appendChild(this.unitBtn);

    this.busyItem = el('span', 'tok-status-btn tok-status-busy', { style: 'display:none;' });
    const spinner = el('span', 'tok-spinner', { 'aria-hidden': 'true' });
    this.busyText = el('span', undefined, undefined, t('statusProcessing'));
    this.busyItem.appendChild(spinner);
    this.busyItem.appendChild(this.busyText);
    endGroup.appendChild(this.busyItem);

    this.pfItem = el('button', 'tok-status-btn tok-status-preflight', { type: 'button', 'data-tour': 'preflight' });
    this.pfItem.appendChild(el('span', 'tok-dot', { 'aria-hidden': 'true' }));
    this.pfText = el('span', 'tok-status-preflight-label');
    this.pfItem.appendChild(this.pfText);
    this.pfItem.addEventListener('click', () => this.callbacks.onPreflightClick());
    endGroup.appendChild(this.pfItem);

    const hasUtilities = Boolean(this.callbacks.onOpenWhatsNew || this.callbacks.onOpenSettings || this.callbacks.onOpenAbout);
    if (hasUtilities) {
      endGroup.appendChild(el('span', 'tok-status-sep', { 'aria-hidden': 'true' }));
    }

    if (this.callbacks.onOpenWhatsNew) {
      this.whatsNewBell = new UpdatesBellButton({
        onClick: () => this.callbacks.onOpenWhatsNew?.(),
        size: 13,
        label: t('whatsNewShort'),
        className: 'tok-status-btn tok-status-action tok-updates-bell-btn tok-status-whatsnew-btn'
      });
      endGroup.appendChild(this.whatsNewBell.element);
    }

    if (this.callbacks.onOpenSettings) {
      const settingsBtn = el('button', 'tok-status-btn tok-status-action', {
        type: 'button',
        title: t('sidebarSettings'),
        'aria-label': t('sidebarSettings')
      });
      settingsBtn.appendChild(icon('settings', 13));
      settingsBtn.appendChild(el('span', undefined, undefined, t('sidebarSettings')));
      settingsBtn.addEventListener('click', () => this.callbacks.onOpenSettings?.());
      endGroup.appendChild(settingsBtn);
    }

    if (this.callbacks.onOpenAbout) {
      const aboutBtn = el('button', 'tok-status-btn tok-status-action', {
        type: 'button',
        title: t('sidebarAbout'),
        'aria-label': t('sidebarAbout')
      });
      aboutBtn.appendChild(icon('info', 13));
      aboutBtn.appendChild(el('span', undefined, undefined, t('sidebarAbout')));
      aboutBtn.addEventListener('click', () => this.callbacks.onOpenAbout?.());
      endGroup.appendChild(aboutBtn);
    }

    this.element.appendChild(endGroup);

    this.refresh();
  }
}
