import test from 'node:test';
import assert from 'node:assert/strict';
import { fitSeekableMotion } from '@matchakit/motion-fit';
import type { Validation } from '@matchakit/motion-fit';
type Scored = Extract<Validation, { status: 'stable' | 'unstable' }>;

function capture(
  n: number,
  seeds: number[],
  maxSamples = 700,
  sign = 1,
  delta: (ms: number) => number = () => 0,
) {
  const offsets = [0, 0.625, 1];
  const sourceClock = { delayMs: 0, durationMs: 960, offsets, progress: offsets };
  const expectedTimesMs = [...Array.from({ length: 13 }, (_, i) => (600 * i) / 13), ...seeds, 960];
  return fitSeekableMotion({
    expectedTimesMs,
    maxSamples,
    sourceClock,
    measure(ms) {
      const px = ms < 600 ? 300 * (1 - (1 - ms / 600) ** 2) : 300 - 15 * Math.floor(n * (ms - 600) / 360);
      return { ms, px: sign * px + delta(ms) };
    },
  });
}

test('a moving leg stays constrained when its first plateau marker is withheld', async () => {
  const result = await capture(5, [657, 726, 799, 867, 935]);
  assert.equal(result.status, 'within-budget');
  assert.equal((result.fit.sourceTiming!.validation as Scored).prediction.status, 'within-budget');
});

test('extra jump checks catch early, late and isolated errors outside training', async () => {
  const seeds = [657, 726, 799, 867, 935];
  const clean = await capture(5, seeds);
  const cut = 744;
  for (const delta of [
    (ms: number) => (ms > cut && ms < cut + 0.00002 ? 15 : 0),
    (ms: number) => (ms < cut && ms > cut - 0.00002 ? -15 : 0),
    (ms: number) => (Math.abs(ms - cut) < 0.00002 ? 50 : 0),
  ]) {
    const result = await capture(5, seeds, 700, 1, delta);
    assert.deepEqual(result.training, clean.training);
    assert.deepEqual(result.reserved, clean.reserved);
    assert.equal(result.status, 'over-budget');
    assert.ok(result.fit.holdout.comparison!.maxErrorPx >= 15);
  }
});

test('extra reverse-motion reads preserve budgets, fold membership and independent midpoints', async () => {
  const seeds = [657, 726, 799, 867, 935];
  const full = await capture(5, seeds, 700, -1);
  const cap = 220;
  const tight = await capture(5, seeds, cap, -1);
  assert.ok(tight.requestsMs.length <= cap);
  assert.ok(tight.requestsMs.length < full.requestsMs.length);
  assert.equal(new Set(full.requestsMs).size, full.requestsMs.length);
  assert.equal(full.requestsMs.length, full.training.length + full.holdout.length);
  assert.deepEqual(tight.reserved.timesMs, full.reserved.timesMs);
  for (const [i, sample] of tight.training.entries()) {
    const j = full.training.findIndex((r) => r.ms === sample.ms);
    assert.equal(j % 3, i % 3);
    assert.deepEqual(full.training[j], sample);
  }
  for (const sample of tight.holdout)
    assert.deepEqual(full.holdout.find((r) => r.ms === sample.ms), sample);
  assert.equal((tight.fit.sourceTiming!.validation as Scored).prediction.status, 'over-budget');
  assert.equal(full.status, 'within-budget');
  assert.equal((full.fit.sourceTiming!.validation as Scored).prediction.status, 'within-budget');
});
