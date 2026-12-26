//! A logger that exists only in tests, and the Bluetooth and WiFi links to it.

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, MutexGuard};
use std::time::Duration;

use idl1_transport::ble_control::ControlCommand;
use idl1_transport::ble_status::DeviceStatus;
use idl1_transport::ble_transport::BleTransport;
use idl1_transport::wifi_transport::{OtaPushError, PingResponse, WifiTransport};
use idl1_transport::{ConnectionInfo, DeviceFile, DiscoveredDevice, TransportError, TransportErrorKind};
use tokio::io::AsyncWriteExt;
use tokio::sync::mpsc;

use super::owner::owner;
use super::{LinkHandle, LinkView};

/// How one kind of call behaves.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Does {
    Work,
    Fail,
    Hang,
}

impl Does {
    async fn act(self, kind: TransportErrorKind, what: &str) -> Result<(), TransportError> {
        match self {
            Does::Work => Ok(()),
            Does::Fail => Err(TransportError::new(kind, format!("{what} failed"))),
            Does::Hang => std::future::pending().await,
        }
    }
}

pub(crate) struct Logger {
    pub(crate) connect: Does,
    pub(crate) reads: Does,
    pub(crate) commands: Does,
    pub(crate) handoff: Does,
    pub(crate) wifi: Does,
    /// It sends a status every second.
    pub(crate) publishes: bool,
    /// Commands change `status`.
    pub(crate) obeys: bool,
    pub(crate) status: DeviceStatus,
    /// The answer to a config or file-list read.
    pub(crate) read_back: Result<Vec<u8>, TransportError>,
    pub(crate) files: Vec<(DeviceFile, Vec<u8>)>,
    /// Between the chunks a download comes in.
    pub(crate) chunk_every: Duration,
    pub(crate) push_ota: Result<(), OtaPushError>,
    /// The status once it has restarted with a pushed image.
    pub(crate) after_ota: Option<DeviceStatus>,
    pub(crate) sent: Vec<ControlCommand>,
    pub(crate) posts: Vec<&'static str>,
    pub(crate) configs: Vec<Vec<u8>>,
    pub(crate) connects: usize,
    /// Links open now, and the most there ever were at once.
    pub(crate) open: usize,
    pub(crate) most_open: usize,
}

/// One fake logger, shared by every link to it.
#[derive(Clone)]
pub(crate) struct FakeLogger(Arc<Mutex<Logger>>);

impl FakeLogger {
    pub(crate) fn new() -> Self {
        Self(Arc::new(Mutex::new(Logger {
            connect: Does::Work,
            reads: Does::Work,
            commands: Does::Work,
            handoff: Does::Work,
            wifi: Does::Work,
            publishes: true,
            obeys: true,
            status: DeviceStatus { logging: Some(false), wifi_on: Some(false), ..DeviceStatus::default() },
            read_back: Err(TransportError::new(TransportErrorKind::Ble, "nothing to read back")),
            files: Vec::new(),
            chunk_every: Duration::ZERO,
            push_ota: Ok(()),
            after_ota: None,
            sent: Vec::new(),
            posts: Vec::new(),
            configs: Vec::new(),
            connects: 0,
            open: 0,
            most_open: 0,
        })))
    }

    pub(crate) fn get(&self) -> MutexGuard<'_, Logger> {
        self.0.lock().unwrap()
    }

    /// Several fields at once: two `get()`s in one expression would deadlock.
    pub(crate) fn counts(&self, fields: impl Fn(&Logger) -> (usize, usize)) -> (usize, usize) {
        fields(&self.get())
    }

    pub(crate) fn wifi(&self) -> FakeWifi {
        FakeWifi(self.clone())
    }

    /// Its owner, started and told to connect, with every view it publishes.
    pub(crate) fn paired(&self) -> (LinkHandle<FakeBle>, mpsc::UnboundedReceiver<LinkView>) {
        let (views, seen) = mpsc::unbounded_channel();
        let logger = self.clone();
        let new_ble = move || {
            let ble = FakeBle { logger: logger.clone(), open: Arc::default() };
            async move { Ok(ble) }
        };
        let (handle, task) = owner("AA", new_ble, move |view| drop(views.send(view)));
        tokio::spawn(task);
        handle.want();
        (handle, seen)
    }

    pub(crate) fn sent(&self, cmd: ControlCommand) -> usize {
        self.get().sent.iter().filter(|c| **c == cmd).count()
    }
}

pub(crate) struct FakeBle {
    logger: FakeLogger,
    open: Arc<AtomicBool>,
}

impl FakeBle {
    async fn act(&self, does: impl Fn(&Logger) -> Does, what: &str) -> Result<(), TransportError> {
        if !self.open.load(Ordering::SeqCst) {
            return Err(TransportError::new(TransportErrorKind::Ble, "not connected"));
        }
        let does = does(&self.logger.get());
        does.act(TransportErrorKind::Ble, what).await
    }
}

impl BleTransport for FakeBle {
    async fn scan(&self, _: Duration) -> Result<mpsc::Receiver<DiscoveredDevice>, TransportError> {
        unreachable!("the owner never scans")
    }

    async fn connect(&self, device_id: &str) -> Result<ConnectionInfo, TransportError> {
        let does = {
            let mut logger = self.logger.get();
            logger.connects += 1;
            logger.open += 1;
            logger.most_open = logger.most_open.max(logger.open);
            logger.connect
        };
        self.open.store(true, Ordering::SeqCst);
        does.act(TransportErrorKind::Ble, "connect").await?;
        let firmware_version = self.logger.get().status.firmware.clone().unwrap_or_default();
        Ok(ConnectionInfo { device_id: device_id.to_string(), name: "IDL1-TEST".to_string(), firmware_version, connected: true })
    }

    async fn disconnect(&self) -> Result<(), TransportError> {
        if self.open.swap(false, Ordering::SeqCst) {
            self.logger.get().open -= 1;
        }
        Ok(())
    }

    async fn read_status(&self) -> Result<DeviceStatus, TransportError> {
        self.act(|l| l.reads, "read").await?;
        Ok(self.logger.get().status.clone())
    }

    async fn watch_status(&self) -> Result<mpsc::Receiver<DeviceStatus>, TransportError> {
        let (tx, rx) = mpsc::channel(8);
        let (logger, open) = (self.logger.clone(), self.open.clone());
        tokio::spawn(async move {
            while open.load(Ordering::SeqCst) && !tx.is_closed() {
                let status = Some(logger.get()).filter(|l| l.publishes).map(|l| l.status.clone());
                if let Some(status) = status {
                    let _ = tx.try_send(status);
                }
                tokio::time::sleep(Duration::from_secs(1)).await;
            }
        });
        Ok(rx)
    }

    async fn send_command(&self, cmd: ControlCommand) -> Result<(), TransportError> {
        self.logger.get().sent.push(cmd);
        self.act(|l| l.commands, "command").await?;
        let mut logger = self.logger.get();
        if logger.obeys {
            match cmd {
                ControlCommand::StartLogging => logger.status.logging = Some(true),
                ControlCommand::StopLogging => logger.status.logging = Some(false),
                ControlCommand::WifiOn => logger.status.wifi_on = Some(true),
                ControlCommand::WifiOff => logger.status.wifi_on = Some(false),
                ControlCommand::OtaConfirm => logger.status.ota_pending_verify = false,
                _ => {}
            }
        }
        Ok(())
    }

    async fn push_config(&self, config_json: &[u8]) -> Result<(), TransportError> {
        self.act(|l| l.commands, "config push").await?;
        self.logger.get().configs.push(config_json.to_vec());
        Ok(())
    }

    async fn read_back(&self, begin: ControlCommand) -> Result<Vec<u8>, TransportError> {
        self.send_command(begin).await?;
        self.logger.get().read_back.clone()
    }
}

pub(crate) struct FakeWifi(FakeLogger);

impl FakeWifi {
    async fn post(&self, route: &'static str, does: Does) -> Result<(), TransportError> {
        self.0.get().posts.push(route);
        does.act(TransportErrorKind::Wifi, route).await
    }
}

impl WifiTransport for FakeWifi {
    async fn ping(&self) -> Result<PingResponse, TransportError> {
        unreachable!("open_device_wifi pings, not the session")
    }

    async fn handoff(&self) -> Result<(), TransportError> {
        let does = self.0.get().handoff;
        self.post("handoff", does).await
    }

    async fn wifi_off(&self) -> Result<(), TransportError> {
        let does = self.0.get().wifi;
        self.post("wifi_off", does).await?;
        self.0.get().status.wifi_on = Some(false);
        Ok(())
    }

    async fn record(&self) -> Result<(), TransportError> {
        let does = self.0.get().wifi;
        self.post("record", does).await?;
        let mut logger = self.0.get();
        (logger.status.wifi_on, logger.status.logging) = (Some(false), Some(true));
        Ok(())
    }

    async fn list_files(&self) -> Result<Vec<DeviceFile>, TransportError> {
        let does = self.0.get().wifi;
        does.act(TransportErrorKind::Wifi, "files").await?;
        Ok(self.0.get().files.iter().map(|(file, _)| file.clone()).collect())
    }

    /// Sends the file in 100-byte chunks.
    async fn download(
        &self,
        file_name: &str,
        resume_from_bytes: u64,
        sink: &mut (dyn tokio::io::AsyncWrite + Unpin + Send),
        on_progress: &mut (dyn FnMut(u64, Option<u64>) + Send),
    ) -> Result<u64, TransportError> {
        let (does, every, bytes) = {
            let logger = self.0.get();
            (logger.wifi, logger.chunk_every, logger.files.iter().find(|(f, _)| f.name == file_name).map(|(_, b)| b.clone()))
        };
        does.act(TransportErrorKind::Wifi, "download").await?;
        let bytes = bytes.ok_or_else(|| TransportError::new(TransportErrorKind::Config, "no such file"))?;
        let mut done = 0;
        for chunk in bytes[resume_from_bytes as usize..].chunks(100) {
            tokio::time::sleep(every).await;
            sink.write_all(chunk).await.unwrap();
            done += chunk.len() as u64;
            on_progress(done, None);
        }
        Ok(done)
    }

    async fn push_ota(&self, image: &[u8], on_progress: &mut (dyn FnMut(u64, u64) + Send)) -> Result<(), OtaPushError> {
        let total = image.len() as u64;
        (1..=4).for_each(|step| on_progress(total * step / 4, total));
        let mut logger = self.0.get();
        logger.push_ota.clone()?;
        if let Some(status) = logger.after_ota.take() {
            logger.status = status;
        }
        Ok(())
    }
}
