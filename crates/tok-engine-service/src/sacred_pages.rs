//! Sacred Book Page Templates (שער, הקדשה, לעילוי נשמת, חוצץ).
//!
//! Generates structured [`SectionNode`]s with centered typography, ornaments, and
//! odd-page / suppressed-header rules ready for `TypesettingEngine` and `tok-pdf`.

use serde::{Deserialize, Serialize};
use tok_core::id::FractionalIndex;
use tok_core::model::{
    DocumentRoot, Flow, FlowId, FlowType, OrnamentPlacement, OrnamentRef, ParagraphNode,
    SectionNode,
};
use tok_core::overrides::PageBreakMode;
use tok_core::styles::{ColumnSpanMode, ParagraphStyle, Progression, StylePatch, TextAlignment};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum DedicationKind {
    IluiNishmat,
    RefuahShleima,
    Hatzlacha,
    GeneralDedication,
    Approbation,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DedicationSpec {
    pub kind: DedicationKind,
    pub heading: String,
    pub honoree: String,
    #[serde(default)]
    pub parents_line: String,
    #[serde(default)]
    pub date_line: String,
    #[serde(default)]
    pub body_lines: Vec<String>,
    #[serde(default)]
    pub ornament_id: Option<String>,
    #[serde(default)]
    pub ornament_asset_path: Option<String>,
    #[serde(default = "default_true")]
    pub start_on_odd_page: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DividerSpec {
    pub title: String,
    #[serde(default)]
    pub subtitle: String,
    #[serde(default)]
    pub ornament_id: Option<String>,
    #[serde(default = "default_true")]
    pub start_on_odd_page: bool,
}

fn default_true() -> bool {
    true
}

fn ensure_centered_style(root: &mut DocumentRoot, id: &str, name: &str, size_pt: f32, bold: bool) {
    if root.paragraph_styles.iter().any(|s| s.id == id) {
        return;
    }
    root.paragraph_styles.push(ParagraphStyle {
        id: id.to_string(),
        name: name.to_string(),
        font_size_pt: size_pt,
        line_height_pt: size_pt * 1.4,
        font_weight: if bold { 700 } else { 400 },
        alignment: TextAlignment::Center,
        direction: Some(Progression::Rtl),
        column_span: ColumnSpanMode::SpanAllColumns,
        space_before_pt: 6.0,
        space_after_pt: 8.0,
        ..ParagraphStyle::default()
    });
}

/// Builds and inserts a dedication / memorial section at `insert_index` (or at the front).
pub fn insert_dedication_section(
    root: &mut DocumentRoot,
    spec: &DedicationSpec,
    insert_index: Option<usize>,
) {
    ensure_centered_style(root, "sacred-dedication-title", "כותרת הקדשה", 20.0, true);
    ensure_centered_style(root, "sacred-dedication-body", "טקסט הקדשה", 13.5, false);

    let mut flow = Flow::new(FlowId::new("main"), FlowType::Main);

    let mut heading_p = ParagraphNode::new(
        FractionalIndex::new("0001"),
        "sacred-dedication-title",
        &spec.heading,
    );
    heading_p.style_patches.push(StylePatch {
        space_before_pt: Some(54.0),
        space_after_pt: Some(14.0),
        ..Default::default()
    });
    if spec.ornament_id.is_some() || spec.ornament_asset_path.is_some() {
        let orn_id = spec
            .ornament_id
            .clone()
            .unwrap_or_else(|| "custom_asset".to_string());
        let is_candle = orn_id.starts_with("memorial_candle");
        heading_p.ornament = Some(OrnamentRef {
            ornament_id: orn_id,
            asset_path: spec.ornament_asset_path.clone(),
            width_pt: if is_candle { 72.0 } else { 120.0 },
            height_pt: if is_candle { 64.0 } else { 18.0 },
            color: None,
            placement: OrnamentPlacement::AfterParagraph,
        });
    }
    flow.add_paragraph(heading_p);

    if !spec.honoree.trim().is_empty() {
        let mut honoree_p = ParagraphNode::new(
            FractionalIndex::new("0002"),
            "sacred-dedication-title",
            &spec.honoree,
        );
        honoree_p.style_patches.push(StylePatch {
            font_size_pt: Some(22.0),
            space_after_pt: Some(10.0),
            ..Default::default()
        });
        flow.add_paragraph(honoree_p);
    }

    if !spec.parents_line.trim().is_empty() {
        flow.add_paragraph(ParagraphNode::new(
            FractionalIndex::new("0003"),
            "sacred-dedication-body",
            &spec.parents_line,
        ));
    }

    for (i, line) in spec.body_lines.iter().enumerate() {
        if !line.trim().is_empty() {
            flow.add_paragraph(ParagraphNode::new(
                FractionalIndex::new(format!("001{i}")),
                "sacred-dedication-body",
                line,
            ));
        }
    }

    if !spec.date_line.trim().is_empty() {
        let mut date_p = ParagraphNode::new(
            FractionalIndex::new("0099"),
            "sacred-dedication-body",
            &spec.date_line,
        );
        date_p.style_patches.push(StylePatch {
            space_before_pt: Some(20.0),
            ..Default::default()
        });
        flow.add_paragraph(date_p);
    }

    let section_type = if spec.kind == DedicationKind::Approbation {
        "Approbation"
    } else {
        "Dedication"
    };
    let mut sec = SectionNode::new(section_type, "default");
    sec.flows = vec![flow];
    sec.page_break_mode = if spec.start_on_odd_page {
        PageBreakMode::OddPage
    } else {
        PageBreakMode::Page
    };
    sec.start_on_odd_page = spec.start_on_odd_page;

    let idx = insert_index.unwrap_or(0).min(root.sections.len());
    root.sections.insert(idx, sec);
}

/// Builds and inserts a chapter/book divider ("דף חוצץ") section.
pub fn insert_divider_section(
    root: &mut DocumentRoot,
    spec: &DividerSpec,
    insert_index: Option<usize>,
) {
    ensure_centered_style(root, "sacred-divider-title", "כותרת חוצץ", 28.0, true);
    ensure_centered_style(root, "sacred-divider-sub", "משנה חוצץ", 15.0, false);

    let mut flow = Flow::new(FlowId::new("main"), FlowType::Main);
    let mut title_p = ParagraphNode::new(
        FractionalIndex::new("0001"),
        "sacred-divider-title",
        &spec.title,
    );
    title_p.style_patches.push(StylePatch {
        space_before_pt: Some(140.0),
        space_after_pt: Some(16.0),
        ..Default::default()
    });
    if let Some(ref orn_id) = spec.ornament_id {
        title_p.ornament = Some(OrnamentRef {
            ornament_id: orn_id.clone(),
            asset_path: None,
            width_pt: 140.0,
            height_pt: 22.0,
            color: None,
            placement: OrnamentPlacement::AfterParagraph,
        });
    }
    flow.add_paragraph(title_p);

    if !spec.subtitle.trim().is_empty() {
        flow.add_paragraph(ParagraphNode::new(
            FractionalIndex::new("0002"),
            "sacred-divider-sub",
            &spec.subtitle,
        ));
    }

    let mut sec = SectionNode::new("Divider", "default");
    sec.flows = vec![flow];
    sec.page_break_mode = if spec.start_on_odd_page {
        PageBreakMode::OddPage
    } else {
        PageBreakMode::Page
    };
    sec.start_on_odd_page = spec.start_on_odd_page;

    let idx = insert_index
        .unwrap_or(root.sections.len())
        .min(root.sections.len());
    root.sections.insert(idx, sec);
}
