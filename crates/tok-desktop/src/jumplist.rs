use serde::Deserialize;
use std::collections::{BTreeMap, HashSet};
use std::path::Path;

pub const MAX_JUMPLIST_RECENT_FILES: usize = 5;

const ALLOWED_JUMP_ACTIONS: &[&str] = &["new-document", "open-file", "nakdan", "open-welcome"];

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct JumpListRecentEntry {
    pub name: String,
    pub path: String,
}

#[derive(Debug, Deserialize)]
struct StoredRecentProject {
    name: Option<String>,
    path: Option<String>,
}

/// Parses `--action=<id>` command-line arguments emitted by Windows Jump List tasks.
pub fn parse_jump_action_arg(arg: &str) -> Option<String> {
    let raw = arg.strip_prefix("--action=")?;
    let trimmed = raw.trim();
    if ALLOWED_JUMP_ACTIONS.contains(&trimmed) {
        Some(trimmed.to_string())
    } else {
        None
    }
}

/// Resolves the UI language (`"he"` or `"en"`) for Jump List labels.
pub fn resolve_jump_list_language(
    settings: &BTreeMap<String, String>,
    install_lang: Option<&str>,
) -> &'static str {
    for key in ["tok_lang", "tok_language", "language"] {
        if let Some(val) = settings.get(key) {
            let norm = val.trim().to_ascii_lowercase();
            if norm == "en" {
                return "en";
            }
            if norm == "he" {
                return "he";
            }
        }
    }
    if let Some(lang) = install_lang {
        let norm = lang.trim().to_ascii_lowercase();
        if norm == "he" {
            return "he";
        }
        if norm == "en" {
            return "en";
        }
    }
    "en"
}

fn is_demo_or_phantom(name: &str, path: &str) -> bool {
    let p_lower = path.to_ascii_lowercase();
    let n_lower = name.to_ascii_lowercase();
    if path.trim().is_empty() || (!path.contains('/') && !path.contains('\\')) {
        return true;
    }
    p_lower.contains("tok_demo")
        || p_lower.contains("\\demo")
        || p_lower.contains("/demo")
        || n_lower.starts_with("demo")
        || name.starts_with("דמו")
}

fn extract_curated_recent_files_with_exists(
    settings: &BTreeMap<String, String>,
    exists_fn: impl Fn(&Path) -> bool,
) -> Vec<JumpListRecentEntry> {
    let Some(raw_json) = settings.get("tok_recent_projects") else {
        return Vec::new();
    };
    let Ok(items) = serde_json::from_str::<Vec<StoredRecentProject>>(raw_json) else {
        return Vec::new();
    };

    let mut seen = HashSet::new();
    let mut out = Vec::new();

    for item in items {
        let Some(raw_path) = item.path.map(|s| s.trim().to_string()) else {
            continue;
        };
        if raw_path.is_empty() {
            continue;
        }
        let path_obj = Path::new(&raw_path);
        if !exists_fn(path_obj) {
            continue;
        }
        let fallback_name = path_obj
            .file_stem()
            .and_then(|s| s.to_str())
            .filter(|s| !s.is_empty())
            .unwrap_or("Document")
            .to_string();
        let display_name = item
            .name
            .map(|n| n.trim().trim_end_matches(".tok").to_string())
            .filter(|n| !n.is_empty())
            .unwrap_or(fallback_name);

        if is_demo_or_phantom(&display_name, &raw_path) {
            continue;
        }

        let dedup_key = raw_path.replace('/', "\\").to_ascii_lowercase();
        if !seen.insert(dedup_key) {
            continue;
        }

        out.push(JumpListRecentEntry {
            name: display_name,
            path: raw_path,
        });
        if out.len() >= MAX_JUMPLIST_RECENT_FILES {
            break;
        }
    }

    out
}

/// Extracts up to `MAX_JUMPLIST_RECENT_FILES` (5) valid, deduplicated existing files
/// from `tok_recent_projects`.
pub fn extract_curated_recent_files(
    settings: &BTreeMap<String, String>,
) -> Vec<JumpListRecentEntry> {
    extract_curated_recent_files_with_exists(settings, |p| p.is_file())
}

/// Asynchronously updates the Windows Taskbar Jump List so right-clicking the taskbar icon shows:
/// - A curated history of at most 5 valid existing recent files (replacing Windows' auto list)
/// - Quick task shortcuts (New Document, Open Document, Auto-Nakdan, All Projects)
#[cfg(windows)]
pub fn refresh_jump_list_async(
    settings_snapshot: BTreeMap<String, String>,
    install_lang: Option<String>,
) {
    std::thread::spawn(move || {
        let _ = update_windows_jump_list(&settings_snapshot, install_lang.as_deref());
    });
}

#[cfg(not(windows))]
pub fn refresh_jump_list_async(
    _settings_snapshot: BTreeMap<String, String>,
    _install_lang: Option<String>,
) {
}

#[cfg(windows)]
struct ComApartmentGuard;

#[cfg(windows)]
impl Drop for ComApartmentGuard {
    fn drop(&mut self) {
        unsafe {
            windows::Win32::System::Com::CoUninitialize();
        }
    }
}

#[cfg(windows)]
fn build_shell_link(
    exe_path: &str,
    exe_dir: Option<&str>,
    args: &str,
    title: &str,
    description: &str,
) -> windows::core::Result<windows::Win32::UI::Shell::IShellLinkW> {
    use windows::core::{Interface, HSTRING};
    use windows::Win32::Storage::EnhancedStorage::PKEY_Title;
    use windows::Win32::System::Com::StructuredStorage::PROPVARIANT;
    use windows::Win32::System::Com::{CoCreateInstance, CLSCTX_INPROC_SERVER};
    use windows::Win32::UI::Shell::PropertiesSystem::IPropertyStore;
    use windows::Win32::UI::Shell::{IShellLinkW, ShellLink};

    unsafe {
        let link: IShellLinkW = CoCreateInstance(&ShellLink, None, CLSCTX_INPROC_SERVER)?;
        link.SetPath(&HSTRING::from(exe_path))?;
        link.SetArguments(&HSTRING::from(args))?;
        if let Some(dir) = exe_dir {
            link.SetWorkingDirectory(&HSTRING::from(dir))?;
        }
        link.SetIconLocation(&HSTRING::from(exe_path), 0)?;
        link.SetDescription(&HSTRING::from(description))?;

        let prop_store: IPropertyStore = link.cast()?;
        let pv_title = PROPVARIANT::from(title);
        prop_store.SetValue(&PKEY_Title, &pv_title)?;
        prop_store.Commit()?;

        Ok(link)
    }
}

#[cfg(windows)]
fn collect_removed_paths(
    removed: &windows::Win32::UI::Shell::Common::IObjectArray,
) -> HashSet<String> {
    use windows::Win32::UI::Shell::IShellLinkW;

    let mut set = HashSet::new();
    unsafe {
        let Ok(count) = removed.GetCount() else {
            return set;
        };
        for i in 0..count {
            if let Ok(link) = removed.GetAt::<IShellLinkW>(i) {
                let mut buf = [0u16; 1024];
                if link.GetArguments(&mut buf).is_ok() {
                    let end = buf.iter().position(|&c| c == 0).unwrap_or(buf.len());
                    let arg_str = String::from_utf16_lossy(&buf[..end]);
                    let trimmed = arg_str.trim().trim_matches('"');
                    if !trimmed.is_empty() {
                        set.insert(trimmed.replace('/', "\\").to_ascii_lowercase());
                    }
                }
            }
        }
    }
    set
}

#[cfg(windows)]
fn update_windows_jump_list(
    settings: &BTreeMap<String, String>,
    install_lang: Option<&str>,
) -> windows::core::Result<()> {
    use windows::core::{Interface, HSTRING};
    use windows::Win32::System::Com::{
        CoCreateInstance, CoInitializeEx, CLSCTX_INPROC_SERVER, COINIT_APARTMENTTHREADED,
    };
    use windows::Win32::UI::Shell::Common::{IObjectArray, IObjectCollection};
    use windows::Win32::UI::Shell::{
        DestinationList, EnumerableObjectCollection, ICustomDestinationList,
    };

    let exe_buf = match std::env::current_exe() {
        Ok(p) => p,
        Err(_) => return Ok(()),
    };
    let exe_path = exe_buf.to_string_lossy().into_owned();
    let exe_dir = exe_buf.parent().map(|p| p.to_string_lossy().into_owned());
    let lang = resolve_jump_list_language(settings, install_lang);

    unsafe {
        let _com_guard = if CoInitializeEx(None, COINIT_APARTMENTTHREADED).is_ok() {
            Some(ComApartmentGuard)
        } else {
            None
        };

        let dest_list: ICustomDestinationList =
            CoCreateInstance(&DestinationList, None, CLSCTX_INPROC_SERVER)?;

        let mut min_slots: u32 = 0;
        let removed: IObjectArray = dest_list.BeginList(&mut min_slots)?;
        let removed_paths = collect_removed_paths(&removed);

        let build_result: windows::core::Result<()> = (|| {
            let max_recent = if min_slots > 0 {
                (min_slots as usize).min(MAX_JUMPLIST_RECENT_FILES)
            } else {
                MAX_JUMPLIST_RECENT_FILES
            };

            let recent: Vec<JumpListRecentEntry> = extract_curated_recent_files(settings)
                .into_iter()
                .filter(|item| {
                    !removed_paths.contains(&item.path.replace('/', "\\").to_ascii_lowercase())
                })
                .take(max_recent)
                .collect();

            if !recent.is_empty() {
                let recent_col: IObjectCollection =
                    CoCreateInstance(&EnumerableObjectCollection, None, CLSCTX_INPROC_SERVER)?;
                for entry in &recent {
                    let quoted_args = format!("\"{}\"", entry.path);
                    let link = build_shell_link(
                        &exe_path,
                        exe_dir.as_deref(),
                        &quoted_args,
                        &entry.name,
                        &entry.path,
                    )?;
                    recent_col.AddObject(&link)?;
                }
                let category_title = if lang == "en" {
                    "Recent Documents"
                } else {
                    "מסמכים אחרונים"
                };
                let recent_arr: IObjectArray = recent_col.cast()?;
                dest_list.AppendCategory(&HSTRING::from(category_title), &recent_arr)?;
            }

            let tasks_col: IObjectCollection =
                CoCreateInstance(&EnumerableObjectCollection, None, CLSCTX_INPROC_SERVER)?;

            let tasks: &[(&str, &str, &str)] = if lang == "en" {
                &[
                    (
                        "--action=new-document",
                        "New Document...",
                        "Start a new book or document in TypesetOK",
                    ),
                    (
                        "--action=open-file",
                        "Open Document...",
                        "Browse and open an existing .tok project",
                    ),
                    (
                        "--action=nakdan",
                        "Auto-Nakdan",
                        "Open the offline Hebrew & Lashon HaKodesh vocalizer",
                    ),
                    (
                        "--action=open-welcome",
                        "All Projects",
                        "Open the TypesetOK Home & Projects shelf",
                    ),
                ]
            } else {
                &[
                    (
                        "--action=new-document",
                        "מסמך חדש...",
                        "יצירת ספר או מסמך חדש ב-TypesetOK",
                    ),
                    (
                        "--action=open-file",
                        "פתיחת מסמך...",
                        "בחירה ופתיחה של פרויקט .tok קיים",
                    ),
                    (
                        "--action=nakdan",
                        "נקדן אוטומטי",
                        "פתיחת הנקדן האוטומטי ללשון הקודש ועברית",
                    ),
                    (
                        "--action=open-welcome",
                        "כל הפרויקטים",
                        "פתיחת מסך הבית ומדף הפרויקטים",
                    ),
                ]
            };

            for &(args, title, desc) in tasks {
                let link = build_shell_link(&exe_path, exe_dir.as_deref(), args, title, desc)?;
                tasks_col.AddObject(&link)?;
            }

            let tasks_arr: IObjectArray = tasks_col.cast()?;
            dest_list.AddUserTasks(&tasks_arr)?;
            dest_list.CommitList()?;
            Ok(())
        })();

        if let Err(err) = build_result {
            let _ = dest_list.AbortList();
            return Err(err);
        }
    }

    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn curated_recent_files_caps_at_five_and_skips_missing_and_dups() {
        let mut settings = BTreeMap::new();
        let list = serde_json::json!([
            { "name": "Demo Project", "path": "C:\\tok_demo\\demo.tok" },
            { "name": "Missing", "path": "C:\\Books\\missing.tok" },
            { "name": "Book 1.tok", "path": "C:\\Books\\b1.tok" },
            { "name": "Book 1 dup", "path": "c:/books/b1.tok" },
            { "name": "Book 2.tok", "path": "C:\\Books\\b2.tok" },
            { "name": "Book 3.tok", "path": "C:\\Books\\b3.tok" },
            { "name": "Book 4.tok", "path": "C:\\Books\\b4.tok" },
            { "name": "Book 5.tok", "path": "C:\\Books\\b5.tok" },
            { "name": "Book 6.tok", "path": "C:\\Books\\b6.tok" },
        ]);
        settings.insert("tok_recent_projects".to_string(), list.to_string());

        let result = extract_curated_recent_files_with_exists(&settings, |p| {
            let s = p.to_string_lossy();
            !s.contains("missing")
        });

        assert_eq!(result.len(), 5);
        assert_eq!(result[0].name, "Book 1");
        assert_eq!(result[4].name, "Book 5");
    }

    #[test]
    fn parses_only_allowed_jump_actions() {
        assert_eq!(
            parse_jump_action_arg("--action=new-document").as_deref(),
            Some("new-document")
        );
        assert_eq!(
            parse_jump_action_arg("--action=nakdan").as_deref(),
            Some("nakdan")
        );
        assert_eq!(parse_jump_action_arg("--action=evil"), None);
        assert_eq!(parse_jump_action_arg("C:\\Books\\book.tok"), None);
    }

    #[test]
    fn resolves_jump_list_language_from_tok_lang_then_default_en() {
        let mut settings = BTreeMap::new();
        assert_eq!(resolve_jump_list_language(&settings, None), "en");
        assert_eq!(resolve_jump_list_language(&settings, Some("he")), "he");
        assert_eq!(resolve_jump_list_language(&settings, Some("fr")), "en");

        settings.insert("tok_lang".to_string(), "en".to_string());
        assert_eq!(resolve_jump_list_language(&settings, Some("he")), "en");

        settings.insert("tok_lang".to_string(), "he".to_string());
        assert_eq!(resolve_jump_list_language(&settings, Some("en")), "he");
    }
}
