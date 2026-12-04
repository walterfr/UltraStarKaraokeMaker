// USKMaker - src-tauri/src/main.rs
// Fase 2: integração Tauri + sidecar Python.
//
// Fluxo:
//   1. Frontend chama `run_pipeline` com os dados do formulário.
//   2. Rust grava a letra num arquivo temporário e invoca o venv Python
//      (python-sidecar/main.py) como subprocesso.
//   3. Quando o Python termina (e já exportou song_data.json - ver Fase 1),
//      o Rust lê esse JSON com uskmaker_core::Song e É QUEM ESCREVE o .txt
//      final - o Python deixa de ser o dono do formato de saída a partir
//      daqui, cumprindo o objetivo original de arquitetura do projeto.
//
// BUG CRÍTICO CORRIGIDO (06/07/2026) - captura de saída do processo Python:
// A primeira versão usava `Stdio::piped()` (pipe assíncrono/"overlapped"
// do Tokio) para capturar stdout/stderr do Python em tempo real. Isso
// causava `OSError: [Errno 22] Invalid argument` do lado Python ao tentar
// escrever no pipe - causa raiz: o Tokio cria esse pipe em modo
// "overlapped" (I/O assíncrono do Windows) para poder ler de forma
// assíncrona, mas o processo Python escreve nele de forma SÍNCRONA/
// bloqueante. Essa mistura (escrita síncrona num handle criado para I/O
// assíncrono) é um cenário conhecido de gerar exatamente esse erro no
// Windows. Isso não tinha solução razoável do lado Python (tentamos
// capturar a saída dos subprocessos internos, imprimir linha por linha,
// forçar line-buffering - nada disso resolveu, porque a causa era
// estrutural do lado Rust).
//
// CORREÇÃO: em vez de conectar o Python direto a um pipe assíncrono, a
// saída dele é redirecionada para um ARQUIVO em disco (escrita síncrona
// normal, sem conflito nenhum de modo de I/O). O Rust "acompanha" esse
// arquivo periodicamente (como um `tail -f`), retransmitindo cada linha
// nova para o frontend via evento `pipeline-log`. Mais simples e muito
// mais robusto no Windows.
//
// DISTRIBUIÇÃO (07/07/2026): o caminho do python-sidecar agora é resolvido
// em CASCATA, suportando dev e produção com o mesmo binário:
//   1. DEV: CARGO_MANIFEST_DIR/../python-sidecar com venv local (o fluxo
//      de desenvolvimento continua idêntico ao que sempre foi).
//   2. PRODUÇÃO (app instalado): o CÓDIGO do sidecar é empacotado como
//      resource do Tauri (só os .py, poucos KB) e o VENV é criado pelo
//      usuário via scripts/setup-sidecar.ps1 em %LOCALAPPDATA%\USKMaker\venv
//      (fora do Program Files, que é somente-leitura). Decisão consciente:
//      NÃO usamos PyInstaller - empacotar torch CUDA geraria um binário de
//      vários GB (não cabe em release do GitHub, limite 2 GB/arquivo) e o
//      PyInstaller é frágil com whisperx/demucs. O venv real, criado na
//      máquina do usuário com o build de torch certo pro hardware dele
//      (CUDA ou CPU), é mais robusto e mais leve de distribuir.
// Detalhe do Tauri (v1 e v2): resources declarados com "../" são instalados sob
// uma pasta "_up_" dentro do resource_dir - a resolução checa esse caminho.

#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod midi;

use serde::{Deserialize, Serialize};
use std::fs::File;
use std::io::{Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use tauri::{Emitter, Manager, Window};
use tokio::io::AsyncWriteExt;
use tokio::process::{ChildStdin, Command};
use tokio::sync::watch;
use tokio::time::{sleep, Duration};
use uskmaker_core::Song;

mod platform;

#[cfg(windows)]
use platform::CREATE_NO_WINDOW;

/// Sidecar Python PERSISTENTE: fica vivo entre músicas para manter os modelos
/// de IA quentes (ver server.py + caches em pipeline/align.py). O Rust manda
/// cada job pela stdin e espera o arquivo de status aparecer na pasta de saída.
struct ServerHandle {
    child: tokio::process::Child,
    stdin: ChildStdin,
}

/// Estado compartilhado da geração em andamento. `server` guarda o sidecar
/// persistente (reusado entre jobs da fila); `child_pid` é o PID dele, usado
/// pelo botão Cancelar (que mata a árvore e força um respawn frio no próximo
/// job); `cancel_requested` distingue cancelamento de erro real.
#[derive(Default)]
struct PipelineState {
    server: tokio::sync::Mutex<Option<ServerHandle>>,
    child_pid: Mutex<Option<u32>>,
    cancel_requested: AtomicBool,
}

/// Mensagem-sentinela que o frontend usa para distinguir "cancelado pelo
/// usuário" (informativo, azul) de erro real (vermelho).
const CANCELLED_MSG: &str = "__CANCELADO__";

/// Traduz as mensagens de erro que chegam à interface. O Rust não passa pelo
/// i18n do frontend (i18n.tsx), então os templates PT/EN moram aqui. Os
/// placeholders `{path}`/`{err}`/`{venv}`/`{log}`/`{script}` são preenchidos com
/// `.replace()` no ponto de uso. `lang` vem do frontend ("pt" ou "en").
fn tr(lang: &str, key: &str) -> &'static str {
    let en = lang == "en";
    match key {
        "res_dir" => if en { "Could not locate the app's resources folder." } else { "Não foi possível localizar a pasta de resources do app." },
        "code_missing" => if en { "Sidecar code not found in the app resources (reinstall USKMaker)." } else { "Código do sidecar não encontrado nos resources do app (reinstale o USKMaker)." },
        "localappdata" => if en { "Couldn't locate the user data folder (LOCALAPPDATA on Windows, HOME on Linux is not set)." } else { "Não foi possível localizar a pasta de dados do usuário (LOCALAPPDATA no Windows, HOME no Linux não está definida)." },
        "env_not_setup" => if en { "The AI environment isn't set up yet.\n\nRun the '{script}' script (in the USKMaker install folder) once to install the dependencies. Expected at: {venv}" } else { "O ambiente de IA ainda não foi configurado.\n\nExecute o script '{script}' (na pasta de instalação do USKMaker) uma única vez para instalar as dependências. Esperado em: {venv}" },
        "server_start" => if en { "Error starting the persistent sidecar: {err}" } else { "Erro ao iniciar o sidecar persistente: {err}" },
        "server_stdin" => if en { "Couldn't get the sidecar's stdin." } else { "Não consegui obter a stdin do sidecar." },
        "server_send" => if en { "Error sending the job to the sidecar: {err}" } else { "Erro ao enviar job ao sidecar: {err}" },
        "backup_failed" => if en { "The song already has a finished package, and the backup copy of '{path}' could not be made: {err}\nNothing was overwritten. Close the file if another program has it open, then try again." } else { "A música já tem um pacote pronto, e não foi possível fazer a cópia de segurança de '{path}': {err}\nNada foi sobrescrito. Feche o arquivo se outro programa estiver com ele aberto e tente de novo." },
        "outdir_create" => if en { "Error creating output folder '{path}': {err}" } else { "Erro ao criar pasta de saída '{path}': {err}" },
        "write_lyrics" => if en { "Error writing the lyrics file: {err}" } else { "Erro ao gravar arquivo de letra: {err}" },
        "write_synced" => if en { "Error writing the synced lyrics: {err}" } else { "Erro ao gravar letra sincronizada: {err}" },
        "need_source" => if en { "Provide a YouTube link or a local audio file." } else { "Forneça um link do YouTube ou um arquivo de áudio local." },
        "job_serialize" => if en { "Error serializing the job: {err}" } else { "Erro ao serializar o job: {err}" },
        "server_died" => if en { "The sidecar exited unexpectedly before finishing. See the log at '{log}'." } else { "O sidecar encerrou inesperadamente antes de concluir. Veja o log em '{log}'." },
        "pipeline_fail" => if en { "Failed to generate the package: {err}\n(full log at '{log}' and in 'pipeline_debug.log')." } else { "Falha ao gerar o pacote: {err}\n(log completo em '{log}' e em 'pipeline_debug.log')." },
        "read_json" => if en { "Error reading intermediate JSON '{path}': {err}" } else { "Erro ao ler JSON intermediário '{path}': {err}" },
        "write_txt_final" => if en { "Error writing the final .txt: {err}" } else { "Erro ao escrever .txt final: {err}" },
        "cancel_fail" => if en { "Error cancelling the process: {err}" } else { "Erro ao cancelar o processo: {err}" },
        "no_song_json" => if en { "Couldn't find 'song_data.json' in '{path}'. Select the folder of a package generated by USKMaker (the same one chosen as the output)." } else { "Não encontrei 'song_data.json' em '{path}'. Selecione a pasta de um pacote gerado pelo USKMaker (a mesma escolhida como saída na geração)." },
        "read_file" => if en { "Error reading '{path}': {err}" } else { "Erro ao ler '{path}': {err}" },
        "json_serialize" => if en { "Error serializing song_data.json: {err}" } else { "Erro ao serializar o song_data.json: {err}" },
        "overlap_warning" => if en { "Overlap between note {a} (ends at beat {aend}) and note {b} (starts at beat {bstart})" } else { "Sobreposição entre nota {a} (fim={aend}) e nota {b} (início={bstart})" },
        "write_file" => if en { "Error writing '{path}': {err}" } else { "Erro ao gravar '{path}': {err}" },
        "write_txt_path" => if en { "Error writing '{path}': {err}" } else { "Erro ao escrever '{path}': {err}" },
        "open_folder" => if en { "Error opening the folder: {err}" } else { "Erro ao abrir a pasta: {err}" },
        "setup_spawn" => if en { "Error starting the setup: {err}" } else { "Erro ao iniciar o setup: {err}" },
        "setup_failed" => if en { "Setup failed. See the log at '{log}'." } else { "O setup falhou. Veja o log em '{log}'." },
        "read_tags" => if en { "Error reading the file's tags: {err}" } else { "Erro ao ler as tags do arquivo: {err}" },
        "fetch_assets" => if en { "Error downloading assets: {err}" } else { "Erro ao baixar os complementos: {err}" },
        "fetch_assets_failed" => if en { "Asset download failed (is the AI environment set up?): {err}" } else { "O download dos complementos falhou (o ambiente de IA foi configurado?): {err}" },
        "deps_missing" => if en { "The AI environment is incomplete: the libraries {mods} are missing (the setup didn't finish). Run 'Set up AI environment' again." } else { "O ambiente de IA está incompleto: faltam as bibliotecas {mods} (o setup não terminou). Rode 'Configurar ambiente de IA' de novo." },
        _ => "",
    }
}

/// Açúcar: `tr` já com a substituição de `{err}` (caso mais comum).
fn tr_err(lang: &str, key: &str, e: &impl std::fmt::Display) -> String {
    tr(lang, key).replace("{err}", &e.to_string())
}

/// Remove caracteres inválidos em nomes de pasta/arquivo do Windows
/// (< > : " / \ | ? *), além de espaços e pontos nas bordas (pastas
/// terminadas em ponto/espaço são problemáticas no Explorer).
/// Nome utilizável como arquivo/pasta no Windows.
///
/// TEM QUE DAR EXATAMENTE O MESMO RESULTADO que `sanitize_filename` em
/// python-sidecar/pipeline/filenames.py: o Rust cria a pasta e procura o .txt
/// pelo nome; o Python cria os arquivos dentro. Se divergirem, o app gera o
/// pacote e não acha o próprio arquivo. Os dois lados têm teste.
///
/// A tabela vem do usdb_syncer (a ferramenta que nomeia os milhares de charts
/// do USDB): '?' ':' '"' somem, '<' '>' viram parênteses, separadores e
/// curinga viram hífen. Assim "AC/DC" vira "AC-DC" (a convenção da
/// comunidade), não "AC_DC".
///
/// E o acento sai antes (fold_to_ascii): o UltraStar Deluxe 2026.8.1
/// (Flatpak) ignora calado pasta ou arquivo com letra fora do ASCII.
fn sanitize_path_component(s: &str) -> String {
    let cleaned: String = fold_to_ascii(s)
        .chars()
        .filter(|c| !matches!(c, '?' | ':' | '"'))
        .map(|c| match c {
            '<' => '(',
            '>' => ')',
            '/' | '\\' | '|' | '*' => '-',
            c if (c as u32) < 0x20 => '_',
            c => c,
        })
        .collect();
    // o Windows não aceita espaço nem ponto no fim
    let cleaned = cleaned.trim().trim_end_matches([' ', '.']).trim().to_string();
    if cleaned.is_empty() {
        "musica".to_string()
    } else {
        cleaned
    }
}

/// Letra acentuada -> letra simples ("Från" -> "Fran", "Açaí" -> "Acai"):
/// NFKD, depois sai toda marca combinante (classe combinante canônica != 0,
/// o mesmo teste do `unicodedata.combining` do Python), com regras explícitas
/// para o que o NFKD não decompõe. Mesma tabela do fold_to_ascii em
/// python-sidecar/pipeline/filenames.py.
fn fold_to_ascii(s: &str) -> String {
    use unicode_normalization::char::canonical_combining_class;
    use unicode_normalization::UnicodeNormalization;

    let mut folded = String::with_capacity(s.len());
    for c in s.chars() {
        match c {
            'ø' => folded.push('o'),
            'Ø' => folded.push('O'),
            'æ' => folded.push_str("ae"),
            'Æ' => folded.push_str("AE"),
            'ß' => folded.push_str("ss"),
            'ẞ' => folded.push_str("SS"),
            '’' | '‘' => folded.push('\''),
            c => folded.push(c),
        }
    }
    folded.nfkd().filter(|c| canonical_combining_class(*c) == 0).collect()
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct PipelineInput {
    youtube_url: Option<String>,
    file_path: Option<String>,
    lyrics_text: String,
    /// Letra sincronizada .lrc (LRCLIB), opcional. Quando presente, o sidecar
    /// usa os tempos de início de linha como âncoras no alinhamento.
    #[serde(default)]
    synced_lyrics: Option<String>,
    title: String,
    artist: String,
    language: String,
    bpm: Option<f64>,
    out_dir: String,
    #[serde(default)]
    with_video: bool,
    /// Fonte local: baixar um videoclipe do YouTube só para o fundo
    /// (#VIDEO) - o áudio do pacote continua sendo o arquivo local.
    #[serde(default)]
    bg_video: bool,
    /// URL específica do videoclipe de fundo; vazia = busca automática
    /// por artista + título no YouTube.
    #[serde(default)]
    bg_video_url: Option<String>,
    #[serde(default)]
    clean_work: bool,
    /// Incluir as faixas separadas voz/instrumental no pacote
    /// (#VOCALS/#INSTRUMENTAL). Opt-in: o pacote quase triplica de tamanho.
    #[serde(default)]
    with_stems: bool,
    /// Modo dueto: o sidecar lê as tags P1:/P2:/P1&P2: da letra e escreve o
    /// formato de dueto (#P1/#P2, blocos P1/P2, sufixo [DUET]). Opt-in.
    #[serde(default)]
    duet: bool,
    /// Backtrack: o áudio do pacote é o INSTRUMENTAL separado (sem voz-guia),
    /// para karaokê puro. O instrumental já vem do Demucs. Opt-in.
    #[serde(default)]
    backtrack: bool,
    /// Tom fixo: transpõe o pacote N semitons (áudio via rubberband + pitches
    /// das notas, juntos). 0 = tom original. Opt-in, por-música.
    #[serde(default)]
    transpose: i64,
    /// Export YARG: além do pacote UltraStar, monta uma subpasta no layout do
    /// YARG (notes.txt + song.ini + stems song.ogg/vocals.ogg). Opt-in.
    #[serde(default)]
    yarg_export: bool,
    /// Manter as vozes de apoio/harmonias no áudio do pacote: um segundo
    /// modelo separa voz principal de apoio, e só o apoio volta pro
    /// instrumental. Opt-in (custa uma separação a mais) e só faz sentido
    /// junto do backtrack, que é quem escolhe o instrumental como áudio.
    #[serde(default)]
    keep_harmonies: bool,
    /// Vídeo de karaokê: além do pacote UltraStar, renderiza um .mp4 com a
    /// letra sincronizada gravada por cima do fundo, para tocar em TV/telefone
    /// sem o jogo. Opt-in (é o passo mais lento depois da IA).
    #[serde(default)]
    mp4_export: bool,
    /// Exportar MIDI com letra (.mid) para DAWs e players de karaokê. Opt-in.
    #[serde(default)]
    midi_export: bool,
    /// Transcrever automaticamente pelo áudio com Whisper quando a letra estiver vazia.
    #[serde(default)]
    transcribe: bool,
    /// Modelo de reconhecimento usado no alinhamento: "auto" (escolhe pela
    /// VRAM), "medium" (rápido) ou "large-v3" (mais preciso em música densa).
    #[serde(default = "default_whisper_model")]
    whisper_model: String,
    /// Romanizar: reescreve o texto das notas em romaji (para letras japonesas).
    /// Opt-in; o alinhamento roda sobre o japonês original. Opt-in.
    #[serde(default)]
    romanize: bool,
    /// Formato de saída de TODOS os áudios do pacote (principal + stems +
    /// export YARG). "ogg" (padrão/histórico) ou "mp3". Default do Rust fica
    /// em "ogg" só como rede de segurança pra JSON antigo sem o campo - o
    /// padrão de produto mora no estado inicial do React.
    #[serde(default = "default_audio_format")]
    audio_format: String,
    /// Teto de altura (px) do vídeo baixado com with_video. 0 = sem limite
    /// (default do Rust deliberadamente 0, não 1080: preserva o comportamento
    /// ANTIGO pra qualquer job sem o campo - o padrão de produto de 1080 mora
    /// no estado inicial do React, não aqui).
    #[serde(default)]
    max_video_resolution: i64,
    /// Navegador de onde o yt-dlp lê os cookies do YouTube ("firefox",
    /// "chrome"...), para vídeos em que o YouTube exige sessão logada
    /// ("confirm you're not a bot"). Vazio = desligado (o default de sempre).
    #[serde(default)]
    yt_cookies_browser: String,
    /// Travar limites de linha estritos pelo .lrc (anti-colapso Rock/Metal).
    #[serde(default)]
    strict_lrc: bool,
    /// Modo verificação: Whisper também quando o CTC é mantido, só para a
    /// marca de linhas suspeitas da revisão (não muda tempos). Default off.
    #[serde(default)]
    verify_alignment: bool,
    /// A entrada já é voz isolada (a cappella/stem): pula a separação (I4).
    /// Nicho, opt-in por música; o sidecar ignora backtrack/harmonias/stems.
    #[serde(default)]
    skip_separation: bool,
}

/// Env que o sidecar lê para os cookies do YouTube (pipeline/proc_utils.py,
/// yt_cookies_browser). Vazio/ausente = desligado.
const YT_COOKIES_ENV: &str = "USKMAKER_YT_COOKIES_BROWSER";

fn default_whisper_model() -> String {
    "auto".to_string()
}

fn default_audio_format() -> String {
    "ogg".to_string()
}

#[derive(Debug, Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct PipelineResult {
    txt_path: String,
    audio_path: String,
    out_dir: String,
    // Fase 3: metadados incluídos no pacote, para a UI exibir um resumo
    // ("capa incluída", ano, gênero) ao final. Todos opcionais - vêm do
    // song_data.json, que por sua vez veio da cascata de metadados do
    // Python (tags embutidas -> MusicBrainz/CAA).
    cover_path: Option<String>,
    year: Option<i64>,
    genre: Option<String>,
    // UX (07/2026): estatísticas de confiança do alinhamento para o
    // resultado rico - quantas notas foram MEDIDAS no áudio vs ESTIMADAS
    // (interpoladas). Vêm do campo `source` de cada nota do song_data.json.
    notes_total: usize,
    notes_estimated: usize,
    /// Notas ancoradas por âncora exata/fuzzy do Whisper. A UI deriva o
    /// "word-recall" (anchored/total): baixo = Whisper reconheceu pouco da
    /// letra, âncoras podem estar erradas (alinhamento confiante mas errado).
    notes_whisper_anchored: usize,
    /// Notas alinhadas pelo CTC global (ctc_align.py: "ctc" + "ctc_low"). Com
    /// elas não existe âncora do Whisper, e o aviso de word-recall acima não
    /// se aplica - a confiança vem de `notes_ctc_low`.
    notes_ctc: usize,
    /// Notas do CTC numa linha de confiança baixa ("ctc_low").
    notes_ctc_low: usize,
    /// Índice das linhas a revisar (B3): início e texto de cada linha com
    /// nota suspeita, mesmo critério da tela de revisão. `lines_total` = linhas.
    suspect_lines: Vec<SuspectLine>,
    lines_total: usize,
}

#[derive(Debug, Serialize, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
struct SuspectLine {
    start_s: f64,
    text: String,
}

/// Mesmo critério de `isSuspectNote` em src/review/ReviewScreen.tsx: nota
/// estimada, linha CTC de confiança baixa, ou âncora do Whisper com score
/// < 0,15. Freestyle e linha confirmada pelo usuário não contam.
fn is_suspect_note(n: &uskmaker_core::Note) -> bool {
    if n.note_type == "F" {
        return false;
    }
    match n.source.as_deref() {
        None | Some("ctc") | Some("confirmed") => false,
        Some("interpolated") | Some("ctc_low") => true,
        Some(_) => n.score.is_some_and(|s| s < 0.15),
    }
}

/// Linhas (delimitadas por `phrase_breaks_after_index`, como em
/// src/review/suspectLines.ts) com ao menos uma nota suspeita, e o total.
fn suspect_lines(song: &Song) -> (Vec<SuspectLine>, usize) {
    let n = song.notes.len();
    if n == 0 {
        return (Vec::new(), 0);
    }
    let mut ends: Vec<usize> = song
        .phrase_breaks_after_index
        .iter()
        .copied()
        .filter(|&b| b + 1 < n)
        .collect();
    ends.sort_unstable();
    ends.dedup();
    ends.push(n - 1);
    let beat_s = 60.0 / (song.bpm * 4.0);
    let mut out = Vec::new();
    let mut start = 0;
    for &end in &ends {
        let line = &song.notes[start..=end];
        if line.iter().any(is_suspect_note) {
            let text: String = line.iter().map(|x| x.text.as_str()).collect();
            out.push(SuspectLine {
                start_s: song.gap_ms as f64 / 1000.0 + line[0].start_beat as f64 * beat_s,
                text: text.replace('~', "").trim().to_string(),
            });
        }
        start = end + 1;
    }
    (out, ends.len())
}

/// Caminho do ffmpeg EMBUTIDO do USKMaker (`<pasta de dados>/bin/ffmpeg[.exe]`,
/// ver platform::data_dir), obtido pelo setup. `None` = não existe → o
/// pipeline cai para o ffmpeg do PATH (compatível com instalações antigas e o
/// caminho normal no Linux, onde o ffmpeg vem da distro). Passado ao sidecar
/// via env `USKMAKER_FFMPEG`, removendo a exigência de ffmpeg no PATH do sistema.
fn resolve_ffmpeg() -> Option<PathBuf> {
    let p = platform::data_dir()?
        .join("bin")
        .join(platform::exe_name("ffmpeg"));
    p.exists().then_some(p)
}

/// Resolução em cascata do sidecar (ver nota DISTRIBUIÇÃO no topo).
/// Retorna (pasta do código python, caminho do python do venv).
fn resolve_sidecar(app: &tauri::AppHandle, lang: &str) -> Result<(PathBuf, PathBuf), String> {
    // 1) DEV: pasta irmã do repositório, com venv local (fluxo clássico).
    let dev_code = Path::new(env!("CARGO_MANIFEST_DIR")).join("..").join("python-sidecar");
    let dev_python = platform::venv_python(&dev_code.join("venv"));
    if dev_python.exists() {
        return Ok((dev_code, dev_python));
    }

    // 2) PRODUÇÃO: código nos resources do app + venv na pasta de dados.
    let resource_dir = app
        .path()
        .resource_dir()
        .map_err(|_| tr(lang, "res_dir").to_string())?;
    // O Tauri instala resources declarados com "../" sob "_up_".
    let code_candidates = [
        resource_dir.join("_up_").join("python-sidecar"),
        resource_dir.join("python-sidecar"),
    ];
    let code_dir = code_candidates
        .iter()
        .find(|p| p.join("main.py").exists())
        .cloned()
        .ok_or_else(|| tr(lang, "code_missing").to_string())?;

    let venv_python = platform::venv_python(
        &platform::data_dir()
            .ok_or_else(|| tr(lang, "localappdata").to_string())?
            .join("venv"),
    );

    if !venv_python.exists() {
        return Err(tr(lang, "env_not_setup")
            .replace("{script}", platform::setup_script_name())
            .replace("{venv}", &venv_python.display().to_string()));
    }

    Ok((code_dir, venv_python))
}

/// Localiza o script de setup (setup-sidecar.ps1 / .sh), tanto em dev quanto no app
/// instalado (resources do Tauri, sob `_up_/scripts`).
fn resolve_setup_script(app: &tauri::AppHandle, lang: &str) -> Result<PathBuf, String> {
    let dev = Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("..")
        .join("scripts")
        .join(platform::setup_script_name());
    if dev.exists() {
        return Ok(dev);
    }
    let resource_dir = app
        .path()
        .resource_dir()
        .map_err(|_| tr(lang, "res_dir").to_string())?;
    let candidates = [
        resource_dir.join("_up_").join("scripts").join(platform::setup_script_name()),
        resource_dir.join("scripts").join(platform::setup_script_name()),
    ];
    candidates
        .iter()
        .find(|p| p.exists())
        .cloned()
        .ok_or_else(|| tr(lang, "code_missing").to_string())
}

/// Acompanha um arquivo de log que está sendo escrito por outro processo
/// (como um `tail -f`), emitindo cada linha nova via evento `pipeline-log`
/// assim que aparece. Para quando `stop_rx` sinaliza (processo terminou),
/// mas ainda faz uma última leitura antes de sair, para não perder
/// nenhuma linha final que tenha sido escrita entre o último poll e o
/// processo terminar.
async fn tail_file_and_emit(
    window: Window,
    path: PathBuf,
    mut stop_rx: watch::Receiver<bool>,
    event: &'static str,
) {
    let mut last_pos: u64 = 0;
    let mut leftover = String::new();

    loop {
        read_new_lines(&path, &mut last_pos, &mut leftover, &window, event);

        if *stop_rx.borrow() {
            break;
        }

        tokio::select! {
            _ = sleep(Duration::from_millis(200)) => {}
            _ = stop_rx.changed() => {}
        }
    }

    // uma última leitura, para pegar qualquer coisa escrita entre o
    // último poll e o processo terminar
    read_new_lines(&path, &mut last_pos, &mut leftover, &window, event);
    if !leftover.trim().is_empty() {
        let _ = window.emit(event, leftover.trim_end().to_string());
    }
}

fn read_new_lines(
    path: &Path,
    last_pos: &mut u64,
    leftover: &mut String,
    window: &Window,
    event: &'static str,
) {
    let Ok(mut file) = File::open(path) else {
        return; // arquivo pode não existir ainda no primeiro poll - tudo bem
    };
    if file.seek(SeekFrom::Start(*last_pos)).is_err() {
        return;
    }
    // BUG CORRIGIDO (10/07/2026): a versão anterior usava read_to_string,
    // que FALHA se houver qualquer byte não-UTF-8 - e sem avançar last_pos,
    // falhava para sempre: a UI ficava sem NENHUMA linha de log. Era o que
    // acontecia quando o Python escrevia em cp1252 (ex.: o "—" das réguas
    // do rich vira 0x97). Agora lemos BYTES e convertemos com perdas
    // (from_utf8_lossy): um caractere estranho vira "�", mas o log flui.
    // O run_pipeline também passou a exportar PYTHONUTF8=1, então o caso
    // nem deve mais ocorrer - isto aqui é a rede de segurança.
    let mut bytes = Vec::new();
    if file.read_to_end(&mut bytes).is_err() || bytes.is_empty() {
        return;
    }
    let buf = String::from_utf8_lossy(&bytes).into_owned();
    *last_pos += bytes.len() as u64;
    leftover.push_str(&buf);

    while let Some(idx) = leftover.find('\n') {
        let line: String = leftover.drain(..=idx).collect();
        let line = line.trim_end_matches(['\r', '\n']);
        let _ = window.emit(event, line.to_string());
    }
}

/// Garante que o sidecar persistente está vivo (spawna se necessário) e envia
/// um job (uma linha JSON) pela stdin dele. Mantém o handle em `state.server`
/// para reuso entre músicas da fila - é isso que preserva os modelos quentes.
async fn ensure_server_and_send(
    app: &tauri::AppHandle,
    state: &tauri::State<'_, PipelineState>,
    lang: &str,
    job_line: &str,
) -> Result<(), String> {
    let mut guard = state.server.lock().await;

    // (re)spawn se não há servidor ou se o anterior já morreu (cancelamento,
    // crash) - o primeiro job após um respawn paga de novo o load dos modelos.
    let alive = match guard.as_mut() {
        Some(h) => matches!(h.child.try_wait(), Ok(None)),
        None => false,
    };
    if !alive {
        let (code_dir, python_exe) = resolve_sidecar(app, lang)?;
        // stdout/stderr do servidor vão para um log de SESSÃO (só diagnóstico);
        // a saída de cada job é capturada pelo próprio Python no log do job.
        //
        // Fica na pasta de dados (%LOCALAPPDATA%\USKMaker), NÃO em code_dir: no instalador
        // perMachine, code_dir é a pasta de recursos dentro de Program Files,
        // só-leitura pra usuário comum. Achado num caso real (31/07/2026):
        // GPU antiga (GTX 750 Ti) fazia o sidecar morrer no import do
        // torch/CUDA, ANTES de existir o log do job (aberto só depois, em
        // server.py); o log de sessão seria o único registro do crash, mas
        // como estava em Program Files, o File::create falhava e o erro
        // caía num Stdio::null() silencioso - usuário e nós sem log nenhum.
        let session_log = platform::data_dir()
            .map(|d| d.join("_server_session.log"))
            .unwrap_or_else(|| code_dir.join("_server_session.log"));
        if let Some(parent) = session_log.parent() {
            let _ = std::fs::create_dir_all(parent);
        }
        let (out, err) = match File::create(&session_log) {
            Ok(f) => {
                let e = f.try_clone().ok();
                (Stdio::from(f), e.map(Stdio::from).unwrap_or_else(Stdio::null))
            }
            Err(_) => (Stdio::null(), Stdio::null()),
        };
        let mut cmd = Command::new(&python_exe);
        cmd.current_dir(&code_dir)
            .env("PYTHONUTF8", "1")
            .arg("-u") // sem buffer: jobs pela stdin chegam na hora
            .arg("server.py")
            .stdin(Stdio::piped())
            .stdout(out)
            .stderr(err);
        // ffmpeg embutido (se houver): o sidecar e seus filhos (ffmpeg/yt-dlp)
        // herdam esta env e deixam de depender do ffmpeg no PATH.
        if let Some(ff) = resolve_ffmpeg() {
            cmd.env("USKMAKER_FFMPEG", &ff);
        }
        // grupo de processos próprio: o Cancelar mata os filhos junto (Unix)
        platform::detach_process_group(&mut cmd);
        #[cfg(windows)]
        cmd.creation_flags(CREATE_NO_WINDOW);
        let mut child = cmd
            .spawn()
            .map_err(|e| tr_err(lang, "server_start", &e))?;
        let stdin = child
            .stdin
            .take()
            .ok_or_else(|| tr(lang, "server_stdin").to_string())?;
        *state.child_pid.lock().unwrap() = child.id();
        *guard = Some(ServerHandle { child, stdin });
    }

    let handle = guard.as_mut().unwrap();
    handle
        .stdin
        .write_all(job_line.as_bytes())
        .await
        .map_err(|e| tr_err(lang, "server_send", &e))?;
    handle
        .stdin
        .write_all(b"\n")
        .await
        .map_err(|e| tr_err(lang, "server_send", &e))?;
    handle
        .stdin
        .flush()
        .await
        .map_err(|e| tr_err(lang, "server_send", &e))?;
    Ok(())
}

/// O `.txt` final de uma música: `<pasta de saída>/<Artista - Título>/<Artista - Título>.txt`.
/// Mesmo nome que run_pipeline e save_song usam.
fn finished_txt_path(out_dir: &str, artist: &str, title: &str) -> PathBuf {
    let name = sanitize_path_component(&format!("{} - {}", artist, title));
    PathBuf::from(out_dir).join(&name).join(format!("{}.txt", name))
}

/// A música já tem um pacote pronto nesta pasta de saída? A interface chama
/// isto ANTES de gerar, pra perguntar ao usuário: gerar de novo sobrescreve o
/// `.txt` - inclusive as correções feitas à mão na tela de revisão (achado na
/// revisão do projeto, 24/09/2026: sobrescrevia sem aviso e sem cópia).
#[tauri::command]
fn finished_package_exists(out_dir: String, artist: String, title: String) -> bool {
    finished_txt_path(&out_dir, &artist, &title).is_file()
}

/// Se a pasta já tem uma música pronta (`<base>.txt`), copia o `.txt` e o
/// `song_data.json` (o que a tela de revisão abre) para `*.bak` antes da nova
/// geração sobrescrever os dois. Guarda UMA cópia: a versão de logo antes da
/// última geração. `.bak` de propósito: o jogo só lê `.txt`, então a cópia
/// não aparece como música repetida, e a limpeza de auxiliares não apaga
/// `.bak` (ver is_aux_package_file).
fn backup_finished_package(out_dir: &Path, base: &str) -> Result<(), (PathBuf, std::io::Error)> {
    let txt_name = format!("{}.txt", base);
    if !out_dir.join(&txt_name).is_file() {
        return Ok(()); // música nova (ou geração anterior que não terminou)
    }
    for name in [txt_name.as_str(), "song_data.json"] {
        let src = out_dir.join(name);
        if src.is_file() {
            std::fs::copy(&src, out_dir.join(format!("{}.bak", name))).map_err(|e| (src.clone(), e))?;
        }
    }
    Ok(())
}

#[tauri::command]
async fn run_pipeline(
    app: tauri::AppHandle,
    window: Window,
    state: tauri::State<'_, PipelineState>,
    input: PipelineInput,
    lang: String,
) -> Result<PipelineResult, String> {
    let lang = lang.as_str();
    state.cancel_requested.store(false, Ordering::SeqCst);

    // UX (07/2026): o pacote vai para uma SUBPASTA "Artista - Título" dentro
    // da pasta escolhida - padrão das coleções UltraStar (uma pasta por
    // música dentro do diretório Songs do jogo). Reprocessar a mesma música
    // cai na mesma subpasta e reaproveita os intermediários.
    let package_folder = sanitize_path_component(&format!("{} - {}", input.artist, input.title));
    let out_dir = PathBuf::from(&input.out_dir).join(&package_folder);
    std::fs::create_dir_all(&out_dir).map_err(|e| {
        tr(lang, "outdir_create")
            .replace("{path}", &out_dir.display().to_string())
            .replace("{err}", &e.to_string())
    })?;

    // Música JÁ PRONTA nesta pasta: guarda uma cópia antes de sobrescrever.
    // A interface já perguntou antes de gerar (finished_package_exists); isto
    // é a rede de proteção pra quem confirmou sem ler, ou gerou pela fila.
    // Se a cópia falhar, NÃO gera - sobrescrever sem cópia é justamente o
    // que isto existe pra evitar.
    backup_finished_package(&out_dir, &package_folder).map_err(|(path, e)| {
        tr(lang, "backup_failed")
            .replace("{path}", &path.display().to_string())
            .replace("{err}", &e.to_string())
    })?;

    let lyrics_path = out_dir.join("_lyrics_input.txt");
    std::fs::write(&lyrics_path, &input.lyrics_text)
        .map_err(|e| tr_err(lang, "write_lyrics", &e))?;

    // Letra sincronizada (.lrc) opcional, vinda do LRCLIB. Só grava se veio
    // conteúdo de fato - assim o sidecar só recebe --synced-lyrics quando há
    // algo para semear.
    let synced_path = match input.synced_lyrics.as_deref().map(str::trim) {
        Some(lrc) if !lrc.is_empty() => {
            let p = out_dir.join("_synced_lyrics.lrc");
            std::fs::write(&p, lrc)
                .map_err(|e| tr_err(lang, "write_synced", &e))?;
            Some(p)
        }
        _ => None,
    };

    // Valida a fonte antes de tocar no sidecar (mesma checagem de sempre).
    let url = input
        .youtube_url
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty());
    let file = input
        .file_path
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty());
    if url.is_none() && file.is_none() {
        return Err(tr(lang, "need_source").to_string());
    }

    // Log por-job que o SERVIDOR Python escreve (o Rust faz tail dele) e o
    // arquivo-sinal de conclusão. Remove versões antigas para não confundir o
    // tail nem ler um status de execução anterior nesta mesma pasta.
    let log_path = out_dir.join("_process_output.log");
    let status_path = out_dir.join("_job_status.json");
    let _ = std::fs::remove_file(&log_path);
    let _ = std::fs::remove_file(&status_path);

    // Monta o job (uma linha JSON) para o sidecar persistente.
    let job = serde_json::json!({
        "url": url,
        "file": file,
        "lyrics_path": lyrics_path.to_string_lossy(),
        "title": input.title,
        "artist": input.artist,
        "language": input.language,
        "out_dir": out_dir.to_string_lossy(),
        "bpm": input.bpm,
        "gap_ms": 0,
        // "auto": o sidecar usa CUDA se houver, senão cai para CPU (máquinas
        // sem GPU NVIDIA quebravam com "Torch not compiled with CUDA").
        "device": "auto",
        "with_video": input.with_video,
        "bg_video": input.bg_video,
        "bg_video_url": input.bg_video_url.as_deref().map(str::trim).filter(|s| !s.is_empty()),
        "clean_work": input.clean_work,
        "with_stems": input.with_stems,
        "duet": input.duet,
        "backtrack": input.backtrack,
        "transpose": input.transpose,
        "yarg_export": input.yarg_export,
        "keep_harmonies": input.keep_harmonies,
        "mp4_export": input.mp4_export,
        "whisper_model": input.whisper_model,
        "transcribe": input.transcribe,
        "romanize": input.romanize,
        "synced_lyrics_path": synced_path.as_ref().map(|p| p.to_string_lossy().to_string()),
        "strict_lrc": input.strict_lrc,
        "verify_alignment": input.verify_alignment,
        "skip_separation": input.skip_separation,
        "audio_format": input.audio_format,
        "max_video_resolution": input.max_video_resolution,
        "yt_cookies_browser": input.yt_cookies_browser,
        // Idioma das mensagens do log da pipeline = idioma da interface
        // (29/09/2026, ver python-sidecar/pipeline/i18n.py). Vai POR JOB porque
        // o servidor é persistente e o usuário pode trocar o idioma no meio da
        // fila. Não confundir com "language" (idioma cantado da música).
        "ui_lang": lang,
        "app_version": env!("CARGO_PKG_VERSION"),
    });
    let job_line = serde_json::to_string(&job)
        .map_err(|e| tr_err(lang, "job_serialize", &e))?;

    ensure_server_and_send(&app, &state, lang, &job_line).await?;

    // tail do log do job (reusa o mecanismo à prova de balas de sempre)
    let (stop_tx, stop_rx) = watch::channel(false);
    let tail_task = tokio::spawn(tail_file_and_emit(window.clone(), log_path.clone(), stop_rx, "pipeline-log"));

    // Espera o sidecar sinalizar a conclusão do job (arquivo de status),
    // observando também cancelamento e morte inesperada do servidor.
    let job_status = loop {
        if let Ok(txt) = std::fs::read_to_string(&status_path) {
            if let Ok(v) = serde_json::from_str::<serde_json::Value>(&txt) {
                break v;
            }
        }
        if state.cancel_requested.load(Ordering::SeqCst) {
            let _ = stop_tx.send(true);
            let _ = tail_task.await;
            return Err(CANCELLED_MSG.to_string());
        }
        // se o servidor morreu sozinho (crash) e não deixou status, aborta
        {
            let mut guard = state.server.lock().await;
            let dead = match guard.as_mut() {
                Some(h) => matches!(h.child.try_wait(), Ok(Some(_)) | Err(_)),
                None => true,
            };
            if dead && !status_path.exists() {
                *guard = None;
                let _ = stop_tx.send(true);
                let _ = tail_task.await;
                if state.cancel_requested.load(Ordering::SeqCst) {
                    return Err(CANCELLED_MSG.to_string());
                }
                // Morreu antes de abrir o log do job (ex.: import quebrado no
                // server.py): o único registro é o log de sessão do spawn.
                let shown = if log_path.exists() {
                    log_path.clone()
                } else {
                    platform::data_dir()
                        .map(|d| d.join("_server_session.log"))
                        .unwrap_or_else(|| log_path.clone())
                };
                return Err(tr(lang, "server_died").replace("{log}", &shown.display().to_string()));
            }
        }
        sleep(Duration::from_millis(150)).await;
    };

    let _ = stop_tx.send(true);
    let _ = tail_task.await;

    if job_status.get("status").and_then(|s| s.as_str()) != Some("ok") {
        let fallback = if lang == "en" { "unknown sidecar error" } else { "erro desconhecido no sidecar" };
        let msg = job_status
            .get("message")
            .and_then(|m| m.as_str())
            .unwrap_or(fallback);
        return Err(tr(lang, "pipeline_fail")
            .replace("{err}", msg)
            .replace("{log}", &log_path.display().to_string()));
    }

    // O Python já exportou song_data.json (Fase 1) - a partir daqui, o
    // Rust é quem escreve o .txt final, usando o mesmo rust-core validado
    // contra dados reais.
    let json_path = out_dir.join("song_data.json");
    let mut song = Song::from_json_file(&json_path).map_err(|e| {
        tr(lang, "read_json")
            .replace("{path}", &json_path.display().to_string())
            .replace("{err}", &e.to_string())
    })?;

    // Issue #35: incluir a versão do USKMaker no header #CREATOR
    if song.creator.is_empty() || song.creator == "USKMaker" {
        song.creator = format!("USKMaker v{}", env!("CARGO_PKG_VERSION"));
    }

    // mesmo nome que o sidecar usou pra criar o arquivo (ver
    // pipeline/filenames.py) - com o texto cru, um título "Quem?" não acharia
    // nada aqui e um "AC/DC" procuraria numa subpasta inexistente.
    let txt_path = out_dir.join(format!(
        "{}.txt",
        sanitize_path_component(&format!("{} - {}", input.artist, input.title))
    ));
    song.write(&txt_path)
        .map_err(|e| tr_err(lang, "write_txt_final", &e))?;

    if input.midi_export {
        let midi_path = out_dir.join(format!(
            "{}.mid",
            sanitize_path_component(&format!("{} - {}", input.artist, input.title))
        ));
        let _ = song.write_midi(&midi_path);
    }

    let audio_path = out_dir.join(&song.mp3_filename);

    // Fase 3: se o Python salvou uma capa, ela está na pasta de saída com o
    // nome referenciado na tag #COVER do song. Confirma que o arquivo
    // existe de fato antes de reportar à UI (a capa é opcional - pode não
    // ter sido encontrada em nenhuma fonte).
    let cover_path = song.cover_filename.as_ref().and_then(|name| {
        let p = out_dir.join(name);
        if p.exists() {
            Some(p.to_string_lossy().to_string())
        } else {
            None
        }
    });

    let notes_total = song.notes.len();
    let notes_estimated = song
        .notes
        .iter()
        .filter(|n| n.source.as_deref() == Some("interpolated"))
        .count();
    // Notas medidas por ÂNCORA do Whisper (exata ou fuzzy), antes do
    // realinhamento. A UI usa isto pro "word-recall": quando poucas notas
    // vieram de âncora do Whisper, ele reconheceu pouco da letra e pode ter
    // ancorado no lugar errado - um alinhamento "confiante mas errado" que a
    // contagem de interpoladas não pega (ver WHISPER_RECALL_FLOOR no main.py).
    let notes_whisper_anchored = song
        .notes
        .iter()
        .filter(|n| matches!(n.source.as_deref(), Some("anchor") | Some("fuzzy")))
        .count();
    let notes_ctc = song
        .notes
        .iter()
        .filter(|n| matches!(n.source.as_deref(), Some("ctc") | Some("ctc_low")))
        .count();
    let notes_ctc_low = song
        .notes
        .iter()
        .filter(|n| n.source.as_deref() == Some("ctc_low"))
        .count();
    let (suspect_lines, lines_total) = suspect_lines(&song);

    Ok(PipelineResult {
        txt_path: txt_path.to_string_lossy().to_string(),
        audio_path: audio_path.to_string_lossy().to_string(),
        out_dir: out_dir.to_string_lossy().to_string(),
        cover_path,
        year: song.year,
        genre: song.genre.clone(),
        notes_total,
        notes_estimated,
        notes_whisper_anchored,
        notes_ctc,
        notes_ctc_low,
        suspect_lines,
        lines_total,
    })
}

/// Cancela a geração em andamento: mata a ÁRVORE de processos do sidecar
/// persistente (platform::kill_tree_command) - além do python do servidor, derruba os
/// filhos (Demucs/ffmpeg/yt-dlp) do job atual. O servidor morre junto, então
/// limpamos o handle: o próximo job da fila respawna um servidor novo (frio).
/// O run_pipeline percebe cancel_requested no laço de espera e devolve a
/// sentinela CANCELLED_MSG em vez de erro.
#[tauri::command]
async fn cancel_pipeline(state: tauri::State<'_, PipelineState>, lang: String) -> Result<(), String> {
    state.cancel_requested.store(true, Ordering::SeqCst);
    let pid = *state.child_pid.lock().unwrap();
    // esquece o handle do servidor (foi morto) para forçar respawn no próximo job
    *state.server.lock().await = None;
    *state.child_pid.lock().unwrap() = None;
    let Some(pid) = pid else {
        return Ok(()); // nada rodando - cancelamento vira no-op
    };
    Command::from(platform::kill_tree_command(pid))
        .output()
        .await
        .map_err(|e| tr_err(&lang, "cancel_fail", &e))?;
    Ok(())
}

// ---------------------------------------------------------------------------
// Checagem de ambiente (UX): roda na abertura do app para o usuário descobrir
// problemas de instalação ANTES de gastar minutos numa geração que vai falhar.
// ---------------------------------------------------------------------------

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct EnvCheck {
    sidecar_ok: bool,
    sidecar_msg: String,
    ffmpeg_ok: bool,
    /// libvorbis é necessário para gerar o .ogg do pacote
    vorbis_ok: bool,
    /// nome da GPU (NVIDIA, ou AMD), ou None = processamento em CPU (bem mais lento)
    gpu_name: Option<String>,
    /// "nvidia" | "amd" - a interface usa para falar CUDA ou ROCm
    gpu_vendor: Option<String>,
}

/// Nome de uma GPU AMD no Linux, para o status de ambiente.
///
/// O `nvidia-smi` só enxerga NVIDIA; com torch ROCm uma GPU AMD roda o Demucs
/// e o alinhamento, mas o app mostrava "sem GPU NVIDIA". Procura no sysfs uma
/// placa de vídeo com vendor 0x1002 (AMD) e pega o nome pelo `lspci`; sem
/// lspci, fica um nome genérico. No Windows quem faz isso é
/// `detect_amd_gpu_windows`.
#[cfg(target_os = "linux")]
fn detect_amd_gpu() -> Option<String> {
    let mut cards: Vec<_> = std::fs::read_dir("/sys/class/drm")
        .ok()?
        .flatten()
        .map(|e| e.path())
        .filter(|p| {
            let n = p.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
            // "card0", "card1"... (não os conectores "card1-DP-1")
            n.starts_with("card") && n[4..].chars().all(|c| c.is_ascii_digit())
        })
        .collect();
    cards.sort();
    for card in cards {
        let dev = card.join("device");
        let vendor = std::fs::read_to_string(dev.join("vendor")).unwrap_or_default();
        if vendor.trim() != "0x1002" {
            continue;
        }
        let name = std::fs::read_link(&dev)
            .ok()
            .and_then(|p| p.file_name().map(|s| s.to_string_lossy().into_owned()))
            .and_then(|slot| std::process::Command::new("lspci").args(["-mm", "-s", &slot]).output().ok())
            .and_then(|out| amd_name_from_lspci(&String::from_utf8_lossy(&out.stdout)));
        return Some(name.unwrap_or_else(|| "AMD Radeon".to_string()));
    }
    None
}

/// `lspci -mm`: `2d:00.0 "VGA compatible controller" "Advanced Micro Devices,
/// Inc. [AMD/ATI]" "Navi 32 [Radeon RX 7700 XT / 7800 XT]" ...` -> o nome
/// comercial entre colchetes do 4º campo ("AMD Radeon RX 7700 XT / 7800 XT"),
/// ou o campo inteiro se não houver colchetes.
#[cfg(any(target_os = "linux", test))]
fn amd_name_from_lspci(line: &str) -> Option<String> {
    let device = line.split('"').nth(5)?.trim();
    if device.is_empty() {
        return None;
    }
    let marketing = device
        .rfind('[')
        .and_then(|i| device[i + 1..].strip_suffix(']'))
        .unwrap_or(device);
    Some(format!("AMD {marketing}"))
}

/// Nome de uma GPU AMD dedicada no Windows, para o status de ambiente - o
/// mesmo papel do `detect_amd_gpu` do Linux.
///
/// Desde que o setup instala o torch ROCm para Radeon RX 6000/7000/9000 no
/// Windows, a GPU AMD roda o pipeline, mas o `nvidia-smi` não a enxerga e o
/// app mostrava "sem GPU" com a geração na placa (RX 6800 XT, 25/11/2026).
/// Lê o Win32_VideoController por um PowerShell oculto (~0,5 s, só quando
/// não há NVIDIA) e com limite de tempo: falhar aqui só deixa o chip como era.
#[cfg(windows)]
async fn detect_amd_gpu_windows() -> Option<String> {
    const QUERY: &str = "Get-CimInstance Win32_VideoController | \
Where-Object { $_.PNPDeviceID -like 'PCI\\VEN_1002*' } | ForEach-Object { $_.Name }";
    let mut cmd = Command::new("powershell.exe");
    cmd.args(["-NoProfile", "-NonInteractive", "-Command", QUERY]);
    cmd.creation_flags(CREATE_NO_WINDOW);
    let out = tokio::time::timeout(Duration::from_secs(8), cmd.output()).await.ok()?.ok()?;
    if !out.status.success() {
        return None;
    }
    amd_name_from_video_controllers(&String::from_utf8_lossy(&out.stdout))
}

/// Das placas AMD listadas pelo Windows (uma por linha), a DEDICADA: "Radeon
/// RX", "Radeon PRO" ou "Radeon AI PRO". A integrada ("AMD Radeon(TM)
/// Graphics", 780M...) não conta: o setup a deixa em CPU, e mostrá-la viraria
/// um aviso "torch sem ROCm" falso.
#[cfg(any(windows, test))]
fn amd_name_from_video_controllers(text: &str) -> Option<String> {
    let name = text.lines().map(str::trim).find(|l| {
        let u = l.to_ascii_uppercase();
        u.contains("RADEON RX ") || u.contains("RADEON PRO ") || u.contains("RADEON AI PRO ")
    })?;
    Some(if name.to_ascii_uppercase().starts_with("AMD") { name.to_string() } else { format!("AMD {name}") })
}

/// Confere se as bibliotecas do pipeline estão REALMENTE instaladas no venv.
/// Devolve Err(lista de módulos faltando) quando algo não está lá.
///
/// POR QUE ISTO EXISTE (bug real reportado 16/07/2026): o `resolve_sidecar` só
/// verifica se o `python.exe` do venv EXISTE. Um setup que criou o venv mas
/// morreu no meio (caso real: sem Git instalado, o `pip install` do whisperx —
/// que vem de `git+https://...` — falha) deixava o app com o strip VERDE de
/// "✓ Ambiente de IA" e SEM o botão de configurar, mas a geração morria com
/// "o sidecar encerrou inesperadamente" e sem nem criar o log (o server.py
/// morre no `import whisperx`, antes de abrir o arquivo de log).
///
/// Usa `find_spec` (só procura o módulo, NÃO importa) - rápido o bastante para
/// a checagem de abertura; importar o whisperx carregaria o torch inteiro.
async fn probe_sidecar_deps(python: &Path) -> Result<(), String> {
    const PROBE: &str = "import importlib.util as u,sys;\
mods=['whisperx','demucs','librosa','mutagen','swift_f0','yt_dlp'];\
missing=[m for m in mods if u.find_spec(m) is None];\
print(','.join(missing));\
sys.exit(1 if missing else 0)";

    let mut cmd = Command::new(python);
    cmd.arg("-c").arg(PROBE);
    #[cfg(windows)]
    cmd.creation_flags(CREATE_NO_WINDOW);

    match cmd.output().await {
        Ok(out) if out.status.success() => Ok(()),
        Ok(out) => {
            let missing = String::from_utf8_lossy(&out.stdout).trim().to_string();
            Err(if missing.is_empty() { "?".to_string() } else { missing })
        }
        // o python do venv existe mas nem roda: trata como ambiente quebrado
        Err(e) => Err(e.to_string()),
    }
}

#[tauri::command]
async fn check_environment(app: tauri::AppHandle, lang: String) -> Result<EnvCheck, String> {
    let (sidecar_ok, sidecar_msg) = match resolve_sidecar(&app, &lang) {
        Ok((_, python)) => match probe_sidecar_deps(&python).await {
            Ok(()) => (true, python.display().to_string()),
            Err(missing) => (false, tr(&lang, "deps_missing").replace("{mods}", &missing)),
        },
        Err(e) => (false, e),
    };

    // Prefere o ffmpeg embutido; cai para o do PATH se não houver.
    let ffmpeg_bin = resolve_ffmpeg().unwrap_or_else(|| PathBuf::from("ffmpeg"));
    let mut ffmpeg_cmd = Command::new(&ffmpeg_bin);
    ffmpeg_cmd.arg("-version");
    #[cfg(windows)]
    ffmpeg_cmd.creation_flags(CREATE_NO_WINDOW);
    let (ffmpeg_ok, vorbis_ok) = match ffmpeg_cmd.output().await {
        Ok(out) if out.status.success() => {
            let text = String::from_utf8_lossy(&out.stdout).to_string();
            (true, text.contains("libvorbis"))
        }
        _ => (false, false),
    };

    let mut gpu_cmd = Command::new("nvidia-smi");
    gpu_cmd.args(["--query-gpu=name", "--format=csv,noheader"]);
    #[cfg(windows)]
    gpu_cmd.creation_flags(CREATE_NO_WINDOW);
    let nvidia_name = match gpu_cmd.output().await {
        Ok(out) if out.status.success() => {
            let name = String::from_utf8_lossy(&out.stdout).lines().next().unwrap_or("").trim().to_string();
            if name.is_empty() { None } else { Some(name) }
        }
        _ => None,
    };
    #[cfg(target_os = "linux")]
    let amd_name = if nvidia_name.is_none() { detect_amd_gpu() } else { None };
    #[cfg(windows)]
    let amd_name = if nvidia_name.is_none() { detect_amd_gpu_windows().await } else { None };
    #[cfg(not(any(target_os = "linux", windows)))]
    let amd_name: Option<String> = None;
    let (gpu_name, gpu_vendor) = match (nvidia_name, amd_name) {
        (Some(n), _) => (Some(n), Some("nvidia".to_string())),
        (None, Some(a)) => (Some(a), Some("amd".to_string())),
        (None, None) => (None, None),
    };

    Ok(EnvCheck {
        sidecar_ok,
        sidecar_msg,
        ffmpeg_ok,
        vorbis_ok,
        gpu_name,
        gpu_vendor,
    })
}

/// Verdade real sobre a GPU: se o TORCH consegue usar CUDA, não só se o
/// hardware existe. O chip do env vem do `nvidia-smi` (hardware presente),
/// que já mostrou "GPU" com o torch rodando em CPU (o bug do índice do
/// pytorch) - enganando o usuário. Custa um `import torch` (~2-5 s), por isso
/// é um comando SEPARADO, chamado DEPOIS do check_environment (não atrasa o
/// status crítico de sidecar/ffmpeg na abertura).
#[tauri::command]
async fn torch_cuda_available(app: tauri::AppHandle, lang: String) -> Result<bool, String> {
    let (_, python) = resolve_sidecar(&app, &lang)?;
    let mut cmd = Command::new(&python);
    cmd.arg("-c").arg("import torch,sys; sys.stdout.write('1' if torch.cuda.is_available() else '0')");
    #[cfg(windows)]
    cmd.creation_flags(CREATE_NO_WINDOW);
    match cmd.output().await {
        Ok(out) if out.status.success() => Ok(String::from_utf8_lossy(&out.stdout).trim() == "1"),
        Ok(out) => Err(String::from_utf8_lossy(&out.stderr).trim().to_string()),
        Err(e) => Err(e.to_string()),
    }
}

/// Refaz o .mp4 de karaokê de um pacote JÁ gerado, a partir do song_data.json
/// atual da pasta. NÃO roda IA: leva segundos, não minutos.
///
/// POR QUE EXISTE: o save_song da tela de revisão grava o song_data.json
/// corrigido e reescreve o .txt - e só. O vídeo ficava com os tempos ANTIGOS,
/// silenciosamente. Sem este comando, aplicar um ajuste de meio segundo na
/// revisão obrigava a reprocessar a música inteira (Demucs + WhisperX) só para
/// refazer um passo que não depende de nada disso.
#[tauri::command]
async fn regenerate_video(app: tauri::AppHandle, out_dir: String, lang: String) -> Result<String, String> {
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
async fn repitch_song(
    app: tauri::AppHandle,
    out_dir: String,
    song: Song,
    lang: String,
) -> Result<serde_json::Value, String> {
    let (code_dir, python) = resolve_sidecar(&app, &lang)?;
    let dir = PathBuf::from(&out_dir);
    let temp_in = dir.join("_repitch_in.json");
    let json = serde_json::to_string_pretty(&song)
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

/// Realinha pelo CTC só o trecho entre as âncoras que o usuário marcou na
/// revisão (item C6; ver python-sidecar/pipeline/realign.py). Recebe a música
/// ATUAL da tela (com as edições não salvas) e devolve
/// {notes, phrase_breaks_after_index, lines}; a tela aplica com desfazer.
#[tauri::command]
async fn realign_song(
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

/// Setup in-app do ambiente de IA: roda o script de setup da plataforma
/// (setup-sidecar.ps1 / setup-sidecar.sh) em modo NÃO interativo e transmite o progresso para a UI via evento
/// "setup-log". Substitui o passo manual de "clicar com o direito no .ps1"
/// (que segue disponível como fallback). O script baixa o uv, cria o venv com
/// Python 3.12, baixa o ffmpeg embutido e instala as dependências.
#[tauri::command]
async fn setup_environment(app: tauri::AppHandle, window: Window, lang: String) -> Result<(), String> {
    let script = resolve_setup_script(&app, &lang)?;

    let usk_dir = platform::data_dir().ok_or_else(|| tr(&lang, "localappdata").to_string())?;
    std::fs::create_dir_all(&usk_dir).map_err(|e| tr_err(&lang, "setup_spawn", &e))?;
    let log_path = usk_dir.join("setup.log");
    let _ = std::fs::remove_file(&log_path);
    let stdout_file = File::create(&log_path).map_err(|e| tr_err(&lang, "setup_spawn", &e))?;
    let stderr_file = stdout_file.try_clone().map_err(|e| tr_err(&lang, "setup_spawn", &e))?;

    let mut cmd = platform::setup_command(&script);
    cmd.stdout(stdout_file).stderr(stderr_file);

    let mut child = cmd.spawn().map_err(|e| tr_err(&lang, "setup_spawn", &e))?;

    let (stop_tx, stop_rx) = watch::channel(false);
    let tail = tokio::spawn(tail_file_and_emit(
        window.clone(),
        log_path.clone(),
        stop_rx,
        "setup-log",
    ));

    let status = child.wait().await.map_err(|e| tr_err(&lang, "setup_spawn", &e))?;
    let _ = stop_tx.send(true);
    let _ = tail.await;

    if !status.success() {
        return Err(tr(&lang, "setup_failed").replace("{log}", &log_path.display().to_string()));
    }
    Ok(())
}

// ---------------------------------------------------------------------------
// Tela de revisão manual (estilo Yass) - Fase 4.
//
// O contrato continua o mesmo da arquitetura original: o song_data.json é a
// fonte da verdade e o rust-core é o único que escreve o .txt. A tela de
// revisão carrega esse JSON, deixa o usuário ajustar notas/tempos/quebras na
// UI e, ao salvar, regrava o JSON E regenera o .txt pelo mesmo caminho de
// código já validado - nada de segunda implementação do formato.
// ---------------------------------------------------------------------------


// ---------------------------------------------------------------------------
// Biblioteca de tempos de letra APROVADOS pelo usuário.
//
// A tabela "Tempos da letra" da tela de revisão deixa o usuário conferir de
// ouvido os inícios de linha e corrigir os que estão errados. O resultado é
// gravado aqui, FORA da pasta do pacote de propósito: apagar ou regerar a
// música não pode jogar fora um trabalho que a pessoa fez com o ouvido.
//
// Formato: .lrc comum (o mesmo que o sidecar já sabe ler), com tags extras de
// metadado. As tags são alfabéticas, então o parse_lrc do sidecar as ignora
// sozinho - nada precisou mudar lá para o arquivo ser legível.
// ---------------------------------------------------------------------------

/// `<pasta de dados>/approved-lyrics` - um .lrc por música.
fn approved_lyrics_dir(lang: &str) -> Result<PathBuf, String> {
    Ok(platform::data_dir()
        .ok_or_else(|| tr(lang, "localappdata").to_string())?
        .join("approved-lyrics"))
}

/// Nome de arquivo estável para uma música: "artista - título" em minúsculas,
/// com tudo que não é letra ou dígito virando "-". Mantém a biblioteca
/// legível a olho e o nome seguro no Windows.
fn approved_key(artist: &str, title: &str) -> String {
    let raw = format!("{} - {}", artist.trim(), title.trim()).to_lowercase();
    let mut out = String::new();
    let mut last_dash = true; // começa true pra não abrir com "-"
    for ch in raw.chars() {
        if ch.is_alphanumeric() {
            out.push(ch);
            last_dash = false;
        } else if !last_dash {
            out.push('-');
            last_dash = true;
        }
    }
    while out.ends_with('-') {
        out.pop();
    }
    if out.is_empty() {
        out.push_str("song");
    }
    out
}

/// Formata segundos como o timestamp do .lrc: [mm:ss.cc].
fn lrc_stamp(seconds: f64) -> String {
    let s = if seconds.is_finite() && seconds > 0.0 { seconds } else { 0.0 };
    let total_cs = (s * 100.0).round() as u64;
    let minutes = total_cs / 6000;
    let rest = total_cs % 6000;
    format!("[{:02}:{:02}.{:02}]", minutes, rest / 100, rest % 100)
}

#[derive(Debug, Deserialize)]
struct ApprovedLine {
    time: f64,
    text: String,
}

#[tauri::command]
fn save_approved_lyrics(
    artist: String,
    title: String,
    lines: Vec<ApprovedLine>,
    // Índices (em `lines`) das linhas que o usuário JÁ RESOLVEU - digitou o
    // tempo certo ou ouviu e marcou como correta. Voltam no arquivo para a
    // tabela parar de cobrar o que já foi decidido. (Comentário simples: o
    // Rust não aceita /// em parâmetro de função.)
    settled: Vec<usize>,
    audio_seconds: f64,
    lang: String,
) -> Result<String, String> {
    let dir = approved_lyrics_dir(&lang)?;
    std::fs::create_dir_all(&dir).map_err(|e| {
        tr(&lang, "write_file")
            .replace("{path}", &dir.display().to_string())
            .replace("{err}", &e.to_string())
    })?;
    let path = dir.join(format!("{}.lrc", approved_key(&artist, &title)));

    let mut out = String::new();
    out.push_str(&format!("[ar:{}]\n", artist.trim()));
    out.push_str(&format!("[ti:{}]\n", title.trim()));
    // Marca de aprovação humana + a duração do áudio conferido: se a pessoa
    // baixar OUTRA gravação depois, dá pra avisar em vez de aplicar tempos
    // que não valem mais para aquele arquivo.
    out.push_str("[uskmapproved:1]\n");
    out.push_str(&format!("[uskmaudio:{:.2}]\n", audio_seconds.max(0.0)));
    if !settled.is_empty() {
        let mut marks: Vec<usize> = settled.into_iter().filter(|i| *i < lines.len()).collect();
        marks.sort_unstable();
        marks.dedup();
        let joined: Vec<String> = marks.iter().map(|i| i.to_string()).collect();
        out.push_str(&format!("[uskmsettled:{}]\n", joined.join(",")));
    }
    for line in &lines {
        out.push_str(&lrc_stamp(line.time));
        out.push_str(line.text.trim());
        out.push('\n');
    }

    std::fs::write(&path, out).map_err(|e| {
        tr(&lang, "write_file")
            .replace("{path}", &path.display().to_string())
            .replace("{err}", &e.to_string())
    })?;
    Ok(path.to_string_lossy().to_string())
}

/// Conteúdo do .lrc aprovado desta música, ou None se ainda não existe.
/// Ausência não é erro - é o caso normal.
#[tauri::command]
fn load_approved_lyrics(
    artist: String,
    title: String,
    lang: String,
) -> Result<Option<String>, String> {
    let path = approved_lyrics_dir(&lang)?.join(format!("{}.lrc", approved_key(&artist, &title)));
    Ok(std::fs::read_to_string(&path).ok())
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct ReviewData {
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
struct PackageAnalysis {
    /// Achou song_data.json OU um .txt de chart na pasta.
    found: bool,
    /// "ours" (tem song_data.json) | "txt" (só o .txt) | "none".
    source: String,
    title: String,
    artist: String,
    has_cover: bool,
    has_bg: bool,
    has_video: bool,
    /// Caminho do .txt quando source == "txt" (para inserir os headers
    /// #COVER/#VIDEO/#BACKGROUND ao baixar o asset).
    txt_path: Option<String>,
}

/// Lê só os headers (#KEY:VALUE) de um .txt UltraStar, parando na primeira
/// linha de nota. Chave em maiúsculas. Não parseia notas.
fn read_txt_headers(path: &Path) -> std::collections::HashMap<String, String> {
    let mut out = std::collections::HashMap::new();
    let Ok(content) = std::fs::read_to_string(path) else {
        return out;
    };
    for line in content.lines() {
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

#[tauri::command]
fn analyze_package(dir: String) -> PackageAnalysis {
    let d = PathBuf::from(&dir);
    let none = || PackageAnalysis {
        found: false,
        source: "none".into(),
        title: String::new(),
        artist: String::new(),
        has_cover: false,
        has_bg: false,
        has_video: false,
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
                txt_path: None,
            };
        }
    }

    // 2) Pacote de terceiro: o primeiro .txt de chart (ignora auxiliares "_*").
    if let Ok(entries) = std::fs::read_dir(&d) {
        for e in entries.flatten() {
            let p = e.path();
            let is_txt = p
                .extension()
                .map(|x| x.eq_ignore_ascii_case("txt"))
                .unwrap_or(false);
            let is_aux = p
                .file_name()
                .and_then(|n| n.to_str())
                .map(|n| n.starts_with('_'))
                .unwrap_or(false);
            if is_txt && !is_aux {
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
                    txt_path: Some(p.to_string_lossy().to_string()),
                };
            }
        }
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
fn scan_library(root_dir: String) -> Vec<LibrarySongItem> {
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

#[tauri::command]
fn load_song(out_dir: String, lang: String) -> Result<ReviewData, String> {
    let dir = PathBuf::from(&out_dir);
    let json_path = dir.join("song_data.json");
    let song = if json_path.exists() {
        Song::from_json_file(&json_path).map_err(|e| {
            tr(&lang, "read_file")
                .replace("{path}", &json_path.display().to_string())
                .replace("{err}", &e.to_string())
        })?
    } else {
        // Tenta encontrar qualquer arquivo .txt UltraStar no diretório para importar
        let mut found_txt = None;
        if let Ok(entries) = std::fs::read_dir(&dir) {
            for entry in entries.flatten() {
                let p = entry.path();
                if p.is_file()
                    && p.extension()
                        .and_then(|s| s.to_str())
                        .map(|s| s.eq_ignore_ascii_case("txt"))
                        .unwrap_or(false)
                {
                    let fname = p.file_name().and_then(|s| s.to_str()).unwrap_or("");
                    if !fname.starts_with('_') {
                        found_txt = Some(p);
                        break;
                    }
                }
            }
        }
        if let Some(txt_file) = found_txt {
            let parsed = Song::from_txt_file(&txt_file).map_err(|e| e)?;
            if let Ok(json_str) = serde_json::to_string_pretty(&parsed) {
                let _ = std::fs::write(&json_path, json_str);
            }
            parsed
        } else {
            return Err(tr(&lang, "no_song_json").replace("{path}", &dir.display().to_string()));
        }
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
struct SaveResult {
    txt_path: String,
    /// Avisos de validação (ex.: notas sobrepostas) - o arquivo é escrito
    /// mesmo assim, espelhando o comportamento de sempre do rust-core.
    warnings: Vec<String>,
}

#[tauri::command]
fn save_song(out_dir: String, mut song: Song, lang: String) -> Result<SaveResult, String> {
    let dir = PathBuf::from(&out_dir);

    // Issue #35: incluir a versão do USKMaker no header #CREATOR
    if song.creator.is_empty() || song.creator == "USKMaker" {
        song.creator = format!("USKMaker v{}", env!("CARGO_PKG_VERSION"));
    }

    let json_path = dir.join("song_data.json");
    let json = serde_json::to_string_pretty(&song)
        .map_err(|e| tr_err(&lang, "json_serialize", &e))?;
    std::fs::write(&json_path, json).map_err(|e| {
        tr(&lang, "write_file")
            .replace("{path}", &json_path.display().to_string())
            .replace("{err}", &e.to_string())
    })?;

    let txt_path = dir.join(format!(
        "{}.txt",
        sanitize_path_component(&format!("{} - {}", song.artist, song.title))
    ));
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
fn export_song_midi(out_dir: String, song: Song, lang: String) -> Result<String, String> {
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
fn clean_song_extras(dir: String) -> Result<(), String> {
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
mod sanitize_tests {
    use super::sanitize_path_component;

    // Os três casos abaixo foram reproduzidos de verdade (16/07/2026):
    // "AC/DC" fazia o arquivo escapar pra outra pasta, "Quem?" quebrava a
    // escrita com OSError, e "Song 2: Live" virava um alternate data stream
    // do NTFS (arquivo de 0 byte, áudio oculto, sem erro nenhum).
    //
    // ESTES TESTES SÃO O ESPELHO de python-sidecar/tests/test_filenames_logic.py.
    // Se mudar a tabela aqui, mude lá também - o Rust cria a pasta e procura o
    // .txt; o Python cria os arquivos dentro. Divergir = o app não achar o
    // próprio pacote.

    #[test]
    fn barra_nao_vira_separador_de_caminho() {
        let out = sanitize_path_component("AC/DC - T.N.T.");
        assert!(!out.contains('/') && !out.contains('\\'));
        assert!(out.starts_with("AC-DC"));
    }

    #[test]
    fn interrogacao_e_dois_pontos_somem() {
        assert_eq!(sanitize_path_component("Rita Lee - Quem?"), "Rita Lee - Quem");
        assert_eq!(sanitize_path_component("Blur - Song 2: Live"), "Blur - Song 2 Live");
    }

    #[test]
    fn maior_menor_viram_parenteses_e_curinga_vira_hifen() {
        assert_eq!(sanitize_path_component("A <b> C"), "A (b) C");
        assert_eq!(sanitize_path_component("A|B*C"), "A-B-C");
    }

    #[test]
    fn ponto_e_espaco_no_fim_somem() {
        assert_eq!(sanitize_path_component("AC-DC - T.N.T."), "AC-DC - T.N.T");
        assert_eq!(sanitize_path_component("Artista - Titulo  "), "Artista - Titulo");
    }

    #[test]
    fn nome_normal_passa_intacto() {
        assert_eq!(
            sanitize_path_component("Rita Lee - Sangue Latino"),
            "Rita Lee - Sangue Latino"
        );
    }

    // Espelho de ACENTOS_PARA_ASCII em test_filenames_logic.py: mesmas
    // entradas, mesmas saídas.
    const ACENTOS_PARA_ASCII: &[(&str, &str)] = &[
        ("Oskar Linnros - Från och med Du", "Oskar Linnros - Fran och med Du"),
        ("Djavan - Açaí", "Djavan - Acai"),
        ("Björk - Jóga", "Bjork - Joga"),
        ("Die Ärzte - Männer sind Schweine", "Die Arzte - Manner sind Schweine"),
        ("Sigur Rós - Ágætis byrjun", "Sigur Ros - Agaetis byrjun"),
        ("MØ - Lean On", "MO - Lean On"),
        ("Mø - Final Song", "Mo - Final Song"),
        ("Æ - Straße ẞ", "AE - Strasse SS"),
        ("Don’t Stop ‘Me’", "Don't Stop 'Me'"),
        // forma de compatibilidade: NFKD antes da tabela, a barra larga vira hífen
        ("ＡＣ／ＤＣ", "AC-DC"),
    ];

    #[test]
    fn acentos_viram_ascii() {
        // o UltraStar Deluxe (Flatpak 2026.8.1) ignora calado pasta/arquivo
        // com letra fora do ASCII
        for (raw, expected) in ACENTOS_PARA_ASCII {
            let out = sanitize_path_component(raw);
            assert_eq!(&out, expected, "entrada: {raw}");
            assert!(out.is_ascii(), "{out}");
        }
    }

    #[test]
    fn nome_que_zeraria_vira_fallback() {
        assert_eq!(sanitize_path_component("???"), "musica");
    }
}

#[cfg(test)]
mod finished_package_tests {
    use super::{backup_finished_package, clean_song_extras, finished_package_exists, finished_txt_path};

    fn fresh_dir(tag: &str) -> std::path::PathBuf {
        let base = std::env::temp_dir().join(format!("usk_{}_{}", tag, std::process::id()));
        let _ = std::fs::remove_dir_all(&base);
        std::fs::create_dir_all(&base).unwrap();
        base
    }

    #[test]
    fn acha_o_txt_com_o_mesmo_nome_que_a_geracao_usa() {
        let p = finished_txt_path("C:/Karaoke", "AC/DC", "Who?");
        assert!(p.ends_with("AC-DC - Who/AC-DC - Who.txt"), "{}", p.display());
    }

    #[test]
    fn musica_nova_nao_e_pronta_e_nao_ganha_copia() {
        let base = fresh_dir("pkg_new");
        let out = base.to_string_lossy().to_string();
        assert!(!finished_package_exists(out.clone(), "A".into(), "B".into()));
        let dir = base.join("A - B");
        std::fs::create_dir_all(&dir).unwrap();
        // geração anterior que não terminou: tem song_data.json mas não o .txt
        std::fs::write(dir.join("song_data.json"), "{}").unwrap();
        assert!(!finished_package_exists(out, "A".into(), "B".into()));
        backup_finished_package(&dir, "A - B").unwrap();
        assert!(!dir.join("song_data.json.bak").exists());
        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    fn musica_pronta_ganha_copia_do_txt_e_do_json() {
        let base = fresh_dir("pkg_done");
        let out = base.to_string_lossy().to_string();
        let dir = base.join("A - B");
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join("A - B.txt"), "corrigido a mao").unwrap();
        std::fs::write(dir.join("song_data.json"), "{\"corrigido\":1}").unwrap();
        assert!(finished_package_exists(out, "A".into(), "B".into()));
        backup_finished_package(&dir, "A - B").unwrap();
        assert_eq!(std::fs::read_to_string(dir.join("A - B.txt.bak")).unwrap(), "corrigido a mao");
        assert_eq!(std::fs::read_to_string(dir.join("song_data.json.bak")).unwrap(), "{\"corrigido\":1}");
        // a limpeza de auxiliares não pode levar as cópias embora
        clean_song_extras(dir.to_string_lossy().to_string()).unwrap();
        assert!(dir.join("A - B.txt.bak").exists());
        assert!(dir.join("song_data.json.bak").exists());
        let _ = std::fs::remove_dir_all(&base);
    }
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

/// Metadados de um vídeo do YouTube SEM baixar nada: artista, título e -
/// principalmente - a DURAÇÃO, que é o que permite escolher o registro certo
/// entre as dezenas que o LRCLIB costuma ter para a mesma música.
/// Irmão do read_audio_tags (arquivo local); mesma promessa de nunca falhar
/// ruidosamente - devolve {} e a interface segue como antes.
/// `async` + tokio: um comando Tauri sem `async` roda na THREAD PRINCIPAL, a
/// mesma que desenha a janela - esperar o Python aqui congelava a interface
/// enquanto o YouTube respondia (segundos; um download de vídeo, bem mais).
#[tauri::command]
async fn fetch_video_info(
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

/// Mantém o yt-dlp em dia. Chamado ao abrir o app, em segundo plano.
///
/// O yt-dlp envelhece rápido - o YouTube muda e o download quebra até sair
/// versão nova, e a instalada não se atualiza sozinha. O script preserva o
/// CANAL instalado (estável ou teste): quem está no de teste está lá porque o
/// estável estava quebrado, e "atualizar para o último estável" seria um
/// downgrade que devolve o erro já resolvido.
#[tauri::command]
async fn update_ytdlp(app: tauri::AppHandle, lang: String) -> Result<serde_json::Value, String> {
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


/// Busca letra sincronizada (.lrc) na NetEase Cloud Music como fallback quando o LRCLIB
/// não encontrar a faixa. Usa script leve `fetch_netease_lyrics.py` (só urllib).
#[tauri::command]
async fn fetch_netease_lyrics(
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
async fn read_audio_tags(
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
/// ({cover,bg,video,errors}); a UI mostra o que veio e o que falhou.
/// `async` + tokio: um comando Tauri sem `async` roda na THREAD PRINCIPAL, a
/// mesma que desenha a janela - esperar o Python aqui congelava a interface
/// enquanto o YouTube respondia (segundos; um download de vídeo, bem mais).
#[tauri::command]
async fn fetch_package_assets(
    app: tauri::AppHandle,
    dir: String,
    title: String,
    artist: String,
    want: String,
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

#[tauri::command]
fn open_folder(path: String, lang: String) -> Result<(), String> {
    // Explorer no Windows, xdg-open no Linux (ver platform.rs).
    platform::open_folder_command(&path)
        .spawn()
        .map_err(|e| tr_err(&lang, "open_folder", &e))?;
    Ok(())
}

// O frontend só passa caminhos dos diálogos filtrados para JSON; a checagem
// impede que o webview use estes comandos para ler/gravar qualquer arquivo.
const QUEUE_FILE_MAX_BYTES: u64 = 5 * 1024 * 1024;

fn check_queue_path(path: &str) -> Result<(), String> {
    let is_json = std::path::Path::new(path)
        .extension()
        .is_some_and(|ext| ext.eq_ignore_ascii_case("json"));
    if is_json {
        Ok(())
    } else {
        Err(format!("O arquivo da fila precisa ter extensão .json (queue file must be .json): {path}"))
    }
}

#[tauri::command]
fn save_queue_file(path: String, contents: String) -> Result<(), String> {
    check_queue_path(&path)?;
    std::fs::write(&path, contents).map_err(|e| e.to_string())
}

#[tauri::command]
fn load_queue_file(path: String) -> Result<String, String> {
    check_queue_path(&path)?;
    let size = std::fs::metadata(&path).map_err(|e| e.to_string())?.len();
    if size > QUEUE_FILE_MAX_BYTES {
        return Err(format!("Arquivo da fila grande demais (queue file too large): {size} bytes, limite 5 MB"));
    }
    std::fs::read_to_string(&path).map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::amd_name_from_lspci;
    use super::amd_name_from_video_controllers;

    #[test]
    fn linhas_suspeitas_seguem_o_criterio_da_revisao() {
        let note = |beat: i64, text: &str, source: Option<&str>, score: Option<f64>, kind: &str| {
            uskmaker_core::Note {
                start_beat: beat,
                duration_beats: 2,
                pitch: 0,
                text: text.to_string(),
                note_type: kind.to_string(),
                source: source.map(str::to_string),
                score,
                singer: 0,
            }
        };
        let mut song: super::Song = serde_json::from_str(
            r#"{"title":"t","artist":"a","mp3_filename":"x.ogg","bpm":300.0,"gap_ms":1000,"notes":[],"phrase_breaks_after_index":[]}"#,
        )
        .unwrap();
        song.notes = vec![
            note(0, "Lá ", Some("ctc"), Some(0.01), ":"),       // linha 1: CTC ok
            note(4, "vai~", Some("ctc"), None, ":"),
            note(20, "um ", Some("interpolated"), None, ":"),   // linha 2: estimada
            note(24, "dois", Some("ctc"), None, ":"),
            note(40, "tres", Some("anchor"), Some(0.10), ":"),  // linha 3: âncora fraca
            note(60, "quatro", Some("confirmed"), None, ":"),   // linha 4: confirmada
            note(80, "cinco", Some("interpolated"), None, "F"), // linha 5: freestyle
        ];
        song.phrase_breaks_after_index = vec![1, 3, 4, 5, 5, 99];
        let (lines, total) = super::suspect_lines(&song);
        assert_eq!(total, 5);
        assert_eq!(
            lines,
            vec![
                super::SuspectLine { start_s: 1.0 + 20.0 * 0.05, text: "um dois".into() },
                super::SuspectLine { start_s: 1.0 + 40.0 * 0.05, text: "tres".into() },
            ]
        );
    }

    #[test]
    fn nome_amd_vem_dos_colchetes_do_lspci() {
        let line = r#"2d:00.0 "VGA compatible controller" "Advanced Micro Devices, Inc. [AMD/ATI]" "Navi 32 [Radeon RX 7700 XT / 7800 XT]" -rc8 -p00 "ASUSTeK Computer Inc." "Device 05fd""#;
        assert_eq!(amd_name_from_lspci(line).as_deref(), Some("AMD Radeon RX 7700 XT / 7800 XT"));
    }

    #[test]
    fn nome_amd_sem_colchetes_usa_o_campo_inteiro() {
        let line = r#"06:00.0 "Display controller" "Advanced Micro Devices, Inc. [AMD/ATI]" "Raphael" -rc6"#;
        assert_eq!(amd_name_from_lspci(line).as_deref(), Some("AMD Raphael"));
    }

    #[test]
    fn saida_vazia_do_lspci_nao_inventa_nome() {
        assert_eq!(amd_name_from_lspci(""), None);
    }

    #[test]
    fn windows_pega_a_radeon_dedicada() {
        // saída real do Win32_VideoController numa RX 6800 XT (25/11/2026)
        assert_eq!(
            amd_name_from_video_controllers("AMD Radeon RX 6800 XT\r\n").as_deref(),
            Some("AMD Radeon RX 6800 XT")
        );
        // integrada listada antes da dedicada: fica a dedicada
        let both = "AMD Radeon(TM) Graphics\r\nAMD Radeon RX 7800 XT\r\n";
        assert_eq!(amd_name_from_video_controllers(both).as_deref(), Some("AMD Radeon RX 7800 XT"));
        assert_eq!(
            amd_name_from_video_controllers("AMD Radeon AI PRO R9700\n").as_deref(),
            Some("AMD Radeon AI PRO R9700")
        );
    }

    #[test]
    fn windows_ignora_so_integrada_ou_nada() {
        // só a integrada: o setup deixa em CPU, então não é "GPU" no chip
        assert_eq!(amd_name_from_video_controllers("AMD Radeon(TM) Graphics\r\n"), None);
        assert_eq!(amd_name_from_video_controllers("AMD Radeon 780M Graphics"), None);
        assert_eq!(amd_name_from_video_controllers(""), None);
    }

    #[test]
    fn fila_so_aceita_json() {
        use super::{load_queue_file, save_queue_file};
        let dir = std::env::temp_dir().join(format!("uskmaker-queue-test-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let p = |name: &str| dir.join(name).to_string_lossy().into_owned();

        // Extensão errada: recusa sem tocar no disco.
        assert!(save_queue_file(p("fila.txt"), "[]".into()).is_err());
        assert!(!dir.join("fila.txt").exists());
        assert!(save_queue_file(p("fila"), "[]".into()).is_err());
        assert!(load_queue_file(p("fila.json.exe")).is_err());

        // .json em qualquer caixa passa e faz ida e volta.
        save_queue_file(p("fila.JSON"), "[1]".into()).unwrap();
        assert_eq!(load_queue_file(p("fila.JSON")).unwrap(), "[1]");

        // Acima de 5 MB a leitura é recusada.
        std::fs::write(dir.join("grande.json"), vec![b' '; 5 * 1024 * 1024 + 1]).unwrap();
        assert!(load_queue_file(p("grande.json")).is_err());

        std::fs::remove_dir_all(&dir).unwrap();
    }
}

fn main() {
    let app = tauri::Builder::default()
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_clipboard_manager::init())
        .plugin(tauri_plugin_http::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .manage(PipelineState::default())
        .manage(midi::MidiState::default())
        .invoke_handler(tauri::generate_handler![
            midi::midi_start,
            midi::midi_stop,
            run_pipeline,
            open_folder,
            save_queue_file,
            load_queue_file,
            clean_song_extras,
            read_audio_tags,
            analyze_package,
            scan_library,
            fetch_package_assets,
            load_song,
            save_song,
            export_song_midi,
            cancel_pipeline,
            check_environment,
            torch_cuda_available,
            regenerate_video,
            repitch_song,
            realign_song,
            fetch_video_info,
            update_ytdlp,
            fetch_netease_lyrics,
            save_approved_lyrics,
            load_approved_lyrics,
            finished_package_exists,
            setup_environment
        ])
        .build(tauri::generate_context!())
        .expect("erro ao construir a aplicação Tauri");

    app.run(|app_handle, event| {
        // Ao fechar o app, mata o sidecar persistente para não deixar um
        // Python órfão segurando ~GBs de VRAM com os modelos carregados.
        if let tauri::RunEvent::ExitRequested { .. } = event {
            let state = app_handle.state::<PipelineState>();
            let pid = state.child_pid.lock().ok().and_then(|g| *g);
            if let Some(pid) = pid {
                let _ = platform::kill_tree_command(pid).output();
            }
        }
    });
}

