import { useEffect, useMemo, useRef, useState } from "react";
import { invoke, convertFileSrc } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { open as openDialog, save as saveDialog, ask } from "@tauri-apps/plugin-dialog";
import { writeText } from "@tauri-apps/plugin-clipboard-manager";
import { fetch as httpFetch } from "@tauri-apps/plugin-http";
import { getCurrentWindow, PhysicalPosition, PhysicalSize } from "@tauri-apps/api/window";
import { isPermissionGranted, requestPermission, sendNotification } from "@tauri-apps/plugin-notification";
import { getVersion } from "@tauri-apps/api/app";
import { check as checkOtaUpdate, Update as OtaUpdate } from "@tauri-apps/plugin-updater";
import { relaunch } from "@tauri-apps/plugin-process";
import ReviewScreen from "./review/ReviewScreen";
import { useI18n, StrKey } from "./i18n";
import { isApprovedLrc } from "./review/lrcTiming";
import { suggestLanguage } from "./langDetect";
const appWindow = "__TAURI_INTERNALS__" in window ? getCurrentWindow() : null;

// GET JSON no LRCLIB pelo plugin http do Tauri (sem CORS). O plugin da v2 segue
// a API `fetch` padrão; este helper devolve o mesmo formato {ok,status,data}
// do `http.fetch` da v1, para a lógica de escolha de registro não mudar.
// Inclui retentativas automáticas com backoff curto para absorver os HTTP 503/502/504
// intermitentes comuns na API pública do LRCLIB sem exigir novo clique do usuário.
const LRCLIB_RETRY_STATUSES = new Set([408, 429, 500, 502, 503, 504]);
const LRCLIB_RETRY_DELAYS_MS = [600, 1400, 2800];

async function lrclibGet<T>(
  path: "get" | "search",
  query: Record<string, string>
): Promise<{ ok: boolean; status: number; data: T }> {
  const url = `https://lrclib.net/api/${path}?${new URLSearchParams(query)}`;
  let lastStatus = 503;

  for (let attempt = 0; attempt <= LRCLIB_RETRY_DELAYS_MS.length; attempt++) {
    if (attempt > 0) {
      await new Promise((r) => setTimeout(r, LRCLIB_RETRY_DELAYS_MS[attempt - 1]));
    }
    try {
      const resp = await httpFetch(url, {
        method: "GET",
        // o LRCLIB pede que clientes se identifiquem
        headers: {
          "Lrclib-Client": "USKMaker/2.3.0 (https://github.com/walterfr/UltraStarKaraokeMaker)",
          "User-Agent": "USKMaker/2.3.0 (https://github.com/walterfr/UltraStarKaraokeMaker)",
        },
        signal: AbortSignal.timeout(12_000),
      });
      lastStatus = resp.status;
      if (resp.ok) {
        return { ok: true, status: resp.status, data: (await resp.json()) as T };
      }
      if (!LRCLIB_RETRY_STATUSES.has(resp.status)) {
        return { ok: false, status: resp.status, data: undefined as T };
      }
    } catch (err) {
      if (attempt === LRCLIB_RETRY_DELAYS_MS.length) {
        throw err;
      }
    }
  }

  return { ok: false, status: lastStatus, data: undefined as T };
}

// USKMaker - tela principal.
//
// UX (07/2026): prevenção antes de gastar GPU (validação de letra ao digitar,
// checagem de ambiente na abertura), espera legível (lista de etapas com
// estado + cronômetro + cancelar de verdade), memória entre sessões
// (preferências e janela) e resultado rico. Interface bilíngue PT/EN
// (ver i18n.tsx) com splash e página "Sobre".

type SourceMode = "youtube" | "file";

interface PipelineResult {
  txtPath: string;
  audioPath: string;
  outDir: string;
  coverPath: string | null;
  year: number | null;
  genre: string | null;
  notesTotal: number;
  notesEstimated: number;
  notesWhisperAnchored: number;
  // Alinhamento CTC global (ctc_align.py). Ausentes em executável antigo.
  notesCtc?: number;
  notesCtcLow?: number;
  // Índice das linhas a revisar (B3). Ausentes em executável antigo.
  suspectLines?: { startS: number; text: string }[];
  linesTotal?: number;
}

// Quantas linhas suspeitas o resumo do fim da geração lista (o resto fica na Revisão).
const SUSPECT_INDEX_MAX = 8;

// Análise de assets de um pacote na tela de revisão (comando Rust analyze_package).
interface PackageAnalysis {
  found: boolean;
  source: "ours" | "txt" | "none";
  title: string;
  artist: string;
  hasCover: boolean;
  hasBg: boolean;
  hasVideo: boolean;
  txtPath: string | null;
}

interface LibrarySongItem {
  dir: string;
  title: string;
  artist: string;
  hasCover: boolean;
  hasBg: boolean;
  hasVideo: boolean;
  source: string;
}

interface EnvCheck {
  sidecarOk: boolean;
  sidecarMsg: string;
  ffmpegOk: boolean;
  vorbisOk: boolean;
  gpuName: string | null;
  gpuVendor: "nvidia" | "amd" | null;
}

type QueueStatus = "pending" | "running" | "done" | "error" | "cancelled" | "skipped";

interface QueueItem {
  id: number;
  artist: string;
  title: string;
  // snapshot dos dados do formulário no momento em que foi enfileirada -
  // o mesmo objeto que run_pipeline recebe.
  input: Record<string, unknown>;
  status: QueueStatus;
  result?: PipelineResult;
  error?: string;
  // true quando os auxiliares (inclusive song_data.json) foram apagados ao
  // fim da fila — nesse caso a revisão manual não é mais possível.
  cleaned?: boolean;
}

const CANCELLED_MSG = "__CANCELADO__";
// Chave Pix "copia e cola" (BR Code, CRC16 validado) para apoio via a página Sobre.
const PIX_PAYLOAD =
  "00020101021126400014br.gov.bcb.pix0118walterfr@gmail.com5204000053039865802BR5915WALTER REBOUCAS6009FORTALEZA62070503***63045603";
const SETTINGS_KEY = "uskmaker-settings";
const WINDOW_KEY = "uskmaker-window";

/// Tags básicas lidas do arquivo de áudio (comando Rust read_audio_tags →
/// read_tags.py). Todos os campos podem vir nulos.
interface AudioTags {
  title: string | null;
  artist: string | null;
  album: string | null;
  year: number | null;
  genre: string | null;
  /// Duração do áudio em segundos (mostrador Música x Letra). Ausente em
  /// sidecar antigo.
  duration?: number | null;
}

/// Resposta do LRCLIB (https://lrclib.net/docs) - API aberta, sem chave.
interface LrclibTrack {
  plainLyrics: string | null;
  syncedLyrics: string | null;
  instrumental?: boolean;
  trackName?: string;
  artistName?: string;
  albumName?: string;
  duration?: number;
}

/// Diferença máxima de duração, em segundos, para aceitar os TEMPOS de um
/// registro do LRCLIB como sendo desta gravação.
///
/// Abaixo disto é a mesma música com ripagem/codificação levemente diferente,
/// e os tempos servem. Acima, é outra montagem - versão extendida, ao vivo,
/// edit de rádio com um verso a menos - cujos tempos não estão "um pouco
/// errados", estão errados de um jeito que atrapalha. Nesse caso o pipeline
/// fica só com o texto puro, que é o comportamento de antes.
const MAX_DURATION_DIFF_S = 15;

// Espelha lrc_duration_mismatch (python-sidecar/pipeline/align.py). Os dois
// números têm de andar juntos: se divergirem, a UI escolhe um .lrc que o
// sidecar depois joga fora - exatamente o que queremos parar de fazer.
const LRC_HARD_MARGIN_S = 5;
const LRC_MIN_COVERAGE = 0.5;

/**
 * Último instante REALMENTE cantado num .lrc: o maior timestamp que ainda
 * tem texto depois dele. Linhas só com timestamp (marcadores de fim ou de
 * trecho instrumental) não contam - é a mesma regra do parse_lrc do sidecar.
 *
 * POR QUE ISTO EXISTE, e não basta olhar o campo `duration` do registro:
 * o LRCLIB é colaborativo e esse campo PODE ESTAR ERRADO. Caso real
 * (2026-09-06, "Peter Murphy - Cuts You Up"): o registro 19409675 declara
 * 254,8 s - batendo com a gravação - e carrega uma letra que vai até 5:12.
 * Escolhendo pelo campo, pegávamos justamente esse; o sidecar então
 * descartava a letra e a música saía com 17 linhas espremidas em 8 segundos.
 * Os tempos DENTRO do arquivo não mentem; o metadado ao lado dele, sim.
 */
function lrcLastSungSecond(lrc: string): number | null {
  let last: number | null = null;
  for (const raw of lrc.split(/\r?\n/)) {
    const stamps = [...raw.matchAll(/\[(\d+):(\d{1,2})(?:[.:](\d{1,3}))?\]/g)];
    if (!stamps.length) continue;
    const tail = stamps[stamps.length - 1];
    const after = raw.slice((tail.index ?? 0) + tail[0].length).replace(/<[^>]*>/g, '').trim();
    if (!after) continue;
    for (const m of stamps) {
      const secs =
        parseInt(m[1], 10) * 60 + parseInt(m[2], 10) + (m[3] ? parseFloat("0." + m[3]) : 0);
      if (last === null || secs > last) last = secs;
    }
  }
  return last;
}

/** O .lrc pode ser desta gravação? Mesma regra do sidecar, aplicada ANTES. */
function lrcFitsAudio(lrc: string, audioSeconds: number | null): boolean {
  if (!audioSeconds || audioSeconds <= 0) return true; // sem duração não dá para julgar
  const last = lrcLastSungSecond(lrc);
  if (last === null) return false;
  if (last > audioSeconds + LRC_HARD_MARGIN_S) return false;
  return last / audioSeconds >= LRC_MIN_COVERAGE;
}

function fmtMMSS(seconds: number): string {
  const s = Math.max(0, Math.round(seconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

/// Converte um .lrc em letra "plana" (uma linha por frase, sem timestamps) -
/// usado quando o LRCLIB só devolve a versão sincronizada.
function lrcToPlain(lrc: string): string {
  return lrc
    .split("\n")
    .map((l) => l.replace(/\[[^\]]*\]/g, "").replace(/<[^>]*>/g, "").trim())
    .filter(Boolean)
    .join("\n");
}

interface PersistedSettings {
  sourceMode: SourceMode;
  language: string;
  outDir: string;
  withVideo: boolean;
  bgVideo: boolean;
  cleanWork: boolean;
  cleanExtras: boolean;
  withStems: boolean;
  duet: boolean;
  backtrack: boolean;
  keepHarmonies: boolean;
  yargExport: boolean;
  mp4Export: boolean;
  midiExport: boolean;
  whisperModel: string;
  // Navegador de onde o yt-dlp lê os cookies do YouTube ("" = desligado).
  ytCookiesBrowser: string;
  romanize: boolean;
  strictLrc?: boolean;
  // C7 é padrão com GPU desde 03/12. Chave nova (a antiga guardava o `false` do
  // padrão velho); ausente = automático: ligado só se o torch vê a GPU.
  verifyAlignmentOn?: boolean;
  audioFormat: "ogg" | "mp3";
  maxVideoResolution: number;
}

const QUEUE_KEY = "uskmaker-queue";

function loadSettings(): Partial<PersistedSettings> {
  try {
    return JSON.parse(localStorage.getItem(SETTINGS_KEY) ?? "{}");
  } catch {
    return {};
  }
}

function parseQueueItems(raw: unknown): QueueItem[] {
  if (!Array.isArray(raw)) return [];
  const validStatuses = new Set<QueueStatus>(["pending", "running", "done", "error", "cancelled", "skipped"]);
  const out: QueueItem[] = [];
  let seq = 1;
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const rec = item as Record<string, unknown>;
    if (typeof rec.artist !== "string" || typeof rec.title !== "string") continue;
    if (!rec.input || typeof rec.input !== "object") continue;
    const rawStatus =
      typeof rec.status === "string" && validStatuses.has(rec.status as QueueStatus)
        ? (rec.status as QueueStatus)
        : "pending";
    // Se o app fechou no meio de uma música ("running"), volta para "pending" para retomar depois.
    const status: QueueStatus = rawStatus === "running" ? "pending" : rawStatus;
    const id = typeof rec.id === "number" && Number.isFinite(rec.id) ? rec.id : seq++;
    out.push({
      id,
      artist: rec.artist,
      title: rec.title,
      input: rec.input as Record<string, unknown>,
      status,
      result: rec.result && typeof rec.result === "object" ? (rec.result as PipelineResult) : undefined,
      error: typeof rec.error === "string" ? rec.error : undefined,
      cleaned: typeof rec.cleaned === "boolean" ? rec.cleaned : undefined,
    });
  }
  return out;
}

function loadSavedQueue(): QueueItem[] {
  try {
    return parseQueueItems(JSON.parse(localStorage.getItem(QUEUE_KEY) ?? "[]"));
  } catch {
    return [];
  }
}

// Padrões na letra que historicamente causam pacote ruim - detectados AO
// DIGITAR, antes de gastar minutos de GPU (mensagens em i18n.tsx).
const LYRIC_CHECKS: { pattern: RegExp; key: StrKey }[] = [
  { pattern: /\(\s*\d+\s*[xX]\s*\)|\(\s*[xX]\s*\d+\s*\)/, key: "lyricWarn2x" },
  { pattern: /\(\s*bis\s*\)/i, key: "lyricWarnBis" },
  { pattern: /^\s*\[[^\]]+\]\s*$/m, key: "lyricWarnSection" },
  { pattern: /\[\d{1,2}:\d{2}/, key: "lyricWarnLrc" },
];

const STEP_KEYS: { label: StrKey; hint: StrKey }[] = [
  { label: "step1", hint: "step1Hint" },
  { label: "step2", hint: "step2Hint" },
  { label: "step3", hint: "step3Hint" },
  { label: "step4", hint: "step4Hint" },
  { label: "step5", hint: "step5Hint" },
  { label: "step6", hint: "step6Hint" },
];

// Idiomas que o whisperx alinha por palavra (DEFAULT_ALIGN_MODELS_TORCH/HF).
// Só estes têm modelo de alinhamento; fora daqui a Etapa 4 quebra. Nome no
// próprio idioma (endônimo) - nome de idioma dispensa tradução. pt/en/es no
// topo (comuns), resto alfabético. Ver python-sidecar align + whisperx.
const LANGUAGES: { code: string; name: string }[] = [
  { code: "pt", name: "Português" },
  { code: "en", name: "English" },
  { code: "es", name: "Español" },
  { code: "ar", name: "العربية" },
  { code: "ca", name: "Català" },
  { code: "cs", name: "Čeština" },
  { code: "da", name: "Dansk" },
  { code: "de", name: "Deutsch" },
  { code: "el", name: "Ελληνικά" },
  { code: "eu", name: "Euskara" },
  { code: "fa", name: "فارسی" },
  { code: "fi", name: "Suomi" },
  { code: "fr", name: "Français" },
  { code: "gl", name: "Galego" },
  { code: "he", name: "עברית" },
  { code: "hi", name: "हिन्दी" },
  { code: "hr", name: "Hrvatski" },
  { code: "hu", name: "Magyar" },
  { code: "id", name: "Bahasa Indonesia" },
  { code: "it", name: "Italiano" },
  { code: "ja", name: "日本語" },
  { code: "ka", name: "ქართული" },
  { code: "ko", name: "한국어" },
  { code: "lv", name: "Latviešu" },
  { code: "ml", name: "മലയാളം" },
  { code: "nl", name: "Nederlands" },
  { code: "nn", name: "Nynorsk" },
  { code: "no", name: "Norsk" },
  { code: "pl", name: "Polski" },
  { code: "ro", name: "Română" },
  { code: "ru", name: "Русский" },
  { code: "sk", name: "Slovenčina" },
  { code: "sl", name: "Slovenščina" },
  { code: "sv", name: "Svenska" },
  { code: "te", name: "తెలుగు" },
  { code: "tl", name: "Tagalog" },
  { code: "tr", name: "Türkçe" },
  { code: "uk", name: "Українська" },
  { code: "ur", name: "اردو" },
  { code: "vi", name: "Tiếng Việt" },
  { code: "zh", name: "中文" },
];

function languageName(code: string): string {
  return LANGUAGES.find((l) => l.code === code)?.name ?? code;
}

// Idiomas de escrita NÃO-latina: aqui a letra precisa ser digitada no script
// nativo (한국어, 日本語, кириллица...), não romanizada - o Whisper transcreve no
// script nativo e o casamento com a letra falha se ela vier romanizada.
const NON_LATIN_LANGS = new Set([
  "ar", "el", "fa", "he", "hi", "ja", "ka", "ko", "ml", "ru", "te", "uk", "ur", "zh",
]);

// Idiomas com conversor de romanização no backend (main._make_romanize_converter).
// Hebraico/persa ficam de fora: script sem vogal marcada dá só um esqueleto
// de consoantes, não a pronúncia real - baixa demanda não justifica o risco.
const ROMANIZABLE_LANGS = new Set(["ja", "zh", "ko", "ru", "uk", "hi", "el"]);

function LogoMark({ size = 40 }: { size?: number }) {
  // marca simples e própria: microfone estilizado + estrela (UltraStar)
  return (
    <svg width={size} height={size} viewBox="0 0 48 48" fill="none" aria-hidden="true">
      <rect x="18" y="6" width="12" height="20" rx="6" fill="#4f8ef7" />
      <path d="M12 22v2a12 12 0 0 0 24 0v-2" stroke="#7fabf9" strokeWidth="3" strokeLinecap="round" />
      <line x1="24" y1="38" x2="24" y2="43" stroke="#7fabf9" strokeWidth="3" strokeLinecap="round" />
      <path d="M37 8l1.6 3.4L42 13l-3.4 1.6L37 18l-1.6-3.4L32 13l3.4-1.6L37 8z" fill="#c9a227" />
    </svg>
  );
}

function App() {
  const { t, lang, setLang } = useI18n();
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
  const suggestedLanguage = useMemo(() => suggestLanguage(language, lyricsText), [language, lyricsText]);
  const [bpm, setBpm] = useState("");
  // Tom fixo: transpõe o pacote N semitons. Por-música (não persiste): cada
  // faixa tem seu tom, guardar entre gerações transporia a próxima sem querer.
  const [transpose, setTranspose] = useState("0");
  const [withVideo, setWithVideo] = useState(saved.withVideo ?? false);
  const [bgVideo, setBgVideo] = useState(saved.bgVideo ?? false);
  const [bgVideoUrl, setBgVideoUrl] = useState("");
  const [cleanWork, setCleanWork] = useState(saved.cleanWork ?? true);
  // Apagar TODOS os auxiliares (lrc/log/json + letra de entrada) da pasta de
  // cada música ao fim da fila. Opt-in e destrutivo: remove o song_data.json,
  // então o pacote fica SEM a tela de revisão. Padrão desligado.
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
  // O pacote mostrado em `result` teve os auxiliares apagados? Então some com
  // o botão de revisão (o song_data.json que a revisão lê não existe mais).
  const [resultCleaned, setResultCleaned] = useState(false);
  const [currentStep, setCurrentStep] = useState(0);
  const [elapsed, setElapsed] = useState(0);
  const [env, setEnv] = useState<EnvCheck | null>(null);
  // Verdade real da GPU: torch.cuda.is_available(). null = ainda não checado
  // (ou hardware sem GPU). Vem de um probe SEPARADO e deferido — o gpuName do
  // env é só o hardware (nvidia-smi), que pode mentir se o torch caiu pra CPU.
  const [cudaOk, setCudaOk] = useState<boolean | null>(null);
  const verifyAlignment = verifyAlignmentPref ?? cudaOk === true;
  const [reviewDir, setReviewDir] = useState<string | null>(null);
  const [analysis, setAnalysis] = useState<(PackageAnalysis & { dir: string }) | null>(null);
  const [librarySongs, setLibrarySongs] = useState<LibrarySongItem[] | null>(null);
  const [libraryFilter, setLibraryFilter] = useState("");
  // Snapshot da última música gerada (input + rótulo) para "Gerar de novo"
  // sem redigitar. O input é o mesmo objeto que foi para o run_pipeline.
  const [lastGen, setLastGen] = useState<{ input: Record<string, unknown>; artist: string; title: string } | null>(null);
  const [fetchingAssets, setFetchingAssets] = useState(false);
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
    const lines = lyricsText.split("\n").filter((l) => l.trim()).length;
    const words = lyricsText.split(/\s+/).filter(Boolean).length;
    const warnings = LYRIC_CHECKS.filter((c) => c.pattern.test(lyricsText)).map((c) => t(c.key));
    return { lines, words, warnings };
  }, [lyricsText, t]);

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
    checkOtaUpdate()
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
        txtPath: "D:\\Karaoke\\Songs\\Pitty - Admirável Chip Novo\\Pitty - Admirável Chip Novo.txt",
        audioPath: "D:\\Karaoke\\Songs\\Pitty - Admirável Chip Novo\\Pitty - Admirável Chip Novo.ogg",
        outDir: "D:\\Karaoke\\Songs\\Pitty - Admirável Chip Novo",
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
      });
    } else if (s === "assets") {
      setAnalysis({
        found: true, source: "txt", title: "Beat Acelerado", artist: "Metrô",
        hasCover: true, hasBg: false, hasVideo: false,
        txtPath: "D:\\x\\Metrô - Beat Acelerado.txt", dir: "D:\\x",
      });
    }
  }, []);

  useEffect(() => {
    (async () => {
      try {
        if (!appWindow) return;
        const w = JSON.parse(localStorage.getItem(WINDOW_KEY) ?? "null");
        if (w && w.width > 400 && w.height > 300) {
          await appWindow.setSize(new PhysicalSize(w.width, w.height));
          if (typeof w.x === "number" && typeof w.y === "number" && w.x > -50 && w.y > -50) {
            await appWindow.setPosition(new PhysicalPosition(w.x, w.y));
          }
        }
      } catch {
        /* estado de janela corrompido - ignora e usa o padrão */
      }
    })();

    if (!appWindow) return;
    let timer: ReturnType<typeof setTimeout>;
    const persistWindow = async () => {
      try {
        const size = await appWindow.outerSize();
        const pos = await appWindow.outerPosition();
        localStorage.setItem(
          WINDOW_KEY,
          JSON.stringify({ width: size.width, height: size.height, x: pos.x, y: pos.y })
        );
      } catch {
        /* janela pode estar fechando */
      }
    };
    const debounced = () => {
      clearTimeout(timer);
      timer = setTimeout(persistWindow, 400);
    };
    const unlistenResize = appWindow.onResized(debounced);
    const unlistenMove = appWindow.onMoved(debounced);
    return () => {
      clearTimeout(timer);
      unlistenResize.then((f) => f());
      unlistenMove.then((f) => f());
    };
  }, []);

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

  async function handleSetup(mode: "setup" | "update" = "setup") {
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
    } catch (err) {
      setSetupError(typeof err === "string" ? err : t("unknownError"));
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

  // Lê artista/título/duração do vídeo sem baixar nada. A duração é o ponto:
  // sem ela, escolher entre as dezenas de registros do LRCLIB é sorteio.
  async function fetchVideoInfo() {
    const url = youtubeUrl.trim();
    if (!url) return;
    leaveLastRun();
    setFetchingInfo(true);
    setLyricsSearchMsg(null);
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

      const wantedAlbum = trackAlbum.trim().toLowerCase();
      const albumMatches = (r: LrclibTrack): boolean => {
        if (!wantedAlbum) return true;
        const ra = (r.albumName ?? "").trim().toLowerCase();
        return !!ra && (ra === wantedAlbum || ra.includes(wantedAlbum) || wantedAlbum.includes(ra));
      };

      let resp: { ok: boolean; status: number; data: LrclibTrack | undefined };
      try {
        if (wantedAlbum) {
          resp = await lrclibGet<LrclibTrack>("get", {
            artist_name: artist.trim(),
            track_name: title.trim(),
            album_name: trackAlbum.trim(),
          });
          if (!resp.ok && resp.status === 404) {
            resp = await lrclibGet<LrclibTrack>("get", {
              artist_name: artist.trim(),
              track_name: title.trim(),
            });
          }
        } else {
          resp = await lrclibGet<LrclibTrack>("get", {
            artist_name: artist.trim(),
            track_name: title.trim(),
          });
        }
      } catch {
        resp = { ok: false, status: 503, data: undefined };
      }
      // ---------------------------------------------------------------
      // ESCOLHA DO REGISTRO
      //
      // O /api/get devolve UM "melhor palpite". A base é colaborativa e a
      // mesma música costuma ter dezenas de registros (edit de rádio, versão
      // de álbum, extendida), então esse palpite pode ser um SEM sincronia -
      // ou um COM sincronia que é de OUTRA gravação. E se o /api/get falhar
      // (404 por variação de grafia ou 503 no endpoint de busca exata), ainda
      // tentamos o /api/search antes de desistir.
      //
      // BUG DA PRIMEIRA VERSÃO (03/09/2026): a checagem de duração só rodava
      // quando o /api/get não trazia sincronia. Se ele trouxesse, o registro
      // era aceito sem conferir o tamanho - e todo o mecanismo de duração
      // ficava de fora justamente no caminho mais comum. A duração tem que
      // decidir QUAL registro, não só servir de plano B.
      //
      // Regra: sincronia é FILTRO (um registro sem tempos não acrescenta
      // nada - o texto puro é igual em todos); a duração ORDENA entre os
      // sincronizados; e além de MAX_DURATION_DIFF_S não é a mesma gravação,
      // é outra montagem, cujos tempos atrapalham mais do que ajudam.
      // ---------------------------------------------------------------
      const primary = resp.ok ? resp.data : undefined;
      const known = trackDuration && trackDuration > 0 ? trackDuration : null;
      const gapOf = (r: LrclibTrack): number | null =>
        known && r.duration ? Math.abs(r.duration - known) : null;

      let synced: string | null = null;
      let plain = "";
      let durationPickNote: string | null = null;
      // O registro escolhido cabe nesta gravacao? Decide a mensagem no fim.
      let timingFits = true;

      if (primary) {
        const primaryGap = gapOf(primary);
        const primaryUsable =
          !!primary.syncedLyrics?.trim() &&
          albumMatches(primary) &&
          (primaryGap === null || primaryGap <= MAX_DURATION_DIFF_S) &&
          // Campo `duration` batendo NAO basta - ver lrcLastSungSecond.
          lrcFitsAudio(primary.syncedLyrics!.trim(), known);

        if (primaryUsable) {
          synced = primary.syncedLyrics!.trim();
          if (primaryGap !== null) durationPickNote = String(Math.round(primaryGap));
        }
      }

      // Procura quando o palpite não serve: sem sincronia, sincronizado mas
      // de uma gravação com outra duração, ou quando /api/get falhou.
      let searchFailedStatus: number | null = !resp.ok && resp.status !== 404 ? resp.status : null;
      if (!synced) {
        try {
          const alt = await lrclibGet<LrclibTrack[]>("search", {
            artist_name: artist.trim(),
            track_name: title.trim(),
          });
          if (alt.ok && Array.isArray(alt.data)) {
            searchFailedStatus = null;
            const wantedArtist = artist.trim().toLowerCase();
            const wantedTitle = title.trim().toLowerCase();

            let candidates = alt.data.filter((r) => r.syncedLyrics?.trim());
            const exact = candidates.filter(
              (r) =>
                (r.artistName ?? "").toLowerCase() === wantedArtist &&
                (r.trackName ?? "").toLowerCase() === wantedTitle
            );
            if (exact.length) candidates = exact;
            if (wantedAlbum) {
              const byAlbum = candidates.filter(albumMatches);
              if (byAlbum.length) candidates = byAlbum;
            }

            if (known && candidates.length) {
              // PRIMEIRO os que realmente CABEM no audio, medidos pelos
              // tempos de DENTRO do arquivo. Entre eles, o que termina mais
              // perto do fim da musica - e o que cobre a gravacao inteira.
              const fitting = candidates.filter((r) =>
                lrcFitsAudio(r.syncedLyrics!.trim(), known)
              );
              if (fitting.length) {
                const byEnd = fitting
                  .map((r) => ({
                    r,
                    d: Math.abs((lrcLastSungSecond(r.syncedLyrics!.trim()) ?? 0) - known),
                  }))
                  .sort((a, b) => a.d - b.d);
                synced = byEnd[0].r.syncedLyrics!.trim();
                plain = byEnd[0].r.plainLyrics?.trim() || "";
              } else {
                // Nenhum cabe. Nao somos nos que decidimos jogar fora - o
                // sidecar ainda faz essa checagem, e agora o usuario e
                // avisado ANTES de gerar. Melhor o menos ruim do que nada.
                const scored = candidates
                  .map((r) => ({ r, d: Math.abs((r.duration ?? 0) - known) }))
                  .sort((a, b) => a.d - b.d);
                if (scored[0].d <= MAX_DURATION_DIFF_S) {
                  synced = scored[0].r.syncedLyrics!.trim();
                  plain = scored[0].r.plainLyrics?.trim() || "";
                  durationPickNote = String(Math.round(scored[0].d));
                  timingFits = false;
                }
              }
            } else if (candidates.length) {
              // Sem duração conhecida (o usuário não usou "Buscar dados do
              // vídeo"): melhor um sincronizado qualquer que nenhum.
              synced = candidates[0].syncedLyrics!.trim();
              plain = candidates[0].plainLyrics?.trim() || "";
            }

            if (!plain) {
              const firstPlain = alt.data.find((r) => r.plainLyrics?.trim());
              if (firstPlain?.plainLyrics) {
                plain = firstPlain.plainLyrics.trim();
              }
            }
          } else if (!alt.ok && alt.status !== 404) {
            searchFailedStatus = alt.status;
          }
        } catch {
          // Busca alternativa é bônus: falhar nela nunca pode derrubar a
          // consulta principal, que já tinha dado certo.
        }
      }

      // Texto puro: do registro escolhido, senão do palpite, senão derivado
      // do .lrc. Sempre há letra para o usuário revisar, mesmo sem tempos.
      plain =
        plain ||
        primary?.plainLyrics?.trim() ||
        (synced ? lrcToPlain(synced) : "");

      // Se o LRCLIB não retornou letra (404, sem sincronia, erro HTTP 502/503 ou timeout),
      // tenta NetEase Cloud Music como fallback:
      if (!plain && !synced) {
        try {
          const ne = await invoke<{
            ok: boolean;
            trackName?: string;
            artistName?: string;
            duration?: number;
            syncedLyrics?: string;
            plainLyrics?: string;
          }>("fetch_netease_lyrics", {
            artist: artist.trim(),
            title: title.trim(),
            lang,
          });
          if (ne && ne.ok && (ne.syncedLyrics || ne.plainLyrics)) {
            synced = ne.syncedLyrics?.trim() || null;
            plain = ne.plainLyrics?.trim() || (synced ? lrcToPlain(synced) : "");
            if (known && ne.duration) {
              const gap = Math.abs(ne.duration - known);
              if (gap <= MAX_DURATION_DIFF_S) {
                durationPickNote = String(Math.round(gap));
              }
            }
          }
        } catch {
          // Falha na NetEase é silenciosa: cai na checagem de erro abaixo
        }
      }

      if (!plain && !synced) {
        if (!primary && searchFailedStatus !== null) {
          setLyricsSearchMsg({ kind: "err", text: t("lyricsSearchError", { msg: `HTTP ${searchFailedStatus}` }) });
          return;
        }
        // inclui o caso instrumental=true (faixa sem letra)
        setLyricsSearchMsg({ kind: "warn", text: t("lyricsNotFound") });
        return;
      }
      setLyricsText(plain);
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

  function validate(allowEmptyLyrics = false): string | null {
    if (sourceMode === "youtube" && !youtubeUrl.trim()) return t("valNeedYoutube");
    if (sourceMode === "file" && !filePath.trim()) return t("valNeedFile");
    if (!lyricsText.trim() && !allowEmptyLyrics) return t("valNeedLyrics");
    if (!title.trim()) return t("valNeedTitle");
    if (!artist.trim()) return t("valNeedArtist");
    if (!outDir.trim()) return t("valNeedOutDir");
    return null;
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
        return;
      }
      allowEmptyLyrics = true;
    }
    const validationError = validate(allowEmptyLyrics);
    if (validationError) {
      setError(validationError);
      return;
    }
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

  function loadInputIntoForm(rawInput: Record<string, unknown>, songArtist: string, songTitle: string) {
    const i = rawInput as {
      youtubeUrl?: string | null; filePath?: string | null; lyricsText?: string;
      syncedLyrics?: string | null; language?: string; bpm?: number | null;
      transpose?: number; bgVideoUrl?: string | null; skipSeparation?: boolean;
    };
    setSourceMode(i.youtubeUrl ? "youtube" : "file");
    setYoutubeUrl(i.youtubeUrl ?? "");
    setFilePath(i.filePath ?? "");
    if (i.filePath) {
      autofillFromTags(i.filePath);
    } else {
      setTrackDuration(null);
      setTrackAlbum("");
    }
    setLyricsText(i.lyricsText ?? "");
    setSyncedLyrics(i.syncedLyrics ?? null);
    setTitle(songTitle);
    setArtist(songArtist);
    if (i.language) setLanguage(i.language);
    setBpm(i.bpm != null ? String(i.bpm) : "");
    setTranspose(String(i.transpose ?? 0));
    setBgVideoUrl(i.bgVideoUrl ?? "");
    setSkipSeparation(i.skipSeparation ?? false);
    clearLastRun();
    setLyricsSearchMsg({ kind: "ok", text: t("regenFormReady") });
    window.scrollTo({ top: 0, behavior: "smooth" });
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

  async function processQueue(list: QueueItem[]) {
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
          setCancelled(true);
          setCurrentStep(0);
          cancelledInRun = true;
          break; // cancelamento interrompe a fila inteira
        }
        const msg = typeof err === "string" ? err : t("unknownError");
        patchItem(item.id, { status: "error", error: msg });
        setError(msg);
        failCount++;
        // segue para o próximo item (uma música ruim não trava o lote)
      }
    }
    // Limpeza opcional dos auxiliares: só ao FIM da fila e só nas músicas que
    // concluíram. Best-effort — uma falha aqui não afeta os pacotes gerados.
    // Marca cada item (e o resultado em foco) como "cleaned" para a UI esconder
    // o botão de revisão, que ficaria quebrado sem o song_data.json.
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
          return;
        }
      } else {
        allowEmptyLyrics = true;
      }
    }

    const formErr = validate(allowEmptyLyrics);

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
      setError(formErr);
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
    await processQueue(full);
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
  async function downloadMissingAssets() {
    if (!analysis) return;
    const want = [
      !analysis.hasCover && "cover",
      !analysis.hasBg && "bg",
      !analysis.hasVideo && "video",
    ].filter(Boolean).join(",");
    if (!want) return;
    setFetchingAssets(true);
    setAssetMsg(t("assetDownloading"));
    try {
      const r = await invoke<{ cover: string | null; bg: string | null; video: string | null; errors: string[] }>(
        "fetch_package_assets",
        { dir: analysis.dir, title: analysis.title, artist: analysis.artist, want, lang,
          ytCookiesBrowser: ytCookiesBrowser || null },
      );
      const got = [r.cover && "capa", r.bg && "fundo", r.video && "vídeo"].filter(Boolean);
      const a = await invoke<PackageAnalysis>("analyze_package", { dir: analysis.dir });
      setAnalysis({ ...a, dir: analysis.dir });
      setAssetMsg(
        got.length
          ? t("assetGot", { got: got.join(", ") }) + (r.errors.length ? ` · ${r.errors.join(" · ")}` : "")
          : (r.errors.join(" · ") || t("assetNone")),
      );
    } catch (e) {
      setAssetMsg(typeof e === "string" ? e : t("unknownError"));
    } finally {
      setFetchingAssets(false);
    }
  }

  if (reviewDir) {
    return (
      <ReviewScreen
        outDir={reviewDir}
        onClose={() => setReviewDir(null)}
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
        }}
      />
    );
  }

  // Painel de análise do pacote escolhido: sugere baixar capa/fundo/vídeo que
  // faltam, e (só para pacotes nossos, com song_data.json) abre o editor de notas.
  if (analysis) {
    const missing = [
      !analysis.hasCover && t("assetCover"),
      !analysis.hasBg && t("assetBg"),
      !analysis.hasVideo && t("assetVideo"),
    ].filter(Boolean) as string[];
    return (
      <div className="asset-panel">
        <h2>{analysis.artist || "—"} — {analysis.title || "—"}</h2>
        <p className="subtitle">
          {analysis.source === "txt" ? t("reviewThirdParty") : t("reviewOurs")}
        </p>
        <ul className="asset-list">
          <li className={analysis.hasCover ? "have" : "miss"}>{analysis.hasCover ? "✓" : "○"} {t("assetCover")}</li>
          <li className={analysis.hasBg ? "have" : "miss"}>{analysis.hasBg ? "✓" : "○"} {t("assetBg")}</li>
          <li className={analysis.hasVideo ? "have" : "miss"}>{analysis.hasVideo ? "✓" : "○"} {t("assetVideo")}</li>
        </ul>
        {assetMsg && <p className="field-hint">{assetMsg}</p>}
        <div className="asset-actions">
          {missing.length > 0 && (
            <button className="submit-button compact" onClick={downloadMissingAssets} disabled={fetchingAssets}>
              {fetchingAssets ? t("assetDownloading") : t("assetDownloadMissing", { list: missing.join(", ") })}
            </button>
          )}
          {analysis.source === "ours" && (
            <button className="secondary" onClick={() => { setReviewDir(analysis.dir); setAnalysis(null); }}>
              {t("assetEditNotes")}
            </button>
          )}
          <button className="secondary" onClick={() => invoke("open_folder", { path: analysis.dir, lang })}>
            {t("resultOpenFolder")}
          </button>
          <button className="secondary" onClick={() => { setAnalysis(null); setAssetMsg(null); }}>
            {t("aboutClose")}
          </button>
        </div>
      </div>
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
        <div className="about-overlay" onClick={() => setShowAbout(false)}>
          <div className="about-box" onClick={(e) => e.stopPropagation()}>
            <LogoMark size={56} />
            <h2>{t("aboutTitle")}</h2>
            {appVersion && <p className="about-version">{t("aboutVersion", { v: appVersion })}</p>}
            <p className="about-tagline">{t("aboutTagline")}</p>
            <p className="about-heart">{t("aboutMadeWith")}</p>
            <p className="about-links">
              <a href="https://github.com/walterfr/UltraStarKaraokeMaker" target="_blank" rel="noreferrer">
                GitHub
              </a>
              {" · "}
              <a href="https://www.instagram.com/prof.walterfr" target="_blank" rel="noreferrer">
                @prof.walterfr
              </a>
            </p>
            <p className="about-support">
              {t("aboutSupport")}{" "}
              <a href="https://github.com/sponsors/walterfr" target="_blank" rel="noreferrer">
                GitHub Sponsors
              </a>
              {" · "}
              <a href="https://ko-fi.com/walterfr" target="_blank" rel="noreferrer">
                Ko-fi
              </a>
              {" · "}
              <a href="https://buymeacoffee.com/walterfr" target="_blank" rel="noreferrer">
                Buy Me a Coffee
              </a>
              {" · "}
              <button className="link-button" onClick={copyPix}>
                {pixCopied ? t("aboutPixCopied") : t("aboutPixCopy")}
              </button>
            </p>
            <button className="secondary" onClick={() => setShowAbout(false)}>
              {t("aboutClose")}
            </button>
          </div>
        </div>
      )}

      {librarySongs && (
        <div className="about-overlay" onClick={() => setLibrarySongs(null)}>
          <div
            className="about-box"
            style={{
              maxWidth: "680px",
              width: "90%",
              maxHeight: "80vh",
              display: "flex",
              flexDirection: "column",
              textAlign: "left",
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <div
              style={{
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
                marginBottom: "8px",
              }}
            >
              <h3 style={{ margin: 0, fontSize: "1.2em" }}>🎵 {t("libTitle")}</h3>
              <button
                className="secondary"
                style={{ padding: "2px 8px" }}
                onClick={() => setLibrarySongs(null)}
              >
                ✕
              </button>
            </div>
            <p style={{ margin: "0 0 10px 0", fontSize: "0.9em", color: "#aaa" }}>
              {t("libFound", { n: librarySongs.length })}
            </p>
            <input
              type="text"
              placeholder={t("libSearch")}
              value={libraryFilter}
              onChange={(e) => setLibraryFilter(e.target.value)}
              style={{
                width: "100%",
                boxSizing: "border-box",
                marginBottom: "12px",
                padding: "8px 10px",
                borderRadius: "4px",
                border: "1px solid #444",
                background: "#1a1a1a",
                color: "#fff",
              }}
              autoFocus
            />
            <div
              style={{
                flex: 1,
                overflowY: "auto",
                border: "1px solid #333",
                borderRadius: "4px",
                padding: "4px",
                minHeight: "150px",
              }}
            >
              {librarySongs
                .filter(
                  (s) =>
                    !libraryFilter ||
                    s.artist.toLowerCase().includes(libraryFilter.toLowerCase()) ||
                    s.title.toLowerCase().includes(libraryFilter.toLowerCase())
                )
                .map((s, i) => (
                  <div
                    key={i}
                    style={{
                      display: "flex",
                      justifyContent: "space-between",
                      alignItems: "center",
                      padding: "8px 10px",
                      borderBottom: "1px solid #282828",
                      gap: "12px",
                    }}
                  >
                    <div style={{ minWidth: 0, flex: 1 }}>
                      <div
                        style={{
                          fontWeight: 600,
                          whiteSpace: "nowrap",
                          overflow: "hidden",
                          textOverflow: "ellipsis",
                        }}
                      >
                        {s.artist} — {s.title}
                      </div>
                      <div
                        style={{
                          fontSize: "0.78em",
                          color: "#888",
                          marginTop: "3px",
                          display: "flex",
                          gap: "10px",
                        }}
                      >
                        <span style={{ color: s.hasCover ? "#4caf50" : "#666" }}>
                          ● {t("libHasCover")}
                        </span>
                        <span style={{ color: s.hasBg ? "#4caf50" : "#666" }}>
                          ● {t("libHasBg")}
                        </span>
                        <span style={{ color: s.hasVideo ? "#4caf50" : "#666" }}>
                          ● {t("libHasVideo")}
                        </span>
                      </div>
                    </div>
                    <button
                      className="primary mini-button"
                      style={{ flexShrink: 0 }}
                      onClick={() => {
                        setReviewDir(s.dir);
                        setLibrarySongs(null);
                      }}
                    >
                      {t("libOpenReview")}
                    </button>
                  </div>
                ))}
            </div>
            <div style={{ marginTop: "12px", textAlign: "right" }}>
              <button className="secondary" onClick={() => setLibrarySongs(null)}>
                {t("libClose")}
              </button>
            </div>
          </div>
        </div>
      )}

      <header className="app-header">
        <div className="header-left">
          <LogoMark size={22} />
          <h1>USKMaker</h1>
          {env && envProblems.length === 0 && (
            <div className="env-chips" title={t("subtitle")}>
              <span className="chip ok">✓ {t("envAI")}</span>
              <span className="chip ok">✓ ffmpeg{env.vorbisOk ? " · vorbis" : ""}</span>
              <span className={!env.gpuName ? "chip muted" : cudaOk === false ? "chip warn" : "chip gpu"}>
                {!env.gpuName
                  ? t("envNoGpu")
                  : cudaOk === false
                    ? t(env.gpuVendor === "amd" ? "envGpuNoRocm" : "envGpuNoCuda", { name: env.gpuName })
                    : t("envGpu", { name: env.gpuName })}
              </span>
            </div>
          )}
        </div>
        <div className="header-actions">
          {availableUpdate && (
            <button
              className="mini-button ota-button"
              onClick={installOtaUpdate}
              disabled={isRunning || settingUp || otaInstalling}
              title={t("otaUpdateTip", { version: availableUpdate.version })}
            >
              {otaInstalling ? (
                <>
                  <span className="spinner" /> {t("otaInstalling", { pct: String(otaProgress) })}
                </>
              ) : (
                `⬆ ${t("otaUpdateBtn", { version: availableUpdate.version })}`
              )}
            </button>
          )}
          {env && envProblems.length === 0 && (
            <button
              className="mini-button"
              onClick={() => handleSetup("update")}
              disabled={isRunning || settingUp}
              title={t("updateHint")}
            >
              {t("updateButton")}
            </button>
          )}
          <button className="mini-button" onClick={pickPackageToReview} disabled={isRunning}>
            {t("reviewExisting")}
          </button>
          <div className="lang-toggle" role="group" aria-label="Idioma / Language">
            <button className={lang === "pt" ? "active" : ""} onClick={() => setLang("pt")}>
              PT
            </button>
            <button className={lang === "en" ? "active" : ""} onClick={() => setLang("en")}>
              EN
            </button>
          </div>
          <button className="info-button" title={t("infoButtonTitle")} onClick={() => setShowAbout(true)}>
            i
          </button>
        </div>
      </header>
      {envProblems.length > 0 && (
        <div className="error-box env-problems">
          <strong>{t("envIncomplete")}</strong>
          <ul>
            {envProblems.map((p, i) => (
              <li key={i}>{p}</li>
            ))}
          </ul>
          {!settingUp ? (
            <>
              <button className="submit-button compact" onClick={() => handleSetup("setup")}>
                {t("setupButton")}
              </button>
              <p className="field-hint">{t("setupHint")}</p>
            </>
          ) : (
            <div className="setup-progress">
              <p>
                <span className="spinner" /> {t("setupRunning")}
              </p>
              <div className="setup-log">
                {setupLog.slice(-14).map((l, i) => (
                  <div key={i}>{l}</div>
                ))}
              </div>
            </div>
          )}
          {setupError && (
            <p className="lyrics-warning">
              ⚠ {t("setupErrorPrefix")} {setupError}
            </p>
          )}
        </div>
      )}
      {settingUp && setupMode === "update" && (
        <div className="info-box setup-progress">
          <p>
            <span className="spinner" /> {t("updateRunning")}
          </p>
          <div className="setup-log">
            {setupLog.slice(-14).map((l, i) => (
              <div key={i}>{l}</div>
            ))}
          </div>
        </div>
      )}
      {setupError && setupMode === "update" && !settingUp && (
        <div className="error-box">
          {t("updateErrorPrefix")} {setupError}
        </div>
      )}
      {setupDone && env?.sidecarOk && (
        <div className="info-box">{setupMode === "update" ? t("updateDone") : t("setupDone")}</div>
      )}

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
          <label>{t("youtubeLabel")}</label>
          <input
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
            <span className="tip-mark" aria-hidden="true">?</span>
          </label>
          {withVideo && (
            <label title={t("maxVideoResolutionHint")}>
              {t("maxVideoResolutionLabel")}
              <span className="tip-mark" aria-hidden="true">?</span>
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
          <label>{t("fileLabel")}</label>
          <div className="file-picker">
            <input type="text" value={filePath} readOnly placeholder={t("filePlaceholder")} />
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
            <span className="tip-mark" aria-hidden="true">?</span>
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
          <label>{t("titleLabel")}</label>
          <input type="text" value={title} onChange={(e) => setTitle(e.target.value)} disabled={isRunning} />
        </div>
        <div className="field-group">
          <label>{t("artistLabel")}</label>
          <input type="text" value={artist} onChange={(e) => setArtist(e.target.value)} disabled={isRunning} />
        </div>
      </div>
      {tagsMsg && <p className="field-hint">🎵 {tagsMsg}</p>}

      <div className="field-group lyrics-group">
        <div className="lyrics-head">
          <label title={t("lyricsTip")}>
            {t("lyricsLabel")}
            <span className="tip-mark" aria-hidden="true">?</span>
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
        </div>
        <textarea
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
          <label>{t("languageLabel")}</label>
          <select value={language} onChange={(e) => setLanguage(e.target.value)} disabled={isRunning}>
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
          <label title={t("bpmTip")}>
            {t("bpmLabel")}
            <span className="tip-mark" aria-hidden="true">?</span>
          </label>
          <input
            type="number"
            value={bpm}
            onChange={(e) => setBpm(e.target.value)}
            placeholder={t("bpmPlaceholder")}
            disabled={isRunning}
          />
        </div>
        <div className="field-group">
          <label title={t("transposeHint")}>
            {t("transposeLabel")}
            <span className="tip-mark" aria-hidden="true">?</span>
          </label>
          <select value={transpose} onChange={(e) => setTranspose(e.target.value)} disabled={isRunning}>
            {[-6, -5, -4, -3, -2, -1, 0, 1, 2, 3, 4, 5, 6].map((n) => (
              <option key={n} value={String(n)}>
                {n === 0 ? t("transposeOriginal") : `${n > 0 ? "+" : ""}${n}`}
              </option>
            ))}
          </select>
        </div>
        <div className="field-group">
          <label title={t("whisperModelHint")}>
            {t("whisperModelLabel")}
            <span className="tip-mark" aria-hidden="true">?</span>
          </label>
          <select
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
          <label title={t("audioFormatHint")}>
            {t("audioFormatLabel")}
            <span className="tip-mark" aria-hidden="true">?</span>
          </label>
          <select
            value={audioFormat}
            onChange={(e) => setAudioFormat(e.target.value as "ogg" | "mp3")}
            disabled={isRunning}
          >
            <option value="ogg">OGG (Vorbis)</option>
            <option value="mp3">MP3</option>
          </select>
        </div>
        <div className="field-group">
          <label title={t("ytCookiesHint")}>
            {t("ytCookiesLabel")}
            <span className="tip-mark" aria-hidden="true">?</span>
          </label>
          <select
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
        <label>{t("outDirLabel")}</label>
        <div className="file-picker">
          <input type="text" value={outDir} readOnly placeholder={t("outDirPlaceholder")} />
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
        <div className="options-grid">
        <label className="checkbox-line" title={t("duetHint")}>
          <input
            type="checkbox"
            checked={duet}
            onChange={(e) => setDuet(e.target.checked)}
            disabled={isRunning}
          />
          {t("duetLabel")}
          <span className="tip-mark" aria-hidden="true">?</span>
        </label>
        <label className="checkbox-line" title={t("backtrackHint")}>
          <input
            type="checkbox"
            checked={backtrack}
            onChange={(e) => setBacktrack(e.target.checked)}
            disabled={isRunning}
          />
          {t("backtrackLabel")}
          <span className="tip-mark" aria-hidden="true">?</span>
        </label>
        <label className="checkbox-line" title={t("keepHarmoniesHint")}>
          <input
            type="checkbox"
            checked={backtrack && keepHarmonies}
            onChange={(e) => setKeepHarmonies(e.target.checked)}
            disabled={isRunning || !backtrack}
          />
          {t("keepHarmoniesLabel")}
          <span className="tip-mark" aria-hidden="true">?</span>
        </label>
        <label className="checkbox-line" title={t("skipSeparationHint")}>
          <input
            type="checkbox"
            checked={skipSeparation}
            onChange={(e) => setSkipSeparation(e.target.checked)}
            disabled={isRunning}
          />
          {t("skipSeparationLabel")}
          <span className="tip-mark" aria-hidden="true">?</span>
        </label>
        <label className="checkbox-line" title={t("mp4ExportHint")}>
          <input
            type="checkbox"
            checked={mp4Export}
            onChange={(e) => setMp4Export(e.target.checked)}
            disabled={isRunning}
          />
          {t("mp4ExportLabel")}
          <span className="tip-mark" aria-hidden="true">?</span>
        </label>
        <label className="checkbox-line" title={t("yargExportHint")}>
          <input
            type="checkbox"
            checked={yargExport}
            onChange={(e) => setYargExport(e.target.checked)}
            disabled={isRunning}
          />
          {t("yargExportLabel")}
          <span className="tip-mark" aria-hidden="true">?</span>
        </label>
        <label className="checkbox-line" title={t("midiExportHint")}>
          <input
            type="checkbox"
            checked={midiExport}
            onChange={(e) => setMidiExport(e.target.checked)}
            disabled={isRunning}
          />
          {t("midiExportLabel")}
          <span className="tip-mark" aria-hidden="true">?</span>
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
            <span className="tip-mark" aria-hidden="true">?</span>
          </label>
        )}
        <label className="checkbox-line" title={t("strictLrcHint")}>
          <input
            type="checkbox"
            checked={strictLrc}
            onChange={(e) => setStrictLrc(e.target.checked)}
            disabled={isRunning}
          />
          {t("strictLrcLabel")}
          <span className="tip-mark" aria-hidden="true">?</span>
        </label>
        <label className="checkbox-line" title={t("verifyAlignmentHint")}>
          <input
            type="checkbox"
            checked={verifyAlignment}
            onChange={(e) => setVerifyAlignmentPref(e.target.checked)}
            disabled={isRunning}
          />
          {t("verifyAlignmentLabel")}
          <span className="tip-mark" aria-hidden="true">?</span>
        </label>
        <label className="checkbox-line" title={t("withStemsHint")}>
          <input
            type="checkbox"
            checked={withStems}
            onChange={(e) => setWithStems(e.target.checked)}
            disabled={isRunning}
          />
          {t("withStemsLabel")}
          <span className="tip-mark" aria-hidden="true">?</span>
        </label>
        <label className="checkbox-line" title={t("cleanWorkHint")}>
          <input
            type="checkbox"
            checked={cleanWork}
            onChange={(e) => setCleanWork(e.target.checked)}
            disabled={isRunning}
          />
          {t("cleanWorkLabel")}
          <span className="tip-mark" aria-hidden="true">?</span>
        </label>
        <label className="checkbox-line" title={t("cleanExtrasHint")}>
          <input
            type="checkbox"
            checked={cleanExtras}
            onChange={(e) => setCleanExtras(e.target.checked)}
            disabled={isRunning}
          />
          {t("cleanExtrasLabel")}
          <span className="tip-mark" aria-hidden="true">?</span>
        </label>
        </div>
      </div>
      </>
      )}

      {queue.length > 0 && (
        <div className="queue-panel">
          <div className="queue-head">
            <strong>{t("queueHeader", { n: queue.length })}</strong>
            <div style={{ display: "flex", gap: "0.4rem", flexWrap: "wrap" }}>
              {!isRunning &&
                queue.some(
                  (it) => it.status === "error" || it.status === "cancelled" || it.status === "skipped"
                ) && (
                  <button className="mini-button" onClick={retryFailedInQueue}>
                    {t("queueRetryFailed")}
                  </button>
                )}
              {!isRunning && queue.some((it) => it.status === "done") && (
                <button className="mini-button" onClick={clearDoneFromQueue}>
                  {t("queueClearDone")}
                </button>
              )}
              <button className="mini-button" onClick={saveQueueToFile}>
                {t("queueSaveFile")}
              </button>
              {!isRunning && (
                <>
                  <button className="mini-button" onClick={loadQueueFromFile}>
                    {t("queueLoadFile")}
                  </button>
                  <button className="mini-button" onClick={clearAllQueue}>
                    {t("queueClearAll")}
                  </button>
                </>
              )}
            </div>
          </div>
          <ul className="queue-list">
            {queue.map((it) => (
              <li key={it.id} className={`queue-item ${it.status}`}>
                <span className="queue-icon">
                  {it.status === "done"
                    ? "✓"
                    : it.status === "running"
                    ? <span className="spinner" />
                    : it.status === "error"
                    ? "✗"
                    : it.status === "cancelled"
                    ? "⊘"
                    : it.status === "skipped"
                    ? "⏭"
                    : "○"}
                </span>
                <span className="queue-name">
                  {it.artist} - {it.title}
                </span>
                <span className={`queue-status ${it.status}`}>{t(`queueStatus${it.status.charAt(0).toUpperCase()}${it.status.slice(1)}` as StrKey)}</span>
                <span className="queue-actions">
                  {it.status === "done" && it.result && (
                    <>
                      <button
                        className="link-button"
                        onClick={() => setReviewDir(it.result!.outDir)}
                        disabled={it.cleaned}
                        title={it.cleaned ? t("reviewUnavailableCleaned") : undefined}
                      >
                        {t("queueReview")}
                      </button>
                      <button className="link-button" onClick={() => invoke("open_folder", { path: it.result!.outDir, lang })}>
                        {t("queueOpen")}
                      </button>
                    </>
                  )}
                  {(it.status === "error" || it.status === "cancelled" || it.status === "skipped") && !isRunning && (
                    <button className="link-button" onClick={() => retryQueueItem(it.id)}>
                      {t("queueRetry")}
                    </button>
                  )}
                  {it.status !== "running" && it.status !== "done" && !isRunning && (
                    <button
                      className="link-button"
                      onClick={() => editQueueItem(it)}
                      title={t("queueEditHint")}
                    >
                      {t("queueEdit")}
                    </button>
                  )}
                  {it.status !== "running" && !isRunning && (
                    <button className="link-button danger" onClick={() => removeFromQueue(it.id)}>
                      {t("queueRemove")}
                    </button>
                  )}
                  {it.status === "error" && it.error && <span className="queue-error-msg">{it.error}</span>}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {(isRunning || (currentStep > 0 && !result)) && (
        <div className="card steps-card">
          <h3 className="card-title">{t("generating", { time: `${minutes}:${seconds}` })}</h3>
          <ol className="steps-list">
            {STEP_KEYS.map((step, i) => {
              const n = i + 1;
              const state = n < currentStep ? "done" : n === currentStep && isRunning ? "running" : "pending";
              return (
                <li key={n} className={`step ${state}`}>
                  <span className="step-icon">
                    {state === "done" ? "✓" : state === "running" ? <span className="spinner" /> : "○"}
                  </span>
                  <span className="step-label">{t(step.label)}</span>
                  <span className="step-hint">{state === "running" ? t(step.hint) : ""}</span>
                </li>
              );
            })}
          </ol>
        </div>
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
        <div className="error-box">
          <strong>{t("errorPrefix")}</strong> {error}
        </div>
      )}

      {result && (
        <div className="result-box rich">
          {result.coverPath && (
            <img className="result-cover" src={convertFileSrc(result.coverPath)} alt="" />
          )}
          <div className="result-body">
            <h3>{t("resultSuccess")}</h3>
            <p className="metadata-summary">
              {result.year ? `${result.year} · ` : ""}
              {result.genre ? `${result.genre} · ` : ""}
              {t("resultNotesMeasured", { n: result.notesTotal - result.notesEstimated })}
              {result.notesEstimated > 0 && (
                <strong className="estimated-badge">
                  {t("resultNotesEstimated", { n: result.notesEstimated })}
                </strong>
              )}
            </p>
            {/* Quando a MAIORIA das notas é estimada, o app não conseguiu
                reconhecer o canto e o pacote provavelmente está fora de
                sincronia - dizer isso é mais honesto que entregar calado com
                um badge igual ao de 5%. Ver issue #6. */}
            {result.notesTotal > 0 &&
              result.notesEstimated / result.notesTotal > 0.5 && (
                <div className="result-warning-banner">
                  ⚠ {t("resultAlignFailed", {
                    pct: Math.round((100 * result.notesEstimated) / result.notesTotal),
                  })}
                </div>
              )}
            {/* Aviso "ancorado mas ERRADO" (achado no lote n=60): quando o
                Whisper reconheceu POUCO da letra, ele pode ter ancorado nas
                palavras erradas. É um buraco diferente do de cima (que é
                excesso de estimativa) — este pega o pacote "quase todo
                ancorado, mas fora de sincronia". Só mostra se o aviso forte
                acima NÃO disparou (senão seria redundante). Ver
                WHISPER_RECALL_FLOOR no main.py. */}
            {/* Com o alinhamento CTC não existe âncora do Whisper - o aviso
                de word-recall não se aplica; o equivalente é a fração de notas
                em linha de confiança baixa (CTC_WARN_PCT no main.py). */}
            {result.notesTotal > 0 &&
              !result.notesCtc &&
              result.notesEstimated / result.notesTotal <= 0.5 &&
              result.notesWhisperAnchored / result.notesTotal < 0.6 && (
                <div className="result-warning-banner">
                  ⚠ {t("resultLowRecall", {
                    pct: Math.round((100 * result.notesWhisperAnchored) / result.notesTotal),
                  })}
                </div>
              )}
            {result.notesTotal > 0 &&
              !!result.notesCtc &&
              (result.notesCtcLow ?? 0) / result.notesTotal > 0.1 && (
                <div className="result-warning-banner">
                  ⚠ {t("resultCtcLow", {
                    pct: Math.round((100 * (result.notesCtcLow ?? 0)) / result.notesTotal),
                  })}
                </div>
              )}
            {!!result.suspectLines?.length && (
              <div className="field-hint warn">
                {t("resultSuspectLines", { n: result.suspectLines.length, m: result.linesTotal ?? 0 })}
                <ul className="suspect-index">
                  {result.suspectLines.slice(0, SUSPECT_INDEX_MAX).map((l) => (
                    <li key={l.startS}>
                      {Math.floor(l.startS / 60)}:{String(Math.floor(l.startS % 60)).padStart(2, "0")} — {l.text}
                    </li>
                  ))}
                </ul>
                {result.suspectLines.length > SUSPECT_INDEX_MAX &&
                  t("resultSuspectMore", { n: result.suspectLines.length - SUSPECT_INDEX_MAX })}
              </div>
            )}
            <p className="result-paths">
              <span className="path-line" title={result.txtPath}>{result.txtPath}</span>
              <span className="path-line" title={result.audioPath}>{result.audioPath}</span>
            </p>
          </div>
        </div>
      )}
      {result && (
        <div className="card next-card">
          <h3 className="card-title">{t("sectionNext")}</h3>
          <div className="next-actions">
            {!resultCleaned && (
              <>
                <button className="submit-button compact" onClick={() => setReviewDir(result.outDir)}>
                  {t("resultReview")}
                </button>
                <p className="field-hint">{t("resultReviewHint")}</p>
              </>
            )}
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
          <button className="clear-button" onClick={handleClear} title={t("clearConfirm")}>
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
