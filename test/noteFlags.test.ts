import { test } from "node:test";
import assert from "node:assert/strict";
import { isPitchOutlier } from "../src/review/noteFlags.ts";
import type { USNote } from "../src/review/songTypes.ts";

const note = (pitch: number, singer: number): USNote => ({
  start_beat: 0, duration_beats: 1, pitch, text: "la", note_type: ":", singer,
});

test("harmonia P1/P2 intercalada não vira salto de pitch (issue #55)", () => {
  const notes = [note(0, 1), note(12, 2), note(1, 1), note(13, 2), note(0, 1), note(12, 2)];
  const flagged = (duet: boolean) => notes.filter((_, i) => isPitchOutlier(notes, i, duet)).length;
  assert.equal(flagged(true), 0);
  assert.equal(flagged(false), 4); // solo: o mesmo desenho é suspeito de verdade
});

test("salto real dentro do mesmo cantor continua marcado em dueto", () => {
  const notes = [note(0, 1), note(12, 2), note(7, 1), note(12, 2), note(0, 1)];
  assert.equal(isPitchOutlier(notes, 2, true), true);
  assert.equal(isPitchOutlier(notes, 0, true), false); // sem vizinha anterior
});

test("a jump the user confirmed leaves the doubtful list", () => {
  const notes = [note(0, 1), note(7, 1), note(0, 1)];
  assert.equal(isPitchOutlier(notes, 1, false), true);
  notes[1].source = "confirmed";
  assert.equal(isPitchOutlier(notes, 1, false), false);
});
