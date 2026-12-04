import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { invoke, convertFileSrc } from "@tauri-apps/api/core";
import { ask } from "@tauri-apps/plugin-dialog";
import { PitchDetector } from "pitchy";
import { MIC_GAP_S, pushMicSample, type MicSample } from "./micPitch";
import {
  HeldKeys,
  KeySynth,
  PitchRecorder,
  clickPeriodSec,
  clickTimesBetween,
  estimateBeatPhase,
  midiSupported,
  nativeMidiAvailable,
  midiToPitch,
  onsetEnvelope,
  openMidiInputs,
  scheduleClick,
  volumeGain,
  type MidiEvent,
} from "./midiKeyboard";
import { countLines, lineOf, nextSuspectLine, suspectLines, type LineRange } from "./suspectLines";
import { useI18n } from "../i18n";
import LyricTimingPanel from "./LyricTimingPanel";
import PianoKeyboard from "./PianoKeyboard";
import ShortcutLegend from "./ShortcutLegend";
import {
  copyNotes,
  duplicateNotes,
  extendNote,
  insertClip,
  roomAfter,
  sliceBeat,
  splitNote,
  type NoteClip,
} from "./noteEdit";
import { BufferPlayer, ReviewAudio } from "./bufferPlayer";
import {
  approvedSettledForRows,
  approvedTimesForRows,
  buildTimingRows,
  formatTimeExact,
  parseApprovedMeta,
  parseTimeInput,
} from "./lrcTiming";

// USKMaker - Fase 4: tela de revisão manual do alinhamento (estilo Yass).
//
// Carrega o song_data.json de um pacote gerado e mostra as notas numa
// timeline (x = tempo, y = pitch) sobre a waveform do áudio. O usuário
// ajusta timing/pitch/texto/quebras de frase e salva - o Rust regrava o
// JSON e regenera o .txt pelo mesmo rust-core de sempre.
//
// Decisões de implementação:
// - Canvas imperativo com estado de viewport em refs (não useState): pan,
//   zoom e playhead redesenham dezenas de vezes por segundo; passar isso
//   pelo ciclo de render do React deixaria a interação visivelmente presa.
//   O React cuida só do "chrome" (toolbar, inspetor, mensagens).
// - O áudio é lido uma vez pelo asset protocol do Tauri (convertFileSrc),
//   decodificado com Web Audio e tocado desse buffer (bufferPlayer.ts) - o
//   relógio do <audio> no Linux erra 1-2 s. Sem cópia de arquivo, sem base64.
// - A waveform é decodificada com Web Audio API uma única vez por arquivo
//   e reduzida a "peaks" (máximo absoluto por bucket) - desenhar as
//   amostras cruas a cada frame seria inviável.
// - Undo/redo por snapshot JSON da música inteira (barato: poucas centenas
//   de notas) - um snapshot por gesto (drag inteiro = 1 undo, não 1 por px).

interface USNote {
  start_beat: number;
  duration_beats: number;
  pitch: number;
  text: string;
  note_type: string; // ":" normal | "*" golden | "F" freestyle
  // Proveniência do timing (align.py): "anchor" | "fuzzy" | "realign" |
  // "lrc" | "interpolated" | "ctc" | "ctc_low". Ausente em pacotes gerados
  // antes desse campo existir.
  source?: string | null;
  // Confiança fonética medida (WordTiming.score em align.py), herdada da
  // palavra de origem. Ausente em pacotes gerados antes desse campo existir.
  score?: number | null;
}

// Cor de preenchimento por proveniência do timing - o olho do revisor deve
// ir direto para o laranja ("interpolated" = timestamp estimado, não medido
// no áudio). Golden/freestyle têm prioridade sobre a proveniência (são
// informação de jogo, não de confiança).
const SOURCE_COLORS: Record<string, string> = {
  anchor: "#3d6fd6", // medido: match exato com a transcrição
  fuzzy: "#2f9e8f", // medido: match aproximado de grafia
  realign: "#7a5cd6", // medido: 2º passe de forced alignment na janela
  lrc: "#c05a9e", // semi-medido: início de linha da letra sincronizada (LRCLIB)
  interpolated: "#d6802f", // ESTIMADO: interpolação entre vizinhas - revisar!
  ctc: "#3d6fd6", // medido: letra inteira alinhada de uma vez (ctc_align.py)
  confirmed: "#3fa34d", // conferida pelo usuário na revisão (tecla K): deixa de ser suspeita
  // "ctc_low" não tem cor própria: é o vermelho de LOW_CONFIDENCE_COLOR (ver
  // isLowConfidenceAnchor) - mesma falha, "medido mas suspeito".
};
const DEFAULT_NOTE_COLOR = "#3d6fd6";

// Nota MEDIDA (source != interpolated) mas com score fonético baixo - um
// match que existe, mas é suspeito (ex.: casou com o evento acústico
// errado quando vocal de apoio sobrepõe o lead). Cor própria: "nunca medido"
// (laranja, acima) e "medido mas suspeito" (aqui) são falhas diferentes -
// vale a pena o revisor distinguir uma da outra.
const LOW_CONFIDENCE_COLOR = "#d64f4f";
// Conservador de propósito: o próprio align.py documenta que vogais
// cantadas esticadas/vibrato derrubam o score do whisperx mesmo quando o
// timing está correto (score 0.00-0.35 é normal ali). Um threshold baixo
// mira abaixo do "normal-mas-correto" e ainda assim pega mais casos da
// região corrompida do que teria visibilidade nenhuma.
const LOW_SCORE_ANCHOR_THRESHOLD = 0.15;

function isLowConfidenceAnchor(n: USNote): boolean {
  if (n.note_type === "F") return false; // já sinalizado por outro caminho (freestyle)
  if (n.source == null || n.source === "interpolated" || n.source === "confirmed") return false; // "interpolated" já tem cor; "confirmed" o usuário conferiu
  // Alinhamento CTC: a confiança é julgada por LINHA no sidecar (ctc_align.
  // LOW_LINE_SCORE) - o score por palavra dele não é o score fonético do
  // whisperx, e o limiar acima marcaria nota boa demais.
  if (n.source === "ctc_low") return true;
  if (n.source === "ctc") return false;
  return typeof n.score === "number" && n.score < LOW_SCORE_ANCHOR_THRESHOLD;
}

// Nota desenhada em vermelho/laranja: timing incerto. É o critério das
// "linhas suspeitas" da toolbar (suspectLines.ts).
function isSuspectNote(n: USNote): boolean {
  return n.note_type !== "F" && (isLowConfidenceAnchor(n) || n.source === "interpolated");
}

// Salto de pitch isolado que NÃO é múltiplo de oitava (issue #7): o
// extrator de pitch (SwiftF0) às vezes trava com alta confiança na
// harmonia de apoio em vez da voz principal - descoberto medindo contra
// charts de referência (ex.: harmonia uma quinta/7 semitons acima). Nenhum
// sinal barato (variância dentro da nota, cobertura, confiança média)
// discriminou isso de forma confiável pra corrigir automaticamente sem
// gastar GPU em toda música (medido: 3 sinais testados, nenhum funcionou -
// ver issue #7). `snap_octave_outliers` (build_song.py) já corrige saltos
// de OITAVA (12/24 semitons); isto pega o que sobra - mesmo padrão
// (comparar com as DUAS vizinhas imediatas), só que sinalizando pro
// usuário revisar em vez de tentar adivinhar a correção.
const PITCH_JUMP_THRESHOLD = 5; // semitons - o caso real medido é 7 (quinta)
const PITCH_NEIGHBOR_AGREE_THRESHOLD = 3; // vizinhas têm que concordar entre si

function isPitchOutlier(notes: USNote[], i: number): boolean {
  if (i <= 0 || i >= notes.length - 1) return false;
  const n = notes[i];
  if (n.note_type === "F") return false; // freestyle não tem pitch significativo
  const prev = notes[i - 1];
  const next = notes[i + 1];
  if (prev.note_type === "F" || next.note_type === "F") return false;
  const devPrev = Math.abs(n.pitch - prev.pitch);
  const devNext = Math.abs(n.pitch - next.pitch);
  const neighborsAgree = Math.abs(prev.pitch - next.pitch) <= PITCH_NEIGHBOR_AGREE_THRESHOLD;
  return devPrev >= PITCH_JUMP_THRESHOLD && devNext >= PITCH_JUMP_THRESHOLD && neighborsAgree;
}

interface USSong {
  title: string;
  artist: string;
  mp3_filename: string;
  bpm: number;
  gap_ms: number;
  version: string;
  genre: string | null;
  year: number | null;
  language: string | null;
  cover_filename: string | null;
  video_filename: string | null;
  background_filename: string | null;
  audio_url?: string | null;
  video_url?: string | null;
  cover_url?: string | null;
  video_gap?: number | null;
  preview_start?: number | null;
  medley_start_beat?: number | null;
  medley_end_beat?: number | null;
  vocals_filename?: string | null;
  instrumental_filename?: string | null;
  tags?: string | null;
  creator: string;
  notes: USNote[];
  phrase_breaks_after_index: number[];
}

interface ReviewData {
  song: USSong;
  audioPath: string | null;
  vocalsPath: string | null;
  outDir: string;
  /** Raw _synced_lyrics.lrc of the package, when the package still has one. */
  syncedLyrics: string | null;
  /** Link this package was generated from, when it can still be recovered. */
  sourceUrl: string | null;
}

interface SaveResult {
  txtPath: string;
  warnings: string[];
}

interface Props {
  outDir: string;
  onClose: () => void;
  /**
   * Sends this song's details back to the main form so it can be generated
   * again without hunting for the link and retyping the name. Optional: the
   * review screen also opens from places where there is no form to fill.
   */
  onSendToForm?: (details: {
    artist: string;
    title: string;
    sourceUrl: string | null;
  }) => void;
}

// ---- conversões beat <-> segundos (fórmula oficial do UltraStar:
// tempo_real = gap + beat * 60 / (BPM * 4); o jogo multiplica o BPM da tag
// por 4 internamente) ----
function beatDuration(song: USSong): number {
  return 60 / (song.bpm * 4);
}
function beatToSec(song: USSong, beat: number): number {
  return song.gap_ms / 1000 + beat * beatDuration(song);
}
/** Reduz um AudioBuffer a `buckets` picos (máximo absoluto por janela). */
function computePeaks(buffer: AudioBuffer, buckets: number): Float32Array {
  const data = buffer.getChannelData(0);
  const peaks = new Float32Array(buckets);
  const samplesPerBucket = Math.max(1, Math.floor(data.length / buckets));
  for (let b = 0; b < buckets; b++) {
    let max = 0;
    const start = b * samplesPerBucket;
    const end = Math.min(data.length, start + samplesPerBucket);
    for (let i = start; i < end; i++) {
      const v = Math.abs(data[i]);
      if (v > max) max = v;
    }
    peaks[b] = max;
  }
  return peaks;
}

// Layout vertical do canvas (px, coordenadas lógicas pré-devicePixelRatio)
const RULER_H = 24;
const WAVE_H = 72;
const NOTE_EDGE_PX = 6; // zona de "pegar a borda" para redimensionar
const MIN_PX_PER_SEC = 8;
const MAX_PX_PER_SEC = 800;

interface PitchScale {
  laneTop: number;
  laneH: number;
  pMin: number;
  pMax: number;
  semitoneH: number;
  yOfPitch: (p: number) => number;
}

function computePitchScale(notes: USNote[], canvasH: number): PitchScale {
  const laneTop = RULER_H + WAVE_H + 6;
  const laneH = canvasH - laneTop - 4;
  let pMin = Infinity;
  let pMax = -Infinity;
  for (const n of notes) {
    if (n.pitch < pMin) pMin = n.pitch;
    if (n.pitch > pMax) pMax = n.pitch;
  }
  if (!isFinite(pMin)) {
    pMin = 0;
    pMax = 12;
  }
  pMin -= 2;
  pMax += 2;
  if (pMax - pMin < 12) pMax = pMin + 12;
  const semitoneH = laneH / (pMax - pMin + 1);
  return {
    laneTop,
    laneH,
    pMin,
    pMax,
    semitoneH,
    yOfPitch: (p: number) => laneTop + (pMax - p) * semitoneH,
  };
}

// Pitch do UltraStar é relativo ao C4 (dó central): pitch 0 = C4 = MIDI 60.
const NOTE_NAMES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];
function pitchName(pitch: number): string {
  const midi = pitch + 60;
  const name = NOTE_NAMES[((midi % 12) + 12) % 12];
  const octave = Math.floor(midi / 12) - 1;
  return `${name}${octave}`;
}

const MAJOR_SCALE_SEMITONES = [0, 2, 4, 5, 7, 9, 11];
const MINOR_SCALE_SEMITONES = [0, 2, 3, 5, 7, 8, 10];
const KRUMHANSL_MAJOR = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88];
const KRUMHANSL_MINOR = [6.33, 2.68, 3.52, 5.38, 2.60, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17];

const ALL_MUSICAL_KEYS: string[] = [
  ...NOTE_NAMES.map((n) => `${n} major`),
  ...NOTE_NAMES.map((n) => `${n} minor`),
];

function extractKeyFromTags(tags?: string | null): string | null {
  if (!tags) return null;
  const m = tags.match(/key:\s*([A-G]#?\s+(?:major|minor))/i);
  if (!m) return null;
  const parts = m[1].trim().split(/\s+/);
  return `${parts[0].toUpperCase()} ${parts[1].toLowerCase()}`;
}

function pearson12(a: number[], b: number[]): number {
  const meanA = a.reduce((s, v) => s + v, 0) / 12;
  const meanB = b.reduce((s, v) => s + v, 0) / 12;
  let num = 0;
  let denA = 0;
  let denB = 0;
  for (let i = 0; i < 12; i++) {
    const da = a[i] - meanA;
    const db = b[i] - meanB;
    num += da * db;
    denA += da * da;
    denB += db * db;
  }
  const den = Math.sqrt(denA * denB);
  return den > 1e-9 ? num / den : -2;
}

function detectKeyFromNotes(notes: USNote[]): string {
  const hist = new Array(12).fill(0);
  for (const n of notes) {
    if (n.note_type === "F") continue;
    const pc = ((n.pitch % 12) + 12) % 12;
    hist[pc] += Math.max(1, n.duration_beats);
  }
  const total = hist.reduce((s, v) => s + v, 0);
  if (total <= 0) return "C major";

  let bestCorr = -2;
  let bestKey = "C major";
  for (let shift = 0; shift < 12; shift++) {
    const maj = KRUMHANSL_MAJOR.map((_, i) => KRUMHANSL_MAJOR[((i - shift) % 12 + 12) % 12]);
    const min = KRUMHANSL_MINOR.map((_, i) => KRUMHANSL_MINOR[((i - shift) % 12 + 12) % 12]);
    const cMaj = pearson12(hist, maj);
    if (cMaj > bestCorr) {
      bestCorr = cMaj;
      bestKey = `${NOTE_NAMES[shift]} major`;
    }
    const cMin = pearson12(hist, min);
    if (cMin > bestCorr) {
      bestCorr = cMin;
      bestKey = `${NOTE_NAMES[shift]} minor`;
    }
  }
  return bestKey;
}

function quantizePitchToKey(pitch: number, keyStr: string, neighborPitch: number | null): number {
  const parts = keyStr.trim().split(/\s+/);
  if (parts.length < 2) return pitch;
  const rootIdx = NOTE_NAMES.indexOf(parts[0].toUpperCase());
  const mode = parts[1].toLowerCase();
  if (rootIdx < 0 || (mode !== "major" && mode !== "minor")) return pitch;

  const scale = mode === "major" ? MAJOR_SCALE_SEMITONES : MINOR_SCALE_SEMITONES;
  const allowed = new Set(scale.map((iv) => (rootIdx + iv) % 12));
  const pc = ((pitch % 12) + 12) % 12;
  if (allowed.has(pc)) return pitch;

  const cands = [pitch - 1, pitch + 1].filter((c) => allowed.has(((c % 12) + 12) % 12));
  if (cands.length === 0) return pitch;
  if (cands.length === 1 || neighborPitch === null) return cands[0];
  return Math.abs(cands[0] - neighborPitch) <= Math.abs(cands[1] - neighborPitch)
    ? cands[0]
    : cands[1];
}

// Um "verso" = trecho entre quebras de frase; alimenta o painel lateral de
// navegação (clicar num verso pula a viewport e seleciona a 1ª nota dele).
interface Verse {
  firstNote: number;
  text: string;
  time: number; // segundos do início do verso
}

function deriveVerses(song: USSong, noTextFallback: string): Verse[] {
  const breaks = new Set(song.phrase_breaks_after_index);
  const verses: Verse[] = [];
  let start = 0;
  for (let i = 0; i < song.notes.length; i++) {
    if (breaks.has(i) || i === song.notes.length - 1) {
      const text = song.notes
        .slice(start, i + 1)
        .map((n) => n.text.replace(/~/g, ""))
        .join("")
        .replace(/\s+/g, " ")
        .trim();
      verses.push({
        firstNote: start,
        text: text || noTextFallback,
        time: beatToSec(song, song.notes[start].start_beat),
      });
      start = i + 1;
    }
  }
  return verses;
}

type DragMode =
  | { kind: "none" }
  | { kind: "seek" }
  | { kind: "pan"; startX: number; viewStart0: number }
  | { kind: "move"; noteIdx: number; startX: number; startY: number; beat0: number; pitch0: number; lastPitch?: number }
  | { kind: "resize"; noteIdx: number; startX: number; dur0: number }
  // Move em BLOCO: várias notas selecionadas, todas somam o MESMO delta de
  // tempo/pitch (não recalcula posição relativa entre elas) - 1 undo pro
  // gesto inteiro (issue #11, pedido de usuário: música com trecho inteiro
  // deslocado, sem jeito de mover tudo de uma vez).
  | { kind: "moveGroup"; noteIdxs: number[]; startX: number; startY: number; beats0: number[]; pitches0: number[]; lastDPitch?: number }
  // Retângulo de seleção (Shift+arraste no fundo do piano roll).
  | { kind: "rubberband"; startX: number; startY: number; curX: number; curY: number };

// Volumes da Revisão (0-100), lembrados entre sessões. localStorage pode
// faltar ou falhar (WebView restrito): aí vale o padrão.
const KEYS_VOLUME_KEY = "uskmaker-review-keys-volume";
// conexão automática do teclado MIDI (Windows): ligada até o usuário desligar no botão
const MIDI_AUTO_KEY = "uskmaker-review-midi-auto";
function readMidiAuto(): boolean {
  try {
    return localStorage.getItem(MIDI_AUTO_KEY) !== "0";
  } catch {
    return true;
  }
}
function storeMidiAuto(on: boolean): void {
  try {
    localStorage.setItem(MIDI_AUTO_KEY, on ? "1" : "0");
  } catch {
    /* sem armazenamento: só não lembra */
  }
}
const CLICK_VOLUME_KEY = "uskmaker-review-click-volume";
function readStoredVolume(key: string, fallback: number): number {
  try {
    const v = Number(localStorage.getItem(key));
    return localStorage.getItem(key) !== null && isFinite(v) ? Math.min(100, Math.max(0, v)) : fallback;
  } catch {
    return fallback;
  }
}
function storeVolume(key: string, v: number): void {
  try {
    localStorage.setItem(key, String(v));
  } catch {
    /* sem armazenamento: só não lembra */
  }
}

/**
 * Controle de volume da barra: ícone (clique = mudo / volta ao volume
 * anterior), nome e slider. 0 = desligado. Solta o foco ao largar o slider,
 * senão Espaço e os atalhos ficariam presos nele (o teclado ignora INPUT).
 */
function VolumeControl(props: {
  label: string;
  icon: string;
  title: string;
  muteTitle: string;
  value: number;
  onChange: (v: number) => void;
  onToggle?: () => void;
  accent: string;
}) {
  const { label, icon, title, muteTitle, value, onChange, onToggle, accent } = props;
  const lastRef = useRef(value > 0 ? value : 70);
  if (value > 0) lastRef.current = value;
  const on = value > 0;
  return (
    <span
      className={`vol-control${on ? " on" : ""}`}
      title={title}
      style={{ "--vol-accent": accent } as React.CSSProperties}
    >
      <button
        type="button"
        className="vol-mute"
        title={muteTitle}
        aria-pressed={on}
        onClick={() => (onToggle ? onToggle() : onChange(on ? 0 : lastRef.current))}
      >
        {on ? icon : "🔇"}
      </button>
      <span className="vol-label">{label}</span>
      <input
        type="range"
        min={0}
        max={100}
        step={5}
        value={value}
        aria-label={label}
        onChange={(e) => onChange(Number(e.target.value))}
        onPointerUp={(e) => e.currentTarget.blur()}
      />
      <span className="vol-value">{value}</span>
    </span>
  );
}

/** MIME do áudio do pacote, para a blob: URL do player (ogg/mp3/wav/m4a). */
function audioMimeType(path: string): string {
  const ext = path.split(".").pop()?.toLowerCase() ?? "";
  const types: Record<string, string> = { ogg: "audio/ogg", mp3: "audio/mpeg", wav: "audio/wav", m4a: "audio/mp4", flac: "audio/flac" };
  return types[ext] ?? "audio/mpeg";
}

export default function ReviewScreen({ outDir, onClose, onSendToForm }: Props) {
  const { t, lang } = useI18n();
  const [song, setSong] = useState<USSong | null>(null);
  const [audioPath, setAudioPath] = useState<string | null>(null);
  const [vocalsPath, setVocalsPath] = useState<string | null>(null);
  // Lyric timing table: the package's original .lrc, whether the panel is
  // open, and the times the user typed (kept here so closing the panel does
  // not throw the typing away).
  const [syncedLyrics, setSyncedLyrics] = useState<string | null>(null);
  const [sourceUrl, setSourceUrl] = useState<string | null>(null);
  const [showTiming, setShowTiming] = useState(false);
  const [lyricFixes, setLyricFixes] = useState<Record<number, string>>({});
  // Linhas já resolvidas pelo usuário (índice da linha no .lrc): tempo
  // digitado, ou ouvida e marcada como certa. Param de ser cobradas.
  const [settledLines, setSettledLines] = useState<Set<number>>(new Set());
  // Versão aprovada desta música na biblioteca (%LOCALAPPDATA%\USKMaker\
  // approved-lyrics), se já existir - null = ainda não aprovada.
  const [approvedText, setApprovedText] = useState<string | null>(null);
  const [approvedPath, setApprovedPath] = useState<string | null>(null);
  const [savingApproved, setSavingApproved] = useState(false);
  const [approvedError, setApprovedError] = useState<string | null>(null);
  const [audioChoice, setAudioChoice] = useState<"mix" | "vocals">("mix");
  const [selected, setSelected] = useState<number | null>(null);
  // Seleção múltipla (issue #11): size<=1 = comportamento de sempre (inspector
  // de uma nota); size>=2 = grupo real - inspector vira resumo, arrastar
  // qualquer nota do grupo move todas juntas.
  const [multiSelected, setMultiSelected] = useState<Set<number>>(new Set());
  const [error, setError] = useState<string | null>(null);
  // Erro de uma AÇÃO (Salvar, Refazer vídeo) - separado de `error` de
  // propósito. `error` troca a tela inteira pela caixa de erro, o que é
  // certo quando o pacote nem carregou; numa falha ao SALVAR isso sumia com
  // o editor e com todas as alterações não salvas (achado na revisão do
  // projeto, 24/09/2026). Este aqui aparece como aviso, com o editor intacto.
  const [actionError, setActionError] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [warnings, setWarnings] = useState<string[]>([]);
  const [dirty, setDirty] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [saving, setSaving] = useState(false);
  const [regenerating, setRegenerating] = useState(false);
  const [repitching, setRepitching] = useState(false);
  // Âncoras manuais (C6): linha (índice do verso) -> início certo em segundos.
  // Valem só para a estrutura de linhas em que foram marcadas (ver o efeito
  // que as limpa) e somem depois de "Realinhar com âncoras".
  const [anchors, setAnchors] = useState<Record<number, number>>({});
  const anchorsRef = useRef(anchors);
  anchorsRef.current = anchors;
  const [realigning, setRealigning] = useState(false);
  const [vocalScore, setVocalScore] = useState<{ simple: number; accurate: number } | null>(null);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const minimapRef = useRef<HTMLCanvasElement | null>(null);
  // Player atual: o BufferPlayer (Web Audio), ou um <audio> de reserva se a
  // decodificação falhar - os dois atendem à mesma interface ReviewAudio.
  const audioRef = useRef<ReviewAudio | null>(null);
  const playerRef = useRef<BufferPlayer | null>(null);
  const [activeVerse, setActiveVerse] = useState(0);
  const activeVerseRef = useRef(0);

  // Estado imperativo do editor (ver nota no topo do arquivo).
  const songRef = useRef<USSong | null>(null);
  const selectedRef = useRef<number | null>(null);
  const multiSelectedRef = useRef<Set<number>>(new Set());
  const viewRef = useRef({ start: 0, pxPerSec: 80 });
  const peaksRef = useRef<{ peaks: Float32Array; duration: number } | null>(null);
  const dragRef = useRef<DragMode>({ kind: "none" });
  const dragMovedRef = useRef(false);
  const playUntilRef = useRef<number | null>(null);
  const historyRef = useRef<string[]>([]);
  const redoRef = useRef<string[]>([]);
  const rafRef = useRef<number>(0);
  const pianoRollRef = useRef<HTMLCanvasElement | null>(null);
  const pianoAudioRef = useRef<AudioContext | null>(null);

  // Sing-along: microfone ligado é por-sessão, não persiste (pedir permissão
  // sozinho ao reabrir a tela seria intrusivo). micTrailRef guarda os últimos
  // ~5s de {tempo, pitch} amostrados do mic, pra desenhar o rastro em draw().
  const [micEnabled, setMicEnabled] = useState(false);
  const micEnabledRef = useRef(false);
  const [micError, setMicError] = useState<string | null>(null);
  const micStreamRef = useRef<MediaStream | null>(null);
  const micAnalyserRef = useRef<AnalyserNode | null>(null);
  const micDetectorRef = useRef<PitchDetector<Float32Array> | null>(null);
  const micTrailRef = useRef<MicSample[]>([]);
  // WebView sem getUserMedia (ex.: webkit2gtk no Linux, que nega mídia por
  // padrão): o botão some em vez de falhar ao clicar.
  const micSupported = typeof navigator !== "undefined" && !!navigator.mediaDevices?.getUserMedia;

  const [synthEnabled, setSynthEnabled] = useState(false);
  const synthEnabledRef = useRef(false);
  const synthNodesRef = useRef<{ osc: OscillatorNode; gain: GainNode } | null>(null);
  const activeSynthPitchRef = useRef<number | null>(null);

  // Teclado MIDI (midiKeyboard.ts): ouvir as teclas por cima da música e
  // gravar o pitch das notas tocando junto. Por sessão, como o microfone -
  // pedir acesso ao MIDI sozinho ao reabrir a tela seria intrusivo.
  const midiAvailable = midiSupported();
  const [midiEnabled, setMidiEnabled] = useState(false);
  const [midiDevices, setMidiDevices] = useState<string[]>([]);
  const [midiError, setMidiError] = useState<string | null>(null);
  // volumes (0-100, 0 = mudo), lembrados entre sessões
  const [keysVolume, setKeysVolumeState] = useState(() => readStoredVolume(KEYS_VOLUME_KEY, 70));
  const keysVolumeRef = useRef(keysVolume);
  const [recording, setRecording] = useState(false);
  const recordingRef = useRef(false);
  const [heldLabel, setHeldLabel] = useState<string | null>(null);
  // teclas acesas no teclado horizontal (MIDI + mouse)
  const [pressedKeys, setPressedKeys] = useState<readonly number[]>([]);
  const heldKeysRef = useRef(new HeldKeys());
  const keySynthRef = useRef<KeySynth | null>(null);
  const recorderRef = useRef(new PitchRecorder());

  // Edição estilo DAW (noteEdit.ts): ferramenta de corte (S), Ctrl+E corta no
  // playhead, Ctrl+C/X/V e Ctrl+D. A área de transferência é só da tela.
  const [sliceMode, setSliceMode] = useState(false);
  const sliceModeRef = useRef(false);
  const sliceHoverRef = useRef<{ idx: number; beat: number } | null>(null);
  const clipboardRef = useRef<NoteClip<USNote> | null>(null);
  // as ações ficam em refs porque o mouse e o teclado chamam a versão atual
  const sliceAtRef = useRef<(idx: number, beat: number) => void>(() => {});
  const hoverCursorRef = useRef<(canvas: HTMLCanvasElement, s: USSong | null, mx: number, my: number) => void>(
    () => {}
  );
  const tRef = useRef(t);
  tRef.current = t;
  // um undo por passe de gravação (play -> pausa), não um por nota; qualquer
  // outro snapshot/undo/redo no meio do passe zera a marca (pushHistory, undo,
  // redo), e a próxima nota gravada abre um undo novo em vez de se misturar
  const recordUndoTakenRef = useRef(false);
  const midiCleanupRef = useRef<(() => void) | null>(null);
  // conexão MIDI em andamento: auto-conexão + clique (ou o StrictMode do
  // `tauri dev`) abririam duas vezes e o 1º par de listeners vazaria
  const midiConnectingRef = useRef(false);
  const midiMountedRef = useRef(true);
  // Clique do metrônomo: agendado no relógio do BufferPlayer, um pouco à frente
  const [clickVolume, setClickVolumeState] = useState(() => readStoredVolume(CLICK_VOLUME_KEY, 0));
  const clickVolumeRef = useRef(clickVolume);
  // o T liga/desliga o clique: volta para o último volume usado
  const lastClickVolumeRef = useRef(clickVolume > 0 ? clickVolume : 60);
  const decodedRef = useRef<AudioBuffer | null>(null);
  const clickGridRef = useRef<{ bpm: number; period: number; phase: number } | null>(null);
  const clickScheduledUntilRef = useRef<number | null>(null);
  const clickLastFrameRef = useRef<number | null>(null);
  const scheduledClicksRef = useRef<OscillatorNode[]>([]);

  const PIANO_ROLL_W = 92;

  // Fecha o AudioContext do piano roll ao desmontar - sem isso, cada vez que
  // a tela de revisão abre/fecha na mesma sessão sobra um contexto de áudio
  // vivo (o navegador tem teto de contextos simultâneos). Para o microfone
  // também: fechar só o AudioContext NÃO libera o hardware - sem parar as
  // tracks, o indicador de gravação do navegador fica aceso.
  useEffect(() => {
    return () => {
      micStreamRef.current?.getTracks().forEach((t) => t.stop());
      midiCleanupRef.current?.();
      keySynthRef.current?.allOff();
      try {
        synthNodesRef.current?.osc.stop();
        synthNodesRef.current?.osc.disconnect();
      } catch {}
      pianoAudioRef.current?.close();
    };
  }, []);

  songRef.current = song;
  selectedRef.current = selected;
  multiSelectedRef.current = multiSelected;
  micEnabledRef.current = micEnabled;
  synthEnabledRef.current = synthEnabled;
  keysVolumeRef.current = keysVolume;
  recordingRef.current = recording;
  clickVolumeRef.current = clickVolume;

  // Busca a versão aprovada assim que artista/título são conhecidos. Não
  // achar é o caso normal (a maioria das músicas nunca foi conferida), então
  // erro aqui só apaga o estado - nunca atrapalha a revisão.
  useEffect(() => {
    if (!song) return;
    let cancelled = false;
    (async () => {
      try {
        const text = await invoke<string | null>("load_approved_lyrics", {
          artist: song.artist,
          title: song.title,
          lang,
        });
        if (!cancelled) setApprovedText(text ?? null);
      } catch {
        if (!cancelled) setApprovedText(null);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [song?.artist, song?.title, lang]);

  // ---------------------------------------------------------------- carga
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const data = await invoke<ReviewData>("load_song", { outDir, lang });
        if (cancelled) return;
        setSong(data.song);
        setAudioPath(data.audioPath);
        setVocalsPath(data.vocalsPath);
        setSyncedLyrics(data.syncedLyrics ?? null);
        setSourceUrl(data.sourceUrl ?? null);
        if (!data.audioPath && data.vocalsPath) setAudioChoice("vocals");
        // enquadra o início da música (primeira nota - 1s)
        if (data.song.notes.length > 0) {
          viewRef.current.start = Math.max(0, beatToSec(data.song, data.song.notes[0].start_beat) - 1);
        }
      } catch (err) {
        if (!cancelled) setError(typeof err === "string" ? err : t("revLoadError"));
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [outDir]);

  // ------------------------------------------------------- áudio + peaks
  const currentAudioFile = audioChoice === "vocals" && vocalsPath ? vocalsPath : audioPath;

  // Player de Web Audio, um por tela (ver bufferPlayer.ts). Declarado ANTES
  // do efeito de carga abaixo: os efeitos rodam na ordem em que aparecem.
  useEffect(() => {
    const player = new BufferPlayer(new AudioContext(), setPlaying);
    playerRef.current = player;
    audioRef.current = player;
    return () => {
      player.dispose();
      playerRef.current = null;
      if (audioRef.current === player) audioRef.current = null;
    };
  }, []);

  useEffect(() => {
    if (!currentAudioFile) return;
    const player = playerRef.current;
    if (!player) return;

    // O arquivo é lido UMA vez pelo asset protocol, decodificado uma vez, e o
    // buffer serve à waveform E ao playback (BufferPlayer). Duas armadilhas do
    // Linux (WebKitGTK/GStreamer), achadas em 29/09/2026: o <audio> não faz
    // streaming de esquema customizado (a revisão ficava muda), e mesmo tocando
    // de uma blob: URL o relógio dele erra 1-2 s - notas desenhadas fora do
    // canto. Se a decodificação falhar, cai para um <audio> como antes.
    let cancelled = false;
    let fallback: HTMLAudioElement | null = null;
    let objectUrl: string | null = null;
    (async () => {
      let buf: ArrayBuffer | null = null;
      try {
        const resp = await fetch(convertFileSrc(currentAudioFile));
        if (resp.ok) buf = await resp.arrayBuffer();
      } catch {
        buf = null;
      }
      if (cancelled) return;

      let decoded: AudioBuffer | null = null;
      if (buf) {
        try {
          // cópia: o decodeAudioData "desliga" o buffer, e a reserva ainda o usa
          decoded = await player.context.decodeAudioData(buf.slice(0));
        } catch {
          decoded = null;
        }
      }
      if (cancelled) return;

      if (decoded) {
        player.setBuffer(decoded);
        audioRef.current = player;
        decodedRef.current = decoded;
        clickGridRef.current = null; // fase do clique é recalculada sobre o novo áudio
        peaksRef.current = { peaks: computePeaks(decoded, 8000), duration: decoded.duration };
        draw();
        return;
      }

      // reserva: <audio> (toca, com o relógio impreciso do Linux) e sem waveform
      peaksRef.current = null;
      decodedRef.current = null;
      clickGridRef.current = null;
      const keepTime = audioRef.current?.currentTime ?? 0;
      audioRef.current?.pause();
      const el = new Audio();
      el.onplay = () => setPlaying(true);
      el.onpause = () => setPlaying(false);
      if (buf) {
        objectUrl = URL.createObjectURL(new Blob([buf], { type: audioMimeType(currentAudioFile) }));
        el.src = objectUrl;
      } else {
        el.src = convertFileSrc(currentAudioFile);
      }
      el.addEventListener("loadedmetadata", () => { el.currentTime = keepTime; }, { once: true });
      el.load();
      fallback = el;
      audioRef.current = el;
      draw();
    })();
    return () => {
      cancelled = true;
      if (fallback) {
        fallback.pause();
        fallback.removeAttribute("src");
        fallback.load();
        if (audioRef.current === fallback) audioRef.current = playerRef.current;
      }
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentAudioFile]);

  // --------------------------------------------------------- mutação/undo
  const pushHistory = useCallback(() => {
    const s = songRef.current;
    if (!s) return;
    historyRef.current.push(JSON.stringify(s));
    if (historyRef.current.length > 200) historyRef.current.shift();
    redoRef.current = [];
    recordUndoTakenRef.current = false;
  }, []);

  const mutate = useCallback(
    (fn: (draft: USSong) => void, snapshot = true) => {
      const s = songRef.current;
      if (!s) return;
      if (snapshot) pushHistory();
      const draft: USSong = JSON.parse(JSON.stringify(s));
      fn(draft);
      setSong(draft);
      songRef.current = draft;
      setDirty(true);
      setStatusMsg(null);
    },
    [pushHistory]
  );
  // o loop de animação (gravação MIDI) chama o mutate atual por aqui
  const mutateRef = useRef(mutate);
  mutateRef.current = mutate;

  const undo = useCallback(() => {
    const s = songRef.current;
    const prev = historyRef.current.pop();
    if (!s || !prev) return;
    redoRef.current.push(JSON.stringify(s));
    recordUndoTakenRef.current = false;
    const restored: USSong = JSON.parse(prev);
    setSong(restored);
    songRef.current = restored;
    setDirty(true);
    setSelected(null);
  }, []);

  const redo = useCallback(() => {
    const s = songRef.current;
    const next = redoRef.current.pop();
    if (!s || !next) return;
    historyRef.current.push(JSON.stringify(s));
    recordUndoTakenRef.current = false;
    const restored: USSong = JSON.parse(next);
    setSong(restored);
    songRef.current = restored;
    setDirty(true);
    setSelected(null);
  }, []);

  const playPianoPitch = useCallback((pitch: number, durationSec = 0.3) => {
    const AudioContextClass =
      window.AudioContext ||
      (
        window as typeof window & {
          webkitAudioContext?: typeof AudioContext;
        }
      ).webkitAudioContext;

    if (!AudioContextClass) return;

    if (!pianoAudioRef.current) {
      pianoAudioRef.current = new AudioContextClass();
    }

    const ctx = pianoAudioRef.current;

    if (ctx.state === "suspended") {
      void ctx.resume();
    }

    // UltraStar pitch 0 = C4 = MIDI 60.
    const midi = pitch + 60;
    const frequency = 440 * Math.pow(2, (midi - 69) / 12);

    const oscillator = ctx.createOscillator();
    const gain = ctx.createGain();

    oscillator.type = "triangle";
    oscillator.frequency.value = frequency;

    gain.gain.setValueAtTime(0.0001, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(
      0.5,
      ctx.currentTime + 0.01
    );
    gain.gain.exponentialRampToValueAtTime(
      0.0001,
      ctx.currentTime + durationSec
    );

    oscillator.connect(gain);
    gain.connect(ctx.destination);

    oscillator.start();
    oscillator.stop(ctx.currentTime + durationSec);
  }, []);

  // Contexto de áudio do piano roll (prévia de nota, microfone, teclas MIDI),
  // criado sob demanda - o mesmo para todos, ver o comentário do toggleMic.
  const ensurePianoAudio = useCallback((): AudioContext | null => {
    const AudioContextClass =
      window.AudioContext ||
      (
        window as typeof window & {
          webkitAudioContext?: typeof AudioContext;
        }
      ).webkitAudioContext;
    if (!AudioContextClass) return null;
    if (!pianoAudioRef.current) pianoAudioRef.current = new AudioContextClass();
    return pianoAudioRef.current;
  }, []);

  const toggleSynth = useCallback(() => {
    setSynthEnabled((prev) => {
      const next = !prev;
      synthEnabledRef.current = next;
      if (!next && synthNodesRef.current) {
        const { gain } = synthNodesRef.current;
        gain.gain.setTargetAtTime(0, gain.context.currentTime, 0.015);
        activeSynthPitchRef.current = null;
      }
      return next;
    });
  }, []);

  // Liga/desliga o microfone pro sing-along. Reusa o MESMO AudioContext do
  // piano roll (pianoAudioRef) em vez de criar um segundo - o navegador tem
  // teto de contextos simultâneos e não há motivo pra gastar dois. O node do
  // mic NÃO se conecta ao destino (ctx.destination) - só ao analyser -, senão
  // o áudio do microfone tocaria de volta no alto-falante.
  const toggleMic = useCallback(async () => {
    if (!micSupported) return; // atalho M num WebView sem getUserMedia
    if (micEnabled) {
      micStreamRef.current?.getTracks().forEach((t) => t.stop());
      micStreamRef.current = null;
      micAnalyserRef.current = null;
      micDetectorRef.current = null;
      micTrailRef.current = [];
      setMicEnabled(false);
      return;
    }

    setMicError(null);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });

      const AudioContextClass =
        window.AudioContext ||
        (
          window as typeof window & {
            webkitAudioContext?: typeof AudioContext;
          }
        ).webkitAudioContext;
      if (!AudioContextClass) throw new Error("AudioContext indisponível");
      if (!pianoAudioRef.current) {
        pianoAudioRef.current = new AudioContextClass();
      }
      const ctx = pianoAudioRef.current;
      if (ctx.state === "suspended") {
        void ctx.resume();
      }

      const source = ctx.createMediaStreamSource(stream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 2048;
      source.connect(analyser);

      micStreamRef.current = stream;
      micAnalyserRef.current = analyser;
      micDetectorRef.current = PitchDetector.forFloat32Array(analyser.fftSize);
      micTrailRef.current = [];
      setMicEnabled(true);
    } catch (e) {
      setMicError(t("micPermissionDenied"));
      console.error("getUserMedia falhou:", e);
    }
  }, [micEnabled, t]);

  // ------------------------------------------------------------- desenho
  const draw = useCallback(() => {
    const canvas = canvasRef.current;
    const s = songRef.current;
    if (!canvas || !s) return;
    const dpr = window.devicePixelRatio || 1;
    const w = canvas.clientWidth;
    const h = canvas.clientHeight;
    if (canvas.width !== w * dpr || canvas.height !== h * dpr) {
      canvas.width = w * dpr;
      canvas.height = h * dpr;
    }
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const { start, pxPerSec } = viewRef.current;
    const xOf = (t: number) => (t - start) * pxPerSec;
    const visibleEnd = start + w / pxPerSec;

    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = "#121218";
    ctx.fillRect(0, 0, w, h);

    // --- régua de tempo ---
    ctx.fillStyle = "#1b1b24";
    ctx.fillRect(0, 0, w, RULER_H);
    const tickStep = pxPerSec > 200 ? 0.5 : pxPerSec > 60 ? 1 : pxPerSec > 25 ? 5 : 10;
    ctx.font = "10px system-ui";
    ctx.textBaseline = "top";
    for (let t = Math.floor(start / tickStep) * tickStep; t <= visibleEnd; t += tickStep) {
      if (t < 0) continue;
      const x = xOf(t);
      ctx.strokeStyle = "#33333f";
      ctx.beginPath();
      ctx.moveTo(x, RULER_H - 6);
      ctx.lineTo(x, RULER_H);
      ctx.stroke();
      ctx.fillStyle = "#9a9aa8";
      const mm = Math.floor(t / 60);
      const ss = (t % 60).toFixed(tickStep < 1 ? 1 : 0).padStart(tickStep < 1 ? 4 : 2, "0");
      ctx.fillText(`${mm}:${ss}`, x + 3, 4);
    }

    // --- waveform ---
    const wave = peaksRef.current;
    if (wave) {
      const midY = RULER_H + WAVE_H / 2;
      ctx.fillStyle = "#2b3a55";
      const bucketsPerSec = wave.peaks.length / wave.duration;
      for (let x = 0; x < w; x++) {
        const t0 = start + x / pxPerSec;
        const t1 = start + (x + 1) / pxPerSec;
        if (t1 < 0 || t0 > wave.duration) continue;
        let max = 0;
        const b0 = Math.max(0, Math.floor(t0 * bucketsPerSec));
        const b1 = Math.min(wave.peaks.length - 1, Math.ceil(t1 * bucketsPerSec));
        for (let b = b0; b <= b1; b++) if (wave.peaks[b] > max) max = wave.peaks[b];
        const amp = max * (WAVE_H / 2 - 2);
        ctx.fillRect(x, midY - amp, 1, amp * 2 || 1);
      }
    } else {
      ctx.fillStyle = "#55556a";
      ctx.font = "11px system-ui";
      ctx.fillText("(decodificando waveform...)", 8, RULER_H + WAVE_H / 2 - 6);
    }

    // --- faixa de notas: escala de pitch ---
    const { laneTop, laneH, pMin, pMax, semitoneH, yOfPitch } = computePitchScale(s.notes, h);

    // ------------------------------------------------ piano roll
    const piano = pianoRollRef.current;

    if (piano) {
      const pw = piano.clientWidth;

      if (
        piano.width !== pw * dpr ||
        piano.height !== h * dpr
      ) {
        piano.width = pw * dpr;
        piano.height = h * dpr;
      }

      const pctx = piano.getContext("2d");

      if (pctx) {
        pctx.setTransform(dpr, 0, 0, dpr, 0, 0);

        pctx.clearRect(0, 0, pw, h);

        pctx.fillStyle = "#111118";
        pctx.fillRect(0, 0, pw, h);

        const selectedIndex = selectedRef.current;
        const heldPitches = new Set(heldKeysRef.current.all.map(midiToPitch));

        const selectedPitch =
          selectedIndex !== null &&
          selectedIndex >= 0 &&
          selectedIndex < s.notes.length
            ? s.notes[selectedIndex].pitch
            : null;

        // Header/ruler/waveform area.
        pctx.fillStyle = "#1b1b24";
        pctx.fillRect(0, 0, pw, laneTop);

        for (let p = Math.ceil(pMin); p <= pMax; p++) {
          const y = yOfPitch(p);

          const isBlack =
            [1, 3, 6, 8, 10].includes(
              ((p + 60) % 12 + 12) % 12
            );

          const isSelected = selectedPitch === p;
          // tecla segurada no teclado MIDI: verde, por cima da seleção
          const isHeld = heldPitches.has(p);

          // White/black piano key.
          if (isSelected || isHeld) {
            pctx.fillStyle = isHeld ? "#3ddc84" : "#ff8c00";
            pctx.fillRect(
              0,
              y,
              isBlack ? pw * 0.68 : pw,
              semitoneH
            );

            pctx.strokeStyle = isHeld ? "#1f8a4c" : "#bd5f00";
            pctx.lineWidth = 2;

            pctx.strokeRect(
              1,
              y + 1,
              (isBlack ? pw * 0.68 : pw) - 2,
              semitoneH - 2
            );
          } else {
            pctx.fillStyle = isBlack
              ? "#000000"
              : "#ffffff";
              pctx.fillRect(
                0,
                y,
                isBlack ? pw * 0.68 : pw,
                semitoneH
              );
          }

          pctx.fillRect(
            0,
            y,
            isBlack ? pw * 0.68 : pw,
            semitoneH
          );

          // Horizontal pitch boundary.
          pctx.strokeStyle = isBlack
            ? "#111118"
            : "#777";

          pctx.lineWidth = 1;

          pctx.beginPath();
          pctx.moveTo(0, y + 0.5);
          pctx.lineTo(pw, y + 0.5);
          pctx.stroke();

          // C notes get a stronger divider.
          if (((p + 60) % 12 + 12) % 12 === 0) {
            pctx.strokeStyle = "#d46b55";
            pctx.beginPath();
            pctx.moveTo(0, y + 0.5);
            pctx.lineTo(pw, y + 0.5);
            pctx.stroke();
          }

          // Note name.
          if (semitoneH >= 8) {
            pctx.fillStyle = isBlack
              ? "#ffffff"
              : "#222";

            pctx.font = "bold 14px system-ui";
            pctx.textBaseline = "middle";

            pctx.fillText(
              `${pitchName(p)} (${p})`,
              6,
              y + semitoneH / 2
            );
          }
        }

        // Divider between main editor and piano.
        pctx.fillStyle = "#555";
        pctx.fillRect(0, 0, 1, h);
      }
    }

    // linhas de grade de pitch (a cada 2 semitons, sutil)
    ctx.strokeStyle = "#1e1e28";
    for (let p = Math.ceil(pMin / 2) * 2; p <= pMax; p += 2) {
      const y = yOfPitch(p) + semitoneH / 2;
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(w, y);
      ctx.stroke();
    }

    // régua de pitch com nomes de nota (C4, D4...) na borda esquerda -
    // pitch numérico é abstrato; nome de nota é o vocabulário do músico.
    // Com pouco espaço vertical, mostra só os Dós (âncora de oitava).
    ctx.fillStyle = "rgba(18, 18, 24, 0.82)";
    ctx.fillRect(0, laneTop, 30, laneH);
    ctx.font = "9px ui-monospace, monospace";
    ctx.textBaseline = "middle";
    const labelEvery = semitoneH >= 11 ? 1 : semitoneH >= 6 ? 2 : 12;
    for (let p = Math.ceil(pMin); p <= pMax; p++) {
      const isC = ((p + 60) % 12 + 12) % 12 === 0;
      if (labelEvery === 12 ? !isC : p % labelEvery !== 0) continue;
      const y = yOfPitch(p) + semitoneH / 2;
      ctx.fillStyle = isC ? "#9a9aa8" : "#55556a";
      ctx.fillText(pitchName(p), 2, y);
    }

    // --- quebras de frase (linha tracejada no fim da nota marcada) ---
    ctx.strokeStyle = "#5a5a72";
    ctx.setLineDash([4, 4]);
    for (const idx of s.phrase_breaks_after_index) {
      const n = s.notes[idx];
      if (!n) continue;
      const t = beatToSec(s, n.start_beat + n.duration_beats);
      if (t < start || t > visibleEnd) continue;
      const x = xOf(t);
      ctx.beginPath();
      ctx.moveTo(x, RULER_H);
      ctx.lineTo(x, h);
      ctx.stroke();
    }
    ctx.setLineDash([]);

    // --- notas ---
    ctx.font = "11px system-ui";
    ctx.textBaseline = "middle";
    const sel = selectedRef.current;
    const group = multiSelectedRef.current;
    for (let i = 0; i < s.notes.length; i++) {
      const n = s.notes[i];
      const t0 = beatToSec(s, n.start_beat);
      const t1 = beatToSec(s, n.start_beat + n.duration_beats);
      if (t1 < start || t0 > visibleEnd) continue;
      const x = xOf(t0);
      const nw = Math.max(3, (t1 - t0) * pxPerSec);
      const y = yOfPitch(n.pitch);
      const nh = Math.max(8, semitoneH - 2);
      const isSel = i === sel || group.has(i);

      ctx.fillStyle =
        n.note_type === "F"
          ? "#4a4a58"
          : n.note_type === "*" || n.note_type === "G"
          ? "#c9a227"
          : isLowConfidenceAnchor(n) || isPitchOutlier(s.notes, i)
          ? LOW_CONFIDENCE_COLOR
          : SOURCE_COLORS[n.source ?? ""] ?? DEFAULT_NOTE_COLOR;
      ctx.beginPath();
      // Draw rap and golden rap notes squared
      if(n.note_type === "R" || n.note_type === "G") {
        ctx.rect(x,y, nw, nh);
      } else {
        ctx.roundRect(x, y, nw, nh, 3);
      }
      ctx.fill();

      if (isSel) {
        ctx.strokeStyle = "#ff9f43";
        ctx.lineWidth = 2;
        ctx.beginPath();
        if(n.note_type === "R" || n.note_type === "G") {
          ctx.rect(x - 1, y -1, nw + 2, nh + 2);
        } else {
          ctx.roundRect(x - 1, y - 1, nw + 2, nh + 2, 4);
        }

        ctx.stroke();
        ctx.lineWidth = 1;
      }

      // texto da sílaba: acima da nota, para não depender da largura dela
      ctx.fillStyle = isSel ? "#ffd9b0" : "#c9c9d6";
      ctx.fillText(n.text.trim(), x + 1, y - 8);
    }

    // --- retângulo de seleção (Shift+arraste no fundo, issue #11) ---
    if (dragRef.current.kind === "rubberband") {
      const rb = dragRef.current;
      const rx = Math.min(rb.startX, rb.curX);
      const ry = Math.min(rb.startY, rb.curY);
      const rw = Math.abs(rb.curX - rb.startX);
      const rh = Math.abs(rb.curY - rb.startY);
      ctx.fillStyle = "rgba(255, 159, 67, 0.15)";
      ctx.strokeStyle = "#ff9f43";
      ctx.lineWidth = 1;
      ctx.fillRect(rx, ry, rw, rh);
      ctx.strokeRect(rx, ry, rw, rh);
    }

    // --- ferramenta de corte: onde o clique vai cortar ---
    const sh = sliceHoverRef.current;
    if (sliceModeRef.current && sh && s.notes[sh.idx]) {
      const sx = xOf(beatToSec(s, sh.beat));
      const sy = yOfPitch(s.notes[sh.idx].pitch);
      ctx.save();
      ctx.strokeStyle = "#ffffff";
      ctx.lineWidth = 2;
      ctx.setLineDash([3, 2]);
      ctx.beginPath();
      ctx.moveTo(sx, sy - 5);
      ctx.lineTo(sx, sy + Math.max(8, semitoneH - 2) + 5);
      ctx.stroke();
      ctx.restore();
    }

    // --- teclado MIDI: faixa na altura da tecla que vale agora ---
    // (vermelha gravando, verde só tocando) - dá pra ver contra as notas se
    // a tecla é a mesma da nota sob o playhead.
    const heldNow = heldKeysRef.current.active;
    if (heldNow !== null) {
      const hp = midiToPitch(heldNow);
      if (hp >= pMin && hp <= pMax) {
        ctx.fillStyle = recordingRef.current ? "rgba(232, 85, 77, 0.2)" : "rgba(61, 220, 132, 0.16)";
        ctx.fillRect(0, yOfPitch(hp), w, semitoneH);
      }
    }

    // --- rastro do sing-along (mic), por cima das notas ---
    if (micEnabledRef.current && micTrailRef.current.length > 1) {
      ctx.strokeStyle = "#ff3fa4";
      ctx.lineWidth = 2;
      ctx.beginPath();
      micTrailRef.current.forEach((sample, i, arr) => {
        const mx = xOf(sample.t);
        const my = yOfPitch(sample.pitch);
        // pausa na voz = traçado interrompido, não uma reta entre duas notas
        if (i === 0 || sample.t - arr[i - 1].t > MIC_GAP_S) ctx.moveTo(mx, my);
        else ctx.lineTo(mx, my);
      });
      ctx.stroke();
    }

    // --- âncoras manuais (C6): linha tracejada verde no tempo marcado ---
    ctx.save();
    ctx.strokeStyle = SOURCE_COLORS.confirmed;
    ctx.fillStyle = SOURCE_COLORS.confirmed;
    ctx.setLineDash([4, 4]);
    ctx.font = "12px sans-serif";
    for (const t of Object.values(anchorsRef.current)) {
      const x = xOf(t);
      if (x < 0 || x > w) continue;
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, h);
      ctx.stroke();
      ctx.fillText("⚓", x + 3, 14);
    }
    ctx.restore();

    // --- playhead ---
    const audio = audioRef.current;
    if (audio && !isNaN(audio.currentTime)) {
      const x = xOf(audio.currentTime);
      if (x >= 0 && x <= w) {
        ctx.strokeStyle = "#e8554d";
        ctx.beginPath();
        ctx.moveTo(x, 0);
        ctx.lineTo(x, h);
        ctx.stroke();
      }
    }

    // --- minimapa: música inteira, notas como riscos, retângulo = viewport ---
    const mini = minimapRef.current;
    if (mini) {
      const mw = mini.clientWidth;
      const mh = mini.clientHeight;
      if (mini.width !== mw * dpr || mini.height !== mh * dpr) {
        mini.width = mw * dpr;
        mini.height = mh * dpr;
      }
      const mctx = mini.getContext("2d");
      if (mctx) {
        mctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        mctx.clearRect(0, 0, mw, mh);
        mctx.fillStyle = "#17171f";
        mctx.fillRect(0, 0, mw, mh);

        const lastNote = s.notes[s.notes.length - 1];
        const songEnd = Math.max(
          peaksRef.current?.duration ?? 0,
          lastNote ? beatToSec(s, lastNote.start_beat + lastNote.duration_beats) : 0,
          1
        );
        const mxOf = (t: number) => (t / songEnd) * mw;

        s.notes.forEach((n, i) => {
          const nx = mxOf(beatToSec(s, n.start_beat));
          if (n.source === "interpolated" || isLowConfidenceAnchor(n) || isPitchOutlier(s.notes, i)) {
            // notas estimadas ou suspeitas saltam aos olhos até no minimapa
            mctx.fillStyle = n.source === "interpolated" ? SOURCE_COLORS.interpolated : LOW_CONFIDENCE_COLOR;
            mctx.fillRect(nx, 2, 2, mh - 4);
          } else {
            mctx.fillStyle = "#3d6fd6";
            mctx.fillRect(nx, mh * 0.3, 1, mh * 0.4);
          }
        });

        // viewport atual
        const vx0 = mxOf(start);
        const vx1 = mxOf(visibleEnd);
        mctx.strokeStyle = "#9a9aa8";
        mctx.strokeRect(Math.max(0, vx0) + 0.5, 0.5, Math.max(4, vx1 - vx0), mh - 1);

        // playhead no minimapa
        if (audio && !isNaN(audio.currentTime)) {
          mctx.fillStyle = "#e8554d";
          mctx.fillRect(mxOf(audio.currentTime), 0, 1, mh);
        }
      }
    }
  }, []);

  // versos derivados (painel lateral de navegação)
  const verses = useMemo(() => (song ? deriveVerses(song, t("revNoText")) : []), [song, t]);

  // Linhas com ao menos uma nota incerta: o contador e o atalho L da toolbar
  // levam o revisor direto a elas.
  const suspect = useMemo(
    () =>
      song
        ? {
            lines: suspectLines(song.notes, song.phrase_breaks_after_index, isSuspectNote),
            total: countLines(song.notes.length, song.phrase_breaks_after_index),
          }
        : { lines: [], total: 0 },
    [song]
  );
  const suspectLinesRef = useRef<LineRange[]>([]);
  // Linha nova, apagada ou dividida muda o índice das linhas: âncora antiga
  // apontaria para outra linha, então some (desfazer também conta).
  const lineShape = song ? `${song.notes.length}|${song.phrase_breaks_after_index.join(",")}` : "";
  useEffect(() => setAnchors({}), [lineShape]);
  useEffect(() => draw(), [anchors, draw]);
  suspectLinesRef.current = suspect.lines;

  // Linhas da tabela "Tempos da letra": cada linha do .lrc do LRCLIB ao lado
  // do que a IA realmente mediu naquele verso. Só existe quando o pacote
  // ainda tem o _synced_lyrics.lrc.
  const timingRows = useMemo(() => {
    if (!song || !syncedLyrics) return [];
    return buildTimingRows(syncedLyrics, verses, song.notes, (beat) =>
      beatToSec(song, beat)
    );
  }, [song, syncedLyrics, verses]);
  const timingSuspectCount = useMemo(
    () => timingRows.filter((r) => r.suspect && !settledLines.has(r.lrcIndex)).length,
    [timingRows, settledLines]
  );

  const toggleSettled = useCallback((lrcIndex: number, value: boolean) => {
    setSettledLines((prev) => {
      const next = new Set(prev);
      if (value) next.add(lrcIndex);
      else next.delete(lrcIndex);
      return next;
    });
  }, []);

  // Digitar um tempo válido JÁ é uma decisão sobre a linha - não faz sentido
  // pedir para o usuário marcar a caixinha depois de corrigir o tempo.
  const handleCorrectionChange = useCallback((lrcIndex: number, raw: string) => {
    setLyricFixes((prev) => ({ ...prev, [lrcIndex]: raw }));
    if (parseTimeInput(raw) !== null) {
      setSettledLines((prev) => {
        if (prev.has(lrcIndex)) return prev;
        const next = new Set(prev);
        next.add(lrcIndex);
        return next;
      });
    }
  }, []);

  // Preenche a coluna "tempo correto" com o que já foi aprovado antes, só
  // onde o tempo aprovado DIFERE do .lrc do pacote - assim a tabela continua
  // sendo uma comparação, e o que o usuário digitou não se perde.
  useEffect(() => {
    if (!approvedText || timingRows.length === 0) return;
    const times = approvedTimesForRows(approvedText, timingRows);
    setLyricFixes((prev) => {
      const next = { ...prev };
      let changed = false;
      for (const row of timingRows) {
        const t = times[row.lrcIndex];
        if (t === undefined) continue;
        if (Math.abs(t - row.lrcTime) <= 0.05) continue;
        if (next[row.lrcIndex] !== undefined) continue;
        next[row.lrcIndex] = formatTimeExact(t);
        changed = true;
      }
      return changed ? next : prev;
    });
    setSettledLines((prev) => {
      const marks = approvedSettledForRows(approvedText, timingRows);
      if (marks.size === 0) return prev;
      const next = new Set(prev);
      let changed = false;
      marks.forEach((idx) => {
        if (!next.has(idx)) {
          next.add(idx);
          changed = true;
        }
      });
      return changed ? next : prev;
    });
  }, [approvedText, timingRows]);

  // Duração do áudio conferido quando a aprovação foi salva, se houver.
  const approvedAudioSeconds = useMemo(
    () => (approvedText ? parseApprovedMeta(approvedText).audioSeconds : null),
    [approvedText]
  );

  const handleSaveApproved = useCallback(async () => {
    const s0 = songRef.current;
    if (!s0 || timingRows.length === 0) return;
    setSavingApproved(true);
    setApprovedError(null);
    try {
      const lines = timingRows.map((r) => {
        const typed = parseTimeInput(lyricFixes[r.lrcIndex] ?? "");
        return { time: typed ?? r.lrcTime, text: r.lrcText };
      });
      // Posições DENTRO de `lines` (mesma ordem das linhas da tabela) - é
      // assim que o arquivo grava quais o usuário já resolveu.
      const settled = timingRows
        .map((r, i) => (settledLines.has(r.lrcIndex) ? i : -1))
        .filter((i) => i >= 0);
      const path = await invoke<string>("save_approved_lyrics", {
        artist: s0.artist,
        title: s0.title,
        lines,
        settled,
        audioSeconds: peaksRef.current?.duration ?? 0,
        lang,
      });
      setApprovedPath(path);
      // Relê o que acabou de ser gravado: o painel passa a mostrar o estado
      // real do arquivo, não uma suposição do que foi enviado.
      const text = await invoke<string | null>("load_approved_lyrics", {
        artist: s0.artist,
        title: s0.title,
        lang,
      });
      setApprovedText(text ?? null);
    } catch (err) {
      setApprovedError(typeof err === "string" ? err : t("ltSaveError"));
    } finally {
      setSavingApproved(false);
    }
  }, [timingRows, lyricFixes, settledLines, lang, t]);
  const versesRef = useRef<Verse[]>([]);
  versesRef.current = verses;

  const jumpToVerse = useCallback(
    (i: number) => {
      const v = versesRef.current[i];
      if (!v) return;
      setActiveVerse(i);
      activeVerseRef.current = i;
      setSelected(v.firstNote);
      selectedRef.current = v.firstNote;
      viewRef.current.start = Math.max(0, v.time - 1);
      draw();
    },
    [draw]
  );

  const onMinimapSeek = useCallback(
    (e: React.MouseEvent<HTMLCanvasElement>, requireButton: boolean) => {
      if (requireButton && e.buttons !== 1) return;
      const mini = minimapRef.current;
      const s = songRef.current;
      if (!mini || !s || s.notes.length === 0) return;
      const rect = mini.getBoundingClientRect();
      const frac = Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width));
      const last = s.notes[s.notes.length - 1];
      const songEnd = Math.max(
        peaksRef.current?.duration ?? 0,
        beatToSec(s, last.start_beat + last.duration_beats),
        1
      );
      const w = canvasRef.current?.clientWidth ?? 800;
      const span = w / viewRef.current.pxPerSec;
      viewRef.current.start = Math.max(-1, frac * songEnd - span / 2);
      draw();
    },
    [draw]
  );

  // redesenha quando o React muda algo relevante
  useEffect(() => {
    draw();
  }, [song, selected, draw]);

  // ------------------------------------------------- teclado MIDI + clique
  const cancelClicks = useCallback(() => {
    for (const osc of scheduledClicksRef.current) {
      try {
        osc.stop();
        osc.disconnect();
      } catch {}
    }
    scheduledClicksRef.current = [];
    clickScheduledUntilRef.current = null;
    clickLastFrameRef.current = null;
  }, []);

  // Andamento do clique pelo #BPM; fase pelos ataques do áudio decodificado
  // (o GAP é o início da 1ª nota, não um tempo forte). Sem buffer (reserva
  // <audio>), cai no GAP. Recalcula só quando o BPM ou o áudio mudam.
  const clickGridFor = useCallback((s: USSong) => {
    const cached = clickGridRef.current;
    if (cached && cached.bpm === s.bpm) return cached;
    const period = clickPeriodSec(s.bpm);
    let phase = isFinite(period) ? (((s.gap_ms / 1000) % period) + period) % period : 0;
    const buf = decodedRef.current;
    if (buf && isFinite(period)) {
      const hop = Math.max(1, Math.round(buf.sampleRate * 0.01));
      const env = onsetEnvelope(buf.getChannelData(0), buf.sampleRate, hop / buf.sampleRate);
      phase = estimateBeatPhase(env, buf.sampleRate / hop, period);
    }
    const grid = { bpm: s.bpm, period, phase };
    clickGridRef.current = grid;
    return grid;
  }, []);

  // Pausou: fecha o passe de gravação (o próximo play abre outro undo) e
  // descarta cliques já agendados.
  useEffect(() => {
    if (!playing) {
      recorderRef.current.reset();
      recordUndoTakenRef.current = false;
      cancelClicks();
    }
  }, [playing, cancelClicks]);

  // loop de animação: acompanha o playhead durante o playback
  useEffect(() => {
    const tick = () => {
      const audio = audioRef.current;
      if (audio && !audio.paused) {
        // parada automática no "tocar só esta nota"
        if (playUntilRef.current !== null && audio.currentTime >= playUntilRef.current) {
          audio.pause();
          playUntilRef.current = null;
        }
        // acompanha o verso atual no painel lateral durante o playback
        const vs = versesRef.current;
        if (vs.length > 0) {
          let idx = 0;
          for (let i = 0; i < vs.length; i++) {
            if (vs[i].time <= audio.currentTime + 0.05) idx = i;
            else break;
          }
          if (idx !== activeVerseRef.current) {
            activeVerseRef.current = idx;
            setActiveVerse(idx);
            document
              .getElementById(`verse-item-${idx}`)
              ?.scrollIntoView({ block: "nearest", behavior: "smooth" });
          }
        }
        // auto-scroll: mantém o playhead visível
        const { start, pxPerSec } = viewRef.current;
        const w = canvasRef.current?.clientWidth ?? 800;
        const visibleEnd = start + w / pxPerSec;
        if (audio.currentTime > visibleEnd - 1 || audio.currentTime < start) {
          viewRef.current.start = Math.max(0, audio.currentTime - 1);
        }
        // Sing-along: amostra o mic só enquanto toca (o rastro só faz
        // sentido acompanhando a reprodução).
        if (micEnabledRef.current && micAnalyserRef.current && micDetectorRef.current) {
          const analyser = micAnalyserRef.current;
          const detector = micDetectorRef.current;
          const buffer = new Float32Array(analyser.fftSize);
          analyser.getFloatTimeDomainData(buffer);
          const [hz, clarity] = detector.findPitch(buffer, analyser.context.sampleRate);
          pushMicSample(micTrailRef.current, hz, clarity, audio.currentTime);
        }
        const s = songRef.current;
        // Melodia MIDI (Synth): se ativado e tocando, toca a nota da melodia em tempo real
        if (synthEnabledRef.current && !audio.paused && s && s.notes.length > 0) {
          const t = audio.currentTime;
          let curNote: USNote | null = null;
          for (let i = 0; i < s.notes.length; i++) {
            const n = s.notes[i];
            const t0 = beatToSec(s, n.start_beat);
            if (t0 > t) break;
            const t1 = beatToSec(s, n.start_beat + n.duration_beats);
            if (t >= t0 && t < t1) {
              curNote = n;
              break;
            }
          }

          if (!pianoAudioRef.current) {
            const AudioContextClass =
              window.AudioContext ||
              (
                window as typeof window & {
                  webkitAudioContext?: typeof AudioContext;
                }
              ).webkitAudioContext;
            if (AudioContextClass) pianoAudioRef.current = new AudioContextClass();
          }
          const ctx = pianoAudioRef.current;
          if (ctx) {
            if (ctx.state === "suspended") void ctx.resume();
            if (!synthNodesRef.current) {
              const osc = ctx.createOscillator();
              const gain = ctx.createGain();
              osc.type = "triangle";
              gain.gain.setValueAtTime(0, ctx.currentTime);
              osc.connect(gain);
              gain.connect(ctx.destination);
              osc.start();
              synthNodesRef.current = { osc, gain };
            }
            const { osc, gain } = synthNodesRef.current;
            if (curNote && curNote.note_type !== "F") {
              const midi = curNote.pitch + 60;
              const freq = 440 * Math.pow(2, (midi - 69) / 12);
              if (activeSynthPitchRef.current !== curNote.pitch) {
                activeSynthPitchRef.current = curNote.pitch;
                osc.frequency.setValueAtTime(freq, ctx.currentTime);
              }
              gain.gain.setTargetAtTime(0.25, ctx.currentTime, 0.015);
            } else {
              activeSynthPitchRef.current = null;
              gain.gain.setTargetAtTime(0, ctx.currentTime, 0.015);
            }
          }
        } else if (synthNodesRef.current) {
          const { gain } = synthNodesRef.current;
          gain.gain.setTargetAtTime(0, gain.context.currentTime, 0.015);
          activeSynthPitchRef.current = null;
        }
        // Teclado MIDI, gravando: a nota sob o playhead fica com o pitch da
        // tecla que mais tempo ocupou ela (PitchRecorder). Só o pitch muda.
        if (recordingRef.current && s) {
          const key = heldKeysRef.current.active;
          const change = recorderRef.current.step(
            s.notes,
            audio.currentTime,
            key === null ? null : midiToPitch(key),
            (b) => beatToSec(s, b)
          );
          if (change) {
            // marca DEPOIS do mutate: o pushHistory dele zera a marca
            mutateRef.current((d) => {
              d.notes[change.index].pitch = change.pitch;
            }, !recordUndoTakenRef.current);
            recordUndoTakenRef.current = true;
          }
        }
        // Clique do metrônomo: agenda no relógio do BufferPlayer os cliques
        // dos próximos 150 ms. Salto de playhead (seek) descarta o agendado.
        const player = playerRef.current;
        if (clickVolumeRef.current > 0 && s && player && audioRef.current === player) {
          const grid = clickGridFor(s);
          const now = audio.currentTime;
          const lastFrame = clickLastFrameRef.current;
          if (lastFrame !== null && (now < lastFrame - 0.01 || now > lastFrame + 0.3)) cancelClicks();
          clickLastFrameRef.current = now;
          if (isFinite(grid.period)) {
            const until = now + 0.15;
            const from = clickScheduledUntilRef.current ?? now;
            const ctx = player.context;
            const latency = (ctx as AudioContext & { outputLatency?: number }).outputLatency || 0;
            for (const c of clickTimesBetween(from, until, grid.period, grid.phase)) {
              // `now` já é a posição OUVIDA; o clique também sai com a latência de saída
              const when = ctx.currentTime + (c - now) - latency;
              if (when < ctx.currentTime) continue;
              const osc = scheduleClick(ctx, when, volumeGain(clickVolumeRef.current));
              scheduledClicksRef.current.push(osc);
              osc.onended = () => {
                scheduledClicksRef.current = scheduledClicksRef.current.filter((o) => o !== osc);
              };
            }
            clickScheduledUntilRef.current = until;
          }
        }
        draw();
      }
      rafRef.current = requestAnimationFrame(tick);
    };
    rafRef.current = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafRef.current);
  }, [draw, clickGridFor, cancelClicks]);

  // redesenho em resize da janela
  useEffect(() => {
    const onResize = () => draw();
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, [draw]);

  // ------------------------------------------------------------ playback
  const togglePlay = useCallback(() => {
    const audio = audioRef.current;
    if (!audio) return;
    playUntilRef.current = null;
    if (audio.paused) {
      audio.play();
    } else {
      audio.pause();
    }
  }, []);

  const seekTo = useCallback(
    (t: number) => {
      const audio = audioRef.current;
      if (!audio) return;
      audio.currentTime = Math.max(0, t);
      draw();
    },
    [draw]
  );

  // sintetizador das teclas (MIDI e piano da tela), no volume do controle
  const keySynth = useCallback((): KeySynth => {
    if (!keySynthRef.current) {
      keySynthRef.current = new KeySynth(ensurePianoAudio);
      keySynthRef.current.setLevel(volumeGain(keysVolumeRef.current));
    }
    return keySynthRef.current;
  }, [ensurePianoAudio]);

  // Tecla do teclado MIDI ou do piano da tela: segura/solta, toca no
  // sintetizador (no volume de "Teclas"; 0 = mudo) e atualiza o realce. A
  // gravação em si acontece no loop de animação, que lê heldKeysRef.
  const onMidiEvent = useCallback(
    (ev: MidiEvent) => {
      const keys = heldKeysRef.current;
      if (ev.kind === "on") {
        keys.press(ev.note);
        keySynth().noteOn(ev.note, ev.velocity);
      } else {
        keys.release(ev.note);
        keySynthRef.current?.noteOff(ev.note);
      }
      const active = keys.active;
      setHeldLabel(active === null ? null : pitchName(midiToPitch(active)));
      setPressedKeys([...keys.all]);
      draw();
    },
    [draw, keySynth]
  );
  // os listeners da Web MIDI são presos uma vez; chamam sempre o atual
  const onMidiEventRef = useRef(onMidiEvent);
  onMidiEventRef.current = onMidiEvent;

  // teclado horizontal: o mouse entra pelo mesmo caminho das teclas MIDI, então
  // acende, soa e grava (com ⏺ Gravar ligado) do mesmo jeito
  const onScreenKeyPress = useCallback((note: number) => {
    onMidiEventRef.current({ kind: "on", note, velocity: 100 });
  }, []);
  const onScreenKeyRelease = useCallback((note: number) => {
    onMidiEventRef.current({ kind: "off", note, velocity: 0 });
  }, []);
  const pressedKeySet = useMemo(() => new Set(pressedKeys), [pressedKeys]);

  // solta tudo e cala o sintetizador: um teclado desplugado com tecla
  // segurada nunca manda o note-off, e a nota ficaria presa
  const releaseAllKeys = useCallback(() => {
    keySynthRef.current?.allOff();
    heldKeysRef.current.clear();
    setHeldLabel(null);
    setPressedKeys([]);
    draw();
  }, [draw]);
  const onMidiDevices = useCallback(
    (names: string[]) => {
      releaseAllKeys();
      setMidiDevices(names);
    },
    [releaseAllKeys]
  );

  // `auto`: conexão automática ao abrir a tela - falha calada (sem aviso
  // vermelho); o botão continua lá para tentar de novo.
  const connectMidi = useCallback(
    async (auto: boolean) => {
      if (midiConnectingRef.current) return;
      midiConnectingRef.current = true;
      setMidiError(null);
      try {
        keySynth();
        const cleanup = await openMidiInputs((ev) => onMidiEventRef.current(ev), onMidiDevices);
        // a tela pode ter fechado enquanto as entradas abriam
        if (!midiMountedRef.current) {
          cleanup();
          return;
        }
        midiCleanupRef.current = cleanup;
        setMidiEnabled(true);
      } catch (e) {
        if (!auto) setMidiError(t("midiPermissionDenied"));
        console.error("abrir o MIDI falhou:", e);
      } finally {
        midiConnectingRef.current = false;
      }
    },
    [keySynth, onMidiDevices, t]
  );

  const toggleMidi = useCallback(async () => {
    if (!midiAvailable) return;
    if (midiEnabled) {
      midiCleanupRef.current?.();
      midiCleanupRef.current = null;
      releaseAllKeys();
      setMidiDevices([]);
      setMidiEnabled(false);
      storeMidiAuto(false); // desligou no botão: não conecta sozinho da próxima vez
      return;
    }
    storeMidiAuto(true);
    await connectMidi(false);
  }, [midiAvailable, midiEnabled, releaseAllKeys, connectMidi]);

  // No Windows o teclado MIDI conecta sozinho ao abrir a Revisão: a leitura é
  // nativa (sem pedido de permissão) e um teclado plugado depois entra em até
  // 2 s. Quem desligar no botão fica desligado nas próximas vezes. Fora do
  // Windows (Web MIDI) continua só pelo botão, porque lá conectar pode abrir
  // um pedido de permissão do sistema.
  const connectMidiRef = useRef(connectMidi);
  connectMidiRef.current = connectMidi;
  useEffect(() => {
    midiMountedRef.current = true;
    if (nativeMidiAvailable() && readMidiAuto()) void connectMidiRef.current(true);
    return () => {
      midiMountedRef.current = false;
    };
  }, []);

  // Gravar vale para o teclado MIDI e para o teclado da tela
  const toggleRecording = useCallback(() => {
    recorderRef.current.reset();
    recordUndoTakenRef.current = false;
    setRecording((prev) => {
      recordingRef.current = !prev;
      return !prev;
    });
  }, []);

  const setKeysVolume = useCallback((v: number) => {
    keysVolumeRef.current = v;
    setKeysVolumeState(v);
    keySynthRef.current?.setLevel(volumeGain(v));
    storeVolume(KEYS_VOLUME_KEY, v);
  }, []);

  const setClickVolume = useCallback(
    (v: number) => {
      if (v > 0) lastClickVolumeRef.current = v;
      else cancelClicks();
      clickVolumeRef.current = v;
      setClickVolumeState(v);
      storeVolume(CLICK_VOLUME_KEY, v);
    },
    [cancelClicks]
  );

  // atalho T: liga/desliga o clique sem perder o volume escolhido
  const toggleClick = useCallback(() => {
    setClickVolume(clickVolumeRef.current > 0 ? 0 : lastClickVolumeRef.current);
  }, [setClickVolume]);

  // Pula pra próxima linha suspeita depois da nota selecionada (sem seleção,
  // depois da nota sob o marcador de tempo): seleciona a 1ª nota da linha,
  // posiciona o áudio nela e traz a viewport. Só navega - não passa pelo
  // mutate, então não cria undo nem suja a música.
  const jumpToNextSuspectLine = useCallback(() => {
    const s = songRef.current;
    if (!s) return;
    let from = selectedRef.current;
    if (from === null) {
      const now = audioRef.current?.currentTime ?? 0;
      from = -1;
      for (let i = 0; i < s.notes.length; i++) {
        if (beatToSec(s, s.notes[i].start_beat) <= now) from = i;
      }
    }
    const lines = suspectLinesRef.current;
    const li = nextSuspectLine(lines, from);
    if (li === null) return;
    const idx = lines[li].start;
    setSelected(idx);
    selectedRef.current = idx;
    // seleção múltipla antiga faria as setas moverem o grupo, não esta nota
    setMultiSelected(new Set());
    multiSelectedRef.current = new Set();
    const sec = beatToSec(s, s.notes[idx].start_beat);
    viewRef.current.start = Math.max(0, sec - 1); // mesma folga do jumpToVerse
    seekTo(sec);
  }, [seekTo]);

  // Marca a linha da nota selecionada como conferida (B3): as notas dela
  // viram source "confirmed" e saem da contagem de suspeitas. Desfaz com
  // Ctrl+Z; vai para o song_data.json ao salvar.
  const confirmSelectedLine = useCallback(() => {
    const s = songRef.current;
    const sel = selectedRef.current;
    if (!s || sel === null) return;
    const line = lineOf(s.notes.length, s.phrase_breaks_after_index, sel);
    if (!line) return;
    mutate((d) => {
      for (let i = line.start; i <= line.end; i++) {
        if (d.notes[i].note_type !== "F") d.notes[i].source = "confirmed";
      }
    });
    draw();
  }, [mutate, draw]);

  // Âncora manual (C6, tecla H): o início da linha da nota selecionada é o
  // ponto atual da reprodução. De novo na mesma linha, troca o tempo.
  const anchorSelectedLine = useCallback(() => {
    const s = songRef.current;
    const sel = selectedRef.current;
    const audio = audioRef.current;
    if (!s || sel === null || !audio) return;
    const breaks = s.phrase_breaks_after_index;
    const line = lineOf(s.notes.length, breaks, sel);
    if (!line) return;
    const idx = countLines(line.start, breaks);
    setAnchors((a) => ({ ...a, [idx]: audio.currentTime }));
  }, []);

  // Usado pela tabela de tempos: posiciona e TOCA a partir de um segundo
  // qualquer (o seekTo só posiciona). Limpa o playUntil pra não herdar a
  // parada automática do "tocar só esta nota".
  const playFrom = useCallback((sec: number) => {
    const audio = audioRef.current;
    if (!audio) return;
    playUntilRef.current = null;
    audio.currentTime = Math.max(0, sec);
    audio.play();
    draw();
  }, [draw]);

  // Devolve a música ao formulário principal. Alterações não salvas pedem
  // confirmação, igual a fechar: sair daqui descarta do mesmo jeito.
  const handleSendToForm = useCallback(async () => {
    const s0 = songRef.current;
    if (!s0 || !onSendToForm) return;
    if (dirty) {
      const ok = await ask(t("revConfirmDiscard"), { title: "USKMaker" });
      if (!ok) return;
    }
    onSendToForm({ artist: s0.artist, title: s0.title, sourceUrl });
  }, [onSendToForm, dirty, sourceUrl, t]);

  // Para a reprodução - a tabela de tempos usa o mesmo botão pra tocar e parar.
  const pausePlayback = useCallback(() => {
    const audio = audioRef.current;
    if (!audio) return;
    playUntilRef.current = null;
    audio.pause();
  }, []);

  const playNote = useCallback(
    (idx: number) => {
      const s = songRef.current;
      const audio = audioRef.current;
      if (!s || !audio) return;
      const n = s.notes[idx];
      if (!n) return;
      audio.currentTime = Math.max(0, beatToSec(s, n.start_beat) - 0.15);
      playUntilRef.current = beatToSec(s, n.start_beat + n.duration_beats) + 0.15;
      audio.play();
    },
    []
  );

  // -------------------------------------------------------- mouse/canvas
  const noteAt = useCallback((mx: number, my: number): { idx: number; onEdge: boolean } | null => {
    const canvas = canvasRef.current;
    const s = songRef.current;
    if (!canvas || !s || s.notes.length === 0) return null;
    const { semitoneH, yOfPitch } = computePitchScale(s.notes, canvas.clientHeight);
    const { start, pxPerSec } = viewRef.current;

    // percorre de trás pra frente: nota desenhada por cima ganha o clique
    for (let i = s.notes.length - 1; i >= 0; i--) {
      const n = s.notes[i];
      const t0 = beatToSec(s, n.start_beat);
      const t1 = beatToSec(s, n.start_beat + n.duration_beats);
      const x = (t0 - start) * pxPerSec;
      const nw = Math.max(3, (t1 - t0) * pxPerSec);
      const y = yOfPitch(n.pitch);
      const nh = Math.max(8, semitoneH - 2);
      if (mx >= x && mx <= x + nw && my >= y && my <= y + nh) {
        return { idx: i, onEdge: mx > x + nw - NOTE_EDGE_PX && nw > NOTE_EDGE_PX * 2 };
      }
    }
    return null;
  }, []);

  // Notas cuja caixa intersecta o retângulo (Shift+arraste, issue #11) -
  // mesma geometria de noteAt, mas testando sobreposição em vez de ponto.
  const notesInRect = useCallback((x0: number, y0: number, x1: number, y1: number): number[] => {
    const canvas = canvasRef.current;
    const s = songRef.current;
    if (!canvas || !s || s.notes.length === 0) return [];
    const { semitoneH, yOfPitch } = computePitchScale(s.notes, canvas.clientHeight);
    const { start, pxPerSec } = viewRef.current;
    const rx0 = Math.min(x0, x1);
    const rx1 = Math.max(x0, x1);
    const ry0 = Math.min(y0, y1);
    const ry1 = Math.max(y0, y1);

    const out: number[] = [];
    for (let i = 0; i < s.notes.length; i++) {
      const n = s.notes[i];
      const t0 = beatToSec(s, n.start_beat);
      const t1 = beatToSec(s, n.start_beat + n.duration_beats);
      const x = (t0 - start) * pxPerSec;
      const nw = Math.max(3, (t1 - t0) * pxPerSec);
      const y = yOfPitch(n.pitch);
      const nh = Math.max(8, semitoneH - 2);
      if (x < rx1 && x + nw > rx0 && y < ry1 && y + nh > ry0) out.push(i);
    }
    return out;
  }, []);

  const onPianoMouseDown = useCallback(
    (e: React.MouseEvent<HTMLCanvasElement>) => {
      const piano = pianoRollRef.current;
      const s = songRef.current;

      if (!piano || !s) return;

      const rect = piano.getBoundingClientRect();
      const my = e.clientY - rect.top;

      const { laneTop, pMin, pMax, semitoneH } = computePitchScale(s.notes, piano.clientHeight);
      const pitch = Math.round(pMax - (my - laneTop - semitoneH / 2) / semitoneH);

      if (pitch >= pMin && pitch <= pMax) {
        playPianoPitch(pitch);
      }
    },
    [playPianoPitch]
  );

  const onMouseDown = useCallback(
    (e: React.MouseEvent<HTMLCanvasElement>) => {
      const canvas = canvasRef.current;
      const s = songRef.current;
      if (!canvas || !s) return;
      const rect = canvas.getBoundingClientRect();
      const mx = e.clientX - rect.left;
      const my = e.clientY - rect.top;
      dragMovedRef.current = false;

      if (my <= RULER_H + WAVE_H) {
        // régua/waveform: clique posiciona o playhead, arrastar "esfrega"
        const { start, pxPerSec } = viewRef.current;
        seekTo(start + mx / pxPerSec);
        dragRef.current = { kind: "seek" };
        return;
      }

      const hit = noteAt(mx, my);
      if (hit && sliceModeRef.current && !e.shiftKey) {
        // ferramenta de corte: o clique corta a nota no beat mais perto
        const { start, pxPerSec } = viewRef.current;
        sliceAtRef.current(hit.idx, (start + mx / pxPerSec - s.gap_ms / 1000) / beatDuration(s));
        dragRef.current = { kind: "none" };
        return;
      }
      if (hit) {
        setSelected(hit.idx);
        selectedRef.current = hit.idx;
        playPianoPitch(s.notes[hit.idx].pitch, 0.3);

        if (e.shiftKey) {
          // Shift+clique: alterna a nota no grupo, sem iniciar arraste - o
          // usuário solta e arrasta depois pra mover o grupo inteiro.
          const next = new Set(multiSelectedRef.current);
          if (next.has(hit.idx)) next.delete(hit.idx);
          else next.add(hit.idx);
          setMultiSelected(next);
          multiSelectedRef.current = next;
          dragRef.current = { kind: "none" };
          draw();
          return;
        }

        const group = multiSelectedRef.current;
        if (group.size > 1 && group.has(hit.idx)) {
          // A nota clicada já faz parte de um grupo: move o GRUPO inteiro,
          // não só ela - mesmo delta pra todas, 1 undo pro gesto (issue #11).
          pushHistory();
          const idxs = Array.from(group);
          dragRef.current = {
            kind: "moveGroup",
            noteIdxs: idxs,
            startX: mx,
            startY: my,
            beats0: idxs.map((i) => s.notes[i].start_beat),
            pitches0: idxs.map((i) => s.notes[i].pitch),
          };
          draw();
          return;
        }

        // Clique simples numa nota fora do grupo: reseta a seleção múltipla
        // e volta ao comportamento de sempre (nota única).
        setMultiSelected(new Set());
        multiSelectedRef.current = new Set();
        const n = s.notes[hit.idx];
        pushHistory(); // 1 snapshot por gesto de drag
        dragRef.current = hit.onEdge
          ? { kind: "resize", noteIdx: hit.idx, startX: mx, dur0: n.duration_beats }
          : {
              kind: "move",
              noteIdx: hit.idx,
              startX: mx,
              startY: my,
              beat0: n.start_beat,
              pitch0: n.pitch,
            };
        draw();
      } else if (e.shiftKey) {
        // Shift+arraste no fundo: retângulo de seleção, soma ao grupo atual.
        dragRef.current = { kind: "rubberband", startX: mx, startY: my, curX: mx, curY: my };
        draw();
      } else {
        setSelected(null);
        selectedRef.current = null;
        setMultiSelected(new Set());
        multiSelectedRef.current = new Set();
        dragRef.current = { kind: "pan", startX: mx, viewStart0: viewRef.current.start };
        draw();
      }
    },
    [noteAt, seekTo, pushHistory, draw]
  );

  const onMouseMove = useCallback(
    (e: React.MouseEvent<HTMLCanvasElement>) => {
      const canvas = canvasRef.current;
      const s = songRef.current;
      const drag = dragRef.current;
      if (!canvas) return;
      const rect = canvas.getBoundingClientRect();
      const mx = e.clientX - rect.left;
      const my = e.clientY - rect.top;

      // cursor de feedback fora de drag
      if (drag.kind === "none") {
        hoverCursorRef.current(canvas, s, mx, my);
        return;
      }
      if (!s) return;
      dragMovedRef.current = true;

      const { pxPerSec } = viewRef.current;
      const beatDur = beatDuration(s);

      if (drag.kind === "seek") {
        seekTo(viewRef.current.start + mx / pxPerSec);
      } else if (drag.kind === "pan") {
        viewRef.current.start = Math.max(-1, drag.viewStart0 - (mx - drag.startX) / pxPerSec);
        draw();
      } else if (drag.kind === "move") {
        const dBeats = Math.round((mx - drag.startX) / pxPerSec / beatDur);
        const dPitch = -Math.round((my - drag.startY) / 12);
        const newPitch = drag.pitch0 + dPitch;
        if (drag.lastPitch !== newPitch) {
          drag.lastPitch = newPitch;
          playPianoPitch(newPitch, 0.2);
        }
        mutate((d) => {
          const n = d.notes[drag.noteIdx];
          n.start_beat = drag.beat0 + dBeats;
          n.pitch = newPitch;
        }, false); // snapshot já foi feito no mousedown
      } else if (drag.kind === "resize") {
        const dBeats = Math.round((mx - drag.startX) / pxPerSec / beatDur);
        mutate((d) => {
          const n = d.notes[drag.noteIdx];
          n.duration_beats = Math.max(1, drag.dur0 + dBeats);
        }, false);
      } else if (drag.kind === "moveGroup") {
        // Mesmo delta pra TODAS as notas do grupo (issue #11) - não
        // recalcula posição relativa entre elas, só desloca o bloco inteiro.
        const dBeats = Math.round((mx - drag.startX) / pxPerSec / beatDur);
        const dPitch = -Math.round((my - drag.startY) / 12);
        if (drag.lastDPitch !== dPitch) {
          drag.lastDPitch = dPitch;
          if (drag.pitches0.length > 0) {
            playPianoPitch(drag.pitches0[0] + dPitch, 0.2);
          }
        }
        const { noteIdxs, beats0, pitches0 } = drag;
        mutate((d) => {
          noteIdxs.forEach((idx, i) => {
            d.notes[idx].start_beat = beats0[i] + dBeats;
            d.notes[idx].pitch = pitches0[i] + dPitch;
          });
        }, false);
      } else if (drag.kind === "rubberband") {
        dragRef.current = { kind: "rubberband", startX: drag.startX, startY: drag.startY, curX: mx, curY: my };
        draw();
      }
    },
    [noteAt, seekTo, mutate, draw]
  );

  const onMouseUp = useCallback(() => {
    const drag = dragRef.current;
    // clique simples numa nota (sem arrastar): o snapshot de história feito
    // no mousedown não corresponde a mudança nenhuma - descarta
    if ((drag.kind === "move" || drag.kind === "resize" || drag.kind === "moveGroup") && !dragMovedRef.current) {
      historyRef.current.pop();
    }
    if (drag.kind === "rubberband") {
      // Solta o retângulo: seleciona as notas dentro dele, SOMANDO ao grupo
      // atual (permite construir a seleção com vários Shift+arraste).
      const idxs = notesInRect(drag.startX, drag.startY, drag.curX, drag.curY);
      if (idxs.length > 0) {
        const next = new Set(multiSelectedRef.current);
        idxs.forEach((i) => next.add(i));
        setMultiSelected(next);
        multiSelectedRef.current = next;
        if (selectedRef.current === null) {
          setSelected(idxs[0]);
          selectedRef.current = idxs[0];
        }
      }
      draw();
    }
    dragRef.current = { kind: "none" };
  }, [notesInRect, draw]);

  const onCanvasLeave = useCallback(() => {
    onMouseUp();
    if (sliceHoverRef.current) {
      sliceHoverRef.current = null;
      draw();
    }
  }, [onMouseUp, draw]);

  const onDoubleClick = useCallback(
    (e: React.MouseEvent<HTMLCanvasElement>) => {
      const canvas = canvasRef.current;
      if (!canvas) return;
      const rect = canvas.getBoundingClientRect();
      const hit = noteAt(e.clientX - rect.left, e.clientY - rect.top);
      if (hit) playNote(hit.idx);
    },
    [noteAt, playNote]
  );

  const onWheel = useCallback(
    (e: React.WheelEvent<HTMLCanvasElement>) => {
      const canvas = canvasRef.current;
      if (!canvas) return;
      const rect = canvas.getBoundingClientRect();
      const mx = e.clientX - rect.left;
      const view = viewRef.current;
      if (e.ctrlKey) {
        // zoom ancorado no cursor
        const tAtCursor = view.start + mx / view.pxPerSec;
        const factor = Math.exp(-e.deltaY * 0.0015);
        view.pxPerSec = Math.min(MAX_PX_PER_SEC, Math.max(MIN_PX_PER_SEC, view.pxPerSec * factor));
        view.start = Math.max(-1, tAtCursor - mx / view.pxPerSec);
      } else {
        view.start = Math.max(-1, view.start + e.deltaY / view.pxPerSec);
      }
      draw();
    },
    [draw]
  );

  // ------------------------------------------------------------- teclado
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement;
      if (["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName)) return;

      if (e.code === "Space") {
        e.preventDefault();
        togglePlay();
        return;
      }
      if (e.ctrlKey && e.key.toLowerCase() === "z") {
        e.preventDefault();
        undo();
        return;
      }
      if (e.ctrlKey && e.key.toLowerCase() === "y") {
        e.preventDefault();
        redo();
        return;
      }
      if (handleEditKey(e)) return;
      if (e.key.toLowerCase() === "n") {
        e.preventDefault();
        addNote();
        return;
      }
      if (e.key.toLowerCase() === "m") {
        e.preventDefault();
        void toggleMic();
        return;
      }
      if (e.key.toLowerCase() === "p") {
        e.preventDefault();
        toggleSynth();
        return;
      }
      if (!e.ctrlKey && !e.altKey && !e.metaKey && e.key.toLowerCase() === "r") {
        e.preventDefault();
        toggleRecording();
        return;
      }
      // T, não C: com nota selecionada, C-B já dão o pitch da nota
      if (!e.ctrlKey && !e.altKey && !e.metaKey && e.key.toLowerCase() === "t") {
        e.preventDefault();
        toggleClick();
        return;
      }
      if (!e.ctrlKey && !e.altKey && !e.metaKey && e.key.toLowerCase() === "l") {
        e.preventDefault();
        jumpToNextSuspectLine();
        return;
      }
      if (!e.ctrlKey && !e.altKey && !e.metaKey && e.key.toLowerCase() === "k") {
        e.preventDefault();
        confirmSelectedLine();
        return;
      }
      if (!e.ctrlKey && !e.altKey && !e.metaKey && e.key.toLowerCase() === "h") {
        e.preventDefault();
        anchorSelectedLine();
        return;
      }

      const sel = selectedRef.current;
      const s = songRef.current;
      if (sel === null || !s) return;

      if ((e.key === "ArrowLeft" || e.key === "ArrowRight") && e.altKey) {
        // Alt+setas: move a FRASE inteira que contém a nota selecionada -
        // o erro típico de alinhamento desloca o verso todo, não uma sílaba
        e.preventDefault();
        const delta = e.key === "ArrowLeft" ? -1 : 1;
        let lineStart = 0;
        let lineEnd = s.notes.length - 1;
        for (const b of s.phrase_breaks_after_index) {
          if (b < sel) lineStart = b + 1;
          if (b >= sel) {
            lineEnd = b;
            break;
          }
        }
        mutate((d) => {
          for (let k = lineStart; k <= lineEnd; k++) {
            d.notes[k].start_beat += delta;
          }
        });
        return;
      }

      if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
        e.preventDefault();
        const delta = e.key === "ArrowLeft" ? -1 : 1;
        const group = multiSelectedRef.current;

        if (group.size >1)
        {
          const idxs = Array.from(group);
          if(e.shiftKey) {
            // Shift + arrows: resize all selected notes by the same amount
            mutate((d) => {
              for (const idx of idxs) {
                d.notes[idx].duration_beats = Math.max(1, d.notes[idx].duration_beats + delta);
              }
            });
          } else {
            // Arrows: move all selected notes in time
            mutate((d) => {
              for(const idx of idxs) {
                d.notes[idx].start_beat += delta;
              }
            });
          }
        } else {
          if (e.shiftKey) {
            mutate((d) => {
              const n = d.notes[sel];
              n.duration_beats = Math.max(1, n.duration_beats + delta);
            });
          } else {
            mutate((d) => {
              d.notes[sel].start_beat += delta;
            });
          }
        }
      } else if (e.key === "ArrowUp" || e.key === "ArrowDown") {
        e.preventDefault();
        const step = e.shiftKey ? 12 : 1;
        const delta = (e.key === "ArrowUp" ? 1 : -1) * step;
        const group = multiSelectedRef.current;
        if (group.size > 1) {
          const idxs = Array.from(group);
          mutate((d) => {
            for (const idx of idxs) {
              d.notes[idx].pitch += delta;
            }
          });
          playPianoPitch(s.notes[idxs[0]].pitch + delta, 0.25);
        } else {
          mutate((d) => {
            d.notes[sel].pitch += delta;
          });
          playPianoPitch(s.notes[sel].pitch + delta, 0.25);
        }
      } else if (
        !e.ctrlKey &&
        !e.altKey &&
        !e.metaKey &&
        ["c", "d", "e", "f", "g", "a", "b"].includes(e.key.toLowerCase())
      ) {
        e.preventDefault();
        const baseMap: Record<string, number> = { c: 0, d: 2, e: 4, f: 5, g: 7, a: 9, b: 11 };
        const baseNote = baseMap[e.key.toLowerCase()];
        const semitone = (baseNote + (e.shiftKey ? 1 : 0)) % 12;
        const group = multiSelectedRef.current;
        const targetIdxs = group.size > 1 ? Array.from(group) : [sel];
        mutate((d) => {
          for (const idx of targetIdxs) {
            const currentPitch = d.notes[idx].pitch;
            const octave = Math.floor(currentPitch / 12) * 12;
            d.notes[idx].pitch = octave + semitone;
          }
        });
        playNote(sel);
      } else if (e.key === "Enter") {
        e.preventDefault();
        playNote(sel);
      } else if (e.key === "Delete") {
        e.preventDefault();
        if (multiSelectedRef.current.size > 1) {
          deleteNotes(Array.from(multiSelectedRef.current));
        } else {
          deleteNote(sel);
        }
      } else if (e.key === "Tab") {
        e.preventDefault();
        const next = Math.min(s.notes.length - 1, sel + 1);
        setSelected(next);
        selectedRef.current = next;
        draw();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [togglePlay, undo, redo, mutate, playNote, draw, toggleMic, jumpToNextSuspectLine, confirmSelectedLine, anchorSelectedLine, toggleRecording, toggleClick]);

  // ------------------------------------------------------ ações pontuais
  // Generalização de deleteNote pra várias notas de uma vez (issue #11):
  // remove de trás pra frente (índices menores continuam válidos durante o
  // splice) e desloca as quebras de frase pelo Nº de remoções ANTES delas.
  function deleteNotes(idxs: number[]) {
    const removed = new Set(idxs);
    const sortedDesc = [...idxs].sort((a, b) => b - a);
    mutate((d) => {
      for (const idx of sortedDesc) d.notes.splice(idx, 1);
      d.phrase_breaks_after_index = d.phrase_breaks_after_index
        .filter((b) => !removed.has(b))
        .map((b) => b - sortedDesc.filter((r) => r < b).length);
    });
    setSelected(null);
    setMultiSelected(new Set());
    multiSelectedRef.current = new Set();
  }

  function setNotesType(idxs: number[], noteType: string) {
    mutate((d) => {
      for (const idx of idxs) {
        d.notes[idx].note_type = noteType;
      }
    });
  }

  function deleteNote(idx: number) {
    deleteNotes([idx]);
  }

  function autoFixOverlaps() {
    mutate((d) => {
      d.notes.sort((a, b) => a.start_beat - b.start_beat);
      for (let i = 0; i < d.notes.length - 1; i++) {
        const cur = d.notes[i];
        const next = d.notes[i + 1];
        const curEnd = cur.start_beat + cur.duration_beats;
        if (curEnd > next.start_beat) {
          cur.duration_beats = Math.max(1, next.start_beat - cur.start_beat);
        }
      }
    });
    setWarnings([]);
    setStatusMsg(t("revOverlapsFixed"));
  }

  function addNote() {
    const s = songRef.current;
    if (!s) return;

    // Put the note at the current playhead, snapped to a beat.
    const currentTime = audioRef.current?.currentTime ?? 0;
    const rawBeat =
      (currentTime - s.gap_ms / 1000) / beatDuration(s);
    const startBeat = Math.max(0, Math.round(rawBeat));

    // Use the selected note's pitch when possible.
    // Otherwise use the nearest note to the insertion point.
    let pitch = 0;

    const selectedIdx = selectedRef.current;
    if (selectedIdx !== null && s.notes[selectedIdx]) {
      pitch = s.notes[selectedIdx].pitch;
    } else if (s.notes.length > 0) {
      const nearest = s.notes.reduce((best, note, index) => {
        const bestDistance = Math.abs(
          s.notes[best].start_beat - startBeat
        );
        const distance = Math.abs(note.start_beat - startBeat);
        return distance < bestDistance ? index : best;
      }, 0);

      pitch = s.notes[nearest].pitch;
    }

    let newIndex = 0;

    mutate((d) => {
      const newNote: USNote = {
        start_beat: startBeat,
        duration_beats: 4,
        pitch,
        text: "",
        note_type: ":",
        source: null,
        score: null,
      };

      // Keep notes chronologically ordered.
      newIndex = d.notes.findIndex(
        (note) => note.start_beat > startBeat
      );

      if (newIndex === -1) {
        newIndex = d.notes.length;
        d.notes.push(newNote);
      } else {
        d.notes.splice(newIndex, 0, newNote);
      }

      // Inserting a note shifts phrase-break indexes.
      d.phrase_breaks_after_index = d.phrase_breaks_after_index.map(
        (index) => (index >= newIndex ? index + 1 : index)
      );
    });

    setSelected(newIndex);
    selectedRef.current = newIndex;

    setMultiSelected(new Set());
    multiSelectedRef.current = new Set();

    draw();
  }

  // --------------------------------------------- edição estilo DAW (noteEdit.ts)
  function selectionIdxs(): number[] {
    const group = multiSelectedRef.current;
    if (group.size > 1) return Array.from(group).sort((a, b) => a - b);
    return selectedRef.current === null ? [] : [selectedRef.current];
  }

  function selectNotes(idxs: number[]) {
    const first = idxs.length > 0 ? idxs[0] : null;
    setSelected(first);
    selectedRef.current = first;
    const group = new Set(idxs.length > 1 ? idxs : []);
    setMultiSelected(group);
    multiSelectedRef.current = group;
    draw();
  }

  function playheadBeat(s: USSong): number {
    const t = audioRef.current?.currentTime ?? 0;
    return (t - s.gap_ms / 1000) / beatDuration(s);
  }

  function sliceAt(idx: number, beat: number) {
    const note = songRef.current?.notes[idx];
    if (!note) return;
    if (sliceBeat(note, beat) === null) {
      setStatusMsg(tRef.current("sliceTooShort"));
      return;
    }
    let tail = idx + 1;
    mutate((d) => {
      tail = splitNote(d, idx, beat) ?? tail;
    });
    sliceHoverRef.current = null;
    selectNotes([tail]);
    playPianoPitch(note.pitch, 0.2);
  }
  sliceAtRef.current = sliceAt;

  /** Ctrl+E: corta as notas selecionadas que o playhead atravessa. */
  function sliceAtPlayhead(): boolean {
    const s = songRef.current;
    const idxs = selectionIdxs();
    if (!s || idxs.length === 0) return false;
    const beat = playheadBeat(s);
    const hits = idxs.filter((i) => {
      const n = s.notes[i];
      return beat > n.start_beat && beat < n.start_beat + n.duration_beats && sliceBeat(n, beat) !== null;
    });
    if (hits.length === 0) {
      setStatusMsg(tRef.current("sliceNoNoteAtPlayhead"));
      return true;
    }
    const tails: number[] = [];
    mutate((d) => {
      // de trás pra frente: cortar uma nota não mexe no índice das anteriores
      for (const i of [...hits].sort((a, b) => b - a)) {
        const tail = splitNote(d, i, beat);
        if (tail !== null) tails.push(tail);
      }
    });
    // cada corte acima de uma nota empurra as de depois uma casa
    const fixed = tails
      .sort((a, b) => a - b)
      .map((tail, k) => tail + k);
    selectNotes(fixed);
    return true;
  }

  function copySelection(): boolean {
    const s = songRef.current;
    const idxs = selectionIdxs();
    if (!s || idxs.length === 0) return false;
    clipboardRef.current = copyNotes(s, idxs);
    setStatusMsg(tRef.current("notesCopied", { n: idxs.length }));
    return true;
  }

  function cutSelection(): boolean {
    const idxs = selectionIdxs();
    if (!copySelection()) return false;
    deleteNotes(idxs);
    setStatusMsg(tRef.current("notesCut", { n: idxs.length }));
    return true;
  }

  function pasteAtPlayhead(): boolean {
    const s = songRef.current;
    const clip = clipboardRef.current;
    if (!s || !clip) return false;
    const at = Math.max(0, Math.round(playheadBeat(s)));
    let placed: number[] = [];
    mutate((d) => {
      placed = insertClip(d, clip, at);
    });
    selectNotes(placed);
    return true;
  }

  /** Ctrl+D: uma nota estende a palavra com "~"; várias viram cópia exata logo depois. */
  function duplicateSelection(): boolean {
    const idxs = selectionIdxs();
    const s = songRef.current;
    if (!s || idxs.length === 0) return false;
    // confere ANTES do mutate: depois dele o redo já foi limpo e a tela marcada
    // como alterada, mesmo sem mudança nenhuma
    if (idxs.length === 1 && roomAfter(s, idxs[0]) < 1) {
      setStatusMsg(tRef.current("extendNoRoom"));
      return true;
    }
    let placed: number[] = [];
    mutate((d) => {
      if (idxs.length === 1) {
        const i = extendNote(d, idxs[0]);
        placed = i === null ? [] : [i];
      } else {
        placed = duplicateNotes(d, idxs);
      }
    });
    selectNotes(placed);
    return true;
  }

  /**
   * Atalhos da edição estilo DAW; devolve true se a tecla foi usada. Ctrl (Cmd
   * no Mac) + C/X/V/D/E, e S / Esc para a ferramenta de corte. Ctrl+C/V só
   * seguram a tecla quando há o que copiar/colar - senão o atalho do sistema
   * segue normal. Fica fora do onKeyDown para ele não crescer mais.
   */
  function handleEditKey(e: KeyboardEvent): boolean {
    const k = e.key.toLowerCase();
    const plain = !e.ctrlKey && !e.altKey && !e.metaKey;
    if (plain && k === "s") {
      e.preventDefault();
      toggleSliceMode();
      return true;
    }
    if (e.key === "Escape" && sliceModeRef.current) {
      e.preventDefault();
      toggleSliceMode();
      return true;
    }
    if (!(e.ctrlKey || e.metaKey) || e.altKey) return false;
    const actions: Record<string, () => boolean> = {
      c: copySelection,
      x: cutSelection,
      v: pasteAtPlayhead,
      d: duplicateSelection,
      e: sliceAtPlayhead,
    };
    const action = actions[k];
    if (!action) return false;
    // Ctrl+D (favorito) e Ctrl+E (busca) nunca vão para o navegador
    if (action() || k === "d" || k === "e") e.preventDefault();
    return true;
  }

  /**
   * Cursor fora de drag (texto na régua, redimensionar na borda, agarrar na
   * nota) ou, com a ferramenta de corte, a linha de onde o clique vai cortar.
   * Fica fora do onMouseMove para ele não crescer mais.
   */
  function updateHoverCursor(canvas: HTMLCanvasElement, s: USSong | null, mx: number, my: number) {
    const hit = noteAt(mx, my);
    if (sliceModeRef.current && s) {
      moveSliceHover(canvas, s, mx, my, hit);
      return;
    }
    canvas.style.cursor = my <= RULER_H + WAVE_H ? "text" : hit ? (hit.onEdge ? "ew-resize" : "grab") : "default";
  }
  hoverCursorRef.current = updateHoverCursor;

  /** Ferramenta de corte: linha onde o clique vai cortar e o cursor certo. */
  function moveSliceHover(canvas: HTMLCanvasElement, s: USSong, mx: number, my: number, hit: { idx: number } | null) {
    const inLanes = my > RULER_H + WAVE_H;
    const { start, pxPerSec } = viewRef.current;
    const beat = (start + mx / pxPerSec - s.gap_ms / 1000) / beatDuration(s);
    const cut = hit && inLanes ? sliceBeat(s.notes[hit.idx], beat) : null;
    const hover = hit && cut !== null ? { idx: hit.idx, beat: cut } : null;
    const prev = sliceHoverRef.current;
    if (prev?.idx !== hover?.idx || prev?.beat !== hover?.beat) {
      sliceHoverRef.current = hover;
      draw();
    }
    canvas.style.cursor = !inLanes ? "text" : hover ? "crosshair" : hit ? "not-allowed" : "default";
  }

  function toggleSliceMode() {
    const next = !sliceModeRef.current;
    sliceModeRef.current = next;
    setSliceMode(next);
    sliceHoverRef.current = null;
    if (canvasRef.current) canvasRef.current.style.cursor = "default";
    draw();
  }

  function togglePhraseBreak(idx: number) {
    mutate((d) => {
      const set = new Set(d.phrase_breaks_after_index);
      if (set.has(idx)) set.delete(idx);
      else set.add(idx);
      d.phrase_breaks_after_index = Array.from(set).sort((a, b) => a - b);
    });
  }

  async function handleSave() {
    const s = songRef.current;
    if (!s) return;
    setSaving(true);
    setStatusMsg(null);
    setActionError(null);
    try {
      const result = await invoke<SaveResult>("save_song", { outDir, song: s, lang });
      setWarnings(result.warnings);
      setDirty(false);
      setStatusMsg(t("revSaved", { path: result.txtPath }));
    } catch (err) {
      setActionError(typeof err === "string" ? err : t("revSaveError"));
    } finally {
      setSaving(false);
    }
  }

  // Refaz o .mp4 com os tempos recém-salvos. Deliberadamente um BOTÃO, e não
  // parte do Save: renderizar leva de segundos a minutos, e quem está
  // corrigindo alinhamento salva várias vezes seguidas - fazer isso a cada
  // Save transformaria uma ação instantânea numa espera repetida.
  async function handleRegenerateVideo() {
    // Só faz sentido sobre o que está no disco. Com alterações pendentes o
    // vídeo sairia com os tempos ANTIGOS - exatamente o problema que este
    // botão existe para resolver.
    if (dirty) {
      setStatusMsg(t("regenVideoSaveFirst"));
      return;
    }
    setRegenerating(true);
    setStatusMsg(t("regenVideoRunning"));
    setActionError(null);
    try {
      await invoke<string>("regenerate_video", { outDir, lang });
      setStatusMsg(t("regenVideoDone"));
    } catch (err) {
      setStatusMsg(null);
      setActionError(typeof err === "string" ? err : t("revSaveError"));
    } finally {
      setRegenerating(false);
    }
  }

  async function handleExportMidi() {
    const s = songRef.current;
    if (!s) return;
    setStatusMsg(null);
    setActionError(null);
    try {
      const path = await invoke<string>("export_song_midi", { outDir, song: s, lang });
      setStatusMsg(t("exportMidiDone", { path }));
    } catch (err) {
      setActionError(typeof err === "string" ? err : t("revSaveError"));
    }
  }

  function handleChangeMusicalKey(newKey: string) {
    mutate((d) => {
      if (!d.tags || !/key:\s*[A-G]#?\s+(?:major|minor)/i.test(d.tags)) {
        d.tags = d.tags ? `${d.tags}, key: ${newKey}` : `key: ${newKey}`;
      } else {
        d.tags = d.tags.replace(/key:\s*[A-G]#?\s+(?:major|minor)/i, `key: ${newKey}`);
      }
    });
  }

  function handleSnapToKey(targetKey: string) {
    const s = songRef.current;
    if (!s) return;
    const indices =
      multiSelectedRef.current.size > 1
        ? Array.from(multiSelectedRef.current)
        : s.notes.map((_, idx) => idx);
    let adjusted = 0;
    mutate((d) => {
      const origPitches = d.notes.map((n) => n.pitch);
      for (const i of indices) {
        const n = d.notes[i];
        if (!n || n.note_type === "F") continue;
        const neighbor =
          i > 0 && d.notes[i - 1].note_type !== "F"
            ? origPitches[i - 1]
            : i + 1 < d.notes.length && d.notes[i + 1].note_type !== "F"
            ? origPitches[i + 1]
            : null;
        const snapped = quantizePitchToKey(origPitches[i], targetKey, neighbor);
        if (snapped !== n.pitch) {
          n.pitch = snapped;
          adjusted++;
        }
      }
      if (!d.tags || !/key:\s*[A-G]#?\s+(?:major|minor)/i.test(d.tags)) {
        d.tags = d.tags ? `${d.tags}, key: ${targetKey}` : `key: ${targetKey}`;
      }
    });
    setStatusMsg(t("revSnapKeyDone", { n: adjusted, key: targetKey }));
    draw();
  }

  async function handleRepitch() {
    const s = songRef.current;
    if (!s) return;
    setRepitching(true);
    setStatusMsg(t("revRepitchRunning"));
    setActionError(null);
    try {
      const res = await invoke<{
        notes: USNote[];
        updated_count: number;
        before_score: { simple: number; accurate: number };
        after_score: { simple: number; accurate: number };
      }>("repitch_song", { outDir, song: s, lang });
      mutate((d) => {
        for (let i = 0; i < Math.min(d.notes.length, res.notes.length); i++) {
          d.notes[i].pitch = res.notes[i].pitch;
        }
      });
      setVocalScore(res.after_score);
      setStatusMsg(
        t("revRepitchDone", {
          n: res.updated_count,
          before: res.before_score.simple,
          after: res.after_score.simple,
          acc: res.after_score.accurate,
        })
      );
      draw();
    } catch (err) {
      setStatusMsg(null);
      setActionError(typeof err === "string" ? err : t("revSaveError"));
    } finally {
      setRepitching(false);
    }
  }

  // C6: o CTC refaz só o trecho entre as âncoras (python-sidecar/pipeline/
  // realign.py) sobre a música ATUAL da tela; o resultado entra como uma
  // edição comum (Ctrl+Z desfaz, só vai pro disco ao salvar).
  async function handleRealign() {
    const s = songRef.current;
    const list = Object.entries(anchors).map(([line, time]) => ({ line: Number(line), time }));
    if (!s || list.length === 0) return;
    setRealigning(true);
    setStatusMsg(t("revRealignRunning"));
    setActionError(null);
    try {
      const res = await invoke<{
        notes: USNote[];
        phrase_breaks_after_index: number[];
        lines: number;
      }>("realign_song", { outDir, song: s, anchors: list, lang });
      mutate((d) => {
        d.notes = res.notes;
        d.phrase_breaks_after_index = res.phrase_breaks_after_index;
      });
      setSelected(null);
      setStatusMsg(t("revRealignDone", { n: res.lines }));
      draw();
    } catch (err) {
      setStatusMsg(null);
      setActionError(typeof err === "string" ? err : t("revSaveError"));
    } finally {
      setRealigning(false);
    }
  }

  async function handleClose() {
    if (dirty) {
      const leave = await ask(t("revConfirmDiscard"), { title: "USKMaker", kind: "warning" });
      if (!leave) return;
    }
    audioRef.current?.pause();
    onClose();
  }

  // ------------------------------------------------------------- render
  if (error) {
    return (
      <div className="review-screen">
        <div className="error-box">
          <strong>{t("errorPrefix")}</strong> {error}
        </div>
        <button className="secondary" onClick={onClose}>
          {t("revBack")}
        </button>
      </div>
    );
  }

  if (!song) {
    return (
      <div className="review-screen">
        <p className="subtitle">{t("revLoading")}</p>
      </div>
    );
  }

  const sel = selected !== null ? song.notes[selected] : null;
  // Pacotes antigos não têm o campo source - nesse caso a legenda e o botão
  // de "pular pra flagrada" não fazem sentido e ficam ocultos.
  const hasSourceInfo = song.notes.some((n) => n.source != null);
  const needsReview = (n: USNote, i: number, notes: USNote[]) =>
    n.source === "interpolated" || isLowConfidenceAnchor(n) || isPitchOutlier(notes, i);
  const flaggedCount = song.notes.filter(needsReview).length;
  const activeMusicalKey = extractKeyFromTags(song.tags) ?? detectKeyFromNotes(song.notes);

  function jumpToNextFlagged() {
    const s = songRef.current;
    if (!s) return;
    const from = selectedRef.current !== null ? selectedRef.current : -1;
    const order = [...Array(s.notes.length).keys()];
    // procura a partir da seleção atual, dando a volta no fim
    const next = [...order.slice(from + 1), ...order.slice(0, from + 1)].find((i) => needsReview(s.notes[i], i, s.notes));
    if (next === undefined) return;
    setSelected(next);
    selectedRef.current = next;
    // centraliza a nota na viewport
    const t = beatToSec(s, s.notes[next].start_beat);
    const w = canvasRef.current?.clientWidth ?? 800;
    viewRef.current.start = Math.max(0, t - w / viewRef.current.pxPerSec / 2);
    draw();
  }

  const sourceLabels: Record<string, string> = {
    anchor: t("revSourceAnchor"),
    fuzzy: t("revSourceFuzzy"),
    realign: t("revSourceRealign"),
    lrc: t("revSourceLrc"),
    interpolated: t("revSourceInterp"),
    ctc: t("revSourceCtc"),
    ctc_low: t("revSourceCtcLow"),
    confirmed: t("revSourceConfirmed"),
  };

  return (
    <div className="review-screen">
      <div className="review-header">
        <h2>
          {t("revTitle")}: {song.artist} — {song.title}
          {dirty ? " *" : ""}
        </h2>
        <div className="review-header-actions">
          <button className="secondary" onClick={handleClose}>
            {t("revClose")}
          </button>
          {onSendToForm && (
            <button
              className="secondary"
              title={t("revToFormHint")}
              onClick={handleSendToForm}
            >
              {t("revToForm")}
            </button>
          )}
          <button
            className="secondary"
            title={timingRows.length > 0 ? t("ltButtonHint") : t("ltNoLrc")}
            onClick={() => setShowTiming(true)}
            disabled={timingRows.length === 0}
          >
            {t("ltButton")}
            {timingSuspectCount > 0 ? ` (${timingSuspectCount})` : ""}
          </button>
          <button className="submit-button compact" onClick={handleSave} disabled={saving || !dirty}>
            {saving ? t("revSaving") : t("revSave")}
          </button>
          <button
            className="secondary"
            title={t("exportMidiHint")}
            onClick={handleExportMidi}
            disabled={saving}
          >
            {t("exportMidiButton")}
          </button>
          <button
            className="secondary"
            title={t("regenVideoHint")}
            onClick={handleRegenerateVideo}
            disabled={saving || regenerating}
          >
            {regenerating ? t("regenVideoRunning") : t("regenVideoButton")}
          </button>
        </div>
      </div>

      <div className="review-toolbar">
        <button onClick={togglePlay} title="Space">
          {playing ? t("revPause") : t("revPlay")}
        </button>
        <button onClick={() => seekTo(0)} title={t("revToStart")}>
          ⏮
        </button>
        {vocalsPath && audioPath && (
          <select
            value={audioChoice}
            onChange={(e) => setAudioChoice(e.target.value as "mix" | "vocals")}
            title={t("revListenTitle")}
          >
            <option value="mix">{t("revListenMix")}</option>
            <option value="vocals">{t("revListenVocals")}</option>
          </select>
        )}
        {micSupported && (
          <button
            className={micEnabled ? "mic-on" : undefined}
            onClick={() => void toggleMic()}
            title={t("micToggleHint")}
            aria-pressed={micEnabled}
          >
            {t("micToggleLabel")}
          </button>
        )}
        <button
          className={synthEnabled ? "synth-on" : undefined}
          onClick={toggleSynth}
          title={t("synthToggleHint")}
          aria-pressed={synthEnabled}
        >
          {t("synthToggleLabel")}
        </button>
        {midiAvailable && (
          <button
            className={midiEnabled ? "midi-on" : undefined}
            onClick={() => void toggleMidi()}
            title={t("midiToggleHint")}
            aria-pressed={midiEnabled}
          >
            {t("midiToggleLabel")}
          </button>
        )}
        <VolumeControl
          label={t("keysVolumeLabel")}
          icon="🔊"
          title={t("keysVolumeHint")}
          muteTitle={t("volumeMuteHint")}
          value={keysVolume}
          onChange={setKeysVolume}
          accent="#3ddc84"
        />
            <button
              className={recording ? "rec-on" : undefined}
              onClick={toggleRecording}
              title={t("midiRecordHint")}
              aria-pressed={recording}
            >
              {recording ? t("midiRecordOn") : t("midiRecordLabel")}
            </button>
        {(midiEnabled || heldLabel) && (
          <span className="field-hint" title={midiDevices.join("\n")}>
            {heldLabel
              ? t("midiHeld", { note: heldLabel })
              : midiDevices.length > 0
                ? t("midiConnected", { n: midiDevices.length })
                : t("midiNoDevice")}
          </span>
        )}
        <VolumeControl
          label={t("clickLabel")}
          icon="🥁"
          title={t("clickHint")}
          muteTitle={t("volumeMuteHint")}
          value={clickVolume}
          onChange={setClickVolume}
          onToggle={toggleClick}
          accent="#f0b573"
        />
        {micError && <span className="field-hint">{micError}</span>}
        {midiError && <span className="field-hint">{midiError}</span>}
        <span className="toolbar-sep" />
        <label className="inline-label">
          {t("revGap")}
          <input
            type="number"
            className="gap-input"
            value={song.gap_ms}
            onChange={(e) => {
              const v = parseInt(e.target.value, 10);
              if (!isNaN(v)) mutate((d) => void (d.gap_ms = v));
            }}
          />
        </label>
        {[-100, -10, +10, +100].map((step) => (
          <button
            key={step}
            className="gap-step"
            title={t("revGapStepTitle")}
            onClick={() => mutate((d) => void (d.gap_ms += step))}
          >
            {step > 0 ? `+${step}` : step}
          </button>
        ))}
        <span className="toolbar-sep" />
        <button onClick={addNote} title={t("revAddNoteTitle")}>
          {t("revAddNote")}
        </button>
        <button className={sliceMode ? "slice-on" : undefined} onClick={toggleSliceMode} title={t("sliceHint")}>
          {t("sliceLabel")}
        </button>
        <button onClick={undo} title="Ctrl+Z">
          {t("revUndo")}
        </button>
        <button onClick={redo} title="Ctrl+Y">
          {t("revRedo")}
        </button>
        <span className="toolbar-sep" />
        <label className="inline-label" title={t("revKeyHint")}>
          {t("revKeyLabel")}
          <select
            value={activeMusicalKey}
            onChange={(e) => handleChangeMusicalKey(e.target.value)}
          >
            {ALL_MUSICAL_KEYS.map((k) => (
              <option key={k} value={k}>
                {k}
              </option>
            ))}
          </select>
        </label>
        <button
          onClick={() => handleSnapToKey(activeMusicalKey)}
          title={t("revSnapKeyTitle")}
        >
          {t("revSnapKey")}
        </button>
        <button
          onClick={() => void handleRepitch()}
          disabled={repitching || saving}
          title={t("revRepitchHint")}
        >
          {repitching ? t("revRepitchRunning") : t("revRepitchButton")}
        </button>
        <button onClick={anchorSelectedLine} disabled={selected === null} title={t("revAnchorTitle")}>
          {t("revAnchor")}
        </button>
        <button
          onClick={() => void handleRealign()}
          disabled={Object.keys(anchors).length === 0 || realigning || saving}
          title={t("revRealignTitle")}
        >
          {realigning ? t("revRealignRunning") : t("revRealign", { n: Object.keys(anchors).length })}
        </button>
        {Object.keys(anchors).length > 0 && !realigning && (
          <button onClick={() => setAnchors({})} title={t("revClearAnchorsTitle")}>
            {t("revClearAnchors")}
          </button>
        )}
        {vocalScore && (
          <span className="dur-badge ok" title={t("revRepitchHint")}>
            {t("revVocalScoreBadge", { simple: vocalScore.simple, acc: vocalScore.accurate })}
          </span>
        )}
        {hasSourceInfo && flaggedCount > 0 && (
          <>
            <span className="toolbar-sep" />
            <button className="jump-interpolated" onClick={jumpToNextFlagged} title={t("revNextFlaggedTitle")}>
              {t("revNextFlagged", { n: flaggedCount })}
            </button>
          </>
        )}
        {hasSourceInfo && (
          <>
            <span className="toolbar-sep" />
            <span className={suspect.lines.length > 0 ? "field-hint warn" : "field-hint"}>
              {suspect.lines.length > 0
                ? t("revSuspectLines", { n: suspect.lines.length, m: suspect.total })
                : t("revSuspectLinesNone")}
            </span>
            <button
              className="jump-interpolated"
              onClick={jumpToNextSuspectLine}
              disabled={suspect.lines.length === 0}
              title={t("revNextSuspectLineTitle")}
            >
              {t("revNextSuspectLine")}
            </button>
            <button
              className="jump-interpolated"
              onClick={confirmSelectedLine}
              disabled={selected === null}
              title={t("revConfirmLineTitle")}
            >
              {t("revConfirmLine")}
            </button>
          </>
        )}
      </div>

      <canvas
        ref={minimapRef}
        className="review-minimap"
        title={t("revMinimapTitle")}
        onMouseDown={(e) => onMinimapSeek(e, false)}
        onMouseMove={(e) => onMinimapSeek(e, true)}
      />

      <div className="review-main">
        <div className="verse-list">
          {verses.map((v, i) => (
            <button
              key={i}
              id={`verse-item-${i}`}
              className={`verse-item ${i === activeVerse ? "active" : ""}`}
              onClick={() => jumpToVerse(i)}
            >
              <span className="verse-time">
                {Math.floor(v.time / 60)}:{String(Math.floor(v.time % 60)).padStart(2, "0")}
              </span>
              <span className="verse-text">{v.text}</span>
              {anchors[i] !== undefined && (
                <span className="verse-time" title={t("revAnchorTitle")}>
                  ⚓ {Math.floor(anchors[i] / 60)}:{(anchors[i] % 60).toFixed(1).padStart(4, "0")}
                </span>
              )}
            </button>
          ))}
        </div>
        <div
          style={{
            position: "relative",
            flex: 1,
            minWidth: 0,
            height: "100%",
            overflow: "hidden",
          }}
        >
          <canvas
            ref={canvasRef}
            className="review-canvas"
            onMouseDown={onMouseDown}
            onMouseMove={onMouseMove}
            onMouseUp={onMouseUp}
            onMouseLeave={onCanvasLeave}
            onDoubleClick={onDoubleClick}
            onWheel={onWheel}
          />

          <canvas
            ref={pianoRollRef}
            onMouseDown={onPianoMouseDown}
            style={{
              position: "absolute",
              top: 0,
              right: 0,
              width: `${PIANO_ROLL_W}px`,
              height: "100%",
              zIndex: 20,
              cursor: "pointer",
            }}
          />
        </div>
      </div>

      <PianoKeyboard
        low={36}
        high={96}
        pressed={pressedKeySet}
        onPress={onScreenKeyPress}
        onRelease={onScreenKeyRelease}
        title={t("pianoKeyboardHint")}
      />

      {hasSourceInfo && (
        <div className="review-legend">
          <span className="legend-title">{t("revLegendTiming")}</span>
          {(
            [
              [
                SOURCE_COLORS.anchor,
                song.notes.some((n) => n.source === "ctc" || n.source === "ctc_low")
                  ? t("revLegendCtc")
                  : t("revLegendAnchor"),
              ],
              [SOURCE_COLORS.fuzzy, t("revLegendFuzzy")],
              [SOURCE_COLORS.realign, t("revLegendRealign")],
              [SOURCE_COLORS.lrc, t("revLegendLrc")],
              [SOURCE_COLORS.interpolated, t("revLegendInterp")],
              [LOW_CONFIDENCE_COLOR, t("revLegendLowScore")],
              [SOURCE_COLORS.confirmed, t("revLegendConfirmed")],
              ["#c9a227", t("revLegendGolden")],
              ["#4a4a58", t("revLegendFreestyle")],
            ] as const
          ).map(([color, label]) => (
            <span key={label} className="legend-item">
              <span className="legend-chip" style={{ background: color }} />
              {label}
            </span>
          ))}
        </div>
      )}

      <ShortcutLegend
        summary={t("shortcutsTitle")}
        groups={[
          { title: t("shortcutsNotesTitle"), items: t("shortcutsNotes") },
          { title: t("shortcutsEditTitle"), items: t("shortcutsEdit") },
          { title: t("shortcutsPlayTitle"), items: t("shortcutsPlay") },
          { title: t("shortcutsAlongTitle"), items: t("shortcutsAlong") },
        ]}
      />

      {multiSelected.size > 1 && (
        <div className="note-inspector">
          <div className="field-group inspector-side">
            <span className="note-time">
              {t("revGroupSelected", { n: multiSelected.size })}
            </span>

            <label>{t("revType")}</label>
            <select
              value=""
              onChange={(e) => {
                const value = e.target.value;
                if (!value) return;
                setNotesType(Array.from(multiSelected), value);
                e.target.value = "";
              }}
            >
              <option value="">—</option>
              <option value=":">{t("revTypeNormal")}</option>
              <option value="*">{t("revTypeGolden")}</option>
              <option value="F">{t("revTypeFreestyle")}</option>
              <option value="R">{t("revTypeRap")}</option>
              <option value="G">{t("revTypeGoldenRap")}</option>
            </select>

            <button
              className="danger"
              onClick={() => deleteNotes(Array.from(multiSelected))}
            >
              {t("revDeleteGroup")}
            </button>
          </div>
        </div>
      )}

      {multiSelected.size <= 1 && sel !== null && selected !== null && (
        <div className="note-inspector">
          <div className="field-group">
            <label>{t("revSyllable")}</label>
            <input
              type="text"
              value={sel.text}
              onChange={(e) => mutate((d) => void (d.notes[selected].text = e.target.value))}
            />
          </div>
          <div className="field-group">
            <label>{t("revStartBeat")}</label>
            <input
              type="number"
              value={sel.start_beat}
              onChange={(e) => {
                const v = parseInt(e.target.value, 10);
                if (!isNaN(v)) mutate((d) => void (d.notes[selected].start_beat = v));
              }}
            />
          </div>
          <div className="field-group">
            <label>{t("revDuration")}</label>
            <input
              type="number"
              min={1}
              value={sel.duration_beats}
              onChange={(e) => {
                const v = parseInt(e.target.value, 10);
                if (!isNaN(v) && v >= 1)
                  mutate((d) => void (d.notes[selected].duration_beats = v));
              }}
            />
          </div>
          <div className="field-group">
            <label>{t("revPitch")}</label>
            <input
              type="number"
              value={sel.pitch}
              onChange={(e) => {
                const v = parseInt(e.target.value, 10);
                if (!isNaN(v)) mutate((d) => void (d.notes[selected].pitch = v));
              }}
            />
          </div>
          <div className="field-group">
            <label>{t("revType")}</label>
            <select
              value={sel.note_type}
              onChange={(e) => mutate((d) => void (d.notes[selected].note_type = e.target.value))}
            >
              <option value=":">{t("revTypeNormal")}</option>
              <option value="*">{t("revTypeGolden")}</option>
              <option value="F">{t("revTypeFreestyle")}</option>
              <option value="R">{t("revTypeRap")}</option>
              <option value="G">{t("revTypeGoldenRap")}</option>
            </select>
          </div>
          <div className="field-group inspector-side">
            <label className="checkbox-line">
              <input
                type="checkbox"
                checked={song.phrase_breaks_after_index.includes(selected)}
                onChange={() => togglePhraseBreak(selected)}
              />
              {t("revPhraseBreak")}
            </label>
            <span className="note-time">
              {t("revNoteTime", {
                start: beatToSec(song, sel.start_beat).toFixed(2),
                dur: (sel.duration_beats * beatDuration(song)).toFixed(2),
              })}
            </span>
            {sel.source != null && (
              <span
                className="note-source"
                style={{ color: isLowConfidenceAnchor(sel) ? LOW_CONFIDENCE_COLOR : SOURCE_COLORS[sel.source] ?? "#9a9aa8" }}
              >
                {sourceLabels[sel.source] ?? sel.source}
                {/* score cru visível pra não fazer o revisor confiar cegamente num threshold arbitrário */}
                {typeof sel.score === "number" && ` (${sel.score.toFixed(2)})`}
              </span>
            )}
            <button className="danger" onClick={() => deleteNote(selected)}>
              {t("revDeleteNote")}
            </button>
          </div>
        </div>
      )}

      {statusMsg && <div className="result-box slim">{statusMsg}</div>}
      {actionError && (
        <div className="error-box">
          <strong>{t("errorPrefix")}</strong> {actionError}
          <p>{t("revActionFailedKept")}</p>
          <button className="secondary" onClick={() => setActionError(null)}>
            {t("revClose")}
          </button>
        </div>
      )}
      {warnings.length > 0 && (
        <div className="error-box" style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
            <strong>{t("revWarnings")}</strong>
            <button
              className="secondary"
              style={{ padding: "3px 10px", fontSize: "0.85em", cursor: "pointer" }}
              onClick={autoFixOverlaps}
            >
              {t("revFixOverlapsAuto")}
            </button>
          </div>
          <ul style={{ margin: 0, paddingLeft: "20px" }}>
            {warnings.map((wr, i) => (
              <li key={i}>{wr}</li>
            ))}
          </ul>
        </div>
      )}
      {!currentAudioFile && <div className="error-box">{t("revNoAudio")}</div>}

      {showTiming && (
        <LyricTimingPanel
          rows={timingRows}
          corrections={lyricFixes}
          onCorrectionChange={handleCorrectionChange}
          settled={settledLines}
          onToggleSettled={toggleSettled}
          onPlayFrom={playFrom}
          onPause={pausePlayback}
          isPlaying={playing}
          hasApproved={approvedText !== null}
          approvedAudioSeconds={approvedAudioSeconds}
          audioSeconds={peaksRef.current?.duration ?? null}
          approvedPath={approvedPath}
          approvedError={approvedError}
          saving={savingApproved}
          onSaveApproved={handleSaveApproved}
          onClose={() => setShowTiming(false)}
        />
      )}

    </div>
  );
}
