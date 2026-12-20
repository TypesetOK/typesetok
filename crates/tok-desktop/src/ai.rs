//! Opt-in AI editing and typesetting assistant client for TypesetOK.
//!
//! Supports local Ollama servers and any OpenAI-compatible chat endpoint.
//! Respects Safer-mode environments by blocking non-loopback network calls.
//! API keys remain inside the Rust host process and are never returned raw to the UI.

use crate::plugins::is_safer_environment;
use reqwest::{Client, Url};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::BTreeMap;
use std::time::{Duration, Instant};

pub const SETTING_AI_ENABLED: &str = "tok_ai_enabled";
pub const SETTING_AI_PROVIDER: &str = "tok_ai_provider";
pub const SETTING_AI_BASE_URL: &str = "tok_ai_base_url";
pub const SETTING_AI_MODEL: &str = "tok_ai_model";
pub const SETTING_AI_API_KEY: &str = "tok_ai_api_key";
pub const SETTING_AI_TEMPERATURE: &str = "tok_ai_temperature";
pub const SETTING_AI_TIMEOUT_SECS: &str = "tok_ai_timeout_secs";
pub const SETTING_AI_AUTO_REPAIR: &str = "tok_ai_auto_repair";
pub const SETTING_AI_SYSTEM_PROMPT: &str = "tok_ai_system_prompt";

pub const DEFAULT_OLLAMA_BASE_URL: &str = "http://127.0.0.1:11434";
pub const DEFAULT_OPENAI_BASE_URL: &str = "https://api.openai.com";
pub const DEFAULT_OPENAI_MODEL: &str = "gpt-4o-mini";
pub const DEFAULT_AI_TEMPERATURE: f64 = 0.2;
pub const DEFAULT_AI_TIMEOUT_SECS: u64 = 90;

const MAX_AI_INPUT_CHARS: usize = 12_000;
const MAX_AI_INSTRUCTION_CHARS: usize = 2_000;
const MAX_SYSTEM_PROMPT_CHARS: usize = 1_500;
const CONNECT_TEST_TIMEOUT_SECS: u64 = 10;
const MAX_REDIRECTS: usize = 3;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum AiProvider {
    Ollama,
    OpenaiCompatible,
}

impl AiProvider {
    pub fn parse(raw: Option<&str>) -> Self {
        match raw.map(|s| s.trim().to_ascii_lowercase()).as_deref() {
            Some("openai_compatible") | Some("openai") => Self::OpenaiCompatible,
            _ => Self::Ollama,
        }
    }

    pub fn default_base_url(self) -> &'static str {
        match self {
            Self::Ollama => DEFAULT_OLLAMA_BASE_URL,
            Self::OpenaiCompatible => DEFAULT_OPENAI_BASE_URL,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum AiTaskKind {
    Proofread,
    Polish,
    Punctuate,
    ExpandAbbreviations,
    StructureHeadings,
    ExtractCitations,
    Custom,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AiConfigView {
    pub enabled: bool,
    pub provider: AiProvider,
    pub base_url: String,
    pub model: String,
    pub has_api_key: bool,
    pub api_key_hint: Option<String>,
    pub temperature: f64,
    pub timeout_secs: u64,
    pub auto_repair: bool,
    pub system_prompt: String,
    pub safer_mode_active: bool,
    pub endpoint_blocked_by_safer: bool,
}

#[derive(Debug, Clone, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct AiConnectionRequest {
    pub provider: Option<AiProvider>,
    pub base_url: Option<String>,
    pub api_key: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AiConnectionStatus {
    pub ok: bool,
    pub provider: AiProvider,
    pub base_url: String,
    pub models: Vec<String>,
    pub error: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AiRunRequest {
    pub task: AiTaskKind,
    pub text: String,
    pub instruction: Option<String>,
    pub language: Option<String>,
    #[serde(default)]
    pub request_id: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AiRunResponse {
    pub result_text: String,
    pub provider: AiProvider,
    pub model: String,
    pub duration_ms: u64,
}

#[derive(Debug, Clone)]
struct ResolvedAiConfig {
    enabled: bool,
    provider: AiProvider,
    base_url: String,
    model: String,
    api_key: Option<String>,
    temperature: f64,
    timeout_secs: u64,
    auto_repair: bool,
    system_prompt: String,
}

fn mask_api_key_hint(key: &str) -> Option<String> {
    let trimmed = key.trim();
    if trimmed.is_empty() {
        return None;
    }
    let chars: Vec<char> = trimmed.chars().collect();
    if chars.len() >= 8 {
        let tail: String = chars[chars.len() - 4..].iter().collect();
        Some(format!("...{tail}"))
    } else {
        Some("...".to_string())
    }
}

fn resolve_config_from_map(map: &BTreeMap<String, String>) -> ResolvedAiConfig {
    let enabled = map
        .get(SETTING_AI_ENABLED)
        .is_some_and(|v| matches!(v.trim().to_ascii_lowercase().as_str(), "true" | "1" | "yes"));
    let provider = AiProvider::parse(map.get(SETTING_AI_PROVIDER).map(|s| s.as_str()));
    let base_url = map
        .get(SETTING_AI_BASE_URL)
        .map(|s| s.trim())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| provider.default_base_url())
        .to_string();
    let model = map
        .get(SETTING_AI_MODEL)
        .map(|s| s.trim().to_string())
        .unwrap_or_else(|| {
            if provider == AiProvider::OpenaiCompatible {
                DEFAULT_OPENAI_MODEL.to_string()
            } else {
                String::new()
            }
        });
    let api_key = map
        .get(SETTING_AI_API_KEY)
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());
    let temperature = map
        .get(SETTING_AI_TEMPERATURE)
        .and_then(|s| s.trim().parse::<f64>().ok())
        .filter(|v| v.is_finite())
        .map(|v| v.clamp(0.0, 1.5))
        .unwrap_or(DEFAULT_AI_TEMPERATURE);
    let timeout_secs = map
        .get(SETTING_AI_TIMEOUT_SECS)
        .and_then(|s| s.trim().parse::<u64>().ok())
        .map(|v| v.clamp(15, 300))
        .unwrap_or(DEFAULT_AI_TIMEOUT_SECS);
    let auto_repair = map
        .get(SETTING_AI_AUTO_REPAIR)
        .map(|s| !matches!(s.trim().to_ascii_lowercase().as_str(), "false" | "0" | "no"))
        .unwrap_or(true);
    let system_prompt: String = map
        .get(SETTING_AI_SYSTEM_PROMPT)
        .map(|s| s.trim().chars().take(MAX_SYSTEM_PROMPT_CHARS).collect())
        .unwrap_or_default();

    ResolvedAiConfig {
        enabled,
        provider,
        base_url,
        model,
        api_key,
        temperature,
        timeout_secs,
        auto_repair,
        system_prompt,
    }
}

pub fn get_config_view(settings_map: &BTreeMap<String, String>) -> AiConfigView {
    let cfg = resolve_config_from_map(settings_map);
    let safer_mode_active = is_safer_environment();
    let endpoint_blocked_by_safer = safer_mode_active
        && Url::parse(&cfg.base_url)
            .map(|u| !is_loopback_url(&u))
            .unwrap_or(true);

    AiConfigView {
        enabled: cfg.enabled,
        provider: cfg.provider,
        base_url: cfg.base_url,
        model: cfg.model,
        has_api_key: cfg.api_key.is_some(),
        api_key_hint: cfg.api_key.as_deref().and_then(mask_api_key_hint),
        temperature: cfg.temperature,
        timeout_secs: cfg.timeout_secs,
        auto_repair: cfg.auto_repair,
        system_prompt: cfg.system_prompt,
        safer_mode_active,
        endpoint_blocked_by_safer,
    }
}

pub fn is_loopback_url(url: &Url) -> bool {
    match url.host_str() {
        Some(host) => {
            let h = host
                .trim_start_matches('[')
                .trim_end_matches(']')
                .to_ascii_lowercase();
            h == "localhost" || h == "127.0.0.1" || h == "::1"
        }
        None => false,
    }
}

const MAX_RESPONSE_BYTES: usize = 4 * 1024 * 1024;

fn is_disallowed_private_ip(host: &str) -> bool {
    let trimmed = host.trim_start_matches('[').trim_end_matches(']');
    if let Ok(ip) = trimmed.parse::<std::net::IpAddr>() {
        match ip {
            std::net::IpAddr::V4(v4) => {
                v4.is_private()
                    || v4.is_link_local()
                    || v4.is_unspecified()
                    || v4.is_broadcast()
                    || v4.is_multicast()
            }
            std::net::IpAddr::V6(v6) => {
                v6.is_unspecified()
                    || v6.is_multicast()
                    || (v6.segments()[0] & 0xfe00) == 0xfc00
                    || (v6.segments()[0] & 0xffc0) == 0xfe80
            }
        }
    } else {
        false
    }
}

async fn read_response_text_limited(mut resp: reqwest::Response) -> Result<String, String> {
    if let Some(len) = resp.content_length() {
        if len as usize > MAX_RESPONSE_BYTES {
            return Err("AI server response exceeded maximum allowed size (4 MB).".to_string());
        }
    }
    let mut buf = Vec::new();
    while let Some(chunk) = resp
        .chunk()
        .await
        .map_err(|e| format!("Failed reading AI response body: {e}"))?
    {
        if buf.len().saturating_add(chunk.len()) > MAX_RESPONSE_BYTES {
            return Err("AI server response exceeded maximum allowed size (4 MB).".to_string());
        }
        buf.extend_from_slice(&chunk);
    }
    String::from_utf8(buf).map_err(|e| format!("AI server returned invalid UTF-8: {e}"))
}

/// Validates the AI endpoint URL against scheme, credentials, TLS, and Safer-mode rules.
pub fn validate_ai_endpoint(raw_url: &str, safer_mode: bool) -> Result<Url, String> {
    let trimmed = raw_url.trim();
    if trimmed.is_empty() {
        return Err("AI endpoint URL is empty.".to_string());
    }
    let url = Url::parse(trimmed).map_err(|e| format!("Invalid AI endpoint URL: {e}"))?;
    let scheme = url.scheme();
    if scheme != "http" && scheme != "https" {
        return Err(format!(
            "Unsupported AI endpoint scheme '{scheme}'. Expected http or https."
        ));
    }
    if !url.username().is_empty() || url.password().is_some() {
        return Err("AI endpoint URL must not include embedded credentials.".to_string());
    }
    let host = url
        .host_str()
        .ok_or_else(|| "AI endpoint URL is missing a host.".to_string())?;

    let loopback = is_loopback_url(&url);
    if !loopback && is_disallowed_private_ip(host) {
        return Err(
            "AI endpoint cannot target private, link-local, or unspecified IP addresses."
                .to_string(),
        );
    }
    if safer_mode && !loopback {
        return Err(
            "Safer mode is active: external AI endpoints are blocked. Use a local loopback server (for example http://127.0.0.1:11434)."
                .to_string(),
        );
    }
    if scheme == "http" && !loopback {
        return Err(
            "Remote AI endpoints must use HTTPS. Plain HTTP is allowed only for localhost/127.0.0.1."
                .to_string(),
        );
    }

    Ok(url)
}

pub fn build_endpoint_url(base: &Url, provider: AiProvider, route: &str) -> String {
    let mut sanitized = base.clone();
    sanitized.set_fragment(None);
    sanitized.set_query(None);
    let base_str = sanitized.as_str().trim_end_matches('/');
    match (provider, route) {
        (AiProvider::Ollama, "models") => format!("{base_str}/api/tags"),
        (AiProvider::Ollama, "chat") => format!("{base_str}/api/chat"),
        (AiProvider::OpenaiCompatible, "models") => {
            if base_str.ends_with("/v1") {
                format!("{base_str}/models")
            } else {
                format!("{base_str}/v1/models")
            }
        }
        (AiProvider::OpenaiCompatible, "chat") => {
            if base_str.ends_with("/v1") {
                format!("{base_str}/chat/completions")
            } else {
                format!("{base_str}/v1/chat/completions")
            }
        }
        _ => base_str.to_string(),
    }
}

pub fn build_task_prompts(
    task: AiTaskKind,
    text: &str,
    instruction: Option<&str>,
    language: Option<&str>,
) -> Result<(String, String), String> {
    build_task_prompts_with_extra(task, text, instruction, language, None)
}

pub fn build_task_prompts_with_extra(
    task: AiTaskKind,
    text: &str,
    instruction: Option<&str>,
    language: Option<&str>,
    house_style: Option<&str>,
) -> Result<(String, String), String> {
    let trimmed_text = text.trim();
    if trimmed_text.is_empty() {
        return Err("Input text is empty.".to_string());
    }
    if trimmed_text.chars().count() > MAX_AI_INPUT_CHARS {
        return Err(format!(
            "Input text exceeds the maximum length of {MAX_AI_INPUT_CHARS} characters."
        ));
    }

    let extra = instruction.map(|s| s.trim()).unwrap_or("");
    if extra.chars().count() > MAX_AI_INSTRUCTION_CHARS {
        return Err(format!(
            "Instruction exceeds the maximum length of {MAX_AI_INSTRUCTION_CHARS} characters."
        ));
    }
    if task == AiTaskKind::Custom && extra.is_empty() {
        return Err("Custom task requires an instruction.".to_string());
    }

    let reply_lang_note = match language.map(|s| s.trim().to_ascii_lowercase()).as_deref() {
        Some("en") => "Preserve the language of the input text.",
        _ => "Preserve the original language of the input text (Hebrew, Aramaic, or English).",
    };

    let guardrails = format!(
        "You are a precise editorial and typesetting assistant inside TypesetOK. \
         {reply_lang_note} \
         Preserve existing Hebrew nikud (vowel marks), cantillation marks (te'amim), \
         sacred names (shemot kodesh), citations, and quotation intent unless explicitly instructed otherwise. \
         Do not invent sources or commentary. \
         Return ONLY the revised text with no preamble, explanation, or markdown code fences."
    );

    let task_directive = match task {
        AiTaskKind::Proofread => {
            "Task: Proofread the text. Fix clear spelling mistakes, typos, doubled words, and obvious grammar errors while keeping wording faithful to the author's style."
        }
        AiTaskKind::Polish => {
            "Task: Polish style, clarity, and flow without changing meaning, halakhic/academic terminology, or register."
        }
        AiTaskKind::Punctuate => {
            "Task: Add or refine accurate punctuation (commas, periods, colons, quotation marks) suitable for print typesetting, preserving all words and nikud."
        }
        AiTaskKind::ExpandAbbreviations => {
            "Task: Expand Hebrew/rabbinic abbreviations (rashei tevot) cleanly in context where unambiguous, preserving uncertain abbreviations as-is."
        }
        AiTaskKind::StructureHeadings => {
            "Task: Organize the text with clean, concise section/subsection headings suitable for book typesetting while preserving every word of the body text unchanged."
        }
        AiTaskKind::ExtractCitations => {
            "Task: Extract a deduplicated list of biblical, talmudic, midrashic, halakhic, or scholarly citations/sources found in the text, one per line. Do not invent sources."
        }
        AiTaskKind::Custom => {
            "Task: Follow the user's editing instruction precisely on the provided text."
        }
    };

    let mut system_prompt = format!("{guardrails}\n{task_directive}");
    if let Some(hs) = house_style.map(str::trim).filter(|s| !s.is_empty()) {
        system_prompt.push_str(&format!("\nHouse style guidelines: {hs}"));
    }
    if !extra.is_empty() {
        system_prompt.push_str(&format!("\nAdditional instruction: {extra}"));
    }

    Ok((system_prompt, trimmed_text.to_string()))
}

fn strip_markdown_fence(raw: &str) -> String {
    let without_thinking = crate::ai_ir::strip_reasoning_blocks(raw);
    let trimmed = without_thinking.trim();
    if let Some(rest) = trimmed.strip_prefix("```") {
        let after_lang = rest.find('\n').map(|idx| &rest[idx + 1..]).unwrap_or(rest);
        if let Some(inner) = after_lang.strip_suffix("```") {
            return inner.trim().to_string();
        }
    }
    trimmed.to_string()
}

pub fn parse_ollama_models(json_val: &Value) -> Vec<String> {
    json_val
        .get("models")
        .and_then(|v| v.as_array())
        .map(|arr| {
            arr.iter()
                .filter_map(|item| item.get("name").and_then(|n| n.as_str()))
                .map(|s| s.to_string())
                .collect()
        })
        .unwrap_or_default()
}

pub fn parse_openai_models(json_val: &Value) -> Vec<String> {
    let mut ids: Vec<String> = json_val
        .get("data")
        .and_then(|v| v.as_array())
        .map(|arr| {
            arr.iter()
                .filter_map(|item| item.get("id").and_then(|n| n.as_str()))
                .map(|s| s.to_string())
                .collect()
        })
        .unwrap_or_default();
    ids.sort();
    ids
}

pub fn parse_ollama_chat_content(json_val: &Value) -> Result<String, String> {
    let content = json_val
        .get("message")
        .and_then(|m| m.get("content"))
        .and_then(|c| c.as_str())
        .ok_or_else(|| "Ollama response did not contain message.content.".to_string())?;
    let cleaned = strip_markdown_fence(content);
    if cleaned.is_empty() {
        return Err("AI model returned an empty response.".to_string());
    }
    Ok(cleaned)
}

pub fn parse_openai_chat_content(json_val: &Value) -> Result<String, String> {
    let content = json_val
        .get("choices")
        .and_then(|c| c.as_array())
        .and_then(|arr| arr.first())
        .and_then(|first| first.get("message"))
        .and_then(|m| m.get("content"))
        .and_then(|c| c.as_str())
        .ok_or_else(|| "Response did not contain choices[0].message.content.".to_string())?;
    let cleaned = strip_markdown_fence(content);
    if cleaned.is_empty() {
        return Err("AI model returned an empty response.".to_string());
    }
    Ok(cleaned)
}

fn build_http_client(timeout_secs: u64, safer_mode: bool) -> Result<Client, String> {
    let redirect_policy = reqwest::redirect::Policy::custom(move |attempt| {
        if attempt.previous().len() >= MAX_REDIRECTS {
            return attempt.error("Too many redirects from AI endpoint.");
        }
        if let Err(err) = validate_ai_endpoint(attempt.url().as_str(), safer_mode) {
            return attempt.error(err);
        }
        attempt.follow()
    });
    Client::builder()
        .timeout(Duration::from_secs(timeout_secs))
        .redirect(redirect_policy)
        .build()
        .map_err(|e| format!("Failed to initialize HTTP client: {e}"))
}

pub async fn test_connection(
    settings_map: &BTreeMap<String, String>,
    req: AiConnectionRequest,
) -> AiConnectionStatus {
    let saved = resolve_config_from_map(settings_map);
    let provider = req.provider.unwrap_or(saved.provider);
    let supplied_base = req
        .base_url
        .as_deref()
        .map(|s| s.trim())
        .filter(|s| !s.is_empty());
    let base_url_raw = supplied_base.unwrap_or(saved.base_url.as_str()).to_string();
    let parsed_url = match validate_ai_endpoint(&base_url_raw, is_safer_environment()) {
        Ok(u) => u,
        Err(err) => {
            return AiConnectionStatus {
                ok: false,
                provider,
                base_url: base_url_raw,
                models: Vec::new(),
                error: Some(err),
            };
        }
    };
    let same_origin_as_saved = Url::parse(&saved.base_url)
        .map(|saved_url| {
            saved_url.scheme() == parsed_url.scheme()
                && saved_url.host_str() == parsed_url.host_str()
                && saved_url.port_or_known_default() == parsed_url.port_or_known_default()
        })
        .unwrap_or(false);
    let api_key = req
        .api_key
        .as_deref()
        .map(|s| s.trim())
        .filter(|s| !s.is_empty())
        .map(|s| s.to_string())
        .or_else(|| {
            if same_origin_as_saved {
                saved.api_key
            } else {
                None
            }
        });

    let endpoint = build_endpoint_url(&parsed_url, provider, "models");
    let client = match build_http_client(CONNECT_TEST_TIMEOUT_SECS, is_safer_environment()) {
        Ok(c) => c,
        Err(err) => {
            return AiConnectionStatus {
                ok: false,
                provider,
                base_url: base_url_raw,
                models: Vec::new(),
                error: Some(err),
            };
        }
    };

    let mut request = client.get(&endpoint);
    if provider == AiProvider::OpenaiCompatible {
        if let Some(key) = api_key.as_deref() {
            request = request.bearer_auth(key);
        }
    }

    let resp = match request.send().await {
        Ok(r) => r,
        Err(e) => {
            return AiConnectionStatus {
                ok: false,
                provider,
                base_url: base_url_raw,
                models: Vec::new(),
                error: Some(format!("Connection failed: {e}")),
            };
        }
    };

    if !resp.status().is_success() {
        let status = resp.status();
        let body = read_response_text_limited(resp).await.unwrap_or_default();
        let snippet: String = body.chars().take(240).collect();
        return AiConnectionStatus {
            ok: false,
            provider,
            base_url: base_url_raw,
            models: Vec::new(),
            error: Some(if snippet.trim().is_empty() {
                format!("HTTP {status}")
            } else {
                format!("HTTP {status}: {snippet}")
            }),
        };
    }

    let raw_json = match read_response_text_limited(resp).await {
        Ok(s) => s,
        Err(e) => {
            return AiConnectionStatus {
                ok: false,
                provider,
                base_url: base_url_raw,
                models: Vec::new(),
                error: Some(e),
            };
        }
    };
    let json_val: Value = match serde_json::from_str(&raw_json) {
        Ok(v) => v,
        Err(e) => {
            return AiConnectionStatus {
                ok: false,
                provider,
                base_url: base_url_raw,
                models: Vec::new(),
                error: Some(format!("Invalid JSON response: {e}")),
            };
        }
    };

    let models = match provider {
        AiProvider::Ollama => parse_ollama_models(&json_val),
        AiProvider::OpenaiCompatible => parse_openai_models(&json_val),
    };

    AiConnectionStatus {
        ok: true,
        provider,
        base_url: base_url_raw,
        models,
        error: None,
    }
}

pub async fn run_task(
    settings_map: &BTreeMap<String, String>,
    req: AiRunRequest,
) -> Result<AiRunResponse, String> {
    let cfg = resolve_config_from_map(settings_map);
    if !cfg.enabled {
        return Err("AI assistant is disabled. Enable it in Settings > AI Assistant.".to_string());
    }
    if cfg.model.trim().is_empty() {
        return Err(
            "No AI model configured. Choose a model in Settings > AI Assistant.".to_string(),
        );
    }

    let parsed_url = validate_ai_endpoint(&cfg.base_url, is_safer_environment())?;
    let (system_prompt, user_text) = build_task_prompts_with_extra(
        req.task,
        &req.text,
        req.instruction.as_deref(),
        req.language.as_deref(),
        if cfg.system_prompt.is_empty() {
            None
        } else {
            Some(cfg.system_prompt.as_str())
        },
    )?;

    let endpoint = build_endpoint_url(&parsed_url, cfg.provider, "chat");
    let client = build_http_client(cfg.timeout_secs, is_safer_environment())?;

    let body = match cfg.provider {
        AiProvider::Ollama => json!({
            "model": cfg.model,
            "stream": false,
            "options": {
                "temperature": cfg.temperature
            },
            "messages": [
                { "role": "system", "content": system_prompt },
                { "role": "user", "content": user_text }
            ]
        }),
        AiProvider::OpenaiCompatible => json!({
            "model": cfg.model,
            "temperature": cfg.temperature,
            "messages": [
                { "role": "system", "content": system_prompt },
                { "role": "user", "content": user_text }
            ]
        }),
    };

    let mut request = client.post(&endpoint).json(&body);
    if cfg.provider == AiProvider::OpenaiCompatible {
        if let Some(key) = cfg.api_key.as_deref() {
            request = request.bearer_auth(key);
        }
    }

    let started = Instant::now();
    let resp = request
        .send()
        .await
        .map_err(|e| format!("AI request failed: {e}"))?;

    if !resp.status().is_success() {
        let status = resp.status();
        let err_body = read_response_text_limited(resp).await.unwrap_or_default();
        let snippet: String = err_body.chars().take(320).collect();
        return Err(if snippet.trim().is_empty() {
            format!("AI server returned HTTP {status}")
        } else {
            format!("AI server returned HTTP {status}: {snippet}")
        });
    }

    let raw_body = read_response_text_limited(resp).await?;
    let json_val: Value =
        serde_json::from_str(&raw_body).map_err(|e| format!("Invalid AI response JSON: {e}"))?;

    let result_text = match cfg.provider {
        AiProvider::Ollama => parse_ollama_chat_content(&json_val)?,
        AiProvider::OpenaiCompatible => parse_openai_chat_content(&json_val)?,
    };

    Ok(AiRunResponse {
        result_text,
        provider: cfg.provider,
        model: cfg.model,
        duration_ms: started.elapsed().as_millis() as u64,
    })
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AiChatMessage {
    pub role: String,
    pub content: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AiCommandPlanRequest {
    pub user_prompt: String,
    pub document_snapshot: Value,
    #[serde(default)]
    pub history: Vec<AiChatMessage>,
    #[serde(default)]
    pub screenshot_base64: Option<String>,
    #[serde(default)]
    pub language: Option<String>,
    #[serde(default)]
    pub request_id: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AiCommandPlanResponse {
    pub summary: String,
    pub accepted_actions: Vec<crate::ai_ir::AiIrOp>,
    pub rejected_actions: Vec<crate::ai_ir::RejectedIrAction>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub warnings: Vec<crate::ai_ir::IrWarning>,
    pub raw_json: String,
    pub provider: AiProvider,
    pub model: String,
    pub duration_ms: u64,
    pub screenshot_sent: bool,
    pub repair_attempts: u32,
}

async fn send_ir_chat(
    client: &Client,
    endpoint: &str,
    cfg: &ResolvedAiConfig,
    messages: Vec<Value>,
    plan_temperature: f64,
    use_json_mode: bool,
) -> Result<(u16, String), String> {
    let body = match cfg.provider {
        AiProvider::Ollama => json!({
            "model": cfg.model,
            "stream": false,
            "format": "json",
            "options": {
                "temperature": plan_temperature
            },
            "messages": messages
        }),
        AiProvider::OpenaiCompatible => {
            let mut payload = json!({
                "model": cfg.model,
                "temperature": plan_temperature,
                "messages": messages
            });
            if use_json_mode {
                payload["response_format"] = json!({ "type": "json_object" });
            }
            payload
        }
    };

    let mut request = client.post(endpoint).json(&body);
    if cfg.provider == AiProvider::OpenaiCompatible {
        if let Some(key) = cfg.api_key.as_deref() {
            request = request.bearer_auth(key);
        }
    }

    let resp = request
        .send()
        .await
        .map_err(|e| format!("AI command plan request failed: {e}"))?;
    let status = resp.status().as_u16();
    let text = read_response_text_limited(resp).await.unwrap_or_default();
    Ok((status, text))
}

fn extract_chat_content(
    provider: AiProvider,
    status: u16,
    raw_body: &str,
) -> Result<String, String> {
    if !(200..300).contains(&status) {
        let snippet: String = raw_body.chars().take(320).collect();
        return Err(if snippet.trim().is_empty() {
            format!("AI server returned HTTP {status}")
        } else {
            format!("AI server returned HTTP {status}: {snippet}")
        });
    }
    let json_val: Value =
        serde_json::from_str(raw_body).map_err(|e| format!("Invalid AI response JSON: {e}"))?;
    match provider {
        AiProvider::Ollama => parse_ollama_chat_content(&json_val),
        AiProvider::OpenaiCompatible => parse_openai_chat_content(&json_val),
    }
}

pub async fn run_command_plan(
    settings_map: &BTreeMap<String, String>,
    req: AiCommandPlanRequest,
) -> Result<AiCommandPlanResponse, String> {
    let cfg = resolve_config_from_map(settings_map);
    if !cfg.enabled {
        return Err("AI assistant is disabled. Enable it in Settings > AI Assistant.".to_string());
    }
    if cfg.model.trim().is_empty() {
        return Err(
            "No AI model configured. Choose a model in Settings > AI Assistant.".to_string(),
        );
    }

    let parsed_url = validate_ai_endpoint(&cfg.base_url, is_safer_environment())?;
    let screenshot = crate::ai_ir::normalize_screenshot_base64(req.screenshot_base64.as_deref())?;
    let has_screenshot = screenshot.is_some();

    let (system_prompt, user_message) = crate::ai_ir::build_ir_prompts_with_options(
        &req.user_prompt,
        &req.document_snapshot,
        req.language.as_deref(),
        has_screenshot,
        if cfg.system_prompt.is_empty() {
            None
        } else {
            Some(cfg.system_prompt.as_str())
        },
    )?;

    let endpoint = build_endpoint_url(&parsed_url, cfg.provider, "chat");
    let client = build_http_client(cfg.timeout_secs, is_safer_environment())?;
    let plan_temperature = cfg.temperature.min(0.4);

    // Keep up to the last 12 prior user/assistant turns for multi-turn chat iteration.
    let history_msgs: Vec<Value> = req
        .history
        .iter()
        .filter(|m| {
            let role = m.role.trim();
            (role == "user" || role == "assistant") && !m.content.trim().is_empty()
        })
        .rev()
        .take(12)
        .collect::<Vec<_>>()
        .into_iter()
        .rev()
        .map(|m| {
            let content: String = m.content.trim().chars().take(4_000).collect();
            json!({ "role": m.role.trim(), "content": content })
        })
        .collect();

    let mut base_messages = vec![json!({ "role": "system", "content": system_prompt })];
    base_messages.extend(history_msgs);
    match cfg.provider {
        AiProvider::Ollama => {
            let mut user_msg = json!({
                "role": "user",
                "content": user_message
            });
            if let Some((_, ref b64)) = screenshot {
                user_msg["images"] = json!([b64]);
            }
            base_messages.push(user_msg);
        }
        AiProvider::OpenaiCompatible => {
            let user_content = if let Some((ref mime, ref b64)) = screenshot {
                json!([
                    { "type": "text", "text": user_message },
                    { "type": "image_url", "image_url": { "url": format!("data:{mime};base64,{b64}") } }
                ])
            } else {
                json!(user_message)
            };
            base_messages.push(json!({ "role": "user", "content": user_content }));
        }
    }

    let started = Instant::now();
    let mut use_json_mode = cfg.provider == AiProvider::OpenaiCompatible;
    let (mut status, mut raw_body) = send_ir_chat(
        &client,
        &endpoint,
        &cfg,
        base_messages.clone(),
        plan_temperature,
        use_json_mode,
    )
    .await?;

    // Some OpenAI-compatible servers reject response_format with HTTP 400; retry once without it.
    if use_json_mode && status == 400 && raw_body.to_ascii_lowercase().contains("response_format") {
        use_json_mode = false;
        let retry = send_ir_chat(
            &client,
            &endpoint,
            &cfg,
            base_messages.clone(),
            plan_temperature,
            false,
        )
        .await?;
        status = retry.0;
        raw_body = retry.1;
    }

    let raw_content = extract_chat_content(cfg.provider, status, &raw_body)?;
    let first_attempt =
        crate::ai_ir::validate_ir_plan_with_snapshot(&raw_content, Some(&req.document_snapshot));

    let needs_repair = match &first_attempt {
        Err(_) => true,
        Ok(res) => !res.rejected_actions.is_empty(),
    };

    let mut repair_attempts = 0u32;
    let validated = if cfg.auto_repair && needs_repair {
        repair_attempts = 1;
        let repair_prompt = match &first_attempt {
            Err(err) => crate::ai_ir::build_ir_repair_prompt(&raw_content, Some(err), &[]),
            Ok(res) => {
                crate::ai_ir::build_ir_repair_prompt(&raw_content, None, &res.rejected_actions)
            }
        };
        let mut repair_messages = base_messages;
        repair_messages.push(json!({ "role": "assistant", "content": raw_content }));
        repair_messages.push(json!({ "role": "user", "content": repair_prompt }));

        match send_ir_chat(
            &client,
            &endpoint,
            &cfg,
            repair_messages,
            0.05,
            use_json_mode,
        )
        .await
        {
            Ok((r_status, r_body)) => match extract_chat_content(cfg.provider, r_status, &r_body) {
                Ok(repaired_raw) => match crate::ai_ir::validate_ir_plan_with_snapshot(
                    &repaired_raw,
                    Some(&req.document_snapshot),
                ) {
                    Ok(repaired_res) => match first_attempt {
                        Err(_) => repaired_res,
                        Ok(orig_res) => {
                            if repaired_res.rejected_actions.len() < orig_res.rejected_actions.len()
                                || (repaired_res.accepted_actions.len()
                                    > orig_res.accepted_actions.len()
                                    && repaired_res.rejected_actions.len()
                                        <= orig_res.rejected_actions.len())
                            {
                                repaired_res
                            } else {
                                orig_res
                            }
                        }
                    },
                    Err(_) => first_attempt?,
                },
                Err(_) => first_attempt?,
            },
            Err(_) => first_attempt?,
        }
    } else {
        first_attempt?
    };

    Ok(AiCommandPlanResponse {
        summary: validated.summary,
        accepted_actions: validated.accepted_actions,
        rejected_actions: validated.rejected_actions,
        warnings: validated.warnings,
        raw_json: validated.raw_json,
        provider: cfg.provider,
        model: cfg.model,
        duration_ms: started.elapsed().as_millis() as u64,
        screenshot_sent: has_screenshot,
        repair_attempts,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn validates_endpoint_security_rules() {
        assert!(validate_ai_endpoint("http://127.0.0.1:11434", false).is_ok());
        assert!(validate_ai_endpoint("http://localhost:11434", true).is_ok());
        assert!(validate_ai_endpoint("http://[::1]:11434", true).is_ok());
        assert!(validate_ai_endpoint("https://api.openai.com", false).is_ok());

        // Remote plain HTTP rejected
        assert!(validate_ai_endpoint("http://api.openai.com", false).is_err());
        // Safer mode blocks remote HTTPS
        assert!(validate_ai_endpoint("https://api.openai.com", true).is_err());
        // Embedded credentials rejected
        assert!(validate_ai_endpoint("https://user:pass@api.openai.com", false).is_err());
        // Non-http schemes rejected
        assert!(validate_ai_endpoint("file:///etc/passwd", false).is_err());
        assert!(validate_ai_endpoint("", false).is_err());
    }

    #[test]
    fn builds_provider_endpoint_urls() {
        let ollama = Url::parse("http://127.0.0.1:11434/").unwrap();
        assert_eq!(
            build_endpoint_url(&ollama, AiProvider::Ollama, "models"),
            "http://127.0.0.1:11434/api/tags"
        );
        assert_eq!(
            build_endpoint_url(&ollama, AiProvider::Ollama, "chat"),
            "http://127.0.0.1:11434/api/chat"
        );

        let openai_root = Url::parse("https://api.openai.com").unwrap();
        assert_eq!(
            build_endpoint_url(&openai_root, AiProvider::OpenaiCompatible, "chat"),
            "https://api.openai.com/v1/chat/completions"
        );

        let openai_v1 = Url::parse("http://127.0.0.1:1234/v1/").unwrap();
        assert_eq!(
            build_endpoint_url(&openai_v1, AiProvider::OpenaiCompatible, "models"),
            "http://127.0.0.1:1234/v1/models"
        );
        assert_eq!(
            build_endpoint_url(&openai_v1, AiProvider::OpenaiCompatible, "chat"),
            "http://127.0.0.1:1234/v1/chat/completions"
        );
    }

    #[test]
    fn builds_prompts_and_validates_custom_input() {
        let (sys, user) = build_task_prompts(
            AiTaskKind::Proofread,
            "  שלום עולמ  ",
            Some("שמור על לשון מקראית"),
            Some("he"),
        )
        .unwrap();
        assert!(sys.contains("TypesetOK"));
        assert!(sys.contains("nikud"));
        assert!(sys.contains("שמור על לשון מקראית"));
        assert_eq!(user, "שלום עולמ");

        assert!(build_task_prompts(AiTaskKind::Custom, "טקסט", None, Some("he")).is_err());
        assert!(build_task_prompts(AiTaskKind::Proofread, "   ", None, Some("he")).is_err());
        let huge = "א".repeat(MAX_AI_INPUT_CHARS + 1);
        assert!(build_task_prompts(AiTaskKind::Proofread, &huge, None, Some("he")).is_err());
    }

    #[test]
    fn parses_ollama_and_openai_responses() {
        let ollama_tags = json!({
            "models": [{ "name": "gemma3:4b" }, { "name": "qwen2.5:7b" }]
        });
        assert_eq!(
            parse_ollama_models(&ollama_tags),
            vec!["gemma3:4b", "qwen2.5:7b"]
        );

        let openai_models = json!({
            "data": [{ "id": "gpt-4o-mini" }, { "id": "gpt-4.1-mini" }]
        });
        assert_eq!(
            parse_openai_models(&openai_models),
            vec!["gpt-4.1-mini", "gpt-4o-mini"]
        );

        let ollama_chat = json!({
            "message": { "content": "```\nשלום עולם.\n```" }
        });
        assert_eq!(
            parse_ollama_chat_content(&ollama_chat).unwrap(),
            "שלום עולם."
        );

        let openai_chat = json!({
            "choices": [{ "message": { "content": "שָׁלוֹם עוֹלָם." } }]
        });
        assert_eq!(
            parse_openai_chat_content(&openai_chat).unwrap(),
            "שָׁלוֹם עוֹלָם."
        );

        assert!(parse_ollama_chat_content(&json!({ "message": { "content": "   " } })).is_err());
        assert!(parse_openai_chat_content(&json!({ "choices": [] })).is_err());
    }

    #[test]
    fn resolves_config_defaults_and_masks_api_key() {
        let mut map = BTreeMap::new();
        map.insert(SETTING_AI_ENABLED.to_string(), "true".to_string());
        map.insert(
            SETTING_AI_PROVIDER.to_string(),
            "openai_compatible".to_string(),
        );
        map.insert(
            SETTING_AI_API_KEY.to_string(),
            "sk-secret-value-1234".to_string(),
        );
        let cfg = resolve_config_from_map(&map);
        assert!(cfg.enabled);
        assert_eq!(cfg.provider, AiProvider::OpenaiCompatible);
        assert_eq!(cfg.base_url, DEFAULT_OPENAI_BASE_URL);
        assert_eq!(cfg.model, DEFAULT_OPENAI_MODEL);
        assert_eq!(
            mask_api_key_hint("sk-secret-value-1234").as_deref(),
            Some("...1234")
        );
        assert_eq!(mask_api_key_hint("short").as_deref(), Some("..."));
        assert_eq!(mask_api_key_hint("   "), None);
    }

    #[test]
    fn strips_thinking_tags_and_clamps_advanced_settings() {
        let ollama_think = json!({
            "message": { "content": "<think>checking spelling...</think>\nשלום עולם." }
        });
        assert_eq!(
            parse_ollama_chat_content(&ollama_think).unwrap(),
            "שלום עולם."
        );

        let mut map = BTreeMap::new();
        map.insert(SETTING_AI_TEMPERATURE.to_string(), "9.9".to_string());
        map.insert(SETTING_AI_TIMEOUT_SECS.to_string(), "2".to_string());
        map.insert(SETTING_AI_AUTO_REPAIR.to_string(), "false".to_string());
        map.insert(
            SETTING_AI_SYSTEM_PROMPT.to_string(),
            "  שמור על לשון חז\"ל  ".to_string(),
        );
        let cfg = resolve_config_from_map(&map);
        assert_eq!(cfg.temperature, 1.5);
        assert_eq!(cfg.timeout_secs, 15);
        assert!(!cfg.auto_repair);
        assert_eq!(cfg.system_prompt, "שמור על לשון חז\"ל");

        let (sys, _) = build_task_prompts_with_extra(
            AiTaskKind::ExtractCitations,
            "בראשית א, א",
            None,
            Some("he"),
            Some("אל תשמיט פסוקים"),
        )
        .unwrap();
        assert!(sys.contains("Extract a deduplicated list"));
        assert!(sys.contains("אל תשמיט פסוקים"));
    }
}
