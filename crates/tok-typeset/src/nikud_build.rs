//! Builds a real TTF: copies missing Hebrew marks from a donor font into a
//! target font and adds GDEF/GPOS positioning for them.

use crate::nikud_transfer::{
    plan_nikud_transfer, NikudTransferMode, NikudTransferOptions, NikudTransferPlan,
};
use kurbo::{Affine, BezPath, Point, Shape};
use std::collections::BTreeMap;
use write_fonts::{
    dump_table,
    from_obj::ToOwnedTable,
    read::{FontRef, TableProvider},
    tables::{
        cmap::Cmap,
        gdef::{Gdef, GlyphClassDef},
        glyf::SimpleGlyph,
        gpos::{
            AnchorTable, BaseArray, BaseRecord, Gpos, Mark2Array, Mark2Record, MarkArray,
            MarkBasePosFormat1, MarkMarkPosFormat1, MarkRecord, PositionLookup,
        },
        layout::{
            ClassDef, CoverageTableBuilder, Feature, FeatureRecord, LangSys, Lookup, LookupFlag,
            Script, ScriptRecord,
        },
    },
    types::{GlyphId, GlyphId16, Tag},
    FontBuilder,
};

pub struct BuiltNikudFont {
    pub bytes: Vec<u8>,
    pub added: Vec<u32>,
    /// Requested marks that the donor font does not contain.
    pub unavailable: Vec<u32>,
    pub plan: NikudTransferPlan,
    /// Family name of the target font before the suffix was added.
    pub original_family: Option<String>,
}

#[derive(Clone, Copy, PartialEq)]
enum Place {
    Below,
    Above,
    AboveLeft,
    AboveRight,
    Center,
    Spacing,
}

fn placement(cp: u32) -> Place {
    match cp {
        0x05BE | 0x05C0 | 0x05C3 | 0x05C6 => Place::Spacing,
        0x05BC | 0x05C9 => Place::Center,
        0x05B9 | 0x05BA | 0x05C2 | 0x05AE | 0x05A9 => Place::AboveLeft,
        0x05C1 | 0x059D | 0x05A0 | 0x0599 => Place::AboveRight,
        0x05B0..=0x05B8 | 0x05BB | 0x05BD | 0x05C5 | 0x05C7 | 0x05C8 => Place::Below,
        0x0591 | 0x0596 | 0x059B | 0x05A2..=0x05A7 | 0x05AA => Place::Below,
        _ => Place::Above,
    }
}

struct Pen {
    path: BezPath,
}

impl ttf_parser::OutlineBuilder for Pen {
    fn move_to(&mut self, x: f32, y: f32) {
        self.path.move_to((x as f64, y as f64));
    }
    fn line_to(&mut self, x: f32, y: f32) {
        self.path.line_to((x as f64, y as f64));
    }
    fn quad_to(&mut self, x1: f32, y1: f32, x: f32, y: f32) {
        self.path
            .quad_to((x1 as f64, y1 as f64), (x as f64, y as f64));
    }
    fn curve_to(&mut self, x1: f32, y1: f32, x2: f32, y2: f32, x: f32, y: f32) {
        let start = match self.path.elements().last() {
            Some(el) => el.end_point().unwrap_or(Point::ZERO),
            None => Point::ZERO,
        };
        let cubic = kurbo::CubicBez::new(
            start,
            Point::new(x1 as f64, y1 as f64),
            Point::new(x2 as f64, y2 as f64),
            Point::new(x as f64, y as f64),
        );
        for (_, _, q) in cubic.to_quads(0.5) {
            self.path.quad_to(q.p1, q.p2);
        }
    }
    fn close(&mut self) {
        self.path.close_path();
    }
}

fn outline(face: &ttf_parser::Face, gid: ttf_parser::GlyphId) -> BezPath {
    let mut pen = Pen {
        path: BezPath::new(),
    };
    face.outline_glyph(gid, &mut pen);
    pen.path
}

/// Serialized glyph, padded to 4 bytes, with its (points, contours) counts.
fn encode(path: &BezPath) -> Result<(Vec<u8>, u16, u16), String> {
    if path.elements().is_empty() {
        return Ok((Vec::new(), 0, 0));
    }
    let glyph = SimpleGlyph::from_bezpath(path).map_err(|e| format!("outline: {e:?}"))?;
    let points = glyph.contours().iter().map(|c| c.len()).sum::<usize>() as u16;
    let contours = glyph.contours().len() as u16;
    let mut data = dump_table(&glyph).map_err(|e| e.to_string())?;
    data.resize(data.len().div_ceil(4) * 4, 0);
    Ok((data, points, contours))
}

#[derive(Clone, Copy)]
struct Ink {
    x0: i16,
    y0: i16,
    x1: i16,
    y1: i16,
}

impl Ink {
    fn of(path: &BezPath) -> Self {
        let r = path.bounding_box();
        Ink {
            x0: r.x0.round() as i16,
            y0: r.y0.round() as i16,
            x1: r.x1.round() as i16,
            y1: r.y1.round() as i16,
        }
    }
    fn cx(&self) -> i16 {
        ((self.x0 as i32 + self.x1 as i32) / 2) as i16
    }
    fn cy(&self) -> i16 {
        ((self.y0 as i32 + self.y1 as i32) / 2) as i16
    }
}

/// Horizontal centre of a letter's lower quarter, so that vowels sit under the
/// stem of dalet, resh, vav and similar letters rather than under the box centre.
fn stem_center(path: &BezPath, ink: Ink) -> i16 {
    let limit = ink.y0 as f64 + (ink.y1 - ink.y0) as f64 * 0.25;
    let (mut lo, mut hi) = (f64::MAX, f64::MIN);
    kurbo::flatten(path.iter(), 1.0, |el| {
        if let Some(p) = el.end_point() {
            if p.y <= limit {
                lo = lo.min(p.x);
                hi = hi.max(p.x);
            }
        }
    });
    if lo > hi {
        ink.cx()
    } else {
        ((lo + hi) / 2.0).round() as i16
    }
}

struct NewGlyph {
    cp: u32,
    gid: u16,
    ink: Ink,
    advance: u16,
}

fn patch_u16(table: &mut [u8], offset: usize, value: u16) {
    table[offset..offset + 2].copy_from_slice(&value.to_be_bytes());
}

fn anchor(x: i16, y: i16) -> AnchorTable {
    AnchorTable::format_1(x, y)
}

fn coverage(gids: &[u16]) -> write_fonts::tables::layout::CoverageTable {
    gids.iter()
        .map(|&g| GlyphId16::new(g))
        .collect::<CoverageTableBuilder>()
        .build()
}

/// Appends lookups to the `tag` feature and makes sure the Hebrew script uses it.
fn register_feature(gpos: &mut Gpos, tag: Tag, lookups: &[u16]) {
    let features = &mut *gpos.feature_list;
    let mut indices = Vec::new();
    for (i, record) in features.feature_records.iter_mut().enumerate() {
        if record.feature_tag == tag {
            record
                .feature
                .lookup_list_indices
                .extend_from_slice(lookups);
            indices.push(i as u16);
        }
    }
    if indices.is_empty() {
        indices.push(features.feature_records.len() as u16);
        features.feature_records.push(FeatureRecord::new(
            tag,
            Feature::new(None, lookups.to_vec()),
        ));
    }

    let scripts = &mut gpos.script_list.script_records;
    let hebr = Tag::new(b"hebr");
    if !scripts.iter().any(|s| s.script_tag == hebr) {
        // A new `hebr` entry hides DFLT, so it must inherit DFLT features (kerning).
        let inherited = scripts
            .iter()
            .find(|s| s.script_tag == Tag::new(b"DFLT"))
            .and_then(|s| s.script.default_lang_sys.as_ref())
            .map(|l| l.feature_indices.clone())
            .unwrap_or_default();
        scripts.push(ScriptRecord::new(
            hebr,
            Script::new(Some(LangSys::new(inherited)), Vec::new()),
        ));
        scripts.sort_by_key(|s| s.script_tag);
    }
    for record in scripts.iter_mut() {
        if record.script_tag != hebr && record.script_tag != Tag::new(b"DFLT") {
            continue;
        }
        let script = &mut *record.script;
        if script.default_lang_sys.is_none() {
            script.default_lang_sys = Some(LangSys::new(Vec::new())).into();
        }
        let mut systems: Vec<&mut LangSys> = Vec::new();
        if let Some(l) = script.default_lang_sys.as_mut() {
            systems.push(l);
        }
        for r in script.lang_sys_records.iter_mut() {
            systems.push(&mut r.lang_sys);
        }
        for system in systems {
            let has = system.feature_indices.iter().any(|i| indices.contains(i));
            if !has {
                system.feature_indices.push(indices[0]);
            }
        }
    }
}

/// Appends a suffix to the family names so the derived font installs next to
/// the original (also required by the OFL Reserved Font Name clause).
fn rename(font: &FontRef) -> Option<Vec<u8>> {
    use write_fonts::tables::name::{Name, NameRecord};
    let mut name: Name = font.name().ok()?.to_owned_table();
    let records: Vec<NameRecord> = name
        .name_record
        .iter()
        .cloned()
        .map(|mut r| {
            let value = r.string.to_string();
            match r.name_id.to_u16() {
                1 | 4 | 16 => r.string = format!("{value} Nikud").into(),
                3 => r.string = format!("{value};Nikud").into(),
                6 => r.string = format!("{value}-Nikud").into(),
                _ => {}
            }
            r
        })
        .collect();
    name.name_record = records.into_iter().collect();
    dump_table(&name).ok()
}

fn family_name(face: &ttf_parser::Face) -> Option<String> {
    // Typographic family (16) wins over the legacy family (1).
    [16, 1].iter().find_map(|&id| {
        face.names()
            .into_iter()
            .filter(|n| n.name_id == id)
            .find_map(|n| n.to_string())
    })
}

pub fn build_nikud_font(
    source_bytes: &[u8],
    target_bytes: &[u8],
    options: &NikudTransferOptions,
) -> Result<BuiltNikudFont, String> {
    let plan = plan_nikud_transfer(source_bytes, target_bytes, options)?;
    if plan.target_capabilities.is_variable {
        return Err("Variable target fonts are not supported".to_string());
    }
    let source = ttf_parser::Face::parse(source_bytes, 0).map_err(|e| e.to_string())?;
    let target = ttf_parser::Face::parse(target_bytes, 0).map_err(|e| e.to_string())?;
    let font = FontRef::new(target_bytes).map_err(|e| e.to_string())?;
    let upem = target.units_per_em();
    let scale = upem as f64 / source.units_per_em() as f64;
    let gap = (upem / 20) as i16;

    // Marks to copy. Swap mode also replaces marks the target already has.
    let mut wanted = plan.codepoints_to_transfer.clone();
    if options.mode == NikudTransferMode::SwapMarkOutlinesOnly {
        wanted = (0x0591..=0x05C7)
            .filter(|&cp| placement(cp) != Place::Spacing)
            .filter(|&cp| char::from_u32(cp).is_some_and(|c| target.glyph_index(c).is_some()))
            .collect();
    }
    wanted.sort_unstable();

    // Existing glyph data, as raw bytes so that hinting is preserved.
    let old_count = target.number_of_glyphs();
    let is_truetype = target.tables().glyf.is_some();
    let mut glyphs: Vec<Vec<u8>> = Vec::with_capacity(old_count as usize);
    let mut metrics: Vec<(u16, i16)> = Vec::with_capacity(old_count as usize);
    let (mut max_points, mut max_contours) = (0u16, 0u16);
    for gid in 0..old_count {
        let id = ttf_parser::GlyphId(gid);
        let advance = target.glyph_hor_advance(id).unwrap_or(0);
        let lsb = target.glyph_hor_side_bearing(id).unwrap_or(0);
        if is_truetype {
            let loca = font.loca(None).map_err(|e| e.to_string())?;
            let start = loca.get_raw(gid as usize).ok_or("bad loca")? as usize;
            let end = loca.get_raw(gid as usize + 1).ok_or("bad loca")? as usize;
            let glyf = font
                .table_data(Tag::new(b"glyf"))
                .ok_or("missing glyf table")?;
            let mut data = glyf
                .as_bytes()
                .get(start..end)
                .ok_or("glyph out of bounds")?
                .to_vec();
            data.resize(data.len().div_ceil(4) * 4, 0);
            glyphs.push(data);
            metrics.push((advance, lsb));
        } else {
            let path = outline(&target, id);
            let (data, points, contours) = encode(&path)?;
            max_points = max_points.max(points);
            max_contours = max_contours.max(contours);
            let lsb = if data.is_empty() {
                0
            } else {
                Ink::of(&path).x0
            };
            glyphs.push(data);
            metrics.push((advance, lsb));
        }
    }

    let mut mappings: BTreeMap<u32, u16> = BTreeMap::new();
    if let Some(cmap) = target.tables().cmap {
        for sub in cmap.subtables.into_iter().filter(|s| s.is_unicode()) {
            sub.codepoints(|cp| {
                if let Some(gid) = sub.glyph_index(cp) {
                    mappings.insert(cp, gid.0);
                }
            });
        }
    }

    let mut added: Vec<NewGlyph> = Vec::new();
    let mut unavailable = Vec::new();
    for cp in wanted {
        let ch = char::from_u32(cp).ok_or("bad codepoint")?;
        let Some(source_gid) = source.glyph_index(ch) else {
            unavailable.push(cp);
            continue;
        };
        let mut path = outline(&source, source_gid);
        if path.elements().is_empty() {
            unavailable.push(cp);
            continue;
        }
        path.apply_affine(Affine::scale(scale));
        let place = placement(cp);
        let advance = if place == Place::Spacing {
            (source.glyph_hor_advance(source_gid).unwrap_or(0) as f64 * scale).round() as u16
        } else {
            // Combining marks are stored centred on x = 0 with no advance.
            let r = path.bounding_box();
            path.apply_affine(Affine::translate((-(r.x0 + r.x1) / 2.0, 0.0)));
            0
        };
        let ink = Ink::of(&path);
        let (data, points, contours) = encode(&path)?;
        max_points = max_points.max(points);
        max_contours = max_contours.max(contours);
        let gid = u16::try_from(glyphs.len()).map_err(|_| "too many glyphs")?;
        glyphs.push(data);
        metrics.push((advance, ink.x0));
        mappings.insert(cp, gid);
        added.push(NewGlyph {
            cp,
            gid,
            ink,
            advance,
        });
    }
    if added.is_empty() {
        return Err("Nothing to transfer: the donor adds no marks missing from the target".into());
    }

    // Base letters.
    let mut bases: Vec<(u16, char, Ink, i16)> = Vec::new();
    for cp in 0x05D0..=0x05EAu32 {
        let ch = char::from_u32(cp).ok_or("bad codepoint")?;
        if let Some(id) = target.glyph_index(ch) {
            let path = outline(&target, id);
            if !path.elements().is_empty() {
                let ink = Ink::of(&path);
                bases.push((id.0, ch, ink, stem_center(&path, ink)));
            }
        }
    }
    bases.sort_by_key(|b| b.0);
    bases.dedup_by_key(|b| b.0);

    let mut gpos: Gpos = match font.gpos() {
        Ok(table) => table.to_owned_table(),
        Err(_) => Gpos::default(),
    };
    let had_mark = plan.target_capabilities.has_gpos_mark;

    // Marks that need anchors: all new ones, plus old ones if the target has none.
    let mut positioned: Vec<(u32, u16, Ink)> = added
        .iter()
        .filter(|g| g.advance == 0 && placement(g.cp) != Place::Spacing)
        .map(|g| (g.cp, g.gid, g.ink))
        .collect();
    if !had_mark {
        for cp in 0x0591..=0x05C7u32 {
            if placement(cp) == Place::Spacing || added.iter().any(|g| g.cp == cp) {
                continue;
            }
            if let Some(id) = char::from_u32(cp).and_then(|c| target.glyph_index(c)) {
                let path = outline(&target, id);
                if !path.elements().is_empty() {
                    positioned.push((cp, id.0, Ink::of(&path)));
                }
            }
        }
    }
    positioned.sort_by_key(|m| m.1);
    positioned.dedup_by_key(|m| m.1);

    let mut new_lookups = Vec::new();
    if !positioned.is_empty() && !bases.is_empty() {
        // One class per mark, so manual (letter, mark) overrides are exact.
        let marks = positioned
            .iter()
            .enumerate()
            .map(|(class, &(cp, _, ink))| {
                let a = match placement(cp) {
                    Place::Below => anchor(ink.cx(), ink.y1),
                    Place::Center => anchor(ink.cx(), ink.cy()),
                    _ => anchor(ink.cx(), ink.y0),
                };
                MarkRecord::new(class as u16, a)
            })
            .collect();
        let records = bases
            .iter()
            .map(|&(_, letter, ink, stem)| {
                let anchors = positioned
                    .iter()
                    .map(|&(cp, _, _)| {
                        let quarter = (ink.x1 - ink.x0) / 6;
                        let (mut x, mut y) = match placement(cp) {
                            // Final kaf carries its vowel inside the letter.
                            Place::Below if letter == 'ך' => (ink.cx(), ink.cy()),
                            Place::Below => (stem, ink.y0.min(0) - gap),
                            Place::Center => (ink.cx(), ink.cy()),
                            Place::AboveLeft => (ink.x0 + quarter, ink.y1 + gap),
                            Place::AboveRight => (ink.x1 - quarter, ink.y1 + gap),
                            _ => (ink.cx(), ink.y1 + gap),
                        };
                        for o in &options.anchor_overrides {
                            if o.base_char == letter && o.mark_char as u32 == cp {
                                x = x.saturating_add(o.dx);
                                y = y.saturating_add(o.dy);
                            }
                        }
                        Some(anchor(x, y))
                    })
                    .collect();
                BaseRecord::new(anchors)
            })
            .collect();
        let subtable = MarkBasePosFormat1::new(
            coverage(&positioned.iter().map(|m| m.1).collect::<Vec<_>>()),
            coverage(&bases.iter().map(|b| b.0).collect::<Vec<_>>()),
            MarkArray::new(marks),
            BaseArray::new(records),
        );
        new_lookups.push(PositionLookup::MarkToBase(Lookup::new(
            LookupFlag::empty(),
            vec![subtable],
        )));
    }

    // Stack a cantillation mark under or over a vowel instead of colliding with it.
    let is_taam = |cp: u32| (0x0591..=0x05AF).contains(&cp);
    let mut stack_lookups = Vec::new();
    for side in [Place::Below, Place::Above] {
        let taamim: Vec<_> = positioned
            .iter()
            .filter(|m| is_taam(m.0) && placement(m.0) == side)
            .collect();
        let mut vowels: Vec<(u16, Ink)> = Vec::new();
        for cp in 0x05B0..=0x05C7u32 {
            if placement(cp) != side || cp == 0x05BD {
                continue;
            }
            let Some(&gid) = mappings.get(&cp) else {
                continue;
            };
            let ink = match added.iter().find(|g| g.gid == gid) {
                Some(g) => g.ink,
                None => Ink::of(&outline(&target, ttf_parser::GlyphId(gid))),
            };
            vowels.push((gid, ink));
        }
        vowels.sort_by_key(|v| v.0);
        vowels.dedup_by_key(|v| v.0);
        if taamim.is_empty() || vowels.is_empty() {
            continue;
        }
        let below = side == Place::Below;
        let marks = taamim
            .iter()
            .map(|m| MarkRecord::new(0, anchor(m.2.cx(), if below { m.2.y1 } else { m.2.y0 })))
            .collect();
        let records = vowels
            .iter()
            .map(|(_, ink)| {
                let y = if below { ink.y0 - gap } else { ink.y1 + gap };
                Mark2Record::new(vec![Some(anchor(ink.cx(), y))])
            })
            .collect();
        let subtable = MarkMarkPosFormat1::new(
            coverage(&taamim.iter().map(|m| m.1).collect::<Vec<_>>()),
            coverage(&vowels.iter().map(|v| v.0).collect::<Vec<_>>()),
            MarkArray::new(marks),
            Mark2Array::new(records),
        );
        stack_lookups.push(PositionLookup::MarkToMark(Lookup::new(
            LookupFlag::empty(),
            vec![subtable],
        )));
    }

    for (tag, lookups) in [(b"mark", new_lookups), (b"mkmk", stack_lookups)] {
        if lookups.is_empty() {
            continue;
        }
        let mut indices = Vec::new();
        for lookup in lookups {
            indices.push(gpos.lookup_list.lookups.len() as u16);
            gpos.lookup_list.lookups.push(lookup.into());
        }
        register_feature(&mut gpos, Tag::new(tag), &indices);
    }

    let mut gdef: Gdef = match font.gdef() {
        Ok(table) => table.to_owned_table(),
        Err(_) => Gdef::default(),
    };
    let mut classes: BTreeMap<u16, u16> = BTreeMap::new();
    if let Ok(table) = font.gdef() {
        if let Some(Ok(existing)) = table.glyph_class_def() {
            for gid in 0..old_count {
                let class = existing.get(write_fonts::read::types::GlyphId16::new(gid));
                if class != 0 {
                    classes.insert(gid, class);
                }
            }
        }
    }
    for (_, gid, _) in &positioned {
        classes.insert(*gid, GlyphClassDef::Mark as u16);
    }
    for (gid, ..) in &bases {
        classes.insert(*gid, GlyphClassDef::Base as u16);
    }
    let class_def: ClassDef = classes
        .iter()
        .map(|(&g, &c)| (GlyphId16::new(g), c))
        .collect::<write_fonts::tables::layout::ClassDefBuilder>()
        .build();
    gdef.glyph_class_def = Some(class_def).into();

    // Binary tables.
    let count = glyphs.len() as u16;
    let mut glyf = Vec::new();
    let mut loca = Vec::new();
    for data in &glyphs {
        loca.extend_from_slice(&(glyf.len() as u32).to_be_bytes());
        glyf.extend_from_slice(data);
    }
    loca.extend_from_slice(&(glyf.len() as u32).to_be_bytes());
    let mut hmtx = Vec::new();
    for (advance, lsb) in &metrics {
        hmtx.extend_from_slice(&advance.to_be_bytes());
        hmtx.extend_from_slice(&lsb.to_be_bytes());
    }

    let raw = |tag: &[u8; 4]| -> Result<Vec<u8>, String> {
        font.table_data(Tag::new(tag))
            .map(|d| d.as_bytes().to_vec())
            .ok_or_else(|| format!("missing {} table", String::from_utf8_lossy(tag)))
    };
    let mut head = raw(b"head")?;
    patch_u16(&mut head, 50, 1); // long loca
    let mut hhea = raw(b"hhea")?;
    patch_u16(&mut hhea, 34, count);
    let mut maxp = raw(b"maxp")?;
    if !is_truetype {
        maxp = vec![0; 32];
        maxp[..4].copy_from_slice(&0x0001_0000u32.to_be_bytes());
        patch_u16(&mut maxp, 14, 2); // maxZones
    }
    patch_u16(&mut maxp, 4, count);
    for (offset, value) in [(6, max_points), (8, max_contours)] {
        let old = u16::from_be_bytes([maxp[offset], maxp[offset + 1]]);
        patch_u16(&mut maxp, offset, old.max(value));
    }
    // post 3.0 drops glyph names, which would otherwise not cover the new glyphs.
    let mut post = raw(b"post")?;
    post.resize(32, 0);
    post[..4].copy_from_slice(&0x0003_0000u32.to_be_bytes());

    let cmap = Cmap::from_mappings(
        mappings
            .iter()
            .filter_map(|(&cp, &gid)| Some((char::from_u32(cp)?, GlyphId::new(gid.into())))),
    )
    .map_err(|e| format!("cmap: {e:?}"))?;

    let mut builder = FontBuilder::new();
    builder.add_raw(Tag::new(b"glyf"), glyf);
    builder.add_raw(Tag::new(b"loca"), loca);
    builder.add_raw(Tag::new(b"hmtx"), hmtx);
    builder.add_raw(Tag::new(b"head"), head);
    builder.add_raw(Tag::new(b"hhea"), hhea);
    builder.add_raw(Tag::new(b"maxp"), maxp);
    builder.add_raw(Tag::new(b"post"), post);
    builder.add_table(&cmap).map_err(|e| e.to_string())?;
    builder.add_table(&gpos).map_err(|e| e.to_string())?;
    builder.add_table(&gdef).map_err(|e| e.to_string())?;
    if let Some(name) = rename(&font) {
        builder.add_raw(Tag::new(b"name"), name);
    }
    // Stale after modification (signature, device metrics) or replaced by glyf.
    let dropped = [b"DSIG", b"hdmx", b"LTSH", b"CFF ", b"CFF2", b"VORG"].map(Tag::new);
    for record in font.table_directory.table_records() {
        let tag = record.tag();
        if !builder.contains(tag) && !dropped.contains(&tag) {
            if let Some(data) = font.table_data(tag) {
                builder.add_raw(tag, data.as_bytes().to_vec());
            }
        }
    }
    let bytes = builder.build();
    ttf_parser::Face::parse(&bytes, 0).map_err(|e| format!("built font is invalid: {e}"))?;

    Ok(BuiltNikudFont {
        bytes,
        added: added.iter().map(|g| g.cp).collect(),
        unavailable,
        plan,
        original_family: family_name(&target),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    const TARGET: &[u8] = include_bytes!("../../../assets/fonts/FrankRuhlLibre-Regular.ttf");
    const DONOR: &[u8] = include_bytes!("../../../assets/fonts/NotoSerifHebrew-Regular.ttf");

    /// Removes the given characters from the cmap to create a font lacking them.
    fn without(bytes: &[u8], drop: &[char]) -> Vec<u8> {
        let face = ttf_parser::Face::parse(bytes, 0).unwrap();
        let mappings: Vec<(char, GlyphId)> = (0x20..0x600u32)
            .filter_map(char::from_u32)
            .filter(|c| !drop.contains(c))
            .filter_map(|c| Some((c, GlyphId::new(face.glyph_index(c)?.0.into()))))
            .collect();
        let mut builder = FontBuilder::new();
        builder
            .add_table(&Cmap::from_mappings(mappings).unwrap())
            .unwrap();
        builder.copy_missing_tables(FontRef::new(bytes).unwrap());
        builder.build()
    }

    #[test]
    fn builds_a_font_with_positioned_marks() {
        let target = without(TARGET, &['\u{05B8}', '\u{0591}', '\u{05C7}']);
        let options = NikudTransferOptions {
            license_confirmed: true,
            ..Default::default()
        };
        let built = build_nikud_font(DONOR, &target, &options).unwrap();
        assert!(built.added.contains(&0x05B8));

        let face = rustybuzz::Face::from_slice(&built.bytes, 0).unwrap();
        let mut buffer = rustybuzz::UnicodeBuffer::new();
        buffer.push_str("\u{05D1}\u{05B8}");
        let out = rustybuzz::shape(&face, &[], buffer);
        assert!(out.glyph_infos().iter().all(|g| g.glyph_id != 0));
        let mark = out
            .glyph_positions()
            .iter()
            .zip(out.glyph_infos())
            .find(|(_, i)| Some(i.glyph_id) == face.glyph_index('\u{05B8}').map(|g| g.0 as u32))
            .unwrap()
            .0;
        assert_eq!(mark.x_advance, 0);
        assert!(mark.x_offset > 0, "vowel must move under its letter");
    }

    #[test]
    fn refuses_without_license() {
        assert!(build_nikud_font(DONOR, TARGET, &NikudTransferOptions::default()).is_err());
    }
}
