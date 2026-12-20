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

