/**
 * TypesetOK (TOK) - Hebrew-Aware Find & Replace Engine.
 *
 * Supports case-sensitivity, whole word matching, and Niqqud/Te'amim-insensitive
 * search with exact character boundary mapping and span preservation.
 */

import { StoryParagraph } from './types.js';


export interface FindOptions {
  query: string;
  matchCase?: boolean;
  ignoreNiqqud?: boolean;
  wholeWord?: boolean;
  useRegex?: boolean;
  styleIdFilter?: string;
  boldFilter?: boolean;
  italicFilter?: boolean;
}

export interface FindResult {
  paraId: string;
  paraIndex: number;
  start: number; // Unicode character offset in paragraph
  end: number;   // Unicode character offset in paragraph
  matchedText: string;
}

/** Determines if a character is a Hebrew combining mark (Niqqud or Ta'amim) */
export function isHebrewMark(ch: string): boolean {
  if (!ch) return false;
  const cp = ch.codePointAt(0);
  if (cp === undefined) return false;
  // 0x0591 - 0x05AF: Hebrew Cantillation marks (Ta'amim)
  // 0x05B0 - 0x05C7: Hebrew Points (Niqqud), Dagesh, Rafe, Shin/Sin dots, Puncta
  return (cp >= 0x0591 && cp <= 0x05AF) || (cp >= 0x05B0 && cp <= 0x05C7);
}

/** Strips Niqqud and Te'amim from a Hebrew string */
export function stripHebrewMarks(text: string): string {
  return Array.from(text)
    .filter((ch) => !isHebrewMark(ch))
    .join('');
}

interface MappedString {
  stripped: string;
  origIndices: number[]; // Index in original char array for each stripped char
  chars: string[];
}

function buildMappedString(text: string, ignoreNiqqud: boolean): MappedString {
  const chars = Array.from(text);
  if (!ignoreNiqqud) {
    return {
      stripped: text,
      origIndices: chars.map((_, i) => i),
      chars
    };
  }

  const strippedChars: string[] = [];
  const origIndices: number[] = [];

  for (let i = 0; i < chars.length; i++) {
    const ch = chars[i];
    if (!isHebrewMark(ch)) {
      strippedChars.push(ch);
      origIndices.push(i);
    }
  }

  return {
    stripped: strippedChars.join(''),
    origIndices,
    chars
  };
}

/**
 * Finds all occurrences of the query across given paragraphs.
 */
export function findAllInParagraphs(
  paragraphs: StoryParagraph[],
  options: FindOptions
): FindResult[] {
  const results: FindResult[] = [];
  if (!options.query) return results;

  const matchCase = Boolean(options.matchCase);
  const ignoreNiqqud = Boolean(options.ignoreNiqqud);
  const wholeWord = Boolean(options.wholeWord);
  const useRegex = Boolean(options.useRegex);

  if (useRegex) {
    let re: RegExp;
    try {
      const flags = matchCase ? 'gu' : 'giu';
      re = new RegExp(options.query, flags);
    } catch {
      return results;
    }
    for (let paraIndex = 0; paraIndex < paragraphs.length; paraIndex++) {
      const para = paragraphs[paraIndex];
      if (!matchesStyleFilters(para, options)) continue;
      const text = para.text || '';
      if (!text) continue;
      const u16ToChar = buildUtf16ToCharMap(text);
      const chars = Array.from(text);
      re.lastIndex = 0;
      let m: RegExpExecArray | null;
      while ((m = re.exec(text)) !== null) {
        if (m[0].length === 0) {
          re.lastIndex++;
          continue;
        }
        const start = u16ToChar[m.index];
        const end = u16ToChar[m.index + m[0].length];
        results.push({
          paraId: para.id,
          paraIndex,
          start,
          end,
          matchedText: chars.slice(start, end).join('')
        });
      }
    }
    return results;
  }

  let targetQuery = ignoreNiqqud ? stripHebrewMarks(options.query) : options.query;
  if (!targetQuery) return results;

  if (!matchCase) {
    targetQuery = targetQuery.toLowerCase();
  }

  const queryChars = Array.from(targetQuery);
  const queryLen = queryChars.length;

  for (let paraIndex = 0; paraIndex < paragraphs.length; paraIndex++) {
    const para = paragraphs[paraIndex];
    if (!matchesStyleFilters(para, options)) continue;
    const text = para.text || '';
    if (!text) continue;

    const mapped = buildMappedString(text, ignoreNiqqud);
    let searchSource = mapped.stripped;
    if (!matchCase) {
      searchSource = searchSource.toLowerCase();
    }

    const sourceChars = Array.from(searchSource);
    // Map each UTF-16 code unit boundary in searchSource to its Unicode codepoint index
    const utf16ToCharIdx = new Int32Array(searchSource.length + 1);
    {
      let u16 = 0;
      for (let ci = 0; ci < sourceChars.length; ci++) {
        utf16ToCharIdx[u16] = ci;
        u16 += sourceChars[ci].length;
      }
      utf16ToCharIdx[searchSource.length] = sourceChars.length;
    }

    let searchFrom = 0;

    while (searchFrom <= searchSource.length - targetQuery.length) {
      const foundIdx = searchSource.indexOf(targetQuery, searchFrom);
      if (foundIdx === -1) break;

      const foundCharIdx = utf16ToCharIdx[foundIdx];

      // Check whole word boundary if requested
      let isWordValid = true;
      if (wholeWord) {
        const charBefore = foundCharIdx > 0 ? sourceChars[foundCharIdx - 1] : ' ';
        const charAfter =
          foundCharIdx + queryLen < sourceChars.length ? sourceChars[foundCharIdx + queryLen] : ' ';
        const isBeforeWord = /[\p{L}\p{N}]/u.test(charBefore);
        const isAfterWord = /[\p{L}\p{N}]/u.test(charAfter);
        if (isBeforeWord || isAfterWord) {
          isWordValid = false;
        }
      }

      if (isWordValid) {
        let origStart: number;
        let origEnd: number;

        if (ignoreNiqqud) {
          origStart = mapped.origIndices[foundCharIdx];
          const lastCharIndex = foundCharIdx + queryLen - 1;
          const origLastChar = mapped.origIndices[lastCharIndex];

          // Include any combining marks directly following the last character
          let endIdx = origLastChar + 1;
          while (endIdx < mapped.chars.length && isHebrewMark(mapped.chars[endIdx])) {
            endIdx++;
          }
          origEnd = endIdx;
        } else {
          origStart = foundCharIdx;
          origEnd = foundCharIdx + queryLen;
        }

        const matchedText = mapped.chars.slice(origStart, origEnd).join('');
        results.push({
          paraId: para.id,
          paraIndex,
          start: origStart,
          end: origEnd,
          matchedText
        });
      }

      searchFrom = foundIdx + (sourceChars[foundCharIdx]?.length || 1);
    }
  }

  return results;
}

/**
 * Finds the next occurrence starting after (or at) the specified paragraph and offset.
 */
export function findNextInParagraphs(
  paragraphs: StoryParagraph[],
  fromParaId: string,
  fromOffset: number,
  options: FindOptions
): FindResult | null {
  const all = findAllInParagraphs(paragraphs, options);
  if (all.length === 0) return null;

  const currentParaIndex = paragraphs.findIndex((p) => p.id === fromParaId);
  const searchParaIdx = currentParaIndex >= 0 ? currentParaIndex : 0;

  // Look for match after current cursor
  for (const match of all) {
    if (
      match.paraIndex > searchParaIdx ||
      (match.paraIndex === searchParaIdx && match.start >= fromOffset)
    ) {
      return match;
    }
  }

  // Wrap around to first match
  return all[0];
}

/**
 * Finds the previous occurrence before the specified paragraph and offset.
 */
export function findPrevInParagraphs(
  paragraphs: StoryParagraph[],
  fromParaId: string,
  fromOffset: number,
  options: FindOptions
): FindResult | null {
  const all = findAllInParagraphs(paragraphs, options);
  if (all.length === 0) return null;

  const currentParaIndex = paragraphs.findIndex((p) => p.id === fromParaId);
  const searchParaIdx = currentParaIndex >= 0 ? currentParaIndex : paragraphs.length - 1;

  // Search in reverse for match before current cursor
  for (let i = all.length - 1; i >= 0; i--) {
    const match = all[i];
    if (
      match.paraIndex < searchParaIdx ||
      (match.paraIndex === searchParaIdx && match.end <= fromOffset)
    ) {
      return match;
    }
  }

  // Wrap around to last match
  return all[all.length - 1];
}

function matchesStyleFilters(para: StoryParagraph, options: FindOptions): boolean {
  if (options.styleIdFilter && para.styleId !== options.styleIdFilter) {
    return false;
  }
  if (options.boldFilter !== undefined) {
    const hasBold =
      (para.patch?.fontWeight !== undefined && para.patch.fontWeight >= 600) ||
      Boolean(para.spans?.some((s) => (s.format.fontWeight ?? 0) >= 600));
    if (hasBold !== options.boldFilter) return false;
  }
  if (options.italicFilter !== undefined) {
    const hasItalic = Boolean(para.spans?.some((s) => s.format.italic));
    if (hasItalic !== options.italicFilter) return false;
  }
  return true;
}

function buildUtf16ToCharMap(text: string): Int32Array {
  const chars = Array.from(text);
  const map = new Int32Array(text.length + 1);
  let u16 = 0;
  for (let ci = 0; ci < chars.length; ci++) {
    map[u16] = ci;
    u16 += chars[ci].length;
  }
  map[text.length] = chars.length;
  return map;
}

/**
 * Replaces all matches in `paragraphs`, supporting GREP capture groups (`$1`, `$2`, ...).
 * Returns `{ paragraphs, count }`.
 */
export function replaceAllInParagraphs(
  paragraphs: StoryParagraph[],
  options: FindOptions,
  replacement: string
): { paragraphs: StoryParagraph[]; count: number } {
  if (!options.query) return { paragraphs, count: 0 };
  let count = 0;
  if (options.useRegex) {
    let re: RegExp;
    try {
      re = new RegExp(options.query, options.matchCase ? 'gu' : 'giu');
    } catch {
      return { paragraphs, count: 0 };
    }
    const next = paragraphs.map((p) => {
      if (!matchesStyleFilters(p, options) || !p.text) return p;
      let localHits = 0;
      const updated = p.text.replace(re, (...args) => {
        localHits++;
        return replacement.replace(/\$(\d+)/g, (_, idxStr) => {
          const idx = Number(idxStr);
          return typeof args[idx] === 'string' ? args[idx] : '';
        });
      });
      if (localHits === 0) return p;
      count += localHits;
      return { ...p, text: updated };
    });
    return { paragraphs: next, count };
  }

  const matches = findAllInParagraphs(paragraphs, options);
  if (matches.length === 0) return { paragraphs, count: 0 };
  const byPara = new Map<string, FindResult[]>();
  for (const m of matches) {
    const arr = byPara.get(m.paraId) || [];
    arr.push(m);
    byPara.set(m.paraId, arr);
  }
  const next = paragraphs.map((p) => {
    const list = byPara.get(p.id);
    if (!list || list.length === 0) return p;
    const chars = Array.from(p.text || '');
    for (let i = list.length - 1; i >= 0; i--) {
      const m = list[i];
      chars.splice(m.start, m.end - m.start, ...Array.from(replacement));
      count++;
    }
    return { ...p, text: chars.join('') };
  });
  return { paragraphs: next, count };
}
