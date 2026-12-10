//! Professional OOXML (`.docx`) Importer for TypesetOK.
//!
//! Converts `.docx` archives or raw OOXML parts into a native [`DocumentRoot`]
//! with extracted binary assets and structured [`ImportReport`] diagnostics.

pub mod archive;
pub mod document;
pub mod images;
pub mod ir;
pub mod mapper;
pub mod notes;
pub mod numbering;
pub mod sections;
pub mod settings;
pub mod styles;
pub mod tables;

use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use thiserror::Error;
use tok_core::id::FractionalIndex;
use tok_core::model::{
    DocumentRoot, Flow, FlowId, FlowType, ParagraphNode, TableBlock, TableCell, TableRow,
    TableRules,
};
use tok_core::spans::TextSpan;
use tok_core::styles::CharacterFormat;

/// Errors produced during DOCX archive reading or OOXML parsing.
#[derive(Debug, Error)]
pub enum DocxImportError {
    #[error("I/O error reading DOCX: {0}")]
    Io(#[from] std::io::Error),
    #[error("Invalid or corrupted DOCX ZIP archive: {0}")]
    Zip(String),
    #[error("Missing required OOXML part: {0}")]
    MissingPart(String),
    #[error("XML parse error in {part}: {message}")]
    XmlParse { part: String, message: String },
    #[error("DOCX archive exceeds safety limit: {0}")]
    SizeLimitExceeded(String),
    #[error("DOCX document contains no importable content")]
    EmptyDocument,
}

/// Severity level for non-fatal import diagnostics.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum WarningSeverity {
    Info,
    Warning,
}

/// Diagnostic item emitted whenever an OOXML feature is degraded, approximated,
/// or preserved via fallback so nothing is silently discarded.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportWarning {
    pub code: String,
    pub severity: WarningSeverity,
    pub message: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub location: Option<String>,
}

impl ImportWarning {
    pub fn info(code: impl Into<String>, message: impl Into<String>) -> Self {
        Self {
            code: code.into(),
            severity: WarningSeverity::Info,
            message: message.into(),
            location: None,
        }
    }

    pub fn warn(code: impl Into<String>, message: impl Into<String>) -> Self {
        Self {
            code: code.into(),
            severity: WarningSeverity::Warning,
            message: message.into(),
            location: None,
        }
    }

    pub fn with_location(mut self, loc: impl Into<String>) -> Self {
        self.location = Some(loc.into());
        self
    }
}

/// Summary statistics and diagnostics produced by a DOCX import.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportReport {
    pub paragraph_count: usize,
    pub table_count: usize,
    pub footnote_count: usize,
    pub endnote_count: usize,
    pub image_count: usize,
    pub section_count: usize,
    pub link_count: usize,
    pub style_count: usize,
    pub word_count: usize,
    pub detected_language: String,
    pub detected_direction: String,
    pub referenced_fonts: Vec<String>,
    pub warnings: Vec<ImportWarning>,
}

/// Configuration options for DOCX import.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DocxImportOptions {
    #[serde(default)]
    pub title: Option<String>,
    #[serde(default = "default_footnote_numbering")]
    pub footnote_numbering: String,
    #[serde(default = "default_true")]
    pub apply_page_settings: bool,
    #[serde(default = "default_true")]
    pub preserve_tracked_insertions: bool,
}

fn default_footnote_numbering() -> String {
    "hebrew".to_string()
}

fn default_true() -> bool {
    true
}

impl Default for DocxImportOptions {
    fn default() -> Self {
        Self {
            title: None,
            footnote_numbering: default_footnote_numbering(),
            apply_page_settings: true,
            preserve_tracked_insertions: true,
        }
    }
}

/// Complete output of the DOCX import pipeline: canonical `DocumentRoot`,
/// extracted binary media assets (keyed by package asset path such as `images/...`),
/// and structured diagnostics.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DocxImportOutput {
    pub document: DocumentRoot,
    #[serde(skip)]
    pub assets: HashMap<String, Vec<u8>>,
    pub asset_paths: Vec<String>,
    pub report: ImportReport,
}

/// Legacy XML-parts input preserved for backwards-compatible callers.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DocxImportInput {
    pub title: String,
    pub document_xml: String,
    #[serde(default)]
    pub footnotes_xml: Option<String>,
}

/// Cleans a filename or raw title into a readable document title.
pub fn clean_document_title(raw: &str) -> String {
    let base = raw
        .rsplit(['/', '\\'])
        .next()
        .unwrap_or(raw);
    let stripped = base
        .strip_suffix(".docx")
        .or_else(|| base.strip_suffix(".DOCX"))
        .or_else(|| base.strip_suffix(".tok"))
        .unwrap_or(base)
        .replace('_', " ")
        .trim()
        .to_string();
    if stripped.is_empty() {
        "מסמך ללא שם".to_string()
    } else {
        stripped
    }
}

/// Legacy compatibility entry point for raw XML parts.
pub fn import_docx_to_document(input: &DocxImportInput) -> DocumentRoot {
    let mut doc = DocumentRoot::new(&input.title);
    let mut main_paras = Vec::new();
    let mut idx_counter = 1usize;

    let mut rest = input.document_xml.as_str();
    while let Some(p_pos) = rest.find("<w:p") {
        let after_p = &rest[p_pos..];
        let Some(p_end) = after_p.find("</w:p>") else {
            break;
        };
        let p_xml = &after_p[..p_end + 6];
        rest = &after_p[p_end + 6..];

        let mut text = String::new();
        let mut t_scan = p_xml;
        while let Some(t_pos) = t_scan.find("<w:t") {
            let after_t = &t_scan[t_pos..];
            let Some(gt) = after_t.find('>') else {
                break;
            };
            let body = &after_t[gt + 1..];
            let Some(close_t) = body.find("</w:t>") else {
                break;
            };
            text.push_str(&body[..close_t]);
            t_scan = &body[close_t + 6..];
        }

        if !text.trim().is_empty() {
            let p = ParagraphNode::new(
                FractionalIndex::new(format!("{idx_counter:06}")),
                "default-body",
                &text,
            );
            main_paras.push(p);
            idx_counter += 1;
        }
    }

    if let Some(flow) = doc.sections[0].main_flow_mut() {
        flow.paragraphs = main_paras;
    }
    let _ = (
        &TableBlock::default,
        &TableRow {
            cells: Vec::new(),
            is_header: false,
        },
        &TableCell {
            text: String::new(),
            spans: Vec::new(),
            alignment: None,
        },
        &TableRules::All,
        &TextSpan::new(0, 0, CharacterFormat::default()),
        &Flow::new(FlowId::main(), FlowType::Main),
    );
    doc
}
