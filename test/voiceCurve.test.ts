import { test } from "node:test";
import assert from "node:assert/strict";
import { octaveOffset, prepareCurve, runs } from "../src/review/voiceCurve.ts";

const rep = (n: number, v: number | null) => Array<number | null>(n).fill(v);
const raw = (p: (number | null)[], c = 90) => ({ step: 0.016, p, c: p.map((v) => (v === null ? 0 : c)) });

test("a short piece an octave away from both neighbours comes back", () => {
  assert.equal(prepareCurve(raw([...rep(40, 500), ...rep(10, 1700), ...rep(40, 500)])).pitch[45], 5);
});

test("a long jump by an octave is really sung", () => {
  assert.equal(prepareCurve(raw([...rep(60, 500), ...rep(60, 1700), ...rep(60, 500)])).pitch[90], 17);
});

test("one wrong frame disappears, a step between two notes stays", () => {
  assert.equal(prepareCurve(raw([...rep(20, 0), 500, ...rep(20, 0)])).pitch[20], 0);
  const { pitch } = prepareCurve(raw([...rep(20, 0), ...rep(20, 400)]));
  assert.deepEqual([pitch[19], pitch[20]], [0, 4]);
});

test("nothing is drawn in silence and short blips are noise", () => {
  const { pitch } = prepareCurve(raw([...rep(20, 0), ...rep(10, null), ...rep(20, 700), null, 300, 300, null]));
  assert.deepEqual(runs(pitch), [[0, 20], [30, 50]]);
});

test("a chart written an octave lower moves the curve by whole octaves only", () => {
  const curve = prepareCurve(raw(rep(100, 1300)));
  assert.equal(octaveOffset(curve, [{ t0: 0, t1: 1, pitch: 0 }]), -12);
  assert.equal(octaveOffset(curve, [{ t0: 0, t1: 1, pitch: 11 }]), 0);
  assert.equal(octaveOffset(curve, []), 0);
  assert.equal(octaveOffset(prepareCurve(raw(rep(100, 1300), 40)), [{ t0: 0, t1: 1, pitch: 0 }]), 0);
});
