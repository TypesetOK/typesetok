use super::*;

impl TypesettingEngine {
    /// Typesets a multi-flow document (Talmud / Mikraot / commentaries) using MultiFlowSolver.
    pub fn typeset_document_multi_flow(&self, doc: &DocumentRoot) -> Vec<PageLayoutBox> {
        let content = self.content_rect_for_side(SpreadSide::Recto);
        let content_width = content.width;
        let content_height = content.height;

        let Some(first_sec) = doc.sections.first() else {
            return vec![self.new_page(
                1,
                content_width,
                content_height,
                Vec::new(),
                None,
                "gemara",
            )];
        };

        let margin_x = self.config.margin_inner_pt + self.config.margin_outer_pt;
        let margin_y = self.config.margin_top_pt + self.config.margin_bottom_pt;

        // Merge flows and section-level anchors across all sections in the document,
        // excluding EndOfSection/EndOfBook endnote apparatuses so they are never duplicated
        // inside multi-flow bottom footnote bands.
        let is_endnote_flow = |fid: &str| -> bool {
            doc.find_apparatus(fid).is_some_and(|a| {
                matches!(
                    a.placement,
                    tok_core::header::NotePlacement::EndOfSection
                        | tok_core::header::NotePlacement::EndOfBook
                )
            })
        };
        let mut merged_sec = first_sec.clone();
        merged_sec.flows.retain(|f| !is_endnote_flow(&f.id.0));
        for sec in doc.sections.iter().skip(1) {
            for flow in &sec.flows {
                if is_endnote_flow(&flow.id.0) {
                    continue;
                }
                if let Some(existing) = merged_sec.flows.iter_mut().find(|f| f.id == flow.id) {
                    existing.paragraphs.extend(flow.paragraphs.iter().cloned());
                } else {
                    merged_sec.flows.push(flow.clone());
                }
            }
            for anchor_def in sec.anchors.anchors.values() {
                merged_sec.anchors.register_anchor(anchor_def.clone());
            }
            for links in sec.anchors.anchor_to_commentaries.values() {
                for link in links {
                    merged_sec.anchors.link_commentary(link.clone());
                }
            }
        }
        let first_sec = &merged_sec;

        // 1. Synthesize concrete LayoutTemplate via DocumentClassifier and TemplateSynthesizer
        let features = DocumentLayoutFeatures::from_section(first_sec);
        let classification = DocumentClassifier::classify(&features);
        let template = TemplateSynthesizer::synthesize(
            doc,
            first_sec,
            &classification.family,
            self.config.page_width_pt,
            self.config.page_height_pt,
            margin_x,
            margin_y,
        )
        .unwrap_or_else(|_| {
            let fallback_family = LayoutFamily::CustomConstraints {
                flow_ids: first_sec.flows.iter().map(|f| f.id.clone()).collect(),
            };
            TemplateSynthesizer::synthesize(
                doc,
                first_sec,
                &fallback_family,
                self.config.page_width_pt,
                self.config.page_height_pt,
                margin_x,
                margin_y,
            )
            .unwrap_or_else(|_| {
                let mut fallback_tmpl = LayoutTemplate::new(LayoutFamily::SingleFlow {
                    flow_id: FlowId::main(),
                });
                fallback_tmpl.flow_specs = first_sec
                    .flows
                    .iter()
                    .enumerate()
                    .map(|(idx, f)| FlowGeometrySpec::new(f.id.clone(), (idx + 1) as u8))
                    .collect();
                fallback_tmpl
            })
        });

        let flow_specs: Vec<FlowGeometrySpec> = template.flow_specs.clone();
        let is_doc_rtl = doc.metadata.progression != tok_core::styles::Progression::Ltr;

        // Dispatch classic Talmud / Tzurat HaDaf documents to the authentic 4-band solver
        // (top 4-line commentary bridge, RTL spine-relative sides, 50/50 -> 100% expansion).
        let has_anchored_fn_flow = flow_specs.iter().any(|s| {
            crate::multi_flow::is_bottom_band_spec(s)
                && !first_sec.anchors.anchor_to_commentaries.is_empty()
        });
        if !has_anchored_fn_flow
            && Self::should_use_tzurat_hadaf_solver(
                doc,
                first_sec,
                &classification.family,
                &flow_specs,
            )
        {
            return self.typeset_document_tzurat_hadaf(doc, first_sec, &flow_specs);
        }

        // Solve nominal column allocations to determine column width for each flow
        let nominal_side = if is_doc_rtl {
            SpreadSide::Verso
        } else {
            SpreadSide::Recto
        };
        let nominal_allocations = MultiFlowSolver::solve_generic_spread(
            self.config.page_width_pt,
            self.config.page_height_pt,
            self.config.margin_inner_pt,
            self.config.margin_outer_pt,
            self.config.margin_top_pt,
            &flow_specs,
            nominal_side,
        );

        // Layout lines for each flow and retain paragraph metadata for dynamic width re-breaking
        let mut flow_lines_map: std::collections::BTreeMap<String, Vec<LineBox>> =
            std::collections::BTreeMap::new();
        let mut flow_nominal_width: std::collections::BTreeMap<String, f32> =
            std::collections::BTreeMap::new();
        let mut para_lookup: std::collections::BTreeMap<
            tok_core::id::NodeId,
            (
                ParagraphNode,
                tok_core::styles::ParagraphStyle,
                String,
                f32,
                f32,
            ),
        > = std::collections::BTreeMap::new();
        let mut sessions: std::collections::BTreeMap<String, ShapingSession<'_>> =
            std::collections::BTreeMap::new();

        let has_style_span_rules = doc.paragraph_styles.iter().any(|s| {
            !s.nested_styles.is_empty() || !s.grep_styles.is_empty() || s.based_on.is_some()
        });
        let has_grep_rules = !doc.grep_rules.is_empty() || has_style_span_rules;
        for flow in &first_sec.flows {
            let base_flow_width = nominal_allocations
                .iter()
                .find(|a| a.flow_id == flow.id)
                .map(|a| a.allocated_width_pt)
                .unwrap_or(content_width);

            let app_cfg = doc.find_apparatus(&flow.id.0);
            let flow_width = if let Some(app) = app_cfg {
                let cols = app.columns.max(1) as f32;
                if cols > 1.0 {
                    let total_gaps = (cols - 1.0) * app.column_gap_pt;
                    ((base_flow_width - total_gaps) / cols).max(20.0)
                } else {
                    base_flow_width
                }
            } else {
                base_flow_width
            };
            flow_nominal_width.insert(flow.id.0.clone(), flow_width);

            let is_primary = flow_specs
                .iter()
                .find(|s| s.flow_id == flow.id)
                .map(|s| s.role == FlowPlacementRole::Primary)
                .unwrap_or_else(|| {
                    flow.flow_type == FlowType::Main
                        || matches!(
                            flow.id.0.to_ascii_lowercase().as_str(),
                            "main" | "gemara" | "torah" | "mikra" | "chumash"
                        )
                });

            let mut lines = Vec::new();
            for p in &flow.paragraphs {
                let mut p_eff;
                let p_ref = if has_grep_rules {
                    p_eff = p.clone();
                    p_eff.spans = doc.effective_spans_for_paragraph(p, Some(&flow.id.0));
                    &p_eff
                } else {
                    p
                };
                let style = p.effective_style(&doc.paragraph_styles);

                let (mut font_family, mut font_size, mut line_height) = {
                    let (font, sz, lh) = (
                        self.font_manager
                            .face_for(&style.font_family, style.font_weight),
                        style.font_size_pt,
                        style.line_height_pt,
                    );
                    let has_explicit_style =
                        doc.paragraph_styles.iter().any(|s| s.id == p.style_id)
                            || !p.style_patches.is_empty();
                    let is_commentary_flow_name = {
                        let low = flow.id.0.to_ascii_lowercase();
                        low.contains("rashi")
                            || low.contains("tosaf")
                            || low.contains("ramban")
                            || low.contains("comment")
                            || matches!(flow.flow_type, FlowType::CommentA | FlowType::CommentB)
                    };
                    let style_is_generic_default = p.style_patches.is_empty()
                        && (style.font_family.is_empty()
                            || style.font_family == "Frank Ruhl Libre")
                        && (p.style_id == "body"
                            || p.style_id == "default"
                            || p.style_id.is_empty());
                    if has_explicit_style && !(is_commentary_flow_name && style_is_generic_default)
                    {
                        (font, sz, lh)
                    } else {
                        let font = if is_primary {
                            "Frank Ruhl Libre"
                        } else {
                            "Noto Rashi Hebrew"
                        };
                        let sz = if is_primary { 13.5 } else { 10.5 };
                        (font.to_string(), sz, sz * 1.45)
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

                para_lookup.insert(
                    p.id,
                    (
                        p_ref.clone(),
                        style.clone(),
                        font_family.clone(),
                        font_size,
                        line_height,
                    ),
                );

                let key =
                    crate::layout_cache::ParagraphLayoutCache::make_key(p_ref, &style, flow_width);
                let cached_lines = {
                    let cache = self
                        .paragraph_cache
                        .read()
                        .unwrap_or_else(|p| p.into_inner());
                    cache.get(&key).map(|c| c.lines.clone())
                };

                let p_lines = if let Some(hit) = cached_lines {
                    hit
                } else if style.drop_cap.as_ref().is_some_and(|dc| dc.enabled) {
                    let profile = MeasureProfile::uniform(flow_width);
                    let computed = self.typeset_paragraph_shaped_with_style(
                        p_ref,
                        Some(&style),
                        &font_family,
                        &profile,
                        font_size,
                        line_height,
                    );
                    let mut cache = self
                        .paragraph_cache
                        .write()
                        .unwrap_or_else(|p| p.into_inner());
                    cache.insert(key, computed.clone());
                    computed
                } else {
                    let session = sessions
                        .entry(font_family.clone())
                        .or_insert_with(|| self.font_manager.session(&font_family));
                    let profile = MeasureProfile::uniform(flow_width);
                    let computed = Self::typeset_with_session_shaped_full(
                        session,
                        p_ref,
                        Some(&style),
                        &profile,
                        font_size,
                        line_height,
                        Some(&self.config.masoretic_typography),
                        Some(&self.config.justification),
                    );
                    let mut cache = self
                        .paragraph_cache
                        .write()
                        .unwrap_or_else(|p| p.into_inner());
                    cache.insert(key, computed.clone());
                    computed
                };
                lines.extend(p_lines);
            }
            flow_lines_map.insert(flow.id.0.clone(), lines);
        }

        let _has_notes = flow_specs
            .iter()
            .any(|s| s.role == FlowPlacementRole::BottomBand);

        let primary_spec_opt = flow_specs
            .iter()
            .find(|s| s.role == FlowPlacementRole::Primary);
        let primary_flow_id: FlowId = primary_spec_opt
            .map(|s| s.flow_id.clone())
            .or_else(|| {
                first_sec
                    .flows
                    .iter()
                    .find(|f| f.flow_type == FlowType::Main)
                    .map(|f| f.id.clone())
            })
            .unwrap_or_else(|| FlowId::new("gemara"));

        let mut anchor_map = tok_core::multi_flow_anchor::MultiFlowAnchorMap::default();
        if let Some(ref map) = doc.multi_flow_anchors {
            for a in map.anchors.values() {
                anchor_map.register_anchor(a.clone());
            }
            for links in map.anchor_to_commentaries.values() {
                for link in links {
                    anchor_map.link_commentary(link.clone());
                }
            }
        }
        for a in first_sec.anchors.anchors.values() {
            anchor_map.register_anchor(a.clone());
        }
        for links in first_sec.anchors.anchor_to_commentaries.values() {
            for link in links {
                anchor_map.link_commentary(link.clone());
            }
        }
        let has_manual_anchors = !anchor_map.anchors.is_empty();
        let sync_mode = doc
            .commentary_sync_mode
            .as_deref()
            .unwrap_or(if has_manual_anchors {
                "manual"
            } else {
                "dibur_hamatchil"
            });
        if anchor_map.anchors.is_empty() && sync_mode == "dibur_hamatchil" {
            if let Some(pf) = first_sec.flows.iter().find(|f| f.id == primary_flow_id) {
                let comms: Vec<&Flow> = first_sec
                    .flows
                    .iter()
                    .filter(|f| f.id != primary_flow_id)
                    .collect();
                anchor_map = tok_core::multi_flow_anchor::MultiFlowAnchorMap::synthesize_or_default(
                    pf, &comms,
                );
            }
        }

        let mut cumulative_placed_primary_paragraphs: std::collections::BTreeSet<
            tok_core::id::NodeId,
        > = std::collections::BTreeSet::new();

        let mut pages = Vec::new();
        let mut current_page_num = 1;

        let mut flow_cursors: std::collections::BTreeMap<String, usize> =
            std::collections::BTreeMap::new();
        for flow in &first_sec.flows {
            flow_cursors.insert(flow.id.0.clone(), 0);
        }

        // Identify footnote flows whose entries are explicitly anchored to primary paragraphs
        // so AnchorCoupledFootnoteSolver keeps every footnote on its anchor's page (with carry-over).
        let mut anchored_fn_flows: std::collections::BTreeSet<String> =
            std::collections::BTreeSet::new();
        let mut fn_lines_by_primary: std::collections::BTreeMap<
            String,
            Vec<(tok_core::id::NodeId, Vec<LineBox>)>,
        > = std::collections::BTreeMap::new();
        let mut fn_carryover: std::collections::BTreeMap<String, Vec<LineBox>> =
            std::collections::BTreeMap::new();
        let mut fn_released_paras: std::collections::BTreeSet<(String, tok_core::id::NodeId)> =
            std::collections::BTreeSet::new();
        let mut fn_unanchored_consumed: std::collections::BTreeSet<String> =
            std::collections::BTreeSet::new();

        for fn_s in flow_specs.iter().filter(|s| {
            crate::multi_flow::is_bottom_band_spec(s)
                || (doc.find_apparatus(&s.flow_id.0).is_some()
                    && !matches!(
                        s.role,
                        FlowPlacementRole::Primary
                            | FlowPlacementRole::InnerSpine
                            | FlowPlacementRole::OuterMargin
                            | FlowPlacementRole::Column(_)
                    ))
        }) {
            let f_id = &fn_s.flow_id.0;
            if let Some(lines) = flow_lines_map.get(f_id) {
                let mut has_anchor = false;
                let mut grouped: Vec<(tok_core::id::NodeId, Vec<LineBox>)> = Vec::new();
                for l in lines {
                    if let Some(fn_pid) = l.paragraph_id {
                        if let Some(anchor_def) = anchor_map.get_anchor_for_commentary(fn_pid) {
                            has_anchor = true;
                            let primary_pid = anchor_def.primary_node_id;
                            if let Some(last) = grouped.last_mut() {
                                if last.0 == primary_pid {
                                    last.1.push(l.clone());
                                    continue;
                                }
                            }
                            grouped.push((primary_pid, vec![l.clone()]));
                        }
                    }
                }
                if has_anchor {
                    anchored_fn_flows.insert(f_id.clone());
                    fn_lines_by_primary.insert(f_id.clone(), grouped);
                    fn_carryover.insert(f_id.clone(), Vec::new());
                }
            }
        }
        let _ = &mut fn_unanchored_consumed;

        loop {
            // RTL book convention: odd page 1 (Amud Aleph) has spine on RIGHT (Verso);
            // even page 2 (Amud Bet) has spine on LEFT (Recto).
            let side = if is_doc_rtl {
                if current_page_num % 2 == 1 {
                    SpreadSide::Verso
                } else {
                    SpreadSide::Recto
                }
            } else if current_page_num % 2 == 1 {
                SpreadSide::Recto
            } else {
                SpreadSide::Verso
            };

            let fn_flow_specs: Vec<&FlowGeometrySpec> = flow_specs
                .iter()
                .filter(|s| {
                    crate::multi_flow::is_bottom_band_spec(s)
                        || (doc.find_apparatus(&s.flow_id.0).is_some()
                            && !matches!(
                                s.role,
                                FlowPlacementRole::Primary
                                    | FlowPlacementRole::InnerSpine
                                    | FlowPlacementRole::OuterMargin
                                    | FlowPlacementRole::Column(_)
                            ))
                })
                .collect();

            // Pre-solve anchor-coupled footnote demand using AnchorCoupledFootnoteSolver
            // for every anchored footnote flow based on remaining primary flow lines.
            let primary_cur = flow_cursors.get(&primary_flow_id.0).copied().unwrap_or(0);
            let primary_rem_lines: &[LineBox] = flow_lines_map
                .get(&primary_flow_id.0)
                .map(|v| &v[primary_cur..])
                .unwrap_or(&[]);
            let mut page_anchored_fn_candidates: std::collections::BTreeMap<String, Vec<LineBox>> =
                std::collections::BTreeMap::new();
            let mut page_primary_line_cap: Option<usize> = None;

            for fn_s in &fn_flow_specs {
                let f_id = fn_s.flow_id.0.as_str();
                if !anchored_fn_flows.contains(f_id) {
                    continue;
                }
                let p_cfg = doc
                    .find_apparatus(f_id)
                    .map(|c| {
                        let mut fc = FootnotePaginatorConfig::from_apparatus_config(c);
                        fc.para_gap_pt = self.config.footnote_para_gap_pt;
                        fc
                    })
                    .unwrap_or_else(|| FootnotePaginatorConfig {
                        apparatus_id: f_id.to_string(),
                        separator_gap_pt: self.config.footnote_gap_pt,
                        para_gap_pt: self.config.footnote_para_gap_pt,
                        ..Default::default()
                    });
                let carry = fn_carryover.get(f_id).cloned().unwrap_or_default();
                let unreleased_pairs: Vec<(tok_core::id::NodeId, Vec<LineBox>)> =
                    fn_lines_by_primary
                        .get(f_id)
                        .map(|pairs| {
                            pairs
                                .iter()
                                .filter(|(_, ls)| {
                                    ls.first()
                                        .and_then(|l| l.paragraph_id)
                                        .is_some_and(|fn_pid| {
                                            !fn_released_paras.contains(&(f_id.to_string(), fn_pid))
                                        })
                                })
                                .cloned()
                                .collect()
                        })
                        .unwrap_or_default();

                let carry_h = DynamicFootnotePaginator::calculate_target_height(
                    &carry,
                    content_height,
                    &p_cfg,
                )
                .unwrap_or(0.0);
                let avail_for_solver = (content_height - carry_h).max(20.0);
                let (fit_main_cnt, newly_coupled) =
                    crate::footnote_paginator::AnchorCoupledFootnoteSolver::solve_page_demand(
                        primary_rem_lines,
                        &unreleased_pairs,
                        avail_for_solver,
                        &p_cfg,
                    );
                if !primary_rem_lines.is_empty() && fit_main_cnt > 0 {
                    page_primary_line_cap = Some(
                        page_primary_line_cap.map_or(fit_main_cnt, |prev| prev.min(fit_main_cnt)),
                    );
                }
                let mut combined = carry;
                combined.extend(newly_coupled);
                page_anchored_fn_candidates.insert(f_id.to_string(), combined);
            }

            // Prepare paginator configs for all apparatuses
            let mut apparatus_demands: Vec<(&str, &[LineBox], FootnotePaginatorConfig)> =
                Vec::new();
            for fn_s in &fn_flow_specs {
                let f_id = fn_s.flow_id.0.as_str();
                let p_cfg = doc
                    .find_apparatus(f_id)
                    .map(|c| {
                        let mut fc = FootnotePaginatorConfig::from_apparatus_config(c);
                        fc.para_gap_pt = self.config.footnote_para_gap_pt;
                        fc
                    })
                    .unwrap_or_else(|| FootnotePaginatorConfig {
                        apparatus_id: f_id.to_string(),
                        separator_gap_pt: self.config.footnote_gap_pt,
                        para_gap_pt: self.config.footnote_para_gap_pt,
                        ..Default::default()
                    });
                if anchored_fn_flows.contains(f_id) {
                    if let Some(cand) = page_anchored_fn_candidates.get(f_id) {
                        if !cand.is_empty() {
                            apparatus_demands.push((f_id, cand.as_slice(), p_cfg));
                        }
                    }
                } else {
                    let cur = flow_cursors.get(f_id).copied().unwrap_or(0);
                    if let Some(lines) = flow_lines_map.get(f_id) {
                        let remaining = &lines[cur..];
                        if !remaining.is_empty() {
                            apparatus_demands.push((f_id, remaining, p_cfg));
                        }
                    }
                }
            }

            let app_tuples: Vec<(&str, &[LineBox], &FootnotePaginatorConfig)> = apparatus_demands
                .iter()
                .map(|(id, l, c)| (*id, *l, c))
                .collect();

            let budgeted_fn_heights = DynamicFootnotePaginator::calculate_multi_apparatus_heights(
                &app_tuples,
                content_height,
            );

            let footnote_target = if budgeted_fn_heights.is_empty() {
                None
            } else {
                Some(budgeted_fn_heights.iter().map(|(_, h)| *h).sum())
            };

            // Determine active flows on this page (flows with unplaced lines)
            let mut active_specs: Vec<FlowGeometrySpec> = flow_specs
                .iter()
                .filter(|s| {
                    let cur = flow_cursors.get(&s.flow_id.0).copied().unwrap_or(0);
                    let total = flow_lines_map.get(&s.flow_id.0).map_or(0, |v| v.len());
                    cur < total
                })
                .cloned()
                .collect();

            // Set each footnote flow's target_height_pt from its budgeted apparatus height
            for s in &mut active_specs {
                if let Some((_, h)) = budgeted_fn_heights
                    .iter()
                    .find(|(id, _)| *id == s.flow_id.0)
                {
                    s.target_height_pt = *h;
                }
            }

            let current_specs = if active_specs.is_empty() {
                &flow_specs[..]
            } else {
                &active_specs[..]
            };

            // Determine if primary stream finishes early on this page
            let primary_spec = current_specs
                .iter()
                .find(|s| s.role == FlowPlacementRole::Primary);
            let primary_target_h = if let Some(p_spec) = primary_spec {
                let p_cursor = flow_cursors.get(&p_spec.flow_id.0).copied().unwrap_or(0);
                if let Some(lines) = flow_lines_map.get(&p_spec.flow_id.0) {
                    let remaining_lines = &lines[p_cursor..];
                    let rem_h: f32 = remaining_lines
                        .iter()
                        .filter(|l| !l.is_drop_cap)
                        .map(|l| l.height)
                        .sum();
                    let max_h = self.config.page_height_pt - 2.0 * self.config.margin_top_pt;
                    if rem_h > 0.0 && rem_h < max_h - MultiFlowSolver::L_SHAPE_MIN_GAP_PT {
                        Some(rem_h)
                    } else {
                        None
                    }
                } else {
                    None
                }
            } else {
                None
            };

            let comm_termination = if primary_target_h.is_none() {
                current_specs
                    .iter()
                    .filter(|s| {
                        s.role != FlowPlacementRole::Primary
                            && s.role != FlowPlacementRole::BottomBand
                    })
                    .find_map(|s| {
                        let cur = flow_cursors.get(&s.flow_id.0).copied().unwrap_or(0);
                        if let Some(lines) = flow_lines_map.get(&s.flow_id.0) {
                            let rem_lines = &lines[cur..];
                            let rem_h: f32 = rem_lines
                                .iter()
                                .filter(|l| !l.is_drop_cap)
                                .map(|l| l.height)
                                .sum();
                            let max_h =
                                self.config.page_height_pt - 2.0 * self.config.margin_top_pt;
                            if rem_h > 0.0 && rem_h < max_h - MultiFlowSolver::L_SHAPE_MIN_GAP_PT {
                                Some((s.flow_id.clone(), rem_h))
                            } else {
                                None
                            }
                        } else {
                            None
                        }
                    })
            } else {
                None
            };

            let expansion_id_derived = current_specs
                .iter()
                .filter(|s| {
                    s.role != FlowPlacementRole::Primary && s.role != FlowPlacementRole::BottomBand
                })
                .max_by_key(|s| {
                    let cur = flow_cursors.get(&s.flow_id.0).copied().unwrap_or(0);
                    let total = flow_lines_map.get(&s.flow_id.0).map_or(0, |v| v.len());
                    total.saturating_sub(cur)
                })
                .map(|s| &s.flow_id);
            let expansion_id = template.expansion_flow_id.as_ref().or(expansion_id_derived);
            let dynamic_result = MultiFlowSolver::solve_dynamic_spread_with_commentary_absorption(
                self.config.page_width_pt,
                self.config.page_height_pt,
                self.config.margin_inner_pt,
                self.config.margin_outer_pt,
                self.config.margin_top_pt,
                current_specs,
                side,
                primary_target_h,
                footnote_target,
                expansion_id,
                comm_termination.clone(),
            );

            let mut page_frames = Vec::new();
            let mut any_lines_placed = false;
            let mut page_primary_para_top_y: std::collections::BTreeMap<tok_core::id::NodeId, f32> =
                std::collections::BTreeMap::new();

            // Place primary column first, then primary expansion, then commentary columns, then commentary expansions
            let mut sorted_allocations = dynamic_result.allocations.clone();
            sorted_allocations.sort_by_key(|alloc| {
                let is_exp = alloc.flow_id.0.ends_with("_expansion");
                let is_primary = alloc.flow_id == primary_flow_id
                    || alloc.flow_id.0 == format!("{}_expansion", primary_flow_id.0);
                if is_primary && !is_exp {
                    0
                } else if is_primary && is_exp {
                    1
                } else if !is_exp {
                    2
                } else {
                    3
                }
            });

            let mut alloc_idx = 0usize;
            while alloc_idx < sorted_allocations.len() {
                let alloc = sorted_allocations[alloc_idx].clone();
                alloc_idx += 1;
                let (is_expansion, source_id) =
                    if let Some(base) = alloc.flow_id.0.strip_suffix("_expansion") {
                        (true, base)
                    } else {
                        (false, alloc.flow_id.0.as_str())
                    };

                let is_primary_flow = source_id == primary_flow_id.0.as_str();
                let cursor = flow_cursors.get(source_id).copied().unwrap_or(0);
                let nominal_w = flow_nominal_width
                    .get(source_id)
                    .copied()
                    .unwrap_or(alloc.allocated_width_pt);

                let mut frame_lines: Vec<LineBox> = Vec::new();
                let mut current_h = 0.0_f32;
                let mut active_drop_cap_bottom = 0.0_f32;

                // Snapshot commentary pools for primary overflow holdback checks
                let comm_heights_snapshot: std::collections::BTreeMap<
                    String,
                    Vec<(Option<tok_core::id::NodeId>, f32)>,
                > = if is_primary_flow {
                    flow_lines_map
                        .iter()
                        .filter(|(k, _)| k.as_str() != source_id)
                        .map(|(k, v)| {
                            (
                                k.clone(),
                                v.iter()
                                    .map(|l| {
                                        (l.paragraph_id, if l.is_drop_cap { 0.0 } else { l.height })
                                    })
                                    .collect(),
                            )
                        })
                        .collect()
                } else {
                    std::collections::BTreeMap::new()
                };

                if let Some(pool) = flow_lines_map.get_mut(source_id) {
                    let mut idx = cursor;
                    while idx < pool.len() {
                        if is_primary_flow && !is_expansion {
                            if let Some(cap) = page_primary_line_cap {
                                if idx - cursor >= cap && !frame_lines.is_empty() {
                                    break;
                                }
                            }
                        }
                        let prev_pid = if idx > cursor {
                            pool[idx - 1].paragraph_id
                        } else {
                            None
                        };
                        let curr_pid = pool[idx].paragraph_id;
                        let is_para_start = curr_pid.is_some() && prev_pid != curr_pid;

                        // If we are in a wider expansion frame at the start of a paragraph (or continuation slice),
                        // dynamically re-break the paragraph's remaining text for alloc.allocated_width_pt using Knuth-Plass.
                        if is_expansion && alloc.allocated_width_pt > nominal_w + 5.0 {
                            if let Some(pid) = curr_pid {
                                let para_end = idx
                                    + pool[idx..]
                                        .iter()
                                        .take_while(|line| line.paragraph_id == Some(pid))
                                        .count();
                                let needs_rebreak = pool[idx..para_end]
                                    .iter()
                                    .any(|line| !line.is_drop_cap && line.width <= nominal_w + 2.0);
                                if needs_rebreak {
                                    if let Some((p_node, p_style, font_fam, font_sz, line_h)) =
                                        para_lookup.get(&pid)
                                    {
                                        let is_full_para =
                                            idx == 0 || pool[idx - 1].paragraph_id != Some(pid);
                                        let full_text = p_node.text.as_str();
                                        let min_cluster = if is_full_para {
                                            0usize
                                        } else {
                                            pool[idx..para_end]
                                                .iter()
                                                .flat_map(|l| l.glyphs.iter())
                                                .map(|g| g.cluster as usize)
                                                .min()
                                                .unwrap_or(0)
                                        };
                                        if min_cluster < full_text.len()
                                            && full_text.is_char_boundary(min_cluster)
                                        {
                                            let sub_text = &full_text[min_cluster..];
                                            let mut sub_para = p_node.clone();
                                            sub_para.text = sub_text.to_string();
                                            sub_para.id = pid;
                                            sub_para.spans = p_node
                                                .spans
                                                .iter()
                                                .filter_map(|sp| {
                                                    if sp.end <= min_cluster {
                                                        return None;
                                                    }
                                                    let s = sp.start.saturating_sub(min_cluster);
                                                    let e = sp
                                                        .end
                                                        .saturating_sub(min_cluster)
                                                        .min(sub_text.len());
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
                                            sub_para.inline_notes = p_node
                                                .inline_notes
                                                .iter()
                                                .filter_map(|n| {
                                                    if n.char_offset < min_cluster {
                                                        return None;
                                                    }
                                                    let mut c = n.clone();
                                                    c.char_offset =
                                                        n.char_offset.saturating_sub(min_cluster);
                                                    Some(c)
                                                })
                                                .collect();
                                            let profile =
                                                MeasureProfile::uniform(alloc.allocated_width_pt);
                                            let mut rebroken = if is_full_para
                                                && p_style
                                                    .drop_cap
                                                    .as_ref()
                                                    .is_some_and(|dc| dc.enabled)
                                            {
                                                self.typeset_paragraph_shaped_with_style(
                                                    &sub_para,
                                                    Some(p_style),
                                                    font_fam,
                                                    &profile,
                                                    *font_sz,
                                                    *line_h,
                                                )
                                            } else {
                                                let session = sessions
                                                    .entry(font_fam.clone())
                                                    .or_insert_with(|| {
                                                        self.font_manager.session(font_fam)
                                                    });
                                                Self::typeset_with_session_shaped_full(
                                                    session,
                                                    &sub_para,
                                                    Some(p_style),
                                                    &profile,
                                                    *font_sz,
                                                    *line_h,
                                                    Some(&self.config.masoretic_typography),
                                                    Some(&self.config.justification),
                                                )
                                            };
                                            if min_cluster > 0 {
                                                for rb_line in &mut rebroken {
                                                    for g in &mut rb_line.glyphs {
                                                        g.cluster += min_cluster as u32;
                                                    }
                                                }
                                            }
                                            if !rebroken.is_empty() {
                                                pool.splice(idx..para_end, rebroken);
                                            }
                                        }
                                    }
                                }
                            }
                        }

                        let l = &pool[idx];

                        // Invariant 1 (Living Tzurat HaDaf): Commentary paragraph cannot appear before its primary anchor paragraph
                        if !is_primary_flow {
                            if let Some(pid) = l.paragraph_id {
                                if let Some(anchor_def) = anchor_map.get_anchor_for_commentary(pid)
                                {
                                    if !cumulative_placed_primary_paragraphs
                                        .contains(&anchor_def.primary_node_id)
                                    {
                                        break;
                                    }
                                }
                            }
                        }

                        // Cross-page commentary overflow holdback: if at least one primary paragraph is already placed on
                        // this page and placing a new primary paragraph `pid` would cause its anchored commentary to overflow
                        // an already-full commentary column on this page, hold `pid` back to the next page.
                        if is_primary_flow
                            && !is_expansion
                            && is_para_start
                            && !frame_lines.is_empty()
                        {
                            if let Some(pid) = l.paragraph_id {
                                let linked_anchors =
                                    anchor_map.get_commentaries_for_primary_node(pid);
                                let mut should_hold_back = false;
                                for anchor in linked_anchors {
                                    for (comm_fid, comm_lines) in &comm_heights_snapshot {
                                        let comm_cur =
                                            flow_cursors.get(comm_fid).copied().unwrap_or(0);
                                        if let Some(rel_pos) =
                                            comm_lines[comm_cur..].iter().position(|(cid, _)| {
                                                *cid == Some(anchor.commentary_node_id)
                                            })
                                        {
                                            let target_start = comm_cur + rel_pos;
                                            let prior_comm_h: f32 = comm_lines
                                                [comm_cur..target_start]
                                                .iter()
                                                .map(|(_, h)| *h)
                                                .sum();
                                            let target_comm_h: f32 = comm_lines[target_start..]
                                                .iter()
                                                .take_while(|(cid, _)| {
                                                    *cid == Some(anchor.commentary_node_id)
                                                })
                                                .take(2)
                                                .map(|(_, h)| *h)
                                                .sum();
                                            let comm_alloc_sum: f32 = sorted_allocations
                                                .iter()
                                                .filter(|a| {
                                                    a.flow_id.0 == *comm_fid
                                                        || a.flow_id.0
                                                            == format!("{}_expansion", comm_fid)
                                                })
                                                .map(|a| a.allocated_height_pt)
                                                .sum();
                                            let comm_avail_h = if comm_alloc_sum > 0.0 {
                                                comm_alloc_sum
                                            } else {
                                                alloc.allocated_height_pt
                                            };
                                            if prior_comm_h > 0.0
                                                && prior_comm_h + target_comm_h > comm_avail_h
                                            {
                                                should_hold_back = true;
                                                break;
                                            }
                                        }
                                    }
                                    if should_hold_back {
                                        break;
                                    }
                                }
                                if should_hold_back {
                                    break;
                                }
                            }
                        }

                        // Intra-page vertical spring alignment: advance commentary paragraph start toward its anchored
                        // primary paragraph's top Y on the same page, capped in non-manual modes to prevent large holes.
                        if !is_primary_flow
                            && !is_expansion
                            && is_para_start
                            && sync_mode != "continuous"
                        {
                            if let Some(cid) = l.paragraph_id {
                                if let Some(anchor_def) = anchor_map.get_anchor_for_commentary(cid)
                                {
                                    if let Some(&primary_top_y) =
                                        page_primary_para_top_y.get(&anchor_def.primary_node_id)
                                    {
                                        if primary_top_y > current_h {
                                            let rem_eligible_h: f32 = pool[idx..]
                                                .iter()
                                                .take_while(|line| {
                                                    line.paragraph_id
                                                        .and_then(|id| {
                                                            anchor_map.get_anchor_for_commentary(id)
                                                        })
                                                        .is_none_or(|a| {
                                                            cumulative_placed_primary_paragraphs
                                                                .contains(&a.primary_node_id)
                                                        })
                                                })
                                                .filter(|line| !line.is_drop_cap)
                                                .map(|line| line.height)
                                                .sum();
                                            let slack = (alloc.allocated_height_pt
                                                - current_h
                                                - rem_eligible_h)
                                                .max(0.0);
                                            let raw_shift = (primary_top_y - current_h).min(slack);
                                            let shift =
                                                if has_manual_anchors && sync_mode == "manual" {
                                                    raw_shift
                                                } else {
                                                    let max_auto_shift = (l.height * 2.0).min(32.0);
                                                    raw_shift.min(max_auto_shift)
                                                };
                                            current_h += shift;
                                        }
                                    }
                                }
                            }
                        }

                        // Capacity check and widow protection
                        if current_h + l.height > alloc.allocated_height_pt + 0.05
                            && !frame_lines.is_empty()
                        {
                            if let Some(pid) = l.paragraph_id {
                                let para_lines_rem = pool[idx..]
                                    .iter()
                                    .take_while(|line| line.paragraph_id == Some(pid))
                                    .filter(|line| !line.is_drop_cap)
                                    .count();
                                if para_lines_rem == 1
                                    && frame_lines.len() >= 2
                                    && current_h > active_drop_cap_bottom
                                {
                                    let _ = frame_lines.pop();
                                    idx -= 1;
                                }
                            }
                            break;
                        }

                        // Orphan protection at paragraph start
                        if let Some(pid) = l.paragraph_id {
                            if is_para_start && !frame_lines.is_empty() {
                                let avail_h = alloc.allocated_height_pt - current_h;
                                let para_slice: Vec<&LineBox> = pool[idx..]
                                    .iter()
                                    .take_while(|line| line.paragraph_id == Some(pid))
                                    .filter(|line| !line.is_drop_cap)
                                    .collect();
                                let para_total = para_slice.len();
                                let fit_count = para_slice
                                    .iter()
                                    .scan(0.0_f32, |acc, line| {
                                        *acc += line.height;
                                        Some(*acc)
                                    })
                                    .take_while(|&h| h <= avail_h + 0.05)
                                    .count();
                                if para_total >= 2 && fit_count < 2 {
                                    break;
                                }
                            }
                        }

                        let mut positioned_line = l.clone();
                        // Fallback single-line re-justification if para_lookup was unavailable
                        if is_expansion
                            && !positioned_line.is_drop_cap
                            && alloc.allocated_width_pt > positioned_line.width + 5.0
                            && positioned_line
                                .paragraph_id
                                .is_none_or(|pid| !para_lookup.contains_key(&pid))
                        {
                            let font_sz = positioned_line
                                .glyphs
                                .first()
                                .map(|g| g.height)
                                .unwrap_or(DEFAULT_FONT_SIZE_PT);
                            let p_glyphs: Vec<PositionedGlyph> = positioned_line
                                .glyphs
                                .iter()
                                .map(|g| PositionedGlyph {
                                    glyph_id: g.glyph_id,
                                    cluster: g.cluster,
                                    x_advance: g.width,
                                    y_advance: 0.0,
                                    x_offset: 0.0,
                                    y_offset: g.y,
                                    character: g.character,
                                })
                                .collect();
                            let justified = HebrewJustifier::justify_line(
                                p_glyphs,
                                alloc.allocated_width_pt,
                                font_sz,
                                false,
                            );
                            let new_w: f32 = justified.glyphs.iter().map(|g| g.x_advance).sum();
                            let justify_tier = justified.tier_used;
                            let justify_stretch_pt = justified.stretch_per_ahalterm_pt;
                            let mut curr_x = HebrewJustifier::calculate_line_start_x(
                                new_w,
                                alloc.allocated_width_pt,
                                0.0,
                                positioned_line.is_rtl,
                            );
                            positioned_line.width = new_w;
                            positioned_line.glyphs = justified
                                .glyphs
                                .into_iter()
                                .zip(positioned_line.glyphs.iter())
                                .map(|(jg, orig_g)| {
                                    let b = GlyphBox {
                                        glyph_id: jg.glyph_id,
                                        cluster: jg.cluster,
                                        x: curr_x + jg.x_offset,
                                        y: jg.y_offset,
                                        width: jg.x_advance,
                                        height: orig_g.height,
                                        character: jg.character,
                                        font_index: orig_g.font_index,
                                        color_index: orig_g.color_index,
                                        underline: orig_g.underline,
                                        italic: orig_g.italic,
                                        fake_bold: orig_g.fake_bold,
                                        stretch: HebrewJustifier::glyph_stretch(
                                            justify_tier,
                                            justify_stretch_pt,
                                            &jg,
                                        ),
                                    };
                                    curr_x += jg.x_advance;
                                    b
                                })
                                .collect();
                        }

                        if is_primary_flow {
                            if let Some(pid) = positioned_line.paragraph_id {
                                page_primary_para_top_y.entry(pid).or_insert(current_h);
                                cumulative_placed_primary_paragraphs.insert(pid);
                            }
                        }

                        if positioned_line.is_drop_cap {
                            let local_base = if positioned_line.baseline_y > 0.0 {
                                positioned_line.baseline_y
                            } else {
                                positioned_line.height * 0.82
                            };
                            positioned_line.baseline_y = current_h + local_base;
                            positioned_line.line_index = frame_lines.len();
                            active_drop_cap_bottom =
                                active_drop_cap_bottom.max(current_h + positioned_line.height);
                        } else {
                            positioned_line.baseline_y = current_h + positioned_line.height;
                            positioned_line.line_index = frame_lines.len();
                            current_h += positioned_line.height;
                            let next_same_para = pool
                                .get(idx + 1)
                                .is_some_and(|nl| nl.paragraph_id == positioned_line.paragraph_id);
                            if !next_same_para && current_h < active_drop_cap_bottom {
                                current_h = active_drop_cap_bottom;
                            }
                        }

                        frame_lines.push(positioned_line);
                        idx += 1;
                    }

                    // If we re-broke a paragraph for a wider expansion frame and it partially overflowed the
                    // expansion frame onto the next page, re-break the unplaced remainder back to nominal_w.
                    if is_expansion
                        && alloc.allocated_width_pt > nominal_w + 5.0
                        && idx < pool.len()
                    {
                        if let Some(pid) = pool[idx].paragraph_id {
                            let para_end = idx
                                + pool[idx..]
                                    .iter()
                                    .take_while(|line| line.paragraph_id == Some(pid))
                                    .count();
                            let has_wide_lines = pool[idx..para_end]
                                .iter()
                                .any(|line| line.width > nominal_w + 2.0);
                            if has_wide_lines {
                                if let Some((p_node, p_style, font_fam, font_sz, line_h)) =
                                    para_lookup.get(&pid)
                                {
                                    let full_text = p_node.text.as_str();
                                    let min_cluster = pool[idx..para_end]
                                        .iter()
                                        .flat_map(|l| l.glyphs.iter())
                                        .map(|g| g.cluster as usize)
                                        .min()
                                        .unwrap_or(0);
                                    if min_cluster < full_text.len()
                                        && full_text.is_char_boundary(min_cluster)
                                    {
                                        let sub_text = &full_text[min_cluster..];
                                        let mut sub_para = p_node.clone();
                                        sub_para.text = sub_text.to_string();
                                        sub_para.id = pid;
                                        sub_para.spans = p_node
                                            .spans
                                            .iter()
                                            .filter_map(|sp| {
                                                if sp.end <= min_cluster {
                                                    return None;
                                                }
                                                let s = sp.start.saturating_sub(min_cluster);
                                                let e = sp
                                                    .end
                                                    .saturating_sub(min_cluster)
                                                    .min(sub_text.len());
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
                                        sub_para.inline_notes = p_node
                                            .inline_notes
                                            .iter()
                                            .filter_map(|n| {
                                                if n.char_offset < min_cluster {
                                                    return None;
                                                }
                                                let mut c = n.clone();
                                                c.char_offset =
                                                    n.char_offset.saturating_sub(min_cluster);
                                                Some(c)
                                            })
                                            .collect();
                                        let session = sessions
                                            .entry(font_fam.clone())
                                            .or_insert_with(|| self.font_manager.session(font_fam));
                                        let profile = MeasureProfile::uniform(nominal_w);
                                        let mut rebroken = Self::typeset_with_session_shaped_full(
                                            session,
                                            &sub_para,
                                            Some(p_style),
                                            &profile,
                                            *font_sz,
                                            *line_h,
                                            Some(&self.config.masoretic_typography),
                                            Some(&self.config.justification),
                                        );
                                        if min_cluster > 0 {
                                            for rb_line in &mut rebroken {
                                                for g in &mut rb_line.glyphs {
                                                    g.cluster += min_cluster as u32;
                                                }
                                            }
                                        }
                                        if !rebroken.is_empty() {
                                            pool.splice(idx..para_end, rebroken);
                                        }
                                    }
                                }
                            }
                        }
                    }

                    let lines_placed = idx - cursor;
                    if lines_placed > 0 {
                        flow_cursors.insert(source_id.to_string(), cursor + lines_placed);
                        any_lines_placed = true;
                    }

                    // If primary flow terminated early (e.g. held back by anchored commentary overflow),
                    // re-solve commentary L-shape expansion for the actual primary height on this page.
                    if is_primary_flow
                        && !is_expansion
                        && primary_target_h.is_none()
                        && current_h > 0.0
                        && current_h + MultiFlowSolver::L_SHAPE_MIN_GAP_PT
                            <= alloc.allocated_height_pt
                    {
                        let l_shape_solve =
                            MultiFlowSolver::solve_dynamic_spread_with_commentary_absorption(
                                self.config.page_width_pt,
                                self.config.page_height_pt,
                                self.config.margin_inner_pt,
                                self.config.margin_outer_pt,
                                self.config.margin_top_pt,
                                current_specs,
                                side,
                                Some(current_h),
                                footnote_target,
                                expansion_id,
                                comm_termination.clone(),
                            );
                        let mut updated_rest: Vec<_> = l_shape_solve
                            .allocations
                            .into_iter()
                            .filter(|a| {
                                a.flow_id != primary_flow_id
                                    && a.flow_id.0 != format!("{}_expansion", primary_flow_id.0)
                            })
                            .collect();
                        updated_rest.sort_by_key(|a| {
                            if a.flow_id.0.ends_with("_expansion") {
                                1
                            } else {
                                0
                            }
                        });
                        sorted_allocations.splice(alloc_idx.., updated_rest);
                    }
                }

                if is_expansion && frame_lines.is_empty() {
                    continue;
                }

                page_frames.push(TextFrameBox {
                    frame_id: format!("frame_{}_{}", current_page_num, alloc.flow_id.0),
                    flow_id: alloc.flow_id.0.clone(),
                    rect: PhysicalRect::new(
                        alloc.allocated_x_pt,
                        alloc.allocated_y_pt,
                        alloc.allocated_width_pt,
                        alloc.allocated_height_pt,
                    ),
                    lines: frame_lines,
                });
            }

            // Place footnotes if present (supports multiple independent parallel apparatuses)
            let fn_allocs = if !dynamic_result.footnote_allocations.is_empty() {
                dynamic_result.footnote_allocations.clone()
            } else if let Some(fn_alloc) = &dynamic_result.footnote_allocation {
                vec![fn_alloc.clone()]
            } else {
                Vec::new()
            };

            for fn_alloc in fn_allocs {
                let notes_id = fn_alloc.flow_id.0.clone();
                let p_cfg = doc
                    .find_apparatus(&notes_id)
                    .map(|c| {
                        let mut fc = FootnotePaginatorConfig::from_apparatus_config(c);
                        fc.para_gap_pt = self.config.footnote_para_gap_pt;
                        fc
                    })
                    .unwrap_or_else(|| FootnotePaginatorConfig {
                        apparatus_id: notes_id.clone(),
                        separator_gap_pt: self.config.footnote_gap_pt,
                        para_gap_pt: self.config.footnote_para_gap_pt,
                        ..Default::default()
                    });

                let mut frame_lines: Vec<LineBox> = Vec::new();

                if anchored_fn_flows.contains(&notes_id) {
                    // Build strictly ordered queue: prior carry-over + footnotes whose primary anchor
                    // paragraph was actually placed on this page (or earlier).
                    let mut queue = fn_carryover.remove(&notes_id).unwrap_or_default();
                    if let Some(pairs) = fn_lines_by_primary.get(&notes_id) {
                        for (primary_pid, fn_ls) in pairs {
                            if !cumulative_placed_primary_paragraphs.contains(primary_pid) {
                                continue;
                            }
                            if let Some(fn_pid) = fn_ls.first().and_then(|l| l.paragraph_id) {
                                if fn_released_paras.insert((notes_id.clone(), fn_pid)) {
                                    queue.extend(fn_ls.iter().cloned());
                                }
                            }
                        }
                    }
                    if !queue.is_empty() {
                        let fn_slice =
                            DynamicFootnotePaginator::slice_for_allocated_band_with_width(
                                &queue,
                                fn_alloc.allocated_width_pt,
                                fn_alloc.allocated_height_pt,
                                &p_cfg,
                                true,
                            );
                        let consumed = fn_slice.lines_consumed.max(
                            if !any_lines_placed && !queue.is_empty() {
                                1
                            } else {
                                0
                            },
                        );
                        if consumed > 0 {
                            let cur = flow_cursors.get(&notes_id).copied().unwrap_or(0);
                            flow_cursors.insert(notes_id.clone(), cur + consumed);
                            any_lines_placed = true;
                        }
                        frame_lines = if fn_slice.placed_lines.is_empty() && consumed > 0 {
                            queue[..consumed].to_vec()
                        } else {
                            fn_slice.placed_lines
                        };
                        if consumed < queue.len() {
                            fn_carryover.insert(notes_id.clone(), queue[consumed..].to_vec());
                        } else {
                            fn_carryover.insert(notes_id.clone(), Vec::new());
                        }
                    }
                } else {
                    let lines_pool = flow_lines_map.get(&notes_id);
                    let cursor = flow_cursors.get(&notes_id).copied().unwrap_or(0);
                    if let Some(pool) = lines_pool {
                        let remaining = &pool[cursor..];
                        let fn_slice =
                            DynamicFootnotePaginator::slice_for_allocated_band_with_width(
                                remaining,
                                fn_alloc.allocated_width_pt,
                                fn_alloc.allocated_height_pt,
                                &p_cfg,
                                true,
                            );
                        if fn_slice.lines_consumed > 0 {
                            flow_cursors.insert(notes_id.clone(), cursor + fn_slice.lines_consumed);
                            any_lines_placed = true;
                        }
                        frame_lines = fn_slice.placed_lines;
                    }
                }

                if !frame_lines.is_empty() {
                    page_frames.push(TextFrameBox {
                        frame_id: format!("frame_{}_{}", current_page_num, notes_id),
                        flow_id: notes_id,
                        rect: PhysicalRect::new(
                            fn_alloc.allocated_x_pt,
                            fn_alloc.allocated_y_pt,
                            fn_alloc.allocated_width_pt,
                            fn_alloc.allocated_height_pt,
                        ),
                        lines: frame_lines,
                    });
                }
            }

            // Restore canonical allocation ordering
            let orig_order: Vec<String> = dynamic_result
                .allocations
                .iter()
                .map(|a| a.flow_id.0.clone())
                .collect();
            page_frames.sort_by_key(|f| {
                orig_order
                    .iter()
                    .position(|id| id == &f.flow_id)
                    .unwrap_or(999)
            });

            // Apply Shared Column Height Balancing across parallel column and expansion frames
            let height_balance_config = crate::co_pagination::HeightBalanceConfig {
                max_line_expansion_pt: 3.5,
                max_paragraph_expansion_pt: 16.0,
                min_lines_for_balance: 3,
                target_mode: crate::co_pagination::BalanceTargetMode::TallestColumn,
            };
            let mut bal_frames: Vec<TextFrameBox> = std::mem::take(&mut page_frames);
            let is_bottom_fn_frame = |fid: &str| -> bool {
                let base = fid.strip_suffix("_expansion").unwrap_or(fid);
                flow_specs
                    .iter()
                    .find(|s| s.flow_id.0 == base)
                    .map_or_else(
                        || {
                            let low = base.to_ascii_lowercase();
                            low == "footnote" || low == "footnotes" || low.contains("footnote")
                        },
                        crate::multi_flow::is_bottom_band_spec,
                    )
            };
            // Balance heights strictly within groups of frames sharing the same horizontal band
            // (matching top Y within 1.0pt) so stacked bands never distort each other's baselines.
            let mut band_groups: Vec<Vec<usize>> = Vec::new();
            for (idx, frame) in bal_frames.iter().enumerate() {
                if is_bottom_fn_frame(&frame.flow_id)
                    || frame.lines.len() < height_balance_config.min_lines_for_balance
                {
                    continue;
                }
                if let Some(group) = band_groups
                    .iter_mut()
                    .find(|g| (bal_frames[g[0]].rect.y - frame.rect.y).abs() <= 1.0)
                {
                    group.push(idx);
                } else {
                    band_groups.push(vec![idx]);
                }
            }
            for col_indices in band_groups {
                if col_indices.len() >= 2 {
                    let mut cols_subset: Vec<TextFrameBox> = col_indices
                        .iter()
                        .map(|&i| {
                            std::mem::replace(
                                &mut bal_frames[i],
                                TextFrameBox {
                                    frame_id: String::new(),
                                    flow_id: String::new(),
                                    rect: crate::geometry::PhysicalRect::new(0.0, 0.0, 0.0, 0.0),
                                    lines: Vec::new(),
                                },
                            )
                        })
                        .collect();
                    crate::co_pagination::SharedColumnHeightBalancer::balance_page_frames(
                        &mut cols_subset,
                        &height_balance_config,
                    );
                    for (orig_idx, balanced) in col_indices.into_iter().zip(cols_subset) {
                        bal_frames[orig_idx] = balanced;
                    }
                }
            }
            page_frames = bal_frames;

            let all_exhausted = flow_cursors.iter().all(|(fid, &idx)| {
                let total = flow_lines_map.get(fid).map_or(0, |v| v.len());
                idx >= total
            }) && fn_carryover.values().all(|q| q.is_empty());

            let break_token = if !all_exhausted {
                let continuing_flow = first_sec
                    .flows
                    .iter()
                    .find(|f| {
                        let cur = flow_cursors.get(&f.id.0).copied().unwrap_or(0);
                        let total = flow_lines_map.get(&f.id.0).map_or(0, |v| v.len());
                        cur < total
                    })
                    .or_else(|| first_sec.flows.first());

                continuing_flow.and_then(|f| {
                    let cursor = flow_cursors.get(&f.id.0).copied().unwrap_or(0);
                    let lines = flow_lines_map.get(&f.id.0)?;
                    lines.get(cursor).map(|line| BreakToken {
                        section_index: 0,
                        paragraph_index: cursor,
                        char_offset: line
                            .glyphs
                            .iter()
                            .map(|g| g.cluster as usize)
                            .min()
                            .unwrap_or(0),
                        paragraph_id: line.paragraph_id,
                    })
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
                let is_doc_rtl = doc.metadata.progression != tok_core::styles::Progression::Ltr;
                Self::attach_media_to_single_column_page(last_page, &media_paras, is_doc_rtl);
            }

            current_page_num += 1;

            if all_exhausted || !any_lines_placed || current_page_num > 5000 {
                if !all_exhausted && current_page_num > 5000 {
                    if let Some(last_page) = pages.last_mut() {
                        let page_index = last_page.page_index;
                        last_page.diagnostics.push(crate::diagnostics::LayoutDiagnostic {
                            code: "MULTI_FLOW_PAGE_CAP_REACHED".to_string(),
                            severity: crate::diagnostics::DiagnosticSeverity::Warning,
                            message: "Multi-flow pagination reached the 5000-page safety cap with remaining content.".to_string(),
                            page_index,
                            bottom_delta_pt: None,
                            waiver: None,
                        });
                    }
                }
                break;
            }
        }

        // Emit any explicitly added trailing blank pages (e.g. from "Add Page" in multi-flow mode).
        if let Some(pf) = first_sec.flows.iter().find(|f| f.id == primary_flow_id) {
            for p in pf.paragraphs.iter().rev().take_while(|p| {
                p.text.trim().is_empty()
                    && (p.has_forced_page_break_before() || p.has_forced_odd_page_break_before())
            }) {
                let _ = p;
                pages.push(self.new_blank_page(pages.len() + 1));
            }
        }

        // Verify bidirectional anchor-cascade invariants on produced multi-flow pages.
        if let Some(ref anchor_map) = doc.multi_flow_anchors {
            if !anchor_map.anchors.is_empty() {
                let mut node_to_page: HashMap<tok_core::id::NodeId, usize> = HashMap::new();
                let mut page_allocations: HashMap<
                    FlowId,
                    std::collections::BTreeMap<usize, Vec<tok_core::id::NodeId>>,
                > = HashMap::new();
                for page in &pages {
                    let p_num = page.page_index + 1;
                    for frame in &page.frames {
                        let base_fid = frame
                            .flow_id
                            .strip_suffix("_expansion")
                            .unwrap_or(&frame.flow_id);
                        let fid = FlowId::new(base_fid);
                        for line in &frame.lines {
                            if let Some(pid) = line.paragraph_id {
                                node_to_page.entry(pid).or_insert(p_num);
                                let bucket = page_allocations
                                    .entry(fid.clone())
                                    .or_default()
                                    .entry(p_num)
                                    .or_default();
                                if bucket.last().copied() != Some(pid) {
                                    bucket.push(pid);
                                }
                            }
                        }
                    }
                }
                let cascade_result = crate::co_pagination::CascadeLayoutResult {
                    node_to_page,
                    page_allocations,
                    cascade_events: Vec::new(),
                    total_pages: pages.len(),
                };
                if let Err(violation) = crate::co_pagination::AnchorCascadeEngine::verify_invariants(
                    &cascade_result,
                    anchor_map,
                ) {
                    let target_idx = match violation {
                        crate::co_pagination::CascadeViolation::CommentaryLeadsPrimary {
                            commentary_page,
                            ..
                        } => commentary_page.saturating_sub(1),
                        crate::co_pagination::CascadeViolation::IntraStreamOrderInverted {
                            succeeding_page,
                            ..
                        } => succeeding_page.saturating_sub(1),
                    }
                    .min(pages.len().saturating_sub(1));
                    if let Some(p) = pages.get_mut(target_idx) {
                        p.diagnostics.push(crate::diagnostics::LayoutDiagnostic {
                            code: "ANCHOR_CASCADE_VIOLATION".to_string(),
                            severity: crate::diagnostics::DiagnosticSeverity::Warning,
                            message: violation.to_string(),
                            page_index: p.page_index,
                            bottom_delta_pt: None,
                            waiver: None,
                        });
                    }
                }
            }
        }

        pages
    }

    /// Incrementally typesets a multi-flow document with precise paragraph layout caching
    /// across all streams (Gemara, commentaries, footnotes) and zero-cascade fast path.
    pub fn typeset_document_multi_flow_incremental(
        &self,
        doc: &DocumentRoot,
        previous_pages: &[PageLayoutBox],
        modified_node_id: Option<tok_core::id::NodeId>,
    ) -> (
        Vec<PageLayoutBox>,
        crate::incremental::IncrementalTypesetDiagnostics,
    ) {
        let start_time = std::time::Instant::now();
        if let Some(target_id) = modified_node_id {
            self.invalidate_paragraph(target_id);
        }

        // Fast path: Zero cascade if single paragraph modified and fits in existing frame lines count & heights
        if let Some(target_id) = modified_node_id {
            let mut page_indices = Vec::new();
            for (p_idx, page) in previous_pages.iter().enumerate() {
                for frame in &page.frames {
                    if frame
                        .lines
                        .iter()
                        .any(|l| l.paragraph_id == Some(target_id))
                    {
                        page_indices.push(p_idx);
                        break;
                    }
                }
            }

            if page_indices.len() == 1 {
                let page_idx = page_indices[0];
                let old_page = &previous_pages[page_idx];

                if let Some(first_sec) = doc.sections.first() {
                    for flow in &first_sec.flows {
                        if let Some(p) = flow.paragraphs.iter().find(|p| p.id == target_id) {
                            let prev_frame =
                                old_page.frames.iter().find(|f| f.flow_id == flow.id.0);
                            if let Some(p_frame) = prev_frame {
                                let flow_width = p_frame.rect.width;
                                let old_lines: Vec<&LineBox> = p_frame
                                    .lines
                                    .iter()
                                    .filter(|l| l.paragraph_id == Some(target_id))
                                    .collect();

                                let resolved_style = p.effective_style(&doc.paragraph_styles);
                                let style = &resolved_style;

                                let is_primary = flow.flow_type == FlowType::Main;
                                let (font_family, font_size, line_height) = {
                                    let (font, sz, lh) = (
                                        self.font_manager
                                            .face_for(&style.font_family, style.font_weight),
                                        style.font_size_pt,
                                        style.line_height_pt,
                                    );
                                    if doc.paragraph_styles.iter().any(|s| s.id == p.style_id)
                                        || !p.style_patches.is_empty()
                                    {
                                        (font, sz, lh)
                                    } else {
                                        let font = if is_primary {
                                            "Frank Ruhl Libre"
                                        } else {
                                            "Noto Rashi Hebrew"
                                        };
                                        let sz = if is_primary { 13.5 } else { 10.5 };
                                        (font.to_string(), sz, sz * 1.45)
                                    }
                                };

                                let session = self.font_manager.session(&font_family);
                                let profile = MeasureProfile::uniform(flow_width);
                                let new_lines = Self::typeset_with_session_shaped_full(
                                    &session,
                                    p,
                                    Some(style),
                                    &profile,
                                    font_size,
                                    line_height,
                                    Some(&self.config.masoretic_typography),
                                    Some(&self.config.justification),
                                );

                                if new_lines.len() == old_lines.len() {
                                    let heights_match = new_lines
                                        .iter()
                                        .zip(&old_lines)
                                        .all(|(n, o)| (n.height - o.height).abs() < 1e-3);

                                    if heights_match {
                                        // Cache new lines
                                        let key =
                                            crate::layout_cache::ParagraphLayoutCache::make_key(
                                                p, style, flow_width,
                                            );
                                        self.paragraph_cache
                                            .write()
                                            .unwrap_or_else(|p| p.into_inner())
                                            .insert(key, new_lines.clone());

                                        let mut new_pages = previous_pages.to_vec();
                                        if let Some(page) = new_pages.get_mut(page_idx) {
                                            for frame in &mut page.frames {
                                                if frame.flow_id == flow.id.0 {
                                                    let mut new_frame_lines =
                                                        Vec::with_capacity(frame.lines.len());
                                                    let mut new_lines_iter =
                                                        new_lines.clone().into_iter();
                                                    for old_line in &frame.lines {
                                                        let line = if old_line.paragraph_id
                                                            == Some(target_id)
                                                        {
                                                            let mut n = new_lines_iter
                                                                .next()
                                                                .unwrap_or_else(|| {
                                                                    old_line.clone()
                                                                });
                                                            n.baseline_y = old_line.baseline_y;
                                                            n
                                                        } else {
                                                            old_line.clone()
                                                        };
                                                        new_frame_lines.push(line);
                                                    }
                                                    frame.lines = new_frame_lines;
                                                }
                                            }
                                        }

                                        let total = new_pages.len();
                                        return (
                                            new_pages,
                                            crate::incremental::IncrementalTypesetDiagnostics {
                                                total_pages: total,
                                                first_affected_page: page_idx,
                                                recomputed_pages: 1,
                                                reused_pages: total.saturating_sub(1),
                                                recomputed_paragraphs: 1,
                                                reused_paragraphs: flow
                                                    .paragraphs
                                                    .len()
                                                    .saturating_sub(1),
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
            }
        }

        // Full multi-flow layout reusing cached paragraphs
        let pages = self.typeset_document_multi_flow(doc);
        let total = pages.len();
        (
            pages,
            crate::incremental::IncrementalTypesetDiagnostics {
                total_pages: total,
                first_affected_page: 0,
                recomputed_pages: total,
                reused_pages: 0,
                recomputed_paragraphs: 1,
                reused_paragraphs: 0,
                zero_cascade: false,
                converged_at_page: None,
                duration: start_time.elapsed(),
            },
        )
    }

    /// Co-paginates a multi-stream commentary document (Talmud / Mikraot Gedolot / academic)
    /// across facing pages with active anchor synchronization, automatic overflow splitting,
    /// dynamic L-shape synthesis, and spine-relative margins.
    pub fn typeset_co_paginated_document(
        &self,
        template: &crate::co_pagination::TemplateConfig,
        sync_config: &crate::co_pagination::SynchronizerConfig,
        doc: &crate::co_pagination::CoPaginationDocument,
    ) -> crate::co_pagination::CoPaginationResult {
        crate::co_pagination::CoPaginationEngine::co_paginate(template, sync_config, doc, self)
    }

    /// Spawns a background worker on an `Arc<TypesettingEngine>` to co-paginate a multi-stream
    /// document asynchronously without blocking the UI thread.
    ///
    /// Pages and progress updates are streamed incrementally through the returned `Receiver<PaginationEvent>`,
    /// and the job can be cancelled at any time using the `CancellationToken`.
    pub fn paginate_co_paginated_document_async(
        self: &std::sync::Arc<Self>,
        template: crate::co_pagination::TemplateConfig,
        sync_config: crate::co_pagination::SynchronizerConfig,
        doc: crate::co_pagination::CoPaginationDocument,
    ) -> (
        std::sync::mpsc::Receiver<crate::co_pagination::PaginationEvent>,
        crate::co_pagination::CancellationToken,
    ) {
        crate::co_pagination::NonBlockingPaginator::paginate_async(
            template,
            sync_config,
            doc,
            self.clone(),
        )
    }
}
