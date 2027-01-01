# Project: TypesetOK (תוכנת עימוד שולחנית מקצועית)

**גרסה נוכחית / Current Version:** `v0.76.1`

## Architecture
TypesetOK הינה תוכנת DTP (עימוד וסדר דפוס) שולחנית אמיתית המיועדת לספרות עברית, ספרי קודש וטקסטים רב-זרימתיים מורכבים (כדוגמת דפי תלמוד ומפרשים).
המערכת מבוססת על הפרדה מוחלטת בין מנוע הליבה (Core Engine) למעטפת הממשק (Desktop UI):
1. **ליבת ה-Rust (Core Engine — 9 חבילות):**
   - `tok-core`: מודל מסמך היררכי קפדני (`DocumentRoot`, `Flow`, `ParagraphNode`), אלגוריתמי עברית קנוניים, גימטריה, מספור דפי קודש, מנוע נקדן אופליין (`hebrew/nikud.rs`), מעקב גרסאות/תיקונים (`revisions.rs`), עמודי אב (`master_page.rs`), טיפוסים משותפים לתרגום חיצוני (`translate.rs`) ומחסנית Undo/Redo טרנזקציונית.
   - `tok-typeset`: מנוע טיפוגרפי ועימוד מודולרי (`engine/` — `mod.rs`, `incremental.rs`, `multi_flow.rs`, `pagination.rs`, `paragraph.rs`) מבוסס Knuth-Plass Dynamic Programming, מיקוף עברי ולועזי (`hyphenation.rs`), שלושת עמודי התווך של היישור העברי (רווחי מילים, אותיות אהלתר"ם מתרחבות עם חלופות `jalt` ו-micro-tracking), מצבי יישור מתקדמים (`justify-all`, גביע הפוך), בניית גופני ניקוד נגזרים (`nikud_build.rs`), טבלאות ותמונות מקוריות בגוף ובהערות, פותר אילוצים גאומטריים Cassowary Simplex, ועימוד רב-זרימות קו-פגינציה (Co-Pagination) עם קפיצים אנכיים ועיגון פירושים.
   - `tok-pdf`: הפקת דפוס מקצועית לפי תקני ISO PDF/X-1a ו-PDF/X-4, ליניאריזציית Fast Web View (`linearize.rs`, ISO 32000-1 Annex F), הגדרת תיבות עמוד (MediaBox, BleedBox, TrimBox), פרופילי צבע ICC וטבלאות LUT (`FOGRA39`, `FOGRA51`, `GRACoL2013`, `ISO Coated v2`, `SWOP2006`), גזירת גופנים (Subsetting), רינדור טבלאות כולל גופנים וצבעים, מסגרות פוליגונליות ועיטורים וקטוריים (`ornament.rs`), קידוד תמונות PNG/JPEG/TIFF (`image_xobject`, `tiff.rs`), המרת אפור לשחור K-only וטבלאות יוניקוד CMap.
   - `tok-storage`: חבילות `.tok` אטומיות מוגנות Zip-Bomb, נעילת קובץ ייעוצית (`.tok.lock`, `lock.rs`) וניהול נתונים ACID באמצעות `redb`.
   - `tok-plugin-host`: מארח תוספי ליבה מבודד עם בקרת הרשאות (`PluginCapability`).
   - `tok-layout-analyzer`: מנוע ניתוח פריסת עמודים היברידי (גאומטריה דטרמיניסטית של PDF/סריקות, מפענח תמונות מובנה `image_decode.rs`, תמיכת OCR עם Tesseract ב-`ocr.rs`, ותמיכת ONNX אופציונלית) לזיהוי תזרימים והמלצת תבנית.
   - `tok-engine-service`: שכבת תיאום מאוחדת המשותפת ל-`tok-desktop` ול-`tok-cli`, כולל מנוע `AI Action IR v3.0.0` (`ai_ir.rs`), ייצוא `EPUB3` (`epub_export.rs`), תוכן עניינים (`toc_service.rs`), מפתח תורני (`index_service.rs`), השוואה ויזואלית (`visual_diff.rs`) וחילוץ טקסט מ-DOCX/PDF לתרגום חיצוני (`doc_translate.rs`).
   - `tok-cli`: ממשק שורת הפקודה (`typeset-document`, `render-pdf`, `render-html`, `save-package`, `open-package`, `preflight`, `analyze-layout`, `generate-layout-dataset`, `verify-determinism`, `benchmark-typeset`, `worker`, `mcp`).
   - `tok-desktop`: מעטפת שולחן העבודה הראשית ב-Tauri v2 הקוראת ישירות ל-`tok-engine-service` בתוך אותו תהליך, עם חלוקת פקודות מודולרית (`commands/`), עוזר AI (`ai.rs`, `ai_ir.rs`, `ai_tools.rs`), שרת Agent API מקומי (`agent_api.rs`), מתרגם API חיצוני מוצפן (`translator.rs`), שילוב אוצריא (`otzaria.rs`), אבחון קריסות ולוגים (`logger.rs`) ורשימת Jump List ב-Windows (`jumplist.rs`).
2. **מעטפת הממשק וה-Renderer (Desktop UI — 3 חבילות TypeScript):**
   - `packages/tok-ui`: ממשק שולחני מהיר (Vanilla TypeScript נקי מ-React/Vue) בעיצוב Warm Paper & Copper, מצבי עבודה (`Writing` / `Typesetting`, מצב מיקוד ותצוגה מפוצלת), מדף פתיחה עם כריכות עור תורניות, פאנל צד לעוזר AI (`AiWorkspacePanel.ts`, `AiAssistantModal.ts`), בורר גופנים משותף (`FontPicker.ts`), חלון קישורים חכם (`HyperlinkModal.ts`), מנוע ניקוד **Nakdimon** (`engine/nakdimon/`), כלי סטודיו וספר (איכות שורות, דפדוף ספר, גיליונות דפוס, ציר זמן גרסאות, אשף כריכות, הדמיית ספר תלת-ממדית, מייעל עימוד וקובץ הגהה), שורת מצב 36px עם חיווי קדם-דפוס, פקדי חלון אחידים (`windowControls.ts`), דיווח תקלות ידידותי (`ProblemReportModal.ts`, `friendlyErrors.ts`), תרגום דו-לשוני מלא, רינדור נאמן ב-DOM של תוצאות הפריסה מ-Rust במיקום אבסולוטי מדויק בנקודות (pt) ומתאם `tauriHostAdapter.ts` מול Tauri v2.
   - `packages/tok-story-editor`: עורך טקסט עשיר בסגנון Story Editor של InDesign, סרגל כלים משודרג, היסטוריית שינויים, וחיפוש/החלפה עמידי ניקוד.
   - `packages/tok-viewer`: וירטואליזציית עמודים (`PageDomVirtualizer`).
3. **ערוצי התקשורת (IPC & Data Flow):**
   - מעבר נתונים חד-כיווני ודטרמיניסטי: UI Event -> State Update -> Tauri v2 IPC (`tok-desktop` -> `tok-engine-service`) -> `PageLayoutBox` (pt) -> Render to Screen / Output PDF.

---

## Feature Inventory
כל התכונות והממצאים שאותרו בשלב הסקר ממופים להלן עם מילסטון ייעודי:

| # | Feature / Finding | Description | Milestone | Source |
|---|-------------------|-------------|-----------|--------|
| 1 | Linker Config for Windows GNU | Add `.cargo/config.toml` configuring `-C linker=rust-lld` for Windows GNU toolchain | M1 | Survey (Rust) |
| 2 | License field in package.json | Add `"license": "SEE LICENSE IN LICENSE.md"` to all root and package `package.json` files | M1 | Survey (Security) |
| 3 | Version Synchronization | Align version numbers across `ROADMAP.md` (v0.8.0 -> v0.30.4) and docs | M1 | Survey (Security) |
| 4 | XSS Vulnerability in SpreadCanvas | Escape `p.text` using `escapeHtml` in `SpreadCanvas.ts` (lines 270, 573) before inserting into `innerHTML` | M2 | Survey (Security) |
| 5 | PluginEngine Sandbox Escape | Harden plugin execution in `PluginEngine.ts` to prevent access to `window.tokIpc` | M2 | Survey (Security) |
| 6 | Electron Dependency Vulnerabilities | Remediate High CVEs in Electron and extract-zip via package update/configuration | M2 | Survey (Security) |
| 7 | Keystroke Loss Race Condition | Flush `StoryEditor` DOM state before `runExport` and `saveDocumentToFile` | M3 | Survey (Frontend) |
| 8 | Multi-Select Frame Alignment | Implement genuine frame alignment calculations or disable unhandled buttons | M3 | Survey (Frontend) |
| 9 | Layer Visibility and Lock Controls | Connect StructureBar layer eye/lock controls to actual DOM/frame state or disable | M3 | Survey (Frontend) |
| 10| Removal of Fake "SI 6100" Claims | Replace fake "ת״י 6100" claims in UI strings and normalizer with accurate Unicode normalization descriptions | M3 | Survey (Frontend/Sec) |
| 11| Image Inspector Controls Cleanup | Remove or disable image frame controls in ContextualInspector since images are not supported | M3 | Survey (Frontend) |
| 12| Sacred Names Protection Integration | Wire `DivineNameShield` / sacred names protection into core text handling/normalizer | M3 | Survey (Rust) |
| 13| Dead Code: tok-canvas cleanup | Safely retire/archive unused `packages/tok-canvas` (`CanvasInteractionOverlay`) | M4 | Survey (Frontend/Sec) |
| 14| Dead Code: tok-ipc & tok-plugin-host | Safely document/retire or consolidate unused crates (`crates/tok-ipc`, `crates/tok-plugin-host`) | M4 | Survey (Rust/Sec) |
| 15| Long Document Virtualization | Connect `PageDomVirtualizer` to `SpreadCanvas` or optimize DOM allocation for long documents | M4 | Survey (Frontend) |
| 16| Cleanup Fake Tests in frontend.test.mjs | Replace in-test algorithm re-implementations with imports from actual modules | M4 | Survey (Frontend) |
| 17| Remove Phantom @vivliostyle/core refs | Clean up phantom references to @vivliostyle/core in architecture documents | M4 | Survey (Security) |
| 18| README.md Comprehensive Rewrite | Complete rewrite with accurate setup, architecture, usage, testing, limitations, and Hebrew guidelines | M5 | Survey / R5 |
| 19| License & Dependency Notice Audit | Complete license audit, dependency notices, and copyright headers | M5 | Survey / R5 |
| 20| E2E Testing Suite (Tiers 1-4) | Comprehensive opaque-box test suite across 4 tiers derived from requirements | E2E-Track | Dual Track |
| 21| 100% E2E Pass & Adversarial Hardening | Pass 100% E2E test suite + Tier 5 adversarial testing & verification | M6 (Final) | Dual Track |
| 22| Bilingual What's New System | Side drawer for minor updates, popup dialog for major updates, unread bell indicator, and full Hebrew/English changelog | M6 | Feature Track |

---

## Milestones

| # | Name | Scope | Dependencies | Status |
|---|------|-------|-------------|--------|
| M1 | Toolchain, Linker & Metadata Baseline | `.cargo/config.toml`, `package.json` license fields, version alignment | none | DONE (`.cargo/config.toml`, package licenses, 71/71 E2E pass) |
| M2 | Security Hardening & Vulnerability Remediation | XSS prevention in `SpreadCanvas.ts`, `PluginEngine` sandbox hardening, Electron security review | M1 | DONE (`escapeHtml` XSS prevention, recursive `sandboxedGlobal` Proxy, Electron `^29.4.6`) |
| M3 | Functional Bug Fixes & Integrity Alignment | Keystroke loss fix, frame alignment, layer controls, remove fake standard claims, sacred names | M1 | DONE (`getStory(true)` flush, `frameAlignment.ts`, layer visibility/lock, canonical Hebrew normalization, `DivineNameShieldPlugin` & `HebrewGrepAcronymPlugin`) |
| M4 | Dead Code Removal & Architectural Refactoring | `tok-canvas` cleanup, orphaned crates resolution, DOM virtualization, test suite cleanup | M2, M3 | DONE (`PageDomVirtualizer` wired to `SpreadCanvas`, `tok-plugin-host` wired to `tok-cli`, `frontend.test.mjs` mock cleanup) |
| M5 | Documentation, License Audit & Hebrew Report | README.md rewrite, license audit, copyright notices, Hebrew summary report | M4 | DONE (`README.md` rewritten, `THIRD_PARTY_NOTICES.md` created, `@vivliostyle/core` phantom refs removed) |
| E2E | E2E Testing Track | Requirement-driven opaque-box test harness & Tiers 1-4 test suite | M1 | DONE (`TEST_READY.md` published, 71/71 tests passing) |
| M6 | Final Verification & Adversarial Coverage Hardening | 100% E2E test pass + full Rust/TS/Integration verification | E2E, M5 | DONE (430 Rust tests + 198 npm tests + 71 E2E tests = 699/699 passing) |

---

## Interface Contracts

### 1. `tok-desktop` ↔ `tok-engine-service` & `tok-cli`
- **In-Process (`tok-desktop`)**: Tauri v2 commands call `tok-engine-service` directly in-process via `WorkspaceSession`.
- **CLI / CI (`tok-cli`)**: Standalone Rust binary for headless batch processing, E2E testing, and determinism checks:
  - `typeset-document <input.json> <output.json>`:
    - Input: JSON serialization of `DocumentRoot`
    - Output: JSON serialization of `Vec<PageLayoutBox>` (pt coordinates, lines, styles)
    - Exit code: 0 on success, non-zero on error with stderr description
  - `render-pdf <input.json> <output.pdf>`:
    - Input: JSON serialization of `DocumentRoot`
    - Output: ISO PDF/X compliant binary file
  - `save-package <input.json> <output.tok>`:
    - Input: JSON `DocumentRoot`
    - Output: Atomic ZIP package `.tok` with CRC32 and SHA-256
  - `open-package <input.tok> <output.json>`:
    - Input: `.tok` package
    - Output: JSON `DocumentRoot`
- **Error Handling**: Non-zero exit code / failed IPC call triggers an explicit UI error notification; fallback layout displays an explicit warning banner: `תצוגה משוערת בלבד — מנוע העימוד Rust אינו זמין`.

### 2. `tok-ui` ↔ `tok-story-editor`
- **Method**: `storyEditor.flush()` / `storyEditor.getStory(true)`
- **Contract**: Immediate synchronous extraction and parse of DOM paragraphs, bypassing the 200ms debounce timer, ensuring zero keystroke loss before save/export.

### 3. `SpreadCanvas` ↔ DOM Rendering
- **Contract**: All text content rendered into DOM elements MUST be escaped via `escapeHtml()` or set via `textContent`, never raw string interpolation into `innerHTML`.

---

## Code Layout
- `crates/`
  - `tok-core/`: Document model, Hebrew text normalization, offline nikud, numbering, revisions, master pages, shared translation types, Undo/Redo
  - `tok-typeset/`: Modular engine (`engine/`), Knuth-Plass, hyphenation, Hebrew justification, `nikud_transfer`, `nikud_build`, Cassowary solver, Co-pagination, Gematria, HTML projection
  - `tok-pdf/`: PDF/X-1a & PDF/X-4, Annex F linearization (`linearize.rs`), PageBoxes, per-profile ICC LUTs, Font subsetter, Image XObject, TIFF decoder, vector ornaments, ToUnicode CMap, Preflight
  - `tok-storage/`: TokPackage ZIP, advisory `.tok.lock` (`lock.rs`), atomic file operations, `redb` workspace
  - `tok-plugin-host/`: Sandboxed core plugins (`divine-shield`, `hebrew-grep-acronym`)
  - `tok-layout-analyzer/`: Hybrid page layout analysis, built-in image decoder (`image_decode.rs`), OCR fallback (`ocr.rs`), and template classification engine
  - `tok-engine-service/`: Unified typesetting, AI IR v3.0.0 (`ai_ir.rs`), export (PDF/EPUB3), TOC/index, visual diff, DOCX/PDF translation extraction, and plugin service layer
  - `tok-cli/`: CLI binary entry point, worker mode, `mcp` stdio server, and benchmarks
  - `tok-desktop/`: Primary Tauri v2 desktop shell (`commands/`, AI assistant, local Agent API, external translator, Otzaria integration, diagnostics logger)
- `packages/`
  - `tok-ui/`: Desktop UI renderer, `SpreadCanvas`, `AiWorkspacePanel`, `StoryToolbar`, `FontPicker`, `HyperlinkModal`, Nakdimon worker, studio/book production tools, `tauriHostAdapter`, and components
  - `tok-story-editor/`: Text editor component and DOM converter
  - `tok-viewer/`: Viewport virtualization (`PageDomVirtualizer`)
- `schemas/`: Document (`tok_document_schema.json`) and AI IR v3.0.0 (`tok_ai_capabilities.json`) schemas
- `test/`: Unit, integration, and E2E test suites
- `docs/`: Architectural documentation, file index (`PROJECT_FILES.md`), AI assistant (`AI_ASSISTANT.md`), and specifications
