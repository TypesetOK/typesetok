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
pub fn translate_docx_file(
    input_path: &Path,
    output_path: &Path,
    opts: &TranslateOptions,
) -> Result<FileTranslateReport, EngineServiceError> {
    let start = Instant::now();
    let file = File::open(input_path)?;
    let mut archive = ZipArchive::new(BufReader::new(file))
        .map_err(|e| EngineServiceError::Parse(format!("Invalid DOCX archive: {e}")))?;

    // Collect all XML parts to translate in one parallel batch for maximum TM cache reuse
    struct XmlPart {
        name: String,
        xml: String,
        spans: Vec<WtSpan>,
    }

    let mut xml_parts: Vec<XmlPart> = Vec::new();
    let mut all_texts: Vec<String> = Vec::new();

    for i in 0..archive.len() {
        let mut entry = archive
            .by_index(i)
            .map_err(|e| EngineServiceError::Parse(format!("DOCX entry error: {e}")))?;
        let name = entry
            .name()
            .map_err(|e| EngineServiceError::Parse(format!("DOCX entry name error: {e}")))?
            .to_string();
        if is_translatable_docx_xml(&name) {
            let mut xml = String::new();
            entry.read_to_string(&mut xml)?;
            let spans = collect_wt_spans(&xml);
            for sp in &spans {
                all_texts.push(sp.decoded_text.clone());
            }
            xml_parts.push(XmlPart { name, xml, spans });
        }
    }

    let (translated_texts, stats) = translate_batch_parallel(&all_texts, opts);

    // Rebuild translated XML strings
    let mut rebuilt_xml: std::collections::HashMap<String, String> =
        std::collections::HashMap::with_capacity(xml_parts.len());
    let mut text_cursor = 0usize;

    for part in xml_parts {
        let mut out = String::with_capacity(part.xml.len() + 64);
        let mut xml_cursor = 0usize;
        for sp in &part.spans {
            out.push_str(&part.xml[xml_cursor..sp.tag_start]);
            let tr = &translated_texts[text_cursor];
            text_cursor += 1;

            let needs_preserve = tr.starts_with(' ') || tr.ends_with(' ');
            if needs_preserve && !sp.open_tag.contains("xml:space=") {
                let tag_inner = &sp.open_tag[..sp.open_tag.len() - 1];
                out.push_str(tag_inner);
                out.push_str(" xml:space=\"preserve\">");
            } else {
                out.push_str(&sp.open_tag);
            }
            out.push_str(&encode_xml_entities(tr));
            out.push_str("</w:t>");
            let _ = (sp.tag_end, sp.body_end);
            xml_cursor = sp.close_end;
        }
        out.push_str(&part.xml[xml_cursor..]);
        rebuilt_xml.insert(part.name, out);
    }

    // Write output DOCX atomically via temporary file in the same directory
    if let Some(parent) = output_path.parent() {
        if !parent.as_os_str().is_empty() {
            fs::create_dir_all(parent)?;
        }
    }
    let tmp_path = output_path.with_extension("docx.tmp");
    {
        let out_file = File::create(&tmp_path)?;
        let mut writer = ZipWriter::new(BufWriter::new(out_file));

        // Re-open archive to stream untouched binary entries with raw_copy_file
        let in_file = File::open(input_path)?;
        let mut in_archive = ZipArchive::new(BufReader::new(in_file))
            .map_err(|e| EngineServiceError::Parse(format!("Invalid DOCX archive: {e}")))?;

        for i in 0..in_archive.len() {
            let entry = in_archive
                .by_index(i)
                .map_err(|e| EngineServiceError::Parse(format!("DOCX entry error: {e}")))?;
            let name = entry
                .name()
                .map_err(|e| EngineServiceError::Parse(format!("DOCX entry name error: {e}")))?
                .to_string();
            if let Some(new_xml) = rebuilt_xml.get(&name) {
                let options = SimpleFileOptions::default()
                    .compression_method(zip::CompressionMethod::Deflated);
                writer
                    .start_file(&name, options)
                    .map_err(|e| EngineServiceError::Io(std::io::Error::other(e.to_string())))?;
                writer.write_all(new_xml.as_bytes())?;
            } else {
                writer
                    .raw_copy_file(entry)
                    .map_err(|e| EngineServiceError::Io(std::io::Error::other(e.to_string())))?;
            }
        }
        writer
            .finish()
            .map_err(|e| EngineServiceError::Io(std::io::Error::other(e.to_string())))?;
    }
    fs::rename(&tmp_path, output_path)?;

    Ok(FileTranslateReport {
        input_path: input_path.to_string_lossy().to_string(),
        output_path: output_path.to_string_lossy().to_string(),
        format: "docx".to_string(),
        paragraphs_processed: stats.paragraphs_processed,
        unique_segments: stats.unique_segments,
        cache_hits: stats.cache_hits,
        words_translated: stats.words_translated,
        pages_count: 0,
        elapsed_ms: start.elapsed().as_millis() as u64,
        detected_source_lang: stats.detected_source_lang,
    })
}

