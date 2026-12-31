# שילוב מקורי של אוצריא (Otzaria) ב-TypesetOK

מסמך זה מתעד את הארכיטקטורה, רכיבי הקוד, ומגבלות ה-API של שילוב אוצריא ב-TypesetOK.

## 1. סקירה ארכיטקטונית

השילוב מחולק לארבע שכבות:

1. **שכבת מערכת ההפעלה וגילוי התקנה (`crates/tok-desktop/src/otzaria.rs`)**:
   - `OtzariaIntegrationService` בודק רישום פרוטוקול `otzaria://` ב-Registry של Windows (`HKCU\Software\Classes\otzaria`, `HKLM\Software\Classes\otzaria`, `HKCR\otzaria`), מפתחות `Uninstall`, תיקיות התקנה סטנדרטיות (`%LOCALAPPDATA%\Programs\Otzaria`, `%ProgramFiles%\Otzaria`, `WindowsApps`) ונתיב נייד מוגדר-משתמש (`otzaria_portable_path`).
   - מחזיר סטטוס מדויק:
     - `available`: מותקן ופרוטוקול `otzaria://` תקין.
     - `installed_protocol_missing`: נמצא קובץ הפעלה (למשל גרסה ניידת), אך הפרוטוקול אינו רשום.
     - `protocol_broken`: הפרוטוקול רשום, אך קובץ היעד חסר.
     - `not_installed`: לא נמצאה התקנה.
   - מאמת ומפעיל קישורים עמוקים (`otzaria://open/book/...`, `otzaria://open/pdf/...`, `otzaria://open/detection?q=...`, `otzaria://open/search?q=...`) דרך מטפל הפרוטוקול של המערכת או הפעלה ישירה של קובץ ההפעלה הנייד, ובנוסף מאמת ובודק רישום של הפרוטוקול `zayit://` (`zayit://book/...`, `zayit://search...`) ב-Registry דרך `tok_zayit_get_status`.

2. **מנוע זיהוי מראי מקומות (`packages/tok-ui/src/services/otzariaRefDetector.ts`)**:
   - מפריד בין זיהוי תחבירי (Syntactic Detection) לבין אימות מקור אמיתי (Source Resolution).
   - תומך בספרות עבריות (גימטריה, גרש/גרשיים), קיצורים וראשי תיבות (`שו"ע`, `או"ח`, `יו"ד`, `אה"ע`, `חו"מ`, `ב"ק`, `ר"ה`, `פ"`, `הל'`, `ע"א`, `ע"ב`), ומסווג מקורות חסרים או דו-משמעיים.
   - דוחה צירופי מילים רגילים בפרוזה (כגון "שבת שלום", "ברכות רבות").

3. **מודל מסמך וקישורים מתמידים (`tok-core`, `tok-story-editor`, `documentBridge.ts`)**:
   - שדה `link_url` ו־`link_meta` (`ReferenceLinkMeta`) על גבי `CharacterFormat` נשמרים כחלק מקובץ `.tok` ותואמים לאחור עם מסמכים קיימים.
   - `dom_converter.ts` משמר `data-link-url` ו־`data-link-meta` בעריכה, ביטול/שחזור (Undo/Redo) ושמירה מחדש.

4. **ממשק משתמש (`OtzariaContextMenu.ts`, `OtzariaMatchModal.ts`, `StatusBar.ts`, `SettingsModal.ts`)**:
   - תפריט הקשר בעורך הטקסט ובעורך המוטמע: **חיפוש מקור באוצריא**, **הוספת קישור לאוצריא**, **פתיחה באוצריא**, ו**הסרת קישור אוצריא**.
   - חיווי סטטוס בשורת המצב והגדרות נתיב נייד/גשר בהגדרות התוכנה.

## 2. מגבלת ה-API החיצוני באוצריא והחוזה הנדרש

בבדיקת קוד המקור והתיעוד של אוצריא (`Otzaria/otzaria`):

- הפרוטוקול `otzaria://open/detection?q=<ref>` ו־`otzaria://open/book/<id>?index=<n>` נתמכים ישירות מחוץ לאפליקציה.
- לעומת זאת, המתודה `Otzaria.call('library.resolveRef', { ref })` זמינה **רק בתוך סביבת הרצת התוספים (Plugin WebView) של אוצריא**, ואוצריא אינה חושפת כיום שרת HTTP מקומי או ערוץ IPC חיצוני ליישומים חיצוניים.

כדי לאפשר פתרון התאמות מדויק מתוך TypesetOK ללא גירוד פנימי של מסד הנתונים של אוצריא, ניתן להפעיל בצד אוצריא תוסף גשר קטן או נקודת קצה מקומית (`http://127.0.0.1:18492` כברירת מחדל) המממשת:

- `GET /health` -> מחזיר `200 OK`
- `POST /api/resolve-ref` עם גוף JSON:
  ```json
  { "ref": "כתובות כ\"ז" }
  ```
- תגובת JSON צפויה (תואמת ישירות לתוצאת `Otzaria.call('library.resolveRef', { ref })`):
  ```json
  {
    "data": [
      {
        "id": 14,
        "bookTitle": "כתובות",
        "sourceType": "text",
        "index": 540,
        "isPdf": false,
        "ref": "כתובות כ\"ז",
        "canonicalDeepLink": "otzaria://open/book/14?index=540"
      }
    ]
  }
  ```

כאשר גשר זה אינו פעיל, TypesetOK ממשיך לפעול במלואו ומאפשר חיפוש באוצריא, הטמעת קישור `otzaria://open/detection?q=...`, או הדבקת קישור קנוני שהועתק מאוצריא.
