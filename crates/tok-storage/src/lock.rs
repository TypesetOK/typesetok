//! Advisory lock-file guard for `.tok` packages preventing concurrent multi-window overwrites.

use crate::error::StorageError;
use std::fs::{self, OpenOptions};
use std::io::Write;
use std::path::{Path, PathBuf};

/// Returns the lockfile path paired with `tok_path` (e.g. `book.tok` -> `book.tok.lock`).
pub fn lock_path_for(tok_path: &Path) -> PathBuf {
    let mut os = tok_path.as_os_str().to_os_string();
    os.push(".lock");
    PathBuf::from(os)
}

/// Compares two lockfile paths robustly across Windows casing/separators and symlinks.
pub fn same_lock_path(a: &Path, b: &Path) -> bool {
    if a == b {
        return true;
    }
    if let (Ok(ca), Ok(cb)) = (fs::canonicalize(a), fs::canonicalize(b)) {
        return ca == cb;
    }
    #[cfg(windows)]
    {
        let na = a.to_string_lossy().replace('/', "\\").to_lowercase();
        let nb = b.to_string_lossy().replace('/', "\\").to_lowercase();
        na == nb
    }
    #[cfg(not(windows))]
    {
        false
    }
}

fn parse_lock_pid(content: &str) -> Option<u32> {
    content.lines().find_map(|line| {
        line.trim()
            .strip_prefix("pid=")
            .and_then(|v| v.trim().parse::<u32>().ok())
    })
}

fn is_process_alive(pid: u32) -> bool {
    if pid == 0 {
        return false;
    }
    #[cfg(unix)]
    {
        std::process::Command::new("kill")
            .args(["-0", &pid.to_string()])
            .stdout(std::process::Stdio::null())
            .stderr(std::process::Stdio::null())
            .status()
            .is_ok_and(|s| s.success())
    }
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        let needle = format!("\"{pid}\"");
        std::process::Command::new("tasklist")
            .args(["/FI", &format!("PID eq {pid}"), "/FO", "CSV", "/NH"])
            .creation_flags(CREATE_NO_WINDOW)
            .output()
            .is_ok_and(|out| {
                out.status.success() && String::from_utf8_lossy(&out.stdout).contains(&needle)
            })
    }
    #[cfg(not(any(unix, windows)))]
    {
        true
    }
}

fn try_create_lock(lock_path: &Path) -> Result<TokFileLock, std::io::Error> {
    let mut file = OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(lock_path)?;
    let info = format!(
        "pid={}\ntimestamp={}\n",
        std::process::id(),
        crate::atomic::utc_timestamp_now()
    );
    let _ = file.write_all(info.as_bytes());
    let _ = file.sync_all();
    Ok(TokFileLock {
        lock_path: lock_path.to_path_buf(),
    })
}

/// Exclusive lock handle for a `.tok` document file. Removed automatically on drop.
#[derive(Debug)]
pub struct TokFileLock {
    lock_path: PathBuf,
}

impl TokFileLock {
    /// Attempts to acquire an exclusive lockfile for `tok_path`.
    /// Reclaims stale lockfiles left behind by terminated processes.
    /// Returns [`StorageError::FileLocked`] if a live process/window holds the lock.
    pub fn acquire(tok_path: impl AsRef<Path>) -> Result<Self, StorageError> {
        let tok_path = tok_path.as_ref();
        let lock_path = lock_path_for(tok_path);
        if let Some(parent) = lock_path.parent() {
            if !parent.as_os_str().is_empty() {
                fs::create_dir_all(parent)?;
            }
        }

        match try_create_lock(&lock_path) {
            Ok(lock) => Ok(lock),
            Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => {
                let raw = fs::read_to_string(&lock_path).unwrap_or_default();
                if let Some(pid) = parse_lock_pid(&raw) {
                    if pid != std::process::id() && !is_process_alive(pid) {
                        let _ = fs::remove_file(&lock_path);
                        if let Ok(lock) = try_create_lock(&lock_path) {
                            return Ok(lock);
                        }
                    }
                }
                let holder = if raw.trim().is_empty() {
                    "unknown".to_string()
                } else {
                    raw.trim().replace('\n', ", ")
                };
                Err(StorageError::FileLocked {
                    path: tok_path.display().to_string(),
                    holder,
                })
            }
            Err(e) => Err(StorageError::Io(e)),
        }
    }

    /// Checks whether a lockfile currently exists for `tok_path`.
    pub fn is_locked(tok_path: impl AsRef<Path>) -> bool {
        lock_path_for(tok_path.as_ref()).exists()
    }

    /// Returns the lockfile path on disk.
    pub fn path(&self) -> &Path {
        &self.lock_path
    }

    /// Explicitly releases the lockfile (also executed automatically on `Drop`).
    pub fn release(self) {
        drop(self);
    }
}

impl Drop for TokFileLock {
    fn drop(&mut self) {
        let _ = fs::remove_file(&self.lock_path);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn tok_file_lock_prevents_concurrent_acquire_and_releases_on_drop() {
        let dir = tempfile::tempdir().unwrap();
        let tok_path = dir.path().join("book.tok");
        assert!(!TokFileLock::is_locked(&tok_path));

        let lock1 = TokFileLock::acquire(&tok_path).expect("First lock must succeed");
        assert!(TokFileLock::is_locked(&tok_path));
        assert!(matches!(
            TokFileLock::acquire(&tok_path),
            Err(StorageError::FileLocked { .. })
        ));

        drop(lock1);
        assert!(!TokFileLock::is_locked(&tok_path));
        let _lock2 = TokFileLock::acquire(&tok_path).expect("Re-acquire after drop must succeed");
    }

    #[test]
    fn tok_file_lock_reclaims_stale_dead_pid_lock() {
        let dir = tempfile::tempdir().unwrap();
        let tok_path = dir.path().join("stale.tok");
        let lock_path = lock_path_for(&tok_path);
        fs::write(&lock_path, "pid=99999999\ntimestamp=2025-01-01T00:00:00Z\n").unwrap();

        let lock = TokFileLock::acquire(&tok_path).expect("Stale lock must be reclaimed");
        assert!(lock.path().exists());
        let contents = fs::read_to_string(lock.path()).unwrap();
        assert!(contents.contains(&format!("pid={}", std::process::id())));
    }
}
