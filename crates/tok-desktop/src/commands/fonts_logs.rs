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
pub async fn tok_get_recent_logs(state: State<'_, AppState>) -> Result<Vec<String>, String> {
    let logger = Arc::clone(&state.logger);
    tauri::async_runtime::spawn_blocking(move || logger.get_recent_logs(100))
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn tok_open_logs_folder(
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<bool, String> {
    let dir = state.logger.logs_dir().to_path_buf();
    tauri::async_runtime::spawn_blocking(move || {
        let _ = fs::create_dir_all(&dir);
        app.opener()
            .open_path(dir.to_string_lossy().into_owned(), None::<&str>)
            .map_err(|e| e.to_string())?;
        Ok(true)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn tok_clean_old_logs(
    state: State<'_, AppState>,
    days: Option<u64>,
) -> Result<usize, String> {
    let logger = Arc::clone(&state.logger);
    tauri::async_runtime::spawn_blocking(move || logger.clean_old_logs(days))
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn tok_set_log_retention(state: State<'_, AppState>, days: u64) {
    state.logger.set_retention_days(days);
}

#[tauri::command]
pub fn tok_get_startup_health(
    state: State<'_, AppState>,
) -> Option<crate::logger::StartupHealthReport> {
    state.startup_health.lock().ok().and_then(|g| g.clone())
}

#[tauri::command]
pub fn tok_acknowledge_startup_health(state: State<'_, AppState>) {
    if let Ok(mut g) = state.startup_health.lock() {
        *g = None;
    }
}

#[tauri::command]
pub fn tok_log_client_error(state: State<'_, AppState>, level: String, message: String) {
    let safe_level = match level.to_ascii_uppercase().as_str() {
        "WARN" | "WARNING" => "UI-WARN",
        "INFO" => "UI-INFO",
        _ => "UI-ERROR",
    };
    let clipped: String = message
        .chars()
        .map(|c| if c == '\r' || c == '\n' { ' ' } else { c })
        .take(4000)
        .collect();
    state.logger.log(safe_level, &clipped);
}

#[tauri::command]
pub async fn tok_get_diagnostic_log_text(
    state: State<'_, AppState>,
    limit: Option<usize>,
) -> Result<String, String> {
    let count = limit.unwrap_or(200).clamp(10, 1000);
    let logger = Arc::clone(&state.logger);
    tauri::async_runtime::spawn_blocking(move || {
        logger.build_diagnostic_log_text(env!("CARGO_PKG_VERSION"), count)
    })
    .await
    .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn tok_get_system_report(
    state: State<'_, AppState>,
) -> Result<serde_json::Value, String> {
    let plugins_count = state
        .plugins
        .lock()
        .map(|p| p.discover_plugins().len())
        .unwrap_or(0);
    let safe_mode = state
        .plugins
        .lock()
        .map(|p| p.is_safe_mode())
        .unwrap_or(false);
    let page_count = state
        .session
        .lock()
        .map(|s| s.last_pages().len())
        .unwrap_or(0);
    let is_dirty = state.is_dirty.load(std::sync::atomic::Ordering::SeqCst);
    let logger = Arc::clone(&state.logger);
    let recent_errors = tauri::async_runtime::spawn_blocking(move || {
        logger
            .get_recent_logs(60)
            .into_iter()
            .filter(|l| {
                l.contains("[ERROR]")
                    || l.contains("[WARN]")
                    || l.contains("[PANIC]")
                    || l.contains("[UI-ERROR]")
            })
            .take(15)
            .collect::<Vec<_>>()
    })
    .await
    .map_err(|e| e.to_string())?;
    Ok(serde_json::json!({
        "version": env!("CARGO_PKG_VERSION"),
        "os": std::env::consts::OS,
        "arch": std::env::consts::ARCH,
        "family": std::env::consts::FAMILY,
        "pluginsCount": plugins_count,
        "safeMode": safe_mode,
        "activePageCount": page_count,
        "isDirty": is_dirty,
        "recentIssues": recent_errors,
    }))
}
