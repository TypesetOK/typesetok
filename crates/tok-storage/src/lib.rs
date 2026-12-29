//! `tok-storage` - Professional Storage Engine for TypesetOK (TOK).
//!
//! Provides:
//! - `DocumentWorkspace`: Crash-resilient file-backed workspace with atomic snapshots and WAL logging.
//! - `TokPackage`: Official `.tok` ZIP archive container with atomic safe-save.
//! - `TokBook`: Multi-document coordinator for complex multi-volume holy books.
//! - `MigrationPipeline`: Forward/backward schema compatibility.

mod atomic;
pub mod book;
pub mod error;
pub mod lock;
pub mod migration;
pub mod package;
pub mod workspace;

pub use book::{BookVolumeEntry, TocEntry, TokBook};
pub use error::StorageError;
pub use lock::{lock_path_for, same_lock_path, TokFileLock};
pub use migration::{MigrationPipeline, CURRENT_SCHEMA_VERSION};
pub use package::{TokManifest, TokPackage};
pub use workspace::DocumentWorkspace;

#[cfg(test)]
mod tests {
    use super::*;
    use tok_core::id::FractionalIndex;
    use tok_core::model::{DocumentModel, DocumentRoot, ParagraphNode};
    use tok_core::transaction::{AtomicOperation, CompoundTransaction};

    fn create_test_document() -> DocumentModel {
        let mut root = DocumentRoot::new("מסכת ברכות");
        let sec = &mut root.sections[0];
        let flow = sec.main_flow_mut().unwrap();

        let idx1 = FractionalIndex::initial();
        let idx2 = FractionalIndex::between(Some(&idx1), None).unwrap();

        flow.paragraphs.push(ParagraphNode::new(
            idx1,
            "normal",
            "מֵאֵימָתַי קוֹרִין אֶת שְׁמַע בְּעַרְבִית?",
        ));
        flow.paragraphs.push(ParagraphNode::new(
            idx2,
            "normal",
            "מִשָּׁעָה שֶׁהַכֹּהֲנִים נִכְנָסִים לֶאֱכֹל בִּתְרוּמָתָן.",
        ));

        DocumentModel::new(root)
    }

    #[test]
    fn test_tok_package_atomic_save_and_open() {
        let doc = create_test_document();
        let tmp_dir = tempfile::tempdir().unwrap();
        let tok_path = tmp_dir.path().join("berakhot.tok");

        let mut package = TokPackage::new();
        package.add_asset("cover.svg", b"<svg>test</svg>".to_vec());
        package.add_preview(1, b"fake_png_data".to_vec());

        // 1. Save atomically
        package
            .save_atomic(&doc, &tok_path)
            .expect("Safe save must succeed");
        assert!(tok_path.exists(), "The .tok file must exist on disk");

        // 2. Open and verify contents
        let (loaded_doc, loaded_pkg) =
            TokPackage::open(&tok_path).expect("Package open must succeed");
        assert_eq!(loaded_doc.root().metadata.title, "מסכת ברכות");
        assert_eq!(
            loaded_doc.root().sections[0]
                .main_flow()
                .unwrap()
                .paragraphs
                .len(),
            2
        );

        // Verify embedded assets and previews
        assert_eq!(
            loaded_pkg.assets.get("cover.svg").unwrap(),
            b"<svg>test</svg>"
        );
        assert_eq!(
            loaded_pkg.previews.get("page_1.png").unwrap(),
            b"fake_png_data"
        );
    }

    #[test]
    fn test_workspace_acid_transactions() {
        let doc = create_test_document();
        let workspace =
            DocumentWorkspace::create_temporary().expect("Workspace creation must succeed");

        // Save snapshot
        workspace.save_snapshot(&doc).expect("Snapshot must save");

        // Load document
        let loaded = workspace
            .load_document()
            .expect("Load document must succeed");
        assert_eq!(loaded.root().metadata.title, "מסכת ברכות");

        // Record transaction
        let mut tx = CompoundTransaction::new("הוספת מילה");
        tx.push(AtomicOperation::InsertText {
            node_id: tok_core::id::NodeId::new(),
            char_offset: 0,
            text: "תוספת".to_string(),
        });

        workspace
            .record_transaction(&tx, 1)
            .expect("Transaction record must succeed");
        let txs = workspace
            .load_transactions()
            .expect("Transactions must load");
        assert_eq!(txs.len(), 1);
        assert_eq!(txs[0].description, "הוספת מילה");
    }

    #[test]
    fn test_tok_book_pagination_coordination() {
        let mut book = TokBook::new("ש\"ס בבלי");
        book.add_volume("ברכות", "berakhot.tok", 64);
        book.add_volume("שבת", "shabbat.tok", 157);
        book.add_volume("עירובין", "eruvin.tok", 105);

        let ranges = book
            .calculate_pagination_ranges()
            .expect("Pagination must succeed");
        assert_eq!(ranges.len(), 3);
        // Vol 1: pages 1 to 64
        assert_eq!(ranges[0].1, 1);
        assert_eq!(ranges[0].2, 64);
        // Vol 2: pages 65 to 221
        assert_eq!(ranges[1].1, 65);
        assert_eq!(ranges[1].2, 221);
        // Vol 3: pages 222 to 326
        assert_eq!(ranges[2].1, 222);
        assert_eq!(ranges[2].2, 326);
    }

    #[test]
    fn test_book_zero_page_volume() {
        let mut book = TokBook::new("Test Book");
        book.add_volume("Vol1", "vol1.tok", 10);
        book.add_volume("Empty", "empty.tok", 0); // 0-page volume
        book.add_volume("Vol3", "vol3.tok", 20);

        let ranges = book.calculate_pagination_ranges().expect("Must succeed");
        // Empty volume should be skipped
        assert_eq!(ranges.len(), 2, "0-page volume should be skipped");
        assert_eq!(ranges[0].1, 1);
        assert_eq!(ranges[0].2, 10);
        assert_eq!(ranges[1].1, 11);
        assert_eq!(ranges[1].2, 30);
    }

    #[test]
    fn test_book_save_load_roundtrip() {
        let tmp_dir = tempfile::tempdir().unwrap();
        let book_path = tmp_dir.path().join("test.tokbook");

        let mut book = TokBook::new("Test Book");
        book.add_volume("Vol 1", "v1.tok", 50);
        book.save(&book_path).expect("Save must succeed");

        let loaded = TokBook::open(&book_path).expect("Open must succeed");
        assert_eq!(loaded.title, "Test Book");
        assert_eq!(loaded.volumes.len(), 1);
        assert_eq!(loaded.volumes[0].title, "Vol 1");
    }

    #[test]
    fn test_migration_invalid_version() {
        let result = MigrationPipeline::validate_version("invalid");
        assert!(result.is_err(), "Invalid version string must return error");
    }

    #[test]
    fn test_migration_rejects_extra_version_parts() {
        assert!(MigrationPipeline::validate_version("1.0.0").is_ok());
        assert!(MigrationPipeline::validate_version("1.0.0.7").is_err());
        assert!(MigrationPipeline::validate_version("1.0").is_err());
    }

    #[test]
    fn test_migration_future_major_version() {
        let result = MigrationPipeline::validate_version("3.0.0");
        assert!(result.is_err(), "Future major version must be rejected");
    }

    fn document_json_with_version(version: &str) -> serde_json::Value {
        let mut doc = serde_json::to_value(DocumentRoot::new("Doc")).unwrap();
        doc["metadata"]["schema_version"] = serde_json::json!(version);
        doc
    }

    #[test]
    fn migration_reads_the_version_from_document_metadata() {
        // A document already at CURRENT_SCHEMA_VERSION passes through unchanged.
        let current = document_json_with_version(CURRENT_SCHEMA_VERSION);
        let migrated = MigrationPipeline::migrate_document_json(current.clone()).unwrap();
        assert_eq!(
            migrated, current,
            "a current document passes through unchanged"
        );

        // DocumentRoot writes "1.0" by default; it must load and upgrade to CURRENT_SCHEMA_VERSION.
        let legacy = serde_json::to_value(DocumentRoot::new("Doc")).unwrap();
        let upgraded = MigrationPipeline::migrate_document_json(legacy).unwrap();
        assert_eq!(
            upgraded["metadata"]["schema_version"],
            serde_json::json!(CURRENT_SCHEMA_VERSION)
        );

        // A newer major version in metadata used to be ignored (only a top-level key was read).
        assert!(
            MigrationPipeline::migrate_document_json(document_json_with_version("3.0")).is_err()
        );
        assert!(
            MigrationPipeline::migrate_document_json(document_json_with_version("3.0.0")).is_err()
        );
        assert!(
            MigrationPipeline::migrate_document_json(document_json_with_version("1.4")).is_ok()
        );
        assert!(
            MigrationPipeline::migrate_document_json(document_json_with_version("2.0")).is_ok()
        );
        assert!(
            MigrationPipeline::migrate_document_json(document_json_with_version("x.y")).is_err()
        );
    }

    #[test]
    fn migration_turns_legacy_bold_into_font_weight() {
        let mut doc = serde_json::to_value(DocumentRoot::new("Doc")).unwrap();
        let style = serde_json::to_value(tok_core::styles::ParagraphStyle::default()).unwrap();
        let legacy = |bold: bool| {
            let mut s = style.clone();
            let obj = s.as_object_mut().unwrap();
            obj.remove("font_weight");
            obj.insert("bold".to_string(), serde_json::json!(bold));
            s
        };
        let mut explicit = legacy(true);
        explicit["font_weight"] = serde_json::json!(600);
        doc["paragraph_styles"] = serde_json::json!([legacy(true), legacy(false), explicit]);

        let migrated = MigrationPipeline::migrate_document_json(doc).unwrap();
        let root: DocumentRoot = serde_json::from_value(migrated.clone()).unwrap();
        let weights: Vec<u16> = root
            .paragraph_styles
            .iter()
            .map(|s| s.font_weight)
            .collect();
        assert_eq!(weights, [700, 400, 600]);
        assert!(migrated["paragraph_styles"][0].get("bold").is_none());
    }

    #[test]
    fn migration_accepts_a_legacy_top_level_version() {
        let mut doc = serde_json::to_value(DocumentRoot::new("Doc")).unwrap();
        doc["metadata"]
            .as_object_mut()
            .unwrap()
            .remove("schema_version");
        doc["schema_version"] = serde_json::json!("3.0.0");
        assert!(MigrationPipeline::migrate_document_json(doc).is_err());
    }

    #[test]
    fn package_with_newer_document_version_is_rejected_on_open() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("future.tok");
        let mut root = DocumentRoot::new("Future");
        root.metadata.schema_version = "9.0".to_string();
        TokPackage::new()
            .save_atomic(&DocumentModel::new(root), &path)
            .unwrap();
        assert!(TokPackage::open(&path).is_err());
    }

    #[test]
    fn test_tok_package_preserves_rich_spans_and_style_patches() {
        let mut root = DocumentRoot::new("עריכה עשירה");
        let sec = &mut root.sections[0];
        let flow = sec.main_flow_mut().unwrap();

        let idx1 = FractionalIndex::initial();
        let mut p1 = ParagraphNode::new(idx1, "normal", "שָׁלוֹם עוֹלָם וּבְרָכָה");

        let format = tok_core::styles::CharacterFormat {
            font_weight: Some(700),
            font_size_pt: Some(14.0),
            italic: Some(true),
            ..Default::default()
        };
        p1.format_range(7, 12, format);

        let patch = tok_core::styles::StylePatch {
            indent_start_pt: Some(20.0),
            direction: Some(tok_core::styles::Progression::Rtl),
            alignment: Some(tok_core::styles::TextAlignment::Justified),
            ..Default::default()
        };
        p1.style_patches.push(patch);

        flow.paragraphs.push(p1.clone());

        let doc = DocumentModel::new(root);
        let tmp_dir = tempfile::tempdir().unwrap();
        let tok_path = tmp_dir.path().join("rich_document.tok");

        let mut package = TokPackage::new();
        package
            .save_atomic(&doc, &tok_path)
            .expect("Must save rich document package");

        let (loaded_doc, _) = TokPackage::open(&tok_path).expect("Must open rich document package");
        let loaded_sec = &loaded_doc.root().sections[0];
        let loaded_p = &loaded_sec.main_flow().unwrap().paragraphs[0];

        assert_eq!(loaded_p.text, p1.text);

        assert_eq!(loaded_p.spans.len(), 1);
        assert_eq!(loaded_p.spans[0].start, 7);
        assert_eq!(loaded_p.spans[0].end, 12);
        assert_eq!(loaded_p.spans[0].format.font_weight, Some(700));
        assert_eq!(loaded_p.spans[0].format.font_size_pt, Some(14.0));
        assert_eq!(loaded_p.spans[0].format.italic, Some(true));

        assert_eq!(loaded_p.style_patches.len(), 1);
        assert_eq!(loaded_p.style_patches[0].indent_start_pt, Some(20.0));
        assert_eq!(
            loaded_p.style_patches[0].direction,
            Some(tok_core::styles::Progression::Rtl)
        );
        assert_eq!(
            loaded_p.style_patches[0].alignment,
            Some(tok_core::styles::TextAlignment::Justified)
        );
    }
}
