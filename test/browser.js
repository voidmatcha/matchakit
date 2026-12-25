import { fitLinear, compareMotion, assertMotion, probeMotion } from '@matchakit/motion-fit';
import { compareMotion as compare } from '@matchakit/motion-fit/compare';
import { assertMotion as assert } from '@matchakit/motion-fit/assert';
import { probeMotion as probe } from '@matchakit/motion-fit/probe';
import { inspectCaptureTiming } from '@matchakit/capture-ready';
const track = [0, 1, 2, 3, 4].map((i) => ({ ms: i * 50, px: i * 5 }));
const wrong = track.map((v, i) => (i === 2 ? { ...v, px: 16 } : v));
function timing(afterMs) {
  return inspectCaptureTiming({ requestedMs: 450, beforeMs: 460, afterMs, earlyMs: 5, lateMs: 100 }).status;
}
let mismatch;
try {
  assertMotion(track, wrong, { maxErrorPx: 0 });
} catch (error) {
  mismatch = error.name;
}
globalThis.measurement = {
  sameImports: compare === compareMotion && assert === assertMotion && probe === probeMotion,
  gap: compare(track, wrong).maxErrorPx,
  unchanged: compare(track, track).maxErrorPx,
  linear: fitLinear(track).maxErrorPx,
  mismatch,
  early: timing(420),
  ok: timing(480),
  late: timing(565),
};
import * as publicProbe from '@matchakit/motion-fit/probe';
if (Object.keys(publicProbe).sort().join(',') !== 'keyframeTimes,probeMotion')
  throw Error('Undocumented exports');
