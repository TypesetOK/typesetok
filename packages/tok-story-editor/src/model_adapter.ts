import { Mark, Node as PMNode, Schema } from 'prosemirror-model';
import { NodeSelection, Selection, TextSelection } from 'prosemirror-state';
import { storySchema } from './schema.js';
import {
  CharacterFormat,
  ParagraphStylePatch,
  StoryParagraph,
  StorySelection,
  TableBlockData,
  TableCellData,
  TableCellMergeData,
  TableRowData,
  TextSpan,
  isFormatEmpty,
  normalizeSpans
} from './types.js';

export interface OffsetMap {
  cpLength: number;
  utf16Length: number;
  cpToUtf16: Int32Array;
  utf16ToCp: Int32Array;
}

/**
 * Builds a deterministic O(L) mapping between Unicode codepoint offsets
 * (used by TextSpan.start/end) and UTF-16 code-unit offsets (used by ProseMirror/DOM).
 */
export function buildOffsetMap(text: string): OffsetMap {
  const utf16Length = text.length;
  const utf16ToCp = new Int32Array(utf16Length + 1);
  const cpOffsets: number[] = [0];

  let cp = 0;
  let i = 0;
  while (i < utf16Length) {
    const code = text.charCodeAt(i);
    const isSurrogatePair =
      code >= 0xd800 &&
      code <= 0xdbff &&
      i + 1 < utf16Length &&
      text.charCodeAt(i + 1) >= 0xdc00 &&
      text.charCodeAt(i + 1) <= 0xdfff;
    const step = isSurrogatePair ? 2 : 1;

    utf16ToCp[i] = cp;
    if (step === 2) {
      utf16ToCp[i + 1] = cp;
    }

    i += step;
    cp += 1;
    cpOffsets.push(i);
  }
  utf16ToCp[utf16Length] = cp;

  return {
    cpLength: cp,
    utf16Length,
    cpToUtf16: Int32Array.from(cpOffsets),
    utf16ToCp
  };
}

export function codepointToUtf16(map: OffsetMap, cpOffset: number): number {
  const clamped = Math.max(0, Math.min(map.cpLength, cpOffset));
  return map.cpToUtf16[clamped];
}

export function utf16ToCodepoint(map: OffsetMap, utf16Offset: number): number {
  const clamped = Math.max(0, Math.min(map.utf16Length, utf16Offset));
  return map.utf16ToCp[clamped];
}

export function formatToMarks(format: CharacterFormat, schema: Schema = storySchema): Mark[] {
  const out: Mark[] = [];
  if (format.fontWeight !== undefined && format.fontWeight >= 600 && schema.marks.strong) {
    out.push(schema.marks.strong.create({ fontWeight: format.fontWeight }));
  }
  if (format.italic && schema.marks.em) {
    out.push(schema.marks.em.create());
  }
  if (format.underline && schema.marks.underline) {
    out.push(schema.marks.underline.create());
  }
  if (
    schema.marks.textStyle &&
    (format.characterStyleId ||
      format.fontFamily ||
      format.fontSizePt !== undefined ||
      format.fontScale !== undefined ||
      format.trackingEm !== undefined ||
      format.color)
  ) {
    out.push(
      schema.marks.textStyle.create({
        characterStyleId: format.characterStyleId ?? null,
        fontFamily: format.fontFamily ?? null,
        fontSizePt: format.fontSizePt ?? null,
        fontScale: format.fontScale ?? null,
        trackingEm: format.trackingEm ?? null,
        color: format.color ?? null
      })
    );
  }
  if (schema.marks.link && (format.linkUrl || format.linkMeta)) {
    out.push(
      schema.marks.link.create({
        linkUrl: format.linkUrl ?? null,
        linkMeta: format.linkMeta ? { ...format.linkMeta } : null
      })
    );
  }
  return out;
}

export function buildInlineContent(
  text: string,
  spans: TextSpan[] | undefined,
  schema: Schema = storySchema
): PMNode[] {
  if (!text) return [];
  const map = buildOffsetMap(text);
  const normalized = spans && spans.length > 0 ? normalizeSpans(spans, map.cpLength) : [];
  if (normalized.length === 0) {
    return [schema.text(text)];
  }

  const nodes: PMNode[] = [];
  let cursorUtf16 = 0;

  for (const span of normalized) {
    const startUtf16 = codepointToUtf16(map, span.start);
    const endUtf16 = codepointToUtf16(map, span.end);
    if (startUtf16 > cursorUtf16) {
      nodes.push(schema.text(text.slice(cursorUtf16, startUtf16)));
    }
    if (endUtf16 > startUtf16) {
      const slice = text.slice(startUtf16, endUtf16);
      const marks = formatToMarks(span.format, schema);
      nodes.push(schema.text(slice, marks));
    }
    cursorUtf16 = endUtf16;
  }

  if (cursorUtf16 < text.length) {
    nodes.push(schema.text(text.slice(cursorUtf16)));
  }

  return nodes;
}

function buildTableNode(
  p: StoryParagraph,
  table: TableBlockData,
  schema: Schema
): PMNode {
  const mergeMap = new Map<string, TableCellMergeData>();
  const coveredCells = new Set<string>();

  if (table.merges) {
    for (const m of table.merges) {
      mergeMap.set(`${m.row}:${m.col}`, m);
      for (let r = m.row; r < m.row + m.rowSpan; r++) {
        for (let c = m.col; c < m.col + m.colSpan; c++) {
          if (r !== m.row || c !== m.col) {
            coveredCells.add(`${r}:${c}`);
          }
        }
      }
    }
  }

  const rowNodes: PMNode[] = [];
  const rows = table.rows && table.rows.length > 0 ? table.rows : [{ cells: [{ text: '' }] }];

  for (let r = 0; r < rows.length; r++) {
    const rowData = rows[r];
    const cellNodes: PMNode[] = [];
    const cellType = rowData.isHeader ? schema.nodes.table_header : schema.nodes.table_cell;

    for (let c = 0; c < rowData.cells.length; c++) {
      if (coveredCells.has(`${r}:${c}`)) continue;
      const cell = rowData.cells[c];
      const merge = mergeMap.get(`${r}:${c}`);
      const spanCols = merge?.colSpan ?? 1;
      const colwidth =
        table.colWidths && table.colWidths.length >= c + spanCols
          ? table.colWidths.slice(c, c + spanCols)
          : null;

      const paraNode = schema.nodes.paragraph.create(
        null,
        buildInlineContent(cell.text || '', cell.spans, schema)
      );

      cellNodes.push(
        cellType.create(
          {
            colspan: merge?.colSpan ?? 1,
            rowspan: merge?.rowSpan ?? 1,
            colwidth,
            alignment: cell.alignment ?? null
          },
          [paraNode]
        )
      );
    }

    if (cellNodes.length > 0) {
      rowNodes.push(
        schema.nodes.table_row.create(
          { isHeader: Boolean(rowData.isHeader) },
          cellNodes
        )
      );
    }
  }

  return schema.nodes.table.create(
    {
      id: p.id,
      styleId: p.styleId || 'normal',
      patch: p.patch ? { ...p.patch } : null,
      pageBreakBefore: Boolean(p.pageBreakBefore),
      colWidths: table.colWidths ? [...table.colWidths] : null,
      rules: table.rules ?? null,
      merges: table.merges ? table.merges.map((m) => ({ ...m })) : null,
      repeatHeader: Boolean(table.repeatHeader)
    },
    rowNodes
  );
}

export function paragraphToNode(
  p: StoryParagraph,
  schema: Schema = storySchema
): PMNode {
  const patch: ParagraphStylePatch | null = p.patch ? { ...p.patch } : null;

  if (p.image && schema.nodes.tok_image) {
    return schema.nodes.tok_image.create({
      id: p.id,
      styleId: p.styleId || 'normal',
      patch,
      pageBreakBefore: Boolean(p.pageBreakBefore),
      image: { ...p.image }
    });
  }

  if (p.ornament && schema.nodes.tok_ornament) {
    return schema.nodes.tok_ornament.create({
      id: p.id,
      styleId: p.styleId || 'normal',
      patch,
      pageBreakBefore: Boolean(p.pageBreakBefore),
      ornament: { ...p.ornament }
    });
  }

  if (p.isBlankPage && schema.nodes.tok_page_break) {
    return schema.nodes.tok_page_break.create({
      id: p.id,
      styleId: p.styleId || 'normal',
      patch,
      pageBreakBefore: Boolean(p.pageBreakBefore)
    });
  }

  if (p.table && schema.nodes.table) {
    return buildTableNode(p, p.table, schema);
  }

  return schema.nodes.paragraph.create(
    {
      id: p.id,
      styleId: p.styleId || 'normal',
      patch,
      pageBreakBefore: Boolean(p.pageBreakBefore)
    },
    buildInlineContent(p.text || '', p.spans, schema)
  );
}

export function storyToDoc(
  paragraphs: StoryParagraph[],
  schema: Schema = storySchema
): PMNode {
  if (!paragraphs || paragraphs.length === 0) {
    return schema.nodes.doc.create(null, [
      schema.nodes.paragraph.create({ id: '', styleId: 'normal', patch: null, pageBreakBefore: false })
    ]);
  }
  const blocks = paragraphs.map((p) => paragraphToNode(p, schema));
  return schema.nodes.doc.create(null, blocks);
}

const paragraphNodeCache = new WeakMap<PMNode, StoryParagraph>();

export function marksToFormat(marks: readonly Mark[]): CharacterFormat {
  const fmt: CharacterFormat = {};
  for (const mark of marks) {
    if (mark.type.name === 'strong') {
      fmt.fontWeight = mark.attrs.fontWeight ?? 700;
    } else if (mark.type.name === 'em') {
      fmt.italic = true;
    } else if (mark.type.name === 'underline') {
      fmt.underline = true;
    } else if (mark.type.name === 'textStyle') {
      if (mark.attrs.characterStyleId) fmt.characterStyleId = mark.attrs.characterStyleId;
      if (mark.attrs.fontFamily) fmt.fontFamily = mark.attrs.fontFamily;
      if (mark.attrs.fontSizePt !== null && mark.attrs.fontSizePt !== undefined) {
        fmt.fontSizePt = mark.attrs.fontSizePt;
      }
      if (mark.attrs.fontScale !== null && mark.attrs.fontScale !== undefined) {
        fmt.fontScale = mark.attrs.fontScale;
      }
      if (mark.attrs.trackingEm !== null && mark.attrs.trackingEm !== undefined) {
        fmt.trackingEm = mark.attrs.trackingEm;
      }
      if (mark.attrs.color) fmt.color = mark.attrs.color;
    } else if (mark.type.name === 'link') {
      if (mark.attrs.linkUrl) fmt.linkUrl = mark.attrs.linkUrl;
      if (mark.attrs.linkMeta) fmt.linkMeta = { ...mark.attrs.linkMeta };
    }
  }
  return fmt;
}

export function extractTextAndSpans(container: PMNode): { text: string; spans: TextSpan[] } {
  const textParts: string[] = [];
  const utf16Spans: Array<{ start: number; end: number; format: CharacterFormat }> = [];
  let utf16Cursor = 0;

  container.forEach((child) => {
    if (child.isText && child.text) {
      const len = child.text.length;
      textParts.push(child.text);
      if (child.marks.length > 0) {
        const fmt = marksToFormat(child.marks);
        if (!isFormatEmpty(fmt)) {
          utf16Spans.push({
            start: utf16Cursor,
            end: utf16Cursor + len,
            format: fmt
          });
        }
      }
      utf16Cursor += len;
    }
  });

  const text = textParts.join('');
  if (utf16Spans.length === 0) {
    return { text, spans: [] };
  }

  const map = buildOffsetMap(text);
  const cpSpans: TextSpan[] = utf16Spans.map((s) => ({
    start: utf16ToCodepoint(map, s.start),
    end: utf16ToCodepoint(map, s.end),
    format: s.format
  }));

  return {
    text,
    spans: normalizeSpans(cpSpans, map.cpLength)
  };
}

function extractTableData(tableNode: PMNode): TableBlockData {
  const rows: TableRowData[] = [];
  const merges: TableCellMergeData[] = [];
  const covered = new Set<string>();
  const colWidths: number[] = [];
  let hasColWidths = false;

  for (let r = 0; r < tableNode.childCount; r++) {
    const rowNode = tableNode.child(r);
    const cells: TableCellData[] = [];
    let colIdx = 0;

    for (let c = 0; c < rowNode.childCount; c++) {
      while (covered.has(`${r}:${colIdx}`)) {
        cells.push({ text: '' });
        colIdx++;
      }

      const cellNode = rowNode.child(c);
      const colspan = Number(cellNode.attrs.colspan) || 1;
      const rowspan = Number(cellNode.attrs.rowspan) || 1;

      if (colspan > 1 || rowspan > 1) {
        merges.push({ row: r, col: colIdx, rowSpan: rowspan, colSpan: colspan });
        for (let rr = r; rr < r + rowspan; rr++) {
          for (let cc = colIdx; cc < colIdx + colspan; cc++) {
            if (rr !== r || cc !== colIdx) {
              covered.add(`${rr}:${cc}`);
            }
          }
        }
      }

      if (r === 0 && Array.isArray(cellNode.attrs.colwidth) && cellNode.attrs.colwidth.length > 0) {
        for (let k = 0; k < cellNode.attrs.colwidth.length; k++) {
          colWidths[colIdx + k] = cellNode.attrs.colwidth[k];
        }
        hasColWidths = true;
      }

      const cellTexts: string[] = [];
      const cellSpans: TextSpan[] = [];
      let cpOffset = 0;

      for (let pIdx = 0; pIdx < cellNode.childCount; pIdx++) {
        const pNode = cellNode.child(pIdx);
        if (pIdx > 0) {
          cellTexts.push('\n');
          cpOffset += 1;
        }
        const extracted = extractTextAndSpans(pNode);
        cellTexts.push(extracted.text);
        for (const s of extracted.spans) {
          cellSpans.push({
            start: s.start + cpOffset,
            end: s.end + cpOffset,
            format: s.format
          });
        }
        cpOffset += Array.from(extracted.text).length;
      }

      const cellData: TableCellData = {
        text: cellTexts.join('')
      };
      if (cellSpans.length > 0) cellData.spans = normalizeSpans(cellSpans, cpOffset);
      if (cellNode.attrs.alignment) cellData.alignment = cellNode.attrs.alignment;

      cells.push(cellData);
      for (let k = 1; k < colspan; k++) {
        cells.push({ text: '' });
      }
      colIdx += colspan;
    }

    while (covered.has(`${r}:${colIdx}`)) {
      cells.push({ text: '' });
      colIdx++;
    }

    const rowData: TableRowData = { cells };
    if (rowNode.attrs.isHeader) rowData.isHeader = true;
    rows.push(rowData);
  }

  const result: TableBlockData = { rows };
  if (hasColWidths) {
    result.colWidths = colWidths;
  } else if (Array.isArray(tableNode.attrs.colWidths)) {
    result.colWidths = [...tableNode.attrs.colWidths];
  }
  if (tableNode.attrs.rules) result.rules = tableNode.attrs.rules;
  if (merges.length > 0) result.merges = merges;
  if (tableNode.attrs.repeatHeader) result.repeatHeader = true;
  return result;
}

export function nodeToParagraph(node: PMNode): StoryParagraph {
  const cached = paragraphNodeCache.get(node);
  if (cached) return cached;

  const base: StoryParagraph = {
    id: String(node.attrs.id || ''),
    styleId: String(node.attrs.styleId || 'normal'),
    text: ''
  };

  if (node.attrs.patch) {
    base.patch = { ...(node.attrs.patch as ParagraphStylePatch) };
  }
  if (node.attrs.pageBreakBefore) {
    base.pageBreakBefore = true;
  }

  const typeName = node.type.name;
  if (typeName === 'tok_image' && node.attrs.image) {
    base.image = { ...node.attrs.image };
  } else if (typeName === 'tok_ornament' && node.attrs.ornament) {
    base.ornament = { ...node.attrs.ornament };
  } else if (typeName === 'tok_page_break') {
    base.isBlankPage = true;
  } else if (typeName === 'table') {
    base.table = extractTableData(node);
  } else {
    const { text, spans } = extractTextAndSpans(node);
    base.text = text;
    if (spans.length > 0) {
      base.spans = spans;
    }
  }

  paragraphNodeCache.set(node, base);
  return base;
}

export function docToStory(doc: PMNode): StoryParagraph[] {
  if (
    doc.childCount === 1 &&
    doc.firstChild &&
    doc.firstChild.type.name === 'paragraph' &&
    !doc.firstChild.attrs.id &&
    doc.firstChild.textContent === '' &&
    !doc.firstChild.attrs.patch &&
    !doc.firstChild.attrs.pageBreakBefore
  ) {
    return [];
  }

  const out: StoryParagraph[] = new Array(doc.childCount);
  for (let i = 0; i < doc.childCount; i++) {
    out[i] = nodeToParagraph(doc.child(i));
  }
  return out;
}

export interface ParagraphNodeMatch {
  node: PMNode;
  pos: number;
  index: number;
}

export function findParagraphNodePos(doc: PMNode, paraId: string): ParagraphNodeMatch | null {
  if (!paraId) return null;
  let found: ParagraphNodeMatch | null = null;
  doc.forEach((node, pos, index) => {
    if (!found && node.attrs.id === paraId) {
      found = { node, pos, index };
    }
  });
  return found;
}

function getTopLevelBlockOffset(doc: PMNode, absPos: number): { paraId: string; offset: number } | null {
  const $pos = doc.resolve(Math.max(0, Math.min(doc.content.size, absPos)));
  if ($pos.depth === 0) {
    const node = $pos.nodeAfter || $pos.nodeBefore;
    if (!node || !node.attrs.id) return null;
    return { paraId: String(node.attrs.id), offset: 0 };
  }

  const topNode = $pos.node(1);
  const paraId = String(topNode.attrs.id || '');
  if (!paraId) return null;

  if (topNode.type.name === 'paragraph') {
    const blockStart = $pos.start(1);
    const utf16Offset = Math.max(0, $pos.pos - blockStart);
    const map = buildOffsetMap(topNode.textContent);
    return {
      paraId,
      offset: utf16ToCodepoint(map, utf16Offset)
    };
  }

  return { paraId, offset: 0 };
}

export function pmSelectionToStorySelection(
  doc: PMNode,
  selection: Selection
): StorySelection | null {
  const anchorInfo = getTopLevelBlockOffset(doc, selection.anchor);
  const focusInfo = getTopLevelBlockOffset(doc, selection.head);
  if (!anchorInfo || !focusInfo) return null;

  const isCollapsed = selection.empty;
  const isSinglePara = anchorInfo.paraId === focusInfo.paraId;
  const start = isSinglePara ? Math.min(anchorInfo.offset, focusInfo.offset) : anchorInfo.offset;
  const end = isSinglePara ? Math.max(anchorInfo.offset, focusInfo.offset) : anchorInfo.offset;

  return {
    paraId: anchorInfo.paraId,
    start,
    end,
    isCollapsed,
    anchorParaId: anchorInfo.paraId,
    anchorOffset: anchorInfo.offset,
    focusParaId: focusInfo.paraId,
    focusOffset: focusInfo.offset
  };
}

function resolveBlockPmPos(match: ParagraphNodeMatch, cpOffset: number): number {
  if (match.node.type.name !== 'paragraph') {
    return match.pos;
  }
  const map = buildOffsetMap(match.node.textContent);
  const utf16 = codepointToUtf16(map, cpOffset);
  return match.pos + 1 + Math.max(0, Math.min(match.node.content.size, utf16));
}

export function storySelectionToPmSelection(
  doc: PMNode,
  sel: StorySelection
): Selection | null {
  const aId = sel.anchorParaId || sel.paraId;
  const fId = sel.focusParaId || sel.paraId;
  const aOff = sel.anchorOffset !== undefined ? sel.anchorOffset : sel.start;
  const fOff = sel.focusOffset !== undefined ? sel.focusOffset : sel.end;

  const anchorMatch = findParagraphNodePos(doc, aId);
  const focusMatch = findParagraphNodePos(doc, fId);
  if (!anchorMatch || !focusMatch) return null;

  if (anchorMatch.node.isAtom && anchorMatch === focusMatch) {
    return NodeSelection.create(doc, anchorMatch.pos);
  }

  const anchorPos = resolveBlockPmPos(anchorMatch, aOff);
  const focusPos = resolveBlockPmPos(focusMatch, fOff);

  try {
    return TextSelection.create(doc, anchorPos, focusPos);
  } catch {
    return Selection.near(doc.resolve(anchorPos));
  }
}
