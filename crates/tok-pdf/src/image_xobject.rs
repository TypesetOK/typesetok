//! Pure-Rust PNG, JPEG & TIFF decoder and PDF/X image XObject encoder.
//!
//! Zero third-party image crates: parses PNG chunks (IHDR, PLTE, tRNS, IDAT) with
//! `miniz_oxide` decompression and all 5 PNG scanline filters, Baseline/Progressive
//! JPEG SOF dimensions/component metadata, and TIFF 6.0 IFDs (RGB, CMYK, Grayscale,
//! Palette, LZW, ZIP/Deflate, PackBits, multi-page, DPI, and embedded ICC profiles).
//!
//! - PDF/X-1a: Alpha channels are composited over white and converted to managed
//!   `/DeviceCMYK` via [`ColorManagementEngine::rgb_to_cmyk_managed`].
//! - PDF/X-4: Alpha channels are preserved as `/SMask` grayscale soft-mask XObjects.

use crate::color::{ColorManagementEngine, IccProfileId};
use thiserror::Error;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ImageColorModel {
    Gray8,
    Rgb8,
    Cmyk8,
}

#[derive(Debug, Clone, PartialEq)]
pub struct DecodedImage {
    pub width: u32,
    pub height: u32,
    pub pixels: Vec<u8>,
    pub color_model: ImageColorModel,
    pub alpha: Option<Vec<u8>>,
    /// Present for JPEG inputs that stream directly with `/DCTDecode`.
    pub raw_jpeg_bytes: Option<Vec<u8>>,
    /// Indicates Adobe-style inverted CMYK JPEG requiring `[1 0 1 0 1 0 1 0]` decode.
    pub jpeg_cmyk_inverted: bool,
    /// Intrinsic horizontal resolution in DPI if embedded (e.g. TIFF XResolution).
    pub dpi_x: Option<f32>,
    /// Intrinsic vertical resolution in DPI if embedded (e.g. TIFF YResolution).
    pub dpi_y: Option<f32>,
    /// Embedded ICC color profile bytes if present (e.g. TIFF tag 34675).
    pub icc_profile: Option<Vec<u8>>,
    /// Total page count for multi-page formats such as TIFF.
    pub page_count: Option<usize>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum PreparedColorSpace {
    DeviceCmyk,
    DeviceGray,
    CalRgb,
}

#[derive(Debug, Clone, PartialEq)]
pub struct PreparedImageXObject {
    pub width: u32,
    pub height: u32,
    pub color_space: PreparedColorSpace,
    pub bits_per_component: i32,
    pub is_dct_jpeg: bool,
    pub cmyk_decode_inverted: bool,
    /// Compressed (FlateDecode) or raw JPEG (DCTDecode) image bytes.
    pub data: Vec<u8>,
    /// Optional compressed grayscale `/SMask` stream bytes (PDF/X-4 only).
    pub smask_flate_data: Option<Vec<u8>>,
    /// Optional embedded ICC profile bytes preserved for PDF/X-4 `/ICCBased` color spaces.
    pub icc_profile: Option<Vec<u8>>,
    /// Intrinsic horizontal resolution in DPI if present.
    pub dpi_x: Option<f32>,
    /// Intrinsic vertical resolution in DPI if present.
    pub dpi_y: Option<f32>,
}

#[derive(Debug, Clone, PartialEq, Eq, Error)]
pub enum ImageDecodeError {
    #[error("Unsupported or unrecognized image format (expected PNG, JPEG, or TIFF)")]
    UnsupportedFormat,
    #[error("Invalid PNG stream: {0}")]
    InvalidPng(String),
    #[error("Invalid JPEG stream: {0}")]
    InvalidJpeg(String),
    #[error("Invalid TIFF stream: {0}")]
    InvalidTiff(String),
    #[error("TIFF page index {page} out of range (total pages: {total})")]
    TiffPageOutOfRange { page: usize, total: usize },
    #[error("Unsupported PNG color type / bit depth: color_type={0}, bit_depth={1}")]
    UnsupportedColorType(u8, u8),
}

/// Computes effective print DPI for an axis given pixel count and placed dimension in points.
#[inline]
pub fn effective_dpi(intrinsic_px: u32, placed_pt: f32) -> f32 {
    if !placed_pt.is_finite() || placed_pt <= 0.0 {
        return 0.0;
    }
    (intrinsic_px as f32 * 72.0) / placed_pt
}

/// Parses an optional 1-based `#page=N` suffix from an image asset path,
/// returning `(base_path, zero_based_page_index)`.
pub fn parse_asset_page_suffix(asset_path: &str) -> (&str, usize) {
    if let Some((base, frag)) = asset_path.rsplit_once("#page=") {
        if let Ok(one_based) = frag.trim().parse::<usize>() {
            if one_based >= 1 {
                return (base, one_based - 1);
            }
        }
    }
    (asset_path, 0)
}

/// Decodes raw image bytes (PNG, JPEG, or TIFF page 0) into pixel/header metadata.
pub fn decode_image(bytes: &[u8]) -> Result<DecodedImage, ImageDecodeError> {
    decode_image_page(bytes, 0)
}

/// Decodes a specific 0-based `page_index` from raw image bytes (multi-page TIFF, or page 0 for PNG/JPEG).
pub fn decode_image_page(
    bytes: &[u8],
    page_index: usize,
) -> Result<DecodedImage, ImageDecodeError> {
    if bytes.starts_with(&[0x89, b'P', b'N', b'G', 0x0D, 0x0A, 0x1A, 0x0A]) {
        decode_png(bytes)
    } else if bytes.len() >= 4 && bytes[0] == 0xFF && bytes[1] == 0xD8 {
        decode_jpeg_headers(bytes)
    } else if crate::tiff::is_tiff_signature(bytes) {
        crate::tiff::decode_tiff_page(bytes, page_index)
    } else {
        Err(ImageDecodeError::UnsupportedFormat)
    }
}

/// Inspects width and height in pixels from raw PNG, JPEG, TIFF, or WebP bytes without full pixel
/// decoding where possible.
pub fn inspect_image_dimensions(bytes: &[u8]) -> Result<(u32, u32), ImageDecodeError> {
    if bytes.starts_with(&[0x89, b'P', b'N', b'G', 0x0D, 0x0A, 0x1A, 0x0A]) {
        if bytes.len() < 24 || &bytes[12..16] != b"IHDR" {
            return Err(ImageDecodeError::InvalidPng("missing IHDR chunk".into()));
        }
        let w = u32::from_be_bytes([bytes[16], bytes[17], bytes[18], bytes[19]]);
        let h = u32::from_be_bytes([bytes[20], bytes[21], bytes[22], bytes[23]]);
        return Ok((w, h));
    }
    if bytes.len() >= 4 && bytes[0] == 0xFF && bytes[1] == 0xD8 {
        let j = decode_jpeg_headers(bytes)?;
        return Ok((j.width, j.height));
    }
    if crate::tiff::is_tiff_signature(bytes) {
        let info = crate::tiff::inspect_tiff_info(bytes)?;
        let first = info
            .pages
            .first()
            .ok_or_else(|| ImageDecodeError::InvalidTiff("TIFF contains no pages".into()))?;
        return Ok((first.width, first.height));
    }
    if let Some(dims) = inspect_webp_dimensions(bytes) {
        return Ok(dims);
    }
    Err(ImageDecodeError::UnsupportedFormat)
}

/// Sniffs `(width, height)` from WebP containers (`VP8X`, `VP8 `, `VP8L`).
pub fn inspect_webp_dimensions(bytes: &[u8]) -> Option<(u32, u32)> {
    if bytes.len() < 20 || &bytes[0..4] != b"RIFF" || &bytes[8..12] != b"WEBP" {
        return None;
    }
    let chunk = &bytes[12..16];
    if chunk == b"VP8X" && bytes.len() >= 30 {
        let w = 1 + u32::from_le_bytes([bytes[24], bytes[25], bytes[26], 0]);
        let h = 1 + u32::from_le_bytes([bytes[27], bytes[28], bytes[29], 0]);
        return Some((w, h));
    }
    if chunk == b"VP8 " && bytes.len() >= 30 && bytes[23] == 0x9D && bytes[24] == 0x01 && bytes[25] == 0x2A {
        let w = (u16::from_le_bytes([bytes[26], bytes[27]]) & 0x3FFF) as u32;
        let h = (u16::from_le_bytes([bytes[28], bytes[29]]) & 0x3FFF) as u32;
        if w > 0 && h > 0 {
            return Some((w, h));
        }
    }
    if chunk == b"VP8L" && bytes.len() >= 25 && bytes[20] == 0x2F {
        let b0 = bytes[21] as u32;
        let b1 = bytes[22] as u32;
        let b2 = bytes[23] as u32;
        let b3 = bytes[24] as u32;
        let w = 1 + (b0 | ((b1 & 0x3F) << 8));
        let h = 1 + (((b1 >> 6) | (b2 << 2) | ((b3 & 0x0F) << 10)));
        return Some((w, h));
    }
    None
}

#[inline]
fn paeth_predictor(a: i32, b: i32, c: i32) -> u8 {
    let p = a + b - c;
    let pa = (p - a).abs();
    let pb = (p - b).abs();
    let pc = (p - c).abs();
    if pa <= pb && pa <= pc {
        a as u8
    } else if pb <= pc {
        b as u8
    } else {
        c as u8
    }
}

fn unfilter_scanlines(
    raw: &[u8],
    width: usize,
    height: usize,
    bpp: usize,
    row_bytes: usize,
) -> Result<Vec<u8>, ImageDecodeError> {
    let expected_len = height * (1 + row_bytes);
    if raw.len() < expected_len {
        return Err(ImageDecodeError::InvalidPng(format!(
            "decompressed IDAT too short: got {}, expected {}",
            raw.len(),
            expected_len
        )));
    }
    let mut recon = vec![0u8; height * row_bytes];
    for y in 0..height {
        let src_off = y * (1 + row_bytes);
        let filter_type = raw[src_off];
        let src_row = &raw[src_off + 1..src_off + 1 + row_bytes];
        let dst_off = y * row_bytes;
        let prev_off = y.saturating_sub(1) * row_bytes;

        for x in 0..row_bytes {
            let filt = src_row[x];
            let a = if x >= bpp {
                recon[dst_off + x - bpp]
            } else {
                0
            };
            let b = if y > 0 { recon[prev_off + x] } else { 0 };
            let c = if y > 0 && x >= bpp {
                recon[prev_off + x - bpp]
            } else {
                0
            };
            let val = match filter_type {
                0 => filt,
                1 => filt.wrapping_add(a),
                2 => filt.wrapping_add(b),
                3 => {
                    let avg = ((a as u16 + b as u16) / 2) as u8;
                    filt.wrapping_add(avg)
                }
                4 => filt.wrapping_add(paeth_predictor(a as i32, b as i32, c as i32)),
                other => {
                    return Err(ImageDecodeError::InvalidPng(format!(
                        "unknown PNG filter type {}",
                        other
                    )));
                }
            };
            recon[dst_off + x] = val;
        }
    }
    let _ = width;
    Ok(recon)
}

/// Unpacks a PNG scanline into 8-bit sample values (supports 1, 2, 4, 8, and 16 bit depths).
fn normalize_png_row_to_u8(
    row: &[u8],
    pixel_count: usize,
    channels: usize,
    bit_depth: u8,
    scale_gray: bool,
) -> Vec<u8> {
    let total_samples = pixel_count * channels;
    let mut out = Vec::with_capacity(total_samples);
    match bit_depth {
        8 => out.extend_from_slice(&row[..total_samples.min(row.len())]),
        16 => {
            for pair in row.chunks_exact(2).take(total_samples) {
                out.push(pair[0]); // high byte of big-endian 16-bit sample
            }
        }
        1 | 2 | 4 => {
            let mask = (1u8 << bit_depth) - 1;
            let samples_per_byte = 8 / bit_depth as usize;
            let scale = if scale_gray { 255 / mask } else { 1 };
            let mut produced = 0usize;
            'outer: for &byte in row {
                for shift_idx in 0..samples_per_byte {
                    if produced >= total_samples {
                        break 'outer;
                    }
                    let shift = 8 - bit_depth * (shift_idx as u8 + 1);
                    let raw = (byte >> shift) & mask;
                    out.push(raw * scale);
                    produced += 1;
                }
            }
        }
        _ => {}
    }
    out
}

/// Decodes PNG bytes supporting color types `0/2/3/4/6`, bit depths `1/2/4/8/16`,
/// Adam7 interlacing, `pHYs` DPI metadata, and embedded `iCCP` ICC profiles.
pub fn decode_png(bytes: &[u8]) -> Result<DecodedImage, ImageDecodeError> {
    if bytes.len() < 33 || !bytes.starts_with(&[0x89, b'P', b'N', b'G', 0x0D, 0x0A, 0x1A, 0x0A]) {
        return Err(ImageDecodeError::InvalidPng(
            "bad signature or truncated".into(),
        ));
    }

    let mut pos = 8usize;
    let mut width = 0u32;
    let mut height = 0u32;
    let mut bit_depth = 0u8;
    let mut color_type = 0u8;
    let mut interlace = 0u8;
    let mut ihdr_seen = false;
    let mut palette: Vec<[u8; 3]> = Vec::new();
    let mut trns_alpha: Vec<u8> = Vec::new();
    let mut idat = Vec::new();
    let mut dpi_x: Option<f32> = None;
    let mut dpi_y: Option<f32> = None;
    let mut icc_profile: Option<Vec<u8>> = None;

    while pos + 12 <= bytes.len() {
        let len = u32::from_be_bytes([bytes[pos], bytes[pos + 1], bytes[pos + 2], bytes[pos + 3]])
            as usize;
        let ctype = &bytes[pos + 4..pos + 8];
        let data_start = pos + 8;
        let data_end = data_start.saturating_add(len);
        if data_end + 4 > bytes.len() {
            return Err(ImageDecodeError::InvalidPng("truncated chunk".into()));
        }
        let chunk_data = &bytes[data_start..data_end];
        match ctype {
            b"IHDR" => {
                if len < 13 {
                    return Err(ImageDecodeError::InvalidPng("IHDR < 13 bytes".into()));
                }
                width = u32::from_be_bytes([
                    chunk_data[0],
                    chunk_data[1],
                    chunk_data[2],
                    chunk_data[3],
                ]);
                height = u32::from_be_bytes([
                    chunk_data[4],
                    chunk_data[5],
                    chunk_data[6],
                    chunk_data[7],
                ]);
                bit_depth = chunk_data[8];
                color_type = chunk_data[9];
                interlace = chunk_data[12];
                if interlace > 1 {
                    return Err(ImageDecodeError::InvalidPng(format!(
                        "unsupported PNG interlace method {interlace}"
                    )));
                }
                ihdr_seen = true;
            }
            b"PLTE" => {
                for rgb in chunk_data.as_chunks::<3>().0 {
                    palette.push([rgb[0], rgb[1], rgb[2]]);
                }
            }
            b"tRNS" => {
                trns_alpha.extend_from_slice(chunk_data);
            }
            b"pHYs" if chunk_data.len() >= 9 => {
                let ppu_x = u32::from_be_bytes([
                    chunk_data[0],
                    chunk_data[1],
                    chunk_data[2],
                    chunk_data[3],
                ]);
                let ppu_y = u32::from_be_bytes([
                    chunk_data[4],
                    chunk_data[5],
                    chunk_data[6],
                    chunk_data[7],
                ]);
                let unit = chunk_data[8];
                if unit == 1 && ppu_x > 0 && ppu_y > 0 {
                    dpi_x = Some(ppu_x as f32 * 0.0254);
                    dpi_y = Some(ppu_y as f32 * 0.0254);
                }
            }
            b"iCCP" => {
                if let Some(nul) = chunk_data.iter().position(|&b| b == 0) {
                    if nul + 2 <= chunk_data.len() && chunk_data[nul + 1] == 0 {
                        let compressed = &chunk_data[nul + 2..];
                        if let Ok(icc) =
                            miniz_oxide::inflate::decompress_to_vec_zlib_with_limit(
                                compressed,
                                8 * 1024 * 1024,
                            )
                        {
                            if !icc.is_empty() {
                                icc_profile = Some(icc);
                            }
                        }
                    }
                }
            }
            b"IDAT" => {
                idat.extend_from_slice(chunk_data);
            }
            b"IEND" => break,
            _ => {}
        }
        pos = data_end + 4; // skip CRC32
    }

    if !ihdr_seen || width == 0 || height == 0 {
        return Err(ImageDecodeError::InvalidPng(
            "missing or zero-sized IHDR".into(),
        ));
    }
    let valid_depth = match color_type {
        0 => matches!(bit_depth, 1 | 2 | 4 | 8 | 16),
        2 => matches!(bit_depth, 8 | 16),
        3 => matches!(bit_depth, 1 | 2 | 4 | 8),
        4 => matches!(bit_depth, 8 | 16),
        6 => matches!(bit_depth, 8 | 16),
        _ => false,
    };
    if !valid_depth {
        return Err(ImageDecodeError::UnsupportedColorType(
            color_type, bit_depth,
        ));
    }

    const MAX_PNG_DECOMPRESSED_BYTES: usize = 256 * 1024 * 1024;
    let raw =
        miniz_oxide::inflate::decompress_to_vec_zlib_with_limit(&idat, MAX_PNG_DECOMPRESSED_BYTES)
            .map_err(|e| ImageDecodeError::InvalidPng(format!("zlib inflate error: {:?}", e)))?;

    let w = width as usize;
    let h = height as usize;
    let channels: usize = match color_type {
        0 => 1,
        2 => 3,
        3 => 1,
        4 => 2,
        6 => 4,
        _ => {
            return Err(ImageDecodeError::UnsupportedColorType(
                color_type, bit_depth,
            ))
        }
    };
    let bits_per_pixel = channels * bit_depth as usize;
    let bpp = bits_per_pixel.div_ceil(8).max(1);
    let scale_gray = color_type == 0;

    let recon = if interlace == 0 {
        let row_bytes = (w * bits_per_pixel).div_ceil(8);
        let unfiltered = unfilter_scanlines(&raw, w, h, bpp, row_bytes)?;
        if bit_depth == 8 {
            unfiltered
        } else {
            let mut out = Vec::with_capacity(w * h * channels);
            for y in 0..h {
                let row = &unfiltered[y * row_bytes..(y + 1) * row_bytes];
                out.extend_from_slice(&normalize_png_row_to_u8(
                    row,
                    w,
                    channels,
                    bit_depth,
                    scale_gray,
                ));
            }
            out
        }
    } else {
        // Adam7 interlacing: 7 passes
        const X_START: [usize; 7] = [0, 4, 0, 2, 0, 1, 0];
        const Y_START: [usize; 7] = [0, 0, 4, 0, 2, 0, 1];
        const X_STEP: [usize; 7] = [8, 8, 4, 4, 2, 2, 1];
        const Y_STEP: [usize; 7] = [8, 8, 8, 4, 4, 2, 2];

        let mut out = vec![0u8; w * h * channels];
        let mut cursor = 0usize;
        for pass in 0..7 {
            let pw = if w > X_START[pass] {
                (w - X_START[pass] - 1) / X_STEP[pass] + 1
            } else {
                0
            };
            let ph = if h > Y_START[pass] {
                (h - Y_START[pass] - 1) / Y_STEP[pass] + 1
            } else {
                0
            };
            if pw == 0 || ph == 0 {
                continue;
            }
            let p_row_bytes = (pw * bits_per_pixel).div_ceil(8);
            let pass_len = ph * (1 + p_row_bytes);
            if cursor + pass_len > raw.len() {
                return Err(ImageDecodeError::InvalidPng(
                    "truncated Adam7 interlaced IDAT".into(),
                ));
            }
            let unfiltered = unfilter_scanlines(
                &raw[cursor..cursor + pass_len],
                pw,
                ph,
                bpp,
                p_row_bytes,
            )?;
            cursor += pass_len;
            for py in 0..ph {
                let row = &unfiltered[py * p_row_bytes..(py + 1) * p_row_bytes];
                let norm = normalize_png_row_to_u8(row, pw, channels, bit_depth, scale_gray);
                let dst_y = Y_START[pass] + py * Y_STEP[pass];
                for px in 0..pw {
                    let dst_x = X_START[pass] + px * X_STEP[pass];
                    let src_off = px * channels;
                    let dst_off = (dst_y * w + dst_x) * channels;
                    out[dst_off..dst_off + channels]
                        .copy_from_slice(&norm[src_off..src_off + channels]);
                }
            }
        }
        out
    };

    match color_type {
        0 => Ok(DecodedImage {
            width,
            height,
            pixels: recon,
            color_model: ImageColorModel::Gray8,
            alpha: None,
            raw_jpeg_bytes: None,
            jpeg_cmyk_inverted: false,
            dpi_x,
            dpi_y,
            icc_profile,
            page_count: None,
        }),
        4 => {
            let mut gray = Vec::with_capacity(w * h);
            let mut alpha = Vec::with_capacity(w * h);
            for px in recon.as_chunks::<2>().0 {
                gray.push(px[0]);
                alpha.push(px[1]);
            }
            Ok(DecodedImage {
                width,
                height,
                pixels: gray,
                color_model: ImageColorModel::Gray8,
                alpha: Some(alpha),
                raw_jpeg_bytes: None,
                jpeg_cmyk_inverted: false,
                dpi_x,
                dpi_y,
                icc_profile,
                page_count: None,
            })
        }
        2 => Ok(DecodedImage {
            width,
            height,
            pixels: recon,
            color_model: ImageColorModel::Rgb8,
            alpha: None,
            raw_jpeg_bytes: None,
            jpeg_cmyk_inverted: false,
            dpi_x,
            dpi_y,
            icc_profile,
            page_count: None,
        }),
        6 => {
            let mut rgb = Vec::with_capacity(w * h * 3);
            let mut alpha = Vec::with_capacity(w * h);
            for px in recon.as_chunks::<4>().0 {
                rgb.push(px[0]);
                rgb.push(px[1]);
                rgb.push(px[2]);
                alpha.push(px[3]);
            }
            Ok(DecodedImage {
                width,
                height,
                pixels: rgb,
                color_model: ImageColorModel::Rgb8,
                alpha: Some(alpha),
                raw_jpeg_bytes: None,
                jpeg_cmyk_inverted: false,
                dpi_x,
                dpi_y,
                icc_profile,
                page_count: None,
            })
        }
        3 => {
            let mut rgb = Vec::with_capacity(w * h * 3);
            let mut alpha = if trns_alpha.is_empty() {
                None
            } else {
                Some(Vec::with_capacity(w * h))
            };
            for &idx in &recon {
                let entry = palette.get(idx as usize).copied().unwrap_or([0, 0, 0]);
                rgb.extend_from_slice(&entry);
                if let Some(ref mut a) = alpha {
                    a.push(trns_alpha.get(idx as usize).copied().unwrap_or(255));
                }
            }
            Ok(DecodedImage {
                width,
                height,
                pixels: rgb,
                color_model: ImageColorModel::Rgb8,
                alpha,
                raw_jpeg_bytes: None,
                jpeg_cmyk_inverted: false,
                dpi_x,
                dpi_y,
                icc_profile,
                page_count: None,
            })
        }
        _ => Err(ImageDecodeError::UnsupportedColorType(
            color_type, bit_depth,
        )),
    }
}

/// Parses SOF0 / SOF2 JPEG markers, APP0 JFIF DPI, APP2 ICC profile, and Adobe APP14 CMYK flag.
pub fn decode_jpeg_headers(bytes: &[u8]) -> Result<DecodedImage, ImageDecodeError> {
    if bytes.len() < 4 || bytes[0] != 0xFF || bytes[1] != 0xD8 {
        return Err(ImageDecodeError::InvalidJpeg("missing SOI marker".into()));
    }
    let mut pos = 2usize;
    let mut width = 0u32;
    let mut height = 0u32;
    let mut components = 0u8;
    let mut adobe_transform: Option<u8> = None;
    let mut dpi_x: Option<f32> = None;
    let mut dpi_y: Option<f32> = None;
    let mut icc_chunks: std::collections::BTreeMap<u8, Vec<u8>> = std::collections::BTreeMap::new();
    let mut icc_expected_count: Option<u8> = None;

    while pos + 4 <= bytes.len() {
        while pos < bytes.len() && bytes[pos] != 0xFF {
            pos += 1;
        }
        while pos < bytes.len() && bytes[pos] == 0xFF {
            pos += 1;
        }
        if pos >= bytes.len() {
            break;
        }
        let marker = bytes[pos];
        pos += 1;

        // Standalone markers (RST, TEM, SOI, EOI)
        if marker == 0xD9 || marker == 0x00 || (0xD0..=0xD8).contains(&marker) || marker == 0x01 {
            if marker == 0xD9 {
                break;
            }
            continue;
        }
        if pos + 2 > bytes.len() {
            break;
        }
        let seg_len = u16::from_be_bytes([bytes[pos], bytes[pos + 1]]) as usize;
        if seg_len < 2 || pos + seg_len > bytes.len() {
            return Err(ImageDecodeError::InvalidJpeg(
                "invalid marker length".into(),
            ));
        }
        let seg = &bytes[pos + 2..pos + seg_len];

        // APP0 JFIF marker carries DPI density metadata
        if marker == 0xE0 && seg.len() >= 14 && seg.starts_with(b"JFIF\0") {
            let units = seg[7];
            let x_dens = u16::from_be_bytes([seg[8], seg[9]]) as f32;
            let y_dens = u16::from_be_bytes([seg[10], seg[11]]) as f32;
            if x_dens > 0.0 && y_dens > 0.0 {
                match units {
                    1 => {
                        dpi_x = Some(x_dens);
                        dpi_y = Some(y_dens);
                    }
                    2 => {
                        dpi_x = Some(x_dens * 2.54);
                        dpi_y = Some(y_dens * 2.54);
                    }
                    _ => {}
                }
            }
        }

        // APP2 ICC_PROFILE marker carries embedded ICC profile chunks
        if marker == 0xE2 && seg.len() > 14 && seg.starts_with(b"ICC_PROFILE\0") {
            let seq_num = seg[12];
            let seq_count = seg[13];
            if seq_num >= 1 && seq_count >= 1 {
                icc_expected_count = Some(seq_count);
                icc_chunks.insert(seq_num, seg[14..].to_vec());
            }
        }

        // APP14 Adobe marker checks color transform for 4-component CMYK JPEGs
        if marker == 0xEE && seg.len() >= 12 && seg.starts_with(b"Adobe") {
            adobe_transform = Some(seg[11]);
        }

        // SOF0..SOF3, SOF5..SOF7, SOF9..SOF11, SOF13..SOF15 carry image geometry
        if matches!(
            marker,
            0xC0 | 0xC1
                | 0xC2
                | 0xC3
                | 0xC5
                | 0xC6
                | 0xC7
                | 0xC9
                | 0xCA
                | 0xCB
                | 0xCD
                | 0xCE
                | 0xCF
        ) && seg.len() >= 6
        {
            height = u16::from_be_bytes([seg[1], seg[2]]) as u32;
            width = u16::from_be_bytes([seg[3], seg[4]]) as u32;
            components = seg[5];
            break;
        }

        pos += seg_len;
    }

    if width == 0 || height == 0 {
        return Err(ImageDecodeError::InvalidJpeg(
            "missing SOF frame header".into(),
        ));
    }
    let color_model = match components {
        1 => ImageColorModel::Gray8,
        3 => ImageColorModel::Rgb8,
        4 => ImageColorModel::Cmyk8,
        other => {
            return Err(ImageDecodeError::InvalidJpeg(format!(
                "unsupported component count {}",
                other
            )));
        }
    };

    let icc_profile = if let Some(total) = icc_expected_count {
        if icc_chunks.len() == total as usize {
            let mut merged = Vec::new();
            for i in 1..=total {
                if let Some(chunk) = icc_chunks.get(&i) {
                    merged.extend_from_slice(chunk);
                }
            }
            (!merged.is_empty()).then_some(merged)
        } else {
            None
        }
    } else {
        None
    };

    Ok(DecodedImage {
        width,
        height,
        pixels: Vec::new(),
        color_model,
        alpha: None,
        raw_jpeg_bytes: Some(bytes.to_vec()),
        jpeg_cmyk_inverted: color_model == ImageColorModel::Cmyk8
            && matches!(adobe_transform, Some(0) | Some(2)),
        dpi_x,
        dpi_y,
        icc_profile,
        page_count: None,
    })
}

/// Converts a decoded image (page 0 for multi-page formats) into compressed PDF XObject payloads
/// conforming to `is_pdf_x1a`.
///
/// - In PDF/X-1a: flattens any alpha onto white (`255`) and converts RGB -> managed `/DeviceCMYK`
///   via [`ColorManagementEngine::rgb_to_cmyk_managed`].
/// - In PDF/X-4: preserves embedded ICC profiles (`/ICCBased`) when present, keeps `/SMask`
///   alpha streams separate, or converts untagged RGB -> managed `/DeviceCMYK`.
pub fn encode_image_xobject_data(
    bytes: &[u8],
    is_pdf_x1a: bool,
    profile: IccProfileId,
) -> Result<PreparedImageXObject, ImageDecodeError> {
    encode_image_xobject_data_for_page(bytes, 0, is_pdf_x1a, profile)
}

/// Converts a specific 0-based `page_index` of an image (such as a multi-page TIFF) into
/// compressed PDF XObject payloads conforming to `is_pdf_x1a`.
pub fn encode_image_xobject_data_for_page(
    bytes: &[u8],
    page_index: usize,
    is_pdf_x1a: bool,
    profile: IccProfileId,
) -> Result<PreparedImageXObject, ImageDecodeError> {
    encode_image_xobject_data_with_transform(bytes, page_index, is_pdf_x1a, profile, None)
}

/// Converts a specific 0-based `page_index` of an image into compressed PDF XObject
/// payloads, optionally using an ICC [`crate::cmm::IccColorTransform`] for RGB->CMYK.
pub fn encode_image_xobject_data_with_transform(
    bytes: &[u8],
    page_index: usize,
    is_pdf_x1a: bool,
    profile: IccProfileId,
    transform: Option<&crate::cmm::IccColorTransform>,
) -> Result<PreparedImageXObject, ImageDecodeError> {
    let decoded = decode_image_page(bytes, page_index)?;
    let dpi_x = decoded.dpi_x;
    let dpi_y = decoded.dpi_y;
    let icc_profile = if is_pdf_x1a {
        None
    } else {
        decoded.icc_profile.clone()
    };

    if let Some(jpeg) = decoded.raw_jpeg_bytes {
        // ISO 15930-1 (PDF/X-1a) prohibits CalRGB/DeviceRGB images; re-encode RGB JPEGs to CMYK.
        if !(is_pdf_x1a && decoded.color_model == ImageColorModel::Rgb8) {
            let color_space = match decoded.color_model {
                ImageColorModel::Gray8 => PreparedColorSpace::DeviceGray,
                ImageColorModel::Cmyk8 => PreparedColorSpace::DeviceCmyk,
                ImageColorModel::Rgb8 => PreparedColorSpace::CalRgb,
            };
            return Ok(PreparedImageXObject {
                width: decoded.width,
                height: decoded.height,
                color_space,
                bits_per_component: 8,
                is_dct_jpeg: true,
                cmyk_decode_inverted: decoded.jpeg_cmyk_inverted,
                data: jpeg,
                smask_flate_data: None,
                icc_profile,
                dpi_x,
                dpi_y,
            });
        }
    }

    let pixel_count = (decoded.width as usize) * (decoded.height as usize);
    let smask_flate_data = if !is_pdf_x1a {
        decoded
            .alpha
            .as_ref()
            .map(|a| miniz_oxide::deflate::compress_to_vec_zlib(a, 6))
    } else {
        None
    };

    match decoded.color_model {
        ImageColorModel::Gray8 => {
            let mut out = decoded.pixels;
            if is_pdf_x1a {
                if let Some(ref a) = decoded.alpha {
                    for (g, &alpha) in out.iter_mut().zip(a.iter()) {
                        let af = alpha as f32 / 255.0;
                        *g = ((*g as f32 * af) + 255.0 * (1.0 - af))
                            .round()
                            .clamp(0.0, 255.0) as u8;
                    }
                }
            }
            Ok(PreparedImageXObject {
                width: decoded.width,
                height: decoded.height,
                color_space: PreparedColorSpace::DeviceGray,
                bits_per_component: 8,
                is_dct_jpeg: false,
                cmyk_decode_inverted: false,
                data: miniz_oxide::deflate::compress_to_vec_zlib(&out, 6),
                smask_flate_data,
                icc_profile,
                dpi_x,
                dpi_y,
            })
        }
        ImageColorModel::Rgb8 => {
            if !is_pdf_x1a && icc_profile.is_some() {
                return Ok(PreparedImageXObject {
                    width: decoded.width,
                    height: decoded.height,
                    color_space: PreparedColorSpace::CalRgb,
                    bits_per_component: 8,
                    is_dct_jpeg: false,
                    cmyk_decode_inverted: false,
                    data: miniz_oxide::deflate::compress_to_vec_zlib(&decoded.pixels, 6),
                    smask_flate_data,
                    icc_profile,
                    dpi_x,
                    dpi_y,
                });
            }
            let mut cmyk = Vec::with_capacity(pixel_count * 4);
            for idx in 0..pixel_count {
                let mut r = decoded.pixels[idx * 3] as f32 / 255.0;
                let mut g = decoded.pixels[idx * 3 + 1] as f32 / 255.0;
                let mut b = decoded.pixels[idx * 3 + 2] as f32 / 255.0;
                if is_pdf_x1a {
                    if let Some(ref alpha) = decoded.alpha {
                        let a = alpha[idx] as f32 / 255.0;
                        r = r * a + (1.0 - a);
                        g = g * a + (1.0 - a);
                        b = b * a + (1.0 - a);
                    }
                }
                let conv = match transform {
                    Some(xform) => xform.rgb_to_cmyk(r, g, b),
                    None => ColorManagementEngine::rgb_to_cmyk_managed(r, g, b, profile),
                };
                cmyk.push((conv.c.clamp(0.0, 1.0) * 255.0).round() as u8);
                cmyk.push((conv.m.clamp(0.0, 1.0) * 255.0).round() as u8);
                cmyk.push((conv.y.clamp(0.0, 1.0) * 255.0).round() as u8);
                cmyk.push((conv.k.clamp(0.0, 1.0) * 255.0).round() as u8);
            }
            Ok(PreparedImageXObject {
                width: decoded.width,
                height: decoded.height,
                color_space: PreparedColorSpace::DeviceCmyk,
                bits_per_component: 8,
                is_dct_jpeg: false,
                cmyk_decode_inverted: false,
                data: miniz_oxide::deflate::compress_to_vec_zlib(&cmyk, 6),
                smask_flate_data,
                icc_profile: None,
                dpi_x,
                dpi_y,
            })
        }
        ImageColorModel::Cmyk8 => {
            let max_tac = profile.max_tac_percent();
            let mut out = if is_pdf_x1a {
                if let Some(ref alpha) = decoded.alpha {
                    let mut flattened = Vec::with_capacity(pixel_count * 4);
                    for idx in 0..pixel_count {
                        let a = alpha[idx] as f32 / 255.0;
                        // Flatten CMYK ink channels onto paper white (0, 0, 0, 0).
                        flattened.push((decoded.pixels[idx * 4] as f32 * a).round() as u8);
                        flattened.push((decoded.pixels[idx * 4 + 1] as f32 * a).round() as u8);
                        flattened.push((decoded.pixels[idx * 4 + 2] as f32 * a).round() as u8);
                        flattened.push((decoded.pixels[idx * 4 + 3] as f32 * a).round() as u8);
                    }
                    flattened
                } else {
                    decoded.pixels
                }
            } else {
                decoded.pixels
            };
            // Enforce Total Area Coverage (TAC) limit on CMYK TIFF passthrough pixels
            for px in out.chunks_exact_mut(4) {
                let cmyk = crate::color::CmykColor::new(
                    px[0] as f32 / 255.0,
                    px[1] as f32 / 255.0,
                    px[2] as f32 / 255.0,
                    px[3] as f32 / 255.0,
                );
                if cmyk.total_ink_percent() > max_tac + 0.1 {
                    let clamped = ColorManagementEngine::enforce_tac_limit(cmyk, max_tac);
                    px[0] = (clamped.c.clamp(0.0, 1.0) * 255.0).round() as u8;
                    px[1] = (clamped.m.clamp(0.0, 1.0) * 255.0).round() as u8;
                    px[2] = (clamped.y.clamp(0.0, 1.0) * 255.0).round() as u8;
                    px[3] = (clamped.k.clamp(0.0, 1.0) * 255.0).round() as u8;
                }
            }
            Ok(PreparedImageXObject {
                width: decoded.width,
                height: decoded.height,
                color_space: PreparedColorSpace::DeviceCmyk,
                bits_per_component: 8,
                is_dct_jpeg: false,
                cmyk_decode_inverted: false,
                data: miniz_oxide::deflate::compress_to_vec_zlib(&out, 6),
                smask_flate_data,
                icc_profile,
                dpi_x,
                dpi_y,
            })
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn crc32(data: &[u8]) -> u32 {
        let mut crc = 0xFFFFFFFFu32;
        for &b in data {
            crc ^= b as u32;
            for _ in 0..8 {
                let mask = (crc & 1).wrapping_neg();
                crc = (crc >> 1) ^ (0xEDB88320 & mask);
            }
        }
        !crc
    }

    fn make_png_rgba(w: u32, h: u32, pixels: &[u8]) -> Vec<u8> {
        let mut out = vec![0x89, b'P', b'N', b'G', 0x0D, 0x0A, 0x1A, 0x0A];
        let push_chunk = |dst: &mut Vec<u8>, tag: &[u8; 4], data: &[u8]| {
            dst.extend_from_slice(&(data.len() as u32).to_be_bytes());
            dst.extend_from_slice(tag);
            dst.extend_from_slice(data);
            let mut crc_buf = Vec::with_capacity(4 + data.len());
            crc_buf.extend_from_slice(tag);
            crc_buf.extend_from_slice(data);
            dst.extend_from_slice(&crc32(&crc_buf).to_be_bytes());
        };
        let mut ihdr = Vec::new();
        ihdr.extend_from_slice(&w.to_be_bytes());
        ihdr.extend_from_slice(&h.to_be_bytes());
        ihdr.extend_from_slice(&[8, 6, 0, 0, 0]);
        push_chunk(&mut out, b"IHDR", &ihdr);

        let mut raw = Vec::new();
        for y in 0..h as usize {
            raw.push(0); // filter None
            let off = y * w as usize * 4;
            raw.extend_from_slice(&pixels[off..off + w as usize * 4]);
        }
        let z = miniz_oxide::deflate::compress_to_vec_zlib(&raw, 6);
        push_chunk(&mut out, b"IDAT", &z);
        push_chunk(&mut out, b"IEND", &[]);
        out
    }

    #[test]
    fn png_rgba_flattens_over_white_in_x1a_and_keeps_smask_in_x4() {
        // 2x1 PNG: transparent pixel (255,0,0,0) + opaque pure black (0,0,0,255)
        let png = make_png_rgba(2, 1, &[255, 0, 0, 0, 0, 0, 0, 255]);
        let decoded = decode_png(&png).unwrap();
        assert_eq!(decoded.width, 2);
        assert_eq!(decoded.height, 1);
        assert_eq!(decoded.alpha.as_ref().unwrap(), &[0, 255]);

        // PDF/X-1a flattens alpha 0 red over white -> C=0,M=0,Y=0,K=0 and no SMask
        let prep_x1a = encode_image_xobject_data(&png, true, IccProfileId::Fogra39).unwrap();
        assert!(prep_x1a.smask_flate_data.is_none());
        assert_eq!(prep_x1a.color_space, PreparedColorSpace::DeviceCmyk);
        let cmyk = miniz_oxide::inflate::decompress_to_vec_zlib(&prep_x1a.data).unwrap();
        assert_eq!(&cmyk[0..4], &[0, 0, 0, 0]);
        assert!(
            cmyk[7] >= 240,
            "Black pixel must map to strong K: {:?}",
            &cmyk[4..8]
        );

        // PDF/X-4 emits separate /SMask
        let prep_x4 = encode_image_xobject_data(&png, false, IccProfileId::Fogra39).unwrap();
        assert!(prep_x4.smask_flate_data.is_some());
    }

    #[test]
    fn jpeg_sof0_dimensions_and_effective_dpi() {
        // Minimal valid JPEG SOI + SOF0 (8-bit, 600x300, 1 component Gray) + EOI
        let jpeg = vec![
            0xFF, 0xD8, // SOI
            0xFF, 0xC0, 0x00, 0x0B, // SOF0 len=11
            0x08, // precision=8
            0x01, 0x2C, // height=300
            0x02, 0x58, // width=600
            0x01, // 1 component
            0x01, 0x11, 0x00, // component descriptor
            0xFF, 0xD9, // EOI
        ];
        let (w, h) = inspect_image_dimensions(&jpeg).unwrap();
        assert_eq!((w, h), (600, 300));
        // Placed in 144pt (2 inch) width => 600 * 72 / 144 = 300 DPI
        assert!((effective_dpi(w, 144.0) - 300.0).abs() < 1e-2);
    }

    #[test]
    fn png_phys_dpi_iccp_and_1bit_4bit_16bit_decode() {
        let mut out = vec![0x89, b'P', b'N', b'G', 0x0D, 0x0A, 0x1A, 0x0A];
        let push_chunk = |dst: &mut Vec<u8>, tag: &[u8; 4], data: &[u8]| {
            dst.extend_from_slice(&(data.len() as u32).to_be_bytes());
            dst.extend_from_slice(tag);
            dst.extend_from_slice(data);
            let mut crc_buf = Vec::with_capacity(4 + data.len());
            crc_buf.extend_from_slice(tag);
            crc_buf.extend_from_slice(data);
            dst.extend_from_slice(&crc32(&crc_buf).to_be_bytes());
        };
        // 4x1 1-bit grayscale PNG: 0b1010_0000 -> [255, 0, 255, 0]
        let mut ihdr = Vec::new();
        ihdr.extend_from_slice(&4u32.to_be_bytes());
        ihdr.extend_from_slice(&1u32.to_be_bytes());
        ihdr.extend_from_slice(&[1, 0, 0, 0, 0]);
        push_chunk(&mut out, b"IHDR", &ihdr);
        // pHYs: 11811 px/m ~= 300 DPI
        let mut phys = Vec::new();
        phys.extend_from_slice(&11811u32.to_be_bytes());
        phys.extend_from_slice(&11811u32.to_be_bytes());
        phys.push(1);
        push_chunk(&mut out, b"pHYs", &phys);
        // iCCP
        let fake_icc = b"FAKE_ICC_DATA";
        let mut iccp = b"TestProf\0\0".to_vec();
        iccp.extend_from_slice(&miniz_oxide::deflate::compress_to_vec_zlib(fake_icc, 6));
        push_chunk(&mut out, b"iCCP", &iccp);
        // IDAT
        let idat = miniz_oxide::deflate::compress_to_vec_zlib(&[0, 0b1010_0000], 6);
        push_chunk(&mut out, b"IDAT", &idat);
        push_chunk(&mut out, b"IEND", &[]);

        let dec = decode_png(&out).unwrap();
        assert_eq!(dec.pixels, vec![255, 0, 255, 0]);
        assert!((dec.dpi_x.unwrap() - 300.0).abs() < 1.0);
        assert_eq!(dec.icc_profile.as_deref(), Some(&fake_icc[..]));

        // 16-bit RGB 1x1 PNG -> high bytes extracted
        let mut png16 = vec![0x89, b'P', b'N', b'G', 0x0D, 0x0A, 0x1A, 0x0A];
        let mut ihdr16 = Vec::new();
        ihdr16.extend_from_slice(&1u32.to_be_bytes());
        ihdr16.extend_from_slice(&1u32.to_be_bytes());
        ihdr16.extend_from_slice(&[16, 2, 0, 0, 0]);
        push_chunk(&mut png16, b"IHDR", &ihdr16);
        let idat16 = miniz_oxide::deflate::compress_to_vec_zlib(&[0, 0xAA, 0x11, 0x55, 0x22, 0xCC, 0x33], 6);
        push_chunk(&mut png16, b"IDAT", &idat16);
        push_chunk(&mut png16, b"IEND", &[]);
        let dec16 = decode_png(&png16).unwrap();
        assert_eq!(dec16.pixels, vec![0xAA, 0x55, 0xCC]);
    }

    #[test]
    fn jpeg_jfif_dpi_and_app2_icc_extraction() {
        let mut jpeg = vec![0xFF, 0xD8];
        // APP0 JFIF 300x300 DPI
        jpeg.extend_from_slice(&[
            0xFF, 0xE0, 0x00, 0x10,
            b'J', b'F', b'I', b'F', 0x00,
            1, 2, // version
            1, // units = DPI
            0x01, 0x2C, // X = 300
            0x01, 0x2C, // Y = 300
            0, 0, // thumb
        ]);
        // APP2 ICC_PROFILE chunk 1/1
        let fake_icc = b"JPEGIcc";
        let icc_seg_len = (2 + 12 + 2 + fake_icc.len()) as u16;
        jpeg.extend_from_slice(&[0xFF, 0xE2]);
        jpeg.extend_from_slice(&icc_seg_len.to_be_bytes());
        jpeg.extend_from_slice(b"ICC_PROFILE\0");
        jpeg.extend_from_slice(&[1, 1]);
        jpeg.extend_from_slice(fake_icc);
        // SOF0
        jpeg.extend_from_slice(&[0xFF, 0xC0, 0x00, 0x0B, 0x08, 0x00, 0x10, 0x00, 0x20, 0x01, 1, 0x11, 0]);
        jpeg.extend_from_slice(&[0xFF, 0xD9]);

        let dec = decode_jpeg_headers(&jpeg).unwrap();
        assert_eq!((dec.width, dec.height), (32, 16));
        assert!((dec.dpi_x.unwrap() - 300.0).abs() < 0.1);
        assert_eq!(dec.icc_profile.as_deref(), Some(&fake_icc[..]));
    }
}
