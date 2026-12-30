import { test } from "node:test";
import assert from "node:assert/strict";
import { MIN_COVER, moveSquare, resizeSquare, startSquare } from "../src/app/frameCrop.ts";

test("starts as the biggest square in the middle", () => {
  assert.deepEqual(startSquare(1920, 1080), { x: 420, y: 0, size: 1080 });
});

test("the square never leaves the picture", () => {
  const s = { x: 420, y: 0, size: 1000 };
  assert.deepEqual(moveSquare(s, 9999, 9999, 1920, 1080), { x: 920, y: 80, size: 1000 });
  assert.deepEqual(moveSquare(s, -9999, -9999, 1920, 1080), { x: 0, y: 0, size: 1000 });
  assert.equal(resizeSquare(s, 9999, 9999, 1920, 1080).size, 1080);
});

test("a cover is not smaller than the minimum, unless the video is", () => {
  assert.equal(resizeSquare({ x: 0, y: 0, size: 1000 }, -9999, -9999, 1920, 1080).size, MIN_COVER);
  assert.equal(resizeSquare({ x: 0, y: 0, size: 200 }, -9999, -9999, 320, 200).size, 200);
});
