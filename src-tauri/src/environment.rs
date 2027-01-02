//! Checagem e setup do ambiente de IA (comandos `check_environment`,
//! `torch_cuda_available` e `setup_environment`), extraídos de main.rs.

use serde::Serialize;
use std::fs::File;
use std::path::{Path, PathBuf};
use tauri::Window;
use tokio::process::Command;
use tokio::sync::watch;
#[cfg(windows)]
use tokio::time::Duration;

#[cfg(windows)]
use crate::platform::CREATE_NO_WINDOW;
use crate::{platform, resolve_ffmpeg, resolve_setup_script, resolve_sidecar, tail_file_and_emit, tr, tr_err};

// ---------------------------------------------------------------------------
// Checagem de ambiente (UX): roda na abertura do app para o usuário descobrir
// problemas de instalação ANTES de gastar minutos numa geração que vai falhar.
// ---------------------------------------------------------------------------

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct EnvCheck {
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
    // DLLs do Visual C++ (Windows): a Microsoft Store reprovou a v2.15.2 em
    // 29/12/2026 com o mesmo `libtorchaudio.pyd (or one of its dependencies)`
    // de 23/12 e o banner "ambiente pronto": um venv criado antes da etapa 6b2
    // do setup passava no find_spec e só quebrava na geração. Procura onde o
    // setup as põe (System32, ao lado do python.exe base, ou nas pastas do
    // torch/torchaudio/onnxruntime) sem importar nada.
    const PROBE: &str = r#"import importlib.util as u,os,sys
mods=['whisperx','demucs','librosa','mutagen','swift_f0','yt_dlp']
missing=[m for m in mods if u.find_spec(m) is None]
if os.name=='nt':
    dirs=[os.path.join(os.environ.get('WINDIR',r'C:\Windows'),'System32'),sys.base_prefix]
    for m,sub in (('torch','lib'),('torchaudio','lib'),('onnxruntime','capi')):
        s=u.find_spec(m)
        if s and s.submodule_search_locations:
            dirs+=[os.path.join(p,sub) for p in s.submodule_search_locations]
    missing+=[d for d in ('vcomp140.dll','msvcp140.dll','msvcp140_1.dll')
              if not any(os.path.isfile(os.path.join(x,d)) for x in dirs)]
print(','.join(missing))
sys.exit(1 if missing else 0)"#;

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
pub async fn check_environment(app: tauri::AppHandle, lang: String) -> Result<EnvCheck, String> {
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
pub async fn torch_cuda_available(app: tauri::AppHandle, lang: String) -> Result<bool, String> {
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

/// Setup in-app do ambiente de IA: roda o script de setup da plataforma
/// (setup-sidecar.ps1 / setup-sidecar.sh) em modo NÃO interativo e transmite o progresso para a UI via evento
/// "setup-log". Substitui o passo manual de "clicar com o direito no .ps1"
/// (que segue disponível como fallback). O script baixa o uv, cria o venv com
/// Python 3.12, baixa o ffmpeg embutido e instala as dependências.
#[tauri::command]
pub async fn setup_environment(app: tauri::AppHandle, window: Window, lang: String) -> Result<(), String> {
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

/// Language picked in the first window of the Windows installer, which leaves
/// it next to the program (see nsis-hooks.nsh). The interface uses it at the
/// first start only; without the file it follows the system language.
#[tauri::command]
pub fn installer_language() -> Option<&'static str> {
    let file = std::env::current_exe().ok()?.with_file_name("installer-language.txt");
    language_from_id(&std::fs::read_to_string(file).ok()?)
}

/// Windows language id, as NSIS writes it. The low 10 bits are the language
/// without the country (1046 = Portuguese, Brazil; 2070 = Portugal).
fn language_from_id(id: &str) -> Option<&'static str> {
    match id.trim().parse::<u32>().ok()? & 0x3ff {
        0x09 => Some("en"),
        0x0a => Some("es"),
        0x15 => Some("pl"),
        0x16 => Some("pt"),
        _ => None,
    }
}

#[cfg(test)]
mod tests {
    use super::{amd_name_from_lspci, amd_name_from_video_controllers, language_from_id};

    #[test]
    fn installer_language_ids() {
        assert_eq!(language_from_id("1033"), Some("en"));
        assert_eq!(language_from_id("1034"), Some("es"));
        assert_eq!(language_from_id("3082"), Some("es"));
        assert_eq!(language_from_id("1045\r\n"), Some("pl"));
        assert_eq!(language_from_id("1046"), Some("pt"));
        assert_eq!(language_from_id("2070"), Some("pt"));
        assert_eq!(language_from_id("1031"), None);
        assert_eq!(language_from_id(""), None);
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
}
