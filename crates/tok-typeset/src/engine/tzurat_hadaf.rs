//! Authentic Vilna Shas Tzurat HaDaf (צורת הדף) 4-band layout solver.
//!
//! Geometry per page (RTL book convention):
//! - Odd page (Amud Aleph / עמוד א׳, spine on RIGHT): Tosafot LEFT (outer),
//!   Gemara CENTER, Rashi RIGHT (inner/spine).
//! - Even page (Amud Bet / עמוד ב׳, spine on LEFT): Rashi LEFT (inner/spine),
//!   Gemara CENTER, Tosafot RIGHT (outer).
//!
//! Vertical band partition (strictly non-overlapping):
//! 1. Top 4-line Bridge: Rashi (inner 50%) and Tosafot (outer 50%) only; no Gemara.
//! 2. 3-Column Core: [outer | gutter | primary | gutter | inner].
//! 3. Dynamic Expansion:
//!    - Case A (Gemara finished, both commentaries remain): 50/50 side-by-side.
//!    - Case B (One commentary finished, Gemara + survivor remain): 50/50 side-by-side.
//!    - Case C (Both commentaries finished, Gemara remains): 100% full width.
//! 4. Full-Width Single Survivor: sole remaining stream fills 100% content width.

use super::*;
use std::collections::BTreeMap;

/// Number of opening lines occupied solely by inner/outer commentaries above Gemara.
pub const TZURAT_BRIDGE_MAX_LINES: usize = 4;

/// Vertical gap separating consecutive horizontal bands (points).
const BAND_GAP_PT: f32 = 3.0;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
struct FlowCursor {
    para_idx: usize,
    byte_offset: usize,
}

impl FlowCursor {
    const fn start() -> Self {
        Self {
            para_idx: 0,
            byte_offset: 0,
        }
    }
}

struct PreparedFlow<'a> {
    id: String,
    paragraphs: Vec<(
        ParagraphNode,
        tok_core::styles::ParagraphStyle,
        String,
        f32,
        f32,
    )>,
    ratio: f32,
    _marker: std::marker::PhantomData<&'a ()>,
}

struct FillOutcome {
    lines: Vec<LineBox>,
    used_h: f32,
    next_cursor: FlowCursor,
    exhausted: bool,
}

fn has_remaining_content(flow: &PreparedFlow<'_>, cursor: FlowCursor) -> bool {
    let mut p_idx = cursor.para_idx;
    let mut b_off = cursor.byte_offset;
    while let Some((p, _, _, _, _)) = flow.paragraphs.get(p_idx) {
        if p.text.trim().is_empty() {
            if p.image.is_some() || p.ornament.is_some() || p.table.is_some() {
                return true;
            }
            p_idx += 1;
            b_off = 0;
            continue;
        }
        if b_off < p.text.len() && p.text[b_off..].chars().any(|c| !c.is_whitespace()) {
            return true;
        }
        p_idx += 1;
        b_off = 0;
    }
    false
}

fn slice_paragraph_at_byte(p_node: &ParagraphNode, byte_offset: usize) -> Option<ParagraphNode> {
    let full_text = p_node.text.as_str();
    if byte_offset == 0 {
        return Some(p_node.clone());
    }
    if byte_offset >= full_text.len() || !full_text.is_char_boundary(byte_offset) {
        return None;
    }
    let sub_text = &full_text[byte_offset..];
    if sub_text.trim().is_empty() {
        return None;
    }
    let mut sub = p_node.clone();
    sub.text = sub_text.to_string();
    sub.id = p_node.id;
    sub.spans = p_node
        .spans
        .iter()
        .filter_map(|sp| {
            if sp.end <= byte_offset {
                return None;
            }
            let s = sp.start.saturating_sub(byte_offset);
            let e = sp.end.saturating_sub(byte_offset).min(sub_text.len());
            if e > s {
                let mut c = sp.clone();
                c.start = s;
                c.end = e;
                Some(c)
            } else {
                None
            }
        })
        .collect();
    sub.inline_notes = p_node
        .inline_notes
        .iter()
        .filter_map(|n| {
            if n.char_offset < byte_offset {
                return None;
            }
            let mut c = n.clone();
            c.char_offset = n.char_offset.saturating_sub(byte_offset);
            Some(c)
        })
        .collect();
    Some(sub)
}

fn next_byte_offset_after_lines(
    full_text: &str,
    base_offset: usize,
    placed_slice: &[LineBox],
    remaining_slice: &[LineBox],
) -> usize {
    if let Some(min_rem) = remaining_slice
        .iter()
        .flat_map(|l| l.glyphs.iter())
        .map(|g| g.cluster as usize)
        .min()
    {
        if min_rem > base_offset && min_rem < full_text.len() && full_text.is_char_boundary(min_rem)
        {
            let trimmed = full_text[min_rem..].trim_start();
            let trimmed_off = full_text.len() - trimmed.len();
            if trimmed_off > base_offset && full_text.is_char_boundary(trimmed_off) {
                return trimmed_off;
            }
            return min_rem;
        }
    }
    if let Some(max_used) = placed_slice
        .iter()
        .flat_map(|l| l.glyphs.iter())
        .map(|g| g.cluster as usize)
        .max()
    {
        if max_used >= base_offset && max_used < full_text.len() {
            let mut advance = max_used;
            if let Some(ch) = full_text[advance..].chars().next() {
                advance += ch.len_utf8();
            }
            while advance < full_text.len() && !full_text.is_char_boundary(advance) {
                advance += 1;
            }
            let trimmed = full_text[advance..].trim_start();
            let trimmed_off = full_text.len() - trimmed.len();
            if trimmed_off > base_offset && full_text.is_char_boundary(trimmed_off) {
                return trimmed_off;
            }
            if advance > base_offset {
                return advance;
            }
        }
    }
    full_text.len()
}

fn advance_if_empty_tail(flow: &PreparedFlow<'_>, mut cursor: FlowCursor) -> FlowCursor {
    while let Some((p, _, _, _, _)) = flow.paragraphs.get(cursor.para_idx) {
        if p.text.trim().is_empty() {
            if p.image.is_some() || p.ornament.is_some() || p.table.is_some() {
                return cursor;
            }
            cursor.para_idx += 1;
            cursor.byte_offset = 0;
            continue;
        }
        if cursor.byte_offset >= p.text.len()
            || !p.text[cursor.byte_offset..]
                .chars()
                .any(|c| !c.is_whitespace())
        {
            cursor.para_idx += 1;
            cursor.byte_offset = 0;
            continue;
        }
        break;
    }
    cursor
}

impl TypesettingEngine {
    pub(super) fn should_use_tzurat_hadaf_solver(
        doc: &DocumentRoot,
        sec: &tok_core::model::SectionNode,
        classification_family: &LayoutFamily,
        flow_specs: &[FlowGeometrySpec],
    ) -> bool {
        if !matches!(classification_family, LayoutFamily::TzuratHaDaf { .. }) {
            return false;
        }
        let has_multi_col_app = flow_specs.iter().any(|s| {
            doc.find_apparatus(&s.flow_id.0)
                .is_some_and(|a| a.columns > 1)
        });
        if has_multi_col_app {
            return false;
        }
        let has_primary = flow_specs.iter().any(|s| {
            s.role == FlowPlacementRole::Primary && sec.flows.iter().any(|f| f.id == s.flow_id)
        });
        let has_inner = flow_specs.iter().any(|s| {
            s.role == FlowPlacementRole::InnerSpine && sec.flows.iter().any(|f| f.id == s.flow_id)
        });
        let has_outer = flow_specs.iter().any(|s| {
            s.role == FlowPlacementRole::OuterMargin && sec.flows.iter().any(|f| f.id == s.flow_id)
        });
        has_primary && has_inner && has_outer
    }

    fn prepare_tzurat_flow<'a>(
        &self,
        doc: &'a DocumentRoot,
        flow: &'a Flow,
        is_primary: bool,
        ratio: f32,
        has_grep_rules: bool,
    ) -> PreparedFlow<'a> {
        let app_cfg = doc.find_apparatus(&flow.id.0);
        let mut paragraphs = Vec::with_capacity(flow.paragraphs.len());

        for p in &flow.paragraphs {
            let p_eff = if has_grep_rules {
                let mut cloned = p.clone();
                cloned.spans = doc.effective_spans_for_paragraph(p, Some(&flow.id.0));
                cloned
            } else {
                p.clone()
            };
            let style = p.effective_style(&doc.paragraph_styles);

            let (mut font_family, mut font_size, mut line_height) = {
                let (font, sz, lh) = (
                    self.font_manager
                        .face_for(&style.font_family, style.font_weight),
                    style.font_size_pt,
                    style.line_height_pt,
                );
                let has_explicit_style = doc.paragraph_styles.iter().any(|s| s.id == p.style_id)
                    || !p.style_patches.is_empty();
                let low = flow.id.0.to_ascii_lowercase();
                let is_commentary_name = low.contains("rashi")
                    || low.contains("tosaf")
                    || low.contains("comment")
                    || flow.id.0.contains("רש\"י")
                    || flow.id.0.contains("רש״י")
                    || flow.id.0.contains("תוספ");
                let style_is_generic_default = p.style_patches.is_empty()
                    && (style.font_family.is_empty() || style.font_family == "Frank Ruhl Libre")
                    && (p.style_id == "body" || p.style_id == "default" || p.style_id.is_empty());
                if has_explicit_style && !(is_commentary_name && style_is_generic_default) {
                    (font, sz, lh)
                } else {
                    let fam = if is_primary {
                        "Frank Ruhl Libre"
                    } else {
                        "Noto Rashi Hebrew"
                    };
                    let default_sz = if is_primary { 13.5 } else { 10.5 };
                    (fam.to_string(), default_sz, default_sz * 1.45)
                }
            };

            if let Some(app) = app_cfg {
                if let Some(ref fam) = app.font_family {
                    font_family = self.font_manager.face_for(fam, style.font_weight);
                }
                if let Some(sz) = app.font_size_pt {
                    if sz > 0.0 {
                        font_size = sz;
                    }
                }
                if let Some(lh) = app.line_height_pt {
                    if lh > 0.0 {
                        line_height = lh;
                    }
                }
            }

            paragraphs.push((p_eff, style, font_family, font_size, line_height));
        }

        PreparedFlow {
            id: flow.id.0.clone(),
            paragraphs,
            ratio,
            _marker: std::marker::PhantomData,
        }
    }

    #[allow(clippy::too_many_arguments)]
    fn shape_para_slice<'a>(
        &'a self,
        sessions: &mut BTreeMap<String, ShapingSession<'a>>,
        p_node: &ParagraphNode,
        style: &tok_core::styles::ParagraphStyle,
        font_family: &str,
        font_size: f32,
        line_height: f32,
        width_pt: f32,
        byte_offset: usize,
    ) -> Vec<LineBox> {
        let Some(sub_para) = slice_paragraph_at_byte(p_node, byte_offset) else {
            return Vec::new();
        };
        let profile = MeasureProfile::uniform(width_pt.max(20.0));
        let mut lines = if byte_offset == 0 && style.drop_cap.as_ref().is_some_and(|dc| dc.enabled)
        {
            self.typeset_paragraph_shaped_with_style(
                &sub_para,
                Some(style),
                font_family,
                &profile,
                font_size,
                line_height,
            )
        } else {
            let session = sessions
                .entry(font_family.to_string())
                .or_insert_with(|| self.font_manager.session(font_family));
            Self::typeset_with_session_shaped_full(
                session,
                &sub_para,
                Some(style),
                &profile,
                font_size,
                line_height,
                Some(&self.config.masoretic_typography),
                Some(&self.config.justification),
            )
        };
        if byte_offset > 0 {
            for line in &mut lines {
                for g in &mut line.glyphs {
                    g.cluster += byte_offset as u32;
                }
            }
        }
        lines
    }

    #[allow(clippy::too_many_arguments)]
    fn fill_flow_into_height<'a>(
        &'a self,
        sessions: &mut BTreeMap<String, ShapingSession<'a>>,
        flow: &PreparedFlow<'_>,
        start_cursor: FlowCursor,
        width_pt: f32,
        avail_h: f32,
        max_lines: usize,
        allow_first_line: bool,
    ) -> FillOutcome {
        let mut cursor = advance_if_empty_tail(flow, start_cursor);
        let mut frame_lines: Vec<LineBox> = Vec::new();
        let mut current_h = 0.0_f32;
        let mut active_drop_cap_bottom = 0.0_f32;
        let mut visual_line_count = 0usize;

        while cursor.para_idx < flow.paragraphs.len() {
            if visual_line_count >= max_lines {
                break;
            }
            let (p_node, style, font_fam, font_sz, line_h) = &flow.paragraphs[cursor.para_idx];

            if p_node.text.trim().is_empty()
                && p_node.image.is_none()
                && p_node.ornament.is_none()
                && p_node.table.is_none()
            {
                cursor.para_idx += 1;
                cursor.byte_offset = 0;
                continue;
            }

            let base_off = cursor.byte_offset;
            let para_lines = self.shape_para_slice(
                sessions, p_node, style, font_fam, *font_sz, *line_h, width_pt, base_off,
            );
            if para_lines.is_empty() {
                cursor.para_idx += 1;
                cursor.byte_offset = 0;
                continue;
            }

            let mut taken = 0usize;
            while taken < para_lines.len() {
                if visual_line_count >= max_lines {
                    break;
                }
                let line = &para_lines[taken];
                let delta_h = if line.is_drop_cap { 0.0 } else { line.height };
                let fits = current_h + delta_h <= avail_h + 0.5;
                if !fits && (!frame_lines.is_empty() || !allow_first_line) {
                    break;
                }

                let mut positioned = line.clone();
                if positioned.is_drop_cap {
                    let local_base = if positioned.baseline_y > 0.0 {
                        positioned.baseline_y
                    } else {
                        positioned.height * 0.82
                    };
                    positioned.baseline_y = current_h + local_base;
                    positioned.line_index = frame_lines.len();
                    active_drop_cap_bottom =
                        active_drop_cap_bottom.max(current_h + positioned.height);
                } else {
                    positioned.baseline_y = current_h + positioned.height;
                    positioned.line_index = frame_lines.len();
                    current_h += positioned.height;
                    visual_line_count += 1;
                    let next_same_para = taken + 1 < para_lines.len();
                    if !next_same_para && current_h < active_drop_cap_bottom {
                        current_h = active_drop_cap_bottom;
                    }
                }
                frame_lines.push(positioned);
                taken += 1;
            }

            if taken == 0 {
                break;
            } else if taken == para_lines.len() {
                cursor.para_idx += 1;
                cursor.byte_offset = 0;
            } else {
                let next_off = next_byte_offset_after_lines(
                    &p_node.text,
                    base_off,
                    &para_lines[..taken],
                    &para_lines[taken..],
                );
                if next_off >= p_node.text.len()
                    || !p_node.text[next_off..].chars().any(|c| !c.is_whitespace())
                {
                    cursor.para_idx += 1;
                    cursor.byte_offset = 0;
                } else {
                    cursor.byte_offset = next_off;
                }
                break;
            }
        }

        let next_cursor = advance_if_empty_tail(flow, cursor);
        let exhausted = !has_remaining_content(flow, next_cursor);
        let used_h = current_h.max(active_drop_cap_bottom);
        FillOutcome {
            lines: frame_lines,
            used_h,
            next_cursor,
            exhausted,
        }
    }

    fn count_non_drop_cap_lines(lines: &[LineBox]) -> usize {
        lines.iter().filter(|l| !l.is_drop_cap).count()
    }

    fn normalized_three_ratios(primary_r: f32, inner_r: f32, outer_r: f32) -> (f32, f32, f32) {
        let sum = primary_r + inner_r + outer_r;
        if sum > 0.0 && sum.is_finite() {
            (primary_r / sum, inner_r / sum, outer_r / sum)
        } else {
            (0.40, 0.28, 0.32)
        }
    }

    fn make_frame(
        frame_id: String,
        flow_id: String,
        x: f32,
        y: f32,
        w: f32,
        h: f32,
        lines: Vec<LineBox>,
    ) -> TextFrameBox {
        TextFrameBox {
            frame_id,
            flow_id,
            rect: PhysicalRect::new(x, y, w.max(0.0), h.max(0.0)),
            lines,
        }
    }

    /// Typesets a classic Talmud / Tzurat HaDaf document using the authentic 4-band Vilna layout.
    pub(super) fn typeset_document_tzurat_hadaf(
        &self,
        doc: &DocumentRoot,
        first_sec: &tok_core::model::SectionNode,
        flow_specs: &[FlowGeometrySpec],
    ) -> Vec<PageLayoutBox> {
        let content_fallback = self.content_rect_for_side(SpreadSide::Recto);
        let has_style_span_rules = doc.paragraph_styles.iter().any(|s| {
            !s.nested_styles.is_empty() || !s.grep_styles.is_empty() || s.based_on.is_some()
        });
        let has_grep_rules = !doc.grep_rules.is_empty() || has_style_span_rules;

        let primary_spec = flow_specs
            .iter()
            .find(|s| s.role == FlowPlacementRole::Primary);
        let inner_spec = flow_specs
            .iter()
            .find(|s| s.role == FlowPlacementRole::InnerSpine);
        let outer_spec = flow_specs
            .iter()
            .find(|s| s.role == FlowPlacementRole::OuterMargin);
        let footnote_specs: Vec<&FlowGeometrySpec> = flow_specs
            .iter()
            .filter(|s| crate::multi_flow::is_bottom_band_spec(s))
            .collect();

        let primary_flow_opt = primary_spec
            .and_then(|s| first_sec.flows.iter().find(|f| f.id == s.flow_id))
            .map(|f| {
                let r = primary_spec.and_then(|s| s.width_ratio).unwrap_or(0.40);
                self.prepare_tzurat_flow(doc, f, true, r, has_grep_rules)
            });
        let inner_flow_opt = inner_spec
            .and_then(|s| first_sec.flows.iter().find(|f| f.id == s.flow_id))
            .map(|f| {
                let r = inner_spec.and_then(|s| s.width_ratio).unwrap_or(0.28);
                self.prepare_tzurat_flow(doc, f, false, r, has_grep_rules)
            });
        let outer_flow_opt = outer_spec
            .and_then(|s| first_sec.flows.iter().find(|f| f.id == s.flow_id))
            .map(|f| {
                let r = outer_spec.and_then(|s| s.width_ratio).unwrap_or(0.32);
                self.prepare_tzurat_flow(doc, f, false, r, has_grep_rules)
            });
        let fn_flows: Vec<PreparedFlow<'_>> = footnote_specs
            .iter()
            .filter_map(|s| {
                first_sec
                    .flows
                    .iter()
                    .find(|f| f.id == s.flow_id)
                    .map(|f| self.prepare_tzurat_flow(doc, f, false, 1.0, has_grep_rules))
            })
            .collect();

        let Some(ref primary_flow) = primary_flow_opt else {
            return vec![self.new_page(
                1,
                content_fallback.width,
                content_fallback.height,
                Vec::new(),
                None,
                "gemara",
            )];
        };

        let mut p_cur = FlowCursor::start();
        let mut in_cur = FlowCursor::start();
        let mut out_cur = FlowCursor::start();
        let mut fn_curs: Vec<FlowCursor> = vec![FlowCursor::start(); fn_flows.len()];

        let is_doc_rtl = doc.metadata.progression != tok_core::styles::Progression::Ltr;
        let mut sessions: BTreeMap<String, ShapingSession<'_>> = BTreeMap::new();
        let mut pages: Vec<PageLayoutBox> = Vec::new();
        let mut current_page_num = 1usize;

        loop {
            let p_rem = has_remaining_content(primary_flow, p_cur);
            let in_rem = inner_flow_opt
                .as_ref()
                .is_some_and(|f| has_remaining_content(f, in_cur));
            let out_rem = outer_flow_opt
                .as_ref()
                .is_some_and(|f| has_remaining_content(f, out_cur));
            let any_fn_rem = fn_flows
                .iter()
                .zip(fn_curs.iter())
                .any(|(f, &c)| has_remaining_content(f, c));

            if !p_rem && !in_rem && !out_rem && !any_fn_rem {
                if current_page_num == 1 {
                    pages.push(self.new_page(
                        1,
                        content_fallback.width,
                        content_fallback.height,
                        Vec::new(),
                        None,
                        &primary_flow.id,
                    ));
                }
                break;
            }

            // RTL book convention: odd page 1 (Amud Aleph `ב.`) has spine on RIGHT;
            // even page 2 (Amud Bet `ב:`) has spine on LEFT.
            let is_spine_right = if is_doc_rtl {
                current_page_num % 2 == 1
            } else {
                current_page_num.is_multiple_of(2)
            };
            let spread_side = if is_spine_right {
                SpreadSide::Verso
            } else {
                SpreadSide::Recto
            };
            let content = self.content_rect_for_side(spread_side);
            let left_x = content.x;
            let content_w = content.width;
            let mut cursor_y = content.y;
            let mut body_bottom = content.y + content.height;
            let gutter = MultiFlowSolver::DEFAULT_GUTTER_PT.min(content_w * 0.05);

            let mut page_frames: Vec<TextFrameBox> = Vec::new();
            let mut any_lines_placed = false;

            // Reserve bottom footnote band(s) if any exist and have remaining lines.
            let mut fn_frames: Vec<TextFrameBox> = Vec::new();
            if any_fn_rem {
                let mut reserved_fn_h = 0.0_f32;
                let max_fn_total_h = content.height * 0.40;
                for (idx, fn_flow) in fn_flows.iter().enumerate() {
                    if !has_remaining_content(fn_flow, fn_curs[idx]) {
                        continue;
                    }
                    let budget = (max_fn_total_h - reserved_fn_h).max(0.0);
                    if budget < 14.0 {
                        break;
                    }
                    let res = self.fill_flow_into_height(
                        &mut sessions,
                        fn_flow,
                        fn_curs[idx],
                        content_w,
                        budget,
                        usize::MAX,
                        false,
                    );
                    if !res.lines.is_empty() {
                        let gap = self.config.footnote_gap_pt.max(8.0);
                        let fy = body_bottom - reserved_fn_h - res.used_h;
                        fn_frames.push(Self::make_frame(
                            format!("frame_{}_{}", current_page_num, fn_flow.id),
                            fn_flow.id.clone(),
                            left_x,
                            fy,
                            content_w,
                            res.used_h,
                            res.lines,
                        ));
                        reserved_fn_h += res.used_h + gap;
                        fn_curs[idx] = res.next_cursor;
                        any_lines_placed = true;
                    }
                }
                body_bottom = (body_bottom - reserved_fn_h).max(cursor_y);
            }

            let half_w = ((content_w - gutter) / 2.0).max(20.0);
            let half_right_x = left_x + half_w + gutter;

            let inner_ref = inner_flow_opt.as_ref();
            let outer_ref = outer_flow_opt.as_ref();

            // Helper mapping inner/outer to left/right according to spine side.
            let left_comm_is_outer = is_spine_right;

            let mut primary_expanded_flag = false;
            let mut inner_placed_on_page = false;
            let mut outer_placed_on_page = false;

            // --- BAND 1: Top 4-line Bridge (Rashi & Tosafot only, no Gemara) ---
            if p_rem && in_rem && out_rem {
                let in_flow = inner_ref.expect("inner_rem implies inner_ref");
                let out_flow = outer_ref.expect("out_rem implies outer_ref");
                let rem_h = (body_bottom - cursor_y).max(0.0);

                if rem_h >= 10.0 {
                    let in_res = self.fill_flow_into_height(
                        &mut sessions,
                        in_flow,
                        in_cur,
                        half_w,
                        rem_h,
                        TZURAT_BRIDGE_MAX_LINES,
                        true,
                    );
                    let out_res = self.fill_flow_into_height(
                        &mut sessions,
                        out_flow,
                        out_cur,
                        half_w,
                        rem_h,
                        TZURAT_BRIDGE_MAX_LINES,
                        true,
                    );

                    if !in_res.lines.is_empty() || !out_res.lines.is_empty() {
                        let (in_x, out_x) = if left_comm_is_outer {
                            (half_right_x, left_x)
                        } else {
                            (left_x, half_right_x)
                        };
                        let mut band_h = 0.0_f32;
                        if !in_res.lines.is_empty() {
                            band_h = band_h.max(in_res.used_h);
                            in_cur = in_res.next_cursor;
                            inner_placed_on_page = true;
                            any_lines_placed = true;
                            page_frames.push(Self::make_frame(
                                format!("frame_{}_{}_bridge", current_page_num, in_flow.id),
                                in_flow.id.clone(),
                                in_x,
                                cursor_y,
                                half_w,
                                in_res.used_h,
                                in_res.lines,
                            ));
                        }
                        if !out_res.lines.is_empty() {
                            band_h = band_h.max(out_res.used_h);
                            out_cur = out_res.next_cursor;
                            outer_placed_on_page = true;
                            any_lines_placed = true;
                            page_frames.push(Self::make_frame(
                                format!("frame_{}_{}_bridge", current_page_num, out_flow.id),
                                out_flow.id.clone(),
                                out_x,
                                cursor_y,
                                half_w,
                                out_res.used_h,
                                out_res.lines,
                            ));
                        }
                        cursor_y += band_h + BAND_GAP_PT;
                    }
                }
            }

            // --- BAND 2: 3-Column Core ---
            {
                let p_rem = has_remaining_content(primary_flow, p_cur);
                let in_rem = inner_ref.is_some_and(|f| has_remaining_content(f, in_cur));
                let out_rem = outer_ref.is_some_and(|f| has_remaining_content(f, out_cur));
                let rem_h = (body_bottom - cursor_y).max(0.0);

                if p_rem && in_rem && out_rem && rem_h >= 10.0 {
                    let in_flow = inner_ref.expect("inner_rem implies inner_ref");
                    let out_flow = outer_ref.expect("out_rem implies outer_ref");
                    let (p_rat, in_rat, out_rat) = Self::normalized_three_ratios(
                        primary_flow.ratio,
                        in_flow.ratio,
                        out_flow.ratio,
                    );
                    let usable_w = (content_w - 2.0 * gutter).max(60.0);
                    let w_p = (usable_w * p_rat).max(20.0);
                    let w_in = (usable_w * in_rat).max(20.0);
                    let w_out = (usable_w - w_p - w_in).max(20.0);
                    let _ = out_rat;

                    let (out_x, p_x, in_x) = if left_comm_is_outer {
                        (
                            left_x,
                            left_x + w_out + gutter,
                            left_x + w_out + gutter + w_p + gutter,
                        )
                    } else {
                        (
                            left_x + w_in + gutter + w_p + gutter,
                            left_x + w_in + gutter,
                            left_x,
                        )
                    };

                    let p_full = self.fill_flow_into_height(
                        &mut sessions,
                        primary_flow,
                        p_cur,
                        w_p,
                        rem_h,
                        usize::MAX,
                        true,
                    );
                    let in_full = self.fill_flow_into_height(
                        &mut sessions,
                        in_flow,
                        in_cur,
                        w_in,
                        rem_h,
                        usize::MAX,
                        true,
                    );
                    let out_full = self.fill_flow_into_height(
                        &mut sessions,
                        out_flow,
                        out_cur,
                        w_out,
                        rem_h,
                        usize::MAX,
                        true,
                    );

                    // Terminate Band 2 cleanly at the earliest finishing stream if substantial
                    // vertical room remains for wider expansion bands below.
                    let mut cut_h: Option<f32> = None;
                    for (exh, h) in [
                        (p_full.exhausted, p_full.used_h),
                        (in_full.exhausted, in_full.used_h),
                        (out_full.exhausted, out_full.used_h),
                    ] {
                        if exh && h > 0.0 && h < rem_h - MultiFlowSolver::L_SHAPE_MIN_GAP_PT {
                            cut_h = Some(match cut_h {
                                Some(prev) => prev.min(h),
                                None => h,
                            });
                        }
                    }

                    let (p_res, in_res, out_res) = if let Some(target_h) = cut_h {
                        let p_r = if p_full.exhausted && p_full.used_h <= target_h + 0.5 {
                            p_full
                        } else {
                            self.fill_flow_into_height(
                                &mut sessions,
                                primary_flow,
                                p_cur,
                                w_p,
                                target_h,
                                usize::MAX,
                                true,
                            )
                        };
                        let in_r = if in_full.exhausted && in_full.used_h <= target_h + 0.5 {
                            in_full
                        } else {
                            self.fill_flow_into_height(
                                &mut sessions,
                                in_flow,
                                in_cur,
                                w_in,
                                target_h,
                                usize::MAX,
                                true,
                            )
                        };
                        let out_r = if out_full.exhausted && out_full.used_h <= target_h + 0.5 {
                            out_full
                        } else {
                            self.fill_flow_into_height(
                                &mut sessions,
                                out_flow,
                                out_cur,
                                w_out,
                                target_h,
                                usize::MAX,
                                true,
                            )
                        };
                        (p_r, in_r, out_r)
                    } else {
                        (p_full, in_full, out_full)
                    };

                    let mut band_h = 0.0_f32;
                    if !p_res.lines.is_empty() {
                        band_h = band_h.max(p_res.used_h);
                        p_cur = p_res.next_cursor;
                        any_lines_placed = true;
                        page_frames.push(Self::make_frame(
                            format!("frame_{}_{}", current_page_num, primary_flow.id),
                            primary_flow.id.clone(),
                            p_x,
                            cursor_y,
                            w_p,
                            p_res.used_h,
                            p_res.lines,
                        ));
                    }
                    if !in_res.lines.is_empty() {
                        band_h = band_h.max(in_res.used_h);
                        in_cur = in_res.next_cursor;
                        inner_placed_on_page = true;
                        any_lines_placed = true;
                        page_frames.push(Self::make_frame(
                            format!("frame_{}_{}_core", current_page_num, in_flow.id),
                            in_flow.id.clone(),
                            in_x,
                            cursor_y,
                            w_in,
                            in_res.used_h,
                            in_res.lines,
                        ));
                    }
                    if !out_res.lines.is_empty() {
                        band_h = band_h.max(out_res.used_h);
                        out_cur = out_res.next_cursor;
                        outer_placed_on_page = true;
                        any_lines_placed = true;
                        page_frames.push(Self::make_frame(
                            format!("frame_{}_{}_core", current_page_num, out_flow.id),
                            out_flow.id.clone(),
                            out_x,
                            cursor_y,
                            w_out,
                            out_res.used_h,
                            out_res.lines,
                        ));
                    }
                    if band_h > 0.0 {
                        cursor_y += band_h + BAND_GAP_PT;
                    }
                }
            }

            // --- BAND 3: Dynamic 2-Column Side-by-Side Expansion (50% / 50%) ---
            {
                let p_rem = has_remaining_content(primary_flow, p_cur);
                let in_rem = inner_ref.is_some_and(|f| has_remaining_content(f, in_cur));
                let out_rem = outer_ref.is_some_and(|f| has_remaining_content(f, out_cur));
                let rem_h = (body_bottom - cursor_y).max(0.0);

                // Case A: Gemara finished, both commentaries expand 50/50 side-by-side.
                if !p_rem && in_rem && out_rem && rem_h >= 10.0 {
                    let in_flow = inner_ref.expect("inner_rem implies inner_ref");
                    let out_flow = outer_ref.expect("out_rem implies outer_ref");

                    let in_full = self.fill_flow_into_height(
                        &mut sessions,
                        in_flow,
                        in_cur,
                        half_w,
                        rem_h,
                        usize::MAX,
                        true,
                    );
                    let out_full = self.fill_flow_into_height(
                        &mut sessions,
                        out_flow,
                        out_cur,
                        half_w,
                        rem_h,
                        usize::MAX,
                        true,
                    );

                    let mut cut_h: Option<f32> = None;
                    for (exh, h) in [
                        (in_full.exhausted, in_full.used_h),
                        (out_full.exhausted, out_full.used_h),
                    ] {
                        if exh && h > 0.0 && h < rem_h - MultiFlowSolver::L_SHAPE_MIN_GAP_PT {
                            cut_h = Some(match cut_h {
                                Some(prev) => prev.min(h),
                                None => h,
                            });
                        }
                    }

                    let (in_res, out_res) = if let Some(target_h) = cut_h {
                        let in_r = if in_full.exhausted && in_full.used_h <= target_h + 0.5 {
                            in_full
                        } else {
                            self.fill_flow_into_height(
                                &mut sessions,
                                in_flow,
                                in_cur,
                                half_w,
                                target_h,
                                usize::MAX,
                                true,
                            )
                        };
                        let out_r = if out_full.exhausted && out_full.used_h <= target_h + 0.5 {
                            out_full
                        } else {
                            self.fill_flow_into_height(
                                &mut sessions,
                                out_flow,
                                out_cur,
                                half_w,
                                target_h,
                                usize::MAX,
                                true,
                            )
                        };
                        (in_r, out_r)
                    } else {
                        (in_full, out_full)
                    };

                    let (in_x, out_x) = if left_comm_is_outer {
                        (half_right_x, left_x)
                    } else {
                        (left_x, half_right_x)
                    };

                    let mut band_h = 0.0_f32;
                    if !in_res.lines.is_empty() {
                        let fid = if inner_placed_on_page {
                            format!("{}_expansion", in_flow.id)
                        } else {
                            in_flow.id.clone()
                        };
                        band_h = band_h.max(in_res.used_h);
                        in_cur = in_res.next_cursor;
                        inner_placed_on_page = true;
                        any_lines_placed = true;
                        page_frames.push(Self::make_frame(
                            format!("frame_{}_{}_exp_half", current_page_num, in_flow.id),
                            fid,
                            in_x,
                            cursor_y,
                            half_w,
                            in_res.used_h,
                            in_res.lines,
                        ));
                    }
                    if !out_res.lines.is_empty() {
                        let fid = if outer_placed_on_page {
                            format!("{}_expansion", out_flow.id)
                        } else {
                            out_flow.id.clone()
                        };
                        band_h = band_h.max(out_res.used_h);
                        out_cur = out_res.next_cursor;
                        outer_placed_on_page = true;
                        any_lines_placed = true;
                        page_frames.push(Self::make_frame(
                            format!("frame_{}_{}_exp_half", current_page_num, out_flow.id),
                            fid,
                            out_x,
                            cursor_y,
                            half_w,
                            out_res.used_h,
                            out_res.lines,
                        ));
                    }
                    if band_h > 0.0 {
                        cursor_y += band_h + BAND_GAP_PT;
                    }
                }
                // Case B: Exactly one commentary finished; Gemara + surviving commentary 50/50.
                else if p_rem && (in_rem ^ out_rem) && rem_h >= 10.0 {
                    let (surv_flow, surv_is_inner) = if in_rem {
                        (inner_ref.expect("in_rem"), true)
                    } else {
                        (outer_ref.expect("out_rem"), false)
                    };
                    let surv_cur = if surv_is_inner { in_cur } else { out_cur };
                    let surv_already_placed = if surv_is_inner {
                        inner_placed_on_page
                    } else {
                        outer_placed_on_page
                    };
                    let (p_x, surv_x) = if (surv_is_inner && !left_comm_is_outer)
                        || (!surv_is_inner && left_comm_is_outer)
                    {
                        (half_right_x, left_x)
                    } else {
                        (left_x, half_right_x)
                    };

                    let p_full = self.fill_flow_into_height(
                        &mut sessions,
                        primary_flow,
                        p_cur,
                        half_w,
                        rem_h,
                        usize::MAX,
                        true,
                    );
                    let s_full = self.fill_flow_into_height(
                        &mut sessions,
                        surv_flow,
                        surv_cur,
                        half_w,
                        rem_h,
                        usize::MAX,
                        true,
                    );

                    let mut cut_h: Option<f32> = None;
                    for (exh, h) in [
                        (p_full.exhausted, p_full.used_h),
                        (s_full.exhausted, s_full.used_h),
                    ] {
                        if exh && h > 0.0 && h < rem_h - MultiFlowSolver::L_SHAPE_MIN_GAP_PT {
                            cut_h = Some(match cut_h {
                                Some(prev) => prev.min(h),
                                None => h,
                            });
                        }
                    }

                    let (p_res, s_res) = if let Some(target_h) = cut_h {
                        let p_r = if p_full.exhausted && p_full.used_h <= target_h + 0.5 {
                            p_full
                        } else {
                            self.fill_flow_into_height(
                                &mut sessions,
                                primary_flow,
                                p_cur,
                                half_w,
                                target_h,
                                usize::MAX,
                                true,
                            )
                        };
                        let s_r = if s_full.exhausted && s_full.used_h <= target_h + 0.5 {
                            s_full
                        } else {
                            self.fill_flow_into_height(
                                &mut sessions,
                                surv_flow,
                                surv_cur,
                                half_w,
                                target_h,
                                usize::MAX,
                                true,
                            )
                        };
                        (p_r, s_r)
                    } else {
                        (p_full, s_full)
                    };

                    let p_line_count = Self::count_non_drop_cap_lines(&p_res.lines);
                    let mut band_h = 0.0_f32;
                    if !p_res.lines.is_empty() {
                        band_h = band_h.max(p_res.used_h);
                        p_cur = p_res.next_cursor;
                        primary_expanded_flag = true;
                        any_lines_placed = true;
                        page_frames.push(Self::make_frame(
                            format!("frame_{}_{}_pair", current_page_num, primary_flow.id),
                            primary_flow.id.clone(),
                            p_x,
                            cursor_y,
                            half_w,
                            p_res.used_h,
                            p_res.lines,
                        ));
                    }
                    if !s_res.lines.is_empty() {
                        // Label as `_expansion` when the survivor actually expands beneath
                        // a continuing primary column (rather than ending immediately alongside
                        // a 1-line primary heading before the full-width Band 4 expansion).
                        let mark_as_exp = surv_already_placed && p_line_count > 2;
                        let fid = if mark_as_exp {
                            format!("{}_expansion", surv_flow.id)
                        } else {
                            surv_flow.id.clone()
                        };
                        let frame_id = if mark_as_exp {
                            format!("frame_{}_{}_expansion", current_page_num, surv_flow.id)
                        } else {
                            format!("frame_{}_{}_pair", current_page_num, surv_flow.id)
                        };
                        band_h = band_h.max(s_res.used_h);
                        if surv_is_inner {
                            in_cur = s_res.next_cursor;
                            inner_placed_on_page = true;
                        } else {
                            out_cur = s_res.next_cursor;
                            outer_placed_on_page = true;
                        }
                        any_lines_placed = true;
                        page_frames.push(Self::make_frame(
                            frame_id,
                            fid,
                            surv_x,
                            cursor_y,
                            half_w,
                            s_res.used_h,
                            s_res.lines,
                        ));
                    }
                    if band_h > 0.0 {
                        cursor_y += band_h + BAND_GAP_PT;
                    }
                }
            }

            // --- BAND 4: 100% Full-Width Single Survivor ---
            {
                let p_rem = has_remaining_content(primary_flow, p_cur);
                let in_rem = inner_ref.is_some_and(|f| has_remaining_content(f, in_cur));
                let out_rem = outer_ref.is_some_and(|f| has_remaining_content(f, out_cur));
                let rem_h = (body_bottom - cursor_y).max(0.0);

                if rem_h >= 10.0 {
                    let survivor = match (p_rem, in_rem, out_rem) {
                        (true, false, false) => Some((primary_flow, 0u8)),
                        (false, true, false) => inner_ref.map(|f| (f, 1u8)),
                        (false, false, true) => outer_ref.map(|f| (f, 2u8)),
                        _ => None,
                    };
                    if let Some((surv_flow, kind)) = survivor {
                        let start_c = match kind {
                            0 => p_cur,
                            1 => in_cur,
                            _ => out_cur,
                        };
                        let res = self.fill_flow_into_height(
                            &mut sessions,
                            surv_flow,
                            start_c,
                            content_w,
                            rem_h,
                            usize::MAX,
                            true,
                        );
                        if !res.lines.is_empty() {
                            let already = match kind {
                                0 => primary_expanded_flag,
                                1 => inner_placed_on_page,
                                _ => outer_placed_on_page,
                            };
                            let fid = if already {
                                format!("{}_expansion", surv_flow.id)
                            } else {
                                surv_flow.id.clone()
                            };
                            match kind {
                                0 => p_cur = res.next_cursor,
                                1 => in_cur = res.next_cursor,
                                _ => out_cur = res.next_cursor,
                            }
                            any_lines_placed = true;
                            page_frames.push(Self::make_frame(
                                format!("frame_{}_{}_exp_full", current_page_num, surv_flow.id),
                                fid,
                                left_x,
                                cursor_y,
                                content_w,
                                res.used_h,
                                res.lines,
                            ));
                        }
                    }
                }
            }

            // Append footnote frames after body frames.
            page_frames.extend(fn_frames);

            let all_exhausted = !has_remaining_content(primary_flow, p_cur)
                && inner_ref.is_none_or(|f| !has_remaining_content(f, in_cur))
                && outer_ref.is_none_or(|f| !has_remaining_content(f, out_cur))
                && fn_flows
                    .iter()
                    .zip(fn_curs.iter())
                    .all(|(f, &c)| !has_remaining_content(f, c));

            let break_token = if !all_exhausted {
                let (p_idx, b_off, p_id) = if has_remaining_content(primary_flow, p_cur) {
                    (
                        p_cur.para_idx,
                        p_cur.byte_offset,
                        primary_flow.paragraphs.get(p_cur.para_idx).map(|x| x.0.id),
                    )
                } else if let Some(in_f) = inner_ref.filter(|f| has_remaining_content(f, in_cur)) {
                    (
                        in_cur.para_idx,
                        in_cur.byte_offset,
                        in_f.paragraphs.get(in_cur.para_idx).map(|x| x.0.id),
                    )
                } else if let Some(out_f) = outer_ref.filter(|f| has_remaining_content(f, out_cur))
                {
                    (
                        out_cur.para_idx,
                        out_cur.byte_offset,
                        out_f.paragraphs.get(out_cur.para_idx).map(|x| x.0.id),
                    )
                } else {
                    (0, 0, None)
                };
                Some(BreakToken {
                    section_index: 0,
                    paragraph_index: p_idx,
                    char_offset: b_off,
                    paragraph_id: p_id,
                })
            } else {
                None
            };

            pages.push(PageLayoutBox {
                page_index: current_page_num - 1,
                page_number_gematria: GematriaEngine::to_hebrew_numeral(current_page_num),
                dimensions: PhysicalRect::new(
                    0.0,
                    0.0,
                    self.config.page_width_pt,
                    self.config.page_height_pt,
                ),
                frames: page_frames,
                break_token,
                is_blank: false,
                ..Default::default()
            });

            if let Some(last_page) = pages.last_mut() {
                let mut media_paras: HashMap<tok_core::id::NodeId, &ParagraphNode> = HashMap::new();
                for flow in &first_sec.flows {
                    for p in &flow.paragraphs {
                        if p.image.is_some() || p.ornament.is_some() {
                            media_paras.insert(p.id, p);
                        }
                    }
                }
                Self::attach_media_to_single_column_page(last_page, &media_paras, is_doc_rtl);
            }

            current_page_num += 1;

            if all_exhausted || !any_lines_placed || current_page_num > 5000 {
                if !all_exhausted && current_page_num > 5000 {
                    if let Some(last_page) = pages.last_mut() {
                        let page_index = last_page.page_index;
                        last_page
                            .diagnostics
                            .push(crate::diagnostics::LayoutDiagnostic {
                                code: "MULTI_FLOW_PAGE_CAP_REACHED".to_string(),
                                severity: crate::diagnostics::DiagnosticSeverity::Warning,
                                message: "Multi-flow pagination reached the 5000-page safety cap."
                                    .to_string(),
                                page_index,
                                bottom_delta_pt: None,
                                waiver: None,
                            });
                    }
                }
                break;
            }
        }

        // Emit any explicitly added trailing blank pages.
        if let Some(pf) = first_sec.flows.iter().find(|f| f.id.0 == primary_flow.id) {
            for p in pf.paragraphs.iter().rev().take_while(|p| {
                p.text.trim().is_empty()
                    && (p.has_forced_page_break_before() || p.has_forced_odd_page_break_before())
            }) {
                let _ = p;
                pages.push(self.new_blank_page(pages.len() + 1));
            }
        }

        pages
    }
}
