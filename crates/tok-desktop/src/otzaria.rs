use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use std::process::Command;
use std::time::Duration;
use tauri::AppHandle;
use tauri_plugin_opener::OpenerExt;

pub const DEFAULT_OTZARIA_BRIDGE_URL: &str = "http://127.0.0.1:18492";

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum OtzariaInstallStatus {
    Available,
    InstalledProtocolMissing,
    ProtocolBroken,
    NotInstalled,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OtzariaStatusReport {
    pub status: OtzariaInstallStatus,
    pub can_launch_deep_link: bool,
    pub protocol_registered: bool,
    pub protocol_command: Option<String>,
    pub executable_path: Option<String>,
    pub install_kind: Option<String>,
    pub version: Option<String>,
    pub bridge_url: Option<String>,
    pub bridge_reachable: bool,
    pub diagnostics: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OtzariaResolvedMatch {
    pub book_id: Option<i64>,
    pub book_title: String,
    pub source_type: String,
    pub index: Option<i64>,
    pub pdf_page: Option<i64>,
    pub is_pdf: bool,
    pub canonical_deep_link: String,
    pub matched_ref: String,
    #[serde(default)]
    pub confidence: Option<f64>,
    #[serde(default)]
    pub snippet: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OtzariaResolveResponse {
    pub bridge_available: bool,
    pub matches: Vec<OtzariaResolvedMatch>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ValidatedOtzariaUri {
    pub uri: String,
    pub route: String,
}

/// Validates an `otzaria://` or `zayit://` deep link before launching.
pub fn validate_otzaria_uri(raw: &str) -> Result<ValidatedOtzariaUri, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err("Empty deep-link URI".to_string());
    }
    if trimmed.chars().any(|c| c.is_control()) {
        return Err("Deep-link URI contains control characters".to_string());
    }
    let lower = trimmed.to_ascii_lowercase();
    if lower.starts_with("zayit://") {
        let rest = &trimmed["zayit://".len()..];
        let rest_lower = &lower["zayit://".len()..];
        let allowed_zayit = rest_lower.starts_with("book/")
            || rest_lower.starts_with("search");
        if !allowed_zayit {
            return Err(format!("Unsupported Zayit deep-link route: {}", rest));
        }
        return Ok(ValidatedOtzariaUri {
            uri: trimmed.to_string(),
            route: format!("zayit:{rest}"),
        });
    }
    if !lower.starts_with("otzaria://") {
        return Err("Unsupported URI scheme: expected otzaria:// or zayit://".to_string());
    }
    let rest = &trimmed["otzaria://".len()..];
    let rest_lower = &lower["otzaria://".len()..];
    let allowed_route = rest_lower.starts_with("open/book/")
        || rest_lower.starts_with("open/pdf/")
        || rest_lower.starts_with("open/detection")
        || rest_lower.starts_with("open/search");
    if !allowed_route {
        return Err(format!("Unsupported Otzaria deep-link route: {}", rest));
    }
    Ok(ValidatedOtzariaUri {
        uri: trimmed.to_string(),
        route: rest.to_string(),
    })
}

/// Checks whether the `zayit://` protocol handler is registered in the Windows registry.
#[cfg(windows)]
pub fn is_zayit_protocol_registered() -> bool {
    use winreg::enums::{HKEY_CLASSES_ROOT, HKEY_CURRENT_USER, HKEY_LOCAL_MACHINE};
    use winreg::RegKey;
    let candidates = [
        (
            HKEY_CURRENT_USER,
            "Software\\Classes\\zayit\\shell\\open\\command",
        ),
        (
            HKEY_LOCAL_MACHINE,
            "Software\\Classes\\zayit\\shell\\open\\command",
        ),
        (HKEY_CLASSES_ROOT, "zayit\\shell\\open\\command"),
    ];
    candidates
        .iter()
        .any(|(root, sub)| RegKey::predef(*root).open_subkey(sub).is_ok())
}

#[cfg(not(windows))]
pub fn is_zayit_protocol_registered() -> bool {
    false
}

/// Extracts the executable path from a Windows `shell\open\command` registry value.
pub fn extract_executable_from_command(command: &str) -> Option<String> {
    let trimmed = command.trim();
    if trimmed.is_empty() {
        return None;
    }
    if let Some(after_quote) = trimmed.strip_prefix('"') {
        if let Some(end_quote) = after_quote.find('"') {
            let exe = after_quote[..end_quote].trim();
            if !exe.is_empty() {
                return Some(exe.to_string());
            }
        }
    }
    let first_token = trimmed.split_whitespace().next()?;
    if first_token.is_empty() {
        None
    } else {
        Some(first_token.to_string())
    }
}

fn is_otzaria_exe_candidate(path: &Path) -> bool {
    path.is_file()
        && path.file_name().and_then(|n| n.to_str()).is_some_and(|n| {
            let lower = n.to_ascii_lowercase();
            lower.ends_with(".exe") && (lower.contains("otzaria") || lower == "app.exe")
        })
}

fn find_exe_in_dir(dir: &Path) -> Option<PathBuf> {
    if !dir.is_dir() {
        return None;
    }
    let direct_names = ["otzaria.exe", "Otzaria.exe"];
    for name in direct_names {
        let candidate = dir.join(name);
        if candidate.is_file() {
            return Some(candidate);
        }
    }
    if let Ok(entries) = std::fs::read_dir(dir) {
        for entry in entries.flatten() {
            let p = entry.path();
            if is_otzaria_exe_candidate(&p) {
                return Some(p);
            }
        }
    }
    None
}

#[cfg(windows)]
fn detect_protocol_registration() -> (bool, Option<String>, Option<String>) {
    use winreg::enums::{HKEY_CLASSES_ROOT, HKEY_CURRENT_USER, HKEY_LOCAL_MACHINE};
    use winreg::RegKey;

    let candidates = [
        (
            HKEY_CURRENT_USER,
            "Software\\Classes\\otzaria\\shell\\open\\command",
        ),
        (
            HKEY_LOCAL_MACHINE,
            "Software\\Classes\\otzaria\\shell\\open\\command",
        ),
        (HKEY_CLASSES_ROOT, "otzaria\\shell\\open\\command"),
    ];

    for (root, subkey) in candidates {
        let hk = RegKey::predef(root);
        if let Ok(key) = hk.open_subkey(subkey) {
            if let Ok(cmd) = key.get_value::<String, _>("") {
                let trimmed = cmd.trim().to_string();
                if !trimmed.is_empty() {
                    let exe = extract_executable_from_command(&trimmed);
                    return (true, Some(trimmed), exe);
                }
            }
        }
    }
    (false, None, None)
}

#[cfg(not(windows))]
fn detect_protocol_registration() -> (bool, Option<String>, Option<String>) {
    (false, None, None)
}

#[cfg(windows)]
fn detect_uninstall_registry() -> (Option<PathBuf>, Option<String>) {
    use winreg::enums::{HKEY_CURRENT_USER, HKEY_LOCAL_MACHINE};
    use winreg::RegKey;

    let roots = [
        (
            HKEY_CURRENT_USER,
            "Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall",
        ),
        (
            HKEY_LOCAL_MACHINE,
            "Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall",
        ),
        (
            HKEY_LOCAL_MACHINE,
            "SOFTWARE\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Uninstall",
        ),
    ];

    for (root, base_path) in roots {
        let hk = RegKey::predef(root);
        let Ok(uninstall) = hk.open_subkey(base_path) else {
            continue;
        };
        for name in uninstall.enum_keys().flatten() {
            let Ok(entry) = uninstall.open_subkey(&name) else {
                continue;
            };
            let display_name = entry
                .get_value::<String, _>("DisplayName")
                .unwrap_or_default();
            let lower = display_name.to_ascii_lowercase();
            if !lower.contains("otzaria") && !display_name.contains("אוצריא") {
                continue;
            }
            let version = entry
                .get_value::<String, _>("DisplayVersion")
                .ok()
                .map(|s| s.trim().to_string())
                .filter(|s| !s.is_empty());

            if let Ok(loc) = entry.get_value::<String, _>("InstallLocation") {
                let loc_path = PathBuf::from(loc.trim().trim_matches('"'));
                if let Some(exe) = find_exe_in_dir(&loc_path) {
                    return (Some(exe), version);
                }
            }
            if let Ok(icon) = entry.get_value::<String, _>("DisplayIcon") {
                if let Some(exe_str) = extract_executable_from_command(&icon) {
                    let p = PathBuf::from(exe_str);
                    if p.is_file() {
                        return (Some(p), version);
                    }
                }
            }
        }
    }
    (None, None)
}

#[cfg(not(windows))]
fn detect_uninstall_registry() -> (Option<PathBuf>, Option<String>) {
    (None, None)
}

fn detect_standard_directories() -> Option<(PathBuf, &'static str)> {
    let mut dirs: Vec<(PathBuf, &'static str)> = Vec::new();
    if let Ok(local_app_data) = std::env::var("LOCALAPPDATA") {
        let base = PathBuf::from(&local_app_data);
        dirs.push((base.join("Programs").join("Otzaria"), "standard"));
        dirs.push((base.join("Programs").join("otzaria"), "standard"));
        dirs.push((base.join("Otzaria"), "standard"));
        let win_apps = base.join("Microsoft").join("WindowsApps");
        if win_apps.is_dir() {
            dirs.push((win_apps, "msix"));
        }
    }
    if let Ok(program_files) = std::env::var("ProgramFiles") {
        dirs.push((PathBuf::from(&program_files).join("Otzaria"), "standard"));
    }
    if let Ok(program_files_x86) = std::env::var("ProgramFiles(x86)") {
        dirs.push((
            PathBuf::from(&program_files_x86).join("Otzaria"),
            "standard",
        ));
    }

    for (dir, kind) in dirs {
        if let Some(exe) = find_exe_in_dir(&dir) {
            return Some((exe, kind));
        }
    }
    None
}

fn resolve_portable_candidate(configured: Option<&str>) -> Option<PathBuf> {
    let raw = configured?.trim();
    if raw.is_empty() {
        return None;
    }
    let p = PathBuf::from(raw);
    if p.is_file() {
        Some(p)
    } else if p.is_dir() {
        find_exe_in_dir(&p)
    } else {
        None
    }
}

/// Inspects the local system for an Otzaria installation, `otzaria://` protocol handler,
/// and optional portable executable. Cached for 30s per (portable_path, bridge_url).
pub fn detect_otzaria_status(
    portable_path: Option<&str>,
    bridge_url: Option<&str>,
) -> OtzariaStatusReport {
    use std::sync::{Mutex, OnceLock};
    use std::time::{Duration, Instant};

    struct CachedStatus {
        key: (String, String),
        at: Instant,
        report: OtzariaStatusReport,
    }
    static STATUS_CACHE: OnceLock<Mutex<Option<CachedStatus>>> = OnceLock::new();
    let cache_key = (
        portable_path.unwrap_or("").trim().to_string(),
        bridge_url.unwrap_or("").trim().to_string(),
    );
    let cache = STATUS_CACHE.get_or_init(|| Mutex::new(None));
    if let Ok(guard) = cache.lock() {
        if let Some(ref c) = *guard {
            if c.key == cache_key && c.at.elapsed() < Duration::from_secs(30) {
                return c.report.clone();
            }
        }
    }

    let report = detect_otzaria_status_uncached(portable_path, bridge_url);
    if let Ok(mut guard) = cache.lock() {
        *guard = Some(CachedStatus {
            key: cache_key,
            at: Instant::now(),
            report: report.clone(),
        });
    }
    report
}

fn detect_otzaria_status_uncached(
    portable_path: Option<&str>,
    bridge_url: Option<&str>,
) -> OtzariaStatusReport {
    let mut diagnostics = Vec::new();
    let (protocol_registered, protocol_command, protocol_exe) = detect_protocol_registration();
    let (uninstall_exe, uninstall_version) = detect_uninstall_registry();
    let portable_exe = resolve_portable_candidate(portable_path);

    let mut resolved_exe: Option<PathBuf> = None;
    let mut install_kind: Option<String> = None;
    let mut protocol_target_valid = false;

    if let Some(ref proto_exe_str) = protocol_exe {
        let p = PathBuf::from(proto_exe_str);
        if p.is_file() {
            protocol_target_valid = true;
            resolved_exe = Some(p);
            install_kind = Some(
                if proto_exe_str.to_ascii_lowercase().contains("windowsapps") {
                    "msix".to_string()
                } else {
                    "standard".to_string()
                },
            );
        } else {
            diagnostics.push(format!(
                "Protocol handler points to missing executable: {}",
                proto_exe_str
            ));
        }
    }

    if resolved_exe.is_none() {
        if let Some(exe) = uninstall_exe {
            resolved_exe = Some(exe);
            install_kind = Some("standard".to_string());
        } else if let Some((exe, kind)) = detect_standard_directories() {
            resolved_exe = Some(exe);
            install_kind = Some(kind.to_string());
        } else if let Some(exe) = portable_exe {
            resolved_exe = Some(exe);
            install_kind = Some("portable".to_string());
        }
    }

    let status = if protocol_registered {
        if protocol_target_valid || resolved_exe.is_some() {
            OtzariaInstallStatus::Available
        } else {
            diagnostics.push(
                "Stale otzaria:// protocol registration ignored because Otzaria is not installed"
                    .to_string(),
            );
            OtzariaInstallStatus::NotInstalled
        }
    } else if resolved_exe.is_some() {
        diagnostics.push(
            "Otzaria executable found, but otzaria:// protocol is not registered".to_string(),
        );
        OtzariaInstallStatus::InstalledProtocolMissing
    } else {
        diagnostics
            .push("No Otzaria installation or otzaria:// protocol handler found".to_string());
        OtzariaInstallStatus::NotInstalled
    };

    let can_launch_deep_link = matches!(
        status,
        OtzariaInstallStatus::Available | OtzariaInstallStatus::InstalledProtocolMissing
    );

    let effective_bridge = bridge_url
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or(DEFAULT_OTZARIA_BRIDGE_URL)
        .to_string();

    OtzariaStatusReport {
        status,
        can_launch_deep_link,
        protocol_registered,
        protocol_command,
        executable_path: resolved_exe.map(|p| p.to_string_lossy().to_string()),
        install_kind,
        version: uninstall_version,
        bridge_url: Some(effective_bridge),
        bridge_reachable: false,
        diagnostics,
    }
}

pub fn validate_bridge_url(raw: &str) -> Result<String, String> {
    let trimmed = raw.trim().trim_end_matches('/');
    if trimmed.is_empty() {
        return Ok(DEFAULT_OTZARIA_BRIDGE_URL.to_string());
    }
    let rest = trimmed
        .strip_prefix("http://")
        .ok_or_else(|| "Otzaria bridge URL must use http:// on loopback".to_string())?;
    if rest.contains('/') || rest.contains('?') || rest.contains('#') || rest.contains('@') {
        return Err("Otzaria bridge URL must not include path, query, or userinfo".to_string());
    }
    let (host, port_opt) = match rest.split_once(':') {
        Some((h, p)) => (h, Some(p)),
        None => (rest, None),
    };
    if !host.eq_ignore_ascii_case("127.0.0.1") && !host.eq_ignore_ascii_case("localhost") {
        return Err("Otzaria bridge URL must target localhost or 127.0.0.1".to_string());
    }
    if let Some(port) = port_opt {
        let parsed: u16 = port
            .parse()
            .map_err(|_| "Otzaria bridge URL has invalid port".to_string())?;
        if parsed == 0 {
            return Err("Otzaria bridge URL port must be non-zero".to_string());
        }
    }
    Ok(trimmed.to_string())
}

pub fn validate_portable_exe_path(raw: &str) -> Result<PathBuf, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err("Otzaria portable path is empty".to_string());
    }
    if trimmed.starts_with(r"\\") || trimmed.starts_with("//") {
        return Err("Otzaria portable path cannot be a UNC network path".to_string());
    }
    let path = PathBuf::from(trimmed);
    if !path.is_absolute() {
        return Err("Otzaria portable path must be absolute".to_string());
    }
    let canon =
        std::fs::canonicalize(&path).map_err(|e| format!("Invalid Otzaria portable path: {e}"))?;
    if !canon.is_file() {
        return Err("Otzaria portable path is not a file".to_string());
    }
    let file_name = canon
        .file_name()
        .and_then(|n| n.to_str())
        .map(|s| s.to_ascii_lowercase())
        .unwrap_or_default();
    let allowed_name = matches!(
        file_name.as_str(),
        "otzaria.exe" | "otzaria" | "otzaria-desktop.exe" | "otzaria_portable.exe"
    ) || (file_name.contains("otzaria") && file_name.ends_with(".exe"));
    if !allowed_name {
        return Err(
            "Otzaria portable executable filename must be an Otzaria binary (e.g. otzaria.exe)"
                .to_string(),
        );
    }
    #[cfg(windows)]
    {
        let is_exe = canon
            .extension()
            .and_then(|e| e.to_str())
            .is_some_and(|e| e.eq_ignore_ascii_case("exe"));
        if !is_exe {
            return Err("Otzaria portable executable must be a .exe file".to_string());
        }
    }
    Ok(canon)
}

pub async fn probe_bridge_async(base_url: &str) -> bool {
    let Ok(safe_base) = validate_bridge_url(base_url) else {
        return false;
    };
    let health_url = format!("{}/health", safe_base);
    let Ok(client) = reqwest::Client::builder()
        .redirect(reqwest::redirect::Policy::none())
        .timeout(Duration::from_millis(400))
        .build()
    else {
        return false;
    };
    client
        .get(&health_url)
        .send()
        .await
        .map(|r| r.status().is_success())
        .unwrap_or(false)
}

/// Launches an `otzaria://` or `zayit://` deep link using the OS protocol handler or portable executable fallback.
pub fn launch_otzaria_deep_link(
    app: &AppHandle,
    raw_uri: &str,
    portable_path: Option<&str>,
) -> Result<(), String> {
    let validated = validate_otzaria_uri(raw_uri)?;
    if validated.uri.to_ascii_lowercase().starts_with("zayit://") {
        return app
            .opener()
            .open_url(&validated.uri, None::<&str>)
            .map_err(|e| format!("Failed to open Zayit deep link: {}", e));
    }
    let report = detect_otzaria_status(portable_path, None);

    match report.status {
        OtzariaInstallStatus::Available => app
            .opener()
            .open_url(&validated.uri, None::<&str>)
            .map_err(|e| format!("Failed to open Otzaria deep link: {}", e)),
        OtzariaInstallStatus::InstalledProtocolMissing => {
            if let Some(exe) = report.executable_path {
                let safe_exe = validate_portable_exe_path(&exe)?;
                Command::new(&safe_exe)
                    .arg(&validated.uri)
                    .spawn()
                    .map(|_| ())
                    .map_err(|e| format!("Failed to launch Otzaria portable executable: {}", e))
            } else {
                Err("Otzaria protocol is not registered and executable path is missing".to_string())
            }
        }
        OtzariaInstallStatus::ProtocolBroken => Err(
            "Otzaria protocol handler is registered, but its target executable is missing"
                .to_string(),
        ),
        OtzariaInstallStatus::NotInstalled => {
            Err("Otzaria is not installed on this system".to_string())
        }
    }
}

/// Queries an optional local Otzaria Companion Plugin bridge (`POST /api/resolve-ref`)
/// that wraps `Otzaria.call('library.resolveRef', { ref })`.
pub async fn resolve_reference_via_bridge(
    reference_text: &str,
    bridge_url: Option<&str>,
) -> OtzariaResolveResponse {
    let trimmed = reference_text.trim();
    if trimmed.is_empty() {
        return OtzariaResolveResponse {
            bridge_available: false,
            matches: Vec::new(),
            error: Some("Empty reference".to_string()),
        };
    }

    let raw_base = bridge_url
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or(DEFAULT_OTZARIA_BRIDGE_URL);
    let base = match validate_bridge_url(raw_base) {
        Ok(b) => b,
        Err(e) => {
            return OtzariaResolveResponse {
                bridge_available: false,
                matches: Vec::new(),
                error: Some(e),
            };
        }
    };
    let endpoint = format!("{}/api/resolve-ref", base);

    let client = match reqwest::Client::builder()
        .redirect(reqwest::redirect::Policy::none())
        .timeout(Duration::from_millis(1200))
        .build()
    {
        Ok(c) => c,
        Err(e) => {
            return OtzariaResolveResponse {
                bridge_available: false,
                matches: Vec::new(),
                error: Some(e.to_string()),
            };
        }
    };

    let resp = match client
        .post(&endpoint)
        .json(&serde_json::json!({ "ref": trimmed }))
        .send()
        .await
    {
        Ok(r) => r,
        Err(e) => {
            return OtzariaResolveResponse {
                bridge_available: false,
                matches: Vec::new(),
                error: Some(format!("Otzaria bridge unavailable: {}", e)),
            };
        }
    };

    if !resp.status().is_success() {
        return OtzariaResolveResponse {
            bridge_available: true,
            matches: Vec::new(),
            error: Some(format!("Otzaria bridge returned HTTP {}", resp.status())),
        };
    }

    #[derive(Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct BridgePayload {
        #[serde(default)]
        matches: Vec<OtzariaResolvedMatch>,
        #[serde(default)]
        data: Vec<BridgeRawHit>,
    }

    #[derive(Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct BridgeRawHit {
        id: Option<i64>,
        title: Option<String>,
        book_title: Option<String>,
        source_type: Option<String>,
        index: Option<i64>,
        is_pdf: Option<bool>,
        #[serde(rename = "ref")]
        matched_ref: Option<String>,
        canonical_deep_link: Option<String>,
        confidence: Option<f64>,
        snippet: Option<String>,
    }

    match resp.json::<BridgePayload>().await {
        Ok(payload) => {
            let mut matches = payload.matches;
            for hit in payload.data {
                let is_pdf = hit.is_pdf.unwrap_or(false);
                let deep_link = if let Some(link) = hit.canonical_deep_link {
                    link
                } else if let Some(id) = hit.id {
                    if is_pdf {
                        let page = hit.index.unwrap_or(1).max(1);
                        format!("otzaria://open/pdf/{}?index={}", id, page)
                    } else if let Some(idx) = hit.index {
                        format!("otzaria://open/book/{}?index={}", id, idx)
                    } else {
                        format!("otzaria://open/book/{}", id)
                    }
                } else {
                    continue;
                };
                matches.push(OtzariaResolvedMatch {
                    book_id: hit.id,
                    book_title: hit
                        .book_title
                        .or(hit.title)
                        .unwrap_or_else(|| trimmed.to_string()),
                    source_type: hit
                        .source_type
                        .unwrap_or_else(|| if is_pdf { "pdf" } else { "text" }.to_string()),
                    index: if is_pdf { None } else { hit.index },
                    pdf_page: if is_pdf { hit.index } else { None },
                    is_pdf,
                    canonical_deep_link: deep_link,
                    matched_ref: hit.matched_ref.unwrap_or_else(|| trimmed.to_string()),
                    confidence: hit.confidence,
                    snippet: hit.snippet,
                });
            }
            OtzariaResolveResponse {
                bridge_available: true,
                matches,
                error: None,
            }
        }
        Err(e) => OtzariaResolveResponse {
            bridge_available: true,
            matches: Vec::new(),
            error: Some(format!("Invalid bridge response: {}", e)),
        },
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OtzariaBatchVerifyItem {
    pub raw_match: String,
    pub canonical_label: String,
    pub paragraph_id: String,
    pub status: String, // "verified" | "invalid" | "unresolved"
    pub reason: String,
    pub preview_snippet: Option<String>,
    pub deep_link: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OtzariaVerifyReport {
    pub total_citations: usize,
    pub verified_count: usize,
    pub invalid_count: usize,
    pub unresolved_count: usize,
    pub bridge_available: bool,
    pub items: Vec<OtzariaBatchVerifyItem>,
}

fn bavli_max_daf(tractate: &str) -> Option<u16> {
    match tractate {
        "ברכות" => Some(64),
        "שבת" => Some(157),
        "עירובין" => Some(105),
        "פסחים" => Some(121),
        "ראש השנה" => Some(35),
        "יומא" => Some(88),
        "סוכה" => Some(56),
        "ביצה" => Some(40),
        "תענית" => Some(31),
        "מגילה" => Some(32),
        "מועד קטן" => Some(29),
        "חגיגה" => Some(27),
        "יבמות" => Some(122),
        "כתובות" => Some(112),
        "נדרים" => Some(91),
        "נזיר" => Some(66),
        "סוטה" => Some(49),
        "גיטין" => Some(90),
        "קידושין" => Some(82),
        "בבא קמא" => Some(119),
        "בבא מציעא" => Some(119),
        "בבא בתרא" => Some(176),
        "סנהדרין" => Some(113),
        "מכות" => Some(24),
        "שבועות" => Some(49),
        "עבודה זרה" => Some(76),
        "הוריות" => Some(14),
        "זבחים" => Some(120),
        "מנחות" => Some(110),
        "חולין" => Some(142),
        "בכורות" => Some(61),
        "ערכין" => Some(34),
        "תמורה" => Some(34),
        "כריתות" => Some(28),
        "מעילה" => Some(22),
        "נדה" => Some(73),
        _ => None,
    }
}

fn shulchan_aruch_max_siman(section: &str) -> Option<u16> {
    match section {
        "אורח חיים" => Some(697),
        "יורה דעה" => Some(403),
        "אבן העזר" => Some(178),
        "חושן משפט" => Some(427),
        _ => None,
    }
}

fn url_encode_query(s: &str) -> String {
    let mut out = String::new();
    for b in s.as_bytes() {
        if b.is_ascii_alphanumeric() || matches!(*b, b'-' | b'_' | b'.' | b'~') {
            out.push(*b as char);
        } else if *b == b' ' {
            out.push_str("%20");
        } else {
            out.push_str(&format!("%{:02X}", b));
        }
    }
    out
}

/// Scans all paragraphs in `doc` for Torah citations, validates structural bounds,
/// and resolves them via the Otzaria local bridge when available.
pub async fn verify_document_citations(
    doc: &tok_core::model::DocumentRoot,
    bridge_url: Option<&str>,
) -> OtzariaVerifyReport {
    use tok_core::torah_index::{extract_torah_citations, format_citation_label, TorahCorpusKind};

    let mut items = Vec::new();
    let mut bridge_available = true;
    let mut verified_count = 0usize;
    let mut invalid_count = 0usize;
    let mut unresolved_count = 0usize;

    for sec in &doc.sections {
        for flow in &sec.flows {
            for para in &flow.paragraphs {
                if para.text.trim().is_empty() {
                    continue;
                }
                for cit in extract_torah_citations(&para.text) {
                    let canonical_label = format_citation_label(&cit);
                    let fallback_uri = format!(
                        "otzaria://open/detection?q={}",
                        url_encode_query(&cit.raw_match)
                    );

                    // Structural bounds validation
                    let mut structural_err: Option<String> = None;
                    match cit.kind {
                        TorahCorpusKind::TalmudBavli => {
                            if cit.chapter_or_daf < 2 {
                                structural_err = Some(format!(
                                    "דף {} אינו תקין בתלמוד בבלי (מתחיל מדף ב׳)",
                                    cit.chapter_or_daf
                                ));
                            } else if let Some(max_d) = bavli_max_daf(&cit.book_or_tractate) {
                                if cit.chapter_or_daf > max_d {
                                    structural_err = Some(format!(
                                        "במסכת {} קיימים עד דף {} בלבד (צוין דף {})",
                                        cit.book_or_tractate, max_d, cit.chapter_or_daf
                                    ));
                                }
                            }
                        }
                        TorahCorpusKind::ShulchanAruch => {
                            if let Some(max_s) = shulchan_aruch_max_siman(&cit.book_or_tractate) {
                                if cit.chapter_or_daf == 0 || cit.chapter_or_daf > max_s {
                                    structural_err = Some(format!(
                                        "בשולחן ערוך {} קיימים סימנים א׳–{} בלבד",
                                        cit.book_or_tractate, max_s
                                    ));
                                }
                            }
                        }
                        _ => {
                            if cit.chapter_or_daf == 0 {
                                structural_err = Some("מספר פרק אינו תקין".to_string());
                            }
                        }
                    }

                    if let Some(err_msg) = structural_err {
                        invalid_count += 1;
                        items.push(OtzariaBatchVerifyItem {
                            raw_match: cit.raw_match,
                            canonical_label,
                            paragraph_id: para.id.to_string(),
                            status: "invalid".to_string(),
                            reason: err_msg,
                            preview_snippet: None,
                            deep_link: fallback_uri,
                        });
                        continue;
                    }

                    if bridge_available && items.len() < 80 {
                        let res = resolve_reference_via_bridge(&cit.raw_match, bridge_url).await;
                        bridge_available = res.bridge_available;
                        if let Some(best) = res.matches.first() {
                            verified_count += 1;
                            items.push(OtzariaBatchVerifyItem {
                                raw_match: cit.raw_match,
                                canonical_label,
                                paragraph_id: para.id.to_string(),
                                status: "verified".to_string(),
                                reason: format!("מאומת באוצריא: {}", best.book_title),
                                preview_snippet: best.snippet.clone(),
                                deep_link: best.canonical_deep_link.clone(),
                            });
                            continue;
                        } else if res.bridge_available {
                            invalid_count += 1;
                            items.push(OtzariaBatchVerifyItem {
                                raw_match: cit.raw_match,
                                canonical_label,
                                paragraph_id: para.id.to_string(),
                                status: "invalid".to_string(),
                                reason: "המראה מקום לא נמצא במאגר אוצריא המקומי".to_string(),
                                preview_snippet: None,
                                deep_link: fallback_uri,
                            });
                            continue;
                        }
                    }

                    unresolved_count += 1;
                    items.push(OtzariaBatchVerifyItem {
                        raw_match: cit.raw_match,
                        canonical_label,
                        paragraph_id: para.id.to_string(),
                        status: "unresolved".to_string(),
                        reason: "תקין מבנית (גשר אוצריא אינו זמין לאימות תוכן)".to_string(),
                        preview_snippet: None,
                        deep_link: fallback_uri,
                    });
                }
            }
        }
    }

    OtzariaVerifyReport {
        total_citations: items.len(),
        verified_count,
        invalid_count,
        unresolved_count,
        bridge_available,
        items,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn validates_allowed_otzaria_uris() {
        assert!(validate_otzaria_uri("otzaria://open/book/123?index=45").is_ok());
        assert!(validate_otzaria_uri("otzaria://open/pdf/99?index=12").is_ok());
        assert!(validate_otzaria_uri(
            "otzaria://open/detection?q=%D7%9B%D7%AA%D7%95%D7%91%D7%95%D7%AA"
        )
        .is_ok());
        assert!(validate_otzaria_uri("otzaria://open/search?q=test").is_ok());
        assert!(validate_otzaria_uri("zayit://book/104/line/31965").is_ok());
        assert!(validate_otzaria_uri("zayit://book/104").is_ok());
        assert!(validate_otzaria_uri("zayit://search?q=shabbat").is_ok());
        assert!(validate_otzaria_uri("zayit://exec/bad").is_err());
    }

    #[test]
    fn rejects_invalid_otzaria_uris() {
        assert!(validate_otzaria_uri("").is_err());
        assert!(validate_otzaria_uri("https://example.com").is_err());
        assert!(validate_otzaria_uri("otzaria://exec/calc").is_err());
        assert!(validate_otzaria_uri("otzaria://open/book/1\nrm").is_err());
    }

    #[test]
    fn extracts_executable_from_quoted_and_unquoted_commands() {
        assert_eq!(
            extract_executable_from_command(r#""C:\Program Files\Otzaria\otzaria.exe" "%1""#)
                .as_deref(),
            Some(r"C:\Program Files\Otzaria\otzaria.exe")
        );
        assert_eq!(
            extract_executable_from_command(r"C:\Otzaria\otzaria.exe %1").as_deref(),
            Some(r"C:\Otzaria\otzaria.exe")
        );
        assert_eq!(extract_executable_from_command("   "), None);
    }
}
