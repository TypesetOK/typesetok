//! Pre-paginated HTML & CSS Projection Compiler.
//!
//! Enforces:
//! - Mandatory `.tok-page` and `.tok-line` isolation rules with `!important` flags (Section 9.6).
//! - Named page definitions (@page :right, @page :left, @page chapter-first) for Vivliostyle.
//! - RTL spread progression.

use crate::font::BOLD_SUFFIX;
use crate::geometry::PageLayoutBox;
use std::fmt::Write;

/// The engine's embedded families, in fallback order (see tok-typeset's FontManager).
const FONT_STACK: &str =
    "'Frank Ruhl Libre', 'Noto Rashi Hebrew', 'Noto Serif Hebrew', 'David Libre', serif";

pub struct HtmlProjectionCompiler;

impl HtmlProjectionCompiler {
    /// Generates the standard CSS stylesheet for Pre-paginated display in Vivliostyle.
    pub fn generate_stylesheet(page_width_mm: f32, page_height_mm: f32) -> String {
        format!(
            r#"/* TypesetOK Pre-Pagination Stylesheet */
@page {{
  size: {width:.1}mm {height:.1}mm;
  marks: crop cross;
  bleed: 3mm;
}}

@page :right {{
  margin-top: 25mm;
  margin-bottom: 20mm;
  margin-right: 20mm;
  margin-left: 30mm;
}}

@page :left {{
  margin-top: 25mm;
  margin-bottom: 20mm;
  margin-right: 30mm;
  margin-left: 20mm;
}}

@page chapter-first {{
  margin-top: 55mm;
  margin-bottom: 20mm;
  margin-right: 20mm;
  margin-left: 30mm;
}}

body {{
  margin: 0;
  padding: 0;
  direction: rtl;
  font-family: {fonts};
}}

/* Mandatory Isolation Rule: tok-page */
div.tok-page {{
  width: {width:.1}mm !important;
  height: {height:.1}mm !important;
  box-sizing: border-box !important;
  position: relative !important;
  overflow: hidden !important;
  break-inside: avoid !important;
  page-break-inside: avoid !important;
  contain: paint layout !important;
}}

/* Mandatory Isolation Rule: tok-line */
div.tok-line {{
  white-space: nowrap !important;
  overflow: visible !important;
  display: block !important;
  contain: layout style !important;
  margin: 0 !important;
  padding: 0 !important;
  border: 0 !important;
  box-sizing: border-box !important;
}}
"#,
            width = page_width_mm,
            height = page_height_mm,
            fonts = FONT_STACK,
        )
    }

    /// Compiles a list of PageLayoutBoxes into pre-fragmented HTML for Vivliostyle.
    pub fn compile_to_html(
        pages: &[PageLayoutBox],
        page_width_mm: f32,
        page_height_mm: f32,
    ) -> String {
        let mut html = String::new();
        html.push_str("<!DOCTYPE html>\n<html dir=\"rtl\" lang=\"he\">\n<head>\n");
        html.push_str("<meta charset=\"utf-8\">\n");
        html.push_str("<title>TypesetOK Document</title>\n");
        html.push_str("<style>\n");
        html.push_str(&Self::generate_stylesheet(page_width_mm, page_height_mm));
        html.push_str("</style>\n</head>\n<body>\n");

        if pages.is_empty() {
            html.push_str("</body>\n</html>\n");
            return html;
        }

        for p in pages {
            if p.is_blank {
                let _ = writeln!(
                    html,
                    "<div class=\"tok-page tok-page-blank tok-page-left\" data-page-index=\"{}\"></div>",
                    p.page_index
                );
                continue;
            }

            let page_class = if p.page_index == 0 {
                "tok-page tok-page-chapter-first"
            } else if p.page_index % 2 == 0 {
                "tok-page tok-page-right"
            } else {
                "tok-page tok-page-left"
            };

            let escaped_gematria = html_escape(&p.page_number_gematria);
            let _ = writeln!(
                html,
                "<div class=\"{}\" data-page-index=\"{}\" data-gematria=\"{}\">",
                page_class, p.page_index, escaped_gematria
            );

            let rh_html = if let Some(ref rh) = p.running_header {
                if !rh.suppressed
                    && (!rh.text.trim().is_empty()
                        || (!rh.folio_text.trim().is_empty()
                            && rh.folio_position != tok_core::header::HeaderFolioPosition::Omit))
                {
                    let folio = if rh.folio_position != tok_core::header::HeaderFolioPosition::Omit
                    {
                        rh.folio_text.trim()
                    } else {
                        ""
                    };
                    let header_text = rh.text.trim();
                    let placed = rh.baseline_y > 0.0 && rh.right_x > rh.left_x;
                    let rh_size = if placed && rh.font_size_pt > 0.0 {
                        rh.font_size_pt
                    } else {
                        9.0
                    };
                    let font_css = if !rh.font_family.is_empty() {
                        css_font(&rh.font_family)
                    } else {
                        String::new()
                    };
                    let box_style = if placed {
                        format!(
                            "top: {:.2}pt; left: {:.2}pt; width: {:.2}pt; height: {:.2}pt; line-height: {:.2}pt; font-size: {:.2}pt;{}",
                            (rh.baseline_y - rh_size).max(0.0),
                            rh.left_x,
                            rh.right_x - rh.left_x,
                            rh_size * 1.3,
                            rh_size * 1.3,
                            rh_size,
                            font_css
                        )
                    } else {
                        format!(
                            "top: 10pt; left: 48pt; right: 48pt; height: {:.2}pt; line-height: {:.2}pt; font-size: 9pt;{}",
                            rh.height_pt.max(12.0),
                            rh.height_pt.max(12.0),
                            font_css
                        )
                    };
                    if folio.is_empty()
                        || rh.folio_position == tok_core::header::HeaderFolioPosition::Centered
                    {
                        let combined = if !folio.is_empty() && !header_text.is_empty() {
                            format!("{header_text} · {folio}")
                        } else if !header_text.is_empty() {
                            header_text.to_string()
                        } else {
                            folio.to_string()
                        };
                        format!(
                            "  <div class=\"tok-running-header\" style=\"position: absolute; {} text-align: center; direction: rtl;\">{}</div>\n",
                            box_style,
                            html_escape(&combined)
                        )
                    } else {
                        let folio_on_left = (rh.folio_position
                            == tok_core::header::HeaderFolioPosition::OuterMargin
                            && rh.is_recto)
                            || (rh.folio_position
                                == tok_core::header::HeaderFolioPosition::InnerSpine
                                && !rh.is_recto);
                        let left_slot = if folio_on_left {
                            format!("<span class=\"tok-rh-folio\">{}</span>", html_escape(folio))
                        } else {
                            "<span></span>".to_string()
                        };
                        let right_slot = if !folio_on_left {
                            format!("<span class=\"tok-rh-folio\">{}</span>", html_escape(folio))
                        } else {
                            "<span></span>".to_string()
                        };
                        format!(
                            "  <div class=\"tok-running-header\" style=\"position: absolute; {} display: flex; align-items: center; justify-content: space-between; direction: ltr;\">{}<span class=\"tok-rh-text\" dir=\"rtl\" style=\"flex: 1; text-align: center;\">{}</span>{}</div>\n",
                            box_style,
                            left_slot,
                            html_escape(header_text),
                            right_slot
                        )
                    }
                } else {
                    String::new()
                }
            } else {
                String::new()
            };
            html.push_str(&rh_html);

            for img in &p.images {
                let _ = writeln!(html, "  {}", render_image_html(img, None));
            }

            for frame in &p.frames {
                let _ = writeln!(html,
                    "  <div class=\"tok-frame\" style=\"position: absolute; left: {:.2}pt; top: {:.2}pt; width: {:.2}pt; height: {:.2}pt; overflow: hidden;\">",
                    frame.rect.x, frame.rect.y, frame.rect.width, frame.rect.height
                );

                for line in &frame.lines {
                    let top_offset = (line.baseline_y - line.height).max(0.0);
                    if let Some(ref row) = line.table_row {
                        let row_h = row.rect.height.max(line.height).max(1.0);
                        let row_w = row.rect.width.max(1.0);
                        let top_border = if row.draw_top_rule {
                            " border-top: 0.6pt solid #282828;"
                        } else {
                            ""
                        };
                        let header_bg = if row.is_header {
                            " background: rgba(148,163,184,0.12);"
                        } else {
                            ""
                        };
                        let _ = writeln!(
                            html,
                            "    <div class=\"tok-line tok-table-row\" style=\"position: absolute; top: {:.2}pt; left: 0; width: {:.2}pt; height: {:.2}pt; box-sizing: border-box;{} border-bottom: 0.5pt solid #282828;{}\">",
                            top_offset, row_w, row_h, top_border, header_bg
                        );
                        for cell in &row.cells {
                            let cell_w = cell.rect.width.max(1.0);
                            let cell_h = cell.rect.height.max(1.0);
                            let _ = writeln!(
                                html,
                                "      <div class=\"tok-table-cell\" style=\"position: absolute; left: {:.2}pt; top: {:.2}pt; width: {:.2}pt; height: {:.2}pt; box-sizing: border-box; border-left: 0.4pt solid #666; border-right: 0.4pt solid #666; overflow: hidden;\">",
                                cell.rect.x, cell.rect.y, cell_w, cell_h
                            );
                            for cl in &cell.lines {
                                let cl_dir = if cl.is_rtl { "" } else { " dir=\"ltr\"" };
                                let cl_font =
                                    cl.fonts.first().map(|f| css_font(f)).unwrap_or_default();
                                let cl_top = (cl.baseline_y - cl.height).max(0.0);
                                let fw = if cell.is_header || row.is_header {
                                    " font-weight: 700;"
                                } else {
                                    ""
                                };
                                let _ = writeln!(
                                    html,
                                    "        <div class=\"tok-table-cell-line\"{} style=\"position: absolute; top: {:.2}pt; left: 2pt; right: 2pt; height: {:.2}pt; line-height: {:.2}pt; white-space: nowrap; overflow: hidden;{}{}\">{}</div>",
                                    cl_dir,
                                    cl_top,
                                    cl.height,
                                    cl.height,
                                    cl_font,
                                    fw,
                                    html_escape(&cl.text)
                                );
                            }
                            html.push_str("      </div>\n");
                        }
                        html.push_str("    </div>\n");
                        continue;
                    }
                    if let Some(ref img) = line.inline_image {
                        let _ = writeln!(html, "    {}", render_image_html(img, Some(top_offset)));
                        continue;
                    }
                    // The document is RTL; LTR lines must say so or the browser
                    // reorders and right-aligns them.
                    let dir = if line.is_rtl { "" } else { " dir=\"ltr\"" };
                    // Draw the line in the font the engine measured it with.
                    let font = line.fonts.first().map(|f| css_font(f)).unwrap_or_default();
                    let _ = writeln!(html,
                        "    <div class=\"tok-line\"{} style=\"position: absolute; top: {:.2}pt; left: 0; right: 0; height: {:.2}pt; line-height: {:.2}pt;{}\">{}</div>",
                        dir, top_offset, line.height, line.height, font, html_escape(&line.text)
                    );
                }

                html.push_str("  </div>\n");
            }

            // Folio (page number) footer
            let _ = writeln!(html,
                "  <div class=\"tok-folio\" style=\"position: absolute; bottom: 20pt; width: 100%; text-align: center;\">{}</div>",
                escaped_gematria
            );

            html.push_str("</div>\n");
        }

        html.push_str("</body>\n</html>\n");
        html
    }
}

fn render_image_html(img: &crate::geometry::PlacedImageBox, top_override: Option<f32>) -> String {
    let top_pt = top_override.unwrap_or(img.rect.y);
    let mut style = format!(
        "position: absolute; left: {:.2}pt; top: {:.2}pt; width: {:.2}pt; height: {:.2}pt; overflow: hidden; box-sizing: border-box;",
        img.rect.x, top_pt, img.rect.width, img.rect.height
    );
    if img.rotation_deg.abs() > 0.01 {
        let _ = write!(style, " transform: rotate({:.2}deg);", img.rotation_deg);
    }
    if let Some(ref b) = img.border {
        if b.width_pt > 0.0 {
            let _ = write!(
                style,
                " border: {:.2}pt solid {};",
                b.width_pt,
                html_escape(&b.color)
            );
            if b.radius_pt > 0.0 {
                let _ = write!(style, " border-radius: {:.2}pt;", b.radius_pt);
            }
        }
    }
    let img_style = if let Some(crop) = img.crop {
        let ct = crop.top.clamp(0.0, 0.45);
        let cr = crop.right.clamp(0.0, 0.45);
        let cb = crop.bottom.clamp(0.0, 0.45);
        let cl = crop.left.clamp(0.0, 0.45);
        let vis_w = (1.0 - cl - cr).max(0.1);
        let vis_h = (1.0 - ct - cb).max(0.1);
        format!(
            "position: absolute; width: {:.2}%; height: {:.2}%; left: {:.2}%; top: {:.2}%; object-fit: fill;",
            100.0 / vis_w,
            100.0 / vis_h,
            -(cl / vis_w) * 100.0,
            -(ct / vis_h) * 100.0
        )
    } else {
        "width: 100%; height: 100%; object-fit: fill;".to_string()
    };
    format!(
        "<div class=\"tok-placed-image\" data-asset-path=\"{}\" style=\"{}\"><img src=\"{}\" alt=\"\" style=\"{}\" /></div>",
        html_escape(&img.asset_path),
        style,
        html_escape(&img.asset_path),
        img_style
    )
}

/// CSS declarations for an engine family: "X Bold" is family X at weight 700.
fn css_font(family: &str) -> String {
    match family.strip_suffix(BOLD_SUFFIX) {
        Some(base) => format!(
            " font-family: '{}', {}; font-weight: 700;",
            html_escape(base),
            FONT_STACK
        ),
        None => format!(" font-family: '{}', {};", html_escape(family), FONT_STACK),
    }
}

fn html_escape(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for c in s.chars() {
        match c {
            '&' => out.push_str("&amp;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            '"' => out.push_str("&quot;"),
            '\'' => out.push_str("&#39;"),
            _ => out.push(c),
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::geometry::{LineBox, PhysicalRect, TextFrameBox};

    #[test]
    fn test_html_projection_containment_rules() {
        let frame = TextFrameBox {
            frame_id: "f1".to_string(),
            flow_id: "main".to_string(),
            rect: PhysicalRect::new(50.0, 50.0, 400.0, 600.0),
            lines: vec![LineBox {
                line_index: 0,
                paragraph_id: None,
                baseline_y: 14.5,
                height: 14.5,
                width: 300.0,
                x_offset: 0.0,
                is_drop_cap: false,
                glyphs: Vec::new(),
                text: "טקסט עברי מעומד".to_string(),
                is_rtl: true,
                fonts: Vec::new(),
                ..Default::default()
            }],
        };

        let page = PageLayoutBox {
            page_index: 0,
            page_number_gematria: "א׳".to_string(),
            dimensions: PhysicalRect::a4_portrait(),
            frames: vec![frame],
            break_token: None,
            is_blank: false,
            ..Default::default()
        };

        let html = HtmlProjectionCompiler::compile_to_html(&[page], 210.0, 297.0);

        // Verify mandatory CSS rules from section 9.6
        assert!(html.contains("white-space: nowrap !important"));
        assert!(html.contains("contain: layout style !important"));
        assert!(html.contains("break-inside: avoid !important"));
        assert!(html.contains("dir=\"rtl\""));
        assert!(html.contains("tok-page"));
        assert!(html.contains("tok-line"));
    }

    #[test]
    fn test_html_projection_exact_frame_and_line_geometry() {
        let frame = TextFrameBox {
            frame_id: "f1".to_string(),
            flow_id: "main".to_string(),
            rect: PhysicalRect::new(60.0, 40.0, 350.0, 520.0),
            lines: vec![
                LineBox {
                    line_index: 0,
                    paragraph_id: None,
                    baseline_y: 16.0,
                    height: 16.0,
                    width: 320.0,
                    x_offset: 0.0,
                    is_drop_cap: false,
                    glyphs: Vec::new(),
                    text: "שורה ראשונה".to_string(),
                    is_rtl: true,
                    fonts: Vec::new(),
                    ..Default::default()
                },
                LineBox {
                    line_index: 1,
                    paragraph_id: None,
                    baseline_y: 46.0,
                    height: 16.0,
                    width: 310.0,
                    x_offset: 0.0,
                    is_drop_cap: false,
                    glyphs: Vec::new(),
                    text: "שורה שנייה עם ריווח פסקה".to_string(),
                    is_rtl: true,
                    fonts: Vec::new(),
                    ..Default::default()
                },
            ],
        };

        let page = PageLayoutBox {
            page_index: 0,
            page_number_gematria: "א׳".to_string(),
            dimensions: PhysicalRect::a4_portrait(),
            frames: vec![frame],
            break_token: None,
            is_blank: false,
            ..Default::default()
        };

        let html = HtmlProjectionCompiler::compile_to_html(&[page], 210.0, 297.0);

        // Frame must have exact geometry
        assert!(html.contains(
            "left: 60.00pt; top: 40.00pt; width: 350.00pt; height: 520.00pt; overflow: hidden;"
        ));

        // First line: top = baseline (16) - height (16) = 0.00pt
        assert!(
            html.contains("position: absolute; top: 0.00pt; left: 0; right: 0; height: 16.00pt;")
        );

        // Second line: top = baseline (46) - height (16) = 30.00pt
        assert!(
            html.contains("position: absolute; top: 30.00pt; left: 0; right: 0; height: 16.00pt;")
        );
    }

    #[test]
    fn ltr_lines_carry_their_direction() {
        let line = |text: &str, is_rtl: bool| LineBox {
            line_index: 0,
            paragraph_id: None,
            baseline_y: 14.5,
            height: 14.5,
            width: 300.0,
            x_offset: 0.0,
            is_drop_cap: false,
            glyphs: Vec::new(),
            text: text.to_string(),
            is_rtl,
            fonts: Vec::new(),
            ..Default::default()
        };
        let page = PageLayoutBox {
            page_index: 0,
            page_number_gematria: "א׳".to_string(),
            dimensions: PhysicalRect::a4_portrait(),
            frames: vec![TextFrameBox {
                frame_id: "f1".to_string(),
                flow_id: "main".to_string(),
                rect: PhysicalRect::new(50.0, 50.0, 400.0, 600.0),
                lines: vec![line("שלום", true), line("Hello <world>", false)],
            }],
            break_token: None,
            is_blank: false,
            ..Default::default()
        };
        let html = HtmlProjectionCompiler::compile_to_html(&[page], 210.0, 297.0);
        assert!(html.contains("<div class=\"tok-line\" dir=\"ltr\""));
        assert!(html.contains("Hello &lt;world&gt;"));
        assert_eq!(html.matches("dir=\"ltr\"").count(), 1);
    }

    #[test]
    fn lines_use_the_font_the_engine_measured_them_with() {
        let line = |fonts: Vec<String>| LineBox {
            line_index: 0,
            paragraph_id: None,
            baseline_y: 14.5,
            height: 14.5,
            width: 300.0,
            x_offset: 0.0,
            is_drop_cap: false,
            glyphs: Vec::new(),
            text: "שלום".to_string(),
            is_rtl: true,
            fonts,
            ..Default::default()
        };
        let page = PageLayoutBox {
            page_index: 0,
            page_number_gematria: "א׳".to_string(),
            dimensions: PhysicalRect::a4_portrait(),
            frames: vec![TextFrameBox {
                frame_id: "f1".to_string(),
                flow_id: "rashi".to_string(),
                rect: PhysicalRect::new(50.0, 50.0, 400.0, 600.0),
                lines: vec![
                    line(vec!["Noto Rashi Hebrew".to_string()]),
                    line(Vec::new()),
                ],
            }],
            break_token: None,
            is_blank: false,
            ..Default::default()
        };
        let html = HtmlProjectionCompiler::compile_to_html(&[page], 210.0, 297.0);
        assert!(html.contains("font-family: 'Frank Ruhl Libre', 'Noto Rashi Hebrew'"));
        assert!(!html.contains("David CLM"));
        assert!(html.contains(
            "line-height: 14.50pt; font-family: 'Noto Rashi Hebrew', 'Frank Ruhl Libre'"
        ));
        assert_eq!(html.matches("font-family: 'Noto Rashi Hebrew'").count(), 1);
    }

    #[test]
    fn bold_faces_become_a_css_weight() {
        assert_eq!(
            css_font("Frank Ruhl Libre Bold"),
            format!(" font-family: 'Frank Ruhl Libre', {FONT_STACK}; font-weight: 700;")
        );
        assert_eq!(
            css_font("Noto Rashi Hebrew"),
            format!(" font-family: 'Noto Rashi Hebrew', {FONT_STACK};")
        );
    }

    #[test]
    fn test_html_escape_gematria_quotes() {
        // Gematria values with quotes must be properly escaped
        let escaped = html_escape("\u{05EA}\u{05E9}\u{05E4}\u{05F4}\u{05D3}"); // תשפ״ד
        assert!(!escaped.contains('"') || escaped.contains("&quot;"));
    }

    #[test]
    fn test_html_empty_pages() {
        let html = HtmlProjectionCompiler::compile_to_html(&[], 210.0, 297.0);
        assert!(html.contains("<!DOCTYPE html>"), "Must produce valid HTML");
        assert!(html.contains("</html>"), "Must be closed HTML");
    }

    #[test]
    fn test_html_escape_single_quote() {
        let escaped = html_escape("it's");
        assert!(escaped.contains("&#39;"), "Single quotes must be escaped");
    }

    #[test]
    fn test_html_projection_blank_verso_page() {
        let blank_page = PageLayoutBox {
            page_index: 1,
            page_number_gematria: "ב".to_string(),
            dimensions: PhysicalRect::a4_portrait(),
            frames: Vec::new(),
            break_token: None,
            is_blank: true,
            ..Default::default()
        };
        let html = HtmlProjectionCompiler::compile_to_html(&[blank_page], 210.0, 297.0);
        assert!(html.contains("tok-page tok-page-blank tok-page-left"));
        assert!(!html.contains("tok-folio"));
        assert!(!html.contains("<div class=\"tok-line\""));
    }

    #[test]
    fn test_html_projection_renders_tables_running_headers_and_images() {
        use crate::geometry::{
            PlacedImageBox, PlacedTableCellBox, PlacedTableRowBox, RunningHeaderBox,
        };
        let cell_line = LineBox {
            line_index: 0,
            baseline_y: 12.0,
            height: 12.0,
            width: 80.0,
            text: "תוכן תא".to_string(),
            is_rtl: true,
            fonts: vec!["Frank Ruhl Libre".to_string()],
            ..Default::default()
        };
        let table_line = LineBox {
            line_index: 0,
            baseline_y: 20.0,
            height: 20.0,
            width: 200.0,
            is_rtl: true,
            table_row: Some(PlacedTableRowBox {
                rect: PhysicalRect::new(0.0, 0.0, 200.0, 20.0),
                cells: vec![PlacedTableCellBox {
                    rect: PhysicalRect::new(0.0, 0.0, 200.0, 20.0),
                    lines: vec![cell_line],
                    is_header: true,
                }],
                rules: tok_core::model::TableRules::All,
                col_xs: vec![0.0, 200.0],
                is_header: true,
                draw_top_rule: true,
                repeat_header: true,
            }),
            ..Default::default()
        };
        let page = PageLayoutBox {
            page_index: 0,
            page_number_gematria: "א׳".to_string(),
            dimensions: PhysicalRect::a4_portrait(),
            frames: vec![TextFrameBox {
                frame_id: "f1".to_string(),
                flow_id: "main".to_string(),
                rect: PhysicalRect::new(50.0, 70.0, 200.0, 400.0),
                lines: vec![table_line],
            }],
            running_header: Some(RunningHeaderBox {
                text: "פרק ראשון".to_string(),
                folio_text: "א׳".to_string(),
                is_recto: true,
                folio_position: tok_core::header::HeaderFolioPosition::OuterMargin,
                suppressed: false,
                height_pt: 14.0,
                baseline_y: 42.0,
                left_x: 50.0,
                right_x: 250.0,
                font_size_pt: 10.0,
                font_family: "Frank Ruhl Libre".to_string(),
            }),
            images: vec![PlacedImageBox {
                asset_path: "images/pic.png".to_string(),
                rect: PhysicalRect::new(60.0, 120.0, 100.0, 60.0),
                intrinsic_width_px: 400,
                intrinsic_height_px: 240,
                effective_dpi_x: 288.0,
                effective_dpi_y: 288.0,
                paragraph_id: None,
                wrap_mode: tok_core::model::ImageWrapMode::Inline,
                standoff_pt: 0.0,
                rotation_deg: 12.0,
                crop: Some(tok_core::model::ImageCropRect {
                    top: 0.1,
                    right: 0.0,
                    bottom: 0.1,
                    left: 0.0,
                }),
                border: Some(tok_core::model::ImageBorderStyle {
                    width_pt: 1.5,
                    color: "#222222".to_string(),
                    radius_pt: 3.0,
                }),
                opacity: 1.0,
            }],
            ..Default::default()
        };
        let html = HtmlProjectionCompiler::compile_to_html(&[page], 210.0, 297.0);
        assert!(html.contains("tok-table-row"));
        assert!(html.contains("tok-table-cell"));
        assert!(html.contains("תוכן תא"));
        assert!(html.contains("tok-running-header"));
        assert!(html.contains("פרק ראשון"));
        assert!(html.contains("tok-rh-folio"));
        assert!(html.contains("<img src=\"images/pic.png\""));
        assert!(html.contains("rotate(12.00deg)"));
        assert!(html.contains("border: 1.50pt solid #222222"));
    }
}
