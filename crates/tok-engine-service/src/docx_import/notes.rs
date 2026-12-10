//! Streaming `quick-xml` parser for `word/footnotes.xml` and `word/endnotes.xml`.

use super::archive::RelTarget;
use super::document::{parse_paragraph, skip_element};
use super::ir::IrNote;
use super::styles::attr_val;
use super::{DocxImportError, ImportWarning};
use quick_xml::events::Event;
use quick_xml::Reader;
use std::collections::HashMap;

/// Parses `word/footnotes.xml` or `word/endnotes.xml` into a map keyed by note `w:id`.
pub fn parse_notes_xml(
    xml: &str,
    is_endnote: bool,
    rels: &HashMap<String, RelTarget>,
    warnings: &mut Vec<ImportWarning>,
) -> Result<HashMap<String, IrNote>, DocxImportError> {
    let mut notes = HashMap::new();
    let mut reader = Reader::from_str(xml);
    reader.config_mut().trim_text(false);
    let mut buf = Vec::new();
    let tag_name: &[u8] = if is_endnote { b"endnote" } else { b"footnote" };
    let part_name = if is_endnote {
        "word/endnotes.xml"
    } else {
        "word/footnotes.xml"
    };

    let mut current_id: Option<String> = None;
    let mut current_paras = Vec::new();

    loop {
        match reader.read_event_into(&mut buf) {
            Ok(Event::Start(ref e)) => {
                let local = e.local_name();
                if local.as_ref() == tag_name {
                    let note_type = attr_val(&reader, e, b"type")
                        .unwrap_or_default()
                        .to_ascii_lowercase();
                    let id = attr_val(&reader, e, b"id").unwrap_or_default();
                    let id_num = id.trim().parse::<i64>().unwrap_or(1);

                    if note_type.contains("separator")
                        || note_type.contains("notice")
                        || id.trim().is_empty()
                        || id_num <= 0
                    {
                        skip_element(&mut reader, tag_name)?;
                    } else {
                        current_id = Some(id.trim().to_string());
                        current_paras.clear();
                    }
                } else if local.as_ref() == b"p" && current_id.is_some() {
                    let para = parse_paragraph(&mut reader, rels, warnings)?;
                    current_paras.push(para);
                }
            }
            Ok(Event::End(ref e)) => {
                if e.local_name().as_ref() == tag_name {
                    if let Some(id) = current_id.take() {
                        if !current_paras.is_empty() {
                            notes.insert(
                                id.clone(),
                                IrNote {
                                    id,
                                    is_endnote,
                                    paragraphs: std::mem::take(&mut current_paras),
                                },
                            );
                        }
                    }
                }
            }
            Ok(Event::Eof) => break,
            Err(e) => {
                return Err(DocxImportError::XmlParse {
                    part: part_name.to_string(),
                    message: e.to_string(),
                });
            }
            _ => {}
        }
        buf.clear();
    }

    Ok(notes)
}
