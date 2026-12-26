// Testes do src/review/micPitch.ts (sing-along) - rodar com `npm test`.
// Sinais sintéticos: sem microfone, sem Tauri. Cobre a conversão Hz->semitom
// (mesma do pitch.py), o pitchy em cima de senoides e as regras do rastro.
import { test } from "node:test";
import assert from "node:assert/strict";
import { PitchDetector } from "pitchy";
import {
  MIC_GAP_S,
  MIC_TRAIL_S,
  hzToUltrastarPitch,
  pushMicSample,
  type MicSample,
} from "../src/review/micPitch.ts";

const SR = 48000;
const FFT = 2048;

function sine(hz: number): Float32Array {
  const buf = new Float32Array(FFT);
  for (let i = 0; i < FFT; i++) buf[i] = Math.sin((2 * Math.PI * hz * i) / SR);
  return buf;
}

test("Hz -> semitom UltraStar bate em 4 oitavas", () => {
  const cases: [number, number][] = [
    [440, 9],
    [261.63, 0],
    [523.25, 12],
    [196, -5],
  ];
  for (const [hz, expected] of cases) {
    assert.ok(Math.abs(hzToUltrastarPitch(hz) - expected) < 0.01, `${hz} Hz`);
  }
});

test("pitchy + conversão acertam o semitom de tons puros", () => {
  const detector = PitchDetector.forFloat32Array(FFT);
  for (const [hz, expected] of [[440, 9], [261.63, 0], [196, -5]] as const) {
    const [detected, clarity] = detector.findPitch(sine(hz), SR);
    assert.ok(clarity >= 0.9, `clareza ${hz} Hz`);
    assert.ok(Math.abs(hzToUltrastarPitch(detected) - expected) < 0.1, `${hz} Hz`);
  }
});

test("leitura fraca ou fora da voz não entra no rastro", () => {
  const trail: MicSample[] = [];
  pushMicSample(trail, 440, 0.5, 1); // clareza baixa
  pushMicSample(trail, 30, 0.99, 1.1); // grave demais
  pushMicSample(trail, 3000, 0.99, 1.2); // agudo demais
  assert.equal(trail.length, 0);
  pushMicSample(trail, 440, 0.99, 1.3);
  assert.equal(trail.length, 1);
});

test("descarta o que passou da janela de 5s", () => {
  const trail: MicSample[] = [];
  pushMicSample(trail, 440, 0.99, 1);
  pushMicSample(trail, 440, 0.99, 2);
  pushMicSample(trail, 440, 0.99, 1 + MIC_TRAIL_S + 0.5);
  assert.deepEqual(trail.map((s) => s.t), [2, 1 + MIC_TRAIL_S + 0.5]);
});

test("a limpeza roda mesmo quando a leitura nova é descartada", () => {
  const trail: MicSample[] = [];
  pushMicSample(trail, 440, 0.99, 1);
  pushMicSample(trail, 440, 0.1, 1 + MIC_TRAIL_S + 1); // silêncio, mas o tempo andou
  assert.equal(trail.length, 0);
});

test("voltar a música no tempo zera o rastro (sem reta pro futuro)", () => {
  const trail: MicSample[] = [];
  pushMicSample(trail, 440, 0.99, 10);
  pushMicSample(trail, 440, 0.99, 10.1);
  pushMicSample(trail, 440, 0.99, 3); // seek pra trás
  assert.deepEqual(trail.map((s) => s.t), [3]);
});

test("o intervalo de quebra do traçado é maior que um frame e menor que uma sílaba", () => {
  assert.ok(MIC_GAP_S > 1 / 30);
  assert.ok(MIC_GAP_S < 0.5);
});

// ---- acerto por dificuldade e calibração do atraso (J6) ----
import {
  estimateMicLatencyMs,
  firstAbove,
  micHit,
  micHitRate,
  micNoteAt,
  pitchClassDistance,
} from "../src/review/micPitch.ts";

test("distância em módulo 12: oitava não importa, volta pelo lado mais curto", () => {
  assert.equal(pitchClassDistance(12, 0), 0);
  assert.equal(pitchClassDistance(-13, 0), 1);
  assert.equal(pitchClassDistance(11, 0), 1);
  assert.equal(pitchClassDistance(6, 0), 6);
  assert.equal(pitchClassDistance(2.4, 0), 2); // arredonda o cantado
});

test("tolerância: Fácil ±2, Médio ±1, Difícil exato", () => {
  // nota 5 (F4); cantado uma oitava acima + 2 st
  assert.equal(micHit(19, 5, 0), true);
  assert.equal(micHit(19, 5, 1), false);
  assert.equal(micHit(18.4, 5, 1), true); // 18 = +1
  assert.equal(micHit(18.4, 5, 2), false);
  assert.equal(micHit(16.6, 5, 2), true); // 17 = F5
  assert.equal(micHit(8, 5, 0), false); // 3 st fora
});

test("nota tocando no tempo: pula freestyle e respeita o cantor do dueto", () => {
  const song = {
    bpm: 300, // beat = 0,05 s
    gap_ms: 1000,
    duet: true,
    notes: [
      { start_beat: 0, duration_beats: 10, pitch: 3, text: "a", note_type: ":", singer: 1 },
      { start_beat: 0, duration_beats: 10, pitch: 7, text: "b", note_type: ":", singer: 2 },
      { start_beat: 20, duration_beats: 10, pitch: 9, text: "c", note_type: "F", singer: 1 },
    ],
  } as unknown as Parameters<typeof micNoteAt>[0];
  assert.equal(micNoteAt(song, 0.9), null);
  assert.equal(micNoteAt(song, 1.2)?.pitch, 3);
  assert.equal(micNoteAt(song, 1.2, 2)?.pitch, 7);
  assert.equal(micNoteAt(song, 1.5), null); // fim exclusivo (beat 10 = 1,5 s)
  assert.equal(micNoteAt(song, 2.2), null); // freestyle não pontua
});

test("% de acerto só conta amostras dentro de nota", () => {
  assert.equal(micHitRate([{ t: 0, pitch: 0 }]), null);
  const trail: MicSample[] = [
    { t: 0, pitch: 0, hit: true },
    { t: 0.1, pitch: 0, hit: false },
    { t: 0.2, pitch: 0 },
    { t: 0.3, pitch: 0, hit: true },
  ];
  assert.ok(Math.abs((micHitRate(trail) ?? 0) - 2 / 3) < 1e-9);
});

test("atraso = mediana dos onsets, ignora palma fora de hora e clique perdido", () => {
  const clicks = [1, 1.7, 2.4, 3.1, 3.4 + 0.4, 4.5];
  // 120 ms em quase todos, um em 300 ms, um sem onset, ruído antes do 1º clique
  const onsets = [0.5, 1.12, 1.82, 2.52, 3.4, 3.8 + 0.12];
  assert.equal(estimateMicLatencyMs(clicks, onsets), 120);
  // onset levemente antes do clique (palma adiantada) vira 0, não negativo
  assert.equal(estimateMicLatencyMs([1, 2], [0.99, 1.98]), 0);
});

test("atraso sem clique ouvido suficiente = null", () => {
  assert.equal(estimateMicLatencyMs([1, 2, 3, 4], [1.1]), null);
  assert.equal(estimateMicLatencyMs([1, 2], []), null);
});

test("onset no buffer: 1ª amostra acima do limiar", () => {
  const buf = new Float32Array(100);
  buf[40] = -0.3;
  buf[60] = 0.5;
  assert.equal(firstAbove(buf, 0.2), 40);
  assert.equal(firstAbove(buf, 0.6), -1);
});
