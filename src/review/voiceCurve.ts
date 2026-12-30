// The measured line of the voice: from the raw pitch to what is drawn under the
// notes. Pure functions; the measuring is python-sidecar/pipeline/voice_curve.py.

export interface RawCurve {
  /** seconds between two values */
  step: number;
  /** hundredths of a semitone from C4; null = nobody sings */
  p: (number | null)[];
  /** confidence, 0-100 */
  c: number[];
}
/** Semitones from C4 (NaN = nothing to draw) and which frames are uncertain. */
export interface VoiceCurve {
  step: number;
  pitch: Float32Array;
  unsure: Uint8Array;
}

const MEDIAN_HALF = 3; // 7 points, about 100 ms
const MIN_RUN = 5; // frames: shorter blips are noise
const JUMP = 8; // semitones: a new piece of the line starts
const LONGEST_FIX = 40; // frames: a longer piece an octave away is really sung there
const NEIGHBOUR_GAP = 20; // frames of silence allowed next to a wrong piece
const MAX_DRAWN_JUMP = 4; // semitones: the line is not drawn across a bigger step
const SURE = 55; // the confidence the generator asks for (pipeline/pitch.py)

function median(values: number[]): number {
  const s = [...values].sort((a, b) => a - b);
  return s[s.length >> 1];
}

/** [from, to) of the pieces without silence; `jump`: also cut at bigger steps. */
export function runs(pitch: Float32Array, jump = Infinity): [number, number][] {
  const out: [number, number][] = [];
  let from = -1;
  for (let i = 0; i <= pitch.length; i++) {
    const on = i < pitch.length && !Number.isNaN(pitch[i]);
    if (from >= 0 && (!on || Math.abs(pitch[i] - pitch[i - 1]) >= jump)) {
      out.push([from, i]);
      from = -1;
    }
    if (on && from < 0) from = i;
  }
  return out;
}

/** The measurement without single wrong jumps (median) and short octave errors. */
export function prepareCurve(raw: RawCurve): VoiceCurve {
  const pitch = Float32Array.from(raw.p, (p) => (p === null ? NaN : p / 100));
  const unsure = Uint8Array.from(raw.c, (c) => (c < SURE ? 1 : 0));

  // a short piece exactly an octave from both neighbours: an octave error
  const parts = runs(pitch, JUMP).map(([a, b]) => ({ a, b, mid: median(Array.from(pitch.subarray(a, b))) }));
  for (let k = 1; k < parts.length - 1; k++) {
    const { a, b, mid } = parts[k];
    const before = parts[k - 1];
    const after = parts[k + 1];
    if (b - a > LONGEST_FIX || a - before.b > NEIGHBOUR_GAP || after.a - b > NEIGHBOUR_GAP) continue;
    const octave = mid > before.mid ? 12 : -12;
    if (Math.abs(mid - octave - before.mid) > 2.5 || Math.abs(mid - octave - after.mid) > 2.5) continue;
    for (let i = a; i < b; i++) pitch[i] -= octave;
    parts[k].mid -= octave;
  }

  for (const [a, b] of runs(pitch)) {
    if (b - a < MIN_RUN) {
      pitch.fill(NaN, a, b);
      continue;
    }
    const src = Array.from(pitch.subarray(a, b));
    src.forEach((_, i) => {
      // the window shrinks towards the ends, evenly on both sides
      const h = Math.min(MEDIAN_HALF, i, src.length - 1 - i);
      pitch[a + i] = median(src.slice(i - h, i + h + 1));
    });
  }
  return { step: raw.step, pitch, unsure };
}

/**
 * Whole octaves between the notes and the voice: charts made elsewhere are
 * often written an octave lower or higher than they are sung.
 */
export function octaveOffset(curve: VoiceCurve, notes: { t0: number; t1: number; pitch: number }[]): number {
  const diffs: number[] = [];
  for (const n of notes) {
    for (let i = Math.max(0, Math.ceil(n.t0 / curve.step)); i < Math.min(curve.pitch.length, n.t1 / curve.step); i += 3) {
      if (!Number.isNaN(curve.pitch[i]) && !curve.unsure[i]) diffs.push(n.pitch - curve.pitch[i]);
    }
  }
  return diffs.length ? 12 * Math.round(median(diffs) / 12) || 0 : 0;
}

/** Draws the visible part: a wide soft line with a thin bright one inside. */
export function drawVoiceCurve(
  ctx: CanvasRenderingContext2D,
  curve: VoiceCurve,
  offset: number,
  view: { start: number; end: number; semitoneH: number; xOf: (t: number) => number; yOf: (pitch: number) => number },
) {
  const { pitch, unsure, step } = curve;
  const sure = new Path2D();
  const doubtful = new Path2D();
  const last = Math.min(pitch.length - 1, Math.ceil(view.end / step));
  let previous: Path2D | null = null;
  for (let i = Math.max(1, Math.floor(view.start / step)); i <= last; i++) {
    if (!(Math.abs(pitch[i] - pitch[i - 1]) <= MAX_DRAWN_JUMP)) { // NaN too
      previous = null;
      continue;
    }
    const path = unsure[i] ? doubtful : sure;
    if (path !== previous) path.moveTo(view.xOf((i - 1) * step), view.yOf(pitch[i - 1] + offset));
    path.lineTo(view.xOf(i * step), view.yOf(pitch[i] + offset));
    previous = path;
  }
  ctx.save();
  ctx.lineCap = ctx.lineJoin = "round";
  for (const [path, color] of [[sure, "#38f0ff"], [doubtful, "#a06bff"]] as const) {
    ctx.strokeStyle = color;
    ctx.globalAlpha = 0.25;
    ctx.lineWidth = Math.min(26, Math.max(9, view.semitoneH * 1.2));
    ctx.stroke(path);
    ctx.globalAlpha = 0.9;
    ctx.lineWidth = 2;
    ctx.stroke(path);
  }
  ctx.restore();
}
