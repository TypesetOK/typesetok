//! Standards-compliant EPUB3 exporter with RTL progression, nikud support,
//! and clickable EPUB3 popup footnotes (`epub:type="noteref"` / `epub:type="footnote"`).

use crate::error::EngineServiceError;
use crate::write_atomic;
use serde::{Deserialize, Serialize};
use std::io::Write;
use std::path::Path;
use tok_core::model::{DocumentRoot, FlowType};
use tok_core::styles::Progression;
use zip::write::SimpleFileOptions;
use zip::{CompressionMethod, ZipWriter};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EpubExportOptions {
    #[serde(default)]
    pub title: Option<String>,
    #[serde(default)]
    pub author: Option<String>,
    #[serde(default)]
    pub language: Option<String>,
    #[serde(default = "default_true")]
    pub preserve_nikud: bool,
    #[serde(default = "default_true")]
    pub clickable_footnotes: bool,
}

fn default_true() -> bool {
    true
}

impl Default for EpubExportOptions {
    fn default() -> Self {
        Self {
            title: None,
            author: None,
            language: None,
            preserve_nikud: true,
            clickable_footnotes: true,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EpubExportSummary {
    pub output_path: String,
    pub chapters_count: usize,
    pub footnotes_count: usize,
    pub bytes_written: u64,
}

fn escape_xml(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for c in s.chars() {
        match c {
            '&' => out.push_str("&amp;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            '"' => out.push_str("&quot;"),
            '\'' => out.push_str("&#39;"),
            _ => out.push(c),
        }
    }
    out
}

fn strip_nikud_if_needed(s: &str, preserve: bool) -> String {
    if preserve {
        s.to_string()
    } else {
        tok_core::hebrew::strip_nikud(s)
    }
}

fn render_text_with_spans(
    text: &str,
    spans: &[tok_core::spans::TextSpan],
    preserve_nikud: bool,
) -> String {
    if spans.is_empty() {
        return escape_xml(&strip_nikud_if_needed(text, preserve_nikud));
    }
    let len = text.len();
    let mut bounds: Vec<usize> = vec![0, len];
    for sp in spans {
        let s = sp.start.min(len);
        let e = sp.end.min(len);
        if text.is_char_boundary(s) {
            bounds.push(s);
        }
        if text.is_char_boundary(e) {
            bounds.push(e);
        }
    }
    bounds.sort_unstable();
    bounds.dedup();
    let mut out = String::with_capacity(text.len() + spans.len() * 16);
    for w in bounds.windows(2) {
        let (a, b) = (w[0], w[1]);
        if a >= b {
            continue;
        }
        let seg = &text[a..b];
        let esc = escape_xml(&strip_nikud_if_needed(seg, preserve_nikud));
        let mut bold = false;
        let mut italic = false;
        let mut underline = false;
        let mut strike = false;
        let mut styles: Vec<String> = Vec::new();
        for sp in spans {
            if sp.start <= a && sp.end >= b {
                if sp.format.font_weight.is_some_and(|w| w >= 600) {
                    bold = true;
                }
                if sp.format.italic == Some(true) {
                    italic = true;
                }
                if sp.format.underline == Some(true) {
                    underline = true;
                }
                if let Some(sz) = sp.format.font_size_pt {
                    if sz > 0.0 {
                        styles.push(format!("font-size:{sz:.1}pt"));
                    }
                }
                if let Some(tok_core::styles::Color::Rgb { r, g, b }) = sp.format.color {
                    styles.push(format!(
                        "color:#{:02x}{:02x}{:02x}",
                        (r.clamp(0.0, 1.0) * 255.0).round() as u8,
                        (g.clamp(0.0, 1.0) * 255.0).round() as u8,
                        (b.clamp(0.0, 1.0) * 255.0).round() as u8
                    ));
                }
                if sp.format.strikethrough == Some(true) {
                    strike = true;
                }
            }
        }
        let mut piece = esc;
        if !styles.is_empty() {
            piece = format!("<span style=\"{}\">{piece}</span>", styles.join(";"));
        }
        if strike {
            piece = format!("<s>{piece}</s>");
        }
        if underline {
            piece = format!("<u>{piece}</u>");
        }
        if italic {
            piece = format!("<em>{piece}</em>");
        }
        if bold {
            piece = format!("<strong>{piece}</strong>");
        }
        out.push_str(&piece);
    }
    out
}

/// Exports `doc` to a valid EPUB3 `.epub` file at `output_path` without external binary assets.
pub fn export_document_to_epub3(
    doc: &DocumentRoot,
    output_path: &Path,
    options: &EpubExportOptions,
) -> Result<EpubExportSummary, EngineServiceError> {
    export_document_to_epub3_with_assets(doc, output_path, options, None)
}

/// Exports `doc` to a valid EPUB3 `.epub` file, embedding package images and fonts when provided.
pub fn export_document_to_epub3_with_assets(
    doc: &DocumentRoot,
    output_path: &Path,
    options: &EpubExportOptions,
    assets_pkg: Option<&tok_storage::package::TokPackage>,
) -> Result<EpubExportSummary, EngineServiceError> {
    if let Some(parent) = output_path.parent() {
        if !parent.as_os_str().is_empty() {
            std::fs::create_dir_all(parent)?;
        }
    }

    let mut cursor = std::io::Cursor::new(Vec::new());
    let mut zip = ZipWriter::new(&mut cursor);

    let stored = SimpleFileOptions::default().compression_method(CompressionMethod::Stored);
    let deflated = SimpleFileOptions::default().compression_method(CompressionMethod::Deflated);

    // 1. mimetype (MUST be first and uncompressed per EPUB3 spec)
    zip.start_file("mimetype", stored)
        .map_err(|e| EngineServiceError::Other(e.to_string()))?;
    zip.write_all(b"application/epub+zip")?;

    // 2. META-INF/container.xml
    zip.start_file("META-INF/container.xml", deflated)
        .map_err(|e| EngineServiceError::Other(e.to_string()))?;
    zip.write_all(
        br#"<?xml version="1.0" encoding="UTF-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles>
    <rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/>
  </rootfiles>
</container>
"#,
    )?;

    let is_rtl = doc.metadata.progression != Progression::Ltr;
    let dir_attr = if is_rtl { "rtl" } else { "ltr" };
    let lang = options
        .language
        .as_deref()
        .filter(|s| !s.trim().is_empty())
        .unwrap_or_else(|| {
            if doc.metadata.primary_language.trim().is_empty() {
                "he"
            } else {
                doc.metadata.primary_language.as_str()
            }
        });
    let title = options
        .title
        .as_deref()
        .filter(|s| !s.trim().is_empty())
        .unwrap_or(&doc.metadata.title);
    let author = options
        .author
        .as_deref()
        .filter(|s| !s.trim().is_empty())
        .unwrap_or(&doc.metadata.author);

    let mut manifest_items = String::new();
    let mut spine_items = String::new();
    let mut nav_items = String::new();
    let mut total_footnotes = 0usize;

    // 3b. Embed optional font and image assets from TokPackage
    let mut font_face_css = String::new();
    let mut embedded_images: std::collections::HashSet<String> = std::collections::HashSet::new();
    if let Some(pkg) = assets_pkg {
        for (idx, (rel, bytes)) in pkg.font_assets().into_iter().enumerate() {
            let fname = rel.rsplit('/').next().unwrap_or(rel);
            let lower = fname.to_ascii_lowercase();
            let (mime, fmt) = if lower.ends_with(".woff2") {
                ("font/woff2", "woff2")
            } else if lower.ends_with(".woff") {
                ("font/woff", "woff")
            } else if lower.ends_with(".otf") {
                ("font/otf", "opentype")
            } else {
                ("font/ttf", "truetype")
            };
            let epub_rel = format!("fonts/{fname}");
            zip.start_file(format!("OEBPS/{epub_rel}"), deflated)
                .map_err(|e| EngineServiceError::Other(e.to_string()))?;
            zip.write_all(bytes)?;
            manifest_items.push_str(&format!(
                "    <item id=\"font_{idx}\" href=\"{epub_rel}\" media-type=\"{mime}\"/>\n"
            ));
            let fam = fname.rsplit_once('.').map(|(b, _)| b).unwrap_or(fname);
            font_face_css.push_str(&format!(
                "@font-face {{ font-family: \"{fam}\"; src: url(\"{epub_rel}\") format(\"{fmt}\"); }}\n"
            ));
        }
        for (idx, (rel, bytes)) in pkg.image_assets().into_iter().enumerate() {
            let fname = rel.rsplit('/').next().unwrap_or(rel);
            let lower = fname.to_ascii_lowercase();
            let mime = if lower.ends_with(".png") {
                "image/png"
            } else if lower.ends_with(".jpg") || lower.ends_with(".jpeg") {
                "image/jpeg"
            } else if lower.ends_with(".svg") {
                "image/svg+xml"
            } else if lower.ends_with(".gif") {
                "image/gif"
            } else if lower.ends_with(".webp") {
                "image/webp"
            } else {
                "application/octet-stream"
            };
            let epub_rel = format!("images/{fname}");
            zip.start_file(format!("OEBPS/{epub_rel}"), deflated)
                .map_err(|e| EngineServiceError::Other(e.to_string()))?;
            zip.write_all(bytes)?;
            manifest_items.push_str(&format!(
                "    <item id=\"img_{idx}\" href=\"{epub_rel}\" media-type=\"{mime}\"/>\n"
            ));
            embedded_images.insert(rel.to_string());
            embedded_images.insert(epub_rel);
        }
    }

    // 3c. Write styles.css (with embedded @font-face rules if any)
    zip.start_file("OEBPS/styles.css", deflated)
        .map_err(|e| EngineServiceError::Other(e.to_string()))?;
    zip.write_all(
        format!(
            r#"{font_face_css}html {{ direction: {dir_attr}; }}
body {{
  font-family: "Frank Ruhl Libre", "David Libre", "Times New Roman", serif;
  line-height: 1.65;
  margin: 1.5em;
  text-align: justify;
}}
h1, h2, h3 {{ text-align: center; font-weight: bold; margin: 1.2em 0 0.6em; }}
p {{ margin: 0 0 0.65em; text-indent: 1em; }}
img {{ max-width: 100%; height: auto; display: block; margin: 0.8em auto; }}
a.noteref {{
  vertical-align: super;
  font-size: 0.78em;
  text-decoration: none;
  padding: 0 2px;
}}
section.footnotes {{
  margin-top: 2em;
  padding-top: 0.8em;
  border-top: 1px solid #888;
  font-size: 0.9em;
}}
@namespace epub "http://www.idpf.org/2007/ops";
aside[epub|type="footnote"] {{ margin-bottom: 0.5em; }}
table {{ width: 100%; border-collapse: collapse; margin: 1em 0; }}
th, td {{ border: 1px solid #999; padding: 6px 8px; }}
"#
        )
        .as_bytes(),
    )?;

    // Build global map of footnote paragraph IDs -> text for DOCX multi_flow_anchors resolution
    let mut fn_para_by_id: std::collections::HashMap<tok_core::id::NodeId, String> =
        std::collections::HashMap::new();
    for sec in &doc.sections {
        for flow in &sec.flows {
            if flow.flow_type == FlowType::Footnote
                || flow.id.0.contains("footnote")
                || flow.id.0.contains("endnote")
            {
                for p in &flow.paragraphs {
                    fn_para_by_id.insert(p.id, p.text.clone());
                }
            }
        }
    }

    for (sec_idx, sec) in doc.sections.iter().enumerate() {
        let filename = format!("sec_{}.xhtml", sec_idx + 1);
        let item_id = format!("sec_{}", sec_idx + 1);
        let sec_title = escape_xml(&strip_nikud_if_needed(&sec.name, options.preserve_nikud));

        manifest_items.push_str(&format!(
            "    <item id=\"{item_id}\" href=\"{filename}\" media-type=\"application/xhtml+xml\"/>\n"
        ));
        spine_items.push_str(&format!("    <itemref idref=\"{item_id}\"/>\n"));
        nav_items.push_str(&format!(
            "      <li><a href=\"{filename}\">{sec_title}</a></li>\n"
        ));

        let mut body_html = format!("  <h1>{sec_title}</h1>\n");
        let mut footnote_asides = String::new();

        // Collect footnote paragraphs in this section if any
        let fn_paras: Vec<String> = sec
            .flows
            .iter()
            .filter(|f| f.flow_type == FlowType::Footnote || f.id.0.as_str().contains("footnote"))
            .flat_map(|f| f.paragraphs.iter().map(|p| p.text.clone()))
            .filter(|t| !t.trim().is_empty())
            .collect();

        if let Some(main_flow) = sec.main_flow() {
            for para in &main_flow.paragraphs {
                if let Some(tbl) = &para.table {
                    body_html.push_str(&format!("  <table dir=\"{dir_attr}\">\n"));
                    for row in &tbl.rows {
                        body_html.push_str("    <tr>");
                        for cell in &row.cells {
                            let tag = if row.is_header { "th" } else { "td" };
                            let txt = escape_xml(&strip_nikud_if_needed(
                                &cell.text,
                                options.preserve_nikud,
                            ));
                            body_html.push_str(&format!("<{tag}>{txt}</{tag}>"));
                        }
                        body_html.push_str("</tr>\n");
                    }
                    body_html.push_str("  </table>\n");
                    continue;
                }

                if let Some(ref img) = para.image {
                    let norm = img
                        .asset_path
                        .trim_start_matches('/')
                        .trim_start_matches("assets/");
                    let fname = norm.rsplit('/').next().unwrap_or(norm);
                    let href = if embedded_images.contains(norm) {
                        norm.to_string()
                    } else {
                        format!("images/{fname}")
                    };
                    let alt = escape_xml(img.caption.as_deref().unwrap_or(""));
                    if embedded_images.contains(&href) || embedded_images.contains(norm) {
                        body_html.push_str(&format!(
                            "  <figure><img src=\"{href}\" alt=\"{alt}\"/></figure>\n"
                        ));
                    }
                }

                let raw = strip_nikud_if_needed(&para.text, options.preserve_nikud);
                if raw.trim().is_empty() {
                    continue;
                }

                let mut rendered =
                    render_text_with_spans(&para.text, &para.spans, options.preserve_nikud);
                if options.clickable_footnotes {
                    if !para.inline_notes.is_empty() {
                        for (note_idx, note) in para.inline_notes.iter().enumerate() {
                            total_footnotes += 1;
                            let n = total_footnotes;
                            rendered.push_str(&format!(
                                " <a epub:type=\"noteref\" id=\"ref-{n}\" href=\"#fn-{n}\" class=\"noteref\">[{n}]</a>"
                            ));
                            let fn_text = if !note.text.trim().is_empty() {
                                note.text.clone()
                            } else {
                                fn_paras
                                    .get(note_idx)
                                    .cloned()
                                    .unwrap_or_else(|| format!("הערה {n}"))
                            };
                            let fn_esc = escape_xml(&strip_nikud_if_needed(
                                &fn_text,
                                options.preserve_nikud,
                            ));
                            footnote_asides.push_str(&format!(
                                "    <aside epub:type=\"footnote\" id=\"fn-{n}\"><p>{n}. {fn_esc} <a href=\"#ref-{n}\">↩</a></p></aside>\n"
                            ));
                        }
                    }
                    // Also resolve DOCX-origin footnotes linked via multi_flow_anchors / section anchors
                    let linked_comm_ids: Vec<tok_core::id::NodeId> = doc
                        .multi_flow_anchors
                        .as_ref()
                        .into_iter()
                        .chain(std::iter::once(&sec.anchors))
                        .flat_map(|am| am.get_commentaries_for_primary_node(para.id))
                        .map(|link| link.commentary_node_id)
                        .collect();
                    let mut seen_fn_ids: std::collections::HashSet<tok_core::id::NodeId> =
                        std::collections::HashSet::new();
                    for comm_id in linked_comm_ids {
                        if !seen_fn_ids.insert(comm_id) {
                            continue;
                        }
                        if let Some(fn_text) = fn_para_by_id.get(&comm_id) {
                            if fn_text.trim().is_empty() {
                                continue;
                            }
                            total_footnotes += 1;
                            let n = total_footnotes;
                            rendered.push_str(&format!(
                                " <a epub:type=\"noteref\" id=\"ref-{n}\" href=\"#fn-{n}\" class=\"noteref\">[{n}]</a>"
                            ));
                            let fn_esc =
                                escape_xml(&strip_nikud_if_needed(fn_text, options.preserve_nikud));
                            footnote_asides.push_str(&format!(
                                "    <aside epub:type=\"footnote\" id=\"fn-{n}\"><p>{n}. {fn_esc} <a href=\"#ref-{n}\">↩</a></p></aside>\n"
                            ));
                        }
                    }
                }

                let tag = match para.heading_level {
                    Some(_) => "h2",
                    None => "p",
                };
                body_html.push_str(&format!("  <{tag}>{rendered}</{tag}>\n"));
            }
        }

        if !footnote_asides.is_empty() {
            body_html.push_str("  <section class=\"footnotes\" epub:type=\"footnotes\">\n");
            body_html.push_str(&footnote_asides);
            body_html.push_str("  </section>\n");
        }

        let xhtml = format!(
            r#"<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" xml:lang="{lang}" lang="{lang}" dir="{dir_attr}">
<head>
  <meta charset="UTF-8"/>
  <title>{sec_title}</title>
  <link rel="stylesheet" type="text/css" href="styles.css"/>
</head>
<body dir="{dir_attr}">
{body_html}</body>
</html>
"#
        );

        zip.start_file(format!("OEBPS/{filename}"), deflated)
            .map_err(|e| EngineServiceError::Other(e.to_string()))?;
        zip.write_all(xhtml.as_bytes())?;
    }

    // 5. OEBPS/nav.xhtml
    let title_esc = escape_xml(title);
    let nav_xhtml = format!(
        r#"<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" xml:lang="{lang}" lang="{lang}" dir="{dir_attr}">
<head>
  <meta charset="UTF-8"/>
  <title>{title_esc}</title>
  <link rel="stylesheet" type="text/css" href="styles.css"/>
</head>
<body dir="{dir_attr}">
  <nav epub:type="toc" id="toc">
    <h1>תוכן העניינים</h1>
    <ol>
{nav_items}    </ol>
  </nav>
</body>
</html>
"#
    );
    zip.start_file("OEBPS/nav.xhtml", deflated)
        .map_err(|e| EngineServiceError::Other(e.to_string()))?;
    zip.write_all(nav_xhtml.as_bytes())?;

    // 6. OEBPS/content.opf
    let author_esc = escape_xml(author);
    let uid = doc.id.to_string();
    fn format_utc_now_iso() -> String {
        let secs = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap_or_default()
            .as_secs();
        let days = (secs / 86_400) as i64;
        let rem = secs % 86_400;
        let h = rem / 3600;
        let m = (rem % 3600) / 60;
        let s = rem % 60;
        let z = days + 719_468;
        let era = if z >= 0 { z } else { z - 146_096 } / 146_097;
        let doe = (z - era * 146_097) as u64;
        let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
        let y = (yoe as i64) + era * 400;
        let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
        let mp = (5 * doy + 2) / 153;
        let d = doy - (153 * mp + 2) / 5 + 1;
        let mo = if mp < 10 { mp + 3 } else { mp - 9 };
        let year = if mo <= 2 { y + 1 } else { y };
        format!("{year:04}-{mo:02}-{d:02}T{h:02}:{m:02}:{s:02}Z")
    }
    let modified_ts = format_utc_now_iso();
    let opf = format!(
        r#"<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="bookid" xml:lang="{lang}">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:identifier id="bookid">urn:uuid:{uid}</dc:identifier>
    <dc:title>{title_esc}</dc:title>
    <dc:creator>{author_esc}</dc:creator>
    <dc:language>{lang}</dc:language>
    <meta property="dcterms:modified">{modified_ts}</meta>
  </metadata>
  <manifest>
    <item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>
    <item id="css" href="styles.css" media-type="text/css"/>
{manifest_items}  </manifest>
  <spine page-progression-direction="{dir_attr}">
{spine_items}  </spine>
</package>
"#
    );
    zip.start_file("OEBPS/content.opf", deflated)
        .map_err(|e| EngineServiceError::Other(e.to_string()))?;
    zip.write_all(opf.as_bytes())?;

    zip.finish()
        .map_err(|e| EngineServiceError::Other(e.to_string()))?;
    let epub_bytes = cursor.into_inner();
    let bytes_written = epub_bytes.len() as u64;
    write_atomic(output_path, &epub_bytes).map_err(|e| EngineServiceError::Other(e.to_string()))?;

    Ok(EpubExportSummary {
        output_path: output_path.to_string_lossy().to_string(),
        chapters_count: doc.sections.len(),
        footnotes_count: total_footnotes,
        bytes_written,
    })
}
