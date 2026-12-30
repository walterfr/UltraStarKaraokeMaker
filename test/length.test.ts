import { test } from "node:test";
import assert from "node:assert/strict";
import { formatLength, lengthDifference, lengthDiffers } from "../src/app/length.ts";

test("a video of another length is noticed, a few seconds are not", () => {
  assert.equal(lengthDiffers(200, 204.9), false);
  assert.equal(lengthDiffers(200, 206), true);
  assert.equal(lengthDiffers(200, 0), false); // length of the song not known
  assert.equal(lengthDifference(250.4, 200), 50);
  assert.equal(formatLength(50), "50 s");
  assert.equal(formatLength(184.6), "3:05");
});
