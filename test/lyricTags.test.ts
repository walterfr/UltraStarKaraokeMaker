import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dropBrackets, isHeader, splitLanguages, sungText, textByLanguage, unknownTags } from "../src/lyricTags.ts";

const cases = JSON.parse(readFileSync(new URL("./lyric-tags.json", import.meta.url), "utf8"));

test("headers and other brackets", () => {
  for (const l of cases.headers) assert.ok(isHeader(l), l);
  for (const l of cases.sung) assert.ok(!isHeader(l), l);
});

test("a line is split like in the Python code", () => {
  for (const c of cases.lines) {
    const r = splitLanguages(c.line, c.from);
    assert.deepEqual(r.pieces.map((p) => [p.lang, p.text]), c.pieces, c.line);
    assert.equal(r.current, c.to, c.line);
  }
});

test("text without marks, by language, and unknown codes", () => {
  const lyrics = "[Refren]\nKocham cię\n[EN]\nStay\n[PL] tu [GB] teraz";
  assert.equal(sungText(lyrics), "Kocham cię\nStay\ntu teraz");
  assert.deepEqual([...textByLanguage(lyrics)], [["", "Kocham cię\n"], ["en", "Stay\n"], ["pl", "tu teraz\n"]]);
  assert.deepEqual(unknownTags(lyrics), ["GB"]);
});

test("an .lrc keeps only the language tags", () => {
  assert.equal(dropBrackets("[00:01.00][EN] Stay [x]"), "[EN] Stay ");
});
