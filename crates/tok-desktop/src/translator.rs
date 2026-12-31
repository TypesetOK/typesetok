//! External API translation client for TypesetOK (Hebrew <-> English).
//!
//! Supports:
//! - Google Cloud Translation API v2 (`google_translate`)
//! - DeepL API (`deepl`)
//! - Microsoft Azure Translator API v3 (`azure`)
//! - LibreTranslate (`libretranslate`)
//! - OpenAI-compatible AI APIs (`openai_compatible`: OpenAI, OpenRouter, Groq, Ollama, etc.)
//! - Anthropic Claude API (`anthropic`)
//! - Google Gemini API (`gemini`)
//! - Reusing the existing AI Assistant settings (`use_ai_config`)
//!
//! API keys are stored encrypted via Windows DPAPI in `SettingsStore` and never leave Rust.

use crate::ai::{
    build_provider_chat_request, extract_chat_content, get_cached_http_client, mask_api_key_hint,
    read_response_text_limited, resolve_and_validate_ai_endpoint, resolve_config_from_map,
    send_provider_chat_with_retry, AiProvider, ResolvedAiConfig, DEFAULT_ANTHROPIC_BASE_URL,
    DEFAULT_ANTHROPIC_MODEL, DEFAULT_GEMINI_BASE_URL, DEFAULT_GEMINI_MODEL,
    DEFAULT_OPENAI_BASE_URL, DEFAULT_OPENAI_MODEL,
};
use crate::plugins::is_safer_environment;
use reqwest::Client;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::{BTreeMap, HashMap};
use std::time::Instant;
use tok_core::{
    count_words, detect_language, GlossaryEntry, TranslateOptions, TranslationLanguage,
};

pub const SETTING_TRANSLATE_PROVIDER: &str = "tok_translate_provider";
pub const SETTING_TRANSLATE_API_KEY: &str = "tok_translate_api_key";
pub const SETTING_TRANSLATE_BASE_URL: &str = "tok_translate_base_url";
pub const SETTING_TRANSLATE_MODEL: &str = "tok_translate_model";
pub const SETTING_TRANSLATE_REGION: &str = "tok_translate_region";

pub const DEFAULT_GOOGLE_TRANSLATE_URL: &str = "https://translation.googleapis.com";
pub const DEFAULT_DEEPL_FREE_URL: &str = "https://api-free.deepl.com";
pub const DEFAULT_DEEPL_PRO_URL: &str = "https://api.deepl.com";
pub const DEFAULT_AZURE_TRANSLATOR_URL: &str = "https://api.cognitive.microsofttranslator.com";
pub const DEFAULT_LIBRETRANSLATE_URL: &str = "https://libretranslate.com";

const TRANSLATE_TIMEOUT_SECS: u64 = 60;
const MT_BATCH_LIMIT: usize = 32;
const AI_BATCH_LIMIT: usize = 20;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "snake_case")]
pub enum TranslateProvider {
    #[default]
    GoogleTranslate,
    Deepl,
    Azure,
    Libretranslate,
    OpenaiCompatible,
    Anthropic,
    Gemini,
    UseAiConfig,
    OfflineLocal,
}

impl TranslateProvider {
    pub fn parse(raw: Option<&str>) -> Self {
        match raw.map(|s| s.trim().to_ascii_lowercase()).as_deref() {
            Some("deepl") => Self::Deepl,
            Some("azure") | Some("microsoft") => Self::Azure,
            Some("libretranslate") | Some("libre") => Self::Libretranslate,
            Some("openai_compatible") | Some("openai") => Self::OpenaiCompatible,
            Some("anthropic") | Some("claude") => Self::Anthropic,
            Some("gemini") => Self::Gemini,
            Some("use_ai_config") | Some("ai") => Self::UseAiConfig,
            Some("offline_local") | Some("offline") => Self::OfflineLocal,
            _ => Self::GoogleTranslate,
        }
    }

    pub fn default_base_url(self, api_key: Option<&str>) -> &'static str {
        match self {
            Self::GoogleTranslate => DEFAULT_GOOGLE_TRANSLATE_URL,
            Self::Deepl => {
                if api_key.is_some_and(|k| k.trim().ends_with(":fx")) {
                    DEFAULT_DEEPL_FREE_URL
                } else {
                    DEFAULT_DEEPL_PRO_URL
                }
            }
            Self::Azure => DEFAULT_AZURE_TRANSLATOR_URL,
            Self::Libretranslate => DEFAULT_LIBRETRANSLATE_URL,
            Self::OpenaiCompatible => DEFAULT_OPENAI_BASE_URL,
            Self::Anthropic => DEFAULT_ANTHROPIC_BASE_URL,
            Self::Gemini => DEFAULT_GEMINI_BASE_URL,
            Self::UseAiConfig | Self::OfflineLocal => "",
        }
    }

    pub fn default_model(self) -> &'static str {
        match self {
            Self::OpenaiCompatible => DEFAULT_OPENAI_MODEL,
            Self::Anthropic => DEFAULT_ANTHROPIC_MODEL,
            Self::Gemini => DEFAULT_GEMINI_MODEL,
            _ => "",
        }
    }

    pub fn is_ai_provider(self) -> bool {
        matches!(
            self,
            Self::OpenaiCompatible | Self::Anthropic | Self::Gemini | Self::UseAiConfig
        )
    }

    pub fn requires_api_key(self) -> bool {
        !matches!(
            self,
            Self::Libretranslate | Self::UseAiConfig | Self::OfflineLocal
        )
    }
}

/// Returns the canonical local directory where offline translation model packs are stored.
#[allow(dead_code)]
pub fn offline_models_dir(app_data_dir: &std::path::Path) -> std::path::PathBuf {
    app_data_dir.join("translation_models")
}

/// Enumerates installed offline translation model manifests under `dir`.
/// Does not download or bundle model weights automatically.
#[allow(dead_code)]
pub fn list_offline_models(dir: &std::path::Path) -> Vec<tok_core::OfflineModelInfo> {
    let Ok(entries) = std::fs::read_dir(dir) else {
        return Vec::new();
    };
    let mut models = Vec::new();
    for entry in entries.flatten() {
        let path = entry.path();
        if path.extension().and_then(|e| e.to_str()) != Some("json") {
            continue;
        }
        if let Ok(raw) = std::fs::read_to_string(&path) {
            if let Ok(info) = serde_json::from_str::<tok_core::OfflineModelInfo>(&raw) {
                models.push(info);
            }
        }
    }
    models
}

pub const OFFLINE_NOT_INSTALLED_MESSAGE: &str =
    "תשתית אופליין מוכנה — כרגע פעיל תרגום מקוון באמצעות API בלבד (לא מותקן מודל אופליין מקומי).";

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TranslateConfigView {
    pub provider: TranslateProvider,
    pub base_url: String,
    pub model: String,
    pub region: String,
    pub has_api_key: bool,
    pub api_key_hint: Option<String>,
    pub ai_config_ready: bool,
    pub ai_provider_label: String,
    pub safer_mode: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TranslateConnectionStatus {
    pub ok: bool,
    pub provider: TranslateProvider,
    pub sample_output: Option<String>,
    pub error: Option<String>,
}

#[derive(Debug, Clone)]
pub struct ResolvedTranslateConfig {
    pub provider: TranslateProvider,
    pub api_key: Option<String>,
    pub base_url: String,
    pub region: String,
    pub ai_cfg: Option<ResolvedAiConfig>,
}

#[derive(Debug, Clone)]
pub struct BatchTranslateOutcome {
    pub texts: Vec<String>,
    pub unique_segments: usize,
    pub cache_hits: usize,
    pub words_translated: usize,
    pub detected_source_lang: TranslationLanguage,
    pub elapsed_ms: u64,
}

pub fn get_config_view(map: &BTreeMap<String, String>) -> TranslateConfigView {
    let provider =
        TranslateProvider::parse(map.get(SETTING_TRANSLATE_PROVIDER).map(|s| s.as_str()));
    let api_key = map
        .get(SETTING_TRANSLATE_API_KEY)
        .map(|s| s.trim())
        .filter(|s| !s.is_empty());
    let base_url = map
        .get(SETTING_TRANSLATE_BASE_URL)
        .map(|s| s.trim())
        .unwrap_or("")
        .to_string();
    let model = map
        .get(SETTING_TRANSLATE_MODEL)
        .map(|s| s.trim())
        .unwrap_or("")
        .to_string();
    let region = map
        .get(SETTING_TRANSLATE_REGION)
        .map(|s| s.trim())
        .unwrap_or("")
        .to_string();
    let ai_cfg = resolve_config_from_map(map);
    let ai_config_ready = matches!(ai_cfg.provider, AiProvider::Ollama | AiProvider::LmStudio)
        || ai_cfg.api_key.is_some();

    TranslateConfigView {
        provider,
        base_url,
        model,
        region,
        has_api_key: api_key.is_some(),
        api_key_hint: api_key.and_then(mask_api_key_hint),
        ai_config_ready,
        ai_provider_label: format!("{} ({})", ai_cfg.provider.as_str(), ai_cfg.model),
        safer_mode: is_safer_environment(),
    }
}

pub fn resolve_config(map: &BTreeMap<String, String>) -> Result<ResolvedTranslateConfig, String> {
    let provider =
        TranslateProvider::parse(map.get(SETTING_TRANSLATE_PROVIDER).map(|s| s.as_str()));
    let api_key = map
        .get(SETTING_TRANSLATE_API_KEY)
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());
    let raw_base = map
        .get(SETTING_TRANSLATE_BASE_URL)
        .map(|s| s.trim())
        .filter(|s| !s.is_empty());
    let raw_model = map
        .get(SETTING_TRANSLATE_MODEL)
        .map(|s| s.trim())
        .filter(|s| !s.is_empty());
    let region = map
        .get(SETTING_TRANSLATE_REGION)
        .map(|s| s.trim().to_string())
        .unwrap_or_default();

    if provider == TranslateProvider::UseAiConfig {
        let ai_cfg = resolve_config_from_map(map);
        if !matches!(ai_cfg.provider, AiProvider::Ollama | AiProvider::LmStudio)
            && ai_cfg.api_key.is_none()
        {
            return Err(
                "No AI API key is configured yet. Configure the AI Assistant settings or enter a translation API key."
                    .to_string(),
            );
        }
        if ai_cfg.model.trim().is_empty() {
            return Err("AI model name is empty. Select a model in AI settings.".to_string());
        }
        return Ok(ResolvedTranslateConfig {
            provider,
            api_key: ai_cfg.api_key.clone(),
            base_url: ai_cfg.base_url.clone(),
            region,
            ai_cfg: Some(ai_cfg),
        });
    }

    if provider.requires_api_key() && api_key.is_none() {
        return Err(
            "Translation API key is not configured. Open the API settings inside the Translation dialog to enter your key."
                .to_string(),
        );
    }

    let base_url = raw_base
        .unwrap_or_else(|| provider.default_base_url(api_key.as_deref()))
        .to_string();
    let model = raw_model
        .unwrap_or_else(|| provider.default_model())
        .to_string();

    let ai_cfg = if provider.is_ai_provider() {
        let ai_provider = match provider {
            TranslateProvider::OpenaiCompatible => AiProvider::OpenaiCompatible,
            TranslateProvider::Anthropic => AiProvider::Anthropic,
            TranslateProvider::Gemini => AiProvider::Gemini,
            _ => unreachable!(),
        };
        Some(ResolvedAiConfig {
            enabled: true,
            provider: ai_provider,
            base_url: base_url.clone(),
            model: model.clone(),
            api_key: api_key.clone(),
            temperature: 0.1,
            timeout_secs: TRANSLATE_TIMEOUT_SECS,
            auto_repair: false,
            system_prompt: String::new(),
            num_ctx: 16_384,
            max_tokens: 4_096,
            compact_manifest: false,
        })
    } else {
        None
    };

    Ok(ResolvedTranslateConfig {
        provider,
        api_key,
        base_url,
        region,
        ai_cfg,
    })
}

fn lang_code(lang: TranslationLanguage) -> &'static str {
    match lang {
        TranslationLanguage::He => "he",
        TranslationLanguage::En => "en",
        TranslationLanguage::Auto => "auto",
    }
}

fn lang_name(lang: TranslationLanguage) -> &'static str {
    match lang {
        TranslationLanguage::He => "Hebrew",
        TranslationLanguage::En => "English",
        TranslationLanguage::Auto => "the source language",
    }
}

fn resolve_pair(
    sample_text: &str,
    opts: &TranslateOptions,
) -> (TranslationLanguage, TranslationLanguage) {
    let detected = detect_language(sample_text);
    let src = match opts.source_lang {
        TranslationLanguage::Auto => detected,
        other => other,
    };
    let dst = match opts.target_lang {
        TranslationLanguage::Auto => {
            if src == TranslationLanguage::En {
                TranslationLanguage::He
            } else {
                TranslationLanguage::En
            }
        }
        other => other,
    };
    (src, dst)
}

const SACRED_NAMES: &[&str] = &[
    "י-ה-ו-ה",
    "יהוה",
    "אלהים",
    "אלוהים",
    "אלקים",
    "אדני",
    "שדי",
    "צבאות",
    "ה'",
    "ה׳",
];

fn apply_placeholders(text: &str, opts: &TranslateOptions) -> (String, Vec<(String, String)>) {
    let mut out = text.to_string();
    let mut replacements: Vec<(String, String)> = Vec::new();
    let mut counter = 0usize;

    let mut protect = |needle: &str, target: &str| {
        if needle.is_empty() || !out.contains(needle) {
            return;
        }
        let token = format!("[[TOK_P{counter}]]");
        counter += 1;
        out = out.replace(needle, &token);
        replacements.push((token, target.to_string()));
    };

    // 1. Glossary terms (longest first to avoid partial overlap)
    let mut glossary: Vec<&GlossaryEntry> = opts
        .glossary
        .iter()
        .filter(|g| !g.source.trim().is_empty() && !g.target.trim().is_empty())
        .collect();
    glossary.sort_by_key(|a| std::cmp::Reverse(a.source.chars().count()));
    for entry in glossary {
        protect(entry.source.trim(), entry.target.trim());
    }

    // 2. Sacred names (only when preserving them)
    if opts.preserve_sacred_names {
        for &name in SACRED_NAMES {
            protect(name, name);
        }
    }

    (out, replacements)
}

fn restore_placeholders(mut text: String, replacements: &[(String, String)]) -> String {
    for (token, target) in replacements.iter().rev() {
        text = text.replace(token, target);
    }
    text
}

fn decode_basic_html_entities(s: &str) -> String {
    s.replace("&amp;", "&")
        .replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&quot;", "\"")
        .replace("&#39;", "'")
        .replace("&apos;", "'")
}

fn truncate_err(body: &str) -> String {
    let t = body.trim();
    if t.chars().count() > 280 {
        format!("{}...", t.chars().take(280).collect::<String>())
    } else {
        t.to_string()
    }
}

async fn call_google_translate(
    client: &Client,
    cfg: &ResolvedTranslateConfig,
    texts: &[String],
    src: TranslationLanguage,
    dst: TranslationLanguage,
    safer_mode: bool,
) -> Result<Vec<String>, String> {
    let base = resolve_and_validate_ai_endpoint(&cfg.base_url, safer_mode).await?;
    let endpoint = format!(
        "{}/language/translate/v2",
        base.as_str().trim_end_matches('/')
    );
    let api_key = cfg
        .api_key
        .as_deref()
        .ok_or_else(|| "Google Cloud Translation API key is missing.".to_string())?;
    let mut payload = json!({
        "q": texts,
        "target": lang_code(dst),
        "format": "text"
    });
    if src != TranslationLanguage::Auto {
        payload["source"] = json!(lang_code(src));
    }
    let resp = client
        .post(&endpoint)
        .header("X-Goog-Api-Key", api_key)
        .json(&payload)
        .send()
        .await
        .map_err(|e| format!("Google Translate request failed: {e}"))?;
    let status = resp.status();
    let body = read_response_text_limited(resp).await?;
    if !status.is_success() {
        return Err(format!(
            "Google Translate HTTP {}: {}",
            status.as_u16(),
            truncate_err(&body)
        ));
    }
    let val: Value =
        serde_json::from_str(&body).map_err(|e| format!("Invalid Google Translate JSON: {e}"))?;
    let items = val
        .get("data")
        .and_then(|d| d.get("translations"))
        .and_then(|t| t.as_array())
        .ok_or_else(|| "Google Translate response missing data.translations.".to_string())?;
    if items.len() != texts.len() {
        return Err(format!(
            "Google Translate returned {} items for {} inputs.",
            items.len(),
            texts.len()
        ));
    }
    Ok(items
        .iter()
        .map(|it| {
            let raw = it
                .get("translatedText")
                .and_then(|v| v.as_str())
                .unwrap_or("");
            decode_basic_html_entities(raw)
        })
        .collect())
}

async fn call_deepl(
    client: &Client,
    cfg: &ResolvedTranslateConfig,
    texts: &[String],
    src: TranslationLanguage,
    dst: TranslationLanguage,
    safer_mode: bool,
) -> Result<Vec<String>, String> {
    let base = resolve_and_validate_ai_endpoint(&cfg.base_url, safer_mode).await?;
    let base_str = base.as_str().trim_end_matches('/');
    let endpoint = if base_str.ends_with("/v2") {
        format!("{base_str}/translate")
    } else {
        format!("{base_str}/v2/translate")
    };
    let api_key = cfg
        .api_key
        .as_deref()
        .ok_or_else(|| "DeepL API key is missing.".to_string())?;
    let mut payload = json!({
        "text": texts,
        "target_lang": lang_code(dst).to_ascii_uppercase(),
    });
    if src != TranslationLanguage::Auto {
        payload["source_lang"] = json!(lang_code(src).to_ascii_uppercase());
    }
    let resp = client
        .post(&endpoint)
        .header("Authorization", format!("DeepL-Auth-Key {api_key}"))
        .json(&payload)
        .send()
        .await
        .map_err(|e| format!("DeepL request failed: {e}"))?;
    let status = resp.status();
    let body = read_response_text_limited(resp).await?;
    if !status.is_success() {
        return Err(format!(
            "DeepL HTTP {}: {}",
            status.as_u16(),
            truncate_err(&body)
        ));
    }
    let val: Value = serde_json::from_str(&body).map_err(|e| format!("Invalid DeepL JSON: {e}"))?;
    let items = val
        .get("translations")
        .and_then(|t| t.as_array())
        .ok_or_else(|| "DeepL response missing translations array.".to_string())?;
    if items.len() != texts.len() {
        return Err(format!(
            "DeepL returned {} items for {} inputs.",
            items.len(),
            texts.len()
        ));
    }
    Ok(items
        .iter()
        .map(|it| {
            it.get("text")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .to_string()
        })
        .collect())
}

async fn call_azure(
    client: &Client,
    cfg: &ResolvedTranslateConfig,
    texts: &[String],
    src: TranslationLanguage,
    dst: TranslationLanguage,
    safer_mode: bool,
) -> Result<Vec<String>, String> {
    let base = resolve_and_validate_ai_endpoint(&cfg.base_url, safer_mode).await?;
    let base_str = base.as_str().trim_end_matches('/');
    let mut endpoint = format!("{base_str}/translate?api-version=3.0&to={}", lang_code(dst));
    if src != TranslationLanguage::Auto {
        endpoint.push_str("&from=");
        endpoint.push_str(lang_code(src));
    }
    let api_key = cfg
        .api_key
        .as_deref()
        .ok_or_else(|| "Azure Translator API key is missing.".to_string())?;
    let payload: Vec<Value> = texts.iter().map(|t| json!({ "Text": t })).collect();
    let mut req = client
        .post(&endpoint)
        .header("Ocp-Apim-Subscription-Key", api_key)
        .json(&payload);
    if !cfg.region.trim().is_empty() {
        req = req.header("Ocp-Apim-Subscription-Region", cfg.region.trim());
    }
    let resp = req
        .send()
        .await
        .map_err(|e| format!("Azure Translator request failed: {e}"))?;
    let status = resp.status();
    let body = read_response_text_limited(resp).await?;
    if !status.is_success() {
        return Err(format!(
            "Azure Translator HTTP {}: {}",
            status.as_u16(),
            truncate_err(&body)
        ));
    }
    let items: Vec<Value> =
        serde_json::from_str(&body).map_err(|e| format!("Invalid Azure Translator JSON: {e}"))?;
    if items.len() != texts.len() {
        return Err(format!(
            "Azure Translator returned {} items for {} inputs.",
            items.len(),
            texts.len()
        ));
    }
    Ok(items
        .iter()
        .map(|it| {
            it.get("translations")
                .and_then(|arr| arr.as_array())
                .and_then(|arr| arr.first())
                .and_then(|t| t.get("text"))
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .to_string()
        })
        .collect())
}

async fn call_libretranslate(
    client: &Client,
    cfg: &ResolvedTranslateConfig,
    texts: &[String],
    src: TranslationLanguage,
    dst: TranslationLanguage,
    safer_mode: bool,
) -> Result<Vec<String>, String> {
    let base = resolve_and_validate_ai_endpoint(&cfg.base_url, safer_mode).await?;
    let endpoint = format!("{}/translate", base.as_str().trim_end_matches('/'));
    let mut results = Vec::with_capacity(texts.len());
    for text in texts {
        let mut payload = json!({
            "q": text,
            "source": lang_code(src),
            "target": lang_code(dst),
            "format": "text"
        });
        if let Some(key) = cfg.api_key.as_deref() {
            payload["api_key"] = json!(key);
        }
        let resp = client
            .post(&endpoint)
            .json(&payload)
            .send()
            .await
            .map_err(|e| format!("LibreTranslate request failed: {e}"))?;
        let status = resp.status();
        let body = read_response_text_limited(resp).await?;
        if !status.is_success() {
            return Err(format!(
                "LibreTranslate HTTP {}: {}",
                status.as_u16(),
                truncate_err(&body)
            ));
        }
        let val: Value =
            serde_json::from_str(&body).map_err(|e| format!("Invalid LibreTranslate JSON: {e}"))?;
        let translated = val
            .get("translatedText")
            .and_then(|v| v.as_str())
            .ok_or_else(|| "LibreTranslate response missing translatedText.".to_string())?;
        results.push(translated.to_string());
    }
    Ok(results)
}

fn parse_ai_json_array(raw: &str, expected: usize) -> Option<Vec<String>> {
    let trimmed = raw.trim();
    let stripped = trimmed
        .strip_prefix("```json")
        .or_else(|| trimmed.strip_prefix("```"))
        .and_then(|s| s.strip_suffix("```"))
        .map(str::trim)
        .unwrap_or(trimmed);
    if let Ok(arr) = serde_json::from_str::<Vec<String>>(stripped) {
        if arr.len() == expected {
            return Some(arr);
        }
    }
    if let Ok(val) = serde_json::from_str::<Value>(stripped) {
        if let Some(arr) = val.get("translations").and_then(|v| v.as_array()) {
            if arr.len() == expected {
                return arr
                    .iter()
                    .map(|v| v.as_str().map(str::to_string))
                    .collect::<Option<Vec<_>>>();
            }
        }
    }
    None
}

async fn call_ai_translate(
    client: &Client,
    cfg: &ResolvedTranslateConfig,
    texts: &[String],
    src: TranslationLanguage,
    dst: TranslationLanguage,
    opts: &TranslateOptions,
    safer_mode: bool,
) -> Result<Vec<String>, String> {
    let ai_cfg = cfg
        .ai_cfg
        .as_ref()
        .ok_or_else(|| "AI translation configuration missing.".to_string())?;
    let parsed_url = resolve_and_validate_ai_endpoint(&ai_cfg.base_url, safer_mode).await?;

    let mut rules = vec![format!(
        "Translate accurately from {} to {}.",
        lang_name(src),
        lang_name(dst)
    )];
    if opts.preserve_sacred_names {
        rules.push("Preserve Hebrew sacred names (shemot kodesh) unchanged.".to_string());
    }
    if opts.preserve_numbers_and_citations {
        rules.push("Preserve numbers, biblical/talmudic citations, and acronyms.".to_string());
    }
    if !opts.glossary.is_empty() {
        let pairs: Vec<String> = opts
            .glossary
            .iter()
            .filter(|g| !g.source.trim().is_empty() && !g.target.trim().is_empty())
            .map(|g| format!("{} => {}", g.source.trim(), g.target.trim()))
            .collect();
        if !pairs.is_empty() {
            rules.push(format!("Use this glossary strictly: {}", pairs.join("; ")));
        }
    }

    if texts.len() == 1 {
        let sys = format!(
            "{} Return ONLY the translated text with no preamble, quotes, or explanation.",
            rules.join(" ")
        );
        let turns = vec![json!({ "role": "user", "content": texts[0] })];
        let (endpoint, payload) =
            build_provider_chat_request(&parsed_url, ai_cfg, &sys, &turns, 0.1, false, false);
        let mut no_cb = None;
        let (status, body, _) = send_provider_chat_with_retry(
            client, &endpoint, ai_cfg, &payload, "tr", &mut no_cb, false,
        )
        .await?;
        if !(200..300).contains(&status) {
            return Err(format!("AI HTTP {status}: {}", truncate_err(&body)));
        }
        let out = extract_chat_content(ai_cfg.provider, status, &body)?;
        return Ok(vec![out.trim().to_string()]);
    }

    let sys = format!(
        "{} You will receive a JSON array of strings. Return ONLY a JSON object of the form {{\"translations\": [...]}} with the exact same number of strings in the exact same order.",
        rules.join(" ")
    );
    let input_json = serde_json::to_string(texts).map_err(|e| e.to_string())?;
    let turns = vec![json!({ "role": "user", "content": input_json })];
    let (endpoint, payload) =
        build_provider_chat_request(&parsed_url, ai_cfg, &sys, &turns, 0.1, true, false);
    let mut no_cb = None;
    let (status, body, _) = send_provider_chat_with_retry(
        client, &endpoint, ai_cfg, &payload, "tr-batch", &mut no_cb, false,
    )
    .await?;
    if !(200..300).contains(&status) {
        return Err(format!("AI HTTP {status}: {}", truncate_err(&body)));
    }
    let raw = extract_chat_content(ai_cfg.provider, status, &body)?;
    if let Some(arr) = parse_ai_json_array(&raw, texts.len()) {
        return Ok(arr);
    }

    // Fallback: translate items one by one if the model returned non-matching JSON shape
    let mut out = Vec::with_capacity(texts.len());
    for item in texts {
        let single = Box::pin(call_ai_translate(
            client,
            cfg,
            std::slice::from_ref(item),
            src,
            dst,
            opts,
            safer_mode,
        ))
        .await?;
        out.push(single.into_iter().next().unwrap_or_default());
    }
    Ok(out)
}

pub async fn translate_batch(
    settings_map: &BTreeMap<String, String>,
    texts: &[String],
    opts: &TranslateOptions,
) -> Result<BatchTranslateOutcome, String> {
    let start = Instant::now();
    if TranslateProvider::parse(
        settings_map
            .get(SETTING_TRANSLATE_PROVIDER)
            .map(String::as_str),
    ) == TranslateProvider::OfflineLocal
    {
        return Err(tok_core::TranslationError::OfflineModelNotInstalled {
            message: OFFLINE_NOT_INSTALLED_MESSAGE.to_string(),
        }
        .to_string());
    }
    let cfg = resolve_config(settings_map)?;
    let safer_mode = is_safer_environment();
    let client = get_cached_http_client(TRANSLATE_TIMEOUT_SECS, safer_mode)?;

    let sample = texts
        .iter()
        .find(|s| !s.trim().is_empty())
        .map(String::as_str)
        .unwrap_or("");
    let (src, dst) = resolve_pair(sample, opts);

    if texts.is_empty() || src == dst {
        return Ok(BatchTranslateOutcome {
            texts: texts.to_vec(),
            unique_segments: 0,
            cache_hits: 0,
            words_translated: 0,
            detected_source_lang: src,
            elapsed_ms: start.elapsed().as_millis() as u64,
        });
    }

    // Deduplicate identical non-empty segments to minimize external API calls & cost
    let mut unique_index: HashMap<&str, usize> = HashMap::new();
    let mut unique_raw: Vec<&str> = Vec::new();
    let mut mapping: Vec<Option<usize>> = Vec::with_capacity(texts.len());
    let mut non_empty_count = 0usize;

    for t in texts {
        if t.trim().is_empty() {
            mapping.push(None);
            continue;
        }
        non_empty_count += 1;
        if let Some(&u_idx) = unique_index.get(t.as_str()) {
            mapping.push(Some(u_idx));
        } else {
            let u_idx = unique_raw.len();
            unique_index.insert(t.as_str(), u_idx);
            unique_raw.push(t.as_str());
            mapping.push(Some(u_idx));
        }
    }

    let mut translated_unique: Vec<String> = Vec::with_capacity(unique_raw.len());
    let batch_size = if cfg.provider.is_ai_provider() {
        AI_BATCH_LIMIT
    } else {
        MT_BATCH_LIMIT
    };

    if cfg.provider.is_ai_provider() {
        for chunk in unique_raw.chunks(batch_size) {
            let owned: Vec<String> = chunk.iter().map(|s| (*s).to_string()).collect();
            let res = call_ai_translate(&client, &cfg, &owned, src, dst, opts, safer_mode).await?;
            translated_unique.extend(res);
        }
    } else {
        for chunk in unique_raw.chunks(batch_size) {
            let mut prepared = Vec::with_capacity(chunk.len());
            let mut reps = Vec::with_capacity(chunk.len());
            for &s in chunk {
                let (masked, r) = apply_placeholders(s, opts);
                prepared.push(masked);
                reps.push(r);
            }
            let raw_out = match cfg.provider {
                TranslateProvider::GoogleTranslate => {
                    call_google_translate(&client, &cfg, &prepared, src, dst, safer_mode).await?
                }
                TranslateProvider::Deepl => {
                    call_deepl(&client, &cfg, &prepared, src, dst, safer_mode).await?
                }
                TranslateProvider::Azure => {
                    call_azure(&client, &cfg, &prepared, src, dst, safer_mode).await?
                }
                TranslateProvider::Libretranslate => {
                    call_libretranslate(&client, &cfg, &prepared, src, dst, safer_mode).await?
                }
                _ => unreachable!(),
            };
            for (out_text, r) in raw_out.into_iter().zip(reps) {
                translated_unique.push(restore_placeholders(out_text, &r));
            }
        }
    }

    let words_translated: usize = unique_raw.iter().map(|s| count_words(s)).sum();
    let final_texts: Vec<String> = texts
        .iter()
        .zip(mapping.iter())
        .map(|(orig, maybe_idx)| match maybe_idx {
            Some(i) => translated_unique[*i].clone(),
            None => orig.clone(),
        })
        .collect();

    Ok(BatchTranslateOutcome {
        texts: final_texts,
        unique_segments: unique_raw.len(),
        cache_hits: non_empty_count.saturating_sub(unique_raw.len()),
        words_translated,
        detected_source_lang: src,
        elapsed_ms: start.elapsed().as_millis() as u64,
    })
}

pub async fn translate_single(
    settings_map: &BTreeMap<String, String>,
    text: &str,
    opts: &TranslateOptions,
) -> Result<(String, usize, TranslationLanguage), String> {
    let outcome = translate_batch(settings_map, &[text.to_string()], opts).await?;
    let out = outcome
        .texts
        .into_iter()
        .next()
        .unwrap_or_else(|| text.to_string());
    Ok((out, outcome.words_translated, outcome.detected_source_lang))
}

pub async fn test_connection(settings_map: &BTreeMap<String, String>) -> TranslateConnectionStatus {
    let provider = TranslateProvider::parse(
        settings_map
            .get(SETTING_TRANSLATE_PROVIDER)
            .map(|s| s.as_str()),
    );
    let opts = TranslateOptions {
        source_lang: TranslationLanguage::He,
        target_lang: TranslationLanguage::En,
        preserve_sacred_names: false,
        preserve_numbers_and_citations: false,
        glossary: Vec::new(),
    };
    match translate_single(settings_map, "שלום", &opts).await {
        Ok((sample, _, _)) => TranslateConnectionStatus {
            ok: true,
            provider,
            sample_output: Some(sample),
            error: None,
        },
        Err(err) => TranslateConnectionStatus {
            ok: false,
            provider,
            sample_output: None,
            error: Some(err),
        },
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn placeholders_roundtrip_glossary_and_sacred_names() {
        let opts = TranslateOptions {
            glossary: vec![GlossaryEntry {
                source: "בית מדרש".to_string(),
                target: "Beit Midrash".to_string(),
            }],
            preserve_sacred_names: true,
            ..Default::default()
        };
        let (masked, reps) = apply_placeholders("לומדים ב בית מדרש לפני ה'", &opts);
        assert!(!masked.contains("בית מדרש"));
        assert!(!masked.contains("ה'"));
        let restored = restore_placeholders(masked, &reps);
        assert!(restored.contains("Beit Midrash"));
        assert!(restored.contains("ה'"));
    }

    #[test]
    fn parses_ai_json_array_and_object_variants() {
        assert_eq!(
            parse_ai_json_array(r#"["a","b"]"#, 2),
            Some(vec!["a".to_string(), "b".to_string()])
        );
        assert_eq!(
            parse_ai_json_array("```json\n{\"translations\":[\"x\",\"y\"]}\n```", 2),
            Some(vec!["x".to_string(), "y".to_string()])
        );
        assert_eq!(parse_ai_json_array(r#"["only-one"]"#, 2), None);
    }

    #[test]
    fn deepl_selects_free_or_pro_endpoint_from_key_suffix() {
        assert_eq!(
            TranslateProvider::Deepl.default_base_url(Some("abc:fx")),
            DEFAULT_DEEPL_FREE_URL
        );
        assert_eq!(
            TranslateProvider::Deepl.default_base_url(Some("abc")),
            DEFAULT_DEEPL_PRO_URL
        );
    }

    #[test]
    fn offline_local_provider_returns_clear_not_installed_error() {
        let mut settings = BTreeMap::new();
        settings.insert(
            SETTING_TRANSLATE_PROVIDER.to_string(),
            "offline_local".to_string(),
        );
        let dir = offline_models_dir(std::path::Path::new("nonexistent_tok_test_dir"));
        assert!(list_offline_models(&dir).is_empty());
        let err = tauri::async_runtime::block_on(translate_batch(
            &settings,
            &["שלום".to_string()],
            &TranslateOptions::default(),
        ))
        .expect_err("offline without installed model must return clear status");
        assert!(err.contains("תשתית אופליין מוכנה"));
    }
}
