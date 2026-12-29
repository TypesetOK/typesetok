/** Puts vowel points on existing text. Letters are never added, removed or changed. */
import type { Pointing } from '../engine/nakdimon/model.js';

const LETTERS = /[\u05D0-\u05EA]/g;
const MARKS = '\u0591-\u05BD\u05BF\u05C1\u05C2\u05C4\u05C5\u05C7\u05C8\u05C9';
const ALL_MARKS = new RegExp(`[${MARKS}]`, 'g');
const VOWELS = /[\u05B0-\u05BC\u05C7]/;
/** Below this the word is marked for review. */
const SURE = 0.8;

export interface NikudToken {
  original: string;
  vocalized: string;
  isHebrewWord: boolean;
  isAmbiguous: boolean;
  candidates: string[];
  isAcronym?: boolean;
  confidence?: number;
  reason?: string;
}

export interface PointingOptions {
  onlyUnvocalized: boolean;
  qamatsQatan: boolean;
  /** Bare word to its own vocalization; an empty value means "leave this word alone". */
  exceptions: Record<string, string>;
  reason: string;
  unsureReason: string;
}

/** Vocalizes a paragraph's tokens in place. Their `original` texts must add up to the text that was pointed. */
export function applyPointing(tokens: NikudToken[], pointing: Pointing, options: PointingOptions): { words: number; unsure: number } {
  const letters = tokens.reduce((sum, token) => sum + (token.original.match(LETTERS)?.length ?? 0), 0);
  if (letters !== pointing.marks.length) throw new Error(`Expected points for ${letters} letters, got ${pointing.marks.length}`);
  let at = 0;
  let words = 0;
  let unsure = 0;
  for (const token of tokens) {
    const first = at;
    const bare = token.original.replace(ALL_MARKS, '');
    const vocalized = bare.replace(LETTERS, (letter) => letter + pointing.marks[at++]);
    if (!token.isHebrewWord || token.isAcronym || options.exceptions[bare] !== undefined) continue;
    if (options.onlyUnvocalized && VOWELS.test(token.original)) continue;
    token.vocalized = options.qamatsQatan ? vocalized : vocalized.replace(/\u05C7/g, '\u05B8');
    token.confidence = Math.min(1, ...pointing.confidence.slice(first, at));
    token.isAmbiguous = token.confidence < SURE;
    token.reason = token.isAmbiguous ? options.unsureReason : options.reason;
    token.candidates = [...new Set([token.vocalized, ...token.candidates].map((c) => c.normalize('NFC')))];
    words++;
    if (token.isAmbiguous) unsure++;
  }
  return { words, unsure };
}

/** Moves a text offset from `before` to `after` when the two differ only in vowel points. */
export function nikudOffsetMapper(before: string, after: string): ((offset: number) => number) | null {
  const isMark = (ch: string) => new RegExp(`[${MARKS}]`).test(ch);
  const bases = (text: string) => {
    const at: number[] = [];
    for (let i = 0; i < text.length; i++) if (!isMark(text[i])) at.push(i);
    return at;
  };
  const from = bases(before);
  const to = bases(after);
  if (from.length !== to.length || from.some((at, i) => before[at] !== after[to[i]])) return null;
  const basesBefore = new Array<number>(before.length + 1).fill(0);
  for (let i = 0, count = 0; i < before.length; i++) {
    basesBefore[i] = count;
    if (count < from.length && from[count] === i) count++;
    basesBefore[i + 1] = count;
  }
  return (offset) => {
    const count = basesBefore[Math.max(0, Math.min(before.length, offset))];
    return count >= to.length ? after.length : to[count];
  };
}
