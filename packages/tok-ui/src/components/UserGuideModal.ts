import { i18n } from '../i18n';
import { el, icon, iconButton, button } from '../ui';
import { ModalController } from './ModalController';
import { IconName } from '../icons';

export interface UserGuideModalCallbacks {
  onClose: () => void;
}

interface ShortcutEntry {
  keys: string;
  label: string;
}

interface GuideBlock {
  title?: string;
  body: string;
  steps?: string[];
  items?: string[];
  shortcuts?: ShortcutEntry[];
  /** Friendly highlighted hint shown under the block. */
  tip?: string;
}

interface GuideSection {
  id: string;
  titleHe: string;
  titleEn: string;
  subtitleHe: string;
  subtitleEn: string;
  icon: IconName;
  contentHe: GuideBlock[];
  contentEn: GuideBlock[];
}

const GUIDE_SECTIONS: GuideSection[] = [
  {
    id: 'start',
    titleHe: 'התחלה מהירה',
    titleEn: 'Quick Start',
    subtitleHe: 'מטקסט גולמי לספר עברי מעוצב ומוכן לדפוס בארבעה צעדים',
    subtitleEn: 'From raw text to a print-ready Hebrew book in four steps',
    icon: 'brand',
    contentHe: [
      {
        title: 'ברוכים הבאים ל-TypesetOK',
        body: 'TypesetOK (TOK) היא מערכת עימוד שולחנית מקצועית לטקסט עברי, לספרי קודש ולספרי עיון. אתם כותבים או מייבאים את הטקסט, בוחרים סגנון עימוד, ומנוע העימוד של התוכנה מסדר את הדפים בזמן אמת: שורות מיושרות ומאוזנות, ניקוד וטעמים במקומם המדויק, ומספור עמודים באותיות עבריות.'
      },
      {
        title: 'ארבעה צעדים ראשונים',
        body: 'זהו המסלול המהיר מטקסט גולמי לספר מוכן לדפוס:',
        steps: [
          'במסך הבית לחצו על הכפתור "יצירת ספר חדש / בחירת ספר קיים", או גררו ישירות לחלון קובץ פרויקט (‎.tok‎) או קובצי Word וטקסט.',
          'באשף הספר החדש בחרו שם ספר, מחבר, סגנון עימוד (ספר עיון, שו״ת, פירוש דו-טורי, קונטרס, דף גמרא, מקראות גדולות, ספר רציף, ספר עם הערות או עלון) וגודל עמוד.',
          'המשיכו באשף "צעד אחר צעד" בצד המסך (8 שלבים פשוטים מעיצוב הדף ועד תוכן העניינים), או עברו ללשונית "הגדרות" לשליטה מלאה ומפורטת.',
          'לחצו על כפתור בדיקת הדפוס בסרגל התחתון (למשל "מוכן להדפסה"), צפו בתצוגה המקדימה וייצאו ל-PDF לדפוס (Ctrl+E).'
        ],
        tip: 'לא צריך לזכור אף תפריט בעל פה: לחיצה על Ctrl+K פותחת את חיפוש הפקודות המהיר ומאפשרת להגיע לכל פעולה בעברית או באנגלית.'
      }
    ],
    contentEn: [
      {
        title: 'Welcome to TypesetOK',
        body: 'TypesetOK (TOK) is a professional desktop typesetting system for Hebrew, sacred texts, and scholarly books. Write or import your text, pick a layout style, and the layout engine arranges pages in real time with balanced justified lines, accurate vowel and cantillation placement, and Hebrew letter page numbering.'
      },
      {
        title: 'Your first four steps',
        body: 'This is the fast path from raw text to a print-ready book:',
        steps: [
          'On the home screen click "New book / Choose existing book", or drag a project file (.tok) or Word/text files straight onto the window.',
          'In the New Book wizard choose a title, author, layout style (study book, responsa, two-column commentary, booklet, Talmud page, Mikraot Gedolot, continuous book, book with notes, or bulletin), and page size.',
          'Follow the guided 8-step panel on the side (from layout design to table of contents), or switch to the "Settings" tab for full manual control.',
          'Click the print-check badge in the bottom bar (for example "Ready for print"), preview the result, and export a print-ready PDF (Ctrl+E).'
        ],
        tip: 'You never have to memorize menus: press Ctrl+K to open command search and jump to any action by name.'
      }
    ]
  },
  {
    id: 'documents',
    titleHe: 'מדף הספרים, פתיחה וייבוא',
    titleEn: 'Book Shelf, Opening & Import',
    subtitleHe: 'אשף הספר החדש, כריכות ספרים אחרונים, ייבוא מרובה וגרירת קבצים',
    subtitleEn: 'New Book wizard, recent book covers, batch import, and drag-and-drop',
    icon: 'folder',
    contentHe: [
      {
        title: 'מסך הבית ומדף הספרים האחרונים',
        body: 'מסך הבית מציג כפתור ראשי אחד ("יצירת ספר חדש / בחירת ספר קיים") שפותח את אשף הספר החדש, ומאפשר לכתוב או להדביק טקסט, לייבא קובצי Word וטקסט, או לפתוח קובץ ספר קיים (‎.tok‎). מתחתיו מופיע מדף הספרים האחרונים ככריכות ספרים עם חיפוש מהיר לפי שם הספר או המחבר.',
        items: [
          'פתיחת ספר קיים מהמחשב: לחצו על "פתיחת ספר קיים…" בתחתית אשף הספר החדש, לחצו על אזור הגרירה במדף, גררו קובץ ‎.tok‎ למסך הבית, או לחצו Ctrl+O.',
          'שינוי שם והסרה מהמדף: העבירו עכבר מעל כריכת ספר כדי לשנות את שמו או להסיר אותו מהמדף (הקובץ עצמו נשאר שמור במחשב).',
          'חזרה למסך הבית: לחצו על שם התוכנה TypesetOK בפינת סרגל הכותרת העליון, או הקישו Ctrl+Shift+P.',
          'הגדרות, אודות ומדריך: בתחתית מסך הבית תמצאו גישה מהירה למדריך למשתמש, לגרסה המותקנת, להגדרות ולאודות — לצד השעה והתאריך העברי.'
        ]
      },
      {
        title: 'ייבוא מסמך וזיהוי מבנה אוטומטי',
        body: 'לחצו Ctrl+I (או Ctrl+Shift+I מתוך תיבות טקסט) לייבוא קובצי Word (‎.docx‎), Markdown (‎.md‎), טקסט (‎.txt‎) או קובצי "תג" (‎.tag‎). התוכנה מנתחת את מבנה המסמך, שומרת כותרות, הערות שוליים, הדגשות וטבלאות, ומציגה דו"ח קצר של כל מה שזוהה.',
        tip: 'כדי להחליף סגנון עימוד למסמך שכבר פתוח מבלי לאבד עריכות, הפעילו "החלפת תבנית" מחיפוש הפקודות (Ctrl+K).'
      },
      {
        title: 'ייבוא מרובה וגרירת תיקיות',
        body: 'עובדים על ספר שמחולק לעשרות קבצים או פרקים? פתחו מתפריט "קובץ" את "ייבוא מרובה / תיקייה" או גררו מספר קבצים ישירות לחלון:',
        items: [
          'סידור חכם: מיון אוטומטי לפי סדר טבעי, גימטריה (א׳, ב׳, ג׳...), נתיב, תאריך, או הדבקת רשימת סדר מותאמת.',
          'איחוד רציף או חלוקה למקטעים: חיבור כל הקבצים לספר אחד מסודר עם אפשרות להפוך שמות קבצים לכותרות פרקים.',
          'שמירה ושינוי שם: Ctrl+S שומר, Ctrl+Shift+S שומר עותק בשם חדש, F2 (או לחיצה כפולה על שם הספר בסרגל העליון) משנה את שם המסמך.'
        ]
      }
    ],
    contentEn: [
      {
        title: 'Home screen & recent book shelf',
        body: 'The home screen features one main button ("New book / Choose existing book") that opens the New Book wizard, where you can paste text, import Word/text files, or open an existing .tok book. Below it, recent books appear as illustrated covers with instant search by title or author.',
        items: [
          'Open an existing project: click "Open existing book…" at the bottom of the wizard, click the shelf drop zone, drag a .tok file onto the home screen, or press Ctrl+O.',
          'Rename or remove from shelf: hover over a book cover to rename it or remove it from the shelf (the file on disk is never deleted).',
          'Return to the home screen: click the TypesetOK name in the top window title bar, or press Ctrl+Shift+P.',
          'Guide, Settings & About: the home footer gives quick access to the User Guide, current version, Settings, and About, alongside the clock and Hebrew date.'
        ]
      },
      {
        title: 'Document import & automatic structure detection',
        body: 'Press Ctrl+I (or Ctrl+Shift+I while typing inside text fields) to import Word (.docx), Markdown (.md), plain text (.txt), or legacy Tag (.tag) files. The importer detects structure, preserves headings, footnotes, formatting, and tables, and displays a concise summary report.',
        tip: 'To change the layout of an already open document without losing edits, run "Change template" from command search (Ctrl+K).'
      },
      {
        title: 'Batch import & folder drag-and-drop',
        body: 'Working on a book split across dozens of chapter files? Open "Batch / Folder Import" from the File menu or drag multiple files straight into the window:',
        items: [
          'Smart ordering: sort automatically by natural order, Hebrew gematria, folder path, modified date, or a pasted custom order list.',
          'Continuous merge or chapter sections: combine every file into one ordered book and optionally turn filenames into chapter headings.',
          'Saving & renaming: Ctrl+S saves, Ctrl+Shift+S saves a copy, and F2 (or double-clicking the title in the top bar) renames the book.'
        ]
      }
    ]
  },
  {
    id: 'layouts',
    titleHe: 'סגנונות עימוד ותבניות',
    titleEn: 'Layout Styles & Templates',
    subtitleHe: 'תבניות ספרים קלאסיות, גדלי דף מובנים ותבניות אישיות',
    subtitleEn: 'Classic book templates, built-in page sizes, and custom templates',
    icon: 'templateBook',
    contentHe: [
      {
        title: 'סגנונות עימוד ותבניות ליבה',
        body: 'באשף הספר החדש תוכלו לבחור נקודת התחלה מוכנה, ובכל שלב להתאים שוליים, טורים, גופן וסגנונות:',
        items: [
          'סגנונות ספר מוכנים: ספר עיון, שו״ת (כותרות לימין ואות פתיחה), פירוש דו-טורי עם קו מפריד, וקונטרס קומפקטי.',
          'דף גמרא (צורת הדף): טקסט מרכזי רחב, רש״י בטור הפנימי ותוספות בטור החיצוני — עם סנכרון גובה משותף.',
          'מקראות גדולות: פסוקי המקרא מנוקדים עם טעמים בראש הדף, ותרגום ומפרשים מסודרים תחתיהם.',
          'ספר רציף, ספר עם הערות ועלון: מטור יחיד נקי ועד מבנה דו-טורי עם הערות שוליים מסונכרנות.',
          'גדלי עמוד: בחירה מהירה בין ‎17×24‎, ‎15×21‎, ‎12×17‎, ‎A5‎, ‎B5‎, ‎A4‎ או גודל מותאם אישית במילימטרים.'
        ],
        tip: 'התצוגה המקדימה באשף מתעדכנת מיד עם כל בחירה, כולל דף שער ועמוד ראשון בקנה מידה אמיתי.'
      },
      {
        title: 'דפי אב ותבניות מותאמות אישית',
        body: 'בניתם הגדרת שוליים, כותרות רצות, טורים וסגנונות לסדרת ספרים? תוכלו לנהל דפי אב מתוך תפריט "קובץ > מבנה ספר ושערים", ולשמור את העיצוב כתבנית אישית לשימוש חוזר בספרים הבאים.'
      }
    ],
    contentEn: [
      {
        title: 'Book styles & core layouts',
        body: 'Choose a ready-made starting point in the New Book wizard, and adjust margins, columns, fonts, and styles anytime:',
        items: [
          'Preset book styles: Study book, Responsa (start-aligned headings and drop caps), Two-column commentary with divider rule, and compact Booklet.',
          'Talmud page (Tzurat HaDaf): central Gemara column flanked by inner Rashi and outer Tosafot with synchronized height balancing.',
          'Mikraot Gedolot: pointed biblical text with cantillation at the top, with translation and commentaries below.',
          'Continuous book, Book with notes, and Bulletin: from a single balanced column to two-column layouts with synced footnotes.',
          'Page sizes: pick 17x24, 15x21, 12x17, A5, B5, A4, or enter a custom size in millimeters.'
        ],
        tip: 'The live preview inside the wizard updates immediately, showing a to-scale title page and opening text page.'
      },
      {
        title: 'Master pages & custom templates',
        body: 'Building a recurring book series? Manage master pages under "File > Book Structure", and save your layout setup as a custom template to reuse across future books.'
      }
    ]
  },
  {
    id: 'workspace',
    titleHe: 'סביבת העבודה וצעד אחר צעד',
    titleEn: 'Workspace & Step-by-Step Mode',
    subtitleHe: 'מצבי כתיבה ועימוד, אשף 8 השלבים, סרגל כלים תחתון וזום',
    subtitleEn: 'Writing & typesetting modes, 8-step guide, bottom status bar, and zoom',
    icon: 'canvas',
    contentHe: [
      {
        title: 'מצבי עבודה ותצוגה',
        body: 'בסרגל הפעולות העליון תוכלו לעבור בלחיצה בין "כתיבה", "עימוד" ו"מפוצל" (מקש F6 מחליף מצב במהירות):',
        items: [
          'עימוד (Ctrl+1): תצוגת דפוס מדויקת של העמודים והכפולות כולל עריכה ישירה בתוך המסגרות.',
          'מפוצל (Ctrl+2): עורך הטקסט מצד אחד והדפים המעומדים מצד שני, עם מחיצה מתכווננת ועדכון חי.',
          'כתיבה (Ctrl+3): מרחב כתיבה נקי ומרוכז להקלדה רציפה.'
        ],
        tip: 'מעבר לכך, בפינת הסרגל העליון מופיע כפתור ישיר לייצוא PDF לדפוס, ותפריט "קובץ" מאורגן בתתי-תפריטים ברורים: עיבוד ותיקון טקסט, מבנה ספר ושערים וכלים מתקדמים.'
      },
      {
        title: 'הלוח הצדדי: "צעד אחר צעד" או "הגדרות"',
        body: 'בראש הלוח הצדדי יש מתג לשני מצבי עבודה:',
        items: [
          'צעד אחר צעד: מסלול מובנה של 8 שלבים עם מד התקדמות וסימון השלמה — 1. עיצוב, 2. עמוד, 3. כותרת עליונה, 4. פסקאות, 5. סגנונות, 6. הערות, 7. שער, 8. תוכן.',
          'הגדרות (מפקח מלא): גישה לעמודים, תזרימים, סגנונות, שכבות, יישור מסגרות וכל ההגדרות המתקדמות של הדף.'
        ]
      },
      {
        title: 'סרגל המצב התחתון ותקריב (זום)',
        body: 'בסרגל התחתון מרוכזים: לחצן עמוד נוכחי, ספירת מילים (פותח סטטיסטיקה מפורטת), תזרים פעיל, סטטוס סנכרון העימוד, סטטוס אוצריא, החלפת יחידות (מ״מ / pt), תג בדיקת הדפוס ("מוכן להדפסה"), וכן כפתורי "מה חדש", "הגדרות" ו"אודות".',
        tip: 'שלטו בגודל התצוגה דרך בועת הזום הצפה בתחתית העמוד, בצביטה בשתי אצבעות במסך/משטח מגע, או במקשים Ctrl++ / Ctrl+- / Ctrl+0.'
      }
    ],
    contentEn: [
      {
        title: 'Workspace modes & views',
        body: 'Use the top toolbar switcher to jump between "Writing", "Typesetting", and "Split" (press F6 to toggle quickly):',
        items: [
          'Typesetting (Ctrl+1): true print spread view (recto/verso) with direct inline frame editing.',
          'Split (Ctrl+2): story editor beside the live typeset pages, separated by a resizable divider.',
          'Writing (Ctrl+3): a clean, distraction-free editor for continuous drafting.'
        ],
        tip: 'The top toolbar also features a direct "Export PDF" button, and the File menu is organized into clear submenus: Text & Proofing, Book Structure, and Advanced Tools.'
      },
      {
        title: 'Side panel: Step-by-Step or Settings',
        body: 'At the top of the side panel you can toggle between two modes:',
        items: [
          'Step-by-Step: a guided 8-step checklist with a progress bar — 1. Design, 2. Page, 3. Running Header, 4. Paragraphs, 5. Styles, 6. Notes, 7. Title Page, 8. Contents.',
          'Settings (Full Inspector): full access to pages, flows, styles, layers, frame alignment, and detailed typography controls.'
        ]
      },
      {
        title: 'Bottom status bar & zoom',
        body: 'The bottom bar gathers the current page button, word count (opens full statistics), active flow, layout sync indicator, Otzaria status, unit toggle (mm / pt), the print-check badge ("Ready for print"), plus the "What\u2019s New", "Settings", and "About" buttons.',
        tip: 'Adjust zoom using the floating zoom pill below the page, two-finger pinch on a touchpad, or Ctrl++ / Ctrl+- / Ctrl+0.'
      }
    ]
  },
  {
    id: 'editing',
    titleHe: 'כתיבה, ניקוי, נקדן ועיטורים',
    titleEn: 'Editing, Cleanup, Nakdan & Ornaments',
    subtitleHe: 'עריכה חכמה לעברית, אשף ניקוי, ניקוד, טבלאות, תמונות וסטטיסטיקה',
    subtitleEn: 'Hebrew-aware editing, cleanup wizard, Nakdan, tables, images, and statistics',
    icon: 'edit',
    contentHe: [
      {
        title: 'עריכה, היסטוריה וחיפוש חכם',
        body: 'הקלידו בעורך הטקסט או בלחיצה כפולה ישירות על מסגרת בדף. כל שינוי נרשם בהיסטוריה (Ctrl+Z לביטול, Ctrl+Y לביצוע חוזר). בחיפוש והחלפה (Ctrl+F / Ctrl+H) ניתן לחפש מילה ללא ניקוד ולמצוא גם מופעים מנוקדים, ולהוסיף מעבר עמוד עם Ctrl+Enter.'
      },
      {
        title: 'אשף ניקוי והכשרת טקסט (Ctrl+Shift+C)',
        body: 'מנקה ומאחד אוטומטית טקסט שהגיע מ-Word או מהרשת ומציג מראש את מספר התיקונים:',
        items: [
          'מחיקת רווחים כפולים ורווחים לפני סימני פיסוק, והוספת רווח חסר אחריהם.',
          'המרת מירכאות לטיניות לגרש וגרשיים עבריים תקניים (כגון רמב״ם, עמ׳).',
          'איחוד פסקאות ריקות מיותרות.',
          'הדגשת "דיבור המתחיל" אוטומטית תוך שמירה על סימונים ידניים.'
        ]
      },
      {
        title: 'נקדן, סגנונות תו, טבלאות, תמונות ועיטורים',
        body: 'כל עזרי העריכה והעימוד זמינים מסרגל העורך ומתפריט "קובץ":',
        items: [
          'נקדן מובנה: הוספת ניקוד חכם לטקסט עברי ישירות בתוך התוכנה.',
          'סגנונות תו: עיצוב והחלה אחידה של סגנונות להדגשות, הפניות ומילות מפתח.',
          'עורך טבלאות ומאפייני תמונה: עריכת טבלאות, מסגרות, כיתובים, מיקום ואיכות הדפסה של תמונות.',
          'בורר עיטורים וגליפים: הוספת קישוטי שער, כוכביות הפרדה, תווי ניקוד וטעמים.',
          'סטטיסטיקת טקסט: לחיצה על ספירת המילים בסרגל התחתון מציגה פירוט מלא לפי תזרים.'
        ]
      }
    ],
    contentEn: [
      {
        title: 'Editing, history & Hebrew-aware find',
        body: 'Type in the story editor or double-click inside any page frame. Every edit is tracked (Ctrl+Z undo, Ctrl+Y redo). Find and Replace (Ctrl+F / Ctrl+H) matches vocalized Hebrew words even when searching without vowel points, and Ctrl+Enter inserts a page break.'
      },
      {
        title: 'Text Cleanup wizard (Ctrl+Shift+C)',
        body: 'Automatically cleans imported Word or web text and previews the exact fix count before applying:',
        items: [
          'Remove double spaces and spaces before punctuation, and insert missing spaces after punctuation.',
          'Convert straight quotes to proper Hebrew geresh and gershayim.',
          'Collapse repeated empty paragraphs.',
          'Highlight opening "Dibur Hamatchil" phrases while preserving manual marks.'
        ]
      },
      {
        title: 'Nakdan, character styles, tables, images & ornaments',
        body: 'Additional publishing helpers live in the editor toolbar and File menu:',
        items: [
          'Built-in Nakdan: add smart Hebrew vowel points directly inside the app.',
          'Character styles: keep emphasis, citations, and inline labels consistent across the book.',
          'Table editor & image properties: edit tables, borders, captions, placement, and print resolution.',
          'Ornaments & glyph palette: insert classic dividers, fleurons, niqqud, and cantillation marks.',
          'Text statistics: click the word counter in the bottom bar for a full per-flow breakdown.'
        ]
      }
    ]
  },
  {
    id: 'ai-otzaria',
    titleHe: 'עוזר AI, תרגום ואוצריא',
    titleEn: 'AI Assistant, Translation & Otzaria',
    subtitleHe: 'פאנל עוזר AI מעוגן, תרגום חיצוני ואימות מקורות מול אוצריא',
    subtitleEn: 'Docked AI assistant panel, external translation, and Otzaria verification',
    icon: 'sparkle',
    contentHe: [
      {
        title: 'עוזר הבינה המלאכותית (Ctrl+Shift+A)',
        body: 'פאנל צדדי ייעודי מאפשר לבקש עריכת לשון, ניסוח, סידור כותרות, סיוע בעיצוב ושינויים מבוקרים במסמך — עם תצוגת שינויים לפני אישור.',
        items: [
          'תמיכה בספקי ענן (Anthropic, Gemini, OpenAI) ובמודלים מקומיים דרך Ollama.',
          'הגנה על שמות קדושים: מנגנון בטיחות מובנה שומר על שלמות שמות קדושים וטקסטים רגישים.',
          'ניהול מפתחות וספק: הגדרה מלאה בלשונית "בינה מלאכותית" שבחלון ההגדרות (Ctrl+,).'
        ]
      },
      {
        title: 'תרגום טקסטים ומסמכים (עברית / אנגלית)',
        body: 'מתוך תפריט "קובץ > עיבוד ותיקון טקסט > תרגום" תוכלו לתרגם פסקאות או מקטעים בין עברית לאנגלית באמצעות שירות התרגום החיצוני שמוגדר בהגדרות.'
      },
      {
        title: 'שילוב ואימות מול אוצריא',
        body: 'אם תוכנת "אוצריא" מותקנת במחשב, התוכנה מזהה אותה אוטומטית ומציגה את סטטוס החיבור בסרגל התחתון:',
        items: [
          'אימות מראי מקומות: פתיחת "אימות מול אוצריא" מתפריט "כלים מתקדמים" להשוואת ציטוטים ומקורות.',
          'לחיצה על סטטוס אוצריא בסרגל התחתון מרעננת את הבדיקה ופותחת את ההגדרות הרלוונטיות.'
        ]
      }
    ],
    contentEn: [
      {
        title: 'AI Editing Assistant (Ctrl+Shift+A)',
        body: 'A docked side panel helps with proofreading, rephrasing, structuring headings, and controlled layout adjustments — always letting you review changes before applying them.',
        items: [
          'Supports cloud providers (Anthropic, Gemini, OpenAI) as well as local models through Ollama.',
          'Sacred text guard: built-in protection keeps divine names and sensitive text intact.',
          'Provider & key setup: configure everything in the "AI" tab inside Settings (Ctrl+,).'
        ]
      },
      {
        title: 'Translation (Hebrew / English)',
        body: 'Open "File > Text & Proofing > Translate" to translate paragraphs or sections between Hebrew and English using the external translation service configured in Settings.'
      },
      {
        title: 'Otzaria integration & verification',
        body: 'When Otzaria is installed on your computer, TypesetOK detects it automatically and shows its connection status in the bottom bar:',
        items: [
          'Source verification: open "Verify with Otzaria" under "Advanced Tools" to match and cross-check citations.',
          'Clicking the Otzaria indicator in the bottom bar refreshes detection and opens Settings.'
        ]
      }
    ]
  },
  {
    id: 'flows',
    titleHe: 'תזרימים, מפרשים והערות',
    titleEn: 'Flows, Commentaries & Notes',
    subtitleHe: 'סנכרון טורים, הערות שוליים, הערות צד, תוכן עניינים ומפתח תורני',
    subtitleEn: 'Multi-flow sync, footnotes, sidenotes, table of contents, and Torah index',
    icon: 'flows',
    contentHe: [
      {
        title: 'עבודה עם מספר תזרימים',
        body: 'תזרים הוא רצף טקסט עצמאי הזורם לאורך הדפים (למשל גמרא, רש״י ותוספות). ניתן לבחור תזרים בלוח הצדדי, בתפריט העורך, או בלחיצה ישירה על הטקסט שלו בדף, וכן להוסיף תזרים מותאם אישית.'
      },
      {
        title: 'הערות שוליים, הערות צד והערות רצות',
        body: 'בנוסף להערות שוליים בתחתית העמוד, התוכנה תומכת בהערות צד ובהערות רצות בתוך השורה, עם מניעת התנגשות אוטומטית בין תיבות טקסט.'
      },
      {
        title: 'תוכן עניינים ומפתח ציטוטים תורני',
        body: 'מתפריט "קובץ > מבנה ספר ושערים" תוכלו לבנות תוכן עניינים מעומד עם מספרי עמודים מתעדכנים אוטומטית, וכן להפיק מפתח ציטוטים תורני (תנ״ך, ש״ס וחיבורים).'
      }
    ],
    contentEn: [
      {
        title: 'Working with multiple flows',
        body: 'A flow is an independent text stream running across pages (such as Gemara, Rashi, and Tosafot). Switch flows from the side panel, the editor menu, or by clicking its text on the page, and add custom flows whenever needed.'
      },
      {
        title: 'Footnotes, sidenotes & run-in notes',
        body: 'Alongside traditional bottom footnotes, TypesetOK supports margin sidenotes and inline run-in notes with automatic collision avoidance between frames.'
      },
      {
        title: 'Automatic TOC & Torah citation index',
        body: 'From "File > Book Structure", generate a typeset Table of Contents with live page numbers and build a canonical Torah citation index (Tanakh, Talmud, and rabbinic works).'
      }
    ]
  },
  {
    id: 'typography-niqqud',
    titleHe: 'טיפוגרפיה עברית וקודש',
    titleEn: 'Hebrew Typography & Sacred Texts',
    subtitleHe: 'הצדקת שורות תלת-דרגתית, ניקוד וטעמים, שמות קדושים וגימטריה',
    subtitleEn: 'Three-tier justification, niqqud & cantillation, divine names, and gematria',
    icon: 'typography',
    contentHe: [
      {
        title: 'הצדקת שורות תלת-דרגתית (אהלתר״ם)',
        body: 'התוכנה מיישרת שורות עבריות בשלושה שלבים מדורגים לאיזון נקי: התאמת רווחים בין מילים, מתיחה עדינה של אותיות מתרחבות (א, ה, ל, ת, ר, ם), וריווח מיקרוסקופי בין אותיות — כך שהטור נראה אחיד וללא רווחים חריגים.',
        tip: 'להצדקת שורות מלאה בקיצור מהיר הקישו Ctrl+Alt+J.'
      },
      {
        title: 'ניקוד, טעמים ונרמול',
        body: 'סימני הניקוד והטעמים ממוקמים לפי נתוני הגופן המדויקים. אם הודבק טקסט עם סדר סימנים משובש, הפעילו מתפריט "עיבוד ותיקון טקסט" או בקיצור Ctrl+Shift+N את "נרמול ניקוד".'
      },
      {
        title: 'שמות קדושים, דפי קודש וגימטריה',
        body: 'כלים ייעודיים לספרי קודש:',
        items: [
          'הגנה על שמות קדושים: מונעת שבירה או פיצול של שמות קדושים בסוף שורה.',
          'ניהול דפי קודש וגניזה: סימון ומעקב אחרי עמודים המכילים שמות קדושים לפני הדפסה.',
          'גימטריה תקנית: מספור עמודים באותיות עבריות (כולל ט״ו וט״ז) עם פקודת "חישוב גימטריה מחדש".'
        ]
      }
    ],
    contentEn: [
      {
        title: 'Three-tier Hebrew justification',
        body: 'Hebrew lines are justified in three balanced stages: word-spacing adjustments, subtle stretching of extendable letters, and fine micro-tracking — producing even columns without wide gaps.',
        tip: 'Press Ctrl+Alt+J to apply full Hebrew justification quickly.'
      },
      {
        title: 'Niqqud, cantillation & normalization',
        body: 'Vowel points and cantillation marks follow each font\u2019s anchor metrics. If pasted text contains misordered combining marks, run "Normalize niqqud" from the Text & Proofing menu or press Ctrl+Shift+N.'
      },
      {
        title: 'Divine names, sacred pages & gematria',
        body: 'Dedicated tools for sacred Hebrew publishing:',
        items: [
          'Shield divine names: prevents sacred names from splitting across line endings.',
          'Sacred pages manager: track pages containing divine names for proper print handling and genizah.',
          'Canonical gematria: Hebrew page numbering (including ט״ו and ט״ז) with "Recalculate gematria".'
        ]
      }
    ]
  },
  {
    id: 'export',
    titleHe: 'בדיקת דפוס וייצוא',
    titleEn: 'Print Check & Export',
    subtitleHe: 'בדיקות לפני הדפסה, תצוגה מקדימה, PDF/X-1a, הטלת חוברות ו-EPUB 3',
    subtitleEn: 'Pre-press check, live preview, PDF/X-1a, booklet imposition, and EPUB 3',
    icon: 'export',
    contentHe: [
      {
        title: 'בדיקת דפוס מובנית',
        body: 'לפני השליחה לדפוס, לחצו על תג בדיקת הדפוס הצבעוני בסרגל התחתון ("מוכן להדפסה" / אזהרות / שגיאות). הבדיקה מציגה דו"ח ברור בעברית עם הפניה ישירה לעמוד הרלוונטי:',
        items: [
          'וידוא הטמעת גופנים וכיסוי תווים מלא.',
          'בדיקת מצב צבע (RGB / CMYK) וכמות הדיו הכוללת.',
          'אימות גבולות חיתוך וגלישה ואיכות תמונות להדפסה.',
          'איתור טקסט שגולש מחוץ למסגרת.'
        ]
      },
      {
        title: 'ייצוא PDF לדפוס והטלת חוברות',
        body: 'לחצו Ctrl+E (או Ctrl+P, או על כפתור "ייצוא לדפוס" בראש המסך) כדי לפתוח את חלון הייצוא. תוכלו לעבור על תצוגה מקדימה מלאה לפני השמירה, לייצא בתקן PDF/X-1a עם גופנים מוטמעים וניהול צבע ICC, ולהפעיל הטלת חוברות דו-עמודית עם פיצוי גלישה לקיפול וכריכה.'
      },
      {
        title: 'ייצוא ספר דיגיטלי (EPUB 3)',
        body: 'בתפריט "קובץ" זמין גם ייצוא בפורמט EPUB 3 לקוראי ספרים אלקטרוניים.'
      }
    ],
    contentEn: [
      {
        title: 'Built-in print check',
        body: 'Before sending a book to press, click the colored print-check badge in the bottom bar ("Ready for print" / warnings / errors) for a plain-language report with direct links to each page:',
        items: [
          'Verify font embedding and complete character coverage.',
          'Check color mode (RGB / CMYK) and overall ink coverage.',
          'Validate trim and bleed bounds alongside image print resolution.',
          'Spot any text overflowing a frame.'
        ]
      },
      {
        title: 'Print PDF export & booklet imposition',
        body: 'Press Ctrl+E (or Ctrl+P, or click the top "Export PDF" button) to open the Export dialog. Inspect a live preview before saving, export to PDF/X-1a with embedded fonts and ICC color conversion, and enable 2-up booklet imposition with creep compensation.'
      },
      {
        title: 'Digital book export (EPUB 3)',
        body: 'The File menu also lets you export your book in EPUB 3 format for e-readers.'
      }
    ]
  },
  {
    id: 'tools-settings',
    titleHe: 'כלים מתקדמים, הגדרות ואבחון',
    titleEn: 'Advanced Tools, Settings & Diagnostics',
    subtitleHe: 'השוואה חזותית, OCR, חנות קהילה, 7 לשוניות הגדרות ודיווח תקלות',
    subtitleEn: 'Visual diff, OCR, community store, 7 settings tabs, and problem reports',
    icon: 'settings',
    contentHe: [
      {
        title: 'כלים מתקדמים בתפריט "קובץ"',
        body: 'תחת תפריט "קובץ > כלים מתקדמים" זמינים עזרים משלימים:',
        items: [
          'השוואה חזותית: צפייה בהבדלי עימוד לפני ואחרי שינוי.',
          'זיהוי טקסט מתמונות (OCR) לא מקוון: הפיכת סריקות ותמונות דפים לטקסט חי לעריכה.',
          'חנות קהילה: עיון והורדה של תבניות ותוספים משותפים.',
          'מה חדש: פירוט ברור של השיפורים בכל גרסה — זמין גם בלחיצה על כפתור "מה חדש" בסרגל התחתון.'
        ]
      },
      {
        title: 'חלון ההגדרות (Ctrl+,)',
        body: 'כל העדפות הסביבה מסודרות בשבע לשוניות ברורות:',
        items: [
          'מראה: ערכות צבע (נייר חם, בהיר, כהה, קלף עברי או לפי המערכת), צבע הדגשה וצפיפות.',
          'גופנים: סריקת גופני המערכת והתקנת קובצי TTF/OTF ישירות מתוך התוכנה.',
          'נגישות: ניגודיות גבוהה, הפחתת אנימציות, הדגשת מיקוד מקלדת והגדלת טקסט ממשק.',
          'בינה מלאכותית: בחירת ספק, מודל והגדרות שירות תרגום חיצוני.',
          'תוספים: הפעלה וניהול של תוספים מאובטחים.',
          'עדכונים: בדיקת עדכונים מקוונת או מכונן USB עם אימות חתימה.',
          'יומן: צפייה ביומן המערכת והעתקתו בעת צורך.'
        ]
      },
      {
        title: 'שחזור מתקלות ודיווח על בעיה',
        body: 'אם התוכנה נסגרה באופן לא צפוי, בהפעלה הבאה תופיע הודעה ברורה המציעה לשחזר או להעתיק יומן אבחון. הודעות שגיאה מוצגות בשפה פשוטה וברורה, וכל חלון "דיווח על תקלה" כולל העתקה מהירה של הפרטים הטכניים בלחיצה אחת.'
      }
    ],
    contentEn: [
      {
        title: 'Advanced tools in the File menu',
        body: 'Under "File > Advanced Tools" you will find extra publishing utilities:',
        items: [
          'Visual diff: inspect layout differences before and after making changes.',
          'Offline OCR: convert scanned page images into editable text.',
          'Community store: browse and install shared templates and extensions.',
          'What\u2019s New: review improvements in every release — also accessible from the "What\u2019s New" button in the bottom bar.'
        ]
      },
      {
        title: 'The Settings window (Ctrl+,)',
        body: 'All workspace preferences are organized into seven tabs:',
        items: [
          'Appearance: themes (Warm Paper, Light, Dark, Parchment, or System), accent color, and UI density.',
          'Fonts: discover system fonts and install TTF/OTF font files directly.',
          'Accessibility: high contrast, reduced motion, stronger focus rings, and UI text scaling.',
          'AI: select your AI provider, model, and external translation service settings.',
          'Plugins: enable and manage sandboxed extensions.',
          'Updates: check for verified online or USB offline updates.',
          'Logs: inspect and copy diagnostic logs when needed.'
        ]
      },
      {
        title: 'Crash recovery & problem reports',
        body: 'If the app ever exits unexpectedly, the next launch shows a clear prompt with quick access to diagnostic details. Error messages are presented in plain language, and the Problem Report dialog lets you copy the full log with one click.'
      }
    ]
  },
  {
    id: 'shortcuts',
    titleHe: 'קיצורי מקשים',
    titleEn: 'Keyboard Shortcuts',
    subtitleHe: 'קיצורים מהירים — עובדים גם כשהמקלדת מכוונת לעברית',
    subtitleEn: 'Fast shortcuts — work seamlessly even on a Hebrew keyboard layout',
    icon: 'keyboard',
    contentHe: [
      {
        title: 'קבצים, מסמכים וייצוא',
        body: 'כל הקיצורים פועלים גם במצב מקלדת עברית:',
        shortcuts: [
          { keys: 'Ctrl+N', label: 'ספר חדש' },
          { keys: 'Ctrl+O', label: 'פתיחת קובץ ספר' },
          { keys: 'Ctrl+I / Ctrl+Shift+I', label: 'ייבוא מסמך' },
          { keys: 'Ctrl+S', label: 'שמירה' },
          { keys: 'Ctrl+Shift+S', label: 'שמירה בשם' },
          { keys: 'F2', label: 'שינוי שם הספר' },
          { keys: 'Ctrl+W', label: 'סגירת המסמך' },
          { keys: 'Ctrl+Shift+P', label: 'מסך הבית ומדף הספרים' },
          { keys: 'Ctrl+E / Ctrl+P', label: 'ייצוא PDF לדפוס' },
          { keys: 'Ctrl+Q', label: 'יציאה מהתוכנה' }
        ]
      },
      {
        title: 'עריכה, כלים וניווט',
        body: 'הפעולות הנפוצות ביותר בעבודה השוטפת:',
        shortcuts: [
          { keys: 'Ctrl+K', label: 'חיפוש פקודות מהיר' },
          { keys: 'F6', label: 'החלפת מצב כתיבה / עימוד' },
          { keys: 'Ctrl+1 / 2 / 3', label: 'עימוד / מפוצל / כתיבה' },
          { keys: 'Ctrl+Z / Ctrl+Y', label: 'ביטול וביצוע חוזר' },
          { keys: 'Ctrl+F / Ctrl+H', label: 'חיפוש והחלפה' },
          { keys: 'Ctrl+Shift+C', label: 'אשף ניקוי הטקסט' },
          { keys: 'Ctrl+Shift+A', label: 'עוזר בינה מלאכותית' },
          { keys: 'Ctrl+Shift+N', label: 'נרמול ניקוד וטעמים' },
          { keys: 'Ctrl+Alt+J', label: 'הצדקה עברית מלאה' },
          { keys: 'Ctrl+Enter', label: 'הוספת מעבר עמוד' },
          { keys: 'Ctrl++ / - / 0', label: 'תקריב, הרחקה והתאמה' },
          { keys: 'Ctrl+,', label: 'פתיחת הגדרות' }
        ],
        tip: 'בתוך המדריך הזה תוכלו לנווט בין הפרקים גם בעזרת חצי למעלה ולמטה ברשימה, או לסגור בלחיצה על Esc.'
      }
    ],
    contentEn: [
      {
        title: 'Files, documents & export',
        body: 'All shortcuts work automatically even when your keyboard is set to Hebrew:',
        shortcuts: [
          { keys: 'Ctrl+N', label: 'New book' },
          { keys: 'Ctrl+O', label: 'Open book file' },
          { keys: 'Ctrl+I / Ctrl+Shift+I', label: 'Import document' },
          { keys: 'Ctrl+S', label: 'Save' },
          { keys: 'Ctrl+Shift+S', label: 'Save as' },
          { keys: 'F2', label: 'Rename book' },
          { keys: 'Ctrl+W', label: 'Close document' },
          { keys: 'Ctrl+Shift+P', label: 'Home screen & book shelf' },
          { keys: 'Ctrl+E / Ctrl+P', label: 'Export print PDF' },
          { keys: 'Ctrl+Q', label: 'Quit app' }
        ]
      },
      {
        title: 'Editing, tools & navigation',
        body: 'Your most frequent studio actions:',
        shortcuts: [
          { keys: 'Ctrl+K', label: 'Command search' },
          { keys: 'F6', label: 'Toggle writing / typesetting mode' },
          { keys: 'Ctrl+1 / 2 / 3', label: 'Typesetting / Split / Writing' },
          { keys: 'Ctrl+Z / Ctrl+Y', label: 'Undo & redo' },
          { keys: 'Ctrl+F / Ctrl+H', label: 'Find & replace' },
          { keys: 'Ctrl+Shift+C', label: 'Text Cleanup wizard' },
          { keys: 'Ctrl+Shift+A', label: 'AI Editing Assistant' },
          { keys: 'Ctrl+Shift+N', label: 'Normalize niqqud & cantillation' },
          { keys: 'Ctrl+Alt+J', label: 'Full Hebrew justification' },
          { keys: 'Ctrl+Enter', label: 'Insert page break' },
          { keys: 'Ctrl++ / - / 0', label: 'Zoom in, out & fit' },
          { keys: 'Ctrl+,', label: 'Open Settings' }
        ],
        tip: 'Inside this guide you can move between chapters using the Up/Down arrow keys in the sidebar, or press Esc to close.'
      }
    ]
  }
];

const SHORTCUT_TOKEN_RE = /(Ctrl\+Shift\+[A-Za-z]|Ctrl\+Alt\+[A-Za-z]|Ctrl\+(?:Enter|[A-Za-z0-9,+\-]+)|F2|F6|Esc)/g;

/**
 * Render plain text safely with inline `<kbd>` chips for shortcut tokens and `<mark>` for search matches.
 */
function appendRichText(target: HTMLElement, text: string, query: string): void {
  const parts = text.split(SHORTCUT_TOKEN_RE);
  for (const part of parts) {
    if (!part) continue;
    if (SHORTCUT_TOKEN_RE.test(part)) {
      SHORTCUT_TOKEN_RE.lastIndex = 0;
      target.appendChild(el('kbd', 'tok-kbd tok-guide-inline-kbd', { dir: 'ltr' }, part));
    } else {
      SHORTCUT_TOKEN_RE.lastIndex = 0;
      appendHighlightedText(target, part, query);
    }
  }
}

function appendHighlightedText(target: HTMLElement, text: string, query: string): void {
  const trimmed = query.trim();
  if (!trimmed) {
    target.appendChild(document.createTextNode(text));
    return;
  }
  const lowerText = text.toLowerCase();
  const lowerQuery = trimmed.toLowerCase();
  let cursor = 0;
  let idx = lowerText.indexOf(lowerQuery, cursor);
  while (idx !== -1) {
    if (idx > cursor) {
      target.appendChild(document.createTextNode(text.slice(cursor, idx)));
    }
    target.appendChild(el('mark', 'tok-guide-mark', undefined, text.slice(idx, idx + trimmed.length)));
    cursor = idx + trimmed.length;
    idx = lowerText.indexOf(lowerQuery, cursor);
  }
  if (cursor < text.length) {
    target.appendChild(document.createTextNode(text.slice(cursor)));
  }
}

function blockMatchesQuery(blk: GuideBlock, q: string): boolean {
  if (!q) return true;
  if (blk.title && blk.title.toLowerCase().includes(q)) return true;
  if (blk.body.toLowerCase().includes(q)) return true;
  if (blk.tip && blk.tip.toLowerCase().includes(q)) return true;
  if (blk.items && blk.items.some((it) => it.toLowerCase().includes(q))) return true;
  if (blk.steps && blk.steps.some((st) => st.toLowerCase().includes(q))) return true;
  if (blk.shortcuts && blk.shortcuts.some((sc) => sc.keys.toLowerCase().includes(q) || sc.label.toLowerCase().includes(q))) return true;
  return false;
}

export class UserGuideModal {
  public element: HTMLElement;
  private callbacks: UserGuideModalCallbacks;
  private activeSectionId = 'start';
  private searchQuery = '';
  private isVisible = false;
  private hasRendered = false;
  private modal: ModalController;
  private navContainer!: HTMLElement;
  private contentPanel!: HTMLElement;
  private searchMetaEl!: HTMLElement;

  constructor(callbacks: UserGuideModalCallbacks) {
    this.callbacks = callbacks;
    this.element = el('div', 'tok-overlay tok-guide-overlay');

    this.modal = new ModalController(this.element, () => this.hide(), { closeOnBackdrop: true });

    i18n.onChange(() => {
      this.hasRendered = false;
      if (this.isVisible) this.render();
    });
  }

  public show(sectionId?: string): void {
    const prevSection = this.activeSectionId;
    if (sectionId && GUIDE_SECTIONS.some((s) => s.id === sectionId)) {
      this.activeSectionId = sectionId;
    } else if (!GUIDE_SECTIONS.some((s) => s.id === this.activeSectionId)) {
      this.activeSectionId = GUIDE_SECTIONS[0].id;
    }
    this.isVisible = true;
    this.element.classList.add('tok-open');
    if (!this.hasRendered) {
      this.render();
    } else if (prevSection !== this.activeSectionId) {
      this.renderNav();
      this.renderSectionContent();
    }
    this.modal.opened();
  }

  public hide(): void {
    if (!this.isVisible) return;
    this.isVisible = false;
    this.element.classList.remove('tok-open');
    this.modal.closed();
    this.callbacks.onClose();
  }

  private render(): void {
    const focusKey = this.modal.captureFocus();
    this.renderContent();
    this.modal.afterRender(focusKey);
  }

  private renderContent(): void {
    this.hasRendered = true;
    this.element.innerHTML = '';
    const isEn = i18n.getLanguage() === 'en';
    this.element.dir = isEn ? 'ltr' : 'rtl';

    const card = el('div', 'tok-dialog tok-guide-card');

    // Header
    const head = el('div', 'tok-dialog-head');
    const headTitle = el('div', 'tok-dialog-head-text');
    headTitle.appendChild(el('h2', undefined, { 'data-modal-title': '' }, isEn ? 'User Guide' : 'מדריך למשתמש'));
    headTitle.appendChild(el('p', 'tok-guide-head-sub', undefined, isEn ? 'Everything you need to typeset and print with TypesetOK' : 'המדריך המלא לעימוד, ניקוד, תבניות וייצוא לדפוס ב-TypesetOK'));
    head.appendChild(headTitle);
    head.appendChild(iconButton('close', isEn ? 'Close' : 'סגירה', () => this.hide(), {
      attrs: { 'data-focus-key': 'close' }
    }));
    card.appendChild(head);

    // Body container (Sidebar + Content)
    const body = el('div', 'tok-dialog-body tok-guide-body');

    // Sidebar with Search + Chapter list
    const sidebar = el('aside', 'tok-guide-sidebar');
    const searchWrap = el('div', 'tok-guide-search-wrap');
    const searchBox = el('div', 'tok-guide-search-box');
    searchBox.appendChild(icon('search', 15));

    const searchInput = el('input', 'tok-guide-search-input', {
      type: 'text',
      value: this.searchQuery,
      placeholder: isEn ? 'Search guide...' : 'חיפוש במדריך...',
      'aria-label': isEn ? 'Search user guide' : 'חיפוש במדריך למשתמש',
      'data-focus-key': 'guide-search'
    }) as HTMLInputElement;

    const clearBtn = el('button', 'tok-guide-search-clear', {
      type: 'button',
      'aria-label': isEn ? 'Clear search' : 'ניקוי חיפוש',
      style: this.searchQuery ? '' : 'display:none'
    });
    clearBtn.appendChild(icon('close', 12));

    searchInput.addEventListener('input', () => {
      this.searchQuery = searchInput.value;
      clearBtn.style.display = this.searchQuery ? 'inline-flex' : 'none';
      this.onSearchChange();
    });
    clearBtn.addEventListener('click', () => {
      this.searchQuery = '';
      searchInput.value = '';
      clearBtn.style.display = 'none';
      this.onSearchChange();
      searchInput.focus();
    });

    searchBox.append(searchInput, clearBtn);
    searchWrap.appendChild(searchBox);
    this.searchMetaEl = el('div', 'tok-guide-search-meta');
    searchWrap.appendChild(this.searchMetaEl);
    sidebar.appendChild(searchWrap);

    this.navContainer = el('nav', 'tok-guide-nav', {
      role: 'tablist',
      'aria-orientation': 'vertical'
    });
    this.navContainer.addEventListener('keydown', (e: KeyboardEvent) => {
      if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
      const buttons = Array.from(this.navContainer.querySelectorAll<HTMLButtonElement>('.tok-guide-nav-btn'));
      if (buttons.length === 0) return;
      const currentIdx = buttons.findIndex((b) => b.getAttribute('aria-selected') === 'true');
      const delta = e.key === 'ArrowDown' ? 1 : -1;
      const nextIdx = (Math.max(0, currentIdx) + delta + buttons.length) % buttons.length;
      e.preventDefault();
      buttons[nextIdx].click();
      buttons[nextIdx].focus();
    });
    sidebar.appendChild(this.navContainer);
    body.appendChild(sidebar);

    // Content view
    this.contentPanel = el('div', 'tok-guide-content');
    body.appendChild(this.contentPanel);
    card.appendChild(body);

    // Footer
    const foot = el('div', 'tok-dialog-foot');
    foot.appendChild(el('span', 'tok-dialog-note', undefined, isEn ? 'TypesetOK Official Documentation' : 'תיעוד רשמי · TypesetOK'));
    foot.appendChild(el('span', 'tok-grow'));
    foot.appendChild(button(isEn ? 'Close' : 'סגירה', {
      className: 'tok-btn tok-btn-primary',
      attrs: { 'data-focus-key': 'done' },
      onClick: () => this.hide()
    }));
    card.appendChild(foot);

    this.element.appendChild(card);
    this.renderNav();
    this.renderSectionContent();
  }

  private getMatchingSections(): { section: GuideSection; matchCount: number }[] {
    const isEn = i18n.getLanguage() === 'en';
    const q = this.searchQuery.trim().toLowerCase();
    return GUIDE_SECTIONS.map((sec) => {
      if (!q) return { section: sec, matchCount: 0 };
      const title = (isEn ? sec.titleEn : sec.titleHe).toLowerCase();
      const subtitle = (isEn ? sec.subtitleEn : sec.subtitleHe).toLowerCase();
      const blocks = isEn ? sec.contentEn : sec.contentHe;
      const matchingBlocks = blocks.filter((b) => blockMatchesQuery(b, q)).length;
      const titleHit = title.includes(q) || subtitle.includes(q) ? 1 : 0;
      return { section: sec, matchCount: matchingBlocks + titleHit };
    }).filter((entry) => !q || entry.matchCount > 0);
  }

  private onSearchChange(): void {
    const matches = this.getMatchingSections();
    if (matches.length > 0 && !matches.some((m) => m.section.id === this.activeSectionId)) {
      this.activeSectionId = matches[0].section.id;
    }
    this.renderNav();
    this.renderSectionContent();
  }

  private renderNav(): void {
    if (!this.navContainer) return;
    this.navContainer.replaceChildren();
    const isEn = i18n.getLanguage() === 'en';
    const q = this.searchQuery.trim().toLowerCase();
    const matches = this.getMatchingSections();

    if (q) {
      this.searchMetaEl.textContent = isEn
        ? `${matches.length} matching chapters`
        : `${matches.length} פרקים תואמים`;
    } else {
      this.searchMetaEl.textContent = isEn
        ? `${GUIDE_SECTIONS.length} chapters`
        : `${GUIDE_SECTIONS.length} פרקים`;
    }

    for (const { section: sec, matchCount } of matches) {
      const idx = GUIDE_SECTIONS.findIndex((s) => s.id === sec.id) + 1;
      const on = this.activeSectionId === sec.id;
      const b = el('button', 'tok-guide-nav-btn', {
        type: 'button',
        role: 'tab',
        'aria-selected': String(on),
        tabindex: on ? '0' : '-1',
        'data-focus-key': `sec-${sec.id}`
      });
      b.appendChild(el('span', 'tok-guide-nav-num', undefined, String(idx)));
      b.appendChild(icon(sec.icon, 16));
      b.appendChild(el('span', 'tok-guide-nav-title', undefined, isEn ? sec.titleEn : sec.titleHe));
      if (q && matchCount > 0) {
        b.appendChild(el('span', 'tok-guide-nav-count', undefined, String(matchCount)));
      }
      b.addEventListener('click', () => {
        if (this.activeSectionId === sec.id) return;
        this.activeSectionId = sec.id;
        this.renderNav();
        this.renderSectionContent();
      });
      this.navContainer.appendChild(b);
    }
  }

  private renderSectionContent(): void {
    if (!this.contentPanel) return;
    this.contentPanel.replaceChildren();
    this.contentPanel.scrollTop = 0;

    const isEn = i18n.getLanguage() === 'en';
    const q = this.searchQuery.trim().toLowerCase();
    const matches = this.getMatchingSections();

    if (q && matches.length === 0) {
      const empty = el('div', 'tok-guide-empty');
      const emptyIcon = el('div', 'tok-guide-empty-icon');
      emptyIcon.appendChild(icon('search', 22));
      empty.appendChild(emptyIcon);
      empty.appendChild(el('strong', undefined, undefined, isEn ? 'No matching topics found' : 'לא נמצאו נושאים תואמים'));
      empty.appendChild(el('span', undefined, undefined, isEn ? 'Try another keyword or clear the filter.' : 'נסו מילת חיפוש אחרת או נקו את הסינון.'));
      empty.appendChild(button(isEn ? 'Clear search' : 'ניקוי חיפוש', {
        className: 'tok-btn tok-btn-sm',
        onClick: () => {
          this.searchQuery = '';
          const input = this.element.querySelector<HTMLInputElement>('.tok-guide-search-input');
          const clearBtn = this.element.querySelector<HTMLElement>('.tok-guide-search-clear');
          if (input) input.value = '';
          if (clearBtn) clearBtn.style.display = 'none';
          this.onSearchChange();
        }
      }));
      this.contentPanel.appendChild(empty);
      return;
    }

    const sec = GUIDE_SECTIONS.find((s) => s.id === this.activeSectionId) || matches[0]?.section || GUIDE_SECTIONS[0];
    const secIdx = GUIDE_SECTIONS.findIndex((s) => s.id === sec.id);

    // Hero Header
    const hero = el('div', 'tok-guide-hero');
    const heroIcon = el('div', 'tok-guide-hero-icon');
    heroIcon.appendChild(icon(sec.icon, 22));
    const heroText = el('div', 'tok-guide-hero-text');
    heroText.appendChild(el('span', 'tok-guide-hero-kicker', undefined, isEn
      ? `Chapter ${secIdx + 1} of ${GUIDE_SECTIONS.length}`
      : `פרק ${secIdx + 1} מתוך ${GUIDE_SECTIONS.length}`));
    const heroTitle = el('h3', 'tok-guide-hero-title');
    appendHighlightedText(heroTitle, isEn ? sec.titleEn : sec.titleHe, this.searchQuery);
    heroText.appendChild(heroTitle);
    const heroDesc = el('p', 'tok-guide-hero-desc');
    appendHighlightedText(heroDesc, isEn ? sec.subtitleEn : sec.subtitleHe, this.searchQuery);
    heroText.appendChild(heroDesc);
    hero.append(heroIcon, heroText);
    this.contentPanel.appendChild(hero);

    // Content Blocks
    const allBlocks = isEn ? sec.contentEn : sec.contentHe;
    const blocksToRender = q
      ? (() => {
          const filtered = allBlocks.filter((b) => blockMatchesQuery(b, q));
          return filtered.length > 0 ? filtered : allBlocks;
        })()
      : allBlocks;

    blocksToRender.forEach((blk, idx) => {
      const blockEl = el('div', 'tok-guide-block');
      blockEl.style.animationDelay = `${Math.min(idx * 45, 220)}ms`;

      if (blk.title) {
        const h4 = el('h4', 'tok-guide-block-title');
        appendHighlightedText(h4, blk.title, this.searchQuery);
        blockEl.appendChild(h4);
      }

      const p = el('p', 'tok-guide-block-body');
      appendRichText(p, blk.body, this.searchQuery);
      blockEl.appendChild(p);

      if (blk.steps && blk.steps.length > 0) {
        const ol = el('ol', 'tok-guide-steps');
        for (const stepText of blk.steps) {
          const li = el('li');
          const span = el('span');
          appendRichText(span, stepText, this.searchQuery);
          li.appendChild(span);
          ol.appendChild(li);
        }
        blockEl.appendChild(ol);
      }

      if (blk.items && blk.items.length > 0) {
        const ul = el('ul', 'tok-guide-list');
        for (const item of blk.items) {
          const li = el('li');
          appendRichText(li, item, this.searchQuery);
          ul.appendChild(li);
        }
        blockEl.appendChild(ul);
      }

      if (blk.shortcuts && blk.shortcuts.length > 0) {
        const grid = el('div', 'tok-guide-shortcut-grid');
        for (const sc of blk.shortcuts) {
          const row = el('div', 'tok-guide-shortcut-row');
          const lbl = el('span');
          appendHighlightedText(lbl, sc.label, this.searchQuery);
          const keysWrap = el('span', 'tok-guide-shortcut-keys');
          keysWrap.appendChild(el('kbd', 'tok-kbd', { dir: 'ltr' }, sc.keys));
          row.append(lbl, keysWrap);
          grid.appendChild(row);
        }
        blockEl.appendChild(grid);
      }

      if (blk.tip) {
        const tip = el('div', 'tok-guide-tip');
        tip.appendChild(icon('sparkle', 16));
        const tipText = el('span');
        appendRichText(tipText, blk.tip, this.searchQuery);
        tip.appendChild(tipText);
        blockEl.appendChild(tip);
      }

      this.contentPanel.appendChild(blockEl);
    });

    // Prev / Next Chapter Pager (when not filtered down to 1)
    const prevSec = secIdx > 0 ? GUIDE_SECTIONS[secIdx - 1] : null;
    const nextSec = secIdx < GUIDE_SECTIONS.length - 1 ? GUIDE_SECTIONS[secIdx + 1] : null;
    if (prevSec || nextSec) {
      const pager = el('div', 'tok-guide-pager');
      if (prevSec) {
        const prevBtn = el('button', 'tok-guide-pager-btn', { type: 'button' });
        prevBtn.appendChild(icon(isEn ? 'chevronLeft' : 'chevronRight', 16));
        const meta = el('span', 'tok-guide-pager-meta');
        meta.appendChild(el('span', 'tok-guide-pager-label', undefined, isEn ? 'Previous chapter' : 'הפרק הקודם'));
        meta.appendChild(el('span', 'tok-guide-pager-title', undefined, isEn ? prevSec.titleEn : prevSec.titleHe));
        prevBtn.appendChild(meta);
        prevBtn.addEventListener('click', () => {
          this.activeSectionId = prevSec.id;
          this.renderNav();
          this.renderSectionContent();
        });
        pager.appendChild(prevBtn);
      } else {
        pager.appendChild(el('span'));
      }

      if (nextSec) {
        const nextBtn = el('button', 'tok-guide-pager-btn', { type: 'button' });
        const meta = el('span', 'tok-guide-pager-meta');
        meta.appendChild(el('span', 'tok-guide-pager-label', undefined, isEn ? 'Next chapter' : 'הפרק הבא'));
        meta.appendChild(el('span', 'tok-guide-pager-title', undefined, isEn ? nextSec.titleEn : nextSec.titleHe));
        nextBtn.appendChild(meta);
        nextBtn.appendChild(icon(isEn ? 'chevronRight' : 'chevronLeft', 16));
        nextBtn.addEventListener('click', () => {
          this.activeSectionId = nextSec.id;
          this.renderNav();
          this.renderSectionContent();
        });
        pager.appendChild(nextBtn);
      }
      this.contentPanel.appendChild(pager);
    }
  }
}
