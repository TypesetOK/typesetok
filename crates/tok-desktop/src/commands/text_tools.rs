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
pub fn tok_proofread_sacred_text(
    doc_json: Value,
    options: Option<tok_engine_service::proof::ProofreadOptions>,
) -> Result<Vec<tok_engine_service::proof::SacredProofIssue>, String> {
    let root: tok_core::model::DocumentRoot =
        serde_json::from_value(doc_json).map_err(|e| e.to_string())?;
    let opts = options.unwrap_or_default();
    Ok(tok_engine_service::proof::proofread_sacred_text_with_options(&root, &opts))
}

#[tauri::command]
pub fn tok_vocalize_text(
    text: String,
    options: Option<tok_core::hebrew::NikudOptions>,
) -> tok_core::hebrew::VocalizeResult {
    let opts = options.unwrap_or_default();
    tok_core::hebrew::vocalize_text(&text, &opts)
}

#[tauri::command]
pub fn tok_strip_nikud(text: String) -> String {
    tok_core::hebrew::strip_nikud(&text)
}

#[tauri::command]
pub fn tok_vocalize_word_candidates(word: String) -> Vec<String> {
    tok_core::hebrew::vocalize_word_candidates(&word)
}

#[derive(Debug, Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TranslateTextResult {
    pub text: String,
    pub words_translated: usize,
    pub detected_source_lang: tok_core::TranslationLanguage,
}

#[tauri::command]
pub fn tok_translate_text(
    text: String,
    options: Option<tok_core::TranslateOptions>,
) -> TranslateTextResult {
    let opts = options.unwrap_or_default();
    let detected = tok_core::detect_language(&text);
    let (translated, words_translated) = tok_core::translate_text(&text, &opts);
    TranslateTextResult {
        text: translated,
        words_translated,
        detected_source_lang: detected,
    }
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
    paragraphs: Vec<TranslateParagraphInput>,
    options: Option<tok_core::TranslateOptions>,
) -> Result<TranslateParagraphsResult, String> {
    let opts = options.unwrap_or_default();
    tauri::async_runtime::spawn_blocking(move || {
        use rayon::prelude::*;
        let start = std::time::Instant::now();
        let detected = paragraphs
            .iter()
            .find(|p| !p.text.trim().is_empty())
            .map(|p| tok_core::detect_language(&p.text))
            .unwrap_or(tok_core::TranslationLanguage::He);
        let mut resolved_opts = opts;
        if resolved_opts.source_lang == tok_core::TranslationLanguage::Auto {
            resolved_opts.source_lang = detected;
        }
        let out: Vec<TranslateParagraphOutput> = paragraphs
            .par_iter()
            .map(|p| {
                let (text, spans, words_translated) =
                    tok_core::translate_paragraph_with_spans(&p.text, &p.spans, &resolved_opts);
                TranslateParagraphOutput {
                    text,
                    spans,
                    words_translated,
                }
            })
            .collect();
        let total_words_translated: usize = out.iter().map(|p| p.words_translated).sum();
        TranslateParagraphsResult {
            paragraphs: out,
            total_words_translated,
            detected_source_lang: detected,
            elapsed_ms: start.elapsed().as_millis() as u64,
        }
    })
    .await
    .map_err(|e| e.to_string())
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
    let opts = options.unwrap_or_default();
    tauri::async_runtime::spawn_blocking(move || {
        tok_engine_service::doc_translate::translate_docx_file(&in_path, &out_path, &opts)
            .map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| e.to_string())?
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
    let opts = options.unwrap_or_default();
    let fonts_dir = optional_fonts_dir(&state.fonts_dir);
    tauri::async_runtime::spawn_blocking(move || {
        tok_engine_service::doc_translate::translate_pdf_file(
            &in_path,
            &out_path,
            &opts,
            fonts_dir.as_deref(),
        )
        .map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}

