//! OOXML `<w:sectPr>` section properties and header/footer text extractor.

use super::ir::{IrSectionBreakType, IrSectionProps};
use super::styles::{attr_val, parse_bool_val};
use super::DocxImportError;
use quick_xml::events::Event;
use quick_xml::Reader;
use std::io::BufRead;

fn twips_to_pt(s: &str) -> Option<f32> {
    s.trim()
        .parse::<f32>()
        .ok()
        .map(|v| (v / 20.0 * 10.0).round() / 10.0)
}

/// Parses `<w:sectPr>` until `</w:sectPr>`.
pub fn parse_sect_pr<R: BufRead>(reader: &mut Reader<R>) -> Result<IrSectionProps, DocxImportError> {
    let mut sp = IrSectionProps::default();
    let mut buf = Vec::new();

    loop {
        match reader.read_event_into(&mut buf) {
            Ok(Event::Start(ref e)) | Ok(Event::Empty(ref e)) => {
                let local = e.local_name();
                match local.as_ref() {
                    b"type" => {
                        if let Some(v) = attr_val(reader, e, b"val") {
                            sp.break_type = Some(match v.to_ascii_lowercase().as_str() {
                                "oddpage" => IrSectionBreakType::OddPage,
                                "evenpage" => IrSectionBreakType::EvenPage,
                                "continuous" => IrSectionBreakType::Continuous,
                                _ => IrSectionBreakType::NextPage,
                            });
                        }
                    }
                    b"pgSz" => {
                        sp.page_width_pt = attr_val(reader, e, b"w").and_then(|s| twips_to_pt(&s));
                        sp.page_height_pt = attr_val(reader, e, b"h").and_then(|s| twips_to_pt(&s));
                    }
                    b"pgMar" => {
                        sp.margin_top_pt = attr_val(reader, e, b"top").and_then(|s| twips_to_pt(&s));
                        sp.margin_bottom_pt =
                            attr_val(reader, e, b"bottom").and_then(|s| twips_to_pt(&s));
                        sp.margin_left_pt =
                            attr_val(reader, e, b"left").and_then(|s| twips_to_pt(&s));
                        sp.margin_right_pt =
                            attr_val(reader, e, b"right").and_then(|s| twips_to_pt(&s));
                    }
                    b"cols" => {
                        sp.column_count =
                            attr_val(reader, e, b"num").and_then(|s| s.parse::<usize>().ok());
                        sp.column_space_pt =
                            attr_val(reader, e, b"space").and_then(|s| twips_to_pt(&s));
                        if let Some(sep) = attr_val(reader, e, b"sep") {
                            sp.column_sep =
                                Some(sep == "1" || sep.eq_ignore_ascii_case("true"));
                        }
                    }
                    b"bidi" => {
                        sp.bidi = Some(parse_bool_val(reader, e));
                    }
                    b"headerReference" => {
                        if let (Some(kind), Some(id)) =
                            (attr_val(reader, e, b"type"), attr_val(reader, e, b"id"))
                        {
                            sp.header_rel_ids.push((kind, id));
                        }
                    }
                    b"footerReference" => {
                        if let (Some(kind), Some(id)) =
                            (attr_val(reader, e, b"type"), attr_val(reader, e, b"id"))
                        {
                            sp.footer_rel_ids.push((kind, id));
                        }
                    }
                    _ => {}
                }
            }
            Ok(Event::End(ref e)) if e.local_name().as_ref() == b"sectPr" => break,
            Ok(Event::Eof) => break,
            Err(e) => {
                return Err(DocxImportError::XmlParse {
                    part: "w:sectPr".to_string(),
                    message: e.to_string(),
                });
            }
            _ => {}
        }
        buf.clear();
    }

    Ok(sp)
}

/// Extracts plain text from a `word/header*.xml` or `word/footer*.xml` part.
pub fn extract_header_footer_text(xml: &str) -> String {
    let mut reader = Reader::from_str(xml);
    reader.config_mut().trim_text(false);
    let mut buf = Vec::new();
    let mut out = String::new();
    let mut in_t = false;

    loop {
        match reader.read_event_into(&mut buf) {
            Ok(Event::Start(ref e)) if e.local_name().as_ref() == b"t" => in_t = true,
            Ok(Event::Text(ref e)) if in_t => {
                if let Ok(t) = e.unescape() {
                    out.push_str(&t);
                }
            }
            Ok(Event::End(ref e)) if e.local_name().as_ref() == b"t" => in_t = false,
            Ok(Event::End(ref e)) if e.local_name().as_ref() == b"p" => {
                if !out.is_empty() && !out.ends_with(' ') {
                    out.push(' ');
                }
            }
            Ok(Event::Eof) => break,
            Err(_) => break,
            _ => {}
        }
        buf.clear();
    }

    out.trim().to_string()
}
