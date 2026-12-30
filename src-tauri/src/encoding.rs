//! "Text encoding": checks, corrects and restores the .txt files of songs. The
//! work is done by pipeline/song_encoding.py; here is only the call.

use std::process::Stdio;

use tauri::{Emitter, Window};
use tokio::io::{AsyncBufReadExt, BufReader};
use tokio::process::Command;

#[cfg(windows)]
use crate::platform::CREATE_NO_WINDOW;
use crate::{platform, resolve_sidecar, tr, tr_err};

/// `action` and `plan` are the input of the script. Progress goes out in the "encoding-progress" event.
#[tauri::command]
pub async fn song_encoding(
    app: tauri::AppHandle,
    window: Window,
    action: String,
    mut plan: serde_json::Value,
    lang: String,
) -> Result<serde_json::Value, String> {
    let failed = |e: std::io::Error| tr_err(&lang, "song_encoding", &e);
    let (code_dir, python) = resolve_sidecar(&app, &lang)?;
    // the log of a run without a backup goes with the other logs
    if let Some(dir) = platform::data_dir() {
        plan["logDir"] = serde_json::json!(dir.join("logs"));
    }
    // a file: thousands of songs do not fit in a command line
    let file = std::env::temp_dir().join(format!("uskmaker_encoding_{}.json", std::process::id()));
    std::fs::write(&file, plan.to_string()).map_err(failed)?;

    let mut cmd = Command::new(&python);
    cmd.args(["-m", "pipeline.song_encoding", &action, "--plan"]).arg(&file);
    cmd.current_dir(&code_dir).env("PYTHONUTF8", "1");
    cmd.stdout(Stdio::piped()).stderr(Stdio::null());
    #[cfg(windows)]
    cmd.creation_flags(CREATE_NO_WINDOW);
    let mut result = None;
    let mut child = cmd.spawn().map_err(failed)?;
    if let Some(out) = child.stdout.take() {
        let mut lines = BufReader::new(out).lines();
        while let Ok(Some(line)) = lines.next_line().await {
            let Ok(json) = serde_json::from_str::<serde_json::Value>(line.trim()) else { continue };
            match json.get("progress") {
                Some(n) => {
                    let _ = window.emit("encoding-progress", n.clone());
                }
                None => result = Some(json),
            }
        }
    }
    let _ = child.wait().await;
    let _ = std::fs::remove_file(&file);
    let error = |text: &str| Err(tr(&lang, "song_encoding").replace("{err}", text));
    match result {
        Some(json) => match json.get("error").and_then(|e| e.as_str()) {
            Some("no_backup") => Err(tr(&lang, "enc_no_backup").to_string()),
            Some("no_score_copy") => Err(tr(&lang, "enc_no_score_copy").to_string()),
            Some("bad_backup") => Err(tr(&lang, "enc_bad_backup").to_string()),
            Some(text) => error(text),
            None => Ok(json),
        },
        None => error(""),
    }
}
