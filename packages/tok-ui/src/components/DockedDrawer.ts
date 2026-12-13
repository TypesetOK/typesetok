import { el, iconButton } from '../ui';
import { i18n } from '../i18n';

export interface DockedDrawerOptions {
  id: string;
  title: string;
  widthPx?: number;
  onClose?: () => void;
}

/**
 * Non-blocking docked side drawer that sits alongside `SpreadCanvas` so users can
 * inspect live layout changes on the page while editing styles, master pages,
 * preflight issues, text cleanup, or table of contents.
 */
export class DockedDrawer {
  public readonly element: HTMLElement;
  public readonly body: HTMLElement;
  private titleEl: HTMLElement;
  private isOpen = false;
  private onClose?: () => void;
  private previousFocus: HTMLElement | null = null;
  private escHandler: (e: KeyboardEvent) => void;

  constructor(options: DockedDrawerOptions) {
    this.onClose = options.onClose;
    const width = options.widthPx ?? 380;

    this.element = el('aside', 'tok-docked-drawer', {
      id: `tok-drawer-${options.id}`,
      'aria-label': options.title,
      style: [
        'display:none',
        `width:${width}px`,
        'max-width:44vw',
        'height:100%',
        'flex:none',
        'flex-direction:column',
        'background:var(--tok-bg-surface-1, #ffffff)',
        'border-inline-start:1px solid var(--tok-border-subtle, #e2e8f0)',
        'box-shadow:-4px 0 18px rgba(15, 23, 42, 0.08)',
        'z-index:25',
        'overflow:hidden',
      ].join(';'),
    });

    const header = el('div', 'tok-drawer-header', {
      style: [
        'display:flex',
        'align-items:center',
        'justify-content:space-between',
        'padding:12px 16px',
        'border-bottom:1px solid var(--tok-border-subtle, #e2e8f0)',
        'flex:none',
      ].join(';'),
    });
    this.titleEl = el(
      'h3',
      'tok-drawer-title',
      { style: 'margin:0;font-size:14px;font-weight:700;color:var(--tok-text-primary);' },
      options.title
    );
    header.appendChild(this.titleEl);
    header.appendChild(
      iconButton('close', i18n.getLanguage() === 'en' ? 'Close' : 'סגור', () => this.hide(), {
        size: 15,
      })
    );

    this.body = el('div', 'tok-drawer-body', {
      style: 'flex:1;min-height:0;overflow-y:auto;padding:14px 16px;display:flex;flex-direction:column;gap:12px;',
    });

    this.element.appendChild(header);
    this.element.appendChild(this.body);

    this.escHandler = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && this.isOpen) {
        this.hide();
      }
    };
  }

  public setTitle(title: string): void {
    this.titleEl.textContent = title;
    this.element.setAttribute('aria-label', title);
  }

  public open(): void {
    if (this.isOpen) return;
    this.previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    this.isOpen = true;
    this.element.dir = i18n.getDirection();
    this.element.style.display = 'flex';
    this.element.classList.add('tok-drawer-open');
    document.addEventListener('keydown', this.escHandler);
  }

  public hide(): void {
    if (!this.isOpen) return;
    this.isOpen = false;
    this.element.style.display = 'none';
    this.element.classList.remove('tok-drawer-open');
    document.removeEventListener('keydown', this.escHandler);
    if (this.previousFocus && document.contains(this.previousFocus)) {
      this.previousFocus.focus();
    }
    this.previousFocus = null;
    this.onClose?.();
  }

  public isVisible(): boolean {
    return this.isOpen;
  }
}
