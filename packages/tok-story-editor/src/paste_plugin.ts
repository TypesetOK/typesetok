import { Plugin, PluginKey } from 'prosemirror-state';
import { ParagraphStylePatch } from './types.js';

export const uniqueParaIdPluginKey = new PluginKey('tokUniqueParaId');

function generateUniqueId(baseId: string, existing: Set<string>): string {
  if (baseId) {
    let n = 1;
    while (existing.has(`${baseId}.${n}`)) {
      n++;
    }
    return `${baseId}.${n}`;
  }
  let candidate = `p-${Math.random().toString(36).slice(2, 8)}`;
  while (existing.has(candidate)) {
    candidate = `p-${Math.random().toString(36).slice(2, 8)}`;
  }
  return candidate;
}

export function createUniqueParaIdPlugin(): Plugin {
  return new Plugin({
    key: uniqueParaIdPluginKey,
    appendTransaction(transactions, _oldState, newState) {
      if (!transactions.some((tr) => tr.docChanged)) {
        return null;
      }

      const seen = new Set<string>();
      const updates: Array<{ pos: number; attrs: Record<string, unknown> }> = [];

      newState.doc.forEach((node, pos) => {
        const rawId = typeof node.attrs.id === 'string' ? node.attrs.id : '';
        if (!rawId || seen.has(rawId)) {
          const isSplitDuplicate = Boolean(rawId && seen.has(rawId));
          const newId = generateUniqueId(rawId, seen);
          seen.add(newId);

          let nextPatch = node.attrs.patch
            ? ({ ...(node.attrs.patch as ParagraphStylePatch) } as ParagraphStylePatch)
            : null;

          if (isSplitDuplicate && nextPatch) {
            delete nextPatch.dropCap;
            delete nextPatch.hangFirstWordLines;
            if (Object.keys(nextPatch).length === 0) {
              nextPatch = null;
            }
          }

          updates.push({
            pos,
            attrs: {
              ...node.attrs,
              id: newId,
              patch: nextPatch
            }
          });
        } else {
          seen.add(rawId);
        }
      });

      if (updates.length === 0) {
        return null;
      }

      const tr = newState.tr;
      for (const u of updates) {
        tr.setNodeMarkup(u.pos, undefined, u.attrs);
      }
      tr.setMeta('addToHistory', false);
      return tr;
    }
  });
}
