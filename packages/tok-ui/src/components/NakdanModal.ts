import { t, tf, i18n } from '../i18n';
import { el, iconButton, button, switchRow } from '../ui';
import { ModalController } from './ModalController';
import { getHostBridge } from '../platform/hostBridge.js';
import type { StoryParagraph } from 'tok-story-editor';

export type NakdanScope = 'activeFlow' | 'allFlows' | 'scratchpad';
export type NakdanMode = 'lashonHaKodesh' | 'modernHebrew';

export interface NakdanOptions {
  scope: NakdanScope;
  onlyUnvocalized: boolean;
  preserveAcronyms: boolean;
  mode: NakdanMode;
}

export interface NakdanToken {
  original: string;
  vocalized: string;
  isHebrewWord: boolean;
  isAmbiguous: boolean;
  candidates: string[];
  initialVocalized?: string;
  manuallyEdited?: boolean;
}

export interface NakdanParagraphPreview {
  flowId: string;
  paragraphIndex: number;
  originalText: string;
  tokens: NakdanToken[];
}

export interface NakdanContext {
  activeFlowId: string;
  activeFlowDisplayName: string;
  getParagraphs: (scope: 'activeFlow' | 'allFlows') => Array<{ flowId: string; paragraph: StoryParagraph; index: number }>;
}

export interface NakdanModalCallbacks {
  onApply: (updates: Array<{ flowId: string; paragraphIndex: number; newText: string }>) => void;
  onToast?: (msg: string) => void;
  onClose?: () => void;
}

const HEBREW_MARKS_RE = /[\u0591-\u05BD\u05BF\u05C1-\u05C2\u05C4-\u05C5\u05C7]/g;

const NIKUD_BUTTONS: Array<{ label: string; mark: string; title: string }> = [
  { label: 'אָ', mark: '\u05B8', title: 'קמץ' },
  { label: 'אַ', mark: '\u05B7', title: 'פתח' },
  { label: 'אֶ', mark: '\u05B6', title: 'סגול' },
  { label: 'אֵ', mark: '\u05B5', title: 'צירי' },
  { label: 'אִ', mark: '\u05B4', title: 'חיריק' },
  { label: 'אֹ', mark: '\u05B9', title: 'חולם' },
  { label: 'אֻ', mark: '\u05BB', title: 'קובוץ' },
  { label: 'אְ', mark: '\u05B0', title: 'שווא' },
  { label: 'אֲ', mark: '\u05B2', title: 'חטף פתח' },
  { label: 'אֱ', mark: '\u05B1', title: 'חטף סגול' },
  { label: 'אֳ', mark: '\u05B3', title: 'חטף קמץ' },
  { label: 'אּ', mark: '\u05BC', title: 'דגש / שורוק' },
  { label: 'שׁ', mark: '\u05C1', title: 'שי״ן ימנית' },
  { label: 'שׂ', mark: '\u05C2', title: 'שי״ן שמאלית' },
  { label: 'אֽ', mark: '\u05BD', title: 'מתג' },
];

const POPOVER_FOCUSABLE =
  'button:not([disabled]), input:not([disabled]), [tabindex]:not([tabindex="-1"])';

export class NakdanModal {
  public element: HTMLElement;
  private callbacks: NakdanModalCallbacks;
  private isVisible = false;
  private modal: ModalController;
  private context: NakdanContext | null = null;
  private options: NakdanOptions = {
    scope: 'activeFlow',
    onlyUnvocalized: true,
    preserveAcronyms: true,
    mode: 'lashonHaKodesh',
  };
  private scratchpadText = 'בראשית ברא אלהים את השמים ואת הארץ. והארץ היתה תהו ובהו.';
  private previews: NakdanParagraphPreview[] = [];
  private totalWords = 0;
  private totalAmbiguous = 0;
  private isBusy = false;
  private previewContainer: HTMLElement | null = null;
  private statsEl: HTMLElement | null = null;
  private activePopover: HTMLElement | null = null;
  private activeAnchor: HTMLElement | null = null;

  constructor(callbacks: NakdanModalCallbacks) {
    this.callbacks = callbacks;
    this.element = el('div', 'tok-overlay tok-nakdan-overlay');

    // Capture-phase guard: while a word edit popover is open, clicks on the backdrop
    // or outside the popover only close the popover (never the entire Nakdan modal).
    this.element.addEventListener(
      'mousedown',
      (e: MouseEvent) => {
        if (!this.activePopover) return;
        const target = e.target as Node | null;
        if (target && this.activePopover.contains(target)) {
          return;
        }
        if (target && this.activeAnchor && this.activeAnchor.contains(target)) {
          return;
        }
        if (target === this.element) {
          e.stopPropagation();
          e.preventDefault();
        }
        this.closePopover();
      },
      true
    );

    // Capture-phase keyboard handler for active word popover: Escape closes only the popover,
    // and Tab cycles inside the popover instead of jumping to the modal behind it.
    document.addEventListener(
      'keydown',
      (e: KeyboardEvent) => {
        if (!this.isVisible || !this.activePopover) return;
        if (e.key === 'Escape') {
          e.preventDefault();
          e.stopPropagation();
          const prevAnchor = this.activeAnchor;
          this.closePopover();
          prevAnchor?.focus();
        } else if (e.key === 'Tab') {
          const items = Array.from(
            this.activePopover.querySelectorAll<HTMLElement>(POPOVER_FOCUSABLE)
          ).filter((node) => node.offsetParent !== null || node === document.activeElement);
          if (items.length === 0) return;
          e.preventDefault();
          e.stopPropagation();
          const idx = items.indexOf(document.activeElement as HTMLElement);
          const next = e.shiftKey
            ? (idx <= 0 ? items.length - 1 : idx - 1)
            : (idx < 0 || idx === items.length - 1 ? 0 : idx + 1);
          items[next].focus();
        }
      },
      true
    );

    this.modal = new ModalController(this.element, () => this.hide(), { closeOnBackdrop: true });

    i18n.onChange(() => {
      if (this.isVisible) this.render();
    });
  }

  public show(context: NakdanContext): void {
    this.context = context;
    this.previews = [];
    this.totalWords = 0;
    this.totalAmbiguous = 0;
    this.isVisible = true;
    this.element.classList.add('tok-open');
    this.render();
    this.modal.opened();
    void this.runVocalize();
  }

  public hide(): void {
    if (!this.isVisible) return;
    this.closePopover();
    this.isVisible = false;
    this.element.classList.remove('tok-open');
    this.modal.closed();
    this.callbacks.onClose?.();
  }

  private closePopover(): void {
    if (this.activeAnchor) {
      this.activeAnchor.classList.remove('tok-nakdan-word-active');
      this.activeAnchor = null;
    }
    if (this.activePopover) {
      this.activePopover.remove();
      this.activePopover = null;
    }
  }

  private render(): void {
    const focusKey = this.modal.captureFocus();
    this.renderContent();
    this.modal.afterRender(focusKey);
  }

  private renderContent(): void {
    this.closePopover();
    this.element.innerHTML = '';
    const isEn = i18n.getLanguage() === 'en';
    this.element.dir = isEn ? 'ltr' : 'rtl';

    const card = el('div', 'tok-dialog tok-nakdan-card');

    // Header
    const head = el('div', 'tok-dialog-head');
    const headText = el('div', 'tok-dialog-head-text');
    headText.appendChild(el('h2', undefined, { 'data-modal-title': '' }, t('nakdanTitle')));
    headText.appendChild(el('p', 'tok-dialog-subtitle', undefined, t('nakdanSubtitle')));
    head.appendChild(headText);
    head.appendChild(iconButton('close', t('textCleanupCancel'), () => this.hide(), {
      attrs: { 'data-focus-key': 'close' }
    }));
    card.appendChild(head);

    // Body
    const body = el('div', 'tok-dialog-body tok-nakdan-body');

    // 1. Scope & Mode Row
    const controlsBox = el('div', 'tok-nakdan-controls');

    const scopeRow = el('div', 'tok-nakdan-row');
    scopeRow.appendChild(el('span', 'tok-nakdan-row-label', undefined, t('textCleanupScope') + ':'));

    const scopes: Array<{ id: NakdanScope; label: string }> = [
      { id: 'activeFlow', label: `${t('textCleanupScopeActive')} (${this.context?.activeFlowDisplayName || ''})` },
      { id: 'allFlows', label: t('textCleanupScopeAll') },
      { id: 'scratchpad', label: t('nakdanScopeScratchpad') },
    ];
    for (const s of scopes) {
      const lbl = el('label', 'tok-nakdan-radio-label');
      const radio = document.createElement('input');
      radio.type = 'radio';
      radio.name = 'tok-nakdan-scope';
      radio.checked = this.options.scope === s.id;
      radio.addEventListener('change', () => {
        if (radio.checked) {
          this.options.scope = s.id;
          this.render();
          void this.runVocalize();
        }
      });
      lbl.appendChild(radio);
      lbl.appendChild(document.createTextNode(s.label));
      scopeRow.appendChild(lbl);
    }
    controlsBox.appendChild(scopeRow);

    // Mode & toggles
    const modeRow = el('div', 'tok-nakdan-row');
    modeRow.appendChild(el('span', 'tok-nakdan-row-label', undefined, t('nakdanModeLabel')));
    const modes: Array<{ id: NakdanMode; label: string }> = [
      { id: 'lashonHaKodesh', label: t('nakdanModeLashon') },
      { id: 'modernHebrew', label: t('nakdanModeModern') },
    ];
    for (const m of modes) {
      const lbl = el('label', 'tok-nakdan-radio-label');
      const radio = document.createElement('input');
      radio.type = 'radio';
      radio.name = 'tok-nakdan-mode';
      radio.checked = this.options.mode === m.id;
      radio.addEventListener('change', () => {
        if (radio.checked) {
          this.options.mode = m.id;
          void this.runVocalize();
        }
      });
      lbl.appendChild(radio);
      lbl.appendChild(document.createTextNode(m.label));
      modeRow.appendChild(lbl);
    }
    controlsBox.appendChild(modeRow);

    controlsBox.appendChild(switchRow(t('nakdanOnlyUnvocalized'), this.options.onlyUnvocalized, (v) => {
      this.options.onlyUnvocalized = v;
      void this.runVocalize();
    }));
    controlsBox.appendChild(switchRow(t('nakdanPreserveAcronyms'), this.options.preserveAcronyms, (v) => {
      this.options.preserveAcronyms = v;
      void this.runVocalize();
    }));

    body.appendChild(controlsBox);

    // Scratchpad input if in scratchpad mode
    if (this.options.scope === 'scratchpad') {
      const textarea = document.createElement('textarea');
      textarea.className = 'tok-nakdan-scratchpad';
      textarea.value = this.scratchpadText;
      textarea.rows = 3;
      textarea.dir = 'rtl';
      textarea.addEventListener('input', () => {
        this.scratchpadText = textarea.value;
      });
      body.appendChild(textarea);
    }

    // Action bar
    const actionBar = el('div', 'tok-nakdan-action-bar');
    actionBar.appendChild(button(t('nakdanRunBtn'), {
      className: 'tok-btn tok-btn-primary tok-btn-sm',
      icon: 'sparkle',
      iconSize: 14,
      onClick: () => void this.runVocalize(),
    }));
    actionBar.appendChild(button(t('nakdanStripBtn'), {
      className: 'tok-btn tok-btn-secondary tok-btn-sm',
      onClick: () => void this.runStripNikud(),
    }));

    this.statsEl = el('span', 'tok-nakdan-stats');
    this.updateStatsLabel();
    actionBar.appendChild(this.statsEl);
    body.appendChild(actionBar);

    body.appendChild(el('div', 'tok-nakdan-hint', undefined, t('nakdanClickWordHint')));

    // Interactive Preview Container
    this.previewContainer = el('div', 'tok-nakdan-preview', { dir: 'rtl' });
    this.renderPreviewTokens();
    body.appendChild(this.previewContainer);

    card.appendChild(body);

    // Footer
    const footer = el('div', 'tok-dialog-foot tok-nakdan-foot');
    footer.appendChild(button(t('textCleanupCancel'), {
      className: 'tok-btn tok-btn-secondary',
      onClick: () => this.hide(),
    }));

    if (this.options.scope === 'scratchpad') {
      footer.appendChild(button(t('nakdanCopyBtn'), {
        className: 'tok-btn tok-btn-primary',
        onClick: () => this.copyScratchpad(),
      }));
    } else {
      footer.appendChild(button(t('nakdanApplyBtn'), {
        className: 'tok-btn tok-btn-primary',
        onClick: () => this.applyToDocument(),
      }));
    }
    card.appendChild(footer);

    this.element.appendChild(card);
  }

  private updateStatsLabel(): void {
    if (!this.statsEl) return;
    this.statsEl.textContent = tf('nakdanStats', {
      words: this.totalWords,
      ambiguous: this.totalAmbiguous,
    });
  }

  private async runVocalize(): Promise<void> {
    if (this.isBusy) return;
    this.closePopover();
    this.isBusy = true;
    try {
      const bridge = getHostBridge();
      const sourceItems = this.getSourceItems();
      const nextPreviews: NakdanParagraphPreview[] = [];
      let words = 0;
      let ambiguous = 0;

      for (const item of sourceItems) {
        if (!item.text.trim()) {
          nextPreviews.push({
            flowId: item.flowId,
            paragraphIndex: item.index,
            originalText: item.text,
            tokens: [{ original: item.text, vocalized: item.text, isHebrewWord: false, isAmbiguous: false, candidates: [] }],
          });
          continue;
        }

        if (bridge.vocalizeText) {
          const res = await bridge.vocalizeText(item.text, {
            onlyUnvocalized: this.options.onlyUnvocalized,
            mode: this.options.mode,
            preserveAcronyms: this.options.preserveAcronyms,
          });
          words += res.wordsVocalized;
          ambiguous += res.ambiguousWords;
          nextPreviews.push({
            flowId: item.flowId,
            paragraphIndex: item.index,
            originalText: item.text,
            tokens: res.tokens.map((tok) => ({
              ...tok,
              initialVocalized: tok.vocalized,
              manuallyEdited: false,
            })),
          });
        } else {
          // Graceful non-Tauri web preview fallback
          nextPreviews.push({
            flowId: item.flowId,
            paragraphIndex: item.index,
            originalText: item.text,
            tokens: [{ original: item.text, vocalized: item.text, isHebrewWord: false, isAmbiguous: false, candidates: [] }],
          });
        }
      }

      this.previews = nextPreviews;
      this.totalWords = words;
      this.totalAmbiguous = ambiguous;
      this.updateStatsLabel();
      this.renderPreviewTokens();
    } finally {
      this.isBusy = false;
    }
  }

  private async runStripNikud(): Promise<void> {
    this.closePopover();
    const bridge = getHostBridge();
    const sourceItems = this.getSourceItems();
    const nextPreviews: NakdanParagraphPreview[] = [];
    for (const item of sourceItems) {
      const stripped = bridge.stripNikud
        ? await bridge.stripNikud(item.text)
        : item.text.replace(HEBREW_MARKS_RE, '');
      nextPreviews.push({
        flowId: item.flowId,
        paragraphIndex: item.index,
        originalText: item.text,
        tokens: [{ original: item.text, vocalized: stripped, isHebrewWord: false, isAmbiguous: false, candidates: [] }],
      });
    }
    this.previews = nextPreviews;
    this.totalWords = 0;
    this.totalAmbiguous = 0;
    this.updateStatsLabel();
    this.renderPreviewTokens();
  }

  private getSourceItems(): Array<{ flowId: string; index: number; text: string }> {
    if (this.options.scope === 'scratchpad') {
      return [{ flowId: '__scratchpad__', index: 0, text: this.scratchpadText }];
    }
    if (!this.context) return [];
    const paras = this.context.getParagraphs(this.options.scope);
    return paras.map(({ flowId, paragraph, index }) => ({
      flowId,
      index,
      text: paragraph.text || '',
    }));
  }

  private applyWordStateClasses(span: HTMLElement, tok: NakdanToken): void {
    span.classList.toggle('tok-nakdan-word-edited', Boolean(tok.manuallyEdited));
    span.classList.toggle('tok-nakdan-word-ambiguous', !tok.manuallyEdited && tok.isAmbiguous);
  }

  private renderPreviewTokens(): void {
    const container = this.previewContainer;
    if (!container) return;
    container.innerHTML = '';

    this.previews.forEach((p, pIdx) => {
      const pEl = el('div', 'tok-nakdan-para');
      p.tokens.forEach((tok, tIdx) => {
        if (!tok.isHebrewWord) {
          pEl.appendChild(document.createTextNode(tok.vocalized));
          return;
        }
        const span = el('span', 'tok-nakdan-word', {
          role: 'button',
          tabindex: '0',
        });
        span.textContent = tok.vocalized;
        this.applyWordStateClasses(span, tok);
        span.addEventListener('click', (e) => {
          e.stopPropagation();
          this.openWordPopover(span, pIdx, tIdx);
        });
        span.addEventListener('keydown', (e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            e.stopPropagation();
            this.openWordPopover(span, pIdx, tIdx);
          }
        });
        pEl.appendChild(span);
      });
      container.appendChild(pEl);
    });
  }

  private openWordPopover(anchor: HTMLElement, pIdx: number, tIdx: number): void {
    if (this.activeAnchor === anchor && this.activePopover) {
      this.closePopover();
      return;
    }
    this.closePopover();
    const tok = this.previews[pIdx]?.tokens[tIdx];
    if (!tok) return;

    this.activeAnchor = anchor;
    anchor.classList.add('tok-nakdan-word-active');

    const pop = el('div', 'tok-nakdan-popover', {
      dir: 'rtl',
      role: 'dialog',
      'aria-label': tok.original,
    });
    pop.style.visibility = 'hidden';

    // Header: original word + close button
    const popHead = el('div', 'tok-nakdan-popover-head');
    popHead.appendChild(
      el('span', 'tok-nakdan-popover-source', undefined, tf('nakdanOriginalWord', { word: tok.original }))
    );
    const popCloseBtn = iconButton('close', t('textCleanupCancel'), () => {
      this.closePopover();
      anchor.focus();
    }, { size: 14, className: 'tok-icon-btn tok-btn-sm' });
    popHead.appendChild(popCloseBtn);
    pop.appendChild(popHead);

    const candButtons: Array<{ btn: HTMLButtonElement; value: string }> = [];
    const input = document.createElement('input');
    input.type = 'text';
    input.dir = 'rtl';
    input.className = 'tok-nakdan-manual-input';
    input.value = tok.vocalized;
    input.placeholder = t('nakdanManualPlaceholder');

    const updateTokenValue = (nextValue: string) => {
      tok.vocalized = nextValue;
      tok.manuallyEdited = nextValue !== (tok.initialVocalized ?? tok.original);
      anchor.textContent = nextValue;
      this.applyWordStateClasses(anchor, tok);
      if (input.value !== nextValue) {
        input.value = nextValue;
      }
      for (const item of candButtons) {
        item.btn.classList.toggle('is-current', item.value === nextValue);
      }
    };

    // Candidate buttons
    if (tok.candidates.length > 0) {
      const list = el('div', 'tok-nakdan-cands');
      for (const cand of tok.candidates) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'tok-nakdan-cand-btn';
        if (cand === tok.vocalized) btn.classList.add('is-current');
        btn.textContent = cand;
        btn.addEventListener('click', () => {
          updateTokenValue(cand);
          this.closePopover();
          anchor.focus();
        });
        candButtons.push({ btn, value: cand });
        list.appendChild(btn);
      }
      pop.appendChild(list);
    }

    // Manual edit input
    input.addEventListener('input', () => {
      updateTokenValue(input.value);
    });
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        e.stopPropagation();
        this.closePopover();
        anchor.focus();
      }
    });
    pop.appendChild(input);

    // Nikud palette (prevent mousedown default so input keeps focus & selection)
    const palette = el('div', 'tok-nakdan-palette');
    for (const nb of NIKUD_BUTTONS) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'tok-nakdan-mark-btn';
      b.textContent = nb.label;
      b.title = nb.title;
      b.setAttribute('aria-label', nb.title);
      b.addEventListener('mousedown', (e) => e.preventDefault());
      b.addEventListener('click', () => {
        const start = input.selectionStart ?? input.value.length;
        const end = input.selectionEnd ?? start;
        const nextVal = input.value.slice(0, start) + nb.mark + input.value.slice(end);
        const caret = start + nb.mark.length;
        updateTokenValue(nextVal);
        input.focus();
        input.setSelectionRange(caret, caret);
      });
      palette.appendChild(b);
    }
    pop.appendChild(palette);

    // Footer actions: Clear word nikud / Reset / Confirm
    const popFoot = el('div', 'tok-nakdan-popover-foot');
    const leftActions = el('div', 'tok-nakdan-popover-actions');
    const clearWordBtn = button(t('nakdanStripWordNikud'), {
      className: 'tok-btn tok-btn-ghost tok-btn-sm',
      onClick: () => {
        const stripped = input.value.replace(HEBREW_MARKS_RE, '');
        updateTokenValue(stripped);
        input.focus();
        input.setSelectionRange(stripped.length, stripped.length);
      },
    });
    const resetWordBtn = button(t('nakdanResetWord'), {
      className: 'tok-btn tok-btn-ghost tok-btn-sm',
      onClick: () => {
        const initial = tok.initialVocalized ?? tok.original;
        updateTokenValue(initial);
        input.focus();
        input.setSelectionRange(initial.length, initial.length);
      },
    });
    leftActions.append(clearWordBtn, resetWordBtn);

    const confirmBtn = button(t('nakdanConfirmWord'), {
      className: 'tok-btn tok-btn-primary tok-btn-sm',
      onClick: () => {
        this.closePopover();
        anchor.focus();
      },
    });
    popFoot.append(leftActions, confirmBtn);
    pop.appendChild(popFoot);

    // Mount inside this.element so it stays within the modal overlay boundary
    this.element.appendChild(pop);
    this.activePopover = pop;

    // Smart viewport-clamped positioning (prefer below anchor, flip above if needed)
    const rect = anchor.getBoundingClientRect();
    const popRect = pop.getBoundingClientRect();
    const margin = 12;
    const spaceBelow = window.innerHeight - rect.bottom - margin;
    const top = spaceBelow >= popRect.height + 6 || rect.top < popRect.height + 18
      ? Math.max(margin, Math.min(window.innerHeight - popRect.height - margin, rect.bottom + 6))
      : Math.max(margin, rect.top - popRect.height - 6);
    const left = Math.max(margin, Math.min(window.innerWidth - popRect.width - margin, rect.left));
    pop.style.top = `${top}px`;
    pop.style.left = `${left}px`;
    pop.style.visibility = 'visible';

    // Focus manual edit input with caret at end so typing works immediately
    input.focus();
    const len = input.value.length;
    input.setSelectionRange(len, len);
  }

  private copyScratchpad(): void {
    const text = this.previews.map((p) => p.tokens.map((t) => t.vocalized).join('')).join('\n');
    void navigator.clipboard?.writeText(text);
    this.callbacks.onToast?.(t('nakdanCopiedToast'));
  }

  private applyToDocument(): void {
    const updates: Array<{ flowId: string; paragraphIndex: number; newText: string }> = [];
    for (const p of this.previews) {
      const newText = p.tokens.map((tok) => tok.vocalized).join('');
      if (newText !== p.originalText) {
        updates.push({
          flowId: p.flowId,
          paragraphIndex: p.paragraphIndex,
          newText,
        });
      }
    }
    this.callbacks.onApply(updates);
    this.hide();
  }
}
