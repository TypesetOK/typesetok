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
        Ok(guard.reload_plugins())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn tok_toggle_plugin(
    state: State<'_, AppState>,
    plugin_id: String,
    enabled: bool,
) -> Result<bool, String> {
    let plugins = Arc::clone(&state.plugins);
    tauri::async_runtime::spawn_blocking(move || {
        let mut guard = plugins
            .lock()
            .map_err(|_| "PluginSystem lock poisoned".to_string())?;
        guard.toggle_plugin(&plugin_id, enabled)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn tok_open_plugins_folder(
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<bool, String> {
    let dir = {
        let guard = state
            .plugins
            .lock()
            .map_err(|_| "PluginSystem lock poisoned".to_string())?;
        guard.user_plugins_dir().to_path_buf()
    };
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
pub async fn tok_set_plugin_safe_mode(
    state: State<'_, AppState>,
    enabled: bool,
) -> Result<bool, String> {
    let plugins = Arc::clone(&state.plugins);
    tauri::async_runtime::spawn_blocking(move || {
        let mut guard = plugins
            .lock()
            .map_err(|_| "PluginSystem lock poisoned".to_string())?;
        guard.set_safe_mode(enabled)
    })
    .await
    .map_err(|e| e.to_string())?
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
pub async fn tok_start_updater_window(
    app: AppHandle,
    state: State<'_, AppState>,
    task: UpdaterWindowTask,
) -> Result<(), String> {
    let is_en = task.direction.as_deref() == Some("ltr");
    if !updater::is_safe_release_asset_url(&task.download_url) {
        return Err(if is_en {
            "Invalid download URL".to_string()
        } else {
            "כתובת הורדה לא תקינה".to_string()
        });
    }
    if let Some(existing) = app.get_webview_window("updater") {
        let _ = existing.set_focus();
    } else {
        let task_json = serde_json::to_string(&task).unwrap_or_else(|_| "{}".to_string());
        let init_script = format!("window.__TOK_UPDATE_TASK__ = {task_json};");
        let webview_data_dir = state.user_data_dir.join("EBWebView");
        let _ = std::fs::create_dir_all(&webview_data_dir);

        let win_title = if is_en {
            "TypesetOK - Software Update"
        } else {
            "TypesetOK - עדכון תוכנה"
        };
        let bg_color = if task.theme.as_deref() == Some("dark") {
            tauri::window::Color(0x18, 0x1C, 0x23, 255)
        } else {
            tauri::window::Color(0xFF, 0xFF, 0xFF, 255)
        };
        let updater_win = tauri::WebviewWindowBuilder::new(
            &app,
            "updater",
            tauri::WebviewUrl::App("updater.html".into()),
        )
        .title(win_title)
        .inner_size(440.0, 210.0)
        .resizable(false)
        .maximizable(false)
        .minimizable(false)
        .decorations(false)
        .shadow(true)
        .center()
        .visible(true)
        .background_color(bg_color)
        .data_directory(webview_data_dir)
        .initialization_script(&init_script)
        .build()
        .map_err(|e| e.to_string())?;
        let _ = updater_win.set_focus();
    }
    if app.get_webview_window("main").is_some() {
        let app_handle = app.clone();
        std::thread::spawn(move || {
            std::thread::sleep(std::time::Duration::from_millis(80));
            if let Some(main_win) = app_handle.get_webview_window("main") {
                let _ = main_win.destroy();
            }
        });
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
            if let Some(state) = app.try_state::<AppState>() {
                state.logger.mark_clean_exit(&state.user_data_dir);
            }
            app.exit(0);
        });
    }
    Ok(res)
}

#[tauri::command]
pub async fn tok_inspect_offline_update(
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
    tauri::async_runtime::spawn_blocking(move || {
        updater::inspect_offline_file(&resolved, env!("CARGO_PKG_VERSION"))
    })
    .await
    .map_err(|e| e.to_string())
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
