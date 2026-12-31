import {
  DOCUMENT_FONTS,
  FontEntry,
  getAvailableFonts,
  getRecentFonts,
  getSafeFontStack,
  recordRecentFont
} from '../fonts';

function isEmbeddedFont(family: string): boolean {
  const norm = family.trim().toLowerCase();
  return DOCUMENT_FONTS.some((f) => f.family.trim().toLowerCase() === norm);
}
import { i18n, t } from '../i18n';
import { el, icon } from '../ui';

export interface FontPickerOptions {
  /** Currently selected font family (empty string allowed when `emptyOption` is provided). */
  value: string;
  /** Accessible label for the trigger button. */
  ariaLabel: string;
  /** Called when the user chooses a font family. */
  onChange: (fontFamily: string) => void;
  /** Optional leading entry representing "inherit / default / none". */
  emptyOption?: { value: string; label: string };
  /** Extra CSS class added to the trigger button. */
  className?: string;
  /** Extra data attributes placed on the trigger button (useful for tests). */
  attrs?: Record<string, string>;
  /** Popover placement width in px (defaults to 270). */
  popoverWidthPx?: number;
}

export interface FontPickerHandle {
  element: HTMLElement;
  trigger: HTMLButtonElement;
  getValue: () => string;
  setValue: (value: string) => void;
  close: () => void;
}

let activeCloseFn: (() => void) | null = null;

/**
 * Renders the searchable, grouped font list body (Recent 5, Embedded, System)
 * into `container`. Shared between `StoryToolbar` and `createFontPicker` so all
 * font selectors in TypesetOK share one consistent UX.
 */
export function mountFontPickerBody(
  container: HTMLElement,
  currentValue: string,
  onSelect: (fontFamily: string) => void,
  options?: { emptyOption?: { value: string; label: string } }
): void {
  container.replaceChildren();

  const searchWrap = el('div', 'tok-st-font-search-wrap');
  const searchIcon = icon('search', 14);
  searchIcon.classList.add('tok-st-font-search-icon');
  searchWrap.appendChild(searchIcon);
  const searchInput = el('input', 'tok-st-font-search', {
    type: 'text',
    placeholder: t('storyFontSearch'),
    'aria-label': t('storyFontSearch'),
    autocomplete: 'off'
  }) as HTMLInputElement;
  searchWrap.appendChild(searchInput);

  const listEl = el('div', 'tok-st-font-list');
  container.append(searchWrap, listEl);

  const drawList = (query: string) => {
    listEl.replaceChildren();
    const q = query.trim().toLowerCase();

    if (options?.emptyOption && (!q || options.emptyOption.label.toLowerCase().includes(q))) {
      const isEmptyActive = currentValue === options.emptyOption.value;
      const emptyRow = el('button', `tok-st-pop-item tok-st-font-item${isEmptyActive ? ' is-active' : ''}`, {
        type: 'button',
        'aria-pressed': String(isEmptyActive)
      }) as HTMLButtonElement;
      emptyRow.appendChild(el('span', 'tok-st-font-sample', undefined, options.emptyOption.label));
      const checkWrap = el('span', 'tok-st-pop-check', { 'aria-hidden': 'true' });
      if (isEmptyActive) checkWrap.appendChild(icon('check', 14));
      emptyRow.appendChild(checkWrap);
      emptyRow.addEventListener('click', () => onSelect(options.emptyOption!.value));
      listEl.appendChild(emptyRow);
    }

    const allFonts = getAvailableFonts();
    const matched = q
      ? allFonts.filter((f) => f.family.toLowerCase().includes(q) || f.label.toLowerCase().includes(q))
      : allFonts;

    if (matched.length === 0) {
      if (!options?.emptyOption) {
        listEl.appendChild(el('div', 'tok-st-pop-empty', undefined, t('storyFontNoMatch')));
      }
      return;
    }

    const recentNames = q ? [] : getRecentFonts();
    const recent: FontEntry[] = [];
    for (const name of recentNames) {
      const hit = allFonts.find((f) => f.family.toLowerCase() === name.toLowerCase());
      if (hit) recent.push(hit);
    }

    const embedded: FontEntry[] = [];
    const system: FontEntry[] = [];
    for (const f of matched) {
      if (isEmbeddedFont(f.family)) embedded.push(f);
      else system.push(f);
    }

    const addGroup = (title: string, items: FontEntry[], markEmbedded: boolean) => {
      if (items.length === 0) return;
      listEl.appendChild(el('div', 'tok-st-pop-section', undefined, title));
      for (const font of items) {
        const active = font.family.toLowerCase() === currentValue.toLowerCase();
        const row = el('button', `tok-st-pop-item tok-st-font-item${active ? ' is-active' : ''}`, {
          type: 'button',
          'aria-pressed': String(active),
          'data-font-family': font.family,
          style: 'content-visibility:auto;contain-intrinsic-size:auto 32px;'
        }) as HTMLButtonElement;
        const labelSpan = el('span', 'tok-st-font-sample', undefined, font.label || font.family);
        labelSpan.style.fontFamily = getSafeFontStack(font.family);
        row.appendChild(labelSpan);
        if (markEmbedded) {
          row.appendChild(el('span', 'tok-st-pop-item-meta', undefined, t('storyFontEmbeddedBadge')));
        }
        const checkWrap = el('span', 'tok-st-pop-check', { 'aria-hidden': 'true' });
        if (active) checkWrap.appendChild(icon('check', 14));
        row.appendChild(checkWrap);
        row.addEventListener('click', () => {
          recordRecentFont(font.family);
          onSelect(font.family);
        });
        listEl.appendChild(row);
      }
    };

    if (recent.length > 0) {
      addGroup(i18n.getLanguage() === 'en' ? 'Recent' : 'בשימוש לאחרונה', recent, false);
    }
    addGroup(t('storyFontsEmbedded'), embedded, true);
    addGroup(t('storyFontsSystem'), system, false);
  };

  drawList('');
  searchInput.addEventListener('input', () => drawList(searchInput.value));
  requestAnimationFrame(() => searchInput.focus());
}

/**
 * Reusable trigger + floating popover font picker backed by `mountFontPickerBody`.
 * Displays embedded fonts first, recent 5 fonts, live search, and each font rendered in its own typeface.
 */
export function createFontPicker(options: FontPickerOptions): FontPickerHandle {
  let value = options.value;
  let popoverEl: HTMLElement | null = null;
  let onDocPointerDown: ((e: PointerEvent) => void) | null = null;
  let onDocKeyDown: ((e: KeyboardEvent) => void) | null = null;

  const wrap = el('div', 'tok-font-picker-wrap', { style: 'position:relative;display:inline-flex;width:100%;min-width:0;' });
  const trigger = el(
    'button',
    `tok-select tok-font-picker-trigger${options.className ? ` ${options.className}` : ''}`,
    {
      type: 'button',
      'aria-label': options.ariaLabel,
      'aria-haspopup': 'listbox',
      'aria-expanded': 'false',
      style: 'display:flex;align-items:center;justify-content:space-between;gap:6px;width:100%;min-width:0;text-align:start;cursor:pointer;',
      ...(options.attrs || {})
    }
  ) as HTMLButtonElement;

  const labelEl = el('span', 'tok-font-picker-label', {
    style: 'overflow:hidden;text-overflow:ellipsis;white-space:nowrap;flex:1;min-width:0;'
  });
  const chevron = icon('chevronDown', 13);
  chevron.style.flexShrink = '0';
  trigger.append(labelEl, chevron);
  wrap.appendChild(trigger);

  const syncLabel = () => {
    if (options.emptyOption && value === options.emptyOption.value) {
      labelEl.textContent = options.emptyOption.label;
      labelEl.style.fontFamily = '';
      return;
    }
    const found = getAvailableFonts().find((f) => f.family.toLowerCase() === value.toLowerCase());
    const text = found?.label || value || options.emptyOption?.label || '';
    labelEl.textContent = text;
    labelEl.style.fontFamily = value ? getSafeFontStack(value) : '';
  };
  syncLabel();

  const close = () => {
    if (popoverEl) {
      popoverEl.remove();
      popoverEl = null;
    }
    if (onDocPointerDown) {
      document.removeEventListener('pointerdown', onDocPointerDown, true);
      onDocPointerDown = null;
    }
    if (onDocKeyDown) {
      document.removeEventListener('keydown', onDocKeyDown, true);
      onDocKeyDown = null;
    }
    trigger.setAttribute('aria-expanded', 'false');
    if (activeCloseFn === close) activeCloseFn = null;
  };

  const open = () => {
    if (popoverEl) {
      close();
      return;
    }
    if (activeCloseFn) activeCloseFn();

    const pop = el('div', 'tok-st-popover tok-font-picker-popover', {
      role: 'listbox',
      dir: i18n.getDirection(),
      style: `position:fixed;z-index:9999;width:${options.popoverWidthPx ?? 270}px;max-height:360px;display:flex;flex-direction:column;overflow:hidden;`
    });
    mountFontPickerBody(
      pop,
      value,
      (chosen) => {
        value = chosen;
        syncLabel();
        close();
        options.onChange(chosen);
      },
      { emptyOption: options.emptyOption }
    );
    document.body.appendChild(pop);
    popoverEl = pop;
    activeCloseFn = close;
    trigger.setAttribute('aria-expanded', 'true');

    // Position relative to trigger keeping inside viewport bounds.
    const rect = trigger.getBoundingClientRect();
    const popW = options.popoverWidthPx ?? 270;
    const isRtl = i18n.getDirection() === 'rtl';
    let left = isRtl ? rect.right - popW : rect.left;
    left = Math.max(8, Math.min(window.innerWidth - popW - 8, left));
    const spaceBelow = window.innerHeight - rect.bottom;
    const top = spaceBelow >= 260 ? rect.bottom + 4 : Math.max(8, rect.top - 340);
    pop.style.left = `${left}px`;
    pop.style.top = `${top}px`;

    onDocPointerDown = (e: PointerEvent) => {
      const target = e.target as Node | null;
      if (target && !pop.contains(target) && !trigger.contains(target)) {
        close();
      }
    };
    onDocKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        close();
        trigger.focus();
      }
    };
    document.addEventListener('pointerdown', onDocPointerDown, true);
    document.addEventListener('keydown', onDocKeyDown, true);
  };

  trigger.addEventListener('click', (e) => {
    e.preventDefault();
    e.stopPropagation();
    open();
  });

  return {
    element: wrap,
    trigger,
    getValue: () => value,
    setValue: (next: string) => {
      value = next;
      syncLabel();
    },
    close
  };
}
