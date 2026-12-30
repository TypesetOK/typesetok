use super::*;

impl TypesettingEngine {
    /// Solves or calculates the content rectangle for a given spread side (Recto / Verso).
    pub fn content_rect_for_side(&self, side: SpreadSide) -> PhysicalRect {
        let effective_side = if self.config.binding_right {
            match side {
                SpreadSide::Recto => SpreadSide::Verso,
                SpreadSide::Verso => SpreadSide::Recto,
            }
        } else {
            side
        };
        let (margin_left, margin_right) = match effective_side {
            SpreadSide::Recto => (self.config.margin_inner_pt, self.config.margin_outer_pt),
            SpreadSide::Verso => (self.config.margin_outer_pt, self.config.margin_inner_pt),
        };
        PhysicalRect::new(
            margin_left,
            self.config.margin_top_pt,
            (self.config.page_width_pt - margin_left - margin_right).max(0.0),
            (self.config.page_height_pt - self.config.margin_top_pt - self.config.margin_bottom_pt)
                .max(0.0),
        )
    }

    pub(super) fn new_page(
        &self,
        page_num: usize,
        _content_width: f32,
        content_height: f32,
        lines: Vec<LineBox>,
        break_token: Option<BreakToken>,
        flow_id: &str,
    ) -> PageLayoutBox {
        let side = if page_num % 2 == 1 {
            SpreadSide::Recto
        } else {
            SpreadSide::Verso
        };
        let content = self.content_rect_for_side(side);

        let frame = TextFrameBox {
            frame_id: format!("frame_{}_{}", page_num, flow_id),
            flow_id: flow_id.to_string(),
            rect: PhysicalRect::new(content.x, content.y, content.width, content_height),
            lines,
        };
        PageLayoutBox {
            page_index: page_num - 1,
            page_number_gematria: GematriaEngine::to_hebrew_numeral(page_num),
            dimensions: PhysicalRect::new(
                0.0,
                0.0,
                self.config.page_width_pt,
                self.config.page_height_pt,
            ),
            frames: vec![frame],
            break_token,
            is_blank: false,
            ..Default::default()
        }
    }

    /// Creates an intentionally injected blank page (Blank Verso Page).
    ///
    /// Preserves strict page number synchronization (gematria counter advances continuously),
    /// while containing no body text frames and suppressing running headers and folios.
    pub(super) fn new_blank_page(&self, page_num: usize) -> PageLayoutBox {
        PageLayoutBox {
            page_index: page_num - 1,
            page_number_gematria: GematriaEngine::to_hebrew_numeral(page_num),
            dimensions: PhysicalRect::new(
                0.0,
                0.0,
                self.config.page_width_pt,
                self.config.page_height_pt,
            ),
            frames: Vec::new(),
            break_token: None,
            is_blank: true,
            ..Default::default()
        }
    }

    /// Typesets an entire DocumentRoot into multi-page layout boxes,
    /// respecting custom page dimensions and margins if present in document settings.
    pub fn typeset_document(&self, doc: &DocumentRoot) -> Vec<PageLayoutBox> {
        let mut active_config = self.config.clone();
        if let Some(settings) = &doc.metadata.document_settings {
            let mm_to_pt = |val: Option<f64>| val.map(|v| (v * 72.0 / 25.4) as f32);

            if let Some(w) = mm_to_pt(settings.get("pageWidthMm").and_then(|v| v.as_f64())) {
                if w > 10.0 {
                    active_config.page_width_pt = w;
                }
            }
            if let Some(h) = mm_to_pt(settings.get("pageHeightMm").and_then(|v| v.as_f64())) {
                if h > 10.0 {
                    active_config.page_height_pt = h;
                }
            }
            if let Some(mt) = mm_to_pt(settings.get("marginTopMm").and_then(|v| v.as_f64())) {
                active_config.margin_top_pt = mt;
            }
            if let Some(mb) = mm_to_pt(settings.get("marginBottomMm").and_then(|v| v.as_f64())) {
                active_config.margin_bottom_pt = mb;
            }
            if let Some(mi) = mm_to_pt(settings.get("marginInsideMm").and_then(|v| v.as_f64())) {
                active_config.margin_inner_pt = mi;
            }
            if let Some(mo) = mm_to_pt(settings.get("marginOutsideMm").and_then(|v| v.as_f64())) {
                active_config.margin_outer_pt = mo;
            }
        }

        let mut pages = if active_config != self.config {
            let engine =
                TypesettingEngine::with_font_manager(active_config, self.font_manager.clone());
            engine.typeset_document_internal(doc)
        } else {
            self.typeset_document_internal(doc)
        };
        self.append_endnotes_pages(doc, &mut pages);
        Self::renumber_pages(&mut pages);
        self.rebreak_around_floating_images(doc, &mut pages);
        Self::apply_image_text_wrapping(&mut pages);
        Self::repeat_table_headers_on_pages(&mut pages);
        Self::apply_page_numbering_settings(doc, &mut pages);
        Self::resolve_running_headers(doc, &mut pages);
        crate::sidenotes::attach_sidenotes_to_pages(self, doc, &mut pages);
        pages
    }

    fn append_endnotes_for_scope(
        &self,
        doc: &DocumentRoot,
        pages: &mut Vec<PageLayoutBox>,
        section_scope: Option<usize>,
    ) {
        use tok_core::header::NotePlacement;

        let target_placement = if section_scope.is_some() {
            NotePlacement::EndOfSection
        } else {
            NotePlacement::EndOfBook
        };

        let endnote_apps: Vec<_> = doc
            .apparatuses()
            .into_iter()
            .filter(|a| a.placement == target_placement)
            .collect();
        if endnote_apps.is_empty() {
            return;
        }

        let is_rtl = doc.metadata.progression == tok_core::styles::Progression::Rtl;
        let content_w =
            (self.config.page_width_pt - self.config.margin_inner_pt - self.config.margin_outer_pt)
                .max(60.0);
        let content_h =
            (self.config.page_height_pt - self.config.margin_top_pt - self.config.margin_bottom_pt)
                .max(60.0);

        for app in &endnote_apps {
            let flow_id = app.flow_id.as_deref().unwrap_or(&app.id);
            let mut note_paras: Vec<&ParagraphNode> = Vec::new();
            for (s_idx, sec) in doc.sections.iter().enumerate() {
                if let Some(target_sec) = section_scope {
                    if s_idx != target_sec {
                        continue;
                    }
                }
                for flow in &sec.flows {
                    if flow.id.0 == flow_id {
                        note_paras.extend(flow.paragraphs.iter());
                    }
                }
            }
            if note_paras.is_empty() {
                continue;
            }

            let title = app
                .title
                .clone()
                .unwrap_or_else(|| "הערות סיום".to_string());
            let title_style = tok_core::styles::ParagraphStyle {
                id: "endnotes-title".into(),
                name: "Endnotes Title".into(),
                font_family: app
                    .font_family
                    .clone()
                    .unwrap_or_else(|| "Frank Ruhl Libre".to_string()),
                font_size_pt: 14.0,
                line_height_pt: 20.0,
                font_weight: tok_core::styles::FONT_WEIGHT_BOLD,
                alignment: tok_core::styles::TextAlignment::Center,
                ..Default::default()
            };
            let title_para = ParagraphNode::new(
                tok_core::id::FractionalIndex::initial(),
                "endnotes-title",
                &title,
            );
            let mut all_lines = self.typeset_paragraph_shaped_with_style(
                &title_para,
                Some(&title_style),
                &title_style.font_family,
                &MeasureProfile::uniform(content_w),
                title_style.font_size_pt,
                title_style.line_height_pt,
            );

            let note_family = app
                .font_family
                .clone()
                .unwrap_or_else(|| "Frank Ruhl Libre".to_string());
            let note_size = app.font_size_pt.unwrap_or(9.5);
            let note_lh = app.line_height_pt.unwrap_or(note_size * 1.35);

            for (idx, np) in note_paras.iter().enumerate() {
                let marker = app.format_marker(idx + 1);
                let mut prefixed = (*np).clone();
                prefixed.text = format!("{} {}", marker, np.text);
                let mut nl = self.typeset_paragraph_shaped_with_style(
                    &prefixed,
                    doc.paragraph_styles.iter().find(|s| s.id == np.style_id),
                    &note_family,
                    &MeasureProfile::uniform(content_w),
                    note_size,
                    note_lh,
                );
                all_lines.append(&mut nl);
            }

            let mut cur_y = 0.0_f32;
            let mut page_lines: Vec<LineBox> = Vec::new();
            let flush_page = |lines_buf: Vec<LineBox>, pages_out: &mut Vec<PageLayoutBox>| {
                let page_idx = pages_out.len();
                let side = if page_idx.is_multiple_of(2) {
                    SpreadSide::Recto
                } else {
                    SpreadSide::Verso
                };
                let rect = self.content_rect_for_side(side);
                let frame = TextFrameBox {
                    frame_id: format!("frame_{}_{}", page_idx + 1, flow_id),
                    flow_id: flow_id.to_string(),
                    rect,
                    lines: lines_buf,
                };
                let gem = crate::gematria::GematriaEngine::to_hebrew_numeral(page_idx + 1);
                let p = PageLayoutBox::new(
                    page_idx,
                    gem,
                    PhysicalRect::new(
                        0.0,
                        0.0,
                        self.config.page_width_pt,
                        self.config.page_height_pt,
                    ),
                    vec![frame],
                    None,
                );
                pages_out.push(p);
            };

            for mut line in all_lines {
                if cur_y + line.height > content_h && !page_lines.is_empty() {
                    let taken = std::mem::take(&mut page_lines);
                    flush_page(taken, pages);
                    cur_y = 0.0;
                }
                cur_y += line.height;
                line.baseline_y = cur_y;
                line.is_rtl = is_rtl;
                page_lines.push(line);
            }
            if !page_lines.is_empty() {
                flush_page(page_lines, pages);
            }
        }
    }

    fn append_endnotes_pages(&self, doc: &DocumentRoot, pages: &mut Vec<PageLayoutBox>) {
        self.append_endnotes_for_scope(doc, pages, None);
    }

    fn renumber_pages(pages: &mut [PageLayoutBox]) {
        for (idx, page) in pages.iter_mut().enumerate() {
            page.page_index = idx;
            page.page_number_gematria = GematriaEngine::to_hebrew_numeral(idx + 1);
        }
    }

    fn spill_overflow_lines(
        pages: &mut Vec<PageLayoutBox>,
        page_idx: usize,
        flow_id: &str,
        overflow: Vec<LineBox>,
    ) {
        if overflow.is_empty() {
            return;
        }
        // Try to spill into the next non-blank page that has a frame with the same flow_id.
        let next_idx = (page_idx + 1..pages.len())
            .find(|&i| !pages[i].is_blank && pages[i].frames.iter().any(|f| f.flow_id == flow_id));
        if let Some(target_idx) = next_idx {
            let mut further_overflow = Vec::new();
            if let Some(frame) = pages[target_idx]
                .frames
                .iter_mut()
                .find(|f| f.flow_id == flow_id)
            {
                let mut combined = overflow;
                combined.append(&mut frame.lines);
                let frame_h = frame.rect.height.max(1.0);
                let mut cur_y = 0.0_f32;
                let mut keep = Vec::with_capacity(combined.len());
                for (li, mut line) in combined.into_iter().enumerate() {
                    if cur_y + line.height > frame_h + 0.5 && !keep.is_empty() {
                        further_overflow.push(line);
                    } else {
                        cur_y += line.height;
                        line.baseline_y = cur_y;
                        line.line_index = li;
                        keep.push(line);
                    }
                }
                frame.lines = keep;
            }
            if !further_overflow.is_empty() {
                Self::spill_overflow_lines(pages, target_idx, flow_id, further_overflow);
            }
        } else {
            // Create a continuation page matching the current page's geometry and flow frame.
            let template_page = &pages[page_idx];
            let template_frame = template_page
                .frames
                .iter()
                .find(|f| f.flow_id == flow_id)
                .cloned();
            if let Some(mut new_frame) = template_frame {
                let frame_h = new_frame.rect.height.max(1.0);
                let mut cur_y = 0.0_f32;
                let mut keep = Vec::new();
                let mut further_overflow = Vec::new();
                for (li, mut line) in overflow.into_iter().enumerate() {
                    if cur_y + line.height > frame_h + 0.5 && !keep.is_empty() {
                        further_overflow.push(line);
                    } else {
                        cur_y += line.height;
                        line.baseline_y = cur_y;
                        line.line_index = li;
                        keep.push(line);
                    }
                }
                new_frame.lines = keep;
                new_frame.frame_id = format!("frame_cont_{}_{}", page_idx + 2, flow_id);
                let mut cont_page = PageLayoutBox {
                    page_index: page_idx + 1,
                    page_number_gematria: GematriaEngine::to_hebrew_numeral(page_idx + 2),
                    dimensions: template_page.dimensions,
                    frames: vec![new_frame],
                    master_page_id: template_page.master_page_id.clone(),
                    ..Default::default()
                };
                if let Some(rh) = &template_page.running_header {
                    let mut cont_rh = rh.clone();
                    cont_rh.is_recto = (page_idx + 1).is_multiple_of(2);
                    cont_page.running_header = Some(cont_rh);
                }
                let insert_at = page_idx + 1;
                pages.insert(insert_at, cont_page);
                Self::renumber_pages(pages);
                if !further_overflow.is_empty() {
                    Self::spill_overflow_lines(pages, insert_at, flow_id, further_overflow);
                }
            }
        }
    }

    fn repeat_table_headers_on_pages(pages: &mut Vec<PageLayoutBox>) {
        use std::collections::HashMap;
        let mut table_headers: HashMap<tok_core::id::NodeId, LineBox> = HashMap::new();
        let mut inserted_any = false;
        let mut p_idx = 0usize;

        while p_idx < pages.len() {
            let mut pending_spills: Vec<(String, Vec<LineBox>)> = Vec::new();
            for frame in &mut pages[p_idx].frames {
                for line in &frame.lines {
                    if let (Some(pid), Some(row)) = (line.paragraph_id, &line.table_row) {
                        if row.is_header && row.repeat_header {
                            table_headers.entry(pid).or_insert_with(|| line.clone());
                        }
                    }
                }
                if let Some(first_line) = frame.lines.first() {
                    if let (Some(pid), Some(row)) = (first_line.paragraph_id, &first_line.table_row)
                    {
                        if !row.is_header && row.repeat_header {
                            if let Some(hdr) = table_headers.get(&pid) {
                                let hdr_h = hdr.height;
                                let mut cloned = hdr.clone();
                                cloned.baseline_y = hdr_h;
                                cloned.line_index = 0;
                                for existing in &mut frame.lines {
                                    existing.baseline_y += hdr_h;
                                    existing.line_index += 1;
                                }
                                frame.lines.insert(0, cloned);
                                inserted_any = true;

                                let frame_h = frame.rect.height.max(1.0);
                                let mut overflow = Vec::new();
                                while frame.lines.len() > 2
                                    && frame
                                        .lines
                                        .last()
                                        .is_some_and(|l| l.baseline_y > frame_h + 0.5)
                                {
                                    if let Some(popped) = frame.lines.pop() {
                                        overflow.push(popped);
                                    }
                                }
                                if !overflow.is_empty() {
                                    overflow.reverse();
                                    pending_spills.push((frame.flow_id.clone(), overflow));
                                }
                            }
                        }
                    }
                }
            }
            for (fid, ov) in pending_spills {
                Self::spill_overflow_lines(pages, p_idx, &fid, ov);
            }
            p_idx += 1;
        }
        if inserted_any {
            Self::renumber_pages(pages);
        }
    }

    /// Computes a [`MeasureProfile`] from floating-image exclusion zones before line breaking
    /// so Knuth-Plass adjusts line widths around floating objects during pagination.
    pub fn compute_exclusion_measure_profile(
        base_width: f32,
        base_x: f32,
        start_y: f32,
        line_height_pt: f32,
        max_lines: usize,
        exclusion_zones: &[(f32, f32, f32, f32)], // (top, bottom, left, right)
    ) -> MeasureProfile {
        if exclusion_zones.is_empty() || max_lines == 0 || line_height_pt <= 0.0 {
            return MeasureProfile::uniform(base_width);
        }
        let mut widths = Vec::with_capacity(max_lines);
        let mut offsets = Vec::with_capacity(max_lines);
        let frame_right = base_x + base_width;
        for line_idx in 0..max_lines {
            let ly0 = start_y + (line_idx as f32) * line_height_pt;
            let ly1 = ly0 + line_height_pt;
            let mut avail_left = base_x;
            let mut avail_right = frame_right;
            for &(zt, zb, zl, zr) in exclusion_zones {
                if ly1 > zt && ly0 < zb {
                    let left_space = (zl - avail_left).max(0.0);
                    let right_space = (avail_right - zr).max(0.0);
                    if left_space >= right_space {
                        avail_right = avail_right.min(zl);
                    } else {
                        avail_left = avail_left.max(zr);
                    }
                }
            }
            let w = (avail_right - avail_left).max(36.0);
            widths.push(w);
            offsets.push((avail_left - base_x).max(0.0));
        }
        MeasureProfile::from_widths(widths, true).with_offsets(offsets)
    }

    fn rebreak_around_floating_images(&self, doc: &DocumentRoot, pages: &mut Vec<PageLayoutBox>) {
        use std::collections::HashMap;
        use tok_core::model::ImageWrapMode;

        let mut para_map: HashMap<tok_core::id::NodeId, &tok_core::model::ParagraphNode> =
            HashMap::new();
        for sec in &doc.sections {
            for flow in &sec.flows {
                for p in &flow.paragraphs {
                    para_map.insert(p.id, p);
                }
            }
        }

        let mut p_idx = 0usize;
        while p_idx < pages.len() {
            let zones: Vec<(f32, f32, f32, f32, ImageWrapMode)> = pages[p_idx]
                .images
                .iter()
                .filter(|img| {
                    !matches!(
                        img.wrap_mode,
                        ImageWrapMode::Inline | ImageWrapMode::TopAndBottom
                    )
                })
                .map(|img| {
                    let pad = img.standoff_pt.max(0.0);
                    (
                        img.rect.y - pad,
                        img.rect.y + img.rect.height + pad,
                        img.rect.x - pad,
                        img.rect.x + img.rect.width + pad,
                        img.wrap_mode,
                    )
                })
                .collect();
            if zones.is_empty() {
                p_idx += 1;
                continue;
            }

            let mut pending_spills: Vec<(String, Vec<LineBox>)> = Vec::new();
            for frame in &mut pages[p_idx].frames {
                if frame.lines.is_empty() {
                    continue;
                }
                let frame_left = frame.rect.x;
                let frame_right = frame.rect.x + frame.rect.width;

                // Group contiguous line indices belonging to the same paragraph that overlaps a zone.
                let mut idx = 0usize;
                let mut new_lines: Vec<LineBox> = Vec::with_capacity(frame.lines.len());
                let mut modified = false;
                while idx < frame.lines.len() {
                    let pid_opt = frame.lines[idx].paragraph_id;
                    let mut end = idx + 1;
                    while end < frame.lines.len() && frame.lines[end].paragraph_id == pid_opt {
                        end += 1;
                    }
                    let slice = &frame.lines[idx..end];
                    let overlaps_zone = slice.iter().any(|line| {
                        if line.inline_image.is_some() || line.table_row.is_some() {
                            return false;
                        }
                        let lt = frame.rect.y + line.baseline_y - line.height;
                        let lb = frame.rect.y + line.baseline_y;
                        zones.iter().any(|&(zt, zb, _, _, _)| lb > zt && lt < zb)
                    });

                    if overlaps_zone {
                        if let Some(para) = pid_opt.and_then(|pid| para_map.get(&pid).copied()) {
                            let base_style =
                                doc.paragraph_styles.iter().find(|s| s.id == para.style_id);
                            let eff = para.effective_style(&doc.paragraph_styles);
                            let line_h = eff.line_height_pt.max(1.0);
                            let start_y = slice[0].baseline_y - line_h;
                            let est_lines = (slice.len() * 2).max(8);
                            let mut widths = Vec::with_capacity(est_lines);
                            let mut offsets = Vec::with_capacity(est_lines);

                            for l_idx in 0..est_lines {
                                let lt = frame.rect.y + start_y + l_idx as f32 * line_h;
                                let lb = lt + line_h;
                                let mut w = frame.rect.width;
                                let mut off = 0.0_f32;
                                for &(zt, zb, zl, zr, mode) in &zones {
                                    if lb <= zt || lt >= zb {
                                        continue;
                                    }
                                    let wrap_on_left = match mode {
                                        ImageWrapMode::WrapLeft => true,
                                        ImageWrapMode::WrapRight => false,
                                        _ => (zl - frame_left) < (frame_right - zr),
                                    };
                                    if wrap_on_left {
                                        let shift = (zr - frame_left).max(0.0);
                                        off = off.max(shift);
                                        w = (frame.rect.width - off).max(20.0);
                                    } else {
                                        let avail = (zl - frame_left).max(20.0);
                                        w = w.min(avail);
                                    }
                                }
                                widths.push(w);
                                offsets.push(off);
                            }

                            let profile = MeasureProfile {
                                widths,
                                offsets,
                                repeat_last: true,
                                last_line_constraint:
                                    crate::knuth_plass::LastLineConstraint::default(),
                                optical_margin: None,
                                hz_glyph_scaling: None,
                            };
                            let family = self
                                .font_manager
                                .face_for(&eff.font_family, eff.font_weight);
                            let session = self.font_manager.session(&family);
                            let rebroken = Self::typeset_with_session_shaped_full(
                                &session,
                                para,
                                base_style,
                                &profile,
                                eff.font_size_pt,
                                eff.line_height_pt,
                                Some(&self.config.masoretic_typography),
                                Some(&self.config.justification),
                            );
                            if !rebroken.is_empty() {
                                let mut cur_base = slice[0].baseline_y;
                                for mut nl in rebroken {
                                    nl.baseline_y = cur_base;
                                    cur_base += line_h;
                                    new_lines.push(nl);
                                }
                                modified = true;
                                idx = end;
                                continue;
                            }
                        }
                    }

                    new_lines.extend_from_slice(slice);
                    idx = end;
                }
                if modified {
                    // Re-flow baselines sequentially and spill lines overflowing frame bottom.
                    let frame_h = frame.rect.height.max(1.0);
                    let mut cur_y = 0.0_f32;
                    let mut keep = Vec::with_capacity(new_lines.len());
                    let mut overflow = Vec::new();
                    for (li, mut line) in new_lines.into_iter().enumerate() {
                        if cur_y + line.height > frame_h + 0.5 && !keep.is_empty() {
                            overflow.push(line);
                        } else {
                            cur_y += line.height;
                            line.baseline_y = cur_y;
                            line.line_index = li;
                            keep.push(line);
                        }
                    }
                    frame.lines = keep;
                    if !overflow.is_empty() {
                        pending_spills.push((frame.flow_id.clone(), overflow));
                    }
                } else {
                    frame.lines = new_lines;
                }
            }
            for (fid, ov) in pending_spills {
                Self::spill_overflow_lines(pages, p_idx, &fid, ov);
            }
            p_idx += 1;
        }
    }

    fn apply_image_text_wrapping(pages: &mut [PageLayoutBox]) {
        use tok_core::model::ImageWrapMode;

        for page in pages.iter_mut() {
            if page.images.is_empty() {
                continue;
            }
            for img in &page.images {
                if matches!(
                    img.wrap_mode,
                    ImageWrapMode::Inline | ImageWrapMode::TopAndBottom
                ) {
                    continue;
                }
                let pad = img.standoff_pt.max(0.0);
                let img_top = img.rect.y - pad;
                let img_bottom = img.rect.y + img.rect.height + pad;
                let img_left = img.rect.x - pad;
                let img_right = img.rect.x + img.rect.width + pad;

                for frame in &mut page.frames {
                    for line in &mut frame.lines {
                        if line.inline_image.is_some() {
                            continue;
                        }
                        let line_top = frame.rect.y + line.baseline_y - line.height;
                        let line_bottom = frame.rect.y + line.baseline_y;
                        if line_bottom <= img_top || line_top >= img_bottom {
                            continue;
                        }
                        let frame_left = frame.rect.x;
                        let frame_right = frame.rect.x + frame.rect.width;
                        let wrap_on_left = match img.wrap_mode {
                            ImageWrapMode::WrapLeft => true,
                            ImageWrapMode::WrapRight => false,
                            _ => (img_left - frame_left) < (frame_right - img_right),
                        };
                        if wrap_on_left {
                            let shift = (img_right - frame_left).max(0.0);
                            line.x_offset = line.x_offset.max(shift);
                            line.width = (frame.rect.width - shift).max(20.0);
                        } else {
                            let avail = (img_left - frame_left).max(20.0);
                            line.width = line.width.min(avail);
                        }
                    }
                }
            }
        }
    }

    fn extract_marker_label(text: &str, is_heading: bool) -> Option<String> {
        let trimmed = text.trim();
        if trimmed.is_empty() {
            return None;
        }
        let prefixes = [
            "סימן ",
            "פרק ",
            "פרשת ",
            "פרשה ",
            "הלכה ",
            "סעיף ",
            "שער ",
            "חלק ",
            "דף ",
        ];
        let has_prefix = prefixes.iter().any(|p| trimmed.starts_with(p));
        if is_heading || has_prefix {
            let short: String = trimmed.chars().take(48).collect();
            Some(short)
        } else {
            None
        }
    }

    fn running_header_config_from_doc(
        doc: &DocumentRoot,
        section_idx: Option<usize>,
    ) -> tok_core::header::RunningHeaderConfig {
        use tok_core::header::{HeaderExtractionRule, HeaderFolioPosition, RunningHeaderConfig};

        if let Some(sec) = section_idx.and_then(|i| doc.sections.get(i)) {
            if let Some(cfg) = sec.running_header.as_ref() {
                return cfg.clone();
            }
            if let Some(mp_id) = sec.master_page_id.as_deref() {
                if let Some(mp) =
                    tok_core::master_page::resolve_master_page(&doc.master_pages, mp_id)
                {
                    if let Some(cfg) = mp.running_header {
                        return cfg;
                    }
                }
            }
        }
        let mut cfg = RunningHeaderConfig::default();
        if let Some(rh) = doc
            .metadata
            .document_settings
            .as_ref()
            .and_then(|s| s.get("runningHeader"))
        {
            let parse_rule = |key: &str, static_key: &str, default: HeaderExtractionRule| {
                let rule_str = rh.get(key).and_then(|v| v.as_str()).unwrap_or("");
                let static_val = rh
                    .get(static_key)
                    .and_then(|v| v.as_str())
                    .unwrap_or("")
                    .to_string();
                let sep = rh
                    .get("separator")
                    .and_then(|v| v.as_str())
                    .unwrap_or(" – ")
                    .to_string();
                match rule_str {
                    "Static" => HeaderExtractionRule::Static(static_val),
                    "DocumentTitle" => HeaderExtractionRule::DocumentTitle,
                    "CurrentSectionTitle" => HeaderExtractionRule::CurrentSectionTitle,
                    "FirstMarkerOnPage" => HeaderExtractionRule::FirstMarkerOnPage,
                    "LastMarkerOnPage" => HeaderExtractionRule::LastMarkerOnPage,
                    "FirstAndLastMarkerRange" => {
                        HeaderExtractionRule::FirstAndLastMarkerRange { separator: sep }
                    }
                    _ => default,
                }
            };
            let parse_folio = |key: &str, default: HeaderFolioPosition| match rh
                .get(key)
                .and_then(|v| v.as_str())
                .unwrap_or("")
            {
                "OuterMargin" => HeaderFolioPosition::OuterMargin,
                "InnerSpine" => HeaderFolioPosition::InnerSpine,
                "Centered" => HeaderFolioPosition::Centered,
                "Omit" => HeaderFolioPosition::Omit,
                _ => default,
            };
            cfg.recto_rule = parse_rule("rectoRule", "rectoStatic", cfg.recto_rule);
            cfg.verso_rule = parse_rule("versoRule", "versoStatic", cfg.verso_rule);
            cfg.recto_folio = parse_folio("rectoFolio", cfg.recto_folio);
            cfg.verso_folio = parse_folio("versoFolio", cfg.verso_folio);
            if let Some(sup) = rh.get("suppressFirstPage").and_then(|v| v.as_bool()) {
                cfg.suppress_on_first_page_of_section = sup;
            }
        }
        cfg
    }

    fn resolve_running_headers(doc: &DocumentRoot, pages: &mut [PageLayoutBox]) {
        use std::collections::HashMap;
        use tok_core::header::{HeaderExtractionRule, HeaderFolioPosition};

        let enabled = doc
            .metadata
            .document_settings
            .as_ref()
            .and_then(|s| s.get("runningHeaderEnabled"))
            .and_then(|v| v.as_bool())
            .unwrap_or(true);
        if !enabled {
            return;
        }

        let mut para_meta: HashMap<
            tok_core::id::NodeId,
            (
                usize,
                String,
                Option<tok_core::outline::HierarchyLevel>,
                bool,
            ),
        > = HashMap::new();
        for (sec_idx, sec) in doc.sections.iter().enumerate() {
            for flow in &sec.flows {
                for para in &flow.paragraphs {
                    // The UI marks chapter headings by style ("heading-1", "style-gemara-heading")
                    // rather than by outline level.
                    let styled_heading = para.style_id.to_ascii_lowercase().contains("heading");
                    para_meta.insert(
                        para.id,
                        (
                            sec_idx,
                            sec.name.clone(),
                            para.heading_level.clone(),
                            styled_heading,
                        ),
                    );
                }
            }
        }

        let mut prev_section_idx: Option<usize> = None;
        let mut active_marker: Option<String> = None;
        // The chapter heading in force: the first heading on the page, else the last one before it.
        let mut active_heading: Option<String> = None;

        for page in pages.iter_mut() {
            let is_recto = page.page_index % 2 == 0;
            let mut page_sec_idx: Option<usize> = None;
            let mut page_sec_title = String::new();
            let mut page_markers: Vec<String> = Vec::new();
            let mut outline_matches: Vec<(tok_core::outline::HierarchyLevel, String)> = Vec::new();
            let mut page_headings: Vec<(tok_core::id::NodeId, String)> = Vec::new();

            for frame in &page.frames {
                for line in &frame.lines {
                    let mut is_heading = false;
                    if let Some(pid) = line.paragraph_id {
                        if let Some((sec_idx, sec_title, hl, styled_heading)) = para_meta.get(&pid)
                        {
                            if page_sec_idx.is_none() {
                                page_sec_idx = Some(*sec_idx);
                                page_sec_title = sec_title.clone();
                            }
                            if let Some(level) = hl {
                                is_heading = true;
                                outline_matches.push((level.clone(), line.text.trim().to_string()));
                            }
                            if hl.is_some() || *styled_heading {
                                is_heading = true;
                                let piece = line
                                    .text
                                    .replace(crate::engine::LINE_BREAK, " ")
                                    .trim()
                                    .to_string();
                                match page_headings.last_mut() {
                                    // A heading set on several lines reads as one title.
                                    Some((last_id, text)) if *last_id == pid => {
                                        if !piece.is_empty() {
                                            text.push(' ');
                                            text.push_str(&piece);
                                        }
                                    }
                                    _ => {
                                        if !piece.is_empty() {
                                            page_headings.push((pid, piece));
                                        }
                                    }
                                }
                            }
                        }
                    }
                    if let Some(marker) = Self::extract_marker_label(&line.text, is_heading) {
                        if page_markers.last().map(|s| s.as_str()) != Some(marker.as_str()) {
                            page_markers.push(marker);
                        }
                    }
                }
            }

            if let Some(last_m) = page_markers.last() {
                active_marker = Some(last_m.clone());
            }
            let page_heading = page_headings
                .first()
                .map(|(_, t)| t.clone())
                .or_else(|| active_heading.clone());
            if let Some((_, last_h)) = page_headings.last() {
                active_heading = Some(last_h.clone());
            }

            let is_first_of_section = match (page_sec_idx, prev_section_idx) {
                (Some(cur), Some(prev)) => cur != prev,
                (Some(_), None) => true,
                _ => false,
            };
            if page_sec_idx.is_some() {
                prev_section_idx = page_sec_idx;
            }

            let cfg = Self::running_header_config_from_doc(doc, page_sec_idx);
            let master_resolved = page_sec_idx
                .and_then(|i| doc.sections.get(i))
                .and_then(|sec| {
                    let mp_id = sec.master_page_id.as_deref()?;
                    page.master_page_id = Some(mp_id.to_string());
                    tok_core::master_page::resolve_master_page(&doc.master_pages, mp_id)
                });
            let master_suppress_header = master_resolved
                .as_ref()
                .is_some_and(|m| m.suppress_running_header);
            let master_suppress_folio = master_resolved
                .as_ref()
                .is_some_and(|m| m.suppress_page_number);
            if let Some(bg_orn_id) = master_resolved
                .as_ref()
                .and_then(|m| m.background_ornament_id.as_deref())
                .filter(|id| !id.is_empty() && *id != "none")
            {
                if !page.is_blank && !page.ornaments.iter().any(|o| o.ornament_id == bg_orn_id) {
                    page.ornaments.insert(
                        0,
                        crate::geometry::PlacedOrnamentBox {
                            ornament_id: bg_orn_id.to_string(),
                            asset_path: None,
                            rect: page.dimensions,
                            color: tok_core::styles::Color::default(),
                        },
                    );
                }
            }
            let suppressed = page.is_blank
                || master_suppress_header
                || (cfg.suppress_on_first_page_of_section && is_first_of_section);
            if master_suppress_folio {
                page.page_number_style = None;
            }
            let rule = if is_recto {
                &cfg.recto_rule
            } else {
                &cfg.verso_rule
            };
            let folio_position = if is_recto {
                cfg.recto_folio
            } else {
                cfg.verso_folio
            };

            let first_marker = page_markers
                .first()
                .cloned()
                .or_else(|| active_marker.clone());
            let last_marker = page_markers
                .last()
                .cloned()
                .or_else(|| active_marker.clone());

            let text = match rule {
                HeaderExtractionRule::Static(s) => s.clone(),
                HeaderExtractionRule::DocumentTitle => doc.metadata.title.clone(),
                HeaderExtractionRule::CurrentSectionTitle => {
                    if let Some(h) = page_heading {
                        h
                    } else if page_sec_title.is_empty() {
                        doc.metadata.title.clone()
                    } else {
                        page_sec_title
                    }
                }
                HeaderExtractionRule::OutlineLevelTitle(target_lvl) => outline_matches
                    .iter()
                    .find(|(lvl, _)| lvl == target_lvl)
                    .map(|(_, t)| t.clone())
                    .unwrap_or_else(|| page_sec_title.clone()),
                HeaderExtractionRule::FirstMarkerOnPage => first_marker.unwrap_or_default(),
                HeaderExtractionRule::LastMarkerOnPage => last_marker.unwrap_or_default(),
                HeaderExtractionRule::FirstAndLastMarkerRange { separator } => {
                    match (first_marker, last_marker) {
                        (Some(a), Some(b)) if a != b => format!("{}{}{}", a, separator, b),
                        (Some(a), _) => a,
                        (None, Some(b)) => b,
                        (None, None) => page_sec_title,
                    }
                }
            };

            let folio_text = match folio_position {
                HeaderFolioPosition::Omit => String::new(),
                _ => page.page_number_gematria.clone(),
            };

            // The header sits in the top margin, centred over the text block, one line above it.
            let (mut left_x, mut right_x, mut top_y) = (f32::MAX, f32::MIN, f32::MAX);
            let mut font_family = String::new();
            let mut body_size: Option<f32> = None;
            for frame in &page.frames {
                left_x = left_x.min(frame.rect.x);
                right_x = right_x.max(frame.rect.x + frame.rect.width);
                top_y = top_y.min(frame.rect.y);
                if font_family.is_empty() {
                    if let Some(line) = frame
                        .lines
                        .iter()
                        .find(|l| !l.is_drop_cap && !l.glyphs.is_empty())
                    {
                        font_family = line.fonts.first().cloned().unwrap_or_default();
                        body_size = Some(line.height / 1.45).filter(|s| *s > 0.0);
                    }
                }
            }
            if left_x > right_x {
                left_x = 0.0;
                right_x = page.dimensions.width;
                top_y = page.dimensions.height * 0.1;
            }
            let font_size_pt = (body_size.unwrap_or(12.0) * 0.85).clamp(7.0, 14.0);
            let gap = cfg.height_pt.max(font_size_pt * 1.2);
            let baseline_y = if top_y - gap >= font_size_pt + 4.0 {
                top_y - gap
            } else {
                (top_y * 0.5 + font_size_pt * 0.35).max(font_size_pt)
            };

            page.running_header = Some(crate::geometry::RunningHeaderBox {
                text,
                folio_text,
                is_recto,
                folio_position,
                suppressed,
                height_pt: cfg.height_pt,
                baseline_y,
                left_x,
                right_x,
                font_size_pt,
                font_family,
            });
        }
    }

    fn format_roman(mut n: usize, upper: bool) -> String {
        let table = [
            (1000, "M"),
            (900, "CM"),
            (500, "D"),
            (400, "CD"),
            (100, "C"),
            (90, "XC"),
            (50, "L"),
            (40, "XL"),
            (10, "X"),
            (9, "IX"),
            (5, "V"),
            (4, "IV"),
            (1, "I"),
        ];
        let mut s = String::new();
        for (val, sym) in table {
            while n >= val {
                s.push_str(sym);
                n -= val;
            }
        }
        if upper {
            s
        } else {
            s.to_lowercase()
        }
    }

    fn apply_page_numbering_settings(doc: &DocumentRoot, pages: &mut [PageLayoutBox]) {
        let pn_opt = doc
            .metadata
            .document_settings
            .as_ref()
            .and_then(|s| s.get("pageNumbering"));
        let enabled = pn_opt
            .and_then(|pn| pn.get("enabled"))
            .and_then(|v| v.as_bool())
            .unwrap_or(true);
        let method = pn_opt
            .and_then(|pn| pn.get("method"))
            .and_then(|v| v.as_str())
            .unwrap_or("hebrew-gematria");
        if !enabled || method == "none" {
            return;
        }
        let placement = pn_opt
            .and_then(|pn| pn.get("placement"))
            .and_then(|v| v.as_str())
            .unwrap_or("bottom-center");
        let start_num = pn_opt
            .and_then(|pn| pn.get("startNumber"))
            .and_then(|v| v.as_u64())
            .unwrap_or(1)
            .max(1) as usize;
        let font_family = pn_opt
            .and_then(|pn| pn.get("fontFamily"))
            .and_then(|v| v.as_str())
            .unwrap_or("Frank Ruhl Libre")
            .to_string();
        let font_size_pt = pn_opt
            .and_then(|pn| pn.get("fontSizePt"))
            .and_then(|v| v.as_f64())
            .unwrap_or(10.0) as f32;
        let prefix = pn_opt
            .and_then(|pn| pn.get("prefix"))
            .and_then(|v| v.as_str())
            .unwrap_or("");
        let suffix = pn_opt
            .and_then(|pn| pn.get("suffix"))
            .and_then(|v| v.as_str())
            .unwrap_or("");
        let ornament_id = pn_opt
            .and_then(|pn| pn.get("ornamentId"))
            .and_then(|v| v.as_str())
            .unwrap_or("none");
        let embed_in_ornament = pn_opt
            .and_then(|pn| pn.get("ornamentEmbedNumber"))
            .and_then(|v| v.as_bool())
            .unwrap_or(ornament_id != "none");
        let orn_w = pn_opt
            .and_then(|pn| pn.get("ornamentWidthPt"))
            .and_then(|v| v.as_f64())
            .unwrap_or(72.0) as f32;
        let orn_h = pn_opt
            .and_then(|pn| pn.get("ornamentHeightPt"))
            .and_then(|v| v.as_f64())
            .unwrap_or(22.0) as f32;
        let suppress_on_blank = pn_opt
            .and_then(|pn| pn.get("suppressOnBlankPages"))
            .and_then(|v| v.as_bool())
            .unwrap_or(true);

        for page in pages.iter_mut() {
            if page.is_blank && suppress_on_blank {
                page.page_number_gematria.clear();
                page.page_number_style = None;
                continue;
            }
            let idx = page.page_index;
            let ordinal = idx + start_num;
            let core = match method {
                "hebrew-gematria" => GematriaEngine::to_hebrew_numeral(ordinal),
                "hebrew-plain" => {
                    GematriaEngine::to_hebrew_numeral(ordinal).replace(['\u{05F3}', '\u{05F4}'], "")
                }
                "arabic" => ordinal.to_string(),
                "gemara-daf-amud" => {
                    let daf_offset = idx + start_num.saturating_sub(2) * 2;
                    let daf_num = daf_offset / 2 + 2;
                    let is_amud_b = daf_offset % 2 == 1;
                    let daf_plain = GematriaEngine::to_hebrew_numeral(daf_num)
                        .replace(['\u{05F3}', '\u{05F4}'], "");
                    format!("{}{}", daf_plain, if is_amud_b { ":" } else { "." })
                }
                "roman-upper" => Self::format_roman(ordinal, true),
                "roman-lower" => Self::format_roman(ordinal, false),
                _ => continue,
            };
            page.page_number_gematria = format!("{prefix}{core}{suffix}");

            let pw = page.dimensions.width;
            let ph = page.dimensions.height;
            let is_top = placement == "top-center" || placement == "top-outer";
            let is_outer = placement == "top-outer" || placement == "bottom-outer";
            // In RTL binding: even page_index (recto) has outer edge on LEFT; odd (verso) has outer edge on RIGHT.
            let is_right_page = idx % 2 == 1;
            let y_top = if is_top {
                10.0
            } else {
                (ph - 10.0 - orn_h).max(0.0)
            };
            let x_left = if !is_outer {
                (pw - orn_w) / 2.0
            } else if is_right_page {
                (pw - 22.0 - orn_w).max(0.0)
            } else {
                22.0
            };

            let orn_opt = if ornament_id != "none" {
                let rect = PhysicalRect::new(x_left, y_top, orn_w, orn_h);
                page.ornaments.push(crate::geometry::PlacedOrnamentBox {
                    ornament_id: ornament_id.to_string(),
                    asset_path: None,
                    rect,
                    color: tok_core::styles::Color::default(),
                });
                Some((ornament_id.to_string(), rect))
            } else {
                None
            };

            page.page_number_style = Some(crate::geometry::PageNumberRenderSpec {
                placement: placement.to_string(),
                font_family: font_family.clone(),
                font_size_pt,
                color: None,
                ornament_id: orn_opt.as_ref().map(|(id, _)| id.clone()),
                embed_in_ornament,
                ornament_rect: orn_opt.map(|(_, r)| r),
            });
        }
    }

    /// Applies `TrackChangesViewMode` (`Final`, `Markup`, `Original`) non-destructively
    /// when a paragraph contains `RevisionMark` entries.
    fn apply_track_changes_projection(
        para: &mut ParagraphNode,
        mode: tok_core::revisions::TrackChangesViewMode,
    ) {
        use tok_core::revisions::{RevisionKind, TrackChangesViewMode};
        if para.revisions.is_empty() || mode == TrackChangesViewMode::Final {
            return;
        }
        match mode {
            TrackChangesViewMode::Final => {}
            TrackChangesViewMode::Markup => {
                for rev in &para.revisions {
                    let color = match rev.kind {
                        RevisionKind::Insert => tok_core::styles::Color::Rgb {
                            r: 0.05,
                            g: 0.45,
                            b: 0.25,
                        },
                        RevisionKind::Delete => tok_core::styles::Color::Rgb {
                            r: 0.72,
                            g: 0.1,
                            b: 0.1,
                        },
                        RevisionKind::Format => tok_core::styles::Color::Rgb {
                            r: 0.7,
                            g: 0.45,
                            b: 0.0,
                        },
                    };
                    para.spans.push(tok_core::spans::TextSpan {
                        start: rev.start,
                        end: rev.end,
                        format: tok_core::styles::CharacterFormat {
                            color: Some(color),
                            underline: Some(true),
                            ..Default::default()
                        },
                    });
                }
            }
            TrackChangesViewMode::Original => {
                let mut revs = para.revisions.clone();
                revs.sort_by_key(|r| std::cmp::Reverse(r.start));
                for rev in revs {
                    let id = rev.id;
                    let mut tmp = vec![rev];
                    tok_core::revisions::reject_revision(&mut para.text, &mut tmp, id);
                }
            }
        }
    }

    /// Shapes a batch of paragraphs using the shared `ParagraphLayoutCache` and Rayon pool.
    fn shape_paragraph_jobs<'a>(
        &self,
        doc: &DocumentRoot,
        jobs: &[(usize, usize, &'a ParagraphNode, f32, &'a str)],
    ) -> Vec<Vec<LineBox>> {
        let default_style = tok_core::styles::ParagraphStyle::default();
        let has_spans_to_resolve = !doc.grep_rules.is_empty()
            || !doc.character_styles.is_empty()
            || doc.paragraph_styles.iter().any(|s| {
                !s.nested_styles.is_empty() || !s.grep_styles.is_empty() || s.based_on.is_some()
            });
        let tc_mode = doc.track_changes_view;
        let cached_lookup: Vec<(crate::layout_cache::ParagraphCacheKey, Option<Vec<LineBox>>)> = {
            let cache = self
                .paragraph_cache
                .read()
                .unwrap_or_else(|p| p.into_inner());
            jobs.iter()
                .map(|&(_, _, p, width_pt, flow_id)| {
                    let style = doc
                        .paragraph_styles
                        .iter()
                        .find(|s| s.id == p.style_id)
                        .unwrap_or(&default_style);
                    let has_tc = !p.revisions.is_empty()
                        && tc_mode != tok_core::revisions::TrackChangesViewMode::Final;
                    let key = if has_spans_to_resolve || !p.inline_notes.is_empty() || has_tc {
                        let mut p_eff = p.clone();
                        if has_tc {
                            Self::apply_track_changes_projection(&mut p_eff, tc_mode);
                        }
                        if has_spans_to_resolve {
                            p_eff.spans = doc.effective_spans_for_paragraph(&p_eff, Some(flow_id));
                        }
                        if !p_eff.inline_notes.is_empty() {
                            let (expanded_text, expanded_spans) =
                                tok_core::expand_paragraph_with_inline_notes(
                                    &p_eff.text,
                                    &p_eff.spans,
                                    &p_eff.inline_notes,
                                    style.font_size_pt,
                                );
                            p_eff.text = expanded_text;
                            p_eff.spans = expanded_spans;
                        }
                        crate::layout_cache::ParagraphLayoutCache::make_key(&p_eff, style, width_pt)
                    } else {
                        crate::layout_cache::ParagraphLayoutCache::make_key(p, style, width_pt)
                    };
                    let hit = cache.get(&key).map(|c| c.lines.clone());
                    (key, hit)
                })
                .collect()
        };

        let misses: Vec<(
            usize,
            &ParagraphNode,
            f32,
            &str,
            crate::layout_cache::ParagraphCacheKey,
        )> = jobs
            .iter()
            .zip(&cached_lookup)
            .enumerate()
            .filter_map(|(idx, (&(_, _, p, width_pt, flow_id), (key, cached)))| {
                if cached.is_none() {
                    Some((idx, p, width_pt, flow_id, key.clone()))
                } else {
                    None
                }
            })
            .collect();

        let computed: Vec<(usize, crate::layout_cache::ParagraphCacheKey, Vec<LineBox>)> = misses
            .par_iter()
            .map_init(
                HashMap::<String, ShapingSession<'_>>::new,
                |sessions, &(idx, p, width_pt, flow_id, ref key)| {
                    let mut p_eff;
                    let has_tc = !p.revisions.is_empty()
                        && tc_mode != tok_core::revisions::TrackChangesViewMode::Final;
                    let p_ref = if has_spans_to_resolve || !p.inline_notes.is_empty() || has_tc {
                        p_eff = p.clone();
                        if has_tc {
                            Self::apply_track_changes_projection(&mut p_eff, tc_mode);
                        }
                        if has_spans_to_resolve {
                            p_eff.spans = doc.effective_spans_for_paragraph(&p_eff, Some(flow_id));
                        }
                        if !p_eff.inline_notes.is_empty() {
                            let base_sz = p.effective_style(&doc.paragraph_styles).font_size_pt;
                            let (expanded_text, expanded_spans) =
                                tok_core::expand_paragraph_with_inline_notes(
                                    &p_eff.text,
                                    &p_eff.spans,
                                    &p_eff.inline_notes,
                                    base_sz,
                                );
                            p_eff.text = expanded_text;
                            p_eff.spans = expanded_spans;
                        }
                        &p_eff
                    } else {
                        p
                    };
                    let base_style = doc.paragraph_styles.iter().find(|s| s.id == p.style_id);
                    let mut resolved_style = p.effective_style(&doc.paragraph_styles);
                    if resolved_style.optical_margin.is_none()
                        && !self.config.optical_margin_enabled
                    {
                        resolved_style.optical_margin =
                            Some(tok_core::styles::OpticalMarginConfig {
                                enabled: false,
                                ..Default::default()
                            });
                    }
                    if resolved_style.last_line_constraint.is_none()
                        && (self.config.last_line_min_width_ratio > 0.0
                            || self.config.last_line_min_words > 0)
                    {
                        resolved_style.last_line_constraint =
                            Some(tok_core::styles::LastLineConstraintConfig {
                                min_width_ratio: self.config.last_line_min_width_ratio,
                                min_words: usize::from(self.config.last_line_min_words),
                                ..Default::default()
                            });
                    }
                    let (font_family, font_size, line_height) = if base_style.is_some()
                        || !p.style_patches.is_empty()
                    {
                        (
                            self.font_manager
                                .face_for(&resolved_style.font_family, resolved_style.font_weight),
                            resolved_style.font_size_pt,
                            resolved_style.line_height_pt,
                        )
                    } else {
                        (
                            DEFAULT_FONT_FAMILY.to_string(),
                            DEFAULT_FONT_SIZE_PT,
                            DEFAULT_LINE_HEIGHT_PT,
                        )
                    };
                    let lines = if resolved_style
                        .drop_cap
                        .as_ref()
                        .is_some_and(|dc| dc.enabled)
                    {
                        let profile = MeasureProfile::uniform(width_pt);
                        self.typeset_paragraph_shaped_with_style(
                            p_ref,
                            Some(&resolved_style),
                            &font_family,
                            &profile,
                            font_size,
                            line_height,
                        )
                    } else {
                        let session = sessions
                            .entry(font_family.clone())
                            .or_insert_with(|| self.font_manager.session(&font_family));
                        let profile = MeasureProfile::uniform(width_pt);
                        Self::typeset_with_session_shaped_full(
                            session,
                            p_ref,
                            Some(&resolved_style),
                            &profile,
                            font_size,
                            line_height,
                            Some(&self.config.masoretic_typography),
                            Some(&self.config.justification),
                        )
                    };
                    (idx, key.clone(), lines)
                },
            )
            .collect();

        if !computed.is_empty() {
            let mut cache = self
                .paragraph_cache
                .write()
                .unwrap_or_else(|p| p.into_inner());
            for (_, key, lines) in &computed {
                cache.insert(key.clone(), lines.clone());
            }
        }

        let mut computed_map: HashMap<usize, Vec<LineBox>> = computed
            .into_iter()
            .map(|(idx, _, lines)| (idx, lines))
            .collect();

        cached_lookup
            .into_iter()
            .enumerate()
            .map(|(idx, (_, hit))| {
                hit.unwrap_or_else(|| computed_map.remove(&idx).unwrap_or_default())
            })
            .collect()
    }

    /// Attaches [`PlacedImageBox`] and [`PlacedOrnamentBox`] descriptors to single-column pages
    /// at the synthetic reserved lines produced by [`Self::append_attachment_lines`].
    pub(super) fn attach_media_to_single_column_page(
        page: &mut PageLayoutBox,
        media_paras: &HashMap<tok_core::id::NodeId, &ParagraphNode>,
        is_doc_rtl: bool,
    ) {
        if media_paras.is_empty() {
            return;
        }
        for frame in &page.frames {
            // Identify first and last empty-text line indices per paragraph within this frame for attachment mapping
            let mut empty_lines_by_para: HashMap<tok_core::id::NodeId, Vec<(usize, &LineBox)>> =
                HashMap::new();
            for (l_idx, line) in frame.lines.iter().enumerate() {
                if line.text.is_empty() {
                    if let Some(pid) = line.paragraph_id {
                        if media_paras.contains_key(&pid) {
                            empty_lines_by_para
                                .entry(pid)
                                .or_default()
                                .push((l_idx, line));
                        }
                    }
                }
            }
            for (pid, slots) in empty_lines_by_para {
                let Some(&para) = media_paras.get(&pid) else {
                    continue;
                };
                let has_before_orn = para.ornament.as_ref().is_some_and(|o| {
                    o.placement == tok_core::model::OrnamentPlacement::BeforeParagraph
                });
                let mut slot_iter = slots.iter();
                if has_before_orn {
                    if let (Some(orn), Some(&(_, line))) = (&para.ornament, slot_iter.next()) {
                        let w = orn.width_pt.min(frame.rect.width).max(1.0);
                        let h = orn.height_pt.max(1.0);
                        let orn_align = para
                            .style_patches
                            .iter()
                            .rev()
                            .find_map(|sp| sp.alignment)
                            .unwrap_or(tok_core::styles::TextAlignment::Center);
                        let x = match orn_align {
                            tok_core::styles::TextAlignment::Left => frame.rect.x,
                            tok_core::styles::TextAlignment::Right => {
                                frame.rect.x + (frame.rect.width - w).max(0.0)
                            }
                            _ => frame.rect.x + (frame.rect.width - w).max(0.0) * 0.5,
                        };
                        let y = (frame.rect.y + line.baseline_y - line.height).max(frame.rect.y);
                        page.ornaments.push(PlacedOrnamentBox {
                            ornament_id: orn.ornament_id.clone(),
                            asset_path: orn.asset_path.clone(),
                            rect: PhysicalRect::new(x, y, w, h),
                            color: orn.color.clone().unwrap_or_default(),
                        });
                    }
                }
                if let Some(img) = &para.image {
                    if let Some(&(_, line)) = slot_iter.next() {
                        let w = img.width_pt.min(frame.rect.width).max(1.0);
                        let h = if img.width_pt > 0.0 && w < img.width_pt {
                            img.height_pt * (w / img.width_pt)
                        } else {
                            img.height_pt.max(1.0)
                        };
                        let x = match img.alignment {
                            tok_core::styles::TextAlignment::Center => {
                                frame.rect.x + (frame.rect.width - w).max(0.0) * 0.5
                            }
                            tok_core::styles::TextAlignment::Left => frame.rect.x,
                            tok_core::styles::TextAlignment::Right => {
                                frame.rect.x + (frame.rect.width - w).max(0.0)
                            }
                            tok_core::styles::TextAlignment::Justified
                            | tok_core::styles::TextAlignment::JustifiedAll
                            | tok_core::styles::TextAlignment::InvertedGoblet => {
                                if is_doc_rtl {
                                    frame.rect.x + (frame.rect.width - w).max(0.0)
                                } else {
                                    frame.rect.x
                                }
                            }
                        };
                        let x = x + img.offset_x_pt;
                        let y = (frame.rect.y + line.baseline_y - line.height).max(frame.rect.y)
                            + img.offset_y_pt;
                        page.images.push(PlacedImageBox {
                            asset_path: img.asset_path.clone(),
                            rect: PhysicalRect::new(x, y, w, h),
                            intrinsic_width_px: img.intrinsic_width_px,
                            intrinsic_height_px: img.intrinsic_height_px,
                            effective_dpi_x: if w > 0.0 {
                                img.intrinsic_width_px as f32 * 72.0 / w
                            } else {
                                0.0
                            },
                            effective_dpi_y: if h > 0.0 {
                                img.intrinsic_height_px as f32 * 72.0 / h
                            } else {
                                0.0
                            },
                            paragraph_id: Some(para.id),
                            wrap_mode: img.wrap_mode,
                            standoff_pt: img.standoff_pt,
                            rotation_deg: img.rotation_deg,
                            crop: img.crop,
                            border: img.border.clone(),
                            opacity: img.opacity.clamp(0.0, 1.0),
                        });
                    }
                }
                if let Some(orn) = &para.ornament {
                    if !has_before_orn {
                        if let Some(&(_, line)) = slot_iter.next() {
                            let w = orn.width_pt.min(frame.rect.width).max(1.0);
                            let h = orn.height_pt.max(1.0);
                            let orn_align = para
                                .style_patches
                                .iter()
                                .rev()
                                .find_map(|sp| sp.alignment)
                                .unwrap_or(tok_core::styles::TextAlignment::Center);
                            let x = match orn_align {
                                tok_core::styles::TextAlignment::Left => frame.rect.x,
                                tok_core::styles::TextAlignment::Right => {
                                    frame.rect.x + (frame.rect.width - w).max(0.0)
                                }
                                _ => frame.rect.x + (frame.rect.width - w).max(0.0) * 0.5,
                            };
                            let y =
                                (frame.rect.y + line.baseline_y - line.height).max(frame.rect.y);
                            page.ornaments.push(PlacedOrnamentBox {
                                ornament_id: orn.ornament_id.clone(),
                                asset_path: orn.asset_path.clone(),
                                rect: PhysicalRect::new(x, y, w, h),
                                color: orn.color.clone().unwrap_or_default(),
                            });
                        }
                    }
                }
            }
        }
    }

    fn paginate_single_column_sections(
        &self,
        doc: &DocumentRoot,
        entries: &[(usize, usize, &ParagraphNode, Vec<LineBox>, &str)],
        start_page_num: usize,
        doc_forces_odd_sections: bool,
        media_paras: &HashMap<tok_core::id::NodeId, &ParagraphNode>,
        is_doc_rtl: bool,
    ) -> Vec<PageLayoutBox> {
        let content = self.content_rect_for_side(SpreadSide::Recto);
        let content_width = content.width;
        let content_height = content.height;
        let default_flow_id = entries.first().map(|e| e.4).unwrap_or("gemara");

        let mut pagination_inputs = Vec::new();
        let mut prev_space_after: f32 = 0.0;
        let mut prev_section_idx: Option<usize> = None;

        for (sec_idx, p_idx, p, p_lines, _flow_id) in entries {
            let sec_idx = *sec_idx;
            let p_idx = *p_idx;
            let is_new_section = prev_section_idx != Some(sec_idx);
            if is_new_section {
                prev_section_idx = Some(sec_idx);
                prev_space_after = 0.0;
            }

            let sec = doc.sections.get(sec_idx);
            let sec_starts_on_odd = sec.is_some_and(|s| {
                s.start_on_odd_page
                    || s.page_break_mode == tok_core::overrides::PageBreakMode::OddPage
                    || doc_forces_odd_sections
            });
            let sec_starts_on_even = sec
                .is_some_and(|s| s.page_break_mode == tok_core::overrides::PageBreakMode::EvenPage);

            let style = doc.paragraph_styles.iter().find(|s| s.id == p.style_id);
            let eff_break_before = p.effective_style(&doc.paragraph_styles).break_before;
            let style_forces_odd = style.is_some_and(|s| s.force_odd_page)
                || eff_break_before == tok_core::overrides::PageBreakMode::OddPage;
            let style_forces_even =
                eff_break_before == tok_core::overrides::PageBreakMode::EvenPage;

            let force_odd_before = p.has_forced_odd_page_break_before()
                || style_forces_odd
                || (is_new_section && p_idx == 0 && sec_idx > 0 && sec_starts_on_odd);
            let force_even_before = p.has_forced_even_page_break_before()
                || style_forces_even
                || (is_new_section && p_idx == 0 && sec_idx > 0 && sec_starts_on_even);

            let eff_style = p.effective_style(&doc.paragraph_styles);
            let (keep_with_next, orphan_control, widow_control, space_before, space_after) =
                if style.is_some() {
                    (
                        eff_style.keep_with_next,
                        eff_style.orphan_control,
                        eff_style.widow_control,
                        eff_style.space_before_pt.max(0.0),
                        eff_style.space_after_pt.max(0.0),
                    )
                } else {
                    (
                        false,
                        2,
                        2,
                        p.style_patches
                            .iter()
                            .filter_map(|sp| sp.space_before_pt)
                            .next_back()
                            .unwrap_or(0.0)
                            .max(0.0),
                        p.style_patches
                            .iter()
                            .filter_map(|sp| sp.space_after_pt)
                            .next_back()
                            .unwrap_or(0.0)
                            .max(0.0),
                    )
                };

            if p_lines.is_empty() {
                if p.has_forced_page_break_before()
                    || p.has_forced_odd_page_break_before()
                    || p.has_forced_even_page_break_before()
                {
                    if pagination_inputs.is_empty() {
                        pagination_inputs.push(PaginationLineInput {
                            line: LineBox::default(),
                            section_idx: sec_idx,
                            paragraph_idx: p_idx,
                            paragraph_id: None,
                            line_in_paragraph: 0,
                            total_lines_in_paragraph: 1,
                            keep_with_next: false,
                            orphan_control: 0,
                            widow_control: 0,
                            space_before: 0.0,
                            space_after: 0.0,
                            char_offset: 0,
                            force_page_break_before: false,
                            force_page_break_after: false,
                            keep_lines_together: false,
                            force_odd_page_break_before: false,
                            force_even_page_break_before: false,
                        });
                    }
                    pagination_inputs.push(PaginationLineInput {
                        line: LineBox::default(),
                        section_idx: sec_idx,
                        paragraph_idx: p_idx,
                        paragraph_id: Some(p.id),
                        line_in_paragraph: 0,
                        total_lines_in_paragraph: 1,
                        keep_with_next: false,
                        orphan_control: 0,
                        widow_control: 0,
                        space_before: 0.0,
                        space_after: 0.0,
                        char_offset: 0,
                        force_page_break_before: p.has_forced_page_break_before(),
                        force_page_break_after: p.has_forced_page_break_after(),
                        keep_lines_together: false,
                        force_odd_page_break_before: force_odd_before,
                        force_even_page_break_before: force_even_before,
                    });
                }
                prev_space_after = prev_space_after.max(space_before).max(space_after);
                continue;
            }

            let effective_space_before = prev_space_after + space_before;
            let total_lines = p_lines.len();
            for (l_idx, line) in p_lines.iter().cloned().enumerate() {
                let char_offset = line
                    .glyphs
                    .iter()
                    .map(|g| g.cluster as usize)
                    .min()
                    .and_then(|byte| p.text.get(..byte))
                    .map_or(0, |s| s.chars().count());

                let line_forces_odd = l_idx == 0 && force_odd_before;
                let line_forces_even = l_idx == 0 && force_even_before;
                let line_forces_page_break = l_idx == 0
                    && (p.has_forced_page_break_before()
                        || (is_new_section
                            && p_idx == 0
                            && sec_idx > 0
                            && sec.is_some_and(|s| {
                                s.page_break_mode == tok_core::overrides::PageBreakMode::Page
                            })));

                pagination_inputs.push(PaginationLineInput {
                    line,
                    section_idx: sec_idx,
                    paragraph_idx: p_idx,
                    paragraph_id: Some(p.id),
                    line_in_paragraph: l_idx,
                    total_lines_in_paragraph: total_lines,
                    keep_with_next,
                    orphan_control,
                    widow_control,
                    space_before: if l_idx == 0 {
                        effective_space_before
                    } else {
                        0.0
                    },
                    space_after,
                    char_offset,
                    force_page_break_before: line_forces_page_break,
                    force_page_break_after: p.has_forced_page_break_after(),
                    keep_lines_together: p
                        .overrides
                        .as_ref()
                        .is_some_and(|o| o.keep_lines_together),
                    force_odd_page_break_before: line_forces_odd,
                    force_even_page_break_before: line_forces_even,
                });
            }
            prev_space_after = space_after;
        }

        let breaker = GlobalPageBreaker::new_global(content_height);
        let slices = breaker.break_pages_global_dp(&pagination_inputs, start_page_num);

        let mut pages = Vec::new();
        for (idx, slice) in slices.into_iter().enumerate() {
            let page_num = start_page_num + idx;
            let is_sentinel_blank = !slice.lines.is_empty()
                && slice
                    .lines
                    .iter()
                    .all(|l| l.text.is_empty() && l.height <= 0.0 && l.glyphs.is_empty());
            let mut page = if slice.is_blank || is_sentinel_blank {
                self.new_blank_page(page_num)
            } else {
                self.new_page(
                    page_num,
                    content_width,
                    slice.total_height,
                    slice.lines,
                    slice.break_token,
                    default_flow_id,
                )
            };
            Self::attach_media_to_single_column_page(&mut page, media_paras, is_doc_rtl);
            pages.push(page);
        }
        pages
    }

    /// Flows a section's paragraphs through an explicit `StoryFrameGraph` (linked free frames).
    fn paginate_frame_graph_section(
        &self,
        doc: &DocumentRoot,
        sec: &tok_core::model::SectionNode,
        start_page_num: usize,
    ) -> Vec<PageLayoutBox> {
        let graph =
            match tok_core::frame_graph::StoryFrameGraph::from_nodes(sec.frame_graph.clone()) {
                Ok(g) => g,
                Err(err) => {
                    let mut page =
                        self.new_page(start_page_num, 0.0, 0.0, Vec::new(), None, "main");
                    page.diagnostics.push(crate::diagnostics::LayoutDiagnostic {
                        code: "FRAME_GRAPH_CYCLE".to_string(),
                        severity: crate::diagnostics::DiagnosticSeverity::Error,
                        message: format!("Invalid linked frame graph: {}", err),
                        page_index: page.page_index,
                        bottom_delta_pt: None,
                        waiver: None,
                    });
                    return vec![page];
                }
            };

        let mut max_page_idx = 0usize;
        for node in &sec.frame_graph {
            max_page_idx = max_page_idx.max(node.page_index);
        }
        let mut pages: Vec<PageLayoutBox> = (0..=max_page_idx)
            .map(|rel_idx| {
                let page_num = start_page_num + rel_idx;
                PageLayoutBox {
                    page_index: page_num - 1,
                    page_number_gematria: GematriaEngine::to_hebrew_numeral(page_num),
                    dimensions: PhysicalRect::new(
                        0.0,
                        0.0,
                        self.config.page_width_pt,
                        self.config.page_height_pt,
                    ),
                    frames: Vec::new(),
                    break_token: None,
                    is_blank: false,
                    master_page_id: sec.master_page_id.clone(),
                    ..Default::default()
                }
            })
            .collect();

        // Discover thread heads (nodes whose prev_frame_id is None or missing from frame_graph).
        let id_set: std::collections::HashSet<&str> =
            sec.frame_graph.iter().map(|n| n.id.as_str()).collect();
        let mut heads: Vec<&tok_core::frame_graph::LinkedFrameNode> = sec
            .frame_graph
            .iter()
            .filter(|n| {
                n.prev_frame_id
                    .as_deref()
                    .is_none_or(|pid| !id_set.contains(pid))
            })
            .collect();
        heads.sort_by_key(|n| (n.page_index, n.id.as_str()));

        for head in heads {
            let thread = graph.thread_for_frame(&head.id);
            if thread.is_empty() {
                continue;
            }
            let flow_opt = sec
                .flows
                .iter()
                .find(|f| f.id == head.flow_id)
                .or_else(|| sec.main_flow());
            let Some(flow) = flow_opt else {
                continue;
            };

            let mut para_idx = 0usize;
            let mut line_offset = 0usize;
            let mut overset = false;

            for node in &thread {
                let frame_w = node.rect.width.max(24.0);
                let frame_h = node.rect.height.max(12.0);
                let mut frame_lines: Vec<LineBox> = Vec::new();
                let mut cur_y = 0.0_f32;

                while para_idx < flow.paragraphs.len() {
                    let p = &flow.paragraphs[para_idx];
                    let eff = p.effective_style(&doc.paragraph_styles);
                    let font_fam = self
                        .font_manager
                        .face_for(&eff.font_family, eff.font_weight);
                    let session = self.font_manager.session(&font_fam);
                    let profile = MeasureProfile::uniform(frame_w);
                    let p_lines = Self::typeset_with_session_shaped_full(
                        &session,
                        p,
                        Some(&eff),
                        &profile,
                        eff.font_size_pt,
                        eff.line_height_pt,
                        Some(&self.config.masoretic_typography),
                        Some(&self.config.justification),
                    );
                    if line_offset >= p_lines.len() {
                        para_idx += 1;
                        line_offset = 0;
                        continue;
                    }
                    let mut filled = false;
                    while line_offset < p_lines.len() {
                        let mut line = p_lines[line_offset].clone();
                        if cur_y + line.height > frame_h + 0.5 && !frame_lines.is_empty() {
                            filled = true;
                            break;
                        }
                        cur_y += line.height;
                        line.baseline_y = cur_y;
                        line.line_index = frame_lines.len();
                        frame_lines.push(line);
                        line_offset += 1;
                    }
                    if filled {
                        break;
                    }
                    para_idx += 1;
                    line_offset = 0;
                }

                if let Some(page) = pages.get_mut(node.page_index) {
                    page.frames.push(TextFrameBox {
                        frame_id: node.id.clone(),
                        flow_id: node.flow_id.0.clone(),
                        rect: PhysicalRect::new(
                            node.rect.x,
                            node.rect.y,
                            node.rect.width,
                            node.rect.height,
                        ),
                        lines: frame_lines,
                    });
                }
            }

            if para_idx < flow.paragraphs.len() {
                overset = true;
            }
            if overset {
                if let Some(last_node) = thread.last() {
                    if let Some(page) = pages.get_mut(last_node.page_index) {
                        page.diagnostics.push(crate::diagnostics::LayoutDiagnostic {
                            code: "FRAME_GRAPH_OVERSET".to_string(),
                            severity: crate::diagnostics::DiagnosticSeverity::Warning,
                            message: format!(
                                "Flow '{}' overflowed the last linked frame '{}'.",
                                head.flow_id.0, last_node.id
                            ),
                            page_index: page.page_index,
                            bottom_delta_pt: None,
                            waiver: None,
                        });
                    }
                }
            }
        }
        pages
    }

    /// Routes a `MultiFlow` section through `CoPaginationEngine::co_paginate` when explicitly requested.
    fn typeset_section_via_co_pagination(
        &self,
        doc: &DocumentRoot,
        sec: &tok_core::model::SectionNode,
    ) -> Vec<PageLayoutBox> {
        use crate::co_pagination::{
            CoPaginatedChunk, CoPaginatedCommentary, CoPaginationDocument, SynchronizerConfig,
            TemplateConfig,
        };
        let mut co_doc = CoPaginationDocument::new();
        let main_flow = sec.main_flow().or_else(|| sec.flows.first());
        let anchor_map = doc.multi_flow_anchors.as_ref();
        if let Some(mf) = main_flow {
            for p in &mf.paragraphs {
                let anchors: Vec<(crate::co_pagination::AnchorKey, String)> = anchor_map
                    .and_then(|am| am.primary_node_to_anchors.get(&p.id).map(|ids| (am, ids)))
                    .map(|(am, ids)| {
                        ids.iter()
                            .filter_map(|id| am.anchors.get(id))
                            .map(|a| {
                                let phrase = a.label.clone().unwrap_or_else(|| {
                                    p.text
                                        .split_whitespace()
                                        .take(2)
                                        .collect::<Vec<_>>()
                                        .join(" ")
                                });
                                (crate::co_pagination::AnchorKey(a.id.0.clone()), phrase)
                            })
                            .collect()
                    })
                    .unwrap_or_default();
                co_doc.main_chunks.push(CoPaginatedChunk {
                    text: p.text.clone(),
                    anchors,
                });
            }
        }
        for flow in &sec.flows {
            if Some(&flow.id) == main_flow.map(|f| &f.id) {
                continue;
            }
            if flow.flow_type == tok_core::model::FlowType::Footnote {
                continue;
            }
            let items: Vec<CoPaginatedCommentary> = flow
                .paragraphs
                .iter()
                .map(|p| {
                    let target = anchor_map
                        .and_then(|am| am.get_anchor_for_commentary(p.id))
                        .map(|a| a.id.0.clone())
                        .unwrap_or_default();
                    CoPaginatedCommentary {
                        target_anchor: crate::co_pagination::AnchorKey(target),
                        text: p.text.clone(),
                    }
                })
                .collect();
            co_doc = co_doc.with_stream(flow.id.0.as_str(), items);
        }
        let template = TemplateConfig::default();
        let sync_cfg = SynchronizerConfig::default();
        let res = self.typeset_co_paginated_document(&template, &sync_cfg, &co_doc);
        res.pages.into_iter().map(|p| p.page_layout).collect()
    }

    /// Internal implementation of document typesetting with per-section routing:
    /// - Linked `frame_graph` sections -> `paginate_frame_graph_section`
    /// - Multi-flow commentary sections -> `typeset_document_multi_flow` (or `CoPaginationEngine`)
    /// - Continuous multi-column or `SpanAllColumns` sections -> `ContinuousColumnPaginator`
    /// - Standard single-column sections -> `GlobalPageBreaker` (global chapter DP)
    pub fn typeset_document_internal(&self, doc: &DocumentRoot) -> Vec<PageLayoutBox> {
        #[derive(Clone, Copy, PartialEq, Eq)]
        enum SectionRoute {
            SingleColumn,
            MultiColumn,
            MultiFlow,
            FrameGraph,
        }

        let content = self.content_rect_for_side(SpreadSide::Recto);
        let content_width = content.width;
        let content_height = content.height;
        let is_doc_rtl = doc.metadata.progression != tok_core::styles::Progression::Ltr;

        let resolve_section_master = |sec: &tok_core::model::SectionNode| {
            sec.master_page_id
                .as_deref()
                .and_then(|id| tok_core::master_page::resolve_master_page(&doc.master_pages, id))
        };

        let config_for_section = |sec: &tok_core::model::SectionNode| {
            let mut cfg = self.config.clone();
            if let Some(mp) = resolve_section_master(sec) {
                let mm_to_pt = |v: f32| v * 72.0 / 25.4;
                if let Some(w) = mp.page_width_mm.filter(|&w| w > 10.0) {
                    cfg.page_width_pt = mm_to_pt(w);
                }
                if let Some(h) = mp.page_height_mm.filter(|&h| h > 10.0) {
                    cfg.page_height_pt = mm_to_pt(h);
                }
                if let Some(mt) = mp.margin_top_mm {
                    cfg.margin_top_pt = mm_to_pt(mt).max(0.0);
                }
                if let Some(mb) = mp.margin_bottom_mm {
                    cfg.margin_bottom_pt = mm_to_pt(mb).max(0.0);
                }
                if let Some(mi) = mp.margin_inner_mm {
                    cfg.margin_inner_pt = mm_to_pt(mi).max(0.0);
                }
                if let Some(mo) = mp.margin_outside_mm {
                    cfg.margin_outer_pt = mm_to_pt(mo).max(0.0);
                }
            }
            cfg
        };

        let classify_section = |sec: &tok_core::model::SectionNode| {
            if !sec.frame_graph.is_empty() {
                return (SectionRoute::FrameGraph, 1u8);
            }
            let mp = resolve_section_master(sec);
            let non_fn_flows = sec
                .flows
                .iter()
                .filter(|f| f.flow_type != tok_core::model::FlowType::Footnote)
                .count();
            let col_req = sec
                .column_count
                .or_else(|| mp.as_ref().and_then(|m| m.columns.map(|c| c as usize)))
                .unwrap_or(1)
                .clamp(1, 6);
            let has_span_all = sec
                .main_flow()
                .or_else(|| sec.flows.first())
                .is_some_and(|f| {
                    f.paragraphs.iter().any(|p| {
                        p.effective_style(&doc.paragraph_styles).column_span
                            == tok_core::styles::ColumnSpanMode::SpanAllColumns
                    })
                });
            let route =
                if non_fn_flows > 1 || (col_req <= 1 && !has_span_all && sec.flows.len() > 1) {
                    SectionRoute::MultiFlow
                } else if col_req > 1 || has_span_all {
                    SectionRoute::MultiColumn
                } else {
                    SectionRoute::SingleColumn
                };
            (route, col_req as u8)
        };

        let sec_configs: Vec<TypesettingEngineConfig> =
            doc.sections.iter().map(config_for_section).collect();

        // Fast path for legacy single-section multi-flow documents (preserves 100% existing behavior)
        if doc.sections.len() == 1
            && classify_section(&doc.sections[0]).0 == SectionRoute::MultiFlow
        {
            let sec_cfg = &sec_configs[0];
            let mut mp_pages = if *sec_cfg != self.config {
                let sec_engine = TypesettingEngine::with_font_manager(
                    sec_cfg.clone(),
                    self.font_manager.clone(),
                );
                let mut p = sec_engine.typeset_document_multi_flow(doc);
                if let Some(mp_id) = doc.sections[0].master_page_id.as_deref() {
                    for page in &mut p {
                        page.master_page_id = Some(mp_id.to_string());
                    }
                }
                p
            } else {
                self.typeset_document_multi_flow(doc)
            };
            self.append_endnotes_for_scope(doc, &mut mp_pages, Some(0));
            return mp_pages;
        }

        let sec_routes: Vec<(SectionRoute, u8)> =
            doc.sections.iter().map(classify_section).collect();

        // Collect all shaping jobs across SingleColumn and MultiColumn main flows
        // and any MultiColumn footnote flows in one batch for Rayon + cache sharing.
        let mut main_jobs: Vec<(usize, usize, &ParagraphNode, f32, &str)> = Vec::new();
        let mut fn_jobs: Vec<(usize, usize, &ParagraphNode, f32, &str)> = Vec::new();
        let mut media_paras: HashMap<tok_core::id::NodeId, &ParagraphNode> = HashMap::new();

        for (sec_idx, sec) in doc.sections.iter().enumerate() {
            let (route, col_req) = sec_routes[sec_idx];
            if matches!(route, SectionRoute::MultiFlow | SectionRoute::FrameGraph) {
                continue;
            }
            let mp = resolve_section_master(sec);
            let sec_cfg = &sec_configs[sec_idx];
            let sec_content = if *sec_cfg != self.config {
                TypesettingEngine::with_font_manager(sec_cfg.clone(), self.font_manager.clone())
                    .content_rect_for_side(SpreadSide::Recto)
            } else {
                content
            };
            let sec_content_width = sec_content.width;
            let gutter_pt = sec
                .column_gutter_pt
                .or_else(|| mp.as_ref().and_then(|m| m.column_gap_pt))
                .unwrap_or(12.0);
            let col_w = if col_req > 1 {
                ColumnGeometry::compute(sec_content, col_req, gutter_pt, is_doc_rtl)[0].width
            } else {
                sec_content_width
            };

            if let Some(main_flow) = sec.main_flow().or_else(|| sec.flows.first()) {
                let flow_id = main_flow.id.0.as_str();
                for (p_idx, p) in main_flow.paragraphs.iter().enumerate() {
                    if p.image.is_some() || p.ornament.is_some() {
                        media_paras.insert(p.id, p);
                    }
                    let effective = p.effective_style(&doc.paragraph_styles);
                    let w = if route == SectionRoute::MultiColumn
                        && effective.column_span == tok_core::styles::ColumnSpanMode::SingleColumn
                    {
                        col_w
                    } else {
                        sec_content_width
                    };
                    main_jobs.push((sec_idx, p_idx, p, w, flow_id));
                }
            }

            if route == SectionRoute::MultiColumn {
                for flow in &sec.flows {
                    if flow.flow_type == tok_core::model::FlowType::Footnote {
                        let is_endnote = doc.find_apparatus(&flow.id.0).is_some_and(|a| {
                            matches!(
                                a.placement,
                                tok_core::header::NotePlacement::EndOfSection
                                    | tok_core::header::NotePlacement::EndOfBook
                            )
                        });
                        if !is_endnote {
                            let fn_id = flow.id.0.as_str();
                            for (p_idx, p) in flow.paragraphs.iter().enumerate() {
                                fn_jobs.push((sec_idx, p_idx, p, sec_content_width, fn_id));
                            }
                        }
                    }
                }
            }
        }

        let main_laid_out = self.shape_paragraph_jobs(doc, &main_jobs);
        let fn_laid_out = if fn_jobs.is_empty() {
            Vec::new()
        } else {
            self.shape_paragraph_jobs(doc, &fn_jobs)
        };

        type SecMainEntry<'a> = (usize, usize, &'a ParagraphNode, Vec<LineBox>, &'a str);
        let mut sec_main_entries: HashMap<usize, Vec<SecMainEntry<'_>>> = HashMap::new();
        for (&(sec_idx, p_idx, p, _, flow_id), lines) in main_jobs.iter().zip(main_laid_out) {
            sec_main_entries
                .entry(sec_idx)
                .or_default()
                .push((sec_idx, p_idx, p, lines, flow_id));
        }
        let mut sec_fn_lines: HashMap<usize, (String, Vec<LineBox>)> = HashMap::new();
        for (&(sec_idx, _, _, _, fn_id), lines) in fn_jobs.iter().zip(fn_laid_out) {
            let entry = sec_fn_lines
                .entry(sec_idx)
                .or_insert_with(|| (fn_id.to_string(), Vec::new()));
            entry.1.extend(lines);
        }

        let doc_forces_odd_sections = doc.metadata.document_settings.as_ref().is_some_and(|s| {
            s.get("chaptersStartOnOddPage")
                .and_then(|v| v.as_bool())
                .unwrap_or(false)
                || s.get("startSectionsOnOddPage")
                    .and_then(|v| v.as_bool())
                    .unwrap_or(false)
                || s.get("forceOddPageOnSections")
                    .and_then(|v| v.as_bool())
                    .unwrap_or(false)
        });

        let mut pages: Vec<PageLayoutBox> = Vec::new();
        let mut pending_single: Vec<(usize, usize, &ParagraphNode, Vec<LineBox>, &str)> =
            Vec::new();
        let mut pending_single_cfg: Option<TypesettingEngineConfig> = None;
        let mut pending_single_mp: Option<String> = None;

        let flush_pending_single =
            |pages: &mut Vec<PageLayoutBox>,
             pending: &mut Vec<(usize, usize, &ParagraphNode, Vec<LineBox>, &str)>,
             cfg_opt: &mut Option<TypesettingEngineConfig>,
             mp_opt: &mut Option<String>| {
                if pending.is_empty() {
                    return;
                }
                let start_num = pages.len() + 1;
                let batch_cfg = cfg_opt.take().unwrap_or_else(|| self.config.clone());
                let mp_id = mp_opt.take();
                let mut batch = if batch_cfg != self.config {
                    let eng =
                        TypesettingEngine::with_font_manager(batch_cfg, self.font_manager.clone());
                    eng.paginate_single_column_sections(
                        doc,
                        pending,
                        start_num,
                        doc_forces_odd_sections,
                        &media_paras,
                        is_doc_rtl,
                    )
                } else {
                    self.paginate_single_column_sections(
                        doc,
                        pending,
                        start_num,
                        doc_forces_odd_sections,
                        &media_paras,
                        is_doc_rtl,
                    )
                };
                if let Some(id) = mp_id {
                    for p in &mut batch {
                        p.master_page_id = Some(id.clone());
                    }
                }
                pages.extend(batch);
                pending.clear();
            };

        for (sec_idx, sec) in doc.sections.iter().enumerate() {
            let (route, col_req) = sec_routes[sec_idx];
            let sec_cfg = &sec_configs[sec_idx];
            let sec_mp_id = sec.master_page_id.clone();
            match route {
                SectionRoute::SingleColumn => {
                    if !pending_single.is_empty()
                        && (pending_single_cfg.as_ref() != Some(sec_cfg)
                            || pending_single_mp != sec_mp_id)
                    {
                        flush_pending_single(
                            &mut pages,
                            &mut pending_single,
                            &mut pending_single_cfg,
                            &mut pending_single_mp,
                        );
                    }
                    if pending_single.is_empty() {
                        pending_single_cfg = Some(sec_cfg.clone());
                        pending_single_mp = sec_mp_id;
                    }
                    if let Some(entries) = sec_main_entries.remove(&sec_idx) {
                        pending_single.extend(entries);
                    }
                    // Flush section endnotes right after this section finishes
                    let has_sec_endnotes = doc.apparatuses().iter().any(|a| {
                        a.placement == tok_core::header::NotePlacement::EndOfSection
                            && sec.flows.iter().any(|f| {
                                f.id.0 == a.flow_id.as_deref().unwrap_or(&a.id)
                                    && !f.paragraphs.is_empty()
                            })
                    });
                    if has_sec_endnotes {
                        flush_pending_single(
                            &mut pages,
                            &mut pending_single,
                            &mut pending_single_cfg,
                            &mut pending_single_mp,
                        );
                        self.append_endnotes_for_scope(doc, &mut pages, Some(sec_idx));
                    }
                }
                SectionRoute::MultiColumn => {
                    flush_pending_single(
                        &mut pages,
                        &mut pending_single,
                        &mut pending_single_cfg,
                        &mut pending_single_mp,
                    );

                    let mp = resolve_section_master(sec);
                    let entries = sec_main_entries.remove(&sec_idx).unwrap_or_default();
                    let sec_starts_odd = sec_idx > 0
                        && (sec.start_on_odd_page
                            || sec.page_break_mode == tok_core::overrides::PageBreakMode::OddPage
                            || doc_forces_odd_sections);
                    let flow_id = entries
                        .first()
                        .map(|e| e.4.to_string())
                        .unwrap_or_else(|| "main".to_string());

                    let mut col_inputs = Vec::with_capacity(entries.len());
                    for (i, (_, _, p, lines, f_id)) in entries.into_iter().enumerate() {
                        let style = p.effective_style(&doc.paragraph_styles);
                        let mut force_odd = p.has_forced_odd_page_break_before()
                            || style.force_odd_page
                            || style.break_before == tok_core::overrides::PageBreakMode::OddPage;
                        if i == 0 && sec_starts_odd {
                            force_odd = true;
                        }
                        let mut break_before = if p.has_forced_even_page_break_before() {
                            tok_core::overrides::PageBreakMode::EvenPage
                        } else if p.has_forced_odd_page_break_before() {
                            tok_core::overrides::PageBreakMode::OddPage
                        } else if p.has_forced_page_break_before() {
                            tok_core::overrides::PageBreakMode::Page
                        } else {
                            style.break_before
                        };
                        if i == 0
                            && sec_idx > 0
                            && sec.page_break_mode != tok_core::overrides::PageBreakMode::Auto
                        {
                            break_before = sec.page_break_mode;
                        }
                        col_inputs.push(ColumnParagraphInput {
                            section_idx: sec_idx,
                            paragraph_idx: i,
                            paragraph_id: Some(p.id),
                            flow_id: f_id.to_string(),
                            lines,
                            space_before_pt: style.space_before_pt.max(0.0),
                            space_after_pt: style.space_after_pt.max(0.0),
                            keep_with_next: style.keep_with_next,
                            keep_together: p
                                .overrides
                                .as_ref()
                                .is_some_and(|o| o.keep_lines_together),
                            may_end_column: p.overrides.as_ref().is_some_and(|o| o.may_end_column),
                            orphan_control: style.orphan_control,
                            widow_control: style.widow_control,
                            break_before,
                            force_odd_page: force_odd,
                            column_span: style.column_span,
                            is_rtl: style
                                .direction
                                .map(|d| d != tok_core::styles::Progression::Ltr)
                                .unwrap_or(is_doc_rtl),
                            alignment: style.alignment,
                            image: p.image.clone(),
                            ornament: p.ornament.clone(),
                        });
                    }

                    let (fn_flow_id, fn_lines) = sec_fn_lines
                        .remove(&sec_idx)
                        .unwrap_or_else(|| ("notes".to_string(), Vec::new()));
                    let sec_engine = TypesettingEngine::with_font_manager(
                        sec_cfg.clone(),
                        self.font_manager.clone(),
                    );
                    let cfg = ColumnFlowConfig {
                        section_idx: sec_idx,
                        start_page_num: pages.len() + 1,
                        flow_id,
                        page_dimensions: PhysicalRect::new(
                            0.0,
                            0.0,
                            sec_cfg.page_width_pt,
                            sec_cfg.page_height_pt,
                        ),
                        column_count: col_req,
                        column_gutter_pt: sec
                            .column_gutter_pt
                            .or_else(|| mp.as_ref().and_then(|m| m.column_gap_pt))
                            .unwrap_or(12.0),
                        column_distribution: sec.column_distribution,
                        draw_column_rule: sec.draw_column_rule,
                        is_rtl: is_doc_rtl,
                        footnote_flow_id: fn_flow_id,
                        footnote_config: FootnotePaginatorConfig {
                            separator_gap_pt: sec_cfg.footnote_gap_pt,
                            para_gap_pt: sec_cfg.footnote_para_gap_pt,
                            ..FootnotePaginatorConfig::default()
                        },
                    };
                    let mut col_pages = ContinuousColumnPaginator::paginate_section(
                        &col_inputs,
                        &fn_lines,
                        &cfg,
                        |side| sec_engine.content_rect_for_side(side),
                    );
                    if let Some(id) = sec_mp_id {
                        for p in &mut col_pages {
                            p.master_page_id = Some(id.clone());
                        }
                    }
                    pages.extend(col_pages);
                    self.append_endnotes_for_scope(doc, &mut pages, Some(sec_idx));
                }
                SectionRoute::MultiFlow => {
                    flush_pending_single(
                        &mut pages,
                        &mut pending_single,
                        &mut pending_single_cfg,
                        &mut pending_single_mp,
                    );

                    if sec_idx > 0
                        && (sec.start_on_odd_page
                            || sec.page_break_mode == tok_core::overrides::PageBreakMode::OddPage
                            || doc_forces_odd_sections)
                        && (pages.len() + 1).is_multiple_of(2)
                    {
                        pages.push(self.new_blank_page(pages.len() + 1));
                    }

                    let mut sub_doc = doc.clone();
                    sub_doc.sections = vec![sec.clone()];
                    let offset = pages.len();
                    let use_co_pag = sec.layout_kind.as_deref() == Some("co_paginated")
                        || doc.metadata.document_settings.as_ref().is_some_and(|s| {
                            s.get("useCoPaginationEngine")
                                .and_then(|v| v.as_bool())
                                .unwrap_or(false)
                        });
                    let mf_pages = if *sec_cfg != self.config {
                        let eng = TypesettingEngine::with_font_manager(
                            sec_cfg.clone(),
                            self.font_manager.clone(),
                        );
                        if use_co_pag {
                            eng.typeset_section_via_co_pagination(&sub_doc, sec)
                        } else {
                            eng.typeset_document_multi_flow(&sub_doc)
                        }
                    } else if use_co_pag {
                        self.typeset_section_via_co_pagination(&sub_doc, sec)
                    } else {
                        self.typeset_document_multi_flow(&sub_doc)
                    };
                    for mut p in mf_pages {
                        p.page_index += offset;
                        p.page_number_gematria =
                            GematriaEngine::to_hebrew_numeral(p.page_index + 1);
                        if let Some(ref id) = sec_mp_id {
                            p.master_page_id = Some(id.clone());
                        }
                        pages.push(p);
                    }
                    self.append_endnotes_for_scope(doc, &mut pages, Some(sec_idx));
                }
                SectionRoute::FrameGraph => {
                    flush_pending_single(
                        &mut pages,
                        &mut pending_single,
                        &mut pending_single_cfg,
                        &mut pending_single_mp,
                    );
                    let start_num = pages.len() + 1;
                    let fg_pages = if *sec_cfg != self.config {
                        let eng = TypesettingEngine::with_font_manager(
                            sec_cfg.clone(),
                            self.font_manager.clone(),
                        );
                        eng.paginate_frame_graph_section(doc, sec, start_num)
                    } else {
                        self.paginate_frame_graph_section(doc, sec, start_num)
                    };
                    pages.extend(fg_pages);
                    self.append_endnotes_for_scope(doc, &mut pages, Some(sec_idx));
                }
            }
        }

        flush_pending_single(
            &mut pages,
            &mut pending_single,
            &mut pending_single_cfg,
            &mut pending_single_mp,
        );

        if pages.is_empty() {
            let fallback_flow = doc
                .sections
                .first()
                .and_then(|s| s.main_flow().or_else(|| s.flows.first()))
                .map(|f| f.id.0.as_str())
                .unwrap_or("gemara");
            pages.push(self.new_page(
                1,
                content_width,
                content_height,
                Vec::new(),
                None,
                fallback_flow,
            ));
        }

        pages
    }
}
