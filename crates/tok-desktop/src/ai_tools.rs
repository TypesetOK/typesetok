//! Bounded read-only AI tool registry and dispatcher for TypesetOK Desktop.
//!
//! Enables AI models to dynamically inspect large documents (beyond the initial snapshot cap),
//! search paragraphs with plain text or Rust/RE2 regex, inspect headings/fonts, and invoke
//! real deterministic preflight and sacred-text proofreading diagnostics.
//! No tool modifies the document or accesses arbitrary filesystem paths.

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::sync::{Arc, Mutex};
use tok_engine_service::proof::proofread_sacred_text;
use tok_engine_service::{evaluate_preflight, PreflightRequest, WorkspaceSession};
use tok_typeset::engine::{TypesettingEngine, TypesettingEngineConfig};

pub const MAX_TOOL_STEPS: usize = 5;
pub const MAX_TOOL_RESULT_CHARS: usize = 8_000;

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AiToolCallRequest {
    pub name: String,
    #[serde(default)]
    pub arguments: Value,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AiToolCallResponse {
    pub name: String,
    pub ok: bool,
    pub result_json: String,
    pub truncated: bool,
}

/// Returns OpenAI-compatible function tool schemas for the read-only document inspection tools.
pub fn openai_tool_definitions() -> Value {
    json!([
        {
            "type": "function",
            "function": {
                "name": "search_paragraphs",
                "description": "Search paragraphs across the entire active document (including paragraphs beyond the snapshot cap) using plain text or Rust regex.",
                "parameters": {
                    "type": "object",
                    "required": ["query"],
                    "properties": {
                        "query": { "type": "string" },
                        "flowId": { "type": "string" },
                        "isRegex": { "type": "boolean" },
                        "limit": { "type": "integer", "minimum": 1, "maximum": 30 }
                    }
                }
            }
        },
        {
            "type": "function",
            "function": {
                "name": "get_paragraph_range",
                "description": "Read a slice of paragraphs from a specific flow starting at startIndex.",
                "parameters": {
                    "type": "object",
                    "required": ["startIndex", "count"],
                    "properties": {
                        "flowId": { "type": "string" },
                        "startIndex": { "type": "integer", "minimum": 0 },
                        "count": { "type": "integer", "minimum": 1, "maximum": 40 }
                    }
                }
            }
        },
        {
            "type": "function",
            "function": {
                "name": "get_headings_outline",
                "description": "Return the full headings outline (paraId, styleId, flowId, text) of the active document.",
                "parameters": { "type": "object", "properties": {} }
            }
        },
        {
            "type": "function",
            "function": {
                "name": "get_available_fonts",
                "description": "Return Hebrew and system font families available in TypesetOK so you never hallucinate font names.",
                "parameters": { "type": "object", "properties": {} }
            }
        },
        {
            "type": "function",
            "function": {
                "name": "run_preflight",
                "description": "Run real prepress preflight checks on the active document session.",
                "parameters": { "type": "object", "properties": {} }
            }
        },
        {
            "type": "function",
            "function": {
                "name": "run_proofread_sacred",
                "description": "Run deterministic sacred-text proofreading (Divine Names, spacing, punctuation) on the active document.",
                "parameters": { "type": "object", "properties": {} }
            }
        }
    ])
}

/// Converts the shared read-only tool schema list to Anthropic's Messages API format.
pub fn anthropic_tool_definitions() -> Value {
    let items: Vec<Value> = openai_tool_definitions()
        .as_array()
        .cloned()
        .unwrap_or_default()
        .into_iter()
        .filter_map(|t| {
            let f = t.get("function")?;
            Some(json!({
                "name": f.get("name")?.clone(),
                "description": f.get("description").cloned().unwrap_or_else(|| json!("")),
                "input_schema": f.get("parameters").cloned().unwrap_or_else(|| json!({ "type": "object", "properties": {} }))
            }))
        })
        .collect();
    Value::Array(items)
}

/// Converts the shared read-only tool schema list to Google Gemini's `functionDeclarations` format.
pub fn gemini_tool_definitions() -> Value {
    let decls: Vec<Value> = openai_tool_definitions()
        .as_array()
        .cloned()
        .unwrap_or_default()
        .into_iter()
        .filter_map(|t| {
            let f = t.get("function")?;
            Some(json!({
                "name": f.get("name")?.clone(),
                "description": f.get("description").cloned().unwrap_or_else(|| json!("")),
                "parameters": f.get("parameters").cloned().unwrap_or_else(|| json!({ "type": "object", "properties": {} }))
            }))
        })
        .collect();
    json!([{ "functionDeclarations": decls }])
}

fn cap_result(raw: String) -> (String, bool) {
    if raw.chars().count() <= MAX_TOOL_RESULT_CHARS {
        (raw, false)
    } else {
        let mut s: String = raw.chars().take(MAX_TOOL_RESULT_CHARS).collect();
        s.push_str("\n...[truncated]");
        (s, true)
    }
}

pub fn execute_read_only_tool(
    session: &Arc<Mutex<WorkspaceSession>>,
    req: &AiToolCallRequest,
) -> AiToolCallResponse {
    let args = &req.arguments;
    let outcome: Result<Value, String> = match req.name.as_str() {
        "search_paragraphs" => (|| {
            let query = args
                .get("query")
                .and_then(|v| v.as_str())
                .filter(|s| !s.trim().is_empty())
                .ok_or_else(|| "Missing required string argument 'query'".to_string())?;
            let flow_filter = args.get("flowId").and_then(|v| v.as_str());
            let is_regex = args
                .get("isRegex")
                .and_then(|v| v.as_bool())
                .unwrap_or(false);
            let limit = args
                .get("limit")
                .and_then(|v| v.as_u64())
                .map(|n| n.clamp(1, 30) as usize)
                .unwrap_or(15);
            let rx = if is_regex {
                Some(
                    regex::RegexBuilder::new(query)
                        .size_limit(256 * 1024)
                        .build()
                        .map_err(|e| format!("Invalid regex: {e}"))?,
                )
            } else {
                None
            };
            let guard = session
                .lock()
                .map_err(|_| "Workspace session lock poisoned".to_string())?;
            let doc = guard
                .document()
                .ok_or_else(|| "No active document loaded in WorkspaceSession.".to_string())?;
            let root = doc.root();
            let mut hits = Vec::new();
            for sec in &root.sections {
                for f in &sec.flows {
                    if let Some(ff) = flow_filter {
                        if !ff.trim().is_empty() && f.id.0 != ff {
                            continue;
                        }
                    }
                    for (idx, p) in f.paragraphs.iter().enumerate() {
                        if hits.len() >= limit {
                            break;
                        }
                        let matched = match &rx {
                            Some(r) => r.is_match(&p.text),
                            None => p.text.contains(query),
                        };
                        if matched {
                            let preview: String = p.text.chars().take(240).collect();
                            hits.push(json!({
                                "flowId": f.id.0,
                                "index": idx,
                                "paraId": p.id.to_string(),
                                "styleId": p.style_id,
                                "text": preview
                            }));
                        }
                    }
                }
            }
            Ok(json!({ "count": hits.len(), "matches": hits }))
        })(),
        "get_paragraph_range" => (|| {
            let flow_filter = args.get("flowId").and_then(|v| v.as_str());
            let start = args.get("startIndex").and_then(|v| v.as_u64()).unwrap_or(0) as usize;
            let count = args
                .get("count")
                .and_then(|v| v.as_u64())
                .map(|n| n.clamp(1, 40) as usize)
                .unwrap_or(15);
            let guard = session
                .lock()
                .map_err(|_| "Workspace session lock poisoned".to_string())?;
            let doc = guard
                .document()
                .ok_or_else(|| "No active document loaded in WorkspaceSession.".to_string())?;
            let root = doc.root();
            let mut target_flow = None;
            for sec in &root.sections {
                for f in &sec.flows {
                    if let Some(ff) = flow_filter {
                        if f.id.0 == ff {
                            target_flow = Some(f);
                            break;
                        }
                    } else {
                        target_flow = Some(f);
                        break;
                    }
                }
                if target_flow.is_some() {
                    break;
                }
            }
            let flow = target_flow.ok_or_else(|| "Flow not found".to_string())?;
            let items: Vec<Value> = flow
                .paragraphs
                .iter()
                .enumerate()
                .skip(start)
                .take(count)
                .map(|(idx, p)| {
                    let preview: String = p.text.chars().take(260).collect();
                    json!({
                        "index": idx,
                        "paraId": p.id.to_string(),
                        "styleId": p.style_id,
                        "text": preview
                    })
                })
                .collect();
            Ok(json!({
                "flowId": flow.id.0,
                "totalParagraphs": flow.paragraphs.len(),
                "startIndex": start,
                "paragraphs": items
            }))
        })(),
        "get_headings_outline" => (|| {
            let guard = session
                .lock()
                .map_err(|_| "Workspace session lock poisoned".to_string())?;
            let doc = guard
                .document()
                .ok_or_else(|| "No active document loaded in WorkspaceSession.".to_string())?;
            let root = doc.root();
            let mut outline = Vec::new();
            for sec in &root.sections {
                for f in &sec.flows {
                    for (idx, p) in f.paragraphs.iter().enumerate() {
                        let is_heading = p.heading_level.is_some()
                            || p.style_id.to_ascii_lowercase().contains("heading")
                            || p.style_id.to_ascii_lowercase().contains("title");
                        if is_heading && outline.len() < 120 {
                            let text: String = p.text.chars().take(120).collect();
                            outline.push(json!({
                                "flowId": f.id.0,
                                "index": idx,
                                "paraId": p.id.to_string(),
                                "styleId": p.style_id,
                                "text": text
                            }));
                        }
                    }
                }
            }
            Ok(json!({ "count": outline.len(), "headings": outline }))
        })(),
        "get_available_fonts" => {
            let mut fonts = crate::fonts::list_system_fonts();
            fonts.sort();
            fonts.dedup();
            fonts.truncate(150);
            Ok(json!({ "count": fonts.len(), "fonts": fonts }))
        }
        "run_preflight" => (|| {
            let guard = session
                .lock()
                .map_err(|_| "Workspace session lock poisoned".to_string())?;
            let doc = guard
                .document()
                .ok_or_else(|| "No active document loaded in WorkspaceSession.".to_string())?;
            let root = doc.root();
            let pages: Vec<_> = if guard.last_pages().is_empty() {
                let engine =
                    TypesettingEngine::new(TypesettingEngineConfig::from_document_root(root));
                engine.typeset_document(root)
            } else {
                guard.last_pages().iter().map(|p| (**p).clone()).collect()
            };
            let report = evaluate_preflight(
                root,
                &pages,
                guard.font_manager(),
                guard.assets_package(),
                &PreflightRequest::default(),
            );
            serde_json::to_value(&report).map_err(|e| e.to_string())
        })(),
        "run_proofread_sacred" => (|| {
            let guard = session
                .lock()
                .map_err(|_| "Workspace session lock poisoned".to_string())?;
            let doc = guard
                .document()
                .ok_or_else(|| "No active document loaded in WorkspaceSession.".to_string())?;
            let issues = proofread_sacred_text(doc.root());
            Ok(json!({ "count": issues.len(), "issues": issues }))
        })(),
        other => Err(format!("Unknown AI read-only tool '{other}'")),
    };

    match outcome {
        Ok(val) => {
            let pretty = serde_json::to_string_pretty(&val).unwrap_or_else(|_| "{}".to_string());
            let (result_json, truncated) = cap_result(pretty);
            AiToolCallResponse {
                name: req.name.clone(),
                ok: true,
                result_json,
                truncated,
            }
        }
        Err(err) => AiToolCallResponse {
            name: req.name.clone(),
            ok: false,
            result_json: json!({ "error": err }).to_string(),
            truncated: false,
        },
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn tool_definitions_cover_all_read_only_tools() {
        let defs = openai_tool_definitions();
        let arr = defs.as_array().unwrap();
        assert_eq!(arr.len(), 6);
        let names: Vec<&str> = arr
            .iter()
            .filter_map(|t| t["function"]["name"].as_str())
            .collect();
        assert!(names.contains(&"search_paragraphs"));
        assert!(names.contains(&"get_paragraph_range"));
        assert!(names.contains(&"get_headings_outline"));
        assert!(names.contains(&"get_available_fonts"));
        assert!(names.contains(&"run_preflight"));
        assert!(names.contains(&"run_proofread_sacred"));
    }
}
