//! Non-destructive Track Changes (`RevisionMark`) and Editor Side Comments.

use crate::id::NodeId;
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub enum RevisionKind {
    Insert,
    Delete,
    Format,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Default, Serialize, Deserialize)]
pub enum TrackChangesViewMode {
    #[default]
    Final,
    Markup,
    Original,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct RevisionMark {
    pub id: NodeId,
    pub kind: RevisionKind,
    pub author: String,
    pub timestamp: u64,
    pub start: usize,
    pub end: usize,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub old_value: Option<String>,
}

impl RevisionMark {
    pub fn new(
        kind: RevisionKind,
        author: impl Into<String>,
        timestamp: u64,
        start: usize,
        end: usize,
        old_value: Option<String>,
    ) -> Self {
        Self {
            id: NodeId::new(),
            kind,
            author: author.into(),
            timestamp,
            start,
            end,
            old_value,
        }
    }
}

/// Editorial review comment anchored to a character range within a paragraph.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct EditorComment {
    pub id: NodeId,
    pub anchor_start: usize,
    pub anchor_end: usize,
    pub author: String,
    pub timestamp: u64,
    pub text: String,
    #[serde(default)]
    pub resolved: bool,
}

impl EditorComment {
    pub fn new(
        anchor_start: usize,
        anchor_end: usize,
        author: impl Into<String>,
        timestamp: u64,
        text: impl Into<String>,
    ) -> Self {
        Self {
            id: NodeId::new(),
            anchor_start,
            anchor_end,
            author: author.into(),
            timestamp,
            text: text.into(),
            resolved: false,
        }
    }
}

/// Accepts a revision mark on `text` and `revisions`, removing the mark and finalizing the change.
pub fn accept_revision(
    text: &mut String,
    revisions: &mut Vec<RevisionMark>,
    revision_id: NodeId,
) -> bool {
    let Some(pos) = revisions.iter().position(|r| r.id == revision_id) else {
        return false;
    };
    let rev = revisions.remove(pos);
    if rev.kind == RevisionKind::Delete {
        let total = text.chars().count();
        let s = rev.start.min(total);
        let e = rev.end.min(total);
        if s < e {
            let sb = text
                .char_indices()
                .nth(s)
                .map(|(b, _)| b)
                .unwrap_or(text.len());
            let eb = text
                .char_indices()
                .nth(e)
                .map(|(b, _)| b)
                .unwrap_or(text.len());
            text.replace_range(sb..eb, "");
        }
    }
    true
}

/// Rejects a revision mark on `text` and `revisions`, reverting the change.
pub fn reject_revision(
    text: &mut String,
    revisions: &mut Vec<RevisionMark>,
    revision_id: NodeId,
) -> bool {
    let Some(pos) = revisions.iter().position(|r| r.id == revision_id) else {
        return false;
    };
    let rev = revisions.remove(pos);
    match rev.kind {
        RevisionKind::Insert => {
            let total = text.chars().count();
            let s = rev.start.min(total);
            let e = rev.end.min(total);
            if s < e {
                let sb = text
                    .char_indices()
                    .nth(s)
                    .map(|(b, _)| b)
                    .unwrap_or(text.len());
                let eb = text
                    .char_indices()
                    .nth(e)
                    .map(|(b, _)| b)
                    .unwrap_or(text.len());
                text.replace_range(sb..eb, "");
            }
        }
        RevisionKind::Delete => {
            if let Some(old_text) = rev.old_value {
                let total = text.chars().count();
                let s = rev.start.min(total);
                let sb = text
                    .char_indices()
                    .nth(s)
                    .map(|(b, _)| b)
                    .unwrap_or(text.len());
                text.insert_str(sb, &old_text);
            }
        }
        RevisionKind::Format => {}
    }
    true
}
