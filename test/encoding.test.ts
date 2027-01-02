// The preview of "Text encoding".
import { test } from "node:test";
import assert from "node:assert/strict";
import { backupTime, compareWords } from "../src/app/encoding.ts";

test("only the words that differ are marked", () => {
  assert.deepEqual(compareWords("p³ynie ³ódŸ przez rzekê", "płynie łódź przez rzekę").then, [
    { text: "płynie", differs: true }, { text: " ", differs: false }, { text: "łódź", differs: true },
    { text: " przez ", differs: false }, { text: "rzekę", differs: true },
  ]);
  assert.deepEqual(compareWords("tak samo", "tak samo").now, [{ text: "tak samo", differs: false }]);
  // another number of words (a wrong character became a space): nothing is claimed
  assert.ok(compareWords("a b c", "a b").now.every((p) => !p.differs));
});

test("time of a backup from its folder", () => {
  assert.equal(backupTime("2026-12-27_19-05-10_full"), "2026-12-27 19:05");
  assert.equal(backupTime("moja kopia"), "moja kopia");
});
