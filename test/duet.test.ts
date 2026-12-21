import { test } from "node:test";
import assert from "node:assert/strict";
import { effectiveSinger, fillDuetBreaks, fillDuetSingers, fixOverlaps, SINGER_COLORS } from "../src/review/duet.ts";

function hexHueDegrees(hex: string): number {
  const r = parseInt(hex.slice(1, 3), 16) / 255;
  const g = parseInt(hex.slice(3, 5), 16) / 255;
  const b = parseInt(hex.slice(5, 7), 16) / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const d = max - min;
  if (d === 0) return 0;
  let h = 0;
  if (max === r) h = ((g - b) / d) % 6;
  else if (max === g) h = (b - r) / d + 2;
  else h = (r - g) / d + 4;
  return (h * 60 + 360) % 360;
}

test("nota sem cantor herda o da anterior; no início vira P1", () => {
  const notes = [{ singer: 0 }, { singer: 2 }, {}, { singer: 3 }, { singer: null }];
  assert.deepEqual(
    notes.map((_, i) => effectiveSinger(notes, i)),
    [1, 2, 2, 3, 3]
  );
});

test("fillDuetSingers não deixa nota 0, que o writer em dueto descartaria", () => {
  const notes: { singer?: number }[] = [{}, { singer: 2 }, { singer: 0 }];
  fillDuetSingers(notes);
  assert.deepEqual(notes.map((n) => n.singer), [1, 2, 2]);
});

// Issue #46: P2 (#ff6bb5 rosa) e Ambos (#b388ff lilás) ficavam parecidos e difíceis de distinguir.
test("SINGER_COLORS (issue #46): evita rosa vs lilás e mantém matizes bem separados (>= 60°)", () => {
  const keys = [1, 2, 3] as const;
  const colors = keys.map((k) => SINGER_COLORS[k]);
  for (const c of colors) {
    assert.match(c, /^#[0-9a-fA-F]{6}$/);
  }
  assert.equal(new Set(colors.map((c) => c.toLowerCase())).size, 3);

  const hues = colors.map(hexHueDegrees);
  for (let i = 0; i < hues.length; i++) {
    for (let j = i + 1; j < hues.length; j++) {
      const diff = Math.abs(hues[i] - hues[j]);
      const angularDist = Math.min(diff, 360 - diff);
      assert.ok(
        angularDist >= 60,
        `Par (${keys[i]}, ${keys[j]}) muito próximo no matiz: ${angularDist.toFixed(1)}°`
      );
    }
  }
});

test("corrigir sobreposições em dueto não encurta nota do outro cantor (issue #52)", () => {
  const run = (singers: number[], duet: boolean) => {
    const notes = [[0, 10], [2, 2], [5, 2]].map(([start_beat, duration_beats], i) => ({
      start_beat,
      duration_beats,
      singer: singers[i],
    }));
    fixOverlaps(notes, duet);
    return notes.map((n) => n.duration_beats);
  };
  assert.deepEqual(run([2, 1, 1], true), [10, 2, 2]);
  assert.deepEqual(run([1, 2, 1], true), [5, 2, 2]); // conflito real com P2 no meio
  assert.deepEqual(run([3, 1, 2], true), [2, 2, 2]); // "ambos" conta nos dois
  assert.deepEqual(run([2, 1, 1], false), [2, 2, 2]); // solo: cantor é ignorado
});

test("harmonia do P2 sem quebra própria quebra junto com o P1 (#55)", () => {
  const n = (start_beat: number, singer: number) => ({ start_beat, duration_beats: 2, singer });
  // P1: 0 4 | 20 24; P2 só faz harmonia em 0 e 20
  const song = { notes: [n(0, 1), n(0, 2), n(4, 1), n(20, 1), n(20, 2), n(24, 1)], phrase_breaks_after_index: [2] };
  fillDuetBreaks(song);
  assert.deepEqual(song.phrase_breaks_after_index, [1, 2]);
  fillDuetBreaks(song);
  assert.deepEqual(song.phrase_breaks_after_index, [1, 2]);
});

test("P2 cantando durante a troca de linha do P1 não ganha quebra", () => {
  const n = (start_beat: number, duration_beats: number, singer: number) => ({ start_beat, duration_beats, singer });
  const song = { notes: [n(0, 2, 1), n(0, 6, 2), n(6, 6, 2), n(10, 2, 1)], phrase_breaks_after_index: [0] };
  fillDuetBreaks(song);
  assert.deepEqual(song.phrase_breaks_after_index, [0]);
});
