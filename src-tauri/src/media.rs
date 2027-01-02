//! The user's own cover, background and video for a finished song, and the
//! conversion of its video to MP4. The work is done by pipeline/song_media.py;
//! here are only the calls.

use std::path::Path;
use std::process::Stdio;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;

use tauri::{Emitter, Window};
use tokio::io::{AsyncBufReadExt, BufReader};
use tokio::process::Command;

#[cfg(windows)]
use crate::platform::CREATE_NO_WINDOW;
use crate::{package, platform, resolve_sidecar, tr, tr_err, CANCELLED_MSG};

/// Same name in song_media.py.
const WORK_DIR: &str = "_video_work";

/// The conversion that is running, so it can be cancelled.
#[derive(Default)]
pub struct ConversionState {
    pid: Mutex<Option<u32>>,
    cancelled: AtomicBool,
}

fn script(app: &tauri::AppHandle, lang: &str, args: &[&str]) -> Result<Command, String> {
    let (code_dir, python) = resolve_sidecar(app, lang)?;
    let mut cmd = Command::new(&python);
    cmd.args(["-m", "pipeline.song_media"]).args(args).current_dir(&code_dir);
    cmd.env("PYTHONUTF8", "1");
    #[cfg(windows)]
    cmd.creation_flags(CREATE_NO_WINDOW);
    Ok(cmd)
}

/// Puts a picture or a video of the user in the song. `kind`: "cover",
/// "background" or "video". The answer is the JSON of the script, whose
/// {"error": code} has its text in the window.
#[tauri::command]
pub async fn set_song_media(
    app: tauri::AppHandle,
    dir: String,
    kind: String,
    source: String,
    lang: String,
) -> Result<serde_json::Value, String> {
    // "--source=..." keeps a value that starts with "-" from becoming an option
    let source = format!("--source={source}");
    run(&app, &["set", "--dir", &dir, "--kind", &kind, &source], &lang).await
}

async fn run(app: &tauri::AppHandle, args: &[&str], lang: &str) -> Result<serde_json::Value, String> {
    let out = script(app, lang, args)?.output().await.map_err(|e| tr_err(lang, "song_media", &e))?;
    serde_json::from_str(String::from_utf8_lossy(&out.stdout).trim()).map_err(|_| {
        let err = String::from_utf8_lossy(&out.stderr);
        tr(lang, "song_media").replace("{err}", err.trim().lines().last().unwrap_or(""))
    })
}

/// Takes a cover, background or video out of the song. The file goes to the
/// recycle bin; where there is none (a network drive) nothing happens and
/// {"needsPermanent": true} comes back, so the window can ask again.
#[tauri::command]
pub async fn delete_song_media(
    app: tauri::AppHandle,
    dir: String,
    kind: String,
    permanent: bool,
    lang: String,
) -> Result<serde_json::Value, String> {
    if let Some(path) = package::media_path(&dir, &kind) {
        let failed = |e: std::io::Error| tr_err(&lang, "song_media", &e);
        if permanent {
            std::fs::remove_file(&path).map_err(failed)?;
        } else {
            let target = path.clone();
            // its own thread: on Windows the recycle bin needs COM set up its way
            let done = tokio::task::spawn_blocking(move || trash::delete(&target)).await;
            if !matches!(done, Ok(Ok(()))) && path.is_file() {
                // in use (a player has it open) is not "no recycle bin"
                std::fs::OpenOptions::new().write(true).open(&path).map_err(failed)?;
                return Ok(serde_json::json!({ "needsPermanent": true }));
            }
        }
    }
    run(&app, &["unset", "--dir", &dir, "--kind", &kind], &lang).await
}

/// Converts the video of the song to MP4 (H.264); progress in the
/// "convert-progress" event.
#[tauri::command]
pub async fn convert_song_video(
    app: tauri::AppHandle,
    window: Window,
    state: tauri::State<'_, ConversionState>,
    dir: String,
    allow_loss: bool,
    lang: String,
) -> Result<serde_json::Value, String> {
    let mut cmd = script(&app, &lang, &["convert", "--dir", &dir])?;
    if allow_loss {
        cmd.arg("--allow-loss");
    }
    cmd.stdout(Stdio::piped()).stderr(Stdio::null()).kill_on_drop(true);
    platform::detach_process_group(&mut cmd);
    state.cancelled.store(false, Ordering::SeqCst);
    let mut child = cmd.spawn().map_err(|e| tr_err(&lang, "song_media", &e))?;
    *state.pid.lock().unwrap() = child.id();
    let mut result = None;
    if let Some(stdout) = child.stdout.take() {
        let mut lines = BufReader::new(stdout).lines();
        while let Ok(Some(line)) = lines.next_line().await {
            let Ok(json) = serde_json::from_str::<serde_json::Value>(line.trim()) else { continue };
            match json.get("progress") {
                Some(p) => {
                    let _ = window.emit("convert-progress", p.clone());
                }
                None => result = Some(json),
            }
        }
    }
    let _ = child.wait().await;
    *state.pid.lock().unwrap() = None;
    let cancelled = state.cancelled.swap(false, Ordering::SeqCst);
    match result {
        Some(json) => Ok(json),
        None => {
            // killed in the middle: the script could not clean up after itself
            let _ = std::fs::remove_dir_all(Path::new(&dir).join(WORK_DIR));
            Err(if cancelled { CANCELLED_MSG.to_string() } else { tr(&lang, "song_media").replace("{err}", "") })
        }
    }
}

#[tauri::command]
pub async fn cancel_video_conversion(state: tauri::State<'_, ConversionState>, lang: String) -> Result<(), String> {
    let pid = *state.pid.lock().unwrap();
    let Some(pid) = pid else { return Ok(()) };
    state.cancelled.store(true, Ordering::SeqCst);
    Command::from(platform::kill_tree_command(pid))
        .output()
        .await
        .map_err(|e| tr_err(&lang, "cancel_fail", &e))?;
    Ok(())
}

/// Opens the video of the song in the player the system uses for it.
#[tauri::command]
pub fn open_song_video(dir: String, lang: String) -> Result<(), String> {
    const EXTS: &[&str] = &["mp4", "m4v", "mkv", "webm", "avi", "mov", "mpg", "mpeg", "wmv", "flv", "divx"];
    let path = package::media_path(&dir, "video").filter(|p| {
        // the name comes from the .txt: only a video may be opened, never a program
        p.extension().and_then(|e| e.to_str()).is_some_and(|e| EXTS.contains(&e.to_ascii_lowercase().as_str()))
    });
    let Some(path) = path else { return Err(tr(&lang, "song_media").replace("{err}", "")) };
    platform::open_folder_command(&path.to_string_lossy())
        .spawn()
        .map(|_| ())
        .map_err(|e| tr_err(&lang, "song_media", &e))
}
