/**
 * Offline, deterministic sentence- and clause-level Hebrew Nakdan fallback for browser preview
 * and unit testing.
 *
 * Canonical source of truth: `crates/tok-core/src/hebrew/nikud.rs`.
 * Keep rule updates synchronized with Rust to avoid behavior drift.
 */

export type LocalNakdanMode = 'lashonHaKodesh' | 'modernHebrew';
export type LocalShevaNaMode = 'ss06' | 'unicode05c8';

export interface LocalNakdanOptions {
  onlyUnvocalized?: boolean;
  preserveAcronyms?: boolean;
  qamatsQatan?: boolean;
  mode?: LocalNakdanMode;
  markShevaNa?: boolean;
  shevaNaMode?: LocalShevaNaMode;
  exceptions?: Record<string, string>;
}

export interface LocalNakdanToken {
  original: string;
  vocalized: string;
  isHebrewWord: boolean;
  isAmbiguous: boolean;
  candidates: string[];
  isAcronym: boolean;
  confidence: number;
  clauseIndex: number;
  reason?: string;
  shevaNaOffsets?: number[];
}

export interface LocalNakdanResult {
  text: string;
  tokens: LocalNakdanToken[];
  wordsVocalized: number;
  ambiguousWords: number;
  acronymsPreserved: number;
  clausesCount: number;
}

const HEB_LETTER_RE = /[\u05D0-\u05EA]/;
const HEB_MARK_RE = /[\u0591-\u05BD\u05BF\u05C1-\u05C2\u05C4-\u05C5\u05C7-\u05C9]/;
const HAS_NIKUD_RE = /[\u05B0-\u05BC\u05C7-\u05C9]/;
const CLAUSE_BOUNDARY_RE = /[,.;:!?\u05C3\u2013\u2014()\n\r[\]]|\s-\s/;

const CLAUSE_STARTERS = new Set([
  'ואז', 'וכן', 'ולכן', 'אבל', 'אך', 'אלא', 'כלומר', 'משום',
  'היות', 'שכן', 'מפני', 'לאחר', 'לפני', 'כאשר', 'אשר', 'וכולי', 'וכו',
]);

const KNOWN_ABBREVS = new Set(['וכו', 'וגו', 'עמ', 'סי', 'הל', 'תל', 'דף']);

const LEXICON: Record<string, string[]> = {
  בראשית: ['בְּרֵאשִׁית'],
  ברא: ['בָּרָא'],
  אלהים: ['אֱלֹהִים'],
  אלוהים: ['אֱלוֹהִים'],
  את: ['אֶת', 'אֵת', 'אַתְּ'],
  השמים: ['הַשָּׁמַיִם'],
  ואת: ['וְאֶת', 'וְאֵת'],
  הארץ: ['הָאָרֶץ'],
  והארץ: ['וְהָאָרֶץ'],
  היתה: ['הָיְתָה'],
  תהו: ['תֹהוּ'],
  ובהו: ['וָבֹהוּ'],
  שלום: ['שָׁלוֹם'],
  בית: ['בַּיִת', 'בֵּית'],
  המדרש: ['הַמִּדְרָשׁ'],
  הכנסת: ['הַכְּנֶסֶת'],
  הדין: ['הַדִּין'],
  תורה: ['תּוֹרָה'],
  התורה: ['הַתּוֹרָה'],
  תורת: ['תּוֹרַת'],
  חכמה: ['ח\u05C7כְמָה', 'חָכְמָה'],
  כל: ['כ\u05C7ּל', 'כָּל'],
  סוף: ['סוֹף'],
  דבר: ['דָּבָר', 'דְּבַר', 'דִּבֵּר'],
  אמר: ['אָמַר', 'אֹמֶר'],
  משה: ['מֹשֶׁה'],
  ישראל: ['יִשְׂרָאֵל'],
  שכנים: ['שְׁכֵנִים'],
  מהלכות: ['מֵהִלְכוֹת'],
  עיין: ['עַיֵּין'],
  או: ['אוֹ'],
  גדול: ['גָּדוֹל'],
  רחוק: ['רָחוֹק'],
  הוא: ['הוּא'],
  היא: ['הִיא'],
  יושב: ['יוֹשֵׁב'],
  בבית: ['בַּבַּיִת', 'בְּבֵית'],
  הזה: ['הַזֶּה'],
  יום: ['יוֹם'],
  שני: ['שֵׁנִי', 'שְׁנֵי'],
  ואז: ['וְאָז'],
  וכן: ['וְכֵן'],
  אבל: ['אֲבָל'],
  על: ['עַל'],
  של: ['שֶׁל'],
  לא: ['לֹא'],
  כי: ['כִּי'],
  קודש: ['קוֹדֶשׁ'],
  ספרי: ['סִפְרֵי'],
  לוחות: ['לוּחוֹת'],
  בניתי: ['בָּנִיתִי'],
};

const SMICHUT_FOLLOWERS = new Set(['המדרש', 'הכנסת', 'הדין', 'תורה', 'קודש', 'לוחות', 'אלהים', 'השם']);

function stripMarks(s: string): string {
  return [...s].filter((ch) => !HEB_MARK_RE.test(ch)).join('');
}

function extractConsonants(s: string): string {
  return [...s].filter((ch) => HEB_LETTER_RE.test(ch)).join('');
}

function tokenize(input: string): Array<{ text: string; isWord: boolean }> {
  const chars = [...input];
  const segments: Array<{ text: string; isWord: boolean }> = [];
  let current = '';
  let inWord = false;

  for (let i = 0; i < chars.length; i++) {
    const ch = chars[i];
    const prev = i > 0 ? chars[i - 1] : '';
    const next = i + 1 < chars.length ? chars[i + 1] : '';
    const isInternalDot = ch === '.' && HEB_LETTER_RE.test(prev) && HEB_LETTER_RE.test(next);
    const isInternalDoubleQuote =
      ch === '"' && (HEB_LETTER_RE.test(prev) || HEB_MARK_RE.test(prev)) && HEB_LETTER_RE.test(next);
    const isAttachedApostrophe =
      (ch === '\'' || ch === '\u2019') && (HEB_LETTER_RE.test(prev) || HEB_MARK_RE.test(prev));
    const isWordChar =
      HEB_LETTER_RE.test(ch) ||
      HEB_MARK_RE.test(ch) ||
      ch === '\u05F4' ||
      ch === '\u05F3' ||
      isInternalDot ||
      isInternalDoubleQuote ||
      isAttachedApostrophe;

    if (!current) {
      inWord = isWordChar;
      current = ch;
    } else if (isWordChar === inWord) {
      current += ch;
    } else {
      segments.push({ text: current, isWord: inWord });
      inWord = isWordChar;
      current = ch;
    }
  }
  if (current) segments.push({ text: current, isWord: inWord });
  return segments;
}

function isAcronymOrAbbreviation(seg: string, nextSeg?: string): boolean {
  if (
    seg.includes('\u05F4') ||
    seg.includes('"') ||
    seg.includes('\u05F3') ||
    seg.includes('\'') ||
    seg.includes('\u2019')
  ) {
    return true;
  }
  const chars = [...seg];
  for (let i = 1; i < chars.length - 1; i++) {
    if (chars[i] === '.' && HEB_LETTER_RE.test(chars[i - 1]) && HEB_LETTER_RE.test(chars[i + 1])) {
      return true;
    }
  }
  if (nextSeg) {
    const first = nextSeg[0];
    if (first === '\'' || first === '\u2019' || first === '\u05F3') {
      return true;
    }
    if (first === '.') {
      const cons = extractConsonants(seg);
      if (cons.length <= 1 || KNOWN_ABBREVS.has(cons)) return true;
    }
  }
  return false;
}

function detectShevaNaOffsets(vocalized: string): number[] {
  const clusters: Array<{ base: string; marks: string[]; start: number }> = [];
  const chars = [...vocalized];
  for (let i = 0; i < chars.length; i++) {
    const ch = chars[i];
    if (HEB_LETTER_RE.test(ch)) {
      clusters.push({ base: ch, marks: [], start: i });
    } else if (HEB_MARK_RE.test(ch) && clusters.length > 0) {
      clusters[clusters.length - 1].marks.push(ch);
    }
  }
  const offsets: number[] = [];
  for (let i = 0; i < clusters.length; i++) {
    const c = clusters[i];
    const rel = c.marks.findIndex((m) => m === '\u05B0' || m === '\u05C8');
    if (rel === -1) continue;
    let isNa = i === 0;
    if (!isNa) {
      const prev = clusters[i - 1];
      const prevShva = prev.marks.includes('\u05B0') || prev.marks.includes('\u05C8');
      const prevLong = prev.marks.some((m) => m === '\u05B8' || m === '\u05B5' || m === '\u05B9' || m === '\u05BA');
      const curDagesh = c.marks.includes('\u05BC') || c.marks.includes('\u05C9');
      const sameNext = i + 1 < clusters.length && clusters[i + 1].base === c.base;
      isNa = prevShva || (curDagesh && !prevShva) || prevLong || sameNext;
    }
    if (isNa) offsets.push(c.start + 1 + rel);
  }
  return offsets;
}

function applyUnicodeShevaNa(vocalized: string, offsets: number[]): string {
  if (offsets.length === 0) return vocalized;
  const set = new Set(offsets);
  return [...vocalized]
    .map((ch, idx) => (set.has(idx) && ch === '\u05B0' ? '\u05C8' : ch))
    .join('');
}

function foldQamatsQatan(s: string): string {
  return s.replace(/\u05C7/g, '\u05B8');
}

export function vocalizeTextLocal(input: string, options: LocalNakdanOptions = {}): LocalNakdanResult {
  const onlyUnvocalized = options.onlyUnvocalized ?? true;
  const preserveAcronyms = options.preserveAcronyms ?? true;
  const qamatsQatan = options.qamatsQatan ?? true;
  const markShevaNa = options.markShevaNa ?? false;
  const shevaNaMode = options.shevaNaMode ?? 'ss06';
  const exceptions = options.exceptions ?? {};

  const segments = tokenize(input);
  const wordCons = segments.map((s) => (s.isWord ? extractConsonants(s.text) : ''));

  const clauseIndices: number[] = [];
  let currentClause = 0;
  let sawWord = false;
  for (let i = 0; i < segments.length; i++) {
    const seg = segments[i];
    if (!seg.isWord && CLAUSE_BOUNDARY_RE.test(seg.text)) {
      clauseIndices.push(currentClause);
      if (sawWord) {
        currentClause++;
        sawWord = false;
      }
      continue;
    }
    if (seg.isWord && wordCons[i]) {
      if (sawWord && CLAUSE_STARTERS.has(wordCons[i])) {
        currentClause++;
        sawWord = false;
      }
      sawWord = true;
    }
    clauseIndices.push(currentClause);
  }
  const clausesCount = wordCons.some(Boolean) ? currentClause + 1 : 0;

  let wordsVocalized = 0;
  let ambiguousWords = 0;
  let acronymsPreserved = 0;
  const tokens: LocalNakdanToken[] = [];
  let output = '';

  for (let i = 0; i < segments.length; i++) {
    const seg = segments[i];
    const cons = wordCons[i];
    const clauseIndex = clauseIndices[i];
    if (!seg.isWord || !cons) {
      output += seg.text;
      tokens.push({
        original: seg.text,
        vocalized: seg.text,
        isHebrewWord: false,
        isAmbiguous: false,
        candidates: [],
        isAcronym: false,
        confidence: 1,
        clauseIndex,
      });
      continue;
    }

    const custom = exceptions[cons] ?? exceptions[seg.text];
    if (custom !== undefined) {
      let chosen = custom === '' ? seg.text : custom;
      const offs = markShevaNa ? detectShevaNaOffsets(chosen) : [];
      if (markShevaNa && shevaNaMode === 'unicode05c8') chosen = applyUnicodeShevaNa(chosen, offs);
      wordsVocalized++;
      output += chosen;
      tokens.push({
        original: seg.text,
        vocalized: chosen,
        isHebrewWord: true,
        isAmbiguous: false,
        candidates: [chosen],
        isAcronym: false,
        confidence: 1,
        clauseIndex,
        reason: 'מילון חריגים אישי',
        shevaNaOffsets: offs,
      });
      continue;
    }

    const nextRaw = i + 1 < segments.length ? segments[i + 1].text : undefined;
    if (preserveAcronyms && isAcronymOrAbbreviation(seg.text, nextRaw)) {
      acronymsPreserved++;
      output += seg.text;
      tokens.push({
        original: seg.text,
        vocalized: seg.text,
        isHebrewWord: true,
        isAmbiguous: false,
        candidates: [seg.text],
        isAcronym: true,
        confidence: 1,
        clauseIndex,
        reason: 'קיצור / ראשי תיבות',
      });
      continue;
    }

    if (onlyUnvocalized && HAS_NIKUD_RE.test(seg.text)) {
      output += seg.text;
      tokens.push({
        original: seg.text,
        vocalized: seg.text,
        isHebrewWord: true,
        isAmbiguous: false,
        candidates: [seg.text],
        isAcronym: false,
        confidence: 1,
        clauseIndex,
        reason: 'ניקוד קיים נשמר',
      });
      continue;
    }

    let prevCons = '';
    for (let j = i - 1; j >= 0 && clauseIndices[j] === clauseIndex; j--) {
      if (wordCons[j]) {
        prevCons = wordCons[j];
        break;
      }
    }
    let nextCons = '';
    for (let j = i + 1; j < segments.length && clauseIndices[j] === clauseIndex; j++) {
      if (wordCons[j]) {
        nextCons = wordCons[j];
        break;
      }
    }

    let candidates = (LEXICON[cons] ?? [seg.text]).slice();
    let reason = candidates.length > 1 ? 'מילון (חלופות)' : LEXICON[cons] ? 'מילון' : 'ללא התאמה במילון המקומי';

    if (cons === 'בית' && SMICHUT_FOLLOWERS.has(nextCons)) {
      candidates = ['בֵּית', 'בַּיִת'];
      reason = 'סמיכות בפסוקית';
    } else if (cons === 'בבית' && SMICHUT_FOLLOWERS.has(nextCons)) {
      candidates = ['בְּבֵית', 'בַּבַּיִת'];
      reason = 'סמיכות בפסוקית';
    } else if (cons === 'שני' && ['לוחות', 'עדים', 'חלקים'].includes(nextCons)) {
      candidates = ['שְׁנֵי', 'שֵׁנִי'];
      reason = 'סמיכות מספרית';
    } else if (cons === 'דבר' && (prevCons === 'סוף' || SMICHUT_FOLLOWERS.has(nextCons))) {
      candidates = ['דָּבָר', 'דְּבַר', 'דִּבֵּר'];
      reason = 'הקשר פסוקית';
    } else if (prevCons || nextCons) {
      reason = candidates.length > 1 ? 'הקשר פסוקית (חלופות)' : 'מילון + הקשר פסוקית';
    }

    if (!qamatsQatan) {
      const seen = new Set<string>();
      candidates = candidates.map(foldQamatsQatan).filter((c) => (seen.has(c) ? false : (seen.add(c), true)));
    }

    // Preserve exact base characters when emitting local fallback
    const expectedBase = stripMarks(seg.text);
    const filtered = candidates.filter((c) => stripMarks(c) === expectedBase);
    candidates = filtered.length > 0 ? filtered : [seg.text];

    let chosen = candidates[0];
    const offs = markShevaNa ? detectShevaNaOffsets(chosen) : [];
    if (markShevaNa && shevaNaMode === 'unicode05c8') {
      chosen = applyUnicodeShevaNa(chosen, offs);
      candidates = candidates.map((c) => applyUnicodeShevaNa(c, detectShevaNaOffsets(c)));
    }

    const isAmbiguous = candidates.length > 1;
    if (isAmbiguous) ambiguousWords++;
    wordsVocalized++;
    output += chosen;
    tokens.push({
      original: seg.text,
      vocalized: chosen,
      isHebrewWord: true,
      isAmbiguous,
      candidates,
      isAcronym: false,
      confidence: isAmbiguous ? 0.72 : LEXICON[cons] ? 0.96 : 0.5,
      clauseIndex,
      reason,
      shevaNaOffsets: offs,
    });
  }

  return {
    text: output,
    tokens,
    wordsVocalized,
    ambiguousWords,
    acronymsPreserved,
    clausesCount,
  };
}
