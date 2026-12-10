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

/// Validates an `otzaria://` deep link before launching.
pub fn validate_otzaria_uri(raw: &str) -> Result<ValidatedOtzariaUri, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err("Empty Otzaria URI".to_string());
    }
    if trimmed.chars().any(|c| c.is_control()) {
        return Err("Otzaria URI contains control characters".to_string());
    }
    let lower = trimmed.to_ascii_lowercase();
    if !lower.starts_with("otzaria://") {
        return Err("Unsupported URI scheme: expected otzaria://".to_string());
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
/// and optional portable executable.
pub fn detect_otzaria_status(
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
            OtzariaInstallStatus::ProtocolBroken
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

pub async fn probe_bridge_async(base_url: &str) -> bool {
    let health_url = format!("{}/health", base_url.trim_end_matches('/'));
    let Ok(client) = reqwest::Client::builder()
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

/// Launches an `otzaria://` deep link using the OS protocol handler or portable executable fallback.
pub fn launch_otzaria_deep_link(
    app: &AppHandle,
    raw_uri: &str,
    portable_path: Option<&str>,
) -> Result<(), String> {
    let validated = validate_otzaria_uri(raw_uri)?;
    let report = detect_otzaria_status(portable_path, None);

    match report.status {
        OtzariaInstallStatus::Available => app
            .opener()
            .open_url(&validated.uri, None::<&str>)
            .map_err(|e| format!("Failed to open Otzaria deep link: {}", e)),
        OtzariaInstallStatus::InstalledProtocolMissing => {
            if let Some(exe) = report.executable_path {
                Command::new(&exe)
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

    let base = bridge_url
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or(DEFAULT_OTZARIA_BRIDGE_URL)
        .trim_end_matches('/');
    let endpoint = format!("{}/api/resolve-ref", base);

    let client = match reqwest::Client::builder()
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
