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
        log::warn!("tok_open_document: missing file {}", resolved.display());
        return Err(format!("File does not exist: {}", resolved.display()));
    }
    let session = Arc::clone(&state.session);
    let fonts_dir = optional_fonts_dir(&state.fonts_dir);

    let resolved_str = resolved.to_string_lossy().into_owned();
    // Acquire advisory lock unless we already hold the lock for this exact path.
    let expected_lock_path = tok_storage::lock_path_for(&resolved);
    let already_locked_here = state
        .active_file_lock
        .lock()
        .ok()
        .and_then(|g| {
            g.as_ref()
                .map(|l| tok_storage::same_lock_path(l.path(), &expected_lock_path))
        })
        .unwrap_or(false);
    let new_lock = if already_locked_here {
        None
    } else {
        Some(tok_storage::TokFileLock::acquire(&resolved).map_err(|e| e.to_string())?)
    };

    let t0 = std::time::Instant::now();
    let res = tauri::async_runtime::spawn_blocking(move || {
        let mut guard = session
            .lock()
            .map_err(|_| "WorkspaceSession lock poisoned".to_string())?;
        let model = guard
            .open_package(&resolved, fonts_dir.as_deref())
            .map_err(|e| e.to_string())?;
        serde_json::to_value(model.root()).map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| e.to_string())??;
    if let Some(lock) = new_lock {
        if let Ok(mut lock_guard) = state.active_file_lock.lock() {
            *lock_guard = Some(lock);
        }
    }
    log::info!(
        "tok_open_document: opened {} in {}ms",
        resolved_str,
        t0.elapsed().as_millis()
    );
    state.agent_api.set_active_doc_path(Some(resolved_str));
    Ok(res)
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

    let target_str = target_path.to_string_lossy().into_owned();
    let expected_lock_path = tok_storage::lock_path_for(&target_path);
    let already_locked_here = state
        .active_file_lock
        .lock()
        .ok()
        .and_then(|g| {
            g.as_ref()
                .map(|l| tok_storage::same_lock_path(l.path(), &expected_lock_path))
        })
        .unwrap_or(false);
    let new_lock = if already_locked_here {
        None
    } else {
        Some(tok_storage::TokFileLock::acquire(&target_path).map_err(|e| e.to_string())?)
    };
    let res = tauri::async_runtime::spawn_blocking(move || {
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
        Ok::<SaveDocumentResponse, String>(SaveDocumentResponse {
            success: true,
            file_path: target_path.to_string_lossy().into_owned(),
        })
    })
    .await
    .map_err(|e| e.to_string())??;
    if let Some(lock) = new_lock {
        if let Ok(mut lock_guard) = state.active_file_lock.lock() {
            *lock_guard = Some(lock);
        }
    }
    state.agent_api.set_active_doc_path(Some(target_str));
    Ok(res)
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
    let use_active_session = payload.use_active_session.unwrap_or(false);
    let doc_json = if use_active_session {
        None
    } else {
        match payload.document.as_ref() {
            Some(v) => Some(json_value_to_string(v)?),
            None => None,
        }
    };
    if !use_active_session && doc_json.is_none() && input_path.is_none() {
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
    let latest_typeset_seq = Arc::clone(&state.latest_typeset_seq);
    let my_seq = latest_typeset_seq.fetch_add(1, Ordering::AcqRel) + 1;
    let fonts_dir = optional_fonts_dir(&state.fonts_dir);

    tauri::async_runtime::spawn_blocking(move || {
        // Skip queued typesetting runs that have already been superseded by a newer request.
        if latest_typeset_seq.load(Ordering::Acquire) != my_seq {
            return Ok(TypesetResponse {
                success: true,
                pages: Value::Array(Vec::new()),
                preflight: None,
                superseded: Some(true),
            });
        }
        let t0 = std::time::Instant::now();
        let mut out = {
            let mut guard = session
                .lock()
                .map_err(|_| "WorkspaceSession lock poisoned".to_string())?;
            if latest_typeset_seq.load(Ordering::Acquire) != my_seq {
                return Ok(TypesetResponse {
                    success: true,
                    pages: Value::Array(Vec::new()),
                    preflight: None,
                    superseded: Some(true),
                });
            }
            guard.set_preflight_request(pf_req);
            if use_active_session && guard.document().is_some() {
                guard
                    .retypeset_active(with_preflight)
                    .map_err(|e| e.to_string())?
            } else {
                guard
                    .typeset_json_or_path_with_mode(
                        doc_json.as_deref(),
                        input_path.as_deref(),
                        fonts_dir.as_deref(),
                        assets_from.as_deref(),
                        with_preflight,
                        incremental,
                        modified_node_id,
                    )
                    .map_err(|e| e.to_string())?
            }
        };
        let page_count = out.pages.len();
        log::info!(
            "tok_typeset_document: pages={page_count} active_session={use_active_session} incremental={incremental} preflight={with_preflight} ms={}",
            t0.elapsed().as_millis()
        );
        if latest_typeset_seq.load(Ordering::Acquire) != my_seq {
            return Ok(TypesetResponse {
                success: true,
                pages: Value::Array(Vec::new()),
                preflight: None,
                superseded: Some(true),
            });
        }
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
            superseded: None,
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
    )
    .with_linearize(opts.fast_web_view.unwrap_or(false));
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
    )
    .with_linearize(opts.fast_web_view.unwrap_or(false));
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

fn draft_recovery_path_for(base_path: &Path, doc_key: Option<&str>) -> PathBuf {
    let raw_key = doc_key
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("default");
    if raw_key == "default" {
        return base_path.to_path_buf();
    }
    let sanitized: String = raw_key
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || c == '-' || c == '_' {
                c
            } else {
                '_'
            }
        })
        .take(48)
        .collect();
    let dir = base_path.parent().unwrap_or_else(|| Path::new("."));
    dir.join(format!("draft_recovery_{sanitized}.json"))
}

fn extract_snapshot_doc_key(snapshot: &Value) -> Option<String> {
    snapshot
        .get("documentId")
        .or_else(|| snapshot.get("filePath"))
        .or_else(|| snapshot.pointer("/document/id"))
        .or_else(|| snapshot.pointer("/document/metadata/title"))
        .and_then(|v| v.as_str())
        .map(|s| {
            // Short deterministic FNV hash for file paths so filenames stay safe and bounded
            if s.contains('\\') || s.contains('/') || s.len() > 40 {
                let mut h: u64 = 0xcbf29ce484222325;
                for b in s.as_bytes() {
                    h ^= *b as u64;
                    h = h.wrapping_mul(0x100000001b3);
                }
                format!("doc_{h:016x}")
            } else {
                s.to_string()
            }
        })
}

#[tauri::command]
pub async fn tok_save_draft_recovery(
    state: State<'_, AppState>,
    snapshot: Value,
) -> Result<SuccessResponse, String> {
    let doc_key = extract_snapshot_doc_key(&snapshot);
    let path = draft_recovery_path_for(&state.draft_recovery_path, doc_key.as_deref());
    let json = serde_json::to_string(&snapshot).map_err(|e| e.to_string())?;
    tauri::async_runtime::spawn_blocking(move || {
        write_atomic(&path, json.as_bytes()).map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| e.to_string())??;
    Ok(SuccessResponse { success: true })
}

#[tauri::command]
pub async fn tok_load_draft_recovery(
    state: State<'_, AppState>,
    doc_key: Option<String>,
) -> Result<Option<Value>, String> {
    let base = state.draft_recovery_path.clone();
    let per_doc = draft_recovery_path_for(&base, doc_key.as_deref());
    tauri::async_runtime::spawn_blocking(move || {
        let candidate = if per_doc.exists() {
            Some(per_doc)
        } else if base.exists() {
            Some(base)
        } else {
            None
        };
        let Some(path) = candidate else {
            return Ok(None);
        };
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
    doc_key: Option<String>,
) -> Result<SuccessResponse, String> {
    let base = state.draft_recovery_path.clone();
    let per_doc = draft_recovery_path_for(&base, doc_key.as_deref());
    tauri::async_runtime::spawn_blocking(move || {
        if per_doc.exists() {
            let _ = fs::remove_file(&per_doc);
        }
        if doc_key.is_none() && base.exists() {
            let _ = fs::remove_file(&base);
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

    // Validate target stays strictly inside the same directory as the authorized source `.tok` file
    // so renaming files opened outside `projects_dir` (e.g., USB or Desktop) succeeds safely.
    let candidate_new = PathBuf::from(new_raw.trim());
    if new_raw.trim().is_empty()
        || new_raw.contains('\0')
        || new_raw.starts_with(r"\\")
        || new_raw.starts_with("//")
        || candidate_new
            .components()
            .any(|c| matches!(c, std::path::Component::ParentDir))
    {
        return Err("Invalid rename target path".to_string());
    }
    let old_parent = resolved_old
        .parent()
        .ok_or_else(|| "Source file has no parent directory".to_string())?;
    let new_parent = candidate_new
        .parent()
        .ok_or_else(|| "Target file has no parent directory".to_string())?;
    let same_dir = match (fs::canonicalize(old_parent), fs::canonicalize(new_parent)) {
        (Ok(a), Ok(b)) => a == b,
        _ => old_parent == new_parent,
    };
    if !same_dir {
        // Fallback: allow if target itself is explicitly authorized
        let _ = authorize_read_path(&state, new_raw)?;
    }
    let is_tok = candidate_new
        .extension()
        .and_then(|e| e.to_str())
        .is_some_and(|e| e.eq_ignore_ascii_case("tok"));
    if !is_tok {
        return Err("Target file must have a .tok extension".to_string());
    }
    let resolved_new = if same_dir {
        let fname = candidate_new
            .file_name()
            .ok_or_else(|| "Missing target filename".to_string())?;
        old_parent.join(fname)
    } else {
        authorize_read_path(&state, new_raw)?
    };

    let old_clone = resolved_old.clone();
    let new_clone = resolved_new.clone();
    let res = tauri::async_runtime::spawn_blocking(move || {
        if !old_clone.exists() {
            return Ok::<Value, String>(
                json!({ "success": false, "error": "Source file does not exist" }),
            );
        }
        if new_clone.exists() && old_clone != new_clone {
            return Ok(json!({ "success": false, "error": "TARGET_EXISTS" }));
        }
        fs::rename(&old_clone, &new_clone).map_err(|e| e.to_string())?;
        log::info!(
            "tok_rename_document_file: {} -> {}",
            old_clone.display(),
            new_clone.display()
        );
        Ok(json!({
            "success": true,
            "filePath": new_clone.to_string_lossy().into_owned()
        }))
    })
    .await
    .map_err(|e| e.to_string())??;

    if res.get("success").and_then(|v| v.as_bool()) == Some(true) {
        if let Ok(mut lock_guard) = state.active_file_lock.lock() {
            let old_lock_path = tok_storage::lock_path_for(&resolved_old);
            let held_old = lock_guard
                .as_ref()
                .is_some_and(|l| tok_storage::same_lock_path(l.path(), &old_lock_path));
            if held_old {
                // Drop old lock first so old.tok.lock is removed cleanly before acquiring the new one.
                *lock_guard = None;
                *lock_guard = tok_storage::TokFileLock::acquire(&resolved_new).ok();
            }
        }
        if let Ok(mut policy) = state.paths.lock() {
            policy.authorize_path(&resolved_new);
        }
        state
            .agent_api
            .set_active_doc_path(Some(resolved_new.to_string_lossy().into_owned()));
    }
    Ok(res)
}

#[tauri::command]
pub async fn tok_close_document(state: State<'_, AppState>) -> Result<SuccessResponse, String> {
    let session = Arc::clone(&state.session);
    tauri::async_runtime::spawn_blocking(move || {
        if let Ok(mut guard) = session.lock() {
            guard.clear_document();
        }
    })
    .await
    .map_err(|e| e.to_string())?;
    if let Ok(mut lock_guard) = state.active_file_lock.lock() {
        *lock_guard = None;
    }
    if let Ok(mut preview) = state.latest_pdf_preview.lock() {
        *preview = None;
    }
    state.is_dirty.store(false, Ordering::SeqCst);
    state.agent_api.set_active_doc_path(None);
    log::info!("tok_close_document: active document cleared");
    Ok(SuccessResponse { success: true })
}

/// Prints the active document (full or page range for quick test print) directly through the OS print spooler.
#[tauri::command]
pub async fn tok_print_document(
    state: State<'_, AppState>,
    payload: RenderPayload,
) -> Result<Value, String> {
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
    let req = PdfRenderRequest::from_ui_options(
        opts.format.as_deref().or(Some("pdf")),
        opts.color_profile.as_deref(),
        Some(false),
        Some(false),
        Some(false),
    )
    .with_page_range(opts.page_from, opts.page_to);
    let session = Arc::clone(&state.session);
    let fonts_dir = optional_fonts_dir(&state.fonts_dir);

    let temp_path = tauri::async_runtime::spawn_blocking(move || {
        let mut guard = session
            .lock()
            .map_err(|_| "WorkspaceSession lock poisoned".to_string())?;
        let bytes = guard
            .render_pdf_bytes_from_json_or_path(
                doc_json.as_deref(),
                input_path.as_deref(),
                fonts_dir.as_deref(),
                assets_from.as_deref(),
                &req,
            )
            .map_err(|e| e.to_string())?;
        let print_dir = std::env::temp_dir().join("TypesetOK_Print");
        let _ = fs::create_dir_all(&print_dir);
        // Clean stale temporary print PDFs older than 1 hour so %TEMP% does not grow indefinitely.
        if let Ok(entries) = fs::read_dir(&print_dir) {
            let cutoff =
                std::time::SystemTime::now().checked_sub(std::time::Duration::from_secs(3600));
            if let Some(cutoff) = cutoff {
                for entry in entries.flatten() {
                    let p = entry.path();
                    if p.extension()
                        .and_then(|e| e.to_str())
                        .is_some_and(|e| e.eq_ignore_ascii_case("pdf"))
                        && entry
                            .metadata()
                            .and_then(|m| m.modified())
                            .is_ok_and(|mtime| mtime < cutoff)
                    {
                        let _ = fs::remove_file(&p);
                    }
                }
            }
        }
        let stamp = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_millis())
            .unwrap_or(0);
        let tmp_pdf = print_dir.join(format!("print_{stamp}.pdf"));
        fs::write(&tmp_pdf, &bytes).map_err(|e| e.to_string())?;
        log::info!(
            "tok_print_document: prepared {} ({} bytes)",
            tmp_pdf.display(),
            bytes.len()
        );
        Ok::<PathBuf, String>(tmp_pdf)
    })
    .await
    .map_err(|e| e.to_string())??;

    #[cfg(windows)]
    {
        use std::os::windows::ffi::OsStrExt;
        use windows::core::PCWSTR;
        use windows::Win32::UI::Shell::ShellExecuteW;
        use windows::Win32::UI::WindowsAndMessaging::SW_HIDE;
        let verb: Vec<u16> = std::ffi::OsStr::new("print")
            .encode_wide()
            .chain(Some(0))
            .collect();
        let file_w: Vec<u16> = temp_path.as_os_str().encode_wide().chain(Some(0)).collect();
        let res = unsafe {
            ShellExecuteW(
                None,
                PCWSTR(verb.as_ptr()),
                PCWSTR(file_w.as_ptr()),
                PCWSTR::null(),
                PCWSTR::null(),
                SW_HIDE,
            )
        };
        if (res.0 as isize) <= 32 {
            // Fallback: open with default PDF handler so the user can print immediately.
            let open_verb: Vec<u16> = std::ffi::OsStr::new("open")
                .encode_wide()
                .chain(Some(0))
                .collect();
            let res_open = unsafe {
                ShellExecuteW(
                    None,
                    PCWSTR(open_verb.as_ptr()),
                    PCWSTR(file_w.as_ptr()),
                    PCWSTR::null(),
                    PCWSTR::null(),
                    windows::Win32::UI::WindowsAndMessaging::SW_SHOWNORMAL,
                )
            };
            if (res_open.0 as isize) <= 32 {
                return Err(
                    "Could not dispatch document to system printer or PDF viewer".to_string(),
                );
            }
            return Ok(json!({
                "success": true,
                "mode": "viewer_fallback",
                "tempPath": temp_path.to_string_lossy().into_owned()
            }));
        }
        Ok(json!({
            "success": true,
            "mode": "spooler",
            "tempPath": temp_path.to_string_lossy().into_owned()
        }))
    }

    #[cfg(not(windows))]
    {
        Ok(json!({
            "success": true,
            "mode": "temp_pdf",
            "tempPath": temp_path.to_string_lossy().into_owned()
        }))
    }
}

/// Computes volume serial + drive-relative path on Windows for USB drive-letter resilience.
#[cfg(windows)]
fn get_windows_volume_serial(path: &Path) -> Option<u32> {
    use std::os::windows::ffi::OsStrExt;
    use windows_sys::Win32::Storage::FileSystem::GetVolumeInformationW;
    let s = path.to_string_lossy();
    let bytes = s.as_bytes();
    if bytes.len() < 2 || bytes[1] != b':' {
        return None;
    }
    let root = format!("{}:\\", (bytes[0] as char).to_ascii_uppercase());
    let root_w: Vec<u16> = std::ffi::OsStr::new(&root)
        .encode_wide()
        .chain(Some(0))
        .collect();
    let mut serial: u32 = 0;
    let ok = unsafe {
        GetVolumeInformationW(
            root_w.as_ptr(),
            std::ptr::null_mut(),
            0,
            &mut serial,
            std::ptr::null_mut(),
            std::ptr::null_mut(),
            std::ptr::null_mut(),
            0,
        )
    };
    if ok != 0 {
        Some(serial)
    } else {
        None
    }
}

#[tauri::command]
pub fn tok_get_path_volume_info(path: String) -> Value {
    let p = PathBuf::from(path.trim());
    #[cfg(windows)]
    {
        let s = p.to_string_lossy();
        let bytes = s.as_bytes();
        if bytes.len() >= 3 && bytes[1] == b':' && (bytes[2] == b'\\' || bytes[2] == b'/') {
            let rel = s[3..].to_string();
            let serial = get_windows_volume_serial(&p).map(|v| format!("{v:08X}"));
            return json!({ "volumeSerial": serial, "relativePath": rel });
        }
    }
    json!({ "volumeSerial": null, "relativePath": null })
}

/// Resolves a recent project path (including USB drives whose drive letter changed) and authorizes it
/// if it exists and is listed in `tok_recent_projects` or matches a stored volume serial.
#[tauri::command]
pub fn tok_resolve_recent_document(
    state: State<'_, AppState>,
    file_path: String,
    volume_serial: Option<String>,
    relative_path: Option<String>,
) -> Result<Value, String> {
    let raw = file_path.trim();
    if raw.is_empty() || raw.contains('\0') || raw.starts_with(r"\\") || raw.starts_with("//") {
        return Err("Invalid recent document path".to_string());
    }
    let direct = PathBuf::from(raw);
    let is_tok = direct
        .extension()
        .and_then(|e| e.to_str())
        .is_some_and(|e| e.eq_ignore_ascii_case("tok"));
    if !is_tok {
        return Err("Only .tok documents can be resolved".to_string());
    }
    // Check if the path is registered in settings `tok_recent_projects`
    let is_known_recent = state
        .settings
        .lock()
        .ok()
        .and_then(|s| s.snapshot().get("tok_recent_projects").cloned())
        .and_then(|raw_json| serde_json::from_str::<Vec<Value>>(&raw_json).ok())
        .is_some_and(|list| {
            list.iter().any(|item| {
                item.get("path")
                    .and_then(|v| v.as_str())
                    .is_some_and(|p| p.eq_ignore_ascii_case(raw))
            })
        });

    if direct.is_file() && is_known_recent {
        if let Ok(mut policy) = state.paths.lock() {
            policy.authorize_path(&direct);
        }
        return Ok(json!({
            "resolved": true,
            "filePath": direct.to_string_lossy().into_owned(),
            "relocated": false
        }));
    }

    #[cfg(windows)]
    if is_known_recent {
        if let (Some(target_serial_hex), Some(rel)) = (
            volume_serial.as_deref().filter(|s| !s.is_empty()),
            relative_path.as_deref().filter(|s| !s.is_empty()),
        ) {
            if !rel.contains("..") && !rel.starts_with('\\') && !rel.starts_with('/') {
                if let Ok(target_serial) = u32::from_str_radix(target_serial_hex, 16) {
                    use windows_sys::Win32::Storage::FileSystem::GetLogicalDrives;
                    let mask = unsafe { GetLogicalDrives() };
                    for i in 0..26u32 {
                        if (mask & (1 << i)) == 0 {
                            continue;
                        }
                        let letter = (b'A' + i as u8) as char;
                        let candidate_root = PathBuf::from(format!("{letter}:\\"));
                        if get_windows_volume_serial(&candidate_root) == Some(target_serial) {
                            let relocated = candidate_root.join(rel);
                            if relocated.is_file() {
                                if let Ok(mut policy) = state.paths.lock() {
                                    policy.authorize_path(&relocated);
                                }
                                log::info!(
                                    "tok_resolve_recent_document: relocated USB doc {} -> {}",
                                    raw,
                                    relocated.display()
                                );
                                return Ok(json!({
                                    "resolved": true,
                                    "filePath": relocated.to_string_lossy().into_owned(),
                                    "relocated": true
                                }));
                            }
                        }
                    }
                }
            }
        }
    }

    Ok(json!({ "resolved": false, "filePath": raw, "relocated": false }))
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
