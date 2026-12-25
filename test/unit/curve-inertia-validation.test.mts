import test from 'node:test';
import assert from 'node:assert/strict';
import { fitScrollInertia } from '@matchakit/motion-fit';
import type { ScrollDistanceFold, ScrollInertiaModel } from '#motion-fit/types.js';

type Row = { ms: number; scrollPx: number; box: [number, number, number, number] };
type Trial = { down: Row[]; up: Row[] };

function trial(distance: number, start = 0): Trial {
  const leg = (up: boolean): Row[] => {
    let state = start + (up ? distance : 0);
    return Array.from({ length: 61 }, (_, i) => {
      const scrollPx = start + (up ? distance * Math.exp(-i / 12) : distance * (1 - Math.exp(-i / 12)));
      if (i) state = 0.95 * state + 0.05 * scrollPx;
      return { ms: i * 16, scrollPx, box: [0, 2 * state, 80, 40] };
    });
  };
  return { down: leg(false), up: leg(true) };
}
const trials = [500, 600, 700, 600].map((distance) => trial(distance));
const model = fitScrollInertia(trials);
const validation = model.validation;

function allTrajectories(value: ScrollInertiaModel['validation']) {
  return value.folds.flatMap((fold) => fold.trajectories);
}

test('identifies distance folds used for parameter selection without claiming independence', () => {
  assert.equal(validation.method, 'leave-one-distance-out');
  assert.equal(validation.independent, false);
  assert.equal(validation.status, 'insufficient');
  assert.deepEqual(validation.folds.map((fold) => fold.distancePx), [500, 600, 700]);
  for (const fold of validation.folds) {
    assert(!fold.trainingDistancesPx.includes(fold.distancePx));
    assert.equal(fold.usedForModelSelection, fold.distancePx !== 700);
    assert(fold.supportPx[0] < fold.supportPx[1]);
  }
});

test('retains repeated distances as distinct trials with exact aggregate accounting', () => {
  const trajectories = allTrajectories(validation);
  assert.equal(trajectories.length, 8);
  assert.deepEqual(
    validation.folds.find((fold) => fold.distancePx === 600)!.trajectories.map((item) => item.trialIndex),
    [1, 1, 3, 3],
  );
  assert.equal(new Set(trajectories.map((item) => item.trialIndex + ':' + item.direction)).size, 8);
  for (const field of ['planned', 'observed', 'passing'] as const)
    assert.equal(trajectories.reduce((sum, item) => sum + item[field], 0), validation[field]);
  assert.equal(validation.planned, trials.length * 2 * 61);
  assert.equal(validation.maxErrorPx, Math.max(...trajectories.map((item) => item.maxErrorPx ?? 0)));
  for (const item of trajectories) {
    assert.equal(item.planned, item.observed + item.unmeasured);
    assert(item.passing <= item.observed);
    assert(item.outsideSupport <= item.unmeasured);
    assert.equal(item.peakMiss, null);
  }
});

test('reports contiguous missing ranges including the pre-input frame with physical support gaps', () => {
  const largest = validation.folds.find((fold) => fold.distancePx === 700)!;
  const up = largest.trajectories.find((item) => item.direction === 'up')!;
  assert.equal(up.unsupportedRanges[0].startFrame, 0);
  assert.equal(up.unsupportedRanges[0].startMs, 0);
  assert.equal(up.unsupportedRanges[0].maxSupportGapPx, 100);
  assert.equal(up.unsupportedRanges[0].maxStatePx, 700);
  for (const item of allTrajectories(validation)) {
    let missing = 0;
    for (const [i, range] of item.unsupportedRanges.entries()) {
      assert(range.startFrame <= range.endFrame);
      assert.equal(range.startMs, 16 * range.startFrame);
      assert.equal(range.endMs, 16 * range.endFrame);
      assert(range.maxSupportGapPx > 0);
      assert(range.minStatePx <= range.maxStatePx);
      if (i) assert(item.unsupportedRanges[i - 1].endFrame < range.startFrame - 1);
      missing += range.endFrame - range.startFrame + 1;
    }
    assert.equal(missing, item.outsideSupport);
  }
});

test('preserves separate lower and upper unsupported ranges across a supported interval', () => {
  const shifted = fitScrollInertia([trial(500), trial(600), trial(1000, -20)]);
  const down = shifted.validation.folds
    .find((fold) => fold.distancePx === 1000)!
    .trajectories.find((item) => item.direction === 'down')!;
  assert.equal(down.unsupportedRanges.length, 2);
  assert.equal(down.unsupportedRanges[0].startFrame, 0);
  assert.equal(down.unsupportedRanges[0].minStatePx, -20);
  assert.equal(down.unsupportedRanges[1].endFrame, 60);
  assert(down.unsupportedRanges[0].endFrame < down.unsupportedRanges[1].startFrame - 1);
  assert.equal(
    down.unsupportedRanges.reduce((sum, range) => sum + range.endFrame - range.startFrame + 1, 0),
    down.outsideSupport,
  );
  assert(down.observed > 0);
});

test('reports a supported held-distance miss without excluding it or changing its frame', () => {
  const changed = structuredClone(trials);
  changed[1].down[12].box[0] = 100;
  const result = fitScrollInertia(changed);
  const held = result.validation.folds
    .find((fold) => fold.distancePx === 600)!
    .trajectories.find((item) => item.trialIndex === 1 && item.direction === 'down')!;
  assert.equal(result.validation.status, 'insufficient');
  assert.equal(result.validation.planned, validation.planned);
  assert.equal(held.peakMiss!.frame, 12);
  assert.equal(held.peakMiss!.ms, 192);
  assert.equal(held.peakMiss!.errorPx, 100);
  assert.equal(held.maxErrorPx, 100);
  assert(Number.isFinite(held.peakMiss!.statePx));
  assert(held.passing < held.observed);
});

test('freezes diagnostics and keeps model acceptance ineligible', () => {
  const fold = validation.folds.find((item) => item.distancePx === 700)!;
  const range = fold.trajectories.find((item) => item.direction === 'up')!.unsupportedRanges[0];
  for (const item of [validation, validation.folds, fold, fold.supportPx, fold.trajectories, range])
    assert(Object.isFrozen(item));
  assert.throws(() => (validation.folds as ScrollDistanceFold[]).pop());
  assert.throws(() => { (range as { endFrame: number }).endFrame = 60; });
  assert.equal(model.diagnosticOnly, true);
  assert.equal(model.acceptanceEligible, false);
});
