import { ModalController } from './ModalController';
import { i18n, t, tf } from '../i18n';
import { friendlyErrorText } from '../utils/friendlyErrors';
import { el, button, iconButton } from '../ui';
import { TokHostBridge, VisualDiffReportPayload } from '../platform/hostBridge';

export interface VisualDiffModalCallbacks {
  getDocumentJson: () => unknown;
  getHostBridge: () => TokHostBridge | undefined;
  onNotify?: (message: string, kind?: 'info' | 'success' | 'error') => void;
}

export class VisualDiffModal {
  public element: HTMLElement;
  private modal: ModalController;
  private callbacks: VisualDiffModalCallbacks;
  private isVisible = false;
  private isLoading = false;
  private baselineSnapshot: unknown | null = null;
  private baselineSavedAt = '';
  private report: VisualDiffReportPayload | null = null;
  private showChangedOnly = true;
  private statusText = '';

  constructor(callbacks: VisualDiffModalCallbacks) {
    this.callbacks = callbacks;
    this.element = el('div', 'tok-overlay tok-visual-diff-overlay');
    this.modal = new ModalController(this.element, () => this.hide(), { closeOnBackdrop: true });
  }

  public show(): void {
    this.isVisible = true;
    this.element.dir = i18n.getDirection();
    if (!this.baselineSnapshot) {
      this.saveBaseline();
    }
    this.render();
    this.element.classList.add('tok-open');
    this.modal.opened();
  }

  public hide(): void {
    if (!this.isVisible) return;
    this.isVisible = false;
    this.element.classList.remove('tok-open');
    this.modal.closed();
  }

  private saveBaseline(): void {
    this.baselineSnapshot = JSON.parse(JSON.stringify(this.callbacks.getDocumentJson()));
    this.baselineSavedAt = new Date().toLocaleTimeString(i18n.getLanguage() === 'he' ? 'he-IL' : 'en-US');
    this.statusText = tf('visualDiffBaselineSaved', { time: this.baselineSavedAt });
    this.render();
  }

  private async runDiff(): Promise<void> {
    const bridge = this.callbacks.getHostBridge();
    if (!bridge?.visualDiffDocuments) {
      this.statusText = t('visualDiffDesktopOnly');
      this.render();
      return;
    }
    if (!this.baselineSnapshot) {
      this.saveBaseline();
      return;
    }
    this.isLoading = true;
    this.statusText = t('visualDiffComparing');
    this.render();
    try {
      const current = this.callbacks.getDocumentJson();
      this.report = await bridge.visualDiffDocuments(this.baselineSnapshot, current);
      this.statusText = tf('visualDiffSummary', {
        unchanged: this.report.unchangedCount,
        modified: this.report.modifiedCount,
        shifted: this.report.shiftedCount,
        added: this.report.addedCount,
        removed: this.report.removedCount,
      });
    } catch (err) {
      this.statusText = tf('visualDiffError', { error: friendlyErrorText(err) });
    } finally {
      this.isLoading = false;
      if (this.isVisible) this.render();
    }
  }

  private render(): void {
    const focusKey = this.modal.captureFocus();
    this.element.innerHTML = '';

    const dialog = el('div', 'tok-dialog tok-modal-card', {
      style: 'max-width:760px;width:92%;margin:auto;',
    });

    const head = el('div', 'tok-modal-header', {
      style:
        'display:flex;align-items:center;justify-content:space-between;padding:16px 20px;border-bottom:1px solid var(--tok-border-subtle);',
    });
    head.appendChild(
      el(
        'h2',
        undefined,
        { 'data-modal-title': 'true', style: 'margin:0;font-size:17px;font-weight:700;' },
        t('visualDiffTitle')
      )
    );
    head.appendChild(iconButton('close', t('close'), () => this.hide(), { size: 16 }));
    dialog.appendChild(head);

    const body = el('div', 'tok-modal-form', {
      dir: i18n.getDirection(),
      style: 'padding:16px 20px;display:flex;flex-direction:column;gap:12px;max-height:76vh;overflow:auto;',
    });

    const toolbar = el('div', undefined, {
      style: 'display:flex;flex-wrap:wrap;gap:8px;align-items:center;justify-content:space-between;',
    });
    const btns = el('div', undefined, { style: 'display:flex;gap:8px;' });
    btns.appendChild(
      button(t('visualDiffSetBaseline'), {
        className: 'tok-btn',
        onClick: () => this.saveBaseline(),
      })
    );
    btns.appendChild(
      button(t(this.isLoading ? 'visualDiffComparingBtn' : 'visualDiffCompareBtn'), {
        className: 'tok-btn tok-btn-primary',
        attrs: { disabled: this.isLoading },
        onClick: () => void this.runDiff(),
      })
    );
    toolbar.appendChild(btns);

    const filterBtn = button(t(this.showChangedOnly ? 'visualDiffChangedOnly' : 'visualDiffAllPages'), {
      className: 'tok-btn',
      onClick: () => {
        this.showChangedOnly = !this.showChangedOnly;
        this.render();
      },
    });
    toolbar.appendChild(filterBtn);
    body.appendChild(toolbar);

    if (this.statusText) {
      body.appendChild(
        el('div', undefined, { style: 'font-size:12px;color:var(--tok-text-muted);' }, this.statusText)
      );
    }

    const listEl = el('div', undefined, {
      style:
        'border:1px solid var(--tok-border-subtle);border-radius:8px;padding:10px;max-height:320px;overflow:auto;display:flex;flex-direction:column;gap:8px;background:var(--tok-bg-surface-2);',
    });

    const items = (this.report?.items ?? []).filter(
      (i) => !this.showChangedOnly || i.status !== 'unchanged'
    );

    if (!this.report) {
      listEl.appendChild(
        el(
          'div',
          undefined,
          { style: 'color:var(--tok-text-muted);text-align:center;padding:24px 0;font-size:13px;' },
          t('visualDiffPrompt')
        )
      );
    } else if (items.length === 0) {
      listEl.appendChild(
        el(
          'div',
          undefined,
          { style: 'color:var(--tok-text-muted);text-align:center;padding:24px 0;font-size:13px;' },
          t('visualDiffNoChanges')
        )
      );
    } else {
      for (const item of items) {
        const badgeColors: Record<string, string> = {
          unchanged: '#64748b',
          modified: '#f59e0b',
          shifted: '#3b82f6',
          added: '#10b981',
          removed: '#ef4444',
        };
        const statusLabels: Record<string, string> = {
          unchanged: t('visualDiffStatusUnchanged'),
          modified: t('visualDiffStatusModified'),
          shifted: t('visualDiffStatusShifted'),
          added: t('visualDiffStatusAdded'),
          removed: t('visualDiffStatusRemoved'),
        };
        const card = el('div', undefined, {
          style:
            'padding:8px 12px;border-radius:6px;background:var(--tok-bg-surface-1);border:1px solid var(--tok-border-subtle);display:flex;flex-direction:column;gap:4px;',
        });
        const rowTop = el('div', undefined, {
          style: 'display:flex;justify-content:space-between;align-items:center;gap:8px;',
        });
        rowTop.appendChild(
          el('strong', undefined, { style: 'font-size:13px;' }, tf('visualDiffPageLabel', { g: item.pageGematria, n: item.pageNumber }))
        );
        rowTop.appendChild(
          el(
            'span',
            undefined,
            { style: `font-size:11px;font-weight:700;color:${badgeColors[item.status] || '#64748b'};` },
            statusLabels[item.status] || item.status
          )
        );
        card.appendChild(rowTop);
        card.appendChild(
          el('div', undefined, { style: 'font-size:12px;color:var(--tok-text-muted);' }, item.summary)
        );
        for (const rem of item.removedLines) {
          card.appendChild(
            el('div', undefined, { style: 'font-size:11px;color:#ef4444;' }, `- ${rem}`)
          );
        }
        for (const add of item.addedLines) {
          card.appendChild(
            el('div', undefined, { style: 'font-size:11px;color:#10b981;' }, `+ ${add}`)
          );
        }
        listEl.appendChild(card);
      }
    }
    body.appendChild(listEl);
    dialog.appendChild(body);

    const footer = el('div', 'tok-modal-footer', {
      style:
        'display:flex;justify-content:flex-end;gap:8px;padding:12px 20px;border-top:1px solid var(--tok-border-subtle);',
    });
    footer.appendChild(button(t('close'), { className: 'tok-btn tok-btn-primary', onClick: () => this.hide() }));
    dialog.appendChild(footer);

    this.element.appendChild(dialog);
    this.modal.afterRender(focusKey);
  }
}
