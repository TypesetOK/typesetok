//! Pure-Rust layout diagnostics and headless SVG page preview renderer.
//!
//! Shared by both `tok-desktop` (MCP HTTP server) and `tok-cli` (stdio MCP)
//! so AI agents can visually inspect and quantitatively verify rendered pages
//! without depending on an active WebView.

use serde_json::{json, Value};
use std::collections::BTreeSet;
use tok_core::model::DocumentRoot;
use tok_typeset::font::FontManager;
use tok_typeset::geometry::PageLayoutBox;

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
                if frame.rect.width > 0.0 && (line.x_offset < -2.0 || line.x_offset + line.width > frame.rect.width + 2.0) {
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
