# AI Action IR Engine, Multi-Turn Chat & MCP / ACP Agents

Opt-in AI and agent integration supporting the **v0.70 – v0.80 (AI Integration)** roadmap phase in TypesetOK.

## Core Architecture (Single Source of Truth)

1. **Capability Manifest JSON (v3.0.0 — 55 ops)** — [`schemas/ai/tok_ai_capabilities.json`](../schemas/ai/tok_ai_capabilities.json), embedded via `include_str!` into [`crates/tok-engine-service/src/ai_ir.rs`](../crates/tok-engine-service/src/ai_ir.rs). Shared identically by:
   - `tok-desktop` (in-app multi-turn AI chat + secured local HTTP/MCP/ACP API)
   - `tok-cli mcp` (standard MCP stdio server)
   - `packages/tok-ui` (UI snapshot builder, describer, and live executor)
2. **Rust IR Validator & `DocumentRoot` Applier** — [`crates/tok-engine-service/src/ai_ir.rs`](../crates/tok-engine-service/src/ai_ir.rs):
   - Strips reasoning blocks (`<think>`, `<reasoning>`, `<thought>`) and extracts JSON with a balanced-brace scanner that handles prose and fences containing braces.
   - Parses each op into `AiIrOp`, validates bounds/enums/hex colors/GREP regex syntax (`regex::RegexBuilder` with size limit), and length caps (max 64 actions/plan).
   - Separates `acceptedActions` from `rejectedActions` (with exact reasons; invalid ops never run) and emits `warnings` for snapshot cross-reference mismatches (`validate_ir_plan_with_snapshot`).
   - Provides single-pass repair prompt generation (`build_ir_repair_prompt`), `snapshot_document_root()`, and `apply_ir_to_document_root()` reusing `sacred_pages`, `toc_service`, `index_service`, `MasterPage`, `GrepRule`, `FootnoteApparatusConfig`, and `HebrewNormalizer`.
3. **In-App Multi-Turn Chat & Docked Side Panel (`AiWorkspacePanel.ts` / `AiAssistantModal.ts`)**:
   - **Layout Planner (IR):** sends up to 12 prior chat turns + enriched document snapshot JSON (including `grepRules`, `footnoteApparatuses`, `masterPages`, `frameOverrides`, `customFlowMetadata`, and cover metadata) + capability manifest JSON + optional page screenshot (real DOM-to-PNG capture via SVG `foreignObject`, or manual image upload). Includes quick typesetting presets, `Ctrl+Enter` submit, live request cancellation (`tok_ai_cancel`), streaming responses, surgical checkbox selection, select/deselect all, auto-repair badge, snapshot reference warnings, and one-click Undo Last Apply.
   - **Text Editing & Offline Helpers:** proofreading, style polish, punctuation, abbreviation expansion, heading structuring, citation extraction, sacred-text guard (`sacredTextGuard.ts`), smart chunking (`textChunker.ts`), and custom instructions with word-level diff preview and `+N / -M` word stats.
   - **Security & Provider Settings:** `tok_ai_api_key` and `tok_agent_api_token` are redacted from WebView bootstrap and `tok_read_settings()` (encrypted at rest via Windows DPAPI). Redirect targets are re-validated per hop against HTTPS/loopback/Safer-mode rules. Supports configurable temperature, timeout, context window (`num_ctx`), auto-repair retry, persistent house-style directive, OpenAI JSON mode with graceful fallback, and 4 provider types: Ollama, OpenAI-compatible (LM Studio, OpenAI, OpenRouter, vLLM), native Anthropic Messages API, and native Google Gemini API.
4. **Secured Local Agent API (`crates/tok-desktop/src/agent_api.rs`)**:
   - Disabled by default; blocked in Safer mode (`is_safer_environment()`).
   - Binds strictly to `127.0.0.1:<port>` (default `18495`), bounded concurrent worker threads (max 16).
   - OS-CSPRNG 256-bit Bearer token (`tok_agent_api_token`) verified in constant time.
   - Mandatory `Host` header check (DNS rebinding guard), strict URL-parsed `Origin` check, and rejection of chunked `Transfer-Encoding`.
   - Read-only by default; live IR dispatch requires explicit opt-in (`tok_agent_api_allow_writes`). Snapshot stays synced on repagination and section inserts; async section ops are serialized to avoid races.
   - Routes:
     - `GET /health` (minimal unauthenticated status)
     - `GET /api/v1/capabilities` (Bearer auth)
     - `GET /api/v1/document/snapshot` (Bearer auth)
     - `POST /api/v1/ir/validate` (Bearer auth — includes snapshot warnings)
     - `POST /api/v1/ir/apply` (Bearer auth + writes enabled)
     - `POST /mcp` & `POST /acp` (Bearer auth — MCP / ACP JSON-RPC 2.0, notifications return `204`, 23 tools: `tok_get_capabilities`, `tok_typeset_document`, `tok_get_document_snapshot`, `tok_validate_ir`, `tok_apply_ir`, `tok_proofread_sacred`, `tok_preflight`, `tok_generate_toc`, `tok_generate_indexes`, `tok_vocalize_text`, `tok_translate_text`, `tok_create_document`, `tok_open_document`, `tok_save_document`, `tok_close_document`, `tok_list_documents`, `tok_import_docx`, `tok_export_pdf`, `tok_export_html`, `tok_render_page_preview`, `tok_get_layout_diagnostics`, `tok_list_installed_fonts`, `tok_get_audit_log`; 3 resources: `tok://capabilities/ir`, `tok://document/snapshot`, `tok://document/preflight`).
5. **Headless MCP Stdio Server (`tok-cli mcp` — [`crates/tok-cli/src/mcp.rs`](../crates/tok-cli/src/mcp.rs))**:
   - Standard newline-delimited JSON-RPC 2.0 over stdin/stdout (zero network port).
   - Tools (17): `tok_get_capabilities`, `tok_validate_ir`, `tok_inspect_document`, `tok_apply_ir`, `tok_typeset_document`, `tok_render_pdf`, `tok_preflight`, `tok_proofread_sacred`, `tok_vocalize_text`, `tok_translate_text`, `tok_generate_toc`, `tok_generate_indexes`, `tok_create_document`, `tok_export_html`, `tok_render_page_preview`, `tok_get_layout_diagnostics`, `tok_list_installed_fonts`.
   - Resources (2): `tok://capabilities/ir`, `tok://capabilities/compact`.
6. **External Translation API (`crates/tok-desktop/src/translator.rs`)**:
   - `tok_translate_text` and the in-app `TranslateModal` delegate Hebrew/English translation to user-configured external APIs (with Windows DPAPI-encrypted key storage), sharing common types from `tok-core::translate` and DOCX/PDF text extraction from `tok-engine-service::doc_translate`. An `OfflineLocal` provider scaffold (`translation_models` manifest discovery) also exists without bundled offline model weights.

## All 55 IR Operations (v3.0.0)

- **Page & Geometry (6):** `set_page_size`, `set_margins`, `set_columns`, `set_binding_right`, `set_baseline_grid`, `set_frame_geometry`
- **Template & Typography (5):** `set_template`, `set_layout_template_preset`, `set_typography_policy`, `set_justification`, `set_masoretic_options`
- **Headers, Numbering & Footnotes (5):** `set_page_numbering`, `set_running_header`, `set_footnotes`, `configure_footnote_apparatus`, `set_sidenote_margin_side`
- **Styles & Formatting (11):** `update_style`, `apply_paragraph_style`, `set_paragraph_style_id`, `batch_apply_paragraph_style`, `duplicate_style`, `delete_style`, `apply_text_span_style`, `apply_span_style`, `set_drop_cap`, `set_paragraph_break`, `set_gematria_format`
- **GREP & Preflight Rules (4):** `set_grep_rule`, `delete_grep_rule`, `toggle_grep_rule`, `add_preflight_waiver`
- **Content & Structure (15):** `set_document_title`, `replace_paragraph_text`, `find_and_replace`, `insert_paragraph`, `insert_paragraphs_batch`, `replace_flow_content`, `delete_paragraph`, `move_paragraph`, `add_flow`, `set_active_flow`, `set_commentary_sync_mode`, `add_anchor`, `clear_anchors`, `set_section_properties`, `set_cover_and_frontmatter`
- **Publishing, Text Tools & Master Pages (9):** `run_text_cleanup`, `vocalize_paragraph`, `translate_paragraph`, `insert_dedication_page`, `insert_divider_page`, `insert_toc`, `insert_torah_index`, `set_master_page`, `assign_master_page`
