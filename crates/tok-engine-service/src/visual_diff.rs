//! Visual & Layout Diff between two document drafts before print.

use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};
use tok_core::model::DocumentRoot;
use tok_typeset::engine::{TypesettingEngine, TypesettingEngineConfig};
use tok_typeset::gematria::GematriaEngine;
use tok_typeset::geometry::PageLayoutBox;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum PageVisualDiffStatus {
    Unchanged,
    Modified,
    Shifted,
    Added,
    Removed,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PageVisualDiffItem {
    pub page_number: usize,
    pub page_gematria: String,
    pub status: PageVisualDiffStatus,
    pub text_similarity: f32,
    pub layout_shift_pt: f32,
    pub summary: String,
    pub added_lines: Vec<String>,
    pub removed_lines: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VisualDiffReport {
    pub baseline_pages: usize,
    pub current_pages: usize,
    pub unchanged_count: usize,
    pub modified_count: usize,
    pub shifted_count: usize,
    pub added_count: usize,
    pub removed_count: usize,
    pub items: Vec<PageVisualDiffItem>,
}

fn page_lines_text(page: &PageLayoutBox) -> Vec<String> {
    let mut out = Vec::new();
    for f in &page.frames {
        for l in &f.lines {
            let t = l.text.trim();
            if !t.is_empty() {
                out.push(t.to_string());
            }
        }
    }
    out
}

fn page_signature(lines: &[String]) -> String {
    lines.join("\n")
}

/// Compares `baseline_doc` and `current_doc` page-by-page after full typesetting.
pub fn compare_documents_visual_diff(
    baseline_doc: &DocumentRoot,
    current_doc: &DocumentRoot,
) -> VisualDiffReport {
    let base_engine =
        TypesettingEngine::new(TypesettingEngineConfig::from_document_root(baseline_doc));
    let cur_engine =
        TypesettingEngine::new(TypesettingEngineConfig::from_document_root(current_doc));
    let base_pages = base_engine.typeset_document(baseline_doc);
    let cur_pages = cur_engine.typeset_document(current_doc);

    let mut base_sig_to_page: HashMap<String, usize> = HashMap::new();
    for (idx, p) in base_pages.iter().enumerate() {
        let sig = page_signature(&page_lines_text(p));
        if !sig.is_empty() {
            base_sig_to_page.entry(sig).or_insert(idx);
        }
    }

    let max_pages = base_pages.len().max(cur_pages.len());
    let mut items = Vec::with_capacity(max_pages);
    let mut unchanged_count = 0usize;
    let mut modified_count = 0usize;
    let mut shifted_count = 0usize;
    let mut added_count = 0usize;
    let mut removed_count = 0usize;

    for idx in 0..max_pages {
        let p_num = idx + 1;
        let gem = cur_pages
            .get(idx)
            .map(|p| p.page_number_gematria.clone())
            .filter(|s| !s.is_empty())
            .unwrap_or_else(|| GematriaEngine::to_hebrew_numeral(p_num));

        match (base_pages.get(idx), cur_pages.get(idx)) {
            (None, Some(cur)) => {
                added_count += 1;
                let cur_lines = page_lines_text(cur);
                items.push(PageVisualDiffItem {
                    page_number: p_num,
                    page_gematria: gem,
                    status: PageVisualDiffStatus::Added,
                    text_similarity: 0.0,
                    layout_shift_pt: 0.0,
                    summary: format!("עמוד חדש נוסף ({} שורות)", cur_lines.len()),
                    added_lines: cur_lines.into_iter().take(6).collect(),
                    removed_lines: Vec::new(),
                });
            }
            (Some(base), None) => {
                removed_count += 1;
                let base_lines = page_lines_text(base);
                items.push(PageVisualDiffItem {
                    page_number: p_num,
                    page_gematria: gem,
                    status: PageVisualDiffStatus::Removed,
                    text_similarity: 0.0,
                    layout_shift_pt: 0.0,
                    summary: format!("עמוד הוסר מהטיוטה ({} שורות)", base_lines.len()),
                    added_lines: Vec::new(),
                    removed_lines: base_lines.into_iter().take(6).collect(),
                });
            }
            (Some(base), Some(cur)) => {
                let base_lines = page_lines_text(base);
                let cur_lines = page_lines_text(cur);
                let base_sig = page_signature(&base_lines);
                let cur_sig = page_signature(&cur_lines);

                let base_y = base
                    .frames
                    .first()
                    .and_then(|f| f.lines.first())
                    .map(|l| l.baseline_y)
                    .unwrap_or(0.0);
                let cur_y = cur
                    .frames
                    .first()
                    .and_then(|f| f.lines.first())
                    .map(|l| l.baseline_y)
                    .unwrap_or(0.0);
                let shift_pt = (cur_y - base_y).abs();

                if base_sig == cur_sig && shift_pt < 0.5 {
                    unchanged_count += 1;
                    items.push(PageVisualDiffItem {
                        page_number: p_num,
                        page_gematria: gem,
                        status: PageVisualDiffStatus::Unchanged,
                        text_similarity: 1.0,
                        layout_shift_pt: shift_pt,
                        summary: "ללא שינוי".to_string(),
                        added_lines: Vec::new(),
                        removed_lines: Vec::new(),
                    });
                } else if !cur_sig.is_empty()
                    && base_sig_to_page
                        .get(&cur_sig)
                        .is_some_and(|&old_idx| old_idx != idx)
                {
                    shifted_count += 1;
                    let old_idx = base_sig_to_page[&cur_sig];
                    items.push(PageVisualDiffItem {
                        page_number: p_num,
                        page_gematria: gem,
                        status: PageVisualDiffStatus::Shifted,
                        text_similarity: 1.0,
                        layout_shift_pt: shift_pt,
                        summary: format!("תוכן זהה זז מעמוד {} לעמוד {}", old_idx + 1, p_num),
                        added_lines: Vec::new(),
                        removed_lines: Vec::new(),
                    });
                } else {
                    modified_count += 1;
                    let base_set: HashSet<&str> = base_lines.iter().map(|s| s.as_str()).collect();
                    let cur_set: HashSet<&str> = cur_lines.iter().map(|s| s.as_str()).collect();
                    let common = base_set.intersection(&cur_set).count();
                    let union = base_set.union(&cur_set).count().max(1);
                    let sim = common as f32 / union as f32;

                    let added: Vec<String> = cur_lines
                        .iter()
                        .filter(|l| !base_set.contains(l.as_str()))
                        .take(5)
                        .cloned()
                        .collect();
                    let removed: Vec<String> = base_lines
                        .iter()
                        .filter(|l| !cur_set.contains(l.as_str()))
                        .take(5)
                        .cloned()
                        .collect();

                    items.push(PageVisualDiffItem {
                        page_number: p_num,
                        page_gematria: gem,
                        status: PageVisualDiffStatus::Modified,
                        text_similarity: sim,
                        layout_shift_pt: shift_pt,
                        summary: format!(
                            "השתנה (דמיון {:.0}%, הזזת שורה {:.1}pt)",
                            sim * 100.0,
                            shift_pt
                        ),
                        added_lines: added,
                        removed_lines: removed,
                    });
                }
            }
            (None, None) => {}
        }
    }

    VisualDiffReport {
        baseline_pages: base_pages.len(),
        current_pages: cur_pages.len(),
        unchanged_count,
        modified_count,
        shifted_count,
        added_count,
        removed_count,
        items,
    }
}
