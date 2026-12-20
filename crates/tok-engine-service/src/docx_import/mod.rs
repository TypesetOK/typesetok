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
use std::fs;
use std::path::Path;
use thiserror::Error;
use tok_core::model::DocumentRoot;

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
    let base = raw.rsplit(['/', '\\']).next().unwrap_or(raw);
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

/// Imports a `.docx` byte buffer through the full OOXML pipeline.
pub fn import_docx_bytes(
    bytes: &[u8],
    file_name_hint: Option<&str>,
    options: &DocxImportOptions,
) -> Result<DocxImportOutput, DocxImportError> {
    let pkg = archive::read_docx_bytes(bytes)?;
    import_docx_package(&pkg, file_name_hint, options)
}

/// Imports a `.docx` file from disk through the full OOXML pipeline.
pub fn import_docx_file(
    path: impl AsRef<Path>,
    options: &DocxImportOptions,
) -> Result<DocxImportOutput, DocxImportError> {
    let p = path.as_ref();
    const MAX_DOCX_FILE_BYTES: u64 = 128 * 1024 * 1024;
    let meta = fs::metadata(p)?;
    if meta.len() > MAX_DOCX_FILE_BYTES {
        return Err(DocxImportError::Zip(
            "DOCX file exceeds maximum allowed size (128 MB)".to_string(),
        ));
    }
    let bytes = fs::read(p)?;
    let hint = p.file_name().and_then(|s| s.to_str());
    import_docx_bytes(&bytes, hint, options)
}

/// Runs the IR, style, numbering, note, and mapping stages on an extracted [`archive::DocxPackage`].
pub fn import_docx_package(
    pkg: &archive::DocxPackage,
    file_name_hint: Option<&str>,
    options: &DocxImportOptions,
) -> Result<DocxImportOutput, DocxImportError> {
    let mut warnings = Vec::new();
    let mut sheet = match pkg.styles_xml.as_deref() {
        Some(xml) => styles::parse_styles_xml(xml)?,
        None => styles::StyleSheet::default(),
    };
    let numbering_reg = match pkg.numbering_xml.as_deref() {
        Some(xml) => numbering::parse_numbering_xml(xml)?,
        None => numbering::NumberingRegistry::default(),
    };

    let mut doc_settings = settings::DocxSettings::default();
    if let Some(ref sxml) = pkg.settings_xml {
        settings::parse_settings_xml(sxml, &mut doc_settings)?;
    }
    if let Some(ref cxml) = pkg.core_props_xml {
        settings::parse_core_props_xml(cxml, &mut doc_settings)?;
    }
    if let Some(ref txml) = pkg.theme_xml {
        sheet.theme = styles::parse_theme_xml(txml, doc_settings.theme_font_bidi.as_deref());
    }

    let empty_rels = HashMap::new();
    let doc_rels = pkg
        .relationships
        .get("word/document.xml")
        .unwrap_or(&empty_rels);
    let (blocks, final_sect_pr) =
        document::parse_document_body(&pkg.document_xml, doc_rels, &mut warnings)?;

    let fn_rels = pkg
        .relationships
        .get("word/footnotes.xml")
        .unwrap_or(&empty_rels);
    let footnotes = match pkg.footnotes_xml.as_deref() {
        Some(xml) => notes::parse_notes_xml(xml, false, fn_rels, &mut warnings)?,
        None => HashMap::new(),
    };

    let en_rels = pkg
        .relationships
        .get("word/endnotes.xml")
        .unwrap_or(&empty_rels);
    let endnotes = match pkg.endnotes_xml.as_deref() {
        Some(xml) => notes::parse_notes_xml(xml, true, en_rels, &mut warnings)?,
        None => HashMap::new(),
    };

    let ir_doc = ir::IrDocument {
        blocks,
        final_sect_pr,
        footnotes,
        endnotes,
    };

    let title = clean_document_title(file_name_hint.unwrap_or(""));
    mapper::map_ir_to_document(
        &ir_doc,
        pkg,
        &sheet,
        &numbering_reg,
        &doc_settings,
        &title,
        options,
        warnings,
    )
}

/// Legacy compatibility entry point for raw XML parts.
pub fn import_docx_to_document(input: &DocxImportInput) -> DocumentRoot {
    let pkg = archive::DocxPackage {
        document_xml: input.document_xml.clone(),
        footnotes_xml: input.footnotes_xml.clone(),
        ..Default::default()
    };
    let opts = DocxImportOptions {
        title: Some(input.title.clone()),
        ..Default::default()
    };
    match import_docx_package(&pkg, Some(&input.title), &opts) {
        Ok(out) => out.document,
        Err(_) => DocumentRoot::new(&input.title),
    }
}
