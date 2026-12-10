import { ModalController } from './ModalController';
import { el, button, iconButton, switchRow } from '../ui';
import {
  FormattedIndexItemPayload,
  IndexAppendixConfigPayload,
  IndexAppendixReportPayload,
  TokHostBridge,
} from '../platform/hostBridge';

export interface TorahIndexModalCallbacks {
  getDocumentJson: () => unknown;
  getHostBridge: () => TokHostBridge | undefined;
  onApplyDocument: (updatedDoc: unknown) => void;
  onNotify?: (message: string, kind?: 'info' | 'success' | 'error') => void;
}

export class TorahIndexModal {
  public element: HTMLElement;
  private modal: ModalController;
  private callbacks: TorahIndexModalCallbacks;
  private isVisible = false;
  private isLoading = false;
  private activeTab: 'sources' | 'persons' | 'topics' = 'sources';

  private config: IndexAppendixConfigPayload = {
    include_sources: true,
    include_persons: true,
    include_topics: true,
    use_gematria_pages: true,
    appendix_title: 'מפתחות',
    topic_keywords: [],
    extra_persons: [],
  };

  private keywordsInput = '';
  private personsInput = '';
  private report: IndexAppendixReportPayload | null = null;
  private statusText = '';

  constructor(callbacks: TorahIndexModalCallbacks) {
    this.callbacks = callbacks;
    this.element = el('div', 'tok-overlay tok-torah-index-overlay');
    this.modal = new ModalController(this.element, () => this.hide(), { closeOnBackdrop: true });
  }

  public show(): void {
    this.isVisible = true;
    this.element.dir = 'rtl';
    this.render();
    this.element.classList.add('tok-open');
    this.modal.opened();
    void this.refreshReport();
  }

  public hide(): void {
    if (!this.isVisible) return;
    this.isVisible = false;
    this.element.classList.remove('tok-open');
    this.modal.closed();
  }

  private syncListsFromInputs(): void {
    this.config.topic_keywords = this.keywordsInput
      .split(/[,;\n]/)
      .map((s) => s.trim())
      .filter(Boolean);
    this.config.extra_persons = this.personsInput
      .split(/[,;\n]/)
      .map((s) => s.trim())
      .filter(Boolean);
  }

  private async refreshReport(): Promise<void> {
    const bridge = this.callbacks.getHostBridge();
    if (!bridge?.generateIndexes) {
      this.statusText = 'מנוע המפתחות זמין במצב שולחן עבודה';
      this.render();
      return;
    }
    this.syncListsFromInputs();
    this.isLoading = true;
    this.statusText = 'סורק מקורות, אישים ועניינים...';
    this.render();
    try {
      const docJson = this.callbacks.getDocumentJson();
      this.report = await bridge.generateIndexes(docJson, this.config);
      const total =
        (this.report.formatted_sources?.length ?? 0) +
        (this.report.formatted_persons?.length ?? 0) +
        (this.report.formatted_topics?.length ?? 0);
      this.statusText = `נמצאו ${total} ערכים (${this.report.formatted_sources.length} מקורות, ${this.report.formatted_persons.length} אישים, ${this.report.formatted_topics.length} עניינים)`;
    } catch (err) {
      this.statusText = `שגיאה בסריקת מפתחות: ${String(err)}`;
    } finally {
      this.isLoading = false;
      if (this.isVisible) this.render();
    }
  }

  private async applyAppendix(): Promise<void> {
    const bridge = this.callbacks.getHostBridge();
    if (!bridge?.insertIndexAppendix) {
      this.callbacks.onNotify?.('הטמעת נספח מפתחות זמינה במצב שולחן עבודה', 'error');
      return;
    }
    this.syncListsFromInputs();
    this.isLoading = true;
    this.render();
    try {
      const docJson = this.callbacks.getDocumentJson();
      const res = await bridge.insertIndexAppendix(docJson, this.config);
      if (res?.document) {
        this.callbacks.onApplyDocument(res.document);
        this.callbacks.onNotify?.('נספח המפתחות נוסף לסוף הספר', 'success');
        this.hide();
      }
    } catch (err) {
      this.statusText = `שגיאה בהפקת נספח המפתחות: ${String(err)}`;
    } finally {
      this.isLoading = false;
      if (this.isVisible) this.render();
    }
  }

  private renderItems(items: FormattedIndexItemPayload[]): HTMLElement {
    const list = el('div', undefined, {
      style:
        'border:1px solid var(--tok-border-subtle);border-radius:8px;padding:10px 12px;max-height:220px;overflow:auto;background:var(--tok-bg-surface-2);',
    });
    if (!items.length) {
      list.appendChild(
        el(
          'div',
          undefined,
          { style: 'color:var(--tok-text-muted);text-align:center;padding:16px 0;font-size:13px;' },
          'לא נמצאו ערכים בקטגוריה זו'
        )
      );
      return list;
    }
    let lastGroup = '';
    for (const item of items) {
      if (item.group && item.group !== lastGroup) {
        lastGroup = item.group;
        list.appendChild(
          el(
            'div',
            undefined,
            {
              style:
                'font-weight:700;font-size:12px;color:var(--tok-accent-primary);margin:6px 0 3px 0;border-bottom:1px solid var(--tok-border-subtle);padding-bottom:2px;',
            },
            lastGroup
          )
        );
      }
      const row = el('div', undefined, {
        style: 'display:flex;justify-content:space-between;gap:12px;font-size:13px;padding:2px 0;',
      });
      row.appendChild(el('span', undefined, undefined, item.label));
      row.appendChild(
        el('span', undefined, { style: 'color:var(--tok-text-muted);font-weight:600;' }, item.pages_display)
      );
      list.appendChild(row);
    }
    return list;
  }

  private render(): void {
    const focusKey = this.modal.captureFocus();
    this.element.innerHTML = '';

    const dialog = el('div', 'tok-dialog tok-modal-card', {
      style: 'max-width:720px;width:92%;margin:auto;',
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
        'מפתחות אוטומטיים (מקורות, אישים, עניינים)'
      )
    );
    head.appendChild(iconButton('close', 'סגור', () => this.hide(), { size: 16 }));
    dialog.appendChild(head);

    const body = el('div', 'tok-modal-form', {
      dir: 'rtl',
      style: 'padding:16px 20px;display:flex;flex-direction:column;gap:12px;max-height:76vh;overflow:auto;',
    });

    const titleField = el('div', 'tok-field');
    titleField.appendChild(el('label', 'tok-field-label', undefined, 'כותרת נספח המפתחות'));
    const titleIn = el('input', 'tok-input', {
      type: 'text',
      value: this.config.appendix_title,
    }) as HTMLInputElement;
    titleIn.oninput = () => {
      this.config.appendix_title = titleIn.value;
    };
    titleField.appendChild(titleIn);
    body.appendChild(titleField);

    const toggles = el('div', undefined, {
      style: 'display:grid;grid-template-columns:1fr 1fr;gap:8px;',
    });
    toggles.appendChild(
      switchRow('מפתח מקורות (תנ"ך, ש"ס, רמב"ם, שו"ע)', this.config.include_sources, (v) => {
        this.config.include_sources = v;
      })
    );
    toggles.appendChild(
      switchRow('מפתח אישים ומפרשים', this.config.include_persons, (v) => {
        this.config.include_persons = v;
      })
    );
    toggles.appendChild(
      switchRow('מפתח עניינים ([[מפתח:...]] ומילות מפתח)', this.config.include_topics, (v) => {
        this.config.include_topics = v;
      })
    );
    toggles.appendChild(
      switchRow('מספרי עמודים בגימטריא', this.config.use_gematria_pages, (v) => {
        this.config.use_gematria_pages = v;
        void this.refreshReport();
      })
    );
    body.appendChild(toggles);

    const customGrid = el('div', undefined, {
      style: 'display:grid;grid-template-columns:1fr 1fr;gap:10px;',
    });

    const kwField = el('div', 'tok-field');
    kwField.appendChild(el('label', 'tok-field-label', undefined, 'מילות מפתח לעניינים (מופרד בפסיק)'));
    const kwInput = el('input', 'tok-input', {
      type: 'text',
      value: this.keywordsInput,
      placeholder: 'לדוגמה: תפילה, ברכות, שבת',
    }) as HTMLInputElement;
    kwInput.oninput = () => {
      this.keywordsInput = kwInput.value;
    };
    kwField.appendChild(kwInput);
    customGrid.appendChild(kwField);

    const perField = el('div', 'tok-field');
    perField.appendChild(el('label', 'tok-field-label', undefined, 'שמות אישים נוספים (מופרד בפסיק)'));
    const perInput = el('input', 'tok-input', {
      type: 'text',
      value: this.personsInput,
      placeholder: 'לדוגמה: הרב שך, הרב עובדיה',
    }) as HTMLInputElement;
    perInput.oninput = () => {
      this.personsInput = perInput.value;
    };
    perField.appendChild(perInput);
    customGrid.appendChild(perField);
    body.appendChild(customGrid);

    const bar = el('div', undefined, {
      style: 'display:flex;align-items:center;justify-content:space-between;gap:8px;',
    });
    const tabs = el('div', 'tok-seg tok-seg-compact');
    const mkTab = (id: 'sources' | 'persons' | 'topics', label: string) => {
      const b = el(
        'button',
        'tok-seg-btn',
        { type: 'button', 'aria-pressed': String(this.activeTab === id) },
        label
      );
      b.onclick = () => {
        this.activeTab = id;
        this.render();
      };
      return b;
    };
    tabs.appendChild(mkTab('sources', `מקורות (${this.report?.formatted_sources.length ?? 0})`));
    tabs.appendChild(mkTab('persons', `אישים (${this.report?.formatted_persons.length ?? 0})`));
    tabs.appendChild(mkTab('topics', `עניינים (${this.report?.formatted_topics.length ?? 0})`));
    bar.appendChild(tabs);
    bar.appendChild(
      button(this.isLoading ? 'סורק...' : 'סרוק ספר', {
        className: 'tok-btn',
        attrs: { disabled: this.isLoading },
        onClick: () => void this.refreshReport(),
      })
    );
    body.appendChild(bar);

    if (this.statusText) {
      body.appendChild(
        el('div', undefined, { style: 'font-size:12px;color:var(--tok-text-muted);' }, this.statusText)
      );
    }

    const activeItems =
      this.activeTab === 'sources'
        ? this.report?.formatted_sources ?? []
        : this.activeTab === 'persons'
          ? this.report?.formatted_persons ?? []
          : this.report?.formatted_topics ?? [];
    body.appendChild(this.renderItems(activeItems));

    dialog.appendChild(body);

    const footer = el('div', 'tok-modal-footer', {
      style:
        'display:flex;justify-content:flex-end;gap:8px;padding:12px 20px;border-top:1px solid var(--tok-border-subtle);',
    });
    footer.appendChild(button('ביטול', { className: 'tok-btn', onClick: () => this.hide() }));
    footer.appendChild(
      button('הפק נספח מפתחות לסוף הספר', {
        className: 'tok-btn tok-btn-primary',
        attrs: { disabled: this.isLoading },
        onClick: () => void this.applyAppendix(),
      })
    );
    dialog.appendChild(footer);

    this.element.appendChild(dialog);
    this.modal.afterRender(focusKey);
  }
}
