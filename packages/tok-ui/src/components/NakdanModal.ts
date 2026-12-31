import { t, tf, i18n } from '../i18n';
import { el, iconButton, button, switchRow } from '../ui';
import { ModalController } from './ModalController';
import { getHostBridge } from '../platform/hostBridge.js';
import type { StoryParagraph } from 'tok-story-editor';

import { formatPersonalDictionaryText, parsePersonalDictionaryText, vocalizeTextLocal } from '../engine/nakdanLocal';
import { NakdimonClient } from '../engine/nakdimon/client.js';
import { applyPointing } from '../utils/nikudMarks.js';

export type NakdanScope = 'activeFlow' | 'allFlows' | 'scratchpad';
export type NakdanMode = 'lashonHaKodesh' | 'modernHebrew';
/** The bundled neural model, or the lexicon and grammar rules. */
export type NakdanEngine = 'model' | 'rules';
export type NakdanShevaNaMode = 'ss06' | 'unicode05c8';

export interface NakdanOptions {
  engine: NakdanEngine;
  scope: NakdanScope;
  onlyUnvocalized: boolean;
  preserveAcronyms: boolean;
  qamatsQatan: boolean;
  markShevaNa: boolean;
  shevaNaMode: NakdanShevaNaMode;
  mode: NakdanMode;
}

export interface NakdanToken {
  original: string;
  vocalized: string;
  isHebrewWord: boolean;
  isAmbiguous: boolean;
  candidates: string[];
  isAcronym?: boolean;
  confidence?: number;
  clauseIndex?: number;
  reason?: string;
  shevaNaOffsets?: number[];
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
  fontFamily?: string;
  getParagraphs: (scope: 'activeFlow' | 'allFlows') => Array<{ flowId: string; paragraph: StoryParagraph; index: number }>;
}

export interface NakdanModalCallbacks {
  onApply: (updates: Array<{ flowId: string; paragraphIndex: number; newText: string }>) => void;
  onToast?: (msg: string) => void;
  onClose?: () => void;
}

const PERSONAL_DICT_STORAGE_KEY = 'tok_nakdan_personal_dict_v1';
const LEGACY_EXCEPTIONS_STORAGE_KEY = 'tok_nakdan_exceptions_v1';
const EDIT_COUNTS_STORAGE_KEY = 'tok_nakdan_edit_counts_v1';
const AUTO_LEARN_THRESHOLD = 3;
const HEBREW_MARKS_RE = /[\u0591-\u05BD\u05BF\u05C1-\u05C2\u05C4-\u05C5\u05C7-\u05C9]/g;

interface NikudButtonDef {
  label: string;
  mark: string;
  title: string;
  special?: boolean;
  wide?: boolean;
}

const NIKUD_BUTTONS: NikudButtonDef[] = [
  // Standard niqqud — bare marks without a base letter except where clarity requires one (hiriq, dagesh, shin/sin).
  { label: '\u05B8', mark: '\u05B8', title: 'קמץ' },
  { label: '\u05B7', mark: '\u05B7', title: 'פתח' },
  { label: '\u05B6', mark: '\u05B6', title: 'סגול' },
  { label: '\u05B5', mark: '\u05B5', title: 'צירי' },
  { label: 'א\u05B4', mark: '\u05B4', title: 'חיריק' },
  { label: '\u05B9', mark: '\u05B9', title: 'חולם' },
  { label: '\u05BB', mark: '\u05BB', title: 'קובוץ' },
  { label: '\u05B0', mark: '\u05B0', title: 'שווא' },
  { label: '\u05B2', mark: '\u05B2', title: 'חטף פתח' },
  { label: '\u05B1', mark: '\u05B1', title: 'חטף סגול' },
  { label: '\u05B3', mark: '\u05B3', title: 'חטף קמץ' },
  { label: 'ב\u05BC', mark: '\u05BC', title: 'דגש / שורוק' },
  { label: 'ש\u05C1', mark: '\u05C1', title: 'שי״ן ימנית' },
  { label: 'ש\u05C2', mark: '\u05C2', title: 'שי״ן שמאלית' },
  // Special niqqud — shown only when the special niqqud toggle is turned on.
  { label: '\u05C7', mark: '\u05C7', title: 'קמץ קטן', special: true },
  { label: 'נע', mark: '\u05C8', title: 'שווא נע (U+05C8 — מוסכמת IvriType לא תקנית)', special: true, wide: true },
  { label: 'חז', mark: '\u05C9', title: 'דגש חזק (U+05C9 — מוסכמת IvriType לא תקנית)', special: true, wide: true },
  { label: '\u05BF', mark: '\u05BF', title: 'רפה', special: true },
  { label: '\u05BD', mark: '\u05BD', title: 'מתג', special: true },
  { label: '\u05C6', mark: '\u05C6', title: 'נו״ן הפוכה (U+05C6)', special: true },
];

const POPOVER_FOCUSABLE =
  'button:not([disabled]), input:not([disabled]), [tabindex]:not([tabindex="-1"])';

function stripNikudForCompare(text: string): string {
  return text.replace(HEBREW_MARKS_RE, '');
}

export class NakdanModal {
  public element: HTMLElement;
  private callbacks: NakdanModalCallbacks;
  private isVisible = false;
  private modal: ModalController;
  private context: NakdanContext | null = null;
  private options: NakdanOptions = {
    engine: 'model',
    scope: 'activeFlow',
    onlyUnvocalized: true,
    preserveAcronyms: true,
    qamatsQatan: true,
    markShevaNa: false,
    shevaNaMode: 'ss06',
    mode: 'lashonHaKodesh',
  };
  private scratchpadText = 'בראשית ברא אלהים את השמים ואת הארץ, עיין ב״ב ע״ג וכו\' ואז שלום בית.';
  private previews: NakdanParagraphPreview[] = [];
  private totalWords = 0;
  private totalAmbiguous = 0;
  private totalAcronyms = 0;
  private totalClauses = 0;
  private exceptionsMap: Record<string, string> = {};
  private exceptionsText = '';
  private showExceptions = false;
  private showSpecialNiqqud = false;
  private editCounts: Record<string, Record<string, number>> = {};
  private readonly model = new NakdimonClient();
  /** The latest vocalization run; an earlier one that is still going gives way to it. */
  private runId = 0;
  private previewContainer: HTMLElement | null = null;
  private statsEl: HTMLElement | null = null;
  private nextAmbigBtn: HTMLButtonElement | null = null;
  private activePopover: HTMLElement | null = null;
  private activeAnchor: HTMLElement | null = null;
  private activeCoord: { pIdx: number; tIdx: number } | null = null;
  private pointerDownInsidePopover = false;
  private wordSpans = new Map<string, HTMLElement>();

  constructor(callbacks: NakdanModalCallbacks) {
    this.callbacks = callbacks;
    this.loadExceptions();
    this.loadEditCounts();
    this.element = el('div', 'tok-overlay tok-nakdan-overlay');

    // Capture-phase guard:
    // 1. Track pointer drags starting inside the popover so releasing outside never switches/closes words.
    // 2. While a word edit popover is open, clicks outside it only close the popover (never the modal).
    // 3. When manual edits exist, backdrop clicks will not discard edits accidentally.
    this.element.addEventListener(
      'mousedown',
      (e: MouseEvent) => {
        const target = e.target as Node | null;
        if (this.activePopover) {
          if (target && this.activePopover.contains(target)) {
            this.pointerDownInsidePopover = true;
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
          return;
        }
        if (target === this.element && this.getManualEditCount() > 0) {
          e.stopPropagation();
          e.preventDefault();
        }
      },
      true
    );

    document.addEventListener(
      'mouseup',
      () => {
        if (this.pointerDownInsidePopover) {
          setTimeout(() => {
            this.pointerDownInsidePopover = false;
          }, 0);
        }
      },
      true
    );

    window.addEventListener('resize', () => {
      if (this.isVisible && this.activePopover && this.activeAnchor) {
        this.repositionPopover();
      }
    });

    // Capture-phase keyboard handler for active word popover:
    // Escape closes only the popover, Tab cycles inside it, Alt+Arrows step between words.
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
        } else if (e.altKey && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
          e.preventDefault();
          e.stopPropagation();
          const isRtl = this.element.dir !== 'ltr';
          const forward = isRtl ? e.key === 'ArrowLeft' : e.key === 'ArrowRight';
          this.stepWord(forward ? 1 : -1, false);
        }
      },
      true
    );

    this.modal = new ModalController(
      this.element,
      () => {
        if (this.activePopover) {
          this.closePopover();
          return;
        }
        this.hide();
      },
      { closeOnBackdrop: true }
    );

    i18n.onChange(() => {
      if (this.isVisible) this.render();
    });
  }

  public setFontFamily(fontFamily?: string): void {
    const clean = (fontFamily || '').trim().replace(/["']/g, '');
    if (clean) {
      this.element.style.setProperty('--tok-nakdan-font', `"${clean}", var(--tok-font-hebrew-body)`);
    } else {
      this.element.style.removeProperty('--tok-nakdan-font');
    }
  }

  public show(context: NakdanContext): void {
    this.context = context;
    if (context.fontFamily) {
      this.setFontFamily(context.fontFamily);
    }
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
    this.runId++;
    this.model.dispose();
    this.isVisible = false;
    this.element.classList.remove('tok-open');
    this.modal.closed();
    this.callbacks.onClose?.();
  }

  private closePopover(): void {
    this.pointerDownInsidePopover = false;
    this.activeCoord = null;
    if (this.activeAnchor) {
      this.activeAnchor.classList.remove('tok-nakdan-word-active');
      this.activeAnchor = null;
    }
    if (this.activePopover) {
      this.activePopover.remove();
      this.activePopover = null;
    }
  }

  private loadExceptions(): void {
    try {
      const raw = localStorage.getItem(PERSONAL_DICT_STORAGE_KEY)
        || localStorage.getItem(LEGACY_EXCEPTIONS_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as Record<string, string>;
        if (parsed && typeof parsed === 'object') {
          this.exceptionsMap = parsed;
          this.exceptionsText = formatPersonalDictionaryText(parsed);
        }
      }
    } catch {
      this.exceptionsMap = {};
      this.exceptionsText = '';
    }
  }

  private persistPersonalDict(): void {
    this.exceptionsText = formatPersonalDictionaryText(this.exceptionsMap);
    try {
      localStorage.setItem(PERSONAL_DICT_STORAGE_KEY, JSON.stringify(this.exceptionsMap));
      localStorage.setItem(LEGACY_EXCEPTIONS_STORAGE_KEY, JSON.stringify(this.exceptionsMap));
    } catch {
      // Ignore storage quota errors
    }
  }

  private loadEditCounts(): void {
    try {
      const raw = localStorage.getItem(EDIT_COUNTS_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === 'object') {
          this.editCounts = parsed as Record<string, Record<string, number>>;
        }
      }
    } catch {
      this.editCounts = {};
    }
  }

  private persistEditCounts(): void {
    try {
      localStorage.setItem(EDIT_COUNTS_STORAGE_KEY, JSON.stringify(this.editCounts));
    } catch {
      // Ignore storage quota errors
    }
  }

  private saveExceptionsFromText(text: string): void {
    this.exceptionsText = text;
    this.exceptionsMap = parsePersonalDictionaryText(text);
    this.persistPersonalDict();
    this.applyPersonalDictToActivePreview();
  }

  private applyPersonalDictToActivePreview(onlyKey?: string): void {
    let ambigCount = 0;
    let changedAny = false;
    this.previews.forEach((p, pIdx) => {
      p.tokens.forEach((tok, tIdx) => {
        if (!tok.isHebrewWord) return;
        const baseKey = stripNikudForCompare(tok.original).trim();
        if (!onlyKey || baseKey === onlyKey) {
          const override = this.exceptionsMap[baseKey] ?? this.exceptionsMap[tok.original];
          if (override !== undefined) {
            const nextVal = override === '' ? tok.original : override;
            tok.vocalized = nextVal;
            tok.candidates = [nextVal, ...tok.candidates.filter((c) => c !== nextVal)];
            tok.isAmbiguous = false;
            tok.reason = 'מילון אישי';
            tok.manuallyEdited = true;
            const span = this.wordSpans.get(`${pIdx}:${tIdx}`);
            if (span) {
              span.textContent = nextVal;
              this.applyWordStateClasses(span, tok);
            }
            changedAny = true;
          }
        }
        if (tok.isAmbiguous && !tok.manuallyEdited) ambigCount += 1;
      });
    });
    if (changedAny) {
      this.totalAmbiguous = ambigCount;
      this.updateStatsLabel();
    }
  }

  private addWordException(bareWord: string, vocalized: string, silent = false): void {
    const cleanKey = stripNikudForCompare(bareWord).trim();
    if (!cleanKey) return;
    this.exceptionsMap[cleanKey] = vocalized;
    this.persistPersonalDict();
    this.applyPersonalDictToActivePreview(cleanKey);
    if (!silent) {
      this.callbacks.onToast?.(tf('nakdanExceptionSavedToast', { word: cleanKey }));
    }
  }

  private recordManualWordChoice(bareWord: string, chosenVocalized: string, initialVocalized?: string): void {
    const cleanKey = stripNikudForCompare(bareWord).trim();
    const chosen = chosenVocalized.trim();
    if (!cleanKey || !chosen || chosen === (initialVocalized ?? bareWord)) return;
    if (this.exceptionsMap[cleanKey] === chosen) return;
    const perWord = (this.editCounts[cleanKey] ||= {});
    perWord[chosen] = (perWord[chosen] || 0) + 1;
    this.persistEditCounts();
    if (perWord[chosen] >= AUTO_LEARN_THRESHOLD) {
      this.addWordException(cleanKey, chosen, true);
      this.callbacks.onToast?.(tf('nakdanAutoLearnedToast', { word: cleanKey }));
    }
  }

  private exportPersonalDict(): void {
    const count = Object.keys(this.exceptionsMap).length;
    const content = formatPersonalDictionaryText(this.exceptionsMap);
    try {
      const blob = new Blob(['\uFEFF' + content], { type: 'text/plain;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'typesetok-personal-dictionary.txt';
      document.body.appendChild(a);
      a.click();
      setTimeout(() => {
        a.remove();
        URL.revokeObjectURL(url);
      }, 500);
      this.callbacks.onToast?.(tf('nakdanDictExportedToast', { count }));
    } catch {
      this.callbacks.onToast?.(t('nakdanDictImportErrorToast'));
    }
  }

  private importPersonalDict(): void {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = '.txt,.tsv,.json';
    input.style.display = 'none';
    input.addEventListener('change', () => {
      const file = input.files?.[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = () => {
        try {
          const parsed = parsePersonalDictionaryText(String(reader.result || ''));
          const importedCount = Object.keys(parsed).length;
          this.exceptionsMap = { ...this.exceptionsMap, ...parsed };
          this.persistPersonalDict();
          this.applyPersonalDictToActivePreview();
          this.render();
          this.callbacks.onToast?.(tf('nakdanDictImportedToast', { count: importedCount }));
        } catch {
          this.callbacks.onToast?.(t('nakdanDictImportErrorToast'));
        }
      };
      reader.readAsText(file, 'utf-8');
    });
    document.body.appendChild(input);
    input.click();
    setTimeout(() => input.remove(), 1000);
  }

  private getManualEditCount(): number {
    let edited = 0;
    for (const p of this.previews) {
      for (const tok of p.tokens) {
        if (tok.isHebrewWord && tok.manuallyEdited) edited += 1;
      }
    }
    return edited;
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
      attrs: { 'data-keep-enabled': '', 'data-focus-key': 'close' }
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

    const engineRow = el('div', 'tok-nakdan-row');
    engineRow.appendChild(el('span', 'tok-nakdan-row-label', undefined, t('nakdanEngineLabel')));
    for (const engine of ['model', 'rules'] as const) {
      const lbl = el('label', 'tok-nakdan-radio-label');
      const radio = el('input', undefined, { type: 'radio', name: 'tok-nakdan-engine', 'data-focus-key': `engine-${engine}` });
      radio.checked = this.options.engine === engine;
      radio.addEventListener('change', () => {
        this.options.engine = engine;
        this.render();
        void this.runVocalize();
      });
      lbl.append(radio, t(engine === 'model' ? 'nakdanEngineModel' : 'nakdanEngineRules'));
      engineRow.appendChild(lbl);
    }
    controlsBox.appendChild(engineRow);
    const byRules = this.options.engine === 'rules';
    if (!byRules) controlsBox.appendChild(el('div', 'tok-nakdan-hint', undefined, t('nakdanModelHint')));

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
    if (byRules) controlsBox.appendChild(modeRow);

    const switches = el('div', 'tok-nakdan-switches');
    switches.appendChild(switchRow(t('nakdanOnlyUnvocalized'), this.options.onlyUnvocalized, (v) => {
      this.options.onlyUnvocalized = v;
      void this.runVocalize();
    }));
    switches.appendChild(switchRow(t('nakdanPreserveAcronyms'), this.options.preserveAcronyms, (v) => {
      this.options.preserveAcronyms = v;
      void this.runVocalize();
    }));
    switches.appendChild(switchRow(t('nakdanQamatsQatan'), this.options.qamatsQatan, (v) => {
      this.options.qamatsQatan = v;
      void this.runVocalize();
    }));
    if (byRules) switches.appendChild(switchRow(t('nakdanMarkShevaNa'), this.options.markShevaNa, (v) => {
      this.options.markShevaNa = v;
      this.render();
      void this.runVocalize();
    }));
    controlsBox.appendChild(switches);
    if (byRules && this.options.markShevaNa) {
      const snRow = el('div', 'tok-nakdan-row');
      for (const sn of [
        { id: 'ss06' as const, label: t('nakdanShevaNaSs06') },
        { id: 'unicode05c8' as const, label: t('nakdanShevaNaUnicode') },
      ]) {
        const lbl = el('label', 'tok-nakdan-radio-label');
        const radio = document.createElement('input');
        radio.type = 'radio';
        radio.name = 'tok-nakdan-shevana';
        radio.checked = this.options.shevaNaMode === sn.id;
        radio.addEventListener('change', () => {
          if (radio.checked) {
            this.options.shevaNaMode = sn.id;
            void this.runVocalize();
          }
        });
        lbl.append(radio, document.createTextNode(sn.label));
        snRow.appendChild(lbl);
      }
      controlsBox.appendChild(snRow);
    }

    const dictBar = el('div', 'tok-nakdan-dict-bar');
    const dictCount = Object.keys(this.exceptionsMap).length;
    const excToggle = button(
      tf(this.showExceptions ? 'nakdanDictToggleHide' : 'nakdanDictToggleShow', { count: dictCount }),
      {
        className: 'tok-btn tok-btn-ghost tok-btn-sm',
        onClick: () => {
          this.showExceptions = !this.showExceptions;
          this.render();
        },
      }
    );
    dictBar.appendChild(excToggle);
    const dictActions = el('div', 'tok-nakdan-dict-actions');
    dictActions.appendChild(button(t('nakdanDictImportBtn'), {
      className: 'tok-btn tok-btn-ghost tok-btn-sm',
      onClick: () => this.importPersonalDict(),
    }));
    dictActions.appendChild(button(t('nakdanDictExportBtn'), {
      className: 'tok-btn tok-btn-ghost tok-btn-sm',
      onClick: () => this.exportPersonalDict(),
    }));
    dictBar.appendChild(dictActions);
    controlsBox.appendChild(dictBar);
    if (this.showExceptions) {
      const excWrap = el('div', 'tok-nakdan-exceptions');
      excWrap.appendChild(el('div', 'tok-nakdan-hint', undefined, t('nakdanExceptionsLabel')));
      const excArea = document.createElement('textarea');
      excArea.className = 'tok-nakdan-scratchpad';
      excArea.rows = 3;
      excArea.dir = 'rtl';
      excArea.value = this.exceptionsText;
      excArea.placeholder = 'תורני = תּוֹרָנִי\nקיצורלדילוג';
      excArea.addEventListener('input', () => {
        this.saveExceptionsFromText(excArea.value);
      });
      excWrap.appendChild(excArea);
      controlsBox.appendChild(excWrap);
    }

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
    this.nextAmbigBtn = button(t('nakdanNextAmbiguousBtn'), {
      className: 'tok-btn tok-btn-ghost tok-btn-sm',
      onClick: () => this.stepWord(1, true),
    });
    actionBar.appendChild(this.nextAmbigBtn);

    this.statsEl = el('span', 'tok-nakdan-stats');
    this.updateStatsLabel();
    actionBar.appendChild(this.statsEl);
    body.appendChild(actionBar);

    const hintRow = el('div', 'tok-nakdan-hint-row');
    hintRow.appendChild(el('div', 'tok-nakdan-hint', undefined, t('nakdanClickWordHint')));
    const legend = el('div', 'tok-nakdan-legend');
    const ambItem = el('span', 'tok-nakdan-legend-item');
    ambItem.appendChild(el('span', 'tok-nakdan-legend-swatch is-ambiguous'));
    ambItem.appendChild(document.createTextNode(t(byRules ? 'nakdanLegendAmbiguous' : 'nakdanLegendUnsure')));
    const edItem = el('span', 'tok-nakdan-legend-item');
    edItem.appendChild(el('span', 'tok-nakdan-legend-swatch is-edited'));
    edItem.appendChild(document.createTextNode(t('nakdanLegendEdited')));
    const acrItem = el('span', 'tok-nakdan-legend-item');
    acrItem.appendChild(el('span', 'tok-nakdan-legend-swatch is-acronym'));
    acrItem.appendChild(document.createTextNode(t('nakdanLegendAcronym')));
    legend.append(ambItem, edItem, acrItem);
    hintRow.appendChild(legend);
    body.appendChild(hintRow);

    // Interactive Preview Container
    this.previewContainer = el('div', 'tok-nakdan-preview', { dir: 'rtl' });
    this.previewContainer.addEventListener('scroll', () => {
      if (this.activePopover && this.activeAnchor) {
        this.repositionPopover();
      }
    });
    this.renderPreviewTokens();
    body.appendChild(this.previewContainer);

    card.appendChild(body);

    // Footer
    const footer = el('div', 'tok-dialog-foot tok-nakdan-foot');
    footer.appendChild(button(t('textCleanupCancel'), {
      className: 'tok-btn tok-btn-secondary',
      attrs: { 'data-keep-enabled': '' },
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
    if (this.nextAmbigBtn) {
      this.nextAmbigBtn.disabled = this.totalAmbiguous === 0;
    }
    if (!this.statsEl) return;
    this.statsEl.innerHTML = '';
    this.statsEl.appendChild(
      document.createTextNode(
        tf(this.options.engine === 'model' ? 'nakdanStatsModel' : 'nakdanStatsV2', {
          words: this.totalWords,
          clauses: this.totalClauses,
          acronyms: this.totalAcronyms,
          ambiguous: this.totalAmbiguous,
        })
      )
    );
    const edited = this.getManualEditCount();
    if (edited > 0) {
      this.statsEl.appendChild(
        el('span', 'tok-nakdan-stats-edited', undefined, `(${tf('nakdanEditedCount', { edited })})`)
      );
    }
  }

  private setLoadingUi(loading: boolean): void {
    const buttons = this.element.querySelectorAll<HTMLButtonElement>('button');
    buttons.forEach((b) => {
      if (!b.classList.contains('tok-close') && !('keepEnabled' in b.dataset)) b.disabled = loading;
    });
    if (loading && this.statsEl) {
      this.statsEl.textContent = 'מנקד כעת...';
      this.statsEl.style.color = 'var(--tok-text-secondary)';
    }
  }

  private async runVocalize(): Promise<void> {
    const run = ++this.runId;
    this.closePopover();
    this.setLoadingUi(true);
    let fallback = false;
    try {
      const bridge = getHostBridge();
      const sourceItems = this.getSourceItems();
      const byModel = this.options.engine === 'model';
      const nextPreviews: NakdanParagraphPreview[] = [];
      let words = 0;
      let ambiguous = 0;
      let acronyms = 0;
      let clauses = 0;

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

        const res = bridge.vocalizeText
          ? await bridge.vocalizeText(item.text, {
              onlyUnvocalized: this.options.onlyUnvocalized,
              mode: this.options.mode,
              preserveAcronyms: this.options.preserveAcronyms,
              qamatsQatan: this.options.qamatsQatan,
              markShevaNa: this.options.markShevaNa,
              shevaNaMode: this.options.shevaNaMode,
              exceptions: this.exceptionsMap,
            })
          : vocalizeTextLocal(item.text, {
              onlyUnvocalized: this.options.onlyUnvocalized,
              mode: this.options.mode,
              preserveAcronyms: this.options.preserveAcronyms,
              qamatsQatan: this.options.qamatsQatan,
              markShevaNa: this.options.markShevaNa,
              shevaNaMode: this.options.shevaNaMode,
              exceptions: this.exceptionsMap,
            });
        words += res.wordsVocalized;
        ambiguous += res.ambiguousWords;
        acronyms += res.acronymsPreserved ?? 0;
        clauses += res.clausesCount ?? 0;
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
      }

      if (run !== this.runId) return;
      if (byModel) {
        const result = await this.pointWithModel(nextPreviews, run);
        if (run !== this.runId) return;
        fallback = !result;
        if (result) ({ words, ambiguous } = result);
        else this.options.engine = 'rules';
      }

      this.previews = nextPreviews;
      this.totalWords = words;
      this.totalAmbiguous = ambiguous;
      this.totalAcronyms = acronyms;
      this.totalClauses = clauses;
      this.updateStatsLabel();
      this.renderPreviewTokens();
    } catch (err) {
      if (run !== this.runId) return;
      const msg = err instanceof Error ? err.message : String(err);
      if (this.statsEl) {
        this.statsEl.textContent = `שגיאה בניקוד: ${msg}`;
        this.statsEl.style.color = 'var(--tok-status-error, #EF4444)';
      }
    } finally {
      if (run === this.runId) this.setLoadingUi(false);
    }
    if (fallback && run === this.runId) this.render();
  }

  /** Replaces the rule engine's points with the model's. Null when the model could not run. */
  private async pointWithModel(previews: NakdanParagraphPreview[], run: number): Promise<{ words: number; ambiguous: number } | null> {
    try {
      const pointings = await this.model.point(
        previews.map((p) => p.originalText),
        (done, total) => {
          if (this.statsEl && run === this.runId) this.statsEl.textContent = tf('nakdanProgress', { percent: Math.floor((done / total) * 100) });
        },
        () => run !== this.runId
      );
      if (!pointings) return null;
      let words = 0;
      let ambiguous = 0;
      previews.forEach((p, i) => {
        const result = applyPointing(p.tokens, pointings[i], {
          onlyUnvocalized: this.options.onlyUnvocalized,
          qamatsQatan: this.options.qamatsQatan,
          exceptions: this.exceptionsMap,
          reason: t('nakdanModelReason'),
          unsureReason: t('nakdanModelUnsure'),
        });
        words += result.words;
        ambiguous += result.unsure;
        for (const tok of p.tokens as NakdanToken[]) tok.initialVocalized = tok.vocalized;
      });
      return { words, ambiguous };
    } catch (err) {
      if (run === this.runId) {
        console.error('[NAKDAN] The vocalization model failed:', err);
        this.callbacks.onToast?.(t('nakdanModelError'));
      }
      return null;
    }
  }

  private async runStripNikud(): Promise<void> {
    this.closePopover();
    this.runId++;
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
    span.classList.toggle('tok-nakdan-word-acronym', !tok.manuallyEdited && Boolean(tok.isAcronym));
    span.classList.toggle('tok-nakdan-word-ambiguous', !tok.manuallyEdited && !tok.isAcronym && tok.isAmbiguous);
    if (tok.reason) {
      span.title = tok.reason;
    }
  }

  private renderPreviewTokens(): void {
    const container = this.previewContainer;
    if (!container) return;
    container.innerHTML = '';
    this.wordSpans.clear();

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
        this.wordSpans.set(`${pIdx}:${tIdx}`, span);
        span.addEventListener('click', (e) => {
          e.stopPropagation();
          if (this.pointerDownInsidePopover) return;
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

  private stepWord(delta: 1 | -1, ambiguousOnly: boolean): void {
    const words: Array<{ pIdx: number; tIdx: number; isAmbiguous: boolean }> = [];
    this.previews.forEach((p, pIdx) => {
      p.tokens.forEach((tok, tIdx) => {
        if (tok.isHebrewWord) {
          words.push({ pIdx, tIdx, isAmbiguous: tok.isAmbiguous && !tok.manuallyEdited });
        }
      });
    });
    if (words.length === 0) return;

    let currentIdx = -1;
    if (this.activeCoord) {
      currentIdx = words.findIndex(
        (w) => w.pIdx === this.activeCoord!.pIdx && w.tIdx === this.activeCoord!.tIdx
      );
    }

    for (let step = 1; step <= words.length; step++) {
      const idx = (currentIdx + delta * step + words.length * 2) % words.length;
      const candidate = words[idx];
      if (ambiguousOnly && !candidate.isAmbiguous) continue;
      const span = this.wordSpans.get(`${candidate.pIdx}:${candidate.tIdx}`);
      if (span) {
        span.scrollIntoView({ block: 'nearest' });
        this.openWordPopover(span, candidate.pIdx, candidate.tIdx, true);
      }
      return;
    }
  }

  private repositionPopover(): void {
    const pop = this.activePopover;
    const anchor = this.activeAnchor;
    if (!pop || !anchor) return;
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
  }

  private openWordPopover(
    anchor: HTMLElement,
    pIdx: number,
    tIdx: number,
    forceOpen = false
  ): void {
    if (!forceOpen && this.activeAnchor === anchor && this.activePopover) {
      this.closePopover();
      return;
    }
    this.closePopover();
    const tok = this.previews[pIdx]?.tokens[tIdx];
    if (!tok) return;

    this.activeAnchor = anchor;
    this.activeCoord = { pIdx, tIdx };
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
    if (tok.reason) {
      pop.appendChild(
        el('div', 'tok-nakdan-reason-chip', undefined, tf('nakdanReasonLabel', { reason: tok.reason }))
      );
    }

    const candButtons: Array<{ btn: HTMLButtonElement; value: string }> = [];
    const input = document.createElement('input');
    input.type = 'text';
    input.dir = 'rtl';
    input.className = 'tok-nakdan-manual-input';
    input.value = tok.vocalized;
    input.placeholder = t('nakdanManualPlaceholder');

    const baseWarnEl = el('div', 'tok-nakdan-base-warn', undefined, t('nakdanBaseChangedWarn'));
    const syncBaseWarning = (value: string) => {
      const sameBase = stripNikudForCompare(value) === stripNikudForCompare(tok.original);
      baseWarnEl.style.display = sameBase ? 'none' : 'block';
    };
    syncBaseWarning(tok.vocalized);

    const updateTokenValue = (nextValue: string) => {
      tok.vocalized = nextValue;
      tok.manuallyEdited = nextValue !== (tok.initialVocalized ?? tok.original);
      anchor.textContent = nextValue;
      this.applyWordStateClasses(anchor, tok);
      this.updateStatsLabel();
      syncBaseWarning(nextValue);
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
          this.recordManualWordChoice(tok.original, cand, tok.initialVocalized);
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
      if (e.key === 'Enter' && e.shiftKey) {
        e.preventDefault();
        e.stopPropagation();
        this.stepWord(1, true);
      } else if (e.key === 'Enter') {
        e.preventDefault();
        e.stopPropagation();
        this.recordManualWordChoice(tok.original, input.value, tok.initialVocalized);
        this.closePopover();
        anchor.focus();
      }
    });
    pop.appendChild(input);
    pop.appendChild(baseWarnEl);

    // Nikud palette header with "Special niqqud" toggle
    const palHead = el('div', 'tok-nakdan-palette-head');
    palHead.appendChild(el('span', undefined, undefined, t('nakdanPaletteLabel')));
    const specialLbl = el('label', 'tok-nakdan-special-toggle');
    const specialChk = document.createElement('input');
    specialChk.type = 'checkbox';
    specialChk.checked = this.showSpecialNiqqud;
    specialLbl.append(specialChk, document.createTextNode(t('nakdanSpecialNiqqudToggle')));
    palHead.appendChild(specialLbl);
    pop.appendChild(palHead);

    // Nikud palette (prevent mousedown default so input keeps focus & selection)
    const palette = el('div', 'tok-nakdan-palette');
    const renderPaletteButtons = () => {
      palette.innerHTML = '';
      for (const nb of NIKUD_BUTTONS) {
        if (nb.special && !this.showSpecialNiqqud) continue;
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'tok-nakdan-mark-btn'
          + (nb.special ? ' is-special' : '')
          + (nb.wide ? ' is-wide' : '');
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
    };
    specialChk.addEventListener('change', () => {
      this.showSpecialNiqqud = specialChk.checked;
      renderPaletteButtons();
      this.repositionPopover();
    });
    renderPaletteButtons();
    pop.appendChild(palette);

    // Word navigation row (Prev / Next Ambiguous / Next)
    const navRow = el('div', 'tok-nakdan-popover-nav');
    const prevBtn = button(t('nakdanPrevWordBtn'), {
      className: 'tok-btn tok-btn-ghost tok-btn-sm',
      onClick: () => this.stepWord(-1, false),
    });
    const nextAmbBtn = button(t('nakdanNextAmbiguousBtn'), {
      className: 'tok-btn tok-btn-ghost tok-btn-sm',
      onClick: () => this.stepWord(1, true),
    });
    nextAmbBtn.disabled = this.totalAmbiguous === 0;
    const nextBtn = button(t('nakdanNextWordBtn'), {
      className: 'tok-btn tok-btn-ghost tok-btn-sm',
      onClick: () => this.stepWord(1, false),
    });
    navRow.append(prevBtn, nextAmbBtn, nextBtn);
    pop.appendChild(navRow);

    // Footer actions: Clear word nikud / Reset / Confirm
    const popFoot = el('div', 'tok-nakdan-popover-foot');
    const leftActions = el('div', 'tok-nakdan-popover-actions');
    const clearWordBtn = button(t('nakdanStripWordNikud'), {
      className: 'tok-btn tok-btn-ghost tok-btn-sm',
      onClick: () => {
        const stripped = stripNikudForCompare(input.value);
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
    const saveExcBtn = button(t('nakdanAddExceptionBtn'), {
      className: 'tok-btn tok-btn-ghost tok-btn-sm',
      onClick: () => {
        this.addWordException(tok.original, input.value);
      },
    });
    leftActions.append(clearWordBtn, resetWordBtn, saveExcBtn);

    const confirmBtn = button(t('nakdanConfirmWord'), {
      className: 'tok-btn tok-btn-primary tok-btn-sm',
      onClick: () => {
        this.recordManualWordChoice(tok.original, input.value, tok.initialVocalized);
        this.closePopover();
        anchor.focus();
      },
    });
    popFoot.append(leftActions, confirmBtn);
    pop.appendChild(popFoot);

    // Mount inside this.element so it stays within the modal overlay boundary
    this.element.appendChild(pop);
    this.activePopover = pop;

    this.repositionPopover();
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
