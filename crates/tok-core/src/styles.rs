use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "snake_case")]
pub enum HyphenationPolicy {
    #[default]
    Off,
    MaqafOnly,
    MorphologicalSyllabic,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub enum Color {
    Rgb {
        r: f32,
        g: f32,
        b: f32,
    },
    DeviceCmyk {
        c: f32,
        m: f32,
        y: f32,
        k: f32,
    },
    Spot {
        name: String,
        tint: f32,
        fallback_cmyk: (f32, f32, f32, f32),
    },
}

impl Default for Color {
    fn default() -> Self {
        // Standard DTP 100% black in CMYK
        Color::DeviceCmyk {
            c: 0.0,
            m: 0.0,
            y: 0.0,
            k: 1.0,
        }
    }
}

impl Color {
    /// Converts any color representation (RGB, CMYK, or Spot fallback) into an `#rrggbb` CSS color
    /// for passive preview rendering in the UI.
    pub fn to_css_rgb(&self) -> String {
        let clamp_u8 = |v: f32| -> u8 {
            let safe = if v.is_finite() {
                v.clamp(0.0, 1.0)
            } else {
                0.0
            };
            (safe * 255.0).round() as u8
        };
        let cmyk_to_rgb = |c: f32, m: f32, y: f32, k: f32| -> (u8, u8, u8) {
            let uc = if c.is_finite() {
                c.clamp(0.0, 1.0)
            } else {
                0.0
            };
            let um = if m.is_finite() {
                m.clamp(0.0, 1.0)
            } else {
                0.0
            };
            let uy = if y.is_finite() {
                y.clamp(0.0, 1.0)
            } else {
                0.0
            };
            let uk = if k.is_finite() {
                k.clamp(0.0, 1.0)
            } else {
                0.0
            };
            let r = (1.0 - uc) * (1.0 - uk);
            let g = (1.0 - um) * (1.0 - uk);
            let b = (1.0 - uy) * (1.0 - uk);
            (clamp_u8(r), clamp_u8(g), clamp_u8(b))
        };
        let (r, g, b) = match self {
            Self::Rgb { r, g, b } => (clamp_u8(*r), clamp_u8(*g), clamp_u8(*b)),
            Self::DeviceCmyk { c, m, y, k } => cmyk_to_rgb(*c, *m, *y, *k),
            Self::Spot {
                tint,
                fallback_cmyk,
                ..
            } => {
                let t = if tint.is_finite() {
                    tint.clamp(0.0, 1.0)
                } else {
                    1.0
                };
                cmyk_to_rgb(
                    fallback_cmyk.0 * t,
                    fallback_cmyk.1 * t,
                    fallback_cmyk.2 * t,
                    fallback_cmyk.3 * t,
                )
            }
        };
        format!("#{:02x}{:02x}{:02x}", r, g, b)
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
pub enum Progression {
    #[default]
    Rtl,
    Ltr,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
pub enum TextAlignment {
    Right,
    Left,
    Center,
    #[default]
    Justified,
    JustifiedAll,
    InvertedGoblet,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Default, Serialize, Deserialize)]
pub enum ColumnDistributionMode {
    #[default]
    Balanced,
    Sequential,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Default, Serialize, Deserialize)]
pub enum ColumnSpanMode {
    #[default]
    SingleColumn,
    SpanAllColumns,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
pub enum AhaltermStretchMode {
    #[default]
    Off,
    AutoVariable,
    StaticSwash,
}

fn default_true() -> bool {
    true
}

fn default_drop_cap_lines() -> usize {
    3
}

fn default_drop_cap_chars() -> usize {
    1
}

fn default_drop_cap_whole_word() -> bool {
    true
}

fn default_drop_cap_weight() -> u16 {
    FONT_WEIGHT_BOLD
}

fn default_drop_cap_margin() -> f32 {
    2.5
}

fn default_optical_factor() -> f32 {
    1.0
}

/// Optical Margin Alignment (Hanging Punctuation and Glyph Overhang Protrusion) configuration.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct OpticalMarginConfig {
    pub enabled: bool,
    /// Scaling factor for optical overhang protrusion (1.0 = 100% nominal overhang).
    #[serde(default = "default_optical_factor")]
    pub factor: f32,
    /// Whether punctuation marks (hyphens, maqaf, geresh, gershayim, periods, commas, quotes) protrude.
    #[serde(default = "default_true")]
    pub protrude_punctuation: bool,
    /// Whether overhanging letterforms (e.g. curved/diagonal Hebrew and Latin glyphs) protrude.
    #[serde(default = "default_true")]
    pub protrude_glyphs: bool,
}

impl Default for OpticalMarginConfig {
    fn default() -> Self {
        Self {
            enabled: true,
            factor: 1.0,
            protrude_punctuation: true,
            protrude_glyphs: true,
        }
    }
}

/// Constrained last-line balancing configuration for Knuth-Plass paragraph breaking.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Default)]
pub struct LastLineConstraintConfig {
    /// Minimum required width (in pt) for the final line of a multi-line paragraph.
    #[serde(default)]
    pub min_width_pt: f32,
    /// Minimum required width as a ratio `[0.0, 1.0)` of the line's target measure.
    #[serde(default)]
    pub min_width_ratio: f32,
    /// Minimum number of words on the final line of a multi-line paragraph (0 or 1 = unrestricted, 2 = prevent single-word runts).
    #[serde(default)]
    pub min_words: usize,
    /// Whether to penalize large slack disparities between the penultimate and final lines.
    #[serde(default)]
    pub balance_slack: bool,
}

/// Hebrew Opening Word / Drop Cap configuration ("חלון במילת פתיחה").
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct DropCapConfig {
    pub enabled: bool,
    /// Number of lines the drop cap window spans vertically (default: 3).
    #[serde(default = "default_drop_cap_lines")]
    pub lines: usize,
    /// Number of characters/letters included if whole_word is false.
    #[serde(default = "default_drop_cap_chars")]
    pub characters_count: usize,
    /// If true, the entire first word is used as opening word (traditional Hebrew "חלון").
    #[serde(default = "default_drop_cap_whole_word")]
    pub whole_word: bool,
    /// Font family for the drop cap (None = inherits paragraph font).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub font_family: Option<String>,
    /// Font weight (default: 700 bold).
    #[serde(default = "default_drop_cap_weight")]
    pub font_weight: u16,
    /// Margin / clearance (pt) around the drop cap window.
    #[serde(default = "default_drop_cap_margin")]
    pub margin_pt: f32,
    /// Explicit font size (pt). If None, automatically scaled to fit `lines * line_height`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub font_size_pt: Option<f32>,
}

impl Default for DropCapConfig {
    fn default() -> Self {
        Self {
            enabled: true,
            lines: 3,
            characters_count: 1,
            whole_word: default_drop_cap_whole_word(),
            font_family: None,
            font_weight: FONT_WEIGHT_BOLD,
            margin_pt: 2.5,
            font_size_pt: None,
        }
    }
}

pub const FONT_WEIGHT_REGULAR: u16 = 400;
pub const FONT_WEIGHT_BOLD: u16 = 700;

fn default_font_weight() -> u16 {
    FONT_WEIGHT_REGULAR
}

/// Rule for applying a [`CharacterStyle`] automatically from paragraph start
/// up to a delimiter (e.g., Dibbur HaMatchil ending at `:` or `-`).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct NestedStyleRule {
    pub character_style_id: String,
    /// Delimiter string (e.g. `":"`, `"-"`, `"."`) or `"word"` for word count.
    pub delimiter: String,
    /// Number of delimiter occurrences to match (default `1`).
    #[serde(default = "default_nested_count")]
    pub count: usize,
    /// Whether the delimiter itself receives the character style.
    #[serde(default = "default_true_bool")]
    pub inclusive: bool,
    #[serde(default = "default_true_bool")]
    pub enabled: bool,
}

fn default_nested_count() -> usize {
    1
}

fn default_true_bool() -> bool {
    true
}

/// Paragraph-scoped GREP style rule binding a regex pattern to a [`CharacterStyle`].
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct StyleGrepRule {
    pub character_style_id: String,
    pub pattern: String,
    #[serde(default = "default_true_bool")]
    pub enabled: bool,
}

/// Cached resolved paragraph and character styles (computed on style sheet changes).
#[derive(Debug, Clone, Default)]
pub struct StyleResolutionCache {
    pub paragraph_styles: std::collections::HashMap<String, ParagraphStyle>,
    pub character_styles: std::collections::HashMap<String, CharacterStyle>,
}

impl StyleResolutionCache {
    pub fn build(paragraph_styles: &[ParagraphStyle], character_styles: &[CharacterStyle]) -> Self {
        let mut p_map = std::collections::HashMap::with_capacity(paragraph_styles.len());
        for s in paragraph_styles {
            p_map.insert(
                s.id.clone(),
                Self::resolve_paragraph_style(s.id.as_str(), paragraph_styles),
            );
        }
        let mut c_map = std::collections::HashMap::with_capacity(character_styles.len());
        for s in character_styles {
            c_map.insert(
                s.id.clone(),
                Self::resolve_character_style(s.id.as_str(), character_styles),
            );
        }
        Self {
            paragraph_styles: p_map,
            character_styles: c_map,
        }
    }

    pub fn resolve_paragraph_style(id: &str, styles: &[ParagraphStyle]) -> ParagraphStyle {
        let mut chain: Vec<&ParagraphStyle> = Vec::new();
        let mut seen = std::collections::HashSet::new();
        let mut cur_id = Some(id);
        while let Some(cid) = cur_id {
            if !seen.insert(cid.to_string()) {
                break;
            }
            if let Some(found) = styles.iter().find(|s| s.id == cid) {
                chain.push(found);
                cur_id = found.based_on.as_deref();
            } else {
                break;
            }
        }
        if chain.is_empty() {
            return ParagraphStyle::default();
        }
        let mut resolved = (*chain.last().unwrap()).clone();
        for child in chain.iter().rev().skip(1) {
            resolved.id = child.id.clone();
            resolved.name = child.name.clone();
            resolved.based_on = child.based_on.clone();
            resolved.next_style_id = child.next_style_id.clone();
            if !child.font_family.is_empty() {
                resolved.font_family = child.font_family.clone();
            }
            resolved.font_weight = child.font_weight;
            resolved.font_size_pt = child.font_size_pt;
            resolved.line_height_pt = child.line_height_pt;
            resolved.space_before_pt = child.space_before_pt;
            resolved.space_after_pt = child.space_after_pt;
            resolved.first_line_indent_pt = child.first_line_indent_pt;
            resolved.indent_start_pt = child.indent_start_pt;
            resolved.indent_end_pt = child.indent_end_pt;
            if child.direction.is_some() {
                resolved.direction = child.direction;
            }
            resolved.alignment = child.alignment;
            resolved.ahalterm_stretch = child.ahalterm_stretch;
            resolved.color = child.color.clone();
            resolved.keep_with_next = child.keep_with_next;
            resolved.orphan_control = child.orphan_control;
            resolved.widow_control = child.widow_control;
            resolved.force_odd_page = child.force_odd_page;
            resolved.break_before = child.break_before;
            if child.drop_cap.is_some() {
                resolved.drop_cap = child.drop_cap.clone();
            }
            if child.optical_margin.is_some() {
                resolved.optical_margin = child.optical_margin.clone();
            }
            if child.last_line_constraint.is_some() {
                resolved.last_line_constraint = child.last_line_constraint.clone();
            }
            if child.opentype_features.is_some() {
                resolved.opentype_features = child.opentype_features.clone();
            }
            resolved.column_span = child.column_span;
            resolved.center_last_line = child.center_last_line;
            resolved.hang_first_word_lines = child.hang_first_word_lines;
            if child.hyphenation_policy.is_some() {
                resolved.hyphenation_policy = child.hyphenation_policy;
            }
            if child.tracking_em.is_some() {
                resolved.tracking_em = child.tracking_em;
            }
            if !child.nested_styles.is_empty() {
                resolved.nested_styles = child.nested_styles.clone();
            }
            if !child.grep_styles.is_empty() {
                resolved.grep_styles = child.grep_styles.clone();
            }
        }
        resolved.clone()
    }

    pub fn resolve_character_style(id: &str, styles: &[CharacterStyle]) -> CharacterStyle {
        let mut chain: Vec<&CharacterStyle> = Vec::new();
        let mut seen = std::collections::HashSet::new();
        let mut cur_id = Some(id);
        while let Some(cid) = cur_id {
            if !seen.insert(cid.to_string()) {
                break;
            }
            if let Some(found) = styles.iter().find(|s| s.id == cid) {
                chain.push(found);
                cur_id = found.based_on.as_deref();
            } else {
                break;
            }
        }
        if chain.is_empty() {
            return CharacterStyle::new(id, id);
        }
        let mut resolved = (*chain.last().unwrap()).clone();
        for child in chain.iter().rev().skip(1) {
            resolved.id = child.id.clone();
            resolved.name = child.name.clone();
            resolved.based_on = child.based_on.clone();
            if child.font_family.is_some() {
                resolved.font_family = child.font_family.clone();
            }
            if child.font_size_pt.is_some() {
                resolved.font_size_pt = child.font_size_pt;
            }
            if child.font_scale.is_some() {
                resolved.font_scale = child.font_scale;
            }
            if child.bold.is_some() {
                resolved.bold = child.bold;
            }
            if child.italic.is_some() {
                resolved.italic = child.italic;
            }
            if child.tracking_em.is_some() {
                resolved.tracking_em = child.tracking_em;
            }
            if child.color.is_some() {
                resolved.color = child.color.clone();
            }
            if child.baseline_shift_pt.is_some() {
                resolved.baseline_shift_pt = child.baseline_shift_pt;
            }
            if child.masoretic_variant.is_some() {
                resolved.masoretic_variant = child.masoretic_variant;
            }
            if child.opentype_features.is_some() {
                resolved.opentype_features = child.opentype_features.clone();
            }
        }
        resolved.clone()
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ParagraphStyle {
    pub id: String,
    pub name: String,
    pub font_family: String,
    /// CSS-style weight: 400 regular, 700 bold. Absent in older documents.
    #[serde(default = "default_font_weight")]
    pub font_weight: u16,
    pub font_size_pt: f32,
    pub line_height_pt: f32,
    pub space_before_pt: f32,
    pub space_after_pt: f32,
    pub first_line_indent_pt: f32,
    /// Indent on the side where lines start (right in RTL, left in LTR).
    /// Absent in documents written before Stage 11.
    #[serde(default)]
    pub indent_start_pt: f32,
    /// Indent on the side where lines end (left in RTL, right in LTR).
    #[serde(default)]
    pub indent_end_pt: f32,
    /// Base paragraph direction. `None` follows `DocumentMetadata::progression`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub direction: Option<Progression>,
    pub alignment: TextAlignment,
    pub ahalterm_stretch: AhaltermStretchMode,
    pub color: Color,
    pub keep_with_next: bool,
    pub orphan_control: u8,
    pub widow_control: u8,
    /// Force paragraphs with this style (e.g. Siman / Perek heading) to open on an odd (recto) page,
    /// automatically injecting a blank verso page if preceding content ended on an odd page.
    #[serde(default)]
    pub force_odd_page: bool,
    /// Break mode before paragraphs of this style.
    #[serde(default)]
    pub break_before: crate::overrides::PageBreakMode,
    /// Optional drop cap or Hebrew opening word window.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub drop_cap: Option<DropCapConfig>,
    /// Optional optical margin alignment (hanging punctuation & glyph overhangs).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub optical_margin: Option<OpticalMarginConfig>,
    /// Optional constrained last-line balancing rules for Knuth-Plass.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub last_line_constraint: Option<LastLineConstraintConfig>,
    /// Optional OpenType feature settings for the paragraph (e.g. "calt", "ss01", "ss04").
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub opentype_features: Option<Vec<OpenTypeFeatureSetting>>,
    /// Whether this paragraph spans across all columns in a multi-column section.
    #[serde(default)]
    pub column_span: ColumnSpanMode,
    /// When true, the last line of a justified paragraph is centered instead of aligned to start.
    #[serde(default)]
    pub center_last_line: bool,
    /// Number of lines after the first line to indent by the width of the first word + space
    /// (Hebrew opening-word "window" / חלון ריק). `0` = disabled; `2+` = enabled.
    #[serde(default)]
    pub hang_first_word_lines: u8,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub hyphenation_policy: Option<HyphenationPolicy>,
    /// Parent paragraph style ID for cascading inheritance (Schema v1.1.0).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub based_on: Option<String>,
    /// Style ID automatically applied to the next paragraph on Enter (Schema v1.1.0).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub next_style_id: Option<String>,
    /// Automatic character styles up to a delimiter (Schema v1.1.0).
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub nested_styles: Vec<NestedStyleRule>,
    /// Paragraph-scoped GREP rules (Schema v1.1.0).
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub grep_styles: Vec<StyleGrepRule>,
    /// Paragraph-level tracking override in em units.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub tracking_em: Option<f32>,
}

impl Default for ParagraphStyle {
    fn default() -> Self {
        Self {
            id: "default-body".to_string(),
            name: "גוף הטקסט".to_string(),
            font_family: "Frank Ruhl Libre".to_string(),
            font_weight: FONT_WEIGHT_REGULAR,
            font_size_pt: 11.0,
            line_height_pt: 14.5,
            space_before_pt: 0.0,
            space_after_pt: 2.0,
            first_line_indent_pt: 0.0,
            indent_start_pt: 0.0,
            indent_end_pt: 0.0,
            direction: None,
            alignment: TextAlignment::Justified,
            ahalterm_stretch: AhaltermStretchMode::Off,
            color: Color::default(),
            keep_with_next: false,
            orphan_control: 2,
            widow_control: 2,
            force_odd_page: false,
            break_before: crate::overrides::PageBreakMode::Auto,
            drop_cap: None,
            optical_margin: None,
            last_line_constraint: None,
            opentype_features: None,
            column_span: ColumnSpanMode::SingleColumn,
            center_last_line: false,
            hang_first_word_lines: 0,
            hyphenation_policy: None,
            based_on: None,
            next_style_id: None,
            nested_styles: Vec::new(),
            grep_styles: Vec::new(),
            tracking_em: None,
        }
    }
}

impl ParagraphStyle {
    /// Applies a local paragraph override on top of this (named) style.
    /// Only the fields the patch sets are changed.
    pub fn apply_patch(&mut self, patch: &StylePatch) {
        if let Some(v) = &patch.font_family {
            self.font_family = v.clone();
        }
        if let Some(v) = patch.font_weight {
            self.font_weight = v;
        }
        if let Some(v) = patch.font_size_pt {
            self.font_size_pt = v;
        }
        if let Some(v) = patch.line_height_pt {
            self.line_height_pt = v;
        }
        if let Some(v) = patch.space_before_pt {
            self.space_before_pt = v;
        }
        if let Some(v) = patch.space_after_pt {
            self.space_after_pt = v;
        }
        if let Some(v) = patch.first_line_indent_pt {
            self.first_line_indent_pt = v;
        }
        if let Some(v) = patch.indent_start_pt {
            self.indent_start_pt = v;
        }
        if let Some(v) = patch.indent_end_pt {
            self.indent_end_pt = v;
        }
        if let Some(v) = patch.direction {
            self.direction = Some(v);
        }
        if let Some(v) = patch.alignment {
            self.alignment = v;
        }
        if let Some(v) = patch.ahalterm_stretch {
            self.ahalterm_stretch = v;
        }
        if let Some(v) = &patch.color {
            self.color = v.clone();
        }
        if let Some(v) = &patch.drop_cap {
            self.drop_cap = Some(v.clone());
        }
        if let Some(v) = &patch.optical_margin {
            self.optical_margin = Some(v.clone());
        }
        if let Some(v) = &patch.last_line_constraint {
            self.last_line_constraint = Some(v.clone());
        }
        if let Some(v) = &patch.opentype_features {
            self.opentype_features = Some(v.clone());
        }
        if let Some(v) = patch.force_odd_page {
            self.force_odd_page = v;
        }
        if let Some(v) = patch.break_before {
            self.break_before = v;
        }
        if let Some(v) = patch.column_span {
            self.column_span = v;
        }
        if let Some(v) = patch.center_last_line {
            self.center_last_line = v;
        }
        if let Some(v) = patch.hang_first_word_lines {
            self.hang_first_word_lines = v;
        }
        if let Some(v) = patch.hyphenation_policy {
            self.hyphenation_policy = Some(v);
        }
        if let Some(v) = patch.tracking_em {
            self.tracking_em = Some(v);
        }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct CharacterStyle {
    pub id: String,
    pub name: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub based_on: Option<String>,
    pub font_family: Option<String>,
    pub font_size_pt: Option<f32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub font_scale: Option<f32>,
    pub bold: Option<bool>,
    pub italic: Option<bool>,
    pub tracking_em: Option<f32>,
    pub color: Option<Color>,
    pub baseline_shift_pt: Option<f32>,
    pub masoretic_variant: Option<MasoreticLetterVariant>,
    pub opentype_features: Option<Vec<OpenTypeFeatureSetting>>,
}

impl CharacterStyle {
    pub fn new(id: impl Into<String>, name: impl Into<String>) -> Self {
        Self {
            id: id.into(),
            name: name.into(),
            based_on: None,
            font_family: None,
            font_size_pt: None,
            font_scale: None,
            bold: None,
            italic: None,
            tracking_em: None,
            color: None,
            baseline_shift_pt: None,
            masoretic_variant: None,
            opentype_features: None,
        }
    }

    /// Pre-configured Character Style for Literae Majusculae (אות רבתי).
    /// Scales font size by ~1.30x and sets masoretic variant to Rabbatai (with 'titl' OpenType feature).
    pub fn rabbatai(id: impl Into<String>, name: impl Into<String>) -> Self {
        Self {
            id: id.into(),
            name: name.into(),
            based_on: None,
            font_family: None,
            font_size_pt: None,
            font_scale: Some(1.30),
            bold: None,
            italic: None,
            tracking_em: None,
            color: None,
            baseline_shift_pt: Some(0.0),
            masoretic_variant: Some(MasoreticLetterVariant::Rabbatai),
            opentype_features: Some(vec![OpenTypeFeatureSetting::new("titl", 1)]),
        }
    }

    /// Pre-configured Character Style for Literae Minusculae (אות זעירא).
    /// Scales font size by ~0.72x and sets masoretic variant to Zeira (with 'smcp' OpenType feature).
    pub fn zeira(id: impl Into<String>, name: impl Into<String>) -> Self {
        Self {
            id: id.into(),
            name: name.into(),
            based_on: None,
            font_family: None,
            font_size_pt: None,
            font_scale: Some(0.72),
            bold: None,
            italic: None,
            tracking_em: None,
            color: None,
            baseline_shift_pt: Some(0.0),
            masoretic_variant: Some(MasoreticLetterVariant::Zeira),
            opentype_features: Some(vec![OpenTypeFeatureSetting::new("smcp", 1)]),
        }
    }

    /// Pre-configured Character Style for Literae Suspensae (אות תלויה).
    /// Scales font size by ~0.72x, elevates baseline, and sets masoretic variant to Teluyah (with 'sups' OpenType feature).
    pub fn teluyah(
        id: impl Into<String>,
        name: impl Into<String>,
        baseline_shift_pt: Option<f32>,
    ) -> Self {
        Self {
            id: id.into(),
            name: name.into(),
            based_on: None,
            font_family: None,
            font_size_pt: None,
            font_scale: Some(0.72),
            bold: None,
            italic: None,
            tracking_em: None,
            color: None,
            baseline_shift_pt,
            masoretic_variant: Some(MasoreticLetterVariant::Teluyah),
            opentype_features: Some(vec![OpenTypeFeatureSetting::new("sups", 1)]),
        }
    }

    /// Pre-configured Character Style using a dedicated OpenType feature (such as cvXX or ssXX) for Torani fonts.
    pub fn with_opentype_feature(
        id: impl Into<String>,
        name: impl Into<String>,
        tag: impl Into<String>,
        value: u32,
    ) -> Self {
        Self {
            id: id.into(),
            name: name.into(),
            based_on: None,
            font_family: None,
            font_size_pt: None,
            font_scale: None,
            bold: None,
            italic: None,
            tracking_em: None,
            color: None,
            baseline_shift_pt: None,
            masoretic_variant: None,
            opentype_features: Some(vec![OpenTypeFeatureSetting::new(tag, value)]),
        }
    }

    /// Convert this `CharacterStyle` into a `CharacterFormat`.
    pub fn to_format(&self) -> CharacterFormat {
        CharacterFormat {
            character_style_id: Some(self.id.clone()),
            font_family: self.font_family.clone(),
            font_size_pt: self.font_size_pt,
            font_scale: self.font_scale,
            font_weight: self.bold.map(|b| {
                if b {
                    FONT_WEIGHT_BOLD
                } else {
                    FONT_WEIGHT_REGULAR
                }
            }),
            italic: self.italic,
            underline: None,
            strikethrough: None,
            double_strikethrough: None,
            tracking_em: self.tracking_em,
            color: self.color.clone(),
            baseline_shift_pt: self.baseline_shift_pt,
            masoretic_variant: self.masoretic_variant,
            opentype_features: self.opentype_features.clone(),
            link_url: None,
            link_meta: None,
        }
    }
}

/// OpenType feature setting tag (e.g. "calt", "ss01", "ss04", "cv04") and value (0 or 1).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct OpenTypeFeatureSetting {
    pub tag: String,
    pub value: u32,
}

impl OpenTypeFeatureSetting {
    pub fn new(tag: impl Into<String>, value: u32) -> Self {
        Self {
            tag: tag.into(),
            value,
        }
    }
}

/// Masoretic letter variation in Biblical Hebrew typography (טיפוגרפיה מסורתית של התנ"ך והמסורה).
///
/// Traditional Masoretic codices feature three distinct letter size/position modifications:
/// 1. `Rabbatai` (אותיות רבתי / Literae Majusculae) — enlarged letters (e.g. ב' בראשית, ע' ו-ד' בשמע).
/// 2. `Zeira` (אותיות זעירות / Literae Minusculae) — reduced letters (e.g. ה' בבהבראם, א' בויקרא).
/// 3. `Teluyah` (אותיות תלויות / Literae Suspensae) — suspended / elevated letters positioned above baseline (e.g. ע' תלויה ביער מיער, נ' תלויה במנשה).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
pub enum MasoreticLetterVariant {
    #[default]
    Regular,
    /// Literae Majusculae (אות רבתי) - typical size scaling ~1.25x - 1.35x.
    Rabbatai,
    /// Literae Minusculae (אות זעירא) - typical size scaling ~0.70x - 0.75x.
    Zeira,
    /// Literae Suspensae (אות תלויה) - smaller size (~0.72x) elevated above baseline.
    Teluyah,
}

impl MasoreticLetterVariant {
    /// Recommended font scale relative to current font size.
    pub fn font_size_scale(&self) -> f32 {
        match self {
            Self::Regular => 1.0,
            Self::Rabbatai => 1.30,
            Self::Zeira => 0.72,
            Self::Teluyah => 0.72,
        }
    }

    /// Baseline shift in em units (positive shifts upwards).
    pub fn baseline_shift_em(&self) -> f32 {
        match self {
            Self::Regular | Self::Rabbatai | Self::Zeira => 0.0,
            Self::Teluyah => 0.38,
        }
    }

    /// OpenType stylistic set or character variant tag if supported by Torani OpenType fonts.
    pub fn recommended_opentype_tag(&self) -> Option<&'static str> {
        match self {
            Self::Regular => None,
            Self::Rabbatai => Some("titl"),
            Self::Zeira => Some("smcp"),
            Self::Teluyah => Some("sups"),
        }
    }
}

/// A local paragraph-level override (direct formatting) applied on top of the
/// paragraph's named style. Patches are applied in order; later ones win.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Default)]
pub struct StylePatch {
    pub font_family: Option<String>,
    pub font_size_pt: Option<f32>,
    pub line_height_pt: Option<f32>,
    pub alignment: Option<TextAlignment>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub ahalterm_stretch: Option<AhaltermStretchMode>,
    pub tracking_em: Option<f32>,
    pub color: Option<Color>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub font_weight: Option<u16>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub space_before_pt: Option<f32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub space_after_pt: Option<f32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub first_line_indent_pt: Option<f32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub indent_start_pt: Option<f32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub indent_end_pt: Option<f32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub direction: Option<Progression>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub drop_cap: Option<DropCapConfig>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub optical_margin: Option<OpticalMarginConfig>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub last_line_constraint: Option<LastLineConstraintConfig>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub opentype_features: Option<Vec<OpenTypeFeatureSetting>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub force_odd_page: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub break_before: Option<crate::overrides::PageBreakMode>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub column_span: Option<ColumnSpanMode>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub center_last_line: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub hang_first_word_lines: Option<u8>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub hyphenation_policy: Option<HyphenationPolicy>,
    /// Parent paragraph style ID for cascading inheritance (Schema v1.1.0).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub based_on: Option<String>,
    /// Style ID automatically applied to the next paragraph on Enter (Schema v1.1.0).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub next_style_id: Option<String>,
    /// Automatic character styles up to a delimiter (Schema v1.1.0).
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub nested_styles: Vec<NestedStyleRule>,
    /// Paragraph-scoped GREP rules (Schema v1.1.0).
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub grep_styles: Vec<StyleGrepRule>,
}

impl StylePatch {
    pub fn is_empty(&self) -> bool {
        *self == StylePatch::default()
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Default)]
pub struct ReferenceLinkMeta {
    pub provider: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub book_id: Option<i64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub book_title: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub source_type: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub index: Option<i64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub pdf_page: Option<i64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub matched_ref: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub original_text: Option<String>,
}

/// Direct character formatting carried by a [`TextSpan`]. Every field is
/// optional: `None` means "inherit from the paragraph".
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Default)]
pub struct CharacterFormat {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub character_style_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub font_family: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub font_size_pt: Option<f32>,
    /// Proportional font scale relative to paragraph font size (e.g. `0.8` = 80%).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub font_scale: Option<f32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub font_weight: Option<u16>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub italic: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub underline: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub strikethrough: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub double_strikethrough: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub tracking_em: Option<f32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub color: Option<Color>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub baseline_shift_pt: Option<f32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub masoretic_variant: Option<MasoreticLetterVariant>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub opentype_features: Option<Vec<OpenTypeFeatureSetting>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub link_url: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub link_meta: Option<ReferenceLinkMeta>,
}

impl CharacterFormat {
    pub fn is_empty(&self) -> bool {
        *self == CharacterFormat::default()
    }

    /// Merges `other` on top of `self`, returning a combined `CharacterFormat`.
    pub fn merged_with(&self, other: &CharacterFormat) -> CharacterFormat {
        CharacterFormat {
            character_style_id: other
                .character_style_id
                .clone()
                .or_else(|| self.character_style_id.clone()),
            font_family: other
                .font_family
                .clone()
                .or_else(|| self.font_family.clone()),
            font_size_pt: other.font_size_pt.or(self.font_size_pt),
            font_scale: other.font_scale.or(self.font_scale),
            font_weight: other.font_weight.or(self.font_weight),
            italic: other.italic.or(self.italic),
            underline: other.underline.or(self.underline),
            strikethrough: other.strikethrough.or(self.strikethrough),
            double_strikethrough: other.double_strikethrough.or(self.double_strikethrough),
            tracking_em: other.tracking_em.or(self.tracking_em),
            color: other.color.clone().or_else(|| self.color.clone()),
            baseline_shift_pt: other.baseline_shift_pt.or(self.baseline_shift_pt),
            masoretic_variant: other.masoretic_variant.or(self.masoretic_variant),
            opentype_features: other
                .opentype_features
                .clone()
                .or_else(|| self.opentype_features.clone()),
            link_url: other.link_url.clone().or_else(|| self.link_url.clone()),
            link_meta: other.link_meta.clone().or_else(|| self.link_meta.clone()),
        }
    }

    /// Resolves this format against available `CharacterStyle` definitions.
    /// If `character_style_id` matches an existing style, the style's properties are inherited
    /// and any explicit direct overrides in `self` take precedence.
    pub fn resolve_with_styles(&self, styles: &[CharacterStyle]) -> CharacterFormat {
        if let Some(ref sid) = self.character_style_id {
            if let Some(cs) = styles.iter().find(|s| &s.id == sid) {
                return cs.to_format().merged_with(self);
            }
        }
        self.clone()
    }
}

/// Non-destructive Live GREP styling rule (מנוע GREP חי).
///
/// Evaluates a regular expression against paragraph text at layout/render time
/// and dynamically applies a `CharacterStyle` or inline `CharacterFormat` without
/// mutating the underlying document text.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct GrepRule {
    pub id: String,
    pub name: String,
    pub pattern: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub target_style_id: Option<String>,
    #[serde(default)]
    pub format: CharacterFormat,
    #[serde(default = "default_true")]
    pub enabled: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub scope_flow_id: Option<String>,
}

impl GrepRule {
    pub fn new(
        id: impl Into<String>,
        name: impl Into<String>,
        pattern: impl Into<String>,
        format: CharacterFormat,
    ) -> Self {
        Self {
            id: id.into(),
            name: name.into(),
            pattern: pattern.into(),
            target_style_id: None,
            format,
            enabled: true,
            scope_flow_id: None,
        }
    }

    pub fn with_target_style(mut self, style_id: impl Into<String>) -> Self {
        let id = style_id.into();
        self.target_style_id = Some(id.clone());
        if self.format.character_style_id.is_none() {
            self.format.character_style_id = Some(id);
        }
        self
    }

    pub fn with_scope_flow(mut self, flow_id: impl Into<String>) -> Self {
        self.scope_flow_id = Some(flow_id.into());
        self
    }

    /// Resolves the effective `CharacterFormat` for this rule, combining any linked
    /// `CharacterStyle` with the rule's direct `format` overrides.
    pub fn effective_format(&self, char_styles: &[CharacterStyle]) -> CharacterFormat {
        let style_id = self
            .target_style_id
            .as_deref()
            .or(self.format.character_style_id.as_deref());
        let mut base = CharacterFormat::default();
        if let Some(sid) = style_id {
            if let Some(cs) = char_styles.iter().find(|s| s.id == sid) {
                base.character_style_id = Some(cs.id.clone());
                base.font_family = cs.font_family.clone();
                base.font_size_pt = cs.font_size_pt;
                base.font_scale = cs.font_scale;
                if let Some(bold) = cs.bold {
                    base.font_weight = Some(if bold {
                        FONT_WEIGHT_BOLD
                    } else {
                        FONT_WEIGHT_REGULAR
                    });
                }
                base.italic = cs.italic;
                base.tracking_em = cs.tracking_em;
                base.color = cs.color.clone();
                base.baseline_shift_pt = cs.baseline_shift_pt;
                base.masoretic_variant = cs.masoretic_variant;
                base.opentype_features = cs.opentype_features.clone();
            }
        }
        base.merged_with(&self.format)
    }

    /// Standard Torah & Hebrew DTP presets for one-click activation.
    pub fn builtin_presets() -> Vec<Self> {
        vec![
            Self::new(
                "grep-parens-citations",
                "הקטנת מראי מקומות בסוגריים (80%)",
                r"\([^()\n]{1,120}\)",
                CharacterFormat {
                    font_scale: Some(0.80),
                    color: Some(Color::DeviceCmyk {
                        c: 0.0,
                        m: 0.0,
                        y: 0.0,
                        k: 0.65,
                    }),
                    ..Default::default()
                },
            ),
            Self::new(
                "grep-acronyms-gershayim",
                "הדגשת ראשי תיבות (גרשיים)",
                r#"[\u0590-\u05FF]+(?:"|״|'')[\u0590-\u05FF]+"#,
                CharacterFormat {
                    font_weight: Some(FONT_WEIGHT_BOLD),
                    ..Default::default()
                },
            ),
            Self::new(
                "grep-talmud-openings",
                "הדגשת מילות פתיחה בגמרא (אמר רבא, תנו רבנן)",
                r"^(?:אמר רבא|אמר אביי|תנו רבנן|איתמר|בעא מיניה|תא שמע|מתני׳|מתני'|גמ׳|גמ')\b",
                CharacterFormat {
                    font_weight: Some(FONT_WEIGHT_BOLD),
                    ..Default::default()
                },
            ),
            Self::new(
                "grep-section-markers",
                "הדגשת מספרי סעיפים ואותיות (אות א', סעיף ב')",
                r"^(?:אות|סעיף|סימן|הלכה|ענף)\s+[\u05D0-\u05EA]{1,4}[׳'״.]?",
                CharacterFormat {
                    font_weight: Some(FONT_WEIGHT_BOLD),
                    ..Default::default()
                },
            ),
            Self::new(
                "grep-double-quotes",
                "עיצוב ציטוטים במירכאות כפולות",
                r#"(?:"[^"\n]{1,200}"|״[^״\n]{1,200}״)"#,
                CharacterFormat {
                    italic: Some(true),
                    ..Default::default()
                },
            ),
        ]
    }
}

static GREP_REGEX_CACHE: std::sync::OnceLock<
    std::sync::Mutex<std::collections::HashMap<String, std::sync::Arc<regex::Regex>>>,
> = std::sync::OnceLock::new();

fn get_cached_regex(pattern: &str) -> Option<std::sync::Arc<regex::Regex>> {
    let lock =
        GREP_REGEX_CACHE.get_or_init(|| std::sync::Mutex::new(std::collections::HashMap::new()));
    if let Ok(guard) = lock.lock() {
        if let Some(re) = guard.get(pattern) {
            return Some(std::sync::Arc::clone(re));
        }
    }
    let compiled = std::sync::Arc::new(regex::Regex::new(pattern).ok()?);
    if let Ok(mut guard) = lock.lock() {
        if guard.len() > 512 {
            guard.clear();
        }
        guard.insert(pattern.to_string(), std::sync::Arc::clone(&compiled));
    }
    Some(compiled)
}

/// Evaluates nested style rules (e.g., Dibbur HaMatchil up to delimiter) on `text`.
pub fn evaluate_nested_styles(
    text: &str,
    rules: &[NestedStyleRule],
    char_styles: &[CharacterStyle],
) -> Vec<crate::spans::TextSpan> {
    if text.is_empty() || rules.is_empty() {
        return Vec::new();
    }
    let mut out = Vec::new();
    for rule in rules
        .iter()
        .filter(|r| r.enabled && !r.delimiter.is_empty())
    {
        let Some(cstyle) = char_styles.iter().find(|s| s.id == rule.character_style_id) else {
            continue;
        };
        let fmt = cstyle.to_format();
        if fmt.is_empty() {
            continue;
        }
        let target_count = rule.count.max(1);
        let mut found_end_byte = None;
        if rule.delimiter == "word" {
            let mut words = 0usize;
            let mut in_word = false;
            for (b, ch) in text.char_indices() {
                if ch.is_whitespace() {
                    if in_word {
                        words += 1;
                        if words == target_count {
                            found_end_byte =
                                Some(if rule.inclusive { b + ch.len_utf8() } else { b });
                            break;
                        }
                        in_word = false;
                    }
                } else {
                    in_word = true;
                }
            }
            if found_end_byte.is_none() && in_word && words + 1 == target_count {
                found_end_byte = Some(text.len());
            }
        } else {
            let mut search_from = 0usize;
            for occ in 0..target_count {
                if let Some(rel) = text[search_from..].find(&rule.delimiter) {
                    let abs = search_from + rel;
                    if occ + 1 == target_count {
                        found_end_byte = Some(if rule.inclusive {
                            abs + rule.delimiter.len()
                        } else {
                            abs
                        });
                        break;
                    }
                    search_from = abs + rule.delimiter.len();
                } else {
                    break;
                }
            }
        }
        if let Some(end_byte) = found_end_byte {
            let end_chars = text[..end_byte].chars().count();
            if end_chars > 0 {
                out.push(crate::spans::TextSpan::new(0, end_chars, fmt));
            }
        }
    }
    out
}

/// Evaluates active Live GREP rules on `text` without mutating it, and merges
/// the resulting spans with `existing_spans` (explicit `existing_spans` win over
/// GREP rules where both specify the same property).
pub fn evaluate_live_grep_spans(
    text: &str,
    existing_spans: &[crate::spans::TextSpan],
    rules: &[GrepRule],
    char_styles: &[CharacterStyle],
    flow_id: Option<&str>,
) -> Vec<crate::spans::TextSpan> {
    if text.is_empty() {
        return Vec::new();
    }
    let active_rules: Vec<&GrepRule> = rules
        .iter()
        .filter(|r| {
            r.enabled
                && !r.pattern.is_empty()
                && match (&r.scope_flow_id, flow_id) {
                    (Some(scope), Some(fid)) if !scope.is_empty() && scope != "all" => scope == fid,
                    (Some(scope), None) if !scope.is_empty() && scope != "all" => false,
                    _ => true,
                }
        })
        .collect();

    let resolved_existing: Vec<crate::spans::TextSpan> = existing_spans
        .iter()
        .map(|s| {
            if s.format.character_style_id.is_some() {
                let mut resolved = s.clone();
                resolved.format = s.format.resolve_with_styles(char_styles);
                resolved
            } else {
                s.clone()
            }
        })
        .collect();

    if active_rules.is_empty() {
        return resolved_existing;
    }

    // Build byte-offset -> char-offset lookup table for O(log N) / O(1) conversion
    let mut byte_to_char = vec![0usize; text.len() + 1];
    let mut char_count = 0usize;
    for (byte_idx, ch) in text.char_indices() {
        byte_to_char[byte_idx] = char_count;
        char_count += 1;
        let next_byte = byte_idx + ch.len_utf8();
        byte_to_char[next_byte] = char_count;
    }

    let mut combined_spans: Vec<crate::spans::TextSpan> = Vec::new();
    for rule in active_rules {
        let fmt = rule.effective_format(char_styles);
        if fmt.is_empty() {
            continue;
        }
        if let Some(re) = get_cached_regex(&rule.pattern) {
            for mat in re.find_iter(text) {
                let start_char = byte_to_char[mat.start()];
                let end_char = byte_to_char[mat.end()];
                if start_char < end_char {
                    combined_spans.push(crate::spans::TextSpan::new(
                        start_char,
                        end_char,
                        fmt.clone(),
                    ));
                }
            }
        }
    }

    if combined_spans.is_empty() {
        return resolved_existing;
    }

    // Normalize GREP spans first, then layer explicit spans on top so user formatting wins
    let mut normalized_grep = crate::spans::normalize_spans(combined_spans, char_count);
    for exp in resolved_existing {
        normalized_grep.push(exp);
    }
    crate::spans::normalize_spans(normalized_grep, char_count)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn paragraph_style_without_weight_loads_as_regular() {
        let mut json = serde_json::to_value(ParagraphStyle::default()).unwrap();
        assert_eq!(json["font_weight"], 400);
        json.as_object_mut().unwrap().remove("font_weight");
        let style: ParagraphStyle = serde_json::from_value(json).unwrap();
        assert_eq!(style.font_weight, FONT_WEIGHT_REGULAR);
    }

    #[test]
    fn pre_stage_11_style_loads_without_indents_or_direction() {
        let mut json = serde_json::to_value(ParagraphStyle::default()).unwrap();
        let obj = json.as_object_mut().unwrap();
        obj.remove("indent_start_pt");
        obj.remove("indent_end_pt");
        obj.remove("direction");
        let style: ParagraphStyle = serde_json::from_value(json).unwrap();
        assert_eq!(style.indent_start_pt, 0.0);
        assert_eq!(style.indent_end_pt, 0.0);
        assert_eq!(style.direction, None);
    }

    #[test]
    fn legacy_style_patch_json_still_parses() {
        let legacy = r#"{"font_family":null,"font_size_pt":12.0,"line_height_pt":null,
            "alignment":"Center","tracking_em":null,"color":null}"#;
        let patch: StylePatch = serde_json::from_str(legacy).unwrap();
        assert_eq!(patch.font_size_pt, Some(12.0));
        assert_eq!(patch.alignment, Some(TextAlignment::Center));
        assert_eq!(patch.direction, None);
        assert_eq!(patch.font_weight, None);
    }

    #[test]
    fn apply_patch_only_overrides_set_fields() {
        let mut style = ParagraphStyle::default();
        let patch = StylePatch {
            font_size_pt: Some(14.0),
            font_weight: Some(FONT_WEIGHT_BOLD),
            alignment: Some(TextAlignment::Center),
            indent_start_pt: Some(18.0),
            direction: Some(Progression::Ltr),
            ..StylePatch::default()
        };
        style.apply_patch(&patch);
        assert_eq!(style.font_size_pt, 14.0);
        assert_eq!(style.font_weight, FONT_WEIGHT_BOLD);
        assert_eq!(style.alignment, TextAlignment::Center);
        assert_eq!(style.indent_start_pt, 18.0);
        assert_eq!(style.direction, Some(Progression::Ltr));
        // Untouched fields keep the named style's values.
        assert_eq!(style.font_family, "Frank Ruhl Libre");
        assert_eq!(style.line_height_pt, 14.5);
        assert!(StylePatch::default().is_empty());
        assert!(!patch.is_empty());
    }

    #[test]
    fn character_format_serializes_only_set_fields() {
        let fmt = CharacterFormat {
            font_weight: Some(FONT_WEIGHT_BOLD),
            italic: Some(true),
            ..CharacterFormat::default()
        };
        let json = serde_json::to_string(&fmt).unwrap();
        assert_eq!(json, r#"{"font_weight":700,"italic":true}"#);
        let back: CharacterFormat = serde_json::from_str(&json).unwrap();
        assert_eq!(back, fmt);
        assert!(CharacterFormat::default().is_empty());
    }

    #[test]
    fn test_drop_cap_serialization_defaults() {
        let dc = DropCapConfig::default();
        assert!(dc.enabled);
        assert_eq!(dc.lines, 3);
        assert_eq!(dc.characters_count, 1);
        assert!(dc.whole_word);
        assert_eq!(dc.font_weight, FONT_WEIGHT_BOLD);
        assert_eq!(dc.margin_pt, 2.5);
        assert_eq!(dc.font_size_pt, None);

        let json = serde_json::to_string(&dc).unwrap();
        let deserialized: DropCapConfig = serde_json::from_str(&json).unwrap();
        assert_eq!(dc, deserialized);
    }

    #[test]
    fn test_drop_cap_apply_patch_overrides() {
        let mut style = ParagraphStyle::default();
        assert_eq!(style.drop_cap, None);

        let dc = DropCapConfig {
            enabled: true,
            lines: 2,
            characters_count: 1,
            whole_word: false,
            font_family: Some("Frank Ruhl Libre".to_string()),
            font_weight: 800,
            margin_pt: 8.5,
            font_size_pt: Some(36.0),
        };

        let patch = StylePatch {
            drop_cap: Some(dc.clone()),
            ..Default::default()
        };

        style.apply_patch(&patch);
        assert_eq!(style.drop_cap, Some(dc));
    }

    #[test]
    fn test_masoretic_variant_scaling_and_serialization() {
        assert_eq!(MasoreticLetterVariant::Rabbatai.font_size_scale(), 1.30);
        assert_eq!(MasoreticLetterVariant::Zeira.font_size_scale(), 0.72);
        assert_eq!(MasoreticLetterVariant::Teluyah.font_size_scale(), 0.72);
        assert_eq!(MasoreticLetterVariant::Teluyah.baseline_shift_em(), 0.38);
        assert_eq!(MasoreticLetterVariant::Regular.baseline_shift_em(), 0.0);

        let fmt = CharacterFormat {
            masoretic_variant: Some(MasoreticLetterVariant::Teluyah),
            baseline_shift_pt: Some(4.5),
            opentype_features: Some(vec![OpenTypeFeatureSetting::new("ss01", 1)]),
            ..Default::default()
        };
        let json = serde_json::to_string(&fmt).unwrap();
        let parsed: CharacterFormat = serde_json::from_str(&json).unwrap();
        assert_eq!(fmt, parsed);
    }

    #[test]
    fn test_live_grep_rule_presets_and_non_destructive_evaluation() {
        let presets = GrepRule::builtin_presets();
        assert!(presets.len() >= 5);

        let text = "אמר רבא כתבו הרמב\"ם והרשב\"א (שבת דף כג ע״א) בדין נר חנוכה.";
        let spans = evaluate_live_grep_spans(text, &[], &presets, &[], Some("main"));

        // Verify original text was not mutated and spans cover:
        // 1. "אמר רבא" (chars 0..7) -> bold 700
        // 2. "הרמב\"ם", "והרשב\"א", and "ע״א" -> bold 700
        // 3. "(שבת דף כג ע״א)" -> font_scale 0.80 & gray CMYK
        assert!(spans
            .iter()
            .any(|s| s.start == 0 && s.end == 7 && s.format.font_weight == Some(FONT_WEIGHT_BOLD)));
        assert!(spans
            .iter()
            .any(|s| s.format.font_scale == Some(0.80) && s.format.color.is_some()));
        let acronym_spans: Vec<_> = spans
            .iter()
            .filter(|s| s.start > 7 && s.format.font_weight == Some(FONT_WEIGHT_BOLD))
            .collect();
        assert_eq!(acronym_spans.len(), 3);
    }

    #[test]
    fn test_character_style_masoretic_variants_and_resolution() {
        let cs_rabbatai = CharacterStyle::rabbatai("rabbatai", "אות רבתי");
        assert_eq!(cs_rabbatai.font_scale, Some(1.30));
        assert_eq!(cs_rabbatai.baseline_shift_pt, Some(0.0));
        assert_eq!(
            cs_rabbatai.masoretic_variant,
            Some(MasoreticLetterVariant::Rabbatai)
        );
        assert_eq!(
            cs_rabbatai.opentype_features,
            Some(vec![OpenTypeFeatureSetting::new("titl", 1)])
        );

        let cs_zeira = CharacterStyle::zeira("zeira", "אות זעירא");
        assert_eq!(cs_zeira.font_scale, Some(0.72));
        assert_eq!(cs_zeira.baseline_shift_pt, Some(0.0));
        assert_eq!(
            cs_zeira.masoretic_variant,
            Some(MasoreticLetterVariant::Zeira)
        );
        assert_eq!(
            cs_zeira.opentype_features,
            Some(vec![OpenTypeFeatureSetting::new("smcp", 1)])
        );

        let cs_teluyah = CharacterStyle::teluyah("teluyah", "אות תלויה", Some(4.5));
        assert_eq!(cs_teluyah.font_scale, Some(0.72));
        assert_eq!(cs_teluyah.baseline_shift_pt, Some(4.5));
        assert_eq!(
            cs_teluyah.masoretic_variant,
            Some(MasoreticLetterVariant::Teluyah)
        );
        assert_eq!(
            cs_teluyah.opentype_features,
            Some(vec![OpenTypeFeatureSetting::new("sups", 1)])
        );

        let cs_cv = CharacterStyle::with_opentype_feature("cv01", "Torah Variant 1", "cv01", 1);
        assert_eq!(
            cs_cv.opentype_features,
            Some(vec![OpenTypeFeatureSetting::new("cv01", 1)])
        );

        // Resolution via CharacterFormat
        let fmt = CharacterFormat {
            character_style_id: Some("teluyah".to_string()),
            ..Default::default()
        };
        let resolved = fmt.resolve_with_styles(&[cs_teluyah]);
        assert_eq!(resolved.font_scale, Some(0.72));
        assert_eq!(resolved.baseline_shift_pt, Some(4.5));
        assert_eq!(
            resolved.masoretic_variant,
            Some(MasoreticLetterVariant::Teluyah)
        );
        assert_eq!(
            resolved.opentype_features,
            Some(vec![OpenTypeFeatureSetting::new("sups", 1)])
        );

        // Resolution via evaluate_live_grep_spans on existing spans
        let existing = vec![crate::spans::TextSpan::new(0, 1, fmt)];
        let evaluated = evaluate_live_grep_spans(
            "שמע",
            &existing,
            &[],
            &[CharacterStyle::teluyah("teluyah", "אות תלויה", Some(4.5))],
            None,
        );
        assert_eq!(evaluated.len(), 1);
        assert_eq!(evaluated[0].format.font_scale, Some(0.72));
        assert_eq!(evaluated[0].format.baseline_shift_pt, Some(4.5));
    }
}
