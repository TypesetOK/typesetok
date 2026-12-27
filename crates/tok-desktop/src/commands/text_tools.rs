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
pub async fn tok_proofread_sacred_text(
    doc_json: Value,
    options: Option<tok_engine_service::proof::ProofreadOptions>,
) -> Result<Vec<tok_engine_service::proof::SacredProofIssue>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let root: tok_core::model::DocumentRoot =
            serde_json::from_value(doc_json).map_err(|e| e.to_string())?;
        let opts = options.unwrap_or_default();
        Ok(tok_engine_service::proof::proofread_sacred_text_with_options(&root, &opts))
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Builds a font with the donor's Hebrew marks and installs it as a user font.
#[tauri::command]
pub async fn tok_build_nikud_font(
    state: State<'_, AppState>,
    source_base64: String,
    target_base64: String,
    target_name: String,
    options: tok_typeset::nikud_transfer::NikudTransferOptions,
) -> Result<Value, String> {
    let fonts_dir = state.fonts_dir.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let decode = |data: &str| {
            base64::engine::general_purpose::STANDARD
                .decode(data)
                .map_err(|e| e.to_string())
        };
        let built = tok_typeset::nikud_build::build_nikud_font(
            &decode(&source_base64)?,
            &decode(&target_base64)?,
            &options,
        )?;
        let mut report = fonts::install_font_bytes(&built.bytes, &target_name, &fonts_dir)?;
        report["added"] = json!(built.added);
        report["unavailable"] = json!(built.unavailable);
        report["originalFamily"] = json!(built.original_family);
        Ok(report)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn tok_vocalize_text(
    text: String,
    options: Option<tok_core::hebrew::NikudOptions>,
) -> Result<tok_core::hebrew::VocalizeResult, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let opts = options.unwrap_or_default();
        tok_core::hebrew::vocalize_text(&text, &opts)
    })
    .await
    .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn tok_strip_nikud(text: String) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || tok_core::hebrew::strip_nikud(&text))
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn tok_vocalize_word_candidates(word: String) -> Result<Vec<String>, String> {
    tauri::async_runtime::spawn_blocking(move || tok_core::hebrew::vocalize_word_candidates(&word))
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn tok_translate_get_config(
    state: State<'_, AppState>,
) -> Result<crate::translator::TranslateConfigView, String> {
    let snapshot = state
        .settings
        .lock()
        .map_err(|_| "Settings lock poisoned".to_string())?
        .snapshot();
    Ok(crate::translator::get_config_view(&snapshot))
}

#[tauri::command]
pub async fn tok_translate_test_connection(
    state: State<'_, AppState>,
) -> Result<crate::translator::TranslateConnectionStatus, String> {
    let snapshot = state
        .settings
        .lock()
        .map_err(|_| "Settings lock poisoned".to_string())?
        .snapshot();
    Ok(crate::translator::test_connection(&snapshot).await)
}

#[derive(Debug, Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TranslateTextResult {
    pub text: String,
    pub words_translated: usize,
    pub detected_source_lang: tok_core::TranslationLanguage,
}

#[tauri::command]
pub async fn tok_translate_text(
    state: State<'_, AppState>,
    text: String,
    options: Option<tok_core::TranslateOptions>,
) -> Result<TranslateTextResult, String> {
    let snapshot = state
        .settings
        .lock()
        .map_err(|_| "Settings lock poisoned".to_string())?
        .snapshot();
    let opts = options.unwrap_or_default();
    let (translated, words_translated, detected_source_lang) =
        crate::translator::translate_single(&snapshot, &text, &opts).await?;
    Ok(TranslateTextResult {
        text: translated,
        words_translated,
        detected_source_lang,
    })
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
    state: State<'_, AppState>,
    paragraphs: Vec<TranslateParagraphInput>,
    options: Option<tok_core::TranslateOptions>,
) -> Result<TranslateParagraphsResult, String> {
    let snapshot = state
        .settings
        .lock()
        .map_err(|_| "Settings lock poisoned".to_string())?
        .snapshot();
    let opts = options.unwrap_or_default();
    let raw_texts: Vec<String> = paragraphs.iter().map(|p| p.text.clone()).collect();
    let outcome = crate::translator::translate_batch(&snapshot, &raw_texts, &opts).await?;

    let out: Vec<TranslateParagraphOutput> = paragraphs
        .into_iter()
        .zip(outcome.texts)
        .map(|(orig, translated)| {
            let new_len = translated.chars().count();
            let orig_len = orig.text.chars().count();
            // Preserve uniform single-span styling across the full paragraph safely.
            let spans = if orig.spans.len() == 1
                && orig.spans[0].start == 0
                && orig.spans[0].end >= orig_len
                && new_len > 0
            {
                vec![tok_core::TextSpan::new(
                    0,
                    new_len,
                    orig.spans[0].format.clone(),
                )]
            } else {
                Vec::new()
            };
            let words_translated = tok_core::count_words(&orig.text);
            TranslateParagraphOutput {
                text: translated,
                spans,
                words_translated,
            }
        })
        .collect();

    Ok(TranslateParagraphsResult {
        paragraphs: out,
        total_words_translated: outcome.words_translated,
        detected_source_lang: outcome.detected_source_lang,
        elapsed_ms: outcome.elapsed_ms,
    })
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
    let snapshot = state
        .settings
        .lock()
        .map_err(|_| "Settings lock poisoned".to_string())?
        .snapshot();
    let opts = options.unwrap_or_default();
    let start = std::time::Instant::now();

    let in_for_extract = in_path.clone();
    let extracted = tauri::async_runtime::spawn_blocking(move || {
        tok_engine_service::doc_translate::extract_docx_texts(&in_for_extract)
            .map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| e.to_string())??;

    let paragraphs_processed = extracted.texts.len();
    let outcome = crate::translator::translate_batch(&snapshot, &extracted.texts, &opts).await?;
    let translated_texts = outcome.texts;

    let in_for_rebuild = in_path.clone();
    let out_for_rebuild = out_path.clone();
    tauri::async_runtime::spawn_blocking(move || {
        tok_engine_service::doc_translate::rebuild_docx_with_translations(
            &in_for_rebuild,
            &out_for_rebuild,
            extracted,
            &translated_texts,
        )
        .map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| e.to_string())??;

    Ok(tok_engine_service::doc_translate::FileTranslateReport {
        input_path: in_path.to_string_lossy().to_string(),
        output_path: out_path.to_string_lossy().to_string(),
        format: "docx".to_string(),
        paragraphs_processed,
        unique_segments: outcome.unique_segments,
        cache_hits: outcome.cache_hits,
        words_translated: outcome.words_translated,
        pages_count: 0,
        elapsed_ms: start.elapsed().as_millis() as u64,
        detected_source_lang: outcome.detected_source_lang,
    })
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
    let snapshot = state
        .settings
        .lock()
        .map_err(|_| "Settings lock poisoned".to_string())?
        .snapshot();
    let opts = options.unwrap_or_default();
    let fonts_dir = optional_fonts_dir(&state.fonts_dir);
    let start = std::time::Instant::now();

    let in_for_extract = in_path.clone();
    let extracted = tauri::async_runtime::spawn_blocking(move || {
        tok_engine_service::doc_translate::extract_pdf_paragraphs(&in_for_extract)
            .map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| e.to_string())??;

    let raw_texts = extracted.texts();
    let pages_count = extracted.pages_count;
    let paragraphs_processed = raw_texts.len();
    let outcome = crate::translator::translate_batch(&snapshot, &raw_texts, &opts).await?;
    let translated_texts = outcome.texts;

    let in_for_render = in_path.clone();
    let out_for_render = out_path.clone();
    tauri::async_runtime::spawn_blocking(move || {
        tok_engine_service::doc_translate::render_translated_pdf(
            &in_for_render,
            &out_for_render,
            extracted,
            translated_texts,
            fonts_dir.as_deref(),
        )
        .map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| e.to_string())??;

    Ok(tok_engine_service::doc_translate::FileTranslateReport {
        input_path: in_path.to_string_lossy().to_string(),
        output_path: out_path.to_string_lossy().to_string(),
        format: "pdf".to_string(),
        paragraphs_processed,
        unique_segments: outcome.unique_segments,
        cache_hits: outcome.cache_hits,
        words_translated: outcome.words_translated,
        pages_count,
        elapsed_ms: start.elapsed().as_millis() as u64,
        detected_source_lang: outcome.detected_source_lang,
    })
}
