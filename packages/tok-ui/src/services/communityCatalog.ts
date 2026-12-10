export type CommunityItemKind = 'template' | 'grep' | 'plugin';

export interface CommunityCatalogItem {
  id: string;
  kind: CommunityItemKind;
  title: string;
  author: string;
  version: string;
  description: string;
  tags: string[];
  payload: Record<string, unknown>;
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
    author: 'קהילת TypesetOK',
    version: '1.2.0',
    description: 'פריסת 17×24 ס"מ, טקסט ראשי ב-Frank Ruhl Libre 11.5pt, כותרות סימנים ממורכזות והערות שוליים רציפות.',
    tags: ['הלכה', 'דו-טורי', 'ספר קודש'],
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
    author: 'מכון עימוד תורני',
    version: '1.1.0',
    description: 'מתאים לספרי שו"ת: כותרות שאלה מודגשות, פתיחת פסקה בהזחה, וכותרות רצות עם טווח סימנים.',
    tags: ['שו"ת', 'טור אחד', 'כותרות רצות'],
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
    author: 'קהילת TypesetOK',
    version: '1.0.0',
    description: 'חוברת A5 נקייה לשיעורים ומאמרים קצרים, עם שוליים מאוזנים וגופן קריא.',
    tags: ['קונטרס', 'A5', 'חוברת'],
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
    author: 'קהילת TypesetOK',
    version: '1.0.0',
    description: 'מאתר את המילים הפותחות בפסקת פירוש עד נקודה או מקף ומחיל עליהן הדגשה (Bold).',
    tags: ['GREP', 'דיבור המתחיל', 'פירושים'],
    payload: {
      pattern: '^[^.\\-–:]{2,40}[.\\-–:]',
      bold: true,
    },
  },
  {
    id: 'grep-parens-scale',
    kind: 'grep',
    title: 'הקטנת טקסט בתוך סוגריים (85%)',
    author: 'קהילת TypesetOK',
    version: '1.0.0',
    description: 'מקטין מראי מקומות והערות בתוך סוגריים עגולים לגודל 85% מגופן הגוף.',
    tags: ['GREP', 'סוגריים', 'מראי מקומות'],
    payload: {
      pattern: '\\([^\\)]{2,80}\\)',
      scaleFactor: 0.85,
    },
  },
  {
    id: 'grep-seif-katan',
    kind: 'grep',
    title: 'עיצוב סעיפים קטנים [א], (א)',
    author: 'מכון עימוד תורני',
    version: '1.0.0',
    description: 'מדגיש אותיות סעיף קטן בסוגריים מרובעים או עגולים בתחילת שורה.',
    tags: ['GREP', 'סעיף קטן', 'משנה ברורה'],
    payload: {
      pattern: '^[\\[\\(][א-ת]{1,3}[\\]\\)]',
      bold: true,
    },
  },
  {
    id: 'plugin-gematria-headings',
    kind: 'plugin',
    title: 'מחולל מספור גימטריא לכותרות',
    author: 'TypesetOK Labs',
    version: '1.3.0',
    description: 'מוסיף תמיכה אוטומטית במספור סימנים ופרקים בגימטריא תקנית (ט"ו, ט"ז, גרשיים).',
    tags: ['תוסף', 'גימטריא', 'כותרות'],
    payload: {
      pluginId: 'gematria-headings',
    },
  },
  {
    id: 'plugin-colophon-builder',
    kind: 'plugin',
    title: 'בונה עמוד קולופון וזכויות יוצרים',
    author: 'TypesetOK Labs',
    version: '1.0.0',
    description: 'מוסיף עמוד זכויות יוצרים, מהדורה, תאריך עברי ופרטי דפוס מובנים.',
    tags: ['תוסף', 'קולופון', 'שער'],
    payload: {
      pluginId: 'colophon-builder',
    },
  },
];
