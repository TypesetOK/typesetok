use crate::error::EngineServiceError;
use std::fs;
use std::io::Write;
use std::path::Path;
use std::time::{SystemTime, UNIX_EPOCH};

/// Atomically writes `bytes` to `output` using a sibling temp file, fsync, and rename.
pub fn write_atomic(output: &Path, bytes: &[u8]) -> Result<(), EngineServiceError> {
    if let Some(parent) = output.parent() {
        if !parent.as_os_str().is_empty() {
            fs::create_dir_all(parent)?;
        }
    }

    let parent = output
        .parent()
        .filter(|p| !p.as_os_str().is_empty())
        .unwrap_or_else(|| Path::new("."));
    let file_name = output
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("output");
    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    let tmp_path = parent.join(format!(
        ".{}.tmp.{}.{}",
        file_name,
        std::process::id(),
        nanos
    ));

    let write_res = (|| -> std::io::Result<()> {
        let mut file = fs::File::create(&tmp_path)?;
        file.write_all(bytes)?;
        file.sync_all()?;
        Ok(())
    })();

    if let Err(err) = write_res {
        let _ = fs::remove_file(&tmp_path);
        return Err(err.into());
    }

    if let Err(err) = fs::rename(&tmp_path, output) {
        let _ = fs::remove_file(&tmp_path);
        return Err(err.into());
    }

    Ok(())
}

/// Sanitizes an asset filename while preserving safe Unicode letters (including Hebrew),
/// digits, `-`, `_`, and `.`, blocking traversal, control chars, and Windows reserved chars/names.
pub fn sanitize_asset_filename(name: &str) -> String {
    let base = Path::new(name)
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or(name);
    let mut cleaned: String = base
        .chars()
        .map(|c| {
            if c.is_alphanumeric() || matches!(c, '-' | '_' | '.') {
                c
            } else if c.is_whitespace() {
                '_'
            } else {
                '_'
            }
        })
        .collect();
    // Prevent hidden dotfiles or empty/all-underscore names
    while cleaned.starts_with('.') {
        cleaned.remove(0);
    }
    cleaned = cleaned.replace("..", "_");
    let stem_check = cleaned
        .split('.')
        .next()
        .unwrap_or("")
        .trim()
        .to_ascii_uppercase();
    if matches!(
        stem_check.as_str(),
        "CON"
            | "PRN"
            | "AUX"
            | "NUL"
            | "COM1"
            | "COM2"
            | "COM3"
            | "COM4"
            | "COM5"
            | "COM6"
            | "COM7"
            | "COM8"
            | "COM9"
            | "LPT1"
            | "LPT2"
            | "LPT3"
            | "LPT4"
            | "LPT5"
            | "LPT6"
            | "LPT7"
            | "LPT8"
            | "LPT9"
    ) {
        cleaned = format!("asset_{cleaned}");
    }
    if cleaned.trim_matches(['_', '.']).is_empty() {
        let ext = Path::new(base)
            .extension()
            .and_then(|e| e.to_str())
            .filter(|e| e.chars().all(|c| c.is_ascii_alphanumeric()))
            .unwrap_or("bin");
        return format!("asset.{ext}");
    }
    cleaned
}

/// Lowercase hex encoding helper without extra crate dependencies.
pub fn format_hex(bytes: impl AsRef<[u8]>) -> String {
    bytes
        .as_ref()
        .iter()
        .map(|b| format!("{:02x}", b))
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sanitize_asset_filename_preserves_hebrew_and_blocks_unsafe_names() {
        assert_eq!(sanitize_asset_filename("עיטור כתר.png"), "עיטור_כתר.png");
        assert_eq!(sanitize_asset_filename("ornament-1.svg"), "ornament-1.svg");
        assert_eq!(sanitize_asset_filename("../evil/שער.svg"), "שער.svg");
        assert!(sanitize_asset_filename("CON.png").starts_with("asset_"));
    }
}
