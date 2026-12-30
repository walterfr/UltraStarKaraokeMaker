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
}
