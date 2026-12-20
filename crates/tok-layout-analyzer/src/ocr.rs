//! Offline Hebrew & Aramaic OCR bridge connected to `tok-layout-analyzer` region segmentation.

use crate::error::{AnalyzerError, AnalyzerResult};
use crate::geometry::NormalizedBBox;
use crate::input::{AnalysisInput, AnalysisOptions};
use crate::pipeline::analyze_document_pages;
use crate::profile::RegionClass;
use crate::typography::ScriptMode;
use serde::{Deserialize, Serialize};
use std::path::Path;
use std::process::Command;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum OcrLanguageMode {
    #[default]
    HebrewAndAramaic,
    HebrewOnly,
    HebrewRashiScript,
    HebrewAndEnglish,
}

impl OcrLanguageMode {
    pub fn tesseract_lang_arg(self) -> &'static str {
        match self {
            OcrLanguageMode::HebrewAndAramaic => "heb+arc",
            OcrLanguageMode::HebrewOnly => "heb",
            OcrLanguageMode::HebrewRashiScript => "heb",
            OcrLanguageMode::HebrewAndEnglish => "heb+eng",
        }
    }

    pub fn from_str_opt(raw: Option<&str>) -> Self {
        match raw.unwrap_or("") {
            "hebrew_only" => Self::HebrewOnly,
            "hebrew_rashi_script" => Self::HebrewRashiScript,
            "hebrew_and_english" => Self::HebrewAndEnglish,
            _ => Self::HebrewAndAramaic,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OcrRegionResult {
    pub region_class: RegionClass,
    pub bbox: NormalizedBBox,
    pub text: String,
    pub confidence: f32,
    pub script_mode: ScriptMode,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OcrPageResult {
    pub page_index: usize,
    pub full_text: String,
    pub regions: Vec<OcrRegionResult>,
    pub engine_used: String,
    pub warnings: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OcrDocumentResult {
    pub pages: Vec<OcrPageResult>,
    pub total_characters: usize,
    pub engine_used: String,
}

fn try_tesseract_ocr(path: &Path, lang: &str) -> Option<String> {
    let output = Command::new("tesseract")
        .arg(path)
        .arg("stdout")
        .arg("-l")
        .arg(lang)
        .arg("--psm")
        .arg("3")
        .output()
        .ok()?;
    if output.status.success() {
        let text = String::from_utf8_lossy(&output.stdout).trim().to_string();
        if !text.is_empty() {
            return Some(text);
        }
    }
    None
}

/// Runs layout-aware offline OCR on a scanned image or PDF using `tok-layout-analyzer`
/// region segmentation and local Tesseract (`heb`/`arc`) when available.
pub fn recognize_scanned_file(
    path: &Path,
    lang: OcrLanguageMode,
) -> AnalyzerResult<OcrDocumentResult> {
    if !path.exists() {
        return Err(AnalyzerError::Io(std::io::Error::new(
            std::io::ErrorKind::NotFound,
            format!("File not found: {}", path.display()),
        )));
    }

    let ext = path
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("")
        .to_ascii_lowercase();

    let input = AnalysisInput::FilePath(path.to_path_buf());

    let opts = AnalysisOptions {
        include_page_profiles: true,
        ..AnalysisOptions::default()
    };
    let analysis = match analyze_document_pages(input, &opts) {
        Ok(res) => res,
        Err(err) if ext != "pdf" => {
            // Non-PGM rasters (PNG/JPEG/TIFF) are not decoded by the built-in PGM loader;
            // fall through directly to local Tesseract OCR instead of failing before OCR runs.
            if let Some(txt) = try_tesseract_ocr(path, lang.tesseract_lang_arg())
                .or_else(|| try_tesseract_ocr(path, "heb"))
            {
                let engine_used = format!("tesseract-offline ({})", lang.tesseract_lang_arg());
                let total_chars = txt.chars().count();
                let script_mode = if matches!(lang, OcrLanguageMode::HebrewRashiScript) {
                    ScriptMode::Rashi
                } else {
                    ScriptMode::Square
                };
                return Ok(OcrDocumentResult {
                    pages: vec![OcrPageResult {
                        page_index: 0,
                        full_text: txt.clone(),
                        regions: vec![OcrRegionResult {
                            region_class: RegionClass::Text,
                            bbox: NormalizedBBox::new(0.0, 0.0, 1.0, 1.0),
                            text: txt,
                            confidence: 0.85,
                            script_mode,
                        }],
                        engine_used: engine_used.clone(),
                        warnings: vec![format!(
                            "בוצע OCR ישיר באמצעות Tesseract ללא פילוח אזורי דף ({err})."
                        )],
                    }],
                    total_characters: total_chars,
                    engine_used,
                });
            }
            return Err(err);
        }
        Err(err) => return Err(err),
    };
    let mut pages_out = Vec::new();
    let mut total_chars = 0usize;
    let mut overall_engine = "tok-layout-analyzer".to_string();

    for (idx, page_profile) in analysis.page_profiles.iter().enumerate() {
        let mut warnings = Vec::new();
        let mut regions_out = Vec::new();
        let mut page_text = String::new();
        let mut engine_used = "tok-layout-analyzer (layout-segmentation)".to_string();

        // Attempt local offline Tesseract OCR on image files
        if ext != "pdf" {
            if let Some(txt) = try_tesseract_ocr(path, lang.tesseract_lang_arg())
                .or_else(|| try_tesseract_ocr(path, "heb"))
            {
                engine_used = format!("tesseract-offline ({})", lang.tesseract_lang_arg());
                overall_engine = engine_used.clone();
                page_text = txt;
            } else {
                warnings.push(
                    "מנוע Tesseract המקומי עם חבילת שפה heb/arc לא נמצא בנתיב המערכת; בוצע פילוח אזורי עמוד בלבד."
                        .to_string(),
                );
            }
        } else {
            warnings.push(
                "עבור קובץ PDF סרוק בוצע פילוח אזורי דף. לזיהוי תווים מלא מומלץ לייבא תמונות עמוד או להתקין Tesseract heb+arc."
                    .to_string(),
            );
        }

        let detected_regions = &page_profile.regions;
        if !page_text.is_empty() && !detected_regions.is_empty() {
            regions_out.push(OcrRegionResult {
                region_class: detected_regions[0].region_class,
                bbox: detected_regions[0].bbox,
                text: page_text.clone(),
                confidence: 0.88,
                script_mode: page_profile.typography.script_mode,
            });
        } else {
            for reg in detected_regions {
                regions_out.push(OcrRegionResult {
                    region_class: reg.region_class,
                    bbox: reg.bbox,
                    text: String::new(),
                    confidence: reg.confidence,
                    script_mode: page_profile.typography.script_mode,
                });
            }
        }

        total_chars += page_text.chars().count();
        pages_out.push(OcrPageResult {
            page_index: idx,
            full_text: page_text,
            regions: regions_out,
            engine_used,
            warnings,
        });
    }

    Ok(OcrDocumentResult {
        pages: pages_out,
        total_characters: total_chars,
        engine_used: overall_engine,
    })
}
