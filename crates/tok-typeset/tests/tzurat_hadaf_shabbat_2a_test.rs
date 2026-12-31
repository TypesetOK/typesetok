//! Regression tests for authentic Vilna Shas Tzurat HaDaf (Shabbat 2a / 2b)
//! and 4-column Mikraot Gedolot layout invariants.

use tok_core::id::FractionalIndex;
use tok_core::model::{DocumentRoot, Flow, FlowType, ParagraphNode};
use tok_core::FlowId;
use tok_typeset::engine::{TypesettingEngine, TypesettingEngineConfig};
use tok_typeset::geometry::{PageLayoutBox, PhysicalRect, TextFrameBox};

fn rects_overlap(a: &PhysicalRect, b: &PhysicalRect) -> bool {
    let eps = 0.5;
    a.x + eps < b.x + b.width
        && b.x + eps < a.x + a.width
        && a.y + eps < b.y + b.height
        && b.y + eps < a.y + a.height
}

fn assert_no_frame_overlaps(page: &PageLayoutBox) {
    for (i, f1) in page.frames.iter().enumerate() {
        for f2 in &page.frames[i + 1..] {
            assert!(
                !rects_overlap(&f1.rect, &f2.rect),
                "Page {} frames overlap: {} ({:?}) vs {} ({:?})",
                page.page_index,
                f1.frame_id,
                f1.rect,
                f2.frame_id,
                f2.rect
            );
        }
    }
}

fn frames_with_prefix<'a>(page: &'a PageLayoutBox, flow_base: &str) -> Vec<&'a TextFrameBox> {
    page.frames
        .iter()
        .filter(|f| f.flow_id == flow_base || f.flow_id == format!("{}_expansion", flow_base))
        .collect()
}

fn combined_flow_text(pages: &[PageLayoutBox], flow_base: &str) -> String {
    pages
        .iter()
        .flat_map(|p| frames_with_prefix(p, flow_base))
        .flat_map(|f| f.lines.iter().map(|l| l.text.as_str()))
        .collect::<Vec<_>>()
        .join(" ")
}

fn shabbat_2a_config() -> TypesettingEngineConfig {
    TypesettingEngineConfig {
        page_width_pt: 595.0,
        page_height_pt: 842.0,
        margin_top_pt: 40.0,
        margin_bottom_pt: 40.0,
        margin_inner_pt: 38.0,
        margin_outer_pt: 32.0,
        ..Default::default()
    }
}

#[test]
fn test_shabbat_2a_amud_aleph_bridge_rtl_sides_and_expansion() {
    let mut doc = DocumentRoot::new("שבת דף ב עמוד א");
    let sec = &mut doc.sections[0];
    sec.layout_kind = Some("tzurat_hadaf".to_string());
    sec.flows.clear();

    // Gemara finishes cleanly in the upper half of the page (Mishnah + brief opening).
    let mut gemara =
        Flow::new(FlowId::new("gemara"), FlowType::Main).with_placement_role("primary");
    gemara.add_paragraph(ParagraphNode::new(
        FractionalIndex::new("g01"),
        "default",
        "יציאות השבת שתים שהן ארבע בפנים ושתים שהן ארבע בחוץ כיצד העני עומד בחוץ \
         ובעל הבית בפנים פשט העני את ידו לפנים ונתן לתוך ידו של בעל הבית או שנטל מתוכה \
         והוציא העני חייב ובעל הבית פטור פשט בעל הבית את ידו לחוץ ונתן לתוך ידו של עני \
         או שנטל מתוכה והכניס בעל הבית חייב והעני פטור. ",
    ));
    gemara.add_paragraph(ParagraphNode::new(
        FractionalIndex::new("g02"),
        "default",
        "גמרא קטע 2: תנן התם שבועות שתים שהן ארבע ידיעות הטומאה שתים שהן ארבע \
         וראשי אבות מלאכות של שבת שנו חכמים במשנתנו בדיוק ובסדר קצוב.",
    ));
    gemara.add_paragraph(ParagraphNode::new(
        FractionalIndex::new("g99"),
        "default",
        "סיום_גמרא_עמוד_א.",
    ));

    // Rashi extends past Gemara into the 50/50 side-by-side expansion, then terminates.
    let mut rashi =
        Flow::new(FlowId::new("rashi"), FlowType::CommentA).with_placement_role("inner_spine");
    rashi.add_paragraph(ParagraphNode::new(
        FractionalIndex::new("r01"),
        "default",
        "תחילת_רשי_בגשר יציאות השבת הוצאות מרשות לרשות האמורות לשבת ובגמרא מפרש \
         דהכנסות נמי קרו יציאות הואיל ומוציא מרשות זו לרשות זו.",
    ));
    for i in 2..=5 {
        rashi.add_paragraph(ParagraphNode::new(
            FractionalIndex::new(format!("r{:02}", i)),
            "default",
            &format!(
                "רש\"י דיבור המתחיל {}: שתים שהן ארבע בפנים לאותן העומדים בפנים שתים מן \
                 התורה הוצאה והכנסה לבעל הבית ושתים מדברי סופרים שמא יעשה עקירה והנחה \
                 בשבת ומבאר הדברים בפירוש קצר וברור לתלמידים.",
                i
            ),
        ));
    }
    rashi.add_paragraph(ParagraphNode::new(
        FractionalIndex::new("r99"),
        "default",
        "סיום_רשי_עמוד_א.",
    ));

    // Tosafot is the longest commentary: continues past Rashi into the full-width bottom band.
    let mut tosafot =
        Flow::new(FlowId::new("tosafot"), FlowType::CommentB).with_placement_role("outer_margin");
    tosafot.add_paragraph(ParagraphNode::new(
        FractionalIndex::new("t01"),
        "default",
        "תחילת_תוספות_בגשר יציאות השבת שתים שהן ארבע הקשה רבינו יצחק דלישני \
         הוצאות כדאמרינן בעלמא ולמה נקט לישנא דיציאות בתחילת המסכת.",
    ));
    for i in 2..=26 {
        tosafot.add_paragraph(ParagraphNode::new(
            FractionalIndex::new(format!("t{:02}", i)),
            "default",
            &format!(
                "תוספות קטע {}: פירש הקונטרס דאיצטריך למיתני הכא הוצאה והכנסה לעני \
                 ולבעל הבית משום דבעינן למיתני כולהו חלוקות דפשוטי ידים ומתן לתוך יד \
                 ומוסיפים התוספות קושיות ותירוצים רחבים שמתפרסים מעבר לסיום רש\"י.",
                i
            ),
        ));
    }
    tosafot.add_paragraph(ParagraphNode::new(
        FractionalIndex::new("t99"),
        "default",
        "סיום_תוספות_עמוד_א.",
    ));

    sec.flows.push(gemara);
    sec.flows.push(rashi);
    sec.flows.push(tosafot);

    let engine = TypesettingEngine::new(shabbat_2a_config());
    let pages = engine.typeset_document(&doc);
    assert!(!pages.is_empty(), "Expected at least 1 typeset page");

    for page in &pages {
        assert_no_frame_overlaps(page);
    }

    let p0 = &pages[0];
    let content_w = 595.0 - 38.0 - 32.0;

    // 1. Opening 4-line top bridge: Rashi (RIGHT/inner) and Tosafot (LEFT/outer) only.
    let rashi_bridge = p0
        .frames
        .iter()
        .find(|f| f.frame_id.ends_with("_rashi_bridge"))
        .expect("Page 1 must open with a Rashi bridge frame");
    let tosafot_bridge = p0
        .frames
        .iter()
        .find(|f| f.frame_id.ends_with("_tosafot_bridge"))
        .expect("Page 1 must open with a Tosafot bridge frame");
    assert!(
        rashi_bridge.lines.iter().filter(|l| !l.is_drop_cap).count() <= 4,
        "Rashi bridge must be capped at 4 lines"
    );
    assert!(
        tosafot_bridge
            .lines
            .iter()
            .filter(|l| !l.is_drop_cap)
            .count()
            <= 4,
        "Tosafot bridge must be capped at 4 lines"
    );
    assert!(
        tosafot_bridge.rect.x < rashi_bridge.rect.x,
        "Amud Aleph (RTL odd page 1): Tosafot must sit LEFT of Rashi in the bridge"
    );

    let bridge_bottom = (rashi_bridge.rect.y + rashi_bridge.rect.height)
        .max(tosafot_bridge.rect.y + tosafot_bridge.rect.height);

    // 2. Core 3-column band starts strictly below the 4-line bridge with RTL Vilna ordering.
    let gemara_core = p0
        .frames
        .iter()
        .find(|f| f.flow_id == "gemara")
        .expect("Page 1 must contain Gemara core frame");
    let rashi_core = p0
        .frames
        .iter()
        .find(|f| f.frame_id.ends_with("_rashi_core"))
        .expect("Page 1 must contain Rashi core frame");
    let tosafot_core = p0
        .frames
        .iter()
        .find(|f| f.frame_id.ends_with("_tosafot_core"))
        .expect("Page 1 must contain Tosafot core frame");

    assert!(
        gemara_core.rect.y >= bridge_bottom - 0.5,
        "Gemara ({}) must start strictly below the 4-line commentary bridge ({})",
        gemara_core.rect.y,
        bridge_bottom
    );
    assert!(
        tosafot_core.rect.x < gemara_core.rect.x && gemara_core.rect.x < rashi_core.rect.x,
        "Amud Aleph core order must be Tosafot < Gemara < Rashi, got ({}, {}, {})",
        tosafot_core.rect.x,
        gemara_core.rect.x,
        rashi_core.rect.x
    );

    // 3. Band 3: after Gemara finishes, Rashi & Tosafot expand 50/50 side-by-side.
    let rashi_half = p0
        .frames
        .iter()
        .find(|f| f.frame_id.ends_with("_rashi_exp_half"))
        .expect("Rashi must expand 50/50 beneath Gemara");
    let tosafot_half = p0
        .frames
        .iter()
        .find(|f| f.frame_id.ends_with("_tosafot_exp_half"))
        .expect("Tosafot must expand 50/50 beneath Gemara");
    assert!(
        rashi_half.rect.y >= gemara_core.rect.y + gemara_core.rect.height - 0.5,
        "50/50 expansion must start below Gemara"
    );
    assert!(
        tosafot_half.rect.x < rashi_half.rect.x,
        "Amud Aleph 50/50 expansion must keep Tosafot LEFT of Rashi"
    );

    // 4. Band 4: after Rashi finishes, sole survivor Tosafot expands to 100% full width.
    let tosafot_full = p0
        .frames
        .iter()
        .find(|f| f.frame_id.ends_with("_tosafot_exp_full"))
        .expect("Tosafot must expand to full page width after Rashi ends");
    assert!(
        tosafot_full.rect.width >= content_w * 0.90,
        "Full-width survivor frame ({}) should span content width ({})",
        tosafot_full.rect.width,
        content_w
    );
    assert!(
        tosafot_full.rect.y >= rashi_half.rect.y + rashi_half.rect.height - 0.5,
        "Full-width Tosafot must sit below the 50/50 band"
    );

    // 5. Completeness: no dropped opening or closing text markers across bands/pages.
    let g_text = combined_flow_text(&pages, "gemara");
    let r_text = combined_flow_text(&pages, "rashi");
    let t_text = combined_flow_text(&pages, "tosafot");
    assert!(
        g_text.contains("סיום_גמרא_עמוד_א"),
        "Missing Gemara end marker"
    );
    assert!(
        r_text.contains("תחילת_רשי_בגשר"),
        "Missing Rashi start marker"
    );
    assert!(
        r_text.contains("סיום_רשי_עמוד_א"),
        "Missing Rashi end marker"
    );
    assert!(
        t_text.contains("תחילת_תוספות_בגשר"),
        "Missing Tosafot start marker"
    );
    assert!(
        t_text.contains("סיום_תוספות_עמוד_א"),
        "Missing Tosafot end marker"
    );
}

#[test]
fn test_tzurat_hadaf_amud_bet_mirrors_sides() {
    let mut doc = DocumentRoot::new("שבת ב עמוד א ועמוד ב");
    let sec = &mut doc.sections[0];
    sec.layout_kind = Some("tzurat_hadaf".to_string());
    sec.flows.clear();

    let mut gemara =
        Flow::new(FlowId::new("gemara"), FlowType::Main).with_placement_role("primary");
    let mut rashi =
        Flow::new(FlowId::new("rashi"), FlowType::CommentA).with_placement_role("inner_spine");
    let mut tosafot =
        Flow::new(FlowId::new("tosafot"), FlowType::CommentB).with_placement_role("outer_margin");

    for i in 0..80 {
        gemara.add_paragraph(ParagraphNode::new(
            FractionalIndex::new(format!("g{:03}", i)),
            "default",
            &format!(
                "גמרא פסקה {} דיני הוצאה והכנסה בשבת מאימתי חייב המוציא מרשות לרשות \
                 וכיצד נמדדת עקירה והנחה בכרמלית וברשות הרבים.",
                i
            ),
        ));
        rashi.add_paragraph(ParagraphNode::new(
            FractionalIndex::new(format!("r{:03}", i)),
            "default",
            &format!(
                "רש\"י פסקה {} ביאור קצר וברור לדברי הגמרא על רשויות השבת והגדרת \
                 תולדות המלאכות ואבות מלאכות במשנה.",
                i
            ),
        ));
        tosafot.add_paragraph(ParagraphNode::new(
            FractionalIndex::new(format!("t{:03}", i)),
            "default",
            &format!(
                "תוספות פסקה {} קושיית רבינו תם ורבינו יצחק בענין פטור אבל אסור \
                 ותחילת סדר המשניות במסכת שבת.",
                i
            ),
        ));
    }

    sec.flows.push(gemara);
    sec.flows.push(rashi);
    sec.flows.push(tosafot);

    let engine = TypesettingEngine::new(shabbat_2a_config());
    let pages = engine.typeset_document(&doc);
    assert!(pages.len() >= 2, "Expected at least 2 pages (2a and 2b)");

    for page in &pages {
        assert_no_frame_overlaps(page);
    }

    let p0 = &pages[0];
    let p0_t = p0
        .frames
        .iter()
        .find(|f| f.frame_id.ends_with("_tosafot_core"))
        .unwrap();
    let p0_g = p0.frames.iter().find(|f| f.flow_id == "gemara").unwrap();
    let p0_r = p0
        .frames
        .iter()
        .find(|f| f.frame_id.ends_with("_rashi_core"))
        .unwrap();
    assert!(
        p0_t.rect.x < p0_g.rect.x && p0_g.rect.x < p0_r.rect.x,
        "Amud Aleph (page 1): expected Tosafot < Gemara < Rashi"
    );

    let p1 = &pages[1];
    let p1_r = p1
        .frames
        .iter()
        .find(|f| f.frame_id.ends_with("_rashi_core"))
        .unwrap();
    let p1_g = p1.frames.iter().find(|f| f.flow_id == "gemara").unwrap();
    let p1_t = p1
        .frames
        .iter()
        .find(|f| f.frame_id.ends_with("_tosafot_core"))
        .unwrap();
    assert!(
        p1_r.rect.x < p1_g.rect.x && p1_g.rect.x < p1_t.rect.x,
        "Amud Bet (page 2): expected Rashi < Gemara < Tosafot"
    );
}

#[test]
fn test_mikraot_gedolot_notes_is_outer_column_not_footnote() {
    let mut doc = DocumentRoot::new("מקראות גדולות בראשית");
    let sec = &mut doc.sections[0];
    sec.layout_kind = Some("parallel_columns".to_string());
    sec.flows.clear();

    let mut torah = Flow::new(FlowId::new("gemara"), FlowType::Main).with_placement_role("primary");
    let mut rashi =
        Flow::new(FlowId::new("rashi"), FlowType::CommentA).with_placement_role("inner_spine");
    let mut targum =
        Flow::new(FlowId::new("tosafot"), FlowType::CommentB).with_placement_role("column");
    let mut ramban =
        Flow::new(FlowId::new("notes"), FlowType::CommentB).with_placement_role("outer_margin");

    for i in 0..45 {
        torah.add_paragraph(ParagraphNode::new(
            FractionalIndex::new(format!("m{:03}", i)),
            "default",
            &format!(
                "בראשית ברא אלהים את השמים ואת הארץ והארץ היתה תהו ובהו \
                 וחשך על פני תהום ורוח אלהים מרחפת על פני המים פסוק {}.",
                i
            ),
        ));
        rashi.add_paragraph(ParagraphNode::new(
            FractionalIndex::new(format!("r{:03}", i)),
            "default",
            &format!(
                "רש\"י בראשית {}: אמר רבי יצחק לא היה צריך להתחיל את התורה \
                 אלא מהחודש הזה לכם שהיא מצוה ראשונה.",
                i
            ),
        ));
        targum.add_paragraph(ParagraphNode::new(
            FractionalIndex::new(format!("o{:03}", i)),
            "default",
            &format!(
                "תרגום אונקלוס {}: בקדמין ברא ה' ית שמיא וית ארעא וארעא \
                 הוות צדיא וריקניא.",
                i
            ),
        ));
        ramban.add_paragraph(ParagraphNode::new(
            FractionalIndex::new(format!("n{:03}", i)),
            "default",
            &format!(
                "רמב\"ן {}: כתב רש\"י אמר רבי יצחק ולמה התחיל בבראשית להודיע \
                 כח מעשיו הגיד לעמו.",
                i
            ),
        ));
    }

    sec.flows.push(torah);
    sec.flows.push(rashi);
    sec.flows.push(targum);
    sec.flows.push(ramban);

    let engine = TypesettingEngine::new(shabbat_2a_config());
    let pages = engine.typeset_document(&doc);
    assert!(
        pages.len() >= 2,
        "Expected at least 2 Mikraot Gedolot pages"
    );

    let content_w = 595.0 - 38.0 - 32.0;
    let mut pages_with_notes = 0usize;
    for page in &pages {
        assert_no_frame_overlaps(page);
        let notes_frames: Vec<_> = page
            .frames
            .iter()
            .filter(|f| f.flow_id == "notes")
            .collect();
        assert!(
            notes_frames.len() <= 1,
            "Page {} must place Ramban (`notes`) at most once as a column, found {}",
            page.page_index,
            notes_frames.len()
        );
        if let Some(nf) = notes_frames.first() {
            pages_with_notes += 1;
            assert!(
                nf.rect.width < content_w * 0.45,
                "Page {} Ramban (`notes`) must be a vertical column, not a full-width footnote band",
                page.page_index
            );
        }
    }
    assert!(
        pages_with_notes >= 2,
        "Expected Ramban (`notes`) vertical column on at least 2 pages, found {}",
        pages_with_notes
    );

    // Page 1 (RTL odd, spine on RIGHT): Ramban < Targum < Torah < Rashi.
    let p0 = &pages[0];
    let p0_notes = p0.frames.iter().find(|f| f.flow_id == "notes").unwrap();
    let p0_targum = p0.frames.iter().find(|f| f.flow_id == "tosafot").unwrap();
    let p0_torah = p0.frames.iter().find(|f| f.flow_id == "gemara").unwrap();
    let p0_rashi = p0.frames.iter().find(|f| f.flow_id == "rashi").unwrap();
    assert!(
        p0_notes.rect.x < p0_targum.rect.x
            && p0_targum.rect.x < p0_torah.rect.x
            && p0_torah.rect.x < p0_rashi.rect.x,
        "Mikraot page 1 order must be Ramban < Targum < Torah < Rashi, got ({}, {}, {}, {})",
        p0_notes.rect.x,
        p0_targum.rect.x,
        p0_torah.rect.x,
        p0_rashi.rect.x
    );

    // Page 2 (RTL even, spine on LEFT): Rashi < Torah < Targum < Ramban.
    let p1 = &pages[1];
    let p1_notes = p1.frames.iter().find(|f| f.flow_id == "notes").unwrap();
    let p1_targum = p1.frames.iter().find(|f| f.flow_id == "tosafot").unwrap();
    let p1_torah = p1.frames.iter().find(|f| f.flow_id == "gemara").unwrap();
    let p1_rashi = p1.frames.iter().find(|f| f.flow_id == "rashi").unwrap();
    assert!(
        p1_rashi.rect.x < p1_torah.rect.x
            && p1_torah.rect.x < p1_targum.rect.x
            && p1_targum.rect.x < p1_notes.rect.x,
        "Mikraot page 2 order must be Rashi < Torah < Targum < Ramban, got ({}, {}, {}, {})",
        p1_rashi.rect.x,
        p1_torah.rect.x,
        p1_targum.rect.x,
        p1_notes.rect.x
    );
}
