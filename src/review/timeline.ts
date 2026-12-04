import type { USNote } from "./songTypes";

/** Reduz um AudioBuffer a `buckets` picos (máximo absoluto por janela). */
export function computePeaks(buffer: AudioBuffer, buckets: number): Float32Array {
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
export const RULER_H = 24;
export const WAVE_H = 72;
export const NOTE_EDGE_PX = 6; // zona de "pegar a borda" para redimensionar
export const MIN_PX_PER_SEC = 8;
export const MAX_PX_PER_SEC = 800;

export interface PitchScale {
  laneTop: number;
  laneH: number;
  pMin: number;
  pMax: number;
  semitoneH: number;
  yOfPitch: (p: number) => number;
}

export function computePitchScale(notes: USNote[], canvasH: number): PitchScale {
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

export type DragMode =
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
