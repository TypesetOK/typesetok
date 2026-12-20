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
        body: 'TypesetOK (TOK) היא מערכת עימוד שולחנית מקצועית לטקסט עברי, לספרי קודש ולספרי עיון. אתם כותבים או מייבאים את הטקסט, בוחרים פריסה, ומנוע ה-Rust מעמד את הדפים בזמן אמת: שורות מוצדקות בתלת-דרגה, ניקוד וטעמים במקומם המדויק, ומספור עמודים בגימטריה.'
      },
      {
        title: 'ארבעה צעדים ראשונים',
        body: 'זהו המסלול המהיר מטקסט גולמי לדף מוכן לדפוס:',
        steps: [
          'בדף הבית בחרו "ייבוא מסמך" (Word ‎.docx‎, Markdown ‎.md‎, טקסט ‎.txt‎ או קובץ תג ‎.tag‎), גררו תיקייה לייבוא אצווה, או פתחו "מסמך ריק".',
          'בחרו את הפריסה המתאימה לספר: דף גמרא, מקראות גדולות, ספר רציף, ספר עם הערות, עלון — או תבנית מותאמת אישית.',
          'ערכו בעורך המשולב (Ctrl+2), הפעילו את אשף הניקוי (Ctrl+Shift+C), הוסיפו ניקוד בנקדן המובנה או עיטורים תורניים לפי הצורך.',
          'הריצו בדיקת דפוס (Preflight) מסרגל המצב, צפו בתצוגה מקדימה וייצאו ל-PDF/X-1a לדפוס (Ctrl+E).'
        ],
        tip: 'לא צריך לזכור אף תפריט בעל פה: לחיצה על Ctrl+K פותחת את לוח הפקודות המהיר שמאפשר לחפש כל פעולה בעברית או באנגלית.'
      }
    ],
    contentEn: [
      {
        title: 'Welcome to TypesetOK',
        body: 'TypesetOK (TOK) is a professional desktop typesetting system for Hebrew, sacred texts, and scholarly books. You write or import your text, pick a layout, and the Rust engine typesets pages in real time: three-tier justified lines, accurate niqqud and cantillation placement, and Hebrew gematria page numbering.'
      },
      {
        title: 'Your first four steps',
        body: 'This is the fast path from raw text to a print-ready page:',
        steps: [
          'On the home screen choose "Import document" (Word .docx, Markdown .md, plain text .txt, or legacy .tag), drag a folder for batch import, or start a "Blank document".',
          'Pick the layout that fits your book: Talmud page, Mikraot Gedolot, continuous book, book with notes, bulletin — or a custom template.',
          'Edit in Split view (Ctrl+2), run the Text Cleanup wizard (Ctrl+Shift+C), and add niqqud or ornaments as needed.',
          'Run a Preflight print check from the status bar, inspect the live PDF preview, and export to print-ready PDF/X-1a (Ctrl+E).'
        ],
        tip: 'You never have to memorize menus: press Ctrl+K to open the Command Palette and search any action by name.'
      }
    ]
  },
  {
    id: 'documents',
    titleHe: 'פתיחה, ייבוא ואצווה',
    titleEn: 'Opening, Importing & Batch',
    subtitleHe: 'ייבוא מסמכים בודדים, איחוד תיקיות שלמות וזיהוי אוטומטי של מבנה העמוד',
    subtitleEn: 'Single-file import, multi-file folder stitching, and automatic layout detection',
    icon: 'folder',
    contentHe: [
      {
        title: 'דף הבית ופרויקטים אחרונים',
        body: 'דף הבית מציג את נקודות ההתחלה ("מסמך ריק" ו"ייבוא מסמך") לצד רשימת "פרויקטים אחרונים". לחיצה על פרויקט פותחת אותו מיד עם התבנית והתזרימים השמורים.',
        items: [
          'פתיחת קובץ פרויקט (‎.tok‎): גררו את הקובץ לדף הבית או לחצו Ctrl+O.',
          'הסרה מרשימת האחרונים: לחצו על כפתור ה-X ליד הפרויקט (הקובץ עצמו נשאר שמור בדיסק).',
          'חזרה לדף הבית מכל מקום בתוכנה: Ctrl+Shift+P.'
        ]
      },
      {
        title: 'ייבוא מסמך וזיהוי מבנה אוטומטי',
        body: 'לחצו Ctrl+I לייבוא קבצי Word (‎.docx‎), Markdown (‎.md‎), טקסט (‎.txt‎) או קבצי "תג" ישנים (‎.tag‎). מנוע זיהוי המבנה (Layout Analyzer) מנתח את המסמך וממליץ על הפריסה המתאימה ביותר (צורת הדף, טורים או הערות שוליים).',
        tip: 'כדי להחליף פריסה למסמך פתוח מבלי לאבד עריכות, השתמשו בפקודת "החלפת תבנית" מתוך לוח הפקודות (Ctrl+K).'
      },
      {
        title: 'ייבוא אצווה וגרירת תיקיות',
        body: 'עובדים על ספר שמחולק לעשרות קבצים או פרקים? גררו מספר קבצים או תיקייה שלמה ישירות לחלון התוכנה:',
        items: [
          'מיון חכם: סידור אוטומטי לפי סדר טבעי, גימטריה (א׳, ב׳, ג׳...), נתיב, תאריך או קובץ מניפסט.',
          'איחוד רציף: כל הקבצים מאוחדים למסמך אחד מסודר עם דו"ח סיכום מפורט.',
          'שמירה ושינוי שם: Ctrl+S שומר את הקובץ, Ctrl+Shift+S שומר עותק בשם חדש, ו-F2 משנה את שם המסמך.'
        ]
      }
    ],
    contentEn: [
      {
        title: 'Home screen & recent projects',
        body: 'The home screen shows your starting points ("Blank document" and "Import document") alongside "Recent projects". Click any recent entry to reopen it immediately with its saved layout and flows.',
        items: [
          'Open a saved project (.tok): drag it onto the home screen or press Ctrl+O.',
          'Remove from recent list: click the X next to the item (the file on disk is never deleted).',
          'Return to the home screen anytime with Ctrl+Shift+P.'
        ]
      },
      {
        title: 'Document import & auto layout detection',
        body: 'Press Ctrl+I to import Word (.docx), Markdown (.md), plain text (.txt), or legacy Tag (.tag) files. The built-in Layout Analyzer inspects the document structure and recommends the best matching template (Tzurat HaDaf, multi-column, or footnotes).',
        tip: 'To switch the layout of an already open document without losing edits, run "Change template" from the Command Palette (Ctrl+K).'
      },
      {
        title: 'Batch import & folder drag-and-drop',
        body: 'Working on a book split across many chapter files? Drag multiple files or an entire folder directly into the workspace:',
        items: [
          'Smart sorting: automatically order files by natural order, Hebrew gematria, path, date, or manifest.',
          'Seamless stitching: all files are merged into one continuous document with a detailed summary report.',
          'Saving & renaming: Ctrl+S saves, Ctrl+Shift+S saves a copy, and F2 renames the document.'
        ]
      }
    ]
  },
  {
    id: 'layouts',
    titleHe: 'פריסות ותבניות עימוד',
    titleEn: 'Layouts & Templates',
    subtitleHe: 'חמש פריסות יסוד קלאסיות לצד תבניות מותאמות אישית',
    subtitleEn: 'Five classic layout foundations plus custom user templates',
    icon: 'templateBook',
    contentHe: [
      {
        title: 'חמש פריסות הליבה',
        body: 'הפריסה קובעת את מבנה העמוד, מספר הטורים והקשר בין הטקסטים:',
        items: [
          'דף גמרא (צורת הדף): טקסט מרכזי רחב, רש״י בטור הפנימי ותוספות בטור החיצוני — עם סנכרון גובה משותף.',
          'מקראות גדולות: פסוקי המקרא מנוקדים עם טעמים בראש הדף, ותרגום ומפרשים מסודרים תחתיהם.',
          'ספר רציף: טור יחיד ומאוזן לספרי קריאה, הגות, מוסר ועיון.',
          'ספר עם הערות: טקסט ראשי רציף עם אזור הערות שוליים מסונכרן בתחתית הדף.',
          'עלון וקונטרס: מבנה דו-טורי עם כותרת רוחבית, אידיאלי לעלוני שבת וחוברות.'
        ],
        tip: 'לא בטוחים במה לבחור? התחילו ב"ספר רציף" לטקסט אחיד, או "ספר עם הערות" אם יש לכם מראי מקומות והערות שוליים.'
      },
      {
        title: 'תבניות מותאמות אישית',
        body: 'בניתם הגדרת שוליים, טורים וסגנונות שתרצו לשחזר בספרים הבאים? תוכלו לשמור את ההגדרות כתבנית מותאמת אישית ולבחור בה בעתיד מתוך חלון התבניות.'
      }
    ],
    contentEn: [
      {
        title: 'Five core layouts',
        body: 'The layout controls the page geometry, column count, and how multiple texts relate to each other:',
        items: [
          'Talmud page (Tzurat HaDaf): central Gemara column flanked by inner Rashi and outer Tosafot with synchronized height balancing.',
          'Mikraot Gedolot: pointed biblical text with cantillation at the top, with translation and commentaries arranged beneath.',
          'Continuous book: a single balanced column for reading books, essays, and scholarship.',
          'Book with notes: continuous main text with a synchronized footnote area at the bottom of the page.',
          'Bulletin & booklet: two-column layout with a spanning header, ideal for weekly bulletins and booklets.'
        ],
        tip: 'Not sure where to start? Pick "Continuous book" for a single text, or "Book with notes" if you have footnotes.'
      },
      {
        title: 'Custom templates',
        body: 'Fine-tuned margins, columns, and styles for a recurring series? Save your setup as a custom template and reuse it directly from the template picker on future books.'
      }
    ]
  },
  {
    id: 'workspace',
    titleHe: 'סביבת העבודה, תצוגה וזום',
    titleEn: 'Workspace, Views & Zoom',
    subtitleHe: 'שליטה בממשק, קווי עזר, מפת חום להצדקה ומחוות מגע',
    subtitleEn: 'Navigating the studio, guides, justification heatmap, and touchpad gestures',
    icon: 'canvas',
    contentHe: [
      {
        title: 'אזורי העבודה והמפקח ההקשרי',
        body: 'חלון התוכנה מחולק לארבעה אזורים נקיים: הסרגל העליון (קבצים, תצוגה, לוח פקודות וביטול/חזרה), הסרגל הצדדי (עמודים, תזרימים, סגנונות ושכבות), משטח העמודים במרכז, וסרגל המצב בתחתית (מילים, תזרים, בדיקת דפוס וזום). בחירת מסגרת או טקסט פותחת בצד את המפקח ההקשרי ואת סרגל הפעולות הצף (HUD).'
      },
      {
        title: 'שלושה מצבי תצוגה',
        body: 'עברו ביניהם בלחיצה מהסרגל העליון או בקיצור מקלדת:',
        items: [
          'עמודים (Ctrl+1): תצוגת דפוס מדויקת של העמודים והכפולות (ימין/שמאל) כולל עריכה ישירה בתוך המסגרות.',
          'משולב (Ctrl+2): עורך הטקסט מצד אחד והדפים המעומדים מצד שני, עם מחיצה מתכווננת ועדכון חי.',
          'עורך טקסט (Ctrl+3): מרחב כתיבה נקי ומרוכז להקלדה רציפה.'
        ],
        tip: 'קווי עזר ומפת חום: בלוח הפקודות (Ctrl+K) תוכלו להפעיל קווי שוליים, רשת שורות (Baseline) ומפת חום להצדקת שורות (ירוק/צהוב/אדום) כדי לאתר שורות דחוסות או מרווחות מדי.'
      },
      {
        title: 'תקריב (זום) ומחוות מגע',
        body: 'שלטו בגודל התצוגה דרך בועת הזום הצפה, סרגל המצב או המקלדת (Ctrl++ להגדלה, Ctrl+- להקטנה, Ctrl+0 להתאמה לחלון). במחשבים ניידים נתמכות צביטה בשתי אצבעות לזום חלק והחלקה לגלילה בין עמודים.'
      }
    ],
    contentEn: [
      {
        title: 'Work areas & Contextual Inspector',
        body: 'The studio is organized into four clean zones: the Top Bar (files, view modes, Command Palette, undo/redo), Side Panel (pages, flows, styles, layers), the central Page Canvas, and the bottom Status Bar (word count, active flow, Preflight, zoom). Selecting a frame or text reveals the Contextual Inspector and floating Action HUD.'
      },
      {
        title: 'Three view modes',
        body: 'Switch views from the top bar or with keyboard shortcuts:',
        items: [
          'Pages (Ctrl+1): true print spread view (recto/verso) with direct inline frame editing.',
          'Split (Ctrl+2): story editor on one side and live typeset pages on the other, separated by a resizable divider.',
          'Text editor (Ctrl+3): a clean, distraction-free writing canvas.'
        ],
        tip: 'Guides & Heatmap: from the Command Palette (Ctrl+K) toggle margin guides, baseline grid, and the Justification Heatmap (green/amber/red) to spot overly tight or loose lines at a glance.'
      },
      {
        title: 'Zoom & touchpad gestures',
        body: 'Adjust magnification via the floating zoom pill, status bar, or keyboard (Ctrl++ zoom in, Ctrl+- zoom out, Ctrl+0 fit to window). Laptops also support two-finger pinch to zoom and two-finger swipe to pan.'
      }
    ]
  },
  {
    id: 'editing',
    titleHe: 'כתיבה, ניקוי, נקדן ועיטורים',
    titleEn: 'Editing, Cleanup, Nakdan & Ornaments',
    subtitleHe: 'עריכה חכמה לעברית, אשף ניקוי, ניקוד אוטומטי ועיטורי דפוס',
    subtitleEn: 'Hebrew-aware editing, cleanup wizard, built-in Nakdan, and ornaments',
    icon: 'edit',
    contentHe: [
      {
        title: 'עריכה, היסטוריה וחיפוש חכם',
        body: 'הקלידו בעורך הטקסט או בלחיצה כפולה ישירות על מסגרת בדף. כל שינוי נרשם בהיסטוריה (Ctrl+Z לביטול, Ctrl+Y לביצוע חוזר). בחיפוש והחלפה (Ctrl+F / Ctrl+H) תוכלו לחפש מילה ללא ניקוד ולמצוא גם מופעים מנוקדים, או להוסיף עמוד חדש עם Ctrl+Enter.'
      },
      {
        title: 'אשף ניקוי והכשרת טקסט (Ctrl+Shift+C)',
        body: 'מנקה ומאחד אוטומטית טקסט שהגיע מ-Word או מהרשת, ומציג מראש כמה תיקונים נמצאו:',
        items: [
          'מחיקת רווחים כפולים ורווחים מיותרים לפני סימני פיסוק, והשלמת רווח חסר אחריהם.',
          'המרת מירכאות לטיניות לגרש וגרשיים עבריים תקניים (כגון רמב״ם, עמ׳).',
          'איחוד פסקאות ריקות מיותרות.',
          'הדגשת "דיבור המתחיל" אוטומטית (עד 5 מילים או עד סימן מפריד) תוך שמירה על סימונים ידניים.'
        ]
      },
      {
        title: 'נקדן מובנה, עיטורים, אות פתיח וסטטיסטיקה',
        body: 'ארגז הכלים של העורך כולל עזרי עימוד ייעודיים:',
        items: [
          'נקדן מובנה: הוספת ניקוד חכם לטקסט עברי ישירות מתוך התוכנה.',
          'בורר עיטורים וגליפים: הוספת קישוטי שער, כוכביות הפרדה ועיטורים תורניים.',
          'אות פתיח (Drop Cap): הגדלת האות או המילה הראשונה בפסקה בסגנון ספרותי/תורני.',
          'סטטיסטיקת טקסט: לחיצה על מונה המילים בסרגל התחתון מציגה פירוט מילים, תווים ופסקאות לפי תזרים.'
        ]
      }
    ],
    contentEn: [
      {
        title: 'Editing, history & Hebrew-aware find',
        body: 'Type in the story editor or double-click directly inside a page frame. Every edit is tracked (Ctrl+Z undo, Ctrl+Y redo). Find and Replace (Ctrl+F / Ctrl+H) matches pointed Hebrew words even when you type an unpointed query, and Ctrl+Enter inserts a new page break.'
      },
      {
        title: 'Text Cleanup wizard (Ctrl+Shift+C)',
        body: 'Automatically cleans imported Word or web text and previews the exact fix count before applying:',
        items: [
          'Remove double spaces and spaces before punctuation, and insert missing spaces after punctuation.',
          'Convert straight quotes to proper Hebrew geresh and gershayim.',
          'Collapse repeated empty paragraphs.',
          'Highlight opening "Dibur Hamatchil" phrases up to your chosen separator while preserving manual marks.'
        ]
      },
      {
        title: 'Built-in Nakdan, ornaments, drop caps & stats',
        body: 'The editor toolkit includes dedicated Hebrew publishing helpers:',
        items: [
          'Built-in Nakdan: add smart Hebrew vowel points directly inside the app.',
          'Ornaments & glyph palette: insert classic dividers, fleurons, sacred-book ornaments, niqqud, and cantillation marks.',
          'Drop Cap: style opening letters or opening words across multiple lines.',
          'Text Statistics: click the word counter in the status bar for a per-flow breakdown of words, characters, and paragraphs.'
        ]
      }
    ]
  },
  {
    id: 'flows',
    titleHe: 'תזרימים, מפרשים והערות',
    titleEn: 'Flows, Commentaries & Notes',
    subtitleHe: 'סנכרון טורים, הערות צד, הערות רצות ומפתח תורני',
    subtitleEn: 'Multi-flow co-pagination, sidenotes, run-in notes, and Torah index',
    icon: 'flows',
    contentHe: [
      {
        title: 'עבודה עם מספר תזרימים (Flows)',
        body: 'תזרים הוא רצף טקסט עצמאי הזורם לאורך הדפים (למשל גמרא, רש״י ותוספות). ניתן לבחור תזרים בסרגל הצדדי, בתפריט העורך, או פשוט ללחוץ על הטקסט שלו בדף. ניתן גם ליצור תזרים מותאם אישית לצרכים מיוחדים.'
      },
      {
        title: 'הערות שוליים, הערות צד והערות רצות',
        body: 'בנוסף להערות השוליים המסורתיות בתחתית העמוד, המנוע תומך בהערות צד (Sidenotes) ובכותרות/הערות רצות בתוך השורה (Run-in Notes) עם מנגנון אוטומטי למניעת התנגשויות בין תיבות טקסט.'
      },
      {
        title: 'תוכן עניינים ומפתח ציטוטים תורני',
        body: 'TypesetOK כוללת מנוע אוטומטי לבניית תוכן עניינים (TOC) מעומד עם מספרי עמודים מסונכרנים, לצד מפתח ציטוטים תורני קנוני (תנ״ך, ש״ס וחיבורים) וחיפוש תנ״ך לא מקוון.'
      }
    ],
    contentEn: [
      {
        title: 'Working with multiple flows',
        body: 'A flow is an independent text stream running across pages (such as Gemara, Rashi, and Tosafot). Switch flows from the side panel, the editor dropdown, or by clicking its text on the page. You can also add custom flows whenever your book needs another layer.'
      },
      {
        title: 'Footnotes, sidenotes & run-in notes',
        body: 'Alongside classic bottom footnotes, the layout engine supports margin sidenotes and inline run-in notes with automatic collision avoidance so frames never overlap.'
      },
      {
        title: 'Automatic TOC & Torah citation index',
        body: 'TypesetOK includes an automatic Table of Contents layout engine with live page numbers, plus a canonical Torah citation index (Tanakh, Talmud, and rabbinic works) and offline Tanakh lookup.'
      }
    ]
  },
  {
    id: 'typography-niqqud',
    titleHe: 'טיפוגרפיה עברית וקודש',
    titleEn: 'Hebrew Typography & Sacred Texts',
    subtitleHe: 'הצדקת אהלתר״ם, ניקוד וטעמים, הגנה על שמות קדושים וגימטריה',
    subtitleEn: 'Ahalterm justification, niqqud & cantillation, divine names, and gematria',
    icon: 'typography',
    contentHe: [
      {
        title: 'הצדקת שורות תלת-דרגתית (אהלתר״ם)',
        body: 'מנוע העימוד מיישר שורות עבריות בשלושה שלבים מדורגים לאיזון אופטימלי: התאמת רווחים בין מילים, מתיחה עדינה של אותיות מתרחבות (א, ה, ל, ת, ר, ם), ומיקרו-ריווח (Tracking) — כך שהטור נראה אחיד וללא "נהרות" של רווחים.'
      },
      {
        title: 'ניקוד, טעמים ונרמול',
        body: 'סימני הניקוד והטעמים ממוקמים בדיוק רב על בסיס גליפי הגופן. אם הודבק טקסט עם סדר סימנים שגוי, הפעילו מלוח הפקודות (Ctrl+K) את "נרמול ניקוד" לסידור אוטומטי.'
      },
      {
        title: 'שמות קדושים, דפי קודש וגימטריה',
        body: 'כלים ייעודיים לספרי קודש:',
        items: [
          'הגנה על שמות קדושים: מונעת שבירה או פיצול של שמות קדושים בסוף שורה.',
          'ניהול דפי קודש / גניזה: סימון ומעקב אחרי עמודים המכילים שמות קדושים לפני הדפסה או גריסה.',
          'גימטריה תקנית: מספור עמודים באותיות עבריות (כולל ט״ו וט״ז) עם פקודת "חישוב גימטריה מחדש" בלוח הפקודות.'
        ]
      }
    ],
    contentEn: [
      {
        title: 'Three-tier Hebrew justification (Ahalterm)',
        body: 'The engine justifies Hebrew lines in three balanced tiers: word-spacing adjustment, subtle stretching of extendable letters (א, ה, ל, ת, ר, ם), and micro-tracking — producing even columns without unsightly white rivers.'
      },
      {
        title: 'Niqqud, cantillation & normalization',
        body: 'Vowel points and cantillation marks are positioned directly from font anchor metrics. If pasted text has out-of-order combining marks, run "Normalize niqqud" from the Command Palette (Ctrl+K).'
      },
      {
        title: 'Divine names, sacred pages & gematria',
        body: 'Dedicated tools for sacred Hebrew publishing:',
        items: [
          'Shield divine names: prevents sacred names from breaking across line endings.',
          'Sacred pages manager: track pages containing divine names for proper handling and genizah.',
          'Canonical gematria: Hebrew page numbering (including ט״ו and ט״ז) with "Recalculate gematria" in the Command Palette.'
        ]
      }
    ]
  },
  {
    id: 'export',
    titleHe: 'בדיקת דפוס (Preflight) וייצוא PDF',
    titleEn: 'Preflight, Color & PDF Export',
    subtitleHe: 'בדיקות קדם-דפוס, תצוגה מקדימה, פרופיל צבע ICC והטלת חוברות',
    subtitleEn: 'Pre-press validation, live PDF preview, ICC color, and booklet imposition',
    icon: 'export',
    contentHe: [
      {
        title: 'בדיקת דפוס מובנית (Preflight)',
        body: 'לפני ששולחים לבית הדפוס, לחצו על מד בדיקת הדפוס בסרגל המצב התחתון. המנוע סורק את המסמך ומציג דו"ח מפורט בעברית עם קישור ישיר לעמוד הרלוונטי:',
        items: [
          'וידוא הטמעת גופנים וכיסוי תווים (גליפים) מלא.',
          'בדיקת פרופילי צבע (RGB / CMYK) וסך כיסוי דיו (TAC).',
          'אימות גבולות חיתוך וגלישה (TrimBox / BleedBox) ורזולוציית תמונות (DPI).',
          'איתור זליגת טקסט ממסגרות.'
        ]
      },
      {
        title: 'תצוגה מקדימה וייצוא PDF/X-1a',
        body: 'לחיצה על Ctrl+E פותחת את חלון הייצוא. תוכלו לצפות בתצוגה מקדימה של ה-PDF המלא כפי שהופק בזיכרון לפני השמירה, לבחור תקן PDF/X-1a עם גופנים מוטמעים ואיכות וקטורית חדה, ולהפעיל המרת צבע ICC (ISO 15076-1).'
      },
      {
        title: 'הטלת חוברות 2-up (Booklet Imposition)',
        body: 'מדפיסים חוברת או קונטרס מקופל? בחלון הייצוא תוכלו לבחור בהטלת חוברות 2-up המסדרת זוגות עמודים לגיליונות דפוס כולל פיצוי גלישה (Creep Compensation) לקיפול וכריכה.'
      }
    ],
    contentEn: [
      {
        title: 'Built-in Preflight print check',
        body: 'Before sending a book to press, click the Preflight indicator in the bottom status bar. The engine scans your document and gives a plain-language report with direct page references:',
        items: [
          'Verify font embedding and complete glyph coverage.',
          'Check color profiles (RGB / CMYK) and Total Area Coverage (TAC).',
          'Validate TrimBox / BleedBox geometry and image DPI.',
          'Catch any frame text overflow.'
        ]
      },
      {
        title: 'Live PDF preview & PDF/X-1a export',
        body: 'Press Ctrl+E to open the Export dialog. Inspect a real in-memory PDF preview before saving, export to print-standard PDF/X-1a with embedded fonts and crisp vector outlines, and enable ISO 15076-1 ICC color conversion.'
      },
      {
        title: '2-up Booklet Imposition',
        body: 'Printing a folded booklet or pamphlet? Enable 2-up Booklet Imposition in the Export dialog to arrange pages into printer signatures with automatic creep compensation.'
      }
    ]
  },
  {
    id: 'settings',
    titleHe: 'הגדרות, גופנים ותוספים',
    titleEn: 'Settings, Fonts & Plugins',
    subtitleHe: 'התאמה אישית, התקנת גופני TTF/OTF, נגישות, תוספים ועדכונים',
    subtitleEn: 'Appearance, TTF/OTF font installation, accessibility, plugins, and updates',
    icon: 'settings',
    contentHe: [
      {
        title: 'חלון ההגדרות (Ctrl+,)',
        body: 'כל העדפות הסביבה מרוכזות בלשוניות ברורות:',
        items: [
          'מראה: ערכות נושא (נייר חם, בהיר, כהה, קלף עברי או התאמה למערכת), צבע דגש וצפיפות ממשק.',
          'גופנים: סריקת גופני המערכת והתקנת קבצי גופן TTF/OTF ישירות מתוך התוכנה.',
          'נגישות: ניגודיות גבוהה, הפחתת אנימציות, מיקוד מקלדת מודגש והגדלת טקסט ממשק.',
          'תוספים: הפעלה וניהול תוספים בסביבה מבודדת ומאובטחת.',
          'עדכונים, יומן ותחזוקה: בדיקת עדכונים מקוונת או מכונן USB (חתומים קריפטוגרפית), וצפייה ביומני מערכת.'
        ]
      },
      {
        title: 'מה חדש ואודות',
        body: 'בתפריט הקבצים ובסרגל הצדדי (כפתור הפעמון) תוכלו לפתוח בכל עת את חלונית "מה חדש" כדי לעקוב אחרי יכולות חדשות בכל גרסה, ואת חלון "אודות".'
      }
    ],
    contentEn: [
      {
        title: 'The Settings window (Ctrl+,)',
        body: 'Workspace preferences are organized into clear tabs:',
        items: [
          'Appearance: color themes (Warm Paper, Light, Dark, Parchment, or System), accent presets, and UI density.',
          'Fonts: discover installed system fonts and install TTF/OTF font files directly into the app.',
          'Accessibility: high contrast, reduced motion, enhanced keyboard focus rings, and UI text scaling.',
          'Plugins: enable and manage sandboxed extensions.',
          'Updates & Logs: check for cryptographically signed online or USB offline updates, and inspect diagnostic logs.'
        ]
      },
      {
        title: 'What\u2019s New & About',
        body: 'From the file menu or the sidebar bell button, open "What\u2019s New" anytime to review improvements in each release, or open "About" for version and contributor details.'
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
        title: 'קבצים ופרויקטים',
        body: 'כל הקיצורים פועלים גם במצב מקלדת עברית:',
        shortcuts: [
          { keys: 'Ctrl+N', label: 'מסמך חדש' },
          { keys: 'Ctrl+O', label: 'פתיחת קובץ TOK' },
          { keys: 'Ctrl+I', label: 'ייבוא מסמך' },
          { keys: 'Ctrl+S', label: 'שמירה' },
          { keys: 'Ctrl+Shift+S', label: 'שמירה בשם' },
          { keys: 'F2', label: 'שינוי שם המסמך' },
          { keys: 'Ctrl+Shift+P', label: 'דף הבית ופרויקטים' },
          { keys: 'Ctrl+E', label: 'ייצוא PDF לדפוס' },
          { keys: 'Ctrl+Q', label: 'יציאה מהתוכנה' }
        ]
      },
      {
        title: 'עריכה, תצוגה וניווט',
        body: 'הפעולות הנפוצות ביותר בעבודה השוטפת:',
        shortcuts: [
          { keys: 'Ctrl+K', label: 'לוח פקודות מהיר' },
          { keys: 'Ctrl+Z / Ctrl+Y', label: 'ביטול וביצוע חוזר' },
          { keys: 'Ctrl+F / Ctrl+H', label: 'חיפוש והחלפה' },
          { keys: 'Ctrl+Shift+C', label: 'אשף ניקוי הטקסט' },
          { keys: 'Ctrl+Enter', label: 'הוספת מעבר עמוד' },
          { keys: 'Ctrl+1 / 2 / 3', label: 'עמודים / משולב / עורך' },
          { keys: 'Ctrl++ / - / 0', label: 'תקריב, הרחקה והתאמה' },
          { keys: 'Ctrl+,', label: 'פתיחת הגדרות' }
        ],
        tip: 'בתוך המדריך הזה תוכלו לנווט בין הפרקים גם בעזרת חצי למעלה ולמטה ברשימה, או לסגור בלחיצה על Esc.'
      }
    ],
    contentEn: [
      {
        title: 'Files & projects',
        body: 'All shortcuts work automatically even when your keyboard is set to Hebrew:',
        shortcuts: [
          { keys: 'Ctrl+N', label: 'New document' },
          { keys: 'Ctrl+O', label: 'Open TOK file' },
          { keys: 'Ctrl+I', label: 'Import document' },
          { keys: 'Ctrl+S', label: 'Save' },
          { keys: 'Ctrl+Shift+S', label: 'Save as' },
          { keys: 'F2', label: 'Rename document' },
          { keys: 'Ctrl+Shift+P', label: 'Home screen & projects' },
          { keys: 'Ctrl+E', label: 'Export print PDF' },
          { keys: 'Ctrl+Q', label: 'Quit app' }
        ]
      },
      {
        title: 'Editing, view & navigation',
        body: 'Your most frequent studio actions:',
        shortcuts: [
          { keys: 'Ctrl+K', label: 'Command Palette' },
          { keys: 'Ctrl+Z / Ctrl+Y', label: 'Undo & redo' },
          { keys: 'Ctrl+F / Ctrl+H', label: 'Find & replace' },
          { keys: 'Ctrl+Shift+C', label: 'Text Cleanup wizard' },
          { keys: 'Ctrl+Enter', label: 'Insert page break' },
          { keys: 'Ctrl+1 / 2 / 3', label: 'Pages / Split / Editor' },
          { keys: 'Ctrl++ / - / 0', label: 'Zoom in, out & fit' },
          { keys: 'Ctrl+,', label: 'Open Settings' }
        ],
        tip: 'Inside this guide you can move between chapters using the Up/Down arrow keys in the sidebar, or press Esc to close.'
      }
    ]
  }
];

const SHORTCUT_TOKEN_RE = /(Ctrl\+Shift\+[A-Za-z]|Ctrl\+(?:Enter|[A-Za-z0-9,+\-]+)|F2|Esc)/g;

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
  private modal: ModalController;
  private navContainer!: HTMLElement;
  private contentPanel!: HTMLElement;
  private searchMetaEl!: HTMLElement;

  constructor(callbacks: UserGuideModalCallbacks) {
    this.callbacks = callbacks;
    this.element = el('div', 'tok-overlay tok-guide-overlay');

    this.modal = new ModalController(this.element, () => this.hide(), { closeOnBackdrop: true });

    i18n.onChange(() => {
      if (this.isVisible) this.render();
    });
  }

  public show(sectionId?: string): void {
    if (sectionId && GUIDE_SECTIONS.some((s) => s.id === sectionId)) {
      this.activeSectionId = sectionId;
    } else if (!GUIDE_SECTIONS.some((s) => s.id === this.activeSectionId)) {
      this.activeSectionId = GUIDE_SECTIONS[0].id;
    }
    this.isVisible = true;
    this.element.classList.add('tok-open');
    this.render();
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
