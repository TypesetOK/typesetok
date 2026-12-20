use crate::error::ModelError;
use crate::id::NodeId;
use crate::model::{DocumentRoot, Flow, FlowId, ParagraphNode};
use crate::normalizer::HebrewNormalizer;
use serde::{Deserialize, Serialize};
use std::collections::VecDeque;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub enum AtomicOperation {
    InsertText {
        node_id: NodeId,
        char_offset: usize,
        text: String,
    },
    InsertFormattedText {
        node_id: NodeId,
        char_offset: usize,
        text: String,
        #[serde(default, skip_serializing_if = "Vec::is_empty")]
        spans: Vec<crate::spans::TextSpan>,
    },
    DeleteText {
        node_id: NodeId,
        char_offset: usize,
        deleted_text: String,
        #[serde(default, skip_serializing_if = "Vec::is_empty")]
        deleted_spans: Vec<crate::spans::TextSpan>,
    },
    InsertParagraph {
        section_id: NodeId,
        flow_id: FlowId,
        paragraph: ParagraphNode,
    },
    DeleteParagraph {
        section_id: NodeId,
        flow_id: FlowId,
        paragraph: ParagraphNode,
    },
    FormatTextRange {
        node_id: NodeId,
        start: usize,
        end: usize,
        format: crate::styles::CharacterFormat,
        #[serde(default, skip_serializing_if = "Vec::is_empty")]
        previous_spans: Vec<crate::spans::TextSpan>,
    },
    ReplaceSpansInRange {
        node_id: NodeId,
        start: usize,
        end: usize,
        spans: Vec<crate::spans::TextSpan>,
        #[serde(default, skip_serializing_if = "Vec::is_empty")]
        previous_spans: Vec<crate::spans::TextSpan>,
    },
    SetParagraphStyle {
        node_id: NodeId,
        new_style_id: String,
        old_style_id: String,
    },
    SetParagraphPatches {
        node_id: NodeId,
        patches: Vec<crate::styles::StylePatch>,
        #[serde(default, skip_serializing_if = "Vec::is_empty")]
        previous_patches: Vec<crate::styles::StylePatch>,
    },
    SplitParagraph {
        section_id: NodeId,
        flow_id: FlowId,
        node_id: NodeId,
        split_char_offset: usize,
        new_paragraph: ParagraphNode,
    },
    MergeParagraphs {
        section_id: NodeId,
        flow_id: FlowId,
        first_node_id: NodeId,
        merged_paragraph: ParagraphNode,
    },
    SetParagraphStyleDefinition {
        style: crate::styles::ParagraphStyle,
        previous_style: Option<crate::styles::ParagraphStyle>,
    },
    SetCharacterStyleDefinition {
        style: crate::styles::CharacterStyle,
        previous_style: Option<crate::styles::CharacterStyle>,
    },
    RemoveParagraphStyleDefinition {
        style_id: String,
        previous_style: Option<crate::styles::ParagraphStyle>,
    },
    RemoveCharacterStyleDefinition {
        style_id: String,
        previous_style: Option<crate::styles::CharacterStyle>,
    },
    UpsertInlineNote {
        node_id: NodeId,
        note: crate::notes::InlineNote,
        previous_note: Option<crate::notes::InlineNote>,
    },
    RemoveInlineNote {
        node_id: NodeId,
        note_id: NodeId,
        previous_note: Option<crate::notes::InlineNote>,
    },
    UpsertSidenote {
        node_id: NodeId,
        note: crate::notes::Sidenote,
        previous_note: Option<crate::notes::Sidenote>,
    },
    RemoveSidenote {
        node_id: NodeId,
        note_id: NodeId,
        previous_note: Option<crate::notes::Sidenote>,
    },
    SetParagraphTable {
        node_id: NodeId,
        table: Option<crate::model::TableBlock>,
        previous_table: Option<crate::model::TableBlock>,
    },
    SetParagraphImage {
        node_id: NodeId,
        image: Option<crate::model::ImageAttachment>,
        previous_image: Option<crate::model::ImageAttachment>,
    },
    SetParagraphOverrides {
        node_id: NodeId,
        overrides: Option<crate::overrides::LayoutLockOverrides>,
        previous_overrides: Option<crate::overrides::LayoutLockOverrides>,
    },
}

/// Byte index of the `char_idx`-th character of `s` (or `s.len()` past the end).
fn char_to_byte(s: &str, char_idx: usize) -> usize {
    s.char_indices()
        .nth(char_idx)
        .map(|(b, _)| b)
        .unwrap_or(s.len())
}

fn find_flow_mut<'a>(
    doc: &'a mut DocumentRoot,
    section_id: &NodeId,
    flow_id: &FlowId,
) -> Result<&'a mut Flow, ModelError> {
    let sec = doc
        .sections
        .iter_mut()
        .find(|s| s.id == *section_id)
        .ok_or_else(|| ModelError::NodeNotFound(section_id.to_string()))?;
    sec.flows
        .iter_mut()
        .find(|f| f.id == *flow_id)
        .ok_or_else(|| ModelError::FlowNotFound(flow_id.0.clone()))
}

impl AtomicOperation {
    /// The syntactic inverse of this operation.
    ///
    /// Prefer [`AtomicOperation::apply_with_inverse`], which returns the inverse
    /// of what was *actually* applied (clamped offsets, the paragraph that was
    /// really removed, ...).
    pub fn invert(&self) -> Self {
        match self {
            AtomicOperation::InsertText {
                node_id,
                char_offset,
                text,
            } => AtomicOperation::DeleteText {
                node_id: *node_id,
                char_offset: *char_offset,
                deleted_text: text.clone(),
                deleted_spans: Vec::new(),
            },
            AtomicOperation::InsertFormattedText {
                node_id,
                char_offset,
                text,
                spans,
            } => AtomicOperation::DeleteText {
                node_id: *node_id,
                char_offset: *char_offset,
                deleted_text: text.clone(),
                deleted_spans: spans.clone(),
            },
            AtomicOperation::DeleteText {
                node_id,
                char_offset,
                deleted_text,
                deleted_spans,
            } => AtomicOperation::InsertFormattedText {
                node_id: *node_id,
                char_offset: *char_offset,
                text: deleted_text.clone(),
                spans: deleted_spans.clone(),
            },
            AtomicOperation::InsertParagraph {
                section_id,
                flow_id,
                paragraph,
            } => AtomicOperation::DeleteParagraph {
                section_id: *section_id,
                flow_id: flow_id.clone(),
                paragraph: paragraph.clone(),
            },
            AtomicOperation::DeleteParagraph {
                section_id,
                flow_id,
                paragraph,
            } => AtomicOperation::InsertParagraph {
                section_id: *section_id,
                flow_id: flow_id.clone(),
                paragraph: paragraph.clone(),
            },
            AtomicOperation::FormatTextRange {
                node_id,
                start,
                end,
                previous_spans,
                ..
            } => AtomicOperation::ReplaceSpansInRange {
                node_id: *node_id,
                start: *start,
                end: *end,
                spans: previous_spans.clone(),
                previous_spans: Vec::new(),
            },
            AtomicOperation::ReplaceSpansInRange {
                node_id,
                start,
                end,
                spans,
                previous_spans,
            } => AtomicOperation::ReplaceSpansInRange {
                node_id: *node_id,
                start: *start,
                end: *end,
                spans: previous_spans.clone(),
                previous_spans: spans.clone(),
            },
            AtomicOperation::SetParagraphStyle {
                node_id,
                new_style_id,
                old_style_id,
            } => AtomicOperation::SetParagraphStyle {
                node_id: *node_id,
                new_style_id: old_style_id.clone(),
                old_style_id: new_style_id.clone(),
            },
            AtomicOperation::SetParagraphPatches {
                node_id,
                patches,
                previous_patches,
            } => AtomicOperation::SetParagraphPatches {
                node_id: *node_id,
                patches: previous_patches.clone(),
                previous_patches: patches.clone(),
            },
            AtomicOperation::SplitParagraph {
                section_id,
                flow_id,
                node_id,
                new_paragraph,
                ..
            } => AtomicOperation::MergeParagraphs {
                section_id: *section_id,
                flow_id: flow_id.clone(),
                first_node_id: *node_id,
                merged_paragraph: new_paragraph.clone(),
            },
            AtomicOperation::MergeParagraphs {
                section_id,
                flow_id,
                first_node_id,
                merged_paragraph,
            } => AtomicOperation::SplitParagraph {
                section_id: *section_id,
                flow_id: flow_id.clone(),
                node_id: *first_node_id,
                split_char_offset: 0,
                new_paragraph: merged_paragraph.clone(),
            },
            AtomicOperation::SetParagraphStyleDefinition {
                style,
                previous_style,
            } => match previous_style {
                Some(prev) => AtomicOperation::SetParagraphStyleDefinition {
                    style: prev.clone(),
                    previous_style: Some(style.clone()),
                },
                None => AtomicOperation::RemoveParagraphStyleDefinition {
                    style_id: style.id.clone(),
                    previous_style: Some(style.clone()),
                },
            },
            AtomicOperation::SetCharacterStyleDefinition {
                style,
                previous_style,
            } => match previous_style {
                Some(prev) => AtomicOperation::SetCharacterStyleDefinition {
                    style: prev.clone(),
                    previous_style: Some(style.clone()),
                },
                None => AtomicOperation::RemoveCharacterStyleDefinition {
                    style_id: style.id.clone(),
                    previous_style: Some(style.clone()),
                },
            },
            AtomicOperation::RemoveParagraphStyleDefinition {
                style_id,
                previous_style,
            } => match previous_style {
                Some(prev) => AtomicOperation::SetParagraphStyleDefinition {
                    style: prev.clone(),
                    previous_style: None,
                },
                None => AtomicOperation::RemoveParagraphStyleDefinition {
                    style_id: style_id.clone(),
                    previous_style: None,
                },
            },
            AtomicOperation::RemoveCharacterStyleDefinition {
                style_id,
                previous_style,
            } => match previous_style {
                Some(prev) => AtomicOperation::SetCharacterStyleDefinition {
                    style: prev.clone(),
                    previous_style: None,
                },
                None => AtomicOperation::RemoveCharacterStyleDefinition {
                    style_id: style_id.clone(),
                    previous_style: None,
                },
            },
            AtomicOperation::UpsertInlineNote {
                node_id,
                note,
                previous_note,
            } => match previous_note {
                Some(prev) => AtomicOperation::UpsertInlineNote {
                    node_id: *node_id,
                    note: prev.clone(),
                    previous_note: Some(note.clone()),
                },
                None => AtomicOperation::RemoveInlineNote {
                    node_id: *node_id,
                    note_id: note.id,
                    previous_note: Some(note.clone()),
                },
            },
            AtomicOperation::RemoveInlineNote {
                node_id,
                note_id,
                previous_note,
            } => match previous_note {
                Some(prev) => AtomicOperation::UpsertInlineNote {
                    node_id: *node_id,
                    note: prev.clone(),
                    previous_note: None,
                },
                None => AtomicOperation::RemoveInlineNote {
                    node_id: *node_id,
                    note_id: *note_id,
                    previous_note: None,
                },
            },
            AtomicOperation::UpsertSidenote {
                node_id,
                note,
                previous_note,
            } => match previous_note {
                Some(prev) => AtomicOperation::UpsertSidenote {
                    node_id: *node_id,
                    note: prev.clone(),
                    previous_note: Some(note.clone()),
                },
                None => AtomicOperation::RemoveSidenote {
                    node_id: *node_id,
                    note_id: note.id,
                    previous_note: Some(note.clone()),
                },
            },
            AtomicOperation::RemoveSidenote {
                node_id,
                note_id,
                previous_note,
            } => match previous_note {
                Some(prev) => AtomicOperation::UpsertSidenote {
                    node_id: *node_id,
                    note: prev.clone(),
                    previous_note: None,
                },
                None => AtomicOperation::RemoveSidenote {
                    node_id: *node_id,
                    note_id: *note_id,
                    previous_note: None,
                },
            },
            AtomicOperation::SetParagraphTable {
                node_id,
                table,
                previous_table,
            } => AtomicOperation::SetParagraphTable {
                node_id: *node_id,
                table: previous_table.clone(),
                previous_table: table.clone(),
            },
            AtomicOperation::SetParagraphImage {
                node_id,
                image,
                previous_image,
            } => AtomicOperation::SetParagraphImage {
                node_id: *node_id,
                image: previous_image.clone(),
                previous_image: image.clone(),
            },
            AtomicOperation::SetParagraphOverrides {
                node_id,
                overrides,
                previous_overrides,
            } => AtomicOperation::SetParagraphOverrides {
                node_id: *node_id,
                overrides: previous_overrides.clone(),
                previous_overrides: overrides.clone(),
            },
        }
    }

    pub fn apply(&self, doc: &mut DocumentRoot) -> Result<(), ModelError> {
        self.apply_with_inverse(doc).map(|_| ())
    }

    /// Applies the operation and returns the operation that exactly undoes it.
    ///
    /// On error the document is left unchanged.
    pub fn apply_with_inverse(&self, doc: &mut DocumentRoot) -> Result<Self, ModelError> {
        match self {
            AtomicOperation::InsertText {
                node_id,
                char_offset,
                text,
            } => {
                let p = doc
                    .find_paragraph_mut(*node_id)
                    .ok_or_else(|| ModelError::NodeNotFound(node_id.to_string()))?;
                let norm_text = HebrewNormalizer::normalize(text);
                let total_chars = p.text.chars().count();
                let offset = (*char_offset).min(total_chars);
                let byte = char_to_byte(&p.text, offset);
                p.text.insert_str(byte, &norm_text);
                let ins_chars = norm_text.chars().count();
                p.spans = crate::spans::insert_range(&p.spans, offset, ins_chars, &[], total_chars);
                crate::notes::relocate_notes_on_insert(
                    *node_id,
                    &mut p.inline_notes,
                    &mut p.sidenotes,
                    offset,
                    ins_chars,
                );
                Ok(AtomicOperation::DeleteText {
                    node_id: *node_id,
                    char_offset: offset,
                    deleted_text: norm_text,
                    deleted_spans: Vec::new(),
                })
            }
            AtomicOperation::InsertFormattedText {
                node_id,
                char_offset,
                text,
                spans,
            } => {
                let p = doc
                    .find_paragraph_mut(*node_id)
                    .ok_or_else(|| ModelError::NodeNotFound(node_id.to_string()))?;
                let norm_text = HebrewNormalizer::normalize(text);
                let total_chars = p.text.chars().count();
                let offset = (*char_offset).min(total_chars);
                let byte = char_to_byte(&p.text, offset);
                p.text.insert_str(byte, &norm_text);
                let ins_chars = norm_text.chars().count();
                p.spans =
                    crate::spans::insert_range(&p.spans, offset, ins_chars, spans, total_chars);
                crate::notes::relocate_notes_on_insert(
                    *node_id,
                    &mut p.inline_notes,
                    &mut p.sidenotes,
                    offset,
                    ins_chars,
                );
                Ok(AtomicOperation::DeleteText {
                    node_id: *node_id,
                    char_offset: offset,
                    deleted_text: norm_text,
                    deleted_spans: spans.clone(),
                })
            }
            AtomicOperation::DeleteText {
                node_id,
                char_offset,
                deleted_text,
                ..
            } => {
                let p = doc
                    .find_paragraph_mut(*node_id)
                    .ok_or_else(|| ModelError::NodeNotFound(node_id.to_string()))?;
                let norm_deleted = HebrewNormalizer::normalize(deleted_text);
                let del_len = norm_deleted.chars().count();
                let total_len = p.text.chars().count();
                if del_len > total_len {
                    return Err(ModelError::InvalidTransaction(format!(
                        "cannot delete {} characters from a paragraph of {}",
                        del_len, total_len
                    )));
                }
                let start = (*char_offset).min(total_len - del_len);
                let start_byte = char_to_byte(&p.text, start);
                let end_byte = start_byte + norm_deleted.len();
                if p.text.get(start_byte..end_byte) != Some(norm_deleted.as_str()) {
                    return Err(ModelError::InvalidTransaction(format!(
                        "text at offset {} of paragraph {} does not match the text to delete",
                        start, node_id
                    )));
                }
                let captured_spans = crate::spans::spans_in_range(&p.spans, start, start + del_len);
                p.text.replace_range(start_byte..end_byte, "");
                p.spans = crate::spans::remove_range(&p.spans, start, start + del_len, total_len);
                crate::notes::relocate_notes_on_delete(
                    *node_id,
                    &mut p.inline_notes,
                    &mut p.sidenotes,
                    start,
                    start + del_len,
                );
                Ok(AtomicOperation::InsertFormattedText {
                    node_id: *node_id,
                    char_offset: start,
                    text: norm_deleted,
                    spans: captured_spans,
                })
            }
            AtomicOperation::InsertParagraph {
                section_id,
                flow_id,
                paragraph,
            } => {
                if doc.find_paragraph(paragraph.id).is_some() {
                    return Err(ModelError::InvalidTransaction(format!(
                        "paragraph {} already exists",
                        paragraph.id
                    )));
                }
                let flow = find_flow_mut(doc, section_id, flow_id)?;
                flow.add_paragraph(paragraph.clone());
                Ok(AtomicOperation::DeleteParagraph {
                    section_id: *section_id,
                    flow_id: flow_id.clone(),
                    paragraph: paragraph.clone(),
                })
            }
            AtomicOperation::DeleteParagraph {
                section_id,
                flow_id,
                paragraph,
            } => {
                let flow = find_flow_mut(doc, section_id, flow_id)?;
                let pos = flow
                    .paragraphs
                    .iter()
                    .position(|p| p.id == paragraph.id)
                    .ok_or_else(|| ModelError::NodeNotFound(paragraph.id.to_string()))?;
                let removed = flow.paragraphs.remove(pos);
                Ok(AtomicOperation::InsertParagraph {
                    section_id: *section_id,
                    flow_id: flow_id.clone(),
                    paragraph: removed,
                })
            }
            AtomicOperation::FormatTextRange {
                node_id,
                start,
                end,
                format,
                ..
            } => {
                let p = doc
                    .find_paragraph_mut(*node_id)
                    .ok_or_else(|| ModelError::NodeNotFound(node_id.to_string()))?;
                let total_chars = p.text.chars().count();
                let s = (*start).min(total_chars);
                let e = (*end).min(total_chars);
                let prev_spans = crate::spans::spans_in_range(&p.spans, s, e);
                p.format_range(s, e, format.clone());
                Ok(AtomicOperation::ReplaceSpansInRange {
                    node_id: *node_id,
                    start: s,
                    end: e,
                    spans: prev_spans,
                    previous_spans: crate::spans::spans_in_range(&p.spans, s, e),
                })
            }
            AtomicOperation::ReplaceSpansInRange {
                node_id,
                start,
                end,
                spans,
                ..
            } => {
                let p = doc
                    .find_paragraph_mut(*node_id)
                    .ok_or_else(|| ModelError::NodeNotFound(node_id.to_string()))?;
                let total_chars = p.text.chars().count();
                let s = (*start).min(total_chars);
                let e = (*end).min(total_chars);
                let current_spans = crate::spans::spans_in_range(&p.spans, s, e);
                p.clear_formatting_range(s, e);
                let mut new_spans = p.spans.clone();
                for span in spans {
                    let sp_s = (s + span.start).min(e);
                    let sp_e = (s + span.end).min(e);
                    if sp_s < sp_e && !span.format.is_empty() {
                        new_spans.push(crate::spans::TextSpan::new(
                            sp_s,
                            sp_e,
                            span.format.clone(),
                        ));
                    }
                }
                p.spans = crate::spans::normalize_spans(new_spans, total_chars);
                Ok(AtomicOperation::ReplaceSpansInRange {
                    node_id: *node_id,
                    start: s,
                    end: e,
                    spans: current_spans,
                    previous_spans: spans.clone(),
                })
            }
            AtomicOperation::SetParagraphStyle {
                node_id,
                new_style_id,
                ..
            } => {
                let p = doc
                    .find_paragraph_mut(*node_id)
                    .ok_or_else(|| ModelError::NodeNotFound(node_id.to_string()))?;
                let actual_old = p.style_id.clone();
                p.style_id = new_style_id.clone();
                Ok(AtomicOperation::SetParagraphStyle {
                    node_id: *node_id,
                    new_style_id: actual_old,
                    old_style_id: new_style_id.clone(),
                })
            }
            AtomicOperation::SetParagraphPatches {
                node_id, patches, ..
            } => {
                let p = doc
                    .find_paragraph_mut(*node_id)
                    .ok_or_else(|| ModelError::NodeNotFound(node_id.to_string()))?;
                let previous = p.style_patches.clone();
                p.style_patches = patches.clone();
                Ok(AtomicOperation::SetParagraphPatches {
                    node_id: *node_id,
                    patches: previous,
                    previous_patches: patches.clone(),
                })
            }
            AtomicOperation::SplitParagraph {
                section_id,
                flow_id,
                node_id,
                split_char_offset,
                new_paragraph,
            } => {
                let flow = find_flow_mut(doc, section_id, flow_id)?;
                let pos = flow
                    .paragraphs
                    .iter()
                    .position(|p| p.id == *node_id)
                    .ok_or_else(|| ModelError::NodeNotFound(node_id.to_string()))?;
                let p = &mut flow.paragraphs[pos];
                let total_chars = p.text.chars().count();
                let split_pt = (*split_char_offset).min(total_chars);
                let split_byte = char_to_byte(&p.text, split_pt);
                let trailing_text = p.text[split_byte..].to_string();
                p.text.truncate(split_byte);

                let trailing_spans = crate::spans::spans_in_range(&p.spans, split_pt, total_chars);
                p.spans = crate::spans::remove_range(&p.spans, split_pt, total_chars, total_chars);

                let mut second_para = new_paragraph.clone();
                second_para.text = trailing_text;
                second_para.spans = trailing_spans;
                crate::notes::split_notes_at(
                    p.id,
                    second_para.id,
                    &mut p.inline_notes,
                    &mut p.sidenotes,
                    &mut second_para.inline_notes,
                    &mut second_para.sidenotes,
                    split_pt,
                );

                flow.paragraphs.insert(pos + 1, second_para.clone());
                flow.rebuild_index();

                Ok(AtomicOperation::MergeParagraphs {
                    section_id: *section_id,
                    flow_id: flow_id.clone(),
                    first_node_id: *node_id,
                    merged_paragraph: second_para,
                })
            }
            AtomicOperation::MergeParagraphs {
                section_id,
                flow_id,
                first_node_id,
                merged_paragraph,
            } => {
                let flow = find_flow_mut(doc, section_id, flow_id)?;
                let pos = flow
                    .paragraphs
                    .iter()
                    .position(|p| p.id == *first_node_id)
                    .ok_or_else(|| ModelError::NodeNotFound(first_node_id.to_string()))?;
                if pos + 1 >= flow.paragraphs.len() {
                    return Err(ModelError::InvalidTransaction(format!(
                        "no subsequent paragraph to merge into {}",
                        first_node_id
                    )));
                }
                if flow.paragraphs[pos + 1].id != merged_paragraph.id {
                    return Err(ModelError::InvalidTransaction(format!(
                        "subsequent paragraph {} does not match expected {}",
                        flow.paragraphs[pos + 1].id,
                        merged_paragraph.id
                    )));
                }
                let second = flow.paragraphs.remove(pos + 1);
                let first = &mut flow.paragraphs[pos];
                let split_offset = first.text.chars().count();
                first.text.push_str(&second.text);
                for sp in &second.spans {
                    first.spans.push(crate::spans::TextSpan::new(
                        split_offset + sp.start,
                        split_offset + sp.end,
                        sp.format.clone(),
                    ));
                }
                first.spans = crate::spans::normalize_spans(
                    std::mem::take(&mut first.spans),
                    first.text.chars().count(),
                );
                crate::notes::merge_notes(
                    first.id,
                    split_offset,
                    &mut first.inline_notes,
                    &mut first.sidenotes,
                    &second.inline_notes,
                    &second.sidenotes,
                );
                flow.rebuild_index();

                Ok(AtomicOperation::SplitParagraph {
                    section_id: *section_id,
                    flow_id: flow_id.clone(),
                    node_id: *first_node_id,
                    split_char_offset: split_offset,
                    new_paragraph: second,
                })
            }
            AtomicOperation::SetParagraphStyleDefinition { style, .. } => {
                if let Some(pos) = doc.paragraph_styles.iter().position(|s| s.id == style.id) {
                    let prev = doc.paragraph_styles[pos].clone();
                    doc.paragraph_styles[pos] = style.clone();
                    Ok(AtomicOperation::SetParagraphStyleDefinition {
                        style: prev,
                        previous_style: Some(style.clone()),
                    })
                } else {
                    doc.paragraph_styles.push(style.clone());
                    Ok(AtomicOperation::SetParagraphStyleDefinition {
                        style: style.clone(),
                        previous_style: None,
                    })
                }
            }
            AtomicOperation::SetCharacterStyleDefinition { style, .. } => {
                if let Some(pos) = doc.character_styles.iter().position(|s| s.id == style.id) {
                    let prev = doc.character_styles[pos].clone();
                    doc.character_styles[pos] = style.clone();
                    Ok(AtomicOperation::SetCharacterStyleDefinition {
                        style: prev,
                        previous_style: Some(style.clone()),
                    })
                } else {
                    doc.character_styles.push(style.clone());
                    Ok(AtomicOperation::SetCharacterStyleDefinition {
                        style: style.clone(),
                        previous_style: None,
                    })
                }
            }
            AtomicOperation::RemoveParagraphStyleDefinition { style_id, .. } => {
                if let Some(pos) = doc.paragraph_styles.iter().position(|s| s.id == *style_id) {
                    let removed = doc.paragraph_styles.remove(pos);
                    Ok(AtomicOperation::RemoveParagraphStyleDefinition {
                        style_id: style_id.clone(),
                        previous_style: Some(removed),
                    })
                } else {
                    Ok(AtomicOperation::RemoveParagraphStyleDefinition {
                        style_id: style_id.clone(),
                        previous_style: None,
                    })
                }
            }
            AtomicOperation::RemoveCharacterStyleDefinition { style_id, .. } => {
                if let Some(pos) = doc.character_styles.iter().position(|s| s.id == *style_id) {
                    let removed = doc.character_styles.remove(pos);
                    Ok(AtomicOperation::RemoveCharacterStyleDefinition {
                        style_id: style_id.clone(),
                        previous_style: Some(removed),
                    })
                } else {
                    Ok(AtomicOperation::RemoveCharacterStyleDefinition {
                        style_id: style_id.clone(),
                        previous_style: None,
                    })
                }
            }
            AtomicOperation::UpsertInlineNote { node_id, note, .. } => {
                let p = doc
                    .find_paragraph_mut(*node_id)
                    .ok_or_else(|| ModelError::NodeNotFound(node_id.to_string()))?;
                if let Some(pos) = p.inline_notes.iter().position(|n| n.id == note.id) {
                    let prev = p.inline_notes[pos].clone();
                    p.inline_notes[pos] = note.clone();
                    Ok(AtomicOperation::UpsertInlineNote {
                        node_id: *node_id,
                        note: prev,
                        previous_note: Some(note.clone()),
                    })
                } else {
                    p.inline_notes.push(note.clone());
                    Ok(AtomicOperation::RemoveInlineNote {
                        node_id: *node_id,
                        note_id: note.id,
                        previous_note: Some(note.clone()),
                    })
                }
            }
            AtomicOperation::RemoveInlineNote {
                node_id, note_id, ..
            } => {
                let p = doc
                    .find_paragraph_mut(*node_id)
                    .ok_or_else(|| ModelError::NodeNotFound(node_id.to_string()))?;
                let pos = p
                    .inline_notes
                    .iter()
                    .position(|n| n.id == *note_id)
                    .ok_or_else(|| ModelError::NodeNotFound(note_id.to_string()))?;
                let removed = p.inline_notes.remove(pos);
                Ok(AtomicOperation::UpsertInlineNote {
                    node_id: *node_id,
                    note: removed,
                    previous_note: None,
                })
            }
            AtomicOperation::UpsertSidenote { node_id, note, .. } => {
                let p = doc
                    .find_paragraph_mut(*node_id)
                    .ok_or_else(|| ModelError::NodeNotFound(node_id.to_string()))?;
                if let Some(pos) = p.sidenotes.iter().position(|n| n.id == note.id) {
                    let prev = p.sidenotes[pos].clone();
                    p.sidenotes[pos] = note.clone();
                    Ok(AtomicOperation::UpsertSidenote {
                        node_id: *node_id,
                        note: prev,
                        previous_note: Some(note.clone()),
                    })
                } else {
                    p.sidenotes.push(note.clone());
                    Ok(AtomicOperation::RemoveSidenote {
                        node_id: *node_id,
                        note_id: note.id,
                        previous_note: Some(note.clone()),
                    })
                }
            }
            AtomicOperation::RemoveSidenote {
                node_id, note_id, ..
            } => {
                let p = doc
                    .find_paragraph_mut(*node_id)
                    .ok_or_else(|| ModelError::NodeNotFound(node_id.to_string()))?;
                let pos = p
                    .sidenotes
                    .iter()
                    .position(|n| n.id == *note_id)
                    .ok_or_else(|| ModelError::NodeNotFound(note_id.to_string()))?;
                let removed = p.sidenotes.remove(pos);
                Ok(AtomicOperation::UpsertSidenote {
                    node_id: *node_id,
                    note: removed,
                    previous_note: None,
                })
            }
            AtomicOperation::SetParagraphTable { node_id, table, .. } => {
                let p = doc
                    .find_paragraph_mut(*node_id)
                    .ok_or_else(|| ModelError::NodeNotFound(node_id.to_string()))?;
                let prev = p.table.clone();
                p.table = table.clone();
                Ok(AtomicOperation::SetParagraphTable {
                    node_id: *node_id,
                    table: prev,
                    previous_table: table.clone(),
                })
            }
            AtomicOperation::SetParagraphImage { node_id, image, .. } => {
                let p = doc
                    .find_paragraph_mut(*node_id)
                    .ok_or_else(|| ModelError::NodeNotFound(node_id.to_string()))?;
                let prev = p.image.clone();
                p.image = image.clone();
                Ok(AtomicOperation::SetParagraphImage {
                    node_id: *node_id,
                    image: prev,
                    previous_image: image.clone(),
                })
            }
            AtomicOperation::SetParagraphOverrides {
                node_id, overrides, ..
            } => {
                let p = doc
                    .find_paragraph_mut(*node_id)
                    .ok_or_else(|| ModelError::NodeNotFound(node_id.to_string()))?;
                let prev = p.overrides.clone();
                p.overrides = overrides.clone();
                Ok(AtomicOperation::SetParagraphOverrides {
                    node_id: *node_id,
                    overrides: prev,
                    previous_overrides: overrides.clone(),
                })
            }
        }
    }

    /// Returns the primary paragraph `NodeId` touched by this operation, if any.
    pub fn affected_node_id(&self) -> Option<NodeId> {
        match self {
            AtomicOperation::InsertText { node_id, .. }
            | AtomicOperation::InsertFormattedText { node_id, .. }
            | AtomicOperation::DeleteText { node_id, .. }
            | AtomicOperation::FormatTextRange { node_id, .. }
            | AtomicOperation::ReplaceSpansInRange { node_id, .. }
            | AtomicOperation::SetParagraphStyle { node_id, .. }
            | AtomicOperation::SetParagraphPatches { node_id, .. }
            | AtomicOperation::SplitParagraph { node_id, .. }
            | AtomicOperation::UpsertInlineNote { node_id, .. }
            | AtomicOperation::RemoveInlineNote { node_id, .. }
            | AtomicOperation::UpsertSidenote { node_id, .. }
            | AtomicOperation::RemoveSidenote { node_id, .. }
            | AtomicOperation::SetParagraphTable { node_id, .. }
            | AtomicOperation::SetParagraphImage { node_id, .. }
            | AtomicOperation::SetParagraphOverrides { node_id, .. } => Some(*node_id),
            AtomicOperation::InsertParagraph { paragraph, .. }
            | AtomicOperation::DeleteParagraph { paragraph, .. } => Some(paragraph.id),
            AtomicOperation::MergeParagraphs { first_node_id, .. } => Some(*first_node_id),
            AtomicOperation::SetParagraphStyleDefinition { .. }
            | AtomicOperation::SetCharacterStyleDefinition { .. }
            | AtomicOperation::RemoveParagraphStyleDefinition { .. }
            | AtomicOperation::RemoveCharacterStyleDefinition { .. } => None,
        }
    }
}

/// A compound atomic transaction containing multiple ordered operations.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct CompoundTransaction {
    pub description: String,
    pub operations: Vec<AtomicOperation>,
}

const UNDO_PREFIX: &str = "Undo: ";

fn inverse_description(description: &str) -> String {
    match description.strip_prefix(UNDO_PREFIX) {
        Some(original) => original.to_string(),
        None => format!("{}{}", UNDO_PREFIX, description),
    }
}

impl CompoundTransaction {
    pub fn new(description: impl Into<String>) -> Self {
        Self {
            description: description.into(),
            operations: Vec::new(),
        }
    }

    pub fn push(&mut self, op: AtomicOperation) {
        self.operations.push(op);
    }

    pub fn invert(&self) -> Self {
        let inverted_ops: Vec<AtomicOperation> =
            self.operations.iter().rev().map(|op| op.invert()).collect();

        Self {
            description: format!("{}{}", UNDO_PREFIX, self.description),
            operations: inverted_ops,
        }
    }

    /// Applies all operations atomically. If operation N fails, rolls back
    /// operations 0..N-1 by applying their exact inverses in reverse order.
    pub fn apply(&self, doc: &mut DocumentRoot) -> Result<(), ModelError> {
        self.apply_recording(doc).map(|_| ())
    }

    /// Applies all operations atomically and returns the transaction that
    /// exactly undoes them. On error the document is restored and nothing is
    /// returned.
    pub fn apply_recording(&self, doc: &mut DocumentRoot) -> Result<Self, ModelError> {
        let mut inverses = Vec::with_capacity(self.operations.len());
        for op in &self.operations {
            match op.apply_with_inverse(doc) {
                Ok(inverse) => inverses.push(inverse),
                Err(e) => {
                    for inverse in inverses.iter().rev() {
                        if let Err(rollback_err) = inverse.apply(doc) {
                            // Exact inverses of applied operations cannot fail
                            // on the state they produced; report loudly if they do.
                            log::error!(
                                "rollback of '{}' failed: {}",
                                self.description,
                                rollback_err
                            );
                        }
                    }
                    return Err(e);
                }
            }
        }
        inverses.reverse();
        Ok(Self {
            description: inverse_description(&self.description),
            operations: inverses,
        })
    }
}

/// Robust Undo/Redo stack for the document.
#[derive(Debug, Clone, Default)]
pub struct TransactionStack {
    undo_stack: VecDeque<CompoundTransaction>,
    redo_stack: VecDeque<CompoundTransaction>,
    /// Maximum number of undo entries. 0 = unlimited.
    max_history: usize,
    last_coalesce_ms: u64,
}

impl TransactionStack {
    pub fn new(max_history: usize) -> Self {
        Self {
            undo_stack: VecDeque::new(),
            redo_stack: VecDeque::new(),
            max_history,
            last_coalesce_ms: 0,
        }
    }

    pub fn clear(&mut self) {
        self.undo_stack.clear();
        self.redo_stack.clear();
        self.last_coalesce_ms = 0;
    }

    pub fn can_undo(&self) -> bool {
        !self.undo_stack.is_empty()
    }

    pub fn can_redo(&self) -> bool {
        !self.redo_stack.is_empty()
    }

    fn push_undo(&mut self, inverse: CompoundTransaction) {
        self.undo_stack.push_back(inverse);
        // Evict oldest entries when exceeding max_history (0 = unlimited)
        if self.max_history > 0 && self.undo_stack.len() > self.max_history {
            self.undo_stack.pop_front();
        }
    }

    pub fn apply(
        &mut self,
        tx: CompoundTransaction,
        doc: &mut DocumentRoot,
    ) -> Result<(), ModelError> {
        let inverse = tx.apply_recording(doc)?;
        if !tx.operations.is_empty() {
            self.push_undo(inverse);
            self.redo_stack.clear();
            self.last_coalesce_ms = 0;
        }
        Ok(())
    }

    /// Applies `tx` and coalesces consecutive single-paragraph typing (`InsertText`)
    /// within `coalesce_window_ms` into a single undo entry.
    pub fn apply_coalesced(
        &mut self,
        tx: CompoundTransaction,
        doc: &mut DocumentRoot,
        now_ms: u64,
        coalesce_window_ms: u64,
    ) -> Result<(), ModelError> {
        let inverse = tx.apply_recording(doc)?;
        if tx.operations.is_empty() {
            return Ok(());
        }
        self.redo_stack.clear();
        let can_merge = now_ms.saturating_sub(self.last_coalesce_ms) <= coalesce_window_ms
            && inverse.operations.len() == 1
            && self
                .undo_stack
                .back()
                .is_some_and(|prev| prev.operations.len() == 1);
        if can_merge {
            if let Some(prev_inv) = self.undo_stack.back_mut() {
                if let (
                    Some(AtomicOperation::DeleteText {
                        node_id: p_nid,
                        char_offset: p_off,
                        deleted_text: p_txt,
                        deleted_spans: p_sp,
                    }),
                    Some(AtomicOperation::DeleteText {
                        node_id: c_nid,
                        char_offset: c_off,
                        deleted_text: c_txt,
                        deleted_spans: c_sp,
                    }),
                ) = (prev_inv.operations.first_mut(), inverse.operations.first())
                {
                    let prev_char_len = p_txt.chars().count();
                    if p_nid == c_nid
                        && p_sp.is_empty()
                        && c_sp.is_empty()
                        && *c_off == *p_off + prev_char_len
                    {
                        p_txt.push_str(c_txt);
                        self.last_coalesce_ms = now_ms;
                        return Ok(());
                    }
                }
            }
        }
        self.push_undo(inverse);
        self.last_coalesce_ms = now_ms;
        Ok(())
    }

    /// Undo the last transaction. The entry stays on the stack if undo fails.
    pub fn undo(&mut self, doc: &mut DocumentRoot) -> Result<(), ModelError> {
        let inverse = self
            .undo_stack
            .pop_back()
            .ok_or(ModelError::UndoStackEmpty)?;
        match inverse.apply_recording(doc) {
            Ok(redo_tx) => {
                self.redo_stack.push_back(redo_tx);
                Ok(())
            }
            Err(e) => {
                self.undo_stack.push_back(inverse);
                Err(e)
            }
        }
    }

    /// Redo the last undone transaction. The entry stays on the stack if redo fails.
    pub fn redo(&mut self, doc: &mut DocumentRoot) -> Result<(), ModelError> {
        let redo_tx = self
            .redo_stack
            .pop_back()
            .ok_or(ModelError::RedoStackEmpty)?;
        match redo_tx.apply_recording(doc) {
            Ok(inverse) => {
                self.push_undo(inverse);
                Ok(())
            }
            Err(e) => {
                self.redo_stack.push_back(redo_tx);
                Err(e)
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::id::FractionalIndex;

    #[test]
    fn test_transaction_apply_and_undo_redo() {
        let mut doc = DocumentRoot::new("ספר בדיקה");
        let sec_id = doc.sections[0].id;

        let p1 = ParagraphNode::new(
            FractionalIndex::initial(),
            "default-body",
            "בראשית ברא אלהים",
        );
        let p1_id = p1.id;

        let mut tx1 = CompoundTransaction::new("הוספת פסקה");
        tx1.push(AtomicOperation::InsertParagraph {
            section_id: sec_id,
            flow_id: FlowId::main(),
            paragraph: p1,
        });

        let mut stack = TransactionStack::new(100);
        stack.apply(tx1, &mut doc).unwrap();

        assert_eq!(doc.sections[0].flows[0].paragraphs.len(), 1);
        assert_eq!(doc.find_paragraph(p1_id).unwrap().text, "בראשית ברא אלהים");

        // Insert text
        let mut tx2 = CompoundTransaction::new("הוספת מילים");
        tx2.push(AtomicOperation::InsertText {
            node_id: p1_id,
            char_offset: 17,
            text: " את השמים ואת הארץ".to_string(),
        });
        stack.apply(tx2, &mut doc).unwrap();

        assert_eq!(
            doc.find_paragraph(p1_id).unwrap().text,
            "בראשית ברא אלהים את השמים ואת הארץ"
        );

        // Undo text insert
        stack.undo(&mut doc).unwrap();
        assert_eq!(doc.find_paragraph(p1_id).unwrap().text, "בראשית ברא אלהים");

        // Redo text insert
        stack.redo(&mut doc).unwrap();
        assert_eq!(
            doc.find_paragraph(p1_id).unwrap().text,
            "בראשית ברא אלהים את השמים ואת הארץ"
        );

        // Undo both
        stack.undo(&mut doc).unwrap();
        stack.undo(&mut doc).unwrap();
        assert_eq!(doc.sections[0].flows[0].paragraphs.len(), 0);

        // Redo paragraph creation
        stack.redo(&mut doc).unwrap();
        assert_eq!(doc.sections[0].flows[0].paragraphs.len(), 1);
    }

    #[test]
    fn test_transaction_undo_empty_stack() {
        let mut root = DocumentRoot::new("test");
        let mut stack = TransactionStack::new(100);
        let result = stack.undo(&mut root);
        assert!(result.is_err(), "Undo on empty stack must return error");
    }

    #[test]
    fn test_transaction_redo_empty_stack() {
        let mut root = DocumentRoot::new("test");
        let mut stack = TransactionStack::new(100);
        let result = stack.redo(&mut root);
        assert!(result.is_err(), "Redo on empty stack must return error");
    }

    fn doc_with_paragraph(text: &str) -> (DocumentRoot, NodeId, NodeId) {
        let mut doc = DocumentRoot::new("test");
        let sec_id = doc.sections[0].id;
        let p = ParagraphNode::new(FractionalIndex::initial(), "default-body", text);
        let pid = p.id;
        doc.sections[0].main_flow_mut().unwrap().add_paragraph(p);
        (doc, sec_id, pid)
    }

    /// Regression: deleting a paragraph that is not in the flow used to
    /// succeed, and undoing it then inserted a phantom paragraph.
    #[test]
    fn delete_missing_paragraph_is_an_error() {
        let (mut doc, sec_id, _) = doc_with_paragraph("שלום");
        let before = doc.clone();
        let ghost = ParagraphNode::new(FractionalIndex::new("z"), "default-body", "רוח");
        let mut tx = CompoundTransaction::new("delete ghost");
        tx.push(AtomicOperation::DeleteParagraph {
            section_id: sec_id,
            flow_id: FlowId::main(),
            paragraph: ghost,
        });
        let mut stack = TransactionStack::new(10);
        assert!(stack.apply(tx, &mut doc).is_err());
        assert_eq!(doc, before);
        assert!(!stack.can_undo());
    }

    /// Regression: undo restored the paragraph copy carried by the operation
    /// instead of the paragraph that was actually deleted.
    #[test]
    fn undo_delete_paragraph_restores_actual_content() {
        let (mut doc, sec_id, pid) = doc_with_paragraph("הנוסח האמיתי");
        let before = doc.clone();
        let mut stale = doc.find_paragraph(pid).unwrap().clone();
        stale.text = "נוסח ישן".to_string();
        let mut tx = CompoundTransaction::new("delete");
        tx.push(AtomicOperation::DeleteParagraph {
            section_id: sec_id,
            flow_id: FlowId::main(),
            paragraph: stale,
        });
        let mut stack = TransactionStack::new(10);
        stack.apply(tx, &mut doc).unwrap();
        assert!(doc.find_paragraph(pid).is_none());
        stack.undo(&mut doc).unwrap();
        assert_eq!(doc, before);
        stack.redo(&mut doc).unwrap();
        assert!(doc.find_paragraph(pid).is_none());
    }

    /// Regression: DeleteText removed whatever happened to be at the offset,
    /// and undo then inserted the (different) text named by the operation.
    #[test]
    fn delete_text_must_match_document() {
        let (mut doc, _, pid) = doc_with_paragraph("אבגדה");
        let before = doc.clone();
        let mut tx = CompoundTransaction::new("bad delete");
        tx.push(AtomicOperation::DeleteText {
            node_id: pid,
            char_offset: 1,
            deleted_text: "XY".to_string(),
            deleted_spans: Vec::new(),
        });
        assert!(tx.apply(&mut doc).is_err());
        assert_eq!(doc, before);

        let mut too_long = CompoundTransaction::new("too long");
        too_long.push(AtomicOperation::DeleteText {
            node_id: pid,
            char_offset: 0,
            deleted_text: "אבגדהוז".to_string(),
            deleted_spans: Vec::new(),
        });
        assert!(too_long.apply(&mut doc).is_err());
        assert_eq!(doc, before);
    }

    #[test]
    fn duplicate_paragraph_insert_is_rejected() {
        let (mut doc, sec_id, pid) = doc_with_paragraph("אחד");
        let dup = doc.find_paragraph(pid).unwrap().clone();
        let mut tx = CompoundTransaction::new("dup");
        tx.push(AtomicOperation::InsertParagraph {
            section_id: sec_id,
            flow_id: FlowId::main(),
            paragraph: dup,
        });
        assert!(tx.apply(&mut doc).is_err());
        assert_eq!(doc.sections[0].flows[0].paragraphs.len(), 1);
    }

    #[test]
    fn failed_transaction_rolls_back_every_step() {
        let (mut doc, sec_id, pid) = doc_with_paragraph("שלום עולם");
        let before = doc.clone();
        let mut tx = CompoundTransaction::new("partial");
        tx.push(AtomicOperation::InsertText {
            node_id: pid,
            char_offset: 0,
            text: "א".to_string(),
        });
        tx.push(AtomicOperation::DeleteText {
            node_id: pid,
            char_offset: 1,
            deleted_text: "שלום".to_string(),
            deleted_spans: Vec::new(),
        });
        tx.push(AtomicOperation::InsertParagraph {
            section_id: sec_id,
            flow_id: FlowId::main(),
            paragraph: ParagraphNode::new(FractionalIndex::new("n"), "x", "חדש"),
        });
        tx.push(AtomicOperation::InsertText {
            node_id: NodeId::new(),
            char_offset: 0,
            text: "fails".to_string(),
        });
        assert!(tx.apply(&mut doc).is_err());
        assert_eq!(doc, before);
    }

    #[test]
    fn clamped_insert_undoes_cleanly() {
        let (mut doc, _, pid) = doc_with_paragraph("אב");
        let before = doc.clone();
        let mut tx = CompoundTransaction::new("append");
        tx.push(AtomicOperation::InsertText {
            node_id: pid,
            char_offset: 999,
            text: "גד".to_string(),
        });
        let mut stack = TransactionStack::new(0);
        stack.apply(tx, &mut doc).unwrap();
        assert_eq!(doc.find_paragraph(pid).unwrap().text, "אבגד");
        stack.undo(&mut doc).unwrap();
        assert_eq!(doc, before);
        stack.redo(&mut doc).unwrap();
        assert_eq!(doc.find_paragraph(pid).unwrap().text, "אבגד");
    }

    #[test]
    fn undo_redo_descriptions_do_not_accumulate() {
        let (mut doc, _, pid) = doc_with_paragraph("אב");
        let mut tx = CompoundTransaction::new("typing");
        tx.push(AtomicOperation::InsertText {
            node_id: pid,
            char_offset: 0,
            text: "ג".to_string(),
        });
        let inverse = tx.apply_recording(&mut doc).unwrap();
        assert_eq!(inverse.description, "Undo: typing");
        let redo = inverse.apply_recording(&mut doc).unwrap();
        assert_eq!(redo.description, "typing");
    }

    #[test]
    fn history_limit_evicts_oldest() {
        let (mut doc, _, pid) = doc_with_paragraph("");
        let mut stack = TransactionStack::new(2);
        for ch in ["א", "ב", "ג"] {
            let mut tx = CompoundTransaction::new(ch);
            tx.push(AtomicOperation::InsertText {
                node_id: pid,
                char_offset: usize::MAX,
                text: ch.to_string(),
            });
            stack.apply(tx, &mut doc).unwrap();
        }
        stack.undo(&mut doc).unwrap();
        stack.undo(&mut doc).unwrap();
        assert!(stack.undo(&mut doc).is_err());
        assert_eq!(doc.find_paragraph(pid).unwrap().text, "א");
    }

    #[test]
    fn test_format_text_range_and_undo_redo() {
        use crate::styles::CharacterFormat;
        let (mut doc, _, pid) = doc_with_paragraph("שלום עולם יפה");
        let before = doc.clone();

        let mut tx = CompoundTransaction::new("הדגשת עולם");
        tx.push(AtomicOperation::FormatTextRange {
            node_id: pid,
            start: 5,
            end: 9,
            format: CharacterFormat {
                font_weight: Some(700),
                ..Default::default()
            },
            previous_spans: Vec::new(),
        });

        let mut stack = TransactionStack::new(50);
        stack.apply(tx, &mut doc).unwrap();

        let p = doc.find_paragraph(pid).unwrap();
        assert_eq!(p.spans.len(), 1);
        assert_eq!(p.spans[0].start, 5);
        assert_eq!(p.spans[0].end, 9);
        assert_eq!(p.spans[0].format.font_weight, Some(700));

        // Undo restores plain state
        stack.undo(&mut doc).unwrap();
        assert_eq!(doc, before);
        assert_eq!(doc.find_paragraph(pid).unwrap().spans.len(), 0);

        // Redo restores bold formatting
        stack.redo(&mut doc).unwrap();
        assert_eq!(doc.find_paragraph(pid).unwrap().spans.len(), 1);
    }

    #[test]
    fn test_set_paragraph_style_and_undo_redo() {
        let (mut doc, _, pid) = doc_with_paragraph("פסקה לבדיקת סגנון");
        let before = doc.clone();

        let mut tx = CompoundTransaction::new("שינוי סגנון לכותרת");
        tx.push(AtomicOperation::SetParagraphStyle {
            node_id: pid,
            new_style_id: "heading-1".to_string(),
            old_style_id: "default-body".to_string(),
        });

        let mut stack = TransactionStack::new(50);
        stack.apply(tx, &mut doc).unwrap();
        assert_eq!(doc.find_paragraph(pid).unwrap().style_id, "heading-1");

        stack.undo(&mut doc).unwrap();
        assert_eq!(doc, before);
        assert_eq!(doc.find_paragraph(pid).unwrap().style_id, "default-body");

        stack.redo(&mut doc).unwrap();
        assert_eq!(doc.find_paragraph(pid).unwrap().style_id, "heading-1");
    }

    #[test]
    fn test_split_and_merge_paragraph_undo_redo() {
        let (mut doc, sec_id, pid) = doc_with_paragraph("חלק ראשון וחלק שני");
        let before = doc.clone();

        let split_para = ParagraphNode::new(FractionalIndex::new("b"), "default-body", "");
        let split_para_id = split_para.id;

        let mut tx = CompoundTransaction::new("פיצול פסקה באנטר");
        tx.push(AtomicOperation::SplitParagraph {
            section_id: sec_id,
            flow_id: FlowId::main(),
            node_id: pid,
            split_char_offset: 10,
            new_paragraph: split_para,
        });

        let mut stack = TransactionStack::new(50);
        stack.apply(tx, &mut doc).unwrap();

        let flow = doc.sections[0].main_flow().unwrap();
        assert_eq!(flow.paragraphs.len(), 2);
        assert_eq!(flow.paragraphs[0].text, "חלק ראשון ");
        assert_eq!(flow.paragraphs[1].text, "וחלק שני");
        assert_eq!(flow.paragraphs[1].id, split_para_id);

        // Undo restores single united paragraph
        stack.undo(&mut doc).unwrap();
        assert_eq!(doc, before);
        let flow_undone = doc.sections[0].main_flow().unwrap();
        assert_eq!(flow_undone.paragraphs.len(), 1);
        assert_eq!(flow_undone.paragraphs[0].text, "חלק ראשון וחלק שני");

        // Redo splits again
        stack.redo(&mut doc).unwrap();
        let flow_redone = doc.sections[0].main_flow().unwrap();
        assert_eq!(flow_redone.paragraphs.len(), 2);
        assert_eq!(flow_redone.paragraphs[0].text, "חלק ראשון ");
        assert_eq!(flow_redone.paragraphs[1].text, "וחלק שני");
    }
}
