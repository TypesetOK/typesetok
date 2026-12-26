//! TrueType / OpenType Font Subsetter & CID Embedding for Pre-Press PDF.
//!
//! Subsets TrueType/OpenType font files to include strictly the glyphs used
//! in the document, generating the required Type 0 / CIDFont Type 2 structures,
//! FontDescriptor, FontFile2 stream, and /ToUnicode mapping table.

use std::collections::BTreeMap;

#[derive(Debug, Clone)]
pub struct SubsetFontResult {
    pub subset_bytes: Vec<u8>,
    pub is_cff: bool,
    /// `ABCDEF+PostScriptName`, as required for embedded subsets (ISO 32000 9.6.4).
    pub font_name: String,
    pub upem: u16,
    pub ascender_1000: f32,
    pub descender_1000: f32,
    pub cap_height_1000: f32,
    pub bbox_1000: [f32; 4],
    pub italic_angle: f32,
    pub cid_widths_1000: Vec<f32>,
    pub to_unicode_map: BTreeMap<u16, char>,
    /// Multi-codepoint /ToUnicode mapping (1:N for ligatures and Niqqud/Taamim clusters).
    pub to_unicode_multi: BTreeMap<u16, String>,
    pub gid_to_cid: BTreeMap<u16, u16>,
}

/// 64-bit FNV-1a, used for deterministic subset tags.
pub(crate) fn fnv1a(seed: u64, bytes: &[u8]) -> u64 {
    let mut h = seed;
    for &b in bytes {
        h ^= u64::from(b);
        h = h.wrapping_mul(0x0000_0100_0000_01B3);
    }
    h
}

pub(crate) const FNV_OFFSET: u64 = 0xCBF2_9CE4_8422_2325;

/// The font's PostScript name restricted to characters allowed in a PDF name
/// without escaping.
fn postscript_name(face: &ttf_parser::Face) -> String {
    let raw = face
        .names()
        .into_iter()
        .filter(|n| n.name_id == ttf_parser::name_id::POST_SCRIPT_NAME)
        .find_map(|n| n.to_string())
        .unwrap_or_default();
    let clean: String = raw
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || *c == '-' || *c == '_')
        .take(63 - 7)
        .collect();
    if clean.is_empty() {
        "TOKFont".to_string()
    } else {
        clean
    }
}

pub struct FontSubsetter;

impl FontSubsetter {
    /// Subsets the provided TrueType/OpenType font data (face 0) for the given glyph IDs and Unicode mappings.
    pub fn create_subset(
        font_data: &[u8],
        glyph_char_pairs: &[(u16, Option<char>)],
    ) -> Result<SubsetFontResult, String> {
        Self::create_subset_at(font_data, 0, glyph_char_pairs)
    }

    /// Subsets the provided font data with optional 1:N Unicode cluster sequences
    /// (for ligatures and base + Niqqud/Taamim sequences).
    pub fn create_subset_with_clusters(
        font_data: &[u8],
        face_index: u32,
        glyph_char_pairs: &[(u16, Option<char>)],
        cluster_sequences: &BTreeMap<u16, String>,
    ) -> Result<SubsetFontResult, String> {
        let mut res = Self::create_subset_at(font_data, face_index, glyph_char_pairs)?;
        for (&orig_gid, seq) in cluster_sequences {
            if !seq.is_empty() {
                if let Some(&cid) = res.gid_to_cid.get(&orig_gid) {
                    res.to_unicode_multi.insert(cid, seq.clone());
                }
            }
        }
        Ok(res)
    }

    /// Subsets the provided TrueType/OpenType font data at `face_index` (supporting `.ttc` and CFF `.otf`).
    pub fn create_subset_at(
        font_data: &[u8],
        face_index: u32,
        glyph_char_pairs: &[(u16, Option<char>)],
    ) -> Result<SubsetFontResult, String> {
        let face = ttf_parser::Face::parse(font_data, face_index)
            .map_err(|e| format!("Failed to parse font for subsetting: {}", e))?;

        let upem = face.units_per_em();
        if upem == 0 {
            return Err("Failed to parse font for subsetting: unitsPerEm is zero".to_string());
        }
        let scale = 1000.0 / upem as f32;
        let is_cff2_only = face.tables().glyf.is_none()
            && face
                .raw_face()
                .table(ttf_parser::Tag::from_bytes(b"CFF "))
                .is_none()
            && face
                .raw_face()
                .table(ttf_parser::Tag::from_bytes(b"CFF2"))
                .is_some();
        if is_cff2_only {
            return Err(
                "OpenType CFF2 variable fonts are not supported for PDF /CIDFontType0C embedding"
                    .to_string(),
            );
        }
        let is_cff = face.tables().glyf.is_none()
            && face
                .raw_face()
                .table(ttf_parser::Tag::from_bytes(b"CFF "))
                .is_some();

        let num_glyphs = face.number_of_glyphs();
        let mut remapper = subsetter::GlyphRemapper::new();
        for &(gid, _) in glyph_char_pairs {
            if gid > 0 && gid < num_glyphs {
                remapper.remap(gid);
            }
        }

        let subset_sfnt = subsetter::subset(font_data, face_index, &remapper)
            .map_err(|e| format!("Font subsetting failed: {}", e))?;

        let subset_bytes = if is_cff {
            let sub_face = ttf_parser::Face::parse(&subset_sfnt, 0)
                .map_err(|e| format!("Failed to parse subsetted CFF SFNT: {}", e))?;
            sub_face
                .raw_face()
                .table(ttf_parser::Tag::from_bytes(b"CFF "))
                .map(|b| b.to_vec())
                .ok_or_else(|| "Subsetted CFF font is missing required CFF table".to_string())?
        } else {
            subset_sfnt
        };

        let total_cids = remapper.num_gids() as usize;
        let mut gid_to_cid = BTreeMap::new();
        let mut cid_widths_1000 = Vec::with_capacity(total_cids);

        let base_name = postscript_name(&face);
        let mut tag_hash = fnv1a(FNV_OFFSET, base_name.as_bytes());
        for (new_cid, orig_gid) in remapper.remapped_gids().enumerate() {
            gid_to_cid.insert(orig_gid, new_cid as u16);
            tag_hash = fnv1a(tag_hash, &orig_gid.to_le_bytes());
            let adv = face
                .glyph_hor_advance(ttf_parser::GlyphId(orig_gid))
                .unwrap_or(upem / 2);
            cid_widths_1000.push(adv as f32 * scale);
        }

        // Build /ToUnicode map (first known character wins for a glyph)
        let mut to_unicode_map = BTreeMap::new();
        let mut to_unicode_multi = BTreeMap::new();
        for &(gid, maybe_char) in glyph_char_pairs {
            if let (Some(ch), Some(&new_cid)) = (maybe_char, gid_to_cid.get(&gid)) {
                to_unicode_map.entry(new_cid).or_insert(ch);
                to_unicode_multi
                    .entry(new_cid)
                    .or_insert_with(|| ch.to_string());
            }
        }

        let raw_bbox = face.global_bounding_box();
        let bbox_1000 = [
            raw_bbox.x_min as f32 * scale,
            raw_bbox.y_min as f32 * scale,
            raw_bbox.x_max as f32 * scale,
            raw_bbox.y_max as f32 * scale,
        ];

        // Subset tag: six upper-case letters derived from the glyph set.
        let tag: String = (0..6)
            .map(|i| char::from(b'A' + ((tag_hash >> (i * 5)) % 26) as u8))
            .collect();
        let font_name = format!("{}+{}", tag, base_name);

        Ok(SubsetFontResult {
            subset_bytes,
            is_cff,
            font_name,
            upem,
            ascender_1000: face.ascender() as f32 * scale,
            descender_1000: face.descender() as f32 * scale,
            cap_height_1000: face.capital_height().unwrap_or(700) as f32 * scale,
            bbox_1000,
            italic_angle: face.italic_angle().unwrap_or(0.0),
            cid_widths_1000,
            to_unicode_map,
            to_unicode_multi,
            gid_to_cid,
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_font_subset_creation() {
        let font_bytes = tok_typeset::font::EMBEDDED_NOTO_SERIF_HEBREW;
        let pairs = vec![(10, Some('א')), (15, Some('ב')), (20, Some('ג'))];

        let res =
            FontSubsetter::create_subset(font_bytes, &pairs).expect("Subsetting should succeed");
        assert!(!res.subset_bytes.is_empty());
        assert!(res.subset_bytes.len() < font_bytes.len());
        assert_eq!(res.gid_to_cid.get(&0), Some(&0));
        assert!(res.gid_to_cid.contains_key(&10));
        assert_eq!(res.to_unicode_map.len(), 3);
        assert!(!res.cid_widths_1000.is_empty());
    }

    /// Regression: every subset was named "TOK+NotoSerifHebrew", which is not
    /// a valid subset tag and mislabels other fonts.
    #[test]
    fn subset_names_follow_the_pdf_convention() {
        let noto = FontSubsetter::create_subset(
            tok_typeset::font::EMBEDDED_NOTO_SERIF_HEBREW,
            &[(10, Some('א'))],
        )
        .unwrap();
        let david = FontSubsetter::create_subset(
            tok_typeset::font::EMBEDDED_DAVID_LIBRE,
            &[(10, Some('א'))],
        )
        .unwrap();
        for name in [&noto.font_name, &david.font_name] {
            let (tag, base) = name.split_once('+').unwrap();
            assert_eq!(tag.len(), 6);
            assert!(tag.bytes().all(|b| b.is_ascii_uppercase()));
            assert!(!base.is_empty());
        }
        assert!(noto.font_name.contains("Noto"));
        assert!(david.font_name.contains("David"));
        // Deterministic for the same input.
        let again = FontSubsetter::create_subset(
            tok_typeset::font::EMBEDDED_NOTO_SERIF_HEBREW,
            &[(10, Some('א'))],
        )
        .unwrap();
        assert_eq!(again.font_name, noto.font_name);
    }

    #[test]
    fn invalid_font_is_an_error() {
        assert!(FontSubsetter::create_subset(b"not a font", &[(1, None)]).is_err());
    }
}
