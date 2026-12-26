//! Format-preserving extraction and rebuild helpers for Word (`.docx`) and PDF (`.pdf`) translation.
//!
//! Actual translation is supplied by the caller (using a configured external translation API)
//! so `tok-engine-service` stays free of network dependencies.
//!
//! - **Word (`.docx`)**: Round-trip XML replacement over `word/document.xml`, `footnotes.xml`,
//!   `endnotes.xml`, `comments.xml`, and `header*.xml` / `footer*.xml`. All XML tags, styles,
//!   `<w:pPr>`, `<w:rPr>`, tables, images, drawings, themes, and relationships remain untouched.
//! - **PDF (`.pdf`)**: Vector text extraction (supporting uncompressed and `FlateDecode` streams)
//!   and layout-preserving re-rendering via `tok-pdf` with embedded Unicode fonts.

use crate::error::EngineServiceError;
use crate::export::PdfRenderRequest;
use crate::session::WorkspaceSession;
use flate2::read::ZlibDecoder;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::fs::{self, File};
use std::io::{BufReader, BufWriter, Read, Write};
use std::path::Path;
use tok_core::id::FractionalIndex;
use tok_core::model::{DocumentRoot, ParagraphNode};
use tok_core::TranslationLanguage;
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

pub struct DocxWtSpan {
    tag_start: usize,
    close_end: usize,
    open_tag: String,
    pub decoded_text: String,
}

pub struct DocxXmlPart {
    name: String,
    xml: String,
    spans: Vec<DocxWtSpan>,
}

pub struct ExtractedDocx {
    parts: Vec<DocxXmlPart>,
    pub texts: Vec<String>,
}

pub struct ExtractedPdfParagraph {
    page_idx: usize,
    pub text: String,
    is_heading: bool,
}

pub struct ExtractedPdf {
    paragraphs: Vec<ExtractedPdfParagraph>,
    pub pages_count: usize,
    page_w_pt: f32,
    page_h_pt: f32,
}

impl ExtractedPdf {
    pub fn texts(&self) -> Vec<String> {
        self.paragraphs.iter().map(|p| p.text.clone()).collect()
    }
}

fn is_translatable_docx_xml(name: &str) -> bool {
    if name.contains('\0') || name.contains('\\') || name.contains("..") {
        return false;
    }
    if !name.starts_with("word/") || !name.ends_with(".xml") {
        return false;
    }
    let file = &name["word/".len()..];
    if file.contains('/') {
        return false;
    }
    file == "document.xml"
        || file == "footnotes.xml"
        || file == "endnotes.xml"
        || file == "comments.xml"
        || file.starts_with("header")
        || file.starts_with("footer")
}

fn decode_xml_entities(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    let bytes = s.as_bytes();
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'&' {
            if let Some(semi_rel) = s[i..].find(';') {
                let entity = &s[i + 1..i + semi_rel];
                let decoded = match entity {
                    "amp" => Some('&'.to_string()),
                    "lt" => Some('<'.to_string()),
                    "gt" => Some('>'.to_string()),
                    "quot" => Some('"'.to_string()),
                    "apos" => Some('\''.to_string()),
                    _ if entity.starts_with("#x") || entity.starts_with("#X") => {
                        u32::from_str_radix(&entity[2..], 16)
                            .ok()
                            .and_then(char::from_u32)
                            .map(|c| c.to_string())
                    }
                    _ if entity.starts_with('#') => entity[1..]
                        .parse::<u32>()
                        .ok()
                        .and_then(char::from_u32)
                        .map(|c| c.to_string()),
                    _ => None,
                };
                if let Some(ch) = decoded {
                    out.push_str(&ch);
                    i += semi_rel + 1;
                    continue;
                }
            }
        }
        let ch = s[i..].chars().next().unwrap();
        out.push(ch);
        i += ch.len_utf8();
    }
    out
}

fn encode_xml_entities(s: &str) -> String {
    s.replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
}

fn collect_wt_spans(xml: &str) -> Vec<DocxWtSpan> {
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
        spans.push(DocxWtSpan {
            tag_start,
            close_end,
            open_tag,
            decoded_text: decode_xml_entities(raw_body),
        });
        cursor = close_end;
    }
    spans
}

/// Extracts all translatable `<w:t>` segments from a `.docx` archive.
pub fn extract_docx_texts(input_path: &Path) -> Result<ExtractedDocx, EngineServiceError> {
    let file = File::open(input_path)?;
    let mut archive = ZipArchive::new(BufReader::new(file))
        .map_err(|e| EngineServiceError::Parse(format!("Invalid DOCX archive: {e}")))?;

    const MAX_DOCX_ENTRIES: usize = 10_000;
    const MAX_DOCX_ENTRY_BYTES: u64 = 64 * 1024 * 1024;
    const MAX_DOCX_TOTAL_BYTES: u64 = 256 * 1024 * 1024;

    if archive.len() > MAX_DOCX_ENTRIES {
        return Err(EngineServiceError::Parse(format!(
            "DOCX archive exceeds max entry limit ({MAX_DOCX_ENTRIES})"
        )));
    }

    let mut parts: Vec<DocxXmlPart> = Vec::new();
    let mut texts: Vec<String> = Vec::new();
    let mut total_read: u64 = 0;

    for i in 0..archive.len() {
        let entry = archive
            .by_index(i)
            .map_err(|e| EngineServiceError::Parse(format!("DOCX entry error: {e}")))?;
        let name = entry
            .name()
            .map_err(|e| EngineServiceError::Parse(format!("DOCX entry name error: {e}")))?
            .to_string();
        if is_translatable_docx_xml(&name) {
            let mut raw_bytes = Vec::new();
            entry
                .take(MAX_DOCX_ENTRY_BYTES + 1)
                .read_to_end(&mut raw_bytes)?;
            if raw_bytes.len() as u64 > MAX_DOCX_ENTRY_BYTES {
                return Err(EngineServiceError::Parse(format!(
                    "DOCX entry '{name}' exceeds max size limit ({MAX_DOCX_ENTRY_BYTES} bytes)"
                )));
            }
            total_read = total_read.saturating_add(raw_bytes.len() as u64);
            if total_read > MAX_DOCX_TOTAL_BYTES {
                return Err(EngineServiceError::Parse(format!(
                    "DOCX total decompressed size exceeds {MAX_DOCX_TOTAL_BYTES} bytes"
                )));
            }
            let xml = String::from_utf8(raw_bytes).map_err(|e| {
                EngineServiceError::Parse(format!("DOCX entry '{name}' is not valid UTF-8: {e}"))
            })?;
            let spans = collect_wt_spans(&xml);
            for sp in &spans {
                texts.push(sp.decoded_text.clone());
            }
            parts.push(DocxXmlPart { name, xml, spans });
        }
    }

    Ok(ExtractedDocx { parts, texts })
}

/// Rebuilds a `.docx` file at `output_path` replacing `<w:t>` texts with `translated_texts`
/// while preserving all XML structure, styles, tables, headers, footers, footnotes, and binary assets.
pub fn rebuild_docx_with_translations(
    input_path: &Path,
    output_path: &Path,
    extracted: ExtractedDocx,
    translated_texts: &[String],
) -> Result<(), EngineServiceError> {
    if translated_texts.len() != extracted.texts.len() {
        return Err(EngineServiceError::Parse(format!(
            "Translated segment count mismatch: expected {}, got {}",
            extracted.texts.len(),
            translated_texts.len()
        )));
    }

    let mut rebuilt_xml: HashMap<String, String> = HashMap::with_capacity(extracted.parts.len());
    let mut text_cursor = 0usize;

    for part in extracted.parts {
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
            xml_cursor = sp.close_end;
        }
        out.push_str(&part.xml[xml_cursor..]);
        rebuilt_xml.insert(part.name, out);
    }

    if let Some(parent) = output_path.parent() {
        if !parent.as_os_str().is_empty() {
            fs::create_dir_all(parent)?;
        }
    }
    let unique_suffix = format!(
        "tok_tmp_{}_{}.docx",
        std::process::id(),
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_nanos())
            .unwrap_or(0)
    );
    let tmp_path = output_path.with_file_name(unique_suffix);
    {
        let out_file = File::create(&tmp_path)?;
        let mut writer = ZipWriter::new(BufWriter::new(out_file));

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
    Ok(())
}

fn find_subslice(haystack: &[u8], needle: &[u8]) -> Option<usize> {
    haystack.windows(needle.len()).position(|w| w == needle)
}

fn extract_pdf_pages_all_streams(
    pdf_bytes: &[u8],
) -> Result<Vec<VectorPageData>, EngineServiceError> {
    if !pdf_bytes.starts_with(b"%PDF-") {
        return Err(EngineServiceError::Parse(
            "Input file is not a valid PDF (%PDF- header missing)".into(),
        ));
    }

    let mut pages = extract_vector_pages(pdf_bytes, 1, usize::MAX).unwrap_or_default();
    if !pages.is_empty() {
        return Ok(pages);
    }

    let mut synthetic_pdf = Vec::from(&b"%PDF-1.4\n"[..]);
    let mut pos = 0usize;
    while let Some(rel) = find_subslice(&pdf_bytes[pos..], b"stream") {
        let stream_kw = pos + rel;
        let after_kw = &pdf_bytes[stream_kw + 6..];
        let data_offset = if after_kw.starts_with(b"\r\n") {
            2
        } else if after_kw.starts_with(b"\n") {
            1
        } else {
            pos = stream_kw + 6;
            continue;
        };
        let data_start = stream_kw + 6 + data_offset;
        let Some(end_rel) = find_subslice(&pdf_bytes[data_start..], b"endstream") else {
            break;
        };
        let raw_stream = &pdf_bytes[data_start..data_start + end_rel];
        let trimmed = raw_stream
            .strip_suffix(b"\r\n")
            .or_else(|| raw_stream.strip_suffix(b"\n"))
            .unwrap_or(raw_stream);

        const MAX_PDF_STREAM_BYTES: u64 = 64 * 1024 * 1024;
        let mut decoder = ZlibDecoder::new(trimmed).take(MAX_PDF_STREAM_BYTES + 1);
        let mut decompressed = Vec::new();
        if decoder.read_to_end(&mut decompressed).is_ok()
            && !decompressed.is_empty()
            && (decompressed.len() as u64) <= MAX_PDF_STREAM_BYTES
        {
            synthetic_pdf.extend_from_slice(&decompressed);
            synthetic_pdf.push(b'\n');
        }
        pos = data_start + end_rel + 9;
    }

    if synthetic_pdf.len() > 16 {
        pages = extract_vector_pages(&synthetic_pdf, 1, usize::MAX).unwrap_or_default();
    }
    Ok(pages)
}

fn group_page_spans_to_paragraphs(page: &VectorPageData) -> Vec<(String, bool)> {
    let mut spans = page.text_spans.clone();
    spans.sort_by(|a, b| {
        b.y_pt
            .partial_cmp(&a.y_pt)
            .unwrap_or(std::cmp::Ordering::Equal)
            .then_with(|| {
                a.x_pt
                    .partial_cmp(&b.x_pt)
                    .unwrap_or(std::cmp::Ordering::Equal)
            })
    });

    let mut lines: Vec<(f32, f32, String)> = Vec::new();
    for sp in spans {
        let text = sp.text.trim();
        if text.is_empty() {
            continue;
        }
        let tol = (sp.font_size_pt * 0.55).max(3.0);
        if let Some(last) = lines.last_mut() {
            if (last.0 - sp.y_pt).abs() <= tol {
                if !last.2.ends_with(' ') && !text.starts_with(' ') {
                    last.2.push(' ');
                }
                last.2.push_str(text);
                last.1 = last.1.max(sp.font_size_pt);
                continue;
            }
        }
        lines.push((sp.y_pt, sp.font_size_pt, text.to_string()));
    }

    lines
        .into_iter()
        .map(|(_, font_sz, text)| (text, font_sz >= 14.5))
        .collect()
}

/// Extracts vector text paragraphs and page geometry from a `.pdf` file.
pub fn extract_pdf_paragraphs(input_path: &Path) -> Result<ExtractedPdf, EngineServiceError> {
    const MAX_PDF_INPUT_BYTES: u64 = 200 * 1024 * 1024;
    let meta = fs::metadata(input_path)?;
    if meta.len() > MAX_PDF_INPUT_BYTES {
        return Err(EngineServiceError::Parse(
            "PDF file exceeds maximum allowed size (200 MB)".into(),
        ));
    }
    let pdf_bytes = fs::read(input_path)?;
    let pages = extract_pdf_pages_all_streams(&pdf_bytes)?;
    if pages.is_empty() {
        return Err(EngineServiceError::Parse(
            "No extractable vector text found in PDF (scanned/image-only PDFs require OCR first)"
                .into(),
        ));
    }

    let pages_count = pages.len();
    let (page_w_pt, page_h_pt) = (pages[0].width_pt, pages[0].height_pt);

    let mut paragraphs = Vec::new();
    for (page_idx, page) in pages.iter().enumerate() {
        for (text, is_heading) in group_page_spans_to_paragraphs(page) {
            paragraphs.push(ExtractedPdfParagraph {
                page_idx,
                text,
                is_heading,
            });
        }
    }

    Ok(ExtractedPdf {
        paragraphs,
        pages_count,
        page_w_pt,
        page_h_pt,
    })
}

/// Renders translated paragraphs back into a PDF file preserving page dimensions and page breaks.
pub fn render_translated_pdf(
    input_path: &Path,
    output_path: &Path,
    extracted: ExtractedPdf,
    translated_texts: Vec<String>,
    fonts_dir: Option<&Path>,
) -> Result<(), EngineServiceError> {
    if translated_texts.len() != extracted.paragraphs.len() {
        return Err(EngineServiceError::Parse(format!(
            "Translated paragraph count mismatch: expected {}, got {}",
            extracted.paragraphs.len(),
            translated_texts.len()
        )));
    }

    let title = input_path
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or("Translated PDF");
    let mut doc = DocumentRoot::new(title);
    let pt_to_mm = 25.4_f32 / 72.0_f32;
    doc.metadata.document_settings = Some(serde_json::json!({
        "pageWidthMm": (extracted.page_w_pt * pt_to_mm).max(50.0),
        "pageHeightMm": (extracted.page_h_pt * pt_to_mm).max(50.0),
    }));

    let mut doc_paras = Vec::with_capacity(translated_texts.len());
    let mut prev_page = 0usize;
    for (idx, (meta, tr_text)) in extracted
        .paragraphs
        .into_iter()
        .zip(translated_texts)
        .enumerate()
    {
        let style_id = if meta.is_heading {
            "heading-1"
        } else {
            "default-body"
        };
        let mut p = ParagraphNode::new(
            FractionalIndex::new(format!("{:06}", idx + 1)),
            style_id,
            &tr_text,
        );
        if idx > 0 && meta.page_idx != prev_page {
            p.overrides = Some(tok_core::LayoutLockOverrides {
                force_page_break_before: true,
                ..Default::default()
            });
        }
        prev_page = meta.page_idx;
        doc_paras.push(p);
    }

    if let Some(flow) = doc.sections[0].main_flow_mut() {
        flow.paragraphs = doc_paras;
    }

    let doc_json = serde_json::to_string(&doc)?;
    let mut session = WorkspaceSession::new();
    let req =
        PdfRenderRequest::from_ui_options(Some("pdf"), None, Some(false), Some(false), Some(false));
    session.render_pdf_from_json_or_path(
        Some(&doc_json),
        None,
        output_path,
        fonts_dir,
        None,
        &req,
    )?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rebuild_docx_preserves_xml_structure_and_formatting() {
        let dir = tempfile::tempdir().unwrap();
        let in_path = dir.path().join("input.docx");
        let out_path = dir.path().join("output.docx");

        let doc_xml = r#"<?xml version="1.0" encoding="UTF-8"?><w:document><w:body><w:p><w:pPr><w:jc w:val="right"/></w:pPr><w:r><w:rPr><w:b/></w:rPr><w:t>ספר חדש</w:t></w:r></w:p></w:body></w:document>"#;
        {
            let f = File::create(&in_path).unwrap();
            let mut zw = ZipWriter::new(f);
            let opts = SimpleFileOptions::default();
            zw.start_file("word/document.xml", opts).unwrap();
            zw.write_all(doc_xml.as_bytes()).unwrap();
            zw.start_file("word/styles.xml", opts).unwrap();
            zw.write_all(b"<w:styles/>").unwrap();
            zw.finish().unwrap();
        }

        let extracted = extract_docx_texts(&in_path).unwrap();
        assert_eq!(extracted.texts, vec!["ספר חדש".to_string()]);
        rebuild_docx_with_translations(&in_path, &out_path, extracted, &["new book".to_string()])
            .unwrap();

        let out_file = File::open(&out_path).unwrap();
        let mut za = ZipArchive::new(out_file).unwrap();
        let mut out_xml = String::new();
        za.by_name("word/document.xml")
            .unwrap()
            .read_to_string(&mut out_xml)
            .unwrap();
        assert!(out_xml.contains("<w:pPr><w:jc w:val=\"right\"/></w:pPr>"));
        assert!(out_xml.contains("<w:rPr><w:b/></w:rPr>"));
        assert!(out_xml.contains("new book"));
    }
}
