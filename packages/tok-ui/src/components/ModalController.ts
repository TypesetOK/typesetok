/**
 * Shared keyboard/focus behavior for the full-screen modals (Welcome, Settings, About):
 *  - role="dialog" + aria-modal, labelled by the element carrying `data-modal-title`
 *  - Escape closes; clicking the dimmed backdrop closes (optional)
 *  - Tab / Shift+Tab cycle inside the dialog instead of escaping to the workbench behind it
 *  - focus moves into the dialog on open and returns to the previously focused control on close
 *  - re-renders keep focus on the "same" control via `data-focus-key`
 *    (the modals rebuild their DOM on every tab switch, which used to drop focus to <body>)
 */
const FOCUSABLE =
  'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

let titleSeq = 0;
const openModalStack: ModalController[] = [];

interface ScrollSnapshot {
  key: string;
  top: number;
  left: number;
}

export class ModalController {
  private previousFocus: HTMLElement | null = null;
  private open = false;
  private pendingScrolls: ScrollSnapshot[] = [];
  private pendingSelection: { key: string; start: number | null; end: number | null } | null = null;

  constructor(
    private readonly overlay: HTMLElement,
    private readonly requestClose: () => void,
    options: { closeOnBackdrop?: boolean; docked?: boolean } = {}
  ) {
    overlay.setAttribute('role', 'dialog');
    overlay.setAttribute('aria-modal', options.docked ? 'false' : 'true');
    if (options.docked) {
      overlay.classList.add('tok-docked-overlay');
    }

    // Listen on the document: after a re-render the focused node may be gone and
    // events would then originate from <body>, outside the overlay.
    document.addEventListener('keydown', (e) => {
      if (!this.open || e.defaultPrevented) return;
      if (openModalStack[openModalStack.length - 1] !== this) return;
      if (typeof document !== 'undefined' && document.querySelector('.tok-confirm-overlay, .tok-context-menu')) return;
      if (e.key === 'Escape') {
        e.preventDefault();
        this.requestClose();
      } else if (e.key === 'Tab') {
        this.cycleFocus(e);
      }
    });

    if (options.closeOnBackdrop) {
      overlay.addEventListener('mousedown', (e) => {
        if (e.target === overlay) this.requestClose();
      });
    }
  }

  public isOpen(): boolean {
    return this.open;
  }

  /** Call when the modal becomes visible (after its first render). */
  public opened(): void {
    if (!this.open) {
      const active = document.activeElement;
      this.previousFocus = active instanceof HTMLElement && active !== document.body ? active : null;
    }
    this.open = true;
    const existingIdx = openModalStack.indexOf(this);
    if (existingIdx !== -1) openModalStack.splice(existingIdx, 1);
    openModalStack.push(this);
    if (!this.overlay.contains(document.activeElement)) this.focusFirst();
  }

  /** Call when the modal is hidden. */
  public closed(): void {
    if (!this.open) return;
    this.open = false;
    const existingIdx = openModalStack.indexOf(this);
    if (existingIdx !== -1) openModalStack.splice(existingIdx, 1);
    const prev = this.previousFocus;
    this.previousFocus = null;
    if (prev && prev.isConnected) prev.focus();
  }

  private scrollCandidates(): HTMLElement[] {
    if (typeof this.overlay.querySelectorAll !== 'function') return [];
    const nodes = this.overlay.querySelectorAll<HTMLElement>(
      '[data-scroll-key], .tok-settings-scroll, .tok-modal-body, .tok-modal-form, .tok-proof-col, .tok-guide-content, .tok-guide-nav, .tok-dialog-body, .tok-export-form, .tok-export-side'
    );
    return Array.from(nodes);
  }

  private scrollKey(node: HTMLElement, idx: number): string {
    return node.dataset?.scrollKey || `${node.className || node.tagName}#${idx}`;
  }

  private focusWithNoScroll(el: HTMLElement): void {
    try {
      el.focus({ preventScroll: true });
    } catch {
      el.focus();
    }
  }

  /** Returns the focus key of the focused control inside the dialog (call before re-rendering). */
  public captureFocus(): string | null {
    this.pendingScrolls = [];
    this.pendingSelection = null;
    const scrollables = this.scrollCandidates();
    for (let i = 0; i < scrollables.length; i++) {
      const node = scrollables[i];
      const top = Number(node.scrollTop) || 0;
      const left = Number(node.scrollLeft) || 0;
      if (top !== 0 || left !== 0) {
        this.pendingScrolls.push({ key: this.scrollKey(node, i), top, left });
      }
    }
    const active = document.activeElement as HTMLElement | null;
    if (!active || !this.overlay.contains(active)) return null;
    const key = active.dataset?.focusKey ?? null;
    if (key && (active.tagName === 'INPUT' || active.tagName === 'TEXTAREA')) {
      const input = active as HTMLInputElement | HTMLTextAreaElement;
      try {
        if (typeof input.selectionStart === 'number' || typeof input.selectionEnd === 'number') {
          this.pendingSelection = { key, start: input.selectionStart, end: input.selectionEnd };
        }
      } catch {
        // number/date inputs do not expose selection range
      }
    }
    return key;
  }

  /** Re-applies aria-labelledby and restores scroll position and focus after a re-render. */
  public afterRender(focusKey: string | null): void {
    const title = this.overlay.querySelector<HTMLElement>('[data-modal-title]');
    if (title) {
      if (!title.id) title.id = `tok-modal-title-${++titleSeq}`;
      this.overlay.setAttribute('aria-labelledby', title.id);
    }
    const scrolls = this.pendingScrolls;
    const sel = this.pendingSelection;
    this.pendingScrolls = [];
    this.pendingSelection = null;

    if (scrolls.length > 0) {
      const scrollables = this.scrollCandidates();
      const byKey = new Map<string, HTMLElement>();
      for (let i = 0; i < scrollables.length; i++) {
        byKey.set(this.scrollKey(scrollables[i], i), scrollables[i]);
      }
      for (const s of scrolls) {
        const node = byKey.get(s.key);
        if (node) {
          node.scrollTop = s.top;
          node.scrollLeft = s.left;
        }
      }
    }

    if (!this.open) return;
    const target = focusKey
      ? this.overlay.querySelector<HTMLElement>(`[data-focus-key="${CSS.escape(focusKey)}"]`)
      : null;
    if (target) {
      this.focusWithNoScroll(target);
      if (sel && sel.key === focusKey && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')) {
        const input = target as HTMLInputElement | HTMLTextAreaElement;
        try {
          if (sel.start !== null && sel.end !== null && typeof input.setSelectionRange === 'function') {
            input.setSelectionRange(sel.start, sel.end);
          }
        } catch {
          // ignore unsupported input types
        }
      }
    } else if (!this.overlay.contains(document.activeElement)) {
      this.focusFirst();
    }
  }

  private focusables(): HTMLElement[] {
    const items = this.overlay.querySelectorAll<HTMLElement>(FOCUSABLE);
    const out: HTMLElement[] = [];
    for (let i = 0; i < items.length; i++) {
      const node = items[i];
      if (node === document.activeElement) {
        out.push(node);
        continue;
      }
      if (typeof node.checkVisibility === 'function') {
        if (node.checkVisibility({ checkVisibilityCSS: true })) out.push(node);
      } else if (node.offsetParent !== null) {
        out.push(node);
      }
    }
    return out;
  }

  private focusFirst(): void {
    const preferred = this.overlay.querySelector<HTMLElement>('[data-autofocus]');
    if (preferred) {
      preferred.focus();
      return;
    }
    // Start on the dialog title: screen readers announce it and Tab moves to the
    // first control, without drawing a focus ring on a button the user didn't pick.
    const title = this.overlay.querySelector<HTMLElement>('[data-modal-title]');
    if (title) {
      title.tabIndex = -1;
      title.focus();
      return;
    }
    this.focusables()[0]?.focus();
  }

  private cycleFocus(e: KeyboardEvent): void {
    const items = this.focusables();
    if (items.length === 0) {
      e.preventDefault();
      return;
    }
    const idx = items.indexOf(document.activeElement as HTMLElement);
    const next = e.shiftKey
      ? (idx <= 0 ? items.length - 1 : idx - 1)
      : (idx < 0 || idx === items.length - 1 ? 0 : idx + 1);
    e.preventDefault();
    items[next].focus();
  }
}
