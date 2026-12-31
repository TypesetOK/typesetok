//! Verifies PDF export applies frame clipping on multi-flow Tzurat HaDaf pages
//! so adjacent commentary columns cannot bleed over each other.

use tok_core::id::FractionalIndex;
use tok_core::model::{DocumentRoot, Flow, FlowType, ParagraphNode};
use tok_core::FlowId;
use tok_pdf::{PdfExportOptions, PdfPrePressEngine};
use tok_typeset::engine::{TypesettingEngine, TypesettingEngineConfig};

#[test]
fn test_tzurat_hadaf_pdf_emits_frame_clip_operators() {
    let mut doc = DocumentRoot::new("שבת דף ב");
    let sec = &mut doc.sections[0];
    sec.layout_kind = Some("tzurat_hadaf".to_string());
    sec.flows.clear();

    let mut gemara =
        Flow::new(FlowId::new("gemara"), FlowType::Main).with_placement_role("primary");
    gemara.add_paragraph(ParagraphNode::new(
        FractionalIndex::new("g1"),
        "default",
        "יציאות השבת שתים שהן ארבע בפנים ושתים שהן ארבע בחוץ כיצד העני עומד בחוץ.",
    ));
    let mut rashi =
        Flow::new(FlowId::new("rashi"), FlowType::CommentA).with_placement_role("inner_spine");
    rashi.add_paragraph(ParagraphNode::new(
        FractionalIndex::new("r1"),
        "default",
        "יציאות השבת הוצאות מרשות לרשות האמורות לשבת ובגמרא מפרש להו.",
    ));
    let mut tosafot =
        Flow::new(FlowId::new("tosafot"), FlowType::CommentB).with_placement_role("outer_margin");
    tosafot.add_paragraph(ParagraphNode::new(
        FractionalIndex::new("t1"),
        "default",
        "יציאות השבת שתים שהן ארבע הקשה רבינו יצחק לישני הוצאות.",
    ));

    sec.flows.push(gemara);
    sec.flows.push(rashi);
    sec.flows.push(tosafot);

    let engine = TypesettingEngine::new(TypesettingEngineConfig::default());
    let pages = engine.typeset_document(&doc);
    assert!(!pages.is_empty());

    let opts = PdfExportOptions {
        compress_streams: false,
        ..Default::default()
    };
    let pdf_bytes = PdfPrePressEngine::export_pdf_with_fonts(&pages, &opts, &engine.font_manager)
        .expect("Tzurat HaDaf PDF export must succeed");

    assert!(pdf_bytes.starts_with(b"%PDF-"));
    assert!(pdf_bytes.windows(5).any(|w| w == b"%%EOF"));
    let pdf_text = String::from_utf8_lossy(&pdf_bytes);
    let tokens: Vec<&str> = pdf_text.split_ascii_whitespace().collect();
    let clip_count = tokens.windows(2).filter(|w| *w == ["W", "n"]).count();
    assert!(
        clip_count >= pages[0].frames.len(),
        "Expected at least {} clip operators (W n) for multi-flow frames, got {}",
        pages[0].frames.len(),
        clip_count
    );
}
