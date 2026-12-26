//! Intermediate Representation (IR) for parsed OOXML documents.
//!
//! Decouples XML parsing from `tok-core` mapping so style inheritance,
//! numbering counters, RTL resolution, and diagnostics can be resolved cleanly.

use std::collections::HashMap;

/// Horizontal alignment in OOXML (`w:jc`).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum IrAlignment {
    Left,
    Right,
    Center,
    Both,
    Start,
    End,
}

/// Line spacing rule in OOXML (`w:spacing/@w:lineRule`).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum IrLineRule {
    Auto,
    Exact,
    AtLeast,
}

/// Character-level properties (`w:rPr`).
#[derive(Debug, Clone, Default, PartialEq)]
pub struct IrRunProps {
    pub style_id: Option<String>,
    pub font_ascii: Option<String>,
    pub font_h_ansi: Option<String>,
    pub font_cs: Option<String>,
    pub bold: Option<bool>,
    pub italic: Option<bool>,
    pub underline: Option<bool>,
    pub strike: Option<bool>,
    pub font_size_pt: Option<f32>,
    pub font_size_cs_pt: Option<f32>,
    pub color_hex: Option<String>,
    pub theme_color: Option<String>,
    pub rtl: Option<bool>,
    pub vert_align: Option<IrVertAlign>,
    pub tracking_pt: Option<f32>,
    /// Complex-script (Hebrew/Arabic) bold (`w:bCs`), separate from Latin bold (`w:b`).
    pub bold_cs: Option<bool>,
    /// Complex-script italic (`w:iCs`), separate from Latin italic (`w:i`).
    pub italic_cs: Option<bool>,
    /// Theme font reference for Latin text (`w:rFonts/@w:asciiTheme`, e.g. `minorHAnsi`).
    pub font_ascii_theme: Option<String>,
    /// Theme font reference for complex-script text (`w:rFonts/@w:cstheme`, e.g. `minorBidi`).
    pub font_cs_theme: Option<String>,
    /// Hidden text (`w:vanish`).
    pub vanish: Option<bool>,
    /// All caps (`w:caps`).
    pub caps: Option<bool>,
    /// Forces complex-script formatting for the run (`w:cs`).
    pub cs: Option<bool>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum IrVertAlign {
    Superscript,
    Subscript,
    Baseline,
}

/// Paragraph-level properties (`w:pPr`).
#[derive(Debug, Clone, Default, PartialEq)]
pub struct IrParaProps {
    pub style_id: Option<String>,
    pub alignment: Option<IrAlignment>,
    pub bidi: Option<bool>,
    pub indent_start_pt: Option<f32>,
    pub indent_end_pt: Option<f32>,
    pub first_line_indent_pt: Option<f32>,
    pub hanging_indent_pt: Option<f32>,
    pub space_before_pt: Option<f32>,
    pub space_after_pt: Option<f32>,
    pub line_val: Option<f32>,
    pub line_rule: Option<IrLineRule>,
    pub keep_next: Option<bool>,
    pub keep_lines: Option<bool>,
    pub page_break_before: Option<bool>,
    pub num_id: Option<String>,
    pub ilvl: Option<usize>,
    pub outline_lvl: Option<u8>,
    /// Ignore spacing between paragraphs of the same style (`w:contextualSpacing`).
    pub contextual_spacing: Option<bool>,
    /// `w:spacing/@w:beforeAutospacing`.
    pub before_autospacing: Option<bool>,
    /// `w:spacing/@w:afterAutospacing`.
    pub after_autospacing: Option<bool>,
    /// The paragraph ends a section whose break starts a new page (`w:pPr/w:sectPr`).
    pub section_break_new_page: Option<bool>,
}

/// Inline image reference extracted from `w:drawing` / `a:blip`.
#[derive(Debug, Clone, PartialEq)]
pub struct IrImageRef {
    pub rel_id: String,
    pub width_pt: Option<f32>,
    pub height_pt: Option<f32>,
    pub alt_text: Option<String>,
    pub is_floating: bool,
}

/// Field / hyperlink metadata attached to an inline run.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum IrLinkTarget {
    ExternalUrl(String),
    InternalAnchor(String),
    RelId(String),
}

/// A single inline element inside a paragraph.
#[derive(Debug, Clone, PartialEq)]
pub enum IrInline {
    Text {
        text: String,
        props: Box<IrRunProps>,
        link: Option<IrLinkTarget>,
    },
    NoteRef {
        note_id: String,
        is_endnote: bool,
        custom_mark_follows: bool,
    },
    Image(IrImageRef),
    PageBreak,
}

/// A parsed paragraph in the IR.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct IrParagraph {
    pub props: IrParaProps,
    pub inlines: Vec<IrInline>,
    pub sect_pr: Option<IrSectionProps>,
}

/// Vertical merge state for a table cell (`w:vMerge`).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum IrVMerge {
    Restart,
    Continue,
}

/// A table cell in the IR.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct IrTableCell {
    pub blocks: Vec<IrBlock>,
    pub width_pt: Option<f32>,
    pub col_span: usize,
    pub v_merge: Option<IrVMerge>,
    pub alignment: Option<IrAlignment>,
    pub shading_hex: Option<String>,
    pub theme_fill: Option<String>,
    pub padding_pt: Option<f32>,
}

/// A table row in the IR.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct IrTableRow {
    pub cells: Vec<IrTableCell>,
    pub is_header: bool,
    pub height_pt: Option<f32>,
}

/// A table block in the IR.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct IrTable {
    pub rows: Vec<IrTableRow>,
    pub grid_cols_pt: Vec<f32>,
    pub bidi_visual: Option<bool>,
    pub has_borders: bool,
}

/// Section break type (`w:sectPr/w:type`).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum IrSectionBreakType {
    NextPage,
    OddPage,
    EvenPage,
    Continuous,
}

/// Section properties (`w:sectPr`).
#[derive(Debug, Clone, Default, PartialEq)]
pub struct IrSectionProps {
    pub break_type: Option<IrSectionBreakType>,
    pub page_width_pt: Option<f32>,
    pub page_height_pt: Option<f32>,
    pub margin_top_pt: Option<f32>,
    pub margin_bottom_pt: Option<f32>,
    pub margin_left_pt: Option<f32>,
    pub margin_right_pt: Option<f32>,
    pub column_count: Option<usize>,
    pub column_space_pt: Option<f32>,
    pub column_sep: Option<bool>,
    pub bidi: Option<bool>,
    pub header_rel_ids: Vec<(String, String)>,
    pub footer_rel_ids: Vec<(String, String)>,
}

/// Top-level or cell-level block in the IR.
#[derive(Debug, Clone, PartialEq)]
pub enum IrBlock {
    Paragraph(Box<IrParagraph>),
    Table(IrTable),
}

/// A footnote or endnote entry in the IR.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct IrNote {
    pub id: String,
    pub is_endnote: bool,
    pub paragraphs: Vec<IrParagraph>,
}

/// Complete document IR prior to mapping into `tok-core`.
#[derive(Debug, Clone, Default)]
pub struct IrDocument {
    pub blocks: Vec<IrBlock>,
    pub final_sect_pr: Option<IrSectionProps>,
    pub footnotes: HashMap<String, IrNote>,
    pub endnotes: HashMap<String, IrNote>,
}
