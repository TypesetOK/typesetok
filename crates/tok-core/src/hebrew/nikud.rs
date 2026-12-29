//! Rule-based & Lexicon-driven Hebrew and Lashon HaKodesh Nikud (Vocalization) Engine.
//!
//! Zero-AI, 100% offline, deterministic vocalization combining:
//! 1. Embedded frequency-ranked Tanakh + Lashon HaKodesh + Modern Hebrew lexicon (~40,400+ entries)
//! 2. Curated Rabbinic/Halachic/Ktiv-Male supplementary lexicon
//! 3. Ktiv Male -> Ktiv Chaser projection preserving every original consonant (`ו`, `י`, etc.)
//! 4. Composable prefix (`מש"ה וכל"ב` + `ד'`) + suffix + feminine `-ה` -> `-וֹת`/`-ַת` analyzer
//! 5. Deterministic context disambiguation & syllabic phonological fallback

use super::grammar;
use super::lexicon_extra::{ARAMAIC_LEXICON, MODERN_HEBREW_LEXICON};
use crate::normalizer::canonicalize_hebrew;
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};
use std::sync::OnceLock;

const LEXICON_TSV: &str = include_str!("../../data/nikud_lexicon.tsv");
const QAMATS_QATAN_TSV: &str = include_str!("../../data/qamats_qatan.tsv");

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub enum NikudMode {
    #[default]
    LashonHaKodesh,
    ModernHebrew,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub enum ShevaNaMode {
    /// Canonical standard `U+05B0` paired with OpenType `ss06` offsets (safe across system fonts).
    #[default]
    Ss06,
    /// Reserved non-standard codepoint (`U+05C8`) outside the Unicode Hebrew block (`..=U+05C7`);
    /// IvriType-specific convention that does not render properly in standard system fonts.
    Unicode05c8,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NikudOptions {
    #[serde(default = "default_true")]
    pub only_unvocalized: bool,
    #[serde(default)]
    pub mode: NikudMode,
    #[serde(default = "default_true")]
    pub preserve_acronyms: bool,
    /// Emit qamats qatan (`U+05C7`) instead of a plain qamats where the word calls for it.
    #[serde(default = "default_true")]
    pub qamats_qatan: bool,
    /// Detect classical sheva na positions (returned as offsets for `ss06` or encoded as `U+05C8`).
    #[serde(default)]
    pub mark_sheva_na: bool,
    /// Representation used when `mark_sheva_na` is enabled (`ss06` preserves standard `U+05B0`).
    #[serde(default)]
    pub sheva_na_mode: ShevaNaMode,
    /// User-defined override lexicon: bare word -> vocalized form (empty string skips vocalization).
    #[serde(default)]
    pub exceptions: HashMap<String, String>,
}

fn default_true() -> bool {
    true
}

impl Default for NikudOptions {
    fn default() -> Self {
        Self {
            only_unvocalized: true,
            mode: NikudMode::LashonHaKodesh,
            preserve_acronyms: true,
            qamats_qatan: true,
            mark_sheva_na: false,
            sheva_na_mode: ShevaNaMode::Ss06,
            exceptions: HashMap::new(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VocalizedToken {
    pub original: String,
    pub vocalized: String,
    pub is_hebrew_word: bool,
    pub is_ambiguous: bool,
    pub candidates: Vec<String>,
    #[serde(default)]
    pub is_acronym: bool,
    #[serde(default)]
    pub confidence: f32,
    #[serde(default)]
    pub clause_index: usize,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub reason: Option<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub sheva_na_offsets: Vec<usize>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VocalizeResult {
    pub text: String,
    pub tokens: Vec<VocalizedToken>,
    pub words_vocalized: usize,
    pub ambiguous_words: usize,
    #[serde(default)]
    pub acronyms_preserved: usize,
    #[serde(default)]
    pub clauses_count: usize,
}

type LexiconMap = HashMap<String, Vec<(String, u32)>>;

static LEXICON: OnceLock<LexiconMap> = OnceLock::new();

/// Stem key (qamats qatan folded to qamats, dagesh dropped) -> index of the qamats qatan cluster.
type QatanForms = HashMap<String, usize>;

static QATAN_FORMS: OnceLock<QatanForms> = OnceLock::new();

/// Everyday and rabbinic words that the Tanakh-derived lexicon gets wrong or lacks.
const COMMON_WORDS: &[(&str, &[(&str, u32)])] = &[
    ("אבא", &[("אַבָּא", 90_000)]),
    ("אמא", &[("אִמָּא", 90_000)]),
    ("סבא", &[("סַבָּא", 90_000)]),
    ("סבתא", &[("סַבְתָּא", 90_000)]),
    ("תינוק", &[("תִּינוֹק", 90_000)]),
    ("חבר", &[("חָבֵר", 90_000)]),
    ("מורה", &[("מוֹרֶה", 90_000)]),
    ("תלמיד", &[("תַּלְמִיד", 90_000)]),
    ("לחם", &[("לֶחֶם", 90_000)]),
    ("חלה", &[("חַלָּה", 90_000)]),
    ("חלות", &[("חַלּוֹת", 90_000)]),
    ("שלחן", &[("שֻׁלְחָן", 90_000)]),
    ("כסא", &[("כִּסֵּא", 90_000)]),
    ("חלון", &[("חַלּוֹן", 90_000)]),
    ("דלת", &[("דֶּלֶת", 90_000)]),
    ("חנות", &[("חֲנוּת", 90_000)]),
    ("חצר", &[("חָצֵר", 90_000)]),
    ("רחוב", &[("רְחוֹב", 90_000)]),
    ("מדף", &[("מַדָּף", 90_000)]),
    ("מחברת", &[("מַחְבֶּרֶת", 90_000)]),
    ("גשם", &[("גֶּשֶׁם", 90_000)]),
    ("שמש", &[("שֶׁמֶשׁ", 90_000)]),
    ("קלף", &[("קְלָף", 90_000)]),
    ("מזוזה", &[("מְזוּזָה", 90_000)]),
    ("תפלין", &[("תְּפִלִּין", 90_000)]),
    ("טלית", &[("טַלִּית", 90_000)]),
    ("נרות", &[("נֵרוֹת", 90_000)]),
    ("שקיעה", &[("שְׁקִיעָה", 90_000)]),
    ("זריחה", &[("זְרִיחָה", 90_000)]),
    ("כבוד", &[("כָּבוֹד", 90_000)]),
    ("שאלה", &[("שְׁאֵלָה", 90_000)]),
    ("תשובה", &[("תְּשׁוּבָה", 90_000)]),
    ("מעשה", &[("מַעֲשֶׂה", 90_000)]),
    ("מדרש", &[("מִדְרָשׁ", 90_000)]),
    ("בחור", &[("בַּחוּר", 90_000)]),
    ("אשה", &[("אִשָּׁה", 90_000)]),
    ("טרי", &[("טָרִי", 90_000)]),
    ("חזק", &[("חָזָק", 90_000)]),
    ("חלש", &[("חַלָּשׁ", 90_000)]),
    ("ישן", &[("יָשָׁן", 90_000)]),
    ("חדש", &[("חָדָשׁ", 90_000), ("חֹדֶשׁ", 80_000)]),
    ("יפה", &[("יָפֶה", 90_000)]),
    ("קשה", &[("קָשָׁה", 90_000)]),
    ("גדול", &[("גָּדוֹל", 90_000)]),
    ("קטן", &[("קָטָן", 90_000)]),
    ("קנה", &[("קָנָה", 90_000)]),
    ("חזר", &[("חָזַר", 90_000)]),
    ("דרש", &[("דָּרַשׁ", 90_000)]),
    ("טרח", &[("טָרַח", 90_000)]),
    ("למד", &[("לָמַד", 90_000), ("לִמֵּד", 90_000)]),
    ("כתב", &[("כָּתַב", 90_000)]),
    ("קרא", &[("קָרָא", 90_000)]),
    ("אכל", &[("אָכַל", 90_000), ("אֹכֶל", 75_000), ("אֹכֵל", 45_000)]),
    ("שתה", &[("שָׁתָה", 90_000)]),
    ("הלך", &[("הָלַךְ", 90_000)]),
    ("ירד", &[("יָרַד", 90_000)]),
    ("עלה", &[("עָלָה", 90_000)]),
    ("ישב", &[("יָשַׁב", 90_000)]),
    ("עמד", &[("עָמַד", 90_000)]),
    ("נתן", &[("נָתַן", 90_000)]),
    ("לקח", &[("לָקַח", 90_000)]),
    ("שאל", &[("שָׁאַל", 90_000)]),
    ("ענה", &[("עָנָה", 90_000)]),
    ("אמר", &[("אָמַר", 90_000)]),
    ("ראה", &[("רָאָה", 90_000)]),
    ("עשה", &[("עָשָׂה", 90_000)]),
    ("בנה", &[("בָּנָה", 90_000)]),
    ("פתח", &[("פָּתַח", 90_000)]),
    ("סגר", &[("סָגַר", 90_000)]),
    ("מצא", &[("מָצָא", 90_000)]),
    ("ספר", &[("סִפֵּר", 90_000)]),
    ("שאלתי", &[("שָׁאַלְתִּי", 90_000)]),
    ("מצאנו", &[("מָצָאנוּ", 90_000)]),
    ("הדליקה", &[("הִדְלִיקָה", 90_000)]),
    ("הדליק", &[("הִדְלִיק", 90_000)]),
    ("הסביר", &[("הִסְבִּיר", 90_000)]),
    ("התחיל", &[("הִתְחִיל", 90_000)]),
    ("שחקו", &[("שִׂחֲקוּ", 90_000)]),
    ("אפתה", &[("אָפְתָה", 90_000)]),
];

/// High-frequency Lashon HaKodesh, Rabbinic, Halachic, and Ktiv Male forms
/// supplementing the embedded Biblical/Torah TSV lexicon.
const SUPPLEMENTAL_LEXICON: &[(&str, &[(&str, u32)])] = &[
    ("בנין", &[("בִּנְיָן", 30_000)]),
    ("בניין", &[("בִּנְיָין", 30_000)]),
    ("סוף", &[("סוֹף", 25_000)]),
    ("דעת", &[("דַּעַת", 25_000)]),
    ("ציור", &[("צִיּוּר", 20_000)]),
    ("קיום", &[("קִיּוּם", 20_000)]),
    ("דיון", &[("דִּיּוּן", 20_000)]),
    ("פיוט", &[("פִּיּוּט", 20_000)]),
    ("סיום", &[("סִיּוּם", 20_000)]),
    ("פירוש", &[("פֵּירוּשׁ", 20_000)]),
    ("פרוש", &[("פֵּרוּשׁ", 20_000)]),
    ("כון", &[("כִּוֵּן", 20_000), ("כַּוֵּן", 10_000)]),
    ("כוון", &[("כִּוֵּון", 20_000), ("כַּוֵּון", 10_000)]),
    ("כיוון", &[("כִּיווּן", 20_000)]),
    ("זווית", &[("זָווִית", 20_000)]),
    ("זוית", &[("זָוִית", 20_000)]),
    ("מיוחד", &[("מְיוּחָד", 20_000)]),
    ("מיוחדת", &[("מְיוּחֶדֶת", 20_000)]),
    ("מדויק", &[("מְדוּיָּק", 20_000)]),
    ("מדויקת", &[("מְדוּיֶּקֶת", 20_000)]),
    ("אחריות", &[("אַחְרָיוּת", 20_000)]),
    ("מציאות", &[("מְצִיאוּת", 20_000)]),
    ("זכות", &[("זְכוּת", 20_000)]),
    ("זכויות", &[("זְכוּיּוֹת", 20_000)]),
    ("ציבור", &[("צִיבּוּר", 20_000)]),
    ("צבור", &[("צִבּוּר", 20_000)]),
    ("יחוד", &[("יִחוּד", 20_000)]),
    ("ייחוד", &[("יִיחוּד", 20_000)]),
    ("חיות", &[("חַיּוּת", 15_000), ("חַיּוֹת", 12_000)]),
    ("יוחאי", &[("יוֹחַאי", 20_000)]),
    ("דוקא", &[("דַּוְקָא", 20_000)]),
    ("דווקא", &[("דַּוְוקָא", 20_000)]),
    ("קבלה", &[("קַבָּלָה", 20_000)]),
    ("חסידות", &[("חֲסִידוּת", 20_000)]),
    ("מפרשים", &[("מְפָרְשִׁים", 20_000)]),
    ("ראשונים", &[("רִאשׁוֹנִים", 20_000)]),
    ("אחרונים", &[("אַחֲרוֹנִים", 20_000)]),
    ("פוסקים", &[("פּוֹסְקִים", 20_000)]),
    ("תוספות", &[("תּוֹסָפוֹת", 20_000)]),
    ("ישיבה", &[("יְשִׁיבָה", 20_000)]),
    ("סוגיא", &[("סוּגְיָא", 20_000)]),
    ("סוגיה", &[("סוּגְיָה", 20_000)]),
    ("קושיא", &[("קוּשְׁיָא", 20_000)]),
    ("קשיא", &[("קֻשְׁיָא", 20_000)]),
    ("תירוץ", &[("תֵּירוּץ", 20_000)]),
    ("תרוץ", &[("תֵּרוּץ", 20_000)]),
    ("אפילו", &[("אֲפִילּוּ", 20_000)]),
    ("אפלו", &[("אֲפִלּוּ", 20_000)]),
    ("ודאי", &[("וַדַּאי", 20_000)]),
    ("כיצד", &[("כֵּיצַד", 20_000)]),
    ("מדוע", &[("מַדּוּעַ", 20_000)]),
    ("אילו", &[("אִילּוּ", 20_000), ("אֵילּוּ", 10_000)]),
    ("אלו", &[("אֵלּוּ", 20_000)]),
    ("איזה", &[("אֵיזֶה", 20_000)]),
    ("איזו", &[("אֵיזוֹ", 20_000)]),
    ("עכשיו", &[("עַכְשָׁיו", 20_000)]),
    ("עכשו", &[("עַכְשָׁו", 20_000)]),
    ("עדיין", &[("עֲדַייִן", 20_000)]),
    ("עדין", &[("עֲדַיִן", 20_000), ("עָדִין", 8_000)]),
    ("תמיד", &[("תָּמִיד", 20_000)]),
    ("שלימות", &[("שְׁלֵימוּת", 20_000)]),
    ("שלמות", &[("שְׁלֵמוּת", 20_000)]),
    ("תפילה", &[("תְּפִילָּה", 20_000)]),
    ("תפילות", &[("תְּפִילּוֹת", 20_000)]),
    ("סגולה", &[("סְגוּלָּה", 20_000)]),
    ("סגלה", &[("סְגֻלָּה", 20_000)]),
    ("איגרת", &[("אִיגֶּרֶת", 20_000)]),
    ("מחלוקת", &[("מַחְלוֹקֶת", 20_000)]),
    ("מחלקת", &[("מַחְלֹקֶת", 20_000)]),
    ("ידיעה", &[("יְדִיעָה", 20_000)]),
    ("השגה", &[("הַשָּׂגָה", 20_000)]),
    ("הכנעה", &[("הַכְנָעָה", 20_000)]),
    ("הבדלה", &[("הַבְדָּלָה", 20_000)]),
    ("המתקה", &[("הַמְתָּקָה", 20_000)]),
    ("גאולה", &[("גְּאוּלָּה", 20_000)]),
    ("שכינה", &[("שְׁכִינָה", 20_000)]),
    ("קדושה", &[("קְדוּשָּׁה", 20_000)]),
    ("קדשה", &[("קְדֻשָּׁה", 20_000)]),
    ("טהרה", &[("טָהֳרָה", 20_000)]),
    ("טהורה", &[("טְהוֹרָה", 20_000)]),
    ("תפארת", &[("תִּפְאֶרֶת", 20_000)]),
    ("גבורה", &[("גְּבוּרָה", 20_000)]),
    ("מוחין", &[("מוֹחִין", 20_000)]),
    ("סידור", &[("סִידּוּר", 20_000)]),
    ("מחזור", &[("מַחְזוֹר", 20_000)]),
    ("הגדה", &[("הַגָּדָה", 20_000)]),
    ("קידוש", &[("קִידּוּשׁ", 20_000)]),
    ("מוצאי", &[("מוֹצָאֵי", 20_000)]),
    ("פרשה", &[("פָּרָשָׁה", 20_000)]),
    ("הפטרה", &[("הַפְטָרָה", 20_000)]),
    ("פסוק", &[("פָּסוּק", 20_000)]),
    ("פסוקים", &[("פְּסוּקִים", 20_000)]),
    ("מאמר", &[("מַאֲמָר", 20_000)]),
    ("מאמרים", &[("מַאֲמָרִים", 20_000)]),
    ("מסכת", &[("מַסֶּכֶת", 20_000)]),
    ("פרק", &[("פֶּרֶק", 20_000)]),
    ("פרקים", &[("פְּרָקִים", 20_000)]),
    ("איסור", &[("אִיסּוּר", 20_000)]),
    ("אסור", &[("אָסוּר", 18_000), ("אִסּוּר", 15_000)]),
    ("היתר", &[("הֶיתֵּר", 20_000)]),
    ("התר", &[("הֶתֵּר", 20_000)]),
    ("חובה", &[("חוֹבָה", 20_000)]),
    ("פטור", &[("פָּטוּר", 20_000)]),
    ("כשר", &[("כָּשֵׁר", 20_000)]),
    ("פסול", &[("פָּסוּל", 20_000)]),
    ("חיוב", &[("חִיּוּב", 20_000)]),
    ("ברור", &[("בָּרוּר", 20_000)]),
    ("פירוט", &[("פֵּירוּט", 20_000)]),
    ("ביטול", &[("בִּיטּוּל", 20_000)]),
    ("סיפור", &[("סִיפּוּר", 20_000)]),
    ("שיפור", &[("שִׁיפּוּר", 20_000)]),
    ("איכות", &[("אֵיכוּת", 20_000)]),
    ("כמות", &[("כַּמּוּת", 20_000)]),
    ("מהות", &[("מַהוּת", 20_000)]),
    ("זהות", &[("זֶהוּת", 20_000)]),
    ("אחדות", &[("אַחְדוּת", 20_000)]),
    ("יחידות", &[("יְחִידוּת", 20_000)]),
    ("דבקות", &[("דְּבֵקוּת", 20_000)]),
    ("התבודדות", &[("הִתְבּוֹדְדוּת", 20_000)]),
    ("פנימיות", &[("פְּנִימִיּוּת", 20_000)]),
    ("חיצוניות", &[("חִיצוֹנִיּוּת", 20_000)]),
    ("רוחניות", &[("רוּחָנִיּוּת", 20_000)]),
    ("גשמיות", &[("גַּשְׁמִיּוּת", 20_000)]),
    ("נצחיות", &[("נִצְחִיּוּת", 20_000)]),
    ("צדיק", &[("צַדִּיק", 20_000)]),
    ("בינוני", &[("בֵּינוֹנִי", 20_000)]),
    ("מדרגה", &[("מַדְרֵגָה", 20_000)]),
    ("לכאורה", &[("לִכְאוֹרָה", 20_000)]),
    ("אדרבה", &[("אַדְּרַבָּה", 20_000)]),
    ("משמע", &[("מַשְׁמַע", 20_000)]),
    ("קא", &[("קָא", 20_000)]),
    ("הכי", &[("הָכִי", 20_000)]),
    ("תניא", &[("תַּנְיָא", 20_000)]),
    ("אומר", &[("אוֹמֵר", 25_000)]),
    ("בזכות", &[("בִּזְכוּת", 20_000)]),
    ("בעזרת", &[("בְּעֶזְרַת", 20_000)]),
    ("בסיעתא", &[("בְּסִיַּעְתָּא", 20_000)]),
    ("דשמיא", &[("דִּשְׁמַיָּא", 20_000)]),
    ("לפי", &[("לְפִי", 25_000)]),
    ("מפני", &[("מִפְּנֵי", 25_000)]),
    ("בגלל", &[("בִּגְלַל", 20_000)]),
    ("כדי", &[("כְּדֵי", 25_000)]),
    ("שלא", &[("שֶׁלֹּא", 25_000)]),
    ("שום", &[("שׁוּם", 20_000)]),
    ("כלום", &[("כְּלוּם", 20_000)]),
    ("היום", &[("הַיּוֹם", 25_000)]),
    ("זמן", &[("זְמַן", 25_000)]),
    ("מקום", &[("מָקוֹם", 25_000)]),
    ("עולם", &[("עוֹלָם", 25_000)]),
    ("בית", &[("בֵּית", 20_000), ("בַּיִת", 15_000)]),
    (
        "בבית",
        &[("בְּבֵית", 20_000), ("בַּבַּיִת", 18_000), ("בְּבַיִת", 12_000)],
    ),
    (
        "לבית",
        &[("לְבֵית", 20_000), ("לַבַּיִת", 18_000), ("לְבַיִת", 12_000)],
    ),
    ("מבית", &[("מִבֵּית", 20_000), ("מִבַּיִת", 18_000)]),
    ("ובית", &[("וּבֵית", 20_000), ("וּבַיִת", 18_000)]),
    ("המדרש", &[("הַמִּדְרָשׁ", 25_000)]),
    ("כנסת", &[("כְּנֶסֶת", 25_000)]),
    ("הכנסת", &[("הַכְּנֶסֶת", 25_000)]),
    ("הדין", &[("הַדִּין", 25_000)]),
    ("הקודש", &[("הַקּוֹדֶשׁ", 25_000)]),
    ("הקדש", &[("הַקֹּדֶשׁ", 25_000)]),
    ("לוחות", &[("לוּחוֹת", 25_000)]),
    ("הלוחות", &[("הַלּוּחוֹת", 25_000)]),
    ("העולמים", &[("הָעוֹלָמִים", 25_000)]),
    ("ספרי", &[("סִפְרֵי", 25_000), ("סֹפְרֵי", 12_000)]),
    ("ספרים", &[("סְפָרִים", 25_000), ("סֹפְרִים", 10_000)]),
    ("סופרים", &[("סוֹפְרִים", 25_000)]),
    ("הספרים", &[("הַסְּפָרִים", 25_000)]),
    (
        "לספר",
        &[("לְסַפֵּר", 18_000), ("לְסֵפֶר", 15_000), ("לִסְפֹּר", 10_000)],
    ),
    ("סדר", &[("סֵדֶר", 25_000), ("סִדֵּר", 10_000)]),
    ("למד", &[("לָמַד", 20_000), ("לָמֹד", 8_000), ("לִמֵּד", 8_000)]),
    (
        "בשבת",
        &[("בַּשַּׁבָּת", 20_000), ("בְּשַׁבַּת", 15_000), ("בְּשֶׁבֶת", 10_000)],
    ),
    (
        "לשבת",
        &[("לָשֶׁבֶת", 20_000), ("לַשַּׁבָּת", 15_000), ("לְשַׁבַּת", 12_000)],
    ),
];

fn qatan_key(clusters: &[(char, String)]) -> String {
    let mut key = String::new();
    for (base, marks) in clusters {
        key.push(*base);
        for ch in marks.chars() {
            match ch {
                '\u{05BC}' => {}
                '\u{05C7}' => key.push('\u{05B8}'),
                _ => key.push(ch),
            }
        }
    }
    key
}

fn qatan_forms() -> &'static QatanForms {
    QATAN_FORMS.get_or_init(|| {
        let mut map: QatanForms = HashMap::new();
        for line in QAMATS_QATAN_TSV.lines() {
            let line = line.trim();
            if line.is_empty() || line.starts_with('#') {
                continue;
            }
            let clusters = split_clusters(&canonicalize_hebrew(line));
            if let Some(idx) = clusters.iter().position(|(_, m)| m.contains('\u{05C7}')) {
                map.insert(qatan_key(&clusters), idx);
            }
        }
        map
    })
}

fn is_prefix_letter(c: char) -> bool {
    matches!(c, 'ו' | 'ה' | 'ב' | 'כ' | 'ל' | 'מ' | 'ש' | 'ד')
}

fn set_qamats_qatan(cluster: &mut (char, String)) {
    if let Some(pos) = cluster.1.find('\u{05B8}') {
        cluster
            .1
            .replace_range(pos..pos + '\u{05B8}'.len_utf8(), "\u{05C7}");
    }
}

/// Marks qamats qatan (`U+05C7`) in a fully vocalized word.
///
/// Two deterministic sources: a qamats directly before a chataf qamats, and the curated stems in
/// `qamats_qatan.tsv` (matched after up to three leading prefix clusters). Homographs where the
/// qamats is gadol (for example `שָׁמְרָה`) are never in the table and stay unchanged.
fn mark_qamats_qatan(voc: &str) -> String {
    let mut clusters = split_clusters(voc);
    if clusters.is_empty() {
        return voc.to_string();
    }
    let mut changed = false;

    let before_chataf: Vec<usize> = clusters
        .windows(2)
        .enumerate()
        .filter(|(_, pair)| pair[0].1.contains('\u{05B8}') && pair[1].1.contains('\u{05B3}'))
        .map(|(i, _)| i)
        .collect();
    for i in before_chataf {
        set_qamats_qatan(&mut clusters[i]);
        changed = true;
    }

    let forms = qatan_forms();
    for skip in 0..clusters.len().min(4) {
        if skip > 0 && !is_prefix_letter(clusters[skip - 1].0) {
            break;
        }
        if let Some(&idx) = forms.get(&qatan_key(&clusters[skip..])) {
            if let Some(target) = clusters.get_mut(skip + idx) {
                set_qamats_qatan(target);
                changed = true;
            }
            break;
        }
    }

    if changed {
        join_clusters(&clusters)
    } else {
        voc.to_string()
    }
}

/// Folds qamats qatan back to a plain qamats (used when the option is off and for comparisons).
fn fold_qamats_qatan(voc: &str) -> String {
    voc.replace('\u{05C7}', "\u{05B8}")
}

fn lexicon() -> &'static LexiconMap {
    LEXICON.get_or_init(|| {
        let mut map: LexiconMap = HashMap::with_capacity(42_500);
        for line in LEXICON_TSV.lines() {
            let Some((cons, rest)) = line.split_once('\t') else {
                continue;
            };
            let mut entries = Vec::new();
            for item in rest.split(',') {
                if let Some((voc, cnt_str)) = item.rsplit_once(':') {
                    let cnt = cnt_str.parse::<u32>().unwrap_or(1);
                    entries.push((mark_qamats_qatan(&canonicalize_hebrew(voc)), cnt));
                }
            }
            if !entries.is_empty() {
                map.insert(cons.to_string(), entries);
            }
        }

        for &(cons, extra_entries) in SUPPLEMENTAL_LEXICON
            .iter()
            .chain(ARAMAIC_LEXICON)
            .chain(MODERN_HEBREW_LEXICON)
            .chain(COMMON_WORDS)
        {
            let list = map.entry(cons.to_string()).or_default();
            for &(voc, weight) in extra_entries {
                let canon = mark_qamats_qatan(&canonicalize_hebrew(voc));
                if extract_consonants(&canon) != cons {
                    continue;
                }
                if let Some(existing) = list.iter_mut().find(|(v, _)| *v == canon) {
                    if weight > existing.1 {
                        existing.1 = weight;
                    }
                } else {
                    list.push((canon, weight));
                }
            }
            list.sort_by(|a, b| b.1.cmp(&a.1).then_with(|| a.0.cmp(&b.0)));
        }

        map
    })
}

/// Returns true if `c` is a Hebrew base consonant (Alef..Tav).
#[inline]
pub fn is_hebrew_letter(c: char) -> bool {
    ('\u{05D0}'..='\u{05EA}').contains(&c)
}

/// Returns true if `c` is a Hebrew combining mark (Niqqud, Dagesh, Shin/Sin dot, Meteg, Ta'amim).
#[inline]
pub fn is_hebrew_mark(c: char) -> bool {
    let u = c as u32;
    (0x0591..=0x05C9).contains(&u) && u != 0x05BE && u != 0x05C0 && u != 0x05C3 && u != 0x05C6
}

/// Returns true if `c` is a Hebrew niqqud vowel or shva mark (excluding dagesh/ta'amim).
#[inline]
fn is_vowel_or_shva(c: char) -> bool {
    let u = c as u32;
    (0x05B0..=0x05BB).contains(&u) || u == 0x05C7 || u == 0x05C8
}

/// Returns true if `word` already contains at least one niqqud vowel or dagesh mark.
pub fn has_nikud(word: &str) -> bool {
    word.chars().any(|c| {
        let u = c as u32;
        (0x05B0..=0x05BC).contains(&u) || matches!(u, 0x05C7..=0x05C9)
    })
}

/// Strips all Hebrew niqqud, dagesh, shin/sin dots, meteg, and cantillation marks from `input`.
pub fn strip_nikud(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    for c in input.chars() {
        if !is_hebrew_mark(c) {
            out.push(c);
        }
    }
    out
}

/// Extracts only Hebrew base consonants from a token.
fn extract_consonants(word: &str) -> String {
    word.chars().filter(|&c| is_hebrew_letter(c)).collect()
}

/// Splits a vocalized Hebrew word into `(base_letter, marks)` clusters.
fn split_clusters(vocalized: &str) -> Vec<(char, String)> {
    let mut clusters: Vec<(char, String)> = Vec::new();
    for ch in vocalized.chars() {
        if is_hebrew_letter(ch) {
            clusters.push((ch, String::new()));
        } else if is_hebrew_mark(ch) {
            if let Some(last) = clusters.last_mut() {
                last.1.push(ch);
            }
        }
    }
    clusters
}

fn join_clusters(clusters: &[(char, String)]) -> String {
    let mut out = String::new();
    for (ch, marks) in clusters {
        out.push(*ch);
        out.push_str(marks);
    }
    canonicalize_hebrew(&out)
}

fn is_guttural(c: char) -> bool {
    matches!(c, 'א' | 'ה' | 'ח' | 'ע' | 'ר')
}

fn is_begadkefat(c: char) -> bool {
    matches!(c, 'ב' | 'ג' | 'ד' | 'כ' | 'פ' | 'ת')
}

fn is_bumaf(c: char) -> bool {
    matches!(c, 'ב' | 'ו' | 'מ' | 'פ')
}

fn first_vowel(marks: &str) -> Option<char> {
    marks.chars().find(|&c| is_vowel_or_shva(c))
}

fn has_non_mater_vowel(marks: &str) -> bool {
    marks.chars().any(is_vowel_or_shva)
}

fn is_yod_mater_vowel(v: Option<char>) -> bool {
    matches!(v, Some('\u{05B4}') | Some('\u{05B5}') | Some('\u{05B6}'))
}

fn is_ayim_preceding_vowel(v: Option<char>) -> bool {
    matches!(v, Some('\u{05B7}' | '\u{05B8}' | '\u{05B5}' | '\u{05B6}'))
}

fn is_cholem_or_chataf_qamats(c: char) -> bool {
    matches!(c, '\u{05B9}' | '\u{05BA}' | '\u{05B3}')
}

fn add_dagesh(marks: &mut String) {
    if !marks.contains('\u{05BC}') {
        marks.push('\u{05BC}');
    }
}

fn remove_dagesh(marks: &mut String) {
    marks.retain(|c| c != '\u{05BC}');
}

fn remove_shva(marks: &mut String) {
    marks.retain(|c| c != '\u{05B0}');
}

/// Applies authentic Hebrew phonological rules to attach a prefix (`ו, ה, ב, כ, ל, מ, ש, ד`)
/// onto an already-vocalized stem.
fn attach_prefix(prefix: char, stem_vocalized: &str, is_outermost: bool) -> String {
    let mut clusters = split_clusters(stem_vocalized);
    if clusters.is_empty() {
        return stem_vocalized.to_string();
    }

    let first_c = clusters[0].0;
    let first_v = first_vowel(&clusters[0].1);

    let prefix_marks = match prefix {
        'ה' => {
            if matches!(first_c, 'א' | 'ר' | 'ע') && first_v != Some('\u{05B8}') {
                "\u{05B8}".to_string()
            } else if matches!(first_c, 'ח' | 'ה' | 'ע') && first_v == Some('\u{05B8}') {
                "\u{05B6}".to_string()
            } else if matches!(first_c, 'ח' | 'ה') {
                "\u{05B7}".to_string()
            } else {
                add_dagesh(&mut clusters[0].1);
                "\u{05B7}".to_string()
            }
        }
        'מ' => {
            if first_c == 'י' && first_v == Some('\u{05B0}') {
                remove_shva(&mut clusters[0].1);
                "\u{05B4}".to_string()
            } else if is_guttural(first_c) {
                "\u{05B5}".to_string()
            } else {
                add_dagesh(&mut clusters[0].1);
                "\u{05B4}".to_string()
            }
        }
        'ש' => {
            if !is_guttural(first_c) {
                add_dagesh(&mut clusters[0].1);
            }
            "\u{05C1}\u{05B6}".to_string()
        }
        'ב' | 'כ' | 'ל' => {
            let mut m = String::new();
            if is_outermost && is_begadkefat(prefix) {
                m.push('\u{05BC}');
            }
            match first_v {
                Some('\u{05B0}') => {
                    if first_c == 'י' {
                        remove_shva(&mut clusters[0].1);
                    }
                    m.push('\u{05B4}');
                }
                Some('\u{05B2}') => m.push('\u{05B7}'),
                Some('\u{05B1}') => m.push('\u{05B6}'),
                Some('\u{05B3}') => m.push('\u{05B8}'),
                _ => m.push('\u{05B0}'),
            }
            m
        }
        'ד' => {
            let mut m = String::new();
            if is_outermost {
                m.push('\u{05BC}');
            }
            if first_v == Some('\u{05B0}') {
                m.push('\u{05B4}');
            } else {
                m.push('\u{05B0}');
            }
            m
        }
        'ו' => {
            if is_bumaf(first_c) || first_v == Some('\u{05B0}') {
                if first_c == 'י' && first_v == Some('\u{05B0}') {
                    remove_shva(&mut clusters[0].1);
                    "\u{05B4}".to_string()
                } else {
                    if is_begadkefat(first_c) && first_v == Some('\u{05B0}') {
                        remove_dagesh(&mut clusters[0].1);
                    }
                    "\u{05BC}".to_string()
                }
            } else if first_v == Some('\u{05B2}') {
                "\u{05B7}".to_string()
            } else if first_v == Some('\u{05B1}') {
                "\u{05B6}".to_string()
            } else if first_v == Some('\u{05B3}') {
                "\u{05B8}".to_string()
            } else {
                "\u{05B0}".to_string()
            }
        }
        _ => String::new(),
    };

    let mut result = Vec::with_capacity(clusters.len() + 1);
    result.push((prefix, prefix_marks));
    result.extend(clusters);
    join_clusters(&result)
}

/// Checks whether `prefixes` is a valid Hebrew prefix chain (`ב`, `וכש`, `ולה`, `שה`, `מה`, `ד`).
fn is_valid_prefix_chain(prefixes: &[char]) -> bool {
    match prefixes {
        [p] => matches!(p, 'ו' | 'ה' | 'ב' | 'כ' | 'ל' | 'מ' | 'ש' | 'ד'),
        [p1, p2] => {
            (*p1 == 'ו' && matches!(p2, 'ה' | 'ב' | 'כ' | 'ל' | 'מ' | 'ש' | 'ד'))
                || (*p1 == 'ש' && matches!(p2, 'ה' | 'ב' | 'כ' | 'ל' | 'מ'))
                || (*p1 == 'מ' && matches!(p2, 'ה' | 'ש'))
                || (*p1 == 'כ' && matches!(p2, 'ש' | 'ה'))
                || (*p1 == 'ל' && matches!(p2, 'כ' | 'ה'))
                || (*p1 == 'ב' && *p2 == 'ה')
                || (*p1 == 'ד' && matches!(p2, 'ה' | 'ב' | 'כ' | 'ל' | 'מ'))
        }
        [p1, p2, p3] => {
            (*p1 == 'ו' && is_valid_prefix_chain(&[*p2, *p3]))
                || (*p1 == 'כ' && *p2 == 'ש' && *p3 == 'ה')
                || (*p1 == 'מ' && *p2 == 'ש' && *p3 == 'ה')
        }
        _ => false,
    }
}

/// Aligns a Ktiv Chaser vocalized lexicon entry onto `orig_cons`, preserving EVERY
/// original base letter (`ו`, `י`, etc.). Returns `None` if an extra `ו`/`י` is
/// phonologically incompatible with the vowels of `chaser_voc`.
fn project_chaser_to_original(orig_cons: &str, chaser_voc: &str) -> Option<String> {
    let orig_chars: Vec<char> = orig_cons.chars().collect();
    let chaser_clusters = split_clusters(chaser_voc);
    if orig_chars.len() == chaser_clusters.len()
        && orig_chars
            .iter()
            .zip(chaser_clusters.iter())
            .all(|(&oc, (cc, _))| oc == *cc)
    {
        return Some(canonicalize_hebrew(chaser_voc));
    }

    fn align(
        orig: &[char],
        i: usize,
        chaser: &[(char, String)],
        j: usize,
        out: &mut Vec<(char, String)>,
    ) -> bool {
        if i == orig.len() && j == chaser.len() {
            return true;
        }
        if i == orig.len() {
            return false;
        }

        // Option 1: Direct consonant match (or doubled consonantal וו / יי)
        if j < chaser.len() && orig[i] == chaser[j].0 {
            out.push((orig[i], chaser[j].1.clone()));
            if align(orig, i + 1, chaser, j + 1, out) {
                return true;
            }
            out.pop();

            if i + 1 < orig.len()
                && orig[i] == orig[i + 1]
                && matches!(orig[i], 'ו' | 'י')
                && has_non_mater_vowel(&chaser[j].1)
            {
                let marks_j = &chaser[j].1;
                let has_cholem = marks_j.contains('\u{05B9}') || marks_j.contains('\u{05BA}');
                let is_chiriq_yod = orig[i] == 'י' && first_vowel(marks_j) == Some('\u{05B4}');
                let last_v = out.last().and_then(|(_, m)| first_vowel(m));
                let after_ayim = is_ayim_preceding_vowel(last_v);
                if orig[i] == 'ו' && has_cholem {
                    let first_marks = if chaser[j].1.contains('\u{05BC}') {
                        "\u{05BC}".to_string()
                    } else {
                        String::new()
                    };
                    out.push(('ו', first_marks));
                    out.push(('ו', "\u{05B9}".to_string()));
                } else if is_chiriq_yod && after_ayim {
                    out.push(('י', String::new()));
                    out.push(('י', chaser[j].1.clone()));
                } else {
                    out.push((orig[i], chaser[j].1.clone()));
                    out.push((orig[i + 1], String::new()));
                }
                if align(orig, i + 2, chaser, j + 1, out) {
                    return true;
                }
                out.pop();
                out.pop();
            }
        }

        // Option 2: Internal mater lectionis 'ו' or 'י' present in orig, absent in chaser
        if i > 0 && i + 1 < orig.len() && !out.is_empty() {
            let prev_idx = out.len() - 1;
            let prev_marks_orig = out[prev_idx].1.clone();
            let prev_v = first_vowel(&prev_marks_orig);

            if orig[i] == 'ו' {
                match prev_v {
                    Some('\u{05BB}') => {
                        out[prev_idx].1.retain(|c| c != '\u{05BB}');
                        out.push(('ו', "\u{05BC}".to_string()));
                        if align(orig, i + 1, chaser, j, out) {
                            return true;
                        }
                        out.pop();
                        out[prev_idx].1 = prev_marks_orig;
                    }
                    Some('\u{05B9}') | Some('\u{05BA}') | Some('\u{05B3}') => {
                        out[prev_idx].1.retain(|c| !is_cholem_or_chataf_qamats(c));
                        out.push(('ו', "\u{05B9}".to_string()));
                        if align(orig, i + 1, chaser, j, out) {
                            return true;
                        }
                        out.pop();
                        out[prev_idx].1 = prev_marks_orig;
                    }
                    Some('\u{05B8}')
                        if j < chaser.len() && first_vowel(&chaser[j].1) == Some('\u{05B0}') =>
                    {
                        out[prev_idx].1.retain(|c| c != '\u{05B8}');
                        out.push(('ו', "\u{05B9}".to_string()));
                        if align(orig, i + 1, chaser, j, out) {
                            return true;
                        }
                        out.pop();
                        out[prev_idx].1 = prev_marks_orig;
                    }
                    _ => {}
                }
            } else if orig[i] == 'י' && is_yod_mater_vowel(prev_v) {
                out.push(('י', String::new()));
                if align(orig, i + 1, chaser, j, out) {
                    return true;
                }
                out.pop();
            }
        }

        false
    }

    let mut out = Vec::with_capacity(orig_chars.len());
    if align(&orig_chars, 0, &chaser_clusters, 0, &mut out) {
        let joined = join_clusters(&out);
        if extract_consonants(&joined) == orig_cons {
            return Some(joined);
        }
    }
    None
}

fn push_filtered_candidate(
    chars: &[char],
    orig: &str,
    keep: impl Fn(usize, char) -> bool,
    seen: &mut HashSet<String>,
    results: &mut Vec<String>,
) {
    let candidate: String = chars
        .iter()
        .enumerate()
        .filter(|&(i, &c)| keep(i, c))
        .map(|(_, &c)| c)
        .collect();
    if candidate.chars().count() >= 2 && candidate != orig && seen.insert(candidate.clone()) {
        results.push(candidate);
    }
}

/// Generates Ktiv Chaser candidate consonant strings from a Ktiv Male word
/// by selectively dropping internal mater lectionis `ו` and `י` (strictly for lookup).
fn ktiv_male_candidates(cons: &str) -> Vec<String> {
    let chars: Vec<char> = cons.chars().collect();
    if chars.len() < 3 {
        return Vec::new();
    }
    let mut results = Vec::new();
    let mut seen = HashSet::new();

    // 1. Collapse double vav / double yod (וו -> ו, יי -> י)
    let collapsed = {
        let mut s = String::new();
        let mut i = 0;
        while i < chars.len() {
            if i + 1 < chars.len() && chars[i] == chars[i + 1] && matches!(chars[i], 'ו' | 'י') {
                s.push(chars[i]);
                i += 2;
            } else {
                s.push(chars[i]);
                i += 1;
            }
        }
        s
    };
    if collapsed != cons && seen.insert(collapsed.clone()) {
        results.push(collapsed);
    }

    // 2. Drop one internal 'ו' or 'י'
    for idx in 1..chars.len() - 1 {
        if matches!(chars[idx], 'ו' | 'י') {
            push_filtered_candidate(&chars, cons, |i, _| i != idx, &mut seen, &mut results);
        }
    }

    // 3. Drop all internal 'ו', all internal 'י', or both
    let last = chars.len() - 1;
    push_filtered_candidate(
        &chars,
        cons,
        |i, c| i == 0 || i == last || c != 'ו',
        &mut seen,
        &mut results,
    );
    push_filtered_candidate(
        &chars,
        cons,
        |i, c| i == 0 || i == last || c != 'י',
        &mut seen,
        &mut results,
    );
    push_filtered_candidate(
        &chars,
        cons,
        |i, c| i == 0 || i == last || !matches!(c, 'ו' | 'י'),
        &mut seen,
        &mut results,
    );

    results
}

fn lookup_stem(cons: &str) -> Option<Vec<(String, u32)>> {
    let lex = lexicon();
    if let Some(entries) = lex.get(cons) {
        let exact: Vec<(String, u32)> = entries
            .iter()
            .filter(|(voc, _)| extract_consonants(voc) == cons)
            .cloned()
            .collect();
        if !exact.is_empty() {
            return Some(exact);
        }
    }

    let mut best_weight: HashMap<String, u32> = HashMap::new();
    for km in ktiv_male_candidates(cons) {
        let Some(entries) = lex.get(&km) else {
            continue;
        };
        for (chaser_voc, weight) in entries {
            let Some(aligned) = project_chaser_to_original(cons, chaser_voc) else {
                continue;
            };
            best_weight
                .entry(aligned)
                .and_modify(|w| {
                    if *weight > *w {
                        *w = *weight;
                    }
                })
                .or_insert(*weight);
        }
    }
    if best_weight.is_empty() {
        None
    } else {
        let mut projected: Vec<(String, u32)> = best_weight.into_iter().collect();
        projected.sort_by(|a, b| b.1.cmp(&a.1).then_with(|| a.0.cmp(&b.0)));
        Some(projected)
    }
}

fn strip_last_cluster_vowel(stem_voc: &str) -> String {
    let mut clusters = split_clusters(stem_voc);
    if let Some(last) = clusters.last_mut() {
        last.1.retain(|c| !is_vowel_or_shva(c));
    }
    join_clusters(&clusters)
}

fn strip_final_he_and_vowel(stem_voc: &str) -> Option<String> {
    let mut clusters = split_clusters(stem_voc);
    if clusters.last().is_some_and(|(c, _)| *c == 'ה') {
        clusters.pop();
        if let Some(last) = clusters.last_mut() {
            last.1.retain(|c| !is_vowel_or_shva(c));
        }
        return Some(join_clusters(&clusters));
    }
    None
}

/// Looks up a stem directly or via inflectional suffixes (plural, construct, possessive),
/// including feminine `-ה` -> `-וֹת` / `-ַת` forms and Ktiv Male alignment.
fn lookup_with_suffix(cons: &str) -> Option<Vec<(String, u32)>> {
    if let Some(entries) = lookup_stem(cons) {
        return Some(entries);
    }

    const SUFFIXES: &[(&str, &str, usize)] = &[
        ("ותיהם", "וֹתֵיהֶם", 2),
        ("ותיכם", "וֹתֵיכֶם", 2),
        ("ותינו", "וֹתֵינוּ", 2),
        ("ותיו", "וֹתָיו", 2),
        ("ותיה", "וֹתֶיהָ", 2),
        ("יהם", "ֵיהֶם", 2),
        ("יהן", "ֵיהֶן", 2),
        ("יכם", "ֵיכֶם", 2),
        ("יכן", "ֵיכֶן", 2),
        ("ינו", "ֵינוּ", 2),
        ("יים", "\u{05B7}יי\u{05B4}ם", 2),
        ("ים", "ִים", 2),
        ("ות", "וֹת", 2),
        ("ית", "ִית", 2),
        ("נו", "ֵנוּ", 2),
        ("הם", "הֶם", 2),
        ("הן", "הֶן", 2),
        ("כם", "כֶם", 2),
        ("כן", "כֶן", 2),
        ("תי", "תִּי", 3),
    ];

    let mut results: Vec<(String, u32)> = Vec::new();
    let mut seen = HashSet::new();

    for &(suf_cons, suf_voc, min_stem_len) in SUFFIXES {
        let Some(stem) = cons.strip_suffix(suf_cons) else {
            continue;
        };
        if stem.chars().count() < min_stem_len {
            continue;
        }
        let suf_starts_with_mark = suf_voc.chars().next().is_some_and(is_hebrew_mark);

        if suf_cons == "ות" {
            let fem_stem = format!("{stem}ה");
            if let Some(fem_entries) = lookup_stem(&fem_stem) {
                for (stem_voc, weight) in fem_entries.into_iter().take(3) {
                    if let Some(base_stem) = strip_final_he_and_vowel(&stem_voc) {
                        let combined = canonicalize_hebrew(&format!("{base_stem}וֹת"));
                        if extract_consonants(&combined) == cons && seen.insert(combined.clone()) {
                            results.push((combined, weight.max(1)));
                        }
                    }
                }
            }
        }

        if let Some(stem_entries) = lookup_stem(stem) {
            for (stem_voc, weight) in stem_entries.into_iter().take(3) {
                let base_stem = if suf_starts_with_mark {
                    strip_last_cluster_vowel(&stem_voc)
                } else {
                    stem_voc
                };
                let combined = canonicalize_hebrew(&format!("{base_stem}{suf_voc}"));
                if extract_consonants(&combined) == cons && seen.insert(combined.clone()) {
                    results.push((combined, weight.saturating_sub(100).max(1)));
                }
            }
        }

        if !results.is_empty() {
            results.sort_by(|a, b| b.1.cmp(&a.1).then_with(|| a.0.cmp(&b.0)));
            return Some(results);
        }
    }

    // Construct feminine singular `-ת` from `-ה` noun (e.g. תורת -> תורה -> תּוֹרַת)
    if let Some(stem) = cons.strip_suffix('ת').filter(|s| s.chars().count() >= 2) {
        let fem_stem = format!("{stem}ה");
        if let Some(fem_entries) = lookup_stem(&fem_stem) {
            for (stem_voc, weight) in fem_entries.into_iter().take(3) {
                if let Some(base_stem) = strip_final_he_and_vowel(&stem_voc) {
                    let combined = canonicalize_hebrew(&format!("{base_stem}\u{05B7}ת"));
                    if extract_consonants(&combined) == cons && seen.insert(combined.clone()) {
                        results.push((combined, weight.saturating_sub(200).max(1)));
                    }
                }
            }
            if !results.is_empty() {
                results.sort_by(|a, b| b.1.cmp(&a.1).then_with(|| a.0.cmp(&b.0)));
                return Some(results);
            }
        }
    }

    None
}

/// Rule-based syllabic vocalization fallback for unknown Hebrew words.
fn rule_based_fallback(cons: &str) -> String {
    let chars: Vec<char> = cons.chars().collect();
    if chars.is_empty() {
        return String::new();
    }
    if chars.len() == 1 {
        let c = chars[0];
        return if is_begadkefat(c) {
            format!("{c}\u{05BC}\u{05B0}")
        } else {
            c.to_string()
        };
    }

    // Common 4-letter CiCuC pattern (e.g. ציור, קיום, דיון, פיוט, סיום)
    if chars.len() == 4
        && chars[1] == 'י'
        && chars[2] == 'ו'
        && !matches!(chars[0], 'י' | 'ו')
        && !matches!(chars[3], 'ה' | 'ו' | 'י')
    {
        let mut c0_marks = String::new();
        if is_begadkefat(chars[0]) {
            c0_marks.push('\u{05BC}');
        }
        if chars[0] == 'ש' {
            c0_marks.push('\u{05C1}');
        }
        c0_marks.push('\u{05B4}');
        let c3_marks = if chars[3] == 'ך' {
            "\u{05B0}".to_string()
        } else if matches!(chars[3], 'ח' | 'ע') {
            "\u{05B7}".to_string()
        } else {
            String::new()
        };
        return join_clusters(&[
            (chars[0], c0_marks),
            ('י', String::new()),
            ('ו', "\u{05BC}".to_string()),
            (chars[3], c3_marks),
        ]);
    }

    let mut clusters: Vec<(char, String)> = Vec::with_capacity(chars.len());
    let mut i = 0;

    // 5-letter nominal/verbal patterns (משקלים) for unknown words:
    // - תַּקְטִיל (e.g. תַּלְמִיד, תַּפְקִיד, תַּרְגִּיל)
    // - הַקְטָלָה (e.g. הַדְרָכָה, הַקְרָאָה, הַצְלָחָה)
    // - תְּקוּלָה (e.g. תְּקוּפָה, תְּנוּעָה, תְּבוּנָה)
    // - קְטִילָה (e.g. שְׁמִירָה, פְּגִישָׁה, כְּתִיבָה)
    if chars.len() == 5
        && !matches!(chars[1], 'א' | 'ה' | 'ח' | 'ע' | 'ר' | 'ו' | 'י')
        && !matches!(chars[2], 'ו' | 'י')
    {
        if chars[0] == 'ת' && chars[3] == 'י' && !matches!(chars[4], 'ה' | 'ו' | 'י') {
            let mut c2_marks = String::new();
            if is_begadkefat(chars[2]) {
                c2_marks.push('\u{05BC}');
            }
            if chars[2] == 'ש' {
                c2_marks.push('\u{05C1}');
            }
            c2_marks.push('\u{05B4}');
            let c4_marks = if chars[4] == 'ך' {
                "\u{05B0}".to_string()
            } else if matches!(chars[4], 'ח' | 'ע') {
                "\u{05B7}".to_string()
            } else {
                String::new()
            };
            return join_clusters(&[
                ('ת', "\u{05BC}\u{05B7}".to_string()),
                (chars[1], "\u{05B0}".to_string()),
                (chars[2], c2_marks),
                ('י', String::new()),
                (chars[4], c4_marks),
            ]);
        }
        if chars[0] == 'ה' && chars[4] == 'ה' && !matches!(chars[3], 'ו' | 'י') {
            let mut c2_marks = String::new();
            if is_begadkefat(chars[2]) {
                c2_marks.push('\u{05BC}');
            }
            if chars[2] == 'ש' {
                c2_marks.push('\u{05C1}');
            }
            c2_marks.push('\u{05B8}');
            let c3_marks = if chars[3] == 'ש' {
                "\u{05C1}\u{05B8}".to_string()
            } else {
                "\u{05B8}".to_string()
            };
            return join_clusters(&[
                ('ה', "\u{05B7}".to_string()),
                (chars[1], "\u{05B0}".to_string()),
                (chars[2], c2_marks),
                (chars[3], c3_marks),
                ('ה', String::new()),
            ]);
        }
        if chars[0] == 'ת' && chars[2] == 'ו' && chars[4] == 'ה' {
            let mut c1_marks = String::new();
            if is_begadkefat(chars[1]) {
                c1_marks.push('\u{05BC}');
            }
            if chars[1] == 'ש' {
                c1_marks.push('\u{05C1}');
            }
            let c3_marks = if chars[3] == 'ש' {
                "\u{05C1}\u{05B8}".to_string()
            } else {
                "\u{05B8}".to_string()
            };
            return join_clusters(&[
                ('ת', "\u{05BC}\u{05B0}".to_string()),
                (chars[1], c1_marks),
                ('ו', "\u{05BC}".to_string()),
                (chars[3], c3_marks),
                ('ה', String::new()),
            ]);
        }
        if chars[2] == 'י' && chars[4] == 'ה' && !matches!(chars[0], 'ו' | 'י') {
            let mut c0_marks = String::new();
            if is_begadkefat(chars[0]) {
                c0_marks.push('\u{05BC}');
            }
            if chars[0] == 'ש' {
                c0_marks.push('\u{05C1}');
            }
            c0_marks.push(if is_guttural(chars[0]) {
                '\u{05B2}'
            } else {
                '\u{05B0}'
            });
            let c1_marks = if chars[1] == 'ש' {
                "\u{05C1}\u{05B4}".to_string()
            } else {
                "\u{05B4}".to_string()
            };
            let c3_marks = if chars[3] == 'ש' {
                "\u{05C1}\u{05B8}".to_string()
            } else {
                "\u{05B8}".to_string()
            };
            return join_clusters(&[
                (chars[0], c0_marks),
                (chars[1], c1_marks),
                ('י', String::new()),
                (chars[3], c3_marks),
                ('ה', String::new()),
            ]);
        }
    }

    // Hitpael prefix הת... / מת... on 5+ letter words (הִתְ... / מִתְ...)
    if chars.len() >= 5 && matches!(chars[0], 'ה' | 'מ') && chars[1] == 'ת' && chars[2] != 'ו' {
        clusters.push((chars[0], "\u{05B4}".to_string()));
        clusters.push(('ת', "\u{05B0}".to_string()));
        i = 2;
    }

    // Reserve known Aramaic and Modern Hebrew suffixes so they keep canonical endings.
    let tail_override: Option<(usize, Vec<(char, String)>)> =
        if chars.len() >= 5 && chars[chars.len() - 3..] == ['ו', 'ת', 'א'] {
            // Aramaic abstract emphatic `-וּתָא`
            Some((
                chars.len() - 3,
                vec![
                    ('ו', "\u{05BC}".to_string()),
                    ('ת', "\u{05B8}".to_string()),
                    ('א', String::new()),
                ],
            ))
        } else if chars.len() >= 5 && chars[chars.len() - 3..] == ['י', 'ו', 'ת'] {
            // Modern Hebrew abstract `-ִיּוּת`
            Some((
                chars.len() - 3,
                vec![
                    ('י', "\u{05BC}".to_string()),
                    ('ו', "\u{05BC}".to_string()),
                    ('ת', String::new()),
                ],
            ))
        } else if chars.len() >= 6 && chars[chars.len() - 3..] == ['ו', 'ה', 'י'] {
            // Aramaic 3ms plural possessive `-וֹהִי`
            Some((
                chars.len() - 3,
                vec![
                    ('ו', "\u{05B9}".to_string()),
                    ('ה', "\u{05B4}".to_string()),
                    ('י', String::new()),
                ],
            ))
        } else if chars.len() >= 4
            && chars[chars.len() - 2..] == ['י', 'ן']
            && !matches!(chars[chars.len() - 3], 'י' | 'ו')
        {
            // Aramaic plural masculine `-ִין`
            Some((
                chars.len() - 2,
                vec![('י', String::new()), ('ן', String::new())],
            ))
        } else if chars.len() >= 4
            && chars[chars.len() - 2..] == ['ו', 'ן']
            && !matches!(chars[chars.len() - 3], 'ו' | 'י')
        {
            // Modern Hebrew nominal suffix `-וֹן`
            Some((
                chars.len() - 2,
                vec![('ו', "\u{05B9}".to_string()), ('ן', String::new())],
            ))
        } else if chars.len() >= 4
            && chars[chars.len() - 2..] == ['י', 'ת']
            && !matches!(chars[chars.len() - 3], 'י' | 'ו')
        {
            // Modern Hebrew feminine/adjective suffix `-ִית`
            Some((
                chars.len() - 2,
                vec![('י', String::new()), ('ת', String::new())],
            ))
        } else if chars.len() >= 4
            && chars[chars.len() - 1] == 'א'
            && !matches!(chars[chars.len() - 2], 'א' | 'ו' | 'י' | 'ה')
        {
            // Aramaic emphatic singular `-ָא`
            Some((chars.len() - 1, vec![('א', String::new())]))
        } else {
            None
        };
    let loop_end = tail_override
        .as_ref()
        .map_or(chars.len(), |(start, _)| *start);

    while i < loop_end {
        let c = chars[i];
        let next = chars.get(i + 1).copied();
        let mut marks = String::new();

        if i == 0 && is_begadkefat(c) {
            marks.push('\u{05BC}');
        }
        if c == 'ש' {
            marks.push('\u{05C1}');
        }

        if i == chars.len() - 1 {
            if c == 'ך' {
                marks.push('\u{05B0}');
            } else if matches!(c, 'ח' | 'ע') && i > 0 && matches!(chars[i - 1], 'י' | 'ו') {
                // Patach Gnuva after mater lectionis י/ו
                marks.push('\u{05B7}');
            }
            clusters.push((c, marks));
            i += 1;
            continue;
        }

        // Initial ו conjunction rule on unknown words
        if let Some(nc) = next.filter(|&nc| i == 0 && c == 'ו' && nc != 'ו') {
            if is_bumaf(nc) {
                marks.push('\u{05BC}');
            } else {
                marks.push('\u{05B0}');
            }
            clusters.push((c, marks));
            i += 1;
            continue;
        }

        // Doubled initial י (ייחוד / יישוב)
        if i == 0 && c == 'י' && next == Some('י') {
            marks.push('\u{05B4}');
            clusters.push(('י', marks));
            clusters.push(('י', String::new()));
            i += 2;
            continue;
        }

        match next {
            Some('ו') if c != 'ו' && i + 1 < loop_end => {
                clusters.push((c, marks));
                if i >= 1 && i + 2 == chars.len() - 1 && chars[i + 2] == 'ת' && c == 'י' {
                    clusters.push(('ו', "\u{05BC}".to_string()));
                } else {
                    clusters.push(('ו', "\u{05B9}".to_string()));
                }
                i += 2;
                continue;
            }
            Some('י') if c != 'י' && i + 1 < loop_end => {
                marks.push('\u{05B4}');
                clusters.push((c, marks));
                clusters.push(('י', String::new()));
                i += 2;
                continue;
            }
            Some('ה') if i + 1 == chars.len() - 1 && i + 1 < loop_end => {
                marks.push('\u{05B8}');
                clusters.push((c, marks));
                clusters.push(('ה', String::new()));
                i += 2;
                continue;
            }
            _ => {
                if i % 2 == 0 {
                    marks.push('\u{05B7}');
                } else if matches!(c, 'א' | 'ה' | 'ח' | 'ע') {
                    marks.push('\u{05B2}');
                } else {
                    marks.push('\u{05B0}');
                }
                clusters.push((c, marks));
                i += 1;
            }
        }
    }

    if let Some((_, tail)) = tail_override {
        if let (Some((last_c, last_marks)), Some(&(first_tail, _))) =
            (clusters.last_mut(), tail.first())
        {
            if matches!(first_tail, 'י' | 'ו' | 'א') {
                last_marks.retain(|m| !matches!(m, '\u{05B0}'..='\u{05BB}' | '\u{05C7}'));
                match first_tail {
                    'י' => last_marks.push('\u{05B4}'),
                    'א' if *last_c != 'א' => last_marks.push('\u{05B8}'),
                    _ => {}
                }
            }
        }
        clusters.extend(tail);
    }

    join_clusters(&clusters)
}

/// Generates ranked vocalized candidates for a single unvocalized consonant string.
/// Guarantees every returned candidate preserves the exact consonant sequence `cons`.
/// A word read on its own takes dagesh lene in an initial begadkefat letter.
fn with_initial_dagesh(voc: &str) -> String {
    let mut clusters = split_clusters(voc);
    match clusters.first_mut() {
        Some((letter, marks)) if is_begadkefat(*letter) && !marks.is_empty() => {
            add_dagesh(marks);
            canonicalize_hebrew(&join_clusters(&clusters))
        }
        _ => voc.to_string(),
    }
}

fn generate_candidates(cons: &str) -> Vec<(String, u32)> {
    let filter_preserving = |cands: Vec<(String, u32)>| -> Vec<(String, u32)> {
        cands
            .into_iter()
            .filter(|(v, _)| extract_consonants(v) == cons)
            .collect()
    };

    // 1. Direct, Ktiv-Male aligned, or suffixed stem lookup
    if let Some(entries) = lookup_with_suffix(cons) {
        let mut valid = filter_preserving(entries);
        for (voc, _) in valid.iter_mut() {
            *voc = with_initial_dagesh(voc);
        }
        if !valid.is_empty() {
            return valid;
        }
    }

    // A whole-word pattern beats reading its first letters as prefixes.
    if let Some(voc) = grammar::analyze_distinctive(cons) {
        return vec![(voc, 2)];
    }
    if let Some(rest) = cons.strip_prefix('ו') {
        if let Some(voc) = grammar::analyze_distinctive(rest) {
            return vec![(attach_prefix('ו', &voc, true), 2)];
        }
    }

    // 2. Prefix stripping (1..=3 prefixes) + suffixed/Ktiv-Male stem lookup
    let chars: Vec<char> = cons.chars().collect();
    let mut prefix_results: Vec<(String, u32)> = Vec::new();
    let mut seen = HashSet::new();

    for plen in 1..=3 {
        if chars.len() < plen + 2 {
            break;
        }
        let prefixes = &chars[..plen];
        if !is_valid_prefix_chain(prefixes) {
            continue;
        }
        let stem: String = chars[plen..].iter().collect();
        if let Some(stem_entries) = lookup_with_suffix(&stem) {
            for (stem_voc, weight) in stem_entries.into_iter().take(4) {
                let mut current = stem_voc;
                for (idx, &p) in prefixes.iter().enumerate().rev() {
                    let is_outer = idx == 0;
                    current = attach_prefix(p, &current, is_outer);
                }
                if extract_consonants(&current) == cons && seen.insert(current.clone()) {
                    let adjusted = weight.saturating_sub((plen as u32) * 50).max(1);
                    prefix_results.push((current, adjusted));
                }
            }
        }
    }

    if !prefix_results.is_empty() {
        prefix_results.sort_by(|a, b| b.1.cmp(&a.1).then_with(|| a.0.cmp(&b.0)));
        prefix_results.truncate(6);
        return prefix_results;
    }

    // 3. Verb pattern analysis, optionally behind a single vav or shin proclitic
    if let Some(voc) = grammar::analyze(cons) {
        return vec![(voc, 2)];
    }
    if let Some(&prefix @ ('ו' | 'ש' | 'ה' | 'ב' | 'כ' | 'ל' | 'מ')) = chars.first() {
        let stem: String = chars[1..].iter().collect();
        if let Some(voc) = (stem.chars().count() >= 4)
            .then(|| grammar::analyze(&stem))
            .flatten()
        {
            return vec![(attach_prefix(prefix, &voc, true), 2)];
        }
    }

    // 4. Rule-based syllabic fallback
    let fallback = rule_based_fallback(cons);
    if extract_consonants(&fallback) == cons {
        vec![(fallback, 1)]
    } else {
        vec![(cons.to_string(), 1)]
    }
}

/// Splits a word into `(proclitic_prefix, stem)` only when `stem` is a known target
/// for context/construct disambiguation (avoiding stripping real root letters like `ש` in `שני`).
fn split_context_stem(cons: &str) -> (&str, &str) {
    const TARGET_STEMS: &[&str] = &["בית", "שני", "דבר", "שבת", "שלום"];
    if TARGET_STEMS.contains(&cons) {
        return ("", cons);
    }
    let mut chars = cons.char_indices();
    if let Some((_, c0)) = chars.next() {
        if matches!(c0, 'ו' | 'ש' | 'ב' | 'כ' | 'ל' | 'מ' | 'ה') {
            let p1 = c0.len_utf8();
            let s1 = &cons[p1..];
            if TARGET_STEMS.contains(&s1) {
                return (&cons[..p1], s1);
            }
            if let Some((_, c1)) = chars.next() {
                if matches!(c1, 'ש' | 'ב' | 'כ' | 'ל' | 'מ' | 'ה') {
                    let p2 = p1 + c1.len_utf8();
                    let s2 = &cons[p2..];
                    if TARGET_STEMS.contains(&s2) {
                        return (&cons[..p2], s2);
                    }
                }
            }
        }
    }
    ("", cons)
}

/// Returns true if `next_cons` definitely cannot act as the genitive complement (`סומך`)
/// of a construct noun (`נסמך`) like `בֵּית`, `לְשׁוֹן`, `עֵין`, or `יַד`.
fn is_non_construct_follower(next_cons: Option<&str>) -> bool {
    const NON_CONSTRUCT: &[&str] = &[
        "זה",
        "זאת",
        "הזה",
        "הזאת",
        "הזו",
        "אלה",
        "אלו",
        "האלה",
        "של",
        "שלי",
        "שלך",
        "שלו",
        "שלה",
        "שלנו",
        "שלכם",
        "שלהם",
        "שלהן",
        "על",
        "אל",
        "את",
        "עם",
        "מן",
        "בין",
        "תחת",
        "לפני",
        "אחרי",
        "אצל",
        "כמו",
        "נגד",
        "ליד",
        "בתוך",
        "מול",
        "סביב",
        "לא",
        "אין",
        "יש",
        "כי",
        "אם",
        "או",
        "אבל",
        "אך",
        "רק",
        "גם",
        "וגם",
        "אשר",
        "הוא",
        "היא",
        "הם",
        "הן",
        "היה",
        "היתה",
        "היו",
        "יהיה",
        "תהיה",
        "עומד",
        "נמצא",
        "יושב",
        "בנוי",
        "גדול",
        "הגדול",
        "קטן",
        "הקטן",
        "חדש",
        "החדש",
        "ישן",
        "הישן",
        "יפה",
        "היפה",
        "טוב",
        "הטוב",
        "רע",
        "הרע",
        "גבוה",
        "הגבוה",
        "רחב",
        "הרחב",
        "נאה",
        "הנאה",
        "שלם",
        "השלם",
        "אחד",
        "האחד",
        "ראשון",
        "הראשון",
        "שני",
        "השני",
        "שלישי",
        "השלישי",
        "אחר",
        "האחר",
        "מלא",
        "נקי",
        "חרב",
        "עתיק",
        "פרטי",
        "משותף",
        "מרווח",
        "מואר",
        "אפל",
        "קדוש",
        "הקדוש",
        "בו",
        "בה",
        "בם",
        "בהם",
        "בהן",
        "בי",
        "בך",
        "בנו",
        "לו",
        "לה",
        "להם",
        "להן",
        "לנו",
        "ממנו",
        "ממנה",
        "מהם",
        "שבו",
        "שבה",
        "שהוא",
        "שהיא",
        "שלא",
        "שיש",
        "שאין",
        "בישראל",
        "בעיר",
        "בכפר",
        "בארץ",
        "בעולם",
        "בלילה",
        "ביום",
        "בשבת",
    ];
    let Some(next) = next_cons else {
        return true;
    };
    if NON_CONSTRUCT.contains(&next) {
        return true;
    }
    next.starts_with("וה")
        || next.starts_with("וב")
        || next.starts_with("ול")
        || next.starts_with("ומ")
        || next.starts_with("וכ")
        || next.starts_with("וש")
}

/// Returns true if `next_cons` is an indefinite adjective/determiner matching an
/// indefinite absolute singular noun (`בְּבַיִת גָּדוֹל` vs `בַּבַּיִת הַגָּדוֹל`).
fn is_indefinite_bayit_modifier(next_cons: Option<&str>) -> bool {
    const MODIFIERS: &[&str] = &[
        "גדול",
        "קטן",
        "חדש",
        "ישן",
        "אחד",
        "אחר",
        "טוב",
        "יפה",
        "נאה",
        "מלא",
        "נקי",
        "פרטי",
        "מרווח",
    ];
    next_cons.is_some_and(|n| MODIFIERS.contains(&n))
}

/// Returns true if `next_cons` looks like a plural noun that pairs with construct `שְׁנֵי`.
fn is_plural_for_shnei(next_cons: Option<&str>) -> bool {
    const PLURALS: &[&str] = &[
        "בני",
        "עצי",
        "ראשי",
        "מיני",
        "סוגי",
        "חלקי",
        "דברי",
        "כלי",
        "שליחי",
        "אלה",
        "אלו",
        "הם",
        "אחיו",
        "בניו",
        "ידיו",
        "רגליו",
        "עיניו",
    ];
    const SINGULAR_EXCEPTIONS: &[&str] = &[
        "מים",
        "שמים",
        "השמים",
        "ירושלים",
        "מצרים",
        "אפרים",
        "מלכות",
        "גלות",
        "מהות",
        "זכות",
        "אחדות",
        "יחידות",
        "פנימיות",
        "חיצוניות",
        "רוחניות",
        "גשמיות",
        "מציאות",
        "אחריות",
        "שלימות",
        "חסידות",
    ];
    let Some(next) = next_cons else {
        return false;
    };
    if PLURALS.contains(&next) {
        return true;
    }
    if SINGULAR_EXCEPTIONS.contains(&next) {
        return false;
    }
    (next.ends_with("ים") || next.ends_with("ות")) && next.chars().count() >= 4
}

fn is_bayit_construct_voc(voc: &str) -> bool {
    voc.ends_with("ב\u{05BC}\u{05B5}ית") || voc.ends_with("ב\u{05B5}ית")
}

fn is_bayit_absolute_voc(voc: &str) -> bool {
    voc.ends_with("ב\u{05BC}\u{05B7}י\u{05B4}ת") || voc.ends_with("ב\u{05B7}י\u{05B4}ת")
}

fn prefix_has_patach(voc: &str) -> bool {
    voc.chars()
        .skip(1)
        .take_while(|&c| is_hebrew_mark(c))
        .any(|c| c == '\u{05B7}')
}

fn eq_canon(voc: &str, pat: &str) -> bool {
    fold_qamats_qatan(voc) == canonicalize_hebrew(pat)
}

fn contains_canon(voc: &str, pat: &str) -> bool {
    fold_qamats_qatan(voc).contains(&canonicalize_hebrew(pat))
}

#[derive(Debug, PartialEq)]
enum WordShape {
    /// `qamats + patah` (pa'al past).
    PastVerb,
    /// `holam + tsere` (active participle).
    Participle,
    Other,
}

fn word_shape(voc: &str) -> WordShape {
    let clusters = split_clusters(voc);
    if clusters.len() != 3 {
        return WordShape::Other;
    }
    let has = |i: usize, mark: char| clusters[i].1.contains(mark);
    if has(0, '\u{05B8}') && has(1, '\u{05B7}') {
        WordShape::PastVerb
    } else if has(0, '\u{05B9}') && has(1, '\u{05B5}') {
        WordShape::Participle
    } else {
        WordShape::Other
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum SubjectHint {
    Unknown,
    MascSg,
    FemSg,
    MascPl,
    FemPl,
}

/// Clause-level context extracted once per sentence/clause before ranking homographs.
struct SentenceContext<'a> {
    prev: Option<&'a str>,
    prev2: Option<&'a str>,
    next: Option<&'a str>,
    next2: Option<&'a str>,
    is_aramaic: bool,
    has_past_cue: bool,
    has_future_cue: bool,
    has_present_cue: bool,
    is_question: bool,
    subject_hint: SubjectHint,
    clause_pos: usize,
    before_et: bool,
    clause_words: &'a [&'a str],
}

impl<'a> SentenceContext<'a> {
    fn has_any(&self, words: &[&str]) -> bool {
        self.clause_words.iter().any(|w| words.contains(w))
    }

    fn window_in(&self, words: &[&str]) -> bool {
        self.prev.is_some_and(|w| words.contains(&w))
            || self.prev2.is_some_and(|w| words.contains(&w))
            || self.next.is_some_and(|w| words.contains(&w))
            || self.next2.is_some_and(|w| words.contains(&w))
    }
}

fn build_sentence_context<'a>(
    clause_words: &'a [&'a str],
    pos_in_clause: usize,
    ends_with_question: bool,
) -> SentenceContext<'a> {
    const ARAMAIC_MARKERS: &[&str] = &[
        "מאי",
        "הכי",
        "הכא",
        "התם",
        "איכא",
        "ליכא",
        "תנן",
        "תניא",
        "מתניתין",
        "גמרא",
        "קשיא",
        "תיובתא",
        "תיקו",
        "מסתברא",
        "הלכתא",
        "מילתא",
        "גברא",
        "קאמר",
        "קמשמע",
        "דאמר",
        "אמרי",
        "אמאי",
        "היכי",
        "דלמא",
        "דילמא",
        "שפיר",
        "פשיטא",
        "נמי",
        "לאו",
        "היינו",
        "דאורייתא",
        "דרבנן",
        "מדאורייתא",
        "מדרבנן",
        "אורייתא",
        "שכינתא",
        "קודשא",
        "בריך",
        "אביי",
        "רבא",
        "רבנן",
        "תנא",
        "ברייתא",
        "סוגיא",
        "מנייהו",
        "מינייהו",
        "בינייהו",
        "עלייהו",
        "כולהו",
        "כלהו",
        "דהא",
        "דאי",
        "מנא",
        "טפי",
        "תו",
        "סלקא",
        "דעתך",
        "בעי",
        "איבעיא",
        "אבעיא",
        "מצי",
        "סברי",
        "אית",
        "לית",
        "האי",
        "הך",
        "ההוא",
        "ההיא",
        "הני",
        "מילי",
        "מידי",
        "עלמא",
        "בעלמא",
        "דעלמא",
        "קמא",
        "בתרא",
        "תרתי",
        "חדא",
        "שמיא",
        "ארעא",
        "בבא",
        "רישא",
        "סיפא",
        "גופא",
    ];
    const PAST_CUES: &[&str] = &[
        "אתמול",
        "שלשום",
        "אמש",
        "כבר",
        "פעם",
        "שעבר",
        "שעברה",
        "בעבר",
        "דאשתקד",
        "בזמנו",
        "מעולם",
    ];
    const FUTURE_CUES: &[&str] = &[
        "מחר",
        "מחרתיים",
        "בעתיד",
        "בקרוב",
        "אולי",
        "כנראה",
        "הבא",
        "הבאה",
        "לקראת",
        "עתיד",
        "עתידה",
        "רוצה",
        "צריך",
        "צריכה",
        "יכול",
        "יכולה",
        "אפשר",
        "חייב",
        "חייבת",
    ];
    const PRESENT_CUES: &[&str] = &[
        "עכשיו",
        "כרגע",
        "היום",
        "תמיד",
        "לפעמים",
        "יומיום",
        "כעת",
        "עדיין",
        "עדין",
    ];
    const QUESTION_WORDS: &[&str] = &[
        "האם", "מאי", "אמאי", "היכי", "מדוע", "למה", "כיצד", "איך", "מתי", "איפה", "היכן", "כמה",
        "מנא",
    ];
    const MASC_SG_SUBJ: &[&str] = &[
        "הוא",
        "אתה",
        "אבא",
        "סבא",
        "ילד",
        "הילד",
        "איש",
        "האיש",
        "רב",
        "הרב",
        "תלמיד",
        "התלמיד",
        "מורה",
        "המורה",
        "שופט",
        "רופא",
        "מנהל",
        "מלך",
        "המלך",
        "בחור",
        "הבחור",
    ];
    const FEM_SG_SUBJ: &[&str] = &[
        "היא",
        "אמא",
        "סבתא",
        "ילדה",
        "הילדה",
        "אשה",
        "אישה",
        "האשה",
        "האישה",
        "תלמידה",
        "מנהלת",
        "רופאה",
    ];
    const MASC_PL_SUBJ: &[&str] = &[
        "הם",
        "אנחנו",
        "ילדים",
        "הילדים",
        "תלמידים",
        "התלמידים",
        "אנשים",
        "האנשים",
        "חברים",
        "רבנן",
        "עובדים",
        "סטודנטים",
    ];
    const FEM_PL_SUBJ: &[&str] = &["הן", "ילדות", "תלמידות", "נשים", "בנות"];

    let prev = pos_in_clause
        .checked_sub(1)
        .and_then(|i| clause_words.get(i).copied());
    let prev2 = pos_in_clause
        .checked_sub(2)
        .and_then(|i| clause_words.get(i).copied());
    let next = clause_words.get(pos_in_clause + 1).copied();
    let next2 = clause_words.get(pos_in_clause + 2).copied();

    let is_aramaic = clause_words.iter().any(|w| ARAMAIC_MARKERS.contains(w));
    let has_past_cue = clause_words.iter().any(|w| PAST_CUES.contains(w));
    let has_future_cue = clause_words.iter().any(|w| FUTURE_CUES.contains(w));
    let has_present_cue = clause_words.iter().any(|w| PRESENT_CUES.contains(w));
    let is_question = ends_with_question || clause_words.iter().any(|w| QUESTION_WORDS.contains(w));
    let before_et = clause_words
        .get(pos_in_clause + 1..)
        .is_some_and(|tail| tail.first() == Some(&"את"));

    let mut subject_hint = SubjectHint::Unknown;
    for &w in clause_words.iter().take(pos_in_clause + 1).rev() {
        if MASC_SG_SUBJ.contains(&w) {
            subject_hint = SubjectHint::MascSg;
            break;
        }
        if FEM_SG_SUBJ.contains(&w) {
            subject_hint = SubjectHint::FemSg;
            break;
        }
        if MASC_PL_SUBJ.contains(&w) {
            subject_hint = SubjectHint::MascPl;
            break;
        }
        if FEM_PL_SUBJ.contains(&w) {
            subject_hint = SubjectHint::FemPl;
            break;
        }
    }

    SentenceContext {
        prev,
        prev2,
        next,
        next2,
        is_aramaic,
        has_past_cue,
        has_future_cue,
        has_present_cue,
        is_question,
        subject_hint,
        clause_pos: pos_in_clause,
        before_et,
        clause_words,
    }
}

/// How strongly the neighbouring words favour a verb or a non-verb reading.
fn syntax_weight(voc: &str, prev: Option<&str>, next: Option<&str>) -> i64 {
    const SUBJECTS: &[&str] = &[
        "הוא",
        "היא",
        "הם",
        "הן",
        "אני",
        "אתה",
        "אנחנו",
        "מי",
        "אדם",
        "איש",
        "אשה",
        "אישה",
        "ילד",
        "ילדה",
        "ילדים",
        "בחור",
        "תלמיד",
        "מורה",
        "רב",
        "הרב",
        "אבא",
        "אמא",
        "סבא",
        "סבתא",
        "מלך",
        "המלך",
        "רבי",
        "אביי",
        "רבא",
        "רופא",
        "שופט",
        "מנהל",
        "עובד",
        "סטודנט",
    ];
    const VERB_OPENERS: &[&str] = &[
        "לא",
        "ולא",
        "שלא",
        "אשר",
        "כאשר",
        "שוב",
        "כבר",
        "טרם",
        "עדיין",
        "עכשיו",
        "פתאום",
        "ואז",
        "מחר",
        "אתמול",
        "מיד",
        "לבסוף",
        "לפתע",
    ];
    const NOUN_OPENERS: &[&str] = &[
        "את",
        "של",
        "על",
        "אל",
        "עם",
        "מן",
        "בין",
        "כל",
        "אצל",
        "כמו",
        "תחת",
        "זה",
        "ליד",
        "בתוך",
        "מול",
        "לפני",
        "אחרי",
        "בלי",
        "ללא",
        "בעד",
        "נגד",
        "באמצע",
        "בשביל",
        "בגלל",
        "מפני",
        "עבור",
        "לאחר",
        "עד",
        "שתי",
        "שני",
        "כמה",
        "הרבה",
        "קצת",
        "איזה",
        "איזו",
        "אילו",
        "אותו",
        "אותה",
        "אותם",
        "אותן",
        "הזה",
        "הזאת",
        "האלה",
        "הללו",
    ];
    let shape = word_shape(voc);
    let is_in = |list: &[&str], word: Option<&str>| word.is_some_and(|w| list.contains(&w));
    let verb = shape != WordShape::Other;
    if is_in(NOUN_OPENERS, prev) {
        if verb {
            1
        } else {
            4
        }
    } else if is_in(SUBJECTS, prev) || is_in(VERB_OPENERS, prev) || next == Some("את") {
        // `את` marks a direct object, so the word before it is usually a verb.
        if verb {
            4
        } else {
            1
        }
    } else {
        1
    }
}

/// Deterministic context-aware re-ranking for homographs using sentence- and clause-level cues.
fn rank_with_context(
    cons: &str,
    candidates: &[(String, u32)],
    ctx: &SentenceContext<'_>,
    mode: NikudMode,
) -> Vec<String> {
    if candidates.len() <= 1 {
        return candidates.iter().map(|(v, _)| v.clone()).collect();
    }

    let prev_cons = ctx.prev;
    let next_cons = ctx.next;

    let mut scored: Vec<(String, i64)> = candidates
        .iter()
        .map(|(v, w)| (v.clone(), *w as i64))
        .collect();

    // Grammatical and sentence-tense context first; word-specific rules below can override it.
    for (voc, score) in scored.iter_mut() {
        *score *= syntax_weight(voc, prev_cons, next_cons);
        match word_shape(voc) {
            WordShape::PastVerb
                if ctx.has_past_cue && !ctx.has_present_cue && !ctx.has_future_cue =>
            {
                *score *= 2;
            }
            WordShape::Participle if ctx.has_present_cue && !ctx.has_past_cue => {
                *score *= 2;
            }
            _ => {}
        }
        if ctx.is_question && ctx.clause_pos == 0 && word_shape(voc) == WordShape::PastVerb {
            *score /= 2;
        }
    }

    let (prefix, stem) = split_context_stem(cons);

    let prev_is_prep = prev_cons.is_some_and(|p| {
        matches!(
            p,
            "את" | "על" | "אל" | "מן" | "של" | "כל" | "עם" | "בין" | "תחת" | "לפני" | "אחרי"
        )
    });
    const VERB_CUES: &[&str] = &[
        "לא",
        "אל",
        "הוא",
        "היא",
        "הם",
        "הן",
        "אני",
        "אתה",
        "אנחנו",
        "אשר",
        "כי",
        "אם",
        "רוצה",
        "יכול",
        "צריך",
        "התחיל",
    ];
    const DAVAR_SMICHUT: &[&str] = &[
        "תורה",
        "הלכה",
        "מצוה",
        "מצווה",
        "השם",
        "אלהים",
        "אלוהים",
        "אדני",
        "מלך",
        "המלך",
        "משה",
        "חכמה",
        "אמת",
        "סתר",
        "ערוה",
        "קדוש",
        "קודש",
        "מלכות",
        "שבקדושה",
    ];
    const SHENI_ORDINAL_NOUNS: &[&str] = &[
        "יום",
        "פרק",
        "חלק",
        "סדר",
        "בית",
        "טעם",
        "פירוש",
        "תירוץ",
        "מאמר",
        "מקום",
        "דור",
        "אח",
        "חודש",
        "חדש",
        "שבוע",
        "צד",
    ];
    const SHABBAT_CONSTRUCT: &[&str] = &[
        "קודש",
        "קדש",
        "שבתון",
        "בראשית",
        "הגדול",
        "שובה",
        "חזון",
        "שירה",
        "נחמו",
        "מנוחה",
        "מלכתא",
    ];
    const SHALOM_CONSTRUCT: &[&str] = &[
        "בית",
        "הבית",
        "ישראל",
        "הציבור",
        "המלך",
        "המלכות",
        "עולם",
        "העולם",
        "ירושלים",
        "אדם",
        "האדם",
        "אחיו",
    ];
    const SEFER_CONSTRUCT: &[&str] = &[
        "תורה",
        "התורה",
        "החיים",
        "בראשית",
        "שמות",
        "ויקרא",
        "במדבר",
        "דברים",
        "תהילים",
        "תהלים",
        "הזוהר",
        "קודש",
        "זה",
    ];
    const KODESH_FOLLOWERS: &[&str] = &[
        "קודש",
        "קדש",
        "הקודש",
        "הקדש",
        "תורה",
        "הלכה",
        "חסידות",
        "מוסר",
        "קבלה",
        "מחשבה",
    ];
    const KELI_CONSTRUCT: &[&str] = &[
        "קודש",
        "קדש",
        "הקודש",
        "המקדש",
        "מקדש",
        "המשכן",
        "משכן",
        "זמר",
        "שיר",
        "נגינה",
        "מלחמה",
        "כסף",
        "זהב",
        "עץ",
        "חרס",
        "אבן",
        "מלאכה",
    ];
    const EREV_CONSTRUCT: &[&str] = &[
        "שבת",
        "השבת",
        "פסח",
        "חג",
        "יום",
        "ראש",
        "כיפור",
        "סוכות",
        "שבועות",
        "טוב",
    ];

    let prev_is_verb_cue = prev_cons.is_some_and(|p| VERB_CUES.contains(&p));
    let next_davar_smichut = next_cons.is_some_and(|n| DAVAR_SMICHUT.contains(&n));
    let next_shem_noun = matches!(
        next_cons,
        Some("שמים" | "השם" | "טוב" | "רשע" | "המפורש" | "שמיים")
    );
    let prev_sham_cue = matches!(
        prev_cons,
        Some("יש" | "אין" | "היה" | "הלך" | "יושב" | "עמד" | "גר" | "נמצא")
    );
    let prev_em_cue = matches!(prev_cons, Some("אב" | "כבוד" | "בן" | "בת"));
    let am_noun_cue = matches!(prev_cons, Some("כל" | "שלום" | "בתוך"))
        || matches!(
            next_cons,
            Some("ישראל" | "הארץ" | "סגולה" | "קודש" | "קדוש")
        );
    let next_el_divine = matches!(
        next_cons,
        Some("עליון" | "שדי" | "חי" | "רחום" | "חנון" | "גדול" | "הכבוד")
    );
    let next_el_dir = matches!(
        next_cons,
        Some("תוך" | "מול" | "פני" | "עבר" | "תחת" | "בית" | "הבית" | "המדרש")
    ) || next_cons.is_some_and(|n| n.starts_with('ה'));
    let next_al_jussive = !next_el_dir
        && (next_cons == Some("נא")
            || next_cons.is_some_and(|n| n.starts_with('ת') && n.chars().count() >= 3));

    let bayit_non_construct = is_non_construct_follower(next_cons)
        || (matches!(
            prev_cons,
            Some("שלום" | "בעל" | "בעלי" | "אנשי" | "יושבי" | "בני")
        ) && next_cons.is_none());

    let next_shnei_plural = is_plural_for_shnei(next_cons);
    let prev_sheni_ordinal_noun = prev_cons.is_some_and(|p| SHENI_ORDINAL_NOUNS.contains(&p));
    let next_shabbat_construct = next_cons.is_some_and(|n| SHABBAT_CONSTRUCT.contains(&n));
    let next_shalom_construct = next_cons.is_some_and(|n| SHALOM_CONSTRUCT.contains(&n));
    let next_chai_construct = matches!(
        next_cons,
        Some("עולם" | "עולמים" | "העולמים" | "נפשך" | "פרעה" | "השם" | "אדני")
    );
    let prev_chai_absolute = matches!(
        prev_cons,
        Some("אל" | "אלוהים" | "אלהים" | "ברוך" | "עץ" | "אדם" | "הוא" | "היה")
    );
    let next_shema_imp = matches!(
        next_cons,
        Some("ישראל" | "בני" | "נא" | "קולי" | "קול" | "תפילתי" | "לדברי" | "בקול")
    );
    let next_sefer_construct = next_cons.is_some_and(|n| SEFER_CONSTRUCT.contains(&n));
    let next_kodesh_follower = next_cons.is_some_and(|n| KODESH_FOLLOWERS.contains(&n));
    let next_keli_construct = next_cons.is_some_and(|n| KELI_CONSTRUCT.contains(&n));
    let next_erev_construct = next_cons.is_some_and(|n| EREV_CONSTRUCT.contains(&n));
    let next_lashon_construct = matches!(
        next_cons,
        Some("הקודש" | "קודש" | "הרע" | "חכמים" | "הגמרא" | "התורה" | "המדרש" | "המקרא")
    );
    let next_ayin_absolute = is_non_construct_follower(next_cons)
        || matches!(next_cons, Some("רעה" | "טובה" | "בוחנת" | "אחת"));
    let next_yad_construct = matches!(
        next_cons,
        Some("ימין" | "שמאל" | "השם" | "אלהים" | "אלוהים" | "המלך" | "רמה" | "אדם")
    );

    for (voc, score) in &mut scored {
        if mode == NikudMode::LashonHaKodesh && eq_canon(voc, "כֹּל") && next_cons.is_none() {
            *score += 500;
        }

        // Universal <prefix>בית construct vs absolute disambiguation
        if stem == "בית" && !prefix.ends_with('ה') {
            if bayit_non_construct {
                if is_bayit_absolute_voc(voc) {
                    *score += 120_000;
                    if matches!(prefix, "ב" | "ל" | "כ") {
                        let wants_indef = is_indefinite_bayit_modifier(next_cons);
                        if prefix_has_patach(voc) != wants_indef {
                            *score += 15_000;
                        }
                    }
                }
            } else if is_bayit_construct_voc(voc) {
                *score += 120_000;
                if voc.starts_with("ב\u{05BC}") && prefix.is_empty() {
                    *score += 5_000;
                }
            }
        }

        // <prefix>שני: construct `שְׁנֵי` before plurals vs ordinal `שֵׁנִי`
        if stem == "שני" {
            if next_shnei_plural && contains_canon(voc, "ש\u{05C1}\u{05B0}נ\u{05B5}י") {
                *score += 110_000;
            } else if (prev_sheni_ordinal_noun || prefix == "ה")
                && contains_canon(voc, "ש\u{05C1}\u{05B5}נ\u{05B4}י")
            {
                *score += 90_000;
            }
        }

        // <prefix>דבר: construct `דְּבַר` vs noun `דָּבָר` vs verb `דִּבֵּר`
        if stem == "דבר" {
            if next_davar_smichut
                && (contains_canon(voc, "ד\u{05BC}\u{05B0}ב\u{05B7}ר")
                    || contains_canon(voc, "ד\u{05B0}ב\u{05B7}ר"))
            {
                *score += 90_000;
            } else if (prev_is_prep || is_non_construct_follower(next_cons))
                && (contains_canon(voc, "ד\u{05BC}\u{05B8}ב\u{05B8}ר")
                    || contains_canon(voc, "ד\u{05B8}ב\u{05B8}ר"))
            {
                *score += 60_000;
            } else if prev_is_verb_cue && contains_canon(voc, "ד\u{05BC}\u{05B4}ב\u{05BC}\u{05B5}ר")
            {
                *score += 50_000;
            }
        }

        // <prefix>שבת: construct `שַׁבַּת` before `קודש`/`בראשית` vs `לָשֶׁבֶת` infinitive
        if stem == "שבת" {
            if next_shabbat_construct
                && (contains_canon(voc, "ש\u{05C1}\u{05B7}ב\u{05BC}\u{05B7}ת")
                    || contains_canon(voc, "ש\u{05C1}\u{05B7}ב\u{05B7}ת"))
            {
                *score += 95_000;
            } else if cons == "לשבת"
                && matches!(prev_cons, Some("ליום" | "לכבוד" | "לקראת" | "ערב"))
                && eq_canon(voc, "לַשַּׁבָּת")
            {
                *score += 80_000;
            } else if cons == "לשבת" && prev_is_verb_cue && eq_canon(voc, "לָשֶׁבֶת") {
                *score += 70_000;
            }
        }

        // <prefix>שלום: construct `שְׁלוֹם` before `בית`/`ישראל` vs `שָׁלוֹם`
        if stem == "שלום"
            && next_shalom_construct
            && (contains_canon(voc, "ש\u{05C1}\u{05B0}לו\u{05B9}ם")
                || contains_canon(voc, "ש\u{05C1}\u{05B0}ל\u{05B9}ם"))
        {
            *score += 95_000;
        }

        match cons {
            "ספר" => {
                let book_cue = prev_is_prep
                    || next_sefer_construct
                    || matches!(
                        next_cons,
                        Some(
                            "ישן"
                                | "חדש"
                                | "טוב"
                                | "מעניין"
                                | "גדול"
                                | "קטן"
                                | "כבד"
                                | "עבה"
                                | "שלם"
                                | "קצר"
                                | "של"
                                | "שלי"
                                | "שלו"
                                | "שלה"
                                | "זה"
                                | "הזה"
                        )
                    )
                    || matches!(
                        prev_cons,
                        Some("קרא" | "מצא" | "מצאנו" | "קנה" | "כתב" | "לקח" | "פתח" | "סגר")
                    );
                let tell_cue = prev_is_verb_cue
                    || matches!(prev_cons, Some("סבא" | "סבתא" | "אבא" | "אמא"))
                    || matches!(
                        next_cons,
                        Some("לנו" | "לי" | "לו" | "לה" | "להם" | "מעשה" | "סיפור")
                    );
                if book_cue && !tell_cue && eq_canon(voc, "סֵפֶר") {
                    *score += 90_000;
                } else if matches!(next_cons, Some("סתם")) && eq_canon(voc, "סֹפֵר") {
                    *score += 120_000;
                } else if tell_cue && eq_canon(voc, "סִפֵּר") {
                    *score += 70_000;
                }
            }
            "לספר" => {
                if next_sefer_construct && eq_canon(voc, "לְסֵפֶר") {
                    *score += 70_000;
                } else if matches!(next_cons, Some("את" | "לי" | "לו" | "לה" | "על" | "סיפור"))
                    && eq_canon(voc, "לְסַפֵּר")
                {
                    *score += 50_000;
                }
            }
            "ספרי" => {
                if next_kodesh_follower && eq_canon(voc, "סִפְרֵי") {
                    *score += 90_000;
                } else if matches!(next_cons, Some("סתם" | "המלך" | "העיר"))
                    && eq_canon(voc, "סֹפְרֵי")
                {
                    *score += 60_000;
                }
            }
            "כלי" => {
                if (next_keli_construct && eq_canon(voc, "כְּלֵי"))
                    || (is_non_construct_follower(next_cons) && eq_canon(voc, "כְּלִי"))
                {
                    *score += 70_000;
                }
            }
            "חי" => {
                if next_chai_construct && eq_canon(voc, "חֵי") {
                    *score += 90_000;
                } else if prev_chai_absolute && eq_canon(voc, "חַי") {
                    *score += 60_000;
                }
            }
            "שמע" => {
                if next_shema_imp && eq_canon(voc, "שְׁמַע") {
                    *score += 80_000;
                } else if prev_is_verb_cue && eq_canon(voc, "שָׁמַע") {
                    *score += 60_000;
                }
            }
            "ערב" if next_erev_construct && eq_canon(voc, "עֶרֶב") => *score += 60_000,
            "לשון" => {
                if next_lashon_construct && eq_canon(voc, "לְשׁוֹן") {
                    *score += 70_000;
                } else if is_non_construct_follower(next_cons) && eq_canon(voc, "לָשׁוֹן") {
                    *score += 60_000;
                }
            }
            "עין" => {
                if next_ayin_absolute && eq_canon(voc, "עַיִן") {
                    *score += 70_000;
                } else if !next_ayin_absolute && eq_canon(voc, "עֵין") {
                    *score += 50_000;
                }
            }
            "יד" => {
                if (next_yad_construct && eq_canon(voc, "יַד"))
                    || (is_non_construct_follower(next_cons) && eq_canon(voc, "יָד"))
                {
                    *score += 60_000;
                }
            }
            "מי" if matches!(next_cons, Some("מנוחות" | "נח" | "גשמים" | "הים" | "הנחל"))
                && eq_canon(voc, "מֵי") =>
            {
                *score += 80_000;
            }
            "חכם" if matches!(next_cons, Some("לב" | "חרשים" | "רזים")) && eq_canon(voc, "חֲכַם") =>
            {
                *score += 70_000;
            }
            "מלך" => {
                if prev_is_prep && eq_canon(voc, "מֶלֶךְ") {
                    *score += 50_000;
                } else if prev_is_verb_cue && eq_canon(voc, "מָלַךְ") {
                    *score += 40_000;
                }
            }
            "שם" | "בשם" | "לשם" => {
                if (prev_is_prep || next_shem_noun) && contains_canon(voc, "ש\u{05C1}\u{05B5}ם") {
                    *score += 60_000;
                } else if prev_sham_cue && eq_canon(voc, "שָׁם") {
                    *score += 50_000;
                }
            }
            "סוף" => {
                if prev_cons == Some("ים") && eq_canon(voc, "סוּף") {
                    *score += 80_000;
                } else if eq_canon(voc, "סוֹף") {
                    *score += 40_000;
                }
            }
            "אם" if prev_em_cue && eq_canon(voc, "אֵם") => *score += 60_000,
            "עם" if am_noun_cue && eq_canon(voc, "עַם") => *score += 80_000,
            "אל" => {
                if next_el_divine && eq_canon(voc, "אֵל") {
                    *score += 80_000;
                } else if (next_el_dir && eq_canon(voc, "אֶל"))
                    || (next_al_jussive && eq_canon(voc, "אַל"))
                {
                    *score += 60_000;
                }
            }
            "את" if next_cons.is_some() && eq_canon(voc, "אֶת") => *score += 80_000,
            "כל" if next_cons.is_some() && eq_canon(voc, "כָּל") => *score += 80_000,
            "אב" => {
                let ab_construct = matches!(
                    next_cons,
                    Some("בית" | "הדין" | "הרחמים" | "טומאה" | "מלאכה" | "נזיקין" | "זקני")
                );
                if ab_construct && eq_canon(voc, "אַב") {
                    *score += 90_000;
                } else if !ab_construct && eq_canon(voc, "אָב") {
                    *score += 60_000;
                }
            }
            "בר" => {
                let bar_son = ctx.is_aramaic
                    || matches!(
                        next_cons,
                        Some(
                            "יוחאי"
                                | "אילעאי"
                                | "כפרא"
                                | "קפרא"
                                | "עמי"
                                | "נחמן"
                                | "אבא"
                                | "היני"
                                | "מצוה"
                                | "מצווה"
                                | "דעת"
                                | "סמכא"
                                | "אוריין"
                                | "נשיא"
                        )
                    );
                if bar_son && eq_canon(voc, "בַּר") {
                    *score += 90_000;
                } else if matches!(prev_cons, Some("קציר" | "שבולת")) && eq_canon(voc, "בָּר")
                {
                    *score += 80_000;
                }
            }
            "אכל" => {
                let food_cue = matches!(
                    prev_cons,
                    Some(
                        "יש" | "אין"
                            | "הרבה"
                            | "קצת"
                            | "המון"
                            | "של"
                            | "את"
                            | "להכין"
                            | "לקנות"
                            | "להביא"
                            | "לאכול"
                            | "מזון"
                    )
                ) || matches!(
                    next_cons,
                    Some("טעים" | "חם" | "קר" | "בריא" | "טוב" | "מוכן" | "שלם")
                );
                let verb_past = ctx.has_past_cue
                    || ctx.before_et
                    || (matches!(ctx.subject_hint, SubjectHint::MascSg | SubjectHint::Unknown)
                        && prev_cons.is_some_and(|p| matches!(p, "לא" | "הוא" | "אבא" | "ילד")));
                if food_cue && eq_canon(voc, "אֹכֶל") {
                    *score += 180_000;
                } else if ctx.has_present_cue && !food_cue && eq_canon(voc, "אֹכֵל") {
                    *score += 160_000;
                } else if verb_past && !food_cue && eq_canon(voc, "אָכַל") {
                    *score += 120_000;
                }
            }
            "שנה" => {
                let sleep_cue = ctx.window_in(&[
                    "שנת",
                    "חוסר",
                    "עמוקה",
                    "קלה",
                    "ערב",
                    "צהריים",
                    "לילה",
                    "מיטה",
                    "נדודי",
                    "קם",
                    "התעורר",
                    "בזמן",
                ]);
                let year_cue = ctx.window_in(&[
                    "טובה",
                    "חדשה",
                    "שעברה",
                    "הבאה",
                    "הזאת",
                    "זו",
                    "אחת",
                    "כל",
                    "סוף",
                    "ראש",
                    "תחילת",
                    "אמצע",
                    "חצי",
                    "כלל",
                    "עבודה",
                    "לימודים",
                    "כספים",
                    "תקציב",
                    "מסים",
                    "לאחר",
                    "לפני",
                    "בכל",
                    "בתוך",
                ]);
                if sleep_cue && !year_cue && eq_canon(voc, "שֵׁנָה") {
                    *score += 140_000;
                } else if year_cue && eq_canon(voc, "שָׁנָה") {
                    *score += 90_000;
                }
            }
            "חדש" => {
                let month_cue = ctx.window_in(&[
                    "ראש",
                    "ימי",
                    "חצי",
                    "סוף",
                    "תחילת",
                    "אחד",
                    "שני",
                    "שעבר",
                    "הבא",
                    "הזה",
                    "אב",
                    "אלול",
                    "תשרי",
                    "ניסן",
                    "אייר",
                    "סיון",
                    "תמוז",
                    "חשון",
                    "כסלו",
                    "טבת",
                    "שבט",
                    "אדר",
                    "ינואר",
                    "פברואר",
                    "מרץ",
                    "אפריל",
                    "מאי",
                    "יוני",
                    "יולי",
                    "אוגוסט",
                    "ספטמבר",
                    "אוקטובר",
                    "נובמבר",
                    "דצמבר",
                    "בכל",
                ]);
                let new_adj_cue = matches!(
                    prev_cons,
                    Some(
                        "ספר"
                            | "בית"
                            | "בגד"
                            | "שיר"
                            | "דבר"
                            | "חוק"
                            | "חבר"
                            | "מוצר"
                            | "מחשב"
                            | "קובץ"
                            | "פרויקט"
                            | "עדכון"
                            | "טלפון"
                            | "כביש"
                            | "שולחן"
                            | "מקרר"
                            | "שעון"
                            | "תיק"
                            | "רעיון"
                            | "נושא"
                            | "תלמיד"
                            | "מורה"
                            | "עובד"
                            | "מנהל"
                            | "מאמר"
                            | "סיפור"
                            | "מכשיר"
                            | "מפתח"
                            | "אדם"
                            | "יום"
                            | "עולם"
                    )
                ) || matches!(next_cons, Some("לגמרי" | "מאוד"));
                if new_adj_cue && !month_cue && eq_canon(voc, "חָדָשׁ") {
                    *score += 140_000;
                } else if month_cue && !new_adj_cue && eq_canon(voc, "חֹדֶשׁ") {
                    *score += 160_000;
                }
            }
            "חלב" => {
                let suet_cue = ctx.has_any(&[
                    "ודם",
                    "בהמה",
                    "הקרב",
                    "קרבן",
                    "קורבן",
                    "כסלים",
                    "איסור",
                    "כרת",
                    "חטאת",
                    "מזבח",
                    "כליות",
                    "אליה",
                ]);
                if suet_cue && eq_canon(voc, "חֵלֶב") {
                    *score += 120_000;
                } else if !suet_cue && eq_canon(voc, "חָלָב") {
                    *score += 80_000;
                }
            }
            "שמן" => {
                let oil_cue = ctx.has_any(&[
                    "זית",
                    "שקדים",
                    "זך",
                    "המשחה",
                    "נר",
                    "נרות",
                    "הדליק",
                    "השמן",
                    "לטיגון",
                    "כתית",
                    "כוס",
                    "בקבוק",
                    "פך",
                    "טיפה",
                    "מנורה",
                ]);
                let fat_cue = matches!(
                    prev_cons,
                    Some(
                        "איש"
                            | "ילד"
                            | "בשר"
                            | "בקר"
                            | "עגל"
                            | "פרה"
                            | "חתול"
                            | "כלב"
                            | "ספר"
                    )
                ) || matches!(next_cons, Some("מאוד" | "ומוצק"));
                if (oil_cue && eq_canon(voc, "שֶׁמֶן"))
                    || (fat_cue && !oil_cue && eq_canon(voc, "שָׁמֵן"))
                {
                    *score += 110_000;
                }
            }
            "לחם" => {
                let fight_cue = ctx.window_in(&["במלחמה", "נגד", "באויב", "בעד", "למען"])
                    && prev_cons.is_some_and(|p| matches!(p, "הוא" | "לא" | "אשר" | "ש" | "מי"));
                if fight_cue && eq_canon(voc, "לָחַם") {
                    *score += 120_000;
                } else if eq_canon(voc, "לֶחֶם") {
                    *score += 60_000;
                }
            }
            "בקר" => {
                let cattle_cue = ctx.has_any(&[
                    "וצאן", "צאן", "עדר", "עדרי", "רעה", "משק", "בשר", "חולב", "שור", "פרה", "פרו",
                ]);
                if cattle_cue && eq_canon(voc, "בָּקָר") {
                    *score += 120_000;
                } else if eq_canon(voc, "בֹּקֶר") {
                    *score += 60_000;
                }
            }
            "עבר" => {
                let side_cue = matches!(
                    next_cons,
                    Some("הירדן" | "הים" | "הנהר" | "השני" | "הכביש" | "הרחוב" | "השולחן")
                );
                let past_noun_cue =
                    matches!(prev_cons, Some("זמן" | "של" | "למען" | "מה" | "מן" | "לא"))
                        && next_cons.is_none();
                let past_verb_cue = ctx.has_past_cue
                    || ctx.before_et
                    || matches!(prev_cons, Some("הוא" | "הזמן" | "לא" | "כבר" | "שעבר"));
                let present_cue = ctx.has_present_cue
                    || matches!(next_cons, Some("אורח" | "ושב" | "עבירה" | "לפני"));
                if side_cue && eq_canon(voc, "עֵבֶר") {
                    *score += 140_000;
                } else if present_cue && eq_canon(voc, "עֹבֵר") {
                    *score += 110_000;
                } else if past_verb_cue && !side_cue && eq_canon(voc, "עָבַר") {
                    *score += 120_000;
                } else if past_noun_cue && eq_canon(voc, "עָבָר") {
                    *score += 90_000;
                }
            }
            "כבד" => {
                let honor_imp = ctx.clause_pos == 0 && next_cons == Some("את");
                if honor_imp && eq_canon(voc, "כַּבֵּד") {
                    *score += 140_000;
                } else if eq_canon(voc, "כָּבֵד") {
                    *score += 60_000;
                }
            }
            "רע" => {
                let friend_cue = ctx.window_in(&["כמוך", "נאמן", "אהוב", "טוב", "קרוב", "אח"])
                    && !ctx.window_in(&["וטוב", "לב", "יצר", "מעשה", "מאוד", "עין"]);
                let evil_cue = matches!(next_cons, Some("לב" | "מעלליו" | "מזג"));
                if (friend_cue && eq_canon(voc, "רֵעַ")) || (evil_cue && eq_canon(voc, "רֹעַ"))
                {
                    *score += 110_000;
                } else if eq_canon(voc, "רָע") {
                    *score += 40_000;
                }
            }
            "צר" => {
                let enemy_cue = ctx.has_any(&["ואויב", "אויב", "שונא", "ישראל", "לנו"]);
                let narrow_cue = ctx.window_in(&[
                    "דרך", "שביל", "מקום", "חלון", "רחוב", "וקצר", "מאוד", "אופק", "פתח", "מעבר",
                ]);
                if (enemy_cue && !narrow_cue && eq_canon(voc, "צָר"))
                    || (narrow_cue && eq_canon(voc, "צַר"))
                {
                    *score += 110_000;
                }
            }
            "פנים" => {
                let turn_cue = matches!(
                    next_cons,
                    Some(
                        "אל" | "אליו"
                            | "אליה"
                            | "אליהם"
                            | "למעלה"
                            | "למטה"
                            | "ימינה"
                            | "שמאלה"
                    )
                ) && ctx.subject_hint == SubjectHint::MascPl;
                if turn_cue && eq_canon(voc, "פֹּנִים") {
                    *score += 120_000;
                } else if eq_canon(voc, "פָּנִים") {
                    *score += 60_000;
                }
            }
            "זכר" => {
                let memory_cue = matches!(
                    next_cons,
                    Some("צדיק" | "יציאת" | "עולם" | "לברכה" | "היסטורי" | "כלשהו")
                ) || matches!(prev_cons, Some("ללא" | "אין" | "שום"));
                let imp_cue = ctx.clause_pos == 0
                    && matches!(next_cons, Some("את" | "נא" | "כי" | "אל" | "תמיד"));
                let verb_cue = ctx.has_past_cue
                    || ctx.before_et
                    || matches!(
                        prev_cons,
                        Some("לא" | "הוא" | "היא" | "אבא" | "סבא" | "עדיין")
                    );
                let male_cue = ctx.window_in(&["ונקבה", "נקבה", "בריא", "שלם", "ילד", "תינוק"]);
                if (memory_cue && eq_canon(voc, "זֵכֶר"))
                    || (imp_cue && eq_canon(voc, "זְכֹר"))
                    || (male_cue && eq_canon(voc, "זָכָר"))
                {
                    *score += 140_000;
                } else if verb_cue && !male_cue && eq_canon(voc, "זָכַר") {
                    *score += 120_000;
                }
            }
            "קרא" => {
                let imp_cue = ctx.clause_pos == 0
                    && matches!(next_cons, Some("לי" | "לו" | "לה" | "להם" | "נא" | "בקול"));
                let present_cue = ctx.has_present_cue
                    || matches!(prev_cons, Some("יושב" | "עומד"))
                    || (matches!(next_cons, Some("ספר" | "מאמר" | "הודעה")) && ctx.has_present_cue);
                let past_cue = ctx.has_past_cue
                    || ctx.before_et
                    || matches!(
                        prev_cons,
                        Some("לא" | "הוא" | "הרב" | "אבא" | "סבא" | "תלמיד")
                    );
                if (imp_cue && eq_canon(voc, "קְרָא"))
                    || (present_cue && !ctx.has_past_cue && eq_canon(voc, "קֹרֵא"))
                {
                    *score += 130_000;
                } else if past_cue && eq_canon(voc, "קָרָא") {
                    *score += 100_000;
                }
            }
            "ישן" => {
                let sleep_cue =
                    matches!(
                        prev_cons,
                        Some(
                            "הוא"
                                | "היא"
                                | "ילד"
                                | "תינוק"
                                | "אדם"
                                | "איש"
                                | "סבא"
                                | "אבא"
                                | "אמא"
                        )
                    ) || ctx.window_in(&["טוב", "עמוק", "בלילה", "בצהריים", "עכשיו", "כבר"]);
                let old_cue = matches!(
                    prev_cons,
                    Some(
                        "ספר"
                            | "בית"
                            | "בגד"
                            | "כלי"
                            | "מכשיר"
                            | "שיר"
                            | "חפץ"
                            | "קובץ"
                            | "שולחן"
                            | "מחשב"
                            | "סיפור"
                            | "דבר"
                            | "רעיון"
                    )
                );
                if (sleep_cue && !old_cue && eq_canon(voc, "יָשֵׁן"))
                    || (old_cue && eq_canon(voc, "יָשָׁן"))
                {
                    *score += 140_000;
                }
            }
            "זקן" => {
                let beard_cue = ctx.window_in(&[
                    "ופאות",
                    "פאות",
                    "לבן",
                    "שחור",
                    "ארוך",
                    "קצר",
                    "גידל",
                    "גילח",
                    "שלו",
                ]);
                if beard_cue && eq_canon(voc, "זָקָן") {
                    *score += 120_000;
                } else if eq_canon(voc, "זָקֵן") {
                    *score += 60_000;
                }
            }
            "דרך" => {
                let verb_cue = ctx.has_past_cue
                    && matches!(prev_cons, Some("הוא" | "היא" | "לא"))
                    && next_cons == Some("על");
                if verb_cue && eq_canon(voc, "דָּרַךְ") {
                    *score += 120_000;
                } else if eq_canon(voc, "דֶּרֶךְ") {
                    *score += 60_000;
                }
            }
            "פתח" => {
                let noun_cue = prev_is_prep
                    || matches!(prev_cons, Some("ליד" | "מול" | "על" | "עד" | "בכל"))
                    || matches!(
                        next_cons,
                        Some("הבית" | "הדלת" | "המערה" | "האוהל" | "העיר" | "תקווה" | "היכל")
                    );
                let verb_cue = ctx.before_et
                    || ctx.has_past_cue
                    || matches!(prev_cons, Some("הוא" | "אבא" | "לא" | "כבר"))
                    || matches!(
                        next_cons,
                        Some("דלת" | "חלון" | "ספר" | "פגישה" | "חשבון" | "שיחה")
                    );
                if (noun_cue && !verb_cue && eq_canon(voc, "פֶּתַח"))
                    || (verb_cue && eq_canon(voc, "פָּתַח"))
                {
                    *score += 140_000;
                }
            }
            "שבר" => {
                let verb_cue = ctx.before_et
                    || ctx.has_past_cue
                    || matches!(prev_cons, Some("הוא" | "לא" | "ילד" | "הילד"));
                let noun_cue = prev_is_prep
                    || matches!(next_cons, Some("כלי" | "עצם" | "פשוט" | "עשרוני" | "גדול"));
                if (verb_cue && !noun_cue && eq_canon(voc, "שָׁבַר"))
                    || (noun_cue && eq_canon(voc, "שֶׁבֶר"))
                {
                    *score += 120_000;
                }
            }
            "שער" => {
                let hair_cue = ctx.window_in(&[
                    "ראשו",
                    "ראשה",
                    "לבן",
                    "שחור",
                    "ארוך",
                    "קצר",
                    "גולש",
                    "מסופר",
                    "אפור",
                    "צומח",
                    "רך",
                    "שערו",
                ]);
                if hair_cue && eq_canon(voc, "שֵׂעָר") {
                    *score += 140_000;
                } else if eq_canon(voc, "שַׁעַר") {
                    *score += 60_000;
                }
            }
            "שכר" => {
                let drink_cue = ctx.window_in(&["ויין", "יין", "שיכור", "משתה", "שתה", "ישתה"]);
                if drink_cue && eq_canon(voc, "שֵׁכָר") {
                    *score += 140_000;
                } else if eq_canon(voc, "שָׂכָר") {
                    *score += 80_000;
                }
            }
            "ענה" => {
                let past_cue = ctx.has_past_cue
                    || matches!(
                        next_cons,
                        Some("לו" | "לה" | "להם" | "לי" | "לשאלה" | "תשובה")
                    )
                    || matches!(prev_cons, Some("הוא" | "הרב" | "אבא" | "לא" | "כבר"));
                let afflict_cue = matches!(next_cons, Some("נפשו" | "אותו" | "אותם"));
                if afflict_cue && eq_canon(voc, "עִנָּה") {
                    *score += 120_000;
                } else if ctx.has_present_cue && eq_canon(voc, "עֹנֶה") {
                    *score += 110_000;
                } else if past_cue && eq_canon(voc, "עָנָה") {
                    *score += 100_000;
                }
            }
            "למד" => {
                let taught_cue = ctx.has_any(&["אותנו", "אותי", "אותו", "אותה", "אותם", "זכות"])
                    && !ctx.window_in(&["בבית", "תורה"]);
                if taught_cue && eq_canon(voc, "לִמֵּד") {
                    *score += 120_000;
                } else if eq_canon(voc, "לָמַד") {
                    *score += 60_000;
                }
            }
            "אחר" => {
                let prep_cue = matches!(
                    next_cons,
                    Some(
                        "כך" | "מכן"
                            | "זה"
                            | "הצהריים"
                            | "השקיעה"
                            | "הגשם"
                            | "התפילה"
                            | "הפגישה"
                    )
                );
                let adj_cue = matches!(
                    prev_cons,
                    Some(
                        "דבר"
                            | "מקום"
                            | "אדם"
                            | "ספר"
                            | "יום"
                            | "פעם"
                            | "צורה"
                            | "אופן"
                            | "כיוון"
                            | "זמן"
                            | "תחום"
                            | "עניין"
                            | "סיפור"
                            | "מצב"
                            | "נושא"
                            | "חבר"
                            | "משרד"
                            | "חדר"
                    )
                );
                if (prep_cue && eq_canon(voc, "אַחַר")) || (adj_cue && eq_canon(voc, "אַחֵר"))
                {
                    *score += 120_000;
                }
            }
            "חם" => {
                let heat_cue = matches!(prev_cons, Some("מרוב" | "גלי" | "של" | "מפני"));
                if heat_cue && eq_canon(voc, "חֹם") {
                    *score += 110_000;
                } else if eq_canon(voc, "חַם") {
                    *score += 40_000;
                }
            }
            "מר" => {
                let title_or_bitter = matches!(next_cons, Some("מאוד" | "ולענה" | "נפש"));
                if title_or_bitter && eq_canon(voc, "מַר") {
                    *score += 80_000;
                }
            }
            "עם" => {
                let nation_cue =
                    matches!(
                        next_cons,
                        Some(
                            "ישראל"
                                | "סגולה"
                                | "קדוש"
                                | "אחד"
                                | "הארץ"
                                | "עולם"
                                | "הזה"
                                | "שלם"
                        )
                    ) || matches!(prev_cons, Some("כל" | "בני" | "קהל" | "תולדות" | "ראש"));
                if nation_cue && eq_canon(voc, "עַם") {
                    *score += 140_000;
                } else if !nation_cue && eq_canon(voc, "עִם") {
                    *score += 60_000;
                }
            }
            "שם" => {
                let name_cue =
                    matches!(
                        next_cons,
                        Some(
                            "שמים"
                                | "המפורש"
                                | "השם"
                                | "האדם"
                                | "טוב"
                                | "חדש"
                                | "עולם"
                                | "הקובץ"
                        )
                    ) || matches!(prev_cons, Some("על" | "לכבוד" | "בעל" | "בקידוש" | "בשביל"));
                let place_cue = matches!(
                    prev_cons,
                    Some("היה" | "יושב" | "עמד" | "גר" | "נמצא" | "כתוב" | "מופיע" | "אמרו")
                );
                if (name_cue && eq_canon(voc, "שֵׁם")) || (place_cue && eq_canon(voc, "שָׁם"))
                {
                    *score += 120_000;
                }
            }
            "כתב" => {
                let noun_cue = matches!(
                    next_cons,
                    Some("יד" | "קודש" | "רשי" | "הרב" | "אשורי" | "עברי" | "העת" | "סתם")
                ) || matches!(prev_cons, Some("על" | "באותיות" | "ספר" | "דיו"));
                let verb_cue = matches!(
                    prev_cons,
                    Some("הוא" | "הרב" | "המחבר" | "משה" | "התנא" | "רבי" | "האיש" | "אבא")
                ) || matches!(next_cons, Some("את" | "לו" | "לנו" | "שם" | "בספרו"));
                if (noun_cue && eq_canon(voc, "כְּתָב")) || (verb_cue && eq_canon(voc, "כָּתַב"))
                {
                    *score += 130_000;
                }
            }
            "קדש" => {
                let verb_cue =
                    matches!(
                        prev_cons,
                        Some("הוא" | "רבי" | "האיש" | "האב" | "אדם" | "והרי")
                    ) || matches!(next_cons, Some("את" | "עצמו" | "שבת" | "היום" | "אשה"));
                let noun_cue = matches!(
                    prev_cons,
                    Some("לשון" | "ארון" | "ספרי" | "שבת" | "בית" | "עיר" | "ימי" | "הר")
                ) || matches!(next_cons, Some("קדשים" | "הקודש" | "ישראל"));
                if (verb_cue && eq_canon(voc, "קִדֵּשׁ")) || (noun_cue && eq_canon(voc, "קֹדֶשׁ"))
                {
                    *score += 120_000;
                }
            }
            "שלם" => {
                let verb_cue =
                    matches!(next_cons, Some("את" | "לו" | "להם" | "כסף" | "נזק" | "שכר"))
                        || matches!(prev_cons, Some("לא" | "כבר" | "הוא"));
                let adj_cue = matches!(
                    prev_cons,
                    Some("לב" | "ספר" | "חודש" | "יום" | "בית" | "שלום" | "גוף" | "עמוד")
                );
                if (verb_cue && eq_canon(voc, "שִׁלֵּם")) || (adj_cue && eq_canon(voc, "שָׁלֵם"))
                {
                    *score += 110_000;
                }
            }
            "חלק" => {
                let dist_cue = matches!(next_cons, Some("את" | "אותם" | "להם" | "בין"));
                let disagree_cue = matches!(next_cons, Some("על" | "עליו" | "עליהם"));
                let noun_cue = matches!(
                    next_cons,
                    Some("ראשון" | "שני" | "שלישי" | "גדול" | "קטן" | "עיקרי" | "זה")
                ) || matches!(prev_cons, Some("כל" | "אין" | "אחוז"));
                if (dist_cue && eq_canon(voc, "חִלֵּק"))
                    || (disagree_cue && eq_canon(voc, "חָלַק"))
                    || (noun_cue && eq_canon(voc, "חֵלֶק"))
                {
                    *score += 120_000;
                }
            }
            "פעל" => {
                let verb_cue = matches!(prev_cons, Some("הוא" | "לא" | "כך" | "אשר" | "כי"))
                    || matches!(next_cons, Some("למען" | "כדי" | "ברצינות"));
                let noun_cue = matches!(prev_cons, Some("שם" | "צורת" | "בניין" | "על" | "מילת"));
                if (verb_cue && eq_canon(voc, "פָּעַל")) || (noun_cue && eq_canon(voc, "פֹּעַל"))
                {
                    *score += 110_000;
                }
            }
            "בני" => {
                let construct_cue = matches!(
                    next_cons,
                    Some(
                        "ישראל"
                            | "אדם"
                            | "בית"
                            | "דור"
                            | "עולם"
                            | "יעקב"
                            | "אהרן"
                            | "הישיבה"
                            | "תורה"
                            | "בראשית"
                    )
                );
                if construct_cue && eq_canon(voc, "בְּנֵי") {
                    *score += 130_000;
                }
            }
            _ => {}
        }
    }

    scored.sort_by(|a, b| b.1.cmp(&a.1).then_with(|| a.0.cmp(&b.0)));
    scored.into_iter().map(|(v, _)| v).collect()
}

fn is_clause_boundary_segment(seg: &str) -> bool {
    if seg.contains(" - ") || seg.contains('\n') || seg.contains('\r') {
        return true;
    }
    seg.chars().any(|c| {
        matches!(
            c,
            ',' | '.'
                | ';'
                | ':'
                | '!'
                | '?'
                | '\u{05C3}'
                | '\u{2013}'
                | '\u{2014}'
                | '('
                | ')'
                | '['
                | ']'
        )
    })
}

/// Discourse / conjunction markers that open a new logical clause inside a sentence.
fn is_clause_starter_word(cons: &str) -> bool {
    matches!(
        cons,
        "ואז"
            | "וכן"
            | "ולכן"
            | "אבל"
            | "אך"
            | "אלא"
            | "כלומר"
            | "משום"
            | "היות"
            | "שכן"
            | "מפני"
            | "לאחר"
            | "לפני"
            | "כאשר"
            | "אשר"
            | "וכולי"
            | "וכו"
    )
}

/// Known Hebrew/Torah abbreviations commonly written without geresh/gershayim or with a dot.
fn is_known_abbreviation(cons: &str) -> bool {
    matches!(cons, "וכו" | "וגו" | "עמ" | "סי" | "הל" | "תל" | "דף")
}

/// Returns true when `seg` is an acronym, abbreviation, or dotted initial sequence
/// (geresh, ASCII/curly apostrophe, gershayim, ASCII quote, or internal/trailing abbreviation dot).
fn is_acronym_or_abbreviation(seg: &str, next_seg: Option<&str>) -> bool {
    if seg.contains('\u{05F4}')
        || seg.contains('"')
        || seg.contains('\u{05F3}')
        || seg.contains('\'')
        || seg.contains('\u{2019}')
    {
        return true;
    }
    // Internal dot between Hebrew letters (e.g. א.ב., ש.ס., ר.ח.)
    let chars: Vec<char> = seg.chars().collect();
    for (i, &c) in chars.iter().enumerate() {
        let prev_ok = i > 0 && is_hebrew_letter(chars[i - 1]);
        let next_ok = i + 1 < chars.len() && is_hebrew_letter(chars[i + 1]);
        if c == '.' && prev_ok && next_ok {
            return true;
        }
    }
    // Trailing ASCII/curly apostrophe or geresh directly after a word segment
    if let Some(next) = next_seg {
        let first = next.chars().next();
        if matches!(first, Some('\'' | '\u{2019}' | '\u{05F3}')) {
            return true;
        }
        if first == Some('.') {
            let cons = extract_consonants(seg);
            let cons_len = cons.chars().count();
            if cons_len <= 1 || is_known_abbreviation(&cons) {
                return true;
            }
        }
    }
    false
}

/// Detects classical sheva na positions inside a vocalized word.
/// Covers: (1) word-initial shva, (2) second of two consecutive shvas,
/// (3) shva after a dagesh hazaq, (4) shva after a long vowel, (5) shva between identical consonants.
fn detect_sheva_na_offsets(vocalized: &str) -> Vec<usize> {
    let clusters = split_clusters(vocalized);
    let mut offsets = Vec::new();
    let mut char_pos = 0usize;
    let mut cluster_starts = Vec::with_capacity(clusters.len());
    for (base, marks) in &clusters {
        cluster_starts.push(char_pos);
        char_pos += 1 + marks.chars().count();
        let _ = base;
    }

    for (i, (base, marks)) in clusters.iter().enumerate() {
        let Some(shva_rel) = marks
            .chars()
            .position(|c| c == '\u{05B0}' || c == '\u{05C8}')
        else {
            continue;
        };
        let mut is_na = false;
        if i == 0 {
            is_na = true;
        } else {
            let (prev_base, prev_marks) = &clusters[i - 1];
            let prev_has_shva = prev_marks.contains('\u{05B0}') || prev_marks.contains('\u{05C8}');
            let prev_has_long_vowel = prev_marks
                .chars()
                .any(|c| matches!(c, '\u{05B8}' | '\u{05B5}' | '\u{05B9}' | '\u{05BA}'));
            let cur_has_dagesh = marks.contains('\u{05BC}') || marks.contains('\u{05C9}');
            let same_as_next = clusters
                .get(i + 1)
                .is_some_and(|(next_base, _)| next_base == base);
            if prev_has_shva
                || (cur_has_dagesh && i > 0 && !prev_has_shva)
                || prev_has_long_vowel
                || same_as_next
            {
                is_na = true;
            }
            let _ = prev_base;
        }
        if is_na {
            offsets.push(cluster_starts[i] + 1 + shva_rel);
        }
    }
    offsets
}

/// Replaces shva (`U+05B0`) at the provided character indices with sheva na (`U+05C8`).
fn apply_unicode_sheva_na(vocalized: &str, offsets: &[usize]) -> String {
    if offsets.is_empty() {
        return vocalized.to_string();
    }
    let set: HashSet<usize> = offsets.iter().copied().collect();
    vocalized
        .chars()
        .enumerate()
        .map(|(idx, ch)| {
            if set.contains(&idx) && ch == '\u{05B0}' {
                '\u{05C8}'
            } else {
                ch
            }
        })
        .collect()
}

/// Tokenizes text into alternating word/non-word segments preserving all whitespace & punctuation.
/// Keeps internal abbreviation markers (gershayim, geresh, apostrophe, internal dots between letters)
/// attached to the word segment so acronyms are never broken up and mistakenly vocalized.
fn tokenize_preserving_layout(input: &str) -> Vec<(String, bool)> {
    let chars: Vec<char> = input.chars().collect();
    let mut segments = Vec::new();
    let mut current = String::new();
    let mut in_word = false;

    for (idx, &ch) in chars.iter().enumerate() {
        let prev = if idx > 0 { Some(chars[idx - 1]) } else { None };
        let next = chars.get(idx + 1).copied();
        let is_internal_abbrev_dot =
            ch == '.' && prev.is_some_and(is_hebrew_letter) && next.is_some_and(is_hebrew_letter);
        let is_internal_double_quote = ch == '"'
            && prev.is_some_and(|p| is_hebrew_letter(p) || is_hebrew_mark(p))
            && next.is_some_and(is_hebrew_letter);
        let is_attached_apostrophe = (ch == '\'' || ch == '\u{2019}')
            && prev.is_some_and(|p| is_hebrew_letter(p) || is_hebrew_mark(p));
        let is_word_char = is_hebrew_letter(ch)
            || is_hebrew_mark(ch)
            || ch == '\u{05F4}'
            || ch == '\u{05F3}'
            || is_internal_abbrev_dot
            || is_internal_double_quote
            || is_attached_apostrophe;
        if current.is_empty() {
            in_word = is_word_char;
            current.push(ch);
        } else if is_word_char == in_word {
            current.push(ch);
        } else {
            segments.push((std::mem::take(&mut current), in_word));
            in_word = is_word_char;
            current.push(ch);
        }
    }
    if !current.is_empty() {
        segments.push((current, in_word));
    }
    segments
}

/// Builds a concise Hebrew rationale describing how the token was vocalized.
fn classify_vocalization_reason(
    cons: &str,
    ctx: &SentenceContext<'_>,
    is_ambiguous: bool,
) -> String {
    if ctx.is_aramaic {
        if is_ambiguous {
            return "הכרעת הקשר ארמי (חלופות)".to_string();
        }
        return "מילון + הקשר ארמי".to_string();
    }
    if cons.chars().count() >= 3
        && matches!(
            cons.chars().next(),
            Some('ו' | 'ה' | 'ב' | 'כ' | 'ל' | 'מ' | 'ש')
        )
    {
        if is_ambiguous {
            return "ניתוח תחילית והקשר משפט".to_string();
        }
        return "ניתוח תחילית ומורפולוגיה".to_string();
    }
    if ctx.prev.is_some() || ctx.next.is_some() {
        if is_ambiguous {
            return "הכרעת הקשר פסוקית (חלופות)".to_string();
        }
        return "מילון + הקשר פסוקית".to_string();
    }
    if is_ambiguous {
        "מילון (מילה דו-משמעית)".to_string()
    } else {
        "מילון".to_string()
    }
}

/// Vocalizes Hebrew text without AI, returning the full result plus per-token candidates,
/// clause boundaries, abbreviation preservation, sheva na offsets, and decision reasons.
pub fn vocalize_text(input: &str, options: &NikudOptions) -> VocalizeResult {
    let raw_segments = tokenize_preserving_layout(input);

    let word_cons: Vec<Option<String>> = raw_segments
        .iter()
        .map(|(seg, is_word)| {
            if *is_word {
                let c = extract_consonants(seg);
                if c.is_empty() {
                    None
                } else {
                    Some(c)
                }
            } else {
                None
            }
        })
        .collect();

    // Precompute clause indices across the paragraph using punctuation and discourse starters.
    let mut clause_indices: Vec<usize> = Vec::with_capacity(raw_segments.len());
    let mut current_clause = 0usize;
    let mut saw_word_in_clause = false;
    for (idx, (seg, is_word)) in raw_segments.iter().enumerate() {
        if !*is_word && is_clause_boundary_segment(seg) {
            clause_indices.push(current_clause);
            if saw_word_in_clause {
                current_clause += 1;
                saw_word_in_clause = false;
            }
            continue;
        }
        if *is_word {
            if saw_word_in_clause
                && word_cons[idx]
                    .as_deref()
                    .is_some_and(is_clause_starter_word)
            {
                current_clause += 1;
                saw_word_in_clause = false;
            }
            if word_cons[idx].is_some() {
                saw_word_in_clause = true;
            }
        }
        clause_indices.push(current_clause);
    }
    let clauses_count = if word_cons.iter().any(|c| c.is_some()) {
        current_clause + 1
    } else {
        0
    };

    // Group consonant-only words and question markers by clause for sentence-level context.
    let mut clause_word_lists: Vec<Vec<&str>> = vec![Vec::new(); clauses_count];
    let mut clause_has_question: Vec<bool> = vec![false; clauses_count];
    let mut pos_in_clause: Vec<usize> = vec![0; raw_segments.len()];
    for (idx, (seg, is_word)) in raw_segments.iter().enumerate() {
        let c_idx = clause_indices[idx];
        if c_idx >= clauses_count {
            continue;
        }
        if !*is_word && seg.contains('?') {
            clause_has_question[c_idx] = true;
        }
        if *is_word {
            if let Some(c) = word_cons[idx].as_deref() {
                pos_in_clause[idx] = clause_word_lists[c_idx].len();
                clause_word_lists[c_idx].push(c);
            }
        }
    }

    let mut tokens = Vec::with_capacity(raw_segments.len());
    let mut output = String::with_capacity(input.len() * 2);
    let mut words_vocalized = 0usize;
    let mut ambiguous_words = 0usize;
    let mut acronyms_preserved = 0usize;

    for (idx, (seg, is_word)) in raw_segments.iter().enumerate() {
        let clause_idx = clause_indices[idx];
        if !*is_word || word_cons[idx].is_none() {
            output.push_str(seg);
            tokens.push(VocalizedToken {
                original: seg.clone(),
                vocalized: seg.clone(),
                is_hebrew_word: false,
                is_ambiguous: false,
                candidates: Vec::new(),
                is_acronym: false,
                confidence: 1.0,
                clause_index: clause_idx,
                reason: None,
                sheva_na_offsets: Vec::new(),
            });
            continue;
        }

        let cons = word_cons[idx].as_deref().unwrap();
        let next_raw_seg = raw_segments.get(idx + 1).map(|(s, _)| s.as_str());

        // 1. User-defined personal exception dictionary takes highest priority.
        if let Some(custom) = options
            .exceptions
            .get(cons)
            .or_else(|| options.exceptions.get(seg))
        {
            let chosen = if custom.is_empty() {
                seg.clone()
            } else {
                canonicalize_hebrew(custom)
            };
            let sheva_na_offsets = if options.mark_sheva_na {
                detect_sheva_na_offsets(&chosen)
            } else {
                Vec::new()
            };
            let final_chosen =
                if options.mark_sheva_na && options.sheva_na_mode == ShevaNaMode::Unicode05c8 {
                    apply_unicode_sheva_na(&chosen, &sheva_na_offsets)
                } else {
                    chosen
                };
            words_vocalized += 1;
            output.push_str(&final_chosen);
            tokens.push(VocalizedToken {
                original: seg.clone(),
                vocalized: final_chosen.clone(),
                is_hebrew_word: true,
                is_ambiguous: false,
                candidates: vec![final_chosen],
                is_acronym: false,
                confidence: 1.0,
                clause_index: clause_idx,
                reason: Some("מילון אישי".to_string()),
                sheva_na_offsets,
            });
            continue;
        }

        // 2. Strict acronym / abbreviation / dotted initials guard (Issue #75 1.(1))
        if options.preserve_acronyms && is_acronym_or_abbreviation(seg, next_raw_seg) {
            acronyms_preserved += 1;
            output.push_str(seg);
            tokens.push(VocalizedToken {
                original: seg.clone(),
                vocalized: seg.clone(),
                is_hebrew_word: true,
                is_ambiguous: false,
                candidates: vec![seg.clone()],
                is_acronym: true,
                confidence: 1.0,
                clause_index: clause_idx,
                reason: Some("קיצור / ראשי תיבות".to_string()),
                sheva_na_offsets: Vec::new(),
            });
            continue;
        }

        if options.only_unvocalized && has_nikud(seg) {
            output.push_str(seg);
            tokens.push(VocalizedToken {
                original: seg.clone(),
                vocalized: seg.clone(),
                is_hebrew_word: true,
                is_ambiguous: false,
                candidates: vec![seg.clone()],
                is_acronym: false,
                confidence: 1.0,
                clause_index: clause_idx,
                reason: Some("ניקוד קיים נשמר".to_string()),
                sheva_na_offsets: Vec::new(),
            });
            continue;
        }

        let empty_words: &[&str] = &[];
        let clause_words = clause_word_lists
            .get(clause_idx)
            .map_or(empty_words, Vec::as_slice);
        let ends_q = clause_has_question
            .get(clause_idx)
            .copied()
            .unwrap_or(false);
        let ctx = build_sentence_context(clause_words, pos_in_clause[idx], ends_q);

        let raw_cands = generate_candidates(cons);
        let mut ranked = rank_with_context(cons, &raw_cands, &ctx, options.mode);

        // Re-attach non-letter punctuation (e.g. ׳ or ״ when preserve_acronyms is false)
        // while guaranteeing no base character is ever dropped or added.
        let extras: Vec<(usize, char)> = {
            let mut letter_count = 0usize;
            let mut list = Vec::new();
            for ch in seg.chars() {
                if is_hebrew_letter(ch) {
                    letter_count += 1;
                } else if !is_hebrew_mark(ch) {
                    list.push((letter_count, ch));
                }
            }
            list
        };
        if !extras.is_empty() {
            ranked = ranked
                .into_iter()
                .map(|cand| {
                    let clusters = split_clusters(&cand);
                    let mut rebuilt = String::with_capacity(cand.len() + extras.len() * 3);
                    let mut extra_idx = 0usize;
                    while extra_idx < extras.len() && extras[extra_idx].0 == 0 {
                        rebuilt.push(extras[extra_idx].1);
                        extra_idx += 1;
                    }
                    for (ci, (base, marks)) in clusters.iter().enumerate() {
                        rebuilt.push(*base);
                        rebuilt.push_str(marks);
                        let after_pos = ci + 1;
                        while extra_idx < extras.len() && extras[extra_idx].0 == after_pos {
                            rebuilt.push(extras[extra_idx].1);
                            extra_idx += 1;
                        }
                    }
                    rebuilt
                })
                .collect();
        }

        let expected_base = strip_nikud(seg);
        ranked.retain(|cand| strip_nikud(cand) == expected_base);
        if !options.qamats_qatan {
            let mut seen = HashSet::new();
            ranked = ranked
                .into_iter()
                .map(|cand| fold_qamats_qatan(&cand))
                .filter(|cand| seen.insert(cand.clone()))
                .collect();
        }

        let mut chosen = ranked.first().cloned().unwrap_or_else(|| seg.clone());
        if ranked.is_empty() {
            ranked.push(seg.clone());
        }
        let sheva_na_offsets = if options.mark_sheva_na {
            detect_sheva_na_offsets(&chosen)
        } else {
            Vec::new()
        };
        if options.mark_sheva_na && options.sheva_na_mode == ShevaNaMode::Unicode05c8 {
            chosen = apply_unicode_sheva_na(&chosen, &sheva_na_offsets);
            ranked = ranked
                .into_iter()
                .map(|cand| {
                    let offs = detect_sheva_na_offsets(&cand);
                    apply_unicode_sheva_na(&cand, &offs)
                })
                .collect();
        }

        let is_ambiguous = ranked.len() > 1;
        if is_ambiguous {
            ambiguous_words += 1;
        }
        let confidence = if is_ambiguous { 0.72 } else { 0.96 };
        let reason = Some(classify_vocalization_reason(cons, &ctx, is_ambiguous));
        words_vocalized += 1;

        output.push_str(&chosen);
        tokens.push(VocalizedToken {
            original: seg.clone(),
            vocalized: chosen,
            is_hebrew_word: true,
            is_ambiguous,
            candidates: ranked,
            is_acronym: false,
            confidence,
            clause_index: clause_idx,
            reason,
            sheva_na_offsets,
        });
    }

    VocalizeResult {
        text: output,
        tokens,
        words_vocalized,
        ambiguous_words,
        acronyms_preserved,
        clauses_count,
    }
}

/// Returns candidate vocalizations for a single Hebrew word.
pub fn vocalize_word_candidates(word: &str) -> Vec<String> {
    let cons = extract_consonants(word);
    if cons.is_empty() {
        return Vec::new();
    }
    generate_candidates(&cons)
        .into_iter()
        .map(|(v, _)| v)
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn syntax_context_prefers_matching_word_shape() {
        let verb = canonicalize_hebrew("אָמַר");
        let noun = canonicalize_hebrew("אֹמֶר");
        assert!(syntax_weight(&verb, Some("לא"), None) > syntax_weight(&noun, Some("לא"), None));
        assert!(syntax_weight(&noun, Some("על"), None) > syntax_weight(&verb, Some("על"), None));
        assert!(syntax_weight(&verb, None, Some("את")) > syntax_weight(&noun, None, Some("את")));
        assert_eq!(syntax_weight(&verb, None, None), 1);
    }

    #[test]
    fn test_basic_lashon_hakodesh_vocalization() {
        let opts = NikudOptions::default();
        let res = vocalize_text("בראשית ברא אלהים את השמים ואת הארץ", &opts);
        assert!(res.words_vocalized >= 7);
        assert!(res.text.contains(&canonicalize_hebrew("בְּרֵאשִׁית")));
        assert!(res.text.contains(&canonicalize_hebrew("בָּרָא")));
        assert!(res.text.contains(&canonicalize_hebrew("אֱלֹהִים")));
        assert!(res.text.contains(&canonicalize_hebrew("אֶת")));
    }

    #[test]
    fn test_prefix_morphology_vocalization() {
        let opts = NikudOptions::default();
        let res = vocalize_text("והתורה בישראל מהשמים", &opts);
        assert!(has_nikud(&res.text));
        assert!(!res.text.contains("והתורה"));
        assert!(!res.text.contains("בישראל"));
    }

    #[test]
    fn test_ktiv_male_lookup() {
        let opts = NikudOptions::default();
        let res = vocalize_text("שולחן לימוד דיבור", &opts);
        assert_eq!(strip_nikud(&res.text), "שולחן לימוד דיבור");
        assert!(res.text.contains(&canonicalize_hebrew("שׁוּלְחָן")));
        assert!(res.text.contains(&canonicalize_hebrew("לִימּוּד")));
        assert!(res.text.contains(&canonicalize_hebrew("דִּיבּוּר")));
    }

    #[test]
    fn test_composable_prefix_suffix_and_feminine_plurals() {
        let opts = NikudOptions::default();
        let text = "ובשולחנות והפירושים מהתלמידים תשובות שאלות מצוות תורת";
        let res = vocalize_text(text, &opts);
        assert_eq!(strip_nikud(&res.text), text);
        assert!(res.text.contains(&canonicalize_hebrew("תְּשׁוּבוֹת")));
        assert!(res.text.contains(&canonicalize_hebrew("שְׁאֵלוֹת")));
        assert!(res.text.contains(&canonicalize_hebrew("מִצְווֹת")));
        assert!(res.text.contains(&canonicalize_hebrew("תּוֹרַת")));
        assert!(has_nikud(&res.text));
    }

    #[test]
    fn test_context_disambiguation_and_supplemental_lexicon() {
        let opts = NikudOptions::default();
        let res1 = vocalize_text("סוף דבר", &opts);
        assert!(res1.text.contains(&canonicalize_hebrew("סוֹף")));

        let res2 = vocalize_text("ים סוף", &opts);
        assert!(res2.text.contains(&canonicalize_hebrew("סוּף")));

        let res3 = vocalize_text("בניין ציבור סגולה זכות מציאות", &opts);
        assert_eq!(strip_nikud(&res3.text), "בניין ציבור סגולה זכות מציאות");
        assert!(res3.text.contains(&canonicalize_hebrew("בִּנְיָין")));
        assert!(res3.text.contains(&canonicalize_hebrew("צִיבּוּר")));
    }

    #[test]
    fn test_never_removes_or_adds_base_letters() {
        let mut opts = NikudOptions::default();
        let corpus = [
            "שולחן לימוד דיבור שיעור חוכמה כוח מוח",
            "ציור קיום דיון פיוט סיום חיות מיוחד",
            "בניין עניין כיוון חייב דברכם אבותיכם",
            "ובשולחנות והפירושים בשיעורים תשובות שאלות מצוות",
            "ר׳ שמעון בר יוחאי וד׳ אמות של הלכה",
        ];
        for preserve_acronyms in [true, false] {
            opts.preserve_acronyms = preserve_acronyms;
            for line in corpus {
                let res = vocalize_text(line, &opts);
                assert_eq!(
                    strip_nikud(&res.text),
                    strip_nikud(line),
                    "Base text changed for {line:?} (preserve_acronyms={preserve_acronyms})"
                );
                for tok in &res.tokens {
                    for cand in &tok.candidates {
                        assert_eq!(
                            strip_nikud(cand),
                            strip_nikud(&tok.original),
                            "Candidate {cand:?} altered base letters of {:?}",
                            tok.original
                        );
                    }
                }
            }
        }
        let rejected_check = vocalize_text("ציור קיום", &opts);
        assert!(!rejected_check.text.contains("צוּר"));
        assert!(!rejected_check.text.contains("קוּם"));
    }

    #[test]
    fn test_preserves_existing_nikud_and_acronyms() {
        let opts = NikudOptions::default();
        let res = vocalize_text("שָׁלוֹם רש״י חכם", &opts);
        assert!(res.text.contains("שָׁלוֹם"));
        assert!(res.text.contains("רש״י"));
        assert!(res.text.contains("חָכָם"));
        assert_eq!(res.words_vocalized, 1);
    }

    #[test]
    fn test_strip_nikud_roundtrip() {
        let vocalized = "בְּרֵאשִׁית בָּרָא אֱלֹהִים";
        let stripped = strip_nikud(vocalized);
        assert_eq!(stripped, "בראשית ברא אלהים");
    }

    #[test]
    fn test_candidates_and_ambiguity() {
        let cands = vocalize_word_candidates("דבר");
        assert!(cands.len() >= 2);
        assert!(cands.iter().any(|c| c == &canonicalize_hebrew("דָּבָר")));
    }

    #[test]
    fn test_qamats_qatan_marking() {
        let opts = NikudOptions::default();
        let qatan = '\u{05C7}';

        let res = vocalize_text("חכמה", &opts);
        assert!(res.text.starts_with("ח\u{05C7}"));

        let res = vocalize_text("כל", &opts);
        assert!(res.text.contains(qatan));

        let res = vocalize_text("בחכמה", &opts);
        assert!(res.tokens[0].candidates.iter().any(|c| c.contains(qatan)));

        let res = vocalize_text("צהרים", &opts);
        assert!(res.text.contains(qatan));

        let res = vocalize_text("שמרה", &opts);
        assert!(res.tokens[0].candidates.iter().all(|c| !c.contains(qatan)));
    }

    #[test]
    fn test_qamats_qatan_keeps_base_letters_and_existing_nikud() {
        let opts = NikudOptions::default();
        let line = "חכמה כל אזנו מרדכי צהרים קרבן";
        let res = vocalize_text(line, &opts);
        assert_eq!(strip_nikud(&res.text), strip_nikud(line));

        let kept = vocalize_text("חָכְמָה", &opts);
        assert_eq!(kept.text, "חָכְמָה");
    }

    #[test]
    fn test_qamats_qatan_option_off_folds_to_qamats() {
        let opts = NikudOptions {
            qamats_qatan: false,
            ..NikudOptions::default()
        };
        let res = vocalize_text("חכמה כל צהרים", &opts);
        assert!(!res.text.contains('\u{05C7}'));
        for tok in &res.tokens {
            let unique: HashSet<&String> = tok.candidates.iter().collect();
            assert_eq!(unique.len(), tok.candidates.len());
            assert!(tok.candidates.iter().all(|c| !c.contains('\u{05C7}')));
        }
    }

    #[test]
    fn test_qamats_qatan_table_is_well_formed() {
        for (key, &idx) in qatan_forms() {
            let clusters = split_clusters(key);
            assert!(clusters[idx].1.contains('\u{05B8}'), "{key:?}");
        }
        assert!(eq_canon(
            &mark_qamats_qatan(&canonicalize_hebrew("כָּל")),
            "כָּל"
        ));
    }

    #[test]
    fn test_supplemental_lexicon_invariant() {
        for &(cons, entries) in SUPPLEMENTAL_LEXICON {
            for &(voc, _) in entries {
                assert_eq!(
                    extract_consonants(voc),
                    cons,
                    "Supplemental entry {voc:?} must match consonants {cons:?}"
                );
            }
        }
    }

    #[test]
    fn test_construct_and_clause_context_disambiguation() {
        let opts = NikudOptions::default();

        let smichut_cases = [
            ("בית המדרש", &["בֵּית", "הַמִּדְרָשׁ"][..]),
            ("בבית המדרש", &["בְּבֵית", "הַמִּדְרָשׁ"]),
            ("לבית המדרש", &["לְבֵית", "הַמִּדְרָשׁ"]),
            ("מבית המדרש", &["מִבֵּית", "הַמִּדְרָשׁ"]),
            ("ובית המדרש", &["וּבֵית", "הַמִּדְרָשׁ"]),
            ("בית הכנסת", &["בֵּית", "הַכְּנֶסֶת"]),
            ("בית הדין", &["בֵּית", "הַדִּין"]),
            ("שני לוחות", &["שְׁנֵי", "לוּחוֹת"]),
            ("ספרי קודש", &["סִפְרֵי", "קוֹדֶשׁ"]),
            ("שבת קודש", &["שַׁבַּת", "קוֹדֶשׁ"]),
            ("שלום בית", &["שְׁלוֹם", "בַּיִת"]),
            ("חי העולמים", &["חֵי", "הָעוֹלָמִים"]),
            ("שמע ישראל", &["שְׁמַע", "יִשְׂרָאֵל"]),
            ("לספר תורה", &["לְסֵפֶר", "תּוֹרָה"]),
        ];
        for (input, expected_parts) in smichut_cases {
            let res = vocalize_text(input, &opts);
            assert_eq!(strip_nikud(&res.text), input);
            for part in expected_parts {
                let canon = canonicalize_hebrew(part);
                assert!(
                    res.text.contains(&canon),
                    "Expected {part:?} ({canon:?}) in {input:?}, got {:?}",
                    res.text
                );
            }
        }

        // Absolute vs construct + sentence boundary checks
        let abs1 = vocalize_text("בניתי בית גדול", &opts);
        assert!(abs1.text.contains(&canonicalize_hebrew("בַּיִת")));
        assert!(!abs1.text.contains(&canonicalize_hebrew("בֵּית")));

        let abs2 = vocalize_text("בניתי בית. המדרש רחוק", &opts);
        assert!(abs2.text.contains(&canonicalize_hebrew("בַּיִת.")));
        assert!(!abs2.text.contains(&canonicalize_hebrew("בֵּית.")));

        let abs3 = vocalize_text("הוא יושב בבית הזה", &opts);
        assert!(abs3.text.contains(&canonicalize_hebrew("בַּבַּיִת")));

        let abs4 = vocalize_text("יום שני ואל חי", &opts);
        assert!(abs4.text.contains(&canonicalize_hebrew("שֵׁנִי")));
        assert!(abs4.text.contains(&canonicalize_hebrew("חַי")));
    }

    #[test]
    fn test_acronyms_dotted_and_torah_citations_preserved() {
        let opts = NikudOptions::default();
        let input = "עיין ב״ב ע״ג ע״א, פ״א מהלכות שכנים ה״י, וכו' או א.ב. ור' משה.";
        let res = vocalize_text(input, &opts);
        assert!(res.text.contains("ב״ב"));
        assert!(res.text.contains("ע״ג"));
        assert!(res.text.contains("ע״א"));
        assert!(res.text.contains("פ״א"));
        assert!(res.text.contains("ה״י"));
        assert!(res.text.contains("וכו'"));
        assert!(res.text.contains("א.ב"));
        assert!(res.text.contains("ר'"));
        assert!(res.acronyms_preserved >= 6);
        assert!(res.clauses_count >= 2);
    }

    #[test]
    fn test_discourse_clause_splitting_and_sheva_na_modes() {
        let mut exceptions = HashMap::new();
        exceptions.insert("תורני".to_string(), "תּוֹרָנִי".to_string());
        let opts = NikudOptions {
            mark_sheva_na: true,
            sheva_na_mode: ShevaNaMode::Ss06,
            exceptions,
            ..NikudOptions::default()
        };
        let res = vocalize_text("שלום בית ואז בראשית תורני", &opts);
        assert!(res.clauses_count >= 2);
        assert!(res.text.contains(&canonicalize_hebrew("תּוֹרָנִי")));
        let bereishit = res.tokens.iter().find(|t| t.original == "בראשית").unwrap();
        assert!(!bereishit.sheva_na_offsets.is_empty());
        assert!(!bereishit.vocalized.contains('\u{05C8}'));

        let opts_uni = NikudOptions {
            mark_sheva_na: true,
            sheva_na_mode: ShevaNaMode::Unicode05c8,
            ..NikudOptions::default()
        };
        let res_uni = vocalize_text("בראשית", &opts_uni);
        assert!(res_uni.text.contains('\u{05C8}'));
    }

    #[test]
    fn test_aramaic_and_modern_lexicon_invariant() {
        for (name, table) in [
            ("ARAMAIC_LEXICON", ARAMAIC_LEXICON),
            ("MODERN_HEBREW_LEXICON", MODERN_HEBREW_LEXICON),
        ] {
            let mut seen = HashSet::new();
            for &(cons, entries) in table {
                assert!(seen.insert(cons), "Duplicate key {cons:?} in {name}");
                for &(voc, _) in entries {
                    assert_eq!(
                        extract_consonants(voc),
                        cons,
                        "{name} entry {voc:?} must match consonants {cons:?}"
                    );
                }
            }
        }
    }

    #[test]
    fn test_aramaic_vocabulary_and_sentence_context() {
        let opts = NikudOptions::default();
        let res = vocalize_text("מאי קאמר תנא איכא תיובתא פשיטא דאורייתא", &opts);
        assert_eq!(
            strip_nikud(&res.text),
            "מאי קאמר תנא איכא תיובתא פשיטא דאורייתא"
        );
        for expected in ["מַאי", "קָאָמַר", "אִיכָּא", "תְּיוּבְתָּא", "פְּשִׁיטָא"]
        {
            assert!(
                res.text.contains(&canonicalize_hebrew(expected)),
                "Expected {expected:?} in {:?}",
                res.text
            );
        }
        assert!(res
            .tokens
            .iter()
            .any(|t| { t.reason.as_deref().is_some_and(|r| r.contains("ארמי")) }));
    }

    #[test]
    fn test_modern_hebrew_vocabulary() {
        let opts = NikudOptions::default();
        let res = vocalize_text("אפשר לקבוע פגישה במשרד לאחר בדיקת הממשלה והחברה", &opts);
        assert_eq!(
            strip_nikud(&res.text),
            "אפשר לקבוע פגישה במשרד לאחר בדיקת הממשלה והחברה"
        );
        assert!(res.text.contains(&canonicalize_hebrew("אֶפְשָׁר")));
        assert!(res.text.contains(&canonicalize_hebrew("פְּגִישָׁה")));
        assert!(res.text.contains(&canonicalize_hebrew("בְּמִשְׂרָד")));
    }

    #[test]
    fn test_homograph_disambiguation_by_sentence_context() {
        let opts = NikudOptions::default();
        let cases = [
            ("חוסר שנה עמוקה", "שֵׁנָה"),
            ("שנה טובה ומתוקה", "שָׁנָה"),
            ("ספר חדש לגמרי", "חָדָשׁ"),
            ("ראש חדש אב", "חֹדֶשׁ"),
            ("כוס חלב טרי", "חָלָב"),
            ("איסור חלב ודם", "חֵלֶב"),
            ("בקבוק שמן זית", "שֶׁמֶן"),
            ("איש שמן מאוד", "שָׁמֵן"),
            ("כבד את אביך", "כַּבֵּד"),
            ("ספר ישן מאוד", "סֵפֶר"),
            ("סבא ספר לנו מעשה", "סִפֵּר"),
            ("הוא ישן טוב בלילה", "יָשֵׁן"),
            ("מחשב ישן", "יָשָׁן"),
            ("הוא פתח את הדלת", "פָּתַח"),
            ("על פתח הבית", "פֶּתַח"),
            ("שכר ועונש", "שָׂכָר"),
            ("יין ושכר", "שֵׁכָר"),
            ("זכר צדיק לברכה", "זֵכֶר"),
            ("שער ראשו לבן", "שֵׂעָר"),
            ("יש אכל טעים", "אֹכֶל"),
            ("אב בית הדין", "אַב"),
            ("איש בר דעת", "בַּר"),
            ("הדבר מותר וחייב", "מוּתָּר"),
        ];
        for (input, expected) in cases {
            let res = vocalize_text(input, &opts);
            assert_eq!(strip_nikud(&res.text), input);
            assert!(
                res.text.contains(&canonicalize_hebrew(expected)),
                "Expected {expected:?} in {:?} for input {input:?}",
                res.text
            );
        }
    }

    #[test]
    fn test_oov_aramaic_and_modern_fallback_patterns() {
        let opts = NikudOptions::default();
        let corpus = [
            "קברנותא",
            "גברתיות",
            "בסטיונין",
            "פולחנא",
            "דיווחון",
            "גרפית",
        ];
        for word in corpus {
            let res = vocalize_text(word, &opts);
            assert_eq!(strip_nikud(&res.text), word);
            assert!(has_nikud(&res.text), "Expected nikud for {word:?}");
        }
    }
}
