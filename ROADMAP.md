# מפת דרכים — TypesetOK (TOK) — Roadmap

**גרסה נוכחית / Current Version:** v0.72.1
**תאריך עדכון / Last Updated:** דצמבר 2026 / December 2026

[עברית](#מפת-דרכים-עברית) | [English](#english-roadmap)

---

<a id="מפת-דרכים-עברית"></a>

## מפת דרכים (עברית)

> **הבהרה:** מפת דרכים זו אינה מחייבת, ואינה מהווה התחייבות ללוחות זמנים או לתכולה סופית. היא משקפת את רצון המפתחים ואת כיוון הפיתוח המתוכנן בלבד.

| טווח גרסאות | שלב | סטטוס | מיקוד עיקרי |
| :---: | :--- | :---: | :--- |
| **v0.50 – v0.60** | **עיצוב ממשק משתמש** | **הושלם** | עיצוב וליטוש ממשק המשתמש, שיפור זרימות העבודה, ארגון כלי העריכה והתצוגה וחוויית המשתמש הכוללת. |
| **v0.60 – v0.70** | **השלמת בסיס המנוע** | **מוקפא / הושלם בסיס** *(v0.61.1)* | השלמת תשתיות הליבה של מנוע העימוד, מודל המסמך, והפקת ה-PDF, ייצוב אלגוריתמי הפריסה והטיפוגרפיה. |
| **v0.70 – v0.80** | **תוספת AI** | **בתהליך** *(v0.72.1)* | מנוע **AI Action IR v3.0.0** משותף (`tok-engine-service::ai_ir` + 48 פקודות ב-`tok_ai_capabilities.json`), פאנל צד וצ'אט רב-תורי עם תמיכה ב-Ollama / OpenAI-compatible / Anthropic / Gemini, **שרת API מקומי מאובטח (127.0.0.1 + Bearer CSPRNG)** עם **MCP / ACP JSON-RPC 2.0** (11 כלים, 3 משאבים), ושרת **`tok-cli mcp`** (stdio, 12 כלים, 2 משאבים). ראו [`docs/AI_ASSISTANT.md`](docs/AI_ASSISTANT.md). |
| **v0.80 – v0.90** | **תוספים** | מתוכנן | פיתוח והרחבת מערכת התוספים (Plugin Host ו-API), והנגשת יכולות הרחבה חיצוניות לתוכנה. |
| **v0.90 – v1.0 (גרסת הפצה רשמית)** | **באגים ושיפורים** | מתוכנן | תיקוני באגים, ליטוש, שיפורי ביצועים ויציבות לקראת שחרור גרסת ההפצה הרשמית. |

---

<a id="english-roadmap"></a>

## Roadmap (English)

> **Disclaimer:** This roadmap is non-binding and does not constitute a commitment to specific timelines or final scope. It reflects the developers' intent and planned direction only.

| Version Range | Phase | Status | Primary Focus |
| :---: | :--- | :---: | :--- |
| **v0.50 – v0.60** | **UI Design** | **Completed** | User interface redesign and refinement, workflow improvements, organization of editing and viewing tools, and overall UX. |
| **v0.60 – v0.70** | **Core Engine Completion** | **Frozen / Baseline Complete** *(v0.61.1)* | Completing the core typesetting engine, document model, and PDF generation foundations, and stabilizing layout and typography algorithms. |
| **v0.70 – v0.80** | **AI Integration** | **In Progress** *(v0.72.1)* | Shared **AI Action IR v3.0.0** engine (`tok-engine-service::ai_ir` + 48 ops in `tok_ai_capabilities.json`), docked side panel and multi-turn chat supporting Ollama / OpenAI-compatible / Anthropic / Gemini, **secured local Agent API (`127.0.0.1` + OS-CSPRNG Bearer)** with **MCP / ACP JSON-RPC 2.0** (11 tools, 3 resources), and **`tok-cli mcp`** stdio server (12 tools, 2 resources). See [`docs/AI_ASSISTANT.md`](docs/AI_ASSISTANT.md). |
| **v0.80 – v0.90** | **Plugins** | Planned | Developing and expanding the plugin system (Plugin Host and API) and enabling external extensions. |
| **v0.90 – v1.0 (Official Release)** | **Bugs & Improvements** | Planned | Bug fixes, polish, performance optimizations, and stability hardening toward the official release. |
