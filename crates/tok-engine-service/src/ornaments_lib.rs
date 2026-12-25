//! Local Ornaments Library Manager (PNG / JPEG / SVG).
//!
//! Scans and imports local ornament files without external network downloads.

use serde::{Deserialize, Serialize};
use std::fs;
use std::path::{Path, PathBuf};

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct LocalOrnamentEntry {
    pub id: String,
    pub name: String,
    pub path: String,
    pub format: String,
    pub size_bytes: u64,
}

fn is_supported_ornament_ext(ext: &str) -> bool {
    matches!(
        ext.to_ascii_lowercase().as_str(),
        "png" | "jpg" | "jpeg" | "svg"
    )
}

/// Lists all supported ornament assets (`png`, `jpg`, `jpeg`, `svg`) inside `dir`.
pub fn list_local_ornaments(dir: &Path) -> std::io::Result<Vec<LocalOrnamentEntry>> {
    if !dir.exists() {
        return Ok(Vec::new());
    }
    let mut entries = Vec::new();
    for item in fs::read_dir(dir)? {
        let item = item?;
        let path = item.path();
        if !path.is_file() {
            continue;
        }
        let Some(ext) = path.extension().and_then(|e| e.to_str()) else {
            continue;
        };
        if !is_supported_ornament_ext(ext) {
            continue;
        }
        let stem = path
            .file_stem()
            .and_then(|s| s.to_str())
            .unwrap_or("ornament")
            .to_string();
        let meta = item.metadata()?;
        entries.push(LocalOrnamentEntry {
            id: stem.clone(),
            name: stem,
            path: path.to_string_lossy().into_owned(),
            format: ext.to_ascii_lowercase(),
            size_bytes: meta.len(),
        });
    }
    entries.sort_by(|a, b| a.name.cmp(&b.name));
    Ok(entries)
}

/// Copies a local ornament file into `dest_dir`, sanitizing its filename.
pub fn import_local_ornament(
    src_path: &Path,
    dest_dir: &Path,
) -> std::io::Result<LocalOrnamentEntry> {
    let ext = src_path
        .extension()
        .and_then(|e| e.to_str())
        .filter(|e| is_supported_ornament_ext(e))
        .ok_or_else(|| {
            std::io::Error::new(
                std::io::ErrorKind::InvalidInput,
                "Unsupported ornament format; expected PNG, JPEG, or SVG",
            )
        })?;

    fs::create_dir_all(dest_dir)?;
    let raw_name = src_path
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("ornament.svg");
    let safe_name = crate::io::sanitize_asset_filename(raw_name);
    let dest_path: PathBuf = dest_dir.join(&safe_name);
    fs::copy(src_path, &dest_path)?;

    let meta = fs::metadata(&dest_path)?;
    let raw_stem = src_path
        .file_stem()
        .and_then(|s| s.to_str())
        .map(str::trim)
        .filter(|s| !s.is_empty());
    let stem = raw_stem
        .map(str::to_string)
        .unwrap_or_else(|| {
            dest_path
                .file_stem()
                .and_then(|s| s.to_str())
                .unwrap_or("ornament")
                .to_string()
        });
    let safe_id = dest_path
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or("ornament")
        .to_string();

    Ok(LocalOrnamentEntry {
        id: safe_id,
        name: stem,
        path: dest_path.to_string_lossy().into_owned(),
        format: ext.to_ascii_lowercase(),
        size_bytes: meta.len(),
    })
}
