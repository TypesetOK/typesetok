//! /ToUnicode CMap Generator & /ActualText Helper for Searchable & Copy-Pasteable Hebrew PDF.
//!
//! Maps glyph CIDs to Unicode scalar values or multi-codepoint sequences (1:N)
//! supporting ligatures and base + Niqqud/Taamim combining clusters.
//! Emits UTF-16BE with BOM for `/ActualText` marked content sequences so Hebrew
//! text copied from PDF preserves exact logical order and diacritics.

use std::collections::BTreeMap;

pub struct ToUnicodeCMap;

impl ToUnicodeCMap {
    /// Generates a valid PostScript CMap stream from a 1:1 glyph-to-char map.
    pub fn generate(mapping: &BTreeMap<u16, char>) -> Vec<u8> {
        let multi: BTreeMap<u16, String> = mapping
            .iter()
            .map(|(&gid, &ch)| (gid, ch.to_string()))
            .collect();
        Self::generate_multi(&multi)
    }

    /// Encodes a Unicode string into uppercase UTF-16BE hex digits (handling surrogate pairs).
    pub fn encode_utf16be_hex(s: &str) -> String {
        let mut hex = String::with_capacity(s.len() * 4);
        for unit in s.encode_utf16() {
            use std::fmt::Write;
            let _ = write!(hex, "{:04X}", unit);
        }
        hex
    }

    /// Encodes a logical text string as UTF-16BE bytes prefixed with the BOM (`FE FF`),
    /// as required for PDF `/ActualText` marked-content entries (ISO 32000-1 §14.9.4).
    pub fn encode_actual_text_utf16be(s: &str) -> Vec<u8> {
        let mut bytes = Vec::with_capacity(2 + s.len() * 2);
        bytes.push(0xFE);
        bytes.push(0xFF);
        for unit in s.encode_utf16() {
            bytes.extend_from_slice(&unit.to_be_bytes());
        }
        bytes
    }

    /// Decodes UTF-16BE bytes (with optional BOM) back into a Rust `String`.
    pub fn decode_actual_text_utf16be(bytes: &[u8]) -> Option<String> {
        let body = if bytes.starts_with(&[0xFE, 0xFF]) {
            &bytes[2..]
        } else {
            bytes
        };
        if body.len() % 2 != 0 {
            return None;
        }
        let units: Vec<u16> = body
            .as_chunks::<2>()
            .0
            .iter()
            .map(|c| u16::from_be_bytes([c[0], c[1]]))
            .collect();
        String::from_utf16(&units).ok()
    }

    /// Generates a valid PostScript CMap stream supporting both 1:1 and 1:N glyph-to-Unicode mappings
    /// (e.g. Hebrew ligatures, base + dagesh + niqqud + taamim clusters, and non-BMP scalars).
    pub fn generate_multi(mapping: &BTreeMap<u16, String>) -> Vec<u8> {
        let mut cmap = String::new();
        cmap.push_str("/CIDInit /ProcSet findresource begin\n");
        cmap.push_str("12 dict begin\n");
        cmap.push_str("begincmap\n");
        cmap.push_str("/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def\n");
        cmap.push_str("/CMapName /TOK-Custom-ToUnicode def\n");
        cmap.push_str("/CMapType 2 def\n");
        cmap.push_str("1 begincodespacerange\n");
        cmap.push_str("<0000> <FFFF>\n");
        cmap.push_str("endcodespacerange\n");

        let mut single_entries: Vec<(u16, u32)> = Vec::new();
        let mut multi_entries: Vec<(u16, &str)> = Vec::new();

        for (&gid, text) in mapping {
            if text.is_empty() {
                continue;
            }
            let mut chars = text.chars();
            let first = chars.next().unwrap();
            if chars.next().is_none() {
                single_entries.push((gid, first as u32));
            } else {
                multi_entries.push((gid, text.as_str()));
            }
        }

        // Write 1:1 entries in chunks of up to 100 (Adobe CMap limit per operator)
        for chunk in single_entries.chunks(100) {
            cmap.push_str(&format!("{} beginbfrange\n", chunk.len()));
            for &(gid, scalar) in chunk {
                if scalar <= 0xFFFF {
                    cmap.push_str(&format!("<{:04X}> <{:04X}> <{:04X}>\n", gid, gid, scalar));
                } else {
                    let high = 0xD800 + ((scalar - 0x10000) >> 10);
                    let low = 0xDC00 + ((scalar - 0x10000) & 0x3FF);
                    cmap.push_str(&format!(
                        "<{:04X}> <{:04X}> <{:04X}{:04X}>\n",
                        gid, gid, high, low
                    ));
                }
            }
            cmap.push_str("endbfrange\n");
        }

        // Write 1:N ligature/cluster entries via beginbfchar (Adobe CMap spec for multi-char mappings)
        for chunk in multi_entries.chunks(100) {
            cmap.push_str(&format!("{} beginbfchar\n", chunk.len()));
            for &(gid, text) in chunk {
                let hex = Self::encode_utf16be_hex(text);
                cmap.push_str(&format!("<{:04X}> <{}>\n", gid, hex));
            }
            cmap.push_str("endbfchar\n");
        }

        cmap.push_str("endcmap\n");
        cmap.push_str("CMapName currentdict /CMap defineresource pop\n");
        cmap.push_str("end\n");
        cmap.push_str("end\n");

        cmap.into_bytes()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_tounicode_cmap_generation() {
        let mut map = BTreeMap::new();
        map.insert(1, 'א');
        map.insert(2, 'ב');
        map.insert(3, 'ג');

        let bytes = ToUnicodeCMap::generate(&map);
        let s = String::from_utf8(bytes).unwrap();
        assert!(s.contains("begincmap"));
        assert!(s.contains("beginbfrange"));
        assert!(s.contains("<0001> <0001> <05D0>"));
        assert!(s.contains("<0002> <0002> <05D1>"));
        assert!(s.contains("endcmap"));
    }

    #[test]
    fn test_tounicode_multi_ligature_and_niqqud() {
        let mut map = BTreeMap::new();
        map.insert(10, "\u{05E9}\u{05C1}\u{05B8}".to_string()); // shin + shin dot + qamats
        map.insert(11, "fi".to_string());
        map.insert(12, "א".to_string());

        let bytes = ToUnicodeCMap::generate_multi(&map);
        let s = String::from_utf8(bytes).unwrap();
        assert!(s.contains("beginbfchar"));
        assert!(s.contains("<000A> <05E905C105B8>"));
        assert!(s.contains("<000B> <00660069>"));
        assert!(s.contains("beginbfrange"));
        assert!(s.contains("<000C> <000C> <05D0>"));
    }

    #[test]
    fn test_actual_text_utf16be_roundtrip() {
        let text = "בְּרֵאשִׁית בָּרָא אֱלֹהִים";
        let encoded = ToUnicodeCMap::encode_actual_text_utf16be(text);
        assert!(encoded.starts_with(&[0xFE, 0xFF]));
        let decoded = ToUnicodeCMap::decode_actual_text_utf16be(&encoded).unwrap();
        assert_eq!(decoded, text);
    }

    #[test]
    fn test_tounicode_empty_mapping() {
        let mapping = std::collections::BTreeMap::new();
        let bytes = ToUnicodeCMap::generate(&mapping);
        let s = String::from_utf8(bytes).unwrap();
        assert!(s.contains("begincmap"), "Must contain CMap header");
        assert!(s.contains("endcmap"), "Must contain CMap footer");
    }
}
