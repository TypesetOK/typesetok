//! Comprehensive regression tests for the TypesetOK OOXML (`.docx`) importer.

mod docx_fixtures;

use docx_fixtures::{
    build_docx_zip, fixture_full_features_docx, fixture_hebrew_numbering_docx,
    fixture_hebrew_rtl_docx, fixture_styles_inheritance_docx, fixture_table_merges_docx,
    fixture_word_fidelity_docx,
};
use tok_core::model::FlowType;
use tok_core::normalizer::HebrewNormalizer;
use tok_core::overrides::PageBreakMode;
use tok_core::styles::{Progression, TextAlignment};
use tok_engine_service::{import_docx_bytes, DocxImportError, DocxImportOptions};
use tok_typeset::engine::{TypesettingEngine, TypesettingEngineConfig};

#[test]
fn imports_hebrew_niqqud_rtl_and_mixed_bidi_runs() {
    let bytes = fixture_hebrew_rtl_docx();
    let out = import_docx_bytes(&bytes, Some("בראשית.docx"), &DocxImportOptions::default())
        .expect("import should succeed");

    assert_eq!(out.document.metadata.progression, Progression::Rtl);
    assert_eq!(out.report.detected_direction, "rtl");
    assert_eq!(out.report.paragraph_count, 2);

    let main_flow = out.document.sections[0].main_flow().unwrap();
    assert_eq!(main_flow.paragraphs[0].style_id, "heading-1");
    assert!(main_flow.paragraphs[0]
        .text
        .contains(&HebrewNormalizer::normalize("פֶּרֶק")));
    assert!(main_flow.paragraphs[1].text.contains("(Genesis 1:1)"));
    assert!(!main_flow.paragraphs[1].spans.is_empty());
}

#[test]
fn resolves_doc_defaults_and_multi_level_based_on_styles() {
    let bytes = fixture_styles_inheritance_docx();
    let out = import_docx_bytes(&bytes, Some("styles.docx"), &DocxImportOptions::default())
        .expect("import should succeed");

    let para = &out.document.sections[0].main_flow().unwrap().paragraphs[0];
    assert_eq!(para.style_id, "TorahCitation");
    assert!(!para.style_patches.is_empty());
    assert_eq!(para.style_patches[0].indent_start_pt, Some(36.0));
    assert!(out
        .report
        .referenced_fonts
        .iter()
        .any(|f| f == "David Libre"));
}

#[test]
fn formats_hebrew_gematria_numbering_with_start_override() {
    let bytes = fixture_hebrew_numbering_docx();
    let out = import_docx_bytes(&bytes, Some("num.docx"), &DocxImportOptions::default())
        .expect("import should succeed");

    let paras = &out.document.sections[0].main_flow().unwrap().paragraphs;
    assert_eq!(paras.len(), 2);
    assert_eq!(paras[0].style_id, "list-item");
    assert!(paras[0].text.starts_with("ט״ו."));
    assert!(paras[1].text.starts_with("ט״ז."));
}

#[test]
fn imports_native_table_with_header_grid_span_and_v_merge() {
    let bytes = fixture_table_merges_docx();
    let out = import_docx_bytes(&bytes, Some("tables.docx"), &DocxImportOptions::default())
        .expect("import should succeed");

    assert_eq!(out.report.table_count, 1);
    let para = &out.document.sections[0].main_flow().unwrap().paragraphs[0];
    let tbl = para.table.as_ref().expect("native TableBlock");
    assert!(tbl.repeat_header);
    assert!(tbl.rows[0].is_header);
    assert_eq!(tbl.rows.len(), 3);
    assert_eq!(tbl.col_widths.len(), 3);
    assert!(tbl
        .merges
        .iter()
        .any(|m| m.row == 0 && m.col == 0 && m.col_span == 2));
    assert!(tbl
        .merges
        .iter()
        .any(|m| m.row == 1 && m.col == 0 && m.row_span == 2));
}

#[test]
fn imports_footnotes_images_hyperlinks_sections_and_skips_deletions() {
    let bytes = fixture_full_features_docx();
    let out = import_docx_bytes(&bytes, Some("full.docx"), &DocxImportOptions::default())
        .expect("import should succeed");

    let main_paras = &out.document.sections[0].main_flow().unwrap().paragraphs;
    assert!(main_paras[0].text.contains("תוספת"));
    assert!(!main_paras[0].text.contains("מחוק"));
    assert!(out
        .report
        .warnings
        .iter()
        .any(|w| w.code == "DOCX_TRACKED_DELETION_SKIPPED"));

    assert_eq!(out.report.footnote_count, 1);
    let fn_flow = out.document.sections[0]
        .flows
        .iter()
        .find(|f| f.flow_type == FlowType::Footnote)
        .expect("footnote flow");
    assert!(fn_flow.paragraphs[0]
        .text
        .contains("תוכן הערת שוליים ראשונה"));
    assert!(!out.document.sections[0].anchors.anchors.is_empty());

    assert_eq!(out.report.image_count, 1);
    assert!(out.assets.contains_key("images/sample.png"));
    let img_para = main_paras
        .iter()
        .find(|p| p.image.is_some())
        .expect("image paragraph");
    let img = img_para.image.as_ref().unwrap();
    assert_eq!(img.intrinsic_width_px, 1);
    assert_eq!(img.intrinsic_height_px, 1);
    assert_eq!(img.width_pt, 72.0);

    assert_eq!(out.document.sections[0].column_count, Some(2));
    assert_eq!(
        out.document.sections[0].page_break_mode,
        PageBreakMode::OddPage
    );
    assert!(out.document.sections[0].draw_column_rule);

    // Verify full compatibility with TypesettingEngine without panics
    let engine = TypesettingEngine::new(TypesettingEngineConfig::from_document_root(&out.document));
    let pages = engine.typeset_document(&out.document);
    assert!(!pages.is_empty());
}

#[test]
fn rejects_corrupt_zip_and_empty_document() {
    let bad = import_docx_bytes(
        b"not a zip",
        Some("bad.docx"),
        &DocxImportOptions::default(),
    );
    assert!(matches!(bad, Err(DocxImportError::Zip(_))));

    let empty_doc = build_docx_zip(&[(
        "word/document.xml",
        br#"<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p/></w:body></w:document>"#,
    )]);
    let empty_res = import_docx_bytes(
        &empty_doc,
        Some("empty.docx"),
        &DocxImportOptions::default(),
    );
    assert!(matches!(empty_res, Err(DocxImportError::EmptyDocument)));
}

#[test]
fn keeps_word_layout_details_breaks_blank_lines_symbols_and_theme_fonts() {
    let bytes = fixture_word_fidelity_docx();
    let out = import_docx_bytes(&bytes, Some("fidelity.docx"), &DocxImportOptions::default())
        .expect("import should succeed");
    let paras = &out.document.sections[0].main_flow().unwrap().paragraphs;
    let texts: Vec<&str> = paras.iter().map(|p| p.text.as_str()).collect();

    // A page break inside a paragraph splits it at the break.
    assert!(paras[0].text.contains("ראשונה"), "{texts:?}");
    assert!(!paras[0].text.contains("השבירה"), "{texts:?}");
    assert!(!paras[0]
        .overrides
        .as_ref()
        .is_some_and(|o| o.force_page_break_before));
    assert!(paras[1].text.contains("השבירה"), "{texts:?}");
    assert!(paras[1]
        .overrides
        .as_ref()
        .is_some_and(|o| o.force_page_break_before));

    // `jc="left"` in a bidi paragraph is the leading (right) edge.
    assert_eq!(
        paras[0].style_patches[0].alignment,
        Some(TextAlignment::Right)
    );

    // Two empty paragraphs (12pt, single spacing) become space before the next paragraph.
    let sym_para = &paras[2];
    assert!(sym_para.text.contains("סמל"), "{texts:?}");
    let space = sym_para.style_patches[0].space_before_pt.unwrap_or(0.0);
    assert!((space - 28.8).abs() < 0.2, "space before = {space}");

    // Symbol icons keep their symbol font; hidden text is dropped.
    assert!(sym_para.text.contains('\u{F04A}'));
    assert!(sym_para
        .spans
        .iter()
        .any(|s| s.format.font_family.as_deref() == Some("Wingdings")));
    assert!(!sym_para.text.contains("מוסתר"));

    // Hebrew text follows `w:bCs` (off) even though `w:b` is on.
    assert!(sym_para
        .spans
        .iter()
        .any(|s| s.format.font_weight == Some(400)));
    assert!(!sym_para
        .spans
        .iter()
        .any(|s| s.format.font_weight == Some(700)));

    // Theme fonts (`w:cstheme="minorBidi"`) resolve through theme1.xml.
    assert!(sym_para
        .spans
        .iter()
        .any(|s| s.format.font_family.as_deref() == Some("David")));
    assert!(out.report.referenced_fonts.iter().any(|f| f == "David"));

    // Contextual spacing removes the space between paragraphs of the same style.
    assert!(paras[3].text.contains("פריט א"), "{texts:?}");
    assert!(paras[4].text.contains("פריט ב"), "{texts:?}");
    assert_eq!(paras[3].style_patches[0].space_after_pt, Some(0.0));
    assert_eq!(paras[4].style_patches[0].space_before_pt, Some(0.0));
    assert_eq!(paras[3].style_patches[0].space_before_pt, Some(6.0));

    // A picture between runs stays between them and keeps the paragraph alignment.
    assert!(paras[5].text.contains("לפני"), "{texts:?}");
    let img = paras[6].image.as_ref().expect("picture paragraph");
    assert_eq!(img.alignment, TextAlignment::Center);
    assert!(paras[7].text.contains("אחרי"), "{texts:?}");
    assert_eq!(paras.len(), 8, "{texts:?}");
}
