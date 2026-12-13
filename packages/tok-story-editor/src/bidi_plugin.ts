import { Node as PMNode } from 'prosemirror-model';
import { EditorState, Plugin, PluginKey, Transaction } from 'prosemirror-state';
import { Decoration, DecorationSet } from 'prosemirror-view';
import { ParagraphStylePatch } from './types.js';

export const bidiPluginKey = new PluginKey<DecorationSet>('tokBidiIsolation');
export const currentParagraphPluginKey = new PluginKey<DecorationSet>('tokCurrentParagraph');

export function createCurrentParagraphPlugin(): Plugin<DecorationSet> {
  return new Plugin<DecorationSet>({
    key: currentParagraphPluginKey,
    props: {
      decorations(state) {
        const { $anchor } = state.selection;
        if ($anchor.depth < 1) return DecorationSet.empty;
        const topNode = $anchor.node(1);
        if (topNode.type.name !== 'paragraph') return DecorationSet.empty;
        const pos = $anchor.before(1);
        return DecorationSet.create(state.doc, [
          Decoration.node(pos, pos + topNode.nodeSize, { class: 'tok-current' })
        ]);
      }
    }
  });
}

const LATIN_RUN_RE = /[A-Za-z](?:[A-Za-z0-9 \t.,:;!?'"()[\]{}\-/+*=&#@%_]*[A-Za-z0-9)])?/g;

export function computeParagraphLtrDecorations(pNode: PMNode, pPos: number): Decoration[] {
  if (pNode.type.name !== 'paragraph' || pNode.content.size === 0) {
    return [];
  }
  const decos: Decoration[] = [];
  pNode.forEach((child, offset) => {
    if (!child.isText || !child.text) return;
    LATIN_RUN_RE.lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = LATIN_RUN_RE.exec(child.text)) !== null) {
      const from = pPos + 1 + offset + match.index;
      const to = from + match[0].length;
      decos.push(
        Decoration.inline(from, to, {
          class: 'tok-ltr-run',
          dir: 'ltr'
        })
      );
    }
  });
  return decos;
}

function buildAllLtrDecorations(doc: PMNode): DecorationSet {
  const decos: Decoration[] = [];
  doc.descendants((node, pos) => {
    if (node.type.name === 'paragraph') {
      decos.push(...computeParagraphLtrDecorations(node, pos));
      return false;
    }
    return true;
  });
  return DecorationSet.create(doc, decos);
}

export function setParagraphsDirection(
  state: EditorState,
  dispatch: ((tr: Transaction) => void) | undefined,
  direction: 'Rtl' | 'Ltr'
): boolean {
  const { from, to } = state.selection;
  const tr = state.tr;
  let changed = false;

  state.doc.nodesBetween(from, to, (node, pos) => {
    if (node.type.name === 'paragraph') {
      const currentPatch = (node.attrs.patch as ParagraphStylePatch | null) || {};
      if (currentPatch.direction !== direction) {
        tr.setNodeMarkup(pos, undefined, {
          ...node.attrs,
          patch: { ...currentPatch, direction }
        });
        changed = true;
      }
      return false;
    }
    return true;
  });

  if (changed && dispatch) {
    dispatch(tr);
  }
  return changed;
}

export function createBidiPlugin(): Plugin<DecorationSet> {
  let lastCtrlSide: 'left' | 'right' | null = null;
  let lastShiftSide: 'left' | 'right' | null = null;

  return new Plugin<DecorationSet>({
    key: bidiPluginKey,
    state: {
      init(_, { doc }) {
        return buildAllLtrDecorations(doc);
      },
      apply(tr, set) {
        if (!tr.docChanged) return set;

        let next = set.map(tr.mapping, tr.doc);
        const dirtyParagraphs = new Map<number, PMNode>();

        const mapping = tr.mapping;
        for (let i = 0; i < tr.steps.length; i++) {
          const stepMap = tr.steps[i].getMap();
          const sliceMapping = mapping.slice(i + 1);
          stepMap.forEach((_oldStart, _oldEnd, newStart, newEnd) => {
            const from = Math.max(0, Math.min(tr.doc.content.size, sliceMapping.map(newStart, -1)));
            const to = Math.max(from, Math.min(tr.doc.content.size, sliceMapping.map(newEnd, 1)));
            tr.doc.nodesBetween(from, to, (node, pos) => {
              if (node.type.name === 'paragraph') {
                dirtyParagraphs.set(pos, node);
                return false;
              }
              return true;
            });
          });
        }

        if (dirtyParagraphs.size === 0) return next;

        const toAdd: Decoration[] = [];
        for (const [pos, node] of dirtyParagraphs.entries()) {
          const existing = next.find(pos + 1, pos + 1 + node.content.size);
          if (existing.length > 0) {
            next = next.remove(existing);
          }
          toAdd.push(...computeParagraphLtrDecorations(node, pos));
        }

        if (toAdd.length > 0) {
          next = next.add(tr.doc, toAdd);
        }
        return next;
      }
    },
    props: {
      decorations(state) {
        return bidiPluginKey.getState(state);
      },
      handleDOMEvents: {
        keyup(_view, e) {
          if (e.code === 'ControlLeft' || e.code === 'ControlRight') {
            lastCtrlSide = null;
          } else if (e.code === 'ShiftLeft' || e.code === 'ShiftRight') {
            lastShiftSide = null;
          }
          return false;
        }
      },
      handleKeyDown(view, e) {
        if (e.code === 'ControlLeft') lastCtrlSide = 'left';
        else if (e.code === 'ControlRight') lastCtrlSide = 'right';
        else if (e.code === 'ShiftLeft') lastShiftSide = 'left';
        else if (e.code === 'ShiftRight') lastShiftSide = 'right';

        if (e.ctrlKey && e.shiftKey && !e.altKey && !e.metaKey) {
          const isRightCombo =
            (e.code === 'ShiftRight' && lastCtrlSide === 'right') ||
            (e.code === 'ControlRight' && lastShiftSide === 'right');
          if (isRightCombo) {
            e.preventDefault();
            return setParagraphsDirection(view.state, view.dispatch, 'Rtl');
          }

          const isLeftCombo =
            (e.code === 'ShiftLeft' && lastCtrlSide === 'left') ||
            (e.code === 'ControlLeft' && lastShiftSide === 'left');
          if (isLeftCombo) {
            e.preventDefault();
            return setParagraphsDirection(view.state, view.dispatch, 'Ltr');
          }
        }

        return false;
      }
    }
  });
}
