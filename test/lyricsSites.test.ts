import { test } from "node:test";
import assert from "node:assert/strict";
import { lyricsSiteFor } from "../src/app/lyricsSites.ts";

test("only languages with their own site get a button", () => {
  assert.equal(lyricsSiteFor("pl")?.domain, "tekstowo.pl");
  assert.equal(lyricsSiteFor("pt")?.domain, "letras.mus.br");
  assert.equal(lyricsSiteFor("en"), null);
  assert.equal(lyricsSiteFor("constructor"), null);
});
