import { Mark, Node as PMNode, Schema } from 'prosemirror-model';
import { storySchema } from './schema.js';
import {
  CharacterFormat,
  ParagraphStylePatch,
  StoryParagraph,
  TableBlockData,
  TableCellMergeData,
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
      const colwidth =
        table.colWidths && table.colWidths[c] !== undefined
          ? [table.colWidths[c]]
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
