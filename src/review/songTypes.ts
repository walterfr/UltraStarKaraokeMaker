// Modelo da música na Revisão (song_data.json) e conversões beat <-> segundos.

export interface USNote {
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
  // Dueto: 0 solo, 1 P1, 2 P2, 3 ambos (ver duet.ts). Ignorado fora de dueto.
  singer?: number;
}

export interface USSong {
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
  duet?: boolean;
  p1_name?: string | null;
  p2_name?: string | null;
}

export interface ReviewData {
  song: USSong;
  audioPath: string | null;
  vocalsPath: string | null;
  outDir: string;
  /** Raw _synced_lyrics.lrc of the package, when the package still has one. */
  syncedLyrics: string | null;
  /** Link this package was generated from, when it can still be recovered. */
  sourceUrl: string | null;
}

export interface SaveResult {
  txtPath: string;
  warnings: string[];
}

// ---- conversões beat <-> segundos (fórmula oficial do UltraStar:
// tempo_real = gap + beat * 60 / (BPM * 4); o jogo multiplica o BPM da tag
// por 4 internamente) ----
export function beatDuration(song: USSong): number {
  return 60 / (song.bpm * 4);
}
export function beatToSec(song: USSong, beat: number): number {
  return song.gap_ms / 1000 + beat * beatDuration(song);
}

// Um "verso" = trecho entre quebras de frase; alimenta o painel lateral de
// navegação (clicar num verso pula a viewport e seleciona a 1ª nota dele).
export interface Verse {
  firstNote: number;
  text: string;
  time: number; // segundos do início do verso
}

export function deriveVerses(song: USSong, noTextFallback: string): Verse[] {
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
