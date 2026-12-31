#![allow(unused_imports)]
use super::*;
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
use std::sync::{Arc, Mutex};
use tauri::{AppHandle, Manager, State, WebviewWindow};
use tauri_plugin_dialog::DialogExt;
use tauri_plugin_opener::OpenerExt;
use tok_engine_service::{write_atomic, PdfRenderRequest, PreflightRequest, WorkspaceSession};
use zip::ZipArchive;

#[tauri::command]
pub fn tok_read_settings(state: State<'_, AppState>) -> Result<BTreeMap<String, String>, String> {
    let guard = state
        .settings
        .lock()
        .map_err(|_| "Settings lock poisoned".to_string())?;
    Ok(guard.redacted_snapshot())
}

fn should_refresh_jumplist_key(key: &str) -> bool {
    matches!(
        key,
        "tok_recent_projects" | "tok_lang" | "tok_language" | "language"
    )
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
pub async fn tok_set_setting(
    state: State<'_, AppState>,
    key: String,
    value: String,
) -> Result<SuccessResponse, String> {
    validate_setting_entry(&key, &value)?;
    let settings = Arc::clone(&state.settings);
    let install_lang = state.install_language.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let mut guard = settings
            .lock()
            .map_err(|_| "Settings lock poisoned".to_string())?;
        let should_refresh = should_refresh_jumplist_key(&key);
        guard.set(key, value)?;
        if should_refresh {
            trigger_jumplist_refresh(guard.snapshot(), install_lang);
        }
        Ok(SuccessResponse { success: true })
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn tok_set_settings(
    state: State<'_, AppState>,
    entries: BTreeMap<String, String>,
) -> Result<SuccessResponse, String> {
    for (k, v) in &entries {
        validate_setting_entry(k, v)?;
    }
    let settings = Arc::clone(&state.settings);
    let install_lang = state.install_language.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let mut guard = settings
            .lock()
            .map_err(|_| "Settings lock poisoned".to_string())?;
        let should_refresh = entries.keys().any(|k| should_refresh_jumplist_key(k));
        guard.set_many(entries)?;
        if should_refresh {
            trigger_jumplist_refresh(guard.snapshot(), install_lang);
        }
        Ok(SuccessResponse { success: true })
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn tok_remove_setting(
    state: State<'_, AppState>,
    key: String,
) -> Result<SuccessResponse, String> {
    let settings = Arc::clone(&state.settings);
    let install_lang = state.install_language.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let mut guard = settings
            .lock()
            .map_err(|_| "Settings lock poisoned".to_string())?;
        let should_refresh = should_refresh_jumplist_key(&key);
        guard.remove(&key)?;
        if should_refresh {
            trigger_jumplist_refresh(guard.snapshot(), install_lang);
        }
        Ok(SuccessResponse { success: true })
    })
    .await
    .map_err(|e| e.to_string())?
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
    Ok(crate::state::strip_verbatim_prefix(guard.projects_dir()))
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
    if let Some(state) = app.try_state::<AppState>() {
        state.logger.mark_clean_exit(&state.user_data_dir);
    }
    app.exit(0);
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
            if let Some(state) = app.try_state::<AppState>() {
                state.logger.mark_clean_exit(&state.user_data_dir);
            }
            app.exit(0);
        });
    }
}
