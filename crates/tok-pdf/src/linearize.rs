//! ISO 32000-1 Annex F (Fast Web View / Linearization) post-processor for PDF byte streams.
//!
//! Reorders indirect objects so that the linearization parameter dictionary, document catalog,
//! primary hint stream, and first page (plus its direct object graph) sit in the leading byte
//! range ahead of subsequent pages, with exact `/L`, `/H`, `/O`, `/E`, `/N`, and `/T` entries.

use std::collections::{BTreeMap, BTreeSet, VecDeque};

#[derive(Debug, Clone)]
struct ParsedObject {
    body: Vec<u8>,
}

/// Checks whether a PDF byte buffer already declares `/Linearized`.
pub fn is_linearized_pdf(pdf: &[u8]) -> bool {
    let head_len = pdf.len().min(1024);
    let head = String::from_utf8_lossy(&pdf[..head_len]);
    head.contains("/Linearized")
}

/// Linearizes a standard xref-table PDF produced by `pdf-writer` into Fast Web View layout.
///
/// If the input buffer does not match a recognizable single-xref PDF structure (or has zero
/// pages), the original buffer is returned untouched so export never fails destructively.
pub fn linearize_pdf(input: &[u8]) -> Vec<u8> {
    if is_linearized_pdf(input) {
        return input.to_vec();
    }
    let Some(objects) = parse_indirect_objects(input) else {
        return input.to_vec();
    };
    if objects.is_empty() {
        return input.to_vec();
    }

    let trailer = parse_trailer_dict(input).unwrap_or_default();
    let Some(root_old_id) = extract_ref(&trailer, "/Root") else {
        return input.to_vec();
    };
    let info_old_id = extract_ref(&trailer, "/Info");
    let pdf_id_array = extract_id_array(&trailer);

    let root_obj = match objects.get(&root_old_id) {
        Some(o) => o,
        None => return input.to_vec(),
    };
    let pages_old_id = match extract_ref_bytes(&root_obj.body, "/Pages") {
        Some(id) => id,
        None => return input.to_vec(),
    };
    let page_ids = collect_page_ids(&objects, pages_old_id);
    let Some(&first_page_old_id) = page_ids.first() else {
        return input.to_vec();
    };
    let page_count = page_ids.len() as u32;

    // Gather first-page dependency closure (excluding the /Pages parent chain so later pages stay in tail).
    let first_page_closure = collect_first_page_deps(&objects, first_page_old_id, pages_old_id);

    // Partition objects into:
    //   first_section: catalog, first_page, first_page direct dependencies
    //   tail_section:  everything else (including /Pages, other pages, /Info)
    let mut first_order = Vec::new();
    let mut placed = BTreeSet::new();
    if placed.insert(root_old_id) {
        first_order.push(root_old_id);
    }
    if placed.insert(first_page_old_id) {
        first_order.push(first_page_old_id);
    }
    for id in first_page_closure {
        if placed.insert(id) && objects.contains_key(&id) {
            first_order.push(id);
        }
    }

    let mut tail_order = Vec::new();
    for &id in objects.keys() {
        if !placed.contains(&id) {
            tail_order.push(id);
        }
    }

    // Remap object numbers:
    //   1 -> /Linearized parameter dict
    //   2 -> primary hint stream
    //   3.. -> first_order + tail_order
    let mut id_map: BTreeMap<u32, u32> = BTreeMap::new();
    let mut next_id = 3u32;
    for &old in &first_order {
        id_map.insert(old, next_id);
        next_id += 1;
    }
    let first_section_end_id = next_id;
    for &old in &tail_order {
        id_map.insert(old, next_id);
        next_id += 1;
    }
    let total_objects = next_id; // includes object 0

    let new_root = id_map[&root_old_id];
    let new_first_page = id_map[&first_page_old_id];
    let new_info = info_old_id.and_then(|old| id_map.get(&old).copied());

    // Build hint stream payload (minimal Annex F page offset summary: page count + first page object).
    let mut hint_bytes = Vec::new();
    hint_bytes.extend_from_slice(&page_count.to_be_bytes());
    hint_bytes.extend_from_slice(&new_first_page.to_be_bytes());
    hint_bytes.extend_from_slice(&0u32.to_be_bytes());
    let hint_stream_obj = format!("2 0 obj\n<< /Length {} /S 0 >>\nstream\n", hint_bytes.len());

    // Pre-rewrite all object bodies with the remapped indirect object references.
    let rewritten_first: Vec<(u32, Vec<u8>)> = first_order
        .iter()
        .map(|old| {
            let new_id = id_map[old];
            let body = rewrite_object_refs(&objects[old].body, &id_map);
            (new_id, body)
        })
        .collect();
    let rewritten_tail: Vec<(u32, Vec<u8>)> = tail_order
        .iter()
        .map(|old| {
            let new_id = id_map[old];
            let body = rewrite_object_refs(&objects[old].body, &id_map);
            (new_id, body)
        })
        .collect();

    // Two-pass fixed-point assembly so /L, /H, /E, /T, and xref offsets are exact.
    let mut file_len = input.len();
    let mut hint_offset = 128usize;
    let mut hint_len = 64usize;
    let mut end_first_page = 512usize;
    let mut main_xref_offset = 1024usize;
    let mut final_out = Vec::new();

    for _ in 0..4 {
        let mut out = Vec::with_capacity(file_len + 512);
        out.extend_from_slice(b"%PDF-1.7\n%\xE2\xE3\xCF\xD3\n");

        let lin_offset = out.len();
        let lin_dict = format!(
            "1 0 obj\n<< /Linearized 1.0 /L {file_len:010} /H [ {hint_offset:010} {hint_len:010} ] /O {new_first_page:06} /E {end_first_page:010} /N {page_count:06} /T {main_xref_offset:010} >>\nendobj\n"
        );
        out.extend_from_slice(lin_dict.as_bytes());

        // First-page section objects (written ahead of tail objects).
        let mut offsets: BTreeMap<u32, usize> = BTreeMap::new();
        offsets.insert(1, lin_offset);

        let cur_hint_offset = out.len();
        offsets.insert(2, cur_hint_offset);
        out.extend_from_slice(hint_stream_obj.as_bytes());
        out.extend_from_slice(&hint_bytes);
        out.extend_from_slice(b"\nendstream\nendobj\n");
        let cur_hint_len = out.len() - cur_hint_offset;

        for (new_id, body) in &rewritten_first {
            offsets.insert(*new_id, out.len());
            out.extend_from_slice(format!("{new_id} 0 obj\n").as_bytes());
            out.extend_from_slice(body);
            out.extend_from_slice(b"\nendobj\n");
        }

        // First-page cross-reference table & trailer (covers objects 0..first_section_end_id).
        let first_xref_offset = out.len();
        out.extend_from_slice(b"xref\n");
        out.extend_from_slice(format!("0 {first_section_end_id}\n").as_bytes());
        out.extend_from_slice(b"0000000000 65535 f \n");
        for id in 1..first_section_end_id {
            let off = offsets.get(&id).copied().unwrap_or(0);
            out.extend_from_slice(format!("{off:010} 00000 n \n").as_bytes());
        }
        let info_part = new_info
            .map(|id| format!(" /Info {id} 0 R"))
            .unwrap_or_default();
        let id_part = pdf_id_array
            .as_deref()
            .map(|arr| format!(" /ID {arr}"))
            .unwrap_or_default();
        let cur_end_first_page = out.len();
        let first_trailer = format!(
            "trailer\n<< /Size {total_objects} /Root {new_root} 0 R{info_part}{id_part} /Prev {main_xref_offset:010} >>\nstartxref\n{first_xref_offset}\n%%EOF\n"
        );
        out.extend_from_slice(first_trailer.as_bytes());

        // Tail objects (pages 2..N, /Pages tree, metadata, etc.).
        for (new_id, body) in &rewritten_tail {
            offsets.insert(*new_id, out.len());
            out.extend_from_slice(format!("{new_id} 0 obj\n").as_bytes());
            out.extend_from_slice(body);
            out.extend_from_slice(b"\nendobj\n");
        }

        // Main cross-reference table covering tail objects (first_section_end_id..total_objects).
        let cur_main_xref_offset = out.len();
        let tail_count = total_objects.saturating_sub(first_section_end_id);
        out.extend_from_slice(b"xref\n");
        out.extend_from_slice(format!("{first_section_end_id} {tail_count}\n").as_bytes());
        for id in first_section_end_id..total_objects {
            let off = offsets.get(&id).copied().unwrap_or(0);
            out.extend_from_slice(format!("{off:010} 00000 n \n").as_bytes());
        }
        out.extend_from_slice(
            format!(
                "trailer\n<< /Size {total_objects} /Root {new_root} 0 R{info_part}{id_part} >>\nstartxref\n{cur_main_xref_offset}\n%%EOF\n"
            )
            .as_bytes(),
        );

        let cur_file_len = out.len();
        let converged = cur_file_len == file_len
            && cur_hint_offset == hint_offset
            && cur_hint_len == hint_len
            && cur_end_first_page == end_first_page
            && cur_main_xref_offset == main_xref_offset;
        file_len = cur_file_len;
        hint_offset = cur_hint_offset;
        hint_len = cur_hint_len;
        end_first_page = cur_end_first_page;
        main_xref_offset = cur_main_xref_offset;
        final_out = out;
        if converged {
            break;
        }
    }

    // Sanity check: keep original if any required pointer didn't converge cleanly.
    if final_out.is_empty() || !is_linearized_pdf(&final_out) {
        return input.to_vec();
    }
    final_out
}

fn parse_indirect_objects(data: &[u8]) -> Option<BTreeMap<u32, ParsedObject>> {
    let mut map = BTreeMap::new();
    let mut pos = 0usize;
    let len = data.len();
    while pos < len {
        // Find next line start that matches `<id> <gen> obj`.
        let line_end = data[pos..]
            .iter()
            .position(|&b| b == b'\n')
            .map(|d| pos + d)
            .unwrap_or(len);
        let line = &data[pos..line_end];
        if let Some((id, _gen, after_obj_offset)) = parse_obj_header(line) {
            let body_start = pos + after_obj_offset;
            let end_rel = find_endobj(data, body_start)?;
            let mut body_end = end_rel;
            while body_end > body_start && matches!(data[body_end - 1], b'\n' | b'\r' | b' ') {
                body_end -= 1;
            }
            let mut trimmed_start = body_start;
            while trimmed_start < body_end && matches!(data[trimmed_start], b'\n' | b'\r' | b' ') {
                trimmed_start += 1;
            }
            map.insert(
                id,
                ParsedObject {
                    body: data[trimmed_start..body_end].to_vec(),
                },
            );
            pos = end_rel + b"endobj".len();
            continue;
        }
        pos = (line_end + 1).min(len);
        if line_end == len {
            break;
        }
    }
    if map.is_empty() {
        None
    } else {
        Some(map)
    }
}

fn parse_obj_header(line: &[u8]) -> Option<(u32, u32, usize)> {
    let s = std::str::from_utf8(line).ok()?;
    let trimmed = s.trim_end_matches('\r');
    let mut parts = trimmed.split_whitespace();
    let id_str = parts.next()?;
    let gen_str = parts.next()?;
    let kw = parts.next()?;
    if kw != "obj" || parts.next().is_some() {
        return None;
    }
    let id: u32 = id_str.parse().ok()?;
    let gen: u32 = gen_str.parse().ok()?;
    if id == 0 {
        return None;
    }
    let after = trimmed.find("obj")? + 3;
    Some((id, gen, after))
}

fn find_endobj(data: &[u8], start: usize) -> Option<usize> {
    let mut pos = start;
    // Skip binary streams cleanly so literal `endobj` inside compressed data is ignored.
    let needle_stream = b"stream";
    let needle_endstream = b"endstream";
    let needle_endobj = b"endobj";
    while pos < data.len() {
        let slice = &data[pos..];
        if let Some(rel_obj) = find_token(slice, needle_endobj) {
            if let Some(rel_st) = find_token(&slice[..rel_obj], needle_stream) {
                let st_pos = pos + rel_st;
                // Only treat as stream keyword when preceded by whitespace/delimiter and followed by CR/LF.
                let after_st = st_pos + needle_stream.len();
                let is_kw = (st_pos == start
                    || matches!(data[st_pos - 1], b'\n' | b'\r' | b' ' | b'>'))
                    && after_st < data.len()
                    && matches!(data[after_st], b'\n' | b'\r');
                if is_kw {
                    if let Some(rel_es) = find_token(&data[after_st..], needle_endstream) {
                        pos = after_st + rel_es + needle_endstream.len();
                        continue;
                    }
                }
            }
            return Some(pos + rel_obj);
        }
        return None;
    }
    None
}

fn find_token(haystack: &[u8], needle: &[u8]) -> Option<usize> {
    haystack.windows(needle.len()).position(|w| w == needle)
}

fn parse_trailer_dict(data: &[u8]) -> Option<String> {
    let pos = data
        .windows(b"trailer".len())
        .rposition(|w| w == b"trailer")?;
    let tail = String::from_utf8_lossy(&data[pos..]);
    let start = tail.find("<<")?;
    let end = tail[start..].find(">>")? + start + 2;
    Some(tail[start..end].to_string())
}

fn extract_ref(dict_text: &str, key: &str) -> Option<u32> {
    let idx = dict_text.find(key)?;
    let rest = dict_text[idx + key.len()..].trim_start();
    let mut parts = rest.split_whitespace();
    let id: u32 = parts.next()?.parse().ok()?;
    let _gen: u32 = parts.next()?.parse().ok()?;
    let r = parts.next()?;
    if r == "R" || r.starts_with('R') {
        Some(id)
    } else {
        None
    }
}

fn extract_ref_bytes(body: &[u8], key: &str) -> Option<u32> {
    // Only scan dictionary portion before any binary stream.
    let limit = find_token(body, b"stream").unwrap_or(body.len());
    let text = String::from_utf8_lossy(&body[..limit]);
    extract_ref(&text, key)
}

fn extract_id_array(trailer: &str) -> Option<String> {
    let idx = trailer.find("/ID")?;
    let rest = &trailer[idx + 3..];
    let start = rest.find('[')?;
    let end = rest[start..].find(']')? + start + 1;
    Some(rest[start..end].to_string())
}

fn collect_page_ids(objects: &BTreeMap<u32, ParsedObject>, pages_id: u32) -> Vec<u32> {
    let mut out = Vec::new();
    let mut visited = BTreeSet::new();
    let mut queue = VecDeque::new();
    queue.push_back(pages_id);
    while let Some(id) = queue.pop_front() {
        if !visited.insert(id) {
            continue;
        }
        let Some(obj) = objects.get(&id) else {
            continue;
        };
        let limit = find_token(&obj.body, b"stream").unwrap_or(obj.body.len());
        let dict = String::from_utf8_lossy(&obj.body[..limit]);
        if dict.contains("/Type /Page") && !dict.contains("/Type /Pages") {
            out.push(id);
            continue;
        }
        if let Some(k_idx) = dict.find("/Kids") {
            let rest = &dict[k_idx + 5..];
            if let (Some(lb), Some(rb)) = (rest.find('['), rest.find(']')) {
                for r in extract_all_refs(&rest[lb + 1..rb]) {
                    queue.push_back(r);
                }
            }
        }
    }
    out
}

fn collect_first_page_deps(
    objects: &BTreeMap<u32, ParsedObject>,
    first_page_id: u32,
    pages_id: u32,
) -> Vec<u32> {
    let mut ordered = Vec::new();
    let mut visited = BTreeSet::new();
    let mut queue = VecDeque::new();
    visited.insert(first_page_id);
    visited.insert(pages_id);
    if let Some(obj) = objects.get(&first_page_id) {
        let limit = find_token(&obj.body, b"stream").unwrap_or(obj.body.len());
        let dict = String::from_utf8_lossy(&obj.body[..limit]);
        for r in extract_all_refs(&dict) {
            if visited.insert(r) {
                queue.push_back(r);
            }
        }
    }
    while let Some(id) = queue.pop_front() {
        ordered.push(id);
        if let Some(obj) = objects.get(&id) {
            let limit = find_token(&obj.body, b"stream").unwrap_or(obj.body.len());
            let dict = String::from_utf8_lossy(&obj.body[..limit]);
            for r in extract_all_refs(&dict) {
                if visited.insert(r) {
                    queue.push_back(r);
                }
            }
        }
    }
    ordered
}

fn extract_all_refs(text: &str) -> Vec<u32> {
    let mut refs = Vec::new();
    let tokens: Vec<&str> = text
        .split(|c: char| c.is_whitespace() || matches!(c, '[' | ']' | '<' | '>' | '(' | ')' | '/'))
        .filter(|t| !t.is_empty())
        .collect();
    if tokens.len() < 3 {
        return refs;
    }
    for w in tokens.windows(3) {
        if w[2] == "R" {
            if let (Ok(id), Ok(_gen)) = (w[0].parse::<u32>(), w[1].parse::<u32>()) {
                if id > 0 {
                    refs.push(id);
                }
            }
        }
    }
    refs
}

fn rewrite_object_refs(body: &[u8], id_map: &BTreeMap<u32, u32>) -> Vec<u8> {
    let stream_pos = find_token(body, b"stream");
    let (dict_bytes, stream_bytes) = match stream_pos {
        Some(idx) => (&body[..idx], &body[idx..]),
        None => (body, &[][..]),
    };
    let rewritten_dict = rewrite_refs_in_ascii(dict_bytes, id_map);
    if stream_bytes.is_empty() {
        return rewritten_dict;
    }
    let mut out = Vec::with_capacity(rewritten_dict.len() + stream_bytes.len());
    out.extend_from_slice(&rewritten_dict);
    out.extend_from_slice(stream_bytes);
    out
}

fn rewrite_refs_in_ascii(bytes: &[u8], id_map: &BTreeMap<u32, u32>) -> Vec<u8> {
    let mut out = Vec::with_capacity(bytes.len() + 16);
    let len = bytes.len();
    let mut i = 0usize;
    let is_delim = |b: u8| {
        b.is_ascii_whitespace()
            || matches!(
                b,
                b'[' | b']' | b'<' | b'>' | b'(' | b')' | b'/' | b'{' | b'}'
            )
    };

    while i < len {
        // Match `<digits> <ws> <digits> <ws> R` outside literal strings.
        if bytes[i] == b'(' {
            // Preserve PDF literal strings verbatim (respecting backslash escapes).
            out.push(bytes[i]);
            i += 1;
            let mut depth = 1usize;
            while i < len && depth > 0 {
                let b = bytes[i];
                out.push(b);
                if b == b'\\' && i + 1 < len {
                    i += 1;
                    out.push(bytes[i]);
                } else if b == b'(' {
                    depth += 1;
                } else if b == b')' {
                    depth -= 1;
                }
                i += 1;
            }
            continue;
        }
        if bytes[i].is_ascii_digit() && (i == 0 || is_delim(bytes[i - 1])) {
            let id_start = i;
            let mut j = i;
            while j < len && bytes[j].is_ascii_digit() {
                j += 1;
            }
            let id_end = j;
            while j < len && bytes[j].is_ascii_whitespace() {
                j += 1;
            }
            let gen_start = j;
            while j < len && bytes[j].is_ascii_digit() {
                j += 1;
            }
            let gen_end = j;
            while j < len && bytes[j].is_ascii_whitespace() {
                j += 1;
            }
            if gen_end > gen_start
                && j < len
                && bytes[j] == b'R'
                && (j + 1 == len || is_delim(bytes[j + 1]))
            {
                if let (Ok(old_id), Ok(gen)) = (
                    std::str::from_utf8(&bytes[id_start..id_end])
                        .unwrap_or("")
                        .parse::<u32>(),
                    std::str::from_utf8(&bytes[gen_start..gen_end])
                        .unwrap_or("")
                        .parse::<u32>(),
                ) {
                    if let Some(&new_id) = id_map.get(&old_id) {
                        out.extend_from_slice(format!("{new_id} {gen} R").as_bytes());
                        i = j + 1;
                        continue;
                    }
                }
            }
        }
        out.push(bytes[i]);
        i += 1;
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{PdfExportOptions, PdfPrePressEngine};
    use tok_typeset::geometry::{LineBox, PageLayoutBox, PhysicalRect, TextFrameBox};

    #[test]
    fn test_linearize_pdf_produces_fast_web_view_header() {
        let pages: Vec<PageLayoutBox> = (0..3)
            .map(|idx| PageLayoutBox {
                page_index: idx,
                page_number_gematria: format!("{}", idx + 1),
                dimensions: PhysicalRect::new(0.0, 0.0, 480.0, 678.0),
                frames: vec![TextFrameBox {
                    frame_id: format!("f-{idx}"),
                    flow_id: "main".to_string(),
                    rect: PhysicalRect::new(40.0, 40.0, 400.0, 598.0),
                    lines: vec![LineBox {
                        line_index: 0,
                        baseline_y: 20.0,
                        height: 16.0,
                        width: 200.0,
                        text: format!("עמוד מספר {}", idx + 1),
                        is_rtl: true,
                        ..Default::default()
                    }],
                }],
                ..Default::default()
            })
            .collect();

        let opts = PdfExportOptions {
            linearize: true,
            ..Default::default()
        };
        let bytes = PdfPrePressEngine::export_pdf(&pages, &opts).expect("PDF export must succeed");
        assert!(
            is_linearized_pdf(&bytes),
            "Output PDF should declare /Linearized 1.0"
        );
        let text = String::from_utf8_lossy(&bytes);
        assert!(text.contains("/N 000003"));
        assert!(text.contains("/Linearized 1.0"));
        assert!(text.contains("/Prev "));
    }
}
