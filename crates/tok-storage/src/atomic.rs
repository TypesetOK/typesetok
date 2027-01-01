//! Crash-safe file replacement shared by `.tok` and `.tokbook` saves.

use crate::error::StorageError;
use std::fs::{self, File};
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

/// Writes `dest` atomically: the content goes to a temporary file in the same
/// directory, is flushed to disk, and then replaces `dest` with a single
/// rename. Readers see either the old or the new file, never a partial one,
/// and no other file next to `dest` is touched.
///
/// `write` receives the temporary file and must return it once done (so
/// wrappers such as `ZipWriter` can hand it back after finishing).
fn backup_path_for(dest: &Path, suffix: &str) -> PathBuf {
    let mut os = dest.as_os_str().to_os_string();
    os.push(suffix);
    PathBuf::from(os)
}

fn write_temp_and_replace<F>(dest: &Path, create_backup: bool, write: F) -> Result<(), StorageError>
where
    F: FnOnce(File) -> Result<File, StorageError>,
{
    let parent = match dest.parent() {
        Some(p) if !p.as_os_str().is_empty() => p.to_path_buf(),
        _ => PathBuf::from("."),
    };
    fs::create_dir_all(&parent)?;

    let file_name = dest
        .file_name()
        .and_then(|n| n.to_str())
        .ok_or_else(|| StorageError::AtomicSaveFailed(format!("invalid path {:?}", dest)))?;
    let tmp_path = parent.join(format!(".{}.tmp_{}", file_name, tok_core::id::Ulid::new()));

    let written = File::create(&tmp_path)
        .map_err(StorageError::from)
        .and_then(write)
        .and_then(|file| {
            file.sync_all()?;
            Ok(())
        });
    if let Err(e) = written {
        let _ = fs::remove_file(&tmp_path);
        return Err(e);
    }

    // Rotate backups only after the new payload is fully written and synced to disk,
    // using `<dest>.bak` / `<dest>.bak.1` so unrelated sibling `<stem>.bak` files are
    // never overwritten and `.tok`/`.tokbook` backups cannot collide.
    if create_backup && dest.exists() {
        let bak1 = backup_path_for(dest, ".bak");
        let bak2 = backup_path_for(dest, ".bak.1");
        let tmp_bak = parent.join(format!(
            ".{}.bak_tmp_{}",
            file_name,
            tok_core::id::Ulid::new()
        ));
        if let Err(e) = fs::copy(dest, &tmp_bak).and_then(|_| {
            fs::OpenOptions::new()
                .write(true)
                .open(&tmp_bak)
                .and_then(|f| f.sync_all())?;
            Ok(())
        }) {
            let _ = fs::remove_file(&tmp_bak);
            let _ = fs::remove_file(&tmp_path);
            return Err(StorageError::Io(e));
        }
        if bak1.exists() {
            let _ = fs::rename(&bak1, &bak2);
        }
        if let Err(e) = fs::rename(&tmp_bak, &bak1) {
            let _ = fs::remove_file(&tmp_bak);
            let _ = fs::remove_file(&tmp_path);
            return Err(StorageError::AtomicSaveFailed(e.to_string()));
        }
    }

    // `fs::rename` replaces an existing destination atomically on every
    // supported platform (MoveFileExW with MOVEFILE_REPLACE_EXISTING on Windows).
    // Retry briefly on Windows sharing/AV locks before failing.
    let max_attempts = if cfg!(windows) { 5 } else { 1 };
    let mut last_err = None;
    for attempt in 0..max_attempts {
        match fs::rename(&tmp_path, dest) {
            Ok(()) => {
                last_err = None;
                break;
            }
            Err(e) => {
                let retryable = cfg!(windows)
                    && (e.kind() == std::io::ErrorKind::PermissionDenied
                        || matches!(e.raw_os_error(), Some(5 | 32 | 33)));
                if retryable && attempt + 1 < max_attempts {
                    std::thread::sleep(std::time::Duration::from_millis(25 * (attempt as u64 + 1)));
                    last_err = Some(e);
                    continue;
                }
                last_err = Some(e);
                break;
            }
        }
    }
    if let Some(e) = last_err {
        let _ = fs::remove_file(&tmp_path);
        return Err(StorageError::AtomicSaveFailed(e.to_string()));
    }

    // Persist the directory entry too (best effort; not supported on Windows).
    #[cfg(unix)]
    if let Ok(dir) = File::open(&parent) {
        let _ = dir.sync_all();
    }

    Ok(())
}

pub(crate) fn write_atomic<F>(dest: &Path, write: F) -> Result<(), StorageError>
where
    F: FnOnce(File) -> Result<File, StorageError>,
{
    write_temp_and_replace(dest, false, write)
}

/// Writes `dest` atomically, optionally rotating the previous version into `<dest>.bak`
/// (and shifting any previous `.bak` to `.bak.1` for 2-generation rolling backup).
pub(crate) fn write_atomic_with_backup<F>(
    dest: &Path,
    create_backup: bool,
    write: F,
) -> Result<(), StorageError>
where
    F: FnOnce(File) -> Result<File, StorageError>,
{
    write_temp_and_replace(dest, create_backup, write)
}

/// Current UTC time as an RFC 3339 timestamp (`YYYY-MM-DDTHH:MM:SSZ`).
pub(crate) fn utc_timestamp_now() -> String {
    let secs = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);
    format_utc(secs)
}

pub(crate) fn format_utc(secs: u64) -> String {
    let days = (secs / 86_400) as i64;
    let rem = secs % 86_400;
    // Civil-from-days (Howard Hinnant's algorithm).
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z.rem_euclid(146_097);
    let yoe = (doe - doe / 1_460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let day = doy - (153 * mp + 2) / 5 + 1;
    let month = if mp < 10 { mp + 3 } else { mp - 9 };
    let year = yoe + era * 400 + i64::from(month <= 2);
    format!(
        "{:04}-{:02}-{:02}T{:02}:{:02}:{:02}Z",
        year,
        month,
        day,
        rem / 3_600,
        (rem / 60) % 60,
        rem % 60
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;

    #[test]
    fn formats_known_instants() {
        assert_eq!(format_utc(0), "1970-01-01T00:00:00Z");
        assert_eq!(format_utc(951_782_400), "2000-02-29T00:00:00Z");
        assert_eq!(format_utc(1_790_000_000), "2026-09-21T14:13:20Z");
    }

    #[test]
    fn replaces_existing_file_and_cleans_up() {
        let dir = tempfile::tempdir().unwrap();
        let dest = dir.path().join("out.bin");
        for content in [&b"first"[..], b"second"] {
            write_atomic(&dest, |mut f| {
                f.write_all(content)?;
                Ok(f)
            })
            .unwrap();
            assert_eq!(fs::read(&dest).unwrap(), content);
        }
        assert_eq!(fs::read_dir(dir.path()).unwrap().count(), 1);
    }

    #[test]
    fn failed_write_keeps_old_file_and_leaves_no_temp() {
        let dir = tempfile::tempdir().unwrap();
        let dest = dir.path().join("out.bin");
        fs::write(&dest, b"old").unwrap();
        let result = write_atomic(&dest, |_| {
            Err(StorageError::CorruptedPackage("boom".to_string()))
        });
        assert!(result.is_err());
        assert_eq!(fs::read(&dest).unwrap(), b"old");
        assert_eq!(fs::read_dir(dir.path()).unwrap().count(), 1);
    }

    #[test]
    fn backup_uses_full_filename_and_preserves_siblings() {
        let dir = tempfile::tempdir().unwrap();
        let dest = dir.path().join("book.tok");
        let sibling = dir.path().join("book.bak");
        fs::write(&sibling, b"unrelated").unwrap();

        for content in [&b"v1"[..], b"v2", b"v3"] {
            write_atomic_with_backup(&dest, true, |mut f| {
                f.write_all(content)?;
                Ok(f)
            })
            .unwrap();
        }

        assert_eq!(fs::read(&dest).unwrap(), b"v3");
        assert_eq!(fs::read(dir.path().join("book.tok.bak")).unwrap(), b"v2");
        assert_eq!(fs::read(dir.path().join("book.tok.bak.1")).unwrap(), b"v1");
        assert_eq!(fs::read(&sibling).unwrap(), b"unrelated");
        assert_eq!(fs::read_dir(dir.path()).unwrap().count(), 4);
    }

    #[test]
    fn failed_write_with_backup_preserves_existing_backups_and_dest() {
        let dir = tempfile::tempdir().unwrap();
        let dest = dir.path().join("book.tok");

        for content in [&b"v1"[..], b"v2", b"v3"] {
            write_atomic_with_backup(&dest, true, |mut f| {
                f.write_all(content)?;
                Ok(f)
            })
            .unwrap();
        }

        let result = write_atomic_with_backup(&dest, true, |_| {
            Err(StorageError::CorruptedPackage("disk full".to_string()))
        });
        assert!(result.is_err());
        assert_eq!(fs::read(&dest).unwrap(), b"v3");
        assert_eq!(fs::read(dir.path().join("book.tok.bak")).unwrap(), b"v2");
        assert_eq!(fs::read(dir.path().join("book.tok.bak.1")).unwrap(), b"v1");
        assert_eq!(fs::read_dir(dir.path()).unwrap().count(), 3);
    }
}
