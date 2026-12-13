use tok_layout_analyzer::rules::detect_horizontal_rules;
use tok_layout_analyzer::xycut::{segment_page_xycut, XyCutConfig};
use tok_layout_analyzer::{
    analyze_document_pages, AnalysisInput, AnalysisOptions, GrayImage, NormalizedBBox,
};

fn fill_rect(img: &mut GrayImage, x0: u32, y0: u32, x1: u32, y1: u32, val: u8) {
    let w = img.width as usize;
    for y in y0..y1.min(img.height) {
        for x in x0..x1.min(img.width) {
            img.data[y as usize * w + x as usize] = val;
        }
    }
}

#[test]
fn normalized_bbox_geometry_and_lshape_wraps_under() {
    let a = NormalizedBBox::new(0.2, 0.1, 0.8, 0.5);
    let b = NormalizedBBox::new(0.1, 0.52, 0.9, 0.9);
    assert!((a.width() - 0.6).abs() < 1e-6);
    assert!((a.height() - 0.4).abs() < 1e-6);
    assert!(a.iou(&a) > 0.99);
    assert!(a.iou(&b) == 0.0);
    assert!(b.wraps_under(&a, 0.5));

    let u = a.union(&b);
    assert!((u.x0 - 0.1).abs() < 1e-6);
    assert!((u.y1 - 0.9).abs() < 1e-6);
}

#[test]
fn gray_image_from_pgm_bytes_and_mismatch_error() {
    let pgm = b"P5\n2 2\n255\n\x00\x80\xff\x10";
    let img = GrayImage::from_pgm_bytes(pgm).expect("valid P5 PGM");
    assert_eq!(img.width, 2);
    assert_eq!(img.height, 2);
    assert_eq!(img.data, vec![0, 128, 255, 16]);

    assert!(GrayImage::from_raw(4, 4, vec![255; 3]).is_err());
}

#[test]
fn xycut_segments_two_columns_cleanly() {
    let mut img = GrayImage::new(200, 200, 255).unwrap();
    // Left column block
    fill_rect(&mut img, 20, 20, 80, 180, 20);
    // Right column block (clear white gutter between x=80..120)
    fill_rect(&mut img, 120, 20, 180, 180, 20);

    let regions = segment_page_xycut(&img, XyCutConfig::default());
    assert!(
        regions.len() >= 2,
        "expected >= 2 column regions, got {}",
        regions.len()
    );
    let has_left = regions.iter().any(|r| r.bbox.center_x() < 0.45);
    let has_right = regions.iter().any(|r| r.bbox.center_x() > 0.55);
    assert!(
        has_left && has_right,
        "must separate left and right columns"
    );
}

#[test]
fn detect_horizontal_rules_finds_separator_line() {
    let mut img = GrayImage::new(200, 200, 255).unwrap();
    // Thin horizontal rule across 60% of page width
    fill_rect(&mut img, 40, 130, 160, 132, 10);

    let rules = detect_horizontal_rules(&img, 140);
    assert_eq!(rules.len(), 1);
    assert!((rules[0].bbox.y0 - 130.0 / 200.0).abs() < 0.02);
}

#[test]
fn analyze_document_pages_handles_raster_input_and_rejects_empty() {
    let empty_res = analyze_document_pages(
        AnalysisInput::RasterPages(vec![]),
        &AnalysisOptions::default(),
    );
    assert!(empty_res.is_err());

    let mut page = GrayImage::new(200, 260, 255).unwrap();
    fill_rect(&mut page, 25, 30, 175, 220, 30);
    let rec = analyze_document_pages(
        AnalysisInput::RasterPages(vec![page]),
        &AnalysisOptions::default(),
    )
    .expect("single-column raster analysis should succeed");
    assert!(!rec.used_ml_fallback);
}
