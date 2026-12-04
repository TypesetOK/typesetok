import { t, tf, i18n } from '../i18n';
import { el, iconButton, button, kbd, switchRow } from '../ui';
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

const NIKUD_BUTTONS: Array<{ label: string; mark: string; title: string }> = [
  { label: 'אָ', mark: '\u05B8', title: 'קמץ' },
  { label: 'אַ', mark: '\u05B7', title: 'פתח' },
  { label: 'אֶ', mark: '\u05B6', title: 'סגול' },
  { label: 'אֵ', mark: '\u05B5', title: 'צירי' },
  { label: 'אִ', mark: '\u05B4', title: 'חיריק' },
  { label: 'אֹ', mark: '\u05B9', title: 'חולם' },
  { label: 'אֻ', mark: '\u05BB', title: 'קובוץ' },
  { label: 'אְ', mark: '\u05B0', title: 'שווא' },
  { label: 'אּ', mark: '\u05BC', title: 'דגש' },
  { label: 'שׁ', mark: '\u05C1', title: 'שי״ן ימנית' },
  { label: 'שׂ', mark: '\u05C2', title: 'שי״ן שמאלית' },
];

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

  constructor(callbacks: NakdanModalCallbacks) {
    this.callbacks = callbacks;
    this.element = el('div', 'tok-overlay tok-nakdan-overlay');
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
    card.style.width = '720px';
    card.style.maxWidth = '94vw';
    card.style.maxHeight = '90vh';
    card.style.display = 'flex';
    card.style.flexDirection = 'column';

    // Header
    const head = el('div', 'tok-dialog-head');
    const headText = el('div', 'tok-dialog-head-text');
    headText.appendChild(el('h2', undefined, { 'data-modal-title': '' }, t('nakdanTitle')));
    headText.appendChild(el('p', 'tok-dialog-subtitle', undefined, t('nakdanSubtitle')));
    head.appendChild(headText);
    head.appendChild(kbd('Esc'));
    head.appendChild(iconButton('close', t('textCleanupCancel'), () => this.hide(), {
      attrs: { 'data-focus-key': 'close' }
    }));
    card.appendChild(head);

    // Body
    const body = el('div', 'tok-dialog-body', {
      style: 'padding:16px 22px;display:flex;flex-direction:column;gap:12px;overflow-y:auto;flex:1;'
    });

    // 1. Scope & Mode Row
    const controlsBox = el('div', undefined, {
      style: 'background:var(--tok-bg-surface-2, #1E293B);border:1px solid var(--tok-border-subtle);border-radius:6px;padding:10px 14px;display:flex;flex-direction:column;gap:8px;'
    });

    const scopeRow = el('div', undefined, { style: 'display:flex;gap:14px;flex-wrap:wrap;font-size:12px;align-items:center;' });
    scopeRow.appendChild(el('span', undefined, { style: 'font-weight:600;color:var(--tok-text-primary);' }, t('textCleanupScope') + ':'));

    const scopes: Array<{ id: NakdanScope; label: string }> = [
      { id: 'activeFlow', label: `${t('textCleanupScopeActive')} (${this.context?.activeFlowDisplayName || ''})` },
      { id: 'allFlows', label: t('textCleanupScopeAll') },
      { id: 'scratchpad', label: t('nakdanScopeScratchpad') },
    ];
    for (const s of scopes) {
      const lbl = el('label', undefined, { style: 'display:flex;align-items:center;gap:5px;cursor:pointer;' });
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
    const modeRow = el('div', undefined, { style: 'display:flex;gap:16px;flex-wrap:wrap;font-size:12px;align-items:center;' });
    modeRow.appendChild(el('span', undefined, { style: 'font-weight:600;color:var(--tok-text-primary);' }, t('nakdanModeLabel')));
    const modes: Array<{ id: NakdanMode; label: string }> = [
      { id: 'lashonHaKodesh', label: t('nakdanModeLashon') },
      { id: 'modernHebrew', label: t('nakdanModeModern') },
    ];
    for (const m of modes) {
      const lbl = el('label', undefined, { style: 'display:flex;align-items:center;gap:5px;cursor:pointer;' });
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
      textarea.value = this.scratchpadText;
      textarea.rows = 3;
      textarea.dir = 'rtl';
      textarea.style.cssText = 'width:100%;box-sizing:border-box;padding:8px 10px;border-radius:6px;border:1px solid var(--tok-border-subtle);background:var(--tok-bg-input, #0f172a);color:var(--tok-text-primary);font-family:inherit;font-size:14px;resize:vertical;';
      textarea.addEventListener('input', () => {
        this.scratchpadText = textarea.value;
      });
      body.appendChild(textarea);
    }

    // Action bar
    const actionBar = el('div', undefined, { style: 'display:flex;gap:8px;align-items:center;flex-wrap:wrap;' });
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

    this.statsEl = el('span', undefined, { style: 'font-size:12px;color:var(--tok-text-muted);margin-inline-start:auto;' });
    this.updateStatsLabel();
    actionBar.appendChild(this.statsEl);
    body.appendChild(actionBar);

    // Interactive Preview Container
    this.previewContainer = el('div', 'tok-nakdan-preview', {
      dir: 'rtl',
      style: 'min-height:180px;max-height:320px;overflow-y:auto;padding:14px 16px;border-radius:6px;border:1px solid var(--tok-border-subtle);background:var(--tok-bg-surface-1, #0f172a);font-family:"Frank Ruhl Libre","David Libre",serif;font-size:19px;line-height:1.9;color:var(--tok-text-primary);white-space:pre-wrap;word-break:break-word;'
    });
    this.renderPreviewTokens();
    body.appendChild(this.previewContainer);

    card.appendChild(body);

    // Footer
    const footer = el('div', 'tok-dialog-foot', {
      style: 'padding:12px 22px;border-top:1px solid var(--tok-border-subtle);display:flex;justify-content:flex-end;gap:10px;'
    });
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
            tokens: res.tokens,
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
    const bridge = getHostBridge();
    const sourceItems = this.getSourceItems();
    const nextPreviews: NakdanParagraphPreview[] = [];
    for (const item of sourceItems) {
      const stripped = bridge.stripNikud
        ? await bridge.stripNikud(item.text)
        : item.text.replace(/[\u0591-\u05BD\u05BF\u05C1-\u05C2\u05C4-\u05C5\u05C7]/g, '');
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

  private renderPreviewTokens(): void {
    const container = this.previewContainer;
    if (!container) return;
    container.innerHTML = '';

    this.previews.forEach((p, pIdx) => {
      const pEl = el('div', 'tok-nakdan-para', { style: 'margin-bottom:6px;' });
      p.tokens.forEach((tok, tIdx) => {
        if (!tok.isHebrewWord) {
          pEl.appendChild(document.createTextNode(tok.vocalized));
          return;
        }
        const span = document.createElement('span');
        span.textContent = tok.vocalized;
        span.style.cursor = 'pointer';
        span.style.borderRadius = '3px';
        span.style.padding = '0 1px';
        if (tok.isAmbiguous) {
          span.style.borderBottom = '1.5px dashed var(--tok-accent, #60a5fa)';
          span.style.background = 'rgba(96, 165, 250, 0.08)';
        }
        span.addEventListener('click', (e) => {
          e.stopPropagation();
          this.openWordPopover(span, pIdx, tIdx);
        });
        pEl.appendChild(span);
      });
      container.appendChild(pEl);
    });
  }

  private openWordPopover(anchor: HTMLElement, pIdx: number, tIdx: number): void {
    this.closePopover();
    const tok = this.previews[pIdx]?.tokens[tIdx];
    if (!tok) return;

    const pop = el('div', 'tok-nakdan-popover', {
      dir: 'rtl',
      style: 'position:fixed;z-index:10050;min-width:210px;max-width:300px;background:var(--tok-bg-surface-2, #1e293b);border:1px solid var(--tok-border-strong, #475569);border-radius:8px;box-shadow:0 12px 28px rgba(0,0,0,0.45);padding:10px;display:flex;flex-direction:column;gap:8px;'
    });

    const rect = anchor.getBoundingClientRect();
    pop.style.top = `${Math.min(window.innerHeight - 240, rect.bottom + 6)}px`;
    pop.style.left = `${Math.max(12, Math.min(window.innerWidth - 260, rect.left))}px`;

    // Candidate buttons
    if (tok.candidates.length > 0) {
      const list = el('div', undefined, { style: 'display:flex;flex-wrap:wrap;gap:6px;' });
      for (const cand of tok.candidates) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.textContent = cand;
        const isCurrent = cand === tok.vocalized;
        btn.style.cssText = `font-family:"Frank Ruhl Libre","David Libre",serif;font-size:18px;padding:3px 9px;border-radius:5px;cursor:pointer;border:1px solid ${isCurrent ? 'var(--tok-accent, #60a5fa)' : 'var(--tok-border-subtle)'};background:${isCurrent ? 'rgba(96,165,250,0.2)' : 'var(--tok-bg-surface-1, #0f172a)'};color:var(--tok-text-primary);`;
        btn.addEventListener('click', () => {
          tok.vocalized = cand;
          anchor.textContent = cand;
          this.closePopover();
        });
        list.appendChild(btn);
      }
      pop.appendChild(list);
    }

    // Manual edit input + nikud palette
    const input = document.createElement('input');
    input.type = 'text';
    input.dir = 'rtl';
    input.value = tok.vocalized;
    input.placeholder = t('nakdanManualPlaceholder');
    input.style.cssText = 'width:100%;box-sizing:border-box;padding:5px 8px;border-radius:4px;border:1px solid var(--tok-border-subtle);background:var(--tok-bg-input, #0f172a);color:var(--tok-text-primary);font-family:"Frank Ruhl Libre",serif;font-size:18px;';
    input.addEventListener('input', () => {
      tok.vocalized = input.value;
      anchor.textContent = input.value;
    });
    pop.appendChild(input);

    const palette = el('div', undefined, { style: 'display:flex;flex-wrap:wrap;gap:4px;' });
    for (const nb of NIKUD_BUTTONS) {
      const b = document.createElement('button');
      b.type = 'button';
      b.textContent = nb.label;
      b.title = nb.title;
      b.style.cssText = 'font-family:"Frank Ruhl Libre",serif;font-size:15px;width:26px;height:26px;border-radius:4px;border:1px solid var(--tok-border-subtle);background:var(--tok-bg-surface-1, #0f172a);color:var(--tok-text-primary);cursor:pointer;';
      b.addEventListener('click', () => {
        const pos = input.selectionStart ?? input.value.length;
        const nextVal = input.value.slice(0, pos) + nb.mark + input.value.slice(pos);
        input.value = nextVal;
        input.setSelectionRange(pos + nb.mark.length, pos + nb.mark.length);
        input.focus();
        tok.vocalized = nextVal;
        anchor.textContent = nextVal;
      });
      palette.appendChild(b);
    }
    pop.appendChild(palette);

    const onDocClick = (ev: MouseEvent) => {
      if (!pop.contains(ev.target as Node) && ev.target !== anchor) {
        this.closePopover();
        document.removeEventListener('click', onDocClick);
      }
    };
    setTimeout(() => document.addEventListener('click', onDocClick), 0);

    document.body.appendChild(pop);
    this.activePopover = pop;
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
