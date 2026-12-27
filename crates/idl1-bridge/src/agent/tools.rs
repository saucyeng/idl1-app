//! What the agent can do: run an `idl-rs` command, and read and edit text files in the library.

use std::path::Path;

use anthropic::types::beta::messages::{BetaTool, BetaToolInputSchema, BetaToolTextEditor20250728, BetaToolUnion};
use idl_rs::store::atomic::{sha256_hex, write_atomic};
use serde_json::{json, Value};

/// Runs a command.
pub(super) const COMMAND: &str = "idl_rs";
/// The name Claude's own text editor tool goes by.
pub(super) const EDITOR: &str = "str_replace_based_edit_tool";

/// The most characters one result may hold: about 8,000 tokens.
const MAX_OUTPUT: usize = 30_000;
/// A file shown is worth more: the workbook reference is about 50,000.
const MAX_FILE: usize = 80_000;

/// The references the primer names, which a phone has nowhere else.
const REFERENCES: &[(&str, &str)] = &[
    ("docs/WORKBOOK-REFERENCE.md", crate::commands::docs::WORKBOOK_REFERENCE),
    ("docs/CLI-REFERENCE.md", crate::commands::docs::CLI_REFERENCE),
];

/// Text the agent may write, beside the workbooks.
const GAPS: &str = "agent-gaps.md";

#[derive(serde::Deserialize)]
struct CommandInput {
    args: Vec<String>,
}

#[derive(serde::Deserialize)]
#[serde(tag = "command", rename_all = "snake_case")]
enum EditorInput {
    View { path: String, view_range: Option<[i64; 2]> },
    Create { path: String, file_text: String },
    StrReplace { path: String, old_str: String, #[serde(default)] new_str: String },
    Insert { path: String, insert_line: usize, insert_text: String },
}

/// The tools as the API is told of them.
pub(super) fn definitions() -> Vec<BetaToolUnion> {
    let schema = json!({
        "type": "object",
        "properties": {
            "args": {
                "type": "array",
                "items": { "type": "string" },
                "description": "The words after `idl-rs`, one per item, unquoted: [\"session\", \"show\", \"<id>\", \"--json\"]"
            }
        },
        "required": ["args"]
    });
    let command = BetaTool::new(COMMAND, BetaToolInputSchema::try_from(schema).expect("a schema"))
        .description(
            "Runs one idl-rs command on this library and returns what it prints. Paths are relative to the \
             library, such as workbooks/fork.idl1wb. `<noun> <verb> --help` lists a command's options.",
        )
        .eager_input_streaming(true);
    vec![command.into(), BetaToolTextEditor20250728::new().into()]
}

/// Runs one call: its result, or what went wrong for the agent to read.
pub(super) fn run(root: &Path, name: &str, input: &Value) -> Result<String, String> {
    match name {
        COMMAND => {
            let input: CommandInput = parse(input)?;
            let out = idl_rs_cli::run_in(root, &input.args);
            let text = shorten(&out.text, MAX_OUTPUT);
            if out.ok { Ok(text) } else { Err(text) }
        }
        EDITOR => edit(root, parse(input)?),
        _ => Err(format!("there is no tool {name}")),
    }
}

fn parse<T: serde::de::DeserializeOwned>(input: &Value) -> Result<T, String> {
    T::deserialize(input).map_err(|e| format!("the input doesn't fit the tool: {e}"))
}

/// What a call does, for the rider, and the workbook it writes.
pub(super) fn describe(name: &str, input: &Value) -> (String, Option<String>) {
    if name == COMMAND {
        let args: Vec<&str> = input["args"].as_array().into_iter().flatten().filter_map(Value::as_str).collect();
        let made = matches!(args[..], ["workbook", "new", ..]).then(|| args.iter().find_map(|a| workbook_name(a))).flatten();
        return (args.join(" "), made);
    }
    let path = input["path"].as_str().unwrap_or("");
    let shown = path.rsplit('/').find(|p| !p.is_empty()).unwrap_or("the library");
    match input["command"].as_str() {
        Some("view") => (format!("Read {shown}"), None),
        Some("create") => (format!("Wrote {shown}"), workbook_name(path)),
        _ => (format!("Edited {shown}"), workbook_name(path)),
    }
}

/// `workbooks/fork.idl1wb` is `fork.idl1wb`; anything else is no workbook.
fn workbook_name(path: &str) -> Option<String> {
    let name = path.strip_prefix("workbooks/")?;
    (name.ends_with(".idl1wb") && !name.contains('/')).then(|| name.to_string())
}

fn edit(root: &Path, input: EditorInput) -> Result<String, String> {
    match input {
        EditorInput::View { path, view_range } => view(root, &path, view_range),
        EditorInput::Create { path, file_text } => {
            let target = writable(root, &path)?;
            if target.exists() {
                return Err(format!("{path} exists already; change it with str_replace, or pick another name"));
            }
            save(root, &path, &file_text, None)
        }
        EditorInput::StrReplace { path, old_str, new_str } => {
            let text = read(root, &path)?;
            match text.matches(&old_str).count() {
                _ if old_str.is_empty() => Err("old_str is empty".to_string()),
                0 => Err(format!("old_str is not in {path}; view the file and copy the text exactly")),
                1 => save(root, &path, &text.replacen(&old_str, &new_str, 1), Some(&text)),
                n => Err(format!("old_str is in {path} {n} times; include more of the text around it")),
            }
        }
        EditorInput::Insert { path, insert_line, insert_text } => {
            let text = read(root, &path)?;
            let mut lines: Vec<&str> = text.split_inclusive('\n').collect();
            if insert_line > lines.len() {
                return Err(format!("{path} has {} lines", lines.len()));
            }
            let mut inserted = insert_text;
            if !inserted.ends_with('\n') {
                inserted.push('\n');
            }
            if insert_line > 0 && !lines[insert_line - 1].ends_with('\n') {
                inserted.insert(0, '\n');
            }
            lines.insert(insert_line, &inserted);
            save(root, &path, &lines.concat(), Some(&text))
        }
    }
}

/// `path` if the agent may write it: a workbook, or its list of what the engine lacks.
fn writable(root: &Path, path: &str) -> Result<std::path::PathBuf, String> {
    if path != GAPS && workbook_name(path).is_none() {
        return Err(format!("{path} can't be edited: only workbooks/<name>.idl1wb and {GAPS} can"));
    }
    idl_rs_cli::resolve_in(root, path)
}

fn read(root: &Path, path: &str) -> Result<String, String> {
    if let Some((_, text)) = REFERENCES.iter().find(|(name, _)| *name == path) {
        return Ok(text.to_string());
    }
    let bytes = std::fs::read(idl_rs_cli::resolve_in(root, path)?).map_err(|e| format!("{path}: {e}"))?;
    String::from_utf8(bytes).map_err(|_| format!("{path} is not text; an idl_rs command reads it"))
}

/// Saves `text` unless the file is no longer `was`, and says whether a workbook still parses.
fn save(root: &Path, path: &str, text: &str, was: Option<&str>) -> Result<String, String> {
    let target = writable(root, path)?;
    write_atomic(root, &target, text.as_bytes(), was.map(|was| sha256_hex(was.as_bytes())).as_deref())
        .map_err(|e| format!("{path} was not saved: {}", e.message))?;
    if workbook_name(path).is_none() {
        return Ok(format!("Saved {path}."));
    }
    let check = idl_rs_cli::run_in(root, &["workbook", "check", path].map(str::to_string));
    Ok(format!("Saved {path}. workbook check: {}", check.text.trim()))
}

fn view(root: &Path, path: &str, range: Option<[i64; 2]>) -> Result<String, String> {
    if !REFERENCES.iter().any(|(name, _)| *name == path) {
        let target = idl_rs_cli::resolve_in(root, path)?;
        if target.is_dir() {
            let mut names: Vec<String> = std::fs::read_dir(&target)
                .map_err(|e| format!("{path}: {e}"))?
                .flatten()
                .map(|entry| entry.file_name().to_string_lossy().into_owned() + if entry.path().is_dir() { "/" } else { "" })
                .collect();
            names.sort();
            return Ok(shorten(&names.join("\n"), MAX_OUTPUT));
        }
    }
    let text = read(root, path)?;
    let [from, to] = range.unwrap_or([1, -1]);
    let numbered: String = text
        .lines()
        .enumerate()
        .map(|(i, line)| (i as i64 + 1, line))
        .filter(|(n, _)| *n >= from && (to < 0 || *n <= to))
        .map(|(n, line)| format!("{n}\t{line}\n"))
        .collect();
    Ok(shorten(&numbered, MAX_FILE))
}

/// The first `max` characters, with a line saying what is missing.
fn shorten(text: &str, max: usize) -> String {
    match text.char_indices().nth(max) {
        None => text.to_string(),
        Some((end, _)) => format!(
            "{}\n[Cut here: the first {max} of {} characters. Ask for less, such as fewer cells, channels or lines.]",
            &text[..end],
            text.chars().count()
        ),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn library() -> tempfile::TempDir {
        let root = tempfile::tempdir().unwrap();
        std::fs::create_dir_all(root.path().join("workbooks")).unwrap();
        root
    }

    fn editor(root: &Path, input: Value) -> Result<String, String> {
        run(root, EDITOR, &input)
    }

    #[test]
    fn a_workbook_made_by_a_command_can_be_edited_and_is_checked() {
        // Arrange
        let root = library();
        run(root.path(), COMMAND, &json!({ "args": ["workbook", "new", "workbooks/fork.idl1wb"] })).unwrap();
        let lines = std::fs::read_to_string(root.path().join("workbooks/fork.idl1wb")).unwrap().lines().count();

        // Act
        let added = editor(root.path(), json!({
            "command": "insert", "path": "workbooks/fork.idl1wb", "insert_line": lines, "insert_text": "\nThe fork is softer."
        }));
        let changed = editor(root.path(), json!({
            "command": "str_replace", "path": "workbooks/fork.idl1wb", "old_str": "softer", "new_str": "stiffer"
        }));

        // Assert
        assert!(added.unwrap().contains("workbook check"));
        assert!(changed.is_ok());
        let text = std::fs::read_to_string(root.path().join("workbooks/fork.idl1wb")).unwrap();
        assert!(text.ends_with("The fork is stiffer.\n"), "{text}");
    }

    #[test]
    fn a_file_outside_the_workbooks_cannot_be_written() {
        // Arrange
        let root = library();
        std::fs::create_dir_all(root.path().join("bikes")).unwrap();
        std::fs::write(root.path().join("bikes/gt.json"), "{}").unwrap();

        // Act / Assert
        for path in ["bikes/gt.json", "../x.idl1wb", "workbooks/../bikes/a.idl1wb", "AGENTS.md", "workbooks/a.txt"] {
            let made = editor(root.path(), json!({ "command": "create", "path": path, "file_text": "x" }));
            assert!(made.is_err(), "{path} was written");
        }
        let replaced = editor(root.path(), json!({ "command": "str_replace", "path": "bikes/gt.json", "old_str": "{", "new_str": "[" }));
        assert!(replaced.is_err());
        assert_eq!(std::fs::read_to_string(root.path().join("bikes/gt.json")).unwrap(), "{}");
    }

    #[test]
    fn create_over_a_workbook_that_exists_is_refused() {
        // Arrange
        let root = library();
        std::fs::write(root.path().join("workbooks/a.idl1wb"), "mine").unwrap();

        // Act
        let made = editor(root.path(), json!({ "command": "create", "path": "workbooks/a.idl1wb", "file_text": "x" }));

        // Assert
        assert!(made.unwrap_err().contains("exists already"));
        assert_eq!(std::fs::read_to_string(root.path().join("workbooks/a.idl1wb")).unwrap(), "mine");
    }

    #[test]
    fn text_that_matches_twice_is_not_replaced() {
        // Arrange
        let root = library();
        std::fs::write(root.path().join("agent-gaps.md"), "one one").unwrap();

        // Act
        let changed = editor(root.path(), json!({ "command": "str_replace", "path": "agent-gaps.md", "old_str": "one", "new_str": "two" }));

        // Assert
        assert!(changed.unwrap_err().contains("2 times"));
    }

    #[test]
    fn view_shows_folders_line_ranges_and_the_references_but_not_what_lies_outside() {
        // Arrange
        let root = library();
        std::fs::write(root.path().join("agent-gaps.md"), "a\nb\nc\n").unwrap();

        // Act
        let folder = editor(root.path(), json!({ "command": "view", "path": "." }));
        let lines = editor(root.path(), json!({ "command": "view", "path": "agent-gaps.md", "view_range": [2, 3] }));
        let reference = editor(root.path(), json!({ "command": "view", "path": "docs/WORKBOOK-REFERENCE.md" }));
        let outside = editor(root.path(), json!({ "command": "view", "path": "/etc/hostname" }));

        // Assert
        assert_eq!(folder.unwrap(), "agent-gaps.md\nworkbooks/");
        assert_eq!(lines.unwrap(), "2\tb\n3\tc\n");
        assert!(!reference.unwrap().contains("[Cut here"));
        assert!(outside.is_err());
    }

    #[test]
    fn long_output_is_cut_and_says_so() {
        // Arrange
        let text = "é".repeat(MAX_OUTPUT + 5);

        // Act
        let short = shorten(&text, MAX_OUTPUT);

        // Assert
        assert!(short.contains(&format!("the first {MAX_OUTPUT} of {} characters", MAX_OUTPUT + 5)));
    }

    #[test]
    fn describe_names_the_workbook_a_call_writes() {
        // Act
        let read = describe(EDITOR, &json!({ "command": "view", "path": "workbooks/a.idl1wb" }));
        let made = describe(COMMAND, &json!({ "args": ["workbook", "new", "workbooks/a.idl1wb"] }));
        let edited = describe(EDITOR, &json!({ "command": "insert", "path": "workbooks/a.idl1wb" }));

        // Assert
        assert_eq!(read, ("Read a.idl1wb".to_string(), None));
        assert_eq!(made, ("workbook new workbooks/a.idl1wb".to_string(), Some("a.idl1wb".to_string())));
        assert_eq!(edited, ("Edited a.idl1wb".to_string(), Some("a.idl1wb".to_string())));
    }
}
