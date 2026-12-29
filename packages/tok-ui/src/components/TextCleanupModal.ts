import { t, tf, i18n } from '../i18n';
import { el, icon, iconButton, button, switchRow } from '../ui';
import { ModalController } from './ModalController';
import { CleanupOptions, DEFAULT_CLEANUP_OPTIONS, analyzeParagraphs } from '../engine/textCleanup';
import type { StoryParagraph } from 'tok-story-editor';

export type ProofCategory = 'pairs' | 'spaces' | 'geresh' | 'maqaf' | 'niqqud' | 'divine';

export interface ProofIssue {
  key: string;
  category: ProofCategory;
  paraId: string;
  snippet: string;
  suggestion: string;
  fixedText?: string;
}

export interface TextCleanupContext {
  activeFlowId: string;
  activeFlowDisplayName: string;
  getParagraphs: (scope: 'activeFlow' | 'allFlows') => StoryParagraph[];
  initialOptions?: Partial<CleanupOptions>;
}

export interface TextCleanupModalCallbacks {
  onApply: (options: CleanupOptions) => void;
  onOptionsChange?: (options: CleanupOptions) => void;
  onFixParagraph?: (paraId: string, newText: string) => void;
  onJumpToParagraph?: (paraId: string) => void;
  onClose?: () => void;
}

const PROOF_CATEGORIES: { id: ProofCategory; label: string }[] = [
  { id: 'pairs', label: 'סוגריים שלא נסגרו' },
  { id: 'spaces', label: 'רווחים וסימני פיסוק' },
  { id: 'geresh', label: 'גרש וגרשיים' },
  { id: 'maqaf', label: 'מקף במקום מקף עליון' },
  { id: 'niqqud', label: 'ניקוד שבור' },
  { id: 'divine', label: 'שם ה׳ כתוב במלואו' }
];

interface CleanupRefs {
  catButtons: Map<ProofCategory, { btn: HTMLButtonElement; countEl: HTMLElement }>;
  divineSwitch: HTMLButtonElement | null;
  listTitle: HTMLElement;
  listItems: HTMLElement;
  listCol: HTMLElement;
  activeFlowLabelEl: HTMLElement;
  activeRadioInput: HTMLInputElement;
  allRadioInput: HTMLInputElement;
  optionSwitches: Map<string, HTMLButtonElement | null>;
  delimRow: HTMLElement;
  delimSelect: HTMLSelectElement;
}

export class TextCleanupModal {
  public element: HTMLElement;
  private callbacks: TextCleanupModalCallbacks;
  private isVisible = false;
  private modal: ModalController;
  private context: TextCleanupContext | null = null;
  private options: CleanupOptions = { ...DEFAULT_CLEANUP_OPTIONS };
  private summaryEl: HTMLElement | null = null;
  private activeCategory: ProofCategory = 'pairs';
  private checkDivineNames = true;
  private ignoredKeys: Set<string> = new Set();
  private mountedLang = '';
  private refs: CleanupRefs | null = null;

  constructor(callbacks: TextCleanupModalCallbacks) {
    this.callbacks = callbacks;
    this.element = el('div', 'tok-overlay tok-cleanup-overlay');
    this.modal = new ModalController(this.element, () => this.hide(), { closeOnBackdrop: true });

    i18n.onChange(() => {
      if (this.isVisible) {
        this.ensureMounted(true);
        this.syncOptions();
        this.updateProofColumns();
        this.updateLiveSummary();
      }
    });
  }

  public show(context: TextCleanupContext): void {
    this.context = context;
    this.options = {
      ...DEFAULT_CLEANUP_OPTIONS,
      ...(context.initialOptions || {})
    };
    this.isVisible = true;
    this.element.classList.add('tok-open');
    this.ensureMounted(false);
    this.syncOptions();
    this.updateProofColumns();
    this.updateLiveSummary();
    this.modal.opened();
  }

  public hide(): void {
    if (!this.isVisible) return;
    this.isVisible = false;
    this.element.classList.remove('tok-open');
    this.modal.closed();
    this.callbacks.onOptionsChange?.({ ...this.options });
    this.callbacks.onClose?.();
  }

  private ensureMounted(forceRebuild: boolean): void {
    const lang = i18n.getLanguage();
    if (!forceRebuild && this.refs && this.mountedLang === lang) return;
    const focusKey = forceRebuild ? this.modal.captureFocus() : null;
    this.mountedLang = lang;
    this.element.innerHTML = '';
    const isEn = lang === 'en';
    this.element.dir = isEn ? 'ltr' : 'rtl';

    const card = el('div', 'tok-dialog tok-cleanup-card');
    card.style.width = '980px';
    card.style.maxWidth = '95vw';
    card.style.maxHeight = '90vh';
    card.style.display = 'flex';
    card.style.flexDirection = 'column';

    const head = el('div', 'tok-dialog-head');
    const headText = el('div', 'tok-dialog-head-text');
    headText.appendChild(el('h2', undefined, { 'data-modal-title': '' }, t('textCleanupTitle')));
    headText.appendChild(el('p', 'tok-dialog-subtitle', undefined, t('textCleanupSubtitle')));
    head.appendChild(headText);
    head.appendChild(iconButton('close', t('textCleanupCancel'), () => this.hide(), {
      attrs: { 'data-focus-key': 'close' }
    }));
    card.appendChild(head);

    const body = el('div', 'tok-dialog-body tok-proof-grid');

    const catCol = el('div', 'tok-proof-col tok-proof-cat-list', { 'data-scroll-key': 'cleanup-cats' });
    catCol.appendChild(el('strong', undefined, { style: 'font-size:12px;color:var(--tok-text-secondary);margin-bottom:4px;' }, 'קטגוריות הגהה'));

    const catButtons = new Map<ProofCategory, { btn: HTMLButtonElement; countEl: HTMLElement }>();
    for (const cat of PROOF_CATEGORIES) {
      const btn = el('button', 'tok-proof-cat-btn', {
        type: 'button',
        'aria-pressed': String(this.activeCategory === cat.id),
        'data-focus-key': `cat-${cat.id}`
      }) as HTMLButtonElement;
      btn.appendChild(el('span', undefined, undefined, cat.label));
      const countEl = el('span', 'tok-proof-count', undefined, '0');
      btn.appendChild(countEl);
      btn.addEventListener('click', () => {
        if (this.activeCategory === cat.id) return;
        this.activeCategory = cat.id;
        this.updateProofColumns();
      });
      catButtons.set(cat.id, { btn, countEl });
      catCol.appendChild(btn);
    }

    const divineWrap = el('div', undefined, { style: 'margin-top:8px;padding-top:8px;border-top:1px solid var(--tok-border-subtle);' });
    const divineRow = switchRow('בדוק שמות ה׳', this.checkDivineNames, (on) => {
      this.checkDivineNames = on;
      this.updateProofColumns();
    }, { focusKey: 'check-divine' });
    divineWrap.appendChild(divineRow);
    catCol.appendChild(divineWrap);
    body.appendChild(catCol);

    const listCol = el('div', 'tok-proof-col tok-proof-issue-list', { 'data-scroll-key': 'cleanup-issues' });
    const listHead = el('div', undefined, { style: 'display:flex;align-items:center;justify-content:space-between;' });
    const listTitle = el('strong', undefined, { style: 'font-size:13px;' });
    listHead.appendChild(listTitle);
    listCol.appendChild(listHead);
    const listItems = el('div', undefined, { style: 'display:flex;flex-direction:column;gap:8px;' });
    listCol.appendChild(listItems);
    body.appendChild(listCol);

    const optCol = el('div', 'tok-proof-col tok-proof-opt-col', { 'data-scroll-key': 'cleanup-opts' });

    const scopeBox = el('div', 'tok-cleanup-section', {
      style: 'background:var(--tok-bg-surface-2);border:1px solid var(--tok-border-subtle);border-radius:6px;padding:10px 14px;display:flex;flex-direction:column;gap:8px;'
    });
    scopeBox.appendChild(el('span', undefined, { style: 'font-weight:600;font-size:12px;color:var(--tok-text-primary);' }, t('textCleanupScope')));

    const scopeRow = el('div', undefined, { style: 'display:flex;flex-wrap:wrap;gap:10px 16px;font-size:12px;' });
    const activeRadio = this.createRadio('tok-cleanup-scope', 'activeFlow', this.options.scope === 'activeFlow', '', (v) => {
      if (v) {
        this.options.scope = 'activeFlow';
        this.updateProofColumns();
        this.updateLiveSummary();
      }
    }, 'scope-active');
    const allRadio = this.createRadio('tok-cleanup-scope', 'allFlows', this.options.scope === 'allFlows', t('textCleanupScopeAll'), (v) => {
      if (v) {
        this.options.scope = 'allFlows';
        this.updateProofColumns();
        this.updateLiveSummary();
      }
    }, 'scope-all');
    scopeRow.appendChild(activeRadio.wrapper);
    scopeRow.appendChild(allRadio.wrapper);
    scopeBox.appendChild(scopeRow);
    optCol.appendChild(scopeBox);

    const cleanupsBox = el('div', 'tok-cleanup-section', {
      style: 'display:flex;flex-direction:column;gap:6px;'
    });
    const optionSwitches = new Map<string, HTMLButtonElement | null>();
    const addOptSwitch = (key: string, label: string, initial: boolean, onChange: (val: boolean) => void, description?: string) => {
      const row = switchRow(label, initial, onChange, { focusKey: key, description });
      optionSwitches.set(key, row.querySelector<HTMLButtonElement>('[role="switch"]'));
      return row;
    };

    cleanupsBox.appendChild(addOptSwitch('opt-double-spaces', t('textCleanupDoubleSpaces'), this.options.cleanDoubleSpaces, (val) => {
      this.options.cleanDoubleSpaces = val;
      this.updateLiveSummary();
    }));
    cleanupsBox.appendChild(addOptSwitch('opt-before-punct', t('textCleanupSpacesBeforePunct'), this.options.cleanSpacesBeforePunct, (val) => {
      this.options.cleanSpacesBeforePunct = val;
      this.updateLiveSummary();
    }));
    cleanupsBox.appendChild(addOptSwitch('opt-after-punct', t('textCleanupSpacesAfterPunct'), this.options.ensureSpaceAfterPunct, (val) => {
      this.options.ensureSpaceAfterPunct = val;
      this.updateLiveSummary();
    }));
    cleanupsBox.appendChild(addOptSwitch('opt-quotes', t('textCleanupQuotes'), this.options.normalizeQuotesAndGeresh, (val) => {
      this.options.normalizeQuotesAndGeresh = val;
      this.updateLiveSummary();
    }));
    cleanupsBox.appendChild(addOptSwitch('opt-empty-paras', t('textCleanupEmptyParagraphs'), this.options.collapseEmptyParagraphs, (val) => {
      this.options.collapseEmptyParagraphs = val;
      this.updateLiveSummary();
    }));
    optCol.appendChild(cleanupsBox);

    const diburBox = el('div', 'tok-cleanup-section', {
      style: 'background:var(--tok-bg-surface-2);border:1px solid var(--tok-border-subtle);border-radius:6px;padding:12px 14px;display:flex;flex-direction:column;gap:10px;min-width:0;box-sizing:border-box;'
    });
    const delimRow = el('div', undefined, {
      style: `display:${this.options.boldDiburHaMatchil ? 'flex' : 'none'};flex-wrap:wrap;align-items:center;gap:8px;font-size:12px;padding-top:4px;min-width:0;width:100%;`
    });
    diburBox.appendChild(addOptSwitch('opt-dibur', t('textCleanupDiburTitle'), this.options.boldDiburHaMatchil, (val) => {
      this.options.boldDiburHaMatchil = val;
      delimRow.style.display = val ? 'flex' : 'none';
      this.updateLiveSummary();
    }, t('textCleanupDiburDesc')));

    delimRow.appendChild(el('span', undefined, { style: 'color:var(--tok-text-muted);' }, t('textCleanupDelimiter')));
    const delimSelect = el('select', 'tok-select tok-select-sm', {
      'data-focus-key': 'dibur-delimiter',
      style: 'background-color:var(--tok-bg-surface-1);color:var(--tok-text-primary);border:1px solid var(--tok-border-subtle);border-radius:4px;padding-inline:8px 26px;font-size:12px;flex:1 1 160px;min-width:0;max-width:100%;width:100%;box-sizing:border-box;'
    }) as HTMLSelectElement;
    const delims: { id: CleanupOptions['diburDelimiter']; label: string }[] = [
      { id: 'any', label: t('textCleanupDelimAny') },
      { id: 'period', label: t('textCleanupDelimPeriod') },
      { id: 'colon', label: t('textCleanupDelimColon') },
      { id: 'dash', label: t('textCleanupDelimDash') }
    ];
    for (const d of delims) {
      const opt = el('option', undefined, { value: d.id }, d.label) as HTMLOptionElement;
      if (d.id === this.options.diburDelimiter) opt.selected = true;
      delimSelect.appendChild(opt);
    }
    delimSelect.addEventListener('change', () => {
      this.options.diburDelimiter = delimSelect.value as CleanupOptions['diburDelimiter'];
      this.updateLiveSummary();
    });
    delimRow.appendChild(delimSelect);
    diburBox.appendChild(delimRow);
    optCol.appendChild(diburBox);

    const sacredBox = el('div', 'tok-cleanup-section', {
      style: 'background:var(--tok-bg-surface-2);border:1px solid var(--tok-border-subtle);border-radius:6px;padding:12px 14px;display:flex;flex-direction:column;gap:8px;'
    });
    const sacredResults = el('div', undefined, { style: 'font-size:12px;color:var(--tok-text-secondary);display:flex;flex-direction:column;gap:4px;max-height:140px;overflow:auto;' });
    let spellcheckOn = document.documentElement.dataset.sacredSpellcheck === 'on';
    let continuityOn = true;
    const dictKey = 'tok.personalDictionary';
    let personalDict = '';
    try {
      personalDict = localStorage.getItem(dictKey) || '';
    } catch {
      personalDict = '';
    }

    sacredBox.appendChild(switchRow('בדיקת איות עברי/ארמי/ר"ת (כבוי כברירת מחדל בספרי קודש)', spellcheckOn, (checked) => {
      spellcheckOn = checked;
      document.documentElement.dataset.sacredSpellcheck = checked ? 'on' : 'off';
    }, { description: 'משתמש במילון ארמי וראשי תיבות מובנה + מילון אישי', focusKey: 'sacred-spellcheck' }));

    sacredBox.appendChild(switchRow('בדיקת רציפות סימנים, פרקים וסעיפים', continuityOn, (checked) => {
      continuityOn = checked;
    }, { focusKey: 'sacred-continuity' }));

    const dictRow = el('div', undefined, { style: 'display:flex;gap:6px;align-items:center;' });
    const dictInput = el('input', 'tok-input', {
      type: 'text',
      value: personalDict,
      placeholder: 'מילון אישי (מילים/ר"ת מופרד בפסיק)',
      'data-focus-key': 'sacred-dict',
      style: 'flex:1;font-size:12px;'
    }) as HTMLInputElement;
    dictInput.onchange = () => {
      personalDict = dictInput.value;
      try {
        localStorage.setItem(dictKey, personalDict);
      } catch {
        // ignore storage errors
      }
    };
    dictRow.appendChild(dictInput);
    sacredBox.appendChild(dictRow);

    sacredBox.appendChild(button('סרוק הגהת קודש, רציפות ואיות', {
      className: 'tok-btn tok-btn-secondary tok-btn-sm',
      attrs: { 'data-focus-key': 'sacred-scan' },
      onClick: async () => {
        const paras = this.context?.getParagraphs('allFlows') ?? [];
        const dictList = dictInput.value.split(/[,;\n]/).map((s) => s.trim()).filter(Boolean);
        sacredResults.innerHTML = '';

        const bridge = (await import('../platform/hostBridge')).getHostBridge();
        if (bridge?.proofreadSacredText && this.context) {
          try {
            const fakeDoc = {
              metadata: { title: 'Document', progression: 'Rtl' },
              sections: [{
                id: '00000000-0000-0000-0000-000000000001',
                title: 'Main',
                master_page_id: 'default',
                flows: [{
                  id: 'main',
                  flow_type: 'Main',
                  paragraphs: paras.map((p, idx) => ({
                    id: (p as { id?: string }).id || `00000000-0000-0000-0000-${String(idx + 1).padStart(12, '0')}`,
                    fractional_index: String(idx + 1).padStart(4, '0'),
                    style_id: 'default',
                    text: (p as { text?: string }).text || '',
                    spans: [],
                    style_patches: [],
                    is_empty: !((p as { text?: string }).text || '').trim(),
                  })),
                }],
              }],
            };
            const issues = await bridge.proofreadSacredText(fakeDoc, {
              check_divine_names: true,
              check_double_spaces: true,
              check_unbalanced_parens: true,
              check_unbalanced_quotes: true,
              check_space_before_punct: true,
              check_continuity: continuityOn,
              check_spellcheck: spellcheckOn,
              personal_dictionary: dictList,
            });
            if (!issues.length) {
              sacredResults.appendChild(el('span', undefined, undefined, 'לא נמצאו בעיות הגהה או רציפות.'));
            } else {
              sacredResults.appendChild(el('strong', undefined, undefined, `נמצאו ${issues.length} ממצאים:`));
              for (const iss of issues.slice(0, 30)) {
                sacredResults.appendChild(el('div', undefined, undefined, `• [${iss.kind}] ${iss.message}`));
              }
            }
            return;
          } catch {
            // fallback below
          }
        }

        const divineRe = /יהוה|אלוהים|אלהים|צבאות|שדי/;
        let divineCount = 0;
        let parenMismatch = 0;
        for (const p of paras) {
          const txt = (p as { text?: string }).text || '';
          if (divineRe.test(txt)) divineCount++;
          const o = (txt.match(/\(/g) || []).length;
          const c = (txt.match(/\)/g) || []).length;
          if (o !== c) parenMismatch++;
        }
        sacredResults.appendChild(el('span', undefined, undefined,
          `נמצאו ${divineCount} פסקאות עם שמות קודש לבדיקה, ו-${parenMismatch} פסקאות עם סוגריים לא מאוזנים.`));
      }
    }));
    sacredBox.appendChild(sacredResults);
    optCol.appendChild(sacredBox);

    this.summaryEl = el('div', 'tok-cleanup-summary', {
      style: 'font-size:12px;color:var(--tok-text-secondary);background:var(--tok-bg-surface-2);border-radius:4px;padding:8px 12px;display:flex;align-items:center;gap:8px;'
    });
    optCol.appendChild(this.summaryEl);
    body.appendChild(optCol);

    card.appendChild(body);

    const footer = el('div', 'tok-dialog-foot', {
      style: 'height:auto;min-height:58px;padding:12px 22px;border-top:1px solid var(--tok-border-subtle);display:flex;justify-content:flex-end;gap:10px;'
    });
    footer.appendChild(button(t('textCleanupCancel'), {
      className: 'tok-btn tok-btn-ghost tok-btn-sm',
      attrs: { 'data-focus-key': 'cancel' },
      onClick: () => this.hide()
    }));
    footer.appendChild(button(t('textCleanupApply'), {
      className: 'tok-btn tok-btn-primary tok-btn-sm',
      icon: 'sparkle',
      iconSize: 14,
      attrs: { 'data-focus-key': 'apply' },
      onClick: () => {
        this.callbacks.onApply({ ...this.options });
        this.hide();
      }
    }));
    card.appendChild(footer);
    this.element.appendChild(card);

    this.refs = {
      catButtons,
      divineSwitch: divineRow.querySelector<HTMLButtonElement>('[role="switch"]'),
      listTitle,
      listItems,
      listCol,
      activeFlowLabelEl: activeRadio.labelEl,
      activeRadioInput: activeRadio.input,
      allRadioInput: allRadio.input,
      optionSwitches,
      delimRow,
      delimSelect
    };
    this.modal.afterRender(focusKey);
  }

  private syncOptions(): void {
    const r = this.refs;
    if (!r) return;
    r.activeFlowLabelEl.textContent = `${t('textCleanupScopeActive')} (${this.context?.activeFlowDisplayName || ''})`;
    r.activeRadioInput.checked = this.options.scope === 'activeFlow';
    r.allRadioInput.checked = this.options.scope === 'allFlows';
    r.divineSwitch?.setAttribute('aria-checked', String(this.checkDivineNames));
    r.optionSwitches.get('opt-double-spaces')?.setAttribute('aria-checked', String(this.options.cleanDoubleSpaces));
    r.optionSwitches.get('opt-before-punct')?.setAttribute('aria-checked', String(this.options.cleanSpacesBeforePunct));
    r.optionSwitches.get('opt-after-punct')?.setAttribute('aria-checked', String(this.options.ensureSpaceAfterPunct));
    r.optionSwitches.get('opt-quotes')?.setAttribute('aria-checked', String(this.options.normalizeQuotesAndGeresh));
    r.optionSwitches.get('opt-empty-paras')?.setAttribute('aria-checked', String(this.options.collapseEmptyParagraphs));
    r.optionSwitches.get('opt-dibur')?.setAttribute('aria-checked', String(this.options.boldDiburHaMatchil));
    r.delimRow.style.display = this.options.boldDiburHaMatchil ? 'flex' : 'none';
    r.delimSelect.value = this.options.diburDelimiter;
  }

  private updateProofColumns(): void {
    const r = this.refs;
    if (!r) return;
    const issuesByCat = this.scanProofIssues();

    for (const cat of PROOF_CATEGORIES) {
      const entry = r.catButtons.get(cat.id);
      if (!entry) continue;
      const isActive = this.activeCategory === cat.id;
      entry.btn.className = `tok-proof-cat-btn${isActive ? ' is-active' : ''}`;
      entry.btn.setAttribute('aria-pressed', String(isActive));
      entry.countEl.textContent = String((issuesByCat[cat.id] || []).length);
    }

    const catIssues = issuesByCat[this.activeCategory] || [];
    const activeLabel = PROOF_CATEGORIES.find((c) => c.id === this.activeCategory)?.label || '';
    r.listTitle.textContent = `${activeLabel} (${catIssues.length})`;

    const prevTop = Number(r.listCol.scrollTop) || 0;
    const frag = document.createDocumentFragment();
    if (catIssues.length === 0) {
      frag.appendChild(el('div', undefined, {
        style: 'padding:28px 16px;text-align:center;color:var(--tok-text-muted);font-size:13px;background:var(--tok-bg-surface-2);border-radius:8px;'
      }, 'לא נמצאו ממצאים בקטגוריה זו.'));
    } else {
      for (const issue of catIssues) {
        const item = el('div', 'tok-proof-issue-card');
        item.appendChild(el('div', 'tok-proof-snippet', undefined, issue.snippet));
        item.appendChild(el('div', 'tok-proof-suggestion', undefined, `הצעה: ${issue.suggestion}`));
        const acts = el('div', undefined, { style: 'display:flex;align-items:center;gap:6px;margin-top:4px;flex-wrap:wrap;' });
        if (issue.fixedText !== undefined && this.callbacks.onFixParagraph) {
          acts.appendChild(button('החל תיקון', {
            className: 'tok-btn tok-btn-xs tok-btn-primary',
            attrs: { 'data-focus-key': `fix-${issue.key}` },
            onClick: () => {
              this.callbacks.onFixParagraph?.(issue.paraId, issue.fixedText!);
              this.updateProofColumns();
              this.updateLiveSummary();
            }
          }));
        }
        if (this.callbacks.onJumpToParagraph) {
          acts.appendChild(button('קפוץ לפסקה', {
            className: 'tok-btn tok-btn-xs tok-btn-ghost',
            attrs: { 'data-focus-key': `jump-${issue.key}` },
            onClick: () => {
              this.callbacks.onJumpToParagraph?.(issue.paraId);
              this.hide();
            }
          }));
        }
        acts.appendChild(button('התעלם בספר זה', {
          className: 'tok-btn tok-btn-xs tok-btn-secondary',
          attrs: { 'data-focus-key': `ignore-${issue.key}` },
          onClick: () => {
            this.ignoredKeys.add(issue.key);
            this.updateProofColumns();
          }
        }));
        item.appendChild(acts);
        frag.appendChild(item);
      }
    }
    r.listItems.replaceChildren(frag);
    r.listCol.scrollTop = prevTop;
  }

  private scanProofIssues(): Record<ProofCategory, ProofIssue[]> {
    const out: Record<ProofCategory, ProofIssue[]> = {
      pairs: [], spaces: [], geresh: [], maqaf: [], niqqud: [], divine: []
    };
    const paras = this.context?.getParagraphs(this.options.scope) ?? [];
    const divineRe = /יהוה|אלוהים|אלהים|צבאות|שדי/;
    const maqafRe = /([\u0590-\u05FF])-([\u0590-\u05FF])/g;
    const gereshRe = /([\u0590-\u05FF])['"]/g;
    const doubleSpaceRe = /  +/;
    const brokenNiqqudRe = /[\u0591-\u05C7]{4,}/;

    for (const p of paras) {
      const paraId = (p as { id?: string }).id || '';
      const txt = (p as { text?: string }).text || '';
      if (!txt.trim()) continue;
      const snip = txt.length > 90 ? `${txt.slice(0, 90)}…` : txt;

      const openP = (txt.match(/\(/g) || []).length;
      const closeP = (txt.match(/\)/g) || []).length;
      if (openP !== closeP) {
        const key = `pairs:${paraId}`;
        if (!this.ignoredKeys.has(key)) {
          out.pairs.push({ key, category: 'pairs', paraId, snippet: snip, suggestion: 'בדוק וסגור סוגריים חסרים' });
        }
      }

      if (doubleSpaceRe.test(txt) || /\s+[,.;:!?]/.test(txt)) {
        const key = `spaces:${paraId}`;
        if (!this.ignoredKeys.has(key)) {
          const fixed = txt.replace(/ {2,}/g, ' ').replace(/\s+([,.;:!?])/g, '$1');
          out.spaces.push({ key, category: 'spaces', paraId, snippet: snip, suggestion: 'נקה רווחים כפולים או לפני פיסוק', fixedText: fixed });
        }
      }

      if (gereshRe.test(txt)) {
        const key = `geresh:${paraId}`;
        if (!this.ignoredKeys.has(key)) {
          const fixed = txt
            .replace(/([\u0590-\u05FF])"([\u0590-\u05FF])/g, '$1״$2')
            .replace(/([\u0590-\u05FF])'/g, '$1׳');
          out.geresh.push({ key, category: 'geresh', paraId, snippet: snip, suggestion: 'החלף בגרש (׳) וגרשיים (״) תקניים', fixedText: fixed });
        }
      }

      if (maqafRe.test(txt)) {
        const key = `maqaf:${paraId}`;
        if (!this.ignoredKeys.has(key)) {
          const fixed = txt.replace(/([\u0590-\u05FF])-([\u0590-\u05FF])/g, '$1־$2');
          out.maqaf.push({ key, category: 'maqaf', paraId, snippet: snip, suggestion: 'החלף למקף עליון (־)', fixedText: fixed });
        }
      }

      if (brokenNiqqudRe.test(txt)) {
        const key = `niqqud:${paraId}`;
        if (!this.ignoredKeys.has(key)) {
          out.niqqud.push({ key, category: 'niqqud', paraId, snippet: snip, suggestion: 'רצף ניקוד חריג — בדוק את סדר הניקוד' });
        }
      }

      if (this.checkDivineNames && divineRe.test(txt)) {
        const key = `divine:${paraId}`;
        if (!this.ignoredKeys.has(key)) {
          const fixed = txt.replace(/יהוה/g, 'ה׳').replace(/אלו?הים/g, 'אלקים');
          out.divine.push({ key, category: 'divine', paraId, snippet: snip, suggestion: 'החלף לקיצור מקובל (ה׳ / אלקים)', fixedText: fixed });
        }
      }
    }
    return out;
  }

  private createRadio(
    name: string,
    value: string,
    checked: boolean,
    label: string,
    onChange: (checked: boolean) => void,
    focusKey?: string
  ): { wrapper: HTMLElement; input: HTMLInputElement; labelEl: HTMLElement } {
    const wrapper = el('label', undefined, { style: 'display:inline-flex;align-items:center;gap:6px;cursor:pointer;' });
    const input = el('input', undefined, {
      type: 'radio',
      name,
      value,
      'data-focus-key': focusKey
    }) as HTMLInputElement;
    input.checked = checked;
    input.addEventListener('change', () => onChange(input.checked));
    const labelEl = el('span', undefined, undefined, label);
    wrapper.appendChild(input);
    wrapper.appendChild(labelEl);
    return { wrapper, input, labelEl };
  }

  private updateLiveSummary(): void {
    if (!this.summaryEl || !this.context) return;
    const paras = this.context.getParagraphs(this.options.scope);
    const stats = analyzeParagraphs(paras, this.options);

    this.summaryEl.innerHTML = '';
    const iconSpan = icon('sparkle', 14);
    this.summaryEl.appendChild(iconSpan);

    if (stats.totalModifications === 0) {
      this.summaryEl.appendChild(el('span', undefined, undefined, t('textCleanupSummaryZero')));
    } else {
      const parts: string[] = [];
      if (stats.doubleSpacesFixed > 0) parts.push(`${stats.doubleSpacesFixed} ${t('textCleanupDoubleSpaces')}`);
      if (stats.quotesConverted + stats.gereshConverted > 0) parts.push(`${stats.quotesConverted + stats.gereshConverted} ${t('textCleanupQuotes')}`);
      if (stats.diburHaMatchilBolded > 0) parts.push(`${stats.diburHaMatchilBolded} ${t('textCleanupDiburTitle')}`);

      const summaryText = tf('textCleanupSummary', { count: stats.totalModifications }) + (parts.length > 0 ? ` (${parts.join(', ')})` : '');
      this.summaryEl.appendChild(el('span', undefined, undefined, summaryText));
    }
  }
}
