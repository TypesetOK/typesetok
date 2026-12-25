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
pub fn tok_zayit_get_status() -> Value {
    json!({
        "protocolRegistered": crate::otzaria::is_zayit_protocol_registered(),
        "scheme": "zayit://",
    })
}
