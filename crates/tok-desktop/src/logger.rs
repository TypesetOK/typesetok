use serde::{Deserialize, Serialize};
use std::fs::{self, OpenOptions};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Mutex;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

const DEFAULT_RETENTION_DAYS: u64 = 14;
const MAX_DAILY_LOG_BYTES: u64 = 10 * 1024 * 1024;
const SESSION_LOCK_FILE: &str = "session_active.lock";
const LAST_CRASH_FILE: &str = "last_crash.json";

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StartupHealthReport {
    pub had_unexpected_exit: bool,
    pub kind: String,
    pub summary: String,
    pub timestamp: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
struct SessionMarker {
    pid: u32,
    started_at: String,
    version: String,
}

/// Daily rotating file logger for the Tauri desktop shell.
pub struct TokLogger {
    logs_dir: PathBuf,
    retention_days: AtomicU64,
    write_lock: Mutex<()>,
}

impl TokLogger {
    pub fn new(user_data_dir: &Path) -> Self {
        let logs_dir = user_data_dir.join("logs");
        let _ = fs::create_dir_all(&logs_dir);
        Self {
            logs_dir,
            retention_days: AtomicU64::new(DEFAULT_RETENTION_DAYS),
            write_lock: Mutex::new(()),
        }
    }

    pub fn logs_dir(&self) -> &Path {
        &self.logs_dir
    }

    pub fn set_retention_days(&self, days: u64) {
        if days > 0 {
            self.retention_days.store(days, Ordering::SeqCst);
        }
    }

    fn current_date_ymd() -> (i32, u32, u32, u32, u32, u32) {
        let secs = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_secs())
            .unwrap_or(0);
        // Civil-from-days algorithm (UTC)
        let days = (secs / 86_400) as i64;
        let rem = secs % 86_400;
        let hour = (rem / 3600) as u32;
        let min = ((rem % 3600) / 60) as u32;
        let sec = (rem % 60) as u32;

        let z = days + 719_468;
        let era = if z >= 0 { z } else { z - 146_096 } / 146_097;
        let doe = (z - era * 146_097) as u64;
        let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
        let y = (yoe as i64) + era * 400;
        let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
        let mp = (5 * doy + 2) / 153;
        let d = (doy - (153 * mp + 2) / 5 + 1) as u32;
        let m = (if mp < 10 { mp + 3 } else { mp - 9 }) as u32;
        let year = (y + if m <= 2 { 1 } else { 0 }) as i32;
        (year, m, d, hour, min, sec)
    }

    fn today_log_file(&self) -> PathBuf {
        let (y, m, d, _, _, _) = Self::current_date_ymd();
        self.logs_dir.join(format!("tok-{y:04}-{m:02}-{d:02}.log"))
    }

    pub fn log(&self, level: &str, message: &str) {
        let (y, mo, d, h, mi, s) = Self::current_date_ymd();
        let line = format!("[{y:04}-{mo:02}-{d:02} {h:02}:{mi:02}:{s:02}] [{level}] {message}\n");
        let _guard = match self.write_lock.lock() {
            Ok(g) => g,
            Err(_) => return,
        };
        let _ = fs::create_dir_all(&self.logs_dir);
        let log_path = self.today_log_file();
        if let Ok(meta) = fs::metadata(&log_path) {
            if meta.len() >= MAX_DAILY_LOG_BYTES {
                let rotated = log_path.with_extension("log.1");
                let _ = fs::remove_file(&rotated);
                let _ = fs::rename(&log_path, &rotated);
            }
        }
        if let Ok(mut file) = OpenOptions::new().create(true).append(true).open(&log_path) {
            let _ = file.write_all(line.as_bytes());
        }
    }

    pub fn info(&self, message: &str) {
        self.log("INFO", message);
    }

    pub fn warn(&self, message: &str) {
        self.log("WARN", message);
    }

    pub fn error(&self, message: &str) {
        self.log("ERROR", message);
    }

    /// Registers this logger as the global `log` crate backend so `log::info!`, `log::warn!`,
    /// `log::error!`, and `log::debug!` from all engine crates are persisted to the daily log.
    pub fn install_global(self_arc: std::sync::Arc<Self>) {
        struct GlobalBridge(std::sync::Arc<TokLogger>);
        impl log::Log for GlobalBridge {
            fn enabled(&self, metadata: &log::Metadata<'_>) -> bool {
                metadata.level() <= log::Level::Info
            }
            fn log(&self, record: &log::Record<'_>) {
                if !self.enabled(record.metadata()) {
                    return;
                }
                let lvl = match record.level() {
                    log::Level::Error => "ERROR",
                    log::Level::Warn => "WARN",
                    log::Level::Info => "INFO",
                    log::Level::Debug => "DEBUG",
                    log::Level::Trace => "TRACE",
                };
                self.0
                    .log(lvl, &format!("[{}] {}", record.target(), record.args()));
            }
            fn flush(&self) {}
        }
        let _ = log::set_boxed_logger(Box::new(GlobalBridge(self_arc)));
        log::set_max_level(log::LevelFilter::Info);
    }

    fn current_timestamp_string() -> String {
        let (y, mo, d, h, mi, s) = Self::current_date_ymd();
        format!("{y:04}-{mo:02}-{d:02}T{h:02}:{mi:02}:{s:02}Z")
    }

    /// Checks whether the previous session crashed or closed unexpectedly, then
    /// writes a fresh session marker for the current process.
    pub fn check_and_mark_session_start(
        &self,
        user_data_dir: &Path,
        version: &str,
    ) -> Option<StartupHealthReport> {
        let crash_path = user_data_dir.join(LAST_CRASH_FILE);
        let lock_path = user_data_dir.join(SESSION_LOCK_FILE);

        let mut report: Option<StartupHealthReport> = None;

        if crash_path.exists() {
            if let Ok(raw) = fs::read_to_string(&crash_path) {
                if let Ok(parsed) = serde_json::from_str::<StartupHealthReport>(&raw) {
                    self.error(&format!(
                        "Detected crash from previous session: {}",
                        parsed.summary
                    ));
                    report = Some(parsed);
                } else {
                    self.error("Detected unreadable crash marker from previous session");
                    report = Some(StartupHealthReport {
                        had_unexpected_exit: true,
                        kind: "panic".to_string(),
                        summary: raw.lines().next().unwrap_or("Unknown crash").to_string(),
                        timestamp: Self::current_timestamp_string(),
                    });
                }
            }
            let _ = fs::remove_file(&crash_path);
            let _ = fs::remove_file(&lock_path);
        } else if lock_path.exists() {
            let prev_ts = fs::read_to_string(&lock_path)
                .ok()
                .and_then(|raw| serde_json::from_str::<SessionMarker>(&raw).ok())
                .map(|m| m.started_at)
                .unwrap_or_else(Self::current_timestamp_string);
            self.warn(&format!(
                "Detected unexpected closure of previous session (started at {prev_ts})"
            ));
            report = Some(StartupHealthReport {
                had_unexpected_exit: true,
                kind: "unexpected_exit".to_string(),
                summary: format!("Previous session started at {prev_ts} did not close cleanly"),
                timestamp: prev_ts,
            });
        }

        let marker = SessionMarker {
            pid: std::process::id(),
            started_at: Self::current_timestamp_string(),
            version: version.to_string(),
        };
        let _ = fs::create_dir_all(user_data_dir);
        if let Ok(json) = serde_json::to_string(&marker) {
            let _ = fs::write(&lock_path, json);
        }

        report
    }

    /// Removes the active session marker when the application shuts down cleanly.
    pub fn mark_clean_exit(&self, user_data_dir: &Path) {
        let lock_path = user_data_dir.join(SESSION_LOCK_FILE);
        let _ = fs::remove_file(&lock_path);
    }

    /// Writes a panic entry to the daily log and persists a crash marker for the next launch.
    pub fn record_panic(&self, user_data_dir: &Path, summary: &str) {
        let ts = Self::current_timestamp_string();
        self.log("PANIC", summary);
        let report = StartupHealthReport {
            had_unexpected_exit: true,
            kind: "panic".to_string(),
            summary: summary.to_string(),
            timestamp: ts,
        };
        let crash_path = user_data_dir.join(LAST_CRASH_FILE);
        if let Ok(json) = serde_json::to_string_pretty(&report) {
            let _ = fs::write(&crash_path, json);
        }
    }

    /// Builds a single plain-text diagnostic snapshot suitable for clipboard copy.
    pub fn build_diagnostic_log_text(&self, version: &str, limit: usize) -> String {
        let header = format!(
            "TypesetOK Diagnostic Log\nVersion: {version}\nOS: {} ({})\nGenerated: {}\n{}\n",
            std::env::consts::OS,
            std::env::consts::ARCH,
            Self::current_timestamp_string(),
            "-".repeat(48)
        );
        let lines = self.get_recent_logs(limit);
        if lines.is_empty() {
            format!("{header}[No log entries]\n")
        } else {
            format!("{header}{}\n", lines.join("\n"))
        }
    }

    fn read_tail_lines(path: &Path, max_lines: usize) -> Vec<String> {
        use std::io::{Read, Seek, SeekFrom};
        const CHUNK_SIZE: u64 = 64 * 1024;
        let Ok(mut file) = fs::File::open(path) else {
            return Vec::new();
        };
        let Ok(len) = file.metadata().map(|m| m.len()) else {
            return Vec::new();
        };
        if len == 0 || max_lines == 0 {
            return Vec::new();
        }
        let mut pos = len;
        let mut buf = Vec::new();
        let mut newline_count = 0usize;
        while pos > 0 && newline_count <= max_lines {
            let read_len = CHUNK_SIZE.min(pos);
            pos -= read_len;
            if file.seek(SeekFrom::Start(pos)).is_err() {
                break;
            }
            let mut chunk = vec![0u8; read_len as usize];
            if file.read_exact(&mut chunk).is_err() {
                break;
            }
            newline_count += chunk.iter().filter(|&&b| b == b'\n').count();
            chunk.extend_from_slice(&buf);
            buf = chunk;
        }
        let text = String::from_utf8_lossy(&buf);
        let mut lines: Vec<String> = text.lines().map(|l| l.to_string()).collect();
        if lines.len() > max_lines {
            let skip = lines.len() - max_lines;
            lines.drain(0..skip);
        }
        lines
    }

    pub fn get_recent_logs(&self, limit: usize) -> Vec<String> {
        let mut files: Vec<PathBuf> = fs::read_dir(&self.logs_dir)
            .ok()
            .into_iter()
            .flatten()
            .filter_map(|e| e.ok().map(|x| x.path()))
            .filter(|p| {
                p.is_file()
                    && p.extension()
                        .and_then(|s| s.to_str())
                        .is_some_and(|ext| ext.eq_ignore_ascii_case("log"))
            })
            .collect();
        files.sort();

        let mut lines = Vec::new();
        for path in files.into_iter().rev() {
            let remaining = limit.saturating_sub(lines.len());
            if remaining == 0 {
                break;
            }
            let mut file_lines = Self::read_tail_lines(&path, remaining);
            file_lines.reverse();
            for line in file_lines {
                lines.push(line);
                if lines.len() >= limit {
                    lines.reverse();
                    return lines;
                }
            }
        }
        lines.reverse();
        lines
    }

    pub fn clean_old_logs(&self, days: Option<u64>) -> usize {
        let keep_days = days
            .filter(|&d| d > 0)
            .unwrap_or_else(|| self.retention_days.load(Ordering::SeqCst));
        let cutoff = SystemTime::now()
            .checked_sub(Duration::from_secs(keep_days.saturating_mul(86_400)))
            .unwrap_or(UNIX_EPOCH);

        let mut removed = 0usize;
        if let Ok(entries) = fs::read_dir(&self.logs_dir) {
            for entry in entries.flatten() {
                let path = entry.path();
                if !path.is_file() {
                    continue;
                }
                if path
                    .extension()
                    .and_then(|s| s.to_str())
                    .is_none_or(|e| !e.eq_ignore_ascii_case("log"))
                {
                    continue;
                }
                if let Ok(meta) = entry.metadata() {
                    if let Ok(modified) = meta.modified() {
                        if modified < cutoff && fs::remove_file(&path).is_ok() {
                            removed += 1;
                        }
                    }
                }
            }
        }
        removed
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn logger_writes_reads_and_ignores_non_log_files_on_cleanup() {
        let dir = std::env::temp_dir().join(format!("tok_logger_test_{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        let logger = TokLogger::new(&dir);

        logger.info("hello world");
        logger.warn("warning msg");
        logger.error("error msg");

        let recent = logger.get_recent_logs(2);
        assert_eq!(recent.len(), 2);
        assert!(recent[0].contains("[WARN] warning msg"));
        assert!(recent[1].contains("[ERROR] error msg"));

        // Non-.log files must never be removed by clean_old_logs
        let keep_file = logger.logs_dir().join("notes.txt");
        fs::write(&keep_file, "keep").unwrap();
        let removed = logger.clean_old_logs(Some(1));
        assert_eq!(removed, 0);
        assert!(keep_file.exists());

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn session_marker_detects_unclean_exit_and_panic() {
        let dir = std::env::temp_dir().join(format!("tok_health_test_{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        let logger = TokLogger::new(&dir);

        // First launch has no prior marker
        assert!(logger
            .check_and_mark_session_start(&dir, "0.61.1")
            .is_none());
        assert!(dir.join(SESSION_LOCK_FILE).exists());

        // Simulating an unclean exit (marker still exists on next launch)
        let unclean = logger.check_and_mark_session_start(&dir, "0.61.1");
        assert!(unclean.is_some());
        assert_eq!(unclean.unwrap().kind, "unexpected_exit");

        // Clean exit removes marker
        logger.mark_clean_exit(&dir);
        assert!(!dir.join(SESSION_LOCK_FILE).exists());
        assert!(logger
            .check_and_mark_session_start(&dir, "0.61.1")
            .is_none());

        // Panic marker takes precedence
        logger.record_panic(&dir, "boom at main.rs:42");
        let crash = logger.check_and_mark_session_start(&dir, "0.61.1");
        assert!(crash.is_some());
        let crash = crash.unwrap();
        assert_eq!(crash.kind, "panic");
        assert!(crash.summary.contains("boom at main.rs:42"));

        // Diagnostic text includes version and PANIC line
        let diag = logger.build_diagnostic_log_text("0.61.1", 50);
        assert!(diag.contains("Version: 0.61.1"));
        assert!(diag.contains("[PANIC] boom at main.rs:42"));

        logger.mark_clean_exit(&dir);
        let _ = fs::remove_dir_all(&dir);
    }
}
