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
            | 0x05C7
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
    const SACRED_ROOTS: &[&str] = &[
        "יהוה",
        "אלהים",
        "אלוהים",
        "אדני",
        "שדי",
        "צבאות",
        "אהיה",
    ];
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
