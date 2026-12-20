import { ModalController } from './ModalController';
import { i18n, t, tf } from '../i18n';
import { friendlyErrorText } from '../utils/friendlyErrors';
import { el, button, iconButton, selectField, switchRow } from '../ui';
import {
  TocConfigPayload,
  TocEntryPayload,
  TocLayoutMode,
  TokHostBridge,
} from '../platform/hostBridge';

export interface TocModalCallbacks {
  getDocumentJson: () => unknown;
  getHostBridge: () => TokHostBridge | undefined;
  onApplyDocument: (updatedDoc: unknown) => void;
  onNotify?: (message: string, kind?: 'info' | 'success' | 'error') => void;
}

export class TocModal {
  public element: HTMLElement;
  private modal: ModalController;
  private callbacks: TocModalCallbacks;
  private isVisible = false;
  private isLoading = false;

  private config: TocConfigPayload = {
    title: t('tocDefaultTitle'),
    mode: 'LineByLine',
    max_level: 3,
    use_gematria_pages: true,
    dot_leader_char: '.',
    inline_separator: ' ◆ ',
    level_indent_pt: 14,
    font_family: 'Frank Ruhl Libre',
    font_size_pt: 11.5,
    line_height_pt: 16,
  };

  private entries: TocEntryPayload[] = [];
  private statusText = '';

  constructor(callbacks: TocModalCallbacks) {
    this.callbacks = callbacks;
    this.element = el('div', 'tok-overlay tok-toc-overlay');
    this.modal = new ModalController(this.element, () => this.hide(), { closeOnBackdrop: true });
  }

  public show(): void {
    this.isVisible = true;
    this.element.dir = i18n.getDirection();
    this.render();
    this.element.classList.add('tok-open');
    this.modal.opened();
    void this.refreshPreview();
  }

  public hide(): void {
    if (!this.isVisible) return;
    this.isVisible = false;
    this.element.classList.remove('tok-open');
    this.modal.closed();
  }

  private async refreshPreview(): Promise<void> {
    const bridge = this.callbacks.getHostBridge();
    if (!bridge?.generateToc) {
      this.statusText = t('tocDesktopOnly');
      this.render();
      return;
    }
    this.isLoading = true;
    this.statusText = t('tocComputing');
    this.render();
    try {
      const docJson = this.callbacks.getDocumentJson();
      const res = await bridge.generateToc(docJson, this.config);
      this.entries = Array.isArray(res?.entries) ? res.entries : [];
      this.statusText = this.entries.length
        ? tf('tocFoundCount', { n: this.entries.length })
        : t('tocNoHeadings');
    } catch (err) {
      this.statusText = tf('tocComputeError', { error: friendlyErrorText(err) });
    } finally {
      this.isLoading = false;
      if (this.isVisible) this.render();
    }
  }

  private async applyToDocument(): Promise<void> {
    const bridge = this.callbacks.getHostBridge();
    if (!bridge?.insertTocSection) {
      this.callbacks.onNotify?.(t('tocInsertDesktopOnly'), 'error');
      return;
    }
    this.isLoading = true;
    this.render();
    try {
      const docJson = this.callbacks.getDocumentJson();
      const res = await bridge.insertTocSection(docJson, this.config, 0);
      if (res?.document) {
        this.callbacks.onApplyDocument(res.document);
        this.callbacks.onNotify?.(
          tf('tocInsertedToast', { n: res.entries?.length ?? 0 }),
          'success'
        );
        this.hide();
      }
    } catch (err) {
      this.statusText = tf('tocInsertError', { error: friendlyErrorText(err) });
    } finally {
      this.isLoading = false;
      if (this.isVisible) this.render();
    }
  }

  private render(): void {
    const focusKey = this.modal.captureFocus();
    this.element.innerHTML = '';

    const dialog = el('div', 'tok-dialog tok-modal-card', {
      style: 'max-width:660px;width:92%;margin:auto;',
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
        t('tocModalTitle')
      )
    );
    head.appendChild(iconButton('close', t('close'), () => this.hide(), { size: 16 }));
    dialog.appendChild(head);

    const body = el('div', 'tok-modal-form', {
      dir: i18n.getDirection(),
      style: 'padding:16px 20px;display:flex;flex-direction:column;gap:12px;max-height:76vh;overflow:auto;',
    });

    const rowTitle = el('div', 'tok-field');
    rowTitle.appendChild(el('label', 'tok-field-label', undefined, t('tocFieldTitle')));
    const titleInput = el('input', 'tok-input', {
      type: 'text',
      value: this.config.title,
      'data-focus-key': 'toc-title',
    }) as HTMLInputElement;
    titleInput.oninput = () => {
      this.config.title = titleInput.value;
    };
    rowTitle.appendChild(titleInput);
    body.appendChild(rowTitle);

    const grid = el('div', 'tok-two-col-grid');

    const modeField = selectField(
      t('tocModeLabel'),
      [
        { value: 'LineByLine', label: t('tocModeLineByLine') },
        { value: 'InlineRunIn', label: t('tocModeInline') },
      ],
      this.config.mode,
      (v) => {
        this.config.mode = v as TocLayoutMode;
        this.render();
      }
    );
    grid.appendChild(modeField);

    const levelField = selectField(
      t('tocMaxLevelLabel'),
      [
        { value: '1', label: t('tocLevel1') },
        { value: '2', label: t('tocLevel2') },
        { value: '3', label: t('tocLevel3') },
        { value: '4', label: t('tocLevel4') },
      ],
      String(this.config.max_level),
      (v) => {
        this.config.max_level = Number(v) || 3;
        void this.refreshPreview();
      }
    );
    grid.appendChild(levelField);
    body.appendChild(grid);

    const grid2 = el('div', 'tok-two-col-grid');

    if (this.config.mode === 'LineByLine') {
      const dotField = selectField(
        t('tocDotLeaderLabel'),
        [
          { value: '.', label: t('tocLeaderDots') },
          { value: '-', label: t('tocLeaderDashes') },
          { value: ' ', label: t('tocLeaderNone') },
        ],
        this.config.dot_leader_char,
        (v) => {
          this.config.dot_leader_char = v || '.';
          this.render();
        }
      );
      grid2.appendChild(dotField);
    } else {
      const sepField = selectField(
        t('tocInlineSepLabel'),
        [
          { value: ' ◆ ', label: t('tocSepDiamond') },
          { value: ' ❖ ', label: t('tocSepOrnament') },
          { value: ' • ', label: t('tocSepBullet') },
          { value: ' | ', label: t('tocSepPipe') },
        ],
        this.config.inline_separator,
        (v) => {
          this.config.inline_separator = v;
          this.render();
        }
      );
      grid2.appendChild(sepField);
    }

    const sizeRow = el('div', 'tok-field');
    sizeRow.appendChild(el('label', 'tok-field-label', undefined, t('tocFontSizeLabel')));
    const sizeInput = el('input', 'tok-input', {
      type: 'number',
      min: '8',
      max: '24',
      step: '0.5',
      value: String(this.config.font_size_pt),
    }) as HTMLInputElement;
    sizeInput.oninput = () => {
      const val = parseFloat(sizeInput.value);
      if (Number.isFinite(val) && val >= 8) {
        this.config.font_size_pt = val;
        this.config.line_height_pt = Math.round(val * 1.4 * 10) / 10;
      }
    };
    sizeRow.appendChild(sizeInput);
    grid2.appendChild(sizeRow);
    body.appendChild(grid2);

    body.appendChild(
      switchRow(
        t('torahIndexUseGematria'),
        this.config.use_gematria_pages,
        (checked) => {
          this.config.use_gematria_pages = checked;
          this.render();
        }
      )
    );

    const previewHeader = el('div', undefined, {
      style: 'display:flex;align-items:center;justify-content:space-between;margin-top:4px;',
    });
    previewHeader.appendChild(
      el(
        'span',
        undefined,
        { style: 'font-size:12px;color:var(--tok-text-muted);' },
        this.statusText
      )
    );
    previewHeader.appendChild(
      button(t(this.isLoading ? 'tocComputingShort' : 'tocRefreshPreview'), {
        className: 'tok-btn',
        attrs: { disabled: this.isLoading },
        onClick: () => void this.refreshPreview(),
      })
    );
    body.appendChild(previewHeader);

    const previewBox = el('div', undefined, {
      style:
        'border:1px solid var(--tok-border-subtle);border-radius:8px;padding:12px;max-height:220px;overflow:auto;background:var(--tok-bg-surface-2);font-family:var(--tok-font-hebrew-body);font-size:13px;',
    });

    if (this.entries.length === 0) {
      previewBox.appendChild(
        el(
          'div',
          undefined,
          { style: 'color:var(--tok-text-muted);text-align:center;padding:16px 0;' },
          t('tocEmptyPreview')
        )
      );
    } else if (this.config.mode === 'LineByLine') {
      for (const entry of this.entries) {
        const pageStr = this.config.use_gematria_pages
          ? entry.page_gematria
          : String(entry.page_number);
        const row = el('div', undefined, {
          style: `display:flex;align-items:baseline;gap:6px;padding:2px 0;padding-inline-start:${Math.max(0, entry.level - 1) * 14}px;`,
        });
        row.appendChild(el('span', undefined, undefined, entry.title));
        const leaderChar = this.config.dot_leader_char.trim() || ' ';
        row.appendChild(
          el('span', undefined, {
            style:
              leaderChar === ' '
                ? 'flex:1;'
                : 'flex:1;border-bottom:1px dotted var(--tok-border-strong);margin:0 4px;',
          })
        );
        row.appendChild(el('span', undefined, { style: 'font-weight:600;' }, pageStr));
        previewBox.appendChild(row);
      }
    } else {
      const joined = this.entries
        .map((entry) => {
          const pageStr = this.config.use_gematria_pages
            ? entry.page_gematria
            : String(entry.page_number);
          return `${entry.title} (${pageStr})`;
        })
        .join(this.config.inline_separator);
      previewBox.appendChild(el('div', undefined, { style: 'line-height:1.6;text-align:justify;' }, joined));
    }

    body.appendChild(previewBox);
    dialog.appendChild(body);

    const footer = el('div', 'tok-modal-footer', {
      style:
        'display:flex;justify-content:flex-end;gap:8px;padding:12px 20px;border-top:1px solid var(--tok-border-subtle);',
    });
    footer.appendChild(button(t('cancel'), { className: 'tok-btn', onClick: () => this.hide() }));
    footer.appendChild(
      button(t('tocInsertBtn'), {
        className: 'tok-btn tok-btn-primary',
        attrs: { disabled: this.isLoading || this.entries.length === 0 },
        onClick: () => void this.applyToDocument(),
      })
    );
    dialog.appendChild(footer);

    this.element.appendChild(dialog);
    this.modal.afterRender(focusKey);
  }
}
