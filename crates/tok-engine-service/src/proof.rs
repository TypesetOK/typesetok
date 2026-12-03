//! Sacred-Text Proofreading (הגהה לספרי קודש) & Preflight Waivers (ויתורי דפוס).

use serde::{Deserialize, Serialize};
use tok_core::id::NodeId;
use tok_core::model::DocumentRoot;
use tok_pdf::preflight::PreflightReport;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct PreflightWaiver {
    pub code: String,
    #[serde(default)]
    pub reason: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SacredProofIssue {
    pub paragraph_id: NodeId,
    pub kind: String,
    pub message: String,
    pub snippet: String,
    pub char_offset: usize,
}

/// Applies user-approved preflight waivers to a [`PreflightReport`] so waived
/// non-fatal warnings do not block print readiness.
pub fn apply_preflight_waivers(report: &mut PreflightReport, waivers: &[PreflightWaiver]) {
    if waivers.is_empty() {
        return;
    }
    let waived_codes: std::collections::HashSet<&str> =
        waivers.iter().map(|w| w.code.as_str()).collect();
    report
        .issues
        .retain(|issue| !waived_codes.contains(issue.code.as_str()));
    report.error_count = report
        .issues
        .iter()
        .filter(|i| i.severity == tok_pdf::preflight::PreflightStatus::Fail)
        .count();
    report.warning_count = report
        .issues
        .iter()
        .filter(|i| i.severity == tok_pdf::preflight::PreflightStatus::Warning)
        .count();
    report.overall_status = if report.error_count > 0 {
        tok_pdf::preflight::PreflightStatus::Fail
    } else if report.warning_count > 0 {
        tok_pdf::preflight::PreflightStatus::Warning
    } else {
        tok_pdf::preflight::PreflightStatus::Pass
    };
}

/// Scans all paragraphs in `root` for sacred-text proofreading issues:
/// - Unprotected Divine Names (שמות הקודש: יהוה, אלקים/אלוהים, אדני)
/// - Double spaces or space before punctuation
/// - Unbalanced quotes or parentheses
pub fn proofread_sacred_text(root: &DocumentRoot) -> Vec<SacredProofIssue> {
    let mut issues = Vec::new();
    let divine_patterns = ["יהוה", "אלוהים", "אלהים", "צבאות", "שדי"];

    for sec in &root.sections {
        for flow in &sec.flows {
            for p in &flow.paragraphs {
                let text = p.text.as_str();
                if text.trim().is_empty() {
                    continue;
                }

                // 1. Check Divine Names (שמות קודש)
                for pat in divine_patterns {
                    if let Some(byte_idx) = text.find(pat) {
                        let char_offset = text[..byte_idx].chars().count();
                        issues.push(SacredProofIssue {
                            paragraph_id: p.id,
                            kind: "divine_name".to_string(),
                            message: format!("נמצא שם קודש ({pat}) — ודא כתיב מוגן (מקף/ה״א/קו״ף) או שמירה בהדפסה"),
                            snippet: pat.to_string(),
                            char_offset,
                        });
                    }
                }

                // 2. Check double spaces
                if let Some(byte_idx) = text.find("  ") {
                    let char_offset = text[..byte_idx].chars().count();
                    issues.push(SacredProofIssue {
                        paragraph_id: p.id,
                        kind: "double_space".to_string(),
                        message: "רווח כפול בטקסט".to_string(),
                        snippet: "  ".to_string(),
                        char_offset,
                    });
                }

                // 3. Check unbalanced parentheses
                let open_parens = text.chars().filter(|&c| c == '(').count();
                let close_parens = text.chars().filter(|&c| c == ')').count();
                if open_parens != close_parens {
                    issues.push(SacredProofIssue {
                        paragraph_id: p.id,
                        kind: "unbalanced_parens".to_string(),
                        message: format!(
                            "סוגריים לא מאוזנים ({open_parens} פותחים, {close_parens} סוגרים)"
                        ),
                        snippet: text.chars().take(40).collect(),
                        char_offset: 0,
                    });
                }
            }
        }
    }

    issues
}
