//! Master Pages (עמודי אב) infrastructure for large books.
//!
//! Supports inheritance (`based_on`), per-section assignment, margin/column overrides,
//! and running-header / folio suppression rules.

use crate::header::RunningHeaderConfig;
use serde::{Deserialize, Serialize};
use std::collections::HashSet;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct MasterPage {
    pub id: String,
    pub name: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub based_on: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub page_width_mm: Option<f32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub page_height_mm: Option<f32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub margin_top_mm: Option<f32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub margin_bottom_mm: Option<f32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub margin_inner_mm: Option<f32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub margin_outside_mm: Option<f32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub columns: Option<u32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub column_gap_pt: Option<f32>,
    #[serde(default)]
    pub suppress_running_header: bool,
    #[serde(default)]
    pub suppress_page_number: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub running_header: Option<RunningHeaderConfig>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub background_ornament_id: Option<String>,
}

impl Default for MasterPage {
    fn default() -> Self {
        Self {
            id: "default".to_string(),
            name: "עמוד אב ראשי".to_string(),
            based_on: None,
            page_width_mm: None,
            page_height_mm: None,
            margin_top_mm: None,
            margin_bottom_mm: None,
            margin_inner_mm: None,
            margin_outside_mm: None,
            columns: None,
            column_gap_pt: None,
            suppress_running_header: false,
            suppress_page_number: false,
            running_header: None,
            background_ornament_id: None,
        }
    }
}

/// Returns built-in starter Master Pages for books.
pub fn default_master_pages() -> Vec<MasterPage> {
    vec![
        MasterPage::default(),
        MasterPage {
            id: "chapter-first".to_string(),
            name: "פתיחת פרק / שער".to_string(),
            based_on: Some("default".to_string()),
            margin_top_mm: Some(32.0),
            suppress_running_header: true,
            ..MasterPage::default()
        },
        MasterPage {
            id: "two-column".to_string(),
            name: "גוף הספר (דו-טורי)".to_string(),
            based_on: Some("default".to_string()),
            columns: Some(2),
            column_gap_pt: Some(16.0),
            ..MasterPage::default()
        },
    ]
}

/// Resolves a `MasterPage` by `id`, merging inherited fields from `based_on` ancestors
/// with cycle protection.
pub fn resolve_master_page(masters: &[MasterPage], id: &str) -> Option<MasterPage> {
    let target = masters.iter().find(|m| m.id == id)?;
    let mut chain = vec![target.clone()];
    let mut visited = HashSet::new();
    visited.insert(target.id.clone());

    let mut cur_parent = target.based_on.clone();
    while let Some(pid) = cur_parent {
        if !visited.insert(pid.clone()) {
            break;
        }
        if let Some(parent) = masters.iter().find(|m| m.id == pid) {
            chain.push(parent.clone());
            cur_parent = parent.based_on.clone();
        } else {
            break;
        }
    }

    // Merge from root ancestor down to child
    let mut resolved = chain.pop().unwrap();
    while let Some(child) = chain.pop() {
        resolved.id = child.id;
        resolved.name = child.name;
        resolved.based_on = child.based_on;
        resolved.page_width_mm = child.page_width_mm.or(resolved.page_width_mm);
        resolved.page_height_mm = child.page_height_mm.or(resolved.page_height_mm);
        resolved.margin_top_mm = child.margin_top_mm.or(resolved.margin_top_mm);
        resolved.margin_bottom_mm = child.margin_bottom_mm.or(resolved.margin_bottom_mm);
        resolved.margin_inner_mm = child.margin_inner_mm.or(resolved.margin_inner_mm);
        resolved.margin_outside_mm = child.margin_outside_mm.or(resolved.margin_outside_mm);
        resolved.columns = child.columns.or(resolved.columns);
        resolved.column_gap_pt = child.column_gap_pt.or(resolved.column_gap_pt);
        resolved.suppress_running_header =
            child.suppress_running_header || resolved.suppress_running_header;
        resolved.suppress_page_number = child.suppress_page_number || resolved.suppress_page_number;
        resolved.running_header = child.running_header.or(resolved.running_header);
        resolved.background_ornament_id = child
            .background_ornament_id
            .or(resolved.background_ornament_id);
    }

    Some(resolved)
}
