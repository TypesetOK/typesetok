//! Central Typesetting Engine for TypesetOK.
//!
//! Orchestrates text shaping, Bidi decomposition, Knuth-Plass line breaking,
//! 3-tier Hebrew justification, and multi-page convergence pagination.

use crate::column_flow::{
    ColumnFlowConfig, ColumnGeometry, ColumnParagraphInput, ContinuousColumnPaginator,
};
use crate::font::{FontChoice, FontManager, ShapingSession};
use crate::footnote_paginator::{DynamicFootnotePaginator, FootnotePaginatorConfig};
use crate::gematria::GematriaEngine;
use crate::geometry::{
    BreakToken, GlyphBox, LineBox, PageLayoutBox, PhysicalRect, PlacedImageBox, PlacedOrnamentBox,
    TextFrameBox, VisualLineRun, UNKNOWN_FONT,
};
use crate::hebrew_justify::{HebrewJustificationParams, HebrewJustifier};
use crate::knuth_plass::{KnuthPlassBreaker, LayoutItem, MeasureProfile};
use crate::layout_classifier::DocumentClassifier;
use crate::layout_family::LayoutFamily;
use crate::layout_features::DocumentLayoutFeatures;
use crate::layout_template::LayoutTemplate;
use crate::multi_flow::{FlowGeometrySpec, FlowPlacementRole, MultiFlowSolver, SpreadSide};
use crate::page_break::{GlobalPageBreaker, PaginationLineInput};
use crate::shaper::PositionedGlyph;
use crate::template_synthesizer::TemplateSynthesizer;
use rayon::prelude::*;
use std::collections::HashMap;
use tok_core::model::{DocumentRoot, Flow, FlowType, ParagraphNode};
use tok_core::FlowId;
use unicode_bidi::BidiInfo;

const DEFAULT_FONT_FAMILY: &str = crate::font::DEFAULT_FAMILY;
const DEFAULT_FONT_SIZE_PT: f32 = 11.0;
const DEFAULT_LINE_HEIGHT_PT: f32 = 14.5;
/// Natural inter-word space, in em.
const SPACE_EM: f32 = 0.28;
/// Inter-word glue may stretch to 130% and shrink to 80% (see `hebrew_justify`).
const SPACE_STRETCH: f32 = 0.30;
const SPACE_SHRINK: f32 = 0.20;
const LINE_BREAK_TOLERANCE: f32 = 2.0;

#[derive(Debug, Clone, PartialEq)]
pub struct TypesettingEngineConfig {
    pub page_width_pt: f32,
    pub page_height_pt: f32,
    pub margin_top_pt: f32,
    pub margin_bottom_pt: f32,
    pub margin_inner_pt: f32, // Gutter
    pub margin_outer_pt: f32,
    /// When true (Hebrew/RTL book), binding is on the right edge so odd pages are verso-left
    /// and even pages are recto-right.
    pub binding_right: bool,
    /// Vertical gap in points between the body text and the footnote band.
    pub footnote_gap_pt: f32,
    /// Extra vertical gap in points above each footnote paragraph after the first on a page.
    pub footnote_para_gap_pt: f32,
    pub masoretic_typography: crate::masoretic::MasoreticTypographyConfig,
    pub optical_margin_enabled: bool,
    pub sidenote_margin_side: tok_core::notes::SidenoteMarginSide,
    pub hyphenation_policy: tok_core::styles::HyphenationPolicy,
    pub justification: HebrewJustificationParams,
    pub last_line_min_width_ratio: f32,
    pub last_line_min_words: u8,
}

impl Default for TypesettingEngineConfig {
    fn default() -> Self {
        // Standard A4 with 25mm margins
        Self {
            page_width_pt: 595.28,
            page_height_pt: 841.89,
            margin_top_pt: 70.87,
            margin_bottom_pt: 56.69,
            margin_inner_pt: 85.04, // 30mm for binding
            margin_outer_pt: 56.69, // 20mm outer
            binding_right: false,
            footnote_gap_pt: 6.0,
            footnote_para_gap_pt: 0.0,
            masoretic_typography: crate::masoretic::MasoreticTypographyConfig::default(),
            optical_margin_enabled: true,
            sidenote_margin_side: tok_core::notes::SidenoteMarginSide::Outer,
            hyphenation_policy: tok_core::styles::HyphenationPolicy::Off,
            justification: HebrewJustificationParams::default(),
            last_line_min_width_ratio: 0.0,
            last_line_min_words: 0,
        }
    }
}

impl TypesettingEngineConfig {
    pub fn with_masoretic_typography(
        mut self,
        config: crate::masoretic::MasoreticTypographyConfig,
    ) -> Self {
        self.masoretic_typography = config;
        self
    }

    /// Builds typesetting configuration from `document_settings` (page size, margins in mm/pt),
    /// falling back to standard A4 layout.
    pub fn from_document_root(root: &DocumentRoot) -> Self {
        let mut config = Self::default();
        let mm_to_pt = |mm: f64| (mm * 72.0 / 25.4) as f32;

        if let Some(ref settings) = root.metadata.document_settings {
            let get_val = |keys: &[&str]| -> Option<f64> {
                for key in keys {
                    if let Some(v) = settings.get(*key).and_then(|v| v.as_f64()) {
                        return Some(v);
                    }
                }
                None
            };

            if let Some(w_mm) = get_val(&["pageWidthMm", "page_width_mm"]) {
                if w_mm > 10.0 {
                    config.page_width_pt = mm_to_pt(w_mm);
                }
            } else if let Some(w_pt) = get_val(&["pageWidthPt", "page_width_pt"]) {
                if w_pt > 30.0 {
                    config.page_width_pt = w_pt as f32;
                }
            }

            if let Some(h_mm) = get_val(&["pageHeightMm", "page_height_mm"]) {
                if h_mm > 10.0 {
                    config.page_height_pt = mm_to_pt(h_mm);
                }
            } else if let Some(h_pt) = get_val(&["pageHeightPt", "page_height_pt"]) {
                if h_pt > 30.0 {
                    config.page_height_pt = h_pt as f32;
                }
            }

            if let Some(top_mm) = get_val(&["marginTopMm", "margin_top_mm"]) {
                config.margin_top_pt = mm_to_pt(top_mm);
            } else if let Some(top_pt) = get_val(&["marginTopPt", "margin_top_pt"]) {
                config.margin_top_pt = top_pt as f32;
            }

            if let Some(bot_mm) = get_val(&["marginBottomMm", "margin_bottom_mm"]) {
                config.margin_bottom_pt = mm_to_pt(bot_mm);
            } else if let Some(bot_pt) = get_val(&["marginBottomPt", "margin_bottom_pt"]) {
                config.margin_bottom_pt = bot_pt as f32;
            }

            if let Some(in_mm) = get_val(&[
                "marginInsideMm",
                "margin_inside_mm",
                "marginInnerMm",
                "margin_inner_mm",
            ]) {
                config.margin_inner_pt = mm_to_pt(in_mm);
            } else if let Some(in_pt) = get_val(&[
                "marginInsidePt",
                "margin_inside_pt",
                "marginInnerPt",
                "margin_inner_pt",
            ]) {
                config.margin_inner_pt = in_pt as f32;
            }

            if let Some(out_mm) = get_val(&[
                "marginOutsideMm",
                "margin_outside_mm",
                "marginOuterMm",
                "margin_outer_mm",
            ]) {
                config.margin_outer_pt = mm_to_pt(out_mm);
            } else if let Some(out_pt) = get_val(&[
                "marginOutsidePt",
                "margin_outside_pt",
                "marginOuterPt",
                "margin_outer_pt",
            ]) {
                config.margin_outer_pt = out_pt as f32;
            }

            if let Some(br) = settings
                .get("bindingRight")
                .or_else(|| settings.get("binding_right"))
                .and_then(|v| v.as_bool())
            {
                config.binding_right = br;
            } else if root.metadata.progression == tok_core::styles::Progression::Rtl {
                // Default RTL progression in document_settings if bindingRight is explicitly absent?
                // Keep false unless explicitly requested so existing tests remain deterministic.
            }

            if let Some(fg) = get_val(&["footnoteGapPt", "footnote_gap_pt"]) {
                config.footnote_gap_pt = (fg as f32).max(0.0);
            }
            if let Some(fpg) = get_val(&["footnoteParaGapPt", "footnote_para_gap_pt"]) {
                config.footnote_para_gap_pt = (fpg as f32).max(0.0);
            }
            if let Some(r) = get_val(&["lastLineMinWidthRatio", "last_line_min_width_ratio"]) {
                config.last_line_min_width_ratio = (r as f32).clamp(0.0, 0.95);
            }
            if let Some(w) = get_val(&["lastLineMinWords", "last_line_min_words"]) {
                config.last_line_min_words = (w.max(0.0) as u8).min(10);
            }
        }

        let typo = root.metadata.typography_settings();
        config.optical_margin_enabled = typo.optical_margin_enabled;
        if !typo.masoretic_typography {
            config.masoretic_typography.enable_contextual_alternates = false;
            config
                .masoretic_typography
                .enable_rare_cantillation_alternates = false;
            config.masoretic_typography.enable_poetic_accents_emet = false;
            config.masoretic_typography.enable_inverted_nun_feature = false;
        } else {
            config.masoretic_typography.enable_contextual_alternates =
                typo.masoretic_contextual_alternates;
            config
                .masoretic_typography
                .enable_rare_cantillation_alternates = typo.masoretic_rare_cantillation;
            config.masoretic_typography.enable_poetic_accents_emet = typo.masoretic_poetic_emet;
            config.masoretic_typography.enable_inverted_nun_feature = typo.masoretic_inverted_nun;
        }
        config.sidenote_margin_side = typo.sidenote_margin_side;
        config.hyphenation_policy = typo.hyphenation_policy;
        let (min_sp, max_sp, doc_stretch, max_stretch, max_track, doc_letters) =
            root.metadata.justification_settings();
        config.justification = HebrewJustificationParams {
            min_space_ratio: min_sp,
            max_space_ratio: max_sp,
            allow_ahalterm_stretch: doc_stretch,
            max_ahalterm_stretch: max_stretch,
            max_tracking_em: max_track,
            allowed_letters: doc_letters,
        };

        config
    }
}

pub struct TypesettingEngine {
    config: TypesettingEngineConfig,
    pub font_manager: FontManager,
    pub paragraph_cache: std::sync::RwLock<crate::layout_cache::ParagraphLayoutCache>,
}

/// A line break inside a paragraph (Shift+Enter in the editor, a manual line
/// break in Word). The paragraph stays one paragraph.
pub const LINE_BREAK: char = '\u{2028}';

/// Whitespace that separates words. No-break spaces stay inside words.
fn is_break_space(c: char) -> bool {
    c.is_whitespace() && !matches!(c, '\u{00A0}' | '\u{2007}' | '\u{202F}')
}

/// Index of `family` in a line font table, appending it when new.
fn font_slot(fonts: &mut Vec<String>, family: Option<&str>) -> u16 {
    let Some(family) = family else {
        return UNKNOWN_FONT;
    };
    let idx = match fonts.iter().position(|f| f == family) {
        Some(idx) => idx,
        None => {
            fonts.push(family.to_string());
            fonts.len() - 1
        }
    };
    u16::try_from(idx).unwrap_or(UNKNOWN_FONT)
}

/// Index of `color` in a line color palette, appending it when new.
fn color_slot(colors: &mut Vec<tok_core::styles::Color>, color: &tok_core::styles::Color) -> u16 {
    let idx = match colors.iter().position(|c| c == color) {
        Some(idx) => idx,
        None => {
            colors.push(color.clone());
            colors.len() - 1
        }
    };
    u16::try_from(idx).unwrap_or(0)
}

/// UAX #9 rule L2 at item granularity: reverses every maximal run at or above
/// each level, from the highest level down to the lowest odd level.
fn visual_order(levels: &[(u8, usize)]) -> Vec<usize> {
    let mut seq = levels.to_vec();
    let max = seq.iter().map(|s| s.0).max().unwrap_or(0);
    let min = seq.iter().map(|s| s.0).min().unwrap_or(0);
    let lowest_odd = min | 1;
    for level in (lowest_odd..=max).rev() {
        let mut k = 0;
        while k < seq.len() {
            if seq[k].0 >= level {
                let start = k;
                while k < seq.len() && seq[k].0 >= level {
                    k += 1;
                }
                seq[start..k].reverse();
            } else {
                k += 1;
            }
        }
    }
    seq.into_iter().map(|s| s.1).collect()
}

/// Per-item data the line breaker does not need to know about.
#[derive(Clone, Copy)]
struct ItemMeta {
    level: u8,
    font: u16,
    /// Byte offset of the item in the paragraph text.
    offset: u32,
    /// Effective font size (pt) of this item (accounts for character span / GREP scaling).
    font_size: f32,
    color_index: u16,
    underline: bool,
    italic: bool,
    font_weight: u16,
}

impl TypesettingEngine {
    pub fn new(config: TypesettingEngineConfig) -> Self {
        Self {
            config,
            font_manager: FontManager::default(),
            paragraph_cache: std::sync::RwLock::new(
                crate::layout_cache::ParagraphLayoutCache::new(),
            ),
        }
    }

    pub fn with_font_manager(config: TypesettingEngineConfig, font_manager: FontManager) -> Self {
        Self {
            config,
            font_manager,
            paragraph_cache: std::sync::RwLock::new(
                crate::layout_cache::ParagraphLayoutCache::new(),
            ),
        }
    }

    /// Invalidates cached layout lines for a specific paragraph.
    pub fn invalidate_paragraph(&self, node_id: tok_core::id::NodeId) -> bool {
        self.paragraph_cache
            .write()
            .unwrap_or_else(|p| p.into_inner())
            .invalidate(node_id)
    }

    /// Invalidates cached layout lines for a collection of paragraph IDs.
    pub fn invalidate_paragraphs<I: IntoIterator<Item = tok_core::id::NodeId>>(
        &self,
        ids: I,
    ) -> usize {
        let mut cache = self
            .paragraph_cache
            .write()
            .unwrap_or_else(|p| p.into_inner());
        let mut count = 0;
        for id in ids {
            if cache.invalidate(id) {
                count += 1;
            }
        }
        count
    }

    /// Clears the entire paragraph layout cache.
    pub fn clear_cache(&self) {
        self.paragraph_cache
            .write()
            .unwrap_or_else(|p| p.into_inner())
            .clear();
    }

    /// Returns the engine's current page and margin configuration.
    pub fn config(&self) -> &TypesettingEngineConfig {
        &self.config
    }

    /// Updates page/margin configuration, clearing the paragraph layout cache only
    /// when the geometry configuration actually changes.
    pub fn set_config(&mut self, config: TypesettingEngineConfig) {
        if self.config != config {
            self.config = config;
            self.clear_cache();
        }
    }

    /// Returns layout cache metrics (hits, misses, entry count, memory bytes).
    pub fn cache_metrics(&self) -> crate::layout_cache::CacheMetricsSnapshot {
        self.paragraph_cache
            .read()
            .unwrap_or_else(|p| p.into_inner())
            .snapshot()
    }
}

mod incremental;
mod multi_flow;
mod pagination;
mod paragraph;
mod tzurat_hadaf;

#[cfg(test)]
mod tests;
