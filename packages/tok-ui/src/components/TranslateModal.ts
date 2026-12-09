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

}
