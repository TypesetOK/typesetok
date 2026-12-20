export type CommunityItemKind = 'template' | 'grep' | 'plugin';

export interface CommunityCatalogItem {
  id: string;
  kind: CommunityItemKind;
  title: string;
  titleEn: string;
  author: string;
  authorEn: string;
  version: string;
  description: string;
  descriptionEn: string;
  tags: string[];
  tagsEn: string[];
  payload: Record<string, unknown>;
}

export function getCommunityItemTitle(item: CommunityCatalogItem, lang: 'he' | 'en'): string {
  return lang === 'en' ? item.titleEn || item.title : item.title;
}

export function getCommunityItemAuthor(item: CommunityCatalogItem, lang: 'he' | 'en'): string {
  return lang === 'en' ? item.authorEn || item.author : item.author;
}

export function getCommunityItemDescription(item: CommunityCatalogItem, lang: 'he' | 'en'): string {
  return lang === 'en' ? item.descriptionEn || item.description : item.description;
}

export function getCommunityItemTags(item: CommunityCatalogItem, lang: 'he' | 'en'): string[] {
  return lang === 'en' ? (item.tagsEn?.length ? item.tagsEn : item.tags) : item.tags;
}

const INSTALLED_STORAGE_KEY = 'tok.communityInstalledIds';

export function getInstalledCommunityIds(): Set<string> {
  try {
    const raw = localStorage.getItem(INSTALLED_STORAGE_KEY);
    if (!raw) return new Set();
    const arr = JSON.parse(raw);
    return Array.isArray(arr) ? new Set(arr.map(String)) : new Set();
  } catch {
    return new Set();
  }
}

export function markCommunityItemInstalled(id: string): void {
  const set = getInstalledCommunityIds();
  set.add(id);
  try {
    localStorage.setItem(INSTALLED_STORAGE_KEY, JSON.stringify([...set]));
  } catch {
    // ignore storage errors
  }
}

export const COMMUNITY_CATALOG: CommunityCatalogItem[] = [
  {
    id: 'tpl-halacha-classic',
    kind: 'template',
    title: 'ספר הלכה קלאסי (דו-טורי + הערות שוליים)',
    titleEn: 'Classic Halacha Book (2-Column + Footnotes)',
    author: 'קהילת TypesetOK',
    authorEn: 'TypesetOK Community',
    version: '1.2.0',
    description: 'פריסת 17×24 ס"מ, טקסט ראשי ב-Frank Ruhl Libre 11.5pt, כותרות סימנים ממורכזות והערות שוליים רציפות.',
    descriptionEn: '17x24 cm layout, Frank Ruhl Libre 11.5pt body text, centered chapter headings, and continuous footnotes.',
    tags: ['הלכה', 'דו-טורי', 'ספר קודש'],
    tagsEn: ['halacha', 'two-column', 'sacred'],
    payload: {
      pageWidthMm: 170,
      pageHeightMm: 240,
      marginTopMm: 22,
      marginBottomMm: 22,
      marginInsideMm: 24,
      marginOutsideMm: 18,
      columns: 2,
      fontSizePt: 11.5,
      lineHeightPt: 15.5,
    },
  },
  {
    id: 'tpl-shut-responsa',
    kind: 'template',
    title: 'שו"ת ותשובות (טור אחד מרווח)',
    titleEn: 'Responsa (Spacious Single Column)',
    author: 'מכון עימוד תורני',
    authorEn: 'Torah Typesetting Institute',
    version: '1.1.0',
    description: 'מתאים לספרי שו"ת: כותרות שאלה מודגשות, פתיחת פסקה בהזחה, וכותרות רצות עם טווח סימנים.',
    descriptionEn: 'Tailored for responsa volumes: bold question headings, indented paragraph openings, and running headers with section ranges.',
    tags: ['שו"ת', 'טור אחד', 'כותרות רצות'],
    tagsEn: ['responsa', 'single-column', 'running-headers'],
    payload: {
      pageWidthMm: 170,
      pageHeightMm: 240,
      marginTopMm: 24,
      marginBottomMm: 24,
      marginInsideMm: 25,
      marginOutsideMm: 20,
      columns: 1,
      fontSizePt: 12,
      lineHeightPt: 17,
    },
  },
  {
    id: 'tpl-kuntres-a5',
    kind: 'template',
    title: 'קונטרס ומאמרים (פורמט A5)',
    titleEn: 'Booklet & Essays (A5 Format)',
    author: 'קהילת TypesetOK',
    authorEn: 'TypesetOK Community',
    version: '1.0.0',
    description: 'חוברת A5 נקייה לשיעורים ומאמרים קצרים, עם שוליים מאוזנים וגופן קריא.',
    descriptionEn: 'Clean A5 booklet for lectures and short essays, with balanced margins and legible type.',
    tags: ['קונטרס', 'A5', 'חוברת'],
    tagsEn: ['booklet', 'A5', 'essays'],
    payload: {
      pageWidthMm: 148,
      pageHeightMm: 210,
      marginTopMm: 18,
      marginBottomMm: 18,
      marginInsideMm: 20,
      marginOutsideMm: 16,
      columns: 1,
      fontSizePt: 11,
      lineHeightPt: 15,
    },
  },
  {
    id: 'grep-dibur-hamatchil',
    kind: 'grep',
    title: 'הדגשת דיבור המתחיל (ד"ה)',
    titleEn: 'Bold Dibur HaMatchil Opening',
    author: 'קהילת TypesetOK',
    authorEn: 'TypesetOK Community',
    version: '1.0.0',
    description: 'מאתר את המילים הפותחות בפסקת פירוש עד נקודה או מקף ומחיל עליהן הדגשה (Bold).',
    descriptionEn: 'Matches opening words of a commentary paragraph up to a period or dash and applies Bold.',
    tags: ['GREP', 'דיבור המתחיל', 'פירושים'],
    tagsEn: ['GREP', 'dibur hamatchil', 'commentary'],
    payload: {
      pattern: '^[^.\\-–:]{2,40}[.\\-–:]',
      bold: true,
    },
  },
  {
    id: 'grep-parens-scale',
    kind: 'grep',
    title: 'הקטנת טקסט בתוך סוגריים (85%)',
    titleEn: 'Scale Parenthetical Text (85%)',
    author: 'קהילת TypesetOK',
    authorEn: 'TypesetOK Community',
    version: '1.0.0',
    description: 'מקטין מראי מקומות והערות בתוך סוגריים עגולים לגודל 85% מגופן הגוף.',
    descriptionEn: 'Scales citations and notes inside parentheses to 85% of the body font size.',
    tags: ['GREP', 'סוגריים', 'מראי מקומות'],
    tagsEn: ['GREP', 'parentheses', 'citations'],
    payload: {
      pattern: '\\([^\\)]{2,80}\\)',
      scaleFactor: 0.85,
    },
  },
  {
    id: 'grep-seif-katan',
    kind: 'grep',
    title: 'עיצוב סעיפים קטנים [א], (א)',
    titleEn: 'Style Sub-section Markers [a], (a)',
    author: 'מכון עימוד תורני',
    authorEn: 'Torah Typesetting Institute',
    version: '1.0.0',
    description: 'מדגיש אותיות סעיף קטן בסוגריים מרובעים או עגולים בתחילת שורה.',
    descriptionEn: 'Highlights Hebrew sub-section markers in square or round brackets at the start of a line.',
    tags: ['GREP', 'סעיף קטן', 'משנה ברורה'],
    tagsEn: ['GREP', 'sub-section', 'mishnah berurah'],
    payload: {
      pattern: '^[\\[\\(][א-ת]{1,3}[\\]\\)]',
      bold: true,
    },
  },
  {
    id: 'plugin-gematria-headings',
    kind: 'plugin',
    title: 'מחולל מספור גימטריא לכותרות',
    titleEn: 'Gematria Heading Numbering Generator',
    author: 'TypesetOK Labs',
    authorEn: 'TypesetOK Labs',
    version: '1.3.0',
    description: 'מוסיף תמיכה אוטומטית במספור סימנים ופרקים בגימטריא תקנית (ט"ו, ט"ז, גרשיים).',
    descriptionEn: 'Adds automatic section and chapter numbering in standard Hebrew gematria.',
    tags: ['תוסף', 'גימטריא', 'כותרות'],
    tagsEn: ['plugin', 'gematria', 'headings'],
    payload: {
      pluginId: 'gematria-headings',
    },
  },
  {
    id: 'plugin-colophon-builder',
    kind: 'plugin',
    title: 'בונה עמוד קולופון וזכויות יוצרים',
    titleEn: 'Colophon & Copyright Page Builder',
    author: 'TypesetOK Labs',
    authorEn: 'TypesetOK Labs',
    version: '1.0.0',
    description: 'מוסיף עמוד זכויות יוצרים, מהדורה, תאריך עברי ופרטי דפוס מובנים.',
    descriptionEn: 'Generates a structured copyright, edition, Hebrew date, and print colophon page.',
    tags: ['תוסף', 'קולופון', 'שער'],
    tagsEn: ['plugin', 'colophon', 'title page'],
    payload: {
      pluginId: 'colophon-builder',
    },
  },
];
