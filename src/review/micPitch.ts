// Lógica pura do sing-along (rastro de pitch do microfone na revisão).
// Separada do ReviewScreen pra ser testável com `npm test`, sem React nem DOM
// (só measureMicLatencyMs mexe em Web Audio).
import { scheduleClick } from "./midiKeyboard.ts";
import { effectiveSinger } from "./duet.ts";
import { beatToSec, type USNote, type USSong } from "./songTypes.ts";

export interface MicSample {
  t: number; // segundo da música (audio.currentTime)
  pitch: number; // semitons UltraStar (0 == C4)
  hit?: boolean; // acertou a nota tocando (micHit); ausente fora de nota
}

// Quanto do passado o rastro mantém.
export const MIC_TRAIL_S = 5;
// Clareza mínima do pitchy: abaixo disso é silêncio/ruído, não vira ponto.
export const MIC_CLARITY_MIN = 0.9;
// Faixa de voz cantada (~D2 a ~D6). Fora disso é ruído de sala ou harmônico.
export const MIC_HZ_MIN = 70;
export const MIC_HZ_MAX = 1200;
// Intervalo sem amostra a partir do qual o rastro NÃO liga os pontos - ligar
// atravessando uma pausa desenharia uma reta falsa entre duas notas.
export const MIC_GAP_S = 0.15;

// Mesma fórmula do pitch.py: pitch 0 == C4 == MIDI 60.
export function hzToUltrastarPitch(hz: number): number {
  return 69 + 12 * Math.log2(hz / 440) - 60;
}

// Acrescenta uma leitura do detector ao rastro (muta `trail`) e descarta o que
// saiu da janela. Leituras fracas ou fora da voz não entram, mas a limpeza
// roda sempre.
export function pushMicSample(
  trail: MicSample[],
  hz: number,
  clarity: number,
  t: number,
): void {
  // Música voltou no tempo (usuário clicou mais atrás): o rastro antigo é do
  // "futuro" agora e quebraria o traçado.
  if (trail.length > 0 && trail[trail.length - 1].t > t) trail.length = 0;

  if (clarity >= MIC_CLARITY_MIN && hz >= MIC_HZ_MIN && hz <= MIC_HZ_MAX) {
    trail.push({ t, pitch: hzToUltrastarPitch(hz) });
  }

  const cutoff = t - MIC_TRAIL_S;
  let drop = 0;
  while (drop < trail.length && trail[drop].t < cutoff) drop++;
  if (drop > 0) trail.splice(0, drop);
}

// ---------------------------------------------------------------- acerto

// Dificuldade como no UltraStar: 0 Fácil, 1 Médio, 2 Difícil. Tolerância em
// semitons depois de arredondar o pitch cantado, comparando em módulo 12 (a
// oitava não importa, como no jogo).
export type MicDifficulty = 0 | 1 | 2;
const MIC_TOLERANCE_ST = [2, 1, 0];

/** Distância em semitons ignorando a oitava (0 a 6). */
export function pitchClassDistance(sung: number, target: number): number {
  const d = (((Math.round(sung) - Math.round(target)) % 12) + 12) % 12;
  return Math.min(d, 12 - d);
}

export function micHit(sung: number, target: number, difficulty: MicDifficulty): boolean {
  return pitchClassDistance(sung, target) <= MIC_TOLERANCE_ST[difficulty];
}

/** Nota (não freestyle) tocando no segundo `t`; com dueto filtrado, só a do cantor visível. */
export function micNoteAt(song: USSong, t: number, singer: 0 | 1 | 2 = 0): USNote | null {
  for (let i = 0; i < song.notes.length; i++) {
    const n = song.notes[i];
    if (n.note_type === "F") continue;
    if (song.duet && singer !== 0 && effectiveSinger(song.notes, i) !== singer) continue;
    if (t >= beatToSec(song, n.start_beat) && t < beatToSec(song, n.start_beat + n.duration_beats)) return n;
  }
  return null;
}

/** Fração das amostras do rastro dentro de nota que acertaram; null sem amostra em nota. */
export function micHitRate(trail: MicSample[]): number | null {
  let inNote = 0;
  let hits = 0;
  for (const s of trail) {
    if (s.hit === undefined) continue;
    inNote++;
    if (s.hit) hits++;
  }
  return inNote > 0 ? hits / inNote : null;
}

// ----------------------------------------------------------- calibração

// Atraso do microfone: o app toca cliques e procura no microfone o início de
// cada um (alto-falante) ou da palma do usuário junto com o clique (fones).
export const MIC_CALIB_CLICKS = 6;
export const MIC_CALIB_SPACING_S = 0.7;
// onset procurado até este tanto depois do clique (cliques a 0,7 s um do outro)
const MIC_CALIB_MAX_LAG_S = 0.5;
export const MIC_LATENCY_MAX_MS = 1000;

/** Índice da 1ª amostra com |x| >= limiar, ou -1. */
export function firstAbove(buf: Float32Array, threshold: number): number {
  for (let i = 0; i < buf.length; i++) if (Math.abs(buf[i]) >= threshold) return i;
  return -1;
}

/**
 * Atraso (ms) = mediana de (1º onset depois de cada clique - clique), em
 * segundos do mesmo relógio. null se menos da metade dos cliques foi ouvida.
 * A mediana ignora uma palma fora de hora ou um clique perdido.
 */
export function estimateMicLatencyMs(clicks: number[], onsets: number[]): number | null {
  const lags: number[] = [];
  for (const c of clicks) {
    // 30 ms antes: palma um tico adiantada ainda conta para este clique
    const o = onsets.find((x) => x >= c - 0.03 && x <= c + MIC_CALIB_MAX_LAG_S);
    if (o !== undefined) lags.push(o - c);
  }
  if (lags.length === 0 || lags.length < clicks.length / 2) return null;
  lags.sort((a, b) => a - b);
  const m = lags.length >> 1;
  const median = lags.length % 2 ? lags[m] : (lags[m - 1] + lags[m]) / 2;
  return Math.min(MIC_LATENCY_MAX_MS, Math.max(0, Math.round(median * 1000)));
}

/** Toca os cliques no `ctx` e mede no `analyser` do microfone. Ver estimateMicLatencyMs. */
export async function measureMicLatencyMs(ctx: AudioContext, analyser: AnalyserNode): Promise<number | null> {
  if (ctx.state === "suspended") await ctx.resume();
  const buf = new Float32Array(analyser.fftSize);
  const sr = ctx.sampleRate;
  // o clique sai do alto-falante com a latência de saída (o rastro já usa o tempo ouvido)
  const outLatency = (ctx as AudioContext & { outputLatency?: number }).outputLatency || 0;
  const first = ctx.currentTime + 0.5; // o meio segundo antes mede o ruído da sala
  const clicks = Array.from({ length: MIC_CALIB_CLICKS }, (_, i) => first + i * MIC_CALIB_SPACING_S);
  for (const c of clicks) scheduleClick(ctx, c, 1);
  const end = clicks[clicks.length - 1] + MIC_CALIB_MAX_LAG_S + 0.1;
  const onsets: number[] = [];
  let noise = 0;
  await new Promise<void>((resolve) => {
    const id = setInterval(() => {
      // ponytail: a última amostra do analyser ~ ctx.currentTime (erro de um
      // bloco de áudio, ~3 ms); getOutputTimestamp se precisar de mais
      const now = ctx.currentTime;
      analyser.getFloatTimeDomainData(buf);
      if (now < first - 0.05) {
        for (const x of buf) noise = Math.max(noise, Math.abs(x));
      } else {
        const i = firstAbove(buf, Math.max(0.02, noise * 4));
        if (i >= 0) onsets.push(now - (buf.length - i) / sr);
      }
      if (now > end) {
        clearInterval(id);
        resolve();
      }
    }, 10);
  });
  return estimateMicLatencyMs(clicks.map((c) => c + outLatency), onsets);
}
