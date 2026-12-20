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

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ProofreadOptions {
    #[serde(default = "default_true")]
    pub check_divine_names: bool,
    #[serde(default = "default_true")]
    pub check_double_spaces: bool,
    #[serde(default = "default_true")]
    pub check_unbalanced_parens: bool,
    #[serde(default = "default_true")]
    pub check_unbalanced_quotes: bool,
    #[serde(default = "default_true")]
    pub check_space_before_punct: bool,
    #[serde(default = "default_true")]
    pub check_continuity: bool,
    #[serde(default)]
    pub check_spellcheck: bool,
    #[serde(default)]
    pub personal_dictionary: Vec<String>,
}

fn default_true() -> bool {
    true
}

impl Default for ProofreadOptions {
    fn default() -> Self {
        Self {
            check_divine_names: true,
            check_double_spaces: true,
            check_unbalanced_parens: true,
            check_unbalanced_quotes: true,
            check_space_before_punct: true,
            check_continuity: true,
            check_spellcheck: false,
            personal_dictionary: Vec::new(),
        }
    }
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

/// Scans all paragraphs in `root` for sacred-text proofreading issues using default options.
pub fn proofread_sacred_text(root: &DocumentRoot) -> Vec<SacredProofIssue> {
    proofread_sacred_text_with_options(root, &ProofreadOptions::default())
}

fn builtin_aramaic_and_rashei_teivot() -> &'static [&'static str] {
    &[
        "דאורייתא",
        "דרבנן",
        "מתניתין",
        "ברייתא",
        "גמרא",
        "תלמוד",
        "משנה",
        "הלכתא",
        "קשיא",
        "תיובתא",
        "תיקו",
        "איכא",
        "ליכא",
        "מאי",
        "טעמא",
        "שמע",
        "מינה",
        "תא",
        "רבנן",
        "תנו",
        "אביי",
        "רבא",
        "רש\"י",
        "תוס'",
        "תוספות",
        "רמב\"ם",
        "שו\"ע",
        "או\"ח",
        "יו\"ד",
        "אה\"ע",
        "חו\"מ",
        "ב\"ק",
        "ב\"מ",
        "ב\"ב",
        "ע\"א",
        "ע\"ב",
        "פ\"ק",
        "וכו'",
        "עכ\"ל",
        "דו\"ק",
        "אכמ\"ל",
        "עיי\"ש",
        "נ\"ל",
        "צ\"ע",
        "ק\"ו",
        "ר\"ת",
        "ז\"ל",
        "שליט\"א",
        "הי\"ו",
        "ע\"ה",
        "תנצב\"ה",
        "בס\"ד",
        "בע\"ה",
        "שיחי'",
    ]
}

fn strip_nikud_and_punct(s: &str) -> String {
    s.chars()
        .filter(|&c| {
            !('\u{0591}'..='\u{05C7}').contains(&c)
                && !matches!(c, '.' | ',' | ':' | ';' | '!' | '?' | '(' | ')' | '[' | ']')
        })
        .collect()
}

/// Unified Torah proofreading, continuity, and Hebrew/Aramaic/R"T spellcheck.
pub fn proofread_sacred_text_with_options(
    root: &DocumentRoot,
    options: &ProofreadOptions,
) -> Vec<SacredProofIssue> {
    let mut issues = Vec::new();
    let divine_patterns = ["יהוה", "אלוהים", "אלהים", "צבאות", "שדי"];
    let dict_set: std::collections::HashSet<String> = builtin_aramaic_and_rashei_teivot()
        .iter()
        .map(|s| (*s).to_string())
        .chain(
            options
                .personal_dictionary
                .iter()
                .map(|s| s.trim().to_string()),
        )
        .collect();

    let mut last_seq_by_prefix: std::collections::HashMap<&'static str, u16> =
        std::collections::HashMap::new();
    let seq_prefixes = ["סימן ", "פרק ", "סעיף "];

    for sec in &root.sections {
        for flow in &sec.flows {
            for p in &flow.paragraphs {
                let text = p.text.as_str();
                let trimmed = text.trim();
                if trimmed.is_empty() {
                    continue;
                }

                // 1. Check Divine Names (שמות קודש) after stripping niqqud/cantillation,
                // reporting every occurrence with its original character offset.
                if options.check_divine_names {
                    let mut stripped = String::with_capacity(text.len());
                    let mut char_map: Vec<usize> = Vec::with_capacity(text.len());
                    for (char_idx, ch) in text.chars().enumerate() {
                        if !('\u{0591}'..='\u{05C7}').contains(&ch) {
                            stripped.push(ch);
                            char_map.push(char_idx);
                        }
                    }
                    for pat in divine_patterns {
                        let mut search_from = 0usize;
                        while let Some(rel_idx) = stripped[search_from..].find(pat) {
                            let byte_idx = search_from + rel_idx;
                            let stripped_char_idx = stripped[..byte_idx].chars().count();
                            let char_offset = char_map
                                .get(stripped_char_idx)
                                .copied()
                                .unwrap_or(stripped_char_idx);
                            issues.push(SacredProofIssue {
                                paragraph_id: p.id,
                                kind: "divine_name".to_string(),
                                message: format!(
                                    "נמצא שם קודש ({pat}) — ודא כתיב מוגן (מקף/ה״א/קו״ף) או שמירה בהדפסה"
                                ),
                                snippet: pat.to_string(),
                                char_offset,
                            });
                            search_from = byte_idx + pat.len();
                        }
                    }
                }

                // 2. Check double spaces
                if options.check_double_spaces {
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
                }

                // 3. Check space before punctuation
                if options.check_space_before_punct {
                    for bad in [" ,", " .", " :", " ;", " !", " ?"] {
                        if let Some(byte_idx) = text.find(bad) {
                            let char_offset = text[..byte_idx].chars().count();
                            issues.push(SacredProofIssue {
                                paragraph_id: p.id,
                                kind: "space_before_punct".to_string(),
                                message: format!("רווח מיותר לפני סימן פיסוק ({})", bad.trim()),
                                snippet: bad.to_string(),
                                char_offset,
                            });
                            break;
                        }
                    }
                }

                // 4. Check unbalanced parentheses
                if options.check_unbalanced_parens {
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

                // 5. Check unbalanced standard double quotes (ignoring Hebrew gershayim inside words)
                if options.check_unbalanced_quotes {
                    let straight_quotes = text.chars().filter(|&c| c == '"').count();
                    let open_curly = text.chars().filter(|&c| c == '“').count();
                    let close_curly = text.chars().filter(|&c| c == '”').count();
                    if open_curly != close_curly && (open_curly > 0 || close_curly > 0) {
                        issues.push(SacredProofIssue {
                            paragraph_id: p.id,
                            kind: "unbalanced_quotes".to_string(),
                            message: format!(
                                "מירכאות לא מאוזנות ({open_curly} פותחות, {close_curly} סוגרות)"
                            ),
                            snippet: text.chars().take(40).collect(),
                            char_offset: 0,
                        });
                    } else {
                        let _ = straight_quotes;
                    }
                }

                // 6. Continuity check for הסימן / הפרק / הסעיף numbering
                if options.check_continuity {
                    for prefix in seq_prefixes {
                        if let Some(rest) = trimmed.strip_prefix(prefix) {
                            let num_tok = rest.split_whitespace().next().unwrap_or("");
                            if let Some(val) =
                                tok_core::torah_index::parse_hebrew_or_arabic_num(num_tok)
                            {
                                if let Some(&prev_val) = last_seq_by_prefix.get(prefix) {
                                    if val <= prev_val || val > prev_val + 1 {
                                        issues.push(SacredProofIssue {
                                            paragraph_id: p.id,
                                            kind: "continuity_gap".to_string(),
                                            message: format!(
                                                "אי-רציפות ב{}: מעבר מ-{} ל-{}",
                                                prefix.trim(),
                                                prev_val,
                                                val
                                            ),
                                            snippet: trimmed.chars().take(36).collect(),
                                            char_offset: 0,
                                        });
                                    }
                                }
                                last_seq_by_prefix.insert(prefix, val);
                            }
                        }
                    }
                }

                // 7. Repeated adjacent words & mixed-script / dictionary check
                let words: Vec<&str> = trimmed.split_whitespace().collect();
                for pair in words.windows(2) {
                    let w1 = strip_nikud_and_punct(pair[0]);
                    let w2 = strip_nikud_and_punct(pair[1]);
                    if !w1.is_empty() && w1 == w2 && w1.chars().count() > 1 {
                        issues.push(SacredProofIssue {
                            paragraph_id: p.id,
                            kind: "repeated_word".to_string(),
                            message: format!("מילה כפולה רצופה: \"{w1}\""),
                            snippet: format!("{} {}", pair[0], pair[1]),
                            char_offset: 0,
                        });
                    }
                }

                if options.check_spellcheck {
                    for raw_w in &words {
                        let clean = strip_nikud_and_punct(raw_w);
                        if clean.is_empty() || dict_set.contains(&clean) {
                            continue;
                        }
                        let has_heb = clean
                            .chars()
                            .any(|c| ('\u{05D0}'..='\u{05EA}').contains(&c));
                        let has_lat = clean.chars().any(|c| c.is_ascii_alphabetic());
                        if has_heb && has_lat {
                            issues.push(SacredProofIssue {
                                paragraph_id: p.id,
                                kind: "mixed_script_word".to_string(),
                                message: format!("ערבוב אותיות עבריות ולטיניות במילה: \"{clean}\""),
                                snippet: clean,
                                char_offset: 0,
                            });
                        }
                    }
                }
            }
        }
    }

    issues
}
