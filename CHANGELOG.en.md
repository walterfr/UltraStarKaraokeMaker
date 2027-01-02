# Changelog

All notable changes to USKMaker. *(Português: [CHANGELOG.md](CHANGELOG.md))*

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Pride Versioning 0.3.0](https://pridever.org/) (`PROUD.DEFAULT.SHAME`).

## [Unreleased]

### Changed

- **Karaoke video (`.mp4`)**: uses `scale` with `force_original_aspect_ratio=decrease` + dark `pad` (`#0D1220`) to show square/vertical backgrounds in full without zoom or cropping, and alternates phrases in two fixed slots of the same size and color (white → amber) with no grey preview or jumping.

## [2.20.0] - 2026-12-30

Seven contributions by @Gacek56: backups in Review, previous cover kept, song back in the form, a preview of the AI tools update, marks in the lyrics, the video from the song's link and a Polish installer.

### Added

- **Dated backups** in Review: the first Save after opening keeps the previous `.txt` and `song_data.json` with the date in the name (`.bak`, ignored by the game), and the **Backups...** button lists and restores any of them (the current version becomes another backup, so it can be undone). Generating again also keeps a dated copy instead of overwriting the single one. Contributed by @Gacek56 (#76).
- **The previous cover and background stay in the folder** with the date in the name when another picture replaces them; trying several in the same window leaves no copies. Contributed by @Gacek56 (#81).
- When the generation of the song typed in the form fails or is cancelled, it **goes back to the form** to be fixed and tried again (unless another song was typed meanwhile). Contributed by @Gacek56 (#79).
- **Update AI tools** first shows what would change (current → new version of each package, installing nothing) and, at the end, what really changed. When everything is up to date, **Reinstall anyway** still runs the setup, which also repairs missing files. Contributed by @Gacek56 (#80).
- **Section headers and languages in the lyrics**: lines like `[Chorus]` are ignored, and tags like `[EN]` mark parts in another language (syllable splitting, numbers and romanization; the aligner stays in the song language). Contributed by @Gacek56 (#75).
- **Download what's missing** uses the video from the song's own link; without a link it shows up to five videos to choose from, closest in length first. Contributed by @Gacek56 (#82).
- **Windows installer in Polish and with a choice of language** in the first window (English when Windows is in none of the three); the program starts in the chosen language. Updates do not stop at this window. Contributed by @Gacek56 (#83).

## [2.19.0] - 2026-12-30

Four contributions by @Gacek56: test the song in UltraStar Deluxe, a video frame as cover or background, the voice curve in Review and Polish prepositions.

### Added

- **Test in UltraStar**, in the queue and in Review: opens the installed UltraStar Deluxe straight in the song and closes it at the end, using the game's own `-song` option (version 2026.12.1 or later). The game is looked for in the usual folders; another one can be chosen in **Options > Advanced**. In Review, pending changes are saved first, after a confirmation. Contributed by @Gacek56 (#69).
- **Frame from the video** in the cover window: pick a moment of the package's video for the cover (a movable square) or the background (the whole picture). Contributed by @Gacek56 (#71).
- **Voice curve** in Review: the measured pitch of the singing is drawn under the notes and shows where a note does not match the voice. Contributed by @Gacek56 (#72).
- **Polish**: "w" and "z" go on the first note of the next word ("w do-mu"), because they have no vowel and are not a syllable. Contributed by @Gacek56 (#70).

## [2.18.1] - 2026-12-30

Windows fix: an AI environment created before v2.15.2 is now detected and repaired by the setup.

### Fixed

- **Windows: an AI environment without the Visual C++ DLLs no longer shows as ready.** An environment created before v2.15.2 passed the startup check and only broke during generation (`libtorchaudio.pyd (or one of its dependencies)`). The startup check now looks for `vcomp140.dll`, `msvcp140.dll` and `msvcp140_1.dll` and, if one is missing, asks to run the setup again, which installs them.

## [2.18.0] - 2026-12-29

macOS (Apple Silicon) support, Polish interface, cover picker dialog, and improvements to lyrics search and YouTube link validation.

### Added

- **Get cover** in the queue, in Review and in the package panel: pick an image from YouTube, iTunes or Deezer, paste a link or use a file. It becomes the cover and the background, and the notes do not change. The automatic search also checks the iTunes store of the song language and, with no cover at all, uses the video thumbnail.
- **Search Tekstowo / Letras**: for Polish and Portuguese songs, a button next to **Search lyrics** opens a search on tekstowo.pl or letras.mus.br in the browser. The language comes from the lyrics or the title; when they do not tell, the chosen one counts.
- **Polish interface**: **PL** button next to PT and EN, including the error messages. The technical log stays in English.
- **Search lyrics** retries without the extras in the title ("(Official Video)", "feat.") when the exact query finds nothing, and lists **other versions of the lyrics** to choose from. Timings are only used when the artist and the duration match.
- **macOS (Apple Silicon)**, built from source: `setup-sidecar.sh` sets up the AI environment, vocal separation runs on the Apple GPU (Metal/MPS) with fallback to CPU, and Tauri builds a `.app` with icon and microphone permission. Microphone and MIDI keyboard still to be verified. Windows and Linux are unchanged.

### Fixed

- A YouTube **search, playlist or channel** link is refused right away, with a note to use the video link. Before, yt-dlp downloaded every result and the queue never moved on.
- **Polish** lyrics are split into syllables with the Polish dictionary instead of the Portuguese one ("dzi-siaj", not "dzi-si-aj"): 71 of 75 hand-split words match, up from 24.
- **Review**: a confirmed note no longer counts as doubtful because of a pitch jump, so the counter can reach zero.
- **Review**: **Confirm line** also works with no note selected: it takes the line under the playback cursor.

## [2.17.0] - 2026-12-27

Interface reviewed after a first-time user evaluation: grouped options, accessible help and labels, Review opening at a suspect line and GAP from the first sung note.

### Added

- **Review**: **1st note to cursor** button, next to GAP: shifts the whole song so the first sung note starts at the playback cursor (requested on Reddit).
- **README**: **Common problems** section, requirements split into "to use it" and "to develop", and "Usage" as a **Quick start** plus an options reference.
- **Grouped options**: "Extra outputs", "Audio" and **Advanced** (collapsed; shows how many differ from the default). The Whisper model and YouTube cookies moved to Advanced.
- **Suspect lines in the result** open Review right at them. Result files are shown by name ("Chart", "Audio"), with the full path on hover.
- Generating with lyrics warnings ("(2x)", "[Chorus]") asks for confirmation. An empty required field gets focus. When generation ends, the screen scrolls to the result.
- Without a GPU, the steps say they are much slower on CPU; separation and alignment warn that the first song downloads the models.
- **About**: link to report a problem and a license note (MIT code; MMS_FA weights CC-BY-NC 4.0). Pix is hidden in the English UI.

### Fixed

- Clicking an option's help **?** checked or unchecked the box. The **?** now only shows the help, and keyboard and screen reader users can reach it too.
- The form fields (link, title, artist, lyrics, language, BPM, folder...) now have associated labels: clicking the text focuses the field and screen readers name it.
- **About** closes with `Esc`. Validation errors are announced to screen readers.
- The language warning in the result showed raw codes ("en", "pt") and said the lyrics were "transcribed" even when pasted. It now shows the language name.
- **Keep the .lrc line timings** (formerly "Strict .lrc line boundaries") is disabled when there are no synced lyrics. Options that depend on another one appear dimmed.
- Labels without jargon: "Backtrack" became **Instrumental only (no guide vocal)** and "Verification mode" became **Extra line check**.
- In Review, "Next flagged" and "Next suspect" became **Next doubtful note** and **Next line to review**. "Alignment accuracy" became **Recognition model (Whisper)**, and its help explains that the main alignment does not use that model.
- CLI: `--lyrics` is no longer required (without it, the lyrics are transcribed from the audio). `--title`, `--artist`, `--language` and `--out` got help texts, `--help` has an example, and `--gap-ms` works alongside `--gap_ms`.
- README: "Essentials only" keeps the package reviewable (the README said the opposite), React 19, setup time and size matching the app.

## [2.16.1] - 2026-12-26

Fix for the first Snap Store release.

### Fixed

- **Snap**: the store rejected the package with `nonexistent icon path`, because the shortcut (`.desktop`) referred to the icon by its theme name. It now points to the PNG inside the snap.

## [2.16.0] - 2026-12-26

Syllable splitting learned from hand-made charts, sing-along difficulty and calibration, export for USDB, and YouTube subtitles as lyrics.

### Added

- **Sing-along difficulty, as in UltraStar:** with the microphone on (`M`) in Review, pick Easy (±2 semitones), Medium (±1) or Hard (exact note); the octave doesn't matter, as in the game. The trace turns white where you hit, and the piano roll corner shows your hit rate over the last 5 s. Freestyle notes don't count; in a filtered duet, only the visible singer counts.
- **Calibrate the microphone delay:** the "Calibrate" button plays 6 clicks and measures how late your voice arrives (speakers, mic, processing); you can also set it by hand in ms. If echo cancellation removes the click, clap along.
- **Export for USDB (.txt):** a button in Review, next to MIDI, that saves a copy of the chart for upload to usdb.animux.de: no local file headers (`#MP3`, `#COVER`, `#VOCALS`...), the YouTube link in `#VIDEO:v=<id>` as usdb_syncer reads it, and CRLF line endings. It is saved outside the song folder, so the game doesn't list a `.txt` without audio.
- **Use YouTube subtitles as lyrics:** with a YouTube link, the button next to "Search lyrics" fetches only the subtitles (manual first; automatic in the original language before translated ones), strips marks like `[Music]` and the rolling repeats, and loads them as unapproved synced lyrics, like LRCLIB's. Automatic subtitles need review.

### Changed

- **Syllable splitting learned from hand-made charts** (English, Portuguese, Spanish, German, Italian, French and Japanese romaji), with the tables and rules from [Tune Studio](https://github.com/byzeni/tunestudio) (MIT). Words of 2+ syllables split as in the chart, measured on the library: English 42% → 70%, Portuguese 77% → 88%, Spanish 68% → 93%, German 59% → 93% (the tables come from USDB charts, like the library; with the rules only, without the word table: English 43% → 70%, Spanish 70% → 94%). On the 55 test songs, correct syllable starts 0.630 → 0.637 and fully correct notes (with the end) 0.239 → 0.244; nothing got worse.

## [2.15.2] - 2026-12-23

Re-pitch only the selected notes, and generation on PCs without Visual C++.

### Added

- **Re-pitch only the selected notes:** with one or more notes selected in Review, the "🎯 Re-pitch (AI)" button measures only those and leaves the pitch of the others alone. A long note (0.8 s or more) whose pitch changes is split into a note plus "~" continuations, each with its own pitch, the same way generation handles sustained syllables. If the note came out short, stretch it to the end of the singing first. One Ctrl+Z undoes it. With nothing selected, the button works as before.

### Fixed

- **Generation on PCs without the Visual C++ Redistributable:** the separation failed with `Could not find module ... libtorchaudio.pyd`, because `torchaudio` needs `VCOMP140.DLL`, which Windows does not ship (`onnxruntime` and `torch` need `MSVCP140_1.dll` and `MSVCP140.dll`). The setup now installs these DLLs when they are missing, without admin rights, and the final check loads `torchaudio`. Found in the Microsoft Store certification. If your generation failed this way, click "Update AI tools".

## [2.15.1] - 2026-12-21

Edit songs from other sources without damaging the chart (#58), and phrase breaks in harmonies (#55).

### Fixed

- **Saving no longer drops data from an imported chart (#58):** `#PREVIEWSTART`, `#EDITION`, `#START`, `#END` and any other header USKMaker does not use are kept, and so is the position of phrase breaks. If you saved a song from another source in 2.15.0, check those headers.
- **Save writes to the `.txt` that was opened (#58):** a chart with a different name used to be left without the edits while a second `Artist - Title.txt` appeared. In old duets with two `.txt` files, Review opens the current one, not `[DUET].txt`.
- **Charts that did not open or opened incomplete (#58):** Windows-1252 files, files with a BOM, with only `#AUDIO`, or with `#RELATIVE:yes`.
- **Imported duets:** notes from both singers are loaded in time order, and notes sung by both come back as "Both".
- **Harmonies on a single line (#55):** one singer's harmonies now break the phrase together with the other singer, in the `.txt` and in the verse list. To fix an existing duet, open it in Review and save.

## [2.15.0] - 2026-12-18

Import `.txt` charts without helper data and separate duet singers in review (#58, #55).

### Added

- **Per-singer duet editing (#55):** P1/P2/Both selector in the review toolbar; notes outside the selected singer become translucent and cannot be selected. The verse list now separates P1 and P2.

### Fixed

- **Review without helper data (#58):** packages with a `.txt` chart and audio remain reviewable after helper files are cleaned. USKMaker imports the chart on open, recreates `song_data.json`, and falls back to the chart if that JSON is invalid.

## [2.14.3] - 2026-12-17

Duet fixes in the review screen (#54, #55, #56).

### Fixed

- **Properties of several notes (#54):** with two or more notes selected, "Type" and "Singer" spilled out of the property bar and covered the legend (a 2.14.2 regression). They now sit in a row, inside it.
- **Harmonies marked red (#55):** in duets, the pitch-jump warning compares each note only with its neighbors from the same singer; two voices in harmony are no longer flagged.
- **MIDI melody in duets (#55):** P1 and P2 notes at the same time now sound together (before, only one did).
- **Two `.txt` files in duet packages (#56):** generation created both `Artist - Title [DUET].txt` and `Artist - Title.txt`, and only the second one received the edits made in the review screen. New duets no longer get the `[DUET]` suffix (in the `.txt`, audio and images), and in older packages that only have the `[DUET].txt`, "Save" rewrites that file. If a package already has both, the current one is the file without `[DUET]`; the other can be deleted.

## [2.14.2] - 2026-12-16

Review screen fixes: per-singer overlap checks in duets and a piano roll that no longer changes size (#51, #52).

### Fixed

- **Overlaps in duets (#52):** notes from different singers may sound at the same time, so they no longer raise a validation warning, and "Auto-fix overlaps" no longer shortens one singer's note because of the other. "Both" notes count for the two singers, and a real conflict within one singer is now found even with a note from the other in between.
- **Piano roll no longer changes size (#51):** the note property bar is always visible, with a fixed and shorter height (disabled when no note is selected). Phrase break and note time moved onto the same row as the fields, and messages and validation warnings sit on the right with their own scrolling.

## [2.14.1] - 2026-12-14

Review screen fixes: pinned header and footer inside the window, and high-contrast duet colors (#45, #46).

### Fixed

- **Review screen keeps header and footer fixed (#45):** the review screen now uses a `100vh` flex layout so the header, toolbar, piano keyboard and note inspector stay pinned in view while the piano roll fills the remaining space and redraws automatically (`ResizeObserver`) when panels open or close. Mouse wheel scrolling on the piano roll (non-passive `wheel` listener) and verse-list tracking now stay contained without scrolling the outer window.
- **Duet color contrast and legend (#46):** singer strips in the review screen now use cyan (`P1`), pink (`P2`), and lime green (`Both`) at 4 px height, with a dedicated singer legend shown whenever duet mode is active.

## [2.14.0] - 2026-12-12

Duet in the review screen and fixes reported by @AriesBreath (#44, #45, #46, #47).

### Added

- **Duet in the review (#46):** "Duet" box in the review toolbar; in duet mode each note gets a coloured strip with its singer (P1 blue, P2 pink, both lilac), the inspector shows and changes the singer of the note (or of the selected group), and keys `1`, `2` and `3` move the selected note's line to P1, P2 or both. A note with no singer takes the previous one's on save, so it doesn't vanish from the `.txt`.

### Fixed

- **Setup estimate:** the setup screen promised ~2 GB and ~10 min; in the Store package test (Dec 10) the download took ~1 h (the PyTorch build for GPUs alone is ~2.7 GB). The text now says several GB and 10 min to 1 h.
- **MIDI melody on pause (#44):** pausing with the playhead on a note left the melody sound on; it now stops together with the audio.
- **Note name in the inspector (#47):** the selected note's pitch also shows the note name (e.g. `-5 (G3)`).
- **Review on large screens (#45):** the review screen uses the full window width and the notes area grows with the height (it was stuck at 380 px); the screen scrolls when it does not fit.

## [2.13.1] - 2026-12-10

Fixes the Microsoft Store version, which could not set up the AI environment, and adds language and short lyrics warnings.

### Added

- **Automated Microsoft Store publishing:** the `.github/workflows/publish-msstore.yml` workflow (chained from `build-windows.yml` on `v*` tags) downloads the generated `USKMaker_v*.msix` from the Release and publishes it to the Microsoft Store (`9PM26VDJM55R`) via `msstore` CLI, with optional manual draft mode (`--noCommit`).
- **Language warning in the result:** when auto-transcription finds that the vocals are in a different language from the chosen one, the warning now shows in the end-of-generation summary, not only in the log.
- **Short lyrics warning:** when you paste the lyrics, the app warns if there are few words for the audio length (under 30 per minute), a sign of a repeated chorus left out. Measured on the 1,956 charts of the reference library: fires on 2.8% of complete lyrics and on 30% of lyrics without the repetitions (in songs where repetition is at least 30% of the lyrics).

### Fixed

- **Microsoft Store version missing the AI files:** the MSIX package kept the sidecar code and the setup script in a folder the app does not look in, so a Store install could neither set up the environment nor generate songs. It affected every MSIX up to v2.13.0.
- **Microsoft Store version without its own updater:** when installed from the Store, the app no longer offers the GitHub installer, which would create a second copy of USKMaker; the Store handles updates.

## [2.13.0] - 2026-12-04

Language warning in auto-transcription, minimum 1-beat gap between notes, and reorganized code.

### Added

- **Language warning in auto-transcription (D3):** without lyrics, the app votes the vocal language over up to 5 spread-out 30 s windows and warns in the log when it differs from the chosen language (confidence ≥ 0.6). It does not switch the language. Measured on the 57 seed-set songs: the vote gets 57/57, against 51/57 looking only at the first 30 s (Whisper's default).

### Changed

- **Code reorganized (F2):** `App.tsx`, `ReviewScreen.tsx` and `main.rs` were split into smaller modules, with no behavior change.

- **Minimum 1-beat gap between consecutive notes:** adjacent notes in the same singer track that used to touch (`gap = 0`) now keep at least 1 beat of spacing by trimming 1 beat off the end of the preceding note when its duration is ≥ 2 beats — no note onset (`start_beat`) is ever shifted and 1-beat notes stay untouched. Prevents pitch-detection windows in UltraStar engines from bleeding across note boundaries and gives singers slightly more timing forgiveness (measured across 1,967 human-made USDB charts: 68.1% keep ≥ 1 beat everywhere, median `gap = 0` rate is 0.0%).

## [2.12.0] - 2026-12-04

Sync: line fusion with Whisper, LRCLIB `.lrc` with slack, missing chorus warning and manual anchor in the Review; pitch in the C2–C6 range; local video as background.

### Changed

- **Verification mode on by default (C7):** Whisper now checks where each line starts in every song, which improves the suspicious-line mark in the Review (finds about 80% of the wrong lines, versus 66%). It turns itself on only when the app runs on the GPU (about 20 s more per song; minutes on the CPU); turn it on or off with the "Verification mode" checkbox or `--verify-alignment` / `--no-verify-alignment` in the CLI.
- **Line fusion with Whisper (C1):** when Whisper has already run (arbitration or verification mode), a run of lines where CTC placed a word on silence and starts more than 1 s away from Whisper now takes Whisper's timings, keeping the order of the neighbouring lines. Simulated on the 55 seed-set songs with verification mode: `w_1s` 0.878 → 0.882, 2 songs improve by more than 0.05 and none gets worse.
- **Pitch in the C2–C6 range (I1):** the pitch detector now looks for the note between 65 and 1050 Hz (it used to go up to C7). Harmonics and screams above C6 turned into absurd notes; measured on the 55 seed-set songs, the correlation of the pitch contour with the gold rises from 0.688 to 0.721 (20 songs improve, none gets worse) and the ±2-semitone hit rate (modulo 12, as the game compares) does not change.

### Added

- **Manual anchor in the Review (C6):** select a note, play the song up to where that line really starts and press "Anchor start here" (shortcut `H`); the line shows the anchor (⚓) in the verse list. With 1, 2 or 3 anchors around a misplaced section, "Realign with anchors" redoes the CTC alignment only there, each anchor as a block boundary (the same machinery as an approved `.lrc`), and rebuilds that section's notes (syllables, melisma, pitch) as the generation does. Lines before the 1st anchor and after the last anchor's line do not change, nor do the edits already made to them (only the tail of a previous-line note running past the 1st anchor is shortened); an anchor before the start of a previous-line note, or on top of the next line, is refused with the reason. The 1st word of each anchored line turns green ("checked"). The vocals are not separated again: it uses the vocal stem in `_work`, the package's `[VOC]` or, without them, the package audio (less precise). The result is a normal edit: `Ctrl+Z` undoes it and it only reaches the disk when you save.
  - Simulated on the seed-set caches (55 songs, stored emissions, CPU; `eval/anchor_sim.py`): anchoring the 1st line more than 1 s off the gold and the next good line, over the 66 lines between the anchors (39 songs) the median start error drops from 1.07 s to 0.09 s; lines more than 1 s off the gold, 53% → 14%; 34 improve and 2 get worse by more than 0.3 s (both were already more than 6 s off).
- **Missing chorus warning (C5):** when a long stretch with voice has no lyric word and a pair of lyric lines fits there, the generation log warns the minute and the lines and asks you to write the repetition out. It only warns; the alignment does not change. Simulated: flags 53–65% of the lyrics with the chorus left out, with 7% false alarms on complete lyrics.
- **LRCLIB `.lrc` with slack (C3):** each line of the downloaded `.lrc` becomes an anchor with 1 s of tolerance in a single global alignment, instead of cutting the song into blocks at the exact time. Measured on the 55 seed-set songs: ties with an exact `.lrc` and, with lines off by ±2 s, `w_1s` 0.851 → 0.865 (11 songs improve, 4 get worse). A `.lrc` you approved and the strict-limits option keep the exact cut.
- **Local video becomes the background (I3):** picking a video file (mp4, mkv, webm, mov) as the source now puts that video in the package as `#VIDEO`, copied as is (no transcoding), with no `#VIDEOGAP` (audio and video are the same recording) and no YouTube music-video download. "Is a video" is decided by ffprobe ignoring embedded cover art (`attached_pic`): mp3/m4a/flac with a cover stay audio only.
- **"The input is vocals only" (I4):** for a cappella or a vocal track exported from a project, the checkbox (per song, never saved as a default) or `--skip-separation` in the CLI skips the separation. The instrumental becomes silence of the same length (in YARG `song.ogg` is silent and the voice is only in `vocals.ogg`), BPM and key are measured on the vocals, the 4c rescue's 2nd separation does not run, and backtrack, backing vocals and separate tracks are ignored with a warning. The 4b rescue (lead vocal) still applies.

### Fixed

- **Rescue that squeezed the whole lyrics into one stretch:** when the isolated lead vocal comes out almost silent, Whisper's realignment with no anchors could win the rescue and the arbitration for having "zero interpolated words" (Blood On The Dance Floor with Roformer: `w_1s` 0.74 → 0.02). With fewer than 5% anchored words, realigned words now count as unmeasured. No song changes in the production Demucs caches.
- **MIDI keyboard connected twice:** the automatic connection when opening the Review and a click on "MIDI keyboard" at the same time (or React's double effect in `tauri dev`) opened the keyboard twice, and the first pair of listeners stayed alive with no way to close it (each key arrived twice). A connection in progress now ignores the second request.
- **Undo after recording with `R`:** the recording pass kept a single undo point at the 1st changed note; a manual edit in the middle of the pass (drag, split, undo...) then shared the same `Ctrl+Z` with the notes recorded after it. Now, after any other edit, undo or redo, the next recorded note opens a new undo point.

## [2.11.0] - 2026-12-02

Contribution by @FLoggedful (PR #40). Thank you!

### Added

- **AMD GPU on Windows (ROCm):** with no NVIDIA card, "Set up AI environment" now recognizes a Radeon RX 6000, RX 7000 or RX 9000 and installs PyTorch with ROCm from AMD's nightly builds for the card's family (a Radeon used to stay on the CPU). Whisper moves to the GPU too, through CTranslate2's official ROCm build (if that fails, only Whisper stays on the CPU). The environment chip now shows the AMD card. `USKMAKER_ROCM_FAMILY=<family>` forces another family (or `cpu`).
  - Measured on an RX 6800 XT, same 5-min song, CPU (Ryzen 9 3900X) vs GPU: Demucs 2 min 36 s → 26 s; CTC alignment 1 min 33 s → 9 s; lead-vocal rescue (MelBand Roformer) 40+ min (estimated from its progress) → 1 min 32 s; Whisper medium on 90 s of audio 112 s → 12.4 s.
  - whisperx asks for torch 2.8, which AMD does not publish for Windows: on the AMD path the setup installs a pinned torch 2.9.1 (ROCm 7.13) over that pin, there only. NVIDIA and CPU do not change.
  - On Windows with ROCm the pipeline turns MIOpen off (AMD's build cannot compile the instance_norm/LSTM kernels that pyannote's VAD uses) and lets the two OpenMP runtimes of torch and CTranslate2 share the process.
  - If the ROCm torch cannot be installed (a nightly build pulled by AMD), setup falls back to CPU torch instead of failing; if the CTranslate2 ROCm build installs but does not import, the PyPI one is put back and Whisper stays on the CPU.

## [2.10.0] - 2026-11-30

Contributions by @FLoggedful (PRs #39, #41, #42 and #43). Thank you!

### Added

- **MIDI keyboard in the Review:**
  - New "🎹 MIDI keyboard" button connects every MIDI input (keyboards plugged in later are picked up too). On Windows input is read natively (`midir` crate), because WebView2 only offers the SysEx permission and Web MIDI would stay blocked; other systems use Web MIDI. The held key lights up on the piano strip and shows as a band at its pitch across the notes, to compare it with the note under the playhead.
  - On Windows the keyboard connects by itself when the Review opens; turned off with the button, it stays off next time.
  - "🔊 Keys" volume control (0 = mute, remembered between sessions): the keys play through a synth over the song, to find the melody by ear.
  - Horizontal piano below the editor (C2-C7, each white key named like the side strip): lights up the keys pressed on the MIDI keyboard or with the mouse. Clicking plays the note, dragging plays a glissando, and the mouse records just like the MIDI keyboard, so "⏺ Record" works with no keyboard at all.
  - "⏺ Record" (shortcut `R`): while the song plays, each note takes the pitch of the key held during it, on the MIDI keyboard or the on-screen piano. The key held longest within the note wins, so a press a little early or late, or a sloppy legato, does not move the neighbour's pitch. Timing does not change, only pitch; freestyle notes are skipped; each recording pass is a single `Ctrl+Z`.
- **DAW-style editing in the Review:**
  - "✂ Slice" (shortcut `S`, `Esc` to leave): clicking a note splits it there, on the nearest beat (a dashed line shows where). The second part becomes `~`, the same word carried on, and takes the end-of-word space, as the pipeline and the official editor write it; the phrase break moves to the end with it. `Ctrl+E` splits the selected note at the playhead.
  - `Ctrl+C`, `Ctrl+X` and `Ctrl+V` copy, cut and paste notes, with the phrase breaks between them; pasting starts at the playhead.
  - `Ctrl+D` duplicates the selection right after it. On a single note it carries the word on: a `~` note of the same length, stopping where the next note starts.
  - Each action is a single `Ctrl+Z`.
- **Tidier Review legend:** note colours become one row of items with short labels and no dashes, and the shortcuts move from a run-on line into a collapsible "⌨ Keyboard shortcuts" panel in four groups (Notes, Edit, Play and navigate, Play along) with drawn keys. Shortcuts that already existed but were not listed are included (`C`…`B`, `Tab`, `N`, `M`, `P`).
- **Metronome click in the Review** ("🥁 Click" volume control, 0 = off, which is the default; shortcut `T` turns it on and off without losing the volume): a click on each beat during playback, at the `#BPM` tempo (folded into 70-180 per minute) and lined up with the song's attacks, measured from the decoded audio, since `#GAP` is where the first note starts, not a downbeat.

### Changed

- **CI:** pull requests from forks build without signing the updater (GitHub does not hand the key to forks, and the build failed at signing).

### Fixed

- **AI Environment Setup Without NVIDIA on Windows:** since v2.2.0 the dependencies step failed on every machine without an NVIDIA card (`Failed to parse: '-'`): PowerShell handed the `audio-separator[cpu]` package to uv one letter per argument. NVIDIA machines were not affected.
- **Auto-transcription and missing-lyrics detection with the "auto" model:** the app's default Whisper model is "auto", and these two steps passed it straight to faster-whisper, which rejects the name (`Invalid model size 'auto'`). Without lyrics (auto-transcription) generation failed; with lyrics, the missing-lyrics detection silently failed on every song (only visible in `pipeline_debug.log`). Both now resolve the Whisper model and device the way alignment already did (`whisper_for`).

## [2.9.0] - 2026-11-20

### Added

- **Index of lines to review at the end of a generation:** the result lists the lines with a suspect note (estimated or low confidence), with each one's minute, up to 8, and how many there are in total.
- **Confirm line in the Review:** a "Confirm line" button (shortcut `K`) marks the selected note's line as checked. It turns green and leaves the "Suspect lines" count (written to `song_data.json` on save; `Ctrl+Z` undoes).

### Changed

- **CI:** publishing to the AUR and the Snap Store is now called by the Linux build after the `.deb` is attached to the release (the old `release: published` trigger never fired).

## [2.8.0] - 2026-11-14

### Added

- **Verification Mode (optional, off by default):**
  - New "Verification mode" checkbox in the options (and `--verify-alignment` in the CLI). When CTC is kept without arbitration, it also runs a plain Whisper alignment only to check where each line starts: a line that disagrees with it by more than 1 s gets the suspicious mark. Note timings and the aligner choice do not change, only the warning in the Review; if Whisper fails, generation goes on with the previous mark.
  - Measured on 33 songs with hand-made charts (those where CTC is kept, with the app's Whisper large-v3): the suspicious-line mark finds 80% of the wrong lines, against 66% without the mode, and precision rises from 0.44 to 0.50. Lines where both aligners agree (62% of them) are wrong only 2.6% of the time. Costs about 20 s more per song with a GPU, much more without one.

### Fixed

- **Cover, Background and Year from Another Song:** iTunes, Deezer, MusicBrainz and Discogs took the first search result without checking it. A result is now accepted only when artist and title match the search (ignoring accents, punctuation, a leading "The" and credits such as "feat."). With no similar result the package goes on without that source: no cover is better than another song's cover. Idea from [Karaokiza](https://github.com/vicsaizo/Karaokiza) (MIT).
- **Queue Files:** saving and loading a queue only accepts `.json` files, and loading refuses files over 5 MB.
- **Right Log in the "Sidecar Exited" Error:** when the sidecar dies right at startup, the message pointed to a `_process_output.log` that was never created. It now points to the `_server_session.log` in the data folder, where the error is recorded.

### Security

- **Content Security Policy for the App Window:** the window had CSP turned off. Scripts and styles now come only from the app itself, images and media only through Tauri's local file protocol, and connections only to the app itself (the LRCLIB search goes through the Rust side).
- **CI:** GitHub actions are now pinned by commit (the release workflow signs the automatic updates), and the frontend tests (`npm test`) now run in the Windows build.

### Note

- **v2.7.0 Numbers Revised:** the suspicious-line improvement published in v2.7.0 (precision 0.42 → 0.55, recall 0.61 → 0.74) was measured with Whisper *medium*, which is not what the app uses. Re-measured with the app's large-v3 and the current code: recall rises from 0.58 to 0.66 with the same precision (0.45 → 0.44). The gain is real, but smaller. With Whisper large-v3 the app was also better overall than the old numbers showed: on the 55-song baseline, mean `w_1s` 0.838 → 0.878, median 0.881 → 0.923, collapses 3 → 1.

## [2.7.0] - 2026-11-14

### Added

- **Review: Suspicious-Line Counter and Jump:**
  - The review toolbar shows "Suspect lines: N of M" and gains a **Next suspect** button (shortcut `L`) that selects the first note of the next marked line, seeks the audio to it and centers the piano roll. It complements "Next flagged", which moves note by note.

### Changed

- **Sharper Suspicious-Line Marks in Review (CTC aligner):**
  - The red "suspicious line" mark no longer depends on the line score alone. Two signals were added: a word aligned over **silence** in the isolated vocal and, when Whisper runs for arbitration, a line whose start **disagrees with it by more than 1 s** (the Whisper result used to be discarded when CTC won). Lines where both aligners agree are no longer marked; an interpolated Whisper word does not count as disagreement.
  - Measured on 51 songs / 2,879 lines with hand-made charts (`python-sidecar/eval/error_anatomy.py`): mark precision 0.42 → 0.55 and recall 0.61 → 0.74, while marking fewer lines (23.1% → 21.8%). Note timings do not change, only the warning; rescue and arbitration are still decided by the score.

## [2.6.1] - 2026-11-13

### Fixed

- **itch.io Publishing Chained to the Release Build:**
  - The `publish-itch.yml` workflow never fired on its own: the Release is created with `GITHUB_TOKEN` inside `build-windows.yml`, and events created with that token do not trigger other workflows (`release: published`). It is now a reusable workflow (`workflow_call`) called by the `publish-itch` job of `build-windows.yml` on `v*` tags, just like `publish-winget` already was.
  - A manual dispatch without `release_tag` and outside a tag now fails immediately with a clear message, instead of waiting 20 minutes for a release that does not exist.
- **Release Without the Stale MSIX (2.2.0):**
  - `packaging/msix/USKMaker_2.2.0_x64.msix` is no longer tracked, and the Release now attaches only the versioned package (`USKMaker_vX.Y.Z.0_x64.msix`), without the obsolete 2.2.0 file or the unversioned copy.
- **YouTube Video Title Cleanup:**
  - Emoji removal no longer leaves invisible characters (variation selectors, zero-width joiners) in the title and folder name.
  - Portuguese and Spanish noise such as `(Vídeo Oficial)`, `(Clipe Oficial)`, `(Letra)`, `(Legendado)` and the suffix after `|` is now removed.
- **Strict `.lrc` Limits Preserved in Whisper Rescue Passes:**
  - Strict `.lrc` line boundaries are now kept when a Whisper rescue pass (lead vocal, sensitive VAD or second separation) wins the alignment.
- **Documentation:**
  - Credit to [Karaokiza](https://github.com/vicsaizo/Karaokiza) (MIT, by vicsaizo), which inspired the v2.6.0 improvements, added to the README.
  - `package-lock.json` aligned with the app version (it still said 2.1.0).
- **Resolutions Above 1080p Work Again (1440p / 2160p / No limit):**
  - The H.264 (`avc1`) preference from v2.6.0 applied to every cap, but YouTube offers no H.264 above 1080p: choosing 1440p, 2160p or "No limit" silently delivered 1080p. H.264 is now preferred only up to 1080p; above that the download follows the chosen cap (AV1/VP9), and the option's hint warns that some players cannot play those formats.

## [2.6.0] — 2026-11-13

### Added

- **Distribution on itch.io (`walterfr/uskmaker`)**:
  - Automated workflow `.github/workflows/publish-itch.yml` via Butler CLI to publish releases to `windows` (`.exe`) and `linux` (`.AppImage`) channels.
  - Official itch.io badge added to the documentation header.
- **YouTube Metadata and Video Download Enhancements (inspired by Karaokiza)**:
  - **H.264 (AVC1) Codec Prioritization**: `yt-dlp` format selection prefers `[vcodec^=avc1]` to ensure downloaded YouTube videos play smoothly across all UltraStar players.
  - **Channel Suffix Stripping (`- Topic` and `VEVO`)**: automatically cleans up YouTube Music automated topic channels and VEVO suffixes when guessing artist names.
  - **Emoji Sanitization in Titles**: strips emoji characters from video titles to prevent compatibility issues on legacy filesystems or ID3 parsers.

## [2.5.1] — 2026-11-12

### Fixed

- **Elimination of Verse Collisions and Cross-Line Inversions:**
  - Strict temporal boundary partitioning in `lrc_blocks`: each verse window now ends cleanly at the start of the next verse, eliminating the bidirectional padding overlap that caused the end of one line to bleed into the acoustic onset of the next.
  - Monotonicity guarantee in `fill_missing`: ensures no word timing starts before the preceding word has ended, preventing acoustic inversion across block transitions.
  - Residual inversion safety in `build_song.py`: cleanly resolves inter-verse beat rounding edges to guarantee notes never render out-of-order or nested on the piano roll or in the output UltraStar `.txt`.

## [2.5.0] — 2026-11-12

### Added

- **Strict Line Boundaries from .lrc & Anti-Collapse Guard (Rock/Metal):**
  - **Line Collapse Detection & Automatic Rescue (`detect_line_collapse`)**: automatically identifies when unconstrained CTC alignment compresses distinct `.lrc` lines into under 0.8s (a frequent issue in screaming, distorted vocals, Rock and Heavy Metal). Triggers block-constrained alignment (`lrc_blocks`) to stop entire verses from piling up in fractions of a second.
  - **Automatic Approval for Manually Pasted `.lrc`**: manually provided or pasted `.lrc` files are now immediately tagged as authoritative (`[uskmapproved:1]`), ensuring human-verified line timings guide the alignment without being discarded by agreement heuristics.
  - **UI Option (Anti-Collapse Toggle)**: new *"Strict .lrc line boundaries (Anti-collapse Rock/Metal)"* setting in the main screen with persistence, allowing users to strictly lock verse boundaries to `.lrc` markers.

### Fixed

- **Microsoft Store Certification Compliance (MSIX / DisplayName / Offline):**
  - Unified `<DisplayName>` and `<uap:VisualElements DisplayName>` in `AppxManifest.xml` to match the Store reserved listing name (`USKMaker`), satisfying Store policy 10.1.1.1.
  - Enabled `default = ["custom-protocol"]` in `src-tauri/Cargo.toml` to guarantee offline production asset embedding in the MSIX executable, resolving the non-functional page error (`localhost refused to connect` / policy 10.1.2.10).
  - Fixed `TargetDeviceFamily.MinVersion` to `10.0.17763.0` in `build-msix.ps1`, eliminating Store package validation errors.

## [2.4.0] — 2026-11-10

### Added

- **Native Audio Tag & Duration Reading in Rust (`lofty`):**
  - Instantaneous (<2 ms) audio metadata extraction (title, artist, album, year, genre, and duration) directly in Rust (`uskmaker-core`) using the `lofty` crate.
  - Eliminates Python subprocess overhead and works out-of-the-box upon local file selection, even before the AI sidecar environment is configured.
- **Enhanced LRC Support (Word-Level Karaoke):**
  - Automatic sanitization and stripping of intra-line timestamp tags (`<mm:ss.xx>`) across frontend and Python sidecar (`align.py`), preventing karaoke timing markers from bleeding into lyrics.
  - Dedicated `parse_enhanced_lrc_words` parser for word-level acoustic anchor extraction.
- **Automated Microsoft Store MSIX Packaging in CI:**
  - Integrated `MakeAppx` packaging step into `.github/workflows/build-windows.yml`.
  - The `USKMaker_vX.Y.Z.0_x64.msix` package is now automatically compiled and attached to every GitHub Release.

## [2.3.0] — 2026-11-09

### Added

- **MIDI Melody Synth and Audio Feedback in Review Screen:**
  - **🎹 MIDI melody** toggle button (shortcut `P`) in the editor toolbar: plays chart notes using a real-time synth oscillator synchronized to playback, enabling instant by-ear verification of pitches and rhythms.
  - **Instant pitch audio feedback**: clicking notes, dragging pitch vertically, or shifting notes with keyboard shortcuts (`↑`/`↓` or keys `C`–`B`) plays the exact note pitch immediately via the Web Audio API.
- **Native Support for Non-Spaced Scripts (Japanese & Chinese):**
  - Automatic morphological word segmentation (*wakachigaki* via `pykakasi` for Japanese, and character ideograms for Chinese) in `align.py`, breaking continuous lines into words prior to phonetic alignment and preventing entire phrases from collapsing into a single note.
  - Accurate mora-based syllable splitting in `syllabify.py`, correctly clustering small kana (`っ`, `ー`, `ょ`, `ゅ`, `ゃ`) and CJK ideographs while preserving punctuation.
- **Native MSIX Packaging for Windows & Microsoft Store:**
  - Dedicated packaging workflow in `scripts/build-msix.ps1` with full app manifests, package identity `walterfr.UltraStarKaraokeMaker`, and high-DPI assets for official submission to the Microsoft Store (Store ID: `9PM26VDJM55R`).

## [2.2.0] — 2026-11-08

### Added

- **Guarded CTC vs Whisper Arbitration:** intelligent selection between CTC (`MMS_FA`) and Whisper (`large-v3`) alignment based on interpolation fractions and score confidence gap on disagreeing words (`dis_sc_gap > 0.25`), preventing regressions when Whisper collapses and maximizing alignment quality.
- **Language Guidance for Non-Spaced Scripts (Japanese/Chinese):** comprehensive documentation for continuous script lyrics (*wakachigaki* / Romaji) and initial Hugging Face acoustic model download transparency.

### Fixed

- **CUDA 12 Compatibility in ONNX Runtime (GPU):** pinned `onnxruntime-gpu<1.21.0` in `setup-sidecar.ps1`, preventing installations from pulling CUDA 13 builds that silently degraded to CPU during RoFormer lead vocal separation (cutting runtime from 90+ minutes to ~15 seconds on NVIDIA GPUs).
- **Melisma Note Prefix Trimming Guard:** added `MIN_TRIMMED_SUFFIX_S = 0.10` guard in `ctc_align.py` to preserve initial syllable onsets preceding extended vowel gaps, eliminating false note shifts on sustained vocals.
- **Pitch Scale Deduplication in Review Screen:** unified and deduplicated pitch scale bounds calculation into `computePitchScale`.

## [2.1.0] — 2026-11-07

### Added

- **Sing-along: the microphone draws your live pitch over the notes in the Review screen.** A **🎤 Sing along** button (shortcut `M`) in the toolbar: while the song plays, the app captures the microphone, detects the pitch of your voice (McLeod Pitch Method via `pitchy`) and traces a pink trail over the piano roll, on the same scale as the notes, so you can compare what you sing with what the note asks for. Everything runs locally in the screen: the mic audio is only analyzed, never recorded or sent anywhere. Use headphones — on speakers the mic picks up the song itself. It has been in `main` since 09/13 as a "wip" commit, shipped in 2.0.x without being listed here.

### Fixed

- **Sing-along:** the trace no longer joins two notes with a false straight line when you go silent; seeking backwards clears the trail instead of drawing a line into the "future"; only readings in the singing range (70–1200 Hz) are kept; the enabled button now changes color (the class existed but had no style); and the button is hidden in WebViews without microphone support (e.g. Linux/webkit2gtk) instead of failing on click.
- **Build, Dependencies & Full-Scale CTC Validation (`n=55`):** upgraded Vite `4.5 -> 8` and `@vitejs/plugin-react` `4 -> 6` (0 `npm audit` vulnerabilities), fixed `TAURI_ENV_PLATFORM` / `TAURI_ENV_DEBUG` detection in `vite.config.ts`, guarded `getCurrentWindow()` for browser dev preview, and validated the default CTC (`MMS_FA`) aligner across all 55 seed-set songs (catastrophic collapses reduced from 7 to 3; mean onset error `2315 -> 576 ms`, `-75%`).

## [2.0.2] — 2026-11-03

### Fixed

- **WinGet Release Synchronization:** updated package manifest aligned with Microsoft official repository (`microsoft/winget-pkgs`), preventing 404 errors during CLI installations.
- **Pacstall Package Support:** added official badge and installation instructions via `pacstall -I uskmaker-deb` following approval into the Pacstall programs repository.

## [2.0.0] — 2026-11-02

### Added

- **UltraStar Song Library Manager:** when selecting a root folder containing multiple songs ("Open existing"), USKMaker recursively scans the collection (up to 3 levels deep), presenting a sleek library modal with total song count, instant search/filter by artist or title, media asset badges (`Cover`, `BG`, `Video`), and one-click opening into the Review Screen.
- **Native Import of Legacy & Third-Party UltraStar `.txt` Charts in Rust:** full parser implemented in `rust-core` (`Song::from_txt_str` / `Song::from_txt_file`). The app now directly opens community `.txt` charts (even without `song_data.json`), enabling instant playback and 1-click "🎯 Re-pitch (AI)" to upgrade older charts to modern pitch accuracy.
- **Fast Piano Roll Keyboard Shortcuts for Pitch Editing:** keys `C`, `D`, `E`, `F`, `G`, `A`, `B` instantly snap selected notes to that pitch class in the current octave with immediate audio preview. `Shift + Letter` applies sharps (`#`), and `Shift + ↑ / ↓` transposes a full octave (+12 / -12 semitones).
- **Auto-Fix Overlaps in the Review Screen:** "Auto-fix overlaps" button in the review validation box that cleanly truncates overlapping notes to the exact starting beat of the subsequent note.
- **Support for Rap Notes (`R`) and Golden Rap (`G`):** end-to-end support across Rust, Python, and TypeScript for spoken/rhythmic notes (`R`) and golden rap notes (`G`), with `--detect-rap` option for high-articulation speech without fixed melodic F0.
- **Mel-Band RoFormer Separation Backend:** native `--separator roformer` support via `audio-separator`, plus dynamic stem path discovery (`_work/stems/**/vocals.wav`) across Rust and Python sidecar.
- **Alignment Collapse Guard (< 15 PPM):** automatic warning during Step 4 for long tracks (> 60s) with unusually low word density, preventing unnoticed alignment degradation.
- **Empirical Validation of v1.0.0 & Clean Silence Split API:** explicit `allow_silence_split: bool = True` parameter in `detect_melisma_notes`, validated on a 59-song cache with zero anomalies (+0.70% melisma notes, zero meter breaks).

## [1.0.0] — 2026-11-02

### Added

- **Automatic Musical Key Detection, `#TAGS` header, and "Snap to Scale" in the Review Screen.** Step 3 now estimates the song's musical key (`C major`, `A minor`, etc.) by correlating the instrumental CQT chroma vector against all 24 Krumhansl-Kessler tonal profiles (automatically accounting for `--transpose`) and writes `#TAGS:key: <Key>` to the UltraStar `.txt`. In the Review Screen, users can view/change the key (auto-inferred from notes on legacy packages) and click **"Snap to Scale"** to quantize out-of-scale notes (±1 semitone) to the nearest valid scale degree.
- **"🎯 Re-pitch (AI)" button and Vocal Adherence Score (`0–10,000 pts`) in the Review Screen.** Re-extracts note pitches from the vocal audio (`SwiftF0` + octave folding) while keeping current syllable timings intact — ideal for upgrading legacy community charts or refreshing manually retimed phrases — and computes the UltraStar Vocal Score (`0–10,000 pts`: `9,000` notes/golden + `1,000` line bonus, both *Simple* and *Exact Octave*).
- **Internal silence splitting (`~`) on medium syllables and RMS acoustic silence gating in `PitchExtractor`.** Frames in acoustic silence (`< -50 dBFS` and `< -30 dB` below word peak) are gated out of `voicing` so reverb tails or breath pauses do not bridge across silent gaps, and syllables between `0.40 s` and `0.80 s` containing an internal silence gap `>= 0.15 s` are split into two notes with `~`.

## [0.29.0] — 2026-11-01

### Added

- **Album tag (`album_name`) matching in LRCLIB search for local files.** When a local audio file includes an album tag, lyrics lookup queries the exact album first (with automatic fallback) and prioritizes candidates from the matching album during `/api/search` ranking.
- **Fully responsive CSS Grid layout for `PACKAGE` and `OPTIONS` cards.** Controls in the `PACKAGE` card (`.package-grid`) and checkboxes in the `OPTIONS` card (`.options-grid`) now flow into multi-column grids that adapt dynamically to window width.

## [0.28.0] — 2026-11-01

### Added

- **Automatic OTA updates via GitHub Releases (`tauri-plugin-updater`).** USKMaker now checks for updates on startup, displays an **`⬆ Update (vX.Y.Z)`** button in the header with release notes preview, verifies the Ed25519/Minisign cryptographic signature (`.sig`), and downloads, installs, and restarts the app automatically on Windows (`.exe` NSIS) and Linux (`.AppImage`).

## [0.27.0] — 2026-11-01

### Added

- **Side-by-side duration indicators (`🎵 Audio` and `📝 Lyrics`) in the lyrics header.** Displays the actual audio duration alongside the last sung timestamp of synchronized lyrics (`.lrc`), with color-coded status pills (green when compatible, yellow when coverage is `< 50%`, and red when lyrics exceed audio by `> 5s`) and explanatory tooltips to immediately spot mismatched extended or live `.lrc` versions before alignment starts.
- **Automatic duration extraction for local audio files (`read_tags.py`).** Selecting a local audio/video file (`.mp3`, `.ogg`, `.flac`, `.m4a`, `.wav`, `.mp4`) now reads its duration via `mutagen`, enabling duration-based `.lrc` candidate ranking and pre-generation timing mismatch warnings in local file mode as well.

## [0.26.1] — 2026-10-31

### Fixed

- **NetEase Cloud Music fallback on LRCLIB HTTP error / timeout.** When LRCLIB servers return gateway errors (HTTP 502/503/504) or encounter network timeouts, lyrics search is no longer prematurely aborted with an error dialog; NetEase fallback now executes reliably to fetch synchronized lyrics.

## [0.26.0] — 2026-10-24

### Added

- **Synchronized lyrics (.lrc) lookup fallback via NetEase Cloud Music.** When LRCLIB does not have the lyrics or fails, the app now automatically queries NetEase Cloud Music, significantly increasing the hit rate for time-synced lyrics without requiring API keys and stripping metadata/credit header tags automatically.

## [0.25.5] — 2026-10-24

### Fixed

- **Automatic fallback without cookies and locked-database handling for YouTube downloads.** When downloading with browser cookies enabled (e.g. Chrome), if the browser is running and Windows locks the SQLite cookie database (`Could not copy Chrome cookie database`), the pipeline now automatically retries without cookies for public videos and displays a clear message advising to close the browser or turn off cookies in options.
- **Adoption of Pride Versioning 0.3.0 (`PROUD.DEFAULT.SHAME`).** Documentation and badges updated according to the spec.

## [0.25.4] — 2026-10-19

### Added

- **Automatic queue persistence, `.json` file save/load, and failed-item recovery (Issue #37).** The song queue is now automatically saved across sessions (restoring interrupted songs as pending on startup), includes **"Save queue"** and **"Load queue"** (`.json`) buttons, and lets you **"Retry"** or **"Edit"** (load back into the form) any failed, cancelled, or skipped item, plus a batch **"Retry failed"** action.

## [0.25.3] — 2026-10-17

### Fixed

- **Bridge alignment with LRCLIB `.lrc` and premature CTC prefix trimming.** When an unapproved `.lrc` agrees with global CTC across the song majority but a section drifts by `> 2.0 s` after an instrumental break, CTC re-runs constrained by `.lrc` windows; stray leading letters latched onto the previous line's vocal tail before a `> 0.8 s` gap are also trimmed.
- **English syllabification and phantom `~` reduction on sustained vowels.** Added common two-syllable sung English words (`around`, `over`, `clover`, `tonight`, `away`, `again`, `alone`, `alive`, etc.) and colloquial `-in'` forms, capped non-final CTC syllable spans (`1.20 s`), and discarded 1-frame noise blips after voicing gaps in melisma detection.
- **Isolated short `F` (Freestyle) note rescue and mid-sentence short line merging.** Isolated short `F` notes (`<= 3` beats) inside a sung phrase inherit the closest neighbor's pitch (`:`), unvoiced `~` continuations fold into the preceding note, and short lines split mid-sentence with no vocal pause (`gap <= 0.20 s`) are merged automatically.

## [0.25.2] — 2026-10-17

### Fixed

- **Automatic retry and fallback on LRCLIB search (HTTP 503).** The LRCLIB client now performs up to 4 automatic attempts with progressive backoff on transient errors (`HTTP 503`/`502`/`504`/`429`) and automatically falls back from `/api/get` to `/api/search` before giving up, eliminating the need to click the search button multiple times.

## [0.25.1] — 2026-10-16

### Added

- **"Export MIDI (.mid)" button in the review/editor screen.** You can now export the `.mid` file with the current notes and syllables directly from the top bar of the review screen, even for packages previously generated without the MIDI option enabled.

## [0.25.0] — 2026-10-14

### Added

- **MIDI export with synchronized lyrics (`.mid`).** New option to export Standard MIDI File Format 0 (solo) and Format 1 (duet with separate tracks per singer) containing lyric meta-events (`0x05`), enabling seamless import of melody and lyrics into DAWs, synthesizers, and notation tools.
- **Automatic chorus detection with `#PREVIEWSTART` and Medley tags (`#MEDLEYSTARTBEAT`, `#MEDLEYENDBEAT`).** Automatically analyzes repeating lyric sections and aligns chorus boundaries to note beats for menu audio previews and UltraStar Deluxe Medley mode (constrained between 8s and 60s, omitted for duets).
- **Automatic offset synchronization for separate background videos (`#VIDEOGAP`).** When using standalone background videos, USKMaker calculates the exact temporal shift via cross-correlation of audio envelopes (FFmpeg + librosa), writing `#VIDEOGAP` to `.txt` and applying automatic compensation to the playback preview, MP4 video exporter, and YARG `song.ini`.
- **Auto-transcribe when lyrics empty & 2-stage missing lyrics gap detection.** Songs can now be submitted without lyrics: Whisper automatically transcribes the isolated vocals, proceeding through standard CTC/Whisper phonetic alignment. When lyrics are provided, a 2-stage audio energy (RMS >= 6s gap) and Whisper inference detector flags vocals that might be missing from the provided text.
- **Community URL tags (`#AUDIOURL`, `#VIDEOURL`, `#COVERURL`).** Preserves asset sources in UltraStar `.txt` headers.

### Fixed

- **Lightweight CI test execution.** Heavy audio and AI dependencies (`librosa`, `soundfile`, `swift-f0`, `pyphen`) are now imported lazily, allowing the pure-logic sidecar test suite to pass on minimal CI runners.

## [0.24.4] — 2026-10-12

### Added

- **"Skip song" button in the queue.** While generating, when another song is waiting, the button stops only the current song, marks it as "skipped" and moves on to the next one, without stopping the whole queue. Cancel still stops everything. The next song starts a few seconds slower, because the AI process restarts and reloads its models.

## [0.24.3] — 2026-10-11

### Fixed

- **Backwards compatibility in pitch extractor for `swift-f0` 0.1.x.** Added fallback to `detect_from_array` when the Python environment has `swift-f0` versions prior to 0.2.0, preventing `AttributeError: 'SwiftF0' object has no attribute 'detect'` during Stage 6.
- **Automated Linux package build and attachment on release.** `scripts/release.ps1` now triggers the GitHub Actions workflow to compile and attach `.deb`, `.rpm`, and `.AppImage` packages to the published release.

## [0.24.2] — 2026-10-11

### Added

- **Support for `.ogg` files as local input audio.** The local file picker now accepts `.ogg` files directly, in addition to `.mp3`, `.wav`, `.flac`, `.m4a`, and `.mp4`. The sidecar normalizes the input audio to `.wav` via ffmpeg before separation, and reads metadata and embedded cover art from Vorbis tags (`METADATA_BLOCK_PICTURE` and `COVERART`).
- **Local release automation via PowerShell script.** Added `scripts/release.ps1` (`npm run release`) to build NSIS installer, generate SHA256 checksums, and publish directly to GitHub Releases via `gh` without consuming GitHub Actions quota.

### Fixed

- **App version included in the `#CREATOR` header of `.txt` files.** USKMaker now outputs `#CREATOR:USKMaker v<version>` (e.g., `#CREATOR:USKMaker v0.24.2`) in generated packages and saves from the review screen (closes #35).

## [0.24.1] — 2026-10-01 (contribution by [@osklu002](https://github.com/osklu002))

### Added

- **A warning when the lyrics look like another language than the one selected.** The language is a saved setting (Portuguese by default), so it was easy to generate a Swedish song with the language on "English" without noticing - and the language decides the alignment model (Swedish has its own), the syllable split and the speech recognition. The app now reads the lyrics and, when they clearly look like another language, says so under the language field with a **Switch to Svenska** button; Generate and **Add to queue** ask once more. It works offline and instantly: non-Latin scripts are recognized by their letters, Latin-script languages by their most frequent words. When unsure it says nothing, and close languages (Danish/Norwegian, Czech/Slovak...) never warn about each other. Checked on 529 hand-made charts (English and Swedish, plus a few others): no false warning with the right language selected; with the wrong one (English ↔ Swedish) it suggests the right language for 33 of 35 Swedish songs and 486 of 489 English ones. `npm test` runs its tests (Node 22+).

### Fixed

- **The cover could come from a compilation album.** "Oskar Linnros - Från och med Du" got the cover of "Absolute Summer Hits 2010". MusicBrainz lists 13 releases of that recording, 9 of them "Various Artists" compilations, and the app simply took the oldest - where a date with only the year ("2010") even counted as earlier than "2010-05-10", so the compilation beat both the artist's single and album. Releases are now ranked: the artist's own before compilations, official before withdrawn, studio before live (unless the song only exists live), album before single before EP, then the oldest, with a partial date counting as the end of its period. The search also looks at up to 100 recordings instead of 10 - with 10, the original album of "Eye of the Tiger" or "Dancing Queen" wasn't even among the candidates. The year is now the album's first release, not the chosen edition's ("Nothing Else Matters": 1991, not the 2021 reissue). iTunes, the next source, also skips "Various Artists" results. Checked on 9 songs: all now get the artist's own album.
- **Entering the next song after a generation now brings the options back.** After a song finished, the right-hand side kept showing its result, and the options (language, video, audio format...) only came back with **New song**: pasting or fetching another YouTube link, picking another file or switching between YouTube and file filled in the form, but Generate then used options that were not on screen. Starting a new song from the source now clears the finished one, like **New song** does but keeping what you typed. **Generate again** also no longer leaves the previous run's step list on screen.

## [0.24.0] — 2026-10-01 (contribution by [@osklu002](https://github.com/osklu002))

### Added

- **Linux packages: `.deb`, `.rpm` and AppImage.** Until now Linux users had to build the app from source. The Linux build now produces all three, and a new CI workflow (`build-linux.yml`) builds them on every push and attaches them to tagged releases, next to the Windows installer. The `.deb` and `.rpm` pull in the distribution's ffmpeg (the `.rpm` asks for `/usr/bin/ffmpeg`, so Fedora's own `ffmpeg-free` is enough). Built on Ubuntu 22.04, so the AppImage also runs on distributions from 2022 on. The AI environment is set up the same way as on Windows, with the **"Set up AI environment"** button (`setup-sidecar.sh`). The README now has Linux install steps (closes #15).
- **"YouTube cookies" option, for videos YouTube only serves to signed-in users.** Some videos now fail with "Sign in to confirm you're not a bot", whatever the app does. Pick the browser you are signed in to YouTube with (Firefox, Chrome, Chromium, Brave or Edge) and the downloads and the video-info lookup use its YouTube cookies. Off by default.

### Changed

- **Swedish songs are aligned with a Swedish model.** The whole-lyrics aligner used one multilingual model for every language, whose alphabet is only a-z: "å", "ä" and "ö" were reduced to "a" and "o" before aligning, so "så" and "sa", "för" and "for" looked the same to it. Swedish songs now use KBLab's Swedish wav2vec2 (`KBLab/wav2vec2-large-voxrex-swedish`), which knows those letters - the same model the Whisper-based aligner already downloaded for Swedish, so nothing new is downloaded. On 7 Swedish songs with hand-made charts, on the same vocal tracks: words within 1 s, median 0.981 → 1.000 (mean 0.947 → 0.982); the slowest 10% of word starts 145 → 123 ms off; word ends 95 → 86 ms off. The multilingual model put whole lines seconds off in 2 of the 7 songs, which the Swedish one fixes; it did worse on 1 of them, and the median word start is 7 ms less precise (44 → 51 ms). Its confidence is also higher: one song that would have fallen back to the previous aligner (47% of its words low-confidence) now stays on the new one (4%). If the Swedish model can't be loaded, the multilingual one is used. Other languages are unchanged.

- **Songs the new aligner is unsure about now use the previous aligner instead.** On a third sample of 8 songs, the whole-lyrics aligner from 0.23.0 failed badly on a few songs - "Heart of Glass" ended up with its words a median 20 s off, and the fast rap of "Super Bass" also went wrong - while the previous Whisper-based aligner handled them. Those songs are exactly the ones where the new aligner itself reports most of its lines as low-confidence: sorted by that share, 24 test songs split cleanly, with no song between 24% and 43%. Above 35% the app now falls back to the previous aligner automatically. Words within 1 s of hand-made charts, median over 24 songs: previous aligner 0.867, new aligner always 0.919, new aligner with this fallback 0.936.

- **Held notes now last as long as they are sung.** The aligner tends to end a held word early - it stops "hearing" the letters before the voice actually stops - so long notes came out short: words the hand-made charts hold for over a second ended a median 0.15 s early. A word's last note now follows the voice (the pitch track) for up to 0.4 s, and only when there is room before the next word; it never gets shorter. On 24 songs the notes cover the sung time noticeably better (sung-time overlap with hand charts 0.712 → 0.744 and 0.669 → 0.704 on a sample it was not tuned on), without extra `~` notes.

- **Syllables inside a word are placed where they are actually sung.** Multi-syllable words used to be split by estimating syllable boundaries from the loudness and pitch of the voice. The aligner already knows when each letter is sung, so each syllable now starts where its first letter was aligned. Syllable starts within 50 ms of hand-made charts: 0.28 → 0.41, and 0.40 → 0.50 on a sample it was not tuned on.

- **English and Swedish words are split into syllables with their own language's rules.** Every language used to be split with the Brazilian Portuguese dictionary, which splits English words too much ("lo-ve"); every extra syllable is an extra note. Measured against how the hand-made charts of a ~500-song library split each word: English words split exactly like the chart 0.78 → 0.85 (and extra syllables 13.6% → 0.5%), Swedish 0.89 → 0.91. "gonna", "wanna" and "gotta" are sung as two syllables. Other languages are unchanged.

- **Fewer `~` notes.** A syllable now has to last at least 0.8 s (was 0.45 s) before it can be split into `~` continuation notes. With the new syllable timing, `~` had crept up to about 9% of all notes against 3.6% in hand-made charts; now about 4.7% (6.9% on songs it was not tuned on), with note accuracy unchanged.

### Fixed

- **Songs with accented letters in the artist or title were invisible in UltraStar Deluxe.** UltraStar Deluxe 2026.8.1 (the Flatpak) silently skips a song whose folder or file names contain a letter outside ASCII - nothing in the log, even with `-Debug`; a file-access trace showed it never even opens such a folder. "Oskar Linnros - Från och med Du" did not show up; renamed to ASCII, it loaded. Folder and file names now get plain letters: "Från" becomes "Fran", "Açaí" "Acai", "Ø" "O", "ß" "ss", and the curly apostrophe a straight one. `#TITLE` and `#ARTIST` inside the `.txt` keep the accents, so the game still shows the real title. Packages generated before this keep their old folder; generating one of those songs again creates a new folder with the plain name next to it.
- **"Could not read the video info" never said why.** The lookup swallowed every error. It now tells you when YouTube wants a sign-in (and to turn on the cookies option), or when the browser's cookies could not be read.
- **Signed-in YouTube downloads failed with "The page needs to be reloaded".** yt-dlp solves YouTube's JavaScript challenges with Deno plus a small solver package, `yt-dlp-ejs`, which the setup never installed. yt-dlp is now installed (and updated) as `yt-dlp[default]`, which includes it. Found with the new cookies option: the same video went through as soon as the package was in.
- **On Linux, the Deno that the setup installs was never used.** yt-dlp needs a JavaScript runtime for YouTube, and without one YouTube refuses more requests. The setup puts Deno in the app's `bin` folder, but that folder only reached the `PATH` together with a bundled ffmpeg, which Linux normally doesn't have. It is now always added when it exists.
- **"Generate again" now shows the options first.** It used to start right away with a copy of the previous run, options included, so an option changed in between (for example turning on YouTube cookies) was silently ignored. It now puts the song back into the form (link or file, lyrics, title, artist, language) and scrolls up; check the options and press Generate.
- **The "fetch video info" and lyrics search buttons show a spinner while they work.** A lookup can take several seconds (longer with YouTube cookies), and the button only changed its text, so it looked frozen.
- **"Open folder" from the AppImage no longer hands the file manager the AppImage's own GTK.** The AppImage launcher exports paths to the GTK libraries it carries, and every program the app starts inherits them - including the file manager that `xdg-open` launches, which would then load those libraries instead of the system's. The app now removes those variables before opening a folder; nothing changes outside the AppImage.

## [0.23.2] — 2026-10-01 (contribution by [@osklu002](https://github.com/osklu002))

### Fixed
- **The window no longer freezes while looking up YouTube videos, reading audio tags, or downloading package assets.** Those operations ran synchronously on the main UI thread. They now run asynchronously in the background (`tokio::process`), keeping the interface fully responsive.

## [0.23.1] — 2026-09-30

### Fixed
- **Windows installer and Tauri version aligned for Winget publication.** Fixes version in `tauri.conf.json` and `Cargo.toml` to match app version for correct Winget package generation.

## [0.23.0] — 2026-09-30 (contribution by [@osklu002](https://github.com/osklu002))

### Changed

- **Lyrics are now aligned to the audio all at once, not word by word from what Whisper heard.** Until now, alignment started from Whisper's own transcription of the vocals and only used the real lyrics to fill in what Whisper missed - so when Whisper misheard a chorus, or a backing choir took over, the lyrics could not correct it. The new aligner lines up the whole lyrics against the vocal track in one pass (an MMS forced-alignment model), so every word gets a measured place in the song and the lyric order is guaranteed. Measured against hand-made charts on the same separated vocals, two samples of 8 songs (English and Swedish): words within 1 s of the hand chart went from 0.867 to 0.966 and from 0.883 to 0.919; the typical start error from 95 ms to 49 ms and 84 ms. In the worst case found ("Nothing Else Matters") the old path put nearly every word 39 s early while reporting nothing wrong. It is also much faster: the alignment step takes seconds instead of a minute. Lyrics in another alphabet (Japanese, Korean, Russian...) keep the previous Whisper-based alignment automatically.

- **Lines the aligner is unsure about are marked for review.** Each line gets a confidence from the aligner itself; on the test songs, the lines it marks as low-confidence contain 85% of the lines that were actually off. They show in red in the review screen (and "jump to next flagged" stops on them), the result screen warns when more than 10% of the song is in such lines, and they decide when the lead-vocal and second-separation rescues run.

### Fixed

- **In a queue, the first song in a different language than the one before it failed.** The error was `'50359' is not a valid task`. The recognition model is kept loaded between songs of a queue, and when the language changed the library it comes from rebuilt its settings with an internal number where it expected the word "transcribe". The app now always says "transcribe" explicitly, so the language can change freely between songs. Found when a batch of English songs followed by Swedish ones failed on every Swedish song.

- **Held words came out as `you~~~`, with several `~` notes at the same pitch.** A `~` note is meant to follow the melody when the pitch changes during a held syllable, but short dropouts in breathy or falsetto singing also split the syllable, each piece becoming another `~` at exactly the same pitch. Those are now folded into the note before them (only when the pitch and note type match and the gap is under a quarter second; word ends and line breaks are never merged). On "a-ha - Take On Me", `~` notes went from 14.6% of all notes to 9.2% (the hand-made chart has 4.0%); other songs changed by 0 to 1.7 points. `~` notes that do change pitch stay exactly as before.

## [0.22.0] — 2026-09-29 (contribution by [@osklu002](https://github.com/osklu002))

### Added
- **Linux & Tauri v2 Support**: Migration to Tauri v2 and addition of a Linux platform layer (paths, opening folders). New `setup-sidecar.sh` script to manage the virtual environment on Linux.
- **AMD GPU Support (ROCm)**: Hardware detection recognizes AMD GPUs, defaults to Whisper Medium for AMD, and enables CTranslate2 cub_caching allocator with CPU fallback.
- **Sidecar i18n**: AI pipeline logs now follow the language chosen in the frontend user interface.

### Fixed
- **Alignment Time Offset**: Allowed .lrc time offset compensation up to 15 seconds when confirmed by the vocal stem.
- **Freestyle Notes Outlier Issue (swift-f0)**: Recalibrated confidence threshold to 0.55 following swift-f0 0.2 internal changes, preventing excessive unscored freestyle notes.
- **Octave Outliers in Pitch**: Fold octave outliers (>18 semitones away) back toward the local melody context, preserving pitch class.
- **Review Screen Audio Clock**: Web Audio API used for review audio playback, ensuring accurate timeline synchronization.
- **Cross-Platform Tests**: Tests with hardcoded Windows `C:\` paths adjusted for OS independence.

## [0.21.3] — 2026-09-25 (contribution by [@DJ-Joel](https://github.com/DJ-Joel))

### Fixed

- **Generating a song again silently overwrote a finished, hand-corrected package.** The package folder is named after the artist and title, so a second generation of the same song lands in the same folder and rewrites its `.txt` - including every correction made in the review screen - with no question asked and no copy kept. Found in a review of the project. The app now asks first, once for the whole batch, naming the songs that are already finished. And as a net for a question answered without reading it, a generation into a finished folder first copies the `.txt` and `song_data.json` to `.bak`; if that copy cannot be made, nothing is generated and nothing is overwritten. `.bak` on purpose: the game only reads `.txt`, so the copy does not show up as a second song, and cleaning the helper files leaves it alone. It keeps one copy - the version from just before the latest generation.

- **A failed Save in the review screen threw away every unsaved edit.** The screen had a single error state, and showing it replaced the whole editor with an error box whose only button was "Back" - right when the package fails to load, wrong when a SAVE fails, because the edits that were just refused are exactly what disappears. Checked by making a save fail on purpose: before, the editor was gone; now the error appears above an untouched editor, says nothing was lost, and Save can simply be pressed again. The same applies to rebuilding the video.

- **The pitch step re-read the whole vocal track once for every word.** Each word needs about half a second of audio, and each one opened and decoded the entire stem - around 40 MB for a four-minute song, 150 to 400 times per generation. It now reads only the word's own slice. Measured: 300 whole-file reads took 29 s, 300 slice reads 0.05 s; on real swift-f0 over 152 words, 7.4 s became 0.7 s, with byte-for-byte identical pitch data on every word. On the user's own "Cuts You Up" (351 words) the whole step took 22 s. Nothing in the output changes; it is time given back on every song.

- **One wrong word timing could drag the rest of a section out of place, and then hide it.** The step that tidies the 1-beat overlaps rounding creates had no limit: when a note arrived far out of order from alignment, it pushed every following note behind it and crushed each one to a single beat - and once everything was pushed into order, the overlap check on Save had nothing left to report. Run against the real code, one timestamp placed 400 beats late moved 4 of the 7 notes around it. Rounding can never put a note BEFORE the one ahead of it (it keeps the order), so that case is now recognised as an alignment error rather than a rounding one: both notes are left exactly where they are, the log says which ones, and the review screen's overlap check points at them when the song is saved. Every genuine rounding case behaves as before - checked against the old code on 20,000 random songs with identical results.

## [0.21.2] — 2026-09-21 (contribution by [@DJ-Joel](https://github.com/DJ-Joel))

### Fixed

- **A library update broke every generation at the pitch step.** "Failed to generate the package: SwiftF0.__init__() got an unexpected keyword argument 'confidence_threshold'". swift-f0 was held only by a floor (`>=0.1.2`), so a routine run of the setup pulled 0.2.0 - which broke the API in THREE places at once, not the one the error names: the constructor stopped accepting the analysis parameters, `detect_from_array` became `detect`, and the `voicing` field disappeared altogether. `pipeline/pitch.py` is now on the 0.2.x API and decides voicing itself, comparing confidence against the same 0.85 threshold the old library applied internally. Checked rather than assumed, with both versions installed side by side on identical audio: on a voice-like signal (a harmonic stack with vibrato) 0.2.0 agrees with 0.1.2 on 124 of 125 frames at that threshold, with a median pitch difference of 1.3 Hz - so the tuning still holds. On a PURE SINE the two diverge badly, 0.2.0 being far less confident in an artificial tone, which is worth knowing but is not singing. The requirement now carries a ceiling of `<0.3`, so the next breaking change shows up as a refused install rather than a failed generation, and asks for the `[audio]` extra: the library imports `soxr` to resample our 44.1 kHz vocal down to the 16 kHz the model runs at, but only declares it as an extra - until now it had been arriving by luck, as a dependency of librosa. The same trap as the audioread one recorded earlier. Reported by the user.

- **The setup now installs Deno, the JavaScript runtime yt-dlp needs for YouTube.** Downloads had started printing "No supported JavaScript runtime could be found ... YouTube extraction without a JS runtime has been deprecated, and some formats may be missing". YouTube hands out JavaScript challenges and yt-dlp solves them by running a solver script in a separate runtime, which it shells out to - so keeping yt-dlp itself current, which the app already does on every launch, does nothing for this. Today it costs formats; "deprecated" means it will eventually cost the download. Deno is the runtime yt-dlp enables by default, and it goes into the same `bin` folder as the bundled ffmpeg, which the sidecar already puts at the front of its PATH before any download runs - so there is no flag to pass and nothing else wired up. Non-fatal like the rest of the bundled tools: if the download fails, generating works exactly as it did before. Existing installs pick it up from the **Update AI tools** button; no reinstall needed. Reported by the user.


## [0.21.1] — 2026-09-13

### Fixed

- **RTX 40-series GPUs (Ada Lovelace, sm_89) were being ignored and falling back to the CPU.** PyTorch compatibility checks required the exact GPU compute capability to be textually listed in the pre-compiled kernels (`torch.cuda.get_arch_list()`). Since PyTorch often omits explicit sm_89 binaries to save space (since the architecture runs Ampere kernels flawlessly), modern GPUs were being preemptively blocked by the check. The validation now only requires the GPU to be equal to or newer than the oldest supported architecture.

## [0.21.0] — 2026-09-13 (contribution by [@DJ-Joel](https://github.com/DJ-Joel))

### Added

- **Karaoke video export (.mp4).** A new option renders a karaoke video from the finished package: the lyrics on screen with each syllable filling in time with the music, over the cover or a background image. Also adds a GitHub Actions workflow that builds the Windows installer, so a change can be tested without a full Rust + Node + Python toolchain on the tester's machine.
- **Rebuild the video after correcting the alignment, without reprocessing the song.** The review screen saved the corrected timings and rewrote the `.txt`, but left the `.mp4` on the OLD timings with nothing to say so. Applying a half-second nudge meant running Demucs and WhisperX again - minutes of AI work to redo a step that needs no AI at all. Everything the video needs is already in the folder after a generation, so it now re-renders from `song_data.json` in seconds. Also available as `scripts/rebuild-karaoke-video.ps1`.
- **"Fetch info" reads artist, title and duration from a YouTube link**, before generating, so the fields can be checked rather than typed. The song's real length now also decides WHICH set of synced lyrics to use, instead of trusting LRCLIB's best guess. Adds `update_ytdlp.py`, which keeps yt-dlp current on its own - it ages fast, and a stale copy is the usual reason a download suddenly starts failing.
- **A capable graphics card now gets the bigger recognition model.** "auto" reads the available VRAM and picks `large-v3` when there is room (6 GB or more), staying on `medium` otherwise. Better accuracy for anyone with a good GPU without asking for it, and no risk of running a modest card out of memory - a fix must not make things worse for anyone who was already working.
- **Synced lyrics are now found automatically when the first lookup comes back without them.** LRCLIB's "best guess" endpoint returns a single record, which sometimes carries no synced lyrics at all; the app now falls back to a proper search and picks a result whose duration matches the song.
- **"Update AI tools" button in the app header.** Updating the AI libraries previously meant finding and re-running `setup-sidecar.ps1` by hand. The button reuses the same setup command (the script is idempotent), streams the live progress log, and only appears once the environment is healthy — while the environment is incomplete, the original "Set up AI environment" button still covers it. It is disabled while a song is being generated.

- **Check the lyric timings by ear, and approve them as the master.** LRCLIB's synced lyrics are a stranger's guess: they may belong to another recording, and a single line inside an otherwise correct file can simply be wrong - proven on the user's own "Ministry - Effigy (Im Not An)", where lines 1-3 and 7-34 were right while lines 4-6 sat about four seconds late, so no global offset could have repaired it. The review screen now has a **Lyric timing** table: every line of the package's `.lrc` beside the time the AI actually MEASURED for that line, with the disagreements flagged - so the lines worth listening to are pointed at instead of hunted for. On Effigy it flagged exactly the three lines the user had already found by ear, out of 34. Each time plays from a second before its line, and the same button stops playback. Corrected times are written with **Save as approved** to `%LOCALAPPDATA%\USKMaker\approved-lyrics`, outside the song folder on purpose: deleting or regenerating a song must not throw away work someone did with their ears. Reopening the table fills them back in, matched by the line's TEXT rather than its position, so a refetched `.lrc` cannot shift corrections onto the wrong lines. The file also records the length of the audio it was checked against, and warns when a different recording is loaded later.
- **An approved lyric file overrules everything else in the pipeline.** From then on "Search lyrics" uses the approved version without consulting LRCLIB, the pre-generate warning about lyrics not fitting the audio is skipped, and the sidecar recognises the approval marker and stands down: no duration check, no recognition floor, the approved line starts entering as fixed anchors over whatever Whisper heard. Every defence in `align.py` exists because a third party's guess might be about another recording; a line start a person checked against THIS recording is not a guess, and doubting it would trade a human measurement for a heuristic. Because each line's start and the next line's start are then both fixed, the realignment pass can only search between them - it can no longer drop a phrase nine seconds from where it is sung, which is exactly what it did before. Measured on the user's Effigy after approving: all 34 line starts theirs, and one word in 349 still a guess.
- **"Generate again" sends a finished song back to the main form.** The form is cleared after a generation, so re-running one song meant finding the YouTube link again and retyping the name - the first thing anyone needs after approving corrected lyric timings. A button on the review screen now fills the form back in. The link is deliberately not stored anywhere, but yt-dlp prints it into the process log, which stays in the package folder, so it is recovered from there; when it cannot be (the source was a local file, or the helper files were cleaned) the name is filled in and the message says to paste the link.

- **Keep the backing vocals and harmonies in the karaoke track.** Demucs strips every voice out of the instrumental, harmonies included - and in a lot of music, the 80s synth-pop this gets used for especially, the vocal arrangement is half of what makes the song sound like itself. The app already downloads a second model that tells a LEAD voice from backing voices, but it was only used to help the aligner, and the backing stem it produced was thrown away. A new **Keep the backing vocals** option keeps that stem and mixes it back into the instrumental, so only the lead voice is removed. Tried on a real song before any of it was built: the harmonies came back with no trace of the lead singer, and at their natural level rather than pushed back. Opt-in, because it costs one extra separation pass, and it needs Backtrack switched on - that is the option that makes the instrumental the package's audio. Non-fatal throughout: if the second separation fails for any reason, the package comes out with the ordinary instrumental and says so. The mix passes `normalize=0` deliberately - ffmpeg's mixer divides every input by the number of inputs by default, which would have quietly turned every song down about 6 dB; checked by mixing in a SILENT stem and measuring the result at exactly the original level. User request.

### Fixed

- **Synced lyrics were chosen by a metadata field that LRCLIB often gets wrong, then thrown away later.** The app picked a record by comparing its declared `duration` against the song, but that field is contributor-supplied and can simply be false. Real case (2026-09-06, "Peter Murphy - Cuts You Up"): record 19409675 declares 254.8 s — matching the recording almost exactly — while carrying lyrics that run to 5:12. The sidecar then correctly refused them (`lrc_duration_mismatch`) and alignment fell back to the AI alone; the result put 17 lines of lyrics into eight seconds and left a 63-second hole in the middle of the song. Candidates are now judged by the timestamps INSIDE the file — the last line that actually has words — using the same rule and the same margins as the sidecar, and one that fits the recording is preferred over one whose metadata merely looks right. The timings in the file cannot lie; the number printed beside it can.
- **You only found out that the lyrics did not fit after three minutes of processing.** The check that rejects them lived solely in the sidecar, so it ran during alignment — long after there was anything useful to do about it. The same check now also runs when you press Generate, naming both times ("the synced lyrics run to 5:07, but this recording is 4:14") and letting you stop and pick different lyrics. The sidecar check stays exactly as it was, as the final net.
- **Lyrics ran about three seconds early in the karaoke video, on every line, all the way through.** In the ASS subtitle format karaoke durations are relative to when the line APPEARS, not to the music's clock. Because each line appears early to give you time to read it, the whole fill started early by exactly that lead-in - a constant offset on every line. Fixed with the idiomatic empty `{\k}` pause, which consumes the reading time without painting anything. The `.txt` for the game was correct all along; only the video was wrong.
- **RTX 50-series cards downloaded 2.5 GB of CUDA and then ran on the CPU anyway.** Blackwell (sm_120) only gained kernels in CUDA 12.8, and the setup installed a fixed cu126 build. The pipeline correctly fell back to the CPU rather than crashing, so nothing looked broken - it was just inexplicably slow. The setup now reads the card's real compute capability from `nvidia-smi` and picks cu128 for 12.0 and above, leaving every older card on exactly the path it had before.
- **Words ran together in the video - "missyou", "beenlonelysince", "Oh,and".** By the package format's convention the space separating two words is attached to the LAST note of that word, and that note can be a melisma continuation whose text is a tilde plus a space. Dropping the continuation note took the space with it. The tilde itself is pitch notation and is never displayed; the space beside it is real text.
- **A failed YouTube download showed the raw command line instead of the reason.** yt-dlp writes the real cause on an `ERROR:` line buried among dozens of others, and the user was handed a `CalledProcessError` containing the entire command while "HTTP Error 403: Forbidden" sat hidden in the output. The actual message is now extracted and turned into something actionable - including that a 403 is usually temporary and worth retrying.
- **The setup could stop dead for anyone whose Windows account name is two words.** The torch-protection step hands uv a constraints file kept in `%TEMP%`, and uv splits the value of `--constraints` on whitespace — so `C:\Users\John Smith\AppData\Local\Temp\...` reached it as `C:\Users\John` and the run ended with "File not found", taking the whole setup with it. Measured on 2026-09-05: `-c`, `--constraints`, `--constraints=VALUE` and the `UV_CONSTRAINT` environment variable all split the value; only `-r` survives a path containing a space. The setup now passes the path's 8.3 short name (`C:\Users\JOHNSM~1\...`), which never contains a space. Where 8.3 names are disabled on the volume it skips the update entirely instead of guessing — the same safe fallback already used when the installed torch version cannot be read, on the principle that being out of date beats losing the GPU, and both beat a setup that dies.
- **torchcodec could never load, on any machine.** It ships with torch 2.8 and is what torchaudio and pyannote reach for when decoding audio, but it needs FFmpeg's *shared* libraries — and the bundled ffmpeg is a single self-contained executable with none beside it. Every run failed on all four FFmpeg versions it tries and left a noisy warning in the log. Two things were needed. The setup now installs the seven FFmpeg 7.1.1 shared libraries next to the bundled ffmpeg (version 7 deliberately: torchcodec 0.7.0 ships loaders for FFmpeg 4-7 only, and even 0.10.0 stops at 8, so a "latest" FFmpeg 9 build is unusable). And the sidecar now registers that folder with `os.add_dll_directory`, because since Python 3.8 Windows does not search the PATH for a DLL's dependencies and torchcodec only learned to handle that itself in 0.10.0 — so the libraries could sit in the right folder and still be invisible. Seven files, not six: `avfilter-10` pulls in `postproc-58`, which the "or one of its dependencies" error never names. Harmless while the older decoders still exist; it stops being harmless when whisperx moves to torch 2.9+ and they are removed.
- **Re-running the setup never actually updated anything.** Dependencies are declared with a floor (`>=`), and `uv pip install` without `--upgrade` only checks that what is already installed satisfies the request, then stops — so re-running the setup printed "Audited N packages" and left the user frozen on the versions from the day they first installed, forever, with no warning that the command they ran to "update" does not update. The setup now upgrades, but freezes the installed torch into a constraints file first: `--upgrade` on its own would let whisperx's `torch~=2.8.0` accept a future CPU-only 2.8.1 from PyPI and silently cost the user their GPU — the same failure as the RTX 5080 report. If the installed versions cannot be read, nothing is updated: the previous behaviour is the safe fallback.
- **The torch install message always said "CUDA cu126", even when installing cu128.** The label was hard-coded and never looked at the index actually chosen a few lines earlier, which made the RTX 50 fix look as though it had not taken effect. The label is now derived from the chosen index, so the message and the download cannot disagree.

- **"Fetch info" cut the closing bracket off any song title that ended with one.** The title cleaner strips leftover punctuation from both ends, and its list of characters included brackets - so `Ministry - Effigy (Im Not An)` reached the form as `Effigy (Im Not An`, and went on into the LRCLIB query, the folder name and the generated `.txt`. A bracket at either end is now dropped only when it has no partner in the title, which is what a leftover shell actually looks like; `(Official Video)` and `[HD]` are still stripped as before. The test meant to cover this ("Until Death (Us Do Part)") only checked that the middle survived, so it passed green throughout - it now compares the whole string, and twelve cases were added around it: with the old code nine of them fail. Reported by the user. Also adds the British spelling "Visualiser" to the noise list.

- **The alignment validation warnings came out in Portuguese with the app set to English.** "Sobreposição entre nota 240 (fim=3024)..." - the sentence was built inside `rust-core`, a crate that has no notion of the interface language and should not have one. It now reports overlaps as data (which notes, at which beats) and the app writes the sentence in the language in use, so the Portuguese wording is byte-for-byte what it always was and English speakers finally get English. Reported by the user.

- **Approving a song's timings did not stop the table flagging those same lines.** Five corrections typed, saved and used - and the next package flagged four of the same rows. The times were applied correctly; the table was reading them wrong. "AI heard at" is meant to be the AI's own reading of where a line starts, but once an approved time is in use the AI is TOLD where the line starts, so it has no reading of its own - and the column quietly fell through to the NEXT word in the line. On the user's "Nick Heyward - Tell Me Why (Extended Remix)", 63 of the 65 line starts came from the approved file, so almost every row could report a difference that was never a disagreement: "Blue eyes" showed "+2.5" because that is where the AI measured the word *eyes*, 2.5 s after the start the user had set. Two other rows could never clear at all - the .lrc has 65 lines and the chart 63, because the bracketed backing-vocal lines never make it into the lyrics, so they read "no match" on every future run. A line the user has ruled on - a time typed, or listened to and ticked as already right - is now settled and stops being flagged, and the settled marks travel inside the approved file, matched by the line's text rather than its row number. The difference is still shown, and now says when a line's start came from the approved file rather than from the audio, because a long gap there can still mean the start is early. Reported by the user.

- **Generating the same song a second time into the same folder died, once the helper files were being kept.** "Failed to generate the package: Command '[...ffmpeg.exe, -y, -i, ...video.wav, -vn, ...video.wav]'" - the same path as input and output, which ffmpeg refuses outright ("cannot edit existing files in-place"). The video download saves its file as `video.<ext>` and then extracts the audio beside it as `video.wav`. On a second run yt-dlp finds the video already downloaded and leaves it untouched, so `video.wav` - written by the PREVIOUS run - is the newest `video.*` in the folder, and was chosen as the video to extract audio from. It only bites when intermediate files are kept, which is why it stayed hidden until the new "Generate again" button made re-running a song into the same folder an ordinary thing to do. The `.wav` is now left out of the candidates: it is the file the app writes, not one yt-dlp produced. Reported by the user.

### Changed

- **The "recognition was low" alarm stopped crying wolf.** That warning counts only what Whisper recognised on its own, so it cannot see the realignment pass or the synced lyrics — a limitation the code already noted ("the realignment saves it, but word-recall doesn't know that"). Measured on 2026-09-06 across three of the user's own songs, all with near-identical recognition: Peter Murphy 55% with the `.lrc` REJECTED gave 38% guessed words; Killing Joke 53% with the `.lrc` accepted gave **0%**; Ministry 59% with the `.lrc` accepted gave **0.3%**. The recognition figure barely predicted quality — whether the synced lyrics fit the recording predicted all of it — yet all three got the same red alarm. When the `.lrc` was accepted, actually seeded line starts, and under 5% of words ended up estimated, the message is now a calm note saying so. The red warning is unchanged everywhere else, which is the point: a warning that fires on good packages teaches people to ignore it, and then it is worth nothing on the broken one.
- **When recognition is poor, the synced lyrics now outrank the AI at line starts.** Below 60% measured recall - the share of the lyric WhisperX actually recognised, counted before any realignment - a `.lrc` stops merely filling gaps and takes charge of where lines begin. Above that floor the measured anchors still win, because when recognition is good they are more accurate than any external file.
- **`scripts/setup-sidecar.ps1` is now written in English** (comments and on-screen messages), and its historical notes use unambiguous `YYYY-MM-DD` dates. No code changed — verified by comparing the parsed token stream of both versions.

## [0.20.0] — 2026-08-12

### Added

- **Configurable output audio format (OGG/MP3) and a max resolution cap for the downloaded video.** Previously every package's audio was always OGG, and the video (when included) downloaded at the best available resolution, uncapped (could come in at 4K). You can now choose MP3 — applied to every audio file the package generates (main audio, separated stems, and YARG export) — and cap the video resolution, with **1080p as the new default** (anyone who doesn't touch the setting now downloads a lighter video; audio format still defaults to OGG). User request.
- **Rap/GoldenRap note types in the review screen**, distinct from Freestyle (square corners in the visualization to tell them apart). **"+ Note" button (shortcut `N`)** to manually create a note at the time-marker position, keeping notes chronologically ordered. **Playable piano roll sidebar**, synced with the selected note — a handy pitch reference while reviewing. **Fixed:** moving/resizing notes with the keyboard (arrows/Shift+arrows) while a group was multi-selected only affected one note — it now moves the whole group, matching how dragging already worked. Contributed by [@mur1nu](https://github.com/mur1nu) ([PR #14](https://github.com/walterfr/UltraStarKaraokeMaker/pull/14)).

## [0.19.0] — 2026-08-08

### Added

- **Bulk change note type (Normal/Golden/Freestyle) for the selected group.** Previously only doable note by note. Contributed by [@angelrdgzrivero](https://github.com/angelrdgzrivero) ([PR #13](https://github.com/walterfr/UltraStarKaraokeMaker/pull/13)).

## [0.18.5] — 2026-08-05

### Fixed

- **A detected-but-incompatible GPU stalled the pipeline instead of falling back to CPU.** `resolve_device` only checked whether an NVIDIA GPU with a driver was present (`torch.cuda.is_available()`), not whether the installed torch build actually had compiled KERNELS for it. Older cards (e.g. GTX 750 Ti, Maxwell architecture) passed that check and only failed later, inside Demucs, with "CUDA error: no kernel image is available for execution on the device" — no fallback, no clear warning. The GPU's real capability is now compared against the kernels torch actually ships before picking CUDA; if it doesn't match, it falls back to CPU (slower, but it works) with a log warning. User report (Vitor).

## [0.18.4] — 2026-08-04

### Fixed

- **YouTube download could silently pick up the audio/video from a DIFFERENT song.** `download_from_youtube` picked "the most recently modified `.wav`" in the working folder — if that folder already had any other `.wav` (from an earlier test, for instance), the heuristic could return the wrong file, with no error at all. Real-world result (user report): one song's lyrics aligned against a completely different song's audio, alignment collapsing (0 exact anchors, 61% interpolated). Same pattern fixed in the video download path. The downloaded filename is now fixed (`audio.wav`/`video.*`), removing the ambiguity entirely.

## [0.18.3] — 2026-07-31

### Fixed

- **AI environment setup was failing for everyone since v0.18.0.** `requirements.txt` required `korean-romanizer>=1.4` — a version that never existed (the real package hasn't even reached 1.0; the latest is 0.28.0). Pin corrected. User report (Sethid777).

## [0.18.2] — 2026-07-31

### Fixed

- **Setup didn't test pitch extraction (`swift_f0`), only surfacing the crash when actually generating.** `swift_f0` imports `onnxruntime` just like the lead-vocal-rescue (audio-separator), but without try/except protection — if its onnxruntime fails to load (common cause: missing Microsoft Visual C++ Redistributable), the whole sidecar dies on import, generating nothing. Setup validated other essential libraries but not this one, so it reported "all good" and the user only discovered the problem mid-generation (reported by a real user). `swift_f0` is now also validated during setup, with the same VC++ Redistributable hint if it fails.

## [0.18.1] — 2026-07-31

### Fixed

- **Sidecar diagnostic log could silently disappear.** The Python server's session log was written inside the app's install folder — under the default `perMachine` installer (Program Files), that folder is read-only for regular users, so the write failed and the error was swallowed, falling back to `/dev/null`. If the sidecar died before opening the job's own log (e.g. a crash on torch/CUDA import, a real case with an old GPU), no log survived at all, for the user or for us. This log now lives in `%LOCALAPPDATA%\USKMaker\`, always writable.

## [0.18.0] — 2026-07-31

### Added

- **Extended romanization to Chinese, Korean, Russian, Ukrainian, Hindi, and Greek.** The "Romanize" option (previously Japanese/Hepburn only) now covers more languages, each using its standard system: Chinese → Pinyin with tone marks, Korean → Revised Romanization, Russian/Ukrainian → Cyrillic-to-Latin transliteration, Hindi → IAST, Greek → generic transliteration. The checkbox only appears for languages with an available converter. User request.

## [0.17.0] — 2026-07-30

### Added

- **Visual warning for isolated pitch jumps in the review screen.** In layered productions (e.g. a backing harmony a fifth above the lead vocal), the pitch-recognition AI can sometimes lock onto the wrong voice for an isolated note — confidently, without giving itself away. With no cheap way to auto-correct this without reprocessing the whole song, the review screen now flags these notes (same visual highlight and "jump to next" button already used for other suspicious notes), for a quick manual fix.

## [0.16.0] — 2026-07-30

### Added

- **Paste synced lyrics (.lrc) manually.** The automatic search (LRCLIB) doesn't find everything — under-indexed genres (e.g. EBM, industrial, darkwave) often come up empty. You can now paste the contents of an `.lrc` file found manually on the site; the app extracts the lyrics and uses the line timestamps as alignment anchors, same as the automatic search. User request.
- **New automatic rescue: more sensitive voice detection (VAD).** When alignment comes out poorly, the app now also tries to unlock recognition of quiet/atmospheric vocals (common in soundtracks and certain electronic styles) that the default voice detector simply doesn't register as singing. It only kicks in when the result is already poor, and only keeps the change if it actually helps — measured on 51 third-party songs from the test library to make sure it doesn't hurt songs that already work well. User report (issue #9).

## [0.15.0] — 2026-07-30

### Fixed

- **Synced lyrics (LRCLIB) from the wrong recording are now detected and ignored.** The app searches for synced lyrics by artist/title only, without confirming duration — LRCLIB is a crowdsourced database and can return someone else's live version, remix, or extended edit. Measured on the test library: 66% of the synced lyrics found had a duration inconsistent with the downloaded audio. Now, before using it, the app checks whether the duration matches; if it doesn't, the synced lyrics are ignored (alignment proceeds normally with just the AI) instead of risking wrong note placement.
- **Confusing "no language specified" log removed.** In some cases the log showed a warning that no language had been set, even when the user had picked one on screen — the chosen language was always correctly used for transcription, only the warning was wrong. User report (issue #9).

## [0.14.0] — 2026-07-30

### Added

- **Multi-select notes in the review screen.** `Shift+click` toggles a note in/out of the selected group; `Shift+drag` on the piano roll background opens a selection rectangle that adds the notes inside it to the group. Dragging any note in the group moves the **whole block** (same time and pitch shift applied to all), with a single undo for the gesture. `Del` with a group selected removes all of them at once. Fixes the case where a whole section of the song comes out shifted from automatic alignment and needs a bulk correction instead of adjusting note by note. User request (issue #11).

## [0.13.0] — 2026-07-29

### Fixed

- **The low-confidence alignment warning is now much more visible.** When the app recognizes little of the lyrics in a song (e.g. heavily processed/electronic vocals), the package still comes out, but with a real risk of being out of sync — and the warning about that was small text, easy to miss on an otherwise "success" screen. It's now a proper banner (background and border), matching the rest of the app's style. Found from a real user report (electronic music with processed vocals, only 18% of the lyrics recognized).

## [0.12.0] — 2026-07-26

### Added

- **Romanize (romaji).** New option under **Options**, for Japanese songs: rewrites the package lyrics in **romaji** (Latin alphabet, Hepburn), so people who can't read kana/kanji can sing along. Alignment still runs on the original Japanese — only the final text becomes romaji. For lyrics that are already Latin, nothing changes.

### Fixed

- **The AI environment install no longer fails because of the optional vocal-rescue component.** Before, if `audio-separator` (a 2nd separation pass that improves vocals on some songs) failed to import — common when the Microsoft Visual C++ Redistributable is missing — the setup rejected the **whole** environment and the app wouldn't open, even with everything essential working. That component is now treated as **optional**: the setup only warns, and the app works normally (the pipeline uses the Demucs separation). To re-enable the rescue, install the VC++ Redistributable and run the setup again.
- **The GPU indicator now tells the truth.** Before, the app showed "✓ GPU" whenever an NVIDIA card was present — even when PyTorch had fallen back to CPU and generation would run slow. It now checks whether PyTorch actually sees CUDA and, when it doesn't, shows a clear warning ("⚠ GPU … — torch without CUDA, running on CPU") instead of a false positive.

## [0.11.0] — 2026-07-25

### Added

- **Export for YARG.** New option under **Options**: alongside the UltraStar package, the app assembles a **"(YARG)"** subfolder ready for [YARG](https://yarg.in). YARG reads the UltraStar `.txt` format natively — so there's no format conversion, just packaging into the layout it expects: `notes.txt` (the same chart), `song.ini` (metadata), and the audio files `song.ogg` (instrumental) and `vocals.ogg` (isolated vocal), built from the separation the app already does. Cover (`album.jpg`) and video are included when present. Respects the chosen transpose. Reuses everything the pipeline already produces, at no meaningful extra processing cost.

## [0.10.0] — 2026-07-24

### Added

- **Key change (transpose).** New **Transpose (semitones)** field next to BPM, from −6 to +6. The package comes out in a different key from the original: the app shifts the **audio** (tempo preserved) **and the notes** together, by the same number of semitones — everything stays in sync in the new key. Handy to share or play outside the game already in the right key, or in players without live transpose. Large steps (beyond ±4) degrade the audio; combined with Backtrack, the separation residue becomes more audible. The key is per-song: it resets to the original on each new generation.

## [0.9.0] — 2026-07-23

### Added

- **Backtrack mode (instrumental only).** In the options, tick **Backtrack** and the package audio comes out **without the guide vocal** — just the instrumental, to sing over (real karaoke). It uses the vocal separation the app already does during generation, so it costs no extra time. Quality is that of the separation: some vocal residue may remain here and there. Alignment and notes are unchanged — only the packaged audio.

## [0.8.0] — 2026-07-23

### Added

- **A "Generate again" button.** On the result screen, generates the same song again without retyping anything. Handy when the vocal separation comes out bad on one attempt — it varies each run, and the next one usually improves.
- **The result screen now explains when to use "Review".** Many people didn't realize Review fixes a broken section **without generating again** — so tweaking the lyrics and regenerating kept ruining parts that were already good. A hint on the button now makes it clear: to fix specific bits, use Review (adjusts the notes without re-separating the vocal); regenerating is for when the whole separation came out bad.

## [0.7.1] — 2026-07-22

### Fixed

- **Downloading cover/background/video in review always failed** with "asset download failed". The part that fetches the files mixed warning messages into the response the app reads, corrupting it — it had nothing to do with your AI environment. Fixed; the download works.

## [0.7.0] — 2026-07-22

### Added

- **A notification when a song (or the queue) finishes.** If you left USKMaker generating and walked away, Windows tells you when it's done — `✓ Done: Artist - Title`, or a queue summary. It only shows when the app window is **not** focused (if you're watching the screen, it stays quiet).
- **Review suggests downloading the missing cover, background and video.** When you pick a package to review, the app analyzes the folder and shows what's missing — with a button to **download at once** whatever it lacks (cover via MusicBrainz, background via fanart.tv, clip via YouTube). It also works with **packages not generated here**: in that case the app reads the `.txt` to get artist/title and what already exists. *(Editing the notes remains only for packages generated by USKMaker.)*

## [0.6.0] — 2026-07-20

### Added

- **41 song languages, no longer just 3.** The "Song language" selector offered only Portuguese, English and Spanish — anyone with a song in Croatian, Korean, German, Japanese, etc. had no option (forcing English gave poor results). It now lists all 41 languages the app can align word-by-word. For non-Latin-script languages (Korean, Japanese, Russian, Arabic…), type the lyrics in the native script (한국어, not romanized) — a hint shows when you pick one. *(The engine already supported them all; the screen was just missing the option.)*

## [0.5.1] — 2026-07-19

### Fixed

- **Some songs failed to generate with the error `cannot access local variable 'pct'`.** It happened precisely with the songs the app aligned **perfectly** (no guessed words) — clean recordings. A programming mistake crashed the app right after alignment, while assembling the quality warnings. Fixed; those songs generate normally now. (Bug present since v0.3.8.)

## [0.5.0] — 2026-07-18

### Fixed

- **When "Set up AI environment" failed, it hid the reason.** The screen showed only `Traceback (most recent call last):` and stopped there — without saying which library failed or what the error was, leaving "run it again" as the only option. The cause was in the script itself: on Windows PowerShell, the first line of Python's error became a fatal failure and the rest of the diagnosis was thrown away. Now each library is tested separately and, when one fails, setup says **which** one and shows the **end of the traceback** (where the real error lives). As a bonus, a mere warning (like the "torchcodec" one) no longer fails a library that loaded fine.

### Changed

- **New interface: the window is now a two-column workspace that no longer scrolls.** The song and lyrics are on the left (the lyrics now fill all the available height); the package (language, BPM, folder and options) sits in cards on the right. The **Generate** button is always visible in a fixed bottom bar — you no longer scroll the whole page to reach it. While generating, the right column shows only the progress; when done, only the result. On narrow windows the columns stack automatically. Options now use short labels with the explanation in a tooltip, so each fits on one line.

## [0.4.1] — 2026-07-17

### Fixed

- **A YouTube link downloaded the whole playlist.** When the link carried `&list=...` (the "Mix"/auto-radio YouTube adds by itself, or an actual playlist), the app downloaded the entire list — you pasted one clip and got a dozen songs. It now downloads only the video you picked.
- **A crash at the alignment step (Step 4) for anyone without ffmpeg on their system PATH.** Generation reached Step 4 and died with a huge error (`WinError 2`, "the system cannot find the file specified"). Cause: the alignment library called `ffmpeg` by name, without using the ffmpeg the app already bundles. The bundled ffmpeg now goes on the process path before alignment — a separate ffmpeg install is no longer needed. (The noisy "torchcodec" warning shown alongside was harmless, not the cause.)

## [0.4.0] — 2026-07-17

### Added

- **Duet mode (two voices).** Tick the **Duet** box and say who sings each part in the lyrics with a tag at the start of the line — `P1:`, `P2:`, or `P1&P2:` when they sing together (a line with no tag stays with the previous singer). The package comes out in the community duet format: `#P1`/`#P2` headers (names taken from the artist, e.g. "Elton John & Kiki Dee"), the body split into two `P1`/`P2` blocks, and a `[DUET]` filename suffix. Both voices are already in the vocal the app isolates — the alignment doesn't change; the tag just says whose each line is. In duet mode, the lead-vocal rescue is skipped (it would drop the second singer).

## [0.3.8] — 2026-07-17

### Added

- **A warning when the app can't make out the lyrics well.** There was a way for a package to come out out-of-sync with no warning at all: when the app "heard" something else and placed the notes with false confidence, in the wrong spots. The previous warning only caught the case where the app *couldn't* place the notes — not the case where it placed them wrongly. Now, when lyric recognition comes out low, the result screen tells you to check the sync (and, if it's off, generate again). Found by measuring 60 songs against hand-made charts.

## [0.3.7] — 2026-07-17

Two note-accuracy improvements, both measured against 1444 hand-made charts.

### Changed

- **Fewer stray tildes (`~`).** The `~` marks a note that holds and changes pitch within the same syllable — but the app was overdoing it: putting `~` on three times as many notes as hand-made charts do. The cause was mistaking a note that *slides* in pitch (common when singing) for an actual note change. The `~` proportion now matches what humans do.

### Fixed

- **A number in the lyrics could send a note to the wrong place.** When the app "heard" a number in the song (e.g. "17") and your lyrics also had it written as a digit, it could pin a note at an invented time with false confidence. That case is now detected and the note is measured correctly. (Writing the number out — "seventeen" — was never affected.)

## [0.3.6] — 2026-07-17

### Fixed

- **If you installed in the last few weeks, you're probably running without your GPU — and don't know it.** Setup downloaded ~2.5 GB of the CUDA build of PyTorch and then, on the very next step, **silently replaced it with a build that has no CUDA**. The result: processing on the CPU (~10 min per song instead of ~2), while the app still showed "✓ GPU". Worse, when it was noticeable at all, the message blamed your **graphics driver** — which never had anything to do with it. **If you have an NVIDIA GPU, re-run "Set up AI environment"** and check the final line: it should say `CUDA disponivel: True`.
  *(The bug appeared on its own, with nobody touching anything: the library we download started serving a version newer than the one the app needs.)*

- **Songs that came out completely out of sync now fix themselves.** Vocal separation varies between attempts, and once in a while a bad one comes out — when it does, the app can't make out the singing and the whole package is wrong. It now detects that and **redoes the separation automatically**, keeping the better result. Costs 1–3 minutes, and only when the first attempt failed.

- **If it still fails, the app says so** instead of delivering silently. Before, a package with 89% guessed notes carried the same discreet notice as one with 5%.

- **Notes past the end of the song.** When the alignment got lost, notes could be written beyond the end of the audio — the game would show notes with nothing to sing.

### Changed

- **`#GAP` rounded to 10 ms** (`1927` → `1930`). The value came from the start of the first detected word, whose real precision is tens of milliseconds — the millisecond there was noise dressed up as exactness. It's the community convention, and 10 ms is well below what the ear notices.

## [0.3.5] — 2026-07-16

### Added

- **Separate vocal and instrumental tracks in the package** (optional). Tick the box and the package also carries the isolated vocal and the backing track, letting the game **control the guide vocal's volume separately from the instrumental** — turn it up to learn a song, off to sing solo. The separation already happened anyway (it's how the app understands the singing); the tracks were simply thrown away at the end. It makes the package almost 3× bigger, so the box starts unticked.

### Fixed

- **Manual BPM is literal again.** In v0.3.4 the value you typed was adjusted along with the automatic one. The field exists for you to override the detection when it gets it wrong — so now exactly what you type is what gets written. If the value falls outside the range that yields the most precise notes, the log just says so, without touching your number.

## [0.3.4] — 2026-07-16

Chart-quality improvements and a bug that broke packages silently. Much of this came from reviewing the neighbouring projects ([UltraSinger](https://github.com/rakuri255/UltraSinger), [UltraStar-Creator](https://github.com/UltraStar-Deluxe/UltraStar-Creator), [usdb_syncer](https://github.com/bohning/usdb_syncer)) and the [official spec](https://github.com/UltraStar-Deluxe/format).

### Fixed

- **A title with `?`, `/` or `:` broke the package.** We sanitized the folder name but not the files inside it, and one ordinary character was enough to break things in three ways: "AC/DC" sent the audio into a different folder (a package with no sound, and no error at all), "Quem?" made generation fail outright, and "Song 2: Live" created a **0-byte** file with the audio hidden in an NTFS stream — silently. Names now follow the same convention USDB uses ("AC/DC" becomes "AC-DC"). Your title and artist stay untouched inside the file and in the cover/year/genre lookups.
- **Much more accurate notes: `#BPM` now uses the fine grid that hand-made charts use.** UltraStar's `#BPM` isn't the song's tempo — it's the unit of the timing grid. We were writing the real tempo, which made the grid too coarse: **59% of notes were stuck at the minimum duration**, because their real length simply didn't fit. Note lengths now reflect what's actually sung, and the per-note timing error dropped by half.
- **Numbers in the lyrics ("20", "1985") got the wrong note.** Nobody sings "two-zero", they sing "twenty" — and the aligner doesn't understand digits. The number's note came out up to 6× too short and too early. It now follows what's actually sung, while your lyrics keep the number as you wrote it.

### Added

- **`#AUDIO` tag** in the package, alongside `#MP3` and pointing at the same file. It's where the format is heading: the spec already tells players to prefer `#AUDIO` when present, and the next format version makes it the required one. Writing both serves new and old players.

### Note

- The AI environment gained one new library (for spelling numbers out). If you **don't** re-run **Set up AI environment**, everything keeps working — you just won't get the number fix.

## [0.3.3] — 2026-07-16

### Changed

- **Git is no longer required to install.** `whisperx` (the alignment library) was the only dependency installed straight from its GitHub repo (`git+https://...`), and it alone forced **Set up AI environment** to require Git on the machine. Without it, setup died halfway and generation later failed with *"the sidecar exited unexpectedly"* and no log at all. It now comes from PyPI, pinned (`whisperx==3.8.7rc1`) — which also makes installs reproducible, since `git+` tracked the repo's latest commit, a moving target. It's the exact same version as before: the PyPI package was verified to be the same code file-by-file, and confirmed with a full end-to-end generation. Generated packages are unchanged.

## [0.3.2] — 2026-07-16

### Fixed

- **The app reported "environment OK" when it wasn't.** If the AI-environment setup failed halfway, the app still showed the green ✓ and hid the setup button; generation then failed with *"the sidecar exited unexpectedly"* and **no log** (the process died before creating it). The app now actually probes the libraries and reports which ones are missing.
- **Setup now fails loudly** when something goes wrong, instead of ending with a success message.

### Added

- **Automatic golden notes** (`*`) on sustained parts, like hand-made charts (~5% of notes, a ratio calibrated by measuring community charts). Packages previously had none.
- **Octave consistency** for pitch — fixes isolated notes where the detector picked the wrong octave.

### Changed

- **Much more precise timing** — syllable splits follow the actual voice (instead of dividing time evenly), with real **melisma (`~`)** on sustained syllables and sturdier alignment anchors. Contributed by [@Alejololer](https://github.com/Alejololer).
- **Lead-vocal rescue** — when backing vocals break the alignment, the app isolates the lead vocal and retries, accepting the result only if it improves. Contributed by [@Alejololer](https://github.com/Alejololer).
- The review screen now also flags notes measured with **low confidence**, not just estimated ones.
- New `eval/` module: a quality evaluation harness (time-domain scoring). Contributed by [@Alejololer](https://github.com/Alejololer).

## [0.3.1] — 2026-07-15

### Fixed

- **Setup wouldn't start on some machines** — the "Set up AI environment" button failed with a path error (`Join-Path ... the argument "drive" is null`) on Windows PowerShell 5.1.
- **Crash on accents/emoji** — titles or tags with special characters (CJK, emoji) took down processing on Windows. Everything is UTF-8 now.

### Added

- **Auto-fills title and artist** from the audio file's tags (only fields you haven't filled in).
- **`#BACKGROUND` image** in the package: a real 16:9 background via [fanart.tv](https://fanart.tv/get-an-api-key/) (optional, with `FANARTTV_API_KEY`); without the key it reuses the cover, so every package with a cover gets a background.
- **Automatic BPM correction** — fixes the common half/double error in detected tempo.
- **"Keep only the essentials" checkbox** — at the end of the queue, deletes the auxiliary files (`.lrc`/`.log`/`.json`) from each folder (optional; removes that package's review screen).
- A discreet project support link on the About page.

### Changed

- **Title/artist fields moved above the lyric search** — the search depends on them.

## [0.3.0] — 2026-07-12

### Added

- **One-button AI environment setup.** "Set up AI environment" downloads `uv` (which installs Python 3.12 for you if missing), a **bundled ffmpeg** (with libvorbis) and the AI libraries, with live progress in the app. No more installing Python by hand, putting ffmpeg on PATH, or running `setup-sidecar.ps1` (still available as an alternative).

## [0.2.2] — 2026-07-12

### Fixed

- **Machines without an NVIDIA GPU** (e.g. Intel Iris Xe) crashed with `AssertionError: Torch not compiled with CUDA enabled`, even though the UI showed CPU mode. The app now detects the absence of CUDA and runs everything on the CPU automatically.

## [0.2.1] — 2026-07-12

Fixes from community feedback, validated against the [official format spec](https://github.com/UltraStar-Deluxe/format/blob/main/The%20UltraStar%20File%20Format%20(v1).md).

### Fixed

- **Tilde (`~`) on syllables** — a `~` was prefixed to every continuation syllable, and the game displayed the literal tilde on screen ("Ju~rei").
- **GAP / first note** — the first note now starts at beat 0 and the real vocal lead-in moves to the `#GAP` tag, so re-syncing to a different audio source is just a GAP tweak.
- **Translated error messages** — errors coming from the Rust core now follow the UI language.

## [0.2.0] — 2026-07-12

### Added

- **Song queue + warm models** — a persistent Python sidecar keeps the AI models loaded between songs; from the 2nd song on, alignment is much faster.
- **Lyric fetching (LRCLIB)** by artist + title. When a synced version exists, each line's timing feeds the alignment as anchors.
- **Bilingual PT/EN interface**, detecting the system language.
- **Organized output** into an `Artist - Title` subfolder (the UltraStar collection convention).
- Splash screen, About page and a crisp taskbar icon.

### Changed

- **UX rework** — environment check on startup, real-time lyric validation, a step list with status and duration, real cancellation, and a result view with cover, metadata and a measured-vs-estimated note count.

## [0.1.0] — 2026-07-09

First public release: the complete pipeline (synced lyrics, pitch, BPM, metadata, video), a Windows installer and assisted AI-environment setup.

[0.9.0]: https://github.com/walterfr/UltraStarKaraokeMaker/releases/tag/v0.9.0
[0.8.0]: https://github.com/walterfr/UltraStarKaraokeMaker/releases/tag/v0.8.0
[0.7.1]: https://github.com/walterfr/UltraStarKaraokeMaker/releases/tag/v0.7.1
[0.7.0]: https://github.com/walterfr/UltraStarKaraokeMaker/releases/tag/v0.7.0
[0.6.0]: https://github.com/walterfr/UltraStarKaraokeMaker/releases/tag/v0.6.0
[0.5.1]: https://github.com/walterfr/UltraStarKaraokeMaker/releases/tag/v0.5.1
[0.5.0]: https://github.com/walterfr/UltraStarKaraokeMaker/releases/tag/v0.5.0
[0.4.1]: https://github.com/walterfr/UltraStarKaraokeMaker/releases/tag/v0.4.1
[0.4.0]: https://github.com/walterfr/UltraStarKaraokeMaker/releases/tag/v0.4.0
[0.3.8]: https://github.com/walterfr/UltraStarKaraokeMaker/releases/tag/v0.3.8
[0.3.7]: https://github.com/walterfr/UltraStarKaraokeMaker/releases/tag/v0.3.7
[0.3.6]: https://github.com/walterfr/UltraStarKaraokeMaker/releases/tag/v0.3.6
[0.3.5]: https://github.com/walterfr/UltraStarKaraokeMaker/releases/tag/v0.3.5
[0.3.4]: https://github.com/walterfr/UltraStarKaraokeMaker/releases/tag/v0.3.4
[0.3.3]: https://github.com/walterfr/UltraStarKaraokeMaker/releases/tag/v0.3.3
[0.3.2]: https://github.com/walterfr/UltraStarKaraokeMaker/releases/tag/v0.3.2
[0.3.1]: https://github.com/walterfr/UltraStarKaraokeMaker/releases/tag/v0.3.1
[0.3.0]: https://github.com/walterfr/UltraStarKaraokeMaker/releases/tag/v0.3.0
[0.2.2]: https://github.com/walterfr/UltraStarKaraokeMaker/releases/tag/v0.2.2
[0.2.1]: https://github.com/walterfr/UltraStarKaraokeMaker/releases/tag/v0.2.1
[0.2.0]: https://github.com/walterfr/UltraStarKaraokeMaker/releases/tag/v0.2.0
[0.1.0]: https://github.com/walterfr/UltraStarKaraokeMaker/releases/tag/v0.1.0
