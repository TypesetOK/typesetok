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

/// Exclusive lock handle for a `.tok` document file. Removed automatically on drop.
#[derive(Debug)]
pub struct TokFileLock {
    lock_path: PathBuf,
}

impl TokFileLock {
    /// Attempts to acquire an exclusive lockfile for `tok_path`.
    /// Returns [`StorageError::FileLocked`] if another process/window holds the lock.
    pub fn acquire(tok_path: impl AsRef<Path>) -> Result<Self, StorageError> {
        let tok_path = tok_path.as_ref();
        let lock_path = lock_path_for(tok_path);
        if let Some(parent) = lock_path.parent() {
            if !parent.as_os_str().is_empty() {
                fs::create_dir_all(parent)?;
            }
        }

        match OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&lock_path)
        {
            Ok(mut file) => {
                let info = format!(
                    "pid={}\ntimestamp={}\n",
                    std::process::id(),
                    crate::atomic::utc_timestamp_now()
                );
                let _ = file.write_all(info.as_bytes());
                let _ = file.sync_all();
                Ok(Self { lock_path })
            }
            Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => {
                let holder = fs::read_to_string(&lock_path)
                    .unwrap_or_else(|_| "unknown".to_string())
                    .trim()
                    .replace('\n', ", ");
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
}
