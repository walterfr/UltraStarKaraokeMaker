import { test } from "node:test";
import assert from "node:assert/strict";
import { effectiveSinger, fillDuetSingers } from "../src/review/duet.ts";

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
