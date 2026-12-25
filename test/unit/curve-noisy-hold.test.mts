import test from 'node:test';
import assert from 'node:assert/strict';
import { fitSeekableMotion } from '@matchakit/motion-fit';
import type { Sample, SeekReading } from '#motion-fit/types.js';

const expectedTimesMs = Array.from({ length: 51 }, (_, i) => 20 * i);
const baseline = (t: number) => Math.max(0, Math.min(t - 20, 100, 960 - t)) + 0.012 * Math.sin(t);
const run = (
  refineRamps: boolean,
  height: number,
  maxSamples = 450,
  change?: (ms: number) => Partial<SeekReading>,
) => fitSeekableMotion({
  expectedTimesMs, maxSamples, refineRamps,
  measure: (ms) => ({
    ms, px: baseline(ms) + height * Math.max(0, 1 - Math.abs(ms - 427.5) / 1.38),
    readbackMs: ms, resolutionMs: null, ...change?.(ms),
  }),
});

test('a noisy rest can hide a complete excursion with no repeated positions', async () => {
  const prior = await run(false, 11);
  const clean = await run(true, 0);
  const hidden = await run(true, 11);
  assert.equal(prior.status, 'within-budget');
  assert.equal(clean.status, 'within-budget');
  assert.equal(hidden.status, 'over-budget');
  assert.deepEqual(hidden.requestsMs, clean.requestsMs);
  assert.deepEqual(hidden.requestsMs.slice(0, prior.requestsMs.length), prior.requestsMs);
  assert.deepEqual(hidden.training, prior.training);
  assert.deepEqual(hidden.fit.validation, prior.fit.validation);
  assert.deepEqual(hidden.fit.segments, prior.fit.segments);
  assert.deepEqual(hidden.reserved, prior.reserved);
  assert.equal(hidden.acquisition.status, 'unknown');
  assert.ok(hidden.requestsMs.length <= 450);
  for (const r of prior.holdout)
    assert.deepEqual(hidden.holdout[hidden.schedule.holdout.indexOf(r.ms)], r);
  assert.equal((await run(true, 11, 101)).requestsMs.length, 101);
  const t = hidden.requestsMs[prior.requestsMs.length];
  const changed = (row: Partial<Sample>) => run(true, 0, 450, (ms) => ms === t ? row : {});
  for (const bad of [{ px: NaN }, { ms: t + 1 }, { gapBefore: true }, { reason: 'lost' }])
    await assert.rejects(changed(bad), RangeError);
  const conflict = await changed({ readbackMs: 0 });
  assert.equal(conflict.acquisition.status, 'conflict');
  assert.equal(conflict.status, 'partial');
});
