import { i18n, t } from '../i18n.js';
import { getHostBridge } from '../platform/hostBridge.js';
import { getAppVersion } from '../appInfo.js';
import { el, button, iconButton } from '../ui.js';
import { ModalController } from './ModalController.js';

export type ProblemKind = 'unexpected_exit' | 'runtime_error';

export interface ProblemReportOptions {
  kind: ProblemKind;
  summary?: string;
  details?: string;
  timestamp?: string;
  onNotify?: (message: string, isError?: boolean) => void;
  onClose?: () => void;
}

const ALERT_ICON_SVG = `<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0Z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/></svg>`;
const COPY_ICON_SVG = `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="9" y="9" width="13" height="13" rx="2" ry="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>`;
const CHECK_ICON_SVG = `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="20 6 9 17 4 12"/></svg>`;

const recentErrorLines: string[] = [];

/** Keeps an in-memory ring buffer of recent UI errors so Copy Log always includes them even on web. */
export function recordClientErrorLine(message: string): void {
  const ts = new Date().toISOString();
  recentErrorLines.push(`[${ts}] [UI-ERROR] ${message}`);
  if (recentErrorLines.length > 40) {
    recentErrorLines.splice(0, recentErrorLines.length - 40);
  }
}

async function copyTextSafely(text: string): Promise<boolean> {
  try {
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fall through to execCommand fallback
  }
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', 'true');
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    ta.style.insetInlineStart = '-9999px';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    ta.remove();
    return ok;
  } catch {
    return false;
  }
}

export async function buildCopyableDiagnosticLog(options?: {
  kind?: ProblemKind;
  summary?: string;
  details?: string;
  timestamp?: string;
}): Promise<string> {
  const host = getHostBridge();
  let backendLog = '';
  try {
    if (host.has('getDiagnosticLogText') && host.getDiagnosticLogText) {
      backendLog = await host.getDiagnosticLogText(200);
    } else if (host.has('getRecentLogs')) {
      const lines = await host.getRecentLogs();
      backendLog = lines.join('\n');
    }
  } catch (err) {
    backendLog = `[Could not read desktop logs: ${String(err)}]`;
  }

  const parts: string[] = [];
  if (!backendLog.includes('TypesetOK Diagnostic Log')) {
    parts.push(`TypesetOK Diagnostic Log`);
    parts.push(`Version: ${getAppVersion()}`);
    parts.push(`Language: ${i18n.getLanguage()}`);
    parts.push(`Generated: ${new Date().toISOString()}`);
    parts.push('-'.repeat(48));
  }
  if (options?.kind || options?.summary || options?.details) {
    parts.push(`[REPORT] Kind: ${options.kind ?? 'runtime_error'}`);
    if (options.timestamp) parts.push(`[REPORT] Time: ${options.timestamp}`);
    if (options.summary) parts.push(`[REPORT] Summary: ${options.summary}`);
    if (options.details) parts.push(`[REPORT] Details: ${options.details}`);
    parts.push('-'.repeat(48));
  }
  if (backendLog.trim()) {
    parts.push(backendLog.trim());
  }
  if (recentErrorLines.length > 0) {
    parts.push('--- Recent UI Errors ---');
    parts.push(recentErrorLines.join('\n'));
  }
  return parts.join('\n');
}

export class ProblemReportModal {
  private overlay: HTMLElement | null = null;
  private modal: ModalController | null = null;
  private isOpen = false;
  private lastRuntimeShownAt = 0;
  private lastRuntimeKey = '';

  public isShowing(): boolean {
    return this.isOpen;
  }

  public show(options: ProblemReportOptions): void {
    // Throttle repeated runtime error popups so a cascading error cannot flood the user.
    if (options.kind === 'runtime_error') {
      const now = Date.now();
      const key = (options.details || options.summary || '').slice(0, 120);
      if (this.isOpen) return;
      if (key && key === this.lastRuntimeKey && now - this.lastRuntimeShownAt < 15_000) return;
      if (now - this.lastRuntimeShownAt < 4_000) return;
      this.lastRuntimeShownAt = now;
      this.lastRuntimeKey = key;
    }

    this.hide();
    this.isOpen = true;

    const dir = i18n.getDirection();
    const isUnexpected = options.kind === 'unexpected_exit';
    const titleText = t(isUnexpected ? 'problemUnexpectedExitTitle' : 'problemDetectedTitle');
    const bodyText = t(isUnexpected ? 'problemUnexpectedExitBody' : 'problemDetectedBody');

    const overlay = el('div', 'tok-modal-overlay', {
      role: 'alertdialog',
      'aria-modal': 'true',
      'aria-labelledby': 'tok-problem-title',
      dir,
      style: 'z-index: 12000; display: flex; align-items: center; justify-content: center;',
    });

    const card = el('div', 'tok-modal', {
      style:
        'width: min(500px, calc(100vw - 32px)); max-width: 500px; border-radius: 14px; overflow: hidden; box-shadow: 0 24px 64px rgba(0,0,0,0.32); border: 1px solid var(--tok-border-subtle); background: var(--tok-bg-surface-1);',
    });

    // Header
    const head = el('div', 'tok-modal-header', {
      style: 'display:flex;align-items:center;justify-content:space-between;gap:12px;padding:16px 20px;border-bottom:1px solid var(--tok-border-subtle);',
    });
    const titleRow = el('div', undefined, {
      style: 'display:flex;align-items:center;gap:10px;min-width:0;',
    });
    const badge = el('div', undefined, {
      style:
        'width:34px;height:34px;border-radius:10px;display:flex;align-items:center;justify-content:center;flex-shrink:0;background:color-mix(in srgb, var(--tok-status-error, #c62828) 14%, transparent);color:var(--tok-status-error, #c62828);',
    });
    badge.innerHTML = ALERT_ICON_SVG;
    const titleEl = el('h2', undefined, {
      id: 'tok-problem-title',
      style: 'margin:0;font-size:16px;font-weight:700;color:var(--tok-text-primary);',
    }, titleText);
    titleRow.appendChild(badge);
    titleRow.appendChild(titleEl);
    head.appendChild(titleRow);
    head.appendChild(iconButton('close', t('close'), () => {
      options.onClose?.();
      this.hide();
    }, { size: 16 }));
    card.appendChild(head);

    // Body
    const body = el('div', 'tok-modal-body', {
      style: 'padding:18px 20px;display:flex;flex-direction:column;gap:12px;',
    });
    body.appendChild(el('p', undefined, {
      style: 'margin:0;font-size:13.5px;line-height:1.6;color:var(--tok-text-primary);',
    }, bodyText));

    const hintEl = el('div', undefined, {
      style: 'font-size:12.5px;line-height:1.5;color:var(--tok-text-secondary);',
    }, t('problemCopyLogHint'));
    body.appendChild(hintEl);

    const statusLine = el('div', undefined, {
      role: 'status',
      'aria-live': 'polite',
      style: 'font-size:12.5px;font-weight:600;color:var(--tok-status-success, #2e7d32);min-height:18px;',
    });
    body.appendChild(statusLine);

    if (options.details || options.summary) {
      const detailsWrap = el('details', undefined, {
        style: 'border:1px solid var(--tok-border-subtle);border-radius:8px;padding:8px 10px;background:var(--tok-bg-surface-2);',
      });
      detailsWrap.appendChild(el('summary', undefined, {
        style: 'cursor:pointer;font-size:12px;font-weight:600;color:var(--tok-text-secondary);user-select:none;',
      }, t('problemTechnicalDetails')));
      const pre = el('pre', undefined, {
        dir: 'ltr',
        style:
          'margin:8px 0 0;max-height:140px;overflow:auto;white-space:pre-wrap;word-break:break-word;font-family:ui-monospace,Consolas,monospace;font-size:11.5px;color:var(--tok-text-secondary);text-align:left;',
      }, [options.timestamp ? `Time: ${options.timestamp}` : '', options.summary || '', options.details || '']
        .filter(Boolean)
        .join('\n'));
      detailsWrap.appendChild(pre);
      body.appendChild(detailsWrap);
    }

    card.appendChild(body);

    // Footer
    const footer = el('div', 'tok-modal-footer', {
      style: 'display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;padding:14px 20px;border-top:1px solid var(--tok-border-subtle);',
    });

    const copyBtn = el('button', 'tok-btn tok-btn-primary', {
      type: 'button',
      style: 'display:inline-flex;align-items:center;gap:7px;',
    });
    const setCopyBtnState = (copied: boolean) => {
      copyBtn.innerHTML = copied ? CHECK_ICON_SVG : COPY_ICON_SVG;
      copyBtn.appendChild(document.createTextNode(t(copied ? 'problemLogCopied' : 'problemCopyLog')));
    };
    setCopyBtnState(false);

    copyBtn.addEventListener('click', async () => {
      copyBtn.disabled = true;
      try {
        const logText = await buildCopyableDiagnosticLog(options);
        const ok = await copyTextSafely(logText);
        if (ok) {
          setCopyBtnState(true);
          statusLine.style.color = 'var(--tok-status-success, #2e7d32)';
          statusLine.textContent = t('problemLogCopied');
          options.onNotify?.(t('problemLogCopied'), false);
        } else {
          statusLine.style.color = 'var(--tok-status-error, #c62828)';
          statusLine.textContent = t('problemLogCopyFailed');
        }
      } finally {
        copyBtn.disabled = false;
      }
    });

    const rightBtns = el('div', undefined, {
      style: 'display:flex;align-items:center;gap:8px;',
    });

    const host = getHostBridge();
    if (host.has('openLogsFolder')) {
      rightBtns.appendChild(button(t('logsOpenFolder'), {
        className: 'tok-btn',
        onClick: () => {
          host.openLogsFolder().catch(() => {
            statusLine.style.color = 'var(--tok-status-error, #c62828)';
            statusLine.textContent = t('errGenericSimple');
          });
        },
      }));
    }

    rightBtns.appendChild(button(t('close'), {
      className: 'tok-btn',
      onClick: () => {
        options.onClose?.();
        this.hide();
      },
    }));

    footer.appendChild(copyBtn);
    footer.appendChild(rightBtns);
    card.appendChild(footer);

    overlay.appendChild(card);
    document.body.appendChild(overlay);
    this.overlay = overlay;
    this.modal = new ModalController(
      overlay,
      () => {
        options.onClose?.();
        this.hide();
      },
      { closeOnBackdrop: true }
    );
    this.modal.opened();
    this.modal.afterRender(null);
    copyBtn.focus();
  }

  public hide(): void {
    this.isOpen = false;
    if (this.modal) {
      this.modal.closed();
      this.modal = null;
    }
    if (this.overlay) {
      this.overlay.remove();
      this.overlay = null;
    }
  }
}
