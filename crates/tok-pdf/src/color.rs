//! Color handling for Pre-press PDF/X generation.
//!
//! Enforces DeviceCMYK color space and Spot Color separation.

use tok_core::styles::Color;

/// Clamps a colour component to [0, 1]; NaN becomes 0 (`f32::clamp` keeps NaN).
fn unit(v: f32) -> f32 {
    if v.is_nan() {
        0.0
    } else {
        v.clamp(0.0, 1.0)
    }
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct CmykColor {
    pub c: f32, // 0.0 .. 1.0
    pub m: f32,
    pub y: f32,
    pub k: f32,
}

impl CmykColor {
    pub const BLACK: Self = Self {
        c: 0.0,
        m: 0.0,
        y: 0.0,
        k: 1.0,
    };
    pub const WHITE: Self = Self {
        c: 0.0,
        m: 0.0,
        y: 0.0,
        k: 0.0,
    };

    pub fn new(c: f32, m: f32, y: f32, k: f32) -> Self {
        Self {
            c: unit(c),
            m: unit(m),
            y: unit(y),
            k: unit(k),
        }
    }

    /// Converts a generic Color into pure DeviceCMYK.
    pub fn from_core_color(color: &Color) -> Self {
        match color {
            Color::DeviceCmyk { c, m, y, k } => Self::new(*c, *m, *y, *k),
            Color::Rgb { r, g, b } => {
                // Convert sRGB to CMYK; neutral grays (R = G = B) map to K-only ink
                // so gray frames and ornaments print cleanly without CMY registration drift.
                let (r, g, b) = (unit(*r), unit(*g), unit(*b));
                if (r - g).abs() < 1e-4 && (g - b).abs() < 1e-4 {
                    return Self::new(0.0, 0.0, 0.0, 1.0 - r);
                }
                let k = 1.0 - r.max(g).max(b);
                if (1.0 - k).abs() < 1e-5 {
                    Self::BLACK
                } else {
                    let c = (1.0 - r - k) / (1.0 - k);
                    let m = (1.0 - g - k) / (1.0 - k);
                    let y = (1.0 - b - k) / (1.0 - k);
                    Self::new(c, m, y, k)
                }
            }
            Color::Spot {
                tint,
                fallback_cmyk,
                ..
            } => {
                let tint = unit(*tint);
                Self::new(
                    fallback_cmyk.0 * tint,
                    fallback_cmyk.1 * tint,
                    fallback_cmyk.2 * tint,
                    fallback_cmyk.3 * tint,
                )
            }
        }
    }

    /// PDF operator for setting non-stroking (fill) color in DeviceCMYK.
    pub fn to_pdf_fill_op(&self) -> String {
        format!(
            "{:.3} {:.3} {:.3} {:.3} k\n",
            self.c, self.m, self.y, self.k
        )
    }

    /// PDF operator for setting stroking color in DeviceCMYK.
    pub fn to_pdf_stroke_op(&self) -> String {
        format!(
            "{:.3} {:.3} {:.3} {:.3} K\n",
            self.c, self.m, self.y, self.k
        )
    }

    /// Total Area Coverage (TAC / Total Ink Limit) in percent (`0.0 ..= 400.0`).
    pub fn total_ink_percent(&self) -> f32 {
        (self.c + self.m + self.y + self.k) * 100.0
    }
}

/// Industry-standard commercial printing ICC CMYK Output Profiles for PDF/X.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, serde::Serialize, serde::Deserialize)]
pub enum IccProfileId {
    /// Coated FOGRA39 (ISO 12647-2:2004) - standard European & Israeli offset coated press.
    #[default]
    Fogra39,
    /// PSO Coated v3 (FOGRA51) - modern optical brightener offset coated standard.
    Fogra51,
    /// ISO Coated v2 300% (ECI) - strict 300% total ink limit coated press.
    IsoCoatedV2,
    /// Coated GRACoL 2013 (CGATS TR 016) - North American commercial sheetfed offset.
    Gracol2013,
    /// US Web Coated (SWOP) v2 - North American web offset publication standard.
    Swop2006,
}

impl IccProfileId {
    /// Parses a CLI or UI identifier string into an `IccProfileId`.
    pub fn from_id_str(s: &str) -> Self {
        match s.trim().to_lowercase().as_str() {
            "fogra51" | "pso_coated_v3" | "psocoatedv3" => Self::Fogra51,
            "iso-coated-v2" | "isocoatedv2" | "iso_coated_v2" => Self::IsoCoatedV2,
            "gracol" | "gracol2013" | "gracol_2013" => Self::Gracol2013,
            "swop" | "swop2006" | "us_web_coated_swop" => Self::Swop2006,
            _ => Self::Fogra39,
        }
    }

    /// Identifier of the registered press condition this profile approximates.
    ///
    /// Informational (CLI output, UI): the PDF itself declares a custom output condition,
    /// because the embedded profile is a generic approximation and not that characterisation.
    pub fn output_condition_identifier(&self) -> &'static str {
        match self {
            Self::Fogra39 => "FOGRA39",
            Self::Fogra51 => "FOGRA51",
            Self::IsoCoatedV2 => "FOGRA39L",
            Self::Gracol2013 => "CGATS TR 016",
            Self::Swop2006 => "CGATS TR 001",
        }
    }

    /// Human-readable description for PDF/X `Info` and ICC `desc` tag.
    pub fn info(&self) -> &'static str {
        match self {
            Self::Fogra39 => "Coated FOGRA39 (ISO 12647-2:2004)",
            Self::Fogra51 => "PSO Coated v3 (FOGRA51 / ISO 12647-2:2013)",
            Self::IsoCoatedV2 => "ISO Coated v2 300% (ECI)",
            Self::Gracol2013 => "Coated GRACoL 2013 (ISO 12647-2)",
            Self::Swop2006 => "US Web Coated (SWOP) v2",
        }
    }

    /// Registry that lists the condition named by `output_condition_identifier`.
    /// Not written to the PDF, which declares a custom (unregistered) output condition.
    pub fn registry_name(&self) -> &'static str {
        "http://www.color.org"
    }

    /// Maximum permitted Total Area Coverage (TAC / Total Ink Limit) in percent.
    /// Enforces `<= 300%` to prevent ink smudging and set-off on high-speed offset presses.
    pub fn max_tac_percent(&self) -> f32 {
        match self {
            Self::Fogra39 => 300.0,
            Self::Fogra51 => 300.0,
            Self::IsoCoatedV2 => 300.0,
            Self::Gracol2013 => 300.0,
            Self::Swop2006 => 280.0,
        }
    }

    /// Gray Component Replacement (GCR) strength factor `[0.0 ..= 1.0]`.
    pub fn gcr_strength(&self) -> f32 {
        match self {
            Self::Fogra39 => 0.82,
            Self::Fogra51 => 0.85,
            Self::IsoCoatedV2 => 0.88,
            Self::Gracol2013 => 0.84,
            Self::Swop2006 => 0.90,
        }
    }
}

/// Pre-press Color Management Engine implementing GCR/UCR separation, Total Ink Limit
/// enforcement, pure `100% K` black preservation, and ISO 15076-1 ICC profile generation.
pub struct ColorManagementEngine;

impl ColorManagementEngine {
    /// Converts sRGB `[0.0 ..= 1.0]` to profile-managed `CmykColor` using Gray Component
    /// Replacement (GCR) and Under Color Removal (UCR), enforcing the profile's Total Ink Limit.
    pub fn rgb_to_cmyk_managed(r: f32, g: f32, b: f32, profile: IccProfileId) -> CmykColor {
        let (r, g, b) = (unit(r), unit(g), unit(b));

        // Pure black preservation: R=0, G=0, B=0 -> pure 100% K (0, 0, 0, 1)
        if r <= 1e-4 && g <= 1e-4 && b <= 1e-4 {
            return CmykColor::BLACK;
        }
        // Pure white preservation
        if r >= 1.0 - 1e-4 && g >= 1.0 - 1e-4 && b >= 1.0 - 1e-4 {
            return CmykColor::WHITE;
        }

        let c0 = 1.0 - r;
        let m0 = 1.0 - g;
        let y0 = 1.0 - b;
        let k_raw = c0.min(m0).min(y0);

        // Apply profile GCR curve: start black generation strongly in mid-to-dark tones
        let gcr = profile.gcr_strength();
        let k = (k_raw * gcr).clamp(0.0, 1.0);
        let denom = (1.0 - k).max(1e-5);
        let c = ((c0 - k) / denom).clamp(0.0, 1.0);
        let m = ((m0 - k) / denom).clamp(0.0, 1.0);
        let y = ((y0 - k) / denom).clamp(0.0, 1.0);

        Self::enforce_tac_limit(CmykColor::new(c, m, y, k), profile.max_tac_percent())
    }

    /// Enforces Total Area Coverage (TAC) limit on any CMYK color via Under Color Removal (UCR),
    /// ensuring `C + M + Y + K <= max_tac_percent / 100.0`.
    pub fn enforce_tac_limit(color: CmykColor, max_tac_percent: f32) -> CmykColor {
        // Pure 100% K black is always preserved untouched
        if color.c <= 1e-4 && color.m <= 1e-4 && color.y <= 1e-4 && color.k >= 0.999 {
            return CmykColor::BLACK;
        }
        let max_sum = (max_tac_percent / 100.0).clamp(1.0, 4.0);
        let current_sum = color.c + color.m + color.y + color.k;
        if current_sum <= max_sum + 1e-5 {
            return color;
        }

        let cmy_sum = color.c + color.m + color.y;
        let allowed_cmy = (max_sum - color.k).max(0.0);
        if cmy_sum > 1e-5 {
            let scale = allowed_cmy / cmy_sum;
            CmykColor::new(color.c * scale, color.m * scale, color.y * scale, color.k)
        } else {
            CmykColor::new(0.0, 0.0, 0.0, color.k.min(max_sum))
        }
    }

    /// Converts a `tok_core::styles::Color` into a profile-managed `CmykColor`.
    pub fn convert_color(color: &Color, profile: IccProfileId) -> CmykColor {
        match color {
            Color::DeviceCmyk { c, m, y, k } => {
                Self::enforce_tac_limit(CmykColor::new(*c, *m, *y, *k), profile.max_tac_percent())
            }
            Color::Rgb { r, g, b } => Self::rgb_to_cmyk_managed(*r, *g, *b, profile),
            Color::Spot {
                tint,
                fallback_cmyk,
                ..
            } => {
                let t = unit(*tint);
                Self::enforce_tac_limit(
                    CmykColor::new(
                        fallback_cmyk.0 * t,
                        fallback_cmyk.1 * t,
                        fallback_cmyk.2 * t,
                        fallback_cmyk.3 * t,
                    ),
                    profile.max_tac_percent(),
                )
            }
        }
    }

    /// Converts sRGB `[0.0 ..= 1.0]` to `CmykColor` using a parsed [`crate::icc::IccProfile`]
    /// and [`crate::icc::RenderingIntent`].
    pub fn rgb_to_cmyk_with_profile(
        r: f32,
        g: f32,
        b: f32,
        target: &crate::icc::IccProfile,
        intent: crate::icc::RenderingIntent,
        max_tac_percent: Option<f32>,
    ) -> CmykColor {
        let mut xform = crate::cmm::IccColorTransform::srgb_to_target(target.clone(), intent);
        if let Some(tac) = max_tac_percent {
            xform = xform.with_max_tac(tac);
        }
        xform.rgb_to_cmyk(r, g, b)
    }

    /// Converts a `tok_core::styles::Color` using a parsed [`crate::icc::IccProfile`]
    /// and [`crate::icc::RenderingIntent`].
    pub fn convert_color_with_profile(
        color: &Color,
        target: &crate::icc::IccProfile,
        intent: crate::icc::RenderingIntent,
        max_tac_percent: Option<f32>,
    ) -> CmykColor {
        let mut xform = crate::cmm::IccColorTransform::srgb_to_target(target.clone(), intent);
        if let Some(tac) = max_tac_percent {
            xform = xform.with_max_tac(tac);
        }
        xform.convert_color(color)
    }

    /// Generates a binary ICC v2.4 `prtr` `CMYK -> Lab` Output Profile for embedding in the
    /// PDF/X `DestOutputProfile` stream (`N = 4`).
    ///
    /// Each [`IccProfileId`] embeds its own distinct `A2B0..2`, `B2A0..2`, `gamt`, `wtpt`,
    /// and `desc` tags generated from published ISO 12647-2 / CGATS TR 001 / TR 016 press
    /// parameters (see `assets/icc/gen_icc_luts.py`). These are deterministic analytical
    /// characterization LUTs, not licensed third-party measured `.icc` files.
    pub fn generate_icc_profile_bytes(profile: IccProfileId) -> Vec<u8> {
        const FOGRA39_A2B: &[u8] = include_bytes!("../assets/icc/fogra39_a2b.bin");
        const FOGRA39_B2A: &[u8] = include_bytes!("../assets/icc/fogra39_b2a.bin");
        const FOGRA39_GAMT: &[u8] = include_bytes!("../assets/icc/fogra39_gamt.bin");

        const FOGRA51_A2B: &[u8] = include_bytes!("../assets/icc/fogra51_a2b.bin");
        const FOGRA51_B2A: &[u8] = include_bytes!("../assets/icc/fogra51_b2a.bin");
        const FOGRA51_GAMT: &[u8] = include_bytes!("../assets/icc/fogra51_gamt.bin");

        const ISO_V2_A2B: &[u8] = include_bytes!("../assets/icc/iso_coated_v2_a2b.bin");
        const ISO_V2_B2A: &[u8] = include_bytes!("../assets/icc/iso_coated_v2_b2a.bin");
        const ISO_V2_GAMT: &[u8] = include_bytes!("../assets/icc/iso_coated_v2_gamt.bin");

        const GRACOL_A2B: &[u8] = include_bytes!("../assets/icc/gracol2013_a2b.bin");
        const GRACOL_B2A: &[u8] = include_bytes!("../assets/icc/gracol2013_b2a.bin");
        const GRACOL_GAMT: &[u8] = include_bytes!("../assets/icc/gracol2013_gamt.bin");

        const SWOP_A2B: &[u8] = include_bytes!("../assets/icc/swop2006_a2b.bin");
        const SWOP_B2A: &[u8] = include_bytes!("../assets/icc/swop2006_b2a.bin");
        const SWOP_GAMT: &[u8] = include_bytes!("../assets/icc/swop2006_gamt.bin");

        let (a2b_lut, b2a_lut, gamt_lut, media_wtpt): (&[u8], &[u8], &[u8], [u32; 3]) =
            match profile {
                IccProfileId::Fogra39 => (
                    FOGRA39_A2B,
                    FOGRA39_B2A,
                    FOGRA39_GAMT,
                    [0x0000_EEB8, 0x0000_F72A, 0x0000_CB9C], // ~D50 coated paper
                ),
                IccProfileId::Fogra51 => (
                    FOGRA51_A2B,
                    FOGRA51_B2A,
                    FOGRA51_GAMT,
                    [0x0000_F24B, 0x0000_FA9E, 0x0000_D8AE], // OBA-brightened PSO Coated v3
                ),
                IccProfileId::IsoCoatedV2 => (
                    ISO_V2_A2B,
                    ISO_V2_B2A,
                    ISO_V2_GAMT,
                    [0x0000_EDE0, 0x0000_F61F, 0x0000_CA25], // ISO Coated v2 300%
                ),
                IccProfileId::Gracol2013 => (
                    GRACOL_A2B,
                    GRACOL_B2A,
                    GRACOL_GAMT,
                    [0x0000_F0EC, 0x0000_F95D, 0x0000_D456], // GRACoL 2013 CRPC6
                ),
                IccProfileId::Swop2006 => (
                    SWOP_A2B,
                    SWOP_B2A,
                    SWOP_GAMT,
                    [0x0000_E792, 0x0000_EF2D, 0x0000_BB7A], // SWOP v2 warmer web stock
                ),
            };

        let desc_str = format!("TypesetOK analytical model for {}", profile.info());
        let cprt_str = "Copyright TypesetOK Pre-Press Color Engine (ISO 15076-1)";

        // Build `desc` tag (type 'desc', textDescriptionType)
        let mut desc_tag = Vec::new();
        desc_tag.extend_from_slice(b"desc");
        desc_tag.extend_from_slice(&[0u8; 4]);
        let ascii_len = (desc_str.len() + 1) as u32;
        desc_tag.extend_from_slice(&ascii_len.to_be_bytes());
        desc_tag.extend_from_slice(desc_str.as_bytes());
        desc_tag.push(0);
        // Unicode language code + count (4 + 4), ScriptCode code + count + 67-byte buffer
        // (2 + 1 + 67): 78 bytes, as the ICC v2 specification requires.
        desc_tag.extend_from_slice(&[0u8; 78]);

        // Build `cprt` tag (type 'text')
        let mut cprt_tag = Vec::new();
        cprt_tag.extend_from_slice(b"text");
        cprt_tag.extend_from_slice(&[0u8; 4]);
        cprt_tag.extend_from_slice(cprt_str.as_bytes());
        cprt_tag.push(0);

        // Build `wtpt` tag (type 'XYZ ', profile-specific media white point in s15Fixed16)
        let mut wtpt_tag = Vec::with_capacity(20);
        wtpt_tag.extend_from_slice(b"XYZ ");
        wtpt_tag.extend_from_slice(&[0u8; 4]);
        wtpt_tag.extend_from_slice(&media_wtpt[0].to_be_bytes());
        wtpt_tag.extend_from_slice(&media_wtpt[1].to_be_bytes());
        wtpt_tag.extend_from_slice(&media_wtpt[2].to_be_bytes());

        // Distinct data blocks, stored in this order. Every block starts on a 4-byte boundary.
        let blocks: [&[u8]; 6] = [&desc_tag, &cprt_tag, &wtpt_tag, a2b_lut, b2a_lut, gamt_lut];
        // Tag table: signature and the block it points at. The three rendering intents of each
        // transform share one block.
        let tags: [(&[u8; 4], usize); 10] = [
            (b"desc", 0),
            (b"cprt", 1),
            (b"wtpt", 2),
            (b"A2B0", 3),
            (b"A2B1", 3),
            (b"A2B2", 3),
            (b"B2A0", 4),
            (b"B2A1", 4),
            (b"B2A2", 4),
            (b"gamt", 5),
        ];

        let header_size = 128u32;
        let tag_count = tags.len() as u32;
        let tag_table_size = 4 + tag_count * 12;
        let mut offsets = [0u32; 6];
        let mut cursor = header_size + tag_table_size;
        for (offset, block) in offsets.iter_mut().zip(blocks.iter()) {
            *offset = cursor;
            cursor += (block.len() as u32 + 3) & !3;
        }
        let total_size = cursor;

        let mut icc = Vec::with_capacity(total_size as usize);

        // 128-byte ICC v2.4 Header
        icc.extend_from_slice(&total_size.to_be_bytes()); // 0..4: Profile size
        icc.extend_from_slice(b"TOKC"); // 4..8: Preferred CMM type (built-in approximation)
        icc.extend_from_slice(&0x0240_0000u32.to_be_bytes()); // 8..12: Version 2.4.0
        icc.extend_from_slice(b"prtr"); // 12..16: Device class = Output ('prtr')
        icc.extend_from_slice(b"CMYK"); // 16..20: Data color space = CMYK
        icc.extend_from_slice(b"Lab "); // 20..24: PCS = Lab
                                        // 24..36: Date/time (2026-01-01 00:00:00)
        icc.extend_from_slice(&2026u16.to_be_bytes());
        icc.extend_from_slice(&1u16.to_be_bytes());
        icc.extend_from_slice(&1u16.to_be_bytes());
        icc.extend_from_slice(&[0u8; 6]);
        icc.extend_from_slice(b"acsp"); // 36..40: Profile file signature ('acsp')
        icc.extend_from_slice(b"APPL"); // 40..44: Primary platform
        icc.extend_from_slice(&0u32.to_be_bytes()); // 44..48: Profile flags
        icc.extend_from_slice(b"NONE"); // 48..52: Device manufacturer
        icc.extend_from_slice(&0u32.to_be_bytes()); // 52..56: Device model
        icc.extend_from_slice(&[0u8; 8]); // 56..64: Device attributes
        icc.extend_from_slice(&1u32.to_be_bytes()); // 64..68: Rendering intent = Media-Relative Colorimetric
                                                    // 68..80: PCS Illuminant D50
        icc.extend_from_slice(&0x0000_F6D6u32.to_be_bytes());
        icc.extend_from_slice(&0x0001_0000u32.to_be_bytes());
        icc.extend_from_slice(&0x0000_D32Du32.to_be_bytes());
        icc.extend_from_slice(b"TOK "); // 80..84: Profile creator
        icc.extend_from_slice(&[0u8; 44]); // 84..128: Profile ID + reserved

        // Tag Table
        icc.extend_from_slice(&tag_count.to_be_bytes());
        for &(signature, block_index) in &tags {
            icc.extend_from_slice(signature);
            icc.extend_from_slice(&offsets[block_index].to_be_bytes());
            icc.extend_from_slice(&(blocks[block_index].len() as u32).to_be_bytes());
        }

        // Tag Data
        for block in blocks {
            icc.extend_from_slice(block);
            let padding = (4 - block.len() % 4) % 4;
            icc.extend_from_slice(&[0u8; 3][..padding]);
        }

        icc
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Regression: `f32::clamp` keeps NaN, which ended up as "NaN" in the
    /// content stream.
    #[test]
    fn nan_components_become_zero() {
        let c = CmykColor::new(f32::NAN, 2.0, -1.0, 0.5);
        assert_eq!((c.c, c.m, c.y, c.k), (0.0, 1.0, 0.0, 0.5));
        let spot = CmykColor::from_core_color(&Color::Spot {
            name: "PANTONE".to_string(),
            tint: f32::NAN,
            fallback_cmyk: (1.0, 1.0, 1.0, 1.0),
        });
        assert_eq!(spot, CmykColor::WHITE);
        let rgb = CmykColor::from_core_color(&Color::Rgb {
            r: f32::NAN,
            g: 0.0,
            b: 0.0,
        });
        assert_eq!(rgb, CmykColor::BLACK);
        assert!(!c.to_pdf_fill_op().contains("NaN"));
    }

    #[test]
    fn rgb_primaries_convert() {
        let red = CmykColor::from_core_color(&Color::Rgb {
            r: 1.0,
            g: 0.0,
            b: 0.0,
        });
        assert_eq!(red, CmykColor::new(0.0, 1.0, 1.0, 0.0));
        assert_eq!(
            CmykColor::from_core_color(&Color::Rgb {
                r: 1.0,
                g: 1.0,
                b: 1.0
            }),
            CmykColor::WHITE
        );
    }

    #[test]
    fn each_icc_standard_embeds_distinct_luts_and_white_points() {
        let profiles = [
            IccProfileId::Fogra39,
            IccProfileId::Fogra51,
            IccProfileId::IsoCoatedV2,
            IccProfileId::Gracol2013,
            IccProfileId::Swop2006,
        ];
        let tag_slice = |icc: &[u8], sig: &[u8; 4]| -> Vec<u8> {
            let be32 = |at: usize| u32::from_be_bytes(icc[at..at + 4].try_into().unwrap()) as usize;
            let count = be32(128);
            for i in 0..count {
                let e = 132 + i * 12;
                if &icc[e..e + 4] == sig {
                    let off = be32(e + 4);
                    let len = be32(e + 8);
                    return icc[off..off + len].to_vec();
                }
            }
            panic!("missing ICC tag {sig:?}");
        };
        let bytes: Vec<Vec<u8>> = profiles
            .iter()
            .map(|&p| ColorManagementEngine::generate_icc_profile_bytes(p))
            .collect();
        for i in 0..bytes.len() {
            for j in (i + 1)..bytes.len() {
                assert_ne!(
                    tag_slice(&bytes[i], b"A2B0"),
                    tag_slice(&bytes[j], b"A2B0"),
                    "{:?} and {:?} must have distinct A2B0 LUTs",
                    profiles[i],
                    profiles[j]
                );
                assert_ne!(
                    tag_slice(&bytes[i], b"B2A0"),
                    tag_slice(&bytes[j], b"B2A0"),
                    "{:?} and {:?} must have distinct B2A0 LUTs",
                    profiles[i],
                    profiles[j]
                );
                assert_ne!(
                    tag_slice(&bytes[i], b"wtpt"),
                    tag_slice(&bytes[j], b"wtpt"),
                    "{:?} and {:?} must have distinct media white points",
                    profiles[i],
                    profiles[j]
                );
            }
        }
    }

    /// Regression: the Lab -> CMYK table used to put 100% cyan and 64% magenta under pure black
    /// (about 364% total ink) and tinted every dark neutral with coloured inks.
    #[test]
    fn icc_b2a_table_keeps_neutrals_on_black_and_within_ink_limit() {
        let icc = ColorManagementEngine::generate_icc_profile_bytes(IccProfileId::Fogra39);
        let be32 = |at: usize| u32::from_be_bytes(icc[at..at + 4].try_into().unwrap());
        let tag_count = be32(128) as usize;
        let b2a_offset = (0..tag_count)
            .map(|i| 132 + i * 12)
            .find(|&entry| icc[entry..entry + 4] == *b"B2A0")
            .map(|entry| be32(entry + 4) as usize)
            .expect("B2A0 tag");
        assert_eq!(&icc[b2a_offset..b2a_offset + 4], b"mft2");
        assert_eq!(icc[b2a_offset + 8], 3, "B2A0 has 3 input channels (Lab)");
        assert_eq!(icc[b2a_offset + 9], 4, "B2A0 has 4 output channels (CMYK)");
        let grid = icc[b2a_offset + 10] as usize;
        // 52-byte header, then three input tables of two 16-bit entries, then the grid.
        let clut = b2a_offset + 52 + 3 * 2 * 2;
        let node = |l: usize, a: usize, b: usize| -> [f32; 4] {
            let at = clut + ((l * grid + a) * grid + b) * 4 * 2;
            let mut ink = [0.0f32; 4];
            for (i, value) in ink.iter_mut().enumerate() {
                let hi = icc[at + i * 2];
                let lo = icc[at + i * 2 + 1];
                *value = f32::from(u16::from_be_bytes([hi, lo])) / 65535.0;
            }
            ink
        };
        let neutral = grid / 2;
        for l in 0..grid {
            let [c, m, y, _] = node(l, neutral, neutral);
            assert!(
                c < 0.01 && m < 0.01 && y < 0.01,
                "neutral node {l} must use the black channel only, got c={c} m={m} y={y}"
            );
            for a in 0..grid {
                for b in 0..grid {
                    let total: f32 = node(l, a, b).iter().sum();
                    assert!(total <= 3.0 + 1e-3, "node ({l},{a},{b}) has {total} ink");
                }
            }
        }
        assert_eq!(node(0, neutral, neutral)[3], 1.0, "L=0 is pure 100% K");
    }

    #[test]
    fn color_management_engine_enforces_tac_and_preserves_pure_black() {
        // Pure RGB black -> pure 100% K (0, 0, 0, 1)
        let k_from_rgb =
            ColorManagementEngine::rgb_to_cmyk_managed(0.0, 0.0, 0.0, IccProfileId::Fogra39);
        assert_eq!(k_from_rgb, CmykColor::BLACK);
        assert!((k_from_rgb.total_ink_percent() - 100.0).abs() < 1e-3);

        // Dark RGB shadow (0.05, 0.04, 0.06) must obey FOGRA39 TAC <= 300% via GCR/UCR
        let dark =
            ColorManagementEngine::rgb_to_cmyk_managed(0.05, 0.04, 0.06, IccProfileId::Fogra39);
        assert!(
            dark.total_ink_percent() <= 300.0 + 1e-2,
            "FOGRA39 TAC must not exceed 300%, got {}",
            dark.total_ink_percent()
        );
        assert!(
            dark.k > 0.70,
            "GCR must generate strong black channel, got {}",
            dark.k
        );

        // Over-inked CMYK (1.0, 1.0, 1.0, 0.9 = 390%) must be clamped to <= 300%
        let clamped =
            ColorManagementEngine::enforce_tac_limit(CmykColor::new(1.0, 1.0, 1.0, 0.9), 300.0);
        assert!(clamped.total_ink_percent() <= 300.0 + 1e-2);

        // Valid ISO 15076-1 ICC profile header & tags
        let icc_bytes = ColorManagementEngine::generate_icc_profile_bytes(IccProfileId::Fogra51);
        assert!(icc_bytes.len() > 128);
        assert_eq!(&icc_bytes[12..16], b"prtr");
        assert_eq!(&icc_bytes[16..20], b"CMYK");
        assert_eq!(&icc_bytes[36..40], b"acsp");

        // The profile must be structurally consistent and carry both colour transforms.
        let be32 = |at: usize| u32::from_be_bytes(icc_bytes[at..at + 4].try_into().unwrap());
        assert_eq!(be32(0) as usize, icc_bytes.len(), "profile size field");
        let tag_count = be32(128) as usize;
        assert_eq!(tag_count, 10);
        let mut signatures = Vec::new();
        for i in 0..tag_count {
            let entry = 132 + i * 12;
            let (offset, size) = (be32(entry + 4) as usize, be32(entry + 8) as usize);
            assert_eq!(offset % 4, 0, "tag data must be 4-byte aligned");
            assert!(
                offset + size <= icc_bytes.len(),
                "tag data inside the profile"
            );
            signatures.push(icc_bytes[entry..entry + 4].to_vec());
            if icc_bytes[entry..entry + 4] == *b"A2B0" {
                assert_eq!(&icc_bytes[offset..offset + 4], b"mft2");
                assert_eq!(icc_bytes[offset + 8], 4, "A2B0 has 4 input channels (CMYK)");
                assert_eq!(icc_bytes[offset + 9], 3, "A2B0 has 3 output channels (Lab)");
            }
        }
        assert!(signatures.iter().any(|s| s == b"A2B0"));
        assert!(signatures.iter().any(|s| s == b"B2A0"));
        assert!(signatures.iter().any(|s| s == b"gamt"));
    }

    #[test]
    fn icc_profiles_validate_a2b_and_b2a_lut16_transforms_across_all_profiles() {
        fn parse_mft2(icc: &[u8], tag: &[u8; 4]) -> (usize, usize, usize, Vec<u16>) {
            let be32 = |at: usize| u32::from_be_bytes(icc[at..at + 4].try_into().unwrap());
            let tag_count = be32(128) as usize;
            let offset = (0..tag_count)
                .map(|i| 132 + i * 12)
                .find(|&entry| icc[entry..entry + 4] == *tag)
                .map(|entry| be32(entry + 4) as usize)
                .expect("tag must exist");
            assert_eq!(&icc[offset..offset + 4], b"mft2");
            let in_ch = icc[offset + 8] as usize;
            let out_ch = icc[offset + 9] as usize;
            let grid = icc[offset + 10] as usize;
            let in_entries = u16::from_be_bytes([icc[offset + 48], icc[offset + 49]]) as usize;
            let clut_offset = offset + 52 + in_ch * in_entries * 2;
            let total_nodes = grid.pow(in_ch as u32) * out_ch;
            let mut clut = Vec::with_capacity(total_nodes);
            for i in 0..total_nodes {
                let at = clut_offset + i * 2;
                clut.push(u16::from_be_bytes([icc[at], icc[at + 1]]));
            }
            (in_ch, out_ch, grid, clut)
        }

        fn interp_3d(grid: usize, out_ch: usize, clut: &[u16], x: [f32; 3]) -> Vec<f32> {
            let n = (grid - 1) as f32;
            let fx = x.map(|v| (v.clamp(0.0, 1.0) * n).min(n - 1e-6));
            let i0 = fx.map(|v| v.floor() as usize);
            let i1 = i0.map(|i| (i + 1).min(grid - 1));
            let d = [
                fx[0] - i0[0] as f32,
                fx[1] - i0[1] as f32,
                fx[2] - i0[2] as f32,
            ];
            let mut out = vec![0.0_f32; out_ch];
            for mask in 0..8 {
                let b0 = if (mask & 1) == 0 { i0[0] } else { i1[0] };
                let b1 = if (mask & 2) == 0 { i0[1] } else { i1[1] };
                let b2 = if (mask & 4) == 0 { i0[2] } else { i1[2] };
                let w = (if (mask & 1) == 0 { 1.0 - d[0] } else { d[0] })
                    * (if (mask & 2) == 0 { 1.0 - d[1] } else { d[1] })
                    * (if (mask & 4) == 0 { 1.0 - d[2] } else { d[2] });
                let base = ((b0 * grid + b1) * grid + b2) * out_ch;
                for c in 0..out_ch {
                    out[c] += w * (f32::from(clut[base + c]) / 65535.0);
                }
            }
            out
        }

        fn interp_4d(grid: usize, out_ch: usize, clut: &[u16], x: [f32; 4]) -> Vec<f32> {
            let n = (grid - 1) as f32;
            let fx = x.map(|v| (v.clamp(0.0, 1.0) * n).min(n - 1e-6));
            let i0 = fx.map(|v| v.floor() as usize);
            let i1 = i0.map(|i| (i + 1).min(grid - 1));
            let d = [
                fx[0] - i0[0] as f32,
                fx[1] - i0[1] as f32,
                fx[2] - i0[2] as f32,
                fx[3] - i0[3] as f32,
            ];
            let mut out = vec![0.0_f32; out_ch];
            for mask in 0..16 {
                let b0 = if (mask & 1) == 0 { i0[0] } else { i1[0] };
                let b1 = if (mask & 2) == 0 { i0[1] } else { i1[1] };
                let b2 = if (mask & 4) == 0 { i0[2] } else { i1[2] };
                let b3 = if (mask & 8) == 0 { i0[3] } else { i1[3] };
                let w = (if (mask & 1) == 0 { 1.0 - d[0] } else { d[0] })
                    * (if (mask & 2) == 0 { 1.0 - d[1] } else { d[1] })
                    * (if (mask & 4) == 0 { 1.0 - d[2] } else { d[2] })
                    * (if (mask & 8) == 0 { 1.0 - d[3] } else { d[3] });
                let base = (((b0 * grid + b1) * grid + b2) * grid + b3) * out_ch;
                for c in 0..out_ch {
                    out[c] += w * (f32::from(clut[base + c]) / 65535.0);
                }
            }
            out
        }

        fn srgb_to_pcs_lab_norm(r: f32, g: f32, b: f32) -> [f32; 3] {
            let lin = |v: f32| {
                if v <= 0.04045 {
                    v / 12.92
                } else {
                    ((v + 0.055) / 1.055).powf(2.4)
                }
            };
            let (rl, gl, bl) = (lin(r), lin(g), lin(b));
            let x = 0.4360747 * rl + 0.3850649 * gl + 0.1430804 * bl;
            let y = 0.2225045 * rl + 0.7168786 * gl + 0.0606169 * bl;
            let z = 0.0139322 * rl + 0.0971045 * gl + 0.7141733 * bl;
            let f = |t: f32| {
                if t > 216.0 / 24389.0 {
                    t.cbrt()
                } else {
                    (24389.0 / 27.0 * t + 16.0) / 116.0
                }
            };
            let fx = f(x / 0.9642);
            let fy = f(y / 1.0);
            let fz = f(z / 0.8249);
            let l = 116.0 * fy - 16.0;
            let a = 500.0 * (fx - fy);
            let bb = 200.0 * (fy - fz);
            [
                ((l * 65280.0 / 100.0) / 65535.0).clamp(0.0, 1.0),
                (((a + 128.0) * 256.0) / 65535.0).clamp(0.0, 1.0),
                (((bb + 128.0) * 256.0) / 65535.0).clamp(0.0, 1.0),
            ]
        }

        for profile in [
            IccProfileId::Fogra39,
            IccProfileId::Fogra51,
            IccProfileId::IsoCoatedV2,
            IccProfileId::Gracol2013,
            IccProfileId::Swop2006,
        ] {
            let icc = ColorManagementEngine::generate_icc_profile_bytes(profile);
            let (a2b_in, a2b_out, a2b_grid, a2b_clut) = parse_mft2(&icc, b"A2B0");
            assert_eq!((a2b_in, a2b_out, a2b_grid), (4, 3, 9));
            let (b2a_in, b2a_out, b2a_grid, b2a_clut) = parse_mft2(&icc, b"B2A0");
            assert_eq!((b2a_in, b2a_out, b2a_grid), (3, 4, 9));
            let (gamt_in, gamt_out, gamt_grid, _gamt_clut) = parse_mft2(&icc, b"gamt");
            assert_eq!((gamt_in, gamt_out, gamt_grid), (3, 1, 17));

            // 1. Pure black sRGB(0,0,0) -> B2A0 -> (0,0,0,1)
            let black_cmyk = interp_3d(b2a_grid, 4, &b2a_clut, srgb_to_pcs_lab_norm(0.0, 0.0, 0.0));
            assert!(
                black_cmyk[0] < 0.01
                    && black_cmyk[1] < 0.01
                    && black_cmyk[2] < 0.01
                    && black_cmyk[3] > 0.99,
                "{:?}: pure black B2A0 got {:?}",
                profile,
                black_cmyk
            );

            // 2. Pure white sRGB(1,1,1) -> B2A0 -> (0,0,0,0)
            let white_cmyk = interp_3d(b2a_grid, 4, &b2a_clut, srgb_to_pcs_lab_norm(1.0, 1.0, 1.0));
            assert!(
                white_cmyk.iter().all(|&v| v < 0.02),
                "{:?}: pure white B2A0 got {:?}",
                profile,
                white_cmyk
            );

            // 3. Round-trip neutral gray and primary CMYK -> A2B0 -> B2A0
            let sample_cmyk = [0.25_f32, 0.50, 0.0, 0.125];
            let pcs_lab = interp_4d(a2b_grid, 3, &a2b_clut, sample_cmyk);
            let roundtrip = interp_3d(b2a_grid, 4, &b2a_clut, [pcs_lab[0], pcs_lab[1], pcs_lab[2]]);
            let tac: f32 = roundtrip.iter().sum();
            assert!(tac <= 3.0 + 1e-3, "roundtrip TAC exceeded 300%: {tac}");
            let lab_rt = interp_4d(
                a2b_grid,
                3,
                &a2b_clut,
                [roundtrip[0], roundtrip[1], roundtrip[2], roundtrip[3]],
            );
            let max_lab_err = pcs_lab
                .iter()
                .zip(&lab_rt)
                .map(|(a, b)| (a - b).abs())
                .fold(0.0_f32, f32::max);
            assert!(
                max_lab_err < 0.08,
                "{:?}: 9^3 B2A0 roundtrip Lab error {max_lab_err} exceeds threshold",
                profile
            );
        }
    }
}
