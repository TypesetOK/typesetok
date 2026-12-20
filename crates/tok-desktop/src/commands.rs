use crate::fonts;
use crate::plugins::{LoadedPlugin, PluginSystemStatus};
use crate::state::{trace_milestone, AppState};
use crate::updater::{
    self, ApplyUpdateResult, DownloadUpdateResult, OfflineUpdateCandidate, UpdateCheckResult,
};
use base64::Engine;
use flate2::read::DeflateDecoder;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::BTreeMap;
use std::fs;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::sync::atomic::Ordering;
use std::sync::Arc;
use tauri::{AppHandle, Manager, State, WebviewWindow};
use tauri_plugin_dialog::DialogExt;
use tauri_plugin_opener::OpenerExt;
use tok_engine_service::{write_atomic, PdfRenderRequest, PreflightRequest};
use zip::ZipArchive;

const MAX_DECOMPRESSED_BYTES: u64 = 64 * 1024 * 1024;

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SuccessResponse {
    pub success: bool,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SaveDocumentResponse {
    pub success: bool,
    pub file_path: String,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MaximizeResponse {
    pub success: bool,
    pub is_maximized: bool,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct IsMaximizedResponse {
    pub is_maximized: bool,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AppInfoResponse {
    pub version: &'static str,
    pub name: &'static str,
    pub repo_url: &'static str,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TypesetResponse {
    pub success: bool,
    pub pages: Value,
    pub preflight: Option<Value>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PreflightResponse {
    pub success: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub report: Option<Value>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DialogFilter {
    pub name: String,
    pub extensions: Vec<String>,
}

#[derive(Debug, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct DialogOptions {
    pub default_path: Option<String>,
    pub filters: Option<Vec<DialogFilter>>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SaveDocumentPayload {
    pub document: Value,
    pub file_path: String,
    pub assets_from: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TypesetPayload {
    pub document: Option<Value>,
    pub input_path: Option<String>,
    pub assets_from: Option<String>,
    pub with_preflight: Option<bool>,
    pub incremental: Option<bool>,
    pub modified_node_id: Option<tok_core::NodeId>,
    /// Active 0-based viewport page index for filtering off-screen glyph arrays.
    pub viewport_page: Option<usize>,
    /// Number of pages around `viewport_page` to keep full glyph arrays for (default 3).
    pub viewport_radius: Option<usize>,
    /// Export format id (`pdfx1a`, `pdfx4`, `pdf`) the print check is evaluated against.
    pub preflight_standard: Option<String>,
    /// Whether the print check assumes bleed (the export dialog's bleed switch).
    pub preflight_bleed: Option<bool>,
}

#[derive(Debug, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct RenderPdfOptions {
    pub format: Option<String>,
    pub color_profile: Option<String>,
    pub bleed: Option<bool>,
    pub crop_marks: Option<bool>,
    pub registration_marks: Option<bool>,
    /// First and last page to export (1-based, inclusive); both missing exports every page.
    pub page_from: Option<usize>,
    pub page_to: Option<usize>,
    pub imposition_booklet: Option<bool>,
    pub imposition_rtl: Option<bool>,
    pub imposition_creep_pt: Option<f32>,
    pub rendering_intent: Option<String>,
    pub external_icc_base64: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RenderPayload {
    pub input_path: Option<String>,
    pub document: Option<Value>,
    pub output_path: Option<String>,
    pub options: Option<RenderPdfOptions>,
    pub assets_from: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PreflightPayload {
    pub document: Option<Value>,
    pub input_path: Option<String>,
    pub assets_from: Option<String>,
    pub standard: Option<String>,
    pub bleed: Option<bool>,
    #[serde(default)]
    pub color_profile: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StartupTimings {
    pub nav_start: Option<f64>,
    pub html_loaded: Option<f64>,
    pub script_start: Option<f64>,
    pub dcl_start: Option<f64>,
    pub ui_built: Option<f64>,
    pub dom_content_loaded: Option<f64>,
    pub fcp: Option<f64>,
}

fn json_value_to_string(v: &Value) -> Result<String, String> {
    match v {
        Value::String(s) => Ok(s.clone()),
        other => serde_json::to_string(other).map_err(|e| e.to_string()),
    }
}

fn optional_fonts_dir(dir: &Path) -> Option<PathBuf> {
    if dir.is_dir() {
        Some(dir.to_path_buf())
    } else {
        None
    }
}

fn authorize_read_path(state: &AppState, raw: &str) -> Result<PathBuf, String> {
    let p = PathBuf::from(raw);
    let paths = state.paths.lock().map_err(|_| "PathPolicy lock poisoned")?;
    paths.assert_authorized(&p)
}

#[tauri::command]
pub fn tok_read_settings(state: State<'_, AppState>) -> Result<BTreeMap<String, String>, String> {
    let guard = state
        .settings
        .lock()
        .map_err(|_| "Settings lock poisoned".to_string())?;
    Ok(guard.redacted_snapshot())
}

fn should_refresh_jumplist_key(key: &str) -> bool {
    matches!(key, "tok_recent_projects" | "tok_language" | "language")
}

fn trigger_jumplist_refresh(snapshot: BTreeMap<String, String>, install_lang: Option<String>) {
    crate::jumplist::refresh_jump_list_async(snapshot, install_lang);
}

fn validate_setting_entry(key: &str, value: &str) -> Result<(), String> {
    match key {
        crate::agent_api::SETTING_AGENT_TOKEN => Err(
            "Agent API token cannot be overwritten directly via settings; use the token rotation command."
                .to_string(),
        ),
        "otzaria_bridge_url" if !value.trim().is_empty() => {
            crate::otzaria::validate_bridge_url(value).map(|_| ())
        }
        "otzaria_portable_path" if !value.trim().is_empty() => {
            crate::otzaria::validate_portable_exe_path(value).map(|_| ())
        }
        _ => Ok(()),
    }
}

#[tauri::command]
pub fn tok_set_setting(
    state: State<'_, AppState>,
    key: String,
    value: String,
) -> Result<SuccessResponse, String> {
    validate_setting_entry(&key, &value)?;
    let mut guard = state
        .settings
        .lock()
        .map_err(|_| "Settings lock poisoned".to_string())?;
    let should_refresh = should_refresh_jumplist_key(&key);
    guard.set(key, value)?;
    if should_refresh {
        trigger_jumplist_refresh(guard.snapshot(), state.install_language.clone());
    }
    Ok(SuccessResponse { success: true })
}

#[tauri::command]
pub fn tok_set_settings(
    state: State<'_, AppState>,
    entries: BTreeMap<String, String>,
) -> Result<SuccessResponse, String> {
    for (k, v) in &entries {
        validate_setting_entry(k, v)?;
    }
    let mut guard = state
        .settings
        .lock()
        .map_err(|_| "Settings lock poisoned".to_string())?;
    let should_refresh = entries.keys().any(|k| should_refresh_jumplist_key(k));
    guard.set_many(entries)?;
    if should_refresh {
        trigger_jumplist_refresh(guard.snapshot(), state.install_language.clone());
    }
    Ok(SuccessResponse { success: true })
}

#[tauri::command]
pub fn tok_remove_setting(
    state: State<'_, AppState>,
    key: String,
) -> Result<SuccessResponse, String> {
    let mut guard = state
        .settings
        .lock()
        .map_err(|_| "Settings lock poisoned".to_string())?;
    let should_refresh = should_refresh_jumplist_key(&key);
    guard.remove(&key)?;
    if should_refresh {
        trigger_jumplist_refresh(guard.snapshot(), state.install_language.clone());
    }
    Ok(SuccessResponse { success: true })
}

#[tauri::command]
pub fn tok_get_app_info() -> AppInfoResponse {
    AppInfoResponse {
        version: env!("CARGO_PKG_VERSION"),
        name: "TypesetOK",
        repo_url: "https://github.com/TypesetOK/TypesetOK",
    }
}

#[tauri::command]
pub fn tok_get_projects_dir(state: State<'_, AppState>) -> Result<String, String> {
    let guard = state
        .paths
        .lock()
        .map_err(|_| "PathPolicy lock poisoned".to_string())?;
    Ok(guard.projects_dir().to_string_lossy().into_owned())
}

#[tauri::command]
pub fn tok_get_startup_file(state: State<'_, AppState>) -> Option<String> {
    state.startup_file.clone()
}

#[tauri::command]
pub fn tok_get_startup_action(state: State<'_, AppState>) -> Option<String> {
    state.startup_action.clone()
}

#[tauri::command]
pub fn tok_open_external(app: AppHandle, url: String) -> Result<(), String> {
    let trimmed = url.trim();
    let allowed = trimmed.starts_with("https://")
        || trimmed.starts_with("http://")
        || trimmed.starts_with("mailto:");
    if !allowed {
        return Err("Blocked unsupported external URL scheme".to_string());
    }
    app.opener()
        .open_url(trimmed, None::<&str>)
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn tok_close_window(window: WebviewWindow) -> Result<(), String> {
    window.close().map_err(|e| e.to_string())
}

#[tauri::command]
pub fn tok_minimize_window(window: WebviewWindow) -> Result<(), String> {
    window.minimize().map_err(|e| e.to_string())
}

#[tauri::command]
pub fn tok_maximize_window(window: WebviewWindow) -> Result<MaximizeResponse, String> {
    let currently_max = window.is_maximized().map_err(|e| e.to_string())?;
    if currently_max {
        window.unmaximize().map_err(|e| e.to_string())?;
    } else {
        window.maximize().map_err(|e| e.to_string())?;
    }
    let is_maximized = window.is_maximized().unwrap_or(!currently_max);
    Ok(MaximizeResponse {
        success: true,
        is_maximized,
    })
}

#[tauri::command]
pub fn tok_is_maximized(window: WebviewWindow) -> Result<IsMaximizedResponse, String> {
    let is_maximized = window.is_maximized().map_err(|e| e.to_string())?;
    Ok(IsMaximizedResponse { is_maximized })
}

#[tauri::command]
pub fn tok_quit_app(app: AppHandle) {
    app.exit(0);
}

#[tauri::command]
pub async fn tok_show_open_dialog(
    app: AppHandle,
    state: State<'_, AppState>,
    options: Option<DialogOptions>,
) -> Result<Option<String>, String> {
    let projects_dir = {
        let guard = state
            .paths
            .lock()
            .map_err(|_| "PathPolicy lock poisoned".to_string())?;
        guard.projects_dir().to_path_buf()
    };

    let picked = tauri::async_runtime::spawn_blocking(move || {
        let mut builder = app.dialog().file().set_directory(&projects_dir);
        if let Some(opts) = options {
            if let Some(filters) = opts.filters {
                for f in filters {
                    let ext_refs: Vec<&str> = f.extensions.iter().map(|s| s.as_str()).collect();
                    builder = builder.add_filter(&f.name, &ext_refs);
                }
            }
        }
        builder.blocking_pick_file()
    })
    .await
    .map_err(|e| e.to_string())?;

    if let Some(fp) = picked {
        let path = fp.into_path().map_err(|e| e.to_string())?;
        let mut guard = state
            .paths
            .lock()
            .map_err(|_| "PathPolicy lock poisoned".to_string())?;
        guard.authorize_path(&path);
        let lower_ext = path
            .extension()
            .and_then(|e| e.to_str())
            .map(|s| s.to_ascii_lowercase())
            .unwrap_or_default();
        if matches!(
            lower_ext.as_str(),
            "exe" | "zip" | "msi" | "appimage" | "dmg" | "deb"
        ) {
            guard.authorize_update_path(&path);
        }
        Ok(Some(path.to_string_lossy().into_owned()))
    } else {
        Ok(None)
    }
}

fn default_import_filters() -> Vec<DialogFilter> {
    let filter = |name: &str, exts: &[&str]| DialogFilter {
        name: name.to_string(),
        extensions: exts.iter().map(|e| e.to_string()).collect(),
    };
    vec![
        filter(
            "כל המסמכים הנתמכים (*.docx, *.md, *.txt, *.tag)",
            &["docx", "md", "markdown", "txt", "tag"],
        ),
        filter("מסמכי Microsoft Word (*.docx)", &["docx"]),
        filter("מסמכי Markdown (*.md, *.markdown)", &["md", "markdown"]),
        filter("קובצי טקסט פשוט (*.txt)", &["txt"]),
        filter("קובצי תגיות (*.tag)", &["tag"]),
    ]
}

#[tauri::command]
pub async fn tok_show_import_dialog(
    app: AppHandle,
    state: State<'_, AppState>,
    options: Option<DialogOptions>,
) -> Result<Option<String>, String> {
    let has_filters = options
        .as_ref()
        .and_then(|o| o.filters.as_ref())
        .is_some_and(|f| !f.is_empty());
    let options = if has_filters {
        options
    } else {
        Some(DialogOptions {
            filters: Some(default_import_filters()),
            ..options.unwrap_or_default()
        })
    };
    tok_show_open_dialog(app, state, options).await
}

#[tauri::command]
pub async fn tok_show_import_many_dialog(
    app: AppHandle,
    state: State<'_, AppState>,
    options: Option<DialogOptions>,
) -> Result<Vec<String>, String> {
    let projects_dir = {
        let guard = state
            .paths
            .lock()
            .map_err(|_| "PathPolicy lock poisoned".to_string())?;
        guard.projects_dir().to_path_buf()
    };

    let filters = options
        .and_then(|o| o.filters)
        .filter(|f| !f.is_empty())
        .unwrap_or_else(default_import_filters);

    let picked = tauri::async_runtime::spawn_blocking(move || {
        let mut builder = app.dialog().file().set_directory(&projects_dir);
        for f in filters {
            let ext_refs: Vec<&str> = f.extensions.iter().map(|s| s.as_str()).collect();
            builder = builder.add_filter(&f.name, &ext_refs);
        }
        builder.blocking_pick_files()
    })
    .await
    .map_err(|e| e.to_string())?;

    let mut out = Vec::new();
    if let Some(files) = picked {
        let mut guard = state
            .paths
            .lock()
            .map_err(|_| "PathPolicy lock poisoned".to_string())?;
        for fp in files {
            if let Ok(path) = fp.into_path() {
                guard.authorize_path(&path);
                out.push(path.to_string_lossy().into_owned());
            }
        }
    }
    Ok(out)
}

#[tauri::command]
pub async fn tok_show_import_folder_dialog(
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<Option<String>, String> {
    let projects_dir = {
        let guard = state
            .paths
            .lock()
            .map_err(|_| "PathPolicy lock poisoned".to_string())?;
        guard.projects_dir().to_path_buf()
    };

    let picked = tauri::async_runtime::spawn_blocking(move || {
        app.dialog()
            .file()
            .set_directory(&projects_dir)
            .blocking_pick_folder()
    })
    .await
    .map_err(|e| e.to_string())?;

    if let Some(fp) = picked {
        let path = fp.into_path().map_err(|e| e.to_string())?;
        let mut guard = state
            .paths
            .lock()
            .map_err(|_| "PathPolicy lock poisoned".to_string())?;
        guard.authorize_dir(&path);
        Ok(Some(path.to_string_lossy().into_owned()))
    } else {
        Ok(None)
    }
}

#[tauri::command]
pub async fn tok_scan_import_folder(
    state: State<'_, AppState>,
    folder_path: String,
    recursive: Option<bool>,
) -> Result<Vec<Value>, String> {
    let root_dir = authorize_read_path(&state, &folder_path)?;
    let recurse = recursive.unwrap_or(true);
    let scanned: Vec<(std::path::PathBuf, String, String, u64, u64, String)> =
        tauri::async_runtime::spawn_blocking(move || {
            if !root_dir.is_dir() {
                return Err(format!("Folder does not exist: {}", root_dir.display()));
            }
            const MAX_SCANNED_FILES: usize = 10_000;
            let mut results = Vec::new();
            let mut queue = std::collections::VecDeque::new();
            queue.push_back(root_dir.clone());

            while let Some(dir) = queue.pop_front() {
                let entries = match fs::read_dir(&dir) {
                    Ok(e) => e,
                    Err(_) => continue,
                };
                for entry in entries.flatten() {
                    let path = entry.path();
                    let sym_meta = match fs::symlink_metadata(&path) {
                        Ok(m) => m,
                        Err(_) => continue,
                    };
                    if sym_meta.file_type().is_symlink() {
                        continue;
                    }
                    if path.is_dir() {
                        if recurse {
                            if let Ok(canon) = fs::canonicalize(&path) {
                                if canon.starts_with(&root_dir) {
                                    queue.push_back(canon);
                                }
                            }
                        }
                        continue;
                    }
                    if !path.is_file() {
                        continue;
                    }
                    if let Ok(canon_file) = fs::canonicalize(&path) {
                        if !canon_file.starts_with(&root_dir) {
                            continue;
                        }
                    }
                    let ext = path
                        .extension()
                        .and_then(|s| s.to_str())
                        .map(|s| s.to_ascii_lowercase())
                        .unwrap_or_default();
                    if !matches!(ext.as_str(), "docx" | "md" | "markdown" | "txt" | "tag") {
                        continue;
                    }
                    let file_name = path
                        .file_name()
                        .and_then(|s| s.to_str())
                        .unwrap_or("")
                        .to_string();
                    // Skip Office temporary lock files (e.g. ~$document.docx)
                    if file_name.starts_with("~$") {
                        continue;
                    }
                    let rel = path
                        .strip_prefix(&root_dir)
                        .unwrap_or(&path)
                        .to_string_lossy()
                        .replace('\\', "/");
                    let meta = fs::metadata(&path).ok();
                    let size = meta.as_ref().map(|m| m.len()).unwrap_or(0);
                    let modified_ms = meta
                        .and_then(|m| m.modified().ok())
                        .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
                        .map(|d| d.as_millis() as u64)
                        .unwrap_or(0);

                    results.push((path, file_name, rel, size, modified_ms, ext));
                    if results.len() >= MAX_SCANNED_FILES {
                        return Ok(results);
                    }
                }
            }
            Ok(results)
        })
        .await
        .map_err(|e| e.to_string())??;

    let mut guard = state
        .paths
        .lock()
        .map_err(|_| "PathPolicy lock poisoned".to_string())?;
    let mut out = Vec::with_capacity(scanned.len());
    for (path, file_name, rel, size, modified_ms, ext) in scanned {
        guard.authorize_path(&path);
        out.push(json!({
            "fileName": file_name,
            "filePath": path.to_string_lossy().into_owned(),
            "relativePath": rel,
            "size": size,
            "modifiedMs": modified_ms,
            "ext": ext,
        }));
    }
    Ok(out)
}

#[tauri::command]
pub async fn tok_show_save_dialog(
    app: AppHandle,
    state: State<'_, AppState>,
    options: Option<DialogOptions>,
) -> Result<Option<String>, String> {
    let projects_dir = {
        let guard = state
            .paths
            .lock()
            .map_err(|_| "PathPolicy lock poisoned".to_string())?;
        guard.projects_dir().to_path_buf()
    };

    let picked = tauri::async_runtime::spawn_blocking(move || {
        let mut builder = app.dialog().file().set_directory(&projects_dir);
        if let Some(opts) = options {
            if let Some(def) = opts.default_path {
                let def_path = PathBuf::from(&def);
                if def_path.components().count() <= 1 {
                    builder = builder.set_file_name(&def);
                } else {
                    if let Some(parent) = def_path.parent() {
                        if parent.is_dir() {
                            builder = builder.set_directory(parent);
                        }
                    }
                    if let Some(name) = def_path.file_name().and_then(|n| n.to_str()) {
                        builder = builder.set_file_name(name);
                    }
                }
            }
            if let Some(filters) = opts.filters {
                for f in filters {
                    let ext_refs: Vec<&str> = f.extensions.iter().map(|s| s.as_str()).collect();
                    builder = builder.add_filter(&f.name, &ext_refs);
                }
            }
        }
        builder.blocking_save_file()
    })
    .await
    .map_err(|e| e.to_string())?;

    if let Some(fp) = picked {
        let path = fp.into_path().map_err(|e| e.to_string())?;
        let mut guard = state
            .paths
            .lock()
            .map_err(|_| "PathPolicy lock poisoned".to_string())?;
        guard.authorize_path(&path);
        Ok(Some(path.to_string_lossy().into_owned()))
    } else {
        Ok(None)
    }
}

#[tauri::command]
pub async fn tok_open_document(
    state: State<'_, AppState>,
    file_path: String,
) -> Result<Value, String> {
    let resolved = authorize_read_path(&state, &file_path)?;
    if !resolved.exists() {
        return Err(format!("File does not exist: {}", resolved.display()));
    }
    let session = Arc::clone(&state.session);
    let fonts_dir = optional_fonts_dir(&state.fonts_dir);

    tauri::async_runtime::spawn_blocking(move || {
        let mut guard = session
            .lock()
            .map_err(|_| "WorkspaceSession lock poisoned".to_string())?;
        let model = guard
            .open_package(&resolved, fonts_dir.as_deref())
            .map_err(|e| e.to_string())?;
        serde_json::to_value(model.root()).map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn tok_save_document(
    state: State<'_, AppState>,
    payload: SaveDocumentPayload,
) -> Result<SaveDocumentResponse, String> {
    let target_path = authorize_read_path(&state, &payload.file_path)?;
    let assets_from = match payload.assets_from.as_deref().filter(|s| !s.is_empty()) {
        Some(raw) => Some(authorize_read_path(&state, raw)?),
        None => None,
    };
    let doc_json = json_value_to_string(&payload.document)?;
    let session = Arc::clone(&state.session);
    let fonts_dir = optional_fonts_dir(&state.fonts_dir);

    tauri::async_runtime::spawn_blocking(move || {
        let mut guard = session
            .lock()
            .map_err(|_| "WorkspaceSession lock poisoned".to_string())?;
        guard
            .save_document_json(
                &doc_json,
                &target_path,
                fonts_dir.as_deref(),
                assets_from.as_deref(),
            )
            .map_err(|e| e.to_string())?;
        Ok(SaveDocumentResponse {
            success: true,
            file_path: target_path.to_string_lossy().into_owned(),
        })
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn tok_typeset_document(
    state: State<'_, AppState>,
    payload: TypesetPayload,
) -> Result<TypesetResponse, String> {
    let input_path = match payload.input_path.as_deref().filter(|s| !s.is_empty()) {
        Some(raw) => Some(authorize_read_path(&state, raw)?),
        None => None,
    };
    let assets_from = match payload.assets_from.as_deref().filter(|s| !s.is_empty()) {
        Some(raw) => Some(authorize_read_path(&state, raw)?),
        None => None,
    };
    let doc_json = match payload.document.as_ref() {
        Some(v) => Some(json_value_to_string(v)?),
        None => None,
    };
    if doc_json.is_none() && input_path.is_none() {
        return Err("Either document or inputPath must be provided for typesetting".to_string());
    }
    let with_preflight = payload.with_preflight.unwrap_or(true);
    let incremental = payload.incremental.unwrap_or(true);
    let modified_node_id = payload.modified_node_id;
    let viewport_page = payload.viewport_page;
    let viewport_radius = payload.viewport_radius.unwrap_or(3);
    let pf_req = PreflightRequest::from_ui_options(
        payload.preflight_standard.as_deref(),
        payload.preflight_bleed,
    );
    let session = Arc::clone(&state.session);
    let fonts_dir = optional_fonts_dir(&state.fonts_dir);

    tauri::async_runtime::spawn_blocking(move || {
        let mut guard = session
            .lock()
            .map_err(|_| "WorkspaceSession lock poisoned".to_string())?;
        guard.set_preflight_request(pf_req);
        let mut out = guard
            .typeset_json_or_path_with_mode(
                doc_json.as_deref(),
                input_path.as_deref(),
                fonts_dir.as_deref(),
                assets_from.as_deref(),
                with_preflight,
                incremental,
                modified_node_id,
            )
            .map_err(|e| e.to_string())?;
        if let Some(center) = viewport_page {
            let min_p = center.saturating_sub(viewport_radius);
            let max_p = center.saturating_add(viewport_radius);
            for (idx, page) in out.pages.iter_mut().enumerate() {
                if idx < min_p || idx > max_p {
                    for frame in &mut page.frames {
                        for line in &mut frame.lines {
                            line.glyphs.clear();
                        }
                    }
                }
            }
        }
        let pages = serde_json::to_value(out.pages).map_err(|e| e.to_string())?;
        let preflight = out
            .preflight
            .map(serde_json::to_value)
            .transpose()
            .map_err(|e| e.to_string())?;
        Ok(TypesetResponse {
            success: true,
            pages,
            preflight,
        })
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn tok_render_pdf(
    state: State<'_, AppState>,
    payload: RenderPayload,
) -> Result<String, String> {
    let output_raw = payload
        .output_path
        .as_deref()
        .filter(|s| !s.is_empty())
        .ok_or_else(|| "outputPath must be provided".to_string())?;
    let output_path = authorize_read_path(&state, output_raw)?;
    let input_path = match payload.input_path.as_deref().filter(|s| !s.is_empty()) {
        Some(raw) => Some(authorize_read_path(&state, raw)?),
        None => None,
    };
    let assets_from = match payload.assets_from.as_deref().filter(|s| !s.is_empty()) {
        Some(raw) => Some(authorize_read_path(&state, raw)?),
        None => None,
    };
    let doc_json = match payload.document.as_ref() {
        Some(v) => Some(json_value_to_string(v)?),
        None => None,
    };
    let opts = payload.options.unwrap_or_default();
    let external_icc_bytes = opts.external_icc_base64.as_deref().and_then(|b64| {
        base64::engine::general_purpose::STANDARD
            .decode(b64.trim())
            .ok()
    });
    let req = PdfRenderRequest::from_ui_options(
        opts.format.as_deref(),
        opts.color_profile.as_deref(),
        opts.bleed,
        opts.crop_marks,
        opts.registration_marks,
    )
    .with_page_range(opts.page_from, opts.page_to)
    .with_prepress_options(
        opts.imposition_booklet,
        opts.imposition_rtl,
        opts.imposition_creep_pt,
        opts.rendering_intent.as_deref(),
        external_icc_bytes,
    );
    let session = Arc::clone(&state.session);
    let fonts_dir = optional_fonts_dir(&state.fonts_dir);

    tauri::async_runtime::spawn_blocking(move || {
        let mut guard = session
            .lock()
            .map_err(|_| "WorkspaceSession lock poisoned".to_string())?;
        guard
            .render_pdf_from_json_or_path(
                doc_json.as_deref(),
                input_path.as_deref(),
                &output_path,
                fonts_dir.as_deref(),
                assets_from.as_deref(),
                &req,
            )
            .map_err(|e| e.to_string())?;
        Ok(output_path.to_string_lossy().into_owned())
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Renders the document to PDF in memory and returns it as base64, for the pre-export preview.
/// Nothing is written to disk, so no output path is needed.
#[tauri::command]
pub async fn tok_render_pdf_preview(
    state: State<'_, AppState>,
    payload: RenderPayload,
) -> Result<String, String> {
    let input_path = match payload.input_path.as_deref().filter(|s| !s.is_empty()) {
        Some(raw) => Some(authorize_read_path(&state, raw)?),
        None => None,
    };
    let assets_from = match payload.assets_from.as_deref().filter(|s| !s.is_empty()) {
        Some(raw) => Some(authorize_read_path(&state, raw)?),
        None => None,
    };
    let doc_json = match payload.document.as_ref() {
        Some(v) => Some(json_value_to_string(v)?),
        None => None,
    };
    let opts = payload.options.unwrap_or_default();
    let external_icc_bytes = opts.external_icc_base64.as_deref().and_then(|b64| {
        base64::engine::general_purpose::STANDARD
            .decode(b64.trim())
            .ok()
    });
    let req = PdfRenderRequest::from_ui_options(
        opts.format.as_deref(),
        opts.color_profile.as_deref(),
        opts.bleed,
        opts.crop_marks,
        opts.registration_marks,
    )
    .with_page_range(opts.page_from, opts.page_to)
    .with_prepress_options(
        opts.imposition_booklet,
        opts.imposition_rtl,
        opts.imposition_creep_pt,
        opts.rendering_intent.as_deref(),
        external_icc_bytes,
    );
    let session = Arc::clone(&state.session);
    let fonts_dir = optional_fonts_dir(&state.fonts_dir);

    let bytes = tauri::async_runtime::spawn_blocking(move || {
        let mut guard = session
            .lock()
            .map_err(|_| "WorkspaceSession lock poisoned".to_string())?;
        guard
            .render_pdf_bytes_from_json_or_path(
                doc_json.as_deref(),
                input_path.as_deref(),
                fonts_dir.as_deref(),
                assets_from.as_deref(),
                &req,
            )
            .map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| e.to_string())??;

    let encoded = base64::engine::general_purpose::STANDARD.encode(&bytes);
    if let Ok(mut preview_guard) = state.latest_pdf_preview.lock() {
        *preview_guard = Some(bytes);
    }
    Ok(encoded)
}

#[tauri::command]
pub async fn tok_render_html(
    state: State<'_, AppState>,
    payload: RenderPayload,
) -> Result<String, String> {
    let output_raw = payload
        .output_path
        .as_deref()
        .filter(|s| !s.is_empty())
        .ok_or_else(|| "outputPath must be provided".to_string())?;
    let output_path = authorize_read_path(&state, output_raw)?;
    let input_path = match payload.input_path.as_deref().filter(|s| !s.is_empty()) {
        Some(raw) => Some(authorize_read_path(&state, raw)?),
        None => None,
    };
    let assets_from = match payload.assets_from.as_deref().filter(|s| !s.is_empty()) {
        Some(raw) => Some(authorize_read_path(&state, raw)?),
        None => None,
    };
    let doc_json = match payload.document.as_ref() {
        Some(v) => Some(json_value_to_string(v)?),
        None => None,
    };
    let session = Arc::clone(&state.session);
    let fonts_dir = optional_fonts_dir(&state.fonts_dir);

    tauri::async_runtime::spawn_blocking(move || {
        let mut guard = session
            .lock()
            .map_err(|_| "WorkspaceSession lock poisoned".to_string())?;
        guard
            .render_html_from_json_or_path(
                doc_json.as_deref(),
                input_path.as_deref(),
                &output_path,
                fonts_dir.as_deref(),
                assets_from.as_deref(),
            )
            .map_err(|e| e.to_string())?;
        Ok(output_path.to_string_lossy().into_owned())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn tok_run_preflight(
    state: State<'_, AppState>,
    payload: PreflightPayload,
) -> Result<PreflightResponse, String> {
    let input_path = match payload.input_path.as_deref().filter(|s| !s.is_empty()) {
        Some(raw) => Some(authorize_read_path(&state, raw)?),
        None => None,
    };
    let assets_from = match payload.assets_from.as_deref().filter(|s| !s.is_empty()) {
        Some(raw) => Some(authorize_read_path(&state, raw)?),
        None => None,
    };
    let doc_json = match payload.document.as_ref() {
        Some(v) => Some(json_value_to_string(v)?),
        None => None,
    };
    let mut req = PreflightRequest::from_ui_options(payload.standard.as_deref(), payload.bleed);
    if let Some(prof) = payload.color_profile.as_deref() {
        req = req.with_color_profile(tok_pdf::IccProfileId::from_id_str(prof));
    }
    let session = Arc::clone(&state.session);
    let fonts_dir = optional_fonts_dir(&state.fonts_dir);

    tauri::async_runtime::spawn_blocking(move || {
        let mut guard = session
            .lock()
            .map_err(|_| "WorkspaceSession lock poisoned".to_string())?;
        match guard.run_preflight_from_json_or_path(
            doc_json.as_deref(),
            input_path.as_deref(),
            fonts_dir.as_deref(),
            assets_from.as_deref(),
            &req,
        ) {
            Ok(report) => {
                let val = serde_json::to_value(report).map_err(|e| e.to_string())?;
                Ok(PreflightResponse {
                    success: true,
                    report: Some(val),
                    error: None,
                })
            }
            Err(err) => Ok(PreflightResponse {
                success: false,
                report: None,
                error: Some(err.to_string()),
            }),
        }
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn tok_save_draft_recovery(
    state: State<'_, AppState>,
    snapshot: Value,
) -> Result<SuccessResponse, String> {
    let path = state.draft_recovery_path.clone();
    let json = serde_json::to_string(&snapshot).map_err(|e| e.to_string())?;
    tauri::async_runtime::spawn_blocking(move || {
        write_atomic(&path, json.as_bytes()).map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| e.to_string())??;
    Ok(SuccessResponse { success: true })
}

#[tauri::command]
pub async fn tok_load_draft_recovery(state: State<'_, AppState>) -> Result<Option<Value>, String> {
    let path = state.draft_recovery_path.clone();
    tauri::async_runtime::spawn_blocking(move || {
        if !path.exists() {
            return Ok(None);
        }
        let raw = fs::read_to_string(&path).map_err(|e| e.to_string())?;
        let val = serde_json::from_str(&raw).map_err(|e| e.to_string())?;
        Ok(Some(val))
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn tok_clear_draft_recovery(
    state: State<'_, AppState>,
) -> Result<SuccessResponse, String> {
    let path = state.draft_recovery_path.clone();
    tauri::async_runtime::spawn_blocking(move || {
        if path.exists() {
            let _ = fs::remove_file(&path);
        }
    })
    .await
    .map_err(|e| e.to_string())?;
    Ok(SuccessResponse { success: true })
}

#[tauri::command]
pub fn tok_set_dirty(state: State<'_, AppState>, dirty: bool) -> SuccessResponse {
    state.is_dirty.store(dirty, Ordering::SeqCst);
    SuccessResponse { success: true }
}

#[tauri::command]
pub async fn tok_rename_document_file(
    state: State<'_, AppState>,
    payload: Value,
) -> Result<Value, String> {
    let old_raw = payload
        .get("oldPath")
        .and_then(|v| v.as_str())
        .ok_or_else(|| "Missing oldPath".to_string())?;
    let new_raw = payload
        .get("newPath")
        .and_then(|v| v.as_str())
        .ok_or_else(|| "Missing newPath".to_string())?;
    let resolved_old = authorize_read_path(&state, old_raw)?;
    let resolved_new = authorize_read_path(&state, new_raw)?;

    tauri::async_runtime::spawn_blocking(move || {
        if !resolved_old.exists() {
            return Ok(json!({ "success": false, "error": "Source file does not exist" }));
        }
        if resolved_new.exists() && resolved_old != resolved_new {
            return Ok(json!({ "success": false, "error": "TARGET_EXISTS" }));
        }
        fs::rename(&resolved_old, &resolved_new).map_err(|e| e.to_string())?;
        Ok(json!({
            "success": true,
            "filePath": resolved_new.to_string_lossy().into_owned()
        }))
    })
    .await
    .map_err(|e| e.to_string())?
}

fn read_zip_entry_limited(archive: &mut ZipArchive<fs::File>, name: &str) -> Option<String> {
    let entry = archive.by_name(name).ok()?;
    let mut limited = entry.take(MAX_DECOMPRESSED_BYTES);
    let mut text = String::new();
    limited.read_to_string(&mut text).ok()?;
    Some(text)
}

#[tauri::command]
pub async fn tok_read_import_file(
    state: State<'_, AppState>,
    file_path: String,
) -> Result<Value, String> {
    let resolved = authorize_read_path(&state, &file_path)?;
    tauri::async_runtime::spawn_blocking(move || {
        if !resolved.is_file() {
            return Err(format!(
                "Import file does not exist: {}",
                resolved.display()
            ));
        }
        const MAX_IMPORT_FILE_BYTES: u64 = 128 * 1024 * 1024;
        let meta = fs::metadata(&resolved).map_err(|e| e.to_string())?;
        if meta.len() > MAX_IMPORT_FILE_BYTES {
            return Err(format!(
                "Import file exceeds maximum allowed size of {} MB",
                MAX_IMPORT_FILE_BYTES / (1024 * 1024)
            ));
        }
        let bytes = fs::read(&resolved).map_err(|e| e.to_string())?;
        let ext = resolved
            .extension()
            .and_then(|s| s.to_str())
            .map(|s| s.to_ascii_lowercase())
            .unwrap_or_default();
        let is_binary = ext == "docx";
        if !is_binary && bytes.starts_with(b"PK\x03\x04") {
            return Err(
                "הקובץ הוא ארכיון zip ולא מסמך טקסט. אם זו חבילת פרויקט (.tok), השתמש בפתיחת פרויקט."
                    .to_string(),
            );
        }

        let mut docx_xml: Option<String> = None;
        let mut footnotes_xml: Option<String> = None;
        let mut endnotes_xml: Option<String> = None;
        let mut numbering_xml: Option<String> = None;
        let mut styles_xml: Option<String> = None;

        if is_binary {
            if let Ok(file) = fs::File::open(&resolved) {
                if let Ok(mut archive) = ZipArchive::new(file) {
                    docx_xml = read_zip_entry_limited(&mut archive, "word/document.xml");
                    footnotes_xml = read_zip_entry_limited(&mut archive, "word/footnotes.xml");
                    endnotes_xml = read_zip_entry_limited(&mut archive, "word/endnotes.xml");
                    numbering_xml = read_zip_entry_limited(&mut archive, "word/numbering.xml");
                    styles_xml = read_zip_entry_limited(&mut archive, "word/styles.xml");
                }
            }
        }

        let data_base64 = base64::engine::general_purpose::STANDARD.encode(&bytes);
        let text = docx_xml.clone().or_else(|| {
            if is_binary {
                None
            } else {
                Some(String::from_utf8_lossy(&bytes).into_owned())
            }
        });

        Ok(json!({
            "fileName": resolved.file_name().and_then(|s| s.to_str()).unwrap_or(""),
            "filePath": resolved.to_string_lossy().into_owned(),
            "size": meta.len(),
            "isBinary": is_binary,
            "docxXml": docx_xml,
            "footnotesXml": footnotes_xml,
            "endnotesXml": endnotes_xml,
            "numberingXml": numbering_xml,
            "stylesXml": styles_xml,
            "dataBase64": data_base64,
            "text": text,
        }))
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn tok_decompress_raw(data_base64: String) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let compressed = base64::engine::general_purpose::STANDARD
            .decode(data_base64.trim())
            .map_err(|e| e.to_string())?;
        let decoder = DeflateDecoder::new(&compressed[..]);
        let mut out = Vec::new();
        decoder
            .take(MAX_DECOMPRESSED_BYTES)
            .read_to_end(&mut out)
            .map_err(|e| e.to_string())?;
        Ok(base64::engine::general_purpose::STANDARD.encode(&out))
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn tok_inspect_font(
    state: State<'_, AppState>,
    font_path: String,
) -> Result<Value, String> {
    let resolved = authorize_read_path(&state, &font_path)?;
    tauri::async_runtime::spawn_blocking(move || fonts::inspect_font(&resolved))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn tok_install_font(
    state: State<'_, AppState>,
    font_path: String,
) -> Result<Value, String> {
    let resolved = authorize_read_path(&state, &font_path)?;
    let fonts_dir = state.fonts_dir.clone();
    tauri::async_runtime::spawn_blocking(move || fonts::install_font(&resolved, &fonts_dir))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn tok_list_user_fonts(
    state: State<'_, AppState>,
) -> Result<Vec<fonts::UserFontEntry>, String> {
    let fonts_dir = state.fonts_dir.clone();
    tauri::async_runtime::spawn_blocking(move || fonts::list_user_fonts(&fonts_dir))
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn tok_list_system_fonts() -> Result<Vec<String>, String> {
    tauri::async_runtime::spawn_blocking(fonts::list_system_fonts)
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn tok_get_recent_logs(state: State<'_, AppState>) -> Vec<String> {
    state.logger.get_recent_logs(100)
}

#[tauri::command]
pub fn tok_open_logs_folder(app: AppHandle, state: State<'_, AppState>) -> Result<bool, String> {
    let dir = state.logger.logs_dir();
    let _ = fs::create_dir_all(dir);
    app.opener()
        .open_path(dir.to_string_lossy().into_owned(), None::<&str>)
        .map_err(|e| e.to_string())?;
    Ok(true)
}

#[tauri::command]
pub fn tok_clean_old_logs(state: State<'_, AppState>, days: Option<u64>) -> usize {
    state.logger.clean_old_logs(days)
}

#[tauri::command]
pub fn tok_set_log_retention(state: State<'_, AppState>, days: u64) {
    state.logger.set_retention_days(days);
}

#[tauri::command]
pub async fn tok_get_plugins(state: State<'_, AppState>) -> Result<Vec<LoadedPlugin>, String> {
    let plugins = Arc::clone(&state.plugins);
    tauri::async_runtime::spawn_blocking(move || {
        let guard = plugins
            .lock()
            .map_err(|_| "PluginSystem lock poisoned".to_string())?;
        Ok(guard.discover_plugins())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn tok_list_prepress_plugins(state: State<'_, AppState>) -> Result<Value, String> {
    let session = Arc::clone(&state.session);
    tauri::async_runtime::spawn_blocking(move || {
        let session = session.lock().map_err(|e| e.to_string())?;
        let list = session.plugin_host().list_plugins();
        serde_json::to_value(list).map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn tok_run_prepress_plugins(
    state: State<'_, AppState>,
    doc_json: Value,
) -> Result<Value, String> {
    let session = Arc::clone(&state.session);
    tauri::async_runtime::spawn_blocking(move || {
        let mut root: tok_core::model::DocumentRoot =
            serde_json::from_value(doc_json).map_err(|e| e.to_string())?;
        let session = session.lock().map_err(|e| e.to_string())?;
        let txs = session.plugin_host().run_before_typeset(&mut root);
        Ok(json!({
            "document": root,
            "transactionsCount": txs.len(),
        }))
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn tok_reload_plugins(state: State<'_, AppState>) -> Result<Vec<LoadedPlugin>, String> {
    let plugins = Arc::clone(&state.plugins);
    tauri::async_runtime::spawn_blocking(move || {
        let guard = plugins
            .lock()
            .map_err(|_| "PluginSystem lock poisoned".to_string())?;
        Ok(guard.discover_plugins())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub fn tok_toggle_plugin(
    state: State<'_, AppState>,
    plugin_id: String,
    enabled: bool,
) -> Result<bool, String> {
    let mut guard = state
        .plugins
        .lock()
        .map_err(|_| "PluginSystem lock poisoned".to_string())?;
    guard.toggle_plugin(&plugin_id, enabled)
}

#[tauri::command]
pub fn tok_open_plugins_folder(app: AppHandle, state: State<'_, AppState>) -> Result<bool, String> {
    let dir = {
        let guard = state
            .plugins
            .lock()
            .map_err(|_| "PluginSystem lock poisoned".to_string())?;
        guard.user_plugins_dir().to_path_buf()
    };
    let _ = fs::create_dir_all(&dir);
    app.opener()
        .open_path(dir.to_string_lossy().into_owned(), None::<&str>)
        .map_err(|e| e.to_string())?;
    Ok(true)
}

#[tauri::command]
pub fn tok_get_plugin_system_status(
    state: State<'_, AppState>,
) -> Result<PluginSystemStatus, String> {
    let guard = state
        .plugins
        .lock()
        .map_err(|_| "PluginSystem lock poisoned".to_string())?;
    Ok(guard.get_status())
}

#[tauri::command]
pub fn tok_set_plugin_safe_mode(state: State<'_, AppState>, enabled: bool) -> Result<bool, String> {
    let mut guard = state
        .plugins
        .lock()
        .map_err(|_| "PluginSystem lock poisoned".to_string())?;
    guard.set_safe_mode(enabled)
}

#[tauri::command]
pub async fn tok_check_for_updates() -> UpdateCheckResult {
    updater::check_for_updates(env!("CARGO_PKG_VERSION")).await
}

#[tauri::command]
pub fn tok_open_release_url(app: AppHandle, url: Option<String>) -> Result<(), String> {
    let target = url
        .filter(|u| updater::is_safe_external_url(u))
        .unwrap_or_else(updater::releases_page);
    app.opener()
        .open_url(target, None::<&str>)
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn tok_download_update(
    app: AppHandle,
    state: State<'_, AppState>,
    download_url: String,
    expected_sha256: Option<String>,
) -> Result<DownloadUpdateResult, String> {
    let updates_dir = state.user_data_dir.join("updates");
    let res = updater::download_update(
        &app,
        &download_url,
        expected_sha256.as_deref(),
        &updates_dir,
    )
    .await;
    if res.success {
        if let Some(ref fp) = res.file_path {
            if let Ok(mut paths) = state.paths.lock() {
                paths.authorize_update_path(&PathBuf::from(fp));
            }
        }
    }
    Ok(res)
}

#[derive(Debug, Clone, serde::Deserialize, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdaterWindowTask {
    pub download_url: String,
    pub expected_sha256: Option<String>,
    pub file_name: Option<String>,
    pub file_size: Option<u64>,
    pub latest_version: Option<String>,
    pub theme: Option<String>,
    pub direction: Option<String>,
}

#[tauri::command]
pub fn tok_start_updater_window(
    app: AppHandle,
    state: State<'_, AppState>,
    task: UpdaterWindowTask,
) -> Result<(), String> {
    if !updater::is_safe_release_asset_url(&task.download_url) {
        return Err("כתובת הורדה לא תקינה".to_string());
    }
    if app.get_webview_window("updater").is_none() {
        let task_json = serde_json::to_string(&task).unwrap_or_else(|_| "{}".to_string());
        let init_script = format!("window.__TOK_UPDATE_TASK__ = {task_json};");
        let webview_data_dir = state.user_data_dir.join("EBWebView");
        let _ = std::fs::create_dir_all(&webview_data_dir);

        tauri::WebviewWindowBuilder::new(
            &app,
            "updater",
            tauri::WebviewUrl::App("updater.html".into()),
        )
        .title("TypesetOK - עדכון תוכנה")
        .inner_size(440.0, 210.0)
        .resizable(false)
        .maximizable(false)
        .minimizable(false)
        .decorations(false)
        .shadow(true)
        .center()
        .visible(true)
        .data_directory(webview_data_dir)
        .initialization_script(&init_script)
        .build()
        .map_err(|e| e.to_string())?;
    }
    if let Some(main_win) = app.get_webview_window("main") {
        let _ = main_win.destroy();
    }
    Ok(())
}

#[tauri::command]
pub async fn tok_apply_update(
    app: AppHandle,
    state: State<'_, AppState>,
    file_path: String,
    silent: Option<bool>,
) -> Result<ApplyUpdateResult, String> {
    let resolved = {
        let paths = state
            .paths
            .lock()
            .map_err(|_| "PathPolicy lock poisoned".to_string())?;
        paths.assert_authorized_update(&PathBuf::from(&file_path))?
    };
    let is_silent = silent.unwrap_or(false);
    let is_zip = resolved
        .extension()
        .and_then(|ext| ext.to_str())
        .is_some_and(|ext| ext.eq_ignore_ascii_case("zip"));
    let res = tauri::async_runtime::spawn_blocking(move || {
        updater::apply_installer(&resolved, is_silent)
    })
    .await
    .map_err(|e| e.to_string())?;
    if res.success && (is_silent || is_zip) {
        std::thread::spawn(move || {
            std::thread::sleep(std::time::Duration::from_millis(150));
            app.exit(0);
        });
    }
    Ok(res)
}

#[tauri::command]
pub fn tok_inspect_offline_update(
    state: State<'_, AppState>,
    file_path: String,
) -> Result<Option<OfflineUpdateCandidate>, String> {
    let resolved = {
        let paths = state
            .paths
            .lock()
            .map_err(|_| "PathPolicy lock poisoned".to_string())?;
        paths.assert_authorized_update(&PathBuf::from(&file_path))?
    };
    Ok(updater::inspect_offline_file(
        &resolved,
        env!("CARGO_PKG_VERSION"),
    ))
}

#[tauri::command]
pub async fn tok_scan_usb_updates(
    state: State<'_, AppState>,
) -> Result<Vec<OfflineUpdateCandidate>, String> {
    let candidates = tauri::async_runtime::spawn_blocking(|| {
        updater::scan_usb_drives(env!("CARGO_PKG_VERSION"))
    })
    .await
    .map_err(|e| e.to_string())?;

    if let Ok(mut paths) = state.paths.lock() {
        for cand in &candidates {
            paths.authorize_update_path(&PathBuf::from(&cand.file_path));
        }
    }
    Ok(candidates)
}

fn parse_outline_config(val: Option<&Value>) -> tok_core::outline::OutlineNumberingConfig {
    val.and_then(|v| serde_json::from_value(v.clone()).ok())
        .unwrap_or_else(|| {
            tok_core::outline::OutlineNumberingConfig::torah_default(
                tok_core::numbering::GematriaPunctuation::StandardPunctuation,
            )
        })
}

fn parse_node_id(val: Option<&Value>) -> Option<tok_core::id::NodeId> {
    val.and_then(|v| serde_json::from_value(v.clone()).ok())
}

#[tauri::command]
pub async fn tok_configure_heading_numbering(
    state: State<'_, AppState>,
    config: Value,
) -> Result<Value, String> {
    let session = Arc::clone(&state.session);
    tauri::async_runtime::spawn_blocking(move || {
        let cfg = parse_outline_config(Some(&config));
        let mut session = session.lock().map_err(|e| e.to_string())?;
        if session.document().is_some() {
            let updated = session
                .mutate_outline(|outline| {
                    outline.recalculate_numbers(&cfg);
                    outline.clone()
                })
                .map_err(|e| e.to_string())?;
            Ok(json!({ "success": true, "config": cfg, "outline": updated }))
        } else {
            Ok(json!({ "success": true, "config": cfg }))
        }
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn tok_reorder_heading(
    state: State<'_, AppState>,
    payload: Value,
) -> Result<Value, String> {
    let session = Arc::clone(&state.session);
    tauri::async_runtime::spawn_blocking(move || {
        let node_id = parse_node_id(payload.get("nodeId").or_else(|| payload.get("node_id")))
            .ok_or_else(|| "Missing or invalid nodeId".to_string())?;
        let new_parent_id = parse_node_id(
            payload
                .get("newParentId")
                .or_else(|| payload.get("new_parent_id")),
        );
        let new_index = payload
            .get("newIndex")
            .or_else(|| payload.get("new_index"))
            .and_then(|v| v.as_u64())
            .unwrap_or(0) as usize;
        let cfg = parse_outline_config(payload.get("config"));

        let mut session = session.lock().map_err(|e| e.to_string())?;
        if let Some(outline_val) = payload.get("outline") {
            let mut outline: tok_core::outline::DocumentOutline =
                serde_json::from_value(outline_val.clone()).map_err(|e| e.to_string())?;
            let reordered = outline.reorder_node(node_id, new_parent_id, new_index, Some(&cfg));
            return Ok(json!({ "success": reordered, "outline": outline }));
        }

        let (reordered, updated) = session
            .mutate_outline(|outline| {
                let ok = outline.reorder_node(node_id, new_parent_id, new_index, Some(&cfg));
                (ok, outline.clone())
            })
            .map_err(|e| e.to_string())?;
        Ok(json!({ "success": reordered, "outline": updated }))
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn tok_insert_heading(
    state: State<'_, AppState>,
    payload: Value,
) -> Result<Value, String> {
    let session = Arc::clone(&state.session);
    tauri::async_runtime::spawn_blocking(move || {
        let parent_id = parse_node_id(payload.get("parentId").or_else(|| payload.get("parent_id")));
        let index = payload
            .get("index")
            .and_then(|v| v.as_u64())
            .unwrap_or(usize::MAX as u64) as usize;
        let title = payload
            .get("title")
            .and_then(|v| v.as_str())
            .unwrap_or("כותרת חדשה")
            .to_string();
        let level: tok_core::outline::HierarchyLevel = payload
            .get("level")
            .and_then(|v| serde_json::from_value(v.clone()).ok())
            .unwrap_or(tok_core::outline::HierarchyLevel::Chapter);
        let target_para_id = parse_node_id(
            payload
                .get("targetParagraphId")
                .or_else(|| payload.get("target_paragraph_id")),
        );
        let cfg = parse_outline_config(payload.get("config"));

        let mut node = tok_core::outline::DocumentHierarchyNode::new(level, title);
        if let Some(pid) = target_para_id {
            node = node.with_target_paragraph(pid);
        }
        let node_id = node.id;

        if let Some(outline_val) = payload.get("outline") {
            let mut outline: tok_core::outline::DocumentOutline =
                serde_json::from_value(outline_val.clone()).map_err(|e| e.to_string())?;
            outline.insert_node(parent_id, index, node, Some(&cfg));
            return Ok(json!({ "success": true, "nodeId": node_id, "outline": outline }));
        }

        let mut session = session.lock().map_err(|e| e.to_string())?;
        let updated = session
            .mutate_outline(|outline| {
                outline.insert_node(parent_id, index, node, Some(&cfg));
                outline.clone()
            })
            .map_err(|e| e.to_string())?;
        Ok(json!({ "success": true, "nodeId": node_id, "outline": updated }))
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn tok_delete_heading(
    state: State<'_, AppState>,
    payload: Value,
) -> Result<Value, String> {
    let session = Arc::clone(&state.session);
    tauri::async_runtime::spawn_blocking(move || {
        let node_id = parse_node_id(payload.get("nodeId").or_else(|| payload.get("node_id")))
            .ok_or_else(|| "Missing or invalid nodeId".to_string())?;
        let cfg = parse_outline_config(payload.get("config"));

        if let Some(outline_val) = payload.get("outline") {
            let mut outline: tok_core::outline::DocumentOutline =
                serde_json::from_value(outline_val.clone()).map_err(|e| e.to_string())?;
            let removed = outline.remove_node(node_id, Some(&cfg)).is_some();
            return Ok(json!({ "success": removed, "outline": outline }));
        }

        let mut session = session.lock().map_err(|e| e.to_string())?;
        let (removed, updated) = session
            .mutate_outline(|outline| {
                let ok = outline.remove_node(node_id, Some(&cfg)).is_some();
                (ok, outline.clone())
            })
            .map_err(|e| e.to_string())?;
        Ok(json!({ "success": removed, "outline": updated }))
    })
    .await
    .map_err(|e| e.to_string())?
}

fn recalculate_heading_numbers_sync(
    session_arc: &Arc<Mutex<WorkspaceSession>>,
    payload: Option<Value>,
) -> Result<Value, String> {
    let cfg = parse_outline_config(payload.as_ref().and_then(|p| p.get("config")));
    if let Some(outline_val) = payload.as_ref().and_then(|p| p.get("outline")) {
        let mut outline: tok_core::outline::DocumentOutline =
            serde_json::from_value(outline_val.clone()).map_err(|e| e.to_string())?;
        outline.recalculate_numbers(&cfg);
        return Ok(json!({ "success": true, "outline": outline }));
    }

    let mut session = session_arc.lock().map_err(|e| e.to_string())?;
    if session.document().is_some() {
        let updated = session
            .mutate_outline(|outline| {
                outline.recalculate_numbers(&cfg);
                outline.clone()
            })
            .map_err(|e| e.to_string())?;
        Ok(json!({ "success": true, "outline": updated }))
    } else {
        Ok(json!({ "success": true }))
    }
}

#[tauri::command]
pub async fn tok_recalculate_heading_numbers(
    state: State<'_, AppState>,
    payload: Option<Value>,
) -> Result<Value, String> {
    let session = Arc::clone(&state.session);
    tauri::async_runtime::spawn_blocking(move || {
        recalculate_heading_numbers_sync(&session, payload)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn tok_send_command(state: State<'_, AppState>, cmd: Value) -> Result<Value, String> {
    let session = Arc::clone(&state.session);
    let is_dirty = Arc::clone(&state.is_dirty);
    tauri::async_runtime::spawn_blocking(move || {
        let cmd_name = cmd
            .get("type")
            .or_else(|| cmd.get("cmd"))
            .and_then(|v| v.as_str())
            .unwrap_or("");
        match cmd_name {
            "clear_cache" | "ClearCache" => {
                let mut session = session.lock().map_err(|e| e.to_string())?;
                session.clear_cache();
                Ok(json!({ "success": true, "handled": true, "cmd": cmd_name }))
            }
            "recalculate_outline" | "RecalculateOutline" => {
                recalculate_heading_numbers_sync(&session, cmd.get("payload").cloned())
            }
            "mark_dirty" | "SetDirty" => {
                let dirty = cmd.get("dirty").and_then(|v| v.as_bool()).unwrap_or(true);
                is_dirty.store(dirty, Ordering::SeqCst);
                Ok(json!({ "success": true, "handled": true, "dirty": dirty }))
            }
            _ => Err(format!("Unsupported session command: '{cmd_name}'")),
        }
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn analyze_page_layout(
    state: State<'_, AppState>,
    file_path: String,
    start_page: Option<usize>,
    end_page: Option<usize>,
) -> Result<Value, String> {
    let resolved = authorize_read_path(&state, &file_path)?;
    let start = start_page.unwrap_or(1).max(1);
    let end = end_page.unwrap_or(10).max(start);
    tauri::async_runtime::spawn_blocking(move || {
        tok_engine_service::recommend_layout_from_file(&resolved, start, end)
            .map_err(|e| e.to_string())
            .and_then(|rec| serde_json::to_value(rec).map_err(|e| e.to_string()))
    })
    .await
    .map_err(|e| format!("Layout analysis task failed: {e}"))?
}

#[tauri::command]
pub fn tok_report_startup_trace(
    app: AppHandle,
    state: State<'_, AppState>,
    timings: StartupTimings,
) {
    let enabled = state.trace_enabled();
    if !enabled {
        return;
    }
    let items: [(&str, Option<f64>); 7] = [
        ("renderer-navStart", timings.nav_start),
        ("renderer-htmlLoaded", timings.html_loaded),
        ("renderer-scriptStart", timings.script_start),
        ("renderer-dclStart", timings.dcl_start),
        ("renderer-uiBuilt", timings.ui_built),
        ("renderer-domContentLoaded", timings.dom_content_loaded),
        ("renderer-fcp", timings.fcp),
    ];
    for (label, val) in items {
        if let Some(ms) = val.filter(|v| v.is_finite() && *v > 0.0) {
            trace_milestone(true, label, Some(ms.round() as u64));
        }
    }
    trace_milestone(true, "trace-done", None);
    if state.trace_exit() {
        std::thread::spawn(move || {
            std::thread::sleep(std::time::Duration::from_millis(50));
            if let Some(win) = app.get_webview_window("main") {
                let _ = win.close();
            }
            std::thread::sleep(std::time::Duration::from_millis(250));
            app.exit(0);
        });
    }
}

#[tauri::command]
pub fn tok_insert_dedication_section(
    mut doc_json: Value,
    spec: tok_engine_service::sacred_pages::DedicationSpec,
    insert_index: Option<usize>,
) -> Result<Value, String> {
    let mut root: tok_core::model::DocumentRoot =
        serde_json::from_value(doc_json.take()).map_err(|e| e.to_string())?;
    tok_engine_service::sacred_pages::insert_dedication_section(&mut root, &spec, insert_index);
    serde_json::to_value(root).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn tok_insert_divider_section(
    mut doc_json: Value,
    spec: tok_engine_service::sacred_pages::DividerSpec,
    insert_index: Option<usize>,
) -> Result<Value, String> {
    let mut root: tok_core::model::DocumentRoot =
        serde_json::from_value(doc_json.take()).map_err(|e| e.to_string())?;
    tok_engine_service::sacred_pages::insert_divider_section(&mut root, &spec, insert_index);
    serde_json::to_value(root).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn tok_generate_toc(
    mut doc_json: Value,
    config: tok_typeset::toc::TocConfig,
) -> Result<Value, String> {
    let root: tok_core::model::DocumentRoot =
        serde_json::from_value(doc_json.take()).map_err(|e| e.to_string())?;
    let preview = tok_engine_service::toc_service::generate_toc_preview(&root, &config);
    serde_json::to_value(preview).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn tok_insert_toc_section(
    mut doc_json: Value,
    config: tok_typeset::toc::TocConfig,
    insert_index: Option<usize>,
) -> Result<Value, String> {
    let mut root: tok_core::model::DocumentRoot =
        serde_json::from_value(doc_json.take()).map_err(|e| e.to_string())?;
    let entries =
        tok_engine_service::toc_service::insert_toc_section(&mut root, &config, insert_index);
    let document = serde_json::to_value(root).map_err(|e| e.to_string())?;
    Ok(serde_json::json!({ "document": document, "entries": entries }))
}

#[tauri::command]
pub fn tok_generate_indexes(
    mut doc_json: Value,
    config: tok_engine_service::index_service::IndexAppendixConfig,
) -> Result<Value, String> {
    let root: tok_core::model::DocumentRoot =
        serde_json::from_value(doc_json.take()).map_err(|e| e.to_string())?;
    let report = tok_engine_service::index_service::generate_indexes_report(&root, &config);
    serde_json::to_value(report).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn tok_insert_index_appendix(
    mut doc_json: Value,
    config: tok_engine_service::index_service::IndexAppendixConfig,
) -> Result<Value, String> {
    let mut root: tok_core::model::DocumentRoot =
        serde_json::from_value(doc_json.take()).map_err(|e| e.to_string())?;
    let report = tok_engine_service::index_service::insert_index_appendix(&mut root, &config);
    let document = serde_json::to_value(root).map_err(|e| e.to_string())?;
    Ok(serde_json::json!({ "document": document, "report": report }))
}

#[tauri::command]
pub fn tok_apply_preflight_waivers(
    report_json: Value,
    waivers: Vec<tok_engine_service::proof::PreflightWaiver>,
) -> Result<Value, String> {
    let mut report: tok_pdf::preflight::PreflightReport =
        serde_json::from_value(report_json).map_err(|e| e.to_string())?;
    tok_engine_service::proof::apply_preflight_waivers(&mut report, &waivers);
    serde_json::to_value(report).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn tok_list_local_ornaments(
    state: State<'_, AppState>,
) -> Result<Vec<tok_engine_service::ornaments_lib::LocalOrnamentEntry>, String> {
    let ornaments_dir = state
        .fonts_dir
        .parent()
        .unwrap_or(&state.fonts_dir)
        .join("ornaments");
    tok_engine_service::ornaments_lib::list_local_ornaments(&ornaments_dir)
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn tok_import_local_ornament(
    state: State<'_, AppState>,
    file_path: String,
) -> Result<tok_engine_service::ornaments_lib::LocalOrnamentEntry, String> {
    let resolved = authorize_read_path(&state, &file_path)?;
    let ornaments_dir = state
        .fonts_dir
        .parent()
        .unwrap_or(&state.fonts_dir)
        .join("ornaments");
    tok_engine_service::ornaments_lib::import_local_ornament(&resolved, &ornaments_dir)
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn tok_import_docx_file(
    state: State<'_, AppState>,
    file_path: String,
    options: Option<tok_engine_service::DocxImportOptions>,
) -> Result<Value, String> {
    let resolved = authorize_read_path(&state, &file_path)?;
    tauri::async_runtime::spawn_blocking(move || {
        let opts = options.unwrap_or_default();
        let out =
            tok_engine_service::import_docx_file(&resolved, &opts).map_err(|e| e.to_string())?;
        let mut assets_b64 = serde_json::Map::new();
        for (path, bytes) in &out.assets {
            let encoded = base64::engine::general_purpose::STANDARD.encode(bytes);
            assets_b64.insert(path.clone(), Value::String(encoded));
        }
        Ok(json!({
            "document": out.document,
            "assetPaths": out.asset_paths,
            "assetsBase64": assets_b64,
            "report": out.report,
        }))
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub fn tok_proofread_sacred_text(
    doc_json: Value,
    options: Option<tok_engine_service::proof::ProofreadOptions>,
) -> Result<Vec<tok_engine_service::proof::SacredProofIssue>, String> {
    let root: tok_core::model::DocumentRoot =
        serde_json::from_value(doc_json).map_err(|e| e.to_string())?;
    let opts = options.unwrap_or_default();
    Ok(tok_engine_service::proof::proofread_sacred_text_with_options(&root, &opts))
}

#[tauri::command]
pub fn tok_vocalize_text(
    text: String,
    options: Option<tok_core::hebrew::NikudOptions>,
) -> tok_core::hebrew::VocalizeResult {
    let opts = options.unwrap_or_default();
    tok_core::hebrew::vocalize_text(&text, &opts)
}

#[tauri::command]
pub fn tok_strip_nikud(text: String) -> String {
    tok_core::hebrew::strip_nikud(&text)
}

#[tauri::command]
pub fn tok_vocalize_word_candidates(word: String) -> Vec<String> {
    tok_core::hebrew::vocalize_word_candidates(&word)
}

#[derive(Debug, Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TranslateTextResult {
    pub text: String,
    pub words_translated: usize,
    pub detected_source_lang: tok_core::TranslationLanguage,
}

#[tauri::command]
pub fn tok_translate_text(
    text: String,
    options: Option<tok_core::TranslateOptions>,
) -> TranslateTextResult {
    let opts = options.unwrap_or_default();
    let detected = tok_core::detect_language(&text);
    let (translated, words_translated) = tok_core::translate_text(&text, &opts);
    TranslateTextResult {
        text: translated,
        words_translated,
        detected_source_lang: detected,
    }
}

#[derive(Debug, Clone, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TranslateParagraphInput {
    pub text: String,
    #[serde(default)]
    pub spans: Vec<tok_core::TextSpan>,
}

#[derive(Debug, Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TranslateParagraphOutput {
    pub text: String,
    pub spans: Vec<tok_core::TextSpan>,
    pub words_translated: usize,
}

#[derive(Debug, Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TranslateParagraphsResult {
    pub paragraphs: Vec<TranslateParagraphOutput>,
    pub total_words_translated: usize,
    pub detected_source_lang: tok_core::TranslationLanguage,
    pub elapsed_ms: u64,
}

#[tauri::command]
pub async fn tok_translate_paragraphs(
    paragraphs: Vec<TranslateParagraphInput>,
    options: Option<tok_core::TranslateOptions>,
) -> Result<TranslateParagraphsResult, String> {
    let opts = options.unwrap_or_default();
    tauri::async_runtime::spawn_blocking(move || {
        use rayon::prelude::*;
        let start = std::time::Instant::now();
        let detected = paragraphs
            .iter()
            .find(|p| !p.text.trim().is_empty())
            .map(|p| tok_core::detect_language(&p.text))
            .unwrap_or(tok_core::TranslationLanguage::He);
        let mut resolved_opts = opts;
        if resolved_opts.source_lang == tok_core::TranslationLanguage::Auto {
            resolved_opts.source_lang = detected;
        }
        let out: Vec<TranslateParagraphOutput> = paragraphs
            .par_iter()
            .map(|p| {
                let (text, spans, words_translated) =
                    tok_core::translate_paragraph_with_spans(&p.text, &p.spans, &resolved_opts);
                TranslateParagraphOutput {
                    text,
                    spans,
                    words_translated,
                }
            })
            .collect();
        let total_words_translated: usize = out.iter().map(|p| p.words_translated).sum();
        TranslateParagraphsResult {
            paragraphs: out,
            total_words_translated,
            detected_source_lang: detected,
            elapsed_ms: start.elapsed().as_millis() as u64,
        }
    })
    .await
    .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn tok_translate_docx_file(
    state: State<'_, AppState>,
    input_path: String,
    output_path: String,
    options: Option<tok_core::TranslateOptions>,
) -> Result<tok_engine_service::doc_translate::FileTranslateReport, String> {
    let in_path = authorize_read_path(&state, &input_path)?;
    let out_path = authorize_read_path(&state, &output_path)?;
    let opts = options.unwrap_or_default();
    tauri::async_runtime::spawn_blocking(move || {
        tok_engine_service::doc_translate::translate_docx_file(&in_path, &out_path, &opts)
            .map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn tok_translate_pdf_file(
    state: State<'_, AppState>,
    input_path: String,
    output_path: String,
    options: Option<tok_core::TranslateOptions>,
) -> Result<tok_engine_service::doc_translate::FileTranslateReport, String> {
    let in_path = authorize_read_path(&state, &input_path)?;
    let out_path = authorize_read_path(&state, &output_path)?;
    let opts = options.unwrap_or_default();
    let fonts_dir = optional_fonts_dir(&state.fonts_dir);
    tauri::async_runtime::spawn_blocking(move || {
        tok_engine_service::doc_translate::translate_pdf_file(
            &in_path,
            &out_path,
            &opts,
            fonts_dir.as_deref(),
        )
        .map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn tok_otzaria_get_status(
    state: State<'_, AppState>,
    check_bridge: Option<bool>,
) -> Result<crate::otzaria::OtzariaStatusReport, String> {
    let (portable_path, bridge_url) = {
        let settings = state
            .settings
            .lock()
            .map_err(|_| "Settings lock poisoned")?;
        let snap = settings.snapshot();
        (
            snap.get("otzaria_portable_path").cloned(),
            snap.get("otzaria_bridge_url").cloned(),
        )
    };
    let probe_bridge = check_bridge.unwrap_or(false);
    let mut report = tauri::async_runtime::spawn_blocking(move || {
        crate::otzaria::detect_otzaria_status(portable_path.as_deref(), bridge_url.as_deref())
    })
    .await
    .map_err(|e| e.to_string())?;
    if probe_bridge {
        if let Some(ref url) = report.bridge_url {
            report.bridge_reachable = crate::otzaria::probe_bridge_async(url).await;
        }
    }
    Ok(report)
}

#[tauri::command]
pub async fn tok_otzaria_open_link(
    app: AppHandle,
    state: State<'_, AppState>,
    uri: String,
) -> Result<(), String> {
    let portable_path = {
        let settings = state
            .settings
            .lock()
            .map_err(|_| "Settings lock poisoned")?;
        settings.snapshot().get("otzaria_portable_path").cloned()
    };
    tauri::async_runtime::spawn_blocking(move || {
        crate::otzaria::launch_otzaria_deep_link(&app, &uri, portable_path.as_deref())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn tok_otzaria_resolve_ref(
    state: State<'_, AppState>,
    reference: String,
) -> Result<crate::otzaria::OtzariaResolveResponse, String> {
    let bridge_url = {
        let settings = state
            .settings
            .lock()
            .map_err(|_| "Settings lock poisoned")?;
        settings.snapshot().get("otzaria_bridge_url").cloned()
    };
    Ok(crate::otzaria::resolve_reference_via_bridge(&reference, bridge_url.as_deref()).await)
}

#[tauri::command]
pub async fn tok_otzaria_browse_portable(app: AppHandle) -> Result<Option<String>, String> {
    let picked = tauri::async_runtime::spawn_blocking(move || {
        app.dialog()
            .file()
            .add_filter("Otzaria Executable", &["exe"])
            .blocking_pick_file()
    })
    .await
    .map_err(|e| e.to_string())?;
    Ok(picked.map(|p| p.to_string()))
}

#[tauri::command]
pub async fn tok_otzaria_verify_document(
    state: State<'_, AppState>,
    mut doc_json: Value,
) -> Result<crate::otzaria::OtzariaVerifyReport, String> {
    let root: tok_core::model::DocumentRoot =
        serde_json::from_value(doc_json.take()).map_err(|e| e.to_string())?;
    let bridge_url = {
        let settings = state
            .settings
            .lock()
            .map_err(|_| "Settings lock poisoned")?;
        settings.snapshot().get("otzaria_bridge_url").cloned()
    };
    Ok(crate::otzaria::verify_document_citations(&root, bridge_url.as_deref()).await)
}

#[tauri::command]
pub async fn tok_visual_diff_documents(
    mut baseline_doc_json: Value,
    mut current_doc_json: Value,
) -> Result<tok_engine_service::visual_diff::VisualDiffReport, String> {
    let base: tok_core::model::DocumentRoot =
        serde_json::from_value(baseline_doc_json.take()).map_err(|e| e.to_string())?;
    let cur: tok_core::model::DocumentRoot =
        serde_json::from_value(current_doc_json.take()).map_err(|e| e.to_string())?;
    tauri::async_runtime::spawn_blocking(move || {
        tok_engine_service::visual_diff::compare_documents_visual_diff(&base, &cur)
    })
    .await
    .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn tok_export_epub3(
    state: State<'_, AppState>,
    mut doc_json: Value,
    output_path: String,
    options: Option<tok_engine_service::epub_export::EpubExportOptions>,
) -> Result<tok_engine_service::epub_export::EpubExportSummary, String> {
    let resolved = authorize_read_path(&state, &output_path)?;
    let root: tok_core::model::DocumentRoot =
        serde_json::from_value(doc_json.take()).map_err(|e| e.to_string())?;
    let opts = options.unwrap_or_default();
    tauri::async_runtime::spawn_blocking(move || {
        tok_engine_service::epub_export::export_document_to_epub3(&root, &resolved, &opts)
            .map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn tok_run_offline_ocr(
    state: State<'_, AppState>,
    file_path: String,
    lang: Option<String>,
) -> Result<tok_layout_analyzer::OcrDocumentResult, String> {
    let resolved = authorize_read_path(&state, &file_path)?;
    let mode = tok_layout_analyzer::OcrLanguageMode::from_str_opt(lang.as_deref());
    tauri::async_runtime::spawn_blocking(move || {
        tok_layout_analyzer::recognize_scanned_file(&resolved, mode).map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ApplyTransactionPayload {
    pub transaction: tok_core::transaction::CompoundTransaction,
    #[serde(default)]
    pub coalesce: bool,
    #[serde(default)]
    pub retypeset: bool,
    pub viewport_page: Option<usize>,
    pub viewport_radius: Option<usize>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TransactionResult {
    pub success: bool,
    pub can_undo: bool,
    pub can_redo: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub pages: Option<Value>,
}

#[tauri::command]
pub async fn tok_apply_transaction(
    state: State<'_, AppState>,
    payload: ApplyTransactionPayload,
) -> Result<TransactionResult, String> {
    let session = Arc::clone(&state.session);
    tauri::async_runtime::spawn_blocking(move || {
        let mut guard = session
            .lock()
            .map_err(|_| "WorkspaceSession lock poisoned".to_string())?;
        let modified_id = guard
            .apply_transaction(payload.transaction, payload.coalesce)
            .map_err(|e| e.to_string())?;
        let pages = if payload.retypeset {
            if let Some(root) = guard.document().map(|d| d.root().clone()) {
                let (arc_pages, _) = guard.typeset_incremental(&root, modified_id);
                let mut raw_pages: Vec<tok_typeset::geometry::PageLayoutBox> =
                    arc_pages.iter().map(|p| (**p).clone()).collect();
                if let Some(center) = payload.viewport_page {
                    let radius = payload.viewport_radius.unwrap_or(3);
                    let min_p = center.saturating_sub(radius);
                    let max_p = center.saturating_add(radius);
                    for (idx, page) in raw_pages.iter_mut().enumerate() {
                        if idx < min_p || idx > max_p {
                            for frame in &mut page.frames {
                                for line in &mut frame.lines {
                                    line.glyphs.clear();
                                }
                            }
                        }
                    }
                }
                Some(serde_json::to_value(raw_pages).map_err(|e| e.to_string())?)
            } else {
                None
            }
        } else {
            None
        };
        Ok(TransactionResult {
            success: true,
            can_undo: guard.can_undo(),
            can_redo: guard.can_redo(),
            pages,
        })
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn tok_undo(state: State<'_, AppState>) -> Result<TransactionResult, String> {
    let session = Arc::clone(&state.session);
    tauri::async_runtime::spawn_blocking(move || {
        let mut guard = session
            .lock()
            .map_err(|_| "WorkspaceSession lock poisoned".to_string())?;
        let applied = guard.undo().map_err(|e| e.to_string())?;
        Ok(TransactionResult {
            success: applied,
            can_undo: guard.can_undo(),
            can_redo: guard.can_redo(),
            pages: None,
        })
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn tok_redo(state: State<'_, AppState>) -> Result<TransactionResult, String> {
    let session = Arc::clone(&state.session);
    tauri::async_runtime::spawn_blocking(move || {
        let mut guard = session
            .lock()
            .map_err(|_| "WorkspaceSession lock poisoned".to_string())?;
        let applied = guard.redo().map_err(|e| e.to_string())?;
        Ok(TransactionResult {
            success: applied,
            can_undo: guard.can_undo(),
            can_redo: guard.can_redo(),
            pages: None,
        })
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn tok_can_undo_redo(state: State<'_, AppState>) -> Result<(bool, bool), String> {
    let session = Arc::clone(&state.session);
    let guard = session
        .lock()
        .map_err(|_| "WorkspaceSession lock poisoned".to_string())?;
    Ok((guard.can_undo(), guard.can_redo()))
}

#[tauri::command]
pub fn tok_ai_get_config(state: State<'_, AppState>) -> Result<crate::ai::AiConfigView, String> {
    let snapshot = state
        .settings
        .lock()
        .map_err(|_| "Settings lock poisoned".to_string())?
        .snapshot();
    Ok(crate::ai::get_config_view(&snapshot))
}

#[tauri::command]
pub async fn tok_ai_test_connection(
    state: State<'_, AppState>,
    payload: Option<crate::ai::AiConnectionRequest>,
) -> Result<crate::ai::AiConnectionStatus, String> {
    let snapshot = state
        .settings
        .lock()
        .map_err(|_| "Settings lock poisoned".to_string())?
        .snapshot();
    Ok(crate::ai::test_connection(&snapshot, payload.unwrap_or_default()).await)
}

async fn run_abortable_ai<T, F>(
    state: &AppState,
    request_id: Option<&str>,
    fut: F,
) -> Result<T, String>
where
    F: std::future::Future<Output = Result<T, String>>,
{
    let Some(rid) = request_id.map(str::trim).filter(|s| !s.is_empty()) else {
        return fut.await;
    };
    let (abortable, handle) = futures_util::future::abortable(fut);
    {
        if let Ok(mut map) = state.ai_cancels.lock() {
            if let Some(prev) = map.insert(rid.to_string(), handle) {
                prev.abort();
            }
        }
    }
    let result = abortable.await;
    if let Ok(mut map) = state.ai_cancels.lock() {
        map.remove(rid);
    }
    match result {
        Ok(inner) => inner,
        Err(_aborted) => Err("AI request cancelled.".to_string()),
    }
}

#[tauri::command]
pub fn tok_ai_cancel(state: State<'_, AppState>, request_id: String) -> Result<bool, String> {
    let rid = request_id.trim();
    if rid.is_empty() {
        return Ok(false);
    }
    let mut map = state
        .ai_cancels
        .lock()
        .map_err(|_| "AI cancel registry lock poisoned".to_string())?;
    if let Some(handle) = map.remove(rid) {
        handle.abort();
        Ok(true)
    } else {
        Ok(false)
    }
}

#[tauri::command]
pub async fn tok_ai_run_task(
    state: State<'_, AppState>,
    payload: crate::ai::AiRunRequest,
) -> Result<crate::ai::AiRunResponse, String> {
    let snapshot = state
        .settings
        .lock()
        .map_err(|_| "Settings lock poisoned".to_string())?
        .snapshot();
    let req_id = payload.request_id.clone();
    run_abortable_ai(
        &state,
        req_id.as_deref(),
        crate::ai::run_task(&snapshot, payload),
    )
    .await
}

#[tauri::command]
pub fn tok_ai_get_capabilities() -> Result<Value, String> {
    crate::ai_ir::get_capabilities_manifest()
}

#[tauri::command]
pub fn tok_ai_validate_ir(raw_json: String) -> Result<crate::ai_ir::AiIrValidationResult, String> {
    crate::ai_ir::validate_ir_plan(&raw_json)
}

#[tauri::command]
pub async fn tok_ai_plan_commands(
    state: State<'_, AppState>,
    payload: crate::ai::AiCommandPlanRequest,
) -> Result<crate::ai::AiCommandPlanResponse, String> {
    let snapshot = state
        .settings
        .lock()
        .map_err(|_| "Settings lock poisoned".to_string())?
        .snapshot();
    let req_id = payload.request_id.clone();
    run_abortable_ai(
        &state,
        req_id.as_deref(),
        crate::ai::run_command_plan(&snapshot, payload),
    )
    .await
}

#[derive(Debug, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct AgentApiConfigureRequest {
    pub enabled: Option<bool>,
    pub port: Option<u16>,
    pub allow_writes: Option<bool>,
}

#[tauri::command]
pub fn tok_agent_api_get_status(
    state: State<'_, AppState>,
) -> Result<crate::agent_api::AgentApiStatus, String> {
    let snapshot = state
        .settings
        .lock()
        .map_err(|_| "Settings lock poisoned".to_string())?
        .snapshot();
    Ok(state.agent_api.status(&snapshot))
}

#[tauri::command]
pub fn tok_agent_api_configure(
    app: AppHandle,
    state: State<'_, AppState>,
    payload: AgentApiConfigureRequest,
) -> Result<crate::agent_api::AgentApiStatus, String> {
    {
        let mut store = state
            .settings
            .lock()
            .map_err(|_| "Settings lock poisoned".to_string())?;
        if let Some(enabled) = payload.enabled {
            store.set(
                crate::agent_api::SETTING_AGENT_ENABLED.to_string(),
                enabled.to_string(),
            )?;
        }
        if let Some(port) = payload.port {
            if port < 1024 {
                return Err("Agent API port must be >= 1024.".to_string());
            }
            store.set(
                crate::agent_api::SETTING_AGENT_PORT.to_string(),
                port.to_string(),
            )?;
        }
        if let Some(allow_writes) = payload.allow_writes {
            store.set(
                crate::agent_api::SETTING_AGENT_ALLOW_WRITES.to_string(),
                allow_writes.to_string(),
            )?;
        }
    }
    Ok(state
        .agent_api
        .sync_with_settings(&state.settings, &state.session, app))
}

#[tauri::command]
pub fn tok_agent_api_rotate_token(state: State<'_, AppState>) -> Result<String, String> {
    let token = crate::agent_api::generate_os_token()?;
    state
        .settings
        .lock()
        .map_err(|_| "Settings lock poisoned".to_string())?
        .set(
            crate::agent_api::SETTING_AGENT_TOKEN.to_string(),
            token.clone(),
        )?;
    Ok(token)
}

#[tauri::command]
pub fn tok_agent_api_update_snapshot(state: State<'_, AppState>, snapshot: Value) {
    state.agent_api.update_document_snapshot(snapshot);
}
