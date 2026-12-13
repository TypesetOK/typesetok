//! Table of Contents service connecting `tok_typeset::toc` to document sections and IPC.

use serde::{Deserialize, Serialize};
use tok_core::id::FractionalIndex;
use tok_core::model::{DocumentRoot, Flow, FlowId, FlowType, ParagraphNode, SectionNode};
use tok_core::styles::{ColumnSpanMode, ParagraphStyle, Progression, StylePatch, TextAlignment};
use tok_typeset::engine::{TypesettingEngine, TypesettingEngineConfig};
use tok_typeset::geometry::PageLayoutBox;
use tok_typeset::toc::{
    DynamicPageRefResolver, TocConfig, TocEntry, TocLayoutEngine, TocLayoutMode,
};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TocPreviewResponse {
    pub entries: Vec<TocEntry>,
    pub pages: Vec<PageLayoutBox>,
}

/// Resolves live page numbers and renders formatted TOC pages for preview.
pub fn generate_toc_preview(doc: &DocumentRoot, config: &TocConfig) -> TocPreviewResponse {
    let engine = TypesettingEngine::new(TypesettingEngineConfig::from_document_root(doc));
    let doc_pages = engine.typeset_document(doc);
    let page_map = DynamicPageRefResolver::resolve_from_pages(&doc_pages);
    let entries = DynamicPageRefResolver::extract_toc_entries(doc, &page_map, config.max_level);
    let pages = TocLayoutEngine::render_toc_pages(&engine, doc, &entries, config);
    TocPreviewResponse { entries, pages }
}

fn ensure_toc_styles(root: &mut DocumentRoot, config: &TocConfig) {
    let is_rtl = root.metadata.progression != Progression::Ltr;
    let dir = if is_rtl {
        Some(Progression::Rtl)
    } else {
        Some(Progression::Ltr)
    };

    if !root.paragraph_styles.iter().any(|s| s.id == "toc-title") {
        root.paragraph_styles.push(ParagraphStyle {
            id: "toc-title".to_string(),
            name: "כותרת תוכן עניינים".to_string(),
            font_family: config.font_family.clone(),
            font_size_pt: config.font_size_pt * 1.35,
            line_height_pt: config.line_height_pt * 1.4,
            font_weight: 700,
            alignment: TextAlignment::Center,
            direction: dir,
            column_span: ColumnSpanMode::SpanAllColumns,
            space_before_pt: 12.0,
            space_after_pt: 14.0,
            ..ParagraphStyle::default()
        });
    }

    if !root.paragraph_styles.iter().any(|s| s.id == "toc-entry") {
        root.paragraph_styles.push(ParagraphStyle {
            id: "toc-entry".to_string(),
            name: "שורת תוכן עניינים".to_string(),
            font_family: config.font_family.clone(),
            font_size_pt: config.font_size_pt,
            line_height_pt: config.line_height_pt,
            alignment: if is_rtl {
                TextAlignment::Right
            } else {
                TextAlignment::Left
            },
            direction: dir,
            column_span: ColumnSpanMode::SpanAllColumns,
            space_after_pt: 3.0,
            ..ParagraphStyle::default()
        });
    }

    if !root.paragraph_styles.iter().any(|s| s.id == "toc-inline") {
        root.paragraph_styles.push(ParagraphStyle {
            id: "toc-inline".to_string(),
            name: "תוכן עניינים רציף".to_string(),
            font_family: config.font_family.clone(),
            font_size_pt: config.font_size_pt,
            line_height_pt: config.line_height_pt,
            alignment: TextAlignment::Justified,
            direction: dir,
            column_span: ColumnSpanMode::SpanAllColumns,
            ..ParagraphStyle::default()
        });
    }
}

/// Inserts or updates a formatted Table of Contents section inside `doc`.
pub fn insert_toc_section(
    doc: &mut DocumentRoot,
    config: &TocConfig,
    insert_index: Option<usize>,
) -> Vec<TocEntry> {
    let preview = generate_toc_preview(doc, config);
    ensure_toc_styles(doc, config);

    let mut flow = Flow::new(FlowId::new("main"), FlowType::Main);
    flow.add_paragraph(ParagraphNode::new(
        FractionalIndex::new("0000"),
        "toc-title",
        &config.title,
    ));

    match config.mode {
        TocLayoutMode::LineByLine => {
            let eng_cfg = TypesettingEngineConfig::from_document_root(doc);
            let content_w =
                (eng_cfg.page_width_pt - eng_cfg.margin_inner_pt - eng_cfg.margin_outer_pt)
                    .max(60.0);
            let is_rtl = doc.metadata.progression != tok_core::styles::Progression::Ltr;
            let engine = TypesettingEngine::new(eng_cfg);
            let session = engine.font_manager.session(&config.font_family);
            let dot_str = config.dot_leader_char.to_string();
            let dot_w = session
                .shape(&dot_str, config.font_size_pt, false)
                .0
                .total_width_pt
                .max(1.5);
            let space_w = session
                .shape(" ", config.font_size_pt, false)
                .0
                .total_width_pt
                .max(2.0);
            for (idx, entry) in preview.entries.iter().enumerate() {
                let page_str = if config.use_gematria_pages {
                    entry.page_gematria.clone()
                } else {
                    entry.page_number.to_string()
                };
                let indent = (entry.level.saturating_sub(1) as f32) * config.level_indent_pt;
                let avail_w = (content_w - indent).max(40.0);
                let title_w = session
                    .shape(&entry.title, config.font_size_pt, is_rtl)
                    .0
                    .total_width_pt;
                let page_w = session
                    .shape(&page_str, config.font_size_pt, is_rtl)
                    .0
                    .total_width_pt;
                let leader_w = (avail_w - title_w - page_w - space_w * 2.0).max(dot_w * 2.0);
                let dot_count = ((leader_w / dot_w).floor() as usize).clamp(2, 120);
                let dots: String = std::iter::repeat_n(config.dot_leader_char, dot_count).collect();
                let text = format!("{} {} {}", entry.title, dots, page_str);
                let mut para = ParagraphNode::new(
                    FractionalIndex::new(format!("{:04}", idx + 1)),
                    "toc-entry",
                    &text,
                );
                if indent > 0.0 {
                    para.style_patches.push(StylePatch {
                        first_line_indent_pt: Some(indent),
                        ..Default::default()
                    });
                }
                flow.add_paragraph(para);
            }
        }
        TocLayoutMode::InlineRunIn => {
            let joined = preview
                .entries
                .iter()
                .map(|entry| {
                    let page_str = if config.use_gematria_pages {
                        entry.page_gematria.clone()
                    } else {
                        entry.page_number.to_string()
                    };
                    format!("{} ({})", entry.title, page_str)
                })
                .collect::<Vec<_>>()
                .join(&config.inline_separator);
            if !joined.is_empty() {
                flow.add_paragraph(ParagraphNode::new(
                    FractionalIndex::new("0001"),
                    "toc-inline",
                    &joined,
                ));
            }
        }
    }

    let mut section = SectionNode::new(config.title.clone(), "default");
    section.flows = vec![flow];

    if let Some(existing_idx) = doc
        .sections
        .iter()
        .position(|s| s.name == config.title || s.name == "תוכן העניינים")
    {
        doc.sections[existing_idx] = section;
    } else {
        let pos = insert_index.unwrap_or(0).min(doc.sections.len());
        doc.sections.insert(pos, section);
    }

    preview.entries
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn generate_toc_preview_extracts_headings_and_ensure_styles_is_idempotent() {
        let mut doc = DocumentRoot::new("ספר בדיקה");
        doc.paragraph_styles.push(ParagraphStyle {
            id: "heading-1".to_string(),
            name: "כותרת פרק".to_string(),
            ..ParagraphStyle::default()
        });
        let mut flow = Flow::new(FlowId::new("gemara"), FlowType::Main);
        let mut heading_para =
            ParagraphNode::new(FractionalIndex::initial(), "heading-1", "פרק א");
        heading_para.heading_level = Some(tok_core::outline::HierarchyLevel::Volume);
        flow.add_paragraph(heading_para);
        flow.add_paragraph(ParagraphNode::new(
            FractionalIndex::between(Some(&FractionalIndex::initial()), None).unwrap(),
            "default-body",
            "גוף הטקסט של הפרק.",
        ));
        let mut sec = SectionNode::new("גוף הספר", "default");
        sec.flows.push(flow);
        doc.sections.push(sec);

        let cfg = TocConfig::default();
        let preview = generate_toc_preview(&doc, &cfg);
        assert_eq!(preview.entries.len(), 1);
        assert_eq!(preview.entries[0].title, "פרק א");
        assert_eq!(preview.entries[0].page_number, 1);

        ensure_toc_styles(&mut doc, &cfg);
        let style_count = doc.paragraph_styles.len();
        ensure_toc_styles(&mut doc, &cfg);
        assert_eq!(doc.paragraph_styles.len(), style_count);
    }
}
