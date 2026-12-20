//! Shared translation types and script-based language detection for external translation APIs.
//!
//! Actual translation is performed exclusively via user-configured external APIs
//! (Google Cloud Translation, DeepL, Azure Translator, LibreTranslate, or AI model APIs)
//! inside `tok-desktop`.

use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub enum TranslationLanguage {
    #[default]
    Auto,
    He,
    En,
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

fn is_hebrew_char(c: char) -> bool {
    ('\u{0590}'..='\u{05FF}').contains(&c)
}

/// Detects whether text is primarily Hebrew or English based on character counts.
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
    if en_count > he_count || he_count == 0 {
        TranslationLanguage::En
    } else {
        TranslationLanguage::He
    }
}

/// Counts whitespace-separated word tokens in `text`.
pub fn count_words(text: &str) -> usize {
    text.split_whitespace().count()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn detects_hebrew_and_english() {
        assert_eq!(detect_language("שלום עולם"), TranslationLanguage::He);
        assert_eq!(detect_language("Hello world"), TranslationLanguage::En);
        assert_eq!(detect_language("12345"), TranslationLanguage::En);
        assert_eq!(
            detect_language("תנו רבנן מאי טעמא"),
            TranslationLanguage::He
        );
    }

    #[test]
    fn counts_words_correctly() {
        assert_eq!(count_words(""), 0);
        assert_eq!(count_words("  שלום   עולם  "), 2);
    }
}
