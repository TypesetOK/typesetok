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

/// Installation state for a local offline translation model package.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum OfflineModelStatus {
    Ready,
    NotInstalled,
    Corrupt,
}

/// Metadata describing an offline translation model pack registered in the local models dir.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OfflineModelInfo {
    pub id: String,
    pub name: String,
    pub source_lang: TranslationLanguage,
    pub target_lang: TranslationLanguage,
    pub size_bytes: u64,
    pub status: OfflineModelStatus,
}

/// Structured segment preserving inline span/formatting metadata across translation engines.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TranslationSegment {
    pub id: String,
    pub text: String,
    #[serde(default)]
    pub spans_json: Vec<String>,
}

/// Progress snapshot emitted while processing multi-segment translation jobs.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TranslationProgress {
    pub completed: usize,
    pub total: usize,
    pub cache_hits: usize,
    pub cancelled: bool,
}

/// Errors produced by unified online/offline translation engines.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum TranslationError {
    OfflineModelNotInstalled { message: String },
    Cancelled,
    ProviderFailure { message: String },
}

impl std::fmt::Display for TranslationError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::OfflineModelNotInstalled { message } => write!(f, "{message}"),
            Self::Cancelled => write!(f, "Translation cancelled"),
            Self::ProviderFailure { message } => write!(f, "{message}"),
        }
    }
}

impl std::error::Error for TranslationError {}

/// Unified provider trait implemented by both online API clients and local offline engines.
pub trait TranslationProviderTrait: Send + Sync {
    fn provider_id(&self) -> &str;
    fn is_offline(&self) -> bool;
    fn translate_segments(
        &self,
        segments: &[TranslationSegment],
        options: &TranslateOptions,
    ) -> Result<Vec<TranslationSegment>, TranslationError>;
}

/// In-memory caching and progress-tracking orchestrator for any [`TranslationProviderTrait`].
pub struct OfflineTranslationRunner<'a> {
    provider: &'a dyn TranslationProviderTrait,
    cache: std::collections::HashMap<(TranslationLanguage, TranslationLanguage, String), String>,
}

impl<'a> OfflineTranslationRunner<'a> {
    pub fn new(provider: &'a dyn TranslationProviderTrait) -> Self {
        Self {
            provider,
            cache: std::collections::HashMap::new(),
        }
    }

    /// Translates `segments` while preserving inline `spans_json`, caching repeated text,
    /// checking `is_cancelled`, and reporting progress through `on_progress`.
    pub fn translate_batch(
        &mut self,
        segments: &[TranslationSegment],
        options: &TranslateOptions,
        is_cancelled: &dyn Fn() -> bool,
        on_progress: &mut dyn FnMut(TranslationProgress),
    ) -> Result<Vec<TranslationSegment>, TranslationError> {
        let total = segments.len();
        let mut results: Vec<Option<TranslationSegment>> = vec![None; total];
        let mut to_translate: Vec<(usize, TranslationSegment)> = Vec::new();
        let mut cache_hits = 0usize;

        for (idx, seg) in segments.iter().enumerate() {
            if is_cancelled() {
                on_progress(TranslationProgress {
                    completed: idx,
                    total,
                    cache_hits,
                    cancelled: true,
                });
                return Err(TranslationError::Cancelled);
            }
            let key = (options.source_lang, options.target_lang, seg.text.clone());
            if let Some(hit) = self.cache.get(&key) {
                cache_hits += 1;
                results[idx] = Some(TranslationSegment {
                    id: seg.id.clone(),
                    text: hit.clone(),
                    spans_json: seg.spans_json.clone(),
                });
            } else {
                to_translate.push((idx, seg.clone()));
            }
        }

        if !to_translate.is_empty() {
            if is_cancelled() {
                return Err(TranslationError::Cancelled);
            }
            let batch_in: Vec<TranslationSegment> =
                to_translate.iter().map(|(_, s)| s.clone()).collect();
            let batch_out = self.provider.translate_segments(&batch_in, options)?;
            if batch_out.len() != batch_in.len() {
                return Err(TranslationError::ProviderFailure {
                    message: format!(
                        "Provider {} returned {} segments for {} inputs",
                        self.provider.provider_id(),
                        batch_out.len(),
                        batch_in.len()
                    ),
                });
            }
            for ((idx, orig), translated) in to_translate.into_iter().zip(batch_out) {
                let key = (options.source_lang, options.target_lang, orig.text);
                self.cache.insert(key, translated.text.clone());
                results[idx] = Some(TranslationSegment {
                    id: orig.id,
                    text: translated.text,
                    spans_json: orig.spans_json,
                });
            }
        }

        on_progress(TranslationProgress {
            completed: total,
            total,
            cache_hits,
            cancelled: false,
        });

        Ok(results.into_iter().flatten().collect())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    struct MockOfflineProvider;

    impl TranslationProviderTrait for MockOfflineProvider {
        fn provider_id(&self) -> &str {
            "mock_offline"
        }

        fn is_offline(&self) -> bool {
            true
        }

        fn translate_segments(
            &self,
            segments: &[TranslationSegment],
            _options: &TranslateOptions,
        ) -> Result<Vec<TranslationSegment>, TranslationError> {
            Ok(segments
                .iter()
                .map(|s| TranslationSegment {
                    id: s.id.clone(),
                    text: format!("[EN] {}", s.text),
                    spans_json: s.spans_json.clone(),
                })
                .collect())
        }
    }

    #[test]
    fn mock_offline_provider_preserves_spans_and_caches() {
        let provider = MockOfflineProvider;
        let mut runner = OfflineTranslationRunner::new(&provider);
        let opts = TranslateOptions::default();
        let segs = vec![
            TranslationSegment {
                id: "p1".to_string(),
                text: "שלום עולם".to_string(),
                spans_json: vec![r#"{"bold":true,"start":0,"end":4}"#.to_string()],
            },
            TranslationSegment {
                id: "p2".to_string(),
                text: "בוקר טוב".to_string(),
                spans_json: Vec::new(),
            },
        ];
        let mut last_prog = None;
        let out = runner
            .translate_batch(&segs, &opts, &|| false, &mut |p| last_prog = Some(p))
            .expect("mock offline translation succeeds");
        assert_eq!(out.len(), 2);
        assert_eq!(out[0].text, "[EN] שלום עולם");
        assert_eq!(out[0].spans_json, segs[0].spans_json);
        assert_eq!(last_prog.unwrap().cache_hits, 0);

        let out2 = runner
            .translate_batch(&segs, &opts, &|| false, &mut |p| last_prog = Some(p))
            .expect("second pass hits cache");
        assert_eq!(out2, out);
        assert_eq!(last_prog.unwrap().cache_hits, 2);
    }

    #[test]
    fn offline_runner_respects_cancellation() {
        let provider = MockOfflineProvider;
        let mut runner = OfflineTranslationRunner::new(&provider);
        let segs = vec![TranslationSegment {
            id: "p1".to_string(),
            text: "בדיקה".to_string(),
            spans_json: Vec::new(),
        }];
        let err = runner
            .translate_batch(&segs, &TranslateOptions::default(), &|| true, &mut |_| {})
            .expect_err("should cancel");
        assert_eq!(err, TranslationError::Cancelled);
    }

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
