import { ModalController } from './ModalController';
import { el, button, iconButton, icon } from '../ui';
import { i18n } from '../i18n';

export type HyperlinkMode = 'web' | 'internal' | 'otzaria';

export interface InternalTargetOption {
  id: string;
  label: string;
  kind: 'heading' | 'note' | 'paragraph';
  flowId: string;
}

export interface HyperlinkModalCallbacks {
  getPageCount: () => number;
  getInternalTargets: () => InternalTargetOption[];
  onApply: (url: string, displayText?: string) => void;
  onRemove?: () => void;
  onResolveOtzaria?: (query: string) => Promise<string | null>;
}

export interface HyperlinkModalOpenOptions {
  existingUrl?: string;
  selectedText?: string;
  initialMode?: HyperlinkMode;
}

function detectMode(url?: string): HyperlinkMode {
  const v = (url || '').trim().toLowerCase();
  if (v.startsWith('otzaria:')) return 'otzaria';
  if (v.startsWith('#')) return 'internal';
  return 'web';
}

export function normalizeWebUrl(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (/^(https?:\/\/|mailto:)/i.test(trimmed)) return trimmed;
  if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed)) return `mailto:${trimmed}`;
  if (/^[a-z0-9-]+(\.[a-z0-9-]+)+(\/.*)?$/i.test(trimmed)) return `https://${trimmed}`;
  return null;
}

export class HyperlinkModal {
  public element: HTMLElement;
  private modal: ModalController;
  private callbacks: HyperlinkModalCallbacks;
  private isVisible = false;
  private mode: HyperlinkMode = 'web';
  private existingUrl = '';
  private displayText = '';
  private webUrl = '';
  private internalKind: 'page' | 'target' = 'page';
  private targetPage = 1;
  private targetParaId = '';
  private otzariaQuery = '';
  private otzariaUrl = '';
  private errorMsg = '';

  constructor(callbacks: HyperlinkModalCallbacks) {
    this.callbacks = callbacks;
    this.element = el('div', 'tok-overlay tok-hyperlink-overlay');
    this.modal = new ModalController(this.element, () => this.hide(), { closeOnBackdrop: true });
    i18n.onChange(() => {
      this.element.dir = i18n.getDirection();
      if (this.isVisible) this.render();
    });
  }

  public show(opts: HyperlinkModalOpenOptions = {}): void {
    this.existingUrl = (opts.existingUrl || '').trim();
    this.displayText = (opts.selectedText || '').trim();
    this.mode = opts.initialMode || detectMode(this.existingUrl);
    this.errorMsg = '';

    this.webUrl = '';
    this.internalKind = 'page';
    this.targetPage = 1;
    this.targetParaId = '';
    this.otzariaQuery = this.displayText;
    this.otzariaUrl = '';

    if (this.existingUrl) {
      if (this.mode === 'web') {
        this.webUrl = this.existingUrl;
      } else if (this.mode === 'otzaria') {
        this.otzariaUrl = this.existingUrl;
      } else if (this.existingUrl.startsWith('#page=')) {
        this.internalKind = 'page';
        this.targetPage = Math.max(1, parseInt(this.existingUrl.slice(6), 10) || 1);
      } else if (
        this.existingUrl.startsWith('#para=') ||
        this.existingUrl.startsWith('#note-') ||
        this.existingUrl.startsWith('#note-ref-')
      ) {
        this.internalKind = 'target';
        this.targetParaId = this.existingUrl
          .replace(/^#para=/, '')
          .replace(/^#note-ref-/, '')
          .replace(/^#note-/, '');
      }
    }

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

  private render(): void {
    const isHe = i18n.getLanguage() === 'he';
    const focusKey = this.modal.captureFocus();
    this.element.innerHTML = '';

    const card = el('div', 'tok-dialog tok-modal-card', {
      style: 'max-width:480px;width:92%;margin:auto;'
    });

    const head = el('div', 'tok-modal-header', {
      style: 'display:flex;align-items:center;justify-content:space-between;padding:14px 18px;border-bottom:1px solid var(--tok-border-subtle);'
    });
    const titleWrap = el('div', undefined, { style: 'display:flex;align-items:center;gap:8px;' });
    titleWrap.appendChild(icon('link', 16));
    titleWrap.appendChild(
      el('h2', undefined, { 'data-modal-title': 'true', style: 'margin:0;font-size:16px;font-weight:700;' }, isHe ? 'הוספת היפר-קישור' : 'Insert Hyperlink')
    );
    head.appendChild(titleWrap);
    head.appendChild(iconButton('close', isHe ? 'סגירה' : 'Close', () => this.hide(), { size: 16 }));
    card.appendChild(head);

    const body = el('div', 'tok-modal-form', {
      dir: i18n.getDirection(),
      style: 'padding:16px 18px;display:flex;flex-direction:column;gap:12px;'
    });

    // Mode tabs
    const tabs = el('div', 'tok-hyperlink-tabs', {
      role: 'tablist',
      style: 'display:grid;grid-template-columns:repeat(3,1fr);gap:6px;padding:3px;border-radius:var(--tok-radius);background:var(--tok-bg-surface-2);border:1px solid var(--tok-border-subtle);'
    });
    const tabDefs: Array<{ id: HyperlinkMode; label: string; iconName: 'globe' | 'pages' | 'search' }> = [
      { id: 'web', label: isHe ? 'אינטרנט' : 'Web', iconName: 'globe' },
      { id: 'internal', label: isHe ? 'במסמך' : 'In Document', iconName: 'pages' },
      { id: 'otzaria', label: isHe ? 'אוצריא' : 'Otzaria', iconName: 'search' }
    ];
    for (const def of tabDefs) {
      const active = this.mode === def.id;
      const b = el('button', `tok-btn tok-btn-sm${active ? ' tok-btn-primary' : ''}`, {
        type: 'button',
        role: 'tab',
        'aria-selected': String(active),
        style: 'display:flex;align-items:center;justify-content:center;gap:6px;font-weight:600;'
      });
      b.appendChild(icon(def.iconName, 14));
      b.appendChild(document.createTextNode(def.label));
      b.addEventListener('click', () => {
        this.mode = def.id;
        this.errorMsg = '';
        this.render();
      });
      tabs.appendChild(b);
    }
    body.appendChild(tabs);

    // Optional display text
    const textField = el('div', 'tok-field');
    textField.appendChild(el('label', 'tok-field-label', undefined, isHe ? 'טקסט להצגה (אופציונלי)' : 'Display Text (optional)'));
    const textInput = el('input', 'tok-input', {
      type: 'text',
      value: this.displayText,
      placeholder: isHe ? 'יוצג הטקסט הנבחר' : 'Uses selected text'
    }) as HTMLInputElement;
    textInput.addEventListener('input', () => {
      this.displayText = textInput.value;
    });
    textField.appendChild(textInput);
    body.appendChild(textField);

    // Mode-specific fields
    if (this.mode === 'web') {
      const field = el('div', 'tok-field');
      field.appendChild(el('label', 'tok-field-label', undefined, isHe ? 'כתובת אינטרנט או דוא"ל' : 'Web URL or email'));
      const inp = el('input', 'tok-input', {
        type: 'text',
        dir: 'ltr',
        value: this.webUrl,
        placeholder: 'https://example.com or name@example.com'
      }) as HTMLInputElement;
      inp.addEventListener('input', () => {
        this.webUrl = inp.value;
        this.errorMsg = '';
      });
      field.appendChild(inp);
      body.appendChild(field);
    } else if (this.mode === 'internal') {
      const pageCount = Math.max(1, this.callbacks.getPageCount());
      const targets = this.callbacks.getInternalTargets();

      const kindRow = el('div', undefined, { style: 'display:flex;gap:8px;' });
      const mkRadio = (kind: 'page' | 'target', label: string) => {
        const b = el('button', `tok-btn tok-btn-sm${this.internalKind === kind ? ' tok-btn-secondary' : ''}`, {
          type: 'button',
          style: `flex:1;${this.internalKind === kind ? 'border-color:var(--tok-accent-primary);color:var(--tok-accent-primary);font-weight:600;' : ''}`
        }, label);
        b.addEventListener('click', () => {
          this.internalKind = kind;
          this.errorMsg = '';
          this.render();
        });
        return b;
      };
      kindRow.appendChild(mkRadio('page', isHe ? 'קפיצה לעמוד' : 'Jump to Page'));
      kindRow.appendChild(mkRadio('target', isHe ? 'כותרת / פסקה / הערה' : 'Heading / Paragraph / Note'));
      body.appendChild(kindRow);

      if (this.internalKind === 'page') {
        const pField = el('div', 'tok-field');
        pField.appendChild(el('label', 'tok-field-label', undefined, isHe ? `מספר עמוד (1-${pageCount})` : `Page number (1-${pageCount})`));
        const pInp = el('input', 'tok-input', {
          type: 'number',
          min: '1',
          max: String(pageCount),
          value: String(Math.min(Math.max(1, this.targetPage), pageCount))
        }) as HTMLInputElement;
        pInp.addEventListener('input', () => {
          this.targetPage = Math.max(1, Math.min(pageCount, parseInt(pInp.value, 10) || 1));
        });
        pField.appendChild(pInp);
        body.appendChild(pField);
      } else {
        const tField = el('div', 'tok-field');
        tField.appendChild(el('label', 'tok-field-label', undefined, isHe ? 'בחר יעד במסמך' : 'Choose destination'));
        const sel = el('select', 'tok-input') as HTMLSelectElement;
        if (targets.length === 0) {
          sel.appendChild(el('option', undefined, { value: '' }, isHe ? 'אין יעדים זמינים' : 'No targets available'));
        } else {
          if (!this.targetParaId || !targets.some((t) => t.id === this.targetParaId)) {
            this.targetParaId = targets[0].id;
          }
          for (const tgt of targets) {
            const prefix = tgt.kind === 'heading' ? (isHe ? '[כותרת] ' : '[Heading] ')
              : tgt.kind === 'note' ? (isHe ? '[הערה] ' : '[Note] ')
              : '';
            const opt = el('option', undefined, { value: tgt.id }, `${prefix}${tgt.label}`) as HTMLOptionElement;
            opt.selected = tgt.id === this.targetParaId;
            sel.appendChild(opt);
          }
        }
        sel.addEventListener('change', () => {
          this.targetParaId = sel.value;
        });
        tField.appendChild(sel);
        body.appendChild(tField);
      }
    } else {
      const qField = el('div', 'tok-field');
      qField.appendChild(el('label', 'tok-field-label', undefined, isHe ? 'חיפוש הפניה באוצריא' : 'Otzaria reference query'));
      const qRow = el('div', undefined, { style: 'display:flex;gap:6px;' });
      const qInp = el('input', 'tok-input', {
        type: 'text',
        value: this.otzariaQuery,
        placeholder: isHe ? 'לדוגמה: בראשית א א' : 'e.g. Genesis 1:1',
        style: 'flex:1;'
      }) as HTMLInputElement;
      qInp.addEventListener('input', () => {
        this.otzariaQuery = qInp.value;
      });
      qRow.appendChild(qInp);
      if (this.callbacks.onResolveOtzaria) {
        const resolveBtn = button(isHe ? 'אתר' : 'Resolve', {
          className: 'tok-btn tok-btn-secondary tok-btn-sm',
          onClick: async () => {
            if (!this.otzariaQuery.trim()) return;
            try {
              const found = await this.callbacks.onResolveOtzaria!(this.otzariaQuery.trim());
              if (found) {
                this.otzariaUrl = found;
                this.errorMsg = '';
                this.render();
              } else {
                this.errorMsg = isHe ? 'לא נמצאה התאמה באוצריא — ניתן להזין קישור ידנית' : 'No match found in Otzaria';
                this.render();
              }
            } catch (err) {
              this.errorMsg = err instanceof Error ? err.message : String(err);
              this.render();
            }
          }
        });
        qRow.appendChild(resolveBtn);
      }
      qField.appendChild(qRow);
      body.appendChild(qField);

      const uField = el('div', 'tok-field');
      uField.appendChild(el('label', 'tok-field-label', undefined, isHe ? 'קישור אוצריא' : 'Otzaria link'));
      const uInp = el('input', 'tok-input', {
        type: 'text',
        dir: 'ltr',
        value: this.otzariaUrl,
        placeholder: 'otzaria://...'
      }) as HTMLInputElement;
      uInp.addEventListener('input', () => {
        this.otzariaUrl = uInp.value;
        this.errorMsg = '';
      });
      uField.appendChild(uInp);
      body.appendChild(uField);
    }

    if (this.errorMsg) {
      body.appendChild(
        el('div', undefined, {
          role: 'alert',
          style: 'font-size:12px;color:var(--tok-status-error);background:var(--tok-error-soft);padding:6px 10px;border-radius:var(--tok-radius-sm);'
        }, this.errorMsg)
      );
    }

    card.appendChild(body);

    const foot = el('div', 'tok-dialog-foot', {
      style: 'display:flex;align-items:center;justify-content:space-between;gap:8px;padding:12px 18px;border-top:1px solid var(--tok-border-subtle);'
    });
    const leftGroup = el('div', undefined, { style: 'display:flex;gap:8px;' });
    if (this.existingUrl && this.callbacks.onRemove) {
      leftGroup.appendChild(button(isHe ? 'הסרת קישור' : 'Remove Link', {
        className: 'tok-btn tok-btn-sm',
        attrs: { style: 'color:var(--tok-status-error);' },
        onClick: () => {
          this.callbacks.onRemove?.();
          this.hide();
        }
      }));
    }
    foot.appendChild(leftGroup);

    const rightGroup = el('div', undefined, { style: 'display:flex;gap:8px;' });
    rightGroup.appendChild(button(isHe ? 'ביטול' : 'Cancel', {
      className: 'tok-btn tok-btn-sm',
      onClick: () => this.hide()
    }));
    rightGroup.appendChild(button(isHe ? 'אישור' : 'Apply', {
      className: 'tok-btn tok-btn-primary tok-btn-sm',
      onClick: () => this.submit()
    }));
    foot.appendChild(rightGroup);
    card.appendChild(foot);

    this.element.appendChild(card);
    this.modal.afterRender(focusKey);
  }

  private submit(): void {
    const isHe = i18n.getLanguage() === 'he';
    let url: string | null = null;

    if (this.mode === 'web') {
      url = normalizeWebUrl(this.webUrl);
      if (!url) {
        this.errorMsg = isHe ? 'נא להזין כתובת אינטרנט או דוא"ל תקינה' : 'Please enter a valid web URL or email address';
        this.render();
        return;
      }
    } else if (this.mode === 'internal') {
      if (this.internalKind === 'page') {
        url = `#page=${Math.max(1, Math.round(this.targetPage))}`;
      } else {
        if (!this.targetParaId) {
          this.errorMsg = isHe ? 'נא לבחור יעד במסמך' : 'Please choose a destination';
          this.render();
          return;
        }
        url = `#para=${this.targetParaId}`;
      }
    } else {
      const candidate = this.otzariaUrl.trim() || (this.otzariaQuery.trim() ? `otzaria://open/search?q=${encodeURIComponent(this.otzariaQuery.trim())}` : '');
      if (!candidate || !/^otzaria:/i.test(candidate)) {
        this.errorMsg = isHe ? 'נא להזין קישור otzaria:// תקין או מילת חיפוש' : 'Please enter a valid otzaria:// link or query';
        this.render();
        return;
      }
      url = candidate;
    }

    this.callbacks.onApply(url, this.displayText.trim() || undefined);
    this.hide();
  }
}
