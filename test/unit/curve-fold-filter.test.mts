import test from 'node:test';
import assert from 'node:assert/strict';
import { analyzeTrack, fitMotion, playback, samplePlayback } from '@matchakit/motion-fit';
import { rejectFoldCubic } from '#motion-fit/window.js';
import type { CubicFit, Insufficient, Sample, Validation } from '#motion-fit/types.js';

type Scored = Extract<Validation, { status: 'stable' | 'unstable' }>;
type Solved = Exclude<CubicFit, Insufficient>;

test('only a shared interior contradiction can reject all cubic alternatives in a fold', () => {
  const stairs = Array.from({ length: 81 }, (_, ms) => ({ ms, px: Math.floor(ms / 10) * 20 }));
  assert.equal(rejectFoldCubic(stairs, 0.5), true);
  assert.equal(rejectFoldCubic(stairs, 200), false);
  assert.equal(rejectFoldCubic(stairs.map(({ ms }) => ({ ms, px: Math.min(60, Math.max(10, ms)) })), 0.5), false);
  assert.equal(rejectFoldCubic(stairs.map(({ ms }) => ({ ms, px: 2 - ms * ms })), 0.5), false);
  assert.ok((analyzeTrack(stairs).cubic as Solved).reasons.includes('large-residual'));
});

test('validation predicts each omitted row as a full solve on retained rows would', () => {
  for (const sign of [-1, 1]) {
    const rows = Array.from({ length: 72 }, (_, i) => ({
      ms: 3.125 + i * 17.33,
      px: sign * (i < 25 ? i * 2 : 50 + 12 * Math.floor((i - 25) / 7)),
    }));
    const full = fitMotion(rows);
    assert.ok((full.cubic as Solved).reasons.includes('large-residual'));
    for (const { phase, sampleCount, maxErrorPx } of (full.validation as Scored).folds) {
      const omitted = (_: Sample, i: number) => i > 0 && i < rows.length - 1 && i % 3 === phase;
      const train = rows.filter((r, i) => !omitted(r, i));
      assert.ok(rejectFoldCubic(train, 0.5));
      const plan = playback(fitMotion(train, { validate: false }));
      const errors = rows.filter(omitted).map(({ ms, px }) =>
        Math.abs(px - samplePlayback(plan, ms - rows[0].ms)));
      assert.equal(errors.length, sampleCount);
      assert.equal(Math.max(...errors), maxErrorPx);
    }
  }
});
