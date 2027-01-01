/**
 * AUTO-GENERATED from CHANGELOG.md by scripts/sync-changelog.mjs
 * DO NOT EDIT DIRECTLY. Update CHANGELOG.md in the project root instead.
 */
import { ChangelogEntry } from './types';

export const CHANGELOG_ENTRIES: ChangelogEntry[] = [
  {
    "version": "0.76.1",
    "releaseDate": "2027-01-01",
    "importance": "minor",
    "title": {
      "he": "תיקון צורת הדף בגמרא ובמקראות גדולות, שיפור בטיחות הגיבויים, איחוד ערוץ ההתקנה והסרת הגרסה הניידת (0.76.1)",
      "en": "Authentic Talmud & Mikraot Gedolot Layouts, Safer Rolling Backups, Unified Installer Updates & Bug Fixes (0.76.1)"
    },
    "summary": {
      "he": "גרסה יציבה המביאה דיוק אותנטי לצורת הדף של תלמוד בבלי ומקראות גדולות — הן בתצוגה החיה והן בייצוא ה-PDF; מחזקת את אמינות הגיבויים האוטומטיים בעת שמירת ספרים; מונעת הבהוב חלון רקע בעת בדיקת נעילת מסמך ב-Windows; מסירה את ערוץ הגרסה הניידת ומאחדת את העדכונים למתקין Windows הרשמי בלבד; ומחזקת את אמינות תהליך השחרור והחתימה הדיגיטלית.",
      "en": "Stable release delivering authentic Vilna Talmud and Mikraot Gedolot page layouts across both the live preview and PDF export; strengthening automatic backup safety during document saves; preventing brief console window flashes during lock checks on Windows; removing the legacy portable app update channel so updates use the official Windows installer exclusively; and improving release packaging and digital signing reliability."
    },
    "changes": [
      {
        "category": "typography",
        "text": {
          "he": "תיקון צורת הדף בתלמוד בבלי לפי מסורת דפוס וילנא — גשר פתיחה של 4 שורות מעל הטקסט המרכזי, מיקום נכון של רש\"י ותוספות משני הצדדים עם היפוך אוטומטי בין עמוד א' לעמוד ב', והרחבה מדורגת של טור הגמרא לאחר סיום הפירושים",
          "en": "Fixed Babylonian Talmud page layout to follow classic Vilna geometry — 4-line opening bridge above the central text, proper RTL Rashi and Tosafot side placement mirrored between recto and verso pages, and banded expansion once commentaries conclude"
        }
      },
      {
        "category": "typography",
        "text": {
          "he": "תיקון פריסת מקראות גדולות ב-4 טורים כך שטור ההערות מוצב כעמודה חיצונית ייעודית במקום לגלוש לאזור הערות שוליים בתחתית העמוד, תוך שמירה על חלוקה מדויקת של רוחבי הטורים ותצוגה מקדימה תואמת בממשק",
          "en": "Fixed 4-column Mikraot Gedolot layout so notes appear in their dedicated outer column instead of dropping to a bottom footnote band, while preserving custom column proportions and preview parity in the UI"
        }
      },
      {
        "category": "improvements",
        "text": {
          "he": "שיפור ייצוא PDF רב-טורי עם חיתוך מדויק לכל מסגרת ומרווח בטיחות קטן לניקוד וסימנים דיאקריטיים, למניעת גלישה וחפיפה בין עמודות סמוכות",
          "en": "Improved multi-column PDF export by clipping each frame to non-overlapping bounds with subtle padding for niqqud and diacritical marks so neighboring columns never bleed into each other"
        }
      },
      {
        "category": "improvements",
        "text": {
          "he": "הסרת ערוץ הגרסה הניידת (ZIP) ומיקוד מנגנון העדכון האוטומטי במתקין הרשמי של Windows בלבד, כולל חסימת קבצים שאינם קובצי התקנה בערוץ העדכון",
          "en": "Removed the legacy portable ZIP update channel so in-app updates exclusively use the official Windows installer and reject non-installer archives"
        }
      },
      {
        "category": "improvements",
        "text": {
          "he": "שיפור תהליך השחרור והחתימה הדיגיטלית כך שיישום שולחן העבודה ייחתם באופן תקין בעת בניית גרסאות רשמיות עם תעודת חתימה",
          "en": "Improved the release build and digital signing workflow so the desktop application executable is signed properly when official code-signing certificates are configured"
        }
      },
      {
        "category": "fixes",
        "text": {
          "he": "שיפור בטיחות הגיבויים המתגלגלים בעת שמירת קובץ ספר — התוכן החדש נכתב ונשמר במלואו לדיסק לפני סיבוב הגיבויים, וקובצי הגיבוי נשמרים תחת סיומת נפרדת הצמודה לשם הקובץ המלא כדי למנוע דריסת קובץ גיבוי חיצוני או התנגשות בין סוגי קבצים",
          "en": "Improved rolling backup safety when saving books — the new file is written and flushed before rotating previous backups, and backup files append their suffix to the full document name to avoid overwriting unrelated backup files or colliding across file types"
        }
      },
      {
        "category": "fixes",
        "text": {
          "he": "מניעת הבהוב קצר של חלון שורת פקודה ב-Windows בעת בדיקת קובץ נעילה ישן של מסמך",
          "en": "Prevented a brief console window flash on Windows when checking stale document lock files"
        }
      }
    ],
    "highlights": [],
    "badge": {
      "he": "צורת הדף מדויקת, גיבויים בטוחים יותר והתקנה אחידה",
      "en": "Authentic Tzurat HaDaf, Safer Backups & Unified Installer"
    }
  },
  {
    "version": "0.73.0",
    "releaseDate": "2026-12-31",
    "importance": "major",
    "title": {
      "he": "כלי סטודיו והפקת ספר חדשים, נקדן משודרג והעברת ניקוד בין גופנים, עיטורים ומסגרות מעוצבות, ושיפורי ממשק ו-PDF (0.73.0)",
      "en": "New Book & Studio Tools, Upgraded Vocalization & Font Mark Transfer, Custom Vector Ornaments & UI/PDF Upgrades (0.73.0)"
    },
    "summary": {
      "he": "גרסה ראשית המוסיפה מערך שלם של כלי הפקת ספר וסטודיו — הדמיית ספר תלת-ממדית ודפדוף, אשף כריכות, גיליונות דפוס, מפת איכות שורות, מייעל עימוד, קובץ הגהה למגיהים, מצב מיקוד וציר זמן גרסאות; מביאה שדרוג עמוק לניקוד האוטומטי כולל מנוע ניקוד נוירוני מקומי וכלי להעברת ניקוד וטעמי מקרא בין גופנים; מרחיבה את כלי העיצוב עם בורר גופנים אחיד, קישורים חכמים, תפריטי קליק-ימני מותאמים, עמודי הסכמה ועיטורי נרות זיכרון ומסגרות מעוצבות; מעבירה את בחירת השפה להגדרות עם זיהוי אוטומטי של שפת המערכת; ומשפרת משמעותית את איכות ה-PDF, הייבוא מ-Word, יציבות השמירה, נעילת הקבצים ותגובתיות הממשק.",
      "en": "Major release introducing a full suite of book production and studio tools — 3D book preview and flip viewer, cover wizard, print sheets, line quality map, layout optimizer, reviewer proof files, focus mode, and version timeline; major upgrades to offline vocalization including a local neural vocalizer and a font mark transfer builder; refined design tools with a unified font picker, smart hyperlinks, custom context menus, approbation pages, memorial candle ornaments, and custom frame borders; automatic system-language detection with in-app language settings; and substantial improvements to print PDF quality, Word import, file safety, and interface responsiveness."
    },
    "changes": [
      {
        "category": "features",
        "text": {
          "he": "הוספת כלי סטודיו והפקת ספר חדשים בממשק המשתמש — מפת איכות שורות לאיתור שורות צפופות או מתוחות, תצוגת דפדוף ספר, מצב מיקוד נקי לכתיבה, הכנת גיליונות דפוס, ציר זמן גרסאות למעקב אחר נקודות שמירה, ואשף עיצוב כריכות כולל ייצוא עם ברקוד ISBN",
          "en": "Added new studio and book production tools in the UI — line quality map for spotting tight or loose lines, book flip viewer, distraction-free focus mode, print sheet preparation, version timeline for tracking snapshots, and a cover design wizard with ISBN barcode export"
        }
      },
      {
        "category": "features",
        "text": {
          "he": "הוספת מייעל עימוד לשיפור איזון העמודים, יצירת קובץ הגהה למגיהים עם אפשרות להעברת הערות חוזרות, והדמיית ספר תלת-ממדית אינטראקטיבית",
          "en": "Added a layout optimizer for improving page balance, shareable proof files for reviewers with round-trip feedback notes, and an interactive 3D book preview"
        }
      },
      {
        "category": "features",
        "text": {
          "he": "הוספת מנוע ניקוד אוטומטי נוסף המבוסס על בינה מלאכותית ופועל מקומית לחלוטין ללא חיבור לאינטרנט, לצד שדרוג מקיף של הנקדן המובנה",
          "en": "Added an additional AI-based automatic vocalization engine that runs completely offline without internet access, alongside a major upgrade to the built-in vocalizer"
        }
      },
      {
        "category": "features",
        "text": {
          "he": "הוספת כלי העברת ניקוד וטעמי מקרא בין גופנים היוצר קובץ גופן תקני חדש, מתקין ומחיל אותו אוטומטית על המסמך",
          "en": "Added a font mark transfer tool that copies missing niqqud and cantillation marks into a new standard font file, installs it, and applies it automatically"
        }
      },
      {
        "category": "features",
        "text": {
          "he": "הוספת בורר גופנים משותף עם חיפוש מהיר ורשימת גופנים אחרונים בכל סרגלי הכלים, המפקח הצדדי וחלונות העריכה והייבוא",
          "en": "Added a shared font picker with instant search and recent fonts across toolbars, the side inspector, and editing and import dialogs"
        }
      },
      {
        "category": "features",
        "text": {
          "he": "החלפת תפריטי הקליק-ימני של המערכת בתפריטים מותאמים אישית למסך העבודה ולרשימת העמודים עם תפריט משנה לסימון טקסט, הוספת חלון קישורים חכמים וקישורים דו-כיווניים להערות שוליים, וכפתור הוספה ובקרות ישירות לתמונות כולל שקיפות והזחה",
          "en": "Replaced native right-click menus with custom desktop and page menus including a mark-as submenu, added smart hyperlinks and bidirectional footnote links, and added a direct image button with opacity and offset controls"
        }
      },
      {
        "category": "features",
        "text": {
          "he": "הרחבת כלי ספרי הקודש והעיטורים — הוספת סוג עמוד הסכמה, העלאת עיטורים ותמונות מותאמים אישית, עיטורי נרות זיכרון וקטוריים, עיטורי הפרדה וקטוריים אמיתיים עם עריכה מלאה ותאימות מלאה לייצוא PDF, ומסגרות עמוד פוליגונליות",
          "en": "Expanded sacred book and ornament tools — added an approbation page type, custom ornament and image uploads, memorial candle vector ornaments, editable true vector divider flourishes with PDF parity, and polygon frame borders"
        }
      },
      {
        "category": "features",
        "text": {
          "he": "העברת בחירת השפה (עברית ואנגלית) למסך ההגדרות בלבד וביטול חלון בחירת השפה במתקין, עם זיהוי אוטומטי של שפת המערכת — עברית במערכת בעברית, ואנגלית בכל שפה אחרת",
          "en": "Moved language selection (Hebrew and English) into Settings only and removed the installer language dialog, automatically detecting the system language (Hebrew on Hebrew systems, English otherwise)"
        }
      },
      {
        "category": "features",
        "text": {
          "he": "שיפורי חיבור לעוזר AI ולתוספים — הפרדת הגדרות ספקי AI ועדכון מודלי ברירת מחדל, הרשאות פעולה חד-פעמיות או זמניות עם יומן מעקב, כלי צפייה ואבחון עמוד לעוזרים חיצוניים, הרחבת תמיכה בתוספי ממשק והסרת מצב מגבלה מיותר",
          "en": "AI assistant and plugin enhancements — separated AI provider settings with updated default models, one-time or session permission prompts with an audit log, page preview and layout diagnostic tools for external assistants, expanded UI plugin compatibility, and simplified mode settings"
        }
      },
      {
        "category": "features",
        "text": {
          "he": "הוספת תשתית תרגום לא מקוון לצד שירותי התרגום החיצוניים, והצגת מצב זמינות הקישור המהיר של אוצריא/זית במסך ההגדרות הכלליות",
          "en": "Added offline translation infrastructure alongside external translation services, and displayed quick-link protocol availability status inside general settings"
        }
      },
      {
        "category": "typography",
        "text": {
          "he": "שדרוג עמוק של הנקדן המקומי — ניתוח הקשר משפט רחב יותר, הרחבת המילון לעברית יומיומית, רבנית וארמית, תבניות קמץ קטן, הבחנה בין מילים דו-משמעיות לפי הקשר תחבירי, ניקוד מילים לא מוכרות לפי בנייני פועל, שמירת דגש תחילי, תמיכה במילון אישי וטיפול בסימני עברית מיוחדים",
          "en": "Deep upgrade to the built-in vocalizer — broader sentence context analysis, expanded everyday, rabbinic, and Aramaic lexicons, qamats qatan stems, syntactic disambiguation of homographs, verb-pattern vocalization for unknown words, initial dagesh preservation, personal dictionary support, and special Hebrew mark handling"
        }
      },
      {
        "category": "typography",
        "text": {
          "he": "שיפור דיוק העימוד — פרופיל פתיחה של 4 שורות בסגנון גמרא, שימוש בחלופות גופן ליישור שורות, איזון משופר של יישור מלא ותיקון יישור גביע הפוך, צימוד הדוק יותר של הערות שוליים לעוגן, הגבלת הערות סיום לפי מקטע, שמירת עיצוב במעברי שורה ואות פתיח, גופן רש\"י כברירת מחדל ובדיקות איכות מקדימות",
          "en": "Typesetting accuracy improvements — Gemara 4-line opening profile, font justification alternates, balanced full justification and fixed inverted-goblet centering, tighter footnote-to-anchor coupling, section-scoped endnotes, preserved styling across line breaks and drop caps, default Rashi font, and layout preflight checks"
        }
      },
      {
        "category": "typography",
        "text": {
          "he": "שדרוג סגנונות וטקסט — תמיכה מלאה בסגנונות מבוססים, סגנונות מקוננים ודפוסי חיפוש מעוצבים, טעינת גופני חירום לפי כל תו חסר, ומניעת יצירת עמודים מיותרים או בעיות במספור עמודים ריקים",
          "en": "Style and text upgrades — full evaluation of based-on, nested, and pattern-based paragraph styles, per-character fallback fonts for missing glyphs, and improved blank-page and pagination accuracy"
        }
      },
      {
        "category": "improvements",
        "text": {
          "he": "שדרוג ייצוא ה-PDF לדפוס — תמיכה בפתיחה מהירה של קובצי PDF גדולים (Fast Web View), דיוק מוגבר בחיפוש ובהעתקת טקסט עברי מקובצי PDF, סימניות וקישורים מתוך קטעי טקסט, הדפסה מעל ופרופילי צבע, צבע שחור מלא לסגנונות הפרדה, גופני אוסף מרובי-סגנונות, מספור עמודים בכל סגנונות הגופן ושיפורי PDF/X ופענוח תמונות",
          "en": "Print PDF export upgrades — Fast Web View support for large PDFs, improved Hebrew text search and copy accuracy, clickable links extracted from styled spans, overprint and color profile enhancements, rich Registration black support, font collection face handling, consistent page-number fonts across numbering styles, and PDF/X and image decoding refinements"
        }
      },
      {
        "category": "improvements",
        "text": {
          "he": "שיפורי ייבוא וייצוא מסמכים — ייבוא Word מדויק יותר עם צבעי ערכת נושא, פיצול מקטעים, כותרות עמוד ראשון וזוגי, הערות מרובות פסקאות, עיצוב טבלאות, קו חוצה ותמיכה בקידוד עברי ישן (Windows-1255), וכן הטמעת נכסים מלאה בייצוא ספר דיגיטלי (EPUB3)",
          "en": "Document import and export improvements — richer Word import with theme colors, section splitting, first/even headers, multi-paragraph notes, table styling, strikethrough, and legacy Windows-1255 encoding support, plus full asset embedding in EPUB3 export"
        }
      },
      {
        "category": "improvements",
        "text": {
          "he": "שיפורי אמינות ושמירת מסמכים — נעילת קבצים למניעת עריכה כפולה עם שחרור נעילות ישנות אוטומטית, גיבויים מתגלגלים ושחזור טיוטות נפרד לכל מסמך, שינוי שם אמיתי של קובץ הספר ישירות ממדף הפתיחה, וזיהוי ושמירת פרטי כונני USB ברשימת הקבצים האחרונים",
          "en": "Document reliability improvements — file locking to prevent duplicate editing with automatic stale-lock recovery, rolling backups and per-document draft recovery, on-disk renaming straight from the welcome shelf, and USB drive detection and metadata persistence in recent projects"
        }
      },
      {
        "category": "improvements",
        "text": {
          "he": "שיפורי ממשק וחוויית שימוש — ליטוש כלי הסטודיו, מדף הפתיחה הריק וסרגל הקנבס, השלמת תרגום דו-לשוני בחלונות ושורת המצב, שדרוג עורך הטבלאות, אנימציית סגירה נקייה למפקח השמאלי תוך השארת מסילת האייקונים קבועה, ויומן אבחון מפורט לפעולות מבנה וייבוא",
          "en": "Interface and usability polish — refined new studio tool dialogs, empty shelf, and canvas toolbar, expanded bilingual coverage in dialogs and the status bar, upgraded table editor, smooth left-inspector collapse keeping the icon rail fixed, and structured logging for document structure and import actions"
        }
      },
      {
        "category": "performance",
        "text": {
          "he": "האצת העבודה ותגובתיות חלקה — טעינה מדורגת של מסמכים ארוכים, טעינת גופני מערכת לפי דרישה בלבד להאצת הפתיחה והקטנת צריכת הזיכרון, הרצת פעולות כבדות ברקע לשמירה על ממשק מגיב, ואיחוד בקשות עימוד חוזרות בזמן הקלדה וגלילה",
          "en": "Faster startup and smoother responsiveness — progressive loading for large documents, lazy on-demand system font loading to speed launch and lower memory usage, offloading heavy work off the main thread, and coalescing rapid typesetting requests"
        }
      },
      {
        "category": "fixes",
        "text": {
          "he": "תיקון תקלות ממשק — מניעת הבהוב בחלונות עריכה ושמירת מיקום גלילה ומיקוד, תיקון לחיצות שנבלעו בממשק, תיקון גודל אייקוני מסילה שמאלית ומניעת גלישת כפתורים בחלונית הניקוד, עטיפת תגיות ארוכות בחלונית השינויים והבהרת אזהרות תווים נדירים, ותיקוני סנכרון גופנים ותצוגה מקדימה",
          "en": "UI bug fixes — eliminated flicker in interactive dialogs while preserving scroll and focus, prevented swallowed clicks, aligned left-rail icon sizing and prevented button overflow in the vocalizer popover, wrapped long changelog pills and clarified rare-mark warnings, and fixed preview scaling and font synchronization"
        }
      },
      {
        "category": "fixes",
        "text": {
          "he": "תיקון יציבות ואבטחה — אימות חתימה דיגיטלית בעדכון האוטומטי של כלי שורת הפקודה, חיזוק הגנות במצב בטוח ובהגבלות תוספים, מניעת חפיפה של כותרות עם עיטורי מספור עמודים, ושיפורי דיוק בשינוי קבצים ובסנכרון מצב ביטול וביצוע מחדש",
          "en": "Stability and security fixes — enforced digital signature verification in the command-line auto-updater, hardened safe-mode and plugin boundary protections, prevented header overlap with page-number ornaments, and improved undo/redo synchronization and file update handling"
        }
      }
    ],
    "highlights": [
      {
        "id": "book-studio-tools",
        "icon": "book",
        "title": {
          "he": "הדמיית ספר תלת-ממדית, אשף כריכות, גיליונות דפוס וקובץ הגהה",
          "en": "3D Book Preview, Cover Wizard, Print Sheets & Reviewer Proof Files"
        },
        "description": {
          "he": "תצוגת דפדוף ספר, הדמיית תלת-ממד, יצירת כריכות עם ברקוד ISBN, מפת איכות שורות, מייעל עימוד, מצב מיקוד, ציר זמן גרסאות וקובץ הגהה נוח למגיהים.",
          "en": "Book flip viewer, 3D mockup preview, cover design wizard with ISBN barcode, line quality map, layout optimizer, focus mode, version timeline, and shareable reviewer proof files."
        },
        "badge": {
          "he": "כלי ספר וסטודיו",
          "en": "Book & Studio Tools"
        }
      },
      {
        "id": "vocalization-fonts",
        "icon": "zap",
        "title": {
          "he": "נקדן מקומי משודרג, ניקוד נוירוני לא מקוון והעברת ניקוד בין גופנים",
          "en": "Upgraded Offline Vocalization, Local Neural Engine & Font Mark Transfer"
        },
        "description": {
          "he": "דיוק גבוה יותר בהקשר משפט, מילון עברי וארמי מורחב וטיפול בקמץ קטן, לצד מנוע ניקוד אוטומטי מקומי נוסף וכלי להעתקת סימני ניקוד וטעמים לגופן תקני והחלתו אוטומטית.",
          "en": "Stronger sentence-context accuracy, expanded Hebrew and Aramaic lexicons, and qamats qatan handling, alongside an additional local neural vocalizer and a tool that builds and applies a standard font with copied marks."
        },
        "badge": {
          "he": "ניקוד וגופנים",
          "en": "Vocalization & Fonts"
        }
      },
      {
        "id": "ornaments-ui-polish",
        "icon": "layout",
        "title": {
          "he": "בורר גופנים אחיד, קישורים חכמים, עמודי הסכמה ועיטורים וקטוריים",
          "en": "Unified Font Picker, Smart Hyperlinks, Approbation Pages & Vector Ornaments"
        },
        "description": {
          "he": "בחירת גופנים מהירה עם חיפוש וגופנים אחרונים בכל התוכנה, תפריטי קליק-ימני מותאמים, בקרות תמונה ישירות, עיטורי נרות זיכרון, עמודי הסכמה, העלאת עיטורים אישיים ומסגרות מעוצבות.",
          "en": "Fast searchable font picker with recents across the app, custom right-click menus, direct image controls, memorial candle ornaments, approbation pages, custom ornament uploads, and decorative polygon frame borders."
        },
        "badge": {
          "he": "ממשק ועיצוב",
          "en": "UI & Design"
        }
      },
      {
        "id": "pdf-stability-safety",
        "icon": "shield",
        "title": {
          "he": "שיפורי PDF לדפוס, זיהוי שפה אוטומטי, נעילת קבצים ותגובתיות חלקה",
          "en": "Print PDF Upgrades, Auto Language Detection, File Locking & Smoother UI"
        },
        "description": {
          "he": "פתיחה מהירה של קובצי PDF גדולים, העתקת טקסט מדויקת, בחירת שפה מתוך ההגדרות בלבד, גיבויים מתגלגלים, נעילת מסמך מפני עריכה כפולה ומניעת לחיצות אבודות והבהוב חלונות.",
          "en": "Fast web viewing for large PDFs, accurate text copy and search, automatic OS language detection with settings-only switching, rolling backups, duplicate-edit file locking, and smoother flicker-free dialogs and clicks."
        },
        "badge": {
          "he": "דפוס, שפה ויציבות",
          "en": "Print, Language & Stability"
        }
      }
    ],
    "badge": {
      "he": "כלי הפקת ספר, נקדן מתקדם, עיטורים וקטוריים ושיפורי ממשק ודפוס",
      "en": "Book Production Tools, Advanced Vocalization, Vector Ornaments & UI/Print Upgrades"
    }
  },
  {
    "version": "0.72.2",
    "releaseDate": "2026-12-20",
    "importance": "patch",
    "title": {
      "he": "תיקון פתיחת חלון העדכון והשלמת זמינות תכונות AI ותרגום (0.72.2)",
      "en": "Fixed Blank Auto-Updater Window & Restored AI and Translation Capabilities (0.72.2)"
    },
    "summary": {
      "he": "גרסת תיקונים הפותרת תקלה שבה חלון העדכון האוטומטי נפתח ריק ולבן בעת לחיצה על הורדה והתקנה ב-Windows, ומחזירה זמינות מלאה להגדרות התרגום ובדיקת החיבור, לתשובות זורמות וכלי עזר בעוזר ה-AI, ולאישור פעולות עריכה של כלים חיצוניים בגרסת שולחן העבודה.",
      "en": "Patch release fixing an issue where the auto-updater window opened blank and white when clicking Download & Install on Windows, and restoring full availability of translation settings and connection testing, streaming responses and tools in the AI assistant, and external tool write approval in the desktop app."
    },
    "changes": [
      {
        "category": "fixes",
        "text": {
          "he": "תיקון תקלה שבה חלון העדכון האוטומטי נפתח ריק ולבן ונתקע לאחר לחיצה על \"הורדה והתקנה\" ב-Windows, כך שמד ההתקדמות ופרטי ההורדה מוצגים מיידית ובאופן תקין",
          "en": "Fixed an issue where the auto-updater window opened blank and unresponsive after clicking Download & Install on Windows, so download details and progress now display immediately"
        }
      },
      {
        "category": "improvements",
        "text": {
          "he": "התאמת צבע הרקע של חלון העדכון למצב התצוגה הבהיר או הכהה, מיקוד אוטומטי בחלון העדכון ומעבר חלק יותר בעת סגירת החלון הראשי לתהליך ההתקנה",
          "en": "Matched the updater window background to the active light or dark theme, focused the updater window automatically, and smoothed the transition when closing the main window for installation"
        }
      },
      {
        "category": "fixes",
        "text": {
          "he": "השלמת הזמינות בגרסת שולחן העבודה של הגדרות התרגום ובדיקת החיבור לשירות, תשובות זורמות והרצת כלי עזר בעוזר ה-AI, ואישור פעולות עריכה מכלים חיצוניים",
          "en": "Restored desktop availability for translation settings and connection testing, streaming AI assistant responses and helper tools, and approval prompts for external tool edits"
        }
      }
    ],
    "highlights": [],
    "badge": {
      "he": "תיקון חלון העדכון האוטומטי והשלמת זמינות כלים בגרסת שולחן העבודה",
      "en": "Auto-Updater Window Fix & Desktop Capability Sync"
    }
  },
  {
    "version": "0.72.1",
    "releaseDate": "2026-12-20",
    "importance": "major",
    "title": {
      "he": "עוזר AI מובנה עם פאנל צד, מדף ספרים עם כריכות עור, שדרוג סרגל העורך, תרגום חיצוני ותרגום מלא של הממשק (0.72.1)",
      "en": "Built-in AI Side Panel, Leather-Bound Welcome Shelf, Upgraded Editor Toolbar, External Translation & Full Bilingual Polish (0.72.1)"
    },
    "summary": {
      "he": "גרסה ראשית המציגה עוזר AI מובנה בפאנל צד עם תמיכה בספקי ענן ומודלים מקומיים, הגנה על שמות קודש וחיבור לעוזרים חיצוניים; שדרוג עמוק למסך הפתיחה עם כריכות עור ומראה אמיתי של עטיפת הספר; סרגל כלים משופר בעורך הטקסט ושורת מצב מאורגנת יותר; מעבר לתרגום חיצוני מדויק יותר בעברית ובאנגלית עם שמירה מוצפנת של המפתח; תרגום מלא של כל חלונות התוכנה והמדריך לעברית ולאנגלית; דיווח תקלות ידידותי בשפה פשוטה ושחזור לאחר סגירה לא תקינה; ושיפורים משמעותיים באיכות צבעי הדפוס ב-PDF, במהירות העבודה ובאבטחה.",
      "en": "Major release introducing a built-in AI side panel with cloud and local model support, sacred-name protection, and external assistant connectivity; a refreshed welcome shelf featuring leather-bound book covers and live cover previews; an upgraded text editor toolbar and reorganized status bar; external API translation for Hebrew and English with encrypted key storage; complete Hebrew and English localization across dialogs and the user guide; plain-language error messages with crash recovery and problem reporting; and major improvements to print PDF color accuracy, performance, and security."
    },
    "changes": [
      {
        "category": "features",
        "text": {
          "he": "עוזר AI חדש המוצג בפאנל צד קבוע לצד המסמך, כולל תגובות זורמות בזמן אמת, תמיכה בספקי ענן נוספים לצד מודלים מקומיים, כלי עזר לא מקוונים, חלוקה חכמה של קטעים ארוכים, הגנה אוטומטית על שמות קודש וחיבור מקומי מאובטח לעבודה עם עוזרי AI חיצוניים",
          "en": "New AI assistant docked in a persistent side panel with real-time streaming responses, additional cloud providers alongside local models, offline helper tools, smart chunking for long passages, automatic sacred-name protection, and secure local access for external assistants"
        }
      },
      {
        "category": "features",
        "text": {
          "he": "עדכון מערכת התרגום לשימוש בשירות תרגום חיצוני איכותי לעברית ולאנגלית במקום המילון המוגבל המובנה, כולל שמירה מוצפנת של מפתח הגישה ואפשרות לתרגום מסמכים וקטעים בצורה בטוחה",
          "en": "Updated translation to use an external Hebrew/English translation service instead of the limited built-in dictionary, with encrypted key storage and streamlined document and paragraph translation"
        }
      },
      {
        "category": "features",
        "text": {
          "he": "עיצוב מחדש של מדף הספרים במסך הפתיחה עם כריכות עור תורניות והצגת עטיפת הספר האמיתית, איחוד כפתור פתיחת ויצירת ספר, הוספת קישורים מסודרים בתחתית מסך הפתיחה ואפשרות לפתיחת ספר קיים ישירות מתוך אשף יצירת ספר חדש",
          "en": "Redesigned welcome shelf displaying bound leather-style book covers and real document covers, consolidated book action button, organized footer actions, and an option to open an existing book directly from the new book wizard"
        }
      },
      {
        "category": "features",
        "text": {
          "he": "שדרוג סרגל הכלים בעורך הטקסט — תפריטים קופצים ברורים, בחירת גודל גופן חופשית, שורת משנה מסודרת, אייקונים מלוטשים, ניגודיות קריאה יותר, תיקון איפוס צבע ושמירה מדויקת על כל סוגי היישור",
          "en": "Upgraded text editor toolbar — cleaner popovers, free font size entry, organized secondary bar, refined icons, improved readability contrast, fixed color reset, and preserved special alignment modes"
        }
      },
      {
        "category": "features",
        "text": {
          "he": "ארגון מחדש של שורת המצב בתחתית התוכנה (בגובה 36 פיקסלים) עם חיווי ברור לבדיקת דפוס וכפתורי פעולה שימושיים, פקדי חלון אחידים עם מצב הגדלה ושחזור, פונט סריף מעודן לשם המותג ותווית טקסט ברורה יותר בכפתור העדכונים",
          "en": "Reorganized 36px bottom status bar with a print-check status pill and quick utility actions, unified window controls with maximize/restore state, refined brand serif lettering, and clearer optional labeling on the updates button"
        }
      },
      {
        "category": "features",
        "text": {
          "he": "תצוגה מלאה של כותרות רצות בעמודים, מתן בקרות מלאות ואמיתיות בכל שלבי אשף העיצוב, ושיפורי תפעול במעבר בין מצבי עבודה ופתיחת/סגירת חלוניות",
          "en": "Live rendering of running headers on pages, full working controls across every step of the design wizard, and smoother transitions between workspace views and collapsible panels"
        }
      },
      {
        "category": "features",
        "text": {
          "he": "חלון דיווח תקלות חדש עם העתקת יומן אבחון בלחיצה ופרטים טכניים מתקפלים, תרגום הודעות שגיאה טכניות לשפה פשוטה וברורה, והצגת הודעת שחזור ידידותית לאחר סגירה לא תקינה או קריסה",
          "en": "New problem report dialog with one-click diagnostic log copying and collapsible technical details, plain-language error messages instead of raw system text, and a friendly recovery prompt after an unexpected exit or crash"
        }
      },
      {
        "category": "features",
        "text": {
          "he": "תרגום והשלמה דו-לשונית מלאה (עברית ואנגלית) בכל חלונות התוכנה — כולל סרגל חיפוש והחלפה, חלון העדכון האוטומטי, חלונית תווים מיוחדים, ערכות צבע וקטלוגים — וכן עדכון מקיף של מדריך המשתמש המובנה",
          "en": "Complete bilingual Hebrew and English localization across dialogs — including find and replace, the auto-updater window, glyph palette, themes, and catalogs — alongside a refreshed built-in user guide"
        }
      },
      {
        "category": "improvements",
        "text": {
          "he": "שיפור איכות הפקת ה-PDF והצבע לדפוס — טבלאות צבע מותאמות לכל פרופיל, המרה מדויקת יותר לצבעי דפוס CMYK, הטמעת גופנים וצבעים בטבלאות, תיקוני צבע לקובצי PDF/X-1a, חילוץ וקטורי משופר ומפענח תמונות מובנה עם גיבוי לזיהוי טקסט",
          "en": "Print PDF and color quality upgrades — per-profile color conversion tables, more accurate CMYK handling, embedded table fonts and colors, PDF/X-1a color fixes, enhanced vector extraction, and a built-in image decoder with OCR fallback"
        }
      },
      {
        "category": "improvements",
        "text": {
          "he": "שיפורים בביצועים ובמהירות התגובה — פתיחה מהירה יותר בזכות טעינה יעילה ושמירת גופני ברירת מחדל בזיכרון, ניהול זיכרון חכם יותר בעימוד ובתצוגה, והקפדה על ערכת ברירת המחדל הבהירה והחמה ללא ערכות מיותרות",
          "en": "Performance and responsiveness improvements — faster launch through cached default fonts, tighter memory handling during layout and display, and streamlined styling centered on the warm light default theme"
        }
      },
      {
        "category": "fixes",
        "text": {
          "he": "תיקוני עימוד וטקסט — תיקון מקרים שבהם שני אזורי הערות שוליים גרמו לעמוד ריק והוספת דרך חזרה למבנה יחיד, יישור מדויק של שורות לצד חלון אות פתיח והבלטת אות פתיח בגודל טקסט, ותיקון הגהה לשמות קודש מנוקדים, תמונות בטורים, פעולות ביטול ויצירת עמודים זוגיים ואי-זוגיים",
          "en": "Typesetting and text fixes — resolved blank pages caused by dual footnote sections with a way back to a single section, aligned lines properly beside opening-word windows and bolded text-size opening words, and fixed vocalized sacred-name checks, column images, undo styling, and odd/even page breaks"
        }
      },
      {
        "category": "fixes",
        "text": {
          "he": "תיקוני חלונות, אבטחה ויציבות — מניעת חיתוך וחפיפה בחלונות צפים ושיפור גלילה ומיקוד במודאלים, הגנה מוגברת מפני קבצים פגומים או כבדים מדי בייבוא וייצוא, שיפור יציבות העדכון האוטומטי והרשאות הגישה, וחלון ניסיון חוזר ברור אם רכיב התצוגה של המערכת אינו זמין בהפעלה",
          "en": "Dialog, security, and stability fixes — improved centering, scrolling, overflow, and focus across dialogs, stronger limits against corrupted or oversized files during import and export, hardened auto-update and key protection, and a clear retry prompt if the system display component is unavailable on launch"
        }
      }
    ],
    "highlights": [
      {
        "id": "ai-assistant-panel",
        "icon": "zap",
        "title": {
          "he": "עוזר AI משולב בפאנל צד עם תמיכה במספר ספקים",
          "en": "Docked AI Assistant Side Panel with Multi-Provider Support"
        },
        "description": {
          "he": "תשובות זורמות בזמן אמת, תמיכה במודלים מקומיים ובענן, חלוקה חכמה לטקסטים ארוכים, שמירה על שמות קודש ואפשרות לחיבור כלים חיצוניים בצורה מאובטחת.",
          "en": "Real-time streaming responses, support for local and cloud models, smart chunking for long texts, sacred-name protection, and secure local connection for external assistants."
        },
        "badge": {
          "he": "עוזר AI",
          "en": "AI Assistant"
        }
      },
      {
        "id": "welcome-covers-studio",
        "icon": "book",
        "title": {
          "he": "כריכות ספרי קודש אמיתיות, שורת מצב חדשה ופקדי חלון אחידים",
          "en": "Realistic Book Covers, Reorganized Status Bar & Unified Controls"
        },
        "description": {
          "he": "מדף ספרים עם כריכות עור ותצוגת שער אמיתית, כפתורים מאורגנים בתחתית מסך הפתיחה, גישה מהירה לבדיקת דפוס ולפתיחת ספר קיים מתוך האשף.",
          "en": "Welcome shelf with leather-bound book spines and real cover previews, clean footer actions, quick print-check indicator, and opening an existing book straight from the wizard."
        },
        "badge": {
          "he": "מסך פתיחה ועיצוב",
          "en": "Welcome & Studio UI"
        }
      },
      {
        "id": "editor-toolbar-layout",
        "icon": "layout",
        "title": {
          "he": "סרגל כלים משודרג בעורך הטקסט, כותרות רצות ואשף מלא",
          "en": "Upgraded Editor Toolbar, Running Headers & Complete Wizard Controls"
        },
        "description": {
          "he": "תפריטים קופצים נוחים, בחירת גודל גופן חופשית, ניגודיות ברורה יותר, כותרות רצות מדויקות בתצוגה, ושיפורי אות פתיח והערות שוליים.",
          "en": "Convenient popovers, free font sizing, sharper contrast, accurately drawn running headers, refined opening-word windows, and improved footnote section controls."
        },
        "badge": {
          "he": "עורך ועימוד",
          "en": "Editor & Layout"
        }
      },
      {
        "id": "localization-diagnostics",
        "icon": "shield",
        "title": {
          "he": "הודעות שגיאה בשפה פשוטה, שחזור מקריסות ותרגום מלא לממשק",
          "en": "Plain-Language Errors, Crash Recovery & Full Bilingual UI"
        },
        "description": {
          "he": "חלון דיווח תקלות עם העתקת יומן מהירה, התראה על סגירה לא תקינה, תרגום מלא לכל חלונות התוכנה, שיפורי PDF לדפוס והאצת פתיחה ושמירה.",
          "en": "Problem report dialog with one-click log copying, unclean exit recovery prompt, complete Hebrew/English localization, richer print PDF colors, and faster startup."
        },
        "badge": {
          "he": "אבחון ויציבות",
          "en": "Diagnostics & Stability"
        }
      }
    ],
    "badge": {
      "he": "עוזר AI משולב, כריכות ספרים, שדרוג עורך הטקסט, תרגום בענן ואבחון תקלות",
      "en": "Integrated AI Assistant, Bound Book Covers, Editor Toolbar Upgrade, Cloud Translation & Diagnostics"
    }
  },
  {
    "version": "0.61.1",
    "releaseDate": "2026-12-14",
    "importance": "major",
    "title": {
      "he": "עורך טקסט חדש, מיקוף עברי וטיפוגרפיה מתקדמת, תמיכת PDF מלאה בצבע וסימניות, שיפורי נקדן וממשק עבודה מלוטש (0.61.1)",
      "en": "New Rich Text Editor, Hebrew Hyphenation & Advanced Typography, Full Print PDF Color & Outlines, Nakdan & UI Polish (0.61.1)"
    },
    "summary": {
      "he": "גרסה ראשית המביאה שדרוג עמוק בחוויית הכתיבה, העימוד והדפוס: עורך טקסט מהיר עם תמיכה דו-כיוונית מלאה, תצוגה מפוצלת ומעקב שינויים; מנוע מיקוף חכם לעברית וללטינית, שוליים אופטיים, רשימות והערות סיום; ייצוא PDF עם פרופילי צבע ICC, סימניות ותמיכה בגופני OpenType ואוספי גופנים; שיפורי דיוק בניקוד האוטומטי כולל קמץ קטן; ממשק משתמש נקי ומהיר יותר עם מגירות צד, ידיות עריכה ישירות על הדף, תאריך עברי במסך הפתיחה ועדכונים אוטומטיים ברקע.",
      "en": "Major release delivering deep upgrades across writing, typesetting, and print production: a faster rich text editor with full bidirectional support, split book view, and track changes; smart Hebrew and Latin hyphenation, optical margins, lists, and endnotes; PDF export with ICC color profiles, clickable outlines, and OpenType CFF/TTC font support; enhanced automatic nikud with qamats qatan; and a cleaner, faster UI with docked side drawers, interactive canvas drag handles, Hebrew date on the welcome screen, and background auto-updates."
    },
    "changes": [
      {
        "category": "features",
        "text": {
          "he": "עורך טקסט משודרג ומהיר יותר עם תמיכה דו-כיוונית אוטומטית בעברית ובאנגלית, קיצורי מקשים תואמי Word למעבר כיוון פסקה, הדגשת הפסקה הפעילה, סינון הדבקה נקי ממסמכי Word ודפדפנים, והצגת תווים נסתרים",
          "en": "Upgraded, faster rich text editor with automatic Hebrew/English bidirectional isolation, Word-compatible RTL/LTR shortcuts, active paragraph highlighting, clean HTML/Word paste filtering, and Show Invisibles mode"
        }
      },
      {
        "category": "features",
        "text": {
          "he": "כלי עריכה מתקדמים — תמיכה במעקב אחר שינויים, הערות צד בעורך, שרשור תיבות טקסט מקושרות, חיפוש והחלפה עם תמיכה בביטויי GREP ובעיצוב, וחלונית תווים מיוחדים לבחירת סימנים וגליפים",
          "en": "Advanced editing tools — Track Changes revision marks, editor side comments, linked text frame chaining, GREP and formatting find-and-replace, and a dedicated Glyph Palette modal"
        }
      },
      {
        "category": "features",
        "text": {
          "he": "תצוגת ספר מפוצלת לעבודה במקביל על הטקסט ועל העימוד, מצבי עבודה מפושטים (כתיבה ועימוד), ומגירות צד קבועות שאינן מסתירות את תצוגת העמוד",
          "en": "Split Book View for simultaneous writing and layout inspection, streamlined Writing and Typesetting workspace modes, and non-blocking docked side drawers alongside the page canvas"
        }
      },
      {
        "category": "features",
        "text": {
          "he": "מערכת מיקוף חכמה לעברית (כולל מקפים ושמירה על שמות קודש) ולאנגלית/לטינית, שוליים אופטיים, הרחבת אותיות עדינה ליישור שורות, מתיחת אותיות ד' ו-כ' ובקרות טיפוגרפיה ומסורה מפורטות",
          "en": "Smart hyphenation engine for Hebrew (with maqaf and sacred-name protection) and Latin text, optical margin protrusion, subtle glyph scaling, Dalet/Kaf stretch letters, and granular masoretic typography controls"
        }
      },
      {
        "category": "features",
        "text": {
          "he": "הרחבת אפשרויות הפריסה — גלישת טקסט סביב תמונות צפות, רשימות ממוספרות ומסומנות כולל אותיות וגימטריה, הערות סיום בסוף מקטע או בסוף ספר, תפריט הוספת עמודי הקדשה והפרדה, ועריכת מסגרות בצורות חופשיות ובצורת L",
          "en": "Expanded layout capabilities — text wrap around floating images, structured lists (bullets, numbers, Hebrew letters, gematria), section/book endnotes, dedication and divider pages insertion, and L-shape/polygon frame editing"
        }
      },
      {
        "category": "features",
        "text": {
          "he": "ידיות גרירה אינטראקטיביות על הדף לשינוי שוליים ומסגרות עם תצוגת מידות חיה במילימטרים ובנקודות, זיהוי גלישת טקסט ממסגרות עם סמן חיווי לחיץ, ותמיכה ביישור תמונות אמיתי וכותרות רצות בתצוגה המקדימה",
          "en": "Interactive canvas drag handles for margins and frames with live mm/pt readouts, frame overset text detection with an interactive overflow badge, and real image previews and positioned running headers on the page canvas"
        }
      },
      {
        "category": "features",
        "text": {
          "he": "שדרוג ייצוא ה-PDF — תמיכה בפרופילי צבע ICC מוטמעים וחיצוניים ואפשרות Soft Proofing בחלון הייצוא, יצירת סימניות וקישורים לחיצים לתוכן עניינים ולהפניות, תמיכה בגופני OpenType CFF/CFF2 ובאוספי גופנים, והדגשה או הטיה סינתטית כשאין משקל מתאים",
          "en": "PDF export upgrades — embedded and external ICC color profiles with Soft Proofing export options, clickable PDF bookmarks and links for TOC and cross-references, OpenType CFF/CFF2 and font collection support, and synthetic bold/italic when a font face is unavailable"
        }
      },
      {
        "category": "features",
        "text": {
          "he": "שיפורים בניקוד האוטומטי (הנקדן) — סימון קמץ קטן, שיפור זיהוי סמיכויות והקשר משפט, שמירה על אותיות כתיב מלא ללא השמטת ו' ו-י', ניווט מהיר בין מילים ומקרא עריכה נוח בחלון הניקוד",
          "en": "Automatic nikud improvements — qamats qatan marking, clause-bounded construct and context disambiguation, full preservation of ktiv male base letters, quick word navigation, and an improved editing legend"
        }
      },
      {
        "category": "improvements",
        "text": {
          "he": "שיפור מהירות וזרימת עבודה — פתיחה מיידית של חלון התוכנה תוך טעינת גופני מערכת ברקע, עימוד חלקי מהיר בעריכת פסקה בודדת, הצגת תאריך עברי ושעה במסך הפתיחה, פס כותרת קומפקטי יותר, וארגון התפריט העליון לתתי-תפריטים ברורים",
          "en": "Speed and workflow improvements — instant window launch with deferred background font loading, incremental single-paragraph typesetting, Hebrew date and time display on the welcome screen, compact window title bar, and organized categorized submenus"
        }
      },
      {
        "category": "improvements",
        "text": {
          "he": "בדיקת עדכונים אוטומטית ברקע עם חלון התקדמות ייעודי נקי, עדכון עצמי אוטומטי גם לכלי שורת הפקודה, רשימת 5 קבצים אחרונים ופעולות מהירות בשורת המשימות של Windows, ושילוב תוספי ההגהה והגנת שמות קודש בממשק",
          "en": "Background auto-update checks with a clean progress-only updater window, automatic CLI self-updater, curated 5-item Windows taskbar Jump List, and GUI integration for sacred-name and acronym proofreading plugins"
        }
      },
      {
        "category": "fixes",
        "text": {
          "he": "תיקוני ממשק, תאימות ואבטחה — תיקון ניגודיות וצבעי כפתורים וחלונות, מניעת חיתוך תפריטים צפים והסתרת סרגלים, תיקון שמירת הגדרות ייבוא Word, תיקון התנגשות קיצור Ctrl+I, הקשחת בדיקות אבטחה בקבצים ובתוספים, ותיקון סגירת התוכנה ממסך הפתיחה",
          "en": "UI, compatibility, and security fixes — improved button and modal theme contrast, prevented floating submenu clipping, preserved Word layout details on import, fixed Ctrl+I shortcut conflict, hardened file/plugin security boundaries, and fixed closing the app from the welcome screen"
        }
      }
    ],
    "highlights": [
      {
        "id": "rich-editor-split",
        "icon": "book",
        "title": {
          "he": "עורך טקסט חדש, תצוגה מפוצלת ומעקב שינויים",
          "en": "New Rich Text Editor, Split View & Track Changes"
        },
        "description": {
          "he": "עריכה מהירה עם קיצורי כיוון תואמי Word, סינון הדבקה נקי, חיפוש GREP, חלונית תווים מיוחדים, הערות צד ותצוגה מפוצלת לכתיבה לצד עימוד.",
          "en": "Fast editing with Word-style direction shortcuts, clean paste filtering, GREP find-and-replace, glyph palette, side comments, and split writing/typesetting view."
        },
        "badge": {
          "he": "כתיבה ועריכה",
          "en": "Writing & Editing"
        }
      },
      {
        "id": "typography-hyphenation",
        "icon": "layout",
        "title": {
          "he": "מיקוף עברי ולועזי, שוליים אופטיים, רשימות והערות סיום",
          "en": "Hebrew & Latin Hyphenation, Optical Margins, Lists & Endnotes"
        },
        "description": {
          "he": "מיקוף מילים חכם תוך הגנה על שמות קודש, גלישת טקסט סביב תמונות, רשימות בגימטריה, הערות סיום וידיות גרירה ישירות על הדף.",
          "en": "Smart hyphenation protecting sacred names, text wrap around floating images, Hebrew/gematria lists, endnotes, and interactive page drag handles."
        },
        "badge": {
          "he": "טיפוגרפיה ועימוד",
          "en": "Typography & Layout"
        }
      },
      {
        "id": "pdf-fonts-nakdan",
        "icon": "zap",
        "title": {
          "he": "פרופילי צבע ICC, סימניות PDF ודיוק מוגבר בניקוד האוטומטי",
          "en": "ICC Color Profiles, PDF Bookmarks & Enhanced Automatic Nikud"
        },
        "description": {
          "he": "ייצוא PDF לדפוס עם פרופילי ICC והגהה רכה, קישורים וסימניות לחיצות, תמיכה בגופני OpenType CFF/TTC, סימון קמץ קטן ושמירת כתיב מלא בניקוד.",
          "en": "Print PDF export with ICC profiles and soft proofing, clickable bookmarks, OpenType CFF/TTC support, qamats qatan marking, and base-letter preservation in nikud."
        },
        "badge": {
          "he": "PDF ונקדן",
          "en": "PDF & Nakdan"
        }
      },
      {
        "id": "ui-performance-updater",
        "icon": "shield",
        "title": {
          "he": "ממשק עבודה מלוטש, פתיחה מיידית ועדכונים אוטומטיים",
          "en": "Polished UI, Instant Startup & Background Auto-Updater"
        },
        "description": {
          "he": "מגירות צד לא-חוסמות, מסך פתיחה עם תאריך עברי, טעינת גופנים ברקע להאצת הפתיחה, חלון עדכון נקי ורשימת קבצים אחרונים בשורת המשימות.",
          "en": "Non-blocking docked drawers, welcome screen with Hebrew date, background font loading for instant startup, clean update progress window, and Windows taskbar Jump List."
        },
        "badge": {
          "he": "ממשק וביצועים",
          "en": "UI & Performance"
        }
      }
    ],
    "badge": {
      "he": "שדרוג עורך הטקסט, עימוד תורני מתקדם, PDF לדפוס וממשק עבודה משופר",
      "en": "Upgraded Text Editor, Advanced Typesetting, Print PDF & Refined UI"
    }
  },
  {
    "version": "0.57.6",
    "releaseDate": "2026-12-10",
    "importance": "major",
    "title": {
      "he": "מנוע ייבוא DOCX מקומי, אינטגרציית אוצריא, תרגום אופליין, עמודי אב, טבלאות ותמונות מתקדמות, EPUB3, OCR והשוואת גרסאות (0.57.6)",
      "en": "Native Rust DOCX Importer, Otzaria Integration, Offline Translation, Master Pages, Advanced Tables & Images, EPUB3, OCR & Visual Diff (0.57.6)"
    },
    "summary": {
      "he": "גרסה ראשית המרחיבה את יכולות העיבוד, העימוד והייצוא של המערכת: מנוע ייבוא DOCX ילידי ב-Rust, אינטגרציה מלאה עם אוצריא לאימות וקישור מראי מקומות, מנוע תרגום אופליין (עברית, ארמית ואנגלית) משמר עיצוב ל-DOCX ו-PDF, עמודי אב וכותרות רצות דינמיות, עריכת טבלאות ותמונות מתקדמת, תוכן עניינים ומפתח תורני אוטומטיים, ייצוא EPUB3 RTL, זיהוי טקסט אופליין (OCR), השוואת טיוטות ויזואלית, זירת תבניות ותוספים קהילתית ושיפורי ממשק ומתקין.",
      "en": "Major release expanding document processing, typesetting, and export: native Rust DOCX importer, full Otzaria integration for citation linking and batch verification, layout-preserving offline Hebrew/Aramaic/English translation for documents, DOCX, and PDF, Master Pages with inheritance and dynamic running headers, advanced table spans and image wrapping, automatic TOC and Torah index appendix, RTL EPUB3 export, offline Hebrew/Aramaic OCR, page-by-page Visual Diff, community templates/GREP/plugins marketplace, and UI/installer refinements."
    },
    "changes": [
      {
        "category": "features",
        "text": {
          "he": "מנוע ייבוא DOCX ילידי ב-Rust (`tok-engine-service`, `tok-cli`, `tok-desktop`) המבוסס על `quick-xml` וממפה סגנונות, מספור גימטריה עברי, טבלאות (`gridSpan`, `vMerge`, `bidiVisual`), הערות שוליים וסיום, תמונות, מקטעים, כותרות, שינויים עוקבים ותיבות טקסט עם דו\"ח אבחון `ImportReport`",
          "en": "Native Rust DOCX importer (`tok-engine-service`, `tok-cli`, `tok-desktop`) using streaming `quick-xml` to map styles, Hebrew Gematria numbering, native tables (`gridSpan`, `vMerge`, `bidiVisual`), footnotes/endnotes, images, sections, headers/footers, tracked changes, and text boxes with `ImportReport` diagnostics"
        }
      },
      {
        "category": "features",
        "text": {
          "he": "אינטגרציית אוצריא מלאה — זיהוי מראי מקומות תורניים, חלונית `OtzariaService` לבחירת התאמות, קישור קבוע במודל המסמך (`CharacterFormat`), זיהוי התקנת אוצריא ופתיחה בקישור עמוק, תפריט הקשר ואימות אצווה עם דו\"ח מקורות שגויים",
          "en": "Full Otzaria integration — Hebrew/Torah reference detection engine, `OtzariaService` match modal, persistent `CharacterFormat` link metadata, desktop installation detection and deep-link launcher, context menu/status bar UI, and batch citation verification report"
        }
      },
      {
        "category": "features",
        "text": {
          "he": "מנוע תרגום אופליין ב-`tok-core` וב-`tok-engine-service` (עברית, ארמית ואנגלית) עם ניתוח מורפולוגי, מילונים מובנים, עיבוד מקבילי ב-`rayon`, שמירת `TextSpan`, ותרגום קבצי DOCX ו-PDF תוך שמירת XML ופריסה דרך `TranslateModal`",
          "en": "Offline translation engine in `tok-core` and `tok-engine-service` (Hebrew, Aramaic, English) with morphology, embedded lexicons, `rayon` parallel batching, `TextSpan` preservation, and layout-preserving DOCX/PDF translation via `TranslateModal`"
        }
      },
      {
        "category": "features",
        "text": {
          "he": "עמודי אב (`Master Pages`) עם ירושה ושילוב במנוע העימוד, כותרות רצות דינמיות לפי טווחי סמנים וצדדי עמוד (Recto/Verso), תוכן עניינים אוטומטי ומפתח תורני אוטומטי (מקורות, אישים ונושאים)",
          "en": "Master Pages model with inheritance and engine integration, dynamic running headers with marker ranges and recto/verso resolution, automatic TOC modal and engine wiring, and automatic Torah index appendix (sources, persons, topics)"
        }
      },
      {
        "category": "features",
        "text": {
          "he": "הרחבת טבלאות ותמונות — מיזוג תאים, כותרות טבלה חוזרות ועורך טבלאות RTL; חיתוך, סיבוב, מסגרת, מרווח וגלישת טקסט סביב תמונות; ייצוא EPUB3 RTL תקני עם ניקוד והערות לחיצות; OCR אופליין לעברית/ארמית ב-`tok-layout-analyzer`; השוואת טיוטות ויזואלית (Visual Diff); וזירת תבניות, מתכוני GREP ותוספים קהילתיים",
          "en": "Advanced tables (cell merge spans, repeating header rows, RTL editor UI) and images (crop, rotation, border, standoff, text wrapping); standards-compliant RTL EPUB3 export with nikud and clickable footnotes; offline Hebrew/Aramaic OCR in `tok-layout-analyzer`; page-by-page Visual Diff; and community templates, GREP recipes, and plugins marketplace modal"
        }
      },
      {
        "category": "typography",
        "text": {
          "he": "אות פתיח / מילת פתיח בכל פסקה עם חלון מיושר בטורים מרובים, מרכוז שורה אחרונה, מניעת מתיחת שורה לפני מעבר שורה ידני, טעינת קובצי `.otf` מתיקיות הגופנים במערכת וסנכרון תצוגת עמוד RTL עם המנוע",
          "en": "Opening word / drop cap per paragraph with multi-column window alignment, center-last-line engine wiring, no stretching before manual line breaks, system `.otf` font loading, and RTL page view sync with engine layout"
        }
      },
      {
        "category": "improvements",
        "text": {
          "he": "שדרוג סביבת העבודה והממשק — פס כותרת ייעודי לחלון עם אייקון ופקדי חלון, מסך פתיחה עם מדף ספרים ואשף אימות, מפקח דו-מצבי שלב-אחר-שלב, סיור מודרך (`GuidedTour`), סרגל במה צף ובורר יחידות, לוח הגהה מאוחד (Rust/JS) עם מילון ארמי/ר\"ת, חלונית עדכון קומפקטית עם התקנה והפעלה מחדש ישירות, ועדכון רישיון `TOK-NCCL v1.4`",
          "en": "Workspace and UI refinements — studio window title bar with controls, welcome start shelf and validated New Book wizard, dual-mode step-by-step inspector, first-run `GuidedTour`, floating stage bar and unit switcher, unified Rust/JS Torah proofreading panel, compact update popup with direct install and relaunch, and `TOK-NCCL v1.4` labor-only commercial clarification"
        }
      },
      {
        "category": "fixes",
        "text": {
          "he": "תיקוני עימוד, תבניות ומתקין — מיפוי מדויק של תבניות עלון, ריק ומקראות גדולות, עימוד מחדש בתבניות קהילה ושמירת עריכת מסגרות, שמירת תיקיית פרויקטים ושפה בשדרוג המתקין, הפעלת קיצורי דרך כברירת מחדל וסנכרון קיצורי NSIS",
          "en": "Layout, template, and installer fixes — accurate bulletin/blank/Mikraot template mapping, repagination on community templates while preserving frame edits, preserving projects directory and language across installer upgrades, default desktop/start-menu shortcuts, and NSIS shortcut/bundle rebuild fixes"
        }
      }
    ],
    "highlights": [
      {
        "id": "rust-docx-otzaria",
        "icon": "book",
        "title": {
          "he": "מייבא DOCX ילידי ב-Rust ואינטגרציית אוצריא מלאה",
          "en": "Native Rust DOCX Importer & Full Otzaria Integration"
        },
        "description": {
          "he": "מנתח OOXML זורם ב-Rust (טבלאות, הערות, תמונות ומספור עברי) וזיהוי, קישור ואימות אצווה של מראי מקומות מול אוצריא.",
          "en": "Streaming Rust OOXML parser (tables, footnotes, images, Hebrew numbering) alongside Otzaria reference detection, deep-linking, and batch citation verification."
        },
        "badge": {
          "he": "DOCX ואוצריא",
          "en": "DOCX & Otzaria"
        }
      },
      {
        "id": "offline-translation",
        "icon": "zap",
        "title": {
          "he": "מנוע תרגום אופליין לעברית, ארמית ואנגלית המשמר עיצוב ופריסה",
          "en": "Layout-Preserving Offline Hebrew, Aramaic & English Translation"
        },
        "description": {
          "he": "תרגום מקומי מקבילי עם מילוני תורני/דפוס ומורפולוגיה, שמירת TextSpan, ותרגום ישיר של קבצי DOCX ו-PDF דרך TranslateModal.",
          "en": "Parallel local translation with morphology, sacred/citation guards, TextSpan preservation, and round-trip DOCX/PDF file translation in TranslateModal."
        },
        "badge": {
          "he": "תרגום אופליין",
          "en": "Offline Translation"
        }
      },
      {
        "id": "advanced-layout-export",
        "icon": "layout",
        "title": {
          "he": "עמודי אב, כותרות רצות דינמיות, טבלאות ותמונות, EPUB3, OCR והשוואת טיוטות",
          "en": "Master Pages, Running Headers, Tables & Images, EPUB3, OCR & Visual Diff"
        },
        "description": {
          "he": "ירושת עמודי אב, מיזוג תאים וחזרת כותרות בטבלאות, חיתוך וגלישת טקסט סביב תמונות, ייצוא EPUB3 RTL, OCR אופליין והשוואת עמודים ויזואלית.",
          "en": "Master Page inheritance, merged table cells and repeating headers, image crop/wrap, RTL EPUB3 export, offline OCR, and page-by-page Visual Diff."
        },
        "badge": {
          "he": "עימוד וייצוא",
          "en": "Layout & Export"
        }
      },
      {
        "id": "ui-proof-community",
        "icon": "shield",
        "title": {
          "he": "אשף מודרך, חלון בדיקת דפוס והגהה מאוחדת, תבניות קהילה ושיפורי מתקין",
          "en": "Guided Inspector, Unified Proofreading, Community Marketplace & Installer"
        },
        "description": {
          "he": "מפקח דו-מצבי, סיור מודרך (GuidedTour), מפתח תורני ותוכן עניינים אוטומטיים, הגהה תורנית מאוחדת, זירת תבניות/GREP ועדכון אוטומטי משופר.",
          "en": "Dual-mode inspector, GuidedTour, automatic TOC and Torah index, unified Rust/JS proofreading, community marketplace modal, and direct updater/installer improvements."
        },
        "badge": {
          "he": "ממשק והגהה",
          "en": "UI & Proofreading"
        }
      }
    ],
    "badge": {
      "he": "ייבוא DOCX ב-Rust, אינטגרציית אוצריא, תרגום אופליין והרחבת כלי העימוד",
      "en": "Rust DOCX Importer, Otzaria Integration, Offline Translation & Layout Suite"
    }
  },
  {
    "version": "0.52.4",
    "releaseDate": "2026-12-04",
    "importance": "major",
    "title": {
      "he": "שדרוג ממשק משתמש מקיף, מצבי עבודה, עריכה ישירה בעמוד, נקדן אופליין וכללי עימוד ספרי קודש (0.52.4)",
      "en": "Major UI Overhaul, Workspace Modes, Inline Page Editing, Offline Nakdan & Sacred Book Typesetting (0.52.4)"
    },
    "summary": {
      "he": "גרסה ראשית המציגה עיצוב ממשק חדש (Warm Paper & Copper), שלושה מצבי סביבת עבודה (כתיבה, רגיל, עימוד), תצוגת עמוד בפאנל יחיד עם עריכה מוטמעת בלחיצה כפולה, אשף עיצוב ספרי קודש, חלונות לעמודי הקדשה ומאגר עיטורים מקומי, מנוע ניקוד אופליין לעברית ולשון הקודש, טבלאות ותמונות מקוריות בגוף ובהערות שוליים, יישור גביע הפוך ויישור מלא, עיטורי מספור עמודים וקטוריים ועימוד משולב של זרימות מקושרות.",
      "en": "Major release introducing the Warm Paper & Copper UI theme, three workspace modes (Writing, Normal, Typesetting), single-panel page view with double-click inline frame editing, a step-by-step Sacred Book Design Wizard, dedication/memorial page builders and a local ornaments library, an offline rule- and lexicon-based Hebrew nikud engine, native body and footnote tables/images, justify-all and inverted-goblet alignments, vector page number ornaments, and inter-flow co-pagination."
    },
    "changes": [
      {
        "category": "features",
        "text": {
          "he": "שדרוג ממשק המשתמש — ערכת נושא Warm Paper & Copper כברירת מחדל (`#fbf8f2` / `#8a5a2b`), 3 מצבי עבודה (`Writing / Normal / Typesetting`) בסרגל העליון, ותצוגת עמוד בפאנל יחיד עם שכבת עריכה מוטמעת בלחיצה כפולה ב-`SpreadCanvas`",
          "en": "UI overhaul — Warm Paper & Copper default theme (`#fbf8f2` / `#8a5a2b`), 3 workspace modes (`Writing / Normal / Typesetting`) in `TopSystemBar`, and single-panel page view with double-click inline frame editing in `SpreadCanvas`"
        }
      },
      {
        "category": "features",
        "text": {
          "he": "אשף עיצוב ספרי קודש שלב-אחר-שלב במפקח, מודאל `SacredPagesModal` לעמודי הקדשה והפרדה, מודאל `OrnamentsPickerModal` למאגר עיטורים מקומי (PNG/JPEG/SVG), ותמיכה ב-Waivers ובבדיקת שמות קודש בהגהה",
          "en": "Step-by-step Sacred Book Design Wizard in `ContextualInspector`, `SacredPagesModal` for dedication/memorial/divider pages, `OrnamentsPickerModal` for local PNG/JPEG/SVG ornaments, Preflight Waivers, and Divine Names proofreading"
        }
      },
      {
        "category": "features",
        "text": {
          "he": "הרחבת בקרות הממשק — ניהול ועריכת סגנונות גמישים, בורר מפרידי סעיפים, בקרות הערות צד ופריסות צורת הדף (`multi_flow`, `co_pagination`, `polygon_flow`), בקרות מפתח תורני ומסורה, שוליים אופטיים ובאנר זיהוי אוטומטי ב-`ImportTemplateModal`",
          "en": "Expanded UI controls — flexible style management and editor, section divider picker, sidenotes and Tzurat HaDaf presets in `CustomFlowModal`, Torah index/masoretic and optical margin controls, and `tok-layout-analyzer` auto-detection banner in `ImportTemplateModal`"
        }
      },
      {
        "category": "features",
        "text": {
          "he": "מנוע נקדן אופליין ב-`tok-core` (מילון עברית ולשון הקודש, כללי ניקוד ופקודות הסרת ניקוד ב-Tauri) יחד עם חלונית `NakdanModal` להכרעה בין אפשרויות ניקוד וכפתורי גישה מסרגל המערכת ומהמפקח ההקשרי",
          "en": "Offline rule- and lexicon-based nikud engine in `tok-core` with Tauri commands for nikud and stripping, `NakdanModal` word disambiguation UI, and entry points in `TopSystemBar` and `ContextualInspector`"
        }
      },
      {
        "category": "typography",
        "text": {
          "he": "אפשרויות יישור חדשות (`justify-all`, גביע הפוך, מרכוז שורה אחרונה ותליית שורות ראשונות), מספור עמודים כברירת מחדל, עיטורי מספור עמודים וקטוריים בתצוגה וב-PDF, כריכה ימנית (`binding_right`), ומעברי עמוד זוגיים/אי-זוגיים",
          "en": "New alignment modes (`justify-all`, inverted-goblet, center last line, hang first word lines), page numbering enabled by default, vector page number ornaments in UI and PDF, right-edge binding (`binding_right`), and even/odd page breaks"
        }
      },
      {
        "category": "typography",
        "text": {
          "he": "תמיכה בטבלאות מקוריות (`TableBlock`) ובתמונות בתוך גוף הטקסט וזרימת הערות השוליים, קווי הפרדה מעוטרים ומרווחי הערות, עימוד משולב ועצירת גלישה לזרימות מקושרות, ומניעת פיצול כותרות וניתוק עיטורים מטקסט",
          "en": "Native `TableBlock` and image layout in body and footnote flows, ornate footnote separators and gap controls, inter-flow co-pagination and overflow holdback, and heading-group / trailing-ornament split prevention"
        }
      },
      {
        "category": "improvements",
        "text": {
          "he": "שדרוג ייצוא ה-PDF (`tok-pdf`) — רינדור טבלאות, קווי טורים שחורים מלאים `0.5pt`, שכבת תמונות ועיטורים מתחת לטקסט, `fake_bold` במצב `2 Tr`, והמרת אפור נייטרלי לשחור K-only — לצד הרחבת מייבא ה-DOCX לטבלאות, הערות ומעברים",
          "en": "PDF engine upgrades (`tok-pdf`) — native table rendering, full-black 0.5pt column rules, images/ornaments below text layer, `2 Tr` stroke+fill `fake_bold`, and neutral RGB-to-K-only gray conversion — plus enhanced DOCX importer for tables, footnotes, and breaks"
        }
      },
      {
        "category": "improvements",
        "text": {
          "he": "טעינת גופני מערכת באצווה בזמן סרק, עדכון מדריך המשתמש, הגדרת משקל ברירת מחדל במפקח ל-Regular, הסרת גלילה מיותרת בסרגל הצד, ואימות checksum במעדכן האוטומטי",
          "en": "Idle batched system font discovery, updated User Guide modal, default inspector font weight set to Regular, removal of unnecessary rail scrollbar, and release checksum verification in the updater"
        }
      },
      {
        "category": "fixes",
        "text": {
          "he": "תיקון יישור אות פתיח (Drop Cap) לראש השורה, הצרת שוליים, החלה על פתיחות סעיפים בלבד, תיקון גבולות RTL ומניעת שכפול בלחיצה על Enter, ומניעת לולאה אינסופית בהערת שוליים גבוהה מעמוד",
          "en": "Fix Drop Cap top-to-line alignment, tighten margins, restrict to section openers, fix RTL preview bounds, prevent cloning on Enter, and prevent infinite loops on footnote lines taller than a page"
        }
      }
    ],
    "highlights": [
      {
        "id": "ui-redesign",
        "icon": "layout",
        "title": {
          "he": "ממשק Warm Paper & Copper, מצבי עבודה ועריכה ישירה בעמוד",
          "en": "Warm Paper & Copper UI, Workspace Modes & Inline Page Editing"
        },
        "description": {
          "he": "עיצוב חדש עם פלטת קלף חמה, מעבר בין מצבי כתיבה/רגיל/עימוד ב-TopSystemBar, ותצוגת עמוד בפאנל יחיד עם עריכת מסגרות בלחיצה כפולה.",
          "en": "Warm parchment UI palette, Writing/Normal/Typesetting modes in TopSystemBar, and single-panel page view with double-click inline frame editing."
        },
        "badge": {
          "he": "מהפכת UI",
          "en": "UI Overhaul"
        }
      },
      {
        "id": "sacred-publishing",
        "icon": "book",
        "title": {
          "he": "אשף עיצוב ספרי קודש, עמודי הקדשה, מאגר עיטורים והגהה ייעודית",
          "en": "Sacred Book Design Wizard, Dedication Pages, Local Ornaments & Proofreading"
        },
        "description": {
          "he": "אשף שלב-אחר-שלב במפקח, בניית עמודי הקדשה והפרדה (SacredPagesModal), בורר עיטורים אופליין (OrnamentsPickerModal), הגהת שמות קודש ו-Preflight Waivers.",
          "en": "Step-by-step inspector wizard, dedication and divider page builder, offline PNG/JPEG/SVG ornaments picker, Divine Names proofreading, and Preflight waivers."
        },
        "badge": {
          "he": "ספרי קודש",
          "en": "Sacred Publishing"
        }
      },
      {
        "id": "offline-nakdan",
        "icon": "zap",
        "title": {
          "he": "מנוע ניקוד אופליין לעברית ולשון הקודש ללא תלות ב-AI",
          "en": "Offline Rule & Lexicon Hebrew Nikud Engine"
        },
        "description": {
          "he": "מנוע ניקוד מבוסס מילון וכללים ב-tok-core עם מודאל NakdanModal להכרעת מילים דו-משמעיות וגישה מסרגל המערכת ומהמפקח.",
          "en": "Rule- and lexicon-based nikud engine in tok-core with NakdanModal disambiguation UI and toolbar/inspector entry points."
        },
        "badge": {
          "he": "נקדן אופליין",
          "en": "Offline Nakdan"
        }
      },
      {
        "id": "typeset-pdf-expansion",
        "icon": "shield",
        "title": {
          "he": "טבלאות מקוריות, עיטורי מספור וקטוריים, יישור מתקדם ושיפורי PDF",
          "en": "Native Tables, Vector Page Ornaments, Advanced Alignment & Print PDF"
        },
        "description": {
          "he": "פריסת טבלאות ותמונות בגוף ובהערות, עיטורי מספור וקטוריים, יישור מלא וגביע הפוך, עימוד משולב בין זרימות, והמרת אפור RGB לשחור K-only ב-PDF.",
          "en": "Native body/footnote tables and images, vector page number ornaments, justify-all and inverted-goblet alignments, inter-flow co-pagination, and K-only gray conversion in PDF."
        },
        "badge": {
          "he": "עימוד ו-PDF",
          "en": "Typeset & PDF"
        }
      }
    ],
    "badge": {
      "he": "ממשק חדש, סביבות עבודה, נקדן אופליין ומנוע עימוד מורחב",
      "en": "New UI, Workspace Modes, Offline Nakdan & Extended Typesetting"
    }
  },
  {
    "version": "0.40.3",
    "releaseDate": "2026-11-28",
    "importance": "minor",
    "title": {
      "he": "מנוע זיהוי מבנה עמודים (Layout Analyzer), ייבוא אצווה וגרירת תיקיות, בדיקת דפוס מובנית ומנוע צבע ICC/TIFF (0.40.3)",
      "en": "Automatic Page Layout Analyzer, Universal Batch Importer, Structured Preflight & ICC/TIFF Color Engine (0.40.3)"
    },
    "summary": {
      "he": "שחרור משמעותי המוסיף מנוע חדש לזיהוי אוטומטי של מבנה עמודים (צורת הדף, טורים, הערות שוליים והמלצת תבנית), ייבוא אצווה אוניברסלי לכל הפורמטים עם מיון חכם וגרירת תיקיות, מנוע Preflight מובנה לבדיקות דפוס מקיפות עם הפניה לעמודים, ומנוע צבע ICC טהור ב-Rust עם Soft Proofing ומפענח TIFF מתקדם.",
      "en": "Major release introducing an automatic page layout analyzer (Tzurat HaDaf, columns, footnotes, and template recommendation), universal batch importer with smart sorting and folder drag-and-drop, structured page-referenced Preflight print checks, and a pure-Rust ICC color engine with soft proofing and TIFF decoding."
    },
    "changes": [
      {
        "category": "features",
        "text": {
          "he": "מנוע ניתוח וזיהוי אוטומטי של מבנה עמודים (`tok-layout-analyzer`) לזיהוי צורת הדף, טורים והערות שוליים, כולל חילוץ וקטורי מ-PDF, תמיכה אופציונלית ב-ONNX ואינטגרציה מלאה ב-CLI, ב-Tauri ובחלונות הייבוא",
          "en": "Automatic page layout analyzer (`tok-layout-analyzer`) for detecting Tzurat HaDaf, columns, and footnotes with PDF vector extraction, optional ONNX inference, and full CLI, Tauri, and import modal integration"
        }
      },
      {
        "category": "features",
        "text": {
          "he": "הרחבת מנוע ייבוא האצווה לכל פורמטי המסמכים, מיון חכם (טבעי, גימטריה, נתיב, תאריך, מניפסט), גרירה ושחרור של תיקיות ומספר קבצים למרחב העבודה, ודו\"ח סיכום מפורט",
          "en": "Generalized batch importer for all document formats with smart sorting (natural, gematria, path, date, manifest), multi-file and folder drag-and-drop, and a detailed summary report"
        }
      },
      {
        "category": "features",
        "text": {
          "he": "מנוע Preflight מורחב לבדיקות קדם-דפוס (הטמעת גופנים וכיסוי גליפים, תאימות פרופילי צבע ו-TAC, גבולות TrimBox/BleedBox, רזולוציית תמונות וזליגת טקסט ממסגרות) עם דו\"ח מובנה לפי עמודים",
          "en": "Extended Preflight engine (font embedding and glyph coverage, color profile and TAC validation, TrimBox/BleedBox, image DPI, and frame overflow) with page-referenced structured reports"
        }
      },
      {
        "category": "features",
        "text": {
          "he": "מנוע צבע ICC (ISO 15076-1) להמרת RGB ל-CMYK, תצוגת Soft Proofing, אזהרת Gamut ומדדי Delta-E, וכן מפענח TIFF טהור ב-Rust (RGB/CMYK, LZW/ZIP וריבוי עמודים)",
          "en": "ISO 15076-1 ICC color engine for RGB-to-CMYK conversion, soft proofing, gamut warning, and Delta-E metrics, plus a pure-Rust TIFF decoder (RGB/CMYK, LZW/ZIP, multi-page)"
        }
      },
      {
        "category": "improvements",
        "text": {
          "he": "שיפורי ביצועים ויציבות — שיבוט מבני מהיר בעורך הטקסט, בדיקות אינדקס בטוחות ב-`tok-pdf` ו-`tok-typeset`, וניקוי נתיבי תאימות ישנים",
          "en": "Performance and stability improvements — fast structural paragraph cloning in the story editor, checked indexing in `tok-pdf` and `tok-typeset`, and legacy fallback cleanup"
        }
      }
    ],
    "highlights": [],
    "badge": {
      "he": "זיהוי מבנה עמוד אוטומטי, ייבוא אצווה, קדם-דפוס ו-ICC",
      "en": "Auto Layout Analyzer, Batch Importer, Preflight & ICC Color"
    }
  },
  {
    "version": "0.38.1",
    "releaseDate": "2026-11-27",
    "importance": "minor",
    "title": {
      "he": "מנוע הערות צד וכותרות ביניים, הטלת חוברות PDF, מפתח תורני ותוכן עניינים, ייבוא Tag ו-DOCX אצווה (0.38.1)",
      "en": "Sidenotes & Run-In Notes, 2-Up Booklet Imposition, Torah Citation Index, TOC Engine, Legacy Tag & Batch DOCX Importer (0.38.1)"
    },
    "summary": {
      "he": "עדכון מקיף המוסיף הערות רצות והערות שוליים צידיות עם מניעת התנגשויות, הטלת חוברות 2-up ב-PDF עם פיצוי גלישה (Creep), אינדקס מובנה של ספרי קודש ופסוקי תנ\"ך, מנוע תוכן עניינים אוטומטי, מפת חום להצדקת שורות, ייבוא קבצי תג (Tag) ישנים ואיחוד אצווה של קבצי DOCX, טעינת גופני מערכת והתקנת גופנים מהגדרות, אות פתיח (Drop Cap), עמודים ריקים, תבניות מותאמות אישית וניקוי סופי של שאריות Electron.",
      "en": "Major feature release adding inline run-in notes and sidenotes with collision avoidance, 2-up PDF booklet signature imposition with creep compensation, canonical Torah citation index and offline Tanakh lookup, automatic TOC layout engine, justification heatmap, legacy Tag file parser and batch DOCX stitching, system font loading and in-app TTF/OTF font installation, drop caps, blank pages, custom templates, and final Electron cleanup."
    },
    "changes": [
      {
        "category": "features",
        "text": {
          "he": "ייבוא קבצי \"תג\" (Tag) ישנים ואיחוד אצווה (Batch Stitching) של מספר קבצי DOCX למסמך רציף אחד, כולל מפת חום להצדקת שורות בתצוגת העמודים",
          "en": "Legacy Tag file parser and batch DOCX stitching into a single continuous document, plus a justification heatmap overlay in page view"
        }
      },
      {
        "category": "features",
        "text": {
          "he": "מפתח ציטוטים תורני קנוני (ש\"ס, תנ\"ך וחיבורים) וחיפוש תנ\"ך לא מקוון, יחד עם מנוע פריסת תוכן עניינים (TOC) אוטומטי",
          "en": "Canonical Torah citation index and offline Tanakh lookup, alongside an automatic Table of Contents (TOC) layout engine"
        }
      },
      {
        "category": "features",
        "text": {
          "he": "הטלת חוברות 2-up לייצוא PDF (Booklet Signature Imposition) כולל פיצוי גלישה (Creep Compensation) לקיפול וכריכה",
          "en": "2-up PDF booklet signature imposition with creep compensation for folded signatures"
        }
      },
      {
        "category": "typography",
        "text": {
          "he": "הערות רצות בתוך השורה (Run-in Notes) והערות צד (Sidenotes) עם מנגנון אוטומטי למניעת התנגשויות, וכן תמיכה באות פתיח (Drop Cap), עמודים ריקים ופריסות רב-זרימה",
          "en": "Inline run-in notes and sidenotes with automatic collision avoidance, plus drop caps, blank pages, and multi-flow layout kinds"
        }
      },
      {
        "category": "improvements",
        "text": {
          "he": "טעינת גופני המערכת, התקנת גופני TTF/OTF ישירות מחלון ההגדרות, יישור פסקאות, מספור עמודים ודפי גמרא, פקד HUD לפעולות, תבניות מותאמות אישית, והרחבת מנתח Markdown (טבלאות, יישור, תמונות ובלוקי קוד)",
          "en": "System font loading, direct TTF/OTF font installation from Settings, paragraph alignment, page and Gemara numbering, action HUD, custom templates, and extended Markdown importer (tables, alignment, images, code blocks)"
        }
      },
      {
        "category": "fixes",
        "text": {
          "he": "הגבלת זיהוי אוטומטי של דיבור המתחיל ל-5 מילים תוך שמירה על סימונים ידניים, הגשת תצוגה מקדימה של PDF דרך `tok-asset` ב-Tauri v2, מתקין בעברית ללא ניקוד עם רישיון RTF מעוצב, והסרה מלאה של תלויות Electron ישנות",
          "en": "Cap auto Dibur Hamatchil detection at 5 words while preserving manual marks, serve PDF preview via `tok-asset` in Tauri v2, Hebrew without niqqud and formatted RTF license in the installer, and full removal of legacy Electron dependencies"
        }
      }
    ],
    "highlights": [],
    "badge": {
      "he": "הוצאה לאור, ספר תורני והטלת חוברות",
      "en": "Torah Publishing, Booklet Imposition & Importer Suite"
    }
  },
  {
    "version": "0.37.2",
    "releaseDate": "2026-11-22",
    "importance": "patch",
    "title": {
      "he": "שחזור העיצוב אחרי המעבר ל-Tauri, תצוגת PDF מקדימה, חלון בדיקת דפוס ומתיחת שורות בתצוגה (0.37.2)",
      "en": "Tauri Display Restore, PDF Preview, Print Check Dialog & Justified Lines in Page View (0.37.2)"
    },
    "summary": {
      "he": "תיקון שבירת העיצוב שנגרמה מחסימת סגנונות מוטבעים ב-CSP של Tauri, תצוגת PDF אמיתית לפני הייצוא, חלון בדיקת דפוס עם הסבר מובן בעברית ובאנגלית, הצגת שורות מוצדקות (כולל מתיחת אותיות אהלתר״ם) בתצוגת העמודים, ולחיצה על מד העמודים שפותחת תמיד את מציג העמודים.",
      "en": "Fixes the broken layout caused by Tauri's CSP blocking inline styles, adds a real PDF preview before export, a print-check dialog with plain-language Hebrew/English explanations, justified lines (including Ahalterm letter stretching) in the page view, and a status-bar page indicator that always opens the page viewer."
    },
    "changes": [
      {
        "category": "features",
        "text": {
          "he": "תצוגת PDF מקדימה בחלון הייצוא: הקובץ המלא מופק בזיכרון על ידי מנוע ה-Rust (פקודת `tok_render_pdf_preview`) ומוצג לפני השמירה, עם חזרה להגדרות הייצוא או ייצוא ישיר",
          "en": "PDF preview in the export dialog: the full file is rendered in memory by the Rust engine (`tok_render_pdf_preview` command) and shown before saving, with a way back to the export settings or direct export"
        }
      },
      {
        "category": "features",
        "text": {
          "he": "חלון בדיקת דפוס חדש בלחיצה על הכפתור בסרגל התחתון: סיכום, הסבר מובן לכל בדיקה בעברית או באנגלית לפי שפת הממשק, והמלצה מה לעשות, במקום הודעת \"הכול תקין\" קבועה",
          "en": "New print-check dialog from the status-bar button: a summary, a plain-language explanation per check in Hebrew or English by UI language, and what to do about it, instead of a fixed \"all good\" toast"
        }
      },
      {
        "category": "fixes",
        "text": {
          "he": "שחזור העיצוב אחרי המעבר ל-Tauri: מאפייני `style` מוטבעים נחסמו כי Tauri מוסיף nonce ל-`style-src`; הושבתה ההוספה האוטומטית ל-`style-src` בלבד (למשל בועת הזום הצפה חזרה לצוף מעל המסמך, #45)",
          "en": "Restore the layout after the Tauri move: inline `style` attributes were blocked because Tauri adds a nonce to `style-src`; automatic modification is now disabled for `style-src` only (e.g. the floating zoom bubble floats over the document again, #45)"
        }
      },
      {
        "category": "typography",
        "text": {
          "he": "תצוגת העמודים מציגה שורות מוצדקות לפי רוחב המנוע, באותו מדרג של שלושה שלבים (רווחי מילים, מתיחת אותיות אהלתר״ם, מיקרו-טרקינג), ושורה רחבה מדי נדחסת במקום להיחתך באמצע מילה",
          "en": "The page view now fits justified lines to the engine width using the same 3 tiers (word spacing, Ahalterm letter stretching, micro-tracking), and an overfull line is squeezed instead of being clipped mid-word"
        }
      },
      {
        "category": "fixes",
        "text": {
          "he": "לחיצה על מד העמודים בסרגל התחתון פותחת תמיד את מציג העמודים (גם מתצוגה משולבת, מעורך טקסט או כשהחלונית סגורה או על לשונית אחרת) וגוללת לעמוד הפעיל",
          "en": "Clicking the status-bar page indicator always opens the page viewer (from split view, the text editor, or with the panel closed or on another tab) and scrolls to the active page"
        }
      },
      {
        "category": "fixes",
        "text": {
          "he": "קובץ פרויקט `.tok` כבר לא נטען כטקסט גולמי בייבוא מסמך: לדיאלוג הייבוא נוספו מסנני ברירת מחדל, נתיב `.tok` מופנה לפתיחת פרויקט, וארכיון zip שאינו docx נדחה בהודעה ברורה",
          "en": "A `.tok` project file is no longer imported as raw text: the import dialog has default filters, `.tok` paths are routed to project open, and a non-docx zip archive is rejected with a clear message"
        }
      }
    ],
    "highlights": [],
    "badge": {
      "he": "תיקוני תצוגה ויציבות",
      "en": "Display & Stability Fixes"
    }
  },
  {
    "version": "0.37.0",
    "releaseDate": "2026-11-20",
    "importance": "major",
    "title": {
      "he": "מעבר מלא למעטפת Tauri v2, מנוע עימוד בתהליך יחיד ומתקין קל משקל (0.37.0)",
      "en": "Tauri v2 Desktop Cutover, In-Process Rust Engine & Lightweight Installer (0.37.0)"
    },
    "summary": {
      "he": "מעבר רשמי מ-Electron למעטפת Tauri v2 ילידית ב-Rust: עימוד אינקרמנטלי בתהליך יחיד בפחות מ-6ms ל-300 עמודים, צריכת זיכרון מופחתת, בידוד תוספים ב-WebWorker, הזרמת נכסים ב-tok-asset://, מנגנון עדכונים חתום Ed25519 עם תמיכה בסינונים כשרים ועדכוני USB אופליין, ומתקין Windows קל משקל (~7.4 MB).",
      "en": "Production cutover from Electron to the native Tauri v2 Rust desktop shell: in-process incremental typesetting (<6ms for 300 pages), lower memory footprint, WebWorker plugin isolation, tok-asset:// font/asset streaming, Ed25519-signed online and USB offline updates with native TLS, and a lightweight Windows installer (~7.4 MB)."
    },
    "changes": [
      {
        "category": "performance",
        "text": {
          "he": "מעבר ברירת המחדל בצינור הבנייה, ההפצה והמתקין למעטפת Tauri v2 (`crates/tok-desktop`) במקום Electron",
          "en": "Switch default desktop bundle, Windows installer, and CI/Release pipelines to the native Tauri v2 shell (`crates/tok-desktop`)"
        }
      },
      {
        "category": "improvements",
        "text": {
          "he": "פרוטוקול `tok-asset://` לטעינת גופני משתמש ישירות מהזיכרון, מניית גופני מערכת באמצעות `fontdb` וגישת Windows Registry ישירה ב-Rust",
          "en": "Stream user fonts via `tok-asset://`, enumerate system fonts via `fontdb`, and read Windows Registry settings directly from Rust"
        }
      },
      {
        "category": "fixes",
        "text": {
          "he": "זיהוי כונני USB נשלפים באמצעות `GetDriveTypeW`, אבחון תעודות סינון אינטרנט כשר (`native-tls`) ושומר סגירה אטומי מבוסס `is_dirty`",
          "en": "Detect removable USB drives via `GetDriveTypeW`, diagnose content-filter TLS certificates (`native-tls`), and enforce an atomic Rust `is_dirty` close guard"
        }
      }
    ],
    "highlights": [
      {
        "id": "tauri-v2-core",
        "icon": "zap",
        "title": {
          "he": "ליבת עימוד בתהליך יחיד ועימוד אינקרמנטלי בפחות מ-6ms",
          "en": "In-Process Rust Engine & Sub-6ms Incremental Layout"
        },
        "description": {
          "he": "ביטול תהליך המשנה וה-IPC הכפול — ממשק המשתמש מתקשר ישירות עם WorkspaceSession מתמיד בזיכרון ב-Rust.",
          "en": "Eliminates subprocess and JSON pipe overhead — the UI communicates directly with a persistent in-memory Rust WorkspaceSession."
        },
        "badge": {
          "he": "מעטפת Tauri v2",
          "en": "Tauri v2 Shell"
        }
      },
      {
        "id": "security-plugins",
        "icon": "shield",
        "title": {
          "he": "בידוד תוספים ב-WebWorker, הרשאות Capabilities וחתימות Ed25519",
          "en": "WebWorker Plugin Isolation, Tauri Capabilities & Ed25519 Updates"
        },
        "description": {
          "he": "הרצת תוספי צד-ג' ב-WebWorker מבודד ללא גישה ל-IPC, הסרת unsafe-eval, ואימות קריפטוגרפי Ed25519 לעדכונים מקוונים ומ-USB.",
          "en": "Sandboxes third-party plugins in an isolated WebWorker without IPC access, removes unsafe-eval from CSP, and verifies online/USB updates with Ed25519."
        },
        "badge": {
          "he": "אבטחה ותוספים",
          "en": "Security & Isolation"
        }
      }
    ],
    "badge": {
      "he": "מעבר ל-Tauri v2",
      "en": "Tauri v2 Cutover"
    }
  },
  {
    "version": "0.36.6",
    "releaseDate": "2026-11-18",
    "importance": "minor",
    "title": {
      "he": "האצת עימוד חי, עובד IPC מתמיד, מתקין מהיר ותיקוני יציבות (0.36.6)",
      "en": "Live Typeset Speedup, Persistent IPC Worker, Fast Installer & Stability Fixes (0.36.6)"
    },
    "summary": {
      "he": "שדרוג משמעותי של ביצועי העימוד החי עם עובד IPC מתמיד ל-tok-cli, וירטואליזציה ב-SpreadCanvas, אבטחת נתיבי IPC ואימות TLS בעדכונים, התקנה מהירה כפליים ותיקוני עימוד, גופנים וממשק.",
      "en": "Major live typesetting performance boost via a persistent tok-cli IPC worker, SpreadCanvas DOM virtualization, IPC path and updater TLS security hardening, ~2x faster installer compression, and fixes across typesetting, fonts, co-pagination, storage, and UI."
    },
    "changes": [
      {
        "category": "performance",
        "text": {
          "he": "קיצור זמן העימוד החי מ-7.4 שניות ל-2.1 שניות על 100 עמודים והוספת עובד IPC מתמיד ל-tok-cli, וירטואליזציית עמודים ב-SpreadCanvas ושיפורי ביצועים ב-Rust ו-Electron",
          "en": "Cut live typeset round-trip from 7.4s to 2.1s on 100 pages with a persistent tok-cli IPC worker, SpreadCanvas DOM virtualization, and Rust/Electron optimizations"
        }
      },
      {
        "category": "fixes",
        "text": {
          "he": "עיצוב ריצות טקסט עם הגופן המשויך להן, תיקון ספירת שורות בעימוד משולב, שמירת שחזור טיוטה לדיסק ותיקון גלישת רשימת הקדם-דפוס בחלונית הייצוא",
          "en": "Shape text runs with their tagged font, fix co-pagination line counts, persist draft recovery snapshots to disk, and fix export preflight list overflow"
        }
      },
      {
        "category": "fixes",
        "text": {
          "he": "אכיפת אימות תעודות TLS ו-HTTPS במנגנון העדכון, הגבלת גישת קבצים ב-IPC לנתיבים מורשים וכתיבה אטומית בקבצים",
          "en": "Enforce TLS verification and HTTPS in the updater, confine IPC file access to authorized paths, and use atomic temp-file writes"
        }
      },
      {
        "category": "improvements",
        "text": {
          "he": "דחיסת מתקין מהירה כפליים (zip) וניקוי תלויות מיותרות",
          "en": "~2x faster installer compression (zip) and cleanup of unused dependencies"
        }
      },
      {
        "category": "improvements",
        "text": {
          "he": "ניתוק שכבת הממשק מ-Electron מאחורי שכבת TokHostBridge והעברת העדפות משתמש ופרויקטים אחרונים לקובץ settings.json אטומי עם מיגרציה אוטומטית מ-localStorage",
          "en": "Decouple UI layer from Electron behind TokHostBridge and persist user settings and recent projects atomically to settings.json with automatic localStorage migration"
        }
      },
      {
        "category": "performance",
        "text": {
          "he": "חילוץ שירות המנוע המשותף tok-engine-service עם WorkspaceSession מתמיד השומר מטמון פסקאות וגופנים בזיכרון בין בקשות עובד העימוד",
          "en": "Extract shared tok-engine-service crate with persistent WorkspaceSession reusing paragraph layout cache and loaded fonts across live worker typeset requests"
        }
      },
      {
        "category": "improvements",
        "text": {
          "he": "הוספת מתאם TauriHostAdapter בשכבת הממשק, בונה dist-tauri מותאם לנכסים ו-CSP, אזור גרירת חלון data-tauri-drag-region, ממשקי שירות רב-נימיים ב-tok-engine-service והרחבת מדידות הפתיחה של Gate 1",
          "en": "Add TauriHostAdapter frontend bridge, asset/CSP dist-tauri bundler, data-tauri-drag-region window drag support, thread-safe tok-engine-service desktop facades, and Gate 1 A/B startup harness support"
        }
      },
      {
        "category": "performance",
        "text": {
          "he": "אופטימיזציית עימוד אינקרמנטלי (נתיב Zero-Cascade מוקדם, שיתוף עמודים ב-Arc, קיצור דרך ב-is_single_section_multi_flow ו-typeset_incremental_owned) המקצרת עריכת פסקה בודדת במסמך בן 300 עמודים מ-329.9ms ל-6.9ms",
          "en": "Optimize incremental typesetting (early Zero-Cascade fast path, Arc-shared page reuse, is_single_section_multi_flow short-circuit, and typeset_incremental_owned), cutting 300-page single-paragraph edit latency from 329.9ms to 6.9ms"
        }
      }
    ],
    "highlights": [],
    "badge": {
      "he": "ביצועים, יציבות ותיקונים",
      "en": "Performance, Stability & Fixes"
    }
  },
  {
    "version": "0.36.1",
    "releaseDate": "2026-11-17",
    "importance": "patch",
    "title": {
      "he": "תיקון Clippy והפצת גרסה 0.36.1",
      "en": "Clippy Compliance & Release 0.36.1"
    },
    "summary": {
      "he": "מעבר מלא מ-chunks_exact ל-as_chunks במנוע ה-PDF לתאימות מלאה עם Rust Clippy העדכני, והפצת חבילת ההתקנה לגרסה 0.36.1.",
      "en": "Migrates fixed-size slice chunking in the PDF engine from chunks_exact to as_chunks for full Rust Clippy compliance and publishes the 0.36.1 release."
    },
    "changes": [
      {
        "category": "fixes",
        "text": {
          "he": "החלפת chunks_exact ב-as_chunks ב-tok-pdf (image_xobject, ornament) למעבר חלק של בדיקות Clippy ב-CI",
          "en": "Replace fixed-size chunks_exact calls with as_chunks in tok-pdf (image_xobject, ornament) to satisfy Rust 1.100 Clippy lints"
        }
      }
    ],
    "highlights": [],
    "badge": {
      "he": "תיקון CI ושחרור",
      "en": "CI & Release Patch"
    }
  },
  {
    "version": "0.36.0",
    "releaseDate": "2026-11-17",
    "importance": "minor",
    "title": {
      "he": "מנוע עימוד רציף, צבע מלא, תמונות, עיטורים וקדם-דפוס אמיתי ב-Rust",
      "en": "Clean-Room Rust Engine Separation, Multi-Column Balancing, Media & Real Preflight"
    },
    "summary": {
      "he": "הפרדה מוחלטת בין מנוע הליבה ב-Rust לשכבת הממשק הפסיבית: תמיכה מלאה בטורים רציפים (עד 6 טורים) ואיזון 5-שלבי, ריצות עיצוב מפורשות בצבע CMYK ו-Spot, אימות גופנים וחילוץ חסרים, שילוב תמונות ועיטורים וקטוריים ב-PDF/X-1a וב-PDF/X-4, ובדיקת קדם-דפוס אמיתית.",
      "en": "Full clean-room separation between the Rust core engine and the passive UI layer: continuous multi-column pagination (up to 6 columns) with a 5-stage height-balance solver, explicit per-run CMYK/Spot color rendering, font embedding/coverage validation, raster XObject images and SVG-to-PDF vector ornaments, and real Rust preflight diagnostics."
    },
    "changes": [
      {
        "category": "fixes",
        "text": {
          "he": "מניעת דריסת קובץ קיים בשינוי שם מסמך (Issue #34), סנכרון כותרת פנימית ב-`.tok`, וכתיבת כותרת PDF/X תקינה במקום מחרוזת ריקה",
          "en": "Guard against overwriting existing target files on rename (Issue #34), sync internal `.tok` title metadata, and enforce non-empty PDF/X titles"
        }
      },
      {
        "category": "features",
        "text": {
          "he": "הוספת `VisualLineRun`, תמיכה מלאה ב-`Spot /Separation` ו-CMYK מנוהל לריצות עיצוב, קו תחתון ולקווי הפרדה",
          "en": "Add explicit `VisualLineRun` and managed CMYK / Spot `/Separation` operators across typesetting, underlines, column rules, and canvas preview"
        }
      },
      {
        "category": "typography",
        "text": {
          "he": "מנוע עימוד רב-טורי רציף `ContinuousColumnPaginator` עם פתרון איזון 5-שלבי, הערות שוליים וקווי הפרדה ב-`tok-typeset`",
          "en": "Add millipoint `Mpt`, `ContinuousColumnPaginator`, 5-stage height-balance solver, column rules, and per-section routing in `tok-typeset`"
        }
      },
      {
        "category": "features",
        "text": {
          "he": "אימות רישוי גופנים (`fsType`), כיסוי עברית/ניקוד/טעמים, חילוץ רשימת גופנים בייבוא DOCX וחלונית `MissingFontsModal`",
          "en": "Add `OS/2 fsType` and Hebrew coverage validation, `.tok` asset packaging, `MissingFontsModal`, and Electron font management"
        }
      },
      {
        "category": "features",
        "text": {
          "he": "מפענח תמונות (שטיחת אלפא ב-PDF/X-1a ו-`/SMask` ב-PDF/X-4), מהדר עיטורים וקטוריים מ-SVG ו-`PreflightEngine` מחובר לממשק המשתמש",
          "en": "Add pure-Rust PNG/JPEG XObjects, built-in and custom SVG vector ornaments, and real `PreflightEngine` checks wired to Electron IPC, `ContextualInspector`, and `ExportDialog`"
        }
      }
    ],
    "highlights": [
      {
        "id": "cleanroom-multicolumn",
        "icon": "layers",
        "title": {
          "he": "מעמד טורים רציף ואיזון 5-שלבי",
          "en": "Continuous Multi-Column Paginator & 5-Stage Balance Solver"
        },
        "description": {
          "he": "חלוקת מדורים לטורים בסדר RTL עם חציית טורים לכותרות, קווי הפרדה, ופתרון מדרגי לאיזון גבהי טורים בדיוק של תתי-נקודה (Mpt).",
          "en": "Per-section RTL column layout with spanning headers, column separator rules, and millipoint-accurate 5-stage height balancing."
        },
        "badge": {
          "he": "עימוד טורים",
          "en": "Multi-Column Engine"
        }
      },
      {
        "id": "cleanroom-color-fonts",
        "icon": "file-check",
        "title": {
          "he": "צבעי CMYK/Spot מפורשים וניהול גופנים מאובטח",
          "en": "Explicit CMYK/Spot Visual Runs & Font License Validation"
        },
        "description": {
          "he": "פלט מפורש של ריצות עיצוב ב-Rust הזהה לתצוגה ול-PDF, אימות פרופיל ICC, דחיית WOFF/CFF ובדיקת כיסוי ניקוד וטעמים.",
          "en": "Explicit Rust VisualLineRun output unifying canvas and PDF rendering, LUT16 ICC verification, WOFF/CFF rejection, and Hebrew/Niqqud/Taamim glyph coverage checks."
        },
        "badge": {
          "he": "צבע וגופנים",
          "en": "Color & Fonts"
        }
      },
      {
        "id": "cleanroom-media-preflight",
        "icon": "sparkle",
        "title": {
          "he": "תמונות, עיטורים וקטוריים ודו\"ח Preflight אמיתי",
          "en": "Raster Images, Vector Ornaments & Live Preflight Report"
        },
        "description": {
          "he": "מפענח PNG/JPEG ללא תלויות, מהדר SVG-to-PDF לעיטורי קודש והזרקת דו\"ח קדם-דפוס חי מהמנוע אל הממשק וחלונית הייצוא.",
          "en": "Zero-dependency PNG/JPEG XObject encoder, SVG-to-PDF ornament compiler, and live Rust PreflightEngine diagnostics in ContextualInspector and ExportDialog."
        },
        "badge": {
          "he": "מדיה וקדם-דפוס",
          "en": "Media & Preflight"
        }
      }
    ],
    "badge": {
      "he": "אדריכלות מנוע",
      "en": "Engine Architecture"
    }
  },
  {
    "version": "0.35.2",
    "releaseDate": "2026-11-09",
    "importance": "patch",
    "title": {
      "he": "שדרוג מנגנון העדכון ותיקון אתחול מסמכים",
      "en": "Upgraded In-App Updater & Document Initialization Fix"
    },
    "summary": {
      "he": "שדרוג מקיף של מנגנון העדכון עם הורדה ישירה מתוך התוכנה ללא תלות בדפדפן, אימות תקינות וקובץ SHA-256 בזמן ההורדה, איתור מתקינים מקומיים בכוננים חיצוניים ובתיקיות נפוצות והשוואת גרסאות אוטומטית. בנוסף, תיקון סדר אתחול ContextualInspector כדי לאפשר יצירה וייבוא תקינים של מסמכים ולמנוע סביבת עבודה ריקה.",
      "en": "Comprehensive in-app updater improvements with browserless direct downloads, streaming SHA-256 and executable validation, local installer discovery across external drives and common folders, and automatic version comparison. Also fixes ContextualInspector initialization order so document creation and DOCX import work correctly instead of opening a blank workspace."
    },
    "changes": [
      {
        "category": "improvements",
        "text": {
          "he": "מנגנון עדכון מובנה עם הורדה ישירה ללא פתיחת דפדפן חיצוני, כתיבה אטומית לקובץ ‎.part, מדדי מהירות ו-ETA ואימות SHA-256 בזמן הורדה",
          "en": "Browserless in-app updater with direct streaming download, atomic .part file handling, live speed/ETA, and streaming SHA-256 verification"
        }
      },
      {
        "category": "improvements",
        "text": {
          "he": "אימות כותרת PE ‏(MZ), גודל מינימלי ותקינות קובץ לפני הפעלת המתקין",
          "en": "Validate PE (MZ) header, minimum file size, and installer integrity before execution"
        }
      },
      {
        "category": "features",
        "text": {
          "he": "סריקה עמוקה של כוננים חיצוניים ותיקיות מתקינים נפוצות, השוואת SemVer והמלצה על גרסה חדשה",
          "en": "Deep external-drive and common installer-folder discovery with SemVer comparison and newest-candidate recommendation"
        }
      },
      {
        "category": "improvements",
        "text": {
          "he": "הפעלה מנותקת של המתקין וסגירה מסודרת של התוכנה לשחרור נעילות קבצים",
          "en": "Detached installer execution and clean application shutdown to release binary locks"
        }
      },
      {
        "category": "improvements",
        "text": {
          "he": "הוספת 11 בדיקות יחידה ורגרסיה למנוע העדכון, אימות PE, SHA-256 וגישור IPC",
          "en": "Added 11 unit and regression tests for updater engine, PE validation, SHA-256, and IPC bridge contracts"
        }
      },
      {
        "category": "fixes",
        "text": {
          "he": "תיקון אתחול ContextualInspector והעברת setFlows לאחר יצירת inspector, לתיקון יצירת מסמכים וייבוא DOCX ב-Issue #28",
          "en": "Fix ContextualInspector initialization order and call setFlows after inspector creation, resolving document creation and DOCX import failures in Issue #28"
        }
      }
    ],
    "highlights": [
      {
        "id": "updater-streaming",
        "icon": "download",
        "title": {
          "he": "הורדה ישירה ובטוחה מתוך התוכנה",
          "en": "Direct & Resilient In-App Downloads"
        },
        "description": {
          "he": "הורדה בזרימה לקובץ זמני עם מדדי מהירות וזמן משוער, אימות SHA-256 בזמן ההעברה ובדיקת כותרת PE וגודל הקובץ לפני הפעלה.",
          "en": "Stream downloads to a temporary file with live speed and ETA, streaming SHA-256 verification, and PE header and file-size checks before execution."
        },
        "badge": {
          "he": "עדכון מובנה",
          "en": "In-App Updates"
        }
      },
      {
        "id": "local-installer-discovery",
        "icon": "hard-drive",
        "title": {
          "he": "איתור מתקינים בכוננים ותיקיות מקומיות",
          "en": "Local & External Installer Discovery"
        },
        "description": {
          "he": "סריקה היוריסטית של כוננים חיצוניים ותיקיות נפוצות, השוואת SemVer והמלצה על המתקין העדכני ביותר.",
          "en": "Heuristic scanning of external drives and common folders, SemVer comparison, and recommendation of the newest installer."
        },
        "badge": {
          "he": "איתור מתקינים",
          "en": "Installer Discovery"
        }
      },
      {
        "id": "document-init-fix",
        "icon": "file-check",
        "title": {
          "he": "תיקון יצירת מסמכים וייבוא Word",
          "en": "Fixed Document Creation & Word Import"
        },
        "description": {
          "he": "תיקון סדר יצירת ContextualInspector והפעלת setFlows לאחר האתחול, למניעת מסמכים ריקים.",
          "en": "Corrected ContextualInspector initialization order and moved setFlows after initialization to prevent blank documents."
        },
        "badge": {
          "he": "תיקון אתחול",
          "en": "Initialization Fix"
        }
      }
    ],
    "badge": {
      "he": "תיקון ושדרוג",
      "en": "Fixes & Update Improvements"
    }
  },
  {
    "version": "0.35.1",
    "releaseDate": "2026-11-08",
    "importance": "minor",
    "title": {
      "he": "מנוע מספור אוטומטי של כותרות תורניות, סימנים וסעיפים וחיבור IPC מלא",
      "en": "Automatic Torah Heading & Simanim Numbering Engine with Full IPC Integration"
    },
    "summary": {
      "he": "השלמת מנוע המספור האוטומטי לכותרות תורניות: חיבור ישיר בין סכמות המספור של הליבה (סימן, סעיף, אות, דף ועמוד) לעץ הכותרות (DocumentHierarchyNode ו-ParagraphNode), עדכון דינמי בזמן אמת של מספור הסימנים והסעיפים בעת שינוי סדר כותרות, הוספה או מחיקה, תמיכה מלאה בגימטריה מסורתית מול אותיות נקיות, וחשיפת שליטה מלאה ב-IPC לממשק המשתמש.",
      "en": "Completion of automatic Torah heading numbering engine: direct integration between core numbering schemes (Siman, Seif, Ot, Daf/Amud) and document hierarchy tree (DocumentHierarchyNode and ParagraphNode), real-time dynamic renumbering upon reordering, inserting, or deleting headings, full support for standard punctuation vs plain gematria letters, and complete IPC bridge exposure for desktop UI."
    },
    "changes": [
      {
        "category": "features",
        "text": {
          "he": "מיפוי סגנונות מותאמים אישית מתוך word/styles.xml כולל מודל הורשת סגנונות (basedOn), מאפייני פסקאות ותווים וייצוא מלא ב-ImportResult",
          "en": "DOCX custom styles extraction and inheritance from word/styles.xml with paragraph and character formatting"
        }
      },
      {
        "category": "features",
        "text": {
          "he": "פענוח שדות קישור w:fldSimple, אלמנטי w:hyperlink ושדות מורכבים (HYPERLINK, REF, PAGEREF, PAGE, NUMPAGES) והחלת סגנון קישור",
          "en": "Parse w:fldSimple, w:hyperlink, and complex fields with hyperlink styling and URL targeting"
        }
      },
      {
        "category": "features",
        "text": {
          "he": "כפיית פתיחת פרקים וסימנים בעמוד אי-זוגי (Recto) והזרקת עמוד שמאל חלק (Blank Verso Page) אוטומטית במנוע העימוד ובתצוגת ה-UI",
          "en": "Enforced odd-page section openings with automatic blank verso page injection in typeset engine and UI"
        }
      },
      {
        "category": "features",
        "text": {
          "he": "טיפוגרפיה מסורתית, ניקוד וטעמים: תמיכה מלאה באותיות זעירות, רבתי ותלויות בשני מסלולים (סגנון תו CharacterStyle עם יחס גודל גופן והזחת קו בסיס, לצד הפעלת תכונות OpenType ייעודיות cvXX/ssXX/titl/smcp/sups בגופנים תורניים)",
          "en": "Traditional typography: Literae Majusculae, Minusculae, and Suspensae via CharacterStyle scaling & baseline shift and OpenType features (titl/smcp/sups/cvXX/ssXX)"
        }
      },
      {
        "category": "features",
        "text": {
          "he": "תמיכה ורינדור תקני של נו\"ן הפוכה (U+05C6 Hebrew Punctuation Nun Hafukha) במנוע העימוד rustybuzz, מניעת קריסת רוחב ושימור בטבלת /ToUnicode ב-PDF",
          "en": "Compliant rendering and shaping of Inverted Nun (U+05C6) via rustybuzz, non-zero advance preservation, and PDF /ToUnicode mapping"
        }
      },
      {
        "category": "features",
        "text": {
          "he": "העברת תגי OpenType ייעודיים (calt, ss01, ss04, ss02) ל-rustybuzz עבור טעמי מקרא נדירים (שלשלת, קרני פרה, ירח בן יומו, מירכא כפולה, תלישא גדולה) וטעמי אמ\"ת בספרי השירה",
          "en": "Automatic routing of OpenType features (calt, ss01, ss04, ss02) to rustybuzz for rare cantillation marks and poetic Sifrei Emet accents"
        }
      },
      {
        "category": "features",
        "text": {
          "he": "חיבור מלא בין סכמות מספור תורניות (TorahSiman, TorahSeif, TorahOt) לעץ הכותרות DocumentHierarchyNode ולפסקאות ParagraphNode",
          "en": "Full connection between Torah numbering schemes and DocumentHierarchyNode/ParagraphNode tree"
        }
      },
      {
        "category": "features",
        "text": {
          "he": "עדכון דינמי בזמן אמת של מספור הסימנים והסעיפים בעת שינוי סדר כותרות (Heading Reordering), הוספה או מחיקה",
          "en": "Real-time dynamic renumbering of Simanim and Se'ifim upon heading reordering, insertion, or deletion"
        }
      },
      {
        "category": "features",
        "text": {
          "he": "חשיפת פקודות ואירועי IPC ייעודיים ב-tok-ipc ובגשר Electron לשליטה מלאה בממשק המשתמש",
          "en": "Dedicated IPC commands and events in tok-ipc and Electron bridge for full UI control"
        }
      },
      {
        "category": "improvements",
        "text": {
          "he": "תמיכה בסנכרון מספור אוטומטי ישירות דרך כלי ה-CLI tok-cli sync-heading-numbers",
          "en": "CLI support for heading numbering synchronization via tok-cli sync-heading-numbers"
        }
      }
    ],
    "highlights": [
      {
        "id": "torah-auto-numbering",
        "icon": "layers",
        "title": {
          "he": "מספור אוטומטי דינמי של סימנים, סעיפים ואותיות",
          "en": "Dynamic Automatic Numbering for Simanim, Se'ifim & Otot"
        },
        "description": {
          "he": "שילוב ישיר בין סכמות המספור בליבת Rust לבין עץ הכותרות והפסקאות (DocumentHierarchyNode ו-ParagraphNode) עם עדכון מיידי של כל הסימנים והסעיפים.",
          "en": "Direct integration between Rust core numbering schemes and document hierarchy/paragraph tree with instant renumbering across all subdivisions."
        },
        "badge": {
          "he": "מספור תורני",
          "en": "Torah Numbering"
        }
      },
      {
        "id": "heading-reordering",
        "icon": "check",
        "title": {
          "he": "עדכון דינמי בזמן אמת בשינוי סדר, הוספה ומחיקה",
          "en": "Real-Time Dynamic Renumbering on Reorder, Insert & Delete"
        },
        "description": {
          "he": "שינוי סדר כותרות, הוספת סעיף ביניים או מחיקה מעדכנים מיידית את רצף המספור ללא צורך בעריכה ידנית, כולל מניעת לולאות היררכיות.",
          "en": "Moving headings, inserting intermediate clauses, or deleting nodes updates numbering sequence immediately without manual edits, with cycle prevention."
        },
        "badge": {
          "he": "שינוי סדר חי",
          "en": "Live Reordering"
        }
      },
      {
        "id": "ipc-full-control",
        "icon": "code",
        "title": {
          "he": "חשיפת שליטה מלאה ב-IPC ובממשק המשתמש",
          "en": "Comprehensive IPC Control & Bridge for Desktop UI"
        },
        "description": {
          "he": "פקודות ואירועי IPC ייעודיים (ConfigureHeadingNumbering, ReorderHeadingNode, InsertHeadingNode, DeleteHeadingNode, RecalculateHeadingNumbers) מחוברים ל-Electron ול-UI.",
          "en": "Dedicated IPC commands and events exposed in Rust core, framed binary IPC, Electron main/preload bridge, and UI client bridge."
        },
        "badge": {
          "he": "שליטת IPC",
          "en": "Full IPC Control"
        }
      },
      {
        "id": "docx-styles-and-links",
        "icon": "file-text",
        "title": {
          "he": "מיפוי סגנונות מותאמים אישית מ-word/styles.xml ושדות קישור w:fldSimple",
          "en": "Custom Styles Mapping from word/styles.xml & Field Links (w:fldSimple)"
        },
        "description": {
          "he": "חילוץ מלא של סגנונות פסקאות ותווים כולל הורשה מרובת רמות (basedOn), הזחות, יישור, גופנים וצבעים, לצד פענוח היפר-קישורים, עוגנים והפניות צולבות.",
          "en": "Full extraction of custom paragraph and character styles with basedOn inheritance, indents, alignments, and fonts, plus hyperlink, anchor and cross-reference parsing."
        },
        "badge": {
          "he": "סגנונות וקישורים ב-DOCX",
          "en": "DOCX Styles & Links"
        }
      },
      {
        "id": "forced-odd-recto-blank",
        "icon": "book-open",
        "title": {
          "he": "פתיחת פרק בעמוד ימין (Recto) והזרקת עמוד חלק אוטומטית",
          "en": "Forced Odd-Page (Recto) Section Opening & Automatic Blank Verso Page Injection"
        },
        "description": {
          "he": "כפיית פתיחת סימנים בעמוד אי-זוגי ימני עם הזרקה אוטומטית של עמוד שמאל חלק מסונכרן (is_blank) ללא עמודות תוכן או כותרות עליונות.",
          "en": "Enforced odd-page chapter starts with synchronized blank verso page injection suppressing frames and running headers."
        },
        "badge": {
          "he": "פתיחת ימין כפויה",
          "en": "Forced Recto & Blank Verso"
        }
      }
    ],
    "badge": {
      "he": "גרסה נוכחית",
      "en": "Current Version"
    }
  },
  {
    "version": "0.35.0",
    "releaseDate": "2026-11-07",
    "importance": "major",
    "title": {
      "he": "ייבוא DOCX מתקדם (הערות שוליים, טבלאות ורשימות), ריבוי מדורי הערות במקביל, ניהול צבע ICC/PDF-X ומנוע GREP חי",
      "en": "Advanced DOCX Import, Multi-Apparatus Footnotes, ICC Color Management & Live GREP Engine"
    },
    "summary": {
      "he": "שחרור גרסה 0.35.0 המשלים ארבע יכולות ליבה לעימוד ספרי קודש וספרות תורנית מקצועית: ייבוא מלא מקובצי Word כולל חילוץ הערות שוליים וקישורן לטקסט הראשי, טבלאות RTL ורשימות ממוספרות מקוננות; מערכת הערות שוליים רב-מדורית במקביל (כגון מדור מקורות ב-2 טורים ומדור ביאורים בטור רחב) עם איזון גובה דינמי וקווי הפרדה; מנוע ניהול צבע קדם-דפוס ופרופילי ICC (FOGRA39, FOGRA51, GRACoL, SWOP) עם הגבלת עומס דיו (TAC <= 300%) והטמעת OutputIntent תקני ב-PDF/X-1a ו-PDF/X-4; ומנוע חוקי GREP חי לעיצוב אוטומטי בזמן אמת ללא שינוי טקסט המקור.",
      "en": "Release 0.35.0 delivering four core capabilities: full DOCX import extracting footnotes, nested RTL tables, and numbered lists; parallel multi-apparatus footnotes with independent columns, numbering, proportional height budgeting, and separator rules; pre-press ICC color management (FOGRA39, FOGRA51, GRACoL, SWOP) with GCR/UCR TAC <= 300% and embedded PDF/X OutputIntent profiles; and a non-destructive Live GREP regex styling engine."
    },
    "changes": [
      {
        "category": "features",
        "text": {
          "he": "חילוץ אוטומטי של הערות שוליים (word/footnotes.xml), טבלאות מקוננות ורשימות ממוספרות (word/numbering.xml) בייבוא קובצי DOCX",
          "en": "Extract footnotes, nested tables, and hierarchical numbered lists from DOCX archives"
        }
      },
      {
        "category": "features",
        "text": {
          "he": "תמיכה בריבוי מדורי הערות שוליים עצמאיים במקביל עם מספור, כמות טורים, גופנים וקווי הפרדה ייחודיים לכל מדור",
          "en": "Support multiple parallel footnote apparatuses with per-apparatus columns, numbering, typography, and separator rules"
        }
      },
      {
        "category": "features",
        "text": {
          "he": "מנוע ניהול צבע קדם-דפוס בליבת ה-Rust התומך בפרופילי FOGRA39, FOGRA51, ISO Coated v2, GRACoL 2013 ו-SWOP עם הטמעת DestOutputProfile ב-PDF/X-1a ו-PDF/X-4",
          "en": "Rust pre-press color management engine with GCR/UCR separation, 300% TAC enforcement, and embedded ICC profiles in PDF/X"
        }
      },
      {
        "category": "features",
        "text": {
          "he": "מנוע חוקי GREP חי בליבת ה-Rust ובממשק המשתמש עם תבניות מוכנות לעימוד תורני ויכולת הוספת כללי Regex מותאמים אישית",
          "en": "Live non-destructive GREP regex rule engine in Rust and UI inspector with built-in Torah typesetting presets"
        }
      }
    ],
    "highlights": [
      {
        "id": "docx-advanced-import",
        "icon": "file",
        "title": {
          "he": "חילוץ הערות שוליים, טבלאות ורשימות ממוספרות מ-Word",
          "en": "DOCX Footnotes, Nested Tables & Numbered Lists Import"
        },
        "description": {
          "he": "קריאה ישירה של word/footnotes.xml, word/numbering.xml וטבלאות מקוננות מקובץ ה-DOCX ושיבוצם האוטומטי בתזרימי המסמך עם עוגנים מקושרים.",
          "en": "Direct extraction of word/footnotes.xml, word/numbering.xml, and tables into linked document flows."
        },
        "badge": {
          "he": "ייבוא וורד מלא",
          "en": "Full DOCX Import"
        }
      },
      {
        "id": "multi-apparatus-footnotes",
        "icon": "layers",
        "title": {
          "he": "ריבוי מערכות הערות שוליים עצמאיות במקביל",
          "en": "Parallel Multi-Apparatus Footnote Channels"
        },
        "description": {
          "he": "תמיכה במדורי הערות מקבילים בתחתית העמוד (מדור מקורות באותיות ובשני טורים לצד מדור ביאורים במספרים ובטור אחד) עם חלוקת תקציב גובה וקווי הפרדה.",
          "en": "Independent bottom footnote apparatuses with custom columns, numbering schemes, dynamic height budgeting, and separator rules."
        },
        "badge": {
          "he": "רב-מדורי",
          "en": "Multi-Apparatus"
        }
      },
      {
        "id": "icc-color-pdfx",
        "icon": "check",
        "title": {
          "he": "ניהול צבע מקצועי ופרופילי ICC מוטמעים ב-PDF/X",
          "en": "Professional ICC Color Management & PDF/X OutputIntent"
        },
        "description": {
          "he": "המרת RGB ל-CMYK בשיטת GCR/UCR עם הגבלת דיו ל-300%, שמירת טקסט שחור 100% K והטמעת פרופיל DestOutputProfile תקני (FOGRA39/51, GRACoL, SWOP).",
          "en": "GCR/UCR RGB-to-CMYK separation with 300% total ink limit, pure 100% K black text, and embedded ICC OutputIntent streams."
        },
        "badge": {
          "he": "קדם-דפוס ICC",
          "en": "ICC & PDF/X"
        }
      },
      {
        "id": "live-grep-engine",
        "icon": "sparkle",
        "title": {
          "he": "מנוע ביטויים רגולריים (GREP) חי לעיצוב אוטומטי",
          "en": "Non-Destructive Live GREP Styling Engine"
        },
        "description": {
          "he": "החלת סגנונות תו אוטומטית בזמן אמת (הקטנת מראי מקומות בסוגריים ל-80%, הדגשת ראשי תיבות ומילות פתיחה בגמרא) מבלי לשנות את טקסט המקור.",
          "en": "Real-time non-destructive regex styling for parenthetical citations, acronyms, and opening words."
        },
        "badge": {
          "he": "מנוע GREP חי",
          "en": "Live GREP Engine"
        }
      }
    ],
    "badge": {
      "he": "גרסה קודמת",
      "en": "Previous Version"
    }
  },
  {
    "version": "0.34.11",
    "releaseDate": "2026-11-07",
    "importance": "patch",
    "title": {
      "he": "יישור קנבס בתצוגה משולבת, פס פקודות מורחב, שמירה בתיקיית פרויקטים, שימור שינוי שם והסבר שכבות",
      "en": "Split View Canvas Centering, Comfortable Top Bar, Projects Folder Autosave, Persistent Renaming & Layer Guides"
    },
    "summary": {
      "he": "שחרור גרסה 0.34.11 המשפר את נוחות העבודה ואמינות הנתונים: יישור ממורכז ואוטומטי של עמודי הקנבס במעבר לתצוגה משולבת (Split View) במקום בריחה שמאלה, הרחבת פס הפקודות העליון ל-50 פיקסלים בסטנדרט שולחני מרווח ונוח, מנגנון שמירה אוטומטי מלא של מסמכים בתיקיית הפרויקטים של התוכנה, שימור וסנכרון מלא של שינוי שם מסמך מול הקובץ הפיזי בדיסק, הוספת הסבר ברור ומצב חי בטאב השכבות, ותיקון כפילות כותרת השמירה האוטומטית בהגדרות.",
      "en": "Release 0.34.11 improving workflow comfort and data persistence: automatic horizontal centering of canvas pages when entering split view preventing off-screen drift, comfortable 50px top command bar, continuous document auto-saving directly into the application Projects directory, persistent renaming synced to disk packages, clear layer explanations with live statuses, and Settings modal duplicate title fix."
    },
    "changes": [
      {
        "category": "fixes",
        "text": {
          "he": "מרכוז אוטומטי מלא של עמודי הקנבס בעת מעבר לתצוגה משולבת (Split View) ובגרירת מחיצת החלוקה",
          "en": "Automatic horizontal canvas centering when switching to split view and resizing layout divider"
        }
      },
      {
        "category": "improvements",
        "text": {
          "he": "הרחבת גובה פס הפקודות העליון ל-50px ועיצוב מרווח ונוח לכל הפקדים",
          "en": "Expand top system bar height to 50px providing comfortable and spacious desktop controls"
        }
      },
      {
        "category": "features",
        "text": {
          "he": "שמירה אוטומטית מלאה של מסמכים בתיקיית הפרויקטים של התוכנה וזיהוי נתיב פרויקטים מובנה",
          "en": "Integrated projects directory detection and continuous automatic saving of active documents"
        }
      },
      {
        "category": "fixes",
        "text": {
          "he": "שימור קבוע של שם המסמך בעת עריכה וסנכרון שינוי השם עם הקובץ בדיסק",
          "en": "Fix document rename reversion bug and sync rename with disk storage"
        }
      },
      {
        "category": "improvements",
        "text": {
          "he": "הוספת כרטיס הסבר מפורט ומצב חי (מוצג/נעול) לכל פריט במסך השכבות בסרגל הימני",
          "en": "Add descriptive guide card and live state indicators in the right sidebar Layers panel"
        }
      },
      {
        "category": "fixes",
        "text": {
          "he": "תיקון כפילות כותרת \"שמירה אוטומטית של מסמך\" במסך ההגדרות במראה",
          "en": "Remove duplicate autosave section header in Settings modal appearance tab"
        }
      }
    ],
    "highlights": [
      {
        "id": "split-view-center",
        "icon": "split",
        "title": {
          "he": "מרכוז עמוד אוטומטי בתצוגה משולבת",
          "en": "Automatic Page Centering in Split View"
        },
        "description": {
          "he": "במעבר לתצוגה משולבת או שינוי גודל המחיצה, העמוד מתיישר אוטומטית למרכז שטח הקנבס שנותר לו ללא בריחה שמאלה מחוץ לחלון.",
          "en": "When switching to split view or adjusting divider, pages automatically center in remaining viewport instead of drifting off-screen."
        },
        "badge": {
          "he": "תצוגה משולבת",
          "en": "Split View"
        }
      },
      {
        "id": "topbar-comfort",
        "icon": "canvas",
        "title": {
          "he": "פס פקודות עליון מורחב, נוח ונגיש",
          "en": "Spacious & Comfortable Top Command Bar"
        },
        "description": {
          "he": "שורת הפקודות העליונה הורחבה לגובה 50 פיקסלים בסטנדרט שולחני מודרני עם כפתורים, שדות חיפוש וכותרת נוחים ללחיצה.",
          "en": "Top command bar heightened to 50px conforming to spacious desktop UI with comfortable hit targets."
        },
        "badge": {
          "he": "פס עליון",
          "en": "Top Command Bar"
        }
      },
      {
        "id": "project-autosave",
        "icon": "folder",
        "title": {
          "he": "שמירה אוטומטית רציפה בתיקיית הפרויקטים",
          "en": "Continuous Autosave to Dedicated Projects Directory"
        },
        "description": {
          "he": "כל מסמך חדש נשמר אוטומטית ברקע בתיקיית הפרויקטים של התוכנה (גם ללא צורך ב-Ctrl+Shift+S) ומעודכן ברשימת הפרויקטים האחרונים.",
          "en": "Continuous autosave automatically writes new documents into the dedicated Projects folder and updates recent projects list."
        },
        "badge": {
          "he": "תיקיית פרויקטים",
          "en": "Projects Directory"
        }
      },
      {
        "id": "document-rename",
        "icon": "file",
        "title": {
          "he": "שימור מלא של שינוי שם מסמך",
          "en": "Persistent Document Renaming"
        },
        "description": {
          "he": "שינוי שם מסמך (בלחיצה כפולה או F2) נשמר לצמיתות, מעדכן את שם הקובץ בדיסק, ואינו חוזר לשם הישן בעת ביצוע פעולה או שמירה.",
          "en": "Renaming document titles updates the underlying physical file and remains permanently without reverting on subsequent actions."
        },
        "badge": {
          "he": "שינוי שם",
          "en": "Rename Document"
        }
      }
    ],
    "badge": {
      "he": "גרסה קודמת",
      "en": "Previous Version"
    }
  },
  {
    "version": "0.34.10",
    "releaseDate": "2026-11-06",
    "importance": "patch",
    "title": {
      "he": "פתיחה ישירה למסך הבית, פס עליון מעודכן, עיצוב סרגל שמאלי משודרג ומתקין חכם",
      "en": "Direct Home Screen Launch, Standard System Titlebar, Refined Left Sidebar & Smart Installer"
    },
    "summary": {
      "he": "שחרור גרסה 0.34.10 המשפר את חוויית השימוש: פתיחה ישירה ומיידית למסך הבית ללא הבהוב או פתיחת פרויקט מקדים, הרחבת הפס העליון וכפתורי החלון לסטנדרט תוכנות שולחניות (38px), העברת \"מה חדש\" בלעדית לסרגל השמאלי עם מנגנון הרחבה וכיווץ מעוצב ואלגנטי, ושדרוג מלא של המתקין: רישיון לקריאה בלבד ללא אפשרות הקלדה, שיוך בלעדי לקובצי tok והסרת tokbook, וזיהוי אוטומטי של התקנה קיימת לשדרוג מהיר ללא שלבים מיותרים.",
      "en": "Release 0.34.10 improving core user experience: instant launch directly to the Home screen without flickering or opening prior projects, widened system titlebar and window buttons (38px), exclusive relocation of What's New into the left sidebar with a sleek expand/collapse rail, and comprehensive installer upgrades including read-only license display, unconditional .tok association, and smart update detection."
    },
    "changes": [
      {
        "category": "fixes",
        "text": {
          "he": "ביטול טעינת פרויקט זמני בעת הפעלת התוכנה ופתיחה ישירה של מסך הבית ללא הבהוב",
          "en": "Eliminate pre-rendered dummy document on startup and launch directly to Home screen"
        }
      },
      {
        "category": "improvements",
        "text": {
          "he": "הרחבת הפס העליון ל-38px וכפתורי מזער/הגדל/סגור ל-48px בסטנדרט שולחני מלא",
          "en": "Widen titlebar to 38px and caption buttons to 48px conforming to standard desktop OS conventions"
        }
      },
      {
        "category": "improvements",
        "text": {
          "he": "העברת כפתור \"מה חדש\" עם נקודת התראה חיה מהפס העליון לסרגל השמאלי בלבד",
          "en": "Move What's New trigger with live unread dot from top system bar to left sidebar exclusively"
        }
      },
      {
        "category": "improvements",
        "text": {
          "he": "עיצוב מחדש של מצב כיווץ/הרחבה בסרגל השמאלי עם פס כלים קומפקטי ונקי",
          "en": "Redesign left sidebar collapse/expand rail with compact icon controls and clean layout"
        }
      },
      {
        "category": "fixes",
        "text": {
          "he": "נעילת תיבת הרישיון במתקין לקריאה בלבד ללא אפשרות הקלדה או שינוי טקסט",
          "en": "Lock license agreement memo in installer to read-only preventing keyboard input"
        }
      },
      {
        "category": "improvements",
        "text": {
          "he": "שיוך אוטומטי מלא לקובצי .tok במתקין והסרה מלאה של .tokbook",
          "en": "Unconditional automatic association for .tok files and complete removal of .tokbook"
        }
      },
      {
        "category": "features",
        "text": {
          "he": "זיהוי אוטומטי של התקנות קודמות במתקין ודילוג על שלבי קיצור הדרך לשדרוג מהיר",
          "en": "Automatic previous installation detection skipping shortcut prompts for streamlined upgrades"
        }
      },
      {
        "category": "fixes",
        "text": {
          "he": "הסרת כפתורי ייבוא ופתיחה כפולים מראש סרגל הפרויקטים האחרונים במסך הבית",
          "en": "Remove redundant import and open buttons from recent projects sidebar header"
        }
      },
      {
        "category": "fixes",
        "text": {
          "he": "הסרת כפתור בדיקת עדכונים מתחתית מגירת מה חדש בהתאם לסטנדרט התוכנה",
          "en": "Remove check for updates button from What's New drawer footer"
        }
      },
      {
        "category": "improvements",
        "text": {
          "he": "אינדיקטור עדכונים כחול עם מונה מספרי של שינויים שלא נקראו על כפתור העדכונים בסרגל הצד",
          "en": "Blue update badge displaying unread changelog count on sidebar What's New button"
        }
      },
      {
        "category": "features",
        "text": {
          "he": "חיבור חי של קווי עזר לשולי העמוד (Top, Bottom, Inside, Outside) לקנבס וחסימת תווים שאינם ספרות בשדות מספריים",
          "en": "Real-time dynamic page margin guides reflecting inspector settings and numeric-only input restriction"
        }
      }
    ],
    "highlights": [
      {
        "id": "home-screen-direct",
        "icon": "brand",
        "title": {
          "he": "פתיחה ישירה וחלקה למסך הבית",
          "en": "Direct & Instant Home Screen Launch"
        },
        "description": {
          "he": "התוכנה נפתחת ישירות למסך הבית ללא הבהוב מקדים של פרויקט ריק, עם טעינה מיידית וללא פתיחה שגויה של פרויקטים ישנים.",
          "en": "The application opens directly to the Home screen without project flashing, pre-rendering dummy documents, or unexpected document loads."
        },
        "badge": {
          "he": "פתיחה ישירה",
          "en": "Direct Launch"
        }
      },
      {
        "id": "standard-titlebar",
        "icon": "maximize",
        "title": {
          "he": "פס עליון וכפתורי חלון בסטנדרט שולחני",
          "en": "Desktop Standard Titlebar & Window Controls"
        },
        "description": {
          "he": "הגבהת הפס העליון ל-38 פיקסלים וכפתורי איקס ומיזעור רחבים ונוחים (48 פיקסלים) התואמים את הסטנדרט המקובל בתוכנות שולחניות.",
          "en": "Heightened system titlebar to 38px and broadened window buttons to 48px matching native desktop application conventions."
        },
        "badge": {
          "he": "פס עליון מורחב",
          "en": "Standard Titlebar"
        }
      },
      {
        "id": "left-sidebar-whatsnew",
        "icon": "sparkle",
        "title": {
          "he": "עיצוב מלוטש לסרגל השמאלי והעברת \"מה חדש\"",
          "en": "Refined Left Sidebar & Dedicated What's New Integration"
        },
        "description": {
          "he": "מנגנון הרחבה וכיווץ מעוצב, נקי ואלגנטי ללא טקסט אנכי מעוות, עם שילוב כפתור \"מה חדש\" ונקודת התראה חיה בלעדית בסרגל השמאלי.",
          "en": "Elegant and sleek sidebar expand/collapse rail with live unread update indicator badge, exclusive to the left properties sidebar."
        },
        "badge": {
          "he": "סרגל שמאלי",
          "en": "Left Sidebar"
        }
      },
      {
        "id": "installer-upgrades",
        "icon": "layers",
        "title": {
          "he": "מתקין שולחני משודרג וזיהוי גרסה קיימת",
          "en": "Upgraded Desktop Installer with Update Detection"
        },
        "description": {
          "he": "רישיון מוגן מפני הקלדה, שיוך אוטומטי מוחלט לקובצי tok (ללא tokbook), וזיהוי אוטומטי של גרסה ישנה לקיצור תהליך השדרוג.",
          "en": "Read-only license memo, unconditional native .tok file association, and smart previous version detection for accelerated installation flow."
        },
        "badge": {
          "he": "שידרוג מתקין",
          "en": "Modern Installer"
        }
      }
    ],
    "badge": {
      "he": "גרסה קודמת",
      "en": "Previous Version"
    }
  },
  {
    "version": "0.34.9",
    "releaseDate": "2026-11-06",
    "importance": "minor",
    "title": {
      "he": "טיפוגרפיה מסורתית מקראית, מערך הערות רב-שכבתי, יחסי תזרימים דינמיים וסנכרון עיצוב חי",
      "en": "Biblical Masoretic Typography, Multi-Apparatus Footnotes, Dynamic Rabbinic Flow Ratios & Live Styling Pipeline"
    },
    "summary": {
      "he": "שחרור גרסה 0.34.9 המשלב תמיכה טיפוגרפית מלאה בטקסט מקראי ומסורתי (נון הפוכה, פסיק, מתג, טעמי המקרא וגליפים מקראיים ב-OpenType), פריסת הערות רב-שכבתית מקבילה (מספר מנגנוני הערות ופירושים נפרדים בתחתית העמוד), יחסי תזרימים גמישים לעימוד תלמודי ורבני רב-טורי, שימור עיצובים וטלאי טיפוגרפיה בעורך הרציף, וסנכרון מלא של צינור הסגנונות בין סרגל המאפיינים, סרגל הכלים והקנבס.",
      "en": "Release 0.34.9 delivering complete Masoretic biblical typography (Nun Hafukha, Paseq, Meteg, cantillation marks and biblical OpenType shaping variants), parallel multi-apparatus footnote layouts, flexible multi-flow column width proportions for Talmudic and rabbinic spreads, persistent typography patches in story DOM, and unified live styling pipeline across inspector, toolbar, and canvas."
    },
    "changes": [
      {
        "category": "features",
        "text": {
          "he": "תמיכה טיפוגרפית מקיפה בטעמי המקרא, פסיק, מתג ונון הפוכה במנועי העיצוב והקדם-דפוס",
          "en": "Comprehensive biblical typography with cantillation marks, paseq, meteg, and nun hafukha in shaping and pre-press pipelines"
        }
      },
      {
        "category": "features",
        "text": {
          "he": "פריסת הערות רב-שכבתית מקבילה (Multi-Apparatus) עם הגדרות גובה, קווי הפרדה ומספור עצמאי",
          "en": "Parallel multi-apparatus footnote layout supporting distinct apparatus configurations, custom separators, and independent numbering"
        }
      },
      {
        "category": "features",
        "text": {
          "he": "חלוקת רוחב עמודות פרופורציונלית מותאמת אישית בתבניות 2, 3 ו-4 תזרימים (ש\"ס ומקראות גדולות)",
          "en": "Proportional column width distribution in 2, 3, and 4 stream layouts with custom width ratios and recto/verso spine tracking"
        }
      },
      {
        "category": "improvements",
        "text": {
          "he": "שימור טלאי טיפוגרפיה ועיצוב מקומי בעת המרת DOM בעורך הסיפור הרציף (Story DOM)",
          "en": "Preservation of typography patches and inline span styling during bidirectional DOM conversion in story editor"
        }
      },
      {
        "category": "improvements",
        "text": {
          "he": "סנכרון חי של שינויי פונט, גודל, ריווח ויישור ישירות מקנבס העריכה ומסרגל המאפיינים",
          "en": "Real-time synchronization of font family, size, leading, tracking, and alignment directly from editor canvas and inspector"
        }
      },
      {
        "category": "fixes",
        "text": {
          "he": "תיקון דרישות עיצוב קוד ב-CI ב-Rustfmt ושמירה על יציבות מלאה של צינור הבדיקות האוטומטי",
          "en": "Fix Rustfmt formatting compliance across crates/tok-typeset for CI stability"
        }
      }
    ],
    "highlights": [
      {
        "id": "masoretic-typography",
        "icon": "typography",
        "title": {
          "he": "טיפוגרפיה מקראית ומסורתית מתקדמת",
          "en": "Advanced Biblical Masoretic Typography"
        },
        "description": {
          "he": "עיצוב מדויק של תווי מסורה עבריים כולל נון הפוכה, פסיק, מתג עליון ותחתון, כללי הצמדת טעמים והחלת תכונות OpenType ייעודיות לטקסט מקראי.",
          "en": "Native biblical Hebrew shaping support including Nun Hafukha, Paseq, upper/lower Meteg, cantillation anchoring, and biblical OpenType font features."
        },
        "badge": {
          "he": "טיפוגרפיה מקראית",
          "en": "Masoretic Typography"
        }
      },
      {
        "id": "multi-apparatus",
        "icon": "layers",
        "title": {
          "he": "מערך הערות שוליים רב-שכבתי ומקבילי",
          "en": "Parallel Multi-Apparatus Footnote Bands"
        },
        "description": {
          "he": "תמיכה במגוון מנגנוני הערות מקבילים על אותו עמוד (הערות שוליים, ביאורים ומראי מקומות) עם סימונים עצמאיים והקצאת גובה מאוזנת.",
          "en": "Multiple simultaneous parallel footnote bands on the same page (notes, glosses, critical apparatus) with distinct numbering schemes and balanced height allocation."
        },
        "badge": {
          "he": "מערך הערות מקבילי",
          "en": "Multi-Apparatus"
        }
      },
      {
        "id": "rabbinic-flow-ratios",
        "icon": "flows",
        "title": {
          "he": "יחסי רוחב דינמיים לתזרימים רבניים",
          "en": "Dynamic Flow Width Ratios for Rabbinic Layouts"
        },
        "description": {
          "he": "שליטה מדויקת ביחסי רוחב עמודות בעימוד ש\"ס ומקראות גדולות (2, 3 ו-4 תזרימים) תוך שמירה מלאה על עקרון שדרה-שוליים recto/verso.",
          "en": "Precise column width ratio distribution for 2, 3, and 4 stream Talmudic and Mikraot Gedolot spreads with full recto/verso spine-margin symmetry."
        },
        "badge": {
          "he": "יחסי תזרימים",
          "en": "Flow Ratios"
        }
      },
      {
        "id": "live-styling-pipeline",
        "icon": "sliders",
        "title": {
          "he": "סנכרון סגנונות וטיפוגרפיה חי בין הרכיבים",
          "en": "Real-Time Styling Pipeline Synchronization"
        },
        "description": {
          "he": "חיבור ישיר ורציף בין עריכת סגנונות בסרגל המאפיינים, פקדי הטיפוגרפיה בסרגל העליון, והקרנת ה-DOM בקנבס עם שימור טלאי עיצוב ב-Story DOM.",
          "en": "Continuous bidirectional synchronization between inspector properties, toolbar typography controls, and canvas DOM projection with lossless patch preservation."
        },
        "badge": {
          "he": "סנכרון סגנונות חי",
          "en": "Live Styling"
        }
      }
    ],
    "badge": {
      "he": "גרסה קודמת",
      "en": "Previous Version"
    }
  },
  {
    "version": "0.34.4",
    "releaseDate": "2026-11-06",
    "importance": "minor",
    "title": {
      "he": "הזזה חופשית ונעילת תיבות בעורך, תזרימים מותאמים אישית (טורים מפוצלים), סינון סגנונות ובחירת תבנית מודרכת",
      "en": "Free Frame Movement & Locking, Custom Flows with Split Edge Layout, Active Flow Style Filtering & Guided Template Creation"
    },
    "summary": {
      "he": "שחרור גרסה 0.34.4 המוסיף שליטה ישירה ואינטואיטיבית בתיבות טקסט על גבי הקנבס כולל גרירה חופשית ונעילת מיקום, אפשרות הוספת תזרימים מותאמים אישית עם תמיכה בבלוקים מפוצלים בקצוות הזורמים לפי גובה, סינון סגנונות ממוקד לפי התבנית הפעילה, ומסלול פתיחת מסמך חדש מודרך עם בחירת תבנית מיידית והמלצה על ספר רציף.",
      "en": "Release 0.34.4 introducing direct canvas text frame dragging and location locking, custom text flow creation with split edge dual-margin block streaming by height, template-specific style filtering in structure bar, and guided new document creation with immediate template selection defaulting to continuous prose."
    },
    "changes": [
      {
        "category": "features",
        "text": {
          "he": "גרירה ושינוי גודל אינטראקטיביים של תיבות טקסט בעורך עם עדכון קואורדינטות חי בסרגל המאפיינים",
          "en": "Interactive text frame dragging and resizing directly on canvas with live coordinate synchronization in inspector"
        }
      },
      {
        "category": "features",
        "text": {
          "he": "מנגנון נעילת תיבות טקסט (Lock/Unlock) מתגית התיבה ובסרגל המאפיינים למניעת שינויים לא רצויים",
          "en": "Text frame position and size locking toggle on frame tag and contextual inspector"
        }
      },
      {
        "category": "features",
        "text": {
          "he": "הוספת תזרימי טקסט חדשים בכל תבנית ספר דרך כפתור קומפקטי וחלונית הגדרה ייעודית",
          "en": "Custom text flow creation across any layout template via a compact button and dedicated modal dialog"
        }
      },
      {
        "category": "features",
        "text": {
          "he": "תמיכה במבנה בלוקים מפוצלים בקצוות (שמאל וימין ללא חיבור ביניהם עם זרימה לפי גובה) לתזרימים מותאמים",
          "en": "Split edge dual margin layout blocks flowing text by height without intermediate connecting elements"
        }
      },
      {
        "category": "improvements",
        "text": {
          "he": "סינון סגנונות בסרגל הימני להצגת סגנונות רלוונטיים בלבד לתבנית ולתזרימים הפעילים במסמך",
          "en": "Dynamic style token filtering in structure bar displaying exclusively styles relevant to active template flows"
        }
      },
      {
        "category": "improvements",
        "text": {
          "he": "יצירת מסמך חדש פותחת מיד את מסך בחירת התבנית, וברירת המחדל מוגדרת ל'ספר רציף'",
          "en": "New document creation presents template chooser immediately, defaulting to continuous prose layout"
        }
      }
    ],
    "highlights": [
      {
        "id": "frame-drag-lock",
        "icon": "layers",
        "title": {
          "he": "הזזה חופשית ונעילה ישירה על הקנבס",
          "en": "Direct Canvas Frame Dragging & Locking"
        },
        "description": {
          "he": "אפשרות גרירה ושינוי גודל ישירים של תיבות טקסט במרחב העבודה עם מנגנון נעילה להגנה מפני תזוזה מקרית.",
          "en": "Freehand dragging and resizing of text frames directly on the editor canvas with instant locking guards."
        },
        "badge": {
          "he": "הזזה ונעילה",
          "en": "Drag & Lock"
        }
      },
      {
        "id": "custom-flows",
        "icon": "flows",
        "title": {
          "he": "הוספת תזרימים ובלוקים מפוצלים בקצוות",
          "en": "Custom Text Flows & Split Edge Layout"
        },
        "description": {
          "he": "כפתור ייעודי קומפקטי וחלונית עיצוב להוספת תזרימי טקסט חדשים, כולל חצי בלוק בקצה אחד וחצי בקצה שני ללא חיבור ביניהם הזורמים לפי גובה.",
          "en": "Dedicated compact button and configuration modal for custom flows, featuring dual split edge margin blocks streaming text by height."
        },
        "badge": {
          "he": "תזרימים מותאמים",
          "en": "Custom Flows"
        }
      },
      {
        "id": "template-onboarding",
        "icon": "templateBook",
        "title": {
          "he": "בחירת תבנית מודרכת וברירת מחדל ספר רציף",
          "en": "Guided Template Picker & Prose Default"
        },
        "description": {
          "he": "פתיחת מסמך חדש מציגה ישירות את חלון בחירת התבנית המעוצב עם המלצה ברורה על תבנית ספר רציף.",
          "en": "New document workflow prompts layout template chooser immediately, with continuous prose set as default recommendation."
        },
        "badge": {
          "he": "בחירת תבנית",
          "en": "Guided Templates"
        }
      }
    ],
    "badge": {
      "he": "גרסה קודמת",
      "en": "Previous Version"
    }
  },
  {
    "version": "0.34.3",
    "releaseDate": "2026-11-06",
    "importance": "major",
    "title": {
      "he": "מרחב עבודה מודרני, שמירה אוטומטית מתמשכת, סרגלים מודולריים ומנוע טיפוגרפיה מורחב",
      "en": "Modern Workspace UI, Continuous Autosave, Modular Sidebars & Enhanced Typography"
    },
    "summary": {
      "he": "שחרור רשמי של גרסה 0.34.3 הכולל עיצוב מחדש של מרחב העבודה עם פס כותרת דק (32px) ובקרות חלון מובנות, סרגלים מודולריים מתקפלים, מערכת שמירה אוטומטית מתמשכת ברקע ושחזור טיוטות עמיד, התאמת ניגודיות, סילוק פרויקטי דמו ואריזת שולחן עבודה מוקשחת.",
      "en": "Official release 0.34.3 delivering modern workspace redesign with slim 32px titlebar and native window controls, modular collapsible sidebars, continuous background autosave and resilient draft recovery, contrast harmonization, demo project cleanup, and hardened desktop packaging."
    },
    "changes": [
      {
        "category": "features",
        "text": {
          "he": "פס כותרת דק (32px) במרכז החלון עם בקרות מובנות (מזעור, הגדלה, סגירה) ועריכת שם פרויקט בלחיצה כפולה",
          "en": "Centered slim 32px titlebar with window controls and double-click rename"
        }
      },
      {
        "category": "features",
        "text": {
          "he": "חלוקת סרגל המאפיינים השמאלי לכרטיסיות מופרדות בקו ובגוון בהיר יותר עם כפתור צמצום והרחבה",
          "en": "Left inspector partitioned into distinct cards with dividing lines, subtle brightness contrast, and collapse/expand toggle"
        }
      },
      {
        "category": "features",
        "text": {
          "he": "כפתור מה חדש עם אייקון כוכב עדכונים ייעודי בצד שמאל למעלה ותצוגה תמציתית של יומן הגרסאות",
          "en": "What's New button with star icon at top-left and concise changelog summary presentation"
        }
      },
      {
        "category": "features",
        "text": {
          "he": "סרגל ימני מתקפל בעיצוב מסילה ופאנל עם כפתור קיפול כיווני וכפתור אודות תחתון",
          "en": "Right structure bar with rail/panel layout, directional collapse button, and bottom about button"
        }
      },
      {
        "category": "improvements",
        "text": {
          "he": "התאמת ניגודיות צבעים והפרדות קו בכל ערכות הנושא של התוכנה (כהה, בהיר וניגודיות גבוהה)",
          "en": "Harmonized contrast and line separators across all themes (dark, light, and high contrast)"
        }
      },
      {
        "category": "fixes",
        "text": {
          "he": "הסרת פרויקטי דמו ממסך הבית, מניעת רישום פרויקטי דמה בהיסטוריה וטיהור רשומות ישנות מזיכרון התוכנה",
          "en": "Purged demo projects from home screen and storage, preventing demo entries in recent projects history"
        }
      },
      {
        "category": "features",
        "text": {
          "he": "מנגנון שמירה אוטומטית מתמשכת ברקע (Autosave) ואינדיקטור שינויים שטרם נשמרו",
          "en": "Continuous background autosave mechanism with unsaved change indicators"
        }
      },
      {
        "category": "features",
        "text": {
          "he": "שחזור טיוטות אוטומטי (Draft Recovery) במקרה של יציאה או סגירה בלתי צפויה",
          "en": "Automated draft recovery prompt on application startup after abnormal termination"
        }
      },
      {
        "category": "improvements",
        "text": {
          "he": "הגנת סגירת חלון הממתינה להשלמת שמירה בדיסק למניעת איבוד מידע",
          "en": "Window close guard strictly awaiting pending save operations before closing"
        }
      },
      {
        "category": "fixes",
        "text": {
          "he": "הבטחת בניית חבילת UI רעננה בתהליך אריזת ה-Desktop ותיעוד שגיאות קונסול מרנדרר",
          "en": "Ensured fresh UI bundle compilation during desktop packaging and added renderer console error logging"
        }
      }
    ],
    "highlights": [
      {
        "id": "modern-workspace",
        "icon": "sparkle",
        "title": {
          "he": "מרחב עבודה נקי ורחב",
          "en": "Uncluttered Expansive Workspace"
        },
        "description": {
          "he": "הארכת סרגלי הצד עד לפס הכותרת הדק (32px) במקום הסרגל העליון הישן, ליצירת משטח עבודה רציף ללא הסחות דעת.",
          "en": "Full-height sidebars reaching the slim 32px titlebar for a continuous, distraction-free typesetting canvas."
        },
        "badge": {
          "he": "מרחב עבודה",
          "en": "Workspace"
        }
      },
      {
        "id": "collapsible-sidebars",
        "icon": "layers",
        "title": {
          "he": "שליטה מודולרית בסרגלי המבנה והמאפיינים",
          "en": "Modular Structure and Inspector Controls"
        },
        "description": {
          "he": "כפתורי הרחבה וקיפול ייעודיים, כרטיסיות מופרדות ויזואלית בשינוי בהירות עדין, וכפתורי הגדרות ואודות נגישים בתחתית.",
          "en": "Dedicated expand/collapse toggles, visual brightness contrast segmentation, and accessible bottom settings/about buttons."
        },
        "badge": {
          "he": "סרגלים מתקפלים",
          "en": "Collapsible Sidebars"
        }
      },
      {
        "id": "autosave-resilience",
        "icon": "check",
        "title": {
          "he": "שמירה אוטומטית מתמשכת ושחזור טיוטות",
          "en": "Continuous Autosave and Draft Recovery"
        },
        "description": {
          "he": "שמירה ברקע בכל עריכה, שחזור טיוטה מוגן לאחר סגירה פתאומית, וחסימת סגירת חלון עד לסיום כתיבת המסמך לדיסק.",
          "en": "Continuous background document saving, crash draft recovery, and window-close guards awaiting disk write completion."
        },
        "badge": {
          "he": "שמירה רציפה",
          "en": "Continuous Autosave"
        }
      }
    ],
    "badge": {
      "he": "גרסה קודמת",
      "en": "Previous Version"
    }
  },
  {
    "version": "0.33.0",
    "releaseDate": "2026-10-31",
    "importance": "major",
    "title": {
      "he": "מהפכת \"צורת הדף\" חיה, עגינה רב-תזרימית והקשחת דטרמיניזם",
      "en": "Living Tzurat HaDaf, Dynamic Multi-Flow Anchoring & Pre-Press Hardening"
    },
    "summary": {
      "he": "שחרור רשמי של גרסה 0.33.0 הכוללת עימוד רב-תזרימי חי לש\"ס ומקראות גדולות עם עגינה דו-כיוונית, גלישת עמודים מסונכרנת בזמן אמת, איזון גבהי טורים משותף, הקשחת מנוע הדטרמיניזם ואוטומציית שחרור גרסאות מלאה.",
      "en": "Official release 0.33.0 introducing Living Tzurat HaDaf with bi-directional multi-flow anchoring, real-time synchronized pagination cascading, shared column height balancing, determinism engine hardening, and automated CI/CD release workflow."
    },
    "changes": [
      {
        "category": "features",
        "text": {
          "he": "עגינה דו-כיוונית קנונית עם זיהוי דיבור המתחיל אוטומטי (ד\"ה) עבור דפי גמרא ומקראות גדולות",
          "en": "Canonical bi-directional anchoring with automated Dibur HaMatchil (DH) cue recognition"
        }
      },
      {
        "category": "features",
        "text": {
          "he": "גלישה מסונכרנת במעבר עמודים המונעת הופעת פירוש לפני העוגן המרכזי שלו (No Commentary Lead Invariant)",
          "en": "Synchronized multi-stream pagination strictly enforcing the no-commentary-lead invariant"
        }
      },
      {
        "category": "typography",
        "text": {
          "he": "איזון גובה תחתון פעיל בעמודי תלמוד ומקראות גדולות (Shared Column Height Balancing)",
          "en": "Active shared column height balancing aligning column bottom baselines"
        }
      },
      {
        "category": "typography",
        "text": {
          "he": "בקרת יתומים ואלמנות (Orphan/Widow Control) בחלוקת פירושים ארוכים במיוחד על פני עמודים",
          "en": "Strict orphan and widow control for oversized commentary paragraphs spanning page boundaries"
        }
      },
      {
        "category": "typography",
        "text": {
          "he": "יישור אופטי של שוליים (Optical Margin Alignment) לסימני פיסוק וגליפיים בולטים בעברית ובכיווניות מעורבת",
          "en": "Professional Optical Margin Alignment for punctuation and overhanging glyphs with full RTL and Hebrew support"
        }
      },
      {
        "category": "typography",
        "text": {
          "he": "איזון שורה אחרונה מאולץ באלגוריתם Knuth-Plass כולל אילוצי רוחב מינימלי ומיקום אופטימלי",
          "en": "Knuth-Plass constrained last-line balancing with minimum width constraints and optimal final-line placement"
        }
      },
      {
        "category": "typography",
        "text": {
          "he": "מנוע פוליגונים כללי וטורים ברוחב משתנה (L-Shape & Variable Columns) עם חיתוך רצועות שמרני",
          "en": "Arbitrary polygonal text regions, variable column geometry, and conservative band measure-profile generation"
        }
      },
      {
        "category": "typography",
        "text": {
          "he": "חלון מילת פתיחה עברי (Hebrew Drop Caps) עם מדידת תיבה תוחמת מדויקת של גליפים, ניקוד וטעמים",
          "en": "Hebrew Drop Caps with exact glyph outline bounding boxes and multi-line text-exclusion geometry"
        }
      },
      {
        "category": "improvements",
        "text": {
          "he": "שיפור מנגנון ה-CI ואיחוד בדיקות הדטרמיניזם להבטחת שחרור אוטומטי חלק",
          "en": "Streamlined CI determinism verification and automated release pipeline trigger"
        }
      }
    ],
    "highlights": [
      {
        "id": "living-tzurat-hadaf",
        "icon": "layers",
        "title": {
          "he": "מנוע עגינה רב-תזרימי דו-כיווני",
          "en": "Bi-Directional Multi-Flow Anchor Cascade Engine"
        },
        "description": {
          "he": "קישור לוגי אוטומטי בין פסקאות הטקסט הראשי למפרשים (רש\"י ותוספות), המאפשר גלישה והתרחבות דינמית בזמן אמת.",
          "en": "Strict logical binding between primary text segments and commentaries with dynamic cascading and absorption."
        },
        "badge": {
          "he": "צורת הדף חיה",
          "en": "Living Tzurat HaDaf"
        }
      },
      {
        "id": "determinism-hardening",
        "icon": "sparkle",
        "title": {
          "he": "הקשחת דטרמיניזם מוחלט בכל שלבי העימוד והייצוא",
          "en": "Absolute Pre-Press Output Determinism"
        },
        "description": {
          "he": "הבטחת שחזור ביט-אחר-ביט בייצוא PDF/X-1a ו-HTML בכל פלטפורמה, ללא תלות בסידורי גיבוב או מצבי זיכרון.",
          "en": "Guarantees bit-for-bit reproducible PDF/X-1a and HTML output across all platforms and execution environments."
        },
        "badge": {
          "he": "דטרמיניזם מלא",
          "en": "Full Determinism"
        }
      }
    ],
    "badge": {
      "he": "גרסה קודמת",
      "en": "Previous Version"
    }
  },
  {
    "version": "0.31.0",
    "releaseDate": "2026-10-31",
    "importance": "major",
    "title": {
      "he": "עימוד רב-תזרימי חי (\"צורת הדף\" דינמית) וסנכרון עוגנים דו-כיווני",
      "en": "Dynamic Multi-Flow Anchoring (\"Living Tzurat HaDaf\") & Synchronized Pagination"
    },
    "summary": {
      "he": "מימוש מלא של עימוד רב-תזרימי חי לתלמוד ומקראות גדולות: עגינה דו-כיוונית בין טקסט מרכזי לפירושים, גלישת עמודים מסונכרנת בזמן אמת, ואיזון גובה תחתון דינמי בכל הטורים.",
      "en": "Full end-to-end implementation of Living Tzurat HaDaf: bi-directional anchor linking between primary text and commentaries, real-time synchronized pagination across page boundaries, and dynamic shared column height balancing."
    },
    "changes": [
      {
        "category": "features",
        "text": {
          "he": "עגינה דו-כיוונית קנונית עם זיהוי דיבור המתחיל אוטומטי (ד\"ה) עבור דפי גמרא ומקראות גדולות",
          "en": "Canonical bi-directional anchoring with automated Dibur HaMatchil (DH) cue recognition"
        }
      },
      {
        "category": "features",
        "text": {
          "he": "גלישה מסונכרנת במעבר עמודים המונעת הופעת פירוש לפני העוגן המרכזי שלו (No Commentary Lead Invariant)",
          "en": "Synchronized multi-stream pagination strictly enforcing the no-commentary-lead invariant"
        }
      },
      {
        "category": "typography",
        "text": {
          "he": "איזון גובה תחתון פעיל בעמודי תלמוד ומקראות גדולות (Shared Column Height Balancing)",
          "en": "Active shared column height balancing aligning column bottom baselines"
        }
      },
      {
        "category": "typography",
        "text": {
          "he": "בקרת יתומים ואלמנות (Orphan/Widow Control) בחלוקת פירושים ארוכים במיוחד על פני עמודים",
          "en": "Strict orphan and widow control for oversized commentary paragraphs spanning page boundaries"
        }
      }
    ],
    "highlights": [
      {
        "id": "multi-flow-anchoring",
        "icon": "layers",
        "title": {
          "he": "מנגנון עגינה דו-כיווני וסנכרון עמודים חי",
          "en": "Bi-Directional Multi-Flow Anchoring"
        },
        "description": {
          "he": "קישור לוגי הדוק בין פסקאות הגמרא/המקרא לפירושי רש\"י ותוספות, המבטיח גלישה אוטומטית של פירושים לעמוד הבא כאשר הטקסט המרכזי גולש.",
          "en": "Strict logical binding between primary text segments and commentaries ensuring automatic cascading of commentaries when primary text reflows."
        },
        "badge": {
          "he": "צורת הדף חיה",
          "en": "Living Tzurat HaDaf"
        }
      },
      {
        "id": "height-balancing",
        "icon": "align",
        "title": {
          "he": "איזון גובה תחתון משותף בעמודים",
          "en": "Shared Multi-Column Height Balancing"
        },
        "description": {
          "he": "יישור קו בסיס תחתון משותף לכל הטורים בעמוד באמצעות קפיצים אנכיים אלסטיים המפוזרים במרווחי שורות ופסקאות.",
          "en": "Harmonious bottom baseline alignment across parallel streams via distributed vertical springs across inter-line and inter-paragraph gaps."
        },
        "badge": {
          "he": "איזון טיפוגרפי",
          "en": "Typographic Balance"
        }
      }
    ],
    "badge": {
      "he": "עדכון גדול",
      "en": "Major Release"
    }
  },
  {
    "version": "0.30.4",
    "releaseDate": "2026-10-30",
    "importance": "minor",
    "title": {
      "he": "עדכון שיפורים, טיפוגרפיה ותאימות מקלדת",
      "en": "Enhancements, Hebrew Typography & Keyboard Usability"
    },
    "summary": {
      "he": "עדכון זה מביא תמיכה מלאה במשקלי גופן (Regular/Bold) בסרגל המבנה ובקנבס, שיפור במקשי קיצור במקלדת עברית ותיקוני יציבות.",
      "en": "This update brings font weight support (Regular/Bold) across inspector and canvas, Hebrew keyboard shortcut compatibility, and stability fixes."
    },
    "changes": [
      {
        "category": "typography",
        "text": {
          "he": "תמיכה מובנית במשקלי גופן (Bold 700 / Regular 400) בגופנים עבריים ושימורם בייצוא",
          "en": "Native font weight support (Bold 700 / Regular 400) for Hebrew fonts with faithful export retention"
        }
      },
      {
        "category": "improvements",
        "text": {
          "he": "תאימות פלטת הפקודות (Ctrl+K) למקלדת עברית עם המקש \"ל\" ללא צורך בהחלפת שפה",
          "en": "Hebrew keyboard layout compatibility for Command Palette (Ctrl+K / Ctrl+ל)"
        }
      },
      {
        "category": "fixes",
        "text": {
          "he": "מניעת השתלטות של מקש הסלאש (\"/\") בזמן הקלדה חופשית בעורך הטקסט",
          "en": "Prevented slash key (\"/\") from hijacking story editor typing"
        }
      },
      {
        "category": "performance",
        "text": {
          "he": "ייעול מנגנון הרינדור של מסגרות הטקסט בקנבס בצפיפויות מסך גבוהות",
          "en": "Optimized canvas text frame rendering on high DPI displays"
        }
      }
    ],
    "highlights": []
  },
  {
    "version": "0.30.0",
    "releaseDate": "2026-10-15",
    "importance": "major",
    "title": {
      "he": "שחרור גרסה ראשית: מנוע עימוד רב-תזרימי ותקני דפוס מקצועיים",
      "en": "Major Release: Multi-Flow Layout Engine & Professional Pre-Press"
    },
    "summary": {
      "he": "קפיצת מדרגה משמעותית לתוכנת TypesetOK עם מנוע Rust Native מהיר, יישור עברי תלת-שכבתי, ייצוא ISO PDF/X-1a ומגן שמות קדושים.",
      "en": "A massive milestone for TypesetOK featuring a Rust Native engine, 3-tier Hebrew justification, ISO PDF/X-1a pre-press export, and holy name protection."
    },
    "changes": [
      {
        "category": "features",
        "text": {
          "he": "מבנה עמוד רב-תזרימי מלא עבור דפי גמרא (מרכז, רש\"י, תוספות, הערות) ומקראות גדולות",
          "en": "Full multi-flow page architecture for Talmud pages and rabbinic commentaries"
        }
      },
      {
        "category": "features",
        "text": {
          "he": "ייצוא PDF/X-1a תקני עם פרופילי צבע Fogra 39 ו-ISO Coated v2",
          "en": "Compliant ISO PDF/X-1a export with Fogra 39 and ISO Coated v2 profiles"
        }
      },
      {
        "category": "typography",
        "text": {
          "he": "אלגוריתם מתיחת אותיות עבריות רפויות וריווח מילים גמיש",
          "en": "Hebrew dilated letter expansion and elastic word space distribution"
        }
      },
      {
        "category": "improvements",
        "text": {
          "he": "ניהול פרויקטים ומסך פתיחה חדש עם תבניות מהירות לספרים, עלונים וקונטרסים",
          "en": "Project manager and fresh welcome dashboard with quick templates for books and booklets"
        }
      },
      {
        "category": "fixes",
        "text": {
          "he": "תיקון חישוב גבולות עמודים בצמדי עמודים (Spreads) בספרים מימין לשמאל",
          "en": "Fixed page spread layout calculation for right-to-left Hebrew books"
        }
      }
    ],
    "highlights": [
      {
        "id": "rust-engine",
        "icon": "sparkle",
        "title": {
          "he": "מנוע עימוד Rust מקורי",
          "en": "Native Rust Layout Engine"
        },
        "description": {
          "he": "ליבת עימוד דטרמיניסטית וסופר-מהירה המבצעת שבירת שורות אופטימלית בשיטת Knuth-Plass על פני פסקאות עבריות שלמות.",
          "en": "Blazing fast deterministic layout engine running Knuth-Plass paragraph breaking across full Hebrew texts."
        },
        "badge": {
          "he": "מהיר פי 10",
          "en": "10x Faster"
        }
      },
      {
        "id": "hebrew-justifier",
        "icon": "typography",
        "title": {
          "he": "יישור עברי מסורתי תלת-שכבתי",
          "en": "3-Tier Traditional Hebrew Justifier"
        },
        "description": {
          "he": "שילוב עדין של רווחי מילים גמישים, מתיחת אותיות רפויות (אהלתר\"ם) וריווח בין-אותי מיקרומטרי ללא צורך במקפים מכוערים.",
          "en": "Harmonious blending of word spacing, wide Hebrew letter dilation, and micro letter-spacing."
        },
        "badge": {
          "he": "דיוק טיפוגרפי",
          "en": "Typographic Precision"
        }
      },
      {
        "id": "pdf-x-export",
        "icon": "export",
        "title": {
          "he": "ייצוא תקני ISO PDF/X-1a ו-PDF/X-4",
          "en": "ISO PDF/X-1a & PDF/X-4 Pre-Press"
        },
        "description": {
          "he": "הפקת קבצים מוכנים ישירות להדפסת אופסט ודפוס דיגיטלי מסחרי, עם הפרדת צבעים מלאה של 100% K לטקסט חד ונקי.",
          "en": "Production-ready PDF export for offset & digital printing, strict 100% pure black channel separation."
        },
        "badge": {
          "he": "תקן דפוס",
          "en": "Print Standard"
        }
      },
      {
        "id": "sacred-text-shield",
        "icon": "check",
        "title": {
          "he": "קדושת הטקסט ונרמול קנוני",
          "en": "Sacred Text Shield & Canonical Normalization"
        },
        "description": {
          "he": "מניעת שבירת שמות קדושים בכללי No-Break קפדניים, סנכרון גימטריה עברית לעמודים ונרמול סדר ניקוד וטעמים.",
          "en": "Strict no-break protection for divine names, Hebrew gematria page numbering, and canonical niqqud normalization."
        },
        "badge": {
          "he": "מסורת ישראל",
          "en": "Traditional Rules"
        }
      }
    ],
    "badge": {
      "he": "עדכון גדול",
      "en": "Major Release"
    }
  },
  {
    "version": "0.29.0",
    "releaseDate": "2026-09-20",
    "importance": "minor",
    "title": {
      "he": "מערכת תוספים מודולרית ועורך טקסט משולב",
      "en": "Modular Plugin System & Integrated Story Editor"
    },
    "summary": {
      "he": "הוספת סביבת הרחבות מבודדת ומאובטחת לתוספים ב-TypeScript/JavaScript, לצד עורך טקסט רציף (Story Editor) עם חיפוש והחלפה.",
      "en": "Introduced an isolated plugin architecture for TypeScript/JavaScript extensions alongside a split Story Editor."
    },
    "changes": [
      {
        "category": "features",
        "text": {
          "he": "מנוע פלאגינים מאובטח (PluginEngine) עם הרשאות מוגדרות והידור בזמן ריצה",
          "en": "Hardened plugin sandbox engine with strict permission boundaries and runtime compilation"
        }
      },
      {
        "category": "features",
        "text": {
          "he": "עורך טקסט משולב בתצוגת Split View עם ספירת מילים חיה לכל תזרים",
          "en": "Integrated Story Editor with split view and live word counts per flow"
        }
      },
      {
        "category": "improvements",
        "text": {
          "he": "ייבוא ישיר של קובצי Word (.docx), Markdown (.md) וטקסט רציף",
          "en": "Direct import pipeline for Word (.docx), Markdown (.md), and plain text"
        }
      },
      {
        "category": "fixes",
        "text": {
          "he": "שיפור מנגנון שמירה אוטומטית ומניעת איבוד שינויים בעת יציאה",
          "en": "Enhanced auto-save safety checks and unsaved change prevention on quit"
        }
      }
    ],
    "highlights": [],
    "badge": {
      "he": "תוספים ועריכה",
      "en": "Plugins & Editing"
    }
  }
];
