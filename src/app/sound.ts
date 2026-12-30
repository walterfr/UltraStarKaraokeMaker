// What the game plays: instrumental, instrumental + backing vocals, original.
export type SoundMode = "instrumental" | "harmonies" | "original";
export const SOUND_MODES: SoundMode[] = ["instrumental", "harmonies", "original"];

export const SOUND_LABEL = {
  instrumental: "soundInstrumental",
  harmonies: "soundHarmonies",
  original: "soundOriginal",
} as const;

/** One sound file of a song folder (python-sidecar/pipeline/song_audio.py). */
export interface SongAudioFile {
  file: string;
  path: string;
  duration: number | null;
  kind: SoundMode | "vocals" | "unknown";
  transpose: number;
  inGame: boolean;
  org: boolean;
}

/** Only a full recording can be separated again. */
export function canRebuildFrom(f: SongAudioFile): boolean {
  return f.kind === "original" || f.kind === "unknown";
}
