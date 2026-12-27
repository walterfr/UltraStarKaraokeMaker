import assert from "node:assert/strict";
import test from "node:test";
import { beatDuration, beatToSec, deriveVerses, firstSungBeat, type USSong } from "../src/review/songTypes.ts";

const duet: USSong = {
  title: "Demo", artist: "Demo", mp3_filename: "demo.ogg", bpm: 300, gap_ms: 0,
  version: "1.0", genre: null, year: null, language: null, cover_filename: null,
  video_filename: null, background_filename: null, creator: "test", duet: true,
  notes: [
    { start_beat: 0, duration_beats: 1, pitch: 0, text: "A ", note_type: ":", singer: 1 },
    { start_beat: 1, duration_beats: 1, pitch: 0, text: "B ", note_type: ":", singer: 1 },
    { start_beat: 0, duration_beats: 1, pitch: 0, text: "C ", note_type: ":", singer: 2 },
    { start_beat: 1, duration_beats: 1, pitch: 0, text: "D", note_type: ":", singer: 2 },
  ],
  phrase_breaks_after_index: [0, 2],
};

test("deriveVerses keeps duet singers and phrase breaks separate", () => {
  const verses = deriveVerses(duet, "(empty)");
  assert.deepEqual(verses.map(({ singer, firstNote, text }) => [singer, firstNote, text]), [
    [1, 0, "A"], [1, 1, "B"], [2, 2, "C"], [2, 3, "D"],
  ]);
  assert.deepEqual(deriveVerses(duet, "(empty)", 1).map((v) => v.singer), [1, 1]);
  assert.deepEqual(deriveVerses(duet, "(empty)", 2).map((v) => v.singer), [2, 2]);
});

test("GAP pela 1ª nota: a nota que começa primeiro cai no cursor, mesmo fora de ordem", () => {
  const song: USSong = {
    ...duet,
    bpm: 300,
    gap_ms: 1000,
    notes: [
      { start_beat: 40, duration_beats: 2, pitch: 0, text: "b ", note_type: ":", singer: 2 },
      { start_beat: 12, duration_beats: 2, pitch: 0, text: "a ", note_type: ":", singer: 1 },
    ],
  };
  assert.equal(firstSungBeat(song), 12);
  const cursor = 7.25;
  song.gap_ms = Math.round((cursor - firstSungBeat(song) * beatDuration(song)) * 1000);
  assert.ok(Math.abs(beatToSec(song, 12) - cursor) < 0.001);
});
