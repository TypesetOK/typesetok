use crate::error::EngineServiceError;
use std::collections::BTreeMap;
use tok_core::model::DocumentRoot;
use tok_pdf::color::IccProfileId;
use tok_pdf::html_projection::HtmlProjectionCompiler;
use tok_pdf::icc::RenderingIntent;
use tok_pdf::pdf_engine::{PdfExportOptions, PdfPrePressEngine, PdfXStandard};
use tok_pdf::preflight::{PreflightEngine, PreflightReport};
use tok_storage::package::{TokManifest, TokPackage};
use tok_typeset::font::FontManager;
use tok_typeset::geometry::PageLayoutBox;

/// Maps a UI/CLI format id (`pdfx1a`, `pdfx4`, `pdf`) to a PDF standard.
/// Unknown ids return `None` so the caller keeps its default.
fn parse_standard(id: &str) -> Option<PdfXStandard> {
    match id.trim().to_ascii_lowercase().as_str() {
        "pdfx1a" | "pdfx1a2001" => Some(PdfXStandard::PdfX1a2001),
        "pdfx4" => Some(PdfXStandard::PdfX4),
        "pdf" => Some(PdfXStandard::Plain),
        _ => None,
    }
}

/// Configuration options for PDF/X prepress export.
#[derive(Debug, Clone)]
pub struct PdfRenderRequest {
    pub standard: PdfXStandard,
    pub color_profile: IccProfileId,
    pub bleed_pt: f32,
    pub draw_crop_marks: bool,
    pub draw_registration_marks: bool,
    /// Pages to export, 1-based and inclusive. `None` exports every page.
    pub page_range: Option<(usize, usize)>,
    /// Optional 2-up booklet / signature imposition with creep compensation.
    pub imposition: Option<tok_pdf::imposition::ImpositionConfig>,
    /// ICC rendering intent for color conversion.
    pub rendering_intent: RenderingIntent,
    /// Optional external ICC profile bytes overriding `color_profile`.
    pub external_icc_profile: Option<Vec<u8>>,
    /// Reorder output PDF for Fast Web View (ISO 32000-1 Annex F linearization).
    pub linearize: bool,
}

impl Default for PdfRenderRequest {
    fn default() -> Self {
        Self {
            standard: PdfXStandard::PdfX1a2001,
            color_profile: IccProfileId::Fogra39,
            bleed_pt: 8.504,
            draw_crop_marks: true,
            draw_registration_marks: false,
            page_range: None,
            imposition: None,
            rendering_intent: RenderingIntent::default(),
            external_icc_profile: None,
            linearize: false,
        }
    }
}

impl PdfRenderRequest {
    /// Limits the export to pages `from..=to` (1-based, inclusive).
    /// Missing or invalid bounds leave the export at every page.
    pub fn with_page_range(mut self, from: Option<usize>, to: Option<usize>) -> Self {
        if let (Some(from), Some(to)) = (from, to) {
            if from >= 1 && to >= from {
                self.page_range = Some((from, to));
            }
        }
        self
    }

    /// Applies booklet imposition, ICC rendering intent, and optional external ICC profile bytes.
    pub fn with_prepress_options(
        mut self,
        imposition_booklet: Option<bool>,
        imposition_rtl: Option<bool>,
        imposition_creep_pt: Option<f32>,
        rendering_intent: Option<&str>,
        external_icc_bytes: Option<Vec<u8>>,
    ) -> Self {
        if imposition_booklet == Some(true) {
            let mut imp = tok_pdf::imposition::ImpositionConfig {
                enabled: true,
                ..Default::default()
            };
            if let Some(rtl) = imposition_rtl {
                imp.rtl_binding = rtl;
            }
            if let Some(creep) = imposition_creep_pt {
                imp.paper_thickness_pt = creep.max(0.0);
            }
            self.imposition = Some(imp);
        }
        if let Some(ri) = rendering_intent {
            self.rendering_intent = match ri.trim().to_ascii_lowercase().as_str() {
                "perceptual" => RenderingIntent::Perceptual,
                "saturation" => RenderingIntent::Saturation,
                "absolute" | "absolute-colorimetric" => RenderingIntent::AbsoluteColorimetric,
                _ => RenderingIntent::RelativeColorimetric,
            };
        }
        if let Some(bytes) = external_icc_bytes {
            if !bytes.is_empty() {
                self.external_icc_profile = Some(bytes);
            }
        }
        self
    }

    /// Parses UI/host export dialog options into a typed [`PdfRenderRequest`].
    pub fn from_ui_options(
        format: Option<&str>,
        color_profile: Option<&str>,
        bleed: Option<bool>,
        crop_marks: Option<bool>,
        registration_marks: Option<bool>,
    ) -> Self {
        let mut req = Self::default();
        if let Some(standard) = format.and_then(parse_standard) {
            req.standard = standard;
        }
        if let Some(profile) = color_profile {
            if !profile.trim().is_empty() {
                req.color_profile = IccProfileId::from_id_str(profile);
            }
        }
        if bleed == Some(false) {
            req.bleed_pt = 0.0;
        }
        if crop_marks == Some(false) {
            req.draw_crop_marks = false;
        }
        if registration_marks == Some(true) {
            req.draw_registration_marks = true;
        }
        req
    }

    /// Enables or disables ISO 32000-1 Annex F Fast Web View linearization.
    pub fn with_linearize(mut self, linearize: bool) -> Self {
        self.linearize = linearize;
        self
    }
}

/// Configuration options for prepress preflight evaluation.
#[derive(Debug, Clone)]
pub struct PreflightRequest {
    pub standard: PdfXStandard,
    pub color_profile: IccProfileId,
    pub bleed_pt: f32,
}

impl Default for PreflightRequest {
    fn default() -> Self {
        Self {
            standard: PdfXStandard::PdfX1a2001,
            color_profile: IccProfileId::Fogra39,
            bleed_pt: 8.504,
        }
    }
}

impl PreflightRequest {
    /// Parses UI/host preflight options into a typed [`PreflightRequest`].
    pub fn from_ui_options(standard: Option<&str>, bleed: Option<bool>) -> Self {
        let mut req = Self::default();
        if let Some(parsed) = standard.and_then(parse_standard) {
            req.standard = parsed;
        }
        if bleed == Some(false) {
            req.bleed_pt = 0.0;
        }
        req
    }

    /// Sets the target ICC export profile for preflight color checks.
    pub fn with_color_profile(mut self, color_profile: IccProfileId) -> Self {
        self.color_profile = color_profile;
        self
    }
}

fn collect_package_media(
    assets_pkg: Option<&TokPackage>,
) -> (BTreeMap<String, Vec<u8>>, BTreeMap<String, String>) {
    let mut image_assets = BTreeMap::new();
    let mut ornament_assets = BTreeMap::new();
    if let Some(pkg) = assets_pkg {
        for (rel, bytes) in pkg.image_assets() {
            image_assets.insert(rel.to_string(), bytes.to_vec());
        }
        for (rel, bytes) in pkg.ornament_assets() {
            if let Ok(svg) = std::str::from_utf8(bytes) {
                ornament_assets.insert(rel.to_string(), svg.to_string());
            }
        }
    }
    (image_assets, ornament_assets)
}

fn populate_inline_data_uri_images(
    doc: &DocumentRoot,
    image_assets: &mut BTreeMap<String, Vec<u8>>,
) {
    use base64::Engine as _;
    for sec in &doc.sections {
        for flow in &sec.flows {
            for para in &flow.paragraphs {
                if let Some(img) = &para.image {
                    let path = img.asset_path.trim();
                    if image_assets.contains_key(path) {
                        continue;
                    }
                    if let Some((header, b64)) = path
                        .strip_prefix("data:")
                        .and_then(|rest| rest.split_once(','))
                    {
                        let hdr = header.trim().to_ascii_lowercase();
                        if hdr.starts_with("image/")
                            && !hdr.starts_with("image/svg")
                            && hdr.ends_with(";base64")
                        {
                            let cleaned: String =
                                b64.chars().filter(|c| !c.is_whitespace()).collect();
                            if let Ok(bytes) =
                                base64::engine::general_purpose::STANDARD.decode(cleaned)
                            {
                                image_assets.insert(path.to_string(), bytes);
                            }
                        }
                    }
                }
            }
        }
    }
}

/// Exports typeset [`PageLayoutBox`] pages into ISO PDF/X bytes.
pub fn render_pdf_bytes(
    doc: &DocumentRoot,
    manifest: &TokManifest,
    pages: &[PageLayoutBox],
    font_manager: &FontManager,
    assets_pkg: Option<&TokPackage>,
    req: &PdfRenderRequest,
) -> Result<Vec<u8>, EngineServiceError> {
    let (mut image_assets, ornament_assets) = collect_package_media(assets_pkg);
    populate_inline_data_uri_images(doc, &mut image_assets);
    let selected: Vec<PageLayoutBox>;
    let pages = match req.page_range {
        Some((from, to)) => {
            selected = pages
                .iter()
                .skip(from - 1)
                .take(to - from + 1)
                .cloned()
                .collect();
            if selected.is_empty() {
                pages
            } else {
                selected.as_slice()
            }
        }
        None => pages,
    };
    let (bookmarks, links) = collect_bookmarks_and_links(doc, pages);
    let options = PdfExportOptions {
        standard: req.standard,
        color_profile: req.color_profile,
        title: doc.metadata.title.clone(),
        author: doc.metadata.author.clone(),
        bleed_pt: req.bleed_pt,
        slug_pt: if req.draw_crop_marks || req.draw_registration_marks {
            28.346
        } else {
            req.bleed_pt
        },
        draw_crop_marks: req.draw_crop_marks,
        draw_registration_marks: req.draw_registration_marks,
        draw_page_numbers: true,
        custom_font_data: None,
        creation_date: Some(manifest.created_at.clone()),
        mod_date: Some(manifest.modified_at.clone()),
        compress_streams: true,
        image_assets,
        ornament_assets,
        imposition: req.imposition.clone(),
        rendering_intent: req.rendering_intent,
        external_icc_profile: req.external_icc_profile.clone(),
        bookmarks,
        links,
        output_condition_identifier: None,
        linearize: req.linearize,
    };

    Ok(PdfPrePressEngine::export_pdf_with_fonts(
        pages,
        &options,
        font_manager,
    )?)
}

fn collect_bookmarks_and_links(
    doc: &DocumentRoot,
    pages: &[PageLayoutBox],
) -> (
    Vec<tok_pdf::pdf_engine::PdfBookmark>,
    Vec<tok_pdf::pdf_engine::PdfLinkAnnotation>,
) {
    use std::collections::{HashMap, HashSet};
    use tok_core::outline::HierarchyLevel;
    use tok_pdf::pdf_engine::{PdfBookmark, PdfLinkAnnotation};

    let mut heading_meta: HashMap<tok_core::id::NodeId, (u8, String)> = HashMap::new();
    let mut para_urls: HashMap<tok_core::id::NodeId, Vec<String>> = HashMap::new();
    let mut para_page_jumps: HashMap<tok_core::id::NodeId, Vec<usize>> = HashMap::new();
    let mut para_xrefs: HashMap<tok_core::id::NodeId, Vec<tok_core::id::NodeId>> = HashMap::new();

    for sec in &doc.sections {
        for flow in &sec.flows {
            for p in &flow.paragraphs {
                let lvl = match p.heading_level {
                    Some(HierarchyLevel::Volume) | Some(HierarchyLevel::Part) => Some(1u8),
                    Some(HierarchyLevel::Chapter) => Some(1u8),
                    Some(HierarchyLevel::Section) => Some(2u8),
                    Some(HierarchyLevel::Subsection) => Some(3u8),
                    Some(HierarchyLevel::Clause) => Some(4u8),
                    Some(HierarchyLevel::Custom(_)) => Some(3u8),
                    None => {
                        let low = p.style_id.to_ascii_lowercase();
                        if low.contains("heading-1") || low.contains("title") || low == "h1" {
                            Some(1u8)
                        } else if low.contains("heading-2") || low == "h2" {
                            Some(2u8)
                        } else if low.contains("heading-3") || low == "h3" {
                            Some(3u8)
                        } else {
                            None
                        }
                    }
                };
                if let Some(level) = lvl {
                    let title = p.text.trim();
                    if !title.is_empty() {
                        heading_meta.insert(p.id, (level, title.chars().take(120).collect()));
                    }
                }
                // Extract explicit links from formatted spans (web, otzaria, internal jumps, footnotes)
                let mut urls = Vec::new();
                let mut page_jumps = Vec::new();
                for span in &p.spans {
                    if let Some(ref raw_url) = span.format.link_url {
                        let url = raw_url.trim();
                        if url.starts_with("https://")
                            || url.starts_with("http://")
                            || url.starts_with("mailto:")
                            || url.starts_with("otzaria:")
                        {
                            if !urls.contains(&url.to_string()) {
                                urls.push(url.to_string());
                            }
                        } else if let Some(rest) = url.strip_prefix("#page=") {
                            if let Ok(pnum) = rest.parse::<usize>() {
                                if pnum >= 1 {
                                    page_jumps.push(pnum - 1);
                                }
                            }
                        } else if let Some(pid_str) = url
                            .strip_prefix("#para=")
                            .or_else(|| url.strip_prefix("#note-ref-"))
                            .or_else(|| url.strip_prefix("#note-"))
                        {
                            if let Ok(ulid) = tok_core::id::Ulid::from_string(pid_str) {
                                para_xrefs
                                    .entry(p.id)
                                    .or_default()
                                    .push(tok_core::id::NodeId(ulid));
                            }
                        }
                    }
                }
                // Also detect plain HTTP/HTTPS/mailto links inside paragraph text
                for token in p.text.split_whitespace() {
                    let cleaned = token.trim_matches(|c: char| {
                        matches!(
                            c,
                            '(' | ')' | '[' | ']' | '<' | '>' | ',' | '.' | ';' | '"' | '\''
                        )
                    });
                    if (cleaned.starts_with("https://")
                        || cleaned.starts_with("http://")
                        || cleaned.starts_with("mailto:"))
                        && !urls.contains(&cleaned.to_string())
                    {
                        urls.push(cleaned.to_string());
                    }
                }
                if !urls.is_empty() {
                    para_urls.insert(p.id, urls);
                }
                if !page_jumps.is_empty() {
                    para_page_jumps.insert(p.id, page_jumps);
                }
            }
        }
    }

    // Also include explicit cross-references from document metadata/anchors if present
    if let Some(xrefs) = doc
        .metadata
        .document_settings
        .as_ref()
        .and_then(|s| s.get("crossReferences"))
        .and_then(|v| v.as_array())
    {
        for x in xrefs {
            if let (Some(src), Some(dst)) = (
                x.get("sourceParagraphId")
                    .and_then(|v| v.as_str())
                    .and_then(|s| tok_core::id::Ulid::from_string(s).ok())
                    .map(tok_core::id::NodeId),
                x.get("targetParagraphId")
                    .and_then(|v| v.as_str())
                    .and_then(|s| tok_core::id::Ulid::from_string(s).ok())
                    .map(tok_core::id::NodeId),
            ) {
                para_xrefs.entry(src).or_default().push(dst);
            }
        }
    }

    let mut para_locations: HashMap<tok_core::id::NodeId, (usize, f32)> = HashMap::new();
    let mut bookmarks: Vec<PdfBookmark> = Vec::new();
    let mut seen_headings: HashSet<tok_core::id::NodeId> = HashSet::new();
    let mut links: Vec<PdfLinkAnnotation> = Vec::new();

    for (page_idx, page) in pages.iter().enumerate() {
        let ph = page.dimensions.height;
        for frame in &page.frames {
            for line in &frame.lines {
                if let Some(pid) = line.paragraph_id {
                    let pdf_y = (ph - (frame.rect.y + line.baseline_y)).max(0.0);
                    para_locations.entry(pid).or_insert((page_idx, pdf_y));
                    if !seen_headings.contains(&pid) {
                        if let Some((level, title)) = heading_meta.get(&pid) {
                            seen_headings.insert(pid);
                            bookmarks.push(PdfBookmark {
                                title: title.clone(),
                                page_index: page_idx,
                                y_pt: (pdf_y + line.height).min(ph),
                                level: *level,
                            });
                        }
                    }
                }
            }
        }
    }

    // Create URI and internal GoTo link annotations for matched lines
    let mut seen_uri_para: HashSet<tok_core::id::NodeId> = HashSet::new();
    let mut seen_page_jump_para: HashSet<tok_core::id::NodeId> = HashSet::new();
    let mut seen_xref_para: HashSet<tok_core::id::NodeId> = HashSet::new();
    for (page_idx, page) in pages.iter().enumerate() {
        let ph = page.dimensions.height;
        for frame in &page.frames {
            for line in &frame.lines {
                let Some(pid) = line.paragraph_id else {
                    continue;
                };
                let pdf_y_bot = (ph - (frame.rect.y + line.baseline_y)).max(0.0);
                let pdf_y_top = (pdf_y_bot + line.height.max(10.0)).min(ph);
                let rect = [
                    frame.rect.x + line.x_offset,
                    pdf_y_bot,
                    frame.rect.x + line.x_offset + line.width.max(20.0),
                    pdf_y_top,
                ];
                if let Some(urls) = para_urls.get(&pid) {
                    if seen_uri_para.insert(pid) {
                        for url in urls {
                            links.push(PdfLinkAnnotation {
                                source_page_index: page_idx,
                                rect,
                                target_page_index: page_idx,
                                target_y_pt: pdf_y_top,
                                target_uri: Some(url.clone()),
                            });
                        }
                    }
                }
                if let Some(target_pages) = para_page_jumps.get(&pid) {
                    if seen_page_jump_para.insert(pid) {
                        for &dst_page in target_pages {
                            if let Some(target_page_box) = pages.get(dst_page) {
                                links.push(PdfLinkAnnotation {
                                    source_page_index: page_idx,
                                    rect,
                                    target_page_index: dst_page,
                                    target_y_pt: target_page_box.dimensions.height,
                                    target_uri: None,
                                });
                            }
                        }
                    }
                }
                if let Some(targets) = para_xrefs.get(&pid) {
                    if seen_xref_para.insert(pid) {
                        for dst_pid in targets {
                            if let Some(&(dst_page, dst_y)) = para_locations.get(dst_pid) {
                                links.push(PdfLinkAnnotation {
                                    source_page_index: page_idx,
                                    rect,
                                    target_page_index: dst_page,
                                    target_y_pt: dst_y,
                                    target_uri: None,
                                });
                            }
                        }
                    }
                }
            }
        }
    }

    (bookmarks, links)
}

/// Compiles typeset pages into pre-paginated HTML projection output.
pub fn render_html_string(pages: &[PageLayoutBox]) -> String {
    let (page_w_mm, page_h_mm) = pages
        .first()
        .map(|p| {
            (
                p.dimensions.width * 25.4 / 72.0,
                p.dimensions.height * 25.4 / 72.0,
            )
        })
        .unwrap_or((210.0, 297.0));
    HtmlProjectionCompiler::compile_to_html(pages, page_w_mm, page_h_mm)
}

/// Evaluates prepress preflight diagnostics against a document and its typeset pages.
pub fn evaluate_preflight(
    doc: &DocumentRoot,
    pages: &[PageLayoutBox],
    font_manager: &FontManager,
    assets_pkg: Option<&TokPackage>,
    req: &PreflightRequest,
) -> PreflightReport {
    let (mut image_assets, _) = collect_package_media(assets_pkg);
    populate_inline_data_uri_images(doc, &mut image_assets);
    let opts = PdfExportOptions {
        standard: req.standard,
        color_profile: req.color_profile,
        bleed_pt: req.bleed_pt,
        image_assets,
        ..PdfExportOptions::default()
    };
    PreflightEngine::evaluate(doc, pages, font_manager, &opts)
}

#[cfg(test)]
mod page_range_tests {
    use super::*;

    #[test]
    fn page_range_needs_valid_one_based_bounds() {
        let req = PdfRenderRequest::default().with_page_range(Some(3), Some(5));
        assert_eq!(req.page_range, Some((3, 5)));
        for (from, to) in [
            (Some(0), Some(2)),
            (Some(4), Some(2)),
            (Some(1), None),
            (None, None),
        ] {
            let req = PdfRenderRequest::default().with_page_range(from, to);
            assert_eq!(req.page_range, None, "{from:?}..{to:?}");
        }
    }

    fn std_of(id: &str) -> PdfXStandard {
        let req = PdfRenderRequest::from_ui_options(Some(id), None, None, None, None);
        req.standard
    }

    #[test]
    fn format_ids_map_to_their_own_standard() {
        assert_eq!(std_of("pdfx1a"), PdfXStandard::PdfX1a2001);
        assert_eq!(std_of("pdfx4"), PdfXStandard::PdfX4);
        assert_eq!(std_of("pdf"), PdfXStandard::Plain);
        assert_eq!(std_of("???"), PdfXStandard::PdfX1a2001);
        let pf = PreflightRequest::from_ui_options(Some("pdf"), None);
        assert_eq!(pf.standard, PdfXStandard::Plain);
    }
}
