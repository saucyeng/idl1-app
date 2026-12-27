//! The agent in the app's Chat: a rider's question goes to Claude, which runs `idl-rs` commands on the
//! library and edits workbooks until it has an answer. `docs/specs/analysis-agent.md` says what it is for.
//!
//! One [`Agent`] is managed state. It owns every chat, which are running, and what the UI is told.

use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::{Arc, Mutex};

use idl_rs::time::now_ms;
use tauri::ipc::Channel;
use tokio::sync::watch;

use crate::error::{IpcError, IpcErrorKind};

mod account;
mod chat;
mod models;
mod tools;
mod turn;

pub use account::AccountView;
pub use chat::{ChatItem, ChatSummary, ChatView, StepState};
pub use models::ModelView;

/// What the UI is told while chats run.
#[derive(Debug, Clone, serde::Serialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum AgentEvent {
    /// A chat has something new. Replaces what the UI holds.
    Chat { chat: ChatView },
    /// The reply being written, whole so far. Over once the chat itself is told of.
    Writing { chat_id: String, text: String },
}

/// A chat with a question being answered.
struct Run {
    /// Set to `true` to stop it.
    stop: watch::Sender<bool>,
}

/// Every chat, and Claude's account (managed state).
pub struct Agent {
    account: account::Account,
    /// One `.jsonl` file per chat.
    chats_dir: PathBuf,
    data_root: PathBuf,
    /// The system prompt, the same for every request: caching depends on it.
    prompt: String,
    runs: Mutex<HashMap<String, Run>>,
    watchers: Mutex<Vec<Channel<AgentEvent>>>,
}

impl Agent {
    /// `config_dir` holds the account and `app_data_dir` the chats: neither is in the library, so
    /// neither syncs.
    pub fn new(config_dir: &std::path::Path, app_data_dir: &std::path::Path, data_root: PathBuf, app_version: &str) -> Self {
        Self {
            account: account::Account::at(config_dir),
            chats_dir: app_data_dir.join("chats"),
            data_root,
            prompt: turn::system_prompt(app_version),
            runs: Mutex::default(),
            watchers: Mutex::default(),
        }
    }

    fn tell(&self, event: AgentEvent) {
        self.watchers.lock().unwrap().retain(|ch| ch.send(event.clone()).is_ok());
    }

    /// `chat` as the UI draws it.
    fn view(&self, chat: &chat::Chat) -> ChatView {
        chat.view(self.runs.lock().unwrap().contains_key(chat.id()))
    }

    fn tell_chat(&self, chat: &chat::Chat) {
        self.tell(AgentEvent::Chat { chat: self.view(chat) });
    }

    /// Claims the right to run `id`; `conflict` if it already runs.
    fn claim(&self, id: &str) -> Result<watch::Receiver<bool>, IpcError> {
        let mut runs = self.runs.lock().unwrap();
        if runs.contains_key(id) {
            return Err(IpcError::new(IpcErrorKind::Conflict, "this chat is still answering"));
        }
        let (stop, stopped) = watch::channel(false);
        runs.insert(id.to_string(), Run { stop });
        Ok(stopped)
    }

    /// Answers `chat`'s last question, telling the UI as it goes, then lets go of the chat.
    async fn answer(&self, mut chat: chat::Chat, claude: turn::Claude, stopped: watch::Receiver<bool>) {
        let result = turn::answer(&mut chat, &claude, &self.data_root, stopped, |progress| match progress {
            turn::Progress::Chat(chat) => self.tell_chat(chat),
            turn::Progress::Writing { chat_id, text } => {
                self.tell(AgentEvent::Writing { chat_id: chat_id.to_string(), text: text.to_string() });
            }
        })
        .await;
        if let Err(error) = result {
            chat.failed(error);
        }
        self.runs.lock().unwrap().remove(chat.id());
        self.tell_chat(&chat);
    }
}

/// Every change to a chat from now on, as [`AgentEvent`]s (C3 §3.18).
#[tauri::command]
pub fn agent_watch(agent: tauri::State<'_, Arc<Agent>>, on_event: Channel<AgentEvent>) {
    agent.watchers.lock().unwrap().push(on_event);
}

/// Whose account the agent uses, and the models to pick from. The key itself never leaves Rust.
#[tauri::command(async)]
pub fn agent_account(agent: tauri::State<'_, Arc<Agent>>) -> Result<AccountView, IpcError> {
    agent.account.view()
}

/// Saves an API key once Claude accepts it, or forgets it when `key` is empty.
#[tauri::command]
pub async fn set_agent_key(agent: tauri::State<'_, Arc<Agent>>, key: String) -> Result<AccountView, IpcError> {
    let key = key.trim();
    if !key.is_empty() {
        turn::check_key(key).await?;
    }
    agent.account.set_key(key)?;
    agent.account.view()
}

/// Picks the model that answers from now on.
#[tauri::command(async)]
pub fn set_agent_model(agent: tauri::State<'_, Arc<Agent>>, model: String) -> Result<AccountView, IpcError> {
    agent.account.set_model(&model)?;
    agent.account.view()
}

/// Every chat, the last used first.
#[tauri::command(async)]
pub fn list_chats(agent: tauri::State<'_, Arc<Agent>>) -> Result<Vec<ChatSummary>, IpcError> {
    chat::list(&agent.chats_dir)
}

/// One chat, whole.
#[tauri::command(async)]
pub fn read_chat(agent: tauri::State<'_, Arc<Agent>>, chat_id: String) -> Result<ChatView, IpcError> {
    Ok(agent.view(&chat::Chat::open(&agent.chats_dir, &chat_id)?))
}

/// Asks `text` in a chat, or in a new one when `chat_id` is absent; an empty `text` carries on with an
/// answer that stopped or failed. Returns at once: the answer arrives through `agent_watch`.
///
/// `context` is what the rider is looking at and `local_time` their clock, for the agent to read.
#[tauri::command(async)]
pub fn send_chat(
    agent: tauri::State<'_, Arc<Agent>>,
    chat_id: Option<String>,
    text: String,
    context: crate::commands::docs::AgentContextArg,
    local_time: String,
) -> Result<ChatView, IpcError> {
    crate::commands::docs::check_context(&context)?;
    let agent = agent.inner().clone();
    let claude = turn::Claude::new(agent.account.key()?, agent.account.model()?, agent.prompt.clone())?;
    let mut chat = match &chat_id {
        Some(id) => chat::Chat::open(&agent.chats_dir, id)?,
        None => chat::Chat::start(&agent.chats_dir, context.session_id.clone(), now_ms()),
    };
    let stopped = agent.claim(chat.id())?;
    let asked = match text.trim() {
        "" => Ok(()),
        text => chat.ask(text, &chat::context_note(&context, &local_time), now_ms()),
    };
    if let Err(error) = asked {
        agent.runs.lock().unwrap().remove(chat.id());
        return Err(error);
    }
    let view = agent.view(&chat);
    agent.tell(AgentEvent::Chat { chat: view.clone() });
    tauri::async_runtime::spawn(async move { agent.answer(chat, claude, stopped).await });
    Ok(view)
}

/// Stops the answer being written. What it already did stays done.
#[tauri::command]
pub fn stop_chat(agent: tauri::State<'_, Arc<Agent>>, chat_id: String) {
    if let Some(run) = agent.runs.lock().unwrap().get(&chat_id) {
        let _ = run.stop.send(true);
    }
}

/// Deletes one chat. The workbooks it wrote stay.
#[tauri::command(async)]
pub fn delete_chat(agent: tauri::State<'_, Arc<Agent>>, chat_id: String) -> Result<(), IpcError> {
    if agent.runs.lock().unwrap().contains_key(&chat_id) {
        return Err(IpcError::new(IpcErrorKind::Conflict, "this chat is still answering; stop it first"));
    }
    chat::delete_chat_file(&agent.chats_dir, &chat_id)
}
