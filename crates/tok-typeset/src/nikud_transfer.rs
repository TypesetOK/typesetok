//! Offline Font Niqqud & Te'amim Transfer Planner and Overlap Scanner.
//!
//! Zero-network Rust core inspired by `easyvfx/nikud-transfer` (MIT) and prepared
//! for `YSmauas/IvriType` (`jalt` 1..=3 justification alternates and `ss06` sheva na).
//!
//! Enforces:
//! - Strict TTF/OTF validation (rejects WOFF/WOFF2 streams).
//! - Explicit licensing acknowledgment before planning or exporting a derived font.
//! - Real bounding-box anchor computation from target Hebrew letter outlines via `ttf-parser`.
//! - OpenType capability detection (`jalt`, `ss06`, `mark`, `mkmk`, `OS/2 fsType`, `U+05C6..=U+05C9`).
//! - `rustybuzz`-based shaping overlap scanner producing a serializable JSON report.
//!
//! Note: This module outputs a JSON transfer plan and overlap report only; it does not
//! write or export a modified TTF/OTF font binary.

use crate::shaper::TextShaper;
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;

/// Default stress-test clusters covering niqqud, dagesh, shin/sin dots,
/// qamats qatan, sheva na, dagesh hazaq, inverted nun, and cantillation.
pub const DEFAULT_OVERLAP_TEST_SAMPLES: &[&str] = &[
    "בְּרֵאשִׁ֖ית",
    "וַיִּשְׁתַּחֲו֑וּ",
    "שָׁלֹ֣ום",
    "כׇּל־חׇכְמָ֑ה",
    "בְ\u{05C8}דִ\u{05C9}יקָה",
    "\u{05C6} וַיְהִי בִּנְסֹעַ \u{05C6}",
    "הַשָּׁמַ֖יִם וְאֵ֥ת הָאָֽרֶץ׃",
    "צְדָקָ֕ה וּמִשְׁפָּ֖ט",
];

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub enum NikudTransferMode {
    /// Copies missing niqqud, cantillation, and Masoretic glyphs and recalculates GPOS anchors.
    #[default]
    FullTransfer,
    /// Replaces mark outline contours only while keeping target layout/anchor tables intact.
    SwapMarkOutlinesOnly,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub enum ShevaNaTransferEncoding {
    /// Preserves canonical `U+05B0` in document text and maps sheva na via OpenType `ss06`.
    #[default]
    Ss06Feature,
    /// Reserved non-standard codepoint (`U+05C8`) outside the Unicode Hebrew block (`..=U+05C7`);
    /// IvriType-specific convention that does not render properly in standard system fonts.
    Unicode05c8,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AnchorOverride {
    pub base_char: char,
    pub mark_char: char,
    pub dx: i16,
    pub dy: i16,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NikudTransferOptions {
    #[serde(default)]
    pub mode: NikudTransferMode,
    #[serde(default)]
    pub sheva_na_encoding: ShevaNaTransferEncoding,
    #[serde(default = "default_true")]
    pub include_qamats_qatan: bool,
    #[serde(default = "default_true")]
    pub include_sheva_na: bool,
    #[serde(default)]
    pub include_dagesh_hazaq: bool,
    #[serde(default = "default_true")]
    pub include_inverted_nun: bool,
    #[serde(default)]
    pub license_confirmed: bool,
    #[serde(default)]
    pub anchor_overrides: Vec<AnchorOverride>,
}

fn default_true() -> bool {
    true
}

impl Default for NikudTransferOptions {
    fn default() -> Self {
        Self {
            mode: NikudTransferMode::FullTransfer,
            sheva_na_encoding: ShevaNaTransferEncoding::Ss06Feature,
            include_qamats_qatan: true,
            include_sheva_na: true,
            include_dagesh_hazaq: false,
            include_inverted_nun: true,
            license_confirmed: false,
            anchor_overrides: Vec::new(),
        }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LetterAnchorSet {
    pub letter: char,
    pub advance_width: i16,
    pub x_min: i16,
    pub y_min: i16,
    pub x_max: i16,
    pub y_max: i16,
    pub top_anchor: (i16, i16),
    pub bottom_anchor: (i16, i16),
    pub center_anchor: (i16, i16),
    pub shin_right_anchor: Option<(i16, i16)>,
    pub sin_left_anchor: Option<(i16, i16)>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FontCapabilitySummary {
    pub format: String,
    pub is_variable: bool,
    pub fs_type: u16,
    pub is_embeddable: bool,
    pub units_per_em: u16,
    pub hebrew_letters_present: usize,
    pub niqqud_present: usize,
    pub taamim_present: usize,
    pub has_qamats_qatan: bool,
    pub has_sheva_na: bool,
    pub has_dagesh_hazaq: bool,
    pub has_inverted_nun: bool,
    pub has_gsub_jalt: bool,
    pub has_gsub_ss06: bool,
    pub has_gpos_mark: bool,
    pub has_gpos_mkmk: bool,
    pub missing_codepoints: Vec<u32>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OverlapFinding {
    pub sample: String,
    pub cluster: u32,
    pub severity: String,
    pub reason: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NikudTransferPlan {
    pub mode: NikudTransferMode,
    pub sheva_na_encoding: ShevaNaTransferEncoding,
    pub source_capabilities: FontCapabilitySummary,
    pub target_capabilities: FontCapabilitySummary,
    pub codepoints_to_transfer: Vec<u32>,
    pub target_anchors: Vec<LetterAnchorSet>,
    pub applied_overrides: usize,
    pub overlap_findings: Vec<OverlapFinding>,
    pub warnings: Vec<String>,
}

fn is_woff_or_woff2(bytes: &[u8]) -> bool {
    bytes.len() >= 4 && (&bytes[0..4] == b"wOFF" || &bytes[0..4] == b"wOF2")
}

fn feature_list_contains(table: Option<&[u8]>, tag: [u8; 4]) -> bool {
    let Some(data) = table else {
        return false;
    };
    if data.len() < 10 {
        return false;
    }
    let feat_off = u16::from_be_bytes([data[6], data[7]]) as usize;
    if feat_off + 2 > data.len() {
        return false;
    }
    let count = u16::from_be_bytes([data[feat_off], data[feat_off + 1]]) as usize;
    let base = feat_off + 2;
    let max_recs = (data.len().saturating_sub(base)) / 6;
    for i in 0..count.min(max_recs) {
        let off = base + i * 6;
        if data[off..off + 4] == tag {
            return true;
        }
    }
    false
}

/// Analyzes raw TTF/OTF font bytes for Hebrew coverage, special marks, and OpenType capabilities.
pub fn analyze_font_capabilities(bytes: &[u8]) -> Result<FontCapabilitySummary, String> {
    if is_woff_or_woff2(bytes) {
        return Err(
            "WOFF and WOFF2 web fonts are not supported; supply a TTF or OTF file".to_string(),
        );
    }
    let face =
        ttf_parser::Face::parse(bytes, 0).map_err(|e| format!("Invalid TTF/OTF font: {}", e))?;
    let format = if face.tables().glyf.is_some() {
        "TTF"
    } else if face
        .raw_face()
        .table(ttf_parser::Tag::from_bytes(b"CFF "))
        .is_some()
        || face
            .raw_face()
            .table(ttf_parser::Tag::from_bytes(b"CFF2"))
            .is_some()
    {
        "OTF"
    } else {
        return Err("Font lacks glyf, CFF, or CFF2 outline tables".to_string());
    };

    let fs_type = face
        .raw_face()
        .table(ttf_parser::Tag::from_bytes(b"OS/2"))
        .and_then(|os2| {
            if os2.len() >= 10 {
                Some(u16::from_be_bytes([os2[8], os2[9]]))
            } else {
                None
            }
        })
        .unwrap_or(0);
    let is_embeddable = (fs_type & 0x0002) == 0;
    let is_variable = face
        .raw_face()
        .table(ttf_parser::Tag::from_bytes(b"fvar"))
        .is_some();

    let mut missing = Vec::new();
    let mut hebrew_letters_present = 0usize;
    for cp in 0x05D0u32..=0x05EAu32 {
        if char::from_u32(cp).is_some_and(|c| face.glyph_index(c).is_some()) {
            hebrew_letters_present += 1;
        }
    }

    let mut niqqud_present = 0usize;
    for cp in (0x05B0u32..=0x05BDu32).chain([0x05BF, 0x05C1, 0x05C2, 0x05C7]) {
        if char::from_u32(cp).is_some_and(|c| face.glyph_index(c).is_some()) {
            niqqud_present += 1;
        } else {
            missing.push(cp);
        }
    }

    let mut taamim_present = 0usize;
    for cp in 0x0591u32..=0x05AFu32 {
        if char::from_u32(cp).is_some_and(|c| face.glyph_index(c).is_some()) {
            taamim_present += 1;
        } else {
            missing.push(cp);
        }
    }

    let has_qamats_qatan = face.glyph_index('\u{05C7}').is_some();
    let has_sheva_na = face.glyph_index('\u{05C8}').is_some();
    let has_dagesh_hazaq = face.glyph_index('\u{05C9}').is_some();
    let has_inverted_nun = face.glyph_index('\u{05C6}').is_some();
    for (cp, ok) in [
        (0x05C6u32, has_inverted_nun),
        (0x05C8u32, has_sheva_na),
        (0x05C9u32, has_dagesh_hazaq),
    ] {
        if !ok && !missing.contains(&cp) {
            missing.push(cp);
        }
    }

    let gsub_raw = face.raw_face().table(ttf_parser::Tag::from_bytes(b"GSUB"));
    let gpos_raw = face.raw_face().table(ttf_parser::Tag::from_bytes(b"GPOS"));

    Ok(FontCapabilitySummary {
        format: format.to_string(),
        is_variable,
        fs_type,
        is_embeddable,
        units_per_em: face.units_per_em(),
        hebrew_letters_present,
        niqqud_present,
        taamim_present,
        has_qamats_qatan,
        has_sheva_na,
        has_dagesh_hazaq,
        has_inverted_nun,
        has_gsub_jalt: feature_list_contains(gsub_raw, *b"jalt"),
        has_gsub_ss06: feature_list_contains(gsub_raw, *b"ss06"),
        has_gpos_mark: feature_list_contains(gpos_raw, *b"mark"),
        has_gpos_mkmk: feature_list_contains(gpos_raw, *b"mkmk"),
        missing_codepoints: missing,
    })
}

/// Computes baseline GPOS attachment anchors from target Hebrew letter outline bounding boxes.
pub fn compute_target_anchors(
    target_bytes: &[u8],
    overrides: &[AnchorOverride],
) -> Result<Vec<LetterAnchorSet>, String> {
    let face = ttf_parser::Face::parse(target_bytes, 0)
        .map_err(|e| format!("Invalid target font: {}", e))?;
    let upem = face.units_per_em().max(1) as i32;
    let pad = (upem / 14) as i16;

    let mut override_map: BTreeMap<char, (i16, i16)> = BTreeMap::new();
    for ov in overrides {
        let entry = override_map.entry(ov.base_char).or_insert((0, 0));
        entry.0 = entry.0.saturating_add(ov.dx);
        entry.1 = entry.1.saturating_add(ov.dy);
    }

    let mut anchors = Vec::new();
    for cp in 0x05D0u32..=0x05EAu32 {
        let Some(letter) = char::from_u32(cp) else {
            continue;
        };
        let Some(gid) = face.glyph_index(letter) else {
            continue;
        };
        let bbox = face.glyph_bounding_box(gid).unwrap_or(ttf_parser::Rect {
            x_min: 0,
            y_min: 0,
            x_max: (upem / 2) as i16,
            y_max: ((upem * 2) / 3) as i16,
        });
        let adv = face.glyph_hor_advance(gid).unwrap_or((upem / 2) as u16) as i16;
        let (dx, dy) = override_map.get(&letter).copied().unwrap_or((0, 0));
        let cx = ((bbox.x_min as i32 + bbox.x_max as i32) / 2) as i16 + dx;
        let cy = ((bbox.y_min as i32 + bbox.y_max as i32) / 2) as i16 + dy;
        let width = (bbox.x_max - bbox.x_min).max(1);
        let (shin_r, sin_l) = if letter == 'ש' {
            (
                Some((bbox.x_max - width / 5 + dx, bbox.y_max + pad + dy)),
                Some((bbox.x_min + width / 5 + dx, bbox.y_max + pad + dy)),
            )
        } else {
            (None, None)
        };
        anchors.push(LetterAnchorSet {
            letter,
            advance_width: adv,
            x_min: bbox.x_min,
            y_min: bbox.y_min,
            x_max: bbox.x_max,
            y_max: bbox.y_max,
            top_anchor: (cx, bbox.y_max + pad + dy),
            bottom_anchor: (cx, bbox.y_min - pad + dy),
            center_anchor: (cx, cy),
            shin_right_anchor: shin_r,
            sin_left_anchor: sin_l,
        });
    }
    Ok(anchors)
}

/// Scans stress-test Hebrew strings through `rustybuzz` to flag missing glyphs or mark collisions.
pub fn scan_mark_overlaps(
    font_bytes: &[u8],
    samples: &[&str],
) -> Result<Vec<OverlapFinding>, String> {
    let face = rustybuzz::Face::from_slice(font_bytes, 0)
        .ok_or_else(|| "Unable to initialize rustybuzz face".to_string())?;
    let mut findings = Vec::new();
    for &sample in samples {
        let shaped =
            TextShaper::shape_with_face_and_options(&face, sample, 16.0, true, &[], None, None);
        let mut marks_by_cluster: BTreeMap<u32, Vec<(f32, f32)>> = BTreeMap::new();
        for g in &shaped.glyphs {
            if g.glyph_id == 0 {
                findings.push(OverlapFinding {
                    sample: sample.to_string(),
                    cluster: g.cluster,
                    severity: "error".to_string(),
                    reason: "missing glyph (.notdef)".to_string(),
                });
                continue;
            }
            if g.x_advance == 0.0 {
                marks_by_cluster
                    .entry(g.cluster)
                    .or_default()
                    .push((g.x_offset, g.y_offset));
            }
        }
        for (cluster, pts) in marks_by_cluster {
            for i in 0..pts.len() {
                for j in (i + 1)..pts.len() {
                    let dx = (pts[i].0 - pts[j].0).abs();
                    let dy = (pts[i].1 - pts[j].1).abs();
                    if dx < 0.8 && dy < 0.8 {
                        findings.push(OverlapFinding {
                            sample: sample.to_string(),
                            cluster,
                            severity: "warning".to_string(),
                            reason: "overlapping combining marks at near-identical anchor"
                                .to_string(),
                        });
                    }
                }
            }
        }
    }
    Ok(findings)
}

/// Validates inputs, license confirmation, anchor generation, and overlap scan before font emission.
pub fn plan_nikud_transfer(
    source_bytes: &[u8],
    target_bytes: &[u8],
    options: &NikudTransferOptions,
) -> Result<NikudTransferPlan, String> {
    if !options.license_confirmed {
        return Err(
            "Font license confirmation is required before planning or exporting a derived font."
                .to_string(),
        );
    }
    let source_caps = analyze_font_capabilities(source_bytes)?;
    let target_caps = analyze_font_capabilities(target_bytes)?;
    let mut warnings = Vec::new();
    if !source_caps.is_embeddable {
        warnings.push(format!(
            "Source font has restricted OS/2 fsType=0x{:04X}; verify redistribution rights.",
            source_caps.fs_type
        ));
    }
    if !target_caps.is_embeddable {
        warnings.push(format!(
            "Target font has restricted OS/2 fsType=0x{:04X}; PDF embedding may be blocked.",
            target_caps.fs_type
        ));
    }
    if source_caps.niqqud_present < 10 {
        warnings.push("Source font has incomplete niqqud coverage.".to_string());
    }
    if options.include_sheva_na
        && options.sheva_na_encoding == ShevaNaTransferEncoding::Ss06Feature
        && !source_caps.has_gsub_ss06
        && !target_caps.has_gsub_ss06
    {
        warnings.push("Neither source nor target defines GSUB ss06; sheva na will use standard shva until ss06 glyphs are supplied.".to_string());
    }

    let mut codepoints_to_transfer = target_caps.missing_codepoints.clone();
    if !options.include_qamats_qatan {
        codepoints_to_transfer.retain(|&cp| cp != 0x05C7);
    }
    if !options.include_sheva_na
        || options.sheva_na_encoding == ShevaNaTransferEncoding::Ss06Feature
    {
        codepoints_to_transfer.retain(|&cp| cp != 0x05C8);
    }
    if !options.include_dagesh_hazaq {
        codepoints_to_transfer.retain(|&cp| cp != 0x05C9);
    } else if !codepoints_to_transfer.contains(&0x05C9) && !target_caps.has_dagesh_hazaq {
        codepoints_to_transfer.push(0x05C9);
    }
    if !options.include_inverted_nun {
        codepoints_to_transfer.retain(|&cp| cp != 0x05C6);
    }

    let target_anchors = compute_target_anchors(target_bytes, &options.anchor_overrides)?;
    let overlap_findings = scan_mark_overlaps(target_bytes, DEFAULT_OVERLAP_TEST_SAMPLES)?;

    Ok(NikudTransferPlan {
        mode: options.mode,
        sheva_na_encoding: options.sheva_na_encoding,
        source_capabilities: source_caps,
        target_capabilities: target_caps,
        codepoints_to_transfer,
        target_anchors,
        applied_overrides: options.anchor_overrides.len(),
        overlap_findings,
        warnings,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rejects_woff_and_woff2_streams() {
        assert!(analyze_font_capabilities(b"wOFF\x00\x01\x00\x00").is_err());
        assert!(analyze_font_capabilities(b"wOF2\x00\x01\x00\x00").is_err());
    }

    #[test]
    fn requires_license_confirmation() {
        let opts = NikudTransferOptions::default();
        assert!(plan_nikud_transfer(&[], &[], &opts).is_err());
    }
}
