import { test } from "node:test";
import assert from "node:assert/strict";
import { artistNames, cleanTitle, matchLevel, rankCandidates } from "../src/app/lyricsMatch.ts";

const track = (artistName: string, trackName: string, synced = false, duration = 200) =>
  ({ artistName, trackName, duration, plainLyrics: "la la", syncedLyrics: synced ? "[00:01.00]la" : null });

test("additions in the title are ignored", () => {
  assert.equal(cleanTitle("na zabój (prod. samunowak)"), "na zabój");
  assert.equal(cleanTitle("Piosenka [Official Video] | Nowość"), "Piosenka");
  assert.equal(cleanTitle("(Intro)"), "(Intro)");
});

test("same song under another spelling of the artists", () => {
  assert.equal(matchLevel(track("Męskie Granie Orkiestra", "Nareszcie"), "Igor Herbut, Zalia", "Nareszcie (Męskie Granie 2026)"), "song");
  assert.equal(matchLevel(track("Alien, Majtis", "Na zaboj"), "ALIEN X MAJTIS", "na zabój (prod. samunowak)"), "song");
  assert.deepEqual(artistNames("Kalwi & Remi feat. Guzowianki", "x (Live)"), ["kalwi", "remi", "guzowianki"]);
});

test("a cover is only a title match and another title is no match", () => {
  assert.equal(matchLevel(track("O.N.A.", "Kiedy powiem sobie dość"), "Męskie Granie", "Kiedy powiem sobie dość"), "title");
  assert.equal(matchLevel(track("Opał", "Miłość na zabój"), "Majtis", "na zabój"), null);
});

test("right artist first, then timed, then duration", () => {
  const r = rankCandidates(
    [track("Inny", "Ognisko", true), track("majtis", "ognisko"), track("majtis", "ognisko", true, 260), track("majtis", "ognisko", true, 201)],
    "majtis", "ognisko", 200);
  assert.deepEqual(r.map((c) => [c.track.artistName, c.track.duration, !!c.track.syncedLyrics]),
    [["majtis", 201, true], ["majtis", 260, true], ["majtis", 200, false], ["Inny", 200, true]]);
});
