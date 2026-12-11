//! Rule-based & Lexicon-driven Hebrew and Lashon HaKodesh Nikud (Vocalization) Engine.
//!
//! Zero-AI, 100% offline, deterministic vocalization combining:
//! 1. Embedded frequency-ranked Tanakh + Lashon HaKodesh + Modern Hebrew lexicon (~40,400+ roots/forms)
//! 2. Ktiv Male -> Ktiv Chaser normalization matching
//! 3. Morphological prefix (`מש"ה וכל"ב` + `ד'`) & suffix analyzer with authentic Hebrew phonology
//! 4. Deterministic bigram/context disambiguation for homographs
//! 5. Canonical Masoretic/SBL combining mark ordering via `canonicalize_hebrew`

use crate::normalizer::canonicalize_hebrew;
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};
use std::sync::OnceLock;

const LEXICON_TSV: &str = include_str!("../../data/nikud_lexicon.tsv");

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub enum NikudMode {
    #[default]
    LashonHaKodesh,
    ModernHebrew,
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
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VocalizeResult {
    pub text: String,
    pub tokens: Vec<VocalizedToken>,
    pub words_vocalized: usize,
    pub ambiguous_words: usize,
}

type LexiconMap = HashMap<String, Vec<(String, u32)>>;

static LEXICON: OnceLock<LexiconMap> = OnceLock::new();

fn lexicon() -> &'static LexiconMap {
    LEXICON.get_or_init(|| {
        let mut map: LexiconMap = HashMap::with_capacity(42_000);
        for line in LEXICON_TSV.lines() {
            let Some((cons, rest)) = line.split_once('\t') else {
                continue;
            };
            let mut entries = Vec::new();
            for item in rest.split(',') {
                if let Some((voc, cnt_str)) = item.rsplit_once(':') {
                    let cnt = cnt_str.parse::<u32>().unwrap_or(1);
                    entries.push((voc.to_string(), cnt));
                }
            }
            if !entries.is_empty() {
                map.insert(cons.to_string(), entries);
            }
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
    (0x0591..=0x05C7).contains(&u) && u != 0x05BE && u != 0x05C0 && u != 0x05C3 && u != 0x05C6
}

/// Returns true if `word` already contains at least one niqqud vowel or dagesh mark.
pub fn has_nikud(word: &str) -> bool {
    word.chars().any(|c| {
        let u = c as u32;
        (0x05B0..=0x05BC).contains(&u) || u == 0x05C7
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
    marks.chars().find(|&c| {
        let u = c as u32;
        (0x05B0..=0x05BB).contains(&u) || u == 0x05C7
    })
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

/// Applies authentic Hebrew phonological rules to attach a single prefix letter (`ו, ה, ב, כ, ל, מ, ש, ד`)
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
            // Definite article: הַ + dagesh, or הָ / הֶ before gutturals
            if matches!(first_c, 'א' | 'ר' | 'ע') && first_v != Some('\u{05B8}') {
                "\u{05B8}".to_string() // Qamats
            } else if matches!(first_c, 'ח' | 'ה' | 'ע') && first_v == Some('\u{05B8}') {
                "\u{05B6}".to_string() // Segol
            } else if matches!(first_c, 'ח' | 'ה') {
                "\u{05B7}".to_string() // Patach (no dagesh)
            } else {
                add_dagesh(&mut clusters[0].1);
                "\u{05B7}".to_string() // Patach + dagesh
            }
        }
        'מ' => {
            // Preposition מִן: מֵ before gutturals, מִ + dagesh otherwise
            if is_guttural(first_c) {
                "\u{05B5}".to_string() // Tsere
            } else {
                add_dagesh(&mut clusters[0].1);
                "\u{05B4}".to_string() // Chiriq
            }
        }
        'ש' => {
            // Relative שֶׁ: שֶׁ + dagesh (unless guttural)
            if !is_guttural(first_c) {
                add_dagesh(&mut clusters[0].1);
            }
            "\u{05C1}\u{05B6}".to_string() // Shin dot + Segol
        }
        'ב' | 'כ' | 'ל' => {
            let mut m = String::new();
            if is_outermost && is_begadkefat(prefix) {
                m.push('\u{05BC}');
            }
            match first_v {
                Some('\u{05B0}') => {
                    // Before Shva: בִּ/כִּ/לִ; before יְ -> בִּי/לִי
                    if first_c == 'י' {
                        remove_shva(&mut clusters[0].1);
                    }
                    m.push('\u{05B4}'); // Chiriq
                }
                Some('\u{05B2}') => m.push('\u{05B7}'), // Chataf-Patach -> Patach
                Some('\u{05B1}') => m.push('\u{05B6}'), // Chataf-Segol -> Segol
                Some('\u{05B3}') => m.push('\u{05B8}'), // Chataf-Qamats -> Qamats
                _ => m.push('\u{05B0}'),                // Default Shva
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
            // Vav conjunction
            if is_bumaf(first_c) || first_v == Some('\u{05B0}') {
                if first_c == 'י' && first_v == Some('\u{05B0}') {
                    remove_shva(&mut clusters[0].1);
                    "\u{05B4}".to_string() // וִי
                } else {
                    if is_begadkefat(first_c) && first_v == Some('\u{05B0}') {
                        remove_dagesh(&mut clusters[0].1);
                    }
                    "\u{05BC}".to_string() // וּ (Shuruq)
                }
            } else if first_v == Some('\u{05B2}') {
                "\u{05B7}".to_string() // וַ
            } else if first_v == Some('\u{05B1}') {
                "\u{05B6}".to_string() // וֶ
            } else if first_v == Some('\u{05B3}') {
                "\u{05B8}".to_string() // וָ
            } else {
                "\u{05B0}".to_string() // וְ
            }
        }
        _ => String::new(),
    };

    let mut result = Vec::with_capacity(clusters.len() + 1);
    result.push((prefix, prefix_marks));
    result.extend(clusters);
    join_clusters(&result)
}

/// Checks whether `cons` is a valid Hebrew prefix chain (e.g. `ב`, `וכש`, `ולה`, `שה`, `מה`, `ד`).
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
            *p1 == 'ו' && is_valid_prefix_chain(&[*p2, *p3])
                || (*p1 == 'כ' && *p2 == 'ש' && *p3 == 'ה')
                || (*p1 == 'מ' && *p2 == 'ש' && *p3 == 'ה')
        }
        _ => false,
    }
}

/// Checks whether `marks` carries a consonantal vowel/shva rather than acting purely as a mater lectionis.
fn has_non_mater_vowel(marks: &str) -> bool {
    marks.chars().any(|c| {
        let u = c as u32;
        (0x05B0..=0x05B8).contains(&u) || u == 0x05BB || u == 0x05C7
    })
}

/// Aligns a Ktiv Chaser vocalized lexicon entry onto the original `orig_cons` consonants,
/// preserving EVERY original base letter (especially `ו` and `י`).
/// Returns `None` if any extra `ו`/`י` in `orig_cons` is phonologically incompatible with
/// the surrounding vowels of `chaser_voc` (preventing false deletions or mis-vocalizations).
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

        // Option 1: Direct consonant match (or collapsed doubled consonantal וו / יי)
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
                out.push((orig[i], chaser[j].1.clone()));
                out.push((orig[i + 1], String::new()));
                if align(orig, i + 2, chaser, j + 1, out) {
                    return true;
                }
                out.pop();
                out.pop();
            }
        }

        // Option 2: Internal mater lectionis 'ו' or 'י' present in orig, dropped in chaser
        if i > 0 && i + 1 < orig.len() && !out.is_empty() {
            let prev_idx = out.len() - 1;
            let prev_marks_orig = out[prev_idx].1.clone();
            let prev_v = first_vowel(&prev_marks_orig);

            if orig[i] == 'ו' {
                match prev_v {
                    Some('\u{05BB}') => {
                        // Qubuts -> Shuruq וּ (e.g. שֻׁלְחָן -> שׁוּלְחָן)
                        out[prev_idx].1.retain(|c| c != '\u{05BB}');
                        out.push(('ו', "\u{05BC}".to_string()));
                        if align(orig, i + 1, chaser, j, out) {
                            return true;
                        }
                        out.pop();
                        out[prev_idx].1 = prev_marks_orig;
                    }
                    Some('\u{05B9}') | Some('\u{05B3}') => {
                        // Cholem or Chataf-Qamats -> Cholem Male וֹ (e.g. כֹּחַ -> כּוֹחַ)
                        out[prev_idx]
                            .1
                            .retain(|c| c != '\u{05B9}' && c != '\u{05B3}');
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
                        // Qamats Qatan before silent Shva (e.g. חָכְמָה -> חוֹכְמָה)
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
            } else if orig[i] == 'י'
                && matches!(prev_v, Some('\u{05B4}') | Some('\u{05B5}') | Some('\u{05B6}'))
            {
                // Chiriq, Tsere, or Segol before silent mater lectionis י (e.g. דִּבּוּר -> דִּיבּוּר)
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

/// Generates Ktiv Chaser candidate consonant strings from a Ktiv Male word
/// by selectively dropping internal mater lectionis `ו` and `י` (used strictly for lookup,
/// never to alter the user's output consonants).
fn ktiv_male_candidates(cons: &str) -> Vec<String> {
    let chars: Vec<char> = cons.chars().collect();
    if chars.len() < 3 {
        return Vec::new();
    }
    let mut results = Vec::new();
    let mut seen = HashSet::new();

    // 1. Collapse double vav / double yod (וו -> ו, יי -> י)
    let collapsed: String = {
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

    // 2. Drop one internal 'ו' (not at index 0 or last)
    for idx in 1..chars.len() - 1 {
        if chars[idx] == 'ו' {
            let candidate: String = chars
                .iter()
                .enumerate()
                .filter(|&(i, _)| i != idx)
                .map(|(_, &c)| c)
                .collect();
            if candidate.chars().count() >= 2 && seen.insert(candidate.clone()) {
                results.push(candidate);
            }
        }
    }

    // 3. Drop one internal 'י' (not at index 0 or last)
    for idx in 1..chars.len() - 1 {
        if chars[idx] == 'י' {
            let candidate: String = chars
                .iter()
                .enumerate()
                .filter(|&(i, _)| i != idx)
                .map(|(_, &c)| c)
                .collect();
            if candidate.chars().count() >= 2 && seen.insert(candidate.clone()) {
                results.push(candidate);
            }
        }
    }

    // 4. Drop all internal 'ו' only or 'י' only
    let no_internal_v: String = chars
        .iter()
        .enumerate()
        .filter(|&(i, &c)| i == 0 || i == chars.len() - 1 || c != 'ו')
        .map(|(_, &c)| c)
        .collect();
    if no_internal_v.chars().count() >= 2 && no_internal_v != cons && seen.insert(no_internal_v.clone()) {
        results.push(no_internal_v);
    }

    let no_internal_y: String = chars
        .iter()
        .enumerate()
        .filter(|&(i, &c)| i == 0 || i == chars.len() - 1 || c != 'י')
        .map(|(_, &c)| c)
        .collect();
    if no_internal_y.chars().count() >= 2 && no_internal_y != cons && seen.insert(no_internal_y.clone()) {
        results.push(no_internal_y);
    }

    // 5. Drop all internal 'ו' and 'י'
    let no_internal_vy: String = chars
        .iter()
        .enumerate()
        .filter(|&(i, &c)| i == 0 || i == chars.len() - 1 || !matches!(c, 'ו' | 'י'))
        .map(|(_, &c)| c)
        .collect();
    if no_internal_vy.chars().count() >= 2 && no_internal_vy != cons && seen.insert(no_internal_vy.clone()) {
        results.push(no_internal_vy);
    }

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

    let mut projected: Vec<(String, u32)> = Vec::new();
    let mut best_weight: HashMap<String, u32> = HashMap::new();
    for km in ktiv_male_candidates(cons) {
        if let Some(entries) = lex.get(&km) {
            for (chaser_voc, weight) in entries {
                if let Some(aligned) = project_chaser_to_original(cons, chaser_voc) {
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
        }
    }
    if best_weight.is_empty() {
        None
    } else {
        projected.extend(best_weight);
        projected.sort_by(|a, b| b.1.cmp(&a.1).then_with(|| a.0.cmp(&b.0)));
        Some(projected)
    }
}

/// Rule-based syllabic vocalization fallback for unknown Hebrew words (names, neologisms).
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
    while i < chars.len() {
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
            // Final consonant
            if c == 'ך' {
                marks.push('\u{05B0}'); // Final Kaf gets Shva
            }
            clusters.push((c, marks));
            i += 1;
            continue;
        }

        match next {
            Some('ו') if c != 'ו' && i + 1 < chars.len() => {
                // Consonant + Vav mater lectionis -> Cholem male (or Shuruq before final ת)
                clusters.push((c, marks));
                if i >= 1 && i + 2 == chars.len() - 1 && chars[i + 2] == 'ת' && c == 'י' {
                    clusters.push(('ו', "\u{05BC}".to_string()));
                } else {
                    clusters.push(('ו', "\u{05B9}".to_string()));
                }
                i += 2;
                continue;
            }
            Some('י') if c != 'י' && i + 1 < chars.len() => {
                // Consonant + Yod -> Chiriq
                marks.push('\u{05B4}');
                clusters.push((c, marks));
                clusters.push(('י', String::new()));
                i += 2;
                continue;
            }
            Some('ה') if i + 1 == chars.len() - 1 => {
                // Final ה -> Qamats on preceding consonant
                marks.push('\u{05B8}');
                clusters.push((c, marks));
                clusters.push(('ה', String::new()));
                i += 2;
                continue;
            }
            _ => {
                // Alternate Patach / Shva
                if i % 2 == 0 {
                    marks.push('\u{05B7}');
                } else {
                    marks.push('\u{05B0}');
                }
                clusters.push((c, marks));
                i += 1;
            }
        }
    }

    join_clusters(&clusters)
}

/// Generates ranked vocalized candidates for a single unvocalized consonant string.
/// Guarantees every returned candidate preserves the exact consonant sequence `cons`.
fn generate_candidates(cons: &str) -> Vec<(String, u32)> {
    let filter_preserving = |cands: Vec<(String, u32)>| -> Vec<(String, u32)> {
        cands
            .into_iter()
            .filter(|(v, _)| extract_consonants(v) == cons)
            .collect()
    };

    // 1. Direct or aligned Ktiv-Male lexicon lookup
    if let Some(entries) = lookup_stem(cons) {
        let valid = filter_preserving(entries);
        if !valid.is_empty() {
            return valid;
        }
    }

    // 2. Prefix stripping + stem lookup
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
        if let Some(stem_entries) = lookup_stem(&stem) {
            for (stem_voc, weight) in stem_entries.into_iter().take(4) {
                let mut current = stem_voc;
                for (idx, &p) in prefixes.iter().enumerate().rev() {
                    let is_outer = idx == 0;
                    current = attach_prefix(p, &current, is_outer);
                }
                if extract_consonants(&current) == cons && seen.insert(current.clone()) {
                    // Slightly penalize deeper prefix splits vs shorter ones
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

    // 3. Suffix stripping (plural/feminine/possessive) + stem lookup
    const SUFFIXES: &[(&str, &str)] = &[
        ("יהם", "ֵיהֶם"),
        ("יהן", "ֵיהֶן"),
        ("יכם", "ֵיכֶם"),
        ("יכן", "ֵיכֶן"),
        ("ינו", "ֵינוּ"),
        ("ים", "ִים"),
        ("ות", "וֹת"),
        ("נו", "ֵנוּ"),
        ("הם", "הֶם"),
        ("הן", "הֶן"),
        ("כם", "כֶם"),
        ("כן", "כֶן"),
    ];
    for &(suf_cons, suf_voc) in SUFFIXES {
        if let Some(stem) = cons.strip_suffix(suf_cons) {
            if stem.chars().count() >= 2 {
                if let Some(stem_entries) = lookup_stem(stem) {
                    let mut suf_results = Vec::new();
                    let suf_starts_with_mark = suf_voc.chars().next().is_some_and(is_hebrew_mark);
                    for (stem_voc, weight) in stem_entries.into_iter().take(3) {
                        let base_stem = if suf_starts_with_mark {
                            let mut clusters = split_clusters(&stem_voc);
                            if let Some(last) = clusters.last_mut() {
                                last.1.retain(|c| !is_vowel_or_shva(c));
                            }
                            join_clusters(&clusters)
                        } else {
                            stem_voc
                        };
                        let combined = canonicalize_hebrew(&format!("{base_stem}{suf_voc}"));
                        if extract_consonants(&combined) == cons && seen.insert(combined.clone()) {
                            suf_results.push((combined, weight.max(1)));
                        }
                    }
                    if !suf_results.is_empty() {
                        return suf_results;
                    }
                }
            }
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

/// Deterministic context-aware re-ranking for homographs using the previous word.
fn rank_with_context(
    cons: &str,
    candidates: &[(String, u32)],
    prev_cons: Option<&str>,
    next_cons: Option<&str>,
    mode: NikudMode,
) -> Vec<String> {
    if candidates.len() <= 1 {
        return candidates.iter().map(|(v, _)| v.clone()).collect();
    }

    let mut scored: Vec<(String, i64)> = candidates
        .iter()
        .map(|(v, w)| (v.clone(), *w as i64))
        .collect();

    let prev_is_prep = prev_cons.is_some_and(|p| {
        matches!(
            p,
            "את" | "על" | "אל" | "מן" | "של" | "כל" | "עם" | "בין" | "תחת" | "לפני" | "אחרי"
        )
    });
    let prev_is_verb_cue = prev_cons.is_some_and(|p| {
        matches!(
            p,
            "לא" | "אל"
                | "הוא"
                | "היא"
                | "הם"
                | "הן"
                | "אני"
                | "אתה"
                | "אנחנו"
                | "אשר"
                | "כי"
                | "אם"
        )
    });

    for (voc, score) in &mut scored {
        // Mode preference
        if mode == NikudMode::LashonHaKodesh && voc == "כֹּל" && next_cons.is_none() {
            *score += 500;
        }
        // Construct state (סמיכות) heuristics
        if cons == "בית" && next_cons.is_some() {
            if voc == "בֵּית" {
                *score += 100_000;
            }
        } else if cons == "דבר" {
            if prev_is_prep && voc == "דָּבָר" {
                *score += 50_000;
            } else if prev_is_verb_cue && voc == "דִּבֵּר" {
                *score += 40_000;
            }
        } else if cons == "ספר" {
            if prev_is_prep && voc == "סֵפֶר" {
                *score += 50_000;
            } else if prev_is_verb_cue && voc == "סִפֵּר" {
                *score += 40_000;
            }
        } else if cons == "מלך" {
            if prev_is_prep && voc == "מֶלֶךְ" {
                *score += 50_000;
            } else if prev_is_verb_cue && voc == "מָלַךְ" {
                *score += 40_000;
            }
        } else if cons == "שם" {
            if prev_is_prep && voc == "שֵׁם" {
                *score += 40_000;
            }
        } else if cons == "את" {
            if next_cons.is_some() && voc == "אֶת" {
                *score += 80_000;
            }
        } else if cons == "כל" && next_cons.is_some() && voc == "כָּל" {
            *score += 80_000;
        }
    }

    scored.sort_by(|a, b| b.1.cmp(&a.1).then_with(|| a.0.cmp(&b.0)));
    scored.into_iter().map(|(v, _)| v).collect()
}

/// Tokenizes text into alternating word/non-word segments preserving all whitespace & punctuation.
fn tokenize_preserving_layout(input: &str) -> Vec<(String, bool)> {
    let mut segments = Vec::new();
    let mut current = String::new();
    let mut in_word = false;

    for ch in input.chars() {
        let is_word_char = is_hebrew_letter(ch) || is_hebrew_mark(ch) || ch == '״' || ch == '׳';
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

/// Vocalizes Hebrew text without AI, returning the full result plus per-token candidates
/// for interactive disambiguation in the UI.
pub fn vocalize_text(input: &str, options: &NikudOptions) -> VocalizeResult {
    let raw_segments = tokenize_preserving_layout(input);

    // Pre-extract consonant skeletons for context lookahead/lookbehind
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

    let mut tokens = Vec::with_capacity(raw_segments.len());
    let mut output = String::with_capacity(input.len() * 2);
    let mut words_vocalized = 0usize;
    let mut ambiguous_words = 0usize;

    for (idx, (seg, is_word)) in raw_segments.iter().enumerate() {
        if !*is_word || word_cons[idx].is_none() {
            output.push_str(seg);
            tokens.push(VocalizedToken {
                original: seg.clone(),
                vocalized: seg.clone(),
                is_hebrew_word: false,
                is_ambiguous: false,
                candidates: Vec::new(),
            });
            continue;
        }

        let cons = word_cons[idx].as_deref().unwrap();

        // Preserve acronyms & abbreviations like רש״י, חז״ל, ר׳, ד׳
        if options.preserve_acronyms
            && (seg.contains('״') || seg.contains('"') || seg.contains('׳'))
        {
            output.push_str(seg);
            tokens.push(VocalizedToken {
                original: seg.clone(),
                vocalized: seg.clone(),
                is_hebrew_word: true,
                is_ambiguous: false,
                candidates: vec![seg.clone()],
            });
            continue;
        }

        // Preserve already vocalized words if requested
        if options.only_unvocalized && has_nikud(seg) {
            output.push_str(seg);
            tokens.push(VocalizedToken {
                original: seg.clone(),
                vocalized: seg.clone(),
                is_hebrew_word: true,
                is_ambiguous: false,
                candidates: vec![seg.clone()],
            });
            continue;
        }

        let prev_cons = (0..idx).rev().find_map(|j| word_cons[j].as_deref());
        let next_cons = ((idx + 1)..word_cons.len()).find_map(|j| word_cons[j].as_deref());

        let raw_cands = generate_candidates(cons);
        let mut ranked = rank_with_context(cons, &raw_cands, prev_cons, next_cons, options.mode);

        // Re-attach any non-letter punctuation inside the word (such as ׳ or ״ when preserve_acronyms is false)
        // and guarantee that no base character is ever lost or added.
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

        let chosen = ranked.first().cloned().unwrap_or_else(|| seg.clone());
        if ranked.is_empty() {
            ranked.push(seg.clone());
        }
        let is_ambiguous = ranked.len() > 1;
        if is_ambiguous {
            ambiguous_words += 1;
        }
        words_vocalized += 1;

        output.push_str(&chosen);
        tokens.push(VocalizedToken {
            original: seg.clone(),
            vocalized: chosen,
            is_hebrew_word: true,
            is_ambiguous,
            candidates: ranked,
        });
    }

    VocalizeResult {
        text: output,
        tokens,
        words_vocalized,
        ambiguous_words,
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
    fn test_never_removes_or_adds_base_letters() {
        let mut opts = NikudOptions::default();
        let corpus = [
            "שולחן לימוד דיבור שיעור חוכמה כוח מוח",
            "ציור קיום דיון פיוט סיום חיות מיוחד",
            "בניין עניין כיוון חייב דברכם אבותיכם",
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
        assert_eq!(res.words_vocalized, 1); // only חכם was unvocalized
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
}
