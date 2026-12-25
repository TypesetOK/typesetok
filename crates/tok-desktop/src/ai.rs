//! Opt-in AI editing and typesetting assistant client for TypesetOK.
//!
//! Supports local Ollama servers, local LM Studio servers, native OpenAI API,
//! OpenAI-compatible endpoints (OpenRouter, vLLM, Groq, etc.), native Anthropic
//! Messages API, and native Google Gemini API.
//! API keys remain inside the Rust host process and are never returned raw to the UI.

use crate::plugins::is_safer_environment;
use futures_util::StreamExt;
use reqwest::{Client, Url};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::{BTreeMap, HashMap};
use std::net::{IpAddr, ToSocketAddrs};
use std::sync::{Mutex, OnceLock};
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
pub const SETTING_AI_NUM_CTX: &str = "tok_ai_num_ctx";
pub const SETTING_AI_MAX_TOKENS: &str = "tok_ai_max_tokens";
pub const SETTING_AI_COMPACT_MANIFEST: &str = "tok_ai_compact_manifest";

pub const DEFAULT_OLLAMA_BASE_URL: &str = "http://127.0.0.1:11434";
pub const DEFAULT_LM_STUDIO_BASE_URL: &str = "http://127.0.0.1:1234/v1";
pub const DEFAULT_OPENAI_BASE_URL: &str = "https://api.openai.com";
pub const DEFAULT_OPENAI_COMPATIBLE_BASE_URL: &str = "https://openrouter.ai/api/v1";
pub const DEFAULT_ANTHROPIC_BASE_URL: &str = "https://api.anthropic.com";
pub const DEFAULT_GEMINI_BASE_URL: &str = "https://generativelanguage.googleapis.com";

pub const DEFAULT_OPENAI_MODEL: &str = "gpt-6.2-sol";
pub const DEFAULT_ANTHROPIC_MODEL: &str = "claude-sonnet-5-5";
pub const DEFAULT_GEMINI_MODEL: &str = "gemini-helium";

pub const DEFAULT_AI_TEMPERATURE: f64 = 0.2;
pub const DEFAULT_AI_TIMEOUT_SECS: u64 = 90;
pub const DEFAULT_AI_NUM_CTX: u32 = 16_384;
pub const DEFAULT_AI_MAX_TOKENS: u32 = 4_096;

const ANTHROPIC_API_VERSION: &str = "2023-06-01";
const MAX_AI_INPUT_CHARS: usize = 12_000;
const MAX_AI_INSTRUCTION_CHARS: usize = 2_000;
const MAX_SYSTEM_PROMPT_CHARS: usize = 1_500;
const CONNECT_TEST_TIMEOUT_SECS: u64 = 10;
const MAX_REDIRECTS: usize = 3;
const MAX_RESPONSE_BYTES: usize = 4 * 1024 * 1024;
const MAX_RETRY_ATTEMPTS: usize = 2;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum AiProvider {
    Ollama,
    LmStudio,
    Openai,
    OpenaiCompatible,
    Anthropic,
    Gemini,
}

impl AiProvider {
    pub fn parse(raw: Option<&str>) -> Self {
        match raw.map(|s| s.trim().to_ascii_lowercase()).as_deref() {
            Some("lm_studio") | Some("lmstudio") => Self::LmStudio,
            Some("openai") => Self::Openai,
            Some("openai_compatible") => Self::OpenaiCompatible,
            Some("anthropic") | Some("claude") => Self::Anthropic,
            Some("gemini") | Some("google") => Self::Gemini,
            _ => Self::Ollama,
        }
    }

    pub fn is_openai_wire(self) -> bool {
        matches!(self, Self::LmStudio | Self::Openai | Self::OpenaiCompatible)
    }

    pub fn default_base_url(self) -> &'static str {
        match self {
            Self::Ollama => DEFAULT_OLLAMA_BASE_URL,
            Self::LmStudio => DEFAULT_LM_STUDIO_BASE_URL,
            Self::Openai => DEFAULT_OPENAI_BASE_URL,
            Self::OpenaiCompatible => DEFAULT_OPENAI_COMPATIBLE_BASE_URL,
            Self::Anthropic => DEFAULT_ANTHROPIC_BASE_URL,
            Self::Gemini => DEFAULT_GEMINI_BASE_URL,
        }
    }

    pub fn default_model(self) -> &'static str {
        match self {
            Self::Ollama | Self::LmStudio | Self::OpenaiCompatible => "",
            Self::Openai => DEFAULT_OPENAI_MODEL,
            Self::Anthropic => DEFAULT_ANTHROPIC_MODEL,
            Self::Gemini => DEFAULT_GEMINI_MODEL,
        }
    }

    pub fn as_str(self) -> &'static str {
        match self {
            Self::Ollama => "ollama",
            Self::LmStudio => "lm_studio",
            Self::Openai => "openai",
            Self::OpenaiCompatible => "openai_compatible",
            Self::Anthropic => "anthropic",
            Self::Gemini => "gemini",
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

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct AiUsageStats {
    pub prompt_tokens: u64,
    pub completion_tokens: u64,
    pub total_tokens: u64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub cached_tokens: Option<u64>,
}

impl AiUsageStats {
    pub fn merge(&mut self, other: &AiUsageStats) {
        self.prompt_tokens = self.prompt_tokens.saturating_add(other.prompt_tokens);
        self.completion_tokens = self
            .completion_tokens
            .saturating_add(other.completion_tokens);
        self.total_tokens = self.total_tokens.saturating_add(other.total_tokens);
        if let Some(c) = other.cached_tokens {
            self.cached_tokens = Some(self.cached_tokens.unwrap_or(0).saturating_add(c));
        }
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum AiStreamEvent {
    #[serde(rename_all = "camelCase")]
    Started {
        request_id: String,
        provider: AiProvider,
        model: String,
    },
    #[serde(rename_all = "camelCase")]
    Delta {
        request_id: String,
        channel: String, // "text" | "thinking"
        chunk: String,
    },
    #[serde(rename_all = "camelCase")]
    ToolStatus {
        request_id: String,
        tool: String,
        status: String,
    },
    #[serde(rename_all = "camelCase")]
    Usage {
        request_id: String,
        usage: AiUsageStats,
    },
    #[serde(rename_all = "camelCase")]
    Completed {
        request_id: String,
        duration_ms: u64,
    },
    #[serde(rename_all = "camelCase")]
    Error { request_id: String, message: String },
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
    pub num_ctx: u32,
    pub max_tokens: u32,
    pub compact_manifest: bool,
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
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub usage: Option<AiUsageStats>,
}

#[derive(Debug, Clone)]
pub(crate) struct ResolvedAiConfig {
    pub enabled: bool,
    pub provider: AiProvider,
    pub base_url: String,
    pub model: String,
    pub api_key: Option<String>,
    pub temperature: f64,
    pub timeout_secs: u64,
    pub auto_repair: bool,
    pub system_prompt: String,
    pub num_ctx: u32,
    pub max_tokens: u32,
    pub compact_manifest: bool,
}

pub(crate) fn mask_api_key_hint(key: &str) -> Option<String> {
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

pub(crate) fn resolve_config_from_map(map: &BTreeMap<String, String>) -> ResolvedAiConfig {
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
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| provider.default_model().to_string());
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
    let num_ctx = map
        .get(SETTING_AI_NUM_CTX)
        .and_then(|s| s.trim().parse::<u32>().ok())
        .map(|v| v.clamp(4_096, 131_072))
        .unwrap_or(DEFAULT_AI_NUM_CTX);
    let max_tokens = map
        .get(SETTING_AI_MAX_TOKENS)
        .and_then(|s| s.trim().parse::<u32>().ok())
        .map(|v| v.clamp(256, 32_768))
        .unwrap_or(DEFAULT_AI_MAX_TOKENS);
    let compact_manifest = map
        .get(SETTING_AI_COMPACT_MANIFEST)
        .is_some_and(|v| matches!(v.trim().to_ascii_lowercase().as_str(), "true" | "1" | "yes"));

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
        num_ctx,
        max_tokens,
        compact_manifest,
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
        num_ctx: cfg.num_ctx,
        max_tokens: cfg.max_tokens,
        compact_manifest: cfg.compact_manifest,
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
            if h == "localhost" || h == "127.0.0.1" || h == "::1" {
                return true;
            }
            if let Ok(ip) = h.parse::<IpAddr>() {
                return is_loopback_ip(ip);
            }
            false
        }
        None => false,
    }
}

fn is_loopback_ip(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(v4) => v4.is_loopback(),
        IpAddr::V6(v6) => {
            v6.is_loopback() || v6.to_ipv4_mapped().is_some_and(|v4| v4.is_loopback())
        }
    }
}

fn is_disallowed_ip(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(v4) => {
            v4.is_private()
                || v4.is_link_local()
                || v4.is_unspecified()
                || v4.is_broadcast()
                || v4.is_multicast()
                || v4.is_loopback()
        }
        IpAddr::V6(v6) => {
            if let Some(mapped) = v6.to_ipv4_mapped() {
                return is_disallowed_ip(IpAddr::V4(mapped));
            }
            v6.is_unspecified()
                || v6.is_multicast()
                || v6.is_loopback()
                || (v6.segments()[0] & 0xfe00) == 0xfc00
                || (v6.segments()[0] & 0xffc0) == 0xfe80
        }
    }
}

fn is_disallowed_private_ip(host: &str) -> bool {
    let trimmed = host.trim_start_matches('[').trim_end_matches(']');
    if let Ok(ip) = trimmed.parse::<IpAddr>() {
        is_disallowed_ip(ip)
    } else {
        false
    }
}

pub(crate) async fn read_response_text_limited(
    mut resp: reqwest::Response,
) -> Result<String, String> {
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

/// Validates the AI endpoint URL against scheme, credentials, TLS, IPv4-mapped IPv6, and Safer-mode rules.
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

/// Validates the endpoint URL and additionally checks resolved DNS records for non-loopback hosts
/// to defend against DNS rebinding to private or link-local IP ranges.
pub async fn resolve_and_validate_ai_endpoint(
    raw_url: &str,
    safer_mode: bool,
) -> Result<Url, String> {
    let url = validate_ai_endpoint(raw_url, safer_mode)?;
    if is_loopback_url(&url) {
        return Ok(url);
    }
    let host = url
        .host_str()
        .ok_or_else(|| "AI endpoint URL is missing a host.".to_string())?
        .trim_start_matches('[')
        .trim_end_matches(']')
        .to_string();
    if host.parse::<IpAddr>().is_ok() {
        return Ok(url);
    }
    let port = url.port_or_known_default().unwrap_or(443);
    let lookup_target = format!("{host}:{port}");
    let resolved = tauri::async_runtime::spawn_blocking(move || {
        lookup_target
            .to_socket_addrs()
            .map(|iter| iter.map(|addr| addr.ip()).collect::<Vec<_>>())
    })
    .await
    .map_err(|e| format!("DNS resolution task failed: {e}"))?;

    if let Ok(ips) = resolved {
        for ip in ips {
            if is_disallowed_ip(ip) {
                return Err(format!(
                    "AI endpoint '{host}' resolved to a disallowed local/private IP address ({ip})."
                ));
            }
        }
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
        (p, "models") if p.is_openai_wire() => {
            if base_str.ends_with("/v1") {
                format!("{base_str}/models")
            } else {
                format!("{base_str}/v1/models")
            }
        }
        (p, "chat") if p.is_openai_wire() => {
            if base_str.ends_with("/v1") {
                format!("{base_str}/chat/completions")
            } else {
                format!("{base_str}/v1/chat/completions")
            }
        }
        (AiProvider::Anthropic, "models") => {
            if base_str.ends_with("/v1") {
                format!("{base_str}/models")
            } else {
                format!("{base_str}/v1/models")
            }
        }
        (AiProvider::Anthropic, "chat") => {
            if base_str.ends_with("/v1") {
                format!("{base_str}/messages")
            } else {
                format!("{base_str}/v1/messages")
            }
        }
        (AiProvider::Gemini, "models") => {
            if base_str.ends_with("/v1beta") {
                format!("{base_str}/models")
            } else {
                format!("{base_str}/v1beta/models")
            }
        }
        _ => base_str.to_string(),
    }
}

pub fn build_gemini_chat_url(base: &Url, model: &str, stream: bool) -> String {
    let mut sanitized = base.clone();
    sanitized.set_fragment(None);
    sanitized.set_query(None);
    let base_str = sanitized.as_str().trim_end_matches('/');
    let encoded_model = model.trim().trim_start_matches("models/");
    let root = if base_str.ends_with("/v1beta") {
        base_str.to_string()
    } else {
        format!("{base_str}/v1beta")
    };
    if stream {
        format!("{root}/models/{encoded_model}:streamGenerateContent?alt=sse")
    } else {
        format!("{root}/models/{encoded_model}:generateContent")
    }
}

pub(crate) fn get_cached_http_client(
    timeout_secs: u64,
    safer_mode: bool,
) -> Result<Client, String> {
    static CACHE: OnceLock<Mutex<HashMap<(u64, bool), Client>>> = OnceLock::new();
    let cache = CACHE.get_or_init(|| Mutex::new(HashMap::new()));
    if let Ok(map) = cache.lock() {
        if let Some(existing) = map.get(&(timeout_secs, safer_mode)) {
            return Ok(existing.clone());
        }
    }
    let client = build_http_client(timeout_secs, safer_mode)?;
    if let Ok(mut map) = cache.lock() {
        map.insert((timeout_secs, safer_mode), client.clone());
    }
    Ok(client)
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

fn apply_auth_headers(
    mut req: reqwest::RequestBuilder,
    provider: AiProvider,
    api_key: Option<&str>,
) -> reqwest::RequestBuilder {
    match provider {
        AiProvider::Ollama
        | AiProvider::LmStudio
        | AiProvider::Openai
        | AiProvider::OpenaiCompatible => {
            if let Some(key) = api_key {
                req = req.bearer_auth(key);
            }
        }
        AiProvider::Anthropic => {
            req = req.header("anthropic-version", ANTHROPIC_API_VERSION);
            if let Some(key) = api_key {
                req = req.header("x-api-key", key);
            }
        }
        AiProvider::Gemini => {
            if let Some(key) = api_key {
                req = req.header("x-goog-api-key", key);
            }
        }
    }
    req
}

fn should_retry_status(status: u16) -> bool {
    matches!(status, 429 | 502 | 503 | 504)
}

fn retry_delay_ms(attempt: usize) -> u64 {
    let base = 400u64.saturating_mul(1u64 << attempt.min(4));
    let jitter = (std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.subsec_millis() as u64)
        .unwrap_or(0))
        % 180;
    base + jitter
}

fn is_json_mode_rejected(status: u16, body: &str) -> bool {
    if status != 400 && status != 422 {
        return false;
    }
    let lower = body.to_ascii_lowercase();
    lower.contains("response_format")
        || lower.contains("json_object")
        || lower.contains("structured output")
        || lower.contains("response_mime_type")
}

#[cfg(test)]
fn build_task_prompts(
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

pub fn parse_gemini_models(json_val: &Value) -> Vec<String> {
    let mut ids: Vec<String> = json_val
        .get("models")
        .and_then(|v| v.as_array())
        .map(|arr| {
            arr.iter()
                .filter_map(|item| {
                    let methods = item.get("supportedGenerationMethods")?.as_array()?;
                    let supports_gen = methods
                        .iter()
                        .any(|m| m.as_str() == Some("generateContent"));
                    if !supports_gen {
                        return None;
                    }
                    let name = item.get("name")?.as_str()?;
                    Some(name.trim_start_matches("models/").to_string())
                })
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

pub fn parse_anthropic_chat_content(json_val: &Value) -> Result<String, String> {
    let parts = json_val
        .get("content")
        .and_then(|c| c.as_array())
        .ok_or_else(|| "Anthropic response did not contain content array.".to_string())?;
    let mut text = String::new();
    for part in parts {
        if part.get("type").and_then(|v| v.as_str()) == Some("text") {
            if let Some(s) = part.get("text").and_then(|v| v.as_str()) {
                text.push_str(s);
            }
        }
    }
    let cleaned = strip_markdown_fence(&text);
    if cleaned.is_empty() {
        return Err("AI model returned an empty response.".to_string());
    }
    Ok(cleaned)
}

pub fn parse_gemini_chat_content(json_val: &Value) -> Result<String, String> {
    let parts = json_val
        .get("candidates")
        .and_then(|c| c.as_array())
        .and_then(|arr| arr.first())
        .and_then(|first| first.get("content"))
        .and_then(|c| c.get("parts"))
        .and_then(|p| p.as_array())
        .ok_or_else(|| {
            "Gemini response did not contain candidates[0].content.parts.".to_string()
        })?;
    let mut text = String::new();
    for part in parts {
        if part.get("thought").and_then(|v| v.as_bool()) == Some(true) {
            continue;
        }
        if let Some(s) = part.get("text").and_then(|v| v.as_str()) {
            text.push_str(s);
        }
    }
    let cleaned = strip_markdown_fence(&text);
    if cleaned.is_empty() {
        return Err("AI model returned an empty response.".to_string());
    }
    Ok(cleaned)
}

pub fn parse_usage(provider: AiProvider, json_val: &Value) -> Option<AiUsageStats> {
    match provider {
        AiProvider::Ollama => {
            let prompt = json_val
                .get("prompt_eval_count")
                .and_then(|v| v.as_u64())
                .unwrap_or(0);
            let completion = json_val
                .get("eval_count")
                .and_then(|v| v.as_u64())
                .unwrap_or(0);
            if prompt == 0 && completion == 0 {
                None
            } else {
                Some(AiUsageStats {
                    prompt_tokens: prompt,
                    completion_tokens: completion,
                    total_tokens: prompt.saturating_add(completion),
                    cached_tokens: None,
                })
            }
        }
        AiProvider::LmStudio | AiProvider::Openai | AiProvider::OpenaiCompatible => {
            let u = json_val.get("usage")?;
            let prompt = u.get("prompt_tokens").and_then(|v| v.as_u64()).unwrap_or(0);
            let completion = u
                .get("completion_tokens")
                .and_then(|v| v.as_u64())
                .unwrap_or(0);
            let total = u
                .get("total_tokens")
                .and_then(|v| v.as_u64())
                .unwrap_or(prompt.saturating_add(completion));
            let cached = u
                .get("prompt_tokens_details")
                .and_then(|d| d.get("cached_tokens"))
                .and_then(|v| v.as_u64());
            Some(AiUsageStats {
                prompt_tokens: prompt,
                completion_tokens: completion,
                total_tokens: total,
                cached_tokens: cached,
            })
        }
        AiProvider::Anthropic => {
            let u = json_val.get("usage")?;
            let prompt = u.get("input_tokens").and_then(|v| v.as_u64()).unwrap_or(0);
            let completion = u.get("output_tokens").and_then(|v| v.as_u64()).unwrap_or(0);
            let cached = u.get("cache_read_input_tokens").and_then(|v| v.as_u64());
            Some(AiUsageStats {
                prompt_tokens: prompt,
                completion_tokens: completion,
                total_tokens: prompt.saturating_add(completion),
                cached_tokens: cached,
            })
        }
        AiProvider::Gemini => {
            let u = json_val.get("usageMetadata")?;
            let prompt = u
                .get("promptTokenCount")
                .and_then(|v| v.as_u64())
                .unwrap_or(0);
            let completion = u
                .get("candidatesTokenCount")
                .and_then(|v| v.as_u64())
                .unwrap_or(0);
            let total = u
                .get("totalTokenCount")
                .and_then(|v| v.as_u64())
                .unwrap_or(prompt.saturating_add(completion));
            let cached = u.get("cachedContentTokenCount").and_then(|v| v.as_u64());
            Some(AiUsageStats {
                prompt_tokens: prompt,
                completion_tokens: completion,
                total_tokens: total,
                cached_tokens: cached,
            })
        }
    }
}

/// Compacts a prior chat turn so history carries semantic summary + op names instead of 4 KB raw JSON.
pub fn compact_history_content(raw: &str, max_chars: usize) -> String {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return String::new();
    }
    if let Ok(val) = serde_json::from_str::<Value>(trimmed) {
        if let Some(obj) = val.as_object() {
            if let (Some(summary), Some(actions)) = (
                obj.get("summary").and_then(|v| v.as_str()),
                obj.get("actions").and_then(|v| v.as_array()),
            ) {
                let op_names: Vec<&str> = actions
                    .iter()
                    .filter_map(|a| a.get("op").and_then(|v| v.as_str()))
                    .take(16)
                    .collect();
                let compact = if op_names.is_empty() {
                    format!("Previous plan summary: {summary}")
                } else {
                    format!(
                        "Previous plan summary: {summary} | Applied ops ({}): {}",
                        actions.len(),
                        op_names.join(", ")
                    )
                };
                return compact.chars().take(max_chars).collect();
            }
        }
    }
    trimmed.chars().take(max_chars).collect()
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
    let parsed_url =
        match resolve_and_validate_ai_endpoint(&base_url_raw, is_safer_environment()).await {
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
        .or(if same_origin_as_saved {
            saved.api_key
        } else {
            None
        });

    let endpoint = build_endpoint_url(&parsed_url, provider, "models");
    let client = match get_cached_http_client(CONNECT_TEST_TIMEOUT_SECS, is_safer_environment()) {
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

    let request = apply_auth_headers(client.get(&endpoint), provider, api_key.as_deref());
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
        AiProvider::LmStudio
        | AiProvider::Openai
        | AiProvider::OpenaiCompatible
        | AiProvider::Anthropic => parse_openai_models(&json_val),
        AiProvider::Gemini => parse_gemini_models(&json_val),
    };

    AiConnectionStatus {
        ok: true,
        provider,
        base_url: base_url_raw,
        models,
        error: None,
    }
}

pub(crate) fn build_provider_chat_request(
    parsed_url: &Url,
    cfg: &ResolvedAiConfig,
    system_prompt: &str,
    turns: &[Value],
    temperature: f64,
    json_mode: bool,
    stream: bool,
) -> (String, Value) {
    match cfg.provider {
        AiProvider::Ollama => {
            let mut messages = vec![json!({ "role": "system", "content": system_prompt })];
            messages.extend(turns.iter().cloned());
            let mut payload = json!({
                "model": cfg.model,
                "stream": stream,
                "options": {
                    "temperature": temperature,
                    "num_ctx": cfg.num_ctx,
                    "num_predict": cfg.max_tokens
                },
                "messages": messages
            });
            if json_mode {
                payload["format"] = json!("json");
            }
            (
                build_endpoint_url(parsed_url, cfg.provider, "chat"),
                payload,
            )
        }
        AiProvider::LmStudio | AiProvider::Openai | AiProvider::OpenaiCompatible => {
            let mut messages = vec![json!({ "role": "system", "content": system_prompt })];
            messages.extend(turns.iter().cloned());
            let mut payload = json!({
                "model": cfg.model,
                "stream": stream,
                "temperature": temperature,
                "max_tokens": cfg.max_tokens,
                "messages": messages
            });
            if stream {
                payload["stream_options"] = json!({ "include_usage": true });
            }
            if json_mode {
                payload["response_format"] = json!({ "type": "json_object" });
            }
            (
                build_endpoint_url(parsed_url, cfg.provider, "chat"),
                payload,
            )
        }
        AiProvider::Anthropic => {
            let anthropic_messages: Vec<Value> = turns
                .iter()
                .map(|m| {
                    let role = m.get("role").and_then(|r| r.as_str()).unwrap_or("user");
                    let role = if role == "assistant" {
                        "assistant"
                    } else {
                        "user"
                    };
                    if let Some(parts) = m.get("content").and_then(|c| c.as_array()) {
                        let converted: Vec<Value> = parts
                            .iter()
                            .filter_map(|p| match p.get("type").and_then(|t| t.as_str()) {
                                Some("text") => Some(json!({
                                    "type": "text",
                                    "text": p.get("text").and_then(|v| v.as_str()).unwrap_or("")
                                })),
                                Some("image_url") => {
                                    let url_str = p
                                        .get("image_url")
                                        .and_then(|u| u.get("url"))
                                        .and_then(|v| v.as_str())?;
                                    let rest = url_str.strip_prefix("data:")?;
                                    let (mime, b64) = rest.split_once(";base64,")?;
                                    Some(json!({
                                        "type": "image",
                                        "source": {
                                            "type": "base64",
                                            "media_type": mime,
                                            "data": b64
                                        }
                                    }))
                                }
                                _ => None,
                            })
                            .collect();
                        json!({ "role": role, "content": converted })
                    } else {
                        json!({
                            "role": role,
                            "content": m.get("content").cloned().unwrap_or_else(|| json!(""))
                        })
                    }
                })
                .collect();
            let payload = json!({
                "model": cfg.model,
                "max_tokens": cfg.max_tokens,
                "temperature": temperature,
                "system": system_prompt,
                "stream": stream,
                "messages": anthropic_messages
            });
            (
                build_endpoint_url(parsed_url, cfg.provider, "chat"),
                payload,
            )
        }
        AiProvider::Gemini => {
            let contents: Vec<Value> = turns
                .iter()
                .map(|m| {
                    let role = match m.get("role").and_then(|r| r.as_str()) {
                        Some("assistant") => "model",
                        _ => "user",
                    };
                    let mut parts = Vec::new();
                    if let Some(arr) = m.get("content").and_then(|c| c.as_array()) {
                        for p in arr {
                            match p.get("type").and_then(|t| t.as_str()) {
                                Some("text") => {
                                    parts.push(json!({
                                        "text": p.get("text").and_then(|v| v.as_str()).unwrap_or("")
                                    }));
                                }
                                Some("image_url") => {
                                    if let Some(url_str) = p
                                        .get("image_url")
                                        .and_then(|u| u.get("url"))
                                        .and_then(|v| v.as_str())
                                    {
                                        if let Some((mime, b64)) = url_str
                                            .strip_prefix("data:")
                                            .and_then(|r| r.split_once(";base64,"))
                                        {
                                            parts.push(json!({
                                                "inlineData": {
                                                    "mimeType": mime,
                                                    "data": b64
                                                }
                                            }));
                                        }
                                    }
                                }
                                _ => {}
                            }
                        }
                    } else {
                        parts.push(json!({
                            "text": m.get("content").and_then(|c| c.as_str()).unwrap_or("")
                        }));
                    }
                    json!({ "role": role, "parts": parts })
                })
                .collect();
            let mut gen_cfg = json!({
                "temperature": temperature,
                "maxOutputTokens": cfg.max_tokens
            });
            if json_mode {
                gen_cfg["responseMimeType"] = json!("application/json");
            }
            let payload = json!({
                "systemInstruction": {
                    "parts": [{ "text": system_prompt }]
                },
                "contents": contents,
                "generationConfig": gen_cfg
            });
            (
                build_gemini_chat_url(parsed_url, &cfg.model, stream),
                payload,
            )
        }
    }
}

pub(crate) async fn send_provider_chat_with_retry(
    client: &Client,
    endpoint: &str,
    cfg: &ResolvedAiConfig,
    payload: &Value,
    request_id: &str,
    on_event: &mut Option<&mut (dyn FnMut(AiStreamEvent) + Send)>,
    stream: bool,
) -> Result<(u16, String, Option<AiUsageStats>), String> {
    let mut last_err = String::new();

    for attempt in 0..=MAX_RETRY_ATTEMPTS {
        let req = apply_auth_headers(
            client.post(endpoint).json(payload),
            cfg.provider,
            cfg.api_key.as_deref(),
        );
        let resp = match req.send().await {
            Ok(r) => r,
            Err(e) => {
                last_err = format!("AI request failed: {e}");
                if attempt < MAX_RETRY_ATTEMPTS && (e.is_timeout() || e.is_connect()) {
                    std::thread::sleep(Duration::from_millis(retry_delay_ms(attempt)));
                    continue;
                }
                return Err(last_err);
            }
        };

        let status = resp.status().as_u16();
        if !(200..300).contains(&status) {
            let err_body = read_response_text_limited(resp).await.unwrap_or_default();
            if attempt < MAX_RETRY_ATTEMPTS && should_retry_status(status) {
                std::thread::sleep(Duration::from_millis(retry_delay_ms(attempt)));
                continue;
            }
            return Ok((status, err_body, None));
        }

        if !stream {
            let text = read_response_text_limited(resp).await?;
            let usage = serde_json::from_str::<Value>(&text)
                .ok()
                .and_then(|v| parse_usage(cfg.provider, &v));
            return Ok((status, text, usage));
        }

        let (text, usage) =
            consume_streaming_response(resp, cfg.provider, request_id, on_event).await?;
        return Ok((status, text, usage));
    }

    Err(last_err)
}

pub(crate) fn parse_stream_line(
    provider: AiProvider,
    raw_line: &str,
) -> (Option<String>, Option<String>, Option<AiUsageStats>) {
    let trimmed = raw_line.trim();
    if trimmed.is_empty() || trimmed.starts_with(':') || trimmed.starts_with("event:") {
        return (None, None, None);
    }
    let json_str = if provider == AiProvider::Ollama {
        trimmed
    } else if let Some(data) = trimmed.strip_prefix("data:") {
        let d = data.trim();
        if d.is_empty() || d == "[DONE]" {
            return (None, None, None);
        }
        d
    } else {
        return (None, None, None);
    };

    let Ok(val) = serde_json::from_str::<Value>(json_str) else {
        return (None, None, None);
    };

    match provider {
        AiProvider::Ollama => {
            let text = val
                .get("message")
                .and_then(|m| m.get("content"))
                .and_then(|v| v.as_str())
                .filter(|s| !s.is_empty())
                .map(|s| s.to_string());
            let thinking = val
                .get("message")
                .and_then(|m| m.get("thinking"))
                .and_then(|v| v.as_str())
                .filter(|s| !s.is_empty())
                .map(|s| s.to_string());
            let usage = if val.get("done").and_then(|v| v.as_bool()) == Some(true) {
                parse_usage(provider, &val)
            } else {
                None
            };
            (text, thinking, usage)
        }
        AiProvider::LmStudio | AiProvider::Openai | AiProvider::OpenaiCompatible => {
            let delta = val
                .get("choices")
                .and_then(|c| c.as_array())
                .and_then(|a| a.first())
                .and_then(|f| f.get("delta"));
            let text = delta
                .and_then(|d| d.get("content"))
                .and_then(|v| v.as_str())
                .filter(|s| !s.is_empty())
                .map(|s| s.to_string());
            let thinking = delta
                .and_then(|d| d.get("reasoning_content"))
                .and_then(|v| v.as_str())
                .filter(|s| !s.is_empty())
                .map(|s| s.to_string());
            let usage = parse_usage(provider, &val);
            (text, thinking, usage)
        }
        AiProvider::Anthropic => {
            let event_type = val.get("type").and_then(|v| v.as_str()).unwrap_or("");
            let mut text = None;
            let mut thinking = None;
            let mut usage = None;
            if event_type == "content_block_delta" {
                let d = val.get("delta");
                match d.and_then(|x| x.get("type")).and_then(|v| v.as_str()) {
                    Some("text_delta") => {
                        text = d
                            .and_then(|x| x.get("text"))
                            .and_then(|v| v.as_str())
                            .filter(|s| !s.is_empty())
                            .map(|s| s.to_string());
                    }
                    Some("thinking_delta") => {
                        thinking = d
                            .and_then(|x| x.get("thinking"))
                            .and_then(|v| v.as_str())
                            .filter(|s| !s.is_empty())
                            .map(|s| s.to_string());
                    }
                    _ => {}
                }
            } else if event_type == "message_start" {
                if let Some(u) = val.get("message").and_then(|m| m.get("usage")) {
                    let prompt = u.get("input_tokens").and_then(|v| v.as_u64()).unwrap_or(0);
                    let cached = u.get("cache_read_input_tokens").and_then(|v| v.as_u64());
                    usage = Some(AiUsageStats {
                        prompt_tokens: prompt,
                        completion_tokens: 0,
                        total_tokens: prompt,
                        cached_tokens: cached,
                    });
                }
            } else if event_type == "message_delta" {
                if let Some(u) = val.get("usage") {
                    let completion = u.get("output_tokens").and_then(|v| v.as_u64()).unwrap_or(0);
                    usage = Some(AiUsageStats {
                        prompt_tokens: 0,
                        completion_tokens: completion,
                        total_tokens: completion,
                        cached_tokens: None,
                    });
                }
            }
            (text, thinking, usage)
        }
        AiProvider::Gemini => {
            let mut text_buf = String::new();
            let mut think_buf = String::new();
            if let Some(parts) = val
                .get("candidates")
                .and_then(|c| c.as_array())
                .and_then(|a| a.first())
                .and_then(|f| f.get("content"))
                .and_then(|c| c.get("parts"))
                .and_then(|p| p.as_array())
            {
                for part in parts {
                    let is_thought = part.get("thought").and_then(|v| v.as_bool()) == Some(true);
                    if let Some(s) = part.get("text").and_then(|v| v.as_str()) {
                        if is_thought {
                            think_buf.push_str(s);
                        } else {
                            text_buf.push_str(s);
                        }
                    }
                }
            }
            let usage = parse_usage(provider, &val);
            (
                if text_buf.is_empty() {
                    None
                } else {
                    Some(text_buf)
                },
                if think_buf.is_empty() {
                    None
                } else {
                    Some(think_buf)
                },
                usage,
            )
        }
    }
}

async fn consume_streaming_response(
    resp: reqwest::Response,
    provider: AiProvider,
    request_id: &str,
    on_event: &mut Option<&mut (dyn FnMut(AiStreamEvent) + Send)>,
) -> Result<(String, Option<AiUsageStats>), String> {
    let mut byte_stream = resp.bytes_stream();
    let mut line_buf = Vec::<u8>::new();
    let mut accumulated_text = String::new();
    let mut total_bytes = 0usize;
    let mut usage_acc: Option<AiUsageStats> = None;

    let mut process_line = |line: &str| {
        let (text_delta, think_delta, usage_delta) = parse_stream_line(provider, line);
        if let Some(th) = think_delta {
            if let Some(cb) = on_event.as_mut() {
                cb(AiStreamEvent::Delta {
                    request_id: request_id.to_string(),
                    channel: "thinking".to_string(),
                    chunk: th,
                });
            }
        }
        if let Some(tx) = text_delta {
            accumulated_text.push_str(&tx);
            if let Some(cb) = on_event.as_mut() {
                cb(AiStreamEvent::Delta {
                    request_id: request_id.to_string(),
                    channel: "text".to_string(),
                    chunk: tx,
                });
            }
        }
        if let Some(u) = usage_delta {
            match usage_acc.as_mut() {
                Some(existing) => existing.merge(&u),
                None => usage_acc = Some(u),
            }
        }
    };

    while let Some(chunk_res) = byte_stream.next().await {
        let chunk = chunk_res.map_err(|e| format!("Stream read failed: {e}"))?;
        total_bytes = total_bytes.saturating_add(chunk.len());
        if total_bytes > MAX_RESPONSE_BYTES {
            return Err("AI stream exceeded maximum allowed size (4 MB).".to_string());
        }
        line_buf.extend_from_slice(&chunk);
        while let Some(pos) = line_buf.iter().position(|&b| b == b'\n') {
            let line_bytes: Vec<u8> = line_buf.drain(..=pos).collect();
            if let Ok(line_str) = std::str::from_utf8(&line_bytes) {
                process_line(line_str);
            }
        }
    }
    if !line_buf.is_empty() {
        if let Ok(tail) = std::str::from_utf8(&line_buf) {
            process_line(tail);
        }
    }

    if let Some(ref u) = usage_acc {
        if let Some(cb) = on_event.as_mut() {
            cb(AiStreamEvent::Usage {
                request_id: request_id.to_string(),
                usage: u.clone(),
            });
        }
    }

    Ok((accumulated_text, usage_acc))
}

pub(crate) fn extract_chat_content(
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
        AiProvider::LmStudio | AiProvider::Openai | AiProvider::OpenaiCompatible => {
            parse_openai_chat_content(&json_val)
        }
        AiProvider::Anthropic => parse_anthropic_chat_content(&json_val),
        AiProvider::Gemini => parse_gemini_chat_content(&json_val),
    }
}

pub async fn run_task(
    settings_map: &BTreeMap<String, String>,
    req: AiRunRequest,
) -> Result<AiRunResponse, String> {
    run_task_impl(settings_map, req, None).await
}

pub async fn run_task_stream<F>(
    settings_map: &BTreeMap<String, String>,
    req: AiRunRequest,
    mut on_event: F,
) -> Result<AiRunResponse, String>
where
    F: FnMut(AiStreamEvent) + Send,
{
    run_task_impl(settings_map, req, Some(&mut on_event)).await
}

async fn run_task_impl(
    settings_map: &BTreeMap<String, String>,
    req: AiRunRequest,
    mut on_event: Option<&mut (dyn FnMut(AiStreamEvent) + Send)>,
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

    let parsed_url =
        resolve_and_validate_ai_endpoint(&cfg.base_url, is_safer_environment()).await?;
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

    let request_id = req.request_id.clone().unwrap_or_else(|| "task".to_string());
    let stream = on_event.is_some();
    if let Some(cb) = on_event.as_mut() {
        cb(AiStreamEvent::Started {
            request_id: request_id.clone(),
            provider: cfg.provider,
            model: cfg.model.clone(),
        });
    }

    let turns = vec![json!({ "role": "user", "content": user_text })];
    let (endpoint, body) = build_provider_chat_request(
        &parsed_url,
        &cfg,
        &system_prompt,
        &turns,
        cfg.temperature,
        false,
        stream,
    );
    let client = get_cached_http_client(cfg.timeout_secs, is_safer_environment())?;

    let started = Instant::now();
    let (status, raw_body, usage) = send_provider_chat_with_retry(
        &client,
        &endpoint,
        &cfg,
        &body,
        &request_id,
        &mut on_event,
        stream,
    )
    .await?;

    let result_text = if stream {
        if !(200..300).contains(&status) {
            let snippet: String = raw_body.chars().take(320).collect();
            let err_msg = format!("AI server returned HTTP {status}: {snippet}");
            if let Some(cb) = on_event.as_mut() {
                cb(AiStreamEvent::Error {
                    request_id: request_id.clone(),
                    message: err_msg.clone(),
                });
            }
            return Err(err_msg);
        }
        let cleaned = strip_markdown_fence(&raw_body);
        if cleaned.is_empty() {
            return Err("AI model returned an empty response.".to_string());
        }
        cleaned
    } else {
        extract_chat_content(cfg.provider, status, &raw_body)?
    };

    let duration_ms = started.elapsed().as_millis() as u64;
    if let Some(cb) = on_event.as_mut() {
        cb(AiStreamEvent::Completed {
            request_id,
            duration_ms,
        });
    }

    Ok(AiRunResponse {
        result_text,
        provider: cfg.provider,
        model: cfg.model,
        duration_ms,
        usage,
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
    #[serde(default)]
    pub enable_tools: Option<bool>,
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
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub usage: Option<AiUsageStats>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub tools_used: Vec<String>,
}

pub async fn run_command_plan_with_session(
    settings_map: &BTreeMap<String, String>,
    req: AiCommandPlanRequest,
    session: Option<&std::sync::Arc<std::sync::Mutex<tok_engine_service::WorkspaceSession>>>,
) -> Result<AiCommandPlanResponse, String> {
    run_command_plan_impl(settings_map, req, session, None).await
}

#[allow(dead_code)]
pub async fn run_command_plan(
    settings_map: &BTreeMap<String, String>,
    req: AiCommandPlanRequest,
) -> Result<AiCommandPlanResponse, String> {
    run_command_plan_impl(settings_map, req, None, None).await
}

pub async fn run_command_plan_stream_with_session<F>(
    settings_map: &BTreeMap<String, String>,
    req: AiCommandPlanRequest,
    session: Option<&std::sync::Arc<std::sync::Mutex<tok_engine_service::WorkspaceSession>>>,
    mut on_event: F,
) -> Result<AiCommandPlanResponse, String>
where
    F: FnMut(AiStreamEvent) + Send,
{
    run_command_plan_impl(settings_map, req, session, Some(&mut on_event)).await
}

#[allow(dead_code)]
pub async fn run_command_plan_stream<F>(
    settings_map: &BTreeMap<String, String>,
    req: AiCommandPlanRequest,
    mut on_event: F,
) -> Result<AiCommandPlanResponse, String>
where
    F: FnMut(AiStreamEvent) + Send,
{
    run_command_plan_impl(settings_map, req, None, Some(&mut on_event)).await
}

#[derive(Debug, Clone, PartialEq)]
pub(crate) struct ParsedToolCall {
    pub id: String,
    pub name: String,
    pub arguments: Value,
}

pub(crate) fn extract_tool_calls(provider: AiProvider, json_val: &Value) -> Vec<ParsedToolCall> {
    let mut out = Vec::new();
    match provider {
        AiProvider::LmStudio | AiProvider::Openai | AiProvider::OpenaiCompatible => {
            if let Some(calls) = json_val
                .get("choices")
                .and_then(|c| c.as_array())
                .and_then(|a| a.first())
                .and_then(|f| f.get("message"))
                .and_then(|m| m.get("tool_calls"))
                .and_then(|t| t.as_array())
            {
                for (idx, tc) in calls.iter().enumerate() {
                    let Some(name) = tc
                        .get("function")
                        .and_then(|f| f.get("name"))
                        .and_then(|v| v.as_str())
                    else {
                        continue;
                    };
                    let id = tc
                        .get("id")
                        .and_then(|v| v.as_str())
                        .map(|s| s.to_string())
                        .unwrap_or_else(|| format!("call_{idx}"));
                    let args_val = match tc.get("function").and_then(|f| f.get("arguments")) {
                        Some(Value::String(s)) => {
                            serde_json::from_str(s).unwrap_or_else(|_| json!({}))
                        }
                        Some(v) if v.is_object() => v.clone(),
                        _ => json!({}),
                    };
                    out.push(ParsedToolCall {
                        id,
                        name: name.to_string(),
                        arguments: args_val,
                    });
                }
            }
        }
        AiProvider::Ollama => {
            if let Some(calls) = json_val
                .get("message")
                .and_then(|m| m.get("tool_calls"))
                .and_then(|t| t.as_array())
            {
                for (idx, tc) in calls.iter().enumerate() {
                    let Some(name) = tc
                        .get("function")
                        .and_then(|f| f.get("name"))
                        .and_then(|v| v.as_str())
                    else {
                        continue;
                    };
                    let args_val = tc
                        .get("function")
                        .and_then(|f| f.get("arguments"))
                        .cloned()
                        .unwrap_or_else(|| json!({}));
                    out.push(ParsedToolCall {
                        id: format!("ollama_call_{idx}"),
                        name: name.to_string(),
                        arguments: args_val,
                    });
                }
            }
        }
        AiProvider::Anthropic => {
            if let Some(parts) = json_val.get("content").and_then(|c| c.as_array()) {
                for (idx, part) in parts.iter().enumerate() {
                    if part.get("type").and_then(|v| v.as_str()) != Some("tool_use") {
                        continue;
                    }
                    let Some(name) = part.get("name").and_then(|v| v.as_str()) else {
                        continue;
                    };
                    let id = part
                        .get("id")
                        .and_then(|v| v.as_str())
                        .map(|s| s.to_string())
                        .unwrap_or_else(|| format!("toolu_{idx}"));
                    let args_val = part.get("input").cloned().unwrap_or_else(|| json!({}));
                    out.push(ParsedToolCall {
                        id,
                        name: name.to_string(),
                        arguments: args_val,
                    });
                }
            }
        }
        AiProvider::Gemini => {
            if let Some(parts) = json_val
                .get("candidates")
                .and_then(|c| c.as_array())
                .and_then(|a| a.first())
                .and_then(|f| f.get("content"))
                .and_then(|c| c.get("parts"))
                .and_then(|p| p.as_array())
            {
                for (idx, part) in parts.iter().enumerate() {
                    let Some(fc) = part.get("functionCall") else {
                        continue;
                    };
                    let Some(name) = fc.get("name").and_then(|v| v.as_str()) else {
                        continue;
                    };
                    let args_val = fc.get("args").cloned().unwrap_or_else(|| json!({}));
                    out.push(ParsedToolCall {
                        id: format!("gemini_call_{idx}"),
                        name: name.to_string(),
                        arguments: args_val,
                    });
                }
            }
        }
    }
    out
}

fn is_tools_rejected(status: u16, body: &str) -> bool {
    if status != 400 && status != 422 {
        return false;
    }
    let lower = body.to_ascii_lowercase();
    lower.contains("tool")
        || lower.contains("function_call")
        || lower.contains("functiondeclarations")
}

fn attach_tools_to_payload(provider: AiProvider, payload: &mut Value) {
    match provider {
        AiProvider::Ollama
        | AiProvider::LmStudio
        | AiProvider::Openai
        | AiProvider::OpenaiCompatible => {
            payload["tools"] = crate::ai_tools::openai_tool_definitions();
        }
        AiProvider::Anthropic => {
            payload["tools"] = crate::ai_tools::anthropic_tool_definitions();
        }
        AiProvider::Gemini => {
            payload["tools"] = crate::ai_tools::gemini_tool_definitions();
        }
    }
}

async fn run_command_plan_impl(
    settings_map: &BTreeMap<String, String>,
    req: AiCommandPlanRequest,
    session: Option<&std::sync::Arc<std::sync::Mutex<tok_engine_service::WorkspaceSession>>>,
    mut on_event: Option<&mut (dyn FnMut(AiStreamEvent) + Send)>,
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

    let parsed_url =
        resolve_and_validate_ai_endpoint(&cfg.base_url, is_safer_environment()).await?;
    let screenshot = crate::ai_ir::normalize_screenshot_base64(req.screenshot_base64.as_deref())?;
    let has_screenshot = screenshot.is_some();

    let (system_prompt, user_message) = crate::ai_ir::build_ir_prompts_with_options_and_mode(
        &req.user_prompt,
        &req.document_snapshot,
        req.language.as_deref(),
        has_screenshot,
        if cfg.system_prompt.is_empty() {
            None
        } else {
            Some(cfg.system_prompt.as_str())
        },
        cfg.compact_manifest,
    )?;

    let request_id = req.request_id.clone().unwrap_or_else(|| "ir".to_string());
    let stream = on_event.is_some();
    if let Some(cb) = on_event.as_mut() {
        cb(AiStreamEvent::Started {
            request_id: request_id.clone(),
            provider: cfg.provider,
            model: cfg.model.clone(),
        });
    }

    let client = get_cached_http_client(cfg.timeout_secs, is_safer_environment())?;
    let plan_temperature = cfg.temperature.min(0.4);
    let mut total_usage: Option<AiUsageStats> = None;
    let merge_usage = |acc: &mut Option<AiUsageStats>, next: Option<AiUsageStats>| {
        if let Some(u) = next {
            match acc.as_mut() {
                Some(existing) => existing.merge(&u),
                None => *acc = Some(u),
            }
        }
    };

    // Keep up to the last 12 prior turns, compacted semantically so raw JSON plans don't bloat context.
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
            let role = m.role.trim();
            let content = if role == "assistant" {
                compact_history_content(&m.content, 800)
            } else {
                m.content.trim().chars().take(1_600).collect()
            };
            json!({ "role": role, "content": content })
        })
        .collect();

    let mut turns = history_msgs;
    match cfg.provider {
        AiProvider::Ollama => {
            let mut user_msg = json!({
                "role": "user",
                "content": user_message
            });
            if let Some((_, ref b64)) = screenshot {
                user_msg["images"] = json!([b64]);
            }
            turns.push(user_msg);
        }
        AiProvider::LmStudio
        | AiProvider::Openai
        | AiProvider::OpenaiCompatible
        | AiProvider::Anthropic
        | AiProvider::Gemini => {
            let user_content = if let Some((ref mime, ref b64)) = screenshot {
                json!([
                    { "type": "text", "text": user_message },
                    { "type": "image_url", "image_url": { "url": format!("data:{mime};base64,{b64}") } }
                ])
            } else {
                json!(user_message)
            };
            turns.push(json!({ "role": "user", "content": user_content }));
        }
    }

    let started = Instant::now();
    let mut use_json_mode = cfg.provider != AiProvider::Anthropic;
    let mut tools_used: Vec<String> = Vec::new();
    let mut precomputed_content: Option<String> = None;

    // Bounded automatic read-only tool-calling loop when enabled and an active document session exists.
    let session_has_doc = session
        .and_then(|s| s.lock().ok())
        .is_some_and(|g| g.document().is_some());
    if req.enable_tools.unwrap_or(true) && session_has_doc {
        if let Some(active_session) = session {
            let tool_sys = format!(
                "{system_prompt}\n\nYou also have read-only inspection tools (search_paragraphs, get_paragraph_range, get_headings_outline, get_available_fonts, run_preflight, run_proofread_sacred). Call them if you need details beyond the snapshot, then return the final strict JSON plan."
            );
            let mut no_cb: Option<&mut (dyn FnMut(AiStreamEvent) + Send)> = None;
            let mut tool_turns = turns.clone();
            for _step in 0..crate::ai_tools::MAX_TOOL_STEPS {
                let (t_ep, mut t_body) = build_provider_chat_request(
                    &parsed_url,
                    &cfg,
                    &tool_sys,
                    &tool_turns,
                    plan_temperature,
                    false,
                    false,
                );
                attach_tools_to_payload(cfg.provider, &mut t_body);
                let (t_status, t_raw, t_usage) = send_provider_chat_with_retry(
                    &client,
                    &t_ep,
                    &cfg,
                    &t_body,
                    &request_id,
                    &mut no_cb,
                    false,
                )
                .await?;
                merge_usage(&mut total_usage, t_usage);

                if is_tools_rejected(t_status, &t_raw) || !(200..300).contains(&t_status) {
                    // Provider does not support tool calling; fall through cleanly to standard plan-once.
                    break;
                }
                let Ok(t_json) = serde_json::from_str::<Value>(&t_raw) else {
                    break;
                };
                let calls = extract_tool_calls(cfg.provider, &t_json);
                if calls.is_empty() {
                    if let Ok(final_text) = extract_chat_content(cfg.provider, t_status, &t_raw) {
                        precomputed_content = Some(final_text);
                    }
                    break;
                }

                let mut summary_lines = Vec::new();
                for call in calls {
                    if let Some(cb) = on_event.as_mut() {
                        cb(AiStreamEvent::ToolStatus {
                            request_id: request_id.clone(),
                            tool: call.name.clone(),
                            status: "running".to_string(),
                        });
                    }
                    let tool_res = crate::ai_tools::execute_read_only_tool(
                        active_session,
                        &crate::ai_tools::AiToolCallRequest {
                            name: call.name.clone(),
                            arguments: call.arguments.clone(),
                        },
                    );
                    if !tools_used.contains(&call.name) {
                        tools_used.push(call.name.clone());
                    }
                    if let Some(cb) = on_event.as_mut() {
                        cb(AiStreamEvent::ToolStatus {
                            request_id: request_id.clone(),
                            tool: call.name.clone(),
                            status: if tool_res.ok { "ok" } else { "error" }.to_string(),
                        });
                    }
                    summary_lines.push(format!(
                        "TOOL RESULT ({} — {}):\n{}",
                        call.name,
                        if tool_res.ok { "ok" } else { "error" },
                        tool_res.result_json
                    ));
                }
                let digest = summary_lines.join("\n\n");
                tool_turns.push(json!({ "role": "assistant", "content": format!("Requested inspection tools via provider {}.", cfg.provider.as_str()) }));
                tool_turns.push(json!({ "role": "user", "content": format!("{digest}\n\nNow produce the strict JSON action plan using these verified facts.") }));
                turns = tool_turns.clone();
            }
        }
    }

    let raw_content = if let Some(content) = precomputed_content {
        content
    } else {
        let (endpoint, body) = build_provider_chat_request(
            &parsed_url,
            &cfg,
            &system_prompt,
            &turns,
            plan_temperature,
            use_json_mode,
            stream,
        );

        let (mut status, mut raw_body, usage1) = send_provider_chat_with_retry(
            &client,
            &endpoint,
            &cfg,
            &body,
            &request_id,
            &mut on_event,
            stream,
        )
        .await?;
        merge_usage(&mut total_usage, usage1);

        // Retry once without strict JSON mode if the provider rejects it (HTTP 400 or 422).
        if use_json_mode && is_json_mode_rejected(status, &raw_body) {
            use_json_mode = false;
            let (retry_ep, retry_body) = build_provider_chat_request(
                &parsed_url,
                &cfg,
                &system_prompt,
                &turns,
                plan_temperature,
                false,
                stream,
            );
            let retry = send_provider_chat_with_retry(
                &client,
                &retry_ep,
                &cfg,
                &retry_body,
                &request_id,
                &mut on_event,
                stream,
            )
            .await?;
            status = retry.0;
            raw_body = retry.1;
            merge_usage(&mut total_usage, retry.2);
        }

        if stream {
            if !(200..300).contains(&status) {
                let snippet: String = raw_body.chars().take(320).collect();
                let err_msg = format!("AI server returned HTTP {status}: {snippet}");
                if let Some(cb) = on_event.as_mut() {
                    cb(AiStreamEvent::Error {
                        request_id: request_id.clone(),
                        message: err_msg.clone(),
                    });
                }
                return Err(err_msg);
            }
            strip_markdown_fence(&raw_body)
        } else {
            extract_chat_content(cfg.provider, status, &raw_body)?
        }
    };

    let first_attempt =
        crate::ai_ir::validate_ir_plan_with_snapshot(&raw_content, Some(&req.document_snapshot));

    let needs_repair = match &first_attempt {
        Err(_) => true,
        Ok(res) => !res.rejected_actions.is_empty(),
    };

    let mut repair_attempts = 0u32;
    let validated = if cfg.auto_repair && needs_repair {
        repair_attempts = 1;
        if let Some(cb) = on_event.as_mut() {
            cb(AiStreamEvent::ToolStatus {
                request_id: request_id.clone(),
                tool: "ir_repair".to_string(),
                status: "running".to_string(),
            });
        }
        let repair_prompt = match &first_attempt {
            Err(err) => crate::ai_ir::build_ir_repair_prompt(&raw_content, Some(err), &[]),
            Ok(res) => {
                crate::ai_ir::build_ir_repair_prompt(&raw_content, None, &res.rejected_actions)
            }
        };
        let mut repair_turns = turns;
        repair_turns.push(json!({ "role": "assistant", "content": raw_content }));
        repair_turns.push(json!({ "role": "user", "content": repair_prompt }));

        let (rep_ep, rep_body) = build_provider_chat_request(
            &parsed_url,
            &cfg,
            &system_prompt,
            &repair_turns,
            0.05,
            use_json_mode,
            false,
        );
        let mut no_cb: Option<&mut (dyn FnMut(AiStreamEvent) + Send)> = None;
        match send_provider_chat_with_retry(
            &client,
            &rep_ep,
            &cfg,
            &rep_body,
            &request_id,
            &mut no_cb,
            false,
        )
        .await
        {
            Ok((r_status, r_body, rep_usage)) => {
                merge_usage(&mut total_usage, rep_usage);
                match extract_chat_content(cfg.provider, r_status, &r_body) {
                    Ok(repaired_raw) => match crate::ai_ir::validate_ir_plan_with_snapshot(
                        &repaired_raw,
                        Some(&req.document_snapshot),
                    ) {
                        Ok(repaired_res) => match first_attempt {
                            Err(_) => repaired_res,
                            Ok(orig_res) => {
                                if repaired_res.rejected_actions.len()
                                    < orig_res.rejected_actions.len()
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
                }
            }
            Err(_) => first_attempt?,
        }
    } else {
        first_attempt?
    };

    let duration_ms = started.elapsed().as_millis() as u64;
    if let Some(cb) = on_event.as_mut() {
        if let Some(ref u) = total_usage {
            cb(AiStreamEvent::Usage {
                request_id: request_id.clone(),
                usage: u.clone(),
            });
        }
        cb(AiStreamEvent::Completed {
            request_id,
            duration_ms,
        });
    }

    Ok(AiCommandPlanResponse {
        summary: validated.summary,
        accepted_actions: validated.accepted_actions,
        rejected_actions: validated.rejected_actions,
        warnings: validated.warnings,
        raw_json: validated.raw_json,
        provider: cfg.provider,
        model: cfg.model,
        duration_ms,
        screenshot_sent: has_screenshot,
        repair_attempts,
        usage: total_usage,
        tools_used,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn validates_endpoint_security_rules() {
        assert!(validate_ai_endpoint("http://127.0.0.1:11434", false).is_ok());
        assert!(validate_ai_endpoint("http://127.0.0.1:1234/v1", false).is_ok());
        assert!(validate_ai_endpoint("http://localhost:11434", true).is_ok());
        assert!(validate_ai_endpoint("http://[::1]:11434", true).is_ok());
        assert!(validate_ai_endpoint("https://api.openai.com", false).is_ok());
        assert!(validate_ai_endpoint("https://api.anthropic.com", false).is_ok());
        assert!(validate_ai_endpoint("https://generativelanguage.googleapis.com", false).is_ok());

        // Remote plain HTTP rejected
        assert!(validate_ai_endpoint("http://api.openai.com", false).is_err());
        // Safer mode blocks remote HTTPS when enabled directly on validator
        assert!(validate_ai_endpoint("https://api.openai.com", true).is_err());
        // Embedded credentials rejected
        assert!(validate_ai_endpoint("https://user:pass@api.openai.com", false).is_err());
        // IPv4-mapped IPv6 private/link-local rejected
        assert!(validate_ai_endpoint("https://[::ffff:169.254.169.254]", false).is_err());
        assert!(validate_ai_endpoint("http://[::ffff:10.0.0.1]", false).is_err());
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

        let lmstudio = Url::parse("http://127.0.0.1:1234/v1").unwrap();
        assert_eq!(
            build_endpoint_url(&lmstudio, AiProvider::LmStudio, "models"),
            "http://127.0.0.1:1234/v1/models"
        );
        assert_eq!(
            build_endpoint_url(&lmstudio, AiProvider::LmStudio, "chat"),
            "http://127.0.0.1:1234/v1/chat/completions"
        );

        let openai_root = Url::parse("https://api.openai.com").unwrap();
        assert_eq!(
            build_endpoint_url(&openai_root, AiProvider::Openai, "chat"),
            "https://api.openai.com/v1/chat/completions"
        );

        let openai_compat = Url::parse("https://openrouter.ai/api/v1").unwrap();
        assert_eq!(
            build_endpoint_url(&openai_compat, AiProvider::OpenaiCompatible, "chat"),
            "https://openrouter.ai/api/v1/chat/completions"
        );

        let anthropic = Url::parse("https://api.anthropic.com").unwrap();
        assert_eq!(
            build_endpoint_url(&anthropic, AiProvider::Anthropic, "chat"),
            "https://api.anthropic.com/v1/messages"
        );

        let gemini = Url::parse("https://generativelanguage.googleapis.com").unwrap();
        assert_eq!(
            build_gemini_chat_url(&gemini, "gemini-helium", false),
            "https://generativelanguage.googleapis.com/v1beta/models/gemini-helium:generateContent"
        );
        assert_eq!(
            build_gemini_chat_url(&gemini, "gemini-helium", true),
            "https://generativelanguage.googleapis.com/v1beta/models/gemini-helium:streamGenerateContent?alt=sse"
        );
    }

    #[test]
    fn parses_all_providers_and_stream_deltas() {
        let (o_tx, o_th, o_u) = parse_stream_line(
            AiProvider::Ollama,
            r#"{"message":{"content":"שלום","thinking":"check"},"done":true,"prompt_eval_count":10,"eval_count":5}"#,
        );
        assert_eq!(o_tx.as_deref(), Some("שלום"));
        assert_eq!(o_th.as_deref(), Some("check"));
        assert_eq!(o_u.unwrap().total_tokens, 15);

        let (oa_tx, oa_th, _) = parse_stream_line(
            AiProvider::OpenaiCompatible,
            r#"data: {"choices":[{"delta":{"content":"abc","reasoning_content":"why"}}]}"#,
        );
        assert_eq!(oa_tx.as_deref(), Some("abc"));
        assert_eq!(oa_th.as_deref(), Some("why"));

        let (a_tx, _, _) = parse_stream_line(
            AiProvider::Anthropic,
            r#"data: {"type":"content_block_delta","delta":{"type":"text_delta","text":"hi"}}"#,
        );
        assert_eq!(a_tx.as_deref(), Some("hi"));

        let (g_tx, _, g_u) = parse_stream_line(
            AiProvider::Gemini,
            r#"data: {"candidates":[{"content":{"parts":[{"text":"ok"}]}}],"usageMetadata":{"promptTokenCount":7,"candidatesTokenCount":3,"totalTokenCount":10}}"#,
        );
        assert_eq!(g_tx.as_deref(), Some("ok"));
        assert_eq!(g_u.unwrap().total_tokens, 10);

        let anthropic_resp = json!({ "content": [{ "type": "text", "text": "שלום עולם" }] });
        assert_eq!(
            parse_anthropic_chat_content(&anthropic_resp).unwrap(),
            "שלום עולם"
        );

        let gemini_resp =
            json!({ "candidates": [{ "content": { "parts": [{ "text": "שלום" }] } }] });
        assert_eq!(parse_gemini_chat_content(&gemini_resp).unwrap(), "שלום");
    }

    #[test]
    fn compacts_history_and_resolves_num_ctx() {
        let raw_plan = json!({
            "summary": "שינוי שוליים וטורים",
            "actions": [
                { "op": "set_margins", "topMm": 20 },
                { "op": "set_columns", "count": 2 }
            ]
        })
        .to_string();
        let compact = compact_history_content(&raw_plan, 400);
        assert!(compact.contains("שינוי שוליים וטורים"));
        assert!(compact.contains("set_margins"));
        assert!(compact.contains("set_columns"));

        let mut map = BTreeMap::new();
        map.insert(SETTING_AI_NUM_CTX.to_string(), "1024".to_string());
        map.insert(SETTING_AI_MAX_TOKENS.to_string(), "8192".to_string());
        map.insert(SETTING_AI_COMPACT_MANIFEST.to_string(), "true".to_string());
        map.insert(SETTING_AI_PROVIDER.to_string(), "anthropic".to_string());
        let cfg = resolve_config_from_map(&map);
        assert_eq!(cfg.num_ctx, 4_096);
        assert_eq!(cfg.max_tokens, 8_192);
        assert!(cfg.compact_manifest);
        assert_eq!(cfg.provider, AiProvider::Anthropic);
        assert_eq!(cfg.base_url, DEFAULT_ANTHROPIC_BASE_URL);
        assert_eq!(cfg.model, DEFAULT_ANTHROPIC_MODEL);
    }

    #[test]
    fn detects_json_mode_rejection_400_and_422() {
        assert!(is_json_mode_rejected(400, "unsupported response_format"));
        assert!(is_json_mode_rejected(422, "invalid json_object parameter"));
        assert!(!is_json_mode_rejected(401, "response_format"));
    }

    #[test]
    fn extracts_tool_calls_across_all_providers() {
        let openai = json!({
            "choices": [{
                "message": {
                    "tool_calls": [{
                        "id": "call_1",
                        "function": { "name": "search_paragraphs", "arguments": "{\"query\":\"רבא\"}" }
                    }]
                }
            }]
        });
        let oa = extract_tool_calls(AiProvider::OpenaiCompatible, &openai);
        assert_eq!(oa.len(), 1);
        assert_eq!(oa[0].name, "search_paragraphs");
        assert_eq!(oa[0].arguments["query"], "רבא");

        let ollama = json!({
            "message": {
                "tool_calls": [{
                    "function": { "name": "get_available_fonts", "arguments": {} }
                }]
            }
        });
        assert_eq!(
            extract_tool_calls(AiProvider::Ollama, &ollama)[0].name,
            "get_available_fonts"
        );

        let anthropic = json!({
            "content": [{ "type": "tool_use", "id": "tu_1", "name": "run_preflight", "input": {} }]
        });
        assert_eq!(
            extract_tool_calls(AiProvider::Anthropic, &anthropic)[0].name,
            "run_preflight"
        );

        let gemini = json!({
            "candidates": [{
                "content": { "parts": [{ "functionCall": { "name": "get_headings_outline", "args": {} } }] }
            }]
        });
        assert_eq!(
            extract_tool_calls(AiProvider::Gemini, &gemini)[0].name,
            "get_headings_outline"
        );
        assert_eq!(AiProvider::Ollama.as_str(), "ollama");
        assert_eq!(AiProvider::Anthropic.as_str(), "anthropic");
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
}
