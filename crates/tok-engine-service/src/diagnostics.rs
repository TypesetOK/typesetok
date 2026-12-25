//! Pure-Rust layout diagnostics and headless SVG/PNG page preview renderer.
//!
//! Shared by both `tok-desktop` (MCP HTTP server) and `tok-cli` (stdio MCP)
//! so AI agents can visually inspect and quantitatively verify rendered pages
//! without depending on an active WebView.

use base64::Engine as _;
use serde_json::{json, Value};
use std::collections::{BTreeSet, HashMap};
use std::sync::Arc;
use tok_core::model::DocumentRoot;
use tok_core::styles::Color;
use tok_typeset::font::{FontData, FontManager};
use tok_typeset::geometry::{LineBox, PageLayoutBox};

fn escape_xml(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for ch in s.chars() {
        match ch {
            '&' => out.push_str("&amp;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            '"' => out.push_str("&quot;"),
            '\'' => out.push_str("&apos;"),
            _ => out.push(ch),
        }
    }
    out
}

/// Computes detailed per-page and per-frame layout diagnostics (dimensions, vertical fill,
/// line counts, spring gaps, header/folio overlap, requested vs resolved fonts, and overflow).
pub fn build_layout_diagnostics(
    doc: Option<&DocumentRoot>,
    pages: &[PageLayoutBox],
    font_manager: &FontManager,
    target_page: Option<usize>,
) -> Value {
    let mut page_reports = Vec::new();
    let mut total_spring_gaps = 0usize;
    let mut total_overlaps = 0usize;
    let mut total_overflows = 0usize;
    let mut commentary_font_mismatches: Vec<Value> = Vec::new();

    if let Some(d) = doc {
        for sec in &d.sections {
            for flow in &sec.flows {
                let low = flow.id.0.to_ascii_lowercase();
                if low.contains("rashi") || low.contains("tosaf") {
                    if let Some(st) = d.paragraph_styles.iter().find(|s| {
                        s.id == flow.id.0 && s.font_family.eq_ignore_ascii_case("Frank Ruhl Libre")
                    }) {
                        commentary_font_mismatches.push(json!({
                            "flowId": flow.id.0,
                            "configuredFont": st.font_family,
                            "recommendedFont": "Noto Rashi Hebrew"
                        }));
                    }
                }
            }
        }
    }

    for (idx, page) in pages.iter().enumerate() {
        if let Some(tp) = target_page {
            if idx != tp {
                continue;
            }
        }
        let mut frame_reports = Vec::new();
        for frame in &page.frames {
            let line_count = frame.lines.len();
            let mut max_gap_pt: f32 = 0.0;
            let mut spring_gap_count = 0usize;
            let mut overflow_bottom = false;
            let mut overflow_width = false;
            let mut fonts_used = BTreeSet::new();
            let mut last_baseline: Option<f32> = None;
            let mut prev_line_bottom: Option<f32> = None;

            for line in &frame.lines {
                for f in &line.fonts {
                    fonts_used.insert(f.clone());
                }
                for r in &line.visual_runs {
                    fonts_used.insert(r.font_family.clone());
                }
                if !line.is_drop_cap {
                    if let Some(prev_b) = last_baseline {
                        let gap = line.baseline_y - prev_b;
                        if gap > max_gap_pt {
                            max_gap_pt = gap;
                        }
                        let lh = line.height.max(10.0);
                        if gap > lh * 3.0 && gap > 40.0 {
                            spring_gap_count += 1;
                            total_spring_gaps += 1;
                        }
                    }
                    last_baseline = Some(line.baseline_y);
                    prev_line_bottom = Some(line.baseline_y + line.height * 0.25);
                }
                if line.baseline_y > frame.rect.height + 2.0 {
                    overflow_bottom = true;
                }
                if frame.rect.width > 0.0
                    && (line.x_offset < -2.0 || line.x_offset + line.width > frame.rect.width + 2.0)
                {
                    overflow_width = true;
                }
            }
            if overflow_bottom || overflow_width {
                total_overflows += 1;
            }
            let used_h = prev_line_bottom.unwrap_or(0.0).max(0.0);
            let fill_ratio = if frame.rect.height > 0.0 {
                (used_h / frame.rect.height).clamp(0.0, 1.5)
            } else {
                0.0
            };

            let requested_font = doc.and_then(|d| {
                d.paragraph_styles
                    .iter()
                    .find(|s| s.id == frame.flow_id)
                    .map(|s| s.font_family.clone())
            });
            let resolved_font = requested_font
                .as_deref()
                .map(|fam| font_manager.face_for(fam, 400));

            frame_reports.push(json!({
                "frameId": frame.frame_id,
                "flowId": frame.flow_id,
                "xPt": frame.rect.x,
                "yPt": frame.rect.y,
                "widthPt": frame.rect.width,
                "heightPt": frame.rect.height,
                "lineCount": line_count,
                "verticalFillPct": (fill_ratio * 100.0 * 10.0).round() / 10.0,
                "maxVerticalGapPt": (max_gap_pt * 10.0).round() / 10.0,
                "springGapCount": spring_gap_count,
                "requestedFont": requested_font,
                "resolvedFont": resolved_font,
                "fontsUsed": fonts_used.into_iter().collect::<Vec<_>>(),
                "overflowBottom": overflow_bottom,
                "overflowWidth": overflow_width
            }));
        }

        let mut header_folio_overlap = false;
        if let (Some(hdr), Some(pn)) = (&page.running_header, &page.page_number_style) {
            if !hdr.suppressed && !hdr.text.trim().is_empty() {
                if let Some(orn_rect) = pn.ornament_rect {
                    let hdr_top = hdr.baseline_y - hdr.font_size_pt.max(hdr.height_pt);
                    let hdr_bot = hdr.baseline_y + 2.0;
                    let orn_bot = orn_rect.y + orn_rect.height;
                    if hdr_top < orn_bot
                        && hdr_bot > orn_rect.y
                        && hdr.left_x < orn_rect.x + orn_rect.width
                        && hdr.right_x > orn_rect.x
                    {
                        header_folio_overlap = true;
                        total_overlaps += 1;
                    }
                }
            }
        }

        page_reports.push(json!({
            "pageIndex": idx,
            "gematria": page.page_number_gematria,
            "widthPt": page.dimensions.width,
            "heightPt": page.dimensions.height,
            "isBlank": page.is_blank,
            "headerFolioOverlap": header_folio_overlap,
            "frameCount": page.frames.len(),
            "frames": frame_reports
        }));
    }

    json!({
        "pageCount": pages.len(),
        "totalSpringGaps": total_spring_gaps,
        "totalHeaderFolioOverlaps": total_overlaps,
        "totalOverflows": total_overflows,
        "commentaryFontMismatches": commentary_font_mismatches,
        "pages": page_reports
    })
}

/// Renders a single typeset `PageLayoutBox` into a self-contained SVG preview string.
pub fn render_page_svg_preview(page: &PageLayoutBox, page_index: usize) -> String {
    let w = page.dimensions.width.max(100.0);
    let h = page.dimensions.height.max(100.0);
    let mut svg = String::with_capacity(16_384);
    svg.push_str(&format!(
        r##"<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {w:.2} {h:.2}" width="{w:.0}" height="{h:.0}" data-page-index="{page_index}">"##
    ));
    svg.push_str(&format!(
        r##"<rect x="0" y="0" width="{w:.2}" height="{h:.2}" fill="#ffffff" stroke="#d4cfc3" stroke-width="1"/>"##
    ));

    if let Some(hdr) = &page.running_header {
        if !hdr.suppressed && !hdr.text.trim().is_empty() {
            let cx = (hdr.left_x + hdr.right_x) * 0.5;
            let sz = hdr.font_size_pt.max(8.0);
            let fam = if hdr.font_family.is_empty() {
                "Frank Ruhl Libre"
            } else {
                hdr.font_family.as_str()
            };
            svg.push_str(&format!(
                r##"<text x="{cx:.2}" y="{:.2}" font-family="{}" font-size="{sz:.1}" fill="#333333" text-anchor="middle" direction="rtl">{}</text>"##,
                hdr.baseline_y,
                escape_xml(fam),
                escape_xml(&hdr.text)
            ));
        }
    }

    if let Some(pn) = &page.page_number_style {
        if let Some(orn_rect) = pn.ornament_rect {
            svg.push_str(&format!(
                r##"<rect x="{:.2}" y="{:.2}" width="{:.2}" height="{:.2}" rx="3" fill="none" stroke="#8a7c66" stroke-width="0.8" stroke-dasharray="2,2"/>"##,
                orn_rect.x, orn_rect.y, orn_rect.width, orn_rect.height
            ));
        }
    }

    for (x1, y1, x2, y2) in &page.column_rules {
        svg.push_str(&format!(
            r##"<line x1="{x1:.2}" y1="{y1:.2}" x2="{x2:.2}" y2="{y2:.2}" stroke="#bdb5a6" stroke-width="0.6"/>"##
        ));
    }

    for frame in &page.frames {
        svg.push_str(&format!(
            r##"<g data-frame-id="{}" data-flow-id="{}" transform="translate({:.2},{:.2})">"##,
            escape_xml(&frame.frame_id),
            escape_xml(&frame.flow_id),
            frame.rect.x,
            frame.rect.y
        ));
        svg.push_str(&format!(
            r##"<rect x="0" y="0" width="{:.2}" height="{:.2}" fill="none" stroke="#e2ddd2" stroke-width="0.5"/>"##,
            frame.rect.width, frame.rect.height
        ));
        for line in &frame.lines {
            if line.text.is_empty() {
                continue;
            }
            let text = line.text.as_str();
            let fam = line
                .visual_runs
                .first()
                .map(|r| r.font_family.as_str())
                .or_else(|| line.fonts.first().map(|s| s.as_str()))
                .unwrap_or("Frank Ruhl Libre");
            let sz = line
                .visual_runs
                .first()
                .map(|r| r.font_size_pt)
                .unwrap_or_else(|| (line.height / 1.35).max(7.0));
            let wt = line
                .visual_runs
                .first()
                .map(|r| r.font_weight)
                .unwrap_or(400);
            let x = if line.is_rtl {
                (line.x_offset + line.width).min(frame.rect.width)
            } else {
                line.x_offset
            };
            let anchor = if line.is_rtl { "end" } else { "start" };
            let dir = if line.is_rtl { "rtl" } else { "ltr" };
            svg.push_str(&format!(
                r##"<text x="{x:.2}" y="{:.2}" font-family="{}" font-size="{sz:.1}" font-weight="{wt}" fill="#1c1b18" text-anchor="{anchor}" direction="{dir}">{}</text>"##,
                line.baseline_y,
                escape_xml(fam),
                escape_xml(text)
            ));
        }
        svg.push_str("</g>");
    }

    svg.push_str("</svg>");
    svg
}

/// Output of headless pure-Rust PNG page rasterization.
#[derive(Debug, Clone)]
pub struct RenderedPagePng {
    pub bytes: Vec<u8>,
    pub width_px: u32,
    pub height_px: u32,
    pub scale: f32,
}

impl RenderedPagePng {
    pub fn to_base64(&self) -> String {
        base64::engine::general_purpose::STANDARD.encode(&self.bytes)
    }
}

struct RgbCanvas {
    w: usize,
    h: usize,
    pixels: Vec<u8>,
}

impl RgbCanvas {
    fn new(w: usize, h: usize, bg: [u8; 3]) -> Self {
        let mut pixels = vec![0u8; w * h * 3];
        for px in pixels.as_chunks_mut::<3>().0 {
            *px = bg;
        }
        Self { w, h, pixels }
    }

    #[inline]
    fn blend_px(&mut self, x: i32, y: i32, rgb: [u8; 3], alpha: f32) {
        if x < 0 || y < 0 {
            return;
        }
        let (ux, uy) = (x as usize, y as usize);
        if ux >= self.w || uy >= self.h || alpha <= 0.0 {
            return;
        }
        let a = alpha.clamp(0.0, 1.0);
        let inv = 1.0 - a;
        let idx = (uy * self.w + ux) * 3;
        self.pixels[idx] = (self.pixels[idx] as f32 * inv + rgb[0] as f32 * a).round() as u8;
        self.pixels[idx + 1] =
            (self.pixels[idx + 1] as f32 * inv + rgb[1] as f32 * a).round() as u8;
        self.pixels[idx + 2] =
            (self.pixels[idx + 2] as f32 * inv + rgb[2] as f32 * a).round() as u8;
    }

    fn fill_rect(&mut self, x: f32, y: f32, w: f32, h: f32, rgb: [u8; 3], alpha: f32) {
        let x0 = x.floor().max(0.0) as i32;
        let y0 = y.floor().max(0.0) as i32;
        let x1 = (x + w).ceil().min(self.w as f32) as i32;
        let y1 = (y + h).ceil().min(self.h as f32) as i32;
        for py in y0..y1 {
            for px in x0..x1 {
                self.blend_px(px, py, rgb, alpha);
            }
        }
    }

    fn stroke_rect(&mut self, x: f32, y: f32, w: f32, h: f32, thickness: f32, rgb: [u8; 3]) {
        let t = thickness.max(1.0);
        self.fill_rect(x, y, w, t, rgb, 1.0);
        self.fill_rect(x, y + h - t, w, t, rgb, 1.0);
        self.fill_rect(x, y, t, h, rgb, 1.0);
        self.fill_rect(x + w - t, y, t, h, rgb, 1.0);
    }

    fn draw_line(&mut self, x0: f32, y0: f32, x1: f32, y1: f32, thickness: f32, rgb: [u8; 3]) {
        let dx = x1 - x0;
        let dy = y1 - y0;
        let steps = dx.abs().max(dy.abs()).ceil().max(1.0) as i32;
        let half = (thickness * 0.5).max(0.5);
        for i in 0..=steps {
            let t = i as f32 / steps as f32;
            let cx = x0 + dx * t;
            let cy = y0 + dy * t;
            self.fill_rect(cx - half, cy - half, half * 2.0, half * 2.0, rgb, 0.85);
        }
    }

    fn rasterize_edges(&mut self, edges: &[(f32, f32, f32, f32)], rgb: [u8; 3]) {
        if edges.is_empty() {
            return;
        }
        let mut min_y = f32::INFINITY;
        let mut max_y = f32::NEG_INFINITY;
        let mut min_x = f32::INFINITY;
        let mut max_x = f32::NEG_INFINITY;
        for &(x0, y0, x1, y1) in edges {
            min_y = min_y.min(y0.min(y1));
            max_y = max_y.max(y0.max(y1));
            min_x = min_x.min(x0.min(x1));
            max_x = max_x.max(x0.max(x1));
        }
        let py0 = min_y.floor().max(0.0) as i32;
        let py1 = max_y.ceil().min(self.h as f32) as i32;
        let px0 = min_x.floor().max(0.0) as i32;
        let px1 = max_x.ceil().min(self.w as f32) as i32;
        if py0 >= py1 || px0 >= px1 {
            return;
        }
        let width_local = (px1 - px0) as usize;
        const SUB_Y: usize = 4;
        let mut cov = vec![0.0_f32; width_local];
        let mut wind: Vec<(f32, i32)> = Vec::with_capacity(16);

        for py in py0..py1 {
            cov.fill(0.0);
            for sy in 0..SUB_Y {
                let sample_y = py as f32 + (sy as f32 + 0.5) / SUB_Y as f32;
                wind.clear();
                for &(x0, y0, x1, y1) in edges {
                    let (ya, yb, xa, xb, dir) = if y0 <= y1 {
                        (y0, y1, x0, x1, 1)
                    } else {
                        (y1, y0, x1, x0, -1)
                    };
                    if sample_y < ya || sample_y >= yb || (yb - ya) < 1e-6 {
                        continue;
                    }
                    let t = (sample_y - ya) / (yb - ya);
                    let ix = xa + (xb - xa) * t;
                    wind.push((ix, dir));
                }
                if wind.is_empty() {
                    continue;
                }
                wind.sort_by(|a, b| a.0.total_cmp(&b.0));
                let mut winding = 0i32;
                let mut span_start = 0.0_f32;
                for &(ix, dir) in &wind {
                    let prev_w = winding;
                    winding += dir;
                    if prev_w == 0 && winding != 0 {
                        span_start = ix;
                    } else if prev_w != 0 && winding == 0 {
                        let span_end = ix;
                        let s = span_start.max(px0 as f32);
                        let e = span_end.min(px1 as f32);
                        if e > s {
                            let sx0 =
                                (s.floor() as i32 - px0).clamp(0, width_local as i32) as usize;
                            let sx1 = (e.ceil() as i32 - px0).clamp(0, width_local as i32) as usize;
                            for (col, slot) in cov.iter_mut().enumerate().take(sx1).skip(sx0) {
                                let cell_l = (px0 + col as i32) as f32;
                                let cell_r = cell_l + 1.0;
                                let overlap = (e.min(cell_r) - s.max(cell_l)).max(0.0);
                                *slot += overlap / SUB_Y as f32;
                            }
                        }
                    }
                }
            }
            for (col, &c) in cov.iter().enumerate() {
                if c > 0.004 {
                    self.blend_px(px0 + col as i32, py, rgb, c);
                }
            }
        }
    }
}

struct OutlineCollector {
    origin_x: f32,
    origin_y: f32,
    scale_x: f32,
    scale_y: f32,
    cur_x: f32,
    cur_y: f32,
    start_x: f32,
    start_y: f32,
    edges: Vec<(f32, f32, f32, f32)>,
}

impl OutlineCollector {
    fn new(origin_x: f32, origin_y: f32, scale_x: f32, scale_y: f32) -> Self {
        Self {
            origin_x,
            origin_y,
            scale_x,
            scale_y,
            cur_x: 0.0,
            cur_y: 0.0,
            start_x: 0.0,
            start_y: 0.0,
            edges: Vec::with_capacity(32),
        }
    }

    #[inline]
    fn tx(&self, x: f32, y: f32) -> (f32, f32) {
        (
            self.origin_x + x * self.scale_x,
            self.origin_y - y * self.scale_y,
        )
    }
}

impl ttf_parser::OutlineBuilder for OutlineCollector {
    fn move_to(&mut self, x: f32, y: f32) {
        let p = self.tx(x, y);
        self.cur_x = p.0;
        self.cur_y = p.1;
        self.start_x = p.0;
        self.start_y = p.1;
    }

    fn line_to(&mut self, x: f32, y: f32) {
        let p = self.tx(x, y);
        self.edges.push((self.cur_x, self.cur_y, p.0, p.1));
        self.cur_x = p.0;
        self.cur_y = p.1;
    }

    fn quad_to(&mut self, x1: f32, y1: f32, x: f32, y: f32) {
        let (p0x, p0y) = (self.cur_x, self.cur_y);
        let (p1x, p1y) = self.tx(x1, y1);
        let (p2x, p2y) = self.tx(x, y);
        const STEPS: usize = 6;
        let mut prev = (p0x, p0y);
        for i in 1..=STEPS {
            let t = i as f32 / STEPS as f32;
            let inv = 1.0 - t;
            let nx = inv * inv * p0x + 2.0 * inv * t * p1x + t * t * p2x;
            let ny = inv * inv * p0y + 2.0 * inv * t * p1y + t * t * p2y;
            self.edges.push((prev.0, prev.1, nx, ny));
            prev = (nx, ny);
        }
        self.cur_x = p2x;
        self.cur_y = p2y;
    }

    fn curve_to(&mut self, x1: f32, y1: f32, x2: f32, y2: f32, x: f32, y: f32) {
        let (p0x, p0y) = (self.cur_x, self.cur_y);
        let (p1x, p1y) = self.tx(x1, y1);
        let (p2x, p2y) = self.tx(x2, y2);
        let (p3x, p3y) = self.tx(x, y);
        const STEPS: usize = 8;
        let mut prev = (p0x, p0y);
        for i in 1..=STEPS {
            let t = i as f32 / STEPS as f32;
            let inv = 1.0 - t;
            let nx = inv * inv * inv * p0x
                + 3.0 * inv * inv * t * p1x
                + 3.0 * inv * t * t * p2x
                + t * t * t * p3x;
            let ny = inv * inv * inv * p0y
                + 3.0 * inv * inv * t * p1y
                + 3.0 * inv * t * t * p2y
                + t * t * t * p3y;
            self.edges.push((prev.0, prev.1, nx, ny));
            prev = (nx, ny);
        }
        self.cur_x = p3x;
        self.cur_y = p3y;
    }

    fn close(&mut self) {
        if (self.cur_x - self.start_x).abs() > 1e-4 || (self.cur_y - self.start_y).abs() > 1e-4 {
            self.edges
                .push((self.cur_x, self.cur_y, self.start_x, self.start_y));
            self.cur_x = self.start_x;
            self.cur_y = self.start_y;
        }
    }
}

fn color_to_rgb_u8(color: Option<&Color>) -> [u8; 3] {
    let hex = color.map(|c| c.to_css_rgb());
    if let Some(h) = hex {
        if let Some(stripped) = h.strip_prefix('#') {
            if stripped.len() == 6 {
                let r = u8::from_str_radix(&stripped[0..2], 16).unwrap_or(28);
                let g = u8::from_str_radix(&stripped[2..4], 16).unwrap_or(27);
                let b = u8::from_str_radix(&stripped[4..6], 16).unwrap_or(24);
                return [r, g, b];
            }
        }
    }
    [28, 27, 24]
}

struct ShapedRun<'a> {
    font_family: &'a str,
    text: &'a str,
    size_pt: f32,
    center_x_pt: f32,
    baseline_y_pt: f32,
    rgb: [u8; 3],
}

fn draw_shaped_text_run(
    canvas: &mut RgbCanvas,
    font_manager: &FontManager,
    scale: f32,
    run: ShapedRun<'_>,
) {
    if run.text.trim().is_empty() {
        return;
    }
    let Some(font_data) = font_manager
        .get_font(run.font_family)
        .or_else(|| font_manager.get_font("Frank Ruhl Libre"))
    else {
        return;
    };
    let Ok(face) = ttf_parser::Face::parse(&font_data.raw_bytes, font_data.face_index) else {
        return;
    };
    let upem = face.units_per_em() as f32;
    if upem <= 0.0 {
        return;
    }
    let shaped = font_manager.shape_text(run.text, &font_data.family_name, run.size_pt, true);
    let mut pen_x_pt = run.center_x_pt - shaped.total_width_pt * 0.5;
    let glyph_scale = (run.size_pt / upem) * scale;

    for g in shaped.glyphs {
        let mut collector = OutlineCollector::new(
            (pen_x_pt + g.x_offset) * scale,
            (run.baseline_y_pt - g.y_offset) * scale,
            glyph_scale,
            glyph_scale,
        );
        if face
            .outline_glyph(ttf_parser::GlyphId(g.glyph_id as u16), &mut collector)
            .is_some()
        {
            canvas.rasterize_edges(&collector.edges, run.rgb);
        }
        pen_x_pt += g.x_advance;
    }
}

fn draw_line_box(
    canvas: &mut RgbCanvas,
    line: &LineBox,
    origin_x_pt: f32,
    origin_y_pt: f32,
    scale: f32,
    font_manager: &FontManager,
    font_cache: &mut HashMap<String, Option<Arc<FontData>>>,
) {
    // Engine glyph coordinates (g.x) are already frame-relative; do not double-add line.x_offset.
    let base_x_pt = origin_x_pt;
    let base_y_pt = origin_y_pt + line.baseline_y;

    for g in &line.glyphs {
        let fam_opt = line.font_of(g);
        let fam_key = fam_opt.unwrap_or("Frank Ruhl Libre");
        let font_data = font_cache
            .entry(fam_key.to_string())
            .or_insert_with(|| {
                font_manager
                    .get_font(fam_key)
                    .or_else(|| font_manager.get_font("Frank Ruhl Libre"))
            })
            .clone();
        let Some(fd) = font_data else {
            continue;
        };
        let Ok(face) = ttf_parser::Face::parse(&fd.raw_bytes, fd.face_index) else {
            continue;
        };
        let upem = face.units_per_em() as f32;
        if upem <= 0.0 {
            continue;
        }
        let gid = match u16::try_from(g.glyph_id) {
            Ok(id) => ttf_parser::GlyphId(id),
            Err(_) => continue,
        };
        let resolved_gid = if fam_opt.is_some() {
            gid
        } else if let Some(ch) = g.character {
            face.glyph_index(ch).unwrap_or(gid)
        } else {
            gid
        };
        let sz_pt = if g.height > 1.0 {
            g.height
        } else {
            (line.height / 1.35).max(7.0)
        };
        let stretch = if g.stretch > 0.0 && g.stretch.is_finite() {
            1.0 + g.stretch
        } else {
            1.0
        };
        let sy = (sz_pt / upem) * scale;
        let sx = sy * stretch;
        let rgb = color_to_rgb_u8(line.color_of(g));
        let gx_px = (base_x_pt + g.x) * scale;
        let gy_px = (base_y_pt - g.y) * scale;

        let mut collector = OutlineCollector::new(gx_px, gy_px, sx, sy);
        if face.outline_glyph(resolved_gid, &mut collector).is_some() {
            canvas.rasterize_edges(&collector.edges, rgb);
            if g.fake_bold {
                let mut bold_collector = OutlineCollector::new(gx_px + 0.35 * scale, gy_px, sx, sy);
                if face
                    .outline_glyph(resolved_gid, &mut bold_collector)
                    .is_some()
                {
                    canvas.rasterize_edges(&bold_collector.edges, rgb);
                }
            }
        }
        if g.underline && g.width > 0.0 {
            let uy = (base_y_pt + sz_pt * 0.14) * scale;
            canvas.fill_rect(
                gx_px,
                uy,
                g.width * scale,
                (sz_pt * 0.055 * scale).max(1.0),
                rgb,
                1.0,
            );
        }
    }

    if let Some(ref row) = line.table_row {
        let rx_pt = origin_x_pt + row.rect.x;
        let ry_pt = origin_y_pt + line.baseline_y - line.height * 0.8 + row.rect.y;
        canvas.stroke_rect(
            rx_pt * scale,
            ry_pt * scale,
            row.rect.width * scale,
            row.rect.height * scale,
            0.6 * scale,
            [180, 173, 160],
        );
        for cell in &row.cells {
            let cx_pt = rx_pt + cell.rect.x;
            let cy_pt = ry_pt + cell.rect.y;
            canvas.stroke_rect(
                cx_pt * scale,
                cy_pt * scale,
                cell.rect.width * scale,
                cell.rect.height * scale,
                0.4 * scale,
                [210, 204, 192],
            );
            for cell_line in &cell.lines {
                draw_line_box(
                    canvas,
                    cell_line,
                    cx_pt,
                    cy_pt,
                    scale,
                    font_manager,
                    font_cache,
                );
            }
        }
    }
}

/// Rasterizes a `PageLayoutBox` directly into an RGB PNG image using the exact
/// `FontManager` glyph outlines (pure Rust, zero external browser/binary dependencies).
pub fn render_page_png_preview(
    page: &PageLayoutBox,
    font_manager: &FontManager,
    requested_scale: Option<f32>,
) -> Result<RenderedPagePng, String> {
    let page_w_pt = page.dimensions.width.max(100.0);
    let page_h_pt = page.dimensions.height.max(100.0);
    let mut scale = requested_scale.unwrap_or(1.5).clamp(0.5, 3.0);
    let max_dim = 4096.0_f32;
    if page_w_pt * scale > max_dim || page_h_pt * scale > max_dim {
        scale = (max_dim / page_w_pt).min(max_dim / page_h_pt);
    }
    let width_px = (page_w_pt * scale).ceil().max(1.0) as usize;
    let height_px = (page_h_pt * scale).ceil().max(1.0) as usize;

    let mut canvas = RgbCanvas::new(width_px, height_px, [255, 255, 255]);
    canvas.stroke_rect(
        0.0,
        0.0,
        width_px as f32,
        height_px as f32,
        1.0,
        [212, 207, 195],
    );

    // Column separator rules
    for &(x1, y1, x2, y2) in &page.column_rules {
        canvas.draw_line(
            x1 * scale,
            y1 * scale,
            x2 * scale,
            y2 * scale,
            (0.6 * scale).max(1.0),
            [189, 181, 166],
        );
    }

    // Running header
    if let Some(ref hdr) = page.running_header {
        if !hdr.suppressed && !hdr.text.trim().is_empty() {
            let cx = (hdr.left_x + hdr.right_x) * 0.5;
            let sz = hdr.font_size_pt.max(8.0);
            let fam = if hdr.font_family.is_empty() {
                "Frank Ruhl Libre"
            } else {
                hdr.font_family.as_str()
            };
            draw_shaped_text_run(
                &mut canvas,
                font_manager,
                scale,
                ShapedRun {
                    font_family: fam,
                    text: &hdr.text,
                    size_pt: sz,
                    center_x_pt: cx,
                    baseline_y_pt: hdr.baseline_y,
                    rgb: [51, 51, 51],
                },
            );
        }
    }

    // Page number and ornament frame
    if let Some(ref pn) = page.page_number_style {
        if let Some(orn_rect) = pn.ornament_rect {
            canvas.stroke_rect(
                orn_rect.x * scale,
                orn_rect.y * scale,
                orn_rect.width * scale,
                orn_rect.height * scale,
                (0.9 * scale).max(1.0),
                [138, 124, 102],
            );
            if !page.page_number_gematria.is_empty() {
                let fam = if pn.font_family.is_empty() {
                    "Frank Ruhl Libre"
                } else {
                    pn.font_family.as_str()
                };
                draw_shaped_text_run(
                    &mut canvas,
                    font_manager,
                    scale,
                    ShapedRun {
                        font_family: fam,
                        text: &page.page_number_gematria,
                        size_pt: pn.font_size_pt.max(8.0),
                        center_x_pt: orn_rect.x + orn_rect.width * 0.5,
                        baseline_y_pt: orn_rect.y + orn_rect.height * 0.72,
                        rgb: color_to_rgb_u8(pn.color.as_ref()),
                    },
                );
            }
        } else if !page.page_number_gematria.is_empty() {
            let fam = if pn.font_family.is_empty() {
                "Frank Ruhl Libre"
            } else {
                pn.font_family.as_str()
            };
            let cx = page_w_pt * 0.5;
            let by = if pn.placement.starts_with("top") {
                24.0
            } else {
                page_h_pt - 18.0
            };
            draw_shaped_text_run(
                &mut canvas,
                font_manager,
                scale,
                ShapedRun {
                    font_family: fam,
                    text: &page.page_number_gematria,
                    size_pt: pn.font_size_pt.max(8.0),
                    center_x_pt: cx,
                    baseline_y_pt: by,
                    rgb: color_to_rgb_u8(pn.color.as_ref()),
                },
            );
        }
    }

    // Frames & shaped glyph lines
    let mut font_cache: HashMap<String, Option<Arc<FontData>>> = HashMap::new();
    for frame in &page.frames {
        canvas.stroke_rect(
            frame.rect.x * scale,
            frame.rect.y * scale,
            frame.rect.width * scale,
            frame.rect.height * scale,
            0.5,
            [226, 221, 210],
        );
        for line in &frame.lines {
            draw_line_box(
                &mut canvas,
                line,
                frame.rect.x,
                frame.rect.y,
                scale,
                font_manager,
                &mut font_cache,
            );
        }
    }

    let mut png_bytes = Vec::with_capacity(width_px * height_px / 4);
    {
        let mut encoder = png::Encoder::new(&mut png_bytes, width_px as u32, height_px as u32);
        encoder.set_color(png::ColorType::Rgb);
        encoder.set_depth(png::BitDepth::Eight);
        let mut writer = encoder
            .write_header()
            .map_err(|e| format!("PNG header encoding failed: {e}"))?;
        writer
            .write_image_data(&canvas.pixels)
            .map_err(|e| format!("PNG pixel encoding failed: {e}"))?;
    }

    Ok(RenderedPagePng {
        bytes: png_bytes,
        width_px: width_px as u32,
        height_px: height_px as u32,
        scale,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::create_sample_hebrew_document;
    use tok_typeset::engine::{TypesettingEngine, TypesettingEngineConfig};

    #[test]
    fn renders_valid_non_blank_png_preview_from_typeset_page() {
        let model = create_sample_hebrew_document(1);
        let engine =
            TypesettingEngine::new(TypesettingEngineConfig::from_document_root(model.root()));
        let pages = engine.typeset_document(model.root());
        assert!(!pages.is_empty());

        let png = render_page_png_preview(&pages[0], &engine.font_manager, Some(1.0)).unwrap();
        assert!(png
            .bytes
            .starts_with(&[0x89, b'P', b'N', b'G', 0x0D, 0x0A, 0x1A, 0x0A]));
        assert!(png.width_px >= 100 && png.height_px >= 100);
        assert!(png.bytes.len() > 200);
        let b64 = png.to_base64();
        assert!(!b64.is_empty());

        // Verify the rendered image is valid and contains non-white inked pixels.
        let decoder = png::Decoder::new(std::io::Cursor::new(&png.bytes));
        let mut reader = decoder.read_info().unwrap();
        let mut buf = vec![0; reader.output_buffer_size().unwrap()];
        let info = reader.next_frame(&mut buf).unwrap();
        assert_eq!(info.width, png.width_px);
        assert_eq!(info.height, png.height_px);
        let inked = buf[..info.buffer_size()]
            .as_chunks::<3>()
            .0
            .iter()
            .filter(|px| px[0] < 240 || px[1] < 240 || px[2] < 240)
            .count();
        assert!(
            inked > 50,
            "expected inked pixels on rendered page, got {inked}"
        );
    }
}
