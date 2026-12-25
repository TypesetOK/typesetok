//! Hebrew, Torah, and Multilingual Hyphenation Engine.
//!
//! Provides:
//! - Strict grapheme-cluster protection so Hebrew base letters are never separated
//!   from niqqud (`U+05B0..=U+05C7`) or taamim (`U+0591..=U+05AF`).
//! - Sacred-name (Shemot Kodesh) and Torah acronym (gershayim/geresh) protection.
//! - Configurable [`HyphenationPolicy`] (`Off`, `MaqafOnly`, `MorphologicalSyllabic`).

use tok_core::styles::HyphenationPolicy;

/// A candidate hyphenation breakpoint inside a word.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct HyphenationPoint {
    /// UTF-8 byte offset within the word where the split may occur.
    pub byte_offset: usize,
    /// True when breaking here requires inserting a visible hyphen/maqaf glyph.
    /// False for explicit maqaf (`U+05BE`) or ASCII hyphen (`-`) already in the word.
    pub needs_hyphen_glyph: bool,
    /// Knuth-Plass penalty cost for breaking at this point.
    pub penalty: f32,
}

/// Returns true for combining marks (Hebrew taamim, niqqud, meteg, shin/sin dots,
/// and general Unicode combining diacritics) that must stay attached to their base character.
pub fn is_combining_mark(ch: char) -> bool {
    let cp = ch as u32;
    matches!(
        cp,
        0x0300..=0x036F
            | 0x0591..=0x05BD
            | 0x05BF
            | 0x05C1..=0x05C2
            | 0x05C4..=0x05C5
            | 0x05C7..=0x05C9
            | 0xFE20..=0xFE2F
    )
}

/// Returns true if `ch` is a Hebrew letter (`U+05D0..=U+05EA`).
pub fn is_hebrew_letter(ch: char) -> bool {
    ('\u{05D0}'..='\u{05EA}').contains(&ch)
}

/// Strips niqqud, taamim, and punctuation from a word to inspect its consonantal skeleton.
fn strip_marks_for_sacred_check(word: &str) -> String {
    word.chars().filter(|&c| is_hebrew_letter(c)).collect()
}

/// Returns true if `word` is a sacred name (Shem Kodesh) or a Torah acronym/abbreviation
/// (containing geresh/gershayim) that must never be hyphenated or split across lines.
pub fn is_protected_sacred_or_acronym(word: &str) -> bool {
    if word.contains('\u{05F4}') || word.contains('\u{05F3}') || word.contains('"') {
        return true;
    }
    let skeleton = strip_marks_for_sacred_check(word);
    if skeleton.is_empty() {
        return false;
    }
    const SACRED_ROOTS: &[&str] = &["יהוה", "אלהים", "אלוהים", "אדני", "שדי", "צבאות", "אהיה"];
    if SACRED_ROOTS.contains(&skeleton.as_str()) {
        return true;
    }
    // Check single-letter or two-letter Hebrew prefixes attached to a sacred name.
    let chars: Vec<char> = skeleton.chars().collect();
    for skip in 1..=2 {
        if chars.len() > skip {
            let tail: String = chars[skip..].iter().collect();
            if SACRED_ROOTS.contains(&tail.as_str()) {
                return true;
            }
        }
    }
    false
}

/// Returns UTF-8 byte offsets of grapheme cluster starts in `word`.
fn grapheme_starts(word: &str) -> Vec<usize> {
    let mut starts = Vec::new();
    for (idx, ch) in word.char_indices() {
        if !is_combining_mark(ch) {
            starts.push(idx);
        }
    }
    starts
}

/// Finds legal hyphenation points in a Hebrew/Torah word according to `policy`.
/// Never breaks inside a grapheme cluster (base letter + niqqud + taamim) and
/// never breaks sacred names or Torah acronyms.
pub fn find_hebrew_hyphenation_points(
    word: &str,
    policy: HyphenationPolicy,
) -> Vec<HyphenationPoint> {
    if policy == HyphenationPolicy::Off || word.is_empty() {
        return Vec::new();
    }
    if is_protected_sacred_or_acronym(word) {
        return Vec::new();
    }

    let mut points = Vec::new();

    // 1. Explicit maqaf (U+05BE) and soft hyphen (U+00AD) breakpoints.
    for (idx, ch) in word.char_indices() {
        if ch == '\u{05BE}' {
            let after = idx + ch.len_utf8();
            if after < word.len() && idx > 0 {
                points.push(HyphenationPoint {
                    byte_offset: after,
                    needs_hyphen_glyph: false,
                    penalty: 35.0,
                });
            }
        } else if ch == '\u{00AD}' {
            let after = idx + ch.len_utf8();
            if after < word.len() && idx > 0 {
                points.push(HyphenationPoint {
                    byte_offset: after,
                    needs_hyphen_glyph: true,
                    penalty: 40.0,
                });
            }
        }
    }

    if policy == HyphenationPolicy::MaqafOnly {
        return points;
    }

    // 2. Morphological & syllabic breakpoints for long Hebrew words (>= 7 base letters).
    let starts = grapheme_starts(word);
    let base_chars: Vec<char> = starts
        .iter()
        .filter_map(|&off| word[off..].chars().next())
        .collect();
    if base_chars.len() < 7 || !base_chars.iter().all(|&c| is_hebrew_letter(c)) {
        return points;
    }

    // Common Hebrew prefixes (בכל"ם / מש"ה / ו + prefix).
    let prefix_len = if base_chars.len() >= 6
        && matches!(
            (base_chars[0], base_chars[1]),
            ('ו', 'ה' | 'ב' | 'ל' | 'מ' | 'כ' | 'ש')
                | ('ש', 'ה' | 'ב' | 'ל' | 'מ')
                | ('מ', 'ה')
                | ('ל', 'ה')
                | ('ב', 'ה')
                | ('כ', 'ה')
        ) {
        Some(2)
    } else if base_chars.len() >= 5
        && matches!(base_chars[0], 'ב' | 'ה' | 'ו' | 'כ' | 'ל' | 'מ' | 'ש')
    {
        Some(1)
    } else {
        None
    };

    if let Some(plen) = prefix_len {
        if base_chars.len() - plen >= 4 {
            let off = starts[plen];
            if !points.iter().any(|p| p.byte_offset == off) {
                points.push(HyphenationPoint {
                    byte_offset: off,
                    needs_hyphen_glyph: true,
                    penalty: 55.0,
                });
            }
        }
    }

    // Syllabic breaks after mater lectionis (ו / י) in the interior of long words.
    let min_left = 3usize;
    let min_right = 3usize;
    for i in min_left..=(base_chars.len().saturating_sub(min_right)) {
        if i > 0 && matches!(base_chars[i - 1], 'ו' | 'י') {
            let off = starts[i];
            if !points.iter().any(|p| p.byte_offset == off) {
                points.push(HyphenationPoint {
                    byte_offset: off,
                    needs_hyphen_glyph: true,
                    penalty: 65.0,
                });
            }
        }
    }

    points.sort_by_key(|p| p.byte_offset);
    points
}

/// Core Liang/TeX hyphenation patterns for Latin-script runs (odd digits allow breaks,
/// even digits inhibit breaks).
const LATIN_TEX_PATTERNS: &[&str] = &[
    ".ach4", ".ad4der", ".anti1", ".auto1", ".bi1", ".co2", ".con1", ".de1", ".dis1", ".en1",
    ".ex1", ".in1", ".inter1", ".mis1", ".non1", ".over1", ".pre1", ".pro1", ".re1", ".sub1",
    ".super1", ".trans1", ".un1", ".under1", "1ba", "1be", "1bi", "1bo", "1bu", "1by", "1ca",
    "1ce", "1ci", "1co", "1cu", "1cy", "1da", "1de", "1di", "1do", "1du", "1dy", "1fa", "1fe",
    "1fi", "1fo", "1fu", "1fy", "1ga", "1ge", "1gi", "1go", "1gu", "1gy", "1ha", "1he", "1hi",
    "1ho", "1hu", "1hy", "1ja", "1je", "1ji", "1jo", "1ju", "1ka", "1ke", "1ki", "1ko", "1ku",
    "1la", "1le", "1li", "1lo", "1lu", "1ly", "1ma", "1me", "1mi", "1mo", "1mu", "1my", "1na",
    "1ne", "1ni", "1no", "1nu", "1ny", "1pa", "1pe", "1pi", "1po", "1pu", "1py", "1qu", "1ra",
    "1re", "1ri", "1ro", "1ru", "1ry", "1sa", "1se", "1si", "1so", "1su", "1sy", "1ta", "1te",
    "1ti", "1to", "1tu", "1ty", "1va", "1ve", "1vi", "1vo", "1vu", "1wa", "1we", "1wi", "1wo",
    "1wu", "1za", "1ze", "1zi", "1zo", "1zu", "2tion", "2sion", "2ment", "2ness", "2able", "2ible",
    "2ing.", "2ed.", "2er.", "2ly.", "2ful.", "2less.", "2ous.", "2ic.", "2al.", "4e.", "4s.",
    "2bl", "2br", "2ch", "2ck", "2cl", "2cr", "2dr", "2fl", "2fr", "2gh", "2gl", "2gr", "2ng",
    "2ph", "2pl", "2pr", "2sc", "2sh", "2sk", "2sl", "2sm", "2sn", "2sp", "2st", "2sw", "2th",
    "2tr", "2tw", "2wh", "2wr",
];

fn parse_liang_pattern(pat: &str) -> (String, Vec<u8>) {
    let mut letters = String::new();
    let mut levels = Vec::new();
    let mut pending_digit = 0u8;
    for ch in pat.chars() {
        if let Some(d) = ch.to_digit(10) {
            pending_digit = d as u8;
        } else {
            levels.push(pending_digit);
            pending_digit = 0;
            letters.push(ch);
        }
    }
    levels.push(pending_digit);
    (letters, levels)
}

/// Finds legal hyphenation points in a Latin-script word using Liang/TeX patterns
/// plus explicit `-` and `U+00AD` (Soft Hyphen).
pub fn find_latin_hyphenation_points(
    word: &str,
    policy: HyphenationPolicy,
) -> Vec<HyphenationPoint> {
    if policy == HyphenationPolicy::Off || word.is_empty() {
        return Vec::new();
    }

    let mut points = Vec::new();
    for (idx, ch) in word.char_indices() {
        if ch == '-' {
            let after = idx + ch.len_utf8();
            if idx > 0 && after < word.len() {
                points.push(HyphenationPoint {
                    byte_offset: after,
                    needs_hyphen_glyph: false,
                    penalty: 35.0,
                });
            }
        } else if ch == '\u{00AD}' {
            let after = idx + ch.len_utf8();
            if idx > 0 && after < word.len() {
                points.push(HyphenationPoint {
                    byte_offset: after,
                    needs_hyphen_glyph: true,
                    penalty: 40.0,
                });
            }
        }
    }

    if policy == HyphenationPolicy::MaqafOnly {
        return points;
    }

    let char_offsets: Vec<(usize, char)> = word.char_indices().collect();
    if char_offsets.len() < 5 || !char_offsets.iter().all(|&(_, c)| c.is_ascii_alphabetic()) {
        return points;
    }

    let lower: String = word.to_ascii_lowercase();
    let padded = format!(".{lower}.");
    let padded_chars: Vec<char> = padded.chars().collect();
    let mut scores = vec![0u8; padded_chars.len() + 1];

    for pat in LATIN_TEX_PATTERNS {
        let (letters, levels) = parse_liang_pattern(pat);
        let pat_chars: Vec<char> = letters.chars().collect();
        if pat_chars.len() > padded_chars.len() {
            continue;
        }
        for start in 0..=(padded_chars.len() - pat_chars.len()) {
            if padded_chars[start..start + pat_chars.len()] == pat_chars[..] {
                for (k, &lvl) in levels.iter().enumerate() {
                    if start + k < scores.len() {
                        scores[start + k] = scores[start + k].max(lvl);
                    }
                }
            }
        }
    }

    // `padded` has a leading '.' at index 0, so word char `i` is at `padded_chars[i + 1]`.
    // Left minimum = 2 chars, right minimum = 3 chars.
    let n = char_offsets.len();
    for (i, &(byte_off, _)) in char_offsets
        .iter()
        .enumerate()
        .take(n.saturating_sub(3) + 1)
        .skip(2)
    {
        let score_idx = i + 1;
        if score_idx < scores.len()
            && scores[score_idx] % 2 == 1
            && !points.iter().any(|p| p.byte_offset == byte_off)
        {
            points.push(HyphenationPoint {
                byte_offset: byte_off,
                needs_hyphen_glyph: true,
                penalty: 50.0,
            });
        }
    }

    points.sort_by_key(|p| p.byte_offset);
    points
}

/// Multilingual hyphenation entry point: dispatches to Hebrew/Torah or Latin/TeX
/// hyphenation, always honoring `U+00AD` (Soft Hyphen) across all scripts.
pub fn find_hyphenation_points(word: &str, policy: HyphenationPolicy) -> Vec<HyphenationPoint> {
    if policy == HyphenationPolicy::Off || word.is_empty() {
        return Vec::new();
    }
    if word.chars().any(is_hebrew_letter) {
        find_hebrew_hyphenation_points(word, policy)
    } else {
        find_latin_hyphenation_points(word, policy)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn off_policy_and_empty_return_no_points() {
        assert!(find_hyphenation_points("בראשית", HyphenationPolicy::Off).is_empty());
        assert!(find_hyphenation_points("", HyphenationPolicy::MorphologicalSyllabic).is_empty());
    }

    #[test]
    fn sacred_names_and_acronyms_are_never_hyphenated() {
        assert!(is_protected_sacred_or_acronym("אלוהים"));
        assert!(is_protected_sacred_or_acronym("באלהים"));
        assert!(is_protected_sacred_or_acronym("רש״י"));
        assert!(
            find_hyphenation_points("רש״י", HyphenationPolicy::MorphologicalSyllabic).is_empty()
        );
        assert!(
            find_hyphenation_points("אֱלֹהִים", HyphenationPolicy::MorphologicalSyllabic).is_empty()
        );
    }

    #[test]
    fn maqaf_only_splits_after_maqaf_and_never_splits_combining_marks() {
        let word = "וַיְהִי־אוֹר";
        let pts = find_hyphenation_points(word, HyphenationPolicy::MaqafOnly);
        assert_eq!(pts.len(), 1);
        assert!(!pts[0].needs_hyphen_glyph);
        assert_eq!(&word[..pts[0].byte_offset], "וַיְהִי־");
        assert_eq!(&word[pts[0].byte_offset..], "אוֹר");
    }

    #[test]
    fn latin_soft_hyphen_and_syllabic_patterns_work() {
        let soft = "inter\u{00AD}national";
        let pts = find_hyphenation_points(soft, HyphenationPolicy::MaqafOnly);
        assert!(pts
            .iter()
            .any(|p| p.needs_hyphen_glyph && p.byte_offset == "inter\u{00AD}".len()));

        let morph = find_hyphenation_points("typography", HyphenationPolicy::MorphologicalSyllabic);
        assert!(!morph.is_empty());
        assert!(morph.iter().all(|p| soft.is_char_boundary(p.byte_offset)
            || "typography".is_char_boundary(p.byte_offset)));
    }
}
