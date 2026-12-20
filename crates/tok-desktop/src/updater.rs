use base64::Engine;
use ed25519_dalek::{Signature, Verifier, VerifyingKey};
use futures_util::StreamExt;
use regex::Regex;
use serde::Serialize;
use sha2::{Digest, Sha256};
use std::collections::HashSet;
use std::fs::{self, File};
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::process::Command;
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter, Runtime};

const REPO_OWNER: &str = "TypesetOK";
const REPO_NAME: &str = "typesetok";
const REQUEST_TIMEOUT_SECS: u64 = 8;
const MAX_INSTALLER_SIZE_BYTES: u64 = 512 * 1024 * 1024;
const CURRENT_LICENSE_MD: &str = include_str!("../../../LICENSE.md");

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FilterSslDiagnosis {
    pub is_filter_error: bool,
    pub filter_type: &'static str,
    pub filter_name_hebrew: &'static str,
    pub error_message_hebrew: &'static str,
    pub recommended_action_hebrew: &'static str,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateDownloadProgress {
    pub percent: u32,
    pub transferred_bytes: u64,
    pub total_bytes: u64,
    pub speed_bytes_per_sec: u64,
    pub eta_seconds: u64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DownloadUpdateResult {
    pub success: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub file_path: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub file_size: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub sha256: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub signature_verified: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub checksum_verified: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ApplyUpdateResult {
    pub success: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OfflineUpdateCandidate {
    pub file_path: String,
    pub file_name: String,
    pub file_size: u64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub version: Option<String>,
    pub is_newer: bool,
    pub is_current: bool,
    pub is_recommended: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub drive_letter: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub sha256: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub signature_present: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub status_description_hebrew: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateCheckResult {
    pub has_update: bool,
    pub current_version: String,
    pub latest_version: String,
    pub release_name: String,
    pub release_notes: String,
    pub release_url: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub download_url: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub download_file_name: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub download_size: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub download_sha256: Option<String>,
    pub download_kind: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub published_at: Option<String>,
    pub license_changed: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub license_url: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
}

fn normalize_license_text(text: &str) -> String {
    text.replace("\r\n", "\n").trim().to_string()
}

async fn check_license_changed(client: &reqwest::Client, tag: &str) -> (bool, Option<String>) {
    let clean_tag = tag.trim();
    if clean_tag.is_empty() {
        return (false, None);
    }
    let raw_url = format!(
        "https://raw.githubusercontent.com/{REPO_OWNER}/{REPO_NAME}/{clean_tag}/LICENSE.md"
    );
    let Ok(resp) = client.get(&raw_url).send().await else {
        return (false, None);
    };
    if !resp.status().is_success() {
        return (false, None);
    }
    let Ok(remote_text) = resp.text().await else {
        return (false, None);
    };
    if normalize_license_text(&remote_text) != normalize_license_text(CURRENT_LICENSE_MD) {
        let github_url =
            format!("https://github.com/{REPO_OWNER}/{REPO_NAME}/blob/{clean_tag}/LICENSE.md");
        (true, Some(github_url))
    } else {
        (false, None)
    }
}

pub fn releases_page() -> String {
    format!("https://github.com/{REPO_OWNER}/{REPO_NAME}/releases")
}

pub fn is_safe_external_url(url: &str) -> bool {
    let lower = url.trim().to_ascii_lowercase();
    lower.starts_with("https://") || lower.starts_with("http://")
}

pub fn is_safe_release_asset_url(url: &str) -> bool {
    url.trim()
        .starts_with("https://github.com/TypesetOK/typesetok/releases/download/")
}

pub fn compare_versions(v1: &str, v2: &str) -> i32 {
    let parse = |s: &str| -> Vec<u64> {
        s.trim()
            .trim_start_matches(['v', 'V'])
            .split('.')
            .map(|part| {
                let digits: String = part.chars().take_while(|c| c.is_ascii_digit()).collect();
                digits.parse::<u64>().unwrap_or(0)
            })
            .collect()
    };
    let p1 = parse(v1);
    let p2 = parse(v2);
    let len = p1.len().max(p2.len());
    for i in 0..len {
        let a = *p1.get(i).unwrap_or(&0);
        let b = *p2.get(i).unwrap_or(&0);
        if a > b {
            return 1;
        }
        if a < b {
            return -1;
        }
    }
    0
}

pub fn diagnose_filter_ssl_error(err_msg: &str) -> FilterSslDiagnosis {
    let lower = err_msg.to_ascii_lowercase();
    if lower.contains("netfree") || err_msg.contains("נטפרי") {
        return FilterSslDiagnosis {
            is_filter_error: true,
            filter_type: "NetFree",
            filter_name_hebrew: "נטפרי (NetFree)",
            error_message_hebrew:
                "זוהתה חסימה או אי-התאמת תעודת אבטחה של סינון נטפרי בבדיקת עדכונים.",
            recommended_action_hebrew:
                "ודאו שתעודת האבטחה של נטפרי מותקנת כראוי במחשב (תוכנת התקנת תעודות של נטפרי), או הורידו את העדכון ישירות מהדפדפן.",
        };
    }
    if lower.contains("rimon") || err_msg.contains("רימון") {
        return FilterSslDiagnosis {
            is_filter_error: true,
            filter_type: "Rimon",
            filter_name_hebrew: "אינטרנט רימון",
            error_message_hebrew:
                "זוהתה אי-התאמת תעודת אבטחה של אינטרנט רימון בבדיקת עדכונים.",
            recommended_action_hebrew:
                "ודאו שתעודת האבטחה של רימון מותקנת במחשב, או גשו להורדה ידנית מדף השחרורים ב-GitHub.",
        };
    }
    if lower.contains("etrog") || err_msg.contains("אתרוג") {
        return FilterSslDiagnosis {
            is_filter_error: true,
            filter_type: "Etrog",
            filter_name_hebrew: "אינטרנט אתרוג",
            error_message_hebrew: "זוהתה אי-התאמת תעודת אבטחה של אינטרנט אתרוג בבדיקת עדכונים.",
            recommended_action_hebrew:
                "ודאו שתעודת האבטחה של אתרוג מותקנת במחשב, או הורידו את העדכון דרך הדפדפן.",
        };
    }
    let is_ssl = lower.contains("certificate")
        || lower.contains("ssl")
        || lower.contains("tls")
        || lower.contains("schannel")
        || lower.contains("self signed")
        || lower.contains("authority");
    if is_ssl {
        return FilterSslDiagnosis {
            is_filter_error: true,
            filter_type: "GenericProxy",
            filter_name_hebrew: "סינון אינטרנט / שרת פרוקסי מאובטח",
            error_message_hebrew:
                "שגיאת אבטחת תעודת SSL מול שרת העדכונים (סינון אתרים פעיל / תעודה מקומית).",
            recommended_action_hebrew:
                "בדקו שתעודת השורש של ספק הסינון מותקנת במאגר התעודות של Windows, או הורידו עדכון אופליין.",
        };
    }
    FilterSslDiagnosis {
        is_filter_error: false,
        filter_type: "Unknown",
        filter_name_hebrew: "שגיאת רשת",
        error_message_hebrew: "בדיקת העדכונים נכשלה עקב בעיית תקשורת או היעדר חיבור לאינטרנט.",
        recommended_action_hebrew: "בדקו את החיבור לאינטרנט או השתמשו בעדכון אופליין מכונן USB.",
    }
}

fn build_native_tls_client() -> Result<reqwest::Client, String> {
    reqwest::Client::builder()
        .use_native_tls()
        .timeout(Duration::from_secs(REQUEST_TIMEOUT_SECS))
        .user_agent(format!("TypesetOK/{}", env!("CARGO_PKG_VERSION")))
        .build()
        .map_err(|e| e.to_string())
}

/// True only when this executable belongs to the Inno Setup installation.
/// Portable ZIP copies have no uninstall registration and therefore remain portable.
#[cfg(windows)]
pub fn is_installed_desktop() -> bool {
    use winreg::enums::{HKEY_CURRENT_USER, HKEY_LOCAL_MACHINE};
    use winreg::RegKey;

    const UNINSTALL_KEYS: [&str; 2] = [
        r"Software\Microsoft\Windows\CurrentVersion\Uninstall\{E1B385C9-5D8A-4A73-98FB-364F36AA8C80}_is1",
        r"Software\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall\{E1B385C9-5D8A-4A73-98FB-364F36AA8C80}_is1",
    ];
    let Ok(executable) = std::env::current_exe() else {
        return false;
    };
    let executable = executable.canonicalize().unwrap_or(executable);
    let exec_norm = executable
        .to_string_lossy()
        .trim_start_matches(r"\\?\")
        .to_ascii_lowercase();

    [HKEY_LOCAL_MACHINE, HKEY_CURRENT_USER].iter().any(|root| {
        UNINSTALL_KEYS.iter().any(|subkey| {
            let Ok(key) = RegKey::predef(*root).open_subkey(subkey) else {
                return false;
            };
            ["InstallLocation", "Inno Setup: App Path"]
                .iter()
                .any(|value_name| {
                    let Ok(raw) = key.get_value::<String, _>(value_name) else {
                        return false;
                    };
                    let trimmed = raw.trim().trim_matches('"');
                    if trimmed.is_empty() {
                        return false;
                    }
                    let dir = PathBuf::from(trimmed);
                    let dir = dir.canonicalize().unwrap_or(dir);
                    if executable.starts_with(&dir) {
                        return true;
                    }
                    let dir_norm = dir
                        .to_string_lossy()
                        .trim_start_matches(r"\\?\")
                        .trim_end_matches(['\\', '/'])
                        .to_ascii_lowercase();
                    !dir_norm.is_empty() && exec_norm.starts_with(&format!("{dir_norm}\\"))
                })
        })
    })
}
#[cfg(not(windows))]
pub fn is_installed_desktop() -> bool {
    false
}

fn select_desktop_update_asset<'a>(
    assets: &'a [serde_json::Value],
    version: &str,
    installed: bool,
) -> Option<&'a serde_json::Value> {
    let candidates: Vec<String> = if installed {
        vec![
            format!("TypesetOK-v{version}-Setup.exe"),
            format!("TypesetOK-v{version}-Setup-x64.exe"),
        ]
    } else {
        vec![format!("TypesetOK-v{version}-windows-desktop-app.zip")]
    };
    for expected in &candidates {
        if let Some(found) = assets.iter().find(|asset| {
            let name = asset.get("name").and_then(|v| v.as_str()).unwrap_or("");
            let url = asset
                .get("browser_download_url")
                .and_then(|v| v.as_str())
                .unwrap_or("");
            name.eq_ignore_ascii_case(expected) && is_safe_release_asset_url(url)
        }) {
            return Some(found);
        }
    }
    None
}

#[cfg(windows)]
fn select_current_platform_update_asset<'a>(
    assets: &'a [serde_json::Value],
    version: &str,
) -> Option<&'a serde_json::Value> {
    select_desktop_update_asset(assets, version, is_installed_desktop())
}

#[cfg(not(windows))]
fn select_current_platform_update_asset<'a>(
    _assets: &'a [serde_json::Value],
    _version: &str,
) -> Option<&'a serde_json::Value> {
    None
}

pub async fn check_for_updates(current_version: &str) -> UpdateCheckResult {
    let api_url = format!("https://api.github.com/repos/{REPO_OWNER}/{REPO_NAME}/releases/latest");
    let client = match build_native_tls_client() {
        Ok(c) => c,
        Err(e) => {
            return UpdateCheckResult {
                has_update: false,
                current_version: current_version.to_string(),
                latest_version: current_version.to_string(),
                release_name: String::new(),
                release_notes: String::new(),
                release_url: releases_page(),
                download_url: None,
                download_file_name: None,
                download_size: None,
                download_sha256: None,
                download_kind: "none".to_string(),
                published_at: None,
                license_changed: false,
                license_url: None,
                error: Some(e),
            };
        }
    };

    let resp = match client
        .get(&api_url)
        .header("Accept", "application/vnd.github+json")
        .send()
        .await
    {
        Ok(r) => r,
        Err(e) => {
            let msg = e.to_string();
            let diag = diagnose_filter_ssl_error(&msg);
            let final_err = if diag.is_filter_error {
                format!(
                    "{} {}",
                    diag.error_message_hebrew, diag.recommended_action_hebrew
                )
            } else {
                msg
            };
            return UpdateCheckResult {
                has_update: false,
                current_version: current_version.to_string(),
                latest_version: current_version.to_string(),
                release_name: String::new(),
                release_notes: String::new(),
                release_url: releases_page(),
                download_url: None,
                download_file_name: None,
                download_size: None,
                download_sha256: None,
                download_kind: "none".to_string(),
                published_at: None,
                license_changed: false,
                license_url: None,
                error: Some(final_err),
            };
        }
    };

    if !resp.status().is_success() {
        return UpdateCheckResult {
            has_update: false,
            current_version: current_version.to_string(),
            latest_version: current_version.to_string(),
            release_name: String::new(),
            release_notes: String::new(),
            release_url: releases_page(),
            download_url: None,
            download_file_name: None,
            download_size: None,
            download_sha256: None,
            download_kind: "none".to_string(),
            published_at: None,
            license_changed: false,
            license_url: None,
            error: Some(format!("HTTP {}", resp.status().as_u16())),
        };
    }

    let json: serde_json::Value = match resp.json().await {
        Ok(v) => v,
        Err(e) => {
            return UpdateCheckResult {
                has_update: false,
                current_version: current_version.to_string(),
                latest_version: current_version.to_string(),
                release_name: String::new(),
                release_notes: String::new(),
                release_url: releases_page(),
                download_url: None,
                download_file_name: None,
                download_size: None,
                download_sha256: None,
                download_kind: "none".to_string(),
                published_at: None,
                license_changed: false,
                license_url: None,
                error: Some(e.to_string()),
            };
        }
    };

    let tag = json
        .get("tag_name")
        .or_else(|| json.get("name"))
        .and_then(|v| v.as_str())
        .unwrap_or("");
    let latest_version = tag.trim().trim_start_matches(['v', 'V']).to_string();
    let has_update =
        !latest_version.is_empty() && compare_versions(&latest_version, current_version) > 0;
    let release_url = json
        .get("html_url")
        .and_then(|v| v.as_str())
        .filter(|u| is_safe_external_url(u))
        .map(|s| s.to_string())
        .unwrap_or_else(releases_page);

    // The desktop app must never select an arbitrary EXE from the release.
    // Installed copies use the standard installer; portable copies use the
    // portable desktop ZIP. The offline WebView2 installer is intentionally
    // excluded from the in-app update channel.
    let installed = is_installed_desktop();
    let download_kind = if installed { "installer" } else { "portable" };
    let selected_asset = json
        .get("assets")
        .and_then(|v| v.as_array())
        .and_then(|assets| select_current_platform_update_asset(assets, &latest_version));
    let download_url = selected_asset
        .and_then(|asset| asset.get("browser_download_url").and_then(|v| v.as_str()))
        .filter(|url| is_safe_external_url(url))
        .map(str::to_string);
    let download_file_name = selected_asset
        .and_then(|asset| asset.get("name").and_then(|v| v.as_str()))
        .map(str::to_string);
    let download_size = selected_asset.and_then(|asset| asset.get("size").and_then(|v| v.as_u64()));
    let download_sha256 = selected_asset
        .and_then(|asset| asset.get("digest").and_then(|v| v.as_str()))
        .and_then(|digest| digest.strip_prefix("sha256:"))
        .filter(|hex| hex.len() == 64 && hex.bytes().all(|b| b.is_ascii_hexdigit()))
        .map(|hex| hex.to_ascii_lowercase());

    let (license_changed, license_url) = if has_update {
        check_license_changed(&client, tag).await
    } else {
        (false, None)
    };

    let has_download = download_url.is_some();
    UpdateCheckResult {
        has_update,
        current_version: current_version.to_string(),
        latest_version: if latest_version.is_empty() {
            current_version.to_string()
        } else {
            latest_version
        },
        release_name: json
            .get("name")
            .and_then(|v| v.as_str())
            .unwrap_or(tag)
            .to_string(),
        release_notes: json
            .get("body")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .to_string(),
        release_url,
        download_url,
        download_file_name,
        download_size,
        download_sha256,
        download_kind: if has_download {
            download_kind.to_string()
        } else {
            "none".to_string()
        },
        published_at: json
            .get("published_at")
            .and_then(|v| v.as_str())
            .map(|s| s.to_string()),
        license_changed,
        license_url,
        error: None,
    }
}

pub fn verify_ed25519_file_signature(
    file_path: &Path,
    sig_bytes_raw: &[u8],
    pubkey_bytes: &[u8; 32],
) -> Result<bool, String> {
    let verifying_key = VerifyingKey::from_bytes(pubkey_bytes).map_err(|e| e.to_string())?;
    let sig_bytes: [u8; 64] = if sig_bytes_raw.len() == 64 {
        sig_bytes_raw
            .try_into()
            .map_err(|_| "Invalid signature length".to_string())?
    } else {
        let text = std::str::from_utf8(sig_bytes_raw)
            .map_err(|_| "Signature file is not valid UTF-8 or 64 raw bytes".to_string())?
            .trim();
        if text.len() == 128 && text.bytes().all(|b| b.is_ascii_hexdigit()) {
            let mut arr = [0u8; 64];
            for i in 0..64 {
                arr[i] =
                    u8::from_str_radix(&text[i * 2..i * 2 + 2], 16).map_err(|e| e.to_string())?;
            }
            arr
        } else {
            let decoded = base64::engine::general_purpose::STANDARD
                .decode(text)
                .map_err(|e| e.to_string())?;
            decoded
                .try_into()
                .map_err(|_| "Decoded signature is not 64 bytes".to_string())?
        }
    };

    let signature = Signature::from_bytes(&sig_bytes);
    let data = fs::read(file_path).map_err(|e| e.to_string())?;
    Ok(verifying_key.verify(&data, &signature).is_ok())
}

pub async fn download_update<R: Runtime>(
    app: &AppHandle<R>,
    download_url: &str,
    expected_sha256: Option<&str>,
    target_dir: &Path,
) -> DownloadUpdateResult {
    if !is_safe_release_asset_url(download_url) {
        return DownloadUpdateResult {
            success: false,
            file_path: None,
            file_size: None,
            sha256: None,
            signature_verified: None,
            checksum_verified: None,
            error: Some("כתובת הורדה לא תקינה".to_string()),
        };
    }

    let expected_sha256 = match expected_sha256 {
        Some(value) if value.len() == 64 && value.bytes().all(|b| b.is_ascii_hexdigit()) => {
            value.to_ascii_lowercase()
        }
        _ => {
            return DownloadUpdateResult {
                success: false,
                file_path: None,
                file_size: None,
                sha256: None,
                signature_verified: None,
                checksum_verified: Some(false),
                error: Some(
                    "GitHub לא סיפק SHA-256 מהימן לקובץ הזה; ההורדה הישירה נחסמה".to_string(),
                ),
            };
        }
    };

    let redirect_policy = reqwest::redirect::Policy::custom(|attempt| {
        if attempt.previous().len() >= 5 {
            return attempt.error("Too many redirects while downloading update");
        }
        let url = attempt.url();
        if url.scheme() != "https" {
            return attempt.error("Update redirect must use HTTPS");
        }
        let host = url.host_str().unwrap_or("").to_ascii_lowercase();
        let allowed_host = host == "github.com"
            || host == "objects.githubusercontent.com"
            || host == "release-assets.githubusercontent.com"
            || host.ends_with(".github.com")
            || host.ends_with(".githubusercontent.com");
        if !allowed_host {
            return attempt.error("Disallowed update redirect host");
        }
        attempt.follow()
    });
    let client = match reqwest::Client::builder()
        .use_native_tls()
        .redirect(redirect_policy)
        .timeout(Duration::from_secs(300))
        .user_agent(format!("TypesetOK/{}", env!("CARGO_PKG_VERSION")))
        .build()
    {
        Ok(c) => c,
        Err(e) => {
            return DownloadUpdateResult {
                success: false,
                file_path: None,
                file_size: None,
                sha256: None,
                signature_verified: None,
                checksum_verified: None,
                error: Some(e.to_string()),
            };
        }
    };

    let resp = match client.get(download_url).send().await {
        Ok(r) => r,
        Err(e) => {
            let diag = diagnose_filter_ssl_error(&e.to_string());
            let err_msg = if diag.is_filter_error {
                format!(
                    "{} {}",
                    diag.error_message_hebrew, diag.recommended_action_hebrew
                )
            } else {
                e.to_string()
            };
            return DownloadUpdateResult {
                success: false,
                file_path: None,
                file_size: None,
                sha256: None,
                signature_verified: None,
                checksum_verified: None,
                error: Some(err_msg),
            };
        }
    };

    if !resp.status().is_success() {
        return DownloadUpdateResult {
            success: false,
            file_path: None,
            file_size: None,
            sha256: None,
            signature_verified: None,
            checksum_verified: None,
            error: Some(format!("HTTP {}", resp.status().as_u16())),
        };
    }

    let total_bytes = resp.content_length().unwrap_or(0);
    if total_bytes > MAX_INSTALLER_SIZE_BYTES {
        return DownloadUpdateResult {
            success: false,
            file_path: None,
            file_size: None,
            sha256: None,
            signature_verified: None,
            checksum_verified: None,
            error: Some("קובץ ההתקנה חורג מהגודל המרבי המותר".to_string()),
        };
    }

    if let Err(e) = fs::create_dir_all(target_dir) {
        return DownloadUpdateResult {
            success: false,
            file_path: None,
            file_size: None,
            sha256: None,
            signature_verified: None,
            checksum_verified: None,
            error: Some(format!("לא ניתן ליצור תיקיית עדכונים: {e}")),
        };
    }
    let raw_name = download_url
        .split('?')
        .next()
        .and_then(|s| s.rsplit('/').next())
        .filter(|s| !s.is_empty())
        .unwrap_or("TypesetOK-Setup.exe");
    let safe_name: String = raw_name
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || c == '.' || c == '-' || c == '_' {
                c
            } else {
                '_'
            }
        })
        .collect();

    let final_path = target_dir.join(&safe_name);
    let tmp_path = target_dir.join(format!(".{safe_name}.download.tmp"));

    let mut file = match File::create(&tmp_path) {
        Ok(f) => f,
        Err(e) => {
            return DownloadUpdateResult {
                success: false,
                file_path: None,
                file_size: None,
                sha256: None,
                signature_verified: None,
                checksum_verified: None,
                error: Some(e.to_string()),
            };
        }
    };

    let mut hasher = Sha256::new();
    let mut transferred: u64 = 0;
    let start = Instant::now();
    let mut last_emit = Instant::now();
    let mut stream = resp.bytes_stream();

    while let Some(chunk_res) = stream.next().await {
        let chunk = match chunk_res {
            Ok(c) => c,
            Err(e) => {
                let _ = fs::remove_file(&tmp_path);
                return DownloadUpdateResult {
                    success: false,
                    file_path: None,
                    file_size: None,
                    sha256: None,
                    signature_verified: None,
                    checksum_verified: None,
                    error: Some(e.to_string()),
                };
            }
        };
        transferred = transferred.saturating_add(chunk.len() as u64);
        if transferred > MAX_INSTALLER_SIZE_BYTES {
            let _ = fs::remove_file(&tmp_path);
            return DownloadUpdateResult {
                success: false,
                file_path: None,
                file_size: None,
                sha256: None,
                signature_verified: None,
                checksum_verified: None,
                error: Some("קובץ ההתקנה חורג מהגודל המרבי המותר".to_string()),
            };
        }
        if let Err(e) = file.write_all(&chunk) {
            let _ = fs::remove_file(&tmp_path);
            return DownloadUpdateResult {
                success: false,
                file_path: None,
                file_size: None,
                sha256: None,
                signature_verified: None,
                checksum_verified: None,
                error: Some(e.to_string()),
            };
        }
        hasher.update(&chunk);

        if last_emit.elapsed() >= Duration::from_millis(120) {
            last_emit = Instant::now();
            let elapsed = start.elapsed().as_secs_f64().max(0.05);
            let (speed, eta) = calculate_speed_and_eta(transferred, total_bytes, elapsed);
            let percent = (transferred * 100)
                .checked_div(total_bytes)
                .map_or(0, |p| p.min(100) as u32);
            let _ = app.emit(
                "tok:update-download-progress",
                UpdateDownloadProgress {
                    percent,
                    transferred_bytes: transferred,
                    total_bytes,
                    speed_bytes_per_sec: speed,
                    eta_seconds: eta,
                },
            );
        }
    }

    if let Err(e) = file.flush().and_then(|_| file.sync_all()) {
        let _ = fs::remove_file(&tmp_path);
        return DownloadUpdateResult {
            success: false,
            file_path: None,
            file_size: None,
            sha256: None,
            signature_verified: None,
            checksum_verified: None,
            error: Some(format!("שמירת קובץ העדכון נכשלה: {e}")),
        };
    }
    drop(file);

    // Basic format validation: PE header for installers, ZIP directory and app
    // executable for portable bundles. This is not a cryptographic signature.
    let lower_name = safe_name.to_ascii_lowercase();
    let valid_payload = if lower_name.ends_with(".exe") {
        has_pe_magic_header(&tmp_path)
    } else if lower_name.ends_with(".zip") {
        has_valid_portable_zip(&tmp_path)
    } else {
        false
    };
    if !valid_payload {
        let _ = fs::remove_file(&tmp_path);
        return DownloadUpdateResult {
            success: false,
            file_path: None,
            file_size: None,
            sha256: None,
            signature_verified: None,
            checksum_verified: None,
            error: Some("קובץ העדכון אינו תקין או שאינו מכיל את מבנה התוכנה הצפוי".to_string()),
        };
    }

    let digest = hasher.finalize();
    let sha256_hex: String = digest.iter().map(|b| format!("{b:02x}")).collect();
    if sha256_hex != expected_sha256 {
        let _ = fs::remove_file(&tmp_path);
        return DownloadUpdateResult {
            success: false,
            file_path: None,
            file_size: None,
            sha256: Some(sha256_hex),
            signature_verified: None,
            checksum_verified: Some(false),
            error: Some("אימות SHA-256 נכשל. קובץ העדכון לא יופעל".to_string()),
        };
    }

    if let Err(e) = fs::rename(&tmp_path, &final_path) {
        let _ = fs::remove_file(&tmp_path);
        return DownloadUpdateResult {
            success: false,
            file_path: None,
            file_size: None,
            sha256: None,
            signature_verified: None,
            checksum_verified: None,
            error: Some(e.to_string()),
        };
    }

    // Download detached Ed25519 signature (.sig) alongside the payload when pubkey verification is enabled.
    let mut signature_verified: Option<bool> = None;
    if option_env!("TOK_UPDATER_PUBKEY")
        .map(|s| !s.trim().is_empty())
        .unwrap_or(false)
    {
        let sig_url = format!("{download_url}.sig");
        let sig_path = PathBuf::from(format!("{}.sig", final_path.display()));
        match client.get(&sig_url).send().await {
            Ok(sig_resp) if sig_resp.status().is_success() => {
                match sig_resp.bytes().await {
                    Ok(sig_bytes) if sig_bytes.len() <= 4096 => {
                        if let Err(e) = fs::write(&sig_path, &sig_bytes) {
                            let _ = fs::remove_file(&final_path);
                            return DownloadUpdateResult {
                                success: false,
                                file_path: None,
                                file_size: None,
                                sha256: Some(sha256_hex),
                                signature_verified: Some(false),
                                checksum_verified: Some(true),
                                error: Some(format!("שגיאה בשמירת קובץ החתימה (.sig): {e}")),
                            };
                        }
                        if let Err(e) = verify_offline_update_signature_if_configured(&final_path) {
                            let _ = fs::remove_file(&sig_path);
                            let _ = fs::remove_file(&final_path);
                            return DownloadUpdateResult {
                                success: false,
                                file_path: None,
                                file_size: None,
                                sha256: Some(sha256_hex),
                                signature_verified: Some(false),
                                checksum_verified: Some(true),
                                error: Some(e),
                            };
                        }
                        signature_verified = Some(true);
                    }
                    _ => {
                        let _ = fs::remove_file(&final_path);
                        return DownloadUpdateResult {
                            success: false,
                            file_path: None,
                            file_size: None,
                            sha256: Some(sha256_hex),
                            signature_verified: Some(false),
                            checksum_verified: Some(true),
                            error: Some("קובץ החתימה (.sig) פגום או גדול מדי".to_string()),
                        };
                    }
                }
            }
            _ => {
                let _ = fs::remove_file(&final_path);
                return DownloadUpdateResult {
                    success: false,
                    file_path: None,
                    file_size: None,
                    sha256: Some(sha256_hex),
                    signature_verified: Some(false),
                    checksum_verified: Some(true),
                    error: Some("קובץ החתימה (.sig) חסר בערוץ העדכון".to_string()),
                };
            }
        }
    }

    let _ = app.emit(
        "tok:update-download-progress",
        UpdateDownloadProgress {
            percent: 100,
            transferred_bytes: transferred,
            total_bytes: total_bytes.max(transferred),
            speed_bytes_per_sec: 0,
            eta_seconds: 0,
        },
    );

    DownloadUpdateResult {
        success: true,
        file_path: Some(final_path.to_string_lossy().into_owned()),
        file_size: Some(transferred),
        sha256: Some(sha256_hex),
        signature_verified,
        checksum_verified: Some(true),
        error: None,
    }
}

#[allow(dead_code)]
const MIN_OFFLINE_INSTALLER_BYTES: u64 = 100 * 1024;

pub fn calculate_speed_and_eta(
    transferred_bytes: u64,
    total_bytes: u64,
    elapsed_secs: f64,
) -> (u64, u64) {
    let speed = if elapsed_secs > 0.0 {
        (transferred_bytes as f64 / elapsed_secs) as u64
    } else {
        0
    };
    let eta = if total_bytes > transferred_bytes && speed > 0 {
        (total_bytes - transferred_bytes) / speed
    } else {
        0
    };
    (speed, eta)
}

pub fn has_pe_magic_header(file_path: &Path) -> bool {
    let mut magic = [0u8; 2];
    File::open(file_path)
        .and_then(|mut f| f.read_exact(&mut magic))
        .is_ok()
        && &magic == b"MZ"
}

/// Validate the portable archive structure without extracting it. Extraction is
/// deliberately left to the user after closing the running portable application.
pub fn has_valid_portable_zip(file_path: &Path) -> bool {
    let Ok(file) = File::open(file_path) else {
        return false;
    };
    let Ok(mut archive) = zip::ZipArchive::new(file) else {
        return false;
    };
    let mut has_app_executable = false;
    for index in 0..archive.len() {
        let Ok(entry) = archive.by_index(index) else {
            return false;
        };
        let Ok(name) = entry.name() else {
            return false;
        };
        let name: &str = name.as_ref();
        let path = Path::new(name);
        if path.is_absolute()
            || path.components().any(|part| {
                matches!(
                    part,
                    std::path::Component::ParentDir | std::path::Component::Prefix(_)
                )
            })
        {
            return false;
        }
        if name.eq_ignore_ascii_case("TypesetOK.exe")
            || name.to_ascii_lowercase().ends_with("/typesetok.exe")
        {
            has_app_executable = true;
        }
    }
    has_app_executable
}

#[allow(dead_code)]
pub fn is_valid_pe_installer(file_path: &Path) -> bool {
    let Ok(meta) = fs::metadata(file_path) else {
        return false;
    };
    if !meta.is_file() || meta.len() < MIN_OFFLINE_INSTALLER_BYTES {
        return false;
    }
    has_pe_magic_header(file_path)
}

#[allow(dead_code)]
pub fn compute_file_sha256(file_path: &Path) -> Result<String, String> {
    let mut file = File::open(file_path).map_err(|e| e.to_string())?;
    let mut hasher = Sha256::new();
    let mut buf = [0u8; 64 * 1024];
    loop {
        let n = file.read(&mut buf).map_err(|e| e.to_string())?;
        if n == 0 {
            break;
        }
        hasher.update(&buf[..n]);
    }
    let digest = hasher.finalize();
    Ok(digest.iter().map(|b| format!("{b:02x}")).collect())
}

fn extract_version_from_filename(name: &str) -> Option<String> {
    let strip_ext = Regex::new(r"(?i)\.(exe|msi|appimage|dmg|zip)$").ok()?;
    let stripped_ext = strip_ext.replace(name, "");
    let strip_tags =
        Regex::new(r"(?i)[-_](setup|installer|offline|x64|ia32|arm64|win|mac|linux)\b").ok()?;
    let mut cleaned = stripped_ext.into_owned();
    for _ in 0..4 {
        let next = strip_tags.replace_all(&cleaned, "").into_owned();
        if next == cleaned {
            break;
        }
        cleaned = next;
    }
    let re = Regex::new(r"(?i)v?(\d+\.\d+\.\d+(?:-[a-z0-9.]+)?)").ok()?;
    re.captures(&cleaned)
        .and_then(|c| c.get(1))
        .map(|m| m.as_str().to_string())
}

pub fn inspect_offline_file(
    file_path: &Path,
    current_version: &str,
) -> Option<OfflineUpdateCandidate> {
    let meta = fs::metadata(file_path).ok()?;
    if !meta.is_file() {
        return None;
    }
    let file_name = file_path.file_name()?.to_string_lossy().into_owned();
    let lower = file_name.to_ascii_lowercase();
    if !(lower.ends_with(".exe") || lower.ends_with(".msi")) {
        return None;
    }
    if !lower.contains("typesetok") && !lower.contains("tok") {
        return None;
    }

    let version = extract_version_from_filename(&file_name);
    let cmp = version
        .as_deref()
        .map(|v| compare_versions(v, current_version))
        .unwrap_or(0);
    let is_newer = cmp > 0;
    let is_current = version.is_some() && cmp == 0;

    let status_description_hebrew = if is_newer {
        Some(format!(
            "גרסה חדשה זמינה ({})",
            version.as_deref().unwrap_or("")
        ))
    } else if is_current {
        Some("זהה לגרסה המותקנת".to_string())
    } else if version.is_some() {
        Some("גרסה ישנה מהמותקנת".to_string())
    } else {
        Some("קובץ התקנה אופליין".to_string())
    };

    let sig_path = PathBuf::from(format!("{}.sig", file_path.display()));
    let signature_present = Some(sig_path.is_file());

    let path_str = file_path.to_string_lossy().into_owned();
    let drive_letter = path_str
        .chars()
        .nth(1)
        .filter(|&c| c == ':')
        .and_then(|_| path_str.chars().next())
        .map(|c| c.to_ascii_uppercase().to_string());

    Some(OfflineUpdateCandidate {
        file_path: path_str,
        file_name,
        file_size: meta.len(),
        version,
        is_newer,
        is_current,
        is_recommended: is_newer,
        drive_letter,
        sha256: None,
        signature_present,
        status_description_hebrew,
    })
}

#[cfg(windows)]
fn removable_drive_roots() -> Vec<PathBuf> {
    use windows_sys::Win32::Storage::FileSystem::{GetDriveTypeW, GetLogicalDrives};
    const DRIVE_REMOVABLE: u32 = 2;

    let mask = unsafe { GetLogicalDrives() };
    let mut roots = Vec::new();
    for i in 0..26u32 {
        if (mask & (1 << i)) == 0 {
            continue;
        }
        let letter = (b'A' + i as u8) as char;
        // Skip A: and B: legacy floppy drives
        if letter == 'A' || letter == 'B' {
            continue;
        }
        let root_str = format!("{letter}:\\");
        let wide: Vec<u16> = root_str.encode_utf16().chain(std::iter::once(0)).collect();
        let drive_type = unsafe { GetDriveTypeW(wide.as_ptr()) };
        if drive_type == DRIVE_REMOVABLE {
            roots.push(PathBuf::from(root_str));
        }
    }
    roots
}

#[cfg(not(windows))]
fn removable_drive_roots() -> Vec<PathBuf> {
    let mut roots = Vec::new();
    for base in ["/media", "/run/media", "/mnt", "/Volumes"] {
        if let Ok(entries) = fs::read_dir(base) {
            for entry in entries.flatten() {
                if entry.path().is_dir() {
                    roots.push(entry.path());
                }
            }
        }
    }
    roots
}

pub fn scan_usb_drives(current_version: &str) -> Vec<OfflineUpdateCandidate> {
    let roots = removable_drive_roots();
    scan_usb_roots(&roots, current_version)
}

pub fn scan_usb_roots(roots: &[PathBuf], current_version: &str) -> Vec<OfflineUpdateCandidate> {
    let keywords = [
        "typesetok",
        "תוכנות",
        "הורדות",
        "עדכונים",
        "עימוד",
        "ספרים",
        "ספרי",
        "קודש",
        "installers",
        "updates",
        "software",
    ];

    let mut candidates = Vec::new();
    let mut seen = HashSet::new();

    for root in roots {
        let Ok(entries) = fs::read_dir(root) else {
            continue;
        };
        for entry in entries.flatten() {
            let full = entry.path();
            if full.is_file() {
                if seen.insert(full.clone()) {
                    if let Some(c) = inspect_offline_file(&full, current_version) {
                        candidates.push(c);
                    }
                }
            } else if full.is_dir() {
                let lower = entry.file_name().to_string_lossy().to_ascii_lowercase();
                if keywords.iter().any(|kw| lower.contains(kw)) {
                    if let Ok(sub_entries) = fs::read_dir(&full) {
                        for sub in sub_entries.flatten() {
                            let sub_path = sub.path();
                            if sub_path.is_file() && seen.insert(sub_path.clone()) {
                                if let Some(c) = inspect_offline_file(&sub_path, current_version) {
                                    candidates.push(c);
                                }
                            }
                        }
                    }
                }
            }
        }
    }

    candidates.sort_by(|a, b| match (&a.version, &b.version) {
        (Some(va), Some(vb)) => compare_versions(vb, va).cmp(&0),
        _ => std::cmp::Ordering::Equal,
    });

    let mut marked = false;
    for cand in &mut candidates {
        if cand.is_newer && !marked {
            cand.is_recommended = true;
            marked = true;
        } else {
            cand.is_recommended = false;
        }
    }

    candidates
}

fn decode_ed25519_pubkey(raw: &str) -> Result<[u8; 32], String> {
    let trimmed = raw.trim();
    if trimmed.len() == 64 && trimmed.bytes().all(|b| b.is_ascii_hexdigit()) {
        let mut out = [0u8; 32];
        for i in 0..32 {
            out[i] = u8::from_str_radix(&trimmed[i * 2..i * 2 + 2], 16)
                .map_err(|e| format!("Invalid hex public key: {e}"))?;
        }
        return Ok(out);
    }
    let decoded = base64::engine::general_purpose::STANDARD
        .decode(trimmed)
        .map_err(|e| format!("Invalid base64 public key: {e}"))?;
    decoded
        .try_into()
        .map_err(|_| "Ed25519 public key must be 32 bytes".to_string())
}

fn verify_offline_update_signature_if_configured(file_path: &Path) -> Result<(), String> {
    let Some(pubkey_raw) = option_env!("TOK_UPDATER_PUBKEY") else {
        return Ok(());
    };
    if pubkey_raw.trim().is_empty() {
        return Ok(());
    }
    let pubkey = decode_ed25519_pubkey(pubkey_raw)?;
    let sig_path = PathBuf::from(format!("{}.sig", file_path.display()));
    if !sig_path.is_file() {
        return Err("קובץ החתימה (.sig) חסר עבור קובץ העדכון".to_string());
    }
    let sig_bytes = fs::read(&sig_path).map_err(|e| format!("שגיאה בקריאת קובץ החתימה: {e}"))?;
    if verify_ed25519_file_signature(file_path, &sig_bytes, &pubkey)? {
        Ok(())
    } else {
        Err("חתימת העדכון (Ed25519) אינה תקינה".to_string())
    }
}

#[cfg(windows)]
fn copy_dir_replace_locked(src: &Path, dst: &Path) -> Result<(), String> {
    fs::create_dir_all(dst).map_err(|e| e.to_string())?;
    for entry in fs::read_dir(src).map_err(|e| e.to_string())? {
        let entry = entry.map_err(|e| e.to_string())?;
        let src_path = entry.path();
        let dst_path = dst.join(entry.file_name());
        if src_path.is_dir() {
            copy_dir_replace_locked(&src_path, &dst_path)?;
        } else {
            if dst_path.exists() {
                let backup = dst_path.with_extension(format!(
                    "{}.tok_old",
                    dst_path
                        .extension()
                        .and_then(|e| e.to_str())
                        .unwrap_or("bin")
                ));
                let _ = fs::remove_file(&backup);
                // Windows allows renaming a running .exe/.dll while it is mapped in memory.
                if let Err(rename_err) = fs::rename(&dst_path, &backup) {
                    if fs::copy(&src_path, &dst_path).is_err() {
                        return Err(format!(
                            "Failed replacing {}: {rename_err}",
                            dst_path.display()
                        ));
                    }
                    continue;
                }
            }
            fs::copy(&src_path, &dst_path).map_err(|e| {
                format!(
                    "Failed copying {} to {}: {e}",
                    src_path.display(),
                    dst_path.display()
                )
            })?;
        }
    }
    Ok(())
}

#[cfg(windows)]
fn cleanup_stale_update_backups(dir: &Path) {
    if let Ok(entries) = fs::read_dir(dir) {
        for entry in entries.flatten() {
            let path = entry.path();
            if path.is_file()
                && path
                    .extension()
                    .and_then(|e| e.to_str())
                    .is_some_and(|e| e.eq_ignore_ascii_case("tok_old"))
            {
                let _ = fs::remove_file(&path);
            }
        }
    }
}

fn extract_portable_zip_to_staging(zip_path: &Path, staging_dir: &Path) -> Result<(), String> {
    const MAX_ZIP_ENTRIES: usize = 20_000;
    const MAX_ENTRY_BYTES: u64 = 250 * 1024 * 1024;
    const MAX_TOTAL_BYTES: u64 = 1024 * 1024 * 1024;

    let file = File::open(zip_path).map_err(|e| e.to_string())?;
    let mut archive = zip::ZipArchive::new(file).map_err(|e| e.to_string())?;
    if archive.len() > MAX_ZIP_ENTRIES {
        return Err("קובץ הארכיון מכיל יותר מדי קבצים".to_string());
    }

    let mut top_dirs: HashSet<String> = HashSet::new();
    let mut has_root_file = false;
    for index in 0..archive.len() {
        let entry = archive.by_index(index).map_err(|e| e.to_string())?;
        let name = entry
            .name()
            .map_err(|_| "קובץ הארכיון מכיל שם קובץ לא תקין".to_string())?;
        let rel = Path::new(name.as_ref());
        if rel.is_absolute()
            || rel.components().any(|part| {
                matches!(
                    part,
                    std::path::Component::ParentDir | std::path::Component::Prefix(_)
                )
            })
        {
            return Err("קובץ הארכיון מכיל נתיב לא בטוח".to_string());
        }
        let mut comps = rel.components().filter_map(|c| match c {
            std::path::Component::Normal(s) => Some(s.to_string_lossy().into_owned()),
            _ => None,
        });
        if let Some(first) = comps.next() {
            if entry.is_dir() || comps.next().is_some() {
                top_dirs.insert(first);
            } else {
                has_root_file = true;
            }
        }
    }

    let strip_prefix = if !has_root_file && top_dirs.len() == 1 {
        top_dirs.into_iter().next()
    } else {
        None
    };

    if staging_dir.exists() {
        let _ = fs::remove_dir_all(staging_dir);
    }
    fs::create_dir_all(staging_dir).map_err(|e| e.to_string())?;

    let mut total_extracted: u64 = 0;
    for index in 0..archive.len() {
        let mut entry = archive.by_index(index).map_err(|e| e.to_string())?;
        let name = entry
            .name()
            .map_err(|_| "קובץ הארכיון מכיל שם קובץ לא תקין".to_string())?
            .to_string();
        let mut rel = PathBuf::new();
        for (i, comp) in Path::new(&name).components().enumerate() {
            if let std::path::Component::Normal(part) = comp {
                if i == 0 {
                    if let Some(ref prefix) = strip_prefix {
                        if part.to_string_lossy() == *prefix {
                            continue;
                        }
                    }
                }
                rel.push(part);
            }
        }
        if rel.as_os_str().is_empty() {
            continue;
        }
        let out_path = staging_dir.join(&rel);
        if entry.is_dir() {
            fs::create_dir_all(&out_path).map_err(|e| e.to_string())?;
        } else {
            if let Some(parent) = out_path.parent() {
                fs::create_dir_all(parent).map_err(|e| e.to_string())?;
            }
            let mut out_file = File::create(&out_path).map_err(|e| e.to_string())?;
            let mut limited = (&mut entry).take(MAX_ENTRY_BYTES + 1);
            let copied = std::io::copy(&mut limited, &mut out_file).map_err(|e| e.to_string())?;
            if copied > MAX_ENTRY_BYTES {
                let _ = fs::remove_file(&out_path);
                let _ = fs::remove_dir_all(staging_dir);
                return Err("קובץ בארכיון העדכון חורג מהגודל המרבי המותר".to_string());
            }
            total_extracted = total_extracted.saturating_add(copied);
            if total_extracted > MAX_TOTAL_BYTES {
                let _ = fs::remove_dir_all(staging_dir);
                return Err("ארכיון העדכון חורג מהגודל הכולל המרבי המותר".to_string());
            }
        }
    }

    let exe_present = fs::read_dir(staging_dir)
        .map_err(|e| e.to_string())?
        .flatten()
        .any(|e| {
            e.path().is_file()
                && e.file_name()
                    .to_string_lossy()
                    .eq_ignore_ascii_case("TypesetOK.exe")
        });
    if !exe_present {
        let _ = fs::remove_dir_all(staging_dir);
        return Err("קובץ ההפעלה TypesetOK.exe לא נמצא בארכיון העדכון".to_string());
    }

    Ok(())
}

#[cfg(windows)]
fn apply_portable_zip(zip_path: &Path) -> ApplyUpdateResult {
    let current_exe = match std::env::current_exe() {
        Ok(p) => p,
        Err(e) => {
            return ApplyUpdateResult {
                success: false,
                error: Some(e.to_string()),
            };
        }
    };
    let Some(target_dir) = current_exe.parent() else {
        return ApplyUpdateResult {
            success: false,
            error: Some("לא ניתן לאתר את תיקיית התוכנה".to_string()),
        };
    };

    cleanup_stale_update_backups(target_dir);
    let staging_dir = zip_path
        .parent()
        .unwrap_or(target_dir)
        .join(format!("staging_portable_{}", std::process::id()));
    if let Err(e) = extract_portable_zip_to_staging(zip_path, &staging_dir) {
        return ApplyUpdateResult {
            success: false,
            error: Some(e),
        };
    }

    if let Err(e) = copy_dir_replace_locked(&staging_dir, target_dir) {
        let _ = fs::remove_dir_all(&staging_dir);
        return ApplyUpdateResult {
            success: false,
            error: Some(e),
        };
    }
    let _ = fs::remove_dir_all(&staging_dir);
    let _ = fs::remove_file(zip_path);

    match Command::new(&current_exe).spawn() {
        Ok(_) => ApplyUpdateResult {
            success: true,
            error: None,
        },
        Err(e) => ApplyUpdateResult {
            success: false,
            error: Some(format!("העדכון הועתק, אך הפעלת הגרסה החדשה נכשלה: {e}")),
        },
    }
}

#[cfg(not(windows))]
fn apply_portable_zip(_zip_path: &Path) -> ApplyUpdateResult {
    ApplyUpdateResult {
        success: false,
        error: Some("עדכון אוטומטי לגרסה ניידת נתמך ב-Windows בלבד".to_string()),
    }
}

pub fn apply_installer(file_path: &Path, silent: bool) -> ApplyUpdateResult {
    if !file_path.is_file() {
        return ApplyUpdateResult {
            success: false,
            error: Some("קובץ ההתקנה לא נמצא".to_string()),
        };
    }
    if let Err(e) = verify_offline_update_signature_if_configured(file_path) {
        return ApplyUpdateResult {
            success: false,
            error: Some(e),
        };
    }
    if file_path
        .extension()
        .and_then(|ext| ext.to_str())
        .is_some_and(|ext| ext.eq_ignore_ascii_case("zip"))
    {
        return apply_portable_zip(file_path);
    }

    let mut cmd = Command::new(file_path);
    if silent {
        cmd.arg("/VERYSILENT")
            .arg("/SUPPRESSMSGBOXES")
            .arg("/NORESTART")
            .arg("/CLOSEAPPLICATIONS")
            .arg("/RESTARTAPPLICATIONS");
    }
    match cmd.spawn() {
        Ok(_) => ApplyUpdateResult {
            success: true,
            error: None,
        },
        Err(e) => ApplyUpdateResult {
            success: false,
            error: Some(e.to_string()),
        },
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::env;

    #[test]
    fn desktop_asset_selection_is_exact_and_never_uses_offline_or_cli_assets() {
        let assets = vec![
            serde_json::json!({"name":"TypesetOK-v0.40.4-Setup-Offline.exe","browser_download_url":"https://github.com/TypesetOK/typesetok/releases/download/v0.40.4/offline.exe","size":900}),
            serde_json::json!({"name":"tok-cli-v0.40.4-windows-x64.zip","browser_download_url":"https://github.com/TypesetOK/typesetok/releases/download/v0.40.4/cli.zip","size":100}),
            serde_json::json!({"name":"TypesetOK-v0.40.4-windows-desktop-app.zip","browser_download_url":"https://github.com/TypesetOK/typesetok/releases/download/v0.40.4/portable.zip","size":200}),
            serde_json::json!({"name":"TypesetOK-v0.40.4-Setup.exe","browser_download_url":"https://github.com/TypesetOK/typesetok/releases/download/v0.40.4/setup.exe","size":300}),
        ];
        let installed = select_desktop_update_asset(&assets, "0.40.4", true).unwrap();
        assert_eq!(installed["name"], "TypesetOK-v0.40.4-Setup.exe");
        let portable = select_desktop_update_asset(&assets, "0.40.4", false).unwrap();
        assert_eq!(
            portable["name"],
            "TypesetOK-v0.40.4-windows-desktop-app.zip"
        );
    }

    #[test]
    fn desktop_asset_selection_returns_none_when_exact_asset_is_missing() {
        let assets = vec![
            serde_json::json!({"name":"TypesetOK-v0.40.4-Setup-Offline.exe","browser_download_url":"https://github.com/TypesetOK/typesetok/releases/download/v0.40.4/offline.exe"}),
            serde_json::json!({"name":"tok-cli-v0.40.4-windows-x64.zip","browser_download_url":"https://github.com/TypesetOK/typesetok/releases/download/v0.40.4/cli.zip"}),
        ];
        assert!(select_desktop_update_asset(&assets, "0.40.4", true).is_none());
        assert!(select_desktop_update_asset(&assets, "0.40.4", false).is_none());
    }

    #[test]
    fn compare_versions_orders_semver_correctly() {
        assert_eq!(compare_versions("0.37.0", "0.36.6"), 1);
        assert_eq!(compare_versions("v0.36.6", "0.36.6"), 0);
        assert_eq!(compare_versions("0.35.9", "0.36.6"), -1);
    }

    #[test]
    fn diagnose_filter_ssl_detects_netfree_rimon_etrog() {
        assert_eq!(
            diagnose_filter_ssl_error("NetFree root CA untrusted").filter_type,
            "NetFree"
        );
        assert_eq!(
            diagnose_filter_ssl_error("internet-rimon certificate error").filter_type,
            "Rimon"
        );
        assert_eq!(
            diagnose_filter_ssl_error("Etrog SSL proxy").filter_type,
            "Etrog"
        );
    }

    #[test]
    fn verify_ed25519_file_signature_validates_hex_signature() {
        // Deterministic test keypair from fixed seed
        let signing_key = ed25519_dalek::SigningKey::from_bytes(&[7u8; 32]);
        let verifying_key = signing_key.verifying_key();
        use ed25519_dalek::Signer;

        let dir = env::temp_dir().join(format!("tok_updater_sig_{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        let file_path = dir.join("installer.exe");
        let payload = b"MZ-test-installer-payload";
        fs::write(&file_path, payload).unwrap();

        let sig = signing_key.sign(payload);
        let hex_sig: String = sig.to_bytes().iter().map(|b| format!("{b:02x}")).collect();

        assert!(verify_ed25519_file_signature(
            &file_path,
            hex_sig.as_bytes(),
            &verifying_key.to_bytes()
        )
        .unwrap());

        let mut bad_hex = hex_sig.clone();
        bad_hex.replace_range(0..2, if &bad_hex[0..2] == "00" { "ff" } else { "00" });
        assert!(!verify_ed25519_file_signature(
            &file_path,
            bad_hex.as_bytes(),
            &verifying_key.to_bytes()
        )
        .unwrap());

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn extract_version_from_filename_handles_standard_and_offline_names() {
        assert_eq!(
            extract_version_from_filename("TypesetOK-v0.36.6-Setup-x64.exe").as_deref(),
            Some("0.36.6")
        );
        assert_eq!(
            extract_version_from_filename("TypesetOK-v0.37.0-Setup-Offline-x64.exe").as_deref(),
            Some("0.37.0")
        );
        assert_eq!(
            extract_version_from_filename("TypesetOK-1.0.0-beta.1.exe").as_deref(),
            Some("1.0.0-beta.1")
        );
        assert_eq!(
            extract_version_from_filename("TypesetOK-Installer.exe"),
            None
        );
    }

    #[test]
    fn is_valid_pe_installer_checks_magic_bytes_and_min_size() {
        let dir = env::temp_dir().join(format!("tok_updater_pe_{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();

        let valid_path = dir.join("valid.exe");
        let mut valid_buf = vec![0u8; 150 * 1024];
        valid_buf[0] = b'M';
        valid_buf[1] = b'Z';
        fs::write(&valid_path, &valid_buf).unwrap();
        assert!(is_valid_pe_installer(&valid_path));

        let small_path = dir.join("small.exe");
        let mut small_buf = vec![0u8; 50 * 1024];
        small_buf[0] = b'M';
        small_buf[1] = b'Z';
        fs::write(&small_path, &small_buf).unwrap();
        assert!(!is_valid_pe_installer(&small_path));

        let corrupt_path = dir.join("corrupt.exe");
        let corrupt_buf = vec![0u8; 120 * 1024];
        fs::write(&corrupt_path, &corrupt_buf).unwrap();
        assert!(!is_valid_pe_installer(&corrupt_path));

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn portable_zip_validation_requires_typesetok_exe_and_rejects_traversal() {
        let dir = env::temp_dir().join(format!("tok_updater_zip_{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();

        let valid_path = dir.join("portable.zip");
        {
            let file = File::create(&valid_path).unwrap();
            let mut zip = zip::ZipWriter::new(file);
            zip.start_file("TypesetOK.exe", zip::write::SimpleFileOptions::default())
                .unwrap();
            zip.write_all(b"MZ").unwrap();
            zip.finish().unwrap();
        }
        assert!(has_valid_portable_zip(&valid_path));

        let invalid_path = dir.join("unsafe.zip");
        {
            let file = File::create(&invalid_path).unwrap();
            let mut zip = zip::ZipWriter::new(file);
            zip.start_file("../TypesetOK.exe", zip::write::SimpleFileOptions::default())
                .unwrap();
            zip.write_all(b"MZ").unwrap();
            zip.finish().unwrap();
        }
        assert!(!has_valid_portable_zip(&invalid_path));
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn compute_file_sha256_matches_known_digest() {
        let dir = env::temp_dir().join(format!("tok_updater_sha_{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();

        let file_path = dir.join("payload.bin");
        let payload = b"TypesetOK-Smart-Updater-Integrity-Payload";
        fs::write(&file_path, payload).unwrap();

        let hex = compute_file_sha256(&file_path).unwrap();
        assert_eq!(hex.len(), 64);
        let expected: String = Sha256::digest(payload)
            .iter()
            .map(|b| format!("{b:02x}"))
            .collect();
        assert_eq!(hex, expected);

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn calculate_speed_and_eta_computes_expected_values() {
        let (speed, eta) = calculate_speed_and_eta(25 * 1024 * 1024, 50 * 1024 * 1024, 5.0);
        assert_eq!(speed, 5 * 1024 * 1024);
        assert_eq!(eta, 5);
        assert_eq!(calculate_speed_and_eta(0, 100, 0.0), (0, 0));
    }

    #[test]
    fn scan_usb_roots_discovers_hebrew_and_english_folders_and_ranks_newest() {
        let dir = env::temp_dir().join(format!("tok_updater_usb_{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(dir.join("עדכונים 2026")).unwrap();
        fs::create_dir_all(dir.join("ספרי קודש")).unwrap();
        fs::create_dir_all(dir.join("Windows-System32")).unwrap();

        fs::write(
            dir.join("עדכונים 2026")
                .join("TypesetOK-v0.37.0-Setup-Offline-x64.exe"),
            b"MZ",
        )
        .unwrap();
        fs::write(
            dir.join("עדכונים 2026")
                .join("TypesetOK-v0.37.0-Setup-Offline-x64.exe.sig"),
            b"sig",
        )
        .unwrap();
        fs::write(
            dir.join("ספרי קודש")
                .join("TypesetOK-v0.36.6-Setup-x64.exe"),
            b"MZ",
        )
        .unwrap();
        fs::write(
            dir.join("Windows-System32")
                .join("TypesetOK-v9.9.9-Setup-x64.exe"),
            b"MZ",
        )
        .unwrap();
        fs::write(dir.join("unrelated-document.pdf"), b"%PDF").unwrap();

        let found = scan_usb_roots(std::slice::from_ref(&dir), "0.36.6");
        assert_eq!(found.len(), 2);
        assert_eq!(found[0].version.as_deref(), Some("0.37.0"));
        assert!(found[0].is_newer);
        assert!(found[0].is_recommended);
        assert_eq!(found[0].signature_present, Some(true));
        assert_eq!(found[1].version.as_deref(), Some("0.36.6"));
        assert!(found[1].is_current);
        assert!(!found[1].is_recommended);

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn is_safe_external_url_allows_only_http_and_https() {
        assert!(is_safe_external_url(
            "https://github.com/TypesetOK/typesetok"
        ));
        assert!(is_safe_external_url("http://localhost:8080"));
        assert!(!is_safe_external_url("file:///C:/Windows/System32/cmd.exe"));
        assert!(!is_safe_external_url("javascript:alert(1)"));
    }
}
