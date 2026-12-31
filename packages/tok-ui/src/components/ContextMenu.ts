/**
 * Unified native-desktop custom context menu for TypesetOK.
 * Replaces default WebView/browser right-click menus globally with themed,
 * RTL-aware, keyboard-accessible menus using clean SVG icons.
 */

import { i18n, t } from '../i18n';
import type { IconName } from '../icons';
import { el, icon } from '../ui';

export interface ContextMenuQuickAction {
  id: string;
  icon: IconName;
  label: string;
  active?: boolean;
  disabled?: boolean;
  onSelect: () => void;
}

export type ContextMenuEntry =
  | {
      type?: 'item';
      id: string;
      label: string;
      icon?: IconName;
      shortcut?: string;
      disabled?: boolean;
      danger?: boolean;
      title?: string;
      onSelect?: () => void;
      submenu?: ContextMenuEntry[];
    }
  | {
      type: 'separator';
      id?: string;
    };

export interface ShowContextMenuOptions {
  x: number;
  y: number;
  ariaLabel: string;
  items: ContextMenuEntry[];
  quickActions?: ContextMenuQuickAction[];
  hint?: string;
  onClose?: () => void;
}

type ExternalCloseHandler = () => void;

let activeMenu: HTMLElement | null = null;
let cleanupActiveMenu: (() => void) | null = null;
let activeOnClose: (() => void) | null = null;
let externalClosers = new Set<ExternalCloseHandler>();
let globalGuardCleanup: (() => void) | null = null;

/**
 * Registers a close callback for specialized menus (such as OtzariaContextMenu)
 * so only one context menu is ever visible at a time.
 */
export function registerExternalContextMenuCloser(closer: ExternalCloseHandler): () => void {
  externalClosers.add(closer);
  return () => {
    externalClosers.delete(closer);
  };
}

export function closeContextMenu(): void {
  const onClose = activeOnClose;
  activeOnClose = null;
  cleanupActiveMenu?.();
  cleanupActiveMenu = null;
  activeMenu?.remove();
  activeMenu = null;
  onClose?.();
}

export function closeAllContextMenus(): void {
  closeContextMenu();
  for (const closer of externalClosers) {
    try {
      closer();
    } catch {
      // Ignore secondary menu close errors
    }
  }
}

export function isContextMenuOpen(): boolean {
  return activeMenu !== null;
}

/**
 * Clamps a floating menu rect inside the viewport with a safe margin.
 */
export function clampContextMenuPosition(
  x: number,
  y: number,
  width: number,
  height: number,
  viewportWidth: number,
  viewportHeight: number,
  margin = 8,
  dir: 'rtl' | 'ltr' = 'ltr'
): { left: number; top: number } {
  const preferredLeft = dir === 'rtl' ? x - width : x;
  const maxLeft = Math.max(margin, viewportWidth - width - margin);
  const maxTop = Math.max(margin, viewportHeight - height - margin);
  return {
    left: Math.min(Math.max(margin, preferredLeft), maxLeft),
    top: Math.min(Math.max(margin, y), maxTop),
  };
}

/**
 * Shows a themed, keyboard-accessible context menu anchored near `(x, y)`.
 */
export function showContextMenu(opts: ShowContextMenuOptions): HTMLElement {
  closeAllContextMenus();

  const menu = el('div', 'tok-context-menu', {
    role: 'menu',
    'aria-label': opts.ariaLabel,
    tabindex: '-1',
  });
  menu.dir = i18n.getDirection();

  const enabledButtons: HTMLButtonElement[] = [];
  const dir = i18n.getDirection();
  let activeSubmenu: HTMLElement | null = null;
  let activeSubTrigger: HTMLElement | null = null;
  let subCloseTimer: ReturnType<typeof setTimeout> | null = null;

  const closeSubmenu = () => {
    if (subCloseTimer) {
      clearTimeout(subCloseTimer);
      subCloseTimer = null;
    }
    activeSubmenu?.remove();
    activeSubmenu = null;
    activeSubTrigger?.classList.remove('tok-submenu-open');
    activeSubTrigger = null;
  };

  if (opts.quickActions && opts.quickActions.length > 0) {
    const bar = el('div', 'tok-context-quickbar', { role: 'toolbar' });
    for (const qa of opts.quickActions) {
      const qb = el('button', `tok-context-quickbtn${qa.active ? ' tok-active' : ''}`, {
        type: 'button',
        title: qa.label,
        'aria-label': qa.label,
        'data-ctx-quick': qa.id,
        ...(qa.disabled ? { disabled: 'true', 'aria-disabled': 'true' } : {}),
      });
      qb.appendChild(icon(qa.icon, 15));
      qb.addEventListener('mousedown', (e) => e.preventDefault());
      qb.addEventListener('click', (e) => {
        e.stopPropagation();
        if (qa.disabled) return;
        closeContextMenu();
        qa.onSelect();
      });
      bar.appendChild(qb);
    }
    menu.appendChild(bar);
    menu.appendChild(el('div', 'tok-context-menu-sep', { role: 'separator' }));
  }

  const openSubmenuFor = (trigger: HTMLButtonElement, subItems: ContextMenuEntry[]) => {
    if (activeSubTrigger === trigger && activeSubmenu) return;
    closeSubmenu();
    const sub = el('div', 'tok-context-menu tok-context-submenu', { role: 'menu' });
    sub.dir = dir;
    for (const se of subItems) {
      if (se.type === 'separator') {
        sub.appendChild(el('div', 'tok-context-menu-sep', { role: 'separator' }));
        continue;
      }
      const sbtn = el('button', `tok-context-menu-item${se.danger ? ' tok-context-menu-danger' : ''}`, {
        type: 'button',
        role: 'menuitem',
        'data-ctx-id': se.id,
        ...(se.disabled ? { disabled: 'true', 'aria-disabled': 'true' } : {}),
        ...(se.title ? { title: se.title } : {}),
      });
      const lead = el('span', 'tok-context-menu-lead');
      const iconSlot = el('span', 'tok-context-menu-icon', { 'aria-hidden': 'true' });
      if (se.icon) iconSlot.appendChild(icon(se.icon, 14));
      lead.appendChild(iconSlot);
      lead.appendChild(el('span', 'tok-context-menu-label', undefined, se.label));
      sbtn.appendChild(lead);
      if (se.shortcut) {
        sbtn.appendChild(el('span', 'tok-context-menu-shortcut', { dir: 'ltr' }, se.shortcut));
      }
      sbtn.addEventListener('mousedown', (e) => e.preventDefault());
      sbtn.addEventListener('click', (e) => {
        e.stopPropagation();
        if (se.disabled) return;
        closeContextMenu();
        se.onSelect?.();
      });
      sub.appendChild(sbtn);
    }
    sub.addEventListener('mouseenter', () => {
      if (subCloseTimer) {
        clearTimeout(subCloseTimer);
        subCloseTimer = null;
      }
    });
    sub.addEventListener('mouseleave', () => {
      subCloseTimer = setTimeout(closeSubmenu, 180);
    });
    sub.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      e.stopPropagation();
    });

    document.body.appendChild(sub);
    const tRect = trigger.getBoundingClientRect();
    const sRect = sub.getBoundingClientRect();
    const vw = window.innerWidth || 1280;
    const vh = window.innerHeight || 720;
    const subW = sRect.width || 200;
    const subH = sRect.height || 140;
    let subLeft = dir === 'rtl' ? tRect.left - subW + 2 : tRect.right - 2;
    if (subLeft < 8) subLeft = Math.min(vw - subW - 8, tRect.right - 2);
    if (subLeft + subW > vw - 8) subLeft = Math.max(8, tRect.left - subW + 2);
    const subTop = Math.min(Math.max(8, tRect.top - 4), Math.max(8, vh - subH - 8));
    sub.style.left = `${subLeft}px`;
    sub.style.top = `${subTop}px`;
    activeSubmenu = sub;
    activeSubTrigger = trigger;
    trigger.classList.add('tok-submenu-open');
  };

  for (const entry of opts.items) {
    if (entry.type === 'separator') {
      menu.appendChild(el('div', 'tok-context-menu-sep', { role: 'separator' }));
      continue;
    }

    const hasSubmenu = Array.isArray(entry.submenu) && entry.submenu.length > 0;
    const classes = ['tok-context-menu-item'];
    if (entry.danger) classes.push('tok-context-menu-danger');
    if (hasSubmenu) classes.push('tok-context-menu-has-sub');

    const btn = el('button', classes.join(' '), {
      type: 'button',
      role: 'menuitem',
      'data-ctx-id': entry.id,
      ...(hasSubmenu ? { 'aria-haspopup': 'menu' } : {}),
      ...(entry.disabled ? { disabled: 'true', 'aria-disabled': 'true' } : {}),
      ...(entry.title ? { title: entry.title } : {}),
    });

    const lead = el('span', 'tok-context-menu-lead');
    const iconSlot = el('span', 'tok-context-menu-icon', { 'aria-hidden': 'true' });
    if (entry.icon) {
      iconSlot.appendChild(icon(entry.icon, 15));
    }
    lead.appendChild(iconSlot);
    lead.appendChild(el('span', 'tok-context-menu-label', undefined, entry.label));
    btn.appendChild(lead);

    if (hasSubmenu) {
      const arrow = el('span', 'tok-context-menu-subarrow', { 'aria-hidden': 'true' });
      arrow.appendChild(icon(dir === 'rtl' ? 'chevronLeft' : 'chevronRight', 13));
      btn.appendChild(arrow);
    } else if (entry.shortcut) {
      btn.appendChild(el('span', 'tok-context-menu-shortcut', { dir: 'ltr' }, entry.shortcut));
    }

    // Preserve active text selection in inputs and ProseMirror editors on click
    btn.addEventListener('mousedown', (e) => {
      e.preventDefault();
    });

    if (hasSubmenu) {
      btn.addEventListener('mouseenter', () => {
        if (entry.disabled) return;
        if (subCloseTimer) {
          clearTimeout(subCloseTimer);
          subCloseTimer = null;
        }
        openSubmenuFor(btn, entry.submenu!);
      });
      btn.addEventListener('mouseleave', () => {
        subCloseTimer = setTimeout(closeSubmenu, 220);
      });
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        if (entry.disabled) return;
        openSubmenuFor(btn, entry.submenu!);
      });
    } else {
      btn.addEventListener('mouseenter', () => closeSubmenu());
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        if (entry.disabled) return;
        closeContextMenu();
        entry.onSelect?.();
      });
    }

    menu.appendChild(btn);
    if (!entry.disabled) {
      enabledButtons.push(btn);
    }
  }

  if (opts.hint) {
    menu.appendChild(el('div', 'tok-context-menu-hint', undefined, opts.hint));
  }

  // Prevent right-clicking inside our own menu from triggering another menu
  menu.addEventListener('contextmenu', (e) => {
    e.preventDefault();
    e.stopPropagation();
  });

  document.body.appendChild(menu);
  activeMenu = menu;
  activeOnClose = opts.onClose ?? null;

  const rect = menu.getBoundingClientRect();
  const { left, top } = clampContextMenuPosition(
    opts.x,
    opts.y,
    rect.width || 220,
    rect.height || 160,
    window.innerWidth || 1280,
    window.innerHeight || 720,
    8,
    i18n.getDirection()
  );
  menu.style.left = `${left}px`;
  menu.style.top = `${top}px`;

  let focusIndex = -1;
  const moveFocus = (delta: number) => {
    if (enabledButtons.length === 0) return;
    if (focusIndex === -1) {
      focusIndex = delta > 0 ? 0 : enabledButtons.length - 1;
    } else {
      focusIndex = (focusIndex + delta + enabledButtons.length) % enabledButtons.length;
    }
    enabledButtons[focusIndex].focus();
  };

  const onOutside = (e: MouseEvent) => {
    const tNode = e.target as Node;
    if (!menu.contains(tNode) && !(activeSubmenu && activeSubmenu.contains(tNode))) {
      closeContextMenu();
    }
  };

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      closeContextMenu();
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      e.stopPropagation();
      moveFocus(1);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      e.stopPropagation();
      moveFocus(-1);
    } else if (e.key === 'Home' && enabledButtons.length > 0) {
      e.preventDefault();
      e.stopPropagation();
      focusIndex = 0;
      enabledButtons[0].focus();
    } else if (e.key === 'End' && enabledButtons.length > 0) {
      e.preventDefault();
      e.stopPropagation();
      focusIndex = enabledButtons.length - 1;
      enabledButtons[focusIndex].focus();
    } else if (e.key === 'Enter' && focusIndex >= 0 && enabledButtons[focusIndex]) {
      e.preventDefault();
      e.stopPropagation();
      enabledButtons[focusIndex].click();
    }
  };

  const onViewportChange = () => closeContextMenu();

  // Attach listeners immediately in keydown/capture and defer mousedown slightly
  // so the opening click itself does not dismiss the menu.
  const bindTimer = setTimeout(() => {
    document.addEventListener('mousedown', onOutside, true);
    window.addEventListener('blur', onViewportChange);
    window.addEventListener('resize', onViewportChange);
    window.addEventListener('scroll', onViewportChange, true);
  }, 0);
  document.addEventListener('keydown', onKeyDown, true);

  cleanupActiveMenu = () => {
    closeSubmenu();
    clearTimeout(bindTimer);
    document.removeEventListener('mousedown', onOutside, true);
    document.removeEventListener('keydown', onKeyDown, true);
    window.removeEventListener('blur', onViewportChange);
    window.removeEventListener('resize', onViewportChange);
    window.removeEventListener('scroll', onViewportChange, true);
  };

  return menu;
}

const NON_TEXT_INPUT_TYPES = new Set([
  'button',
  'checkbox',
  'color',
  'file',
  'hidden',
  'image',
  'radio',
  'range',
  'reset',
  'submit',
]);

export function isEditableContextTarget(target: EventTarget | null): HTMLElement | null {
  if (!target || typeof (target as HTMLElement).closest !== 'function') return null;
  const elNode = target as HTMLElement;

  const textarea = elNode.closest('textarea') as HTMLTextAreaElement | null;
  if (textarea && !textarea.disabled) return textarea;

  const input = elNode.closest('input') as HTMLInputElement | null;
  if (input && !input.disabled && !NON_TEXT_INPUT_TYPES.has((input.type || 'text').toLowerCase())) {
    return input;
  }

  const editable = elNode.closest('[contenteditable="true"], [contenteditable=""], .ProseMirror') as HTMLElement | null;
  if (editable) return editable;

  return null;
}

function getEditableSelectionInfo(target: HTMLElement): { hasSelection: boolean; isReadOnly: boolean } {
  if (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA') {
    const field = target as HTMLInputElement | HTMLTextAreaElement;
    const start = field.selectionStart ?? 0;
    const end = field.selectionEnd ?? 0;
    return {
      hasSelection: end > start,
      isReadOnly: Boolean(field.readOnly || field.disabled),
    };
  }
  const sel = typeof window !== 'undefined' ? window.getSelection() : null;
  const hasSelection = Boolean(sel && !sel.isCollapsed && sel.toString().length > 0);
  const contentEditableAttr = target.getAttribute('contenteditable');
  const isReadOnly = contentEditableAttr === 'false';
  return { hasSelection, isReadOnly };
}

function execSafeCommand(command: 'cut' | 'copy' | 'paste' | 'selectAll' | 'delete'): boolean {
  try {
    return typeof document.execCommand === 'function' && document.execCommand(command);
  } catch {
    return false;
  }
}

function insertTextIntoEditable(target: HTMLElement, text: string): boolean {
  if (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA') {
    const field = target as HTMLInputElement | HTMLTextAreaElement;
    if (field.readOnly || field.disabled) return false;
    const start = field.selectionStart ?? field.value.length;
    const end = field.selectionEnd ?? field.value.length;
    if (typeof field.setRangeText === 'function') {
      field.setRangeText(text, start, end, 'end');
    } else {
      field.value = field.value.slice(0, start) + text + field.value.slice(end);
    }
    field.dispatchEvent(new Event('input', { bubbles: true }));
    return true;
  }

  target.focus();
  try {
    return typeof document.execCommand === 'function' && document.execCommand('insertText', false, text);
  } catch {
    return false;
  }
}

/**
 * Builds standard Cut / Copy / Paste / Select All menu entries for editable targets.
 */
export function buildEditableContextMenuItems(
  target: HTMLElement,
  onClipboardUnavailable?: () => void
): ContextMenuEntry[] {
  const { hasSelection, isReadOnly } = getEditableSelectionInfo(target);
  const isMac = typeof navigator !== 'undefined' && /mac/i.test(navigator.platform || '');
  const mod = isMac ? 'Cmd' : 'Ctrl';

  const getSelectedText = (): string => {
    if (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA') {
      const field = target as HTMLInputElement | HTMLTextAreaElement;
      return field.value.slice(field.selectionStart ?? 0, field.selectionEnd ?? 0);
    }
    return window.getSelection()?.toString() ?? '';
  };

  const handleCopy = () => {
    target.focus();
    const ok = execSafeCommand('copy');
    const selected = getSelectedText();
    if (!ok && selected && navigator.clipboard?.writeText) {
      void navigator.clipboard.writeText(selected).catch(() => onClipboardUnavailable?.());
    } else if (!ok && !selected) {
      onClipboardUnavailable?.();
    }
  };

  const handleCut = () => {
    if (isReadOnly) return;
    target.focus();
    const selected = getSelectedText();
    const ok = execSafeCommand('cut');
    if (!ok && selected && navigator.clipboard?.writeText) {
      void navigator.clipboard
        .writeText(selected)
        .then(() => {
          if (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA') {
            insertTextIntoEditable(target, '');
          } else {
            execSafeCommand('delete');
          }
        })
        .catch(() => onClipboardUnavailable?.());
    }
  };

  const handlePaste = () => {
    if (isReadOnly) return;
    target.focus();
    if (navigator.clipboard?.readText) {
      void navigator.clipboard
        .readText()
        .then((text) => {
          if (!text) return;
          if (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA') {
            insertTextIntoEditable(target, text);
          } else {
            try {
              const dt = new DataTransfer();
              dt.setData('text/plain', text);
              const pasteEv = new ClipboardEvent('paste', {
                clipboardData: dt,
                bubbles: true,
                cancelable: true,
              });
              const handled = !target.dispatchEvent(pasteEv);
              if (!handled) {
                document.execCommand('insertText', false, text);
              }
            } catch {
              document.execCommand('insertText', false, text);
            }
          }
        })
        .catch(() => {
          if (!execSafeCommand('paste')) {
            onClipboardUnavailable?.();
          }
        });
      return;
    }
    if (!execSafeCommand('paste')) {
      onClipboardUnavailable?.();
    }
  };

  const handleSelectAll = () => {
    target.focus();
    if (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA') {
      const field = target as HTMLInputElement | HTMLTextAreaElement;
      field.select();
      return;
    }
    if (!execSafeCommand('selectAll')) {
      const sel = window.getSelection();
      if (sel) {
        const range = document.createRange();
        range.selectNodeContents(target);
        sel.removeAllRanges();
        sel.addRange(range);
      }
    }
  };

  return [
    {
      id: 'edit-cut',
      label: t('ctxMenuCut'),
      icon: 'cut',
      shortcut: `${mod}+X`,
      disabled: !hasSelection || isReadOnly,
      onSelect: handleCut,
    },
    {
      id: 'edit-copy',
      label: t('ctxMenuCopy'),
      icon: 'copy',
      shortcut: `${mod}+C`,
      disabled: !hasSelection,
      onSelect: handleCopy,
    },
    {
      id: 'edit-paste',
      label: t('ctxMenuPaste'),
      icon: 'paste',
      shortcut: `${mod}+V`,
      disabled: isReadOnly,
      onSelect: handlePaste,
    },
    { type: 'separator', id: 'sep-select-all' },
    {
      id: 'edit-select-all',
      label: t('ctxMenuSelectAll'),
      icon: 'selectAll',
      shortcut: `${mod}+A`,
      onSelect: handleSelectAll,
    },
  ];
}

export interface GlobalContextMenuGuardOptions {
  onClipboardUnavailable?: () => void;
}

/**
 * Installs a global guard that disables the native browser/WebView context menu
 * everywhere in TypesetOK (including Tauri WebView2 / WKWebView / WebKitGTK).
 * Editable inputs and editors automatically receive a clean custom Cut/Copy/Paste/Select All
 * menu when no specialized context menu (such as Pages or Otzaria) handled the event.
 */
export function installGlobalContextMenuGuard(opts: GlobalContextMenuGuardOptions = {}): () => void {
  if (typeof document === 'undefined') return () => {};
  globalGuardCleanup?.();

  // Capture phase: unconditionally suppress native browser/WebView context menu everywhere
  const onCapture = (e: MouseEvent) => {
    e.preventDefault();
  };

  // Bubble phase: close stale menus and show clean editing menu on editable surfaces
  // if no specialized component called stopPropagation().
  const onBubble = (e: MouseEvent) => {
    const editable = isEditableContextTarget(e.target);
    if (editable) {
      showContextMenu({
        x: e.clientX,
        y: e.clientY,
        ariaLabel: t('ctxMenuEditLabel'),
        items: buildEditableContextMenuItems(editable, opts.onClipboardUnavailable),
      });
    } else {
      closeAllContextMenus();
    }
  };

  document.addEventListener('contextmenu', onCapture, true);
  document.addEventListener('contextmenu', onBubble, false);

  const cleanup = () => {
    document.removeEventListener('contextmenu', onCapture, true);
    document.removeEventListener('contextmenu', onBubble, false);
    if (globalGuardCleanup === cleanup) {
      globalGuardCleanup = null;
    }
  };
  globalGuardCleanup = cleanup;
  return cleanup;
}
