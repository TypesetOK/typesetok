use crate::geometry::LineBox;
use serde::{Deserialize, Serialize};
use std::collections::hash_map::DefaultHasher;
use std::collections::HashMap;
use std::hash::{Hash, Hasher};
use std::sync::atomic::{AtomicU64, AtomicUsize, Ordering};
use std::sync::Arc;
use tok_core::id::NodeId;
use tok_core::model::ParagraphNode;
use tok_core::styles::ParagraphStyle;

/// Unique cache key for paragraph layout computation.
#[derive(Debug, Clone, PartialEq, Eq, Hash)]
pub struct ParagraphCacheKey {
    pub node_id: NodeId,
    pub content_hash: u64,
    pub style_hash: u64,
    pub measure_bits: u32,
}

/// Cached formatted lines and structural metrics for a paragraph.
#[derive(Debug, Clone, PartialEq)]
pub struct CachedParagraphLayout {
    pub lines: Vec<LineBox>,
    pub total_height: f32,
    pub line_count: usize,
}

/// Performance telemetry and hit-rate metrics for paragraph caching.
#[derive(Debug, Default)]
pub struct CacheMetrics {
    pub hits: AtomicUsize,
    pub misses: AtomicUsize,
    pub evictions: AtomicUsize,
}

impl CacheMetrics {
    pub fn hit_count(&self) -> usize {
        self.hits.load(Ordering::Relaxed)
    }

    pub fn miss_count(&self) -> usize {
        self.misses.load(Ordering::Relaxed)
    }

    pub fn eviction_count(&self) -> usize {
        self.evictions.load(Ordering::Relaxed)
    }

    pub fn hit_ratio(&self) -> f64 {
        let h = self.hit_count();
        let m = self.miss_count();
        let total = h + m;
        if total == 0 {
            0.0
        } else {
            h as f64 / total as f64
        }
    }
}

/// Snapshot of cache performance metrics.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
pub struct CacheMetricsSnapshot {
    pub hits: usize,
    pub misses: usize,
    pub evictions: usize,
    pub hit_ratio: f64,
    pub entry_count: usize,
    pub approx_memory_bytes: usize,
}

#[derive(Debug)]
struct CacheEntry {
    key: ParagraphCacheKey,
    layout: CachedParagraphLayout,
    last_used: AtomicU64,
}

impl Clone for CacheEntry {
    fn clone(&self) -> Self {
        Self {
            key: self.key.clone(),
            layout: self.layout.clone(),
            last_used: AtomicU64::new(self.last_used.load(Ordering::Relaxed)),
        }
    }
}

/// In-memory cache for paragraph layout results (shaped & justified lines).
///
/// Ensures that unchanged paragraphs are not re-shaped with HarfBuzz or re-broken
/// with Knuth-Plass during incremental editing cascades.
#[derive(Debug)]
pub struct ParagraphLayoutCache {
    entries: HashMap<NodeId, CacheEntry>,
    access_tick: AtomicU64,
    metrics: Arc<CacheMetrics>,
}

impl Clone for ParagraphLayoutCache {
    fn clone(&self) -> Self {
        Self {
            entries: self.entries.clone(),
            access_tick: AtomicU64::new(self.access_tick.load(Ordering::Relaxed)),
            metrics: Arc::clone(&self.metrics),
        }
    }
}

impl Default for ParagraphLayoutCache {
    fn default() -> Self {
        Self::new()
    }
}

fn hash_color(c: &tok_core::styles::Color, hasher: &mut impl Hasher) {
    match c {
        tok_core::styles::Color::Rgb { r, g, b } => {
            0u8.hash(hasher);
            r.to_bits().hash(hasher);
            g.to_bits().hash(hasher);
            b.to_bits().hash(hasher);
        }
        tok_core::styles::Color::DeviceCmyk { c, m, y, k } => {
            1u8.hash(hasher);
            c.to_bits().hash(hasher);
            m.to_bits().hash(hasher);
            y.to_bits().hash(hasher);
            k.to_bits().hash(hasher);
        }
        tok_core::styles::Color::Spot {
            name,
            tint,
            fallback_cmyk,
        } => {
            2u8.hash(hasher);
            name.hash(hasher);
            tint.to_bits().hash(hasher);
            fallback_cmyk.0.to_bits().hash(hasher);
            fallback_cmyk.1.to_bits().hash(hasher);
            fallback_cmyk.2.to_bits().hash(hasher);
            fallback_cmyk.3.to_bits().hash(hasher);
        }
    }
}

impl ParagraphLayoutCache {
    pub fn new() -> Self {
        Self {
            entries: HashMap::new(),
            access_tick: AtomicU64::new(0),
            metrics: Arc::new(CacheMetrics::default()),
        }
    }

    /// Computes a 64-bit content hash of the paragraph text, patches, and overrides.
    pub fn compute_content_hash(p: &ParagraphNode) -> u64 {
        let mut hasher = DefaultHasher::new();
        p.text.hash(&mut hasher);
        p.style_id.hash(&mut hasher);
        for patch in &p.style_patches {
            patch.font_family.hash(&mut hasher);
            patch.font_weight.hash(&mut hasher);
            if let Some(sz) = patch.font_size_pt {
                sz.to_bits().hash(&mut hasher);
            }
            if let Some(lh) = patch.line_height_pt {
                lh.to_bits().hash(&mut hasher);
            }
            if let Some(fi) = patch.first_line_indent_pt {
                fi.to_bits().hash(&mut hasher);
            }
            if let Some(is) = patch.indent_start_pt {
                is.to_bits().hash(&mut hasher);
            }
            if let Some(ie) = patch.indent_end_pt {
                ie.to_bits().hash(&mut hasher);
            }
            if let Some(al) = patch.alignment {
                (al as u8).hash(&mut hasher);
            }
            if let Some(dc) = &patch.drop_cap {
                dc.enabled.hash(&mut hasher);
                dc.lines.hash(&mut hasher);
                dc.characters_count.hash(&mut hasher);
                dc.whole_word.hash(&mut hasher);
                dc.font_family.hash(&mut hasher);
                dc.font_weight.hash(&mut hasher);
                dc.margin_pt.to_bits().hash(&mut hasher);
                if let Some(fs) = dc.font_size_pt {
                    fs.to_bits().hash(&mut hasher);
                }
            }
            if let Some(om) = &patch.optical_margin {
                om.enabled.hash(&mut hasher);
                om.factor.to_bits().hash(&mut hasher);
                om.protrude_punctuation.hash(&mut hasher);
                om.protrude_glyphs.hash(&mut hasher);
            }
            if let Some(llc) = &patch.last_line_constraint {
                llc.min_width_pt.to_bits().hash(&mut hasher);
                llc.min_width_ratio.to_bits().hash(&mut hasher);
                llc.min_words.hash(&mut hasher);
                llc.balance_slack.hash(&mut hasher);
            }
            if let Some(ref c) = patch.color {
                hash_color(c, &mut hasher);
            }
            if let Some(cs) = patch.column_span {
                (cs as u8).hash(&mut hasher);
            }
            if let Some(dir) = patch.direction {
                (dir as u8).hash(&mut hasher);
            }
            if let Some(tr) = patch.tracking_em {
                tr.to_bits().hash(&mut hasher);
            }
            if let Some(ah) = patch.ahalterm_stretch {
                (ah as u8).hash(&mut hasher);
            }
            if let Some(sb) = patch.space_before_pt {
                sb.to_bits().hash(&mut hasher);
            }
            if let Some(sa) = patch.space_after_pt {
                sa.to_bits().hash(&mut hasher);
            }
            if let Some(ref feats) = patch.opentype_features {
                feats.len().hash(&mut hasher);
                for f in feats {
                    f.tag.hash(&mut hasher);
                    f.value.hash(&mut hasher);
                }
            }
            if let Some(cll) = patch.center_last_line {
                cll.hash(&mut hasher);
            }
            if let Some(hfw) = patch.hang_first_word_lines {
                hfw.hash(&mut hasher);
            }
        }
        if let Some(ref tbl) = p.table {
            tbl.rows.len().hash(&mut hasher);
            for row in &tbl.rows {
                row.is_header.hash(&mut hasher);
                for cell in &row.cells {
                    cell.text.hash(&mut hasher);
                }
            }
            (tbl.rules as u8).hash(&mut hasher);
            tbl.repeat_header.hash(&mut hasher);
            tbl.allow_row_split.hash(&mut hasher);
            for m in &tbl.merges {
                m.row.hash(&mut hasher);
                m.col.hash(&mut hasher);
                m.row_span.hash(&mut hasher);
                m.col_span.hash(&mut hasher);
            }
        }
        if let Some(ref img) = p.image {
            img.asset_path.hash(&mut hasher);
            img.width_pt.to_bits().hash(&mut hasher);
            img.height_pt.to_bits().hash(&mut hasher);
            img.intrinsic_width_px.hash(&mut hasher);
            img.intrinsic_height_px.hash(&mut hasher);
            (img.alignment as u8).hash(&mut hasher);
            img.caption.hash(&mut hasher);
            (img.wrap_mode as u8).hash(&mut hasher);
            img.standoff_pt.to_bits().hash(&mut hasher);
            img.rotation_deg.to_bits().hash(&mut hasher);
            if let Some(ref crop) = img.crop {
                crop.top.to_bits().hash(&mut hasher);
                crop.right.to_bits().hash(&mut hasher);
                crop.bottom.to_bits().hash(&mut hasher);
                crop.left.to_bits().hash(&mut hasher);
            }
            if let Some(ref border) = img.border {
                border.width_pt.to_bits().hash(&mut hasher);
                border.color.hash(&mut hasher);
                border.radius_pt.to_bits().hash(&mut hasher);
            }
            img.opacity.to_bits().hash(&mut hasher);
            img.offset_x_pt.to_bits().hash(&mut hasher);
            img.offset_y_pt.to_bits().hash(&mut hasher);
        }
        for note in &p.inline_notes {
            note.id.hash(&mut hasher);
            note.char_offset.hash(&mut hasher);
            note.text.hash(&mut hasher);
            note.prefix.hash(&mut hasher);
        }
        if let Some(ref orn) = p.ornament {
            orn.ornament_id.hash(&mut hasher);
            orn.asset_path.hash(&mut hasher);
            orn.width_pt.to_bits().hash(&mut hasher);
            orn.height_pt.to_bits().hash(&mut hasher);
            (orn.placement as u8).hash(&mut hasher);
            if let Some(ref c) = orn.color {
                hash_color(c, &mut hasher);
            }
        }
        p.number_label.hash(&mut hasher);
        if let Some(overrides) = &p.overrides {
            overrides.keep_lines_together.hash(&mut hasher);
            overrides.may_end_column.hash(&mut hasher);
            overrides.force_page_break_before.hash(&mut hasher);
            overrides.force_page_break_after.hash(&mut hasher);
            overrides.force_odd_page_break_before.hash(&mut hasher);
            (overrides.page_break_mode as u8).hash(&mut hasher);
            overrides.locked_line_breaks.hash(&mut hasher);
            overrides
                .manual_leading_offset_pt
                .to_bits()
                .hash(&mut hasher);
            overrides.is_frozen.hash(&mut hasher);
        }
        for span in &p.spans {
            span.start.hash(&mut hasher);
            span.end.hash(&mut hasher);
            span.format.character_style_id.hash(&mut hasher);
            span.format.font_family.hash(&mut hasher);
            if let Some(sz) = span.format.font_size_pt {
                sz.to_bits().hash(&mut hasher);
            }
            if let Some(sc) = span.format.font_scale {
                sc.to_bits().hash(&mut hasher);
            }
            span.format.font_weight.hash(&mut hasher);
            span.format.italic.hash(&mut hasher);
            span.format.underline.hash(&mut hasher);
            if let Some(ref c) = span.format.color {
                hash_color(c, &mut hasher);
            }
            if let Some(bs) = span.format.baseline_shift_pt {
                bs.to_bits().hash(&mut hasher);
            }
            if let Some(mv) = span.format.masoretic_variant {
                (mv as u8).hash(&mut hasher);
            }
        }
        hasher.finish()
    }

    /// Computes a 64-bit hash of typography style properties affecting line-breaking.
    pub fn compute_style_hash(s: &ParagraphStyle) -> u64 {
        let mut hasher = DefaultHasher::new();
        s.id.hash(&mut hasher);
        s.font_family.hash(&mut hasher);
        s.font_weight.hash(&mut hasher);
        s.font_size_pt.to_bits().hash(&mut hasher);
        s.line_height_pt.to_bits().hash(&mut hasher);
        s.space_before_pt.to_bits().hash(&mut hasher);
        s.space_after_pt.to_bits().hash(&mut hasher);
        s.first_line_indent_pt.to_bits().hash(&mut hasher);
        s.indent_start_pt.to_bits().hash(&mut hasher);
        s.indent_end_pt.to_bits().hash(&mut hasher);
        if let Some(dir) = s.direction {
            (dir as u8).hash(&mut hasher);
        }
        (s.alignment as u8).hash(&mut hasher);
        (s.ahalterm_stretch as u8).hash(&mut hasher);
        hash_color(&s.color, &mut hasher);
        s.keep_with_next.hash(&mut hasher);
        s.orphan_control.hash(&mut hasher);
        s.widow_control.hash(&mut hasher);
        (s.column_span as u8).hash(&mut hasher);
        s.center_last_line.hash(&mut hasher);
        s.hang_first_word_lines.hash(&mut hasher);
        if let Some(dc) = &s.drop_cap {
            dc.enabled.hash(&mut hasher);
            dc.lines.hash(&mut hasher);
            dc.characters_count.hash(&mut hasher);
            dc.whole_word.hash(&mut hasher);
            dc.font_family.hash(&mut hasher);
            dc.font_weight.hash(&mut hasher);
            dc.margin_pt.to_bits().hash(&mut hasher);
            if let Some(fs) = dc.font_size_pt {
                fs.to_bits().hash(&mut hasher);
            }
        }
        if let Some(om) = &s.optical_margin {
            om.enabled.hash(&mut hasher);
            om.factor.to_bits().hash(&mut hasher);
            om.protrude_punctuation.hash(&mut hasher);
            om.protrude_glyphs.hash(&mut hasher);
        }
        if let Some(llc) = &s.last_line_constraint {
            llc.min_width_pt.to_bits().hash(&mut hasher);
            llc.min_width_ratio.to_bits().hash(&mut hasher);
            llc.min_words.hash(&mut hasher);
            llc.balance_slack.hash(&mut hasher);
        }
        hasher.finish()
    }

    /// Builds a cache key for the paragraph with given style and column width.
    pub fn make_key(
        p: &ParagraphNode,
        s: &ParagraphStyle,
        column_width_pt: f32,
    ) -> ParagraphCacheKey {
        // Quantize column width to 0.001pt (1/1000th pt) to eliminate float LSB jitter across solver runs
        let quantized = (column_width_pt * 1000.0).round() as i64;
        ParagraphCacheKey {
            node_id: p.id,
            content_hash: Self::compute_content_hash(p),
            style_hash: Self::compute_style_hash(s),
            measure_bits: quantized as u32,
        }
    }

    /// Looks up cached lines for a paragraph if key matches.
    pub fn get(&self, key: &ParagraphCacheKey) -> Option<&CachedParagraphLayout> {
        if let Some(entry) = self.entries.get(&key.node_id) {
            if entry.key == *key {
                let tick = self.access_tick.fetch_add(1, Ordering::Relaxed) + 1;
                entry.last_used.store(tick, Ordering::Relaxed);
                self.metrics.hits.fetch_add(1, Ordering::Relaxed);
                return Some(&entry.layout);
            }
        }
        self.metrics.misses.fetch_add(1, Ordering::Relaxed);
        None
    }

    /// Inserts or updates the cached layout for a paragraph, enforcing an LRU upper bound.
    pub fn insert(&mut self, key: ParagraphCacheKey, lines: Vec<LineBox>) {
        const MAX_CACHE_ENTRIES: usize = 4096;
        if self.entries.len() >= MAX_CACHE_ENTRIES && !self.entries.contains_key(&key.node_id) {
            let evict_count = MAX_CACHE_ENTRIES / 4;
            let mut candidates: Vec<(u64, NodeId)> = self
                .entries
                .iter()
                .map(|(id, e)| (e.last_used.load(Ordering::Relaxed), *id))
                .collect();
            candidates.sort_unstable_by_key(|&(tick, _)| tick);
            let removed = candidates.len().min(evict_count);
            for &(_, id) in candidates.iter().take(removed) {
                self.entries.remove(&id);
            }
            self.metrics.evictions.fetch_add(removed, Ordering::Relaxed);
        }
        let line_count = lines.len();
        let total_height = lines.iter().map(|l| l.height).sum::<f32>();
        let layout = CachedParagraphLayout {
            lines,
            total_height,
            line_count,
        };
        let tick = self.access_tick.fetch_add(1, Ordering::Relaxed) + 1;
        self.entries.insert(
            key.node_id,
            CacheEntry {
                key,
                layout,
                last_used: AtomicU64::new(tick),
            },
        );
    }

    /// Invalidates a specific paragraph by NodeId.
    pub fn invalidate(&mut self, node_id: NodeId) -> bool {
        if self.entries.remove(&node_id).is_some() {
            self.metrics.evictions.fetch_add(1, Ordering::Relaxed);
            true
        } else {
            false
        }
    }

    /// Clears all cached entries.
    pub fn clear(&mut self) {
        let count = self.entries.len();
        self.entries.clear();
        self.metrics.evictions.fetch_add(count, Ordering::Relaxed);
    }

    /// Number of cached paragraphs.
    pub fn len(&self) -> usize {
        self.entries.len()
    }

    pub fn is_empty(&self) -> bool {
        self.entries.is_empty()
    }

    /// Returns reference to cache metrics.
    pub fn metrics(&self) -> &CacheMetrics {
        &self.metrics
    }

    /// Returns approximate memory consumed by cache entries in bytes.
    pub fn approx_memory_bytes(&self) -> usize {
        let entry_base = std::mem::size_of::<(NodeId, CacheEntry)>();
        let mut total = self.entries.len() * entry_base;
        for entry in self.entries.values() {
            let layout = &entry.layout;
            total += layout.lines.len() * std::mem::size_of::<crate::geometry::LineBox>();
            for line in &layout.lines {
                total += line.text.len();
                total += line.glyphs.len() * std::mem::size_of::<crate::geometry::GlyphBox>();
            }
        }
        total
    }

    /// Returns snapshot of cache metrics.
    pub fn snapshot(&self) -> CacheMetricsSnapshot {
        CacheMetricsSnapshot {
            hits: self.metrics.hit_count(),
            misses: self.metrics.miss_count(),
            evictions: self.metrics.eviction_count(),
            hit_ratio: self.metrics.hit_ratio(),
            entry_count: self.entries.len(),
            approx_memory_bytes: self.approx_memory_bytes(),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use tok_core::id::FractionalIndex;

    #[test]
    fn test_paragraph_cache_hit_and_miss() {
        let mut cache = ParagraphLayoutCache::new();
        let p = ParagraphNode::new(FractionalIndex::initial(), "body", "שלום עליכם רבותי");
        let style = ParagraphStyle::default();
        let width = 450.0;

        let key = ParagraphLayoutCache::make_key(&p, &style, width);
        assert!(cache.get(&key).is_none());
        assert_eq!(cache.metrics().miss_count(), 1);

        cache.insert(key.clone(), Vec::new());
        assert_eq!(cache.len(), 1);

        let cached = cache.get(&key);
        assert!(cached.is_some());
        assert_eq!(cache.metrics().hit_count(), 1);

        // Edit text -> different key
        let mut edited_p = p.clone();
        edited_p.text.push_str(" עוד מילים");
        let edited_key = ParagraphLayoutCache::make_key(&edited_p, &style, width);
        assert_ne!(key, edited_key);
        assert!(cache.get(&edited_key).is_none());

        // Invalidate node
        assert!(cache.invalidate(p.id));
        assert!(cache.is_empty());
        assert_eq!(cache.metrics().eviction_count(), 1);
    }

    #[test]
    fn test_paragraph_cache_style_and_width_invalidation() {
        let mut cache = ParagraphLayoutCache::new();
        let p = ParagraphNode::new(FractionalIndex::initial(), "body", "טקסט קבוע");
        let style1 = ParagraphStyle::default();
        let mut style2 = ParagraphStyle::default();
        style2.font_size_pt = 14.0;

        let key1 = ParagraphLayoutCache::make_key(&p, &style1, 400.0);
        let key2 = ParagraphLayoutCache::make_key(&p, &style2, 400.0);
        let key3 = ParagraphLayoutCache::make_key(&p, &style1, 500.0);

        cache.insert(key1.clone(), Vec::new());
        assert!(cache.get(&key1).is_some());
        assert!(cache.get(&key2).is_none());
        assert!(cache.get(&key3).is_none());
    }
}
