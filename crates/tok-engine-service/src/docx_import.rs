//! Enhanced Word (`.docx`) Importer for Sacred Books.
//!
//! Preserves bold/italic/underline spans, manual line breaks (`\u{2028}`),
//! native [`TableBlock`]s, and footnote formatting from `word/document.xml`
//! and `word/footnotes.xml`.

use serde::{Deserialize, Serialize};
use tok_core::id::FractionalIndex;
use tok_core::model::{
    DocumentRoot, Flow, FlowId, FlowType, ParagraphNode, TableBlock, TableCell, TableRow,
    TableRules,
};
use tok_core::spans::TextSpan;
use tok_core::styles::CharacterFormat;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DocxImportInput {
    pub title: String,
    pub document_xml: String,
    #[serde(default)]
    pub footnotes_xml: Option<String>,
}

fn extract_tag_attr<'a>(attrs: &'a str, name: &str) -> Option<&'a str> {
    let key = format!("{name}=\"");
    let start = attrs.find(&key)? + key.len();
    let end = attrs[start..].find('"')? + start;
    Some(&attrs[start..end])
}

fn decode_xml_entities(s: &str) -> String {
    s.replace("&amp;", "&")
        .replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&quot;", "\"")
        .replace("&apos;", "'")
}

/// Parses a `<w:p>...</w:p>` fragment into text + [`TextSpan`]s, preserving
/// bold, italic, underline, and `<w:br/>` as U+2028.
fn parse_paragraph_xml(p_xml: &str) -> (String, Vec<TextSpan>, Option<String>) {
    let mut text = String::new();
    let mut spans = Vec::new();
    let mut style_name: Option<String> = None;

    if let Some(pstyle_pos) = p_xml.find("<w:pStyle ") {
        if let Some(end) = p_xml[pstyle_pos..].find('>') {
            let tag = &p_xml[pstyle_pos..pstyle_pos + end];
            if let Some(val) = extract_tag_attr(tag, "w:val") {
                style_name = Some(val.to_string());
            }
        }
    }

    let mut rest = p_xml;
    while let Some(r_start) = rest.find("<w:r") {
        let after_r = &rest[r_start..];
        let Some(r_end) = after_r.find("</w:r>") else {
            break;
        };
        let r_block = &after_r[..r_end + 6];
        rest = &after_r[r_end + 6..];

        let rpr = r_block
            .find("<w:rPr>")
            .and_then(|s| r_block[s..].find("</w:rPr>").map(|e| &r_block[s..s + e]))
            .unwrap_or("");
        let is_bold = rpr.contains("<w:b/>") || rpr.contains("<w:b ");
        let is_italic = rpr.contains("<w:i/>") || rpr.contains("<w:i ");
        let is_underline = rpr.contains("<w:u ") && !rpr.contains("w:val=\"none\"");

        let mut run_text = String::new();
        let mut r_scan = r_block;
        while !r_scan.is_empty() {
            if let Some(t_pos) = r_scan.find("<w:t") {
                if let Some(br_pos) = r_scan.find("<w:br") {
                    if br_pos < t_pos {
                        run_text.push('\u{2028}');
                        r_scan = &r_scan[br_pos + 5..];
                        continue;
                    }
                }
                let after_t = &r_scan[t_pos..];
                if let Some(gt) = after_t.find('>') {
                    let body = &after_t[gt + 1..];
                    if let Some(close_t) = body.find("</w:t>") {
                        run_text.push_str(&decode_xml_entities(&body[..close_t]));
                        r_scan = &body[close_t + 6..];
                        continue;
                    }
                }
                break;
            } else if let Some(br_pos) = r_scan.find("<w:br") {
                run_text.push('\u{2028}');
                r_scan = &r_scan[br_pos + 5..];
            } else {
                break;
            }
        }

        if !run_text.is_empty() {
            let char_start = text.chars().count();
            text.push_str(&run_text);
            let char_end = text.chars().count();
            if is_bold || is_italic || is_underline {
                spans.push(TextSpan {
                    start: char_start,
                    end: char_end,
                    format: CharacterFormat {
                        font_weight: if is_bold { Some(700) } else { None },
                        italic: if is_italic { Some(true) } else { None },
                        underline: if is_underline { Some(true) } else { None },
                        ..Default::default()
                    },
                });
            }
        }
    }

    (text, spans, style_name)
}

/// Parses a `<w:tbl>...</w:tbl>` XML block into a native [`TableBlock`].
fn parse_table_xml(tbl_xml: &str) -> TableBlock {
    let mut rows = Vec::new();
    let mut rest = tbl_xml;
    while let Some(tr_start) = rest.find("<w:tr") {
        let after_tr = &rest[tr_start..];
        let Some(tr_end) = after_tr.find("</w:tr>") else {
            break;
        };
        let tr_block = &after_tr[..tr_end + 7];
        rest = &after_tr[tr_end + 7..];

        let mut cells = Vec::new();
        let mut c_rest = tr_block;
        while let Some(tc_start) = c_rest.find("<w:tc") {
            let after_tc = &c_rest[tc_start..];
            let Some(tc_end) = after_tc.find("</w:tc>") else {
                break;
            };
            let tc_block = &after_tc[..tc_end + 7];
            c_rest = &after_tc[tc_end + 7..];

            let mut cell_text = String::new();
            let mut cell_spans = Vec::new();
            let mut p_rest = tc_block;
            while let Some(p_start) = p_rest.find("<w:p") {
                let after_p = &p_rest[p_start..];
                let Some(p_end) = after_p.find("</w:p>") else {
                    break;
                };
                let (pt, ps, _) = parse_paragraph_xml(&after_p[..p_end + 6]);
                if !pt.is_empty() {
                    if !cell_text.is_empty() {
                        cell_text.push('\u{2028}');
                    }
                    let offset = cell_text.chars().count();
                    cell_text.push_str(&pt);
                    for mut sp in ps {
                        sp.start += offset;
                        sp.end += offset;
                        cell_spans.push(sp);
                    }
                }
                p_rest = &after_p[p_end + 6..];
            }
            cells.push(TableCell {
                text: cell_text,
                spans: cell_spans,
                alignment: None,
            });
        }
        if !cells.is_empty() {
            rows.push(TableRow {
                is_header: rows.is_empty() && tr_block.contains("<w:tblHeader"),
                cells,
            });
        }
    }

    TableBlock {
        rows,
        rules: TableRules::All,
        ..Default::default()
    }
}

/// Imports `word/document.xml` and optional `word/footnotes.xml` into a [`DocumentRoot`].
pub fn import_docx_to_document(input: &DocxImportInput) -> DocumentRoot {
    let mut doc = DocumentRoot::new(&input.title);
    let mut main_paras = Vec::new();
    let mut idx_counter = 1usize;

    let mut rest = input.document_xml.as_str();
    while !rest.is_empty() {
        let next_p = rest.find("<w:p");
        let next_tbl = rest.find("<w:tbl");

        match (next_p, next_tbl) {
            (Some(p_pos), Some(tbl_pos)) if tbl_pos < p_pos => {
                let after_tbl = &rest[tbl_pos..];
                if let Some(tbl_end) = after_tbl.find("</w:tbl>") {
                    let tbl_block = parse_table_xml(&after_tbl[..tbl_end + 8]);
                    if !tbl_block.rows.is_empty() {
                        let mut p = ParagraphNode::new(
                            FractionalIndex::new(format!("{idx_counter:06}")),
                            "default-body",
                            "",
                        );
                        p.table = Some(tbl_block);
                        main_paras.push(p);
                        idx_counter += 1;
                    }
                    rest = &after_tbl[tbl_end + 8..];
                } else {
                    break;
                }
            }
            (Some(p_pos), _) => {
                let after_p = &rest[p_pos..];
                if let Some(p_end) = after_p.find("</w:p>") {
                    let (text, spans, style_opt) = parse_paragraph_xml(&after_p[..p_end + 6]);
                    if !text.trim().is_empty() {
                        let style_id = match style_opt.as_deref() {
                            Some("Heading1") | Some("1") => "heading-1",
                            Some("Heading2") | Some("2") => "heading-2",
                            _ => "default-body",
                        };
                        let mut p = ParagraphNode::new(
                            FractionalIndex::new(format!("{idx_counter:06}")),
                            style_id,
                            &text,
                        );
                        p.spans = spans;
                        main_paras.push(p);
                        idx_counter += 1;
                    }
                    rest = &after_p[p_end + 6..];
                } else {
                    break;
                }
            }
            (None, Some(tbl_pos)) => {
                let after_tbl = &rest[tbl_pos..];
                if let Some(tbl_end) = after_tbl.find("</w:tbl>") {
                    let tbl_block = parse_table_xml(&after_tbl[..tbl_end + 8]);
                    if !tbl_block.rows.is_empty() {
                        let mut p = ParagraphNode::new(
                            FractionalIndex::new(format!("{idx_counter:06}")),
                            "default-body",
                            "",
                        );
                        p.table = Some(tbl_block);
                        main_paras.push(p);
                        idx_counter += 1;
                    }
                    rest = &after_tbl[tbl_end + 8..];
                } else {
                    break;
                }
            }
            (None, None) => break,
        }
    }

    if let Some(flow) = doc.sections[0].main_flow_mut() {
        flow.paragraphs = main_paras;
    }

    if let Some(ref fn_xml) = input.footnotes_xml {
        let mut fn_paras = Vec::new();
        let mut fn_idx = 1usize;
        let mut f_rest = fn_xml.as_str();
        while let Some(fn_start) = f_rest.find("<w:footnote ") {
            let after_fn = &f_rest[fn_start..];
            let Some(fn_end) = after_fn.find("</w:footnote>") else {
                break;
            };
            let fn_block = &after_fn[..fn_end + 13];
            f_rest = &after_fn[fn_end + 13..];
            if fn_block.contains("w:type=\"separator\"")
                || fn_block.contains("w:type=\"continuationSeparator\"")
            {
                continue;
            }
            let mut p_rest = fn_block;
            while let Some(p_pos) = p_rest.find("<w:p") {
                let after_p = &p_rest[p_pos..];
                let Some(p_end) = after_p.find("</w:p>") else {
                    break;
                };
                let (text, spans, _) = parse_paragraph_xml(&after_p[..p_end + 6]);
                if !text.trim().is_empty() {
                    let mut p = ParagraphNode::new(
                        FractionalIndex::new(format!("{fn_idx:06}")),
                        "footnote",
                        &text,
                    );
                    p.spans = spans;
                    fn_paras.push(p);
                    fn_idx += 1;
                }
                p_rest = &after_p[p_end + 6..];
            }
        }
        if !fn_paras.is_empty() {
            let mut fn_flow = Flow::new(FlowId::new("notes"), FlowType::Footnote);
            fn_flow.paragraphs = fn_paras;
            doc.sections[0].flows.push(fn_flow);
        }
    }

    doc
}
