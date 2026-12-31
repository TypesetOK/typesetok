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
pub async fn tok_show_open_dialog(
    app: AppHandle,
    state: State<'_, AppState>,
    options: Option<DialogOptions>,
) -> Result<Option<String>, String> {
    log::info!("dialog: opening file picker dialog");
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
        let path = fp.into_path().map_err(|e| {
            log::error!("dialog: failed to resolve picked path: {e}");
            e.to_string()
        })?;
        log::info!("dialog: user selected file {}", path.display());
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
        let path = fp.into_path().map_err(|e| {
            log::error!("dialog: failed to resolve picked path: {e}");
            e.to_string()
        })?;
        log::info!("dialog: user selected file {}", path.display());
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
        let path = fp.into_path().map_err(|e| {
            log::error!("dialog: failed to resolve picked path: {e}");
            e.to_string()
        })?;
        log::info!("dialog: user selected file {}", path.display());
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
