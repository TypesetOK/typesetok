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
    log::info!("structure: configuring heading numbering");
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
    let cmd_name = cmd
        .get("type")
        .or_else(|| cmd.get("cmd"))
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string();
    if matches!(cmd_name.as_str(), "mark_dirty" | "SetDirty") {
        let dirty = cmd.get("dirty").and_then(|v| v.as_bool()).unwrap_or(true);
        state.is_dirty.store(dirty, Ordering::SeqCst);
        return Ok(json!({ "success": true, "handled": true, "dirty": dirty }));
    }
    let session = Arc::clone(&state.session);
    tauri::async_runtime::spawn_blocking(move || match cmd_name.as_str() {
        "clear_cache" | "ClearCache" => {
            let mut session = session.lock().map_err(|e| e.to_string())?;
            session.clear_cache();
            Ok(json!({ "success": true, "handled": true, "cmd": cmd_name }))
        }
        "recalculate_outline" | "RecalculateOutline" => {
            recalculate_heading_numbers_sync(&session, cmd.get("payload").cloned())
        }
        _ => Err(format!("Unsupported session command: '{cmd_name}'")),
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
pub async fn tok_insert_dedication_section(
    mut doc_json: Value,
    spec: tok_engine_service::sacred_pages::DedicationSpec,
    insert_index: Option<usize>,
) -> Result<Value, String> {
    let raw = doc_json.take();
    tauri::async_runtime::spawn_blocking(move || {
        let mut root: tok_core::model::DocumentRoot =
            serde_json::from_value(raw).map_err(|e| e.to_string())?;
        tok_engine_service::sacred_pages::insert_dedication_section(&mut root, &spec, insert_index);
        serde_json::to_value(root).map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn tok_insert_divider_section(
    mut doc_json: Value,
    spec: tok_engine_service::sacred_pages::DividerSpec,
    insert_index: Option<usize>,
) -> Result<Value, String> {
    let raw = doc_json.take();
    tauri::async_runtime::spawn_blocking(move || {
        let mut root: tok_core::model::DocumentRoot =
            serde_json::from_value(raw).map_err(|e| e.to_string())?;
        tok_engine_service::sacred_pages::insert_divider_section(&mut root, &spec, insert_index);
        serde_json::to_value(root).map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn tok_generate_toc(
    mut doc_json: Value,
    config: tok_typeset::toc::TocConfig,
) -> Result<Value, String> {
    let raw = doc_json.take();
    tauri::async_runtime::spawn_blocking(move || {
        let root: tok_core::model::DocumentRoot =
            serde_json::from_value(raw).map_err(|e| e.to_string())?;
        let preview = tok_engine_service::toc_service::generate_toc_preview(&root, &config);
        serde_json::to_value(preview).map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn tok_insert_toc_section(
    mut doc_json: Value,
    config: tok_typeset::toc::TocConfig,
    insert_index: Option<usize>,
) -> Result<Value, String> {
    let raw = doc_json.take();
    tauri::async_runtime::spawn_blocking(move || {
        let mut root: tok_core::model::DocumentRoot =
            serde_json::from_value(raw).map_err(|e| e.to_string())?;
        let entries =
            tok_engine_service::toc_service::insert_toc_section(&mut root, &config, insert_index);
        let document = serde_json::to_value(root).map_err(|e| e.to_string())?;
        Ok(serde_json::json!({ "document": document, "entries": entries }))
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn tok_generate_indexes(
    mut doc_json: Value,
    config: tok_engine_service::index_service::IndexAppendixConfig,
) -> Result<Value, String> {
    let raw = doc_json.take();
    tauri::async_runtime::spawn_blocking(move || {
        let root: tok_core::model::DocumentRoot =
            serde_json::from_value(raw).map_err(|e| e.to_string())?;
        let report = tok_engine_service::index_service::generate_indexes_report(&root, &config);
        serde_json::to_value(report).map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn tok_insert_index_appendix(
    mut doc_json: Value,
    config: tok_engine_service::index_service::IndexAppendixConfig,
) -> Result<Value, String> {
    let raw = doc_json.take();
    tauri::async_runtime::spawn_blocking(move || {
        let mut root: tok_core::model::DocumentRoot =
            serde_json::from_value(raw).map_err(|e| e.to_string())?;
        let report = tok_engine_service::index_service::insert_index_appendix(&mut root, &config);
        let document = serde_json::to_value(root).map_err(|e| e.to_string())?;
        Ok(serde_json::json!({ "document": document, "report": report }))
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn tok_apply_preflight_waivers(
    report_json: Value,
    waivers: Vec<tok_engine_service::proof::PreflightWaiver>,
) -> Result<Value, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let mut report: tok_pdf::preflight::PreflightReport =
            serde_json::from_value(report_json).map_err(|e| e.to_string())?;
        tok_engine_service::proof::apply_preflight_waivers(&mut report, &waivers);
        serde_json::to_value(report).map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn tok_list_local_ornaments(
    state: State<'_, AppState>,
) -> Result<Vec<tok_engine_service::ornaments_lib::LocalOrnamentEntry>, String> {
    let ornaments_dir = state
        .fonts_dir
        .parent()
        .unwrap_or(&state.fonts_dir)
        .join("ornaments");
    tauri::async_runtime::spawn_blocking(move || {
        tok_engine_service::ornaments_lib::list_local_ornaments(&ornaments_dir)
            .map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn tok_import_local_ornament(
    state: State<'_, AppState>,
    file_path: String,
) -> Result<tok_engine_service::ornaments_lib::LocalOrnamentEntry, String> {
    let resolved = authorize_read_path(&state, &file_path)?;
    let ornaments_dir = state
        .fonts_dir
        .parent()
        .unwrap_or(&state.fonts_dir)
        .join("ornaments");
    let session = Arc::clone(&state.session);
    tauri::async_runtime::spawn_blocking(move || {
        let entry =
            tok_engine_service::ornaments_lib::import_local_ornament(&resolved, &ornaments_dir)
                .map_err(|e| e.to_string())?;
        // Embed bytes into the active package so PDF export and WebView asset protocol can both serve it.
        if let Ok(bytes) = std::fs::read(&entry.path) {
            if let Some(file_name) = Path::new(&entry.path).file_name().and_then(|n| n.to_str()) {
                let pkg_key = format!("ornaments/{file_name}");
                if let Ok(mut sess) = session.lock() {
                    sess.add_package_asset(pkg_key, bytes);
                }
            }
        }
        Ok(entry)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn tok_import_image_asset(
    state: State<'_, AppState>,
    file_path: String,
) -> Result<Value, String> {
    log::info!("structure: importing image asset from {}", file_path);
    let resolved = authorize_read_path(&state, &file_path)?;
    let session = Arc::clone(&state.session);
    let images_dir = state.user_data_dir.join("images");
    tauri::async_runtime::spawn_blocking(move || {
        let ext = resolved
            .extension()
            .and_then(|e| e.to_str())
            .map(|e| e.to_ascii_lowercase())
            .filter(|e| matches!(e.as_str(), "png" | "jpg" | "jpeg" | "svg" | "webp" | "gif"))
            .ok_or_else(|| {
                "Unsupported image format; expected PNG, JPEG, SVG, WebP, or GIF".to_string()
            })?;
        let bytes = std::fs::read(&resolved).map_err(|e| e.to_string())?;
        let raw_name = resolved
            .file_name()
            .and_then(|n| n.to_str())
            .unwrap_or("image.png");
        let safe_name = tok_engine_service::io::sanitize_asset_filename(raw_name);
        let _ = std::fs::create_dir_all(&images_dir);
        let local_copy = images_dir.join(&safe_name);
        std::fs::write(&local_copy, &bytes).map_err(|e| e.to_string())?;

        let asset_path = format!("images/{safe_name}");
        if let Ok(mut sess) = session.lock() {
            sess.add_package_asset(asset_path.clone(), bytes.clone());
        }
        let display_name = resolved
            .file_stem()
            .and_then(|s| s.to_str())
            .unwrap_or("image")
            .to_string();
        let encoded: String = safe_name
            .bytes()
            .map(|b| match b {
                b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => {
                    (b as char).to_string()
                }
                _ => format!("%{b:02X}"),
            })
            .collect();
        let preview_url = if cfg!(windows) {
            format!("http://tok-asset.localhost/images/{encoded}")
        } else {
            format!("tok-asset://localhost/images/{encoded}")
        };
        Ok(json!({
            "assetPath": asset_path,
            "name": display_name,
            "fileName": safe_name,
            "format": ext,
            "sizeBytes": bytes.len(),
            "previewUrl": preview_url,
        }))
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn tok_import_docx_file(
    state: State<'_, AppState>,
    file_path: String,
    options: Option<tok_engine_service::DocxImportOptions>,
) -> Result<Value, String> {
    log::info!("structure: importing DOCX file from {}", file_path);
    let resolved = authorize_read_path(&state, &file_path)?;
    let session = Arc::clone(&state.session);
    let images_dir = state.user_data_dir.join("images");
    tauri::async_runtime::spawn_blocking(move || {
        let opts = options.unwrap_or_default();
        let out =
            tok_engine_service::import_docx_file(&resolved, &opts).map_err(|e| e.to_string())?;
        let mut assets_b64 = serde_json::Map::new();
        if !out.assets.is_empty() {
            let _ = std::fs::create_dir_all(&images_dir);
        }
        let mut sess_guard = session.lock().ok();
        for (path, bytes) in &out.assets {
            if let Some(sess) = sess_guard.as_deref_mut() {
                sess.add_package_asset(path.clone(), bytes.clone());
            }
            if let Some(fname) = std::path::Path::new(path)
                .file_name()
                .and_then(|n| n.to_str())
            {
                let safe_name = tok_engine_service::io::sanitize_asset_filename(fname);
                let _ = std::fs::write(images_dir.join(safe_name), bytes);
            }
            let encoded = base64::engine::general_purpose::STANDARD.encode(bytes);
            assets_b64.insert(path.clone(), Value::String(encoded));
        }
        drop(sess_guard);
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
