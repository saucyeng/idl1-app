//! The one task that opens, uses and closes a logger's Bluetooth link. It moves through
//! [`super::machine`]'s states, runs one thing at a time over the link, and answers every request:
//! a request it drops unanswered reaches its caller as "no answer".

use std::collections::VecDeque;
use std::future::Future;
use std::pin::Pin;
use std::sync::Arc;
use std::time::Duration;

use idl1_transport::ble_control::ControlCommand;
use idl1_transport::ble_status::DeviceStatus;
use idl1_transport::ble_transport::BleTransport;
use idl1_transport::TransportError;
use tokio::sync::{mpsc, oneshot, watch};
use tokio::time::{sleep, sleep_until, timeout, Instant};

use super::machine::{next, Event, State};
use super::mode::set_recording;
use super::{LinkPhase, LinkView};
use crate::commands::device::ConnectionInfo;
use crate::error::{IpcError, IpcErrorKind};

/// Between attempts while the logger is expected back.
const FAST_RETRY: Duration = Duration::from_millis(500);
/// Between attempts otherwise.
const SLOW_RETRY: Duration = Duration::from_secs(5);
/// How long the logger is expected back after a link break.
const FAST_WINDOW: Duration = Duration::from_secs(30);
/// The same after its WiFi link dropped: it takes up to a minute to leave WiFi mode by itself.
const WIFI_LOST_WINDOW: Duration = Duration::from_secs(75);
/// Before the first attempt on a logger that is restarting.
const BOOT_WAIT: Duration = Duration::from_secs(4);
/// One connect attempt, up to and including the first status read.
const CONNECT_LIMIT: Duration = Duration::from_secs(10);
/// Closing a link: a dead one can hang.
const CLOSE_LIMIT: Duration = Duration::from_secs(5);
/// No status for this long means the link is dead (the logger publishes at 1 Hz).
const STATUS_SILENCE: Duration = Duration::from_secs(6);
/// The logger drops a link that sends nothing for 15 s (SPEC §7.2 "Link liveness").
const KEEPALIVE: Duration = Duration::from_secs(5);
/// A session that reports nothing for this long is stuck. Longer than its longest quiet step: the
/// logger checking a firmware image, or Android asking to join the network.
const SESSION_SILENCE: Duration = Duration::from_secs(180);
/// How long a stopped session has to leave WiFi mode.
const SESSION_WIND_UP: Duration = Duration::from_secs(15);
/// How long a request waits for the link to be up.
const READY_WAIT: Duration = Duration::from_secs(90);

/// A limit for an operation of a few reads and writes.
pub(crate) const QUICK: Duration = Duration::from_secs(10);
/// A limit for one that moves a whole document in 20-byte pieces.
pub(crate) const BULK: Duration = Duration::from_secs(45);

type Boxed<T> = Pin<Box<dyn Future<Output = T> + Send>>;

/// How an operation or session left the logger.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum After {
    /// Still connected.
    Connected,
    /// It left WiFi mode and is back on Bluetooth now.
    WifiClosed,
    /// The WiFi link went; the logger leaves WiFi mode by itself.
    WifiLost,
    Restarting,
    PoweredOff,
}

/// What a session is told while it runs.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Signal {
    Run,
    /// The rider cancelled.
    Cancel,
    /// The rider pressed Record: end WiFi mode by starting a recording.
    Record,
    /// The link is being closed.
    Stop,
}

async fn signalled(signal: &mut watch::Receiver<Signal>, until: impl FnMut(&Signal) -> bool) {
    // An error means the sender is gone: whoever wanted this work no longer does.
    let _ = signal.wait_for(until).await;
}

enum Note {
    Alive,
    HandedOff,
}

/// A WiFi session's line to the owner.
pub(crate) struct Session {
    signal: watch::Receiver<Signal>,
    notes: mpsc::UnboundedSender<Note>,
}

impl Session {
    /// Something arrived or moved: the session isn't stuck.
    pub(crate) fn alive(&self) {
        let _ = self.notes.send(Note::Alive);
    }

    /// The logger has dropped Bluetooth.
    pub(crate) fn handed_off(&self) {
        let _ = self.notes.send(Note::HandedOff);
    }

    /// Resolves when the link is being closed.
    pub(crate) async fn stopped(&self) {
        signalled(&mut self.signal.clone(), |s| *s == Signal::Stop).await;
    }

    /// Resolves when the session should end: closed, cancelled, or for a recording.
    pub(crate) async fn ended(&self) {
        signalled(&mut self.signal.clone(), |s| *s != Signal::Run).await;
    }

    /// It should end by starting a recording.
    pub(crate) fn record_wanted(&self) -> bool {
        *self.signal.borrow() == Signal::Record
    }
}

/// Hands a request's result to its caller, once the owner's state shows what the request did.
type Reply = Box<dyn FnOnce() + Send>;
type Run<B> = Box<dyn FnOnce(Arc<B>, Session) -> Boxed<Done> + Send>;

/// What a finished piece of work leaves behind.
struct Done {
    after: After,
    /// A status it read, newer than the view's.
    status: Option<DeviceStatus>,
    reply: Reply,
}

struct Job<B> {
    /// Longest it may run; `None` for a WiFi session, which is held to [`SESSION_SILENCE`].
    limit: Option<Duration>,
    /// Dropped if it hasn't started by then.
    until: Instant,
    run: Run<B>,
}

type RecordReply = oneshot::Sender<Result<DeviceStatus, IpcError>>;

enum Ask<B> {
    Want,
    Stop,
    Kick,
    CancelSession,
    Record { start: bool, done: RecordReply },
    Job(Job<B>),
}

pub(super) fn no_answer() -> IpcError {
    IpcError::new(IpcErrorKind::Ble, "no answer from the logger: is it on and close by?")
}

/// The only way to a logger: every request goes through its owner. The owner lives until the last
/// handle is dropped.
pub(crate) struct LinkHandle<B>(mpsc::UnboundedSender<Ask<B>>);

impl<B> Clone for LinkHandle<B> {
    fn clone(&self) -> Self {
        Self(self.0.clone())
    }
}

impl<B: BleTransport + 'static> LinkHandle<B> {
    /// `false` once the owner's task has ended, which only a panic does.
    pub(super) fn is_running(&self) -> bool {
        !self.0.is_closed()
    }

    /// Connect, and stay connected. Asked again, it tries now and forgets the last failure.
    pub(crate) fn want(&self) {
        let _ = self.0.send(Ask::Want);
    }

    /// End whatever is running and disconnect.
    pub(crate) fn stop(&self) {
        let _ = self.0.send(Ask::Stop);
    }

    /// If not connected, try now.
    pub(crate) fn kick(&self) {
        let _ = self.0.send(Ask::Kick);
    }

    /// Ends the running WiFi session, if any.
    pub(crate) fn cancel_session(&self) {
        let _ = self.0.send(Ask::CancelSession);
    }

    /// Starts or stops recording, whatever the link is doing: a WiFi session ends for it, and with no
    /// link it is sent the moment the logger is back. A newer call replaces one still waiting.
    pub(crate) async fn record(&self, start: bool) -> Result<DeviceStatus, IpcError> {
        let (done, answer) = oneshot::channel();
        let _ = self.0.send(Ask::Record { start, done });
        answer.await.unwrap_or_else(|_| Err(no_answer()))
    }

    /// Runs `run` over the link once it is up, for at most `limit`.
    pub(crate) async fn operation<T: Send + 'static, F: Future<Output = Result<T, IpcError>> + Send>(
        &self,
        limit: Duration,
        run: impl FnOnce(Arc<B>) -> F + Send + 'static,
    ) -> Result<T, IpcError> {
        self.job(Some(limit), |ble, _| async move { (run(ble).await, After::Connected) }).await
    }

    /// As [`Self::operation`], for one that sends the logger away when it succeeds.
    pub(crate) async fn parting<F: Future<Output = Result<(), IpcError>> + Send>(
        &self,
        limit: Duration,
        after: After,
        run: impl FnOnce(Arc<B>) -> F + Send + 'static,
    ) -> Result<(), IpcError> {
        self.job(Some(limit), move |ble, _| async move {
            let result = run(ble).await;
            let after = if result.is_ok() { after } else { After::Connected };
            (result, after)
        })
        .await
    }

    /// Runs a WiFi session once the link is up.
    pub(crate) async fn session<T: Send + 'static, F: Future<Output = (Result<T, IpcError>, After)> + Send>(
        &self,
        run: impl FnOnce(Arc<B>, Session) -> F + Send + 'static,
    ) -> Result<T, IpcError> {
        self.job(None, run).await
    }

    async fn job<T: Send + 'static, F: Future<Output = (Result<T, IpcError>, After)> + Send>(
        &self,
        limit: Option<Duration>,
        run: impl FnOnce(Arc<B>, Session) -> F + Send + 'static,
    ) -> Result<T, IpcError> {
        let (done, answer) = oneshot::channel();
        let run: Run<B> = Box::new(move |ble, session| {
            Box::pin(async move {
                let (result, after) = run(ble, session).await;
                Done { after, status: None, reply: Box::new(move || drop(done.send(result))) }
            })
        });
        let _ = self.0.send(Ask::Job(Job { limit, until: Instant::now() + READY_WAIT, run }));
        answer.await.unwrap_or_else(|_| Err(no_answer()))
    }
}

struct Opened<B> {
    link: Arc<B>,
    info: ConnectionInfo,
    watch: Option<mpsc::Receiver<DeviceStatus>>,
    status: Option<DeviceStatus>,
}

/// How the running piece of work ended.
enum End<B> {
    Due,
    Opened(Opened<B>),
    OpenFailed(IpcError),
    /// `None` when it ran out of time.
    Job(Option<Done>),
    Closed,
}

type Work<B> = Boxed<End<B>>;

pub(super) async fn close<B: BleTransport>(link: &B) {
    let _ = timeout(CLOSE_LIMIT, link.disconnect()).await;
}

async fn some<T>(work: &mut Option<Boxed<T>>) -> T {
    match work {
        Some(work) => work.await,
        None => std::future::pending().await,
    }
}

/// Receives from `rx`; never resolves without one.
async fn from_some<T>(rx: &mut Option<mpsc::Receiver<T>>) -> Option<T> {
    match rx {
        Some(rx) => rx.recv().await,
        None => std::future::pending().await,
    }
}

struct Owner<B, F, P> {
    device_id: String,
    new_ble: F,
    publish: P,
    state: State,
    view: LinkView,
    link: Option<Arc<B>>,
    /// The one thing running: a wait, a connect attempt, an operation, a session or a close. Each
    /// ends by itself, soon after `signal` says stop.
    work: Option<Work<B>>,
    signal: watch::Sender<Signal>,
    notes: mpsc::UnboundedReceiver<Note>,
    status: Option<mpsc::Receiver<DeviceStatus>>,
    jobs: VecDeque<Job<B>>,
    record: Option<(bool, Vec<RecordReply>)>,
    /// Retry fast until then.
    fast_until: Instant,
    /// The link, or the running session, counts as dead then.
    silent_at: Instant,
    keepalive_at: Instant,
}

/// Starts `device_id`'s owner, idle. `new_ble` builds a transport per attempt; `publish` gets every
/// change of the view. The caller spawns the returned task.
pub(super) fn owner<B, F, Fut, P>(device_id: &str, new_ble: F, publish: P) -> (LinkHandle<B>, impl Future<Output = ()> + Send)
where
    B: BleTransport + 'static,
    F: Fn() -> Fut + Send + 'static,
    Fut: Future<Output = Result<B, TransportError>> + Send + 'static,
    P: Fn(LinkView) + Send + 'static,
{
    let (tx, asks) = mpsc::unbounded_channel();
    let now = Instant::now();
    let owner = Owner {
        device_id: device_id.to_string(),
        new_ble,
        publish,
        state: State::Idle,
        view: LinkView::new(device_id),
        link: None,
        work: None,
        signal: watch::Sender::new(Signal::Run),
        notes: mpsc::unbounded_channel().1,
        status: None,
        jobs: VecDeque::new(),
        record: None,
        fast_until: now,
        silent_at: now,
        keepalive_at: now,
    };
    (LinkHandle(tx), owner.run(asks))
}

impl<B, F, Fut, P> Owner<B, F, P>
where
    B: BleTransport + 'static,
    F: Fn() -> Fut + Send + 'static,
    Fut: Future<Output = Result<B, TransportError>> + Send + 'static,
    P: Fn(LinkView) + Send + 'static,
{
    async fn run(mut self, mut asks: mpsc::UnboundedReceiver<Ask<B>>) {
        let mut open = true;
        while open || self.state != State::Idle {
            if self.state == State::Ready {
                self.begin_next();
            }
            let in_session = matches!(self.state, State::Wifi | State::HandedOff);
            let linked = in_session || matches!(self.state, State::Ready | State::Busy);
            let expiry = self.jobs.iter().map(|j| j.until).min().filter(|_| !in_session);
            tokio::select! {
                ask = asks.recv(), if open => match ask {
                    Some(ask) => self.ask(ask),
                    None => {
                        open = false;
                        self.step(Event::Stop);
                    }
                },
                end = some(&mut self.work) => {
                    self.work = None;
                    self.ended(end);
                }
                Some(note) = self.notes.recv(), if in_session => {
                    self.silent_at = Instant::now() + SESSION_SILENCE;
                    if matches!(note, Note::HandedOff) {
                        self.step(Event::HandOff);
                    }
                }
                status = from_some(&mut self.status) => match status {
                    Some(status) => {
                        if !in_session {
                            self.silent_at = Instant::now() + STATUS_SILENCE;
                        }
                        self.saw(status);
                        self.publish();
                    }
                    None => {
                        self.status = None;
                        // The logger drops Bluetooth during a session on purpose.
                        if !in_session {
                            self.lost(FAST_WINDOW);
                        }
                    }
                },
                _ = sleep_until(self.silent_at), if linked => self.lost(if in_session { WIFI_LOST_WINDOW } else { FAST_WINDOW }),
                _ = sleep_until(self.keepalive_at), if self.state == State::Ready => self.keep_alive(),
                _ = sleep_until(expiry.unwrap_or(self.silent_at)), if expiry.is_some() => {
                    let now = Instant::now();
                    self.jobs.retain(|j| j.until > now);
                }
            }
        }
    }

    fn publish(&self) {
        (self.publish)(self.view.clone());
    }

    fn saw(&mut self, status: DeviceStatus) {
        self.view.status = Some(status.into());
        self.view.status_at_ms = Some(idl_rs::time::now_ms() as u64);
    }

    fn lost(&mut self, window: Duration) {
        self.fast_until = Instant::now() + window;
        self.step(Event::Lost);
    }

    fn step(&mut self, event: Event) {
        let retry = if Instant::now() < self.fast_until { FAST_RETRY } else { SLOW_RETRY };
        self.step_after(event, retry);
    }

    /// Moves to the state `event` leads to and starts that state's work. A retry waits `retry`.
    fn step_after(&mut self, event: Event, retry: Duration) {
        let Some(to) = next(self.state, event) else { return };
        let from = std::mem::replace(&mut self.state, to);
        let now = Instant::now();
        match to {
            State::Seeking | State::Returning => self.retry(retry),
            State::Connecting => self.connect(),
            State::Ready if from == State::Connecting || from == State::Wifi => {
                self.silent_at = now + STATUS_SILENCE;
            }
            State::Wifi => self.silent_at = now + SESSION_SILENCE,
            State::Closing => {
                let wound_up = self.wind_up();
                self.work = Some(Box::pin(async move {
                    wound_up.await;
                    End::Closed
                }));
                self.jobs.clear();
                self.record = None;
                self.view = LinkView::new(&self.device_id);
            }
            _ => {}
        }
        // A record request stays pending while it is being carried out.
        let pending = if to == State::Busy { self.view.pending_record } else { self.record_waits() };
        let phase = phase_of(to);
        if (phase, pending) != (self.view.phase, self.view.pending_record) || to == State::Closing {
            (self.view.phase, self.view.pending_record) = (phase, pending);
            self.publish();
        }
    }

    fn ask(&mut self, ask: Ask<B>) {
        let wanted = !matches!(self.state, State::Idle | State::Closing);
        match ask {
            Ask::Want if wanted => {
                self.view.error = None;
                self.publish();
                self.try_now();
            }
            Ask::Want => {
                self.fast_until = Instant::now() + FAST_WINDOW;
                self.step_after(Event::Want, Duration::ZERO);
            }
            Ask::Stop => self.step(Event::Stop),
            Ask::Kick => self.try_now(),
            Ask::CancelSession => self.end_session(Signal::Cancel),
            Ask::Record { start, done } if wanted => {
                let mut waiting = self.record.take().map_or_else(Vec::new, |(_, waiting)| waiting);
                waiting.push(done);
                self.record = Some((start, waiting));
                if start {
                    self.end_session(Signal::Record);
                }
                self.view.pending_record = start;
                self.publish();
            }
            Ask::Job(job) if wanted => self.jobs.push_back(job),
            Ask::Record { .. } | Ask::Job(_) => {}
        }
    }

    fn try_now(&mut self) {
        self.fast_until = Instant::now() + FAST_WINDOW;
        if matches!(self.state, State::Seeking | State::Returning) {
            self.signal.send_replace(Signal::Cancel);
        }
    }

    fn record_waits(&self) -> bool {
        matches!(self.record, Some((true, _)))
    }

    fn end_session(&mut self, how: Signal) {
        if matches!(self.state, State::Wifi | State::HandedOff) {
            self.signal.send_replace(how);
        }
    }

    fn ended(&mut self, end: End<B>) {
        if matches!(end, End::Job(_)) && matches!(self.state, State::Wifi | State::HandedOff) {
            // Requests made during a session wait for the link from now on.
            self.jobs.iter_mut().for_each(|job| job.until = Instant::now() + READY_WAIT);
        }
        match end {
            End::Due => self.step(Event::Due),
            End::Closed => self.step(Event::Closed),
            End::Opened(opened) => {
                self.link = Some(opened.link);
                self.status = opened.watch;
                self.view.info = Some(opened.info);
                self.view.error = None;
                if let Some(status) = opened.status {
                    self.saw(status);
                }
                self.keepalive_at = Instant::now() + KEEPALIVE;
                self.step(Event::Opened);
            }
            End::OpenFailed(error) => {
                self.view.error = Some(error);
                self.step(Event::OpenFailed);
            }
            End::Job(None) => self.lost(FAST_WINDOW),
            End::Job(Some(Done { after, status, reply })) => {
                let read = status.is_some();
                if let Some(status) = status {
                    self.saw(status);
                }
                let (event, retry, window) = match after {
                    After::Connected => (Event::Finished, FAST_RETRY, FAST_WINDOW),
                    After::WifiClosed => (Event::Left, FAST_RETRY, FAST_WINDOW),
                    After::WifiLost => (Event::Left, FAST_RETRY, WIFI_LOST_WINDOW),
                    After::Restarting => (Event::Left, BOOT_WAIT, FAST_WINDOW),
                    After::PoweredOff => {
                        self.view.info = None;
                        self.view.status = None;
                        self.view.error = Some(IpcError::new(IpcErrorKind::Ble, "the logger is off: press its button to turn it on"));
                        (Event::Left, SLOW_RETRY, Duration::ZERO)
                    }
                };
                self.fast_until = Instant::now() + window;
                self.step_after(event, retry);
                if read {
                    self.publish();
                }
                reply();
            }
        }
    }

    /// Ends the running work and closes the link; the returned future finishes when both are done.
    fn wind_up(&mut self) -> Boxed<()> {
        self.signal.send_replace(Signal::Stop);
        self.status = None;
        let (work, link) = (self.work.take(), self.link.take());
        Box::pin(async move {
            if let Some(work) = work {
                match work.await {
                    End::Opened(opened) => close(&*opened.link).await,
                    End::Job(Some(done)) => (done.reply)(),
                    _ => {}
                }
            }
            if let Some(link) = link {
                close(&*link).await;
            }
        })
    }

    fn new_signal(&mut self) -> watch::Receiver<Signal> {
        let (tx, rx) = watch::channel(Signal::Run);
        self.signal = tx;
        rx
    }

    fn retry(&mut self, wait: Duration) {
        let wound_up = self.wind_up();
        let mut signal = self.new_signal();
        self.work = Some(Box::pin(async move {
            wound_up.await;
            let _ = timeout(wait, signalled(&mut signal, |s| *s != Signal::Run)).await;
            End::Due
        }));
    }

    fn connect(&mut self) {
        let mut signal = self.new_signal();
        let device_id = self.device_id.clone();
        let opening = (self.new_ble)();
        self.work = Some(Box::pin(async move {
            let mut ble = None;
            let attempt = async {
                let ble = ble.insert(opening.await?);
                let info = ble.connect(&device_id).await?;
                Ok::<_, IpcError>((info, ble.watch_status().await.ok(), ble.read_status().await.ok()))
            };
            let result = tokio::select! {
                result = timeout(CONNECT_LIMIT, attempt) => result.unwrap_or_else(|_| Err(no_answer())),
                _ = signalled(&mut signal, |s| *s != Signal::Run) => Err(no_answer()),
            };
            match (result, ble) {
                (Ok((info, watch, status)), Some(ble)) => {
                    crate::platform::remember_name(&device_id, &info.name);
                    End::Opened(Opened { link: Arc::new(ble), info: info.into(), watch, status })
                }
                (result, ble) => {
                    // An abandoned attempt left open would keep an Android GATT client per try.
                    if let Some(ble) = ble {
                        close(&ble).await;
                    }
                    End::OpenFailed(result.err().unwrap_or_else(no_answer))
                }
            }
        }));
    }

    /// Starts the next waiting request: Record first.
    fn begin_next(&mut self) {
        if let Some((start, waiting)) = self.record.take() {
            let run: Run<B> = Box::new(move |ble, _| {
                Box::pin(async move {
                    let result = set_recording(&*ble, start).await;
                    let status = result.as_ref().ok().cloned();
                    let reply: Reply = Box::new(move || waiting.into_iter().for_each(|done| drop(done.send(result.clone()))));
                    Done { after: After::Connected, status, reply }
                })
            });
            self.begin(Some(QUICK), run);
        } else if let Some(job) = self.jobs.pop_front() {
            self.begin(job.limit, job.run);
        }
    }

    fn keep_alive(&mut self) {
        self.keepalive_at = Instant::now() + KEEPALIVE;
        // The result doesn't matter: older firmware rejects the byte, and silence finds a dead link.
        let run: Run<B> = Box::new(|ble, _| {
            Box::pin(async move {
                let _ = timeout(KEEPALIVE, ble.send_command(ControlCommand::Keepalive)).await;
                Done { after: After::Connected, status: None, reply: Box::new(|| {}) }
            })
        });
        self.begin(Some(QUICK), run);
    }

    fn begin(&mut self, limit: Option<Duration>, run: Run<B>) {
        let Some(link) = self.link.clone() else { return };
        let mut signal = self.new_signal();
        let (tx, notes) = mpsc::unbounded_channel();
        self.notes = notes;
        let session = Session { signal: signal.clone(), notes: tx };
        self.work = Some(Box::pin(async move {
            let over = async {
                let stopped = signalled(&mut signal, |s| *s == Signal::Stop);
                match limit {
                    Some(limit) => drop(timeout(limit, stopped).await),
                    None => {
                        stopped.await;
                        sleep(SESSION_WIND_UP).await;
                    }
                }
            };
            tokio::select! {
                biased;
                done = run(link, session) => End::Job(Some(done)),
                _ = over => End::Job(None),
            }
        }));
        self.step(if limit.is_some() { Event::Operation } else { Event::Session });
    }
}

fn phase_of(state: State) -> LinkPhase {
    match state {
        State::Idle | State::Closing => LinkPhase::Idle,
        State::Seeking => LinkPhase::Seeking,
        State::Returning => LinkPhase::Returning,
        State::Connecting => LinkPhase::Connecting,
        State::Ready | State::Busy => LinkPhase::Ready,
        State::Wifi => LinkPhase::Wifi,
        State::HandedOff => LinkPhase::HandedOff,
    }
}

#[cfg(test)]
mod tests {
    use super::super::fake::{Does, FakeBle, FakeLogger};
    use super::super::mode::over_wifi;
    use super::*;

    const MINUTE: Duration = Duration::from_secs(60);

    async fn until(views: &mut mpsc::UnboundedReceiver<LinkView>, phase: LinkPhase) -> LinkView {
        loop {
            let view = views.recv().await.expect("the owner is running");
            if view.phase == phase {
                return view;
            }
        }
    }

    /// Runs a WiFi session on `owner` that reports something every 10 s for `length`.
    fn session(owner: &LinkHandle<FakeBle>, logger: &FakeLogger, length: Duration) -> tokio::task::JoinHandle<Result<bool, IpcError>> {
        let (owner, wifi) = (owner.clone(), logger.wifi());
        tokio::spawn(async move {
            owner
                .session(move |ble, session| async move {
                    let session = &session;
                    let work = |_| async move {
                        let ends = Instant::now() + length;
                        while Instant::now() < ends {
                            tokio::select! {
                                _ = session.ended() => return Ok(false),
                                _ = sleep(Duration::from_secs(10)) => session.alive(),
                            }
                        }
                        Ok(true)
                    };
                    over_wifi(&*ble, session, async { Ok(wifi) }, false, work).await
                })
                .await
        })
    }

    #[tokio::test(start_paused = true)]
    async fn want_reachable_logger_connects_once_and_streams_status() {
        // Arrange
        let logger = FakeLogger::new();

        // Act
        let (_owner, mut views) = logger.paired();
        let ready = until(&mut views, LinkPhase::Ready).await;
        sleep(MINUTE).await;

        // Assert
        assert_eq!(ready.info.unwrap().name, "IDL1-TEST");
        assert!(ready.status.is_some());
        assert_eq!(logger.get().connects, 1);
        assert!(logger.sent(ControlCommand::Keepalive) >= 11);
    }

    #[tokio::test(start_paused = true)]
    async fn want_attempts_that_fail_or_hang_are_closed_and_tried_again() {
        // Arrange
        let logger = FakeLogger::new();
        logger.get().connect = Does::Hang;
        let (_owner, mut views) = logger.paired();
        sleep(MINUTE).await;
        logger.get().connect = Does::Fail;
        sleep(MINUTE).await;

        // Act
        logger.get().connect = Does::Work;
        let ready = until(&mut views, LinkPhase::Ready).await;

        // Assert
        assert!(ready.error.is_none());
        assert_eq!(logger.counts(|l| (l.open, l.most_open)), (1, 1));
    }

    #[tokio::test(start_paused = true)]
    async fn connect_first_status_read_hangs_ends_the_attempt() {
        // Arrange
        let logger = FakeLogger::new();
        logger.get().reads = Does::Hang;

        // Act
        let (_owner, mut views) = logger.paired();
        until(&mut views, LinkPhase::Connecting).await;
        let failed = tokio::time::timeout(MINUTE, until(&mut views, LinkPhase::Seeking)).await.unwrap();

        // Assert
        assert!(failed.error.is_some());
    }

    #[tokio::test(start_paused = true)]
    async fn ready_logger_goes_silent_reconnects() {
        // Arrange
        let logger = FakeLogger::new();
        let (_owner, mut views) = logger.paired();
        until(&mut views, LinkPhase::Ready).await;

        // Act
        logger.get().publishes = false;
        until(&mut views, LinkPhase::Seeking).await;
        logger.get().publishes = true;
        until(&mut views, LinkPhase::Ready).await;

        // Assert
        assert_eq!(logger.counts(|l| (l.connects, l.most_open)), (2, 1));
    }

    #[tokio::test(start_paused = true)]
    async fn operation_that_hangs_answers_with_an_error_and_reconnects() {
        // Arrange
        let logger = FakeLogger::new();
        let (owner, mut views) = logger.paired();
        until(&mut views, LinkPhase::Ready).await;
        logger.get().commands = Does::Hang;

        // Act
        let record = tokio::time::timeout(MINUTE, owner.record(true)).await.unwrap();
        logger.get().commands = Does::Work;
        until(&mut views, LinkPhase::Seeking).await;
        let again = owner.record(true).await;

        // Assert
        assert_eq!(record.unwrap_err().kind, IpcErrorKind::Ble);
        assert_eq!(again.unwrap().logging, Some(true));
    }

    #[tokio::test(start_paused = true)]
    async fn stop_during_a_session_leaves_wifi_mode_and_releases_the_link() {
        for handoff in [Does::Work, Does::Fail] {
            // Arrange
            let logger = FakeLogger::new();
            logger.get().handoff = handoff;
            let (owner, mut views) = logger.paired();
            let session = session(&owner, &logger, 10 * MINUTE);
            until(&mut views, LinkPhase::Wifi).await;
            sleep(MINUTE).await;

            // Act
            owner.stop();
            until(&mut views, LinkPhase::Idle).await;
            let answer = session.await.unwrap();
            sleep(MINUTE).await;

            // Assert
            assert!(!answer.unwrap());
            assert_eq!(logger.get().status.wifi_on, Some(false));
            assert_eq!(logger.counts(|l| (l.open, l.connects)), (0, 1));
        }
    }

    #[tokio::test(start_paused = true)]
    async fn want_straight_after_stop_connects_again() {
        // Arrange
        let logger = FakeLogger::new();
        let (owner, mut views) = logger.paired();
        until(&mut views, LinkPhase::Ready).await;

        // Act
        owner.stop();
        owner.want();
        let status = owner.operation(QUICK, |ble| async move { Ok(ble.read_status().await?) }).await;

        // Assert
        assert!(status.is_ok());
        assert_eq!(logger.counts(|l| (l.connects, l.most_open)), (2, 1));
    }

    #[tokio::test(start_paused = true)]
    async fn want_again_while_away_tries_now_and_clears_the_error() {
        // Arrange
        let logger = FakeLogger::new();
        logger.get().connect = Does::Fail;
        let (owner, mut views) = logger.paired();
        // Away from the instant a retry is due, which would publish a view of its own.
        sleep(5 * MINUTE + FAST_RETRY / 2).await;
        let away = std::iter::from_fn(|| views.try_recv().ok()).last().unwrap();
        logger.get().connect = Does::Work;

        // Act
        owner.want();
        let asked = views.recv().await.unwrap();
        let ready = timeout(Duration::from_secs(1), until(&mut views, LinkPhase::Ready)).await;

        // Assert
        assert!(away.error.is_some() && asked.error.is_none());
        assert!(ready.is_ok());
    }

    #[tokio::test(start_paused = true)]
    async fn session_that_keeps_reporting_runs_for_an_hour() {
        // Arrange
        let logger = FakeLogger::new();
        let (owner, mut views) = logger.paired();

        // Act
        let whole = session(&owner, &logger, 60 * MINUTE).await.unwrap();
        until(&mut views, LinkPhase::Returning).await;
        until(&mut views, LinkPhase::Ready).await;

        // Assert
        assert!(whole.unwrap());
        assert_eq!(logger.counts(|l| (l.connects, l.most_open)), (2, 1));
    }

    #[tokio::test(start_paused = true)]
    async fn session_on_a_dead_link_fails_within_seconds() {
        // Arrange
        let logger = FakeLogger::new();
        let (owner, mut views) = logger.paired();
        until(&mut views, LinkPhase::Ready).await;
        logger.get().commands = Does::Hang;

        // Act
        let answer = timeout(2 * QUICK, session(&owner, &logger, MINUTE)).await.unwrap().unwrap();

        // Assert
        assert_eq!(answer.unwrap_err().kind, IpcErrorKind::Ble);
    }

    #[tokio::test(start_paused = true)]
    async fn session_that_reports_nothing_is_ended() {
        // Arrange
        let logger = FakeLogger::new();
        let (owner, mut views) = logger.paired();
        let stuck = owner.clone();

        // Act
        let answer = tokio::spawn(async move { stuck.session(|_, _| std::future::pending::<(Result<(), _>, _)>()).await });
        until(&mut views, LinkPhase::Wifi).await;
        until(&mut views, LinkPhase::Ready).await;

        // Assert
        assert!(answer.await.unwrap().is_err());
        assert_eq!(logger.get().most_open, 1);
    }

    #[tokio::test(start_paused = true)]
    async fn record_during_a_session_ends_it_with_a_recording() {
        // Arrange
        let logger = FakeLogger::new();
        let (owner, mut views) = logger.paired();
        let session = session(&owner, &logger, 10 * MINUTE);
        until(&mut views, LinkPhase::HandedOff).await;

        // Act
        let status = owner.record(true).await.unwrap();

        // Assert
        assert_eq!(status.logging, Some(true));
        assert_eq!(logger.get().posts, ["handoff", "record"]);
        assert_eq!(logger.sent(ControlCommand::StartLogging), 0);
        assert!(!session.await.unwrap().unwrap());
    }

    #[tokio::test(start_paused = true)]
    async fn record_with_the_logger_away_is_shown_pending_and_sent_when_it_is_back() {
        // Arrange
        let logger = FakeLogger::new();
        logger.get().connect = Does::Fail;
        let (owner, mut views) = logger.paired();
        let recording = tokio::spawn({
            let owner = owner.clone();
            async move { owner.record(true).await }
        });
        sleep(5 * MINUTE).await;
        let waiting = std::iter::from_fn(|| views.try_recv().ok()).last().unwrap();

        // Act
        logger.get().connect = Does::Work;
        owner.kick();
        let status = recording.await.unwrap().unwrap();
        let after = until(&mut views, LinkPhase::Ready).await;
        let after = if after.pending_record { until(&mut views, LinkPhase::Ready).await } else { after };

        // Assert
        assert!(waiting.pending_record);
        assert_eq!(status.logging, Some(true));
        assert!(!after.pending_record);
        assert_eq!(after.status.unwrap().logging, Some(true));
    }

    #[tokio::test(start_paused = true)]
    async fn record_in_wifi_mode_leaves_it_first() {
        // Arrange
        let logger = FakeLogger::new();
        logger.get().status.wifi_on = Some(true);
        let (owner, _views) = logger.paired();

        // Act
        let status = owner.record(true).await.unwrap();

        // Assert
        assert_eq!(status.logging, Some(true));
        let sent: Vec<_> = logger.get().sent.iter().copied().filter(|c| *c != ControlCommand::Keepalive).collect();
        assert_eq!(sent, [ControlCommand::WifiOff, ControlCommand::StartLogging]);
    }

    #[tokio::test(start_paused = true)]
    async fn power_off_link_is_closed_and_the_view_says_so() {
        // Arrange
        let logger = FakeLogger::new();
        let (owner, mut views) = logger.paired();
        until(&mut views, LinkPhase::Ready).await;

        // Act
        let done = owner
            .parting(QUICK, After::PoweredOff, |ble| async move { Ok(ble.send_command(ControlCommand::PowerOff).await?) })
            .await;
        let off = until(&mut views, LinkPhase::Returning).await;

        // Assert
        assert!(done.is_ok());
        assert!(off.info.is_none() && off.error.unwrap().message.contains("off"));
        assert_eq!(logger.get().open, 0);
    }

    /// A small linear congruential generator: the same events for the same seed.
    struct Random(u64);

    impl Random {
        fn below(&mut self, n: u64) -> u64 {
            self.0 = self.0.wrapping_mul(6364136223846793005).wrapping_add(1442695040888963407);
            (self.0 >> 33) % n
        }
    }

    #[tokio::test(start_paused = true)]
    async fn random_events_never_open_two_links_and_answer_every_request() {
        for seed in 0..200 {
            // Arrange
            let mut random = Random(seed);
            let logger = FakeLogger::new();
            let (owner, mut views) = logger.paired();
            let mut requests = Vec::new();

            // Act
            for _ in 0..60 {
                let does = [Does::Work, Does::Work, Does::Fail, Does::Hang][random.below(4) as usize];
                match random.below(14) {
                    0 => owner.want(),
                    1 => owner.stop(),
                    2 => owner.kick(),
                    3 => owner.cancel_session(),
                    4 => logger.get().connect = does,
                    5 => logger.get().reads = does,
                    6 => logger.get().commands = does,
                    7 => logger.get().handoff = does,
                    8 => logger.get().wifi = does,
                    9 => logger.get().publishes = does == Does::Work,
                    10 => requests.push(session(&owner, &logger, Duration::from_secs(random.below(400)))),
                    11 | 12 => {
                        let (owner, start) = (owner.clone(), random.below(2) == 0);
                        requests.push(tokio::spawn(async move { owner.record(start).await.map(|_| true) }));
                    }
                    _ => {
                        let owner = owner.clone();
                        let push = |ble: Arc<FakeBle>| async move { Ok(ble.push_config(b"{}").await?) };
                        requests.push(tokio::spawn(async move { owner.parting(BULK, After::Restarting, push).await.map(|()| true) }));
                    }
                }
                sleep(Duration::from_millis(random.below(20_000))).await;
                assert!(logger.get().open <= 1, "seed {seed}");
            }
            owner.stop();
            sleep(MINUTE).await;

            // Assert
            assert_eq!(logger.get().open, 0, "seed {seed}: Stop releases the link");
            assert_eq!(std::iter::from_fn(|| views.try_recv().ok()).last().unwrap().phase, LinkPhase::Idle, "seed {seed}");
            assert_eq!(logger.get().most_open, 1, "seed {seed}");
            for request in requests {
                let answered = tokio::time::timeout(Duration::ZERO, request).await;
                assert!(answered.is_ok(), "seed {seed}: a request was never answered");
            }
        }
    }
}
