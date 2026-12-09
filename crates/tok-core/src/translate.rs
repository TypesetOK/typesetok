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
pub fn translate_text(text: &str, opts: &TranslateOptions) -> (String, usize) {
    if text.trim().is_empty() {
        return (text.to_string(), 0);
    }

    let store = lexicon();
    let src_lang = match opts.source_lang {
        TranslationLanguage::Auto => detect_language(text),
        other => other,
    };
    let dst_lang = match opts.target_lang {
        TranslationLanguage::Auto => {
            if src_lang == TranslationLanguage::En {
                TranslationLanguage::He
            } else {
                TranslationLanguage::En
            }
        }
        other => other,
    };

    if src_lang == dst_lang {
        return (text.to_string(), 0);
    }

    let (primary_idx, fallback_idx, is_aramaic, is_to_he) = match (src_lang, dst_lang) {
        (TranslationLanguage::He, TranslationLanguage::En) => (&store.he_en, None, false, false),
        (TranslationLanguage::En, TranslationLanguage::He) => (&store.en_he, None, false, true),
        (TranslationLanguage::Arc, TranslationLanguage::He) => {
            (&store.arc_he, Some(&store.he_en), true, true)
        }
        (TranslationLanguage::Arc, TranslationLanguage::En) => {
            (&store.arc_en, Some(&store.he_en), true, false)
        }
        _ => (&store.he_en, None, false, false),
    };

    // Build custom glossary map (normalized key -> target)
    let mut glossary_map: HashMap<String, String> = HashMap::new();
    let mut max_glossary_words = 1usize;
    for g in &opts.glossary {
        let k = normalize_key(&g.source);
        if !k.is_empty() && !g.target.trim().is_empty() {
            max_glossary_words = max_glossary_words.max(k.split_whitespace().count());
            glossary_map.insert(k, g.target.trim().to_string());
        }
    }

    let tokens = tokenize(text);
    // Collect indices of Word tokens for multi-word phrase matching
    let word_indices: Vec<usize> = tokens
        .iter()
        .enumerate()
        .filter_map(|(i, t)| matches!(t, Token::Word(_)).then_some(i))
        .collect();

    let max_phrase = primary_idx
        .max_phrase_words
        .max(fallback_idx.map(|f| f.max_phrase_words).unwrap_or(0))
        .max(max_glossary_words)
        .max(1);

    // Output items with POS for light Noun/Adjective reordering
    #[derive(Clone)]
    enum OutItem {
        TranslatedWord {
            text: String,
            pos: Pos,
            is_he_prefix: bool,
        },
        Literal(String),
    }

    let mut out_items: Vec<OutItem> = Vec::with_capacity(tokens.len());
    let mut words_translated = 0usize;
    let mut wi = 0usize; // index into word_indices
    let mut ti = 0usize; // index into tokens

    while ti < tokens.len() {
        match &tokens[ti] {
            Token::Space(s) | Token::Punct(s) => {
                out_items.push(OutItem::Literal(s.clone()));
                ti += 1;
            }
            Token::Word(w) => {
                // Find position in word_indices
                while wi < word_indices.len() && word_indices[wi] < ti {
                    wi += 1;
                }

                // 1. Check multi-word phrase match (only across contiguous words separated by single spaces)
                let mut matched_phrase: Option<(usize, String, Pos)> = None;
                let max_span = max_phrase.min(word_indices.len().saturating_sub(wi));
                for len in (2..=max_span).rev() {
                    let mut contiguous = true;
                    let mut phrase_parts = Vec::with_capacity(len);
                    for k in 0..len {
                        let tok_idx = word_indices[wi + k];
                        if k > 0 {
                            let prev_idx = word_indices[wi + k - 1];
                            if tok_idx != prev_idx + 2
                                || !matches!(&tokens[prev_idx + 1], Token::Space(_))
                            {
                                contiguous = false;
                                break;
                            }
                        }
                        if let Token::Word(pw) = &tokens[tok_idx] {
                            phrase_parts.push(normalize_key(pw));
                        }
                    }
                    if !contiguous {
                        continue;
                    }
                    let joined = phrase_parts.join(" ");
                    if let Some(gt) = glossary_map.get(&joined) {
                        matched_phrase = Some((len, gt.clone(), Pos::Other));
                        break;
                    }
                    if let Some(entry) = primary_idx
                        .phrases
                        .get(&joined)
                        .or_else(|| fallback_idx.and_then(|f| f.phrases.get(&joined)))
                    {
                        matched_phrase = Some((len, entry.target.clone(), entry.pos));
                        break;
                    }
                }

                if let Some((len, target, pos)) = matched_phrase {
                    let styled = if !is_to_he {
                        match_uppercase_style(w, &target)
                    } else {
                        target
                    };
                    out_items.push(OutItem::TranslatedWord {
                        text: styled,
                        pos,
                        is_he_prefix: false,
                    });
                    words_translated += len;
                    let last_tok_idx = word_indices[wi + len - 1];
                    ti = last_tok_idx + 1;
                    wi += len;
                    continue;
                }

                // 2. Preserve sacred names, numbers, citations
                if (opts.preserve_sacred_names && is_sacred_name(w))
                    || (opts.preserve_numbers_and_citations && is_number_or_citation(w))
                {
                    out_items.push(OutItem::Literal(w.clone()));
                    ti += 1;
                    continue;
                }

                // 3. Single-word glossary lookup
                let norm = normalize_key(w);
                if let Some(gt) = glossary_map.get(&norm) {
                    let styled = if !is_to_he {
                        match_uppercase_style(w, gt)
                    } else {
                        gt.clone()
                    };
                    out_items.push(OutItem::TranslatedWord {
                        text: styled,
                        pos: Pos::Other,
                        is_he_prefix: false,
                    });
                    words_translated += 1;
                    ti += 1;
                    continue;
                }

                // 4. Lexicon + morphological lookup
                let lookup_res = if src_lang == TranslationLanguage::En {
                    lookup_en_word_morph(w, primary_idx)
                } else {
                    lookup_he_word_morph(w, primary_idx, fallback_idx, is_aramaic)
                };

                if let Some((target, pos, hit)) = lookup_res {
                    if hit {
                        words_translated += 1;
                    }
                    if target.is_empty() {
                        // Omitted particle (e.g., Hebrew "׳׳×" or English "a"/"an")
                        // Also drop trailing single space if present
                        if matches!(tokens.get(ti + 1), Some(Token::Space(sp)) if sp == " ") {
                            ti += 2;
                            continue;
                        }
                    } else {
                        let styled = if !is_to_he {
                            match_uppercase_style(w, &target)
                        } else {
                            target
                        };
                        let is_he_prefix = is_to_he
                            && matches!(styled.as_str(), "׳”" | "׳•" | "׳‘" | "׳" | "׳" | "׳›" | "׳©");
                        out_items.push(OutItem::TranslatedWord {
                            text: styled,
                            pos,
                            is_he_prefix,
                        });
                    }
                } else {
                    out_items.push(OutItem::Literal(w.clone()));
                }
                ti += 1;
            }
        }
    }

    // Light Noun-Adjective reordering:
    // he->en: [Noun] [Space(" ")] [Adj] => [Adj] [Space(" ")] [Noun]
    // en->he: [Adj] [Space(" ")] [Noun] => [Noun] [Space(" ")] [Adj]
    if out_items.len() >= 3 {
        let mut i = 0usize;
        while i + 2 < out_items.len() {
            let swap = match (&out_items[i], &out_items[i + 1], &out_items[i + 2]) {
                (
                    OutItem::TranslatedWord { pos: p1, .. },
                    OutItem::Literal(sp),
                    OutItem::TranslatedWord { pos: p2, .. },
                ) if sp == " " => {
                    if !is_to_he {
                        *p1 == Pos::Noun && *p2 == Pos::Adj
                    } else {
                        *p1 == Pos::Adj && *p2 == Pos::Noun
                    }
                }
                _ => false,
            };
            if swap {
                out_items.swap(i, i + 2);
                i += 3;
            } else {
                i += 1;
            }
        }
    }

    // Render output string, attaching Hebrew single-letter prefixes (`׳”`, `׳•`, `׳‘`, `׳`, `׳`, `׳›`, `׳©`)
    // directly to the following word when translating into Hebrew.
    let mut result = String::with_capacity(text.len() + 16);
    let mut idx = 0usize;
    while idx < out_items.len() {
        match &out_items[idx] {
            OutItem::TranslatedWord {
                text: wt,
                is_he_prefix: true,
                ..
            } => {
                if matches!(out_items.get(idx + 1), Some(OutItem::Literal(sp)) if sp == " ")
                    && matches!(
                        out_items.get(idx + 2),
                        Some(OutItem::TranslatedWord { .. }) | Some(OutItem::Literal(_))
                    )
                {
                    result.push_str(wt);
                    idx += 2; // skip space so prefix attaches to next word
                    continue;
                }
                result.push_str(wt);
            }
            OutItem::TranslatedWord { text: wt, .. } => result.push_str(wt),
            OutItem::Literal(s) => result.push_str(s),
        }
        idx += 1;
    }

    (result, words_translated)
}

/// Translates a batch of paragraphs/segments in parallel with Translation Memory deduplication.
pub fn translate_batch_parallel(
    texts: &[String],
    opts: &TranslateOptions,
) -> (Vec<String>, TranslateStats) {
    let start = Instant::now();
    let detected = texts
        .iter()
        .find(|s| !s.trim().is_empty())
        .map(|s| detect_language(s))
        .unwrap_or(TranslationLanguage::He);

    let mut resolved_opts = opts.clone();
    if resolved_opts.source_lang == TranslationLanguage::Auto {
        resolved_opts.source_lang = detected;
    }

    // Deduplicate identical strings for Translation Memory speedups on huge documents
    let mut unique_map: HashMap<&str, usize> = HashMap::new();
    let mut unique_list: Vec<&str> = Vec::new();
    let mut mapping: Vec<usize> = Vec::with_capacity(texts.len());

    for t in texts {
        if let Some(&u_idx) = unique_map.get(t.as_str()) {
            mapping.push(u_idx);
        } else {
            let u_idx = unique_list.len();
            unique_map.insert(t.as_str(), u_idx);
            unique_list.push(t.as_str());
            mapping.push(u_idx);
        }
    }

    let translated_unique: Vec<(String, usize)> = unique_list
        .par_iter()
        .map(|s| translate_text(s, &resolved_opts))
        .collect();

    let total_words: usize = translated_unique.iter().map(|(_, w)| *w).sum();
    let out: Vec<String> = mapping
        .iter()
        .map(|&u_idx| translated_unique[u_idx].0.clone())
        .collect();

    let stats = TranslateStats {
        paragraphs_processed: texts.len(),
        unique_segments: unique_list.len(),
        cache_hits: texts.len().saturating_sub(unique_list.len()),
        words_translated: total_words,
        elapsed_ms: start.elapsed().as_millis() as u64,
        detected_source_lang: detected,
    };

    (out, stats)
}

/// Translates a paragraph while preserving all character-level [`TextSpan`] formatting
/// (bold, italic, underline, font, size, color, etc.).
pub fn translate_paragraph_with_spans(
    text: &str,
    spans: &[TextSpan],
    opts: &TranslateOptions,
) -> (String, Vec<TextSpan>, usize) {
    if spans.is_empty() {
        let (tr, words) = translate_text(text, opts);
        return (tr, Vec::new(), words);
    }

    let chars: Vec<char> = text.chars().collect();
    let total_chars = chars.len();
    let norm_spans = normalize_spans(spans.to_vec(), total_chars);
    if norm_spans.is_empty() {
        let (tr, words) = translate_text(text, opts);
        return (tr, Vec::new(), words);
    }

    // Build contiguous segments covering [0..total_chars]
    let mut segments: Vec<(usize, usize, Option<&TextSpan>)> = Vec::new();
    let mut cursor = 0usize;
    for sp in &norm_spans {
        if sp.start > cursor {
            segments.push((cursor, sp.start, None));
        }
        segments.push((sp.start, sp.end, Some(sp)));
        cursor = sp.end;
    }
    if cursor < total_chars {
        segments.push((cursor, total_chars, None));
    }

    let mut out_text = String::with_capacity(text.len() + 32);
    let mut out_spans = Vec::with_capacity(norm_spans.len());
    let mut total_words = 0usize;

    for (seg_start, seg_end, maybe_span) in segments {
        let seg_str: String = chars[seg_start..seg_end].iter().collect();
        // Preserve leading and trailing whitespace around formatted runs so spacing stays intact
        let leading_ws: String = seg_str.chars().take_while(|c| c.is_whitespace()).collect();
        let trailing_ws: String = seg_str
            .chars()
            .rev()
            .take_while(|c| c.is_whitespace())
            .collect::<String>()
            .chars()
            .rev()
            .collect();
        let trimmed = seg_str.trim();

        let translated_core = if trimmed.is_empty() {
            String::new()
        } else {
            let (tr, words) = translate_text(trimmed, opts);
            total_words += words;
            tr
        };

        let seg_out = if trimmed.is_empty() {
            seg_str
        } else {
            format!("{leading_ws}{translated_core}{trailing_ws}")
        };

        let new_char_start = out_text.chars().count();
        out_text.push_str(&seg_out);
        let new_char_end = out_text.chars().count();

        if let Some(sp) = maybe_span {
            if new_char_start < new_char_end {
                out_spans.push(TextSpan::new(new_char_start, new_char_end, sp.format.clone()));
            }
        }
    }

    let final_len = out_text.chars().count();
    (out_text, normalize_spans(out_spans, final_len), total_words)
}

/// Translates a [`DocumentRoot`] in place (all flows or a single flow), preserving
/// all paragraph styles, [`TextSpan`]s, [`TableBlock`]s, image captions, and section titles.
pub fn translate_document_root(
    doc: &mut DocumentRoot,
    opts: &TranslateOptions,
    flow_filter: Option<&str>,
) -> TranslateStats {
    let start = Instant::now();
    let mut resolved_opts = opts.clone();
    if resolved_opts.source_lang == TranslationLanguage::Auto {
        let sample = doc
            .sections
            .iter()
            .flat_map(|s| s.flows.iter())
            .flat_map(|f| f.paragraphs.iter())
            .find(|p| !p.text.trim().is_empty())
            .map(|p| p.text.as_str())
            .unwrap_or("");
        resolved_opts.source_lang = detect_language(sample);
    }

    let mut total_paragraphs = 0usize;
    let mut total_words = 0usize;

    for sec in &mut doc.sections {
        for flow in &mut sec.flows {
            if let Some(filter_id) = flow_filter {
                if flow.id.0 != filter_id {
                    continue;
                }
            }

            let results: Vec<(
                String,
                Vec<TextSpan>,
                Option<crate::model::TableBlock>,
                Option<String>,
                usize,
            )> = flow
                .paragraphs
                .par_iter()
                .map(|p| {
                    let (new_text, new_spans, mut words) =
                        translate_paragraph_with_spans(&p.text, &p.spans, &resolved_opts);

                    let new_table = p.table.as_ref().map(|tbl| {
                        let mut cloned = tbl.clone();
                        for row in &mut cloned.rows {
                            for cell in &mut row.cells {
                                let (ct, cs, cw) = translate_paragraph_with_spans(
                                    &cell.text,
                                    &cell.spans,
                                    &resolved_opts,
                                );
                                cell.text = ct;
                                cell.spans = cs;
                                words += cw;
                            }
                        }
                        cloned
                    });

                    let new_caption = p.image.as_ref().and_then(|img| {
                        img.caption.as_ref().map(|cap| {
                            let (ct, cw) = translate_text(cap, &resolved_opts);
                            words += cw;
                            ct
                        })
                    });

                    (new_text, new_spans, new_table, new_caption, words)
                })
                .collect();

            total_paragraphs += flow.paragraphs.len();
            for (p, (new_text, new_spans, new_table, new_caption, words)) in
                flow.paragraphs.iter_mut().zip(results.into_iter())
            {
                p.text = new_text;
                p.spans = new_spans;
                if let Some(tbl) = new_table {
                    p.table = Some(tbl);
                }
                if let (Some(img), Some(cap)) = (p.image.as_mut(), new_caption) {
                    img.caption = Some(cap);
                }
                total_words += words;
            }
        }
    }

    TranslateStats {
        paragraphs_processed: total_paragraphs,
        unique_segments: total_paragraphs,
        cache_hits: 0,
        words_translated: total_words,
        elapsed_ms: start.elapsed().as_millis() as u64,
        detected_source_lang: resolved_opts.source_lang,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::styles::CharacterFormat;

    #[test]
    fn translates_hebrew_to_english_with_prefixes_and_reordering() {
        let opts = TranslateOptions {
            source_lang: TranslationLanguage::He,
            target_lang: TranslationLanguage::En,
            ..Default::default()
        };
        let (tr, words) = translate_text("׳”׳¡׳₪׳¨ ׳”׳’׳“׳•׳ ׳•׳”׳˜׳•׳‘", &opts);
        assert!(words >= 3);
        let lower = tr.to_lowercase();
        assert!(lower.contains("big") && lower.contains("book"), "got: {tr}");
    }

    #[test]
    fn translates_aramaic_phrases_to_hebrew_and_english() {
        let to_he = TranslateOptions {
            source_lang: TranslationLanguage::Arc,
            target_lang: TranslationLanguage::He,
            ..Default::default()
        };
        let (tr_he, _) = translate_text("׳×׳ ׳• ׳¨׳‘׳ ׳ ׳׳׳™ ׳˜׳¢׳׳", &to_he);
        assert!(tr_he.contains("׳©׳ ׳• ׳—׳›׳׳™׳ ׳•") && tr_he.contains("׳׳” ׳”׳˜׳¢׳"), "got: {tr_he}");

        let to_en = TranslateOptions {
            source_lang: TranslationLanguage::Arc,
            target_lang: TranslationLanguage::En,
            ..Default::default()
        };
        let (tr_en, _) = translate_text("׳×׳ ׳• ׳¨׳‘׳ ׳ ׳׳׳™ ׳˜׳¢׳׳", &to_en);
        assert!(tr_en.contains("our Rabbis taught") && tr_en.contains("what is the reason"), "got: {tr_en}");
    }

    #[test]
    fn preserves_spans_when_translating_paragraph() {
        let text = "׳¡׳₪׳¨ ׳—׳“׳© ׳•׳˜׳•׳‘";
        let spans = vec![TextSpan::new(
            0,
            3,
            CharacterFormat {
                font_weight: Some(700),
                ..Default::default()
            },
        )];
        let opts = TranslateOptions {
            source_lang: TranslationLanguage::He,
            target_lang: TranslationLanguage::En,
            ..Default::default()
        };
        let (tr, out_spans, _) = translate_paragraph_with_spans(text, &spans, &opts);
        assert!(tr.to_lowercase().contains("book"), "got: {tr}");
        assert_eq!(out_spans.len(), 1);
        assert_eq!(out_spans[0].format.font_weight, Some(700));
        assert!(out_spans[0].end <= tr.chars().count());
    }

    #[test]
    fn batch_parallel_deduplicates_identical_segments() {
        let opts = TranslateOptions {
            source_lang: TranslationLanguage::He,
            target_lang: TranslationLanguage::En,
            ..Default::default()
        };
        let inputs = vec!["׳©׳׳•׳".to_string(); 50];
        let (out, stats) = translate_batch_parallel(&inputs, &opts);
        assert_eq!(out.len(), 50);
        assert_eq!(stats.unique_segments, 1);
        assert_eq!(stats.cache_hits, 49);
    }

    #[test]
    fn custom_glossary_overrides_lexicon() {
        let opts = TranslateOptions {
            source_lang: TranslationLanguage::He,
            target_lang: TranslationLanguage::En,
            glossary: vec![GlossaryEntry {
                source: "׳‘׳™׳× ׳׳“׳¨׳©".to_string(),
                target: "Beit Midrash".to_string(),
            }],
            ..Default::default()
        };
        let (tr, _) = translate_text("׳‘׳™׳× ׳׳“׳¨׳©", &opts);
        assert_eq!(tr, "Beit Midrash");
    }
}
