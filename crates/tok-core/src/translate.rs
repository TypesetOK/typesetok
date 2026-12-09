//! Offline, deterministic, span-preserving translation engine for huge documents.
//!
//! Supports Hebrew <-> English and Aramaic -> Hebrew/English with:
//! - Embedded phrase & vocabulary lexicon (`translation_lexicon.tsv`)
//! - Custom user glossary (highest priority, longest-match)
//! - Hebrew/Aramaic prefix & suffix morphological analysis and English stem fallback
//! - Basic Noun-Adjective reordering (`he <-> en`)
//! - Sacred names, numbers, citations, acronyms, and `\u{2028}` line break preservation
//! - `TextSpan` character-formatting preservation (bold, italic, underline, font, color)
//! - `rayon` parallel batch processing + Translation Memory deduplication for huge documents

use crate::hebrew::strip_nikud;
use crate::model::DocumentRoot;
use crate::spans::{normalize_spans, TextSpan};
use rayon::prelude::*;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::sync::OnceLock;
use std::time::Instant;

const LEXICON_TSV: &str = include_str!("../data/translation_lexicon.tsv");

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub enum TranslationLanguage {
    #[default]
    Auto,
    He,
    En,
    Arc,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GlossaryEntry {
    pub source: String,
    pub target: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TranslateOptions {
    #[serde(default)]
    pub source_lang: TranslationLanguage,
    #[serde(default = "default_target_lang")]
    pub target_lang: TranslationLanguage,
    #[serde(default = "default_true")]
    pub preserve_sacred_names: bool,
    #[serde(default = "default_true")]
    pub preserve_numbers_and_citations: bool,
    #[serde(default)]
    pub glossary: Vec<GlossaryEntry>,
}

fn default_target_lang() -> TranslationLanguage {
    TranslationLanguage::En
}

fn default_true() -> bool {
    true
}

impl Default for TranslateOptions {
    fn default() -> Self {
        Self {
            source_lang: TranslationLanguage::Auto,
            target_lang: TranslationLanguage::En,
            preserve_sacred_names: true,
            preserve_numbers_and_citations: true,
            glossary: Vec::new(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct TranslateStats {
    pub paragraphs_processed: usize,
    pub unique_segments: usize,
    pub cache_hits: usize,
    pub words_translated: usize,
    pub elapsed_ms: u64,
    pub detected_source_lang: TranslationLanguage,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Pos {
    Noun,
    Verb,
    Adj,
    Other,
}

#[derive(Debug, Clone)]
struct LexEntry {
    target: String,
    pos: Pos,
}

#[derive(Debug, Default)]
struct PairIndex {
    phrases: HashMap<String, LexEntry>,
    words: HashMap<String, LexEntry>,
    max_phrase_words: usize,
}

struct LexiconStore {
    he_en: PairIndex,
    en_he: PairIndex,
    arc_he: PairIndex,
    arc_en: PairIndex,
}

static LEXICON: OnceLock<LexiconStore> = OnceLock::new();

fn parse_pos(s: &str) -> Pos {
    match s.trim() {
        "n" => Pos::Noun,
        "v" => Pos::Verb,
        "adj" => Pos::Adj,
        _ => Pos::Other,
    }
}

fn normalize_key(s: &str) -> String {
    strip_nikud(s)
        .trim()
        .to_lowercase()
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
}

fn insert_entry(idx: &mut PairIndex, src: &str, dst: &str, pos: Pos) {
    let key = normalize_key(src);
    if key.is_empty() {
        return;
    }
    let word_count = key.split_whitespace().count();
    let entry = LexEntry {
        target: dst.trim().to_string(),
        pos,
    };
    if word_count > 1 {
        idx.max_phrase_words = idx.max_phrase_words.max(word_count);
        idx.phrases.entry(key).or_insert(entry);
    } else {
        idx.words.entry(key).or_insert(entry);
    }
}

fn lexicon() -> &'static LexiconStore {
    LEXICON.get_or_init(|| {
        let mut store = LexiconStore {
            he_en: PairIndex::default(),
            en_he: PairIndex::default(),
            arc_he: PairIndex::default(),
            arc_en: PairIndex::default(),
        };
        for line in LEXICON_TSV.lines() {
            let line = line.trim();
            if line.is_empty() || line.starts_with('#') {
                continue;
            }
            let parts: Vec<&str> = line.split('\t').collect();
            if parts.len() < 3 {
                continue;
            }
            let pair = parts[0].trim();
            let src = parts[1].trim();
            let dst = parts[2].trim();
            let pos = parts.get(3).map(|s| parse_pos(s)).unwrap_or(Pos::Other);

            match pair {
                "bi" => {
                    insert_entry(&mut store.he_en, src, dst, pos);
                    insert_entry(&mut store.en_he, dst, src, pos);
                }
                "he-en" => insert_entry(&mut store.he_en, src, dst, pos),
                "en-he" => insert_entry(&mut store.en_he, src, dst, pos),
                "arc-he" => insert_entry(&mut store.arc_he, src, dst, pos),
                "arc-en" => insert_entry(&mut store.arc_en, src, dst, pos),
                _ => {}
            }
        }
        store
    })
}

fn is_hebrew_char(c: char) -> bool {
    ('\u{0590}'..='\u{05FF}').contains(&c)
}

/// Detects whether text is primarily Hebrew, Aramaic, or English.
pub fn detect_language(text: &str) -> TranslationLanguage {
    let mut he_count = 0usize;
    let mut en_count = 0usize;
    for c in text.chars() {
        if is_hebrew_char(c) {
            he_count += 1;
        } else if c.is_ascii_alphabetic() {
            en_count += 1;
        }
    }
    if en_count > he_count {
        return TranslationLanguage::En;
    }
    if he_count == 0 {
        return TranslationLanguage::En;
    }
    let clean = strip_nikud(text);
    const ARAMAIC_MARKERS: &[&str] = &[
        "׳×׳ ׳• ׳¨׳‘׳ ׳",
        "׳׳׳™ ׳˜׳¢׳׳",
        "׳׳ ׳ ׳”׳ ׳™ ׳׳™׳׳™",
        "׳×׳ ׳©׳׳¢",
        "׳׳™׳‘׳¢׳™׳ ׳׳”׳•",
        "׳§׳׳׳¨",
        "׳‘׳¢׳׳׳",
        "׳׳™׳׳×׳",
        "׳“׳›׳×׳™׳‘",
        "׳׳™׳©׳ ׳",
        "׳”׳›׳",
        "׳”׳×׳",
        "׳׳™׳×׳׳¨",
        "׳₪׳©׳™׳˜׳",
        "׳×׳™׳§׳•",
    ];
    let marker_hits = ARAMAIC_MARKERS
        .iter()
        .filter(|m| clean.contains(**m))
        .count();
    if marker_hits >= 1 {
        TranslationLanguage::Arc
    } else {
        TranslationLanguage::He
    }
}

fn is_sacred_name(token: &str) -> bool {
    let clean = strip_nikud(token);
    matches!(
        clean.as_str(),
        "׳”'" | "׳”׳³" | "׳™-׳”-׳•-׳”" | "׳™׳”׳•׳”" | "׳׳׳”׳™׳" | "׳׳׳•׳”׳™׳" | "׳׳׳§׳™׳" | "׳׳“׳ ׳™" | "׳©׳“׳™" | "׳¦׳‘׳׳•׳×"
    )
}

fn is_number_or_citation(token: &str) -> bool {
    if token.chars().all(|c| c.is_ascii_digit() || matches!(c, '.' | ',' | ':' | '-' | '/')) {
        return token.chars().any(|c| c.is_ascii_digit());
    }
    // Hebrew gematria / acronym with geresh or gershayim (e.g. ׳₪"׳‘, ׳“׳£ ׳‘')
    let has_geresh = token.contains('\'') || token.contains('׳³') || token.contains('"') || token.contains('׳´');
    if has_geresh && token.chars().filter(|c| is_hebrew_char(*c)).count() <= 4 {
        return true;
    }
    false
}

#[derive(Debug, Clone)]
enum Token {
    Word(String),
    Space(String),
    Punct(String),
}

fn tokenize(text: &str) -> Vec<Token> {
    let mut tokens = Vec::new();
    let mut chars = text.char_indices().peekable();

    while let Some(&(start, ch)) = chars.peek() {
        if ch == '\u{2028}' || ch.is_whitespace() {
            let mut end = start + ch.len_utf8();
            chars.next();
            while let Some(&(i, c)) = chars.peek() {
                if c == '\u{2028}' || c.is_whitespace() {
                    end = i + c.len_utf8();
                    chars.next();
                } else {
                    break;
                }
            }
            tokens.push(Token::Space(text[start..end].to_string()));
        } else if is_word_char(ch) {
            let mut end = start + ch.len_utf8();
            chars.next();
            while let Some(&(i, c)) = chars.peek() {
                if is_word_char(c) {
                    end = i + c.len_utf8();
                    chars.next();
                } else if matches!(c, '\'' | '׳³' | '"' | '׳´' | '-' | '\u{2013}') {
                    // Keep internal apostrophe/gershayim/hyphen inside a word if followed by word char
                    let next_slice = &text[i + c.len_utf8()..];
                    if let Some(next_c) = next_slice.chars().next() {
                        if is_word_char(next_c) || (matches!(c, '\'' | '׳³') && is_hebrew_char(ch)) {
                            end = i + c.len_utf8();
                            chars.next();
                            continue;
                        }
                    }
                    break;
                } else {
                    break;
                }
            }
            tokens.push(Token::Word(text[start..end].to_string()));
        } else {
            let mut end = start + ch.len_utf8();
            chars.next();
            while let Some(&(i, c)) = chars.peek() {
                if !c.is_whitespace() && c != '\u{2028}' && !is_word_char(c) {
                    end = i + c.len_utf8();
                    chars.next();
                } else {
                    break;
                }
            }
            tokens.push(Token::Punct(text[start..end].to_string()));
        }
    }
    tokens
}

fn is_word_char(c: char) -> bool {
    c.is_alphanumeric() || is_hebrew_char(c)
}

fn hebrew_prefix_label(p: char, is_aramaic: bool) -> Option<&'static str> {
    match p {
        '׳•' => Some("and"),
        '׳”' => Some("the"),
        '׳‘' => Some("in"),
        '׳›' => Some("like"),
        '׳' => Some("to"),
        '׳' => Some("from"),
        '׳©' => Some("that"),
        '׳“' if is_aramaic => Some("of"),
        _ => None,
    }
}

fn lookup_he_word_morph(
    raw_word: &str,
    idx: &PairIndex,
    fallback_idx: Option<&PairIndex>,
    is_aramaic: bool,
) -> Option<(String, Pos, bool)> {
    let clean = normalize_key(raw_word);
    if clean.is_empty() {
        return None;
    }

    let lookup_exact = |k: &str| -> Option<&LexEntry> {
        idx.words
            .get(k)
            .or_else(|| fallback_idx.and_then(|f| f.words.get(k)))
    };

    if let Some(entry) = lookup_exact(&clean) {
        if entry.target == "_" {
            return Some((String::new(), entry.pos, true));
        }
        return Some((entry.target.clone(), entry.pos, true));
    }

    // Try stripping up to 2 Hebrew prefixes (e.g., ׳•׳”, ׳•׳‘, ׳•׳, ׳›׳©, ׳׳”, ׳©׳”, ׳“׳”)
    let chars: Vec<char> = clean.chars().collect();
    for prefix_len in [1usize, 2usize] {
        if chars.len() > prefix_len + 1 {
            let mut prefix_words = Vec::new();
            let mut valid = true;
            for &pc in &chars[..prefix_len] {
                if let Some(lbl) = hebrew_prefix_label(pc, is_aramaic) {
                    prefix_words.push(lbl);
                } else {
                    valid = false;
                    break;
                }
            }
            if valid {
                let stem: String = chars[prefix_len..].iter().collect();
                if let Some(entry) = lookup_exact(&stem) {
                    let target = if entry.target == "_" {
                        String::new()
                    } else {
                        entry.target.clone()
                    };
                    let combined = if target.is_empty() {
                        prefix_words.join(" ")
                    } else {
                        format!("{} {}", prefix_words.join(" "), target)
                    };
                    return Some((combined, entry.pos, true));
                }
            }
        }
    }

    // Try stripping common Hebrew plural/possessive suffixes
    let suffixes: &[(&str, &str, &str)] = &[
        ("׳™׳", "", "s"),
        ("׳•׳×", "", "s"),
        ("׳•", "his ", ""),
        ("׳”", "her ", ""),
        ("׳", "their ", ""),
        ("׳ ׳•", "our ", ""),
        ("׳™", "my ", ""),
    ];
    for &(suf, pre_en, post_en) in suffixes {
        if clean.ends_with(suf) && clean.chars().count() > suf.chars().count() + 1 {
            let stem = &clean[..clean.len() - suf.len()];
            if let Some(entry) = lookup_exact(stem) {
                let out = format!("{pre_en}{}{post_en}", entry.target);
                return Some((out, entry.pos, true));
            }
        }
    }

    None
}

fn lookup_en_word_morph(raw_word: &str, idx: &PairIndex) -> Option<(String, Pos, bool)> {
    let lower = raw_word.trim().to_lowercase();
    if lower.is_empty() {
        return None;
    }
    if let Some(entry) = idx.words.get(&lower) {
        if entry.target == "_" {
            return Some((String::new(), entry.pos, true));
        }
        return Some((entry.target.clone(), entry.pos, true));
    }

    // English stem fallbacks
    let stems: Vec<String> = [
        lower.strip_suffix("ies").map(|s| format!("{s}y")),
        lower.strip_suffix("es").map(|s| s.to_string()),
        lower.strip_suffix('s').map(|s| s.to_string()),
        lower.strip_suffix("ed").map(|s| s.to_string()),
        lower.strip_suffix("ing").map(|s| s.to_string()),
        lower.strip_suffix("ly").map(|s| s.to_string()),
    ]
    .into_iter()
    .flatten()
    .filter(|s| s.len() >= 2)
    .collect();

    for stem in stems {
        if let Some(entry) = idx.words.get(&stem) {
            return Some((entry.target.clone(), entry.pos, true));
        }
    }
    None
}

fn match_uppercase_style(orig: &str, translated: &str) -> String {
    let mut chars = orig.chars();
    let Some(first) = chars.next() else {
        return translated.to_string();
    };
    if first.is_ascii_uppercase() && !translated.is_empty() {
        let mut t_chars = translated.chars();
        if let Some(tf) = t_chars.next() {
            return format!("{}{}", tf.to_uppercase(), t_chars.as_str());
        }
    }
    translated.to_string()
}

/// Translates a single text string offline using the embedded lexicon + glossary.
/// Returns `(translated_text, words_translated_count)`.
