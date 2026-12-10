//! Automatic Torah Indexes (Sources, Topics, Persons) appendix generator.

use serde::{Deserialize, Serialize};
use tok_core::id::FractionalIndex;
use tok_core::model::{DocumentRoot, Flow, FlowId, FlowType, ParagraphNode, SectionNode};
use tok_core::styles::{ColumnSpanMode, ParagraphStyle, Progression, TextAlignment};
use tok_core::torah_index::{
    build_citation_index, build_person_index, build_topic_index, format_citation_label,
    CitationIndexEntry, NamedIndexEntry, TorahCorpusKind,
};
use tok_typeset::engine::{TypesettingEngine, TypesettingEngineConfig};
use tok_typeset::gematria::GematriaEngine;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct IndexAppendixConfig {
    #[serde(default = "default_true")]
    pub include_sources: bool,
    #[serde(default = "default_true")]
    pub include_persons: bool,
    #[serde(default = "default_true")]
    pub include_topics: bool,
    #[serde(default = "default_true")]
    pub use_gematria_pages: bool,
    #[serde(default = "default_title")]
    pub appendix_title: String,
    #[serde(default)]
    pub topic_keywords: Vec<String>,
    #[serde(default)]
    pub extra_persons: Vec<String>,
}

fn default_true() -> bool {
    true
}

fn default_title() -> String {
    "מפתחות".to_string()
}

impl Default for IndexAppendixConfig {
    fn default() -> Self {
        Self {
            include_sources: true,
            include_persons: true,
            include_topics: true,
            use_gematria_pages: true,
            appendix_title: default_title(),
            topic_keywords: Vec::new(),
            extra_persons: Vec::new(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct FormattedIndexItem {
    pub label: String,
    pub group: String,
    pub pages_display: String,
    pub pages_count: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct IndexAppendixReport {
    pub sources: Vec<CitationIndexEntry>,
    pub persons: Vec<NamedIndexEntry>,
    pub topics: Vec<NamedIndexEntry>,
    pub formatted_sources: Vec<FormattedIndexItem>,
    pub formatted_persons: Vec<FormattedIndexItem>,
    pub formatted_topics: Vec<FormattedIndexItem>,
}

fn format_pages_list(pages: &[(usize, String)], use_gematria: bool) -> String {
    pages
        .iter()
        .map(|(num, gem)| {
            if use_gematria {
                if gem.is_empty() {
                    GematriaEngine::to_hebrew_numeral(*num)
                } else {
                    gem.clone()
                }
            } else {
                num.to_string()
            }
        })
        .collect::<Vec<_>>()
        .join(", ")
}

fn corpus_group_label(kind: TorahCorpusKind) -> &'static str {
    match kind {
        TorahCorpusKind::Tanakh => "תנ\"ך",
        TorahCorpusKind::TalmudBavli => "תלמוד בבלי",
        TorahCorpusKind::Rambam => "רמב\"ם (משנה תורה)",
        TorahCorpusKind::ShulchanAruch => "שולחן ערוך",
    }
}

/// Typesets `doc` and extracts canonical Sources, Persons, and Topics indexes.
pub fn generate_indexes_report(
    doc: &DocumentRoot,
    config: &IndexAppendixConfig,
) -> IndexAppendixReport {
    let engine = TypesettingEngine::new(TypesettingEngineConfig::from_document_root(doc));
    let pages = engine.typeset_document(doc);

    let mut page_texts: Vec<(usize, String, String)> = Vec::with_capacity(pages.len());
    for page in &pages {
        let p_num = page.page_index + 1;
        let gem = if page.page_number_gematria.is_empty() {
            GematriaEngine::to_hebrew_numeral(p_num)
        } else {
            page.page_number_gematria.clone()
        };
        let mut combined = String::new();
        for frame in &page.frames {
            for line in &frame.lines {
                if !combined.is_empty() {
                    combined.push(' ');
                }
                combined.push_str(&line.text);
            }
        }
        page_texts.push((p_num, gem, combined));
    }

    let sources = if config.include_sources {
        build_citation_index(
            page_texts
                .iter()
                .map(|(n, g, t)| (*n, g.as_str(), t.as_str())),
        )
    } else {
        Vec::new()
    };

    let persons = if config.include_persons {
        build_person_index(
            page_texts
                .iter()
                .map(|(n, g, t)| (*n, g.as_str(), t.as_str())),
            &config.extra_persons,
        )
    } else {
        Vec::new()
    };

    let topics = if config.include_topics {
        build_topic_index(
            page_texts
                .iter()
                .map(|(n, g, t)| (*n, g.as_str(), t.as_str())),
            &config.topic_keywords,
        )
    } else {
        Vec::new()
    };

    let formatted_sources = sources
        .iter()
        .map(|s| FormattedIndexItem {
            label: format_citation_label(&s.citation),
            group: corpus_group_label(s.citation.kind).to_string(),
            pages_display: format_pages_list(&s.pages, config.use_gematria_pages),
            pages_count: s.pages.len(),
        })
        .collect();

    let formatted_persons = persons
        .iter()
        .map(|p| FormattedIndexItem {
            label: p.term.clone(),
            group: p.category.clone(),
            pages_display: format_pages_list(&p.pages, config.use_gematria_pages),
            pages_count: p.pages.len(),
        })
        .collect();

    let formatted_topics = topics
        .iter()
        .map(|t| FormattedIndexItem {
            label: t.term.clone(),
            group: t.category.clone(),
            pages_display: format_pages_list(&t.pages, config.use_gematria_pages),
            pages_count: t.pages.len(),
        })
        .collect();

    IndexAppendixReport {
        sources,
        persons,
        topics,
        formatted_sources,
        formatted_persons,
        formatted_topics,
    }
}

fn ensure_index_styles(root: &mut DocumentRoot) {
    let is_rtl = root.metadata.progression != Progression::Ltr;
    let dir = Some(if is_rtl {
        Progression::Rtl
    } else {
        Progression::Ltr
    });

    if !root.paragraph_styles.iter().any(|s| s.id == "index-title") {
        root.paragraph_styles.push(ParagraphStyle {
            id: "index-title".to_string(),
            name: "כותרת מפתחות".to_string(),
            font_size_pt: 18.0,
            line_height_pt: 24.0,
            font_weight: 700,
            alignment: TextAlignment::Center,
            direction: dir,
            column_span: ColumnSpanMode::SpanAllColumns,
            space_before_pt: 14.0,
            space_after_pt: 12.0,
            ..ParagraphStyle::default()
        });
    }

    if !root
        .paragraph_styles
        .iter()
        .any(|s| s.id == "index-group-title")
    {
        root.paragraph_styles.push(ParagraphStyle {
            id: "index-group-title".to_string(),
            name: "כותרת קבוצת מפתח".to_string(),
            font_size_pt: 13.0,
            line_height_pt: 18.0,
            font_weight: 700,
            alignment: if is_rtl {
                TextAlignment::Right
            } else {
                TextAlignment::Left
            },
            direction: dir,
            space_before_pt: 10.0,
            space_after_pt: 4.0,
            ..ParagraphStyle::default()
        });
    }

    if !root.paragraph_styles.iter().any(|s| s.id == "index-entry") {
        root.paragraph_styles.push(ParagraphStyle {
            id: "index-entry".to_string(),
            name: "ערך במפתח".to_string(),
            font_size_pt: 10.5,
            line_height_pt: 14.5,
            alignment: if is_rtl {
                TextAlignment::Right
            } else {
                TextAlignment::Left
            },
            direction: dir,
            space_after_pt: 2.0,
            ..ParagraphStyle::default()
        });
    }
}

/// Generates and appends (or updates) an ordered Index Appendix section at the end of `doc`.
pub fn insert_index_appendix(
    doc: &mut DocumentRoot,
    config: &IndexAppendixConfig,
) -> IndexAppendixReport {
    let report = generate_indexes_report(doc, config);
    ensure_index_styles(doc);

    let mut flow = Flow::new(FlowId::new("main"), FlowType::Main);
    let mut seq = 0usize;
    let mut next_idx = || {
        seq += 1;
        FractionalIndex::new(format!("{:05}", seq))
    };

    flow.add_paragraph(ParagraphNode::new(
        next_idx(),
        "index-title",
        &config.appendix_title,
    ));

    if !report.formatted_sources.is_empty() {
        flow.add_paragraph(ParagraphNode::new(
            next_idx(),
            "index-group-title",
            "מפתח המקורות",
        ));
        let mut last_group = String::new();
        for item in &report.formatted_sources {
            if item.group != last_group {
                last_group = item.group.clone();
                flow.add_paragraph(ParagraphNode::new(
                    next_idx(),
                    "index-group-title",
                    &last_group,
                ));
            }
            flow.add_paragraph(ParagraphNode::new(
                next_idx(),
                "index-entry",
                &format!("{} — עמ' {}", item.label, item.pages_display),
            ));
        }
    }

    if !report.formatted_persons.is_empty() {
        flow.add_paragraph(ParagraphNode::new(
            next_idx(),
            "index-group-title",
            "מפתח אישים ומפרשים",
        ));
        for item in &report.formatted_persons {
            flow.add_paragraph(ParagraphNode::new(
                next_idx(),
                "index-entry",
                &format!("{} — עמ' {}", item.label, item.pages_display),
            ));
        }
    }

    if !report.formatted_topics.is_empty() {
        flow.add_paragraph(ParagraphNode::new(
            next_idx(),
            "index-group-title",
            "מפתח עניינים",
        ));
        for item in &report.formatted_topics {
            flow.add_paragraph(ParagraphNode::new(
                next_idx(),
                "index-entry",
                &format!("{} — עמ' {}", item.label, item.pages_display),
            ));
        }
    }

    let mut section = SectionNode::new(config.appendix_title.clone(), "default");
    section.flows = vec![flow];

    if let Some(existing_idx) = doc
        .sections
        .iter()
        .position(|s| s.name == config.appendix_title || s.name == "מפתחות")
    {
        doc.sections[existing_idx] = section;
    } else {
        doc.sections.push(section);
    }

    report
}
