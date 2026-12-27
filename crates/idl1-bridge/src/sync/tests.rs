use super::*;
use idl_library::sync::ids::{is_valid_id, IdClass};
use idl_rs::parse::test_buffers::{cat, frame, imu_payload, session_end, v3_registry_entry, Header};

/// One device: its owner and its server on the loopback interface.
struct Instance {
    dir: tempfile::TempDir,
    peers: Arc<Peers>,
    pairing: Arc<Mutex<PairingState>>,
    server: lan::SyncServer,
}

impl Instance {
    async fn start(name: &str) -> Self {
        let dir = tempfile::tempdir().unwrap();
        let data = dir.path().join("data");
        std::fs::create_dir_all(&data).unwrap();
        idl_library::catalog::open_catalog(&data.join("catalog.sqlite")).unwrap();
        let peers = Arc::new(Peers::load(data, dir.path().join("peers.json"), dir.path().join("identity.json")).unwrap());
        peers.rename(name).unwrap();
        let pairing = Arc::new(Mutex::new(PairingState::default()));
        let server = start_server(&peers, pairing.clone(), Ipv4Addr::LOCALHOST, 0).await.unwrap();
        Self { dir, peers, pairing, server }
    }

    fn id(&self) -> String {
        lock(&self.peers.identity).peer_id.clone()
    }

    fn sighting(&self) -> DiscoveredPeer {
        DiscoveredPeer { peer_id: self.id(), name: "as seen".to_string(), protocol_version: PROTOCOL_VERSION, addrs: vec![self.server.local_addr()] }
    }

    /// Pairs with `other`, using the code it offers.
    async fn pair_with(&self, other: &Instance) {
        let offer = lock(&other.pairing).offer(now_ms());
        self.peers.pair(&[other.server.local_addr()], offer.code).await.unwrap();
    }

    fn session_dir(&self, id: &str) -> PathBuf {
        self.peers.data_root.join("sessions").join(id)
    }

    /// Imports a one-sample logger file and returns its session id.
    fn import_ride(&self) -> String {
        let registry = [v3_registry_entry(0, 4, 800, 32.0 / 32768.0, 0.0, "IMU0_AccelX", "g")];
        let header = Header { schema_version: 3, imu_mask: 0x01, ..Default::default() }.build(&registry);
        let log = cat(&[header, frame(0x01, &imu_payload(0, 1_250, &[16_384])), session_end()]);
        idl_library::import::import_idl0(&self.peers.data_root, &log).unwrap().session_id
    }

    fn peer(&self, id: &str) -> PeerStatus {
        self.peers.peer_status(id).unwrap()
    }
}

fn paired(id: &str, rule: AutoSync) -> Peer {
    Peer { peer_id: id.to_string(), name: "Phone".to_string(), token: "t".to_string(), protocol_version: PROTOCOL_VERSION, paired_at_ms: 1, auto_sync: rule, addrs: Vec::new() }
}

/// An owner with `peer-1` paired and seen at `addr`.
fn owner_seeing(addr: SocketAddr) -> (tempfile::TempDir, Arc<Peers>) {
    let dir = tempfile::tempdir().unwrap();
    let peers = Peers::load(dir.path().join("data"), dir.path().join("peers.json"), dir.path().join("identity.json")).unwrap();
    peers.edit_pairings(|p| Ok(p.push(paired("peer-1", AutoSync::Off)))).unwrap();
    peers.seen(DiscoveredPeer { peer_id: "peer-1".to_string(), name: "Phone".to_string(), protocol_version: PROTOCOL_VERSION, addrs: vec![addr] });
    (dir, Arc::new(peers))
}

/// Accepts connections and never answers.
async fn silent_peer() -> SocketAddr {
    let listener = tokio::net::TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).await.unwrap();
    let addr = listener.local_addr().unwrap();
    tokio::spawn(async move {
        let mut held = Vec::new();
        while let Ok((stream, _)) = listener.accept().await {
            held.push(stream);
        }
    });
    addr
}

/// Polls `done` for up to 20 s.
async fn until(what: &str, done: impl Fn() -> bool) {
    for _ in 0..2_000 {
        if done() {
            return;
        }
        tokio::time::sleep(Duration::from_millis(10)).await;
    }
    panic!("never happened: {what}");
}

#[tokio::test]
async fn run_a_ride_pushed_from_the_phone_arrives_on_the_desktop_with_its_data_and_is_listed() {
    // Arrange
    let (phone, desktop) = (Instance::start("phone").await, Instance::start("desktop").await);
    phone.pair_with(&desktop).await;
    tokio::spawn(desktop.peers.clone().follow(None));
    let ride = phone.import_ride();
    let push = SyncSelection { direction: SyncDirection::Push, sessions: Some([ride.clone()].into()), workbooks: Some(BTreeSet::new()), absent_only: false };

    // Act
    let result = phone.peers.run(&desktop.id(), &push).await.unwrap();

    // Assert
    assert_eq!((result.failed_items, result.last_failure.as_deref(), result.sessions_updated), (0, None, 1));
    let data = |i: &Instance| std::fs::read(i.session_dir(&ride).join("data.parquet")).unwrap();
    assert_eq!(data(&phone), data(&desktop));
    let listed = || idl_library::catalog_read::list_sessions(&desktop.peers.data_root).unwrap().iter().any(|s| s.session_id == ride);
    until("the desktop lists the ride", listed).await;
    assert_eq!(phone.peer(&desktop.id()).state, PeerState::Idle);
    assert_eq!(phone.peer(&desktop.id()).last_result, Some(result));
}

#[tokio::test]
async fn pair_both_devices_list_each_other_and_keep_the_pairing_on_disk() {
    // Arrange
    let (phone, desktop) = (Instance::start("phone").await, Instance::start("desktop").await);

    // Act
    phone.pair_with(&desktop).await;

    // Assert
    assert_eq!(phone.peer(&desktop.id()).name, "desktop");
    assert_eq!(desktop.peer(&phone.id()).name, "phone");
    let saved = |i: &Instance| lan::load_peers(&i.dir.path().join("peers.json")).unwrap();
    assert_eq!(saved(&phone)[0].token, saved(&desktop)[0].token);
}

#[tokio::test]
async fn run_a_second_one_with_the_same_device_is_refused_and_cancel_ends_the_first() {
    // Arrange
    let (_dir, peers) = owner_seeing(silent_peer().await);
    let first = tokio::spawn({
        let peers = peers.clone();
        async move { peers.run("peer-1", &SyncSelection::everything()).await }
    });
    until("the sync starts", || peers.peer_status("peer-1").unwrap().state.running()).await;

    // Act
    let second = peers.run("peer-1", &SyncSelection::everything()).await.unwrap_err();
    let still_running = peers.peer_status("peer-1").unwrap().state.running();
    peers.cancel("peer-1");
    let first = first.await.unwrap().unwrap();

    // Assert
    assert_eq!((second.kind, second.message.as_str()), (IpcErrorKind::Sync, "a sync with Phone is already running"));
    assert!(still_running);
    assert!(first.cancelled);
    assert_eq!(peers.peer_status("peer-1").unwrap().state, PeerState::Idle);
}

#[tokio::test]
async fn run_dropped_halfway_does_not_stay_running() {
    // Arrange
    let (_dir, peers) = owner_seeing(silent_peer().await);

    // Act
    let dropped = tokio::time::timeout(Duration::from_millis(50), peers.run("peer-1", &SyncSelection::everything())).await;

    // Assert
    assert!(dropped.is_err());
    assert!(matches!(peers.peer_status("peer-1").unwrap().state, PeerState::Failed { online: true, .. }));
}

#[tokio::test]
async fn run_a_failure_is_shown_with_its_reason_and_stays_when_the_device_leaves() {
    // Arrange: nothing listens on port 9.
    let (_dir, peers) = owner_seeing("127.0.0.1:9".parse().unwrap());

    // Act
    let error = peers.run("peer-1", &SyncSelection::everything()).await.unwrap_err();
    peers.on("peer-1", Event::Departed);

    // Assert
    let status = peers.peer_status("peer-1").unwrap();
    assert!(!status.online);
    assert_eq!(status.state, PeerState::Failed { online: false, reason: error.message });
    assert_eq!(peers.run("peer-1", &SyncSelection::everything()).await.unwrap_err().kind, IpcErrorKind::NotFound);
}

#[tokio::test]
async fn watch_gets_the_status_at_once_and_after_each_change_up_to_the_end_of_a_run() {
    // Arrange
    let (phone, desktop) = (Instance::start("phone").await, Instance::start("desktop").await);
    phone.pair_with(&desktop).await;
    phone.import_ride();
    let seen: Arc<Mutex<Vec<serde_json::Value>>> = Arc::default();
    let watcher = tauri::ipc::Channel::new({
        let seen = seen.clone();
        move |body| {
            let tauri::ipc::InvokeResponseBody::Json(json) = body else { panic!("not JSON") };
            lock(&seen).push(serde_json::from_str(&json).unwrap());
            Ok(())
        }
    });

    // Act
    phone.peers.watch(watcher);
    phone.peers.run(&desktop.id(), &SyncSelection::everything()).await.unwrap();

    // Assert
    let seen = lock(&seen);
    let kinds: Vec<&str> = seen.iter().map(|s| s["paired_peers"][0]["state"]["kind"].as_str().unwrap()).collect();
    assert_eq!((kinds[0], kinds[1], *kinds.last().unwrap()), ("idle", "running", "idle"));
    assert!(seen.iter().any(|s| s["paired_peers"][0]["state"]["progress"]["phase"] == "sessions"));
    assert!(seen.last().unwrap()["paired_peers"][0]["last_result"]["sessions_updated"] == 1);
}

#[tokio::test]
async fn follow_a_device_set_to_mirror_is_synced_when_it_appears_and_offline_when_it_leaves() {
    // Arrange
    let (phone, desktop) = (Instance::start("phone").await, Instance::start("desktop").await);
    phone.pair_with(&desktop).await;
    phone.peers.on(&desktop.id(), Event::Departed);
    phone.peers.set_auto_sync(&desktop.id(), AutoSync::Mirror).unwrap();
    let ride = phone.import_ride();
    let (browse, sightings) = mpsc::channel(4);
    tokio::spawn(phone.peers.clone().follow(Some(sightings)));

    // Act
    browse.send(Sighting::Seen(desktop.sighting())).await.unwrap();
    until("the automatic sync ends", || phone.peer(&desktop.id()).last_result.is_some()).await;
    let (ride_data, id) = (desktop.session_dir(&ride).join("data.parquet"), desktop.id());
    desktop.server.shutdown().await;
    browse.send(Sighting::Left(id.clone())).await.unwrap();

    // Assert
    until("the desktop shows as offline", || !phone.peer(&id).online).await;
    assert!(ride_data.is_file());
}

#[tokio::test]
async fn start_due_syncs_after_the_library_changes_waits_for_quiet_and_a_minute_since_the_last() {
    // Arrange
    let (phone, desktop) = (Instance::start("phone").await, Instance::start("desktop").await);
    phone.pair_with(&desktop).await;
    phone.peers.set_auto_sync(&desktop.id(), AutoSync::SendNew).unwrap();
    phone.peers.run(&desktop.id(), &SyncSelection::everything()).await.unwrap();
    let ended = lock(&phone.peers.devices)[&desktop.id()].ended_at_ms.unwrap();
    let ride = phone.import_ride();
    let before = phone.peers.start_due_syncs(now_ms());

    // Act
    phone.peers.library_changed();
    let next = phone.peers.start_due_syncs(now_ms()).unwrap();
    let started = phone.peers.start_due_syncs(next);

    // Assert
    assert_eq!((before, started), (None, None), "nothing to do before the change, nor once it has started");
    assert_eq!(next, ended + AUTO_SYNC_GAP_MS);
    until("the ride arrives", || desktop.session_dir(&ride).join("session.json").is_file()).await;
}

#[test]
fn next_sync_only_a_visible_idle_compatible_device_with_a_rule_and_a_reason() {
    // Arrange
    let seen = |version| DiscoveredPeer { peer_id: "p".into(), name: String::new(), protocol_version: version, addrs: vec!["127.0.0.1:9".parse().unwrap()] };
    let device = |state, version, wanted_at_ms, ended_at_ms| Device { state, seen: Some(seen(version)), wanted_at_ms, ended_at_ms, ..Default::default() };
    let running = PeerState::Running { online: true, progress: SyncProgress { done: 0, total: None, phase: "manifest" } };
    let failed = PeerState::Failed { online: true, reason: String::new() };
    let v = PROTOCOL_VERSION;

    // Act + Assert
    for rule in [AutoSync::SendNew, AutoSync::Mirror] {
        assert_eq!(device(PeerState::Idle, v, Some(5), None).next_sync(rule).map(|n| n.1), Some(5));
        assert_eq!(device(failed.clone(), v, Some(5), Some(4)).next_sync(rule).map(|n| n.1), Some(4 + AUTO_SYNC_GAP_MS));
        assert_eq!(device(PeerState::Idle, v, Some(90_000), Some(4)).next_sync(rule).map(|n| n.1), Some(90_000));
        assert_eq!(device(PeerState::Idle, v, None, None).next_sync(rule), None);
        assert_eq!(device(running.clone(), v, Some(5), None).next_sync(rule), None);
        assert_eq!(device(PeerState::Offline, v, Some(5), None).next_sync(rule), None);
        assert_eq!(device(PeerState::Idle, v + 1, Some(5), None).next_sync(rule), None);
    }
    assert_eq!(device(PeerState::Idle, v, Some(5), None).next_sync(AutoSync::Off), None);
}

#[test]
fn auto_selection_each_rule_maps_to_what_it_moves() {
    // Act
    let send_new = auto_selection(AutoSync::SendNew).unwrap();

    // Assert
    assert_eq!(auto_selection(AutoSync::Off), None);
    assert_eq!(auto_selection(AutoSync::Mirror), Some(SyncSelection::everything()));
    assert!(send_new.direction == SyncDirection::Push && send_new.absent_only);
}

#[tokio::test]
async fn status_a_paired_device_is_never_also_nearby_and_this_device_is_neither() {
    // Arrange
    let (_dir, peers) = owner_seeing("127.0.0.1:9".parse().unwrap());
    let sighting = |id: &str| DiscoveredPeer { peer_id: id.to_string(), name: "x".to_string(), protocol_version: 2, addrs: vec!["127.0.0.1:9".parse().unwrap()] };

    let own_id = peers.status().this_device.peer_id;

    // Act
    peers.seen(sighting("peer-2"));
    peers.seen(sighting(&own_id));

    // Assert
    let status = peers.status();
    assert_eq!(status.paired_peers.iter().map(|p| p.peer_id.as_str()).collect::<Vec<_>>(), ["peer-1"]);
    assert_eq!(status.discovered_peers.iter().map(|p| p.peer_id.as_str()).collect::<Vec<_>>(), ["peer-2"]);
    assert!(is_valid_id(&own_id, IdClass::Uuid));
}

#[test]
fn edit_pairings_a_known_device_is_saved_and_an_unknown_one_or_a_failed_write_changes_nothing() {
    // Arrange
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("peers.json");
    let peers = Peers::load(dir.path().to_path_buf(), path.clone(), dir.path().join("identity.json")).unwrap();
    peers.edit_pairings(|p| Ok(p.extend([paired("peer-1", AutoSync::Off), paired("peer-2", AutoSync::Off)]))).unwrap();

    // Act
    peers.set_auto_sync("peer-2", AutoSync::SendNew).unwrap();
    peers.unpair("peer-1").unwrap();
    let unknown = [peers.unpair("peer-9"), peers.set_auto_sync("peer-9", AutoSync::Mirror)].map(|r| r.unwrap_err().kind);
    let saved = lan::load_peers(&path).unwrap();
    std::fs::remove_file(&path).unwrap();
    std::fs::create_dir(&path).unwrap();
    let unwritable = peers.set_auto_sync("peer-2", AutoSync::Mirror);

    // Assert
    assert_eq!(saved, vec![paired("peer-2", AutoSync::SendNew)]);
    assert_eq!(unknown, [IpcErrorKind::NotFound, IpcErrorKind::NotFound]);
    assert!(unwritable.is_err());
    assert_eq!(peers.peer_status("peer-2").unwrap().auto_sync, AutoSync::SendNew);
}

#[test]
fn rename_a_name_is_trimmed_and_saved_and_a_blank_one_refused() {
    // Arrange
    let dir = tempfile::tempdir().unwrap();
    let load = || Peers::load(dir.path().to_path_buf(), dir.path().join("peers.json"), dir.path().join("identity.json")).unwrap();
    let peers = load();

    // Act
    let (stored, blank) = (peers.rename("  Pit laptop ").unwrap(), peers.rename("  "));

    // Assert
    assert_eq!(stored, "Pit laptop");
    assert_eq!(blank.unwrap_err().kind, IpcErrorKind::InvalidArgument);
    assert_eq!(load().status().this_device, peers.status().this_device);
    assert_eq!(peers.status().this_device.name, "Pit laptop");
}

fn failed(id: &str, class: SyncClass, reason: &str) -> FailedSessionFile {
    FailedSessionFile { session_id: id.to_string(), class, reason: reason.to_string(), start_utc_ms: Some(5) }
}

#[test]
fn incomplete_sessions_a_data_parquet_decoded_here_is_not_listed() {
    // Arrange
    let files = [failed("aa", SyncClass::DataParquet, "over the cap"), failed("bb", SyncClass::DataParquet, "timed out")];

    // Act
    let out = incomplete_sessions(&files, &Decoded { ids: HashSet::from(["aa".to_string()]), errors: Vec::new() });

    // Assert
    assert_eq!(out, vec![IncompleteSession { session_id: "bb".into(), start_utc_ms: Some(5), missing: vec!["data"], reason: "timed out".into() }]);
}

#[test]
fn incomplete_sessions_several_files_of_one_session_are_one_entry_with_the_last_reason() {
    // Arrange
    let files = [failed("aa", SyncClass::Blob, "timed out"), failed("aa", SyncClass::DataParquet, "timed out"), failed("aa", SyncClass::SessionJson, "timed out")];

    // Act
    let out = incomplete_sessions(&files, &Decoded { ids: HashSet::new(), errors: vec![("aa".to_string(), "not enough memory".to_string())] });

    // Assert
    assert_eq!(out.len(), 1);
    assert_eq!(out[0].missing, vec!["raw_log", "data", "notes"]);
    assert_eq!(out[0].reason, "not enough memory");
}

#[test]
fn decode_sessions_without_data_an_unreadable_log_is_an_error_and_a_session_without_a_log_is_neither() {
    // Arrange — "aa.." has a blob whose header names it and nothing after it.
    let dir = tempfile::tempdir().unwrap();
    let named = "aabbccddeeff00112233445566778899";
    let mut head = b"IDL1\x01\x00\x99\x06\x00\x00".to_vec();
    head.extend((0..32).step_by(2).map(|i| u8::from_str_radix(&named[i..i + 2], 16).unwrap()));
    head.resize(64, 0);
    idl_library::blob::write_blob(dir.path(), &head).unwrap();
    let run = SyncRunResult { sessions_touched: vec![named.to_string(), "0123456789abcdef".to_string()], ..Default::default() };
    let phases = std::sync::Mutex::new(Vec::new());

    // Act
    let decoded = tauri::async_runtime::block_on(decode_sessions_without_data(
        &ImportRunner::InProcess,
        dir.path(),
        &run,
        &Notify::new(),
        &|p| phases.lock().unwrap().push((p.phase, p.done, p.total)),
    ));

    // Assert
    assert!(decoded.ids.is_empty());
    assert_eq!(decoded.errors.iter().map(|(id, _)| id.as_str()).collect::<Vec<_>>(), vec![named]);
    assert_eq!(phases.lock().unwrap().last(), Some(&("decoding", 2, Some(2))));
}


fn answers(peers: &Peers, peer_id: &str) -> bool {
    peers.peer_status(peer_id).unwrap().online
}

/// Changes what `device` remembers about where `peer_id` is.
fn remembers(device: &Instance, peer_id: &str, addrs: &[SocketAddr]) {
    device.peers.edit_pairings(|p| Ok(p.iter_mut().filter(|p| p.peer_id == peer_id).for_each(|p| p.addrs = addrs.to_vec()))).unwrap();
}

#[tokio::test]
async fn follow_after_a_restart_a_paired_device_the_network_does_not_show_is_found_where_it_was() {
    // Arrange
    let (phone, desktop) = (Instance::start("phone").await, Instance::start("desktop").await);
    phone.pair_with(&desktop).await;
    let dir = phone.dir.path();
    let restarted = Arc::new(Peers::load(dir.join("data"), dir.join("peers.json"), dir.join("identity.json")).unwrap());

    // Act
    tokio::spawn(restarted.clone().follow(None));

    // Assert
    until("the desktop is found", || answers(&restarted, &desktop.id())).await;
    restarted.run(&desktop.id(), &SyncSelection::everything()).await.unwrap();
}

#[tokio::test]
async fn left_a_device_that_still_answers_stays_online_and_one_that_does_not_goes() {
    // Arrange
    let (phone, desktop) = (Instance::start("phone").await, Instance::start("desktop").await);
    phone.pair_with(&desktop).await;
    phone.peers.seen(desktop.sighting());
    let peer = lock(&phone.peers.paired)[0].clone();

    // Act
    phone.peers.left(&desktop.id());
    phone.peers.look(&peer).await;
    let answering = answers(&phone.peers, &desktop.id());
    desktop.server.shutdown().await;
    phone.peers.look(&peer).await;

    // Assert
    assert!(answering);
    assert!(!answers(&phone.peers, &peer.peer_id));
}

#[tokio::test]
async fn run_a_device_announcing_several_addresses_is_reached_at_the_one_that_answers() {
    // Arrange
    let (phone, desktop) = (Instance::start("phone").await, Instance::start("desktop").await);
    phone.pair_with(&desktop).await;
    remembers(&phone, &desktop.id(), &[]);
    let mut sighting = desktop.sighting();
    sighting.addrs.splice(0..0, ["127.0.0.1:9".parse().unwrap(), silent_peer().await]);
    phone.peers.seen(sighting);

    // Act
    phone.peers.run(&desktop.id(), &SyncSelection::everything()).await.unwrap();

    // Assert
    assert_eq!(lock(&phone.peers.paired)[0].addrs, [desktop.server.local_addr()]);
}

#[tokio::test]
async fn heard_a_device_that_moved_is_found_where_it_asks_from() {
    // Arrange
    let (phone, desktop) = (Instance::start("phone").await, Instance::start("desktop").await);
    phone.pair_with(&desktop).await;
    let phone_addr = phone.server.local_addr();
    remembers(&desktop, &phone.id(), &[SocketAddr::new(Ipv4Addr::new(127, 0, 0, 2).into(), phone_addr.port())]);
    lock(&desktop.peers.devices).clear();
    tokio::spawn(desktop.peers.clone().follow(None));

    // Act
    phone.peers.run(&desktop.id(), &SyncSelection::everything()).await.unwrap();

    // Assert
    until("the phone is online", || answers(&desktop.peers, &phone.id())).await;
    assert_eq!(lock(&desktop.peers.paired)[0].addrs[0], phone_addr);
}

#[tokio::test]
async fn run_with_a_device_that_forgot_this_one_says_to_pair_again() {
    // Arrange
    let (phone, desktop) = (Instance::start("phone").await, Instance::start("desktop").await);
    phone.pair_with(&desktop).await;
    desktop.peers.unpair(&phone.id()).unwrap();

    // Act
    let error = phone.peers.run(&desktop.id(), &SyncSelection::everything()).await.unwrap_err();

    // Assert
    assert_eq!(error.message, "desktop no longer knows this device: unpair it here, then pair again");
}

#[tokio::test]
async fn pair_again_keeps_the_rule_on_both_devices() {
    // Arrange
    let (phone, desktop) = (Instance::start("phone").await, Instance::start("desktop").await);
    phone.pair_with(&desktop).await;
    phone.peers.set_auto_sync(&desktop.id(), AutoSync::Mirror).unwrap();
    desktop.peers.set_auto_sync(&phone.id(), AutoSync::SendNew).unwrap();

    // Act
    phone.pair_with(&desktop).await;

    // Assert
    assert_eq!((phone.peer(&desktop.id()).auto_sync, desktop.peer(&phone.id()).auto_sync), (AutoSync::Mirror, AutoSync::SendNew));
}

#[tokio::test]
async fn start_due_syncs_a_failed_sync_is_tried_again_until_it_is_cancelled() {
    // Arrange: nothing listens on port 9.
    let (_dir, peers) = owner_seeing("127.0.0.1:9".parse().unwrap());
    let selection = SyncSelection { direction: SyncDirection::Pull, ..SyncSelection::everything() };

    // Act
    peers.run("peer-1", &selection).await.unwrap_err();
    let ended = lock(&peers.devices)["peer-1"].ended_at_ms.unwrap();
    let retry = lock(&peers.devices)["peer-1"].next_sync(AutoSync::Off);
    peers.cancel("peer-1");
    let cancelled = lock(&peers.devices)["peer-1"].next_sync(AutoSync::Off);

    // Assert
    assert_eq!(retry, Some((selection, ended + RETRY_DELAYS_S[0] * 1_000)));
    assert_eq!(cancelled, None);
}

#[tokio::test]
async fn run_a_new_workbook_arrives_under_its_own_name() {
    // Arrange
    let (phone, desktop) = (Instance::start("phone").await, Instance::start("desktop").await);
    phone.pair_with(&desktop).await;
    let path = |i: &Instance| i.peers.data_root.join("workbooks").join("Fork tuning.idl1wb");
    let source = "---\nid: 9f3c1e2d-4b6a-4f1c-9c3d-2a7e8f9b0c1d\nname: Fork tuning\n---\n```math id=aaaaaaaa\nx = 1\n```\n";
    std::fs::create_dir_all(path(&phone).parent().unwrap()).unwrap();
    std::fs::write(path(&phone), source).unwrap();

    // Act
    phone.peers.run(&desktop.id(), &SyncSelection::everything()).await.unwrap();

    // Assert
    assert_eq!(std::fs::read_to_string(path(&desktop)).unwrap(), source);
}
