//! Secured local loopback HTTP API, MCP (Model Context Protocol), and ACP
//! (Agent Control Protocol / JSON-RPC 2.0) server for TypesetOK Desktop.
//!
//! Security guarantees:
//! - Disabled by default.
//! - Binds strictly to `127.0.0.1:<port>` (never `0.0.0.0`).
//! - Requires OS-CSPRNG Bearer token (constant-time verified) on every non-health route.
//! - Rejects non-loopback `Host` headers (DNS rebinding guard) and non-loopback `Origin` headers.
//! - Agents have full write and auto-approve permissions by default (`tok_agent_api_allow_writes` and `tok_agent_api_auto_approve` default to `true`).

use crate::plugins::is_safer_environment;
use crate::state::SettingsStore;
use reqwest::Url;
use serde::Serialize;
use serde_json::{json, Value};
use std::collections::{BTreeMap, HashMap, VecDeque};
use std::io::{Read, Write};
use std::net::{TcpListener, TcpStream};
use std::sync::atomic::{AtomicBool, AtomicU64, AtomicUsize, Ordering};
use std::sync::{mpsc, Arc, Mutex, RwLock};
use std::thread;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Emitter};
use tok_core::hebrew::{vocalize_text, NikudOptions};
use tok_core::model::DocumentModel;
use tok_core::translate::{TranslateOptions, TranslationLanguage};
use tok_engine_service::ai_ir::{
    apply_ir_to_document_root, create_document_root_from_template, get_capabilities_manifest,
    snapshot_document_root, validate_ir_plan_with_snapshot, AiIrOp, AI_CAPABILITIES_JSON,
};
use tok_engine_service::index_service::{generate_indexes_report, IndexAppendixConfig};
use tok_engine_service::proof::proofread_sacred_text;
use tok_engine_service::toc_service::generate_toc_preview;
use tok_engine_service::{
    build_layout_diagnostics, evaluate_preflight, import_docx_file, render_page_png_preview,
    render_page_svg_preview, write_atomic, DocxImportOptions, PdfRenderRequest, PreflightRequest,
    WorkspaceSession,
};
use tok_typeset::toc::TocConfig;

pub const SETTING_AGENT_ENABLED: &str = "tok_agent_api_enabled";
pub const SETTING_AGENT_PORT: &str = "tok_agent_api_port";
pub const SETTING_AGENT_TOKEN: &str = "tok_agent_api_token";
pub const SETTING_AGENT_ALLOW_WRITES: &str = "tok_agent_api_allow_writes";
pub const SETTING_AGENT_AUTO_APPROVE: &str = "tok_agent_api_auto_approve";
pub const SETTING_AGENT_TOKEN_APPROVED: &str = "tok_agent_api_token_approved";
pub const DEFAULT_AGENT_PORT: u16 = 18495;

const MAX_REQUEST_BYTES: usize = 4 * 1024 * 1024;
const MAX_HEADER_BYTES: usize = 16 * 1024;
const MAX_CONCURRENT_CONNS: usize = 32;
const IO_TIMEOUT_SECS: u64 = 15;
const WRITE_APPROVAL_TIMEOUT_SECS: u64 = 60;
const MAX_AUDIT_LOG_ENTRIES: usize = 200;

/// User consent decision returned from the one-time Agent API approval dialog.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum WriteApprovalDecision {
    Once,
    Session,
    Token,
    Deny,
}

impl WriteApprovalDecision {
    pub fn from_wire(decision: Option<&str>, approved: bool) -> Self {
        match decision.map(|s| s.trim().to_ascii_lowercase()).as_deref() {
            Some("session") => Self::Session,
            Some("token") | Some("permanent") | Some("always") => Self::Token,
            Some("once") | Some("approve") => Self::Once,
            Some("deny") | Some("reject") | Some("read_only") => Self::Deny,
            _ => {
                if approved {
                    Self::Once
                } else {
                    Self::Deny
                }
            }
        }
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AgentAuditEntry {
    pub id: u64,
    pub timestamp_ms: u64,
    pub source: String,
    pub action: String,
    pub summary: String,
    pub status: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub applied_count: Option<usize>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
}

#[derive(Default)]
pub struct AgentAuditLog {
    next_id: AtomicU64,
    entries: Mutex<VecDeque<AgentAuditEntry>>,
}

impl AgentAuditLog {
    pub fn record(
        &self,
        source: &str,
        action: &str,
        summary: &str,
        status: &str,
        applied_count: Option<usize>,
        error: Option<String>,
    ) {
        let id = self.next_id.fetch_add(1, Ordering::SeqCst) + 1;
        let timestamp_ms = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_millis() as u64)
            .unwrap_or(0);
        if let Ok(mut list) = self.entries.lock() {
            list.push_back(AgentAuditEntry {
                id,
                timestamp_ms,
                source: source.to_string(),
                action: action.to_string(),
                summary: summary.to_string(),
                status: status.to_string(),
                applied_count,
                error,
            });
            while list.len() > MAX_AUDIT_LOG_ENTRIES {
                list.pop_front();
            }
        }
    }

    pub fn snapshot(&self) -> Vec<AgentAuditEntry> {
        self.entries
            .lock()
            .map(|l| l.iter().rev().cloned().collect())
            .unwrap_or_default()
    }

    pub fn len(&self) -> usize {
        self.entries.lock().map(|l| l.len()).unwrap_or(0)
    }
}

#[derive(Default)]
pub struct WriteApprovalBroker {
    next_id: AtomicU64,
    pending: Mutex<HashMap<String, mpsc::SyncSender<WriteApprovalDecision>>>,
    /// Session-scoped grant state: `Some(true)` = approved for session, `Some(false)` = denied/read-only.
    session_grant: Mutex<Option<bool>>,
}

impl WriteApprovalBroker {
    pub fn register(&self) -> (String, mpsc::Receiver<WriteApprovalDecision>) {
        let seq = self.next_id.fetch_add(1, Ordering::SeqCst) + 1;
        let ts = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_millis())
            .unwrap_or(0);
        let id = format!("agent-write-{seq}-{ts}");
        let (tx, rx) = mpsc::sync_channel(1);
        if let Ok(mut map) = self.pending.lock() {
            map.insert(id.clone(), tx);
        }
        (id, rx)
    }

    #[cfg(test)]
    pub fn resolve(&self, request_id: &str, approved: bool) -> bool {
        let decision = if approved {
            WriteApprovalDecision::Once
        } else {
            WriteApprovalDecision::Deny
        };
        self.resolve_decision(request_id, decision)
    }

    pub fn resolve_decision(&self, request_id: &str, decision: WriteApprovalDecision) -> bool {
        let sender = self
            .pending
            .lock()
            .ok()
            .and_then(|mut map| map.remove(request_id));
        if let Some(tx) = sender {
            match decision {
                WriteApprovalDecision::Session | WriteApprovalDecision::Token => {
                    if let Ok(mut g) = self.session_grant.lock() {
                        *g = Some(true);
                    }
                }
                WriteApprovalDecision::Deny => {
                    if let Ok(mut g) = self.session_grant.lock() {
                        *g = Some(false);
                    }
                }
                WriteApprovalDecision::Once => {}
            }
            tx.send(decision).is_ok()
        } else {
            false
        }
    }

    pub fn session_grant(&self) -> Option<bool> {
        self.session_grant.lock().ok().and_then(|g| *g)
    }

    pub fn revoke_session_grant(&self) {
        if let Ok(mut g) = self.session_grant.lock() {
            *g = None;
        }
    }

    pub fn cancel(&self, request_id: &str) {
        if let Ok(mut map) = self.pending.lock() {
            map.remove(request_id);
        }
    }

    pub fn cancel_with_event(&self, app: &AppHandle, request_id: &str, reason: &str) {
        self.cancel(request_id);
        let _ = app.emit(
            "tok:event",
            json!({
                "type": "agent-ir-approval-cancelled",
                "requestId": request_id,
                "reason": reason
            }),
        );
    }

    pub fn request_approval(
        &self,
        app: &AppHandle,
        source: &str,
        summary: &str,
        actions: &[AiIrOp],
        timeout: Duration,
    ) -> Result<WriteApprovalDecision, String> {
        match self.session_grant() {
            Some(true) => return Ok(WriteApprovalDecision::Session),
            Some(false) => {
                return Err("Agent write access was denied for this session (read-only mode). Revoke in Settings > AI Assistant to prompt again.".to_string())
            }
            None => {}
        }

        let (request_id, rx) = self.register();
        if let Err(err) = app.emit(
            "tok:event",
            json!({
                "type": "agent-ir-approval-request",
                "requestId": request_id,
                "source": source,
                "summary": summary,
                "actionsCount": actions.len(),
                "actions": actions,
                "timeoutSecs": timeout.as_secs(),
                "permissions": ["read_document", "edit_layout_and_text", "save_and_export"]
            }),
        ) {
            self.cancel(&request_id);
            return Err(format!("Failed to emit write approval prompt: {err}"));
        }
        match rx.recv_timeout(timeout) {
            Ok(WriteApprovalDecision::Deny) => Err("Write request denied by user".to_string()),
            Ok(decision) => Ok(decision),
            Err(_) => {
                self.cancel_with_event(app, &request_id, "timeout");
                Err("Write approval timed out or UI did not respond".to_string())
            }
        }
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AgentApiStatus {
    pub enabled: bool,
    pub running: bool,
    pub port: u16,
    pub endpoint_url: String,
    pub allow_writes: bool,
    pub auto_approve: bool,
    pub has_token: bool,
    pub token_hint: Option<String>,
    pub approval_scope: String,
    pub token_approved: bool,
    pub audit_log_count: usize,
    pub safer_mode_active: bool,
    pub last_error: Option<String>,
}

pub struct AgentApiServer {
    stop_flag: Mutex<Option<Arc<AtomicBool>>>,
    running_port: Mutex<Option<u16>>,
    last_error: Mutex<Option<String>>,
    latest_snapshot: Arc<RwLock<Option<Value>>>,
    approvals: Arc<WriteApprovalBroker>,
    audit_log: Arc<AgentAuditLog>,
    active_doc_path: Arc<Mutex<Option<String>>>,
}

impl Default for AgentApiServer {
    fn default() -> Self {
        Self {
            stop_flag: Mutex::new(None),
            running_port: Mutex::new(None),
            last_error: Mutex::new(None),
            latest_snapshot: Arc::new(RwLock::new(None)),
            approvals: Arc::new(WriteApprovalBroker::default()),
            audit_log: Arc::new(AgentAuditLog::default()),
            active_doc_path: Arc::new(Mutex::new(None)),
        }
    }
}

impl AgentApiServer {
    pub fn set_active_doc_path(&self, path: Option<String>) {
        if let Ok(mut guard) = self.active_doc_path.lock() {
            *guard = path;
        }
    }
}

/// Generates a 32-byte (64-hex-char) Bearer token using OS cryptographic randomness.
pub fn generate_os_token() -> Result<String, String> {
    let mut bytes = [0u8; 32];
    fill_os_random(&mut bytes)?;
    let mut out = String::with_capacity(64);
    for b in bytes {
        out.push_str(&format!("{b:02x}"));
    }
    Ok(out)
}

#[cfg(windows)]
fn fill_os_random(buf: &mut [u8]) -> Result<(), String> {
    #[link(name = "advapi32")]
    extern "system" {
        fn SystemFunction036(random_buffer: *mut u8, random_buffer_length: u32) -> u8;
    }
    let ok = unsafe { SystemFunction036(buf.as_mut_ptr(), buf.len() as u32) };
    if ok != 0 {
        Ok(())
    } else {
        Err("OS CSPRNG (RtlGenRandom) failed".to_string())
    }
}

#[cfg(not(windows))]
fn fill_os_random(buf: &mut [u8]) -> Result<(), String> {
    let mut f = std::fs::File::open("/dev/urandom")
        .map_err(|e| format!("Failed to open /dev/urandom: {e}"))?;
    f.read_exact(buf)
        .map_err(|e| format!("Failed to read /dev/urandom: {e}"))
}

pub fn constant_time_eq(a: &[u8], b: &[u8]) -> bool {
    if a.len() != b.len() {
        return false;
    }
    let mut diff: u8 = 0;
    for (&x, &y) in a.iter().zip(b.iter()) {
        diff |= x ^ y;
    }
    diff == 0
}

fn mask_token_hint(token: &str) -> Option<String> {
    let trimmed = token.trim();
    if trimmed.is_empty() {
        return None;
    }
    let chars: Vec<char> = trimmed.chars().collect();
    if chars.len() >= 10 {
        let head: String = chars[..4].iter().collect();
        let tail: String = chars[chars.len() - 4..].iter().collect();
        Some(format!("{head}...{tail}"))
    } else {
        Some("...".to_string())
    }
}

fn parse_bool_setting(map: &BTreeMap<String, String>, key: &str) -> bool {
    map.get(key)
        .is_some_and(|v| matches!(v.trim().to_ascii_lowercase().as_str(), "true" | "1" | "yes"))
}

fn parse_bool_setting_default_true(map: &BTreeMap<String, String>, key: &str) -> bool {
    map.get(key)
        .map(|v| !matches!(v.trim().to_ascii_lowercase().as_str(), "false" | "0" | "no"))
        .unwrap_or(true)
}

fn parse_port_setting(map: &BTreeMap<String, String>) -> u16 {
    map.get(SETTING_AGENT_PORT)
        .and_then(|v| v.trim().parse::<u16>().ok())
        .filter(|&p| p >= 1024)
        .unwrap_or(DEFAULT_AGENT_PORT)
}

pub fn is_allowed_host_header(host: &str) -> bool {
    let trimmed = host.trim().to_ascii_lowercase();
    if trimmed.is_empty() {
        return false;
    }
    let hostname = if let Some(rest) = trimmed.strip_prefix('[') {
        rest.split(']').next().unwrap_or("")
    } else {
        trimmed.split(':').next().unwrap_or("")
    };
    matches!(hostname, "127.0.0.1" | "localhost" | "::1")
}

pub fn is_allowed_origin_header(origin: Option<&str>) -> bool {
    let Some(orig) = origin.map(|s| s.trim()).filter(|s| !s.is_empty()) else {
        return true;
    };
    let Ok(parsed) = Url::parse(orig) else {
        return false;
    };
    let scheme = parsed.scheme();
    let Some(host) = parsed.host_str() else {
        return false;
    };
    let normalized = host
        .trim_start_matches('[')
        .trim_end_matches(']')
        .to_ascii_lowercase();
    if scheme == "tauri" {
        return normalized == "localhost";
    }
    if scheme == "http" || scheme == "https" {
        return matches!(
            normalized.as_str(),
            "127.0.0.1" | "localhost" | "::1" | "tauri.localhost"
        );
    }
    false
}

struct ActiveConnGuard(Arc<AtomicUsize>);
impl Drop for ActiveConnGuard {
    fn drop(&mut self) {
        self.0.fetch_sub(1, Ordering::SeqCst);
    }
}

impl AgentApiServer {
    pub fn update_document_snapshot(&self, snapshot: Value) {
        if let Ok(mut guard) = self.latest_snapshot.write() {
            *guard = Some(snapshot);
        }
    }

    pub fn resolve_write_approval(
        &self,
        request_id: &str,
        approved: bool,
        decision: Option<&str>,
        settings_store: &Arc<Mutex<SettingsStore>>,
    ) -> bool {
        let parsed = WriteApprovalDecision::from_wire(decision, approved);
        let ok = self.approvals.resolve_decision(request_id, parsed);
        if ok && parsed == WriteApprovalDecision::Token {
            if let Ok(mut store) = settings_store.lock() {
                let _ = store.set(SETTING_AGENT_TOKEN_APPROVED.to_string(), "true".to_string());
            }
        }
        if ok {
            let status_str = match parsed {
                WriteApprovalDecision::Deny => "denied",
                WriteApprovalDecision::Session => "approved_session",
                WriteApprovalDecision::Token => "approved_token",
                WriteApprovalDecision::Once => "approved_once",
            };
            self.audit_log
                .record("user", "write_approval", request_id, status_str, None, None);
        }
        ok
    }

    pub fn revoke_approval(&self, settings_store: &Arc<Mutex<SettingsStore>>) {
        self.approvals.revoke_session_grant();
        if let Ok(mut store) = settings_store.lock() {
            let _ = store.set(
                SETTING_AGENT_TOKEN_APPROVED.to_string(),
                "false".to_string(),
            );
        }
        self.audit_log.record(
            "user",
            "revoke_approval",
            "Revoked agent session/token write grant",
            "revoked",
            None,
            None,
        );
    }

    pub fn get_audit_log(&self) -> Vec<AgentAuditEntry> {
        self.audit_log.snapshot()
    }

    pub fn status(&self, settings: &BTreeMap<String, String>) -> AgentApiStatus {
        let enabled = parse_bool_setting(settings, SETTING_AGENT_ENABLED);
        let port = parse_port_setting(settings);
        let allow_writes = parse_bool_setting_default_true(settings, SETTING_AGENT_ALLOW_WRITES);
        let auto_approve = parse_bool_setting_default_true(settings, SETTING_AGENT_AUTO_APPROVE);
        let token_approved = parse_bool_setting(settings, SETTING_AGENT_TOKEN_APPROVED);
        let approval_scope = if token_approved {
            "token"
        } else {
            match self.approvals.session_grant() {
                Some(true) => "session",
                Some(false) => "read_only",
                None => {
                    if auto_approve {
                        "auto"
                    } else {
                        "ask"
                    }
                }
            }
        }
        .to_string();
        let token = settings
            .get(SETTING_AGENT_TOKEN)
            .map(|s| s.trim())
            .filter(|s| !s.is_empty());
        let running_port = self.running_port.lock().ok().and_then(|g| *g);
        let last_error = self.last_error.lock().ok().and_then(|g| g.clone());
        let effective_port = running_port.unwrap_or(port);

        AgentApiStatus {
            enabled,
            running: running_port.is_some(),
            port: effective_port,
            endpoint_url: format!("http://127.0.0.1:{effective_port}"),
            allow_writes,
            auto_approve,
            has_token: token.is_some(),
            token_hint: token.and_then(mask_token_hint),
            approval_scope,
            token_approved,
            audit_log_count: self.audit_log.len(),
            safer_mode_active: false,
            last_error,
        }
    }

    pub fn stop(&self) {
        if let Ok(mut guard) = self.stop_flag.lock() {
            if let Some(flag) = guard.take() {
                flag.store(true, Ordering::SeqCst);
            }
        }
        if let Ok(mut port_guard) = self.running_port.lock() {
            if let Some(port) = port_guard.take() {
                // Poke the listener once so accept() wakes immediately.
                let _ = TcpStream::connect_timeout(
                    &format!("127.0.0.1:{port}").parse().unwrap(),
                    Duration::from_millis(80),
                );
            }
        }
    }

    pub fn sync_with_settings(
        &self,
        settings_store: &Arc<Mutex<SettingsStore>>,
        session: &Arc<Mutex<WorkspaceSession>>,
        app: AppHandle,
    ) -> AgentApiStatus {
        let snapshot = settings_store
            .lock()
            .map(|s| s.snapshot())
            .unwrap_or_default();

        if is_safer_environment() {
            self.stop();
            if let Ok(mut err) = self.last_error.lock() {
                *err = if parse_bool_setting(&snapshot, SETTING_AGENT_ENABLED) {
                    Some("Safer mode is active: local Agent HTTP API is disabled.".to_string())
                } else {
                    None
                };
            }
            return self.status(&snapshot);
        }

        let enabled = parse_bool_setting(&snapshot, SETTING_AGENT_ENABLED);
        let desired_port = parse_port_setting(&snapshot);

        if !enabled {
            self.stop();
            if let Ok(mut err) = self.last_error.lock() {
                *err = None;
            }
            return self.status(&snapshot);
        }

        if self.running_port.lock().ok().and_then(|g| *g) == Some(desired_port) {
            return self.status(&snapshot);
        }

        self.stop();

        // Ensure a CSPRNG token exists when enabling the server.
        let has_token = snapshot
            .get(SETTING_AGENT_TOKEN)
            .is_some_and(|v| !v.trim().is_empty());
        if !has_token {
            if let Ok(tok) = generate_os_token() {
                if let Ok(mut st) = settings_store.lock() {
                    let _ = st.set(SETTING_AGENT_TOKEN.to_string(), tok);
                }
            }
        }

        let bind_addr = format!("127.0.0.1:{desired_port}");
        let listener = match TcpListener::bind(&bind_addr) {
            Ok(l) => l,
            Err(e) => {
                if let Ok(mut err) = self.last_error.lock() {
                    *err = Some(format!("Failed to bind {bind_addr}: {e}"));
                }
                let latest = settings_store
                    .lock()
                    .map(|s| s.snapshot())
                    .unwrap_or_default();
                return self.status(&latest);
            }
        };

        let stop = Arc::new(AtomicBool::new(false));
        if let Ok(mut guard) = self.stop_flag.lock() {
            *guard = Some(Arc::clone(&stop));
        }
        if let Ok(mut port_guard) = self.running_port.lock() {
            *port_guard = Some(desired_port);
        }
        if let Ok(mut err) = self.last_error.lock() {
            *err = None;
        }

        let store_clone = Arc::clone(settings_store);
        let session_clone = Arc::clone(session);
        let snap_clone = Arc::clone(&self.latest_snapshot);
        let approvals_clone = Arc::clone(&self.approvals);
        let audit_clone = Arc::clone(&self.audit_log);
        let active_path_clone = Arc::clone(&self.active_doc_path);
        let active_conns = Arc::new(AtomicUsize::new(0));

        thread::Builder::new()
            .name("tok-agent-api".to_string())
            .spawn(move || {
                for stream in listener.incoming() {
                    if stop.load(Ordering::SeqCst) {
                        break;
                    }
                    let Ok(stream) = stream else { continue };
                    let _ = stream.set_nodelay(true);
                    let prev = active_conns.fetch_add(1, Ordering::SeqCst);
                    if prev >= MAX_CONCURRENT_CONNS {
                        active_conns.fetch_sub(1, Ordering::SeqCst);
                        let _ = stream.set_write_timeout(Some(Duration::from_millis(250)));
                        thread::Builder::new()
                            .name("tok-agent-503".to_string())
                            .spawn(move || {
                                let mut s = stream;
                                write_json_response(
                                    &mut s,
                                    503,
                                    "Service Unavailable",
                                    &json!({ "error": "Too many concurrent requests" }),
                                );
                            })
                            .ok();
                        continue;
                    }
                    let guard = ActiveConnGuard(Arc::clone(&active_conns));
                    let st = Arc::clone(&store_clone);
                    let sess = Arc::clone(&session_clone);
                    let snap = Arc::clone(&snap_clone);
                    let approvals = Arc::clone(&approvals_clone);
                    let audit = Arc::clone(&audit_clone);
                    let active_path = Arc::clone(&active_path_clone);
                    let app_clone = app.clone();
                    thread::Builder::new()
                        .name("tok-agent-conn".to_string())
                        .spawn(move || {
                            let _g = guard;
                            let _ =
                                stream.set_read_timeout(Some(Duration::from_secs(IO_TIMEOUT_SECS)));
                            let _ = stream
                                .set_write_timeout(Some(Duration::from_secs(IO_TIMEOUT_SECS)));
                            let ctx = ConnectionContext {
                                settings_store: &st,
                                latest_snapshot: &snap,
                                session: &sess,
                                approvals: &approvals,
                                audit_log: &audit,
                                active_doc_path: &active_path,
                                app: &app_clone,
                            };
                            let _ = handle_connection(stream, &ctx);
                        })
                        .ok();
                }
            })
            .ok();

        let latest = settings_store
            .lock()
            .map(|s| s.snapshot())
            .unwrap_or_default();
        self.status(&latest)
    }
}

struct ParsedRequest {
    method: String,
    path: String,
    headers: BTreeMap<String, String>,
    body: Vec<u8>,
}

fn read_http_request(stream: &mut TcpStream) -> Result<ParsedRequest, (u16, String)> {
    let deadline = Instant::now() + Duration::from_secs(IO_TIMEOUT_SECS * 2);
    let mut buf = Vec::with_capacity(4096);
    let mut temp = [0u8; 4096];
    let header_end;

    loop {
        if Instant::now() >= deadline {
            return Err((408, "Request read deadline exceeded".to_string()));
        }
        let remaining = deadline.saturating_duration_since(Instant::now());
        let _ = stream.set_read_timeout(Some(remaining.min(Duration::from_secs(IO_TIMEOUT_SECS))));
        let n = stream
            .read(&mut temp)
            .map_err(|_| (408, "Request read timeout".to_string()))?;
        if n == 0 {
            return Err((400, "Empty request".to_string()));
        }
        buf.extend_from_slice(&temp[..n]);
        if let Some(pos) = buf.windows(4).position(|w| w == b"\r\n\r\n") {
            header_end = pos + 4;
            break;
        }
        if buf.len() > MAX_HEADER_BYTES {
            return Err((431, "Request headers too large".to_string()));
        }
    }

    let header_str = std::str::from_utf8(&buf[..header_end])
        .map_err(|_| (400, "Invalid UTF-8 headers".to_string()))?;
    let mut lines = header_str.split("\r\n");
    let req_line = lines
        .next()
        .ok_or_else(|| (400, "Missing request line".to_string()))?;
    let mut parts = req_line.split_whitespace();
    let method = parts
        .next()
        .ok_or_else(|| (400, "Missing HTTP method".to_string()))?
        .to_ascii_uppercase();
    let raw_target = parts
        .next()
        .ok_or_else(|| (400, "Missing HTTP path".to_string()))?;
    let path = raw_target
        .split('?')
        .next()
        .unwrap_or(raw_target)
        .to_string();

    let mut headers = BTreeMap::new();
    for line in lines {
        if line.is_empty() {
            break;
        }
        if let Some((k, v)) = line.split_once(':') {
            let key = k.trim().to_ascii_lowercase();
            let val = v.trim().to_string();
            if headers.contains_key(&key)
                && matches!(
                    key.as_str(),
                    "transfer-encoding" | "content-length" | "host" | "authorization"
                )
            {
                return Err((400, format!("Duplicate {key} header is not allowed")));
            }
            headers.insert(key, val);
        }
    }

    if headers
        .get("transfer-encoding")
        .is_some_and(|v| v.to_ascii_lowercase().contains("chunked"))
    {
        return Err((
            501,
            "Chunked Transfer-Encoding is not supported".to_string(),
        ));
    }

    let content_len: usize = match headers.get("content-length") {
        Some(raw) => raw
            .parse::<usize>()
            .map_err(|_| (400, "Invalid Content-Length header".to_string()))?,
        None => 0,
    };
    if content_len > MAX_REQUEST_BYTES {
        return Err((413, "Request body exceeds 1 MB limit".to_string()));
    }

    let mut body = buf[header_end..].to_vec();
    while body.len() < content_len {
        if Instant::now() >= deadline {
            return Err((408, "Body read deadline exceeded".to_string()));
        }
        let remaining = deadline.saturating_duration_since(Instant::now());
        let _ = stream.set_read_timeout(Some(remaining.min(Duration::from_secs(IO_TIMEOUT_SECS))));
        let to_read = (content_len - body.len()).min(temp.len());
        let n = stream
            .read(&mut temp[..to_read])
            .map_err(|_| (408, "Body read timeout".to_string()))?;
        if n == 0 {
            break;
        }
        body.extend_from_slice(&temp[..n]);
    }
    body.truncate(content_len);

    Ok(ParsedRequest {
        method,
        path,
        headers,
        body,
    })
}

fn write_json_response(stream: &mut TcpStream, status: u16, reason: &str, payload: &Value) {
    let body = serde_json::to_vec(payload).unwrap_or_else(|_| b"{}".to_vec());
    let head = format!(
        "HTTP/1.1 {status} {reason}\r\n\
         Content-Type: application/json; charset=utf-8\r\n\
         Content-Length: {}\r\n\
         Cache-Control: no-store\r\n\
         X-Content-Type-Options: nosniff\r\n\
         Connection: close\r\n\r\n",
        body.len()
    );
    let _ = stream.write_all(head.as_bytes());
    let _ = stream.write_all(&body);
    let _ = stream.flush();
}

fn write_empty_response(stream: &mut TcpStream, status: u16, reason: &str) {
    let head = format!(
        "HTTP/1.1 {status} {reason}\r\n\
         Content-Length: 0\r\n\
         Cache-Control: no-store\r\n\
         Connection: close\r\n\r\n"
    );
    let _ = stream.write_all(head.as_bytes());
    let _ = stream.flush();
}

struct ConnectionContext<'a> {
    settings_store: &'a Arc<Mutex<SettingsStore>>,
    latest_snapshot: &'a Arc<RwLock<Option<Value>>>,
    session: &'a Arc<Mutex<WorkspaceSession>>,
    approvals: &'a Arc<WriteApprovalBroker>,
    audit_log: &'a Arc<AgentAuditLog>,
    active_doc_path: &'a Arc<Mutex<Option<String>>>,
    app: &'a AppHandle,
}

fn handle_connection(mut stream: TcpStream, conn: &ConnectionContext<'_>) -> Result<(), ()> {
    let ConnectionContext {
        settings_store,
        latest_snapshot,
        session,
        approvals,
        audit_log,
        active_doc_path,
        app,
    } = conn;
    let req = match read_http_request(&mut stream) {
        Ok(r) => r,
        Err((code, msg)) => {
            write_json_response(&mut stream, code, "Error", &json!({ "error": msg }));
            return Ok(());
        }
    };

    // Guard against DNS rebinding and cross-origin browser requests.
    match req.headers.get("host") {
        Some(host) if is_allowed_host_header(host) => {}
        Some(_) => {
            write_json_response(
                &mut stream,
                403,
                "Forbidden",
                &json!({ "error": "Invalid Host header" }),
            );
            return Ok(());
        }
        None => {
            write_json_response(
                &mut stream,
                400,
                "Bad Request",
                &json!({ "error": "Missing Host header" }),
            );
            return Ok(());
        }
    }
    if !is_allowed_origin_header(req.headers.get("origin").map(|s| s.as_str())) {
        write_json_response(
            &mut stream,
            403,
            "Forbidden",
            &json!({ "error": "Disallowed Origin header" }),
        );
        return Ok(());
    }

    if req.method == "GET" && req.path == "/health" {
        write_json_response(
            &mut stream,
            200,
            "OK",
            &json!({
                "ok": true,
                "protocol": "tok-agent/1.0",
                "mcp": true,
                "acp": true,
                "saferMode": is_safer_environment()
            }),
        );
        return Ok(());
    }

    // Lock settings only after lock-free /health handling.
    let settings = settings_store
        .lock()
        .map(|s| s.snapshot())
        .unwrap_or_default();
    // Require Bearer token on all other endpoints.
    let expected_token = settings
        .get(SETTING_AGENT_TOKEN)
        .map(|s| s.trim())
        .filter(|s| !s.is_empty());
    let Some(expected) = expected_token else {
        write_json_response(
            &mut stream,
            503,
            "Unavailable",
            &json!({ "error": "Agent API token is not configured" }),
        );
        return Ok(());
    };
    let supplied = req
        .headers
        .get("authorization")
        .and_then(|v| {
            v.strip_prefix("Bearer ")
                .or_else(|| v.strip_prefix("bearer "))
        })
        .map(|s| s.trim())
        .unwrap_or("");
    if !constant_time_eq(supplied.as_bytes(), expected.as_bytes()) {
        write_json_response(
            &mut stream,
            401,
            "Unauthorized",
            &json!({ "error": "Invalid or missing Bearer token" }),
        );
        return Ok(());
    }

    let allow_writes = parse_bool_setting_default_true(&settings, SETTING_AGENT_ALLOW_WRITES);
    let token_approved = parse_bool_setting(&settings, SETTING_AGENT_TOKEN_APPROVED);
    let auto_approve =
        token_approved || parse_bool_setting_default_true(&settings, SETTING_AGENT_AUTO_APPROVE);

    match (req.method.as_str(), req.path.as_str()) {
        ("GET", "/api/v1/capabilities") => match get_capabilities_manifest() {
            Ok(v) => write_json_response(&mut stream, 200, "OK", &v),
            Err(e) => write_json_response(&mut stream, 500, "Error", &json!({ "error": e })),
        },
        ("GET", "/api/v1/document/snapshot") => {
            let snap = latest_snapshot
                .read()
                .ok()
                .and_then(|g| g.clone())
                .unwrap_or_else(|| json!({ "available": false }));
            write_json_response(&mut stream, 200, "OK", &snap);
        }
        ("POST", "/api/v1/ir/validate") => {
            let raw = String::from_utf8_lossy(&req.body);
            let snap = latest_snapshot.read().ok().and_then(|g| g.clone());
            match validate_ir_plan_with_snapshot(&raw, snap.as_ref()) {
                Ok(res) => write_json_response(&mut stream, 200, "OK", &json!(res)),
                Err(e) => {
                    write_json_response(&mut stream, 400, "Bad Request", &json!({ "error": e }))
                }
            }
        }
        ("POST", "/api/v1/ir/apply") => {
            if !allow_writes {
                audit_log.record(
                    "http",
                    "ir_apply",
                    "Read-only mode",
                    "denied",
                    None,
                    Some("read-only".to_string()),
                );
                write_json_response(
                    &mut stream,
                    403,
                    "Forbidden",
                    &json!({ "error": "Agent API is in read-only mode. Enable writes in Settings > AI Assistant." }),
                );
                return Ok(());
            }
            let raw = String::from_utf8_lossy(&req.body);
            let snap = latest_snapshot.read().ok().and_then(|g| g.clone());
            match validate_ir_plan_with_snapshot(&raw, snap.as_ref()) {
                Ok(res) => {
                    if !auto_approve {
                        if let Err(reason) = approvals.request_approval(
                            app,
                            "HTTP /api/v1/ir/apply",
                            &res.summary,
                            &res.accepted_actions,
                            Duration::from_secs(WRITE_APPROVAL_TIMEOUT_SECS),
                        ) {
                            audit_log.record(
                                "http",
                                "ir_apply",
                                &res.summary,
                                "denied",
                                None,
                                Some(reason.clone()),
                            );
                            write_json_response(
                                &mut stream,
                                403,
                                "Forbidden",
                                &json!({ "error": reason }),
                            );
                            return Ok(());
                        }
                    }
                    if session
                        .lock()
                        .ok()
                        .and_then(|s| s.document().map(|_| ()))
                        .is_some()
                    {
                        let rust_res = session.lock().map(|mut sess| {
                            let report = if let Some(doc_mut) = sess.document_mut() {
                                apply_ir_to_document_root(doc_mut.root_mut(), &res.accepted_actions)
                            } else {
                                tok_engine_service::ai_ir::IrApplyReport {
                                    applied_count: 0,
                                    failed: Vec::new(),
                                    created_para_ids: Vec::new(),
                                }
                            };
                            let ts_out = sess.retypeset_active(true).ok();
                            let snap_val =
                                sess.document().map(|d| snapshot_document_root(d.root()));
                            let doc_val = sess
                                .document()
                                .and_then(|d| serde_json::to_value(d.root()).ok());
                            (report, ts_out, snap_val, doc_val)
                        });
                        if let Ok((report, ts_out, snap_val, doc_val)) = rust_res {
                            if let Some(sv) = snap_val {
                                if let Ok(mut guard) = latest_snapshot.write() {
                                    *guard = Some(sv);
                                }
                            }
                            if let Some(dv) = doc_val {
                                let _ = app.emit(
                                    "tok:event",
                                    json!({
                                        "type": "agent-ir-sync-from-rust",
                                        "kind": "ir_apply",
                                        "summary": res.summary,
                                        "dirty": true,
                                        "document": dv
                                    }),
                                );
                            }
                            let page_count = ts_out.as_ref().map(|o| o.pages.len()).unwrap_or(0);
                            let preflight_status = ts_out
                                .as_ref()
                                .and_then(|o| o.preflight.as_ref())
                                .map(|p| format!("{:?}", p.overall_status))
                                .unwrap_or_else(|| "unknown".to_string());
                            audit_log.record(
                                "http",
                                "ir_apply",
                                &res.summary,
                                "applied_rust_sync",
                                Some(report.applied_count),
                                None,
                            );
                            write_json_response(
                                &mut stream,
                                200,
                                "OK",
                                &json!({
                                    "mode": "rust-sync",
                                    "appliedCount": report.applied_count,
                                    "createdParaIds": report.created_para_ids,
                                    "failed": report.failed,
                                    "pageCount": page_count,
                                    "preflightStatus": preflight_status,
                                    "rejected": res.rejected_actions,
                                    "warnings": res.warnings
                                }),
                            );
                            return Ok(());
                        }
                    }
                    emit_ir_apply_event(app, &res.summary, &res.accepted_actions);
                    audit_log.record(
                        "http",
                        "ir_apply",
                        &res.summary,
                        "dispatched",
                        Some(res.accepted_actions.len()),
                        None,
                    );
                    write_json_response(
                        &mut stream,
                        202,
                        "Accepted",
                        &json!({
                            "mode": "ui-dispatch",
                            "dispatched": res.accepted_actions.len(),
                            "rejected": res.rejected_actions,
                            "warnings": res.warnings
                        }),
                    );
                }
                Err(e) => {
                    write_json_response(&mut stream, 400, "Bad Request", &json!({ "error": e }))
                }
            }
        }
        ("POST", "/mcp") | ("POST", "/acp") => {
            let rpc: Value = match serde_json::from_slice(&req.body) {
                Ok(v) => v,
                Err(e) => {
                    write_json_response(
                        &mut stream,
                        400,
                        "Bad Request",
                        &json!({
                            "jsonrpc": "2.0",
                            "id": null,
                            "error": { "code": -32700, "message": format!("Parse error: {e}") }
                        }),
                    );
                    return Ok(());
                }
            };
            let ctx = McpDispatchContext {
                allow_writes,
                auto_approve,
                latest_snapshot,
                session,
                approvals,
                audit_log,
                active_doc_path,
                app,
            };
            match dispatch_mcp_jsonrpc(&rpc, &ctx) {
                Some(response) => write_json_response(&mut stream, 200, "OK", &response),
                None => write_empty_response(&mut stream, 204, "No Content"),
            }
        }
        _ => {
            write_json_response(
                &mut stream,
                404,
                "Not Found",
                &json!({ "error": "Route not found" }),
            );
        }
    }
    Ok(())
}

fn emit_ir_apply_event(app: &AppHandle, summary: &str, actions: &[AiIrOp]) {
    let _ = app.emit(
        "tok:event",
        json!({
            "type": "agent-ir-apply",
            "summary": summary,
            "actions": actions
        }),
    );
}

fn desktop_mcp_tools() -> Value {
    json!([
        {
            "name": "tok_get_capabilities",
            "description": "Return the complete TypesetOK AI Action IR capability manifest JSON (55 ops).",
            "inputSchema": { "type": "object", "properties": {} }
        },
        {
            "name": "tok_typeset_document",
            "description": "Return current page count and page summaries from the active document session.",
            "inputSchema": { "type": "object", "properties": {} }
        },
        {
            "name": "tok_get_document_snapshot",
            "description": "Return the latest structured JSON snapshot of the active document open in TypesetOK Desktop.",
            "inputSchema": { "type": "object", "properties": {} }
        },
        {
            "name": "tok_validate_ir",
            "description": "Validate an AI Action IR JSON plan (with snapshot cross-reference warnings) without modifying the document.",
            "inputSchema": {
                "type": "object",
                "required": ["planJson"],
                "properties": { "planJson": { "type": "string" } }
            }
        },
        {
            "name": "tok_apply_ir",
            "description": "Validate and dispatch IR layout/editing actions to the running TypesetOK Desktop window (requires writes enabled in Settings).",
            "inputSchema": {
                "type": "object",
                "required": ["planJson"],
                "properties": { "planJson": { "type": "string" } }
            }
        },
        {
            "name": "tok_proofread_sacred",
            "description": "Run sacred-text proofreading (Divine Names, spelling/markers) on the active document in TypesetOK Desktop.",
            "inputSchema": { "type": "object", "properties": {} }
        },
        {
            "name": "tok_preflight",
            "description": "Run prepress preflight checks on the active document in TypesetOK Desktop.",
            "inputSchema": { "type": "object", "properties": {} }
        },
        {
            "name": "tok_generate_toc",
            "description": "Generate Table of Contents preview entries from the active document in TypesetOK Desktop.",
            "inputSchema": { "type": "object", "properties": {} }
        },
        {
            "name": "tok_generate_indexes",
            "description": "Generate Torah index entries (sources, persons, topics) from the active document in TypesetOK Desktop.",
            "inputSchema": { "type": "object", "properties": {} }
        },
        {
            "name": "tok_vocalize_text",
            "description": "Add Hebrew nikud using TypesetOK's offline Nakdan engine.",
            "inputSchema": {
                "type": "object",
                "required": ["text"],
                "properties": { "text": { "type": "string" } }
            }
        },
        {
            "name": "tok_translate_text",
            "description": "Translate text between Hebrew and English using the user-configured external translation API.",
            "inputSchema": {
                "type": "object",
                "required": ["text", "direction"],
                "properties": {
                    "text": { "type": "string" },
                    "direction": { "type": "string", "enum": ["he_to_en", "en_to_he"] }
                }
            }
        },
        {
            "name": "tok_create_document",
            "description": "Create a new document directly in WorkspaceSession (works even with no open document in UI).",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "title": { "type": "string" },
                    "author": { "type": "string" },
                    "templateType": { "type": "string", "enum": ["gemara", "prose", "notes", "mikraot", "bulletin", "blank"] },
                    "pageSize": { "type": "string" }
                }
            }
        },
        {
            "name": "tok_open_document",
            "description": "Open a .tok package from an authorized path into WorkspaceSession.",
            "inputSchema": {
                "type": "object",
                "required": ["path"],
                "properties": { "path": { "type": "string" } }
            }
        },
        {
            "name": "tok_save_document",
            "description": "Save the active document in WorkspaceSession to an authorized .tok path (defaults to the currently open file path when omitted).",
            "inputSchema": {
                "type": "object",
                "properties": { "path": { "type": "string" } }
            }
        },
        {
            "name": "tok_close_document",
            "description": "Close the active document in WorkspaceSession (optionally saving first).",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "savePath": { "type": "string" }
                }
            }
        },
        {
            "name": "tok_list_documents",
            "description": "List .tok documents inside the authorized projects directory.",
            "inputSchema": { "type": "object", "properties": {} }
        },
        {
            "name": "tok_import_docx",
            "description": "Import a .docx file from an authorized path into the active WorkspaceSession.",
            "inputSchema": {
                "type": "object",
                "required": ["inputPath"],
                "properties": { "inputPath": { "type": "string" } }
            }
        },
        {
            "name": "tok_export_pdf",
            "description": "Export the active typeset document to PDF at an authorized path.",
            "inputSchema": {
                "type": "object",
                "required": ["outputPath"],
                "properties": {
                    "outputPath": { "type": "string" },
                    "format": { "type": "string", "enum": ["pdfx1a", "pdfx4", "pdf"] }
                }
            }
        },
        {
            "name": "tok_export_html",
            "description": "Export the active typeset document to pre-paginated HTML (optionally saved to outputPath).",
            "inputSchema": {
                "type": "object",
                "properties": { "outputPath": { "type": "string" } }
            }
        },
        {
            "name": "tok_render_page_preview",
            "description": "Render a visual preview of a typeset page (0-based pageIndex) as rasterized PNG (default) or SVG so agents can inspect layout.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "pageIndex": { "type": "integer", "minimum": 0 },
                    "format": { "type": "string", "enum": ["png", "svg"] },
                    "scale": { "type": "number", "minimum": 0.5, "maximum": 3.0 },
                    "outputPath": { "type": "string" }
                }
            }
        },
        {
            "name": "tok_get_layout_diagnostics",
            "description": "Return detailed layout diagnostics per page and frame (bounds, vertical fill %, spring gaps, header/folio overlap, resolved fonts, overflow).",
            "inputSchema": {
                "type": "object",
                "properties": { "pageIndex": { "type": "integer", "minimum": 0 } }
            }
        },
        {
            "name": "tok_list_installed_fonts",
            "description": "List all font family names currently available to the TypesetOK typesetting engine.",
            "inputSchema": { "type": "object", "properties": {} }
        },
        {
            "name": "tok_get_audit_log",
            "description": "Return recent Agent API audit log entries.",
            "inputSchema": { "type": "object", "properties": {} }
        }
    ])
}

fn build_new_document_model(
    title: &str,
    author: Option<&str>,
    template_type: &str,
    page_size: Option<&str>,
) -> DocumentModel {
    DocumentModel::new(create_document_root_from_template(
        title,
        author,
        template_type,
        page_size,
    ))
}

fn ensure_mcp_write_consent(
    allow_writes: bool,
    auto_approve: bool,
    approvals: &WriteApprovalBroker,
    audit_log: &AgentAuditLog,
    app: &AppHandle,
    tool: &str,
    summary: &str,
) -> Result<(), Value> {
    if !allow_writes {
        audit_log.record(
            "mcp",
            tool,
            "Read-only mode",
            "denied",
            None,
            Some("read-only".to_string()),
        );
        return Err(json!({
            "isError": true,
            "content": [{ "type": "text", "text": "Agent API is read-only. Enable writes in Settings > AI Assistant." }]
        }));
    }
    if !auto_approve {
        if let Err(reason) = approvals.request_approval(
            app,
            &format!("MCP {tool}"),
            summary,
            &[],
            Duration::from_secs(WRITE_APPROVAL_TIMEOUT_SECS),
        ) {
            audit_log.record("mcp", tool, summary, "denied", None, Some(reason.clone()));
            return Err(json!({
                "isError": true,
                "content": [{ "type": "text", "text": reason }]
            }));
        }
    }
    Ok(())
}

fn authorize_agent_path(app: &AppHandle, raw: &str) -> Result<std::path::PathBuf, String> {
    use tauri::Manager;
    let trimmed = raw.trim();
    if trimmed.is_empty() || trimmed.contains('\0') {
        return Err("Invalid empty or NUL-containing path".to_string());
    }
    if trimmed.starts_with(r"\\") || trimmed.starts_with("//") {
        return Err("UNC network paths are not permitted".to_string());
    }
    let state = app.state::<crate::state::AppState>();
    let policy = state
        .paths
        .lock()
        .map_err(|_| "PathPolicy lock poisoned".to_string())?;
    let p = std::path::Path::new(trimmed);
    let candidate = if p.is_absolute() {
        p.to_path_buf()
    } else {
        policy.projects_dir().join(p)
    };
    policy.assert_authorized(&candidate)
}

struct McpDispatchContext<'a> {
    allow_writes: bool,
    auto_approve: bool,
    latest_snapshot: &'a Arc<RwLock<Option<Value>>>,
    session: &'a Arc<Mutex<WorkspaceSession>>,
    approvals: &'a Arc<WriteApprovalBroker>,
    audit_log: &'a Arc<AgentAuditLog>,
    active_doc_path: &'a Arc<Mutex<Option<String>>>,
    app: &'a AppHandle,
}

fn dispatch_mcp_jsonrpc(req: &Value, ctx: &McpDispatchContext<'_>) -> Option<Value> {
    let McpDispatchContext {
        allow_writes,
        auto_approve,
        latest_snapshot,
        session,
        approvals,
        audit_log,
        active_doc_path,
        app,
    } = *ctx;
    let has_id = req.get("id").is_some();
    let id = req.get("id").cloned().unwrap_or(Value::Null);
    let method = req.get("method").and_then(|v| v.as_str()).unwrap_or("");
    let params = req.get("params").cloned().unwrap_or_else(|| json!({}));

    if !has_id && method.starts_with("notifications/") {
        return None;
    }

    let result = match method {
        "initialize" => Ok(json!({
            "protocolVersion": "2024-11-05",
            "capabilities": {
                "tools": {},
                "resources": {}
            },
            "serverInfo": {
                "name": "typesetok-desktop-agent-api",
                "version": env!("CARGO_PKG_VERSION")
            }
        })),
        "notifications/initialized" | "ping" => Ok(json!({})),
        "tools/list" => Ok(json!({ "tools": desktop_mcp_tools() })),
        "resources/list" => Ok(json!({
            "resources": [
                {
                    "uri": "tok://capabilities/ir",
                    "name": "TypesetOK AI Action IR Capabilities (v3.0.0)",
                    "mimeType": "application/json"
                },
                {
                    "uri": "tok://document/snapshot",
                    "name": "Active Document Snapshot",
                    "mimeType": "application/json"
                },
                {
                    "uri": "tok://document/preflight",
                    "name": "Active Document Preflight Report",
                    "mimeType": "application/json"
                }
            ]
        })),
        "resources/read" => {
            let uri = params.get("uri").and_then(|v| v.as_str()).unwrap_or("");
            match uri {
                "tok://capabilities/ir" => Ok(json!({
                    "contents": [{
                        "uri": uri,
                        "mimeType": "application/json",
                        "text": AI_CAPABILITIES_JSON
                    }]
                })),
                "tok://document/snapshot" => {
                    let snap = latest_snapshot
                        .read()
                        .ok()
                        .and_then(|g| g.clone())
                        .unwrap_or_else(|| json!({ "error": "No active snapshot available" }));
                    Ok(json!({
                        "contents": [{
                            "uri": uri,
                            "mimeType": "application/json",
                            "text": serde_json::to_string_pretty(&snap).unwrap_or_default()
                        }]
                    }))
                }
                "tok://document/preflight" => {
                    let text = match session.lock() {
                        Ok(res) => match res.document() {
                            Some(doc) => {
                                let pages: Vec<_> =
                                    res.last_pages().iter().map(|p| (**p).clone()).collect();
                                let report = evaluate_preflight(
                                    doc.root(),
                                    &pages,
                                    res.font_manager(),
                                    res.assets_package(),
                                    &PreflightRequest::default(),
                                );
                                serde_json::to_string_pretty(&report).unwrap_or_default()
                            }
                            None => json!({ "error": "No active document" }).to_string(),
                        },
                        Err(_) => json!({ "error": "Session lock poisoned" }).to_string(),
                    };
                    Ok(json!({
                        "contents": [{
                            "uri": uri,
                            "mimeType": "application/json",
                            "text": text
                        }]
                    }))
                }
                _ => Err((-32602, format!("Unknown resource URI: {uri}"))),
            }
        }
        "tools/call" => {
            let tool = params.get("name").and_then(|v| v.as_str()).unwrap_or("");
            let args = params
                .get("arguments")
                .cloned()
                .unwrap_or_else(|| json!({}));
            match tool {
                "tok_get_capabilities" => Ok(json!({
                    "content": [{ "type": "text", "text": AI_CAPABILITIES_JSON }]
                })),
                "tok_get_document_snapshot" => {
                    let snap = latest_snapshot
                        .read()
                        .ok()
                        .and_then(|g| g.clone())
                        .unwrap_or_else(|| json!({ "available": false }));
                    Ok(json!({
                        "content": [{ "type": "text", "text": serde_json::to_string_pretty(&snap).unwrap_or_default() }]
                    }))
                }
                "tok_validate_ir" => {
                    let plan_json = args.get("planJson").and_then(|v| v.as_str()).unwrap_or("");
                    let snap = latest_snapshot.read().ok().and_then(|g| g.clone());
                    match validate_ir_plan_with_snapshot(plan_json, snap.as_ref()) {
                        Ok(res) => Ok(json!({
                            "content": [{ "type": "text", "text": serde_json::to_string_pretty(&res).unwrap_or_default() }]
                        })),
                        Err(e) => Ok(json!({
                            "isError": true,
                            "content": [{ "type": "text", "text": e }]
                        })),
                    }
                }
                "tok_apply_ir" => {
                    if !allow_writes {
                        audit_log.record(
                            "mcp",
                            "tok_apply_ir",
                            "Read-only mode",
                            "denied",
                            None,
                            Some("read-only".to_string()),
                        );
                        Ok(json!({
                            "isError": true,
                            "content": [{ "type": "text", "text": "Agent API is read-only. Enable writes in Settings > AI Assistant." }]
                        }))
                    } else {
                        let plan_json = args.get("planJson").and_then(|v| v.as_str()).unwrap_or("");
                        let snap = latest_snapshot.read().ok().and_then(|g| g.clone());
                        match validate_ir_plan_with_snapshot(plan_json, snap.as_ref()) {
                            Ok(res) => {
                                let approval_result = if auto_approve {
                                    Ok(WriteApprovalDecision::Token)
                                } else {
                                    approvals.request_approval(
                                        app,
                                        "MCP tok_apply_ir",
                                        &res.summary,
                                        &res.accepted_actions,
                                        Duration::from_secs(WRITE_APPROVAL_TIMEOUT_SECS),
                                    )
                                };
                                if let Err(reason) = approval_result {
                                    audit_log.record(
                                        "mcp",
                                        "tok_apply_ir",
                                        &res.summary,
                                        "denied",
                                        None,
                                        Some(reason.clone()),
                                    );
                                    Ok(json!({
                                        "isError": true,
                                        "content": [{ "type": "text", "text": reason }]
                                    }))
                                } else {
                                    // Prefer direct synchronous Rust execution when WorkspaceSession has a document.
                                    let has_rust_doc = session
                                        .lock()
                                        .ok()
                                        .and_then(|s| s.document().map(|_| ()))
                                        .is_some();
                                    if has_rust_doc {
                                        let rust_res = session.lock().map(|mut sess| {
                                            let report = if let Some(doc_mut) = sess.document_mut()
                                            {
                                                apply_ir_to_document_root(
                                                    doc_mut.root_mut(),
                                                    &res.accepted_actions,
                                                )
                                            } else {
                                                tok_engine_service::ai_ir::IrApplyReport {
                                                    applied_count: 0,
                                                    failed: Vec::new(),
                                                    created_para_ids: Vec::new(),
                                                }
                                            };
                                            let ts_out = sess.retypeset_active(true).ok();
                                            let snap_val = sess
                                                .document()
                                                .map(|d| snapshot_document_root(d.root()));
                                            let doc_val = sess
                                                .document()
                                                .and_then(|d| serde_json::to_value(d.root()).ok());
                                            (report, ts_out, snap_val, doc_val)
                                        });
                                        if let Ok((report, ts_out, snap_val, doc_val)) = rust_res {
                                            if let Some(sv) = snap_val {
                                                if let Ok(mut guard) = latest_snapshot.write() {
                                                    *guard = Some(sv);
                                                }
                                            }
                                            if let Some(dv) = doc_val {
                                                let _ = app.emit(
                                                    "tok:event",
                                                    json!({
                                                        "type": "agent-ir-sync-from-rust",
                                                        "kind": "ir_apply",
                                                        "summary": res.summary,
                                                        "dirty": true,
                                                        "document": dv
                                                    }),
                                                );
                                            }
                                            let page_count =
                                                ts_out.as_ref().map(|o| o.pages.len()).unwrap_or(0);
                                            let preflight_status = ts_out
                                                .as_ref()
                                                .and_then(|o| o.preflight.as_ref())
                                                .map(|p| format!("{:?}", p.overall_status))
                                                .unwrap_or_else(|| "unknown".to_string());
                                            audit_log.record(
                                                "mcp",
                                                "tok_apply_ir",
                                                &res.summary,
                                                "applied_rust_sync",
                                                Some(report.applied_count),
                                                None,
                                            );
                                            return Some(json!({
                                                "jsonrpc": "2.0",
                                                "id": id,
                                                "result": {
                                                    "content": [{
                                                        "type": "text",
                                                        "text": serde_json::to_string_pretty(&json!({
                                                            "mode": "rust-sync",
                                                            "appliedCount": report.applied_count,
                                                            "createdParaIds": report.created_para_ids,
                                                            "failed": report.failed,
                                                            "pageCount": page_count,
                                                            "preflightStatus": preflight_status,
                                                            "rejected": res.rejected_actions,
                                                            "warnings": res.warnings
                                                        })).unwrap_or_default()
                                                    }]
                                                }
                                            }));
                                        }
                                    }
                                    emit_ir_apply_event(app, &res.summary, &res.accepted_actions);
                                    audit_log.record(
                                        "mcp",
                                        "tok_apply_ir",
                                        &res.summary,
                                        "dispatched",
                                        Some(res.accepted_actions.len()),
                                        None,
                                    );
                                    Ok(json!({
                                        "content": [{
                                            "type": "text",
                                            "text": serde_json::to_string_pretty(&json!({
                                                "mode": "ui-dispatch",
                                                "dispatched": res.accepted_actions.len(),
                                                "rejected": res.rejected_actions,
                                                "warnings": res.warnings
                                            })).unwrap_or_default()
                                        }]
                                    }))
                                }
                            }
                            Err(e) => Ok(json!({
                                "isError": true,
                                "content": [{ "type": "text", "text": e }]
                            })),
                        }
                    }
                }
                "tok_typeset_document" => match session.lock() {
                    Ok(res) => {
                        let pages = res.last_pages();
                        let summaries: Vec<Value> = pages
                            .iter()
                            .enumerate()
                            .map(|(i, p)| {
                                json!({
                                    "pageIndex": i,
                                    "gematria": p.page_number_gematria,
                                    "widthPt": p.dimensions.width,
                                    "heightPt": p.dimensions.height,
                                    "frameCount": p.frames.len()
                                })
                            })
                            .collect();
                        Ok(json!({
                            "content": [{ "type": "text", "text": serde_json::to_string_pretty(&json!({
                                "pageCount": pages.len(),
                                "pages": summaries
                            })).unwrap_or_default() }]
                        }))
                    }
                    Err(_) => Err((-32603, "WorkspaceSession lock poisoned".to_string())),
                },
                "tok_proofread_sacred" => match session.lock() {
                    Ok(res) => match res.document() {
                        Some(doc) => {
                            let issues = proofread_sacred_text(doc.root());
                            Ok(json!({
                                "content": [{ "type": "text", "text": serde_json::to_string_pretty(&issues).unwrap_or_default() }]
                            }))
                        }
                        None => Ok(json!({
                            "isError": true,
                            "content": [{ "type": "text", "text": "No active document loaded in WorkspaceSession." }]
                        })),
                    },
                    Err(_) => Err((-32603, "WorkspaceSession lock poisoned".to_string())),
                },
                "tok_preflight" => match session.lock() {
                    Ok(res) => match res.document() {
                        Some(doc) => {
                            let pages: Vec<_> =
                                res.last_pages().iter().map(|p| (**p).clone()).collect();
                            let report = evaluate_preflight(
                                doc.root(),
                                &pages,
                                res.font_manager(),
                                res.assets_package(),
                                &PreflightRequest::default(),
                            );
                            Ok(json!({
                                "content": [{ "type": "text", "text": serde_json::to_string_pretty(&report).unwrap_or_default() }]
                            }))
                        }
                        None => Ok(json!({
                            "isError": true,
                            "content": [{ "type": "text", "text": "No active document loaded in WorkspaceSession." }]
                        })),
                    },
                    Err(_) => Err((-32603, "WorkspaceSession lock poisoned".to_string())),
                },
                "tok_generate_toc" => match session.lock() {
                    Ok(res) => match res.document() {
                        Some(doc) => {
                            let preview = generate_toc_preview(doc.root(), &TocConfig::default());
                            Ok(json!({
                                "content": [{ "type": "text", "text": serde_json::to_string_pretty(&preview).unwrap_or_default() }]
                            }))
                        }
                        None => Ok(json!({
                            "isError": true,
                            "content": [{ "type": "text", "text": "No active document loaded in WorkspaceSession." }]
                        })),
                    },
                    Err(_) => Err((-32603, "WorkspaceSession lock poisoned".to_string())),
                },
                "tok_generate_indexes" => match session.lock() {
                    Ok(res) => match res.document() {
                        Some(doc) => {
                            let report = generate_indexes_report(
                                doc.root(),
                                &IndexAppendixConfig::default(),
                            );
                            Ok(json!({
                                "content": [{ "type": "text", "text": serde_json::to_string_pretty(&report).unwrap_or_default() }]
                            }))
                        }
                        None => Ok(json!({
                            "isError": true,
                            "content": [{ "type": "text", "text": "No active document loaded in WorkspaceSession." }]
                        })),
                    },
                    Err(_) => Err((-32603, "WorkspaceSession lock poisoned".to_string())),
                },
                "tok_vocalize_text" => {
                    let text = args
                        .get("text")
                        .and_then(|v| v.as_str())
                        .unwrap_or("")
                        .trim();
                    if text.is_empty() {
                        Ok(json!({
                            "isError": true,
                            "content": [{ "type": "text", "text": "Missing required string argument 'text'" }]
                        }))
                    } else {
                        let out = vocalize_text(text, &NikudOptions::default());
                        Ok(json!({
                            "content": [{ "type": "text", "text": serde_json::to_string_pretty(&out).unwrap_or_default() }]
                        }))
                    }
                }
                "tok_translate_text" => {
                    let text = args
                        .get("text")
                        .and_then(|v| v.as_str())
                        .unwrap_or("")
                        .trim();
                    let dir = args
                        .get("direction")
                        .and_then(|v| v.as_str())
                        .unwrap_or("he_to_en");
                    if text.is_empty() {
                        Ok(json!({
                            "isError": true,
                            "content": [{ "type": "text", "text": "Missing required string argument 'text'" }]
                        }))
                    } else {
                        let lang_pair = match dir {
                            "he_to_en" => Ok((TranslationLanguage::He, TranslationLanguage::En)),
                            "en_to_he" => Ok((TranslationLanguage::En, TranslationLanguage::He)),
                            other => Err(format!("Unsupported translation direction '{other}'. Supported: he_to_en, en_to_he.")),
                        };
                        match lang_pair {
                            Ok((src, dst)) => {
                                let opts = TranslateOptions {
                                    source_lang: src,
                                    target_lang: dst,
                                    ..Default::default()
                                };
                                let snapshot = {
                                    use tauri::Manager;
                                    app.state::<crate::state::AppState>()
                                        .settings
                                        .lock()
                                        .map(|g| g.snapshot())
                                        .unwrap_or_default()
                                };
                                match tauri::async_runtime::block_on(
                                    crate::translator::translate_single(&snapshot, text, &opts),
                                ) {
                                    Ok((translated, words_translated, _)) => Ok(json!({
                                        "content": [{
                                            "type": "text",
                                            "text": serde_json::to_string_pretty(&json!({
                                                "text": translated,
                                                "wordsTranslated": words_translated
                                            })).unwrap_or_default()
                                        }]
                                    })),
                                    Err(msg) => Ok(json!({
                                        "isError": true,
                                        "content": [{ "type": "text", "text": msg }]
                                    })),
                                }
                            }
                            Err(msg) => Ok(json!({
                                "isError": true,
                                "content": [{ "type": "text", "text": msg }]
                            })),
                        }
                    }
                }
                "tok_create_document" => {
                    let title = args
                        .get("title")
                        .and_then(|v| v.as_str())
                        .unwrap_or("מסמך חדש");
                    let author = args.get("author").and_then(|v| v.as_str());
                    let tpl = args
                        .get("templateType")
                        .and_then(|v| v.as_str())
                        .unwrap_or("gemara");
                    let page_size = args.get("pageSize").and_then(|v| v.as_str());
                    if let Err(err_res) = ensure_mcp_write_consent(
                        allow_writes,
                        auto_approve,
                        approvals,
                        audit_log,
                        app,
                        "tok_create_document",
                        &format!("Create document '{title}' ({tpl})"),
                    ) {
                        Ok(err_res)
                    } else {
                        let model = build_new_document_model(title, author, tpl, page_size);
                        let snap = snapshot_document_root(model.root());
                        let doc_val = serde_json::to_value(model.root()).ok();
                        match session.lock() {
                            Ok(mut sess) => {
                                sess.set_document(model);
                                let page_count = sess
                                    .retypeset_active(true)
                                    .map(|o| o.pages.len())
                                    .unwrap_or(0);
                                if let Ok(mut guard) = latest_snapshot.write() {
                                    *guard = Some(snap.clone());
                                }
                                if let Ok(mut p) = active_doc_path.lock() {
                                    *p = None;
                                }
                                if let Some(dv) = doc_val {
                                    let _ = app.emit(
                                        "tok:event",
                                        json!({
                                            "type": "agent-ir-sync-from-rust",
                                            "kind": "create_document",
                                            "summary": format!("create_document: {title}"),
                                            "title": title,
                                            "filePath": "",
                                            "dirty": true,
                                            "document": dv
                                        }),
                                    );
                                }
                                audit_log.record(
                                    "mcp",
                                    "tok_create_document",
                                    title,
                                    "created",
                                    Some(1),
                                    None,
                                );
                                Ok(
                                    json!({ "content": [{ "type": "text", "text": serde_json::to_string_pretty(&json!({ "created": true, "title": title, "templateType": tpl, "pageCount": page_count, "snapshot": snap })).unwrap_or_default() }] }),
                                )
                            }
                            Err(_) => Err((-32603, "WorkspaceSession lock poisoned".to_string())),
                        }
                    }
                }
                "tok_open_document" => {
                    let raw_path = args.get("path").and_then(|v| v.as_str()).unwrap_or("");
                    match authorize_agent_path(app, raw_path) {
                        Ok(resolved) => match session.lock() {
                            Ok(mut sess) => match sess.open_package(&resolved, None) {
                                Ok(model) => {
                                    let doc_title = model.root().metadata.title.clone();
                                    let snap = snapshot_document_root(model.root());
                                    let doc_val = serde_json::to_value(model.root()).ok();
                                    let page_count = sess
                                        .retypeset_active(true)
                                        .map(|o| o.pages.len())
                                        .unwrap_or(0);
                                    if let Ok(mut guard) = latest_snapshot.write() {
                                        *guard = Some(snap.clone());
                                    }
                                    let resolved_str = resolved.to_string_lossy().into_owned();
                                    if let Ok(mut p) = active_doc_path.lock() {
                                        *p = Some(resolved_str.clone());
                                    }
                                    if let Some(dv) = doc_val {
                                        let _ = app.emit(
                                            "tok:event",
                                            json!({
                                                "type": "agent-ir-sync-from-rust",
                                                "kind": "open_document",
                                                "summary": format!("open_document: {doc_title}"),
                                                "title": doc_title,
                                                "filePath": resolved_str,
                                                "dirty": false,
                                                "document": dv
                                            }),
                                        );
                                    }
                                    audit_log.record(
                                        "mcp",
                                        "tok_open_document",
                                        raw_path,
                                        "opened",
                                        None,
                                        None,
                                    );
                                    Ok(
                                        json!({ "content": [{ "type": "text", "text": serde_json::to_string_pretty(&json!({ "opened": true, "path": resolved_str, "title": doc_title, "pageCount": page_count, "snapshot": snap })).unwrap_or_default() }] }),
                                    )
                                }
                                Err(e) => Ok(
                                    json!({ "isError": true, "content": [{ "type": "text", "text": e.to_string() }] }),
                                ),
                            },
                            Err(_) => Err((-32603, "WorkspaceSession lock poisoned".to_string())),
                        },
                        Err(e) => Ok(
                            json!({ "isError": true, "content": [{ "type": "text", "text": e }] }),
                        ),
                    }
                }
                "tok_save_document" => {
                    let raw_opt = args
                        .get("path")
                        .and_then(|v| v.as_str())
                        .map(|s| s.trim())
                        .filter(|s| !s.is_empty())
                        .map(str::to_string);
                    let fallback_path = active_doc_path.lock().ok().and_then(|g| g.clone());
                    let Some(raw_path) = raw_opt.or(fallback_path) else {
                        return Some(json!({
                            "jsonrpc": "2.0",
                            "id": id,
                            "result": {
                                "isError": true,
                                "content": [{ "type": "text", "text": "Missing required argument 'path' (no active file path known)." }]
                            }
                        }));
                    };
                    if let Err(err_res) = ensure_mcp_write_consent(
                        allow_writes,
                        auto_approve,
                        approvals,
                        audit_log,
                        app,
                        "tok_save_document",
                        &format!("Save document to '{raw_path}'"),
                    ) {
                        Ok(err_res)
                    } else {
                        match authorize_agent_path(app, &raw_path) {
                            Ok(resolved) => match session.lock() {
                                Ok(sess) => match sess.save_active_package(&resolved, None) {
                                    Ok(()) => {
                                        let resolved_str = resolved.to_string_lossy().into_owned();
                                        if let Ok(mut p) = active_doc_path.lock() {
                                            *p = Some(resolved_str.clone());
                                        }
                                        let _ = app.emit(
                                            "tok:event",
                                            json!({
                                                "type": "agent-doc-saved",
                                                "filePath": resolved_str
                                            }),
                                        );
                                        audit_log.record(
                                            "mcp",
                                            "tok_save_document",
                                            &raw_path,
                                            "saved",
                                            None,
                                            None,
                                        );
                                        Ok(
                                            json!({ "content": [{ "type": "text", "text": serde_json::to_string_pretty(&json!({ "saved": true, "path": resolved_str })).unwrap_or_default() }] }),
                                        )
                                    }
                                    Err(e) => Ok(
                                        json!({ "isError": true, "content": [{ "type": "text", "text": e.to_string() }] }),
                                    ),
                                },
                                Err(_) => {
                                    Err((-32603, "WorkspaceSession lock poisoned".to_string()))
                                }
                            },
                            Err(e) => Ok(
                                json!({ "isError": true, "content": [{ "type": "text", "text": e }] }),
                            ),
                        }
                    }
                }
                "tok_close_document" => {
                    let save_path = args
                        .get("savePath")
                        .and_then(|v| v.as_str())
                        .filter(|s| !s.trim().is_empty());
                    let summary = if let Some(sp) = save_path {
                        format!("Save to '{sp}' and close active document")
                    } else {
                        "Close active document".to_string()
                    };
                    if let Err(err_res) = ensure_mcp_write_consent(
                        allow_writes,
                        auto_approve,
                        approvals,
                        audit_log,
                        app,
                        "tok_close_document",
                        &summary,
                    ) {
                        Ok(err_res)
                    } else {
                        if let Some(sp) = save_path {
                            let resolved = match authorize_agent_path(app, sp) {
                                Ok(p) => p,
                                Err(e) => {
                                    audit_log.record(
                                        "mcp",
                                        "tok_close_document",
                                        sp,
                                        "failed",
                                        None,
                                        Some(e.clone()),
                                    );
                                    return Some(
                                        json!({ "jsonrpc": "2.0", "id": id, "result": { "isError": true, "content": [{ "type": "text", "text": e }] } }),
                                    );
                                }
                            };
                            match session.lock() {
                                Ok(sess) => {
                                    if let Err(e) = sess.save_active_package(&resolved, None) {
                                        let msg = e.to_string();
                                        audit_log.record(
                                            "mcp",
                                            "tok_close_document",
                                            sp,
                                            "failed",
                                            None,
                                            Some(msg.clone()),
                                        );
                                        return Some(
                                            json!({ "jsonrpc": "2.0", "id": id, "result": { "isError": true, "content": [{ "type": "text", "text": msg }] } }),
                                        );
                                    }
                                }
                                Err(_) => {
                                    return Some(json!({
                                        "jsonrpc": "2.0",
                                        "id": id,
                                        "error": { "code": -32603, "message": "WorkspaceSession lock poisoned" }
                                    }));
                                }
                            }
                        }
                        match session.lock() {
                            Ok(mut sess) => sess.clear_document(),
                            Err(_) => {
                                return Some(json!({
                                    "jsonrpc": "2.0",
                                    "id": id,
                                    "error": { "code": -32603, "message": "WorkspaceSession lock poisoned" }
                                }))
                            }
                        }
                        if let Ok(mut guard) = latest_snapshot.write() {
                            *guard = None;
                        }
                        if let Ok(mut p) = active_doc_path.lock() {
                            *p = None;
                        }
                        let _ = app.emit("tok:event", json!({ "type": "agent-doc-closed" }));
                        audit_log.record(
                            "mcp",
                            "tok_close_document",
                            "Closed active document",
                            "closed",
                            None,
                            None,
                        );
                        Ok(
                            json!({ "content": [{ "type": "text", "text": serde_json::to_string_pretty(&json!({ "closed": true })).unwrap_or_default() }] }),
                        )
                    }
                }
                "tok_list_documents" => {
                    use tauri::Manager;
                    let state = app.state::<crate::state::AppState>();
                    let dir = state.paths.lock().map(|p| p.projects_dir().to_path_buf());
                    match dir {
                        Ok(d) => {
                            let mut files: Vec<(String, String)> = Vec::new();
                            if let Ok(rd) = std::fs::read_dir(&d) {
                                for entry in rd.flatten() {
                                    let path = entry.path();
                                    if path
                                        .extension()
                                        .and_then(|e| e.to_str())
                                        .is_some_and(|e| e.eq_ignore_ascii_case("tok"))
                                    {
                                        files.push((
                                            entry.file_name().to_string_lossy().into_owned(),
                                            path.to_string_lossy().into_owned(),
                                        ));
                                    }
                                }
                            }
                            files.sort_by(|a, b| a.0.cmp(&b.0));
                            let docs: Vec<Value> = files
                                .into_iter()
                                .map(|(name, path)| json!({ "name": name, "path": path }))
                                .collect();
                            Ok(
                                json!({ "content": [{ "type": "text", "text": serde_json::to_string_pretty(&json!({ "directory": d.to_string_lossy(), "documents": docs })).unwrap_or_default() }] }),
                            )
                        }
                        Err(_) => Err((-32603, "PathPolicy lock poisoned".to_string())),
                    }
                }
                "tok_import_docx" => {
                    let raw_path = args.get("inputPath").and_then(|v| v.as_str()).unwrap_or("");
                    if let Err(err_res) = ensure_mcp_write_consent(
                        allow_writes,
                        auto_approve,
                        approvals,
                        audit_log,
                        app,
                        "tok_import_docx",
                        &format!("Import DOCX '{raw_path}'"),
                    ) {
                        Ok(err_res)
                    } else {
                        match authorize_agent_path(app, raw_path) {
                            Ok(resolved) => {
                                match import_docx_file(&resolved, &DocxImportOptions::default()) {
                                    Ok(out) => {
                                        let model = DocumentModel::new(out.document);
                                        let doc_title = model.root().metadata.title.clone();
                                        let snap = snapshot_document_root(model.root());
                                        let doc_val = serde_json::to_value(model.root()).ok();
                                        let inline_pkg = if out.assets.is_empty() {
                                            None
                                        } else {
                                            let mut pkg = tok_storage::package::TokPackage::new();
                                            for (asset_path, bytes) in out.assets {
                                                pkg.add_asset(asset_path, bytes);
                                            }
                                            Some(pkg)
                                        };
                                        let page_count = match session.lock() {
                                            Ok(mut sess) => {
                                                sess.set_document(model);
                                                sess.sync_fonts_and_assets(None, None, inline_pkg);
                                                sess.retypeset_active(true)
                                                    .map(|o| o.pages.len())
                                                    .unwrap_or(0)
                                            }
                                            Err(_) => {
                                                return Some(json!({
                                                    "jsonrpc": "2.0",
                                                    "id": id,
                                                    "error": { "code": -32603, "message": "WorkspaceSession lock poisoned" }
                                                }));
                                            }
                                        };
                                        if let Ok(mut guard) = latest_snapshot.write() {
                                            *guard = Some(snap.clone());
                                        }
                                        if let Ok(mut p) = active_doc_path.lock() {
                                            *p = None;
                                        }
                                        if let Some(dv) = doc_val {
                                            let _ = app.emit(
                                                "tok:event",
                                                json!({
                                                    "type": "agent-ir-sync-from-rust",
                                                    "kind": "import_docx",
                                                    "summary": format!("import_docx: {doc_title}"),
                                                    "title": doc_title,
                                                    "filePath": "",
                                                    "dirty": true,
                                                    "document": dv
                                                }),
                                            );
                                        }
                                        audit_log.record(
                                            "mcp",
                                            "tok_import_docx",
                                            raw_path,
                                            "imported",
                                            Some(1),
                                            None,
                                        );
                                        Ok(
                                            json!({ "content": [{ "type": "text", "text": serde_json::to_string_pretty(&json!({ "imported": true, "title": doc_title, "pageCount": page_count, "report": out.report })).unwrap_or_default() }] }),
                                        )
                                    }
                                    Err(e) => {
                                        let msg = e.to_string();
                                        audit_log.record(
                                            "mcp",
                                            "tok_import_docx",
                                            raw_path,
                                            "failed",
                                            None,
                                            Some(msg.clone()),
                                        );
                                        Ok(
                                            json!({ "isError": true, "content": [{ "type": "text", "text": msg }] }),
                                        )
                                    }
                                }
                            }
                            Err(e) => Ok(
                                json!({ "isError": true, "content": [{ "type": "text", "text": e }] }),
                            ),
                        }
                    }
                }
                "tok_export_pdf" => {
                    let raw_out = args
                        .get("outputPath")
                        .and_then(|v| v.as_str())
                        .unwrap_or("");
                    let fmt = args.get("format").and_then(|v| v.as_str());
                    if let Err(err_res) = ensure_mcp_write_consent(
                        allow_writes,
                        auto_approve,
                        approvals,
                        audit_log,
                        app,
                        "tok_export_pdf",
                        &format!("Export PDF to '{raw_out}'"),
                    ) {
                        Ok(err_res)
                    } else {
                        match authorize_agent_path(app, raw_out) {
                            Ok(resolved) => {
                                let req =
                                    PdfRenderRequest::from_ui_options(fmt, None, None, None, None);
                                match session.lock() {
                                    Ok(mut sess) => match sess.render_active_pdf(&req) {
                                        Ok(bytes) => match write_atomic(&resolved, &bytes) {
                                            Ok(()) => {
                                                audit_log.record(
                                                    "mcp",
                                                    "tok_export_pdf",
                                                    raw_out,
                                                    "exported",
                                                    None,
                                                    None,
                                                );
                                                Ok(
                                                    json!({ "content": [{ "type": "text", "text": serde_json::to_string_pretty(&json!({ "exported": true, "outputPath": resolved.to_string_lossy(), "bytes": bytes.len() })).unwrap_or_default() }] }),
                                                )
                                            }
                                            Err(e) => Ok(
                                                json!({ "isError": true, "content": [{ "type": "text", "text": e.to_string() }] }),
                                            ),
                                        },
                                        Err(e) => Ok(
                                            json!({ "isError": true, "content": [{ "type": "text", "text": e.to_string() }] }),
                                        ),
                                    },
                                    Err(_) => {
                                        Err((-32603, "WorkspaceSession lock poisoned".to_string()))
                                    }
                                }
                            }
                            Err(e) => Ok(
                                json!({ "isError": true, "content": [{ "type": "text", "text": e }] }),
                            ),
                        }
                    }
                }
                "tok_export_html" => {
                    let out_opt = args
                        .get("outputPath")
                        .and_then(|v| v.as_str())
                        .filter(|s| !s.trim().is_empty());
                    if let Some(raw_out) = out_opt {
                        if let Err(err_res) = ensure_mcp_write_consent(
                            allow_writes,
                            auto_approve,
                            approvals,
                            audit_log,
                            app,
                            "tok_export_html",
                            &format!("Export HTML to '{raw_out}'"),
                        ) {
                            return Some(json!({ "jsonrpc": "2.0", "id": id, "result": err_res }));
                        }
                    }
                    match session.lock() {
                        Ok(mut sess) => match sess.render_active_html() {
                            Ok(html) => {
                                if let Some(raw_out) = out_opt {
                                    match authorize_agent_path(app, raw_out) {
                                        Ok(resolved) => {
                                            if let Err(e) = write_atomic(&resolved, html.as_bytes())
                                            {
                                                return Some(
                                                    json!({ "jsonrpc": "2.0", "id": id, "result": { "isError": true, "content": [{ "type": "text", "text": e.to_string() }] } }),
                                                );
                                            }
                                            audit_log.record(
                                                "mcp",
                                                "tok_export_html",
                                                raw_out,
                                                "exported",
                                                None,
                                                None,
                                            );
                                            Ok(
                                                json!({ "content": [{ "type": "text", "text": serde_json::to_string_pretty(&json!({ "exported": true, "outputPath": resolved.to_string_lossy(), "bytes": html.len() })).unwrap_or_default() }] }),
                                            )
                                        }
                                        Err(e) => Ok(
                                            json!({ "isError": true, "content": [{ "type": "text", "text": e }] }),
                                        ),
                                    }
                                } else {
                                    Ok(json!({ "content": [{ "type": "text", "text": html }] }))
                                }
                            }
                            Err(e) => Ok(
                                json!({ "isError": true, "content": [{ "type": "text", "text": e.to_string() }] }),
                            ),
                        },
                        Err(_) => Err((-32603, "WorkspaceSession lock poisoned".to_string())),
                    }
                }
                "tok_render_page_preview" => {
                    let page_idx =
                        args.get("pageIndex").and_then(|v| v.as_u64()).unwrap_or(0) as usize;
                    let fmt = args
                        .get("format")
                        .and_then(|v| v.as_str())
                        .unwrap_or("png")
                        .to_ascii_lowercase();
                    let scale = args.get("scale").and_then(|v| v.as_f64()).map(|s| s as f32);
                    let out_opt = args
                        .get("outputPath")
                        .and_then(|v| v.as_str())
                        .filter(|s| !s.trim().is_empty());
                    match session.lock() {
                        Ok(sess) => {
                            let pages = sess.last_pages();
                            if let Some(page) = pages.get(page_idx) {
                                if fmt == "svg" {
                                    let svg = render_page_svg_preview(page, page_idx);
                                    if let Some(raw_out) = out_opt {
                                        match authorize_agent_path(app, raw_out) {
                                            Ok(resolved) => {
                                                if let Err(e) =
                                                    write_atomic(&resolved, svg.as_bytes())
                                                {
                                                    return Some(
                                                        json!({ "jsonrpc": "2.0", "id": id, "result": { "isError": true, "content": [{ "type": "text", "text": e.to_string() }] } }),
                                                    );
                                                }
                                                return Some(
                                                    json!({ "jsonrpc": "2.0", "id": id, "result": { "content": [{ "type": "text", "text": serde_json::to_string_pretty(&json!({ "pageIndex": page_idx, "format": "svg", "outputPath": resolved.to_string_lossy(), "bytes": svg.len() })).unwrap_or_default() }] } }),
                                                );
                                            }
                                            Err(e) => {
                                                return Some(
                                                    json!({ "jsonrpc": "2.0", "id": id, "result": { "isError": true, "content": [{ "type": "text", "text": e }] } }),
                                                );
                                            }
                                        }
                                    }
                                    Ok(
                                        json!({ "content": [{ "type": "text", "text": serde_json::to_string_pretty(&json!({ "pageIndex": page_idx, "pageCount": pages.len(), "format": "svg", "svg": svg })).unwrap_or_default() }] }),
                                    )
                                } else {
                                    match render_page_png_preview(page, sess.font_manager(), scale)
                                    {
                                        Ok(png) => {
                                            if let Some(raw_out) = out_opt {
                                                match authorize_agent_path(app, raw_out) {
                                                    Ok(resolved) => {
                                                        if let Err(e) =
                                                            write_atomic(&resolved, &png.bytes)
                                                        {
                                                            return Some(
                                                                json!({ "jsonrpc": "2.0", "id": id, "result": { "isError": true, "content": [{ "type": "text", "text": e.to_string() }] } }),
                                                            );
                                                        }
                                                        return Some(
                                                            json!({ "jsonrpc": "2.0", "id": id, "result": { "content": [{ "type": "text", "text": serde_json::to_string_pretty(&json!({ "pageIndex": page_idx, "pageCount": pages.len(), "format": "png", "mimeType": "image/png", "widthPx": png.width_px, "heightPx": png.height_px, "bytes": png.bytes.len(), "outputPath": resolved.to_string_lossy() })).unwrap_or_default() }] } }),
                                                        );
                                                    }
                                                    Err(e) => {
                                                        return Some(
                                                            json!({ "jsonrpc": "2.0", "id": id, "result": { "isError": true, "content": [{ "type": "text", "text": e }] } }),
                                                        );
                                                    }
                                                }
                                            }
                                            let b64 = png.to_base64();
                                            Ok(json!({
                                                "content": [
                                                    { "type": "image", "data": b64, "mimeType": "image/png" },
                                                    { "type": "text", "text": serde_json::to_string_pretty(&json!({ "pageIndex": page_idx, "pageCount": pages.len(), "format": "png", "mimeType": "image/png", "widthPx": png.width_px, "heightPx": png.height_px, "bytes": png.bytes.len() })).unwrap_or_default() }
                                                ]
                                            }))
                                        }
                                        Err(e) => Ok(
                                            json!({ "isError": true, "content": [{ "type": "text", "text": e }] }),
                                        ),
                                    }
                                }
                            } else {
                                Ok(
                                    json!({ "isError": true, "content": [{ "type": "text", "text": format!("Page index {page_idx} out of range (pageCount={})", pages.len()) }] }),
                                )
                            }
                        }
                        Err(_) => Err((-32603, "WorkspaceSession lock poisoned".to_string())),
                    }
                }
                "tok_get_layout_diagnostics" => {
                    let target_page = args
                        .get("pageIndex")
                        .and_then(|v| v.as_u64())
                        .map(|n| n as usize);
                    match session.lock() {
                        Ok(sess) => {
                            let pages: Vec<_> =
                                sess.last_pages().iter().map(|p| (**p).clone()).collect();
                            let report = build_layout_diagnostics(
                                sess.document().map(|d| d.root()),
                                &pages,
                                sess.font_manager(),
                                target_page,
                            );
                            Ok(
                                json!({ "content": [{ "type": "text", "text": serde_json::to_string_pretty(&report).unwrap_or_default() }] }),
                            )
                        }
                        Err(_) => Err((-32603, "WorkspaceSession lock poisoned".to_string())),
                    }
                }
                "tok_list_installed_fonts" => match session.lock() {
                    Ok(sess) => {
                        let fonts = sess.font_manager().registered_families();
                        Ok(
                            json!({ "content": [{ "type": "text", "text": serde_json::to_string_pretty(&json!({ "count": fonts.len(), "fonts": fonts })).unwrap_or_default() }] }),
                        )
                    }
                    Err(_) => Err((-32603, "WorkspaceSession lock poisoned".to_string())),
                },
                "tok_get_audit_log" => {
                    let entries = audit_log.snapshot();
                    Ok(
                        json!({ "content": [{ "type": "text", "text": serde_json::to_string_pretty(&entries).unwrap_or_default() }] }),
                    )
                }
                _ => Err((-32601, format!("Unknown tool: {tool}"))),
            }
        }
        _ => Err((-32601, format!("Method not found: {method}"))),
    };

    Some(match result {
        Ok(res) => json!({ "jsonrpc": "2.0", "id": id, "result": res }),
        Err((code, msg)) => json!({
            "jsonrpc": "2.0",
            "id": id,
            "error": { "code": code, "message": msg }
        }),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn generates_64_hex_os_token_and_verifies_constant_time() {
        let t1 = generate_os_token().unwrap();
        let t2 = generate_os_token().unwrap();
        assert_eq!(t1.len(), 64);
        assert!(t1.chars().all(|c| c.is_ascii_hexdigit()));
        assert_ne!(t1, t2);
        assert!(constant_time_eq(t1.as_bytes(), t1.as_bytes()));
        assert!(!constant_time_eq(t1.as_bytes(), t2.as_bytes()));
        assert!(!constant_time_eq(b"abc", b"abcd"));
    }

    #[test]
    fn guards_host_and_origin_headers_against_rebinding_and_csrf() {
        assert!(is_allowed_host_header("127.0.0.1:18495"));
        assert!(is_allowed_host_header("localhost:18495"));
        assert!(is_allowed_host_header("[::1]:18495"));
        assert!(!is_allowed_host_header("evil.example:18495"));
        assert!(!is_allowed_host_header(""));

        assert!(is_allowed_origin_header(None));
        assert!(is_allowed_origin_header(Some("http://127.0.0.1:18495")));
        assert!(is_allowed_origin_header(Some("http://localhost:5173")));
        assert!(is_allowed_origin_header(Some("tauri://localhost")));
        assert!(is_allowed_origin_header(Some("https://tauri.localhost")));
        assert!(!is_allowed_origin_header(Some("https://evil.example")));
        // Previously bypassed starts_with("http://127.0.0.1")!
        assert!(!is_allowed_origin_header(Some("http://127.0.0.1.evil.com")));
        assert!(!is_allowed_origin_header(Some(
            "http://localhost.evil.com:18495"
        )));
        assert!(!is_allowed_origin_header(Some("null")));
    }

    #[test]
    fn desktop_mcp_exposes_all_23_tools() {
        let tools = desktop_mcp_tools();
        let arr = tools.as_array().unwrap();
        assert_eq!(arr.len(), 23);
        let names: Vec<&str> = arr.iter().filter_map(|t| t["name"].as_str()).collect();
        for expected in [
            "tok_proofread_sacred",
            "tok_preflight",
            "tok_vocalize_text",
            "tok_translate_text",
            "tok_generate_toc",
            "tok_generate_indexes",
            "tok_create_document",
            "tok_open_document",
            "tok_save_document",
            "tok_close_document",
            "tok_list_documents",
            "tok_import_docx",
            "tok_export_pdf",
            "tok_export_html",
            "tok_render_page_preview",
            "tok_get_layout_diagnostics",
            "tok_list_installed_fonts",
            "tok_get_audit_log",
        ] {
            assert!(names.contains(&expected), "missing MCP tool {expected}");
        }
    }

    #[test]
    fn write_approval_broker_approves_denies_and_expires() {
        let broker = WriteApprovalBroker::default();
        assert!(!broker.resolve("nonexistent", true));

        let (id_ok, rx_ok) = broker.register();
        assert!(broker.resolve(&id_ok, true));
        assert_eq!(
            rx_ok.recv_timeout(Duration::from_millis(200)).unwrap(),
            WriteApprovalDecision::Once
        );
        assert!(!broker.resolve(&id_ok, false));
        assert_eq!(broker.session_grant(), None);

        let (id_session, rx_session) = broker.register();
        assert!(broker.resolve_decision(&id_session, WriteApprovalDecision::Session));
        assert_eq!(
            rx_session.recv_timeout(Duration::from_millis(200)).unwrap(),
            WriteApprovalDecision::Session
        );
        assert_eq!(broker.session_grant(), Some(true));
        broker.revoke_session_grant();
        assert_eq!(broker.session_grant(), None);

        let (id_deny, rx_deny) = broker.register();
        assert!(broker.resolve(&id_deny, false));
        assert_eq!(
            rx_deny.recv_timeout(Duration::from_millis(200)).unwrap(),
            WriteApprovalDecision::Deny
        );
        assert_eq!(broker.session_grant(), Some(false));
        broker.revoke_session_grant();

        let (id_timeout, rx_timeout) = broker.register();
        assert!(rx_timeout.recv_timeout(Duration::from_millis(30)).is_err());
        broker.cancel(&id_timeout);
        assert!(!broker.resolve(&id_timeout, true));
    }
}
