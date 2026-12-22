/**
 * Contextual action menu for Otzaria source references in TypesetOK editors.
 * Reuses the unified ContextMenu component so styling, keyboard navigation,
 * viewport clamping, and single-menu coordination stay consistent app-wide.
 */

import { t } from '../i18n';
import type { OtzariaStatusReport } from '../platform/hostBridge.js';
import {
  buildEditableContextMenuItems,
  closeContextMenu,
  registerExternalContextMenuCloser,
  showContextMenu,
  type ContextMenuEntry,
} from './ContextMenu.js';

export interface OtzariaContextMenuOptions {
  x: number;
  y: number;
  selectedText: string;
  existingLinkUrl?: string;
  status: OtzariaStatusReport | null;
  editTarget?: HTMLElement | null;
  onClipboardUnavailable?: () => void;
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
      text-decoration: underline dotted var(--tok-accent-primary);
      text-underline-offset: 3px;
      cursor: pointer;
    }
    .tok-otzaria-link:hover {
      background: color-mix(in srgb, var(--tok-accent-primary) 10%, transparent);
    }
  `;
  document.head.appendChild(style);
}

let unregisterCloser: (() => void) | null = null;
let isOtzariaOpen = false;

export function closeOtzariaContextMenu(): void {
  if (!isOtzariaOpen) return;
  isOtzariaOpen = false;
  closeContextMenu();
}

function ensureCloserRegistered(): void {
  if (unregisterCloser) return;
  unregisterCloser = registerExternalContextMenuCloser(() => {
    isOtzariaOpen = false;
  });
}

export function showOtzariaContextMenu(opts: OtzariaContextMenuOptions): void {
  ensureOtzariaStyles();
  ensureCloserRegistered();

  const canLaunch = opts.status?.canLaunchDeepLink ?? false;
  const items: ContextMenuEntry[] = [
    {
      id: 'otzaria-search',
      label: t('otzariaActionSearch'),
      icon: 'search',
      disabled: !canLaunch,
      title: canLaunch ? undefined : t('otzariaUnavailableHint'),
      onSelect: opts.onSearch,
    },
    {
      id: 'otzaria-add-link',
      label: t('otzariaActionAddLink'),
      icon: 'link',
      onSelect: opts.onAddLink,
    },
    {
      id: 'otzaria-open',
      label: t('otzariaActionOpen'),
      icon: 'templateBook',
      disabled: !canLaunch,
      title: canLaunch ? opts.existingLinkUrl : t('otzariaUnavailableHint'),
      onSelect: opts.onOpen,
    },
  ];

  if (opts.existingLinkUrl && opts.onRemoveLink) {
    items.push({
      id: 'otzaria-remove-link',
      label: t('otzariaActionRemoveLink'),
      icon: 'close',
      danger: true,
      onSelect: opts.onRemoveLink,
    });
  }

  if (opts.editTarget) {
    items.push({ type: 'separator', id: 'otzaria-sep-edit' });
    items.push(...buildEditableContextMenuItems(opts.editTarget, opts.onClipboardUnavailable));
  }

  isOtzariaOpen = true;
  showContextMenu({
    x: opts.x,
    y: opts.y,
    ariaLabel: t('otzariaIntegrationTitle'),
    items,
    hint: canLaunch ? undefined : t('otzariaUnavailableHint'),
    onClose: () => {
      isOtzariaOpen = false;
    },
  });
}
