//! Built-in raster image decoders for `tok-layout-analyzer`.
//!
//! Supports:
//! - PGM (`P5`, `P2`) and PPM (`P6`)
//! - PNG (all standard bit depths, indexed palettes, alpha composited on white) via `png`
//! - JPEG baseline/extended sequential (`SOF0`/`SOF1`, grayscale, YCbCr, subsampling, `DRI`)
//! - TIFF little/big-endian, multi-page IFDs, strips/tiles, uncompressed/LZW/PackBits/Deflate,
//!   horizontal differencing predictor, 1/4/8/16-bit WhiteIsZero/BlackIsZero/RGB/Palette/CMYK.

use crate::error::{AnalyzerError, AnalyzerResult};
use crate::raster::GrayImage;
use flate2::read::ZlibDecoder;
use std::collections::HashSet;
use std::io::{Cursor, Read};

const MAX_IMAGE_PIXELS: usize = 100 * 1024 * 1024;
const MAX_TIFF_PAGES: usize = 256;
const MAX_DECOMPRESSED_STRIP_BYTES: u64 = 128 * 1024 * 1024;

fn check_dimensions(width: u32, height: u32, fmt: &str) -> AnalyzerResult<usize> {
    if width == 0 || height == 0 {
        return Err(AnalyzerError::RasterProcessing(format!(
            "{fmt} image has zero dimension ({width}x{height})"
        )));
    }
    (width as usize)
        .checked_mul(height as usize)
        .filter(|&px| px <= MAX_IMAGE_PIXELS)
        .ok_or_else(|| {
            AnalyzerError::RasterProcessing(format!(
                "{fmt} image dimensions exceed limit ({width}x{height})"
            ))
        })
}

/// Decodes one or more grayscale pages from PGM, PPM, PNG, JPEG, or TIFF bytes.
pub fn decode_image_pages_to_gray(bytes: &[u8]) -> AnalyzerResult<Vec<GrayImage>> {
    if bytes.starts_with(b"\x89PNG\r\n\x1a\n") {
        return Ok(vec![decode_png(bytes)?]);
    }
    if bytes.len() >= 3 && bytes[0] == 0xFF && bytes[1] == 0xD8 && bytes[2] == 0xFF {
        return Ok(vec![decode_jpeg(bytes)?]);
    }
    if bytes.len() >= 4
        && (bytes[0..4] == [b'I', b'I', 42, 0] || bytes[0..4] == [b'M', b'M', 0, 42])
    {
        return decode_tiff_pages(bytes);
    }
    if bytes.starts_with(b"P5") || bytes.starts_with(b"P2") || bytes.starts_with(b"P6") {
        return Ok(vec![decode_pnm(bytes)?]);
    }
    Err(AnalyzerError::RasterProcessing(
        "Unsupported image format (expected PGM, PPM, PNG, JPEG, or TIFF)".into(),
    ))
}

/// Decodes the first page of a PGM, PPM, PNG, JPEG, or TIFF image into a [`GrayImage`].
pub fn decode_image_to_gray(bytes: &[u8]) -> AnalyzerResult<GrayImage> {
    let mut pages = decode_image_pages_to_gray(bytes)?;
    if pages.is_empty() {
        return Err(AnalyzerError::RasterProcessing(
            "Image contained no decodable pages".into(),
        ));
    }
    Ok(pages.remove(0))
}

#[inline]
fn rgb_to_luma(r: u8, g: u8, b: u8) -> u8 {
    ((77u32 * r as u32 + 150u32 * g as u32 + 29u32 * b as u32) >> 8) as u8
}

#[inline]
fn composite_on_white(val: u8, alpha: u8) -> u8 {
    let a = alpha as u32;
    ((val as u32 * a + 255u32 * (255u32 - a) + 127) / 255) as u8
}

// ---------------------------------------------------------------------------
// PNM (P5 binary PGM, P2 ASCII PGM, P6 binary PPM)
// ---------------------------------------------------------------------------

fn decode_pnm(bytes: &[u8]) -> AnalyzerResult<GrayImage> {
    let magic = &bytes[..2];
    let mut idx = 2usize;
    let tokens = parse_pnm_tokens(bytes, &mut idx, 3)?;
    let w: u32 = tokens[0]
        .parse()
        .map_err(|_| AnalyzerError::RasterProcessing("Invalid PNM width".into()))?;
    let h: u32 = tokens[1]
        .parse()
        .map_err(|_| AnalyzerError::RasterProcessing("Invalid PNM height".into()))?;
    let maxval: u32 = tokens[2]
        .parse()
        .map_err(|_| AnalyzerError::RasterProcessing("Invalid PNM maxval".into()))?;
    let pixels = check_dimensions(w, h, "PNM")?;
    if maxval == 0 || maxval > 255 {
        return Err(AnalyzerError::RasterProcessing(
            "Only 8-bit PNM (maxval <= 255) is supported".into(),
        ));
    }
    if magic == b"P2" {
        let vals = parse_pnm_tokens(bytes, &mut idx, pixels)?;
        let mut data = Vec::with_capacity(pixels);
        for v in vals {
            let n: u32 = v
                .parse()
                .map_err(|_| AnalyzerError::RasterProcessing("Invalid P2 pixel value".into()))?;
            data.push(((n.min(maxval) * 255) / maxval) as u8);
        }
        return GrayImage::from_raw(w, h, data);
    }
    if idx < bytes.len() && bytes[idx].is_ascii_whitespace() {
        idx += 1;
    }
    if magic == b"P5" {
        if bytes.len() - idx < pixels {
            return Err(AnalyzerError::RasterProcessing(
                "Truncated P5 PGM pixel payload".into(),
            ));
        }
        let data = if maxval == 255 {
            bytes[idx..idx + pixels].to_vec()
        } else {
            bytes[idx..idx + pixels]
                .iter()
                .map(|&v| ((v.min(maxval as u8) as u32 * 255) / maxval) as u8)
                .collect()
        };
        return GrayImage::from_raw(w, h, data);
    }
    // P6 PPM
    let needed = pixels
        .checked_mul(3)
        .ok_or_else(|| AnalyzerError::RasterProcessing("PPM buffer size overflow".into()))?;
    if bytes.len() - idx < needed {
        return Err(AnalyzerError::RasterProcessing(
            "Truncated P6 PPM pixel payload".into(),
        ));
    }
    let rgb = &bytes[idx..idx + needed];
    if maxval == 255 {
        GrayImage::from_rgb_bytes(w, h, rgb)
    } else {
        let mut data = Vec::with_capacity(pixels);
        for c in rgb.as_chunks::<3>().0 {
            let r = ((c[0] as u32).min(maxval) * 255 / maxval) as u8;
            let g = ((c[1] as u32).min(maxval) * 255 / maxval) as u8;
            let b = ((c[2] as u32).min(maxval) * 255 / maxval) as u8;
            data.push(rgb_to_luma(r, g, b));
        }
        GrayImage::from_raw(w, h, data)
    }
}

fn parse_pnm_tokens(bytes: &[u8], idx: &mut usize, count: usize) -> AnalyzerResult<Vec<String>> {
    let mut tokens = Vec::with_capacity(count);
    while tokens.len() < count && *idx < bytes.len() {
        while *idx < bytes.len() && bytes[*idx].is_ascii_whitespace() {
            *idx += 1;
        }
        if *idx < bytes.len() && bytes[*idx] == b'#' {
            while *idx < bytes.len() && bytes[*idx] != b'\n' {
                *idx += 1;
            }
            continue;
        }
        let start = *idx;
        while *idx < bytes.len() && !bytes[*idx].is_ascii_whitespace() {
            *idx += 1;
        }
        if start < *idx {
            tokens.push(String::from_utf8_lossy(&bytes[start..*idx]).into_owned());
        }
    }
    if tokens.len() < count {
        return Err(AnalyzerError::RasterProcessing(
            "Incomplete PNM header".into(),
        ));
    }
    Ok(tokens)
}

// ---------------------------------------------------------------------------
// PNG decoder (via `png` crate)
// ---------------------------------------------------------------------------

fn decode_png(bytes: &[u8]) -> AnalyzerResult<GrayImage> {
    let mut decoder = png::Decoder::new(Cursor::new(bytes));
    decoder.set_transformations(png::Transformations::EXPAND | png::Transformations::STRIP_16);
    let mut reader = decoder
        .read_info()
        .map_err(|e| AnalyzerError::RasterProcessing(format!("PNG header decode failed: {e}")))?;
    let info = reader.info();
    let pixels = check_dimensions(info.width, info.height, "PNG")?;
    let buf_size = reader
        .output_buffer_size()
        .ok_or_else(|| AnalyzerError::RasterProcessing("PNG output buffer size overflow".into()))?;
    if buf_size > MAX_IMAGE_PIXELS * 4 {
        return Err(AnalyzerError::RasterProcessing(
            "PNG decoded buffer exceeds limit".into(),
        ));
    }
    let mut buf = vec![0u8; buf_size];
    let frame = reader
        .next_frame(&mut buf)
        .map_err(|e| AnalyzerError::RasterProcessing(format!("PNG frame decode failed: {e}")))?;
    let out = &buf[..frame.buffer_size()];

    let data = match frame.color_type {
        png::ColorType::Grayscale => {
            if out.len() < pixels {
                return Err(AnalyzerError::RasterProcessing(
                    "Truncated PNG gray buffer".into(),
                ));
            }
            out[..pixels].to_vec()
        }
        png::ColorType::GrayscaleAlpha => {
            if out.len() < pixels * 2 {
                return Err(AnalyzerError::RasterProcessing(
                    "Truncated PNG gray-alpha buffer".into(),
                ));
            }
            out[..pixels * 2]
                .as_chunks::<2>()
                .0
                .iter()
                .map(|&[g, a]| composite_on_white(g, a))
                .collect()
        }
        png::ColorType::Rgb => {
            if out.len() < pixels * 3 {
                return Err(AnalyzerError::RasterProcessing(
                    "Truncated PNG RGB buffer".into(),
                ));
            }
            out[..pixels * 3]
                .as_chunks::<3>()
                .0
                .iter()
                .map(|&[r, g, b]| rgb_to_luma(r, g, b))
                .collect()
        }
        png::ColorType::Rgba => {
            if out.len() < pixels * 4 {
                return Err(AnalyzerError::RasterProcessing(
                    "Truncated PNG RGBA buffer".into(),
                ));
            }
            out[..pixels * 4]
                .as_chunks::<4>()
                .0
                .iter()
                .map(|&[r, g, b, a]| composite_on_white(rgb_to_luma(r, g, b), a))
                .collect()
        }
        other => {
            return Err(AnalyzerError::RasterProcessing(format!(
                "Unsupported expanded PNG color type: {other:?}"
            )));
        }
    };
    GrayImage::from_raw(frame.width, frame.height, data)
}

// ---------------------------------------------------------------------------
// Baseline / Extended Sequential JPEG decoder (pure Rust)
// ---------------------------------------------------------------------------

const ZIGZAG: [usize; 64] = [
    0, 1, 8, 16, 9, 2, 3, 10, 17, 24, 32, 25, 18, 11, 4, 5, 12, 19, 26, 33, 40, 48, 41, 34, 27, 20,
    13, 6, 7, 14, 21, 28, 35, 42, 49, 56, 57, 50, 43, 36, 29, 22, 15, 23, 30, 37, 44, 51, 58, 59,
    52, 45, 38, 31, 39, 46, 53, 60, 61, 54, 47, 55, 62, 63,
];

#[derive(Clone, Default)]
struct HuffTable {
    max_code: [i32; 17],
    val_offset: [usize; 17],
    values: Vec<u8>,
    defined: bool,
}

impl HuffTable {
    fn build(counts: &[u8; 16], values: Vec<u8>) -> Self {
        let mut h = HuffTable {
            max_code: [-1; 17],
            val_offset: [0; 17],
            values,
            defined: true,
        };
        let mut code: i32 = 0;
        let mut offset = 0usize;
        for bits in 1..=16 {
            let count = counts[bits - 1] as usize;
            if count > 0 {
                h.val_offset[bits] = offset;
                code += count as i32;
                h.max_code[bits] = code - 1;
                offset += count;
            } else {
                h.max_code[bits] = -1;
            }
            code <<= 1;
        }
        h
    }
}

#[derive(Clone, Copy)]
struct JpegComponent {
    id: u8,
    h_samp: u8,
    v_samp: u8,
    q_table: u8,
    dc_table: u8,
    ac_table: u8,
}

struct JpegBitReader<'a> {
    data: &'a [u8],
    pos: usize,
    bit_buf: u32,
    bit_cnt: u8,
    hit_marker: Option<u8>,
}

impl<'a> JpegBitReader<'a> {
    fn new(data: &'a [u8], start: usize) -> Self {
        Self {
            data,
            pos: start,
            bit_buf: 0,
            bit_cnt: 0,
            hit_marker: None,
        }
    }

    fn ensure_bits(&mut self, n: u8) -> AnalyzerResult<()> {
        while self.bit_cnt < n {
            if self.pos >= self.data.len() {
                // Zero-pad at EOF for trailing Huffman codes
                self.bit_buf <<= 8;
                self.bit_cnt += 8;
                continue;
            }
            let b = self.data[self.pos];
            self.pos += 1;
            if b == 0xFF {
                if self.pos < self.data.len() {
                    let next = self.data[self.pos];
                    if next == 0x00 {
                        self.pos += 1;
                    } else {
                        self.hit_marker = Some(next);
                        self.pos += 1;
                        self.bit_buf <<= 8;
                        self.bit_cnt += 8;
                        continue;
                    }
                } else {
                    self.bit_buf <<= 8;
                    self.bit_cnt += 8;
                    continue;
                }
            }
            self.bit_buf = (self.bit_buf << 8) | b as u32;
            self.bit_cnt += 8;
        }
        Ok(())
    }

    #[inline]
    fn read_bit(&mut self) -> AnalyzerResult<i32> {
        self.ensure_bits(1)?;
        self.bit_cnt -= 1;
        Ok(((self.bit_buf >> self.bit_cnt) & 1) as i32)
    }

    #[inline]
    fn read_bits(&mut self, n: u8) -> AnalyzerResult<u32> {
        if n == 0 {
            return Ok(0);
        }
        self.ensure_bits(n)?;
        self.bit_cnt -= n;
        Ok((self.bit_buf >> self.bit_cnt) & ((1u32 << n) - 1))
    }

    fn decode_huff(&mut self, table: &HuffTable) -> AnalyzerResult<u8> {
        let mut code: i32 = 0;
        let mut min_code_for_len: i32 = 0;
        for bits in 1..=16usize {
            code = (code << 1) | self.read_bit()?;
            let max_c = table.max_code[bits];
            if max_c >= 0 && code <= max_c {
                let idx = table.val_offset[bits] + (code - min_code_for_len) as usize;
                return table.values.get(idx).copied().ok_or_else(|| {
                    AnalyzerError::RasterProcessing("JPEG Huffman index out of bounds".into())
                });
            }
            min_code_for_len = if max_c >= 0 {
                (max_c + 1) << 1
            } else {
                min_code_for_len << 1
            };
        }
        Err(AnalyzerError::RasterProcessing(
            "Invalid JPEG Huffman code".into(),
        ))
    }

    fn align_and_skip_restart(&mut self) {
        self.bit_buf = 0;
        self.bit_cnt = 0;
        if let Some(m) = self.hit_marker.take() {
            if (0xD0..=0xD7).contains(&m) {
                return;
            }
        }
        while self.pos + 1 < self.data.len() {
            if self.data[self.pos] == 0xFF {
                let m = self.data[self.pos + 1];
                if m == 0x00 || m == 0xFF {
                    self.pos += 1;
                    continue;
                }
                if (0xD0..=0xD7).contains(&m) {
                    self.pos += 2;
                    return;
                }
                return;
            }
            self.pos += 1;
        }
    }
}

#[inline]
fn jpeg_extend(val: u32, bits: u8) -> i32 {
    if bits == 0 {
        return 0;
    }
    let threshold = 1u32 << (bits - 1);
    if val < threshold {
        val as i32 - ((1i32 << bits) - 1)
    } else {
        val as i32
    }
}

fn idct_8x8(block: &[i32; 64], out: &mut [u8; 64]) {
    const INV_SQRT2: f32 = std::f32::consts::FRAC_1_SQRT_2;
    let mut cos_tbl = [[0.0f32; 8]; 8];
    for (u, row) in cos_tbl.iter_mut().enumerate() {
        for (x, cell) in row.iter_mut().enumerate() {
            *cell = ((2 * x + 1) as f32 * u as f32 * std::f32::consts::PI / 16.0).cos();
        }
    }
    // Separable 1D IDCT on rows, then columns.
    let mut tmp = [0.0f32; 64];
    for y in 0..8 {
        for x in 0..8 {
            let mut sum = 0.0f32;
            for u in 0..8 {
                let cu = if u == 0 { INV_SQRT2 } else { 1.0 };
                sum += cu * block[y * 8 + u] as f32 * cos_tbl[u][x];
            }
            tmp[y * 8 + x] = sum * 0.5;
        }
    }
    for y in 0..8 {
        for x in 0..8 {
            let mut sum = 0.0f32;
            for v in 0..8 {
                let cv = if v == 0 { INV_SQRT2 } else { 1.0 };
                sum += cv * tmp[v * 8 + x] * cos_tbl[v][y];
            }
            let val = (sum * 0.5 + 128.0).round().clamp(0.0, 255.0);
            out[y * 8 + x] = val as u8;
        }
    }
}

fn decode_jpeg(bytes: &[u8]) -> AnalyzerResult<GrayImage> {
    let mut pos = 2usize;
    let mut q_tables = [[1i32; 64]; 4];
    let mut dc_tables = [
        HuffTable::default(),
        HuffTable::default(),
        HuffTable::default(),
        HuffTable::default(),
    ];
    let mut ac_tables = [
        HuffTable::default(),
        HuffTable::default(),
        HuffTable::default(),
        HuffTable::default(),
    ];
    let mut width = 0u32;
    let mut height = 0u32;
    let mut components: Vec<JpegComponent> = Vec::new();
    let mut restart_interval = 0u32;
    let mut app14_transform: Option<u8> = None;

    let mut sos_start = None;
    let mut scan_order: Vec<usize> = Vec::new();

    while pos < bytes.len() {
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
        if marker == 0xD9 {
            break; // EOI
        }
        if marker == 0x00 || (0xD0..=0xD7).contains(&marker) || marker == 0x01 {
            continue;
        }
        if pos + 2 > bytes.len() {
            return Err(AnalyzerError::RasterProcessing(
                "Truncated JPEG segment".into(),
            ));
        }
        let seg_len = u16::from_be_bytes([bytes[pos], bytes[pos + 1]]) as usize;
        if seg_len < 2 || pos + seg_len > bytes.len() {
            return Err(AnalyzerError::RasterProcessing(
                "Invalid JPEG segment length".into(),
            ));
        }
        let seg = &bytes[pos + 2..pos + seg_len];
        pos += seg_len;

        match marker {
            0xC0 | 0xC1 => {
                if seg.len() < 6 {
                    return Err(AnalyzerError::RasterProcessing("Truncated JPEG SOF".into()));
                }
                let precision = seg[0];
                if precision != 8 {
                    return Err(AnalyzerError::RasterProcessing(format!(
                        "Unsupported JPEG sample precision: {precision}"
                    )));
                }
                height = u16::from_be_bytes([seg[1], seg[2]]) as u32;
                width = u16::from_be_bytes([seg[3], seg[4]]) as u32;
                let nf = seg[5] as usize;
                check_dimensions(width, height, "JPEG")?;
                if seg.len() < 6 + nf * 3 || nf == 0 || nf > 4 {
                    return Err(AnalyzerError::RasterProcessing(
                        "Invalid JPEG component count".into(),
                    ));
                }
                components.clear();
                for i in 0..nf {
                    let id = seg[6 + i * 3];
                    let hv = seg[7 + i * 3];
                    let h_samp = (hv >> 4).max(1);
                    let v_samp = (hv & 0x0F).max(1);
                    let q_table = seg[8 + i * 3] & 0x03;
                    components.push(JpegComponent {
                        id,
                        h_samp,
                        v_samp,
                        q_table,
                        dc_table: 0,
                        ac_table: 0,
                    });
                }
            }
            0xC2 => {
                return Err(AnalyzerError::RasterProcessing(
                    "Progressive JPEG (SOF2) is not supported by the built-in decoder".into(),
                ));
            }
            0xC4 => {
                let mut i = 0usize;
                while i < seg.len() {
                    if i + 17 > seg.len() {
                        return Err(AnalyzerError::RasterProcessing("Truncated JPEG DHT".into()));
                    }
                    let tc_th = seg[i];
                    let tc = tc_th >> 4;
                    let th = (tc_th & 0x0F) as usize;
                    if th >= 4 {
                        return Err(AnalyzerError::RasterProcessing(
                            "Invalid JPEG DHT id".into(),
                        ));
                    }
                    let mut counts = [0u8; 16];
                    counts.copy_from_slice(&seg[i + 1..i + 17]);
                    let total: usize = counts.iter().map(|&c| c as usize).sum();
                    i += 17;
                    if i + total > seg.len() {
                        return Err(AnalyzerError::RasterProcessing(
                            "Truncated JPEG DHT values".into(),
                        ));
                    }
                    let vals = seg[i..i + total].to_vec();
                    i += total;
                    if tc == 0 {
                        dc_tables[th] = HuffTable::build(&counts, vals);
                    } else {
                        ac_tables[th] = HuffTable::build(&counts, vals);
                    }
                }
            }
            0xDB => {
                let mut i = 0usize;
                while i < seg.len() {
                    let pq_tq = seg[i];
                    let pq = pq_tq >> 4;
                    let tq = (pq_tq & 0x0F) as usize;
                    i += 1;
                    if tq >= 4 {
                        return Err(AnalyzerError::RasterProcessing(
                            "Invalid JPEG DQT id".into(),
                        ));
                    }
                    if pq == 0 {
                        if i + 64 > seg.len() {
                            return Err(AnalyzerError::RasterProcessing(
                                "Truncated JPEG DQT".into(),
                            ));
                        }
                        for k in 0..64 {
                            q_tables[tq][ZIGZAG[k]] = seg[i + k] as i32;
                        }
                        i += 64;
                    } else {
                        if i + 128 > seg.len() {
                            return Err(AnalyzerError::RasterProcessing(
                                "Truncated JPEG 16-bit DQT".into(),
                            ));
                        }
                        for k in 0..64 {
                            q_tables[tq][ZIGZAG[k]] =
                                u16::from_be_bytes([seg[i + k * 2], seg[i + k * 2 + 1]]) as i32;
                        }
                        i += 128;
                    }
                }
            }
            0xDD => {
                if seg.len() >= 2 {
                    restart_interval = u16::from_be_bytes([seg[0], seg[1]]) as u32;
                }
            }
            0xEE => {
                if seg.len() >= 12 && &seg[..5] == b"Adobe" {
                    app14_transform = Some(seg[11]);
                }
            }
            0xDA => {
                if seg.is_empty() {
                    return Err(AnalyzerError::RasterProcessing("Truncated JPEG SOS".into()));
                }
                let ns = seg[0] as usize;
                if seg.len() < 1 + ns * 2 + 3 {
                    return Err(AnalyzerError::RasterProcessing(
                        "Invalid JPEG SOS length".into(),
                    ));
                }
                scan_order.clear();
                for i in 0..ns {
                    let cs = seg[1 + i * 2];
                    let td_ta = seg[2 + i * 2];
                    if let Some((idx, comp)) =
                        components.iter_mut().enumerate().find(|(_, c)| c.id == cs)
                    {
                        comp.dc_table = (td_ta >> 4) & 0x03;
                        comp.ac_table = td_ta & 0x03;
                        scan_order.push(idx);
                    }
                }
                sos_start = Some(pos);
                break;
            }
            _ => {}
        }
    }

    let Some(start) = sos_start else {
        return Err(AnalyzerError::RasterProcessing(
            "JPEG missing SOS marker".into(),
        ));
    };
    if width == 0 || height == 0 || components.is_empty() {
        return Err(AnalyzerError::RasterProcessing(
            "JPEG missing SOF header".into(),
        ));
    }
    let pixels = check_dimensions(width, height, "JPEG")?;
    let max_h = components
        .iter()
        .map(|c| c.h_samp as usize)
        .max()
        .unwrap_or(1);
    let max_v = components
        .iter()
        .map(|c| c.v_samp as usize)
        .max()
        .unwrap_or(1);
    let mcu_w = max_h * 8;
    let mcu_h = max_v * 8;
    let mcus_x = (width as usize).div_ceil(mcu_w);
    let mcus_y = (height as usize).div_ceil(mcu_h);

    let comp_count = components.len();
    let mut comp_planes: Vec<Vec<u8>> = (0..comp_count)
        .map(|i| {
            let cw = mcus_x * components[i].h_samp as usize * 8;
            let ch = mcus_y * components[i].v_samp as usize * 8;
            vec![128u8; cw * ch]
        })
        .collect();
    let mut dc_pred = vec![0i32; comp_count];
    let mut reader = JpegBitReader::new(bytes, start);
    let mut mcu_index = 0u32;

    for my in 0..mcus_y {
        for mx in 0..mcus_x {
            if restart_interval > 0 && mcu_index > 0 && mcu_index.is_multiple_of(restart_interval) {
                reader.align_and_skip_restart();
                dc_pred.fill(0);
            }
            for &ci in &scan_order {
                let comp = components[ci];
                let dc_t = &dc_tables[comp.dc_table as usize];
                let ac_t = &ac_tables[comp.ac_table as usize];
                if !dc_t.defined || !ac_t.defined {
                    return Err(AnalyzerError::RasterProcessing(
                        "JPEG references undefined Huffman table".into(),
                    ));
                }
                let q = &q_tables[comp.q_table as usize];
                let plane_w = mcus_x * comp.h_samp as usize * 8;

                for vy in 0..comp.v_samp as usize {
                    for hx in 0..comp.h_samp as usize {
                        let mut coeffs = [0i32; 64];
                        let dc_len = reader.decode_huff(dc_t)?;
                        let dc_diff = jpeg_extend(reader.read_bits(dc_len & 0x0F)?, dc_len & 0x0F);
                        dc_pred[ci] += dc_diff;
                        coeffs[0] = dc_pred[ci] * q[0];

                        let mut k = 1usize;
                        while k < 64 {
                            let sym = reader.decode_huff(ac_t)?;
                            if sym == 0x00 {
                                break; // EOB
                            }
                            let run = (sym >> 4) as usize;
                            let size = sym & 0x0F;
                            if sym == 0xF0 {
                                k += 16;
                                continue;
                            }
                            k += run;
                            if k >= 64 {
                                break;
                            }
                            let val = jpeg_extend(reader.read_bits(size)?, size);
                            coeffs[ZIGZAG[k]] = val * q[ZIGZAG[k]];
                            k += 1;
                        }

                        let mut block_px = [0u8; 64];
                        idct_8x8(&coeffs, &mut block_px);

                        let base_x = (mx * comp.h_samp as usize + hx) * 8;
                        let base_y = (my * comp.v_samp as usize + vy) * 8;
                        let plane = &mut comp_planes[ci];
                        for by in 0..8 {
                            let dst = (base_y + by) * plane_w + base_x;
                            plane[dst..dst + 8].copy_from_slice(&block_px[by * 8..by * 8 + 8]);
                        }
                    }
                }
            }
            mcu_index += 1;
        }
    }

    let is_rgb = comp_count == 3 && app14_transform == Some(0);
    let mut data = Vec::with_capacity(pixels);
    let w = width as usize;
    let h = height as usize;

    let sample_comp = |ci: usize, x: usize, y: usize| -> u8 {
        let comp = components[ci];
        let pw = mcus_x * comp.h_samp as usize * 8;
        let sx = (x * comp.h_samp as usize) / max_h;
        let sy = (y * comp.v_samp as usize) / max_v;
        comp_planes[ci][sy * pw + sx]
    };

    for y in 0..h {
        for x in 0..w {
            let luma = if comp_count == 1 {
                sample_comp(0, x, y)
            } else if is_rgb {
                rgb_to_luma(
                    sample_comp(0, x, y),
                    sample_comp(1, x, y),
                    sample_comp(2, x, y),
                )
            } else if comp_count == 4 && app14_transform == Some(0) {
                // Inverted CMYK
                let c = sample_comp(0, x, y) as f32 / 255.0;
                let m = sample_comp(1, x, y) as f32 / 255.0;
                let yv = sample_comp(2, x, y) as f32 / 255.0;
                let k = sample_comp(3, x, y) as f32 / 255.0;
                rgb_to_luma(
                    (c * k * 255.0) as u8,
                    (m * k * 255.0) as u8,
                    (yv * k * 255.0) as u8,
                )
            } else {
                // YCbCr (or YCCK): channel 0 is luminance Y.
                sample_comp(0, x, y)
            };
            data.push(luma);
        }
    }

    GrayImage::from_raw(width, height, data)
}

// ---------------------------------------------------------------------------
// TIFF decoder (pure Rust, multi-page, LE/BE, LZW/PackBits/Deflate/None)
// ---------------------------------------------------------------------------

#[derive(Clone)]
struct TiffEntry {
    tag: u16,
    field_type: u16,
    count: usize,
    value_bytes: [u8; 4],
    offset: usize,
}

fn read_u16(bytes: &[u8], off: usize, le: bool) -> AnalyzerResult<u16> {
    let slice = bytes
        .get(off..off + 2)
        .ok_or_else(|| AnalyzerError::RasterProcessing("Truncated TIFF u16".into()))?;
    Ok(if le {
        u16::from_le_bytes([slice[0], slice[1]])
    } else {
        u16::from_be_bytes([slice[0], slice[1]])
    })
}

fn read_u32(bytes: &[u8], off: usize, le: bool) -> AnalyzerResult<u32> {
    let slice = bytes
        .get(off..off + 4)
        .ok_or_else(|| AnalyzerError::RasterProcessing("Truncated TIFF u32".into()))?;
    Ok(if le {
        u32::from_le_bytes([slice[0], slice[1], slice[2], slice[3]])
    } else {
        u32::from_be_bytes([slice[0], slice[1], slice[2], slice[3]])
    })
}

fn tiff_entry_values_u32(bytes: &[u8], entry: &TiffEntry, le: bool) -> AnalyzerResult<Vec<u32>> {
    let mut out = Vec::with_capacity(entry.count);
    let elem_size = match entry.field_type {
        1 | 2 | 6 | 7 => 1usize,
        3 | 8 => 2usize,
        4 | 9 => 4usize,
        _ => return Ok(out),
    };
    let total = entry
        .count
        .checked_mul(elem_size)
        .ok_or_else(|| AnalyzerError::RasterProcessing("TIFF tag size overflow".into()))?;
    let data = if total <= 4 {
        &entry.value_bytes[..total]
    } else {
        let end = entry
            .offset
            .checked_add(total)
            .ok_or_else(|| AnalyzerError::RasterProcessing("TIFF tag offset overflow".into()))?;
        bytes
            .get(entry.offset..end)
            .ok_or_else(|| AnalyzerError::RasterProcessing("TIFF tag data out of bounds".into()))?
    };
    for i in 0..entry.count {
        let val = match elem_size {
            1 => data[i] as u32,
            2 => {
                if le {
                    u16::from_le_bytes([data[i * 2], data[i * 2 + 1]]) as u32
                } else {
                    u16::from_be_bytes([data[i * 2], data[i * 2 + 1]]) as u32
                }
            }
            4 => {
                let s = &data[i * 4..i * 4 + 4];
                if le {
                    u32::from_le_bytes([s[0], s[1], s[2], s[3]])
                } else {
                    u32::from_be_bytes([s[0], s[1], s[2], s[3]])
                }
            }
            _ => 0,
        };
        out.push(val);
    }
    Ok(out)
}

fn decode_packbits(src: &[u8], max_out: usize) -> AnalyzerResult<Vec<u8>> {
    let mut out = Vec::with_capacity(max_out.min(src.len().saturating_mul(2)));
    let mut i = 0usize;
    while i < src.len() && out.len() < max_out {
        let n = src[i] as i8;
        i += 1;
        if n >= 0 {
            let count = (n as usize) + 1;
            let end = i
                .checked_add(count)
                .ok_or_else(|| AnalyzerError::RasterProcessing("TIFF PackBits overflow".into()))?;
            let slice = src.get(i..end).ok_or_else(|| {
                AnalyzerError::RasterProcessing("Truncated TIFF PackBits run".into())
            })?;
            let take = count.min(max_out - out.len());
            out.extend_from_slice(&slice[..take]);
            i = end;
        } else if n > -128 {
            let count = (1 - n as i32) as usize;
            let val = *src.get(i).ok_or_else(|| {
                AnalyzerError::RasterProcessing("Truncated TIFF PackBits repeat".into())
            })?;
            i += 1;
            let take = count.min(max_out - out.len());
            out.resize(out.len() + take, val);
        }
    }
    Ok(out)
}

fn decode_tiff_lzw(src: &[u8], max_out: usize) -> AnalyzerResult<Vec<u8>> {
    const CLEAR: u16 = 256;
    const EOI: u16 = 257;
    let mut table: Vec<Vec<u8>> = (0..258).map(|i| vec![i as u8]).collect();
    let mut code_size: u8 = 9;
    let mut bit_buf: u64 = 0;
    let mut bit_cnt: u8 = 0;
    let mut pos = 0usize;

    let mut read_code = |cs: u8| -> Option<u16> {
        while bit_cnt < cs {
            if pos >= src.len() {
                return None;
            }
            bit_buf = (bit_buf << 8) | src[pos] as u64;
            bit_cnt += 8;
            pos += 1;
        }
        bit_cnt -= cs;
        Some(((bit_buf >> bit_cnt) & ((1u64 << cs) - 1)) as u16)
    };

    let mut out = Vec::with_capacity(max_out.min(src.len().saturating_mul(2)));
    let mut prev: Option<Vec<u8>> = None;

    while let Some(code) = read_code(code_size) {
        if code == EOI {
            break;
        }
        if code == CLEAR {
            table.truncate(258);
            code_size = 9;
            prev = None;
            continue;
        }
        let entry = if (code as usize) < table.len() {
            table[code as usize].clone()
        } else if code as usize == table.len() {
            let Some(ref p) = prev else {
                return Err(AnalyzerError::RasterProcessing(
                    "Invalid TIFF LZW stream".into(),
                ));
            };
            let mut e = p.clone();
            e.push(p[0]);
            e
        } else {
            return Err(AnalyzerError::RasterProcessing(
                "TIFF LZW code out of range".into(),
            ));
        };

        if out.len().saturating_add(entry.len()) > max_out {
            let rem = max_out - out.len();
            out.extend_from_slice(&entry[..rem]);
            break;
        }
        out.extend_from_slice(&entry);

        if let Some(ref p) = prev {
            if table.len() < 4096 {
                let mut next = p.clone();
                next.push(entry[0]);
                table.push(next);
                match table.len() {
                    511 => code_size = 10,
                    1023 => code_size = 11,
                    2047 => code_size = 12,
                    _ => {}
                }
            }
        }
        prev = Some(entry);
    }

    Ok(out)
}

fn decode_tiff_block(src: &[u8], compression: u32, expected_len: usize) -> AnalyzerResult<Vec<u8>> {
    match compression {
        1 => Ok(src.to_vec()),
        5 => decode_tiff_lzw(src, expected_len.min(MAX_DECOMPRESSED_STRIP_BYTES as usize)),
        8 | 32946 => {
            let mut out = Vec::new();
            let limit = (expected_len as u64).min(MAX_DECOMPRESSED_STRIP_BYTES);
            ZlibDecoder::new(Cursor::new(src))
                .take(limit)
                .read_to_end(&mut out)
                .map_err(|e| {
                    AnalyzerError::RasterProcessing(format!("TIFF Deflate failed: {e}"))
                })?;
            Ok(out)
        }
        32773 => decode_packbits(src, expected_len.min(MAX_DECOMPRESSED_STRIP_BYTES as usize)),
        other => Err(AnalyzerError::RasterProcessing(format!(
            "Unsupported TIFF compression scheme: {other}"
        ))),
    }
}

fn undo_horizontal_predictor(buf: &mut [u8], row_w: usize, rows: usize, spp: usize, bps: usize) {
    if spp == 0 || row_w == 0 {
        return;
    }
    if bps == 8 {
        let stride = row_w * spp;
        for r in 0..rows {
            let base = r * stride;
            if base + stride > buf.len() {
                break;
            }
            for x in spp..stride {
                buf[base + x] = buf[base + x].wrapping_add(buf[base + x - spp]);
            }
        }
    }
}

fn decode_tiff_pages(bytes: &[u8]) -> AnalyzerResult<Vec<GrayImage>> {
    let le = bytes[0] == b'I';
    let mut next_ifd = read_u32(bytes, 4, le)? as usize;
    let mut seen = HashSet::new();
    let mut pages = Vec::new();

    while next_ifd != 0 && pages.len() < MAX_TIFF_PAGES {
        if !seen.insert(next_ifd) {
            break; // Guard against cyclic IFD pointers
        }
        let num_entries = read_u16(bytes, next_ifd, le)? as usize;
        let mut cursor = next_ifd + 2;
        let mut entries = Vec::with_capacity(num_entries);
        for _ in 0..num_entries {
            if cursor + 12 > bytes.len() {
                return Err(AnalyzerError::RasterProcessing(
                    "Truncated TIFF IFD entry".into(),
                ));
            }
            let tag = read_u16(bytes, cursor, le)?;
            let field_type = read_u16(bytes, cursor + 2, le)?;
            let count = read_u32(bytes, cursor + 4, le)? as usize;
            let mut value_bytes = [0u8; 4];
            value_bytes.copy_from_slice(&bytes[cursor + 8..cursor + 12]);
            let offset = read_u32(bytes, cursor + 8, le)? as usize;
            entries.push(TiffEntry {
                tag,
                field_type,
                count,
                value_bytes,
                offset,
            });
            cursor += 12;
        }
        next_ifd = read_u32(bytes, cursor, le).unwrap_or(0) as usize;

        let find = |tag: u16| -> Option<&TiffEntry> { entries.iter().find(|e| e.tag == tag) };
        let get_first = |tag: u16, default: u32| -> AnalyzerResult<u32> {
            if let Some(e) = find(tag) {
                Ok(tiff_entry_values_u32(bytes, e, le)?
                    .into_iter()
                    .next()
                    .unwrap_or(default))
            } else {
                Ok(default)
            }
        };

        let width = get_first(256, 0)?;
        let height = get_first(257, 0)?;
        let pixels = check_dimensions(width, height, "TIFF")?;

        let bps_vals = if let Some(e) = find(258) {
            tiff_entry_values_u32(bytes, e, le)?
        } else {
            vec![1]
        };
        let bps = bps_vals.first().copied().unwrap_or(8) as usize;
        if !matches!(bps, 1 | 4 | 8 | 16) {
            return Err(AnalyzerError::RasterProcessing(format!(
                "Unsupported TIFF BitsPerSample: {bps}"
            )));
        }
        let compression = get_first(259, 1)?;
        let photometric = get_first(262, 1)?;
        let spp = get_first(277, 1)? as usize;
        let predictor = get_first(317, 1)?;
        let colormap = if photometric == 3 {
            if let Some(e) = find(320) {
                Some(tiff_entry_values_u32(bytes, e, le)?)
            } else {
                None
            }
        } else {
            None
        };

        let sample_to_gray = |raw_row: &[u8], w: usize, out_row: &mut [u8]| match (bps, photometric)
        {
            (1, 0) | (1, 1) => {
                for (x, out) in out_row.iter_mut().take(w).enumerate() {
                    let bit = (raw_row.get(x / 8).copied().unwrap_or(0) >> (7 - (x % 8))) & 1;
                    *out = if photometric == 0 {
                        if bit == 0 {
                            255
                        } else {
                            0
                        }
                    } else if bit == 0 {
                        0
                    } else {
                        255
                    };
                }
            }
            (4, 0) | (4, 1) => {
                for (x, out) in out_row.iter_mut().take(w).enumerate() {
                    let b = raw_row.get(x / 2).copied().unwrap_or(0);
                    let n = if x % 2 == 0 { b >> 4 } else { b & 0x0F };
                    let g = n * 17;
                    *out = if photometric == 0 { 255 - g } else { g };
                }
            }
            (8, 0) => {
                for (x, out) in out_row.iter_mut().take(w).enumerate() {
                    *out = 255 - raw_row.get(x * spp).copied().unwrap_or(0);
                }
            }
            (8, 1) => {
                for (x, out) in out_row.iter_mut().take(w).enumerate() {
                    *out = raw_row.get(x * spp).copied().unwrap_or(255);
                }
            }
            (8, 2) => {
                for (x, out) in out_row.iter_mut().take(w).enumerate() {
                    let base = x * spp;
                    let r = raw_row.get(base).copied().unwrap_or(255);
                    let g = raw_row.get(base + 1).copied().unwrap_or(r);
                    let b = raw_row.get(base + 2).copied().unwrap_or(r);
                    *out = rgb_to_luma(r, g, b);
                }
            }
            (8, 3) => {
                let cmap_len = colormap.as_ref().map(|m| m.len() / 3).unwrap_or(0);
                for (x, out) in out_row.iter_mut().take(w).enumerate() {
                    let idx = raw_row.get(x).copied().unwrap_or(0) as usize;
                    if let Some(ref cm) = colormap {
                        if idx < cmap_len {
                            let r = (cm[idx] >> 8) as u8;
                            let g = (cm[cmap_len + idx] >> 8) as u8;
                            let b = (cm[2 * cmap_len + idx] >> 8) as u8;
                            *out = rgb_to_luma(r, g, b);
                            continue;
                        }
                    }
                    *out = idx as u8;
                }
            }
            (8, 5) => {
                for (x, out) in out_row.iter_mut().take(w).enumerate() {
                    let base = x * spp;
                    let c = raw_row.get(base).copied().unwrap_or(0) as u32;
                    let m = raw_row.get(base + 1).copied().unwrap_or(0) as u32;
                    let y = raw_row.get(base + 2).copied().unwrap_or(0) as u32;
                    let k = raw_row.get(base + 3).copied().unwrap_or(0) as u32;
                    let r = ((255 - c) * (255 - k) / 255) as u8;
                    let g = ((255 - m) * (255 - k) / 255) as u8;
                    let b = ((255 - y) * (255 - k) / 255) as u8;
                    *out = rgb_to_luma(r, g, b);
                }
            }
            (16, p) => {
                let read16 = |idx: usize| -> u8 {
                    let o = idx * 2;
                    if let Some(s) = raw_row.get(o..o + 2) {
                        let v = if le {
                            u16::from_le_bytes([s[0], s[1]])
                        } else {
                            u16::from_be_bytes([s[0], s[1]])
                        };
                        (v >> 8) as u8
                    } else {
                        255
                    }
                };
                for (x, out) in out_row.iter_mut().take(w).enumerate() {
                    *out = match p {
                        0 => 255 - read16(x * spp),
                        2 => rgb_to_luma(read16(x * spp), read16(x * spp + 1), read16(x * spp + 2)),
                        _ => read16(x * spp),
                    };
                }
            }
            _ => {
                for (x, out) in out_row.iter_mut().take(w).enumerate() {
                    *out = raw_row.get(x * spp).copied().unwrap_or(255);
                }
            }
        };

        let mut gray = vec![255u8; pixels];
        let w = width as usize;
        let h = height as usize;

        if let (Some(tile_off_e), Some(tile_cnt_e)) = (find(324), find(325)) {
            // Tiled TIFF
            let tw = get_first(322, width)? as usize;
            let th = get_first(323, height)? as usize;
            let offsets = tiff_entry_values_u32(bytes, tile_off_e, le)?;
            let counts = tiff_entry_values_u32(bytes, tile_cnt_e, le)?;
            let tiles_x = w.div_ceil(tw);
            let row_bytes = (tw * spp * bps).div_ceil(8);
            for (idx, (&off, &cnt)) in offsets.iter().zip(counts.iter()).enumerate() {
                let start = off as usize;
                let end = start.saturating_add(cnt as usize);
                let slice = bytes.get(start..end).ok_or_else(|| {
                    AnalyzerError::RasterProcessing("TIFF tile out of bounds".into())
                })?;
                let mut decoded = decode_tiff_block(slice, compression, row_bytes * th)?;
                if predictor == 2 {
                    undo_horizontal_predictor(&mut decoded, tw, th, spp, bps);
                }
                let tx = (idx % tiles_x) * tw;
                let ty = (idx / tiles_x) * th;
                let copy_w = tw.min(w.saturating_sub(tx));
                let copy_h = th.min(h.saturating_sub(ty));
                let mut row_tmp = vec![255u8; tw];
                for dy in 0..copy_h {
                    let rb = dy * row_bytes;
                    if rb >= decoded.len() {
                        break;
                    }
                    sample_to_gray(&decoded[rb..], tw, &mut row_tmp);
                    let dst = (ty + dy) * w + tx;
                    gray[dst..dst + copy_w].copy_from_slice(&row_tmp[..copy_w]);
                }
            }
        } else if let (Some(strip_off_e), Some(strip_cnt_e)) = (find(273), find(279)) {
            // Stripped TIFF
            let rps = get_first(278, height)?.max(1) as usize;
            let offsets = tiff_entry_values_u32(bytes, strip_off_e, le)?;
            let counts = tiff_entry_values_u32(bytes, strip_cnt_e, le)?;
            let row_bytes = (w * spp * bps).div_ceil(8);
            for (idx, (&off, &cnt)) in offsets.iter().zip(counts.iter()).enumerate() {
                let start = off as usize;
                let end = start.saturating_add(cnt as usize);
                let slice = bytes.get(start..end).ok_or_else(|| {
                    AnalyzerError::RasterProcessing("TIFF strip out of bounds".into())
                })?;
                let y0 = idx * rps;
                if y0 >= h {
                    break;
                }
                let rows_in_strip = rps.min(h - y0);
                let mut decoded = decode_tiff_block(slice, compression, row_bytes * rows_in_strip)?;
                if predictor == 2 {
                    undo_horizontal_predictor(&mut decoded, w, rows_in_strip, spp, bps);
                }
                for dy in 0..rows_in_strip {
                    let rb = dy * row_bytes;
                    if rb >= decoded.len() {
                        break;
                    }
                    let dst = (y0 + dy) * w;
                    sample_to_gray(&decoded[rb..], w, &mut gray[dst..dst + w]);
                }
            }
        } else {
            return Err(AnalyzerError::RasterProcessing(
                "TIFF missing strip/tile data tags".into(),
            ));
        }

        pages.push(GrayImage::from_raw(width, height, gray)?);
    }

    if pages.is_empty() {
        return Err(AnalyzerError::RasterProcessing(
            "TIFF contained no pages".into(),
        ));
    }
    Ok(pages)
}

#[cfg(test)]
mod tests {
    use super::*;
    use flate2::write::ZlibEncoder;
    use flate2::Compression;
    use std::io::Write;

    #[test]
    fn decodes_png_rgb_and_rgba() {
        let mut raw = Vec::new();
        {
            let mut enc = png::Encoder::new(&mut raw, 2, 2);
            enc.set_color(png::ColorType::Rgba);
            enc.set_depth(png::BitDepth::Eight);
            let mut writer = enc.write_header().unwrap();
            // Black opaque, white opaque, red opaque, black transparent (should composite to white)
            writer
                .write_image_data(&[0, 0, 0, 255, 255, 255, 255, 255, 255, 0, 0, 255, 0, 0, 0, 0])
                .unwrap();
        }
        let img = decode_image_to_gray(&raw).unwrap();
        assert_eq!((img.width, img.height), (2, 2));
        assert_eq!(img.get_pixel(0, 0), 0);
        assert_eq!(img.get_pixel(1, 0), 255);
        assert!(img.get_pixel(0, 1) > 60 && img.get_pixel(0, 1) < 90);
        assert_eq!(img.get_pixel(1, 1), 255);
    }

    fn build_simple_tiff(compression: u16, pixels: &[u8], width: u32, height: u32) -> Vec<u8> {
        let payload = match compression {
            1 => pixels.to_vec(),
            8 => {
                let mut enc = ZlibEncoder::new(Vec::new(), Compression::default());
                enc.write_all(pixels).unwrap();
                enc.finish().unwrap()
            }
            32773 => {
                // Single literal PackBits run (length <= 128)
                let mut v = vec![(pixels.len() - 1) as u8];
                v.extend_from_slice(pixels);
                v
            }
            _ => panic!("unsupported test compression"),
        };
        let mut buf = Vec::new();
        buf.extend_from_slice(b"II");
        buf.extend_from_slice(&42u16.to_le_bytes());
        buf.extend_from_slice(&8u32.to_le_bytes()); // IFD at offset 8

        let num_entries: u16 = 8;
        buf.extend_from_slice(&num_entries.to_le_bytes());
        let data_offset = 8 + 2 + num_entries as u32 * 12 + 4;
        let entries: [(u16, u16, u32, u32); 8] = [
            (256, 4, 1, width),
            (257, 4, 1, height),
            (258, 3, 1, 8),
            (259, 3, 1, compression as u32),
            (262, 3, 1, 1), // BlackIsZero
            (273, 4, 1, data_offset),
            (278, 4, 1, height),
            (279, 4, 1, payload.len() as u32),
        ];
        for (tag, ft, cnt, val) in entries {
            buf.extend_from_slice(&tag.to_le_bytes());
            buf.extend_from_slice(&ft.to_le_bytes());
            buf.extend_from_slice(&cnt.to_le_bytes());
            buf.extend_from_slice(&val.to_le_bytes());
        }
        buf.extend_from_slice(&0u32.to_le_bytes()); // next IFD = 0
        buf.extend_from_slice(&payload);
        buf
    }

    #[test]
    fn decodes_tiff_uncompressed_packbits_and_deflate() {
        let px = [0u8, 64, 128, 255];
        for comp in [1u16, 32773, 8] {
            let tiff = build_simple_tiff(comp, &px, 2, 2);
            let img = decode_image_to_gray(&tiff).unwrap();
            assert_eq!(img.width, 2);
            assert_eq!(img.height, 2);
            assert_eq!(img.data, px);
        }
    }

    #[test]
    fn decodes_minimal_grayscale_baseline_jpeg() {
        // Minimal 8x8 solid-gray baseline JPEG (SOI, DQT, SOF0, DHT DC, DHT AC, SOS, 1 block, EOI)
        let mut j = Vec::new();
        j.extend_from_slice(&[0xFF, 0xD8]); // SOI
                                            // DQT (table 0, all 1s)
        j.extend_from_slice(&[0xFF, 0xDB, 0x00, 0x43, 0x00]);
        j.extend_from_slice(&[1u8; 64]);
        // SOF0 (8-bit, 8x8, 1 component)
        j.extend_from_slice(&[
            0xFF, 0xC0, 0x00, 0x0B, 0x08, 0x00, 0x08, 0x00, 0x08, 0x01, 0x01, 0x11, 0x00,
        ]);
        // DHT DC table 0: 1 code of len 1 -> sym 0 (DC diff = 0)
        j.extend_from_slice(&[0xFF, 0xC4, 0x00, 0x14, 0x00, 0x01]);
        j.extend_from_slice(&[0u8; 15]);
        j.push(0x00);
        // DHT AC table 0: 1 code of len 1 -> sym 0x00 (EOB)
        j.extend_from_slice(&[0xFF, 0xC4, 0x00, 0x14, 0x10, 0x01]);
        j.extend_from_slice(&[0u8; 15]);
        j.push(0x00);
        // SOS (1 component, DC=0, AC=0)
        j.extend_from_slice(&[0xFF, 0xDA, 0x00, 0x08, 0x01, 0x01, 0x00, 0x00, 0x3F, 0x00]);
        // Scan data: DC code `0` (len 1), AC EOB code `0` (len 1), padded with 1s
        j.push(0x3F);
        j.extend_from_slice(&[0xFF, 0xD9]); // EOI

        let img = decode_image_to_gray(&j).unwrap();
        assert_eq!((img.width, img.height), (8, 8));
        assert!(img.data.iter().all(|&v| v == 128));
    }

    #[test]
    fn decodes_p2_and_p6_pnm() {
        let p2 = b"P2\n2 1\n255\n0 255\n";
        let g2 = decode_image_to_gray(p2).unwrap();
        assert_eq!(g2.data, vec![0, 255]);

        let p6 = b"P6\n2 1\n255\n\x00\x00\x00\xFF\xFF\xFF";
        let g6 = decode_image_to_gray(p6).unwrap();
        assert_eq!(g6.data, vec![0, 255]);
    }
}
