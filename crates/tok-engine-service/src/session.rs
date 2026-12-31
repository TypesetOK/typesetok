use crate::document::{
    build_font_manager, load_package_or_doc, manifest_for_root, parse_document_json,
    run_builtin_plugins,
};
use crate::error::EngineServiceError;
use crate::export::{
    evaluate_preflight, render_html_string, render_pdf_bytes, PdfRenderRequest, PreflightRequest,
};
use crate::io::write_atomic;
use serde::Serialize;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::{SystemTime, UNIX_EPOCH};
use tok_core::id::NodeId;
use tok_core::model::{DocumentModel, DocumentRoot};
use tok_core::transaction::{CompoundTransaction, TransactionStack};
use tok_pdf::preflight::PreflightReport;
use tok_plugin_host::PluginHost;
use tok_storage::package::{TokManifest, TokPackage};
use tok_typeset::engine::{TypesettingEngine, TypesettingEngineConfig};
use tok_typeset::font::FontManager;
use tok_typeset::geometry::PageLayoutBox;
use tok_typeset::incremental::IncrementalTypesetDiagnostics;
use tok_typeset::layout_cache::CacheMetricsSnapshot;

#[derive(Debug, Clone, PartialEq, Eq)]
struct AssetsSourceFingerprint {
    path: PathBuf,
    len: u64,
    modified_nanos: u128,
}

#[derive(Debug, Clone, PartialEq, Eq)]
struct FontsDirFingerprint {
    dir: PathBuf,
    files: Vec<(String, u64, u128)>,
}

fn modified_nanos(meta: &fs::Metadata) -> u128 {
    meta.modified()
        .ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_nanos())
        .unwrap_or(0)
}

fn compute_assets_fingerprint(path: &Path) -> Option<AssetsSourceFingerprint> {
    let meta = fs::metadata(path).ok()?;
    Some(AssetsSourceFingerprint {
        path: path.to_path_buf(),
        len: meta.len(),
        modified_nanos: modified_nanos(&meta),
    })
}

fn compute_fonts_dir_fingerprint(dir: &Path) -> Option<FontsDirFingerprint> {
    let entries = fs::read_dir(dir).ok()?;
    let mut files = Vec::new();
    for entry in entries.flatten() {
        let p = entry.path();
        if !p.is_file() {
            continue;
        }
        let is_font = p
            .extension()
            .and_then(|s| s.to_str())
            .is_some_and(|ext| ext.eq_ignore_ascii_case("ttf") || ext.eq_ignore_ascii_case("otf"));
        if !is_font {
            continue;
        }
        let name = entry.file_name().to_string_lossy().into_owned();
        if let Ok(meta) = entry.metadata() {
            files.push((name, meta.len(), modified_nanos(&meta)));
        }
    }
    files.sort();
    Some(FontsDirFingerprint {
        dir: dir.to_path_buf(),
        files,
    })
}

/// Returns `true` only when `target_id` exists in both documents and no other field, style,
/// section property, or sibling paragraph differs between `prev` and `next`.
fn only_paragraph_changed(prev: &DocumentRoot, next: &DocumentRoot, target_id: NodeId) -> bool {
    if prev.id != next.id
        || prev.metadata != next.metadata
        || prev.paragraph_styles != next.paragraph_styles
        || prev.character_styles != next.character_styles
        || prev.outline != next.outline
        || prev.cross_references != next.cross_references
        || prev.running_header != next.running_header
        || prev.footnote_apparatus != next.footnote_apparatus
        || prev.footnote_apparatuses != next.footnote_apparatuses
        || prev.grep_rules != next.grep_rules
        || prev.dependency_tracker != next.dependency_tracker
        || prev.multi_flow_anchors != next.multi_flow_anchors
        || prev.commentary_sync_mode != next.commentary_sync_mode
        || prev.master_pages != next.master_pages
        || prev.track_changes_enabled != next.track_changes_enabled
        || prev.track_changes_view != next.track_changes_view
        || prev.sections.len() != next.sections.len()
    {
        return false;
    }

    let mut found_target = false;
    for (ps, ns) in prev.sections.iter().zip(next.sections.iter()) {
        if ps.id != ns.id
            || ps.name != ns.name
            || ps.page_style != ns.page_style
            || ps.layout_kind != ns.layout_kind
            || ps.column_proportions != ns.column_proportions
            || ps.expansion_flow_id != ns.expansion_flow_id
            || ps.anchors != ns.anchors
            || ps.start_on_odd_page != ns.start_on_odd_page
            || ps.page_break_mode != ns.page_break_mode
            || ps.column_count != ns.column_count
            || ps.column_gutter_pt != ns.column_gutter_pt
            || ps.column_distribution != ns.column_distribution
            || ps.draw_column_rule != ns.draw_column_rule
            || ps.sidenote_config != ns.sidenote_config
            || ps.running_header != ns.running_header
            || ps.master_page_id != ns.master_page_id
            || ps.frame_graph != ns.frame_graph
            || ps.flows.len() != ns.flows.len()
        {
            return false;
        }
        for (pf, nf) in ps.flows.iter().zip(ns.flows.iter()) {
            if pf.id != nf.id
                || pf.flow_type != nf.flow_type
                || pf.width_ratio != nf.width_ratio
                || pf.placement_role != nf.placement_role
                || pf.paragraphs.len() != nf.paragraphs.len()
            {
                return false;
            }
            for (pp, np) in pf.paragraphs.iter().zip(nf.paragraphs.iter()) {
                if pp.id != np.id {
                    return false;
                }
                if pp.id == target_id {
                    found_target = true;
                } else if pp != np {
                    return false;
                }
            }
        }
    }
    found_target
}

fn is_single_section_multi_flow(doc: &DocumentRoot) -> bool {
    if doc.sections.len() != 1 {
        return false;
    }
    let sec = &doc.sections[0];
    let non_fn_flows = sec
        .flows
        .iter()
        .filter(|f| f.flow_type != tok_core::model::FlowType::Footnote)
        .count();
    if non_fn_flows > 1 {
        return true;
    }
    let col_req = sec.column_count.unwrap_or(1).clamp(1, 6);
    if col_req > 1 || sec.flows.len() <= 1 {
        return false;
    }
    let has_span_all = sec
        .main_flow()
        .or_else(|| sec.flows.first())
        .is_some_and(|f| {
            f.paragraphs.iter().any(|p| {
                p.style_patches
                    .last()
                    .and_then(|patch| patch.column_span)
                    .or_else(|| {
                        doc.paragraph_styles
                            .iter()
                            .find(|s| s.id == p.style_id)
                            .map(|s| s.column_span)
                    })
                    == Some(tok_core::styles::ColumnSpanMode::SpanAllColumns)
            })
        });
    !has_span_all
}

/// Output returned by [`WorkspaceSession::typeset_document`].
#[derive(Debug, Clone, Serialize)]
pub struct TypesetOutput {
    pub pages: Vec<PageLayoutBox>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub preflight: Option<PreflightReport>,
}

/// Stateful in-process engine session holding the active document, persistent
/// [`FontManager`], warm [`TypesettingEngine`] paragraph cache, and [`PluginHost`].
pub struct WorkspaceSession {
    document: Option<DocumentModel>,
    manifest: TokManifest,
    assets_package: Option<TokPackage>,
    assets_source_fingerprint: Option<AssetsSourceFingerprint>,
    fonts_dir_fingerprint: Option<FontsDirFingerprint>,
    engine: TypesettingEngine,
    plugin_host: PluginHost,
    last_pages: Vec<Arc<PageLayoutBox>>,
    last_document_id: Option<NodeId>,
    tx_stack: TransactionStack,
    /// Standard and bleed the post-typeset print check is evaluated against (the export settings).
    preflight_request: PreflightRequest,
}

const _: fn() = || {
    fn assert_send<T: Send>() {}
    assert_send::<WorkspaceSession>();
};

/// Applies custom footnote separator width (`footnoteSeparatorPct` / `footnoteSeparatorWidthRatio`)
/// and optional center ornament (`footnoteSeparatorOrnament`) from `document_settings` onto pages.
fn apply_footnote_separator_rules(root: &DocumentRoot, pages: &mut [PageLayoutBox]) {
    let Some(ref settings) = root.metadata.document_settings else {
        return;
    };
    let ratio_opt = settings
        .get("footnoteSeparatorWidthRatio")
        .and_then(|v| v.as_f64())
        .or_else(|| {
            settings
                .get("footnoteSeparatorPct")
                .and_then(|v| v.as_f64())
                .map(|pct| pct / 100.0)
        });
    let ornament_id = settings
        .get("footnoteSeparatorOrnament")
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty());

    if ratio_opt.is_none() && ornament_id.is_none() {
        return;
    }
    let ratio = ratio_opt.unwrap_or(0.33).clamp(0.05, 1.0) as f32;
    let is_rtl = root.metadata.progression == tok_core::styles::Progression::Rtl;

    for page in pages.iter_mut() {
        let mut fn_frames: Vec<(f32, f32, f32)> = page
            .frames
            .iter()
            .filter(|f| {
                !f.lines.is_empty()
                    && (f.flow_id == "notes"
                        || f.flow_id == "footnote"
                        || f.flow_id == "sources"
                        || f.flow_id == "biurim"
                        || f.flow_id.contains("note")
                        || f.flow_id.contains("apparatus"))
            })
            .map(|f| (f.rect.x, f.rect.y, f.rect.width))
            .collect();
        fn_frames.sort_by(|a, b| a.1.total_cmp(&b.1));
        if let Some(&(fx, fy, fw)) = fn_frames.first() {
            let rule_y = fy - 2.5;
            let rule_len = (fw * ratio).max(18.0);
            let (x1, x2) = if is_rtl {
                (fx + fw - rule_len, fx + fw)
            } else {
                (fx, fx + rule_len)
            };
            if let Some(orn_id) = ornament_id {
                let aspect = tok_pdf::ornament::BuiltinOrnaments::find(orn_id)
                    .filter(|spec| spec.default_height_pt > 0.0)
                    .map(|spec| (spec.default_width_pt / spec.default_height_pt).clamp(1.2, 14.0))
                    .unwrap_or(6.5);
                let orn_h = 11.0_f32;
                let max_w = rule_len.max(48.0).min(fw * 0.9);
                let orn_w = (orn_h * aspect).min(max_w);
                let actual_h = (orn_w / aspect).max(7.0);
                let mid_x = (x1 + x2) * 0.5 - orn_w * 0.5;
                page.ornaments
                    .push(tok_typeset::geometry::PlacedOrnamentBox {
                        ornament_id: orn_id.to_string(),
                        asset_path: None,
                        rect: tok_typeset::geometry::PhysicalRect::new(
                            mid_x,
                            rule_y - actual_h * 0.5,
                            orn_w,
                            actual_h,
                        ),
                        color: tok_core::styles::Color::default(),
                    });
            } else {
                page.column_rules.push((x1, rule_y, x2, rule_y));
            }
        }
    }
}

impl Default for WorkspaceSession {
    fn default() -> Self {
        Self::new()
    }
}

impl WorkspaceSession {
    /// Creates a new session with embedded fonts preloaded once in RAM.
    pub fn new() -> Self {
        Self {
            document: None,
            manifest: TokManifest::default(),
            assets_package: None,
            assets_source_fingerprint: None,
            fonts_dir_fingerprint: None,
            engine: TypesettingEngine::new(TypesettingEngineConfig::default()),
            plugin_host: PluginHost::with_builtin_plugins(),
            last_pages: Vec::new(),
            last_document_id: None,
            tx_stack: TransactionStack::new(250),
            preflight_request: PreflightRequest::default(),
        }
    }

    /// Sets the standard and bleed used by the print check that runs after typesetting,
    /// so it matches the export settings instead of the built-in defaults.
    pub fn set_preflight_request(&mut self, req: PreflightRequest) {
        self.preflight_request = req;
    }

    pub fn document(&self) -> Option<&DocumentModel> {
        self.document.as_ref()
    }

    pub fn document_mut(&mut self) -> Option<&mut DocumentModel> {
        self.document.as_mut()
    }

    pub fn set_document(&mut self, model: DocumentModel) {
        self.manifest = manifest_for_root(model.root());
        self.last_document_id = Some(model.root().id);
        self.document = Some(model);
        self.last_pages.clear();
        self.engine.clear_cache();
    }

    pub fn clear_document(&mut self) {
        self.document = None;
        self.assets_package = None;
        self.assets_source_fingerprint = None;
        self.last_pages.clear();
        self.last_document_id = None;
        self.engine.clear_cache();
    }

    pub fn retypeset_active(
        &mut self,
        with_preflight: bool,
    ) -> Result<TypesetOutput, EngineServiceError> {
        let root = self
            .document
            .as_ref()
            .ok_or_else(|| EngineServiceError::Validation("No active document loaded".to_string()))?
            .root()
            .clone();
        Ok(self.typeset_document(&root, with_preflight))
    }

    pub fn clear_cache(&mut self) {
        self.engine.clear_cache();
        self.last_pages.clear();
    }

    /// Mutates the active document's `DocumentOutline` (initializing one if absent) and
    /// persists the updated `DocumentRoot` back into the session.
    pub fn mutate_outline<F, R>(&mut self, f: F) -> Result<R, EngineServiceError>
    where
        F: FnOnce(&mut tok_core::outline::DocumentOutline) -> R,
    {
        let doc = self.document.as_mut().ok_or_else(|| {
            EngineServiceError::Validation("No active document in workspace session".to_string())
        })?;
        let mut root = (*doc.snapshot()).clone();
        let mut outline = root.outline.take().unwrap_or_default();
        let res = f(&mut outline);
        root.outline = Some(outline);
        doc.update_root(root);
        Ok(res)
    }

    pub fn manifest(&self) -> &TokManifest {
        &self.manifest
    }

    pub fn last_pages(&self) -> &[Arc<PageLayoutBox>] {
        &self.last_pages
    }

    fn last_pages_owned(&self) -> Vec<PageLayoutBox> {
        self.last_pages.iter().map(|p| (**p).clone()).collect()
    }

    pub fn font_manager(&self) -> &FontManager {
        &self.engine.font_manager
    }

    pub fn plugin_host(&self) -> &PluginHost {
        &self.plugin_host
    }

    pub fn cache_metrics(&self) -> CacheMetricsSnapshot {
        self.engine.cache_metrics()
    }

    pub fn assets_package(&self) -> Option<&TokPackage> {
        self.assets_package.as_ref()
    }

    /// Reads raw bytes for an embedded package asset (e.g. `"images/photo.png"` or `"ornaments/flourish.svg"`).
    pub fn get_asset_bytes(&self, asset_path: &str) -> Option<Vec<u8>> {
        self.assets_package
            .as_ref()
            .and_then(|pkg| pkg.assets.get(asset_path).cloned())
    }

    /// Adds or replaces an embedded asset inside the active package so it is served in preview,
    /// included in PDF export, and persisted on next `.tok` save.
    pub fn add_package_asset(&mut self, asset_path: String, bytes: Vec<u8>) {
        let pkg = self.assets_package.get_or_insert_with(TokPackage::new);
        pkg.add_asset(asset_path, bytes);
    }

    /// Synchronizes external fonts and `.tok` package assets only when fingerprints change,
    /// avoiding redundant font parsing and preserving the warm paragraph layout cache across edits.
    pub fn sync_fonts_and_assets(
        &mut self,
        fonts_dir: Option<&Path>,
        assets_from: Option<&Path>,
        inline_pkg: Option<TokPackage>,
    ) {
        let next_fonts_fp = fonts_dir.and_then(compute_fonts_dir_fingerprint);
        let fonts_changed = next_fonts_fp != self.fonts_dir_fingerprint;

        let next_assets_fp = assets_from.and_then(compute_assets_fingerprint);
        let same_fingerprinted_assets = next_assets_fp.is_some()
            && next_assets_fp == self.assets_source_fingerprint
            && self.assets_package.is_some();
        let assets_changed = (inline_pkg.is_some() && !same_fingerprinted_assets)
            || next_assets_fp != self.assets_source_fingerprint
            || (assets_from.is_none() && self.assets_package.is_some() && inline_pkg.is_none());

        if !fonts_changed && !assets_changed {
            return;
        }

        if let Some(pkg) = inline_pkg {
            if !same_fingerprinted_assets {
                self.assets_package = Some(pkg);
                self.assets_source_fingerprint = next_assets_fp;
            }
        } else if assets_changed {
            self.assets_package =
                assets_from.and_then(|p| TokPackage::open(p).ok().map(|(_, pkg)| pkg));
            self.assets_source_fingerprint = next_assets_fp;
        }

        self.fonts_dir_fingerprint = next_fonts_fp;
        self.engine.font_manager = build_font_manager(fonts_dir, self.assets_package.as_ref());
        self.engine.clear_cache();
        self.last_pages.clear();
    }

    /// Typesets `root` using the persistent [`TypesettingEngine`] and its warm paragraph cache.
    pub fn typeset_document(&mut self, root: &DocumentRoot, with_preflight: bool) -> TypesetOutput {
        if self.last_document_id != Some(root.id) {
            self.engine.clear_cache();
            self.last_pages.clear();
        }

        let config = TypesettingEngineConfig::from_document_root(root);
        if self.engine.config() != &config {
            self.engine.set_config(config);
            self.last_pages.clear();
        }

        let mut pages = self.engine.typeset_document(root);
        apply_footnote_separator_rules(root, &mut pages);
        let manifest = manifest_for_root(root);

        let preflight = if with_preflight {
            Some(evaluate_preflight(
                root,
                &pages,
                &self.engine.font_manager,
                self.assets_package.as_ref(),
                &self.preflight_request,
            ))
        } else {
            None
        };

        self.document = Some(DocumentModel::new(root.clone()));
        self.manifest = manifest;
        self.last_document_id = Some(root.id);
        self.last_pages = pages.iter().cloned().map(Arc::new).collect();

        TypesetOutput { pages, preflight }
    }

    /// Incrementally typesets `root` against the session's previous page layout.
    pub fn typeset_incremental(
        &mut self,
        root: &DocumentRoot,
        modified_node_id: Option<NodeId>,
    ) -> (Vec<Arc<PageLayoutBox>>, IncrementalTypesetDiagnostics) {
        self.typeset_incremental_owned(root.clone(), modified_node_id)
    }

    /// Incrementally typesets an owned `root` without cloning the entire document tree.
    pub fn typeset_incremental_owned(
        &mut self,
        root: DocumentRoot,
        modified_node_id: Option<NodeId>,
    ) -> (Vec<Arc<PageLayoutBox>>, IncrementalTypesetDiagnostics) {
        if self.last_document_id != Some(root.id) {
            self.engine.clear_cache();
            self.last_pages.clear();
        }

        let config = TypesettingEngineConfig::from_document_root(&root);
        if self.engine.config() != &config {
            self.engine.set_config(config);
            self.last_pages.clear();
        }

        // Verify modified_node_id truly represents the only change vs self.document so a stale
        // node id from a previous edit can never short-circuit the zero-cascade fast path.
        let verified_modified_id = match (modified_node_id, self.document.as_ref()) {
            (Some(target_id), Some(prev_doc))
                if only_paragraph_changed(prev_doc.root(), &root, target_id) =>
            {
                Some(target_id)
            }
            _ => None,
        };

        let (pages, diag) = if is_single_section_multi_flow(&root) {
            let prev_owned = self.last_pages_owned();
            let (p, d) = self.engine.typeset_document_multi_flow_incremental(
                &root,
                &prev_owned,
                verified_modified_id,
            );
            (p.into_iter().map(Arc::new).collect(), d)
        } else {
            self.engine.typeset_document_incremental_arcs(
                &root,
                &self.last_pages,
                verified_modified_id,
            )
        };

        let root_id = root.id;
        self.manifest = manifest_for_root(&root);
        self.document = Some(DocumentModel::new(root));
        self.last_document_id = Some(root_id);
        self.last_pages = pages.clone();

        (pages, diag)
    }

    /// Opens a `.tok` package (or JSON/demo input) into this session and syncs its fonts/assets.
    pub fn open_package(
        &mut self,
        input: &Path,
        fonts_dir: Option<&Path>,
    ) -> Result<&DocumentModel, EngineServiceError> {
        let input_str = input
            .to_str()
            .ok_or_else(|| EngineServiceError::Validation("Invalid non-UTF8 path".to_string()))?;
        let (doc, manifest, pkg_opt) = load_package_or_doc(input_str, 1)?;
        self.sync_fonts_and_assets(fonts_dir, Some(input), pkg_opt);
        self.manifest = manifest;
        self.last_document_id = Some(doc.root().id);
        self.last_pages.clear();
        self.engine.clear_cache();
        self.tx_stack.clear();
        self.document = Some(doc);
        Ok(self.document.as_ref().expect("document just stored"))
    }

    /// Saves the active session document to a `.tok` package at `output`.
    pub fn save_active_package(
        &self,
        output: &Path,
        _fonts_dir: Option<&Path>,
    ) -> Result<(), EngineServiceError> {
        let doc = self.document.as_ref().ok_or_else(|| {
            EngineServiceError::Validation("No active document in workspace session".to_string())
        })?;
        crate::document::save_package_with_font_manager(
            doc,
            self.manifest.clone(),
            output,
            self.assets_package.as_ref(),
            &self.engine.font_manager,
        )
    }

    fn prepare_session_target(
        &mut self,
        document_json: Option<&str>,
        input_path: Option<&Path>,
        fonts_dir: Option<&Path>,
        assets_from: Option<&Path>,
        demo_paragraphs: usize,
    ) -> Result<DocumentModel, EngineServiceError> {
        let (doc, pkg_opt, fallback_assets) = if let Some(json_str) = document_json {
            let (model, _) = parse_document_json(json_str)?;
            (model, None, None)
        } else if let Some(path) = input_path {
            let path_str = path.to_str().ok_or_else(|| {
                EngineServiceError::Validation("Invalid non-UTF8 path".to_string())
            })?;
            let (model, _, pkg) = load_package_or_doc(path_str, demo_paragraphs)?;
            let inline_src = if pkg.is_some() { Some(path) } else { None };
            (model, pkg, inline_src)
        } else {
            return Err(EngineServiceError::Validation(
                "Either document_json or input_path must be provided".to_string(),
            ));
        };

        let effective_assets_from = assets_from.or(fallback_assets);
        let inline_pkg = if assets_from.is_some() && assets_from != fallback_assets {
            None
        } else {
            pkg_opt
        };
        self.sync_fonts_and_assets(fonts_dir, effective_assets_from, inline_pkg);
        Ok(doc)
    }

    fn ensure_active_layout(&mut self) -> Result<DocumentRoot, EngineServiceError> {
        let doc_root = self
            .document
            .as_ref()
            .ok_or_else(|| {
                EngineServiceError::Validation(
                    "No active document in workspace session".to_string(),
                )
            })?
            .root()
            .clone();

        if self.last_pages.is_empty() || self.last_document_id != Some(doc_root.id) {
            let config = TypesettingEngineConfig::from_document_root(&doc_root);
            self.engine.set_config(config);
            self.last_pages = self
                .engine
                .typeset_document(&doc_root)
                .into_iter()
                .map(Arc::new)
                .collect();
            self.last_document_id = Some(doc_root.id);
        }

        Ok(doc_root)
    }

    /// Loads or parses a document target, syncs fonts/assets, and typesets via the persistent session.
    pub fn typeset_json_or_path(
        &mut self,
        document_json: Option<&str>,
        input_path: Option<&Path>,
        fonts_dir: Option<&Path>,
        assets_from: Option<&Path>,
        with_preflight: bool,
    ) -> Result<TypesetOutput, EngineServiceError> {
        self.typeset_json_or_path_with_mode(
            document_json,
            input_path,
            fonts_dir,
            assets_from,
            with_preflight,
            false,
            None,
        )
    }

    /// Loads or parses a document target, syncs fonts/assets, and typesets incrementally when eligible.
    #[allow(clippy::too_many_arguments)]
    pub fn typeset_json_or_path_with_mode(
        &mut self,
        document_json: Option<&str>,
        input_path: Option<&Path>,
        fonts_dir: Option<&Path>,
        assets_from: Option<&Path>,
        with_preflight: bool,
        incremental: bool,
        modified_node_id: Option<NodeId>,
    ) -> Result<TypesetOutput, EngineServiceError> {
        let doc =
            self.prepare_session_target(document_json, input_path, fonts_dir, assets_from, 20)?;
        let root = doc.root().clone();
        let can_incremental = incremental
            && self.last_document_id == Some(root.id)
            && !self.last_pages.is_empty()
            && self.engine.config() == &TypesettingEngineConfig::from_document_root(&root);
        if can_incremental {
            let (arc_pages, _diag) = self.typeset_incremental_owned(root, modified_node_id);
            let mut pages: Vec<PageLayoutBox> = arc_pages.iter().map(|p| (**p).clone()).collect();
            if let Some(doc_ref) = self.document.as_ref() {
                apply_footnote_separator_rules(doc_ref.root(), &mut pages);
            }
            let preflight = if with_preflight {
                self.document.as_ref().map(|doc_ref| {
                    evaluate_preflight(
                        doc_ref.root(),
                        &pages,
                        &self.engine.font_manager,
                        self.assets_package.as_ref(),
                        &self.preflight_request,
                    )
                })
            } else {
                None
            };
            self.last_pages = pages.iter().cloned().map(Arc::new).collect();
            Ok(TypesetOutput { pages, preflight })
        } else {
            Ok(self.typeset_document(&root, with_preflight))
        }
    }

    /// Parses JSON document state, syncs external fonts/assets, and atomically writes a `.tok` package.
    pub fn save_document_json(
        &mut self,
        document_json: &str,
        output_path: &Path,
        fonts_dir: Option<&Path>,
        assets_from: Option<&Path>,
    ) -> Result<(), EngineServiceError> {
        let (doc, manifest) = parse_document_json(document_json)?;
        self.sync_fonts_and_assets(fonts_dir, assets_from, None);
        crate::document::save_package_with_font_manager(
            &doc,
            manifest.clone(),
            output_path,
            self.assets_package.as_ref(),
            &self.engine.font_manager,
        )?;
        self.document = Some(doc);
        self.manifest = manifest;
        if assets_from == Some(output_path) {
            self.assets_source_fingerprint = compute_assets_fingerprint(output_path);
        }
        Ok(())
    }

    /// Typesets (if target provided) and atomically writes an ISO PDF/X export to `output_path`.
    pub fn render_pdf_from_json_or_path(
        &mut self,
        document_json: Option<&str>,
        input_path: Option<&Path>,
        output_path: &Path,
        fonts_dir: Option<&Path>,
        assets_from: Option<&Path>,
        req: &PdfRenderRequest,
    ) -> Result<usize, EngineServiceError> {
        if document_json.is_some() || input_path.is_some() {
            let doc =
                self.prepare_session_target(document_json, input_path, fonts_dir, assets_from, 30)?;
            self.typeset_document(doc.root(), false);
        } else if fonts_dir.is_some() || assets_from.is_some() {
            self.sync_fonts_and_assets(fonts_dir, assets_from, None);
        }
        let pdf_bytes = self.render_active_pdf(req)?;
        write_atomic(output_path, &pdf_bytes)?;
        Ok(pdf_bytes.len())
    }

    /// Same as [`Self::render_pdf_from_json_or_path`], but returns the PDF bytes instead of
    /// writing a file (used for the pre-export preview).
    pub fn render_pdf_bytes_from_json_or_path(
        &mut self,
        document_json: Option<&str>,
        input_path: Option<&Path>,
        fonts_dir: Option<&Path>,
        assets_from: Option<&Path>,
        req: &PdfRenderRequest,
    ) -> Result<Vec<u8>, EngineServiceError> {
        if document_json.is_some() || input_path.is_some() {
            let doc =
                self.prepare_session_target(document_json, input_path, fonts_dir, assets_from, 30)?;
            self.typeset_document(doc.root(), false);
        } else if fonts_dir.is_some() || assets_from.is_some() {
            self.sync_fonts_and_assets(fonts_dir, assets_from, None);
        }
        self.render_active_pdf(req)
    }

    /// Typesets (if target provided) and atomically writes pre-paginated HTML to `output_path`.
    pub fn render_html_from_json_or_path(
        &mut self,
        document_json: Option<&str>,
        input_path: Option<&Path>,
        output_path: &Path,
        fonts_dir: Option<&Path>,
        assets_from: Option<&Path>,
    ) -> Result<usize, EngineServiceError> {
        if document_json.is_some() || input_path.is_some() {
            let doc =
                self.prepare_session_target(document_json, input_path, fonts_dir, assets_from, 20)?;
            self.typeset_document(doc.root(), false);
        } else if fonts_dir.is_some() || assets_from.is_some() {
            self.sync_fonts_and_assets(fonts_dir, assets_from, None);
        }
        let html = self.render_active_html()?;
        write_atomic(output_path, html.as_bytes())?;
        Ok(html.len())
    }

    /// Runs prepress preflight diagnostics against a provided target or active session document.
    pub fn run_preflight_from_json_or_path(
        &mut self,
        document_json: Option<&str>,
        input_path: Option<&Path>,
        fonts_dir: Option<&Path>,
        assets_from: Option<&Path>,
        req: &PreflightRequest,
    ) -> Result<PreflightReport, EngineServiceError> {
        if document_json.is_some() || input_path.is_some() {
            let doc =
                self.prepare_session_target(document_json, input_path, fonts_dir, assets_from, 1)?;
            self.typeset_document(doc.root(), false);
        } else if fonts_dir.is_some() || assets_from.is_some() {
            self.sync_fonts_and_assets(fonts_dir, assets_from, None);
        }
        let doc_root = self.ensure_active_layout()?;
        let pages = self.last_pages_owned();
        Ok(evaluate_preflight(
            &doc_root,
            &pages,
            &self.engine.font_manager,
            self.assets_package.as_ref(),
            req,
        ))
    }

    /// Typesets (if needed) and exports the active document to ISO PDF/X bytes.
    pub fn render_active_pdf(
        &mut self,
        req: &PdfRenderRequest,
    ) -> Result<Vec<u8>, EngineServiceError> {
        let doc_root = self.ensure_active_layout()?;
        let pages = self.last_pages_owned();

        render_pdf_bytes(
            &doc_root,
            &self.manifest,
            &pages,
            &self.engine.font_manager,
            self.assets_package.as_ref(),
            req,
        )
    }

    /// Typesets (if needed) and exports the active document to pre-paginated HTML.
    pub fn render_active_html(&mut self) -> Result<String, EngineServiceError> {
        let _ = self.ensure_active_layout()?;
        let pages = self.last_pages_owned();
        Ok(render_html_string(&pages))
    }

    /// Applies an atomic [`CompoundTransaction`] to the active document via `TransactionStack`.
    pub fn apply_transaction(
        &mut self,
        tx: CompoundTransaction,
        coalesce: bool,
    ) -> Result<Option<NodeId>, EngineServiceError> {
        let doc = self.document.as_mut().ok_or_else(|| {
            EngineServiceError::Validation("No active document in workspace session".to_string())
        })?;
        let modified_id = tx
            .operations
            .iter()
            .filter_map(|op| op.affected_node_id())
            .fold(None, |acc: Option<NodeId>, id| match acc {
                None => Some(id),
                Some(prev) if prev == id => Some(prev),
                Some(_) => None,
            });
        let root = doc.root_mut();
        if coalesce {
            let now_ms = SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .map(|d| d.as_millis() as u64)
                .unwrap_or(0);
            self.tx_stack
                .apply_coalesced(tx, root, now_ms, 500)
                .map_err(|e| EngineServiceError::Validation(e.to_string()))?;
        } else {
            self.tx_stack
                .apply(tx, root)
                .map_err(|e| EngineServiceError::Validation(e.to_string()))?;
        }
        Ok(modified_id)
    }

    pub fn undo(&mut self) -> Result<bool, EngineServiceError> {
        if !self.tx_stack.can_undo() {
            return Ok(false);
        }
        let doc = self.document.as_mut().ok_or_else(|| {
            EngineServiceError::Validation("No active document in workspace session".to_string())
        })?;
        self.tx_stack
            .undo(doc.root_mut())
            .map_err(|e| EngineServiceError::Validation(e.to_string()))?;
        Ok(true)
    }

    pub fn redo(&mut self) -> Result<bool, EngineServiceError> {
        if !self.tx_stack.can_redo() {
            return Ok(false);
        }
        let doc = self.document.as_mut().ok_or_else(|| {
            EngineServiceError::Validation("No active document in workspace session".to_string())
        })?;
        self.tx_stack
            .redo(doc.root_mut())
            .map_err(|e| EngineServiceError::Validation(e.to_string()))?;
        Ok(true)
    }

    pub fn can_undo(&self) -> bool {
        self.tx_stack.can_undo()
    }

    pub fn can_redo(&self) -> bool {
        self.tx_stack.can_redo()
    }

    /// Runs built-in Rust typographic plugins against the active session document.
    pub fn run_builtin_plugins_on_active(
        &mut self,
    ) -> Result<Vec<CompoundTransaction>, EngineServiceError> {
        let doc = self.document.as_mut().ok_or_else(|| {
            EngineServiceError::Validation("No active document in workspace session".to_string())
        })?;
        let mut root = doc.root().clone();
        let txs = run_builtin_plugins(&mut root);
        if txs.iter().any(|tx| !tx.operations.is_empty()) {
            *doc = DocumentModel::new(root);
            self.engine.clear_cache();
            self.last_pages.clear();
        }
        Ok(txs)
    }
}
