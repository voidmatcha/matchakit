import test from 'node:test';
import assert from 'node:assert/strict';
import { fitSeekableMotion, probeMotion } from '@matchakit/motion-fit';

const expectedTimesMs = Array.from({ length: 13 }, (_, i) => i * 10);
const seek = (evidence: (ms: number) => object, value = (ms: number) => ms) => fitSeekableMotion({
  expectedTimesMs, maxSamples: 25,
  measure: (ms: number) => ({ ms, px: value(ms), ...evidence(ms) }),
});

test('readback preserves the exact request and the raw seconds round trip', async () => {
  const opts = { expectedTimesMs: [499.999, 500, 500.001], maxSamples: 5 };
  const raw = (ms: number) => (ms / 1000) * 1000;
  const plain = await fitSeekableMotion({ ...opts, measure: (ms) => ({ ms, px: 4 }) });
  const result = await fitSeekableMotion({
    ...opts, measure: (ms) => ({ ms, px: 4, readbackMs: raw(ms), resolutionMs: null }),
  });
  assert.deepEqual(result.requestsMs, plain.requestsMs);
  assert.deepEqual(result.fit, plain.fit);
  assert.equal(plain.acquisition.status, 'unknown');
  assert.deepEqual(plain.acquisition.missingMs, plain.requestsMs);
  assert.equal(result.acquisition.status, 'unknown');
  assert.deepEqual(result.acquisition.readings.map((r) => r.ms), result.requestsMs);
  const end = result.acquisition.readings[2];
  assert.equal(end.readbackMs, raw(500.001));
  assert.notEqual(end.driftMs, 0);
  assert.equal(end.driftMs, end.readbackMs - end.ms);
  assert.deepEqual(result.acquisition.mismatchedMs, []);
  assert.deepEqual(result.acquisition.collisions, []);
  await assert.rejects(fitSeekableMotion({
    ...opts, measure: (ms) => ({ ms: raw(ms), px: 4, readbackMs: raw(ms) }),
  }), /mismatched clock/);
});

test('quantization invalidates clock separation without hiding measured position errors', async () => {
  const coarse = (ms: number) => ({ readbackMs: 10 * Math.round(ms / 10), resolutionMs: 10 });
  const ordinary = await seek(() => ({}));
  const result = await seek(coarse);
  assert.equal(ordinary.status, 'within-budget');
  assert.equal(result.status, 'partial');
  assert.equal(result.fit.holdout.status, 'partial');
  assert.deepEqual(result.fit.holdout.comparison, ordinary.fit.holdout.comparison);
  assert.deepEqual(result.schedule, ordinary.schedule);
  assert.deepEqual(result.requestsMs, ordinary.requestsMs);
  assert.equal(result.acquisition.status, 'conflict');
  assert.equal(result.acquisition.collisions.length, 12);
  assert.deepEqual(result.acquisition.mismatchedMs, result.schedule.holdout);
  assert.equal((await seek(coarse, () => 7)).stationary, null);
  assert.equal((await seek(coarse, (ms: number) => ms + Number(ms === 15))).status, 'over-budget');
});

test('distinct clocks with repeated positions require supplied resolution for separation', async () => {
  const reliable = await seek((ms: number) => ({ readbackMs: ms, resolutionMs: 5 }), () => 7);
  assert.equal(reliable.acquisition.status, 'separated');
  assert.equal(reliable.stationary!.status, 'constant-samples');
  const near = await seek((ms: number) => ({ readbackMs: ms, resolutionMs: 5.01 }));
  assert.equal(near.acquisition.unresolved.length, 24);
  assert.equal(near.acquisition.status, 'conflict');
  const missing = await seek((ms: number) => ms === 55 ? {} : { readbackMs: ms, resolutionMs: 1 });
  assert.equal(missing.acquisition.status, 'unknown');
  assert.deepEqual(missing.acquisition.missingMs, [55]);
  const shifted = await seek((ms: number) => ({ readbackMs: ms + 1e-9, resolutionMs: 1 }));
  assert.equal(shifted.acquisition.mismatchedMs.length, 25);
  const reversed = await seek((ms: number) => ({ readbackMs: ms === 5 ? 11 : ms }));
  assert.deepEqual(reversed.acquisition.reversed, [[5, 10]]);
});

test('readback cannot excuse gaps, nonfinite positions or invalid timing evidence', async () => {
  for (const fields of [
    { readbackMs: null }, { readbackMs: NaN }, { readbackMs: -1 },
    { resolutionMs: 0 }, { resolutionMs: Infinity }, { resolutionMs: '1' },
    { gapBefore: true }, { reason: 'late' }, { px: Infinity },
  ]) await assert.rejects(seek((ms: number) => ({ readbackMs: ms, ...fields })), RangeError);
});

test('paired probes retain both native clocks and suppress an unsupported rate bound', async () => {
  const probe = (other: (ms: number) => number, resolutionMs: number | null = 1) => probeMotion({
    expectedTimesMs: [0, 5, 10], maxSamples: 5, maxErrorPx: 0.5, maxErrorRatePxPerMs: 0,
    measure: (ms: number) => ({
      ms, referencePx: 0, candidatePx: 0, resolutionMs,
      referenceReadbackMs: ms, candidateReadbackMs: other(ms),
    }),
  });
  const good = await probe((ms: number) => ms);
  assert.equal(good.bound!.status, 'conditional');
  const bad = await probe((ms: number) => ms === 5 ? 0 : ms);
  assert.deepEqual(bad.requestsMs, good.requestsMs);
  assert.equal(bad.acquisition.reference.status, 'separated');
  assert.equal(bad.acquisition.candidate.status, 'conflict');
  assert.equal(bad.bound, null);
  assert.equal(bad.stopReason, 'unverified-clock');
  assert.equal((await probe((ms: number) => ms, null)).bound, null);
});

test('a paired seek with differing raw clocks cannot establish a rate bound', async () => {
  const result = await probeMotion({
    expectedTimesMs: [500, 500.001], maxSamples: 2, maxErrorPx: 0.5, maxErrorRatePxPerMs: 0,
    measure: (ms) => ({
      ms, referencePx: 0, candidatePx: 0, resolutionMs: 0.00001,
      referenceReadbackMs: ms, candidateReadbackMs: (ms / 1000) * 1000,
    }),
  });
  assert.deepEqual(result.acquisition.skewMs, [500.001]);
  assert.equal(result.bound, null);
  assert.equal(result.stopReason, 'sample-limit');
});

test('an exact requested gap can widen on the native clock without a collision', async () => {
  const spacing = 1 / 2048;
  const times = Array.from({ length: 13 }, (_, i) => 500 + i * 2 * spacing);
  const run = (raw: (ms: number) => number | undefined, limit = spacing, error = 0) => fitSeekableMotion({
    expectedTimesMs: times, maxSamples: 25, maxGapMs: limit,
    measure: (ms) => ({
      ms, px: (ms - 500) * 2048 + (ms === 500 + spacing ? error : 0),
      readbackMs: raw(ms), resolutionMs: spacing / 2,
    }),
  });
  const exact = await run((ms: number) => ms);
  const round = (ms: number) => (ms / 1000) * 1000;
  const result = await run(round);
  assert.equal(exact.status, 'within-budget');
  assert.deepEqual(result.requestsMs, exact.requestsMs);
  assert.equal(result.acquisition.status, 'separated');
  assert.equal(result.fit.holdout.gaps!.overLimit, 0);
  assert.equal(result.status, 'partial');
  assert.ok(result.acquisition.nativeGaps!.overLimit > 0);
  assert.ok(result.acquisition.nativeGaps!.widestMs > spacing);
  assert.equal((await run(round, spacing * 2)).status, 'within-budget');
  assert.equal((await run(round, spacing, 2)).status, 'over-budget');
  assert.equal((await run(() => undefined)).acquisition.nativeGaps, undefined);
});

test('matching readbacks can still invalidate the requested rate envelope', async () => {
  const times = Array.from({ length: 5 }, (_, i) => 500 + i / 2048);
  const run = (raw: (ms: number) => number, rate: number) => probeMotion({
    expectedTimesMs: times, maxSamples: 9, maxErrorPx: 0.5, maxErrorRatePxPerMs: rate,
    measure: (ms) => ({
      ms, referencePx: 7, candidatePx: 7, resolutionMs: 0.0001,
      referenceReadbackMs: raw(ms), candidateReadbackMs: raw(ms),
    }),
  });
  const exact = await run((ms: number) => ms, 2048);
  const drift = (ms: number) => ms === times[3] ? (ms / 1000) * 1000 : ms;
  const widened = await run(drift, 2048);
  assert.equal(exact.stopReason, 'conditional-bound');
  assert.deepEqual(widened.requestsMs, exact.requestsMs);
  assert.deepEqual(widened.acquisition.skewMs, []);
  assert.equal(widened.stopReason, 'unverified-clock');
  assert.equal(widened.bound, null);
  assert.equal((await run(drift, 1024)).stopReason, 'conditional-bound');
});

test('an inward endpoint drift needs a one-sided rate bound for the uncovered tail', async () => {
  const end = 500 + 4 / 2048;
  const run = (error: number) => probeMotion({
    expectedTimesMs: [500, end], maxSamples: 2, maxErrorPx: 0.5, maxErrorRatePxPerMs: 128,
    measure: (ms) => ({
      ms, referencePx: 0, candidatePx: ms === end ? error : error - 0.25 + 1e-11,
      referenceReadbackMs: (ms / 1000) * 1000, candidateReadbackMs: (ms / 1000) * 1000, resolutionMs: 0.0001,
    }),
  });
  assert.ok((end / 1000) * 1000 < end);
  assert.equal((await run(0.375)).bound!.status, 'conditional');
  assert.equal((await run(0.5)).bound, null);
});
