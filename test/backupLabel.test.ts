import { test } from "node:test";
import assert from "node:assert/strict";
import { backupLabel } from "../src/app/backupLabel.ts";

test("backup id becomes a readable date", () => {
  assert.equal(backupLabel("2026-12-26_21-49", "pl"), "26.12.2026, 21:49");
  assert.equal(backupLabel("2026-12-26_21-49", "pt"), "26/12/2026, 21:49");
  assert.equal(backupLabel("2026-12-26_21-49", "es"), "26/12/2026, 21:49");
  assert.equal(backupLabel("2026-12-26_21-49_2", "pl"), "26.12.2026, 21:49 (2)");
  assert.equal(backupLabel("2026-12-26_21-49", "en"), "2026-12-26, 21:49");
  assert.equal(backupLabel("legacy", "pl"), null);
});
