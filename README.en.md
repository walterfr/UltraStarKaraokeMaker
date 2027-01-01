# USKMaker — UltraStar Karaoke Maker

[![DOI](https://zenodo.org/badge/DOI/10.5281/zenodo.23325582.svg)](https://doi.org/10.5281/zenodo.23325582)
[![Release](https://img.shields.io/github/v/release/walterfr/UltraStarKaraokeMaker?color=blue)](https://github.com/walterfr/UltraStarKaraokeMaker/releases)
[![Platform](https://img.shields.io/badge/platform-Windows%20%7C%20Linux-brightgreen)](https://github.com/walterfr/UltraStarKaraokeMaker/releases)
[![WinGet](https://img.shields.io/badge/winget-walterfr.USKMaker-blue)](https://github.com/microsoft/winget-pkgs/tree/master/manifests/w/walterfr/USKMaker)
[![Microsoft Store](https://img.shields.io/badge/Microsoft_Store-USKMaker-0078D4?logo=microsoft-store&logoColor=white)](https://apps.microsoft.com/detail/9PM26VDJM55R)
[![itch.io](https://img.shields.io/badge/itch.io-USKMaker-FA5C5C?logo=itchdotio&logoColor=white)](https://walterfr.itch.io/uskmaker)
[![Pacstall](https://img.shields.io/badge/pacstall-uskmaker--deb-blue?logo=gnu-bash&logoColor=white)](https://pacstall.dev)
[![deb-get](https://img.shields.io/badge/deb--get-uskmaker-orange?logo=ubuntu&logoColor=white)](https://github.com/wimpysworld/deb-get)
[![Snap Store](https://img.shields.io/snapcraft/v/uskmaker/latest/stable?logo=snapcraft&label=snap)](https://snapcraft.io/uskmaker)
[![AppImage](https://img.shields.io/badge/AppImage-x86__64%20(OTA)-2c9784?logo=linux&logoColor=white)](https://github.com/walterfr/UltraStarKaraokeMaker/releases/latest)
[![Downloads](https://img.shields.io/github/downloads/walterfr/UltraStarKaraokeMaker/total?color=success&label=downloads)](https://github.com/walterfr/UltraStarKaraokeMaker/releases)
[![Stars](https://img.shields.io/github/stars/walterfr/UltraStarKaraokeMaker?style=flat&logo=github)](https://github.com/walterfr/UltraStarKaraokeMaker/stargazers)
[![Last Commit](https://img.shields.io/github/last-commit/walterfr/UltraStarKaraokeMaker?logo=git&logoColor=white)](https://github.com/walterfr/UltraStarKaraokeMaker/commits/main)
[![Build Windows](https://github.com/walterfr/UltraStarKaraokeMaker/actions/workflows/build-windows.yml/badge.svg)](https://github.com/walterfr/UltraStarKaraokeMaker/actions/workflows/build-windows.yml)
[![Build Linux](https://github.com/walterfr/UltraStarKaraokeMaker/actions/workflows/build-linux.yml/badge.svg)](https://github.com/walterfr/UltraStarKaraokeMaker/actions/workflows/build-linux.yml)

[![Exports](https://img.shields.io/badge/exports-UltraStar%20%7C%20YARG%20%7C%20MIDI%20%7C%20MP4-8a2be2)](https://github.com/walterfr/UltraStarKaraokeMaker/releases)
[![AI](https://img.shields.io/badge/AI-100%25%20Local%20(CUDA%20%7C%20ROCm)-76b900)](https://github.com/walterfr/UltraStarKaraokeMaker)
![Tauri](https://img.shields.io/badge/Tauri-v2-24C8D8?logo=tauri&logoColor=white)
![Rust](https://img.shields.io/badge/Rust-core-DEA584?logo=rust&logoColor=black)
![React](https://img.shields.io/badge/React_19-TypeScript-61DAFB?logo=react&logoColor=black)
![PyTorch](https://img.shields.io/badge/PyTorch-Demucs_%7C_WhisperX-EE4C2C?logo=pytorch&logoColor=white)
![FFmpeg](https://img.shields.io/badge/FFmpeg-audio_%2F_video-007808?logo=ffmpeg&logoColor=white)
[![Co-created with AI](https://img.shields.io/badge/Created_by-Human_%2B_AI-6e56cf?logo=sparkles&logoColor=white)](https://madebyhuman.iamjarl.com)
[![PrideVer](https://img.shields.io/badge/versioning-PrideVer%200.3.0-ff69b4)](https://pridever.org/)
[![PRs Welcome](https://img.shields.io/badge/PRs-welcome-brightgreen.svg)](https://github.com/walterfr/UltraStarKaraokeMaker/pulls)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)
[![Sponsor](https://img.shields.io/badge/sponsor-%E2%99%A5-ea4aaa?logo=githubsponsors)](https://github.com/sponsors/walterfr)
[![Ko-fi](https://img.shields.io/badge/Ko--fi-support-FF5E5B?logo=ko-fi&logoColor=white)](https://ko-fi.com/walterfr)

**🇧🇷 [Versão em português](README.md)**

**UltraStar** karaoke package maker from a YouTube link or a local audio file, with automatic lyric syncing, pitch extraction, BPM detection and metadata (cover, year, genre).

What sets it apart from tools like UltraSinger is that USKMaker starts from the **lyrics the user already provides**. The problem becomes *forced alignment* (aligning known lyrics to the audio) rather than transcription from scratch — which yields far more accurate syncing, especially in Portuguese.

All processing is **local**: no paid APIs, and your audio is never sent to external services. The only network calls are to free, open databases (MusicBrainz/Cover Art Archive, iTunes, Deezer and — optionally, with a personal token — Discogs) to enrich metadata, plus the YouTube download when requested.

## How it works

The pipeline has six steps:

1. **Get audio** — downloads from YouTube (via `yt-dlp`) or normalizes a local file to WAV. Optionally downloads the video too, for an animated background in game.
2. **Vocal separation** — isolates vocals and instrumental with Demucs (`htdemucs`).
3. **BPM detection** — estimates the tempo with librosa.
4. **Lyrics-to-audio alignment** — direct global acoustic alignment (CTC / MMS / wav2vec2): the entire provided lyrics are aligned against the vocal track in a single fast pass, guaranteeing lyric order in seconds (with dedicated acoustic models per language, such as Swedish wav2vec2). Lines with lower confidence are flagged for review, and the classic WhisperX transcription + acoustic/fuzzy anchor alignment automatically acts as a fallback when overall confidence is low. When lyrics come synced from **LRCLIB** (`.lrc`) or an approved file, line start timings serve as fixed anchors. Non-Latin alphabets automatically keep WhisperX alignment.
5. **Metadata** — fetches cover, year and genre in a cascade, each source filling only what is still missing: tags embedded in the file → MusicBrainz + Cover Art Archive (prioritizing original studio albums over compilations) → iTunes (600x600 cover, year and genre) → Deezer (1000px cover) → Last.fm (cover and genre; optional: set `LASTFM_API_KEY` with a [free key](https://www.last.fm/api/account/create)) → Discogs (optional: set `DISCOGS_TOKEN` with a [free personal token](https://www.discogs.com/settings/developers)). Optional sources are skipped when the corresponding variable is not set. For the **background image** (`#BACKGROUND`, 16:9): if `FANARTTV_API_KEY` is set (free personal key at [fanart.tv](https://fanart.tv/get-an-api-key/)), it fetches a real *artist background*; without a key or artwork, the background reuses the cover as `[BG].jpg` — so every package with a cover gets a `#BACKGROUND`.
6. **Assembly** — extracts per-syllable pitch (SwiftF0 in optimized window slices), splits syllables with language-specific rules (Portuguese, English, Swedish via pyphen), places syllables exactly where phonemes are sung, calibrates held notes to follow voice duration, automatically marks the longest notes as **golden** (`*`, scoring bonus, ~5% of notes — a pattern calibrated on hand-made charts) and builds the UltraStar `.txt` file, with audio converted to `.ogg` or `.mp3`.

## Stack

- **Interface**: Tauri v2 + React 19 + TypeScript + Vite — in Portuguese, English and Polish (detects the system language and can be switched anytime from the header)
- **Format-writing core**: Rust (`rust-core`, crate `uskmaker_core`)
- **AI pipeline**: Python (sidecar), with MMS_FA (torchaudio), WhisperX, Demucs, Mel-Band RoFormer, librosa, SwiftF0 and pyphen
- **Architecture**: the frontend calls Rust (Tauri), which invokes the Python sidecar; Python exports an intermediate JSON (`song_data.json`) and Rust is the one that writes the final `.txt` from it.

## Requirements

**To use it** (installer, stores, `.deb`/`.rpm`/AppImage): Windows 10/11 or Linux x86_64, internet the first time and plenty of free disk space (measured on an install with an NVIDIA GPU: the AI environment takes ~8 GB, and the models downloaded on first use add a few more GB). A GPU is optional but highly recommended (see below). **Python, ffmpeg, Node.js and Rust don't need to be installed**: the "Set up AI environment" button downloads what is missing.

**To develop** (Option B):

- **Python 3.12** (tested with 3.12.10)
- **NVIDIA GPU with CUDA** — developed and tested on an RTX 4060 (8 GB VRAM). AMD GPUs work too, through ROCm: on Linux (tested on an RX 7800 XT) and on Windows with a Radeon RX 6000/7000/9000, through AMD's nightly builds (tested on an RX 6800 XT). It runs on CPU, but vocal separation and alignment get much slower.
- **Node.js** and **Rust** (stable toolchain), for the Tauri part.
- **ffmpeg** with `libvorbis` support (to produce `.ogg`). With the Windows installer (Option A) it is **downloaded automatically** by `setup-sidecar.ps1`; on Linux it comes from your distribution (the `.deb`/`.rpm` install it); in development mode, have it on your PATH.

## Installation

### Option A (Windows) — Microsoft Store, WinGet or Installer (recommended for regular use)

Install directly from the **[Microsoft Store](https://apps.microsoft.com/detail/9PM26VDJM55R)** or from your terminal using **Windows Package Manager (WinGet)**:

```powershell
winget install walterfr.USKMaker
```

Or download the installer manually:

1. Download the installer (`USKMaker_x.y.z_x64-setup.exe`) from the [Releases](https://github.com/walterfr/UltraStarKaraokeMaker/releases) page and install it normally.
2. Open USKMaker and click **"Set up AI environment"**. It downloads Python 3.12 (via `uv`), a bundled ffmpeg (with libvorbis) and the AI libraries automatically, with a live progress bar (from 10 min to 1 h the first time, depending on the connection; it downloads several GB, the PyTorch build for NVIDIA GPUs alone is ~2.7 GB; requires internet).
3. That's it. On the first song, the AI models are downloaded automatically (a few GB, first time only; the step may look stuck while it downloads).

Requirements: Windows 10/11 and (optional but highly recommended) an NVIDIA GPU — without one, processing runs on CPU, ~10 min per song. **Python and ffmpeg don't need to be installed by hand** — the button handles it.

> **Advanced users (manual setup):** the button is optional. You can set up the environment yourself in two ways: (a) run the `setup-sidecar.ps1` script from the install folder directly (right-click → "Run with PowerShell" — same as the button, from the terminal); or (b) build everything by hand with your own Python, as in **Option B** below (create the venv at `%LOCALAPPDATA%\USKMaker\venv`). The app also honors an `ffmpeg` already on your PATH and a venv you created manually.

### Option A (Linux) — .deb, .rpm or AppImage

1. Download the package for your distribution from the [Releases](https://github.com/walterfr/UltraStarKaraokeMaker/releases) page:
   - **Debian / Ubuntu / Mint:** `sudo apt install ./USKMaker_x.y.z_amd64.deb`
   - **Pacstall (Ubuntu / Debian):** `pacstall -I uskmaker-deb`
   - **deb-get (Ubuntu / Debian):** `deb-get install uskmaker`
   - **Snap Store:** `sudo snap install uskmaker`
   - **Fedora / openSUSE:** `sudo dnf install ./USKMaker-x.y.z-1.x86_64.rpm`
   - **Any distribution:** the `.AppImage` — `chmod +x USKMaker_x.y.z_amd64.AppImage` and run it.
2. Install a C compiler and ffmpeg if you don't have them (the `.deb`/`.rpm` already pull in ffmpeg). The compiler builds one of the AI libraries during setup.
   - Fedora: `sudo dnf install gcc ffmpeg-free` (Fedora's own `ffmpeg-free` is enough — it has libvorbis)
   - Debian/Ubuntu: `sudo apt install build-essential ffmpeg`
   - Arch: `sudo pacman -S base-devel ffmpeg`
3. Open USKMaker and click **"Set up AI environment"**, as on Windows. It runs `setup-sidecar.sh`, which downloads Python 3.12 (via `uv`) and the AI libraries into `~/.local/share/USKMaker` — nothing is installed system-wide and it never asks for `sudo`. It picks the PyTorch build for your GPU: CUDA on NVIDIA, ROCm on AMD (needs `/dev/kfd`, i.e. the amdgpu driver), CPU otherwise.

The script checks for the compiler and ffmpeg first and tells you the install command for your distribution if one is missing. To run it from a terminal instead of the button: `bash /usr/lib/USKMaker/_up_/scripts/setup-sidecar.sh` (`.deb`/`.rpm`), or `bash scripts/setup-sidecar.sh` from the repository.

### macOS (Apple Silicon)

Starting with the release after `v2.18.0`, an Apple Silicon (`arm64`) `.dmg` will be attached to GitHub Releases (Intel Macs are not supported). Because the package is not signed with an Apple Developer account, Gatekeeper blocks it on first launch — after dragging the app to `Applications`, run once in Terminal:

```bash
brew install ffmpeg-full
xattr -cr /Applications/USKMaker.app
```

To build from source (tested on a MacBook Air M4, 16 GB):

```bash
xcode-select --install          # compiler, if you don't have it yet
brew install node rust ffmpeg-full
git clone https://github.com/walterfr/UltraStarKaraokeMaker.git
cd UltraStarKaraokeMaker
bash scripts/setup-sidecar.sh   # same as the "Set up AI environment" button
npm ci
npx tauri build --bundles app   # src-tauri/target/release/bundle/macos/USKMaker.app
```

`ffmpeg-full` is needed because Homebrew's regular `ffmpeg` has no `libvorbis`. Vocal separation (Demucs) runs on the Apple GPU through Metal (MPS) and falls back to the CPU if that fails; `USKMAKER_NO_MPS=1` turns it off. Everything else runs on the CPU. **Pending verification on macOS:** microphone and MIDI keyboard.

### Option B — Development environment

#### 1. Python sidecar

```powershell
cd python-sidecar
python -m venv venv
.\venv\Scripts\Activate.ps1
python -m pip install --upgrade pip
pip install torch torchaudio torchvision --index-url https://download.pytorch.org/whl/cu126
pip install -r requirements.txt
python -c "import torch; print('CUDA:', torch.cuda.is_available())"
```

If `CUDA` returns `False`, review your driver/CUDA version before continuing (the pipeline was designed to run on GPU).

> **Note:** WhisperX downloads models on first run and may ask for a Hugging Face token. Set it via the `HF_TOKEN` environment variable or through `huggingface-cli` login. **Never** put the token in the code.

On Linux the steps are the same, with `python3.12 -m venv venv` and `source venv/bin/activate`; pick the PyTorch index for your GPU — `cu126` for NVIDIA, `rocm6.4` for AMD, `cpu` without a GPU.

#### 2. Tauri app

```powershell
npm install
npm run tauri dev
```

## Usage

### Quick start

1. **Choose the source** in the **YouTube link** or **Local file** tab.
2. Fill in **Title** and **Artist**, and check **Song language**.
3. Paste the **Song lyrics** — **one line per sung phrase** — or click **Search lyrics (LRCLIB)** to fill them from the title + artist.
4. Choose the **Output folder**: the package is created in an `Artist - Title` subfolder (the UltraStar collection convention; point it at the game's `Songs` folder and you're done).
5. Click **Generate UltraStar package**. When it finishes, open **Review alignment** to check and fix anything that needs it.

### Options and special cases

Reference for the fields that aren't needed in the minimal flow. Labels are the ones in the interface.

- **Download a YouTube music video for the background** (local file): downloads a video **just for the background** (`#VIDEO`) — the package audio remains your file (great for CD-ripped collections, with better quality than YouTube). Provide the video link or leave it blank for an automatic search by artist + title; if no video is found, the package ships with the cover only.
- **Local video:** if the local file is already a **video** (mp4, mkv, webm, mov), that video becomes the package `#VIDEO`, copied as is, and nothing is downloaded (mp3/m4a/flac with embedded cover art stay audio only).
- **Title, artist and language:** the app checks the lyrics offline and warns if the text seems to be in a different language, with a 1-click button to switch. In local-file mode, title and artist are **auto-filled from the file's tags** — only fields you haven't typed yet; double-check before generating.
- **Manual BPM (optional):** left blank, the BPM is detected automatically, and the detector fixes the common "half/double" tempo error. If you fill it in, the value goes into the package exactly as typed.
- **Lyrics:** write repeated choruses out in full, as many times as they are sung (don't use "(2x)"); otherwise the repetitions get no notes. When a synced version comes from LRCLIB, its line timings still help the alignment.
- **Duet (two voices):** tick **Duet (two voices)** and, in the lyrics, start each singer's lines with a tag — `P1:`, `P2:`, or `P1&P2:` (when they sing together). A line with no tag stays with the previous singer. The package comes out in the community duet format: `#P1`/`#P2` headers (names derived from the artist, e.g. "Elton John & Kiki Dee") and a body split into two `P1`/`P2` blocks.
- **Audio format:** choose between **OGG** (default) and **MP3**.
- **Max video resolution:** caps the downloaded video (defaults to **1080p** to avoid oversized 4K downloads).
- **Keep the backing vocals:** isolates and mutes only the lead singer, keeping background harmonies in the instrumental track (requires **Instrumental only (no guide vocal)** enabled).
- **The input is vocals only:** for a cappella or a vocal track exported from a project, skips the vocal separation (`--skip-separation` in the CLI). Applies to the current song only; the instrumental becomes silence, so backtrack, backing vocals and separate tracks are ignored.
- **YouTube cookies** (under **Advanced**): for restricted videos that prompt for sign-in ("Sign in to confirm you're not a bot"), enable the option and select your browser.
- **Queue:** to process several songs at once, use **+ Add to queue** and then **Generate queue (n)**: they run one after another without reopening the app, with the AI models already loaded (from the second song on, alignment is much faster).
- **Essentials only (deletes .lrc/.log/.json) ⚠:** at the end of the queue, deletes the helper files from each folder — the package stays lean and still reviewable: when you open the `.txt` in Review, USKMaker recreates `song_data.json` (without the alignment confidence colors, which only generation measures). It is under **Advanced**.
- **Resulting package:** contains the UltraStar `.txt`, the `.ogg`/`.mp3` audio, the `[CO].jpg` cover (when found) and, if requested, the `.mp4` video. It can be loaded in UltraStar Deluxe, UltraStar Play, or Vocaluxe.
- **Make karaoke video (.mp4):** also produces an `Artist - Title (Karaoke).mp4` — the lyrics filling in syllable by syllable over the background, on exactly the timing the alignment already measured. It plays on any TV, phone or USB stick, with no game installed. The background is the package video when there is one, otherwise the background art or the cover; the audio is whatever the package uses, so **Instrumental only (no guide vocal)** and transpose carry over automatically. Rendering happens last and is non-fatal: if it fails, the UltraStar package is still complete. The subtitle file it renders from is left in the folder as `_karaoke_subs.ass`, so the look can be tweaked and re-rendered in seconds from the review screen without running the AI again.
- **Review alignment** (at the end of generation, or "Review an existing package..." on the home screen) opens the integrated review editor:
  - Listen to the song (full mix or vocals only).
  - Drag notes across time and pitch, split syllables, adjust phrase breaks and shift global GAP.
  - Handy pitch reference via the interactive **piano roll** and bulk note-type changes (Normal, Golden, Freestyle, Rap).
  - **🎤 Sing along:** turn on your microphone (shortcut `M`) to draw your live vocal pitch over the notes in real time.
  - **🎹 MIDI keyboard and on-screen piano:** play the melody over the song on a MIDI keyboard or on the piano below the editor (click or drag). With **⏺ Record** (shortcut `R`) each note takes the pitch of the key held during it; **🥁 Click** (shortcut `T`) turns on a metronome.
  - **DAW-style editing:** **✂ Slice** (shortcut `S`) cuts a note in two, and the second part becomes `~`, the same word on another pitch; `Ctrl+E` splits at the playhead; `Ctrl+C`/`Ctrl+X`/`Ctrl+V` copy, cut and paste at the playhead; `Ctrl+D` duplicates (on a single note, it carries the word on with `~`).
  - Safe saving: edits are never lost on error, and generating again keeps automatic `.bak` backups.

### Tips for other languages (Japanese, Chinese, etc.)

- **Languages without spaces (*scriptio continua*)**: USKMaker segments words and notes by spaces (` `). For songs in Japanese (Kanji/Kana) or Chinese, prefer pasting lyrics in **Romaji / Pinyin** with standard word spacing. If pasting in original characters, separate words/morae manually with spaces (*wakachigaki*), otherwise the entire line is treated as a single oversized note.
- **Initial acoustic model download**: non-Latin scripts automatically trigger dedicated acoustic models in WhisperX (e.g. ~1.26 GB for Japanese). When running such a language for the first time, the download runs in the background during the *"Aligning lyrics with audio"* step and may appear frozen for a few minutes depending on your internet connection; subsequent songs will reuse the cached model on disk.

## Common problems

- **The first song looks stuck on a step:** the first time, the AI models are downloaded (a few GB). Watch the log; it won't download again next time.
- **Header shows "⚠ GPU … running on CPU":** the installed PyTorch can't see the card. Click **Update AI tools** (rebuilds the environment with your GPU's PyTorch) and check the driver.
- **YouTube asks you to sign in ("Sign in to confirm you're not a bot"):** under **Advanced › YouTube cookies**, pick the browser where you are signed in to YouTube.
- **Chorus without notes or "squeezed" lyrics:** the lyrics must spell out every repetition; "(2x)" and "[Chorus]" are not expanded (the app warns when you paste). An `.lrc` from another version of the song (live, remix) also misaligns: the app compares the duration and warns.
- **Lines off time in the result:** use **Review alignment** and the keys `L` (next line to review), `H` (anchor the line start at the cursor) and **Realign with anchors**; generating again can also help, because vocal separation varies a little each time.
- **Linux: setup stops asking for a compiler or ffmpeg:** install what it tells you (see Option A Linux) and click again.

## Project status

Fully functional end to end through the GUI. All scoped milestones are complete:

- **Python pipeline** — playable package generation validated with real songs.
- **Rust core** — `.txt` writing with output identical to the Python prototype, covered by tests.
- **Tauri + UI integration** — complete flow through the interface: environment check on startup (AI/ffmpeg/GPU), real-time lyric validation (catches "(2x)", "[Chorus]", .lrc timestamps before burning GPU time), step list with state and typical duration, a cancel button that kills the process tree, collapsed technical log and a result with cover, metadata and per-confidence note counts. Preferences and window state persist across sessions.
- **Metadata and video** — title/artist auto-filled from the file's tags; automatic cover/year/genre (local and network sources); `#BACKGROUND` image (optional fanart.tv, with cover fallback) and optional YouTube video in the package.
- **Distribution** — NSIS installer on Windows, `.deb`/`.rpm`/AppImage on Linux, plus assisted AI environment setup (`setup-sidecar.ps1` / `setup-sidecar.sh`).
- **Manual review** — integrated Yass-style editor: waveform timeline, playback (mix or vocals only), note editing by drag/keyboard, phrase breaks, global GAP and undo/redo; saving rewrites `song_data.json` and regenerates the `.txt` through the Rust core.

## Support the project

USKMaker is free and open source. If it helped you, consider supporting it through [GitHub Sponsors](https://github.com/sponsors/walterfr), [Ko-fi](https://ko-fi.com/walterfr) or [Buy Me a Coffee](https://buymeacoffee.com/walterfr).

Pix (Brazil) and transfers in US dollars or euros (Wise): [walterfr.com.br/apoie](https://walterfr.com.br/apoie)

## Version history

What changed in each version is in the [CHANGELOG](CHANGELOG.en.md). Installers live on [Releases](https://github.com/walterfr/UltraStarKaraokeMaker/releases).

## License

MIT. See the [LICENSE](LICENSE) file.

> **Note on third-party models:** USKMaker's source code is licensed under the MIT License. The default forced-alignment acoustic model (`torchaudio.pipelines.MMS_FA`, by Meta AI), downloaded locally at runtime, has weights licensed under **[CC-BY-NC 4.0](https://creativecommons.org/licenses/by-nc/4.0/)** (non-commercial use). For commercial use, run with `--aligner whisper` (command line only; the app always uses MMS_FA as the main aligner).

## Acknowledgements & Community

Special thanks to everyone who contributed code, testing, bug reports, feature suggestions, and financial support to make USKMaker possible!

- **GitHub Contributors & Community**: [@osklu002](https://github.com/osklu002), [@DJ-Joel](https://github.com/DJ-Joel), [@Alejololer](https://github.com/Alejololer), [@angelrdgzrivero](https://github.com/angelrdgzrivero), [@mur1nu](https://github.com/mur1nu), and everyone who submitted issues, feedback, or starred the repository.
- **Supporters & Donors**: Heartfelt gratitude to everyone supporting the project via GitHub Sponsors, Ko-fi, Buy Me a Coffee, and Pix. Your support keeps development independent and actively maintained.

## Credits

Built on top of: [WhisperX](https://github.com/m-bain/whisperx), [Demucs](https://github.com/facebookresearch/demucs), [librosa](https://librosa.org/), [SwiftF0](https://github.com/lars76/swift-f0), [yt-dlp](https://github.com/yt-dlp/yt-dlp), [Tauri](https://tauri.app/), [MusicBrainz](https://musicbrainz.org/), [Cover Art Archive](https://coverartarchive.org/), [iTunes Search API](https://developer.apple.com/library/archive/documentation/AudioVideo/Conceptual/iTuneSearchAPI/), [Deezer API](https://developers.deezer.com/api), [Last.fm](https://www.last.fm/api) and [Discogs](https://www.discogs.com/developers). Flow inspiration: [UltraSinger](https://github.com/rakuri255/UltraSinger).

Ideas from UltraSinger (MIT, by [rakuri255](https://github.com/rakuri255)) reimplemented here, without reusing its code: lyric numbers aligned by what is sung (PR #188), `#GAP` in 10 ms steps (issue #29), the melisma calibration (prompted by issue #233), the 65–1050 Hz pitch range (PR #334), the language warning by vote (PR #332), video detection that ignores embedded cover art (PR #330) and the vocals-only input option (PR #295).

The v2.6.0 improvements (H.264/avc1 preference in `yt-dlp`, emoji stripping in video titles, `- Topic`/`VEVO` cleanup in channel names and itch.io publishing) were inspired by [Karaokiza](https://github.com/vicsaizo/Karaokiza) (MIT), by [vicsaizo](https://github.com/vicsaizo).

---

Made with ♥ in Fortaleza-CE, Brazil by [@prof.walterfr](https://www.instagram.com/prof.walterfr)
