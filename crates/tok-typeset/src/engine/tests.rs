use super::*;
use tok_core::id::FractionalIndex;

fn engine() -> TypesettingEngine {
    TypesettingEngine::new(TypesettingEngineConfig::default())
}

fn para(text: &str) -> ParagraphNode {
    ParagraphNode::new(FractionalIndex::initial(), "default-body", text)
}

/// Base characters of a line, left to right (marks skipped).
fn visual_chars(line: &LineBox) -> String {
    line.glyphs
        .iter()
        .filter(|g| g.width > 0.0)
        .filter_map(|g| g.character)
        .collect()
}

#[test]
fn test_typesetting_document_pages() {
    let mut doc = DocumentRoot::new("ספר בדיקה לעימוד");
    let flow = doc.sections[0].main_flow_mut().unwrap();

    // Add 5 long Hebrew paragraphs
    for i in 0..5 {
        let text = "בְּרֵאשִׁית בָּרָא אֱלֹהִים אֵת הַשָּׁמַיִם וְאֵת הָאָרֶץ. \
                        וְהָאָרֶץ הָיְתָה תֹהוּ וָבֹהוּ וְחֹשֶׁךְ עַל פְּנֵי תְהוֹם וְרוּחַ אֱלֹהִים מְרַחֶפֶת עַל פְּנֵי הַמָּיִם. \
                        וַיֹּאמֶר אֱלֹהִים יְהִי אוֹר וַיְהִי אוֹר. וַיַּרְא אֱלֹהִים אֶת הָאוֹר כִּי טוֹב וַיַּבְדֵּל אֱלֹהִים בֵּין הָאוֹר וּבֵין הַחֹשֶׁךְ.";
        let p = ParagraphNode::new(
            FractionalIndex::new(format!("p{}", i)),
            "default-body",
            text,
        );
        flow.add_paragraph(p);
    }

    let pages = engine().typeset_document(&doc);

    assert!(!pages.is_empty());
    assert_eq!(
        pages[0].page_number_gematria,
        format!("א{}", crate::gematria::HEBREW_GERESH)
    );
    assert!(!pages[0].frames[0].lines.is_empty());
}

/// The running header can be turned off; when on, it names the
/// chapter heading in force (set by style, as the UI does) and sits in the top margin.
/// Lines beside the opening word's window start right under the first line's second
/// word, after that line was justified.
#[test]
fn window_lines_align_with_second_word() {
    let text = "ולדינא נראה דמכלל ספק ברכות לא יצא מחמת דעת הבאה״ט ובדיעבד אינו חוזר ומברך אמנם מי שאכל גם מיני מזונות וגם שתה יין ובירך על המחיה לבד צריך לחזור ולברך ";
    let mut para = ParagraphNode::new(FractionalIndex::initial(), "default-body", text);
    para.style_patches.push(tok_core::styles::StylePatch {
        hang_first_word_lines: Some(3),
        ..Default::default()
    });
    for width in [180.0_f32, 200.0, 230.0, 260.0] {
        let lines = engine().typeset_paragraph(&para, width, 12.0, 16.0);
        assert!(lines.len() > 3);
        let space = lines[0]
            .glyphs
            .iter()
            .rev()
            .find(|g| g.character == Some(' '))
            .expect("space after the opening word");
        let second_word_edge = space.x;
        for line in &lines[1..3] {
            let right = line
                .glyphs
                .iter()
                .map(|g| g.x + g.width)
                .fold(f32::MIN, f32::max);
            assert!(
                (right - second_word_edge).abs() < 0.3,
                "width {width}: window line ends at {right}, second word at {second_word_edge}"
            );
        }
    }
}

/// An opening word at text size with a window under it is set bold, as the enlarged one is.
#[test]
fn hanging_opening_word_is_bold() {
    let text = "בראשית ברא אלהים את השמים ואת הארץ והארץ היתה תהו ובהו וחשך על פני תהום ".repeat(4);
    let mut para = ParagraphNode::new(FractionalIndex::initial(), "default-body", &text);
    let plain = engine().typeset_paragraph(&para, 300.0, 12.0, 16.0);
    para.style_patches.push(tok_core::styles::StylePatch {
        hang_first_word_lines: Some(3),
        ..Default::default()
    });
    let hung = engine().typeset_paragraph(&para, 300.0, 12.0, 16.0);
    let first_word_bold = |lines: &[LineBox]| {
        let first = &lines[0];
        // RTL line: the first word is at the right end, in visual order the last glyphs.
        first.glyphs.iter().rev().take(3).all(|g| {
            g.fake_bold
                || first
                    .font_of(g)
                    .is_some_and(|f| f.to_ascii_lowercase().contains("bold"))
        })
    };
    assert!(!first_word_bold(&plain));
    assert!(first_word_bold(&hung));
    let tail_bold = hung[0].glyphs.iter().take(3).any(|g| g.fake_bold);
    assert!(!tail_bold, "only the opening word is bold");
    // The page view paints from the visual runs.
    assert!(hung[0].visual_runs.iter().any(|r| r.font_weight >= 700));
}

#[test]
fn running_header_follows_styled_heading() {
    let mut doc = DocumentRoot::new("ספר");
    let body = "מאימתי קורין את שמע בערבית משעה שהכהנים נכנסים לאכול בתרומתן ".repeat(8);
    {
        let flow = doc.sections[0].main_flow_mut().unwrap();
        flow.add_paragraph(ParagraphNode::new(
            FractionalIndex::new("a0"),
            "heading-1",
            "פרק ראשון",
        ));
        for i in 0..60 {
            flow.add_paragraph(ParagraphNode::new(
                FractionalIndex::new(format!("b{:03}", i)),
                "default-body",
                &body,
            ));
        }
    }
    doc.metadata.document_settings = Some(serde_json::json!({ "runningHeaderEnabled": false }));
    let pages = engine().typeset_document(&doc);
    assert!(pages.len() > 2);
    assert!(pages.iter().all(|p| p.running_header.is_none()));

    doc.metadata.document_settings = Some(serde_json::json!({
        "runningHeaderEnabled": true,
        "runningHeader": { "rectoRule": "CurrentSectionTitle", "versoRule": "CurrentSectionTitle", "suppressFirstPage": true }
    }));
    let pages = engine().typeset_document(&doc);
    let first = pages[0].running_header.as_ref().unwrap();
    assert!(first.suppressed);
    let second = pages[1].running_header.as_ref().unwrap();
    assert!(!second.suppressed);
    assert_eq!(second.text, "פרק ראשון");
    let top = pages[1]
        .frames
        .iter()
        .map(|f| f.rect.y)
        .fold(f32::MAX, f32::min);
    assert!(second.baseline_y > 0.0 && second.baseline_y < top);
    assert!(second.right_x > second.left_x);
}

/// Regression: from the second line of a paragraph on, the paragraph-relative
/// baseline was added to the page height that already included the earlier
/// lines, so lines overlapped or left gaps.
#[test]
fn baselines_advance_by_one_line_height() {
    let mut doc = DocumentRoot::new("t");
    doc.paragraph_styles[0].space_before_pt = 0.0;
    doc.paragraph_styles[0].space_after_pt = 0.0;
    let flow = doc.sections[0].main_flow_mut().unwrap();
    let long = "מֵאֵימָתַי קוֹרִין אֶת שְׁמַע בְּעַרְבִית מִשָּׁעָה שֶׁהַכֹּהֲנִים נִכְנָסִים לֶאֱכֹל בִּתְרוּמָתָן עַד סוֹף הָאַשְׁמוּרָה הָרִאשׁוֹנָה דִּבְרֵי רַבִּי אֱלִיעֶזֶר וַחֲכָמִים אוֹמְרִים עַד חֲצוֹת ".repeat(6);
    for i in 0..40 {
        flow.add_paragraph(ParagraphNode::new(
            FractionalIndex::new(format!("p{:03}", i)),
            "default-body",
            &long,
        ));
    }
    let pages = engine().typeset_document(&doc);
    assert!(pages.len() > 1);
    for page in &pages {
        let frame = &page.frames[0];
        let mut expected = 0.0;
        for (i, line) in frame.lines.iter().enumerate() {
            expected += line.height;
            assert!(
                (line.baseline_y - expected).abs() < 1e-3,
                "page {} line {}: baseline {} expected {}",
                page.page_index,
                i,
                line.baseline_y,
                expected
            );
            assert_eq!(line.line_index, i);
        }
        assert!(expected <= frame.rect.height + 1e-3);
    }
}

/// Regression: words of an RTL paragraph were laid out left to right.
#[test]
fn rtl_words_are_in_visual_order() {
    let lines = engine().typeset_paragraph(&para("אב גד"), 300.0, 12.0, 16.0);
    assert_eq!(lines.len(), 1);
    assert_eq!(visual_chars(&lines[0]), "דג בא");
    assert_eq!(lines[0].text, "אב גד");
}

/// Regression: Latin words and numbers inside Hebrew were shaped
/// right-to-left, i.e. printed backwards.
#[test]
fn embedded_ltr_runs_keep_their_direction() {
    let lines = engine().typeset_paragraph(&para("שלום abc עולם"), 400.0, 12.0, 16.0);
    assert_eq!(visual_chars(&lines[0]), "םלוע abc םולש");
    let lines = engine().typeset_paragraph(&para("שנת 2026 היא"), 400.0, 12.0, 16.0);
    assert_eq!(visual_chars(&lines[0]), "איה 2026 תנש");
    let lines = engine().typeset_paragraph(&para("ב-2026"), 400.0, 12.0, 16.0);
    assert_eq!(visual_chars(&lines[0]), "2026-ב");
    // LTR paragraph with a Hebrew word.
    let lines = engine().typeset_paragraph(&para("see שלום now"), 400.0, 12.0, 16.0);
    assert!(!lines[0].is_rtl);
    assert_eq!(visual_chars(&lines[0]), "see םולש now");
}

#[test]
fn rtl_short_lines_are_right_aligned_and_lines_never_start_with_space() {
    let text = "מֵאֵימָתַי קוֹרִין אֶת שְׁמַע בְּעַרְבִית? מִשָּׁעָה שֶׁהַכֹּהֲנִים נִכְנָסִים לֶאֱכֹל בִּתְרוּמָתָן, עַד סוֹף הָאַשְׁמוּרָה הָרִאשׁוֹנָה, דִּבְרֵי רַבִּי אֱלִיעֶזֶר.";
    let lines = engine().typeset_paragraph(&para(text), 200.0, 11.0, 14.5);
    assert!(lines.len() > 2);
    for line in &lines {
        let first = line.glyphs.first().unwrap();
        let last = line.glyphs.last().unwrap();
        assert_ne!(first.character, Some(' '), "line {:?}", line.text);
        assert_ne!(last.character, Some(' '), "line {:?}", line.text);
        let (_, right) = line.horizontal_extent();
        assert!((right - 200.0).abs() < 0.5, "right edge {right}");
    }
    for line in &lines[..lines.len() - 1] {
        let (left, _) = line.horizontal_extent();
        assert!(left.abs() < 0.5, "justified line starts at {left}");
        assert!((line.width - 200.0).abs() < 0.5);
    }
    let last = lines.last().unwrap();
    assert!(last.horizontal_extent().0 > 1.0, "last line must be ragged");
}

/// Regression: glyph ids came from whichever font shaped the word (e.g.
/// David Libre for a word with '?'), with nothing recording that font.
#[test]
fn every_glyph_records_the_font_it_belongs_to() {
    let engine = engine();
    let text = "שלום עולם? Typeset 2026";
    for family in [
        "Noto Serif Hebrew",
        "David CLM",
        "Frank Ruhl Libre",
        "Rashi",
    ] {
        let lines = engine.typeset_paragraph_with_font(&para(text), family, 400.0, 12.0, 16.0);
        for line in &lines {
            for g in &line.glyphs {
                let name = line.font_of(g).expect("glyph without font");
                let font = engine.font_manager.get_font(name).unwrap();
                let face = ttf_parser::Face::parse(&font.raw_bytes, 0).unwrap();
                let ch = g.character.unwrap();
                if ch.is_alphanumeric() || ch == '?' || ch == ' ' {
                    assert_eq!(
                        face.glyph_index(ch).map(|id| u32::from(id.0)),
                        Some(g.glyph_id),
                        "{ch:?} in {name}"
                    );
                }
            }
        }
    }
}

#[test]
fn clusters_are_paragraph_byte_offsets() {
    let text = "אָב גד  abc";
    let lines = engine().typeset_paragraph(&para(text), 400.0, 12.0, 16.0);
    let p = para(text);
    for g in &lines[0].glyphs {
        // The cluster starts at the glyph's grapheme; marks share it.
        let grapheme: String = p.text[g.cluster as usize..].chars().take(2).collect();
        assert!(
            grapheme.contains(g.character.unwrap()),
            "{:?} not at cluster {}",
            g.character,
            g.cluster
        );
    }
}

#[test]
fn whitespace_runs_collapse_and_nbsp_binds() {
    let lines = engine().typeset_paragraph(&para("  אב \t\n גד  "), 300.0, 12.0, 16.0);
    assert_eq!(lines.len(), 1);
    assert_eq!(lines[0].text, "אב גד");
    let lines = engine().typeset_paragraph(&para("אב\u{00A0}גד"), 300.0, 12.0, 16.0);
    assert_eq!(lines[0].text, "אב\u{00A0}גד");
}

#[test]
fn degenerate_inputs_do_not_panic() {
    let e = engine();
    assert!(e.typeset_paragraph(&para(""), 300.0, 12.0, 16.0).is_empty());
    assert!(e
        .typeset_paragraph(&para("   "), 300.0, 12.0, 16.0)
        .is_empty());
    assert!(e.typeset_paragraph(&para("אב"), 0.0, 12.0, 16.0).is_empty());
    assert!(e
        .typeset_paragraph(&para("אב"), f32::NAN, 12.0, 16.0)
        .is_empty());
    let lines = e.typeset_paragraph(&para("אב גד"), 300.0, f32::NAN, -1.0);
    assert_eq!(lines.len(), 1);
    assert!(lines[0].height > 0.0);
    // A single word wider than the column still gets laid out.
    let lines = e.typeset_paragraph(&para(&"א".repeat(200)), 50.0, 12.0, 16.0);
    assert_eq!(lines.len(), 1);
    assert!(lines[0].width > 50.0);
}

#[test]
fn visual_order_follows_uax9_l2() {
    let order = visual_order(&[(1, 0), (1, 1), (2, 2), (2, 3), (1, 4)]);
    assert_eq!(order, vec![4, 2, 3, 1, 0]);
    let order = visual_order(&[(0, 0), (1, 1), (1, 2), (0, 3)]);
    assert_eq!(order, vec![0, 2, 1, 3]);
    assert!(visual_order(&[]).is_empty());
}

#[test]
fn test_paragraph_space_before_after_add_up() {
    use tok_core::styles::ParagraphStyle;

    let mut doc = DocumentRoot::new("test");
    let s1 = ParagraphStyle {
        id: "s1".to_string(),
        line_height_pt: 14.0,
        space_before_pt: 0.0,
        space_after_pt: 10.0,
        ..ParagraphStyle::default()
    };
    let s2 = ParagraphStyle {
        id: "s2".to_string(),
        line_height_pt: 14.0,
        space_before_pt: 6.0,
        space_after_pt: 4.0,
        ..ParagraphStyle::default()
    };
    let s3 = ParagraphStyle {
        id: "s3".to_string(),
        line_height_pt: 14.0,
        space_before_pt: 15.0,
        space_after_pt: 0.0,
        ..ParagraphStyle::default()
    };
    doc.paragraph_styles = vec![s1, s2, s3];

    let flow = doc.sections[0].main_flow_mut().unwrap();
    flow.add_paragraph(ParagraphNode::new(
        FractionalIndex::new("p1"),
        "s1",
        "פסקה אחת",
    ));
    flow.add_paragraph(ParagraphNode::new(
        FractionalIndex::new("p2"),
        "s2",
        "פסקה שתיים",
    ));
    flow.add_paragraph(ParagraphNode::new(
        FractionalIndex::new("p3"),
        "s3",
        "פסקה שלוש",
    ));

    let pages = engine().typeset_document(&doc);
    assert_eq!(pages.len(), 1);
    let lines = &pages[0].frames[0].lines;
    assert_eq!(lines.len(), 3);

    // Top of page: space_before collapses to 0.0
    assert_eq!(lines[0].baseline_y, 14.0);

    // Additive margin between s1.after (10.0) and s2.before (6.0) is 10.0 + 6.0 = 16.0
    // baseline = 14.0 + 16.0 + 14.0 = 44.0
    assert_eq!(lines[1].baseline_y, 44.0);

    // Additive margin between s2.after (4.0) and s3.before (15.0) is 4.0 + 15.0 = 19.0
    // baseline = 44.0 + 19.0 + 14.0 = 77.0
    assert_eq!(lines[2].baseline_y, 77.0);
}

#[test]
fn bold_styles_are_measured_with_the_bold_face() {
    use tok_core::styles::ParagraphStyle;

    let text = "מֵאֵימָתַי קוֹרִין אֶת שְׁמַע";
    let mut doc = DocumentRoot::new("bold");
    doc.paragraph_styles = [
        ("regular", "Frank Ruhl Libre", 400),
        ("bold", "Frank Ruhl Libre", 700),
        ("rashi-bold", "Rashi", 700),
        ("david-bold", "David CLM", 700),
    ]
    .into_iter()
    .map(|(id, family, font_weight)| ParagraphStyle {
        id: id.to_string(),
        font_family: family.to_string(),
        font_weight,
        ..ParagraphStyle::default()
    })
    .collect();
    let flow = doc.sections[0].main_flow_mut().unwrap();
    for (i, id) in ["regular", "bold", "rashi-bold", "david-bold"]
        .into_iter()
        .enumerate()
    {
        flow.add_paragraph(ParagraphNode::new(
            FractionalIndex::new(format!("p{i}")),
            id,
            text,
        ));
    }

    let pages = engine().typeset_document(&doc);
    let lines = &pages[0].frames[0].lines;
    let fonts: Vec<&str> = lines.iter().map(|l| l.fonts[0].as_str()).collect();
    assert_eq!(
        fonts,
        [
            "Frank Ruhl Libre",
            "Frank Ruhl Libre Bold",
            "Noto Rashi Hebrew Bold",
            // No bold David Libre is shipped: the regular face is used.
            "David Libre",
        ]
    );
    let ink = |l: &LineBox| l.glyphs.iter().map(|g| g.width).sum::<f32>();
    assert!(ink(&lines[1]) > ink(&lines[0]), "bold glyphs are wider");
}

#[test]
fn styles_with_font_weight_700_are_measured_with_bold_face() {
    use tok_core::styles::ParagraphStyle;

    let text = "מֵאֵימָתַי קוֹרִין אֶת שְׁמַע";
    let mut doc = DocumentRoot::new("weight-700");
    doc.paragraph_styles = vec![
        ParagraphStyle {
            id: "regular".to_string(),
            font_family: "Frank Ruhl Libre".to_string(),
            font_weight: 400,
            ..ParagraphStyle::default()
        },
        ParagraphStyle {
            id: "weight-700".to_string(),
            font_family: "Frank Ruhl Libre".to_string(),
            font_weight: 700,
            ..ParagraphStyle::default()
        },
    ];
    let flow = doc.sections[0].main_flow_mut().unwrap();
    flow.add_paragraph(ParagraphNode::new(
        FractionalIndex::new("p0".to_string()),
        "regular",
        text,
    ));
    flow.add_paragraph(ParagraphNode::new(
        FractionalIndex::new("p1".to_string()),
        "weight-700",
        text,
    ));

    let pages = engine().typeset_document(&doc);
    let lines = &pages[0].frames[0].lines;
    assert_eq!(lines[0].fonts[0], "Frank Ruhl Libre");
    assert_eq!(lines[1].fonts[0], "Frank Ruhl Libre Bold");
    let ink0: f32 = lines[0].glyphs.iter().map(|g| g.width).sum();
    let ink1: f32 = lines[1].glyphs.iter().map(|g| g.width).sum();
    assert!(ink1 > ink0, "font_weight: 700 produces wider bold glyphs");
}

#[test]
fn test_margin_collapsing_at_page_boundary() {
    use tok_core::styles::ParagraphStyle;

    let mut doc = DocumentRoot::new("boundary");
    let style = ParagraphStyle {
        id: "styled".to_string(),
        line_height_pt: 14.0,
        space_before_pt: 30.0,
        space_after_pt: 30.0,
        ..ParagraphStyle::default()
    };
    doc.paragraph_styles = vec![style];

    let flow = doc.sections[0].main_flow_mut().unwrap();
    flow.add_paragraph(ParagraphNode::new(
        FractionalIndex::new("p1"),
        "styled",
        "פסקה ראשונה בעמוד",
    ));

    let pages = engine().typeset_document(&doc);
    assert_eq!(pages.len(), 1);
    let lines = &pages[0].frames[0].lines;
    // Top of page: space_before must collapse to 0.0
    assert_eq!(lines[0].baseline_y, 14.0);
}

#[test]
fn test_empty_paragraph_collapses_margins() {
    use tok_core::styles::ParagraphStyle;

    let mut doc = DocumentRoot::new("empty_test");
    let s1 = ParagraphStyle {
        id: "s1".to_string(),
        line_height_pt: 14.0,
        space_before_pt: 0.0,
        space_after_pt: 5.0,
        ..ParagraphStyle::default()
    };
    let s_empty = ParagraphStyle {
        id: "s_empty".to_string(),
        line_height_pt: 14.0,
        space_before_pt: 12.0,
        space_after_pt: 8.0,
        ..ParagraphStyle::default()
    };
    let s2 = ParagraphStyle {
        id: "s2".to_string(),
        line_height_pt: 14.0,
        space_before_pt: 6.0,
        space_after_pt: 0.0,
        ..ParagraphStyle::default()
    };
    doc.paragraph_styles = vec![s1, s_empty, s2];

    let flow = doc.sections[0].main_flow_mut().unwrap();
    flow.add_paragraph(ParagraphNode::new(
        FractionalIndex::new("p01"),
        "s1",
        "פסקה ראשונה",
    ));
    flow.add_paragraph(ParagraphNode::new(
        FractionalIndex::new("p02"),
        "s_empty",
        "",
    ));
    flow.add_paragraph(ParagraphNode::new(
        FractionalIndex::new("p03"),
        "s2",
        "פסקה שנייה",
    ));

    let pages = engine().typeset_document(&doc);
    let lines = &pages[0].frames[0].lines;
    assert_eq!(lines.len(), 2);
    assert_eq!(lines[0].baseline_y, 14.0);
    // Additive margins: 5.0.max(12.0).max(8.0) = 12.0 carried from empty para, plus s2.before (6.0) = 18.0
    // baseline = 14.0 + 18.0 + 14.0 = 46.0
    assert_eq!(lines[1].baseline_y, 46.0);
}

#[test]
fn test_typeset_document_multi_flow_talmud() {
    use tok_core::model::{Flow, FlowId, FlowType};

    let mut doc = DocumentRoot::new("תלמוד מסכת ברכות");
    let sec = &mut doc.sections[0];
    let mut rashi_flow = Flow::new(FlowId::new("rashi"), FlowType::CommentA);
    rashi_flow.add_paragraph(ParagraphNode::new(
        FractionalIndex::new("r01"),
        "rashi",
        "רש\"י: מאימתי קורין את שמע בערבית משעה שהכהנים נכנסין לאכול בתרומתן",
    ));
    let mut tosafot_flow = Flow::new(FlowId::new("tosafot"), FlowType::CommentB);
    tosafot_flow.add_paragraph(ParagraphNode::new(
        FractionalIndex::new("t01"),
        "tosafot",
        "תוספות: מאימתי קורין פירש הקונטרס דאקרא קאי ותימה",
    ));

    let main_flow = sec.main_flow_mut().unwrap();
    main_flow.add_paragraph(ParagraphNode::new(
            FractionalIndex::new("m01"),
            "main",
            "מאימתי קורין את שמע בערבית משעה שהכהנים נכנסים לאכול בתרומתן עד סוף האשמורה הראשונה דברי רבי אליעזר",
        ));

    sec.flows.push(rashi_flow);
    sec.flows.push(tosafot_flow);

    let pages = engine().typeset_document(&doc);
    assert!(!pages.is_empty());
    let p0 = &pages[0];
    assert_eq!(p0.frames.len(), 3);
    let flow_ids: Vec<&str> = p0.frames.iter().map(|f| f.flow_id.as_str()).collect();
    assert!(flow_ids.contains(&"main"));
    assert!(flow_ids.contains(&"rashi"));
    assert!(flow_ids.contains(&"tosafot"));
}

#[test]
fn test_typeset_document_multi_flow_commentary_absorption() {
    use tok_core::model::{Flow, FlowId, FlowType};

    let mut doc = DocumentRoot::new("תלמוד עם מסגרת בליעה");
    let sec = &mut doc.sections[0];

    // 1. Rashi: short flow that finishes early on the page
    let mut rashi_flow = Flow::new(FlowId::new("rashi"), FlowType::CommentA);
    rashi_flow.add_paragraph(ParagraphNode::new(
        FractionalIndex::new("r01"),
        "rashi",
        "רש\"י: קצר בלבד כאן ומסתיים מיד בתחילת העמוד.",
    ));

    // 2. Main text: substantial text filling the column
    let main_flow = sec.main_flow_mut().unwrap();
    for i in 0..45 {
        main_flow.add_paragraph(ParagraphNode::new(
                FractionalIndex::new(format!("m{:02}", i)),
                "main",
                "מאימתי קורין את שמע בערבין משעה שהכהנים נכנסין לאכול בתרומתן עד סוף האשמורה הראשונה דברי רבי אליעזר וחכמים אומרים עד חצות.",
            ));
    }

    // 3. Tosafot: extensive text needing lots of space to absorb below Rashi
    let mut tosafot_flow = Flow::new(FlowId::new("tosafot"), FlowType::CommentB);
    for i in 0..20 {
        tosafot_flow.add_paragraph(ParagraphNode::new(
                FractionalIndex::new(format!("t{:02}", i)),
                "tosafot",
                "תוספות: פירש הקונטרס דאקרא קאי ותימה לר\"י דהא אמרינן לקמן מאימתי קורין את שמע בשחרית משיראה בין תכלת ללבן.",
            ));
    }

    sec.flows.push(rashi_flow);
    sec.flows.push(tosafot_flow);

    let pages = engine().typeset_document(&doc);
    assert!(!pages.is_empty());
    let p0 = &pages[0];

    let flow_ids: Vec<&str> = p0.frames.iter().map(|f| f.flow_id.as_str()).collect();
    assert!(flow_ids.contains(&"main"), "Page must contain main flow");
    assert!(flow_ids.contains(&"rashi"), "Page must contain rashi flow");
    assert!(
        flow_ids.contains(&"tosafot"),
        "Page must contain tosafot flow"
    );
    assert!(
        flow_ids.contains(&"tosafot_expansion"),
        "Tosafot must expand into absorption frame beneath terminating Rashi"
    );

    let rashi_frame = p0.frames.iter().find(|f| f.flow_id == "rashi").unwrap();
    let exp_frame = p0
        .frames
        .iter()
        .find(|f| f.flow_id == "tosafot_expansion")
        .unwrap();

    // The expansion frame must be located below the terminating Rashi frame
    assert!(
        exp_frame.rect.y >= rashi_frame.rect.y + rashi_frame.rect.height,
        "Expansion frame y ({}) must be below Rashi bottom ({})",
        exp_frame.rect.y,
        rashi_frame.rect.y + rashi_frame.rect.height
    );
    // The expansion frame must have placed lines
    assert!(
        !exp_frame.lines.is_empty(),
        "Expansion frame must contain placed lines"
    );
}

#[test]
fn test_typeset_empty_document_produces_single_empty_page() {
    let doc = DocumentRoot::new("ריק");
    let pages = engine().typeset_document(&doc);
    assert_eq!(pages.len(), 1);
    assert_eq!(pages[0].page_index, 0);
    assert_eq!(pages[0].frames.len(), 1);
    assert!(pages[0].frames[0].lines.is_empty());
}

#[test]
fn test_engine_typeset_co_paginated_document() {
    use crate::co_pagination::{
        AnchorKey, CoPaginatedChunk, CoPaginatedCommentary, CoPaginationDocument,
        SynchronizerConfig, TemplateConfig,
    };

    let eng = engine();
    let tmpl = TemplateConfig::default();
    let sync_cfg = SynchronizerConfig::default();

    let doc = CoPaginationDocument {
        main_chunks: vec![CoPaginatedChunk {
            text: "מאימתי קורין את שמע בערבית משעה שהכהנים נכנסין".to_string(),
            anchors: vec![(AnchorKey("m1".to_string()), "קורין".to_string())],
        }],
        rashi_items: vec![CoPaginatedCommentary {
            target_anchor: AnchorKey("m1".to_string()),
            text: "קורין את שמע: פירש רש\"י".to_string(),
        }],
        tosafot_items: vec![],
        additional_streams: std::collections::HashMap::new(),
    };

    let result = eng.typeset_co_paginated_document(&tmpl, &sync_cfg, &doc);
    assert!(!result.pages.is_empty());
    assert!(result.total_gemara_lines > 0);
    assert!(result.total_rashi_lines > 0);
}

#[test]
fn test_engine_paginate_co_paginated_document_async() {
    use crate::co_pagination::{
        AnchorKey, CoPaginatedChunk, CoPaginatedCommentary, CoPaginationDocument, PaginationEvent,
        SynchronizerConfig, TemplateConfig,
    };
    use std::sync::Arc;

    let eng = Arc::new(engine());
    let tmpl = TemplateConfig::default();
    let sync_cfg = SynchronizerConfig::default();

    let doc = CoPaginationDocument {
        main_chunks: vec![CoPaginatedChunk {
            text: "תנו רבנן מעשה ברבי אליעזר ורבי יהושע שהיו מסובין".to_string(),
            anchors: vec![(AnchorKey("a1".to_string()), "מסובין".to_string())],
        }],
        rashi_items: vec![CoPaginatedCommentary {
            target_anchor: AnchorKey("a1".to_string()),
            text: "מסובין: בהסבה של מצוה".to_string(),
        }],
        tosafot_items: vec![],
        additional_streams: std::collections::HashMap::new(),
    };

    let (rx, _token) = eng.paginate_co_paginated_document_async(tmpl, sync_cfg, doc);
    let mut got_page = false;
    let mut got_finished = false;

    while let Ok(event) = rx.recv() {
        match event {
            PaginationEvent::PageReady(_) => got_page = true,
            PaginationEvent::Finished(_) => got_finished = true,
            _ => {}
        }
    }

    assert!(
        got_page,
        "Worker should stream at least one PageReady event"
    );
    assert!(got_finished, "Worker should emit Finished event");
}

#[test]
fn test_multi_flow_multi_page_cascading_and_completeness() {
    use tok_core::model::{Flow, FlowId};

    let mut doc = DocumentRoot::new("עימוד רב-עמודי");
    let sec = &mut doc.sections[0];
    sec.flows.clear();

    // Short primary text (fits on page 1)
    let mut main_flow = Flow::new(FlowId::new("main"), FlowType::Main);
    main_flow.add_paragraph(ParagraphNode::new(
            FractionalIndex::new("m01"),
            "style-main",
            "תלמוד בבלי מסכת ברכות דף ב עמוד א. מאימתי קורין את שמע בערבית משעה שהכהנים נכנסין לאכול בתרומתן.",
        ));
    sec.flows.push(main_flow);

    // Long commentary text (overflows page 1 onto page 2 and page 3)
    let mut comm_flow = Flow::new(FlowId::new("commentary"), FlowType::CommentA);
    for i in 1..=45 {
        comm_flow.add_paragraph(ParagraphNode::new(
                FractionalIndex::new(format!("c{:02}", i)),
                "style-comm",
                &format!("פירוש והרחבה לקטע מספר {}: תנא אקרא קאי דכתיב בשכבך ובקומך והכי קתני זמן קריאת שמע של שכיבה אימת משעה שהכהנים נכנסין לאכול בתרומתן ואי בעית אימא יליף מברייתו של עולם דכתיב ויהי ערב ויהי בוקר יום אחד.", i),
            ));
    }
    sec.flows.push(comm_flow);

    let pages = engine().typeset_document(&doc);
    assert!(
        pages.len() >= 2,
        "Long commentary should cascade to at least 2 pages, got {}",
        pages.len()
    );

    // Verify page numbering & gematria
    assert_eq!(pages[0].page_number_gematria, "א׳");
    assert_eq!(pages[1].page_number_gematria, "ב׳");

    // Verify content completeness: all commentary paragraphs must appear in output lines
    let all_lines_text: Vec<String> = pages
        .iter()
        .flat_map(|p| p.frames.iter())
        .filter(|f| f.flow_id.contains("commentary"))
        .flat_map(|f| f.lines.iter().map(|l| l.text.clone()))
        .collect();

    assert!(
        !all_lines_text.is_empty(),
        "Commentary lines must be placed"
    );
    // Verify that paragraph 1 and paragraph 45 both appear in the text
    let combined_text = all_lines_text.join(" ");
    assert!(
        combined_text.contains("קטע מספר 1:"),
        "First commentary paragraph must appear"
    );
    assert!(
        combined_text.contains("קטע מספר 45:"),
        "Last commentary paragraph must appear"
    );

    // Verify break token on first page
    assert!(
        pages[0].break_token.is_some(),
        "First page should have a break token pointing to continuation"
    );
}

#[test]
fn test_multi_flow_asymmetrical_three_streams_continuity() {
    use tok_core::model::{Flow, FlowId};

    let mut doc = DocumentRoot::new("שלוש זרימות אסימטריות");
    let sec = &mut doc.sections[0];
    sec.flows.clear();

    // Primary: 2 paragraphs
    let mut main_flow = Flow::new(FlowId::new("main"), FlowType::Main);
    main_flow.add_paragraph(ParagraphNode::new(
        FractionalIndex::new("m1"),
        "main",
        "פסקה ראשית ראשונה.",
    ));
    main_flow.add_paragraph(ParagraphNode::new(
        FractionalIndex::new("m2"),
        "main",
        "פסקה ראשית שנייה.",
    ));
    sec.flows.push(main_flow);

    // Commentary 1 (Rashi): 8 paragraphs
    let mut rashi_flow = Flow::new(FlowId::new("rashi"), FlowType::CommentA);
    for i in 1..=8 {
        rashi_flow.add_paragraph(ParagraphNode::new(
            FractionalIndex::new(format!("r{:02}", i)),
            "rashi",
            &format!(
                "דיבור המתחיל רש\"י פסקה מספר {}: פירוש דברי הגמרא באריכות ובתוספת ביאור מקיף.",
                i
            ),
        ));
    }
    sec.flows.push(rashi_flow);

    // Commentary 2 (Tosafot): 4 paragraphs
    let mut tosafot_flow = Flow::new(FlowId::new("tosafot"), FlowType::CommentB);
    for i in 1..=4 {
        tosafot_flow.add_paragraph(ParagraphNode::new(
            FractionalIndex::new(format!("t{:02}", i)),
            "tosafot",
            &format!(
                "תוספות דיבור המתחיל {}: קושיא ופירוקא על דברי רש\"י והגמרא.",
                i
            ),
        ));
    }
    sec.flows.push(tosafot_flow);

    let pages = engine().typeset_document(&doc);
    assert!(!pages.is_empty());

    // Check zero dropped paragraphs across all frames
    let rashi_lines: Vec<String> = pages
        .iter()
        .flat_map(|p| p.frames.iter())
        .filter(|f| f.flow_id.contains("rashi"))
        .flat_map(|f| f.lines.iter().map(|l| l.text.clone()))
        .collect();

    let rashi_combined = rashi_lines.join(" ");
    for i in 1..=8 {
        assert!(
            rashi_combined.contains(&format!("פסקה מספר {}:", i)),
            "Rashi paragraph {} must not be dropped",
            i
        );
    }
}

#[test]
fn test_typeset_document_auto_classified_tzurat_hadaf_unfamiliar_names() {
    use tok_core::model::{Flow, FlowId};

    let mut doc = DocumentRoot::new("תבנית צורת הדף עם שמות מותאמים");
    let sec = &mut doc.sections[0];
    sec.flows.clear();

    // 3 flows with inner_spine and outer_margin roles
    let mut central = Flow::new(FlowId::new("text_core"), FlowType::Main);
    central.placement_role = Some("primary".to_string());
    central.add_paragraph(ParagraphNode::new(
        FractionalIndex::new("p1"),
        "style-main",
        "טקסט מרכזי עיקרי לבדיקת פריסת צורת הדף.",
    ));
    sec.flows.push(central);

    let mut inner = Flow::new(FlowId::new("annotation_a"), FlowType::CommentA);
    inner.placement_role = Some("inner_spine".to_string());
    inner.add_paragraph(ParagraphNode::new(
        FractionalIndex::new("p2"),
        "style-inner",
        "הערה פנימית לצד השדרה בטקסט מסורתי.",
    ));
    sec.flows.push(inner);

    let mut outer = Flow::new(FlowId::new("annotation_b"), FlowType::CommentB);
    outer.placement_role = Some("outer_margin".to_string());
    outer.add_paragraph(ParagraphNode::new(
        FractionalIndex::new("p3"),
        "style-outer",
        "הערה חיצונית בשוליים החיצוניים של הדף.",
    ));
    sec.flows.push(outer);

    let pages = engine().typeset_document(&doc);
    assert!(!pages.is_empty());
    let p0 = &pages[0];
    assert_eq!(p0.frames.len(), 3);

    let frame_ids: Vec<&str> = p0.frames.iter().map(|f| f.flow_id.as_str()).collect();
    assert!(frame_ids.contains(&"text_core"));
    assert!(frame_ids.contains(&"annotation_a"));
    assert!(frame_ids.contains(&"annotation_b"));

    // Frame widths and heights must be positive
    for frame in &p0.frames {
        assert!(frame.rect.width > 50.0);
        assert!(frame.rect.height > 10.0);
    }
}

#[test]
fn test_typeset_document_auto_classified_parallel_columns() {
    use tok_core::model::{Flow, FlowId};

    let mut doc = DocumentRoot::new("עמודות מקבילות");
    let sec = &mut doc.sections[0];
    sec.flows.clear();

    let mut col1 = Flow::new(FlowId::new("hebrew_source"), FlowType::Main);
    col1.placement_role = Some("column_0".to_string());
    col1.add_paragraph(ParagraphNode::new(
        FractionalIndex::new("c1"),
        "style-col",
        "עמודה ראשונה מקור עברי.",
    ));
    sec.flows.push(col1);

    let mut col2 = Flow::new(FlowId::new("aramaic_targum"), FlowType::Main);
    col2.placement_role = Some("column_1".to_string());
    col2.add_paragraph(ParagraphNode::new(
        FractionalIndex::new("c2"),
        "style-col",
        "עמודה שנייה תרגום ארמי מקביל.",
    ));
    sec.flows.push(col2);

    let pages = engine().typeset_document(&doc);
    assert!(!pages.is_empty());
    let p0 = &pages[0];
    assert_eq!(p0.frames.len(), 2);

    let f0 = p0
        .frames
        .iter()
        .find(|f| f.flow_id == "hebrew_source")
        .unwrap();
    let f1 = p0
        .frames
        .iter()
        .find(|f| f.flow_id == "aramaic_targum")
        .unwrap();
    assert!(
        (f0.rect.width - f1.rect.width).abs() < 5.0,
        "Parallel columns should have equal widths by default"
    );
}

#[test]
fn test_typeset_document_explicit_template_override() {
    use tok_core::model::{Flow, FlowId};

    let mut doc = DocumentRoot::new("עקיפת תבנית מפורשת");
    let sec = &mut doc.sections[0];
    sec.flows.clear();
    sec.layout_kind = Some("parallel_columns".to_string());
    sec.column_proportions = Some(vec![0.30, 0.70]);

    let mut stream_a = Flow::new(FlowId::new("stream_a"), FlowType::Main);
    stream_a.add_paragraph(ParagraphNode::new(
        FractionalIndex::new("a1"),
        "style-a",
        "זרימה א צרה יחסית.",
    ));
    sec.flows.push(stream_a);

    let mut stream_b = Flow::new(FlowId::new("stream_b"), FlowType::Main);
    stream_b.add_paragraph(ParagraphNode::new(
        FractionalIndex::new("b1"),
        "style-b",
        "זרימה ב רחבה יחסית התופסת את רוב רוחב העמוד.",
    ));
    sec.flows.push(stream_b);

    let pages = engine().typeset_document(&doc);
    assert!(!pages.is_empty());
    let p0 = &pages[0];
    assert_eq!(p0.frames.len(), 2);

    let fa = p0.frames.iter().find(|f| f.flow_id == "stream_a").unwrap();
    let fb = p0.frames.iter().find(|f| f.flow_id == "stream_b").unwrap();

    // Check ratio matches ~ 0.30 / 0.70
    let total_w = fa.rect.width + fb.rect.width;
    let ratio_a = fa.rect.width / total_w;
    let ratio_b = fb.rect.width / total_w;
    assert!(
        (ratio_a - 0.30).abs() < 0.05,
        "Ratio A should be approx 0.30, got {}",
        ratio_a
    );
    assert!(
        (ratio_b - 0.70).abs() < 0.05,
        "Ratio B should be approx 0.70, got {}",
        ratio_b
    );
}

#[test]
fn test_typeset_document_prevents_stranded_headings() {
    use tok_core::styles::ParagraphStyle;

    let mut config = TypesettingEngineConfig::default();
    config.page_width_pt = 300.0;
    config.page_height_pt = 150.0;
    config.margin_top_pt = 20.0;
    config.margin_bottom_pt = 20.0;
    config.margin_inner_pt = 20.0;
    config.margin_outer_pt = 20.0;
    let eng = TypesettingEngine::new(config);

    let mut doc = DocumentRoot::new("בדיקת מניעת כותרת יתומה");
    let mut s_body = ParagraphStyle::default();
    s_body.id = "body".to_string();
    s_body.font_size_pt = 12.0;
    s_body.line_height_pt = 18.0;
    s_body.space_before_pt = 0.0;
    s_body.space_after_pt = 0.0;

    let mut s_heading = ParagraphStyle::default();
    s_heading.id = "heading".to_string();
    s_heading.font_size_pt = 14.0;
    s_heading.line_height_pt = 22.0;
    s_heading.space_before_pt = 10.0;
    s_heading.space_after_pt = 6.0;
    s_heading.keep_with_next = true;

    doc.paragraph_styles = vec![s_body, s_heading];

    let flow = doc.sections[0].main_flow_mut().unwrap();
    // 4 single-line body paragraphs (each 18pt = 72pt)
    for i in 0..4 {
        flow.add_paragraph(ParagraphNode::new(
            FractionalIndex::new(format!("a_{}", i)),
            "body",
            "פסקה קצרה",
        ));
    }
    // Heading with keep_with_next = true (22pt + 10pt space_before = 32pt -> total 104pt <= 110pt)
    flow.add_paragraph(ParagraphNode::new(
        FractionalIndex::new("b_0"),
        "heading",
        "פרק ראשון: דיני פריסה גיאומטרית",
    ));
    // Next paragraph (18pt -> 104 + 18 = 122pt > 110pt)
    flow.add_paragraph(ParagraphNode::new(
        FractionalIndex::new("c_0"),
        "body",
        "המשך גוף הטקסט שלא נכנס בעמוד הראשון",
    ));

    let pages = eng.typeset_document(&doc);
    assert!(
        pages.len() >= 2,
        "Document should split across at least 2 pages"
    );

    // The heading MUST NOT be on page 1!
    let page1_lines = &pages[0].frames[0].lines;
    let page2_lines = &pages[1].frames[0].lines;
    assert!(
        !page1_lines.iter().any(|l| l.text.contains("פרק ראשון")),
        "Heading must not be stranded on Page 1!"
    );
    assert!(
        page2_lines[0].text.contains("פרק ראשון"),
        "Heading should be pushed to Page 2 at top of page, got: {}",
        page2_lines[0].text
    );
}

#[test]
fn test_typeset_document_orphan_and_widow_control() {
    use tok_core::styles::ParagraphStyle;

    let mut config = TypesettingEngineConfig::default();
    config.page_width_pt = 300.0;
    config.page_height_pt = 160.0;
    config.margin_top_pt = 20.0;
    config.margin_bottom_pt = 20.0;
    config.margin_inner_pt = 20.0;
    config.margin_outer_pt = 20.0;
    let eng = TypesettingEngine::new(config);

    let mut doc = DocumentRoot::new("בדיקת מניעת שורות יתומות");
    let mut s_body = ParagraphStyle::default();
    s_body.id = "body".to_string();
    s_body.font_size_pt = 12.0;
    s_body.line_height_pt = 20.0;
    s_body.space_before_pt = 0.0;
    s_body.space_after_pt = 0.0;
    s_body.orphan_control = 2;
    s_body.widow_control = 2;

    doc.paragraph_styles = vec![s_body];

    let flow = doc.sections[0].main_flow_mut().unwrap();
    // 5 single-line paragraphs fill 5 * 20 = 100pt (content height = 120pt, remaining = 20pt)
    for i in 0..5 {
        flow.add_paragraph(ParagraphNode::new(
            FractionalIndex::new(format!("p1_{}", i)),
            "body",
            "פסקה קצרה למילוי העמוד",
        ));
    }
    // Paragraph 2 is long (3 lines: 3 * 20 = 60pt). Line 0 (20pt) fits in remaining 20pt.
    // A naive greedy breaker would place Line 0 on Page 1 (leaving a 1-line orphan!).
    flow.add_paragraph(ParagraphNode::new(
            FractionalIndex::new("p2"),
            "body",
            "פסקה שנייה ארוכה מאוד שמתפרסת על פני מספר שורות שלמות כדי לבדוק האם מנוע העימוד מונע היווצרות שורות יתומות בתחתית העמוד הראשון כפי שנדרש.",
        ));

    let p2_id = flow.paragraphs.last().unwrap().id;

    let pages = eng.typeset_document(&doc);
    assert!(pages.len() >= 2);

    // Check each page line counts for paragraph 2
    for (p_idx, page) in pages.iter().enumerate() {
        let lines = &page.frames[0].lines;
        let p2_lines_on_page: Vec<_> = lines
            .iter()
            .filter(|l| l.paragraph_id == Some(p2_id))
            .collect();
        if !p2_lines_on_page.is_empty() {
            assert!(
                p2_lines_on_page.len() >= 2 || p_idx == pages.len() - 1,
                "Page {} has only {} lines of paragraph 2 (violating orphan_control)",
                p_idx + 1,
                p2_lines_on_page.len()
            );
        }
    }
}

#[test]
fn test_multi_flow_l_shape_expansion_multi_paragraph_completeness() {
    use tok_core::model::{Flow, FlowId};

    let mut config = TypesettingEngineConfig::default();
    config.page_width_pt = 500.0;
    config.page_height_pt = 300.0;
    config.margin_top_pt = 20.0;
    config.margin_bottom_pt = 20.0;
    config.margin_inner_pt = 30.0;
    config.margin_outer_pt = 20.0;
    let eng = TypesettingEngine::new(config);

    let mut doc = DocumentRoot::new("בדיקת שימור פסקאות בהרחבת צורת הדף");
    let sec = &mut doc.sections[0];
    sec.flows.clear();

    // 1. Central Gemara stream: finishes early (e.g. 50pt height out of 260pt)
    let mut central = Flow::new(FlowId::new("gemara"), FlowType::Main);
    central.placement_role = Some("primary".to_string());
    central.add_paragraph(ParagraphNode::new(
        FractionalIndex::new("g1"),
        "default-body",
        "גמרא קצרה שמסתיימת מוקדם כדי להפעיל הרחבת צורת הדף.",
    ));
    sec.flows.push(central);

    // 2. Commentary stream (e.g. Rashi) with MULTIPLE paragraphs
    let mut rashi = Flow::new(FlowId::new("rashi"), FlowType::CommentA);
    rashi.placement_role = Some("inner_spine".to_string());
    for i in 1..=4 {
        rashi.add_paragraph(ParagraphNode::new(
                FractionalIndex::new(format!("r{}", i)),
                "default-body",
                &format!("רש\"י פסקה מספר {}: פירוש דברי הגמרא בהרחבה רבה, כולל הסברים וביאורים ארוכים מאוד שמתפרסים על פני שורות רבות.", i),
            ));
    }
    sec.flows.push(rashi);

    // 3. Outer commentary (Tosafot)
    let mut tosafot = Flow::new(FlowId::new("tosafot"), FlowType::CommentB);
    tosafot.placement_role = Some("outer_margin".to_string());
    tosafot.add_paragraph(ParagraphNode::new(
        FractionalIndex::new("t1"),
        "default-body",
        "תוספות קצר בעמודה החיצונית.",
    ));
    sec.flows.push(tosafot);

    let pages = eng.typeset_document(&doc);
    assert!(!pages.is_empty());

    // Collect all lines for Rashi across all frames (both narrow and expansion frames)
    let rashi_texts: Vec<String> = pages
        .iter()
        .flat_map(|p| p.frames.iter())
        .filter(|f| f.flow_id.contains("rashi"))
        .flat_map(|f| f.lines.iter().map(|l| l.text.clone()))
        .collect();

    let combined = rashi_texts.join(" ");
    for i in 1..=4 {
        assert!(
            combined.contains(&format!("פסקה מספר {}:", i)),
            "Rashi paragraph {} must be completely preserved across frames, but was missing!",
            i
        );
    }
}

#[test]
fn test_multi_flow_determinism_across_runs() {
    use tok_core::model::{Flow, FlowId};

    let mut doc = DocumentRoot::new("בדיקת דטרמיניזם רב-זרימתי");
    let sec = &mut doc.sections[0];
    sec.flows.clear();

    let mut central = Flow::new(FlowId::new("gemara"), FlowType::Main);
    central.placement_role = Some("primary".to_string());
    for i in 1..=5 {
        central.add_paragraph(ParagraphNode::new(
            FractionalIndex::new(format!("g{}", i)),
            "default-body",
            &format!(
                "גמרא קטע מספר {}: מאימתי קורין את שמע בערבית משעה שהכהנים נכנסים לאכול בתרומתן.",
                i
            ),
        ));
    }
    sec.flows.push(central);

    let mut rashi = Flow::new(FlowId::new("rashi"), FlowType::CommentA);
    rashi.placement_role = Some("inner_spine".to_string());
    for i in 1..=8 {
        rashi.add_paragraph(ParagraphNode::new(
            FractionalIndex::new(format!("r{}", i)),
            "default-body",
            &format!(
                "רש\"י קטע {}: פירוש רש\"י הקדוש על דברי המשנה והגמרא במסכת ברכות.",
                i
            ),
        ));
    }
    sec.flows.push(rashi);

    let eng = engine();
    let run1 = eng.typeset_document(&doc);
    let run2 = eng.typeset_document(&doc);

    assert_eq!(run1.len(), run2.len(), "Page count must be identical");
    for (idx, (p1, p2)) in run1.iter().zip(run2.iter()).enumerate() {
        assert_eq!(p1.page_index, p2.page_index);
        assert_eq!(p1.page_number_gematria, p2.page_number_gematria);
        assert_eq!(
            p1.frames.len(),
            p2.frames.len(),
            "Page {} frames count mismatch",
            idx
        );
        for (f1, f2) in p1.frames.iter().zip(p2.frames.iter()) {
            assert_eq!(f1.flow_id, f2.flow_id);
            assert_eq!(f1.rect, f2.rect);
            assert_eq!(f1.lines.len(), f2.lines.len());
            for (l1, l2) in f1.lines.iter().zip(f2.lines.iter()) {
                assert_eq!(l1.text, l2.text);
                assert_eq!(l1.width, l2.width);
                assert_eq!(l1.baseline_y, l2.baseline_y);
            }
        }
    }
}

#[test]
fn test_multi_flow_shaping_cache_performance() {
    let doc = crate::fixtures::create_realistic_talmud_document();
    let eng = engine();
    let start = std::time::Instant::now();
    let pages = eng.typeset_document_multi_flow(&doc);
    let elapsed = start.elapsed();
    assert!(!pages.is_empty(), "Must produce pages");
    assert!(
        elapsed.as_millis() < 4000,
        "Multi-flow typesetting took too long: {:?}",
        elapsed
    );
}

#[test]
fn test_paragraph_cache_integration_in_engine() {
    let mut doc = DocumentRoot::new("מבחן מטמון פסקאות");
    let flow = doc.sections[0].main_flow_mut().unwrap();
    let p1 = ParagraphNode::new(
        tok_core::id::FractionalIndex::new("a"),
        "default-body",
        "פסקה ראשונה לצורך בדיקת מטמון",
    );
    let p2 = ParagraphNode::new(
        tok_core::id::FractionalIndex::new("b"),
        "default-body",
        "פסקה שנייה לצורך בדיקת מטמון וחישוב אינקרמנטלי",
    );
    let p1_id = p1.id;
    flow.add_paragraph(p1);
    flow.add_paragraph(p2);

    let eng = engine();
    assert_eq!(
        eng.paragraph_cache
            .read()
            .unwrap_or_else(|p| p.into_inner())
            .len(),
        0
    );

    // Run 1: Cold cache -> 2 misses
    let pages1 = eng.typeset_document(&doc);
    assert!(!pages1.is_empty());
    assert_eq!(
        eng.paragraph_cache
            .read()
            .unwrap_or_else(|p| p.into_inner())
            .len(),
        2
    );
    let misses1 = eng
        .paragraph_cache
        .read()
        .unwrap_or_else(|p| p.into_inner())
        .metrics()
        .miss_count();
    let hits1 = eng
        .paragraph_cache
        .read()
        .unwrap_or_else(|p| p.into_inner())
        .metrics()
        .hit_count();
    assert_eq!(misses1, 2);
    assert_eq!(hits1, 0);

    // Run 2: Warm cache -> 2 hits, 0 new misses
    let pages2 = eng.typeset_document(&doc);
    assert_eq!(pages1.len(), pages2.len());
    let hits2 = eng
        .paragraph_cache
        .read()
        .unwrap_or_else(|p| p.into_inner())
        .metrics()
        .hit_count();
    let misses2 = eng
        .paragraph_cache
        .read()
        .unwrap_or_else(|p| p.into_inner())
        .metrics()
        .miss_count();
    assert_eq!(hits2, 2);
    assert_eq!(misses2, 2);

    // Invalidate p1
    assert!(eng.invalidate_paragraph(p1_id));
    assert_eq!(
        eng.paragraph_cache
            .read()
            .unwrap_or_else(|p| p.into_inner())
            .len(),
        1
    );

    // Run 3: p1 is recomputed (1 miss), p2 is hit (1 hit)
    let _pages3 = eng.typeset_document(&doc);
    let hits3 = eng
        .paragraph_cache
        .read()
        .unwrap_or_else(|p| p.into_inner())
        .metrics()
        .hit_count();
    let misses3 = eng
        .paragraph_cache
        .read()
        .unwrap_or_else(|p| p.into_inner())
        .metrics()
        .miss_count();
    assert_eq!(hits3, 3);
    assert_eq!(misses3, 3);
}

#[test]
fn test_zero_cascade_incremental_typesetting() {
    let mut doc = DocumentRoot::new("מבחן Zero-Cascade");
    let p1_id = {
        let flow = doc.sections[0].main_flow_mut().unwrap();
        for i in 0..100 {
            let p = ParagraphNode::new(
                    tok_core::id::FractionalIndex::new(format!("k{:03}", i)),
                    "default-body",
                    "זֶהוּ טֶקְסְט עִבְרִי שֶׁל פִּסְקָה תִּקְנִית לְצֹרֶךְ עִמּוּד מְדֻיָּק וּבְדִיקַת הִתְכַּנְּסוּת שֶׁל עִמּוּד אִינְקְרֶמֶנְטָלִי בְּלִי גְּלִישָׁה מְיֻתֶּרֶת.",
                );
            flow.add_paragraph(p);
        }
        flow.paragraphs[1].id
    };

    let eng = engine();
    let pages1 = eng.typeset_document(&doc);
    assert!(pages1.len() >= 2, "Must produce multiple pages");

    // Edit paragraph 1 with minor typo fix that preserves line count
    doc.sections[0].main_flow_mut().unwrap().paragraphs[1].text =
            "זֶהוּ טֶקְסְט עִבְרִי שֶׁל פִּסְקָה תִּקְנִית לְצֹרֶךְ עִמּוּד מְדֻיָּק וּבְדִיקַת הִתְכַּנְּסוּת שֶׁל עִמּוּד אִינְקְרֶמֶנְטָלִי בְּלִי שׁוּם גְּלִישָׁה.".to_string();

    let (pages2, diag) = eng.typeset_document_incremental(&doc, &pages1, Some(p1_id));

    assert_eq!(pages1.len(), pages2.len());
    assert!(diag.zero_cascade, "Must trigger zero-cascade optimization");
    assert_eq!(diag.recomputed_pages, 1);
    assert_eq!(diag.reused_pages, pages1.len() - 1);

    // Verify trailing pages are identical
    for page_idx in 1..pages1.len() {
        assert_eq!(
            pages1[page_idx].frames[0].lines.len(),
            pages2[page_idx].frames[0].lines.len()
        );
        for (l1, l2) in pages1[page_idx].frames[0]
            .lines
            .iter()
            .zip(&pages2[page_idx].frames[0].lines)
        {
            assert_eq!(l1.text, l2.text);
            assert_eq!(l1.baseline_y, l2.baseline_y);
        }
    }
}

#[test]
fn test_incremental_page_number_and_gematria_consistency() {
    let mut doc = DocumentRoot::new("מבחן עקביות מספור עמודים וגמטריא");
    {
        let flow = doc.sections[0].main_flow_mut().unwrap();
        for i in 0..60 {
            let p = ParagraphNode::new(
                    tok_core::id::FractionalIndex::new(format!("k{:03}", i)),
                    "default-body",
                    "טֶקְסְט אָרֹךְ עִם כַּמָּה מִשְׁפָּטִים כְּדֵי לְמַלֵּא עַמּוּדִים בְּדִיּוּק וּלְאַפְשֵׁר בְּדִיקַת מַעֲבָרֵי עַמּוּד וּמִסְפּוּר עִבְרִי תַּקִּין.",
                );
            flow.add_paragraph(p);
        }
    }

    let eng = engine();
    let pages1 = eng.typeset_document(&doc);
    assert!(pages1.len() >= 2);

    // Verify initial page numbers and gematria
    for (idx, page) in pages1.iter().enumerate() {
        assert_eq!(page.page_index, idx);
        assert_eq!(
            page.page_number_gematria,
            GematriaEngine::to_hebrew_numeral(idx + 1)
        );
    }

    // Insert 80 new paragraphs at beginning to cause page expansion
    {
        let flow = doc.sections[0].main_flow_mut().unwrap();
        for i in 0..80 {
            let p = ParagraphNode::new(
                tok_core::id::FractionalIndex::new(format!("a{:03}", i)),
                "default-body",
                "פִּסְקָה חֲדָשָׁה שֶׁנּוֹסְפָה בִּתְחִלַּת הַמִּסְמָךְ וְגּוֹרֶמֶת לִגְלִישַׁת עַמּוּדִים קָדִימָה.",
            );
            flow.add_paragraph(p);
        }
    }

    let (pages2, _diag) = eng.typeset_document_incremental(&doc, &pages1, None);
    assert!(pages2.len() > pages1.len(), "Page count must expand");

    // Verify that after incremental reflow, every page has correct monotonic numbering and gematria
    for (idx, page) in pages2.iter().enumerate() {
        assert_eq!(
            page.page_index, idx,
            "Page index must be strictly monotonic"
        );
        assert_eq!(
            page.page_number_gematria,
            GematriaEngine::to_hebrew_numeral(idx + 1),
            "Gematria folio must match 1-based page index"
        );
    }
}

#[test]
fn test_anchor_and_cross_reference_consistency_across_incremental_reflow() {
    let mut doc = DocumentRoot::new("מבחן עוגנים והפניות צולבות בעימוד אינקרמנטלי");
    doc.dependency_tracker = Some(tok_core::dependency::DocumentDependencyTracker::new());
    let mut registry = tok_core::reference::CrossReferenceRegistry::new();

    let target_node_id;
    let source_node_id;

    {
        let flow = doc.sections[0].main_flow_mut().unwrap();

        let p_source = ParagraphNode::new(
            tok_core::id::FractionalIndex::new("a01"),
            "default-body",
            "פסקת הפניה מקורית המפנה לעוגן המטרה לקמן.",
        );
        source_node_id = p_source.id;
        flow.add_paragraph(p_source);

        let p_target = ParagraphNode::new(
            tok_core::id::FractionalIndex::new("b01"),
            "default-body",
            "פסקת יעד המכילה את עוגן המטרה שאליו מפנים.",
        );
        target_node_id = p_target.id;
        flow.add_paragraph(p_target);
    }

    // Register target anchor and reference
    let target = tok_core::reference::ReferenceTarget::new(
        "anchor-target-topic",
        tok_core::anchor::TextAnchor::start_of(target_node_id),
    )
    .with_label("סוגיא בפרק ראשון");
    registry.register_target(target);

    let xref = tok_core::reference::CrossReferenceNode::new(
        tok_core::anchor::TextAnchor::start_of(source_node_id),
        "anchor-target-topic",
        tok_core::reference::ReferenceKind::PageGematria,
        "??",
    );
    registry.register_reference(xref);
    doc.cross_references = Some(registry);

    let eng = engine();
    let pages1 = eng.typeset_document(&doc);
    eng.update_cross_references_and_dependencies(&mut doc, &pages1);

    // Initially both are on page 1 (Gematria א׳)
    let resolved_init = doc.cross_references.as_ref().unwrap().references[0]
        .resolved_or_fallback()
        .to_string();
    assert_eq!(
        resolved_init,
        GematriaEngine::to_hebrew_numeral(1),
        "Initial target should resolve to page 1 gematria"
    );
    assert_eq!(
        doc.dependency_tracker
            .as_ref()
            .unwrap()
            .page_for_anchor("anchor-target-topic"),
        Some(0)
    );

    // Now push target downstream by inserting many paragraphs between source and target
    {
        let flow = doc.sections[0].main_flow_mut().unwrap();
        for i in 0..70 {
            let p = ParagraphNode::new(
                tok_core::id::FractionalIndex::new(format!("am{:03}", i)),
                "default-body",
                "טקסט מילוי המרחיב את המסמך ודוחף את עוגן היעד לעמודים הבאים.",
            );
            flow.add_paragraph(p);
        }
    }

    let (pages2, _diag) = eng.typeset_document_incremental(&doc, &pages1, None);
    assert!(pages2.len() >= 2);

    let updated_count = eng.update_cross_references_and_dependencies(&mut doc, &pages2);
    assert!(
        updated_count > 0,
        "Cross-reference should update due to page shift"
    );

    let target_page_idx = doc
        .dependency_tracker
        .as_ref()
        .unwrap()
        .page_for_anchor("anchor-target-topic")
        .unwrap();
    assert!(
        target_page_idx >= 1,
        "Target node must have shifted to downstream page"
    );

    let resolved_after = doc.cross_references.as_ref().unwrap().references[0]
        .resolved_or_fallback()
        .to_string();
    let expected_gematria = GematriaEngine::to_hebrew_numeral(target_page_idx + 1);
    assert_eq!(
        resolved_after, expected_gematria,
        "Cross reference must consistently reflect new target page in gematria"
    );
}

#[test]
fn test_multi_flow_incremental_commentary_and_footnote_invalidation() {
    let mut doc = DocumentRoot::new("מבחן עימוד רב-זרימתי אינקרמנטלי");

    let sec = &mut doc.sections[0];
    sec.flows.clear();

    let mut gemara_flow =
        tok_core::Flow::new(tok_core::FlowId::new("gemara"), tok_core::FlowType::Main);
    let p_gemara = ParagraphNode::new(
        tok_core::id::FractionalIndex::new("g01"),
        "default-body",
        "מַתְנִיתִין: מֵאֵימָתַי קוֹרִין אֶת שְׁמַע בְּעַרְבִית. מִשָּׁעָה שֶׁהַכֹּהֲנִים נִכְנָסִים לֶאֱכֹל בִּתְרוּמָתָן.",
    );
    let _gemara_p_id = p_gemara.id;
    gemara_flow.add_paragraph(p_gemara);

    let mut rashi_flow =
        tok_core::Flow::new(tok_core::FlowId::new("rashi"), tok_core::FlowType::CommentA);
    let p_rashi = ParagraphNode::new(
        tok_core::id::FractionalIndex::new("r01"),
        "default-body",
        "רש\"י: מאימתי - משעת יציאת הכוכבים.",
    );
    let _rashi_p_id = p_rashi.id;
    rashi_flow.add_paragraph(p_rashi);

    let mut notes_flow =
        tok_core::Flow::new(tok_core::FlowId::new("notes"), tok_core::FlowType::Footnote)
            .with_placement_role("bottom_band");
    let mut p_note = ParagraphNode::new(
        tok_core::id::FractionalIndex::new("n01"),
        "default-body",
        "הערה א: עיין ברכות דף ב עמוד א.",
    );
    let note_p_id = p_note.id;
    notes_flow.add_paragraph(p_note.clone());

    sec.flows.push(gemara_flow);
    sec.flows.push(rashi_flow);
    sec.flows.push(notes_flow);

    let eng = engine();
    let pages1 = eng.typeset_document_multi_flow(&doc);
    assert!(!pages1.is_empty());

    // Invalidate ONLY the footnote paragraph
    p_note.text = "הערה א: עיין ברכות דף ב עמוד א ובהגהות הב\"ח אות א.".to_string();
    doc.sections[0].flows[2].paragraphs[0] = p_note;

    let (pages2, _diag) =
        eng.typeset_document_multi_flow_incremental(&doc, &pages1, Some(note_p_id));
    assert!(!pages2.is_empty());

    // Footnote frame must contain updated note
    let note_frame = pages2[0]
        .frames
        .iter()
        .find(|f| f.flow_id == "notes")
        .unwrap();
    assert!(note_frame
        .lines
        .iter()
        .any(|l| l.paragraph_id == Some(note_p_id)));
}

#[test]
fn test_incremental_typeset_respects_layout_locks_and_page_break_overrides() {
    let mut doc = DocumentRoot::new("מבחן נעילת מעברי עמוד בעימוד אינקרמנטלי");
    let flow = doc.sections[0].main_flow_mut().unwrap();

    // P1: short paragraph (fits on page 1)
    let p1 = ParagraphNode::new(
        tok_core::id::FractionalIndex::new("a01"),
        "default-body",
        "פסקה ראשונה קצרה המתאימה בקלות לחלק העליון של עמוד ראשון.",
    );
    let p1_id = p1.id;
    flow.add_paragraph(p1);

    // P2: forced page break before
    let p2 = ParagraphNode::new(
        tok_core::id::FractionalIndex::new("b01"),
        "default-body",
        "פסקה שניה עם נעילת מעבר עמוד כפוי לפניה - חייבת להתחיל בעמוד חדש.",
    )
    .with_overrides(tok_core::overrides::LayoutLockOverrides::page_break_before());
    let p2_id = p2.id;
    flow.add_paragraph(p2);

    // P3: forced page break before
    let p3 = ParagraphNode::new(
        tok_core::id::FractionalIndex::new("c01"),
        "default-body",
        "פסקה שלישית כפויה להתחיל בעמוד הבא.",
    )
    .with_overrides(tok_core::overrides::LayoutLockOverrides::page_break_before());
    let p3_id = p3.id;
    flow.add_paragraph(p3);

    let eng = engine();
    let pages1 = eng.typeset_document(&doc);

    assert_eq!(
        pages1.len(),
        3,
        "Each paragraph with forced page break before must be on its own page"
    );
    assert!(pages1[0].frames[0]
        .lines
        .iter()
        .any(|l| l.paragraph_id == Some(p1_id)));
    assert!(pages1[1].frames[0]
        .lines
        .iter()
        .any(|l| l.paragraph_id == Some(p2_id)));
    assert!(pages1[2].frames[0]
        .lines
        .iter()
        .any(|l| l.paragraph_id == Some(p3_id)));

    // Incrementally edit P1 by adding more text
    doc.sections[0].flows[0].paragraphs[0].text =
        "פסקה ראשונה שנערכה באופן אינקרמנטלי ונוספו לה מילים נוספות.".to_string();

    let (pages2, _diag) = eng.typeset_document_incremental(&doc, &pages1, Some(p1_id));
    assert_eq!(
        pages2.len(),
        3,
        "Forced page break overrides must be strictly preserved during incremental reflow"
    );
    assert!(pages2[0].frames[0]
        .lines
        .iter()
        .any(|l| l.paragraph_id == Some(p1_id)));
    assert!(pages2[1].frames[0]
        .lines
        .iter()
        .any(|l| l.paragraph_id == Some(p2_id)));
    assert!(pages2[2].frames[0]
        .lines
        .iter()
        .any(|l| l.paragraph_id == Some(p3_id)));
}

#[test]
fn a_line_ending_at_a_manual_line_break_is_not_stretched() {
    let eng = engine();
    let text = format!(
            "תוכ\"ד דלא{}יצא וכן הבין בדברי הגרעק\"א בגליון הש\"ס שם אלא שהקשה על התוספות אמאי לא יצא ידי חובתו בברכה זו כלל ועיקר",
            LINE_BREAK
        );
    let p = para(&text);
    let col_w = 300.0;
    let profile = MeasureProfile::uniform(col_w);
    let lines = eng.typeset_paragraph_shaped(&p, DEFAULT_FONT_FAMILY, &profile, 11.0, 16.0);
    assert!(
        lines.len() >= 3,
        "{:?}",
        lines.iter().map(|l| &l.text).collect::<Vec<_>>()
    );
    // The two words before the break keep their natural width, flush right.
    assert!(
        lines[0].width < col_w * 0.5,
        "stretched: {}",
        lines[0].width
    );
    let right = lines[0]
        .glyphs
        .iter()
        .map(|g| g.x + g.width)
        .fold(0.0_f32, f32::max);
    assert!((right - col_w).abs() < 1.0, "not flush right: {right}");
    // A normal full line after it is still justified.
    assert!((lines[1].width - col_w).abs() < 1.0, "{}", lines[1].width);
}

#[test]
fn narrow_lines_beside_a_drop_cap_never_strand_a_single_word() {
    let eng = engine();
    let dc = tok_core::styles::DropCapConfig {
        enabled: true,
        lines: 3,
        whole_word: true,
        margin_pt: 4.0,
        font_weight: 700,
        ..Default::default()
    };
    let text = "ומעתה יש לבאר את דברי הגמרא בסוגיא זו, שהרי לכאורה קשה מה שהקשו התוספות \
                    בדיבור המתחיל ואם תאמר, ויש ליישב בפשיטות. ומעתה יש לבאר את דברי הגמרא";
    let p = para(text).with_drop_cap(dc);
    let col_w = 184.25;
    let lines = eng.typeset_paragraph_shaped(
        &p,
        DEFAULT_FONT_FAMILY,
        &MeasureProfile::uniform(col_w),
        11.0,
        14.5,
    );
    assert!(lines[0].is_drop_cap);
    // The word is sized to the window but never takes more than 40% of the column.
    assert!(lines[0].width <= col_w * 0.4 + 6.0, "{}", lines[0].width);
    let window_w = col_w - lines[0].width;
    for l in &lines[1..4] {
        assert!(
            l.width > window_w * 0.9,
            "window line not filled: {} {}",
            l.width,
            l.text
        );
    }
}

#[test]
fn test_typeset_paragraph_with_hebrew_drop_cap() {
    let eng = engine();
    let dc = tok_core::styles::DropCapConfig {
        enabled: true,
        lines: 3,
        whole_word: true,
        margin_pt: 8.0,
        ..Default::default()
    };

    let text = "בְּרֵאשִׁ֖ית בָּרָ֣א אֱלֹהִ֑ים אֵ֥ת הַשָּׁמַ֖יִם וְאֵ֥ת הָאָֽרֶץ. \
                    וְהָאָ֗רֶץ הָיְתָ֥ה תֹ֙הוּ֙ וָבֹ֔הוּ וְחֹ֖שֶׁךְ עַל־פְּנֵ֣י תְה֑וֹם \
                    וְר֣וּחַ אֱלֹהִ֔ים מְרַחֶ֖פֶת עַל־פְּנֵ֥י הַמָּֽיִם. \
                    וַיֹּ֥אמֶר אֱלֹהִ֖ים יְהִ֣י א֑וֹר וַֽיְהִי־אֽוֹר. \
                    וַיַּ֧רְא אֱלֹהִ֛ים אֶת־הָא֖וֹר כִּי־ט֑וֹב וַיַּבְדֵּ֣ל אֱלֹהִ֔ים בֵּ֥ין הָא֖וֹר וּבֵ֥ין הַחֹֽשֶׁךְ.";
    let p = para(text).with_drop_cap(dc);

    let col_w = 320.0;
    let line_h = 16.0;
    let profile = MeasureProfile::uniform(col_w);

    let lines = eng.typeset_paragraph_shaped(&p, DEFAULT_FONT_FAMILY, &profile, 11.0, line_h);

    assert!(
        lines.len() >= 4,
        "Must produce drop cap plus multiple body lines"
    );

    // Line 0 is the drop cap window
    let drop_line = &lines[0];
    assert!(drop_line.is_drop_cap, "Line 0 must be marked as drop cap");
    assert_eq!(
        drop_line.text,
        tok_core::normalizer::HebrewNormalizer::normalize("בְּרֵאשִׁ֖ית")
    );
    assert_eq!(drop_line.height, 3.0 * line_h);
    assert!(drop_line.width > 30.0);
    let win_x = drop_line.x_offset;
    assert!(
        (win_x + drop_line.width - col_w).abs() < 1e-2,
        "Drop cap must align to right in RTL"
    );

    // Body lines 1, 2, 3 must be indented to the left of the drop cap window
    for bl in &lines[1..4] {
        assert!(!bl.is_drop_cap);
        assert!(
            bl.width <= col_w - drop_line.width + 1.0,
            "Body lines adjacent to drop cap must notch within available measure"
        );
        for g in &bl.glyphs {
            assert!(
                g.x <= win_x + 1.0,
                "Body glyphs must not overlap drop cap window horizontally"
            );
        }
    }

    // Lines 4+ (below the drop cap window) should have full width potential
    if lines.len() > 4 {
        let last_line = lines.last().unwrap();
        assert!(!last_line.is_drop_cap);
    }
}

#[test]
fn test_typeset_paragraph_talmud_drop_cap() {
    let eng = engine();
    let dc = tok_core::styles::DropCapConfig {
        enabled: true,
        lines: 2,
        whole_word: true,
        margin_pt: 6.0,
        ..Default::default()
    };

    let text = "מֵאֵימָתַי קוֹרִין אֶת שְׁמַע בְּעַרְבִית מִשָּׁעָה שֶׁהַכֹּהֲנִים נִכְנָסִים לֶאֱכֹל בִּתְרוּמָתָן \
                    עַד סוֹף הָאַשְׁמוּרָה הָרִאשׁוֹנָה דִּבְרֵי רַבִּי אֱלִיעֶזֶר.";
    let p = para(text).with_drop_cap(dc);

    let lines = eng.typeset_paragraph_shaped(
        &p,
        DEFAULT_FONT_FAMILY,
        &MeasureProfile::uniform(300.0),
        12.0,
        16.0,
    );
    assert!(lines.len() >= 3);
    assert!(lines[0].is_drop_cap);
    assert_eq!(lines[0].text, "מֵאֵימָתַי");
    assert_eq!(lines[0].height, 32.0); // 2 lines * 16.0
}

#[test]
fn test_mixed_section_routing_and_blank_verso_to_two_column_section() {
    use tok_core::model::{DocumentRoot, Flow, FlowId, FlowType, ParagraphNode, SectionNode};

    let mut doc = DocumentRoot::new("מבחן ניתוב מדורים מעורב");
    // Section 0: single column opening on odd page 1
    doc.sections[0].flows[0].paragraphs = vec![ParagraphNode::new(
        tok_core::id::FractionalIndex::new("a"),
        "default-body",
        "מדור ראשון בטור יחיד לפתיחת הספר.",
    )];

    // Section 1: start on odd page with 2 columns + divider rule
    let mut sec1 = SectionNode::new("פרק שני דו טורי", "body")
        .with_columns(2, 14.0)
        .with_column_distribution(tok_core::styles::ColumnDistributionMode::Balanced)
        .with_column_rule(true)
        .with_start_on_odd_page(true);
    let mut f1 = Flow::new(FlowId::new("main"), FlowType::Main);
    for i in 0..8 {
        f1.add_paragraph(ParagraphNode::new(
            tok_core::id::FractionalIndex::new(format!("b{:02}", i)),
            "default-body",
            "שורה נוספת בעמוד הדו טורי לבדיקת חלוקה שווה בין הטורים.",
        ));
    }
    sec1.flows = vec![f1];
    doc.sections.push(sec1);

    let eng = engine();
    let pages = eng.typeset_document(&doc);
    assert!(
        pages.len() >= 3,
        "Expected at least 3 pages (S0 page 1, blank verso page 2, S1 page 3), got {}",
        pages.len()
    );
    assert!(!pages[0].is_blank);
    assert!(
        pages[1].is_blank,
        "Page 2 must be Blank Verso before odd section 1"
    );
    assert!(!pages[2].is_blank);
    assert_eq!(pages[2].page_number_gematria, "ג׳");
    assert_eq!(
        pages[2].frames.len(),
        2,
        "Section 1 must render 2 RTL columns on page 3"
    );
    assert!(
        pages[2].frames[0].rect.x > pages[2].frames[1].rect.x,
        "RTL column 0 must be on the right"
    );
    assert_eq!(pages[2].column_rules.len(), 1);
}

#[test]
fn test_rtl_table_unequal_columns_no_overlap_and_nonempty_paragraph() {
    use tok_core::model::{TableBlock, TableCell, TableRow, TableRules};
    let mut doc = DocumentRoot::new("טבלה עברית");
    doc.metadata.progression = tok_core::styles::Progression::Rtl;
    let flow = doc.sections[0].main_flow_mut().unwrap();
    let mut para = ParagraphNode::new(
        tok_core::id::FractionalIndex::new("a0"),
        "default-body",
        "פסקת פתיחה עם טבלה מצורפת באותה פסקה.",
    );
    let mut rows = vec![TableRow {
        cells: vec![
            TableCell {
                text: "סימן".into(),
                spans: vec![],
                alignment: None,
                shading_color: None,
                padding_pt: None,
            },
            TableCell {
                text: "סעיף".into(),
                spans: vec![],
                alignment: None,
                shading_color: None,
                padding_pt: None,
            },
            TableCell {
                text: "תוכן ההלכה המפורט".into(),
                spans: vec![],
                alignment: None,
                shading_color: None,
                padding_pt: None,
            },
        ],
        is_header: true,
        height_pt: None,
    }];
    for i in 0..4 {
        rows.push(TableRow {
            cells: vec![
                TableCell {
                    text: format!("א{}", i),
                    spans: vec![],
                    alignment: None,
                    shading_color: None,
                    padding_pt: None,
                },
                TableCell {
                    text: format!("ב{}", i),
                    spans: vec![],
                    alignment: None,
                    shading_color: None,
                    padding_pt: None,
                },
                TableCell {
                    text: format!("פירוט שורה {}", i),
                    spans: vec![],
                    alignment: None,
                    shading_color: None,
                    padding_pt: None,
                },
            ],
            is_header: false,
            height_pt: None,
        });
    }
    para.table = Some(TableBlock {
        rows,
        col_widths: vec![0.22, 0.28, 0.50],
        col_alignments: vec![],
        rules: TableRules::All,
        merges: vec![],
        repeat_header: true,
        allow_row_split: false,
        bidi_visual: false,
    });
    flow.add_paragraph(para);

    let eng = engine();
    let pages = eng.typeset_document(&doc);
    let lines: Vec<_> = pages
        .iter()
        .flat_map(|p| &p.frames)
        .flat_map(|f| &f.lines)
        .collect();
    let text_lines = lines
        .iter()
        .filter(|l| l.table_row.is_none() && !l.text.is_empty())
        .count();
    let table_lines: Vec<_> = lines.iter().filter_map(|l| l.table_row.as_ref()).collect();
    assert!(text_lines >= 1, "Paragraph text must not be dropped");
    assert_eq!(
        table_lines.len(),
        5,
        "All 5 table rows must be preserved when paragraph has text"
    );

    let row0 = table_lines[0];
    let w = row0.rect.width;
    assert_eq!(row0.cells.len(), 3);
    // In RTL: col 0 (22%) rightmost, col 1 (28%) middle, col 2 (50%) leftmost.
    let c0 = &row0.cells[0].rect;
    let c1 = &row0.cells[1].rect;
    let c2 = &row0.cells[2].rect;
    assert!(
        (c2.x - 0.0).abs() < 0.01,
        "col 2 must start at 0.0, got {}",
        c2.x
    );
    assert!(
        (c2.x + c2.width - c1.x).abs() < 0.05,
        "col 2 right must equal col 1 left"
    );
    assert!(
        (c1.x + c1.width - c0.x).abs() < 0.05,
        "col 1 right must equal col 0 left"
    );
    assert!(
        (c0.x + c0.width - w).abs() < 0.05,
        "col 0 right must equal full table width"
    );
    assert!((row0.col_xs[1] - c1.x).abs() < 0.05);
    assert!((row0.col_xs[2] - c0.x).abs() < 0.05);
    assert!((row0.col_xs[3] - w).abs() < 0.05);
}

#[test]
fn test_master_page_two_column_and_custom_page_size() {
    let mut doc = DocumentRoot::new("עמוד אב");
    doc.master_pages = tok_core::master_page::default_master_pages();
    doc.master_pages.push(tok_core::master_page::MasterPage {
        id: "pocket".to_string(),
        name: "כיס".to_string(),
        page_width_mm: Some(120.0),
        page_height_mm: Some(180.0),
        ..Default::default()
    });
    doc.sections[0].master_page_id = Some("pocket".to_string());
    doc.sections[0]
        .main_flow_mut()
        .unwrap()
        .add_paragraph(ParagraphNode::new(
            tok_core::id::FractionalIndex::new("a0"),
            "default-body",
            "פסקת פתיחה בסקשן כיס.",
        ));

    let mut sec1 = tok_core::model::SectionNode::new("פרק דו טורי", "body");
    sec1.master_page_id = Some("two-column".to_string());
    sec1.page_break_mode = tok_core::overrides::PageBreakMode::Page;
    let mut f1 = Flow::new(FlowId::new("main"), FlowType::Main);
    for i in 0..8 {
        f1.add_paragraph(ParagraphNode::new(
            tok_core::id::FractionalIndex::new(format!("b{:02}", i)),
            "default-body",
            "טקסט ארוך דיו לבדיקת הפעלת שני טורים מתוך עמוד האב בלבד.",
        ));
    }
    sec1.flows = vec![f1];
    doc.sections.push(sec1);

    let eng = engine();
    let pages = eng.typeset_document(&doc);
    assert!(pages.len() >= 2);
    // Page 0 uses pocket master page (120mm x 180mm).
    assert!((pages[0].dimensions.width - 120.0 * 72.0 / 25.4).abs() < 0.5);
    assert!((pages[0].dimensions.height - 180.0 * 72.0 / 25.4).abs() < 0.5);
    assert_eq!(pages[0].master_page_id.as_deref(), Some("pocket"));
    // Page 1 uses two-column master page without explicit column_count on section.
    assert_eq!(pages[1].master_page_id.as_deref(), Some("two-column"));
    assert_eq!(
        pages[1].frames.len(),
        2,
        "Master page 'two-column' must produce 2 columns"
    );
}

#[test]
fn test_hz_scaling_prevents_width_overflow_on_niqqud_lines() {
    let mut doc = DocumentRoot::new("ניקוד וטעמים");
    let flow = doc.sections[0].main_flow_mut().unwrap();
    let niqqud_text = "בְּרֵאשִׁית בָּרָא אֱלֹהִים אֵת הַשָּׁמַיִם וְאֵת הָאָרֶץ וְהָאָרֶץ הָיְתָה תֹהוּ וָבֹהוּ וְחֹשֶׁךְ עַל־פְּנֵי תְהוֹם וְרוּחַ אֱלֹהִים מְרַחֶפֶת עַל־פְּנֵי הַמָּיִם וַיֹּאמֶר אֱלֹהִים יְהִי אוֹר וַיְהִי־אוֹר.";
    for i in 0..4 {
        flow.add_paragraph(ParagraphNode::new(
            tok_core::id::FractionalIndex::new(format!("n{}", i)),
            "default-body",
            &format!("{} {}", niqqud_text, niqqud_text),
        ));
    }
    let eng = engine();
    let pages = eng.typeset_document(&doc);
    for p in &pages {
        for f in &p.frames {
            for l in &f.lines {
                assert!(
                    l.width <= f.rect.width + 0.5,
                    "Line overflowed frame width: {} > {} ({:?})",
                    l.width,
                    f.rect.width,
                    l.text
                );
            }
        }
    }
}

#[test]
fn test_repeat_table_header_respects_flag_and_no_frame_overflow() {
    use tok_core::model::{TableBlock, TableCell, TableRow, TableRules};
    let build_doc = |repeat_header: bool| {
        let mut doc = DocumentRoot::new("טבלה ארוכה");
        let flow = doc.sections[0].main_flow_mut().unwrap();
        let mut para =
            ParagraphNode::new(tok_core::id::FractionalIndex::new("t0"), "default-body", "");
        let mut rows = vec![TableRow {
            cells: vec![TableCell {
                text: "כותרת ראשית".into(),
                spans: vec![],
                alignment: None,
                shading_color: None,
                padding_pt: None,
            }],
            is_header: true,
            height_pt: None,
        }];
        for i in 0..48 {
            rows.push(TableRow {
                cells: vec![TableCell {
                    text: format!("שורת נתונים מספר {}", i),
                    spans: vec![],
                    alignment: None,
                    shading_color: None,
                    padding_pt: None,
                }],
                is_header: false,
                height_pt: None,
            });
        }
        para.table = Some(TableBlock {
            rows,
            col_widths: vec![1.0],
            col_alignments: vec![],
            rules: TableRules::All,
            merges: vec![],
            repeat_header,
            allow_row_split: false,
            bidi_visual: false,
        });
        flow.add_paragraph(para);
        doc
    };

    let eng = engine();
    let pages_no_repeat = eng.typeset_document(&build_doc(false));
    assert!(pages_no_repeat.len() >= 2);
    assert!(
        !pages_no_repeat[1].frames[0].lines[0]
            .table_row
            .as_ref()
            .unwrap()
            .is_header,
        "Header must NOT repeat when repeat_header=false"
    );

    let pages_repeat = eng.typeset_document(&build_doc(true));
    assert!(pages_repeat.len() >= 2);
    assert!(
        pages_repeat[1].frames[0].lines[0]
            .table_row
            .as_ref()
            .unwrap()
            .is_header,
        "Header MUST repeat when repeat_header=true"
    );
    for p in &pages_repeat {
        for f in &p.frames {
            if let Some(last) = f.lines.last() {
                assert!(
                    last.baseline_y <= f.rect.height + 1.0,
                    "Page {} table row overflowed frame height: {} > {}",
                    p.page_index,
                    last.baseline_y,
                    f.rect.height
                );
            }
        }
    }
}

#[test]
fn test_story_frame_graph_flows_text_across_linked_frames() {
    use tok_core::frame_graph::{FrameRectPt, LinkedFrameNode};

    let mut doc = DocumentRoot::new("מסגרות מקושרות");
    let flow = doc.sections[0].main_flow_mut().unwrap();
    for i in 0..8 {
        flow.add_paragraph(ParagraphNode::new(
            tok_core::id::FractionalIndex::new(format!("fg{:02}", i)),
            "default-body",
            "טקסט ארוך הזורם ממסגרת מקושרת ראשונה אל המסגרת הבאה בעמוד השני.",
        ));
    }
    doc.sections[0].frame_graph = vec![
        LinkedFrameNode {
            id: "f-a".into(),
            page_index: 0,
            flow_id: FlowId::new("main"),
            rect: FrameRectPt {
                x: 60.0,
                y: 80.0,
                width: 220.0,
                height: 60.0,
            },
            prev_frame_id: None,
            next_frame_id: Some("f-b".into()),
        },
        LinkedFrameNode {
            id: "f-b".into(),
            page_index: 1,
            flow_id: FlowId::new("main"),
            rect: FrameRectPt {
                x: 50.0,
                y: 70.0,
                width: 300.0,
                height: 400.0,
            },
            prev_frame_id: Some("f-a".into()),
            next_frame_id: None,
        },
    ];

    let eng = engine();
    let pages = eng.typeset_document(&doc);
    assert_eq!(pages.len(), 2);
    assert_eq!(pages[0].frames[0].frame_id, "f-a");
    assert_eq!(pages[1].frames[0].frame_id, "f-b");
    assert!((pages[0].frames[0].rect.x - 60.0).abs() < 0.01);
    assert!((pages[1].frames[0].rect.width - 300.0).abs() < 0.01);
    assert!(!pages[0].frames[0].lines.is_empty());
    assert!(!pages[1].frames[0].lines.is_empty());

    // Cycle check emits FRAME_GRAPH_CYCLE error diagnostic cleanly.
    doc.sections[0].frame_graph[0].prev_frame_id = Some("f-b".into());
    doc.sections[0].frame_graph[1].next_frame_id = Some("f-a".into());
    let cyc_pages = eng.typeset_document(&doc);
    assert!(
        cyc_pages
            .iter()
            .flat_map(|p| &p.diagnostics)
            .any(|d| d.code == "FRAME_GRAPH_CYCLE"),
        "Cyclic frame graph must report FRAME_GRAPH_CYCLE"
    );
}

#[test]
fn test_track_changes_view_modes_markup_and_original() {
    use tok_core::revisions::{RevisionKind, RevisionMark, TrackChangesViewMode};

    let build = |mode: TrackChangesViewMode| {
        let mut doc = DocumentRoot::new("מעקב שינויים");
        doc.track_changes_enabled = true;
        doc.track_changes_view = mode;
        let flow = doc.sections[0].main_flow_mut().unwrap();
        let mut p = ParagraphNode::new(
            tok_core::id::FractionalIndex::new("tc0"),
            "default-body",
            "שלום עולם חדש",
        );
        // "חדש" (chars 10..13) inserted
        p.revisions.push(RevisionMark::new(
            RevisionKind::Insert,
            "עורך",
            1000,
            10,
            13,
            None,
        ));
        // "ישן " deleted before char 10
        p.revisions.push(RevisionMark::new(
            RevisionKind::Delete,
            "עורך",
            1001,
            10,
            10,
            Some("ישן ".to_string()),
        ));
        flow.add_paragraph(p);
        doc
    };

    let eng = engine();
    let final_pages = eng.typeset_document(&build(TrackChangesViewMode::Final));
    let final_text: String = final_pages[0].frames[0]
        .lines
        .iter()
        .map(|l| l.text.as_str())
        .collect();
    assert!(final_text.contains("חדש"));
    assert!(!final_text.contains("ישן"));

    let markup_pages = eng.typeset_document(&build(TrackChangesViewMode::Markup));
    assert!(
        markup_pages[0].frames[0].lines[0]
            .glyphs
            .iter()
            .any(|g| g.underline),
        "Markup mode must emit underlined glyphs for RevisionMark spans"
    );

    let orig_pages = eng.typeset_document(&build(TrackChangesViewMode::Original));
    let orig_text: String = orig_pages[0].frames[0]
        .lines
        .iter()
        .map(|l| l.text.as_str())
        .collect();
    assert!(
        orig_text.contains("ישן"),
        "Original mode must restore deleted text"
    );
    assert!(
        !orig_text.contains("חדש"),
        "Original mode must remove inserted text"
    );
}

#[test]
fn test_co_pagination_live_route_via_layout_kind() {
    let mut doc = DocumentRoot::new("תלמוד מסונכרן");
    let mut sec = tok_core::model::SectionNode::new("ברכות", "body");
    sec.layout_kind = Some("co_paginated".to_string());
    let mut main_f = Flow::new(FlowId::new("gemara"), FlowType::Main);
    main_f.add_paragraph(ParagraphNode::new(
        tok_core::id::FractionalIndex::new("g0"),
        "default-body",
        "מאימתי קורין את שמע בערבית משעה שהכהנים נכנסים לאכול בתרומתן.",
    ));
    let mut rashi_f = Flow::new(FlowId::new("rashi"), FlowType::CommentA);
    rashi_f.add_paragraph(ParagraphNode::new(
        tok_core::id::FractionalIndex::new("r0"),
        "default-body",
        "משעה שהכהנים נכנסים משעת צאת הכוכבים.",
    ));
    sec.flows = vec![main_f, rashi_f];
    doc.sections = vec![sec];

    let eng = engine();
    let pages = eng.typeset_document(&doc);
    assert!(
        !pages.is_empty(),
        "Co-pagination route must return layout pages"
    );
    let total_lines: usize = pages
        .iter()
        .flat_map(|p| &p.frames)
        .map(|f| f.lines.len())
        .sum();
    assert!(
        total_lines >= 2,
        "Co-pagination must place both gemara and rashi lines"
    );
}

#[test]
fn test_anchor_coupled_footnotes_stay_on_anchor_page_and_carry_over() {
    use tok_core::anchor::TextAnchor;
    use tok_core::header::{FootnoteApparatusConfig, NotePlacement};
    use tok_core::multi_flow_anchor::{AnchorDefinition, CommentaryLink};

    let mut doc = DocumentRoot::new("ספר הערות מעוגנות");
    doc.footnote_apparatuses.push(FootnoteApparatusConfig {
        id: "footnotes".to_string(),
        flow_id: Some("footnotes".to_string()),
        title: Some("הערות".to_string()),
        placement: NotePlacement::FootOfPage,
        max_band_height_ratio: 0.35,
        ..Default::default()
    });

    let mut sec = tok_core::model::SectionNode::new("פרק א", "body");
    let mut main_f = Flow::new(FlowId::new("main"), FlowType::Main);
    let mut fn_f = Flow::new(FlowId::new("footnotes"), FlowType::Footnote);
    let mut anchor_map = tok_core::multi_flow_anchor::MultiFlowAnchorMap::default();

    // Fill 2+ pages of primary text; attach a short note to p1 (page 1) and a long note to p25 (page 2+)
    for i in 0..40 {
        let p = ParagraphNode::new(
            FractionalIndex::new(format!("p{:03}", i)),
            "default-body",
            &format!("פסקה מספר {}: טקסט עברי ארוך לצורך עימוד מרובה עמודים ובדיקת עיגון הערות שוליים לעמוד הנכון שבו נמצא סימן העוגן בגוף הטקסט.", i),
        );
        if i == 0 {
            let fn_p = ParagraphNode::new(
                FractionalIndex::new("fn01"),
                "default-body",
                "הערה קצרה מעוגנת לפסקה הראשונה בעמוד הראשון.",
            );
            let aid = tok_core::multi_flow_anchor::AnchorId::new("a1");
            anchor_map.register_anchor(AnchorDefinition::new(
                aid.clone(),
                FlowId::new("main"),
                p.id,
                TextAnchor::start_of(p.id),
            ));
            anchor_map.link_commentary(CommentaryLink::new(FlowId::new("footnotes"), fn_p.id, aid));
            fn_f.add_paragraph(fn_p);
        }
        if i == 25 {
            let long_note = "הערה ארוכה מאוד שגולשת לעמוד הבא. ".repeat(40);
            let fn_p = ParagraphNode::new(FractionalIndex::new("fn02"), "default-body", &long_note);
            let aid = tok_core::multi_flow_anchor::AnchorId::new("a2");
            anchor_map.register_anchor(AnchorDefinition::new(
                aid.clone(),
                FlowId::new("main"),
                p.id,
                TextAnchor::start_of(p.id),
            ));
            anchor_map.link_commentary(CommentaryLink::new(FlowId::new("footnotes"), fn_p.id, aid));
            fn_f.add_paragraph(fn_p);
        }
        main_f.add_paragraph(p);
    }

    sec.flows = vec![main_f, fn_f];
    sec.anchors = anchor_map.clone();
    doc.sections = vec![sec];
    doc.multi_flow_anchors = Some(anchor_map);

    let pages = engine().typeset_document(&doc);
    assert!(
        pages.len() >= 2,
        "Expected multiple pages, got {}",
        pages.len()
    );

    // Locate page of primary p0 and fn01
    let fn1_page = pages
        .iter()
        .position(|pg| {
            pg.frames.iter().any(|f| {
                f.flow_id == "footnotes"
                    && f.lines.iter().any(|l| l.text.contains("הערה קצרה מעוגנת"))
            })
        })
        .expect("Short anchored footnote must appear");
    assert_eq!(fn1_page, 0, "First footnote must be anchored on page 1");

    // Locate page of primary p25 and first appearance of fn02
    let p25_page = pages
        .iter()
        .position(|pg| {
            pg.frames.iter().any(|f| {
                f.flow_id == "main" && f.lines.iter().any(|l| l.text.contains("פסקה מספר 25:"))
            })
        })
        .expect("Paragraph 25 must appear");
    let fn2_first_page = pages
        .iter()
        .position(|pg| {
            pg.frames.iter().any(|f| {
                f.flow_id == "footnotes"
                    && f.lines.iter().any(|l| l.text.contains("הערה ארוכה מאוד"))
            })
        })
        .expect("Long anchored footnote must appear");
    assert_eq!(
        fn2_first_page, p25_page,
        "Second footnote must start on the exact page of its anchor paragraph"
    );
}

#[test]
fn test_end_of_section_endnotes_emit_after_section_not_book_and_no_duplication() {
    use tok_core::header::{FootnoteApparatusConfig, NotePlacement};

    let mut doc = DocumentRoot::new("ספר עם הערות סיום לסקשן");
    doc.footnote_apparatuses.push(FootnoteApparatusConfig {
        id: "secnotes".to_string(),
        flow_id: Some("secnotes".to_string()),
        title: Some("הערות סיום לסקשן".to_string()),
        placement: NotePlacement::EndOfSection,
        ..Default::default()
    });

    let mut sec1 = tok_core::model::SectionNode::new("חלק ראשון", "body");
    let mut s1_main = Flow::new(FlowId::new("main"), FlowType::Main);
    s1_main.add_paragraph(ParagraphNode::new(
        FractionalIndex::new("s1m0"),
        "default-body",
        "תוכן חלק ראשון.",
    ));
    let mut s1_notes = Flow::new(FlowId::new("secnotes"), FlowType::Footnote);
    s1_notes.add_paragraph(ParagraphNode::new(
        FractionalIndex::new("s1n0"),
        "default-body",
        "הערת סיום ייחודית לחלק ראשון.",
    ));
    sec1.flows = vec![s1_main, s1_notes];

    let mut sec2 = tok_core::model::SectionNode::new("חלק שני", "body");
    let mut s2_main = Flow::new(FlowId::new("main"), FlowType::Main);
    s2_main.add_paragraph(ParagraphNode::new(
        FractionalIndex::new("s2m0"),
        "default-body",
        "תוכן חלק שני.",
    ));
    sec2.flows = vec![s2_main];

    doc.sections = vec![sec1, sec2];

    let pages = engine().typeset_document(&doc);
    let note_pages: Vec<usize> = pages
        .iter()
        .enumerate()
        .filter(|(_, p)| {
            p.frames.iter().any(|f| {
                f.lines
                    .iter()
                    .any(|l| l.text.contains("הערת סיום ייחודית לחלק ראשון"))
            })
        })
        .map(|(i, _)| i)
        .collect();
    assert_eq!(
        note_pages.len(),
        1,
        "Section endnote must appear exactly once (no duplication)"
    );

    let sec2_page = pages
        .iter()
        .position(|p| {
            p.frames
                .iter()
                .any(|f| f.lines.iter().any(|l| l.text.contains("תוכן חלק שני")))
        })
        .expect("Section 2 must appear");
    assert!(
        note_pages[0] < sec2_page,
        "EndOfSection endnotes (page {}) must appear BEFORE section 2 (page {})",
        note_pages[0],
        sec2_page
    );
    // Page numbering must remain contiguous
    for (i, p) in pages.iter().enumerate() {
        assert_eq!(p.page_index, i);
    }
}
