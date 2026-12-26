//! Streaming `quick-xml` parser for `word/document.xml` body, paragraphs, runs, and fields.

use super::archive::RelTarget;
use super::ir::{
    IrBlock, IrImageRef, IrInline, IrLinkTarget, IrParagraph, IrRunProps, IrSectionProps,
};
use super::styles::{attr_val, parse_ppr_into, parse_rpr_into};
use super::{DocxImportError, ImportWarning};
use quick_xml::events::{BytesStart, Event};
use quick_xml::Reader;
use std::collections::HashMap;
use std::io::BufRead;

/// Parses a field instruction string (`HYPERLINK`, `REF`, `PAGEREF`, etc.).
pub fn parse_field_instruction(raw: &str) -> Option<IrLinkTarget> {
    let trimmed = raw.trim();
    let mut parts = trimmed.splitn(2, char::is_whitespace);
    let kind = parts.next()?.to_ascii_uppercase();
    let rest = parts.next().unwrap_or("").trim();

    if kind == "HYPERLINK" {
        let mut anchor: Option<String> = None;
        let mut url: Option<String> = None;
        let mut tokens = rest.split_whitespace().peekable();
        while let Some(tok) = tokens.next() {
            if tok.eq_ignore_ascii_case("\\l") {
                if let Some(a) = tokens.next() {
                    anchor = Some(a.trim_matches('"').trim_matches('\'').to_string());
                }
            } else if !tok.starts_with('\\') && url.is_none() {
                url = Some(tok.trim_matches('"').trim_matches('\'').to_string());
            }
        }
        return match (url, anchor) {
            (Some(u), Some(a)) => Some(IrLinkTarget::ExternalUrl(format!("{u}#{a}"))),
            (Some(u), None) => Some(IrLinkTarget::ExternalUrl(u)),
            (None, Some(a)) => Some(IrLinkTarget::InternalAnchor(a)),
            (None, None) => None,
        };
    }

    if kind == "REF" || kind == "PAGEREF" {
        let bookmark = rest
            .split_whitespace()
            .find(|t| !t.starts_with('\\'))
            .map(|t| t.trim_matches('"').trim_matches('\'').to_string())?;
        return Some(IrLinkTarget::InternalAnchor(bookmark));
    }

    None
}

#[derive(Debug, Default)]
struct FieldFrame {
    collecting_instr: bool,
    instr_buf: String,
    active_link: Option<IrLinkTarget>,
}

#[derive(Debug, Default)]
struct ComplexFieldState {
    stack: Vec<FieldFrame>,
}

impl ComplexFieldState {
    fn collecting_instr(&self) -> bool {
        self.stack.last().is_some_and(|f| f.collecting_instr)
    }

    fn active_link(&self) -> Option<IrLinkTarget> {
        self.stack.iter().rev().find_map(|f| f.active_link.clone())
    }

    fn push_instr(&mut self, text: &str) {
        if let Some(top) = self.stack.last_mut() {
            if top.collecting_instr {
                top.instr_buf.push_str(text);
            }
        }
    }

    fn begin(&mut self) {
        self.stack.push(FieldFrame {
            collecting_instr: true,
            instr_buf: String::new(),
            active_link: None,
        });
    }

    fn separate(&mut self) {
        if let Some(top) = self.stack.last_mut() {
            top.collecting_instr = false;
            top.active_link = parse_field_instruction(&top.instr_buf);
        }
    }

    fn end(&mut self) {
        self.stack.pop();
    }
}

/// Skips all events until the matching closing tag of `target_local`.
pub fn skip_element<R: BufRead>(
    reader: &mut Reader<R>,
    target_local: &str,
) -> Result<(), DocxImportError> {
    let mut buf = Vec::new();
    let mut depth = 1usize;
    loop {
        match reader.read_event_into(&mut buf) {
            Ok(Event::Start(ref e)) if e.local_name().as_ref() == target_local => depth += 1,
            Ok(Event::End(ref e)) if e.local_name().as_ref() == target_local => {
                depth -= 1;
                if depth == 0 {
                    break;
                }
            }
            Ok(Event::Eof) => break,
            Err(e) => {
                return Err(DocxImportError::XmlParse {
                    part: target_local.to_string(),
                    message: e.to_string(),
                });
            }
            _ => {}
        }
        buf.clear();
    }
    Ok(())
}

/// Parses `<w:p>` until `</w:p>`.
pub fn parse_paragraph<R: BufRead>(
    reader: &mut Reader<R>,
    rels: &HashMap<String, RelTarget>,
    warnings: &mut Vec<ImportWarning>,
) -> Result<IrParagraph, DocxImportError> {
    let mut para = IrParagraph::default();
    let mut buf = Vec::new();
    let mut field_state = ComplexFieldState::default();
    let mut hyperlink_stack: Vec<Option<IrLinkTarget>> = Vec::new();

    loop {
        match reader.read_event_into(&mut buf) {
            Ok(Event::Start(ref e)) => {
                let local = e.local_name();
                match local.as_ref() {
                    "pPr" => {
                        parse_ppr_into(reader, &mut para.props)?;
                    }
                    "hyperlink" => {
                        let anchor = attr_val(reader, e, "anchor");
                        let rid = attr_val(reader, e, "id");
                        let link = if let Some(a) = anchor {
                            Some(IrLinkTarget::InternalAnchor(a))
                        } else if let Some(id) = rid {
                            if let Some(rel) = rels.get(&id) {
                                Some(IrLinkTarget::ExternalUrl(rel.target.clone()))
                            } else {
                                Some(IrLinkTarget::RelId(id))
                            }
                        } else {
                            None
                        };
                        hyperlink_stack.push(link);
                    }
                    "fldSimple" => {
                        let instr = attr_val(reader, e, "instr").unwrap_or_default();
                        hyperlink_stack.push(parse_field_instruction(&instr));
                    }
                    "del" => {
                        skip_element(reader, "del")?;
                        warnings.push(ImportWarning::info(
                            "DOCX_TRACKED_DELETION_SKIPPED",
                            "Skipped tracked deletion (<w:del>) during import",
                        ));
                    }
                    "moveFrom" => {
                        skip_element(reader, "moveFrom")?;
                        warnings.push(ImportWarning::info(
                            "DOCX_TRACKED_MOVE_FROM_SKIPPED",
                            "Skipped tracked move source (<w:moveFrom>) to avoid duplicating text",
                        ));
                    }
                    "oMath" | "oMathPara" => {
                        let tag = local.as_ref().to_string();
                        skip_element(reader, &tag)?;
                        warnings.push(ImportWarning::warn(
                            "DOCX_OMML_UNSUPPORTED",
                            "Equation (OMML) was skipped during DOCX import",
                        ));
                    }
                    "pict" => {
                        skip_element(reader, "pict")?;
                        warnings.push(ImportWarning::warn(
                            "DOCX_VML_UNSUPPORTED",
                            "Legacy VML shape or drawing (<w:pict>) was skipped during DOCX import",
                        ));
                    }
                    "Fallback" => {
                        skip_element(reader, "Fallback")?;
                    }
                    "r" => {
                        let current_link = hyperlink_stack
                            .last()
                            .and_then(|l| l.clone())
                            .or_else(|| field_state.active_link());
                        parse_run(
                            reader,
                            rels,
                            current_link,
                            &mut field_state,
                            &mut para.inlines,
                            warnings,
                        )?;
                    }
                    _ => {}
                }
            }
            Ok(Event::Empty(ref e)) => {
                let local = e.local_name();
                if local.as_ref() == "br" && attr_val(reader, e, "type").as_deref() == Some("page")
                {
                    para.inlines.push(IrInline::PageBreak);
                }
            }
            Ok(Event::End(ref e)) => match e.local_name().as_ref() {
                "hyperlink" | "fldSimple" => {
                    hyperlink_stack.pop();
                }
                "p" => break,
                _ => {}
            },
            Ok(Event::Eof) => break,
            Err(e) => {
                return Err(DocxImportError::XmlParse {
                    part: "w:p".to_string(),
                    message: e.to_string(),
                });
            }
            _ => {}
        }
        buf.clear();
    }

    Ok(para)
}

fn parse_run<R: BufRead>(
    reader: &mut Reader<R>,
    rels: &HashMap<String, RelTarget>,
    link: Option<IrLinkTarget>,
    field_state: &mut ComplexFieldState,
    out: &mut Vec<IrInline>,
    warnings: &mut Vec<ImportWarning>,
) -> Result<(), DocxImportError> {
    let mut props = IrRunProps::default();
    let mut buf = Vec::new();
    let mut text_buf = String::new();
    let mut in_text = false;
    let mut in_instr = false;

    loop {
        match reader.read_event_into(&mut buf) {
            Ok(Event::Start(ref e)) => {
                let local = e.local_name();
                match local.as_ref() {
                    "rPr" => parse_rpr_into(reader, &mut props)?,
                    "t" => in_text = true,
                    "instrText" => in_instr = true,
                    "drawing" => {
                        if let Some((img, txbx_inlines)) =
                            parse_drawing_inline(reader, rels, warnings)?
                        {
                            flush_text(&mut text_buf, &props, &link, out);
                            if let Some(image) = img {
                                out.push(IrInline::Image(image));
                            }
                            out.extend(txbx_inlines);
                        }
                    }
                    "pict" => {
                        skip_element(reader, "pict")?;
                        warnings.push(ImportWarning::warn(
                            "DOCX_VML_UNSUPPORTED",
                            "Legacy VML shape or drawing (<w:pict>) was skipped during DOCX import",
                        ));
                    }
                    _ => handle_run_empty(
                        reader,
                        e,
                        local.as_ref(),
                        field_state,
                        &mut text_buf,
                        &props,
                        &link,
                        out,
                    ),
                }
            }
            Ok(Event::Empty(ref e)) => {
                let local = e.local_name();
                handle_run_empty(
                    reader,
                    e,
                    local.as_ref(),
                    field_state,
                    &mut text_buf,
                    &props,
                    &link,
                    out,
                );
            }
            Ok(Event::Text(ref e)) => {
                let raw: &str = e.as_ref();
                let t = quick_xml::escape::unescape(raw).unwrap_or(std::borrow::Cow::Borrowed(raw));
                if in_text && !field_state.collecting_instr() {
                    text_buf.push_str(&t);
                } else if in_instr && field_state.collecting_instr() {
                    field_state.push_instr(&t);
                }
            }
            Ok(Event::End(ref e)) => match e.local_name().as_ref() {
                "t" => in_text = false,
                "instrText" => in_instr = false,
                "r" => break,
                _ => {}
            },
            Ok(Event::Eof) => break,
            Err(e) => {
                return Err(DocxImportError::XmlParse {
                    part: "w:r".to_string(),
                    message: e.to_string(),
                });
            }
            _ => {}
        }
        buf.clear();
    }

    flush_text(&mut text_buf, &props, &link, out);
    Ok(())
}

#[allow(clippy::too_many_arguments)]
fn handle_run_empty<R: BufRead>(
    reader: &Reader<R>,
    e: &BytesStart<'_>,
    local: &str,
    field_state: &mut ComplexFieldState,
    text_buf: &mut String,
    props: &IrRunProps,
    link: &Option<IrLinkTarget>,
    out: &mut Vec<IrInline>,
) {
    match local {
        "tab" | "ptab" => text_buf.push('\t'),
        "sym" => {
            // Symbol-font characters (Wingdings, Symbol, ...) used as icons and bullets.
            let code = attr_val(reader, e, "char")
                .and_then(|c| u32::from_str_radix(c.trim(), 16).ok())
                .and_then(char::from_u32);
            if let Some(ch) = code {
                flush_text(text_buf, props, link, out);
                let mut sym_props = props.clone();
                if let Some(font) = attr_val(reader, e, "font").filter(|f| !f.trim().is_empty()) {
                    sym_props.font_ascii = Some(font.clone());
                    sym_props.font_h_ansi = Some(font.clone());
                    sym_props.font_cs = Some(font);
                    sym_props.font_ascii_theme = None;
                    sym_props.font_cs_theme = None;
                }
                out.push(IrInline::Text {
                    text: ch.to_string(),
                    props: Box::new(sym_props),
                    link: link.clone(),
                });
            }
        }
        "br" | "cr" => {
            if attr_val(reader, e, "type").as_deref() == Some("page") {
                flush_text(text_buf, props, link, out);
                out.push(IrInline::PageBreak);
            } else {
                text_buf.push('\u{2028}');
            }
        }
        "noBreakHyphen" => text_buf.push('\u{2011}'),
        "softHyphen" => text_buf.push('\u{00AD}'),
        "fldChar" => {
            if let Some(ft) = attr_val(reader, e, "fldCharType") {
                match ft.as_str() {
                    "begin" => field_state.begin(),
                    "separate" => field_state.separate(),
                    "end" => field_state.end(),
                    _ => {}
                }
            }
        }
        "footnoteReference" => {
            if let Some(id) = attr_val(reader, e, "id") {
                let custom_mark_follows = attr_val(reader, e, "customMarkFollows")
                    .is_some_and(|v| v == "1" || v.eq_ignore_ascii_case("true"));
                flush_text(text_buf, props, link, out);
                out.push(IrInline::NoteRef {
                    note_id: id,
                    is_endnote: false,
                    custom_mark_follows,
                });
            }
        }
        "endnoteReference" => {
            if let Some(id) = attr_val(reader, e, "id") {
                let custom_mark_follows = attr_val(reader, e, "customMarkFollows")
                    .is_some_and(|v| v == "1" || v.eq_ignore_ascii_case("true"));
                flush_text(text_buf, props, link, out);
                out.push(IrInline::NoteRef {
                    note_id: id,
                    is_endnote: true,
                    custom_mark_follows,
                });
            }
        }
        _ => {}
    }
}

fn flush_text(
    text_buf: &mut String,
    props: &IrRunProps,
    link: &Option<IrLinkTarget>,
    out: &mut Vec<IrInline>,
) {
    if !text_buf.is_empty() {
        out.push(IrInline::Text {
            text: std::mem::take(text_buf),
            props: Box::new(props.clone()),
            link: link.clone(),
        });
    }
}

type ParsedDrawing = (Option<IrImageRef>, Vec<IrInline>);

/// Parses `<w:drawing>` until `</w:drawing>`, extracting `IrImageRef` and any `w:txbxContent` text.
fn parse_drawing_inline<R: BufRead>(
    reader: &mut Reader<R>,
    rels: &HashMap<String, RelTarget>,
    warnings: &mut Vec<ImportWarning>,
) -> Result<Option<ParsedDrawing>, DocxImportError> {
    let mut buf = Vec::new();
    let mut rel_id: Option<String> = None;
    let mut width_pt: Option<f32> = None;
    let mut height_pt: Option<f32> = None;
    let mut alt_text: Option<String> = None;
    let mut is_floating = false;
    let mut txbx_inlines: Vec<IrInline> = Vec::new();

    loop {
        match reader.read_event_into(&mut buf) {
            Ok(Event::Start(ref e)) => {
                let local = e.local_name();
                match local.as_ref() {
                    "anchor" => is_floating = true,
                    "Fallback" => skip_element(reader, "Fallback")?,
                    "txbxContent" => {
                        let mut tb_buf = Vec::new();
                        loop {
                            match reader.read_event_into(&mut tb_buf) {
                                Ok(Event::Start(ref pe)) if pe.local_name().as_ref() == "p" => {
                                    let p = parse_paragraph(reader, rels, warnings)?;
                                    if !txbx_inlines.is_empty() && !p.inlines.is_empty() {
                                        txbx_inlines.push(IrInline::Text {
                                            text: " ".to_string(),
                                            props: Box::new(IrRunProps::default()),
                                            link: None,
                                        });
                                    }
                                    txbx_inlines.extend(p.inlines);
                                }
                                Ok(Event::End(ref pe))
                                    if pe.local_name().as_ref() == "txbxContent" =>
                                {
                                    break
                                }
                                Ok(Event::Eof) => break,
                                Err(err) => {
                                    return Err(DocxImportError::XmlParse {
                                        part: "w:txbxContent".to_string(),
                                        message: err.to_string(),
                                    });
                                }
                                _ => {}
                            }
                            tb_buf.clear();
                        }
                        if !txbx_inlines.is_empty() {
                            warnings.push(ImportWarning::info(
                                "DOCX_TEXTBOX_FLATTENED",
                                "Extracted text box (<w:txbxContent>) inline to preserve content",
                            ));
                        }
                    }
                    "extent" => {
                        if let Some(cx) =
                            attr_val(reader, e, "cx").and_then(|s| s.parse::<f32>().ok())
                        {
                            width_pt = Some((cx / 12700.0 * 10.0).round() / 10.0);
                        }
                        if let Some(cy) =
                            attr_val(reader, e, "cy").and_then(|s| s.parse::<f32>().ok())
                        {
                            height_pt = Some((cy / 12700.0 * 10.0).round() / 10.0);
                        }
                    }
                    "docPr" => {
                        if let Some(d) =
                            attr_val(reader, e, "descr").or_else(|| attr_val(reader, e, "title"))
                        {
                            if !d.trim().is_empty() {
                                alt_text = Some(d);
                            }
                        }
                    }
                    "blip" => {
                        if let Some(r) =
                            attr_val(reader, e, "embed").or_else(|| attr_val(reader, e, "link"))
                        {
                            rel_id = Some(r);
                        }
                    }
                    _ => {}
                }
            }
            Ok(Event::Empty(ref e)) => {
                let local = e.local_name();
                match local.as_ref() {
                    "extent" => {
                        if let Some(cx) =
                            attr_val(reader, e, "cx").and_then(|s| s.parse::<f32>().ok())
                        {
                            width_pt = Some((cx / 12700.0 * 10.0).round() / 10.0);
                        }
                        if let Some(cy) =
                            attr_val(reader, e, "cy").and_then(|s| s.parse::<f32>().ok())
                        {
                            height_pt = Some((cy / 12700.0 * 10.0).round() / 10.0);
                        }
                    }
                    "docPr" => {
                        if let Some(d) =
                            attr_val(reader, e, "descr").or_else(|| attr_val(reader, e, "title"))
                        {
                            if !d.trim().is_empty() {
                                alt_text = Some(d);
                            }
                        }
                    }
                    "blip" => {
                        if let Some(r) =
                            attr_val(reader, e, "embed").or_else(|| attr_val(reader, e, "link"))
                        {
                            rel_id = Some(r);
                        }
                    }
                    _ => {}
                }
            }
            Ok(Event::End(ref e)) if e.local_name().as_ref() == "drawing" => break,
            Ok(Event::Eof) => break,
            Err(e) => {
                return Err(DocxImportError::XmlParse {
                    part: "w:drawing".to_string(),
                    message: e.to_string(),
                });
            }
            _ => {}
        }
        buf.clear();
    }

    let img = rel_id.map(|id| IrImageRef {
        rel_id: id,
        width_pt,
        height_pt,
        alt_text,
        is_floating,
    });
    if img.is_none() && txbx_inlines.is_empty() {
        Ok(None)
    } else {
        Ok(Some((img, txbx_inlines)))
    }
}

/// Parses `word/document.xml` body blocks.
pub fn parse_document_body(
    xml: &str,
    rels: &HashMap<String, RelTarget>,
    warnings: &mut Vec<ImportWarning>,
) -> Result<(Vec<IrBlock>, Option<IrSectionProps>), DocxImportError> {
    let mut reader = Reader::from_str(xml);
    reader.config_mut().trim_text(false);
    let mut buf = Vec::new();
    let mut blocks = Vec::new();
    let mut final_sect_pr = None;

    loop {
        match reader.read_event_into(&mut buf) {
            Ok(Event::Start(ref e)) => match e.local_name().as_ref() {
                "p" => {
                    let para = parse_paragraph(&mut reader, rels, warnings)?;
                    blocks.push(IrBlock::Paragraph(Box::new(para)));
                }
                "tbl" => {
                    let tbl = super::tables::parse_table(&mut reader, rels, warnings)?;
                    blocks.push(IrBlock::Table(tbl));
                }
                "sectPr" => {
                    final_sect_pr = Some(super::sections::parse_sect_pr(&mut reader)?);
                }
                "del" => {
                    skip_element(&mut reader, "del")?;
                    warnings.push(ImportWarning::info(
                        "DOCX_TRACKED_DELETION_SKIPPED",
                        "Skipped tracked deletion (<w:del>) during import",
                    ));
                }
                "Fallback" => {
                    skip_element(&mut reader, "Fallback")?;
                }
                _ => {}
            },
            // An empty `<w:p/>` still occupies a line in Word; keep it so the
            // mapper can preserve the vertical space.
            Ok(Event::Empty(ref e)) if e.local_name().as_ref() == "p" => {
                blocks.push(IrBlock::Paragraph(Box::default()));
            }
            Ok(Event::Eof) => break,
            Err(e) => {
                return Err(DocxImportError::XmlParse {
                    part: "word/document.xml".to_string(),
                    message: e.to_string(),
                });
            }
            _ => {}
        }
        buf.clear();
    }

    Ok((blocks, final_sect_pr))
}
