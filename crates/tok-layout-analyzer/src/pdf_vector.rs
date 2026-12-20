//! Vector PDF fast-path extractor.
//!
//! Inspects PDF object streams for real text operators (`BT`..`ET`, `Tf`, `Tm`, `Td`, `Tj`, `TJ`)
//! and vector horizontal rules (`re`, `m`..`l`..`S`) so digital/vector PDFs can be classified
//! with exact coordinates, font names, and font sizes without OCR or heavy ML models.

use crate::error::{AnalyzerError, AnalyzerResult};
use crate::geometry::NormalizedBBox;
use crate::profile::{DetectedRegion, RegionClass};
use flate2::read::{DeflateDecoder, ZlibDecoder};
use serde::{Deserialize, Serialize};
use std::io::Read;

const MAX_STREAM_DECOMPRESSED_BYTES: u64 = 16 * 1024 * 1024;
const MAX_TOTAL_DECOMPRESSED_BYTES: usize = 64 * 1024 * 1024;

/// Raw vector text span extracted from a PDF content stream.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct VectorTextSpan {
    pub x_pt: f32,
    pub y_pt: f32,
    pub width_pt: f32,
    pub height_pt: f32,
    pub font_name: String,
    pub font_size_pt: f32,
    pub text: String,
}

/// Extracted vector page representation prior to spatial aggregation.
#[derive(Debug, Clone, PartialEq)]
pub struct VectorPageData {
    pub page_index: usize,
    pub width_pt: f32,
    pub height_pt: f32,
    pub text_spans: Vec<VectorTextSpan>,
    pub horizontal_rules: Vec<NormalizedBBox>,
}

/// Finds a byte subsequence in `haystack`.
fn find_bytes(haystack: &[u8], needle: &[u8], start: usize) -> Option<usize> {
    if needle.is_empty() || start >= haystack.len() || needle.len() > haystack.len() - start {
        return None;
    }
    haystack[start..]
        .windows(needle.len())
        .position(|w| w == needle)
        .map(|rel| start + rel)
}

fn find_preceding_dict(pdf_bytes: &[u8], stream_pos: usize) -> Option<&[u8]> {
    let window_start = stream_pos.saturating_sub(2048);
    let prefix = &pdf_bytes[window_start..stream_pos];
    let end = prefix.windows(2).rposition(|w| w == b">>")?;
    // Match the nearest preceding `<<` with balanced nesting (start before the closing `>>`).
    let mut depth = 0usize;
    let mut i = end.saturating_sub(1);
    while i >= 1 {
        if i + 2 <= prefix.len() && &prefix[i..i + 2] == b">>" {
            depth += 1;
            if i == 0 {
                break;
            }
            i -= 1;
            continue;
        }
        if &prefix[i - 1..i + 1] == b"<<" {
            if depth == 0 {
                return Some(&prefix[i - 1..end + 2]);
            }
            depth -= 1;
            i = i.saturating_sub(2);
            continue;
        }
        i -= 1;
    }
    None
}

fn dict_uses_flate(dict: &[u8]) -> bool {
    let s = String::from_utf8_lossy(dict);
    if s.contains("/FlateDecode") {
        return true;
    }
    // PDF abbreviated name `/Fl` followed by delimiter or whitespace.
    if let Some(idx) = s.find("/Fl") {
        let rest = &s[idx + 3..];
        return rest
            .chars()
            .next()
            .is_some_and(|c| c.is_whitespace() || matches!(c, '/' | ']' | '>'));
    }
    false
}

fn parse_decode_parms(dict: &[u8]) -> Option<(u32, usize)> {
    let s = String::from_utf8_lossy(dict);
    let parms_idx = s.find("/DecodeParms")?;
    let sub = &s[parms_idx..];
    let extract_num = |key: &str| -> Option<usize> {
        let k = sub.find(key)?;
        let after = sub[k + key.len()..].trim_start();
        let digits: String = after.chars().take_while(|c| c.is_ascii_digit()).collect();
        digits.parse().ok()
    };
    let predictor = extract_num("/Predictor").unwrap_or(1) as u32;
    let columns = extract_num("/Columns").unwrap_or(1).max(1);
    Some((predictor, columns))
}

fn undo_png_predictor(data: &[u8], columns: usize) -> Vec<u8> {
    let row_bytes = columns + 1;
    if row_bytes <= 1 || data.is_empty() {
        return data.to_vec();
    }
    let rows = data.len() / row_bytes;
    let mut out = Vec::with_capacity(rows * columns);
    let mut prev = vec![0u8; columns];
    for r in 0..rows {
        let base = r * row_bytes;
        let filter = data[base];
        let src = &data[base + 1..base + row_bytes];
        let mut cur = vec![0u8; columns];
        for i in 0..columns {
            let left = if i > 0 { cur[i - 1] } else { 0 };
            let up = prev[i];
            let up_left = if i > 0 { prev[i - 1] } else { 0 };
            cur[i] = match filter {
                0 => src[i],
                1 => src[i].wrapping_add(left),
                2 => src[i].wrapping_add(up),
                3 => src[i].wrapping_add(((left as u16 + up as u16) / 2) as u8),
                4 => {
                    let p = left as i32 + up as i32 - up_left as i32;
                    let pa = (p - left as i32).abs();
                    let pb = (p - up as i32).abs();
                    let pc = (p - up_left as i32).abs();
                    let pred = if pa <= pb && pa <= pc {
                        left
                    } else if pb <= pc {
                        up
                    } else {
                        up_left
                    };
                    src[i].wrapping_add(pred)
                }
                _ => src[i],
            };
        }
        out.extend_from_slice(&cur);
        prev = cur;
    }
    out
}

fn decompress_flate_stream(raw_stream: &[u8]) -> Option<Vec<u8>> {
    let mut out = Vec::new();
    let ok = ZlibDecoder::new(raw_stream)
        .take(MAX_STREAM_DECOMPRESSED_BYTES)
        .read_to_end(&mut out)
        .is_ok();
    if ok && !out.is_empty() {
        return Some(out);
    }
    out.clear();
    let ok_raw = DeflateDecoder::new(raw_stream)
        .take(MAX_STREAM_DECOMPRESSED_BYTES)
        .read_to_end(&mut out)
        .is_ok();
    if ok_raw && !out.is_empty() {
        Some(out)
    } else {
        None
    }
}

/// Decompresses all `/FlateDecode` streams inside a PDF byte buffer (with zip-bomb caps).
pub fn decompress_pdf_flate_streams(pdf_bytes: &[u8]) -> Vec<Vec<u8>> {
    let mut streams = Vec::new();
    let mut total_bytes = 0usize;
    let mut cursor = 0usize;

    while let Some(stream_pos) = find_bytes(pdf_bytes, b"stream", cursor) {
        // Ensure `stream` is not part of `endstream`.
        if stream_pos >= 3 && &pdf_bytes[stream_pos - 3..stream_pos] == b"end" {
            cursor = stream_pos + 6;
            continue;
        }
        let after_kw = stream_pos + 6;
        let data_start = if pdf_bytes.get(after_kw..after_kw + 2) == Some(b"\r\n") {
            after_kw + 2
        } else if pdf_bytes.get(after_kw) == Some(&b'\n') {
            after_kw + 1
        } else {
            cursor = after_kw;
            continue;
        };
        let Some(end_pos) = find_bytes(pdf_bytes, b"endstream", data_start) else {
            break;
        };
        cursor = end_pos + 9;

        let mut end = end_pos;
        if end > data_start && pdf_bytes[end - 1] == b'\n' {
            end -= 1;
        }
        if end > data_start && pdf_bytes[end - 1] == b'\r' {
            end -= 1;
        }
        let payload = &pdf_bytes[data_start..end];
        let Some(dict) = find_preceding_dict(pdf_bytes, stream_pos) else {
            continue;
        };
        if !dict_uses_flate(dict) {
            continue;
        }
        let Some(mut decoded) = decompress_flate_stream(payload) else {
            continue;
        };
        if let Some((predictor, cols)) = parse_decode_parms(dict) {
            if (10..=15).contains(&predictor) {
                decoded = undo_png_predictor(&decoded, cols);
            }
        }
        total_bytes = total_bytes.saturating_add(decoded.len());
        if total_bytes > MAX_TOTAL_DECOMPRESSED_BYTES {
            break;
        }
        streams.push(decoded);
    }

    streams
}

fn has_text_operators(s: &str) -> bool {
    s.contains("BT") && (s.contains("Tj") || s.contains("TJ")) && s.contains("Tf")
}

/// Checks whether a PDF byte slice contains vector text streams (`BT`/`ET` + `Tf`/`Tj`),
/// including inside `/FlateDecode` compressed streams.
pub fn has_vector_text_layer(pdf_bytes: &[u8]) -> bool {
    if !pdf_bytes.starts_with(b"%PDF-") {
        return false;
    }
    let text = String::from_utf8_lossy(pdf_bytes);
    if has_text_operators(&text) {
        return true;
    }
    decompress_pdf_flate_streams(pdf_bytes)
        .iter()
        .any(|stream| has_text_operators(&String::from_utf8_lossy(stream)))
}

/// Extracts vector page geometry and text spans from both uncompressed and `/FlateDecode` PDF streams.
pub fn extract_vector_pages(
    pdf_bytes: &[u8],
    start_page: usize,
    end_page: usize,
) -> AnalyzerResult<Vec<VectorPageData>> {
    if !pdf_bytes.starts_with(b"%PDF-") {
        return Err(AnalyzerError::PdfExtraction(
            "Input does not start with %PDF- header".into(),
        ));
    }

    let raw = String::from_utf8_lossy(pdf_bytes);
    let (page_w, page_h) = parse_media_box(&raw).unwrap_or((595.0, 842.0));

    let mut combined_sources: Vec<String> = Vec::new();
    for stream in decompress_pdf_flate_streams(pdf_bytes) {
        let s = String::from_utf8_lossy(&stream).into_owned();
        if s.contains("BT") && s.contains("ET") {
            combined_sources.push(s);
        }
    }
    if has_text_operators(&raw) {
        combined_sources.push(raw.into_owned());
    }

    let mut pages = Vec::new();
    let mut page_idx = 0usize;

    for source in &combined_sources {
        let mut search_from = 0usize;
        while let Some(bt_rel) = source[search_from..].find("BT") {
            let bt_pos = search_from + bt_rel;
            let Some(et_rel) = source[bt_pos..].find("ET") else {
                break;
            };
            let et_pos = bt_pos + et_rel + 2;
            search_from = et_pos;

            page_idx += 1;
            if page_idx < start_page || page_idx > end_page {
                continue;
            }

            let block = &source[bt_pos..et_pos];
            let spans = parse_text_block_spans(block, page_h);
            let rules = parse_horizontal_rules(block, page_w, page_h);
            if !spans.is_empty() || !rules.is_empty() {
                pages.push(VectorPageData {
                    page_index: page_idx,
                    width_pt: page_w,
                    height_pt: page_h,
                    text_spans: spans,
                    horizontal_rules: rules,
                });
            }
        }
    }

    Ok(pages)
}

/// Groups vector text spans into line/paragraph [`DetectedRegion`] boxes in normalized `[0, 1]` coordinates.
pub fn vector_page_to_regions(page: &VectorPageData) -> Vec<DetectedRegion> {
    let w = page.width_pt.max(1.0);
    let h = page.height_pt.max(1.0);
    let mut regions: Vec<DetectedRegion> = Vec::new();

    for span in &page.text_spans {
        // PDF Y-axis is bottom-up; convert to top-down normalized coordinates.
        let nx0 = (span.x_pt / w).clamp(0.0, 1.0);
        let nx1 = ((span.x_pt + span.width_pt.max(span.font_size_pt * 0.5)) / w).clamp(0.0, 1.0);
        let top_y = h - (span.y_pt + span.height_pt.max(span.font_size_pt));
        let bot_y = h - span.y_pt;
        let ny0 = (top_y / h).clamp(0.0, 1.0);
        let ny1 = (bot_y / h).clamp(0.0, 1.0);

        let is_rashi = is_rashi_font_name(&span.font_name);
        regions.push(DetectedRegion {
            bbox: NormalizedBBox::new(nx0, ny0, nx1, ny1),
            region_class: RegionClass::Text,
            confidence: 0.98,
            font_size_pt: Some(span.font_size_pt),
            font_name: Some(span.font_name.clone()),
            median_line_height: Some((span.font_size_pt * 1.2) / h),
            is_rashi_script: Some(is_rashi),
        });
    }

    for rule in &page.horizontal_rules {
        regions.push(DetectedRegion {
            bbox: *rule,
            region_class: RegionClass::Rule,
            confidence: 0.99,
            font_size_pt: None,
            font_name: None,
            median_line_height: None,
            is_rashi_script: None,
        });
    }

    regions
}

fn is_rashi_font_name(name: &str) -> bool {
    let lower = name.to_lowercase();
    lower.contains("rashi") || lower.contains("shlomo") || lower.contains("solitreo")
}

fn parse_media_box(raw: &str) -> Option<(f32, f32)> {
    let idx = raw.find("/MediaBox")?;
    let rest = &raw[idx..];
    let open = rest.find('[')?;
    let close = rest[open..].find(']')?;
    let nums: Vec<f32> = rest[open + 1..open + close]
        .split_whitespace()
        .filter_map(|s| s.parse::<f32>().ok())
        .collect();
    if nums.len() == 4 {
        Some(((nums[2] - nums[0]).abs(), (nums[3] - nums[1]).abs()))
    } else {
        None
    }
}

fn parse_text_block_spans(block: &str, page_height_pt: f32) -> Vec<VectorTextSpan> {
    let mut spans = Vec::new();
    let mut current_font = String::from("Unknown");
    let mut current_size = 11.0_f32;
    let mut cur_x = 72.0_f32;
    let mut cur_y = page_height_pt - 72.0_f32;

    for line in block.lines() {
        let trimmed = line.trim();
        let parts: Vec<&str> = trimmed.split_whitespace().collect();
        if parts.len() >= 3 && parts.last() == Some(&"Tf") {
            current_font = parts[parts.len() - 3].trim_start_matches('/').to_string();
            if let Ok(sz) = parts[parts.len() - 2].parse::<f32>() {
                current_size = sz.max(4.0);
            }
        } else if parts.len() >= 7 && parts.last() == Some(&"Tm") {
            if let (Ok(x), Ok(y)) = (
                parts[parts.len() - 3].parse::<f32>(),
                parts[parts.len() - 2].parse::<f32>(),
            ) {
                cur_x = x;
                cur_y = y;
            }
        } else if parts.len() >= 3 && (parts.last() == Some(&"Td") || parts.last() == Some(&"TD")) {
            if let (Ok(dx), Ok(dy)) = (
                parts[parts.len() - 3].parse::<f32>(),
                parts[parts.len() - 2].parse::<f32>(),
            ) {
                cur_x += dx;
                cur_y += dy;
            }
        }

        if let Some(text) = extract_pdf_literal_text(trimmed) {
            let est_width = (text.chars().count() as f32) * current_size * 0.52;
            spans.push(VectorTextSpan {
                x_pt: cur_x,
                y_pt: cur_y,
                width_pt: est_width.max(current_size),
                height_pt: current_size * 1.2,
                font_name: current_font.clone(),
                font_size_pt: current_size,
                text,
            });
        }
    }

    spans
}

fn extract_pdf_literal_text(line: &str) -> Option<String> {
    if !(line.ends_with("Tj") || line.ends_with("TJ")) {
        return None;
    }
    let start = line.find('(')?;
    let end = line.rfind(')')?;
    if end > start + 1 {
        Some(line[start + 1..end].to_string())
    } else {
        None
    }
}

fn parse_horizontal_rules(block: &str, page_w: f32, page_h: f32) -> Vec<NormalizedBBox> {
    let mut rules = Vec::new();
    for line in block.lines() {
        let parts: Vec<&str> = line.split_whitespace().collect();
        if parts.len() >= 5 && parts[4] == "re" {
            if let (Ok(x), Ok(y), Ok(w), Ok(h)) = (
                parts[0].parse::<f32>(),
                parts[1].parse::<f32>(),
                parts[2].parse::<f32>(),
                parts[3].parse::<f32>(),
            ) {
                if h.abs() <= 4.0 && w.abs() >= page_w * 0.2 {
                    let nx0 = (x / page_w).clamp(0.0, 1.0);
                    let nx1 = ((x + w) / page_w).clamp(0.0, 1.0);
                    let ny0 = ((page_h - (y + h)) / page_h).clamp(0.0, 1.0);
                    let ny1 = ((page_h - y) / page_h).clamp(0.0, 1.0);
                    rules.push(NormalizedBBox::new(nx0, ny0, nx1, ny1));
                }
            }
        }
    }
    rules
}

#[cfg(test)]
mod tests {
    use super::*;
    use flate2::write::ZlibEncoder;
    use flate2::Compression;
    use std::io::Write;

    #[test]
    fn decompresses_flate_pdf_stream_and_extracts_text() {
        let content = b"BT\n/F1 12 Tf\n72 720 Tm\n(Hello Compressed PDF) Tj\nET\n";
        let mut enc = ZlibEncoder::new(Vec::new(), Compression::default());
        enc.write_all(content).unwrap();
        let compressed = enc.finish().unwrap();

        let mut pdf = Vec::new();
        pdf.extend_from_slice(
            b"%PDF-1.4\n1 0 obj << /Type /Page /MediaBox [0 0 612 792] >> endobj\n",
        );
        pdf.extend_from_slice(
            format!(
                "2 0 obj << /Length {} /Filter /FlateDecode >>\nstream\n",
                compressed.len()
            )
            .as_bytes(),
        );
        pdf.extend_from_slice(&compressed);
        pdf.extend_from_slice(b"\nendstream\nendobj\n%%EOF\n");

        assert!(has_vector_text_layer(&pdf));
        let pages = extract_vector_pages(&pdf, 1, 5).unwrap();
        assert_eq!(pages.len(), 1);
        assert_eq!(pages[0].width_pt, 612.0);
        assert_eq!(pages[0].height_pt, 792.0);
        assert_eq!(pages[0].text_spans.len(), 1);
        assert_eq!(pages[0].text_spans[0].text, "Hello Compressed PDF");
    }

    #[test]
    fn undoes_png_predictor_rows() {
        // 2 columns, 2 rows: row 0 filter Sub (1), row 1 filter Up (2)
        let encoded = [1u8, 10, 5, 2, 3, 4];
        let decoded = undo_png_predictor(&encoded, 2);
        assert_eq!(decoded, vec![10, 15, 13, 19]);
    }
}
