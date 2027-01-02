//! Comandos de uma chamada só, fora do servidor persistente da geração:
//! scripts avulsos do sidecar (vídeo, repitch, realinhamento C6, dados do
//! vídeo, yt-dlp, NetEase, assets do pacote) e leitura de tags do áudio.
//! Extraídos de main.rs sem mudança de lógica.

use std::path::PathBuf;
use tokio::process::Command;
use uskmaker_core::Song;

#[cfg(windows)]
use crate::platform::CREATE_NO_WINDOW;
use crate::{resolve_sidecar, tr, tr_err, YT_COOKIES_ENV};

/// Refaz o .mp4 de karaokê de um pacote JÁ gerado, a partir do song_data.json
/// atual da pasta. NÃO roda IA: leva segundos, não minutos.
///
/// POR QUE EXISTE: o save_song da tela de revisão grava o song_data.json
/// corrigido e reescreve o .txt - e só. O vídeo ficava com os tempos ANTIGOS,
/// silenciosamente. Sem este comando, aplicar um ajuste de meio segundo na
/// revisão obrigava a reprocessar a música inteira (Demucs + WhisperX) só para
/// refazer um passo que não depende de nada disso.
#[tauri::command]
pub async fn regenerate_video(app: tauri::AppHandle, out_dir: String, lang: String) -> Result<String, String> {
    let (code_dir, python) = resolve_sidecar(&app, &lang)?;
    let mut cmd = Command::new(&python);
    // -m pipeline.video_export com cwd no código do sidecar: mesma forma como
    // o resto da pipeline é invocada, então importações relativas funcionam.
    cmd.arg("-m").arg("pipeline.video_export").arg("--dir").arg(&out_dir);
    cmd.current_dir(&code_dir);
    // As mensagens de erro do video_export (a última linha do stderr vira o
    // erro na tela, abaixo) já existem em pt/en e escolhem o idioma por
    // USKMAKER_LANG - só faltava o app passar a escolha do usuário. Sem isto
    // valia o locale da máquina, que pode não bater com a interface.
    cmd.env("USKMAKER_LANG", &lang);
    #[cfg(windows)]
    cmd.creation_flags(CREATE_NO_WINDOW);
    match cmd.output().await {
        Ok(out) if out.status.success() => {
            Ok(String::from_utf8_lossy(&out.stdout).trim().to_string())
        }
        // O sidecar já devolve mensagem no idioma da interface para os casos
        // previstos (song_data.json ausente, áudio ausente, ffmpeg sem libass).
        Ok(out) => {
            let err = String::from_utf8_lossy(&out.stderr);
            let last = err.lines().rev().find(|l| !l.trim().is_empty()).unwrap_or("");
            Err(last.to_string())
        }
        Err(e) => Err(e.to_string()),
    }
}

/// Re-extrai os pitches das notas a partir do áudio vocal do pacote (SwiftF0)
/// e calcula o Score de Aderência Vocal (0-10.000 pts) antes e depois.
#[tauri::command]
pub async fn repitch_song(
    app: tauri::AppHandle,
    out_dir: String,
    song: Song,
    indices: Option<Vec<usize>>,
    lang: String,
) -> Result<serde_json::Value, String> {
    let (code_dir, python) = resolve_sidecar(&app, &lang)?;
    let dir = PathBuf::from(&out_dir);
    let temp_in = dir.join("_repitch_in.json");
    let mut value = serde_json::to_value(&song).map_err(|e| tr_err(&lang, "json_serialize", &e))?;
    // notas selecionadas na revisão: o repitch.py as parte onde o tom muda
    if let Some(idx) = indices {
        value["repitch_indices"] = serde_json::json!(idx);
    }
    let json = serde_json::to_string_pretty(&value)
        .map_err(|e| tr_err(&lang, "json_serialize", &e))?;
    std::fs::write(&temp_in, json).map_err(|e| {
        tr(&lang, "write_file")
            .replace("{path}", &temp_in.display().to_string())
            .replace("{err}", &e.to_string())
    })?;

    let mut cmd = Command::new(&python);
    cmd.arg("-m").arg("pipeline.repitch").arg("--dir").arg(&out_dir);
    cmd.current_dir(&code_dir);
    cmd.env("USKMAKER_LANG", &lang);
    #[cfg(windows)]
    cmd.creation_flags(CREATE_NO_WINDOW);
    let output = cmd.output().await;
    let _ = std::fs::remove_file(&temp_in);

    match output {
        Ok(out) if out.status.success() => {
            let stdout = String::from_utf8_lossy(&out.stdout);
            let last_json = stdout
                .lines()
                .rev()
                .find(|l| l.trim().starts_with('{'))
                .unwrap_or(stdout.trim());
            serde_json::from_str(last_json).map_err(|e| e.to_string())
        }
        Ok(out) => {
            let err = String::from_utf8_lossy(&out.stderr);
            let last = err.lines().rev().find(|l| !l.trim().is_empty()).unwrap_or("");
            Err(last.to_string())
        }
        Err(e) => Err(e.to_string()),
    }
}

/// Curva medida da voz para a Revisão (python-sidecar/pipeline/voice_curve.py):
/// o arquivo gravado na geração ou, num pacote antigo, medida agora a partir da
/// voz isolada. None = pacote sem a curva e sem a voz.
#[tauri::command]
pub async fn voice_curve(
    app: tauri::AppHandle,
    out_dir: String,
    vocals_path: Option<String>,
    lang: String,
) -> Result<Option<serde_json::Value>, String> {
    if let Ok(text) = std::fs::read_to_string(PathBuf::from(&out_dir).join("_voice_curve.json")) {
        if let Ok(curve) = serde_json::from_str(&text) {
            return Ok(Some(curve));
        }
    }
    let Some(vocals) = vocals_path else { return Ok(None) };
    let (code_dir, python) = resolve_sidecar(&app, &lang)?;
    let mut cmd = Command::new(&python);
    cmd.args(["-m", "pipeline.voice_curve", "--dir", &out_dir, "--vocals", &vocals]);
    cmd.current_dir(&code_dir).kill_on_drop(true);
    #[cfg(windows)]
    cmd.creation_flags(CREATE_NO_WINDOW);
    let out = cmd.output().await.map_err(|e| e.to_string())?;
    serde_json::from_slice(&out.stdout)
        .map(Some)
        .map_err(|_| String::from_utf8_lossy(&out.stderr).trim().to_string())
}

/// Realinha pelo CTC só o trecho entre as âncoras que o usuário marcou na
/// revisão (item C6; ver python-sidecar/pipeline/realign.py). Recebe a música
/// ATUAL da tela (com as edições não salvas) e devolve
/// {notes, phrase_breaks_after_index, lines}; a tela aplica com desfazer.
#[tauri::command]
pub async fn realign_song(
    app: tauri::AppHandle,
    out_dir: String,
    song: Song,
    anchors: serde_json::Value,
    lang: String,
) -> Result<serde_json::Value, String> {
    let (code_dir, python) = resolve_sidecar(&app, &lang)?;
    let temp_in = PathBuf::from(&out_dir).join("_realign_in.json");
    let json = serde_json::to_string(&serde_json::json!({ "song": song, "anchors": anchors }))
        .map_err(|e| tr_err(&lang, "json_serialize", &e))?;
    std::fs::write(&temp_in, json).map_err(|e| {
        tr(&lang, "write_file")
            .replace("{path}", &temp_in.display().to_string())
            .replace("{err}", &e.to_string())
    })?;

    let mut cmd = Command::new(&python);
    cmd.arg("-m").arg("pipeline.realign").arg("--dir").arg(&out_dir);
    cmd.current_dir(&code_dir);
    cmd.env("USKMAKER_LANG", &lang);
    // mesmo motivo do spawn da geração: log do Python em UTF-8 no Windows
    cmd.env("PYTHONUTF8", "1");
    #[cfg(windows)]
    cmd.creation_flags(CREATE_NO_WINDOW);
    let output = cmd.output().await;
    let _ = std::fs::remove_file(&temp_in);

    match output {
        Ok(out) if out.status.success() => {
            let stdout = String::from_utf8_lossy(&out.stdout);
            let last_json = stdout
                .lines()
                .rev()
                .find(|l| l.trim().starts_with('{'))
                .unwrap_or(stdout.trim());
            serde_json::from_str(last_json).map_err(|e| e.to_string())
        }
        Ok(out) => {
            let err = String::from_utf8_lossy(&out.stderr);
            let last = err.lines().rev().find(|l| !l.trim().is_empty()).unwrap_or("");
            Err(last.to_string())
        }
        Err(e) => Err(e.to_string()),
    }
}

/// Metadados de um vídeo do YouTube SEM baixar nada: artista, título e -
/// principalmente - a DURAÇÃO, que é o que permite escolher o registro certo
/// entre as dezenas que o LRCLIB costuma ter para a mesma música.
/// Irmão do read_audio_tags (arquivo local); mesma promessa de nunca falhar
/// ruidosamente - devolve {} e a interface segue como antes.
/// `async` + tokio: um comando Tauri sem `async` roda na THREAD PRINCIPAL, a
/// mesma que desenha a janela - esperar o Python aqui congelava a interface
/// enquanto o YouTube respondia (segundos; um download de vídeo, bem mais).
#[tauri::command]
pub async fn fetch_video_info(
    app: tauri::AppHandle,
    url: String,
    lang: String,
    yt_cookies_browser: Option<String>,
) -> Result<serde_json::Value, String> {
    let (code_dir, python_exe) = resolve_sidecar(&app, &lang)?;
    let script = code_dir.join("read_video_info.py");

    let mut cmd = Command::new(&python_exe);
    cmd.arg(&script).arg(&url);
    if let Some(b) = yt_cookies_browser.as_deref().map(str::trim).filter(|b| !b.is_empty()) {
        cmd.env(YT_COOKIES_ENV, b);
    }
    #[cfg(windows)]
    cmd.creation_flags(CREATE_NO_WINDOW);

    let output = cmd.output().await.map_err(|e| e.to_string())?;
    let stdout = String::from_utf8_lossy(&output.stdout);
    Ok(serde_json::from_str(stdout.trim()).unwrap_or_else(|_| serde_json::json!({})))
}

/// Legenda do vídeo do YouTube como .lrc (só a legenda, sem baixar o vídeo).
/// Mesmo contrato do `fetch_video_info`: JSON vazio ou `{error}` na falha.
#[tauri::command]
pub async fn fetch_youtube_subs(
    app: tauri::AppHandle,
    url: String,
    language: String,
    lang: String,
    yt_cookies_browser: Option<String>,
) -> Result<serde_json::Value, String> {
    let (code_dir, python_exe) = resolve_sidecar(&app, &lang)?;
    let mut cmd = Command::new(&python_exe);
    cmd.arg(code_dir.join("fetch_youtube_subs.py")).arg(&url).arg(&language);
    if let Some(b) = yt_cookies_browser.as_deref().map(str::trim).filter(|b| !b.is_empty()) {
        cmd.env(YT_COOKIES_ENV, b);
    }
    #[cfg(windows)]
    cmd.creation_flags(CREATE_NO_WINDOW);

    let output = cmd.output().await.map_err(|e| e.to_string())?;
    let stdout = String::from_utf8_lossy(&output.stdout);
    Ok(serde_json::from_str(stdout.trim()).unwrap_or_else(|_| serde_json::json!({})))
}

/// Mantém o yt-dlp em dia. Chamado ao abrir o app, em segundo plano.
///
/// O yt-dlp envelhece rápido - o YouTube muda e o download quebra até sair
/// versão nova, e a instalada não se atualiza sozinha. O script preserva o
/// CANAL instalado (estável ou teste): quem está no de teste está lá porque o
/// estável estava quebrado, e "atualizar para o último estável" seria um
/// downgrade que devolve o erro já resolvido.
#[tauri::command]
pub async fn update_ytdlp(app: tauri::AppHandle, lang: String) -> Result<serde_json::Value, String> {
    let (code_dir, python_exe) = resolve_sidecar(&app, &lang)?;
    let script = code_dir.join("update_ytdlp.py");

    let mut cmd = Command::new(&python_exe);
    cmd.arg(&script);
    #[cfg(windows)]
    cmd.creation_flags(CREATE_NO_WINDOW);

    match cmd.output().await {
        Ok(out) => {
            let stdout = String::from_utf8_lossy(&out.stdout);
            Ok(serde_json::from_str(stdout.trim())
                .unwrap_or_else(|_| serde_json::json!({"ok": false, "changed": false})))
        }
        Err(e) => Err(e.to_string()),
    }
}


/// What "Update AI tools" would change, without installing anything.
#[tauri::command]
pub async fn check_ai_updates(app: tauri::AppHandle, lang: String) -> Result<serde_json::Value, String> {
    let (code_dir, python_exe) = resolve_sidecar(&app, &lang)?;
    let mut cmd = Command::new(&python_exe);
    cmd.args(["-m", "pipeline.check_updates"]).current_dir(&code_dir).env("PYTHONUTF8", "1");
    #[cfg(windows)]
    cmd.creation_flags(CREATE_NO_WINDOW);
    let out = cmd.output().await.map_err(|e| e.to_string())?;
    Ok(serde_json::from_str(String::from_utf8_lossy(&out.stdout).trim())
        .unwrap_or_else(|_| serde_json::json!({ "error": true })))
}

/// Busca letra sincronizada (.lrc) na NetEase Cloud Music como fallback quando o LRCLIB
/// não encontrar a faixa. Usa script leve `fetch_netease_lyrics.py` (só urllib).
#[tauri::command]
pub async fn fetch_netease_lyrics(
    app: tauri::AppHandle,
    artist: String,
    title: String,
    lang: String,
) -> Result<serde_json::Value, String> {
    let (code_dir, python_exe) = resolve_sidecar(&app, &lang)?;
    let script = code_dir.join("fetch_netease_lyrics.py");

    let mut cmd = Command::new(&python_exe);
    cmd.arg(&script).arg(&artist).arg(&title);
    #[cfg(windows)]
    cmd.creation_flags(CREATE_NO_WINDOW);

    match cmd.output().await {
        Ok(out) => {
            let stdout = String::from_utf8_lossy(&out.stdout);
            Ok(serde_json::from_str(stdout.trim())
                .unwrap_or_else(|_| serde_json::json!({"ok": false})))
        }
        Err(e) => Err(e.to_string()),
    }
}
/// Lê as tags básicas (título/artista/álbum/ano/gênero) de um arquivo de
/// áudio local, para o app pré-preencher o formulário ao selecionar o arquivo.
/// Lê nativamente em Rust via lofty (uskmaker-core) em thread separada com tokio,
/// instantâneo (~2 ms) e sem exigir o Python ou sidecar configurado.
#[tauri::command]
pub async fn read_audio_tags(
    _app: tauri::AppHandle,
    path: String,
    _lang: String,
) -> Result<serde_json::Value, String> {
    let p = path.clone();
    let tags = tokio::task::spawn_blocking(move || {
        uskmaker_core::read_audio_tags(&p)
    })
    .await
    .map_err(|e| e.to_string())?;

    Ok(serde_json::to_value(tags).unwrap_or_else(|_| serde_json::json!({})))
}

/// Baixa os assets faltantes (capa/fundo/vídeo) de um pacote já existente.
/// Roda o script leve `fetch_assets.py` (só rede, sem GPU/sidecar). `want` é
/// "cover,bg,video" (subconjunto). Devolve o JSON do script
/// ({cover,bg,video,errors}); a UI mostra o que veio e o que falhou. O vídeo vem
/// do link da gravação ou de `video_url`; sem link, vem a lista `videos` para o
/// usuário escolher.
/// `async` + tokio: um comando Tauri sem `async` roda na THREAD PRINCIPAL, a
/// mesma que desenha a janela - esperar o Python aqui congelava a interface
/// enquanto o YouTube respondia (segundos; um download de vídeo, bem mais).
#[tauri::command]
pub async fn fetch_package_assets(
    app: tauri::AppHandle,
    dir: String,
    title: String,
    artist: String,
    want: String,
    video_url: Option<String>,
    lang: String,
    yt_cookies_browser: Option<String>,
) -> Result<serde_json::Value, String> {
    let (code_dir, python_exe) = resolve_sidecar(&app, &lang)?;
    let script = code_dir.join("fetch_assets.py");

    let mut cmd = Command::new(&python_exe);
    cmd.arg(&script)
        .arg("--out-dir").arg(&dir)
        .arg("--title").arg(&title)
        .arg("--artist").arg(&artist)
        .arg("--want").arg(&want);
    if let Some(url) = &video_url {
        cmd.arg(format!("--video-url={url}"));
    }
    cmd.env("USKMAKER_LANG", &lang);
    if let Some(b) = yt_cookies_browser.as_deref().map(str::trim).filter(|b| !b.is_empty()) {
        cmd.env(YT_COOKIES_ENV, b);
    }
    #[cfg(windows)]
    cmd.creation_flags(CREATE_NO_WINDOW);

    let output = cmd.output().await.map_err(|e| tr_err(&lang, "fetch_assets", &e))?;
    let stdout = String::from_utf8_lossy(&output.stdout);
    serde_json::from_str(stdout.trim()).map_err(|_| {
        // Sem JSON válido: o script morreu antes de imprimir (ex.: venv/import).
        // Devolve o stderr pra o usuário ter o que reportar.
        let err = String::from_utf8_lossy(&output.stderr);
        tr(&lang, "fetch_assets_failed").replace("{err}", err.trim())
    })
}

/// Runs pipeline/song_audio.py, which prints one JSON line. Its own errors
/// come back as {"error": "..."}, already in the interface language.
async fn song_audio(
    app: &tauri::AppHandle,
    lang: &str,
    yt_cookies_browser: Option<&str>,
    args: &[&str],
) -> Result<serde_json::Value, String> {
    let (code_dir, python_exe) = resolve_sidecar(app, lang)?;
    let mut cmd = Command::new(&python_exe);
    cmd.args(["-m", "pipeline.song_audio"]).args(args).current_dir(&code_dir).kill_on_drop(true);
    if let Some(b) = yt_cookies_browser.map(str::trim).filter(|b| !b.is_empty()) {
        cmd.env(YT_COOKIES_ENV, b);
    }
    cmd.env("USKMAKER_LANG", lang).env("PYTHONUTF8", "1");
    #[cfg(windows)]
    cmd.creation_flags(CREATE_NO_WINDOW);
    let output = cmd.output().await.map_err(|e| tr_err(lang, "song_audio", &e))?;
    let stdout = String::from_utf8_lossy(&output.stdout);
    let value: Option<serde_json::Value> =
        stdout.lines().rev().find_map(|l| serde_json::from_str(l.trim()).ok());
    match value {
        Some(v) => match v.get("error").and_then(|e| e.as_str()) {
            Some(err) => Err(err.to_string()),
            None => Ok(v),
        },
        None => {
            let err = String::from_utf8_lossy(&output.stderr);
            let last = err.trim().lines().last().unwrap_or("").to_string();
            Err(tr(lang, "song_audio").replace("{err}", &last))
        }
    }
}

/// Sound files of a finished song: name, length, kind; the [ORG] copy first.
#[tauri::command]
pub async fn list_song_audio(app: tauri::AppHandle, dir: String, lang: String) -> Result<serde_json::Value, String> {
    song_audio(&app, &lang, None, &["list", "--dir", &dir]).await
}

/// Rebuilds only the sound of a finished song (instrumental, with backing
/// vocals or original); notes and lyrics stay as they are.
#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub async fn rebuild_song_audio(
    app: tauri::AppHandle,
    dir: String,
    source: String,
    mode: String,
    format: String,
    stems: bool,
    allow_length: bool,
    yt_cookies_browser: Option<String>,
    lang: String,
) -> Result<serde_json::Value, String> {
    // "--source=..." keeps a value that starts with "-" from becoming an option
    let source = format!("--source={source}");
    let mut args = vec!["rebuild", "--dir", &dir, &source, "--mode", &mode, "--format", &format];
    if stems {
        args.push("--stems");
    }
    if allow_length {
        args.push("--allow-length");
    }
    song_audio(&app, &lang, yt_cookies_browser.as_deref(), &args).await
}

/// Runs `pick_cover.py` (network only, no AI) and returns its JSON.
async fn run_pick_cover(
    app: &tauri::AppHandle,
    args: &[&str],
    lang: &str,
    yt_cookies_browser: Option<String>,
) -> Result<serde_json::Value, String> {
    let (code_dir, python_exe) = resolve_sidecar(app, lang)?;
    let mut cmd = Command::new(&python_exe);
    cmd.arg(code_dir.join("pick_cover.py")).args(args);
    if let Some(b) = yt_cookies_browser.as_deref().map(str::trim).filter(|b| !b.is_empty()) {
        cmd.env(YT_COOKIES_ENV, b);
    }
    #[cfg(windows)]
    cmd.creation_flags(CREATE_NO_WINDOW);

    let output = cmd.output().await.map_err(|e| tr_err(lang, "fetch_assets", &e))?;
    serde_json::from_str(String::from_utf8_lossy(&output.stdout).trim()).map_err(|_| {
        let err = String::from_utf8_lossy(&output.stderr);
        tr(lang, "fetch_assets_failed").replace("{err}", err.trim())
    })
}

/// Cover candidates (YouTube, iTunes, Deezer) for the picker.
#[tauri::command]
pub async fn search_covers(
    app: tauri::AppHandle,
    dir: String,
    query: String,
    lang: String,
    yt_cookies_browser: Option<String>,
) -> Result<serde_json::Value, String> {
    let query = format!("--query={query}");
    run_pick_cover(&app, &["search", "--out-dir", &dir, &query], &lang, yt_cookies_browser).await
}

/// Makes the chosen image (link or file) the cover and background of a package.
/// `again`: "cover"/"background" already chosen in this window; any other file
/// that is replaced stays in the folder under a dated name.
#[tauri::command]
pub async fn apply_cover(
    app: tauri::AppHandle,
    dir: String,
    image: String,
    again: Vec<String>,
    lang: String,
) -> Result<serde_json::Value, String> {
    let image = format!("--image={image}");
    let again = format!("--again={}", again.join(","));
    run_pick_cover(&app, &["apply", "--out-dir", &dir, &image, &again], &lang, None).await
}

/// Makes a still of the package's video its cover (cut to a square: x, y, size)
/// or its background (`kind`).
#[tauri::command]
pub async fn cover_from_video(
    app: tauri::AppHandle,
    dir: String,
    kind: String,
    time: f64,
    crop: Option<[u32; 3]>,
    again: Vec<String>,
    lang: String,
) -> Result<serde_json::Value, String> {
    let time = format!("--time={time}");
    let crop = crop.map(|[x, y, size]| format!("--crop={x},{y},{size}"));
    let again = format!("--again={}", again.join(","));
    let mut args = vec!["frame", "--out-dir", &dir, "--kind", &kind, &time, &again];
    args.extend(crop.as_deref());
    run_pick_cover(&app, &args, &lang, None).await
}

/// Opens Google Images in the browser. The address is built here, so the
/// window can only open this search and nothing else.
#[tauri::command]
pub fn open_image_search(query: String, lang: String) -> Result<(), String> {
    open_google(&query, "&udm=2", &lang)
}

/// Opens a Google search limited to one lyrics site; the user copies the lyrics.
#[tauri::command]
pub fn open_lyrics_search(query: String, site: String, lang: String) -> Result<(), String> {
    open_google(&format!("site:{site} {query}"), "", &lang)
}

/// Opens one YouTube video in the browser.
#[tauri::command]
pub fn open_youtube_video(id: String, lang: String) -> Result<(), String> {
    if id.len() != 11 || !id.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_') {
        return Err(tr(&lang, "open_folder").replace("{err}", &id));
    }
    crate::platform::open_url_command(&format!("https://www.youtube.com/watch?v={id}"))
        .spawn()
        .map(|_| ())
        .map_err(|e| tr_err(&lang, "open_folder", &e))
}

fn open_google(query: &str, extra: &str, lang: &str) -> Result<(), String> {
    let encoded: String = query
        .bytes()
        .map(|b| if b.is_ascii_alphanumeric() { (b as char).to_string() } else { format!("%{b:02X}") })
        .collect();
    crate::platform::open_url_command(&format!("https://www.google.com/search?q={encoded}{extra}"))
        .spawn()
        .map_err(|e| tr_err(lang, "open_folder", &e))?;
    Ok(())
}
