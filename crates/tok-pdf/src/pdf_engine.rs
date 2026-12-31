//! Native Pre-Press ISO PDF/X-1a and PDF/X-4 Generation Engine.
//!
//! Replaces browser print-to-PDF by emitting bit-perfect ISO 15930 PDF/X
//! directly from Rust with DeviceCMYK, OutputIntents, page boxes,
//! and TrueType/OpenType font subsetting (Type 0 / CIDFont Type 2).
//!
//! Every font referenced by the layout (`LineBox::fonts`) is subset and
//! embedded separately, so glyph ids are always drawn with the font that
//! produced them.

use crate::boxes::PrePressPageBoxes;
use crate::cmm::IccColorTransform;
use crate::color::{CmykColor, ColorManagementEngine, IccProfileId};
use crate::font_subsetter::{fnv1a, FontSubsetter, SubsetFontResult, FNV_OFFSET};
use crate::icc::{IccError, IccProfile, RenderingIntent};
use crate::image_xobject::{
    encode_image_xobject_data_with_transform, parse_asset_page_suffix, PreparedColorSpace,
};
use crate::ornament::{BuiltinOrnaments, SvgVectorCompiler};
use crate::tounicode::ToUnicodeCMap;
use pdf_writer::types::{
    AnnotationType, CidFontType, ColorSpaceOperand, FontFlags, OutputIntentSubtype, SystemInfo,
    TrappingStatus,
};
use pdf_writer::{Content, Date, Filter, Finish, Name, Pdf, Rect, Ref, Str, TextStr};
use std::collections::BTreeMap;
use std::sync::OnceLock;
use thiserror::Error;
use tok_core::styles::Color;
use tok_typeset::font::{
    FontManager, EMBEDDED_DAVID_LIBRE, EMBEDDED_FRANK_RUHL_LIBRE, EMBEDDED_NOTO_SERIF_HEBREW,
};
use tok_typeset::geometry::{GlyphBox, LineBox, PageLayoutBox, PhysicalRect};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum PdfXStandard {
    PdfX1a2001,
    PdfX4,
    /// Regular PDF 1.6 without any PDF/X conformance claim (screen / office use).
    Plain,
}

#[derive(Debug, Clone, PartialEq)]
pub struct PdfBookmark {
    pub title: String,
    pub page_index: usize,
    pub y_pt: f32,
    pub level: u8,
}

#[derive(Debug, Clone, PartialEq)]
pub struct PdfLinkAnnotation {
    pub source_page_index: usize,
    pub rect: [f32; 4],
    pub target_page_index: usize,
    pub target_y_pt: f32,
    /// Optional external URI (e.g. `https://...`); when set, emits `/S /URI` action instead of `/GoTo`.
    pub target_uri: Option<String>,
}

pub struct PdfExportOptions {
    pub standard: PdfXStandard,
    pub color_profile: IccProfileId,
    pub title: String,
    pub author: String,
    pub bleed_pt: f32, // default 3mm = 8.504 pt
    pub slug_pt: f32,  // default 10mm = 28.346 pt
    pub draw_crop_marks: bool,
    pub draw_registration_marks: bool,
    pub draw_page_numbers: bool,
    /// Font used for glyphs whose font the layout does not record (layouts
    /// built without font information, or text-only lines). Defaults to the
    /// embedded Noto Serif Hebrew.
    pub custom_font_data: Option<Vec<u8>>,
    /// ISO 8601 / RFC 3339 creation timestamp (e.g. from TokManifest).
    /// If None, a deterministic default is used for bit-for-bit reproducibility.
    pub creation_date: Option<String>,
    /// ISO 8601 / RFC 3339 modification timestamp (e.g. from TokManifest).
    /// If None, creation_date or a deterministic default is used.
    pub mod_date: Option<String>,
    /// Compress streams with FlateDecode (deflate/zlib) for smaller PDF output.
    pub compress_streams: bool,
    /// Raster image assets keyed by asset path (e.g. `images/photo.png` -> PNG/JPEG/TIFF bytes).
    pub image_assets: BTreeMap<String, Vec<u8>>,
    /// Custom ornament SVG documents keyed by asset path (e.g. `ornaments/sep.svg` -> SVG XML).
    pub ornament_assets: BTreeMap<String, String>,
    /// Optional 2-up booklet / signature imposition with creep compensation.
    pub imposition: Option<crate::imposition::ImpositionConfig>,
    /// ICC rendering intent used for RGB-to-CMYK color conversion.
    pub rendering_intent: RenderingIntent,
    /// Optional external `.icc` / `.icm` CMYK output profile bytes overriding `color_profile`.
    pub external_icc_profile: Option<Vec<u8>>,
    /// Explicit OutputConditionIdentifier override (falls back to `color_profile` registry ID).
    pub output_condition_identifier: Option<String>,
    /// Document outline bookmarks written to `/Outlines` in the PDF catalog.
    pub bookmarks: Vec<PdfBookmark>,
    /// Internal `/Link` annotations (e.g. TOC entries and cross-references).
    pub links: Vec<PdfLinkAnnotation>,
    /// Reorder output PDF for Fast Web View (ISO 32000-1 Annex F linearization).
    pub linearize: bool,
}

impl Default for PdfExportOptions {
    fn default() -> Self {
        Self {
            standard: PdfXStandard::PdfX1a2001,
            color_profile: IccProfileId::Fogra39,
            title: "מסמך מעומד".to_string(),
            author: "TypesetOK".to_string(),
            bleed_pt: 8.504,
            slug_pt: 28.346,
            draw_crop_marks: true,
            draw_registration_marks: false,
            draw_page_numbers: false,
            custom_font_data: None,
            creation_date: None,
            mod_date: None,
            compress_streams: true,
            image_assets: BTreeMap::new(),
            ornament_assets: BTreeMap::new(),
            imposition: None,
            rendering_intent: RenderingIntent::default(),
            external_icc_profile: None,
            output_condition_identifier: None,
            bookmarks: Vec::new(),
            links: Vec::new(),
            linearize: false,
        }
    }
}

#[derive(Debug, Error)]
pub enum PdfError {
    #[error("font '{0}' used by the layout is not registered")]
    MissingFont(String),

    #[error("font '{family}' could not be embedded: {reason}")]
    FontEmbedding { family: String, reason: String },

    #[error("invalid ICC profile: {0}")]
    InvalidIccProfile(#[from] IccError),
}

/// Number of addressable TrueType glyph ids.
const GLYPH_SPACE: usize = 1 << 16;
const NO_CID: u32 = u32::MAX;
const LEGACY_LABEL: &str = "custom font";

/// A font that will be embedded, with the glyphs the document uses.
struct FontSlot<'a> {
    label: &'a str,
    data: &'a [u8],
    face_index: u32,
    used: Vec<bool>,
    chars: Vec<Option<char>>,
    clusters: BTreeMap<u16, String>,
}

impl<'a> FontSlot<'a> {
    fn new(label: &'a str, data: &'a [u8], face_index: u32) -> Self {
        Self {
            label,
            data,
            face_index,
            used: vec![false; GLYPH_SPACE],
            chars: vec![None; GLYPH_SPACE],
            clusters: BTreeMap::new(),
        }
    }

    fn mark(&mut self, gid: u16, ch: Option<char>) {
        if gid == 0 {
            return;
        }
        let i = usize::from(gid);
        self.used[i] = true;
        if self.chars[i].is_none() {
            self.chars[i] = ch;
        }
    }

    fn mark_cluster(&mut self, gid: u16, seq: &str) {
        if gid == 0 || seq.is_empty() {
            return;
        }
        self.used[usize::from(gid)] = true;
        if self.chars[usize::from(gid)].is_none() {
            self.chars[usize::from(gid)] = seq.chars().next();
        }
        if seq.chars().count() > 1 {
            self.clusters.entry(gid).or_insert_with(|| seq.to_string());
        }
    }
}

/// Fonts in order of first use (deterministic resource names).
struct FontRegistry<'a> {
    fonts: &'a FontManager,
    legacy_data: &'a [u8],
    slots: Vec<FontSlot<'a>>,
    by_family: BTreeMap<&'a str, usize>,
    legacy: Option<usize>,
    folio_fallback: Option<usize>,
}

fn face_covers_all(data: &[u8], face_index: u32, text: &str) -> bool {
    let Ok(face) = ttf_parser::Face::parse(data, face_index) else {
        return false;
    };
    text.chars().all(|ch| face.glyph_index(ch).is_some())
}

impl<'a> FontRegistry<'a> {
    fn family(&mut self, name: &'a str) -> Result<usize, PdfError> {
        if let Some(&slot) = self.by_family.get(name) {
            return Ok(slot);
        }
        let (data, face_index) = self
            .fonts
            .font_exact(name)
            .map(|f| (f.raw_bytes.as_slice(), f.face_index))
            .ok_or_else(|| PdfError::MissingFont(name.to_string()))?;
        self.slots.push(FontSlot::new(name, data, face_index));
        self.by_family.insert(name, self.slots.len() - 1);
        Ok(self.slots.len() - 1)
    }

    fn legacy(&mut self) -> usize {
        *self.legacy.get_or_insert_with(|| {
            self.slots
                .push(FontSlot::new(LEGACY_LABEL, self.legacy_data, 0));
            self.slots.len() - 1
        })
    }

    fn folio_fallback(&mut self) -> usize {
        *self.folio_fallback.get_or_insert_with(|| {
            let (label, data, face_index) = self
                .fonts
                .font_exact("Frank Ruhl Libre")
                .map(|f| ("Frank Ruhl Libre", f.raw_bytes.as_slice(), f.face_index))
                .unwrap_or(("Frank Ruhl Libre", EMBEDDED_FRANK_RUHL_LIBRE, 0));
            self.slots.push(FontSlot::new(label, data, face_index));
            self.slots.len() - 1
        })
    }

    /// Selects a font slot capable of rendering the page number string.
    /// `EMBEDDED_NOTO_SERIF_HEBREW` lacks ASCII digits, Latin Roman numerals, `.`, and `:`,
    /// so non-Hebrew numbering styles must fall back to Frank Ruhl Libre or David Libre.
    fn pick_folio_slot(
        &mut self,
        legacy_face: &ttf_parser::Face<'_>,
        requested_family: Option<&'a str>,
        text: &str,
    ) -> usize {
        if let Some(fam) = requested_family.map(str::trim).filter(|s| !s.is_empty()) {
            if let Some(f) = self.fonts.font_exact(fam) {
                if face_covers_all(f.raw_bytes.as_slice(), f.face_index, text) {
                    if let Ok(slot) = self.family(fam) {
                        return slot;
                    }
                }
            }
        }
        if text.chars().all(|ch| legacy_face.glyph_index(ch).is_some()) {
            return self.legacy();
        }
        if face_covers_all(EMBEDDED_FRANK_RUHL_LIBRE, 0, text) {
            return self.folio_fallback();
        }
        if face_covers_all(EMBEDDED_DAVID_LIBRE, 0, text) {
            self.slots
                .push(FontSlot::new("David Libre", EMBEDDED_DAVID_LIBRE, 0));
            return self.slots.len() - 1;
        }
        self.folio_fallback()
    }
}

/// Embedded slot and glyph id of a laid-out glyph. `line_slots` maps the
/// line's font indices to slots; `legacy` provides the fallback slot.
fn glyph_target(
    line: &LineBox,
    g: &GlyphBox,
    line_slots: &[usize],
    mut legacy: impl FnMut() -> Option<usize>,
    legacy_face: &ttf_parser::Face<'_>,
) -> Option<(usize, u16)> {
    if line.fonts.is_empty() {
        // Layout without font information: ids belong to the legacy font.
        return Some((legacy()?, u16::try_from(g.glyph_id).ok()?));
    }
    match line_slots.get(usize::from(g.font_index)) {
        Some(&slot) => Some((slot, u16::try_from(g.glyph_id).ok()?)),
        // Unknown font (heuristic shaping): resolve by character.
        None => {
            let gid = legacy_face.glyph_index(g.character?)?.0;
            Some((legacy()?, gid))
        }
    }
}

/// The running header to draw on a page, if any.
fn visible_running_header(p: &PageLayoutBox) -> Option<&tok_typeset::geometry::RunningHeaderBox> {
    if p.is_blank {
        return None;
    }
    p.running_header.as_ref().filter(|rh| {
        !rh.suppressed
            && (!rh.text.trim().is_empty()
                || (!rh.folio_text.trim().is_empty()
                    && rh.folio_position != tok_core::header::HeaderFolioPosition::Omit))
    })
}

fn parse_hex_rgb(hex: &str) -> (f32, f32, f32) {
    let s = hex.trim().trim_start_matches('#');
    if s.len() == 6 {
        let r = u8::from_str_radix(&s[0..2], 16).unwrap_or(0) as f32 / 255.0;
        let g = u8::from_str_radix(&s[2..4], 16).unwrap_or(0) as f32 / 255.0;
        let b = u8::from_str_radix(&s[4..6], 16).unwrap_or(0) as f32 / 255.0;
        (r, g, b)
    } else if s.len() == 3 {
        let r = u8::from_str_radix(&s[0..1], 16).unwrap_or(0) as f32 / 15.0;
        let g = u8::from_str_radix(&s[1..2], 16).unwrap_or(0) as f32 / 15.0;
        let b = u8::from_str_radix(&s[2..3], 16).unwrap_or(0) as f32 / 15.0;
        (r, g, b)
    } else {
        (0.0, 0.0, 0.0)
    }
}

/// Shapes running header text using `rustybuzz` + UAX #9 BiDi so niqqud, taamim,
/// and mixed RTL/LTR runs render faithfully in the PDF.
fn shape_running_header(
    font_bytes: &[u8],
    text: &str,
    font_size_pt: f32,
) -> tok_typeset::shaper::ShapedRun {
    tok_typeset::shaper::TextShaper::shape_bidi_line_bytes(font_bytes, 0, text, font_size_pt)
}

struct EmbeddedFont {
    resource: String,
    subset: SubsetFontResult,
    /// Dense glyph id -> CID table (`NO_CID` for unused glyphs).
    cids: Vec<u32>,
}

impl EmbeddedFont {
    fn cid(&self, gid: u16) -> Option<u16> {
        match self.cids[usize::from(gid)] {
            NO_CID => None,
            cid => Some(cid as u16),
        }
    }
}

/// Item of a pending `TJ` array.
enum TjItem {
    Adjust(f32),
    Glyphs(Vec<u8>),
}

/// Builds the `TJ` arrays of one line while tracking where the PDF pen is.
#[derive(Default)]
struct LineTextWriter {
    /// Current x of the text pen in user space (`None` before the first glyph).
    pen: Option<f32>,
    font: Option<(usize, f32)>,
    rise: f32,
    items: Vec<TjItem>,
}

impl LineTextWriter {
    /// Appends a glyph that must start at `x`; `advance_1000` is the font's
    /// own advance (which the viewer applies) in thousandths of an em.
    fn push(&mut self, x: f32, cid: u16, advance_1000: f32, size: f32) {
        let mut pen = self.pen.unwrap_or(x);
        // TJ adjustments are subtracted, in thousandths of the font size.
        // Rounding keeps the stream short; tracking the rounded value keeps
        // the error from accumulating along the line.
        let adjust = ((pen - x) * 1000.0 / size * 100.0).round() / 100.0;
        if adjust != 0.0 {
            self.items.push(TjItem::Adjust(adjust));
            pen -= adjust * size / 1000.0;
        }
        match self.items.last_mut() {
            Some(TjItem::Glyphs(bytes)) => bytes.extend_from_slice(&cid.to_be_bytes()),
            _ => self.items.push(TjItem::Glyphs(cid.to_be_bytes().to_vec())),
        }
        self.pen = Some(pen + advance_1000 * size / 1000.0);
    }

    fn flush(&mut self, content: &mut Content) {
        if self.items.is_empty() {
            return;
        }
        let mut op = content.show_positioned();
        let mut array = op.items();
        for item in self.items.drain(..) {
            match item {
                TjItem::Adjust(amount) => array.adjust(amount),
                TjItem::Glyphs(bytes) => array.show(Str(&bytes)),
            };
        }
    }
}

/// Producing application, written to both the Info dictionary and the XMP packet.
const CREATOR_TOOL: &str = "TypesetOK Native Pre-Press Engine 2026";

/// Escapes text for use inside an XML element (characters XML 1.0 forbids are dropped).
fn xml_escape(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for ch in s.chars() {
        match ch {
            '&' => out.push_str("&amp;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            '"' => out.push_str("&quot;"),
            '\'' => out.push_str("&apos;"),
            c if u32::from(c) < 0x20 && !matches!(c, '\t' | '\n' | '\r') => {}
            c => out.push(c),
        }
    }
    out
}

/// Date for the XMP packet: ISO 8601 with a time zone, matching what `parse_pdf_date` reads for
/// the Info dictionary. Unrecognised input falls back to the deterministic default date.
fn xmp_date(s: &str) -> String {
    const FALLBACK: &str = "2026-01-01T00:00:00Z";
    let s = s.trim();
    let s = s.strip_prefix("D:").unwrap_or(s);
    let bytes = s.as_bytes();
    if bytes.len() >= 10 && bytes[4] == b'-' && bytes[7] == b'-' {
        return match bytes.len() {
            10 => format!("{s}T00:00:00Z"),
            19 => format!("{}Z", s.replacen(' ', "T", 1)),
            _ => s.replacen(' ', "T", 1),
        };
    }
    if bytes.len() >= 14 && bytes[..14].iter().all(u8::is_ascii_digit) {
        return format!(
            "{}-{}-{}T{}:{}:{}Z",
            &s[0..4],
            &s[4..6],
            &s[6..8],
            &s[8..10],
            &s[10..12],
            &s[12..14]
        );
    }
    FALLBACK.to_string()
}

/// `uuid:` URN built from the first 16 bytes of the file identifier.
fn uuid_urn(id: &[u8]) -> String {
    let hex: String = id.iter().take(16).map(|b| format!("{b:02x}")).collect();
    format!(
        "uuid:{}-{}-{}-{}-{}",
        &hex[0..8],
        &hex[8..12],
        &hex[12..16],
        &hex[16..20],
        &hex[20..32]
    )
}

/// XMP packet required by PDF/X-4 (ISO 15930-7): it repeats the Info dictionary values and adds
/// the PDF/X version and the document identity.
fn build_xmp(
    title: &str,
    author: &str,
    created: &str,
    modified: &str,
    document_id: &str,
) -> String {
    format!(
        r#"<?xpacket begin="{bom}" id="W5M0MpCehiHzreSzNTczkc9d"?>
<x:xmpmeta xmlns:x="adobe:ns:meta/">
 <rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">
  <rdf:Description rdf:about=""
    xmlns:dc="http://purl.org/dc/elements/1.1/"
    xmlns:xmp="http://ns.adobe.com/xap/1.0/"
    xmlns:pdf="http://ns.adobe.com/pdf/1.3/"
    xmlns:pdfxid="http://www.npes.org/pdfx/ns/id/"
    xmlns:xmpMM="http://ns.adobe.com/xap/1.0/mm/">
   <dc:format>application/pdf</dc:format>
   <dc:title><rdf:Alt><rdf:li xml:lang="x-default">{title}</rdf:li></rdf:Alt></dc:title>
   <dc:creator><rdf:Seq><rdf:li>{author}</rdf:li></rdf:Seq></dc:creator>
   <xmp:CreatorTool>{tool}</xmp:CreatorTool>
   <xmp:CreateDate>{created}</xmp:CreateDate>
   <xmp:ModifyDate>{modified}</xmp:ModifyDate>
   <xmp:MetadataDate>{modified}</xmp:MetadataDate>
   <pdf:Trapped>False</pdf:Trapped>
   <pdfxid:GTS_PDFXVersion>PDF/X-4</pdfxid:GTS_PDFXVersion>
   <xmpMM:DocumentID>{document_id}</xmpMM:DocumentID>
   <xmpMM:InstanceID>{document_id}</xmpMM:InstanceID>
   <xmpMM:VersionID>1</xmpMM:VersionID>
   <xmpMM:RenditionClass>default</xmpMM:RenditionClass>
  </rdf:Description>
 </rdf:RDF>
</x:xmpmeta>
<?xpacket end="r"?>"#,
        bom = '\u{feff}',
        title = xml_escape(title),
        author = xml_escape(author),
        tool = xml_escape(CREATOR_TOOL),
    )
}

/// Parses an RFC 3339 / ISO 8601 or PDF formatted date string into a [`pdf_writer::Date`].
pub fn parse_pdf_date(s: &str) -> Option<Date> {
    let s = s.trim();
    if s.is_empty() {
        return None;
    }
    let s = s.strip_prefix("D:").unwrap_or(s);

    // Formats like YYYY-MM-DD or YYYY-MM-DDTHH:MM:SSZ
    if s.len() >= 10 && s.as_bytes()[4] == b'-' && s.as_bytes()[7] == b'-' {
        let year: u16 = s[0..4].parse().ok()?;
        let month: u8 = s[5..7].parse().ok()?;
        let day: u8 = s[8..10].parse().ok()?;
        let mut date = Date::new(year).month(month).day(day);

        let rem = &s[10..];
        if rem.starts_with('T') || rem.starts_with(' ') {
            let time_part = &rem[1..];
            if time_part.len() >= 8
                && time_part.as_bytes()[2] == b':'
                && time_part.as_bytes()[5] == b':'
            {
                let hour: u8 = time_part[0..2].parse().ok()?;
                let minute: u8 = time_part[3..5].parse().ok()?;
                let second: u8 = time_part[6..8].parse().ok()?;
                date = date.hour(hour).minute(minute).second(second);

                let tz_part = &time_part[8..];
                if tz_part.starts_with('Z') || tz_part.starts_with('z') {
                    date = date.utc_offset_hour(0).utc_offset_minute(0);
                } else if tz_part.starts_with('+') || tz_part.starts_with('-') {
                    let sign: i8 = if tz_part.starts_with('+') { 1 } else { -1 };
                    let tz_rest = &tz_part[1..];
                    if let Some(colon_pos) = tz_rest.find(':') {
                        let tz_h: i8 = tz_rest[..colon_pos].parse().ok()?;
                        let tz_m: u8 = tz_rest
                            [colon_pos + 1..colon_pos + 1 + 2.min(tz_rest.len() - colon_pos - 1)]
                            .parse()
                            .ok()?;
                        date = date.utc_offset_hour(sign * tz_h).utc_offset_minute(tz_m);
                    } else if tz_rest.len() >= 2 {
                        let tz_h: i8 = tz_rest[..2].parse().ok()?;
                        date = date.utc_offset_hour(sign * tz_h).utc_offset_minute(0);
                    }
                } else {
                    date = date.utc_offset_hour(0).utc_offset_minute(0);
                }
            }
        } else {
            date = date
                .hour(0)
                .minute(0)
                .second(0)
                .utc_offset_hour(0)
                .utc_offset_minute(0);
        }
        return Some(date);
    }

    // Compact format YYYYMMDDHHmmSS...
    if s.len() >= 8 {
        let year: u16 = s[0..4].parse().ok()?;
        let month: u8 = s[4..6].parse().ok()?;
        let day: u8 = s[6..8].parse().ok()?;
        let mut date = Date::new(year).month(month).day(day);
        let rem = &s[8..];
        if rem.len() >= 4 {
            let hour: u8 = rem[0..2].parse().ok()?;
            let minute: u8 = rem[2..4].parse().ok()?;
            let second: u8 = if rem.len() >= 6 {
                rem[4..6].parse().unwrap_or(0)
            } else {
                0
            };
            date = date.hour(hour).minute(minute).second(second);
        }
        date = date.utc_offset_hour(0).utc_offset_minute(0);
        return Some(date);
    }

    None
}

fn default_font_manager() -> &'static FontManager {
    static FONTS: OnceLock<FontManager> = OnceLock::new();
    FONTS.get_or_init(FontManager::default)
}

pub struct PdfPrePressEngine;

impl PdfPrePressEngine {
    /// Generates a complete, compliant PDF/X document from typeset page layout
    /// boxes, resolving fonts with the default [`FontManager`].
    pub fn export_pdf(
        pages: &[PageLayoutBox],
        options: &PdfExportOptions,
    ) -> Result<Vec<u8>, PdfError> {
        Self::export_pdf_with_fonts(pages, options, default_font_manager())
    }

    /// Generates a PDF/X document, resolving the fonts recorded in the layout
    /// through `fonts` (use the manager the layout was typeset with).
    pub fn export_pdf_with_fonts(
        pages: &[PageLayoutBox],
        options: &PdfExportOptions,
        fonts: &FontManager,
    ) -> Result<Vec<u8>, PdfError> {
        let dummy_page;
        let imposed_pages_owned;
        let raw_pages: &[PageLayoutBox] = if pages.is_empty() {
            dummy_page = [PageLayoutBox {
                page_index: 0,
                page_number_gematria: String::new(),
                dimensions: PhysicalRect::a4_portrait(),
                frames: Vec::new(),
                break_token: None,
                is_blank: false,
                ..Default::default()
            }];
            &dummy_page
        } else {
            pages
        };
        let iter_pages: &[PageLayoutBox] = match &options.imposition {
            Some(imp) if imp.enabled => {
                let (_plan, imposed) = crate::imposition::impose_layout_pages(raw_pages, imp);
                imposed_pages_owned = imposed;
                &imposed_pages_owned
            }
            _ => raw_pages,
        };

        let legacy_data: &[u8] = options
            .custom_font_data
            .as_deref()
            .unwrap_or(EMBEDDED_NOTO_SERIF_HEBREW);
        let legacy_face =
            ttf_parser::Face::parse(legacy_data, 0).map_err(|e| PdfError::FontEmbedding {
                family: LEGACY_LABEL.to_string(),
                reason: e.to_string(),
            })?;

        // 1. Collect used glyphs per font, in order of first use.
        let mut registry = FontRegistry {
            fonts,
            legacy_data,
            slots: Vec::new(),
            by_family: BTreeMap::new(),
            legacy: None,
            folio_fallback: None,
        };
        fn mark_line<'a>(
            registry: &mut FontRegistry<'a>,
            legacy_face: &ttf_parser::Face<'_>,
            line: &'a LineBox,
        ) -> Result<(), PdfError> {
            if line.glyphs.is_empty() {
                for ch in line.text.chars() {
                    if let Some(gid) = legacy_face.glyph_index(ch) {
                        let slot = registry.legacy();
                        registry.slots[slot].mark(gid.0, Some(ch));
                    }
                }
                return Ok(());
            }
            let line_slots = line
                .fonts
                .iter()
                .map(|name| registry.family(name))
                .collect::<Result<Vec<_>, _>>()?;
            for g in &line.glyphs {
                let mut legacy_slot = None;
                let target = glyph_target(
                    line,
                    g,
                    &line_slots,
                    || Some(*legacy_slot.get_or_insert_with(|| registry.legacy())),
                    legacy_face,
                );
                if let Some((slot, gid)) = target {
                    registry.slots[slot].mark(gid, g.character);
                    // Preserve 1:N cluster mappings for ligatures and combining mark sequences
                    let cluster_idx = g.cluster as usize;
                    if cluster_idx < line.text.len() && line.text.is_char_boundary(cluster_idx) {
                        let tail = &line.text[cluster_idx..];
                        let mut char_iter = tail.char_indices();
                        if let Some((_, first)) = char_iter.next() {
                            if !first.is_whitespace() {
                                let mut end = first.len_utf8();
                                let mut combining_count = 0usize;
                                for (off, ch) in char_iter {
                                    let is_mark = matches!(
                                        ch as u32,
                                        0x0591..=0x05C7 | 0x0300..=0x036F | 0x200D
                                    );
                                    if is_mark {
                                        end = off + ch.len_utf8();
                                        combining_count += 1;
                                    } else {
                                        break;
                                    }
                                }
                                if combining_count > 0 {
                                    let same_cluster_glyphs = line
                                        .glyphs
                                        .iter()
                                        .filter(|other| other.cluster == g.cluster)
                                        .count();
                                    if same_cluster_glyphs == 1 {
                                        registry.slots[slot].mark_cluster(gid, &tail[..end]);
                                    }
                                }
                            }
                        }
                    }
                }
            }
            Ok(())
        }
        for line in iter_pages
            .iter()
            .flat_map(|p| &p.frames)
            .flat_map(|f| &f.lines)
        {
            mark_line(&mut registry, &legacy_face, line)?;
            if let Some(ref row_box) = line.table_row {
                for cell in &row_box.cells {
                    for cell_line in &cell.lines {
                        mark_line(&mut registry, &legacy_face, cell_line)?;
                    }
                }
            }
        }
        for p in iter_pages {
            if let Some(rh) = visible_running_header(p) {
                let slot = if rh.font_family.is_empty() {
                    registry.legacy()
                } else {
                    match registry.family(&rh.font_family) {
                        Ok(slot) => slot,
                        Err(_) => registry.legacy(),
                    }
                };
                let font_bytes = registry.slots[slot].data;
                let rh_size = if rh.font_size_pt > 0.0 {
                    rh.font_size_pt
                } else {
                    10.0
                };
                if !rh.text.trim().is_empty() {
                    let shaped = shape_running_header(font_bytes, rh.text.trim(), rh_size);
                    for g in shaped.glyphs {
                        if let Ok(gid) = u16::try_from(g.glyph_id) {
                            registry.slots[slot].mark(gid, g.character);
                        }
                    }
                }
                if rh.folio_position != tok_core::header::HeaderFolioPosition::Omit
                    && !rh.folio_text.trim().is_empty()
                {
                    let folio_shaped =
                        shape_running_header(font_bytes, rh.folio_text.trim(), rh_size);
                    for g in folio_shaped.glyphs {
                        if let Ok(gid) = u16::try_from(g.glyph_id) {
                            registry.slots[slot].mark(gid, g.character);
                        }
                    }
                }
            }
        }
        let mut folio_slots: Vec<Option<usize>> = vec![None; iter_pages.len()];
        for (idx, p) in iter_pages.iter().enumerate() {
            let should_mark = (options.draw_page_numbers || p.page_number_style.is_some())
                && !p.page_number_gematria.is_empty();
            if !should_mark {
                continue;
            }
            let req_fam = p.page_number_style.as_ref().map(|s| s.font_family.as_str());
            let slot = registry.pick_folio_slot(&legacy_face, req_fam, &p.page_number_gematria);
            let slot_data = registry.slots[slot].data;
            let slot_face_index = registry.slots[slot].face_index;
            if let Ok(face) = ttf_parser::Face::parse(slot_data, slot_face_index) {
                for ch in p.page_number_gematria.chars() {
                    if let Some(gid) = face.glyph_index(ch) {
                        registry.slots[slot].mark(gid.0, Some(ch));
                    }
                }
                folio_slots[idx] = Some(slot);
            }
        }

        // 2. Subset every font.
        let mut embedded = Vec::with_capacity(registry.slots.len());
        for (i, slot) in registry.slots.iter().enumerate() {
            let pairs: Vec<(u16, Option<char>)> = (1..GLYPH_SPACE)
                .filter(|&g| slot.used[g])
                .map(|g| (g as u16, slot.chars[g]))
                .collect();
            let subset = FontSubsetter::create_subset_with_clusters(
                slot.data,
                slot.face_index,
                &pairs,
                &slot.clusters,
            )
            .map_err(|reason| PdfError::FontEmbedding {
                family: slot.label.to_string(),
                reason,
            })?;
            let mut cids = vec![NO_CID; GLYPH_SPACE];
            for (&gid, &cid) in &subset.gid_to_cid {
                cids[usize::from(gid)] = u32::from(cid);
            }
            embedded.push(EmbeddedFont {
                resource: format!("F{}", i + 1),
                subset,
                cids,
            });
        }

        let mut pdf = Pdf::new();
        let mut next_id = 1;
        let mut alloc = || {
            let id = Ref::new(next_id);
            next_id += 1;
            id
        };

        let catalog_id = alloc();
        let pages_id = alloc();
        let info_id = alloc();

        // 3. Info dictionary with PDF/X conformance keys
        let effective_title = if options.title.trim().is_empty() {
            "מסמך מעומד"
        } else {
            options.title.trim()
        };
        let creation_str = options
            .creation_date
            .as_deref()
            .unwrap_or("2026-01-01T00:00:00Z");
        let mod_str = options.mod_date.as_deref().unwrap_or(creation_str);

        {
            let mut info = pdf.document_info(info_id);
            info.title(TextStr(effective_title));
            info.author(TextStr(&options.author));
            info.creator(TextStr(CREATOR_TOOL));
            info.trapped(TrappingStatus::NotTrapped);

            if let Some(cdate) = parse_pdf_date(creation_str) {
                info.creation_date(cdate);
            }
            if let Some(mdate) = parse_pdf_date(mod_str) {
                info.modified_date(mdate);
            }

            match options.standard {
                PdfXStandard::PdfX1a2001 => {
                    info.pair(Name(b"GTS_PDFXVersion"), TextStr("PDF/X-1:2001"));
                    info.pair(Name(b"GTS_PDFXConformance"), TextStr("PDF/X-1a:2001"));
                }
                PdfXStandard::PdfX4 => {
                    info.pair(Name(b"GTS_PDFXVersion"), TextStr("PDF/X-4"));
                }
                PdfXStandard::Plain => {}
            }
        }
        // PDF/X-1a:2001 is based on PDF 1.3, PDF/X-4 on PDF 1.6.
        match options.standard {
            PdfXStandard::PdfX1a2001 => pdf.set_version(1, 3),
            PdfXStandard::PdfX4 | PdfXStandard::Plain => pdf.set_version(1, 6),
        }

        // 4. Font objects
        let mut type0_ids = Vec::with_capacity(embedded.len());
        let mut id_hash = FNV_OFFSET;
        for font in &embedded {
            let ids = [alloc(), alloc(), alloc(), alloc(), alloc()];
            type0_ids.push(ids[0]);
            Self::write_font(&mut pdf, &font.subset, ids, options.compress_streams);
            id_hash = fnv1a(id_hash, font.subset.font_name.as_bytes());
        }

        // 4b. Collect Spot colors across all pages and emit /Separation color spaces (plus /All for registration marks)
        let mut spot_colors: BTreeMap<String, (String, Ref, CmykColor)> = BTreeMap::new();
        let all_cs_ref = if options.draw_crop_marks || options.draw_registration_marks {
            let r = alloc();
            let mut sep = pdf.color_space(r).separation(Name(b"All"));
            sep.alternate_color_space().device_cmyk();
            sep.tint_exponential()
                .domain([0.0, 1.0])
                .c0([0.0, 0.0, 0.0, 0.0])
                .c1([1.0, 1.0, 1.0, 1.0])
                .n(1.0);
            sep.finish();
            Some(("CS_All", r))
        } else {
            None
        };

        // 4b2. /ExtGState for 100% K black text overprint
        let gs_op_ref = alloc();
        {
            let mut gs = pdf.ext_graphics(gs_op_ref);
            gs.overprint(true);
            gs.overprint_fill(true);
            gs.overprint_mode(pdf_writer::types::OverprintMode::IgnoreZeroChannel);
            gs.finish();
        }
        let gs_normal_ref = alloc();
        {
            let mut gs = pdf.ext_graphics(gs_normal_ref);
            gs.overprint(false);
            gs.overprint_fill(false);
            gs.overprint_mode(pdf_writer::types::OverprintMode::OverrideAllColorants);
            gs.finish();
        }
        let mut opacity_gs_map: BTreeMap<u8, (String, Ref)> = BTreeMap::new();
        if !matches!(options.standard, PdfXStandard::PdfX1a2001) {
            for p_box in iter_pages {
                for placed_img in &p_box.images {
                    let op = placed_img.opacity.clamp(0.0, 1.0);
                    if op < 0.999 {
                        let pct = (op * 100.0).round() as u8;
                        opacity_gs_map.entry(pct).or_insert_with(|| {
                            let r = alloc();
                            let name = format!("GS_A{pct}");
                            let alpha = (pct as f32 / 100.0).clamp(0.0, 1.0);
                            let mut gs = pdf.ext_graphics(r);
                            gs.pair(Name(b"ca"), alpha);
                            gs.pair(Name(b"CA"), alpha);
                            gs.finish();
                            (name, r)
                        });
                    }
                }
            }
        }
        let register_spot = |color: &Color,
                             map: &mut BTreeMap<String, (String, Ref, CmykColor)>,
                             alloc: &mut dyn FnMut() -> Ref| {
            if let Color::Spot {
                name,
                fallback_cmyk,
                ..
            } = color
            {
                if !name.is_empty() && !map.contains_key(name) {
                    let idx = map.len() + 1;
                    let res_name = format!("CS_Spot{}", idx);
                    let cs_ref = alloc();
                    let fallback = ColorManagementEngine::enforce_tac_limit(
                        CmykColor::new(
                            fallback_cmyk.0,
                            fallback_cmyk.1,
                            fallback_cmyk.2,
                            fallback_cmyk.3,
                        ),
                        options.color_profile.max_tac_percent(),
                    );
                    map.insert(name.clone(), (res_name, cs_ref, fallback));
                }
            }
        };
        for p in iter_pages {
            for f in &p.frames {
                for l in &f.lines {
                    for c in &l.colors {
                        register_spot(c, &mut spot_colors, &mut alloc);
                    }
                    if let Some(ref row_box) = l.table_row {
                        for cell in &row_box.cells {
                            for cell_line in &cell.lines {
                                for c in &cell_line.colors {
                                    register_spot(c, &mut spot_colors, &mut alloc);
                                }
                            }
                        }
                    }
                }
            }
            for orn in &p.ornaments {
                register_spot(&orn.color, &mut spot_colors, &mut alloc);
            }
        }
        for (spot_name, (_, cs_ref, fallback)) in &spot_colors {
            let mut sep = pdf
                .color_space(*cs_ref)
                .separation(Name(spot_name.as_bytes()));
            sep.alternate_color_space().device_cmyk();
            sep.tint_exponential()
                .domain([0.0, 1.0])
                .c0([0.0, 0.0, 0.0, 0.0])
                .c1([fallback.c, fallback.m, fallback.y, fallback.k])
                .n(1.0);
            sep.finish();
        }

        let target_icc = if let Some(ext_bytes) = options.external_icc_profile.as_ref() {
            IccProfile::from_bytes(ext_bytes.clone())?
        } else {
            IccProfile::from_builtin(options.color_profile)?
        };
        let color_transform =
            IccColorTransform::srgb_to_target(target_icc.clone(), options.rendering_intent)
                .with_max_tac(options.color_profile.max_tac_percent());

        // 4c. Collect and emit Image XObjects (+ /SMask in PDF/X-4)
        let is_pdf_x1a = matches!(options.standard, PdfXStandard::PdfX1a2001);
        let lookup_image_bytes = |asset_path: &str| -> Option<&[u8]> {
            let norm = asset_path
                .trim_start_matches('/')
                .trim_start_matches("assets/");
            options
                .image_assets
                .get(asset_path)
                .or_else(|| options.image_assets.get(norm))
                .or_else(|| options.image_assets.get(&format!("images/{}", norm)))
                .map(Vec::as_slice)
        };
        let mut image_xobjects: BTreeMap<String, (String, Ref)> = BTreeMap::new();
        for p_box in iter_pages {
            if p_box.is_blank {
                continue;
            }
            for placed_img in &p_box.images {
                if image_xobjects.contains_key(&placed_img.asset_path) {
                    continue;
                }
                let (base_asset_path, page_index) = parse_asset_page_suffix(&placed_img.asset_path);
                if let Some(raw_bytes) = lookup_image_bytes(base_asset_path) {
                    if let Ok(prep) = encode_image_xobject_data_with_transform(
                        raw_bytes,
                        page_index,
                        is_pdf_x1a,
                        options.color_profile,
                        Some(&color_transform),
                    ) {
                        let smask_ref = prep.smask_flate_data.as_ref().map(|smask_bytes| {
                            let s_ref = alloc();
                            let mut sm = pdf.image_xobject(s_ref, smask_bytes);
                            sm.width(prep.width as i32);
                            sm.height(prep.height as i32);
                            sm.color_space().device_gray();
                            sm.bits_per_component(8);
                            sm.filter(Filter::FlateDecode);
                            sm.finish();
                            s_ref
                        });

                        let icc_ref = if !is_pdf_x1a {
                            prep.icc_profile.as_ref().map(|icc_raw| {
                                let c_ref = alloc();
                                let n_components = match prep.color_space {
                                    PreparedColorSpace::DeviceCmyk => 4i32,
                                    PreparedColorSpace::DeviceGray => 1i32,
                                    PreparedColorSpace::CalRgb => 3i32,
                                };
                                let compressed_icc =
                                    miniz_oxide::deflate::compress_to_vec_zlib(icc_raw, 6);
                                let mut icc_stream = pdf.stream(c_ref, &compressed_icc);
                                icc_stream.filter(Filter::FlateDecode);
                                icc_stream.pair(Name(b"N"), n_components);
                                icc_stream.finish();
                                c_ref
                            })
                        } else {
                            None
                        };

                        let img_ref = alloc();
                        let res_name = format!("Im{}", image_xobjects.len() + 1);
                        let mut xobj = pdf.image_xobject(img_ref, &prep.data);
                        xobj.width(prep.width as i32);
                        xobj.height(prep.height as i32);
                        xobj.bits_per_component(prep.bits_per_component);
                        if let Some(c_ref) = icc_ref {
                            xobj.color_space().icc_based(c_ref);
                        } else {
                            match prep.color_space {
                                PreparedColorSpace::DeviceCmyk => {
                                    xobj.color_space().device_cmyk();
                                }
                                PreparedColorSpace::DeviceGray => {
                                    xobj.color_space().device_gray();
                                }
                                PreparedColorSpace::CalRgb => {
                                    xobj.color_space().srgb();
                                }
                            }
                        }
                        if prep.cmyk_decode_inverted {
                            xobj.decode([1.0, 0.0, 1.0, 0.0, 1.0, 0.0, 1.0, 0.0]);
                        }
                        if let Some(s_ref) = smask_ref {
                            xobj.s_mask(s_ref);
                        }
                        xobj.filter(if prep.is_dct_jpeg {
                            Filter::DctDecode
                        } else {
                            Filter::FlateDecode
                        });
                        xobj.finish();
                        image_xobjects.insert(placed_img.asset_path.clone(), (res_name, img_ref));
                    }
                }
            }
        }

        // 5. Pages and Content Streams (generate & compress in parallel)
        use rayon::prelude::*;
        let page_ids: Vec<Ref> = (0..iter_pages.len()).map(|_| alloc()).collect();
        let page_payloads: Vec<(PrePressPageBoxes, Vec<u8>, Vec<u8>)> = iter_pages
            .par_iter()
            .enumerate()
            .map(|(page_idx, p_box)| {
                let page_boxes = PrePressPageBoxes::new(
                    p_box.dimensions.width,
                    p_box.dimensions.height,
                    options.bleed_pt,
                    options.slug_pt,
                );
                let content = Self::page_content(
                    p_box,
                    &page_boxes,
                    options.draw_crop_marks,
                    options.draw_registration_marks,
                    all_cs_ref.map(|(n, _)| n),
                    options.draw_page_numbers,
                    options.color_profile,
                    &color_transform,
                    &spot_colors,
                    &image_xobjects,
                    &opacity_gs_map,
                    &options.ornament_assets,
                    &embedded,
                    &registry,
                    &legacy_face,
                    folio_slots.get(page_idx).copied().flatten(),
                );
                let stream_bytes = if options.compress_streams {
                    miniz_oxide::deflate::compress_to_vec_zlib(&content, 6)
                } else {
                    Vec::new()
                };
                (page_boxes, content, stream_bytes)
            })
            .collect();

        for (page_idx, (_p_box, (page_boxes, content, compressed))) in
            iter_pages.iter().zip(page_payloads).enumerate()
        {
            let page_id = page_ids[page_idx];
            let content_id = alloc();

            // Fingerprint (not a full hash: content streams can be huge).
            id_hash = fnv1a(id_hash, &(content.len() as u64).to_le_bytes());
            id_hash = fnv1a(id_hash, &content[..content.len().min(256)]);
            id_hash = fnv1a(id_hash, &content[content.len().saturating_sub(256)..]);
            if options.compress_streams {
                pdf.stream(content_id, &compressed)
                    .filter(Filter::FlateDecode);
            } else {
                pdf.stream(content_id, &content);
            }

            let mut page_annot_ids = Vec::new();
            for link in options
                .links
                .iter()
                .filter(|l| l.source_page_index == page_idx)
            {
                if let Some(ref uri) = link.target_uri {
                    if !matches!(options.standard, PdfXStandard::PdfX1a2001)
                        && (uri.starts_with("https://")
                            || uri.starts_with("http://")
                            || uri.starts_with("mailto:")
                            || uri.starts_with("otzaria:"))
                    {
                        let annot_id = alloc();
                        let mut annot = pdf.annotation(annot_id);
                        annot.subtype(AnnotationType::Link);
                        annot.rect(Rect::new(
                            link.rect[0],
                            link.rect[1],
                            link.rect[2],
                            link.rect[3],
                        ));
                        annot.border(0.0, 0.0, 0.0, None);
                        annot
                            .action()
                            .action_type(pdf_writer::types::ActionType::Uri)
                            .uri(Str(uri.as_bytes()));
                        annot.finish();
                        page_annot_ids.push(annot_id);
                    }
                } else if !matches!(options.standard, PdfXStandard::PdfX1a2001) {
                    if let Some(&target_page_ref) = page_ids.get(link.target_page_index) {
                        let annot_id = alloc();
                        let mut annot = pdf.annotation(annot_id);
                        annot.subtype(AnnotationType::Link);
                        annot.rect(Rect::new(
                            link.rect[0],
                            link.rect[1],
                            link.rect[2],
                            link.rect[3],
                        ));
                        annot.border(0.0, 0.0, 0.0, None);
                        annot
                            .action()
                            .action_type(pdf_writer::types::ActionType::GoTo)
                            .destination()
                            .page(target_page_ref)
                            .xyz(0.0, link.target_y_pt, None);
                        annot.finish();
                        page_annot_ids.push(annot_id);
                    }
                }
            }

            let mut page = pdf.page(page_id);
            page.parent(pages_id);
            if !page_annot_ids.is_empty() {
                page.annotations(page_annot_ids);
            }
            let rect = |b: [f32; 4]| Rect::new(b[0], b[1], b[2], b[3]);
            page.media_box(rect(page_boxes.media_box));
            page.bleed_box(rect(page_boxes.bleed_box));
            page.trim_box(rect(page_boxes.trim_box));
            page.crop_box(rect(page_boxes.crop_box));

            let mut resources = page.resources();
            let mut font_dict = resources.fonts();
            for (font, id) in embedded.iter().zip(&type0_ids) {
                font_dict.pair(Name(font.resource.as_bytes()), *id);
            }
            font_dict.finish();
            if !spot_colors.is_empty() || all_cs_ref.is_some() {
                let mut cs_dict = resources.color_spaces();
                if let Some((all_name, all_ref)) = all_cs_ref {
                    cs_dict.pair(Name(all_name.as_bytes()), all_ref);
                }
                for (res_name, cs_ref, _) in spot_colors.values() {
                    cs_dict.pair(Name(res_name.as_bytes()), *cs_ref);
                }
                cs_dict.finish();
            }
            {
                let mut gs_dict = resources.ext_g_states();
                gs_dict.pair(Name(b"GS_OP"), gs_op_ref);
                gs_dict.pair(Name(b"GS_Normal"), gs_normal_ref);
                for (name, gs_ref) in opacity_gs_map.values() {
                    gs_dict.pair(Name(name.as_bytes()), *gs_ref);
                }
                gs_dict.finish();
            }
            if !image_xobjects.is_empty() {
                let mut xo_dict = resources.x_objects();
                for (res_name, img_ref) in image_xobjects.values() {
                    xo_dict.pair(Name(res_name.as_bytes()), *img_ref);
                }
                xo_dict.finish();
            }
            resources.finish();

            page.contents(content_id);
            page.finish();
        }

        // 6. Pages tree
        let mut pages_node = pdf.pages(pages_id);
        pages_node.count(page_ids.len() as i32);
        pages_node.kids(page_ids.iter().copied());
        pages_node.finish();

        // 7. Embedded ICC DestOutputProfile Stream (N = 4 CMYK components) & Catalog OutputIntent
        // For screen/web plain PDFs, skip the heavy CMYK ICC profile and PDF/X OutputIntent so the
        // exported file is genuinely lighter and optimized for fast on-screen viewing.
        let icc_profile_id = if matches!(options.standard, PdfXStandard::Plain) {
            None
        } else {
            let id = alloc();
            let (intent_info, icc_raw) = if options.external_icc_profile.is_some() {
                (
                    target_icc.description().to_string(),
                    target_icc.raw_bytes().to_vec(),
                )
            } else {
                let profile_info = options.color_profile.info();
                (
                    format!("TypesetOK approximation of {profile_info}"),
                    target_icc.raw_bytes().to_vec(),
                )
            };
            if options.compress_streams {
                let compressed_icc = miniz_oxide::deflate::compress_to_vec_zlib(&icc_raw, 6);
                let mut icc_stream = pdf.stream(id, &compressed_icc);
                icc_stream.filter(Filter::FlateDecode);
                icc_stream.pair(Name(b"N"), 4i32);
                icc_stream.finish();
            } else {
                let mut icc_stream = pdf.stream(id, &icc_raw);
                icc_stream.pair(Name(b"N"), 4i32);
                icc_stream.finish();
            }
            Some((id, intent_info))
        };

        // 8. Deterministic file identifier (required by PDF/X); also the XMP DocumentID.
        id_hash = fnv1a(id_hash, effective_title.as_bytes());
        id_hash = fnv1a(id_hash, creation_str.as_bytes());
        id_hash = fnv1a(id_hash, mod_str.as_bytes());
        let file_id = [id_hash.to_be_bytes(), fnv1a(id_hash, b"tok").to_be_bytes()].concat();

        // XMP metadata: required by PDF/X-4; PDF 1.3 (PDF/X-1a) has no /Metadata entry.
        let xmp_id = if matches!(options.standard, PdfXStandard::PdfX4) {
            let id = alloc();
            let xmp = build_xmp(
                effective_title,
                &options.author,
                &xmp_date(creation_str),
                &xmp_date(mod_str),
                &uuid_urn(&file_id),
            );
            let mut xmp_stream = pdf.stream(id, xmp.as_bytes());
            xmp_stream.pair(Name(b"Type"), Name(b"Metadata"));
            xmp_stream.pair(Name(b"Subtype"), Name(b"XML"));
            xmp_stream.finish();
            Some(id)
        } else {
            None
        };

        // 7b. Hierarchical Document /Outlines (PDF bookmarks)
        let outlines_id = if !options.bookmarks.is_empty() {
            let valid_bookmarks: Vec<&PdfBookmark> = options
                .bookmarks
                .iter()
                .filter(|b| b.page_index < page_ids.len())
                .collect();
            if valid_bookmarks.is_empty() {
                None
            } else {
                let root_id = alloc();
                let n = valid_bookmarks.len();
                let item_ids: Vec<Ref> = (0..n).map(|_| alloc()).collect();
                let mut parent_idx: Vec<Option<usize>> = vec![None; n];
                let mut children: Vec<Vec<usize>> = vec![Vec::new(); n];
                let mut root_children: Vec<usize> = Vec::new();
                let mut stack: Vec<(u8, usize)> = Vec::new();

                for (i, bm) in valid_bookmarks.iter().enumerate() {
                    while let Some(&(lvl, _)) = stack.last() {
                        if lvl >= bm.level {
                            stack.pop();
                        } else {
                            break;
                        }
                    }
                    if let Some(&(_, p)) = stack.last() {
                        parent_idx[i] = Some(p);
                        children[p].push(i);
                    } else {
                        root_children.push(i);
                    }
                    stack.push((bm.level, i));
                }

                let mut outline = pdf.outline(root_id);
                if let (Some(&first), Some(&last)) = (root_children.first(), root_children.last()) {
                    outline.first(item_ids[first]);
                    outline.last(item_ids[last]);
                }
                outline.count(n as i32);
                outline.finish();

                for (i, bm) in valid_bookmarks.iter().enumerate() {
                    let siblings = match parent_idx[i] {
                        Some(p) => &children[p],
                        None => &root_children,
                    };
                    let pos = siblings.iter().position(|&x| x == i).unwrap_or(0);
                    let mut item = pdf.outline_item(item_ids[i]);
                    item.parent(match parent_idx[i] {
                        Some(p) => item_ids[p],
                        None => root_id,
                    });
                    item.title(TextStr(&bm.title));
                    if pos > 0 {
                        item.prev(item_ids[siblings[pos - 1]]);
                    }
                    if pos + 1 < siblings.len() {
                        item.next(item_ids[siblings[pos + 1]]);
                    }
                    if let (Some(&fc), Some(&lc)) = (children[i].first(), children[i].last()) {
                        item.first(item_ids[fc]);
                        item.last(item_ids[lc]);
                        item.count(children[i].len() as i32);
                    }
                    item.dest()
                        .page(page_ids[bm.page_index])
                        .xyz(0.0, bm.y_pt, None);
                    item.finish();
                }
                Some(root_id)
            }
        } else {
            None
        };

        let mut catalog = pdf.catalog(catalog_id);
        catalog.pages(pages_id);
        if let Some(oid) = outlines_id {
            catalog.outlines(oid);
        }
        if let Some(id) = xmp_id {
            catalog.pair(Name(b"Metadata"), id);
        }
        if let Some((profile_ref, intent_info)) = icc_profile_id {
            let mut catalog_intents = catalog.output_intents();
            let mut intent = catalog_intents.push();
            intent.subtype(OutputIntentSubtype::PDFX);
            let cond_id: String = if let Some(ref custom_id) = options.output_condition_identifier {
                custom_id.clone()
            } else if options.external_icc_profile.is_some() {
                let desc = target_icc.description().trim();
                if desc.is_empty() {
                    "Custom".to_string()
                } else {
                    desc.to_string()
                }
            } else {
                format!(
                    "TypesetOK Generic CMYK ({})",
                    options.color_profile.output_condition_identifier()
                )
            };
            intent.output_condition_identifier(TextStr(&cond_id));
            // Do not emit an official color.org RegistryName for built-in synthetic approximations;
            // only registered external ICC characterizations should declare a registry.
            intent.info(TextStr(&intent_info));
            intent.dest_output_profile(profile_ref);
            intent.finish();
            catalog_intents.finish();
        } else {
            // Hint viewers to display pages immediately one by one for screen/web reading.
            catalog.pair(Name(b"PageLayout"), Name(b"SinglePage"));
            catalog.pair(Name(b"PageMode"), Name(b"UseOutlines"));
        }
        catalog.finish();

        // 9. File identifier (computed earlier, it is also the XMP DocumentID).
        pdf.set_file_id((file_id.clone(), file_id));

        let raw = pdf.finish();
        if options.linearize {
            Ok(crate::linearize::linearize_pdf(&raw))
        } else {
            Ok(raw)
        }
    }

    fn write_font(pdf: &mut Pdf, subset: &SubsetFontResult, ids: [Ref; 5], compress: bool) {
        let [type0_font_id, cid_font_id, descriptor_id, font_file_id, tounicode_id] = ids;
        let base_font = Name(subset.font_name.as_bytes());

        // FontFile2 (TrueType) or FontFile3 /CIDFontType0C (OpenType CFF) Stream
        if compress {
            let compressed_font =
                miniz_oxide::deflate::compress_to_vec_zlib(&subset.subset_bytes, 6);
            let mut font_stream = pdf.stream(font_file_id, &compressed_font);
            font_stream.filter(Filter::FlateDecode);
            if subset.is_cff {
                font_stream.pair(Name(b"Subtype"), Name(b"CIDFontType0C"));
            } else {
                font_stream.pair(Name(b"Length1"), subset.subset_bytes.len() as i32);
            }
            font_stream.finish();
        } else {
            let mut font_stream = pdf.stream(font_file_id, &subset.subset_bytes);
            if subset.is_cff {
                font_stream.pair(Name(b"Subtype"), Name(b"CIDFontType0C"));
            } else {
                font_stream.pair(Name(b"Length1"), subset.subset_bytes.len() as i32);
            }
            font_stream.finish();
        }

        // FontDescriptor
        let mut descriptor = pdf.font_descriptor(descriptor_id);
        descriptor.name(base_font);
        descriptor.flags(FontFlags::SYMBOLIC);
        descriptor.bbox(Rect::new(
            subset.bbox_1000[0],
            subset.bbox_1000[1],
            subset.bbox_1000[2],
            subset.bbox_1000[3],
        ));
        descriptor.italic_angle(subset.italic_angle);
        descriptor.ascent(subset.ascender_1000);
        descriptor.descent(subset.descender_1000);
        descriptor.cap_height(subset.cap_height_1000);
        descriptor.stem_v(80.0);
        if subset.is_cff {
            descriptor.font_file3(font_file_id);
        } else {
            descriptor.font_file2(font_file_id);
        }
        descriptor.finish();

        // CIDFont (Descendant Font)
        let mut cid_font = pdf.cid_font(cid_font_id);
        cid_font.subtype(if subset.is_cff {
            CidFontType::Type0
        } else {
            CidFontType::Type2
        });
        cid_font.base_font(base_font);
        cid_font.system_info(SystemInfo {
            registry: Str(b"Adobe"),
            ordering: Str(b"Identity"),
            supplement: 0,
        });
        cid_font.font_descriptor(descriptor_id);
        cid_font.default_width(1000.0);
        cid_font
            .widths()
            .consecutive(0, subset.cid_widths_1000.iter().copied());
        if !subset.is_cff {
            cid_font.cid_to_gid_map_predefined(Name(b"Identity"));
        }
        cid_font.finish();

        // /ToUnicode CMap Stream (supports 1:1 and 1:N ligature/Niqqud/Taamim sequences)
        let cmap_bytes = ToUnicodeCMap::generate_multi(&subset.to_unicode_multi);
        if compress {
            let compressed_cmap = miniz_oxide::deflate::compress_to_vec_zlib(&cmap_bytes, 6);
            pdf.stream(tounicode_id, &compressed_cmap)
                .filter(Filter::FlateDecode);
        } else {
            pdf.stream(tounicode_id, &cmap_bytes);
        }

        // Type 0 Font
        let mut type0 = pdf.type0_font(type0_font_id);
        type0.base_font(base_font);
        type0.encoding_predefined(Name(b"Identity-H"));
        type0.descendant_font(cid_font_id);
        type0.to_unicode(tounicode_id);
        type0.finish();
    }

    fn is_pure_black_cmyk(cmyk: CmykColor) -> bool {
        cmyk.c <= 1e-4 && cmyk.m <= 1e-4 && cmyk.y <= 1e-4 && cmyk.k >= 1.0 - 1e-4
    }

    fn apply_fill_color(
        content: &mut Content,
        color: &Color,
        _profile: IccProfileId,
        color_transform: &IccColorTransform,
        spot_colors: &BTreeMap<String, (String, Ref, CmykColor)>,
    ) -> bool {
        if let Color::Spot { name, tint, .. } = color {
            if let Some((res_name, _, _)) = spot_colors.get(name) {
                content.set_fill_color_space(ColorSpaceOperand::Named(Name(res_name.as_bytes())));
                let safe_tint = if tint.is_finite() {
                    tint.clamp(0.0, 1.0)
                } else {
                    1.0
                };
                content.set_fill_color([safe_tint]);
                return false;
            }
        }
        let cmyk = color_transform.convert_color(color);
        content.set_fill_cmyk(cmyk.c, cmyk.m, cmyk.y, cmyk.k);
        Self::is_pure_black_cmyk(cmyk)
    }

    fn apply_stroke_color(
        content: &mut Content,
        color: &Color,
        _profile: IccProfileId,
        color_transform: &IccColorTransform,
        spot_colors: &BTreeMap<String, (String, Ref, CmykColor)>,
    ) {
        if let Color::Spot { name, tint, .. } = color {
            if let Some((res_name, _, _)) = spot_colors.get(name) {
                content.set_stroke_color_space(ColorSpaceOperand::Named(Name(res_name.as_bytes())));
                let safe_tint = if tint.is_finite() {
                    tint.clamp(0.0, 1.0)
                } else {
                    1.0
                };
                content.set_stroke_color([safe_tint]);
                return;
            }
        }
        let cmyk = color_transform.convert_color(color);
        content.set_stroke_cmyk(cmyk.c, cmyk.m, cmyk.y, cmyk.k);
    }

    fn begin_actual_text(content: &mut Content, logical_text: &str) {
        let utf16be = ToUnicodeCMap::encode_actual_text_utf16be(logical_text);
        let mut props = content.begin_marked_content_with_properties(Name(b"Span"));
        props.properties().pair(Name(b"ActualText"), Str(&utf16be));
        props.finish();
    }

    #[allow(clippy::too_many_arguments)]
    fn page_content(
        p_box: &PageLayoutBox,
        page_boxes: &PrePressPageBoxes,
        draw_crop_marks: bool,
        draw_registration_marks: bool,
        all_cs_name: Option<&str>,
        draw_page_numbers: bool,
        color_profile: IccProfileId,
        color_transform: &IccColorTransform,
        spot_colors: &BTreeMap<String, (String, Ref, CmykColor)>,
        image_xobjects: &BTreeMap<String, (String, Ref)>,
        opacity_gs_map: &BTreeMap<u8, (String, Ref)>,
        ornament_assets: &BTreeMap<String, String>,
        embedded: &[EmbeddedFont],
        registry: &FontRegistry<'_>,
        legacy_face: &ttf_parser::Face<'_>,
        folio_slot: Option<usize>,
    ) -> Vec<u8> {
        let mut content = Content::new();

        if draw_crop_marks {
            page_boxes.draw_crop_marks_with_all(&mut content, all_cs_name);
        }
        if draw_registration_marks {
            page_boxes.draw_registration_marks_with_all(&mut content, all_cs_name);
        }

        if p_box.is_blank {
            // A blank verso page suppresses all content, footnotes, running headers, and page numbers,
            // while preserving prepress crop marks and registration marks for sheet imposition.
            return content.finish();
        }

        // Set fill color to pure DeviceCMYK black (0 0 0 1 k) with Overprint enabled
        let default_black = Color::default();
        content.set_parameters(Name(b"GS_OP"));
        let mut active_overprint = true;
        content.set_fill_cmyk(0.0, 0.0, 0.0, 1.0);
        let mut active_fill: Color = default_black.clone();

        // Origin offset by slug_pt to align inside TrimBox
        let origin_x = page_boxes.trim_box[0];
        let origin_y = page_boxes.trim_box[1];
        let page_h = p_box.dimensions.height;
        let spine_clip_x = p_box.spine_clip_x;

        // Draw footnote apparatus separator rules (main rule above first apparatus, shorter rule between apparatuses)
        let mut fn_frames: Vec<&tok_typeset::geometry::TextFrameBox> = p_box
            .frames
            .iter()
            .filter(|f| {
                !f.lines.is_empty()
                    && (f.flow_id == "notes"
                        || f.flow_id == "footnote"
                        || f.flow_id == "sources"
                        || f.flow_id == "biurim"
                        || f.flow_id.contains("note")
                        || f.flow_id.contains("apparatus"))
            })
            .collect();
        fn_frames.sort_by(|a, b| a.rect.y.total_cmp(&b.rect.y));
        for (app_idx, fn_frame) in fn_frames.iter().enumerate() {
            let rule_y_layout = fn_frame.rect.y - 2.5;
            let has_custom_rule = p_box.column_rules.iter().any(|&(x1, y1, x2, y2)| {
                (y1 - y2).abs() < 0.5 && (y1 - rule_y_layout).abs() < 6.0 && (x2 - x1).abs() > 2.0
            });
            if has_custom_rule {
                continue;
            }
            let ratio = if app_idx == 0 { 0.33_f32 } else { 0.18_f32 };
            let line_w = if app_idx == 0 { 0.5_f32 } else { 0.35_f32 };
            let rule_len = (fn_frame.rect.width * ratio).max(24.0);
            let rule_x_end = origin_x + fn_frame.rect.x + fn_frame.rect.width;
            let rule_x_start = rule_x_end - rule_len;
            let rule_y = origin_y + (page_h - fn_frame.rect.y) + 2.5;
            content.set_line_width(line_w);
            content.set_stroke_cmyk(0.0, 0.0, 0.0, 1.0);
            content.move_to(rule_x_start, rule_y);
            content.line_to(rule_x_end, rule_y);
            content.stroke();
        }

        // Draw column and footnote separator rules in full black (0.5pt)
        for &(x1, y1, x2, y2) in &p_box.column_rules {
            content.set_line_width(0.5);
            content.set_stroke_cmyk(0.0, 0.0, 0.0, 1.0);
            content.move_to(origin_x + x1, origin_y + (page_h - y1));
            content.line_to(origin_x + x2, origin_y + (page_h - y2));
            content.stroke();
        }

        // Draw placed raster images and vector ornaments BELOW the text layer so
        // scanned borders/frames with white backgrounds never obscure text lines.
        for placed_img in &p_box.images {
            if let Some((res_name, _)) = image_xobjects.get(&placed_img.asset_path) {
                let w = placed_img.rect.width.max(1.0);
                let h = placed_img.rect.height.max(1.0);
                let pdf_x = origin_x + placed_img.rect.x;
                let pdf_y = origin_y + (page_h - (placed_img.rect.y + h));
                let cx = pdf_x + w * 0.5;
                let cy = pdf_y + h * 0.5;
                content.save_state();
                if placed_img.opacity < 0.999 {
                    let pct = (placed_img.opacity.clamp(0.0, 1.0) * 100.0).round() as u8;
                    if let Some((gs_name, _)) = opacity_gs_map.get(&pct) {
                        content.set_parameters(Name(gs_name.as_bytes()));
                    }
                }
                if let Some(sx) = spine_clip_x {
                    let center_x = placed_img.rect.x + placed_img.rect.width * 0.5;
                    let (clip_x, clip_w) = if center_x < sx {
                        (origin_x, sx)
                    } else {
                        (origin_x + sx, (p_box.dimensions.width - sx).max(0.0))
                    };
                    content
                        .rect(clip_x, origin_y, clip_w, page_h)
                        .clip_nonzero()
                        .end_path();
                }
                if placed_img.rotation_deg.abs() > 0.01 {
                    let rad = -(placed_img.rotation_deg.to_radians());
                    let cos = rad.cos();
                    let sin = rad.sin();
                    // Rotate around image center `(cx, cy)`.
                    content.transform([
                        cos,
                        sin,
                        -sin,
                        cos,
                        cx - cos * cx + sin * cy,
                        cy - sin * cx - cos * cy,
                    ]);
                }
                if let Some(crop) = placed_img.crop {
                    let ct = crop.top.clamp(0.0, 0.45);
                    let cr = crop.right.clamp(0.0, 0.45);
                    let cb = crop.bottom.clamp(0.0, 0.45);
                    let cl = crop.left.clamp(0.0, 0.45);
                    let vis_w = (1.0 - cl - cr).max(0.1);
                    let vis_h = (1.0 - ct - cb).max(0.1);
                    let full_w = w / vis_w;
                    let full_h = h / vis_h;
                    let img_x = pdf_x - cl * full_w;
                    let img_y = pdf_y - cb * full_h;
                    content
                        .rect(pdf_x, pdf_y, w, h)
                        .clip_nonzero()
                        .end_path()
                        .transform([full_w, 0.0, 0.0, full_h, img_x, img_y])
                        .x_object(Name(res_name.as_bytes()));
                } else {
                    content
                        .transform([w, 0.0, 0.0, h, pdf_x, pdf_y])
                        .x_object(Name(res_name.as_bytes()));
                }
                content.restore_state();

                if let Some(ref border) = placed_img.border {
                    if border.width_pt > 0.0 {
                        let (r, g, b) = parse_hex_rgb(&border.color);
                        content.save_state();
                        if placed_img.rotation_deg.abs() > 0.01 {
                            let rad = -(placed_img.rotation_deg.to_radians());
                            let cos = rad.cos();
                            let sin = rad.sin();
                            content.transform([
                                cos,
                                sin,
                                -sin,
                                cos,
                                cx - cos * cx + sin * cy,
                                cy - sin * cx - cos * cy,
                            ]);
                        }
                        let border_color = tok_core::styles::Color::Rgb { r, g, b };
                        content.set_line_width(border.width_pt);
                        Self::apply_stroke_color(
                            &mut content,
                            &border_color,
                            color_profile,
                            color_transform,
                            spot_colors,
                        );
                        content.rect(pdf_x, pdf_y, w, h).stroke();
                        content.restore_state();
                    }
                }
            }
        }

        for orn in &p_box.ornaments {
            let custom_svg = orn.asset_path.as_ref().and_then(|ap| {
                let norm = ap.trim_start_matches('/').trim_start_matches("assets/");
                ornament_assets
                    .get(ap)
                    .or_else(|| ornament_assets.get(norm))
                    .or_else(|| ornament_assets.get(&format!("ornaments/{}", norm)))
                    .map(String::as_str)
            });
            let svg_opt = custom_svg.or_else(|| BuiltinOrnaments::get_svg(&orn.ornament_id));
            if let Some(svg) = svg_opt {
                let w = orn.rect.width.max(1.0);
                let h = orn.rect.height.max(1.0);
                let pdf_x = origin_x + orn.rect.x;
                let pdf_y = origin_y + (page_h - (orn.rect.y + h));
                let _ = SvgVectorCompiler::compile_into_content_with_transform(
                    svg,
                    pdf_x,
                    pdf_y,
                    w,
                    h,
                    &orn.color,
                    color_profile,
                    spot_colors,
                    Some(color_transform),
                    &mut content,
                );
            }
        }

        // Render closed vector polygon frame boundaries placed on the page.
        for poly in &p_box.polygon_frames {
            if poly.vertices.len() < 3 {
                continue;
            }
            let sw = poly.stroke_width_pt.unwrap_or(0.5);
            if sw <= 0.0 {
                continue;
            }
            content.save_state();
            content.set_line_width(sw);
            if let Some(ref c) = poly.stroke_color {
                Self::apply_stroke_color(
                    &mut content,
                    c,
                    color_profile,
                    color_transform,
                    spot_colors,
                );
            } else {
                content.set_stroke_cmyk(0.0, 0.0, 0.0, 1.0);
            }
            let first = poly.vertices[0];
            content.move_to(origin_x + first[0], origin_y + (page_h - first[1]));
            for pt in &poly.vertices[1..] {
                content.line_to(origin_x + pt[0], origin_y + (page_h - pt[1]));
            }
            content.close_path();
            content.stroke();
            content.restore_state();
        }

        let is_multi_frame_page = p_box.frames.len() > 1;
        for frame in &p_box.frames {
            let needs_frame_clip = (spine_clip_x.is_some() || is_multi_frame_page)
                && frame.rect.width > 0.0
                && frame.rect.height > 0.0;
            if needs_frame_clip {
                content.save_state();
                // Allow a slight diacritic/optical-margin bleed without crossing column gutters.
                let pad_x = 1.0_f32;
                let pad_y = 2.0_f32;
                let mut clip_left = origin_x + frame.rect.x - pad_x;
                let mut clip_right = origin_x + frame.rect.x + frame.rect.width + pad_x;
                let mut clip_bottom =
                    origin_y + (page_h - (frame.rect.y + frame.rect.height + pad_y));
                let mut clip_top = origin_y + (page_h - (frame.rect.y - pad_y));

                if let Some(sx) = spine_clip_x {
                    let center_x = frame.rect.x + frame.rect.width * 0.5;
                    let (spine_left, spine_right) = if center_x < sx {
                        (origin_x, origin_x + sx)
                    } else {
                        (origin_x + sx, origin_x + p_box.dimensions.width)
                    };
                    clip_left = clip_left.max(spine_left);
                    clip_right = clip_right.min(spine_right);
                    clip_bottom = clip_bottom.max(origin_y);
                    clip_top = clip_top.min(origin_y + page_h);
                }

                let clip_w = (clip_right - clip_left).max(0.0);
                let clip_h = (clip_top - clip_bottom).max(0.0);
                content
                    .rect(clip_left, clip_bottom, clip_w, clip_h)
                    .clip_nonzero()
                    .end_path();
            }
            for line in &frame.lines {
                if let Some(ref row_box) = line.table_row {
                    let row_x = origin_x + frame.rect.x + line.x_offset;
                    let row_top_layout = frame.rect.y + line.baseline_y - line.height;
                    let row_h = row_box.rect.height;
                    let row_w = row_box.rect.width;
                    let row_top_pdf = origin_y + (page_h - row_top_layout);
                    let row_bot_pdf = origin_y + (page_h - (row_top_layout + row_h));

                    if row_box.rules != tok_core::model::TableRules::None {
                        content.set_line_width(0.5);
                        content.set_stroke_cmyk(0.0, 0.0, 0.0, 1.0);
                        if row_box.draw_top_rule {
                            content.move_to(row_x, row_top_pdf);
                            content.line_to(row_x + row_w, row_top_pdf);
                        }
                        content.move_to(row_x, row_bot_pdf);
                        content.line_to(row_x + row_w, row_bot_pdf);
                        if row_box.rules == tok_core::model::TableRules::All {
                            for &cx in &row_box.col_xs {
                                content.move_to(row_x + cx, row_top_pdf);
                                content.line_to(row_x + cx, row_bot_pdf);
                            }
                        }
                        content.stroke();
                    }

                    for cell in &row_box.cells {
                        for cell_line in &cell.lines {
                            let cell_base_y = origin_y
                                + (page_h - (row_top_layout + cell.rect.y + cell_line.baseline_y));
                            let cell_origin_x =
                                origin_x + frame.rect.x + line.x_offset + cell.rect.x;
                            if cell_line.glyphs.is_empty() {
                                continue;
                            }
                            let c_slots: Vec<usize> = cell_line
                                .fonts
                                .iter()
                                .map_while(|name| registry.by_family.get(name.as_str()).copied())
                                .collect();
                            let has_actual_text = !cell_line.text.trim().is_empty();
                            if has_actual_text {
                                Self::begin_actual_text(&mut content, &cell_line.text);
                            }
                            content.begin_text();
                            let mut c_writer = LineTextWriter::default();
                            let mut c_fake_bold = false;
                            let mut c_italic = false;
                            for g in &cell_line.glyphs {
                                let Some((slot, gid)) = glyph_target(
                                    cell_line,
                                    g,
                                    &c_slots,
                                    || registry.legacy,
                                    legacy_face,
                                ) else {
                                    continue;
                                };
                                let Some(font) = embedded.get(slot) else {
                                    continue;
                                };
                                let Some(cid) = font.cid(gid) else {
                                    continue;
                                };
                                let size = g.height;
                                if !(size.is_finite() && size > 0.0) {
                                    continue;
                                }
                                let gx = cell_origin_x + g.x;
                                if c_writer.pen.is_none() {
                                    let shear = if g.italic { 0.2125 } else { 0.0 };
                                    content.set_text_matrix([
                                        1.0,
                                        0.0,
                                        shear,
                                        1.0,
                                        gx,
                                        cell_base_y,
                                    ]);
                                    c_writer.pen = Some(gx);
                                    c_italic = g.italic;
                                } else if g.italic != c_italic {
                                    c_writer.flush(&mut content);
                                    let shear = if g.italic { 0.2125 } else { 0.0 };
                                    content.set_text_matrix([
                                        1.0,
                                        0.0,
                                        shear,
                                        1.0,
                                        gx,
                                        cell_base_y,
                                    ]);
                                    c_writer.pen = Some(gx);
                                    c_italic = g.italic;
                                }
                                let glyph_color = cell_line.color_of(g).unwrap_or(&default_black);
                                if *glyph_color != active_fill {
                                    c_writer.flush(&mut content);
                                    let is_black = Self::apply_fill_color(
                                        &mut content,
                                        glyph_color,
                                        color_profile,
                                        color_transform,
                                        spot_colors,
                                    );
                                    if is_black != active_overprint {
                                        content.set_parameters(Name(if is_black {
                                            b"GS_OP"
                                        } else {
                                            b"GS_Normal"
                                        }));
                                        active_overprint = is_black;
                                    }
                                    active_fill = glyph_color.clone();
                                }
                                if g.fake_bold != c_fake_bold {
                                    c_writer.flush(&mut content);
                                    if g.fake_bold {
                                        Self::apply_stroke_color(
                                            &mut content,
                                            glyph_color,
                                            color_profile,
                                            color_transform,
                                            spot_colors,
                                        );
                                        content.set_line_width((size * 0.03).max(0.15));
                                        content.set_text_rendering_mode(
                                            pdf_writer::types::TextRenderingMode::FillStroke,
                                        );
                                    } else {
                                        content.set_text_rendering_mode(
                                            pdf_writer::types::TextRenderingMode::Fill,
                                        );
                                    }
                                    c_fake_bold = g.fake_bold;
                                }
                                if c_writer.font != Some((slot, size)) {
                                    c_writer.flush(&mut content);
                                    content.set_font(Name(font.resource.as_bytes()), size);
                                    c_writer.font = Some((slot, size));
                                }
                                if c_writer.rise != g.y {
                                    c_writer.flush(&mut content);
                                    content.set_rise(g.y);
                                    c_writer.rise = g.y;
                                }
                                let adv = font
                                    .subset
                                    .cid_widths_1000
                                    .get(usize::from(cid))
                                    .copied()
                                    .unwrap_or(0.0);
                                c_writer.push(gx, cid, adv, size);
                            }
                            c_writer.flush(&mut content);
                            if c_writer.rise != 0.0 {
                                content.set_rise(0.0);
                            }
                            if c_fake_bold {
                                content.set_text_rendering_mode(
                                    pdf_writer::types::TextRenderingMode::Fill,
                                );
                            }
                            content.end_text();
                            if has_actual_text {
                                content.end_marked_content();
                            }
                        }
                    }
                    continue;
                }
                let base_y = origin_y + (page_h - (frame.rect.y + line.baseline_y));

                if line.glyphs.is_empty() {
                    // Text-only line: a single run at the line origin.
                    let Some(font) = registry.legacy.and_then(|slot| embedded.get(slot)) else {
                        continue;
                    };
                    let cids: Vec<u8> = line
                        .text
                        .chars()
                        .filter_map(|ch| legacy_face.glyph_index(ch))
                        .filter_map(|gid| font.cid(gid.0))
                        .flat_map(u16::to_be_bytes)
                        .collect();
                    if cids.is_empty() {
                        continue;
                    }
                    let line_color = line.colors.first().unwrap_or(&default_black);
                    if *line_color != active_fill {
                        let is_black = Self::apply_fill_color(
                            &mut content,
                            line_color,
                            color_profile,
                            color_transform,
                            spot_colors,
                        );
                        if is_black != active_overprint {
                            content.set_parameters(Name(if is_black {
                                b"GS_OP"
                            } else {
                                b"GS_Normal"
                            }));
                            active_overprint = is_black;
                        }
                        active_fill = line_color.clone();
                    }
                    let has_actual_text = !line.text.trim().is_empty();
                    if has_actual_text {
                        Self::begin_actual_text(&mut content, &line.text);
                    }
                    content.begin_text();
                    content.set_font(Name(font.resource.as_bytes()), line.height);
                    content.set_text_matrix([1.0, 0.0, 0.0, 1.0, origin_x + frame.rect.x, base_y]);
                    content.show(Str(&cids));
                    content.end_text();
                    if has_actual_text {
                        content.end_marked_content();
                    }
                    continue;
                }

                // Every family was registered in the collection pass.
                let line_slots: Vec<usize> = line
                    .fonts
                    .iter()
                    .map_while(|name| registry.by_family.get(name.as_str()).copied())
                    .collect();

                // One text object and one text matrix per line. Glyphs are
                // placed with TJ adjustments relative to the running pen, and
                // vertical mark offsets with the text rise, so the stream does
                // not need a matrix per glyph.
                let mut underlines: Vec<(f32, f32, f32, f32, Color)> = Vec::new();
                let mut active_fake_bold = false;
                let mut active_italic = false;
                let has_actual_text = !line.text.trim().is_empty();
                if has_actual_text {
                    Self::begin_actual_text(&mut content, &line.text);
                }
                content.begin_text();
                let mut writer = LineTextWriter::default();
                for g in &line.glyphs {
                    let Some((slot, gid)) =
                        glyph_target(line, g, &line_slots, || registry.legacy, legacy_face)
                    else {
                        continue;
                    };
                    let Some(font) = embedded.get(slot) else {
                        continue;
                    };
                    let Some(cid) = font.cid(gid) else {
                        continue;
                    };
                    let size = g.height;
                    if !(size.is_finite() && size > 0.0) {
                        continue;
                    }
                    let gx = origin_x + frame.rect.x + g.x;
                    if writer.pen.is_none() {
                        let shear = if g.italic { 0.2125 } else { 0.0 };
                        content.set_text_matrix([1.0, 0.0, shear, 1.0, gx, base_y]);
                        writer.pen = Some(gx);
                        active_italic = g.italic;
                    } else if g.italic != active_italic {
                        writer.flush(&mut content);
                        let shear = if g.italic { 0.2125 } else { 0.0 };
                        content.set_text_matrix([1.0, 0.0, shear, 1.0, gx, base_y]);
                        writer.pen = Some(gx);
                        active_italic = g.italic;
                    }
                    let glyph_color = line.color_of(g).unwrap_or(&default_black);
                    if *glyph_color != active_fill {
                        writer.flush(&mut content);
                        let is_black = Self::apply_fill_color(
                            &mut content,
                            glyph_color,
                            color_profile,
                            color_transform,
                            spot_colors,
                        );
                        if is_black != active_overprint {
                            content.set_parameters(Name(if is_black {
                                b"GS_OP"
                            } else {
                                b"GS_Normal"
                            }));
                            active_overprint = is_black;
                        }
                        active_fill = glyph_color.clone();
                        if active_fake_bold {
                            Self::apply_stroke_color(
                                &mut content,
                                glyph_color,
                                color_profile,
                                color_transform,
                                spot_colors,
                            );
                        }
                    }
                    if g.fake_bold != active_fake_bold {
                        writer.flush(&mut content);
                        if g.fake_bold {
                            Self::apply_stroke_color(
                                &mut content,
                                glyph_color,
                                color_profile,
                                color_transform,
                                spot_colors,
                            );
                            content.set_line_width((size * 0.03).max(0.15));
                            content.set_text_rendering_mode(
                                pdf_writer::types::TextRenderingMode::FillStroke,
                            );
                        } else {
                            content.set_text_rendering_mode(
                                pdf_writer::types::TextRenderingMode::Fill,
                            );
                        }
                        active_fake_bold = g.fake_bold;
                    }
                    if writer.font != Some((slot, size)) {
                        writer.flush(&mut content);
                        content.set_font(Name(font.resource.as_bytes()), size);
                        writer.font = Some((slot, size));
                    }
                    if writer.rise != g.y {
                        writer.flush(&mut content);
                        content.set_rise(g.y);
                        writer.rise = g.y;
                    }
                    if g.underline && g.width > 0.0 {
                        let uy = base_y - size * 0.12;
                        let thickness = (size * 0.06).max(0.4);
                        if let Some(last) = underlines.last_mut() {
                            if (last.1 - gx).abs() <= 0.5
                                && (last.2 - uy).abs() <= 0.2
                                && (last.3 - thickness).abs() <= 0.1
                                && last.4 == *glyph_color
                            {
                                last.1 = gx + g.width;
                            } else {
                                underlines.push((
                                    gx,
                                    gx + g.width,
                                    uy,
                                    thickness,
                                    glyph_color.clone(),
                                ));
                            }
                        } else {
                            underlines.push((gx, gx + g.width, uy, thickness, glyph_color.clone()));
                        }
                    }
                    let advance_1000 = font
                        .subset
                        .cid_widths_1000
                        .get(usize::from(cid))
                        .copied()
                        .unwrap_or(0.0);
                    if g.stretch > 0.0 && g.stretch.is_finite() {
                        // Justification Tier 2: draw the Ahalterm letter horizontally widened.
                        // The widening is the text matrix's x scale, applied from the glyph
                        // origin, so the layout advance (already in `g.width`) is untouched;
                        // the next glyph starts a fresh, unscaled matrix.
                        writer.flush(&mut content);
                        content.set_text_matrix([1.0 + g.stretch, 0.0, 0.0, 1.0, gx, base_y]);
                        writer.pen = Some(gx);
                        writer.push(gx, cid, advance_1000, size);
                        writer.flush(&mut content);
                        writer.pen = None;
                    } else {
                        writer.push(gx, cid, advance_1000, size);
                    }
                }
                writer.flush(&mut content);
                if active_fake_bold {
                    content.set_text_rendering_mode(pdf_writer::types::TextRenderingMode::Fill);
                }
                if writer.rise != 0.0 {
                    // Text rise is graphics state: do not leak it to the next line.
                    content.set_rise(0.0);
                }
                content.end_text();
                if has_actual_text {
                    content.end_marked_content();
                }

                for (x0, x1, uy, thickness, ucolor) in underlines {
                    content.set_line_width(thickness);
                    Self::apply_stroke_color(
                        &mut content,
                        &ucolor,
                        color_profile,
                        color_transform,
                        spot_colors,
                    );
                    content.move_to(x0, uy);
                    content.line_to(x1, uy);
                    content.stroke();
                }
            }
            if needs_frame_clip {
                content.restore_state();
            }
        }

        if let Some(rh) = visible_running_header(p_box) {
            let slot = registry
                .by_family
                .get(rh.font_family.as_str())
                .copied()
                .or(registry.legacy);
            let font = slot.and_then(|s| embedded.get(s).map(|f| (s, f)));
            if let Some((slot, font)) = font {
                let font_bytes = registry.slots[slot].data;
                let size = if rh.font_size_pt > 0.0 {
                    rh.font_size_pt
                } else {
                    10.0
                };
                let folio = if rh.folio_position != tok_core::header::HeaderFolioPosition::Omit {
                    rh.folio_text.trim()
                } else {
                    ""
                };
                let header_text = rh.text.trim();
                let (left, right) = if rh.right_x > rh.left_x {
                    (origin_x + rh.left_x, origin_x + rh.right_x)
                } else {
                    (origin_x, origin_x + p_box.dimensions.width)
                };
                let y = origin_y + page_h - rh.baseline_y;

                let draw_shaped = |content: &mut Content,
                                   run: &tok_typeset::shaper::ShapedRun,
                                   logical_text: &str,
                                   start_x: f32,
                                   base_y: f32| {
                    let mut pen_x = start_x;
                    if !logical_text.trim().is_empty() {
                        Self::begin_actual_text(content, logical_text);
                    }
                    content.begin_text();
                    content.set_font(Name(font.resource.as_bytes()), size);
                    for g in &run.glyphs {
                        if let Ok(gid) = u16::try_from(g.glyph_id) {
                            if let Some(cid) = font.cid(gid) {
                                let gx = pen_x + g.x_offset;
                                let gy = base_y + g.y_offset;
                                content.set_text_matrix([1.0, 0.0, 0.0, 1.0, gx, gy]);
                                content.show(Str(&cid.to_be_bytes()));
                            }
                        }
                        pen_x += g.x_advance;
                    }
                    content.end_text();
                    if !logical_text.trim().is_empty() {
                        content.end_marked_content();
                    }
                };

                if active_fill != default_black {
                    content.set_fill_cmyk(0.0, 0.0, 0.0, 1.0);
                    if !active_overprint {
                        content.set_parameters(Name(b"GS_OP"));
                    }
                    active_fill = default_black.clone();
                }

                if folio.is_empty()
                    || rh.folio_position == tok_core::header::HeaderFolioPosition::Centered
                {
                    let combined = if !folio.is_empty() && !header_text.is_empty() {
                        format!("{header_text} · {folio}")
                    } else if !header_text.is_empty() {
                        header_text.to_string()
                    } else {
                        folio.to_string()
                    };
                    if !combined.is_empty() {
                        let run = shape_running_header(font_bytes, &combined, size);
                        let start_x = (left + right - run.total_width_pt) * 0.5;
                        draw_shaped(&mut content, &run, &combined, start_x, y);
                    }
                } else {
                    if !header_text.is_empty() {
                        let run = shape_running_header(font_bytes, header_text, size);
                        let start_x = (left + right - run.total_width_pt) * 0.5;
                        draw_shaped(&mut content, &run, header_text, start_x, y);
                    }
                    let folio_run = shape_running_header(font_bytes, folio, size);
                    let folio_on_left = (rh.folio_position
                        == tok_core::header::HeaderFolioPosition::OuterMargin
                        && rh.is_recto)
                        || (rh.folio_position == tok_core::header::HeaderFolioPosition::InnerSpine
                            && !rh.is_recto);
                    let folio_x = if folio_on_left {
                        left
                    } else {
                        (right - folio_run.total_width_pt).max(left)
                    };
                    draw_shaped(&mut content, &folio_run, folio, folio_x, y);
                }
            }
        }

        // Draw page number folio if enabled (either via PdfExportOptions or PageNumberRenderSpec)
        let should_draw_folio = (draw_page_numbers || p_box.page_number_style.is_some())
            && !p_box.page_number_gematria.is_empty();
        if should_draw_folio {
            if active_fill != default_black {
                content.set_fill_cmyk(0.0, 0.0, 0.0, 1.0);
            }
            let resolved_slot = folio_slot.or(registry.legacy);
            let resolved_face = resolved_slot
                .and_then(|slot| registry.slots.get(slot))
                .and_then(|s| ttf_parser::Face::parse(s.data, s.face_index).ok());
            if let (Some(font), Some(folio_face)) = (
                resolved_slot.and_then(|slot| embedded.get(slot)),
                resolved_face,
            ) {
                let style_spec = p_box.page_number_style.as_ref();
                let folio_font_size = style_spec.map(|s| s.font_size_pt.max(6.0)).unwrap_or(10.0);
                // Each glyph with its advance, in logical (reading) order.
                let glyphs: Vec<(u16, f32)> = p_box
                    .page_number_gematria
                    .chars()
                    .filter_map(|ch| folio_face.glyph_index(ch))
                    .filter_map(|gid| font.cid(gid.0))
                    .map(|cid| {
                        let adv = font
                            .subset
                            .cid_widths_1000
                            .get(usize::from(cid))
                            .copied()
                            .unwrap_or(500.0);
                        (cid, adv / 1000.0 * folio_font_size)
                    })
                    .collect();
                if !glyphs.is_empty() {
                    let total_width: f32 = glyphs.iter().map(|(_, adv)| *adv).sum();
                    let (left_x, folio_y) = if let Some(spec) = style_spec {
                        if spec.embed_in_ornament {
                            if let Some(ref orn_rect) = spec.ornament_rect {
                                let cx =
                                    origin_x + orn_rect.x + (orn_rect.width - total_width) / 2.0;
                                // Convert top-down orn_rect.y to PDF bottom-up y, centering text vertically.
                                let cy = origin_y + (page_h - (orn_rect.y + orn_rect.height / 2.0))
                                    - folio_font_size * 0.35;
                                (cx, cy)
                            } else {
                                (
                                    origin_x + (p_box.dimensions.width - total_width) / 2.0,
                                    origin_y + 25.0,
                                )
                            }
                        } else {
                            let is_top =
                                spec.placement == "top-center" || spec.placement == "top-outer";
                            let is_outer =
                                spec.placement == "top-outer" || spec.placement == "bottom-outer";
                            let is_right_page = p_box.page_index % 2 == 1;
                            let x = if !is_outer {
                                origin_x + (p_box.dimensions.width - total_width) / 2.0
                            } else if is_right_page {
                                origin_x + (p_box.dimensions.width - 22.0 - total_width).max(0.0)
                            } else {
                                origin_x + 22.0
                            };
                            let y = if is_top {
                                origin_y + page_h - 16.0 - folio_font_size
                            } else {
                                origin_y + 25.0
                            };
                            (x, y)
                        }
                    } else {
                        (
                            origin_x + (p_box.dimensions.width - total_width) / 2.0,
                            origin_y + 25.0,
                        )
                    };
                    // A Hebrew numeral (e.g. "י״א") reads right to left. The glyphs stay in
                    // logical order in the stream, so copy and search give the right text, and
                    // each one is placed explicitly so the geresh and gershayim land on the left.
                    let is_rtl = p_box
                        .page_number_gematria
                        .chars()
                        .any(|ch| ('\u{0590}'..='\u{05FF}').contains(&ch));
                    let mut pen_x = if is_rtl { left_x + total_width } else { left_x };
                    Self::begin_actual_text(&mut content, &p_box.page_number_gematria);
                    content.begin_text();
                    content.set_font(Name(font.resource.as_bytes()), folio_font_size);
                    for (cid, adv) in &glyphs {
                        if is_rtl {
                            pen_x -= *adv;
                        }
                        content.set_text_matrix([1.0, 0.0, 0.0, 1.0, pen_x, folio_y]);
                        content.show(Str(&cid.to_be_bytes()));
                        if !is_rtl {
                            pen_x += *adv;
                        }
                    }
                    content.end_text();
                    content.end_marked_content();
                }
            }
        }

        content.finish()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use tok_core::id::FractionalIndex;
    use tok_core::model::ParagraphNode;
    use tok_typeset::engine::{TypesettingEngine, TypesettingEngineConfig};
    use tok_typeset::geometry::TextFrameBox;

    fn page_with(lines: Vec<LineBox>) -> PageLayoutBox {
        PageLayoutBox {
            page_index: 0,
            page_number_gematria: "א׳".to_string(),
            dimensions: PhysicalRect::a4_portrait(),
            frames: vec![TextFrameBox {
                frame_id: "frame_1".to_string(),
                flow_id: "main".to_string(),
                rect: PhysicalRect::new(50.0, 50.0, 400.0, 600.0),
                lines,
            }],
            break_token: None,
            is_blank: false,
            ..Default::default()
        }
    }

    fn typeset(text: &str, family: &str) -> Vec<LineBox> {
        let engine = TypesettingEngine::new(TypesettingEngineConfig::default());
        let para = ParagraphNode::new(FractionalIndex::initial(), "default-body", text);
        engine.typeset_paragraph_with_font(&para, family, 400.0, 12.0, 16.0)
    }

    fn count(haystack: &[u8], needle: &[u8]) -> usize {
        haystack
            .windows(needle.len())
            .filter(|w| *w == needle)
            .count()
    }

    fn decompress_flate_streams(pdf_bytes: &[u8]) -> Vec<Vec<u8>> {
        let mut results = Vec::new();
        let stream_tag = b"stream\n";
        let endstream_tag = b"\nendstream";
        let mut offset = 0;
        while let Some(start_rel) = pdf_bytes[offset..]
            .windows(stream_tag.len())
            .position(|w| w == stream_tag)
        {
            let start = offset + start_rel + stream_tag.len();
            if let Some(end_rel) = pdf_bytes[start..]
                .windows(endstream_tag.len())
                .position(|w| w == endstream_tag)
            {
                let stream_data = &pdf_bytes[start..start + end_rel];
                if let Ok(decomp) = miniz_oxide::inflate::decompress_to_vec_zlib(stream_data) {
                    results.push(decomp);
                } else {
                    results.push(stream_data.to_vec());
                }
                offset = start + end_rel + endstream_tag.len();
            } else {
                break;
            }
        }
        results
    }

    #[test]
    fn test_pdf_export_structure() {
        let line = LineBox {
            line_index: 0,
            paragraph_id: None,
            baseline_y: 20.0,
            height: 14.5,
            width: 300.0,
            x_offset: 0.0,
            is_drop_cap: false,
            glyphs: Vec::new(),
            text: "שלום עולם".to_string(),
            is_rtl: true,
            fonts: Vec::new(),
            ..Default::default()
        };

        let bytes =
            PdfPrePressEngine::export_pdf(&[page_with(vec![line])], &PdfExportOptions::default())
                .unwrap();

        assert!(!bytes.is_empty());
        let s = String::from_utf8_lossy(&bytes);
        assert!(s.starts_with("%PDF-1.3"));
        assert!(s.contains("GTS_PDFX"));
        assert!(s.contains("/GTS_PDFXConformance (PDF/X-1a:2001)"));
        assert!(s.contains("/Trapped /False"));
        assert!(s.contains("/ID ["));
        assert!(s.contains("/TrimBox"));
        assert!(s.contains("/BleedBox"));
        assert!(s.contains("FOGRA39"));
        assert!(s.contains("/Type0"), "Must embed Type 0 font");
        assert!(s.contains("/CIDFontType2"), "Must embed CIDFont Type 2");
        assert!(s.contains("/FontDescriptor"), "Must embed FontDescriptor");
        assert!(s.contains("/Identity-H"), "Must use Identity-H encoding");
        assert!(
            s.contains("/Filter /FlateDecode"),
            "Must use FlateDecode compression"
        );
        let decompressed = decompress_flate_streams(&bytes);
        let bt_count: usize = decompressed.iter().map(|st| count(st, b"BT\n")).sum();
        assert_eq!(bt_count, 1);
    }

    #[test]
    fn running_header_is_drawn() {
        let lines = typeset("מֵאֵימָתַי קוֹרִין אֶת שְׁמַע בְּעַרְבִית?", "Noto Serif Hebrew");
        let plain = PdfExportOptions {
            compress_streams: false,
            ..PdfExportOptions::default()
        };
        let without = PdfPrePressEngine::export_pdf(&[page_with(lines.clone())], &plain).unwrap();
        let mut page = page_with(lines);
        page.running_header = Some(tok_typeset::geometry::RunningHeaderBox {
            text: "פרק ראשון (12)".to_string(),
            folio_text: String::new(),
            is_recto: true,
            folio_position: tok_core::header::HeaderFolioPosition::Omit,
            suppressed: false,
            height_pt: 18.0,
            baseline_y: 36.0,
            left_x: 50.0,
            right_x: 450.0,
            font_size_pt: 11.0,
            font_family: "Noto Serif Hebrew".to_string(),
        });
        let with = PdfPrePressEngine::export_pdf(&[page], &plain).unwrap();
        if let Ok(path) = std::env::var("TOK_HEADER_PDF") {
            std::fs::write(path, &with).unwrap();
        }
        let count = |b: &[u8]| String::from_utf8_lossy(b).matches(" Tm").count();
        assert!(count(&with) > count(&without));
    }

    #[test]
    fn test_pdf_export_with_typeset_glyphs() {
        let lines = typeset("מֵאֵימָתַי קוֹרִין אֶת שְׁמַע בְּעַרְבִית?", "Noto Serif Hebrew");
        assert!(!lines.is_empty());
        assert!(!lines[0].glyphs.is_empty());

        let bytes =
            PdfPrePressEngine::export_pdf(&[page_with(lines)], &PdfExportOptions::default())
                .unwrap();
        assert!(!bytes.is_empty());
        let s = String::from_utf8_lossy(&bytes);
        assert!(s.contains("/CIDToGIDMap"));
        assert!(s.contains("/ToUnicode"));
    }

    /// Regression: glyph ids shaped with David Libre (the style default, and
    /// the fallback for punctuation/Latin) were drawn with Noto Serif Hebrew.
    #[test]
    fn each_layout_font_is_embedded() {
        let mut lines = typeset("שלום עולם", "David CLM");
        lines.extend(typeset("שלום עולם", "Noto Serif Hebrew"));
        let bytes =
            PdfPrePressEngine::export_pdf(&[page_with(lines)], &PdfExportOptions::default())
                .unwrap();
        assert_eq!(count(&bytes, b"/Subtype /Type0"), 2);
        let s = String::from_utf8_lossy(&bytes);
        assert!(s.contains("+DavidLibre"), "David Libre must be embedded");
        assert!(s.contains("+NotoSerifHebrew"), "Noto must be embedded");
        assert!(s.contains("/F1 ") && s.contains("/F2 "));
    }

    #[test]
    fn ui_fonts_are_embedded_with_cantillation_fallback() {
        let mut lines = typeset("מֵאֵימָתַי קוֹרִין", "Frank Ruhl Libre");
        lines.extend(typeset("רַשִׁ״י", "Rashi"));
        lines.extend(typeset("בְּרֵאשִׁ֖ית", "Frank Ruhl Libre"));
        let bytes =
            PdfPrePressEngine::export_pdf(&[page_with(lines)], &PdfExportOptions::default())
                .unwrap();
        let s = String::from_utf8_lossy(&bytes);
        assert!(
            s.contains("+FrankRuhlLibre"),
            "Frank Ruhl Libre must be embedded"
        );
        assert!(
            s.contains("+NotoRashiHebrew"),
            "Noto Rashi Hebrew must be embedded"
        );
        assert!(
            s.contains("+NotoSerifHebrew"),
            "cantillation must fall back to Noto Serif Hebrew"
        );
        assert_eq!(count(&bytes, b"/Subtype /Type0"), 3);
    }

    #[test]
    fn bold_face_is_embedded_as_its_own_font() {
        let mut lines = typeset("מֵאֵימָתַי קוֹרִין", "Frank Ruhl Libre");
        lines.extend(typeset("מֵאֵימָתַי קוֹרִין", "Frank Ruhl Libre Bold"));
        let bytes =
            PdfPrePressEngine::export_pdf(&[page_with(lines)], &PdfExportOptions::default())
                .unwrap();
        let s = String::from_utf8_lossy(&bytes);
        assert!(s.contains("+FrankRuhlLibre-Regular"));
        assert!(s.contains("+FrankRuhlLibre-Bold"));
        assert_eq!(count(&bytes, b"/Subtype /Type0"), 2);
    }

    #[test]
    fn unknown_layout_font_is_an_error() {
        let mut lines = typeset("שלום", "Noto Serif Hebrew");
        lines[0].fonts = vec!["No Such Font".to_string()];
        let result =
            PdfPrePressEngine::export_pdf(&[page_with(lines)], &PdfExportOptions::default());
        assert!(matches!(result, Err(PdfError::MissingFont(_))));
    }

    /// Regression: invalid `custom_font_data` panicked inside the exporter.
    #[test]
    fn invalid_custom_font_is_an_error_not_a_panic() {
        let options = PdfExportOptions {
            custom_font_data: Some(b"definitely not a font".to_vec()),
            ..Default::default()
        };
        let result = PdfPrePressEngine::export_pdf(&[], &options);
        assert!(matches!(result, Err(PdfError::FontEmbedding { .. })));
    }

    #[test]
    fn oversized_and_unknown_glyphs_are_skipped() {
        let glyph = |id: u32, font_index: u16, ch: char| GlyphBox {
            glyph_id: id,
            cluster: 0,
            x: 0.0,
            y: 0.0,
            width: 5.0,
            height: 12.0,
            character: Some(ch),
            font_index,
            ..Default::default()
        };
        let line = LineBox {
            line_index: 0,
            paragraph_id: None,
            baseline_y: 20.0,
            height: 14.5,
            width: 10.0,
            x_offset: 0.0,
            is_drop_cap: false,
            glyphs: vec![
                glyph(70_000, 0, 'x'),
                glyph(0x05D0, tok_typeset::geometry::UNKNOWN_FONT, 'א'),
            ],
            text: "xא".to_string(),
            is_rtl: true,
            fonts: vec!["Noto Serif Hebrew".to_string()],
            ..Default::default()
        };
        let bytes =
            PdfPrePressEngine::export_pdf(&[page_with(vec![line])], &PdfExportOptions::default())
                .unwrap();
        assert!(bytes.starts_with(b"%PDF-"));
        // The heuristic glyph is drawn through the legacy font by character.
        // Ignore embedded font/resource streams: their binary bytes may contain
        // the byte sequence "TJ" even though it is not a PDF text operator.
        let decompressed = decompress_flate_streams(&bytes);
        // A PDF content stream starts its text object with the BT operator.
        // Do not require a particular newline after ET: pdf-writer may serialize
        // the closing operator with different whitespace.
        let text_streams = decompressed
            .iter()
            .filter(|stream| stream.windows(3).any(|window| window == b"BT\n"));
        let tj_count: usize = text_streams.map(|stream| count(stream, b"TJ")).sum();
        assert_eq!(
            tj_count, 1,
            "Expected exactly one text-show operator for the supported fallback glyph"
        );
    }

    #[test]
    fn export_is_deterministic_and_text_objects_are_per_line() {
        let lines = typeset(
            "בְּרֵאשִׁית בָּרָא אֱלֹהִים אֵת הַשָּׁמַיִם וְאֵת הָאָרֶץ TypesetOK 2026",
            "Noto Serif Hebrew",
        );
        let n_lines = lines.len();
        let pages = [page_with(lines)];
        let a = PdfPrePressEngine::export_pdf(&pages, &PdfExportOptions::default()).unwrap();
        let b = PdfPrePressEngine::export_pdf(&pages, &PdfExportOptions::default()).unwrap();
        assert_eq!(a, b);
        let decompressed = decompress_flate_streams(&a);
        let bt_count: usize = decompressed.iter().map(|st| count(st, b"BT\n")).sum();
        assert_eq!(bt_count, n_lines);
    }

    #[test]
    fn pdf_x4_header() {
        let options = PdfExportOptions {
            standard: PdfXStandard::PdfX4,
            ..Default::default()
        };
        let bytes = PdfPrePressEngine::export_pdf(&[], &options).unwrap();
        assert!(bytes.starts_with(b"%PDF-1.6"));
        assert!(String::from_utf8_lossy(&bytes).contains("/GTS_PDFXVersion (PDF/X-4)"));
    }

    #[test]
    fn test_parse_pdf_date() {
        let d = parse_pdf_date("2026-10-04T20:14:37Z").unwrap();
        let mut buf = Vec::new();
        pdf_writer::Primitive::write(d, &mut buf);
        assert_eq!(std::str::from_utf8(&buf).unwrap(), "(D:20261004201437Z)");

        let d_tz = parse_pdf_date("2026-10-04T20:14:37+02:00").unwrap();
        let mut buf_tz = Vec::new();
        pdf_writer::Primitive::write(d_tz, &mut buf_tz);
        assert_eq!(
            std::str::from_utf8(&buf_tz).unwrap(),
            "(D:20261004201437+02'00)"
        );

        let d_pdf = parse_pdf_date("D:20261004201437Z").unwrap();
        assert_eq!(d, d_pdf);
    }

    #[test]
    fn test_pdf_export_manifest_dates() {
        let options = PdfExportOptions {
            creation_date: Some("2026-10-04T20:14:37Z".to_string()),
            mod_date: Some("2026-10-04T22:30:00Z".to_string()),
            ..Default::default()
        };
        let bytes = PdfPrePressEngine::export_pdf(&[], &options).unwrap();
        let s = String::from_utf8_lossy(&bytes);
        assert!(s.contains("/CreationDate (D:20261004201437Z)"));
        assert!(s.contains("/ModDate (D:20261004223000Z)"));
    }

    #[test]
    fn test_flate_compression_reduces_size() {
        let lines = typeset(
            "בְּרֵאשִׁית בָּרָא אֱלֹהִים אֵת הַשָּׁמַיִם וְאֵת הָאָרֶץ TypesetOK 2026",
            "Noto Serif Hebrew",
        );
        let pages = [page_with(lines)];
        let uncompressed = PdfPrePressEngine::export_pdf(
            &pages,
            &PdfExportOptions {
                compress_streams: false,
                ..Default::default()
            },
        )
        .unwrap();
        let compressed = PdfPrePressEngine::export_pdf(
            &pages,
            &PdfExportOptions {
                compress_streams: true,
                ..Default::default()
            },
        )
        .unwrap();

        assert!(
            compressed.len() < uncompressed.len(),
            "Compressed PDF ({} bytes) must be smaller than uncompressed ({} bytes)",
            compressed.len(),
            uncompressed.len()
        );
        let s_comp = String::from_utf8_lossy(&compressed);
        let s_uncomp = String::from_utf8_lossy(&uncompressed);
        assert!(s_comp.contains("/Filter /FlateDecode"));
        assert!(!s_uncomp.contains("/Filter /FlateDecode"));
    }

    #[test]
    fn test_pdf_export_all_page_number_styles_render_glyphs() {
        let styles = ["12", "ב.", "ב:", "XIV", "xiv", "קמה", "קמ״ה"];
        for num in styles {
            let lines = typeset("בדיקת מספור עמוד", "Frank Ruhl Libre");
            let mut p = page_with(lines);
            p.page_number_gematria = num.to_string();
            let options = PdfExportOptions {
                draw_page_numbers: true,
                ..Default::default()
            };
            let bytes = PdfPrePressEngine::export_pdf(&[p], &options).unwrap();
            let decompressed = decompress_flate_streams(&bytes);
            let bt_count: usize = decompressed.iter().map(|st| count(st, b"BT\n")).sum();
            assert!(
                bt_count >= 2,
                "Folio style '{}' must render its glyphs (expected >=2 BT blocks, got {})",
                num,
                bt_count
            );
        }
    }
    #[test]
    fn test_pdf_export_with_gematria_folio() {
        let lines = typeset("בדיקת מספר עמוד עברי", "Noto Serif Hebrew");
        let mut p = page_with(lines);
        p.page_number_gematria = "קמ״ה".to_string();

        let options = PdfExportOptions {
            draw_page_numbers: true,
            ..Default::default()
        };

        let bytes = PdfPrePressEngine::export_pdf(&[p], &options).unwrap();
        assert!(!bytes.is_empty());
        let decompressed = decompress_flate_streams(&bytes);
        // Expect at least 2 text objects: 1 for content line, 1 for folio
        let bt_count: usize = decompressed.iter().map(|st| count(st, b"BT\n")).sum();
        assert!(
            bt_count >= 2,
            "Must contain at least 2 text objects including folio, got {}",
            bt_count
        );
    }

    #[test]
    fn test_pdf_icc_output_intent_and_multi_apparatus_separator_rules() {
        use tok_typeset::geometry::{PhysicalRect, TextFrameBox};

        let line_main = typeset(
            "טקסט ראשי בעמוד עם שני מדורי הערות שוליים",
            "Noto Serif Hebrew",
        );
        let line_app1 = typeset("א. מקור ראשון במדור מקורות וציונים", "Noto Serif Hebrew");
        let line_app2 = typeset("1. ביאור ארוך במדור ביאורים והרחבות", "Noto Serif Hebrew");

        let page = PageLayoutBox {
            page_index: 0,
            page_number_gematria: "א".to_string(),
            dimensions: PhysicalRect::new(0.0, 0.0, 481.89, 680.31),
            frames: vec![
                TextFrameBox {
                    frame_id: "frame_0_main".to_string(),
                    flow_id: "main".to_string(),
                    rect: PhysicalRect::new(42.52, 51.02, 382.68, 420.0),
                    lines: line_main,
                },
                TextFrameBox {
                    frame_id: "frame_0_footnote_notes".to_string(),
                    flow_id: "notes".to_string(),
                    rect: PhysicalRect::new(42.52, 480.0, 382.68, 55.0),
                    lines: line_app1,
                },
                TextFrameBox {
                    frame_id: "frame_0_footnote_biurim".to_string(),
                    flow_id: "biurim".to_string(),
                    rect: PhysicalRect::new(42.52, 545.0, 382.68, 70.0),
                    lines: line_app2,
                },
            ],
            break_token: None,
            is_blank: false,
            ..Default::default()
        };

        let options = PdfExportOptions {
            standard: PdfXStandard::PdfX4,
            color_profile: IccProfileId::Gracol2013,
            draw_registration_marks: true,
            compress_streams: false,
            ..Default::default()
        };

        let bytes = PdfPrePressEngine::export_pdf(&[page], &options).unwrap();
        let s = String::from_utf8_lossy(&bytes);
        assert!(
            s.contains("/DestOutputProfile"),
            "Must embed DestOutputProfile ICC stream"
        );
        assert!(
            s.contains("/N 4"),
            "ICC stream must specify N=4 CMYK components"
        );
        assert!(
            s.contains("GRACoL 2013"),
            "Must embed GRACoL 2013 OutputIntent info"
        );
        assert!(
            s.contains("TypesetOK Generic CMYK (CGATS TR 016)")
                && !s.contains("http://www.color.org"),
            "Builtin synthetic GRACoL profile must declare a custom identifier and omit color.org registry"
        );
        assert!(
            s.contains("/Metadata") && s.contains("<pdfxid:GTS_PDFXVersion>PDF/X-4<"),
            "PDF/X-4 must carry an XMP packet with the PDF/X version"
        );
        assert!(
            s.contains("<xmpMM:DocumentID>uuid:"),
            "PDF/X-4 XMP must carry a DocumentID"
        );
        // Both separator line widths (0.5 w for primary apparatus, 0.35 w for secondary apparatus)
        assert!(
            s.contains("0.5 w"),
            "Must draw primary footnote separator rule"
        );
        assert!(
            s.contains("0.35 w"),
            "Must draw inter-apparatus separator rule"
        );
    }

    #[test]
    fn test_pdf_export_blank_verso_page_has_no_text_streams_but_retains_crop_marks() {
        let lines = typeset("שלום עולם", "Noto Serif Hebrew");
        let page1 = PageLayoutBox {
            page_index: 0,
            page_number_gematria: "א׳".to_string(),
            dimensions: PhysicalRect::a4_portrait(),
            frames: vec![TextFrameBox {
                frame_id: "main_0".to_string(),
                flow_id: "main".to_string(),
                rect: PhysicalRect::new(42.52, 42.52, 382.68, 500.0),
                lines,
            }],
            break_token: None,
            is_blank: false,
            ..Default::default()
        };
        let page2_blank = PageLayoutBox {
            page_index: 1,
            page_number_gematria: "ב׳".to_string(),
            dimensions: PhysicalRect::a4_portrait(),
            frames: Vec::new(),
            break_token: None,
            is_blank: true,
            ..Default::default()
        };

        let options = PdfExportOptions {
            standard: PdfXStandard::PdfX4,
            draw_registration_marks: true,
            compress_streams: false,
            ..Default::default()
        };

        let bytes = PdfPrePressEngine::export_pdf(&[page1, page2_blank], &options).unwrap();
        let s = String::from_utf8_lossy(&bytes);
        // Both pages must be present in the PDF page tree
        let page_count = s.matches("/Type /Page\n").count() + s.matches("/Type /Page\r").count();
        assert_eq!(
            page_count, 2,
            "PDF page tree must contain exactly 2 pages (recto + blank verso)"
        );
        // Only page 1 has text stream (BT ... ET)
        let bt_count = s.matches("BT\n").count() + s.matches("BT\r").count();
        assert_eq!(bt_count, 1, "Only non-blank page must have a text block");
        // Registration marks (e.g. crop mark path commands 'm' and 'l') should be drawn
        assert!(
            s.contains(" m\n") || s.contains(" l\n"),
            "Must contain crop mark vector paths"
        );
    }

    #[test]
    fn xmp_helpers_escape_text_and_normalise_dates_and_ids() {
        assert_eq!(
            xml_escape("a & b <c> \"d\" 'e'"),
            "a &amp; b &lt;c&gt; &quot;d&quot; &apos;e&apos;"
        );
        assert_eq!(xml_escape("a\u{1}b"), "ab");
        assert_eq!(xmp_date("2026-03-04"), "2026-03-04T00:00:00Z");
        assert_eq!(xmp_date("2026-03-04T05:06:07Z"), "2026-03-04T05:06:07Z");
        assert_eq!(xmp_date("2026-03-04 05:06:07"), "2026-03-04T05:06:07Z");
        assert_eq!(
            xmp_date("2026-03-04T05:06:07+02:00"),
            "2026-03-04T05:06:07+02:00"
        );
        assert_eq!(xmp_date("D:20260304050607"), "2026-03-04T05:06:07Z");
        assert_eq!(xmp_date("not a date"), "2026-01-01T00:00:00Z");
        let id: Vec<u8> = (0u8..16).collect();
        assert_eq!(uuid_urn(&id), "uuid:00010203-0405-0607-0809-0a0b0c0d0e0f");
    }

    #[test]
    fn pdf_x4_xmp_matches_the_info_dictionary_and_escapes_the_title() {
        let options = PdfExportOptions {
            standard: PdfXStandard::PdfX4,
            title: "A & B <ספר>".to_string(),
            compress_streams: false,
            creation_date: Some("2026-05-06T07:08:09Z".to_string()),
            ..Default::default()
        };
        let bytes = PdfPrePressEngine::export_pdf(&[], &options).unwrap();
        let s = String::from_utf8_lossy(&bytes);
        let title_xml = "<rdf:li xml:lang=\"x-default\">A &amp; B &lt;ספר&gt;</rdf:li>";
        let created_xml = "<xmp:CreateDate>2026-05-06T07:08:09Z</xmp:CreateDate>";
        assert!(s.contains(title_xml));
        assert!(s.contains(created_xml));
        assert!(s.contains("<pdf:Trapped>False</pdf:Trapped>"));
        assert!(s.contains("/Subtype /XML"));
    }

    #[test]
    fn pdf_x1a_has_no_xmp_metadata() {
        let options = PdfExportOptions {
            standard: PdfXStandard::PdfX1a2001,
            compress_streams: false,
            ..Default::default()
        };
        let bytes = PdfPrePressEngine::export_pdf(&[], &options).unwrap();
        let s = String::from_utf8_lossy(&bytes);
        assert!(!s.contains("xpacket") && !s.contains("/Metadata"));
    }

    #[test]
    fn blank_title_falls_back_to_non_empty_pdfx_title() {
        for standard in [PdfXStandard::PdfX1a2001, PdfXStandard::PdfX4] {
            let options = PdfExportOptions {
                standard,
                title: "   ".to_string(),
                compress_streams: false,
                ..Default::default()
            };
            let bytes = PdfPrePressEngine::export_pdf(&[], &options).unwrap();
            let s = String::from_utf8_lossy(&bytes);
            assert!(
                s.contains("/Title") && !s.contains("/Title ()"),
                "PDF/X Info /Title must not be empty"
            );
        }
    }

    #[test]
    fn typeset_and_pdf_emit_managed_cmyk_and_visual_runs() {
        use tok_core::id::FractionalIndex;
        use tok_core::model::{DocumentRoot, ParagraphNode};
        use tok_core::spans::TextSpan;
        use tok_core::styles::CharacterFormat;
        use tok_typeset::engine::{TypesettingEngine, TypesettingEngineConfig};

        let mut doc = DocumentRoot::new("Color Pipeline Test");
        let mut para = ParagraphNode::new(FractionalIndex::initial(), "body", "שלום עולם");
        para.spans = vec![
            TextSpan::new(
                0,
                4,
                CharacterFormat {
                    color: Some(Color::Rgb {
                        r: 0.86,
                        g: 0.08,
                        b: 0.08,
                    }),
                    underline: Some(true),
                    ..Default::default()
                },
            ),
            TextSpan::new(
                5,
                9,
                CharacterFormat {
                    color: Some(Color::DeviceCmyk {
                        c: 0.0,
                        m: 0.5,
                        y: 0.5,
                        k: 0.2,
                    }),
                    ..Default::default()
                },
            ),
        ];
        doc.sections[0].flows[0].paragraphs = vec![para];

        let engine = TypesettingEngine::new(TypesettingEngineConfig::default());
        let pages = engine.typeset_document(&doc);
        assert!(!pages.is_empty());
        let first_line = &pages[0].frames[0].lines[0];
        assert!(
            first_line.colors.len() >= 2,
            "LineBox should carry distinct span colors: {:?}",
            first_line.colors
        );
        assert!(
            !first_line.visual_runs.is_empty(),
            "LineBox must include explicit VisualLineRun entries"
        );
        assert!(first_line.visual_runs.iter().any(|r| r.underline));
        assert!(first_line.glyphs.iter().any(|g| g.underline));

        let pdf_bytes = PdfPrePressEngine::export_pdf(
            &pages,
            &PdfExportOptions {
                compress_streams: false,
                ..Default::default()
            },
        )
        .unwrap();
        let pdf_str = String::from_utf8_lossy(&pdf_bytes);
        assert!(
            pdf_str.contains(" k\n") || pdf_str.contains(" k "),
            "Expected DeviceCMYK fill color operator 'k' in PDF stream"
        );
        assert!(
            !pdf_str.contains(" rg\n") && !pdf_str.contains(" RG\n"),
            "PDF/X must never emit DeviceRGB fill/stroke operators"
        );
    }

    #[test]
    fn spot_color_emits_separation_colorspace_and_scn_operators() {
        let spot = Color::Spot {
            name: "PANTONE 186 C".to_string(),
            tint: 1.0,
            fallback_cmyk: (0.0, 1.0, 0.81, 0.04),
        };
        let glyph = GlyphBox {
            glyph_id: 2,
            cluster: 0,
            x: 10.0,
            y: 0.0,
            width: 8.0,
            height: 12.0,
            character: Some('א'),
            font_index: 0,
            color_index: 1,
            underline: true,
            italic: false,
            fake_bold: false,
            stretch: 0.0,
        };
        let line = LineBox {
            line_index: 0,
            paragraph_id: None,
            baseline_y: 24.0,
            height: 16.0,
            width: 120.0,
            x_offset: 0.0,
            is_drop_cap: false,
            glyphs: vec![glyph],
            text: "א".to_string(),
            is_rtl: true,
            fonts: vec!["Noto Serif Hebrew".to_string()],
            colors: vec![Color::default(), spot],
            ..Default::default()
        };
        let page = page_with(vec![line]);
        let pdf_bytes = PdfPrePressEngine::export_pdf(
            &[page],
            &PdfExportOptions {
                compress_streams: false,
                ..Default::default()
            },
        )
        .unwrap();
        let pdf_str = String::from_utf8_lossy(&pdf_bytes);
        assert!(
            pdf_str.contains("/Separation"),
            "Expected /Separation color space for Spot ink"
        );
        assert!(
            pdf_str.contains(" cs") && pdf_str.contains(" scn"),
            "Expected 'cs' and 'scn' Spot color selection operators"
        );
        assert!(
            pdf_str.contains(" CS") && pdf_str.contains(" SCN"),
            "Expected 'CS' and 'SCN' Spot stroke color selection operators for underline"
        );
    }

    #[test]
    fn embedded_png_and_builtin_ornament_render_in_pdfx() {
        use tok_typeset::geometry::{PlacedImageBox, PlacedOrnamentBox};

        // Valid minimal 1x1 RGBA PNG
        let mut png = vec![0x89, b'P', b'N', b'G', 0x0D, 0x0A, 0x1A, 0x0A];
        let crc = |d: &[u8]| -> u32 {
            let mut c = 0xFFFFFFFFu32;
            for &b in d {
                c ^= b as u32;
                for _ in 0..8 {
                    c = (c >> 1) ^ (0xEDB88320 & (c & 1).wrapping_neg());
                }
            }
            !c
        };
        let chunk = |dst: &mut Vec<u8>, tag: &[u8; 4], data: &[u8]| {
            dst.extend_from_slice(&(data.len() as u32).to_be_bytes());
            dst.extend_from_slice(tag);
            dst.extend_from_slice(data);
            let mut buf = tag.to_vec();
            buf.extend_from_slice(data);
            dst.extend_from_slice(&crc(&buf).to_be_bytes());
        };
        chunk(&mut png, b"IHDR", &[0, 0, 0, 1, 0, 0, 0, 1, 8, 6, 0, 0, 0]);
        let idat = miniz_oxide::deflate::compress_to_vec_zlib(&[0, 200, 40, 20, 128], 6);
        chunk(&mut png, b"IDAT", &idat);
        chunk(&mut png, b"IEND", &[]);

        let mut page = page_with(Vec::new());
        page.images.push(PlacedImageBox {
            asset_path: "images/cover.png".to_string(),
            rect: PhysicalRect::new(80.0, 100.0, 100.0, 100.0),
            intrinsic_width_px: 1,
            intrinsic_height_px: 1,
            effective_dpi_x: 0.72,
            effective_dpi_y: 0.72,
            paragraph_id: None,
            wrap_mode: tok_core::model::ImageWrapMode::default(),
            standoff_pt: 0.0,
            rotation_deg: 0.0,
            crop: None,
            border: None,
            opacity: 1.0,
        });
        page.ornaments.push(PlacedOrnamentBox {
            ornament_id: "crown_torah".to_string(),
            asset_path: None,
            rect: PhysicalRect::new(100.0, 220.0, 96.0, 32.0),
            color: Color::default(),
        });

        let mut assets = BTreeMap::new();
        assets.insert("images/cover.png".to_string(), png);

        let opts_x1a = PdfExportOptions {
            standard: PdfXStandard::PdfX1a2001,
            compress_streams: false,
            image_assets: assets.clone(),
            ..Default::default()
        };
        let bytes_x1a = PdfPrePressEngine::export_pdf(&[page.clone()], &opts_x1a).unwrap();
        let s_x1a = String::from_utf8_lossy(&bytes_x1a);
        assert!(s_x1a.contains("/Subtype /Image"));
        assert!(s_x1a.contains("/Im1 Do"));
        assert!(s_x1a.contains("/DeviceCMYK"));
        assert!(!s_x1a.contains("/SMask"));
        assert!(
            s_x1a.contains("\nf\n") || s_x1a.contains(" f\n"),
            "Ornament vector fill missing"
        );

        let opts_x4 = PdfExportOptions {
            standard: PdfXStandard::PdfX4,
            compress_streams: false,
            image_assets: assets,
            ..Default::default()
        };
        let bytes_x4 = PdfPrePressEngine::export_pdf(&[page], &opts_x4).unwrap();
        let s_x4 = String::from_utf8_lossy(&bytes_x4);
        assert!(
            s_x4.contains("/SMask"),
            "PDF/X-4 should keep alpha as /SMask"
        );
    }

    #[test]
    fn test_pdf_renders_niqqud_running_header_folio_and_transformed_image() {
        use tok_typeset::geometry::{PlacedImageBox, RunningHeaderBox};
        let png: Vec<u8> = vec![
            0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48,
            0x44, 0x52, 0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01, 0x08, 0x02, 0x00, 0x00,
            0x00, 0x90, 0x77, 0x53, 0xde, 0x00, 0x00, 0x00, 0x0c, 0x49, 0x44, 0x41, 0x54, 0x08,
            0xd7, 0x63, 0xf8, 0xcf, 0xc0, 0x00, 0x00, 0x03, 0x01, 0x01, 0x00, 0x18, 0xdd, 0x8d,
            0xb0, 0x00, 0x00, 0x00, 0x00, 0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82,
        ];
        let mut page = PageLayoutBox::new(
            0,
            "א׳".to_string(),
            PhysicalRect::a4_portrait(),
            Vec::new(),
            None,
        );
        page.running_header = Some(RunningHeaderBox {
            text: "בְּרֵאשִׁית".to_string(),
            folio_text: "א׳".to_string(),
            is_recto: true,
            folio_position: tok_core::header::HeaderFolioPosition::OuterMargin,
            suppressed: false,
            height_pt: 14.0,
            baseline_y: 42.0,
            left_x: 56.0,
            right_x: 539.0,
            font_size_pt: 10.0,
            font_family: "Frank Ruhl Libre".to_string(),
        });
        page.images.push(PlacedImageBox {
            asset_path: "images/rot.png".to_string(),
            rect: PhysicalRect::new(100.0, 200.0, 120.0, 80.0),
            intrinsic_width_px: 1,
            intrinsic_height_px: 1,
            effective_dpi_x: 10.0,
            effective_dpi_y: 10.0,
            paragraph_id: None,
            wrap_mode: tok_core::model::ImageWrapMode::Inline,
            standoff_pt: 0.0,
            rotation_deg: 30.0,
            crop: Some(tok_core::model::ImageCropRect {
                top: 0.1,
                right: 0.1,
                bottom: 0.1,
                left: 0.1,
            }),
            border: Some(tok_core::model::ImageBorderStyle {
                width_pt: 1.5,
                color: "#336699".to_string(),
                radius_pt: 0.0,
            }),
            opacity: 1.0,
        });
        let mut assets = BTreeMap::new();
        assets.insert("images/rot.png".to_string(), png);
        let opts = PdfExportOptions {
            standard: PdfXStandard::PdfX4,
            compress_streams: false,
            image_assets: assets,
            ..Default::default()
        };
        let bytes = PdfPrePressEngine::export_pdf(&[page], &opts).unwrap();
        let s = String::from_utf8_lossy(&bytes);
        // Clip path from crop + stroke from border + multiple text blocks (header + folio)
        assert!(
            s.contains("\nW\nn") || s.contains(" W\nn") || s.contains(" W n"),
            "Image crop must emit clip path"
        );
        assert!(s.contains("1.5 w"), "Image border width must be emitted");
        assert!(
            s.contains("\nS\n") || s.contains(" S\n"),
            "Image border stroke must be emitted"
        );
        assert!(
            s.matches("BT\n").count() >= 2,
            "Both running header text and folio must render as BT..ET blocks"
        );
    }

    fn extract_pdf_actual_texts(pdf_bytes: &[u8]) -> Vec<String> {
        let mut results = Vec::new();
        let needle = b"/ActualText <";
        let streams = decompress_flate_streams(pdf_bytes);
        let mut haystacks: Vec<&[u8]> = vec![pdf_bytes];
        for s in &streams {
            haystacks.push(s.as_slice());
        }
        for data in haystacks {
            let mut off = 0usize;
            while let Some(rel) = data[off..].windows(needle.len()).position(|w| w == needle) {
                let start = off + rel + needle.len();
                if let Some(end_rel) = data[start..].iter().position(|&b| b == b'>') {
                    let hex = std::str::from_utf8(&data[start..start + end_rel]).unwrap_or("");
                    let clean: String = hex.chars().filter(|c| c.is_ascii_hexdigit()).collect();
                    let raw: Vec<u8> = (0..clean.len() / 2)
                        .filter_map(|i| u8::from_str_radix(&clean[i * 2..i * 2 + 2], 16).ok())
                        .collect();
                    if let Some(decoded) = ToUnicodeCMap::decode_actual_text_utf16be(&raw) {
                        results.push(decoded);
                    }
                    off = start + end_rel + 1;
                } else {
                    break;
                }
            }
        }
        results
    }

    #[test]
    fn hebrew_niqqud_tounicode_and_actual_text_roundtrip() {
        let sample = "בְּרֵאשִׁית בָּרָא אֱלֹהִים";
        let lines = typeset(sample, "Noto Serif Hebrew");
        let bytes = PdfPrePressEngine::export_pdf(
            &[page_with(lines)],
            &PdfExportOptions {
                compress_streams: false,
                ..Default::default()
            },
        )
        .unwrap();
        let s = String::from_utf8_lossy(&bytes);
        assert!(s.contains("/ToUnicode"), "Must emit /ToUnicode stream");
        assert!(s.contains("begincmap"), "CMap must contain begincmap");
        assert!(
            s.contains("beginbfrange") || s.contains("beginbfchar"),
            "CMap must contain mappings"
        );
        let actual_texts = extract_pdf_actual_texts(&bytes);
        assert!(
            !actual_texts.is_empty(),
            "Must emit /ActualText marked-content entries"
        );
        let joined = actual_texts.join(" ");
        // Compare canonical sequences (ignoring combining-mark ordering differences between input and NFC output)
        let strip_order = |s: &str| -> String {
            let mut out: Vec<char> = s.chars().collect();
            let mut i = 0;
            while i < out.len() {
                if ('\u{0591}'..='\u{05C7}').contains(&out[i]) {
                    let start = i;
                    while i < out.len() && ('\u{0591}'..='\u{05C7}').contains(&out[i]) {
                        i += 1;
                    }
                    out[start..i].sort();
                } else {
                    i += 1;
                }
            }
            out.into_iter().collect()
        };
        assert!(
            strip_order(&joined).contains(&strip_order("בְּרֵאשִׁית")),
            "Decoded /ActualText must preserve logical Hebrew + niqqud, got: {joined}"
        );
    }

    #[test]
    fn overprint_separation_all_registration_circle_and_hierarchy_bookmarks() {
        let lines = typeset("שלום עולם", "Noto Serif Hebrew");
        let p0 = page_with(lines.clone());
        let p1 = PageLayoutBox {
            page_index: 1,
            page_number_gematria: "ב׳".to_string(),
            ..page_with(lines)
        };
        let opts = PdfExportOptions {
            standard: PdfXStandard::PdfX4,
            compress_streams: false,
            draw_crop_marks: true,
            draw_registration_marks: true,
            bookmarks: vec![
                PdfBookmark {
                    title: "פרק א".to_string(),
                    page_index: 0,
                    y_pt: 780.0,
                    level: 1,
                },
                PdfBookmark {
                    title: "סעיף א".to_string(),
                    page_index: 0,
                    y_pt: 600.0,
                    level: 2,
                },
                PdfBookmark {
                    title: "פרק ב".to_string(),
                    page_index: 1,
                    y_pt: 780.0,
                    level: 1,
                },
            ],
            links: vec![PdfLinkAnnotation {
                source_page_index: 0,
                rect: [50.0, 50.0, 200.0, 70.0],
                target_page_index: 0,
                target_y_pt: 0.0,
                target_uri: Some("https://example.com".to_string()),
            }],
            ..Default::default()
        };
        let bytes = PdfPrePressEngine::export_pdf(&[p0, p1], &opts).unwrap();
        let s = String::from_utf8_lossy(&bytes);
        assert!(s.contains("/GS_OP"), "Expected /GS_OP ExtGState");
        assert!(s.contains("/OP true") && s.contains("/op true") && s.contains("/OPM 1"));
        assert!(s.contains("/Separation /All"), "Expected /Separation /All");
        assert!(s.contains("/CS_All CS"), "Crop/reg marks must use /CS_All");
        assert!(
            s.contains(" c\n"),
            "Registration circle must emit Bezier curves"
        );
        assert!(s.contains("/Outlines"), "Expected /Outlines dictionary");
        assert!(s.contains("/S /URI"), "Expected external URI link action");
        assert!(s.contains("https://example.com"));
    }
}
