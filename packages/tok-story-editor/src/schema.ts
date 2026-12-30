import { Schema, NodeSpec, MarkSpec, DOMOutputSpec } from 'prosemirror-model';
import { tableNodes } from 'prosemirror-tables';
import {
  ImageAttachmentData,
  OrnamentRefData,
  ParagraphStylePatch,
  ReferenceLinkMeta,
  TableBlockData,
  TableCellMergeData
} from './types.js';
import { getVectorOrnamentLabel } from './ornaments.js';

function alignmentToCss(alignment: ParagraphStylePatch['alignment']): string | undefined {
  if (!alignment) return undefined;
  if (alignment === 'Justified' || alignment === 'JustifiedAll') return 'justify';
  if (alignment === 'InvertedGoblet') return 'center';
  return alignment.toLowerCase();
}

function cssToAlignment(textAlign: string): ParagraphStylePatch['alignment'] | undefined {
  if (!textAlign) return undefined;
  if (textAlign === 'justify') return 'Justified';
  if (textAlign === 'right') return 'Right';
  if (textAlign === 'left') return 'Left';
  if (textAlign === 'center') return 'Center';
  return undefined;
}

export function buildParagraphStyleString(patch?: ParagraphStylePatch | null): string {
  if (!patch) return '';
  const parts: string[] = [];
  const align = alignmentToCss(patch.alignment);
  if (align) parts.push(`text-align: ${align}`);
  if (patch.alignment === 'JustifiedAll') {
    parts.push('text-align-last: justify');
  } else if (patch.centerLastLine) {
    parts.push('text-align-last: center');
  }
  if (patch.firstLineIndentPt !== undefined) parts.push(`text-indent: ${patch.firstLineIndentPt}pt`);
  if (patch.indentStartPt !== undefined) parts.push(`margin-inline-start: ${patch.indentStartPt}pt`);
  if (patch.indentEndPt !== undefined) parts.push(`margin-inline-end: ${patch.indentEndPt}pt`);
  if (patch.spaceBeforePt !== undefined) parts.push(`margin-top: ${patch.spaceBeforePt}pt`);
  if (patch.spaceAfterPt !== undefined) parts.push(`margin-bottom: ${patch.spaceAfterPt}pt`);
  if (patch.fontFamily) parts.push(`font-family: ${patch.fontFamily}`);
  if (patch.fontSizePt !== undefined) parts.push(`font-size: ${patch.fontSizePt}pt`);
  if (patch.fontWeight !== undefined) parts.push(`font-weight: ${patch.fontWeight}`);
  if (patch.lineHeightPt !== undefined) parts.push(`line-height: ${patch.lineHeightPt}pt`);
  if (patch.color) parts.push(`color: ${patch.color}`);
  return parts.join('; ');
}

export function extractPatchFromDomElement(el: HTMLElement): ParagraphStylePatch | null {
  const patch: ParagraphStylePatch = {};
  let hasPatch = false;

  const dataAlign = el.dataset?.align || el.getAttribute?.('data-align');
  if (
    dataAlign === 'Justified' ||
    dataAlign === 'JustifiedAll' ||
    dataAlign === 'InvertedGoblet' ||
    dataAlign === 'Right' ||
    dataAlign === 'Left' ||
    dataAlign === 'Center'
  ) {
    patch.alignment = dataAlign;
    hasPatch = true;
  } else {
    const rawAlign = cssToAlignment(el.style?.textAlign || '');
    if (rawAlign) {
      patch.alignment = rawAlign === 'Justified' && el.style?.textAlignLast === 'justify'
        ? 'JustifiedAll'
        : rawAlign;
      hasPatch = true;
    }
  }

  const dir = el.dir || el.getAttribute?.('dir');
  if (dir === 'ltr' || dir === 'LTR') {
    patch.direction = 'Ltr';
    hasPatch = true;
  } else if (dir === 'rtl' || dir === 'RTL') {
    patch.direction = 'Rtl';
    hasPatch = true;
  }

  const textIndent = el.style?.textIndent;
  if (textIndent && textIndent.endsWith('pt')) {
    const val = parseFloat(textIndent);
    if (!isNaN(val)) {
      patch.firstLineIndentPt = val;
      hasPatch = true;
    }
  }

  const marginStart = el.style?.marginInlineStart;
  if (marginStart && marginStart.endsWith('pt')) {
    const val = parseFloat(marginStart);
    if (!isNaN(val)) {
      patch.indentStartPt = val;
      hasPatch = true;
    }
  }

  const marginEnd = el.style?.marginInlineEnd;
  if (marginEnd && marginEnd.endsWith('pt')) {
    const val = parseFloat(marginEnd);
    if (!isNaN(val)) {
      patch.indentEndPt = val;
      hasPatch = true;
    }
  }

  const marginTop = el.style?.marginTop;
  if (marginTop && marginTop.endsWith('pt')) {
    const val = parseFloat(marginTop);
    if (!isNaN(val)) {
      patch.spaceBeforePt = val;
      hasPatch = true;
    }
  }

  const marginBottom = el.style?.marginBottom;
  if (marginBottom && marginBottom.endsWith('pt')) {
    const val = parseFloat(marginBottom);
    if (!isNaN(val)) {
      patch.spaceAfterPt = val;
      hasPatch = true;
    }
  }

  const fontFamily = el.style?.fontFamily;
  if (fontFamily) {
    patch.fontFamily = fontFamily.replace(/^['"]|['"]$/g, '');
    hasPatch = true;
  }

  const fontSize = el.style?.fontSize;
  if (fontSize && (fontSize.endsWith('pt') || fontSize.endsWith('px'))) {
    const val = parseFloat(fontSize);
    if (!isNaN(val)) {
      patch.fontSizePt = fontSize.endsWith('px') ? Math.round(val * 0.75 * 10) / 10 : val;
      hasPatch = true;
    }
  }

  const fontWeight = el.style?.fontWeight;
  if (fontWeight) {
    const val = parseInt(fontWeight, 10);
    patch.fontWeight = isNaN(val) ? (fontWeight === 'bold' ? 700 : 400) : val;
    hasPatch = true;
  }

  const lineHeight = el.style?.lineHeight;
  if (lineHeight && (lineHeight.endsWith('pt') || lineHeight.endsWith('px'))) {
    const val = parseFloat(lineHeight);
    if (!isNaN(val)) {
      patch.lineHeightPt = lineHeight.endsWith('px') ? Math.round(val * 0.75 * 10) / 10 : val;
      hasPatch = true;
    }
  }

  if (el.style?.color) {
    patch.color = el.style.color;
    hasPatch = true;
  }

  const dropCapRaw = el.dataset?.dropCap;
  if (dropCapRaw) {
    try {
      patch.dropCap = JSON.parse(dropCapRaw);
      hasPatch = true;
    } catch {
      // Ignore malformed dropCap JSON
    }
  }

  const hangRaw = el.dataset?.hangFirstWordLines;
  if (hangRaw !== undefined) {
    const n = parseInt(hangRaw, 10);
    if (!isNaN(n)) {
      patch.hangFirstWordLines = n;
      hasPatch = true;
    }
  }

  const centerRaw = el.dataset?.centerLastLine;
  if (centerRaw !== undefined) {
    patch.centerLastLine = centerRaw === '1';
    hasPatch = true;
  }

  const colSpanRaw = el.dataset?.columnSpan;
  if (colSpanRaw === 'SingleColumn' || colSpanRaw === 'SpanAllColumns') {
    patch.columnSpan = colSpanRaw;
    hasPatch = true;
  }

  return hasPatch ? patch : null;
}

const baseNodes: Record<string, NodeSpec> = {
  doc: {
    content: 'block+'
  },
  paragraph: {
    group: 'block',
    content: 'inline*',
    attrs: {
      id: { default: '' },
      styleId: { default: 'normal' },
      patch: { default: null as ParagraphStylePatch | null },
      pageBreakBefore: { default: false }
    },
    parseDOM: [
      {
        tag: 'p',
        getAttrs(dom) {
          const el = dom as HTMLElement;
          return {
            id: el.dataset?.paraId || '',
            styleId: el.dataset?.styleId || 'normal',
            patch: extractPatchFromDomElement(el),
            pageBreakBefore: el.dataset?.pageBreakBefore === '1'
          };
        }
      }
    ],
    toDOM(node): DOMOutputSpec {
      const patch = node.attrs.patch as ParagraphStylePatch | null;
      const attrs: Record<string, string> = {};
      if (node.attrs.id) attrs['data-para-id'] = String(node.attrs.id);
      if (node.attrs.styleId) attrs['data-style-id'] = String(node.attrs.styleId);
      if (node.attrs.pageBreakBefore) attrs['data-page-break-before'] = '1';

      if (patch?.direction) {
        attrs.dir = patch.direction.toLowerCase();
      } else {
        attrs.dir = 'rtl';
      }

      if (patch?.alignment) {
        attrs['data-align'] = patch.alignment;
      }

      const styleStr = buildParagraphStyleString(patch);
      if (styleStr) attrs.style = styleStr;

      if (patch?.dropCap !== undefined) {
        attrs['data-drop-cap'] = JSON.stringify(patch.dropCap);
        if (patch.dropCap.enabled) {
          attrs.class = 'tok-has-drop-cap';
        }
      }
      if (patch?.hangFirstWordLines !== undefined) {
        attrs['data-hang-first-word-lines'] = String(patch.hangFirstWordLines);
      }
      if (patch?.centerLastLine !== undefined) {
        attrs['data-center-last-line'] = patch.centerLastLine ? '1' : '0';
      }
      if (patch?.columnSpan) {
        attrs['data-column-span'] = patch.columnSpan;
      }

      return ['p', attrs, 0];
    }
  },
  text: {
    group: 'inline'
  },
  tok_image: {
    group: 'block',
    atom: true,
    selectable: true,
    draggable: true,
    attrs: {
      id: { default: '' },
      styleId: { default: 'normal' },
      patch: { default: null as ParagraphStylePatch | null },
      pageBreakBefore: { default: false },
      image: { default: null as ImageAttachmentData | null }
    },
    parseDOM: [
      {
        tag: 'figure[data-tok-image]',
        getAttrs(dom) {
          const el = dom as HTMLElement;
          let image: ImageAttachmentData | null = null;
          if (el.dataset?.tokImage) {
            try {
              image = JSON.parse(el.dataset.tokImage);
            } catch {
              image = null;
            }
          }
          return {
            id: el.dataset?.paraId || '',
            styleId: el.dataset?.styleId || 'normal',
            patch: extractPatchFromDomElement(el),
            pageBreakBefore: el.dataset?.pageBreakBefore === '1',
            image
          };
        }
      }
    ],
    toDOM(node): DOMOutputSpec {
      const image = node.attrs.image as ImageAttachmentData | null;
      const label = image?.caption || image?.altText || image?.assetPath || 'Image';
      const attrs: Record<string, string> = {
        class: 'tok-image-block',
        contenteditable: 'false',
        'data-tok-image': JSON.stringify(image || {})
      };
      if (node.attrs.id) attrs['data-para-id'] = String(node.attrs.id);
      if (node.attrs.styleId) attrs['data-style-id'] = String(node.attrs.styleId);
      if (node.attrs.pageBreakBefore) attrs['data-page-break-before'] = '1';
      return ['figure', attrs, ['span', { class: 'tok-block-badge' }, label]];
    }
  },
  tok_ornament: {
    group: 'block',
    atom: true,
    selectable: true,
    draggable: true,
    attrs: {
      id: { default: '' },
      styleId: { default: 'normal' },
      patch: { default: null as ParagraphStylePatch | null },
      pageBreakBefore: { default: false },
      ornament: { default: null as OrnamentRefData | null }
    },
    parseDOM: [
      {
        tag: 'div[data-tok-ornament]',
        getAttrs(dom) {
          const el = dom as HTMLElement;
          let ornament: OrnamentRefData | null = null;
          if (el.dataset?.tokOrnament) {
            try {
              ornament = JSON.parse(el.dataset.tokOrnament);
            } catch {
              ornament = null;
            }
          }
          return {
            id: el.dataset?.paraId || '',
            styleId: el.dataset?.styleId || 'normal',
            patch: extractPatchFromDomElement(el),
            pageBreakBefore: el.dataset?.pageBreakBefore === '1',
            ornament
          };
        }
      }
    ],
    toDOM(node): DOMOutputSpec {
      const ornament = node.attrs.ornament as OrnamentRefData | null;
      const patch = node.attrs.patch as ParagraphStylePatch | null;
      const align = (ornament?.alignment || (patch?.alignment === 'Left' || patch?.alignment === 'Right' ? patch.alignment : 'Center')).toLowerCase();
      const color = ornament?.color || '#1C1B18';
      const label = ornament?.ornamentId ? getVectorOrnamentLabel(ornament.ornamentId, 'he') : 'עיטור וקטורי';
      const attrs: Record<string, string> = {
        class: 'tok-ornament-block',
        contenteditable: 'false',
        'data-tok-ornament': JSON.stringify(ornament || {}),
        'data-ornament-id': ornament?.ornamentId || '',
        'data-ornament-align': align,
        'aria-label': label,
        style: `color:${color};justify-content:${align === 'right' ? 'flex-start' : align === 'left' ? 'flex-end' : 'center'};`
      };
      if (node.attrs.id) attrs['data-para-id'] = String(node.attrs.id);
      if (node.attrs.styleId) attrs['data-style-id'] = String(node.attrs.styleId);
      if (node.attrs.pageBreakBefore) attrs['data-page-break-before'] = '1';
      return ['div', attrs, ['span', { class: 'tok-ornament-svg-host' }, label]];
    }
  },
  tok_page_break: {
    group: 'block',
    atom: true,
    selectable: true,
    attrs: {
      id: { default: '' },
      styleId: { default: 'normal' },
      patch: { default: null as ParagraphStylePatch | null },
      pageBreakBefore: { default: false }
    },
    parseDOM: [
      {
        tag: 'div[data-tok-page-break]',
        getAttrs(dom) {
          const el = dom as HTMLElement;
          return {
            id: el.dataset?.paraId || '',
            styleId: el.dataset?.styleId || 'normal',
            patch: extractPatchFromDomElement(el),
            pageBreakBefore: el.dataset?.pageBreakBefore === '1'
          };
        }
      }
    ],
    toDOM(node): DOMOutputSpec {
      const attrs: Record<string, string> = {
        class: 'tok-page-break-block',
        contenteditable: 'false',
        'data-tok-page-break': '1'
      };
      if (node.attrs.id) attrs['data-para-id'] = String(node.attrs.id);
      if (node.attrs.styleId) attrs['data-style-id'] = String(node.attrs.styleId);
      if (node.attrs.pageBreakBefore) attrs['data-page-break-before'] = '1';
      return ['div', attrs, ['span', { class: 'tok-block-badge' }, '---']];
    }
  }
};

export const marks: Record<string, MarkSpec> = {
  strong: {
    attrs: {
      fontWeight: { default: 700 }
    },
    parseDOM: [
      { tag: 'strong' },
      {
        tag: 'b',
        getAttrs: (dom) => ((dom as HTMLElement).style?.fontWeight === 'normal' ? false : null)
      },
      {
        style: 'font-weight',
        getAttrs: (value) => {
          const s = String(value);
          if (s === 'bold' || s === 'bolder') return { fontWeight: 700 };
          const w = parseInt(s, 10);
          if (!isNaN(w) && w >= 600) return { fontWeight: w };
          return false;
        }
      }
    ],
    toDOM(mark): DOMOutputSpec {
      const weight = mark.attrs.fontWeight ?? 700;
      if (weight !== 700) {
        return ['strong', { style: `font-weight: ${weight}` }, 0];
      }
      return ['strong', 0];
    }
  },
  em: {
    parseDOM: [
      { tag: 'em' },
      { tag: 'i' },
      { style: 'font-style=italic' }
    ],
    toDOM(): DOMOutputSpec {
      return ['em', 0];
    }
  },
  underline: {
    parseDOM: [
      { tag: 'u' },
      {
        style: 'text-decoration',
        getAttrs: (value) => (String(value).includes('underline') ? null : false)
      },
      {
        style: 'text-decoration-line',
        getAttrs: (value) => (String(value).includes('underline') ? null : false)
      }
    ],
    toDOM(): DOMOutputSpec {
      return ['u', 0];
    }
  },
  textStyle: {
    attrs: {
      characterStyleId: { default: null as string | null },
      fontFamily: { default: null as string | null },
      fontSizePt: { default: null as number | null },
      fontScale: { default: null as number | null },
      trackingEm: { default: null as number | null },
      color: { default: null as string | null }
    },
    parseDOM: [
      {
        tag: 'span',
        getAttrs(dom) {
          const el = dom as HTMLElement;
          if (el.classList?.contains('tok-ltr-run')) return false;
          const characterStyleId = el.dataset?.charStyleId || null;
          const fontFamily = el.style?.fontFamily
            ? el.style.fontFamily.replace(/^['"]|['"]$/g, '')
            : null;
          let fontSizePt: number | null = null;
          if (el.style?.fontSize) {
            const val = parseFloat(el.style.fontSize);
            if (!isNaN(val)) {
              fontSizePt = el.style.fontSize.endsWith('px')
                ? Math.round(val * 0.75 * 10) / 10
                : val;
            }
          }
          let fontScale: number | null = null;
          if (el.dataset?.fontScale) {
            const val = parseFloat(el.dataset.fontScale);
            if (!isNaN(val)) fontScale = val;
          }
          let trackingEm: number | null = null;
          if (el.style?.letterSpacing && el.style.letterSpacing.endsWith('em')) {
            const val = parseFloat(el.style.letterSpacing);
            if (!isNaN(val)) trackingEm = val;
          }
          const color = el.style?.color || null;
          if (
            !characterStyleId &&
            !fontFamily &&
            fontSizePt === null &&
            fontScale === null &&
            trackingEm === null &&
            !color
          ) {
            return false;
          }
          return {
            characterStyleId,
            fontFamily,
            fontSizePt,
            fontScale,
            trackingEm,
            color
          };
        }
      }
    ],
    toDOM(mark): DOMOutputSpec {
      const attrs: Record<string, string> = {};
      const styles: string[] = [];
      if (mark.attrs.characterStyleId) {
        attrs['data-char-style-id'] = String(mark.attrs.characterStyleId);
      }
      if (mark.attrs.fontFamily) {
        styles.push(`font-family: ${mark.attrs.fontFamily}`);
      }
      if (mark.attrs.fontSizePt !== null && mark.attrs.fontSizePt !== undefined) {
        styles.push(`font-size: ${mark.attrs.fontSizePt}pt`);
      }
      if (mark.attrs.fontScale !== null && mark.attrs.fontScale !== undefined) {
        attrs['data-font-scale'] = String(mark.attrs.fontScale);
        styles.push(`font-size: ${Math.round(mark.attrs.fontScale * 1000) / 10}%`);
      }
      if (mark.attrs.trackingEm !== null && mark.attrs.trackingEm !== undefined) {
        styles.push(`letter-spacing: ${mark.attrs.trackingEm}em`);
      }
      if (mark.attrs.color) {
        styles.push(`color: ${mark.attrs.color}`);
      }
      if (styles.length > 0) {
        attrs.style = styles.join('; ');
      }
      return ['span', attrs, 0];
    }
  },
  link: {
    inclusive: false,
    attrs: {
      linkUrl: { default: null as string | null },
      linkMeta: { default: null as ReferenceLinkMeta | null }
    },
    parseDOM: [
      {
        tag: 'a[href]',
        getAttrs(dom) {
          const el = dom as HTMLElement;
          const rawHref = el.getAttribute('href')?.trim() || '';
          const safeHref = rawHref && rawHref !== '#' && /^(https?:|mailto:|otzaria:|#|\/)/i.test(rawHref)
            ? rawHref
            : null;
          let linkMeta: ReferenceLinkMeta | null = null;
          if (el.dataset?.linkMeta) {
            try {
              linkMeta = JSON.parse(el.dataset.linkMeta);
            } catch {
              linkMeta = null;
            }
          }
          return {
            linkUrl: safeHref,
            linkMeta
          };
        }
      },
      {
        tag: 'span[data-link-meta]',
        getAttrs(dom) {
          const el = dom as HTMLElement;
          let linkMeta: ReferenceLinkMeta | null = null;
          if (el.dataset?.linkMeta) {
            try {
              linkMeta = JSON.parse(el.dataset.linkMeta);
            } catch {
              linkMeta = null;
            }
          }
          return {
            linkUrl: null,
            linkMeta
          };
        }
      }
    ],
    toDOM(mark): DOMOutputSpec {
      const attrs: Record<string, string> = {};
      const rawUrl = mark.attrs.linkUrl ? String(mark.attrs.linkUrl).trim() : '';
      const safeUrl = rawUrl && /^(https?:|mailto:|otzaria:|#|\/)/i.test(rawUrl) ? rawUrl : '';
      const classes: string[] = [];
      if (safeUrl) {
        attrs.href = safeUrl;
        attrs['data-link-url'] = safeUrl;
        attrs.title = safeUrl;
        classes.push('tok-smart-link');
        if (/^otzaria:/i.test(safeUrl)) {
          classes.push('tok-otzaria-link');
        } else if (safeUrl.startsWith('#note-')) {
          classes.push('tok-footnote-link');
        }
      }
      if (mark.attrs.linkMeta) {
        attrs['data-link-meta'] = JSON.stringify(mark.attrs.linkMeta);
        classes.push('tok-ref-link');
      }
      if (classes.length > 0) {
        attrs.class = classes.join(' ');
      }
      return [safeUrl ? 'a' : 'span', attrs, 0];
    }
  }
};

const pmTableNodes = tableNodes({
  tableGroup: 'block',
  cellContent: 'paragraph+',
  cellAttributes: {
    alignment: {
      default: null as 'Justified' | 'JustifiedAll' | 'InvertedGoblet' | 'Right' | 'Left' | 'Center' | null,
      getFromDOM(dom) {
        const align = (dom as HTMLElement).style?.textAlign;
        if (align === 'justify') return 'Justified';
        if (align === 'right') return 'Right';
        if (align === 'left') return 'Left';
        if (align === 'center') return 'Center';
        return null;
      },
      setDOMAttr(value, attrs) {
        if (value) {
          const css =
            value === 'Justified' || value === 'JustifiedAll'
              ? 'justify'
              : value === 'InvertedGoblet'
                ? 'center'
                : String(value).toLowerCase();
          attrs.style = attrs.style ? `${attrs.style}; text-align: ${css}` : `text-align: ${css}`;
        }
      }
    }
  }
});

const tokTableNode: NodeSpec = {
  ...pmTableNodes.table,
  attrs: {
    ...(pmTableNodes.table.attrs || {}),
    id: { default: '' },
    styleId: { default: 'normal' },
    patch: { default: null as ParagraphStylePatch | null },
    pageBreakBefore: { default: false },
    colWidths: { default: null as number[] | null },
    rules: { default: null as TableBlockData['rules'] | null },
    merges: { default: null as TableCellMergeData[] | null },
    repeatHeader: { default: false }
  },
  toDOM(node): DOMOutputSpec {
    const attrs: Record<string, string> = { class: 'tok-table' };
    if (node.attrs.id) attrs['data-para-id'] = String(node.attrs.id);
    if (node.attrs.styleId) attrs['data-style-id'] = String(node.attrs.styleId);
    if (node.attrs.pageBreakBefore) attrs['data-page-break-before'] = '1';
    if (node.attrs.rules) attrs['data-rules'] = String(node.attrs.rules);
    if (node.attrs.repeatHeader) attrs['data-repeat-header'] = '1';
    return ['table', attrs, ['tbody', 0]];
  }
};

const tokTableRowNode: NodeSpec = {
  ...pmTableNodes.table_row,
  attrs: {
    ...(pmTableNodes.table_row.attrs || {}),
    isHeader: { default: false }
  }
};

export const storySchema = new Schema({
  nodes: {
    ...baseNodes,
    table: tokTableNode,
    table_row: tokTableRowNode,
    table_cell: pmTableNodes.table_cell,
    table_header: pmTableNodes.table_header
  },
  marks
});
