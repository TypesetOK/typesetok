//! Bounded OOXML ZIP package reader and `.rels` relationship parser.

use super::DocxImportError;
use quick_xml::events::Event;
use quick_xml::Reader;
use std::collections::HashMap;
use std::io::{Cursor, Read};
use zip::ZipArchive;

/// Maximum decompressed bytes allowed for any single OOXML entry.
pub const MAX_ENTRY_BYTES: u64 = 64 * 1024 * 1024;
/// Maximum total decompressed bytes allowed across the entire DOCX archive.
pub const MAX_TOTAL_BYTES: u64 = 256 * 1024 * 1024;
/// Maximum number of entries allowed in a DOCX archive.
pub const MAX_ENTRIES: usize = 10_000;

/// A resolved OOXML relationship entry from `*.rels`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RelTarget {
    pub id: String,
    pub rel_type: String,
    pub target: String,
    pub is_external: bool,
}

/// Extracted OOXML XML parts, relationships, and binary media entries.
#[derive(Debug, Clone, Default)]
pub struct DocxPackage {
    pub document_xml: String,
    pub styles_xml: Option<String>,
    pub numbering_xml: Option<String>,
    pub footnotes_xml: Option<String>,
    pub endnotes_xml: Option<String>,
    pub settings_xml: Option<String>,
    pub core_props_xml: Option<String>,
    /// `word/theme/theme1.xml` (theme fonts referenced by `w:asciiTheme` / `w:cstheme`).
    pub theme_xml: Option<String>,
    pub headers: HashMap<String, String>,
    pub footers: HashMap<String, String>,
    pub media: HashMap<String, Vec<u8>>,
    /// Relationships keyed by owner part (e.g. `"word/document.xml"` -> rId -> `RelTarget`).
    pub relationships: HashMap<String, HashMap<String, RelTarget>>,
}

fn is_safe_zip_name(name: &str) -> bool {
    if name.is_empty() || name.starts_with('/') || name.contains('\\') || name.contains(':') {
        return false;
    }
    !name
        .split('/')
        .any(|seg| seg == "." || seg == ".." || seg.is_empty() && !name.ends_with('/'))
}

fn read_bounded(
    reader: impl Read,
    name: &str,
    limit: u64,
    total_read: &mut u64,
) -> Result<Vec<u8>, DocxImportError> {
    let mut data = Vec::new();
    reader
        .take(limit + 1)
        .read_to_end(&mut data)
        .map_err(|e| DocxImportError::Zip(format!("Failed reading {name}: {e}")))?;
    if data.len() as u64 > limit {
        return Err(DocxImportError::SizeLimitExceeded(format!(
            "Entry '{name}' exceeds max size limit ({limit} bytes)"
        )));
    }
    *total_read = total_read.saturating_add(data.len() as u64);
    if *total_read > MAX_TOTAL_BYTES {
        return Err(DocxImportError::SizeLimitExceeded(format!(
            "Total decompressed archive size exceeds {MAX_TOTAL_BYTES} bytes"
        )));
    }
    Ok(data)
}

/// Normalizes a relative OOXML target path against its owner directory (e.g. `word/`).
pub fn resolve_ooxml_target(owner_part: &str, target: &str) -> String {
    if target.starts_with('/') {
        return target.trim_start_matches('/').to_string();
    }
    let base_dir = owner_part
        .rsplit_once('/')
        .map(|(dir, _)| dir)
        .unwrap_or("");
    let mut parts: Vec<&str> = if base_dir.is_empty() {
        Vec::new()
    } else {
        base_dir.split('/').collect()
    };
    for seg in target.split('/') {
        match seg {
            "" | "." => {}
            ".." => {
                parts.pop();
            }
            other => parts.push(other),
        }
    }
    parts.join("/")
}

/// Parses an OOXML `.rels` XML string into a map keyed by `Id`.
pub fn parse_rels_xml(xml: &str) -> Result<HashMap<String, RelTarget>, DocxImportError> {
    let mut map = HashMap::new();
    let mut reader = Reader::from_str(xml);
    reader.config_mut().trim_text(true);

    let mut buf = Vec::new();
    loop {
        match reader.read_event_into(&mut buf) {
            Ok(Event::Start(ref e)) | Ok(Event::Empty(ref e)) => {
                let local = e.local_name();
                if local.as_ref() == "Relationship" {
                    let mut id = String::new();
                    let mut rel_type = String::new();
                    let mut target = String::new();
                    let mut is_external = false;

                    for attr in e.attributes().flatten() {
                        let key = attr.key.local_name();
                        let val = attr
                            .normalized_value(Default::default())
                            .map(|v| v.into_owned())
                            .unwrap_or_default();
                        match key.as_ref() {
                            "Id" => id = val,
                            "Type" => rel_type = val,
                            "Target" => target = val,
                            "TargetMode" => is_external = val.eq_ignore_ascii_case("External"),
                            _ => {}
                        }
                    }

                    if !id.is_empty() && !target.is_empty() {
                        map.insert(
                            id.clone(),
                            RelTarget {
                                id,
                                rel_type,
                                target,
                                is_external,
                            },
                        );
                    }
                }
            }
            Ok(Event::Eof) => break,
            Err(e) => {
                return Err(DocxImportError::XmlParse {
                    part: ".rels".to_string(),
                    message: e.to_string(),
                });
            }
            _ => {}
        }
        buf.clear();
    }

    Ok(map)
}

fn owner_part_from_rels_path(rels_path: &str) -> String {
    if rels_path == "_rels/.rels" {
        return String::new();
    }
    if let Some(rest) = rels_path.strip_suffix(".rels") {
        if let Some((dir, file)) = rest.rsplit_once("/_rels/") {
            return format!("{dir}/{file}");
        }
        if let Some(file) = rest.strip_prefix("_rels/") {
            return file.to_string();
        }
    }
    rels_path.to_string()
}

/// Reads a `.docx` byte buffer into a validated [`DocxPackage`].
pub fn read_docx_bytes(bytes: &[u8]) -> Result<DocxPackage, DocxImportError> {
    if bytes.len() < 30 || !bytes.starts_with(b"PK\x03\x04") {
        return Err(DocxImportError::Zip(
            "Invalid DOCX archive signature".to_string(),
        ));
    }

    let cursor = Cursor::new(bytes);
    let mut archive = ZipArchive::new(cursor).map_err(|e| DocxImportError::Zip(e.to_string()))?;

    if archive.len() > MAX_ENTRIES {
        return Err(DocxImportError::SizeLimitExceeded(format!(
            "Archive contains {} entries (max {MAX_ENTRIES})",
            archive.len()
        )));
    }

    let mut pkg = DocxPackage::default();
    let mut total_read = 0u64;
    let mut has_document = false;

    for idx in 0..archive.len() {
        let mut entry = archive
            .by_index(idx)
            .map_err(|e| DocxImportError::Zip(e.to_string()))?;
        let name = entry
            .name()
            .map_err(|e| DocxImportError::Zip(e.to_string()))?
            .into_owned();
        if entry.is_dir() {
            continue;
        }
        if !is_safe_zip_name(&name) {
            return Err(DocxImportError::Zip(format!(
                "Unsafe entry path in DOCX archive: '{name}'"
            )));
        }

        let lower = name.to_ascii_lowercase();
        let is_wanted_xml = lower == "word/document.xml"
            || lower == "word/styles.xml"
            || lower == "word/numbering.xml"
            || lower == "word/footnotes.xml"
            || lower == "word/endnotes.xml"
            || lower == "word/settings.xml"
            || lower == "docprops/core.xml"
            || (lower.starts_with("word/theme/") && lower.ends_with(".xml"))
            || (lower.starts_with("word/header") && lower.ends_with(".xml"))
            || (lower.starts_with("word/footer") && lower.ends_with(".xml"))
            || lower.ends_with(".rels");

        let is_media = lower.starts_with("word/media/");

        if !is_wanted_xml && !is_media {
            continue;
        }

        let raw = read_bounded(&mut entry, &name, MAX_ENTRY_BYTES, &mut total_read)?;

        if is_media {
            pkg.media.insert(name, raw);
            continue;
        }

        let xml = String::from_utf8(raw)
            .unwrap_or_else(|e| String::from_utf8_lossy(e.as_bytes()).into_owned());

        if lower == "word/document.xml" {
            pkg.document_xml = xml;
            has_document = true;
        } else if lower == "word/styles.xml" {
            pkg.styles_xml = Some(xml);
        } else if lower == "word/numbering.xml" {
            pkg.numbering_xml = Some(xml);
        } else if lower == "word/footnotes.xml" {
            pkg.footnotes_xml = Some(xml);
        } else if lower == "word/endnotes.xml" {
            pkg.endnotes_xml = Some(xml);
        } else if lower == "word/settings.xml" {
            pkg.settings_xml = Some(xml);
        } else if lower == "docprops/core.xml" {
            pkg.core_props_xml = Some(xml);
        } else if lower.starts_with("word/theme/") && lower.ends_with(".xml") {
            // The main document theme is theme1.xml; keep it over any other theme part.
            if pkg.theme_xml.is_none() || lower == "word/theme/theme1.xml" {
                pkg.theme_xml = Some(xml);
            }
        } else if lower.starts_with("word/header") && lower.ends_with(".xml") {
            pkg.headers.insert(name, xml);
        } else if lower.starts_with("word/footer") && lower.ends_with(".xml") {
            pkg.footers.insert(name, xml);
        } else if lower.ends_with(".rels") {
            let owner = owner_part_from_rels_path(&name);
            let rels = parse_rels_xml(&xml)?;
            pkg.relationships.insert(owner, rels);
        }
    }

    if !has_document {
        return Err(DocxImportError::MissingPart(
            "word/document.xml".to_string(),
        ));
    }

    Ok(pkg)
}
