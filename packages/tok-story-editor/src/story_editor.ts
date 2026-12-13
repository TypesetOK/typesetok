/**
 * Continuous Unpaginated Story Editor (ProseMirror Architecture).
 *
 * Dedicated editor panel decoupled from page geometry, similar to InDesign's Story Editor.
 * Built on ProseMirror for incremental transactions, full RTL/BiDi support, and O(changed) updates.
 */

import { EditorState, Plugin, Transaction } from 'prosemirror-state';
import { EditorView } from 'prosemirror-view';
import { history, undo as pmUndo, redo as pmRedo, undoDepth, redoDepth } from 'prosemirror-history';
import { dropCursor } from 'prosemirror-dropcursor';
import { gapCursor } from 'prosemirror-gapcursor';
import { tableEditing } from 'prosemirror-tables';

import {
  CharacterFormat,
  ParagraphStylePatch,
  StoryParagraph,
  StorySelection
} from './types.js';
import { storySchema } from './schema.js';
import {
  docToStory,
  findParagraphNodePos,
  nodeToParagraph,
  pmSelectionToStorySelection,
  storySelectionToPmSelection,
  storyToDoc
} from './model_adapter.js';
import { createBidiPlugin, createCurrentParagraphPlugin } from './bidi_plugin.js';
import { createPastePlugin, createUniqueParaIdPlugin } from './paste_plugin.js';
import { createKeymapPlugins } from './keymap_plugin.js';
import {
  FindOptions,
  FindResult,
  findAllInParagraphs,
  findNextInParagraphs,
  findPrevInParagraphs
} from './find_replace.js';

export { StoryParagraph, StorySelection, FindOptions, FindResult };

export class StoryEditor {
  protected container: HTMLElement;
  protected view: EditorView;
  protected onTextChangeCallback?: (paraId: string, newText: string) => void;
  protected onStoryChangeCallback?: (paragraphs: StoryParagraph[]) => void;
  protected historyChangeCallbacks: Array<(canUndo: boolean, canRedo: boolean) => void> = [];
  protected debounceTimer: ReturnType<typeof setTimeout> | null = null;
  protected debounceMs = 200;
  protected inTransaction = false;
  protected suppressEvents = false;

  constructor(container: HTMLElement) {
    this.container = container;
    const state = EditorState.create({
      schema: storySchema,
      plugins: this.createPlugins()
    });

    this.view = new EditorView(this.container, {
      state,
      dispatchTransaction: (tr) => this.handleDispatch(tr),
      attributes: {
        class: 'tok-story-editor-content',
        dir: 'rtl',
        lang: 'he',
        spellcheck: 'false',
        role: 'textbox',
        'aria-multiline': 'true',
        'aria-label': 'Story editor / עורך סיפור'
      }
    });

    const dom = this.view.dom as HTMLElement;
    dom.style.outline = 'none';
    dom.style.userSelect = 'text';
    dom.style.setProperty('-webkit-user-select', 'text');
  }

  protected createPlugins(): Plugin[] {
    return [
      history({ depth: 150, newGroupDelay: 600 }),
      createBidiPlugin(),
      createCurrentParagraphPlugin(),
      createUniqueParaIdPlugin(),
      createPastePlugin(),
      ...createKeymapPlugins(),
      tableEditing(),
      gapCursor(),
      dropCursor()
    ];
  }

  protected handleDispatch(tr: Transaction): void {
    const nextState = this.view.state.apply(tr);
    this.view.updateState(nextState);

    if (this.inTransaction || this.suppressEvents) {
      return;
    }

    if (tr.docChanged) {
      this.notifyHistoryChange();
      if (this.onTextChangeCallback) {
        const sel = this.getStorySelection();
        const para = sel ? this.getParagraph(sel.paraId) : null;
        this.onTextChangeCallback(sel?.paraId || '', para?.text || '');
      }
      this.scheduleStoryChange();
    }
  }

  protected scheduleStoryChange(): void {
    if (this.debounceTimer) {
      clearTimeout(this.debounceTimer);
    }
    this.debounceTimer = setTimeout(() => {
      this.debounceTimer = null;
      if (this.onStoryChangeCallback) {
        this.onStoryChangeCallback(this.getStory());
      }
    }, this.debounceMs);
  }

  protected notifyHistoryChange(): void {
    const u = this.canUndo();
    const r = this.canRedo();
    for (const cb of this.historyChangeCallbacks) {
      try {
        cb(u, r);
      } catch (e) {
        console.error(e);
      }
    }
  }

  public destroy(): void {
    if (this.debounceTimer) {
      clearTimeout(this.debounceTimer);
      this.debounceTimer = null;
    }
    this.view.destroy();
  }

  public setDebounceMs(ms: number): void {
    this.debounceMs = ms;
  }

  public flush(): void {
    if (this.debounceTimer) {
      clearTimeout(this.debounceTimer);
      this.debounceTimer = null;
    }
    if (this.onStoryChangeCallback) {
      this.onStoryChangeCallback(this.getStory());
    }
  }

  /** The editable element (for focusing and scrolling from the host). */
  public getElement(): HTMLElement {
    return this.view.dom as HTMLElement;
  }

  /** Editor text size in px (display only; the document's typography is unchanged). */
  public setFontSize(px: number): void {
    (this.view.dom as HTMLElement).style.fontSize = `${px}px`;
  }

  public loadStory(paragraphs: StoryParagraph[], resetHistory = true): void {
    const doc = storyToDoc(paragraphs, storySchema);
    if (resetHistory) {
      const nextState = EditorState.create({
        doc,
        schema: storySchema,
        plugins: this.createPlugins()
      });
      this.view.updateState(nextState);
      this.notifyHistoryChange();
      return;
    }

    const tr = this.view.state.tr.replaceWith(
      0,
      this.view.state.doc.content.size,
      doc.content
    );
    if (this.inTransaction) {
      tr.setMeta('addToHistory', false);
    }
    this.view.dispatch(tr);
  }

  /** Current paragraphs as edited with semantic spans and style patches. */
  public getStory(freshFromDom = false): StoryParagraph[] {
    if (freshFromDom && this.debounceTimer) {
      clearTimeout(this.debounceTimer);
      this.debounceTimer = null;
    }
    return docToStory(this.view.state.doc);
  }

  /** Retrieve a single paragraph by ID */
  public getParagraph(paraId: string): StoryParagraph | null {
    const match = findParagraphNodePos(this.view.state.doc, paraId);
    return match ? nodeToParagraph(match.node) : null;
  }

  public onTextChange(cb: (paraId: string, newText: string) => void): void {
    this.onTextChangeCallback = cb;
  }

  public onStoryChange(cb: (paragraphs: StoryParagraph[]) => void): void {
    this.onStoryChangeCallback = cb;
  }

  public onHistoryChange(cb: (canUndo: boolean, canRedo: boolean) => void): () => void {
    this.historyChangeCallbacks.push(cb);
    cb(this.canUndo(), this.canRedo());
    return () => {
      this.historyChangeCallbacks = this.historyChangeCallbacks.filter((c) => c !== cb);
    };
  }

  public canUndo(): boolean {
    return undoDepth(this.view.state) > 0;
  }

  public canRedo(): boolean {
    return redoDepth(this.view.state) > 0;
  }

  public getUndoCount(): number {
    return undoDepth(this.view.state);
  }

  public getRedoCount(): number {
    return redoDepth(this.view.state);
  }

  public getStorySelection(): StorySelection | null {
    return pmSelectionToStorySelection(this.view.state.doc, this.view.state.selection);
  }

  public setStorySelection(selInfo: StorySelection): void {
    const pmSel = storySelectionToPmSelection(this.view.state.doc, selInfo);
    if (!pmSel) return;
    const tr = this.view.state.tr.setSelection(pmSel).setMeta('addToHistory', false);
    this.suppressEvents = true;
    try {
      this.view.dispatch(tr);
    } finally {
      this.suppressEvents = false;
    }
  }
}
