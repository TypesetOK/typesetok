use serde::{Deserialize, Serialize};

fn is_zero_u16(v: &u16) -> bool {
    *v == 0
}

fn is_zero_f32(v: &f32) -> bool {
    *v == 0.0
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
pub struct PhysicalPoint {
    pub x: f32, // in DTP points (pt)
    pub y: f32,
}

#[derive(Debug, Clone, Copy, PartialEq, Default, Serialize, Deserialize)]
pub struct PhysicalRect {
    pub x: f32,
    pub y: f32,
    pub width: f32,
    pub height: f32,
}

impl PhysicalRect {
    pub fn new(x: f32, y: f32, width: f32, height: f32) -> Self {
        Self {
            x,
            y,
            width,
            height,
        }
    }

    pub fn contains_point(&self, pt: PhysicalPoint) -> bool {
        pt.x >= self.x
            && pt.x <= self.x + self.width
            && pt.y >= self.y
            && pt.y <= self.y + self.height
    }

    pub fn a4_portrait() -> Self {
        // A4: 210mm x 297mm = 595.28 pt x 841.89 pt
        Self {
            x: 0.0,
            y: 0.0,
            width: 595.28,
            height: 841.89,
        }
    }
}

/// Font index marking a glyph whose font is unknown (heuristic shaping);
/// renderers resolve such glyphs through their `character`.
pub const UNKNOWN_FONT: u16 = u16::MAX;

#[derive(Debug, Clone, PartialEq, Default, Serialize, Deserialize)]
pub struct GlyphBox {
    pub glyph_id: u32,
    /// UTF-8 byte offset of the glyph's cluster in the paragraph text.
    pub cluster: u32,
    pub x: f32,
    pub y: f32,
    pub width: f32,
    pub height: f32,
    pub character: Option<char>,
    /// Index into the owning line's [`LineBox::fonts`]; glyph ids are only
    /// meaningful in that font.
    #[serde(default)]
    pub font_index: u16,
    /// Index into the owning line's [`LineBox::colors`]; `0` is the paragraph's base color.
    #[serde(default, skip_serializing_if = "is_zero_u16")]
    pub color_index: u16,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub underline: bool,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub italic: bool,
    /// True when bold weight was requested but the resolved font face is not a Bold face,
    /// instructing renderers (PDF / Canvas) to synthesize bold via stroke+fill.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub fake_bold: bool,
    /// Horizontal widening of the glyph shape as a fraction of its natural width
    /// (`0.12` = drawn 12% wider). Set only for Ahalterm letters widened by
    /// justification Tier 2; `width` already holds the whole advance, so the
    /// glyph is drawn scaled from its origin and any remainder stays as a gap.
    #[serde(default, skip_serializing_if = "is_zero_f32")]
    pub stretch: f32,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct VisualLineRun {
    pub text: String,
    pub font_family: String,
    pub font_size_pt: f32,
    pub font_weight: u16,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub italic: bool,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub underline: bool,
    /// CSS-compatible hex string computed by Rust for passive UI painting.
    pub color_css: String,
    pub color: tok_core::styles::Color,
}

#[derive(Debug, Clone, PartialEq, Default, Serialize, Deserialize)]
pub struct LineBox {
    pub line_index: usize,
    pub paragraph_id: Option<tok_core::id::NodeId>,
    pub baseline_y: f32,
    pub height: f32,
    pub width: f32,
    /// Glyphs in visual (left-to-right) order.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub glyphs: Vec<GlyphBox>,
    /// Line text in logical order.
    pub text: String,
    pub is_rtl: bool,
    /// Registered font family names referenced by `GlyphBox::font_index`.
    /// Empty for lines produced without font information.
    #[serde(default)]
    pub fonts: Vec<String>,
    /// Whether this line represents an opening word / drop cap window.
    #[serde(default)]
    pub is_drop_cap: bool,
    /// Horizontal offset of this line relative to the text frame (in pt).
    #[serde(default)]
    pub x_offset: f32,
    /// Paragraph alignment applied to this line.
    #[serde(default)]
    pub alignment: tok_core::styles::TextAlignment,
    /// Palette of colors referenced by `GlyphBox::color_index` (index 0 = paragraph base color).
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub colors: Vec<tok_core::styles::Color>,
    /// Explicit visual runs produced by Rust so the UI paints runs without text-matching heuristics.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub visual_runs: Vec<VisualLineRun>,
    /// Knuth-Plass adjustment ratio `r` for this line (`< 0` shrink, `> 0` stretch), used by
    /// the Justification Heatmap / H&J Violations diagnostic overlay.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub adjustment_ratio: Option<f32>,
    /// Native table row layout attached to this line (used in both body and footnote flows).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub table_row: Option<PlacedTableRowBox>,
    /// Native image attachment positioned at this line (used in footnote flows).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub inline_image: Option<PlacedImageBox>,
}

impl LineBox {
    /// Font family of a glyph on this line, if known.
    pub fn font_of(&self, glyph: &GlyphBox) -> Option<&str> {
        self.fonts
            .get(usize::from(glyph.font_index))
            .map(String::as_str)
    }

    /// Color of a glyph on this line, falling back to paragraph base color or default black.
    pub fn color_of(&self, glyph: &GlyphBox) -> Option<&tok_core::styles::Color> {
        self.colors
            .get(usize::from(glyph.color_index))
            .or_else(|| self.colors.first())
    }

    /// Horizontal extent `(left, right)` of the inked line relative to its
    /// frame; `(0, width)` when the line has no glyphs.
    pub fn horizontal_extent(&self) -> (f32, f32) {
        let mut extent: Option<(f32, f32)> = None;
        for g in &self.glyphs {
            let (l, r) = (g.x, g.x + g.width);
            extent = Some(match extent {
                Some((el, er)) => (el.min(l), er.max(r)),
                None => (l, r),
            });
        }
        extent.unwrap_or((0.0, self.width))
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct TextFrameBox {
    pub frame_id: String,
    pub flow_id: String,
    pub rect: PhysicalRect,
    pub lines: Vec<LineBox>,
}

/// Vector polygon frame boundary placed on a page for clipping and optional border stroke.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct PlacedPolygonFrame {
    pub frame_id: String,
    pub flow_id: String,
    /// Closed polygon vertices in page coordinates (pt, top-down).
    pub vertices: Vec<[f32; 2]>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub stroke_width_pt: Option<f32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub stroke_color: Option<tok_core::styles::Color>,
}

/// Unified shape abstraction across rectangular frames, multi-column regions,
/// arbitrary polygons, and traditional Gemara/Mikraot L-shaped commentary boxes.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub enum TextBoxShape {
    Rect(PhysicalRect),
    Columns {
        bounds: PhysicalRect,
        count: usize,
        gutter_pt: f32,
    },
    Polygon {
        bounds: PhysicalRect,
        vertices: Vec<[f32; 2]>,
    },
    LShape {
        narrow: PhysicalRect,
        wide: PhysicalRect,
    },
}

/// Unified "text box" / bubble model built above `TextFrameBox` and `PolygonFrame`.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct UnifiedTextBox {
    pub id: String,
    pub flow_id: String,
    pub shape: TextBoxShape,
    pub lines: Vec<LineBox>,
}

impl UnifiedTextBox {
    pub fn from_frame(frame: &TextFrameBox) -> Self {
        Self {
            id: frame.frame_id.clone(),
            flow_id: frame.flow_id.clone(),
            shape: TextBoxShape::Rect(frame.rect),
            lines: frame.lines.clone(),
        }
    }

    pub fn bounds(&self) -> PhysicalRect {
        match &self.shape {
            TextBoxShape::Rect(r) => *r,
            TextBoxShape::Columns { bounds, .. } => *bounds,
            TextBoxShape::Polygon { bounds, .. } => *bounds,
            TextBoxShape::LShape { narrow, wide } => {
                let min_x = narrow.x.min(wide.x);
                let min_y = narrow.y.min(wide.y);
                let max_x = (narrow.x + narrow.width).max(wide.x + wide.width);
                let max_y = (narrow.y + narrow.height).max(wide.y + wide.height);
                PhysicalRect::new(min_x, min_y, max_x - min_x, max_y - min_y)
            }
        }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct BreakToken {
    pub section_index: usize,
    pub paragraph_index: usize,
    pub char_offset: usize,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub paragraph_id: Option<tok_core::id::NodeId>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct PlacedTableCellBox {
    /// Cell rectangle relative to the owning row's top-left `(0, 0)`.
    pub rect: PhysicalRect,
    /// Shaped lines inside this cell (positions relative to cell's top-left).
    pub lines: Vec<LineBox>,
    #[serde(default)]
    pub is_header: bool,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct PlacedTableRowBox {
    /// Row dimensions (`x` = 0, `y` = 0, `width`, `height` in pt).
    pub rect: PhysicalRect,
    pub cells: Vec<PlacedTableCellBox>,
    pub rules: tok_core::model::TableRules,
    /// Column boundary X coordinates relative to row left edge (len = cols + 1).
    pub col_xs: Vec<f32>,
    #[serde(default)]
    pub is_header: bool,
    #[serde(default)]
    pub draw_top_rule: bool,
    #[serde(default)]
    pub repeat_header: bool,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct PlacedImageBox {
    pub asset_path: String,
    pub rect: PhysicalRect,
    pub intrinsic_width_px: u32,
    pub intrinsic_height_px: u32,
    pub effective_dpi_x: f32,
    pub effective_dpi_y: f32,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub paragraph_id: Option<tok_core::id::NodeId>,
    #[serde(default)]
    pub wrap_mode: tok_core::model::ImageWrapMode,
    #[serde(default)]
    pub standoff_pt: f32,
    #[serde(default)]
    pub rotation_deg: f32,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub crop: Option<tok_core::model::ImageCropRect>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub border: Option<tok_core::model::ImageBorderStyle>,
    #[serde(default = "default_placed_image_opacity")]
    pub opacity: f32,
}

fn default_placed_image_opacity() -> f32 {
    1.0
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct PlacedOrnamentBox {
    pub ornament_id: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub asset_path: Option<String>,
    pub rect: PhysicalRect,
    pub color: tok_core::styles::Color,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct PageNumberRenderSpec {
    pub placement: String,
    pub font_family: String,
    pub font_size_pt: f32,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub color: Option<tok_core::styles::Color>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub ornament_id: Option<String>,
    #[serde(default)]
    pub embed_in_ornament: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub ornament_rect: Option<PhysicalRect>,
}

#[derive(Debug, Clone, PartialEq, Default, Serialize, Deserialize)]
pub struct PageLayoutBox {
    pub page_index: usize,
    pub page_number_gematria: String,
    pub dimensions: PhysicalRect,
    pub frames: Vec<TextFrameBox>,
    pub break_token: Option<BreakToken>,
    /// Indicates whether this page is an intentionally injected blank page (e.g. Blank Verso Page
    /// to force an opening chapter/siman onto an odd Recto page).
    #[serde(default)]
    pub is_blank: bool,
    /// Vertical column separator rules `(x1, y1, x2, y2)` in page coordinates (pt).
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub column_rules: Vec<(f32, f32, f32, f32)>,
    /// Structured layout & balance diagnostics produced by the Rust engine.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub diagnostics: Vec<crate::diagnostics::LayoutDiagnostic>,
    /// Embedded images placed on this page with computed effective DPI.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub images: Vec<PlacedImageBox>,
    /// Vector ornaments placed on this page.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub ornaments: Vec<PlacedOrnamentBox>,
    /// Optional non-rectangular polygon frame boundaries (for clipping & vector borders).
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub polygon_frames: Vec<PlacedPolygonFrame>,
    /// Optional styling and placement for page number rendering (and ornament embedding).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub page_number_style: Option<PageNumberRenderSpec>,
    /// Resolved dynamic running header for this page (recto/verso + marker range).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub running_header: Option<RunningHeaderBox>,
    /// ID of the Master Page applied to this page.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub master_page_id: Option<String>,
    /// When set on a 2-up imposed press sheet, indicates the center spine X coordinate (pt)
    /// so each half is clipped to its side of the spine during PDF rendering.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub spine_clip_x: Option<f32>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct RunningHeaderBox {
    pub text: String,
    pub folio_text: String,
    pub is_recto: bool,
    pub folio_position: tok_core::header::HeaderFolioPosition,
    pub suppressed: bool,
    pub height_pt: f32,
    /// Baseline of the header line, in page coordinates (top-down, pt).
    #[serde(default)]
    pub baseline_y: f32,
    /// Horizontal extent of the text block the header is centred over.
    #[serde(default)]
    pub left_x: f32,
    #[serde(default)]
    pub right_x: f32,
    #[serde(default)]
    pub font_size_pt: f32,
    /// Font of the body text on the page; empty when unknown.
    #[serde(default)]
    pub font_family: String,
}

impl PageLayoutBox {
    pub fn new(
        page_index: usize,
        page_number_gematria: String,
        dimensions: PhysicalRect,
        frames: Vec<TextFrameBox>,
        break_token: Option<BreakToken>,
    ) -> Self {
        Self {
            page_index,
            page_number_gematria,
            dimensions,
            frames,
            break_token,
            is_blank: false,
            column_rules: Vec::new(),
            diagnostics: Vec::new(),
            images: Vec::new(),
            ornaments: Vec::new(),
            polygon_frames: Vec::new(),
            page_number_style: None,
            running_header: None,
            master_page_id: None,
            spine_clip_x: None,
        }
    }

    pub fn blank(
        page_index: usize,
        page_number_gematria: String,
        dimensions: PhysicalRect,
    ) -> Self {
        Self {
            page_index,
            page_number_gematria,
            dimensions,
            frames: Vec::new(),
            break_token: None,
            is_blank: true,
            column_rules: Vec::new(),
            diagnostics: Vec::new(),
            images: Vec::new(),
            ornaments: Vec::new(),
            polygon_frames: Vec::new(),
            page_number_style: None,
            running_header: None,
            master_page_id: None,
            spine_clip_x: None,
        }
    }
}
