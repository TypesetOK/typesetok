//! Maps resolved OOXML IR into a canonical `tok-core::model::DocumentRoot`
//! with extracted binary assets and structured [`ImportReport`] diagnostics.

use super::archive::{resolve_ooxml_target, DocxPackage};
use super::images::resolve_image_attachment;
use super::ir::{
    IrAlignment, IrBlock, IrDocument, IrInline, IrLineRule, IrLinkTarget, IrParagraph, IrRunProps,
    IrSectionBreakType, IrSectionProps, IrTable, IrVMerge, IrVertAlign,
};
use super::numbering::{NumberingRegistry, NumberingState};
use super::sections::extract_header_footer_text;
use super::settings::DocxSettings;
use super::styles::{
    map_style_id_to_tok, merge_para_props, merge_run_props, StyleKind, StyleSheet, ThemeFonts,
};
use super::{DocxImportError, DocxImportOptions, DocxImportOutput, ImportReport, ImportWarning};
use std::collections::{BTreeSet, HashMap};
use tok_core::anchor::TextAnchor;
use tok_core::header::{HeaderExtractionRule, HeaderFolioPosition, RunningHeaderConfig};
use tok_core::id::{FractionalIndex, NodeId};
use tok_core::model::{
    DocumentRoot, Flow, FlowId, FlowType, ImageAttachment, ParagraphNode, TableBlock, TableCell,
    TableCellMerge, TableRow, TableRules,
};
use tok_core::multi_flow_anchor::{AnchorDefinition, CommentaryLink, MultiFlowAnchorMap};
use tok_core::numbering::{GematriaPunctuation, NumberingFormatter, NumberingScheme};
use tok_core::overrides::{LayoutLockOverrides, PageBreakMode};
use tok_core::spans::TextSpan;
use tok_core::styles::{
    CharacterFormat, CharacterStyle, Color, ParagraphStyle, Progression, StylePatch, TextAlignment,
};

fn parse_hex_color(hex: &str) -> Option<Color> {
    let clean = hex.trim().trim_start_matches('#');
    if clean.len() != 6 {
        return None;
    }
    let r = u8::from_str_radix(&clean[0..2], 16).ok()? as f32 / 255.0;
    let g = u8::from_str_radix(&clean[2..4], 16).ok()? as f32 / 255.0;
    let b = u8::from_str_radix(&clean[4..6], 16).ok()? as f32 / 255.0;
    Some(Color::Rgb { r, g, b })
}

/// Maps `w:jc`. In bidi paragraphs Word stores `left`/`right` logically
/// (`left` = leading edge = right side), so they are exchanged when `swap_left_right`.
fn map_alignment(al: IrAlignment, is_rtl: bool, swap_left_right: bool) -> TextAlignment {
    match al {
        IrAlignment::Left if swap_left_right => TextAlignment::Right,
        IrAlignment::Right if swap_left_right => TextAlignment::Left,
        IrAlignment::Left => TextAlignment::Left,
        IrAlignment::Right => TextAlignment::Right,
        IrAlignment::Center => TextAlignment::Center,
        IrAlignment::Both => TextAlignment::Justified,
        IrAlignment::Start => {
            if is_rtl {
                TextAlignment::Right
            } else {
                TextAlignment::Left
            }
        }
        IrAlignment::End => {
            if is_rtl {
                TextAlignment::Left
            } else {
                TextAlignment::Right
            }
        }
    }
}

fn map_run_props_to_char_format(
    props: &IrRunProps,
    is_rtl: bool,
    link: Option<&IrLinkTarget>,
    theme: &ThemeFonts,
    referenced_fonts: &mut BTreeSet<String>,
) -> CharacterFormat {
    let mut fmt = CharacterFormat::default();

    if let Some(ref sid) = props.style_id {
        fmt.character_style_id = Some(sid.clone());
    }

    let (latin_font, cs_font) = theme.run_fonts(props);
    let font = if is_rtl {
        cs_font.as_ref().or(latin_font.as_ref())
    } else {
        latin_font.as_ref().or(cs_font.as_ref())
    };
    if let Some(f) = font {
        let trimmed = f.trim();
        if !trimmed.is_empty() {
            fmt.font_family = Some(trimmed.to_string());
            referenced_fonts.insert(trimmed.to_string());
        }
    }

    let sz = if is_rtl {
        props.font_size_cs_pt.or(props.font_size_pt)
    } else {
        props.font_size_pt.or(props.font_size_cs_pt)
    };
    if let Some(pt) = sz {
        fmt.font_size_pt = Some(pt);
    }

    // Hebrew/Arabic text follows the complex-script toggles (`w:bCs`, `w:iCs`).
    let bold = if is_rtl {
        props.bold_cs.or(props.bold)
    } else {
        props.bold.or(props.bold_cs)
    };
    let italic = if is_rtl {
        props.italic_cs.or(props.italic)
    } else {
        props.italic.or(props.italic_cs)
    };
    if let Some(b) = bold {
        fmt.font_weight = Some(if b { 700 } else { 400 });
    }
    if let Some(i) = italic {
        fmt.italic = Some(i);
    }
    if let Some(u) = props.underline {
        fmt.underline = Some(u);
    }
    if let Some(s) = props.strike {
        fmt.strikethrough = Some(s);
    }
    if let Some(ref hex) = props.color_hex {
        fmt.color = parse_hex_color(hex);
    } else if let Some(ref tc) = props.theme_color {
        if let Some(resolved_hex) = theme.resolve_color(tc) {
            fmt.color = parse_hex_color(&resolved_hex);
        }
    }
    if let Some(va) = props.vert_align {
        match va {
            IrVertAlign::Superscript => {
                fmt.font_scale = Some(0.68);
                fmt.baseline_shift_pt = Some(3.5);
            }
            IrVertAlign::Subscript => {
                fmt.font_scale = Some(0.68);
                fmt.baseline_shift_pt = Some(-2.0);
            }
            IrVertAlign::Baseline => {}
        }
    }
    if let Some(tr) = props.tracking_pt {
        let base_sz = fmt.font_size_pt.unwrap_or(11.0).max(6.0);
        fmt.tracking_em = Some((tr / base_sz * 1000.0).round() / 1000.0);
    }

    if let Some(target) = link {
        let url = match target {
            IrLinkTarget::ExternalUrl(u) => u.clone(),
            IrLinkTarget::InternalAnchor(a) => format!("#{a}"),
            IrLinkTarget::RelId(r) => format!("#{r}"),
        };
        fmt.link_url = Some(url);
        if fmt.underline.is_none() {
            fmt.underline = Some(true);
        }
        if fmt.color.is_none() {
            fmt.color = parse_hex_color("#0563C1");
        }
    }

    fmt
}

/// Space Word applies for `w:beforeAutospacing` / `w:afterAutospacing`.
const AUTO_SPACING_PT: f32 = 14.0;

/// Line height (pt) of a paragraph: Word's single line is ~1.2 × the font size.
fn line_height_for(props: &super::ir::IrParaProps, font_size: f32) -> f32 {
    let lh = match (props.line_val, props.line_rule.unwrap_or(IrLineRule::Auto)) {
        (Some(v), IrLineRule::Exact) => v / 20.0,
        (Some(v), IrLineRule::AtLeast) => (v / 20.0).max(font_size * 1.2),
        (Some(v), IrLineRule::Auto) => font_size * 1.2 * (v / 240.0).clamp(0.8, 3.0),
        (None, _) => font_size * 1.2,
    };
    (lh * 10.0).round() / 10.0
}

fn build_style_patch(
    props: &super::ir::IrParaProps,
    base_font_size: f32,
    is_rtl: bool,
    swap_left_right: bool,
) -> (StylePatch, Option<LayoutLockOverrides>) {
    let mut patch = StylePatch::default();
    if let Some(al) = props.alignment {
        patch.alignment = Some(map_alignment(al, is_rtl, swap_left_right));
    } else if props.bidi == Some(true) {
        // Word's default alignment is the leading edge.
        patch.alignment = Some(TextAlignment::Right);
    }
    if let Some(b) = props.bidi {
        patch.direction = Some(if b {
            Progression::Rtl
        } else {
            Progression::Ltr
        });
    }
    if let Some(v) = props.indent_start_pt {
        patch.indent_start_pt = Some(v);
    }
    if let Some(v) = props.indent_end_pt {
        patch.indent_end_pt = Some(v);
    }
    if let Some(v) = props.first_line_indent_pt {
        patch.first_line_indent_pt = Some(v);
    } else if let Some(h) = props.hanging_indent_pt {
        patch.first_line_indent_pt = Some(-h);
    }
    if props.before_autospacing == Some(true) {
        patch.space_before_pt = Some(AUTO_SPACING_PT);
    } else if let Some(v) = props.space_before_pt {
        patch.space_before_pt = Some(v);
    }
    if props.after_autospacing == Some(true) {
        patch.space_after_pt = Some(AUTO_SPACING_PT);
    } else if let Some(v) = props.space_after_pt {
        patch.space_after_pt = Some(v);
    }
    if props.line_val.is_some() {
        patch.line_height_pt = Some(line_height_for(props, base_font_size));
    }

    let mut overrides = LayoutLockOverrides::default();
    let mut has_overrides = false;
    if props.keep_lines == Some(true) {
        overrides.keep_lines_together = true;
        has_overrides = true;
    }
    if props.keep_next == Some(true) {
        overrides.may_end_column = false;
        has_overrides = true;
    }
    if props.page_break_before == Some(true) {
        overrides.force_page_break_before = true;
        overrides.page_break_mode = PageBreakMode::Page;
        has_overrides = true;
    }

    (patch, if has_overrides { Some(overrides) } else { None })
}

pub(crate) fn contains_hebrew(text: &str) -> bool {
    text.chars().any(|c| ('\u{0590}'..='\u{05FF}').contains(&c))
}

pub(crate) fn detect_lang_and_dir(
    text: &str,
    settings_rtl: Option<bool>,
) -> (&'static str, &'static str) {
    let mut heb = 0usize;
    let mut lat = 0usize;
    for ch in text.chars() {
        if ('\u{0590}'..='\u{05FF}').contains(&ch) {
            heb += 1;
        } else if ch.is_ascii_alphabetic() {
            lat += 1;
        }
    }
    let lang = if heb > 0 && lat > 0 {
        "mixed"
    } else if heb > 0 || settings_rtl == Some(true) {
        "he"
    } else {
        "en"
    };
    let dir = if heb > 0 || (lat == 0 && settings_rtl.unwrap_or(true)) {
        "rtl"
    } else {
        "ltr"
    };
    (lang, dir)
}

/// Result of mapping one Word paragraph: the story nodes it produced plus the
/// cross-paragraph effects the document loop must apply.
pub(crate) struct ParaMapResult {
    pub nodes: Vec<ParagraphNode>,
    /// Height (pt) of a Word paragraph without content (empty line), carried
    /// as extra space before the next emitted paragraph.
    pub blank_height_pt: Option<f32>,
    /// The next emitted paragraph must start on a new page (page break at the end
    /// of this paragraph, page break in an empty paragraph, or a section break).
    pub break_after: bool,
    /// Style key for `w:contextualSpacing` comparisons.
    pub style_key: String,
    pub contextual_spacing: bool,
}

/// A run of text between page breaks / pictures inside one Word paragraph.
struct TextSegment {
    text: String,
    spans: Vec<TextSpan>,
    notes: Vec<(NodeId, String)>,
    break_before: bool,
}

impl TextSegment {
    fn new(break_before: bool) -> Self {
        Self {
            text: String::new(),
            spans: Vec::new(),
            notes: Vec::new(),
            break_before,
        }
    }
}

enum ParaItem {
    Text(TextSegment),
    Image(Box<ImageAttachment>),
}

fn mark_page_break(node: &mut ParagraphNode) {
    let ov = node
        .overrides
        .get_or_insert_with(LayoutLockOverrides::default);
    ov.force_page_break_before = true;
    ov.page_break_mode = PageBreakMode::Page;
}

/// Adds `extra_pt` to the paragraph's space before (keeping any explicit value).
pub(crate) fn add_space_before(node: &mut ParagraphNode, extra_pt: f32) {
    if extra_pt <= 0.0 {
        return;
    }
    if node.style_patches.is_empty() {
        node.style_patches.push(StylePatch::default());
    }
    let patch = &mut node.style_patches[0];
    let current = patch.space_before_pt.unwrap_or(0.0);
    patch.space_before_pt = Some(((current + extra_pt) * 10.0).round() / 10.0);
}

fn set_space(node: &mut ParagraphNode, before: Option<f32>, after: Option<f32>) {
    if node.style_patches.is_empty() {
        node.style_patches.push(StylePatch::default());
    }
    let patch = &mut node.style_patches[0];
    if before.is_some() {
        patch.space_before_pt = before;
    }
    if after.is_some() {
        patch.space_after_pt = after;
    }
}

pub(crate) fn zero_space_before(node: &mut ParagraphNode) {
    set_space(node, Some(0.0), None);
}

pub(crate) fn zero_space_after(node: &mut ParagraphNode) {
    set_space(node, None, Some(0.0));
}

pub(crate) fn force_page_break(node: &mut ParagraphNode) {
    mark_page_break(node);
}

/// Splits text into Latin-letter parts and other parts, so each part can use the
/// properties of its script (`w:ascii`/`w:sz`/`w:b` vs `w:cs`/`w:szCs`/`w:bCs`).
fn split_by_script(text: &str) -> Vec<(String, bool)> {
    let mut parts: Vec<(String, bool)> = Vec::new();
    for ch in text.chars() {
        let latin = ch.is_ascii_alphabetic() || ('\u{00C0}'..='\u{024F}').contains(&ch);
        match parts.last_mut() {
            Some((buf, is_latin)) if *is_latin == latin => buf.push(ch),
            _ => parts.push((ch.to_string(), latin)),
        }
    }
    parts
}

fn contains_complex_script(text: &str) -> bool {
    contains_hebrew(text)
        || text.chars().any(|c| {
            ('\u{0600}'..='\u{06FF}').contains(&c) || ('\u{FB1D}'..='\u{FB4F}').contains(&c)
        })
}

/// Appends a run's text with its resolved formatting. Returns the largest font
/// size used, or `None` when the run is hidden (`w:vanish`) or empty.
#[allow(clippy::too_many_arguments)]
pub(crate) fn push_run_text(
    out_text: &mut String,
    out_spans: &mut Vec<TextSpan>,
    run_text: &str,
    eff: &IrRunProps,
    para_rtl: bool,
    link: Option<&IrLinkTarget>,
    theme: &ThemeFonts,
    referenced_fonts: &mut BTreeSet<String>,
) -> Option<f32> {
    if run_text.is_empty() || eff.vanish == Some(true) {
        return None;
    }
    let mut max_size: Option<f32> = None;
    for (part, is_latin) in split_by_script(run_text) {
        let complex = if is_latin {
            eff.cs == Some(true)
        } else if contains_complex_script(&part) {
            true
        } else {
            eff.cs == Some(true) || eff.rtl.unwrap_or(para_rtl)
        };
        let fmt = map_run_props_to_char_format(eff, complex, link, theme, referenced_fonts);
        if let Some(sz) = fmt.font_size_pt {
            let scaled = sz * fmt.font_scale.unwrap_or(1.0);
            max_size = Some(max_size.map_or(scaled, |m: f32| m.max(scaled)));
        }
        let piece = if eff.caps == Some(true) && is_latin {
            part.to_uppercase()
        } else {
            part
        };
        let s = out_text.chars().count();
        out_text.push_str(&piece);
        let e = out_text.chars().count();
        if fmt.is_empty() || e <= s {
            continue;
        }
        match out_spans.last_mut() {
            Some(prev) if prev.end == s && prev.format == fmt => prev.end = e,
            _ => out_spans.push(TextSpan::new(s, e, fmt)),
        }
    }
    max_size.or(Some(0.0))
}

/// Trims surrounding whitespace and shifts spans to the trimmed text.
fn trim_segment(text: &str, spans: Vec<TextSpan>) -> (String, Vec<TextSpan>) {
    let lead = text.chars().take_while(|c| c.is_whitespace()).count();
    let trimmed = text.trim().to_string();
    let len = trimmed.chars().count();
    let shifted = spans
        .into_iter()
        .filter_map(|mut sp| {
            sp.start = sp.start.saturating_sub(lead).min(len);
            sp.end = sp.end.saturating_sub(lead).min(len);
            (sp.end > sp.start).then_some(sp)
        })
        .collect();
    (trimmed, shifted)
}

#[allow(clippy::too_many_arguments)]
pub(crate) fn map_ir_paragraph(
    para: &IrParagraph,
    idx_counter: &mut usize,
    sheet: &StyleSheet,
    numbering_reg: &NumberingRegistry,
    numbering_state: &mut NumberingState,
    pkg: &DocxPackage,
    options: &DocxImportOptions,
    ir_doc: &IrDocument,
    extracted_assets: &mut HashMap<String, Vec<u8>>,
    referenced_fonts: &mut BTreeSet<String>,
    emitted_footnotes: &mut Vec<ParagraphNode>,
    anchors: &mut MultiFlowAnchorMap,
    warnings: &mut Vec<ImportWarning>,
    footnote_seq: &mut usize,
    link_count: &mut usize,
    primary_flow_id: &FlowId,
) -> ParaMapResult {
    let mut eff_p = sheet.effective_p_props(para.props.style_id.as_deref());
    merge_para_props(&mut eff_p, &para.props);

    let style_def = eff_p.style_id.as_deref().and_then(|id| sheet.get(id));
    let mut tok_style_id = eff_p
        .style_id
        .as_deref()
        .map(|id| map_style_id_to_tok(id, style_def.map(|s| s.name.as_str())))
        .unwrap_or_else(|| "default-body".to_string());
    let style_key = eff_p.style_id.clone().unwrap_or_default();
    let contextual_spacing = eff_p.contextual_spacing == Some(true);

    let para_is_rtl = eff_p.bidi.unwrap_or(true);
    let base_r = sheet.effective_r_props(eff_p.style_id.as_deref(), None);
    let base_font_sz = base_r
        .font_size_cs_pt
        .or(base_r.font_size_pt)
        .unwrap_or(11.0);

    let mut items: Vec<ParaItem> = Vec::new();
    let mut seg = TextSegment::new(false);
    let mut max_run_sz: f32 = 0.0;

    if let Some(ref num_id) = eff_p.num_id {
        if num_id != "0" {
            let ilvl = eff_p.ilvl.unwrap_or(0);
            let (marker, indent_pt) = numbering_state.next_marker(numbering_reg, num_id, ilvl);
            tok_style_id = "list-item".to_string();
            if eff_p.indent_start_pt.is_none() {
                eff_p.indent_start_pt = Some(indent_pt);
            }
            let prefix = format!("{marker} ");
            let end_c = marker.chars().count();
            seg.text.push_str(&prefix);
            if end_c > 0 {
                seg.spans.push(TextSpan::new(
                    0,
                    end_c,
                    CharacterFormat {
                        font_weight: Some(700),
                        ..Default::default()
                    },
                ));
            }
        }
    }

    let mut inline_idx = 0usize;
    while inline_idx < para.inlines.len() {
        let inline = &para.inlines[inline_idx];
        inline_idx += 1;
        match inline {
            IrInline::PageBreak => {
                // Text after the break starts a new page; text before it stays.
                items.push(ParaItem::Text(std::mem::replace(
                    &mut seg,
                    TextSegment::new(true),
                )));
            }
            IrInline::Image(img_ref) => {
                if let Some(att) =
                    resolve_image_attachment(img_ref, pkg, extracted_assets, warnings)
                {
                    // Keep the picture at its position inside the paragraph; a page
                    // break right before it carries over to the picture.
                    items.push(ParaItem::Text(std::mem::replace(
                        &mut seg,
                        TextSegment::new(false),
                    )));
                    items.push(ParaItem::Image(Box::new(att)));
                }
            }
            IrInline::NoteRef {
                note_id,
                is_endnote,
                custom_mark_follows,
            } => {
                *footnote_seq += 1;
                let seq = *footnote_seq;
                let custom_label = if *custom_mark_follows {
                    para.inlines.get(inline_idx).and_then(|next| {
                        if let IrInline::Text { text: nt, .. } = next {
                            let t = nt.trim();
                            if !t.is_empty() && t.chars().count() <= 6 {
                                Some(t.to_string())
                            } else {
                                None
                            }
                        } else {
                            None
                        }
                    })
                } else {
                    None
                };
                let label = custom_label.unwrap_or_else(|| {
                    if options.footnote_numbering == "numeric" {
                        seq.to_string()
                    } else {
                        NumberingFormatter::format(
                            &NumberingScheme::HebrewGematria(GematriaPunctuation::PlainLetters),
                            seq,
                        )
                    }
                });
                let marker = format!("[{label}]");
                let start = seg.text.chars().count();
                seg.text.push_str(&marker);
                let end = seg.text.chars().count();
                seg.spans.push(TextSpan::new(
                    start,
                    end,
                    CharacterFormat {
                        character_style_id: Some("footnote-ref".to_string()),
                        font_size_pt: Some(8.5),
                        font_weight: Some(700),
                        ..Default::default()
                    },
                ));

                let note_opt = if *is_endnote {
                    ir_doc.endnotes.get(note_id)
                } else {
                    ir_doc.footnotes.get(note_id)
                };
                if let Some(note) = note_opt {
                    let mut first_node_id: Option<NodeId> = None;
                    for (pi, np) in note.paragraphs.iter().enumerate() {
                        let mut note_text = String::new();
                        let mut note_spans: Vec<TextSpan> = Vec::new();
                        if pi == 0 {
                            note_text.push_str(&format!("{label}. "));
                            note_spans.push(TextSpan::new(
                                0,
                                label.chars().count() + 1,
                                CharacterFormat {
                                    font_weight: Some(700),
                                    ..Default::default()
                                },
                            ));
                        }
                        let mut note_p = sheet.effective_p_props(np.props.style_id.as_deref());
                        merge_para_props(&mut note_p, &np.props);
                        let note_rtl = note_p.bidi.unwrap_or(true);
                        for ninl in &np.inlines {
                            if let IrInline::Text {
                                text: nt,
                                props: nrp,
                                link: nlink,
                            } = ninl
                            {
                                let mut eff_nr = sheet.effective_r_props(
                                    np.props.style_id.as_deref(),
                                    nrp.style_id.as_deref(),
                                );
                                merge_run_props(&mut eff_nr, nrp);
                                push_run_text(
                                    &mut note_text,
                                    &mut note_spans,
                                    nt,
                                    &eff_nr,
                                    note_rtl,
                                    nlink.as_ref(),
                                    &sheet.theme,
                                    referenced_fonts,
                                );
                            }
                        }
                        let trimmed_len = note_text.trim_end().chars().count();
                        if trimmed_len == 0 && pi > 0 {
                            continue;
                        }
                        note_spans.retain(|s| s.start < trimmed_len);
                        for s in &mut note_spans {
                            if s.end > trimmed_len {
                                s.end = trimmed_len;
                            }
                        }
                        let fn_idx = emitted_footnotes.len() + 1;
                        let fn_node = ParagraphNode::new(
                            FractionalIndex::new(format!("{fn_idx:06}")),
                            "style-footnotes",
                            note_text.trim_end(),
                        )
                        .with_spans(note_spans);
                        if first_node_id.is_none() {
                            first_node_id = Some(fn_node.id);
                        }
                        seg.notes.push((fn_node.id, label.clone()));
                        emitted_footnotes.push(fn_node);
                    }
                    let _ = first_node_id;
                }
            }
            IrInline::Text {
                text: rt,
                props: rp,
                link,
            } => {
                let mut eff_r =
                    sheet.effective_r_props(eff_p.style_id.as_deref(), rp.style_id.as_deref());
                merge_run_props(&mut eff_r, rp);
                let used = push_run_text(
                    &mut seg.text,
                    &mut seg.spans,
                    rt,
                    &eff_r,
                    para_is_rtl,
                    link.as_ref(),
                    &sheet.theme,
                    referenced_fonts,
                );
                if let Some(sz) = used {
                    max_run_sz = max_run_sz.max(sz);
                    if link.is_some() {
                        *link_count += 1;
                    }
                }
            }
        }
    }
    items.push(ParaItem::Text(seg));

    // Word sizes an auto-spaced line by the largest font on it.
    let line_font_sz = if max_run_sz > 0.0 {
        max_run_sz
    } else {
        base_font_sz
    };
    let swap_left_right = eff_p.bidi == Some(true);
    let (patch, overrides) = build_style_patch(&eff_p, line_font_sz, para_is_rtl, swap_left_right);

    let mut nodes: Vec<ParagraphNode> = Vec::new();
    let mut pending_break = false;
    for item in items {
        match item {
            ParaItem::Text(segment) => {
                if segment.break_before {
                    pending_break = true;
                }
                let (trimmed, spans) = trim_segment(&segment.text, segment.spans);
                if trimmed.is_empty() {
                    continue;
                }
                let mut node = ParagraphNode::new(
                    FractionalIndex::new(format!("{:06}", *idx_counter)),
                    tok_style_id.clone(),
                    &trimmed,
                )
                .with_spans(spans);
                *idx_counter += 1;
                if !patch.is_empty() {
                    node = node.with_patch(patch.clone());
                }
                if let Some(ref ov) = overrides {
                    let mut ov = ov.clone();
                    if !nodes.is_empty() {
                        // `w:pageBreakBefore` applies to the first part only.
                        ov.force_page_break_before = false;
                        ov.page_break_mode = PageBreakMode::default();
                    }
                    node = node.with_overrides(ov);
                }
                if pending_break {
                    mark_page_break(&mut node);
                    pending_break = false;
                }
                for (fn_id, label) in segment.notes {
                    let anchor_id = format!("anc_{}_{}", node.id, fn_id);
                    anchors.register_anchor(
                        AnchorDefinition::new(
                            anchor_id.clone(),
                            primary_flow_id.clone(),
                            node.id,
                            TextAnchor::start_of(node.id),
                        )
                        .with_label(label),
                    );
                    anchors.link_commentary(CommentaryLink::new(
                        FlowId::new("notes"),
                        fn_id,
                        anchor_id,
                    ));
                }
                nodes.push(node);
            }
            ParaItem::Image(mut img) => {
                img.alignment = match (patch.alignment, eff_p.bidi) {
                    (Some(al), _) => al,
                    (None, Some(false)) => TextAlignment::Left,
                    (None, _) => img.alignment,
                };
                let img_patch = StylePatch {
                    alignment: Some(img.alignment),
                    direction: patch.direction,
                    space_before_pt: patch.space_before_pt,
                    space_after_pt: patch.space_after_pt,
                    ..Default::default()
                };
                let mut img_node = ParagraphNode::new(
                    FractionalIndex::new(format!("{:06}", *idx_counter)),
                    "default-body",
                    "",
                )
                .with_image(*img)
                .with_patch(img_patch);
                *idx_counter += 1;
                if pending_break || (nodes.is_empty() && eff_p.page_break_before == Some(true)) {
                    mark_page_break(&mut img_node);
                    pending_break = false;
                }
                nodes.push(img_node);
            }
        }
    }

    let mut break_after = pending_break;
    let mut blank_height_pt = None;
    if nodes.is_empty() {
        if eff_p.page_break_before == Some(true) {
            break_after = true;
        } else if !break_after {
            let line = line_height_for(&eff_p, base_font_sz);
            let before = if eff_p.before_autospacing == Some(true) {
                AUTO_SPACING_PT
            } else {
                eff_p.space_before_pt.unwrap_or(0.0)
            };
            let after = if eff_p.after_autospacing == Some(true) {
                AUTO_SPACING_PT
            } else {
                eff_p.space_after_pt.unwrap_or(0.0)
            };
            blank_height_pt = Some(before + line + after);
        }
    }
    if para.props.section_break_new_page == Some(true) {
        break_after = true;
    }

    ParaMapResult {
        nodes,
        blank_height_pt,
        break_after,
        style_key,
        contextual_spacing,
    }
}

fn map_ir_table(
    tbl: &IrTable,
    sheet: &StyleSheet,
    warnings: &mut Vec<ImportWarning>,
    referenced_fonts: &mut BTreeSet<String>,
) -> TableBlock {
    let mut rows = Vec::new();
    let mut merges: Vec<TableCellMerge> = Vec::new();
    let mut active_vmerges: HashMap<usize, (usize, usize)> = HashMap::new();
    let mut max_cols = tbl.grid_cols_pt.len();
    let mut repeat_header = false;

    for (r_idx, ir_row) in tbl.rows.iter().enumerate() {
        if ir_row.is_header {
            repeat_header = true;
        }
        let mut cells = Vec::new();
        let mut col_cursor = 0usize;

        for ir_cell in &ir_row.cells {
            let col_span = ir_cell.col_span.max(1);
            match ir_cell.v_merge {
                Some(IrVMerge::Restart) => {
                    active_vmerges.insert(col_cursor, (r_idx, col_span));
                }
                Some(IrVMerge::Continue) => {
                    if let Some(&(start_row, cs)) = active_vmerges.get(&col_cursor) {
                        if let Some(existing) = merges
                            .iter_mut()
                            .find(|m| m.row == start_row && m.col == col_cursor)
                        {
                            existing.row_span += 1;
                        } else {
                            merges.push(TableCellMerge {
                                row: start_row,
                                col: col_cursor,
                                row_span: 2,
                                col_span: cs,
                            });
                        }
                    }
                }
                None => {
                    active_vmerges.remove(&col_cursor);
                    if col_span > 1 {
                        merges.push(TableCellMerge {
                            row: r_idx,
                            col: col_cursor,
                            row_span: 1,
                            col_span,
                        });
                    }
                }
            }

            let mut cell_text = String::new();
            let mut cell_spans = Vec::new();
            let mut has_nested_tbl = false;

            for blk in &ir_cell.blocks {
                match blk {
                    IrBlock::Paragraph(p) => {
                        let mut p_text = String::new();
                        let mut p_spans = Vec::new();
                        for inl in &p.inlines {
                            if let IrInline::Text {
                                text: rt,
                                props: rp,
                                link,
                            } = inl
                            {
                                let mut eff_r = sheet.effective_r_props(
                                    p.props.style_id.as_deref(),
                                    rp.style_id.as_deref(),
                                );
                                merge_run_props(&mut eff_r, rp);
                                let cell_rtl = p.props.bidi.unwrap_or(true);
                                push_run_text(
                                    &mut p_text,
                                    &mut p_spans,
                                    rt,
                                    &eff_r,
                                    cell_rtl,
                                    link.as_ref(),
                                    &sheet.theme,
                                    referenced_fonts,
                                );
                            }
                        }
                        if !p_text.is_empty() {
                            if !cell_text.is_empty() {
                                cell_text.push('\u{2028}');
                            }
                            let offset = cell_text.chars().count();
                            cell_text.push_str(&p_text);
                            for mut sp in p_spans {
                                sp.start += offset;
                                sp.end += offset;
                                cell_spans.push(sp);
                            }
                        }
                    }
                    IrBlock::Table(_) => {
                        has_nested_tbl = true;
                    }
                }
            }

            if has_nested_tbl {
                warnings.push(ImportWarning::warn(
                    "DOCX_NESTED_TABLE_SIMPLIFIED",
                    "Nested table inside table cell was simplified",
                ));
            }

            let alignment = ir_cell
                .alignment
                .map(|al| map_alignment(al, tbl.bidi_visual.unwrap_or(true), false));
            let shading_color = ir_cell.shading_hex.clone().or_else(|| {
                ir_cell
                    .theme_fill
                    .as_deref()
                    .and_then(|tf| sheet.theme.resolve_color(tf))
            });
            cells.push(TableCell {
                text: cell_text,
                spans: cell_spans,
                alignment,
                shading_color,
                padding_pt: ir_cell.padding_pt,
            });
            col_cursor += col_span;
        }
        max_cols = max_cols.max(cells.len());
        rows.push(TableRow {
            cells,
            is_header: ir_row.is_header,
            height_pt: ir_row.height_pt,
        });
    }

    let col_widths = if !tbl.grid_cols_pt.is_empty() {
        let sum: f32 = tbl.grid_cols_pt.iter().sum::<f32>().max(1.0);
        tbl.grid_cols_pt
            .iter()
            .map(|w| (*w / sum * 1000.0).round() / 1000.0)
            .collect()
    } else if max_cols > 0 {
        let eq = (1.0 / max_cols as f32 * 1000.0).round() / 1000.0;
        vec![eq; max_cols]
    } else {
        Vec::new()
    };

    TableBlock {
        rows,
        col_widths,
        rules: if tbl.has_borders {
            TableRules::All
        } else {
            TableRules::None
        },
        col_alignments: Vec::new(),
        merges,
        repeat_header,
        allow_row_split: false,
        bidi_visual: tbl.bidi_visual.unwrap_or(false),
    }
}

/// Upper bound for vertical space carried from consecutive empty paragraphs.
const MAX_CARRIED_BLANK_SPACE_PT: f32 = 400.0;

/// Converts [`IrDocument`] and package metadata into [`DocxImportOutput`].
#[allow(clippy::too_many_arguments)]
pub fn map_ir_to_document(
    ir_doc: &IrDocument,
    pkg: &DocxPackage,
    sheet: &StyleSheet,
    numbering_reg: &NumberingRegistry,
    settings: &DocxSettings,
    title: &str,
    options: &DocxImportOptions,
    mut warnings: Vec<ImportWarning>,
) -> Result<DocxImportOutput, DocxImportError> {
    let resolved_title = options
        .title
        .as_deref()
        .or(settings.title.as_deref())
        .unwrap_or(title);
    let mut doc = DocumentRoot::new(resolved_title);
    if let Some(ref author) = settings.author {
        doc.metadata.author = author.clone();
    }

    let mut extracted_assets: HashMap<String, Vec<u8>> = HashMap::new();
    let mut referenced_fonts: BTreeSet<String> = BTreeSet::new();
    let mut numbering_state = NumberingState::default();

    let mut completed_sections: Vec<(Vec<ParagraphNode>, Option<IrSectionProps>)> = Vec::new();
    let mut main_paras: Vec<ParagraphNode> = Vec::new();
    let mut emitted_footnotes: Vec<ParagraphNode> = Vec::new();
    let mut anchors = MultiFlowAnchorMap::default();
    let mut idx_counter = 1usize;
    let mut footnote_seq = 0usize;
    let mut table_count = 0usize;
    let mut link_count = 0usize;
    let primary_flow_id = FlowId::main();

    // Cross-paragraph state: page breaks and empty-line space waiting for the
    // next emitted paragraph, and the previous paragraph for contextual spacing.
    let mut pending_break = false;
    let mut pending_space_pt = 0.0f32;
    let mut prev_para: Option<(String, bool)> = None;

    for blk in &ir_doc.blocks {
        match blk {
            IrBlock::Paragraph(p) => {
                let result = map_ir_paragraph(
                    p,
                    &mut idx_counter,
                    sheet,
                    numbering_reg,
                    &mut numbering_state,
                    pkg,
                    options,
                    ir_doc,
                    &mut extracted_assets,
                    &mut referenced_fonts,
                    &mut emitted_footnotes,
                    &mut anchors,
                    &mut warnings,
                    &mut footnote_seq,
                    &mut link_count,
                    &primary_flow_id,
                );
                let ParaMapResult {
                    mut nodes,
                    blank_height_pt,
                    break_after,
                    style_key,
                    contextual_spacing,
                } = result;
                if nodes.is_empty() {
                    if let Some(h) = blank_height_pt {
                        pending_space_pt = (pending_space_pt + h).min(MAX_CARRIED_BLANK_SPACE_PT);
                    }
                } else {
                    let first = &mut nodes[0];
                    if pending_break {
                        force_page_break(first);
                    } else if pending_space_pt > 0.0 {
                        add_space_before(first, pending_space_pt);
                    }
                    pending_space_pt = 0.0;
                    pending_break = false;

                    // `w:contextualSpacing`: no space between paragraphs of the same style.
                    if let Some((ref prev_key, prev_contextual)) = prev_para {
                        if *prev_key == style_key {
                            if contextual_spacing {
                                zero_space_before(&mut nodes[0]);
                            }
                            if prev_contextual {
                                if let Some(prev_node) = main_paras.last_mut() {
                                    zero_space_after(prev_node);
                                }
                            }
                        }
                    }
                    prev_para = Some((style_key, contextual_spacing));
                    main_paras.extend(nodes);
                }
                if break_after {
                    pending_break = true;
                    pending_space_pt = 0.0;
                }
                if let Some(ref sp) = p.sect_pr {
                    if !main_paras.is_empty() {
                        completed_sections
                            .push((std::mem::take(&mut main_paras), Some(sp.clone())));
                        pending_break = false;
                        pending_space_pt = 0.0;
                        prev_para = None;
                    }
                }
            }
            IrBlock::Table(t) => {
                let tbl_block = map_ir_table(t, sheet, &mut warnings, &mut referenced_fonts);
                if !tbl_block.rows.is_empty() {
                    let mut p = ParagraphNode::new(
                        FractionalIndex::new(format!("{idx_counter:06}")),
                        "default-body",
                        "",
                    );
                    p.table = Some(tbl_block);
                    if pending_break {
                        force_page_break(&mut p);
                    } else if pending_space_pt > 0.0 {
                        add_space_before(&mut p, pending_space_pt);
                    }
                    pending_break = false;
                    pending_space_pt = 0.0;
                    prev_para = None;
                    main_paras.push(p);
                    idx_counter += 1;
                    table_count += 1;
                }
            }
        }
    }

    if main_paras.is_empty() && completed_sections.is_empty() {
        return Err(DocxImportError::EmptyDocument);
    }
    if !main_paras.is_empty() || completed_sections.is_empty() {
        completed_sections.push((main_paras, ir_doc.final_sect_pr.clone()));
    } else if let Some((_, last_sp)) = completed_sections.last_mut() {
        if last_sp.is_none() {
            *last_sp = ir_doc.final_sect_pr.clone();
        }
    }

    // Register custom styles from word/styles.xml on DocumentRoot
    for st in sheet.styles.values() {
        let tok_id = map_style_id_to_tok(&st.id, Some(&st.name));
        match st.kind {
            StyleKind::Paragraph => {
                if !doc.paragraph_styles.iter().any(|ps| ps.id == tok_id) {
                    let mut ps = ParagraphStyle {
                        id: tok_id,
                        name: st.name.clone(),
                        ..Default::default()
                    };
                    let mut r_props = sheet.default_r_props.clone();
                    merge_run_props(&mut r_props, &st.r_props);
                    let (latin_font, cs_font) = sheet.theme.run_fonts(&r_props);
                    if let Some(f) = cs_font.or(latin_font).filter(|f| !f.trim().is_empty()) {
                        referenced_fonts.insert(f.clone());
                        ps.font_family = f;
                    }
                    if let Some(sz) = r_props.font_size_cs_pt.or(r_props.font_size_pt) {
                        ps.font_size_pt = sz;
                    }
                    if let Some(b) = r_props.bold_cs.or(r_props.bold) {
                        ps.font_weight = if b { 700 } else { 400 };
                    }
                    if let Some(ref hex) = r_props.color_hex {
                        if let Some(col) = parse_hex_color(hex) {
                            ps.color = col;
                        }
                    } else if let Some(ref tc) = r_props.theme_color {
                        if let Some(resolved_hex) = sheet.theme.resolve_color(tc) {
                            if let Some(col) = parse_hex_color(&resolved_hex) {
                                ps.color = col;
                            }
                        }
                    }
                    if let Some(al) = st.p_props.alignment {
                        let is_rtl = st
                            .p_props
                            .bidi
                            .unwrap_or(settings.rtl_document.unwrap_or(true));
                        ps.alignment = map_alignment(al, is_rtl, false);
                    }
                    if let Some(sb) = st.p_props.space_before_pt {
                        ps.space_before_pt = sb;
                    }
                    if let Some(sa) = st.p_props.space_after_pt {
                        ps.space_after_pt = sa;
                    }
                    doc.paragraph_styles.push(ps);
                }
            }
            StyleKind::Character if !doc.character_styles.iter().any(|cs| cs.id == st.id) => {
                let mut cs = CharacterStyle::new(st.id.clone(), st.name.clone());
                let (latin_font, cs_font) = sheet.theme.run_fonts(&st.r_props);
                cs.font_family = cs_font.or(latin_font);
                cs.font_size_pt = st.r_props.font_size_cs_pt.or(st.r_props.font_size_pt);
                cs.bold = st.r_props.bold_cs.or(st.r_props.bold);
                cs.italic = st.r_props.italic_cs.or(st.r_props.italic);
                doc.character_styles.push(cs);
            }
            _ => {}
        }
    }

    // Build sections (including intermediate w:pPr/w:sectPr splits) and apply properties
    let mut built_sections: Vec<tok_core::model::SectionNode> = Vec::new();
    let pt_to_mm = |pt: f32| ((pt * 25.4 / 72.0) * 10.0).round() / 10.0;
    for (s_idx, (sec_paras, sect_pr_opt)) in completed_sections.into_iter().enumerate() {
        let mut sec = if s_idx == 0 && !doc.sections.is_empty() {
            doc.sections[0].clone()
        } else {
            tok_core::model::SectionNode::new(format!("חלק {}", s_idx + 1), "body")
        };
        if let Some(flow) = sec.main_flow_mut() {
            flow.paragraphs = sec_paras;
        }
        if let Some(ref sect_pr) = sect_pr_opt {
            if let Some(cols) = sect_pr.column_count {
                if cols > 1 {
                    sec.column_count = Some(cols.clamp(1, 6));
                    sec.column_gutter_pt = sect_pr.column_space_pt;
                    sec.draw_column_rule = sect_pr.column_sep.unwrap_or(false);
                }
            }
            if let Some(bt) = sect_pr.break_type {
                sec.page_break_mode = match bt {
                    IrSectionBreakType::OddPage => PageBreakMode::OddPage,
                    IrSectionBreakType::EvenPage => PageBreakMode::EvenPage,
                    IrSectionBreakType::NextPage => PageBreakMode::Page,
                    IrSectionBreakType::Continuous => PageBreakMode::Auto,
                };
            }
            if options.apply_page_settings {
                if s_idx == 0 {
                    if let (Some(w_pt), Some(h_pt)) =
                        (sect_pr.page_width_pt, sect_pr.page_height_pt)
                    {
                        let mut map = serde_json::Map::new();
                        map.insert("pageWidthMm".into(), serde_json::json!(pt_to_mm(w_pt)));
                        map.insert("pageHeightMm".into(), serde_json::json!(pt_to_mm(h_pt)));
                        if let Some(mt) = sect_pr.margin_top_pt {
                            map.insert("marginTopMm".into(), serde_json::json!(pt_to_mm(mt)));
                        }
                        if let Some(mb) = sect_pr.margin_bottom_pt {
                            map.insert("marginBottomMm".into(), serde_json::json!(pt_to_mm(mb)));
                        }
                        if let Some(ml) = sect_pr.margin_left_pt {
                            map.insert("marginOutsideMm".into(), serde_json::json!(pt_to_mm(ml)));
                        }
                        if let Some(mr) = sect_pr.margin_right_pt {
                            map.insert("marginInsideMm".into(), serde_json::json!(pt_to_mm(mr)));
                        }
                        doc.metadata.document_settings = Some(serde_json::Value::Object(map));
                    }
                } else if sect_pr.page_width_pt.is_some()
                    || sect_pr.margin_top_pt.is_some()
                    || sect_pr.column_count.is_some()
                {
                    let mp_id = format!("docx-section-{}", s_idx + 1);
                    let mut mp = tok_core::master_page::MasterPage {
                        id: mp_id.clone(),
                        name: format!("סקשן {}", s_idx + 1),
                        ..tok_core::master_page::MasterPage::default()
                    };
                    mp.margin_top_mm = sect_pr.margin_top_pt.map(pt_to_mm);
                    mp.margin_bottom_mm = sect_pr.margin_bottom_pt.map(pt_to_mm);
                    mp.margin_inner_mm = sect_pr.margin_right_pt.map(pt_to_mm);
                    mp.margin_outside_mm = sect_pr.margin_left_pt.map(pt_to_mm);
                    mp.columns = sect_pr.column_count.map(|c| c.clamp(1, 6) as u32);
                    mp.column_gap_pt = sect_pr.column_space_pt;
                    doc.master_pages.push(mp);
                    sec.master_page_id = Some(mp_id);
                }
            }
            if !sect_pr.header_rel_ids.is_empty() {
                if let Some(doc_rels) = pkg.relationships.get("word/document.xml") {
                    let mut default_h: Option<String> = None;
                    let mut even_h: Option<String> = None;
                    let mut first_h: Option<String> = None;
                    for (kind, rid) in &sect_pr.header_rel_ids {
                        if let Some(rel) = doc_rels.get(rid) {
                            let target = resolve_ooxml_target("word/document.xml", &rel.target);
                            if let Some(hxml) = pkg.headers.get(&target) {
                                let htxt = extract_header_footer_text(hxml);
                                if !htxt.is_empty() {
                                    match kind.as_str() {
                                        "even" => even_h = Some(htxt),
                                        "first" => first_h = Some(htxt),
                                        _ => default_h = Some(htxt),
                                    }
                                }
                            }
                        }
                    }
                    if first_h.is_some() {
                        warnings.push(ImportWarning::info(
                            "DOCX_FIRST_HEADER_MAPPED",
                            "Section defines a distinct first-page header; suppressing running header on opener master when applicable",
                        ));
                    }
                    if default_h.is_some() || even_h.is_some() {
                        let recto = default_h
                            .clone()
                            .or_else(|| even_h.clone())
                            .unwrap_or_default();
                        let verso = even_h.or(default_h).unwrap_or_default();
                        if doc.running_header.is_none() || s_idx == 0 {
                            doc.running_header = Some(RunningHeaderConfig {
                                recto_rule: HeaderExtractionRule::Static(recto),
                                verso_rule: HeaderExtractionRule::Static(verso),
                                recto_folio: HeaderFolioPosition::OuterMargin,
                                verso_folio: HeaderFolioPosition::OuterMargin,
                                ..Default::default()
                            });
                        }
                    }
                }
            }
            if !sect_pr.footer_rel_ids.is_empty() {
                if let Some(doc_rels) = pkg.relationships.get("word/document.xml") {
                    for (kind, rid) in &sect_pr.footer_rel_ids {
                        if let Some(rel) = doc_rels.get(rid) {
                            let target = resolve_ooxml_target("word/document.xml", &rel.target);
                            if let Some(fxml) = pkg.footers.get(&target) {
                                let ftxt = extract_header_footer_text(fxml);
                                if !ftxt.is_empty() {
                                    warnings.push(ImportWarning::warn(
                                        "DOCX_FOOTER_NOT_MAPPED",
                                        format!("Document footer ({kind}) text was not mapped automatically: {ftxt}"),
                                    ));
                                }
                            }
                        }
                    }
                }
            }
        }
        built_sections.push(sec);
    }
    doc.sections = built_sections;

    if !emitted_footnotes.is_empty() {
        let mut fn_flow = Flow::new(FlowId::new("notes"), FlowType::Footnote);
        fn_flow.paragraphs = emitted_footnotes;
        doc.sections[0].flows.push(fn_flow);
        doc.sections[0].layout_kind = Some("footnote_band".to_string());
    }

    if !anchors.anchors.is_empty() {
        doc.sections[0].anchors = anchors.clone();
        doc.multi_flow_anchors = Some(anchors);
    }

    let all_text: String = doc
        .sections
        .iter()
        .flat_map(|s| s.flows.iter())
        .flat_map(|f| f.paragraphs.iter().map(|p| p.text.as_str()))
        .collect::<Vec<_>>()
        .join(" ");
    let (lang, dir) = detect_lang_and_dir(&all_text, settings.rtl_document);
    doc.metadata.primary_language = lang.to_string();
    doc.metadata.progression = if dir == "rtl" {
        Progression::Rtl
    } else {
        Progression::Ltr
    };

    let paragraph_count: usize = doc
        .sections
        .iter()
        .filter_map(|s| s.main_flow())
        .map(|f| f.paragraphs.len())
        .sum();
    let footnote_count: usize = doc
        .sections
        .iter()
        .filter_map(|s| s.find_flow("notes"))
        .map(|f| f.paragraphs.len())
        .sum();
    let image_count = extracted_assets.len();
    let asset_paths: Vec<String> = extracted_assets.keys().cloned().collect();
    let word_count = all_text.split_whitespace().count();

    let report = ImportReport {
        paragraph_count,
        table_count,
        footnote_count,
        endnote_count: ir_doc.endnotes.len(),
        image_count,
        section_count: doc.sections.len(),
        link_count,
        style_count: sheet.styles.len(),
        word_count,
        detected_language: lang.to_string(),
        detected_direction: dir.to_string(),
        referenced_fonts: referenced_fonts.into_iter().collect(),
        warnings,
    };

    Ok(DocxImportOutput {
        document: doc,
        assets: extracted_assets,
        asset_paths,
        report,
    })
}
