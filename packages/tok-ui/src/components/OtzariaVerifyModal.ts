import { ModalController } from './ModalController';
import { i18n, t, tf } from '../i18n';
import { friendlyErrorText } from '../utils/friendlyErrors';
import { el, button, iconButton } from '../ui';
import {
  OtzariaVerifyItemPayload,
  OtzariaVerifyReportPayload,
  TokHostBridge,
} from '../platform/hostBridge';

export interface OtzariaVerifyModalCallbacks {
  getDocumentJson: () => unknown;
  getHostBridge: () => TokHostBridge | undefined;
  onNotify?: (message: string, kind?: 'info' | 'success' | 'error') => void;
}

export class OtzariaVerifyModal {
  public element: HTMLElement;
  private modal: ModalController;
  private callbacks: OtzariaVerifyModalCallbacks;
  private isVisible = false;
  private isLoading = false;
  private filter: 'all' | 'invalid' | 'verified' | 'unresolved' = 'all';
  private report: OtzariaVerifyReportPayload | null = null;
  private selectedItem: OtzariaVerifyItemPayload | null = null;
  private statusText = '';

  constructor(callbacks: OtzariaVerifyModalCallbacks) {
    this.callbacks = callbacks;
    this.element = el('div', 'tok-overlay tok-otzaria-verify-overlay');
    this.modal = new ModalController(this.element, () => this.hide(), { closeOnBackdrop: true });
  }

  public show(): void {
    this.isVisible = true;
    this.element.dir = i18n.getDirection();
    this.render();
    this.element.classList.add('tok-open');
    this.modal.opened();
    void this.runVerification();
  }

  public hide(): void {
    if (!this.isVisible) return;
    this.isVisible = false;
    this.element.classList.remove('tok-open');
    this.modal.closed();
  }

  private async runVerification(): Promise<void> {
    const bridge = this.callbacks.getHostBridge();
    if (!bridge?.otzariaVerifyDocument) {
      this.statusText = t('otzariaVerifyDesktopOnly');
      this.render();
      return;
    }
    this.isLoading = true;
    this.statusText = t('otzariaVerifyRunning');
    this.render();
    try {
      const docJson = this.callbacks.getDocumentJson();
      this.report = await bridge.otzariaVerifyDocument(docJson);
      this.selectedItem = this.report.items[0] ?? null;
      this.statusText = tf('otzariaVerifySummary', {
        total: this.report.totalCitations,
        verified: this.report.verifiedCount,
        invalid: this.report.invalidCount,
        unresolved: this.report.unresolvedCount,
      });
    } catch (err) {
      this.statusText = tf('otzariaVerifyError', { error: friendlyErrorText(err) });
    } finally {
      this.isLoading = false;
      if (this.isVisible) this.render();
    }
  }

  private async openInOtzaria(uri: string): Promise<void> {
    const bridge = this.callbacks.getHostBridge();
    if (!bridge?.otzariaOpenLink) return;
    try {
      await bridge.otzariaOpenLink(uri);
    } catch (err) {
      this.callbacks.onNotify?.(tf('otzariaVerifyOpenError', { error: friendlyErrorText(err) }), 'error');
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
        t('otzariaVerifyTitle')
      )
    );
    head.appendChild(iconButton('close', t('close'), () => this.hide(), { size: 16 }));
    dialog.appendChild(head);

    const body = el('div', 'tok-modal-form', {
      dir: i18n.getDirection(),
      style: 'padding:16px 20px;display:flex;flex-direction:column;gap:12px;max-height:76vh;overflow:auto;',
    });

    const topBar = el('div', undefined, {
      style: 'display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;',
    });
    const tabs = el('div', 'tok-seg tok-seg-compact');
    const mkTab = (id: 'all' | 'invalid' | 'verified' | 'unresolved', label: string) => {
      const b = el(
        'button',
        'tok-seg-btn',
        { type: 'button', 'aria-pressed': String(this.filter === id) },
        label
      );
      b.onclick = () => {
        this.filter = id;
        this.render();
      };
      return b;
    };
    tabs.appendChild(mkTab('all', tf('otzariaVerifyTabAll', { n: this.report?.totalCitations ?? 0 })));
    tabs.appendChild(mkTab('invalid', tf('otzariaVerifyTabInvalid', { n: this.report?.invalidCount ?? 0 })));
    tabs.appendChild(mkTab('verified', tf('otzariaVerifyTabVerified', { n: this.report?.verifiedCount ?? 0 })));
    tabs.appendChild(mkTab('unresolved', tf('otzariaVerifyTabUnresolved', { n: this.report?.unresolvedCount ?? 0 })));
    topBar.appendChild(tabs);
    topBar.appendChild(
      button(t(this.isLoading ? 'otzariaVerifyChecking' : 'otzariaVerifyRescan'), {
        className: 'tok-btn',
        attrs: { disabled: this.isLoading },
        onClick: () => void this.runVerification(),
      })
    );
    body.appendChild(topBar);

    if (this.statusText) {
      body.appendChild(
        el('div', undefined, { style: 'font-size:12px;color:var(--tok-text-muted);' }, this.statusText)
      );
    }

    const items = (this.report?.items ?? []).filter(
      (i) => this.filter === 'all' || i.status === this.filter
    );

    const listEl = el('div', undefined, {
      style:
        'border:1px solid var(--tok-border-subtle);border-radius:8px;padding:8px;max-height:220px;overflow:auto;display:flex;flex-direction:column;gap:6px;background:var(--tok-bg-surface-2);',
    });

    if (!items.length) {
      listEl.appendChild(
        el(
          'div',
          undefined,
          { style: 'color:var(--tok-text-muted);text-align:center;padding:18px 0;font-size:13px;' },
          t('otzariaVerifyEmpty')
        )
      );
    } else {
      for (const item of items) {
        const badgeColor =
          item.status === 'invalid'
            ? '#ef4444'
            : item.status === 'verified'
              ? '#10b981'
              : '#f59e0b';
        const statusLabel =
          item.status === 'invalid'
            ? t('otzariaVerifyStatusInvalid')
            : item.status === 'verified'
              ? t('otzariaVerifyStatusVerified')
              : t('otzariaVerifyStatusUnresolved');
        const row = el('div', undefined, {
          style:
            'display:flex;align-items:center;justify-content:space-between;gap:10px;padding:6px 10px;border-radius:6px;background:var(--tok-bg-surface-1);border:1px solid var(--tok-border-subtle);cursor:pointer;',
        });
        row.onclick = () => {
          this.selectedItem = item;
          this.render();
        };

        const info = el('div', undefined, { style: 'display:flex;flex-direction:column;gap:2px;' });
        info.appendChild(el('strong', undefined, { style: 'font-size:13px;' }, item.canonicalLabel));
        info.appendChild(
          el('span', undefined, { style: 'font-size:11px;color:var(--tok-text-muted);' }, item.reason)
        );
        row.appendChild(info);

        const actions = el('div', undefined, {
          style: 'display:flex;align-items:center;gap:8px;flex-shrink:0;',
        });
        actions.appendChild(
          el(
            'span',
            undefined,
            { style: `font-size:11px;font-weight:700;color:${badgeColor};` },
            statusLabel
          )
        );
        const linkBtn = button(t('otzariaVerifyOpenBtn'), {
          className: 'tok-btn',
          onClick: (e) => {
            e?.stopPropagation?.();
            void this.openInOtzaria(item.deepLink);
          },
        });
        actions.appendChild(linkBtn);
        row.appendChild(actions);
        listEl.appendChild(row);
      }
    }
    body.appendChild(listEl);

    if (this.selectedItem) {
      const previewCard = el('div', undefined, {
        style:
          'border:1px solid var(--tok-border-subtle);border-radius:8px;padding:10px 12px;background:var(--tok-bg-surface-2, rgba(255,255,255,0.03));',
      });
      previewCard.appendChild(
        el(
          'div',
          undefined,
          { style: 'font-size:12px;font-weight:700;margin-bottom:4px;' },
          tf('otzariaVerifyPreviewLabel', { ref: this.selectedItem.rawMatch })
        )
      );
      previewCard.appendChild(
        el(
          'div',
          undefined,
          { style: 'font-size:12px;color:var(--tok-text-secondary);line-height:1.5;' },
          this.selectedItem.previewSnippet || t('otzariaVerifyNoPreview')
        )
      );
      body.appendChild(previewCard);
    }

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
