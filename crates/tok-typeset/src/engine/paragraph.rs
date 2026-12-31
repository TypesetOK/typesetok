use super::*;

impl TypesettingEngine {
    /// Typesets a single paragraph into formatted, justified LineBoxes using default font.
    pub fn typeset_paragraph(
        &self,
        paragraph: &ParagraphNode,
        column_width_pt: f32,
        font_size_pt: f32,
        line_height_pt: f32,
    ) -> Vec<LineBox> {
        self.typeset_paragraph_with_font(
            paragraph,
            DEFAULT_FONT_FAMILY,
            column_width_pt,
            font_size_pt,
            line_height_pt,
        )
    }

    /// Typesets a single paragraph into formatted, justified LineBoxes with a specified font family.
    ///
    /// Line baselines are relative to the top of the paragraph. Glyphs are in
    /// visual order; RTL lines that do not fill the measure are right-aligned.
    pub fn typeset_paragraph_with_font(
        &self,
        paragraph: &ParagraphNode,
        font_family: &str,
        column_width_pt: f32,
        font_size_pt: f32,
        line_height_pt: f32,
    ) -> Vec<LineBox> {
        if !column_width_pt.is_finite() || column_width_pt <= 0.0 {
            return Vec::new();
        }
        let has_special_patch = paragraph.style_patches.iter().any(|p| {
            p.drop_cap.as_ref().is_some_and(|dc| dc.enabled)
                || p.optical_margin.as_ref().is_some_and(|om| om.enabled)
                || p.last_line_constraint.is_some()
                || p.alignment.is_some()
                || p.first_line_indent_pt.is_some()
                || p.indent_start_pt.is_some()
                || p.indent_end_pt.is_some()
                || p.center_last_line.is_some()
                || p.hang_first_word_lines.is_some()
                || p.tracking_em.is_some()
        });
        if has_special_patch {
            let profile = MeasureProfile::uniform(column_width_pt);
            return self.typeset_paragraph_shaped(
                paragraph,
                font_family,
                &profile,
                font_size_pt,
                line_height_pt,
            );
        }
        let session = self.font_manager.session(font_family);
        Self::typeset_with_session(
            &session,
            paragraph,
            column_width_pt,
            font_size_pt,
            line_height_pt,
        )
    }

    /// Typesets a single paragraph into formatted, justified LineBoxes matching a variable [`MeasureProfile`] (TeX `\parshape`).
    pub fn typeset_paragraph_shaped(
        &self,
        paragraph: &ParagraphNode,
        font_family: &str,
        profile: &MeasureProfile,
        font_size_pt: f32,
        line_height_pt: f32,
    ) -> Vec<LineBox> {
        self.typeset_paragraph_shaped_with_style(
            paragraph,
            None,
            font_family,
            profile,
            font_size_pt,
            line_height_pt,
        )
    }

    /// Typesets a single paragraph with an optional base [`tok_core::styles::ParagraphStyle`] and a [`MeasureProfile`].
    pub fn typeset_paragraph_shaped_with_style(
        &self,
        paragraph: &ParagraphNode,
        base_style: Option<&tok_core::styles::ParagraphStyle>,
        font_family: &str,
        profile: &MeasureProfile,
        font_size_pt: f32,
        line_height_pt: f32,
    ) -> Vec<LineBox> {
        let dc_opt = paragraph
            .style_patches
            .iter()
            .filter_map(|p| p.drop_cap.as_ref())
            .next_back()
            .cloned()
            .or_else(|| base_style.and_then(|s| s.drop_cap.clone()));

        let llc_opt = paragraph
            .style_patches
            .iter()
            .filter_map(|p| p.last_line_constraint.as_ref())
            .next_back()
            .cloned()
            .or_else(|| base_style.and_then(|s| s.last_line_constraint.clone()));

        let _hyphen_policy = paragraph
            .style_patches
            .iter()
            .filter_map(|p| p.hyphenation_policy)
            .next_back()
            .or_else(|| base_style.and_then(|s| s.hyphenation_policy))
            .unwrap_or(tok_core::styles::HyphenationPolicy::Off);

        let mut effective_profile = profile.clone();
        let align_for_llc = paragraph
            .style_patches
            .iter()
            .filter_map(|p| p.alignment)
            .next_back()
            .or_else(|| base_style.map(|s| s.alignment))
            .unwrap_or(tok_core::styles::TextAlignment::Justified);
        if !effective_profile.last_line_constraint.is_active() {
            if let Some(ref llc_cfg) = llc_opt {
                effective_profile.last_line_constraint =
                    crate::knuth_plass::LastLineConstraint::from(llc_cfg);
            } else if align_for_llc == tok_core::styles::TextAlignment::JustifiedAll {
                // Rebalance the paragraph so the forced-justified last line isn't left sparse or cramped.
                effective_profile.last_line_constraint = crate::knuth_plass::LastLineConstraint {
                    min_width_pt: 0.0,
                    min_width_ratio: 0.65,
                    min_words: 2,
                    balance_slack: true,
                    max_width_ratio: 0.98,
                };
            }
        }
        let _center_last_line = paragraph
            .style_patches
            .iter()
            .filter_map(|p| p.center_last_line)
            .next_back()
            .or_else(|| base_style.map(|s| s.center_last_line))
            .unwrap_or(false);
        let _hang_first_word_lines = paragraph
            .style_patches
            .iter()
            .filter_map(|p| p.hang_first_word_lines)
            .next_back()
            .or_else(|| base_style.map(|s| s.hang_first_word_lines))
            .unwrap_or(0);
        let _first_line_indent_pt = paragraph
            .style_patches
            .iter()
            .filter_map(|p| p.first_line_indent_pt)
            .next_back()
            .or_else(|| base_style.map(|s| s.first_line_indent_pt))
            .unwrap_or(0.0);
        let _indent_start_pt = paragraph
            .style_patches
            .iter()
            .filter_map(|p| p.indent_start_pt)
            .next_back()
            .or_else(|| base_style.map(|s| s.indent_start_pt))
            .unwrap_or(0.0);
        let _indent_end_pt = paragraph
            .style_patches
            .iter()
            .filter_map(|p| p.indent_end_pt)
            .next_back()
            .or_else(|| base_style.map(|s| s.indent_end_pt))
            .unwrap_or(0.0);

        let line_height = if line_height_pt.is_finite() && line_height_pt > 0.0 {
            line_height_pt
        } else {
            (if font_size_pt.is_finite() && font_size_pt > 0.0 {
                font_size_pt
            } else {
                DEFAULT_FONT_SIZE_PT
            }) * 1.3
        };

        let bidi = BidiInfo::new(&paragraph.text, None);
        let is_rtl = bidi.paragraphs.first().is_some_and(|p| p.level.is_rtl());

        let is_heading_para = paragraph.heading_level.is_some()
            || paragraph.style_id.to_ascii_lowercase().contains("heading")
            || base_style.is_some_and(|s| s.id.to_ascii_lowercase().contains("heading"));

        if !is_heading_para {
            if let Some(ref dc) = dc_opt {
                if dc.enabled {
                    let col_w = effective_profile.width_for_line(0);
                    let mut dc_resolved = dc.clone();
                    if dc_resolved.font_family.is_none() {
                        dc_resolved.font_family = Some(font_family.to_string());
                    }
                    if let Some(drop_layout) = crate::drop_cap::HebrewDropCapShaper::shape_drop_cap(
                        &paragraph.text,
                        &dc_resolved,
                        &self.font_manager,
                        col_w,
                        line_height,
                        is_rtl,
                    ) {
                        let notched_profile = effective_profile.with_drop_cap_exclusion(
                            line_height,
                            &drop_layout.exclusion,
                            is_rtl,
                        );
                        let rem_byte_offset = drop_layout.remaining_byte_offset;
                        let drop_chars = paragraph
                            .text
                            .get(..rem_byte_offset)
                            .unwrap_or(&paragraph.text)
                            .chars()
                            .count();
                        let mut rem_node = paragraph.clone();
                        rem_node.text = drop_layout.remaining_text;
                        let rem_len = rem_node.text.chars().count();
                        rem_node.spans = paragraph
                            .spans
                            .iter()
                            .filter_map(|s| {
                                if s.end <= drop_chars {
                                    return None;
                                }
                                let start = s.start.saturating_sub(drop_chars).min(rem_len);
                                let end = s.end.saturating_sub(drop_chars).min(rem_len);
                                (start < end).then(|| tok_core::spans::TextSpan {
                                    start,
                                    end,
                                    format: s.format.clone(),
                                })
                            })
                            .collect();
                        rem_node.inline_notes = paragraph
                            .inline_notes
                            .iter()
                            .filter_map(|n| {
                                if n.char_offset < drop_chars {
                                    return None;
                                }
                                let mut shifted = n.clone();
                                shifted.char_offset =
                                    shifted.char_offset.saturating_sub(drop_chars).min(rem_len);
                                Some(shifted)
                            })
                            .collect();
                        rem_node.style_patches.retain(|p| p.drop_cap.is_none());
                        let mut base_style_no_dc = base_style.cloned();
                        if let Some(ref mut s) = base_style_no_dc {
                            s.drop_cap = None;
                        }

                        let session = self.font_manager.session(font_family);
                        let body_lines = Self::typeset_with_session_shaped_full(
                            &session,
                            &rem_node,
                            base_style_no_dc.as_ref(),
                            &notched_profile,
                            font_size_pt,
                            line_height_pt,
                            Some(&self.config.masoretic_typography),
                            Some(&self.config.justification),
                        );

                        let rem_byte_offset = drop_layout.remaining_byte_offset as u32;
                        let drop_color = paragraph
                            .style_patches
                            .iter()
                            .filter_map(|p| p.color.as_ref())
                            .next_back()
                            .cloned()
                            .or_else(|| base_style.map(|s| s.color.clone()))
                            .unwrap_or_default();
                        let drop_font_family = drop_layout.font_family.clone();
                        let drop_run = VisualLineRun {
                            text: drop_layout.text.clone(),
                            font_family: drop_font_family.clone(),
                            font_size_pt: drop_layout.font_size_pt,
                            font_weight: dc_resolved
                                .font_weight
                                .max(tok_core::styles::FONT_WEIGHT_BOLD),
                            italic: false,
                            underline: false,
                            color_css: drop_color.to_css_rgb(),
                            color: drop_color.clone(),
                        };
                        let mut all_lines = Vec::with_capacity(body_lines.len() + 1);
                        all_lines.push(LineBox {
                            line_index: 0,
                            paragraph_id: Some(paragraph.id),
                            baseline_y: drop_layout.baseline_y,
                            height: drop_layout.window_rect.height,
                            width: drop_layout.window_rect.width,
                            glyphs: drop_layout.glyphs,
                            text: drop_layout.text,
                            is_rtl,
                            fonts: vec![drop_font_family],
                            is_drop_cap: true,
                            x_offset: drop_layout.window_rect.x,
                            colors: vec![drop_color],
                            visual_runs: vec![drop_run],
                            alignment: if is_rtl {
                                tok_core::styles::TextAlignment::Right
                            } else {
                                tok_core::styles::TextAlignment::Left
                            },
                            adjustment_ratio: None,
                            table_row: None,
                            inline_image: None,
                        });

                        for (i, mut bl) in body_lines.into_iter().enumerate() {
                            bl.line_index = i + 1;
                            bl.paragraph_id = Some(paragraph.id);
                            for g in &mut bl.glyphs {
                                g.cluster += rem_byte_offset;
                            }
                            all_lines.push(bl);
                        }

                        Self::append_attachment_lines(
                            paragraph,
                            effective_profile.width_for_line(0),
                            is_rtl,
                            &mut all_lines,
                        );
                        return all_lines;
                    }
                }
            }
        }

        let session = self.font_manager.session(font_family);
        Self::typeset_with_session_shaped_full(
            &session,
            paragraph,
            base_style,
            &effective_profile,
            font_size_pt,
            line_height_pt,
            Some(&self.config.masoretic_typography),
            Some(&self.config.justification),
        )
    }

    /// Reserves synthetic empty lines for `ParagraphNode::image` and `ParagraphNode::ornament`
    /// so every paginator accounts for their vertical height before placing overlays.
    /// Shapes a native [`tok_core::TableBlock`] attached to `paragraph` into row-level [`LineBox`]es.
    /// Each row becomes one `LineBox` carrying a [`crate::geometry::PlacedTableRowBox`] so it
    /// paginates seamlessly in both body text and footnote bands.
    #[allow(clippy::too_many_arguments)]
    fn append_table_lines(
        session: &ShapingSession<'_>,
        paragraph: &ParagraphNode,
        base_style: Option<&tok_core::styles::ParagraphStyle>,
        max_width_pt: f32,
        font_size_pt: f32,
        line_height_pt: f32,
        masoretic_config: Option<&crate::masoretic::MasoreticTypographyConfig>,
        lines: &mut Vec<LineBox>,
    ) {
        let Some(ref table) = paragraph.table else {
            return;
        };
        if table.rows.is_empty() || max_width_pt <= 0.0 {
            return;
        }
        let num_cols = table
            .rows
            .iter()
            .map(|r| r.cells.len())
            .max()
            .unwrap_or(0)
            .max(1);
        let col_widths: Vec<f32> = if table.col_widths.len() == num_cols {
            let sum: f32 = table.col_widths.iter().sum();
            if sum > 0.0 {
                table
                    .col_widths
                    .iter()
                    .map(|w| (w / sum) * max_width_pt)
                    .collect()
            } else {
                vec![max_width_pt / num_cols as f32; num_cols]
            }
        } else {
            vec![max_width_pt / num_cols as f32; num_cols]
        };

        let is_rtl = base_style
            .and_then(|s| s.direction)
            .map(|d| d != tok_core::styles::Progression::Ltr)
            .unwrap_or(true);

        let mut col_xs = Vec::with_capacity(num_cols + 1);
        let mut x_acc = 0.0_f32;
        col_xs.push(0.0);
        if is_rtl {
            for w in col_widths.iter().rev() {
                x_acc += *w;
                col_xs.push(x_acc);
            }
        } else {
            for w in &col_widths {
                x_acc += *w;
                col_xs.push(x_acc);
            }
        }

        let pad_x = 4.0_f32;
        let pad_y = 2.5_f32;

        type BuiltTableRow = (f32, Vec<(usize, crate::geometry::PlacedTableCellBox)>, bool);
        let mut built_rows: Vec<BuiltTableRow> = Vec::with_capacity(table.rows.len());

        for (r_idx, row) in table.rows.iter().enumerate() {
            let mut cell_boxes: Vec<(usize, f32, f32, Vec<LineBox>)> = Vec::with_capacity(num_cols);
            let mut max_cell_h = line_height_pt.max(font_size_pt * 1.2);

            for (c_idx, cell) in row.cells.iter().enumerate() {
                if c_idx >= num_cols {
                    break;
                }
                let covered_by_merge = table.merges.iter().any(|m| {
                    r_idx >= m.row
                        && r_idx < m.row + m.row_span.max(1)
                        && c_idx >= m.col
                        && c_idx < m.col + m.col_span.max(1)
                        && !(r_idx == m.row && c_idx == m.col)
                });
                if covered_by_merge {
                    continue;
                }
                let merge_opt = table
                    .merges
                    .iter()
                    .find(|m| m.row == r_idx && m.col == c_idx);
                let col_span = merge_opt
                    .map(|m| m.col_span.max(1))
                    .unwrap_or(1)
                    .min(num_cols - c_idx);
                let row_span = merge_opt.map(|m| m.row_span.max(1)).unwrap_or(1);
                let cell_w: f32 = col_widths[c_idx..c_idx + col_span].iter().sum();
                let visual_col = if is_rtl {
                    num_cols - (c_idx + col_span)
                } else {
                    c_idx
                };
                let cell_x = col_xs[visual_col];
                let inner_w = (cell_w - 2.0 * pad_x).max(8.0);

                let mut cell_para = ParagraphNode::new(
                    tok_core::id::FractionalIndex::new(format!("r{r_idx}c{c_idx}")),
                    paragraph.style_id.clone(),
                    &cell.text,
                );
                cell_para.spans = cell.spans.clone();
                if row.is_header {
                    cell_para.style_patches.push(tok_core::styles::StylePatch {
                        font_weight: Some(tok_core::styles::FONT_WEIGHT_BOLD),
                        ..Default::default()
                    });
                }
                if let Some(al) = cell
                    .alignment
                    .or_else(|| table.col_alignments.get(c_idx).copied())
                {
                    cell_para.style_patches.push(tok_core::styles::StylePatch {
                        alignment: Some(al),
                        ..Default::default()
                    });
                }

                let mut cell_lines = Self::typeset_with_session_shaped_full(
                    session,
                    &cell_para,
                    base_style,
                    &MeasureProfile::uniform(inner_w),
                    font_size_pt,
                    line_height_pt,
                    masoretic_config,
                    None,
                );
                let mut cy = pad_y;
                for cl in &mut cell_lines {
                    cl.baseline_y = cy + cl.height;
                    cl.x_offset += pad_x;
                    for g in &mut cl.glyphs {
                        g.x += pad_x;
                    }
                    cy += cl.height;
                }
                let content_h = (cy + pad_y).max(line_height_pt + 2.0 * pad_y);
                if row_span == 1 && content_h > max_cell_h {
                    max_cell_h = content_h;
                }
                cell_boxes.push((row_span, cell_x, cell_w, cell_lines));
            }

            let placed_cells = cell_boxes
                .into_iter()
                .map(|(rspan, cx, cw, clines)| {
                    (
                        rspan,
                        crate::geometry::PlacedTableCellBox {
                            rect: PhysicalRect::new(cx, 0.0, cw, max_cell_h),
                            lines: clines,
                            is_header: row.is_header,
                        },
                    )
                })
                .collect();

            built_rows.push((max_cell_h, placed_cells, row.is_header));
        }

        // Pass 2: stretch row_span > 1 cell rects across all spanned rows and emit LineBoxes.
        let row_heights: Vec<f32> = built_rows.iter().map(|(h, _, _)| *h).collect();
        for (r_idx, (row_h, cells_with_span, is_header)) in built_rows.into_iter().enumerate() {
            let has_multi_row_span = cells_with_span.iter().any(|(rs, _)| *rs > 1);
            let placed_cells: Vec<crate::geometry::PlacedTableCellBox> = cells_with_span
                .into_iter()
                .map(|(rspan, mut cell)| {
                    if rspan > 1 {
                        let end_r = (r_idx + rspan).min(row_heights.len());
                        let spanned_h: f32 = row_heights[r_idx..end_r].iter().sum();
                        cell.rect.height = cell.rect.height.max(spanned_h);
                    }
                    cell
                })
                .collect();

            let max_sub_lines = placed_cells
                .iter()
                .map(|c| c.lines.len())
                .max()
                .unwrap_or(0);
            if table.allow_row_split && !has_multi_row_span && max_sub_lines > 1 {
                for slice_idx in 0..max_sub_lines {
                    let mut slice_h = line_height_pt;
                    for cell in &placed_cells {
                        if let Some(cl) = cell.lines.get(slice_idx) {
                            slice_h = slice_h.max(cl.height);
                        }
                    }
                    let slice_cells: Vec<crate::geometry::PlacedTableCellBox> = placed_cells
                        .iter()
                        .map(|cell| {
                            let mut sub_lines = Vec::new();
                            if let Some(cl) = cell.lines.get(slice_idx) {
                                let mut cl_adj = cl.clone();
                                cl_adj.baseline_y = cl_adj.height;
                                sub_lines.push(cl_adj);
                            }
                            crate::geometry::PlacedTableCellBox {
                                rect: PhysicalRect::new(cell.rect.x, 0.0, cell.rect.width, slice_h),
                                lines: sub_lines,
                                is_header,
                            }
                        })
                        .collect();
                    let row_box = crate::geometry::PlacedTableRowBox {
                        rect: PhysicalRect::new(0.0, 0.0, max_width_pt, slice_h),
                        cells: slice_cells,
                        rules: table.rules,
                        col_xs: col_xs.clone(),
                        is_header,
                        draw_top_rule: r_idx == 0 && slice_idx == 0,
                        repeat_header: table.repeat_header,
                    };
                    let prev_base = lines.last().map(|l| l.baseline_y).unwrap_or(0.0);
                    lines.push(LineBox {
                        line_index: lines.len(),
                        paragraph_id: Some(paragraph.id),
                        baseline_y: prev_base + slice_h,
                        height: slice_h,
                        width: max_width_pt,
                        is_rtl,
                        table_row: Some(row_box),
                        ..Default::default()
                    });
                }
            } else {
                let row_box = crate::geometry::PlacedTableRowBox {
                    rect: PhysicalRect::new(0.0, 0.0, max_width_pt, row_h),
                    cells: placed_cells,
                    rules: table.rules,
                    col_xs: col_xs.clone(),
                    is_header,
                    draw_top_rule: r_idx == 0,
                    repeat_header: table.repeat_header,
                };
                let prev_base = lines.last().map(|l| l.baseline_y).unwrap_or(0.0);
                lines.push(LineBox {
                    line_index: lines.len(),
                    paragraph_id: Some(paragraph.id),
                    baseline_y: prev_base + row_h,
                    height: row_h,
                    width: max_width_pt,
                    is_rtl,
                    table_row: Some(row_box),
                    ..Default::default()
                });
            }
        }
    }

    fn append_attachment_lines(
        paragraph: &ParagraphNode,
        max_width_pt: f32,
        is_rtl: bool,
        lines: &mut Vec<LineBox>,
    ) {
        let mut modified = false;
        if let Some(ref orn) = paragraph.ornament {
            if orn.placement == tok_core::model::OrnamentPlacement::BeforeParagraph {
                let h = orn.height_pt.max(1.0);
                lines.insert(
                    0,
                    LineBox {
                        line_index: 0,
                        paragraph_id: Some(paragraph.id),
                        baseline_y: h,
                        height: h,
                        width: orn.width_pt.min(max_width_pt).max(1.0),
                        is_rtl,
                        ..Default::default()
                    },
                );
                modified = true;
            }
        }
        if let Some(ref img) = paragraph.image {
            let h = img.height_pt.max(1.0);
            let w = img.width_pt.min(max_width_pt).max(1.0);
            let dpi_x = if w > 0.0 && img.intrinsic_width_px > 0 {
                (img.intrinsic_width_px as f32) * 72.0 / w
            } else {
                300.0
            };
            let dpi_y = if h > 0.0 && img.intrinsic_height_px > 0 {
                (img.intrinsic_height_px as f32) * 72.0 / h
            } else {
                300.0
            };
            let x_off = match img.alignment {
                tok_core::styles::TextAlignment::Center => (max_width_pt - w).max(0.0) * 0.5,
                tok_core::styles::TextAlignment::Right => (max_width_pt - w).max(0.0),
                tok_core::styles::TextAlignment::Left => 0.0,
                tok_core::styles::TextAlignment::Justified
                | tok_core::styles::TextAlignment::JustifiedAll
                | tok_core::styles::TextAlignment::InvertedGoblet => {
                    if is_rtl {
                        (max_width_pt - w).max(0.0)
                    } else {
                        0.0
                    }
                }
            };
            lines.push(LineBox {
                line_index: lines.len(),
                paragraph_id: Some(paragraph.id),
                baseline_y: h,
                height: h,
                width: w,
                x_offset: x_off,
                is_rtl,
                inline_image: Some(crate::geometry::PlacedImageBox {
                    asset_path: img.asset_path.clone(),
                    rect: PhysicalRect::new(0.0, 0.0, w, h),
                    intrinsic_width_px: img.intrinsic_width_px,
                    intrinsic_height_px: img.intrinsic_height_px,
                    effective_dpi_x: dpi_x,
                    effective_dpi_y: dpi_y,
                    paragraph_id: Some(paragraph.id),
                    wrap_mode: img.wrap_mode,
                    standoff_pt: img.standoff_pt,
                    rotation_deg: img.rotation_deg,
                    crop: img.crop,
                    border: img.border.clone(),
                    opacity: img.opacity.clamp(0.0, 1.0),
                }),
                ..Default::default()
            });
            modified = true;
        }
        if let Some(ref orn) = paragraph.ornament {
            if orn.placement != tok_core::model::OrnamentPlacement::BeforeParagraph {
                let h = orn.height_pt.max(1.0);
                lines.push(LineBox {
                    line_index: lines.len(),
                    paragraph_id: Some(paragraph.id),
                    baseline_y: h,
                    height: h,
                    width: orn.width_pt.min(max_width_pt).max(1.0),
                    is_rtl,
                    ..Default::default()
                });
                modified = true;
            }
        }
        if modified {
            for (idx, line) in lines.iter_mut().enumerate() {
                line.line_index = idx;
            }
        }
    }

    pub(super) fn typeset_with_session(
        session: &ShapingSession<'_>,
        paragraph: &ParagraphNode,
        column_width_pt: f32,
        font_size_pt: f32,
        line_height_pt: f32,
    ) -> Vec<LineBox> {
        if !column_width_pt.is_finite() || column_width_pt <= 0.0 {
            return Vec::new();
        }
        let profile = MeasureProfile::uniform(column_width_pt);
        Self::typeset_with_session_shaped(
            session,
            paragraph,
            &profile,
            font_size_pt,
            line_height_pt,
        )
    }

    fn typeset_with_session_shaped(
        session: &ShapingSession<'_>,
        paragraph: &ParagraphNode,
        profile: &MeasureProfile,
        font_size_pt: f32,
        line_height_pt: f32,
    ) -> Vec<LineBox> {
        Self::typeset_with_session_shaped_opts(
            session,
            paragraph,
            None,
            profile,
            font_size_pt,
            line_height_pt,
        )
    }

    pub(super) fn typeset_with_session_shaped_opts(
        session: &ShapingSession<'_>,
        paragraph: &ParagraphNode,
        base_style: Option<&tok_core::styles::ParagraphStyle>,
        profile: &MeasureProfile,
        font_size_pt: f32,
        line_height_pt: f32,
    ) -> Vec<LineBox> {
        Self::typeset_with_session_shaped_full(
            session,
            paragraph,
            base_style,
            profile,
            font_size_pt,
            line_height_pt,
            None,
            None,
        )
    }

    /// An opening word set at text size with a window under it ("hang first word") is bold,
    /// as the enlarged opening word is. Returns the paragraph with that weight added, or
    /// `None` when there is no window or the word already has a weight of its own.
    fn with_bold_opening_word(
        paragraph: &ParagraphNode,
        base_style: Option<&tok_core::styles::ParagraphStyle>,
    ) -> Option<ParagraphNode> {
        let hang = paragraph
            .style_patches
            .iter()
            .filter_map(|p| p.hang_first_word_lines)
            .next_back()
            .or_else(|| base_style.map(|s| s.hang_first_word_lines))
            .unwrap_or(0);
        if hang < 2 {
            return None;
        }
        let chars: Vec<char> = paragraph.text.chars().collect();
        let start = chars.iter().position(|c| !c.is_whitespace())?;
        let end = chars[start..]
            .iter()
            .position(|c| c.is_whitespace() || *c == LINE_BREAK)
            .map_or(chars.len(), |n| start + n);
        if start >= end {
            return None;
        }
        let overlapping: Vec<usize> = paragraph
            .spans
            .iter()
            .enumerate()
            .filter(|(_, sp)| sp.start < end && sp.end > start)
            .map(|(i, _)| i)
            .collect();
        if overlapping
            .iter()
            .any(|&i| paragraph.spans[i].format.font_weight.is_some())
        {
            return None;
        }
        // The first span covering a character wins: the word's own spans go in front with
        // bold added (their other formatting kept), and a plain bold span at the end covers
        // the rest of the word.
        let mut p = paragraph.clone();
        let mut front = Vec::with_capacity(overlapping.len());
        for i in overlapping {
            let sp = &paragraph.spans[i];
            let mut format = sp.format.clone();
            format.font_weight = Some(tok_core::styles::FONT_WEIGHT_BOLD);
            front.push(tok_core::spans::TextSpan::new(
                sp.start.max(start),
                sp.end.min(end),
                format,
            ));
        }
        p.spans.splice(0..0, front);
        p.spans.push(tok_core::spans::TextSpan::new(
            start,
            end,
            tok_core::styles::CharacterFormat {
                font_weight: Some(tok_core::styles::FONT_WEIGHT_BOLD),
                ..Default::default()
            },
        ));
        Some(p)
    }

    #[allow(clippy::too_many_arguments)]
    pub(super) fn typeset_with_session_shaped_full(
        session: &ShapingSession<'_>,
        paragraph: &ParagraphNode,
        base_style: Option<&tok_core::styles::ParagraphStyle>,
        profile: &MeasureProfile,
        font_size_pt: f32,
        line_height_pt: f32,
        masoretic_config: Option<&crate::masoretic::MasoreticTypographyConfig>,
        justification_params: Option<&HebrewJustificationParams>,
    ) -> Vec<LineBox> {
        let bold_opening;
        let paragraph = match Self::with_bold_opening_word(paragraph, base_style) {
            Some(p) => {
                bold_opening = p;
                &bold_opening
            }
            None => paragraph,
        };
        let text = paragraph.text.as_str();
        if !profile.is_valid() {
            return Vec::new();
        }
        if text.trim().is_empty() {
            if paragraph.image.is_none()
                && paragraph.ornament.is_none()
                && paragraph.table.is_none()
            {
                return Vec::new();
            }
            let mut out = Vec::new();
            Self::append_attachment_lines(paragraph, profile.width_for_line(0), true, &mut out);
            Self::append_table_lines(
                session,
                paragraph,
                base_style,
                profile.width_for_line(0),
                font_size_pt,
                line_height_pt,
                masoretic_config,
                &mut out,
            );
            return out;
        }
        let default_masoretic_cfg = crate::masoretic::MasoreticTypographyConfig::default();
        let masoretic_cfg = masoretic_config.unwrap_or(&default_masoretic_cfg);
        let font_size = if font_size_pt.is_finite() && font_size_pt > 0.0 {
            font_size_pt
        } else {
            DEFAULT_FONT_SIZE_PT
        };
        let manual_leading = paragraph
            .overrides
            .as_ref()
            .map(|o| o.manual_leading_offset_pt)
            .unwrap_or(0.0);
        let line_height = (if line_height_pt.is_finite() && line_height_pt > 0.0 {
            line_height_pt
        } else {
            font_size * 1.3
        } + manual_leading)
            .max(font_size * 0.8);

        let om_opt = paragraph
            .style_patches
            .iter()
            .filter_map(|p| p.optical_margin.as_ref())
            .next_back()
            .cloned()
            .or_else(|| base_style.and_then(|s| s.optical_margin.clone()));

        let align = paragraph
            .style_patches
            .iter()
            .filter_map(|p| p.alignment)
            .next_back()
            .or_else(|| base_style.map(|s| s.alignment))
            .unwrap_or(tok_core::styles::TextAlignment::Justified);

        // The paragraph style's Ahalterm setting: `Off` (default) keeps letters at their natural width.
        let ahalterm_mode = paragraph
            .style_patches
            .iter()
            .filter_map(|p| p.ahalterm_stretch)
            .next_back()
            .or_else(|| base_style.map(|s| s.ahalterm_stretch))
            .unwrap_or(tok_core::styles::AhaltermStretchMode::Off);
        let allow_ahalterm_stretch = ahalterm_mode != tok_core::styles::AhaltermStretchMode::Off;

        let llc_opt = paragraph
            .style_patches
            .iter()
            .filter_map(|p| p.last_line_constraint.as_ref())
            .next_back()
            .cloned()
            .or_else(|| base_style.and_then(|s| s.last_line_constraint.clone()));

        let hyphen_policy = paragraph
            .style_patches
            .iter()
            .filter_map(|p| p.hyphenation_policy)
            .next_back()
            .or_else(|| base_style.and_then(|s| s.hyphenation_policy))
            .unwrap_or(tok_core::styles::HyphenationPolicy::Off);

        let mut effective_profile = profile.clone();
        let align_for_llc = paragraph
            .style_patches
            .iter()
            .filter_map(|p| p.alignment)
            .next_back()
            .or_else(|| base_style.map(|s| s.alignment))
            .unwrap_or(tok_core::styles::TextAlignment::Justified);
        if !effective_profile.last_line_constraint.is_active() {
            if let Some(ref llc_cfg) = llc_opt {
                effective_profile.last_line_constraint =
                    crate::knuth_plass::LastLineConstraint::from(llc_cfg);
            } else if align_for_llc == tok_core::styles::TextAlignment::JustifiedAll {
                // Rebalance the paragraph so the forced-justified last line isn't left sparse or cramped.
                effective_profile.last_line_constraint = crate::knuth_plass::LastLineConstraint {
                    min_width_pt: 0.0,
                    min_width_ratio: 0.65,
                    min_words: 2,
                    balance_slack: true,
                    max_width_ratio: 0.98,
                };
            }
        }
        let center_last_line = paragraph
            .style_patches
            .iter()
            .filter_map(|p| p.center_last_line)
            .next_back()
            .or_else(|| base_style.map(|s| s.center_last_line))
            .unwrap_or(false);
        let hang_first_word_lines = paragraph
            .style_patches
            .iter()
            .filter_map(|p| p.hang_first_word_lines)
            .next_back()
            .or_else(|| base_style.map(|s| s.hang_first_word_lines))
            .unwrap_or(0);
        let first_line_indent_pt = paragraph
            .style_patches
            .iter()
            .filter_map(|p| p.first_line_indent_pt)
            .next_back()
            .or_else(|| base_style.map(|s| s.first_line_indent_pt))
            .unwrap_or(0.0);
        let indent_start_pt = paragraph
            .style_patches
            .iter()
            .filter_map(|p| p.indent_start_pt)
            .next_back()
            .or_else(|| base_style.map(|s| s.indent_start_pt))
            .unwrap_or(0.0);
        let indent_end_pt = paragraph
            .style_patches
            .iter()
            .filter_map(|p| p.indent_end_pt)
            .next_back()
            .or_else(|| base_style.map(|s| s.indent_end_pt))
            .unwrap_or(0.0);

        // 1. Resolve bidi levels once for the whole paragraph.
        let bidi = BidiInfo::new(text, None);
        let is_rtl = bidi.paragraphs.first().is_some_and(|p| p.level.is_rtl());
        let level_at = |byte: usize| -> u8 {
            bidi.levels
                .get(byte)
                .map(|l| l.number())
                .unwrap_or(u8::from(is_rtl))
        };

        let base_color = paragraph
            .style_patches
            .iter()
            .filter_map(|p| p.color.as_ref())
            .next_back()
            .cloned()
            .or_else(|| base_style.map(|s| s.color.clone()))
            .unwrap_or_default();
        let base_weight = paragraph
            .style_patches
            .iter()
            .filter_map(|p| p.font_weight)
            .next_back()
            .or_else(|| base_style.map(|s| s.font_weight))
            .unwrap_or(tok_core::styles::FONT_WEIGHT_REGULAR);
        let mut colors: Vec<tok_core::styles::Color> = vec![base_color.clone()];

        // 2. Build the Knuth-Plass stream: words split into same-level & same-span runs,
        //    each shaped in its own direction and character format, separated by glue.
        let mut fonts: Vec<String> = Vec::new();
        let space_font = font_slot(&mut fonts, session.family_of(session.space_choice()));
        let space_gid = session.space_glyph_id().unwrap_or(3);
        let tracking_em = paragraph
            .style_patches
            .iter()
            .filter_map(|p| p.tracking_em)
            .next_back()
            .unwrap_or(0.0);
        let base_space = (font_size * (SPACE_EM + tracking_em)).max(font_size * 0.08);

        // Map byte offsets to active span index in O(chars + spans)
        let span_at_byte: Vec<Option<usize>> = if paragraph.spans.is_empty() {
            Vec::new()
        } else {
            let mut char_bytes: Vec<usize> = text.char_indices().map(|(b, _)| b).collect();
            char_bytes.push(text.len());
            let total_chars = char_bytes.len().saturating_sub(1);
            let mut map = vec![None; text.len() + 1];
            for (span_idx, s) in paragraph.spans.iter().enumerate() {
                let c_start = s.start.min(total_chars);
                let c_end = s.end.min(total_chars);
                if c_start < c_end {
                    let b_start = char_bytes[c_start];
                    let b_end = char_bytes[c_end];
                    for slot in &mut map[b_start..b_end] {
                        if slot.is_none() {
                            *slot = Some(span_idx);
                        }
                    }
                }
            }
            map
        };
        let span_idx_at =
            |byte: usize| -> Option<usize> { span_at_byte.get(byte).copied().flatten() };

        let est_items = (text.len() / 5).max(8) * 2;
        let mut items: Vec<LayoutItem> = Vec::with_capacity(est_items);
        let mut meta: Vec<ItemMeta> = Vec::with_capacity(est_items);
        let mut word_start: Option<usize> = None;
        let mut gap_offset: Option<usize> = None;
        let paragraph_family = session.family_of(FontChoice::Primary).map(str::to_string);
        let mut span_sessions: HashMap<String, ShapingSession<'_>> = HashMap::new();

        let mut push_word = |start: usize, end: usize, gap: Option<usize>, break_before: bool| {
            if break_before {
                items.push(LayoutItem::Penalty {
                    width: 0.0,
                    penalty: KnuthPlassBreaker::FORCED_BREAK_PENALTY,
                    flagged: false,
                });
                meta.push(ItemMeta {
                    level: u8::from(is_rtl),
                    font: space_font,
                    offset: start as u32,
                    font_size,
                    color_index: 0,
                    underline: false,
                    italic: false,
                    font_weight: base_weight,
                });
            }
            if let Some(gap) = gap {
                let gap_span = span_idx_at(gap).and_then(|idx| paragraph.spans.get(idx));
                let gap_color = gap_span
                    .and_then(|sp| sp.format.color.as_ref())
                    .unwrap_or(&base_color);
                let gap_color_index = color_slot(&mut colors, gap_color);
                let gap_underline = gap_span.and_then(|sp| sp.format.underline).unwrap_or(false);
                let gap_italic = gap_span.and_then(|sp| sp.format.italic).unwrap_or(false);
                let gap_weight = gap_span
                    .and_then(|sp| sp.format.font_weight)
                    .unwrap_or(base_weight);
                items.push(LayoutItem::Glue {
                    width: base_space,
                    stretch: base_space * SPACE_STRETCH,
                    shrink: base_space * SPACE_SHRINK,
                });
                meta.push(ItemMeta {
                    level: level_at(gap),
                    font: space_font,
                    offset: gap as u32,
                    font_size,
                    color_index: gap_color_index,
                    underline: gap_underline,
                    italic: gap_italic,
                    font_weight: gap_weight,
                });
            }
            let mut run_start = start;
            let word = &text[start..end];
            let boundaries = word
                .char_indices()
                .map(|(i, _)| start + i)
                .skip(1)
                .filter(|&b| level_at(b) != level_at(b - 1) || span_idx_at(b) != span_idx_at(b - 1))
                .chain(std::iter::once(end));
            for run_end in boundaries {
                let level = level_at(run_start);
                let span_opt = span_idx_at(run_start).and_then(|idx| paragraph.spans.get(idx));
                let mut run_font_size = font_size;
                let mut baseline_shift = 0.0_f32;
                let run_color = span_opt
                    .and_then(|sp| sp.format.color.as_ref())
                    .unwrap_or(&base_color);
                let run_color_index = color_slot(&mut colors, run_color);
                let run_underline = span_opt.and_then(|sp| sp.format.underline).unwrap_or(false);
                let run_italic = span_opt.and_then(|sp| sp.format.italic).unwrap_or(false);
                let run_weight = span_opt
                    .and_then(|sp| sp.format.font_weight)
                    .unwrap_or(base_weight);
                if let Some(sp) = span_opt {
                    if let Some(sz) = sp.format.font_size_pt {
                        if sz.is_finite() && sz > 0.0 {
                            run_font_size = sz;
                        }
                    }
                    if let Some(scale) = sp.format.font_scale {
                        if scale.is_finite() && scale > 0.0 {
                            run_font_size *= scale;
                        }
                    }
                    if let Some(mv) = sp.format.masoretic_variant {
                        if sp.format.font_scale.is_none() {
                            run_font_size *= mv.font_size_scale();
                        }
                        if let Some(bs) = sp.format.baseline_shift_pt {
                            if bs.is_finite() {
                                baseline_shift += bs;
                            }
                        } else {
                            baseline_shift += mv.baseline_shift_em() * font_size;
                        }
                    } else if let Some(bs) = sp.format.baseline_shift_pt {
                        if bs.is_finite() {
                            baseline_shift += bs;
                        }
                    }
                }
                let run_text = &text[run_start..run_end];
                let mut extra_features = masoretic_cfg.resolve_features_for_text(run_text);
                if let Some(para_features) = base_style.and_then(|s| s.opentype_features.as_ref()) {
                    extra_features
                        .extend(crate::masoretic::convert_opentype_settings(para_features));
                }
                for patch in &paragraph.style_patches {
                    if let Some(patch_features) = &patch.opentype_features {
                        extra_features
                            .extend(crate::masoretic::convert_opentype_settings(patch_features));
                    }
                }
                if let Some(sp) = span_opt {
                    if let Some(mv) = sp.format.masoretic_variant {
                        if let Some(tag) = mv.recommended_opentype_tag() {
                            if let Ok(bytes) = tag.as_bytes().try_into() {
                                extra_features.push(rustybuzz::Feature::new(
                                    rustybuzz::ttf_parser::Tag::from_bytes(bytes),
                                    1,
                                    ..,
                                ));
                            }
                        }
                    }
                    if let Some(span_features) = &sp.format.opentype_features {
                        extra_features
                            .extend(crate::masoretic::convert_opentype_settings(span_features));
                    }
                }
                // A span asking for another family (or bold) is shaped with that font: the
                // glyph ids must belong to the font the run is tagged with, or the PDF draws
                // them with the wrong font and the text comes out as garbage.
                let (requested_family, matched_true_italic): (Option<String>, bool) = span_opt
                    .filter(|sp| {
                        sp.format.font_family.is_some()
                            || sp.format.font_weight.is_some()
                            || sp.format.italic == Some(true)
                    })
                    .and_then(|sp| {
                        let fam = sp
                            .format
                            .font_family
                            .as_deref()
                            .or(base_style.map(|s| s.font_family.as_str()))
                            .or(paragraph_family.as_deref())?;
                        Some(session.face_for_style(fam, run_weight, run_italic))
                    })
                    .map_or((None, false), |(face, is_true)| (Some(face), is_true));
                let synthetic_italic = run_italic && !matched_true_italic;
                let shaper: &ShapingSession<'_> = match requested_family {
                    Some(fam) if Some(&fam) != paragraph_family.as_ref() => span_sessions
                        .entry(fam)
                        .or_insert_with_key(|fam| session.sibling(fam)),
                    _ => session,
                };
                let hyph_pts = if hyphen_policy != tok_core::styles::HyphenationPolicy::Off
                    && !run_text.contains(LINE_BREAK)
                {
                    crate::hyphenation::find_hyphenation_points(run_text, hyphen_policy)
                } else {
                    Vec::new()
                };

                if hyph_pts.is_empty() {
                    let (mut run, choice) = shaper.shape_with_features(
                        run_text,
                        run_font_size,
                        level % 2 == 1,
                        &extra_features,
                    );
                    let tracking_pt = tracking_em * run_font_size;
                    if tracking_pt.abs() > 0.0001 {
                        let mut added_w = 0.0_f32;
                        for g in &mut run.glyphs {
                            if g.x_advance > 0.0 {
                                let delta = tracking_pt.max(-g.x_advance * 0.5);
                                g.x_advance += delta;
                                added_w += delta;
                            }
                        }
                        run.total_width_pt = (run.total_width_pt + added_w).max(0.0);
                    }
                    for g in &mut run.glyphs {
                        g.cluster += run_start as u32;
                        g.y_offset += baseline_shift;
                    }
                    let resolved_family_owned = shaper.family_of(choice).map(ToString::to_string);
                    items.push(LayoutItem::Box {
                        width: run.total_width_pt,
                        text: text[run_start..run_end].to_string(),
                        glyphs: run.glyphs,
                    });
                    meta.push(ItemMeta {
                        level,
                        font: font_slot(&mut fonts, resolved_family_owned.as_deref()),
                        offset: run_start as u32,
                        font_size: run_font_size,
                        color_index: run_color_index,
                        underline: run_underline,
                        italic: synthetic_italic,
                        font_weight: run_weight,
                    });
                } else {
                    let mut seg_start = 0usize;
                    let mut split_points: Vec<(
                        usize,
                        Option<crate::hyphenation::HyphenationPoint>,
                    )> = hyph_pts.iter().map(|&p| (p.byte_offset, Some(p))).collect();
                    split_points.push((run_text.len(), None));

                    for (seg_end, pt_opt) in split_points {
                        if seg_end <= seg_start {
                            continue;
                        }
                        let raw_seg = &run_text[seg_start..seg_end];
                        let clean_seg = raw_seg.trim_end_matches('\u{00AD}');
                        let (mut run, choice) = shaper.shape_with_features(
                            clean_seg,
                            run_font_size,
                            level % 2 == 1,
                            &extra_features,
                        );
                        let tracking_pt = tracking_em * run_font_size;
                        if tracking_pt.abs() > 0.0001 {
                            let mut added_w = 0.0_f32;
                            for g in &mut run.glyphs {
                                if g.x_advance > 0.0 {
                                    let delta = tracking_pt.max(-g.x_advance * 0.5);
                                    g.x_advance += delta;
                                    added_w += delta;
                                }
                            }
                            run.total_width_pt = (run.total_width_pt + added_w).max(0.0);
                        }
                        for g in &mut run.glyphs {
                            g.cluster += (run_start + seg_start) as u32;
                            g.y_offset += baseline_shift;
                        }
                        let resolved_family_owned =
                            shaper.family_of(choice).map(ToString::to_string);
                        let seg_meta = ItemMeta {
                            level,
                            font: font_slot(&mut fonts, resolved_family_owned.as_deref()),
                            offset: (run_start + seg_start) as u32,
                            font_size: run_font_size,
                            color_index: run_color_index,
                            underline: run_underline,
                            italic: synthetic_italic,
                            font_weight: run_weight,
                        };
                        items.push(LayoutItem::Box {
                            width: run.total_width_pt,
                            text: clean_seg.to_string(),
                            glyphs: run.glyphs,
                        });
                        meta.push(seg_meta);

                        if let Some(pt) = pt_opt {
                            let hyph_w = if pt.needs_hyphen_glyph {
                                shaper.shape("-", run_font_size, false).0.total_width_pt
                            } else {
                                0.0
                            };
                            items.push(LayoutItem::Penalty {
                                width: hyph_w,
                                penalty: pt.penalty,
                                flagged: true,
                            });
                            meta.push(seg_meta);
                        }
                        seg_start = seg_end;
                    }
                }
                run_start = run_end;
            }
        };

        let mut words: Vec<(usize, usize, Option<usize>)> = Vec::new();
        let mut soft_breaks: Vec<usize> = Vec::new();
        for (i, c) in text.char_indices() {
            if c == LINE_BREAK {
                if let Some(start) = word_start.take() {
                    words.push((start, i, gap_offset.take()));
                }
                gap_offset = None;
                let has_before = !words.is_empty();
                let has_after = !text[i + c.len_utf8()..].trim().is_empty();
                if has_before && has_after && soft_breaks.last().copied() != Some(words.len()) {
                    soft_breaks.push(words.len());
                }
            } else if is_break_space(c) {
                if let Some(start) = word_start.take() {
                    words.push((start, i, gap_offset.take()));
                    gap_offset = Some(i);
                }
            } else if word_start.is_none() {
                word_start = Some(i);
            }
        }
        if let Some(start) = word_start {
            words.push((start, text.len(), gap_offset));
        }
        for (n, &(start, end, gap)) in words.iter().enumerate() {
            let brk = soft_breaks.contains(&n);
            push_word(start, end, if brk { None } else { gap }, brk);
        }

        // Enforce LayoutLockOverrides::locked_line_breaks by injecting forced break penalties
        if let Some(ref ov) = paragraph.overrides {
            if !ov.locked_line_breaks.is_empty() {
                let mut locked_bytes: Vec<usize> = ov
                    .locked_line_breaks
                    .iter()
                    .filter_map(|&ch_off| text.char_indices().nth(ch_off).map(|(b, _)| b))
                    .collect();
                locked_bytes.sort_unstable();
                locked_bytes.dedup();
                for lb in locked_bytes.into_iter().rev() {
                    if let Some(insert_idx) = meta.iter().position(|m| m.offset as usize >= lb) {
                        if insert_idx > 0
                            && !matches!(items.get(insert_idx - 1), Some(LayoutItem::Penalty { penalty, .. }) if *penalty <= KnuthPlassBreaker::FORCED_BREAK_PENALTY)
                        {
                            items.insert(
                                insert_idx,
                                LayoutItem::Penalty {
                                    width: 0.0,
                                    penalty: KnuthPlassBreaker::FORCED_BREAK_PENALTY,
                                    flagged: false,
                                },
                            );
                            let m_clone = meta[insert_idx];
                            meta.insert(insert_idx, m_clone);
                        }
                    }
                }
            }
        }

        // Forced break at end of paragraph
        items.push(LayoutItem::Penalty {
            width: 0.0,
            penalty: KnuthPlassBreaker::FORCED_BREAK_PENALTY,
            flagged: false,
        });
        meta.push(ItemMeta {
            level: u8::from(is_rtl),
            font: space_font,
            offset: text.len() as u32,
            font_size,
            color_index: 0,
            underline: false,
            italic: false,
            font_weight: base_weight,
        });

        // Apply start/end indents and first-line indent to the measure profile.
        let list_indent_pt = paragraph
            .list
            .as_ref()
            .map(|l| (f32::from(l.level) + 1.0) * l.indent_pt.max(12.0))
            .unwrap_or(0.0);
        let effective_indent_start = indent_start_pt + list_indent_pt;
        if effective_indent_start.abs() > 0.001 || indent_end_pt.abs() > 0.001 {
            let x_shift = if is_rtl {
                indent_end_pt
            } else {
                effective_indent_start
            };
            let total_indent = effective_indent_start + indent_end_pt;
            for (w, off) in effective_profile
                .widths
                .iter_mut()
                .zip(effective_profile.offsets.iter_mut())
            {
                *w = (*w - total_indent).max(10.0);
                *off += x_shift;
            }
        }
        if first_line_indent_pt.abs() > 0.001 {
            if effective_profile.widths.len() < 2 && effective_profile.repeat_last {
                let last_w = *effective_profile.widths.last().unwrap_or(&300.0);
                let last_off = *effective_profile.offsets.last().unwrap_or(&0.0);
                effective_profile.widths.push(last_w);
                effective_profile.offsets.push(last_off);
            }
            if !effective_profile.widths.is_empty() {
                let fl = first_line_indent_pt.min((effective_profile.widths[0] - 20.0).max(0.0));
                effective_profile.widths[0] = (effective_profile.widths[0] - fl).max(10.0);
                if !is_rtl {
                    effective_profile.offsets[0] += fl;
                }
            }
        }

        // Lines set beside the opening word's window (1..n), when there is one.
        let mut window_lines = 0usize;
        // Apply hang_first_word_lines ("empty window" under the opening word) if >= 2.
        if hang_first_word_lines >= 2 {
            // Measure the first word (everything up to the first Glue) + one space.
            let mut first_word_w = 0.0_f32;
            let mut found_glue = false;
            for it in &items {
                match it {
                    LayoutItem::Box { width, .. } => first_word_w += *width,
                    LayoutItem::Glue { width, .. } => {
                        first_word_w += *width;
                        found_glue = true;
                        break;
                    }
                    LayoutItem::Penalty { .. } => {}
                }
            }
            if found_glue && first_word_w > 0.0 {
                let n_lines = hang_first_word_lines as usize;
                window_lines = n_lines;
                let base_len = effective_profile.widths.len().max(1);
                let last_w = *effective_profile.widths.last().unwrap_or(&300.0);
                let last_off = *effective_profile.offsets.last().unwrap_or(&0.0);
                while effective_profile.widths.len() <= n_lines {
                    effective_profile.widths.push(last_w);
                    effective_profile.offsets.push(last_off);
                }
                if base_len <= n_lines && effective_profile.repeat_last {
                    // Ensure line `n_lines` restores the un-indented measure.
                    effective_profile.widths[n_lines] = last_w;
                    effective_profile.offsets[n_lines] = last_off;
                }
                for line_i in 1..n_lines {
                    let w = effective_profile.widths[line_i];
                    let indent =
                        (first_word_w + first_line_indent_pt.max(0.0)).min((w - 20.0).max(0.0));
                    effective_profile.widths[line_i] = (w - indent).max(10.0);
                    if !is_rtl {
                        effective_profile.offsets[line_i] += indent;
                    }
                }
            }
        }

        // 3. Run Knuth-Plass global line breaker matching the profile
        if let Some(ref om_cfg) = om_opt {
            if om_cfg.enabled {
                effective_profile.optical_margin = Some((om_cfg.clone(), font_size, is_rtl));
            }
        }
        effective_profile.hz_glyph_scaling = Some((0.98, 1.02));
        let mut spans = KnuthPlassBreaker::break_paragraph_spans_with_profile(
            &items,
            &effective_profile,
            LINE_BREAK_TOLERANCE,
        );

        // Inverted goblet (גביע הפוך): progressively taper trailing lines down to a narrow
        // tip width (no hard 3-line ceiling) while keeping every tapered line centered.
        if align == tok_core::styles::TextAlignment::InvertedGoblet && spans.len() >= 2 {
            let min_tip_w = (font_size * 1.15).max(8.0);
            let mut n = spans.len();
            let mut best_spans = spans;
            for _ in 0..8 {
                let taper_count = n.saturating_sub(1);
                let taper_start = n.saturating_sub(taper_count);
                let mut goblet_profile = effective_profile.clone();
                goblet_profile.widths.clear();
                goblet_profile.offsets.clear();
                goblet_profile.repeat_last = true;
                let mut prev_w: Option<f32> = None;
                for i in 0..=n {
                    let base_w = effective_profile.width_for_line(i);
                    let base_off = effective_profile.offset_for_line(i);
                    let w = if i < taper_start {
                        base_w
                    } else {
                        let ref_w = prev_w.unwrap_or(base_w);
                        (ref_w * 0.9).max(min_tip_w).min(base_w)
                    };
                    prev_w = Some(w);
                    let off = base_off + (base_w - w) * 0.5;
                    goblet_profile.widths.push(w);
                    goblet_profile.offsets.push(off);
                }
                let tapered = KnuthPlassBreaker::break_paragraph_spans_with_profile(
                    &items,
                    &goblet_profile,
                    LINE_BREAK_TOLERANCE * 1.5,
                );
                if tapered.is_empty() {
                    break;
                }
                let next_n = tapered.len();
                best_spans = tapered;
                if next_n == n {
                    break;
                }
                n = next_n;
                if n < 2 {
                    break;
                }
            }
            spans = best_spans;
        }

        // Full justification (יישור מלא): when the final line would require excessive inter-word
        // stretching, rebalance the entire paragraph uniformly (+/-6%) so all lines share the adjustment.
        let mut justified_all_rebalanced = false;
        if align == tok_core::styles::TextAlignment::JustifiedAll && spans.len() >= 2 {
            let line_stretch_metrics = |cand: &[crate::knuth_plass::LineSpan]| -> (f32, f32) {
                let mut max_per_space = 0.0_f32;
                let mut last_fill = 1.0_f32;
                for (li, sp) in cand.iter().enumerate() {
                    let target_w = effective_profile.width_for_line(li);
                    let mut spaces = 0usize;
                    let mut nat_w = 0.0_f32;
                    for item in &items[sp.start..sp.end] {
                        match item {
                            LayoutItem::Box { width, .. } => nat_w += *width,
                            LayoutItem::Glue { width, .. } => {
                                nat_w += *width;
                                spaces += 1;
                            }
                            LayoutItem::Penalty { width, .. } => nat_w += *width,
                        }
                    }
                    let gap = (target_w - nat_w).max(0.0);
                    let per_space = if spaces > 0 {
                        gap / (spaces as f32)
                    } else {
                        0.0
                    };
                    if per_space > max_per_space {
                        max_per_space = per_space;
                    }
                    if li + 1 == cand.len() && target_w > 0.0 {
                        last_fill = (nat_w / target_w).clamp(0.0, 1.5);
                    }
                }
                (max_per_space, last_fill)
            };

            let (base_max_stretch, base_last_fill) = line_stretch_metrics(&spans);
            if base_last_fill < 0.65 || base_max_stretch > font_size * 0.32 {
                let base_score = base_max_stretch + (1.0 - base_last_fill.min(1.0)) * font_size;
                let mut best_score = base_score;
                let mut best_cand: Option<Vec<crate::knuth_plass::LineSpan>> = None;

                // Try gentle paragraph-wide compression (wider break measure) and expansion (narrower break measure).
                for factor in [1.015_f32, 1.03, 1.045, 1.06, 0.985, 0.97, 0.955, 0.94] {
                    let mut trial_profile = effective_profile.clone();
                    for w in &mut trial_profile.widths {
                        *w *= factor;
                    }
                    trial_profile.hz_glyph_scaling = Some((0.94, 1.06));
                    let mut trial_spans = KnuthPlassBreaker::break_paragraph_spans_with_profile(
                        &items,
                        &trial_profile,
                        LINE_BREAK_TOLERANCE * 1.4,
                    );
                    if trial_spans.is_empty() {
                        continue;
                    }
                    // Restore exact frame margins so every line aligns flush to both frame edges.
                    for (li, sp) in trial_spans.iter_mut().enumerate() {
                        sp.target_width = effective_profile.width_for_line(li);
                        sp.x_offset = effective_profile.offset_for_line(li);
                    }
                    let (cand_max_stretch, cand_last_fill) = line_stretch_metrics(&trial_spans);
                    let score = cand_max_stretch + (1.0 - cand_last_fill.min(1.0)) * font_size;
                    // Favor solutions that eliminate a very short trailing line without exploding earlier lines.
                    let line_penalty = if trial_spans.len() > spans.len() + 1 {
                        font_size * 2.0
                    } else {
                        0.0
                    };
                    if score + line_penalty + 0.25 < best_score {
                        best_score = score + line_penalty;
                        best_cand = Some(trial_spans);
                    }
                }
                if let Some(rebalanced) = best_cand {
                    spans = rebalanced;
                    effective_profile.hz_glyph_scaling = Some((0.94, 1.06));
                    justified_all_rebalanced = true;
                }
            }
        }

        // 4. Reorder, justify and position each line.
        let total_lines = spans.len();
        let goblet_taper_start =
            if align == tok_core::styles::TextAlignment::InvertedGoblet && total_lines >= 2 {
                total_lines - (total_lines - 1).min(3)
            } else {
                total_lines
            };
        let mut result_lines = Vec::with_capacity(total_lines);

        // Where the second word of the first line starts, after justification. Lines beside
        // the window start exactly there: the window was cut at the natural space after the
        // opening word, but justifying the first line widens (or narrows) that space.
        let mut window_edge: Option<f32> = None;
        for (idx, mut span) in spans.into_iter().enumerate() {
            if let Some(edge) = window_edge.filter(|_| idx >= 1 && idx < window_lines) {
                if is_rtl {
                    let delta = span.x_offset + span.target_width - edge;
                    if delta.abs() < font_size * 2.0 && span.target_width - delta > 10.0 {
                        span.target_width -= delta;
                    }
                } else {
                    let delta = edge - span.x_offset;
                    if delta.abs() < font_size * 2.0 && span.target_width - delta > 10.0 {
                        span.x_offset += delta;
                        span.target_width -= delta;
                    }
                }
            }
            let is_last = idx + 1 == total_lines;
            // A line that ends at a manual line break (U+2028) is set like a last line:
            // stretching it to the full measure leaves huge gaps between its few words.
            let ends_at_line_break = !is_last
                && span.end > span.start
                && matches!(items.get(span.end - 1), Some(LayoutItem::Penalty { penalty, .. })
                    if *penalty <= KnuthPlassBreaker::FORCED_BREAK_PENALTY);
            let trailing_hyphen_idx = if span.end > span.start
                && matches!(
                    items.get(span.end - 1),
                    Some(LayoutItem::Penalty { width, flagged: true, .. }) if *width > 0.0
                ) {
                Some(span.end - 1)
            } else {
                None
            };
            let logical: Vec<(u8, usize)> = (span.start..span.end)
                .filter(|&i| {
                    !matches!(items[i], LayoutItem::Penalty { .. })
                        || Some(i) == trailing_hyphen_idx
                })
                .map(|i| (meta[i].level, i))
                .collect();

            let mut line_text = String::new();
            let mut visual_runs: Vec<VisualLineRun> = Vec::new();
            for &(_, i) in &logical {
                let m = meta[i];
                let run_text = match &items[i] {
                    LayoutItem::Box { text, .. } => text.as_str(),
                    LayoutItem::Glue { .. } => " ",
                    LayoutItem::Penalty {
                        width,
                        flagged: true,
                        ..
                    } if *width > 0.0 && Some(i) == trailing_hyphen_idx => "-",
                    LayoutItem::Penalty { .. } => continue,
                };
                line_text.push_str(run_text);
                let run_family = fonts
                    .get(usize::from(m.font))
                    .cloned()
                    .unwrap_or_else(|| DEFAULT_FONT_FAMILY.to_string());
                let run_color = colors
                    .get(usize::from(m.color_index))
                    .cloned()
                    .unwrap_or_else(|| base_color.clone());
                if let Some(last) = visual_runs.last_mut() {
                    let same_glue_style = matches!(items[i], LayoutItem::Glue { .. })
                        && last.color == run_color
                        && last.underline == m.underline
                        && last.italic == m.italic
                        && last.font_weight == m.font_weight;
                    if same_glue_style
                        || (last.font_family == run_family
                            && (last.font_size_pt - m.font_size).abs() < 0.01
                            && last.font_weight == m.font_weight
                            && last.italic == m.italic
                            && last.underline == m.underline
                            && last.color == run_color)
                    {
                        last.text.push_str(run_text);
                        continue;
                    }
                }
                visual_runs.push(VisualLineRun {
                    text: run_text.to_string(),
                    font_family: run_family,
                    font_size_pt: m.font_size,
                    font_weight: m.font_weight,
                    italic: m.italic,
                    underline: m.underline,
                    color_css: run_color.to_css_rgb(),
                    color: run_color,
                });
            }

            let mut line_glyphs: Vec<PositionedGlyph> = Vec::new();
            let mut glyph_fonts: Vec<u16> = Vec::new();
            let mut glyph_sizes: Vec<f32> = Vec::new();
            let mut glyph_colors: Vec<u16> = Vec::new();
            let mut glyph_underlines: Vec<bool> = Vec::new();
            let mut glyph_italics: Vec<bool> = Vec::new();
            let mut glyph_weights: Vec<u16> = Vec::new();
            for i in visual_order(&logical) {
                match &items[i] {
                    LayoutItem::Box { glyphs, .. } => {
                        line_glyphs.extend(glyphs.iter().cloned());
                        glyph_fonts.extend(std::iter::repeat_n(meta[i].font, glyphs.len()));
                        glyph_sizes.extend(std::iter::repeat_n(meta[i].font_size, glyphs.len()));
                        glyph_colors.extend(std::iter::repeat_n(meta[i].color_index, glyphs.len()));
                        glyph_underlines
                            .extend(std::iter::repeat_n(meta[i].underline, glyphs.len()));
                        glyph_italics.extend(std::iter::repeat_n(meta[i].italic, glyphs.len()));
                        glyph_weights
                            .extend(std::iter::repeat_n(meta[i].font_weight, glyphs.len()));
                    }
                    LayoutItem::Glue { .. } => {
                        line_glyphs.push(PositionedGlyph {
                            glyph_id: space_gid,
                            cluster: meta[i].offset,
                            x_advance: base_space,
                            y_advance: 0.0,
                            x_offset: 0.0,
                            y_offset: 0.0,
                            character: Some(' '),
                        });
                        glyph_fonts.push(meta[i].font);
                        glyph_sizes.push(meta[i].font_size);
                        glyph_colors.push(meta[i].color_index);
                        glyph_underlines.push(meta[i].underline);
                        glyph_italics.push(meta[i].italic);
                        glyph_weights.push(meta[i].font_weight);
                    }
                    LayoutItem::Penalty {
                        width,
                        flagged: true,
                        ..
                    } if *width > 0.0 && Some(i) == trailing_hyphen_idx => {
                        let hyph_run = session.shape("-", meta[i].font_size, false).0;
                        let n = hyph_run.glyphs.len();
                        line_glyphs.extend(hyph_run.glyphs);
                        glyph_fonts.extend(std::iter::repeat_n(meta[i].font, n));
                        glyph_sizes.extend(std::iter::repeat_n(meta[i].font_size, n));
                        glyph_colors.extend(std::iter::repeat_n(meta[i].color_index, n));
                        glyph_underlines.extend(std::iter::repeat_n(meta[i].underline, n));
                        glyph_italics.extend(std::iter::repeat_n(meta[i].italic, n));
                        glyph_weights.extend(std::iter::repeat_n(meta[i].font_weight, n));
                    }
                    LayoutItem::Penalty { .. } => {}
                }
            }

            let target_w = span.target_width;
            let is_justified_line = (align == tok_core::styles::TextAlignment::JustifiedAll
                && (total_lines > 1 || line_glyphs.iter().any(|g| g.character == Some(' '))))
                || (align == tok_core::styles::TextAlignment::InvertedGoblet
                    && idx < goblet_taper_start
                    && !ends_at_line_break)
                || (!is_last
                    && !ends_at_line_break
                    && align == tok_core::styles::TextAlignment::Justified);

            // Compute optical margin protrusion for the line's visual edge glyphs when enabled
            let protrusion = om_opt
                .as_ref()
                .filter(|cfg| cfg.enabled)
                .map(|cfg| {
                    crate::optical_margin::OpticalMarginAligner::compute_line_protrusion(
                        &line_glyphs,
                        font_size,
                        cfg,
                    )
                })
                .unwrap_or_default();

            let (justified_target, line_x_shift, _) =
                crate::optical_margin::OpticalMarginAligner::adjust_line_geometry(
                    target_w,
                    span.x_offset,
                    is_rtl,
                    is_last,
                    align,
                    protrusion,
                );

            let mut jalt_levels: Vec<u8> = Vec::new();
            if is_justified_line && session.primary_has_jalt() {
                let natural_w: f32 = line_glyphs.iter().map(|g| g.x_advance).sum();
                let slack = justified_target - natural_w;
                if slack > 0.1 {
                    let deltas = [font_size * 0.08, font_size * 0.16, font_size * 0.25];
                    let (planned, _remaining) =
                        HebrewJustifier::plan_jalt_levels(&line_glyphs, slack, &deltas, None);
                    for (gi, &lvl) in planned.iter().enumerate() {
                        if lvl > 0 {
                            line_glyphs[gi].x_advance += deltas[(lvl - 1) as usize];
                        }
                    }
                    jalt_levels = planned;
                }
            }
            let mut just_params = justification_params.cloned().unwrap_or_default();
            just_params.allow_ahalterm_stretch =
                allow_ahalterm_stretch && just_params.allow_ahalterm_stretch;
            let mut justified = if is_justified_line {
                HebrewJustifier::justify_line_with_params(
                    line_glyphs,
                    justified_target,
                    font_size,
                    false,
                    &just_params,
                )
            } else {
                HebrewJustifier::justify_line(line_glyphs, target_w, font_size, true)
            };

            let mut line_width: f32 = justified.glyphs.iter().map(|g| g.x_advance).sum();
            if let Some((min_sc, max_sc)) = effective_profile.hz_glyph_scaling {
                let hz_target = if is_justified_line {
                    justified_target
                } else {
                    target_w
                };
                let residual = hz_target - line_width;
                if residual < -0.05 || (is_justified_line && residual > 0.1) {
                    HebrewJustifier::apply_hz_glyph_scaling(
                        &mut justified.glyphs,
                        hz_target,
                        min_sc,
                        max_sc,
                    );
                    line_width = justified.glyphs.iter().map(|g| g.x_advance).sum();
                }
            }
            if is_justified_line && justified_target - line_width > 0.1 {
                let remaining = justified_target - line_width;
                let space_count = justified
                    .glyphs
                    .iter()
                    .filter(|g| g.character == Some(' '))
                    .count();
                if space_count > 0 {
                    // For JustifiedAll last line, cap extreme per-space expansion so a sparse line never looks torn apart.
                    let raw_extra = remaining / (space_count as f32);
                    let extra_space =
                        if is_last && align == tok_core::styles::TextAlignment::JustifiedAll {
                            let cap = if justified_all_rebalanced {
                                font_size * 1.0
                            } else {
                                font_size * 1.25
                            };
                            raw_extra.min(cap)
                        } else {
                            raw_extra
                        };
                    for g in justified
                        .glyphs
                        .iter_mut()
                        .filter(|g| g.character == Some(' '))
                    {
                        g.x_advance += extra_space;
                    }
                    line_width = justified.glyphs.iter().map(|g| g.x_advance).sum();
                }
            }
            let justify_tier = justified.tier_used;
            let justify_stretch_pt = justified.stretch_per_ahalterm_pt;
            let base_start_x = match align {
                tok_core::styles::TextAlignment::Center => {
                    span.x_offset + (target_w - line_width) * 0.5
                }
                tok_core::styles::TextAlignment::Left => span.x_offset,
                tok_core::styles::TextAlignment::Right => {
                    span.x_offset + (target_w - line_width).max(0.0)
                }
                tok_core::styles::TextAlignment::Justified
                | tok_core::styles::TextAlignment::JustifiedAll => {
                    if is_justified_line && line_width >= target_w - 0.5 {
                        span.x_offset
                    } else if is_last && center_last_line {
                        let full_w = profile.width_for_line(idx);
                        let centered = (full_w - line_width) * 0.5;
                        let max_x = span.x_offset + (target_w - line_width).max(0.0);
                        centered.clamp(span.x_offset, max_x.max(span.x_offset))
                    } else {
                        HebrewJustifier::calculate_line_start_x(
                            line_width,
                            target_w,
                            span.x_offset,
                            is_rtl,
                        )
                    }
                }
                tok_core::styles::TextAlignment::InvertedGoblet => {
                    if is_justified_line && line_width >= target_w - 0.5 {
                        span.x_offset
                    } else {
                        span.x_offset + (target_w - line_width) * 0.5
                    }
                }
            };
            let mut current_x = base_start_x + (line_x_shift - span.x_offset);
            if idx == 0 && window_lines > 1 {
                // Advance from the line's start edge to the second word: the opening word and
                // the space after it (glyphs are in visual order, so RTL counts from the end).
                let mut adv = 0.0_f32;
                let mut found = false;
                let mut add = |g: &PositionedGlyph| {
                    if found {
                        return;
                    }
                    adv += g.x_advance;
                    if g.character == Some(' ') {
                        found = true;
                    }
                };
                if is_rtl {
                    justified.glyphs.iter().rev().for_each(&mut add);
                } else {
                    justified.glyphs.iter().for_each(&mut add);
                }
                if found {
                    window_edge = Some(if is_rtl {
                        current_x + line_width - adv
                    } else {
                        current_x + adv
                    });
                }
            }
            let font_is_bold: Vec<bool> = fonts
                .iter()
                .map(|f| {
                    f.as_bytes()
                        .windows(4)
                        .any(|w| w.eq_ignore_ascii_case(b"bold"))
                })
                .collect();
            let glyph_boxes: Vec<GlyphBox> = justified
                .glyphs
                .into_iter()
                .enumerate()
                .map(|(gi, g)| {
                    let font_index = glyph_fonts[gi];
                    let glyph_font_size = glyph_sizes[gi];
                    let color_index = glyph_colors[gi];
                    let underline = glyph_underlines[gi];
                    let italic = glyph_italics[gi];
                    let fake_bold = glyph_weights[gi] >= tok_core::styles::FONT_WEIGHT_BOLD - 100
                        && !font_is_bold
                            .get(usize::from(font_index))
                            .copied()
                            .unwrap_or(false);
                    let b = GlyphBox {
                        glyph_id: g.glyph_id,
                        cluster: g.cluster,
                        x: current_x + g.x_offset,
                        y: g.y_offset,
                        width: g.x_advance,
                        height: glyph_font_size,
                        character: g.character,
                        font_index,
                        color_index,
                        underline,
                        italic,
                        fake_bold,
                        stretch: {
                            let base_s = HebrewJustifier::glyph_stretch(
                                justify_tier,
                                justify_stretch_pt,
                                &g,
                            );
                            let jalt_s = jalt_levels
                                .get(gi)
                                .copied()
                                .map(|lvl| match lvl {
                                    1 => 0.08,
                                    2 => 0.16,
                                    3 => 0.25,
                                    _ => 0.0,
                                })
                                .unwrap_or(0.0);
                            base_s.max(jalt_s)
                        },
                    };
                    current_x += g.x_advance;
                    b
                })
                .collect();

            result_lines.push(LineBox {
                line_index: idx,
                paragraph_id: Some(paragraph.id),
                baseline_y: (idx as f32 + 1.0) * line_height,
                height: line_height,
                width: line_width,
                glyphs: glyph_boxes,
                text: line_text,
                is_rtl,
                fonts: fonts.clone(),
                is_drop_cap: false,
                x_offset: span.x_offset,
                alignment: align,
                colors: colors.clone(),
                visual_runs,
                adjustment_ratio: Some(span.adjustment_ratio),
                table_row: None,
                inline_image: None,
            });
        }

        if let Some(ref list) = paragraph.list {
            if let Some(first_line) = result_lines.first_mut() {
                let marker = match list.kind {
                    tok_core::model::ListKind::Bullet => list
                        .custom_bullet
                        .clone()
                        .unwrap_or_else(|| "•".to_string()),
                    tok_core::model::ListKind::Decimal => format!("{}.", list.item_index.max(1)),
                    tok_core::model::ListKind::HebrewLetters
                    | tok_core::model::ListKind::HebrewGematria => {
                        format!(
                            "{}.",
                            crate::gematria::GematriaEngine::to_hebrew_numeral(
                                list.item_index.max(1)
                            )
                        )
                    }
                };
                let (marker_run, _) = session.shape(&marker, font_size, is_rtl);
                let marker_x = if is_rtl {
                    first_line.x_offset + first_line.width + 6.0
                } else {
                    (first_line.x_offset - marker_run.total_width_pt - 6.0).max(0.0)
                };
                let mut mx = marker_x;
                let mut marker_glyphs: Vec<GlyphBox> = marker_run
                    .glyphs
                    .into_iter()
                    .map(|g| {
                        let gb = GlyphBox {
                            glyph_id: g.glyph_id,
                            cluster: 0,
                            x: mx + g.x_offset,
                            y: g.y_offset,
                            width: g.x_advance,
                            height: font_size,
                            character: g.character,
                            font_index: 0,
                            color_index: 0,
                            underline: false,
                            italic: false,
                            fake_bold: false,
                            stretch: 0.0,
                        };
                        mx += g.x_advance;
                        gb
                    })
                    .collect();
                marker_glyphs.append(&mut first_line.glyphs);
                first_line.glyphs = marker_glyphs;
            }
        }

        Self::append_table_lines(
            session,
            paragraph,
            base_style,
            profile.width_for_line(result_lines.len()),
            font_size_pt,
            line_height_pt,
            masoretic_config,
            &mut result_lines,
        );
        Self::append_attachment_lines(
            paragraph,
            profile.width_for_line(0),
            is_rtl,
            &mut result_lines,
        );
        result_lines
    }
}
