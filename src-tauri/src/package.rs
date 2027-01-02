//! Pacotes já gerados: carregar/salvar na Revisão, exportar MIDI, analisar
//! assets, varrer biblioteca e limpar auxiliares. Extraído de main.rs sem
//! mudança de lógica.

use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use uskmaker_core::Song;

use crate::{backups, sanitize_path_component, tr, tr_err};

// ---------------------------------------------------------------------------
// Tela de revisão manual (estilo Yass) - Fase 4.
//
// O contrato continua o mesmo da arquitetura original: o song_data.json é a
// fonte da verdade e o rust-core é o único que escreve o .txt. A tela de
// revisão carrega esse JSON, deixa o usuário ajustar notas/tempos/quebras na
// UI e, ao salvar, regrava o JSON E regenera o .txt pelo mesmo caminho de
// código já validado - nada de segunda implementação do formato.
// ---------------------------------------------------------------------------

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ReviewData {
    song: Song,
    /// Áudio do pacote (.ogg) - None se o arquivo sumiu da pasta.
    audio_path: Option<String>,
    /// Stem vocal isolado (se a pasta _work foi mantida) - ouvir só a voz
    /// facilita muito conferir o timing das sílabas.
    vocals_path: Option<String>,
    out_dir: String,
    /// Conteúdo bruto do _synced_lyrics.lrc do pacote (LRCLIB), se existir -
    /// a tabela "Tempos da letra" compara esses tempos com o que a IA mediu.
    /// None quando o pacote foi gerado sem letra sincronizada ou os
    /// auxiliares foram apagados.
    synced_lyrics: Option<String>,
    /// Link de origem do pacote, recuperado do log - deixa a tela de revisão
    /// devolver a música ao formulário sem o usuário procurar o link de novo.
    /// None quando a origem foi arquivo local ou o log já foi apagado.
    source_url: Option<String>,
}

// ---------------------------------------------------------------------------
// Análise de assets de um pacote (capa/fundo/vídeo) para sugerir download na
// tela de revisão. Funciona COM song_data.json (nosso pacote) OU só com o .txt
// (pacote de terceiro) - neste caso lê apenas os HEADERS do .txt, sem parsear
// as notas (isso exigiria um parser UltraStar completo, fora de escopo).
// ---------------------------------------------------------------------------
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PackageAnalysis {
    /// Achou song_data.json OU um .txt de chart na pasta.
    found: bool,
    /// "ours" (tem song_data.json) | "txt" (só o .txt) | "none".
    source: String,
    title: String,
    artist: String,
    has_cover: bool,
    has_bg: bool,
    has_video: bool,
    /// Caminhos completos dos três, para as prévias do painel.
    cover_path: Option<String>,
    bg_path: Option<String>,
    video_path: Option<String>,
    /// O áudio do jogo, para comparar a duração com a do vídeo.
    audio_path: Option<String>,
    /// Caminho do .txt quando source == "txt" (para inserir os headers
    /// #COVER/#VIDEO/#BACKGROUND ao baixar o asset).
    txt_path: Option<String>,
}

/// Lê só os headers (#KEY:VALUE) de um .txt UltraStar, parando na primeira
/// linha de nota. Chave em maiúsculas. Não parseia notas.
fn read_txt_headers(path: &Path) -> std::collections::HashMap<String, String> {
    let mut out = std::collections::HashMap::new();
    let Ok(bytes) = std::fs::read(path) else {
        return out;
    };
    for line in uskmaker_core::decode_txt(&bytes).trim_start_matches('\u{feff}').lines() {
        let line = line.trim();
        if !line.starts_with('#') {
            if line.is_empty() {
                continue;
            }
            break; // primeira linha de nota - acabaram os headers
        }
        if let Some((k, v)) = line[1..].split_once(':') {
            out.insert(k.trim().to_uppercase(), v.trim().to_string());
        }
    }
    out
}

/// Um asset "existe" quando há um nome referenciado E o arquivo está na pasta.
fn asset_present(dir: &Path, name: &Option<String>) -> bool {
    name.as_ref()
        .map(|n| !n.is_empty() && dir.join(n).exists())
        .unwrap_or(false)
}

fn asset_path(dir: &Path, name: &Option<String>) -> Option<String> {
    let name = name.as_ref().filter(|_| asset_present(dir, name))?;
    Some(dir.join(name).to_string_lossy().to_string())
}

/// The cover, background or video the package uses, only when it is a file
/// directly in the folder. `kind`: "cover", "background" or "video".
pub fn media_path(dir: &str, kind: &str) -> Option<PathBuf> {
    let a = analyze_package(dir.to_string());
    let path = PathBuf::from(match kind {
        "cover" => a.cover_path,
        "background" => a.bg_path,
        _ => a.video_path,
    }?);
    let inside = std::fs::canonicalize(path.parent()?).ok()? == std::fs::canonicalize(dir).ok()?;
    (inside && path.is_file()).then_some(path)
}

#[tauri::command]
pub fn analyze_package(dir: String) -> PackageAnalysis {
    let d = PathBuf::from(&dir);
    let none = || PackageAnalysis {
        found: false,
        source: "none".into(),
        title: String::new(),
        artist: String::new(),
        has_cover: false,
        has_bg: false,
        has_video: false,
        cover_path: None,
        bg_path: None,
        video_path: None,
        audio_path: None,
        txt_path: None,
    };

    // 1) Nosso pacote: song_data.json é a fonte da verdade.
    let json = d.join("song_data.json");
    if json.exists() {
        if let Ok(song) = Song::from_json_file(&json) {
            return PackageAnalysis {
                found: true,
                source: "ours".into(),
                title: song.title.clone(),
                artist: song.artist.clone(),
                has_cover: asset_present(&d, &song.cover_filename),
                has_bg: asset_present(&d, &song.background_filename),
                has_video: asset_present(&d, &song.video_filename),
                cover_path: asset_path(&d, &song.cover_filename),
                bg_path: asset_path(&d, &song.background_filename),
                video_path: asset_path(&d, &song.video_filename),
                audio_path: asset_path(&d, &Some(song.mp3_filename.clone())),
                txt_path: None,
            };
        }
    }

    // 2) Pacote de terceiro: o primeiro .txt de chart (ignora auxiliares "_*").
    if let Some(p) = first_chart_txt(&d) {
        let h = read_txt_headers(&p);
        let get = |k: &str| h.get(k).cloned();
        return PackageAnalysis {
            found: true,
            source: "txt".into(),
            title: get("TITLE").unwrap_or_default(),
            artist: get("ARTIST").unwrap_or_default(),
            has_cover: asset_present(&d, &get("COVER")),
            has_bg: asset_present(&d, &get("BACKGROUND")),
            has_video: asset_present(&d, &get("VIDEO")),
            cover_path: asset_path(&d, &get("COVER")),
            bg_path: asset_path(&d, &get("BACKGROUND")),
            video_path: asset_path(&d, &get("VIDEO")),
            audio_path: asset_path(&d, &get("MP3").or_else(|| get("AUDIO"))),
            txt_path: Some(p.to_string_lossy().to_string()),
        };
    }

    none()
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LibrarySongItem {
    pub dir: String,
    pub title: String,
    pub artist: String,
    pub has_cover: bool,
    pub has_bg: bool,
    pub has_video: bool,
    pub source: String,
}

#[tauri::command]
pub fn scan_library(root_dir: String) -> Vec<LibrarySongItem> {
    let root = PathBuf::from(&root_dir);
    let mut songs = Vec::new();
    let mut queue = vec![(root, 0usize)];

    while let Some((curr, depth)) = queue.pop() {
        if depth > 3 {
            continue;
        }
        let a = analyze_package(curr.to_string_lossy().to_string());
        if a.found {
            songs.push(LibrarySongItem {
                dir: curr.to_string_lossy().to_string(),
                title: a.title,
                artist: a.artist,
                has_cover: a.has_cover,
                has_bg: a.has_bg,
                has_video: a.has_video,
                source: a.source,
            });
            continue;
        }
        if let Ok(entries) = std::fs::read_dir(&curr) {
            for entry in entries.flatten() {
                let p = entry.path();
                if p.is_dir() {
                    let name = p.file_name().and_then(|n| n.to_str()).unwrap_or("");
                    if !name.starts_with('.')
                        && !name.starts_with('_')
                        && name != "target"
                        && name != "node_modules"
                    {
                        queue.push((p, depth + 1));
                    }
                }
            }
        }
    }

    songs.sort_by(|a, b| {
        a.artist
            .to_lowercase()
            .cmp(&b.artist.to_lowercase())
            .then_with(|| a.title.to_lowercase().cmp(&b.title.to_lowercase()))
    });
    songs
}

/// Melhor esforço para lembrar de ONDE veio um pacote já gerado.
///
/// O link não é gravado em lugar nenhum de propósito - mas o yt-dlp imprime
/// "[youtube] Extracting URL: <link>" no log do processo, e o log fica na
/// pasta. Ler dali resolve o caso real do usuário: depois de gerar, o
/// formulário é limpo e recuperar o link significava ir caçar no navegador.
///
/// Falhar aqui não é erro: origem em arquivo local não deixa essa linha, e o
/// log some se o usuário marcou "remover intermediários". O botão então
/// devolve só artista e título.
fn read_source_url(dir: &Path) -> Option<String> {
    let log = std::fs::read_to_string(dir.join("_process_output.log")).ok()?;
    for line in log.lines() {
        if let Some((_, rest)) = line.split_once("Extracting URL:") {
            let url = rest.trim();
            if url.starts_with("http") {
                return Some(url.to_string());
            }
        }
    }
    None
}

/// Charts `.txt` da pasta (têm #BPM; leia-me e auxiliares "_*" ficam fora), com
/// os "[DUET]" por último: em pacote antigo com os dois, o atual é o sem sufixo
/// (issue #56).
fn chart_txts(dir: &Path) -> Vec<PathBuf> {
    let name = |p: &Path| p.file_name().unwrap_or_default().to_string_lossy().to_uppercase();
    let mut found: Vec<PathBuf> = std::fs::read_dir(dir)
        .into_iter()
        .flatten()
        .flatten()
        .map(|entry| entry.path())
        .filter(|p| {
            p.is_file()
                && name(p).ends_with(".TXT")
                && !name(p).starts_with('_')
                && read_txt_headers(p).contains_key("BPM")
        })
        .collect();
    found.sort_by_key(|p| (name(p).contains("[DUET]"), name(p)));
    found
}

fn first_chart_txt(dir: &Path) -> Option<PathBuf> {
    chart_txts(dir).into_iter().next()
}

/// The .txt that save_song writes for this package, or the only one it has.
pub fn chart_of(dir: &Path) -> Option<PathBuf> {
    let song = Song::from_json_file(&dir.join("song_data.json")).ok();
    let known = song.map(|s| {
        let base = sanitize_path_component(&format!("{} - {}", s.artist, s.title));
        chart_txt_path(dir, &base, s.source_txt.as_deref())
    });
    known.filter(|p| p.is_file()).or_else(|| first_chart_txt(dir))
}

#[tauri::command]
pub fn load_song(out_dir: String, lang: String) -> Result<ReviewData, String> {
    let dir = PathBuf::from(&out_dir);
    let json_path = dir.join("song_data.json");
    let (json_song, json_error) = if json_path.exists() {
        match Song::from_json_file(&json_path) {
            Ok(song) => (Some(song), None),
            Err(err) => (None, Some(err)),
        }
    } else {
        (None, None)
    };
    let song = if let Some(song) = json_song {
        song
    } else if let Some(txt_file) = first_chart_txt(&dir) {
        let parsed = Song::from_txt_file(&txt_file).map_err(|e| e)?;
        if !json_path.exists() {
            if let Ok(json_str) = serde_json::to_string_pretty(&parsed) {
                let _ = std::fs::write(&json_path, json_str);
            }
        }
        parsed
    } else if let Some(err) = json_error {
        return Err(tr(&lang, "read_file")
            .replace("{path}", &json_path.display().to_string())
            .replace("{err}", &err.to_string()));
    } else {
        return Err(tr(&lang, "no_song_json").replace("{path}", &dir.display().to_string()));
    };

    let audio = dir.join(&song.mp3_filename);
    let mut audio_path = audio
        .exists()
        .then(|| audio.to_string_lossy().to_string());

    if audio_path.is_none() {
        if let Ok(entries) = std::fs::read_dir(&dir) {
            for entry in entries.flatten() {
                let p = entry.path();
                if p.is_file() {
                    if let Some(ext) = p.extension().and_then(|s| s.to_str()) {
                        let ext_lower = ext.to_ascii_lowercase();
                        if ["mp3", "ogg", "m4a", "wav", "flac"].contains(&ext_lower.as_str()) {
                            let fname = p.file_name().and_then(|s| s.to_str()).unwrap_or("");
                            if !fname.starts_with('_') {
                                audio_path = Some(p.to_string_lossy().to_string());
                                break;
                            }
                        }
                    }
                }
            }
        }
    }

    // O stem vocal fica em _work/stems/**/vocals.wav (independente do separador:
    // htdemucs, roformer, etc.) quando o usuário NÃO marcou "remover intermediários".
    let mut vocals_path = None;
    let stems_root = dir.join("_work").join("stems");
    if stems_root.exists() {
        let direct = stems_root.join("vocals.wav");
        if direct.exists() {
            vocals_path = Some(direct.to_string_lossy().to_string());
        } else if let Ok(models) = std::fs::read_dir(&stems_root) {
            for model_entry in models.flatten() {
                let p = model_entry.path();
                if p.is_dir() {
                    let direct_sub = p.join("vocals.wav");
                    if direct_sub.exists() {
                        vocals_path = Some(direct_sub.to_string_lossy().to_string());
                        break;
                    }
                    if let Ok(subs) = std::fs::read_dir(&p) {
                        for sub_entry in subs.flatten() {
                            let candidate = sub_entry.path().join("vocals.wav");
                            if candidate.exists() {
                                vocals_path = Some(candidate.to_string_lossy().to_string());
                                break;
                            }
                        }
                    }
                }
                if vocals_path.is_some() {
                    break;
                }
            }
        }
    }

    if vocals_path.is_none() {
        if let Some(voc_fn) = &song.vocals_filename {
            let candidate = dir.join(voc_fn);
            if candidate.exists() {
                vocals_path = Some(candidate.to_string_lossy().to_string());
            }
        }
    }

    // Letra sincronizada original do pacote: usada só para leitura, na tabela
    // de conferência de tempos. Ausência não é erro.
    let synced_lyrics = std::fs::read_to_string(dir.join("_synced_lyrics.lrc")).ok();

    Ok(ReviewData {
        song,
        audio_path,
        vocals_path,
        out_dir: dir.to_string_lossy().to_string(),
        synced_lyrics,
        source_url: read_source_url(&dir),
    })
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SaveResult {
    /// Nome da cópia do `.txt` anterior, quando foi pedida e havia um.
    backup_file: Option<String>,
    txt_path: String,
    /// Avisos de validação (ex.: notas sobrepostas) - o arquivo é escrito
    /// mesmo assim, espelhando o comportamento de sempre do rust-core.
    warnings: Vec<String>,
}

/// `.txt` do jogo que o Salvar reescreve: o de onde a música foi importada,
/// senão o "<base>.txt", senão o único chart da pasta (música de fora com outro
/// nome, issue #58, ou pacote antigo que só tem o "[DUET]", issue #56). Só cria
/// arquivo quando não há qual reescrever.
fn chart_txt_path(dir: &Path, base: &str, source_txt: Option<&str>) -> PathBuf {
    // file_name(): o nome vem do song_data.json e não pode sair da pasta
    let source = source_txt.and_then(|s| Path::new(s).file_name()).map(|n| dir.join(n));
    if let Some(p) = source.filter(|p| p.is_file()) {
        return p;
    }
    let plain = dir.join(format!("{base}.txt"));
    let old_duet = dir.join(format!("{base} [DUET].txt"));
    if plain.exists() {
        return plain;
    }
    if old_duet.exists() {
        return old_duet;
    }
    let mut charts = chart_txts(dir);
    if charts.len() == 1 {
        charts.remove(0)
    } else {
        plain
    }
}

#[tauri::command]
pub fn save_song(out_dir: String, mut song: Song, lang: String, backup: bool) -> Result<SaveResult, String> {
    let dir = PathBuf::from(&out_dir);

    // Issue #35: incluir a versão do USKMaker no header #CREATOR
    if song.creator.is_empty() || song.creator == "USKMaker" {
        song.creator = format!("USKMaker v{}", env!("CARGO_PKG_VERSION"));
    }

    let txt_path = chart_txt_path(
        &dir,
        &sanitize_path_component(&format!("{} - {}", song.artist, song.title)),
        song.source_txt.as_deref(),
    );
    // Antes de QUALQUER escrita: se a cópia falhar, os dois arquivos ficam como estavam.
    let backup_file = if backup {
        backups::backup_song(&dir, &txt_path).map_err(|e| backups::backup_error(&lang, "save_backup_failed", e))?
    } else {
        None
    };

    let json_path = dir.join("song_data.json");
    let json = serde_json::to_string_pretty(&song)
        .map_err(|e| tr_err(&lang, "json_serialize", &e))?;
    std::fs::write(&json_path, json).map_err(|e| {
        tr(&lang, "write_file")
            .replace("{path}", &json_path.display().to_string())
            .replace("{err}", &e.to_string())
    })?;

    song.write(&txt_path).map_err(|e| {
        tr(&lang, "write_txt_path")
            .replace("{path}", &txt_path.display().to_string())
            .replace("{err}", &e.to_string())
    })?;

    let midi_path = dir.join(format!(
        "{}.mid",
        sanitize_path_component(&format!("{} - {}", song.artist, song.title))
    ));
    if midi_path.exists() {
        let _ = song.write_midi(&midi_path);
    }

    Ok(SaveResult {
        backup_file,
        txt_path: txt_path.to_string_lossy().to_string(),
        // O aviso é montado AQUI, não no rust-core: aquele crate não conhece
        // idioma, e a frase fixa em português chegava assim a quem usa o app
        // em inglês.
        warnings: song
            .find_overlaps()
            .into_iter()
            .map(|o| {
                tr(&lang, "overlap_warning")
                    .replace("{a}", &o.first_index.to_string())
                    .replace("{aend}", &o.first_end_beat.to_string())
                    .replace("{b}", &o.second_index.to_string())
                    .replace("{bstart}", &o.second_start_beat.to_string())
            })
            .collect(),
    })
}

#[tauri::command]
pub fn export_song_midi(out_dir: String, song: Song, lang: String) -> Result<String, String> {
    let dir = PathBuf::from(&out_dir);
    let midi_path = dir.join(format!(
        "{}.mid",
        sanitize_path_component(&format!("{} - {}", song.artist, song.title))
    ));
    song.write_midi(&midi_path).map_err(|e| {
        tr(&lang, "write_file")
            .replace("{path}", &midi_path.display().to_string())
            .replace("{err}", &e.to_string())
    })?;
    Ok(midi_path.to_string_lossy().to_string())
}

/// Cópia do chart no formato do USDB (`to_usdb_txt`) no caminho que o usuário
/// escolheu no diálogo. Fora da pasta do pacote de propósito: um segundo .txt
/// ali, sem #MP3, apareceria no jogo como música quebrada.
#[tauri::command]
pub fn export_song_usdb(path: String, out_dir: String, mut song: Song, lang: String) -> Result<String, String> {
    let target = PathBuf::from(&path);
    if !target
        .extension()
        .is_some_and(|e| e.eq_ignore_ascii_case("txt"))
    {
        return Err(tr(&lang, "write_file")
            .replace("{path}", &path)
            .replace("{err}", ".txt"));
    }
    if song.creator.is_empty() || song.creator == "USKMaker" {
        song.creator = format!("USKMaker v{}", env!("CARGO_PKG_VERSION"));
    }
    // pacote antigo sem #AUDIOURL: o link fica no log da geração
    if song.audio_url.is_none() {
        song.audio_url = read_source_url(Path::new(&out_dir));
    }
    std::fs::write(&target, song.to_usdb_txt()).map_err(|e| {
        tr(&lang, "write_file")
            .replace("{path}", &path)
            .replace("{err}", &e.to_string())
    })?;
    Ok(path)
}

/// Apaga os arquivos auxiliares (não essenciais) da pasta de UMA música já
/// finalizada: os intermediários `.json` (song_data.json / _job_status.json),
/// os logs `.log` (pipeline_debug.log / _process_output.log) e a letra
/// sincronizada `.lrc`. Preserva o essencial do pacote: o `.txt` do UltraStar,
/// o áudio (.ogg), a capa e o vídeo.
///
/// ATENÇÃO: remover o song_data.json inviabiliza a tela de revisão manual
/// desse pacote (ela lê exatamente esse arquivo). É opt-in e o usuário é
/// avisado disso na interface. Best-effort: falha em um arquivo não derruba
/// os demais nem o comando.
/// Decide se um arquivo da pasta do pacote é AUXILIAR (pode ser apagado) a
/// partir do nome. Auxiliares: intermediários `.json` (song_data.json /
/// _job_status.json), logs `.log` (pipeline_debug.log / _process_output.log),
/// a letra sincronizada `.lrc` e a cópia da letra de entrada
/// (`_lyrics_input.txt`, o único auxiliar em .txt). O `.txt` do UltraStar tem
/// outro nome e NÃO começa com "_", então é preservado — assim como .ogg,
/// capa e vídeo. Função pura para poder ser testada isoladamente.
fn is_aux_package_file(file_name: &str) -> bool {
    if file_name == "_lyrics_input.txt" || file_name == "_lyrics_transcribed.txt" {
        return true;
    }
    let ext = std::path::Path::new(file_name)
        .extension()
        .and_then(|e| e.to_str())
        .map(|e| e.to_ascii_lowercase());
    matches!(ext.as_deref(), Some("json") | Some("log") | Some("lrc"))
}

#[tauri::command]
pub fn clean_song_extras(dir: String) -> Result<(), String> {
    let dir_path = std::path::Path::new(&dir);
    let entries = match std::fs::read_dir(dir_path) {
        Ok(e) => e,
        // pasta inexistente/ilegível: nada a fazer, não é erro fatal
        Err(_) => return Ok(()),
    };
    for entry in entries.flatten() {
        let path = entry.path();
        if !path.is_file() {
            continue;
        }
        let name = path.file_name().and_then(|n| n.to_str()).unwrap_or("");
        if is_aux_package_file(name) {
            let _ = std::fs::remove_file(&path);
        }
    }
    Ok(())
}

#[cfg(test)]
mod clean_extras_tests {
    use super::{clean_song_extras, is_aux_package_file};

    #[test]
    fn classifica_auxiliares_e_preserva_essenciais() {
        // Espelha exatamente os nomes de uma pasta real gerada pelo pipeline.
        let apagar = [
            "_lyrics_input.txt",
            "_lyrics_transcribed.txt",
            "_process_output.log",
            "pipeline_debug.log",
            "song_data.json",
            "_job_status.json",
            "_synced_lyrics.lrc",
        ];
        let manter = [
            "Rita Lee - Sangue Latino.txt",
            "Rita Lee - Sangue Latino (rust).txt",
            "Rita Lee - Sangue Latino.ogg",
            "Rita Lee - Sangue Latino [CO].jpg",
            "Rita Lee - Sangue Latino.mp4",
        ];
        for f in apagar {
            assert!(is_aux_package_file(f), "deveria apagar: {f}");
        }
        for f in manter {
            assert!(!is_aux_package_file(f), "deveria manter: {f}");
        }
    }

    #[test]
    fn remove_de_uma_pasta_real_so_os_auxiliares() {
        // Cria uma pasta temporária com os MESMOS arquivos de um pacote real e
        // roda o comando de verdade; confirma que só os auxiliares somem.
        let base = std::env::temp_dir().join(format!("usk_clean_test_{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&base);
        std::fs::create_dir_all(&base).unwrap();

        let essenciais = [
            "Rita Lee - Sangue Latino.txt",
            "Rita Lee - Sangue Latino.ogg",
            "Rita Lee - Sangue Latino [CO].jpg",
            "Rita Lee - Sangue Latino.mp4",
        ];
        let auxiliares = [
            "_lyrics_input.txt",
            "_process_output.log",
            "pipeline_debug.log",
            "song_data.json",
        ];
        for f in essenciais.iter().chain(auxiliares.iter()) {
            std::fs::write(base.join(f), b"x").unwrap();
        }

        clean_song_extras(base.to_string_lossy().to_string()).unwrap();

        for f in essenciais {
            assert!(base.join(f).exists(), "essencial sumiu: {f}");
        }
        for f in auxiliares {
            assert!(!base.join(f).exists(), "auxiliar sobrou: {f}");
        }
        let _ = std::fs::remove_dir_all(&base);
    }
}

#[cfg(test)]
mod chart_txt_tests {
    use super::chart_txt_path;

    #[test]
    fn salvar_reescreve_o_txt_de_dueto_antigo_em_vez_de_criar_outro() {
        // Issue #56.
        let dir = std::env::temp_dir().join(format!("usk_chart_txt_{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let name = || {
            let p = chart_txt_path(&dir, "A - B", None);
            p.file_name().unwrap().to_string_lossy().to_string()
        };
        assert_eq!(name(), "A - B.txt");
        std::fs::write(dir.join("A - B [DUET].txt"), b"x").unwrap();
        assert_eq!(name(), "A - B [DUET].txt");
        // com os dois, o editado é o sem sufixo (criado pelo Salvar antigo)
        std::fs::write(dir.join("A - B.txt"), b"x").unwrap();
        assert_eq!(name(), "A - B.txt");
        let _ = std::fs::remove_dir_all(&dir);
    }
}

#[cfg(test)]
mod analyze_tests {
    use super::analyze_package;

    #[test]
    fn pacote_de_terceiro_le_headers_do_txt_e_detecta_assets_faltantes() {
        // Pasta SEM song_data.json (terceiro), com um .txt de chart e só a capa.
        let base = std::env::temp_dir().join(format!("usk_analyze_test_{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&base);
        std::fs::create_dir_all(&base).unwrap();

        let txt = "#TITLE:Beat Acelerado\n#ARTIST:Metrô\n#MP3:Metrô - Beat Acelerado.ogg\n\
                   #COVER:Metrô - Beat Acelerado [CO].jpg\n#VIDEO:Metrô - Beat Acelerado.mp4\n\
                   #BPM:303\n#GAP:1000\n: 0 4 5 Beat\n: 4 4 5 a\nE\n";
        std::fs::write(base.join("Metrô - Beat Acelerado.txt"), txt).unwrap();
        // Só a capa existe; o vídeo é referenciado mas o arquivo não está lá.
        std::fs::write(base.join("Metrô - Beat Acelerado [CO].jpg"), b"x").unwrap();
        // Auxiliar não pode ser confundido com o chart.
        std::fs::write(base.join("_lyrics_input.txt"), b"letra").unwrap();

        let a = analyze_package(base.to_string_lossy().to_string());
        assert!(a.found);
        assert_eq!(a.source, "txt");
        assert_eq!(a.title, "Beat Acelerado");
        assert_eq!(a.artist, "Metrô");
        assert!(a.has_cover, "capa existe -> tem");
        assert!(!a.has_video, "vídeo referenciado mas ausente -> não tem");
        assert!(!a.has_bg, "sem #BACKGROUND -> não tem");
        assert!(a.txt_path.is_some());

        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    fn pasta_sem_chart_nem_json_e_none() {
        let base = std::env::temp_dir().join(format!("usk_analyze_none_{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&base);
        std::fs::create_dir_all(&base).unwrap();
        std::fs::write(base.join("_process_output.log"), b"x").unwrap();
        let a = analyze_package(base.to_string_lossy().to_string());
        assert!(!a.found);
        assert_eq!(a.source, "none");
        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    fn scan_library_varre_subpastas_e_retorna_musicas() {
        use super::scan_library;
        let root = std::env::temp_dir().join(format!("usk_lib_scan_{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&root);
        let song_dir = root.join("Rock").join("Queen - Bohemian Rhapsody");
        std::fs::create_dir_all(&song_dir).unwrap();
        let txt = "#TITLE:Bohemian Rhapsody\n#ARTIST:Queen\n#MP3:song.mp3\n#BPM:280\n: 0 4 5 Is\nE\n";
        std::fs::write(song_dir.join("Queen - Bohemian Rhapsody.txt"), txt).unwrap();

        let list = scan_library(root.to_string_lossy().to_string());
        assert_eq!(list.len(), 1);
        assert_eq!(list[0].title, "Bohemian Rhapsody");
        assert_eq!(list[0].artist, "Queen");
        let _ = std::fs::remove_dir_all(&root);
    }
}

#[cfg(test)]
mod txt_review_tests {
    use super::{load_song, save_song};

    #[test]
    fn importa_edita_e_salva_chart_txt_sem_dados_auxiliares() {
        let dir = std::env::temp_dir().join(format!("usk_txt_review_{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join("audio.ogg"), b"audio").unwrap();
        std::fs::write(
            dir.join("Demo - Song.txt"),
            "#TITLE:Song\n#ARTIST:Demo\n#MP3:audio.ogg\n#BPM:300\n#GAP:0\n: 0 4 5 La\nE\n",
        )
        .unwrap();

        let loaded = load_song(dir.to_string_lossy().to_string(), "pt".into()).unwrap();
        assert_eq!(loaded.song.notes.len(), 1);
        let audio_path = dir.join("audio.ogg").to_string_lossy().to_string();
        assert_eq!(loaded.audio_path.as_deref(), Some(audio_path.as_str()));
        assert!(dir.join("song_data.json").exists());

        let mut edited = loaded.song;
        edited.notes[0].text = "Oi".into();
        save_song(dir.to_string_lossy().to_string(), edited, "pt".into(), false).unwrap();
        let reloaded = load_song(dir.to_string_lossy().to_string(), "pt".into()).unwrap();
        assert_eq!(reloaded.song.notes[0].text, "Oi");

        std::fs::write(dir.join("song_data.json"), "broken json").unwrap();
        let imported = load_song(dir.to_string_lossy().to_string(), "pt".into()).unwrap();
        assert_eq!(imported.song.notes.len(), 1);
        assert_eq!(
            std::fs::read_to_string(dir.join("song_data.json")).unwrap(),
            "broken json"
        );
        save_song(
            dir.to_string_lossy().to_string(),
            imported.song,
            "pt".into(),
            false,
        )
        .unwrap();

        let _ = std::fs::remove_dir_all(&dir);
    }
}

#[cfg(test)]
mod imported_chart_tests {
    use super::{load_song, save_song};

    fn pasta(nome: &str) -> std::path::PathBuf {
        let dir = std::env::temp_dir().join(format!("usk_{nome}_{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    fn chart(texto: &str) -> String {
        format!("#TITLE:Song\n#ARTIST:Demo\n#MP3:a.ogg\n#BPM:300\n#GAP:0\n: 0 4 5 {texto}\nE\n")
    }

    /// Abre, troca o texto da 1ª nota e salva; devolve o nome do .txt gravado.
    fn edita(dir: &std::path::Path) -> String {
        let d = dir.to_string_lossy().to_string();
        let mut song = load_song(d.clone(), "pt".into()).unwrap().song;
        song.notes[0].text = "novo".into();
        let saved = save_song(d, song, "pt".into(), false).unwrap();
        let p = std::path::PathBuf::from(saved.txt_path);
        p.file_name().unwrap().to_string_lossy().to_string()
    }

    #[test]
    fn salvar_musica_de_fora_reescreve_o_txt_aberto_e_nao_cria_outro() {
        // Issue #58. O leia-me não é chart, mesmo vindo antes na ordem.
        let dir = pasta("fora");
        std::fs::write(dir.join("LEIA-ME.txt"), "obrigado").unwrap();
        std::fs::write(dir.join("notes.txt"), chart("velho")).unwrap();
        assert_eq!(edita(&dir), "notes.txt");
        assert!(std::fs::read_to_string(dir.join("notes.txt")).unwrap().contains("novo"));
        assert!(!dir.join("Demo - Song.txt").exists());
        assert_eq!(std::fs::read_to_string(dir.join("LEIA-ME.txt")).unwrap(), "obrigado");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn dueto_antigo_com_dois_txt_abre_o_atual_e_nao_o_duet() {
        let dir = pasta("dois");
        std::fs::write(dir.join("Demo - Song [DUET].txt"), chart("velho")).unwrap();
        std::fs::write(dir.join("Demo - Song.txt"), chart("atual")).unwrap();
        let d = dir.to_string_lossy().to_string();
        assert_eq!(load_song(d, "pt".into()).unwrap().song.notes[0].text, "atual");
        assert_eq!(edita(&dir), "Demo - Song.txt");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn source_txt_nao_sai_da_pasta() {
        let dir = pasta("foge");
        let vizinho = dir.join("vizinho.txt");
        let dentro = dir.join("pacote");
        std::fs::create_dir_all(&dentro).unwrap();
        std::fs::write(&vizinho, "intacto").unwrap();
        std::fs::write(dentro.join("x.txt"), chart("a")).unwrap();
        let d = dentro.to_string_lossy().to_string();
        let mut song = load_song(d.clone(), "pt".into()).unwrap().song;
        song.source_txt = Some("../vizinho.txt".into());
        save_song(d, song, "pt".into(), false).unwrap();
        assert_eq!(std::fs::read_to_string(&vizinho).unwrap(), "intacto");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn only_media_of_the_song_folder_is_deleted_or_opened() {
        let base = std::env::temp_dir().join(format!("uskmaker_media_{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&base);
        let song = base.join("song");
        std::fs::create_dir_all(&song).unwrap();
        for f in [song.join("v.mp4"), base.join("other.jpg")] {
            std::fs::write(f, b"x").unwrap();
        }
        std::fs::write(song.join("a.txt"), "#TITLE:t\n#ARTIST:a\n#COVER:../other.jpg\n#VIDEO:v.mp4\n#BPM:300\n: 0 1 0 a\nE\n").unwrap();
        let dir = song.to_string_lossy().to_string();
        assert_eq!(super::media_path(&dir, "video"), Some(song.join("v.mp4")));
        assert_eq!(super::media_path(&dir, "cover"), None);
        assert_eq!(super::media_path(&dir, "background"), None);
        let _ = std::fs::remove_dir_all(&base);
    }
}
