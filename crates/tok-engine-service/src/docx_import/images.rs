//! Image media resolver and lightweight raster dimension sniffer (PNG/JPEG/GIF/BMP).

use super::archive::{resolve_ooxml_target, DocxPackage};
use super::ir::IrImageRef;
use super::ImportWarning;
use crate::io::sanitize_asset_filename;
use std::collections::HashMap;
use tok_core::model::{ImageAttachment, ImagePageFill};
use tok_core::styles::TextAlignment;

/// Sniffs intrinsic pixel dimensions `(width_px, height_px)` from PNG, JPEG, GIF, BMP, TIFF, WebP, or SVG bytes.
pub fn sniff_image_dimensions(bytes: &[u8]) -> Option<(u32, u32)> {
    if let Ok((w, h)) = tok_pdf::image_xobject::inspect_image_dimensions(bytes) {
        if w > 0 && h > 0 {
            return Some((w, h));
        }
    }

    // PNG: 8-byte signature + IHDR chunk (width at 16..20, height at 20..24)
    if bytes.len() >= 24 && bytes.starts_with(b"\x89PNG\r\n\x1a\n") {
        let w = u32::from_be_bytes([bytes[16], bytes[17], bytes[18], bytes[19]]);
        let h = u32::from_be_bytes([bytes[20], bytes[21], bytes[22], bytes[23]]);
        if w > 0 && h > 0 {
            return Some((w, h));
        }
    }

    // GIF: GIF87a / GIF89a, little-endian u16 width at 6..8, height at 8..10
    if bytes.len() >= 10 && (bytes.starts_with(b"GIF87a") || bytes.starts_with(b"GIF89a")) {
        let w = u16::from_le_bytes([bytes[6], bytes[7]]) as u32;
        let h = u16::from_le_bytes([bytes[8], bytes[9]]) as u32;
        if w > 0 && h > 0 {
            return Some((w, h));
        }
    }

    // BMP: "BM", DIB header width at 18..22, height at 22..26 (i32)
    if bytes.len() >= 26 && bytes.starts_with(b"BM") {
        let w = i32::from_le_bytes([bytes[18], bytes[19], bytes[20], bytes[21]]).unsigned_abs();
        let h = i32::from_le_bytes([bytes[22], bytes[23], bytes[24], bytes[25]]).unsigned_abs();
        if w > 0 && h > 0 {
            return Some((w, h));
        }
    }

    // JPEG: scan SOF0..SOF3 / SOF5..SOF7 / SOF9..SOF11 / SOF13..SOF15 markers
    if bytes.len() >= 4 && bytes[0] == 0xFF && bytes[1] == 0xD8 {
        let mut idx = 2usize;
        while idx + 4 < bytes.len() {
            if bytes[idx] != 0xFF {
                idx += 1;
                continue;
            }
            while idx < bytes.len() && bytes[idx] == 0xFF {
                idx += 1;
            }
            if idx >= bytes.len() {
                break;
            }
            let marker = bytes[idx];
            idx += 1;
            if marker == 0xD9 || marker == 0xDA {
                break;
            }
            if marker == 0x01 || (0xD0..=0xD7).contains(&marker) {
                continue;
            }
            if idx + 2 > bytes.len() {
                break;
            }
            let seg_len = u16::from_be_bytes([bytes[idx], bytes[idx + 1]]) as usize;
            if seg_len < 2 || idx + seg_len > bytes.len() {
                break;
            }
            let is_sof = matches!(
                marker,
                0xC0..=0xC3 | 0xC5..=0xC7 | 0xC9..=0xCB | 0xCD..=0xCF
            );
            if is_sof && seg_len >= 7 {
                let h = u16::from_be_bytes([bytes[idx + 3], bytes[idx + 4]]) as u32;
                let w = u16::from_be_bytes([bytes[idx + 5], bytes[idx + 6]]) as u32;
                if w > 0 && h > 0 {
                    return Some((w, h));
                }
            }
            idx += seg_len;
        }
    }

    // SVG: read viewBox or width/height attributes
    if let Ok(text) = std::str::from_utf8(bytes) {
        let trimmed = text.trim_start();
        if trimmed.contains("<svg") {
            if let Some(vb_pos) = trimmed.find("viewBox=") {
                let after = &trimmed[vb_pos + 8..];
                let q = after.as_bytes().first().copied().unwrap_or(b'"');
                if q == b'"' || q == b'\'' {
                    if let Some(end) = after[1..].find(q as char) {
                        let vals: Vec<f32> = after[1..1 + end]
                            .split(|c: char| c.is_whitespace() || c == ',')
                            .filter(|s| !s.is_empty())
                            .filter_map(|s| s.parse::<f32>().ok())
                            .collect();
                        if vals.len() == 4 && vals[2] > 0.0 && vals[3] > 0.0 {
                            return Some((vals[2].round() as u32, vals[3].round() as u32));
                        }
                    }
                }
            }
        }
    }

    None
}

/// Resolves an [`IrImageRef`] against `word/document.xml` relationships and
/// `word/media/*` bytes, staging the asset into `extracted_assets`.
pub fn resolve_image_attachment(
    img: &IrImageRef,
    pkg: &DocxPackage,
    extracted_assets: &mut HashMap<String, Vec<u8>>,
    warnings: &mut Vec<ImportWarning>,
) -> Option<ImageAttachment> {
    let doc_rels = pkg.relationships.get("word/document.xml")?;
    let rel = doc_rels.get(&img.rel_id)?;
    if rel.is_external {
        warnings.push(ImportWarning::warn(
            "DOCX_EXTERNAL_IMAGE_SKIPPED",
            format!("External linked image '{}' was not embedded", rel.target),
        ));
        return None;
    }

    let resolved_path = resolve_ooxml_target("word/document.xml", &rel.target);
    let bytes = pkg.media.get(&resolved_path).or_else(|| {
        let lower = resolved_path.to_ascii_lowercase();
        pkg.media
            .iter()
            .find(|(k, _)| k.to_ascii_lowercase() == lower)
            .map(|(_, v)| v)
    })?;

    let ext = resolved_path
        .rsplit('.')
        .next()
        .unwrap_or("")
        .to_ascii_lowercase();
    if matches!(ext.as_str(), "emf" | "wmf") {
        warnings.push(ImportWarning::warn(
            "DOCX_UNSUPPORTED_VECTOR_IMAGE",
            format!(
                "Vector image '{resolved_path}' ({ext}) is not natively supported in PDF export"
            ),
        ));
    } else if matches!(ext.as_str(), "webp" | "gif" | "bmp") {
        warnings.push(ImportWarning::warn(
            "DOCX_IMAGE_FORMAT_CONVERSION_REQUIRED",
            format!(
                "Image '{resolved_path}' ({ext}) requires conversion to PNG/JPEG/TIFF for direct PDF/X embedding"
            ),
        ));
    } else if ext == "svg" {
        warnings.push(ImportWarning::info(
            "DOCX_SVG_VECTOR_IMAGE",
            format!(
                "SVG vector image '{resolved_path}' is preserved as an asset; convert to PNG or place as ornament for PDF/X output"
            ),
        ));
    }

    let raw_name = resolved_path.rsplit('/').next().unwrap_or("image.png");
    let safe_name = sanitize_asset_filename(raw_name);
    let asset_path = format!("images/{safe_name}");
    extracted_assets
        .entry(asset_path.clone())
        .or_insert_with(|| bytes.clone());

    let (px_w, px_h) = sniff_image_dimensions(bytes).unwrap_or((300, 200));
    let width_pt = img
        .width_pt
        .unwrap_or((px_w as f32 * 0.75).clamp(24.0, 450.0));
    let height_pt = img
        .height_pt
        .unwrap_or((px_h as f32 * 0.75).clamp(24.0, 650.0));

    if img.is_floating {
        warnings.push(ImportWarning::info(
            "DOCX_FLOATING_IMAGE_INLINED",
            format!("Floating image '{safe_name}' was converted to an inline block"),
        ));
    }

    Some(ImageAttachment {
        asset_path,
        width_pt,
        height_pt,
        intrinsic_width_px: px_w,
        intrinsic_height_px: px_h,
        alignment: TextAlignment::Center,
        caption: img.alt_text.clone(),
        page_fill: ImagePageFill::None,
        stretch: false,
        wrap_mode: tok_core::model::ImageWrapMode::default(),
        standoff_pt: 0.0,
        rotation_deg: 0.0,
        crop: None,
        border: None,
        opacity: 1.0,
        offset_x_pt: 0.0,
        offset_y_pt: 0.0,
    })
}
