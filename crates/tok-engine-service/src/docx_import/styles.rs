//! OOXML `word/styles.xml` parser and `basedOn` inheritance resolver.
//!
//! Also provides shared `quick-xml` parsers for `<w:pPr>` and `<w:rPr>` reused
//! across body paragraphs, tables, and footnotes.

use super::ir::{IrAlignment, IrLineRule, IrParaProps, IrRunProps, IrVertAlign};
use super::DocxImportError;
use quick_xml::events::{BytesStart, Event};
use quick_xml::Reader;
use std::collections::{HashMap, HashSet};
use std::io::BufRead;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum StyleKind {
    Paragraph,
    Character,
    Table,
    Numbering,
}

/// Raw or resolved OOXML style definition.
#[derive(Debug, Clone)]
pub struct DocxStyle {
    pub id: String,
    pub name: String,
    pub kind: StyleKind,
    pub is_default: bool,
    pub based_on: Option<String>,
    pub next_style: Option<String>,
    pub p_props: IrParaProps,
    pub r_props: IrRunProps,
}

/// Resolved stylesheet containing `docDefaults` and all inherited styles.
#[derive(Debug, Clone, Default)]
pub struct StyleSheet {
    pub default_p_props: IrParaProps,
    pub default_r_props: IrRunProps,
    pub styles: HashMap<String, DocxStyle>,
    pub default_paragraph_style_id: Option<String>,
}

impl StyleSheet {
    pub fn get(&self, id: &str) -> Option<&DocxStyle> {
        self.styles.get(id)
    }

    pub fn effective_p_props(&self, style_id: Option<&str>) -> IrParaProps {
        let mut out = self.default_p_props.clone();
        let sid = style_id.or(self.default_paragraph_style_id.as_deref());
        if let Some(s) = sid.and_then(|id| self.styles.get(id)) {
            merge_para_props(&mut out, &s.p_props);
        }
        out
    }

    pub fn effective_r_props(
        &self,
        p_style_id: Option<&str>,
        r_style_id: Option<&str>,
    ) -> IrRunProps {
        let mut out = self.default_r_props.clone();
        let pid = p_style_id.or(self.default_paragraph_style_id.as_deref());
        if let Some(s) = pid.and_then(|id| self.styles.get(id)) {
            merge_run_props(&mut out, &s.r_props);
        }
        if let Some(s) = r_style_id.and_then(|id| self.styles.get(id)) {
            merge_run_props(&mut out, &s.r_props);
        }
        out
    }
}

pub fn merge_para_props(base: &mut IrParaProps, over: &IrParaProps) {
    if over.style_id.is_some() {
        base.style_id = over.style_id.clone();
    }
    if over.alignment.is_some() {
        base.alignment = over.alignment;
    }
    if over.bidi.is_some() {
        base.bidi = over.bidi;
    }
    if over.indent_start_pt.is_some() {
        base.indent_start_pt = over.indent_start_pt;
    }
    if over.indent_end_pt.is_some() {
        base.indent_end_pt = over.indent_end_pt;
    }
    if over.first_line_indent_pt.is_some() {
        base.first_line_indent_pt = over.first_line_indent_pt;
    }
    if over.hanging_indent_pt.is_some() {
        base.hanging_indent_pt = over.hanging_indent_pt;
    }
    if over.space_before_pt.is_some() {
        base.space_before_pt = over.space_before_pt;
    }
    if over.space_after_pt.is_some() {
        base.space_after_pt = over.space_after_pt;
    }
    if over.line_val.is_some() {
        base.line_val = over.line_val;
    }
    if over.line_rule.is_some() {
        base.line_rule = over.line_rule;
    }
    if over.keep_next.is_some() {
        base.keep_next = over.keep_next;
    }
    if over.keep_lines.is_some() {
        base.keep_lines = over.keep_lines;
    }
    if over.page_break_before.is_some() {
        base.page_break_before = over.page_break_before;
    }
    if over.num_id.is_some() {
        base.num_id = over.num_id.clone();
    }
    if over.ilvl.is_some() {
        base.ilvl = over.ilvl;
    }
    if over.outline_lvl.is_some() {
        base.outline_lvl = over.outline_lvl;
    }
}

pub fn merge_run_props(base: &mut IrRunProps, over: &IrRunProps) {
    if over.style_id.is_some() {
        base.style_id = over.style_id.clone();
    }
    if over.font_ascii.is_some() {
        base.font_ascii = over.font_ascii.clone();
    }
    if over.font_h_ansi.is_some() {
        base.font_h_ansi = over.font_h_ansi.clone();
    }
    if over.font_cs.is_some() {
        base.font_cs = over.font_cs.clone();
    }
    if over.bold.is_some() {
        base.bold = over.bold;
    }
    if over.italic.is_some() {
        base.italic = over.italic;
    }
    if over.underline.is_some() {
        base.underline = over.underline;
    }
    if over.strike.is_some() {
        base.strike = over.strike;
    }
    if over.font_size_pt.is_some() {
        base.font_size_pt = over.font_size_pt;
    }
    if over.font_size_cs_pt.is_some() {
        base.font_size_cs_pt = over.font_size_cs_pt;
    }
    if over.color_hex.is_some() {
        base.color_hex = over.color_hex.clone();
    }
    if over.rtl.is_some() {
        base.rtl = over.rtl;
    }
    if over.vert_align.is_some() {
        base.vert_align = over.vert_align;
    }
    if over.tracking_pt.is_some() {
        base.tracking_pt = over.tracking_pt;
    }
}

pub fn attr_val<R: BufRead>(
    _reader: &Reader<R>,
    e: &BytesStart<'_>,
    target: &str,
) -> Option<String> {
    for attr in e.attributes().flatten() {
        if attr.key.local_name().as_ref() == target {
            if let Ok(v) = attr.normalized_value(Default::default()) {
                return Some(v.into_owned());
            }
        }
    }
    None
}

pub fn parse_bool_val<R: BufRead>(reader: &Reader<R>, e: &BytesStart<'_>) -> bool {
    match attr_val(reader, e, "val") {
        Some(v) => {
            let low = v.to_ascii_lowercase();
            !(low == "0" || low == "false" || low == "off" || low == "none")
        }
        None => true,
    }
}

fn parse_twips_f32(s: &str) -> Option<f32> {
    s.trim()
        .parse::<f32>()
        .ok()
        .map(|v| (v / 20.0 * 10.0).round() / 10.0)
}

pub fn parse_alignment_str(s: &str) -> Option<IrAlignment> {
    match s.to_ascii_lowercase().as_str() {
        "left" => Some(IrAlignment::Left),
        "right" => Some(IrAlignment::Right),
        "center" => Some(IrAlignment::Center),
        "both" | "distribute" | "thaidistribute" => Some(IrAlignment::Both),
        "start" => Some(IrAlignment::Start),
        "end" => Some(IrAlignment::End),
        _ => None,
    }
}

/// Parses `<w:pPr>` until `</w:pPr>`.
pub fn parse_ppr_into<R: BufRead>(
    reader: &mut Reader<R>,
    props: &mut IrParaProps,
) -> Result<(), DocxImportError> {
    let mut buf = Vec::new();
    let mut in_num_pr = false;
    loop {
        match reader.read_event_into(&mut buf) {
            Ok(Event::Start(ref e)) => {
                let local = e.local_name();
                match local.as_ref() {
                    "numPr" => in_num_pr = true,
                    "rPr" => {
                        let mut dummy = IrRunProps::default();
                        parse_rpr_into(reader, &mut dummy)?;
                    }
                    _ => handle_ppr_element(reader, e, local.as_ref(), in_num_pr, props),
                }
            }
            Ok(Event::Empty(ref e)) => {
                let local = e.local_name();
                handle_ppr_element(reader, e, local.as_ref(), in_num_pr, props);
            }
            Ok(Event::End(ref e)) => {
                let local = e.local_name();
                if local.as_ref() == "numPr" {
                    in_num_pr = false;
                } else if local.as_ref() == "pPr" {
                    break;
                }
            }
            Ok(Event::Eof) => break,
            Err(e) => {
                return Err(DocxImportError::XmlParse {
                    part: "pPr".to_string(),
                    message: e.to_string(),
                });
            }
            _ => {}
        }
        buf.clear();
    }
    Ok(())
}

fn handle_ppr_element<R: BufRead>(
    reader: &Reader<R>,
    e: &BytesStart<'_>,
    local: &str,
    in_num_pr: bool,
    props: &mut IrParaProps,
) {
    match local {
        "pStyle" => {
            if let Some(v) = attr_val(reader, e, "val") {
                props.style_id = Some(v);
            }
        }
        "jc" => {
            if let Some(v) = attr_val(reader, e, "val") {
                props.alignment = parse_alignment_str(&v);
            }
        }
        "bidi" => {
            props.bidi = Some(parse_bool_val(reader, e));
        }
        "keepNext" => {
            props.keep_next = Some(parse_bool_val(reader, e));
        }
        "keepLines" => {
            props.keep_lines = Some(parse_bool_val(reader, e));
        }
        "pageBreakBefore" => {
            props.page_break_before = Some(parse_bool_val(reader, e));
        }
        "outlineLvl" => {
            if let Some(v) = attr_val(reader, e, "val").and_then(|s| s.parse::<u8>().ok()) {
                props.outline_lvl = Some(v);
            }
        }
        "ind" => {
            if let Some(v) = attr_val(reader, e, "start")
                .or_else(|| attr_val(reader, e, "left"))
                .and_then(|s| parse_twips_f32(&s))
            {
                props.indent_start_pt = Some(v);
            }
            if let Some(v) = attr_val(reader, e, "end")
                .or_else(|| attr_val(reader, e, "right"))
                .and_then(|s| parse_twips_f32(&s))
            {
                props.indent_end_pt = Some(v);
            }
            if let Some(v) = attr_val(reader, e, "firstLine").and_then(|s| parse_twips_f32(&s)) {
                props.first_line_indent_pt = Some(v);
            }
            if let Some(v) = attr_val(reader, e, "hanging").and_then(|s| parse_twips_f32(&s)) {
                props.hanging_indent_pt = Some(v);
            }
        }
        "spacing" => {
            if let Some(v) = attr_val(reader, e, "before").and_then(|s| parse_twips_f32(&s)) {
                props.space_before_pt = Some(v);
            }
            if let Some(v) = attr_val(reader, e, "after").and_then(|s| parse_twips_f32(&s)) {
                props.space_after_pt = Some(v);
            }
            if let Some(v) = attr_val(reader, e, "line").and_then(|s| s.parse::<f32>().ok()) {
                props.line_val = Some(v);
            }
            if let Some(rule) = attr_val(reader, e, "lineRule") {
                props.line_rule = Some(match rule.to_ascii_lowercase().as_str() {
                    "exact" => IrLineRule::Exact,
                    "atleast" => IrLineRule::AtLeast,
                    _ => IrLineRule::Auto,
                });
            }
        }
        "numId" if in_num_pr => {
            if let Some(v) = attr_val(reader, e, "val") {
                props.num_id = Some(v);
            }
        }
        "ilvl" if in_num_pr => {
            if let Some(v) = attr_val(reader, e, "val").and_then(|s| s.parse::<usize>().ok()) {
                props.ilvl = Some(v);
            }
        }
        _ => {}
    }
}

/// Parses `<w:rPr>` until `</w:rPr>`.
pub fn parse_rpr_into<R: BufRead>(
    reader: &mut Reader<R>,
    props: &mut IrRunProps,
) -> Result<(), DocxImportError> {
    let mut buf = Vec::new();
    loop {
        match reader.read_event_into(&mut buf) {
            Ok(Event::Start(ref e)) | Ok(Event::Empty(ref e)) => {
                let local = e.local_name();
                match local.as_ref() {
                    "rStyle" => {
                        if let Some(v) = attr_val(reader, e, "val") {
                            props.style_id = Some(v);
                        }
                    }
                    "rFonts" => {
                        if let Some(v) = attr_val(reader, e, "cs") {
                            props.font_cs = Some(v);
                        }
                        if let Some(v) = attr_val(reader, e, "ascii") {
                            props.font_ascii = Some(v);
                        }
                        if let Some(v) = attr_val(reader, e, "hAnsi") {
                            props.font_h_ansi = Some(v);
                        }
                    }
                    "b" | "bCs" => {
                        props.bold = Some(parse_bool_val(reader, e));
                    }
                    "i" | "iCs" => {
                        props.italic = Some(parse_bool_val(reader, e));
                    }
                    "u" => {
                        props.underline = Some(parse_bool_val(reader, e));
                    }
                    "strike" | "dstrike" => {
                        props.strike = Some(parse_bool_val(reader, e));
                    }
                    "rtl" => {
                        props.rtl = Some(parse_bool_val(reader, e));
                    }
                    "sz" => {
                        if let Some(v) =
                            attr_val(reader, e, "val").and_then(|s| s.parse::<f32>().ok())
                        {
                            props.font_size_pt = Some((v / 2.0 * 10.0).round() / 10.0);
                        }
                    }
                    "szCs" => {
                        if let Some(v) =
                            attr_val(reader, e, "val").and_then(|s| s.parse::<f32>().ok())
                        {
                            props.font_size_cs_pt = Some((v / 2.0 * 10.0).round() / 10.0);
                        }
                    }
                    "color" => {
                        if let Some(v) = attr_val(reader, e, "val") {
                            if !v.eq_ignore_ascii_case("auto") && v.len() == 6 {
                                props.color_hex = Some(format!("#{v}"));
                            }
                        }
                    }
                    "vertAlign" => {
                        if let Some(v) = attr_val(reader, e, "val") {
                            props.vert_align = Some(match v.to_ascii_lowercase().as_str() {
                                "superscript" => IrVertAlign::Superscript,
                                "subscript" => IrVertAlign::Subscript,
                                _ => IrVertAlign::Baseline,
                            });
                        }
                    }
                    "spacing" => {
                        if let Some(v) =
                            attr_val(reader, e, "val").and_then(|s| parse_twips_f32(&s))
                        {
                            props.tracking_pt = Some(v);
                        }
                    }
                    _ => {}
                }
            }
            Ok(Event::End(ref e)) if e.local_name().as_ref() == "rPr" => break,
            Ok(Event::Eof) => break,
            Err(e) => {
                return Err(DocxImportError::XmlParse {
                    part: "rPr".to_string(),
                    message: e.to_string(),
                });
            }
            _ => {}
        }
        buf.clear();
    }
    Ok(())
}

/// Parses `word/styles.xml` and resolves `docDefaults` + `basedOn` inheritance.
pub fn parse_styles_xml(xml: &str) -> Result<StyleSheet, DocxImportError> {
    let mut sheet = StyleSheet::default();
    let mut raw_styles: HashMap<String, DocxStyle> = HashMap::new();
    let mut reader = Reader::from_str(xml);
    reader.config_mut().trim_text(true);

    let mut buf = Vec::new();
    let mut in_doc_defaults = false;
    let mut current_style: Option<DocxStyle> = None;

    loop {
        match reader.read_event_into(&mut buf) {
            Ok(Event::Start(ref e)) => {
                let local = e.local_name();
                match local.as_ref() {
                    "docDefaults" => in_doc_defaults = true,
                    "pPr" if in_doc_defaults => {
                        parse_ppr_into(&mut reader, &mut sheet.default_p_props)?;
                    }
                    "rPr" if in_doc_defaults => {
                        parse_rpr_into(&mut reader, &mut sheet.default_r_props)?;
                    }
                    "style" => {
                        let id = attr_val(&reader, e, "styleId").unwrap_or_default();
                        let kind = match attr_val(&reader, e, "type")
                            .unwrap_or_default()
                            .to_ascii_lowercase()
                            .as_str()
                        {
                            "character" => StyleKind::Character,
                            "table" => StyleKind::Table,
                            "numbering" => StyleKind::Numbering,
                            _ => StyleKind::Paragraph,
                        };
                        let is_default = attr_val(&reader, e, "default")
                            .map(|v| v == "1" || v.eq_ignore_ascii_case("true"))
                            .unwrap_or(false);
                        if !id.is_empty() {
                            current_style = Some(DocxStyle {
                                id: id.clone(),
                                name: id,
                                kind,
                                is_default,
                                based_on: None,
                                next_style: None,
                                p_props: IrParaProps::default(),
                                r_props: IrRunProps::default(),
                            });
                        }
                    }
                    "pPr" if current_style.is_some() => {
                        if let Some(ref mut st) = current_style {
                            parse_ppr_into(&mut reader, &mut st.p_props)?;
                        }
                    }
                    "rPr" if current_style.is_some() => {
                        if let Some(ref mut st) = current_style {
                            parse_rpr_into(&mut reader, &mut st.r_props)?;
                        }
                    }
                    _ => handle_style_meta(&reader, e, local.as_ref(), &mut current_style),
                }
            }
            Ok(Event::Empty(ref e)) => {
                let local = e.local_name();
                handle_style_meta(&reader, e, local.as_ref(), &mut current_style);
            }
            Ok(Event::End(ref e)) => match e.local_name().as_ref() {
                "docDefaults" => in_doc_defaults = false,
                "style" => {
                    if let Some(st) = current_style.take() {
                        if st.is_default && st.kind == StyleKind::Paragraph {
                            sheet.default_paragraph_style_id = Some(st.id.clone());
                        }
                        raw_styles.insert(st.id.clone(), st);
                    }
                }
                _ => {}
            },
            Ok(Event::Eof) => break,
            Err(e) => {
                return Err(DocxImportError::XmlParse {
                    part: "word/styles.xml".to_string(),
                    message: e.to_string(),
                });
            }
            _ => {}
        }
        buf.clear();
    }

    let keys: Vec<String> = raw_styles.keys().cloned().collect();
    for id in keys {
        let mut visited = HashSet::new();
        if let Some(resolved) = resolve_style_chain(&id, &raw_styles, &mut visited) {
            sheet.styles.insert(id, resolved);
        }
    }

    Ok(sheet)
}

fn handle_style_meta<R: BufRead>(
    reader: &Reader<R>,
    e: &BytesStart<'_>,
    local: &str,
    current_style: &mut Option<DocxStyle>,
) {
    let Some(ref mut st) = current_style else {
        return;
    };
    match local {
        "name" => {
            if let Some(v) = attr_val(reader, e, "val") {
                st.name = v;
            }
        }
        "basedOn" => {
            if let Some(v) = attr_val(reader, e, "val") {
                st.based_on = Some(v);
            }
        }
        "next" => {
            if let Some(v) = attr_val(reader, e, "val") {
                st.next_style = Some(v);
            }
        }
        _ => {}
    }
}

fn resolve_style_chain(
    id: &str,
    raw: &HashMap<String, DocxStyle>,
    visited: &mut HashSet<String>,
) -> Option<DocxStyle> {
    let st = raw.get(id)?;
    if !visited.insert(id.to_string()) {
        return Some(st.clone());
    }
    let mut out = st.clone();
    if let Some(ref parent_id) = st.based_on {
        if let Some(parent) = resolve_style_chain(parent_id, raw, visited) {
            let mut merged_p = parent.p_props;
            merge_para_props(&mut merged_p, &st.p_props);
            out.p_props = merged_p;

            let mut merged_r = parent.r_props;
            merge_run_props(&mut merged_r, &st.r_props);
            out.r_props = merged_r;
        }
    }
    Some(out)
}

/// Maps an OOXML style ID and display name to a canonical TypesetOK style ID,
/// preserving custom style IDs when no built-in semantic match applies.
pub fn map_style_id_to_tok(style_id: &str, style_name: Option<&str>) -> String {
    let nv = style_id.trim().to_ascii_lowercase();
    let nn = style_name.unwrap_or("").trim().to_ascii_lowercase();
    let has = |pat: &str| nv.contains(pat) || nn.contains(pat);

    if has("heading 1")
        || has("heading1")
        || nv == "1"
        || has("כותרת 1")
        || has("כותרת1")
        || has("title")
        || has("כותרת ראשית")
    {
        return "heading-1".to_string();
    }
    if has("heading 2")
        || has("heading2")
        || nv == "2"
        || has("כותרת 2")
        || has("כותרת2")
        || has("subtitle")
        || has("כותרת משנה")
    {
        return "heading-2".to_string();
    }
    if has("heading 3") || has("heading3") || nv == "3" || has("כותרת 3") || has("כותרת3")
    {
        return "heading-3".to_string();
    }
    if has("quote") || has("ציטוט") || has("blockquote") {
        return "blockquote".to_string();
    }
    if has("footnote") || has("הערת שוליים") || has("endnote") || has("הערת סיום")
    {
        return "style-footnotes".to_string();
    }
    if has("list") || has("רשימה") {
        return "list-item".to_string();
    }
    if nv == "normal" || has("body") || has("רגיל") || has("גוף הטקסט") {
        return "default-body".to_string();
    }
    if style_id.trim().is_empty() {
        "default-body".to_string()
    } else {
        style_id.trim().to_string()
    }
}
