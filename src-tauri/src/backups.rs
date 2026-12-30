//! Dated backups of a song's `.txt` and `song_data.json`.
//!
//! "Artist - Title.txt" -> "Artist - Title.txt.2026-12-26_21-49.bak", in the
//! song folder. The name ends in `.bak` on purpose: the game only reads
//! `.txt`, so a copy never shows up as a second song, and the "essentials
//! only" cleanup keeps it (see package::is_aux_package_file). Copies made
//! within the same minute get "_2", "_3"... so none is ever overwritten.

use serde::Serialize;
use std::io;
use std::path::{Path, PathBuf};

use crate::tr;

pub const JSON_NAME: &str = "song_data.json";
/// Id of the undated ".txt.bak" written by the original program.
const LEGACY_ID: &str = "legacy";

pub type BackupError = (PathBuf, io::Error);

pub fn backup_error(lang: &str, key: &str, (path, err): BackupError) -> String {
    tr(lang, key)
        .replace("{path}", &path.display().to_string())
        .replace("{err}", &err.to_string())
}

fn now_stamp() -> String {
    chrono::Local::now().format("%Y-%m-%d_%H-%M").to_string()
}

fn copy_name(file_name: &str, id: &str) -> String {
    if id == LEGACY_ID {
        format!("{file_name}.bak")
    } else {
        format!("{file_name}.{id}.bak")
    }
}

/// "2026-12-26_21-49" or "2026-12-26_21-49_2". Also keeps ids that come from
/// the interface from reaching outside the folder.
fn is_id(s: &str) -> bool {
    const SHAPE: &[u8] = b"dddd-dd-dd_dd-dd";
    let b = s.as_bytes();
    b.len() >= SHAPE.len()
        && b.iter().zip(SHAPE).all(|(c, p)| if *p == b'd' { c.is_ascii_digit() } else { c == p })
        && match &b[SHAPE.len()..] {
            [] => true,
            [b'_', rest @ ..] => !rest.is_empty() && rest.iter().all(u8::is_ascii_digit),
            _ => false,
        }
}

/// Copies the chart and song_data.json, when they exist. Returns the name of
/// the `.txt` copy; None when there is no `.txt` yet (nothing to protect).
pub fn backup_song(dir: &Path, txt: &Path) -> Result<Option<String>, BackupError> {
    backup_song_at(dir, txt, &now_stamp())
}

fn backup_song_at(dir: &Path, txt: &Path, stamp: &str) -> Result<Option<String>, BackupError> {
    let Some(txt_name) = txt.file_name().and_then(|n| n.to_str()) else { return Ok(None) };
    if !txt.is_file() {
        return Ok(None);
    }
    let mut id = stamp.to_string();
    let mut n = 2;
    while [txt_name, JSON_NAME].iter().any(|f| dir.join(copy_name(f, &id)).exists()) {
        id = format!("{stamp}_{n}");
        n += 1;
    }
    // the JSON goes first: a listed backup (the .txt copy) is always complete
    for name in [JSON_NAME, txt_name] {
        let src = dir.join(name);
        if src.is_file() {
            let dst = dir.join(copy_name(name, &id));
            if let Err(e) = std::fs::copy(&src, &dst) {
                let _ = std::fs::remove_file(&dst); // no half-written copy
                return Err((src, e));
            }
        }
    }
    Ok(Some(copy_name(txt_name, &id)))
}

#[derive(Debug, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct BackupInfo {
    file: String,
    /// "2026-12-26_21-49", "2026-12-26_21-49_2" or "legacy".
    id: String,
}

fn split_copy_name(file: &str) -> Option<(String, String)> {
    let stem = file.strip_suffix(".bak")?;
    if stem.to_ascii_lowercase().ends_with(".txt") {
        return Some((stem.to_string(), LEGACY_ID.to_string()));
    }
    let (name, id) = stem.rsplit_once('.')?;
    (is_id(id) && name.to_ascii_lowercase().ends_with(".txt")).then(|| (name.to_string(), id.to_string()))
}

/// Newest first; the undated copy, whose date is unknown, goes last.
#[tauri::command]
pub fn list_song_backups(out_dir: String) -> Vec<BackupInfo> {
    let mut found: Vec<BackupInfo> = std::fs::read_dir(&out_dir)
        .map(|entries| {
            entries
                .flatten()
                .filter_map(|e| e.file_name().into_string().ok())
                .filter_map(|file| split_copy_name(&file).map(|(_, id)| BackupInfo { file, id }))
                .collect()
        })
        .unwrap_or_default();
    let key = |id: &str| -> (bool, String, u32) {
        let base = id.get(..16).unwrap_or("").to_string();
        let n = id.get(17..).and_then(|s| s.parse().ok()).unwrap_or(1);
        (id != LEGACY_ID, base, n)
    };
    found.sort_by(|a, b| key(&b.id).cmp(&key(&a.id)));
    found
}

/// Puts a backup back in place. The current version is backed up first, so a
/// restore can be undone the same way. Returns the name of that new copy.
#[tauri::command]
pub fn restore_song_backup(out_dir: String, file: String, lang: String) -> Result<Option<String>, String> {
    restore_at(Path::new(&out_dir), &file, &now_stamp(), &lang)
}

fn restore_at(dir: &Path, file: &str, stamp: &str, lang: &str) -> Result<Option<String>, String> {
    let fail = |e: BackupError| backup_error(lang, "restore_failed", e);
    let valid = split_copy_name(file).filter(|_| !file.contains(['/', '\\', ':']));
    let Some((txt_name, id)) = valid else {
        return Err(fail((PathBuf::from(file), io::ErrorKind::InvalidInput.into())));
    };
    let read = |p: PathBuf| std::fs::read(&p).map_err(|e| fail((p, e)));
    // everything is read BEFORE anything is written
    let txt = read(dir.join(file))?;
    let json_copy = dir.join(copy_name(JSON_NAME, &id));
    let json = if json_copy.is_file() { Some(read(json_copy)?) } else { None };

    let txt_path = dir.join(&txt_name);
    let kept = backup_song_at(dir, &txt_path, stamp).map_err(|e| backup_error(lang, "save_backup_failed", e))?;

    std::fs::write(&txt_path, txt).map_err(|e| fail((txt_path.clone(), e)))?;
    let json_path = dir.join(JSON_NAME);
    match json {
        Some(data) => std::fs::write(&json_path, data).map_err(|e| fail((json_path.clone(), e)))?,
        // The editor reads song_data.json before the .txt: a leftover one would
        // hide the restored notes. It was copied above when there was a .txt.
        None if json_path.is_file() => {
            std::fs::remove_file(&json_path).map_err(|e| fail((json_path.clone(), e)))?
        }
        None => {}
    }
    Ok(kept)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn folder(tag: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("usk_bak_{tag}_{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }
    fn put(dir: &Path, name: &str, text: &str) {
        std::fs::write(dir.join(name), text).unwrap();
    }
    fn get(dir: &Path, name: &str) -> String {
        std::fs::read_to_string(dir.join(name)).unwrap()
    }
    const S: &str = "2026-12-26_21-49";

    #[test]
    fn copies_are_dated_and_never_overwritten() {
        let d = folder("dated");
        let txt = d.join("A - B.txt");
        assert_eq!(backup_song_at(&d, &txt, S).unwrap(), None); // new song
        put(&d, "A - B.txt", "one");
        put(&d, JSON_NAME, "{1}");
        assert_eq!(backup_song_at(&d, &txt, S).unwrap().unwrap(), "A - B.txt.2026-12-26_21-49.bak");
        put(&d, "A - B.txt", "two");
        assert_eq!(backup_song_at(&d, &txt, S).unwrap().unwrap(), "A - B.txt.2026-12-26_21-49_2.bak");
        assert_eq!(get(&d, "A - B.txt.2026-12-26_21-49.bak"), "one");
        assert_eq!(get(&d, "A - B.txt.2026-12-26_21-49_2.bak"), "two");
        assert_eq!(get(&d, "song_data.json.2026-12-26_21-49.bak"), "{1}");
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn list_is_newest_first_and_ignores_other_files() {
        let d = folder("list");
        for f in [
            "A.txt", "A.txt.bak", "A.txt.2026-12-26_21-49.bak", "A.txt.2026-12-26_21-49_2.bak",
            "A.txt.2026-12-26_21-49_10.bak", "A.txt.2027-01-02_08-05.bak", "A.txt.oops.bak",
            "song_data.json.2026-12-26_21-49.bak",
        ] {
            put(&d, f, "x");
        }
        let ids: Vec<_> =
            list_song_backups(d.to_string_lossy().into()).into_iter().map(|b| b.id).collect();
        assert_eq!(ids, ["2027-01-02_08-05", "2026-12-26_21-49_10", "2026-12-26_21-49_2", S, "legacy"]);
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn restore_brings_both_files_back_and_keeps_the_current_version() {
        let d = folder("restore");
        put(&d, "A.txt", "old");
        put(&d, JSON_NAME, "old json");
        let copy = backup_song_at(&d, &d.join("A.txt"), S).unwrap().unwrap();
        put(&d, "A.txt", "new");
        put(&d, JSON_NAME, "new json");
        let kept = restore_at(&d, &copy, "2026-12-27_10-00", "pl").unwrap().unwrap();
        assert_eq!((get(&d, "A.txt"), get(&d, JSON_NAME)), ("old".into(), "old json".into()));
        assert_eq!(get(&d, &kept), "new");
        assert_eq!(get(&d, "song_data.json.2026-12-27_10-00.bak"), "new json");
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn restore_without_json_removes_the_newer_one() {
        let d = folder("nojson");
        put(&d, "A.txt", "old");
        let copy = backup_song_at(&d, &d.join("A.txt"), S).unwrap().unwrap();
        put(&d, JSON_NAME, "new json");
        restore_at(&d, &copy, S, "pl").unwrap();
        assert!(!d.join(JSON_NAME).exists());
        assert_eq!(get(&d, "song_data.json.2026-12-26_21-49_2.bak"), "new json");
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn restore_refuses_names_outside_the_folder_and_missing_files() {
        let d = folder("names");
        put(&d, "A.txt", "current");
        for f in ["../A.txt.2026-12-26_21-49.bak", "A.txt", "A.txt.x.bak", "B.txt.2026-12-26_21-49.bak"] {
            assert!(restore_at(&d, f, S, "en").is_err(), "{f}");
        }
        assert_eq!(get(&d, "A.txt"), "current");
        assert_eq!(std::fs::read_dir(&d).unwrap().count(), 1);
        let _ = std::fs::remove_dir_all(&d);
    }
}
