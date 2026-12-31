//! Shared AI Action IR Engine for TypesetOK (`tok-engine-service`).
//!
//! Single source of truth used by `tok-desktop` (UI + local Agent HTTP/MCP/ACP API)
//! and `tok-cli` (MCP stdio server). Embeds `schemas/ai/tok_ai_capabilities.json`,
//! validates typed `AiIrOp` action plans, builds compact `DocumentRoot` snapshots,
//! and applies validated IR operations directly onto `DocumentRoot`.

use crate::index_service::{insert_index_appendix, IndexAppendixConfig};
use crate::sacred_pages::{
    insert_dedication_section, insert_divider_section, DedicationKind, DedicationSpec, DividerSpec,
};
use crate::toc_service::insert_toc_section;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use tok_core::header::{
    FootnoteApparatusConfig, HeaderExtractionRule, HeaderFolioPosition, NotePlacement,
    RunningHeaderConfig,
};
use tok_core::id::FractionalIndex;
use tok_core::master_page::MasterPage;
use tok_core::model::{DocumentRoot, Flow, FlowId, FlowType, ParagraphNode};
use tok_core::normalizer::HebrewNormalizer;
use tok_core::overrides::PageBreakMode;
use tok_core::styles::{
    CharacterFormat, Color, ColumnSpanMode, DropCapConfig, GrepRule, HyphenationPolicy,
    ParagraphStyle, Progression, StylePatch, TextAlignment,
};
use tok_typeset::toc::TocConfig;

pub const AI_CAPABILITIES_JSON: &str = include_str!("../../../schemas/ai/tok_ai_capabilities.json");

pub const MAX_IR_ACTIONS: usize = 64;
pub const MAX_SNAPSHOT_CHARS: usize = 64_000;
pub const MAX_PROMPT_CHARS: usize = 6_000;
pub const MAX_SCREENSHOT_BASE64_LEN: usize = 4 * 1024 * 1024;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "op", rename_all = "snake_case")]
pub enum AiIrOp {
    #[serde(rename_all = "camelCase")]
    SetPageSize {
        #[serde(default, skip_serializing_if = "Option::is_none")]
        preset: Option<String>,
        width_mm: f64,
        height_mm: f64,
    },
    #[serde(rename_all = "camelCase")]
    SetMargins {
        #[serde(default, skip_serializing_if = "Option::is_none")]
        top_mm: Option<f64>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        bottom_mm: Option<f64>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        inside_mm: Option<f64>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        outside_mm: Option<f64>,
    },
    #[serde(rename_all = "camelCase")]
    SetColumns {
        count: u32,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        gap_mm: Option<f64>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        distribution: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        draw_rule: Option<bool>,
    },
    #[serde(rename_all = "camelCase")]
    SetBindingRight { enabled: bool },
    #[serde(rename_all = "camelCase")]
    SetBaselineGrid {
        grid_pt: f64,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        offset_pt: Option<f64>,
    },
    #[serde(rename_all = "camelCase")]
    SetFrameGeometry {
        frame_id: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        columns: Option<u32>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        x_pt: Option<f64>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        y_pt: Option<f64>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        width_pt: Option<f64>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        height_pt: Option<f64>,
    },
    #[serde(rename_all = "camelCase")]
    SetTemplate { template_type: String },
    #[serde(rename_all = "camelCase")]
    SetTypographyPolicy {
        #[serde(default, skip_serializing_if = "Option::is_none")]
        optical_margin_enabled: Option<bool>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        masoretic_typography: Option<bool>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        normalize_niqqud: Option<bool>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        hyphenation_policy: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        sacred_proof_enabled: Option<bool>,
    },
    #[serde(rename_all = "camelCase")]
    SetJustification {
        #[serde(default, skip_serializing_if = "Option::is_none")]
        tier1_word_spacing: Option<bool>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        tier2_max_stretch_percent: Option<f64>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        tier3_micro_tracking_max: Option<f64>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        tier2_letters: Option<Vec<String>>,
    },
    #[serde(rename_all = "camelCase")]
    SetMasoreticOptions {
        #[serde(default, skip_serializing_if = "Option::is_none")]
        contextual_alternates: Option<bool>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        rare_cantillation: Option<bool>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        poetic_accents_emet: Option<bool>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        inverted_nun: Option<bool>,
    },
    #[serde(rename_all = "camelCase")]
    SetPageNumbering {
        enabled: bool,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        method: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        placement: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        start_number: Option<u32>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        font_family: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        font_size_pt: Option<f64>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        color: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        ornament_id: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        ornament_embed_number: Option<bool>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        ornament_width_pt: Option<f64>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        ornament_height_pt: Option<f64>,
    },
    #[serde(rename_all = "camelCase")]
    SetRunningHeader {
        enabled: bool,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        recto_rule: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        verso_rule: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        recto_static: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        verso_static: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        recto_folio: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        verso_folio: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        suppress_first_page: Option<bool>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        separator: Option<String>,
    },
    #[serde(rename_all = "camelCase")]
    SetFootnotes {
        #[serde(default, skip_serializing_if = "Option::is_none")]
        gap_pt: Option<f64>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        para_gap_pt: Option<f64>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        separator_pct: Option<f64>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        separator_ornament: Option<String>,
    },
    #[serde(rename_all = "camelCase")]
    ConfigureFootnoteApparatus {
        id: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        title: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        columns: Option<u32>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        column_gap_pt: Option<f64>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        max_band_height_ratio: Option<f64>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        separator_length_ratio: Option<f64>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        font_family: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        font_size_pt: Option<f64>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        line_height_pt: Option<f64>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        placement: Option<String>,
    },
    #[serde(rename_all = "camelCase")]
    UpdateStyle {
        style_id: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        name: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        font_family: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        font_size_pt: Option<f64>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        font_weight: Option<u32>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        line_height_pt: Option<f64>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        space_before_pt: Option<f64>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        space_after_pt: Option<f64>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        first_line_indent_pt: Option<f64>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        alignment: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        direction: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        color: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        keep_with_next: Option<bool>,
    },
    #[serde(rename_all = "camelCase")]
    ApplyParagraphStyle {
        #[serde(default, skip_serializing_if = "Option::is_none")]
        flow_id: Option<String>,
        para_id: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        font_family: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        font_size_pt: Option<f64>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        font_weight: Option<u32>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        line_height_pt: Option<f64>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        space_before_pt: Option<f64>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        space_after_pt: Option<f64>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        first_line_indent_pt: Option<f64>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        alignment: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        direction: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        color: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        center_last_line: Option<bool>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        hang_first_word_lines: Option<u32>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        tracking_em: Option<f64>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        column_span: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        break_before: Option<String>,
    },
    #[serde(rename_all = "camelCase")]
    SetDropCap {
        #[serde(default, skip_serializing_if = "Option::is_none")]
        flow_id: Option<String>,
        para_id: String,
        enabled: bool,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        lines: Option<u32>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        characters_count: Option<u32>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        whole_word: Option<bool>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        font_family: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        font_weight: Option<u32>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        margin_pt: Option<f64>,
    },
    #[serde(rename_all = "camelCase")]
    SetParagraphBreak {
        #[serde(default, skip_serializing_if = "Option::is_none")]
        flow_id: Option<String>,
        para_id: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        page_break_before: Option<bool>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        is_blank_page: Option<bool>,
    },
    #[serde(rename_all = "camelCase")]
    SetGrepRule {
        id: String,
        name: String,
        pattern: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        enabled: Option<bool>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        target_style_id: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        scope_flow_id: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        font_family: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        font_size_pt: Option<f64>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        font_weight: Option<u32>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        italic: Option<bool>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        underline: Option<bool>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        tracking_em: Option<f64>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        color: Option<String>,
    },
    #[serde(rename_all = "camelCase")]
    SetDocumentTitle {
        #[serde(default, skip_serializing_if = "Option::is_none")]
        title: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        author: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        cover_subtitle: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        cover_binding: Option<String>,
    },
    #[serde(rename_all = "camelCase")]
    ReplaceParagraphText {
        #[serde(default, skip_serializing_if = "Option::is_none")]
        flow_id: Option<String>,
        para_id: String,
        text: String,
    },
    #[serde(rename_all = "camelCase")]
    InsertParagraph {
        #[serde(default, skip_serializing_if = "Option::is_none")]
        flow_id: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        style_id: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        after_para_id: Option<String>,
        text: String,
    },
    #[serde(rename_all = "camelCase")]
    DeleteParagraph {
        #[serde(default, skip_serializing_if = "Option::is_none")]
        flow_id: Option<String>,
        para_id: String,
    },
    #[serde(rename_all = "camelCase")]
    MoveParagraph {
        #[serde(default, skip_serializing_if = "Option::is_none")]
        flow_id: Option<String>,
        para_id: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        after_para_id: Option<String>,
    },
    #[serde(rename_all = "camelCase")]
    AddFlow {
        flow_id: String,
        name: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        role: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        placement: Option<String>,
    },
    #[serde(rename_all = "camelCase")]
    SetActiveFlow { flow_id: String },
    #[serde(rename_all = "camelCase")]
    RunTextCleanup {
        #[serde(default, skip_serializing_if = "Option::is_none")]
        normalize_niqqud: Option<bool>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        shield_divine_names: Option<bool>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        fix_gershayim: Option<bool>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        collapse_spaces: Option<bool>,
    },
    #[serde(rename_all = "camelCase")]
    InsertDedicationPage {
        #[serde(default, skip_serializing_if = "Option::is_none")]
        kind: Option<String>,
        heading: String,
        honoree: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        parents_line: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        date_line: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        body_lines: Option<Vec<String>>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        ornament_id: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        start_on_odd_page: Option<bool>,
    },
    #[serde(rename_all = "camelCase")]
    InsertDividerPage {
        title: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        subtitle: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        ornament_id: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        start_on_odd_page: Option<bool>,
    },
    #[serde(rename_all = "camelCase")]
    InsertToc {
        #[serde(default, skip_serializing_if = "Option::is_none")]
        title: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        use_gematria_pages: Option<bool>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        font_family: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        font_size_pt: Option<f64>,
    },
    #[serde(rename_all = "camelCase")]
    InsertTorahIndex {
        #[serde(default, skip_serializing_if = "Option::is_none")]
        title: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        include_sources: Option<bool>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        include_persons: Option<bool>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        include_topics: Option<bool>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        use_gematria_pages: Option<bool>,
    },
    #[serde(rename_all = "camelCase")]
    SetMasterPage {
        id: String,
        name: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        based_on: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        margin_top_mm: Option<f64>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        margin_bottom_mm: Option<f64>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        margin_inner_mm: Option<f64>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        margin_outside_mm: Option<f64>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        columns: Option<u32>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        suppress_running_header: Option<bool>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        suppress_page_number: Option<bool>,
    },
    #[serde(rename_all = "camelCase")]
    SetParagraphStyleId {
        #[serde(default, skip_serializing_if = "Option::is_none")]
        flow_id: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        para_id: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        para_ids: Option<Vec<String>>,
        style_id: String,
    },
    #[serde(rename_all = "camelCase")]
    BatchApplyParagraphStyle {
        #[serde(default, skip_serializing_if = "Option::is_none")]
        flow_id: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        match_style_id: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        match_pattern: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        style_id: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        font_family: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        font_size_pt: Option<f64>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        font_weight: Option<u32>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        line_height_pt: Option<f64>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        space_before_pt: Option<f64>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        space_after_pt: Option<f64>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        first_line_indent_pt: Option<f64>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        alignment: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        color: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        keep_with_next: Option<bool>,
    },
    #[serde(rename_all = "camelCase")]
    DuplicateStyle {
        source_style_id: String,
        target_style_id: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        name: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        font_family: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        font_size_pt: Option<f64>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        font_weight: Option<u32>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        line_height_pt: Option<f64>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        color: Option<String>,
    },
    #[serde(rename_all = "camelCase")]
    DeleteStyle { style_id: String },
    #[serde(rename_all = "camelCase")]
    FindAndReplace {
        #[serde(default, skip_serializing_if = "Option::is_none")]
        flow_id: Option<String>,
        find: String,
        replace: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        is_regex: Option<bool>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        max_replacements: Option<usize>,
    },
    #[serde(rename_all = "camelCase")]
    VocalizeParagraph {
        #[serde(default, skip_serializing_if = "Option::is_none")]
        flow_id: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        para_id: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        strip: Option<bool>,
    },
    #[serde(rename_all = "camelCase")]
    TranslateParagraph {
        #[serde(default, skip_serializing_if = "Option::is_none")]
        flow_id: Option<String>,
        para_id: String,
        direction: String,
    },
    #[serde(rename_all = "camelCase")]
    ApplyTextSpanStyle {
        #[serde(default, skip_serializing_if = "Option::is_none")]
        flow_id: Option<String>,
        para_id: String,
        match_text: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        all_occurrences: Option<bool>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        font_family: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        font_size_pt: Option<f64>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        font_weight: Option<u32>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        italic: Option<bool>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        underline: Option<bool>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        tracking_em: Option<f64>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        color: Option<String>,
    },
    #[serde(rename_all = "camelCase")]
    SetSidenoteMarginSide { side: String },
    #[serde(rename_all = "camelCase")]
    AssignMasterPage {
        master_page_id: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        section_id: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        section_index: Option<usize>,
    },
    #[serde(rename_all = "camelCase")]
    SetSectionProperties {
        #[serde(default, skip_serializing_if = "Option::is_none")]
        section_id: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        section_index: Option<usize>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        title: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        columns: Option<u32>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        column_gutter_pt: Option<f64>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        draw_column_rule: Option<bool>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        start_on_odd_page: Option<bool>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        master_page_id: Option<String>,
    },
    #[serde(rename_all = "camelCase")]
    SetCoverAndFrontmatter {
        #[serde(default, skip_serializing_if = "Option::is_none")]
        title: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        author: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        cover_subtitle: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        cover_binding: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        suppress_first_page_header: Option<bool>,
    },
    #[serde(rename_all = "camelCase")]
    DeleteGrepRule { id: String },
    #[serde(rename_all = "camelCase")]
    ToggleGrepRule { id: String, enabled: bool },
    #[serde(rename_all = "camelCase")]
    AddPreflightWaiver {
        code: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        reason: Option<String>,
    },
    #[serde(rename_all = "camelCase")]
    SetGematriaFormat { format: String },
    #[serde(rename_all = "camelCase")]
    SetCommentarySyncMode { mode: String },
    #[serde(rename_all = "camelCase")]
    AddAnchor {
        #[serde(default, skip_serializing_if = "Option::is_none")]
        primary_flow_id: Option<String>,
        primary_para_id: String,
        commentary_flow_id: String,
        commentary_para_id: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        label: Option<String>,
    },
    #[serde(rename_all = "camelCase")]
    ClearAnchors {
        #[serde(default, skip_serializing_if = "Option::is_none")]
        commentary_flow_id: Option<String>,
    },
    #[serde(rename_all = "camelCase")]
    InsertParagraphsBatch {
        #[serde(default, skip_serializing_if = "Option::is_none")]
        flow_id: Option<String>,
        paragraphs: Vec<BatchParagraphSpec>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        replace_existing: Option<bool>,
    },
    #[serde(rename_all = "camelCase")]
    ReplaceFlowContent {
        flow_id: String,
        paragraphs: Vec<BatchParagraphSpec>,
    },
    #[serde(rename_all = "camelCase")]
    SetLayoutTemplatePreset {
        template_type: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        page_preset: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        apply_default_fonts: Option<bool>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        apply_default_margins: Option<bool>,
    },
    #[serde(rename_all = "camelCase")]
    ApplySpanStyle {
        #[serde(default, skip_serializing_if = "Option::is_none")]
        flow_id: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        para_id: Option<String>,
        pattern: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        font_family: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        font_size_pt: Option<f64>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        font_weight: Option<u32>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        color: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        italic: Option<bool>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        underline: Option<bool>,
    },
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BatchParagraphSpec {
    pub text: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub style_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub drop_cap: Option<bool>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RejectedIrAction {
    pub index: usize,
    pub reason: String,
    pub raw: Value,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct IrWarning {
    pub index: usize,
    pub op: String,
    pub message: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AiIrValidationResult {
    pub summary: String,
    pub accepted_actions: Vec<AiIrOp>,
    pub rejected_actions: Vec<RejectedIrAction>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub warnings: Vec<IrWarning>,
    pub raw_json: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct IrApplyFailure {
    pub index: usize,
    pub reason: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct IrApplyReport {
    pub applied_count: usize,
    pub failed: Vec<IrApplyFailure>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub created_para_ids: Vec<String>,
}

pub fn get_capabilities_manifest() -> Result<Value, String> {
    serde_json::from_str(AI_CAPABILITIES_JSON)
        .map_err(|e| format!("Failed to parse built-in AI capabilities manifest: {e}"))
}

/// Returns a compact JSON capability manifest omitting verbose `example` objects
/// to save context tokens on local models and cloud calls.
pub fn build_compact_capabilities_json() -> String {
    let Ok(mut val) = get_capabilities_manifest() else {
        return AI_CAPABILITIES_JSON.to_string();
    };
    if let Some(ops) = val.get_mut("ops").and_then(|v| v.as_array_mut()) {
        for op in ops {
            if let Some(obj) = op.as_object_mut() {
                obj.remove("example");
            }
        }
    }
    serde_json::to_string(&val).unwrap_or_else(|_| AI_CAPABILITIES_JSON.to_string())
}

fn check_range(name: &str, val: f64, min: f64, max: f64) -> Result<(), String> {
    if !val.is_finite() || val < min || val > max {
        return Err(format!(
            "{name} must be between {min} and {max} (got {val})"
        ));
    }
    Ok(())
}

fn check_opt_range(name: &str, val: Option<f64>, min: f64, max: f64) -> Result<(), String> {
    if let Some(v) = val {
        check_range(name, v, min, max)?;
    }
    Ok(())
}

fn check_enum(name: &str, val: &str, allowed: &[&str]) -> Result<(), String> {
    if !allowed.contains(&val) {
        return Err(format!(
            "Invalid {name} '{val}'. Allowed: {}",
            allowed.join(", ")
        ));
    }
    Ok(())
}

fn check_opt_enum(name: &str, val: Option<&str>, allowed: &[&str]) -> Result<(), String> {
    if let Some(v) = val {
        check_enum(name, v, allowed)?;
    }
    Ok(())
}

fn check_non_empty(name: &str, val: &str) -> Result<(), String> {
    if val.trim().is_empty() {
        return Err(format!("{name} must not be empty"));
    }
    Ok(())
}

fn parse_hex_color(raw: &str) -> Result<Color, String> {
    let hex = raw.trim();
    let stripped = hex
        .strip_prefix('#')
        .ok_or_else(|| format!("Invalid color '{raw}'. Expected hex format #RGB or #RRGGBB"))?;
    let (r, g, b) = if stripped.len() == 3 && stripped.chars().all(|c| c.is_ascii_hexdigit()) {
        let mut chars = stripped.chars();
        let expand = |c: char| {
            let v = c.to_digit(16).unwrap_or(0);
            ((v * 17) as f32) / 255.0
        };
        (
            expand(chars.next().unwrap()),
            expand(chars.next().unwrap()),
            expand(chars.next().unwrap()),
        )
    } else if stripped.len() == 6 && stripped.chars().all(|c| c.is_ascii_hexdigit()) {
        let p = |s: &str| u8::from_str_radix(s, 16).unwrap_or(0) as f32 / 255.0;
        (p(&stripped[0..2]), p(&stripped[2..4]), p(&stripped[4..6]))
    } else {
        return Err(format!(
            "Invalid color '{raw}'. Expected hex format #RGB or #RRGGBB"
        ));
    };
    Ok(Color::Rgb { r, g, b })
}

fn check_opt_hex_color(val: Option<&str>) -> Result<(), String> {
    if let Some(c) = val {
        let _ = parse_hex_color(c)?;
    }
    Ok(())
}

const PAGE_PRESETS: &[&str] = &[
    "17x24", "A4", "B5", "Crown", "15x21", "12x17", "A5", "Custom",
];
const COLUMN_DISTRIBUTIONS: &[&str] = &["balanced", "sequential"];
const TEMPLATES: &[&str] = &["gemara", "mikraot", "prose", "notes", "bulletin", "blank"];
const PAGE_NUM_METHODS: &[&str] = &[
    "none",
    "hebrew-gematria",
    "hebrew-plain",
    "arabic",
    "gemara-daf-amud",
    "roman-upper",
    "roman-lower",
];
const PAGE_NUM_PLACEMENTS: &[&str] = &["bottom-center", "bottom-outer", "top-center", "top-outer"];
const PAGE_NUM_ORNAMENTS: &[&str] = &[
    "none",
    "folio_cartouche",
    "folio_scroll",
    "folio_circle",
    "folio_ring",
    "folio_diamond",
    "folio_octagon",
    "folio_shield",
    "folio_brackets",
    "folio_crown",
    "folio_star",
    "folio_laurel",
    "scroll_branch_classic",
    "laurel_divider",
    "vine_arabesque",
    "acanthus_crest",
    "filigree_rule",
    "double_scroll_rule",
    "tapered_diamond_rule",
    "fleuron_triad",
    "crown_torah",
    "menorah_divider",
    "floral_parasha",
    "star_tailpiece",
];
const HEADER_RULES: &[&str] = &[
    "Static",
    "DocumentTitle",
    "CurrentSectionTitle",
    "FirstMarkerOnPage",
    "LastMarkerOnPage",
    "FirstAndLastMarkerRange",
];
const FOLIO_POSITIONS: &[&str] = &["OuterMargin", "InnerSpine", "Centered", "Omit"];
const NOTE_PLACEMENTS: &[&str] = &["FootOfPage", "EndOfSection", "EndOfBook"];
const HYPHENATION_POLICIES: &[&str] = &["off", "maqaf", "morphological"];
const ALIGNMENTS: &[&str] = &[
    "Justified",
    "JustifiedAll",
    "InvertedGoblet",
    "Right",
    "Center",
    "Left",
];
const DIRECTIONS: &[&str] = &["Rtl", "Ltr"];
const COLUMN_SPANS: &[&str] = &["SingleColumn", "SpanAllColumns"];
const BREAK_MODES: &[&str] = &["Auto", "Page", "OddPage", "EvenPage"];
const COVER_BINDINGS: &[&str] = &["auto", "burgundy", "navy", "mahogany", "obsidian", "olive"];
const FLOW_ROLES: &[&str] = &["commentary", "footnote", "main"];
const FLOW_PLACEMENTS: &[&str] = &["split-edges", "bottom", "margin-outer", "free"];
const DEDICATION_KINDS: &[&str] = &[
    "ilui_nishmat",
    "refuah_shleima",
    "hatzlacha",
    "general_dedication",
];

fn validate_ir_op(op: &AiIrOp) -> Result<(), String> {
    match op {
        AiIrOp::SetPageSize {
            preset,
            width_mm,
            height_mm,
        } => {
            check_opt_enum("preset", preset.as_deref(), PAGE_PRESETS)?;
            check_range("widthMm", *width_mm, 50.0, 600.0)?;
            check_range("heightMm", *height_mm, 50.0, 600.0)?;
        }
        AiIrOp::SetMargins {
            top_mm,
            bottom_mm,
            inside_mm,
            outside_mm,
        } => {
            if top_mm.is_none()
                && bottom_mm.is_none()
                && inside_mm.is_none()
                && outside_mm.is_none()
            {
                return Err("set_margins requires at least one margin value".to_string());
            }
            check_opt_range("topMm", *top_mm, 0.0, 120.0)?;
            check_opt_range("bottomMm", *bottom_mm, 0.0, 120.0)?;
            check_opt_range("insideMm", *inside_mm, 0.0, 120.0)?;
            check_opt_range("outsideMm", *outside_mm, 0.0, 120.0)?;
        }
        AiIrOp::SetColumns {
            count,
            gap_mm,
            distribution,
            ..
        } => {
            if !(1..=6).contains(count) {
                return Err(format!("count must be between 1 and 6 (got {count})"));
            }
            check_opt_range("gapMm", *gap_mm, 0.0, 40.0)?;
            check_opt_enum(
                "distribution",
                distribution.as_deref(),
                COLUMN_DISTRIBUTIONS,
            )?;
        }
        AiIrOp::SetBindingRight { .. } | AiIrOp::SetMasoreticOptions { .. } => {}
        AiIrOp::SetBaselineGrid { grid_pt, offset_pt } => {
            check_range("gridPt", *grid_pt, 6.0, 72.0)?;
            check_opt_range("offsetPt", *offset_pt, 0.0, 72.0)?;
        }
        AiIrOp::SetFrameGeometry {
            frame_id,
            columns,
            x_pt,
            y_pt,
            width_pt,
            height_pt,
        } => {
            check_non_empty("frameId", frame_id)?;
            if let Some(c) = columns {
                if !(1..=6).contains(c) {
                    return Err(format!("columns must be between 1 and 6 (got {c})"));
                }
            }
            check_opt_range("xPt", *x_pt, 0.0, 2000.0)?;
            check_opt_range("yPt", *y_pt, 0.0, 2000.0)?;
            check_opt_range("widthPt", *width_pt, 20.0, 2000.0)?;
            check_opt_range("heightPt", *height_pt, 20.0, 2000.0)?;
        }
        AiIrOp::SetTemplate { template_type } => {
            check_enum("templateType", template_type, TEMPLATES)?;
        }
        AiIrOp::SetTypographyPolicy {
            hyphenation_policy, ..
        } => {
            check_opt_enum(
                "hyphenationPolicy",
                hyphenation_policy.as_deref(),
                HYPHENATION_POLICIES,
            )?;
        }
        AiIrOp::SetJustification {
            tier2_max_stretch_percent,
            tier3_micro_tracking_max,
            tier2_letters,
            ..
        } => {
            check_opt_range(
                "tier2MaxStretchPercent",
                *tier2_max_stretch_percent,
                0.0,
                40.0,
            )?;
            check_opt_range(
                "tier3MicroTrackingMax",
                *tier3_micro_tracking_max,
                0.0,
                10.0,
            )?;
            if let Some(letters) = tier2_letters {
                if letters.len() > 22 {
                    return Err("tier2Letters exceeds 22 characters".to_string());
                }
                for l in letters {
                    if l.chars().count() != 1 {
                        return Err(format!(
                            "tier2Letters entry '{l}' must be a single character"
                        ));
                    }
                }
            }
        }
        AiIrOp::SetPageNumbering {
            method,
            placement,
            start_number,
            font_size_pt,
            color,
            ornament_id,
            ornament_width_pt,
            ornament_height_pt,
            ..
        } => {
            check_opt_enum("method", method.as_deref(), PAGE_NUM_METHODS)?;
            check_opt_enum("placement", placement.as_deref(), PAGE_NUM_PLACEMENTS)?;
            if let Some(n) = start_number {
                if !(1..=10_000).contains(n) {
                    return Err(format!("startNumber must be between 1 and 10000 (got {n})"));
                }
            }
            check_opt_range("fontSizePt", *font_size_pt, 6.0, 48.0)?;
            check_opt_hex_color(color.as_deref())?;
            check_opt_enum("ornamentId", ornament_id.as_deref(), PAGE_NUM_ORNAMENTS)?;
            check_opt_range("ornamentWidthPt", *ornament_width_pt, 12.0, 300.0)?;
            check_opt_range("ornamentHeightPt", *ornament_height_pt, 8.0, 120.0)?;
        }
        AiIrOp::SetRunningHeader {
            recto_rule,
            verso_rule,
            recto_folio,
            verso_folio,
            ..
        } => {
            check_opt_enum("rectoRule", recto_rule.as_deref(), HEADER_RULES)?;
            check_opt_enum("versoRule", verso_rule.as_deref(), HEADER_RULES)?;
            check_opt_enum("rectoFolio", recto_folio.as_deref(), FOLIO_POSITIONS)?;
            check_opt_enum("versoFolio", verso_folio.as_deref(), FOLIO_POSITIONS)?;
        }
        AiIrOp::SetFootnotes {
            gap_pt,
            para_gap_pt,
            separator_pct,
            ..
        } => {
            check_opt_range("gapPt", *gap_pt, 0.0, 100.0)?;
            check_opt_range("paraGapPt", *para_gap_pt, 0.0, 48.0)?;
            check_opt_range("separatorPct", *separator_pct, 5.0, 100.0)?;
        }
        AiIrOp::ConfigureFootnoteApparatus {
            id,
            columns,
            column_gap_pt,
            max_band_height_ratio,
            separator_length_ratio,
            font_size_pt,
            line_height_pt,
            placement,
            ..
        } => {
            check_non_empty("id", id)?;
            if let Some(c) = columns {
                if !(1..=4).contains(c) {
                    return Err(format!("columns must be between 1 and 4 (got {c})"));
                }
            }
            check_opt_range("columnGapPt", *column_gap_pt, 0.0, 48.0)?;
            check_opt_range("maxBandHeightRatio", *max_band_height_ratio, 0.1, 0.85)?;
            check_opt_range("separatorLengthRatio", *separator_length_ratio, 0.05, 1.0)?;
            check_opt_range("fontSizePt", *font_size_pt, 5.0, 24.0)?;
            check_opt_range("lineHeightPt", *line_height_pt, 6.0, 36.0)?;
            check_opt_enum("placement", placement.as_deref(), NOTE_PLACEMENTS)?;
        }
        AiIrOp::UpdateStyle {
            style_id,
            font_size_pt,
            font_weight,
            line_height_pt,
            space_before_pt,
            space_after_pt,
            first_line_indent_pt,
            alignment,
            direction,
            color,
            ..
        } => {
            check_non_empty("styleId", style_id)?;
            check_opt_range("fontSizePt", *font_size_pt, 5.0, 144.0)?;
            if let Some(w) = font_weight {
                if !(100..=900).contains(w) {
                    return Err(format!("fontWeight must be between 100 and 900 (got {w})"));
                }
            }
            check_opt_range("lineHeightPt", *line_height_pt, 5.0, 200.0)?;
            check_opt_range("spaceBeforePt", *space_before_pt, 0.0, 120.0)?;
            check_opt_range("spaceAfterPt", *space_after_pt, 0.0, 120.0)?;
            check_opt_range("firstLineIndentPt", *first_line_indent_pt, -72.0, 144.0)?;
            check_opt_enum("alignment", alignment.as_deref(), ALIGNMENTS)?;
            check_opt_enum("direction", direction.as_deref(), DIRECTIONS)?;
            check_opt_hex_color(color.as_deref())?;
        }
        AiIrOp::ApplyParagraphStyle {
            para_id,
            font_size_pt,
            font_weight,
            line_height_pt,
            space_before_pt,
            space_after_pt,
            first_line_indent_pt,
            alignment,
            direction,
            color,
            hang_first_word_lines,
            tracking_em,
            column_span,
            break_before,
            ..
        } => {
            check_non_empty("paraId", para_id)?;
            check_opt_range("fontSizePt", *font_size_pt, 5.0, 144.0)?;
            if let Some(w) = font_weight {
                if !(100..=900).contains(w) {
                    return Err(format!("fontWeight must be between 100 and 900 (got {w})"));
                }
            }
            check_opt_range("lineHeightPt", *line_height_pt, 5.0, 200.0)?;
            check_opt_range("spaceBeforePt", *space_before_pt, 0.0, 120.0)?;
            check_opt_range("spaceAfterPt", *space_after_pt, 0.0, 120.0)?;
            check_opt_range("firstLineIndentPt", *first_line_indent_pt, -72.0, 144.0)?;
            check_opt_enum("alignment", alignment.as_deref(), ALIGNMENTS)?;
            check_opt_enum("direction", direction.as_deref(), DIRECTIONS)?;
            check_opt_hex_color(color.as_deref())?;
            if let Some(h) = hang_first_word_lines {
                if *h > 10 {
                    return Err(format!(
                        "hangFirstWordLines must be between 0 and 10 (got {h})"
                    ));
                }
            }
            check_opt_range("trackingEm", *tracking_em, -0.2, 0.5)?;
            check_opt_enum("columnSpan", column_span.as_deref(), COLUMN_SPANS)?;
            check_opt_enum("breakBefore", break_before.as_deref(), BREAK_MODES)?;
        }
        AiIrOp::SetDropCap {
            para_id,
            lines,
            characters_count,
            font_weight,
            margin_pt,
            ..
        } => {
            check_non_empty("paraId", para_id)?;
            if let Some(l) = lines {
                if !(1..=6).contains(l) {
                    return Err(format!("lines must be between 1 and 6 (got {l})"));
                }
            }
            if let Some(c) = characters_count {
                if !(1..=12).contains(c) {
                    return Err(format!(
                        "charactersCount must be between 1 and 12 (got {c})"
                    ));
                }
            }
            if let Some(w) = font_weight {
                if !(100..=900).contains(w) {
                    return Err(format!("fontWeight must be between 100 and 900 (got {w})"));
                }
            }
            check_opt_range("marginPt", *margin_pt, 0.0, 48.0)?;
        }
        AiIrOp::SetParagraphBreak { para_id, .. } => {
            check_non_empty("paraId", para_id)?;
        }
        AiIrOp::SetGrepRule {
            id,
            name,
            pattern,
            font_size_pt,
            font_weight,
            tracking_em,
            color,
            ..
        } => {
            check_non_empty("id", id)?;
            check_non_empty("name", name)?;
            check_non_empty("pattern", pattern)?;
            if pattern.chars().count() > 256 {
                return Err("GREP pattern exceeds 256 characters".to_string());
            }
            regex::RegexBuilder::new(pattern)
                .size_limit(200_000)
                .build()
                .map_err(|e| format!("Invalid GREP regex pattern '{pattern}': {e}"))?;
            check_opt_range("fontSizePt", *font_size_pt, 5.0, 72.0)?;
            if let Some(w) = font_weight {
                if !(100..=900).contains(w) {
                    return Err(format!("fontWeight must be between 100 and 900 (got {w})"));
                }
            }
            check_opt_range("trackingEm", *tracking_em, -0.2, 0.5)?;
            check_opt_hex_color(color.as_deref())?;
        }
        AiIrOp::SetDocumentTitle {
            title,
            author,
            cover_subtitle,
            cover_binding,
        } => {
            if title.is_none()
                && author.is_none()
                && cover_subtitle.is_none()
                && cover_binding.is_none()
            {
                return Err(
                    "set_document_title requires title, author, coverSubtitle, or coverBinding"
                        .to_string(),
                );
            }
            if let Some(t) = title {
                check_non_empty("title", t)?;
            }
            check_opt_enum("coverBinding", cover_binding.as_deref(), COVER_BINDINGS)?;
        }
        AiIrOp::ReplaceParagraphText { para_id, text, .. } => {
            check_non_empty("paraId", para_id)?;
            check_non_empty("text", text)?;
        }
        AiIrOp::InsertParagraph { text, .. } => {
            check_non_empty("text", text)?;
        }
        AiIrOp::DeleteParagraph { para_id, .. } => {
            check_non_empty("paraId", para_id)?;
        }
        AiIrOp::MoveParagraph { para_id, .. } => {
            check_non_empty("paraId", para_id)?;
        }
        AiIrOp::AddFlow {
            flow_id,
            name,
            role,
            placement,
        } => {
            check_non_empty("flowId", flow_id)?;
            check_non_empty("name", name)?;
            check_opt_enum("role", role.as_deref(), FLOW_ROLES)?;
            check_opt_enum("placement", placement.as_deref(), FLOW_PLACEMENTS)?;
        }
        AiIrOp::SetActiveFlow { flow_id } => {
            check_non_empty("flowId", flow_id)?;
        }
        AiIrOp::RunTextCleanup { .. } => {}
        AiIrOp::InsertDedicationPage {
            kind,
            heading,
            honoree,
            ..
        } => {
            check_opt_enum("kind", kind.as_deref(), DEDICATION_KINDS)?;
            check_non_empty("heading", heading)?;
            check_non_empty("honoree", honoree)?;
        }
        AiIrOp::InsertDividerPage { title, .. } => {
            check_non_empty("title", title)?;
        }
        AiIrOp::InsertToc { font_size_pt, .. } => {
            check_opt_range("fontSizePt", *font_size_pt, 8.0, 24.0)?;
        }
        AiIrOp::InsertTorahIndex { .. } => {}
        AiIrOp::SetMasterPage {
            id,
            name,
            margin_top_mm,
            margin_bottom_mm,
            margin_inner_mm,
            margin_outside_mm,
            columns,
            ..
        } => {
            check_non_empty("id", id)?;
            check_non_empty("name", name)?;
            check_opt_range("marginTopMm", *margin_top_mm, 0.0, 120.0)?;
            check_opt_range("marginBottomMm", *margin_bottom_mm, 0.0, 120.0)?;
            check_opt_range("marginInnerMm", *margin_inner_mm, 0.0, 120.0)?;
            check_opt_range("marginOutsideMm", *margin_outside_mm, 0.0, 120.0)?;
            if let Some(c) = columns {
                if !(1..=6).contains(c) {
                    return Err(format!("columns must be between 1 and 6 (got {c})"));
                }
            }
        }
        AiIrOp::SetParagraphStyleId {
            para_id,
            para_ids,
            style_id,
            ..
        } => {
            check_non_empty("styleId", style_id)?;
            let has_single = para_id.as_deref().is_some_and(|s| !s.trim().is_empty());
            let has_many = para_ids.as_ref().is_some_and(|v| !v.is_empty());
            if !has_single && !has_many {
                return Err(
                    "set_paragraph_style_id requires paraId or non-empty paraIds".to_string(),
                );
            }
            if let Some(list) = para_ids {
                if list.len() > 200 {
                    return Err("paraIds exceeds maximum of 200 items".to_string());
                }
            }
        }
        AiIrOp::BatchApplyParagraphStyle {
            match_style_id,
            match_pattern,
            font_size_pt,
            font_weight,
            line_height_pt,
            space_before_pt,
            space_after_pt,
            first_line_indent_pt,
            alignment,
            color,
            ..
        } => {
            if match_style_id.as_deref().unwrap_or("").trim().is_empty()
                && match_pattern.as_deref().unwrap_or("").trim().is_empty()
            {
                return Err(
                    "batch_apply_paragraph_style requires matchStyleId or matchPattern".to_string(),
                );
            }
            if let Some(pat) = match_pattern.as_deref().filter(|s| !s.trim().is_empty()) {
                regex::RegexBuilder::new(pat)
                    .size_limit(256 * 1024)
                    .build()
                    .map_err(|e| format!("Invalid matchPattern regex: {e}"))?;
            }
            check_opt_range("fontSizePt", *font_size_pt, 5.0, 144.0)?;
            if let Some(w) = font_weight {
                if !(100..=900).contains(w) {
                    return Err(format!("fontWeight must be between 100 and 900 (got {w})"));
                }
            }
            check_opt_range("lineHeightPt", *line_height_pt, 5.0, 200.0)?;
            check_opt_range("spaceBeforePt", *space_before_pt, 0.0, 120.0)?;
            check_opt_range("spaceAfterPt", *space_after_pt, 0.0, 120.0)?;
            check_opt_range("firstLineIndentPt", *first_line_indent_pt, -72.0, 144.0)?;
            check_opt_enum("alignment", alignment.as_deref(), ALIGNMENTS)?;
            check_opt_hex_color(color.as_deref())?;
        }
        AiIrOp::DuplicateStyle {
            source_style_id,
            target_style_id,
            font_size_pt,
            font_weight,
            line_height_pt,
            color,
            ..
        } => {
            check_non_empty("sourceStyleId", source_style_id)?;
            check_non_empty("targetStyleId", target_style_id)?;
            check_opt_range("fontSizePt", *font_size_pt, 5.0, 144.0)?;
            if let Some(w) = font_weight {
                if !(100..=900).contains(w) {
                    return Err(format!("fontWeight must be between 100 and 900 (got {w})"));
                }
            }
            check_opt_range("lineHeightPt", *line_height_pt, 5.0, 200.0)?;
            check_opt_hex_color(color.as_deref())?;
        }
        AiIrOp::DeleteStyle { style_id } => {
            check_non_empty("styleId", style_id)?;
            if style_id.trim() == "default-body" {
                return Err("Cannot delete built-in style 'default-body'".to_string());
            }
        }
        AiIrOp::FindAndReplace {
            find,
            is_regex,
            max_replacements,
            ..
        } => {
            check_non_empty("find", find)?;
            if *is_regex == Some(true) {
                regex::RegexBuilder::new(find)
                    .size_limit(256 * 1024)
                    .build()
                    .map_err(|e| format!("Invalid find regex: {e}"))?;
            }
            if let Some(max) = max_replacements {
                if !(1..=10_000).contains(max) {
                    return Err(format!(
                        "maxReplacements must be between 1 and 10000 (got {max})"
                    ));
                }
            }
        }
        AiIrOp::VocalizeParagraph { .. } => {}
        AiIrOp::TranslateParagraph {
            para_id, direction, ..
        } => {
            check_non_empty("paraId", para_id)?;
            check_enum("direction", direction, &["he_to_en", "en_to_he"])?;
        }
        AiIrOp::ApplyTextSpanStyle {
            para_id,
            match_text,
            font_size_pt,
            font_weight,
            tracking_em,
            color,
            ..
        } => {
            check_non_empty("paraId", para_id)?;
            check_non_empty("matchText", match_text)?;
            check_opt_range("fontSizePt", *font_size_pt, 5.0, 72.0)?;
            if let Some(w) = font_weight {
                if !(100..=900).contains(w) {
                    return Err(format!("fontWeight must be between 100 and 900 (got {w})"));
                }
            }
            check_opt_range("trackingEm", *tracking_em, -0.2, 0.5)?;
            check_opt_hex_color(color.as_deref())?;
        }
        AiIrOp::SetSidenoteMarginSide { side } => {
            check_enum("side", side, &["outer", "spine", "right", "left"])?;
        }
        AiIrOp::AssignMasterPage {
            master_page_id,
            section_index,
            ..
        } => {
            check_non_empty("masterPageId", master_page_id)?;
            if let Some(idx) = section_index {
                if *idx > 500 {
                    return Err(format!("sectionIndex must be <= 500 (got {idx})"));
                }
            }
        }
        AiIrOp::SetSectionProperties {
            section_index,
            columns,
            column_gutter_pt,
            ..
        } => {
            if let Some(idx) = section_index {
                if *idx > 500 {
                    return Err(format!("sectionIndex must be <= 500 (got {idx})"));
                }
            }
            if let Some(c) = columns {
                if !(1..=6).contains(c) {
                    return Err(format!("columns must be between 1 and 6 (got {c})"));
                }
            }
            check_opt_range("columnGutterPt", *column_gutter_pt, 0.0, 48.0)?;
        }
        AiIrOp::SetCoverAndFrontmatter { cover_binding, .. } => {
            check_opt_enum("coverBinding", cover_binding.as_deref(), COVER_BINDINGS)?;
        }
        AiIrOp::DeleteGrepRule { id } | AiIrOp::ToggleGrepRule { id, .. } => {
            check_non_empty("id", id)?;
        }
        AiIrOp::AddPreflightWaiver { code, .. } => {
            check_non_empty("code", code)?;
        }
        AiIrOp::SetGematriaFormat { format } => {
            check_enum("format", format, &["standard", "with-geresh", "talmudic"])?;
        }
        AiIrOp::SetCommentarySyncMode { mode } => {
            check_enum("mode", mode, &["continuous", "dibur_hamatchil", "manual"])?;
        }
        AiIrOp::AddAnchor {
            primary_para_id,
            commentary_flow_id,
            commentary_para_id,
            ..
        } => {
            check_non_empty("primaryParaId", primary_para_id)?;
            check_non_empty("commentaryFlowId", commentary_flow_id)?;
            check_non_empty("commentaryParaId", commentary_para_id)?;
        }
        AiIrOp::ClearAnchors { .. } => {}
        AiIrOp::InsertParagraphsBatch { paragraphs, .. } => {
            if paragraphs.is_empty() {
                return Err("insert_paragraphs_batch requires at least one paragraph".to_string());
            }
            if paragraphs.len() > 500 {
                return Err("insert_paragraphs_batch exceeds 500 paragraphs per action".to_string());
            }
            for p in paragraphs {
                check_non_empty("text", &p.text)?;
            }
        }
        AiIrOp::ReplaceFlowContent {
            flow_id,
            paragraphs,
        } => {
            check_non_empty("flowId", flow_id)?;
            if paragraphs.len() > 500 {
                return Err("replace_flow_content exceeds 500 paragraphs per action".to_string());
            }
            for p in paragraphs {
                check_non_empty("text", &p.text)?;
            }
        }
        AiIrOp::SetLayoutTemplatePreset {
            template_type,
            page_preset,
            ..
        } => {
            check_enum("templateType", template_type, TEMPLATES)?;
            check_opt_enum("pagePreset", page_preset.as_deref(), PAGE_PRESETS)?;
        }
        AiIrOp::ApplySpanStyle {
            pattern,
            font_size_pt,
            font_weight,
            color,
            ..
        } => {
            check_non_empty("pattern", pattern)?;
            if pattern.chars().count() > 256 {
                return Err("pattern exceeds 256 characters".to_string());
            }
            regex::RegexBuilder::new(pattern)
                .size_limit(200_000)
                .build()
                .map_err(|e| format!("Invalid regex pattern '{pattern}': {e}"))?;
            check_opt_range("fontSizePt", *font_size_pt, 5.0, 72.0)?;
            if let Some(w) = font_weight {
                if !(100..=900).contains(w) {
                    return Err(format!("fontWeight must be between 100 and 900 (got {w})"));
                }
            }
            check_opt_hex_color(color.as_deref())?;
        }
    }
    Ok(())
}

/// Strips reasoning tags emitted by local thinking models (`<think>...</think>`, `<reasoning>...</reasoning>`, `<thought>...</thought>`).
pub fn strip_reasoning_blocks(raw: &str) -> String {
    let mut out = raw.to_string();
    for tag in ["think", "reasoning", "thought"] {
        let open = format!("<{tag}>");
        let close = format!("</{tag}>");
        loop {
            let lower = out.to_ascii_lowercase();
            let Some(start) = lower.find(&open) else {
                break;
            };
            if let Some(rel_end) = lower[start + open.len()..].find(&close) {
                let end = start + open.len() + rel_end + close.len();
                out.replace_range(start..end, "");
            } else {
                out.truncate(start);
                break;
            }
        }
    }
    out.trim().to_string()
}

/// Scans `input` for balanced top-level JSON objects while respecting strings and escapes.
fn find_balanced_json_objects(input: &str) -> Vec<&str> {
    let bytes = input.as_bytes();
    let mut objects = Vec::new();
    let mut i = 0;

    while i < bytes.len() {
        if bytes[i] == b'{' {
            let start = i;
            let mut depth = 0usize;
            let mut in_str = false;
            let mut escaped = false;
            let mut j = i;
            while j < bytes.len() {
                let b = bytes[j];
                if in_str {
                    if escaped {
                        escaped = false;
                    } else if b == b'\\' {
                        escaped = true;
                    } else if b == b'"' {
                        in_str = false;
                    }
                } else if b == b'"' {
                    in_str = true;
                } else if b == b'{' {
                    depth += 1;
                } else if b == b'}' {
                    depth = depth.saturating_sub(1);
                    if depth == 0 {
                        objects.push(&input[start..=j]);
                        i = j;
                        break;
                    }
                }
                j += 1;
            }
            if depth != 0 {
                break;
            }
        }
        i += 1;
    }

    objects
}

/// Extracts the most likely IR JSON object from raw model output.
/// Handles thinking blocks, markdown fences (including with surrounding prose),
/// and prose that contains braces outside the JSON payload.
pub fn extract_json_object(raw: &str) -> Result<String, String> {
    let cleaned = strip_reasoning_blocks(raw);
    if cleaned.is_empty() {
        return Err("AI returned empty output instead of an IR JSON plan.".to_string());
    }

    let mut candidates: Vec<&str> = Vec::new();

    // Collect any fenced markdown block bodies first.
    let mut search = cleaned.as_str();
    while let Some(fence_start) = search.find("```") {
        let after_ticks = &search[fence_start + 3..];
        let body_start = after_ticks.find('\n').map(|idx| idx + 1).unwrap_or(0);
        let after_header = &after_ticks[body_start..];
        if let Some(fence_end) = after_header.find("```") {
            let block = after_header[..fence_end].trim();
            if !block.is_empty() {
                candidates.push(block);
            }
            search = &after_header[fence_end + 3..];
        } else {
            let block = after_header.trim();
            if !block.is_empty() {
                candidates.push(block);
            }
            break;
        }
    }

    candidates.push(cleaned.as_str());

    let mut first_valid_obj: Option<String> = None;
    for candidate in candidates {
        for slice in find_balanced_json_objects(candidate) {
            if let Ok(val) = serde_json::from_str::<Value>(slice) {
                if val.is_object() {
                    if val.get("actions").is_some_and(|a| a.is_array()) {
                        return Ok(slice.to_string());
                    }
                    if first_valid_obj.is_none() {
                        first_valid_obj = Some(slice.to_string());
                    }
                }
            }
        }
    }

    if let Some(obj) = first_valid_obj {
        return Ok(obj);
    }

    if !cleaned.contains('{') {
        return Err("AI response did not contain a JSON object.".to_string());
    }
    Err("AI response did not contain a valid closed JSON object.".to_string())
}

fn op_name(op: &AiIrOp) -> &'static str {
    match op {
        AiIrOp::SetPageSize { .. } => "set_page_size",
        AiIrOp::SetMargins { .. } => "set_margins",
        AiIrOp::SetColumns { .. } => "set_columns",
        AiIrOp::SetBindingRight { .. } => "set_binding_right",
        AiIrOp::SetBaselineGrid { .. } => "set_baseline_grid",
        AiIrOp::SetFrameGeometry { .. } => "set_frame_geometry",
        AiIrOp::SetTemplate { .. } => "set_template",
        AiIrOp::SetTypographyPolicy { .. } => "set_typography_policy",
        AiIrOp::SetJustification { .. } => "set_justification",
        AiIrOp::SetMasoreticOptions { .. } => "set_masoretic_options",
        AiIrOp::SetPageNumbering { .. } => "set_page_numbering",
        AiIrOp::SetRunningHeader { .. } => "set_running_header",
        AiIrOp::SetFootnotes { .. } => "set_footnotes",
        AiIrOp::ConfigureFootnoteApparatus { .. } => "configure_footnote_apparatus",
        AiIrOp::UpdateStyle { .. } => "update_style",
        AiIrOp::ApplyParagraphStyle { .. } => "apply_paragraph_style",
        AiIrOp::SetDropCap { .. } => "set_drop_cap",
        AiIrOp::SetParagraphBreak { .. } => "set_paragraph_break",
        AiIrOp::SetGrepRule { .. } => "set_grep_rule",
        AiIrOp::SetDocumentTitle { .. } => "set_document_title",
        AiIrOp::ReplaceParagraphText { .. } => "replace_paragraph_text",
        AiIrOp::InsertParagraph { .. } => "insert_paragraph",
        AiIrOp::DeleteParagraph { .. } => "delete_paragraph",
        AiIrOp::MoveParagraph { .. } => "move_paragraph",
        AiIrOp::AddFlow { .. } => "add_flow",
        AiIrOp::SetActiveFlow { .. } => "set_active_flow",
        AiIrOp::RunTextCleanup { .. } => "run_text_cleanup",
        AiIrOp::InsertDedicationPage { .. } => "insert_dedication_page",
        AiIrOp::InsertDividerPage { .. } => "insert_divider_page",
        AiIrOp::InsertToc { .. } => "insert_toc",
        AiIrOp::InsertTorahIndex { .. } => "insert_torah_index",
        AiIrOp::SetMasterPage { .. } => "set_master_page",
        AiIrOp::SetParagraphStyleId { .. } => "set_paragraph_style_id",
        AiIrOp::BatchApplyParagraphStyle { .. } => "batch_apply_paragraph_style",
        AiIrOp::DuplicateStyle { .. } => "duplicate_style",
        AiIrOp::DeleteStyle { .. } => "delete_style",
        AiIrOp::FindAndReplace { .. } => "find_and_replace",
        AiIrOp::VocalizeParagraph { .. } => "vocalize_paragraph",
        AiIrOp::TranslateParagraph { .. } => "translate_paragraph",
        AiIrOp::ApplyTextSpanStyle { .. } => "apply_text_span_style",
        AiIrOp::SetSidenoteMarginSide { .. } => "set_sidenote_margin_side",
        AiIrOp::AssignMasterPage { .. } => "assign_master_page",
        AiIrOp::SetSectionProperties { .. } => "set_section_properties",
        AiIrOp::SetCoverAndFrontmatter { .. } => "set_cover_and_frontmatter",
        AiIrOp::DeleteGrepRule { .. } => "delete_grep_rule",
        AiIrOp::ToggleGrepRule { .. } => "toggle_grep_rule",
        AiIrOp::AddPreflightWaiver { .. } => "add_preflight_waiver",
        AiIrOp::SetGematriaFormat { .. } => "set_gematria_format",
        AiIrOp::SetCommentarySyncMode { .. } => "set_commentary_sync_mode",
        AiIrOp::AddAnchor { .. } => "add_anchor",
        AiIrOp::ClearAnchors { .. } => "clear_anchors",
        AiIrOp::InsertParagraphsBatch { .. } => "insert_paragraphs_batch",
        AiIrOp::ReplaceFlowContent { .. } => "replace_flow_content",
        AiIrOp::SetLayoutTemplatePreset { .. } => "set_layout_template_preset",
        AiIrOp::ApplySpanStyle { .. } => "apply_span_style",
    }
}

type FlowParagraphRefs = (std::collections::HashSet<String>, bool);
type SnapshotRefs = (
    std::collections::HashSet<String>,
    std::collections::HashMap<String, FlowParagraphRefs>,
    std::collections::HashSet<String>,
    Option<String>,
);

fn collect_snapshot_refs(snapshot: &Value) -> SnapshotRefs {
    use std::collections::{HashMap, HashSet};

    let mut flow_ids = HashSet::new();
    let mut para_ids: HashMap<String, (HashSet<String>, bool)> = HashMap::new();
    let mut style_ids = HashSet::new();
    let active_flow = snapshot
        .get("activeFlowId")
        .and_then(|v| v.as_str())
        .map(|s| s.to_string());

    // UI snapshot shape: flows.{flowId}.{paragraphCount, paragraphs:[{id}]}
    if let Some(flows_obj) = snapshot.get("flows").and_then(|v| v.as_object()) {
        for (fid, info) in flows_obj {
            flow_ids.insert(fid.clone());
            let total = info
                .get("paragraphCount")
                .and_then(|v| v.as_u64())
                .unwrap_or(0) as usize;
            let mut ids = HashSet::new();
            let mut listed = 0usize;
            if let Some(arr) = info.get("paragraphs").and_then(|v| v.as_array()) {
                listed = arr.len();
                for p in arr {
                    if let Some(pid) = p.get("id").and_then(|v| v.as_str()) {
                        ids.insert(pid.to_string());
                    }
                }
            }
            let is_complete = total <= listed;
            para_ids.insert(fid.clone(), (ids, is_complete));
        }
    }

    // DocumentRoot snapshot shape: sections[].flows[].{flowId, paragraphCount, paragraphs:[{id}]}
    if let Some(sections) = snapshot.get("sections").and_then(|v| v.as_array()) {
        for sec in sections {
            if let Some(flows) = sec.get("flows").and_then(|v| v.as_array()) {
                for f in flows {
                    let Some(fid) = f.get("flowId").and_then(|v| v.as_str()) else {
                        continue;
                    };
                    flow_ids.insert(fid.to_string());
                    let total = f
                        .get("paragraphCount")
                        .and_then(|v| v.as_u64())
                        .unwrap_or(0) as usize;
                    let entry = para_ids
                        .entry(fid.to_string())
                        .or_insert_with(|| (HashSet::new(), true));
                    let mut listed = 0usize;
                    if let Some(arr) = f.get("paragraphs").and_then(|v| v.as_array()) {
                        listed = arr.len();
                        for p in arr {
                            if let Some(pid) = p.get("id").and_then(|v| v.as_str()) {
                                entry.0.insert(pid.to_string());
                            }
                        }
                    }
                    if total > listed {
                        entry.1 = false;
                    }
                }
            }
        }
    }

    // Styles can be an object map (UI snapshot) or array (DocumentRoot snapshot).
    if let Some(styles_obj) = snapshot.get("styles").and_then(|v| v.as_object()) {
        for sid in styles_obj.keys() {
            style_ids.insert(sid.clone());
        }
    } else if let Some(styles_arr) = snapshot.get("styles").and_then(|v| v.as_array()) {
        for st in styles_arr {
            if let Some(sid) = st.get("id").and_then(|v| v.as_str()) {
                style_ids.insert(sid.to_string());
            }
        }
    }

    (flow_ids, para_ids, style_ids, active_flow)
}

fn check_snapshot_warnings(actions: &[AiIrOp], snapshot: &Value) -> Vec<IrWarning> {
    let (mut flow_ids, para_ids, mut style_ids, active_flow) = collect_snapshot_refs(snapshot);
    let mut warnings = Vec::new();
    let has_flows_info = !flow_ids.is_empty();
    let has_styles_info = !style_ids.is_empty();

    let check_para_ref = |warnings: &mut Vec<IrWarning>,
                          idx: usize,
                          op: &str,
                          flow_opt: Option<&str>,
                          para_id: &str,
                          flow_ids: &std::collections::HashSet<String>| {
        let target_flow = flow_opt
            .map(|s| s.trim())
            .filter(|s| !s.is_empty())
            .or(active_flow.as_deref());
        let Some(fid) = target_flow else {
            return;
        };
        if has_flows_info && !flow_ids.contains(fid) {
            warnings.push(IrWarning {
                index: idx,
                op: op.to_string(),
                message: format!("Flow '{fid}' was not found in the current document snapshot."),
            });
            return;
        }
        if let Some((ids, is_complete)) = para_ids.get(fid) {
            if *is_complete && !ids.contains(para_id) {
                warnings.push(IrWarning {
                    index: idx,
                    op: op.to_string(),
                    message: format!("Paragraph '{para_id}' was not found in flow '{fid}'."),
                });
            }
        }
    };

    for (idx, op) in actions.iter().enumerate() {
        match op {
            AiIrOp::AddFlow { flow_id, .. } => {
                flow_ids.insert(flow_id.clone());
            }
            AiIrOp::UpdateStyle { style_id, .. } => {
                style_ids.insert(style_id.clone());
            }
            AiIrOp::SetActiveFlow { flow_id } => {
                if has_flows_info && !flow_ids.contains(flow_id) {
                    warnings.push(IrWarning {
                        index: idx,
                        op: op_name(op).to_string(),
                        message: format!("Flow '{flow_id}' does not exist in snapshot."),
                    });
                }
            }
            AiIrOp::ApplyParagraphStyle {
                flow_id, para_id, ..
            }
            | AiIrOp::SetDropCap {
                flow_id, para_id, ..
            }
            | AiIrOp::SetParagraphBreak {
                flow_id, para_id, ..
            }
            | AiIrOp::ReplaceParagraphText {
                flow_id, para_id, ..
            }
            | AiIrOp::DeleteParagraph { flow_id, para_id }
            | AiIrOp::MoveParagraph {
                flow_id, para_id, ..
            } => {
                check_para_ref(
                    &mut warnings,
                    idx,
                    op_name(op),
                    flow_id.as_deref(),
                    para_id,
                    &flow_ids,
                );
            }
            AiIrOp::InsertParagraph {
                flow_id, style_id, ..
            } => {
                if has_flows_info {
                    if let Some(fid) = flow_id.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
                        if !flow_ids.contains(fid) {
                            warnings.push(IrWarning {
                                index: idx,
                                op: op_name(op).to_string(),
                                message: format!("Target flow '{fid}' does not exist in snapshot."),
                            });
                        }
                    }
                }
                if has_styles_info {
                    if let Some(sid) = style_id.as_deref().map(str::trim).filter(|s| !s.is_empty())
                    {
                        if !style_ids.contains(sid) {
                            warnings.push(IrWarning {
                                index: idx,
                                op: op_name(op).to_string(),
                                message: format!("Style '{sid}' was not found in snapshot styles."),
                            });
                        }
                    }
                }
            }
            _ => {}
        }
    }

    warnings
}

/// Parses and validates an AI IR JSON plan against `tok_ai_capabilities.json` rules
/// and optionally cross-checks references against a document snapshot.
pub fn validate_ir_plan_with_snapshot(
    raw_response: &str,
    snapshot: Option<&Value>,
) -> Result<AiIrValidationResult, String> {
    let json_str = extract_json_object(raw_response)?;
    let root: Value =
        serde_json::from_str(&json_str).map_err(|e| format!("Invalid IR JSON syntax: {e}"))?;

    let summary = root
        .get("summary")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .trim()
        .to_string();

    let actions_arr = root
        .get("actions")
        .and_then(|v| v.as_array())
        .ok_or_else(|| "IR JSON plan is missing an 'actions' array.".to_string())?;

    if actions_arr.len() > MAX_IR_ACTIONS {
        return Err(format!(
            "IR plan contains {} actions, exceeding the maximum of {MAX_IR_ACTIONS}.",
            actions_arr.len()
        ));
    }

    let mut accepted_actions = Vec::new();
    let mut rejected_actions = Vec::new();

    for (index, item) in actions_arr.iter().enumerate() {
        match serde_json::from_value::<AiIrOp>(item.clone()) {
            Ok(parsed) => match validate_ir_op(&parsed) {
                Ok(()) => accepted_actions.push(parsed),
                Err(reason) => rejected_actions.push(RejectedIrAction {
                    index,
                    reason,
                    raw: item.clone(),
                }),
            },
            Err(err) => rejected_actions.push(RejectedIrAction {
                index,
                reason: err.to_string(),
                raw: item.clone(),
            }),
        }
    }

    let warnings = snapshot
        .map(|snap| check_snapshot_warnings(&accepted_actions, snap))
        .unwrap_or_default();

    Ok(AiIrValidationResult {
        summary,
        accepted_actions,
        rejected_actions,
        warnings,
        raw_json: json_str,
    })
}

/// Parses and validates an AI IR JSON plan against `tok_ai_capabilities.json` rules.
pub fn validate_ir_plan(raw_response: &str) -> Result<AiIrValidationResult, String> {
    validate_ir_plan_with_snapshot(raw_response, None)
}

/// Builds a targeted repair prompt instructing the model to fix invalid JSON or rejected IR actions.
pub fn build_ir_repair_prompt(
    previous_output: &str,
    parse_error: Option<&str>,
    rejected: &[RejectedIrAction],
) -> String {
    let mut details = String::new();
    if let Some(err) = parse_error {
        details.push_str(&format!("- JSON/schema error: {err}\n"));
    }
    for r in rejected {
        details.push_str(&format!("- Action #{}: {}\n", r.index, r.reason));
    }
    let prev_snippet: String = previous_output.chars().take(4_000).collect();
    format!(
        "Your previous IR response failed validation:\n{details}\n\
         Previous response:\n{prev_snippet}\n\n\
         Return a corrected JSON object matching {{\"summary\": string, \"actions\": [...]}} \
         using ONLY valid operations, parameter names, enums, and ranges from the capability manifest. \
         Output raw JSON only with no markdown fences or explanation."
    )
}

/// Validates and normalizes an optional screenshot data URL or raw base64 PNG/JPEG/WebP payload.
pub fn normalize_screenshot_base64(raw: Option<&str>) -> Result<Option<(String, String)>, String> {
    let Some(input) = raw.map(|s| s.trim()).filter(|s| !s.is_empty()) else {
        return Ok(None);
    };

    let (mime, b64) = if let Some(rest) = input.strip_prefix("data:") {
        let Some((header, data)) = rest.split_once(";base64,") else {
            return Err("Screenshot data URL must use base64 encoding.".to_string());
        };
        let mime = header.trim().to_ascii_lowercase();
        if mime != "image/png" && mime != "image/jpeg" && mime != "image/webp" {
            return Err(format!(
                "Unsupported screenshot MIME type '{mime}'. Expected image/png, image/jpeg, or image/webp."
            ));
        }
        (mime, data.trim())
    } else {
        ("image/png".to_string(), input)
    };

    if b64.is_empty() {
        return Ok(None);
    }
    if b64.len() > MAX_SCREENSHOT_BASE64_LEN {
        return Err("Screenshot exceeds the 4 MB base64 limit.".to_string());
    }
    if !b64
        .chars()
        .all(|c| c.is_ascii_alphanumeric() || matches!(c, '+' | '/' | '=' | '\n' | '\r'))
    {
        return Err("Screenshot base64 payload contains invalid characters.".to_string());
    }

    let clean_b64: String = b64.chars().filter(|c| !c.is_whitespace()).collect();
    Ok(Some((mime, clean_b64)))
}

/// Builds the system and user prompts containing the TypesetOK capability manifest JSON
/// (full or compact) and the current document snapshot JSON, with an optional extra directive.
pub fn build_ir_prompts_with_options_and_mode(
    user_prompt: &str,
    document_snapshot: &Value,
    language: Option<&str>,
    has_screenshot: bool,
    extra_directive: Option<&str>,
    compact_manifest: bool,
) -> Result<(String, String), String> {
    let trimmed_prompt = user_prompt.trim();
    if trimmed_prompt.is_empty() {
        return Err("User request prompt is empty.".to_string());
    }
    if trimmed_prompt.chars().count() > MAX_PROMPT_CHARS {
        return Err(format!(
            "Prompt exceeds maximum length of {MAX_PROMPT_CHARS} characters."
        ));
    }

    let snapshot_json = serde_json::to_string_pretty(document_snapshot)
        .map_err(|e| format!("Failed to serialize document snapshot: {e}"))?;
    if snapshot_json.chars().count() > MAX_SNAPSHOT_CHARS {
        return Err(format!(
            "Document snapshot exceeds maximum size of {MAX_SNAPSHOT_CHARS} characters."
        ));
    }

    let summary_lang = match language.map(|s| s.trim().to_ascii_lowercase()).as_deref() {
        Some("en") => "English",
        _ => "Hebrew",
    };

    let vision_note = if has_screenshot {
        "A screenshot of the current active page is attached. Use it to judge visual balance, margins, density, headers, and typography."
    } else {
        "No page screenshot is attached; base your plan on the document snapshot JSON."
    };

    let extra_block = extra_directive
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(|s| {
            let capped: String = s.chars().take(1_500).collect();
            format!("\n\nUSER HOUSE STYLE / EXTRA DIRECTIVES:\n{capped}")
        })
        .unwrap_or_default();

    let manifest_text = if compact_manifest {
        build_compact_capabilities_json()
    } else {
        AI_CAPABILITIES_JSON.to_string()
    };

    let system_prompt = format!(
        "You are the typesetting planner inside TypesetOK.\n\
         Your job is to translate the user's request into a strict JSON action plan using ONLY the operations in the capability manifest below.\n\
         Rules:\n\
         - Output ONLY a valid JSON object matching {{\"summary\": string, \"actions\": [...]}}. No prose, no markdown fences.\n\
         - Write \"summary\" concisely in {summary_lang}.\n\
         - Use only ops and parameter names/ranges listed in the manifest.\n\
         - Reuse real styleId, flowId, paraId, masterPageId, and fontFamily values from the current document snapshot.\n\
         - For set_grep_rule, batch_apply_paragraph_style, and find_and_replace regexes, ensure valid Rust/RE2 regex (no lookahead/backreferences).\n\
         - Prefer bulk ops (batch_apply_paragraph_style, find_and_replace) when editing many paragraphs.\n\
         - Preserve sacred names, nikud, and author text unless the user explicitly asks to edit text.\n\
         - Prefer minimal, coherent, high-craft Hebrew book typography changes.\n\
         - {vision_note}{extra_block}\n\n\
         CAPABILITY MANIFEST (JSON):\n{manifest_text}"
    );

    let user_message = format!(
        "CURRENT DOCUMENT STATE (JSON):\n{snapshot_json}\n\nUSER REQUEST:\n{trimmed_prompt}"
    );

    Ok((system_prompt, user_message))
}

/// Builds the system and user prompts containing the full TypesetOK capability manifest JSON
/// and the current document snapshot JSON, with an optional user-configured extra directive.
pub fn build_ir_prompts_with_options(
    user_prompt: &str,
    document_snapshot: &Value,
    language: Option<&str>,
    has_screenshot: bool,
    extra_directive: Option<&str>,
) -> Result<(String, String), String> {
    build_ir_prompts_with_options_and_mode(
        user_prompt,
        document_snapshot,
        language,
        has_screenshot,
        extra_directive,
        false,
    )
}

/// Builds the system and user prompts containing the full TypesetOK capability manifest JSON
/// and the current document snapshot JSON.
pub fn build_ir_prompts(
    user_prompt: &str,
    document_snapshot: &Value,
    language: Option<&str>,
    has_screenshot: bool,
) -> Result<(String, String), String> {
    build_ir_prompts_with_options(
        user_prompt,
        document_snapshot,
        language,
        has_screenshot,
        None,
    )
}

/// Builds a compact JSON snapshot directly from a canonical `DocumentRoot` (used by MCP/CLI agents).
pub fn snapshot_document_root(root: &DocumentRoot) -> Value {
    let styles: Vec<Value> = root
        .paragraph_styles
        .iter()
        .map(|s| {
            json!({
                "id": s.id,
                "name": s.name,
                "fontFamily": s.font_family,
                "fontSizePt": s.font_size_pt,
                "fontWeight": s.font_weight,
                "lineHeightPt": s.line_height_pt,
                "alignment": format!("{:?}", s.alignment),
            })
        })
        .collect();

    let sections: Vec<Value> = root
        .sections
        .iter()
        .map(|sec| {
            let flows: Vec<Value> = sec
                .flows
                .iter()
                .map(|f| {
                    let paras: Vec<Value> = f
                        .paragraphs
                        .iter()
                        .take(20)
                        .map(|p| {
                            let preview: String = p.text.chars().take(160).collect();
                            let suffix = if p.text.chars().count() > 160 {
                                "..."
                            } else {
                                ""
                            };
                            json!({
                                "id": p.id.to_string(),
                                "styleId": p.style_id,
                                "textPreview": format!("{preview}{suffix}"),
                            })
                        })
                        .collect();
                    json!({
                        "flowId": f.id.0,
                        "flowType": format!("{:?}", f.flow_type),
                        "paragraphCount": f.paragraphs.len(),
                        "paragraphs": paras,
                    })
                })
                .collect();
            json!({
                "id": sec.id.to_string(),
                "title": sec.name,
                "flows": flows,
            })
        })
        .collect();

    let mut headings_outline: Vec<Value> = Vec::new();
    for sec in &root.sections {
        for f in &sec.flows {
            for p in &f.paragraphs {
                let is_heading = p.heading_level.is_some()
                    || p.style_id.to_ascii_lowercase().contains("heading")
                    || p.style_id.to_ascii_lowercase().contains("title");
                if is_heading && headings_outline.len() < 80 {
                    let preview: String = p.text.chars().take(100).collect();
                    headings_outline.push(json!({
                        "flowId": f.id.0,
                        "paraId": p.id.to_string(),
                        "styleId": p.style_id,
                        "text": preview,
                    }));
                }
            }
        }
    }

    json!({
        "title": root.metadata.title,
        "author": root.metadata.author,
        "sectionCount": root.sections.len(),
        "settings": root.metadata.document_settings,
        "runningHeader": root.running_header,
        "headingsOutline": headings_outline,
        "footnoteApparatusCount": root.footnote_apparatuses.len(),
        "footnoteApparatuses": root.footnote_apparatuses.iter().map(|a| json!({
            "id": a.id,
            "title": a.title,
            "columns": a.columns,
            "fontSizePt": a.font_size_pt,
            "placement": format!("{:?}", a.placement),
        })).collect::<Vec<_>>(),
        "grepRuleCount": root.grep_rules.len(),
        "grepRules": root.grep_rules.iter().map(|g| json!({
            "id": g.id,
            "name": g.name,
            "pattern": g.pattern,
            "enabled": g.enabled,
        })).collect::<Vec<_>>(),
        "masterPages": root.master_pages.iter().map(|m| json!({
            "id": m.id,
            "name": m.name,
            "basedOn": m.based_on,
            "columns": m.columns,
        })).collect::<Vec<_>>(),
        "styles": styles,
        "sections": sections,
    })
}

fn ensure_doc_settings_obj(root: &mut DocumentRoot) -> &mut serde_json::Map<String, Value> {
    if !root
        .metadata
        .document_settings
        .as_ref()
        .is_some_and(|v| v.is_object())
    {
        root.metadata.document_settings = Some(json!({}));
    }
    root.metadata
        .document_settings
        .as_mut()
        .and_then(|v| v.as_object_mut())
        .unwrap()
}

fn parse_alignment(raw: &str) -> Option<TextAlignment> {
    match raw {
        "Right" => Some(TextAlignment::Right),
        "Left" => Some(TextAlignment::Left),
        "Center" => Some(TextAlignment::Center),
        "Justified" => Some(TextAlignment::Justified),
        "JustifiedAll" => Some(TextAlignment::JustifiedAll),
        "InvertedGoblet" => Some(TextAlignment::InvertedGoblet),
        _ => None,
    }
}

fn parse_direction(raw: &str) -> Option<Progression> {
    match raw {
        "Rtl" => Some(Progression::Rtl),
        "Ltr" => Some(Progression::Ltr),
        _ => None,
    }
}

fn parse_header_rule(raw: &str, static_text: Option<&str>) -> Option<HeaderExtractionRule> {
    match raw {
        "Static" => Some(HeaderExtractionRule::Static(
            static_text.unwrap_or("").to_string(),
        )),
        "DocumentTitle" => Some(HeaderExtractionRule::DocumentTitle),
        "CurrentSectionTitle" => Some(HeaderExtractionRule::CurrentSectionTitle),
        "FirstMarkerOnPage" => Some(HeaderExtractionRule::FirstMarkerOnPage),
        "LastMarkerOnPage" => Some(HeaderExtractionRule::LastMarkerOnPage),
        "FirstAndLastMarkerRange" => Some(HeaderExtractionRule::FirstAndLastMarkerRange {
            separator: " – ".to_string(),
        }),
        _ => None,
    }
}

fn parse_folio_pos(raw: &str) -> Option<HeaderFolioPosition> {
    match raw {
        "OuterMargin" => Some(HeaderFolioPosition::OuterMargin),
        "InnerSpine" => Some(HeaderFolioPosition::InnerSpine),
        "Centered" => Some(HeaderFolioPosition::Centered),
        "Omit" => Some(HeaderFolioPosition::Omit),
        _ => None,
    }
}

fn find_flow_mut<'a>(root: &'a mut DocumentRoot, flow_id: Option<&str>) -> Option<&'a mut Flow> {
    let target = flow_id.map(|s| s.trim()).filter(|s| !s.is_empty());
    if let Some(fid) = target {
        for (si, sec) in root.sections.iter().enumerate() {
            if let Some(fi) = sec.flows.iter().position(|fl| fl.id.0 == fid) {
                return Some(&mut root.sections[si].flows[fi]);
            }
        }
        return None;
    }
    root.sections.first_mut().and_then(|s| s.main_flow_mut())
}

fn collapse_redundant_spaces(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    let mut prev_space = false;
    for ch in input.chars() {
        if ch == ' ' || ch == '\t' {
            if !prev_space {
                out.push(' ');
                prev_space = true;
            }
        } else {
            out.push(ch);
            prev_space = false;
        }
    }
    out.trim().to_string()
}

fn fix_hebrew_gershayim(input: &str) -> String {
    let chars: Vec<char> = input.chars().collect();
    let mut out = String::with_capacity(input.len());
    for i in 0..chars.len() {
        let ch = chars[i];
        let is_heb = |c: char| ('\u{0590}'..='\u{05FF}').contains(&c);
        if ch == '"' && i > 0 && i + 1 < chars.len() && is_heb(chars[i - 1]) && is_heb(chars[i + 1])
        {
            out.push('\u{05F4}');
        } else if ch == '\''
            && i > 0
            && is_heb(chars[i - 1])
            && (i + 1 == chars.len() || !is_heb(chars[i + 1]))
        {
            out.push('\u{05F3}');
        } else {
            out.push(ch);
        }
    }
    out
}

fn shield_divine_names_in_text(input: &str) -> String {
    const NAMES: &[&str] = &[
        "\u{05D9}\u{05D4}\u{05D5}\u{05D4}",
        "\u{05D0}\u{05DC}\u{05D4}\u{05D9}\u{05DD}",
        "\u{05D0}\u{05DC}\u{05D5}\u{05D4}\u{05D9}\u{05DD}",
        "\u{05D0}\u{05D3}\u{05E0}\u{05D9}",
        "\u{05E9}\u{05D3}\u{05D9}",
        "\u{05E6}\u{05D1}\u{05D0}\u{05D5}\u{05EA}",
    ];
    let mut out = input.to_string();
    for name in NAMES {
        let mut shielded = String::new();
        let mut chars = name.chars().peekable();
        while let Some(c) = chars.next() {
            shielded.push(c);
            if chars.peek().is_some() {
                shielded.push('\u{2060}');
            }
        }
        if out.contains(name) {
            out = out.replace(name, &shielded);
        }
    }
    out
}

/// Applies template defaults (settings, optional margins, flows, and commentary fonts) onto a `DocumentRoot`.
/// Shared by `SetTemplate`, `SetLayoutTemplatePreset`, and headless document creation.
pub fn apply_template_preset_to_root(
    root: &mut DocumentRoot,
    template_type: &str,
    page_preset: Option<&str>,
    apply_default_fonts: bool,
    apply_default_margins: bool,
) {
    let obj = ensure_doc_settings_obj(root);
    obj.insert("templateType".into(), json!(template_type));
    if let Some(pp) = page_preset {
        obj.insert("pageSize".into(), json!(pp));
    }
    if apply_default_margins {
        let (top, bot, ins, out) = match template_type {
            "gemara" | "mikraot" => (18.0, 20.0, 20.0, 16.0),
            _ => (22.0, 22.0, 24.0, 18.0),
        };
        obj.insert("marginTopMm".into(), json!(top));
        obj.insert("marginBottomMm".into(), json!(bot));
        obj.insert("marginInsideMm".into(), json!(ins));
        obj.insert("marginOutsideMm".into(), json!(out));
    }
    if apply_default_fonts && (template_type == "gemara" || template_type == "mikraot") {
        let ensure_style = |styles: &mut Vec<ParagraphStyle>,
                            id: &str,
                            name: &str,
                            font: &str,
                            sz: f32,
                            lh: f32,
                            wt: u16| {
            if let Some(s) = styles.iter_mut().find(|s| s.id == id) {
                s.font_family = font.to_string();
                s.font_size_pt = sz;
                s.line_height_pt = lh;
                s.font_weight = wt;
            } else {
                styles.push(ParagraphStyle {
                    id: id.to_string(),
                    name: name.to_string(),
                    font_family: font.to_string(),
                    font_size_pt: sz,
                    line_height_pt: lh,
                    font_weight: wt,
                    ..Default::default()
                });
            }
        };
        if template_type == "gemara" {
            ensure_style(
                &mut root.paragraph_styles,
                "gemara",
                "גמרא",
                "Frank Ruhl Libre",
                13.0,
                18.0,
                700,
            );
            ensure_style(
                &mut root.paragraph_styles,
                "rashi",
                "רש״י",
                "Noto Rashi Hebrew",
                10.5,
                14.5,
                400,
            );
            ensure_style(
                &mut root.paragraph_styles,
                "tosafot",
                "תוספות",
                "Noto Rashi Hebrew",
                10.0,
                14.0,
                400,
            );
            if let Some(sec) = root.sections.first_mut() {
                sec.layout_kind = Some("tzurat_hadaf".to_string());
                for req in [
                    ("gemara", FlowType::Main),
                    ("rashi", FlowType::CommentA),
                    ("tosafot", FlowType::CommentB),
                ] {
                    if !sec.flows.iter().any(|f| f.id.0 == req.0) {
                        sec.flows.push(Flow::new(FlowId::new(req.0), req.1));
                    }
                }
            }
        } else {
            ensure_style(
                &mut root.paragraph_styles,
                "mikra",
                "מקרא",
                "Frank Ruhl Libre",
                13.5,
                19.0,
                700,
            );
            ensure_style(
                &mut root.paragraph_styles,
                "rashi",
                "רש״י",
                "Noto Rashi Hebrew",
                10.0,
                13.5,
                400,
            );
            ensure_style(
                &mut root.paragraph_styles,
                "ramban",
                "רמב״ן",
                "Noto Rashi Hebrew",
                10.0,
                13.5,
                400,
            );
            if let Some(sec) = root.sections.first_mut() {
                for req in [
                    ("mikra", FlowType::Main),
                    ("rashi", FlowType::CommentA),
                    ("ramban", FlowType::CommentB),
                ] {
                    if !sec.flows.iter().any(|f| f.id.0 == req.0) {
                        sec.flows.push(Flow::new(FlowId::new(req.0), req.1));
                    }
                }
            }
        }
    }
}

/// Creates a new canonical `DocumentRoot` initialized from a template preset.
/// Used by both `tok-desktop` and `tok-cli` MCP `tok_create_document` tools.
pub fn create_document_root_from_template(
    title: &str,
    author: Option<&str>,
    template_type: &str,
    page_size: Option<&str>,
) -> DocumentRoot {
    let mut root = DocumentRoot::new(title);
    if let Some(a) = author.filter(|s| !s.trim().is_empty()) {
        root.metadata.author = a.trim().to_string();
    }
    root.commentary_sync_mode = Some("continuous".to_string());
    if template_type == "gemara" || template_type == "mikraot" {
        if let Some(sec) = root.sections.first_mut() {
            sec.flows.clear();
        }
    }
    apply_template_preset_to_root(
        &mut root,
        template_type,
        page_size,
        true,
        template_type == "gemara" || template_type == "mikraot",
    );
    ensure_doc_settings_obj(&mut root).insert("commentarySyncMode".into(), json!("continuous"));
    root
}

fn reindex_flow(flow: &mut Flow) {
    for (i, p) in flow.paragraphs.iter_mut().enumerate() {
        p.index = FractionalIndex::new(format!("a{i:05}"));
    }
}

/// Applies validated `AiIrOp` actions directly to a canonical `DocumentRoot`.
/// Used by `tok-cli mcp` and headless automation pipelines.
pub fn apply_ir_to_document_root(root: &mut DocumentRoot, actions: &[AiIrOp]) -> IrApplyReport {
    let mut applied_count = 0usize;
    let mut created_para_ids: Vec<String> = Vec::new();
    let mut failed = Vec::new();

    for (index, op) in actions.iter().enumerate() {
        if let Err(err) = validate_ir_op(op) {
            failed.push(IrApplyFailure { index, reason: err });
            continue;
        }

        let snapshot = root.clone();
        let res: Result<(), String> = (|| {
            match op {
            AiIrOp::SetPageSize {
                preset,
                width_mm,
                height_mm,
            } => {
                let obj = ensure_doc_settings_obj(root);
                if let Some(p) = preset {
                    obj.insert("pageSize".into(), json!(p));
                }
                obj.insert("pageWidthMm".into(), json!(width_mm));
                obj.insert("pageHeightMm".into(), json!(height_mm));
                Ok(())
            }
            AiIrOp::SetMargins {
                top_mm,
                bottom_mm,
                inside_mm,
                outside_mm,
            } => {
                let obj = ensure_doc_settings_obj(root);
                if let Some(v) = top_mm {
                    obj.insert("marginTopMm".into(), json!(v));
                }
                if let Some(v) = bottom_mm {
                    obj.insert("marginBottomMm".into(), json!(v));
                }
                if let Some(v) = inside_mm {
                    obj.insert("marginInsideMm".into(), json!(v));
                }
                if let Some(v) = outside_mm {
                    obj.insert("marginOutsideMm".into(), json!(v));
                }
                Ok(())
            }
            AiIrOp::SetColumns {
                count,
                gap_mm,
                distribution,
                draw_rule,
            } => {
                let obj = ensure_doc_settings_obj(root);
                obj.insert("columns".into(), json!(count));
                if let Some(v) = gap_mm {
                    obj.insert("columnGapMm".into(), json!(v));
                }
                if let Some(v) = distribution {
                    obj.insert("columnDistribution".into(), json!(v));
                }
                if let Some(v) = draw_rule {
                    obj.insert("drawColumnRule".into(), json!(v));
                }
                Ok(())
            }
            AiIrOp::SetBindingRight { enabled } => {
                ensure_doc_settings_obj(root).insert("bindingRight".into(), json!(enabled));
                Ok(())
            }
            AiIrOp::SetBaselineGrid { grid_pt, offset_pt } => {
                let obj = ensure_doc_settings_obj(root);
                obj.insert("baselineGridPt".into(), json!(grid_pt));
                if let Some(v) = offset_pt {
                    obj.insert("baselineOffsetPt".into(), json!(v));
                }
                Ok(())
            }
            AiIrOp::SetFrameGeometry {
                frame_id,
                columns,
                x_pt,
                y_pt,
                width_pt,
                height_pt,
            } => {
                let obj = ensure_doc_settings_obj(root);
                let overrides = obj.entry("frameOverrides").or_insert_with(|| json!({}));
                if let Some(map) = overrides.as_object_mut() {
                    let entry = map
                        .entry(frame_id.clone())
                        .or_insert_with(|| json!({ "id": frame_id }));
                    if let Some(em) = entry.as_object_mut() {
                        if let Some(c) = columns {
                            em.insert("columns".into(), json!(c));
                        }
                        let pt_to_mm = 25.4 / 72.0;
                        if let Some(v) = x_pt {
                            em.insert("xMm".into(), json!(v * pt_to_mm));
                        }
                        if let Some(v) = y_pt {
                            em.insert("yMm".into(), json!(v * pt_to_mm));
                        }
                        if let Some(v) = width_pt {
                            em.insert("widthMm".into(), json!(v * pt_to_mm));
                        }
                        if let Some(v) = height_pt {
                            em.insert("heightMm".into(), json!(v * pt_to_mm));
                        }
                    }
                }
                Ok(())
            }
            AiIrOp::SetTemplate { template_type } => {
                apply_template_preset_to_root(root, template_type, None, true, false);
                Ok(())
            }
            AiIrOp::SetTypographyPolicy {
                optical_margin_enabled,
                masoretic_typography,
                normalize_niqqud,
                hyphenation_policy,
                sacred_proof_enabled,
            } => {
                let obj = ensure_doc_settings_obj(root);
                if let Some(v) = optical_margin_enabled {
                    obj.insert("opticalMarginEnabled".into(), json!(v));
                }
                if let Some(v) = masoretic_typography {
                    obj.insert("masoreticTypography".into(), json!(v));
                }
                if let Some(v) = normalize_niqqud {
                    obj.insert("normalizeNiqqud".into(), json!(v));
                }
                if let Some(v) = hyphenation_policy {
                    obj.insert("hyphenationPolicy".into(), json!(v));
                }
                if let Some(v) = sacred_proof_enabled {
                    obj.insert("sacredProofEnabled".into(), json!(v));
                }
                if let Some(v) = hyphenation_policy {
                    let pol = match v.as_str() {
                        "maqaf" => HyphenationPolicy::MaqafOnly,
                        "morphological" => HyphenationPolicy::MorphologicalSyllabic,
                        _ => HyphenationPolicy::Off,
                    };
                    for st in &mut root.paragraph_styles {
                        st.hyphenation_policy = Some(pol);
                    }
                }
                Ok(())
            }
            AiIrOp::SetJustification {
                tier1_word_spacing,
                tier2_max_stretch_percent,
                tier3_micro_tracking_max,
                tier2_letters,
            } => {
                let obj = ensure_doc_settings_obj(root);
                let j = obj.entry("justification").or_insert_with(|| json!({}));
                if let Some(jm) = j.as_object_mut() {
                    if let Some(v) = tier1_word_spacing {
                        if !*v {
                            jm.insert("tier1WordSpacingMin".into(), json!(100));
                            jm.insert("tier1WordSpacingMax".into(), json!(100));
                        } else {
                            jm.insert("tier1WordSpacingMin".into(), json!(80));
                            jm.insert("tier1WordSpacingMax".into(), json!(130));
                        }
                    }
                    if let Some(v) = tier2_max_stretch_percent {
                        jm.insert("tier2MaxStretchPercent".into(), json!(v));
                        jm.insert("tier2OheltaremMaxStretch".into(), json!(100.0 + v));
                        jm.insert("tier2OheltaremEnabled".into(), json!(*v > 0.0));
                    }
                    if let Some(v) = tier3_micro_tracking_max {
                        jm.insert("tier3MicroTrackingMax".into(), json!(v));
                        jm.insert("tier3MicroTrackingRange".into(), json!(v));
                    }
                    if let Some(v) = tier2_letters {
                        jm.insert("tier2Letters".into(), json!(v));
                        jm.insert("tier2OheltaremLetters".into(), json!(v));
                    }
                }
                Ok(())
            }
            AiIrOp::SetMasoreticOptions {
                contextual_alternates,
                rare_cantillation,
                poetic_accents_emet,
                inverted_nun,
            } => {
                let obj = ensure_doc_settings_obj(root);
                let m = obj.entry("masoreticOptions").or_insert_with(|| json!({}));
                if let Some(mm) = m.as_object_mut() {
                    if let Some(v) = contextual_alternates {
                        mm.insert("contextualAlternates".into(), json!(v));
                    }
                    if let Some(v) = rare_cantillation {
                        mm.insert("rareCantillation".into(), json!(v));
                    }
                    if let Some(v) = poetic_accents_emet {
                        mm.insert("poeticAccentsEmet".into(), json!(v));
                    }
                    if let Some(v) = inverted_nun {
                        mm.insert("invertedNun".into(), json!(v));
                    }
                }
                Ok(())
            }
            AiIrOp::SetPageNumbering {
                enabled,
                method,
                placement,
                start_number,
                font_family,
                font_size_pt,
                color,
                ornament_id,
                ornament_embed_number,
                ornament_width_pt,
                ornament_height_pt,
            } => {
                let obj = ensure_doc_settings_obj(root);
                let pn = obj.entry("pageNumbering").or_insert_with(|| json!({}));
                if let Some(pm) = pn.as_object_mut() {
                    pm.insert("enabled".into(), json!(enabled));
                    if let Some(v) = method {
                        pm.insert("method".into(), json!(v));
                    }
                    if let Some(v) = placement {
                        pm.insert("placement".into(), json!(v));
                    }
                    if let Some(v) = start_number {
                        pm.insert("startNumber".into(), json!(v));
                    }
                    if let Some(v) = font_family {
                        pm.insert("fontFamily".into(), json!(v));
                    }
                    if let Some(v) = font_size_pt {
                        pm.insert("fontSizePt".into(), json!(v));
                    }
                    if let Some(v) = color {
                        pm.insert("color".into(), json!(v));
                    }
                    if let Some(v) = ornament_id {
                        pm.insert("ornamentId".into(), json!(v));
                    }
                    if let Some(v) = ornament_embed_number {
                        pm.insert("ornamentEmbedNumber".into(), json!(v));
                    }
                    if let Some(v) = ornament_width_pt {
                        pm.insert("ornamentWidthPt".into(), json!(v));
                    }
                    if let Some(v) = ornament_height_pt {
                        pm.insert("ornamentHeightPt".into(), json!(v));
                    }
                }
                Ok(())
            }
            AiIrOp::SetRunningHeader {
                enabled,
                recto_rule,
                verso_rule,
                recto_static,
                verso_static,
                recto_folio,
                verso_folio,
                suppress_first_page,
                separator,
            } => {
                if *enabled {
                    let mut cfg = root.running_header.clone().unwrap_or_default();
                    if let Some(r) = recto_rule
                        .as_deref()
                        .and_then(|s| parse_header_rule(s, recto_static.as_deref()))
                    {
                        cfg.recto_rule = r;
                    }
                    if let Some(v) = verso_rule
                        .as_deref()
                        .and_then(|s| parse_header_rule(s, verso_static.as_deref()))
                    {
                        cfg.verso_rule = v;
                    }
                    if let Some(f) = recto_folio.as_deref().and_then(parse_folio_pos) {
                        cfg.recto_folio = f;
                    }
                    if let Some(f) = verso_folio.as_deref().and_then(parse_folio_pos) {
                        cfg.verso_folio = f;
                    }
                    if let Some(s) = suppress_first_page {
                        cfg.suppress_on_first_page_of_section = *s;
                    }
                    root.running_header = Some(cfg);
                } else {
                    root.running_header = None;
                }
                let obj = ensure_doc_settings_obj(root);
                obj.insert("runningHeaderEnabled".into(), json!(enabled));
                let rh = obj.entry("runningHeader").or_insert_with(|| json!({}));
                if let Some(rm) = rh.as_object_mut() {
                    if let Some(v) = recto_rule {
                        rm.insert("rectoRule".into(), json!(v));
                    }
                    if let Some(v) = verso_rule {
                        rm.insert("versoRule".into(), json!(v));
                    }
                    if let Some(v) = recto_static {
                        rm.insert("rectoStatic".into(), json!(v));
                    }
                    if let Some(v) = verso_static {
                        rm.insert("versoStatic".into(), json!(v));
                    }
                    if let Some(v) = recto_folio {
                        rm.insert("rectoFolio".into(), json!(v));
                    }
                    if let Some(v) = verso_folio {
                        rm.insert("versoFolio".into(), json!(v));
                    }
                    if let Some(v) = suppress_first_page {
                        rm.insert("suppressFirstPage".into(), json!(v));
                    }
                    if let Some(v) = separator {
                        rm.insert("separator".into(), json!(v));
                    }
                }
                Ok(())
            }
            AiIrOp::SetFootnotes {
                gap_pt,
                para_gap_pt,
                separator_pct,
                separator_ornament,
            } => {
                let obj = ensure_doc_settings_obj(root);
                if let Some(v) = gap_pt {
                    obj.insert("footnoteGapPt".into(), json!(v));
                }
                if let Some(v) = para_gap_pt {
                    obj.insert("footnoteParaGapPt".into(), json!(v));
                }
                if let Some(v) = separator_pct {
                    obj.insert("footnoteSeparatorPct".into(), json!(v));
                }
                if let Some(v) = separator_ornament {
                    obj.insert("footnoteSeparatorOrnament".into(), json!(v));
                }
                Ok(())
            }
            AiIrOp::ConfigureFootnoteApparatus {
                id,
                title,
                columns,
                column_gap_pt,
                max_band_height_ratio,
                separator_length_ratio,
                font_family,
                font_size_pt,
                line_height_pt,
                placement,
            } => {
                let existing = root.footnote_apparatuses.iter_mut().find(|a| &a.id == id);
                let target = if let Some(a) = existing {
                    a
                } else {
                    let cfg = FootnoteApparatusConfig {
                        id: id.clone(),
                        ..Default::default()
                    };
                    root.footnote_apparatuses.push(cfg);
                    root.footnote_apparatuses.last_mut().unwrap()
                };
                if let Some(v) = title {
                    target.title = Some(v.clone());
                }
                if let Some(v) = columns {
                    target.columns = *v;
                }
                if let Some(v) = column_gap_pt {
                    target.column_gap_pt = *v as f32;
                }
                if let Some(v) = max_band_height_ratio {
                    target.max_band_height_ratio = *v as f32;
                }
                if let Some(v) = separator_length_ratio {
                    target.separator_length_ratio = *v as f32;
                }
                if let Some(v) = font_family {
                    target.font_family = Some(v.clone());
                }
                if let Some(v) = font_size_pt {
                    target.font_size_pt = Some(*v as f32);
                }
                if let Some(v) = line_height_pt {
                    target.line_height_pt = Some(*v as f32);
                }
                if let Some(p) = placement {
                    target.placement = match p.as_str() {
                        "EndOfSection" => NotePlacement::EndOfSection,
                        "EndOfBook" => NotePlacement::EndOfBook,
                        _ => NotePlacement::FootOfPage,
                    };
                }
                Ok(())
            }
            AiIrOp::UpdateStyle {
                style_id,
                name,
                font_family,
                font_size_pt,
                font_weight,
                line_height_pt,
                space_before_pt,
                space_after_pt,
                first_line_indent_pt,
                alignment,
                direction,
                color,
                keep_with_next,
            } => {
                let st = if let Some(existing) =
                    root.paragraph_styles.iter_mut().find(|s| &s.id == style_id)
                {
                    existing
                } else {
                    root.paragraph_styles.push(ParagraphStyle {
                        id: style_id.clone(),
                        name: name.clone().unwrap_or_else(|| style_id.clone()),
                        ..ParagraphStyle::default()
                    });
                    root.paragraph_styles.last_mut().unwrap()
                };
                if let Some(v) = name {
                    st.name = v.clone();
                }
                if let Some(v) = font_family {
                    st.font_family = v.clone();
                }
                if let Some(v) = font_size_pt {
                    st.font_size_pt = *v as f32;
                }
                if let Some(v) = font_weight {
                    st.font_weight = *v as u16;
                }
                if let Some(v) = line_height_pt {
                    st.line_height_pt = *v as f32;
                }
                if let Some(v) = space_before_pt {
                    st.space_before_pt = *v as f32;
                }
                if let Some(v) = space_after_pt {
                    st.space_after_pt = *v as f32;
                }
                if let Some(v) = first_line_indent_pt {
                    st.first_line_indent_pt = *v as f32;
                }
                if let Some(a) = alignment.as_deref().and_then(parse_alignment) {
                    st.alignment = a;
                }
                if let Some(d) = direction.as_deref().and_then(parse_direction) {
                    st.direction = Some(d);
                }
                if let Some(c) = color {
                    st.color = parse_hex_color(c)?;
                }
                if let Some(k) = keep_with_next {
                    st.keep_with_next = *k;
                }
                Ok(())
            }
            AiIrOp::ApplyParagraphStyle {
                flow_id,
                para_id,
                font_family,
                font_size_pt,
                font_weight,
                line_height_pt,
                space_before_pt,
                space_after_pt,
                first_line_indent_pt,
                alignment,
                direction,
                color,
                center_last_line,
                hang_first_word_lines,
                tracking_em,
                column_span,
                break_before,
            } => {
                let flow = find_flow_mut(root, flow_id.as_deref())
                    .ok_or_else(|| "Target flow not found".to_string())?;
                let p = flow
                    .paragraphs
                    .iter_mut()
                    .find(|para| para.id.to_string() == *para_id)
                    .ok_or_else(|| format!("Paragraph '{para_id}' not found"))?;
                let mut patch = StylePatch {
                    font_family: font_family.clone(),
                    font_size_pt: font_size_pt.map(|v| v as f32),
                    font_weight: font_weight.map(|v| v as u16),
                    line_height_pt: line_height_pt.map(|v| v as f32),
                    space_before_pt: space_before_pt.map(|v| v as f32),
                    space_after_pt: space_after_pt.map(|v| v as f32),
                    first_line_indent_pt: first_line_indent_pt.map(|v| v as f32),
                    alignment: alignment.as_deref().and_then(parse_alignment),
                    direction: direction.as_deref().and_then(parse_direction),
                    tracking_em: tracking_em.map(|v| v as f32),
                    center_last_line: *center_last_line,
                    hang_first_word_lines: hang_first_word_lines.map(|v| v as u8),
                    column_span: column_span.as_deref().map(|cs| {
                        if cs == "SpanAllColumns" {
                            ColumnSpanMode::SpanAllColumns
                        } else {
                            ColumnSpanMode::SingleColumn
                        }
                    }),
                    break_before: break_before.as_deref().map(|bm| match bm {
                        "Page" => PageBreakMode::Page,
                        "OddPage" => PageBreakMode::OddPage,
                        "EvenPage" => PageBreakMode::EvenPage,
                        _ => PageBreakMode::Auto,
                    }),
                    ..Default::default()
                };
                if let Some(c) = color {
                    patch.color = Some(parse_hex_color(c)?);
                }
                p.style_patches.push(patch);
                Ok(())
            }
            AiIrOp::SetDropCap {
                flow_id,
                para_id,
                enabled,
                lines,
                characters_count,
                whole_word,
                font_family,
                font_weight,
                margin_pt,
            } => {
                let flow = find_flow_mut(root, flow_id.as_deref())
                    .ok_or_else(|| "Target flow not found".to_string())?;
                let p = flow
                    .paragraphs
                    .iter_mut()
                    .find(|para| para.id.to_string() == *para_id)
                    .ok_or_else(|| format!("Paragraph '{para_id}' not found"))?;
                p.style_patches.push(StylePatch {
                    drop_cap: Some(DropCapConfig {
                        enabled: *enabled,
                        lines: lines.unwrap_or(2) as usize,
                        characters_count: characters_count.unwrap_or(1) as usize,
                        whole_word: whole_word.unwrap_or(true),
                        font_family: font_family.clone(),
                        font_weight: font_weight.unwrap_or(700) as u16,
                        margin_pt: margin_pt.unwrap_or(6.0) as f32,
                        font_size_pt: None,
                    }),
                    ..Default::default()
                });
                Ok(())
            }
            AiIrOp::SetParagraphBreak {
                flow_id,
                para_id,
                page_break_before,
                is_blank_page,
            } => {
                let flow = find_flow_mut(root, flow_id.as_deref())
                    .ok_or_else(|| "Target flow not found".to_string())?;
                let p = flow
                    .paragraphs
                    .iter_mut()
                    .find(|para| para.id.to_string() == *para_id)
                    .ok_or_else(|| format!("Paragraph '{para_id}' not found"))?;
                if let Some(true) = page_break_before {
                    p.style_patches.push(StylePatch {
                        break_before: Some(PageBreakMode::Page),
                        ..Default::default()
                    });
                } else if let Some(false) = page_break_before {
                    p.style_patches.push(StylePatch {
                        break_before: Some(PageBreakMode::Auto),
                        ..Default::default()
                    });
                }
                if let Some(true) = is_blank_page {
                    p.style_patches.push(StylePatch {
                        break_before: Some(PageBreakMode::Page),
                        ..Default::default()
                    });
                }
                Ok(())
            }
            AiIrOp::SetGrepRule {
                id,
                name,
                pattern,
                enabled,
                target_style_id,
                scope_flow_id,
                font_family,
                font_size_pt,
                font_weight,
                italic,
                underline,
                tracking_em,
                color,
            } => {
                let col = match color.as_deref() {
                    Some(c) => Some(parse_hex_color(c)?),
                    None => None,
                };
                let rule = GrepRule {
                    id: id.clone(),
                    name: name.clone(),
                    pattern: pattern.clone(),
                    target_style_id: target_style_id.clone(),
                    format: CharacterFormat {
                        font_family: font_family.clone(),
                        font_size_pt: font_size_pt.map(|v| v as f32),
                        font_weight: font_weight.map(|v| v as u16),
                        italic: *italic,
                        underline: *underline,
                        tracking_em: tracking_em.map(|v| v as f32),
                        color: col,
                        ..Default::default()
                    },
                    enabled: enabled.unwrap_or(true),
                    scope_flow_id: scope_flow_id.clone(),
                };
                if let Some(existing) = root.grep_rules.iter_mut().find(|r| &r.id == id) {
                    *existing = rule;
                } else {
                    root.grep_rules.push(rule);
                }
                Ok(())
            }
            AiIrOp::SetDocumentTitle {
                title,
                author,
                cover_subtitle,
                cover_binding,
            } => {
                if let Some(t) = title {
                    root.metadata.title = t.clone();
                }
                if let Some(a) = author {
                    root.metadata.author = a.clone();
                }
                let obj = ensure_doc_settings_obj(root);
                if let Some(t) = title {
                    obj.insert("title".into(), json!(t));
                }
                if let Some(a) = author {
                    obj.insert("author".into(), json!(a));
                }
                if let Some(s) = cover_subtitle {
                    obj.insert("coverSubtitle".into(), json!(s));
                }
                if let Some(b) = cover_binding {
                    obj.insert("coverBinding".into(), json!(b));
                }
                Ok(())
            }
            AiIrOp::ReplaceParagraphText {
                flow_id,
                para_id,
                text,
            } => {
                let flow = find_flow_mut(root, flow_id.as_deref())
                    .ok_or_else(|| "Target flow not found".to_string())?;
                let p = flow
                    .paragraphs
                    .iter_mut()
                    .find(|para| para.id.to_string() == *para_id)
                    .ok_or_else(|| format!("Paragraph '{para_id}' not found"))?;
                p.text = text.clone();
                p.spans.clear();
                p.inline_notes.clear();
                Ok(())
            }
            AiIrOp::InsertParagraph {
                flow_id,
                style_id,
                after_para_id,
                text,
            } => {
                let flow = find_flow_mut(root, flow_id.as_deref())
                    .ok_or_else(|| "Target flow not found".to_string())?;
                let sid = style_id
                    .clone()
                    .or_else(|| flow.paragraphs.first().map(|p| p.style_id.clone()))
                    .unwrap_or_else(|| "default-body".to_string());
                let node = ParagraphNode::new(FractionalIndex::new("z0000"), sid, text);
                created_para_ids.push(node.id.to_string());
                if let Some(after) = after_para_id {
                    if let Some(pos) = flow
                        .paragraphs
                        .iter()
                        .position(|p| p.id.to_string() == *after)
                    {
                        flow.paragraphs.insert(pos + 1, node);
                    } else {
                        flow.paragraphs.push(node);
                    }
                } else {
                    flow.paragraphs.push(node);
                }
                reindex_flow(flow);
                Ok(())
            }
            AiIrOp::DeleteParagraph { flow_id, para_id } => {
                let flow = find_flow_mut(root, flow_id.as_deref())
                    .ok_or_else(|| "Target flow not found".to_string())?;
                let pos = flow
                    .paragraphs
                    .iter()
                    .position(|p| p.id.to_string() == *para_id)
                    .ok_or_else(|| format!("Paragraph '{para_id}' not found"))?;
                flow.paragraphs.remove(pos);
                reindex_flow(flow);
                Ok(())
            }
            AiIrOp::MoveParagraph {
                flow_id,
                para_id,
                after_para_id,
            } => {
                let flow = find_flow_mut(root, flow_id.as_deref())
                    .ok_or_else(|| "Target flow not found".to_string())?;
                let pos = flow
                    .paragraphs
                    .iter()
                    .position(|p| p.id.to_string() == *para_id)
                    .ok_or_else(|| format!("Paragraph '{para_id}' not found"))?;
                let node = flow.paragraphs.remove(pos);
                if let Some(after) = after_para_id {
                    if let Some(target_pos) = flow
                        .paragraphs
                        .iter()
                        .position(|p| p.id.to_string() == *after)
                    {
                        flow.paragraphs.insert(target_pos + 1, node);
                    } else {
                        flow.paragraphs.push(node);
                    }
                } else {
                    flow.paragraphs.insert(0, node);
                }
                reindex_flow(flow);
                Ok(())
            }
            AiIrOp::AddFlow {
                flow_id,
                name,
                role,
                placement,
            } => {
                let sec = root
                    .sections
                    .first_mut()
                    .ok_or_else(|| "Document has no sections".to_string())?;
                if !sec.flows.iter().any(|f| f.id.0 == *flow_id) {
                    let ft = match role.as_deref() {
                        Some("footnote") => FlowType::Footnote,
                        Some("main") => FlowType::Main,
                        _ => FlowType::CommentA,
                    };
                    let mut flow = Flow::new(FlowId::new(flow_id.clone()), ft);
                    flow.placement_role = placement.clone();
                    sec.flows.push(flow);
                }
                let obj = ensure_doc_settings_obj(root);
                let meta = obj
                    .entry("customFlowMetadata")
                    .or_insert_with(|| json!({}))
                    .as_object_mut()
                    .ok_or_else(|| "customFlowMetadata is not an object".to_string())?;
                meta.insert(
                    flow_id.clone(),
                    json!({
                        "name": name,
                        "role": role.clone().unwrap_or_else(|| "commentary".to_string()),
                        "placement": placement.clone().unwrap_or_else(|| "bottom".to_string()),
                    }),
                );
                Ok(())
            }
            AiIrOp::SetActiveFlow { flow_id } => {
                let exists = root
                    .sections
                    .iter()
                    .any(|sec| sec.flows.iter().any(|f| f.id.0 == *flow_id));
                if !exists {
                    return Err(format!("Flow '{flow_id}' not found"));
                }
                ensure_doc_settings_obj(root).insert("activeFlowId".into(), json!(flow_id));
                Ok(())
            }
            AiIrOp::RunTextCleanup {
                normalize_niqqud,
                shield_divine_names,
                fix_gershayim,
                collapse_spaces,
            } => {
                let do_norm = normalize_niqqud.unwrap_or(true);
                let do_shield = shield_divine_names.unwrap_or(false);
                let do_gershayim = fix_gershayim.unwrap_or(false);
                let do_spaces = collapse_spaces.unwrap_or(false);
                for sec in &mut root.sections {
                    for flow in &mut sec.flows {
                        for p in &mut flow.paragraphs {
                            let mut next = p.text.clone();
                            if do_norm {
                                next = HebrewNormalizer::normalize(&next);
                            }
                            if do_spaces {
                                next = collapse_redundant_spaces(&next);
                            }
                            if do_gershayim {
                                next = fix_hebrew_gershayim(&next);
                            }
                            if do_shield {
                                next = shield_divine_names_in_text(&next);
                            }
                            if next != p.text {
                                p.text = next;
                            }
                        }
                    }
                }
                Ok(())
            }
            AiIrOp::InsertDedicationPage {
                kind,
                heading,
                honoree,
                parents_line,
                date_line,
                body_lines,
                ornament_id,
                start_on_odd_page,
            } => {
                let spec = DedicationSpec {
                    kind: match kind.as_deref() {
                        Some("refuah_shleima") => DedicationKind::RefuahShleima,
                        Some("hatzlacha") => DedicationKind::Hatzlacha,
                        Some("general_dedication") => DedicationKind::GeneralDedication,
                        Some("approbation") => DedicationKind::Approbation,
                        _ => DedicationKind::IluiNishmat,
                    },
                    heading: heading.clone(),
                    honoree: honoree.clone(),
                    parents_line: parents_line.clone().unwrap_or_default(),
                    date_line: date_line.clone().unwrap_or_default(),
                    body_lines: body_lines.clone().unwrap_or_default(),
                    ornament_id: ornament_id.clone(),
                    ornament_asset_path: None,
                    start_on_odd_page: start_on_odd_page.unwrap_or(true),
                };
                insert_dedication_section(root, &spec, Some(0));
                Ok(())
            }
            AiIrOp::InsertDividerPage {
                title,
                subtitle,
                ornament_id,
                start_on_odd_page,
            } => {
                let spec = DividerSpec {
                    title: title.clone(),
                    subtitle: subtitle.clone().unwrap_or_default(),
                    ornament_id: ornament_id.clone(),
                    start_on_odd_page: start_on_odd_page.unwrap_or(true),
                };
                insert_divider_section(root, &spec, None);
                Ok(())
            }
            AiIrOp::InsertToc {
                title,
                use_gematria_pages,
                font_family,
                font_size_pt,
            } => {
                let mut cfg = TocConfig::default();
                if let Some(t) = title {
                    cfg.title = t.clone();
                }
                if let Some(g) = use_gematria_pages {
                    cfg.use_gematria_pages = *g;
                }
                if let Some(f) = font_family {
                    cfg.font_family = f.clone();
                }
                if let Some(sz) = font_size_pt {
                    cfg.font_size_pt = *sz as f32;
                }
                let _ = insert_toc_section(root, &cfg, Some(0));
                Ok(())
            }
            AiIrOp::InsertTorahIndex {
                title,
                include_sources,
                include_persons,
                include_topics,
                use_gematria_pages,
            } => {
                let cfg = IndexAppendixConfig {
                    appendix_title: title.clone().unwrap_or_else(|| "מפתחות".to_string()),
                    include_sources: include_sources.unwrap_or(true),
                    include_persons: include_persons.unwrap_or(true),
                    include_topics: include_topics.unwrap_or(true),
                    use_gematria_pages: use_gematria_pages.unwrap_or(true),
                    ..Default::default()
                };
                let _ = insert_index_appendix(root, &cfg);
                Ok(())
            }
            AiIrOp::SetMasterPage {
                id,
                name,
                based_on,
                margin_top_mm,
                margin_bottom_mm,
                margin_inner_mm,
                margin_outside_mm,
                columns,
                suppress_running_header,
                suppress_page_number,
            } => {
                let mp = MasterPage {
                    id: id.clone(),
                    name: name.clone(),
                    based_on: based_on.clone(),
                    margin_top_mm: margin_top_mm.map(|v| v as f32),
                    margin_bottom_mm: margin_bottom_mm.map(|v| v as f32),
                    margin_inner_mm: margin_inner_mm.map(|v| v as f32),
                    margin_outside_mm: margin_outside_mm.map(|v| v as f32),
                    columns: *columns,
                    suppress_running_header: suppress_running_header.unwrap_or(false),
                    suppress_page_number: suppress_page_number.unwrap_or(false),
                    ..Default::default()
                };
                if let Some(existing) = root.master_pages.iter_mut().find(|m| &m.id == id) {
                    *existing = mp;
                } else {
                    root.master_pages.push(mp);
                }
                Ok(())
            }
            AiIrOp::SetParagraphStyleId {
                flow_id,
                para_id,
                para_ids,
                style_id,
            } => {
                let flow = find_flow_mut(root, flow_id.as_deref())
                    .ok_or_else(|| "Target flow not found".to_string())?;
                let mut targets: std::collections::HashSet<&str> = std::collections::HashSet::new();
                if let Some(id) = para_id.as_deref() {
                    targets.insert(id);
                }
                if let Some(ids) = para_ids {
                    for id in ids {
                        targets.insert(id.as_str());
                    }
                }
                let mut changed = 0usize;
                for p in &mut flow.paragraphs {
                    if targets.contains(p.id.to_string().as_str()) {
                        p.style_id = style_id.clone();
                        changed += 1;
                    }
                }
                if changed == 0 {
                    return Err("No matching paragraphs found for set_paragraph_style_id".to_string());
                }
                Ok(())
            }
            AiIrOp::BatchApplyParagraphStyle {
                flow_id,
                match_style_id,
                match_pattern,
                style_id,
                font_family,
                font_size_pt,
                font_weight,
                line_height_pt,
                space_before_pt,
                space_after_pt,
                first_line_indent_pt,
                alignment,
                color,
                keep_with_next,
            } => {
                let re = match match_pattern.as_deref().filter(|s| !s.trim().is_empty()) {
                    Some(pat) => Some(
                        regex::RegexBuilder::new(pat)
                            .size_limit(256 * 1024)
                            .build()
                            .map_err(|e| format!("Invalid matchPattern regex: {e}"))?,
                    ),
                    None => None,
                };
                let parsed_color = match color.as_deref() {
                    Some(c) => Some(parse_hex_color(c)?),
                    None => None,
                };
                let parsed_align = alignment.as_deref().and_then(parse_alignment);
                let mut style_ids_for_kwn: Vec<String> = Vec::new();
                let flow = find_flow_mut(root, flow_id.as_deref())
                    .ok_or_else(|| "Target flow not found".to_string())?;
                for p in &mut flow.paragraphs {
                    let style_ok = match_style_id
                        .as_deref()
                        .map(|s| s.trim().is_empty() || p.style_id == s)
                        .unwrap_or(true);
                    let pat_ok = re.as_ref().map(|r| r.is_match(&p.text)).unwrap_or(true);
                    if !style_ok || !pat_ok {
                        continue;
                    }
                    if let Some(sid) = style_id {
                        p.style_id = sid.clone();
                    }
                    let mut patch = StylePatch::default();
                    let mut has_patch = false;
                    if let Some(ff) = font_family {
                        patch.font_family = Some(ff.clone());
                        has_patch = true;
                    }
                    if let Some(sz) = font_size_pt {
                        patch.font_size_pt = Some(*sz as f32);
                        has_patch = true;
                    }
                    if let Some(fw) = font_weight {
                        patch.font_weight = Some(*fw as u16);
                        has_patch = true;
                    }
                    if let Some(lh) = line_height_pt {
                        patch.line_height_pt = Some(*lh as f32);
                        has_patch = true;
                    }
                    if let Some(sb) = space_before_pt {
                        patch.space_before_pt = Some(*sb as f32);
                        has_patch = true;
                    }
                    if let Some(sa) = space_after_pt {
                        patch.space_after_pt = Some(*sa as f32);
                        has_patch = true;
                    }
                    if let Some(fi) = first_line_indent_pt {
                        patch.first_line_indent_pt = Some(*fi as f32);
                        has_patch = true;
                    }
                    if let Some(al) = parsed_align {
                        patch.alignment = Some(al);
                        has_patch = true;
                    }
                    if let Some(ref col) = parsed_color {
                        patch.color = Some(col.clone());
                        has_patch = true;
                    }
                    if keep_with_next.is_some() {
                        style_ids_for_kwn.push(p.style_id.clone());
                    }
                    if has_patch {
                        p.style_patches.push(patch);
                    }
                }
                if let Some(kwn) = keep_with_next {
                    for sid in style_ids_for_kwn {
                        if let Some(st) = root.paragraph_styles.iter_mut().find(|s| s.id == sid) {
                            st.keep_with_next = *kwn;
                        }
                    }
                }
                Ok(())
            }
            AiIrOp::DuplicateStyle {
                source_style_id,
                target_style_id,
                name,
                font_family,
                font_size_pt,
                font_weight,
                line_height_pt,
                color,
            } => {
                let mut cloned = root
                    .paragraph_styles
                    .iter()
                    .find(|s| s.id == *source_style_id)
                    .cloned()
                    .ok_or_else(|| format!("Source style '{source_style_id}' not found"))?;
                cloned.id = target_style_id.clone();
                cloned.name = name.clone().unwrap_or_else(|| target_style_id.clone());
                if let Some(ff) = font_family {
                    cloned.font_family = ff.clone();
                }
                if let Some(sz) = font_size_pt {
                    cloned.font_size_pt = *sz as f32;
                }
                if let Some(fw) = font_weight {
                    cloned.font_weight = *fw as u16;
                }
                if let Some(lh) = line_height_pt {
                    cloned.line_height_pt = *lh as f32;
                }
                if let Some(c) = color.as_deref() {
                    cloned.color = parse_hex_color(c)?;
                }
                if let Some(existing) = root
                    .paragraph_styles
                    .iter_mut()
                    .find(|s| s.id == *target_style_id)
                {
                    *existing = cloned;
                } else {
                    root.paragraph_styles.push(cloned);
                }
                Ok(())
            }
            AiIrOp::DeleteStyle { style_id } => {
                let before = root.paragraph_styles.len();
                root.paragraph_styles.retain(|s| s.id != *style_id);
                if root.paragraph_styles.len() == before {
                    return Err(format!("Style '{style_id}' not found"));
                }
                Ok(())
            }
            AiIrOp::FindAndReplace {
                flow_id,
                find,
                replace,
                is_regex,
                max_replacements,
            } => {
                let all_flows = flow_id.as_deref().map(|s| s.trim() == "*").unwrap_or(true);
                let limit = max_replacements.unwrap_or(10_000);
                let mut count = 0usize;
                let re = if *is_regex == Some(true) {
                    Some(
                        regex::RegexBuilder::new(find)
                            .size_limit(256 * 1024)
                            .build()
                            .map_err(|e| format!("Invalid find regex: {e}"))?,
                    )
                } else {
                    None
                };
                for sec in &mut root.sections {
                    for f in &mut sec.flows {
                        if !all_flows && Some(f.id.0.as_str()) != flow_id.as_deref() {
                            continue;
                        }
                        for p in &mut f.paragraphs {
                            if count >= limit {
                                break;
                            }
                            if let Some(ref rx) = re {
                                let remaining = limit - count;
                                let matches_here = rx.find_iter(&p.text).take(remaining).count();
                                if matches_here > 0 {
                                    let updated = rx
                                        .replacen(&p.text, remaining, replace.as_str())
                                        .into_owned();
                                    p.text = updated;
                                    p.spans.clear();
                                    count += matches_here;
                                }
                            } else if p.text.contains(find.as_str()) {
                                let remaining = limit - count;
                                let mut out = String::new();
                                let mut rest = p.text.as_str();
                                while count < limit {
                                    if let Some(pos) = rest.find(find.as_str()) {
                                        out.push_str(&rest[..pos]);
                                        out.push_str(replace.as_str());
                                        rest = &rest[pos + find.len()..];
                                        count += 1;
                                    } else {
                                        break;
                                    }
                                }
                                let _ = remaining;
                                out.push_str(rest);
                                p.text = out;
                                p.spans.clear();
                            }
                        }
                    }
                }
                Ok(())
            }
            AiIrOp::VocalizeParagraph {
                flow_id,
                para_id,
                strip,
            } => {
                let flow = find_flow_mut(root, flow_id.as_deref())
                    .ok_or_else(|| "Target flow not found".to_string())?;
                let do_strip = strip.unwrap_or(false);
                let target_id = para_id.as_deref();
                for p in &mut flow.paragraphs {
                    if let Some(tid) = target_id {
                        if p.id.to_string() != tid {
                            continue;
                        }
                    }
                    p.text = if do_strip {
                        tok_core::hebrew::strip_nikud(&p.text)
                    } else {
                        tok_core::hebrew::vocalize_text(
                            &p.text,
                            &tok_core::hebrew::NikudOptions::default(),
                        )
                        .text
                    };
                    p.spans.clear();
                }
                Ok(())
            }
            AiIrOp::TranslateParagraph {
                flow_id: _,
                para_id: _,
                direction,
            } => {
                match direction.as_str() {
                    "he_to_en" | "en_to_he" => Err(
                        "Direct translation requires a configured external translation API (use the Translation dialog or agent host)."
                            .to_string(),
                    ),
                    _ => Err(format!(
                        "Unsupported translation direction '{direction}'. Supported: he_to_en, en_to_he."
                    )),
                }
            }
            AiIrOp::ApplyTextSpanStyle {
                flow_id,
                para_id,
                match_text,
                all_occurrences,
                font_family,
                font_size_pt,
                font_weight,
                italic,
                underline,
                tracking_em,
                color,
            } => {
                let parsed_color = match color.as_deref() {
                    Some(c) => Some(parse_hex_color(c)?),
                    None => None,
                };
                let fmt = CharacterFormat {
                    font_family: font_family.clone(),
                    font_size_pt: font_size_pt.map(|v| v as f32),
                    font_weight: font_weight.map(|v| v as u16),
                    italic: *italic,
                    underline: *underline,
                    tracking_em: tracking_em.map(|v| v as f32),
                    color: parsed_color,
                    ..Default::default()
                };
                let flow = find_flow_mut(root, flow_id.as_deref())
                    .ok_or_else(|| "Target flow not found".to_string())?;
                let para = flow
                    .paragraphs
                    .iter_mut()
                    .find(|p| p.id.to_string() == *para_id)
                    .ok_or_else(|| format!("Paragraph '{para_id}' not found"))?;
                let mut added = 0usize;
                let mut search_from = 0usize;
                let all = all_occurrences.unwrap_or(false);
                while let Some(rel_pos) = para.text[search_from..].find(match_text.as_str()) {
                    let byte_start = search_from + rel_pos;
                    let byte_end = byte_start + match_text.len();
                    let char_start = para.text[..byte_start].chars().count();
                    let char_end = para.text[..byte_end].chars().count();
                    para.spans.push(tok_core::spans::TextSpan::new(
                        char_start,
                        char_end,
                        fmt.clone(),
                    ));
                    added += 1;
                    search_from = byte_end;
                    if !all {
                        break;
                    }
                }
                if added == 0 {
                    return Err(format!("Text '{match_text}' not found in paragraph '{para_id}'"));
                }
                let char_len = para.text.chars().count();
                let old = std::mem::take(&mut para.spans);
                para.spans = tok_core::spans::normalize_spans(old, char_len);
                Ok(())
            }
            AiIrOp::SetSidenoteMarginSide { side } => {
                ensure_doc_settings_obj(root).insert("sidenoteMarginSide".into(), json!(side));
                Ok(())
            }
            AiIrOp::AssignMasterPage {
                master_page_id,
                section_id,
                section_index,
            } => {
                let sec = if let Some(sid) = section_id.as_deref() {
                    root.sections
                        .iter_mut()
                        .find(|s| s.id.to_string() == sid)
                } else {
                    let idx = section_index.unwrap_or(0);
                    root.sections.get_mut(idx)
                }
                .ok_or_else(|| "Target section not found".to_string())?;
                sec.master_page_id = Some(master_page_id.clone());
                Ok(())
            }
            AiIrOp::SetSectionProperties {
                section_id,
                section_index,
                title,
                columns,
                column_gutter_pt,
                draw_column_rule,
                start_on_odd_page,
                master_page_id,
            } => {
                let sec = if let Some(sid) = section_id.as_deref() {
                    root.sections
                        .iter_mut()
                        .find(|s| s.id.to_string() == sid)
                } else {
                    let idx = section_index.unwrap_or(0);
                    root.sections.get_mut(idx)
                }
                .ok_or_else(|| "Target section not found".to_string())?;
                if let Some(t) = title {
                    sec.name = t.clone();
                }
                if let Some(c) = columns {
                    sec.column_count = Some(*c as usize);
                }
                if let Some(g) = column_gutter_pt {
                    sec.column_gutter_pt = Some(*g as f32);
                }
                if let Some(r) = draw_column_rule {
                    sec.draw_column_rule = *r;
                }
                if let Some(o) = start_on_odd_page {
                    sec.start_on_odd_page = *o;
                }
                if let Some(mp) = master_page_id {
                    sec.master_page_id = Some(mp.clone());
                }
                Ok(())
            }
            AiIrOp::SetCoverAndFrontmatter {
                title,
                author,
                cover_subtitle,
                cover_binding,
                suppress_first_page_header,
            } => {
                if let Some(t) = title {
                    root.metadata.title = t.clone();
                    ensure_doc_settings_obj(root).insert("title".into(), json!(t));
                }
                if let Some(a) = author {
                    root.metadata.author = a.clone();
                    ensure_doc_settings_obj(root).insert("author".into(), json!(a));
                }
                if let Some(sub) = cover_subtitle {
                    ensure_doc_settings_obj(root).insert("coverSubtitle".into(), json!(sub));
                }
                if let Some(b) = cover_binding {
                    ensure_doc_settings_obj(root).insert("coverBinding".into(), json!(b));
                }
                if let Some(sup) = suppress_first_page_header {
                    let cfg = root
                        .running_header
                        .get_or_insert_with(RunningHeaderConfig::default);
                    cfg.suppress_on_first_page_of_section = *sup;
                }
                Ok(())
            }
            AiIrOp::DeleteGrepRule { id } => {
                let before = root.grep_rules.len();
                root.grep_rules.retain(|r| r.id != *id);
                if root.grep_rules.len() == before {
                    return Err(format!("GREP rule '{id}' not found"));
                }
                Ok(())
            }
            AiIrOp::ToggleGrepRule { id, enabled } => {
                let rule = root
                    .grep_rules
                    .iter_mut()
                    .find(|r| r.id == *id)
                    .ok_or_else(|| format!("GREP rule '{id}' not found"))?;
                rule.enabled = *enabled;
                Ok(())
            }
            AiIrOp::AddPreflightWaiver { code, reason } => {
                let obj = ensure_doc_settings_obj(root);
                let arr = obj
                    .entry("preflightWaivers")
                    .or_insert_with(|| json!([]));
                if let Some(list) = arr.as_array_mut() {
                    let entry = json!({
                        "code": code,
                        "reason": reason.clone().unwrap_or_default(),
                    });
                    if let Some(existing) = list
                        .iter_mut()
                        .find(|w| w.get("code").and_then(|v| v.as_str()) == Some(code.as_str()))
                    {
                        *existing = entry;
                    } else {
                        list.push(entry);
                    }
                }
                Ok(())
            }
            AiIrOp::SetGematriaFormat { format } => {
                ensure_doc_settings_obj(root).insert("gematriaFormat".into(), json!(format));
                Ok(())
            }
            AiIrOp::SetCommentarySyncMode { mode } => {
                root.commentary_sync_mode = Some(mode.clone());
                ensure_doc_settings_obj(root).insert("commentarySyncMode".into(), json!(mode));
                Ok(())
            }
            AiIrOp::AddAnchor {
                primary_flow_id,
                primary_para_id,
                commentary_flow_id,
                commentary_para_id,
                label,
            } => {
                let pfid = primary_flow_id
                    .as_deref()
                    .unwrap_or("gemara");
                let primary_node = root
                    .sections
                    .iter()
                    .flat_map(|s| &s.flows)
                    .find(|f| f.id.0 == pfid)
                    .and_then(|f| {
                        f.paragraphs
                            .iter()
                            .find(|p| p.id.to_string() == *primary_para_id)
                            .map(|p| (f.id.clone(), p.id))
                    })
                    .ok_or_else(|| format!("Primary paragraph '{primary_para_id}' not found in flow '{pfid}'"))?;
                let comm_node = root
                    .sections
                    .iter()
                    .flat_map(|s| &s.flows)
                    .find(|f| f.id.0 == *commentary_flow_id)
                    .and_then(|f| {
                        f.paragraphs
                            .iter()
                            .find(|p| p.id.to_string() == *commentary_para_id)
                            .map(|p| (f.id.clone(), p.id))
                    })
                    .ok_or_else(|| format!("Commentary paragraph '{commentary_para_id}' not found in flow '{commentary_flow_id}'"))?;
                let map = root
                    .multi_flow_anchors
                    .get_or_insert_with(tok_core::multi_flow_anchor::MultiFlowAnchorMap::new);
                let anchor_id = tok_core::multi_flow_anchor::AnchorId::new(format!(
                    "manual_{}_{}",
                    commentary_flow_id, commentary_para_id
                ));
                let mut def = tok_core::multi_flow_anchor::AnchorDefinition::new(
                    anchor_id.clone(),
                    primary_node.0,
                    primary_node.1,
                    tok_core::anchor::TextAnchor::start_of(primary_node.1),
                );
                if let Some(lbl) = label {
                    def = def.with_label(lbl.clone());
                }
                map.register_anchor(def);
                map.link_commentary(tok_core::multi_flow_anchor::CommentaryLink::new(
                    comm_node.0,
                    comm_node.1,
                    anchor_id,
                ));
                root.commentary_sync_mode = Some("manual".to_string());
                Ok(())
            }
            AiIrOp::ClearAnchors { commentary_flow_id } => {
                if let Some(fid) = commentary_flow_id {
                    if let Some(map) = root.multi_flow_anchors.as_mut() {
                        for links in map.anchor_to_commentaries.values_mut() {
                            links.retain(|l| l.commentary_flow_id.0 != *fid);
                        }
                    }
                } else {
                    root.multi_flow_anchors = None;
                    for sec in &mut root.sections {
                        sec.anchors = tok_core::multi_flow_anchor::MultiFlowAnchorMap::new();
                    }
                }
                Ok(())
            }
            AiIrOp::InsertParagraphsBatch {
                flow_id,
                paragraphs,
                replace_existing,
            } => {
                let flow = find_flow_mut(root, flow_id.as_deref())
                    .ok_or_else(|| "Target flow not found".to_string())?;
                if replace_existing.unwrap_or(false) {
                    flow.paragraphs.clear();
                }
                let default_sid = flow
                    .paragraphs
                    .first()
                    .map(|p| p.style_id.clone())
                    .unwrap_or_else(|| flow.id.0.clone());
                for spec in paragraphs {
                    let sid = spec
                        .style_id
                        .clone()
                        .unwrap_or_else(|| default_sid.clone());
                    let mut node =
                        ParagraphNode::new(FractionalIndex::new("z0000"), sid, &spec.text);
                    if spec.drop_cap == Some(true) {
                        node = node.with_drop_cap(DropCapConfig {
                            enabled: true,
                            lines: 2,
                            characters_count: 1,
                            whole_word: true,
                            font_family: None,
                            font_weight: 700,
                            margin_pt: 6.0,
                            font_size_pt: None,
                        });
                    }
                    created_para_ids.push(node.id.to_string());
                    flow.paragraphs.push(node);
                }
                reindex_flow(flow);
                Ok(())
            }
            AiIrOp::ReplaceFlowContent {
                flow_id,
                paragraphs,
            } => {
                let flow = find_flow_mut(root, Some(flow_id.as_str()))
                    .ok_or_else(|| format!("Flow '{flow_id}' not found"))?;
                let default_sid = flow
                    .paragraphs
                    .first()
                    .map(|p| p.style_id.clone())
                    .unwrap_or_else(|| flow.id.0.clone());
                flow.paragraphs.clear();
                for spec in paragraphs {
                    let sid = spec
                        .style_id
                        .clone()
                        .unwrap_or_else(|| default_sid.clone());
                    let mut node =
                        ParagraphNode::new(FractionalIndex::new("z0000"), sid, &spec.text);
                    if spec.drop_cap == Some(true) {
                        node = node.with_drop_cap(DropCapConfig {
                            enabled: true,
                            lines: 2,
                            characters_count: 1,
                            whole_word: true,
                            font_family: None,
                            font_weight: 700,
                            margin_pt: 6.0,
                            font_size_pt: None,
                        });
                    }
                    created_para_ids.push(node.id.to_string());
                    flow.paragraphs.push(node);
                }
                reindex_flow(flow);
                Ok(())
            }
            AiIrOp::SetLayoutTemplatePreset {
                template_type,
                page_preset,
                apply_default_fonts,
                apply_default_margins,
            } => {
                apply_template_preset_to_root(
                    root,
                    template_type,
                    page_preset.as_deref(),
                    apply_default_fonts.unwrap_or(true),
                    apply_default_margins.unwrap_or(true),
                );
                Ok(())
            }
            AiIrOp::ApplySpanStyle {
                flow_id,
                para_id,
                pattern,
                font_family,
                font_size_pt,
                font_weight,
                color,
                italic,
                underline,
            } => {
                let re = regex::RegexBuilder::new(pattern)
                    .size_limit(200_000)
                    .build()
                    .map_err(|e| format!("Invalid regex pattern '{pattern}': {e}"))?;
                let mut fmt = CharacterFormat::default();
                if let Some(v) = font_family {
                    fmt.font_family = Some(v.clone());
                }
                if let Some(v) = font_size_pt {
                    fmt.font_size_pt = Some(*v as f32);
                }
                if let Some(v) = font_weight {
                    fmt.font_weight = Some(*v as u16);
                }
                if let Some(v) = italic {
                    fmt.italic = Some(*v);
                }
                if let Some(v) = underline {
                    fmt.underline = Some(*v);
                }
                if let Some(hex) = color {
                    fmt.color = Some(parse_hex_color(hex)?);
                }
                for sec in &mut root.sections {
                    for flow in &mut sec.flows {
                        if let Some(fid) = flow_id {
                            if flow.id.0 != *fid {
                                continue;
                            }
                        }
                        for p in &mut flow.paragraphs {
                            if let Some(pid) = para_id {
                                if p.id.to_string() != *pid {
                                    continue;
                                }
                            }
                            let text_snapshot = p.text.clone();
                            for m in re.find_iter(&text_snapshot) {
                                let start_chars = text_snapshot[..m.start()].chars().count();
                                let end_chars = text_snapshot[..m.end()].chars().count();
                                p.format_range(start_chars, end_chars, fmt.clone());
                            }
                        }
                    }
                }
                Ok(())
            }
        }
        })();

        match res {
            Ok(()) => applied_count += 1,
            Err(reason) => {
                *root = snapshot;
                failed.push(IrApplyFailure { index, reason });
            }
        }
    }

    IrApplyReport {
        applied_count,
        failed,
        created_para_ids,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::create_sample_hebrew_document;

    #[test]
    fn capability_manifest_v3_parses_and_every_example_validates() {
        let manifest = get_capabilities_manifest().unwrap();
        let ops = manifest["ops"].as_array().unwrap();
        assert_eq!(ops.len(), 55);
        let compact = build_compact_capabilities_json();
        assert!(compact.len() < AI_CAPABILITIES_JSON.len());

        for op_def in ops {
            let example = op_def.get("example").expect("manifest op missing example");
            let parsed: AiIrOp = serde_json::from_value(example.clone())
                .unwrap_or_else(|e| panic!("example failed to deserialize: {example}: {e}"));
            validate_ir_op(&parsed)
                .unwrap_or_else(|e| panic!("example failed validation: {example}: {e}"));
        }
    }

    #[test]
    fn validates_fenced_plan_and_isolates_bad_actions() {
        let raw = r##"Here is your plan:
```json
{
  "summary": "עימוד ספר תורני 17x24 עם שני טורים",
  "actions": [
    { "op": "set_page_size", "preset": "17x24", "widthMm": 170, "heightMm": 240 },
    { "op": "set_columns", "count": 2, "gapMm": 6, "drawRule": true },
    { "op": "set_margins", "topMm": 20, "bottomMm": 22 },
    { "op": "set_margins", "topMm": 250 },
    { "op": "delete_entire_book" },
    { "op": "update_style", "styleId": "default-body", "fontFamily": "Frank Ruhl Libre", "fontSizePt": 11.5, "color": "#1a1a1a" }
  ]
}
```"##;

        let res = validate_ir_plan(raw).unwrap();
        assert_eq!(res.accepted_actions.len(), 4);
        assert_eq!(res.rejected_actions.len(), 2);
        assert_eq!(res.rejected_actions[0].index, 3);
        assert_eq!(res.rejected_actions[1].index, 4);
    }

    #[test]
    fn applies_ir_actions_to_document_root_end_to_end() {
        let mut root = create_sample_hebrew_document(3).root().clone();
        let first_id = root.sections[0].main_flow().unwrap().paragraphs[0]
            .id
            .to_string();
        let plan = json!({
            "summary": "Full IR test",
            "actions": [
                { "op": "set_page_size", "preset": "17x24", "widthMm": 170, "heightMm": 240 },
                { "op": "set_margins", "topMm": 20, "insideMm": 24 },
                { "op": "set_columns", "count": 2, "gapMm": 6, "drawRule": true },
                { "op": "set_running_header", "enabled": true, "rectoRule": "CurrentSectionTitle", "versoRule": "DocumentTitle" },
                { "op": "configure_footnote_apparatus", "id": "fn1", "title": "הערות", "columns": 2, "fontSizePt": 9.0 },
                { "op": "set_grep_rule", "id": "parens", "name": "סוגריים", "pattern": "\\([^)]+\\)", "fontSizePt": 9.5 },
                { "op": "set_master_page", "id": "opener", "name": "פתיחת פרק", "marginTopMm": 32, "suppressRunningHeader": true },
                { "op": "set_drop_cap", "paraId": first_id, "enabled": true, "lines": 2, "wholeWord": true },
                { "op": "insert_dedication_page", "heading": "לעילוי נשמת", "honoree": "אברהם בן שרה" },
                { "op": "insert_divider_page", "title": "שער ראשון" },
                { "op": "add_flow", "flowId": "biur", "name": "ביאור", "role": "commentary" },
                { "op": "insert_paragraph", "text": "פסקה שנוספה דרך ה-IR." }
            ]
        });
        let validated = validate_ir_plan(&plan.to_string()).unwrap();
        assert!(validated.rejected_actions.is_empty());

        let report = apply_ir_to_document_root(&mut root, &validated.accepted_actions);
        assert_eq!(report.applied_count, 12);
        assert!(report.failed.is_empty());
        assert!(root.running_header.is_some());
        assert_eq!(root.footnote_apparatuses.len(), 1);
        assert_eq!(root.grep_rules.len(), 1);
        assert!(root.master_pages.iter().any(|m| m.id == "opener"));
        assert!(root.sections.len() >= 3);
        let snap = snapshot_document_root(&root);
        assert!(!snap["masterPages"].as_array().unwrap().is_empty());
    }

    #[test]
    fn normalizes_and_validates_screenshot_payload() {
        assert_eq!(normalize_screenshot_base64(None).unwrap(), None);
        let (mime, b64) = normalize_screenshot_base64(Some("data:image/png;base64,iVBORw0KGgo="))
            .unwrap()
            .unwrap();
        assert_eq!(mime, "image/png");
        assert_eq!(b64, "iVBORw0KGgo=");
        assert!(normalize_screenshot_base64(Some("data:image/svg+xml;base64,PHN2Zz4=")).is_err());
        assert!(normalize_screenshot_base64(Some("!!!not-base64!!!")).is_err());
    }

    #[test]
    fn strips_reasoning_blocks_and_extracts_balanced_json_with_braces_in_prose() {
        let raw = "<think>Considering {margins} and {columns: 2}...</think>\n\
                   Sure! Note that {braces} appear here.\n\
                   ```json\n\
                   {\"summary\": \"תוכנית {בדיקה}\", \"actions\": [{\"op\": \"set_columns\", \"count\": 2}]}\n\
                   ```\n\
                   Done {ok}.";
        let res = validate_ir_plan(raw).unwrap();
        assert_eq!(res.summary, "תוכנית {בדיקה}");
        assert_eq!(res.accepted_actions.len(), 1);
        assert!(res.rejected_actions.is_empty());
    }

    #[test]
    fn rejects_invalid_grep_regex_and_emits_snapshot_warnings() {
        let raw = json!({
            "summary": "בדיקה",
            "actions": [
                { "op": "set_grep_rule", "id": "bad", "name": "שגוי", "pattern": "[unclosed(" },
                { "op": "apply_paragraph_style", "paraId": "nonexistent", "alignment": "Center" },
                { "op": "add_flow", "flowId": "biur", "name": "ביאור" },
                { "op": "set_active_flow", "flowId": "biur" },
                { "op": "insert_paragraph", "styleId": "unknown-style", "text": "שלום" }
            ]
        })
        .to_string();

        let snap = json!({
            "activeFlowId": "gemara",
            "styles": { "default-body": {} },
            "flows": {
                "gemara": {
                    "paragraphCount": 1,
                    "paragraphs": [{ "id": "g-1" }]
                }
            }
        });

        let res = validate_ir_plan_with_snapshot(&raw, Some(&snap)).unwrap();
        assert_eq!(res.rejected_actions.len(), 1);
        assert!(res.rejected_actions[0]
            .reason
            .contains("Invalid GREP regex"));
        // Warnings: nonexistent paraId + unknown-style. `biur` was added earlier so no warning for set_active_flow!
        assert_eq!(res.warnings.len(), 2);
        assert!(res
            .warnings
            .iter()
            .any(|w| w.message.contains("nonexistent")));
        assert!(res
            .warnings
            .iter()
            .any(|w| w.message.contains("unknown-style")));

        // Truncated flow snapshot must NOT emit false-positive paraId warnings.
        let truncated_snap = json!({
            "activeFlowId": "gemara",
            "flows": {
                "gemara": {
                    "paragraphCount": 50,
                    "paragraphs": [{ "id": "g-1" }]
                }
            }
        });
        let res2 = validate_ir_plan_with_snapshot(&raw, Some(&truncated_snap)).unwrap();
        assert!(res2.warnings.is_empty());

        let repair = build_ir_repair_prompt(&raw, None, &res.rejected_actions);
        assert!(repair.contains("Invalid GREP regex"));
        assert!(repair.contains("Action #0"));
    }
}
