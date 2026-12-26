//! Streaming `quick-xml` parser for OOXML `<w:tbl>` elements.

use super::archive::RelTarget;
use super::document::{parse_paragraph, skip_element};
use super::ir::{IrBlock, IrTable, IrTableCell, IrTableRow, IrVMerge};
use super::styles::{attr_val, parse_alignment_str, parse_bool_val};
use super::{DocxImportError, ImportWarning};
use quick_xml::events::Event;
use quick_xml::Reader;
use std::collections::HashMap;
use std::io::BufRead;

/// Parses `<w:tbl>` until `</w:tbl>`.
pub fn parse_table<R: BufRead>(
    reader: &mut Reader<R>,
    rels: &HashMap<String, RelTarget>,
    warnings: &mut Vec<ImportWarning>,
) -> Result<IrTable, DocxImportError> {
    let mut table = IrTable {
        has_borders: true,
        ..Default::default()
    };
    let mut buf = Vec::new();
    let mut in_tbl_pr = false;
    let mut in_tbl_borders = false;
    let mut border_sides_seen = 0usize;
    let mut border_sides_none = 0usize;

    loop {
        match reader.read_event_into(&mut buf) {
            Ok(Event::Start(ref e)) => {
                let local = e.local_name();
                match local.as_ref() {
                    "tblPr" => in_tbl_pr = true,
                    "tblBorders" if in_tbl_pr => in_tbl_borders = true,
                    "bidiVisual" if in_tbl_pr => {
                        table.bidi_visual = Some(parse_bool_val(reader, e));
                    }
                    "tr" => {
                        let row = parse_row(reader, rels, warnings)?;
                        if !row.cells.is_empty() {
                            table.rows.push(row);
                        }
                    }
                    "Fallback" => skip_element(reader, "Fallback")?,
                    _ => {}
                }
            }
            Ok(Event::Empty(ref e)) => {
                let local = e.local_name();
                match local.as_ref() {
                    "bidiVisual" if in_tbl_pr => {
                        table.bidi_visual = Some(parse_bool_val(reader, e));
                    }
                    "gridCol" => {
                        if let Some(w) =
                            attr_val(reader, e, "w").and_then(|s| s.parse::<f32>().ok())
                        {
                            table
                                .grid_cols_pt
                                .push(((w / 20.0 * 10.0).round() / 10.0).max(18.0));
                        }
                    }
                    "top" | "bottom" | "left" | "right" | "insideH" | "insideV"
                        if in_tbl_borders =>
                    {
                        border_sides_seen += 1;
                        if matches!(
                            attr_val(reader, e, "val").as_deref(),
                            Some("none") | Some("nil")
                        ) {
                            border_sides_none += 1;
                        }
                    }
                    _ => {}
                }
            }
            Ok(Event::End(ref e)) => match e.local_name().as_ref() {
                "tblBorders" => in_tbl_borders = false,
                "tblPr" => in_tbl_pr = false,
                "tbl" => break,
                _ => {}
            },
            Ok(Event::Eof) => break,
            Err(e) => {
                return Err(DocxImportError::XmlParse {
                    part: "w:tbl".to_string(),
                    message: e.to_string(),
                });
            }
            _ => {}
        }
        buf.clear();
    }

    if border_sides_seen > 0 && border_sides_none == border_sides_seen {
        table.has_borders = false;
    }

    Ok(table)
}

fn parse_row<R: BufRead>(
    reader: &mut Reader<R>,
    rels: &HashMap<String, RelTarget>,
    warnings: &mut Vec<ImportWarning>,
) -> Result<IrTableRow, DocxImportError> {
    let mut row = IrTableRow::default();
    let mut buf = Vec::new();
    let mut in_tr_pr = false;

    loop {
        match reader.read_event_into(&mut buf) {
            Ok(Event::Start(ref e)) => {
                let local = e.local_name();
                match local.as_ref() {
                    "trPr" => in_tr_pr = true,
                    "tblHeader" if in_tr_pr => {
                        row.is_header = parse_bool_val(reader, e);
                    }
                    "trHeight" if in_tr_pr => {
                        if let Some(v) =
                            attr_val(reader, e, "val").and_then(|s| s.parse::<f32>().ok())
                        {
                            if v > 0.0 {
                                row.height_pt = Some((v / 20.0 * 10.0).round() / 10.0);
                            }
                        }
                    }
                    "tc" => {
                        let cell = parse_cell(reader, rels, warnings)?;
                        row.cells.push(cell);
                    }
                    "Fallback" => skip_element(reader, "Fallback")?,
                    _ => {}
                }
            }
            Ok(Event::Empty(ref e)) => {
                if in_tr_pr {
                    match e.local_name().as_ref() {
                        "tblHeader" => {
                            row.is_header = parse_bool_val(reader, e);
                        }
                        "trHeight" => {
                            if let Some(v) =
                                attr_val(reader, e, "val").and_then(|s| s.parse::<f32>().ok())
                            {
                                if v > 0.0 {
                                    row.height_pt = Some((v / 20.0 * 10.0).round() / 10.0);
                                }
                            }
                        }
                        _ => {}
                    }
                }
            }
            Ok(Event::End(ref e)) => match e.local_name().as_ref() {
                "trPr" => in_tr_pr = false,
                "tr" => break,
                _ => {}
            },
            Ok(Event::Eof) => break,
            Err(e) => {
                return Err(DocxImportError::XmlParse {
                    part: "w:tr".to_string(),
                    message: e.to_string(),
                });
            }
            _ => {}
        }
        buf.clear();
    }

    Ok(row)
}

fn parse_cell<R: BufRead>(
    reader: &mut Reader<R>,
    rels: &HashMap<String, RelTarget>,
    warnings: &mut Vec<ImportWarning>,
) -> Result<IrTableCell, DocxImportError> {
    let mut cell = IrTableCell {
        col_span: 1,
        ..Default::default()
    };
    let mut buf = Vec::new();
    let mut in_tc_pr = false;
    let mut in_tc_mar = false;
    let mut mar_sum = 0.0_f32;
    let mut mar_count = 0usize;

    loop {
        match reader.read_event_into(&mut buf) {
            Ok(Event::Start(ref e)) => {
                let local = e.local_name();
                match local.as_ref() {
                    "tcPr" => in_tc_pr = true,
                    "tcMar" if in_tc_pr => in_tc_mar = true,
                    "shd" if in_tc_pr && !in_tc_mar => {
                        if let Some(fill) = attr_val(reader, e, "fill") {
                            let trimmed = fill.trim();
                            if !trimmed.is_empty() && !trimmed.eq_ignore_ascii_case("auto") {
                                cell.shading_hex =
                                    Some(format!("#{}", trimmed.trim_start_matches('#')));
                            }
                        }
                        if let Some(tf) = attr_val(reader, e, "themeFill") {
                            let trimmed = tf.trim();
                            if !trimmed.is_empty() && !trimmed.eq_ignore_ascii_case("none") {
                                cell.theme_fill = Some(trimmed.to_string());
                            }
                        }
                    }
                    "top" | "bottom" | "left" | "right" | "start" | "end" if in_tc_mar => {
                        if let Some(w) =
                            attr_val(reader, e, "w").and_then(|s| s.parse::<f32>().ok())
                        {
                            if w >= 0.0 {
                                mar_sum += w / 20.0;
                                mar_count += 1;
                            }
                        }
                    }
                    "vMerge" if in_tc_pr => {
                        cell.v_merge = Some(match attr_val(reader, e, "val").as_deref() {
                            Some("restart") => IrVMerge::Restart,
                            _ => IrVMerge::Continue,
                        });
                    }
                    "p" => {
                        let p = parse_paragraph(reader, rels, warnings)?;
                        if let Some(al) = p.props.alignment {
                            if cell.alignment.is_none() {
                                cell.alignment = Some(al);
                            }
                        }
                        cell.blocks.push(IrBlock::Paragraph(Box::new(p)));
                    }
                    "tbl" => {
                        let nested = parse_table(reader, rels, warnings)?;
                        cell.blocks.push(IrBlock::Table(nested));
                    }
                    "Fallback" => skip_element(reader, "Fallback")?,
                    _ => {}
                }
            }
            Ok(Event::Empty(ref e)) => {
                if in_tc_pr {
                    match e.local_name().as_ref() {
                        "tcW" => {
                            let w_type = attr_val(reader, e, "type");
                            let is_dxa = w_type
                                .as_deref()
                                .map(|t| t.eq_ignore_ascii_case("dxa"))
                                .unwrap_or(true);
                            if is_dxa {
                                if let Some(w) =
                                    attr_val(reader, e, "w").and_then(|s| s.parse::<f32>().ok())
                                {
                                    if w > 0.0 {
                                        cell.width_pt =
                                            Some(((w / 20.0 * 10.0).round() / 10.0).max(18.0));
                                    }
                                }
                            }
                        }
                        "gridSpan" => {
                            if let Some(v) =
                                attr_val(reader, e, "val").and_then(|s| s.parse::<usize>().ok())
                            {
                                cell.col_span = v.max(1);
                            }
                        }
                        "vMerge" => {
                            cell.v_merge = Some(match attr_val(reader, e, "val").as_deref() {
                                Some("restart") => IrVMerge::Restart,
                                _ => IrVMerge::Continue,
                            });
                        }
                        "jc" => {
                            if let Some(v) = attr_val(reader, e, "val") {
                                cell.alignment = parse_alignment_str(&v);
                            }
                        }
                        "shd" if !in_tc_mar => {
                            if let Some(fill) = attr_val(reader, e, "fill") {
                                let trimmed = fill.trim();
                                if !trimmed.is_empty() && !trimmed.eq_ignore_ascii_case("auto") {
                                    cell.shading_hex =
                                        Some(format!("#{}", trimmed.trim_start_matches('#')));
                                }
                            }
                            if let Some(tf) = attr_val(reader, e, "themeFill") {
                                let trimmed = tf.trim();
                                if !trimmed.is_empty() && !trimmed.eq_ignore_ascii_case("none") {
                                    cell.theme_fill = Some(trimmed.to_string());
                                }
                            }
                        }
                        "top" | "bottom" | "left" | "right" | "start" | "end" if in_tc_mar => {
                            if let Some(w) =
                                attr_val(reader, e, "w").and_then(|s| s.parse::<f32>().ok())
                            {
                                if w >= 0.0 {
                                    mar_sum += w / 20.0;
                                    mar_count += 1;
                                }
                            }
                        }
                        _ => {}
                    }
                }
            }
            Ok(Event::End(ref e)) => match e.local_name().as_ref() {
                "tcMar" => {
                    in_tc_mar = false;
                    if mar_count > 0 {
                        cell.padding_pt = Some((mar_sum / mar_count as f32 * 10.0).round() / 10.0);
                    }
                }
                "tcPr" => in_tc_pr = false,
                "tc" => break,
                _ => {}
            },
            Ok(Event::Eof) => break,
            Err(e) => {
                return Err(DocxImportError::XmlParse {
                    part: "w:tc".to_string(),
                    message: e.to_string(),
                });
            }
            _ => {}
        }
        buf.clear();
    }

    Ok(cell)
}
