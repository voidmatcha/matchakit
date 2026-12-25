import test from 'node:test';
import assert from 'node:assert/strict';
import { fitSeekableMotion } from '@matchakit/motion-fit';

const expectedTimesMs = Array.from({ length: 51 }, (_, i) => 20 * i);
const wave = (ms: number) => Math.round(40 * Math.sin(ms * Math.PI / 500 + 0.17)) / 8;
const seek = (refineRamps: boolean, height: number, extra?: (ms: number) => object) => fitSeekableMotion({
  expectedTimesMs, refineRamps, maxSamples: 490,
  measure: (ms) => ({
    ms, readbackMs: ms, px: wave(ms) + height * Math.max(0, 1 - Math.abs(ms - 377.5) / 2.2),
    ...extra?.(ms),
  }),
});

test('a rounded reversal can hide motion between repeated levels', async () => {
  const base = await seek(false, 12);
  const clean = await seek(true, 0);
  const result = await seek(true, 12);
  assert.ok(base.training.some((r, i, rows) => rows[i - 1]?.px === r.px));
  assert.equal(base.status, 'within-budget');
  assert.equal(clean.status, 'within-budget');
  assert.equal(result.status, 'over-budget');
  assert.deepEqual(result.requestsMs, clean.requestsMs);
  assert.deepEqual(result.requestsMs.slice(0, base.requestsMs.length), base.requestsMs);
  assert.deepEqual(result.training, base.training);
  assert.deepEqual(result.fit.segments, base.fit.segments);
  assert.deepEqual(result.fit.validation, base.fit.validation);
  assert.deepEqual(result.reserved, base.reserved);
  assert.equal(result.acquisition.status, 'unknown');
  assert.equal(result.fit.holdout.coveredIntervals, result.training.length - 1);
  const newTime = result.requestsMs[base.requestsMs.length];
  for (const invalid of [{ ms: newTime + 1 }, { gapBefore: true }, { px: NaN }])
    await assert.rejects(seek(true, 0, (ms) => ms === newTime ? invalid : {}), RangeError);
  const conflict = await seek(true, 0, (ms) => ms === newTime ? { readbackMs: 0 } : {});
  assert.equal(conflict.acquisition.status, 'conflict');
  assert.equal(conflict.status, 'partial');
});

test('rounded monotone motion gets separate diagnostics without becoming a training scan', async () => {
  const run = (refineRamps: boolean, excursion: number) => fitSeekableMotion({
    expectedTimesMs, refineRamps, maxSamples: 500,
    measure: (ms) => ({
      ms, readbackMs: ms, resolutionMs: 0.001,
      px: Math.round(90 * (ms / 1000) ** 2) / 8 +
        excursion * Math.max(0, 1 - Math.abs(ms - 317.5) / 2),
    }),
  });
  const base = await run(false, 13);
  const clean = await run(true, 0);
  const result = await run(true, 13);
  assert.equal(base.status, 'within-budget');
  assert.equal(clean.status, 'within-budget');
  assert.equal(result.status, 'over-budget');
  assert.equal(result.acquisition.status, 'separated');
  assert.deepEqual(result.training, base.training);
  assert.deepEqual(result.fit.validation, base.fit.validation);
  assert.deepEqual(result.reserved, base.reserved);
  assert.deepEqual(result.requestsMs.slice(0, base.requestsMs.length), base.requestsMs);
  assert.deepEqual(result.requestsMs, clean.requestsMs);
  assert.ok(result.requestsMs.length <= 500);
});
