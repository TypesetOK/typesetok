/**
 * Contextual action menu for Otzaria source references in TypesetOK editors.
 */

import { i18n, t } from '../i18n';
import { el } from '../ui';
import type { OtzariaStatusReport } from '../platform/hostBridge.js';

export interface OtzariaContextMenuOptions {
  x: number;
  y: number;
  selectedText: string;
  existingLinkUrl?: string;
  status: OtzariaStatusReport | null;
  onSearch: () => void;
  onAddLink: () => void;
  onOpen: () => void;
  onRemoveLink?: () => void;
}

let stylesInjected = false;

export function ensureOtzariaStyles(): void {
  if (stylesInjected || typeof document === 'undefined') return;
  stylesInjected = true;
  const style = document.createElement('style');
  style.id = 'tok-otzaria-styles';
  style.textContent = `
    .tok-otzaria-link {
      text-decoration: underline dotted var(--tok-accent, #2563eb);
      text-underline-offset: 3px;
      cursor: pointer;
    }
    .tok-otzaria-link:hover {
      background: color-mix(in srgb, var(--tok-accent, #2563eb) 10%, transparent);
    }
    .tok-context-menu {
      position: fixed;
      z-index: 9999;
      min-width: 210px;
      background: var(--tok-surface-1, #ffffff);
      color: var(--tok-text-primary, #111827);
      border: 1px solid var(--tok-border, #d1d5db);
      border-radius: 8px;
      box-shadow: 0 10px 28px rgba(0, 0, 0, 0.18);
      padding: 4px;
      display: flex;
      flex-direction: column;
      gap: 2px;
    }
    .tok-context-menu-item {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      width: 100%;
      padding: 7px 10px;
      border: none;
      background: transparent;
      color: inherit;
      font: inherit;
      font-size: 13px;
      text-align: start;
      border-radius: 6px;
      cursor: pointer;
    }
    .tok-context-menu-item:hover:not(:disabled) {
      background: var(--tok-surface-2, #f3f4f6);
    }
    .tok-context-menu-item:disabled {
      opacity: 0.5;
      cursor: not-allowed;
    }
    .tok-context-menu-hint {
      font-size: 11px;
      color: var(--tok-text-muted, #6b7280);
      padding: 4px 10px 6px;
      border-top: 1px solid var(--tok-border, #e5e7eb);
      margin-top: 2px;
    }
  `;
  document.head.appendChild(style);
}

let activeMenu: HTMLElement | null = null;
let cleanupActiveMenu: (() => void) | null = null;

export function closeOtzariaContextMenu(): void {
  cleanupActiveMenu?.();
  cleanupActiveMenu = null;
  activeMenu?.remove();
  activeMenu = null;
}

export function showOtzariaContextMenu(opts: OtzariaContextMenuOptions): void {
  ensureOtzariaStyles();
  closeOtzariaContextMenu();

  const canLaunch = opts.status?.canLaunchDeepLink ?? false;
  const menu = el('div', 'tok-context-menu', {
    role: 'menu',
    'aria-label': t('otzariaIntegrationTitle'),
  });
  menu.dir = i18n.getDirection();

  const addItem = (label: string, disabled: boolean, titleText: string | undefined, onClick: () => void) => {
    const btn = el('button', 'tok-context-menu-item', {
      type: 'button',
      role: 'menuitem',
      ...(disabled ? { disabled: 'true' } : {}),
      ...(titleText ? { title: titleText } : {}),
    }, label);
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      closeOtzariaContextMenu();
      onClick();
    });
    menu.appendChild(btn);
  };

  addItem(
    t('otzariaActionSearch'),
    !canLaunch,
    canLaunch ? undefined : t('otzariaUnavailableHint'),
    opts.onSearch
  );
  addItem(t('otzariaActionAddLink'), false, undefined, opts.onAddLink);
  addItem(
    t('otzariaActionOpen'),
    !canLaunch,
    canLaunch ? opts.existingLinkUrl : t('otzariaUnavailableHint'),
    opts.onOpen
  );

  if (opts.existingLinkUrl && opts.onRemoveLink) {
    addItem(t('otzariaActionRemoveLink'), false, undefined, opts.onRemoveLink);
  }

  if (!canLaunch) {
    menu.appendChild(el('div', 'tok-context-menu-hint', undefined, t('otzariaUnavailableHint')));
  }

  document.body.appendChild(menu);
  activeMenu = menu;

  // Position within viewport bounds
  const rect = menu.getBoundingClientRect();
  const left = Math.min(Math.max(8, opts.x), Math.max(8, window.innerWidth - rect.width - 8));
  const top = Math.min(Math.max(8, opts.y), Math.max(8, window.innerHeight - rect.height - 8));
  menu.style.left = `${left}px`;
  menu.style.top = `${top}px`;

  const onOutside = (e: MouseEvent) => {
    if (!menu.contains(e.target as Node)) {
      closeOtzariaContextMenu();
    }
  };
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'Escape') {
      closeOtzariaContextMenu();
    }
  };
  const onViewportChange = () => closeOtzariaContextMenu();
  setTimeout(() => {
    document.addEventListener('mousedown', onOutside, true);
    document.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('blur', onViewportChange);
    window.addEventListener('resize', onViewportChange);
    window.addEventListener('scroll', onViewportChange, true);
  }, 0);

  cleanupActiveMenu = () => {
    document.removeEventListener('mousedown', onOutside, true);
    document.removeEventListener('keydown', onKeyDown, true);
    window.removeEventListener('blur', onViewportChange);
    window.removeEventListener('resize', onViewportChange);
    window.removeEventListener('scroll', onViewportChange, true);
  };
}
