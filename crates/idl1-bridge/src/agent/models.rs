//! The models a rider can pick, and what a reply from each costs.

use anthropic::types::beta::messages::BetaUsage;

/// One model on offer. Prices are US dollars per million tokens.
#[derive(Debug, PartialEq)]
pub(super) struct Model {
    pub id: &'static str,
    pub name: &'static str,
    /// What sets it apart, for the picker.
    pub note: &'static str,
    input: f64,
    output: f64,
    cache_read: f64,
    /// Prompts over this many tokens cost this many times as much.
    long_prompt: Option<(i64, f64)>,
    /// Whether the API can hand a declined question to another model.
    pub has_fallback: bool,
}

/// Writing to the prompt cache costs this many times the input price.
const CACHE_WRITE: f64 = 1.25;

/// The first is the default.
pub(super) const MODELS: &[Model] = &[
    Model {
        id: "claude-sonnet-5-6",
        name: "Sonnet 5.6",
        note: "The usual choice",
        input: 2.0,
        output: 10.0,
        cache_read: 0.1,
        long_prompt: None,
        has_fallback: true,
    },
    Model {
        id: "claude-opus-5-6",
        name: "Opus 5.6",
        note: "The most careful, at twice the price. Anthropic keeps its chats for 30 days",
        input: 4.0,
        output: 20.0,
        cache_read: 0.2,
        long_prompt: None,
        has_fallback: true,
    },
    Model {
        id: "claude-haiku-5-5",
        name: "Haiku 5.5",
        note: "The cheapest, for quick questions",
        input: 0.1,
        output: 0.5,
        cache_read: 0.01,
        long_prompt: Some((100_000, 5.0)),
        has_fallback: false,
    },
];

/// The model with this id, or the default if the app no longer offers it.
pub(super) fn find(id: &str) -> &'static Model {
    MODELS.iter().find(|m| m.id == id).unwrap_or(&MODELS[0])
}

impl Model {
    /// What one reply cost, in US dollars.
    pub fn cost_usd(&self, usage: &BetaUsage) -> f64 {
        let (read, written) = (usage.cache_read_input_tokens.unwrap_or(0), usage.cache_creation_input_tokens.unwrap_or(0));
        let prompt = usage.input_tokens + read + written;
        let factor = self.long_prompt.filter(|(over, _)| prompt > *over).map_or(1.0, |(_, factor)| factor);
        let tokens = usage.input_tokens as f64 * self.input
            + written as f64 * self.input * CACHE_WRITE
            + read as f64 * self.cache_read
            + usage.output_tokens as f64 * self.output;
        tokens * factor / 1e6
    }
}

/// A model as the picker shows it.
#[derive(Debug, Clone, PartialEq, serde::Serialize)]
pub struct ModelView {
    pub id: String,
    pub name: String,
    pub note: String,
}

impl From<&Model> for ModelView {
    fn from(m: &Model) -> Self {
        Self { id: m.id.to_string(), name: m.name.to_string(), note: m.note.to_string() }
    }
}
