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
use tauri::{AppHandle, Emitter, Manager, State, WebviewWindow};
use tauri_plugin_dialog::DialogExt;
use tauri_plugin_opener::OpenerExt;
use tok_engine_service::{write_atomic, PdfRenderRequest, PreflightRequest, WorkspaceSession};
use zip::ZipArchive;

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
pub async fn tok_ai_validate_ir(
    raw_json: String,
) -> Result<crate::ai_ir::AiIrValidationResult, String> {
    tauri::async_runtime::spawn_blocking(move || crate::ai_ir::validate_ir_plan(&raw_json))
        .await
        .map_err(|e| e.to_string())?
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
        crate::ai::run_command_plan_with_session(&snapshot, payload, Some(&state.session)),
    )
    .await
}

#[tauri::command]
pub async fn tok_ai_run_task_stream(
    app: AppHandle,
    state: State<'_, AppState>,
    payload: crate::ai::AiRunRequest,
) -> Result<crate::ai::AiRunResponse, String> {
    let snapshot = state
        .settings
        .lock()
        .map_err(|_| "Settings lock poisoned".to_string())?
        .snapshot();
    let req_id = payload.request_id.clone();
    let emit_app = app.clone();
    run_abortable_ai(
        &state,
        req_id.as_deref(),
        crate::ai::run_task_stream(&snapshot, payload, move |ev| {
            let _ = emit_app.emit("tok:ai-stream", &ev);
        }),
    )
    .await
}

#[tauri::command]
pub async fn tok_ai_plan_commands_stream(
    app: AppHandle,
    state: State<'_, AppState>,
    payload: crate::ai::AiCommandPlanRequest,
) -> Result<crate::ai::AiCommandPlanResponse, String> {
    let snapshot = state
        .settings
        .lock()
        .map_err(|_| "Settings lock poisoned".to_string())?
        .snapshot();
    let req_id = payload.request_id.clone();
    let emit_app = app.clone();
    run_abortable_ai(
        &state,
        req_id.as_deref(),
        crate::ai::run_command_plan_stream_with_session(
            &snapshot,
            payload,
            Some(&state.session),
            move |ev| {
                let _ = emit_app.emit("tok:ai-stream", &ev);
            },
        ),
    )
    .await
}

#[tauri::command]
pub async fn tok_ai_run_tool(
    state: State<'_, AppState>,
    payload: crate::ai_tools::AiToolCallRequest,
) -> Result<crate::ai_tools::AiToolCallResponse, String> {
    let session = Arc::clone(&state.session);
    tauri::async_runtime::spawn_blocking(move || {
        crate::ai_tools::execute_read_only_tool(&session, &payload)
    })
    .await
    .map_err(|e| e.to_string())
}

#[derive(Debug, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct AgentApiConfigureRequest {
    pub enabled: Option<bool>,
    pub port: Option<u16>,
    pub allow_writes: Option<bool>,
    pub auto_approve: Option<bool>,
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
        if let Some(auto_approve) = payload.auto_approve {
            store.set(
                crate::agent_api::SETTING_AGENT_AUTO_APPROVE.to_string(),
                auto_approve.to_string(),
            )?;
        }
    }
    Ok(state
        .agent_api
        .sync_with_settings(&state.settings, &state.session, app))
}

#[tauri::command]
pub async fn tok_agent_api_rotate_token(state: State<'_, AppState>) -> Result<String, String> {
    let settings = Arc::clone(&state.settings);
    let token = tauri::async_runtime::spawn_blocking(move || -> Result<String, String> {
        let token = crate::agent_api::generate_os_token()?;
        settings
            .lock()
            .map_err(|_| "Settings lock poisoned".to_string())?
            .set(
                crate::agent_api::SETTING_AGENT_TOKEN.to_string(),
                token.clone(),
            )?;
        Ok(token)
    })
    .await
    .map_err(|e| e.to_string())??;
    state.agent_api.revoke_approval(&state.settings);
    Ok(token)
}

#[tauri::command]
pub fn tok_agent_api_update_snapshot(state: State<'_, AppState>, snapshot: Value) {
    state.agent_api.update_document_snapshot(snapshot);
}

#[tauri::command]
pub fn tok_agent_api_respond_write_approval(
    state: State<'_, AppState>,
    request_id: String,
    approved: bool,
    decision: Option<String>,
) -> bool {
    state.agent_api.resolve_write_approval(
        &request_id,
        approved,
        decision.as_deref(),
        &state.settings,
    )
}

#[tauri::command]
pub fn tok_agent_api_revoke_approval(
    state: State<'_, AppState>,
) -> Result<crate::agent_api::AgentApiStatus, String> {
    state.agent_api.revoke_approval(&state.settings);
    let snapshot = state
        .settings
        .lock()
        .map_err(|_| "Settings lock poisoned".to_string())?
        .snapshot();
    Ok(state.agent_api.status(&snapshot))
}

#[tauri::command]
pub fn tok_agent_api_get_audit_log(
    state: State<'_, AppState>,
) -> Vec<crate::agent_api::AgentAuditEntry> {
    state.agent_api.get_audit_log()
}
