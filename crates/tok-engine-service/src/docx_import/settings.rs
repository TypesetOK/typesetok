//! OOXML `word/settings.xml` and `docProps/core.xml` metadata parser.

use super::styles::{attr_val, parse_bool_val};
use super::DocxImportError;
use quick_xml::events::Event;
use quick_xml::Reader;

#[derive(Debug, Clone, Default)]
pub struct DocxSettings {
    pub rtl_document: Option<bool>,
    pub even_and_odd_headers: bool,
    pub theme_font_bidi: Option<String>,
    pub title: Option<String>,
    pub author: Option<String>,
}

/// Parses `word/settings.xml` into [`DocxSettings`].
pub fn parse_settings_xml(xml: &str, out: &mut DocxSettings) -> Result<(), DocxImportError> {
    let mut reader = Reader::from_str(xml);
    reader.config_mut().trim_text(true);
    let mut buf = Vec::new();

    loop {
        match reader.read_event_into(&mut buf) {
            Ok(Event::Start(ref e)) | Ok(Event::Empty(ref e)) => {
                let local = e.local_name();
                match local.as_ref() {
                    "bidi" => {
                        out.rtl_document = Some(parse_bool_val(&reader, e));
                    }
                    "evenAndOddHeaders" => {
                        out.even_and_odd_headers = parse_bool_val(&reader, e);
                    }
                    "themeFontLang" => {
                        if let Some(bidi) = attr_val(&reader, e, "bidi") {
                            out.theme_font_bidi = Some(bidi);
                        }
                    }
                    _ => {}
                }
            }
            Ok(Event::Eof) => break,
            Err(e) => {
                return Err(DocxImportError::XmlParse {
                    part: "word/settings.xml".to_string(),
                    message: e.to_string(),
                });
            }
            _ => {}
        }
        buf.clear();
    }
    Ok(())
}

/// Parses `docProps/core.xml` for `dc:title` and `dc:creator`.
pub fn parse_core_props_xml(xml: &str, out: &mut DocxSettings) -> Result<(), DocxImportError> {
    let mut reader = Reader::from_str(xml);
    reader.config_mut().trim_text(false);
    let mut buf = Vec::new();
    let mut current_tag: Option<String> = None;
    let mut text_buf = String::new();

    loop {
        match reader.read_event_into(&mut buf) {
            Ok(Event::Start(ref e)) => {
                let local = e.local_name();
                let local_str = local.as_ref();
                if local_str == "title" || local_str == "creator" {
                    current_tag = Some(local_str.to_string());
                    text_buf.clear();
                }
            }
            Ok(Event::Text(ref e)) => {
                if current_tag.is_some() {
                    let raw: &str = e.as_ref();
                    let t =
                        quick_xml::escape::unescape(raw).unwrap_or(std::borrow::Cow::Borrowed(raw));
                    text_buf.push_str(&t);
                }
            }
            Ok(Event::End(ref e)) => {
                if let Some(ref tag) = current_tag {
                    if e.local_name().as_ref() == tag.as_str() {
                        let trimmed = text_buf.trim().to_string();
                        if !trimmed.is_empty() {
                            if tag == "title" {
                                out.title = Some(trimmed);
                            } else if tag == "creator" {
                                out.author = Some(trimmed);
                            }
                        }
                        current_tag = None;
                        text_buf.clear();
                    }
                }
            }
            Ok(Event::Eof) => break,
            Err(e) => {
                return Err(DocxImportError::XmlParse {
                    part: "docProps/core.xml".to_string(),
                    message: e.to_string(),
                });
            }
            _ => {}
        }
        buf.clear();
    }
    Ok(())
}
