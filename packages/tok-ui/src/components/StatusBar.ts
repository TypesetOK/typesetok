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
  private zoomSelect!: HTMLSelectElement;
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
        this.layoutDot.style.background = 'var(--tok-accent, #3B82F6)';
        this.layoutText.textContent = 'מעמד כעת...';
      } else if (this.layoutState === 'pending') {
        this.layoutDot.style.background = 'var(--tok-status-warning, #F59E0B)';
        this.layoutText.textContent = 'ממתין לעימוד';
      } else if (this.layoutState === 'error') {
        this.layoutDot.style.background = 'var(--tok-status-error, #EF4444)';
        this.layoutText.textContent = this.layoutErrorDetail || 'שגיאת עימוד';
      } else {
        this.layoutDot.style.background = 'var(--tok-status-success)';
        this.layoutText.textContent = this.pageLabel ? `העימוד עדכני · ${this.pageLabel}` : 'העימוד עדכני';
      }
    }
    this.countText.textContent = `${this.wordCount.toLocaleString()} ${t('statusWords')}`;
    this.countText.title = t('statusTextLength');
    this.flowText.textContent = this.activeFlow;

    const cls = { clean: 'tok-status-ok', warning: 'tok-status-warn', error: 'tok-status-err' }[this.preflightStatus];
    this.pfItem.className = `tok-status-btn ${cls}`;
    this.pfText.textContent =
      this.preflightStatus === 'clean' ? t('statusPreflightClean')
        : this.preflightStatus === 'warning' ? t('statusPreflightWarnings')
          : t('statusPreflightErrors');

    // A zoom value that is not a preset (e.g. "fit to window") still needs an option to show.
    this.zoomSelect.querySelectorAll('option[data-custom]').forEach((o) => {
      if ((o as HTMLOptionElement).value !== String(this.zoom)) o.remove();
    });
    if (!ZOOM_PRESETS.includes(this.zoom) && !this.zoomSelect.querySelector(`option[value="${this.zoom}"]`)) {
      const opt = this.createZoomOption(this.zoom);
      opt.dataset.custom = '';
      const after = Array.from(this.zoomSelect.options).find((o) => parseInt(o.value, 10) > this.zoom);
      this.zoomSelect.insertBefore(opt, after ?? null);
    }
    this.zoomSelect.value = String(this.zoom);
  }

  private createZoomOption(z: number): HTMLOptionElement {
    return el('option', undefined, { value: String(z) }, `${z}%`);
  }

  private build(): void {
    this.whatsNewBell?.destroy();
    this.whatsNewBell = undefined;
    this.element.innerHTML = '';

    // Far right (start in RTL): About
    if (this.callbacks.onOpenAbout) {
      const aboutBtn = el('button', 'tok-status-btn', {
        type: 'button',
        title: t('sidebarAbout'),
        'aria-label': t('sidebarAbout'),
        style: 'cursor:pointer'
      });
      aboutBtn.appendChild(icon('info', 14));
      aboutBtn.appendChild(el('span', undefined, undefined, t('sidebarAbout')));
      aboutBtn.addEventListener('click', () => this.callbacks.onOpenAbout?.());
      this.element.appendChild(aboutBtn);
    }

    // Page indicator: opens the page view (it does NOT open command search)
    const pageItem = el('button', 'tok-status-btn', {
      type: 'button',
      title: tf('structurePageLabel', { g: this.pageLabel }),
      style: 'cursor:pointer'
    });
    pageItem.appendChild(icon('pages', 14));
    this.pageText = el('span');
    pageItem.appendChild(this.pageText);
    pageItem.addEventListener('click', () => {
      this.callbacks.onPageClick?.();
    });
    this.element.appendChild(pageItem);

    // Word count button (opens detailed text statistics modal)
    const countBtn = el('button', 'tok-status-btn', {
      type: 'button',
      title: 'סטטיסטיקת מילים ותווים במסמך',
      style: 'cursor:pointer'
    });
    this.countText = el('span');
    countBtn.appendChild(this.countText);
    countBtn.addEventListener('click', () => {
      this.callbacks.onWordCountClick?.();
    });
    this.element.appendChild(countBtn);

    const flowItem = el('span', 'tok-guided-hide');
    flowItem.appendChild(el('span', undefined, undefined, `${t('statusActiveFlow')}: `));
    this.flowText = el('strong', undefined, { style: 'font-weight:600;color:var(--tok-text-primary)' });
    flowItem.appendChild(this.flowText);
    this.element.appendChild(flowItem);

    const layoutStatus = el('span', 'tok-status-layout tok-guided-hide', {
      style: 'display:inline-flex;align-items:center;gap:5px;color:var(--tok-text-muted);font-size:11.5px;'
    });
    this.layoutDot = el('span', 'tok-dot', {
      'aria-hidden': 'true',
      style: 'width:6px;height:6px;border-radius:50%;background:var(--tok-status-success);display:inline-block;'
    });
    this.layoutText = el('span', undefined, undefined, 'העימוד עדכני');
    layoutStatus.appendChild(this.layoutDot);
    layoutStatus.appendChild(this.layoutText);
    this.element.appendChild(layoutStatus);

    this.otzariaBtn = el('button', 'tok-status-btn tok-guided-hide', {
      type: 'button',
      style: 'cursor:pointer;display:inline-flex;align-items:center;gap:5px;font-size:11.5px;'
    }) as HTMLButtonElement;
    this.otzariaDot = el('span', 'tok-dot', {
      'aria-hidden': 'true',
      style: 'width:6px;height:6px;border-radius:50%;background:var(--tok-text-muted);display:inline-block;'
    });
    this.otzariaText = el('span');
    this.otzariaBtn.append(this.otzariaDot, this.otzariaText);
    this.otzariaBtn.addEventListener('click', () => {
      void otzariaService.refreshStatus(true);
      this.callbacks.onOpenSettings?.();
    });
    this.element.appendChild(this.otzariaBtn);
    this.updateOtzariaStatus(otzariaService.getCachedStatus());

    this.element.appendChild(el('span', 'tok-grow'));

    this.unitBtn = el('button', 'tok-status-btn tok-guided-hide', {
      type: 'button',
      title: 'לחץ להחלפת יחידת מידה (מ״מ / נקודות)',
      style: 'cursor:pointer;font-size:11.5px;'
    }, `יחידה: ${this.unit === 'mm' ? 'מ״מ' : 'pt'}`) as HTMLButtonElement;
    this.unitBtn.addEventListener('click', () => {
      this.unit = this.unit === 'mm' ? 'pt' : 'mm';
      hostSettings.set('tok_display_unit', this.unit);
      this.unitBtn.textContent = `יחידה: ${this.unit === 'mm' ? 'מ״מ' : 'pt'}`;
      this.callbacks.onUnitChange?.(this.unit);
    });
    this.element.appendChild(this.unitBtn);

    this.busyItem = el('span', 'tok-status-btn', {
      style: 'display:none;align-items:center;gap:4px;color:var(--tok-accent-text);'
    });
    const spinner = el('span', 'tok-spinner', {
      'aria-hidden': 'true',
      style: 'width:10px;height:10px;border:2px solid currentColor;border-top-color:transparent;border-radius:50%;display:inline-block;animation:spin 0.8s linear infinite;'
    });
    this.busyText = el('span', undefined, { style: 'font-size:11px;' }, 'מעבד...');
    this.busyItem.appendChild(spinner);
    this.busyItem.appendChild(this.busyText);
    this.element.appendChild(this.busyItem);

    this.element.appendChild(el('span', 'tok-guided-hide', undefined, t('statusJustificationRules')));

    this.pfItem = el('button', 'tok-status-btn', { type: 'button', 'data-tour': 'preflight' });
    this.pfItem.appendChild(el('span', 'tok-dot', { 'aria-hidden': 'true' }));
    this.pfText = el('span', undefined, { style: 'font-weight:500' });
    this.pfItem.appendChild(this.pfText);
    this.pfItem.addEventListener('click', () => this.callbacks.onPreflightClick());
    this.element.appendChild(this.pfItem);

    this.zoomSelect = el('select', 'tok-status-btn tok-guided-hide', { 'aria-label': t('statusZoom'), title: t('statusZoom'), style: 'cursor:pointer' });
    for (const z of ZOOM_PRESETS) this.zoomSelect.appendChild(this.createZoomOption(z));
    this.zoomSelect.addEventListener('change', () => {
      const z = parseInt(this.zoomSelect.value, 10);
      if (!Number.isFinite(z)) return;
      this.zoom = z;
      this.callbacks.onZoomChange(z);
    });
    this.element.appendChild(this.zoomSelect);

    if (this.callbacks.onExportPdf) {
      const exportBtn = button(t('topBarExportPdf'), {
        className: 'tok-btn tok-btn-primary tok-btn-sm tok-status-export-btn',
        icon: 'export',
        attrs: { 'data-tour': 'export', 'aria-keyshortcuts': 'Control+E', title: `${t('topBarExportPdf')} (Ctrl+E)` },
        onClick: () => this.callbacks.onExportPdf?.()
      });
      exportBtn.style.height = '24px';
      exportBtn.style.padding = '0 10px';
      exportBtn.style.fontSize = '12px';
      this.element.appendChild(exportBtn);
    }

    // Far left (end in RTL): What's New next to Settings, then Settings at far left
    if (this.callbacks.onOpenWhatsNew) {
      this.whatsNewBell = new UpdatesBellButton({
        onClick: () => this.callbacks.onOpenWhatsNew?.(),
        size: 14,
        className: 'tok-status-btn tok-status-whatsnew-btn'
      });
      this.whatsNewBell.element.style.height = '22px';
      this.whatsNewBell.element.style.padding = '0 6px';
      this.element.appendChild(this.whatsNewBell.element);
    }

    if (this.callbacks.onOpenSettings) {
      const settingsBtn = el('button', 'tok-status-btn', {
        type: 'button',
        title: t('sidebarSettings'),
        'aria-label': t('sidebarSettings'),
        style: 'cursor:pointer'
      });
      settingsBtn.appendChild(icon('settings', 14));
      settingsBtn.appendChild(el('span', undefined, undefined, t('sidebarSettings')));
      settingsBtn.addEventListener('click', () => this.callbacks.onOpenSettings?.());
      this.element.appendChild(settingsBtn);
    }

    this.refresh();
  }
}
