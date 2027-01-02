// Tipos da tela principal compartilhados entre App.tsx e src/app/.

export type SourceMode = "youtube" | "file";

export interface PipelineResult {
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
  // Idioma da voz diferente do escolhido (D3). Ausente sem auto-transcrição.
  langWarning?: { chosen: string; detected: string; pct: number } | null;
}

// Análise de assets de um pacote na tela de revisão (comando Rust analyze_package).
export interface PackageAnalysis {
  found: boolean;
  source: "ours" | "txt" | "none";
  title: string;
  artist: string;
  hasCover: boolean;
  hasBg: boolean;
  hasVideo: boolean;
  coverPath: string | null;
  bgPath: string | null;
  videoPath: string | null;
  audioPath: string | null;
  txtPath: string | null;
}

export interface LibrarySongItem {
  dir: string;
  title: string;
  artist: string;
  hasCover: boolean;
  hasBg: boolean;
  hasVideo: boolean;
  source: string;
}

export interface EnvCheck {
  sidecarOk: boolean;
  sidecarMsg: string;
  ffmpegOk: boolean;
  vorbisOk: boolean;
  gpuName: string | null;
  gpuVendor: "nvidia" | "amd" | null;
}

export type QueueStatus = "pending" | "running" | "done" | "error" | "cancelled" | "skipped";

export interface QueueItem {
  id: number;
  artist: string;
  title: string;
  // snapshot dos dados do formulário no momento em que foi enfileirada -
  // o mesmo objeto que run_pipeline recebe.
  input: Record<string, unknown>;
  status: QueueStatus;
  result?: PipelineResult;
  error?: string;
  // true quando auxiliares (inclusive song_data.json) foram apagados ao fim da fila.
  cleaned?: boolean;
}

/// Tags básicas lidas do arquivo de áudio (comando Rust read_audio_tags →
/// read_tags.py). Todos os campos podem vir nulos.
export interface AudioTags {
  title: string | null;
  artist: string | null;
  album: string | null;
  year: number | null;
  genre: string | null;
  /// Duração do áudio em segundos (mostrador Música x Letra). Ausente em
  /// sidecar antigo.
  duration?: number | null;
}
