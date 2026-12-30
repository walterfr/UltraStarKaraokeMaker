//! Tests one song in the user's UltraStar Deluxe. The game is started where it
//! is installed, with its own `-song <file>` option (since 2026.12.1): it sings
//! this song and closes.

use std::path::{Path, PathBuf};

use crate::{package, platform, tr, tr_err};

const EXE: &str = if cfg!(windows) { "ultrastardx.exe" } else { "ultrastardx" };
/// From the help text inside the program: older versions do not have it, and
/// would ignore the option and open the whole library.
const SONG_OPTION: &[u8] = b"Sing only the given song file";

fn can_sing_one_song(exe: &Path) -> bool {
    std::fs::read(exe).is_ok_and(|b| b.windows(SONG_OPTION.len()).any(|w| w == SONG_OPTION))
}

fn first_game(dirs: impl IntoIterator<Item = PathBuf>) -> Option<PathBuf> {
    dirs.into_iter().map(|d| d.join(EXE)).find(|p| p.is_file())
}

/// The game in its usual places, or None (the user then picks it once).
#[tauri::command]
pub fn find_ultrastar() -> Option<String> {
    let mut dirs: Vec<PathBuf> = std::env::split_paths(&std::env::var_os("PATH").unwrap_or_default()).collect();
    if cfg!(windows) {
        for key in ["ProgramFiles(x86)", "ProgramFiles", "ProgramW6432", "LOCALAPPDATA"] {
            if let Some(base) = std::env::var_os(key) {
                dirs.push(Path::new(&base).join("UltraStar Deluxe"));
                dirs.push(Path::new(&base).join("Programs").join("UltraStar Deluxe"));
            }
        }
        if let Ok(drive) = std::env::var("SystemDrive") {
            dirs.push(PathBuf::from(format!("{drive}\\UltraStar Deluxe")));
        }
    }
    first_game(dirs).map(|p| p.to_string_lossy().into_owned())
}

/// Starts the game `exe` with the song of the package `dir`.
#[tauri::command]
pub async fn test_song(exe: String, dir: String, lang: String) -> Result<(), String> {
    let song = package::chart_of(Path::new(&dir)).ok_or_else(|| tr(&lang, "us_no_song").replace("{path}", &dir))?;
    let work = tokio::task::spawn_blocking(move || {
        let path = Path::new(&exe);
        if !can_sing_one_song(path) {
            return Err(tr(&lang, "us_not_game").replace("{path}", &exe));
        }
        platform::external_command(path)
            .arg("-song")
            .arg(&song)
            .current_dir(path.parent().unwrap_or(Path::new(".")))
            .spawn()
            .map(|_| ())
            .map_err(|e| tr_err(&lang, "us_start", &e))
    });
    work.await.map_err(|e| e.to_string())?
}

// ------------------------------------------------- places of the game (songs, scores)

/// Where the game keeps config.ini, scores and playlists: next to the program
/// when it may write there (portable), otherwise in the folder of the user.
fn user_dir(exe: &Path, home: Option<PathBuf>) -> PathBuf {
    let dir = exe.parent().unwrap_or(Path::new("")).to_path_buf();
    let writable = std::fs::OpenOptions::new().read(true).write(true).open(dir.join("config.ini")).is_ok();
    match home {
        Some(a) if !writable && a.join("config.ini").is_file() => a,
        _ => dir,
    }
}

fn user_home() -> Option<PathBuf> {
    let (var, name) = if cfg!(windows) { ("APPDATA", "ultrastardx") } else { ("HOME", ".ultrastardx") };
    std::env::var_os(var).filter(|v| !v.is_empty()).map(|v| PathBuf::from(v).join(name))
}

/// (key, value) of a line of an INI file.
fn ini_line(line: &str) -> Option<(&str, &str)> {
    line.split_once('=').map(|(k, v)| (k.trim(), v.trim()))
}

fn section(line: &str) -> Option<String> {
    let l = line.trim();
    l.strip_prefix('[')?.strip_suffix(']').map(|s| s.trim().to_lowercase())
}

fn song_dirs_of(config: &str) -> Vec<PathBuf> {
    let mut now = String::new();
    let mut out = Vec::new();
    for line in config.lines() {
        if let Some(s) = section(line) {
            now = s;
        } else if let (true, Some((k, v))) = (now == "directories", ini_line(line)) {
            if k.to_lowercase().starts_with("songdir") && !v.is_empty() {
                out.push(PathBuf::from(v));
            }
        }
    }
    out
}

fn read_text(p: &Path) -> String {
    std::fs::read(p).map(|b| String::from_utf8_lossy(&b).trim_start_matches('\u{feff}').to_string()).unwrap_or_default()
}

fn is_running(exe: &Path) -> bool {
    let name = exe.file_name().unwrap_or_default().to_string_lossy().to_string();
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        let mut cmd = std::process::Command::new("tasklist");
        cmd.args(["/FO", "CSV", "/NH", "/FI", &format!("IMAGENAME eq {name}")]);
        cmd.creation_flags(platform::CREATE_NO_WINDOW);
        cmd.output().is_ok_and(|o| String::from_utf8_lossy(&o.stdout).to_lowercase().contains(&name.to_lowercase()))
    }
    #[cfg(not(windows))]
    std::process::Command::new("pgrep").args(["-x", &name]).output().is_ok_and(|o| o.status.success())
}

/// Folders of the chosen game (or the one in its usual place), for "Text encoding".
#[tauri::command]
pub fn ultrastar_places(exe: String) -> serde_json::Value {
    let exe = Some(PathBuf::from(exe)).filter(|p| p.is_file()).or_else(|| find_ultrastar().map(PathBuf::from));
    let Some(exe) = exe else {
        return serde_json::json!({ "ok": false, "userDir": "", "songDirs": [], "running": false });
    };
    let user = user_dir(&exe, user_home());
    let mut dirs = vec![exe.parent().unwrap_or(Path::new("")).join("songs"), user.join("songs")];
    dirs.extend(song_dirs_of(&read_text(&user.join("config.ini"))));
    let mut out: Vec<String> = Vec::new();
    for d in dirs.into_iter().filter(|d| d.is_dir()) {
        let s = d.to_string_lossy().trim_end_matches(['\\', '/']).to_string();
        if !out.iter().any(|o| o.eq_ignore_ascii_case(&s)) {
            out.push(s);
        }
    }
    serde_json::json!({ "ok": true, "userDir": user, "songDirs": out, "running": is_running(&exe) })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn game_is_found_and_old_versions_are_refused() {
        let base = std::env::temp_dir().join(format!("uskmaker_ultrastar_{}", std::process::id()));
        let game = base.join("UltraStar Deluxe");
        std::fs::create_dir_all(&game).unwrap();
        assert_eq!(first_game([base.clone(), game.clone()]), None);

        let exe = game.join(EXE);
        std::fs::write(&exe, b"\0-check-songs : Fully validate\0").unwrap();
        assert_eq!(first_game([base.clone(), game]), Some(exe.clone()));
        assert!(!can_sing_one_song(&exe));
        std::fs::write(&exe, b"\0 -song <file> : Sing only the given song file, then exit\0").unwrap();
        assert!(can_sing_one_song(&exe));
        assert!(!can_sing_one_song(&base.join("missing.exe")));
        std::fs::remove_dir_all(&base).unwrap();
    }

    #[test]
    fn folders_come_from_the_config_of_the_game() {
        let base = std::env::temp_dir().join(format!("uskmaker_places_{}", std::process::id()));
        let game = base.join("game");
        let more = base.join("more songs");
        std::fs::create_dir_all(game.join("songs")).unwrap();
        std::fs::create_dir_all(&more).unwrap();
        std::fs::write(game.join(EXE), b"x").unwrap();
        let config = format!("[Game]\nSongDir9=no\n[Directories]\nSongDir1={}\nSongDir2=\n", more.display());
        std::fs::write(game.join("config.ini"), config).unwrap();
        let r = ultrastar_places(game.join(EXE).to_string_lossy().into_owned());
        assert_eq!(r["userDir"], serde_json::json!(game));
        assert_eq!(r["songDirs"], serde_json::json!([game.join("songs"), more]));
        std::fs::remove_dir_all(&base).unwrap();
    }
}
