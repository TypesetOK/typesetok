use super::*;

impl TypesettingEngine {
    /// Incrementally typesets a document given the previous layout outcome.
    ///
    /// Exploits:
    /// 1. `ParagraphLayoutCache`: re-breaks only paragraphs whose text, styles, or width changed.
    /// 2. Zero-Cascade Optimization: when an edit does not alter paragraph line count and heights,
    ///    only the containing page is updated, completing in sub-millisecond latency.
    /// 3. Incremental Page Breaking with Convergence: repaginates downstream only until
    ///    break tokens converge with the previous page boundaries.
    fn shape_paragraph_with_sessions<'a>(
        &'a self,
        doc: &DocumentRoot,
        p: &ParagraphNode,
        content_width: f32,
        sessions: &mut HashMap<String, ShapingSession<'a>>,
    ) -> Vec<LineBox> {
        let base_style = doc.paragraph_styles.iter().find(|s| s.id == p.style_id);
        let resolved_style = p.effective_style(&doc.paragraph_styles);
        let (font_family, font_size, line_height) =
            if base_style.is_some() || !p.style_patches.is_empty() {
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
        let profile = MeasureProfile::uniform(content_width);
        if resolved_style
            .drop_cap
            .as_ref()
            .is_some_and(|dc| dc.enabled)
        {
            self.typeset_paragraph_shaped_with_style(
                p,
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
            Self::typeset_with_session_shaped_full(
                session,
                p,
                Some(&resolved_style),
                &profile,
                font_size,
                line_height,
                Some(&self.config.masoretic_typography),
                Some(&self.config.justification),
            )
        }
    }

    fn try_zero_cascade_single_paragraph_core<P: std::borrow::Borrow<PageLayoutBox>>(
        &self,
        doc: &DocumentRoot,
        previous_pages: &[P],
        target_id: tok_core::id::NodeId,
        content_width: f32,
        start_time: std::time::Instant,
    ) -> Option<(
        usize,
        PageLayoutBox,
        crate::incremental::IncrementalTypesetDiagnostics,
    )> {
        let mut target_para: Option<&ParagraphNode> = None;
        let mut total_paras = 0usize;
        for sec in &doc.sections {
            if let Some(flow) = sec.main_flow() {
                total_paras += flow.paragraphs.len();
                if target_para.is_none() {
                    target_para = flow.paragraphs.iter().find(|p| p.id == target_id);
                }
            }
        }
        let p = target_para?;

        let mut containing_page: Option<usize> = None;
        for (idx, page_ref) in previous_pages.iter().enumerate() {
            let page = page_ref.borrow();
            let has_target = page
                .frames
                .iter()
                .any(|f| f.lines.iter().any(|l| l.paragraph_id == Some(target_id)));
            if has_target {
                if containing_page.is_some() {
                    // Spans multiple pages: cannot use single-page zero-cascade
                    return None;
                }
                containing_page = Some(idx);
            }
        }
        let page_idx = containing_page?;

        let mut sessions = HashMap::new();
        let new_lines = self.shape_paragraph_with_sessions(doc, p, content_width, &mut sessions);

        let old_page = previous_pages[page_idx].borrow();
        let old_lines: Vec<&LineBox> = old_page
            .frames
            .iter()
            .flat_map(|f| &f.lines)
            .filter(|l| l.paragraph_id == Some(target_id))
            .collect();

        if new_lines.len() != old_lines.len() {
            return None;
        }

        let heights_match = new_lines
            .iter()
            .zip(&old_lines)
            .all(|(n, o)| (n.height - o.height).abs() < 1e-3);
        if !heights_match {
            return None;
        }

        let default_style = tok_core::styles::ParagraphStyle::default();
        let style = doc
            .paragraph_styles
            .iter()
            .find(|s| s.id == p.style_id)
            .unwrap_or(&default_style);
        let key = crate::layout_cache::ParagraphLayoutCache::make_key(p, style, content_width);
        {
            let mut cache = self
                .paragraph_cache
                .write()
                .unwrap_or_else(|p| p.into_inner());
            cache.insert(key, new_lines.clone());
        }

        let mut page = old_page.clone();
        for frame in &mut page.frames {
            let mut new_frame_lines = Vec::with_capacity(frame.lines.len());
            let mut new_lines_iter = new_lines.iter().cloned();
            for old_line in &frame.lines {
                let line = if old_line.paragraph_id == Some(target_id) {
                    let mut n = new_lines_iter.next().unwrap_or_else(|| old_line.clone());
                    n.baseline_y = old_line.baseline_y;
                    n
                } else {
                    old_line.clone()
                };
                new_frame_lines.push(line);
            }
            frame.lines = new_frame_lines;
        }

        let total = previous_pages.len();
        let diag = crate::incremental::IncrementalTypesetDiagnostics {
            total_pages: total,
            first_affected_page: page_idx,
            recomputed_pages: 1,
            reused_pages: total.saturating_sub(1),
            recomputed_paragraphs: 1,
            reused_paragraphs: total_paras.saturating_sub(1),
            zero_cascade: true,
            converged_at_page: Some(page_idx),
            duration: start_time.elapsed(),
        };
        Some((page_idx, page, diag))
    }

    /// Arc-shared variant of [`Self::typeset_document_incremental`] that avoids deep-cloning
    /// unchanged pages on zero-cascade edits.
    pub fn typeset_document_incremental_arcs(
        &self,
        doc: &DocumentRoot,
        previous_pages: &[std::sync::Arc<PageLayoutBox>],
        modified_node_id: Option<tok_core::id::NodeId>,
    ) -> (
        Vec<std::sync::Arc<PageLayoutBox>>,
        crate::incremental::IncrementalTypesetDiagnostics,
    ) {
        let start_time = std::time::Instant::now();
        if previous_pages.is_empty() {
            let pages = self
                .typeset_document(doc)
                .into_iter()
                .map(std::sync::Arc::new)
                .collect::<Vec<_>>();
            let total = pages.len();
            let total_paras: usize = doc
                .sections
                .iter()
                .flat_map(|s| &s.flows)
                .map(|f| f.paragraphs.len())
                .sum();
            let diag = crate::incremental::IncrementalTypesetDiagnostics {
                total_pages: total,
                first_affected_page: 0,
                recomputed_pages: total,
                reused_pages: 0,
                recomputed_paragraphs: total_paras,
                reused_paragraphs: 0,
                zero_cascade: false,
                converged_at_page: None,
                duration: start_time.elapsed(),
            };
            return (pages, diag);
        }

        let content = self.content_rect_for_side(SpreadSide::Recto);
        if let Some(target_id) = modified_node_id {
            if let Some((page_idx, updated_page, diag)) = self
                .try_zero_cascade_single_paragraph_core(
                    doc,
                    previous_pages,
                    target_id,
                    content.width,
                    start_time,
                )
            {
                let mut new_pages = previous_pages.to_vec();
                new_pages[page_idx] = std::sync::Arc::new(updated_page);
                return (new_pages, diag);
            }
        }

        let prev_owned: Vec<PageLayoutBox> = previous_pages.iter().map(|p| (**p).clone()).collect();
        let (pages, diag) = self.typeset_document_incremental(doc, &prev_owned, modified_node_id);
        (pages.into_iter().map(std::sync::Arc::new).collect(), diag)
    }

    pub fn typeset_document_incremental(
        &self,
        doc: &DocumentRoot,
        previous_pages: &[PageLayoutBox],
        modified_node_id: Option<tok_core::id::NodeId>,
    ) -> (
        Vec<PageLayoutBox>,
        crate::incremental::IncrementalTypesetDiagnostics,
    ) {
        let start_time = std::time::Instant::now();

        // Fall back to full multi-flow typeset when the document uses features that the
        // single-flow incremental page breaker does not preserve (multi-section, multi-flow,
        // footnotes, sidenotes, columns, running headers, images, ornaments, repeating tables,
        // custom master pages, frame graphs, or track changes).
        let requires_full = doc.sections.len() > 1
            || doc.running_header.is_some()
            || !doc.master_pages.is_empty()
            || !doc.footnote_apparatuses.is_empty()
            || doc.track_changes_view != tok_core::revisions::TrackChangesViewMode::Final
            || doc.sections.iter().any(|s| {
                s.flows.len() > 1
                    || s.column_count.unwrap_or(1) > 1
                    || !s.frame_graph.is_empty()
                    || s.master_page_id.is_some()
                    || s.flows.iter().any(|f| {
                        f.paragraphs.iter().any(|p| {
                            p.image.is_some()
                                || p.ornament.is_some()
                                || !p.inline_notes.is_empty()
                                || p.table.as_ref().is_some_and(|t| t.repeat_header)
                        })
                    })
            });
        if previous_pages.is_empty() || requires_full {
            let pages = self.typeset_document(doc);
            let total = pages.len();
            let total_paras: usize = doc
                .sections
                .iter()
                .flat_map(|s| &s.flows)
                .map(|f| f.paragraphs.len())
                .sum();
            let diag = crate::incremental::IncrementalTypesetDiagnostics {
                total_pages: total,
                first_affected_page: 0,
                recomputed_pages: total,
                reused_pages: 0,
                recomputed_paragraphs: total_paras,
                reused_paragraphs: 0,
                zero_cascade: false,
                converged_at_page: None,
                duration: start_time.elapsed(),
            };
            return (pages, diag);
        }

        let content = self.content_rect_for_side(SpreadSide::Recto);
        let content_width = content.width;
        let content_height = content.height;

        // Early Zero-Cascade Fast Path: when a single modified paragraph is specified,
        // shape only that paragraph before touching the full-document cache or page breaker.
        if let Some(target_id) = modified_node_id {
            if let Some((page_idx, updated_page, diag)) = self
                .try_zero_cascade_single_paragraph_core(
                    doc,
                    previous_pages,
                    target_id,
                    content_width,
                    start_time,
                )
            {
                let mut new_pages = previous_pages.to_vec();
                new_pages[page_idx] = updated_page;
                return (new_pages, diag);
            }
        }
        let flow_id = doc
            .sections
            .first()
            .and_then(|s| s.main_flow().or_else(|| s.flows.first()))
            .map(|f| f.id.0.as_str())
            .unwrap_or("gemara");

        // Collect all paragraphs and check cache
        let jobs: Vec<(usize, usize, &ParagraphNode)> = doc
            .sections
            .iter()
            .enumerate()
            .filter_map(|(sec_idx, sec)| sec.main_flow().map(|flow| (sec_idx, flow)))
            .flat_map(|(sec_idx, flow)| {
                flow.paragraphs
                    .iter()
                    .enumerate()
                    .map(move |(p_idx, p)| (sec_idx, p_idx, p))
            })
            .collect();

        let default_style = tok_core::styles::ParagraphStyle::default();
        let cached_lookup: Vec<(crate::layout_cache::ParagraphCacheKey, Option<Vec<LineBox>>)> = {
            let cache = self
                .paragraph_cache
                .read()
                .unwrap_or_else(|p| p.into_inner());
            jobs.iter()
                .map(|&(_, _, p)| {
                    let style = doc
                        .paragraph_styles
                        .iter()
                        .find(|s| s.id == p.style_id)
                        .unwrap_or(&default_style);
                    let key = crate::layout_cache::ParagraphLayoutCache::make_key(
                        p,
                        style,
                        content_width,
                    );
                    let hit = cache.get(&key).map(|c| c.lines.clone());
                    (key, hit)
                })
                .collect()
        };

        let misses: Vec<(
            usize,
            &ParagraphNode,
            crate::layout_cache::ParagraphCacheKey,
        )> = jobs
            .iter()
            .zip(&cached_lookup)
            .enumerate()
            .filter_map(|(idx, (&(_, _, p), (key, cached)))| {
                if cached.is_none() {
                    Some((idx, p, key.clone()))
                } else {
                    None
                }
            })
            .collect();

        let recomputed_paras_count = misses.len();
        let reused_paras_count = jobs.len().saturating_sub(recomputed_paras_count);

        let computed: Vec<(usize, crate::layout_cache::ParagraphCacheKey, Vec<LineBox>)> = misses
            .par_iter()
            .map_init(
                HashMap::<String, ShapingSession<'_>>::new,
                |sessions, &(idx, p, ref key)| {
                    let lines = self.shape_paragraph_with_sessions(doc, p, content_width, sessions);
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

        let laid_out: Vec<Vec<LineBox>> = cached_lookup
            .into_iter()
            .enumerate()
            .map(|(idx, (_, hit))| {
                hit.unwrap_or_else(|| computed_map.remove(&idx).unwrap_or_default())
            })
            .collect();

        // Check Zero-Cascade condition:
        // If exactly 1 paragraph was modified, and it is located completely within 1 page in previous_pages,
        // and its new line count equals its old line count on that page, and line heights match:
        if recomputed_paras_count == 1 {
            let target_node_id = modified_node_id.or_else(|| misses.first().map(|(_, p, _)| p.id));

            if let Some(target_id) = target_node_id {
                let pages_containing: Vec<usize> = previous_pages
                    .iter()
                    .enumerate()
                    .filter(|(_, page)| {
                        page.frames
                            .iter()
                            .any(|f| f.lines.iter().any(|l| l.paragraph_id == Some(target_id)))
                    })
                    .map(|(idx, _)| idx)
                    .collect();

                if pages_containing.len() == 1 {
                    let page_idx = pages_containing[0];
                    let old_page = &previous_pages[page_idx];
                    let old_lines_count = old_page
                        .frames
                        .iter()
                        .flat_map(|f| &f.lines)
                        .filter(|l| l.paragraph_id == Some(target_id))
                        .count();

                    if let Some((job_idx, _)) = jobs
                        .iter()
                        .enumerate()
                        .find(|(_, (_, _, p))| p.id == target_id)
                    {
                        let new_lines = &laid_out[job_idx];
                        if new_lines.len() == old_lines_count {
                            // Check line heights match
                            let old_lines: Vec<&LineBox> = old_page
                                .frames
                                .iter()
                                .flat_map(|f| &f.lines)
                                .filter(|l| l.paragraph_id == Some(target_id))
                                .collect();

                            let heights_match = new_lines
                                .iter()
                                .zip(&old_lines)
                                .all(|(n, o)| (n.height - o.height).abs() < 1e-3);

                            if heights_match {
                                // ZERO-CASCADE TRIGGERED!
                                let mut new_pages = previous_pages.to_vec();
                                let page = &mut new_pages[page_idx];
                                for frame in &mut page.frames {
                                    let mut new_frame_lines = Vec::with_capacity(frame.lines.len());
                                    let mut new_lines_iter = new_lines.iter().cloned();

                                    for old_line in &frame.lines {
                                        let line = if old_line.paragraph_id == Some(target_id) {
                                            let mut n = new_lines_iter
                                                .next()
                                                .unwrap_or_else(|| old_line.clone());
                                            n.baseline_y = old_line.baseline_y;
                                            n
                                        } else {
                                            old_line.clone()
                                        };
                                        new_frame_lines.push(line);
                                    }
                                    frame.lines = new_frame_lines;
                                }

                                let total = new_pages.len();
                                return (
                                    new_pages,
                                    crate::incremental::IncrementalTypesetDiagnostics {
                                        total_pages: total,
                                        first_affected_page: page_idx,
                                        recomputed_pages: 1,
                                        reused_pages: total - 1,
                                        recomputed_paragraphs: 1,
                                        reused_paragraphs: reused_paras_count,
                                        zero_cascade: true,
                                        converged_at_page: Some(page_idx),
                                        duration: start_time.elapsed(),
                                    },
                                );
                            }
                        }
                    }
                }
            }
        }

        // Otherwise, build pagination inputs and run IncrementalPageBreaker
        let mut pagination_inputs = Vec::new();
        let mut prev_space_after: f32 = 0.0;
        let mut prev_section_idx: Option<usize> = None;
        let mut first_affected_line_idx: Option<usize> = None;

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

        for (job_idx, (&(sec_idx, p_idx, p), p_lines)) in jobs.iter().zip(&laid_out).enumerate() {
            let is_modified = misses.iter().any(|(m_idx, _, _)| *m_idx == job_idx);
            if is_modified && first_affected_line_idx.is_none() {
                first_affected_line_idx = Some(pagination_inputs.len());
            }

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
            for (l_idx, line) in p_lines.iter().enumerate() {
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
                    line: line.clone(),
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

        let previous_slices: Vec<crate::page_break::PageSlice> = previous_pages
            .iter()
            .map(|p| crate::page_break::PageSlice {
                lines: p.frames.iter().flat_map(|f| f.lines.clone()).collect(),
                total_height: p.frames.iter().map(|f| f.rect.height).sum(),
                break_token: p.break_token.clone(),
                is_blank: p.is_blank,
            })
            .collect();

        let inc_breaker = crate::incremental::IncrementalPageBreaker::new(content_height);
        let (slices, break_diag) = inc_breaker.break_pages_incremental(
            &pagination_inputs,
            &previous_slices,
            first_affected_line_idx.unwrap_or(0),
        );

        let mut pages = Vec::new();
        for (page_idx, slice) in slices.into_iter().enumerate() {
            let page = if slice.is_blank {
                self.new_blank_page(page_idx + 1)
            } else {
                self.new_page(
                    page_idx + 1,
                    content_width,
                    slice.total_height,
                    slice.lines,
                    slice.break_token,
                    flow_id,
                )
            };
            pages.push(page);
        }

        if pages.is_empty() {
            pages.push(self.new_page(1, content_width, content_height, Vec::new(), None, flow_id));
        }

        let total = pages.len();
        let diag = crate::incremental::IncrementalTypesetDiagnostics {
            total_pages: total,
            first_affected_page: break_diag.first_affected_page,
            recomputed_pages: break_diag.recomputed_pages_count,
            reused_pages: total.saturating_sub(break_diag.recomputed_pages_count),
            recomputed_paragraphs: recomputed_paras_count,
            reused_paragraphs: reused_paras_count,
            zero_cascade: break_diag.zero_cascade,
            converged_at_page: break_diag.converged_at_page,
            duration: start_time.elapsed(),
        };

        (pages, diag)
    }

    /// Synchronizes bidirectional dependency tracking between document nodes and physical pages,
    /// and resolves cross-references to their target physical pages.
    /// Returns the number of updated cross-references.
    pub fn update_cross_references_and_dependencies(
        &self,
        doc: &mut DocumentRoot,
        pages: &[PageLayoutBox],
    ) -> usize {
        let mut updated_refs = 0;

        // 1. Update DocumentDependencyTracker if present
        if let Some(tracker) = &mut doc.dependency_tracker {
            tracker.node_to_pages.clear();
            tracker.page_to_nodes.clear();
            tracker.anchor_to_page.clear();

            for (page_idx, page) in pages.iter().enumerate() {
                for frame in &page.frames {
                    for line in &frame.lines {
                        if let Some(node_id) = line.paragraph_id {
                            tracker.record_placement(node_id, page_idx);
                        }
                    }
                }
            }

            // Record anchors
            if let Some(registry) = &doc.cross_references {
                for (key, target) in &registry.targets {
                    if let Some(pages) = tracker.pages_for_node(target.anchor.node_id) {
                        if let Some(&first_page) = pages.iter().next() {
                            tracker.record_anchor_page(key, first_page);
                        }
                    }
                }
            }

            tracker.clean_after_recompute();
            tracker.advance_revision();
        }

        // 2. Resolve cross-references if present
        let mut target_pages: HashMap<String, usize> = HashMap::new();
        for (page_idx, page) in pages.iter().enumerate() {
            for frame in &page.frames {
                for line in &frame.lines {
                    if let Some(node_id) = line.paragraph_id {
                        if let Some(registry) = &doc.cross_references {
                            for (key, target) in &registry.targets {
                                if target.anchor.node_id == node_id
                                    && !target_pages.contains_key(key)
                                {
                                    target_pages.insert(key.clone(), page_idx);
                                }
                            }
                        }
                    }
                }
            }
        }

        if let Some(registry) = &mut doc.cross_references {
            for xref in &mut registry.references {
                if let Some(&page_idx) = target_pages.get(&xref.target_key) {
                    let page_num = page_idx + 1;
                    let gematria = GematriaEngine::to_hebrew_numeral(page_num);
                    let target_label = registry
                        .targets
                        .get(&xref.target_key)
                        .and_then(|t| t.label.as_deref());
                    let resolved =
                        xref.format_resolved(Some(page_num), Some(&gematria), target_label, None);
                    if xref.cached_resolved_text.as_deref() != Some(&resolved) {
                        xref.resolve_text(resolved);
                        updated_refs += 1;
                    }
                }
            }
        }

        updated_refs
    }
}
