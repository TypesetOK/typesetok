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

const FORBIDDEN_TAGS = new Set([
  'script',
  'style',
  'xml',
  'head',
  'title',
  'meta',
  'link',
  'object',
  'embed',
  'iframe',
  'svg',
  'math',
  'form',
  'input',
  'button',
  'textarea',
  'select'
]);

function filterInlineStyle(raw: string): string {
  const kept: string[] = [];
  for (const decl of raw.split(';')) {
    const colonIdx = decl.indexOf(':');
    if (colonIdx === -1) continue;
    const prop = decl.slice(0, colonIdx).trim().toLowerCase();
    const val = decl.slice(colonIdx + 1).trim();
    if (!prop || !val || prop.startsWith('mso-')) continue;
    if (/url\s*\(|expression\s*\(|javascript:/i.test(val)) continue;
    if (ALLOWED_STYLE_PROPS.has(prop)) {
      kept.push(`${prop}: ${val}`);
    }
  }
  return kept.join('; ');
}

function sanitizeDomNode(node: Node): void {
  for (const child of Array.from(node.childNodes)) {
    if (child.nodeType === 8) {
      node.removeChild(child);
      continue;
    }
    if (child.nodeType !== 1) continue;
    const elem = child as Element;
    const tag = elem.tagName.toLowerCase();
    if (FORBIDDEN_TAGS.has(tag)) {
      node.removeChild(elem);
      continue;
    }
    if (/^(?:o|w|v|m|st1):/.test(tag)) {
      sanitizeDomNode(elem);
      while (elem.firstChild) {
        node.insertBefore(elem.firstChild, elem);
      }
      node.removeChild(elem);
      continue;
    }
    for (const attr of Array.from(elem.attributes)) {
      const name = attr.name.toLowerCase();
      if (name.startsWith('on') || name === 'data-para-id') {
        elem.removeAttribute(attr.name);
        continue;
      }
      if (name === 'style') {
        const filtered = filterInlineStyle(attr.value);
        if (filtered) {
          elem.setAttribute('style', filtered);
        } else {
          elem.removeAttribute('style');
        }
        continue;
      }
      if (name === 'class') {
        const kept = attr.value
          .split(/\s+/)
          .filter((c) => c === 'tok-ref-link' || c === 'tok-has-drop-cap');
        if (kept.length > 0) {
          elem.setAttribute('class', kept.join(' '));
        } else {
          elem.removeAttribute('class');
        }
        continue;
      }
      if (name === 'href' || name === 'src') {
        const val = attr.value.trim().toLowerCase();
        if (
          val.startsWith('javascript:') ||
          val.startsWith('vbscript:') ||
          val.startsWith('data:text/html')
        ) {
          elem.removeAttribute(attr.name);
        }
      }
    }
    sanitizeDomNode(elem);
  }
}

export function sanitizePastedHtml(html: string): string {
  if (!html) return '';
  if (typeof DOMParser !== 'undefined') {
    try {
      const doc = new DOMParser().parseFromString(html, 'text/html');
      sanitizeDomNode(doc.body);
      return doc.body.innerHTML;
    } catch {
      // Fall through to strict regex fallback when DOMParser fails.
    }
  }
  let clean = html
    .replace(/<!--\[if[\s\S]*?<!\[endif\]-->/gi, '')
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<(script|style|xml|head|title|meta|link|object|embed|iframe)\b[^>]*>[\s\S]*?<\/\1>/gi, '')
    .replace(/<(meta|link)\b[^>]*\/?>/gi, '')
    .replace(/\son[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '')
    .replace(/<\/?(?:o|w|v|m|st1):[^>]*>/gi, '');

  clean = clean.replace(/\sstyle\s*=\s*(?:"([^"]*)"|'([^']*)')/gi, (_m, dVal, sVal) => {
    const filtered = filterInlineStyle(dVal ?? sVal ?? '');
    return filtered ? ` style="${filtered}"` : '';
  });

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
