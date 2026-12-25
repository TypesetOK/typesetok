/**
 * TypesetOK (TOK) - Professional Story Editor Semantic Types & Span Utilities.
 *
 * Provides semantic character formatting, text span mapping, paragraph style
 * patches, and lossless range operations.
 */

export interface ReferenceLinkMeta {
  provider: string;
  bookId?: number | null;
  bookTitle?: string;
  sourceType?: string;
  index?: number | null;
  pdfPage?: number | null;
  matchedRef?: string;
  originalText?: string;
}

export interface CharacterFormat {
  characterStyleId?: string;
  fontFamily?: string;
  fontSizePt?: number;
  fontScale?: number; // Relative font scale (e.g., 0.80 for 80% parenthetical citations)
  fontWeight?: number; // 400 = regular, 700 = bold
  italic?: boolean;
  underline?: boolean;
  trackingEm?: number;
  color?: string;
  linkUrl?: string;
  linkMeta?: ReferenceLinkMeta;
}

export interface TextSpan {
  start: number; // Unicode character offset (inclusive)
  end: number;   // Unicode character offset (exclusive)
  format: CharacterFormat;
}

export interface DropCapConfigData {
  enabled: boolean;
  lines: number;
  charactersCount: number;
  wholeWord: boolean;
  fontFamily?: string;
  fontWeight: number;
  marginPt: number;
  fontSizePt?: number;
}

export interface ParagraphStylePatch {
  fontFamily?: string;
  fontWeight?: number;
  fontSizePt?: number;
  lineHeightPt?: number;
  spaceBeforePt?: number;
  spaceAfterPt?: number;
  firstLineIndentPt?: number;
  indentStartPt?: number;
  indentEndPt?: number;
  alignment?: 'Justified' | 'JustifiedAll' | 'InvertedGoblet' | 'Right' | 'Left' | 'Center';
  direction?: 'Rtl' | 'Ltr';
  color?: string;
  columnSpan?: 'SingleColumn' | 'SpanAllColumns';
  dropCap?: DropCapConfigData;
  /** Lines beside an empty window under the first word (engine `hang_first_word_lines`); 0 or 1 = off. */
  hangFirstWordLines?: number;
  /** Center the paragraph's last line (engine `center_last_line`). */
  centerLastLine?: boolean;
}

export interface ImageAttachmentData {
  assetPath: string;
  widthPt: number;
  heightPt: number;
  altText?: string;
  caption?: string;
}

export type OrnamentPlacementMode =
  | 'BeforeParagraph'
  | 'AfterParagraph'
  | 'SectionHeaderFrame'
  | 'SectionFooterVignette'
  | 'SectionFooter';

export type OrnamentAlignmentMode = 'Right' | 'Center' | 'Left';

export interface OrnamentRefData {
  ornamentId: string;
  assetPath?: string;
  widthPt: number;
  heightPt: number;
  placement?: OrnamentPlacementMode;
  alignment?: OrnamentAlignmentMode;
  spaceBeforePt?: number;
  spaceAfterPt?: number;
  color?: string;
}

export interface TableCellData {
  text: string;
  spans?: TextSpan[];
  alignment?: 'Justified' | 'JustifiedAll' | 'InvertedGoblet' | 'Right' | 'Left' | 'Center';
}

export interface TableRowData {
  cells: TableCellData[];
  isHeader?: boolean;
}

export interface TableCellMergeData {
  row: number;
  col: number;
  rowSpan: number;
  colSpan: number;
}

export interface TableBlockData {
  rows: TableRowData[];
  colWidths?: number[];
  rules?: 'All' | 'RowsOnly' | 'None';
  merges?: TableCellMergeData[];
  repeatHeader?: boolean;
}

export interface StoryParagraph {
  id: string;
  styleId: string;
  text: string;
  spans?: TextSpan[];
  patch?: ParagraphStylePatch;
  image?: ImageAttachmentData;
  table?: TableBlockData;
  ornament?: OrnamentRefData;
  pageBreakBefore?: boolean;
  isBlankPage?: boolean;
}

export interface StorySelection {
  paraId: string;
  start: number; // char offset within paraId
  end: number;   // char offset within paraId
  isCollapsed: boolean;
  anchorParaId?: string;
  anchorOffset?: number;
  focusParaId?: string;
  focusOffset?: number;
}


/** Check if format has any non-empty properties */
export function isFormatEmpty(fmt?: CharacterFormat | null): boolean {
  if (!fmt) return true;
  return (
    !fmt.characterStyleId &&
    !fmt.fontFamily &&
    fmt.fontSizePt === undefined &&
    fmt.fontScale === undefined &&
    fmt.fontWeight === undefined &&
    !fmt.italic &&
    !fmt.underline &&
    fmt.trackingEm === undefined &&
    !fmt.color &&
    !fmt.linkUrl &&
    !fmt.linkMeta
  );
}

function areLinkMetasEqual(a?: ReferenceLinkMeta, b?: ReferenceLinkMeta): boolean {
  if (!a && !b) return true;
  if (!a || !b) return false;
  return (
    a.provider === b.provider &&
    (a.bookId ?? null) === (b.bookId ?? null) &&
    a.bookTitle === b.bookTitle &&
    a.sourceType === b.sourceType &&
    (a.index ?? null) === (b.index ?? null) &&
    (a.pdfPage ?? null) === (b.pdfPage ?? null) &&
    a.matchedRef === b.matchedRef &&
    a.originalText === b.originalText
  );
}

/** Equality comparison for two character formats */
export function areFormatsEqual(a?: CharacterFormat | null, b?: CharacterFormat | null): boolean {
  if (!a && !b) return true;
  if (!a || !b) return false;
  return (
    a.characterStyleId === b.characterStyleId &&
    a.fontFamily === b.fontFamily &&
    a.fontSizePt === b.fontSizePt &&
    a.fontScale === b.fontScale &&
    a.fontWeight === b.fontWeight &&
    Boolean(a.italic) === Boolean(b.italic) &&
    Boolean(a.underline) === Boolean(b.underline) &&
    a.trackingEm === b.trackingEm &&
    a.color === b.color &&
    a.linkUrl === b.linkUrl &&
    areLinkMetasEqual(a.linkMeta, b.linkMeta)
  );
}

/** Brings a span list into canonical form: sorted, clamped, merged, no overlaps. */
export function normalizeSpans(spans: TextSpan[], textLen: number = Infinity): TextSpan[] {
  let out: TextSpan[] = [];
  for (const span of spans) {
    const start = Math.max(0, Math.min(textLen, span.start));
    const end = Math.max(0, Math.min(textLen, span.end));
    if (start >= end || isFormatEmpty(span.format)) continue;

    const next: TextSpan[] = [];
    for (const s of out) {
      if (s.end <= start || s.start >= end) {
        next.push(s);
        continue;
      }
      if (s.start < start) {
        next.push({ start: s.start, end: start, format: { ...s.format } });
      }
      if (s.end > end) {
        next.push({ start: end, end: s.end, format: { ...s.format } });
      }
    }
    next.push({ start, end, format: { ...span.format } });
    out = next;
  }

  out.sort((a, b) => a.start - b.start);
  const merged: TextSpan[] = [];
  for (const s of out) {
    const last = merged[merged.length - 1];
    if (last && last.end === s.start && areFormatsEqual(last.format, s.format)) {
      last.end = s.end;
    } else {
      merged.push({ start: s.start, end: s.end, format: { ...s.format } });
    }
  }
  return merged;
}

/** Extracts formatting spans falling within [start, end) re-based to offset 0 */
export function spansInRange(spans: TextSpan[], start: number, end: number): TextSpan[] {
  return spans
    .filter((s) => s.end > start && s.start < end)
    .map((s) => ({
      start: Math.max(0, s.start - start),
      end: Math.min(end - start, s.end - start),
      format: { ...s.format }
    }));
}

/** Adjusts spans after removing characters in [start, end) */
export function removeSpanRange(
  spans: TextSpan[],
  start: number,
  end: number,
  textLenBefore: number
): TextSpan[] {
  const removed = Math.max(0, end - start);
  const shifted: TextSpan[] = [];

  for (const s of spans) {
    if (s.end <= start) {
      shifted.push({ ...s });
    } else if (s.start >= end) {
      shifted.push({ start: s.start - removed, end: s.end - removed, format: { ...s.format } });
    } else {
      // Span overlaps removed range
      const newStart = Math.min(s.start, start);
      const newEnd = s.end <= end ? start : s.end - removed;
      if (newStart < newEnd) {
        shifted.push({ start: newStart, end: newEnd, format: { ...s.format } });
      }
    }
  }

  return normalizeSpans(shifted, Math.max(0, textLenBefore - removed));
}

/** Adjusts spans after inserting text at offset */
export function insertSpanRange(
  spans: TextSpan[],
  offset: number,
  insertLen: number,
  insertedSpans: TextSpan[],
  textLenBefore: number
): TextSpan[] {
  const out: TextSpan[] = [];
  for (const s of spans) {
    if (s.end <= offset) {
      out.push({ ...s });
    } else if (s.start >= offset) {
      out.push({ start: s.start + insertLen, end: s.end + insertLen, format: { ...s.format } });
    } else {
      // Split span surrounding insertion point
      out.push({ start: s.start, end: offset, format: { ...s.format } });
      out.push({ start: offset + insertLen, end: s.end + insertLen, format: { ...s.format } });
    }
  }

  for (const s of insertedSpans) {
    const start = Math.max(0, Math.min(insertLen, s.start));
    const end = Math.max(0, Math.min(insertLen, s.end));
    if (start < end) {
      out.push({ start: offset + start, end: offset + end, format: { ...s.format } });
    }
  }

  return normalizeSpans(out, textLenBefore + insertLen);
}

/** Applies character formatting over [start, end) */
export function formatRangeInSpans(
  spans: TextSpan[],
  start: number,
  end: number,
  format: CharacterFormat,
  textLen: number = Infinity
): TextSpan[] {
  if (start >= end || isFormatEmpty(format)) return [...spans];
  const copy = spans.map((s) => ({ ...s, format: { ...s.format } }));
  copy.push({ start, end, format });
  return normalizeSpans(copy, textLen);
}

/** Clears character formatting over [start, end) */
export function clearRangeInSpans(
  spans: TextSpan[],
  start: number,
  end: number,
  textLen: number = Infinity
): TextSpan[] {
  if (start >= end) return [...spans];
  const out: TextSpan[] = [];
  for (const s of spans) {
    if (s.end <= start || s.start >= end) {
      out.push({ ...s });
    } else {
      if (s.start < start) {
        out.push({ start: s.start, end: start, format: { ...s.format } });
      }
      if (s.end > end) {
        out.push({ start: end, end: s.end, format: { ...s.format } });
      }
    }
  }
  return normalizeSpans(out, textLen);
}

/** Splits a paragraph at char offset into two paragraphs */
export function splitParagraph(p: StoryParagraph, offset: number, newId: string): [StoryParagraph, StoryParagraph] {
  const chars = Array.from(p.text);
  const leftChars = chars.slice(0, offset);
  const rightChars = chars.slice(offset);
  const leftText = leftChars.join('');
  const rightText = rightChars.join('');

  const leftSpans: TextSpan[] = [];
  const rightSpans: TextSpan[] = [];

  for (const span of p.spans || []) {
    if (span.end <= offset) {
      leftSpans.push({ ...span });
    } else if (span.start >= offset) {
      rightSpans.push({
        start: span.start - offset,
        end: span.end - offset,
        format: { ...span.format }
      });
    } else {
      leftSpans.push({
        start: span.start,
        end: offset,
        format: { ...span.format }
      });
      rightSpans.push({
        start: 0,
        end: span.end - offset,
        format: { ...span.format }
      });
    }
  }

  const p1: StoryParagraph = {
    id: p.id,
    styleId: p.styleId,
    text: leftText,
    spans: normalizeSpans(leftSpans, leftChars.length),
    patch: p.patch ? { ...p.patch } : undefined
  };

  const p2Patch = p.patch ? { ...p.patch } : undefined;
  if (p2Patch) {
    delete p2Patch.dropCap;
    delete p2Patch.hangFirstWordLines;
  }

  const p2: StoryParagraph = {
    id: newId,
    styleId: p.styleId,
    text: rightText,
    spans: normalizeSpans(rightSpans, rightChars.length),
    patch: p2Patch && Object.keys(p2Patch).length > 0 ? p2Patch : undefined
  };

  return [p1, p2];
}

/** Merges two adjacent paragraphs into one */
export function mergeParagraphs(p1: StoryParagraph, p2: StoryParagraph): StoryParagraph {
  const p1CharsLen = Array.from(p1.text).length;
  const p2CharsLen = Array.from(p2.text).length;
  const mergedText = p1.text + p2.text;

  const mergedSpans: TextSpan[] = [...(p1.spans || [])];
  for (const span of p2.spans || []) {
    mergedSpans.push({
      start: span.start + p1CharsLen,
      end: span.end + p1CharsLen,
      format: { ...span.format }
    });
  }

  return {
    id: p1.id,
    styleId: p1.styleId,
    text: mergedText,
    spans: normalizeSpans(mergedSpans, p1CharsLen + p2CharsLen),
    patch: p1.patch ? { ...p1.patch } : undefined
  };
}

