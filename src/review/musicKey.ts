import type { USNote } from "./songTypes";

// Pitch do UltraStar é relativo ao C4 (dó central): pitch 0 = C4 = MIDI 60.
const NOTE_NAMES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];
export function pitchName(pitch: number): string {
  const midi = pitch + 60;
  const name = NOTE_NAMES[((midi % 12) + 12) % 12];
  const octave = Math.floor(midi / 12) - 1;
  return `${name}${octave}`;
}

const MAJOR_SCALE_SEMITONES = [0, 2, 4, 5, 7, 9, 11];
const MINOR_SCALE_SEMITONES = [0, 2, 3, 5, 7, 8, 10];
const KRUMHANSL_MAJOR = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88];
const KRUMHANSL_MINOR = [6.33, 2.68, 3.52, 5.38, 2.60, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17];

export const ALL_MUSICAL_KEYS: string[] = [
  ...NOTE_NAMES.map((n) => `${n} major`),
  ...NOTE_NAMES.map((n) => `${n} minor`),
];

export function extractKeyFromTags(tags?: string | null): string | null {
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

export function detectKeyFromNotes(notes: USNote[]): string {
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

export function quantizePitchToKey(pitch: number, keyStr: string, neighborPitch: number | null): number {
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
