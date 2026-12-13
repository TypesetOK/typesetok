import { Node as PMNode } from 'prosemirror-model';
import { Plugin, PluginKey } from 'prosemirror-state';
import { Decoration, DecorationSet } from 'prosemirror-view';

export const bidiPluginKey = new PluginKey<DecorationSet>('tokBidiIsolation');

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

export function createBidiPlugin(): Plugin<DecorationSet> {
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
      }
    }
  });
}
