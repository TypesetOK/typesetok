# תיקונים בעקבות שלוש בדיקות CI שנכשלו

## 1. Frontend & Desktop UI
- קובץ: `packages/tok-ui/src/components/WelcomeModal.ts`
- הוסרו ערכי fallback של צבעים שהוגדרו ישירות (`rgba(...)` ו-hex).
- הרכיב משתמש כעת רק ב-Theme Tokens: `--tok-warning-soft` ו-`--tok-status-warning`.

## 2. Rustfmt
- קובץ: `crates/tok-desktop/src/updater.rs`
- תוקן עיצוב השורות במקומות שעליהם הצביע ה-diff של `cargo fmt --all -- --check`.

## 3. Rust unit test
- קובץ: `crates/tok-core/src/styles.rs`
- `DropCapConfig.whole_word` קיבל ברירת מחדל `true`.
- אותו default הוגדר גם ב-Serde, כך שמסמכים ישנים ללא השדה יקבלו את אותה ברירת מחדל.
- הדבר תואם את בדיקת `test_drop_cap_serialization_defaults`.

## בדיקות שבוצעו כאן
- `node --test test/milestone_features.test.mjs` — עבר: 14 בדיקות.
- בדיקות מקור ממוקדות לתיקוני Theme Tokens וברירת המחדל של `DropCapConfig` — עברו.

## מגבלת סביבת הבדיקה
בסביבת העבודה לא מותקנים `cargo` ו-`rustfmt`, ולכן לא ניתן היה להריץ כאן את בדיקות Rust או את `cargo fmt` בפועל. התאמת ה-format נעשתה לפי ה-diff המדויק שצורף בלוג CI. מומלץ להריץ ב-GitHub Actions לאחר העלאת התיקון:
- `cargo fmt --all -- --check`
- `cargo test -p tok-core`
- את ה-workflow המלא.
