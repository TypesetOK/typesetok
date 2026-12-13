import { Fragment, Node as PMNode, Slice } from 'prosemirror-model';
import { Plugin, PluginKey } from 'prosemirror-state';
import { ParagraphStylePatch } from './types.js';

export const uniqueParaIdPluginKey = new PluginKey('tokUniqueParaId');
export const pastePluginKey = new PluginKey('tokPasteFilter');

const ALLOWED_STYLE_PROPS = new Set([
  'font-weight',
  'font-style',
  'text-decoration',
  'text-decoration-line',
  'font-family',
  'font-size',
  'color',
  'text-align',
  'direction',
  'letter-spacing'
]);

export function sanitizePastedHtml(html: string): string {
  if (!html) return '';
  let clean = html
    // Remove Word conditional comments and regular HTML comments
    .replace(/<!--\[if[\s\S]*?<!\[endif\]-->/gi, '')
    .replace(/<!--[\s\S]*?-->/g, '')
    // Remove dangerous or non-content tags with their bodies
    .replace(/<(script|style|xml|head|title|meta|link|object|embed|iframe)\b[^>]*>[\s\S]*?<\/\1>/gi, '')
    .replace(/<(meta|link)\b[^>]*\/?>/gi, '')
    // Remove Office XML namespace tags (<o:p>, <w:...>, etc.) keeping inner text
    .replace(/<\/?(?:o|w|v|m|st1):[^>]*>/gi, '');

  // Filter inline style attributes to keep only semantic typography/layout properties
  clean = clean.replace(/\sstyle\s*=\s*(?:"([^"]*)"|'([^']*)')/gi, (_m, dVal, sVal) => {
    const raw = dVal ?? sVal ?? '';
    const kept: string[] = [];
    for (const decl of raw.split(';')) {
      const colonIdx = decl.indexOf(':');
      if (colonIdx === -1) continue;
      const prop = decl.slice(0, colonIdx).trim().toLowerCase();
      const val = decl.slice(colonIdx + 1).trim();
      if (!prop || !val || prop.startsWith('mso-')) continue;
      if (ALLOWED_STYLE_PROPS.has(prop)) {
        kept.push(`${prop}: ${val}`);
      }
    }
    return kept.length > 0 ? ` style="${kept.join('; ')}"` : '';
  });

  // Remove data-para-id and Word class names
  clean = clean
    .replace(/\sdata-para-id\s*=\s*(?:"[^"]*"|'[^']*')/gi, '')
    .replace(/\sclass\s*=\s*(?:"([^"]*)"|'([^']*)')/gi, (_m, dVal, sVal) => {
      const raw = dVal ?? sVal ?? '';
      const kept = raw
        .split(/\s+/)
        .filter((c: string) => c === 'tok-ref-link' || c === 'tok-has-drop-cap');
      return kept.length > 0 ? ` class="${kept.join(' ')}"` : '';
    });

  return clean;
}

function stripFragmentIds(fragment: Fragment): Fragment {
  const children: PMNode[] = [];
  fragment.forEach((node) => {
    let nextNode = node;
    if (node.content.size > 0) {
      nextNode = node.copy(stripFragmentIds(node.content));
    }
    if (typeof nextNode.attrs?.id === 'string' && nextNode.attrs.id !== '') {
      nextNode = nextNode.type.create(
        { ...nextNode.attrs, id: '' },
        nextNode.content,
        nextNode.marks
      );
    }
    children.push(nextNode);
  });
  return Fragment.fromArray(children);
}

export function stripSliceParaIds(slice: Slice): Slice {
  return new Slice(stripFragmentIds(slice.content), slice.openStart, slice.openEnd);
}

export function createPastePlugin(): Plugin {
  return new Plugin({
    key: pastePluginKey,
    props: {
      transformPastedHTML(html) {
        return sanitizePastedHtml(html);
      },
      transformPasted(slice) {
        return stripSliceParaIds(slice);
      }
    }
  });
}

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
