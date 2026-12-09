import { t, tf, i18n } from '../i18n';
import { el, iconButton, button, switchRow } from '../ui';
import { ModalController } from './ModalController';
import { getHostBridge } from '../platform/hostBridge.js';
import type { StoryParagraph, TextSpan } from 'tok-story-editor';

export type TranslateMode = 'doc' | 'docx' | 'pdf' | 'scratchpad';
export type TranslateDocScope = 'activeFlow' | 'allFlows';
export type TranslateSrcLang = 'auto' | 'he' | 'en' | 'arc';
export type TranslateDstLang = 'he' | 'en';

export interface TranslateContext {
  activeFlowId: string;
  activeFlowDisplayName: string;
  getParagraphs: (
    scope: TranslateDocScope
  ) => Array<{ flowId: string; paragraph: StoryParagraph; index: number }>;
}

export interface TranslateParagraphUpdate {
  flowId: string;
  paragraphIndex: number;
  newText: string;
  newSpans?: TextSpan[];
}

export interface TranslateModalCallbacks {
  onApply: (updates: TranslateParagraphUpdate[]) => void;
  onToast?: (msg: string) => void;
  onClose?: () => void;
}

interface PreviewEntry {
  flowId: string;
  paragraphIndex: number;
  originalText: string;
  translatedText: string;
  newSpans?: TextSpan[];
}

export class TranslateModal {
  public element: HTMLElement;
  private callbacks: TranslateModalCallbacks;
  private isVisible = false;
  private modal: ModalController;
  private context: TranslateContext | null = null;

  private mode: TranslateMode = 'doc';
  private docScope: TranslateDocScope = 'activeFlow';
  private sourceLang: TranslateSrcLang = 'auto';
  private targetLang: TranslateDstLang = 'en';
  private preserveSacredNames = true;
  private preserveNumbersAndCitations = true;
  private glossaryRaw = '';

  private selectedFilePath = '';
  private outputFilePath = '';
  private scratchpadInput = '׳‘׳¨׳׳©׳™׳× ׳‘׳¨׳ ׳׳׳”׳™׳ ׳׳× ׳”׳©׳׳™׳ ׳•׳׳× ׳”׳׳¨׳¥.';
  private scratchpadOutput = '';
  private previews: PreviewEntry[] = [];
  private statusMessage = '';
  private isBusy = false;

  constructor(callbacks: TranslateModalCallbacks) {
    this.callbacks = callbacks;
    this.element = el('div', 'tok-overlay tok-translate-overlay');
    this.modal = new ModalController(this.element, () => this.hide(), { closeOnBackdrop: true });

    i18n.onChange(() => {
      if (this.isVisible) this.render();
    });
  }

  public show(context: TranslateContext): void {
    this.context = context;
    this.previews = [];
    this.statusMessage = '';
    this.isVisible = true;
    this.element.classList.add('tok-open');
    this.render();
    this.modal.opened();
  }

  public hide(): void {
    if (!this.isVisible) return;
    this.isVisible = false;
    this.element.classList.remove('tok-open');
    this.modal.closed();
    this.callbacks.onClose?.();
  }

  private parseGlossary(): Array<{ source: string; target: string }> {
    const out: Array<{ source: string; target: string }> = [];
    for (const line of this.glossaryRaw.split(/\r?\n/)) {
      const idx = line.indexOf('=');
      if (idx <= 0) continue;
      const source = line.slice(0, idx).trim();
      const target = line.slice(idx + 1).trim();
      if (source && target) {
        out.push({ source, target });
      }
    }
    return out;
  }

  private getOptions() {
    return {
      sourceLang: this.sourceLang,
      targetLang: this.targetLang,
      preserveSacredNames: this.preserveSacredNames,
      preserveNumbersAndCitations: this.preserveNumbersAndCitations,
      glossary: this.parseGlossary(),
    };
  }

  private suggestOutputPath(inputPath: string, ext: 'docx' | 'pdf'): string {
    const suffix = `_translated.${ext}`;
    const dot = inputPath.lastIndexOf('.');
    if (dot > 0) {
      return `${inputPath.slice(0, dot)}${suffix}`;
    }
    return `${inputPath}${suffix}`;
  }

  private async pickSourceFile(ext: 'docx' | 'pdf'): Promise<void> {
    const bridge = getHostBridge();
    if (!bridge.has('showOpenDialog')) {
      this.callbacks.onToast?.(t('translateHostRequired'));
      return;
    }
    const filterName = ext === 'docx' ? 'Word Documents (*.docx)' : 'PDF Documents (*.pdf)';
    const path = await bridge.showOpenDialog({
      filters: [{ name: filterName, extensions: [ext] }],
    });
    if (!path) return;
    this.selectedFilePath = path;
    this.outputFilePath = this.suggestOutputPath(path, ext);
    this.statusMessage = '';
    this.render();
  }

  private async pickOutputFile(ext: 'docx' | 'pdf'): Promise<void> {
    const bridge = getHostBridge();
    if (!bridge.has('showSaveDialog')) return;
    const filterName = ext === 'docx' ? 'Word Documents (*.docx)' : 'PDF Documents (*.pdf)';
    const path = await bridge.showSaveDialog({
      defaultPath: this.outputFilePath || `translated.${ext}`,
      filters: [{ name: filterName, extensions: [ext] }],
    });
    if (!path) return;
    this.outputFilePath = path;
    this.render();
  }

  private async runTranslate(): Promise<void> {
    if (this.isBusy) return;
    const bridge = getHostBridge();
    const opts = this.getOptions();

    this.isBusy = true;
    this.statusMessage = t('translateBusy');
    this.render();

    try {
      if (this.mode === 'scratchpad') {
        if (!bridge.translateText) {
          this.statusMessage = t('translateHostRequired');
        } else {
          const res = await bridge.translateText(this.scratchpadInput, opts);
          this.scratchpadOutput = res.text;
          this.statusMessage = tf('translateDocStats', {
            words: res.wordsTranslated,
            count: 1,
            ms: 1,
          });
        }
      } else if (this.mode === 'doc') {
        if (!this.context) return;
        const items = this.context.getParagraphs(this.docScope);
        if (!bridge.translateParagraphs) {
          this.statusMessage = t('translateHostRequired');
        } else {
          const payload = items.map((it) => ({
            text: it.paragraph.text,
            spans: it.paragraph.spans ?? [],
          }));
          const res = await bridge.translateParagraphs(payload, opts);
          this.previews = items.map((it, idx) => ({
            flowId: it.flowId,
            paragraphIndex: it.index,
            originalText: it.paragraph.text,
            translatedText: res.paragraphs[idx]?.text ?? it.paragraph.text,
            newSpans: (res.paragraphs[idx]?.spans as TextSpan[] | undefined) ?? it.paragraph.spans,
          }));
          this.statusMessage = tf('translateDocStats', {
            words: res.totalWordsTranslated,
            count: items.length,
            ms: res.elapsedMs,
          });
        }
      } else if (this.mode === 'docx') {
        if (!this.selectedFilePath || !this.outputFilePath) return;
        if (!bridge.translateDocxFile) {
          this.statusMessage = t('translateHostRequired');
        } else {
          const report = await bridge.translateDocxFile(
            this.selectedFilePath,
            this.outputFilePath,
            opts
          );
          this.statusMessage = tf('translateFileSuccess', {
            path: report.outputPath,
            words: report.wordsTranslated,
            ms: report.elapsedMs,
          });
          this.callbacks.onToast?.(this.statusMessage);
        }
      } else if (this.mode === 'pdf') {
        if (!this.selectedFilePath || !this.outputFilePath) return;
        if (!bridge.translatePdfFile) {
          this.statusMessage = t('translateHostRequired');
        } else {
          const report = await bridge.translatePdfFile(
            this.selectedFilePath,
            this.outputFilePath,
            opts
          );
          this.statusMessage = tf('translateFileSuccess', {
            path: report.outputPath,
            words: report.wordsTranslated,
            ms: report.elapsedMs,
          });
          this.callbacks.onToast?.(this.statusMessage);
        }
      }
    } catch (err) {
      this.statusMessage = err instanceof Error ? err.message : String(err);
    } finally {
      this.isBusy = false;
      this.render();
    }
  }

  private applyToDocument(): void {
    if (this.previews.length === 0) return;
    const updates: TranslateParagraphUpdate[] = this.previews.map((p) => ({
      flowId: p.flowId,
      paragraphIndex: p.paragraphIndex,
      newText: p.translatedText,
      newSpans: p.newSpans,
    }));
    this.callbacks.onApply(updates);
    this.hide();
  }

  private render(): void {
    const focusKey = this.modal.captureFocus();
    this.renderContent();
    this.modal.afterRender(focusKey);
  }

  private renderContent(): void {
    this.element.innerHTML = '';
    const isEn = i18n.getLanguage() === 'en';
    this.element.dir = isEn ? 'ltr' : 'rtl';

    const card = el('div', 'tok-dialog tok-translate-card');
    card.style.width = '760px';
    card.style.maxWidth = '94vw';
    card.style.maxHeight = '90vh';
    card.style.display = 'flex';
    card.style.flexDirection = 'column';

    const head = el('div', 'tok-dialog-head');
    const headText = el('div', 'tok-dialog-head-text');
    headText.appendChild(el('h2', undefined, { 'data-modal-title': '' }, t('translateTitle')));
    headText.appendChild(el('p', 'tok-dialog-subtitle', undefined, t('translateSubtitle')));
    head.appendChild(headText);
    head.appendChild(
      iconButton('close', t('textCleanupCancel'), () => this.hide(), {
        attrs: { 'data-focus-key': 'close' },
      })
    );
    card.appendChild(head);

    const body = el('div', 'tok-dialog-body', {
      style: 'padding:16px 22px;display:flex;flex-direction:column;gap:12px;overflow-y:auto;flex:1;',
    });

    // Mode tabs
    const tabs = el('div', 'tok-seg', { style: 'display:flex;gap:6px;flex-wrap:wrap;' });
    const modes: Array<{ id: TranslateMode; label: string }> = [
      { id: 'doc', label: t('translateModeDoc') },
      { id: 'docx', label: t('translateModeDocx') },
      { id: 'pdf', label: t('translateModePdf') },
      { id: 'scratchpad', label: t('translateModeScratchpad') },
    ];
    for (const m of modes) {
      const b = button(m.label, {
        className: this.mode === m.id ? 'tok-btn tok-btn-primary' : 'tok-btn tok-btn-ghost',
        attrs: { 'data-focus-key': `mode-${m.id}` },
        onClick: () => {
          this.mode = m.id;
          this.selectedFilePath = '';
          this.outputFilePath = '';
          this.statusMessage = '';
          this.previews = [];
          this.render();
        },
      });
      tabs.appendChild(b);
    }
    body.appendChild(tabs);

    // Language pair row
    const langRow = el('div', undefined, {
      style: 'display:grid;grid-template-columns:1fr 1fr;gap:10px;',
    });

    const srcWrap = el('div', undefined, { style: 'display:flex;flex-direction:column;gap:4px;' });
    srcWrap.appendChild(el('label', 'tok-field-label', undefined, t('translateSourceLang')));
    const srcSelect = document.createElement('select');
    srcSelect.className = 'tok-input';
    const srcOpts: Array<[TranslateSrcLang, string]> = [
      ['auto', t('translateLangAuto')],
      ['he', t('translateLangHe')],
      ['en', t('translateLangEn')],
      ['arc', t('translateLangArc')],
    ];
    for (const [val, lbl] of srcOpts) {
      const o = document.createElement('option');
      o.value = val;
      o.textContent = lbl;
      o.selected = this.sourceLang === val;
      srcSelect.appendChild(o);
    }
    srcSelect.onchange = () => {
      this.sourceLang = srcSelect.value as TranslateSrcLang;
    };
    srcWrap.appendChild(srcSelect);

    const dstWrap = el('div', undefined, { style: 'display:flex;flex-direction:column;gap:4px;' });
    dstWrap.appendChild(el('label', 'tok-field-label', undefined, t('translateTargetLang')));
    const dstSelect = document.createElement('select');
    dstSelect.className = 'tok-input';
    const dstOpts: Array<[TranslateDstLang, string]> = [
      ['en', t('translateLangEn')],
      ['he', t('translateLangHe')],
    ];
    for (const [val, lbl] of dstOpts) {
      const o = document.createElement('option');
      o.value = val;
      o.textContent = lbl;
      o.selected = this.targetLang === val;
      dstSelect.appendChild(o);
    }
    dstSelect.onchange = () => {
      this.targetLang = dstSelect.value as TranslateDstLang;
    };
    dstWrap.appendChild(dstSelect);

    langRow.appendChild(srcWrap);
    langRow.appendChild(dstWrap);
    body.appendChild(langRow);

    // Document scope selector when in 'doc' mode
    if (this.mode === 'doc' && this.context) {
      const scopeRow = el('div', undefined, { style: 'display:flex;gap:8px;align-items:center;' });
      const activeLbl = tf('translateScopeActiveFlow', { name: this.context.activeFlowDisplayName });
      scopeRow.appendChild(
        button(activeLbl, {
          className:
            this.docScope === 'activeFlow' ? 'tok-btn tok-btn-secondary' : 'tok-btn tok-btn-ghost',
          onClick: () => {
            this.docScope = 'activeFlow';
            this.previews = [];
            this.render();
          },
        })
      );
      scopeRow.appendChild(
        button(t('translateScopeAllFlows'), {
          className:
            this.docScope === 'allFlows' ? 'tok-btn tok-btn-secondary' : 'tok-btn tok-btn-ghost',
          onClick: () => {
            this.docScope = 'allFlows';
            this.previews = [];
            this.render();
          },
        })
      );
      body.appendChild(scopeRow);
    }

    // File picker for DOCX / PDF
    if (this.mode === 'docx' || this.mode === 'pdf') {
      const ext = this.mode;
      const fileBox = el('div', undefined, {
        style:
          'padding:12px;border:1px solid var(--tok-line, rgba(0,0,0,0.12));border-radius:8px;display:flex;flex-direction:column;gap:8px;background:var(--tok-surface-2, rgba(0,0,0,0.03));',
      });
      const srcRow = el('div', undefined, { style: 'display:flex;gap:8px;align-items:center;' });
      srcRow.appendChild(
        button(t('translateSelectFileBtn'), {
          className: 'tok-btn tok-btn-secondary',
          onClick: () => void this.pickSourceFile(ext),
        })
      );
      srcRow.appendChild(
        el(
          'span',
          'tok-dialog-subtitle',
          { style: 'flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;' },
          this.selectedFilePath || t('translateNoFileSelected')
        )
      );
      fileBox.appendChild(srcRow);

      if (this.selectedFilePath) {
        const outRow = el('div', undefined, { style: 'display:flex;gap:8px;align-items:center;' });
        outRow.appendChild(el('span', 'tok-field-label', undefined, t('translateOutputPathLabel')));
        const outInput = document.createElement('input');
        outInput.type = 'text';
        outInput.className = 'tok-input';
        outInput.style.flex = '1';
        outInput.value = this.outputFilePath;
        outInput.oninput = () => {
          this.outputFilePath = outInput.value;
        };
        outRow.appendChild(outInput);
        outRow.appendChild(
          button('...', {
            className: 'tok-btn tok-btn-ghost',
            onClick: () => void this.pickOutputFile(ext),
          })
        );
        fileBox.appendChild(outRow);
      }
      body.appendChild(fileBox);
    }

    // Scratchpad input/output
    if (this.mode === 'scratchpad') {
      const spGrid = el('div', undefined, {
        style: 'display:grid;grid-template-columns:1fr 1fr;gap:10px;',
      });
      const inArea = document.createElement('textarea');
      inArea.className = 'tok-input';
      inArea.rows = 5;
      inArea.value = this.scratchpadInput;
      inArea.oninput = () => {
        this.scratchpadInput = inArea.value;
      };
      const outArea = document.createElement('textarea');
      outArea.className = 'tok-input';
      outArea.rows = 5;
      outArea.readOnly = true;
      outArea.value = this.scratchpadOutput;
      spGrid.appendChild(inArea);
      spGrid.appendChild(outArea);
      body.appendChild(spGrid);
    }

    // Preservation switches
    body.appendChild(
      switchRow(t('translatePreserveSacred'), this.preserveSacredNames, (v) => {
        this.preserveSacredNames = v;
      })
    );
    body.appendChild(
      switchRow(t('translatePreserveNumbers'), this.preserveNumbersAndCitations, (v) => {
        this.preserveNumbersAndCitations = v;
      })
    );

    // Custom glossary
    const glossWrap = el('div', undefined, { style: 'display:flex;flex-direction:column;gap:4px;' });
    glossWrap.appendChild(el('label', 'tok-field-label', undefined, t('translateGlossaryLabel')));
    const glossArea = document.createElement('textarea');
    glossArea.className = 'tok-input';
    glossArea.rows = 2;
    glossArea.placeholder = t('translateGlossaryPlaceholder');
    glossArea.value = this.glossaryRaw;
    glossArea.oninput = () => {
      this.glossaryRaw = glossArea.value;
    };
    glossWrap.appendChild(glossArea);
    body.appendChild(glossWrap);

    // Status message
    if (this.statusMessage) {
      body.appendChild(
        el(
          'div',
          'tok-dialog-subtitle',
          {
            style:
              'padding:8px 10px;border-radius:6px;background:var(--tok-surface-2, rgba(0,0,0,0.03));border:1px solid var(--tok-line, rgba(0,0,0,0.12));',
          },
          this.statusMessage
        )
      );
    }

    // Preview list for Open Document mode (capped at 60 items in DOM for speed)
    if (this.mode === 'doc' && this.previews.length > 0) {
      const list = el('div', undefined, {
        style:
          'max-height:200px;overflow-y:auto;border:1px solid var(--tok-line, rgba(0,0,0,0.12));border-radius:8px;padding:8px;display:flex;flex-direction:column;gap:6px;',
      });
      for (const item of this.previews.slice(0, 60)) {
        if (!item.originalText.trim()) continue;
        const row = el('div', undefined, {
          style: 'font-size:12px;border-bottom:1px solid var(--tok-line, rgba(0,0,0,0.12));padding-bottom:6px;',
        });
        row.appendChild(el('div', 'tok-dialog-subtitle', undefined, item.originalText));
        row.appendChild(el('div', undefined, { style: 'font-weight:500;' }, item.translatedText));
        list.appendChild(row);
      }
      body.appendChild(list);
    }

    card.appendChild(body);

    // Footer
    const foot = el('div', 'tok-dialog-foot');
    foot.appendChild(
      button(t('textCleanupCancel'), {
        className: 'tok-btn tok-btn-ghost',
        onClick: () => this.hide(),
      })
    );

    const runLabel =
      this.mode === 'docx' || this.mode === 'pdf'
        ? t('translateRunFileBtn')
        : t('translateRunBtn');
    const canRun =
      !this.isBusy &&
      ((this.mode !== 'docx' && this.mode !== 'pdf') ||
        (Boolean(this.selectedFilePath) && Boolean(this.outputFilePath)));

    const runBtn = button(runLabel, {
      className: 'tok-btn tok-btn-secondary',
      attrs: { 'data-focus-key': 'run' },
      onClick: () => void this.runTranslate(),
    });
    runBtn.disabled = !canRun;
    foot.appendChild(runBtn);

    if (this.mode === 'doc' && this.previews.length > 0) {
      foot.appendChild(
        button(t('translateApplyDocBtn'), {
          className: 'tok-btn tok-btn-primary',
          attrs: { 'data-focus-key': 'apply' },
          onClick: () => this.applyToDocument(),
        })
      );
    }

    card.appendChild(foot);
    this.element.appendChild(card);
  }
}
