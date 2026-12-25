import { t } from '../i18n';
import { el } from '../ui';
import { getHostBridge } from '../platform/hostBridge.js';

const MIN_ICON_SVG = '<svg viewBox="0 0 12 12" aria-hidden="true"><line x1="2" y1="6" x2="10" y2="6" stroke-width="1.45" stroke-linecap="round"/></svg>';
const MAX_ICON_SVG = '<svg viewBox="0 0 12 12" aria-hidden="true"><rect x="2" y="2" width="8" height="8" rx="1.2" fill="none" stroke-width="1.35"/></svg>';
const RESTORE_ICON_SVG = '<svg viewBox="0 0 12 12" aria-hidden="true"><rect x="1.8" y="3.8" width="6.4" height="6.4" rx="1" fill="none" stroke-width="1.3"/><path d="M3.8 3.8V2.8A1 1 0 0 1 4.8 1.8h4.4a1 1 0 0 1 1 1v4.4a1 1 0 0 1-1 1H8.2" fill="none" stroke-width="1.3" stroke-linecap="round"/></svg>';
const CLOSE_ICON_SVG = '<svg viewBox="0 0 12 12" aria-hidden="true"><line x1="2.6" y1="2.6" x2="9.4" y2="9.4" stroke-width="1.45" stroke-linecap="round"/><line x1="9.4" y1="2.6" x2="2.6" y2="9.4" stroke-width="1.45" stroke-linecap="round"/></svg>';

export interface WindowControlsOptions {
  onMinimize?: () => void;
  onMaximize?: () => void;
  onClose?: () => void;
  closeLabel?: string;
}

export interface WindowControlsHandle {
  element: HTMLElement;
  minBtn: HTMLButtonElement;
  maxBtn: HTMLButtonElement;
  closeBtn: HTMLButtonElement;
  syncMaximizedState: () => void;
  destroy: () => void;
}

/**
 * Shared window caption buttons (minimize, maximize/restore, close) used in
 * both the studio title bar and the welcome screen.
 */
export function createWindowControls(options: WindowControlsOptions = {}): WindowControlsHandle {
  const wrap = el('div', 'tok-window-controls');

  const minLabel = t('winMinimize');
  const minBtn = el('button', 'tok-win-btn tok-win-min', {
    type: 'button',
    title: minLabel,
    'aria-label': minLabel
  }) as HTMLButtonElement;
  minBtn.innerHTML = MIN_ICON_SVG;

  const maxBtn = el('button', 'tok-win-btn tok-win-max', {
    type: 'button',
    title: t('winMaximize'),
    'aria-label': t('winMaximize')
  }) as HTMLButtonElement;
  maxBtn.innerHTML = MAX_ICON_SVG;

  const closeLabel = options.closeLabel ?? t('winClose');
  const closeBtn = el('button', 'tok-win-btn tok-win-close', {
    type: 'button',
    title: closeLabel,
    'aria-label': closeLabel
  }) as HTMLButtonElement;
  closeBtn.innerHTML = CLOSE_ICON_SVG;

  const applyMaximized = (isMax: boolean) => {
    maxBtn.innerHTML = isMax ? RESTORE_ICON_SVG : MAX_ICON_SVG;
    const label = isMax ? t('winRestore') : t('winMaximize');
    maxBtn.title = label;
    maxBtn.setAttribute('aria-label', label);
    maxBtn.setAttribute('aria-pressed', String(isMax));
  };

  let disposed = false;
  const syncMaximizedState = () => {
    const host = getHostBridge();
    if (!host.has('isMaximized')) return;
    void host.isMaximized().then((res) => {
      if (!disposed) applyMaximized(Boolean(res?.isMaximized));
    }).catch(() => {
      // Ignore if host window is unavailable during teardown.
    });
  };

  minBtn.addEventListener('click', () => {
    if (options.onMinimize) {
      options.onMinimize();
      return;
    }
    const host = getHostBridge();
    if (host.has('minimizeWindow')) void host.minimizeWindow();
  });

  maxBtn.addEventListener('click', () => {
    if (options.onMaximize) {
      options.onMaximize();
      syncMaximizedState();
      return;
    }
    const host = getHostBridge();
    if (host.has('maximizeWindow')) {
      void host.maximizeWindow().then((res) => {
        if (!disposed && typeof res?.isMaximized === 'boolean') {
          applyMaximized(res.isMaximized);
        } else {
          syncMaximizedState();
        }
      });
    }
  });

  closeBtn.addEventListener('click', () => {
    if (options.onClose) {
      options.onClose();
      return;
    }
    const host = getHostBridge();
    if (host.has('closeWindow')) void host.closeWindow();
  });

  wrap.appendChild(minBtn);
  wrap.appendChild(maxBtn);
  wrap.appendChild(closeBtn);

  let resizeTimer: ReturnType<typeof setTimeout> | null = null;
  const onResize = () => {
    if (resizeTimer) clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => {
      resizeTimer = null;
      syncMaximizedState();
    }, 120);
  };
  if (typeof window !== 'undefined') {
    window.addEventListener('resize', onResize);
  }
  syncMaximizedState();

  return {
    element: wrap,
    minBtn,
    maxBtn,
    closeBtn,
    syncMaximizedState,
    destroy: () => {
      disposed = true;
      if (resizeTimer) {
        clearTimeout(resizeTimer);
        resizeTimer = null;
      }
      if (typeof window !== 'undefined') {
        window.removeEventListener('resize', onResize);
      }
    }
  };
}
