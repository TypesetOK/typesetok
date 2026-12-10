# מערכת "מה חדש" ויומן עדכונים (What's New & Changelog System)

מערכת מודרנית, דו-לשונית (עברית ואנגלית) לניהול וחשיפת חידושים ועדכונים למשתמשי TypesetOK.

---

## עקרונות חוויית המשתמש (UX Principles)

1. **עדכונים גדולים (Major Releases):**
   - קופץ חלון פופ-אפ ייעודי (`MajorUpdateModal`) באופן אוטומטי בעליית התוכנה בפעם הראשונה לאחר העדכון.
   - החלון מעוצב כ-Hero Showcase חגיגי, עם כרטיסיות גריד המדגישות את גולת הכותרת של התכונות החדשות.
   - כולל תיבת סימון "אל תציג חלון זה שוב עבור גרסה זו", כפתור "לכל העדכונים והשינויים" (שפותח ישירות את החלונית המלאה), וכפתור סגירה ("הבנתי, תודה!").

2. **עדכונים קטנים (Minor & Patch Releases):**
   - **אינם מטרידים את המשתמש בפופ-אפ חודרני!**
   - מוצגים בחלונית צד ייעודית (`UpdatesDrawer`) הנפתחת בצורה אלגנטית ומאפשרת שיטוט נוח, סינון וחיפוש.
   - בסרגל הפנימי (`ContextualInspector`) מופיע כפתור פעמון/sparkle עם נקודת התראה כתומה פועמת (`tok-updates-unread-dot`) כשיש עדכון חדש שטרם נקרא. פתיחת החלונית מסמנת את העדכון כנצפה ומעלימה את האינדיקטור.

3. **דו-לשוניות מלאה (Full Bilingual RTL/LTR Support):**
   - כל הממשק, הכרטיסיות, התגיות, הסינונים והטקסטים מוגדרים במלואם הן בעברית והן באנגלית.
   - מעבר שפה באפליקציה (עברית ↔ אנגלית) מעדכן באופן מיידי את החלונית והפופ-אפ ואת כיווניות הגלישה והאנימציות (RTL מימין, LTR משמאל).

---

## מבנה הקוד והארכיטקטורה

המערכת בנויה ממודולים מופרדים ונקיים תחת `packages/tok-ui/src/`:

```
packages/tok-ui/src/
├── updates/
│   ├── types.ts              # טיפוסי נתונים, סכמות ChangelogEntry, UpdateImportance, ChangeCategory
│   ├── changelogData.ts      # מאגר נתוני הגרסאות ההיסטוריות והנוכחיות בעברית ובאנגלית
│   ├── updatesManager.ts     # שירות סטייט מרכזי: semver comparison, localStorage, unread tracking
│   ├── updatePills.ts        # רכיבי UI קטנים: תגיות קטגוריה ובאדג'י גרסה
│   ├── ChangelogEntryCard.ts # כרטיס גרסה מפורט עבור רשימת העדכונים
│   └── UpdatesBellButton.ts  # כפתור פעמון עדכונים עם אינדיקטור unread חי
├── components/
│   ├── UpdatesDrawer.ts      # חלונית צד (Side Drawer) לעיון מלא, סינון צ'יפים וחיפוש
│   └── MajorUpdateModal.ts   # פופ-אפ מודאלי להכרזה על שחרור גרסה ראשית
```

---

## מחזור חיים בעליית התוכנה (Startup Lifecycle)

בעת פתיחת התוכנה (`TypesetOkApp.init`):
1. נקראת גרסת התוכנה הנוכחית (`getAppVersion`).
2. `UpdatesStateManager` משווה את הגרסה הנוכחית מול `lastSeenMajorVersion` ו-`lastSeenVersion` השמורים ב-`localStorage`:
   - **אם הגרסה היא `major`** וטרם הוצגה ולא נדחתה: נקראת `openMajorUpdate(version)` ומוצג הפופ-אפ.
   - **אם הגרסה היא `minor` / `patch`**: הפופ-אפ **לא** קופץ; כפתור הפעמון מדליק אינדיקטור עדכון ומזמין את המשתמש לעיין בחלונית בשעות הפנאי.

---

## כיצד להוסיף גרסה חדשה (Adding a New Release)

`CHANGELOG.md` בשורש הפרויקט הוא מקור האמת היחיד. הקובץ `packages/tok-ui/src/updates/changelogData.ts` נוצר אוטומטית ממנו — **אין לערוך אותו ידנית**.

1. הוסיפו את רשומת הגרסה החדשה ב-[`CHANGELOG.md`](../../CHANGELOG.md) (כולל שדות דו-לשוניים ותגיות חשיבות).
2. הריצו סנכרון אוטומטי:
   ```powershell
   npm run sync:changelog
   ```
הסקריפט `scripts/sync-changelog.mjs` ייצור מחדש את `packages/tok-ui/src/updates/changelogData.ts`, והבדיקה ב-`test/whats_new_system.test.mjs` מאמתת שהקובץ מסונכרן עם `CHANGELOG.md`.

---

## פקודות בדיקה (Automated Tests)

המערכת מגובה ב-17 בדיקות יחידה ואינטגרציה ב-`test/whats_new_system.test.mjs`, הפועלות כחלק מסוויטת הבדיקות הרשמית של הפרויקט (`npm test`):
- שלמות מאגר הגרסאות ושדות חובה דו-לשוניים.
- דטרמיניסטיות השוואת Semver.
- לוגיקת החלטה בין פופ-אפ (Major) לחלונית (Minor).
- תקינות סינונים וחיפוש.
- כיסוי מפתחות i18n בעברית ובאנגלית.
- אינטגרציית רכיבי ה-UI (סרגל עליון, תפריטים, Command Palette).
