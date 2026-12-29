/**
 * Continuous Unpaginated Story Editor (ProseMirror Architecture).
 *
 * Dedicated editor panel decoupled from page geometry, similar to InDesign's Story Editor.
 * Built on ProseMirror for incremental transactions, full RTL/BiDi support, and O(changed) updates.
 */

import { EditorState, NodeSelection, Plugin, PluginKey, Selection, Transaction } from 'prosemirror-state';
import { Decoration, DecorationSet, EditorView, NodeView } from 'prosemirror-view';
import { Node as PmNode } from 'prosemirror-model';
import { toggleMark } from 'prosemirror-commands';
import { history, undo as pmUndo, redo as pmRedo, undoDepth, redoDepth } from 'prosemirror-history';
import { dropCursor } from 'prosemirror-dropcursor';
import { gapCursor } from 'prosemirror-gapcursor';
import { tableEditing } from 'prosemirror-tables';

import {
  CharacterFormat,
  OrnamentAlignmentMode,
  OrnamentRefData,
  ParagraphStylePatch,
  StoryParagraph,
  StorySelection
} from './types.js';
import {
  getVectorOrnamentLabel,
  renderInlineOrnamentSvg
} from './ornaments.js';
import { storySchema } from './schema.js';
import {
  buildOffsetMap,
  codepointToUtf16,
  docToStory,
  findParagraphNodePos,
  formatToMarks,
  marksToFormat,
  nodeToParagraph,
  pmSelectionToStorySelection,
  storySelectionToPmSelection,
  storyToDoc
} from './model_adapter.js';
import { createBidiPlugin, createCurrentParagraphPlugin } from './bidi_plugin.js';
import { createPastePlugin, createUniqueParaIdPlugin } from './paste_plugin.js';
import { clearFormattingCommand, createKeymapPlugins } from './keymap_plugin.js';
import {
  FindOptions,
  FindResult,
  findAllInParagraphs,
  findNextInParagraphs,
  findPrevInParagraphs
} from './find_replace.js';

export { StoryParagraph, StorySelection, FindOptions, FindResult };

function mergeParagraphPatch(
  current: ParagraphStylePatch | null | undefined,
  update: Partial<ParagraphStylePatch>
): ParagraphStylePatch | null {
  const merged: Record<string, unknown> = { ...(current || {}) };
  for (const [key, value] of Object.entries(update)) {
    if (value === undefined) {
      delete merged[key];
    } else {
      merged[key] = value;
    }
  }
  return Object.keys(merged).length > 0 ? (merged as ParagraphStylePatch) : null;
}

export class StoryEditor {
  protected container: HTMLElement;
  protected view: EditorView;
  protected onTextChangeCallback?: (paraId: string, newText: string) => void;
  protected onStoryChangeCallback?: (paragraphs: StoryParagraph[]) => void;
  protected onOrnamentSelectCallback?: (
    selected: { paraId: string; ornament: OrnamentRefData; patch?: ParagraphStylePatch } | null
  ) => void;
  protected lastNotifiedOrnamentKey = '';
  protected historyChangeCallbacks: Array<(canUndo: boolean, canRedo: boolean) => void> = [];
  protected debounceTimer: ReturnType<typeof setTimeout> | null = null;
  protected debounceMs = 200;
  protected inTransaction = false;
  protected suppressEvents = false;
  protected undoHooks: Map<number, { onUndo?: () => void; onRedo?: () => void }> = new Map();
  protected redoHooks: Array<{ onUndo?: () => void; onRedo?: () => void }> = [];
  protected showInvisibles = false;
  protected virtualWindowSize = 0; // 0 = disabled (render all paragraphs)
  protected virtualWindowStart = 0;
  protected fullStoryBuffer: StoryParagraph[] | null = null;
  private static readonly invisiblesPluginKey = new PluginKey('tokShowInvisibles');

  constructor(container: HTMLElement) {
    this.container = container;
    const state = EditorState.create({
      schema: storySchema,
      plugins: this.createPlugins()
    });

    this.view = new EditorView(this.container, {
      state,
      dispatchTransaction: (tr) => this.handleDispatch(tr),
      nodeViews: {
        tok_ornament: (node, view, getPos) => this.createOrnamentNodeView(node, view, getPos)
      },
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
      this.createInvisiblesPlugin(),
      tableEditing(),
      gapCursor(),
      dropCursor()
    ];
  }

  private createInvisiblesPlugin(): Plugin {
    const self = this;
    const INVISIBLE_MAP: Record<string, { label: string; title: string }> = {
      '\u00A0': { label: '\u00B7', title: 'NBSP (U+00A0)' },
      '\u2060': { label: '\u203F', title: 'Word Joiner (U+2060)' },
      '\u00AD': { label: '\u00AC', title: 'Soft Hyphen (U+00AD)' },
      '\u200F': { label: '\u21E4', title: 'RLM (U+200F)' },
      '\u200E': { label: '\u21E5', title: 'LRM (U+200E)' },
      '\u2028': { label: '\u21B5', title: 'Line Break (U+2028)' }
    };

    const buildDecos = (doc: any): DecorationSet => {
      if (!self.showInvisibles) return DecorationSet.empty;
      const decos: Decoration[] = [];
      doc.descendants((node: any, pos: number) => {
        if (node.isText && node.text) {
          for (let i = 0; i < node.text.length; i++) {
            const ch = node.text[i];
            const info = INVISIBLE_MAP[ch];
            if (info) {
              decos.push(
                Decoration.widget(pos + i, () => {
                  const span = document.createElement('span');
                  span.className = 'tok-invisible-char';
                  span.textContent = info.label;
                  span.title = info.title;
                  span.setAttribute('aria-hidden', 'true');
                  span.style.cssText = 'color:#6366f1;opacity:0.7;font-size:0.75em;pointer-events:none;user-select:none;';
                  return span;
                }, { side: 1 })
              );
            }
          }
        } else if (node.type.name === 'paragraph') {
          decos.push(
            Decoration.widget(pos + node.nodeSize - 1, () => {
              const pilcrow = document.createElement('span');
              pilcrow.className = 'tok-invisible-pilcrow';
              pilcrow.textContent = '\u00B6';
              pilcrow.setAttribute('aria-hidden', 'true');
              pilcrow.style.cssText = 'color:#94a3b8;opacity:0.65;font-size:0.8em;pointer-events:none;user-select:none;margin-inline-start:2px;';
              return pilcrow;
            }, { side: 1 })
          );
        }
      });
      return DecorationSet.create(doc, decos);
    };

    return new Plugin({
      key: StoryEditor.invisiblesPluginKey,
      state: {
        init(_config, state) {
          return { enabled: self.showInvisibles, decos: buildDecos(state.doc) };
        },
        apply(tr, prev, _oldState, newState) {
          if (!tr.docChanged && prev.enabled === self.showInvisibles) {
            return prev;
          }
          return { enabled: self.showInvisibles, decos: buildDecos(newState.doc) };
        }
      },
      props: {
        decorations(state) {
          const pluginState = StoryEditor.invisiblesPluginKey.getState(state) as { enabled: boolean; decos: DecorationSet } | undefined;
          return pluginState ? pluginState.decos : DecorationSet.empty;
        }
      }
    });
  }

  public setShowInvisibles(enabled: boolean): void {
    if (this.showInvisibles === enabled) return;
    this.showInvisibles = enabled;
    (this.view.dom as HTMLElement).classList.toggle('tok-show-invisibles', enabled);
    this.view.dispatch(this.view.state.tr.setMeta(StoryEditor.invisiblesPluginKey, enabled));
  }

  public getShowInvisibles(): boolean {
    return this.showInvisibles;
  }

  /** Enables windowed paragraph virtualization when > 0 (e.g. 250 paragraphs per window). */
  public setVirtualWindowSize(maxParagraphs: number): void {
    this.virtualWindowSize = Math.max(0, Math.floor(maxParagraphs));
  }

  public getVisibleWindowRange(): { start: number; end: number; total: number } {
    if (!this.fullStoryBuffer || this.virtualWindowSize <= 0) {
      const len = this.view.state.doc.childCount;
      return { start: 0, end: len, total: len };
    }
    const end = Math.min(this.fullStoryBuffer.length, this.virtualWindowStart + this.virtualWindowSize);
    return { start: this.virtualWindowStart, end, total: this.fullStoryBuffer.length };
  }

  public shiftVirtualWindow(targetParaIndex: number): void {
    if (!this.fullStoryBuffer || this.virtualWindowSize <= 0) return;
    this.syncWindowedEdits();
    const half = Math.floor(this.virtualWindowSize / 2);
    const nextStart = Math.max(0, Math.min(Math.max(0, this.fullStoryBuffer.length - this.virtualWindowSize), targetParaIndex - half));
    if (nextStart === this.virtualWindowStart) return;
    this.virtualWindowStart = nextStart;
    const slice = this.fullStoryBuffer.slice(nextStart, nextStart + this.virtualWindowSize);
    const doc = storyToDoc(slice, storySchema);
    const tr = this.view.state.tr.replaceWith(0, this.view.state.doc.content.size, doc.content);
    tr.setMeta('addToHistory', false);
    this.suppressEvents = true;
    try {
      this.view.dispatch(tr);
    } finally {
      this.suppressEvents = false;
    }
  }

  private syncWindowedEdits(): void {
    if (!this.fullStoryBuffer || this.virtualWindowSize <= 0) return;
    const windowParas = docToStory(this.view.state.doc);
    const end = Math.min(this.fullStoryBuffer.length, this.virtualWindowStart + this.virtualWindowSize);
    this.fullStoryBuffer.splice(this.virtualWindowStart, end - this.virtualWindowStart, ...windowParas);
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
    this.notifyOrnamentSelectionIfChanged();
  }

  private notifyOrnamentSelectionIfChanged(): void {
    if (!this.onOrnamentSelectCallback) return;
    const selected = this.getSelectedOrnament();
    const key = selected
      ? `${selected.paraId}:${JSON.stringify(selected.ornament)}:${selected.patch?.alignment || ''}`
      : '';
    if (key === this.lastNotifiedOrnamentKey) return;
    this.lastNotifiedOrnamentKey = key;
    this.onOrnamentSelectCallback(selected);
  }

  private createOrnamentNodeView(
    initialNode: PmNode,
    view: EditorView,
    getPos: () => number | undefined
  ): NodeView {
    let currentNode = initialNode;
    const dom = document.createElement('div');
    dom.className = 'tok-ornament-block';
    dom.contentEditable = 'false';

    const svgHost = document.createElement('div');
    svgHost.className = 'tok-ornament-svg-host';

    const bar = document.createElement('div');
    bar.className = 'tok-ornament-inline-bar';
    bar.setAttribute('role', 'toolbar');
    bar.setAttribute('aria-label', 'פעולות עיטור');

    const makeIconBtn = (
      title: string,
      action: string,
      svgPath: string,
      onClick: () => void,
      extraCls = ''
    ): HTMLButtonElement => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `tok-ornament-bar-btn${extraCls ? ' ' + extraCls : ''}`;
      btn.title = title;
      btn.setAttribute('aria-label', title);
      btn.dataset.ornAction = action;
      btn.innerHTML = `<svg viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${svgPath}</svg>`;
      btn.addEventListener('mousedown', (e) => {
        e.preventDefault();
        e.stopPropagation();
      });
      btn.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        onClick();
      });
      return btn;
    };

    const btnRight = makeIconBtn('יישור לימין', 'align-right', '<line x1="2" y1="4" x2="14" y2="4"/><line x1="6" y1="8" x2="14" y2="8"/><line x1="4" y1="12" x2="14" y2="12"/>', () => {
      const id = String(currentNode.attrs.id || '');
      if (id) this.updateOrnament(id, { alignment: 'Right' });
    });
    const btnCenter = makeIconBtn('יישור למרכז', 'align-center', '<line x1="2" y1="4" x2="14" y2="4"/><line x1="4" y1="8" x2="12" y2="8"/><line x1="3" y1="12" x2="13" y2="12"/>', () => {
      const id = String(currentNode.attrs.id || '');
      if (id) this.updateOrnament(id, { alignment: 'Center' });
    });
    const btnLeft = makeIconBtn('יישור לשמאל', 'align-left', '<line x1="2" y1="4" x2="14" y2="4"/><line x1="2" y1="8" x2="10" y2="8"/><line x1="2" y1="12" x2="12" y2="12"/>', () => {
      const id = String(currentNode.attrs.id || '');
      if (id) this.updateOrnament(id, { alignment: 'Left' });
    });
    const btnUp = makeIconBtn('הזז למעלה', 'move-up', '<polyline points="4 10 8 5 12 10"/>', () => {
      const id = String(currentNode.attrs.id || '');
      if (id) this.moveOrnament(id, 'up');
    });
    const btnDown = makeIconBtn('הזז למטה', 'move-down', '<polyline points="4 6 8 11 12 6"/>', () => {
      const id = String(currentNode.attrs.id || '');
      if (id) this.moveOrnament(id, 'down');
    });
    const btnDel = makeIconBtn(
      'מחק עיטור',
      'delete',
      '<path d="M3 4.5h10"/><path d="M6 4.5V3h4v1.5"/><path d="M4.5 4.5l.7 9h5.6l.7-9"/>',
      () => {
        const id = String(currentNode.attrs.id || '');
        if (id) this.deleteOrnament(id);
      },
      'tok-ornament-bar-btn-danger'
    );

    bar.append(btnRight, btnCenter, btnLeft, btnUp, btnDown, btnDel);
    dom.append(bar, svgHost);

    const renderNode = (node: PmNode) => {
      currentNode = node;
      const orn = (node.attrs.ornament || {}) as OrnamentRefData;
      const patch = (node.attrs.patch || null) as ParagraphStylePatch | null;
      const align: OrnamentAlignmentMode =
        orn.alignment ||
        (patch?.alignment === 'Left' || patch?.alignment === 'Right'
          ? patch.alignment
          : 'Center');
      const color = orn.color || 'var(--tok-ink-rule, #1C1B18)';
      const widthPt = Math.max(24, Math.min(460, Number(orn.widthPt) || 180));
      const heightPt = Math.max(8, Math.min(180, Number(orn.heightPt) || 24));
      const spaceBefore = Math.max(0, Math.min(72, Number(orn.spaceBeforePt ?? patch?.spaceBeforePt ?? 8)));
      const spaceAfter = Math.max(0, Math.min(72, Number(orn.spaceAfterPt ?? patch?.spaceAfterPt ?? 8)));
      const label = orn.ornamentId ? getVectorOrnamentLabel(orn.ornamentId, 'he') : 'עיטור וקטורי';

      dom.dataset.paraId = String(node.attrs.id || '');
      dom.dataset.styleId = String(node.attrs.styleId || 'normal');
      dom.dataset.ornamentId = orn.ornamentId || '';
      dom.dataset.ornamentAlign = align.toLowerCase();
      dom.dataset.tokOrnament = JSON.stringify(orn);
      dom.setAttribute('aria-label', label);
      dom.title = label;
      dom.style.marginTop = `${spaceBefore}px`;
      dom.style.marginBottom = `${spaceAfter}px`;
      dom.style.justifyContent =
        align === 'Right' ? 'flex-start' : align === 'Left' ? 'flex-end' : 'center';
      svgHost.style.width = `${Math.round(widthPt * 1.15)}px`;
      svgHost.style.maxWidth = '100%';
      svgHost.style.height = `${Math.round(heightPt * 1.15)}px`;
      svgHost.style.color = color;
      svgHost.innerHTML = renderInlineOrnamentSvg(orn.ornamentId, {
        className: 'tok-ornament-svg'
      });

      btnRight.classList.toggle('tok-active', align === 'Right');
      btnCenter.classList.toggle('tok-active', align === 'Center');
      btnLeft.classList.toggle('tok-active', align === 'Left');
    };

    dom.addEventListener('click', (e) => {
      if ((e.target as HTMLElement | null)?.closest('.tok-ornament-inline-bar')) return;
      const pos = getPos();
      if (typeof pos === 'number') {
        const tr = view.state.tr.setSelection(NodeSelection.create(view.state.doc, pos));
        view.dispatch(tr);
        view.focus();
      }
    });

    renderNode(initialNode);

    return {
      dom,
      update(node) {
        if (node.type.name !== 'tok_ornament') return false;
        renderNode(node);
        return true;
      },
      selectNode() {
        dom.classList.add('ProseMirror-selectednode', 'tok-ornament-selected');
      },
      deselectNode() {
        dom.classList.remove('ProseMirror-selectednode', 'tok-ornament-selected');
      },
      stopEvent(event) {
        return Boolean((event.target as HTMLElement | null)?.closest('.tok-ornament-inline-bar'));
      },
      ignoreMutation() {
        return true;
      }
    };
  }

  public onOrnamentSelect(
    cb: (selected: { paraId: string; ornament: OrnamentRefData; patch?: ParagraphStylePatch } | null) => void
  ): void {
    this.onOrnamentSelectCallback = cb;
  }

  public getSelectedOrnament(): { paraId: string; ornament: OrnamentRefData; patch?: ParagraphStylePatch } | null {
    const sel = this.view.state.selection;
    if (sel instanceof NodeSelection && sel.node.type.name === 'tok_ornament' && sel.node.attrs.ornament) {
      return {
        paraId: String(sel.node.attrs.id || ''),
        ornament: { ...(sel.node.attrs.ornament as OrnamentRefData) },
        patch: sel.node.attrs.patch ? { ...(sel.node.attrs.patch as ParagraphStylePatch) } : undefined
      };
    }
    return null;
  }

  public insertOrnamentAtSelection(
    ornament: OrnamentRefData,
    styleId = 'default-body',
    placementMode: 'after' | 'before' = 'after'
  ): string {
    const id = `orn-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
    const align: OrnamentAlignmentMode = ornament.alignment || 'Center';
    const patch: ParagraphStylePatch = {
      alignment: align,
      ...(typeof ornament.spaceBeforePt === 'number' ? { spaceBeforePt: ornament.spaceBeforePt } : {}),
      ...(typeof ornament.spaceAfterPt === 'number' ? { spaceAfterPt: ornament.spaceAfterPt } : {})
    };
    const node = storySchema.nodes.tok_ornament.create({
      id,
      styleId,
      patch,
      pageBreakBefore: false,
      ornament: { ...ornament, alignment: align }
    });

    const { doc, selection } = this.view.state;
    let insertPos = doc.content.size;
    if (selection.$from.depth >= 1) {
      insertPos = placementMode === 'before' ? selection.$from.before(1) : selection.$from.after(1);
    }
    const tr = this.view.state.tr.insert(insertPos, node);
    tr.setSelection(NodeSelection.create(tr.doc, insertPos));
    this.view.dispatch(tr);
    this.view.focus();
    return id;
  }

  public updateOrnament(paraId: string, updater: Partial<OrnamentRefData>): boolean {
    const match = findParagraphNodePos(this.view.state.doc, paraId);
    if (!match || match.node.type.name !== 'tok_ornament') return false;
    const prev = (match.node.attrs.ornament || {}) as OrnamentRefData;
    const nextOrn: OrnamentRefData = { ...prev, ...updater };
    const prevPatch = (match.node.attrs.patch || {}) as ParagraphStylePatch;
    const nextPatch: ParagraphStylePatch = {
      ...prevPatch,
      ...(nextOrn.alignment ? { alignment: nextOrn.alignment } : {}),
      ...(typeof nextOrn.spaceBeforePt === 'number' ? { spaceBeforePt: nextOrn.spaceBeforePt } : {}),
      ...(typeof nextOrn.spaceAfterPt === 'number' ? { spaceAfterPt: nextOrn.spaceAfterPt } : {})
    };
    const tr = this.view.state.tr.setNodeMarkup(match.pos, undefined, {
      ...match.node.attrs,
      ornament: nextOrn,
      patch: nextPatch
    });
    if (this.inTransaction) {
      tr.setMeta('addToHistory', false);
    }
    this.view.dispatch(tr);
    return true;
  }

  public deleteOrnament(paraId: string): boolean {
    const match = findParagraphNodePos(this.view.state.doc, paraId);
    if (!match || match.node.type.name !== 'tok_ornament') return false;
    let tr = this.view.state.tr.delete(match.pos, match.pos + match.node.nodeSize);
    if (tr.doc.childCount === 0) {
      const emptyPara = storySchema.nodes.paragraph.create({
        id: `p-${Date.now().toString(36)}`,
        styleId: 'default-body'
      });
      tr = tr.insert(0, emptyPara);
    }
    if (this.inTransaction) {
      tr.setMeta('addToHistory', false);
    }
    this.view.dispatch(tr);
    this.view.focus();
    return true;
  }

  public moveOrnament(paraId: string, direction: 'up' | 'down'): boolean {
    const doc = this.view.state.doc;
    let targetIdx = -1;
    const offsets: number[] = [];
    let cur = 0;
    for (let i = 0; i < doc.childCount; i++) {
      offsets.push(cur);
      const child = doc.child(i);
      if (child.attrs?.id === paraId && child.type.name === 'tok_ornament') {
        targetIdx = i;
      }
      cur += child.nodeSize;
    }
    if (targetIdx < 0) return false;
    const swapIdx = direction === 'up' ? targetIdx - 1 : targetIdx + 1;
    if (swapIdx < 0 || swapIdx >= doc.childCount) return false;

    const ornNode = doc.child(targetIdx);
    const otherNode = doc.child(swapIdx);
    let tr = this.view.state.tr;
    if (direction === 'up') {
      const from = offsets[swapIdx];
      const to = offsets[targetIdx] + ornNode.nodeSize;
      tr = tr.replaceWith(from, to, [ornNode, otherNode]);
      tr.setSelection(NodeSelection.create(tr.doc, from));
    } else {
      const from = offsets[targetIdx];
      const to = offsets[swapIdx] + otherNode.nodeSize;
      tr = tr.replaceWith(from, to, [otherNode, ornNode]);
      tr.setSelection(NodeSelection.create(tr.doc, from + otherNode.nodeSize));
    }
    this.view.dispatch(tr);
    this.view.focus();
    return true;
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

  /** Sets the base editor display font family so document font changes reflect immediately. */
  public setFontFamily(family: string): void {
    const clean = (family || '').trim().replace(/["']/g, '');
    const dom = this.view.dom as HTMLElement;
    dom.style.fontFamily = clean ? `"${clean}", var(--tok-font-hebrew-body)` : '';
  }

  public loadStory(paragraphs: StoryParagraph[], resetHistory = true): void {
    let mounted = paragraphs;
    if (this.virtualWindowSize > 0 && paragraphs.length > this.virtualWindowSize) {
      this.fullStoryBuffer = paragraphs.map((p) => ({ ...p }));
      this.virtualWindowStart = Math.min(
        this.virtualWindowStart,
        Math.max(0, paragraphs.length - this.virtualWindowSize)
      );
      mounted = this.fullStoryBuffer.slice(
        this.virtualWindowStart,
        this.virtualWindowStart + this.virtualWindowSize
      );
    } else {
      this.fullStoryBuffer = null;
      this.virtualWindowStart = 0;
    }

    const doc = storyToDoc(mounted, storySchema);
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

  public getLastActiveParagraphId(): string | null {
    return this.getStorySelection()?.paraId ?? null;
  }

  /** Current paragraphs as edited with semantic spans and style patches. */
  public getStory(freshFromDom = false): StoryParagraph[] {
    if (freshFromDom && this.debounceTimer) {
      clearTimeout(this.debounceTimer);
      this.debounceTimer = null;
    }
    if (this.fullStoryBuffer && this.virtualWindowSize > 0) {
      this.syncWindowedEdits();
      return this.fullStoryBuffer;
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

  public focusParagraph(paraId: string): void {
    const pmSel = storySelectionToPmSelection(this.view.state.doc, { paraId, start: 0, end: 0, isCollapsed: true });
    if (!pmSel) return;
    const tr = this.view.state.tr.setSelection(pmSel).setMeta('addToHistory', false).scrollIntoView();
    this.suppressEvents = true;
    try {
      this.view.dispatch(tr);
      this.view.focus();
    } finally {
      this.suppressEvents = false;
    }
  }

  public executeTransaction(
    _description: string,
    fn: () => void,
    hooks?: { onUndo?: () => void; onRedo?: () => void }
  ): void {
    const wasInTx = this.inTransaction;
    if (wasInTx) {
      fn();
      return;
    }

    const stateBefore = this.view.state;
    const docBefore = stateBefore.doc;
    this.inTransaction = true;

    try {
      fn();
    } finally {
      this.inTransaction = false;
    }

    const finalDoc = this.view.state.doc;
    const finalStorySel = pmSelectionToStorySelection(finalDoc, this.view.state.selection);

    if (!finalDoc.eq(docBefore)) {
      this.view.updateState(stateBefore);
      const tr = stateBefore.tr.replaceWith(0, docBefore.content.size, finalDoc.content);
      if (finalStorySel) {
        const mappedSel = storySelectionToPmSelection(tr.doc, finalStorySel);
        if (mappedSel) {
          tr.setSelection(mappedSel);
        }
      }
      this.suppressEvents = true;
      try {
        this.view.dispatch(tr);
      } finally {
        this.suppressEvents = false;
      }

      if (hooks?.onUndo || hooks?.onRedo) {
        this.undoHooks.set(undoDepth(this.view.state), hooks);
      }
      this.redoHooks = [];
    }

    this.notifyHistoryChange();
    if (this.onTextChangeCallback) {
      this.onTextChangeCallback('', '');
    }
    if (this.onStoryChangeCallback) {
      this.onStoryChangeCallback(this.getStory());
    }
  }

  public getSelectionFormat(): CharacterFormat {
    const { state } = this.view;
    const { selection } = state;
    if (selection.empty) {
      const marks = state.storedMarks || selection.$from.marks();
      return marksToFormat(marks);
    }

    const { from, to } = selection;
    let firstMarks = selection.$from.marks();
    state.doc.nodesBetween(from, to, (node) => {
      if (node.isText && node.marks.length > 0) {
        firstMarks = node.marks;
        return false;
      }
      return true;
    });
    return marksToFormat(firstMarks);
  }

  public toggleFormatSelection(style: 'bold' | 'italic' | 'underline'): void {
    const markType =
      style === 'bold'
        ? storySchema.marks.strong
        : style === 'italic'
          ? storySchema.marks.em
          : storySchema.marks.underline;
    if (!markType) return;
    toggleMark(markType)(this.view.state, (tr) => this.view.dispatch(tr));
  }

  private mergeTextStyleAttrs(
    existingAttrs: Record<string, any> | null | undefined,
    format: Partial<CharacterFormat>
  ): Record<string, any> {
    return {
      characterStyleId:
        format.characterStyleId !== undefined
          ? format.characterStyleId || null
          : (existingAttrs?.characterStyleId ?? null),
      fontFamily:
        format.fontFamily !== undefined
          ? format.fontFamily || null
          : (existingAttrs?.fontFamily ?? null),
      fontSizePt:
        format.fontSizePt !== undefined
          ? format.fontSizePt ?? null
          : (existingAttrs?.fontSizePt ?? null),
      fontScale:
        format.fontScale !== undefined
          ? format.fontScale ?? null
          : (existingAttrs?.fontScale ?? null),
      trackingEm:
        format.trackingEm !== undefined
          ? format.trackingEm ?? null
          : (existingAttrs?.trackingEm ?? null),
      color:
        format.color !== undefined
          ? format.color || null
          : (existingAttrs?.color ?? null)
    };
  }

  public formatSelection(format: Partial<CharacterFormat>): void {
    const { state } = this.view;
    const { from, to, empty } = state.selection;
    let tr = state.tr;
    if (this.inTransaction) {
      tr.setMeta('addToHistory', false);
    }

    const textStyleType = storySchema.marks.textStyle;
    const hasTextStylePatch =
      format.characterStyleId !== undefined ||
      format.fontFamily !== undefined ||
      format.fontSizePt !== undefined ||
      format.fontScale !== undefined ||
      format.trackingEm !== undefined ||
      format.color !== undefined;

    const nonTextStyleMarks = formatToMarks(format as CharacterFormat, storySchema).filter(
      (m) => m.type !== textStyleType
    );

    if (empty) {
      if (format.fontWeight !== undefined && format.fontWeight < 600 && storySchema.marks.strong) {
        tr = tr.removeStoredMark(storySchema.marks.strong);
      }
      if (format.italic === false && storySchema.marks.em) {
        tr = tr.removeStoredMark(storySchema.marks.em);
      }
      if (format.underline === false && storySchema.marks.underline) {
        tr = tr.removeStoredMark(storySchema.marks.underline);
      }
      for (const m of nonTextStyleMarks) {
        tr = tr.addStoredMark(m);
      }
      if (hasTextStylePatch && textStyleType) {
        const activeMarks = state.storedMarks || state.selection.$from.marks();
        const existing = textStyleType.isInSet(activeMarks);
        const merged = this.mergeTextStyleAttrs(existing?.attrs, format);
        const hasAny = Object.values(merged).some((v) => v !== null && v !== undefined && v !== '');
        if (hasAny) {
          tr = tr.addStoredMark(textStyleType.create(merged));
        } else if (existing) {
          tr = tr.removeStoredMark(textStyleType);
        }
      }
      this.view.dispatch(tr);
      return;
    }

    if (format.fontWeight !== undefined && format.fontWeight < 600 && storySchema.marks.strong) {
      tr = tr.removeMark(from, to, storySchema.marks.strong);
    }
    if (format.italic === false && storySchema.marks.em) {
      tr = tr.removeMark(from, to, storySchema.marks.em);
    }
    if (format.underline === false && storySchema.marks.underline) {
      tr = tr.removeMark(from, to, storySchema.marks.underline);
    }
    for (const m of nonTextStyleMarks) {
      tr = tr.addMark(from, to, m);
    }
    if (hasTextStylePatch && textStyleType) {
      state.doc.nodesBetween(from, to, (node, pos) => {
        if (!node.isText) return;
        const segFrom = Math.max(from, pos);
        const segTo = Math.min(to, pos + node.nodeSize);
        if (segFrom >= segTo) return;
        const existing = textStyleType.isInSet(node.marks);
        const merged = this.mergeTextStyleAttrs(existing?.attrs, format);
        const hasAny = Object.values(merged).some((v) => v !== null && v !== undefined && v !== '');
        if (hasAny) {
          tr = tr.addMark(segFrom, segTo, textStyleType.create(merged));
        } else if (existing) {
          tr = tr.removeMark(segFrom, segTo, textStyleType);
        }
      });
    }

    this.view.dispatch(tr);
  }

  public clearFormattingSelection(clearParagraphPatch = false): void {
    if (clearParagraphPatch) {
      const { state } = this.view;
      const { from, to } = state.selection;
      let tr = state.tr;
      for (const markName of Object.keys(state.schema.marks)) {
        tr = tr.removeMark(from, to, state.schema.marks[markName]);
      }
      if (state.selection.empty) {
        tr = tr.setStoredMarks([]);
      }
      state.doc.nodesBetween(from, to, (node, pos) => {
        if (node.type.name === 'paragraph' && node.attrs.patch) {
          tr = tr.setNodeMarkup(pos, undefined, { ...node.attrs, patch: null });
          return false;
        }
        return true;
      });
      if (this.inTransaction) {
        tr.setMeta('addToHistory', false);
      }
      this.view.dispatch(tr);
      return;
    }
    clearFormattingCommand(this.view.state, (tr) => {
      if (this.inTransaction) {
        tr.setMeta('addToHistory', false);
      }
      this.view.dispatch(tr);
    });
  }

  public setParagraphPatch(paraId: string, patch: Partial<ParagraphStylePatch>): void {
    const match = findParagraphNodePos(this.view.state.doc, paraId);
    if (!match) return;

    const currentPatch = (match.node.attrs.patch as ParagraphStylePatch | null) || {};
    const nextPatch = mergeParagraphPatch(currentPatch, patch);

    const tr = this.view.state.tr.setNodeMarkup(match.pos, undefined, {
      ...match.node.attrs,
      patch: nextPatch
    });
    if (this.inTransaction) {
      tr.setMeta('addToHistory', false);
    }
    this.view.dispatch(tr);
  }

  public setParagraphPatches(
    updates: Array<{ paraId: string; patch: Partial<ParagraphStylePatch> }>,
    description = 'עיצוב פסקאות'
  ): void {
    if (updates.length === 0) return;
    const patchById = new Map<string, Partial<ParagraphStylePatch>>();
    for (const u of updates) {
      const existing = patchById.get(u.paraId);
      patchById.set(u.paraId, existing ? { ...existing, ...u.patch } : u.patch);
    }
    this.executeTransaction(description, () => {
      const tr = this.view.state.tr;
      let changed = false;
      this.view.state.doc.descendants((node, pos) => {
        if (node.type.name === 'paragraph' && typeof node.attrs.paraId === 'string') {
          const patch = patchById.get(node.attrs.paraId);
          if (patch) {
            const prevPatch = (node.attrs.patch || {}) as ParagraphStylePatch;
            tr.setNodeMarkup(pos, undefined, {
              ...node.attrs,
              patch: mergeParagraphPatch(prevPatch, patch)
            });
            changed = true;
          }
        }
      });
      if (changed) {
        if (this.inTransaction) {
          tr.setMeta('addToHistory', false);
        }
        this.view.dispatch(tr);
      }
    });
  }

  public setParagraphStyle(paraId: string, styleId: string): void {
    const match = findParagraphNodePos(this.view.state.doc, paraId);
    if (!match) return;

    const tr = this.view.state.tr.setNodeMarkup(match.pos, undefined, {
      ...match.node.attrs,
      styleId
    });
    if (this.inTransaction) {
      tr.setMeta('addToHistory', false);
    }
    this.view.dispatch(tr);
  }

  public indentParagraph(paraId: string, deltaPt = 14.17): void {
    const p = this.getParagraph(paraId);
    if (!p) return;
    const currentIndent = p.patch?.firstLineIndentPt ?? 0;
    this.setParagraphPatch(paraId, { firstLineIndentPt: Math.max(0, currentIndent + deltaPt) });
  }

  public outdentParagraph(paraId: string, deltaPt = 14.17): void {
    const p = this.getParagraph(paraId);
    if (!p) return;
    const currentIndent = p.patch?.firstLineIndentPt ?? 0;
    this.setParagraphPatch(paraId, { firstLineIndentPt: Math.max(0, currentIndent - deltaPt) });
  }

  public splitParagraphAtCaret(): void {
    const { state } = this.view;
    const { $from } = state.selection;
    if ($from.depth < 1 || $from.parent.type.name !== 'paragraph') return;

    const tr = state.tr.split($from.pos);
    if (this.inTransaction) {
      tr.setMeta('addToHistory', false);
    }
    this.view.dispatch(tr);
  }

  public mergeParagraphWithPrevious(paraId: string): void {
    const match = findParagraphNodePos(this.view.state.doc, paraId);
    if (!match || match.index === 0) return;

    const prevNode = this.view.state.doc.child(match.index - 1);
    if (prevNode.type.name !== 'paragraph' || match.node.type.name !== 'paragraph') return;

    const tr = this.view.state.tr.join(match.pos);
    if (this.inTransaction) {
      tr.setMeta('addToHistory', false);
    }
    this.view.dispatch(tr);
  }

  public undo(): boolean {
    const depthBefore = undoDepth(this.view.state);
    let didRun = false;
    const ok = pmUndo(this.view.state, (tr) => {
      didRun = true;
      this.suppressEvents = true;
      try {
        this.view.dispatch(tr);
      } finally {
        this.suppressEvents = false;
      }
    });
    if (!ok || !didRun) return false;

    const hook = this.undoHooks.get(depthBefore);
    if (hook) {
      this.undoHooks.delete(depthBefore);
      this.redoHooks.push(hook);
      hook.onUndo?.();
    }

    this.notifyHistoryChange();
    if (this.onTextChangeCallback) {
      this.onTextChangeCallback('', '');
    }
    if (this.onStoryChangeCallback) {
      this.onStoryChangeCallback(this.getStory());
    }
    return true;
  }

  public redo(): boolean {
    let didRun = false;
    const ok = pmRedo(this.view.state, (tr) => {
      didRun = true;
      this.suppressEvents = true;
      try {
        this.view.dispatch(tr);
      } finally {
        this.suppressEvents = false;
      }
    });
    if (!ok || !didRun) return false;

    const hook = this.redoHooks.pop();
    if (hook) {
      this.undoHooks.set(undoDepth(this.view.state), hook);
      hook.onRedo?.();
    }

    this.notifyHistoryChange();
    if (this.onTextChangeCallback) {
      this.onTextChangeCallback('', '');
    }
    if (this.onStoryChangeCallback) {
      this.onStoryChangeCallback(this.getStory());
    }
    return true;
  }

  public findAll(options: FindOptions): FindResult[] {
    return findAllInParagraphs(this.getStory(), options);
  }

  public findNext(options: FindOptions): FindResult | null {
    const sel = this.getStorySelection();
    const fromParaId = sel ? sel.paraId : '';
    const fromOffset = sel ? sel.end : 0;
    const match = findNextInParagraphs(this.getStory(), fromParaId, fromOffset, options);
    if (match) {
      this.setStorySelection({
        paraId: match.paraId,
        start: match.start,
        end: match.end,
        isCollapsed: false,
        anchorParaId: match.paraId,
        anchorOffset: match.start,
        focusParaId: match.paraId,
        focusOffset: match.end
      });
    }
    return match;
  }

  public findPrev(options: FindOptions): FindResult | null {
    const sel = this.getStorySelection();
    const fromParaId = sel ? sel.paraId : '';
    const fromOffset = sel ? sel.start : 0;
    const match = findPrevInParagraphs(this.getStory(), fromParaId, fromOffset, options);
    if (match) {
      this.setStorySelection({
        paraId: match.paraId,
        start: match.start,
        end: match.end,
        isCollapsed: false,
        anchorParaId: match.paraId,
        anchorOffset: match.start,
        focusParaId: match.paraId,
        focusOffset: match.end
      });
    }
    return match;
  }

  public replaceNext(replacement: string, options: FindOptions): boolean {
    const sel = this.getStorySelection();
    let match: FindResult | null = null;

    if (sel && !sel.isCollapsed) {
      const p = this.getParagraph(sel.paraId);
      if (p) {
        const textSlice = Array.from(p.text).slice(sel.start, sel.end).join('');
        const matches = findAllInParagraphs(
          [{ id: p.id, styleId: p.styleId, text: textSlice }],
          options
        );
        if (matches.length > 0 && matches[0].start === 0 && matches[0].end === sel.end - sel.start) {
          match = {
            paraId: sel.paraId,
            paraIndex: 0,
            start: sel.start,
            end: sel.end,
            matchedText: textSlice
          };
        }
      }
    }

    if (!match) {
      match = this.findNext(options);
    }

    if (!match) return false;

    const nodeMatch = findParagraphNodePos(this.view.state.doc, match.paraId);
    if (!nodeMatch) return false;

    const computeReplacement = (matchedText: string): string => {
      if (!options.useRegex) return replacement;
      try {
        const re = new RegExp(options.query, options.matchCase ? 'u' : 'iu');
        return matchedText.replace(re, replacement);
      } catch {
        return replacement;
      }
    };

    const resolvedRep = computeReplacement(match.matchedText);
    const map = buildOffsetMap(nodeMatch.node.textContent);
    const fromPos = nodeMatch.pos + 1 + codepointToUtf16(map, match.start);
    const toPos = nodeMatch.pos + 1 + codepointToUtf16(map, match.end);
    const repLen = Array.from(resolvedRep).length;

    const tr = this.view.state.tr.insertText(resolvedRep, fromPos, toPos);
    if (this.inTransaction) {
      tr.setMeta('addToHistory', false);
    }
    this.view.dispatch(tr);

    this.setStorySelection({
      paraId: match.paraId,
      start: match.start,
      end: match.start + repLen,
      isCollapsed: false,
      anchorParaId: match.paraId,
      anchorOffset: match.start,
      focusParaId: match.paraId,
      focusOffset: match.start + repLen
    });

    return true;
  }

  public replaceAll(replacement: string, options: FindOptions): number {
    const allMatches = findAllInParagraphs(this.getStory(), options);
    if (allMatches.length === 0) return 0;

    let regexReplacer: RegExp | null = null;
    if (options.useRegex) {
      try {
        regexReplacer = new RegExp(options.query, options.matchCase ? 'u' : 'iu');
      } catch {
        regexReplacer = null;
      }
    }

    const byPara = new Map<string, FindResult[]>();
    for (const m of allMatches) {
      const list = byPara.get(m.paraId) || [];
      list.push(m);
      byPara.set(m.paraId, list);
    }

    let tr = this.view.state.tr;
    // Iterate paragraphs in reverse document order so earlier positions stay valid
    const entries: Array<{ pos: number; textContent: string; matches: FindResult[] }> = [];
    for (const [paraId, matches] of byPara.entries()) {
      const nodeMatch = findParagraphNodePos(this.view.state.doc, paraId);
      if (nodeMatch) {
        entries.push({
          pos: nodeMatch.pos,
          textContent: nodeMatch.node.textContent,
          matches: matches.sort((a, b) => b.start - a.start)
        });
      }
    }
    entries.sort((a, b) => b.pos - a.pos);

    for (const entry of entries) {
      const map = buildOffsetMap(entry.textContent);
      for (const m of entry.matches) {
        const fromPos = entry.pos + 1 + codepointToUtf16(map, m.start);
        const toPos = entry.pos + 1 + codepointToUtf16(map, m.end);
        const repText = regexReplacer ? m.matchedText.replace(regexReplacer, replacement) : replacement;
        tr = tr.insertText(repText, fromPos, toPos);
      }
    }

    if (this.inTransaction) {
      tr.setMeta('addToHistory', false);
    }
    this.view.dispatch(tr);

    return allMatches.length;
  }
}
