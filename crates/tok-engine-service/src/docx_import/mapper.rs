//! Maps resolved OOXML IR into a canonical `tok-core::model::DocumentRoot`
//! with extracted binary assets and structured [`ImportReport`] diagnostics.

use super::archive::{resolve_ooxml_target, DocxPackage};
use super::images::resolve_image_attachment;
use super::ir::{
    IrAlignment, IrBlock, IrDocument, IrInline, IrLineRule, IrLinkTarget, IrParagraph, IrRunProps,
    IrSectionBreakType, IrTable, IrVMerge, IrVertAlign,
};
use super::numbering::{NumberingRegistry, NumberingState};
use super::sections::extract_header_footer_text;
use super::settings::DocxSettings;
use super::styles::{map_style_id_to_tok, merge_para_props, merge_run_props, StyleKind, StyleSheet};
use super::{DocxImportError, DocxImportOptions, DocxImportOutput, ImportReport, ImportWarning};
use std::collections::{BTreeSet, HashMap};
use tok_core::header::{HeaderExtractionRule, HeaderFolioPosition, RunningHeaderConfig};
use tok_core::id::{FractionalIndex, NodeId};
use tok_core::model::{
    DocumentRoot, Flow, FlowId, FlowType, ParagraphNode, SectionNode, TableBlock, TableCell,
    TableCellMerge, TableRow, TableRules,
};
use tok_core::multi_flow_anchor::{MultiFlowAnchor, MultiFlowAnchorMap};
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

fn map_alignment(al: IrAlignment, is_rtl: bool) -> TextAlignment {
    match al {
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
    referenced_fonts: &mut BTreeSet<String>,
) -> CharacterFormat {
    let mut fmt = CharacterFormat::default();

    if let Some(ref sid) = props.style_id {
        fmt.character_style_id = Some(sid.clone());
    }

    let font = if is_rtl {
        props
            .font_cs
            .as_ref()
            .or(props.font_ascii.as_ref())
            .or(props.font_h_ansi.as_ref())
    } else {
        props
            .font_ascii
            .as_ref()
            .or(props.font_h_ansi.as_ref())
            .or(props.font_cs.as_ref())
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

    if let Some(b) = props.bold {
        fmt.font_weight = Some(if b { 700 } else { 400 });
    }
    if let Some(i) = props.italic {
        fmt.italic = Some(i);
    }
    if let Some(u) = props.underline {
        fmt.underline = Some(u);
    }
    if let Some(ref hex) = props.color_hex {
        fmt.color = parse_hex_color(hex);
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

fn build_style_patch(
    props: &super::ir::IrParaProps,
    base_font_size: f32,
    is_rtl: bool,
) -> (StylePatch, Option<LayoutLockOverrides>) {
    let mut patch = StylePatch::default();
    if let Some(al) = props.alignment {
        patch.alignment = Some(map_alignment(al, is_rtl));
    }
    if let Some(b) = props.bidi {
        patch.direction = Some(if b { Progression::Rtl } else { Progression::Ltr });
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
    if let Some(v) = props.space_before_pt {
        patch.space_before_pt = Some(v);
    }
    if let Some(v) = props.space_after_pt {
        patch.space_after_pt = Some(v);
    }
    if let Some(line_val) = props.line_val {
        let lh = match props.line_rule.unwrap_or(IrLineRule::Auto) {
            IrLineRule::Exact | IrLineRule::AtLeast => (line_val / 20.0 * 10.0).round() / 10.0,
            IrLineRule::Auto => {
                let mult = (line_val / 240.0).clamp(0.8, 3.0);
                ((base_font_size * 1.2 * mult) * 10.0).round() / 10.0
            }
        };
        patch.line_height_pt = Some(lh);
    }

    let mut overrides = LayoutLockOverrides::default();
    let mut has_overrides = false;
    if props.keep_lines == Some(true) {
        overrides.keep_lines_together = true;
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

pub(crate) fn detect_lang_and_dir(text: &str, settings_rtl: Option<bool>) -> (&'static str, &'static str) {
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
) -> Vec<ParagraphNode> {
    let mut eff_p = sheet.effective_p_props(para.props.style_id.as_deref());
    merge_para_props(&mut eff_p, &para.props);

    let style_def = eff_p.style_id.as_deref().and_then(|id| sheet.get(id));
    let mut tok_style_id = eff_p
        .style_id
        .as_deref()
        .map(|id| map_style_id_to_tok(id, style_def.map(|s| s.name.as_str())))
        .unwrap_or_else(|| "default-body".to_string());

    let mut text = String::new();
    let mut spans: Vec<TextSpan> = Vec::new();
    let mut pending_images = Vec::new();
    let mut has_page_break = false;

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
            text.push_str(&prefix);
            if end_c > 0 {
                spans.push(TextSpan::new(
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

    let base_r = sheet.effective_r_props(eff_p.style_id.as_deref(), None);
    let para_is_rtl = eff_p.bidi.unwrap_or(true);
    let base_font_sz = base_r.font_size_cs_pt.or(base_r.font_size_pt).unwrap_or(11.0);
    let (patch, mut overrides) = build_style_patch(&eff_p, base_font_sz, para_is_rtl);

    let mut pending_note_anchors: Vec<(NodeId, String)> = Vec::new();

    for inline in &para.inlines {
        match inline {
            IrInline::PageBreak => {
                has_page_break = true;
            }
            IrInline::Image(img_ref) => {
                if let Some(att) = resolve_image_attachment(img_ref, pkg, extracted_assets, warnings) {
                    pending_images.push(att);
                }
            }
            IrInline::NoteRef { note_id, is_endnote } => {
                *footnote_seq += 1;
                let seq = *footnote_seq;
                let label = if options.footnote_numbering == "numeric" {
                    seq.to_string()
                } else {
                    NumberingFormatter::format(
                        &NumberingScheme::HebrewGematria(GematriaPunctuation::PlainLetters),
                        seq,
                    )
                };
                let marker = format!("[{label}]");
                let start = text.chars().count();
                text.push_str(&marker);
                let end = text.chars().count();
                spans.push(TextSpan::new(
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
                    let mut note_text = format!("{label}. ");
                    let mut note_spans = vec![TextSpan::new(
                        0,
                        label.chars().count() + 1,
                        CharacterFormat {
                            font_weight: Some(700),
                            ..Default::default()
                        },
                    )];
                    for (pi, np) in note.paragraphs.iter().enumerate() {
                        if pi > 0 && !note_text.ends_with(' ') {
                            note_text.push(' ');
                        }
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
                                let run_rtl = eff_nr.rtl.unwrap_or_else(|| contains_hebrew(nt));
                                let fmt = map_run_props_to_char_format(
                                    &eff_nr,
                                    run_rtl,
                                    nlink.as_ref(),
                                    referenced_fonts,
                                );
                                let s = note_text.chars().count();
                                note_text.push_str(nt);
                                let e = note_text.chars().count();
                                if !fmt.is_empty() && e > s {
                                    note_spans.push(TextSpan::new(s, e, fmt));
                                }
                            }
                        }
                    }
                    let fn_idx = emitted_footnotes.len() + 1;
                    let fn_node = ParagraphNode::new(
                        FractionalIndex::new(format!("{fn_idx:06}")),
                        "style-footnotes",
                        &note_text,
                    )
                    .with_spans(note_spans);
                    pending_note_anchors.push((fn_node.id, label));
                    emitted_footnotes.push(fn_node);
                }
            }
            IrInline::Text { text: rt, props: rp, link } => {
                if rt.is_empty() {
                    continue;
                }
                let mut eff_r = sheet.effective_r_props(
                    eff_p.style_id.as_deref(),
                    rp.style_id.as_deref(),
                );
                merge_run_props(&mut eff_r, rp);
                let run_rtl = eff_r.rtl.unwrap_or_else(|| contains_hebrew(rt));
                let fmt = map_run_props_to_char_format(
                    &eff_r,
                    run_rtl,
                    link.as_ref(),
                    referenced_fonts,
                );
                if link.is_some() {
                    *link_count += 1;
                }
                let s = text.chars().count();
                text.push_str(rt);
                let e = text.chars().count();
                if !fmt.is_empty() && e > s {
                    spans.push(TextSpan::new(s, e, fmt));
                }
            }
        }
    }

    if has_page_break {
        let ov = overrides.get_or_insert_with(LayoutLockOverrides::default);
        ov.force_page_break_before = true;
        ov.page_break_mode = PageBreakMode::Page;
    }

    let mut out = Vec::new();
    let trimmed = text.trim();
    if !trimmed.is_empty() || has_page_break {
        let mut node = ParagraphNode::new(
            FractionalIndex::new(format!("{:06}", *idx_counter)),
            tok_style_id,
            trimmed,
        )
        .with_spans(spans);
        *idx_counter += 1;
        if !patch.is_empty() {
            node = node.with_patch(patch);
        }
        if let Some(ov) = overrides {
            node = node.with_overrides(ov);
        }
        for (fn_id, label) in pending_note_anchors {
            anchors.add_anchor(
                MultiFlowAnchor::new(primary_flow_id.clone(), node.id, FlowId::new("notes"), fn_id)
                    .with_label(label),
            );
        }
        if let Some(first_img) = pending_images.first().cloned() {
            if trimmed.is_empty() {
                node = node.with_image(first_img);
                pending_images.remove(0);
            }
        }
        out.push(node);
    }

    for img in pending_images {
        let img_node = ParagraphNode::new(
            FractionalIndex::new(format!("{:06}", *idx_counter)),
            "default-body",
            "",
        )
        .with_image(img);
        *idx_counter += 1;
        out.push(img_node);
    }

    out
}
