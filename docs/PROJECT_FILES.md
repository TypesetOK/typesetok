# אינדקס קבצי הפרויקט — TypesetOK (TOK) File Index

מסמך זה מרכז את כל קבצי המקור, התצורה, הנכסים, הבדיקות והתיעוד בפרויקט (ללא תיקיות תלויות ותוצרי בנייה כגון `node_modules`, `target`, `dist`), עם הפניה ישירה והסבר על תפקידו של כל קובץ.

> חזרה ל-[README.md (אנגלית)](../README.md) • [README.he.md (עברית)](../README.he.md)

---

## 1. קובצי שורש ותצורה (Root & Configuration)

| קובץ | תפקיד |
| :--- | :--- |
| `.cargo/config.toml` (מקומי, אופציונלי) | תצורת Cargo מקומית שאינה במאגר (למשל להגדרת `target-dir` ב-Windows) |
| [`.gitignore`](../.gitignore) | רשימת קבצים ותיקיות להתעלמות ב-Git (`node_modules`, `target`, `dist`, וכו') |
| [`AGENTS.md`](../AGENTS.md) | חוקי פרויקט מחייבים (ממשק, איסור אימוג'ים, כללי CHANGELOG ושחרור, חתימה ואימות עדכונים) |
| [`audit.toml`](../audit.toml) | תצורת `cargo-audit` לסריקת פגיעויות אבטחה בתלויות Rust |
| [`Cargo.toml`](../Cargo.toml) | מניפסט סביבת העבודה של Rust (9 חבילות workspace ותלויות משותפות, גרסה `0.72.2`) |
| [`Cargo.lock`](../Cargo.lock) | נעילת גרסאות מדויקת של תלויות Rust |
| [`package.json`](../package.json) | מניפסט Monorepo של Node/TypeScript, סקריפטי בנייה, בדיקות, אריזה והרצת Tauri (`0.72.2`) |
| [`package-lock.json`](../package-lock.json) | נעילת גרסאות מדויקת של תלויות npm |
| [`tsconfig.json`](../tsconfig.json) | תצורת הידור TypeScript ראשית המקשרת בין 3 חבילות `packages/` |
| [`README.md`](../README.md) | התיעוד הראשי של הפרויקט (באנגלית) |
| [`README.he.md`](../README.he.md) | התיעוד הראשי של הפרויקט (בעברית) |
| [`CHANGELOG.md`](../CHANGELOG.md) | יומן השינויים הרשמי של הגרסאות (מקור האמת שממנו נוצר `changelogData.ts`) |
| [`PROJECT.md`](../PROJECT.md) | סקירת ארכיטקטורה, מפת תכונות, אבני דרך וחוזי ממשק |
| [`ROADMAP.md`](../ROADMAP.md) | מפת קוד, יעדי פיתוח ורעיונות עתידיים |
| [`CONTRIBUTING.md`](../CONTRIBUTING.md) | מדריך תרומה לקוד, חוקי טיפוגרפיה ובדיקות חובה |
| [`CODE_OF_CONDUCT.md`](../CODE_OF_CONDUCT.md) | קוד ההתנהגות של קהילת הפרויקט |
| [`LICENSE.md`](../LICENSE.md) | נוסח הרישיון המשפטי `TOK-NCCL v1.4` |
| [`THIRD_PARTY_NOTICES.md`](../THIRD_PARTY_NOTICES.md) | פירוט רישיונות וזכויות יוצרים של ספריות צד-שלישי וגופנים |
| [`TEST_INFRA.md`](../TEST_INFRA.md) | אפיון תשתית בדיקות ה-E2E (4 שכבות כיסוי) |
| [`TYPESetting_CAPABILITY_AUDIT.md`](../TYPESetting_CAPABILITY_AUDIT.md) | דוח ביקורת יכולות עימוד ובדיקות תואמות |

---

## 2. צינורות CI/CD ותבניות GitHub (`.github/`)

| קובץ | תפקיד |
| :--- | :--- |
| [`.github/workflows/ci.yml`](../.github/workflows/ci.yml) | בדיקות CI ראשיות: הידור Rust, בדיקות ליבה, `lint`, ובדיקות Frontend/E2E |
| [`.github/workflows/desktop-build.yml`](../.github/workflows/desktop-build.yml) | בניית מעטפת שולחן העבודה והרצת בדיקות ייעודיות |
| [`.github/workflows/release.yml`](../.github/workflows/release.yml) | בנייה, אריזה והפצת גרסת שחרור (`Release`) עם הערות שחרור אוטומטיות |
| [`.github/workflows/benchmark.yml`](../.github/workflows/benchmark.yml) | הרצת בנצ'מרק ביצועים ועימוד תקופתי |
| [`.github/workflows/security-audit.yml`](../.github/workflows/security-audit.yml) | סריקת אבטחה אוטומטית של תלויות Rust ו-npm |
| `.github/ISSUE_TEMPLATE/*.yml` | תבניות דיווח: `bug_report.yml`, `feature_request.yml`, `performance.yml` |

---

## 3. נכסים, גופנים, סכמות וסקריפטים (`assets/`, `schemas/`, `scripts/`)

### `assets/`
- **גופני דפוס וטקסט** (`assets/fonts/*.ttf` + רישיונות `OFL-*.txt`): `DavidLibre-Regular.ttf`, `FrankRuhlLibre-Regular.ttf`, `FrankRuhlLibre-Bold.ttf`, `NotoRashiHebrew-Regular.ttf`, `NotoRashiHebrew-Bold.ttf`, `NotoSerifHebrew-Regular.ttf`.
- **גופני ממשק המשתמש** (`assets/fonts/ui/*.woff2` + רישיונות `OFL-*.txt`): משפחות `frank-ruhl-libre`, `ibm-plex-mono`, `ibm-plex-sans-hebrew`, `noto-rashi-hebrew`.
- **אייקונים וגרפיקה**: `assets/icon.ico`, `assets/icon.png`, `assets/icon-ui.png`, `assets/logo.jpg`, `assets/installer-header.{bmp,png}`, `assets/installer-sidebar.{bmp,png}`, ואייקוני SVG תחת `assets/icons/` (`book.svg`, `download.svg`, `globe.svg`, `help.svg`, `keyboard.svg`, `layers.svg`, `license.svg`, `sparkle.svg`, `terminal.svg`).
- **מודל ניקוד אופליין (Nakdimon)** (`assets/nakdimon/`): `Nakdimon.onnx`, `Nakdimon.onnx.json`, `LICENSE-nakdimon.txt`, `LICENSE-onnxruntime.txt`.

### `schemas/`
| קובץ | תפקיד |
| :--- | :--- |
| [`schemas/document/tok_document_schema.json`](../schemas/document/tok_document_schema.json) | סכמת JSON Schema הרשמית של מודל המסמך `DocumentRoot` |
| [`schemas/ai/tok_ai_capabilities.json`](../schemas/ai/tok_ai_capabilities.json) | מניפסט היכולות המשותף של `AI Action IR v3.0.0` (55 פעולות) |

### `scripts/`
| קובץ | תפקיד |
| :--- | :--- |
| [`scripts/bundle-ui.mjs`](../scripts/bundle-ui.mjs) | אריזת ממשק ה-UI (`tok-ui`) באמצעות `esbuild` עבור Tauri (`dist-tauri`) |
| [`scripts/build-desktop-bundle.mjs`](../scripts/build-desktop-bundle.mjs) | בניית חבילת ההפצה השולחנית של Tauri ב-`dist/` |
| [`scripts/build-installer.mjs`](../scripts/build-installer.mjs) | בניית קובץ ההתקנה (`Setup.exe`) באמצעות NSIS/Inno Setup |
| [`scripts/installer.iss`](../scripts/installer.iss) | סקריפט מתקין Inno Setup ל-Windows |
| [`scripts/HebrewNoNiqqud.isl`](../scripts/HebrewNoNiqqud.isl) | קובץ תרגום לעברית (ללא ניקוד) עבור מתקין Inno Setup |
| [`scripts/LICENSE.rtf`](../scripts/LICENSE.rtf) | נוסח הרישיון בפורמט RTF עבור אשף ההתקנה |
| [`scripts/installer.nsi`](../scripts/installer.nsi) | סקריפט מתקין NSIS דו-לשוני ל-Windows |
| [`scripts/generate-installer-assets.ps1`](../scripts/generate-installer-assets.ps1) | יצירת תמונות הרקע והכותרת למתקין Windows |
| [`scripts/build-engine-fonts.py`](../scripts/build-engine-fonts.py) | עיבוד והטמעת נכסי גופנים עבור מנוע ה-Rust |
| [`scripts/audit-release-changes.mjs`](../scripts/audit-release-changes.mjs) | אימות כיסוי שינויים ב-`CHANGELOG.md` לפני שחרור גרסה |
| [`scripts/sync-changelog.mjs`](../scripts/sync-changelog.mjs) | המרת `CHANGELOG.md` אוטומטית לקובץ TypeScript `changelogData.ts` |
| [`scripts/generate-release-notes.mjs`](../scripts/generate-release-notes.mjs) | הפקת הערות שחרור מעוצבות מ-`CHANGELOG.md` עבור GitHub Releases |
| [`scripts/build-commits-history.mjs`](../scripts/build-commits-history.mjs) | הפקת היסטוריית קומיטים מובנית לממשק/תיעוד |
| [`scripts/measure-startup.mjs`](../scripts/measure-startup.mjs) | מדידת זמני עלייה (Startup Tracing) של האפליקציה |
| [`scripts/benchmark-multi-flow-pagination.mjs`](../scripts/benchmark-multi-flow-pagination.mjs) | הרצת בנצ'מרק לעימוד רב-תזרימי |
| [`scripts/verify-anchor-fixtures.mjs`](../scripts/verify-anchor-fixtures.mjs) | אימות תקינות קובצי ה-fixtures של עוגנים רב-תזרימיים |
| [`scripts/check-capabilities.mjs`](../scripts/check-capabilities.mjs) | אימות סנכרון ותקינות מניפסט היכולות `tok_ai_capabilities.json` |
| [`scripts/generate-signing-keys.mjs`](../scripts/generate-signing-keys.mjs) | יצירת מפתחות Ed25519 וחתימת ארטיפקטים לעדכונים מקומיים |

---

## 4. חבילות הליבה ב-Rust (`crates/`)

### `crates/tok-core/` — מודל המסמך הקנוני (TDM)
| קובץ | תפקיד |
| :--- | :--- |
| [`crates/tok-core/Cargo.toml`](../crates/tok-core/Cargo.toml) | תצורת החבילה והתלויות (`ropey`, `serde`, `unicode-normalization`) |
| [`crates/tok-core/src/lib.rs`](../crates/tok-core/src/lib.rs) | נקודת הכניסה וייצוא המודולים של `tok-core` |
| [`crates/tok-core/src/model.rs`](../crates/tok-core/src/model.rs) | מבני המסמך: `DocumentModel`, `DocumentRoot`, `SectionNode`, `Flow`, `ParagraphNode` |
| [`crates/tok-core/src/id.rs`](../crates/tok-core/src/id.rs) | מזהי `Ulid` ואינדוקס שברירי `FractionalIndex` |
| [`crates/tok-core/src/anchor.rs`](../crates/tok-core/src/anchor.rs) | עוגני טקסט יציבים במרחב הפסקאות |
| [`crates/tok-core/src/multi_flow_anchor.rs`](../crates/tok-core/src/multi_flow_anchor.rs) | סריאליזציה ועיגון בין תזרימים (גמרא ↔ רש"י/תוספות) |
| [`crates/tok-core/src/normalizer.rs`](../crates/tok-core/src/normalizer.rs) | נרמול עברי קנוני (`HebrewNormalizer`: סדר נקודת ש/ס, דגש, ניקוד, מתג, טעמים) |
| [`crates/tok-core/src/hebrew/mod.rs`](../crates/tok-core/src/hebrew/mod.rs) | מודול עזר לעברית תחת `tok-core` |
| [`crates/tok-core/src/hebrew/normalization.rs`](../crates/tok-core/src/hebrew/normalization.rs) | שגרות נרמול עברי משלימות |
| [`crates/tok-core/src/numbering.rs`](../crates/tok-core/src/numbering.rs) | סכמות מספור (`Arabic`, `HebrewGematria`, `TorahSiman`, `TorahDafAmud`, `Roman`) |
| [`crates/tok-core/src/outline.rs`](../crates/tok-core/src/outline.rs) | עץ ראשי הפרקים (`DocumentOutline`) ומספור היררכי |
| [`crates/tok-core/src/header.rs`](../crates/tok-core/src/header.rs) | כותרות רצות (`RunningHeaderSpec`) והגדרות מערכי הערות (`FootnoteApparatus`) |
| [`crates/tok-core/src/notes.rs`](../crates/tok-core/src/notes.rs) | מודל הערות משולבות בשורה (`InlineNote`) והערות שוליים צידיות (`Sidenote` / Marginalia) |
| [`crates/tok-core/src/tanakh.rs`](../crates/tok-core/src/tanakh.rs) | קטלוג ספרי התנ"ך ומנוע שליפת פסוקים מקומי (Offline Tanakh Lookup) |
| [`crates/tok-core/src/torah_index.rs`](../crates/tok-core/src/torah_index.rs) | אינדקס מראי מקומות תורני וחילוץ ציטוטים קנוני (תנ"ך, בבלי, רמב"ם, שו"ע) |
| [`crates/tok-core/src/reference.rs`](../crates/tok-core/src/reference.rs) | הפניות צולבות (`TargetAnchor`, `CrossReference`, `ReferenceRegistry`) |
| [`crates/tok-core/src/spans.rs`](../crates/tok-core/src/spans.rs) | טווחי עיצוב תווים (`CharacterSpan`) בתוך פסקה |
| [`crates/tok-core/src/styles.rs`](../crates/tok-core/src/styles.rs) | סגנונות פסקה ותו, צבעים, יישור ומרווחים |
| [`crates/tok-core/src/overrides.rs`](../crates/tok-core/src/overrides.rs) | נעילות פריסה ידניות (`ManualLayoutLock`) ואילוצי שבירת עמוד |
| [`crates/tok-core/src/dependency.rs`](../crates/tok-core/src/dependency.rs) | מעקב תלויות דו-כיווני (`ContentDependencyTracker`) בין פסקאות לעמודים |
| [`crates/tok-core/src/transaction.rs`](../crates/tok-core/src/transaction.rs) | פעולות אטומיות (`AtomicOperation`, `CompoundTransaction`) ומחסנית Undo/Redo |
| [`crates/tok-core/src/hebrew/nikud.rs`](../crates/tok-core/src/hebrew/nikud.rs) | מנוע ניקוד אופליין לעברית ולשון הקודש (מילון וכללים) |
| `crates/tok-core/data/*.tsv` | טבלאות לקסיקון לנקדן אופליין (`nikud_lexicon.tsv`, `qamats_qatan.tsv`) |
| [`crates/tok-core/src/frame_graph.rs`](../crates/tok-core/src/frame_graph.rs) | קשרי שרשור וזרימה בין מסגרות טקסט |
| [`crates/tok-core/src/master_page.rs`](../crates/tok-core/src/master_page.rs) | מודל עמודי אב (Master Pages) וירושה |
| [`crates/tok-core/src/revisions.rs`](../crates/tok-core/src/revisions.rs) | מעקב שינויים והערות בעורך |
| [`crates/tok-core/src/translate.rs`](../crates/tok-core/src/translate.rs) | טיפוסים משותפים וזיהוי שפה (עברית/אנגלית) עבור API תרגום חיצוניים |
| [`crates/tok-core/src/ui_state.rs`](../crates/tok-core/src/ui_state.rs) | מצב UI המתועד במודל המסמך |
| [`crates/tok-core/src/error.rs`](../crates/tok-core/src/error.rs) | טיפוסי השגיאות של `tok-core` |

### `crates/tok-typeset/` — מנוע העימוד, הטיפוגרפיה והחישוב המרחבי
| קובץ | תפקיד |
| :--- | :--- |
| [`crates/tok-typeset/Cargo.toml`](../crates/tok-typeset/Cargo.toml) | תצורת החבילה (`rustybuzz`, `unicode-bidi`, `cassowary`, `ttf-parser`, `rayon`) |
| [`crates/tok-typeset/src/lib.rs`](../crates/tok-typeset/src/lib.rs) | נקודת הכניסה וייצוא הממשקים של `tok-typeset` |
| [`crates/tok-typeset/src/engine/`](../crates/tok-typeset/src/engine/mod.rs) | מתאם העימוד המרכזי המודולרי (`mod.rs`, `incremental.rs`, `multi_flow.rs`, `pagination.rs`, `paragraph.rs`, `tests.rs`) |
| [`crates/tok-typeset/src/hyphenation.rs`](../crates/tok-typeset/src/hyphenation.rs) | מנוע מיקוף לעברית וללטינית תוך הגנה על שמות קודש |
| [`crates/tok-typeset/src/geometry.rs`](../crates/tok-typeset/src/geometry.rs) | מבני גיאומטריה ב-`pt` (`PageLayoutBox`, `TextFrameBox`, `LineBox`, `GlyphBox`, `PlacedImageBox`) |
| [`crates/tok-typeset/src/bidi.rs`](../crates/tok-typeset/src/bidi.rs) | פירוק כיווניות דו-כיוונית לפי Unicode UAX #9 |
| [`crates/tok-typeset/src/font.rs`](../crates/tok-typeset/src/font.rs) | טעינת גופנים מוטמעים וחיצוניים (`FontManager`) ובדיקת כיסוי גליפים |
| [`crates/tok-typeset/src/shaper.rs`](../crates/tok-typeset/src/shaper.rs) | עיצוב גליפים (`rustybuzz`) כולל GPOS `mark`/`mkmk` |
| [`crates/tok-typeset/src/masoretic.rs`](../crates/tok-typeset/src/masoretic.rs) | שייפר מסורה וטעמי מקרא (`MasoreticShaper`, נון הפוכה, פסיק, מתג) |
| [`crates/tok-typeset/src/nikud_transfer.rs`](../crates/tok-typeset/src/nikud_transfer.rs) | מתכנן העברת ניקוד/טעמים וסורק חפיפות לגופנים (דוח JSON אופליין) |
| [`crates/tok-typeset/src/nikud_build.rs`](../crates/tok-typeset/src/nikud_build.rs) | בניית קובץ TTF נגזר: העתקת ניקוד/טעמים חסרים ויצירת טבלאות GDEF/GPOS |
| [`crates/tok-typeset/src/knuth_plass.rs`](../crates/tok-typeset/src/knuth_plass.rs) | אלגוריתם שבירת שורות גלובלי אופטימלי (Knuth-Plass) |
| [`crates/tok-typeset/src/hebrew_justify.rs`](../crates/tok-typeset/src/hebrew_justify.rs) | יישור עברי תלת-שלבי (רווחי מילים, מתיחת אותיות אהלתר"ם, מיקרו-טרקינג) |
| [`crates/tok-typeset/src/optical_margin.rs`](../crates/tok-typeset/src/optical_margin.rs) | איזון שוליים אופטי (Optical Margin Alignment) |
| [`crates/tok-typeset/src/drop_cap.rs`](../crates/tok-typeset/src/drop_cap.rs) | אותיות פתיחה ומילות פתיחה עבריות (Drop Caps) |
| [`crates/tok-typeset/src/gematria.rs`](../crates/tok-typeset/src/gematria.rs) | מנוע גימטריה עברית דטרמיניסטי כולל טבלת הטאבו המלאה (`ט״ו` עד `תשד״מ`) |
| [`crates/tok-typeset/src/column_flow.rs`](../crates/tok-typeset/src/column_flow.rs) | זרימת טורים מרובים ומספורם |
| [`crates/tok-typeset/src/footnote_paginator.rs`](../crates/tok-typeset/src/footnote_paginator.rs) | פריסת הערות שוליים מקבילית רב-שכבתית |
| [`crates/tok-typeset/src/sidenotes.rs`](../crates/tok-typeset/src/sidenotes.rs) | מנוע פריסת הערות שוליים צידיות (Marginalia) עם מניעת התנגשויות אנכית |
| [`crates/tok-typeset/src/toc.rs`](../crates/tok-typeset/src/toc.rs) | מנוע תוכן עניינים היררכי ורציף (`LineByLine` / `InlineRunIn`) עם פתרון הפניות עמוד דינמי |
| [`crates/tok-typeset/src/multi_flow.rs`](../crates/tok-typeset/src/multi_flow.rs) | פריסת רב-תזרימים, תבניות Recto/Verso ומפרשים |
| [`crates/tok-typeset/src/polygon.rs`](../crates/tok-typeset/src/polygon.rs) | מבני מצולעים לגיאומטריית צורת הדף |
| [`crates/tok-typeset/src/polygon_engine.rs`](../crates/tok-typeset/src/polygon_engine.rs) | מנוע חישוב וחיתוך מצולעים |
| [`crates/tok-typeset/src/polygon_flow.rs`](../crates/tok-typeset/src/polygon_flow.rs) | זרימת טקסט סביב מצולעים בצורת L (L-Shape wrapping) |
| [`crates/tok-typeset/src/co_pagination/`](../crates/tok-typeset/src/co_pagination/mod.rs) | תת-מערכת Co-Pagination: `mod.rs`, `engine.rs`, `sync.rs`, `cascade.rs`, `height_balance.rs`, `template.rs`, `worker.rs` |
| [`crates/tok-typeset/src/solver/`](../crates/tok-typeset/src/solver/mod.rs) | פותר אילוצים ליניארי Cassowary: `mod.rs`, `solver_core.rs`, `model.rs`, `page_model.rs`, `frame_model.rs`, `footnote_model.rs`, `l_shape_model.rs`, `proportions.rs` |
| [`crates/tok-typeset/src/layout_cache.rs`](../crates/tok-typeset/src/layout_cache.rs) | מטמון פריסת פסקאות (`ParagraphLayoutCache`) |
| [`crates/tok-typeset/src/incremental.rs`](../crates/tok-typeset/src/incremental.rs) | שובר עמודים אינקרמנטלי (`IncrementalPageBreaker`) וזיהוי התכנסות |
| [`crates/tok-typeset/src/page_break.rs`](../crates/tok-typeset/src/page_break.rs) | כללי שבירת עמוד, מניעת יתומים ואלמנות |
| [`crates/tok-typeset/src/hit_test.rs`](../crates/tok-typeset/src/hit_test.rs) | בדיקת פגיעה מרחבית (`Hit-Testing`) בין קואורדינטות לתווים |
| [`crates/tok-typeset/src/html_projection.rs`](../crates/tok-typeset/src/html_projection.rs) | קומפילציה של `PageLayoutBox` ל-HTML/CSS עם עימוד קבוע מראש |
| [`crates/tok-typeset/src/layout_classifier.rs`](../crates/tok-typeset/src/layout_classifier.rs) | סיווג תבניות ומאפייני פריסה |
| [`crates/tok-typeset/src/layout_family.rs`](../crates/tok-typeset/src/layout_family.rs) | הגדרת משפחות פריסה (ספר רציף, מקראות גדולות, ש"ס וכו') |
| [`crates/tok-typeset/src/layout_features.rs`](../crates/tok-typeset/src/layout_features.rs) | דגלים ותכונות פריסה ברמת מסמך |
| [`crates/tok-typeset/src/layout_template.rs`](../crates/tok-typeset/src/layout_template.rs) | מודל תבניות פריסה מובנות |
| [`crates/tok-typeset/src/template_synthesizer.rs`](../crates/tok-typeset/src/template_synthesizer.rs) | יצירה אוטומטית של תבניות מתוך מאפיינים |
| [`crates/tok-typeset/src/mpt.rs`](../crates/tok-typeset/src/mpt.rs) | מבנה Multi-Page Tree / כלי עזר לעימוד |
| [`crates/tok-typeset/src/diagnostics.rs`](../crates/tok-typeset/src/diagnostics.rs) | דוחות אבחון (`RecomputeReport`) |
| [`crates/tok-typeset/src/fixtures.rs`](../crates/tok-typeset/src/fixtures.rs) | גנרטור מסמכי דמה לבדיקות ובנצ'מרק (תחת feature `fixtures`) |
| `crates/tok-typeset/tests/*.rs` | 14 קובצי בדיקות אינטגרציה ורגרסיה לטיפוגרפיה, Co-Pagination, דטרמיניזם ו-RTL |
| [`crates/tok-typeset/benches/incremental_benchmark.rs`](../crates/tok-typeset/benches/incremental_benchmark.rs) | בנצ'מרק ביצועים לעימוד אינקרמנטלי |

### `crates/tok-pdf/` — מנוע קדם-דפוס והפקת PDF/X
| קובץ | תפקיד |
| :--- | :--- |
| [`crates/tok-pdf/Cargo.toml`](../crates/tok-pdf/Cargo.toml) | תצורת החבילה (`pdf-writer`, `subsetter`, `ttf-parser`, `miniz_oxide`) |
| [`crates/tok-pdf/src/lib.rs`](../crates/tok-pdf/src/lib.rs) | נקודת הכניסה של `tok-pdf` |
| [`crates/tok-pdf/src/pdf_engine.rs`](../crates/tok-pdf/src/pdf_engine.rs) | מחולל ה-PDF הראשי (`PdfPrePressEngine`) לתקני `PDF/X-1a:2001` ו-`PDF/X-4` |
| [`crates/tok-pdf/src/linearize.rs`](../crates/tok-pdf/src/linearize.rs) | ליניאריזציית Fast Web View לפי ISO 32000-1 Annex F |
| [`crates/tok-pdf/src/boxes.rs`](../crates/tok-pdf/src/boxes.rs) | חישוב `MediaBox`, `CropBox`, `BleedBox`, `TrimBox` וסימני חיתוך/רישום |
| [`crates/tok-pdf/src/cmm.rs`](../crates/tok-pdf/src/cmm.rs) | מודול ניהול צבע (CMM), המרות מרחבי צבע, Delta-E והגהה רכה (`SoftProofer`) |
| [`crates/tok-pdf/src/color.rs`](../crates/tok-pdf/src/color.rs) | ניהול צבע `DeviceCMYK`, צבעי ספוט `Separation` ופרופילי `OutputIntent` |
| [`crates/tok-pdf/src/icc.rs`](../crates/tok-pdf/src/icc.rs) | פענוח וייצוג פרופילי צבע ICC |
| [`crates/tok-pdf/src/font_subsetter.rs`](../crates/tok-pdf/src/font_subsetter.rs) | גזירת תת-קבוצות גופנים (Font Subsetting) להקטנת קובץ ה-PDF |
| [`crates/tok-pdf/src/tounicode.rs`](../crates/tok-pdf/src/tounicode.rs) | יצירת טבלאות `/ToUnicode` CMap לחיפוש והעתקת טקסט עברי מנוקד |
| [`crates/tok-pdf/src/image_xobject.rs`](../crates/tok-pdf/src/image_xobject.rs) | פענוח PNG/JPEG/TIFF (כולל `/SMask` ל-PDF/X-4) וקידוד ל-PDF Image XObject |
| [`crates/tok-pdf/src/tiff.rs`](../crates/tok-pdf/src/tiff.rs) | מפענח TIFF 6.0 ב-Rust טהור (RGB, CMYK, LZW, Deflate, PackBits, ריבוי עמודים ו-ICC) |
| [`crates/tok-pdf/src/imposition.rs`](../crates/tok-pdf/src/imposition.rs) | מנוע אימפוזיציה (חוברות, קונטרסים / Signatures ופיצוי עובי נייר / Creep) |
| [`crates/tok-pdf/src/ornament.rs`](../crates/tok-pdf/src/ornament.rs) | רינדור עיטורים וקטוריים וקווי הפרדה ב-PDF |
| [`crates/tok-pdf/src/preflight.rs`](../crates/tok-pdf/src/preflight.rs) | מנוע בדיקות קדם-דפוס (`PreflightReport`) לזיהוי שגיאות ואזהרות דפוס |
| `crates/tok-pdf/assets/icc/*` | טבלאות LUT בינאריות פר-פרופיל (`fogra39`, `fogra51`, `gracol2013`, `iso_coated_v2`, `swop2006`) וסקריפט יצירה `gen_icc_luts.py` |
| [`crates/tok-pdf/tests/e2e_pipeline_trace_test.rs`](../crates/tok-pdf/tests/e2e_pipeline_trace_test.rs) | בדיקת E2E למעקב אחר צינור הפקת ה-PDF |
| [`crates/tok-pdf/tests/tiff_printshop_compat.rs`](../crates/tok-pdf/tests/tiff_printshop_compat.rs) | בדיקות תאימות בתי דפוס למפענח ה-TIFF וייצוא PDF/X |
| [`crates/tok-pdf/tests/icc_color_engine_comparison.rs`](../crates/tok-pdf/tests/icc_color_engine_comparison.rs) | בדיקות השוואת פרופילי צבע ICC והמרות CMM |

### `crates/tok-layout-analyzer/`, `tok-storage/`, `tok-plugin-host/`, `tok-engine-service/`, `tok-cli/`, `tok-desktop/`
| קובץ / תיקייה | תפקיד |
| :--- | :--- |
| [`crates/tok-layout-analyzer/src/lib.rs`](../crates/tok-layout-analyzer/src/lib.rs) | מנוע ניתוח פריסת עמוד מ-PDF וסריקות: `input.rs`, `pipeline.rs`, `preprocess.rs`, `raster.rs`, `image_decode.rs`, `pdf_vector.rs`, `ocr.rs`, `spread.rs`, `spread_split.rs`, `xycut.rs`, `components.rs`, `noise_filter.rs`, `rules.rs`, `lshape.rs`, `script_classifier.rs`, `typography.rs`, `classifier_geom.rs`, `taxonomy.rs`, `profile.rs`, `context.rs`, `metrics.rs`, `recommendation.rs`, `hybrid.rs`, `ml_labels.rs`, `ml_onnx.rs`, `synthetic.rs`, `augment.rs` |
| [`crates/tok-storage/src/lib.rs`](../crates/tok-storage/src/lib.rs) | ייצוא מודולי האחסון |
| [`crates/tok-storage/src/package.rs`](../crates/tok-storage/src/package.rs) | קריאה וכתיבה אטומית של חבילות `.tok` (ZIP + Deflate + הגנת Zip-Bomb) |
| [`crates/tok-storage/src/lock.rs`](../crates/tok-storage/src/lock.rs) | נעילת קובץ ייעוצית (`.tok.lock`) למניעת דריסה בין חלונות במקביל |
| [`crates/tok-storage/src/workspace.rs`](../crates/tok-storage/src/workspace.rs) | סביבת עבודה ACID חסינת קריסות מעל `redb` |
| [`crates/tok-storage/src/book.rs`](../crates/tok-storage/src/book.rs) | ניהול ספר מרובה מסמכים (`.tokbook`) |
| [`crates/tok-storage/src/migration.rs`](../crates/tok-storage/src/migration.rs) | מיגרציות סכמה בין גרסאות מסמך |
| [`crates/tok-storage/src/atomic.rs`](../crates/tok-storage/src/atomic.rs) | כתיבת קבצים אטומית וחותמות זמן UTC |
| [`crates/tok-storage/src/error.rs`](../crates/tok-storage/src/error.rs) | טיפוסי השגיאות של `tok-storage` |
| [`crates/tok-plugin-host/src/lib.rs`](../crates/tok-plugin-host/src/lib.rs) | מנוע הרצת תוספי ליבה עם הרשאות, בידוד panic, ותוספי `divine-shield` ו-`hebrew-grep-acronym` |
| [`crates/tok-engine-service/src/lib.rs`](../crates/tok-engine-service/src/lib.rs) | נקודת הכניסה של שכבת השירות המאוחדת |
| [`crates/tok-engine-service/src/ai_ir.rs`](../crates/tok-engine-service/src/ai_ir.rs) | מאמת ומיישם `AI Action IR v3.0.0` (55 פעולות) וצילום מצב מסמך |
| [`crates/tok-engine-service/src/diagnostics.rs`](../crates/tok-engine-service/src/diagnostics.rs) | אבחון עימוד והפקת תצוגה מקדימה של עמודים (SVG/PNG) |
| [`crates/tok-engine-service/src/document.rs`](../crates/tok-engine-service/src/document.rs) | טעינה, יצירה ובדיקת גופנים ומסמכים |
| [`crates/tok-engine-service/src/docx_import/`](../crates/tok-engine-service/src/docx_import/mod.rs) | ייבוא מסמכי Word (`.docx`) מודולרי תוך שימור סגנונות, טבלאות, תמונות והערות |
| [`crates/tok-engine-service/src/doc_translate.rs`](../crates/tok-engine-service/src/doc_translate.rs) | חילוץ טקסט מ-DOCX/PDF עבור תרגום API חיצוני תוך שימור מבנה |
| [`crates/tok-engine-service/src/epub_export.rs`](../crates/tok-engine-service/src/epub_export.rs) | ייצוא EPUB3 RTL תקני עם כתיבה אטומית |
| [`crates/tok-engine-service/src/export.rs`](../crates/tok-engine-service/src/export.rs) | ייצוא PDF/HTML, הרצת Preflight ותוספים מובנים |
| [`crates/tok-engine-service/src/index_service.rs`](../crates/tok-engine-service/src/index_service.rs) | הפקת מפתח תורני אוטומטי (מקורות, אישים ונושאים) |
| [`crates/tok-engine-service/src/layout_analysis.rs`](../crates/tok-engine-service/src/layout_analysis.rs) | גשר שירות להפקת המלצות פריסה מקבצים |
| [`crates/tok-engine-service/src/ornaments_lib.rs`](../crates/tok-engine-service/src/ornaments_lib.rs) | ספריית עיטורים וקטוריים מובנית |
| [`crates/tok-engine-service/src/proof.rs`](../crates/tok-engine-service/src/proof.rs) | שירות הגהה ובדיקת טקסט עברי |
| [`crates/tok-engine-service/src/sacred_pages.rs`](../crates/tok-engine-service/src/sacred_pages.rs) | שליפת דפי קודש ומבני טקסט מובנים |
| [`crates/tok-engine-service/src/session.rs`](../crates/tok-engine-service/src/session.rs) | ניהול סשן עימוד מתמיד (`WorkspaceSession`) עם מטמון |
| [`crates/tok-engine-service/src/toc_service.rs`](../crates/tok-engine-service/src/toc_service.rs) | הפקת תוכן עניינים אוטומטי |
| [`crates/tok-engine-service/src/visual_diff.rs`](../crates/tok-engine-service/src/visual_diff.rs) | השוואה ויזואלית בין טיוטות |
| [`crates/tok-engine-service/src/io.rs`](../crates/tok-engine-service/src/io.rs) ו-[`error.rs`](../crates/tok-engine-service/src/error.rs) | פעולות קלט/פלט אטומיות וטיפוסי שגיאות שירות |
| [`crates/tok-cli/src/main.rs`](../crates/tok-cli/src/main.rs) ו-[`mcp.rs`](../crates/tok-cli/src/mcp.rs) | בינארי ה-CLI הראשי, מצב `worker` מתמיד ושרת `mcp` מבוסס stdio (17 כלים) |
| [`crates/tok-desktop/src/main.rs`](../crates/tok-desktop/src/main.rs) | אתחול אפליקציית Tauri v2, חלונות, panic hook ורישום פקודות |
| [`crates/tok-desktop/src/commands/`](../crates/tok-desktop/src/commands/mod.rs) | פקודות IPC מודולריות (`ai_agent.rs`, `dialogs_import.rs`, `document.rs`, `fonts_logs.rs`, `otzaria.rs`, `plugins_updater.rs`, `settings_window.rs`, `structure.rs`, `text_tools.rs`) |
| [`crates/tok-desktop/src/ai.rs`](../crates/tok-desktop/src/ai.rs), [`ai_ir.rs`](../crates/tok-desktop/src/ai_ir.rs), [`ai_tools.rs`](../crates/tok-desktop/src/ai_tools.rs) | ספקי AI (Ollama, OpenAI-compatible, Anthropic, Gemini), streaming וגשר IR |
| [`crates/tok-desktop/src/agent_api.rs`](../crates/tok-desktop/src/agent_api.rs) | שרת API מקומי מאובטח (127.0.0.1 + Bearer CSPRNG) עם MCP/ACP (23 כלים, 3 משאבים) |
| [`crates/tok-desktop/src/translator.rs`](../crates/tok-desktop/src/translator.rs) | לקוח תרגום API חיצוני לעברית/אנגלית עם הצפנת מפתח ב-DPAPI |
| [`crates/tok-desktop/src/otzaria.rs`](../crates/tok-desktop/src/otzaria.rs) | אינטגרציית מערכת הפעלה וקישורים עמוקים מול אוצריא |
| [`crates/tok-desktop/src/jumplist.rs`](../crates/tok-desktop/src/jumplist.rs) | רשימת קבצים אחרונים ופעולות מהירות בשורת המשימות של Windows |
| [`crates/tok-desktop/src/assets.rs`](../crates/tok-desktop/src/assets.rs) | שרת הנכסים המקומי `tok-asset://` |
| [`crates/tok-desktop/src/fonts.rs`](../crates/tok-desktop/src/fonts.rs) | זיהוי וטעינת גופני מערכת ב-Windows |
| [`crates/tok-desktop/src/plugins.rs`](../crates/tok-desktop/src/plugins.rs) | טעינת תוספי משתמש מתיקיית התוספים וניהול הרשאות |
| [`crates/tok-desktop/src/updater.rs`](../crates/tok-desktop/src/updater.rs) | מנגנון עדכונים אונליין/אופליין מאומת Ed25519 |
| [`crates/tok-desktop/src/state.rs`](../crates/tok-desktop/src/state.rs) ו-[`logger.rs`](../crates/tok-desktop/src/logger.rs) | ניהול מצב האפליקציה, הצפנת DPAPI, זקיף יציאה לא תקינה ויומני אבחון |
| [`crates/tok-desktop/tauri.conf.json`](../crates/tok-desktop/tauri.conf.json), [`build.rs`](../crates/tok-desktop/build.rs), `capabilities/`, `gen/schemas/` | תצורה, הרשאות ובנייה של Tauri v2 |

---

## 5. חבילות ה-TypeScript והממשק (`packages/`)

### `packages/tok-ui/` — ממשק שולחן העבודה
| קובץ | תפקיד |
| :--- | :--- |
| [`packages/tok-ui/src/index.html`](../packages/tok-ui/src/index.html), [`index.ts`](../packages/tok-ui/src/index.ts) ו-[`renderer.ts`](../packages/tok-ui/src/renderer.ts) | נקודת הכניסה וייצוא המודולים ל-WebView/Renderer |
| [`packages/tok-ui/src/app.ts`](../packages/tok-ui/src/app.ts) ובקרי `app/*.ts` | מחלקת היישום הראשית `TypesetOkApp`, `findReplaceBar.ts`, `storyToolbarBuilder.ts` וניהול זרימת העבודה |
| [`packages/tok-ui/src/ui.ts`](../packages/tok-ui/src/ui.ts), [`theme.ts`](../packages/tok-ui/src/theme.ts), [`i18n.ts`](../packages/tok-ui/src/i18n.ts), [`icons.ts`](../packages/tok-ui/src/icons.ts), [`fonts.ts`](../packages/tok-ui/src/fonts.ts), [`gematria.ts`](../packages/tok-ui/src/gematria.ts), [`types.ts`](../packages/tok-ui/src/types.ts), [`appInfo.ts`](../packages/tok-ui/src/appInfo.ts), [`textStats.ts`](../packages/tok-ui/src/textStats.ts), [`contributors.generated.ts`](../packages/tok-ui/src/contributors.generated.ts), [`updater.html`](../packages/tok-ui/src/updater.html), [`updaterWindow.ts`](../packages/tok-ui/src/updaterWindow.ts) | עיצוב, תרגומים דו-לשוניים (`he`/`en`), אייקונים, גימטריה, חלון עדכון, סטטיסטיקות וטיפוסים |
| `packages/tok-ui/src/components/*.ts` | רכיבי UI: `SpreadCanvas.ts`, `CanvasPageRenderer.ts`, `CanvasWysiwygInput.ts`, `ContextualInspector.ts`, `ActionHud.ts`, `CommandPalette.ts`, `ContextMenu.ts`, `TopSystemBar.ts`, `StatusBar.ts`, `StructureBar.ts`, `StoryToolbar.ts`, `FontPicker.ts`, `HyperlinkModal.ts`, `DockedDrawer.ts`, `AiWorkspacePanel.ts`, `AiAssistantModal.ts`, `SettingsModal.ts`, `ExportDialog.ts`, `PdfPreviewModal.ts`, `PreflightModal.ts`, `ProblemReportModal.ts`, `WelcomeModal.ts`, `NewBookWizardModal.ts`, `GuidedTour.ts`, `ImportTemplateModal.ts`, `BatchImportModal.ts`, `OcrImportModal.ts`, `CustomFlowModal.ts`, `MasterPagesModal.ts`, `MissingFontsModal.ts`, `NakdanModal.ts`, `NikudTransferModal.ts`, `GlyphPaletteModal.ts`, `OrnamentsPickerModal.ts`, `OtzariaContextMenu.ts`, `OtzariaMatchModal.ts`, `OtzariaVerifyModal.ts`, `SacredPagesModal.ts`, `StyleEditorModal.ts`, `CharacterStyleEditorModal.ts`, `TableEditorModal.ts`, `TextCleanupModal.ts`, `TextStatsModal.ts`, `TocModal.ts`, `TorahIndexModal.ts`, `TranslateModal.ts`, `UserGuideModal.ts`, `AboutModal.ts`, `ConfirmDialog.ts`, `ModalController.ts`, `UpdatesDrawer.ts`, `MajorUpdateModal.ts`, `CommunityStoreModal.ts`, `ImagePropertiesModal.ts`, `VisualDiffModal.ts`, `LineQualityBar.ts`, `BookFlipView.ts`, `FocusModeBar.ts`, `PrintSheetsModal.ts`, `VersionTimelineModal.ts`, `CoverWizardModal.ts`, `BookMockupModal.ts`, `BookOptimizerModal.ts`, `ProofReviewModal.ts`, `baselineGuides.ts`, `windowControls.ts` |
| `packages/tok-ui/src/engine/*.ts` | גשרי עימוד, AI ותוכן: `typesetBridge.ts`, `documentBridge.ts`, `aiIrExecutor.ts`, `sacredTextGuard.ts`, `textChunker.ts`, `FlowPaginator.ts`, `fontCapabilities.ts`, `lineFit.ts`, `lineRuns.ts`, `nakdanLocal.ts`, `nakdimon/` (מודל הניקוד: `model.ts`, `worker.ts`, `client.ts`, `onnxruntime-web-wasm.d.ts`), `nikudTransferEngine.ts`, `textCleanup.ts`, `textImporter.ts`, `tagImporter.ts`, `batchFileOrder.ts` |
| `packages/tok-ui/src/platform/*.ts` | הפשטת פלטפורמה: `hostBridge.ts`, `tauriHostAdapter.ts`, `hostSettings.ts` |
| `packages/tok-ui/src/plugins/*.ts` | מערכת התוספים בצד ה-UI: `PluginEngine.ts`, `plugin-types.ts`, `hebrew-utils.ts` |
| `packages/tok-ui/src/updates/*.ts` | מערכת "מה חדש": `changelogData.ts`, `updatesManager.ts`, `ChangelogEntryCard.ts`, `UpdatesBellButton.ts`, `updatePills.ts`, `updatePrompt.ts`, `types.ts` |
| `packages/tok-ui/src/services/*.ts` ו-`utils/*.ts` | פרויקטים אחרונים (`recentProjectsStore.ts`), תבניות מותאמות אישית (`customTemplatesStore.ts`), קטלוג קהילה (`communityCatalog.ts`), אוצריא (`otzariaService.ts`, `otzariaRefDetector.ts`), קריאת קבצי ייבוא (`importFileReader.ts`), גשר ניתוח פריסה (`layoutAnalyzerBridge.ts`), יעד כתיבה יומי (`writingGoal.ts`), נקודות שחזור (`versionTimelineStore.ts`), ייצוא כריכה (`coverExport.ts`), הדמיה תלת־ממדית (`bookRenderer.ts`), קובץ הגהה (`proofFile.ts`), וכלי עזר (`lineQuality.ts`, `printSheets.ts`, `coverGeometry.ts`, `coverArtwork.ts`, `isbnBarcode.ts`, `bookMesh.ts`, `layoutOptimizer.ts`, `proofNotes.ts`, `nikudMarks.ts`, `storyDiff.ts`, `editorContrast.ts`, `frameAlignment.ts`, `friendlyErrors.ts`, `pageOps.ts`, `responsiveLayout.ts`, `storyToolbarLayout.ts`, `torahCover.ts`) |

### `packages/tok-story-editor/`, `tok-viewer/`
| קובץ | תפקיד |
| :--- | :--- |
| `packages/tok-story-editor/src/*.ts` | עורך הסיפור הרציף (ProseMirror): `story_editor.ts`, `schema.ts`, `model_adapter.ts`, `bidi_plugin.ts`, `keymap_plugin.ts`, `paste_plugin.ts`, `dom_converter.ts`, `find_replace.ts`, `history.ts`, `ornaments.ts`, `types.ts`, `index.ts` |
| `packages/tok-viewer/src/*.ts` | מנהל וירטואליזציית עמודים (`[K-1, K, K+1]`): `virtualizer.ts`, `index.ts` |

---

## 6. בדיקות ותיעוד (`test/`, `docs/`)

### `test/`
- **בדיקות יחידה ואינטגרציה (`test/*.test.mjs`, 31 קבצים)**: `ai_assistant.test.mjs`, `architectural_completion.test.mjs`, `audit_fixes.test.mjs`, `book_tools.test.mjs`, `capabilities_parity.test.mjs`, `cli_integration.test.mjs`, `context_menu.test.mjs`, `frontend.test.mjs`, `geometric_fidelity.test.mjs`, `host_bridge.test.mjs`, `i18n_errors_and_problem_report.test.mjs`, `importer.test.mjs`, `issue20_regression.test.mjs`, `lifecycle_flow.test.mjs`, `milestone_features.test.mjs`, `modal_flicker.test.mjs`, `nakdan_and_transfer.test.mjs`, `offline_updater.test.mjs`, `otzaria_integration.test.mjs`, `outcome_validation.test.mjs`, `phase3_integration.test.mjs`, `release_notes.test.mjs`, `responsive_layout.test.mjs`, `story_editor.test.mjs`, `story_editor_prosemirror.test.mjs`, `story_toolbar_and_contrast.test.mjs`, `studio_tools.test.mjs`, `torah_cover.test.mjs`, `ui_services_and_adapter.test.mjs`, `vector_ornaments.test.mjs`, `whats_new_system.test.mjs`.
- **בדיקות E2E (`test/e2e/` + [`test/run_e2e_suite.mjs`](../test/run_e2e_suite.mjs))**: `cli_helper.mjs`, `tier1_feature_coverage.test.mjs`, `tier2_boundary_corner.test.mjs`, `tier3_pairwise_combinations.test.mjs`, `tier4_real_world_scenarios.test.mjs`.
- **דוגמאות תזרימים (`test/fixtures/multi_flow_anchors/*.json`)**: 33 דפי תלמוד מייצגים לאימות עיגון רב-תזרימי.

### `docs/`
- [`docs/PROJECT_FILES.md`](./PROJECT_FILES.md): אינדקס זה.
- [`docs/AI_ASSISTANT.md`](./AI_ASSISTANT.md): מנוע `AI Action IR v3.0.0`, צ'אט ופאנל צד, שרת API מקומי ו-MCP/ACP.
- [`docs/LAYOUT_ANALYZER.md`](./LAYOUT_ANALYZER.md): סקירת מנוע ניתוח הפריסה וזיהוי התבניות (`tok-layout-analyzer`).
- [`docs/PLUGINS_API.md`](./PLUGINS_API.md): מפרט פיתוח תוספים ומודל ההרשאות.
- [`docs/WHATS_NEW_SYSTEM.md`](./WHATS_NEW_SYSTEM.md): תיעוד מערכת העדכונים ויומן השינויים.
- [`docs/OTZARIA_INTEGRATION.md`](./OTZARIA_INTEGRATION.md): שילוב ספריית אוצריא, אימות מובאות וקישורים פנימיים.
