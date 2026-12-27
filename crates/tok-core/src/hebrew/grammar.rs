//! Vocalization by verb pattern (binyan / mishkal) for words missing from the lexicon.
//!
//! Only sound (strong) roots in patterns that carry distinctive letters are
//! analyzed. Anything else returns `None` so the caller can fall back.

use crate::normalizer::canonicalize_hebrew;

/// `1 2 3` are root letters; `+` marks a root letter after a closed syllable
/// (takes dagesh lene), `*` one that takes dagesh forte.
const TEMPLATES: &[&str] = &[
    // Hitpa'el
    "הִתְ+1ַ*2ֵ3",
    "הִתְ+1ַ*2ְ3וּ",
    "הִתְ+1ַ*2ְ3ָה",
    "הִתְ+1ַ*2ַ3ְתִּי",
    "הִתְ+1ַ*2ַ3ְתָּ",
    "הִתְ+1ַ*2ַ3ְנוּ",
    "הִתְ+1ַ*2ַ3ְתֶּם",
    "מִתְ+1ַ*2ֵ3",
    "יִתְ+1ַ*2ֵ3",
    "יִתְ+1ַ*2ְ3וּ",
    "תִּתְ+1ַ*2ֵ3",
    "תִּתְ+1ַ*2ְ3וּ",
    "נִתְ+1ַ*2ֵ3",
    "אֶתְ+1ַ*2ֵ3",
    "לְהִתְ+1ַ*2ֵ3",
    "מִתְ+1ַ*2ְ3ִים",
    "מִתְ+1ַ*2ְ3וֹת",
    "מִתְ+1ַ*2ֶ3ֶת",
    "הִתְ+1ַ*2ְ3וּת",
    // Hif'il
    "הִ1ְ+2ִי3",
    "הִ1ְ+2ִי3ָה",
    "הִ1ְ+2ִי3וּ",
    "הִ1ְ+2ַ3ְתִּי",
    "הִ1ְ+2ַ3ְנוּ",
    "הִ1ְ+2ַ3ְתֶּם",
    "מַ1ְ+2ִי3",
    "מַ1ְ+2ִי3ָה",
    "מַ1ְ+2ִי3ִים",
    "מַ1ְ+2ִי3וֹת",
    "לְהַ1ְ+2ִי3",
    "יַ1ְ+2ִי3",
    "יַ1ְ+2ִי3וּ",
    "תַּ1ְ+2ִי3",
    "תַּ1ְ+2ִי3וּ",
    "נַ1ְ+2ִי3",
    "אַ1ְ+2ִי3",
    "הַ1ְ+2ָ3ָה",
    "הַ1ְ+2ָ3וֹת",
    // Huf'al (Ktiv Male)
    "הוּ1ְ+2ַ3",
    "הוּ1ְ+2ְ3ָה",
    "הוּ1ְ+2ְ3וּ",
    "מוּ1ְ+2ָ3",
    "מוּ1ְ+2ֶ3ֶת",
    "מוּ1ְ+2ָ3ִים",
    "מוּ1ְ+2ָ3וֹת",
    // Pu'al (Ktiv Male)
    "מְ+1וּ*2ָ3",
    "מְ+1וּ*2ֶ3ֶת",
    "מְ+1וּ*2ָ3ִים",
    "מְ+1וּ*2ָ3וֹת",
    // Nif'al
    "לְהִי*1ָ2ֵ3",
    "לְהִ*1ָ2ֵ3",
    "נִ1ְ+2ַ3ְתִּי",
    "נִ1ְ+2ַ3ְנוּ",
    "נִ1ְ+2ַ3ְתֶּם",
    "נִ1ְ+2ְ3וּ",
    "נִ1ְ+2ְ3ָה",
    "נִ1ְ+2ָ3ִים",
    "נִ1ְ+2ָ3וֹת",
    "נִ1ְ+2ֶ3ֶת",
    // Nominal mishkalim
    "תַּ1ְ+2ִי3ִים",
    "תַּ1ְ+2ִי3וֹת",
    "1ִי*2וּ3ִים",
    "1ִי*2וּ3וֹת",
    "1ִי*2וּ3",
    "1ְ2ִי3ָה",
    "1ְ2ִי3וֹת",
    // Pa'al
    "1ָ2ַ3ְתִּי",
    "1ָ2ַ3ְתָּ",
    "1ָ2ַ3ְנוּ",
    "1ְ2ַ3ְתֶּם",
    "1ְ2ַ3ְתֶּן",
    "לִ1ְ+2וֹ3",
    "אֶ1ְ+2וֹ3",
    "יִ1ְ+2וֹ3",
    "תִּ1ְ+2וֹ3",
    "נִ1ְ+2וֹ3",
    "יִ1ְ+2ְ3וּ",
    "תִּ1ְ+2ְ3וּ",
    "1וֹ2ֵ3",
    "1וֹ2ְ3ִים",
    "1וֹ2ְ3וֹת",
    "1וֹ2ֶ3ֶת",
    // Passive participle
    "1ָ2וּ3",
    "1ְ2וּ3ִים",
    "1ְ2וּ3ָה",
];

const DAGESH: char = '\u{05BC}';
const SHIN_DOT: char = '\u{05C1}';

fn is_letter(c: char) -> bool {
    ('\u{05D0}'..='\u{05EA}').contains(&c)
}

fn strong_root(root: [char; 3]) -> bool {
    !"אהוחינע".contains(root[0]) && !"אהוחיער".contains(root[1]) && !"אהוחיע".contains(root[2])
}

/// In hitpa'el a leading sibilant swaps places with the prefix tav
/// (and the tav becomes tet after tsadi, dalet after zayin).
fn metathesis(template: &str, first: char) -> Option<(String, char)> {
    let tav = match first {
        'ס' | 'ש' => 'ת',
        'צ' => 'ט',
        'ז' => 'ד',
        _ => return None,
    };
    let start = template.find("תְ+1")?;
    let (head, tail) = template.split_at(start);
    let tail = &tail["תְ+1".len()..];
    let vowel: String = tail
        .chars()
        .take_while(|c| !is_letter(*c) && *c != '*')
        .collect();
    let rest = &tail[vowel.len()..];
    // Tet takes no dagesh lene; tav and dalet do.
    let lene = if tav == 'ט' { "" } else { "\u{05BC}" };
    let dot = if first == 'ש' { "\u{05C1}" } else { "" };
    Some((format!("{head}{first}{dot}ְ{tav}{lene}{vowel}{rest}"), tav))
}

fn match_template(template: &str, word: &[char]) -> Option<[char; 3]> {
    let skeleton: Vec<char> = template
        .chars()
        .filter(|&c| is_letter(c) || ('1'..='3').contains(&c))
        .collect();
    if skeleton.len() != word.len() {
        return None;
    }
    let mut root = ['\0'; 3];
    for (&slot, &letter) in skeleton.iter().zip(word) {
        match slot {
            '1'..='3' => root[slot as usize - '1' as usize] = medial(letter),
            _ if slot == letter => {}
            _ => return None,
        }
    }
    Some(root)
}

fn medial(c: char) -> char {
    match c {
        'ך' => 'כ',
        'ם' => 'מ',
        'ן' => 'נ',
        'ף' => 'פ',
        'ץ' => 'צ',
        other => other,
    }
}

fn render(template: &str, word: &[char]) -> String {
    let mut out = String::new();
    let mut letters = word.iter();
    let (mut lene, mut forte, mut index) = (false, false, 0usize);
    for c in template.chars() {
        match c {
            '+' => lene = true,
            '*' => forte = true,
            c if is_letter(c) || ('1'..='3').contains(&c) => {
                let Some(&letter) = letters.next() else {
                    break;
                };
                out.push(letter);
                if letter == 'ש' && ('1'..='3').contains(&c) {
                    out.push(SHIN_DOT);
                }
                let initial = index == 0 && "בגדכפת".contains(letter);
                let takes_forte = forte && !"אהחער".contains(letter);
                if takes_forte || initial || (lene && "בגדכפת".contains(letter)) {
                    out.push(DAGESH);
                }
                (lene, forte) = (false, false);
                index += 1;
            }
            mark => out.push(mark),
        }
    }
    if out.ends_with('ך') {
        out.push('\u{05B0}');
    }
    canonicalize_hebrew(&out)
}

/// Returns the vocalized form when a pattern cleanly explains the word.
pub fn analyze(consonants: &str) -> Option<String> {
    let word: Vec<char> = consonants.chars().collect();
    let mut found: Option<String> = None;
    // Templates are ordered from most to least distinctive prefix.
    for template in TEMPLATES {
        let direct = match_template(template, &word)
            .filter(|&root| {
                strong_root(root) && (!"סשצז".contains(root[0]) || !template.contains("תְ+1"))
            })
            .map(|_| render(template, &word));
        let swapped = || {
            "סשצז".chars().find_map(|first| {
                let (changed, _) = metathesis(template, first)?;
                // The sibilant is literal here, so restore it as the first radical.
                let mut root = match_template(&changed, &word)?;
                root[0] = first;
                strong_root(root).then(|| render(&changed, &word))
            })
        };
        if let Some(voc) = direct.or_else(swapped) {
            found = Some(voc);
            break;
        }
    }
    found
}

/// Like [`analyze`], but only for openings that are very unlikely to be a stack of
/// proclitics (hitpa'el, sibilant metathesis, `לה`), so the result may outrank prefix stripping.
pub fn analyze_distinctive(consonants: &str) -> Option<String> {
    let long = consonants.chars().count() >= 5;
    let opens = [
        "הת", "מת", "לה", "הסת", "הצט", "הזד", "השת", "מסת", "מצט", "מזד", "משת",
    ]
    .iter()
    .any(|p| consonants.starts_with(p));
    (long && opens).then(|| analyze(consonants)).flatten()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn check(word: &str, expected: &str) {
        assert_eq!(analyze(word), Some(canonicalize_hebrew(expected)), "{word}");
    }

    #[test]
    fn vocalizes_by_pattern() {
        check("התלבש", "הִתְלַבֵּשׁ");
        check("התלבשו", "הִתְלַבְּשׁוּ");
        check("מתרגשים", "מִתְרַגְּשִׁים");
        check("מתקדמים", "מִתְקַדְּמִים");
        check("הסתפק", "הִסְתַּפֵּק");
        check("הצטדק", "הִצְטַדֵּק");
        check("הזדקנות", "הִזְדַּקְּנוּת");
        check("הגדיל", "הִגְדִּיל");
        check("הגדילו", "הִגְדִּילוּ");
        check("הסברה", "הַסְבָּרָה");
        check("להסביר", "לְהַסְבִּיר");
        check("להישמר", "לְהִישָּׁמֵר");
        check("נשמרנו", "נִשְׁמַרְנוּ");
        check("מוסבר", "מוּסְבָּר");
        check("מסודרים", "מְסוּדָּרִים");
        check("כתבתי", "כָּתַבְתִּי");
        check("לשמור", "לִשְׁמוֹר");
        check("שמירה", "שְׁמִירָה");
        check("סגורה", "סְגוּרָה");
    }

    #[test]
    fn declines_weak_roots_and_bare_words() {
        assert_eq!(analyze("כתב"), None);
        assert_eq!(analyze("הגיע"), None);
        assert_eq!(analyze("בנה"), None);
    }
}
