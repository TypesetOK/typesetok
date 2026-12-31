#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod agent_api;
mod ai;
mod ai_ir;
mod ai_tools;
mod assets;
mod commands;
mod fonts;
mod jumplist;
mod logger;
mod otzaria;
mod plugins;
mod state;
mod translator;
mod updater;

use logger::TokLogger;
use plugins::PluginSystem;
use state::{
    detect_system_language, read_install_registry, resolve_projects_dir, resolve_user_data_dir,
    trace_memory, trace_milestone, AppState, BootstrapPayload, PathPolicy, SettingsStore,
    SUPPORTED_CAPABILITIES,
};
use std::env;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use tauri::webview::PageLoadEvent;
use tauri::{Emitter, Manager, WebviewUrl, WebviewWindowBuilder, WindowEvent};
use tok_engine_service::WorkspaceSession;

fn find_startup_file_arg() -> Option<String> {
    env::args().skip(1).find(|arg| {
        if arg.starts_with('-') {
            return false;
        }
        let p = PathBuf::from(arg);
        p.extension()
            .and_then(|s| s.to_str())
            .is_some_and(|ext| ext.eq_ignore_ascii_case("tok"))
            || p.is_file()
    })
}

fn find_startup_action_arg() -> Option<String> {
    env::args()
        .skip(1)
        .find_map(|arg| jumplist::parse_jump_action_arg(&arg))
}

fn initial_window_bg(
    settings: &std::collections::BTreeMap<String, String>,
) -> tauri::window::Color {
    let is_dark = settings
        .get("tok_theme_settings")
        .and_then(|raw| serde_json::from_str::<serde_json::Value>(raw).ok())
        .and_then(|v| {
            v.get("paletteId")
                .and_then(|p| p.as_str())
                .map(|s| s.to_string())
        })
        .is_some_and(|p| p == "dark" || p == "midnight" || p == "obsidian");
    if is_dark {
        tauri::window::Color(0x18, 0x16, 0x13, 255)
    } else {
        tauri::window::Color(0xF4, 0xEF, 0xE4, 255)
    }
}

fn build_init_script(bootstrap: &BootstrapPayload, trace_enabled: bool) -> String {
    let bootstrap_json = serde_json::to_string(bootstrap).unwrap_or_else(|_| "{}".to_string());
    let mut script = format!("window.__TOK_BOOTSTRAP__ = {bootstrap_json};\n");
    if trace_enabled {
        script.push_str(
            r#"
(function () {
  var reported = false;
  function reportTimings() {
    if (reported) return;
    reported = true;
    requestAnimationFrame(function () {
      setTimeout(function () {
        try {
          var o = performance.timeOrigin;
          var at = function (n) {
            var e = performance.getEntriesByName(n)[0];
            return e ? o + e.startTime : null;
          };
          var nav = performance.getEntriesByType('navigation')[0] || {};
          var timings = {
            navStart: o,
            htmlLoaded: o + (nav.responseEnd || 0),
            scriptStart: at('tok-script-start'),
            dclStart: o + (nav.domContentLoadedEventStart || 0),
            uiBuilt: at('tok-ui-built'),
            domContentLoaded: o + (nav.domContentLoadedEventEnd || 0),
            fcp: at('first-contentful-paint')
          };
          if (window.__TAURI_INTERNALS__ && window.__TAURI_INTERNALS__.invoke) {
            window.__TAURI_INTERNALS__.invoke('tok_report_startup_trace', { timings: timings });
          }
        } catch (_) {}
      }, 0);
    });
  }
  if (document.readyState === 'complete') {
    reportTimings();
  } else {
    window.addEventListener('load', reportTimings, { once: true });
  }
})();
"#,
        );
    }
    script
}

fn main() {
    let trace_mode = env::var("TOK_STARTUP_TRACE")
        .ok()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());
    let trace_enabled = trace_mode.is_some();

    let shown_once = Arc::new(std::sync::atomic::AtomicBool::new(false));
    let shown_once_page = Arc::clone(&shown_once);

    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, args, _cwd| {
            let action_arg = args
                .iter()
                .skip(1)
                .find_map(|arg| jumplist::parse_jump_action_arg(arg));
            if let Some(action) = action_arg {
                let _ = app.emit_to(
                    "main",
                    "tok:event",
                    serde_json::json!({ "type": "jump-action", "action": action }),
                );
            } else if let Some(file_arg) = args.iter().skip(1).find(|arg| {
                if arg.starts_with('-') {
                    return false;
                }
                let p = PathBuf::from(arg);
                p.extension()
                    .and_then(|s| s.to_str())
                    .is_some_and(|ext| ext.eq_ignore_ascii_case("tok"))
                    || p.is_file()
            }) {
                if let Some(state) = app.try_state::<AppState>() {
                    if let Ok(mut paths) = state.paths.lock() {
                        paths.authorize_path(&PathBuf::from(file_arg));
                    }
                }
                let _ = app.emit_to("main", "tok:open-file", file_arg.clone());
            }
            if let Some(win) = app.get_webview_window("main") {
                let _ = win.unminimize();
                let _ = win.show();
                let _ = win.set_focus();
            }
        }))
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .register_asynchronous_uri_scheme_protocol("tok-asset", assets::handle_tok_asset_protocol)
        .setup(move |app| {
            trace_milestone(trace_enabled, "app-ready", None);

            let app_data_fallback = app.path().app_data_dir().ok();
            let docs_fallback = app.path().document_dir().ok();

            let user_data_dir = resolve_user_data_dir(app_data_fallback);
            let _ = std::fs::create_dir_all(&user_data_dir);

            let reg_info = read_install_registry();
            let default_language = Some(
                reg_info
                    .language
                    .clone()
                    .unwrap_or_else(|| detect_system_language().to_string()),
            );
            let projects_dir =
                resolve_projects_dir(reg_info.projects_dir.as_deref(), docs_fallback);

            let settings_path = user_data_dir.join("settings.json");
            let settings_store = SettingsStore::load(settings_path);
            let settings_snapshot = settings_store.redacted_snapshot();

            let startup_file = find_startup_file_arg();
            let startup_action = if startup_file.is_none() {
                find_startup_action_arg()
            } else {
                None
            };
            let mut path_policy = PathPolicy::new(projects_dir);
            if let Some(ref sf) = startup_file {
                path_policy.authorize_path(&PathBuf::from(sf));
            }
            // Re-authorize valid existing `.tok` files from recent projects (including USB/external drives)
            if let Some(recent_raw) = settings_snapshot.get("tok_recent_projects") {
                if let Ok(items) = serde_json::from_str::<Vec<serde_json::Value>>(recent_raw) {
                    for item in items {
                        if let Some(p_str) = item.get("path").and_then(|v| v.as_str()) {
                            let trimmed = p_str.trim();
                            if !trimmed.is_empty()
                                && !trimmed.contains('\0')
                                && !trimmed.starts_with(r"\\")
                                && !trimmed.starts_with("//")
                            {
                                let p = PathBuf::from(trimmed);
                                if p.is_file()
                                    && p.extension()
                                        .and_then(|e| e.to_str())
                                        .is_some_and(|e| e.eq_ignore_ascii_case("tok"))
                                {
                                    path_policy.authorize_path(&p);
                                }
                            }
                        }
                    }
                }
            }

            jumplist::refresh_jump_list_async(settings_snapshot.clone(), default_language.clone());

            let bootstrap = BootstrapPayload {
                platform: "tauri",
                install_language: default_language.clone(),
                startup_file: startup_file.clone(),
                startup_action: startup_action.clone(),
                settings: settings_snapshot,
                capabilities: SUPPORTED_CAPABILITIES.to_vec(),
            };
            let init_script = build_init_script(&bootstrap, trace_enabled);

            let logger = Arc::new(TokLogger::new(&user_data_dir));
            let _ = logger.clean_old_logs(None);
            TokLogger::install_global(Arc::clone(&logger));
            let startup_health =
                logger.check_and_mark_session_start(&user_data_dir, env!("CARGO_PKG_VERSION"));
            {
                let panic_logger = Arc::clone(&logger);
                let panic_dir = user_data_dir.clone();
                let prev_hook = std::panic::take_hook();
                std::panic::set_hook(Box::new(move |info| {
                    let msg = if let Some(s) = info.payload().downcast_ref::<&str>() {
                        (*s).to_string()
                    } else if let Some(s) = info.payload().downcast_ref::<String>() {
                        s.clone()
                    } else {
                        "Unknown panic payload".to_string()
                    };
                    let loc = info
                        .location()
                        .map(|l| format!("{}:{}:{}", l.file(), l.line(), l.column()))
                        .unwrap_or_else(|| "unknown location".to_string());
                    panic_logger.record_panic(&panic_dir, &format!("{msg} ({loc})"));
                    prev_hook(info);
                }));
            }
            logger.info("TypesetOK Tauri shell starting");
            let plugin_system = PluginSystem::load(&user_data_dir);

            let session_arc = Arc::new(Mutex::new(WorkspaceSession::new()));
            let settings_arc = Arc::new(Mutex::new(settings_store));
            SettingsStore::spawn_flusher(Arc::clone(&settings_arc));
            let agent_api = agent_api::AgentApiServer::default();
            let _ = agent_api.sync_with_settings(&settings_arc, &session_arc, app.handle().clone());

            let state = AppState {
                session: session_arc,
                settings: settings_arc,
                paths: Mutex::new(path_policy),
                plugins: Arc::new(Mutex::new(plugin_system)),
                logger,
                startup_health: Mutex::new(startup_health),
                agent_api,
                ai_cancels: Mutex::new(std::collections::HashMap::new()),
                is_dirty: AtomicBool::new(false),
                latest_typeset_seq: Arc::new(std::sync::atomic::AtomicU64::new(0)),
                startup_file,
                startup_action,
                install_language: default_language,
                user_data_dir: user_data_dir.clone(),
                fonts_dir: user_data_dir.join("fonts"),
                draft_recovery_path: user_data_dir.join("draft_recovery.json"),
                active_file_lock: Mutex::new(None),
                trace_mode: trace_mode.clone(),
                latest_pdf_preview: Mutex::new(None),
            };
            app.manage(state);
            trace_milestone(trace_enabled, "session-ready", None);

            let webview_data_dir = user_data_dir.join("EBWebView");
            let _ = std::fs::create_dir_all(&webview_data_dir);

            let bg_color = initial_window_bg(&bootstrap.settings);
            trace_milestone(trace_enabled, "before-win-build", None);

            const MAX_WEBVIEW_ATTEMPTS: usize = 6;
            let mut build_err: Option<tauri::Error> = None;
            for attempt in 1..=MAX_WEBVIEW_ATTEMPTS {
                let win_builder =
                    WebviewWindowBuilder::new(app, "main", WebviewUrl::App("index.html".into()))
                        .title("TypesetOK")
                        .inner_size(1440.0, 900.0)
                        .min_inner_size(1024.0, 700.0)
                        .decorations(false)
                        .shadow(true)
                        .maximized(true)
                        .visible(true)
                        .background_color(bg_color)
                        .data_directory(webview_data_dir.clone())
                        .initialization_script(&init_script);
                match win_builder.build() {
                    Ok(_) => {
                        build_err = None;
                        break;
                    }
                    Err(e) => {
                        let msg = e.to_string();
                        let is_busy = msg.contains("0x800700AA")
                            || msg.contains("800700aa")
                            || msg.to_ascii_lowercase().contains("resource is in use");
                        if is_busy && attempt < MAX_WEBVIEW_ATTEMPTS {
                            std::thread::sleep(std::time::Duration::from_millis(600 * attempt as u64));
                            build_err = Some(e);
                            continue;
                        }
                        build_err = Some(e);
                        break;
                    }
                }
            }
            if let Some(err) = build_err {
                #[cfg(windows)]
                {
                    use std::ffi::OsStr;
                    use std::os::windows::ffi::OsStrExt;
                    use windows_sys::Win32::UI::WindowsAndMessaging::{
                        MessageBoxW, MB_ICONERROR, MB_OK,
                    };
                    let title: Vec<u16> = OsStr::new("TypesetOK - WebView2 Error")
                        .encode_wide()
                        .chain(Some(0))
                        .collect();
                    let body_text = format!(
                        "Failed to initialize the TypesetOK window (WebView2).\n\n\
                         If TypesetOK was just closed or updated, wait a few seconds and try again.\n\n\
                         Details: {err}"
                    );
                    let body: Vec<u16> = OsStr::new(&body_text)
                        .encode_wide()
                        .chain(Some(0))
                        .collect();
                    unsafe {
                        MessageBoxW(
                            std::ptr::null_mut(),
                            body.as_ptr(),
                            title.as_ptr(),
                            MB_OK | MB_ICONERROR,
                        );
                    }
                }
                return Err(err.into());
            }
            trace_milestone(trace_enabled, "main-window-created", None);

            Ok(())
        })
        .on_page_load(move |webview, payload| {
            if webview.label() == "main"
                && payload.event() == PageLoadEvent::Finished
                && !shown_once_page.swap(true, std::sync::atomic::Ordering::SeqCst)
            {
                let app = webview.app_handle();
                let trace_enabled = app
                    .try_state::<AppState>()
                    .is_some_and(|s| s.trace_enabled());
                trace_milestone(trace_enabled, "main-ready-to-show", None);
                if let Some(win) = app.get_webview_window("main") {
                    let _ = win.set_focus();
                }
                trace_milestone(trace_enabled, "main-shown", None);
                trace_memory(trace_enabled, "rust-rss");
            }
        })
        .on_window_event(|window, event| {
            if window.label() != "main" {
                return;
            }
            if let WindowEvent::CloseRequested { api, .. } = event {
                let app = window.app_handle();
                let is_dirty = app
                    .try_state::<AppState>()
                    .is_some_and(|s| s.is_dirty.load(Ordering::SeqCst));
                if !is_dirty {
                    return;
                }
                api.prevent_close();
                // The confirmation is shown by the app itself (themed), not by a native Windows box.
                let _ = window.emit(
                    "tok:event",
                    serde_json::json!({ "type": "close-requested" }),
                );
            }
        })
        .invoke_handler(tauri::generate_handler![
            commands::tok_read_settings,
            commands::tok_set_setting,
            commands::tok_set_settings,
            commands::tok_remove_setting,
            commands::tok_get_app_info,
            commands::tok_get_projects_dir,
            commands::tok_get_startup_file,
            commands::tok_get_startup_action,
            commands::tok_open_external,
            commands::tok_close_window,
            commands::tok_minimize_window,
            commands::tok_maximize_window,
            commands::tok_is_maximized,
            commands::tok_quit_app,
            commands::tok_set_dirty,
            commands::tok_show_open_dialog,
            commands::tok_show_import_dialog,
            commands::tok_show_import_many_dialog,
            commands::tok_show_import_folder_dialog,
            commands::tok_scan_import_folder,
            commands::tok_show_save_dialog,
            commands::tok_open_document,
            commands::tok_save_document,
            commands::tok_close_document,
            commands::tok_print_document,
            commands::tok_get_path_volume_info,
            commands::tok_resolve_recent_document,
            commands::tok_rename_document_file,
            commands::tok_read_import_file,
            commands::tok_decompress_raw,
            commands::tok_typeset_document,
            commands::tok_apply_transaction,
            commands::tok_undo,
            commands::tok_redo,
            commands::tok_can_undo_redo,
            commands::tok_render_pdf,
            commands::tok_render_pdf_preview,
            commands::tok_render_html,
            commands::tok_run_preflight,
            commands::tok_save_draft_recovery,
            commands::tok_load_draft_recovery,
            commands::tok_clear_draft_recovery,
            commands::tok_get_plugins,
            commands::tok_list_prepress_plugins,
            commands::tok_run_prepress_plugins,
            commands::tok_reload_plugins,
            commands::tok_toggle_plugin,
            commands::tok_open_plugins_folder,
            commands::tok_get_plugin_system_status,
            commands::tok_set_plugin_safe_mode,
            commands::tok_inspect_font,
            commands::tok_install_font,
            commands::tok_list_user_fonts,
            commands::tok_list_system_fonts,
            commands::tok_get_recent_logs,
            commands::tok_open_logs_folder,
            commands::tok_clean_old_logs,
            commands::tok_set_log_retention,
            commands::tok_get_startup_health,
            commands::tok_acknowledge_startup_health,
            commands::tok_log_client_error,
            commands::tok_get_diagnostic_log_text,
            commands::tok_get_system_report,
            commands::tok_check_for_updates,
            commands::tok_open_release_url,
            commands::tok_download_update,
            commands::tok_apply_update,
            commands::tok_start_updater_window,
            commands::tok_inspect_offline_update,
            commands::tok_scan_usb_updates,
            commands::tok_configure_heading_numbering,
            commands::tok_reorder_heading,
            commands::tok_insert_heading,
            commands::tok_delete_heading,
            commands::tok_recalculate_heading_numbers,
            commands::tok_insert_dedication_section,
            commands::tok_insert_divider_section,
            commands::tok_generate_toc,
            commands::tok_insert_toc_section,
            commands::tok_generate_indexes,
            commands::tok_insert_index_appendix,
            commands::tok_apply_preflight_waivers,
            commands::tok_list_local_ornaments,
            commands::tok_import_local_ornament,
            commands::tok_import_image_asset,
            commands::tok_import_docx_file,
            commands::tok_proofread_sacred_text,
            commands::tok_build_nikud_font,
            commands::tok_vocalize_text,
            commands::tok_strip_nikud,
            commands::tok_vocalize_word_candidates,
            commands::tok_translate_get_config,
            commands::tok_translate_test_connection,
            commands::tok_translate_text,
            commands::tok_translate_paragraphs,
            commands::tok_translate_docx_file,
            commands::tok_translate_pdf_file,
            commands::tok_otzaria_get_status,
            commands::tok_otzaria_open_link,
            commands::tok_otzaria_resolve_ref,
            commands::tok_otzaria_browse_portable,
            commands::tok_otzaria_verify_document,
            commands::tok_zayit_get_status,
            commands::tok_ai_get_config,
            commands::tok_ai_test_connection,
            commands::tok_ai_run_task,
            commands::tok_ai_get_capabilities,
            commands::tok_ai_validate_ir,
            commands::tok_ai_plan_commands,
            commands::tok_ai_run_task_stream,
            commands::tok_ai_plan_commands_stream,
            commands::tok_ai_run_tool,
            commands::tok_ai_cancel,
            commands::tok_agent_api_get_status,
            commands::tok_agent_api_configure,
            commands::tok_agent_api_rotate_token,
            commands::tok_agent_api_update_snapshot,
            commands::tok_agent_api_respond_write_approval,
            commands::tok_agent_api_revoke_approval,
            commands::tok_agent_api_get_audit_log,
            commands::tok_visual_diff_documents,
            commands::tok_export_epub3,
            commands::tok_run_offline_ocr,
            commands::tok_send_command,
            commands::tok_report_startup_trace,
            commands::analyze_page_layout,
        ])
        .build(tauri::generate_context!())
        .expect("error while building TypesetOK Tauri application")
        .run(|app_handle, event| {
            if matches!(event, tauri::RunEvent::Exit) {
                if let Some(state) = app_handle.try_state::<AppState>() {
                    if let Ok(mut s) = state.settings.lock() {
                        let _ = s.flush_if_dirty();
                    }
                    if let Ok(mut lock_guard) = state.active_file_lock.lock() {
                        *lock_guard = None;
                    }
                    state.logger.mark_clean_exit(&state.user_data_dir);
                }
            }
        });
}
