mod ai_agent;
mod dialogs_import;
mod document;
mod fonts_logs;
mod otzaria;
mod plugins_updater;
mod settings_window;
mod structure;
mod text_tools;

pub use ai_agent::*;
pub use dialogs_import::*;
pub use document::*;
pub use fonts_logs::*;
pub use otzaria::*;
pub use plugins_updater::*;
pub use settings_window::*;
pub use structure::*;
pub use text_tools::*;

use crate::state::AppState;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::path::{Path, PathBuf};

pub(super) const MAX_DECOMPRESSED_BYTES: u64 = 64 * 1024 * 1024;

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SuccessResponse {
    pub success: bool,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SaveDocumentResponse {
    pub success: bool,
    pub file_path: String,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MaximizeResponse {
    pub success: bool,
    pub is_maximized: bool,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct IsMaximizedResponse {
    pub is_maximized: bool,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AppInfoResponse {
    pub version: &'static str,
    pub name: &'static str,
    pub repo_url: &'static str,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TypesetResponse {
    pub success: bool,
    pub pages: Value,
    pub preflight: Option<Value>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub superseded: Option<bool>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PreflightResponse {
    pub success: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub report: Option<Value>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DialogFilter {
    pub name: String,
    pub extensions: Vec<String>,
}

#[derive(Debug, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct DialogOptions {
    pub default_path: Option<String>,
    pub filters: Option<Vec<DialogFilter>>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SaveDocumentPayload {
    pub document: Value,
    pub file_path: String,
    pub assets_from: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TypesetPayload {
    pub document: Option<Value>,
    pub input_path: Option<String>,
    pub assets_from: Option<String>,
    pub with_preflight: Option<bool>,
    pub incremental: Option<bool>,
    pub modified_node_id: Option<tok_core::NodeId>,
    /// Active 0-based viewport page index for filtering off-screen glyph arrays.
    pub viewport_page: Option<usize>,
    /// Number of pages around `viewport_page` to keep full glyph arrays for (default 3).
    pub viewport_radius: Option<usize>,
    /// Reuse the document already loaded inside `WorkspaceSession` instead of re-sending JSON.
    pub use_active_session: Option<bool>,
    /// Export format id (`pdfx1a`, `pdfx4`, `pdf`) the print check is evaluated against.
    pub preflight_standard: Option<String>,
    /// Whether the print check assumes bleed (the export dialog's bleed switch).
    pub preflight_bleed: Option<bool>,
}

#[derive(Debug, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct RenderPdfOptions {
    pub format: Option<String>,
    pub color_profile: Option<String>,
    pub bleed: Option<bool>,
    pub crop_marks: Option<bool>,
    pub registration_marks: Option<bool>,
    /// First and last page to export (1-based, inclusive); both missing exports every page.
    pub page_from: Option<usize>,
    pub page_to: Option<usize>,
    pub imposition_booklet: Option<bool>,
    pub imposition_rtl: Option<bool>,
    pub imposition_creep_pt: Option<f32>,
    pub rendering_intent: Option<String>,
    pub external_icc_base64: Option<String>,
    #[serde(alias = "linearize")]
    pub fast_web_view: Option<bool>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RenderPayload {
    pub input_path: Option<String>,
    pub document: Option<Value>,
    pub output_path: Option<String>,
    pub options: Option<RenderPdfOptions>,
    pub assets_from: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PreflightPayload {
    pub document: Option<Value>,
    pub input_path: Option<String>,
    pub assets_from: Option<String>,
    pub standard: Option<String>,
    pub bleed: Option<bool>,
    #[serde(default)]
    pub color_profile: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StartupTimings {
    pub nav_start: Option<f64>,
    pub html_loaded: Option<f64>,
    pub script_start: Option<f64>,
    pub dcl_start: Option<f64>,
    pub ui_built: Option<f64>,
    pub dom_content_loaded: Option<f64>,
    pub fcp: Option<f64>,
}

pub(super) fn json_value_to_string(v: &Value) -> Result<String, String> {
    match v {
        Value::String(s) => Ok(s.clone()),
        other => serde_json::to_string(other).map_err(|e| e.to_string()),
    }
}

pub(super) fn optional_fonts_dir(dir: &Path) -> Option<PathBuf> {
    if dir.is_dir() {
        Some(dir.to_path_buf())
    } else {
        None
    }
}

pub(super) fn authorize_read_path(state: &AppState, raw: &str) -> Result<PathBuf, String> {
    let p = PathBuf::from(raw);
    let paths = state.paths.lock().map_err(|_| "PathPolicy lock poisoned")?;
    paths.assert_authorized(&p)
}
