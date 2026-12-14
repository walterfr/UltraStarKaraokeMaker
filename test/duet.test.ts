import { test } from "node:test";
import assert from "node:assert/strict";
import { effectiveSinger, fillDuetSingers, SINGER_COLORS } from "../src/review/duet.ts";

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
