//! Tauri app crate. Thin by design: registers the engine's commands, resolves
//! `<data>` once at startup (C4 §1), and — in later lanes — the mobile
//! plugins. Nothing else lives here.

use tauri::Manager;

/// The process's allocator: the system's, counting live heap bytes for the
/// memory budget and leaving a breadcrumb in the crash directory when an
/// allocation fails (evaluation-memory spec §4.2.H).
#[global_allocator]
static ALLOCATOR: idl1_bridge::crash::BreadcrumbAllocator = idl1_bridge::crash::BreadcrumbAllocator;

#[cfg(target_os = "android")]
mod mobile;

/// Builds the Tauri app with the engine's commands and runs it.
#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let builder = tauri::Builder::default();
    // BLE, the logger's WiFi network and the multicast lock (SPEC §14b).
    #[cfg(target_os = "android")]
    let builder = builder.plugin(mobile::device_plugin());
    builder
        .setup(|app| {
            let app_data_dir = app.path().app_data_dir()?;
            let app_config_dir = app.path().app_config_dir()?;
            // Crash reports first, so a panic anywhere after this point is
            // kept (C3 §3.13). Under the app-data dir, not <data>: a missing
            // data root must not lose them.
            let crash_dir = idl1_bridge::crash::dir_for(&app_data_dir);
            idl1_bridge::crash::install(crash_dir.clone(), app.package_info().version.to_string());
            // The Kotlin uncaught-exception handler writes nowhere until it
            // knows the directory, so tell it now rather than when the UI asks.
            #[cfg(target_os = "android")]
            {
                let dir = crash_dir.clone();
                tauri::async_runtime::spawn(async move { idl1_bridge::mobile::crash_setup(&dir).await });
            }
            app.manage(idl1_bridge::crash::CrashDir(crash_dir));
            // Two failure shapes, deliberately handled differently (C4 §1
            // "Missing root", ruling R196).
            //
            // `DataDirMissing` — the user's own override folder is gone (an
            // unplugged drive, a renamed directory). The library must not
            // open: no fallback to the platform default, which would show an
            // empty library and invite the user to re-import on top of it.
            // But the *window* must open, because the recovery ("Retry" /
            // "Choose folder") is UI. So the launch continues with the
            // library subsystems deliberately not started, and the frontend's
            // launch gate — which routes on `get_data_dir` rejecting with
            // `io` + `detail.reason == "missing_root"` — blocks every other
            // screen until the folder is back or a new one is chosen.
            //
            // Anything else is a genuine filesystem failure under the
            // platform default, with nothing to recover to: still a panic.
            let resolved = idl1_bridge::paths::resolve_data_dir(&app_data_dir, &app_config_dir);
            let missing_root = matches!(resolved, Err(idl1_bridge::paths::ResolveError::DataDirMissing { .. }));
            let data_dir = match resolved {
                Ok(dir) => dir,
                Err(idl1_bridge::paths::ResolveError::DataDirMissing { ref path, .. }) => {
                    eprintln!("data folder unavailable: {}", path.display());
                    // Managed so `get_data_dir` is callable at all — it is
                    // the very command the gate asks. It re-resolves and
                    // rejects with `missing_root` until the folder returns.
                    path.join("data")
                }
                Err(e) => panic!("resolving <data>: {e:?}"),
            };
            let agents_md_root = data_dir.clone();
            app.manage(idl1_bridge::state::DataDir(data_dir.clone()));
            app.manage(idl1_bridge::state::Hashes(std::sync::Arc::new(idl1_bridge::watcher::ExpectedHashSet::new())));
            app.manage(idl1_bridge::state::Watchers(std::sync::Mutex::new(std::collections::HashMap::new())));
            app.manage(idl1_bridge::state::Connections(std::sync::Mutex::new(std::collections::HashMap::new())));
            app.manage(idl1_bridge::state::WifiTransfers::default());
            app.manage(idl1_bridge::link::Links::default());
            // Decoded per-channel samples, LRU by bytes against a budget of
            // min(2 GiB, 25 % of physical RAM) read once here (ruling R203.2).
            // Every command that serves samples reads through it, so a
            // channel is decoded at most once while it stays resident.
            app.manage(idl1_bridge::session_cache::SessionCache::new());
            app.manage(idl1_bridge::readout::ReadoutStore::default());
            app.manage(idl1_bridge::commands::physics::PhysicsSolves::default());
            app.manage(idl1_bridge::commands::export::OverlayExports::default());
            // Ruling R221 item 1: every decode past ~200 ms reports itself as
            // the C3 §3.2 `decode_progress` event. Installed here, after the
            // cache is managed, because this is the only place an
            // `AppHandle` and the cache exist together; what the event is and
            // when it fires both live in `session_cache`.
            idl1_bridge::session_cache::install_progress_sink(&app.handle().clone());
            // C3 §3.2 `catalog_changed`: every committed change to the
            // library's index becomes one debounced event, so every list in
            // the app reloads from one place.
            idl1_bridge::catalog_events::install(&app.handle().clone());
            // The firmware/OTA state machine's current state (C3 §3.8, R198).
            // Managed unconditionally: it holds no data-root-dependent state,
            // and updating firmware is exactly the kind of thing a user may
            // want to do while the library is unavailable.
            app.manage(idl1_bridge::state::Ota::default());
            // The library-wide lap/track index job's live state (rulings
            // R207/R208.1). The job itself is started by the frontend
            // (`start_index_job`) on launch and by `rebuild_catalog`; this
            // only holds its progress so a chip mounting mid-run can read it.
            app.manage(idl1_bridge::state::IndexJob::default());
            app.manage(idl1_bridge::state::RebuildJob::default());
            // The running `eval_session_set` call per workbook, so a newer
            // call supersedes it at a member boundary (session-sets spec §5.2).
            app.manage(idl1_bridge::commands::session_set::SetRuns::default());

            // `<data>/inbox` (C4 §2, ruling R191): scanned once now, watched
            // while the app runs. Desktop only — the module does not exist
            // on mobile, where `inbox_status` answers
            // `unsupported_platform`. A failure to create or watch the
            // folder is not fatal: every other import path still works, so
            // this one is logged by leaving the state unmanaged rather than
            // panicking the launch.
            #[cfg(not(any(target_os = "android", target_os = "ios")))]
            if !missing_root {
                match idl1_bridge::inbox::InboxState::start(&data_dir) {
                    Ok(inbox) => {
                        app.manage(inbox);
                    }
                    Err(e) => eprintln!("inbox unavailable: {e}"),
                }
            }

            // `peers.json`/`identity.json` live outside `<data>` (PLAN §8
            // Q7, ruling R105) so neither ever syncs. A failure here is the
            // same launch-time condition as `resolve_data_dir`'s above — in
            // particular a corrupt `identity.json` must never be papered
            // over with a freshly minted id, which would orphan every
            // existing pairing (ruling R105).
            //
            // Not started at all when the data root is missing: sync would
            // write a library into a folder the user never chose.
            if !missing_root {
                let peers_path = app_config_dir.join("peers.json");
                let identity_path = app_config_dir.join("identity.json");
                let sync_state = tauri::async_runtime::block_on(idl1_bridge::state::SyncState::start(
                    app.handle().clone(),
                    data_dir,
                    peers_path,
                    identity_path,
                ))
                .unwrap_or_else(|e| panic!("starting sync: {e:?}"));
                app.manage(sync_state);
            }
            // `<data>/AGENTS.md` (ruling R222 item 4): written on first
            // launch and rewritten when the app version changes, so an
            // agent started by "Ask an agent" always finds a description
            // of the library it is actually looking at. Not started when
            // the data root is missing -- writing a file into a folder the
            // user never chose is exactly what the launch gate exists to
            // prevent. A failure is logged, never fatal: the library opens
            // fine without it.
            if !missing_root {
                let version = app.package_info().version.to_string();
                idl1_bridge::commands::docs::ensure_agents_md_at_launch(&agents_md_root, &version);
            }

            // Updater (ruling R231): registered only when the app was built
            // with a real signing pubkey and is not the dev identifier. The
            // schema has no `plugins.updater.active` switch (checked against
            // the plugin's `Config` deserializer, which has no such field),
            // so both guards live here instead: `tauri.dev.conf.json` sets
            // `identifier` to `com.saucyeng.idl1.dev`, and the placeholder
            // pubkey means no keypair has been generated yet. Either one
            // disables registration; the frontend checker (`updateState.ts`)
            // treats a missing plugin as "never available" rather than an
            // error, so nothing crashes when it isn't registered. Desktop
            // only: the plugin is not a dependency on Android.
            #[cfg(not(any(target_os = "android", target_os = "ios")))]
            register_updater(app)?;

            Ok(())
        })
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_shell::init())
        .plugin(tauri_plugin_process::init())
        // `library.revealFolder` (ruling R244/R249): `revealItemInDir` from
        // the frontend's already-declared `@tauri-apps/plugin-opener`.
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_deep_link::init())
        // Linked video playback (C3 §3.12, video spec §10 item 5): `<video src>`
        // loads `idl1-video://<sha256>` (built by `ipc/video.ts` `videoUrl`); the
        // handler in `idl1-bridge` serves the blob with `Range` support, off the
        // main thread (R201). No video bytes cross IPC. `csp` is null in
        // `tauri.conf.json`, so `media-src` needs no entry.
        .register_asynchronous_uri_scheme_protocol("idl1-video", idl1_bridge::video::video_protocol)
        .invoke_handler(idl1_bridge::handler())
        .build(tauri::generate_context!())
        .expect("error while building idl1")
        .run(|app, event| {
            // A normal exit removes the "running" marker, so the next launch
            // reports only a run that died: an out-of-memory abort leaves no
            // panic to hook (evaluation memory spec §4.2). Exits through an
            // update or restart skip this event; the next launch recognises
            // those by the version change and reports nothing.
            if let tauri::RunEvent::Exit = event {
                // A panic from here on is shutdown noise (crash::note_exiting).
                idl1_bridge::crash::note_exiting();
                if let Some(dir) = app.try_state::<idl1_bridge::crash::CrashDir>() {
                    idl1_bridge::crash::mark_clean_exit(&dir.0);
                }
            }
        });
}

/// Registers the updater plugin unless this is a dev build or the pubkey is
/// still the placeholder (ruling R231; see the call site in `run`).
#[cfg(not(any(target_os = "android", target_os = "ios")))]
fn register_updater(app: &mut tauri::App) -> tauri::Result<()> {
    let is_dev_identifier = app.config().identifier.ends_with(".dev");
    let updater_pubkey = app
        .config()
        .plugins
        .0
        .get("updater")
        .and_then(|v| v.get("pubkey"))
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string();
    let pubkey_is_placeholder = updater_pubkey == "REPLACE_WITH_PUBKEY" || updater_pubkey.is_empty();
    if is_dev_identifier || pubkey_is_placeholder {
        eprintln!(
            "updater: checks disabled ({})",
            if is_dev_identifier { "dev build" } else { "pubkey is a placeholder" }
        );
    } else {
        app.handle().plugin(tauri_plugin_updater::Builder::new().build())?;
    }
    Ok(())
}
