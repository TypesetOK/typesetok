//! Deterministic in-memory `.docx` ZIP fixture builders for regression tests.

use std::io::{Cursor, Write};
use zip::write::SimpleFileOptions;
use zip::ZipWriter;

/// Builds a valid `.docx` ZIP archive from a slice of `(entry_path, bytes)` pairs.
pub fn build_docx_zip(entries: &[(&str, &[u8])]) -> Vec<u8> {
    let mut buf = Cursor::new(Vec::new());
    {
        let mut writer = ZipWriter::new(&mut buf);
        let opts = SimpleFileOptions::default();
        for (name, data) in entries {
            writer.start_file(*name, opts).expect("start_file");
            writer.write_all(data).expect("write_all");
        }
        writer.finish().expect("finish zip");
    }
    buf.into_inner()
}

/// Minimal 1x1 valid PNG image bytes for embedding in DOCX media tests.
pub const TINY_PNG_BYTES: &[u8] = &[
    0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, 0x00, 0x00, 0x00, 0x0D, 0x49, 0x48, 0x44, 0x52,
    0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01, 0x08, 0x02, 0x00, 0x00, 0x00, 0x90, 0x77, 0x53,
    0xDE, 0x00, 0x00, 0x00, 0x0C, 0x49, 0x44, 0x41, 0x54, 0x08, 0xD7, 0x63, 0xF8, 0xCF, 0xC0, 0x00,
    0x00, 0x03, 0x01, 0x01, 0x00, 0x18, 0xDD, 0x8D, 0xB0, 0x00, 0x00, 0x00, 0x00, 0x49, 0x45, 0x4E,
    0x44, 0xAE, 0x42, 0x60, 0x82,
];

/// Fixture 1: Hebrew with niqqud, mixed RTL/LTR, and run-level formatting.
pub fn fixture_hebrew_rtl_docx() -> Vec<u8> {
    let doc_xml = r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:body>
    <w:p>
      <w:pPr><w:pStyle w:val="Heading1"/><w:bidi/></w:pPr>
      <w:r><w:t>פֶּרֶק רִאשׁוֹן: הִלְכוֹת תַּלְמוּד תּוֹרָה</w:t></w:r>
    </w:p>
    <w:p>
      <w:pPr><w:bidi/><w:jc w:val="both"/></w:pPr>
      <w:r><w:t xml:space="preserve">בְּרֵאשִׁית בָּרָא אֱלֹהִים </w:t></w:r>
      <w:r><w:rPr><w:b/><w:color w:val="8B0000"/></w:rPr><w:t>אֵת הַשָּׁמַיִם</w:t></w:r>
      <w:r><w:rPr><w:rtl w:val="0"/></w:rPr><w:t xml:space="preserve"> (Genesis 1:1).</w:t></w:r>
    </w:p>
    <w:sectPr><w:bidi/></w:sectPr>
  </w:body>
</w:document>"#;

    let settings_xml = r#"<?xml version="1.0" encoding="UTF-8"?>
<w:settings xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:bidi/>
</w:settings>"#;

    build_docx_zip(&[
        ("word/document.xml", doc_xml.as_bytes()),
        ("word/settings.xml", settings_xml.as_bytes()),
    ])
}

/// Fixture 2: Styles inheritance (`docDefaults` + 2-level `basedOn`).
pub fn fixture_styles_inheritance_docx() -> Vec<u8> {
    let styles_xml = r#"<?xml version="1.0" encoding="UTF-8"?>
<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:docDefaults>
    <w:rPrDefault><w:rPr><w:rFonts w:cs="David Libre" w:ascii="Georgia"/><w:szCs w:val="24"/></w:rPr></w:rPrDefault>
    <w:pPrDefault><w:pPr><w:spacing w:after="120"/></w:pPr></w:pPrDefault>
  </w:docDefaults>
  <w:style w:type="paragraph" w:default="1" w:styleId="Normal">
    <w:name w:val="Normal"/>
    <w:pPr><w:bidi/></w:pPr>
  </w:style>
  <w:style w:type="paragraph" w:styleId="BaseQuote">
    <w:name w:val="BaseQuote"/>
    <w:basedOn w:val="Normal"/>
    <w:pPr><w:ind w:start="720"/></w:pPr>
    <w:rPr><w:i/></w:rPr>
  </w:style>
  <w:style w:type="paragraph" w:styleId="TorahCitation">
    <w:name w:val="TorahCitation"/>
    <w:basedOn w:val="BaseQuote"/>
    <w:rPr><w:b/></w:rPr>
  </w:style>
</w:styles>"#;

    let doc_xml = r#"<?xml version="1.0" encoding="UTF-8"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:body>
    <w:p>
      <w:pPr><w:pStyle w:val="TorahCitation"/></w:pPr>
      <w:r><w:t>זֶה סֵפֶר תּוֹלְדֹת אָדָם</w:t></w:r>
    </w:p>
  </w:body>
</w:document>"#;

    build_docx_zip(&[
        ("word/document.xml", doc_xml.as_bytes()),
        ("word/styles.xml", styles_xml.as_bytes()),
    ])
}

/// Fixture 3: Hebrew Gematria numbering + `startOverride`.
pub fn fixture_hebrew_numbering_docx() -> Vec<u8> {
    let numbering_xml = r#"<?xml version="1.0" encoding="UTF-8"?>
<w:numbering xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:abstractNum w:abstractNumId="1">
    <w:lvl w:ilvl="0">
      <w:start w:val="1"/>
      <w:numFmt w:val="hebrew2"/>
      <w:lvlText w:val="%1."/>
    </w:lvl>
  </w:abstractNum>
  <w:num w:numId="10">
    <w:abstractNumId w:val="1"/>
    <w:lvlOverride w:ilvl="0"><w:startOverride w:val="15"/></w:lvlOverride>
  </w:num>
</w:numbering>"#;

    let doc_xml = r#"<?xml version="1.0" encoding="UTF-8"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:body>
    <w:p><w:pPr><w:numPr><w:ilvl w:val="0"/><w:numId w:val="10"/></w:numPr></w:pPr><w:r><w:t>סעיף טו</w:t></w:r></w:p>
    <w:p><w:pPr><w:numPr><w:ilvl w:val="0"/><w:numId w:val="10"/></w:numPr></w:pPr><w:r><w:t>סעיף טז</w:t></w:r></w:p>
  </w:body>
</w:document>"#;

    build_docx_zip(&[
        ("word/document.xml", doc_xml.as_bytes()),
        ("word/numbering.xml", numbering_xml.as_bytes()),
    ])
}

/// Fixture 4: Native RTL table with `tblHeader`, `gridSpan`, and `vMerge`.
pub fn fixture_table_merges_docx() -> Vec<u8> {
    let doc_xml = r#"<?xml version="1.0" encoding="UTF-8"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:body>
    <w:tbl>
      <w:tblPr><w:bidiVisual/></w:tblPr>
      <w:tblGrid><w:gridCol w:w="2880"/><w:gridCol w:w="2880"/><w:gridCol w:w="2880"/></w:tblGrid>
      <w:tr>
        <w:trPr><w:tblHeader/></w:trPr>
        <w:tc><w:tcPr><w:gridSpan w:val="2"/></w:tcPr><w:p><w:r><w:t>כותרת מאוחדת</w:t></w:r></w:p></w:tc>
        <w:tc><w:p><w:r><w:t>עמודה ג</w:t></w:r></w:p></w:tc>
      </w:tr>
      <w:tr>
        <w:tc><w:tcPr><w:vMerge w:val="restart"/></w:tcPr><w:p><w:r><w:t>מאוחד אנכית</w:t></w:r></w:p></w:tc>
        <w:tc><w:p><w:r><w:t>תא ב2</w:t></w:r></w:p></w:tc>
        <w:tc><w:p><w:r><w:t>תא ג2</w:t></w:r></w:p></w:tc>
      </w:tr>
      <w:tr>
        <w:tc><w:tcPr><w:vMerge/></w:tcPr><w:p/></w:tc>
        <w:tc><w:p><w:r><w:t>תא ב3</w:t></w:r></w:p></w:tc>
        <w:tc><w:p><w:r><w:t>תא ג3</w:t></w:r></w:p></w:tc>
      </w:tr>
    </w:tbl>
  </w:body>
</w:document>"#;

    build_docx_zip(&[("word/document.xml", doc_xml.as_bytes())])
}

/// Fixture 5: Footnotes, embedded image, hyperlinks, tracked changes, and sections.
pub fn fixture_full_features_docx() -> Vec<u8> {
    let doc_xml = r#"<?xml version="1.0" encoding="UTF-8"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"
            xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"
            xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing"
            xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"
            xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"
            xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006">
  <w:body>
    <w:p>
      <w:r><w:t>טקסט ראשי עם הערה</w:t></w:r>
      <w:r><w:footnoteReference w:id="1"/></w:r>
      <w:ins w:id="1"><w:r><w:t xml:space="preserve"> תוספת</w:t></w:r></w:ins>
      <w:del w:id="2"><w:r><w:delText>מחוק</w:delText></w:r></w:del>
    </w:p>
    <w:p>
      <w:hyperlink r:id="rIdLink1"><w:r><w:t>קישור חיצוני</w:t></w:r></w:hyperlink>
    </w:p>
    <w:p>
      <w:r>
        <w:drawing>
          <wp:inline>
            <wp:extent cx="914400" cy="914400"/>
            <wp:docPr id="1" name="Pic1" descr="איור בדיקה"/>
            <a:graphic><a:graphicData><pic:pic><pic:blipFill><a:blip r:embed="rIdImg1"/></pic:blipFill></pic:pic></a:graphicData></a:graphic>
          </wp:inline>
        </w:drawing>
      </w:r>
    </w:p>
    <w:sectPr>
      <w:type w:val="oddPage"/>
      <w:pgSz w:w="9638" w:h="13606"/>
      <w:pgMar w:top="1134" w:bottom="1134" w:left="1134" w:right="1134"/>
      <w:cols w:num="2" w:space="340" w:sep="1"/>
    </w:sectPr>
  </w:body>
</w:document>"#;

    let footnotes_xml = r#"<?xml version="1.0" encoding="UTF-8"?>
<w:footnotes xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:footnote w:type="separator" w:id="0"><w:p><w:r><w:separator/></w:r></w:p></w:footnote>
  <w:footnote w:id="1"><w:p><w:r><w:t>תוכן הערת שוליים ראשונה</w:t></w:r></w:p></w:footnote>
</w:footnotes>"#;

    let rels_xml = r#"<?xml version="1.0" encoding="UTF-8"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rIdImg1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/sample.png"/>
  <Relationship Id="rIdLink1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink" Target="https://example.org" TargetMode="External"/>
</Relationships>"#;

    build_docx_zip(&[
        ("word/document.xml", doc_xml.as_bytes()),
        ("word/footnotes.xml", footnotes_xml.as_bytes()),
        ("word/_rels/document.xml.rels", rels_xml.as_bytes()),
        ("word/media/sample.png", TINY_PNG_BYTES),
    ])
}

/// Fixture 6: Word-fidelity details — theme fonts, page break inside a paragraph,
/// empty lines, symbol icons, hidden text, complex-script bold, logical alignment
/// in bidi paragraphs, contextual spacing, and a picture between text runs.
pub fn fixture_word_fidelity_docx() -> Vec<u8> {
    let doc_xml = r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"
            xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"
            xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing"
            xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"
            xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture">
  <w:body>
    <w:p>
      <w:pPr><w:bidi/><w:jc w:val="left"/></w:pPr>
      <w:r><w:t>פסקה ראשונה</w:t><w:br w:type="page"/><w:t>אחרי השבירה</w:t></w:r>
    </w:p>
    <w:p/>
    <w:p><w:pPr><w:bidi/></w:pPr></w:p>
    <w:p>
      <w:pPr><w:bidi/></w:pPr>
      <w:r><w:t xml:space="preserve">טקסט עם סמל </w:t></w:r>
      <w:r><w:sym w:font="Wingdings" w:char="F04A"/></w:r>
      <w:r><w:rPr><w:vanish/></w:rPr><w:t>מוסתר</w:t></w:r>
      <w:r><w:rPr><w:b/><w:bCs w:val="0"/></w:rPr><w:t xml:space="preserve"> לא מודגש</w:t></w:r>
    </w:p>
    <w:p><w:pPr><w:pStyle w:val="TightList"/><w:bidi/></w:pPr><w:r><w:t>פריט א</w:t></w:r></w:p>
    <w:p><w:pPr><w:pStyle w:val="TightList"/><w:bidi/></w:pPr><w:r><w:t>פריט ב</w:t></w:r></w:p>
    <w:p>
      <w:pPr><w:bidi/><w:jc w:val="center"/></w:pPr>
      <w:r><w:t>לפני התמונה</w:t></w:r>
      <w:r>
        <w:drawing>
          <wp:inline>
            <wp:extent cx="914400" cy="914400"/>
            <wp:docPr id="1" name="Pic1"/>
            <a:graphic><a:graphicData><pic:pic><pic:blipFill><a:blip r:embed="rIdImg1"/></pic:blipFill></pic:pic></a:graphicData></a:graphic>
          </wp:inline>
        </w:drawing>
      </w:r>
      <w:r><w:t>אחרי התמונה</w:t></w:r>
    </w:p>
    <w:sectPr><w:bidi/></w:sectPr>
  </w:body>
</w:document>"#;

    let styles_xml = r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:docDefaults>
    <w:rPrDefault><w:rPr><w:rFonts w:asciiTheme="minorHAnsi" w:hAnsiTheme="minorHAnsi" w:cstheme="minorBidi"/><w:sz w:val="24"/><w:szCs w:val="24"/></w:rPr></w:rPrDefault>
    <w:pPrDefault><w:pPr><w:spacing w:after="0" w:line="240" w:lineRule="auto"/></w:pPr></w:pPrDefault>
  </w:docDefaults>
  <w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/></w:style>
  <w:style w:type="paragraph" w:styleId="TightList">
    <w:name w:val="Tight List"/>
    <w:basedOn w:val="Normal"/>
    <w:pPr><w:spacing w:before="120" w:after="120"/><w:contextualSpacing/></w:pPr>
  </w:style>
</w:styles>"#;

    let theme_xml = r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" name="Office Theme">
  <a:themeElements>
    <a:fontScheme name="Office">
      <a:majorFont><a:latin typeface="Calibri Light"/><a:ea typeface=""/><a:cs typeface=""/><a:font script="Hebr" typeface="Times New Roman"/></a:majorFont>
      <a:minorFont><a:latin typeface="Calibri"/><a:ea typeface=""/><a:cs typeface=""/><a:font script="Hebr" typeface="David"/></a:minorFont>
    </a:fontScheme>
  </a:themeElements>
</a:theme>"#;

    let rels_xml = r#"<?xml version="1.0" encoding="UTF-8"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rIdImg1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/icon.png"/>
</Relationships>"#;

    build_docx_zip(&[
        ("word/document.xml", doc_xml.as_bytes()),
        ("word/styles.xml", styles_xml.as_bytes()),
        ("word/theme/theme1.xml", theme_xml.as_bytes()),
        ("word/_rels/document.xml.rels", rels_xml.as_bytes()),
        ("word/media/icon.png", TINY_PNG_BYTES),
    ])
}
