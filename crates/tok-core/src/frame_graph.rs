//! Linked Text Frame DAG (Directed Acyclic Graph) for threaded story frames.

use crate::error::ModelError;
use crate::model::FlowId;
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct FrameRectPt {
    pub x: f32,
    pub y: f32,
    pub width: f32,
    pub height: f32,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct LinkedFrameNode {
    pub id: String,
    pub page_index: usize,
    pub flow_id: FlowId,
    pub rect: FrameRectPt,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub prev_frame_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub next_frame_id: Option<String>,
}

/// Directed Acyclic Graph of linked text frames across pages.
#[derive(Debug, Clone, Default)]
pub struct StoryFrameGraph {
    nodes: HashMap<String, LinkedFrameNode>,
}

impl StoryFrameGraph {
    pub fn from_nodes(nodes: Vec<LinkedFrameNode>) -> Result<Self, ModelError> {
        let mut map = HashMap::with_capacity(nodes.len());
        for n in nodes {
            map.insert(n.id.clone(), n);
        }
        let graph = Self { nodes: map };
        graph.validate_acyclic()?;
        Ok(graph)
    }

    pub fn validate_acyclic(&self) -> Result<(), ModelError> {
        for start_id in self.nodes.keys() {
            let mut visited = HashSet::new();
            let mut cur = Some(start_id.as_str());
            while let Some(id) = cur {
                if !visited.insert(id) {
                    return Err(ModelError::InvalidTransaction(format!(
                        "cycle detected in linked frame graph at '{}'",
                        id
                    )));
                }
                cur = self
                    .nodes
                    .get(id)
                    .and_then(|n| n.next_frame_id.as_deref());
            }
        }
        Ok(())
    }

    /// Returns the ordered thread of frame IDs starting from the head of the chain containing `frame_id`.
    pub fn thread_for_frame(&self, frame_id: &str) -> Vec<&LinkedFrameNode> {
        let Some(mut cur) = self.nodes.get(frame_id) else {
            return Vec::new();
        };
        let mut seen = HashSet::new();
        while let Some(prev_id) = cur.prev_frame_id.as_deref() {
            if !seen.insert(cur.id.as_str()) {
                break;
            }
            if let Some(prev) = self.nodes.get(prev_id) {
                cur = prev;
            } else {
                break;
            }
        }
        let mut chain = Vec::new();
        let mut fwd_seen = HashSet::new();
        let mut next_opt = Some(cur);
        while let Some(node) = next_opt {
            if !fwd_seen.insert(node.id.as_str()) {
                break;
            }
            chain.push(node);
            next_opt = node
                .next_frame_id
                .as_deref()
                .and_then(|nid| self.nodes.get(nid));
        }
        chain
    }
}
