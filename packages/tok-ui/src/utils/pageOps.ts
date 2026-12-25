import type { StoryParagraph } from 'tok-story-editor';

export interface PageParagraphRange {
  start: number;
  end: number;
  isBlank: boolean;
}

/**
 * Extracts unique `data-para-id` values in document order from rendered page HTML.
 */
export function extractPageParagraphIds(htmlContent?: string): string[] {
  if (!htmlContent) return [];
  const ids: string[] = [];
  const seen = new Set<string>();
  const regex = /data-para-id="([^"]+)"/g;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(htmlContent)) !== null) {
    const id = match[1];
    if (id && !seen.has(id)) {
      seen.add(id);
      ids.push(id);
    }
  }
  return ids;
}

/**
 * Checks whether rendered page HTML represents an explicit blank page.
 */
export function isBlankPageHtml(htmlContent?: string): boolean {
  return Boolean(htmlContent && htmlContent.includes('tok-page-blank'));
}

function isBlankParagraph(p: StoryParagraph): boolean {
  return Boolean(p.isBlankPage) && !(p.text || '').trim();
}

/**
 * Maps a rendered page index back to the contiguous paragraph range `[start, end)`
 * inside the active flow's paragraphs array.
 */
export function resolvePageParagraphRange(
  paragraphs: StoryParagraph[],
  pageIndex: number,
  allPagesHtml: (string | undefined)[]
): PageParagraphRange | null {
  if (pageIndex < 0 || pageIndex >= allPagesHtml.length) return null;
  if (paragraphs.length === 0) {
    return { start: 0, end: 0, isBlank: isBlankPageHtml(allPagesHtml[pageIndex]) };
  }

  const indexById = new Map<string, number>();
  for (let i = 0; i < paragraphs.length; i++) {
    indexById.set(paragraphs[i].id, i);
  }

  let cursor = 0;
  for (let pIdx = 0; pIdx <= pageIndex; pIdx++) {
    const html = allPagesHtml[pIdx];
    const blank = isBlankPageHtml(html);
    if (blank) {
      let blankIdx = -1;
      for (let i = cursor; i < paragraphs.length; i++) {
        if (isBlankParagraph(paragraphs[i])) {
          blankIdx = i;
          break;
        }
      }
      if (blankIdx >= 0) {
        if (pIdx === pageIndex) {
          return { start: blankIdx, end: blankIdx + 1, isBlank: true };
        }
        cursor = blankIdx + 1;
        continue;
      }
      if (pIdx === pageIndex) {
        return { start: cursor, end: cursor, isBlank: true };
      }
      continue;
    }

    const ids = extractPageParagraphIds(html);
    let minIdx = Infinity;
    let maxIdx = -1;
    for (const id of ids) {
      const idx = indexById.get(id);
      if (idx !== undefined) {
        if (idx < minIdx) minIdx = idx;
        if (idx > maxIdx) maxIdx = idx;
      }
    }

    if (maxIdx >= 0) {
      if (pIdx === pageIndex) {
        return { start: minIdx, end: maxIdx + 1, isBlank: false };
      }
      cursor = Math.max(cursor, maxIdx + 1);
    } else if (pIdx === pageIndex) {
      // Fallback: empty/untagged trailing page maps to cursor boundary
      return { start: cursor, end: cursor, isBlank: true };
    }
  }

  return null;
}

/**
 * Inserts a blank page paragraph before or after the given page range while preserving
 * explicit page-break boundaries on neighboring paragraphs.
 */
export function insertBlankPageParagraphs(
  paragraphs: StoryParagraph[],
  range: PageParagraphRange,
  position: 'before' | 'after',
  styleId: string,
  newId: string
): { paragraphs: StoryParagraph[]; insertedIndex: number } {
  const next = paragraphs.map((p) => ({ ...p }));
  const blank: StoryParagraph = {
    id: newId,
    text: '',
    styleId,
    pageBreakBefore: true,
    isBlankPage: true,
  };

  const insertAt = position === 'before' ? range.start : range.end;
  const clamped = Math.max(0, Math.min(insertAt, next.length));

  if (clamped < next.length) {
    next[clamped] = { ...next[clamped], pageBreakBefore: true };
  }
  next.splice(clamped, 0, blank);

  if (next.length > 0 && clamped === 0) {
    next[0] = { ...next[0], pageBreakBefore: false };
  }

  return { paragraphs: next, insertedIndex: clamped };
}

/**
 * Duplicates the paragraphs belonging to a page and inserts them immediately after it,
 * starting cleanly on a new page.
 */
export function duplicatePageParagraphs(
  paragraphs: StoryParagraph[],
  range: PageParagraphRange,
  makeId: (suffix: number) => string,
  fallbackStyleId = 'style-gemara-main'
): { paragraphs: StoryParagraph[]; insertedStart: number } {
  const next = paragraphs.map((p) => ({ ...p }));
  const start = Math.max(0, Math.min(range.start, next.length));
  const end = Math.max(start, Math.min(range.end, next.length));
  const slice = next.slice(start, end);

  const cloned: StoryParagraph[] = slice.length > 0
    ? slice.map((p, i) => ({
        ...p,
        id: makeId(i),
        ...(p.spans ? { spans: p.spans.map((s) => ({ ...s, format: { ...s.format } })) } : {}),
        ...(i === 0 ? { pageBreakBefore: true } : {}),
      }))
    : [
        {
          id: makeId(0),
          text: '',
          styleId: fallbackStyleId,
          pageBreakBefore: true,
          isBlankPage: true,
        },
      ];

  if (end < next.length) {
    next[end] = { ...next[end], pageBreakBefore: true };
  }
  next.splice(end, 0, ...cloned);

  return { paragraphs: next, insertedStart: end };
}

/**
 * Removes the paragraphs belonging to a page while ensuring the flow never becomes empty
 * (if all paragraphs belonged to the deleted page, leaves a single empty paragraph).
 */
export function deletePageParagraphs(
  paragraphs: StoryParagraph[],
  range: PageParagraphRange,
  fallbackId: string,
  fallbackStyleId = 'style-gemara-main'
): StoryParagraph[] {
  const next = paragraphs.map((p) => ({ ...p }));
  const start = Math.max(0, Math.min(range.start, next.length));
  const end = Math.max(start, Math.min(range.end, next.length));
  if (end > start) {
    next.splice(start, end - start);
  }
  if (next.length === 0) {
    return [{ id: fallbackId, text: '', styleId: fallbackStyleId }];
  }
  if (start === 0 && next[0].pageBreakBefore && !isBlankParagraph(next[0])) {
    next[0] = { ...next[0], pageBreakBefore: false };
  }
  return next;
}

/**
 * Swaps two adjacent page paragraph ranges (`first` immediately precedes `second`).
 */
export function swapAdjacentPageRanges(
  paragraphs: StoryParagraph[],
  firstRange: PageParagraphRange,
  secondRange: PageParagraphRange
): StoryParagraph[] | null {
  if (firstRange.end > secondRange.start) return null;
  if (firstRange.start === firstRange.end && secondRange.start === secondRange.end) return null;

  const next = paragraphs.map((p) => ({ ...p }));
  const before = next.slice(0, firstRange.start);
  const first = next.slice(firstRange.start, firstRange.end);
  const middle = next.slice(firstRange.end, secondRange.start);
  const second = next.slice(secondRange.start, secondRange.end);
  const after = next.slice(secondRange.end);

  const normalizeStart = (items: StoryParagraph[], isDocStart: boolean): StoryParagraph[] => {
    if (items.length === 0) return items;
    const copy = [...items];
    copy[0] = {
      ...copy[0],
      pageBreakBefore: isDocStart ? (isBlankParagraph(copy[0]) ? true : false) : true,
    };
    return copy;
  };

  const reorderedFirst = normalizeStart(second, before.length === 0);
  const reorderedSecond = normalizeStart(first, before.length === 0 && reorderedFirst.length === 0 && middle.length === 0);
  const normalizedAfter = after.length > 0
    ? [{ ...after[0], pageBreakBefore: true }, ...after.slice(1)]
    : after;

  return [...before, ...reorderedFirst, ...middle, ...reorderedSecond, ...normalizedAfter];
}
