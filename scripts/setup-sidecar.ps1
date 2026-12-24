# USKMaker - AI environment setup (run this once after installing the app)
#
# It can be started in two ways:
#   - from the "Configure AI environment" BUTTON inside the app (passes -Unattended);
#   - by hand: right-click > "Run with PowerShell", or
#     powershell -ExecutionPolicy Bypass -File .\setup-sidecar.ps1
#
# What it does (Python does NOT need to be installed - uv handles that):
#   1. Downloads uv (Astral's Python/package manager) into bin
#   2. Detects the GPU to choose the torch build: NVIDIA (nvidia-smi) -> CUDA,
#      AMD Radeon RX 6000/7000/9000 (Win32_VideoController) -> ROCm, else CPU
#   3. Creates the venv in %LOCALAPPDATA%\USKMaker\venv with Python 3.12 (uv
#      downloads a managed Python if 3.12 is not on the machine)
#   4. Downloads a bundled ffmpeg (with libvorbis) into %LOCALAPPDATA%\USKMaker\bin
#   5. Installs the pipeline dependencies (torch + requirements) via uv
#   6. Validates the installation
#
# Everything lives in %LOCALAPPDATA%\USKMaker (outside Program Files, which is
# read-only for ordinary users).

param([switch]$Unattended)

$ErrorActionPreference = "Stop"

function Write-Step($msg)  { Write-Host "`n==> $msg" -ForegroundColor Cyan }
function Write-Ok($msg)    { Write-Host "    [OK] $msg" -ForegroundColor Green }
function Write-Warn2($msg) { Write-Host "    [WARNING] $msg" -ForegroundColor Yellow }
function Pause-IfInteractive { if (-not $Unattended) { Read-Host "`nPress Enter to exit" } }
function Fail($msg)        { Write-Host "`n[ERROR] $msg" -ForegroundColor Red; Pause-IfInteractive; exit 1 }

Write-Host "=============================================" -ForegroundColor Cyan
Write-Host " USKMaker - AI environment setup " -ForegroundColor Cyan
Write-Host "=============================================" -ForegroundColor Cyan

$uskDir = Join-Path $env:LOCALAPPDATA "USKMaker"
$binDir = Join-Path $uskDir "bin"
$venvDir = Join-Path $uskDir "venv"
$venvPython = Join-Path $venvDir "Scripts\python.exe"

# ---------------------------------------------------------------------------
# 1. Locate the sidecar code (installed alongside the app, as a resource)
# ---------------------------------------------------------------------------
Write-Step "Locating the sidecar code"

# This script lives in .../scripts/ and python-sidecar is its SIBLING folder
# (when shipped through the Tauri installer, both sit under resources/_up_/).
#
# IMPORTANT: when the app starts the setup, it passes this script's path in
# "extended-length" form (\\?\C:\...) - that is what Tauri's resource_dir()
# returns on Windows. That prefix BREAKS Split-Path/Join-Path on Windows
# PowerShell 5.1 ("Cannot find drive..." / "the 'drive' argument value is
# null"). We normalise it away before doing any path arithmetic.
$scriptFullPath = if ($PSCommandPath) { $PSCommandPath } else { $MyInvocation.MyCommand.Path }
if ($scriptFullPath) {
    if ($scriptFullPath.StartsWith('\\?\UNC\')) {
        $scriptFullPath = '\\' + $scriptFullPath.Substring(8)
    } elseif ($scriptFullPath.StartsWith('\\?\')) {
        $scriptFullPath = $scriptFullPath.Substring(4)
    }
}
$scriptDir  = Split-Path -Parent $scriptFullPath
$candidatesLocal = @(
    (Join-Path (Split-Path -Parent $scriptDir) "python-sidecar"),  # sibling (installed)
    (Join-Path $scriptDir "python-sidecar")                         # child (fallback)
)
$sidecarDir = $candidatesLocal | Where-Object { Test-Path (Join-Path $_ "requirements.txt") } | Select-Object -First 1

if (-not $sidecarDir) {
    $candidates = @(
        (Join-Path $env:LOCALAPPDATA "Programs\uskmaker\python-sidecar"),
        (Join-Path ${env:ProgramFiles} "uskmaker\python-sidecar")
    )
    $sidecarDir = $candidates | Where-Object { Test-Path (Join-Path $_ "requirements.txt") } | Select-Object -First 1
    if (-not $sidecarDir) {
        Fail "Could not find the python-sidecar folder. Run this script from the USKMaker installation folder."
    }
}
Write-Ok "Sidecar at: $sidecarDir"

# Resolved once, here, because $sidecarDir has just been proven to contain it
# (that is how it was chosen). Both install steps below feed this same file to
# uv - one as the requirement list, one as the version ceiling - and computing
# it inline in each command made those calls awkward to test.
$reqFile = Join-Path $sidecarDir "requirements.txt"

# NOTE: until 2026-07-16 this script required Git here, because whisperx was
# installed from "git+https://...". It now comes from PyPI (see
# requirements.txt), so the setup no longer depends on Git at all.

New-Item -ItemType Directory -Force -Path $binDir | Out-Null

# ---------------------------------------------------------------------------
# 2. Download uv (needs no pre-existing Python - it installs Python 3.12 itself)
# ---------------------------------------------------------------------------
Write-Step "Setting up uv (Python/package manager)"

$uvExe = Join-Path $binDir "uv.exe"
if (Test-Path $uvExe) {
    Write-Ok "uv already exists in $binDir"
} else {
    try {
        $uvZipUrl   = "https://github.com/astral-sh/uv/releases/latest/download/uv-x86_64-pc-windows-msvc.zip"
        $uvZip      = Join-Path $env:TEMP "uskmaker-uv.zip"
        $uvExtract  = Join-Path $env:TEMP "uskmaker-uv-extract"
        Write-Host "    Downloading uv..."
        Invoke-WebRequest -Uri $uvZipUrl -OutFile $uvZip -UseBasicParsing
        if (Test-Path $uvExtract) { Remove-Item -Recurse -Force $uvExtract }
        Expand-Archive -Path $uvZip -DestinationPath $uvExtract -Force
        $srcUv = Get-ChildItem -Path $uvExtract -Recurse -Filter "uv.exe" | Select-Object -First 1
        if (-not $srcUv) { throw "uv.exe was not found inside the downloaded zip." }
        Copy-Item $srcUv.FullName $uvExe -Force
        Remove-Item $uvZip -Force -ErrorAction SilentlyContinue
        Remove-Item -Recurse -Force $uvExtract -ErrorAction SilentlyContinue
        Write-Ok "uv installed in $binDir"
    } catch {
        Fail "Failed to download uv: $($_.Exception.Message)"
    }
}

# ---------------------------------------------------------------------------
# 3. Detect the NVIDIA GPU (picks the torch build: CUDA cu128, cu126 or CPU)
# ---------------------------------------------------------------------------
#
# KNOWING THERE IS an NVIDIA GPU IS NOT ENOUGH - the torch build has to contain
# the kernels for that GPU's GENERATION. Each CUDA build covers a set of
# "compute capabilities" (sm_XX), and a card NEWER than the build simply has no
# code to run.
#
# REAL BUG (reported by an RTX 5080 user, 2026-09-02): Blackwell (the RTX 50
# series, sm_120) only got kernels from CUDA 12.8 onwards. With the fixed cu126
# this script used to install, the user downloaded 2.5 GB of CUDA and the
# pipeline fell back to the CPU anyway - and resolve_device in main.py, which
# compares the real capability against torch.cuda.get_arch_list(), did the
# RIGHT thing (fall back to CPU instead of blowing up with "no kernel image is
# available"), but nobody could understand why the new card went unused.
#
# `nvidia-smi --query-gpu=compute_cap` returns the capability directly (e.g.
# "12.0"), with no guesswork based on the card's marketing name - marketing
# names are not a reliable guide to generation.
#
# The rule is DELIBERATELY CONSERVATIVE: only 12.0 and above switches to cu128.
# An older card follows exactly the same path as before, so this fix cannot
# regress anyone who was already working.
Write-Step "Detecting the GPU"

$hasNvidia = $false
try {
    $null = & nvidia-smi 2>$null
    if ($LASTEXITCODE -eq 0) { $hasNvidia = $true }
} catch { }

# ---------------------------------------------------------------------------
# 3b. No NVIDIA: an AMD Radeon gets torch with ROCm (AMD's Windows builds)
# ---------------------------------------------------------------------------
# The ROCm build of torch presents the AMD card to the code as "cuda" (as on
# Linux: torch.cuda.is_available() is True), so resolve_device in main.py
# needs nothing AMD-specific to put Demucs, the alignment and the lead-vocal
# rescue on the GPU. What it needs is the RIGHT wheel: AMD publishes Windows
# PyTorch builds PER GPU FAMILY ("TheRock" nightlies, rocm.nightlies.amd.com).
# AMD's official Windows release covers only RDNA3/RDNA4 and does not even see
# an RX 6000; the gfx103X-dgpu build does.
#
# MEASURED (2026-11-25, RX 6800 XT, same 5-min song, CPU torch vs this build):
#   Demucs 2 min 36 s -> 26 s; CTC alignment 1 min 33 s -> 9 s; lead-vocal
#   rescue (MelBand Roformer) 40+ min (estimated) -> 1 min 32 s; Whisper on 90 s of
#   audio 112 s -> 12.4 s (with the CTranslate2 ROCm build, step 6c).
#
# The family comes from the MARKETING NAME: RX 6xxx = RDNA2 (gfx1030-1034),
# RX 7xxx = RDNA3 (gfx1100-1102), RX 9xxx = RDNA4 (gfx1200/1201). Windows has
# no rocminfo before ROCm exists, and for these three series the name is
# unambiguous. Integrated Radeon graphics ("AMD Radeon(TM) Graphics", 780M)
# stay on the CPU path, as before. USKMAKER_ROCM_FAMILY=<family> forces a
# family (e.g. gfx1151 for Strix Halo); USKMAKER_ROCM_FAMILY=cpu forces CPU.
function Get-RocmFamily([string]$gpuName) {
    if ($gpuName -match 'Radeon RX 6\d{3}') { return 'gfx103X-dgpu' }
    if ($gpuName -match 'Radeon (RX 7\d{3}|PRO W7\d{3})') { return 'gfx110X-all' }
    if ($gpuName -match 'Radeon (RX 9\d{3}|AI PRO R9\d{3})') { return 'gfx120X-all' }
    return $null
}

$rocmIndexBase = "https://rocm.nightlies.amd.com/v2-staging"
$amdGpuName = $null
$rocmFamily = $null
if (-not $hasNvidia) {
    try {
        $amdGpuName = Get-CimInstance Win32_VideoController -ErrorAction Stop |
            Where-Object { $_.PNPDeviceID -like 'PCI\VEN_1002*' -and $_.Name -match 'Radeon (RX|PRO|AI PRO) ' } |
            Select-Object -ExpandProperty Name -First 1
    } catch {
        # sem a lista de placas o setup segue pelo caminho da CPU
        Write-Verbose "falha ao consultar Win32_VideoController: $_"
    }
    if ($amdGpuName) { $rocmFamily = Get-RocmFamily $amdGpuName }
    if ($env:USKMAKER_ROCM_FAMILY) {
        $rocmFamily = if ($env:USKMAKER_ROCM_FAMILY -eq 'cpu') { $null } else { $env:USKMAKER_ROCM_FAMILY }
    }
}
$isAmd = [bool]$rocmFamily

if ($hasNvidia) {
    # The card's capability. An old driver may not know the compute_cap field;
    # in that case $computeCap stays empty and we fall back to the previous
    # cu126 - the historical, safe behaviour.
    $computeCap = ""
    try {
        $capRaw = & nvidia-smi --query-gpu=compute_cap --format=csv,noheader 2>$null
        if ($LASTEXITCODE -eq 0 -and $capRaw) {
            $computeCap = ($capRaw | Select-Object -First 1).ToString().Trim()
        }
    } catch { }

    $capNumber = 0.0
    if ($computeCap -match '^\d+(\.\d+)?$') {
        $capNumber = [double]::Parse($computeCap, [System.Globalization.CultureInfo]::InvariantCulture)
    }

    if ($capNumber -ge 12.0) {
        Write-Ok "NVIDIA Blackwell GPU or newer detected (compute $computeCap) - torch with CUDA (cu128)."
        $torchIndex = "https://download.pytorch.org/whl/cu128"
    } elseif ($capNumber -gt 0) {
        Write-Ok "NVIDIA GPU detected (compute $computeCap) - torch with CUDA (cu126)."
        $torchIndex = "https://download.pytorch.org/whl/cu126"
    } else {
        Write-Warn2 "NVIDIA GPU detected, but the compute capability could not be read - using cu126 (default)."
        $torchIndex = "https://download.pytorch.org/whl/cu126"
    }
} elseif ($isAmd) {
    $gpuLabel = if ($amdGpuName) { $amdGpuName } else { "AMD GPU" }
    Write-Ok "$gpuLabel detected - torch with ROCm ($rocmFamily, AMD nightly build)."
    $torchIndex = "$rocmIndexBase/$rocmFamily"
    # torch ROCm (libomp140) and the CTranslate2 ROCm build (libiomp5md) each
    # bring an OpenMP runtime, and Intel's aborts when it finds the other one
    # ("OMP: Error #15"). The pipeline sets this itself (main.py); this is
    # for the python processes THIS script starts (step 6c and validation).
    $env:KMP_DUPLICATE_LIB_OK = "TRUE"
} else {
    if ($amdGpuName) {
        Write-Warn2 "$amdGpuName detected, but there is no ROCm torch for it on Windows yet - CPU torch."
    }
    Write-Warn2 "No NVIDIA GPU detected - CPU torch (it works, but ~10 min per song)."
    $torchIndex = "https://download.pytorch.org/whl/cpu"
}

# The label shown to the user comes from the CHOSEN INDEX above, not from fixed
# text. The install message used to say "CUDA cu126" even while installing
# cu128 on a Blackwell card - only the label was wrong, the download was
# already correct, but it made the RTX 50 fix look like it had not taken hold.
# Deriving it here means the message and reality cannot disagree.
$torchChannel = ($torchIndex -split '/')[-1]   # cu128 | cu126 | cpu | gfx103X-dgpu...
$torchLabel = if ($isAmd) { "ROCm $rocmFamily" } elseif ($torchChannel -eq 'cpu') { 'CPU' } else { "CUDA $torchChannel" }

# ---------------------------------------------------------------------------
# 4. Create the venv with Python 3.12 (uv downloads Python if needed)
# ---------------------------------------------------------------------------
Write-Step "Creating the virtual environment (Python 3.12 via uv)"

if (Test-Path $venvPython) {
    Write-Warn2 "A venv already exists at $venvDir - it will be reused."
} else {
    & $uvExe venv --python 3.12 "$venvDir"
    if ($LASTEXITCODE -ne 0) { Fail "Failed to create the venv with uv." }
    Write-Ok "venv created at: $venvDir"
}

# ---------------------------------------------------------------------------
# 5. Bundled ffmpeg (with libvorbis) in %LOCALAPPDATA%\USKMaker\bin
#     Removes the need to have ffmpeg on the system PATH.
# ---------------------------------------------------------------------------
Write-Step "Setting up the bundled ffmpeg"

$ffmpegExe = Join-Path $binDir "ffmpeg.exe"
if (Test-Path $ffmpegExe) {
    Write-Ok "The bundled ffmpeg already exists in $binDir"
} else {
    try {
        $zipUrl     = "https://www.gyan.dev/ffmpeg/builds/ffmpeg-release-essentials.zip"
        $zipPath    = Join-Path $env:TEMP "uskmaker-ffmpeg.zip"
        $extractDir = Join-Path $env:TEMP "uskmaker-ffmpeg-extract"
        Write-Host "    Downloading ffmpeg (~90 MB)..."
        Invoke-WebRequest -Uri $zipUrl -OutFile $zipPath -UseBasicParsing
        if (Test-Path $extractDir) { Remove-Item -Recurse -Force $extractDir }
        Expand-Archive -Path $zipPath -DestinationPath $extractDir -Force
        $srcFfmpeg = Get-ChildItem -Path $extractDir -Recurse -Filter "ffmpeg.exe" | Select-Object -First 1
        if (-not $srcFfmpeg) { throw "ffmpeg.exe was not found inside the downloaded zip." }
        $srcDir = $srcFfmpeg.DirectoryName
        Copy-Item (Join-Path $srcDir "ffmpeg.exe")  $ffmpegExe -Force
        $srcProbe = Join-Path $srcDir "ffprobe.exe"
        if (Test-Path $srcProbe) { Copy-Item $srcProbe (Join-Path $binDir "ffprobe.exe") -Force }
        Remove-Item $zipPath -Force -ErrorAction SilentlyContinue
        Remove-Item -Recurse -Force $extractDir -ErrorAction SilentlyContinue
        Write-Ok "Bundled ffmpeg installed in $binDir"
    } catch {
        Write-Warn2 "Failed to download the bundled ffmpeg: $($_.Exception.Message)"
        Write-Warn2 "The app still works if you have ffmpeg (with libvorbis) on your PATH."
    }
}

# ---------------------------------------------------------------------------
# 5b. FFmpeg SHARED libraries, for torchcodec
# ---------------------------------------------------------------------------
# The bundled ffmpeg above is a SELF-CONTAINED build - one large .exe with
# everything compiled in and no separate library files beside it. Perfect for
# running ffmpeg; useless to torchcodec, which needs FFmpeg's SHARED libraries
# and looks for them in the folder holding the ffmpeg.exe it finds.
#
# torchcodec arrives with torch 2.8 and is what torchaudio/pyannote reach for
# when decoding audio. Without these files it fails on every attempt and fills
# the log with a warning. Harmless today - the older decoders still work - but
# when whisperx moves to torch 2.9+ those older decoders are gone and this
# stops being cosmetic.
#
# VERSION 7 DELIBERATELY: torchcodec 0.7.0 ships loaders for FFmpeg 4, 5, 6
# and 7 only, and even 0.10.0 stops at 8. An FFmpeg 9 build - which is what a
# "latest" download gives you today - cannot be used by ANY torchcodec.
#
# SEVEN FILES, not six: avfilter-10 pulls in postproc-58. Found the hard way
# (2026-09-05) - with only the six that torchcodec's own core7.dll imports
# directly, five loaded and avfilter-10 failed with "or one of its
# dependencies", a message that never says WHICH one.
#
# Putting the files here is only half of it: since Python 3.8 Windows does not
# search the PATH for a DLL's dependencies, and torchcodec 0.7.0 does nothing
# about that (the PATH lookup only arrived in 0.10.0). The sidecar registers
# this folder itself - see _expose_ffmpeg_dlls in pipeline/proc_utils.py.
#
# NON-FATAL by design: everything else works without these.
Write-Step "Setting up the FFmpeg shared libraries (for torchcodec)"

$ffLibs = @("avcodec-61.dll", "avfilter-10.dll", "avformat-61.dll", "avutil-59.dll",
            "postproc-58.dll", "swresample-5.dll", "swscale-8.dll")
$missingLibs = @($ffLibs | Where-Object { -not (Test-Path (Join-Path $binDir $_)) })

if ($missingLibs.Count -eq 0) {
    Write-Ok "FFmpeg shared libraries already present in $binDir"
} else {
    try {
        $shUrl = "https://github.com/GyanD/codexffmpeg/releases/download/7.1.1/ffmpeg-7.1.1-full_build-shared.zip"
        $shZip = Join-Path $env:TEMP "uskmaker-ffmpeg7-shared.zip"
        $shDir = Join-Path $env:TEMP "uskmaker-ffmpeg7-extract"
        Write-Host "    Downloading the FFmpeg 7.1.1 shared build (~72 MB)..."
        Invoke-WebRequest -Uri $shUrl -OutFile $shZip -UseBasicParsing
        if (Test-Path $shDir) { Remove-Item -Recurse -Force $shDir }
        Expand-Archive -Path $shZip -DestinationPath $shDir -Force
        foreach ($lib in $ffLibs) {
            $srcLib = Get-ChildItem -Path $shDir -Recurse -Filter $lib | Select-Object -First 1
            if (-not $srcLib) { throw "$lib was not found inside the downloaded zip." }
            Copy-Item $srcLib.FullName (Join-Path $binDir $lib) -Force
        }
        Remove-Item $shZip -Force -ErrorAction SilentlyContinue
        Remove-Item -Recurse -Force $shDir -ErrorAction SilentlyContinue
        Write-Ok "FFmpeg shared libraries installed in $binDir"
    } catch {
        Write-Warn2 "Could not install the FFmpeg shared libraries: $($_.Exception.Message)"
        Write-Warn2 "  Not fatal - the app still works; only torchcodec stays unavailable."
    }
}

# ---------------------------------------------------------------------------
# 5c. Deno - the JavaScript runtime yt-dlp now needs for YouTube
# ---------------------------------------------------------------------------
# YouTube hands out JavaScript challenges, and yt-dlp solves them by running a
# solver script in an external JS runtime. With no runtime installed it prints
#
#   WARNING: [youtube] No supported JavaScript runtime could be found. Only
#   deno is enabled by default ... YouTube extraction without a JS runtime has
#   been deprecated, and some formats may be missing
#
# Today that costs formats; "deprecated" means it will eventually cost the
# download itself. Keeping yt-dlp up to date does NOT help - the runtime is a
# separate program yt-dlp shells out to.
#
# Deno is the one yt-dlp enables by default, so dropping deno.exe into this
# same bin folder is the whole fix: the sidecar already puts this folder at
# the FRONT of its PATH before any download runs (ensure_ffmpeg_on_path in
# pipeline/proc_utils.py, there for whisperx/pyannote), and PATH is exactly
# where yt-dlp looks for a runtime. No flag to pass, nothing else to wire.
#
# NON-FATAL by design: without it, downloads behave exactly as they do today.
Write-Step "Setting up Deno (the JavaScript runtime yt-dlp uses for YouTube)"

$denoExe = Join-Path $binDir "deno.exe"
if (Test-Path $denoExe) {
    Write-Ok "Deno is already in $binDir"
} else {
    try {
        $denoUrl = "https://github.com/denoland/deno/releases/latest/download/deno-x86_64-pc-windows-msvc.zip"
        $denoZip = Join-Path $env:TEMP "uskmaker-deno.zip"
        $denoDir = Join-Path $env:TEMP "uskmaker-deno-extract"
        Write-Host "    Downloading Deno (~41 MB)..."
        Invoke-WebRequest -Uri $denoUrl -OutFile $denoZip -UseBasicParsing
        if (Test-Path $denoDir) { Remove-Item -Recurse -Force $denoDir }
        Expand-Archive -Path $denoZip -DestinationPath $denoDir -Force
        $srcDeno = Get-ChildItem -Path $denoDir -Recurse -Filter "deno.exe" | Select-Object -First 1
        if (-not $srcDeno) { throw "deno.exe was not found inside the downloaded zip." }
        Copy-Item $srcDeno.FullName $denoExe -Force
        Remove-Item $denoZip -Force -ErrorAction SilentlyContinue
        Remove-Item -Recurse -Force $denoDir -ErrorAction SilentlyContinue
        Write-Ok "Deno installed in $binDir"
    } catch {
        Write-Warn2 "Could not install Deno: $($_.Exception.Message)"
        Write-Warn2 "  Not fatal - downloads still work, but YouTube may offer fewer formats."
    }
}

# ---------------------------------------------------------------------------
# 6. Install dependencies via uv (the slow step - large downloads)
# ---------------------------------------------------------------------------
# TORCH IS PINNED TO THE SERIES WHISPERX REQUIRES (torch~=2.8.0), and that is
# not fussiness - without the pin the install comes out BROKEN on a clean
# machine:
#
#   1. without the pin, this step installed the newest thing on the CUDA index
#      (today torch 2.13.0+cu126) - a ~2.5 GB download;
#   2. the next step (requirements.txt) brings in whisperx, which requires
#      torch~=2.8.0. uv then REPLACES the freshly installed torch with
#      torch 2.8.0 from PyPI - which on Windows is a CPU build;
#   3. result: the user downloads 2.5 GB of CUDA and ends up WITH NO GPU.
#      Worse: the validation at the end of this script said "GPU detected but
#      torch is not seeing CUDA (check your driver)" - blaming their driver for
#      a bug of OURS.
#
# It did not show up here because the dev venv was created while the index
# still served the 2.8 series (whisperx's pin was satisfied by 2.8.0+cu126 -
# a PEP 440 local version satisfies ~=2.8.0). The bug was born when the index
# moved past 2.8, and it hits anyone installing TODAY. Found in clean-machine
# testing (uv --python-preference only-managed), 2026-07-17.
#
# WHEN UPGRADING WHISPERX: check its requires_dist and realign these pins.
# If they drift apart, the same silent damage comes back.
$torchPin = @("torch~=2.8.0", "torchaudio~=2.8.0", "torchvision~=0.23.0")

# AMD IS THE ONE EXCEPTION TO THAT PIN. AMD publishes no torch 2.8 for Windows:
# its gfx103X/gfx110X/gfx120X builds start at 2.9. So the AMD path pins one
# exact nightly - the same set exists for all three families (checked
# 2026-11-25 on v2-staging) - and step 6 OVERRIDES whisperx's torch~=2.8.0 with
# it (uv --overrides), on the AMD path only. MEASURED on an RX 6800 XT:
# whisperx 3.8.7rc1, pyannote, Demucs and the whole pipeline run on 2.9.1.
# Pinned, not "the latest nightly": a moving nightly would change under the
# user between two runs of this setup.
# WHEN UPGRADING: keep these three, the override in step 6 and the note in
# requirements.txt together.
$rocmTag = "rocm7.13.0a20260421"
$rocmTorchPin = @("torch==2.9.1+$rocmTag", "torchaudio==2.9.0+$rocmTag", "torchvision==0.24.0+$rocmTag")

Write-Step "Installing torch ($torchLabel) - this may take several minutes"
if ($isAmd) {
    # The family index carries torch and AMD's runtime packages (rocm-sdk-*);
    # the plain dependencies (sympy, networkx...) come from PyPI.
    & $uvExe pip install --python "$venvPython" @rocmTorchPin --index-url $torchIndex `
        --extra-index-url https://pypi.org/simple --index-strategy unsafe-best-match
    # The pins live on AMD's nightly STAGING index: if that build is ever taken
    # down, falling back to the CPU keeps the user working instead of failing
    # the whole setup. From here on the AMD path is off ($isAmd drives step 6's
    # overrides, the CTranslate2 ROCm step and the validation).
    if ($LASTEXITCODE -ne 0) {
        Write-Warn2 "Could not install torch for ROCm $rocmFamily - falling back to CPU torch."
        $isAmd = $false
        $torchIndex = "https://download.pytorch.org/whl/cpu"
        $torchLabel = 'CPU'
        & $uvExe pip install --python "$venvPython" @torchPin --index-url $torchIndex
    }
} else {
    & $uvExe pip install --python "$venvPython" @torchPin --index-url $torchIndex
}
if ($LASTEXITCODE -ne 0) { Fail "Failed to install torch." }

# ---------------------------------------------------------------------------
# UNTIL 2026-09-05 THIS STEP UPDATED NOTHING AT ALL.
#
# The dependencies are declared with a FLOOR (">=4.0.1"), never a fixed
# ceiling, and `uv pip install` WITHOUT `--upgrade` only checks whether what is
# already installed satisfies the request - and then leaves. On a machine that
# already had the environment, running the setup again printed "Audited N
# packages" and walked away. The user stayed frozen on the versions from the
# day they first installed, FOREVER, with no warning that the command they ran
# to "update" does not update. (yt-dlp escapes this since 2026-09-02 because it
# has its own updater, see update_ytdlp.py - the rest of the pipeline had
# nothing.)
#
# MEASURED (2026-09-05, clean venv with uv):
#   without --upgrade -> rich 13.7.0 stays 13.7.0   ("Audited 1 package")
#   with --upgrade    -> rich 13.7.0 becomes 15.0.0
#
# BUT `--upgrade` ON ITS OWN RESURRECTS THE CPU TORCH BUG described above.
# whisperx asks for torch~=2.8.0, and that ACCEPTS a future 2.8.1. The day
# PyTorch publishes that patch on PyPI (which on Windows is a CPU build),
# --upgrade swaps the CUDA torch for it and the GPU disappears - silently,
# exactly as in the RTX 5080 report. This is not theory: it was measured.
#
# MEASURED (2026-09-05, with a test package imitating the local torch version):
#   --upgrade, index with 2.8.0 only     -> keeps 2.8.0+cu128 (the PEP 440
#                                           local version beats plain 2.8.0)
#   --upgrade, index already has 2.8.1   -> SWITCHES to 2.8.1 AND THE GPU IS GONE
#   --upgrade + a constraints file       -> keeps 2.8.0+cu128 (protected)
#
# So we freeze the torch that is ACTUALLY INSTALLED into a constraints file and
# update everything else on top of it. If for any reason the installed versions
# cannot be read, we update NOTHING: the old behaviour is the safe fallback.
# Better to be out of date than to lose the graphics card.
# ---------------------------------------------------------------------------
Write-Step "Preparing the update (protecting the installed torch)"

# uv SPLITS THE VALUE OF `--constraints` ON WHITESPACE. Measured 2026-09-05:
# `-c`, `--constraints`, `--constraints=VALUE` and the UV_CONSTRAINT
# environment variable ALL split it; only `-r` survives a path with a space.
#
# This file lives in %TEMP%. For anyone whose Windows account name is two
# words that is "C:\Users\John Smith\AppData\Local\Temp\...", so uv would see
# "C:\Users\John" and stop with "File not found" - taking the whole setup down
# with it. That is not hypothetical: the identical failure hit this script from
# the sidecar path on 2026-09-05, before the cause was understood.
#
# Windows keeps an 8.3 short name for such paths ("C:\Users\JOHNSM~1\...") and
# a short name never contains a space, so we hand uv that instead. When 8.3
# names are disabled on the volume the short name comes back unchanged, and
# then we do the SAFE thing rather than the clever one: no upgrade at all,
# exactly as when the installed torch version cannot be read. Being out of date
# beats losing the GPU, and both beat a setup that dies.
function Get-UvSafePath($path) {
    if ($path -notmatch ' ') { return $path }
    try {
        $fso = New-Object -ComObject Scripting.FileSystemObject
        $short = $fso.GetFile($path).ShortPath
        if ($short -and $short -notmatch ' ') { return $short }
    } catch { }
    return $null
}

$constraintsFile = Join-Path $env:TEMP "uskmaker-keep-torch.txt"
$upgradeArgs = @()

# The same PS 5.1 shielding used in the validation further down: with EAP=Stop,
# the first line uv writes to stderr would become a TERMINATING error.
$prevEAP = $ErrorActionPreference
$ErrorActionPreference = 'Continue'
$frozen = & $uvExe pip freeze --python "$venvPython" 2>&1 | ForEach-Object { "$_" }
$ErrorActionPreference = $prevEAP

# `^torch==` does not match "torchcodec==..." (after "torch" comes "c", not
# "=="), so torchcodec stays free to update - which is what we want, since the
# version that shipped alongside torch 2.8 is permanently broken on Windows.
$torchFrozen = @($frozen | Where-Object { $_ -match '^(torch|torchaudio|torchvision)==' })

if ($torchFrozen.Count -eq 0) {
    Write-Warn2 "Could not read the installed torch version."
    Write-Warn2 "  To be safe, the dependencies will NOT be updated on this run"
    Write-Warn2 "  (updating without that protection could swap CUDA torch for a CPU one)."
} else {
    Set-Content -Path $constraintsFile -Value $torchFrozen -Encoding ASCII
    # Must run AFTER the file exists - the short name is read from the file.
    $constraintsArg = Get-UvSafePath $constraintsFile
    if ($constraintsArg) {
        $upgradeArgs = @("--upgrade", "-c", $constraintsArg)
        Write-Ok "Updating is ON. Frozen: $($torchFrozen -join ', ')"
    } else {
        Write-Warn2 "The temporary folder path contains a space and Windows has no"
        Write-Warn2 "  short name for it, and uv cannot be given a path like that."
        Write-Warn2 "  The dependencies will NOT be updated on this run - protecting the"
        Write-Warn2 "  CUDA torch matters more than being up to date."
    }
}

# The [gpu]/[cpu] extra brings in onnxruntime, which audio-separator imports at
# the top of the module but does NOT declare as a base dependency - without it
# the lead-vocal rescue fails silently (it always falls back to the Demucs
# stem).
#
# THE EXTRA GOES IN THE SAME COMMAND AS requirements.txt, not a second command
# after it. Both halves of that were learned the hard way on 2026-09-05:
#
#   1. As a SECOND, UNCONSTRAINED command it resolved with no version limits at
#      all, so a dependency walked straight past a ceiling this project
#      declares - numpy reached 2.5.2 while requirements.txt says `<2.5`.
#
#   2. The obvious repair - handing requirements.txt back as `-c` - CANNOT WORK
#      on a normal install. uv splits the value of `--constraints` on
#      whitespace, so the standard install path arrives as `C:\Program` and the
#      run dies with "File not found: C:\Program". MEASURED: `-c`,
#      `--constraints`, `--constraints=VALUE` and the UV_CONSTRAINT environment
#      variable ALL split; `-r` is the only one that survives a path with a
#      space in it.
#
# One command, one resolution: every ceiling in requirements.txt applies, the
# per-machine extra still gets picked, and no path is mishandled.
$sepExtra = if ($hasNvidia) { 'gpu' } else { 'cpu' }
Write-Step "Installing/updating the pipeline dependencies (audio-separator extra [$sepExtra])"
# onnxruntime-gpu: teto <1.21.0 necessário no Windows com CUDA 12 / Torch 2.8+cu126.
# A partir da 1.21/1.27 o onnxruntime-gpu no PyPI é compilado contra CUDA 13
# (exige cublasLt64_13.dll que não existe no CUDA 12, caindo silenciosamente para CPU).
#
# THE OUTER @( ) IS LOAD-BEARING. An `if` used as an expression unrolls what it
# returns, so the one-item CPU array came back as a plain STRING, and splatting
# a string (`@extraPkgs`) hands it over ONE CHARACTER PER ARGUMENT. MEASURED on
# 2026-11-25 (PowerShell 5.1, RX 6800 XT, no NVIDIA): uv received "a" "u" "d"
# ... "-" ... and stopped with "Failed to parse: `-`", so since v2.2.0 every
# Windows machine without an NVIDIA card failed the setup at this step. The
# NVIDIA path never saw it: its two-item array stays an array.
$extraPkgs = @(if ($hasNvidia) { @("audio-separator[gpu]>=0.44.0", "onnxruntime-gpu<1.21.0") } else { @("audio-separator[cpu]>=0.44.0") })

# AMD: whisperx asks for torch~=2.8.0 (see step 6), so the ROCm torch goes in
# as an OVERRIDE, together with the torchcodec built for torch 2.9 (0.8.x; the
# 0.7 that comes with 2.8 is for a different torch ABI). Even 0.8.1 from PyPI
# does NOT load against AMD's torch: MEASURED 2026-11-25, libtorchcodec_core7
# fails with WinError 127 (a torch symbol AMD's build does not export), so the
# validation prints its "torchcodec does not load - harmless" warning, the
# same state as any machine where torchcodec fails (the pipeline decodes with
# whisperx.load_audio, i.e. the ffmpeg executable). The AMD index stays
# reachable here too, for the same reason as in setup-sidecar.sh: the frozen
# "torch==2.9.1+rocm..." only exists there, and with --upgrade uv must find it.
# The override file is passed by its RELATIVE name from inside its folder (the
# same trick as the .sh), so a user folder with a space cannot break it.
$amdArgs = @()
$amdOverridesName = "uskmaker-amd-overrides.txt"
if ($isAmd) {
    Set-Content -Path (Join-Path $env:TEMP $amdOverridesName) -Value ($rocmTorchPin + "torchcodec>=0.8,<0.9") -Encoding ASCII
    $amdArgs = @("--overrides", $amdOverridesName, "--extra-index-url", $torchIndex, "--index-strategy", "unsafe-best-match")
    Push-Location $env:TEMP
}
& $uvExe pip install --python "$venvPython" @upgradeArgs @amdArgs -r "$reqFile" @extraPkgs
$depsExit = $LASTEXITCODE
if ($isAmd) {
    Pop-Location
    Remove-Item (Join-Path $env:TEMP $amdOverridesName) -Force -ErrorAction SilentlyContinue
}
if ($depsExit -ne 0) { Fail "Failed to install the dependencies (requirements.txt + audio-separator[$sepExtra])." }

Remove-Item $constraintsFile -Force -ErrorAction SilentlyContinue

# ---------------------------------------------------------------------------
# 6b2. Microsoft Visual C++ runtime DLLs that Windows does not ship
# ---------------------------------------------------------------------------
# FOUND 2026-12-23 (Microsoft Store certification, Surface Laptop 4, CPU only):
# generation died at the separation with "Could not find module
# ...\torchaudio\lib\libtorchaudio.pyd (or one of its dependencies)". Reading
# the import tables of every .pyd/.dll in the venv: libtorchaudio.pyd needs
# VCOMP140.DLL (OpenMP), onnxruntime needs MSVCP140_1.dll and torch needs
# MSVCP140.dll. None of them comes with Windows or inside the wheels - only
# with the Visual C++ Redistributable, which a clean machine lacks. (The
# vcruntime140*.dll are fine: the Python install ships them.)
#
# The fix needs no admin rights and no vc_redist.exe: the msvc-runtime wheel
# carries the DLLs and we copy the missing ones next to the REAL python.exe
# (the venv's python.exe only launches the base one). The application folder
# is searched first by every DLL load, whatever the import order. MEASURED
# here: with copies there, torch/torchaudio/onnxruntime loaded them instead of
# the System32 ones. A base folder we cannot write (a system Python) falls
# back to the folders of the three modules that need them.
$vcDlls = @('msvcp140.dll', 'msvcp140_1.dll', 'vcomp140.dll')
$sys32 = Join-Path $env:WINDIR 'System32'
$missingVc = @($vcDlls | Where-Object { -not (Test-Path (Join-Path $sys32 $_)) })
if ($missingVc.Count -gt 0) {
    Write-Step "Installing the Visual C++ runtime DLLs missing from Windows ($($missingVc -join ', '))"
    & $uvExe pip install --python "$venvPython" "msvc-runtime"
    if ($LASTEXITCODE -ne 0) { Fail "Failed to install msvc-runtime (Visual C++ runtime DLLs)." }
    $basePrefix = "$(& $venvPython -c "import sys; print(sys.base_prefix)" | Select-Object -Last 1)".Trim()
    $sitePkgs = Join-Path $venvDir "Lib\site-packages"
    try {
        foreach ($dll in $missingVc) { Copy-Item (Join-Path $venvDir $dll) $basePrefix -Force -ErrorAction Stop }
        Write-Ok "Copied next to $basePrefix\python.exe"
    } catch {
        foreach ($sub in @('torch\lib', 'torchaudio\lib', 'onnxruntime\capi')) {
            foreach ($dll in $missingVc) { Copy-Item (Join-Path $venvDir $dll) (Join-Path $sitePkgs $sub) -Force }
        }
        Write-Ok "Copied into torch, torchaudio and onnxruntime ($basePrefix is read-only)"
    }
}

# ---------------------------------------------------------------------------
# 6c. AMD: Whisper on the GPU too (CTranslate2 ROCm build)
# ---------------------------------------------------------------------------
# Whisper runs on CTranslate2, not torch, and the CTranslate2 on PyPI only
# knows CUDA - on AMD the transcription stays on the CPU (resolve_whisper_device
# in main.py checks this by itself). CTranslate2 publishes official ROCm wheels
# for Windows with each release (rocm-python-wheels-Windows.zip); they link the
# same amdhip64_7.dll / hipblas.dll that the ROCm torch ships. MEASURED on an
# RX 6800 XT: Whisper medium on 90 s of audio, 112 s on the CPU -> 12.4 s,
# same words. NON-FATAL by design: if anything fails, Whisper keeps the CPU.
# Skipped when CTranslate2 already sees the GPU (re-runs/updates of the setup).
if ($isAmd) {
    Write-Step "Setting up Whisper on the AMD GPU (CTranslate2 ROCm build)"
    $prevEAP = $ErrorActionPreference
    $ErrorActionPreference = 'Continue'
    $ct2Gpus = (& $venvPython -c "import torch, ctranslate2; print(ctranslate2.get_cuda_device_count())" 2>$null | Select-Object -Last 1)
    if ("$ct2Gpus".Trim() -match '^[1-9]') {
        Write-Ok "CTranslate2 already uses the GPU."
    } else {
        $ct2Dir = Join-Path $env:TEMP "uskmaker-ct2-rocm"
        $ct2Zip = Join-Path $env:TEMP "uskmaker-ct2-rocm.zip"
        try {
            $ct2Ver = "$(& $venvPython -c "import importlib.metadata as m; print(m.version('ctranslate2'))" 2>$null | Select-Object -Last 1)".Trim()
            $pyTag = "$(& $venvPython -c "import sys; print('cp%d%d' % sys.version_info[:2])" 2>$null | Select-Object -Last 1)".Trim()
            if ($ct2Ver -notmatch '^\d+\.\d+\.\d+$') { throw "could not read the installed ctranslate2 version" }
            $ct2Url = "https://github.com/OpenNMT/CTranslate2/releases/download/v$ct2Ver/rocm-python-wheels-Windows.zip"
            Write-Host "    Downloading the CTranslate2 $ct2Ver ROCm wheels (~185 MB)..."
            Invoke-WebRequest -Uri $ct2Url -OutFile $ct2Zip -UseBasicParsing
            if (Test-Path $ct2Dir) { Remove-Item -Recurse -Force $ct2Dir }
            Expand-Archive -Path $ct2Zip -DestinationPath $ct2Dir -Force
            $ct2Whl = Get-ChildItem $ct2Dir -Recurse -Filter "ctranslate2-$ct2Ver-$pyTag-$pyTag-win_amd64.whl" | Select-Object -First 1
            if (-not $ct2Whl) { throw "the release has no $pyTag wheel" }
            # relative name from inside the folder: a path with a space would not survive
            Push-Location $ct2Whl.DirectoryName
            & $uvExe pip install --python "$venvPython" --no-deps --reinstall ".\$($ct2Whl.Name)"
            $ct2Exit = $LASTEXITCODE
            Pop-Location
            if ($ct2Exit -ne 0) { throw "uv could not install $($ct2Whl.Name)" }
            # A wheel that installs but does not IMPORT (DLLs from another ROCm
            # build) would take Whisper down entirely, CPU included: faster_whisper
            # imports this same module, and the final validation does not load it.
            & $venvPython -c "import torch, ctranslate2" 2>$null
            if ($LASTEXITCODE -ne 0) {
                & $uvExe pip install --python "$venvPython" --no-deps --reinstall "ctranslate2==$ct2Ver"
                throw "the ROCm build of CTranslate2 does not import here - put the PyPI one back"
            }
            Write-Ok "CTranslate2 $ct2Ver (ROCm) installed - Whisper on the GPU."
        } catch {
            Write-Warn2 "Could not set up Whisper on the GPU: $($_.Exception.Message)"
            Write-Warn2 "  Not fatal - Whisper runs on the CPU; separation and alignment stay on the GPU."
        }
        Remove-Item $ct2Zip -Force -ErrorAction SilentlyContinue
        Remove-Item -Recurse -Force $ct2Dir -ErrorAction SilentlyContinue
    }
    $ErrorActionPreference = $prevEAP
}

# ---------------------------------------------------------------------------
# 7. Final validation
# ---------------------------------------------------------------------------
Write-Step "Validating the installation"

# (the same PS 5.1 shielding as the import validation below: EAP=Continue while
# capturing, and the verdict taken from the exit code, otherwise a stderr line
# from torch kills the script)
$prevEAP = $ErrorActionPreference
$ErrorActionPreference = 'Continue'
$cudaOut = & $venvPython -c "import torch; print(torch.cuda.is_available())" 2>&1 | ForEach-Object { "$_" }
$cudaExit = $LASTEXITCODE
$ErrorActionPreference = $prevEAP
if ($cudaExit -ne 0) {
    Write-Host "    [FAILED] import torch - end of the traceback:" -ForegroundColor Red
    $cudaOut | Select-Object -Last 15 | ForEach-Object { Write-Host "      $_" -ForegroundColor DarkGray }
    Fail "torch did not import - the environment is NOT ready. The cause is in the lines above."
}
$cudaCheck = ($cudaOut | Where-Object { $_ -match '^(True|False)$' } | Select-Object -Last 1)
if ($hasNvidia -and $cudaCheck -ne "True") {
    # The old message blamed the user's driver. It almost never was the driver:
    # it was a CPU torch installed through faulty detection, or a CUDA build
    # without the card's kernels. Naming the two real suspects saves a lot of
    # time.
    Write-Warn2 "NVIDIA GPU detected but torch is not seeing CUDA."
    Write-Warn2 "  Suspects, in this order: (1) a CPU torch was installed"
    Write-Warn2 "  (run this script again with the GPU visible to nvidia-smi);"
    Write-Warn2 "  (2) the CUDA build does not cover the card's generation; (3) the driver."
} elseif ($isAmd -and $cudaCheck -ne "True") {
    # Suspects in the order they tend to happen on Windows + AMD.
    Write-Warn2 "AMD GPU detected but torch (ROCm $rocmFamily) is not seeing it - running on the CPU."
    Write-Warn2 "  Suspects, in this order: (1) an old AMD Adrenalin driver (update it);"
    Write-Warn2 "  (2) the card is not in the $rocmFamily build (USKMAKER_ROCM_FAMILY=<family> picks another);"
    Write-Warn2 "  (3) an integrated Radeon is device 0 (set HIP_VISIBLE_DEVICES to the dedicated card)."
} elseif ($isAmd) {
    $prevEAP = $ErrorActionPreference
    $ErrorActionPreference = 'Continue'
    $amdOut = & $venvPython -c "import torch, ctranslate2; print(torch.cuda.get_device_name(0)); print(ctranslate2.get_cuda_device_count())" 2>$null | ForEach-Object { "$_" }
    $ErrorActionPreference = $prevEAP
    $amdName = ($amdOut | Select-Object -First 1)
    Write-Ok "torch installed (ROCm $rocmFamily, GPU: $amdName)"
    if ("$($amdOut | Select-Object -Last 1)".Trim() -match '^[1-9]') {
        Write-Ok "Whisper (CTranslate2) on the GPU"
    } else {
        Write-Warn2 "Whisper (CTranslate2) on the CPU - separation and alignment are on the GPU."
    }
} else {
    Write-Ok "torch installed (CUDA available: $cudaCheck)"
}

# torchcodec check, done THE WAY THE APP DOES IT. Importing torchcodec without
# registering the ffmpeg folder first would fail even on a perfect install -
# a check that does not mirror pipeline/proc_utils.py would simply lie.
# Informational only: nothing here can fail the setup.
$prevEAP = $ErrorActionPreference
$ErrorActionPreference = 'Continue'
$tcCode = "import os; os.add_dll_directory(r'$binDir'); from torchcodec.decoders import AudioDecoder; print('TC_OK')"
$tcOut = & $venvPython -c $tcCode 2>&1 | ForEach-Object { "$_" }
$tcExit = $LASTEXITCODE
$ErrorActionPreference = $prevEAP
if ($tcExit -eq 0 -and ($tcOut -join "`n") -match 'TC_OK') {
    Write-Ok "torchcodec loads (FFmpeg shared libraries found)"
} else {
    Write-Warn2 "torchcodec does not load - harmless today, the older decoders still work."
}

# Each module is tested SEPARATELY and with stderr captured safely.
#
# HISTORY (2026-07-17, a real report): the previous version imported everything
# on a single line with "2>`$null" - and on Windows PowerShell 5.1, with
# `$ErrorActionPreference = "Stop" plus stderr redirection, the FIRST line
# python writes to stderr becomes a TERMINATING NativeCommandError. Result: the
# user saw only "Traceback (most recent call last):" and nothing else - neither
# which module failed nor the exception. The rest of the traceback went to
# `$null. Same family as the v0.3.2 bug (diagnostics that hide the cause).
#
# The rules here: (a) EAP=Continue while capturing (stderr becomes a harmless
# ErrorRecord, and "$_" turns it into text); (b) the verdict comes ONLY from
# the exit code - a WARNING on stderr (e.g. pyannote's torchcodec notice) must
# NOT fail an import that worked; (c) on failure, show the END of the
# traceback, which is where the real exception lives.
# ESSENTIAL modules: without any one of them the sidecar dies on import and the
# app produces nothing. A failure here = environment rejected.
#
# swift_f0 (pitch extraction) was missing from this list (found 2026-07-31, a
# real case): it imports onnxruntime just like audio_separator, but WITHOUT a
# try/except guard in pipeline/pitch.py - if its onnxruntime fails (common
# cause: the VC++ Redistributable is missing), the whole sidecar dies on
# import, except THAT WAS NOT TESTED here - the setup reported "all good" and
# the user only discovered the breakage in the middle of a real generation.
#
# torchaudio was missing too (2026-12-23, Store certification): `import demucs`
# does not load it, so a missing VCOMP140.DLL passed here and only broke the
# generation. `import torchaudio` loads libtorchaudio.pyd (see step 6b2).
$coreModules = @('whisperx', 'demucs', 'torchaudio', 'librosa', 'mutagen', 'swift_f0')
# audio_separator = OPTIONAL: it is the lead-vocal rescue (2nd pass). At
# runtime the import is lazy inside a try/except (pipeline/separate.py), so the
# pipeline ALREADY falls back to the Demucs stem without it. Rejecting the
# whole environment over it locked users whose onnxruntime will not load (e.g.
# the Microsoft Visual C++ Redistributable missing on a clean machine) out of
# an app that would have worked. Now it only warns.
$optionalModules = @('audio_separator.separator')
$failedCore = @()
$failedOptional = @()
$prevEAP = $ErrorActionPreference
$ErrorActionPreference = 'Continue'
foreach ($mod in ($coreModules + $optionalModules)) {
    $importOut = & $venvPython -c "import $mod" 2>&1 | ForEach-Object { "$_" }
    if ($LASTEXITCODE -eq 0) {
        Write-Ok "import $mod"
    } else {
        if ($optionalModules -contains $mod) { $failedOptional += $mod } else { $failedCore += $mod }
        Write-Host "    [FAILED] import $mod - end of the traceback:" -ForegroundColor Red
        $importOut | Select-Object -Last 15 | ForEach-Object { Write-Host "      $_" -ForegroundColor DarkGray }
    }
}
$ErrorActionPreference = $prevEAP

if ($failedOptional.Count -gt 0) {
    Write-Warn2 @"
An optional module did not import: $($failedOptional -join ', '). The app WORKS without it - the
pipeline falls back to the Demucs stem (you lose only the lead-vocal rescue,
which improves separation on some songs). Common cause: the Microsoft Visual
C++ Redistributable, which onnxruntime needs, is missing. To re-enable the
rescue: install the VC++ Redistributable (x64) and run this setup again.
"@
}

if ($failedCore.Count -eq 0) {
    Write-Ok "The essential pipeline libraries imported successfully."
} else {
    # FAILURE (not a warning): without these libraries the app does NOT
    # generate - the sidecar dies on import, before it can write any log.
    # Ending here with a green banner is exactly what confused a user
    # (2026-07-16).
    Fail @"
These essential libraries did not import: $($failedCore -join ', ') - the environment is NOT ready.

The cause is in the traceback lines above (the last line is the exception).
Run this setup again. If it persists, open an issue and attach those lines.
"@
}

Write-Host "`n=============================================" -ForegroundColor Green
Write-Host " Setup complete! You can now use USKMaker." -ForegroundColor Green
Write-Host "=============================================" -ForegroundColor Green
Write-Host " On the first song, the AI models (Demucs/Whisper)"
Write-Host " will be downloaded automatically (~2 GB, first time only)."
Pause-IfInteractive
