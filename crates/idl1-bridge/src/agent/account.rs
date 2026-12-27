//! The rider's Claude API key and chosen model, in `claude.json` in the app's config folder: outside
//! the library, so it never syncs, and left out of Android's backup.

use std::path::{Path, PathBuf};
use std::sync::Mutex;

use super::models::{self, Model, ModelView};
use crate::error::{IpcError, IpcErrorKind};

/// The file's name. `res/xml/backup_rules.xml` and `data_extraction_rules.xml` name it too.
const FILE: &str = "claude.json";

/// What the file holds. No `Debug`: the key must not reach a log.
#[derive(Default, Clone, serde::Serialize, serde::Deserialize)]
#[serde(default)]
struct Saved {
    api_key: String,
    model: String,
}

/// What the UI knows of the account.
#[derive(Debug, Clone, PartialEq, serde::Serialize)]
pub struct AccountView {
    /// The key's last four characters; absent without a key.
    pub key_ending: Option<String>,
    /// The chosen model's id.
    pub model: String,
    pub models: Vec<ModelView>,
}

pub(super) struct Account {
    path: PathBuf,
    /// Held while the file changes, so two changes don't lose one.
    changing: Mutex<()>,
}

impl Account {
    pub fn at(config_dir: &Path) -> Self {
        Self { path: config_dir.join(FILE), changing: Mutex::new(()) }
    }

    fn read(&self) -> Result<Saved, IpcError> {
        match std::fs::read(&self.path) {
            Ok(bytes) => Ok(serde_json::from_slice(&bytes).unwrap_or_default()),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(Saved::default()),
            Err(e) => Err(IpcError::new(IpcErrorKind::Io, format!("reading the Claude account: {e}"))),
        }
    }

    fn change(&self, change: impl FnOnce(&mut Saved)) -> Result<(), IpcError> {
        let _changing = self.changing.lock().unwrap();
        let mut saved = self.read()?;
        change(&mut saved);
        let bytes = serde_json::to_vec(&saved).expect("two strings");
        write_private(&self.path, &bytes)
            .map_err(|e| IpcError::new(IpcErrorKind::Io, format!("saving the Claude account: {e}")))
    }

    pub fn set_key(&self, key: &str) -> Result<(), IpcError> {
        self.change(|saved| saved.api_key = key.to_string())
    }

    /// `invalid_argument` for a model that isn't on offer.
    pub fn set_model(&self, id: &str) -> Result<(), IpcError> {
        if !models::MODELS.iter().any(|m| m.id == id) {
            return Err(IpcError::new(IpcErrorKind::InvalidArgument, format!("there is no model {id}")));
        }
        self.change(|saved| saved.model = id.to_string())
    }

    /// The key; `agent_key` if there is none.
    pub fn key(&self) -> Result<String, IpcError> {
        let key = self.read()?.api_key;
        if key.is_empty() {
            return Err(IpcError::new(IpcErrorKind::AgentKey, "the chat needs a Claude API key"));
        }
        Ok(key)
    }

    pub fn model(&self) -> Result<&'static Model, IpcError> {
        Ok(models::find(&self.read()?.model))
    }

    pub fn view(&self) -> Result<AccountView, IpcError> {
        let saved = self.read()?;
        let skip = saved.api_key.chars().count().saturating_sub(4);
        Ok(AccountView {
            key_ending: (!saved.api_key.is_empty()).then(|| saved.api_key.chars().skip(skip).collect()),
            model: models::find(&saved.model).id.to_string(),
            models: models::MODELS.iter().map(ModelView::from).collect(),
        })
    }
}

/// Writes a file only this user can read, whole or not at all.
fn write_private(path: &Path, bytes: &[u8]) -> std::io::Result<()> {
    use std::io::Write;

    if let Some(dir) = path.parent() {
        std::fs::create_dir_all(dir)?;
    }
    let part = path.with_extension("part");
    let mut options = std::fs::OpenOptions::new();
    options.write(true).create(true).truncate(true);
    #[cfg(unix)]
    std::os::unix::fs::OpenOptionsExt::mode(&mut options, 0o600);
    let mut file = options.open(&part)?;
    file.write_all(bytes)?;
    file.sync_all()?;
    std::fs::rename(&part, path)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_saved_key_is_read_back_but_only_its_end_is_shown() {
        // Arrange
        let dir = tempfile::tempdir().unwrap();
        let account = Account::at(dir.path());

        // Act
        account.set_key("sk-ant-test-1234").unwrap();
        account.set_model("claude-haiku-5-5").unwrap();

        // Assert
        assert_eq!(account.key().unwrap(), "sk-ant-test-1234");
        let view = account.view().unwrap();
        assert_eq!(view.key_ending.as_deref(), Some("1234"));
        assert_eq!(view.model, "claude-haiku-5-5");
        assert!(!serde_json::to_string(&view).unwrap().contains("sk-ant"));
    }

    #[test]
    fn no_key_is_an_agent_key_error_and_the_first_model_is_the_default() {
        // Arrange
        let dir = tempfile::tempdir().unwrap();
        let account = Account::at(dir.path());

        // Act
        let key = account.key();

        // Assert
        assert_eq!(key.unwrap_err().kind, IpcErrorKind::AgentKey);
        assert_eq!(account.model().unwrap(), &models::MODELS[0]);
        assert_eq!(account.view().unwrap().key_ending, None);
    }

    #[test]
    fn a_model_that_is_not_on_offer_is_refused() {
        // Arrange
        let dir = tempfile::tempdir().unwrap();

        // Act
        let set = Account::at(dir.path()).set_model("claude-1");

        // Assert
        assert_eq!(set.unwrap_err().kind, IpcErrorKind::InvalidArgument);
    }

    #[cfg(unix)]
    #[test]
    fn the_account_file_is_readable_by_this_user_only() {
        use std::os::unix::fs::PermissionsExt;

        // Arrange
        let dir = tempfile::tempdir().unwrap();

        // Act
        Account::at(dir.path()).set_key("k").unwrap();

        // Assert
        let mode = std::fs::metadata(dir.path().join(FILE)).unwrap().permissions().mode();
        assert_eq!(mode & 0o777, 0o600);
    }
}
