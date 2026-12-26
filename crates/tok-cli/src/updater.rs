use base64::Engine;
use ed25519_dalek::{Signature, Verifier, VerifyingKey};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::env;
use std::fs::{self, File};
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

const REPO_OWNER: &str = "TypesetOK";
const REPO_NAME: &str = "typesetok";
const CHECK_INTERVAL_SECS: u64 = 24 * 60 * 60;
const REQUEST_TIMEOUT_SECS: u64 = 8;
const DOWNLOAD_TIMEOUT_SECS: u64 = 120;
const MAX_CLI_ARCHIVE_BYTES: u64 = 128 * 1024 * 1024;
const MAX_SIG_BYTES: usize = 4096;
const CURRENT_VERSION: &str = env!("CARGO_PKG_VERSION");

#[derive(Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct UpdateState {
    #[serde(default)]
    last_checked_unix: u64,
    #[serde(default)]
    last_attempt_unix: u64,
    #[serde(default)]
    latest_known_version: Option<String>,
    #[serde(default)]
    last_updated_to: Option<String>,
    #[serde(default)]
    last_error: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CliUpdateCheck {
    pub has_update: bool,
    pub current_version: String,
    pub latest_version: String,
    pub release_url: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub download_url: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub download_file_name: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub download_sha256: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CliUpdateOutcome {
    pub updated: bool,
    pub current_version: String,
    pub latest_version: String,
    pub message: String,
}

fn now_unix_secs() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

fn state_file_path() -> PathBuf {
    #[cfg(windows)]
    {
        if let Ok(local_app_data) = env::var("LOCALAPPDATA") {
            let trimmed = local_app_data.trim();
            if !trimmed.is_empty() {
                return PathBuf::from(trimmed)
                    .join("TypesetOK")
                    .join("tok-cli-update-state.json");
            }
        }
    }
    #[cfg(not(windows))]
    {
        if let Ok(xdg_state) = env::var("XDG_STATE_HOME") {
            let trimmed = xdg_state.trim();
            if !trimmed.is_empty() {
                return PathBuf::from(trimmed)
                    .join("typesetok")
                    .join("tok-cli-update-state.json");
            }
        }
        if let Ok(home) = env::var("HOME") {
            let trimmed = home.trim();
            if !trimmed.is_empty() {
                return PathBuf::from(trimmed)
                    .join(".local")
                    .join("state")
                    .join("typesetok")
                    .join("tok-cli-update-state.json");
            }
        }
    }
    env::temp_dir().join("tok-cli-update-state.json")
}

fn load_state() -> UpdateState {
    let path = state_file_path();
    let Ok(bytes) = fs::read(&path) else {
        return UpdateState::default();
    };
    serde_json::from_slice(&bytes).unwrap_or_default()
}

fn save_state(state: &UpdateState) {
    let path = state_file_path();
    if let Some(parent) = path.parent() {
        let _ = fs::create_dir_all(parent);
    }
    if let Ok(json) = serde_json::to_vec_pretty(state) {
        let _ = fs::write(&path, json);
    }
}

fn old_binary_path(exe_path: &Path) -> PathBuf {
    let mut os = exe_path.as_os_str().to_os_string();
    os.push(".old");
    PathBuf::from(os)
}

fn new_binary_path(exe_path: &Path) -> PathBuf {
    let mut os = exe_path.as_os_str().to_os_string();
    os.push(".new");
    PathBuf::from(os)
}

/// Remove any leftover `.old` executable from a previous self-update.
pub fn cleanup_old_binary() {
    let Ok(exe) = env::current_exe() else {
        return;
    };
    let old = old_binary_path(&exe);
    if old.exists() {
        let _ = fs::remove_file(&old);
    }
}

fn is_auto_update_disabled() -> bool {
    match env::var("TOK_CLI_NO_AUTO_UPDATE") {
        Ok(val) => {
            let v = val.trim().to_ascii_lowercase();
            matches!(v.as_str(), "1" | "true" | "yes" | "on")
        }
        Err(_) => false,
    }
}

/// Trigger a detached, silent background update check at most once every 24 hours.
/// Never blocks the caller and never writes to stdout/stderr.
pub fn maybe_trigger_background_update(command: &str) {
    if is_auto_update_disabled() {
        return;
    }
    if matches!(
        command,
        "self-update"
            | "update"
            | "check-update"
            | "mcp"
            | "worker"
            | "render-pdf"
            | "verify-determinism"
            | "benchmark-typeset"
            | "help"
            | "-h"
            | "--help"
            | "version"
            | "--version"
            | "-V"
    ) {
        return;
    }

    let now = now_unix_secs();
    let mut state = load_state();
    let last_activity = state.last_checked_unix.max(state.last_attempt_unix);
    if now.saturating_sub(last_activity) < CHECK_INTERVAL_SECS {
        return;
    }

    state.last_attempt_unix = now;
    save_state(&state);

    let Ok(exe) = env::current_exe() else {
        return;
    };
    let mut cmd = Command::new(exe);
    cmd.arg("self-update")
        .arg("--auto")
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null());

    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }

    let _ = cmd.spawn();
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

fn is_safe_external_url(url: &str) -> bool {
    let lower = url.trim().to_ascii_lowercase();
    lower.starts_with("https://") || lower.starts_with("http://")
}

fn is_safe_release_asset_url(url: &str) -> bool {
    url.trim()
        .starts_with("https://github.com/TypesetOK/typesetok/releases/download/")
}

fn expected_cli_asset_name(version: &str) -> String {
    #[cfg(all(windows, target_arch = "x86_64"))]
    {
        format!("tok-cli-v{version}-windows-x64.zip")
    }
    #[cfg(not(all(windows, target_arch = "x86_64")))]
    {
        format!(
            "tok-cli-v{version}-{}-{}.zip",
            env::consts::OS,
            env::consts::ARCH
        )
    }
}

fn build_http_agent(timeout_secs: u64) -> ureq::Agent {
    let tls_config = ureq::tls::TlsConfig::builder()
        .provider(ureq::tls::TlsProvider::NativeTls)
        .root_certs(ureq::tls::RootCerts::PlatformVerifier)
        .build();
    let config = ureq::Agent::config_builder()
        .tls_config(tls_config)
        .timeout_global(Some(Duration::from_secs(timeout_secs)))
        .user_agent(format!("TypesetOK-CLI/{CURRENT_VERSION}"))
        .build();
    ureq::Agent::new_with_config(config)
}

pub fn check_for_updates() -> CliUpdateCheck {
    let releases_page = format!("https://github.com/{REPO_OWNER}/{REPO_NAME}/releases");
    let api_url = format!("https://api.github.com/repos/{REPO_OWNER}/{REPO_NAME}/releases/latest");
    let agent = build_http_agent(REQUEST_TIMEOUT_SECS);

    let mut resp = match agent
        .get(&api_url)
        .header("Accept", "application/vnd.github+json")
        .call()
    {
        Ok(r) => r,
        Err(e) => {
            return CliUpdateCheck {
                has_update: false,
                current_version: CURRENT_VERSION.to_string(),
                latest_version: CURRENT_VERSION.to_string(),
                release_url: releases_page,
                download_url: None,
                download_file_name: None,
                download_sha256: None,
                error: Some(e.to_string()),
            };
        }
    };

    let body_text = match resp.body_mut().read_to_string() {
        Ok(s) => s,
        Err(e) => {
            return CliUpdateCheck {
                has_update: false,
                current_version: CURRENT_VERSION.to_string(),
                latest_version: CURRENT_VERSION.to_string(),
                release_url: releases_page,
                download_url: None,
                download_file_name: None,
                download_sha256: None,
                error: Some(e.to_string()),
            };
        }
    };

    let json: serde_json::Value = match serde_json::from_str(&body_text) {
        Ok(v) => v,
        Err(e) => {
            return CliUpdateCheck {
                has_update: false,
                current_version: CURRENT_VERSION.to_string(),
                latest_version: CURRENT_VERSION.to_string(),
                release_url: releases_page,
                download_url: None,
                download_file_name: None,
                download_sha256: None,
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
        !latest_version.is_empty() && compare_versions(&latest_version, CURRENT_VERSION) > 0;
    let release_url = json
        .get("html_url")
        .and_then(|v| v.as_str())
        .filter(|u| is_safe_external_url(u))
        .map(|s| s.to_string())
        .unwrap_or(releases_page);

    let expected_name = expected_cli_asset_name(&latest_version);
    let selected_asset = json
        .get("assets")
        .and_then(|v| v.as_array())
        .and_then(|assets| {
            assets.iter().find(|asset| {
                let name = asset.get("name").and_then(|v| v.as_str()).unwrap_or("");
                let url = asset
                    .get("browser_download_url")
                    .and_then(|v| v.as_str())
                    .unwrap_or("");
                name.eq_ignore_ascii_case(&expected_name) && is_safe_release_asset_url(url)
            })
        });

    let download_url = selected_asset
        .and_then(|a| a.get("browser_download_url").and_then(|v| v.as_str()))
        .filter(|u| is_safe_release_asset_url(u))
        .map(str::to_string);
    let download_file_name = selected_asset
        .and_then(|a| a.get("name").and_then(|v| v.as_str()))
        .map(str::to_string);
    let download_sha256 = selected_asset
        .and_then(|a| a.get("digest").and_then(|v| v.as_str()))
        .and_then(|d| d.strip_prefix("sha256:"))
        .filter(|hex| hex.len() == 64 && hex.bytes().all(|b| b.is_ascii_hexdigit()))
        .map(|hex| hex.to_ascii_lowercase());

    CliUpdateCheck {
        has_update,
        current_version: CURRENT_VERSION.to_string(),
        latest_version: if latest_version.is_empty() {
            CURRENT_VERSION.to_string()
        } else {
            latest_version
        },
        release_url,
        download_url,
        download_file_name,
        download_sha256,
        error: None,
    }
}

fn download_and_verify_zip(
    download_url: &str,
    expected_sha256: &str,
    dest_zip: &Path,
) -> Result<(), String> {
    if !is_safe_release_asset_url(download_url) {
        return Err("Untrusted download URL".to_string());
    }

    let agent = build_http_agent(DOWNLOAD_TIMEOUT_SECS);
    let mut resp = agent
        .get(download_url)
        .call()
        .map_err(|e| format!("Download failed: {e}"))?;

    let mut reader = resp.body_mut().as_reader();
    let mut file = File::create(dest_zip).map_err(|e| format!("Failed to create temp zip: {e}"))?;
    let mut hasher = Sha256::new();
    let mut buf = [0u8; 65536];
    let mut total: u64 = 0;

    loop {
        let n = reader
            .read(&mut buf)
            .map_err(|e| format!("Download read error: {e}"))?;
        if n == 0 {
            break;
        }
        total = total.saturating_add(n as u64);
        if total > MAX_CLI_ARCHIVE_BYTES {
            return Err("Downloaded archive exceeds maximum allowed size".to_string());
        }
        hasher.update(&buf[..n]);
        file.write_all(&buf[..n])
            .map_err(|e| format!("Failed to write temp zip: {e}"))?;
    }
    file.flush()
        .map_err(|e| format!("Failed to flush temp zip: {e}"))?;

    let actual_sha256: String = hasher
        .finalize()
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect();
    if !actual_sha256.eq_ignore_ascii_case(expected_sha256) {
        return Err(format!(
            "SHA-256 mismatch (expected {expected_sha256}, got {actual_sha256})"
        ));
    }

    if let Some(pubkey_raw) = option_env!("TOK_UPDATER_PUBKEY") {
        if !pubkey_raw.trim().is_empty() {
            let sig_url = format!("{download_url}.sig");
            if !is_safe_release_asset_url(&sig_url) {
                let _ = fs::remove_file(dest_zip);
                return Err("Untrusted signature URL".to_string());
            }
            let mut sig_resp = agent.get(&sig_url).call().map_err(|e| {
                let _ = fs::remove_file(dest_zip);
                format!("Failed to download update signature (.sig): {e}")
            })?;
            let mut sig_buf = Vec::new();
            sig_resp
                .body_mut()
                .as_reader()
                .take((MAX_SIG_BYTES + 1) as u64)
                .read_to_end(&mut sig_buf)
                .map_err(|e| {
                    let _ = fs::remove_file(dest_zip);
                    format!("Failed to read update signature (.sig): {e}")
                })?;
            if sig_buf.len() > MAX_SIG_BYTES {
                let _ = fs::remove_file(dest_zip);
                return Err("Update signature (.sig) exceeds maximum allowed size".to_string());
            }
            let pubkey = decode_ed25519_pubkey(pubkey_raw).inspect_err(|_| {
                let _ = fs::remove_file(dest_zip);
            })?;
            if let Err(e) = verify_ed25519_file_signature(dest_zip, &sig_buf, &pubkey) {
                let _ = fs::remove_file(dest_zip);
                return Err(e);
            }
        }
    }

    Ok(())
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

fn verify_ed25519_file_signature(
    file_path: &Path,
    sig_bytes_raw: &[u8],
    pubkey_bytes: &[u8; 32],
) -> Result<(), String> {
    let verifying_key = VerifyingKey::from_bytes(pubkey_bytes)
        .map_err(|e| format!("Invalid Ed25519 public key: {e}"))?;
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
                .map_err(|e| format!("Invalid base64 signature: {e}"))?;
            decoded
                .try_into()
                .map_err(|_| "Decoded signature is not 64 bytes".to_string())?
        }
    };
    let signature = Signature::from_bytes(&sig_bytes);
    let data =
        fs::read(file_path).map_err(|e| format!("Failed to read file for verification: {e}"))?;
    verifying_key
        .verify(&data, &signature)
        .map_err(|_| "Ed25519 signature verification failed".to_string())
}

fn extract_cli_binary_from_zip(zip_path: &Path, dest_bin: &Path) -> Result<(), String> {
    let file = File::open(zip_path).map_err(|e| format!("Failed to open zip: {e}"))?;
    let mut archive =
        zip::ZipArchive::new(file).map_err(|e| format!("Invalid zip archive: {e}"))?;

    let target_name = if cfg!(windows) {
        "tok-cli.exe"
    } else {
        "tok-cli"
    };

    for i in 0..archive.len() {
        let mut entry = archive
            .by_index(i)
            .map_err(|e| format!("Failed to read zip entry: {e}"))?;
        let Some(enclosed) = entry.enclosed_name() else {
            continue;
        };
        let Some(file_name) = enclosed.file_name().and_then(|n| n.to_str()) else {
            continue;
        };
        if !file_name.eq_ignore_ascii_case(target_name) {
            continue;
        }

        const MAX_CLI_BINARY_BYTES: u64 = 150 * 1024 * 1024;
        let mut out =
            File::create(dest_bin).map_err(|e| format!("Failed to create new binary: {e}"))?;
        let mut limited = (&mut entry).take(MAX_CLI_BINARY_BYTES + 1);
        let copied = std::io::copy(&mut limited, &mut out)
            .map_err(|e| format!("Failed to extract binary: {e}"))?;
        if copied > MAX_CLI_BINARY_BYTES {
            let _ = fs::remove_file(dest_bin);
            return Err("Extracted CLI binary exceeds maximum allowed size".to_string());
        }
        out.flush()
            .map_err(|e| format!("Failed to flush new binary: {e}"))?;

        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let mut perms = fs::metadata(dest_bin)
                .map_err(|e| format!("Failed to read extracted binary metadata: {e}"))?
                .permissions();
            perms.set_mode(0o755);
            fs::set_permissions(dest_bin, perms)
                .map_err(|e| format!("Failed to set executable permissions: {e}"))?;
        }

        #[cfg(windows)]
        {
            let mut magic = [0u8; 2];
            let mut check_f =
                File::open(dest_bin).map_err(|e| format!("Failed to verify new binary: {e}"))?;
            check_f
                .read_exact(&mut magic)
                .map_err(|e| format!("New binary is truncated: {e}"))?;
            if &magic != b"MZ" {
                return Err("Extracted binary is not a valid Windows executable".to_string());
            }
        }

        return Ok(());
    }

    Err(format!("Archive does not contain {target_name}"))
}

fn swap_current_executable(new_bin: &Path) -> Result<(), String> {
    let current_exe =
        env::current_exe().map_err(|e| format!("Cannot locate current executable: {e}"))?;
    let old_bin = old_binary_path(&current_exe);

    if old_bin.exists() {
        let _ = fs::remove_file(&old_bin);
    }

    fs::rename(&current_exe, &old_bin)
        .map_err(|e| format!("Failed to stage old executable: {e}"))?;

    if let Err(e) = fs::rename(new_bin, &current_exe) {
        let _ = fs::rename(&old_bin, &current_exe);
        return Err(format!("Failed to install new executable: {e}"));
    }

    Ok(())
}

pub fn perform_self_update() -> Result<CliUpdateOutcome, String> {
    let mut state = load_state();
    let now = now_unix_secs();
    let check = check_for_updates();

    if let Some(err) = check.error {
        state.last_checked_unix = now;
        state.last_error = Some(err.clone());
        save_state(&state);
        return Err(err);
    }

    state.last_checked_unix = now;
    state.latest_known_version = Some(check.latest_version.clone());

    if !check.has_update {
        state.last_error = None;
        save_state(&state);
        return Ok(CliUpdateOutcome {
            updated: false,
            current_version: check.current_version.clone(),
            latest_version: check.latest_version,
            message: format!("tok-cli {} is already up to date", check.current_version),
        });
    }

    let download_url = check
        .download_url
        .as_deref()
        .ok_or_else(|| "No matching release asset found for this platform".to_string())?;
    let expected_sha256 = check
        .download_sha256
        .as_deref()
        .ok_or_else(|| "Release asset is missing SHA-256 digest".to_string())?;

    let current_exe =
        env::current_exe().map_err(|e| format!("Cannot locate current executable: {e}"))?;
    let temp_zip = env::temp_dir().join(format!(
        "tok-cli-update-{}-{}.zip",
        check.latest_version,
        std::process::id()
    ));
    let staged_new = new_binary_path(&current_exe);

    let result = (|| -> Result<(), String> {
        download_and_verify_zip(download_url, expected_sha256, &temp_zip)?;
        extract_cli_binary_from_zip(&temp_zip, &staged_new)?;
        swap_current_executable(&staged_new)?;
        Ok(())
    })();

    let _ = fs::remove_file(&temp_zip);
    if staged_new.exists() {
        let _ = fs::remove_file(&staged_new);
    }

    match result {
        Ok(()) => {
            state.last_updated_to = Some(check.latest_version.clone());
            state.last_error = None;
            save_state(&state);
            Ok(CliUpdateOutcome {
                updated: true,
                current_version: check.current_version,
                latest_version: check.latest_version.clone(),
                message: format!("Updated tok-cli to {}", check.latest_version),
            })
        }
        Err(e) => {
            state.last_error = Some(e.clone());
            save_state(&state);
            Err(e)
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use ed25519_dalek::{Signer, SigningKey};

    #[test]
    fn test_ed25519_signature_verification_raw_hex_base64() {
        let seed = [42u8; 32];
        let signing_key = SigningKey::from_bytes(&seed);
        let pubkey_bytes = signing_key.verifying_key().to_bytes();

        let dir = std::env::temp_dir().join(format!("tok-cli-sig-test-{}", std::process::id()));
        let _ = fs::create_dir_all(&dir);
        let file_path = dir.join("payload.zip");
        let payload = b"TypesetOK CLI release payload";
        fs::write(&file_path, payload).unwrap();

        let sig = signing_key.sign(payload);
        let raw_sig = sig.to_bytes();
        let hex_sig: String = raw_sig.iter().map(|b| format!("{b:02x}")).collect();
        let b64_sig = base64::engine::general_purpose::STANDARD.encode(raw_sig);

        let hex_pub: String = pubkey_bytes.iter().map(|b| format!("{b:02x}")).collect();
        let b64_pub = base64::engine::general_purpose::STANDARD.encode(pubkey_bytes);
        assert_eq!(decode_ed25519_pubkey(&hex_pub).unwrap(), pubkey_bytes);
        assert_eq!(decode_ed25519_pubkey(&b64_pub).unwrap(), pubkey_bytes);

        assert!(verify_ed25519_file_signature(&file_path, &raw_sig, &pubkey_bytes).is_ok());
        assert!(
            verify_ed25519_file_signature(&file_path, hex_sig.as_bytes(), &pubkey_bytes).is_ok()
        );
        assert!(
            verify_ed25519_file_signature(&file_path, b64_sig.as_bytes(), &pubkey_bytes).is_ok()
        );

        // Tampered payload must fail verification
        fs::write(&file_path, b"Tampered payload").unwrap();
        assert!(verify_ed25519_file_signature(&file_path, &raw_sig, &pubkey_bytes).is_err());

        let _ = fs::remove_dir_all(&dir);
    }
}
