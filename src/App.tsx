import { useEffect, useMemo, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { open as openDialog, save as saveDialog, ask } from "@tauri-apps/plugin-dialog";
import { writeText } from "@tauri-apps/plugin-clipboard-manager";
import { isPermissionGranted, requestPermission, sendNotification } from "@tauri-apps/plugin-notification";
import { getVersion } from "@tauri-apps/api/app";
import { resourceDir } from "@tauri-apps/api/path";
import { check as checkOtaUpdate, Update as OtaUpdate } from "@tauri-apps/plugin-updater";
import { relaunch } from "@tauri-apps/plugin-process";
import ReviewScreen from "./review/ReviewScreen";
import { useI18n, StrKey } from "./i18n";
import { isApprovedLrc } from "./review/lrcTiming";
import { songLanguage, suggestLanguage, suspiciousTags } from "./langDetect";
import { isHeader, sungText, textByLanguage, unknownTags } from "./lyricTags";
import { lyricsSiteFor } from "./app/lyricsSites";
import { cleanTitle } from "./app/lyricsMatch";
import {
  findLyrics,
  LRC_HARD_MARGIN_S,
  LRC_MIN_COVERAGE,
  lrcLastSungSecond,
  lrcFitsAudio,
  fmtMMSS,
  lrcToPlain,
  candidatePlain,
  candidateTiming,
  type LrclibTrack,
} from "./app/lrclib";
import { type LyricsCandidate } from "./app/lyricsMatch";
import type {
  SourceMode,
  PipelineResult,
  PackageAnalysis,
  LibrarySongItem,
  EnvCheck,
  QueueItem,
  AudioTags,
} from "./app/types";
import {
  SETTINGS_KEY,
  type PersistedSettings,
  QUEUE_KEY,
  loadSettings,
  loadGame,
  saveGame,
  parseQueueItems,
  loadSavedQueue,
} from "./app/storage";
import { LANGUAGES, languageName, NON_LATIN_LANGS, ROMANIZABLE_LANGS } from "./app/languages";
import LogoMark from "./app/LogoMark";
import AboutDialog from "./app/AboutDialog";
import LibraryDialog from "./app/LibraryDialog";
import AssetPanel from "./app/AssetPanel";
import VideoChoice, { type FoundVideo } from "./app/VideoChoice";
import QueuePanel from "./app/QueuePanel";
import { pickGame } from "./app/UltraStarButton";
import { isYoutubeListPage } from "./app/youtubeLink";
import StepsCard, { STEP_KEYS } from "./app/StepsCard";
import ResultSummary from "./app/ResultSummary";
import { appWindow, useWindowState } from "./app/appWindow";
import AppHeader from "./app/AppHeader";
import SetupStatus from "./app/SetupStatus";
import ToolUpdates, { type ToolChange, type UpdateState } from "./app/ToolUpdates";

// USKMaker - tela principal.
//
// UX (07/2026): prevenção antes de gastar GPU (validação de letra ao digitar,
// checagem de ambiente na abertura), espera legível (lista de etapas com
// estado + cronômetro + cancelar de verdade), memória entre sessões
// (preferências e janela) e resultado rico. Interface bilíngue PT/EN
// (ver i18n.tsx) com splash e página "Sobre".

const CANCELLED_MSG = "__CANCELADO__";
// Chave Pix "copia e cola" (BR Code, CRC16 validado) para apoio via a página Sobre.
const PIX_PAYLOAD =
  "00020101021126400014br.gov.bcb.pix0118walterfr@gmail.com5204000053039865802BR5915WALTER REBOUCAS6009FORTALEZA62070503***63045603";

// Padrões na letra que historicamente causam pacote ruim - detectados AO
// DIGITAR, antes de gastar minutos de GPU (mensagens em i18n.tsx).
const LYRIC_CHECKS: { pattern: RegExp; key: StrKey }[] = [
  { pattern: /\(\s*\d+\s*[xX]\s*\)|\(\s*[xX]\s*\d+\s*\)/, key: "lyricWarn2x" },
  { pattern: /\(\s*bis\s*\)/i, key: "lyricWarnBis" },
  { pattern: /\[\d{1,2}:\d{2}/, key: "lyricWarnLrc" },
];

// Letra com poucas palavras para a duração do áudio: provável refrão repetido
// que não foi colado. Medido em 05/12 nos 1956 charts da gold (palavras / min
// de áudio): letra completa < 30 em 2,8%; sem as linhas repetidas < 30 em 30%
// das músicas em que a repetição é >= 30% da letra. Só dica (sinal fraco).
const MIN_LYRICS_WPM = 30;

// "?" de ajuda dentro de um <label>: clicar nele não pode marcar a caixa (o
// usuário só queria ler a ajuda), e o texto tem de chegar ao teclado e ao
// leitor de tela, já que o title do label só aparece no hover do mouse.
function Tip({ text }: { text: string }) {
  return (
    <span
      className="tip-mark"
      role="img"
      tabIndex={0}
      aria-label={text}
      title={text}
      onClick={(e) => e.preventDefault()}
    >
      ?
    </span>
  );
}

function App() {
  const { t, lang } = useI18n();
  const saved = useMemo(loadSettings, []);
  const [sourceMode, setSourceMode] = useState<SourceMode>(saved.sourceMode ?? "youtube");
  const [youtubeUrl, setYoutubeUrl] = useState("");
  const [filePath, setFilePath] = useState("");
  const [lyricsText, setLyricsText] = useState("");
  const [title, setTitle] = useState("");
  const [artist, setArtist] = useState("");
  // aviso transitório "preenchemos X a partir do arquivo" (auto-fill de tags)
  const [tagsMsg, setTagsMsg] = useState<string | null>(null);
  const [language, setLanguage] = useState(saved.language ?? "pt");
  // Idioma que a letra parece ter, quando é outro que o escolhido (null = sem aviso).
  const suggestedLanguage = useMemo(() => {
    // the untagged text and what is tagged as the chosen language
    const parts = textByLanguage(lyricsText);
    return suggestLanguage(language, (parts.get("") ?? "") + (parts.get(language) ?? ""));
  }, [language, lyricsText]);
  const lyricsSite = useMemo(
    () => lyricsSiteFor(songLanguage(language, lyricsText, title, artist)),
    [language, lyricsText, title, artist],
  );
  const [bpm, setBpm] = useState("");
  // Tom fixo: transpõe o pacote N semitons. Por-música (não persiste): cada
  // faixa tem seu tom, guardar entre gerações transporia a próxima sem querer.
  const [transpose, setTranspose] = useState("0");
  const [withVideo, setWithVideo] = useState(saved.withVideo ?? false);
  const [bgVideo, setBgVideo] = useState(saved.bgVideo ?? false);
  const [bgVideoUrl, setBgVideoUrl] = useState("");
  const [cleanWork, setCleanWork] = useState(saved.cleanWork ?? true);
  // Apagar TODOS os auxiliares (lrc/log/json + letra de entrada) da pasta de
  // cada música ao fim da fila. Remove song_data.json; ao revisar depois,
  // o chart .txt recria os dados auxiliares. Padrão desligado.
  const [cleanExtras, setCleanExtras] = useState(saved.cleanExtras ?? false);
  const [withStems, setWithStems] = useState(saved.withStems ?? false);
  const [duet, setDuet] = useState(saved.duet ?? false);
  const [backtrack, setBacktrack] = useState(saved.backtrack ?? false);
  // Devolve as vozes de apoio ao instrumental. Só vale com o backtrack
  // ligado - é ele que faz o áudio do pacote ser o instrumental.
  const [keepHarmonies, setKeepHarmonies] = useState(saved.keepHarmonies ?? false);
  const [yargExport, setYargExport] = useState(saved.yargExport ?? false);
  const [mp4Export, setMp4Export] = useState(saved.mp4Export ?? false);
  const [midiExport, setMidiExport] = useState(saved.midiExport ?? false);
  const [whisperModel, setWhisperModel] = useState<string>(saved.whisperModel ?? "auto");
  const [game, setGame] = useState(loadGame);
  const [ytCookiesBrowser, setYtCookiesBrowser] = useState<string>(saved.ytCookiesBrowser ?? "");
  // Duração da faixa em segundos, quando conhecida (Buscar dados do vídeo, ou
  // as tags de um arquivo local). É o que desempata a escolha de letra no
  // LRCLIB - ver a nota longa em searchLyrics().
  const [trackDuration, setTrackDuration] = useState<number | null>(null);
  const [trackAlbum, setTrackAlbum] = useState<string>("");
  const [fetchingInfo, setFetchingInfo] = useState(false);
  const [romanize, setRomanize] = useState(saved.romanize ?? false);
  const [strictLrc, setStrictLrc] = useState(saved.strictLrc ?? false);
  const [verifyAlignmentPref, setVerifyAlignmentPref] = useState<boolean | null>(saved.verifyAlignmentOn ?? null);
  const [audioFormat, setAudioFormat] = useState<"ogg" | "mp3">(saved.audioFormat ?? "ogg");
  const [maxVideoResolution, setMaxVideoResolution] = useState(saved.maxVideoResolution ?? 1080);
  // I4: por música e fora das configurações salvas - esquecida ligada, ela
  // estragaria a próxima música (que quase sempre precisa de separação).
  const [skipSeparation, setSkipSeparation] = useState(false);
  const [outDir, setOutDir] = useState(saved.outDir ?? "");

  // Letra sincronizada (.lrc) do LRCLIB: guardada crua e enviada ao pipeline,
  // onde os tempos de início de linha viram âncoras do alinhamento. Editar a
  // letra depois da busca é seguro: linhas divergentes simplesmente não casam.
  const [syncedLyrics, setSyncedLyrics] = useState<string | null>(null);
  const [lyricsSearching, setLyricsSearching] = useState(false);
  const [lyricsCandidates, setLyricsCandidates] = useState<LyricsCandidate<LrclibTrack>[]>([]);
  const insertedLyricsRef = useRef("");
  const [lyricsSearchMsg, setLyricsSearchMsg] = useState<{ kind: "ok" | "warn" | "err"; text: string } | null>(null);
  // Colar .lrc manualmente: caminho alternativo à busca automática (LRCLIB)
  // - gêneros pouco indexados (ex.: EBM/industrial/darkwave) não aparecem na
  // busca por artista/título, mas o usuário acha a letra sincronizada indo
  // direto no site. Mesmo destino (syncedLyrics) da busca automática - o
  // pipeline não se importa de onde o .lrc veio.
  const [manualLrcOpen, setManualLrcOpen] = useState(false);
  const [manualLrcText, setManualLrcText] = useState("");

  // Fila de músicas: enfileira várias e processa em série, sem reabrir o app.
  // O frontend é dono da fila (loop chamando run_pipeline por item); o sidecar
  // persistente do Rust mantém os modelos quentes entre uma música e outra.
  // Persistida em localStorage (QUEUE_KEY) para poder retomar depois de fechar
  // o app ou desligar o PC (Issue #37).
  const [queue, setQueue] = useState<QueueItem[]>(() => loadSavedQueue());
  const nextIdRef = useRef(queue.reduce((m, it) => Math.max(m, it.id), 0) + 1);

  const [isRunning, setIsRunning] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [cancelled, setCancelled] = useState(false);
  // Pular: mesmo cancel_pipeline do Cancelar (mata só o job atual), mas o
  // ref avisa o processQueue para seguir para a próxima em vez de parar.
  const [skipping, setSkipping] = useState(false);
  const skipRequestedRef = useRef(false);
  const [logs, setLogs] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<PipelineResult | null>(null);
  // O pacote mostrado em `result` teve auxiliares apagados? A revisão importa
  // o chart .txt e recria song_data.json quando ele é aberto.
  const [resultCleaned, setResultCleaned] = useState(false);
  const [currentStep, setCurrentStep] = useState(0);
  const [elapsed, setElapsed] = useState(0);
  const [env, setEnv] = useState<EnvCheck | null>(null);
  // Verdade real da GPU: torch.cuda.is_available(). null = ainda não checado
  // (ou hardware sem GPU). Vem de um probe SEPARADO e deferido — o gpuName do
  // env é só o hardware (nvidia-smi), que pode mentir se o torch caiu pra CPU.
  const [cudaOk, setCudaOk] = useState<boolean | null>(null);
  const verifyAlignment = verifyAlignmentPref ?? cudaOk === true;
  // Quantas opções escondidas em "Avançado" estão fora do padrão.
  const advancedChanged = [
    strictLrc && !!syncedLyrics,
    verifyAlignment !== (cudaOk === true),
    !cleanWork,
    cleanExtras,
    whisperModel !== "auto",
    ytCookiesBrowser !== "",
  ].filter(Boolean).length;
  const [reviewDir, setReviewDir] = useState<string | null>(null);
  const [reviewAtS, setReviewAtS] = useState<number | undefined>(undefined);
  const [analysis, setAnalysis] = useState<(PackageAnalysis & { dir: string }) | null>(null);
  const [librarySongs, setLibrarySongs] = useState<LibrarySongItem[] | null>(null);
  const [libraryFilter, setLibraryFilter] = useState("");
  // Snapshot da última música gerada (input + rótulo) para "Gerar de novo"
  // sem redigitar. O input é o mesmo objeto que foi para o run_pipeline.
  const [lastGen, setLastGen] = useState<{ input: Record<string, unknown>; artist: string; title: string } | null>(null);
  const [fetchingAssets, setFetchingAssets] = useState(false);
  const [videoChoice, setVideoChoice] = useState<{ videos: FoundVideo[]; songLength: number | null } | null>(null);
  const [assetMsg, setAssetMsg] = useState<string | null>(null);

  // Setup in-app do ambiente de IA (uv + ffmpeg + libs), quando não configurado.
  const [settingUp, setSettingUp] = useState(false);
  const [setupLog, setSetupLog] = useState<string[]>([]);
  const [setupDone, setSetupDone] = useState(false);
  const [setupError, setSetupError] = useState<string | null>(null);
  // Mesmo comando para os dois fluxos (o setup-sidecar.ps1 e idempotente e,
  // desde 05/09/2026, atualiza as libs ao rodar de novo). O modo so decide
  // QUAIS TEXTOS mostrar - nao muda o que e executado.
  const [setupMode, setSetupMode] = useState<"setup" | "update">("setup");

  // splash: visível na abertura, some com fade (leve - overlay, sem janela extra)
  const [splashState, setSplashState] = useState<"show" | "fade" | "gone">("show");
  const [showAbout, setShowAbout] = useState(false);
  const [appVersion, setAppVersion] = useState("");
  const [pixCopied, setPixCopied] = useState(false);
  const [availableUpdate, setAvailableUpdate] = useState<OtaUpdate | null>(null);
  const [otaInstalling, setOtaInstalling] = useState(false);
  const [otaProgress, setOtaProgress] = useState(0);

  async function installOtaUpdate() {
    if (!availableUpdate || otaInstalling) return;
    const notesPreview = availableUpdate.body
      ? `\n\n${availableUpdate.body.slice(0, 600)}${availableUpdate.body.length > 600 ? "…" : ""}`
      : "";
    const ok = await ask(
      `${t("otaConfirm", { version: availableUpdate.version })}${notesPreview}`,
      { title: "USKMaker" }
    );
    if (!ok) return;
    setOtaInstalling(true);
    setOtaProgress(0);
    try {
      let downloaded = 0;
      let total = 0;
      await availableUpdate.downloadAndInstall((event) => {
        if (event.event === "Started") {
          total = event.data.contentLength ?? 0;
        } else if (event.event === "Progress") {
          downloaded += event.data.chunkLength;
          if (total > 0) {
            setOtaProgress(Math.min(99, Math.round((downloaded / total) * 100)));
          }
        } else if (event.event === "Finished") {
          setOtaProgress(100);
        }
      });
      await relaunch();
    } catch (err) {
      setError(`${t("otaError")}: ${String(err)}`);
      setOtaInstalling(false);
    }
  }

  async function copyPix() {
    try {
      await writeText(PIX_PAYLOAD);
      setPixCopied(true);
      setTimeout(() => setPixCopied(false), 2500);
    } catch {
      /* clipboard indisponível - silencioso */
    }
  }

  const logEndRef = useRef<HTMLDivElement>(null);
  const startedAtRef = useRef(0);

  const lyricsInfo = useMemo(() => {
    const sung = sungText(lyricsText); // without headers and language tags
    const lines = sung.split("\n").filter((l) => l.trim()).length;
    const words = sung.split(/\s+/).filter(Boolean).length;
    const warnings = LYRIC_CHECKS.filter((c) => c.pattern.test(lyricsText)).map((c) => t(c.key));
    const unknown = unknownTags(lyricsText);
    if (unknown.length) warnings.push(t("lyricWarnTag", { tags: unknown.map((c) => `[${c}]`).join(", ") }));
    if (sung.split("\n").some((l) => /^\s*\[[^\]\d][^\]]*\]\s*$/.test(l) && !isHeader(l))) warnings.push(t("lyricWarnSection"));
    for (const s of suspiciousTags(lyricsText)) {
      warnings.push(t("langTagLooksLike", { tag: s.tag.toUpperCase(), lang: languageName(s.looksLike) }));
    }
    const minutes = trackDuration && trackDuration > 0 ? trackDuration / 60 : 0;
    if (words > 0 && minutes > 0 && words / minutes < MIN_LYRICS_WPM) {
      warnings.push(t("lyricWarnFewWords", { wpm: Math.round(words / minutes) }));
    }
    return { lines, words, warnings };
  }, [lyricsText, trackDuration, t]);

  const durationBadges = useMemo(() => {
    const audioSec = trackDuration && trackDuration > 0 ? trackDuration : null;
    const lrcSec = syncedLyrics ? lrcLastSungSecond(syncedLyrics) : null;
    if (audioSec === null && lrcSec === null) return null;
    const approved = syncedLyrics ? isApprovedLrc(syncedLyrics) : false;
    let status: "ok" | "warn" | "err" | null = null;
    let tooltip = "";
    if (audioSec !== null && lrcSec !== null) {
      if (!approved && lrcSec > audioSec + LRC_HARD_MARGIN_S) {
        status = "err";
        tooltip = t("durLyricsTooLong", { lrc: fmtMMSS(lrcSec), audio: fmtMMSS(audioSec) });
      } else if (!approved && lrcSec / audioSec < LRC_MIN_COVERAGE) {
        status = "warn";
        tooltip = t("durLyricsTooShort", { lrc: fmtMMSS(lrcSec), audio: fmtMMSS(audioSec) });
      } else {
        status = "ok";
        tooltip = t("durLyricsOk", { lrc: fmtMMSS(lrcSec), audio: fmtMMSS(audioSec) });
      }
    }
    return {
      audioText: t("durAudio", { time: audioSec !== null ? fmtMMSS(audioSec) : "—" }),
      lrcText: t("durLyrics", { time: lrcSec !== null ? fmtMMSS(lrcSec) : "—" }),
      status,
      tooltip,
    };
  }, [trackDuration, syncedLyrics, t]);

  // Fim da geração: traz o resumo (e os botões logo abaixo) para a tela.
  useEffect(() => {
    if (result) {
      document.querySelector(".ws-right > .result-box")?.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  }, [result]);

  // ------------------------------------------------------------- splash
  useEffect(() => {
    const fadeTimer = setTimeout(() => setSplashState("fade"), 1300);
    const goneTimer = setTimeout(() => setSplashState("gone"), 1850);
    return () => {
      clearTimeout(fadeTimer);
      clearTimeout(goneTimer);
    };
  }, []);

  useEffect(() => {
    getVersion().then(setAppVersion).catch(() => setAppVersion(""));
    // Instalado pela Microsoft Store (pasta WindowsApps): quem atualiza é a loja;
    // o instalador do GitHub criaria um segundo USKMaker ao lado.
    resourceDir()
      .then((dir) => (/[\\/]WindowsApps[\\/]/i.test(dir) ? null : checkOtaUpdate()))
      .then((u) => {
        if (u?.available) setAvailableUpdate(u);
      })
      .catch(() => {
        /* sem rede ou sem latest.json ainda - silencioso */
      });
  }, []);

  // ------------------------------------------------ persistência leve
  useEffect(() => {
    const settings: PersistedSettings = { sourceMode, language, outDir, withVideo, bgVideo, cleanWork, cleanExtras, withStems, duet, backtrack, keepHarmonies, yargExport, mp4Export, midiExport, whisperModel, ytCookiesBrowser, romanize, strictLrc, verifyAlignmentOn: verifyAlignmentPref ?? undefined, audioFormat, maxVideoResolution };
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
  }, [sourceMode, language, outDir, withVideo, bgVideo, cleanWork, cleanExtras, withStems, duet, backtrack, keepHarmonies, yargExport, mp4Export, midiExport, whisperModel, ytCookiesBrowser, romanize, strictLrc, verifyAlignmentPref, audioFormat, maxVideoResolution]);

  useEffect(() => {
    try {
      localStorage.setItem(QUEUE_KEY, JSON.stringify(queue));
    } catch {
      /* quota/storage indisponível - silencioso */
    }
  }, [queue]);

  // ------------------------------------------------ SÓ EM DEV: preview de estado
  // Abre a UI num estado simulado sem precisar do backend Tauri, para inspecionar
  // as telas de "gerando"/"resultado" no browser (http://localhost:1423/?uiState=…).
  // import.meta.env.DEV garante que este bloco NUNCA entra no build de produção.
  useEffect(() => {
    if (!import.meta.env.DEV) return;
    const s = new URLSearchParams(window.location.search).get("uiState");
    if (!s) return;
    if (s === "running") {
      setIsRunning(true);
      setCurrentStep(4);
      startedAtRef.current = Date.now() - 222_000; // cronômetro em ~3:42
      setLogs(Array.from({ length: 40 }, (_, i) => `[demo] linha de log ${i + 1} — alinhando…`));
    } else if (s === "result") {
      setLogs(Array.from({ length: 12 }, (_, i) => `[demo] linha de log ${i + 1}`));
      setResult({
        txtPath: "D:\\Karaoke\\Songs\\Banda Exemplo - Minha Música\\Banda Exemplo - Minha Música.txt",
        audioPath: "D:\\Karaoke\\Songs\\Banda Exemplo - Minha Música\\Banda Exemplo - Minha Música.ogg",
        outDir: "D:\\Karaoke\\Songs\\Banda Exemplo - Minha Música",
        coverPath: null,
        year: 2003,
        genre: "Rock",
        notesTotal: 408,
        notesEstimated: 5,
        notesWhisperAnchored: 380,
        // texto inventado (nunca letra real)
        suspectLines: Array.from({ length: 10 }, (_, i) => ({
          startS: 12.4 + i * 17.3,
          text: `linha de teste número ${i + 1}`,
        })),
        linesTotal: 46,
        langWarning: { chosen: "pt", detected: "en", pct: 81 },
      });
    } else if (s === "assets") {
      setAnalysis({
        found: true, source: "txt", title: "Beat Acelerado", artist: "Metrô",
        hasCover: true, hasBg: false, hasVideo: false,
        txtPath: "D:\\x\\Metrô - Beat Acelerado.txt", dir: "D:\\x",
      });
    }
  }, []);

  useWindowState();

  // ------------------------------------------- yt-dlp sempre em dia
  // O yt-dlp envelhece rápido: o YouTube muda e o download quebra até sair
  // versão nova, e a instalada não se atualiza sozinha depois do setup (um
  // usuário levou 403 com uma instalação de dois meses). Roda UMA vez por
  // abertura, em segundo plano, sem segurar nada da interface: se der errado,
  // o app funciona exatamente como antes. O script preserva o canal instalado
  // (estável ou teste) - atualizar quem está no teste "para o último estável"
  // seria um downgrade que devolve o erro já resolvido.
  useEffect(() => {
    invoke<{ changed?: boolean; before?: string; after?: string }>("update_ytdlp", { lang })
      .then((r) => {
        if (r?.changed) console.info(`[yt-dlp] ${r.before} -> ${r.after}`);
      })
      .catch(() => {});
    // Sem dependências: uma vez por abertura, e não a cada troca de idioma.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // --------------------------------------------- checagem de ambiente
  // Refaz ao trocar de idioma para a mensagem de erro (se houver) vir traduzida.
  useEffect(() => {
    invoke<EnvCheck>("check_environment", { lang })
      .then((e) => {
        setEnv(e);
        // Só vale checar CUDA se há GPU no hardware E o sidecar importa (senão
        // o torch nem carrega). Deferido: não segura o status principal.
        if (e.gpuName && e.sidecarOk) {
          invoke<boolean>("torch_cuda_available", { lang })
            .then(setCudaOk)
            .catch(() => setCudaOk(null));
        } else {
          setCudaOk(null);
        }
      })
      .catch(() => setEnv(null));
  }, [lang]);

  // ------------------------------------------------------ log + passos
  useEffect(() => {
    const unlistenPromise = listen<string>("pipeline-log", (event) => {
      const line = event.payload;
      setLogs((prev) => [...prev, line]);
      // A régua de etapa do sidecar sai no idioma da interface ("Etapa 3/6"
      // ou "Step 3/6" - ver python-sidecar/pipeline/i18n.py). Aceita as duas:
      // o idioma pode ter sido trocado com um job já em andamento.
      const match = line.match(/(?:Etapa|Step)\s+(\d+)\/(\d+)/);
      if (match) {
        setCurrentStep(parseInt(match[1], 10));
      }
    });
    return () => {
      unlistenPromise.then((unlisten) => unlisten());
    };
  }, []);

  // progresso do setup in-app (evento separado do log da pipeline)
  useEffect(() => {
    const unlistenPromise = listen<string>("setup-log", (event) => {
      setSetupLog((prev) => [...prev, event.payload]);
    });
    return () => {
      unlistenPromise.then((unlisten) => unlisten());
    };
  }, []);

  // "Update AI tools": look first, install only what the user has seen.
  const [toolUpdates, setToolUpdates] = useState<UpdateState | null>(null);
  const planUpdates = () =>
    invoke<{ changes?: ToolChange[]; unsupported?: boolean }>("check_ai_updates", { lang }).catch(() => null);

  async function checkTools() {
    setSetupDone(false);
    setSetupError(null);
    setToolUpdates({ step: "checking" });
    const plan = await planUpdates();
    if (plan?.unsupported) setToolUpdates({ step: "unsupported" });
    else if (!plan?.changes) setToolUpdates({ step: "error" });
    else setToolUpdates(plan.changes.length ? { step: "found", changes: plan.changes } : { step: "current" });
  }

  async function installTools() {
    const planned = toolUpdates?.step === "found" ? toolUpdates.changes : null;
    setToolUpdates(null);
    if (!(await handleSetup("update"))) return; // the error is on the screen
    const left = planned && (await planUpdates())?.changes;
    if (!planned || !left) {
      setToolUpdates({ step: "done", updated: null, missed: [] });
      return;
    }
    const pending = new Set(left.map((c) => c.name));
    setToolUpdates({
      step: "done",
      updated: planned.filter((c) => !pending.has(c.name)),
      missed: planned.filter((c) => pending.has(c.name)),
    });
  }

  async function handleSetup(mode: "setup" | "update" = "setup"): Promise<boolean> {
    setSetupMode(mode);
    setSettingUp(true);
    setSetupLog([]);
    setSetupError(null);
    setSetupDone(false);
    try {
      await invoke("setup_environment", { lang });
      const e = await invoke<EnvCheck>("check_environment", { lang });
      setEnv(e);
      if (e.sidecarOk) setSetupDone(true);
      return e.sidecarOk;
    } catch (err) {
      setSetupError(typeof err === "string" ? err : t("unknownError"));
      return false;
    } finally {
      setSettingUp(false);
    }
  }

  useEffect(() => {
    logEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [logs]);

  useEffect(() => {
    if (!isRunning) return;
    const id = setInterval(() => {
      setElapsed(Math.floor((Date.now() - startedAtRef.current) / 1000));
    }, 1000);
    return () => clearInterval(id);
  }, [isRunning]);

  async function pickFile() {
    const selected = await openDialog({
      multiple: false,
      filters: [{ name: t("fileFilterName"), extensions: ["mp3", "wav", "ogg", "flac", "m4a", "mp4", "mkv", "webm", "mov"] }],
    });
    if (typeof selected === "string") {
      leaveLastRun();
      setFilePath(selected);
      autofillFromTags(selected);
    }
  }

  // Pré-preenche título/artista a partir das tags do arquivo escolhido. Só
  // toca em campos VAZIOS - nunca sobrescreve o que o usuário já digitou. É
  // conveniência: qualquer falha (ambiente não configurado, sem tags) é
  // ignorada em silêncio.
  async function autofillFromTags(path: string) {
    try {
      const tags = await invoke<AudioTags>("read_audio_tags", { path, lang });
      // Duração é MEDIDA do arquivo, não preferência do usuário: sempre
      // substitui (inclusive a de um vídeo do YouTube consultado antes).
      setTrackDuration(tags?.duration && tags.duration > 0 ? tags.duration : null);
      setTrackAlbum(tags?.album?.trim() ?? "");
      const applied: string[] = [];
      if (!title.trim() && tags?.title?.trim()) {
        setTitle(tags.title.trim());
        applied.push(t("titleLabel"));
      }
      if (!artist.trim() && tags?.artist?.trim()) {
        setArtist(tags.artist.trim());
        applied.push(t("artistLabel"));
      }
      if (applied.length) {
        setTagsMsg(t("tagsAutofilled", { fields: applied.join(", ") }));
        setTimeout(() => setTagsMsg(null), 5000);
      }
    } catch {
      /* leitura de tags é conveniência - ignora silenciosamente */
    }
  }

  async function pickOutDir() {
    const selected = await openDialog({ directory: true, multiple: false });
    if (typeof selected === "string") {
      setOutDir(selected);
    }
  }

  async function chooseGame() {
    const exe = await pickGame(t);
    if (!exe) return;
    saveGame(exe);
    setGame(exe);
  }

  // Lê artista/título/duração do vídeo sem baixar nada. A duração é o ponto:
  // sem ela, escolher entre as dezenas de registros do LRCLIB é sorteio.
  async function fetchVideoInfo() {
    const url = youtubeUrl.trim();
    if (!url) return;
    leaveLastRun();
    setFetchingInfo(true);
    setLyricsSearchMsg(null);
    setLyricsCandidates([]);
    try {
      const info = await invoke<{
        title?: string | null; artist?: string | null; duration?: number | null;
        error?: string; detail?: string;
      }>("fetch_video_info", { url, lang, ytCookiesBrowser: ytCookiesBrowser || null });
      // Preenche, mas NÃO é a palavra final: o usuário confere e corrige antes
      // de buscar a letra. Título de vídeo é território de "Official Video
      // [HD Remaster]", e um artista errado envenena a consulta ao LRCLIB
      // antes de qualquer ordenação por duração poder ajudar.
      if (info?.artist) setArtist(info.artist);
      if (info?.title) setTitle(info.title);
      if (info?.duration && info.duration > 0) {
        setTrackDuration(info.duration);
        const mins = Math.floor(info.duration / 60);
        const secs = Math.round(info.duration % 60);
        setLyricsSearchMsg({
          kind: "ok",
          text: t("fetchInfoDone", { dur: `${mins}:${String(secs).padStart(2, "0")}` }),
        });
      } else if (info?.error) {
        // O motivo real (antes engolido): o bloqueio "confirm you're not a
        // bot" do YouTube se resolve ligando os cookies do navegador.
        const key =
          info.error === "bot" || info.error === "age"
            ? (ytCookiesBrowser ? "fetchInfoBlockedWithCookies" : "fetchInfoBlocked")
            : info.error === "cookies" ? "fetchInfoCookies" : "fetchInfoFailed";
        setLyricsSearchMsg({ kind: "warn", text: t(key, { browser: ytCookiesBrowser }) });
      } else {
        setLyricsSearchMsg({ kind: "warn", text: t("fetchInfoFailed") });
      }
    } catch {
      // Conveniência, nunca um bloqueio: dá pra digitar tudo à mão.
      setLyricsSearchMsg({ kind: "warn", text: t("fetchInfoFailed") });
    } finally {
      setFetchingInfo(false);
    }
  }

  async function searchLyrics() {
    if (!artist.trim() || !title.trim()) {
      setLyricsSearchMsg({ kind: "err", text: t("lyricsNeedArtistTitle") });
      return;
    }
    if (lyricsText.trim()) {
      const ok = await ask(t("lyricsOverwriteConfirm"), { title: "USKMaker" });
      if (!ok) return;
    }
    setLyricsSearching(true);
    setLyricsSearchMsg(null);
    setLyricsCandidates([]);
    try {
      // ANTES do LRCLIB: uma letra APROVADA por ouvido (tela de revisão ->
      // "Tempos da letra") já foi conferida NESTA gravação, então vale mais
      // que qualquer palpite da base colaborativa. Existindo, nem consulta a
      // internet - e o sidecar reconhece a marca de aprovação e desliga as
      // checagens de desconfiança (ver align.lrc_is_approved).
      try {
        const approved = await invoke<string | null>("load_approved_lyrics", {
          artist: artist.trim(),
          title: title.trim(),
          lang,
        });
        const approvedText = approved?.trim() ?? "";
        const approvedPlain = approvedText ? lrcToPlain(approvedText) : "";
        if (approvedPlain) {
          setLyricsText(approvedPlain);
          setSyncedLyrics(approvedText);
          setLyricsSearchMsg({ kind: "ok", text: t("lyricsApprovedUsed") });
          return;
        }
      } catch {
        // Biblioteca indisponível é perder um atalho, não a busca: segue
        // normalmente para o LRCLIB.
      }

      const pick = await findLyrics(artist, title, trackAlbum, trackDuration, lang);
      const { primary, synced, plain, durationPickNote, searchFailedStatus, known } = pick;
      let timingFits = pick.timingFits;
      setLyricsCandidates(pick.candidates);

      if (!plain && !synced) {
        if (!primary && searchFailedStatus !== null) {
          setLyricsSearchMsg({ kind: "err", text: t("lyricsSearchError", { msg: `HTTP ${searchFailedStatus}` }) });
          return;
        }
        // inclui o caso instrumental=true (faixa sem letra)
        setLyricsSearchMsg({ kind: "warn", text: t(pick.candidates.length ? "lyricsOnlyOthers" : "lyricsNotFound") });
        return;
      }
      setLyricsText(plain);
      insertedLyricsRef.current = plain;
      setSyncedLyrics(synced);
      if (synced && !lrcFitsAudio(synced, known)) timingFits = false;
      setLyricsSearchMsg(
        synced
          ? !timingFits
            ? { kind: "warn", text: t("lyricsTimingSuspect") }
            : {
                kind: "ok",
                text: durationPickNote
                  ? t("lyricsPickedByDuration", { diff: durationPickNote })
                  : known
                    ? t("lyricsPickedByTiming")
                    : t("lyricsFoundSynced"),
              }
          : { kind: "warn", text: t("lyricsFoundPlain") }
      );
    } catch (err) {
      setLyricsSearchMsg({ kind: "err", text: t("lyricsSearchError", { msg: String(err) }) });
    } finally {
      setLyricsSearching(false);
    }
  }

  // Another version from the list. Only asks when the user's own text would be lost.
  async function applyLyricsCandidate(c: LyricsCandidate<LrclibTrack>) {
    if (lyricsText.trim() && lyricsText !== insertedLyricsRef.current) {
      const ok = await ask(t("lyricsOverwriteConfirm"), { title: "USKMaker" });
      if (!ok) return;
    }
    const plain = candidatePlain(c);
    const synced = candidateTiming(c, trackDuration && trackDuration > 0 ? trackDuration : null);
    setLyricsText(plain);
    insertedLyricsRef.current = plain;
    setSyncedLyrics(synced);
    setLyricsSearchMsg(synced
      ? { kind: "ok", text: t("lyricsFoundSynced") }
      : { kind: "warn", text: t("lyricsFoundPlain") });
  }

  function openLyricsSite(domain: string) {
    invoke("open_lyrics_search", { query: `${artist.trim()} ${cleanTitle(title)}`.trim(), site: domain, lang })
      .catch((err) => setLyricsSearchMsg({ kind: "err", text: String(err) }));
  }

  // Legenda do vídeo como letra: mesmo destino da busca do LRCLIB e, como
  // ela, NÃO aprovada (o pipeline segue desconfiando dos tempos).
  async function applyYoutubeSubs() {
    const url = youtubeUrl.trim();
    if (!url) return;
    if (lyricsText.trim()) {
      const ok = await ask(t("lyricsOverwriteConfirm"), { title: "USKMaker" });
      if (!ok) return;
    }
    setLyricsSearching(true);
    setLyricsSearchMsg(null);
    setLyricsCandidates([]);
    try {
      const res = await invoke<{ lrc?: string; kind?: string; lang?: string; error?: string }>(
        "fetch_youtube_subs",
        { url, language, lang, ytCookiesBrowser: ytCookiesBrowser || null },
      );
      const plain = res?.lrc ? lrcToPlain(res.lrc) : "";
      if (!plain) {
        setLyricsSearchMsg({ kind: "warn", text: t(res?.error ? "fetchInfoFailed" : "ytSubsNone") });
        return;
      }
      setLyricsText(plain);
      setSyncedLyrics(res.lrc!);
      setLyricsSearchMsg({
        kind: res.kind === "manual" ? "ok" : "warn",
        text: t(res.kind === "manual" ? "ytSubsManual" : "ytSubsAuto", { lang: res.lang ?? "" }),
      });
    } catch (err) {
      setLyricsSearchMsg({ kind: "err", text: t("lyricsSearchError", { msg: String(err) }) });
    } finally {
      setLyricsSearching(false);
    }
  }

  // Words, title and author from a MusicXML score. The fields the user already
  // filled in stay; a score has no times, so an old synced text is dropped.
  async function applyScoreLyrics() {
    const file = await openDialog({
      multiple: false,
      filters: [{ name: t("scoreFiles"), extensions: ["musicxml", "xml", "mxl", "mscz"] }],
    });
    if (typeof file !== "string") return;
    setLyricsSearching(true);
    setLyricsSearchMsg(null);
    setLyricsCandidates([]);
    try {
      const r = await invoke<{ title: string; author: string; lyrics: string; error?: string }>("score_lyrics", { file, lang });
      if (r.error) {
        setLyricsSearchMsg({ kind: "err", text: r.error });
        return;
      }
      if (lyricsText.trim() && !(await ask(t("lyricsOverwriteConfirm"), { title: "USKMaker" }))) return;
      setLyricsText(r.lyrics);
      setSyncedLyrics(null);
      if (!title.trim() && r.title) setTitle(r.title);
      if (!artist.trim() && r.author) setArtist(r.author);
      setLyricsSearchMsg({ kind: "ok", text: t("scoreDone") });
    } catch (err) {
      setLyricsSearchMsg({ kind: "err", text: String(err) });
    } finally {
      setLyricsSearching(false);
    }
  }

  // Aplica um .lrc colado à mão - mesmo destino (syncedLyrics/lyricsText) da
  // busca automática bem-sucedida, então o pipeline trata os dois caminhos
  // de forma idêntica (inclusive o guard de duração divergente).
  async function applyManualLrc() {
    const trimmed = manualLrcText.trim();
    if (!trimmed) return;
    const plain = lrcToPlain(trimmed);
    if (!plain) {
      setLyricsSearchMsg({ kind: "err", text: t("manualLrcEmpty") });
      return;
    }
    if (lyricsText.trim()) {
      const ok = await ask(t("lyricsOverwriteConfirm"), { title: "USKMaker" });
      if (!ok) return;
    }
    const approvedLrc = isApprovedLrc(trimmed) ? trimmed : `[uskmapproved:1]\n${trimmed}`;
    setLyricsText(plain);
    setSyncedLyrics(approvedLrc);
    setManualLrcOpen(false);
    setManualLrcText("");
    setLyricsSearchMsg({ kind: "ok", text: t("manualLrcApplied") });
  }

  // Devolve a mensagem e o id do campo que falhou.
  function validate(allowEmptyLyrics = false): { msg: string; field: string } | null {
    const fail = (key: Parameters<typeof t>[0], field: string) => ({ msg: t(key), field });
    if (sourceMode === "youtube" && !youtubeUrl.trim()) return fail("valNeedYoutube", "f-youtube");
    if (sourceMode === "youtube" && isYoutubeListPage(youtubeUrl)) return fail("valYoutubeList", "f-youtube");
    if (sourceMode === "file" && !filePath.trim()) return fail("valNeedFile", "f-file");
    if (!lyricsText.trim() && !allowEmptyLyrics) return fail("valNeedLyrics", "f-lyrics");
    if (!title.trim()) return fail("valNeedTitle", "f-title");
    if (!artist.trim()) return fail("valNeedArtist", "f-artist");
    if (!outDir.trim()) return fail("valNeedOutDir", "f-outdir");
    return null;
  }

  function focusField(id: string) {
    const el = document.getElementById(id);
    el?.focus({ preventScroll: true });
    el?.scrollIntoView({ block: "center" });
  }

  // Avisos da letra não impedem gerar, mas pedem confirmação.
  async function confirmLyricsWarnings(): Promise<boolean> {
    if (lyricsInfo.warnings.length === 0) return true;
    return await ask(
      t("lyricsWarningsConfirm", { warnings: lyricsInfo.warnings.map((w) => `• ${w}`).join("\n") }),
      { title: "USKMaker", kind: "warning" },
    );
  }

  // Snapshot dos campos do formulário no objeto que run_pipeline espera.
  function buildInput(languageOverride?: string, transcribeOverride?: boolean): Record<string, unknown> {
    return {
      youtubeUrl: sourceMode === "youtube" ? youtubeUrl.trim() : null,
      filePath: sourceMode === "file" ? filePath.trim() : null,
      lyricsText,
      transcribe: transcribeOverride ?? (!lyricsText.trim()),
      syncedLyrics,
      title: title.trim(),
      artist: artist.trim(),
      language: languageOverride ?? language,
      bpm: bpm.trim() ? parseFloat(bpm) : null,
      outDir: outDir.trim(),
      withVideo: sourceMode === "youtube" ? withVideo : false,
      bgVideo: sourceMode === "file" ? bgVideo : false,
      bgVideoUrl: sourceMode === "file" && bgVideo ? bgVideoUrl.trim() || null : null,
      cleanWork,
      withStems,
      duet,
      backtrack,
      keepHarmonies: backtrack ? keepHarmonies : false,
      transpose: parseInt(transpose, 10) || 0,
      yargExport,
      mp4Export,
      midiExport,
      whisperModel,
      ytCookiesBrowser,
      romanize,
      strictLrc,
      verifyAlignment,
      audioFormat,
      maxVideoResolution: sourceMode === "youtube" && withVideo ? maxVideoResolution : 0,
      skipSeparation,
    };
  }

  // Read after a generation, when the values captured by the handler are old.
  const formEmptyRef = useRef(true);
  formEmptyRef.current = ![youtubeUrl, filePath, lyricsText, title, artist].some((v) => v.trim());

  // Limpa só os campos da MÚSICA (mantém pasta de saída, idioma e checkboxes),
  // para digitar a próxima sem reabrir o app - usado ao enfileirar.
  function clearSongFields() {
    setYoutubeUrl("");
    setFilePath("");
    setTrackDuration(null);
    setTrackAlbum("");
    setLyricsText("");
    setSyncedLyrics(null);
    setLyricsSearchMsg(null);
    setLyricsCandidates([]);
    setTitle("");
    setArtist("");
    setBpm("");
    setTranspose("0");
    setBgVideoUrl("");
    setSkipSeparation(false);
  }

  function makeQueueItem(languageOverride?: string, transcribeOverride?: boolean): QueueItem {
    return {
      id: nextIdRef.current++,
      artist: artist.trim(),
      title: title.trim(),
      input: buildInput(languageOverride, transcribeOverride),
      status: "pending",
    };
  }

  // A letra parece de outro idioma que o escolhido? Pergunta uma vez antes de
  // a música entrar na fila/geração: o idioma decide o modelo de alinhamento
  // (sueco tem modelo próprio), a divisão silábica e o Whisper. Devolve o
  // idioma a usar - o setLanguage só vale no próximo render, por isso o valor
  // vai direto para o job.
  async function resolveLanguage(): Promise<string> {
    if (!suggestedLanguage) return language;
    const detected = languageName(suggestedLanguage);
    const selected = languageName(language);
    const switchIt = await ask(t("langMismatchConfirm", { detected, selected }), {
      title: "USKMaker",
      okLabel: t("langSwitchTo", { lang: detected }),
      cancelLabel: t("langKeep", { lang: selected }),
    });
    if (!switchIt) return language;
    setLanguage(suggestedLanguage);
    return suggestedLanguage;
  }

  async function addToQueue() {
    let allowEmptyLyrics = false;
    if (!lyricsText.trim()) {
      const ok = await ask(t("lyricsEmptyTranscribeConfirm"), { title: "USKMaker", kind: "warning" });
      if (!ok) {
        setError(t("valNeedLyrics"));
        focusField("f-lyrics");
        return;
      }
      allowEmptyLyrics = true;
    }
    const invalid = validate(allowEmptyLyrics);
    if (invalid) {
      setError(invalid.msg);
      focusField(invalid.field);
      return;
    }
    if (!(await confirmLyricsWarnings())) return;
    setError(null);
    const lang = await resolveLanguage();
    setQueue((q) => [...q, makeQueueItem(lang, allowEmptyLyrics)]);
    clearSongFields();
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function patchItem(id: number, patch: Partial<QueueItem>) {
    setQueue((q) => q.map((it) => (it.id === id ? { ...it, ...patch } : it)));
  }

  function removeFromQueue(id: number) {
    setQueue((q) => q.filter((it) => it.id !== id));
  }

  function retryQueueItem(id: number) {
    patchItem(id, { status: "pending", error: undefined });
  }

  function retryFailedInQueue() {
    setQueue((q) =>
      q.map((it) =>
        it.status === "error" || it.status === "cancelled" || it.status === "skipped"
          ? { ...it, status: "pending", error: undefined }
          : it
      )
    );
  }

  function clearDoneFromQueue() {
    setQueue((q) => q.filter((it) => it.status !== "done"));
  }

  async function clearAllQueue() {
    if (isRunning || queue.length === 0) return;
    const ok = await ask(t("queueClearAllConfirm"), { title: "USKMaker", kind: "warning" });
    if (ok) setQueue([]);
  }

  function fillForm(rawInput: Record<string, unknown>, songArtist: string, songTitle: string) {
    const i = rawInput as {
      youtubeUrl?: string | null; filePath?: string | null; lyricsText?: string;
      syncedLyrics?: string | null; language?: string; bpm?: number | null;
      transpose?: number; bgVideoUrl?: string | null; skipSeparation?: boolean;
    };
    setSourceMode(i.youtubeUrl ? "youtube" : "file");
    setYoutubeUrl(i.youtubeUrl ?? "");
    setFilePath(i.filePath ?? "");
    setLyricsText(i.lyricsText ?? "");
    setSyncedLyrics(i.syncedLyrics ?? null);
    setTitle(songTitle);
    setArtist(songArtist);
    if (i.language) setLanguage(i.language);
    setBpm(i.bpm != null ? String(i.bpm) : "");
    setTranspose(String(i.transpose ?? 0));
    setBgVideoUrl(i.bgVideoUrl ?? "");
    setSkipSeparation(i.skipSeparation ?? false);
  }

  function loadInputIntoForm(rawInput: Record<string, unknown>, songArtist: string, songTitle: string) {
    const file = rawInput.filePath as string | null | undefined;
    if (file) {
      autofillFromTags(file);
    } else {
      setTrackDuration(null);
      setTrackAlbum("");
    }
    fillForm(rawInput, songArtist, songTitle);
    clearLastRun();
    setLyricsSearchMsg({ kind: "ok", text: t("regenFormReady") });
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  // The song typed in the form comes back to it when its generation fails or is
  // cancelled, unless another one was started there meanwhile (it then stays in
  // the queue). The error stays on screen, and so do the options.
  function restoreForm(item: QueueItem, duration: number | null, album: string) {
    if (!formEmptyRef.current) return;
    fillForm(item.input, item.artist, item.title);
    setTrackDuration(duration);
    setTrackAlbum(album);
    setLyricsSearchMsg({ kind: "ok", text: t("formBackAfterError") });
    removeFromQueue(item.id);
  }

  function editQueueItem(it: QueueItem) {
    if (isRunning) return;
    loadInputIntoForm(it.input, it.artist, it.title);
    removeFromQueue(it.id);
  }

  async function saveQueueToFile() {
    if (queue.length === 0) return;
    try {
      const target = await saveDialog({
        defaultPath: "uskmaker-queue.json",
        filters: [{ name: "JSON", extensions: ["json"] }],
      });
      if (!target) return;
      await invoke("save_queue_file", {
        path: target,
        contents: JSON.stringify(queue, null, 2),
      });
    } catch (err) {
      setError(String(err));
    }
  }

  async function loadQueueFromFile() {
    if (isRunning) return;
    try {
      const picked = await openDialog({
        multiple: false,
        filters: [{ name: "JSON", extensions: ["json"] }],
      });
      if (!picked || typeof picked !== "string") return;
      const rawText = await invoke<string>("load_queue_file", { path: picked });
      const parsed = parseQueueItems(JSON.parse(rawText));
      if (parsed.length === 0) {
        setError(t("queueLoadError"));
        return;
      }
      setError(null);
      setQueue((q) => [
        ...q,
        ...parsed.map((it) => ({ ...it, id: nextIdRef.current++ })),
      ]);
    } catch {
      setError(t("queueLoadError"));
    }
  }

  // Processa em série todos os itens `pending` da lista fornecida. Cancelar
  // interrompe a fila; um erro em uma música NÃO derruba as demais.
  // Notificação nativa de término. Só dispara com a janela FORA de foco — se o
  // usuário está olhando a tela, é ruído. Best-effort: qualquer falha (permissão
  // negada, etc.) é ignorada. Nunca notifica cancelamento (o usuário fez).
  async function notifyDone(body: string) {
    try {
      if (!appWindow || (await appWindow.isFocused())) return;
      let ok = await isPermissionGranted();
      if (!ok) ok = (await requestPermission()) === "granted";
      if (ok) sendNotification({ title: "USKMaker", body });
    } catch {
      /* notificação é secundária - nunca deve quebrar a geração */
    }
  }

  // Returns the songs that failed or were cancelled.
  async function processQueue(list: QueueItem[]): Promise<Set<number>> {
    const notGenerated = new Set<number>();
    setIsRunning(true);
    setCancelling(false);
    // Músicas concluídas com sucesso nesta rodada (id + pasta) — usadas na
    // limpeza opcional dos auxiliares ao fim da fila (cleanExtras).
    const doneItems: { id: number; dir: string }[] = [];
    let failCount = 0;
    let cancelledInRun = false;
    let lastLabel = "";
    setResultCleaned(false);
    for (const item of list) {
      if (item.status !== "pending") continue;
      lastLabel = `${item.artist} - ${item.title}`;
      patchItem(item.id, { status: "running" });
      setResult(null);
      setError(null);
      setLogs([]);
      setCurrentStep(0);
      setElapsed(0);
      setCancelled(false);
      setCancelling(false);
      setSkipping(false);
      skipRequestedRef.current = false;
      startedAtRef.current = Date.now();
      appWindow?.setTitle(t("windowGenerating", { song: `${item.artist} - ${item.title}` }));

      try {
        const res = await invoke<PipelineResult>("run_pipeline", { input: item.input, lang });
        patchItem(item.id, { status: "done", result: res });
        setResult(res);
        setLastGen({ input: item.input, artist: item.artist, title: item.title });
        setCurrentStep(STEP_KEYS.length + 1);
        doneItems.push({ id: item.id, dir: res.outDir });
      } catch (err) {
        if (err === CANCELLED_MSG && skipRequestedRef.current) {
          patchItem(item.id, { status: "skipped" });
          continue; // pulou só esta - segue para a próxima
        }
        if (err === CANCELLED_MSG) {
          patchItem(item.id, { status: "cancelled" });
          notGenerated.add(item.id);
          setCancelled(true);
          setCurrentStep(0);
          cancelledInRun = true;
          break; // cancelamento interrompe a fila inteira
        }
        const msg = typeof err === "string" ? err : t("unknownError");
        patchItem(item.id, { status: "error", error: msg });
        notGenerated.add(item.id);
        setError(msg);
        failCount++;
        // segue para o próximo item (uma música ruim não trava o lote)
      }
    }
    // Limpeza opcional dos auxiliares: só ao FIM da fila e só nas músicas que
    // concluíram. Best-effort — uma falha aqui não afeta os pacotes gerados.
    // Marca cada item (e o resultado em foco) como "cleaned" para explicar que
    // a revisão vai reimportar o chart .txt.
    if (cleanExtras && doneItems.length > 0) {
      for (const { id, dir } of doneItems) {
        try {
          await invoke("clean_song_extras", { dir });
        } catch {
          /* limpeza é best-effort; ignora falhas por pasta */
        }
        patchItem(id, { cleaned: true });
      }
      setResultCleaned(true);
    }

    setIsRunning(false);
    setCancelling(false);
    setSkipping(false);
    appWindow?.setTitle("USKMaker");

    // Avisa que terminou (janela fora de foco). Cancelamento não avisa.
    if (!cancelledInRun) {
      const okCount = doneItems.length;
      const total = okCount + failCount;
      if (total === 1) {
        notifyDone(okCount ? t("notifDoneOne", { song: lastLabel })
                           : t("notifFailOne", { song: lastLabel }));
      } else if (total > 1) {
        notifyDone(t("notifDoneQueue", { ok: okCount, fail: failCount }));
      }
    }
    return notGenerated;
  }

  // Músicas desta leva que JÁ TÊM pacote pronto na pasta de saída: gerar de
  // novo sobrescreve o .txt, inclusive as correções feitas à mão na tela de
  // revisão - e isso acontecia sem aviso (achado na revisão do projeto,
  // 24/09/2026). Pergunta UMA vez pela leva inteira. O Rust ainda guarda uma
  // cópia .bak antes de sobrescrever (backup_finished_package), pra quem
  // confirmar sem ler.
  async function confirmOverwrite(items: QueueItem[]): Promise<boolean> {
    const existing: string[] = [];
    for (const it of items) {
      try {
        const yes = await invoke<boolean>("finished_package_exists", {
          outDir: String(it.input.outDir ?? ""),
          artist: it.artist,
          title: it.title,
        });
        if (yes) existing.push(`• ${it.artist} - ${it.title}`);
      } catch {
        /* checagem é só um aviso - o .bak do Rust continua protegendo */
      }
    }
    if (existing.length === 0) return true;
    return await ask(t("overwriteConfirm", { songs: existing.join("\n") }), {
      title: "USKMaker",
      kind: "warning",
    });
  }

  async function handleGenerate() {
    if (isRunning) return;
    let allowEmptyLyrics = false;
    const pending = queue.filter((it) => it.status === "pending");
    const hasFormContent = Boolean(
      (sourceMode === "youtube" ? youtubeUrl.trim() : filePath.trim()) ||
      title.trim() || artist.trim()
    );

    if (hasFormContent && !lyricsText.trim()) {
      const ok = await ask(t("lyricsEmptyTranscribeConfirm"), { title: "USKMaker", kind: "warning" });
      if (!ok) {
        if (pending.length === 0) {
          setError(t("valNeedLyrics"));
          focusField("f-lyrics");
          return;
        }
      } else {
        allowEmptyLyrics = true;
      }
    }

    const formErr = validate(allowEmptyLyrics);
    if (!formErr && !(await confirmLyricsWarnings())) return;

    // AVISO ANTES DE GERAR (2026-09-06): uma letra sincronizada cujos tempos
    // nao cabem no audio e o sintoma de gravacao errada, e o sidecar VAI
    // descarta-la (lrc_duration_mismatch) - o alinhamento entao corre so com
    // a IA e costuma sair bem pior. Antes disto o usuario so descobria depois
    // de tres minutos de processamento. A checagem e a mesma; a diferenca e
    // que agora ela roda enquanto ainda da para trocar a letra.
    // Letra aprovada não passa por aqui: os tempos foram conferidos de
    // ouvido nesta gravação, e o sidecar também não vai descartá-los.
    if (!formErr && syncedLyrics && !isApprovedLrc(syncedLyrics) &&
        trackDuration && trackDuration > 0 &&
        !lrcFitsAudio(syncedLyrics, trackDuration)) {
      const lastSung = lrcLastSungSecond(syncedLyrics);
      const ok = await ask(
        t("lyricsTimingConfirm", {
          lrc: lastSung === null ? "?" : fmtMMSS(lastSung),
          audio: fmtMMSS(trackDuration),
        }),
        { title: "USKMaker" }
      );
      if (!ok) return;
    }

    // Se o formulário está preenchido, a música atual entra como último item.
    let current: QueueItem | null = null;
    if (!formErr) {
      current = makeQueueItem(await resolveLanguage(), allowEmptyLyrics);
    } else if (pending.length === 0) {
      setError(formErr.msg);
      focusField(formErr.field);
      return;
    }
    // Pergunta ANTES de mexer na fila e no formulário: "não" deixa tudo como
    // estava, com os campos ainda preenchidos.
    if (!(await confirmOverwrite(current ? [...pending, current] : pending))) return;
    setError(null);

    const full = current ? [...queue, current] : queue;
    if (current) {
      setQueue(full);
      clearSongFields();
    }
    const notGenerated = await processQueue(full);
    if (current && notGenerated.has(current.id)) restoreForm(current, trackDuration, trackAlbum);
  }

  // "Gerar de novo": devolve a última música ao FORMULÁRIO (link/arquivo,
  // letra, título, artista, idioma...) e sobe a tela, em vez de reenfileirar
  // na hora. Antes reusava o input inteiro da geração anterior, OPÇÕES
  // incluídas, sem mostrar o formulário - quem queria trocar uma opção (ex.:
  // ligar os cookies do YouTube) mudava a caixa e o regerar a ignorava. As
  // opções são as que estão na tela agora; o usuário confere e aperta Gerar
  // (que também faz a confirmação de sobrescrever o pacote).
  // Útil quando a separação do vocal saiu ruim: cada tentativa varia, e a
  // próxima costuma sair melhor. (Para acertar TRECHOS, a Revisão é melhor -
  // ela não re-separa; ver o texto do botão de revisão.)
  function regenerate() {
    if (isRunning || !lastGen) return;
    loadInputIntoForm(lastGen.input, lastGen.artist, lastGen.title);
  }

  async function handleCancel() {
    skipRequestedRef.current = false; // Cancelar vence um Pular pendente
    setCancelling(true);
    try {
      await invoke("cancel_pipeline", { lang });
    } catch {
      setCancelling(false);
    }
  }

  // Pula só a música atual: mata o job (mesmo comando do Cancelar) e o
  // processQueue, vendo o ref, marca "pulada" e segue a fila. O próximo job
  // respawna o sidecar frio (recarrega modelos) - custo aceito.
  async function handleSkip() {
    skipRequestedRef.current = true;
    setSkipping(true);
    try {
      await invoke("cancel_pipeline", { lang });
    } catch {
      skipRequestedRef.current = false;
      setSkipping(false);
    }
  }

  // Tira da tela o que sobrou da última geração: resultado, passos, log, erro.
  function clearLastRun() {
    setResult(null);
    setError(null);
    setLogs([]);
    setCurrentStep(0);
    setElapsed(0);
    setCancelled(false);
  }

  // O usuário começou OUTRA música mexendo na fonte (link, arquivo, aba) com a
  // geração anterior ainda na tela. Sem isto o cartão de opções - que só
  // aparece sem resultado - continuava escondido, e o Gerar usava opções que
  // não se viam; só "Nova música" o trazia de volta.
  function leaveLastRun() {
    if (!isRunning && (result || error || cancelled || currentStep > 0 || logs.length > 0)) {
      clearLastRun();
    }
  }

  // Limpa os campos da música (preferências como pasta de saída e idioma ficam)
  // para emendar a próxima geração sem reabrir o app.
  function resetForm() {
    setYoutubeUrl("");
    setFilePath("");
    setTrackDuration(null);
    setTrackAlbum("");
    setLyricsText("");
    setSyncedLyrics(null);
    setLyricsSearchMsg(null);
    setLyricsCandidates([]);
    setTitle("");
    setArtist("");
    setBpm("");
    setTranspose("0");
    setBgVideoUrl("");
    clearLastRun();
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  async function handleClear() {
    // sem pacote gerado, a letra digitada ainda não foi usada — confirma antes de descartar
    if (!result && lyricsText.trim()) {
      const ok = await ask(t("clearConfirm"), { title: "USKMaker" });
      if (!ok) return;
    }
    resetForm();
  }

  async function openOutputFolder() {
    if (!result) return;
    await invoke("open_folder", { path: result.outDir, lang });
  }

  async function pickPackageToReview() {
    const selected = await openDialog({ directory: true, multiple: false });
    if (typeof selected !== "string") return;
    setAssetMsg(null);
    const a = await invoke<PackageAnalysis>("analyze_package", { dir: selected });
    if (!a.found) {
      try {
        const songs = await invoke<LibrarySongItem[]>("scan_library", { rootDir: selected });
        if (songs.length > 0) {
          setLibrarySongs(songs);
          return;
        }
      } catch {
        // ignora e cai no erro
      }
      setError(t("reviewNoPackage"));
      return;
    }
    setAnalysis({ ...a, dir: selected });
  }

  // Baixa os assets que faltam e re-analisa (para o painel refletir o que veio).
  // `videoUrl`: o vídeo escolhido na lista, quando a gravação não tem link conhecido.
  async function fetchMissing(videoUrl?: string) {
    if (!analysis) return;
    const want = videoUrl ? "video" : [
      !analysis.hasCover && "cover",
      !analysis.hasBg && "bg",
      !analysis.hasVideo && "video",
    ].filter(Boolean).join(",");
    if (!want) return;
    setVideoChoice(null);
    setFetchingAssets(true);
    setAssetMsg(t("assetDownloading"));
    try {
      const r = await invoke<{
        cover: string | null; bg: string | null; video: string | null; errors: string[];
        videos: FoundVideo[]; duration: number | null;
      }>(
        "fetch_package_assets",
        { dir: analysis.dir, title: analysis.title, artist: analysis.artist, want, videoUrl: videoUrl ?? null, lang,
          ytCookiesBrowser: ytCookiesBrowser || null },
      );
      const got = [r.cover && t("assetCover"), r.bg && t("assetBg"), r.video && t("assetVideo")].filter(Boolean);
      const a = await invoke<PackageAnalysis>("analyze_package", { dir: analysis.dir });
      setAnalysis({ ...a, dir: analysis.dir });
      if (r.videos.length > 0) setVideoChoice({ videos: r.videos, songLength: r.duration });
      setAssetMsg(
        [got.length > 0 && t("assetGot", { got: got.join(", ") }), ...r.errors].filter(Boolean).join(" · ")
          || (r.videos.length > 0 ? null : t("assetNone")),
      );
    } catch (e) {
      setAssetMsg(typeof e === "string" ? e : t("unknownError"));
    } finally {
      setFetchingAssets(false);
    }
  }

  const downloadMissingAssets = () => void fetchMissing();

  if (reviewDir) {
    return (
      <ReviewScreen
        outDir={reviewDir}
        initialTimeS={reviewAtS}
        onClose={() => { setReviewDir(null); setReviewAtS(undefined); }}
        onSendToForm={(d) => {
          // Volta ao formulário já preenchido: nome, e o link quando ele pôde
          // ser recuperado do log. A letra é LIMPA de propósito - o passo
          // seguinte é "Buscar letra", que traz a versão APROVADA se existir.
          leaveLastRun();
          setArtist(d.artist);
          setTitle(d.title);
          if (d.sourceUrl) {
            setSourceMode("youtube");
            setYoutubeUrl(d.sourceUrl);
          }
          setLyricsText("");
          setSyncedLyrics(null);
          setTrackDuration(null);
          setLyricsSearchMsg({
            kind: "ok",
            text: d.sourceUrl ? t("revToFormDone") : t("revToFormDoneNoUrl"),
          });
          setReviewDir(null);
          setReviewAtS(undefined);
        }}
      />
    );
  }

  // Painel de análise do pacote escolhido: sugere baixar capa/fundo/vídeo que
  // faltam e abre o editor de notas, inclusive para charts importados do .txt.
  if (analysis && videoChoice) {
    return (
      <VideoChoice
        {...videoChoice}
        onPick={(url) => void fetchMissing(url)}
        onClose={() => setVideoChoice(null)}
      />
    );
  }

  if (analysis) {
    return (
      <AssetPanel
        analysis={analysis}
        assetMsg={assetMsg}
        fetchingAssets={fetchingAssets}
        onDownloadMissing={downloadMissingAssets}
        onEditNotes={() => { setReviewDir(analysis.dir); setAnalysis(null); }}
        onCoverApplied={(c) => setAnalysis({ ...analysis, hasCover: !!c.cover, hasBg: !!c.bg })}
        onClose={() => { setAnalysis(null); setAssetMsg(null); }}
      />
    );
  }

  const envProblems: string[] = [];
  if (env) {
    if (!env.sidecarOk) envProblems.push(env.sidecarMsg);
    if (!env.ffmpegOk) envProblems.push(t("envNoFfmpeg"));
    else if (audioFormat === "ogg" && !env.vorbisOk) envProblems.push(t("envNoVorbis"));
  }

  const minutes = Math.floor(elapsed / 60);
  const seconds = String(elapsed % 60).padStart(2, "0");

  return (
    <div className="app-shell">
      {splashState !== "gone" && (
        <div className={`splash ${splashState === "fade" ? "fade" : ""}`}>
          <LogoMark size={72} />
          <h1 className="splash-title">USKMaker</h1>
          <p className="splash-tagline">UltraStar Karaoke Maker</p>
        </div>
      )}

      {showAbout && (
        <AboutDialog
          appVersion={appVersion}
          pixCopied={pixCopied}
          onCopyPix={copyPix}
          onClose={() => setShowAbout(false)}
        />
      )}

      {librarySongs && (
        <LibraryDialog
          songs={librarySongs}
          filter={libraryFilter}
          onFilterChange={setLibraryFilter}
          onOpen={(dir) => {
            setReviewDir(dir);
            setLibrarySongs(null);
          }}
          onClose={() => setLibrarySongs(null)}
        />
      )}

      <AppHeader
        env={env}
        envProblems={envProblems}
        cudaOk={cudaOk}
        availableUpdate={availableUpdate}
        otaInstalling={otaInstalling}
        otaProgress={otaProgress}
        isRunning={isRunning}
        settingUp={settingUp || toolUpdates?.step === "checking"}
        onInstallOta={installOtaUpdate}
        onUpdateEnv={() => void checkTools()}
        onReviewExisting={pickPackageToReview}
        onAbout={() => setShowAbout(true)}
      />
      <SetupStatus
        env={env}
        envProblems={envProblems}
        settingUp={settingUp}
        setupMode={setupMode}
        setupLog={setupLog}
        setupError={setupError}
        setupDone={setupDone}
        onSetup={() => void handleSetup("setup")}
      />
      {toolUpdates && <ToolUpdates state={toolUpdates} onInstall={() => void installTools()} onClose={() => setToolUpdates(null)} />}

      <div className="workspace">
      <section className={`ws-left${isRunning ? " dim" : ""}`}>
      <div className="source-toggle">
        <button
          className={sourceMode === "youtube" ? "active" : ""}
          onClick={() => { leaveLastRun(); setSourceMode("youtube"); }}
          disabled={isRunning}
        >
          {t("tabYoutube")}
        </button>
        <button
          className={sourceMode === "file" ? "active" : ""}
          onClick={() => { leaveLastRun(); setSourceMode("file"); }}
          disabled={isRunning}
        >
          {t("tabFile")}
        </button>
      </div>

      {sourceMode === "youtube" ? (
        <div className="field-group">
          <label htmlFor="f-youtube">{t("youtubeLabel")}</label>
          <input
            id="f-youtube"
            type="text"
            value={youtubeUrl}
            onChange={(e) => { leaveLastRun(); setYoutubeUrl(e.target.value); setTrackDuration(null); setTrackAlbum(""); }}
            placeholder="https://www.youtube.com/watch?v=..."
            disabled={isRunning}
          />
          <button
            className="secondary compact"
            title={t("fetchInfoHint")}
            onClick={fetchVideoInfo}
            disabled={isRunning || fetchingInfo || !youtubeUrl.trim()}
          >
            {fetchingInfo ? <><span className="spinner" /> {t("fetchInfoRunning")}</> : t("fetchInfoButton")}
          </button>
          <label className="checkbox-line" title={t("withVideoTip")}>
            <input
              type="checkbox"
              checked={withVideo}
              onChange={(e) => setWithVideo(e.target.checked)}
              disabled={isRunning}
            />
            {t("withVideoLabel")}
            <Tip text={t("withVideoTip")} />
          </label>
          {withVideo && (
            <label title={t("maxVideoResolutionHint")}>
              {t("maxVideoResolutionLabel")}
              <Tip text={t("maxVideoResolutionHint")} />
              <select
                value={String(maxVideoResolution)}
                onChange={(e) => setMaxVideoResolution(parseInt(e.target.value, 10))}
                disabled={isRunning}
              >
                {[480, 720, 1080, 1440, 2160, 0].map((r) => (
                  <option key={r} value={String(r)}>
                    {r === 0 ? t("maxVideoResolutionUncapped") : `${r}p`}
                  </option>
                ))}
              </select>
            </label>
          )}
        </div>
      ) : (
        <div className="field-group">
          <label htmlFor="f-file">{t("fileLabel")}</label>
          <div className="file-picker">
            <input id="f-file" type="text" value={filePath} readOnly placeholder={t("filePlaceholder")} />
            <button onClick={pickFile} disabled={isRunning}>
              {t("browse")}
            </button>
          </div>
          <label className="checkbox-line" title={t("bgVideoTip")}>
            <input
              type="checkbox"
              checked={bgVideo}
              onChange={(e) => setBgVideo(e.target.checked)}
              disabled={isRunning}
            />
            {t("bgVideoLabel")}
            <Tip text={t("bgVideoTip")} />
          </label>
          {bgVideo && (
            <input
              type="text"
              value={bgVideoUrl}
              onChange={(e) => setBgVideoUrl(e.target.value)}
              placeholder={t("bgVideoUrlPlaceholder")}
              disabled={isRunning}
            />
          )}
        </div>
      )}

      <div className="row">
        <div className="field-group">
          <label htmlFor="f-title">{t("titleLabel")}</label>
          <input id="f-title" type="text" value={title} onChange={(e) => setTitle(e.target.value)} disabled={isRunning} />
        </div>
        <div className="field-group">
          <label htmlFor="f-artist">{t("artistLabel")}</label>
          <input id="f-artist" type="text" value={artist} onChange={(e) => setArtist(e.target.value)} disabled={isRunning} />
        </div>
      </div>
      {tagsMsg && <p className="field-hint">🎵 {tagsMsg}</p>}

      <div className="field-group lyrics-group">
        <div className="lyrics-head">
          <label htmlFor="f-lyrics" title={t("lyricsTip")}>
            {t("lyricsLabel")}
            <Tip text={t("lyricsTip")} />
          </label>
          {lyricsInfo.lines > 0 && (
            <span className="lyrics-count">
              {t("lyricsCount", {
                lines: lyricsInfo.lines,
                lineWord: lyricsInfo.lines === 1 ? t("lineSingular") : t("linePlural"),
                words: lyricsInfo.words,
              })}
            </span>
          )}
          {durationBadges && (
            <span className="lyrics-dur-group">
              <span className="lyrics-dur" title={durationBadges.tooltip || undefined}>
                🎵 {durationBadges.audioText}
              </span>
              <span
                className={`lyrics-dur${durationBadges.status ? ` ${durationBadges.status}` : ""}`}
                title={durationBadges.tooltip || undefined}
              >
                {durationBadges.status === "err" || durationBadges.status === "warn" ? "⚠ " : "📝 "}
                {durationBadges.lrcText}
              </span>
            </span>
          )}
          <span className="lyrics-head-spacer" />
          {lyricsSearchMsg && (
            <span className={`lyrics-status ${lyricsSearchMsg.kind}`}>{lyricsSearchMsg.text}</span>
          )}
          <button className="mini-button" onClick={searchLyrics} disabled={isRunning || lyricsSearching}>
            {lyricsSearching ? <><span className="spinner" /> {t("searchingLyrics")}</> : t("searchLyrics")}
          </button>
          {lyricsSite && (
            <button
              className="mini-button"
              title={t("lyricsSiteHint", { site: lyricsSite.name })}
              onClick={() => openLyricsSite(lyricsSite.domain)}
              disabled={isRunning || !title.trim()}
            >
              {t("lyricsSiteButton", { site: lyricsSite.name })}
            </button>
          )}
          {sourceMode === "youtube" && youtubeUrl.trim() && (
            <button className="mini-button" title={t("ytSubsHint")} onClick={applyYoutubeSubs} disabled={isRunning || lyricsSearching}>
              {t("ytSubsButton")}
            </button>
          )}
          <button className="mini-button" title={t("scoreHint")} onClick={() => void applyScoreLyrics()} disabled={isRunning || lyricsSearching}>
            {t("scoreButton")}
          </button>
        </div>
        {lyricsCandidates.length > 0 && !isRunning && (
          <details className="lyrics-candidates" open={!lyricsText.trim()}>
            <summary>{t("lyricsOthers", { n: lyricsCandidates.length })}</summary>
            <ul>
              {lyricsCandidates.map((c, i) => (
                <li key={i}>
                  <button type="button" className="link-button" onClick={() => void applyLyricsCandidate(c)}>
                    {c.track.artistName} - {c.track.trackName}
                  </button>
                  <span>
                    {c.track.duration ? `${fmtMMSS(c.track.duration)} · ` : ""}
                    {t(c.level === "title" ? "lyricsOtherArtist" : c.track.syncedLyrics?.trim() ? "lyricsTimed" : "lyricsPlainOnly")}
                  </span>
                </li>
              ))}
            </ul>
          </details>
        )}
        <textarea
          id="f-lyrics"
          spellCheck={false}
          value={lyricsText}
          onChange={(e) => setLyricsText(e.target.value)}
          placeholder={t("lyricsPlaceholder")}
          disabled={isRunning}
        />
        {lyricsInfo.warnings.map((w, i) => (
          <p key={i} className="lyrics-warning">
            ⚠ {w}
          </p>
        ))}
        <button
          type="button"
          className="link-button"
          onClick={() => setManualLrcOpen((v) => !v)}
          disabled={isRunning}
        >
          {manualLrcOpen ? t("manualLrcClose") : t("manualLrcOpen")}
        </button>
        {manualLrcOpen && (
          <div className="manual-lrc-box">
            <p className="field-hint">{t("manualLrcHint")}</p>
            <textarea
              className="manual-lrc-textarea"
              value={manualLrcText}
              onChange={(e) => setManualLrcText(e.target.value)}
              placeholder={t("manualLrcPlaceholder")}
              disabled={isRunning}
            />
            <button
              type="button"
              className="mini-button"
              onClick={applyManualLrc}
              disabled={isRunning || !manualLrcText.trim()}
            >
              {t("manualLrcApply")}
            </button>
          </div>
        )}
      </div>

      </section>

      <aside className="ws-right">
      {!isRunning && !result && (
      <>
      <div className="card">
      <h3 className="card-title">{t("sectionPackage")}</h3>
      <div className="package-grid">
        <div className="field-group">
          <label htmlFor="f-language">{t("languageLabel")}</label>
          <select id="f-language" value={language} onChange={(e) => setLanguage(e.target.value)} disabled={isRunning}>
            {LANGUAGES.map((l) => (
              <option key={l.code} value={l.code}>{l.name}</option>
            ))}
          </select>
          {NON_LATIN_LANGS.has(language) && (
            <p className="field-hint">{t("langNonLatinHint")}</p>
          )}
          {suggestedLanguage && (
            <p className="field-hint warn">
              {t("langLooksLike", { lang: languageName(suggestedLanguage) })}{" "}
              <button type="button" className="mini-button" onClick={() => setLanguage(suggestedLanguage)}>
                {t("langSwitchTo", { lang: languageName(suggestedLanguage) })}
              </button>
            </p>
          )}
        </div>
        <div className="field-group">
          <label htmlFor="f-bpm" title={t("bpmTip")}>
            {t("bpmLabel")}
            <Tip text={t("bpmTip")} />
          </label>
          <input
            id="f-bpm"
            type="number"
            value={bpm}
            onChange={(e) => setBpm(e.target.value)}
            placeholder={t("bpmPlaceholder")}
            disabled={isRunning}
          />
        </div>
        <div className="field-group">
          <label htmlFor="f-transpose" title={t("transposeHint")}>
            {t("transposeLabel")}
            <Tip text={t("transposeHint")} />
          </label>
          <select id="f-transpose" value={transpose} onChange={(e) => setTranspose(e.target.value)} disabled={isRunning}>
            {[-6, -5, -4, -3, -2, -1, 0, 1, 2, 3, 4, 5, 6].map((n) => (
              <option key={n} value={String(n)}>
                {n === 0 ? t("transposeOriginal") : `${n > 0 ? "+" : ""}${n}`}
              </option>
            ))}
          </select>
        </div>
        <div className="field-group">
          <label htmlFor="f-audiofmt" title={t("audioFormatHint")}>
            {t("audioFormatLabel")}
            <Tip text={t("audioFormatHint")} />
          </label>
          <select
            id="f-audiofmt"
            value={audioFormat}
            onChange={(e) => setAudioFormat(e.target.value as "ogg" | "mp3")}
            disabled={isRunning}
          >
            <option value="ogg">OGG (Vorbis)</option>
            <option value="mp3">MP3</option>
          </select>
        </div>
      </div>

      <div className="field-group">
        <label htmlFor="f-outdir">{t("outDirLabel")}</label>
        <div className="file-picker">
          <input id="f-outdir" type="text" value={outDir} readOnly placeholder={t("outDirPlaceholder")} />
          <button onClick={pickOutDir} disabled={isRunning}>
            {t("outDirPick")}
          </button>
        </div>
        <p className="field-hint">{t("outDirHint")}</p>
      </div>
      </div>

      {/* Ordem do mockup: recursos do pacote primeiro (dueto, faixas), limpeza
          por último. Cada opção leva um "?" com a explicação completa no hover
          (title no label inteiro = alvo grande) — nada de parágrafo permanente. */}
      <div className="card options-card">
        <h3 className="card-title">{t("sectionOptions")}</h3>
        <h4 className="options-group-title">{t("optGroupOutputs")}</h4>
        <div className="options-grid">
        <label className="checkbox-line" title={t("mp4ExportHint")}>
          <input
            type="checkbox"
            checked={mp4Export}
            onChange={(e) => setMp4Export(e.target.checked)}
            disabled={isRunning}
          />
          {t("mp4ExportLabel")}
          <Tip text={t("mp4ExportHint")} />
        </label>
        <label className="checkbox-line" title={t("yargExportHint")}>
          <input
            type="checkbox"
            checked={yargExport}
            onChange={(e) => setYargExport(e.target.checked)}
            disabled={isRunning}
          />
          {t("yargExportLabel")}
          <Tip text={t("yargExportHint")} />
        </label>
        <label className="checkbox-line" title={t("midiExportHint")}>
          <input
            type="checkbox"
            checked={midiExport}
            onChange={(e) => setMidiExport(e.target.checked)}
            disabled={isRunning}
          />
          {t("midiExportLabel")}
          <Tip text={t("midiExportHint")} />
        </label>
        <label className="checkbox-line" title={t("withStemsHint")}>
          <input
            type="checkbox"
            checked={withStems}
            onChange={(e) => setWithStems(e.target.checked)}
            disabled={isRunning}
          />
          {t("withStemsLabel")}
          <Tip text={t("withStemsHint")} />
        </label>
        {ROMANIZABLE_LANGS.has(language) && (
          <label className="checkbox-line" title={t("romanizeHint")}>
            <input
              type="checkbox"
              checked={romanize}
              onChange={(e) => setRomanize(e.target.checked)}
              disabled={isRunning}
            />
            {t("romanizeLabel")}
            <Tip text={t("romanizeHint")} />
          </label>
        )}
        </div>
        <h4 className="options-group-title">{t("optGroupAudio")}</h4>
        <div className="options-grid">
        <label className="checkbox-line" title={t("duetHint")}>
          <input
            type="checkbox"
            checked={duet}
            onChange={(e) => setDuet(e.target.checked)}
            disabled={isRunning}
          />
          {t("duetLabel")}
          <Tip text={t("duetHint")} />
        </label>
        <label className="checkbox-line" title={t("backtrackHint")}>
          <input
            type="checkbox"
            checked={backtrack}
            onChange={(e) => setBacktrack(e.target.checked)}
            disabled={isRunning}
          />
          {t("backtrackLabel")}
          <Tip text={t("backtrackHint")} />
        </label>
        <label className="checkbox-line" title={t("keepHarmoniesHint")}>
          <input
            type="checkbox"
            checked={backtrack && keepHarmonies}
            onChange={(e) => setKeepHarmonies(e.target.checked)}
            disabled={isRunning || !backtrack}
          />
          {t("keepHarmoniesLabel")}
          <Tip text={t("keepHarmoniesHint")} />
        </label>
        <label className="checkbox-line" title={t("skipSeparationHint")}>
          <input
            type="checkbox"
            checked={skipSeparation}
            onChange={(e) => setSkipSeparation(e.target.checked)}
            disabled={isRunning}
          />
          {t("skipSeparationLabel")}
          <Tip text={t("skipSeparationHint")} />
        </label>
        </div>
        <details className="options-advanced">
        <summary>
          {t("optAdvanced")}
          {advancedChanged > 0 &&
            ` (${t(advancedChanged === 1 ? "optChangedOne" : "optChangedMany", { n: advancedChanged })})`}
        </summary>
        <div className="options-grid">
        <label className="checkbox-line" title={t("strictLrcHint")}>
          <input
            type="checkbox"
            checked={!!syncedLyrics && strictLrc}
            onChange={(e) => setStrictLrc(e.target.checked)}
            disabled={isRunning || !syncedLyrics}
          />
          {t("strictLrcLabel")}
          <Tip text={t("strictLrcHint")} />
        </label>
        <label className="checkbox-line" title={t("verifyAlignmentHint")}>
          <input
            type="checkbox"
            checked={verifyAlignment}
            onChange={(e) => setVerifyAlignmentPref(e.target.checked)}
            disabled={isRunning}
          />
          {t("verifyAlignmentLabel")}
          <Tip text={t("verifyAlignmentHint")} />
        </label>
        <label className="checkbox-line" title={t("cleanWorkHint")}>
          <input
            type="checkbox"
            checked={cleanWork}
            onChange={(e) => setCleanWork(e.target.checked)}
            disabled={isRunning}
          />
          {t("cleanWorkLabel")}
          <Tip text={t("cleanWorkHint")} />
        </label>
        <label className="checkbox-line" title={t("cleanExtrasHint")}>
          <input
            type="checkbox"
            checked={cleanExtras}
            onChange={(e) => setCleanExtras(e.target.checked)}
            disabled={isRunning}
          />
          {t("cleanExtrasLabel")}
          <Tip text={t("cleanExtrasHint")} />
        </label>
        </div>
        <div className="package-grid">
        <div className="field-group">
          <label htmlFor="f-whisper" title={t("whisperModelHint")}>
            {t("whisperModelLabel")}
            <Tip text={t("whisperModelHint")} />
          </label>
          <select
            id="f-whisper"
            value={whisperModel}
            onChange={(e) => setWhisperModel(e.target.value)}
            disabled={isRunning}
          >
            <option value="auto">{t("whisperAuto")}</option>
            <option value="medium">{t("whisperFast")}</option>
            <option value="large-v3">{t("whisperBest")}</option>
          </select>
        </div>
        <div className="field-group">
          <label htmlFor="f-cookies" title={t("ytCookiesHint")}>
            {t("ytCookiesLabel")}
            <Tip text={t("ytCookiesHint")} />
          </label>
          <select
            id="f-cookies"
            value={ytCookiesBrowser}
            onChange={(e) => setYtCookiesBrowser(e.target.value)}
            disabled={isRunning}
          >
            <option value="">{t("ytCookiesOff")}</option>
            <option value="firefox">Firefox</option>
            <option value="chrome">Chrome</option>
            <option value="chromium">Chromium</option>
            <option value="brave">Brave</option>
            <option value="edge">Edge</option>
          </select>
        </div>
        </div>
        <div className="field-group">
          <label htmlFor="f-ultrastar" title={t("usProgramHint")}>
            {t("usProgram")}
            <Tip text={t("usProgramHint")} />
          </label>
          <div className="file-picker">
            <input id="f-ultrastar" type="text" value={game} title={game} readOnly placeholder={t("usProgramAuto")} />
            <button onClick={chooseGame} disabled={isRunning}>{t("browse")}</button>
          </div>
        </div>
        </details>
      </div>
      </>
      )}

      {queue.length > 0 && (
        <QueuePanel
          queue={queue}
          isRunning={isRunning}
          onRetryFailed={retryFailedInQueue}
          onClearDone={clearDoneFromQueue}
          onSaveFile={saveQueueToFile}
          onLoadFile={loadQueueFromFile}
          onClearAll={clearAllQueue}
          onReview={setReviewDir}
          onRetry={retryQueueItem}
          onEdit={editQueueItem}
          onRemove={removeFromQueue}
          onError={setError}
        />
      )}

      {(isRunning || (currentStep > 0 && !result)) && (
        <StepsCard currentStep={currentStep} isRunning={isRunning} time={`${minutes}:${seconds}`} noGpu={env !== null && (!env.gpuName || cudaOk === false)} />
      )}

      {cancelled && <div className="info-box">{t("cancelledInfo")}</div>}

      {logs.length > 0 && (
        <details className="log-details" open={!!error}>
          <summary>{t("logDetails", { n: logs.length })}</summary>
          <div className="log-console">
            {logs.map((line, i) => (
              <div key={i}>{line}</div>
            ))}
            <div ref={logEndRef} />
          </div>
        </details>
      )}

      {error && (
        <div className="error-box" role="alert">
          <strong>{t("errorPrefix")}</strong> {error}
        </div>
      )}

      {result && (
        <ResultSummary result={result} onOpenLine={(s) => { setReviewAtS(s); setReviewDir(result.outDir); }} />
      )}
      {result && (
        <div className="card next-card">
          <h3 className="card-title">{t("sectionNext")}</h3>
          <div className="next-actions">
            <button
              className="submit-button compact"
              onClick={() => setReviewDir(result.outDir)}
              title={resultCleaned ? t("reviewCleanedHint") : undefined}
            >
              {t("resultReview")}
            </button>
            <p className="field-hint">{t("resultReviewHint")}</p>
            <div className="next-row">
              <button className="secondary" onClick={openOutputFolder}>
                {t("resultOpenFolder")}
              </button>
              <button className="secondary" onClick={regenerate} disabled={!lastGen} title={t("resultRegenHint")}>
                {t("resultRegen")}
              </button>
              <button className="secondary" onClick={resetForm}>
                {t("resultNewSong")}
              </button>
            </div>
          </div>
        </div>
      )}
      </aside>
      </div>

      {!isRunning ? (
        <div className="actionbar">
          <button className="submit-button" onClick={handleGenerate}>
            {queue.some((it) => it.status === "pending")
              ? t("generateQueue", { n: queue.filter((it) => it.status === "pending").length })
              : t("generate")}
          </button>
          <button className="clear-button" onClick={addToQueue} title={t("queueAdd")}>
            {t("queueAdd")}
          </button>
          {queue.length === 0 && (
            <button className="clear-button" onClick={loadQueueFromFile} title={t("queueLoadFile")}>
              {t("queueLoadFile")}
            </button>
          )}
          <button className="clear-button" onClick={handleClear}>
            {t("clearFields")}
          </button>
        </div>
      ) : (
        <div className="actionbar">
          <button className="submit-button" disabled>
            {t("generating", { time: `${minutes}:${seconds}` })}
          </button>
          {queue.some((it) => it.status === "pending") && (
            <button className="clear-button" onClick={handleSkip} disabled={skipping || cancelling}>
              {skipping ? t("skipping") : t("skip")}
            </button>
          )}
          <button className="cancel-button" onClick={handleCancel} disabled={cancelling}>
            {cancelling ? t("cancelling") : t("cancel")}
          </button>
        </div>
      )}
    </div>
  );
}

export default App;
