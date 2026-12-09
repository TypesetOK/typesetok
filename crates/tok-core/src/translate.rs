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
