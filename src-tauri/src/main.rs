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
mod environment;
mod tools;
mod approved_lyrics;
mod backups;
mod package;
mod ultrastar;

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

/// Polish error messages. A key without a translation falls back to English.
fn tr_pl(key: &str) -> Option<&'static str> {
    Some(match key {
        "res_dir" => "Nie udało się znaleźć folderu zasobów programu.",
        "code_missing" => "Brak kodu silnika AI w zasobach programu (zainstaluj USKMaker ponownie).",
        "localappdata" => "Nie udało się znaleźć folderu danych użytkownika (brak ustawienia LOCALAPPDATA w Windows lub HOME w Linux).",
        "env_not_setup" => "Środowisko AI nie jest jeszcze zainstalowane.\n\nUruchom raz skrypt '{script}' (w folderze instalacji USKMaker), aby zainstalować potrzebne składniki. Oczekiwana lokalizacja: {venv}",
        "server_start" => "Błąd uruchamiania silnika AI działającego w tle: {err}",
        "server_stdin" => "Nie udało się połączyć z wejściem (stdin) silnika AI.",
        "server_send" => "Błąd wysyłania zadania do silnika AI: {err}",
        "save_backup_failed" => "Nie udało się zrobić kopii zapasowej '{path}': {err}\nNic nie zostało zmienione na dysku.",
        "restore_failed" => "Nie udało się przywrócić kopii ('{path}'): {err}",
        "backup_failed" => "Ta piosenka ma już gotową paczkę, a nie udało się zrobić kopii zapasowej pliku '{path}': {err}\nNic nie zostało nadpisane. Jeśli plik jest otwarty w innym programie, zamknij go i spróbuj ponownie.",
        "outdir_create" => "Błąd tworzenia folderu zapisu '{path}': {err}",
        "write_lyrics" => "Błąd zapisu pliku z tekstem: {err}",
        "write_synced" => "Błąd zapisu tekstu z czasami: {err}",
        "need_source" => "Podaj link YouTube lub plik dźwiękowy z komputera.",
        "job_serialize" => "Błąd przygotowania danych zadania: {err}",
        "server_died" => "Silnik AI nieoczekiwanie zakończył działanie przed końcem pracy. Zobacz log w '{log}'.",
        "pipeline_fail" => "Nie udało się utworzyć paczki: {err}\n(pełny log w '{log}' oraz w 'pipeline_debug.log').",
        "read_json" => "Błąd odczytu pośredniego pliku JSON '{path}': {err}",
        "write_txt_final" => "Błąd zapisu końcowego pliku .txt: {err}",
        "cancel_fail" => "Błąd przerywania procesu: {err}",
        "no_song_json" => "Nie znaleziono 'song_data.json' w '{path}'. Wybierz folder paczki utworzonej przez USKMaker (ten sam, który był folderem zapisu).",
        "read_file" => "Błąd odczytu '{path}': {err}",
        "json_serialize" => "Błąd przygotowania pliku song_data.json: {err}",
        "overlap_warning" => "Nuty {a} (kończy się na beacie {aend}) i {b} (zaczyna się na beacie {bstart}) nakładają się",
        "write_file" => "Błąd zapisu '{path}': {err}",
        "write_txt_path" => "Błąd zapisu '{path}': {err}",
        "open_folder" => "Błąd otwierania folderu: {err}",
        "setup_spawn" => "Błąd uruchamiania instalacji: {err}",
        "setup_failed" => "Instalacja nie powiodła się. Zobacz log w '{log}'.",
        "read_tags" => "Błąd odczytu tagów pliku: {err}",
        "fetch_assets" => "Błąd pobierania materiałów: {err}",
        "fetch_assets_failed" => "Nie udało się pobrać materiałów (czy środowisko AI jest zainstalowane?): {err}",
        "deps_missing" => "Środowisko AI jest niekompletne: brakuje bibliotek {mods} (instalacja nie została dokończona). Uruchom ponownie „Zainstaluj środowisko AI”.",
        "us_not_game" => "Ten program to nie UltraStar Deluxe 2026.12.1 lub nowsze: {path}\nZaktualizuj grę albo wskaż inną w Opcje > Zaawansowane.",
        "us_no_song" => "W tym folderze nie ma pliku .txt piosenki: {path}",
        "us_start" => "Błąd uruchamiania UltraStar Deluxe: {err}",
        _ => return None,
    })
}

/// Spanish error messages. A key without a translation falls back to English.
fn tr_es(key: &str) -> Option<&'static str> {
    Some(match key {
        "res_dir" => "No se pudo localizar la carpeta de recursos de la aplicación.",
        "code_missing" => "No se encontró el código del motor de IA en los recursos de la aplicación (reinstala USKMaker).",
        "localappdata" => "No se pudo localizar la carpeta de datos del usuario (LOCALAPPDATA en Windows o HOME en Linux no está definida).",
        "env_not_setup" => "El entorno de IA aún no está configurado.\n\nEjecuta una vez el script '{script}' (en la carpeta de instalación de USKMaker) para instalar las dependencias. Ubicación esperada: {venv}",
        "server_start" => "Error al iniciar el motor de IA en segundo plano: {err}",
        "server_stdin" => "No se pudo conectar con la entrada (stdin) del motor de IA.",
        "server_send" => "Error al enviar el trabajo al motor de IA: {err}",
        "save_backup_failed" => "No se pudo crear la copia de seguridad de '{path}': {err}\nNo se ha modificado nada en el disco.",
        "restore_failed" => "No se pudo restaurar la copia ('{path}'): {err}",
        "backup_failed" => "La canción ya tiene un paquete generado y no se pudo crear la copia de seguridad de '{path}': {err}\nNo se ha sobrescrito nada. Si otro programa tiene el archivo abierto, ciérralo e inténtalo de nuevo.",
        "outdir_create" => "Error al crear la carpeta de salida '{path}': {err}",
        "write_lyrics" => "Error al guardar el archivo de letra: {err}",
        "write_synced" => "Error al guardar la letra sincronizada: {err}",
        "need_source" => "Indica un enlace de YouTube o un archivo de audio local.",
        "job_serialize" => "Error al preparar los datos del trabajo: {err}",
        "server_died" => "El motor de IA se cerró inesperadamente antes de terminar. Consulta el registro en '{log}'.",
        "pipeline_fail" => "No se pudo generar el paquete: {err}\n(registro completo en '{log}' y en 'pipeline_debug.log').",
        "read_json" => "Error al leer el JSON intermedio '{path}': {err}",
        "write_txt_final" => "Error al escribir el archivo .txt final: {err}",
        "cancel_fail" => "Error al cancelar el proceso: {err}",
        "no_song_json" => "No se encontró 'song_data.json' en '{path}'. Selecciona la carpeta de un paquete generado por USKMaker (la misma que elegiste como salida).",
        "read_file" => "Error al leer '{path}': {err}",
        "json_serialize" => "Error al preparar song_data.json: {err}",
        "overlap_warning" => "Solapamiento entre la nota {a} (termina en el beat {aend}) y la nota {b} (empieza en el beat {bstart})",
        "write_file" => "Error al guardar '{path}': {err}",
        "write_txt_path" => "Error al escribir '{path}': {err}",
        "open_folder" => "Error al abrir la carpeta: {err}",
        "setup_spawn" => "Error al iniciar la configuración: {err}",
        "setup_failed" => "La configuración falló. Consulta el registro en '{log}'.",
        "read_tags" => "Error al leer las etiquetas del archivo: {err}",
        "fetch_assets" => "Error al descargar los complementos: {err}",
        "fetch_assets_failed" => "No se pudieron descargar los complementos (¿está configurado el entorno de IA?): {err}",
        "deps_missing" => "El entorno de IA está incompleto: faltan las bibliotecas {mods} (la instalación no terminó). Vuelve a ejecutar 'Configurar entorno de IA'.",
        "us_not_game" => "Este programa no es UltraStar Deluxe 2026.12.1 o posterior: {path}\nActualiza el juego o elige otro en Opciones > Avanzado.",
        "us_no_song" => "No hay ningún archivo .txt de canción en esta carpeta: {path}",
        "us_start" => "Error al abrir UltraStar Deluxe: {err}",
        _ => return None,
    })
}

/// Traduz as mensagens de erro que chegam à interface. O Rust não passa pelo
/// i18n do frontend (i18n.tsx), então os templates PT/EN moram aqui. Os
/// placeholders `{path}`/`{err}`/`{venv}`/`{log}`/`{script}` são preenchidos com
/// `.replace()` no ponto de uso. `lang` vem do frontend ("pt", "en", "es" ou "pl").
fn tr(lang: &str, key: &str) -> &'static str {
    if lang == "pl" {
        if let Some(msg) = tr_pl(key) {
            return msg;
        }
    }
    if lang == "es" {
        if let Some(msg) = tr_es(key) {
            return msg;
        }
    }
    let en = lang != "pt";
    match key {
        "res_dir" => if en { "Could not locate the app's resources folder." } else { "Não foi possível localizar a pasta de resources do app." },
        "code_missing" => if en { "Sidecar code not found in the app resources (reinstall USKMaker)." } else { "Código do sidecar não encontrado nos resources do app (reinstale o USKMaker)." },
        "localappdata" => if en { "Couldn't locate the user data folder (LOCALAPPDATA on Windows, HOME on Linux is not set)." } else { "Não foi possível localizar a pasta de dados do usuário (LOCALAPPDATA no Windows, HOME no Linux não está definida)." },
        "env_not_setup" => if en { "The AI environment isn't set up yet.\n\nRun the '{script}' script (in the USKMaker install folder) once to install the dependencies. Expected at: {venv}" } else { "O ambiente de IA ainda não foi configurado.\n\nExecute o script '{script}' (na pasta de instalação do USKMaker) uma única vez para instalar as dependências. Esperado em: {venv}" },
        "server_start" => if en { "Error starting the persistent sidecar: {err}" } else { "Erro ao iniciar o sidecar persistente: {err}" },
        "server_stdin" => if en { "Couldn't get the sidecar's stdin." } else { "Não consegui obter a stdin do sidecar." },
        "server_send" => if en { "Error sending the job to the sidecar: {err}" } else { "Erro ao enviar job ao sidecar: {err}" },
        "save_backup_failed" => if en { "The backup copy of '{path}' could not be made: {err}\nNothing was changed on disk." } else { "Não consegui fazer a cópia de segurança de '{path}': {err}\nNada foi alterado no disco." },
        "restore_failed" => if en { "The backup could not be restored ('{path}'): {err}" } else { "Não consegui restaurar a cópia ('{path}'): {err}" },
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
        "us_not_game" => if en { "This program is not UltraStar Deluxe 2026.12.1 or later: {path}\nUpdate the game or choose another one in Options > Advanced." } else { "Este programa não é o UltraStar Deluxe 2026.12.1 ou mais novo: {path}\nAtualize o jogo ou escolha outro em Opções > Avançado." },
        "us_no_song" => if en { "No song .txt in this folder: {path}" } else { "Nenhum .txt de música nesta pasta: {path}" },
        "us_start" => if en { "Error starting UltraStar Deluxe: {err}" } else { "Erro ao abrir o UltraStar Deluxe: {err}" },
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
    /// formato de dueto (#P1/#P2, blocos P1/P2). Opt-in.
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
    /// Aviso de idioma da auto-transcrição (D3), do `lang_warning` do
    /// song_data.json (o `Song` do rust-core não guarda esse campo).
    lang_warning: Option<LangWarning>,
}

#[derive(Debug, Serialize, Deserialize, Clone, PartialEq)]
struct LangWarning {
    chosen: String,
    detected: String,
    pct: f64,
}

/// `lang_warning` do song_data.json; ausente, nulo ou malformado = sem aviso.
fn lang_warning_from_json(text: &str) -> Option<LangWarning> {
    let v: serde_json::Value = serde_json::from_str(text).ok()?;
    serde_json::from_value(v.get("lang_warning")?.clone()).ok()
}

#[cfg(test)]
mod lang_warning_tests {
    use super::*;

    #[test]
    fn le_o_aviso_e_ignora_ausente_ou_nulo() {
        let w = lang_warning_from_json(
            r#"{"title":"x","lang_warning":{"chosen":"pt","detected":"en","pct":81}}"#,
        );
        assert_eq!(w.map(|w| (w.chosen, w.detected, w.pct)), Some(("pt".into(), "en".into(), 81.0)));
        assert_eq!(lang_warning_from_json(r#"{"title":"x","lang_warning":null}"#), None);
        assert_eq!(lang_warning_from_json(r#"{"title":"x"}"#), None);
    }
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
    backups::backup_song(&out_dir, &out_dir.join(format!("{package_folder}.txt")))
        .map_err(|e| backups::backup_error(lang, "backup_failed", e))?;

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
        let fallback = match lang {
            "pl" => "nieznany błąd silnika AI",
            "es" => "error desconocido en el motor de IA",
            "en" => "unknown sidecar error",
            _ => "erro desconhecido no sidecar",
        };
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
    let lang_warning = std::fs::read_to_string(&json_path)
        .ok()
        .and_then(|s| lang_warning_from_json(&s));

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
        lang_warning,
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
    use super::backups::backup_song;
    use super::{finished_package_exists, finished_txt_path};
    use super::package::clean_song_extras;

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
        assert_eq!(backup_song(&dir, &dir.join("A - B.txt")).unwrap(), None);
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
        let copy = backup_song(&dir, &dir.join("A - B.txt")).unwrap().unwrap();
        let json_copy = copy.replace("A - B.txt", "song_data.json");
        assert_eq!(std::fs::read_to_string(dir.join(&copy)).unwrap(), "corrigido a mao");
        assert_eq!(std::fs::read_to_string(dir.join(&json_copy)).unwrap(), "{\"corrigido\":1}");
        // a limpeza de auxiliares não pode levar as cópias embora
        clean_song_extras(dir.to_string_lossy().to_string()).unwrap();
        assert!(dir.join(&copy).exists());
        assert!(dir.join(&json_copy).exists());
        let _ = std::fs::remove_dir_all(&base);
    }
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
                break_beat: None,
                lang: None,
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
            package::clean_song_extras,
            tools::read_audio_tags,
            package::analyze_package,
            package::scan_library,
            tools::fetch_package_assets,
            tools::search_covers,
            tools::apply_cover,
            tools::cover_from_video,
            tools::open_image_search,
            tools::open_lyrics_search,
            ultrastar::find_ultrastar,
            ultrastar::test_song,
            package::load_song,
            package::save_song,
            backups::list_song_backups,
            backups::restore_song_backup,
            package::export_song_midi,
            package::export_song_usdb,
            cancel_pipeline,
            environment::check_environment,
            environment::torch_cuda_available,
            environment::installer_language,
            tools::regenerate_video,
            tools::repitch_song,
            tools::voice_curve,
            tools::realign_song,
            tools::fetch_video_info,
            tools::open_youtube_video,
            tools::update_ytdlp,
            tools::check_ai_updates,
            tools::fetch_netease_lyrics,
            tools::fetch_youtube_subs,
            approved_lyrics::save_approved_lyrics,
            approved_lyrics::load_approved_lyrics,
            finished_package_exists,
            environment::setup_environment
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

