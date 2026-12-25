/**
 * Hebrew & Torah Reference Detection Engine for TypesetOK.
 *
 * Separates syntactic reference detection from actual source resolution
 * (which is handled by OtzariaResolver / library.resolveRef).
 */

export type ReferenceSourceType =
  | 'talmud'
  | 'shulchan_aruch'
  | 'rambam'
  | 'tanakh'
  | 'mishnah'
  | 'unknown';

export interface DetectedReferenceCandidate {
  originalText: string;
  normalizedQuery: string;
  sourceType: ReferenceSourceType;
  bookName: string;
  chapterOrDaf?: number;
  subSection?: number;
  amud?: 'a' | 'b';
  confidence: number;
  isIncomplete: boolean;
  isAmbiguous: boolean;
  ambiguityReason?: string;
}

export interface ReferenceDetectorRule {
  id: string;
  sourceType: ReferenceSourceType;
  detect: (trimmedText: string, originalText: string) => DetectedReferenceCandidate | null;
}

const GERESH_CHARS = /['"׳״]/g;
const PUNCT_STRIP = /[.,:;()[\]{}]/g;

const GEMATRIA_VALUES: Record<string, number> = {
  'א': 1, 'ב': 2, 'ג': 3, 'ד': 4, 'ה': 5, 'ו': 6, 'ז': 7, 'ח': 8, 'ט': 9,
  'י': 10, 'כ': 20, 'ך': 20, 'ל': 30, 'מ': 40, 'ם': 40, 'נ': 50, 'ן': 50,
  'ס': 60, 'ע': 70, 'פ': 80, 'ף': 80, 'צ': 90, 'ץ': 90,
  'ק': 100, 'ר': 200, 'ש': 300, 'ת': 400,
};

/**
 * Parses a Hebrew gematria or Arabic numeral token (e.g. `כ"ז`, `יז`, `קח`, `27`).
 * Rejects non-numeral prose words by enforcing standard Hebrew numeral ordering
 * (hundreds -> tens -> units, allowing ט"ו / ט"ז).
 */
export function parseHebrewNumeral(raw: string): number | null {
  const cleaned = raw.replace(GERESH_CHARS, '').replace(PUNCT_STRIP, '').trim();
  if (!cleaned) return null;

  if (/^\d+$/.test(cleaned)) {
    const n = parseInt(cleaned, 10);
    return n > 0 && n <= 2000 ? n : null;
  }

  // Reject single-letter or multi-letter words with non-Hebrew characters
  for (const ch of cleaned) {
    if (!(ch in GEMATRIA_VALUES)) return null;
  }

  // Special cases: 15 (טו) and 16 (טז)
  if (cleaned === 'טו') return 15;
  if (cleaned === 'טז') return 16;

  let total = 0;
  let prevRank = Infinity;
  for (let i = 0; i < cleaned.length; i++) {
    const ch = cleaned[i];
    const val = GEMATRIA_VALUES[ch];
    // Allow final 400+400 (תת) or 400+300 etc., otherwise enforce non-increasing rank
    // and no duplicate tens/units (e.g., בב, שלום).
    const isTavRepeat = val === 400 && prevRank === 400;
    if (!isTavRepeat) {
      if (val >= prevRank) {
        // Exception: ט"ו / ט"ז at the end after hundreds (e.g. קט"ו)
        const rest = cleaned.slice(i);
        if (rest === 'טו' || rest === 'טז') {
          total += rest === 'טו' ? 15 : 16;
          return total;
        }
        return null;
      }
    }
    total += val;
    prevRank = val;
  }

  return total > 0 && total <= 2000 ? total : null;
}

const BAVLI_TRACTATES: Record<string, string> = {
  'ברכות': 'ברכות',
  'שבת': 'שבת',
  'עירובין': 'עירובין',
  'פסחים': 'פסחים',
  'שקלים': 'שקלים',
  'יומא': 'יומא',
  'סוכה': 'סוכה',
  'ביצה': 'ביצה',
  'ראש השנה': 'ראש השנה',
  'ר"ה': 'ראש השנה',
  'תענית': 'תענית',
  'מגילה': 'מגילה',
  'מועד קטן': 'מועד קטן',
  'מו"ק': 'מועד קטן',
  'חגיגה': 'חגיגה',
  'יבמות': 'יבמות',
  'כתובות': 'כתובות',
  'נדרים': 'נדרים',
  'נזיר': 'נזיר',
  'סוטה': 'סוטה',
  'גיטין': 'גיטין',
  'קידושין': 'קידושין',
  'בבא קמא': 'בבא קמא',
  'ב"ק': 'בבא קמא',
  'בבא מציעא': 'בבא מציעא',
  'ב"מ': 'בבא מציעא',
  'בבא בתרא': 'בבא בתרא',
  'ב"ב': 'בבא בתרא',
  'סנהדרין': 'סנהדרין',
  'מכות': 'מכות',
  'שבועות': 'שבועות',
  'עבודה זרה': 'עבודה זרה',
  'ע"ז': 'עבודה זרה',
  'הוריות': 'הוריות',
  'זבחים': 'זבחים',
  'מנחות': 'מנחות',
  'חולין': 'חולין',
  'בכורות': 'בכורות',
  'ערכין': 'ערכין',
  'תמורה': 'תמורה',
  'כריתות': 'כריתות',
  'מעילה': 'מעילה',
  'תמיד': 'תמיד',
  'מידות': 'מידות',
  'קינים': 'קינים',
  'נידה': 'נידה',
  'נדה': 'נידה',
};

const TANAKH_BOOKS: Record<string, string> = {
  'בראשית': 'בראשית',
  'שמות': 'שמות',
  'ויקרא': 'ויקרא',
  'במדבר': 'במדבר',
  'דברים': 'דברים',
  'יהושע': 'יהושע',
  'שופטים': 'שופטים',
  'שמואל א': 'שמואל א',
  'שמואל ב': 'שמואל ב',
  'מלכים א': 'מלכים א',
  'מלכים ב': 'מלכים ב',
  'ישעיהו': 'ישעיהו',
  'ישעיה': 'ישעיהו',
  'ירמיהו': 'ירמיהו',
  'ירמיה': 'ירמיהו',
  'יחזקאל': 'יחזקאל',
  'הושע': 'הושע',
  'יואל': 'יואל',
  'עמוס': 'עמוס',
  'עובדיה': 'עובדיה',
  'יונה': 'יונה',
  'מיכה': 'מיכה',
  'נחום': 'נחום',
  'חבקוק': 'חבקוק',
  'צפניה': 'צפניה',
  'חגי': 'חגי',
  'זכריה': 'זכריה',
  'מלאכי': 'מלאכי',
  'תהלים': 'תהלים',
  'תהילים': 'תהלים',
  'משלי': 'משלי',
  'איוב': 'איוב',
  'שיר השירים': 'שיר השירים',
  'רות': 'רות',
  'איכה': 'איכה',
  'קהלת': 'קהלת',
  'אסתר': 'אסתר',
  'דניאל': 'דניאל',
  'עזרא': 'עזרא',
  'נחמיה': 'נחמיה',
  'דברי הימים א': 'דברי הימים א',
  'דברי הימים ב': 'דברי הימים ב',
};

const SHULCHAN_ARUCH_SECTIONS: Record<string, string> = {
  'או"ח': 'אורח חיים',
  'אורח חיים': 'אורח חיים',
  'יו"ד': 'יורה דעה',
  'יורה דעה': 'יורה דעה',
  'אה"ע': 'אבן העזר',
  'אבן העזר': 'אבן העזר',
  'אבה"ע': 'אבן העזר',
  'חו"מ': 'חושן משפט',
  'חושן משפט': 'חושן משפט',
};

function normalizeQuotes(s: string): string {
  return s.replace(/[״”]/g, '"').replace(/[׳’]/g, "'").replace(/\s+/g, ' ').trim();
}

function stripOuterDelimiters(s: string): string {
  return s.trim().replace(/^[\s([{"'׳״]+/, '').replace(/[\s)\]}"'׳״,;]+$/, '').trim();
}

function detectShulchanAruch(trimmed: string, originalText: string): DetectedReferenceCandidate | null {
  const norm = normalizeQuotes(trimmed);
  const re = /^(?:(?:שו"ע|שולחן ערוך)\s+)?(או"ח|אורח חיים|יו"ד|יורה דעה|אה"ע|אבה"ע|אבן העזר|חו"מ|חושן משפט)(?:\s+(?:סימן|סי'?)\s*([^\s,:]+)|\s+([^\s,:]+))(?:\s*(?:[:,]\s*|\s+(?:סעיף|סע'?|ס"ק)\s*)([^\s,:]+))?$/;
  const m = norm.match(re);
  if (!m) return null;

  const hasPrefix = /^(?:שו"ע|שולחן ערוך)\b/.test(norm);
  const sectionCanonical = SHULCHAN_ARUCH_SECTIONS[m[1]];
  if (!sectionCanonical) return null;

  const simanRaw = m[2] || m[3];
  const siman = simanRaw ? parseHebrewNumeral(simanRaw) : null;
  if (!siman) return null;

  const seifRaw = m[4];
  const seif = seifRaw ? parseHebrewNumeral(seifRaw) : null;
  if (seifRaw && !seif) return null;

  const bookName = `שולחן ערוך ${sectionCanonical}`;
  const queryParts = [bookName, `סימן ${simanRaw.replace(GERESH_CHARS, '')}`];
  if (seifRaw) {
    queryParts.push(`סעיף ${seifRaw.replace(GERESH_CHARS, '')}`);
  }

  return {
    originalText,
    normalizedQuery: queryParts.join(' '),
    sourceType: 'shulchan_aruch',
    bookName,
    chapterOrDaf: siman,
    subSection: seif ?? undefined,
    confidence: hasPrefix ? 0.96 : 0.90,
    isIncomplete: false,
    isAmbiguous: false,
  };
}

function detectRambam(trimmed: string, originalText: string): DetectedReferenceCandidate | null {
  const norm = normalizeQuotes(trimmed);
  // Support chapter-first Chidushei Torah style: פ"א מהלכות שכנים ה"י (with optional רמב"ם prefix)
  const chFirstRe = /^(?:(?:רמב"ם|משנה תורה)\s+)?(?:פרק|פ"?)\s*([^\s,:]+)\s+(?:מ?הלכות|מ?הל'?)\s+(.+?)(?:\s*(?:[:,]\s*|\s+(?:הלכה|הל'?|ה"?)\s*)([^\s,:]+))?$/;
  const cf = norm.match(chFirstRe);
  if (cf) {
    const perek = parseHebrewNumeral(cf[1]);
    const hilchot = cf[2].trim();
    const halacha = cf[3] ? parseHebrewNumeral(cf[3]) : null;
    if (perek && hilchot && (!cf[3] || halacha)) {
      const bookName = `רמב"ם הלכות ${hilchot}`;
      return {
        originalText,
        normalizedQuery: `${bookName} פרק ${cf[1].replace(GERESH_CHARS, '')}${cf[3] ? ' הלכה ' + cf[3].replace(GERESH_CHARS, '') : ''}`,
        sourceType: 'rambam',
        bookName,
        chapterOrDaf: perek,
        subSection: halacha ?? undefined,
        confidence: 0.94,
        isIncomplete: !halacha,
        isAmbiguous: false,
      };
    }
  }
  const re = /^(?:רמב"ם|משנה תורה)\s+(?:(?:הלכות|הל'?)\s+)?(.+?)\s+(?:(?:פרק|פ"?)\s*([^\s,:]+))(?:\s*(?:[:,]\s*|\s+(?:הלכה|הל'?|ה"?)\s*)([^\s,:]+))?$/;
  const m = norm.match(re);
  if (!m) {
    // Also support shorthand: רמב"ם שבת א, ג
    const shortRe = /^(?:רמב"ם|משנה תורה)\s+(?:(?:הלכות|הל'?)\s+)?([^\s,:]+(?:\s+[^\s,:]+)?)\s+([^\s,:]+)(?:\s*[:,]\s*([^\s,:]+))?$/;
    const sm = norm.match(shortRe);
    if (!sm) return null;
    const hilchot = sm[1].trim();
    const perek = parseHebrewNumeral(sm[2]);
    if (!perek) return null;
    const halacha = sm[3] ? parseHebrewNumeral(sm[3]) : null;
    if (sm[3] && !halacha) return null;

    const bookName = `רמב"ם הלכות ${hilchot}`;
    return {
      originalText,
      normalizedQuery: `${bookName} פרק ${sm[2].replace(GERESH_CHARS, '')}${sm[3] ? ' הלכה ' + sm[3].replace(GERESH_CHARS, '') : ''}`,
      sourceType: 'rambam',
      bookName,
      chapterOrDaf: perek,
      subSection: halacha ?? undefined,
      confidence: 0.91,
      isIncomplete: !halacha,
      isAmbiguous: false,
    };
  }

  const hilchot = m[1].trim();
  const perek = parseHebrewNumeral(m[2]);
  if (!perek) return null;
  const halacha = m[3] ? parseHebrewNumeral(m[3]) : null;
  if (m[3] && !halacha) return null;

  const bookName = `רמב"ם הלכות ${hilchot}`;
  return {
    originalText,
    normalizedQuery: `${bookName} פרק ${m[2].replace(GERESH_CHARS, '')}${m[3] ? ' הלכה ' + m[3].replace(GERESH_CHARS, '') : ''}`,
    sourceType: 'rambam',
    bookName,
    chapterOrDaf: perek,
    subSection: halacha ?? undefined,
    confidence: 0.95,
    isIncomplete: false,
    isAmbiguous: false,
  };
}

function detectMishnah(trimmed: string, originalText: string): DetectedReferenceCandidate | null {
  const norm = normalizeQuotes(trimmed);
  const re = /^(?:משנה\s+)?([^\s,:]+(?:\s+[^\s,:]+)?)\s+(?:פרק|פ"?)\s*([^\s,:]+)(?:\s*(?:[:,]\s*|\s+(?:משנה|מ"?)\s*)([^\s,:]+))?$/;
  const m = norm.match(re);
  if (!m) return null;

  const hasMishnahPrefix = /^משנה\s+/.test(norm);
  const tractateRaw = m[1].trim();
  const tractate = BAVLI_TRACTATES[tractateRaw] || (tractateRaw === 'אבות' ? 'אבות' : null);
  if (!tractate) return null;

  const perek = parseHebrewNumeral(m[2]);
  if (!perek) return null;
  const mishnah = m[3] ? parseHebrewNumeral(m[3]) : null;
  if (m[3] && !mishnah) return null;

  const bookName = `משנה ${tractate}`;
  return {
    originalText,
    normalizedQuery: `${bookName} פרק ${m[2].replace(GERESH_CHARS, '')}${m[3] ? ' משנה ' + m[3].replace(GERESH_CHARS, '') : ''}`,
    sourceType: 'mishnah',
    bookName,
    chapterOrDaf: perek,
    subSection: mishnah ?? undefined,
    confidence: hasMishnahPrefix ? 0.94 : 0.80,
    isIncomplete: !mishnah,
    isAmbiguous: !hasMishnahPrefix,
    ambiguityReason: !hasMishnahPrefix ? 'ייתכן שמדובר במשנה או בתלמוד' : undefined,
  };
}

function detectTalmud(trimmed: string, originalText: string): DetectedReferenceCandidate | null {
  const norm = normalizeQuotes(trimmed);
  const tractateKeys = Object.keys(BAVLI_TRACTATES).sort((a, b) => b.length - a.length);

  for (const key of tractateKeys) {
    if (!norm.startsWith(key)) continue;
    const afterKey = norm.slice(key.length);
    if (afterKey.length === 0) {
      return {
        originalText,
        normalizedQuery: BAVLI_TRACTATES[key],
        sourceType: 'talmud',
        bookName: BAVLI_TRACTATES[key],
        confidence: 0.45,
        isIncomplete: true,
        isAmbiguous: true,
        ambiguityReason: 'חסר מספר דף',
      };
    }
    if (!/^\s/.test(afterKey)) continue;

    let rest = afterKey.trim();
    const hasDafWord = /^(?:דף\s+)/.test(rest);
    if (hasDafWord) {
      rest = rest.replace(/^דף\s+/, '').trim();
    }

    // Match: <daf>[.:]? [ע"א|ע"ב|עמוד א|עמוד ב]?
    const m = rest.match(/^([^\s.:]+)\s*(?:([.:])|(?:ע"([אב])|עמוד\s+([אב])))?$/);
    if (!m) continue;

    const dafToken = m[1];
    const daf = parseHebrewNumeral(dafToken);
    if (!daf || daf < 2 || daf > 180) {
      // Daf 1 does not exist in Bavli; if daf == 1 without "דף", mark ambiguous
      if (daf === 1 && !hasDafWord) {
        return {
          originalText,
          normalizedQuery: `${BAVLI_TRACTATES[key]} ${dafToken.replace(GERESH_CHARS, '')}`,
          sourceType: 'talmud',
          bookName: BAVLI_TRACTATES[key],
          chapterOrDaf: 1,
          confidence: 0.55,
          isIncomplete: false,
          isAmbiguous: true,
          ambiguityReason: 'דף א אינו קיים בבבלי — ייתכן שמדובר בפרק א',
        };
      }
      continue;
    }

    let amud: 'a' | 'b' | undefined;
    if (m[2] === '.') amud = 'a';
    else if (m[2] === ':') amud = 'b';
    else if (m[3] === 'א' || m[4] === 'א') amud = 'a';
    else if (m[3] === 'ב' || m[4] === 'ב') amud = 'b';

    const bookName = BAVLI_TRACTATES[key];
    const dafClean = dafToken.replace(GERESH_CHARS, '');
    const amudSuffix = amud === 'a' ? ' ע"א' : amud === 'b' ? ' ע"ב' : '';
    return {
      originalText,
      normalizedQuery: `${bookName} ${dafClean}${amudSuffix}`,
      sourceType: 'talmud',
      bookName,
      chapterOrDaf: daf,
      amud,
      confidence: hasDafWord || amud ? 0.96 : 0.90,
      isIncomplete: false,
      isAmbiguous: false,
    };
  }
  return null;
}

function detectTanakh(trimmed: string, originalText: string): DetectedReferenceCandidate | null {
  const norm = normalizeQuotes(trimmed);
  const bookKeys = Object.keys(TANAKH_BOOKS).sort((a, b) => b.length - a.length);

  for (const key of bookKeys) {
    if (!norm.startsWith(key)) continue;
    const afterKey = norm.slice(key.length);
    if (afterKey.length === 0) {
      return {
        originalText,
        normalizedQuery: TANAKH_BOOKS[key],
        sourceType: 'tanakh',
        bookName: TANAKH_BOOKS[key],
        confidence: 0.45,
        isIncomplete: true,
        isAmbiguous: true,
        ambiguityReason: 'חסר פרק ופסוק',
      };
    }
    if (!/^\s/.test(afterKey)) continue;

    const rest = afterKey.trim();
    const re = /^(?:(?:פרק|פ"?)\s*)?([^\s,:]+)(?:\s*(?:[:,]\s*|\s+(?:פסוק|פס'?)\s*|\s+)([^\s,:]+))?$/;
    const m = rest.match(re);
    if (!m) continue;

    const chapter = parseHebrewNumeral(m[1]);
    if (!chapter || chapter > 150) continue;

    const verseRaw = m[2];
    const verse = verseRaw ? parseHebrewNumeral(verseRaw) : null;
    if (verseRaw && (!verse || verse > 180)) continue;

    const bookName = TANAKH_BOOKS[key];
    const chapClean = m[1].replace(GERESH_CHARS, '');
    const verseClean = verseRaw ? verseRaw.replace(GERESH_CHARS, '') : '';

    return {
      originalText,
      normalizedQuery: verseClean ? `${bookName} ${chapClean} ${verseClean}` : `${bookName} ${chapClean}`,
      sourceType: 'tanakh',
      bookName,
      chapterOrDaf: chapter,
      subSection: verse ?? undefined,
      confidence: verse ? 0.95 : 0.72,
      isIncomplete: !verse,
      isAmbiguous: !verse,
      ambiguityReason: !verse ? 'חסר מספר פסוק' : undefined,
    };
  }
  return null;
}

const DEFAULT_RULES: ReferenceDetectorRule[] = [
  { id: 'shulchan-aruch', sourceType: 'shulchan_aruch', detect: detectShulchanAruch },
  { id: 'rambam', sourceType: 'rambam', detect: detectRambam },
  { id: 'mishnah', sourceType: 'mishnah', detect: detectMishnah },
  { id: 'talmud', sourceType: 'talmud', detect: detectTalmud },
  { id: 'tanakh', sourceType: 'tanakh', detect: detectTanakh },
];

const customRules: ReferenceDetectorRule[] = [];

/** Registers an additional custom reference detection rule (checked before built-in rules). */
export function registerReferenceRule(rule: ReferenceDetectorRule): void {
  const existingIdx = customRules.findIndex((r) => r.id === rule.id);
  if (existingIdx >= 0) {
    customRules[existingIdx] = rule;
  } else {
    customRules.push(rule);
  }
}

/**
 * Analyzes selected text and returns structured Torah reference candidates
 * ordered by confidence descending. Returns `[]` for ordinary prose.
 */
export function detectTorahReferences(selectedText: string): DetectedReferenceCandidate[] {
  if (!selectedText || !selectedText.trim()) return [];
  const trimmed = stripOuterDelimiters(selectedText);
  if (trimmed.length < 2 || trimmed.length > 120) return [];

  // Reject prose sentences with too many words
  const wordCount = trimmed.split(/\s+/).length;
  if (wordCount > 10) return [];

  const candidates: DetectedReferenceCandidate[] = [];
  const rules = [...customRules, ...DEFAULT_RULES];

  for (const rule of rules) {
    const hit = rule.detect(trimmed, selectedText);
    if (hit) {
      candidates.push(hit);
    }
  }

  candidates.sort((a, b) => b.confidence - a.confidence);
  return candidates;
}

/**
 * Convenience helper returning the top detected candidate, if any.
 */
export function detectPrimaryTorahReference(selectedText: string): DetectedReferenceCandidate | null {
  const all = detectTorahReferences(selectedText);
  return all.length > 0 ? all[0] : null;
}
