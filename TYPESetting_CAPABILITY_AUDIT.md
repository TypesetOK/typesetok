# ביקורת הנדסית: יכולות העימוד האמיתיות של TypesetOK

- **תאריך הבדיקה:** 2026-12-25
- **גרסת ריפו נבדקת:** `0.72.2` (קומיט `bf79c32` + שינויים לא שמורים בעץ העבודה)
- **היקף הבדיקה:** קריאת קוד מקור מלאה, מיפוי אינטגרציה (Rust ↔ Service ↔ UI ↔ PDF/HTML), הרצת טסטים קיימים (`tok-typeset`: 286/286, `tok-pdf`: 53/53), והפעלה מעשית של `tok-cli` על 9 מסמכי בדיקה + הרצת HTML/Benchmark/Determinism + בדיקה חזותית של 8 עמודי PNG מרונדרים במנוע ה-Rust הפנימי.
- **מגבלה:** לא שונה קוד פרויקט. לא בוצע Refactoring. כלי חיצוני (`pdftoppm` / `PyMuPDF`) לא היה מותקן, ולכן הבדיקה החזותית התבססה על `tok_render_page_preview` (רסטריזציה ישירה מ-`PageLayoutBox` ל-PNG) ובדיקת תוכן קובצי ה-PDF וה-JSON.

---

## 1. תקציר מנהלים

**תשובה ישירה לשאלה המרכזית:**
אם משתמש פותח היום את TypesetOK, מזין ספר עברי טקסטואלי רציף (פרוזה, ספר עיון או ספר תורני פשוט ללא טבלאות וללא עיצוב מרובה-מדורים מורכב) ומפיק PDF — **המערכת מסוגלת לבצע את העבודה בפועל ברמה שמישה עד טובה**, עם עיצוב עברי מבוסס `rustybuzz`, שבירת שורות Knuth-Plass אמיתית, ניקוד וטעמים מדויקים, אותיות פתיחה ("חלון"), כותרות רצות, מספור גימטריה, עימוד דו-טורי מאוזן וקובץ PDF/X-4 דטרמיניסטי עם הטמעת תת-קבוצות גופנים (subsetting) ו-`/ToUnicode`.

**מנגד, עבור הפקת ספר מקצועי מלא בתנאי ייצור — המערכת אינה בשלה עדיין.** קיימים באגים חמורים בטבלאות RTL (חפיפת עמודות והעלמות טבלאות שמחוברות לפסקה עם טקסט), נתק משמעותי בין מנוע ה-Rust לבין שכבת הממשק (`documentBridge.ts` מאבד או לא מעביר תכונות קיימות במנוע כגון `master_pages`, `hyphenation_policy`, `optical_margin`, `last_line_constraint`, `sidenotes`, `allow_row_split`, `character_styles`, וריבוי מדורים), ומודולים גדולים שכתובים ונבדקים ביחידות קוד (`co_pagination/engine.rs`, `AnchorCascadeEngine`, `AnchorCoupledFootnoteSolver`, `MultiColumnPolygonFlowSynthesizer`, `frame_graph.rs`) **אינם מחוברים כלל לצינור העימוד החי**.

**מסקנת עומק:** TypesetOK אינה שלד ריק ואינה Demo. ליבת העימוד הטקסטואלית (`tok-typeset` + `tok-pdf`) היא מערכת הנדסית ממשית שעובדת מקצה לקצה. הפער המרכזי הוא פער אינטגרציה, חוסר בשלות בטיפול בטבלאות ובמצבי קצה של מילים ארוכות/גלישת רוחב, והפער בין הבטחות המודל/הממשק לבין מה שפועל בפועל בצינור הייצור.

---

## 2. טבלת יכולות מלאה וסטטוס בשלות

| תחום | סטטוס | ראיה בקוד ובפלט מעשי |
|---|---|---|
| חלוקת טקסט לשורות (Line Breaking) | **ממומש ומאומת** | `crates/tok-typeset/src/knuth_plass.rs` (DP מלא בסגנון TeX: Box/Glue/Penalty, מעבר חירום, `PrefixMetrics` ב-`f64`). פועל בפועל מ-`engine/paragraph.rs:1526`. עבר 286 טסטים והופעל על כל 9 המסמכים. **הערה:** באג אינטגרציה ב-Hz scaling (ראה סעיף 3). |
| חלוקת טקסט לעמודים (Pagination) | **ממומש חלקית** | מסלול יחיד-טור: `GlobalPageBreaker` (`page_break.rs`) עם חלון צפייה קדימה מוגבל (`DEFAULT_LOOKAHEAD = 8`), לא DP גלובלי על פני כל המסמך. רב-טורי: `ContinuousColumnPaginator` (`column_flow.rs`). רב-תזרימי: `typeset_document_multi_flow` (`engine/multi_flow.rs`) מוגבל ל-500 עמודים (`:1129`). אין רפגינציה אחרי עטיפת תמונות צפות או חזרת כותרת טבלה (`engine/pagination.rs:124-127`). |
| מנוע Knuth-Plass | **ממומש חלקית** | אלגוריתם ה-DP עצמו שלם ואיכותי (`knuth_plass.rs`, 1937 שורות, תומך ב-`MeasureProfile` משתנה, `LastLineConstraint`, ענישות מקף כפול/שורה אחרונה). **פגם ממשי:** `paragraph.rs:1525` מפעיל `hz_glyph_scaling = Some((0.98, 1.02))` ב-DP, אך הפונקציה `HebrewJustifier::apply_hz_glyph_scaling` (`hebrew_justify.rs:361`) **לא נקראת משום מקום בקוד**. התוצאה נמדדה בפועל ב-`04_niqqud_taamim` (+4.86pt מעבר לרוחב) וב-`06_multi_flow_talmud` (+3.67pt מעבר לרוחב רש"י). |
| יישור והצדקת טקסט (Justification) | **ממומש חלקית** | הצדקה תלת-שלבית (`hebrew_justify.rs`): Tier 1 רווחי מילים `[80%, 130%]`, Tier 2 הרחבת אותיות אהלתר"ם עד 15% (או מותאם אישית, אך ברירת המחדל ב-`ParagraphStyle` היא `Off`), Tier 3 Micro-tracking עד `±2% em`. במסמכים רגילים (`01`, `02`, `07`, `09`) יחס הרווח המקסימלי נותר `<= 1.30x`. **פגם:** במצבי מילים ארוכות/טורים צרים ללא מיכון (`08`, `05`) הרווח מתפרץ עד `4.49x` / `2.85x` (עודף של עשרות נקודות מתפזר לרווחים אחרי מיצוי Tier 2/3, `paragraph.rs:1710-1735`). |
| טיפוגרפיה עברית ו-RTL | **ממומש ומאומת** | `rustybuzz 0.18` עם `MonotoneGraphemes`, `unicode-bidi 0.3` (`engine/paragraph.rs`, `bidi.rs`), `visual_order` לפי UAX #9 L2 (`engine/mod.rs:251`), הזחות התחלה/סוף והזחת שורה ראשונה תומכות RTL (`paragraph.rs:1441-1467`), גימטריה (`gematria.rs`), קשירת ימין (`binding_right`). **מגבלות:** אין הגנה מפני שבירת ביטוי LTR בסוגריים לרוחב שני קווי שורה (`08_complex_long_paras` שורה 0-1), ובכותרות רצות ב-PDF יש היפוך ידני נאיבי ללא BiDi מלא (`pdf_engine.rs:241-277`). |
| ניקוד, סימני פיסוק וסימני טעמים | **ממומש ומאומת** | Shaping אמיתי עם GPOS/GSUB (`mark`, `mkmk`, `kern`, `liga`, `ccmp`, `calt`) ב-`shaper.rs`. שמירת `x_advance = 0` לסימני ניקוד/טעמים בהצדקה (`hebrew_justify.rs`). החלפת גליפים ריקים לגרש/גרשיים (`blank_mark_substitute`, `shaper.rs:39-53`). תמיכה בתנאי `masoretic.rs` (`ss01`/`ss02`/`ss04`/`ss05`, נו"ן הפוכה `U+05C6`). אומת חזותית ב-`04_niqqud_p1.png`. **פגם:** ב-PDF, `running_header_visual_chars` מסיר במכוון את כל הניקוד והטעמים מהכותרת הרצה (`pdf_engine.rs:241-244`). |
| טיפול במילים ארוכות ובשבירת מילים | **ממומש חלקית** | `hyphenation.rs` מממש מקף עברי (U+05BE), U+00AD, שמירה על שמות קודש וראשי תיבות, חיתוך מורפולוגי/הברתי בעברית ותבניות Liang מצומצמות באנגלית. **בפועל:** ברירת המחדל היא `Off`, וה-UI (`documentBridge.ts`) אינו מעביר כלל `hyphenation_policy`. הניסוי המעשי ב-`08` מול `08b` הוכיח כי הפעלתה מורידה שורות עם רווח קיצוני מ-72 ל-0 ומקצרת מ-6 ל-5 עמודים. כאשר המדיניות כבויה, מילה ארוכה פשוט נדחפת שלמה לשורה חדשה ויוצרת חורי רווח של עד `4.49x`. |
| ריווח בין מילים ואותיות | **ממומש חלקית** | קיימים `tracking_em`, `SPACE_EM = 0.28`, `SPACE_STRETCH = 0.30`, `SPACE_SHRINK = 0.20`, ומנוע ה-3-Tier. **פגמים:** (1) `tracking_em` בפסקה מוכפל באופן חריג ב-10 לחישוב `base_space` (`paragraph.rs:1230`: `1.0 + tracking_em * 10.0`). (2) ב-`typeset_with_session_shaped_opts` (משמש ב-incremental וב-L-shape rebreak, `engine/incremental.rs:63` ו-`engine/multi_flow.rs:720,991`) נשמטות הגדרות `masoretic_typography` ו-`justification_params`. |
| ניהול פסקאות, כותרות וסגנונות | **ממומש חלקית** | ב-`tok-core` ובמנוע קיימים `ParagraphStyle`, `CharacterStyle`, `StylePatch`, `TextSpan`, `GrepRule`, drop cap ("חלון"), `hang_first_word_lines`, `center_last_line`, `InvertedGoblet`, רשימות (`bullet`/`decimal`/`hebrew`). **באינטגרציה מול UI:** `documentBridge.ts:1825` מקבע `character_styles: []` ו-`sections: [1 section]`, ואינו מעביר `hyphenation_policy`, `optical_margin`, `last_line_constraint`. |
| מניעת שורות בודדות (Widows & Orphans) | **ממומש ומאומת** | `BreakOpportunity::calculate_penalty` (`page_break.rs:62-97`) מעניש יתומות/אלמנות (`8_000.0`). `ContinuousColumnPaginator` ו-`DynamicFootnotePaginator` כוללים גם הן בקרת יתומות/אלמנות (ובמקרה הצורך רושמים אבחנת `COLUMN_WIDOW_ORPHAN_RELAXED`). אומת מעשית ב-`02_long_doc` (27 עמ'), `03_headings_mixed_sizes` (8 עמ'), `05_two_column` (3 עמ'): **0 יתומות ו-0 אלמנות**. |
| Keep Together ו-Keep With Next | **ממומש חלקית** | `keep_with_next` ממומש ועובד במנוע (0 כותרות תקועות ב-`02_long_doc`, `03_headings_mixed_sizes`, `05_two_column`). `keep_lines_together` קיים במנוע (`page_break.rs:91-94`, `column_flow.rs:256`) ומועבר ב-JSON ישיר, **אך ב-UI (`documentBridge.ts:1629`) הוא מקובע ל-`keep_lines_together: false`**, כך שאינו נגיש למשתמש. |
| מסגרות טקסט וזרימת טקסט ביניהן | **שלד בלבד** | קיימים `LinkedFrameNode` ו-`StoryFrameGraph` ב-`crates/tok-core/src/frame_graph.rs` ושדה `frame_graph` על `SectionNode` (`model.rs:631`). **בבדיקת `git grep` על כל `crates/`:** אין אפילו הפניה אחת ל-`frame_graph` או `StoryFrameGraph` מחוץ ל-`tok-core`. זרימה בין מסגרות חופשיות שקשרו משתמשים אינה ממומשת. |
| Multi-Flow וזרימת טקסט במספר טורים | **ממומש חלקית** | `typeset_document_multi_flow` (`engine/multi_flow.rs`) מחובר לצינור החי, ממקם 2/3/4+ זרימות באמצעות `MultiFlowSolver` (Cassowary simplex, `solver/`), תומך ב-Recto/Verso, הרחבת L-shape וגלישת דפים. אומת מעשית ב-`06_multi_flow_talmud` (עמ' 1: רש"י + גמרא + תוספות + הערות; עמ' 2: מעבר דינמי ל-2 עמודות). **פער גדול:** מנוע ה-co-pagination המתקדם (`co_pagination/engine.rs`, `AnchorCascadeEngine`, `ActiveSynchronizer`, `NonBlockingPaginator`) **נקרא רק בטסטים** ולא בצינור החי. בנוסף, `typeset_document_multi_flow` מוגבל ל-500 עמודים ואינו מטפל בחריגת `rebreak` עם `masoretic`/`justification`. |
| עימוד דו-טורי ורב-טורי | **ממומש ומאומת** | `ContinuousColumnPaginator` (`column_flow.rs`, 1829 שורות) תומך ב-1–6 טורים, RTL (טור 0 בימין), `SpanAllColumns`, קווי הפרדה אנכיים, `Balanced`/`Sequential`, ו-5 שלבים עם `Mpt` ו-`COLUMN_BALANCE_DELTA_EXCEEDED`. אומת מעשית ב-`05_two_column` (3 עמודים, `05_two_col_p1.png`). **מגבלה:** עמוד 3 הסתיים בהפרש של `15.50pt` (~שורה אחת, מעבר לסף `2.00pt`) והפיק אזהרה מדויקת (`05_two_col_p3.png`). |
| טבלאות, הערות שוליים והערות ארוכות | **ממומש חלקית** (טבלאות RTL פגומות מהותית) | **הערות שוליים:** `DynamicFootnotePaginator` פועל חי ב-`MultiFlow` וב-`MultiColumn`, כולל פיצול מעבר לעמודים, יתומות/אלמנות וקו מפריד (אומת ב-`06` ו-`09`). `AnchorCoupledFootnoteSolver` (`footnote_paginator.rs:268`) אינו נקרא משום מקום! **טבלאות (שני באגים קריטיים):** (1) ב-`paragraph.rs:361-393`, `col_xs` נבנה בסדר LTR גם עבור טבלאות RTL; ברוחבי עמודות לא שווים (`[0.22, 0.28, 0.50]` ב-`09_tables_and_footnotes`) עמודה 1 ו-2 **חופפות לחלוטין** ונשאר טור ריק בימין (`09_tables_fn_p1.png`). (2) `append_table_lines` נקראת **רק** כאשר `text.trim().is_empty()` (`paragraph.rs:823`) — טבלה שמצורפת לפסקה עם טקסט **נעלמת בשקט** (אומת ב-`09`: 29 שורות הושמטו!). (3) `repeat_table_headers_on_pages` (`pagination.rs:285-315`) מתעלמת מדגל `table.repeat_header` ואינה מבצעת רפגינציה אחרי הוספת הכותרת, מה שעלול לדחוף שורות אל מעבר לתחתית המסגרת. |
| תמונות, אובייקטים צפים ועיגון | **ממומש חלקית** | תמונות inline וצפות (`WrapLeft`/`WrapRight`/`WrapAround`/`TopAndBottom`) ממומשות חלקית (`pagination.rs:317-532`). **פגמים מהותיים:** (1) `rebreak_around_floating_images` רץ *אחרי* החלוקה לעמודים ולכן אינו מרפגן מחדש כשנוספות שורות. (2) השדות `rotation_deg`, `crop` ו-`border` מועברים ל-`PlacedImageBox` ונחשפים ב-`ImagePropertiesModal.ts`, אך **אינם מרונדרים כלל ב-`pdf_engine.rs` (שמבצע רק `[w, 0, 0, h, pdf_x, pdf_y]`) ולא ב-`typesetBridge.ts`**. (3) `attach_media_to_single_column_page` אינו נקרא ב-`typeset_document_multi_flow`. (4) אין עיגון מתקדם של אובייקט צף למעבר עמוד חכם. |
| Page Templates ו-Master Pages | **שלד בלבד** | המודל `MasterPage` (`tok-core/src/master_page.rs`) ו-`MasterPagesModal.ts` קיימים ומציגים שוליים, מידות, טורים, מרווח טורים, דיכוי כותרת רצה ודיכוי מספר עמוד. **בפועל:** (1) `tok-typeset` קורא רק `suppress_running_header` ו-`suppress_page_number` (`pagination.rs:763-776`) — ומתעלם מכל שאר השדות (אומת מעשית ב-`07_torah_book`: סקשן 2 עם `master_page_id: "two-column"` נותר בעמודה אחת!). (2) חמור יותר: `documentBridge.ts` אינו שומר/ממפה `master_pages` ו-`master_page_id` ב-`MultiFlowDocumentState`, כך ששמירה ב-`MasterPagesModal` נמחקת מיידית ברפגינציה הבאה (`app.ts:2883-2896`). |
| שינויי גודל עמוד, שוליים ומסגרות | **ממומש חלקית** | `TypesettingEngineConfig::from_document_root` ו-`typeset_document` (`engine/pagination.rs:88-120`) מכבדים שינויי `pageWidthMm`, `pageHeightMm`, `marginTopMm`, `marginBottomMm`, `marginInsideMm`, `marginOutsideMm` ומסלקים cache בהתאם. אומת מעשית (170x240mm, 210x297mm, 130x200mm). **מגבלה:** שינוי גודל עמוד/שוליים ברמת Master Page או עמוד בודד אינו ממומש. שינוי גודל מסגרות חופשי ב-UI לא נשמר כמודל גיאומטריה קבוע ב-`DocumentRoot`. |
| יצירת PDF ושמירה על נאמנות לתוצאה | **ממומש ומאומת** (עם פער בכותרות רצות ותמונות) | `PdfPrePressEngine` (`crates/tok-pdf/src/pdf_engine.rs`) פולט PDF/X-1a:2001, PDF/X-4 ו-PDF 1.6 רגיל עם `pdf-writer`, DeviceCMYK, ICC OutputIntent, XMP, TrimBox/BleedBox, הטמעת Type 0 / CIDFont Type 2 / CFF + subsettings, `/ToUnicode` CMap, `TJ` מדויק לפי `g.x`, מתיחת אהלתר"ם ב-text matrix, Spot Colors, סימניות ו-Link annotations. דטרמיניסטיות bit-for-bit אומתה ב-`tok-cli verify-determinism`. **פערים מול התצוגה:** כותרת רצה ב-PDF משמיטה ניקוד/טעמים **ואינו מצייר `folio_text` של הכותרת הרצה** (`pdf_engine.rs:2219-2262`), בעוד `typesetBridge.ts` כן מצייר אותו; rotation/crop/border של תמונות אינם מרונדרים; `html_projection.rs` פולט `<div></div>` ריקים עבור שורות טבלה וללא תמונות/כותרות רצות. |
| תוכן עניינים (TOC) | **ממומש חלקית** | `TocLayoutEngine` (`toc.rs`) מחובר דרך `toc_service.rs` ותומך במצב `LineByLine` ו-`InlineRunIn` (רציף). **מגבלה:** מצב `LineByLine` מדמה נקודות מוביל (dot leaders) על ידי הערמת תווי `.` ספורים בתוך טקסט RTL ללא tab stop אמיתי מיושר לשמאל, ואינו מחליף שולי recto/verso. |
| הערות שוליים צידיות (Sidenotes) | **ממומש אך לא מאומת** (מנותק מה-UI) | `sidenotes.rs` מופעל ב-`typeset_document` (`pagination.rs:128`) וכולל פתרון התנגשויות אנכי (`resolve_sidenote_positions`). **אך** `sidenote` אינו קיים ב-`documentBridge.ts`, ולא נמצא שימוש בו בממשק המשתמש. |
| Track Changes | **שלד בלבד** | קיימים מבני נתונים ב-`tok-core/src/revisions.rs` ו-`track_changes_enabled` על `DocumentRoot`, אך אין אפילו הפניה אחת מחוץ ל-`tok-core`. |

---

## 3. ניתוח איכות האלגוריתמים

### יישור שורות ואסתטיקה
- בטקסט עברי רגיל ברוחב עמוד סביר (`01_plain_hebrew`, `02_long_doc`, `07_torah_book`, `09_tables_and_footnotes`), השילוב של Knuth-Plass + Tier 1/2 מייצר שורות מאוזנות ללא חורים חריגים: `max_space_ratio_seen = 1.30x`, `high_adj_ratio_lines = 0`, `extreme_word_gap_lines = 0`.
- תמיכת ה-`rustybuzz` ב-`mark`/`mkmk` מעולה: ב-`04_niqqud_p1.png`, ניקוד, דגש, טעמי מקרא ונו"ן הפוכה (`׆`) יושבים במקומם בלי התנגשות.

### רווחים חריגים ופסקאות צפופות
- כאשר יש טור צר (`05_two_column`, רוחב ~176pt) או מילים ארוכות מאוד ללא מיכון (`08_complex_long_paras`, רוחב 100mm ≈ 283pt):
  - ב-`05_two_column`: 30 מתוך 166 שורות (18%) עם `|r| > 2.0` ו-`extreme_word_gap_lines = 30` (עד `2.85x` מהרווח הטבעי).
  - ב-`08_complex_long_paras` (ללא מיכון): 116 מתוך 168 שורות (69%) עם `|r| > 2.0`, 72 שורות עם רווח חריג `> 2.5x`, שיא `4.49x` (`adj = 8.97`).
  - ב-`08b_complex_hyphen` (עם `morphological_syllabic` במנוע): השורות החריגות יורדות מ-72 ל-**0**, `|r| > 2.0` יורד מ-116 ל-**4**, ו-`max_space_ratio` יורד מ-`4.49x` ל-**`1.96x`**.
- **הסיבה המרכזית:** ברירת המחדל היא `HyphenationPolicy::Off`, וה-UI לא מאפשר להפעיל אותה. במקרה חירום, `paragraph.rs:1710-1735` זורק את כל העודף הבלתי-מוטמע לרווחים בין המילים ללא גבול עליון (למעט בשורה אחרונה של `JustifiedAll`).

### חלוקת עמודים ואיזון חזותי
- **יתומות/אלמנות וכותרות תקועות:** בכל מסמכי הטקסט שנבדקו נספרו **0 יתומות, 0 אלמנות, 0 כותרות תקועות**.
- **איזון טורים:** בעמ' 1 ו-2 של `05_two_column` האיזון מושלם חזותית (`col_delta = 0.0pt` בעמ' 2). בעמ' 3 (עמוד סיום חלקי) נותר הפרש של `15.50pt` (~שורה אחת), שנראה היטב ב-`05_two_col_p3.png`, והמנוע דיווח עליו אבחנת `Warning COLUMN_BALANCE_DELTA_EXCEEDED`.
- **גלישה לרוחב בגלל באג Hz Scaling:** בגלל ש-`paragraph.rs:1525` מפעיל `hz_glyph_scaling = Some((0.98, 1.02))` ב-DP בלי לקרוא ל-`apply_hz_glyph_scaling`, נצפו גלישות רוחב שיטתיות קטנות:
  - `03_headings_mixed_sizes`: 3 שורות (`w=372.9/368.5`, `min_x=-2.18`).
  - `04_niqqud_taamim`: 8 שורות (`w=373.36/368.50`, `adj=-0.314`).
  - `06_multi_flow_talmud`: 8 שורות ברש"י (`w=135.05/131.38`, `adj=-0.684`).
- **חלוקה ארוכת טווח:** בגלל ש-`GlobalPageBreaker` משתמש בחלון מקומי של 8 שורות בלבד (`DEFAULT_LOOKAHEAD = 8`), אין אופטימיזציה גלובלית לאיזון נפח עמודים לאורך פרק שלם.

### תוכן שנעלם או חפיפות
- **חפיפת עמודות בטבלאות RTL לא-אחידות (`09_tables_and_footnotes`):** `cell 1` (`x=81.07..184.25`) חופף לחלוטין על `cell 2` (`x=0.00..184.25`), בעוד אזור `x=265.32..368.50` נשאר ריק לחלוטין.
- **היעלמות טבלה שלמה (`09_tables_and_footnotes`):** טבלה של 29 שורות המצורפת לפסקה שיש בה גם טקסט נעלמה לחלוטין ללא שום שגיאה או אבחנה (`paragraph.rs:823`).
- **קליטה שקטה של JSON פגום (`document.rs:64-86`):** כשנמסר JSON של `DocumentRoot` שחסר בו שדה חובה, `parse_document_json` נפל בשקט ל-`RawMultiFlowState` והחזיר מסמך ריק של עמוד אחד עם קוד יציאה `0` ו-`[SUCCESS]`.
- **דחיפת אלמנטים עם `x_offset > 0` אל מחוץ לתמונה ברסטרייזר הפנימי (`diagnostics.rs:634`):** `draw_line_box` מוסיף `line.x_offset` ל-`g.x` שכבר כולל את ההסטה — מה שגרם למילת הפתיחה `"יתגבר"` להיעלם ב-`07_torah_p1.png` (אף שהיא קיימת ב-JSON וב-PDF!).

### עקביות בין תצוגת המסך ל-PDF
- המיקום האנכי, מספור העמודים וחלוקת השורות נגזרים מאותו `PageLayoutBox` (כאשר המארח הוא Tauri Desktop).
- **פערי עקביות ממשיים:**
  1. **כותרת רצה:** PDF מוחק ניקוד/טעמים **ומשמיט את `folio_text`**, בעוד UI מציג את שניהם (`pdf_engine.rs:241-277, 2219-2262` מול `typesetBridge.ts:563-582`).
  2. **רינדור שורה ב-UI:** `typesetBridge.ts` + `lineFit.ts` לא מציירים גליף-גליף לפי `g.x`/`g.y` כמו PDF, אלא מציירים HTML טקסטואלי ומריצים התאמת CSS (`data-sp`, `data-ah`, ו-`letter-spacing` שיורי). אם ספירת הרווחים/אהלתר"ם ב-DOM לא תואמת בדיוק למנוע, הצפייה במסך נופלת להפרשים מול ה-PDF.
  3. **חיתוך overhang אופטי:** `.tok-interactive-frame` מוגדר עם `overflow: hidden`, ו-`typesetBridge.ts:428-429` חותך קואורדינטות ל-`[0, widthPt]`, כך שהבליטה האופטית שמוחלת ב-PDF אינה מוצגת באותה צורה במסך.
  4. **HTML Projection (`html_projection.rs`):** אינו מצייר טבלאות (פולט `<div>` ריקים), תמונות, קישוטים או כותרות רצות.

---

## 4. תוצאות הבדיקות המעשיות

המסמכים נוצרו והורצו ישירות על ידי `target\debug\tok-cli.exe` (JSON + PDF/X-4), ותמונות PNG הופקו באמצעות `tok_render_page_preview` (רסטריזציה טהורה מ-Rust).

| # | מסמך בדיקה | עמודים | שורות | גליפים | גלישת רוחב | רווח מקס' | הערות / ממצאים | קישורי תוצר |
|---|---|---|---|---|---|---|---|---|
| 1 | עברי רגיל (6 פסקאות, Ahalterm) | 1 | 30 | 2,310 | 0 | `1.30x` | תקין לחלוטין, 144 גליפי אהלתר"ם מורחבים | [PDF](file:///C:/Users/USER/.gemini/antigravity/brain/8ad3290d-822d-4923-beba-7d128b43266f/scratch/outputs/01_plain_hebrew.pdf) · [JSON](file:///C:/Users/USER/.gemini/antigravity/brain/8ad3290d-822d-4923-beba-7d128b43266f/scratch/outputs/01_plain_hebrew.layout.json) |
| 2 | ספר ארוך (180 פסקאות) | 27 | 828 | 62,757 | 0 | `1.30x` | 0 יתומות/אלמנות, 26 כותרות רצות, זמן debug: `4.58s`, PDF: `150 KB` | [PDF](file:///C:/Users/USER/.gemini/antigravity/brain/8ad3290d-822d-4923-beba-7d128b43266f/scratch/outputs/02_long_doc.pdf) · [JSON](file:///C:/Users/USER/.gemini/antigravity/brain/8ad3290d-822d-4923-beba-7d128b43266f/scratch/outputs/02_long_doc.layout.json) |
| 3 | כותרות וגדלים מעורבים | 8 | 204 | 14,778 | **3** | `1.93x` | 3 שורות עם `min_x=-2.18` (Hz לא מיושם), 0 כותרות תקועות | [PDF](file:///C:/Users/USER/.gemini/antigravity/brain/8ad3290d-822d-4923-beba-7d128b43266f/scratch/outputs/03_headings_mixed_sizes.pdf) · [JSON](file:///C:/Users/USER/.gemini/antigravity/brain/8ad3290d-822d-4923-beba-7d128b43266f/scratch/outputs/03_headings_mixed_sizes.layout.json) |
| 4 | ניקוד, טעמים ונו"ן הפוכה | 1 | 24 | 2,760 | **8** | `1.30x` | רינדור ניקוד/טעמים תקין; 8 שורות גלשו ב-`+4.86pt` (Hz לא מיושם) | [PDF](file:///C:/Users/USER/.gemini/antigravity/brain/8ad3290d-822d-4923-beba-7d128b43266f/scratch/outputs/04_niqqud_taamim.pdf) · [PNG עמ' 1](file:///C:/Users/USER/.gemini/antigravity/brain/8ad3290d-822d-4923-beba-7d128b43266f/scratch/pngs/04_niqqud_p1.png) |
| 5 | דו-טורי מאוזן + כותרת חוצה | 3 | 166 | 5,725 | 0 | `2.85x` | עמ' 1-2 מאוזנים היטב; עמ' 3 הפרש `15.50pt` עם אזהרת `COLUMN_BALANCE_DELTA_EXCEEDED`; 30 שורות רווח `>2.5x` | [PDF](file:///C:/Users/USER/.gemini/antigravity/brain/8ad3290d-822d-4923-beba-7d128b43266f/scratch/outputs/05_two_column.pdf) · [PNG עמ' 1](file:///C:/Users/USER/.gemini/antigravity/brain/8ad3290d-822d-4923-beba-7d128b43266f/scratch/pngs/05_two_col_p1.png) · [PNG עמ' 3](file:///C:/Users/USER/.gemini/antigravity/brain/8ad3290d-822d-4923-beba-7d128b43266f/scratch/pngs/05_two_col_p3.png) |
| 6 | רב-תזרימי (צורת הדף + הערות) | 2 | 146 | 7,691 | **8** | `1.92x` | עמ' 1: רש"י + גמרא + תוספות + הערות; עמ' 2: מעבר דינמי ל-2 זרימות. 8 שורות רש"י גלשו ב-`+3.67pt` | [PDF](file:///C:/Users/USER/.gemini/antigravity/brain/8ad3290d-822d-4923-beba-7d128b43266f/scratch/outputs/06_multi_flow_talmud.pdf) · [PNG עמ' 1](file:///C:/Users/USER/.gemini/antigravity/brain/8ad3290d-822d-4923-beba-7d128b43266f/scratch/pngs/06_talmud_p1.png) |
| 7 | ספר תורני (חלון + עמוד אי-זוגי + Master) | 3 (1 ריק) | 33 | 2,064 | 0 | `1.30x` | עמוד לבן (verso) הוזרק תקין. **הוכח:** `master_page_id: "two-column"` לא הפך לטורים! **הוכח:** ה-drop cap קיים ב-JSON וב-PDF (`42.6pt`), אך נחתך ב-PNG עקב באג double-`x_offset` ב-`diagnostics.rs:634` | [PDF](file:///C:/Users/USER/.gemini/antigravity/brain/8ad3290d-822d-4923-beba-7d128b43266f/scratch/outputs/07_torah_book.pdf) · [PNG עמ' 1](file:///C:/Users/USER/.gemini/antigravity/brain/8ad3290d-822d-4923-beba-7d128b43266f/scratch/pngs/07_torah_p1.png) |
| 8 | פסקאות ארוכות ומורכבות (RTL/LTR) | 6 | 168 | 8,616 | 0 | **`4.49x`** | 116 שורות `|r|>2.0`, 72 שורות רווח `>2.5x`, `max_r=8.97`. הפעלת מיכון (`08b`) הורידה ל-5 עמודים, **0** שורות קיצוניות, `max_r=3.68`, `max_sp=1.96x` | [PDF](file:///C:/Users/USER/.gemini/antigravity/brain/8ad3290d-822d-4923-beba-7d128b43266f/scratch/outputs/08_complex_long_paras.pdf) · [PNG עמ' 1](file:///C:/Users/USER/.gemini/antigravity/brain/8ad3290d-822d-4923-beba-7d128b43266f/scratch/pngs/08_complex_p1.png) · [08b JSON](file:///C:/Users/USER/.gemini/antigravity/brain/8ad3290d-822d-4923-beba-7d128b43266f/scratch/outputs/08b_complex_hyphen.layout.json) |
| 9 | טבלאות + הערות שוליים ארוכות | 3 | 59 | 2,483 | 0 | `1.30x` | **2 באגים קריטיים:** (1) עמודות 1 ו-2 בטבלה RTL חופפות (`cell 1: 81.1..184.3`, `cell 2: 0..184.3`); (2) טבלה 2 (עם טקסט בפסקה) נעלמה לחלוטין (0/29 שורות). חזרת כותרת טבלה ופיצול הערה עבדו. | [PDF](file:///C:/Users/USER/.gemini/antigravity/brain/8ad3290d-822d-4923-beba-7d128b43266f/scratch/outputs/09_tables_and_footnotes.pdf) · [PNG עמ' 1](file:///C:/Users/USER/.gemini/antigravity/brain/8ad3290d-822d-4923-beba-7d128b43266f/scratch/pngs/09_tables_fn_p1.png) · [PNG עמ' 2](file:///C:/Users/USER/.gemini/antigravity/brain/8ad3290d-822d-4923-beba-7d128b43266f/scratch/pngs/09_tables_fn_p2.png) · [HTML](file:///C:/Users/USER/.gemini/antigravity/brain/8ad3290d-822d-4923-beba-7d128b43266f/scratch/outputs/09_tables_and_footnotes.html) |

### בדיקות מערכת נוספות
- **דטרמיניזם (`tok-cli verify-determinism`):** **עבר** — SHA-256 זהה bit-for-bit בריצה קרה כפולה הן ל-Prose והן ל-Talmud (PDF + HTML).
- **מבחני יחידה:** `cargo test -p tok-typeset --lib` → **286 עברו, 0 נכשלו** (`25.03s`). `cargo test -p tok-pdf --lib` → **53 עברו, 0 נכשלו** (`0.75s`).
- **ביצועים (`tok-cli benchmark-typeset --pages 50`, בניית debug לא ממוטבת):** 1,334 פסקאות עם ניקוד מלא (2,401 שורות, 50 עמודים) ב-`12.12s` (`242.3 ms/page` ב-debug). עריכה אינקרמנטלית בעמוד 10: `83.2ms` (`1/49` עמודים חישוב מחדש, `1/1333` פסקאות, Zero-Cascade `true`). *הערה: המספרים מ-debug build ולא משקפים ביצועי Release.*

---

## 5. ממצאי אינטגרציה: Rust ↔ UI ↔ PDF

1. **האם מנוע Rust מבצע את העימוד בפועל?**
   **כן** — באפליקציית Tauri Desktop (`packages/tok-ui/src/app.ts:5354-5425`), כאשר `host.has('typesetDocument')` אמת, `FlowPaginator.paginateDocument` אינו נקרא אפילו במקרה של שגיאה (`app.ts:5418-5420`). **לעומת זאת**, בהרצה ללא מארח Tauri (דפדפן/מצב לא מקוון), `app.ts:5423` עובר בשקט ל-`FlowPaginator.paginateDocument(..., false)` — עם `isExplicitFallback = false`, כך שאפילו באנר האזהרה אינו מוצג.
2. **האם UI משתמש בתוצאות המנוע או מעמד ב-JS?**
   במצב Desktop, פריסת העמודים והשורות מגיעה מ-Rust (`layoutToPageDescriptors`). עם זאת, **ציור הגליפים בתוך כל שורה אינו משתמש ב-`g.x`/`g.y`**, אלא מתרגם את השורה ל-HTML + `lineFit.ts` (CSS `inline-block` לרווחים/אהלתר"ם + `letter-spacing` שיורי).
3. **האם PDF משתמש באותו מודל עימוד?**
   **כן** — `PdfPrePressEngine::export_pdf_with_fonts` צורך ישירות `PageLayoutBox` וממקם כל גליף באמצעות `TJ` ו-`g.x`/`g.y`. חריגות עיקריות: כותרות רצות (ללא ניקוד וללא folio), ותמונות (ללא rotation/crop/border).
4. **האם `DocumentRoot` הוא מקור האמת היחיד?**
   **לא באופן מלא.** שכבת הממשק מנהלת `MultiFlowDocumentState` וממירה אותו דו-כיוונית דרך `documentBridge.ts`. ההמרה **מאבדת מידע קריטי**:
   - משמיטה `master_pages` ו-`master_page_id` (גורם ל-`MasterPagesModal` להיות no-op).
   - מאחדת תמיד ל-`sections: [1 section]` (`documentBridge.ts:1825`).
   - מקבעת `character_styles: []` ו-`keep_lines_together: false` (`documentBridge.ts:1629`).
   - אינה מעבירה `hyphenation_policy`, `optical_margin`, `last_line_constraint`, `sidenotes`, ו-`allow_row_split`.
5. **קוד מנוע קיים שאינו מחובר לצינור החי (Dead/Test-only paths):**
   - `co_pagination/engine.rs` (`typeset_co_paginated_document`): נקרא **רק בטסטים**.
   - `co_pagination/cascade.rs` (`AnchorCascadeEngine`): נקרא **רק בטסטים**.
   - `footnote_paginator.rs:268` (`AnchorCoupledFootnoteSolver`): **0 קריאות**.
   - `polygon_flow.rs` (`MultiColumnPolygonFlowSynthesizer`): נקרא **רק בטסטים**.
   - `tok-core/src/frame_graph.rs` (`StoryFrameGraph` / `LinkedFrameNode`): **0 הפניות** מחוץ ל-`tok-core`.
   - `hebrew_justify.rs:361` (`apply_hz_glyph_scaling`): **0 קריאות**.
   - `tok-core/src/revisions.rs` (`track_changes_enabled`): **0 הפניות** מחוץ ל-`tok-core`.
   - `engine/incremental.rs:63` ו-`engine/multi_flow.rs:720,991`: קוראים ל-`typeset_with_session_shaped_opts` ומאבדים `masoretic_typography` ו-`justification_params`.

---

## 6. השוואה מציאותית למערכות עימוד מקצועיות

| יכולת | TypesetOK (מצב נוכחי) | Adobe InDesign | Scribus | TeX / LuaTeX | Vivliostyle |
|---|---|---|---|---|---|
| שבירת שורות Knuth-Plass / Paragraph Composer | טוב (ללא Hz מיושם בפועל) | מצוין (Adobe Paragraph Composer + Hz מלא) | בסיסי-בינוני (greedy/improved) | מצוין (תקן התעשייה) | חלש-בינוני (מבוסס Chromium) |
| טיפוגרפיה עברית, ניקוד, טעמים, אהלתר"ם | חזק ומובנה (`rustybuzz` + אהלתר"ם) | טוב (World-Ready Composer, ללא אהלתר"ם אוטומטי מובנה) | חלקי (תלוי HarfBuzz/גרסה) | חזק ב-LuaHBTeX/XeTeX (ידני/חבילות) | חלקי (תלוי מנוע דפדפן) |
| טבלאות RTL מורכבות ופיצול עמודים | **פגום מהותית** (חפיפת עמודות והעלמות טבלאות) | מצוין | בינוני | מצוין (longtable/tabularray) | בינוני (CSS tables) |
| הערות שוליים מרובות מדורים | טוב לשימוש בסיסי (ללא anchor coupling חי) | בסיסי-בינוני (בעיות בריבוי מדורים) | חלש | מצוין (reledmac/manyfoot) | בסיסי |
| עימוד תלמודי / רב-תזרימי (צורת הדף) | קיים ופועל חלקית (ללא co-pagination מתקדם חי) | ידני ברובו (תוספים) | ידני | אפשרי אך דורש תכנות כבד | מוגבל |
| Master Pages / מסגרות מקושרות חופשיות | שלד בלבד / לא מחובר | מצוין | מצוין | תבניות LaTeX (לא GUI) | CSS `@page` חזק |
| PDF/X-1a/X-4 וניהול צבע | טוב מאוד (native Rust, ICC, CMYK, Spot, ToUnicode) | תקן התעשייה | טוב | טוב (תלוי דרייבר/חבילות) | תלוי דפדפן (חלש ל-PDF/X) |
| בשלות לייצור ספרים מורכבים | נמוכה-בינונית | גבוהה מאוד | בינונית-גבוהה | גבוהה מאוד | בינונית |

---

## 7. דירוג בגרות כללי של מנוע העימוד

**ציון משוקלל כללי: `2.4 / 5` (רמת אלפא-מתקדמת / בטא מוקדמת לספרי פרוזה פשוטים; לא מוכן עדיין להפקת ספרים מורכבים).**

| תת-מערכת | ציון (`1–5`) | נימוק תמציתי |
|---|---|---|
| ליבת Shaping עברית, ניקוד, טעמים ו-RTL | **4.0** | `rustybuzz` + `unicode-bidi` + כיסוי טסטים ותוצאה חזותית נקייה. |
| אלגוריתם Knuth-Plass + יישור 3-Tier | **3.2** | אלגוריתם מוצק שעובד מהר ודטרמיניסטי; מורד עקב באג Hz ורווחים חריגים במילים ארוכות. |
| עימוד PDF/X-1a / X-4 ו-Subsetting | **3.8** | עשיר, דטרמיניסטי, CMYK/Spot/ICC/`ToUnicode`; פערים בכותרות רצות ובאפקטי תמונות. |
| עימוד רב-טורי ורב-תזרימי חי | **2.8** | עובד מעשית ומאוזן; מאבד יכולות בגלל אי-חיבור `co_pagination` והחמצת Hz/masoretic ב-rebreak. |
| טבלאות | **1.0** | חפיפת עמודות RTL והיעלמות שקטה של טבלאות בפסקאות עם טקסט. |
| Master Pages, מסגרות מקושרות, אובייקטים צפים | **1.2** | ברובו שלד / מנותק ב-`documentBridge.ts` ואינו מרונדר במלואו ב-PDF. |
| אינטגרציית Rust ↔ UI ↔ מקור אמת יחיד | **2.0** | פער סכמה משמעותי ב-`documentBridge.ts` ו-HTML projection חלקי. |

---

## 8. חמשת הפערים החשובים ביותר שיש לטפל בהם בהמשך

1. **P0 — תיקון מנוע הטבלאות (חפיפת עמודות RTL + טבלאות נעלמות + חזרת כותרת):**
   - `crates/tok-typeset/src/engine/paragraph.rs:361-393`: חישוב `col_xs` בסדר ויזואלי RTL (הפוך) לפני הצבת התאים וקווי הרשת.
   - `crates/tok-typeset/src/engine/paragraph.rs:823, 1931`: קריאה ל-`append_table_lines` גם כאשר לפסקה יש טקסט לא-ריק.
   - `crates/tok-typeset/src/engine/pagination.rs:285-315`: כיבוד `table.repeat_header` ורפגינציה מחדש לאחר הכנסת שורת כותרת חוזרת.
   - **תנאי קבלה:** טבלת RTL בעלת רוחבי עמודות `[0.22, 0.28, 0.50]` עם טקסט בפסקה תופסת 100% מרוחב המסגרת ללא חפיפה, וכל 29 שורותיה מופיעות ב-JSON, ב-PDF וב-HTML.

2. **P0 — סגירת פער האינטגרציה ב-`documentBridge.ts` ושימור `DocumentRoot` מלא:**
   - להפסיק לאבד `master_pages`, `master_page_id`, `sections` מרובים, `character_styles`, `keep_lines_together`, `hyphenation_policy`, `optical_margin`, `last_line_constraint`, `sidenotes`, ו-`allow_row_split` במעבר UI ↔ Rust.
   - לתקן את `parse_document_json` (`crates/tok-engine-service/src/document.rs:64-86`) כך שיחזיר שגיאת Parse מפורשת על `DocumentRoot` פגום במקום ליפול בשקט למסמך ריק.
   - **תנאי קבלה:** טעינה ושמירה דרך `documentRootToDocumentState` → `documentStateToDocumentRoot` משמרת את כל השדות ללא אובדן.

3. **P1 — הפעלת Hz Scaling בפועל ותיקון רווחים חריגים ומילים ארוכות:**
   - לחבר את `HebrewJustifier::apply_hz_glyph_scaling` (`hebrew_justify.rs:361`) לצינור הצבת השורות ב-`paragraph.rs` כך שיתאים להבטחה של Knuth-Plass (`paragraph.rs:1525`), ולחשוף מדיניות מיכון (`hyphenation_policy`) בממשק.
   - לתקן את `diagnostics.rs:634` (`draw_line_box`) שלא יכפיל `line.x_offset` על `g.x` (תיקון Drop Cap שנעלם ב-PNG).
   - לשמור `masoretic_typography` ו-`justification_params` גם ב-`incremental.rs:63` ו-`multi_flow.rs:720,991`.
   - **תנאי קבלה:** 0 שורות גולשות רוחב ב-`03`, `04`, ו-`06`; Drop Cap נראה במלואו ב-`07_torah_p1.png`.

4. **P1 — מימוש מלא של Master Pages וחיבור מנוע Co-Pagination / Sidenotes:**
   - להחיל בפועל את `page_width_mm`, `page_height_mm`, `margin_*`, `columns`, `column_gap_pt`, `running_header` ו-`background_ornament_id` מ-`MasterPage` ב-`typeset_document`.
   - להחליט ארכיטקטונית האם לחבר את `co_pagination/engine.rs` + `AnchorCascadeEngine` + `AnchorCoupledFootnoteSolver` לצינור החי של `MultiFlow` (או לאחד ולהסיר קוד כפול שלא רץ בייצור).
   - **תנאי קבלה:** סקשן עם `master_page_id: "two-column"` מעמד בפועל בשני טורים ללא הגדרה כפולה על הסקשן.

5. **P1 — יישור קו בין PDF, מסך ו-HTML Export (נאמנות תוצאה):**
   - `pdf_engine.rs:241-277, 2219-2262`: לצייר כותרת רצה באמצעות `rustybuzz` + `unicode-bidi` (לשמור ניקוד וטעמים) ולהוסיף רינדור `folio_text`.
   - לממש רינדור `rotation_deg`, `crop` ו-`border` של תמונות הן ב-`pdf_engine.rs` והן ב-`typesetBridge.ts`, ולבצע רפגינציה מחדש אחרי `rebreak_around_floating_images`.
   - להשלים ב-`html_projection.rs` רינדור של `table_row`, תמונות וכותרות רצות (או לסמן את יצוא ה-HTML כמוגבל לטקסט בלבד).
   - **תנאי קבלה:** השוואת PDF מול PNG מול מסך של עמוד עם כותרת רצה מנוקדת + folio + תמונה מסובבת + טבלה מציגה פלט תואם.
