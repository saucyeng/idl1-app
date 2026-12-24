# DRAFT: phone workflows and where each one lives

**Status:** Isaac agreed the layout 2026-12-23. Built on branch `phone-tabs`: the tabs, one menu per
screen, Data, the ride, Bikes. Not built: Chat, the Device screen's changes, and §5. The mockup shows it:
https://claude.ai/artifact/PNUnyqXmGdqoe5m47nsFZA

The method: list every job a rider does, then give every function the app has
today exactly one home on the phone. A function with no home would later be
squeezed in wherever there was room, which is how a clean layout gets cluttered.
§4 is that check, and it covers every Tauri command in the app.

## 1. Rules that keep it clean

1. **Every action belongs to one thing.** The things are the logger, a ride, a
   run, a track, a bike, a chat, a workbook and a workbook section. An action is
   found on its thing and nowhere else, except through Chat (rule 4).
2. **A screen shows at most two big buttons.** They are the core routine for that
   thing. Everything else is in the thing's ⋯ menu, which is always top right.
3. **Work the app can do alone gets no button.** Importing, finding laps, naming
   the track, indexing and syncing happen by themselves and show as one status
   line. A button appears only when one of them fails.
4. **Chat can do what any ⋯ menu can**, because the agent's tools are the same
   commands. It is the shortcut, never the only way: every ⋯ menu works with no
   internet. Chat asks before it deletes anything or changes a logger setting.
5. **A new function goes in a ⋯ menu first.** It earns a big button by being used
   on most rides, and replaces one of the two that are there.

## 2. Tabs

| Tab | Shows | Opens |
| --- | --- | --- |
| Device | The logger: ready or not, record, add a note | ⋯ logger settings, files, firmware |
| Data | Rides, Tracks and Bikes, with new rides at the top | A ride, track or bike |
| Chat | The conversation | Workbook sections it changed |
| Workbook | Reports | One workbook, to read or edit |

Settings is a gear at the top right of each tab's first screen. It holds only
what is set once: profile, units, sync, library, AI account, theme, updates.

The app opens on Device while a logger is connected and no ride is waiting, on
Data when a ride is waiting, and otherwise on the tab last used.

## 3. Jobs

"Offline" means no internet. The logger's own WiFi and Bluetooth do not count as
internet, and joining the logger's WiFi may cut the phone's: a question sent
during a download has to wait like any other.

### At the trail

| Job | Path | Offline | Today |
| --- | --- | --- | --- |
| Is the logger ready? | Device: one line each for GPS, sensors, storage, battery | Yes | Built |
| Start and stop recording | Device, big button | Yes | Built |
| Note a setup change between runs | Device, Add note | Yes | Built (Notes sheet) |
| Get the ride off the logger | Data, Download at the top. Imports itself | Yes | Built, partly on Device |
| Say how it went | The ride form slides up as the download starts | Yes | Built |
| How did that run go? | The ride: its runs, then Open workbook | Yes | Built, too many steps |
| Ask about it | The ride, Ask about it | Waits | New |

### At home

| Job | Path | Offline | Today |
| --- | --- | --- | --- |
| Read the report | Workbook | Yes | Built |
| Ask a follow-up | "Ask about this" on a section | Waits | New |
| Compare runs from different days | Track: its runs across rides, tick, Compare | Yes | Engine built 2026-12-22, no screen |
| Add a chart, table or maths | Workbook, Edit, Add | Yes | Built, desktop-shaped |
| Fix a bad run (ignore, out lap) | The run's menu | Yes | Ignore built |
| Fix a track or its gates | Track, ⋯ | Yes | Built, desktop-shaped |
| Work out travel and forces | By itself on the desktop, and the result syncs to the phone. In the ride's ⋯ for one run (force model spec §13: a whole ride is slow on a phone, whose path is the NPU network) | Yes | Built |
| Share a report | Workbook, ⋯ | Yes | Built for desktop |
| Add a video, export an overlay | Ride, ⋯ and Workbook, ⋯ | Yes | Hidden on Android |
| Send a ride to Strava (FIT) | Ride, ⋯ | Yes | Hidden on Android |
| Move rides between phone and desktop | By itself on the same WiFi; Send to… in ride ⋯ | Yes | Built |

### Now and then

| Job | Path | Offline | Today |
| --- | --- | --- | --- |
| Add or change a bike | Data, Bikes | Yes | Only inside Simulate |
| See or change the setup | Bike: setup now, its log | Yes | Notes sheet only |
| Try geometry or gearing | Data, Bikes: Try a change makes a variant, Simulate runs it | Yes | Built, stage is desktop-shaped |
| Change channels, rates, heart rate | Device, ⋯ | Yes | Built |
| Update the logger's firmware | Device, ⋯, and a line when one is out | Needs download | Built, in Settings |
| Bring in someone else's file | Data, ⋯ on the Rides list | Yes | Built |
| Free up space, repair the library | Settings, Library | Yes | Built, in Data |
| Pair a computer | Settings, Sync | Same WiFi | Built |

## 4. Every function's home

Checked by script against the `#[tauri::command]` list on 2026-12-22. "Itself"
means the app runs it with no control.

| Home | Commands |
| --- | --- |
| Device | ble_connect ble_scan bluetooth_state request_bluetooth_on connect_device disconnect_device device_control device_status link_kick link_pair link_record link_watch |
| Device ⋯ | pull_config push_config preview_channel_registry power_off_device list_device_files list_recent_device_files firmware_catalog push_firmware confirm_firmware ota_state |
| Device, Add note | save_bike_log_entry |
| Data, new rides | download_file download_files cancel_wifi_transfer ride_summary attach_bike_log bike_for_name |
| Data, Rides ⋯ | import_file list_importers scan_folder |
| Ride | list_sessions get_session list_laps fetch_session_fixes save_session_metadata suggest_venue |
| Ride ⋯ | export_sessions_fit link_video unlink_video match_videos set_video_offset reestimate_video_offset solve_physics cancel_solve_physics set_session_start reimport_sessions sync_selection delete_session |
| Track | list_tracks get_track fetch_map_tile |
| Track ⋯ | save_track preview_track_runs rescan_tracks delete_track |
| Bike | list_bikes get_bike_log get_bike_parameters get_bike_photo create_bike |
| Bike ⋯ | set_bike_parameters set_bike_photo copy_bike read_geometry_table |
| Workbook | list_workbooks open_workbook read_workbook watch_workbook unwatch_workbook create_workbook |
| Workbook, Edit | save_workbook list_math_builtins read_workbook_reference |
| Workbook ⋯ | start_overlay_export push_overlay_frame finish_overlay_export cancel_overlay_export ffmpeg_info |
| Bike, Simulate | sim_kinematics sim_suspension run_drivetrain_sim get_sim_setup save_sim_setup |
| Settings | get_settings set_settings check_app_update engine_version list_profiles crash_reports dismiss_crash_reports share_crash_report |
| Settings, Sync | start_pairing pairing_link pair_with_link pair_peer unpair_peer set_peer_auto_sync set_sync_device_name peer_library sync_now sync_status |
| Settings, Library | get_data_dir set_data_dir move_data_dir verify_data_dir list_quarantine resolve_quarantine list_stale_sessions start_rebuild_job rebuild_catalog |
| Itself | eval_workbook_v2 eval_session_set cursor_readout open_readout read_readout close_readout fetch_fft_v2 fetch_gps_trace_meta fetch_gps_trace_v2 fetch_histogram fetch_host_channel_v2 fetch_raster_meta_v2 fetch_raster_v2 fetch_scatter fetch_seams fetch_tile physics_coverage inbox_status index_status start_index_job rebuild_status note_app_exiting |
| Desktop only | open_agent_terminal read_cli_reference |

## 5. Not in the app yet

- Chat, and the AI account in Settings.
- Runs of one track across rides, with Compare.
- Marking a run as an out or in lap by hand.
- Calibrating the bike's sensors. It exists only as `idl-rs bike calibrate`.
- Video and FIT export on Android.
- Sharing a report from Android.

## 6. Bikes and simulation are one thing

Isaac, 2026-12-23: the bike that is simulated is a variant of the bike that is ridden. So Bikes is
the third list in Data, a bike's variants sit under it, and Simulate opens from the bike or variant.
There is no separate simulation list. On the desktop Simulate keeps its own tab for now.

## 7. What keeps it this way

`PHONE_SCREENS` in `app/src/shell/menuModel.ts` names each screen's menu, and `NOT_IN_PHONE_MENUS`
gives a reason for every command in none of them. `menuModel.test.ts` fails when a command is in
neither or in both. It covers commands, not every button: the two-button rule is kept by review.
