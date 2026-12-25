//! Standard MCP (Model Context Protocol) / ACP JSON-RPC 2.0 stdio server for `tok-cli`.
//!
//! Usage: `tok-cli mcp`
//! Communicates via newline-delimited JSON-RPC 2.0 on stdin/stdout (diagnostics on stderr only).
//! Exposes TypesetOK's shared AI Action IR engine, typesetting, PDF export, preflight,
//! sacred proofreading, offline Nakdan vocalization, offline translation, TOC, and Torah index tools.

use serde_json::{json, Value};
use std::io::{self, BufRead, Read, Write};
use std::path::Path;
use tok_core::hebrew::{vocalize_text, NikudOptions};
use tok_engine_service::ai_ir::{
    apply_ir_to_document_root, create_document_root_from_template, snapshot_document_root,
    validate_ir_plan, AI_CAPABILITIES_JSON,
};
use tok_engine_service::index_service::{generate_indexes_report, IndexAppendixConfig};
use tok_engine_service::proof::proofread_sacred_text;
use tok_engine_service::toc_service::generate_toc_preview;
use tok_engine_service::{
    build_layout_diagnostics, evaluate_preflight, load_package_or_doc, manifest_for_root,
    render_html_string, render_page_png_preview, render_page_svg_preview, render_pdf_bytes,
    save_package, write_atomic, PdfRenderRequest, PreflightRequest,
};
use tok_typeset::engine::{TypesettingEngine, TypesettingEngineConfig};
use tok_typeset::toc::TocConfig;

fn tools_schema() -> Value {
    json!([
        {
            "name": "tok_get_capabilities",
            "description": "Return the full TypesetOK AI Action IR capability manifest JSON (55 typed operations).",
            "inputSchema": { "type": "object", "properties": {} }
        },
        {
            "name": "tok_validate_ir",
            "description": "Validate a TypesetOK AI Action IR JSON plan against schema rules and bounds.",
            "inputSchema": {
                "type": "object",
                "required": ["planJson"],
                "properties": { "planJson": { "type": "string" } }
            }
        },
        {
            "name": "tok_inspect_document",
            "description": "Load a .tok package or DocumentRoot JSON file and return a compact snapshot JSON.",
            "inputSchema": {
                "type": "object",
                "required": ["inputPath"],
                "properties": { "inputPath": { "type": "string" } }
            }
        },
        {
            "name": "tok_apply_ir",
            "description": "Validate and apply AI Action IR operations to a .tok or .json document and write to outputPath.",
            "inputSchema": {
                "type": "object",
                "required": ["inputPath", "outputPath", "planJson"],
                "properties": {
                    "inputPath": { "type": "string" },
                    "outputPath": { "type": "string" },
                    "planJson": { "type": "string" }
                }
            }
        },
        {
            "name": "tok_typeset_document",
            "description": "Typeset a .tok or .json document with the Rust engine and return page count and page summaries.",
            "inputSchema": {
                "type": "object",
                "required": ["inputPath"],
                "properties": { "inputPath": { "type": "string" } }
            }
        },
        {
            "name": "tok_render_pdf",
            "description": "Render a .tok or .json document to a print-ready PDF file.",
            "inputSchema": {
                "type": "object",
                "required": ["inputPath", "outputPath"],
                "properties": {
                    "inputPath": { "type": "string" },
                    "outputPath": { "type": "string" },
                    "format": { "type": "string", "enum": ["pdfx1a", "pdfx4", "pdf"] }
                }
            }
        },
        {
            "name": "tok_preflight",
            "description": "Run real prepress preflight checks on a .tok or .json document.",
            "inputSchema": {
                "type": "object",
                "required": ["inputPath"],
                "properties": { "inputPath": { "type": "string" } }
            }
        },
        {
            "name": "tok_proofread_sacred",
            "description": "Run TypesetOK sacred-text proofreading (Divine Names, spelling/markers) on a document.",
            "inputSchema": {
                "type": "object",
                "required": ["inputPath"],
                "properties": { "inputPath": { "type": "string" } }
            }
        },
        {
            "name": "tok_vocalize_text",
            "description": "Add Hebrew nikud using TypesetOK's offline Nakdan engine.",
            "inputSchema": {
                "type": "object",
                "required": ["text"],
                "properties": { "text": { "type": "string" } }
            }
        },
        {
            "name": "tok_translate_text",
            "description": "Translate text between Hebrew and English using TypesetOK's external translation API (configured in the desktop app).",
            "inputSchema": {
                "type": "object",
                "required": ["text", "direction"],
                "properties": {
                    "text": { "type": "string" },
                    "direction": { "type": "string", "enum": ["he_to_en", "en_to_he"] }
                }
            }
        },
        {
            "name": "tok_generate_toc",
            "description": "Generate Table of Contents preview entries from a .tok or .json document.",
            "inputSchema": {
                "type": "object",
                "required": ["inputPath"],
                "properties": { "inputPath": { "type": "string" } }
            }
        },
        {
            "name": "tok_generate_indexes",
            "description": "Generate Torah index entries (sources, persons, topics) from a .tok or .json document.",
            "inputSchema": {
                "type": "object",
                "required": ["inputPath"],
                "properties": { "inputPath": { "type": "string" } }
            }
        },
        {
            "name": "tok_create_document",
            "description": "Create a new .tok or .json document headlessly from a template preset.",
            "inputSchema": {
                "type": "object",
                "required": ["outputPath"],
                "properties": {
                    "outputPath": { "type": "string" },
                    "title": { "type": "string" },
                    "author": { "type": "string" },
                    "templateType": { "type": "string", "enum": ["gemara", "prose", "notes", "mikraot", "bulletin", "blank"] },
                    "pageSize": { "type": "string" }
                }
            }
        },
        {
            "name": "tok_export_html",
            "description": "Export a .tok or .json document to pre-paginated HTML.",
            "inputSchema": {
                "type": "object",
                "required": ["inputPath", "outputPath"],
                "properties": {
                    "inputPath": { "type": "string" },
                    "outputPath": { "type": "string" }
                }
            }
        },
        {
            "name": "tok_render_page_preview",
            "description": "Render a visual preview of a specific page (0-based pageIndex) as rasterized PNG (default) or SVG from a .tok or .json document.",
            "inputSchema": {
                "type": "object",
                "required": ["inputPath"],
                "properties": {
                    "inputPath": { "type": "string" },
                    "pageIndex": { "type": "integer", "minimum": 0 },
                    "format": { "type": "string", "enum": ["png", "svg"] },
                    "scale": { "type": "number", "minimum": 0.5, "maximum": 3.0 },
                    "outputPath": { "type": "string" }
                }
            }
        },
        {
            "name": "tok_get_layout_diagnostics",
            "description": "Return detailed layout diagnostics per page and frame (bounds, vertical fill %, spring gaps, header/folio overlap, resolved fonts, overflow).",
            "inputSchema": {
                "type": "object",
                "required": ["inputPath"],
                "properties": {
                    "inputPath": { "type": "string" },
                    "pageIndex": { "type": "integer", "minimum": 0 }
                }
            }
        },
        {
            "name": "tok_list_installed_fonts",
            "description": "List all font family names available to the TypesetOK typesetting engine.",
            "inputSchema": { "type": "object", "properties": {} }
        }
    ])
}

fn text_result(text: String, is_error: bool) -> Value {
    if is_error {
        json!({ "isError": true, "content": [{ "type": "text", "text": text }] })
    } else {
        json!({ "content": [{ "type": "text", "text": text }] })
    }
}

const MAX_STDIN_LINE_BYTES: usize = 2 * 1024 * 1024;

fn validate_mcp_path(raw: &str, must_exist: bool) -> Result<std::path::PathBuf, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() || trimmed.contains('\0') {
        return Err("Invalid empty or NUL-containing path".to_string());
    }
    if trimmed.starts_with(r"\\") || trimmed.starts_with("//") {
        return Err("UNC network paths are not permitted in MCP".to_string());
    }
    let cwd = std::env::current_dir()
        .and_then(std::fs::canonicalize)
        .map_err(|e| format!("Failed to determine working directory: {e}"))?;
    let base_root = std::env::var("TOK_MCP_ROOT")
        .ok()
        .map(std::path::PathBuf::from)
        .and_then(|p| std::fs::canonicalize(p).ok())
        .unwrap_or(cwd);
    let candidate = Path::new(trimmed);
    let joined = if candidate.is_absolute() {
        candidate.to_path_buf()
    } else {
        base_root.join(candidate)
    };
    let resolved = if must_exist {
        std::fs::canonicalize(&joined)
            .map_err(|e| format!("Invalid input path '{trimmed}': {e}"))?
    } else if let Some(parent) = joined.parent() {
        let canon_parent = std::fs::canonicalize(parent)
            .map_err(|e| format!("Invalid output directory for '{trimmed}': {e}"))?;
        let file_name = joined
            .file_name()
            .ok_or_else(|| format!("Invalid output filename '{trimmed}'"))?;
        canon_parent.join(file_name)
    } else {
        return Err(format!("Invalid output path '{trimmed}'"));
    };
    if !resolved.starts_with(&base_root) {
        return Err(format!(
            "Path '{trimmed}' is outside allowed MCP root '{}' (set TOK_MCP_ROOT to override).",
            base_root.display()
        ));
    }
    Ok(resolved)
}

fn req_str<'a>(args: &'a Value, key: &str) -> Result<&'a str, String> {
    args.get(key)
        .and_then(|v| v.as_str())
        .filter(|s| !s.trim().is_empty())
        .ok_or_else(|| format!("Missing required string argument '{key}'"))
}

fn handle_tool_call(name: &str, args: &Value) -> Result<Value, (i64, String)> {
    let outcome: Result<String, String> = match name {
        "tok_get_capabilities" => Ok(AI_CAPABILITIES_JSON.to_string()),
        "tok_validate_ir" => {
            let plan = req_str(args, "planJson").unwrap_or("");
            validate_ir_plan(plan).map(|r| serde_json::to_string_pretty(&r).unwrap_or_default())
        }
        "tok_inspect_document" => (|| {
            let input = validate_mcp_path(req_str(args, "inputPath")?, true)?;
            let (model, _, _) =
                load_package_or_doc(&input.to_string_lossy(), 12).map_err(|e| e.to_string())?;
            let snap = snapshot_document_root(model.root());
            Ok(serde_json::to_string_pretty(&snap).unwrap_or_default())
        })(),
        "tok_apply_ir" => (|| {
            let input = validate_mcp_path(req_str(args, "inputPath")?, true)?;
            let output_raw = req_str(args, "outputPath")?;
            let out_path = validate_mcp_path(output_raw, false)?;
            let plan = req_str(args, "planJson")?;
            let validated = validate_ir_plan(plan)?;
            let (mut model, _, pkg) =
                load_package_or_doc(&input.to_string_lossy(), 12).map_err(|e| e.to_string())?;
            let report = apply_ir_to_document_root(model.root_mut(), &validated.accepted_actions);
            if out_path
                .extension()
                .and_then(|e| e.to_str())
                .is_some_and(|e| e.eq_ignore_ascii_case("tok"))
            {
                let manifest = manifest_for_root(model.root());
                save_package(&model, manifest, &out_path, pkg.as_ref(), None)
                    .map_err(|e| e.to_string())?;
            } else {
                let json_bytes = serde_json::to_vec_pretty(model.root())
                    .map_err(|e| format!("Serialization failed: {e}"))?;
                write_atomic(&out_path, &json_bytes).map_err(|e| e.to_string())?;
            }
            Ok(serde_json::to_string_pretty(&json!({
                "outputPath": out_path.to_string_lossy(),
                "report": report,
                "rejected": validated.rejected_actions
            }))
            .unwrap_or_default())
        })(),
        "tok_typeset_document" => (|| {
            let input = validate_mcp_path(req_str(args, "inputPath")?, true)?;
            let (model, _, _) =
                load_package_or_doc(&input.to_string_lossy(), 12).map_err(|e| e.to_string())?;
            let engine =
                TypesettingEngine::new(TypesettingEngineConfig::from_document_root(model.root()));
            let pages = engine.typeset_document(model.root());
            let summaries: Vec<Value> = pages
                .iter()
                .enumerate()
                .map(|(i, p)| {
                    json!({
                        "pageIndex": i,
                        "gematria": p.page_number_gematria,
                        "widthPt": p.dimensions.width,
                        "heightPt": p.dimensions.height,
                        "frameCount": p.frames.len()
                    })
                })
                .collect();
            Ok(serde_json::to_string_pretty(&json!({
                "pageCount": pages.len(),
                "pages": summaries
            }))
            .unwrap_or_default())
        })(),
        "tok_render_pdf" => (|| {
            let input = validate_mcp_path(req_str(args, "inputPath")?, true)?;
            let out_path = validate_mcp_path(req_str(args, "outputPath")?, false)?;
            let format = args.get("format").and_then(|v| v.as_str());
            let (model, manifest, pkg) =
                load_package_or_doc(&input.to_string_lossy(), 12).map_err(|e| e.to_string())?;
            let engine =
                TypesettingEngine::new(TypesettingEngineConfig::from_document_root(model.root()));
            let pages = engine.typeset_document(model.root());
            let req = PdfRenderRequest::from_ui_options(format, None, None, None, None);
            let bytes = render_pdf_bytes(
                model.root(),
                &manifest,
                &pages,
                &engine.font_manager,
                pkg.as_ref(),
                &req,
            )
            .map_err(|e| e.to_string())?;
            write_atomic(&out_path, &bytes).map_err(|e| e.to_string())?;
            Ok(serde_json::to_string_pretty(&json!({
                "outputPath": out_path.to_string_lossy(),
                "pages": pages.len(),
                "bytes": bytes.len()
            }))
            .unwrap_or_default())
        })(),
        "tok_preflight" => (|| {
            let input = validate_mcp_path(req_str(args, "inputPath")?, true)?;
            let (model, _, pkg) =
                load_package_or_doc(&input.to_string_lossy(), 12).map_err(|e| e.to_string())?;
            let engine =
                TypesettingEngine::new(TypesettingEngineConfig::from_document_root(model.root()));
            let pages = engine.typeset_document(model.root());
            let report = evaluate_preflight(
                model.root(),
                &pages,
                &engine.font_manager,
                pkg.as_ref(),
                &PreflightRequest::default(),
            );
            serde_json::to_string_pretty(&report).map_err(|e| e.to_string())
        })(),
        "tok_proofread_sacred" => (|| {
            let input = validate_mcp_path(req_str(args, "inputPath")?, true)?;
            let (model, _, _) =
                load_package_or_doc(&input.to_string_lossy(), 12).map_err(|e| e.to_string())?;
            let issues = proofread_sacred_text(model.root());
            serde_json::to_string_pretty(&issues).map_err(|e| e.to_string())
        })(),
        "tok_vocalize_text" => (|| {
            let text = req_str(args, "text")?;
            let res = vocalize_text(text, &NikudOptions::default());
            serde_json::to_string_pretty(&res).map_err(|e| e.to_string())
        })(),
        "tok_translate_text" => (|| {
            let _text = req_str(args, "text")?;
            let dir = req_str(args, "direction")?;
            if dir != "he_to_en" && dir != "en_to_he" {
                return Err(format!(
                    "Unsupported translation direction '{dir}'. Supported: he_to_en, en_to_he."
                ));
            }
            Err("External translation API is not configured in standalone tok-cli; run translation through the TypesetOK desktop app or agent HTTP API.".to_string())
        })(),
        "tok_generate_toc" => (|| {
            let input = validate_mcp_path(req_str(args, "inputPath")?, true)?;
            let (model, _, _) =
                load_package_or_doc(&input.to_string_lossy(), 12).map_err(|e| e.to_string())?;
            let preview = generate_toc_preview(model.root(), &TocConfig::default());
            serde_json::to_string_pretty(&preview).map_err(|e| e.to_string())
        })(),
        "tok_generate_indexes" => (|| {
            let input = validate_mcp_path(req_str(args, "inputPath")?, true)?;
            let (model, _, _) =
                load_package_or_doc(&input.to_string_lossy(), 12).map_err(|e| e.to_string())?;
            let report = generate_indexes_report(model.root(), &IndexAppendixConfig::default());
            serde_json::to_string_pretty(&report).map_err(|e| e.to_string())
        })(),
        "tok_create_document" => (|| {
            let out_path = validate_mcp_path(req_str(args, "outputPath")?, false)?;
            let title = args
                .get("title")
                .and_then(|v| v.as_str())
                .unwrap_or("מסמך חדש");
            let author = args.get("author").and_then(|v| v.as_str());
            let tpl = args
                .get("templateType")
                .and_then(|v| v.as_str())
                .unwrap_or("gemara");
            let page_size = args.get("pageSize").and_then(|v| v.as_str());
            let root = create_document_root_from_template(title, author, tpl, page_size);
            let model = tok_core::model::DocumentModel::new(root);
            if out_path
                .extension()
                .and_then(|e| e.to_str())
                .is_some_and(|e| e.eq_ignore_ascii_case("tok"))
            {
                let manifest = manifest_for_root(model.root());
                save_package(&model, manifest, &out_path, None, None).map_err(|e| e.to_string())?;
            } else {
                let bytes = serde_json::to_vec_pretty(model.root()).map_err(|e| e.to_string())?;
                write_atomic(&out_path, &bytes).map_err(|e| e.to_string())?;
            }
            serde_json::to_string_pretty(&json!({ "created": true, "outputPath": out_path.to_string_lossy(), "templateType": tpl, "title": title })).map_err(|e| e.to_string())
        })(),
        "tok_export_html" => (|| {
            let input = validate_mcp_path(req_str(args, "inputPath")?, true)?;
            let out_path = validate_mcp_path(req_str(args, "outputPath")?, false)?;
            let (model, _, _) =
                load_package_or_doc(&input.to_string_lossy(), 12).map_err(|e| e.to_string())?;
            let engine =
                TypesettingEngine::new(TypesettingEngineConfig::from_document_root(model.root()));
            let pages = engine.typeset_document(model.root());
            let html = render_html_string(&pages);
            write_atomic(&out_path, html.as_bytes()).map_err(|e| e.to_string())?;
            serde_json::to_string_pretty(&json!({ "exported": true, "outputPath": out_path.to_string_lossy(), "bytes": html.len() })).map_err(|e| e.to_string())
        })(),
        "tok_render_page_preview" => {
            let outcome: Result<Value, String> = (|| {
                let input = validate_mcp_path(req_str(args, "inputPath")?, true)?;
                let page_idx = args.get("pageIndex").and_then(|v| v.as_u64()).unwrap_or(0) as usize;
                let fmt = args
                    .get("format")
                    .and_then(|v| v.as_str())
                    .unwrap_or("png")
                    .to_ascii_lowercase();
                let scale = args.get("scale").and_then(|v| v.as_f64()).map(|s| s as f32);
                let (model, _, _) =
                    load_package_or_doc(&input.to_string_lossy(), 12).map_err(|e| e.to_string())?;
                let engine = TypesettingEngine::new(TypesettingEngineConfig::from_document_root(
                    model.root(),
                ));
                let pages = engine.typeset_document(model.root());
                let page = pages.get(page_idx).ok_or_else(|| {
                    format!(
                        "Page index {page_idx} out of range (pageCount={})",
                        pages.len()
                    )
                })?;
                if fmt == "svg" {
                    let svg = render_page_svg_preview(page, page_idx);
                    if let Some(raw_out) = args
                        .get("outputPath")
                        .and_then(|v| v.as_str())
                        .filter(|s| !s.trim().is_empty())
                    {
                        let out_path = validate_mcp_path(raw_out, false)?;
                        write_atomic(&out_path, svg.as_bytes()).map_err(|e| e.to_string())?;
                        return Ok(text_result(serde_json::to_string_pretty(&json!({ "pageIndex": page_idx, "format": "svg", "outputPath": out_path.to_string_lossy(), "bytes": svg.len() })).map_err(|e| e.to_string())?, false));
                    }
                    return Ok(text_result(serde_json::to_string_pretty(&json!({ "pageIndex": page_idx, "pageCount": pages.len(), "format": "svg", "svg": svg })).map_err(|e| e.to_string())?, false));
                }
                let png = render_page_png_preview(page, &engine.font_manager, scale)?;
                if let Some(raw_out) = args
                    .get("outputPath")
                    .and_then(|v| v.as_str())
                    .filter(|s| !s.trim().is_empty())
                {
                    let out_path = validate_mcp_path(raw_out, false)?;
                    write_atomic(&out_path, &png.bytes).map_err(|e| e.to_string())?;
                    return Ok(text_result(serde_json::to_string_pretty(&json!({ "pageIndex": page_idx, "pageCount": pages.len(), "format": "png", "mimeType": "image/png", "widthPx": png.width_px, "heightPx": png.height_px, "bytes": png.bytes.len(), "outputPath": out_path.to_string_lossy() })).map_err(|e| e.to_string())?, false));
                }
                Ok(json!({
                    "content": [
                        { "type": "image", "data": png.to_base64(), "mimeType": "image/png" },
                        { "type": "text", "text": serde_json::to_string_pretty(&json!({ "pageIndex": page_idx, "pageCount": pages.len(), "format": "png", "mimeType": "image/png", "widthPx": png.width_px, "heightPx": png.height_px, "bytes": png.bytes.len() })).map_err(|e| e.to_string())? }
                    ]
                }))
            })();
            return match outcome {
                Ok(val) => Ok(val),
                Err(e) => Ok(text_result(e, true)),
            };
        }
        "tok_get_layout_diagnostics" => (|| {
            let input = validate_mcp_path(req_str(args, "inputPath")?, true)?;
            let target_page = args
                .get("pageIndex")
                .and_then(|v| v.as_u64())
                .map(|n| n as usize);
            let (model, _, _) =
                load_package_or_doc(&input.to_string_lossy(), 12).map_err(|e| e.to_string())?;
            let engine =
                TypesettingEngine::new(TypesettingEngineConfig::from_document_root(model.root()));
            let pages = engine.typeset_document(model.root());
            let report = build_layout_diagnostics(
                Some(model.root()),
                &pages,
                &engine.font_manager,
                target_page,
            );
            serde_json::to_string_pretty(&report).map_err(|e| e.to_string())
        })(),
        "tok_list_installed_fonts" => {
            let engine = TypesettingEngine::new(TypesettingEngineConfig::default());
            let fonts = engine.font_manager.registered_families();
            serde_json::to_string_pretty(&json!({ "count": fonts.len(), "fonts": fonts }))
                .map_err(|e| e.to_string())
        }
        _ => return Err((-32601, format!("Unknown tool: {name}"))),
    };

    match outcome {
        Ok(s) => Ok(text_result(s, false)),
        Err(e) => Ok(text_result(e, true)),
    }
}

pub fn dispatch_jsonrpc(req: &Value) -> Option<Value> {
    let has_id = req.get("id").is_some();
    let id = req.get("id").cloned().unwrap_or(Value::Null);
    let method = req.get("method").and_then(|v| v.as_str()).unwrap_or("");
    let params = req.get("params").cloned().unwrap_or_else(|| json!({}));

    // Notifications without id do not require a JSON-RPC response.
    if !has_id && method.starts_with("notifications/") {
        return None;
    }

    let result = match method {
        "initialize" => Ok(json!({
            "protocolVersion": "2024-11-05",
            "capabilities": {
                "tools": {},
                "resources": {}
            },
            "serverInfo": {
                "name": "typesetok-cli-mcp",
                "version": env!("CARGO_PKG_VERSION")
            }
        })),
        "ping" => Ok(json!({})),
        "tools/list" => Ok(json!({ "tools": tools_schema() })),
        "resources/list" => Ok(json!({
            "resources": [
                {
                    "uri": "tok://capabilities/ir",
                    "name": "TypesetOK AI Action IR Capabilities (v3.0.0)",
                    "mimeType": "application/json"
                },
                {
                    "uri": "tok://capabilities/compact",
                    "name": "TypesetOK AI Action IR Capabilities (Compact)",
                    "mimeType": "application/json"
                }
            ]
        })),
        "resources/read" => {
            let uri = params.get("uri").and_then(|v| v.as_str()).unwrap_or("");
            if uri == "tok://capabilities/ir" {
                Ok(json!({
                    "contents": [{
                        "uri": uri,
                        "mimeType": "application/json",
                        "text": AI_CAPABILITIES_JSON
                    }]
                }))
            } else if uri == "tok://capabilities/compact" {
                Ok(json!({
                    "contents": [{
                        "uri": uri,
                        "mimeType": "application/json",
                        "text": tok_engine_service::ai_ir::build_compact_capabilities_json()
                    }]
                }))
            } else {
                Err((-32602, format!("Unknown resource URI: {uri}")))
            }
        }
        "tools/call" => {
            let tool = params.get("name").and_then(|v| v.as_str()).unwrap_or("");
            let args = params
                .get("arguments")
                .cloned()
                .unwrap_or_else(|| json!({}));
            handle_tool_call(tool, &args)
        }
        _ => Err((-32601, format!("Method not found: {method}"))),
    };

    Some(match result {
        Ok(res) => json!({ "jsonrpc": "2.0", "id": id, "result": res }),
        Err((code, msg)) => json!({
            "jsonrpc": "2.0",
            "id": id,
            "error": { "code": code, "message": msg }
        }),
    })
}

pub fn run_mcp_stdio() -> Result<(), Box<dyn std::error::Error>> {
    let stdin = io::stdin();
    let stdout = io::stdout();
    let mut out = stdout.lock();

    let mut reader = stdin.lock();
    loop {
        let mut line = String::new();
        let n = reader
            .by_ref()
            .take((MAX_STDIN_LINE_BYTES + 1) as u64)
            .read_line(&mut line)?;
        if n == 0 {
            break;
        }
        if n > MAX_STDIN_LINE_BYTES {
            let err = json!({
                "jsonrpc": "2.0",
                "id": null,
                "error": { "code": -32600, "message": "Request line exceeds 2 MB limit" }
            });
            serde_json::to_writer(&mut out, &err)?;
            out.write_all(b"\n")?;
            out.flush()?;
            // Drain remainder of oversized line
            if !line.ends_with('\n') {
                let mut discard = String::new();
                let _ = reader.read_line(&mut discard);
            }
            continue;
        }
        let trimmed = line.trim();
        if trimmed.is_empty() {
            continue;
        }
        let response = match serde_json::from_str::<Value>(trimmed) {
            Ok(req) => dispatch_jsonrpc(&req),
            Err(e) => Some(json!({
                "jsonrpc": "2.0",
                "id": null,
                "error": { "code": -32700, "message": format!("Parse error: {e}") }
            })),
        };
        if let Some(resp) = response {
            serde_json::to_writer(&mut out, &resp)?;
            out.write_all(b"\n")?;
            out.flush()?;
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn mcp_initialize_and_tools_list_return_valid_schema() {
        let init = dispatch_jsonrpc(&json!({
            "jsonrpc": "2.0",
            "id": 1,
            "method": "initialize",
            "params": {}
        }))
        .unwrap();
        assert_eq!(init["result"]["serverInfo"]["name"], "typesetok-cli-mcp");

        let list = dispatch_jsonrpc(&json!({
            "jsonrpc": "2.0",
            "id": 2,
            "method": "tools/list"
        }))
        .unwrap();
        let tools = list["result"]["tools"].as_array().unwrap();
        assert_eq!(tools.len(), 17);

        // Notifications omit response
        assert!(dispatch_jsonrpc(&json!({
            "jsonrpc": "2.0",
            "method": "notifications/initialized"
        }))
        .is_none());
    }

    #[test]
    fn mcp_tools_call_validate_ir_and_vocalize_and_translate() {
        let validate_resp = dispatch_jsonrpc(&json!({
            "jsonrpc": "2.0",
            "id": 3,
            "method": "tools/call",
            "params": {
                "name": "tok_validate_ir",
                "arguments": {
                    "planJson": "{\"summary\":\"ok\",\"actions\":[{\"op\":\"set_columns\",\"count\":2},{\"op\":\"set_grep_rule\",\"id\":\"x\",\"name\":\"bad\",\"pattern\":\"[\"}]}"
                }
            }
        }))
        .unwrap();
        let text = validate_resp["result"]["content"][0]["text"]
            .as_str()
            .unwrap();
        let parsed: Value = serde_json::from_str(text).unwrap();
        assert_eq!(parsed["acceptedActions"].as_array().unwrap().len(), 1);
        assert_eq!(parsed["rejectedActions"].as_array().unwrap().len(), 1);

        let voc_resp = dispatch_jsonrpc(&json!({
            "jsonrpc": "2.0",
            "id": 4,
            "method": "tools/call",
            "params": {
                "name": "tok_vocalize_text",
                "arguments": { "text": "שלום" }
            }
        }))
        .unwrap();
        assert!(voc_resp["result"].get("isError").is_none());

        let tr_resp = dispatch_jsonrpc(&json!({
            "jsonrpc": "2.0",
            "id": 5,
            "method": "tools/call",
            "params": {
                "name": "tok_translate_text",
                "arguments": { "text": "שלום", "direction": "he_to_en" }
            }
        }))
        .unwrap();
        assert_eq!(tr_resp["result"]["isError"], true);

        let tr_ar = dispatch_jsonrpc(&json!({
            "jsonrpc": "2.0",
            "id": 6,
            "method": "tools/call",
            "params": {
                "name": "tok_translate_text",
                "arguments": { "text": "שלום", "direction": "ar_to_he" }
            }
        }))
        .unwrap();
        assert_eq!(tr_ar["result"]["isError"], true);
    }
}
