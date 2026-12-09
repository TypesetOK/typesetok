//! Format-preserving offline translation for huge Word (`.docx`) and PDF (`.pdf`) files.
//!
//! - **Word (`.docx`)**: Round-trip XML translation over `word/document.xml`, `footnotes.xml`,
//!   `endnotes.xml`, `comments.xml`, and `header*.xml` / `footer*.xml`. All XML tags, styles,
//!   `<w:pPr>`, `<w:rPr>`, tables, images, drawings, themes, and relationships remain untouched.
//! - **PDF (`.pdf`)**: Vector text extraction (supporting both uncompressed and `FlateDecode`
//!   compressed streams), parallel translation with Translation Memory, and layout-preserving
//!   re-rendering via `tok-pdf` (with full Unicode/RTL/LTR font embedding).

use crate::error::EngineServiceError;
use crate::export::PdfRenderRequest;
use crate::session::WorkspaceSession;
use flate2::read::ZlibDecoder;
use serde::{Deserialize, Serialize};
use std::fs::{self, File};
use std::io::{BufReader, BufWriter, Read, Write};
use std::path::Path;
use std::time::Instant;
use tok_core::id::FractionalIndex;
use tok_core::model::{DocumentRoot, ParagraphNode};
use tok_core::{
    detect_language, translate_batch_parallel, TranslateOptions, TranslationLanguage,
};
use tok_layout_analyzer::pdf_vector::{extract_vector_pages, VectorPageData};
use zip::write::SimpleFileOptions;
use zip::{ZipArchive, ZipWriter};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FileTranslateReport {
    pub input_path: String,
    pub output_path: String,
    pub format: String,
    pub paragraphs_processed: usize,
    pub unique_segments: usize,
    pub cache_hits: usize,
    pub words_translated: usize,
    pub pages_count: usize,
    pub elapsed_ms: u64,
    pub detected_source_lang: TranslationLanguage,
}

fn is_translatable_docx_xml(name: &str) -> bool {
    if !name.starts_with("word/") || !name.ends_with(".xml") {
        return false;
    }
    let file = &name["word/".len()..];
    file == "document.xml"
        || file == "footnotes.xml"
        || file == "endnotes.xml"
        || file == "comments.xml"
        || file.starts_with("header")
        || file.starts_with("footer")
}

fn decode_xml_entities(s: &str) -> String {
    s.replace("&amp;", "&")
        .replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&quot;", "\"")
        .replace("&apos;", "'")
}

fn encode_xml_entities(s: &str) -> String {
    s.replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
}

struct WtSpan {
    tag_start: usize,
    tag_end: usize,
    body_end: usize,
    close_end: usize,
    open_tag: String,
    decoded_text: String,
}

fn collect_wt_spans(xml: &str) -> Vec<WtSpan> {
    let mut spans = Vec::new();
    let mut cursor = 0usize;
    while let Some(rel) = xml[cursor..].find("<w:t") {
        let tag_start = cursor + rel;
        let after_prefix = &xml[tag_start + 4..];
        let Some(first_ch) = after_prefix.chars().next() else {
            break;
        };
        if first_ch != '>' && !first_ch.is_whitespace() {
            cursor = tag_start + 4;
            continue;
        }
        let Some(gt_rel) = xml[tag_start..].find('>') else {
            break;
        };
        let tag_end = tag_start + gt_rel + 1;
        let open_tag = xml[tag_start..tag_end].to_string();
        if open_tag.ends_with("/>") {
            cursor = tag_end;
            continue;
        }
        let Some(close_rel) = xml[tag_end..].find("</w:t>") else {
            break;
        };
        let body_end = tag_end + close_rel;
        let close_end = body_end + 6;
        let raw_body = &xml[tag_end..body_end];
        spans.push(WtSpan {
            tag_start,
            tag_end,
            body_end,
            close_end,
            open_tag,
            decoded_text: decode_xml_entities(raw_body),
        });
        cursor = close_end;
    }
    spans
}

/// Translates a `.docx` file to `output_path` without modifying Word XML structure, styles,
/// tables, headers, footers, footnotes, images, or drawings.
