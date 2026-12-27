//! One chat: the messages between the rider, Claude and the tools, kept word for word in a file that
//! only grows. Claude is sent them back unchanged, and [`ChatView`] is what the UI draws from them.

use std::io::{BufRead, Read, Seek, SeekFrom, Write};
use std::path::{Path, PathBuf};

use anthropic::types::beta::messages::{
    BetaContentBlockParam, BetaMessage, BetaMessageParam, BetaToolResultBlockParam,
};
use idl_rs::time::now_ms;
use serde_json::Value;

use super::tools;
use crate::commands::docs::AgentContextArg;
use crate::error::{IpcError, IpcErrorKind};

/// Opens the note about what the rider is looking at, which the UI leaves out.
const CONTEXT: &str = "<context>";

/// The most characters of the first question that name a chat.
const TITLE_CHARS: usize = 80;

/// The file's first line.
#[derive(Debug, Clone, serde::Serialize, serde::Deserialize)]
struct Header {
    id: String,
    /// The ride it was started from, if any.
    session_id: Option<String>,
    started_ms: i64,
}

/// Every other line: one message.
#[derive(Debug, Clone, serde::Serialize, serde::Deserialize)]
struct Turn {
    at_ms: i64,
    /// As the API has it: `{"role", "content"}`.
    message: Value,
    /// What Claude's message cost.
    #[serde(default)]
    cost_usd: f64,
}

/// Where a step stands.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "snake_case")]
pub enum StepState {
    Running,
    Done,
    Failed,
}

/// One thing in a chat, in order.
#[derive(Debug, Clone, PartialEq, serde::Serialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum ChatItem {
    /// What the rider asked.
    You { text: String },
    /// What Claude answered, as Markdown.
    Reply { text: String },
    /// What Claude said it was doing, between steps.
    Note { text: String },
    /// Something it did.
    Step {
        text: String,
        state: StepState,
        /// The file name of the workbook it wrote, if it wrote one.
        workbook: Option<String>,
    },
}

/// A chat as the UI draws it.
#[derive(Debug, Clone, serde::Serialize)]
pub struct ChatView {
    pub id: String,
    pub title: String,
    /// The ride it was started from, if any.
    pub session_id: Option<String>,
    pub items: Vec<ChatItem>,
    /// Whether an answer is being worked on.
    pub running: bool,
    /// Whether the last question still lacks its answer.
    pub unfinished: bool,
    /// Why the last answer stopped, until the next one starts.
    pub error: Option<IpcError>,
    /// About what the chat has cost, in US dollars.
    pub cost_usd: f64,
}

/// A chat in the list of them.
#[derive(Debug, Clone, PartialEq, serde::Serialize)]
pub struct ChatSummary {
    pub id: String,
    pub title: String,
    pub session_id: Option<String>,
    /// When it last changed, ms since the Unix epoch.
    pub used_ms: i64,
}

pub(super) struct Chat {
    path: PathBuf,
    header: Header,
    turns: Vec<Turn>,
    error: Option<IpcError>,
}

fn io(what: &str, e: std::io::Error) -> IpcError {
    let kind = if e.kind() == std::io::ErrorKind::NotFound { IpcErrorKind::NotFound } else { IpcErrorKind::Io };
    IpcError::new(kind, format!("{what}: {e}"))
}

/// A chat's file. An id that could name anything else is `invalid_argument`.
fn path_of(dir: &Path, id: &str) -> Result<PathBuf, IpcError> {
    uuid::Uuid::parse_str(id).map_err(|_| IpcError::new(IpcErrorKind::InvalidArgument, "that is not a chat's id"))?;
    Ok(dir.join(format!("{id}.jsonl")))
}

/// Every chat in `dir`, the last used first. One that can't be read is left out.
pub(super) fn list(dir: &Path) -> Result<Vec<ChatSummary>, IpcError> {
    let entries = match std::fs::read_dir(dir) {
        Ok(entries) => entries,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(Vec::new()),
        Err(e) => return Err(io("reading the chats", e)),
    };
    let mut chats: Vec<ChatSummary> = entries.flatten().filter_map(|entry| summary(&entry.path())).collect();
    chats.sort_by_key(|chat| std::cmp::Reverse(chat.used_ms));
    Ok(chats)
}

/// Reads the two lines a summary needs, however long the chat is.
fn summary(path: &Path) -> Option<ChatSummary> {
    let file = std::fs::File::open(path).ok()?;
    let used = file.metadata().ok()?.modified().ok()?.duration_since(std::time::UNIX_EPOCH).ok()?;
    let mut lines = std::io::BufReader::new(file).lines();
    let header: Header = serde_json::from_str(&lines.next()?.ok()?).ok()?;
    let first: Turn = serde_json::from_str(&lines.next()?.ok()?).ok()?;
    Some(ChatSummary {
        id: header.id,
        title: title(std::slice::from_ref(&first)),
        session_id: header.session_id,
        used_ms: used.as_millis() as i64,
    })
}

/// Deletes one chat's file.
pub(super) fn delete_chat_file(dir: &Path, id: &str) -> Result<(), IpcError> {
    std::fs::remove_file(path_of(dir, id)?).map_err(|e| io("deleting the chat", e))
}

/// What the rider is looking at and their clock, for the agent to read with their question.
pub(super) fn context_note(context: &AgentContextArg, local_time: &str) -> String {
    let mut note = format!("{CONTEXT}The rider's clock says {}.", local_time.chars().take(60).collect::<String>());
    if let Some(id) = &context.session_id {
        note += &format!(" They are looking at the ride {id}.");
    }
    if let Some(workbook) = &context.workbook {
        note += &format!(" They have the workbook {workbook} open.");
    }
    note + "</context>"
}

impl Chat {
    /// A new chat. Its file is made with its first message.
    pub fn start(dir: &Path, session_id: Option<String>, started_ms: i64) -> Self {
        let id = uuid::Uuid::new_v4().to_string();
        let path = dir.join(format!("{id}.jsonl"));
        Self { path, header: Header { id, session_id, started_ms }, turns: Vec::new(), error: None }
    }

    /// Reads a chat. A line cut short by a crash is dropped.
    pub fn open(dir: &Path, id: &str) -> Result<Self, IpcError> {
        let path = path_of(dir, id)?;
        let text = std::fs::read_to_string(&path).map_err(|e| io("reading the chat", e))?;
        let broken = || IpcError::new(IpcErrorKind::Internal, "this chat's file is damaged");
        let mut lines = text.lines();
        let header = serde_json::from_str(lines.next().ok_or_else(broken)?).map_err(|_| broken())?;
        let turns = lines.filter_map(|line| serde_json::from_str(line).ok()).collect();
        Ok(Self { path, header, turns, error: None })
    }

    pub fn id(&self) -> &str {
        &self.header.id
    }

    /// Adds the rider's question.
    pub fn ask(&mut self, text: &str, context: &str, at_ms: i64) -> Result<(), IpcError> {
        let mut content = self.missing_results();
        content.push(BetaContentBlockParam::text(context));
        content.push(BetaContentBlockParam::text(text));
        self.add(BetaMessageParam::user(content), at_ms, 0.0)
    }

    /// Adds Claude's message.
    pub fn replied(&mut self, reply: BetaMessage, cost_usd: f64) -> Result<(), IpcError> {
        self.add(reply.into(), now_ms(), cost_usd)
    }

    /// Adds what the tools returned.
    pub fn did(&mut self, results: Vec<BetaToolResultBlockParam>) -> Result<(), IpcError> {
        self.add(BetaMessageParam::user(results), now_ms(), 0.0)
    }

    /// Answers the calls of a run that ended before its tools did: the API wants a result for each.
    pub fn settle(&mut self) -> Result<(), IpcError> {
        match self.missing_results() {
            missing if missing.is_empty() => Ok(()),
            missing => self.add(BetaMessageParam::user(missing), now_ms(), 0.0),
        }
    }

    /// A result for every call in the last message, if that is Claude's.
    fn missing_results(&self) -> Vec<BetaContentBlockParam> {
        let Some(last) = self.turns.last().filter(|t| t.message["role"] == "assistant") else { return Vec::new() };
        blocks(&last.message)
            .filter(|b| b["type"] == "tool_use")
            .map(|b| {
                BetaToolResultBlockParam::new(b["id"].as_str().unwrap_or_default())
                    .content("The app stopped before this finished.")
                    .is_error(true)
                    .into()
            })
            .collect()
    }

    /// Records why the answer stopped.
    pub fn failed(&mut self, error: IpcError) {
        self.error = Some(error);
    }

    /// Whether Claude has the next word.
    pub fn unfinished(&self) -> bool {
        self.turns.last().is_some_and(|t| t.message["role"] == "user") || !self.missing_results().is_empty()
    }

    /// Every message, to send.
    pub fn messages(&self) -> Result<Vec<BetaMessageParam>, IpcError> {
        self.turns
            .iter()
            .map(|t| BetaMessageParam::try_from(t.message.clone()))
            .collect::<Result<_, _>>()
            .map_err(|e| IpcError::new(IpcErrorKind::Internal, format!("this chat's file is damaged: {e}")))
    }

    /// Writes the message to the file, then holds it.
    fn add(&mut self, message: BetaMessageParam, at_ms: i64, cost_usd: f64) -> Result<(), IpcError> {
        let turn = Turn { at_ms, message: serde_json::json!(message), cost_usd };
        let mut lines = String::new();
        if self.turns.is_empty() {
            lines += &(serde_json::to_string(&self.header).expect("plain values") + "\n");
        }
        lines += &(serde_json::to_string(&turn).expect("plain values") + "\n");
        self.append(&lines).map_err(|e| io("saving the chat", e))?;
        self.turns.push(turn);
        Ok(())
    }

    fn append(&self, lines: &str) -> std::io::Result<()> {
        if let Some(dir) = self.path.parent() {
            std::fs::create_dir_all(dir)?;
        }
        let mut file = std::fs::OpenOptions::new().create(true).read(true).append(true).open(&self.path)?;
        // After a line cut short, start a new one rather than lose this too.
        let mut last = [b'\n'];
        if file.seek(SeekFrom::End(-1)).is_ok() {
            file.read_exact(&mut last)?;
        }
        let start = if last == [b'\n'] { "" } else { "\n" };
        file.write_all(format!("{start}{lines}").as_bytes())
    }

    pub fn view(&self, running: bool) -> ChatView {
        ChatView {
            id: self.header.id.clone(),
            title: title(&self.turns),
            session_id: self.header.session_id.clone(),
            items: items(&self.turns, running),
            running,
            unfinished: !running && self.unfinished(),
            error: self.error.clone(),
            cost_usd: self.turns.iter().map(|t| t.cost_usd).sum(),
        }
    }
}

/// A message's content blocks.
fn blocks(message: &Value) -> impl Iterator<Item = &Value> {
    message["content"].as_array().into_iter().flatten()
}

/// The start of the first question.
fn title(turns: &[Turn]) -> String {
    let asked = items(turns, false).into_iter().find_map(|item| match item {
        ChatItem::You { text } => Some(text),
        _ => None,
    });
    let line = asked.unwrap_or_default().lines().next().unwrap_or_default().to_string();
    match line.char_indices().nth(TITLE_CHARS) {
        Some((end, _)) => format!("{}…", line[..end].trim_end()),
        None => line,
    }
}

fn items(turns: &[Turn], running: bool) -> Vec<ChatItem> {
    let mut items = Vec::new();
    // Where each call's step is, by the call's id.
    let mut steps = std::collections::HashMap::new();
    for turn in turns {
        let from_rider = turn.message["role"] == "user";
        for block in blocks(&turn.message) {
            let text = |key: &str| block[key].as_str().unwrap_or_default().trim().to_string();
            match block["type"].as_str() {
                Some("text") if from_rider && text("text").starts_with(CONTEXT) => {}
                Some("text") if from_rider => items.push(ChatItem::You { text: text("text") }),
                Some("text") if !text("text").is_empty() => items.push(ChatItem::Reply { text: text("text") }),
                Some("thinking") if !text("thinking").is_empty() => items.push(ChatItem::Note { text: text("thinking") }),
                Some("tool_use") => {
                    let (what, workbook) = tools::describe(block["name"].as_str().unwrap_or_default(), &block["input"]);
                    steps.insert(text("id"), items.len());
                    let state = if running { StepState::Running } else { StepState::Failed };
                    items.push(ChatItem::Step { text: what, state, workbook });
                }
                Some("tool_result") => {
                    let failed = block["is_error"] == true;
                    if let Some(ChatItem::Step { state, workbook, .. }) = steps.get(&text("tool_use_id")).map(|i| &mut items[*i]) {
                        *state = if failed { StepState::Failed } else { StepState::Done };
                        if failed {
                            *workbook = None;
                        }
                    }
                }
                _ => {}
            }
        }
    }
    items
}

#[cfg(test)]
mod tests {
    use anthropic::types::beta::messages::BetaToolUseBlockParam;
    use serde_json::json;

    use super::*;

    fn call(id: &str) -> BetaMessage {
        let call = BetaToolUseBlockParam::builder()
            .id(id)
            .name(tools::COMMAND)
            .input(json!({ "args": ["session", "list"] }))
            .build();
        BetaMessage::mock([call])
    }

    fn asked(dir: &Path) -> Chat {
        let mut chat = Chat::start(dir, Some("s1".to_string()), 5);
        let context = AgentContextArg { session_id: Some("s1".to_string()), workbook: None };
        chat.ask("Did the fork soften?\nI bled it.", &context_note(&context, "noon"), 6).unwrap();
        chat
    }

    #[test]
    fn a_chat_read_back_is_the_chat_that_was_written() {
        // Arrange
        let dir = tempfile::tempdir().unwrap();
        let mut chat = asked(dir.path());
        chat.replied(call("t1"), 0.02).unwrap();
        chat.did(vec![BetaToolResultBlockParam::new("t1").content("two rides")]).unwrap();
        chat.replied(BetaMessage::mock("Yes, by 4 mm."), 0.01).unwrap();

        // Act
        let read = Chat::open(dir.path(), chat.id()).unwrap();

        // Assert
        assert_eq!(json!(read.messages().unwrap()), json!(chat.messages().unwrap()));
        let view = read.view(false);
        assert_eq!(view.title, "Did the fork soften?");
        assert_eq!(
            view.items,
            [
                ChatItem::You { text: "Did the fork soften?\nI bled it.".to_string() },
                ChatItem::Step { text: "session list".to_string(), state: StepState::Done, workbook: None },
                ChatItem::Reply { text: "Yes, by 4 mm.".to_string() },
            ]
        );
        assert!(!view.unfinished);
        assert!((view.cost_usd - 0.03).abs() < 1e-9);
    }

    #[test]
    fn a_question_after_a_step_that_never_finished_first_gives_the_step_a_result() {
        // Arrange
        let dir = tempfile::tempdir().unwrap();
        let mut chat = asked(dir.path());
        chat.replied(call("t1"), 0.0).unwrap();

        // Act
        chat.ask("And the shock?", "<context></context>", 9).unwrap();

        // Assert
        let last = json!(chat.messages().unwrap().last().unwrap());
        assert_eq!(last["content"][0]["type"], "tool_result");
        assert_eq!(last["content"][0]["tool_use_id"], "t1");
        assert_eq!(last["content"][2]["text"], "And the shock?");
    }

    #[test]
    fn a_line_cut_short_is_dropped_and_the_chat_goes_on() {
        // Arrange
        let dir = tempfile::tempdir().unwrap();
        let chat = asked(dir.path());
        let mut file = std::fs::OpenOptions::new().append(true).open(&chat.path).unwrap();
        file.write_all(b"{\"at_ms\":7,\"mess").unwrap();

        // Act
        let mut read = Chat::open(dir.path(), chat.id()).unwrap();
        read.ask("Still there?", "<context></context>", 8).unwrap();
        let again = Chat::open(dir.path(), chat.id()).unwrap();

        // Assert
        assert_eq!(again.view(false).items.len(), 2);
    }

    #[test]
    fn list_has_the_last_used_chat_first_and_forgets_a_deleted_one() {
        // Arrange
        let dir = tempfile::tempdir().unwrap();
        let (old, new) = (asked(dir.path()), asked(dir.path()));
        let past = std::time::SystemTime::now() - std::time::Duration::from_secs(60);
        std::fs::File::options().append(true).open(&old.path).unwrap().set_modified(past).unwrap();

        // Act
        let both = list(dir.path()).unwrap();
        delete_chat_file(dir.path(), new.id()).unwrap();
        let one = list(dir.path()).unwrap();

        // Assert
        assert_eq!(both.iter().map(|c| c.id.as_str()).collect::<Vec<_>>(), [new.id(), old.id()]);
        assert_eq!(one.len(), 1);
        assert_eq!(one[0].session_id.as_deref(), Some("s1"));
    }

    #[test]
    fn an_id_that_is_a_path_is_refused() {
        // Arrange
        let dir = tempfile::tempdir().unwrap();

        // Act
        let deleted = delete_chat_file(dir.path(), "../claude");

        // Assert
        assert_eq!(deleted.unwrap_err().kind, IpcErrorKind::InvalidArgument);
    }
}
