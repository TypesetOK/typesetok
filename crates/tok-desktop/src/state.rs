use crate::logger::TokLogger;
use crate::plugins::PluginSystem;
use serde::Serialize;
use std::collections::{BTreeMap, HashSet};
use std::env;
use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::atomic::AtomicBool;
use std::sync::{Arc, Condvar, Mutex};
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use tok_engine_service::{write_atomic, WorkspaceSession};

const MAX_SETTING_KEY_LEN: usize = 128;
const MAX_SETTING_VAL_LEN: usize = 2 * 1024 * 1024;
const FORBIDDEN_SETTING_KEYS: &[&str] = &["__proto__", "constructor", "prototype"];
/// Keys holding credentials or bearer tokens; never exposed to the WebView via bootstrap or read_settings.
pub const SECRET_SETTING_KEYS: &[&str] = &[
    "tok_ai_api_key",
    "tok_agent_api_token",
    "tok_translate_api_key",
];

pub fn is_secret_setting_key(key: &str) -> bool {
    SECRET_SETTING_KEYS.contains(&key)
}

#[derive(Debug, Clone, Default)]
pub struct InstallRegistryInfo {
    pub language: Option<String>,
    pub projects_dir: Option<String>,
}

pub fn now_epoch_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

pub fn trace_milestone(enabled: bool, label: &str, epoch_ms: Option<u64>) {
    if !enabled {
        return;
    }
    let ts = epoch_ms.unwrap_or_else(now_epoch_ms);
    let mut out = std::io::stdout().lock();
    let _ = writeln!(out, "[TOK-TRACE] {label} {ts}");
    let _ = out.flush();
}

pub fn trace_memory(enabled: bool, label: &str) {
    if !enabled {
        return;
    }
    if let Some(bytes) = current_process_working_set_bytes() {
        let mut out = std::io::stdout().lock();
        let _ = writeln!(out, "[TOK-MEM] {label} {bytes}");
        let _ = out.flush();
    }
}

#[cfg(windows)]
fn current_process_working_set_bytes() -> Option<u64> {
    use std::mem::size_of;
    use windows_sys::Win32::System::ProcessStatus::{
        K32GetProcessMemoryInfo, PROCESS_MEMORY_COUNTERS,
    };
    use windows_sys::Win32::System::Threading::GetCurrentProcess;

    let mut counters: PROCESS_MEMORY_COUNTERS = unsafe { std::mem::zeroed() };
    counters.cb = size_of::<PROCESS_MEMORY_COUNTERS>() as u32;
    let ok = unsafe {
        K32GetProcessMemoryInfo(
            GetCurrentProcess(),
            &mut counters,
            size_of::<PROCESS_MEMORY_COUNTERS>() as u32,
        )
    };
    if ok != 0 {
        Some(counters.WorkingSetSize as u64)
    } else {
        None
    }
}

#[cfg(not(windows))]
fn current_process_working_set_bytes() -> Option<u64> {
    None
}

#[cfg(windows)]
pub fn read_install_registry() -> InstallRegistryInfo {
    use winreg::enums::{HKEY_CURRENT_USER, HKEY_LOCAL_MACHINE};
    use winreg::RegKey;

    let mut info = InstallRegistryInfo::default();
    for root in [HKEY_CURRENT_USER, HKEY_LOCAL_MACHINE] {
        let hk = RegKey::predef(root);
        if let Ok(sub) = hk.open_subkey("Software\\TypesetOK") {
            if info.language.is_none() {
                if let Ok(lang) = sub.get_value::<String, _>("Language") {
                    let trimmed = lang.trim().to_ascii_lowercase();
                    if trimmed == "he" || trimmed == "en" {
                        info.language = Some(trimmed);
                    }
                }
            }
            if info.projects_dir.is_none() {
                if let Ok(dir) = sub.get_value::<String, _>("ProjectsDir") {
                    let trimmed = dir.trim().to_string();
                    if !trimmed.is_empty() {
                        info.projects_dir = Some(trimmed);
                    }
                }
            }
        }
    }
    info
}

#[cfg(not(windows))]
pub fn read_install_registry() -> InstallRegistryInfo {
    InstallRegistryInfo::default()
}

/// Maps a locale tag or POSIX locale value to `"he"` (Hebrew) or `"en"` (all other languages).
#[allow(dead_code)]
pub fn parse_language_tag(tag: &str) -> &'static str {
    let norm = tag.trim().to_ascii_lowercase().replace('_', "-");
    let base = norm.split(['.', '@', ';']).next().unwrap_or("");
    if base == "he" || base.starts_with("he-") || base == "iw" || base.starts_with("iw-") {
        "he"
    } else {
        "en"
    }
}

/// Detects the OS UI language: returns `"he"` only for Hebrew, `"en"` for English and all other languages.
#[cfg(windows)]
pub fn detect_system_language() -> &'static str {
    use windows_sys::Win32::Globalization::GetUserDefaultUILanguage;
    let lang_id = unsafe { GetUserDefaultUILanguage() };
    if (lang_id & 0x03FF) == 0x0D {
        "he"
    } else {
        "en"
    }
}

#[cfg(not(windows))]
pub fn detect_system_language() -> &'static str {
    for var in ["LC_ALL", "LC_MESSAGES", "LANG"] {
        if let Ok(val) = env::var(var) {
            if !val.trim().is_empty() {
                return parse_language_tag(&val);
            }
        }
    }
    "en"
}

pub fn resolve_user_data_dir(app_data_fallback: Option<PathBuf>) -> PathBuf {
    if let Ok(override_dir) = env::var("TOK_USER_DATA_DIR") {
        let trimmed = override_dir.trim();
        if !trimmed.is_empty() {
            return PathBuf::from(trimmed);
        }
    }
    if let Ok(appdata) = env::var("APPDATA") {
        let trimmed = appdata.trim();
        if !trimmed.is_empty() {
            return PathBuf::from(trimmed).join("TypesetOK");
        }
    }
    app_data_fallback.unwrap_or_else(|| env::temp_dir().join("TypesetOK"))
}

pub fn resolve_projects_dir(reg_dir: Option<&str>, documents_dir: Option<PathBuf>) -> PathBuf {
    if let Some(dir_str) = reg_dir {
        let p = PathBuf::from(dir_str);
        if fs::create_dir_all(&p).is_ok() && p.is_dir() {
            return p;
        }
    }
    let default_dir = documents_dir
        .unwrap_or_else(env::temp_dir)
        .join("TypesetOK");
    let _ = fs::create_dir_all(&default_dir);
    default_dir
}

pub fn is_valid_setting_key(key: &str) -> bool {
    !key.is_empty() && key.len() <= MAX_SETTING_KEY_LEN && !FORBIDDEN_SETTING_KEYS.contains(&key)
}

pub fn is_valid_setting_value(val: &str) -> bool {
    val.len() <= MAX_SETTING_VAL_LEN
}

const SETTINGS_DPAPI_FORMAT: &str = "tok-settings-dpapi-v1";
const SETTINGS_DPAPI_ENTROPY: &[u8] = b"TypesetOK.Settings.v1";

#[cfg(windows)]
fn dpapi_protect(plaintext: &[u8]) -> Result<Vec<u8>, String> {
    use windows_sys::Win32::Foundation::LocalFree;
    use windows_sys::Win32::Security::Cryptography::{
        CryptProtectData, CRYPTPROTECT_UI_FORBIDDEN, CRYPT_INTEGER_BLOB,
    };

    let input = CRYPT_INTEGER_BLOB {
        cbData: u32::try_from(plaintext.len()).map_err(|_| "Settings payload too large")?,
        pbData: plaintext.as_ptr() as *mut u8,
    };
    let entropy = CRYPT_INTEGER_BLOB {
        cbData: SETTINGS_DPAPI_ENTROPY.len() as u32,
        pbData: SETTINGS_DPAPI_ENTROPY.as_ptr() as *mut u8,
    };
    let mut output = CRYPT_INTEGER_BLOB {
        cbData: 0,
        pbData: std::ptr::null_mut(),
    };

    let ok = unsafe {
        CryptProtectData(
            &input,
            std::ptr::null(),
            &entropy,
            std::ptr::null_mut(),
            std::ptr::null(),
            CRYPTPROTECT_UI_FORBIDDEN,
            &mut output,
        )
    };
    if ok == 0 || output.pbData.is_null() {
        return Err("Windows DPAPI CryptProtectData failed".to_string());
    }
    let bytes =
        unsafe { std::slice::from_raw_parts(output.pbData, output.cbData as usize) }.to_vec();
    unsafe {
        LocalFree(output.pbData as *mut _);
    }
    Ok(bytes)
}

#[cfg(windows)]
fn dpapi_unprotect(ciphertext: &[u8]) -> Result<Vec<u8>, String> {
    use windows_sys::Win32::Foundation::LocalFree;
    use windows_sys::Win32::Security::Cryptography::{
        CryptUnprotectData, CRYPTPROTECT_UI_FORBIDDEN, CRYPT_INTEGER_BLOB,
    };

    let input = CRYPT_INTEGER_BLOB {
        cbData: u32::try_from(ciphertext.len()).map_err(|_| "Encrypted settings too large")?,
        pbData: ciphertext.as_ptr() as *mut u8,
    };
    let entropy = CRYPT_INTEGER_BLOB {
        cbData: SETTINGS_DPAPI_ENTROPY.len() as u32,
        pbData: SETTINGS_DPAPI_ENTROPY.as_ptr() as *mut u8,
    };
    let mut output = CRYPT_INTEGER_BLOB {
        cbData: 0,
        pbData: std::ptr::null_mut(),
    };

    let ok = unsafe {
        CryptUnprotectData(
            &input,
            std::ptr::null_mut(),
            &entropy,
            std::ptr::null_mut(),
            std::ptr::null(),
            CRYPTPROTECT_UI_FORBIDDEN,
            &mut output,
        )
    };
    if ok == 0 || output.pbData.is_null() {
        return Err("Windows DPAPI CryptUnprotectData failed".to_string());
    }
    let bytes =
        unsafe { std::slice::from_raw_parts(output.pbData, output.cbData as usize) }.to_vec();
    unsafe {
        LocalFree(output.pbData as *mut _);
    }
    Ok(bytes)
}

pub fn extract_covers_from_recent_projects(raw_json: &str, covers_dir: &Path) -> Option<String> {
    if !raw_json.contains("data:image/") {
        return None;
    }
    let mut val: serde_json::Value = serde_json::from_str(raw_json).ok()?;
    let arr = val.as_array_mut()?;
    let mut changed = false;

    for item in arr.iter_mut() {
        let Some(obj) = item.as_object_mut() else {
            continue;
        };
        let Some(src) = obj
            .get("coverImage")
            .and_then(|v| v.as_str())
            .map(str::to_string)
        else {
            continue;
        };
        let Some(rest) = src.strip_prefix("data:image/") else {
            continue;
        };
        let Some((mime_part, b64_part)) = rest.split_once(";base64,") else {
            continue;
        };
        let ext = match mime_part.trim().to_ascii_lowercase().as_str() {
            "png" => "png",
            "jpeg" | "jpg" => "jpg",
            "webp" => "webp",
            "gif" => "gif",
            _ => continue,
        };
        if b64_part.len() > 6 * 1024 * 1024 {
            continue;
        }
        use base64::Engine as _;
        let Ok(bytes) = base64::engine::general_purpose::STANDARD.decode(b64_part.trim()) else {
            continue;
        };
        if bytes.is_empty() || bytes.len() > 4 * 1024 * 1024 {
            continue;
        }
        use sha2::{Digest, Sha256};
        let mut hasher = Sha256::new();
        hasher.update(&bytes);
        let digest = hasher.finalize();
        let mut hex = String::with_capacity(24);
        for b in digest.iter().take(12) {
            use std::fmt::Write as _;
            let _ = write!(&mut hex, "{b:02x}");
        }
        let file_name = format!("{hex}.{ext}");
        let dest = covers_dir.join(&file_name);
        if !dest.is_file() {
            if fs::create_dir_all(covers_dir).is_err() {
                continue;
            }
            if write_atomic(&dest, &bytes).is_err() {
                continue;
            }
        }
        obj.insert(
            "coverImage".to_string(),
            serde_json::Value::String(crate::assets::tok_asset_cover_url(&file_name)),
        );
        changed = true;
    }

    if changed {
        serde_json::to_string(&val).ok()
    } else {
        None
    }
}

pub struct SettingsStore {
    path: PathBuf,
    covers_dir: PathBuf,
    map: BTreeMap<String, String>,
    dirty: bool,
    flusher_active: bool,
    notify: Arc<(Mutex<bool>, Condvar)>,
}

impl SettingsStore {
    fn populate_from_object(
        map: &mut BTreeMap<String, String>,
        obj: serde_json::Map<String, serde_json::Value>,
    ) {
        for (k, v) in obj {
            if let serde_json::Value::String(s) = v {
                if is_valid_setting_key(&k) && is_valid_setting_value(&s) {
                    map.insert(k, s);
                }
            }
        }
    }

    pub fn load(path: PathBuf) -> Self {
        let mut map = BTreeMap::new();
        let mut migrated_from_plaintext = false;
        if let Ok(raw) = fs::read_to_string(&path) {
            if let Ok(serde_json::Value::Object(obj)) = serde_json::from_str(&raw) {
                let is_dpapi =
                    obj.get("format").and_then(|v| v.as_str()) == Some(SETTINGS_DPAPI_FORMAT);
                if is_dpapi {
                    #[cfg(windows)]
                    {
                        use base64::Engine as _;
                        if let Some(b64) = obj.get("data").and_then(|v| v.as_str()) {
                            match base64::engine::general_purpose::STANDARD
                                .decode(b64)
                                .map_err(|e| format!("base64 decode failed: {e}"))
                                .and_then(|enc| dpapi_unprotect(&enc))
                                .and_then(|dec| {
                                    serde_json::from_slice::<serde_json::Value>(&dec)
                                        .map_err(|e| format!("JSON decode failed: {e}"))
                                }) {
                                Ok(serde_json::Value::Object(inner)) => {
                                    Self::populate_from_object(&mut map, inner);
                                }
                                Ok(_) => {
                                    eprintln!("[TOK-SETTINGS] Decrypted settings payload is not a JSON object");
                                }
                                Err(err) => {
                                    eprintln!("[TOK-SETTINGS] Failed to decrypt DPAPI settings.json: {err}");
                                }
                            }
                        }
                    }
                    #[cfg(not(windows))]
                    {
                        eprintln!("[TOK-SETTINGS] Windows DPAPI settings.json cannot be decrypted on this platform");
                    }
                } else {
                    migrated_from_plaintext = !obj.is_empty();
                    Self::populate_from_object(&mut map, obj);
                }
            }
        }
        let covers_dir = path
            .parent()
            .unwrap_or_else(|| Path::new("."))
            .join("covers");
        let mut extracted_covers = false;
        if let Some(raw_recent) = map.get("tok_recent_projects").cloned() {
            if let Some(rewritten) = extract_covers_from_recent_projects(&raw_recent, &covers_dir) {
                map.insert("tok_recent_projects".to_string(), rewritten);
                extracted_covers = true;
            }
        }
        let store = Self {
            path,
            covers_dir,
            map,
            dirty: false,
            flusher_active: false,
            notify: Arc::new((Mutex::new(false), Condvar::new())),
        };
        #[cfg(windows)]
        if migrated_from_plaintext || extracted_covers {
            if let Err(err) = store.persist_map(&store.map) {
                eprintln!("[TOK-SETTINGS] Failed to migrate settings.json: {err}");
            }
        }
        #[cfg(not(windows))]
        if extracted_covers {
            if let Err(err) = store.persist_map(&store.map) {
                eprintln!("[TOK-SETTINGS] Failed to persist migrated covers: {err}");
            }
        }
        let _ = (migrated_from_plaintext, extracted_covers);
        store
    }

    pub fn spawn_flusher(store_arc: Arc<Mutex<Self>>) {
        let notify = {
            let Ok(mut g) = store_arc.lock() else {
                return;
            };
            g.flusher_active = true;
            Arc::clone(&g.notify)
        };
        std::thread::Builder::new()
            .name("tok-settings-flush".to_string())
            .spawn(move || {
                let (lock, cvar) = &*notify;
                loop {
                    let mut signaled = match lock.lock() {
                        Ok(g) => g,
                        Err(_) => return,
                    };
                    while !*signaled {
                        signaled = match cvar.wait(signaled) {
                            Ok(g) => g,
                            Err(_) => return,
                        };
                    }
                    *signaled = false;
                    drop(signaled);

                    // Coalesce rapid updates (e.g. theme/slider/zoom tweaks) into a single write.
                    std::thread::sleep(Duration::from_millis(250));
                    if let Ok(mut s) = store_arc.lock() {
                        let _ = s.flush_if_dirty();
                    }
                }
            })
            .ok();
    }

    fn mark_dirty(&mut self) -> Result<(), String> {
        self.dirty = true;
        if !self.flusher_active {
            return self.flush_if_dirty();
        }
        let (lock, cvar) = &*self.notify;
        if let Ok(mut signaled) = lock.lock() {
            *signaled = true;
            cvar.notify_one();
        }
        Ok(())
    }

    pub fn flush_if_dirty(&mut self) -> Result<(), String> {
        if !self.dirty {
            return Ok(());
        }
        let snap = self.map.clone();
        self.dirty = false;
        if let Err(e) = self.persist_map(&snap) {
            self.dirty = true;
            return Err(e);
        }
        Ok(())
    }

    pub fn snapshot(&self) -> BTreeMap<String, String> {
        self.map.clone()
    }

    pub fn redacted_snapshot(&self) -> BTreeMap<String, String> {
        self.map
            .iter()
            .filter(|(k, _)| !is_secret_setting_key(k))
            .map(|(k, v)| (k.clone(), v.clone()))
            .collect()
    }

    pub fn set(&mut self, key: String, mut value: String) -> Result<(), String> {
        if !is_valid_setting_key(&key) {
            return Err("Invalid setting key".to_string());
        }
        if !is_valid_setting_value(&value) {
            return Err("Invalid setting value".to_string());
        }
        if key == "tok_recent_projects" {
            if let Some(rewritten) = extract_covers_from_recent_projects(&value, &self.covers_dir) {
                value = rewritten;
            }
        }
        if self.map.get(&key).map(String::as_str) == Some(value.as_str()) {
            return Ok(());
        }
        self.map.insert(key, value);
        self.mark_dirty()
    }

    pub fn set_many(&mut self, entries: BTreeMap<String, String>) -> Result<(), String> {
        for (k, v) in &entries {
            if !is_valid_setting_key(k) {
                return Err(format!("Invalid setting key: {k}"));
            }
            if !is_valid_setting_value(v) {
                return Err(format!("Invalid setting value for key: {k}"));
            }
        }
        let mut changed = false;
        for (k, mut v) in entries {
            if k == "tok_recent_projects" {
                if let Some(rewritten) = extract_covers_from_recent_projects(&v, &self.covers_dir) {
                    v = rewritten;
                }
            }
            if self.map.get(&k).map(String::as_str) != Some(v.as_str()) {
                self.map.insert(k, v);
                changed = true;
            }
        }
        if changed {
            return self.mark_dirty();
        }
        Ok(())
    }

    pub fn remove(&mut self, key: &str) -> Result<(), String> {
        if !is_valid_setting_key(key) {
            return Err("Invalid setting key".to_string());
        }
        if self.map.remove(key).is_some() {
            return self.mark_dirty();
        }
        Ok(())
    }

    fn persist_map(&self, map: &BTreeMap<String, String>) -> Result<(), String> {
        let json = serde_json::to_vec(map).map_err(|e| e.to_string())?;
        #[cfg(windows)]
        {
            use base64::Engine as _;
            let protected = dpapi_protect(&json)?;
            let envelope = serde_json::json!({
                "format": SETTINGS_DPAPI_FORMAT,
                "data": base64::engine::general_purpose::STANDARD.encode(protected),
            });
            let out = serde_json::to_vec(&envelope).map_err(|e| e.to_string())?;
            write_atomic(&self.path, &out).map_err(|e| e.to_string())
        }
        #[cfg(not(windows))]
        {
            write_atomic(&self.path, &json).map_err(|e| e.to_string())
        }
    }
}

pub struct PathPolicy {
    projects_dir: PathBuf,
    authorized_paths: HashSet<PathBuf>,
    authorized_dirs: HashSet<PathBuf>,
    authorized_update_paths: HashSet<PathBuf>,
}

fn is_windows_verbatim_drive_path(s: &str) -> bool {
    let bytes = s.as_bytes();
    (s.starts_with(r"\\?\") || s.starts_with("//?/"))
        && bytes.len() >= 7
        && bytes[4].is_ascii_alphabetic()
        && bytes[5] == b':'
        && (bytes[6] == b'\\' || bytes[6] == b'/')
}

/// Strips Windows' local verbatim drive prefix (`\\?\C:\...` -> `C:\...`) for UI-facing paths.
pub fn strip_verbatim_prefix(path: &Path) -> String {
    let s = path.to_string_lossy();
    if is_windows_verbatim_drive_path(&s) {
        s[4..].to_string()
    } else {
        s.into_owned()
    }
}

fn is_unc_path(path: &Path) -> bool {
    let s = path.to_string_lossy();
    // Local verbatim drive paths (`\\?\C:\...`) are returned by `fs::canonicalize` on Windows
    // and are not UNC network paths. `\\?\UNC\...`, `\\.\...`, and `\\server\share` remain blocked.
    if is_windows_verbatim_drive_path(&s) {
        return false;
    }
    s.starts_with(r"\\") || s.starts_with("//")
}

fn normalize_path(path: &Path) -> Result<PathBuf, String> {
    if is_unc_path(path) {
        return Err("UNC network paths are blocked by PathPolicy".to_string());
    }
    Ok(fs::canonicalize(path).unwrap_or_else(|_| {
        if let Some(parent) = path.parent() {
            if let Ok(canon_parent) = fs::canonicalize(parent) {
                if let Some(name) = path.file_name() {
                    return canon_parent.join(name);
                }
            }
        }
        path.to_path_buf()
    }))
}

impl PathPolicy {
    pub fn new(projects_dir: PathBuf) -> Self {
        Self {
            projects_dir: normalize_path(&projects_dir).unwrap_or(projects_dir),
            authorized_paths: HashSet::new(),
            authorized_dirs: HashSet::new(),
            authorized_update_paths: HashSet::new(),
        }
    }

    pub fn projects_dir(&self) -> &Path {
        &self.projects_dir
    }

    pub fn authorize_path(&mut self, path: &Path) {
        if let Ok(norm) = normalize_path(path) {
            self.authorized_paths.insert(norm);
        }
    }

    pub fn authorize_dir(&mut self, path: &Path) {
        if let Ok(norm) = normalize_path(path) {
            self.authorized_dirs.insert(norm);
        }
    }

    pub fn authorize_update_path(&mut self, path: &Path) {
        if let Ok(norm) = normalize_path(path) {
            self.authorized_update_paths.insert(norm);
        }
    }

    pub fn assert_authorized(&self, path: &Path) -> Result<PathBuf, String> {
        let norm = normalize_path(path)?;
        if norm.starts_with(&self.projects_dir) || self.authorized_paths.contains(&norm) {
            return Ok(norm);
        }
        if self.authorized_dirs.iter().any(|dir| norm.starts_with(dir)) {
            return Ok(norm);
        }
        Err(format!("Access denied for path: {}", path.display()))
    }

    pub fn assert_authorized_update(&self, path: &Path) -> Result<PathBuf, String> {
        let norm = normalize_path(path)?;
        if self.authorized_update_paths.contains(&norm) {
            return Ok(norm);
        }
        Err(format!("Access denied for update path: {}", path.display()))
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BootstrapPayload {
    pub platform: &'static str,
    pub install_language: Option<String>,
    pub startup_file: Option<String>,
    pub startup_action: Option<String>,
    pub settings: BTreeMap<String, String>,
    pub capabilities: Vec<&'static str>,
}

pub const SUPPORTED_CAPABILITIES: &[&str] = &[
    "sendCommand",
    "onEvent",
    "renderPdf",
    "renderPdfPreview",
    "renderHtml",
    "getRecentLogs",
    "openLogsFolder",
    "cleanOldLogs",
    "setLogRetention",
    "getStartupHealth",
    "acknowledgeStartupHealth",
    "logClientError",
    "getDiagnosticLogText",
    "checkForUpdates",
    "openReleaseUrl",
    "downloadUpdate",
    "onUpdateDownloadProgress",
    "applyUpdate",
    "startUpdaterWindow",
    "inspectOfflineUpdate",
    "scanUsbUpdates",
    "getPlugins",
    "listPrepressPlugins",
    "runPrepressPlugins",
    "togglePlugin",
    "openPluginsFolder",
    "reloadPlugins",
    "getPluginSystemStatus",
    "setPluginSafeMode",
    "saveDocument",
    "openDocument",
    "closeDocument",
    "printDocument",
    "getPathVolumeInfo",
    "resolveRecentDocument",
    "renameDocumentFile",
    "getProjectsDir",
    "saveDraftRecovery",
    "loadDraftRecovery",
    "clearDraftRecovery",
    "typesetDocument",
    "runPreflight",
    "applyPreflightWaivers",
    "inspectFont",
    "installFont",
    "listUserFonts",
    "listSystemFonts",
    "configureHeadingNumbering",
    "reorderHeading",
    "insertHeading",
    "deleteHeading",
    "recalculateHeadingNumbers",
    "insertDedicationSection",
    "insertDividerSection",
    "insertTocSection",
    "insertIndexAppendix",
    "openExternal",
    "getAppInfo",
    "showSaveDialog",
    "showOpenDialog",
    "showImportDialog",
    "showImportManyDialog",
    "showImportFolderDialog",
    "scanImportFolder",
    "listLocalOrnaments",
    "importLocalOrnament",
    "importImageAsset",
    "zayitGetStatus",
    "getSystemReport",
    "getStartupFile",
    "getStartupAction",
    "readImportFile",
    "importDocxFile",
    "decompressRaw",
    "closeWindow",
    "minimizeWindow",
    "maximizeWindow",
    "isMaximized",
    "quitApp",
    "onOpenFile",
    "readSettings",
    "setSetting",
    "setSettings",
    "removeSetting",
    "vocalizeText",
    "stripNikud",
    "vocalizeWordCandidates",
    "translateGetConfig",
    "translateTestConnection",
    "translateText",
    "translateParagraphs",
    "translateDocxFile",
    "translatePdfFile",
    "otzariaGetStatus",
    "otzariaOpenLink",
    "otzariaResolveRef",
    "otzariaBrowsePortable",
    "aiGetConfig",
    "aiTestConnection",
    "aiRunTask",
    "aiGetCapabilities",
    "aiValidateIr",
    "aiPlanCommands",
    "aiRunTaskStream",
    "aiPlanCommandsStream",
    "aiRunTool",
    "aiOnStream",
    "aiCancel",
    "agentApiGetStatus",
    "agentApiConfigure",
    "agentApiRotateToken",
    "agentApiUpdateSnapshot",
    "agentApiRespondWriteApproval",
    "agentApiRevokeApproval",
    "agentApiGetAuditLog",
];

pub struct AppState {
    pub session: Arc<Mutex<WorkspaceSession>>,
    pub settings: Arc<Mutex<SettingsStore>>,
    pub paths: Mutex<PathPolicy>,
    pub plugins: Arc<Mutex<PluginSystem>>,
    pub logger: Arc<TokLogger>,
    pub startup_health: Mutex<Option<crate::logger::StartupHealthReport>>,
    pub agent_api: crate::agent_api::AgentApiServer,
    pub ai_cancels: Mutex<std::collections::HashMap<String, futures_util::future::AbortHandle>>,
    pub is_dirty: AtomicBool,
    pub latest_typeset_seq: Arc<std::sync::atomic::AtomicU64>,
    pub startup_file: Option<String>,
    pub startup_action: Option<String>,
    pub install_language: Option<String>,
    pub user_data_dir: PathBuf,
    pub fonts_dir: PathBuf,
    pub draft_recovery_path: PathBuf,
    pub active_file_lock: Mutex<Option<tok_storage::TokFileLock>>,
    pub trace_mode: Option<String>,
    pub latest_pdf_preview: Mutex<Option<Vec<u8>>>,
}

impl AppState {
    pub fn trace_enabled(&self) -> bool {
        self.trace_mode.is_some()
    }

    pub fn trace_exit(&self) -> bool {
        self.trace_mode.as_deref() == Some("exit")
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn settings_store_roundtrip_and_validation() {
        let dir = env::temp_dir().join(format!("tok_desktop_settings_{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        let path = dir.join("settings.json");

        let mut store = SettingsStore::load(path.clone());
        store.set("tok_lang".to_string(), "he".to_string()).unwrap();
        assert!(store
            .set("__proto__".to_string(), "bad".to_string())
            .is_err());

        let reloaded = SettingsStore::load(path);
        assert_eq!(
            reloaded.snapshot().get("tok_lang").map(String::as_str),
            Some("he")
        );

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn settings_store_redacts_secret_keys() {
        let dir = env::temp_dir().join(format!("tok_desktop_secrets_{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        let path = dir.join("settings.json");

        let mut store = SettingsStore::load(path);
        store
            .set("tok_ai_model".to_string(), "gpt-4o-mini".to_string())
            .unwrap();
        store
            .set("tok_ai_api_key".to_string(), "sk-live-secret".to_string())
            .unwrap();
        store
            .set("tok_agent_api_token".to_string(), "deadbeef".to_string())
            .unwrap();

        let raw = store.snapshot();
        assert!(raw.contains_key("tok_ai_api_key"));
        assert!(raw.contains_key("tok_agent_api_token"));

        let redacted = store.redacted_snapshot();
        assert_eq!(
            redacted.get("tok_ai_model").map(String::as_str),
            Some("gpt-4o-mini")
        );
        assert!(!redacted.contains_key("tok_ai_api_key"));
        assert!(!redacted.contains_key("tok_agent_api_token"));

        let _ = fs::remove_dir_all(&dir);
    }

    #[cfg(windows)]
    #[test]
    fn settings_store_encrypts_with_dpapi_and_migrates_plaintext() {
        let dir = env::temp_dir().join(format!("tok_desktop_dpapi_{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        let path = dir.join("settings.json");

        // Seed legacy plaintext JSON
        fs::write(
            &path,
            r#"{"tok_lang":"he","tok_ai_api_key":"sk-legacy-secret"}"#,
        )
        .unwrap();

        // Loading migrates plaintext to DPAPI envelope on disk
        let store = SettingsStore::load(path.clone());
        assert_eq!(
            store.snapshot().get("tok_lang").map(String::as_str),
            Some("he")
        );
        assert_eq!(
            store.snapshot().get("tok_ai_api_key").map(String::as_str),
            Some("sk-legacy-secret")
        );

        let disk_raw = fs::read_to_string(&path).unwrap();
        assert!(disk_raw.contains(SETTINGS_DPAPI_FORMAT));
        assert!(!disk_raw.contains("sk-legacy-secret"));
        assert!(!disk_raw.contains("tok_ai_api_key"));

        // Reloading decrypts identically
        let reloaded = SettingsStore::load(path);
        assert_eq!(
            reloaded
                .snapshot()
                .get("tok_ai_api_key")
                .map(String::as_str),
            Some("sk-legacy-secret")
        );
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn path_policy_enforces_projects_dir_and_dialog_authorization() {
        let dir = env::temp_dir().join(format!("tok_desktop_paths_{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        let projects = dir.join("projects");
        let outside = dir.join("outside");
        fs::create_dir_all(&projects).unwrap();
        fs::create_dir_all(&outside).unwrap();

        let mut policy = PathPolicy::new(projects.clone());
        let inside_file = projects.join("book.tok");
        assert!(policy.assert_authorized(&inside_file).is_ok());

        let outside_file = outside.join("secret.tok");
        let sibling_file = outside.join("other.tok");
        assert!(policy.assert_authorized(&outside_file).is_err());

        policy.authorize_path(&outside_file);
        assert!(policy.assert_authorized(&outside_file).is_ok());
        assert!(policy.assert_authorized(&sibling_file).is_err());

        policy.authorize_dir(&outside);
        assert!(policy.assert_authorized(&sibling_file).is_ok());

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn path_policy_allows_windows_verbatim_drive_paths_and_blocks_unc() {
        let dir = env::temp_dir().join(format!("tok_desktop_verbatim_{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        let projects = dir.join("projects");
        fs::create_dir_all(&projects).unwrap();

        let policy = PathPolicy::new(projects.clone());
        let file = projects.join("book.tok");
        let canonical_file = normalize_path(&file).unwrap();
        assert!(policy.assert_authorized(&canonical_file).is_ok());

        // Simulated Windows verbatim local drive paths must not be flagged as UNC.
        let verbatim_local = Path::new(r"\\?\C:\Users\Test\Documents\TypesetOK Projects\book.tok");
        assert!(!is_unc_path(verbatim_local));
        assert_eq!(
            strip_verbatim_prefix(verbatim_local),
            r"C:\Users\Test\Documents\TypesetOK Projects\book.tok"
        );
        assert!(!is_unc_path(Path::new(r"//?/C:/Users/Test/book.tok")));
        assert_eq!(
            strip_verbatim_prefix(Path::new(r"//?/C:/Users/Test/book.tok")),
            r"C:/Users/Test/book.tok"
        );

        // Real UNC, verbatim UNC, and device namespace paths remain blocked.
        for blocked in [
            r"\\server\share\book.tok",
            r"//server/share/book.tok",
            r"\\?\UNC\server\share\book.tok",
            r"\\?\unc\server\share\book.tok",
            r"//?/UNC/server/share/book.tok",
            r"\\.\PIPE\secret",
            r"\\?\GLOBALROOT\Device\Harddisk0\DR0",
        ] {
            let p = Path::new(blocked);
            assert!(is_unc_path(p), "Expected UNC block for: {blocked}");
            assert!(
                policy.assert_authorized(p).is_err(),
                "Expected PathPolicy rejection for: {blocked}"
            );
        }

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn parse_language_tag_maps_only_hebrew_to_he_and_others_to_en() {
        for tag in ["he", "HE", "he-IL", "he_IL.UTF-8", "iw", "iw-IL"] {
            assert_eq!(parse_language_tag(tag), "he", "expected he for {tag}");
        }
        for tag in [
            "",
            "en",
            "en-US",
            "fr-FR",
            "ru_RU.UTF-8",
            "ar-SA",
            "de",
            "es-ES",
            "C",
            "POSIX",
        ] {
            assert_eq!(parse_language_tag(tag), "en", "expected en for {tag}");
        }
    }
}
