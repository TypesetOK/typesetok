import { ModalController } from './ModalController';
import { i18n, t, tf } from '../i18n';
import { friendlyErrorText } from '../utils/friendlyErrors';
import { el, button, iconButton, selectField } from '../ui';
import { OcrDocumentResultPayload, TokHostBridge } from '../platform/hostBridge';

export interface OcrImportModalCallbacks {
  getHostBridge: () => TokHostBridge | undefined;
  onInsertRecognizedText: (paragraphs: string[]) => void;
  onNotify?: (message: string, kind?: 'info' | 'success' | 'error') => void;
}

export class OcrImportModal {
  public element: HTMLElement;
  private modal: ModalController;
  private callbacks: OcrImportModalCallbacks;
  private isVisible = false;
  private isLoading = false;

  private filePath = '';
  private langMode: 'hebrew_and_aramaic' | 'hebrew_only' | 'hebrew_rashi_script' | 'hebrew_and_english' =
    'hebrew_and_aramaic';
  private result: OcrDocumentResultPayload | null = null;
  private editedText = '';
  private statusText = '';

  constructor(callbacks: OcrImportModalCallbacks) {
    this.callbacks = callbacks;
    this.element = el('div', 'tok-overlay tok-ocr-overlay');
    this.modal = new ModalController(this.element, () => this.hide(), { closeOnBackdrop: true });
  }

  public show(): void {
    this.isVisible = true;
    this.element.dir = i18n.getDirection();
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

  private async pickAndRunOcr(): Promise<void> {
    const bridge = this.callbacks.getHostBridge();
    if (!bridge?.showImportDialog || !bridge?.runOfflineOcr) {
      this.statusText = t('ocrDesktopOnly');
      this.render();
      return;
    }
    const picked = await bridge.showImportDialog({
      filters: [{ name: 'Scanned Image / PDF', extensions: ['png', 'jpg', 'jpeg', 'tif', 'tiff', 'bmp', 'pdf'] }],
    });
    if (!picked) return;

    this.filePath = picked;
    this.isLoading = true;
    this.statusText = t('ocrProcessing');
    this.render();
    try {
      this.result = await bridge.runOfflineOcr(picked, this.langMode);
      const combined = this.result.pages.map((p) => p.fullText).filter(Boolean).join('\n\n');
      this.editedText = combined;
      const warnings = this.result.pages.flatMap((p) => p.warnings);
      this.statusText = warnings.length
        ? warnings[0]
        : tf('ocrResultSummary', { chars: this.result.totalCharacters, engine: this.result.engineUsed });
    } catch (err) {
      this.statusText = tf('ocrErrorPrefix', { error: friendlyErrorText(err) });
    } finally {
      this.isLoading = false;
      if (this.isVisible) this.render();
    }
  }

  private render(): void {
    const focusKey = this.modal.captureFocus();
    this.element.innerHTML = '';

    const dialog = el('div', 'tok-dialog tok-modal-card', {
      style: 'max-width:680px;width:92%;margin:auto;',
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
        t('ocrTitle')
      )
    );
    head.appendChild(iconButton('close', t('close'), () => this.hide(), { size: 16 }));
    dialog.appendChild(head);

    const body = el('div', 'tok-modal-form', {
      dir: i18n.getDirection(),
      style: 'padding:16px 20px;display:flex;flex-direction:column;gap:12px;max-height:76vh;overflow:auto;',
    });

    body.appendChild(
      selectField(
        t('ocrLangLabel'),
        [
          { value: 'hebrew_and_aramaic', label: t('ocrLangHeArc') },
          { value: 'hebrew_only', label: t('ocrLangHeOnly') },
          { value: 'hebrew_rashi_script', label: t('ocrLangRashi') },
          { value: 'hebrew_and_english', label: t('ocrLangHeEn') },
        ],
        this.langMode,
        (v) => {
          this.langMode = v as typeof this.langMode;
        }
      )
    );

    const pickRow = el('div', undefined, { style: 'display:flex;gap:8px;align-items:center;' });
    pickRow.appendChild(
      button(t(this.isLoading ? 'ocrRunningBtn' : 'ocrSelectFile'), {
        className: 'tok-btn',
        attrs: { disabled: this.isLoading },
        onClick: () => void this.pickAndRunOcr(),
      })
    );
    if (this.filePath) {
      pickRow.appendChild(
        el(
          'span',
          undefined,
          { style: 'font-size:12px;color:var(--tok-text-muted);overflow:hidden;text-overflow:ellipsis;' },
          this.filePath.split(/[\\/]/).pop() || this.filePath
        )
      );
    }
    body.appendChild(pickRow);

    if (this.statusText) {
      body.appendChild(
        el('div', undefined, { style: 'font-size:12px;color:var(--tok-text-muted);' }, this.statusText)
      );
    }

    const textArea = el('textarea', 'tok-input', {
      rows: '10',
      placeholder: t('ocrOutputPlaceholder'),
      style: 'width:100%;font-family:var(--tok-font-hebrew-body);font-size:14px;line-height:1.6;',
    }) as HTMLTextAreaElement;
    textArea.value = this.editedText;
    textArea.oninput = () => {
      this.editedText = textArea.value;
    };
    body.appendChild(textArea);

    dialog.appendChild(body);

    const footer = el('div', 'tok-modal-footer', {
      style:
        'display:flex;justify-content:flex-end;gap:8px;padding:12px 20px;border-top:1px solid var(--tok-border-subtle);',
    });
    footer.appendChild(button(t('cancel'), { className: 'tok-btn', onClick: () => this.hide() }));
    footer.appendChild(
      button(t('ocrInsertBtn'), {
        className: 'tok-btn tok-btn-primary',
        attrs: { disabled: !this.editedText.trim() },
        onClick: () => {
          const paras = this.editedText
            .split(/\n{2,}|\r?\n/)
            .map((s) => s.trim())
            .filter(Boolean);
          if (paras.length > 0) {
            this.callbacks.onInsertRecognizedText(paras);
            this.callbacks.onNotify?.(tf('ocrInsertedToast', { n: paras.length }), 'success');
            this.hide();
          }
        },
      })
    );
    dialog.appendChild(footer);

    this.element.appendChild(dialog);
    this.modal.afterRender(focusKey);
  }
}
