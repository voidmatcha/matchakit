import assert from 'node:assert/strict';
import test from 'node:test';
import { fitMotion, fitSeekableMotion } from '@matchakit/motion-fit';
import type { SeekableResult } from '@matchakit/motion-fit';
const times = Array.from({ length: 13 }, (_, i) => 10 * i);
const run = (maxSamples: number, maxGapMs?: number, fn = (ms: number) => ms) => fitSeekableMotion({
  expectedTimesMs: times, maxSamples,
  ...(maxGapMs === undefined ? {} : { maxGapMs }),
  measure: (ms) => ({ ms, px: fn(ms) }),
});

test('gap probes preserve the complete acquisition prefix and reveal a short return excursion', async () => {
  const pulse = (ms: number) => ms + (ms > 6 && ms < 9 ? 8 : 0);
  const ordinary = await run(220, undefined, pulse);
  assert.equal(ordinary.status, 'within-budget');
  const clean = await run(220, 1);
  const found = await run(220, 1, pulse);
  assert.deepEqual(found.requestsMs.slice(0, ordinary.requestsMs.length), ordinary.requestsMs);
  assert.deepEqual(found.schedule, clean.schedule);
  assert.deepEqual(found.reserved, ordinary.reserved);
  assert.deepEqual(found.training, ordinary.training);
  assert.deepEqual(found.fit.validation, ordinary.fit.validation);
  assert.equal(found.status, 'over-budget');
  assert.equal(clean.status, 'within-budget');
  assert.equal(found.fit.holdout.gaps!.overLimit, 0);
  assert.ok(found.fit.holdout.gaps!.widestMs <= 1);
  assert.equal(found.requestsMs.length, new Set(found.requestsMs).size);
  assert.ok(found.requestsMs.length <= 220);
  assert.deepEqual(found.fit, fitMotion(found.training, { holdout: found.holdout, schedule: found.schedule }));
});

test('insufficient coverage stays partial and never hides a miss', async () => {
  const partial = await run(42, 0.1);
  assert.equal(partial.requestsMs.length, 42);
  assert.equal(partial.status, 'partial');
  assert.ok(partial.fit.holdout.gaps!.overLimit > 0);
  const mismatch = await run(42, 0.1, (ms) => ms + Number(ms === 5));
  assert.equal(mismatch.status, 'over-budget');
  assert.equal(mismatch.fit.holdout.gaps!.overLimit, partial.fit.holdout.gaps!.overLimit);
  const rest = await run(220, 1, (ms) => (ms > 6 && ms < 9 ? 8 : 0));
  assert.equal(rest.stationary!.status, 'variation-observed');
  assert.equal(rest.status, 'no-fit');
});

test('the requested gap is checked before measuring and cannot spend unavailable reads', async () => {
  for (const maxGapMs of [0, -1, null, false, '10', NaN, Infinity]) {
    let reads = 0;
    await assert.rejects(run(80, maxGapMs as never, () => ++reads), /maxGapMs/);
    assert.equal(reads, 0);
  }
  const limited = await run(25, Number.MIN_VALUE);
  assert.equal(limited.status, 'partial');
  assert.equal(limited.requestsMs.length, 25);
  const relaxed = await run(210, 20);
  assert.deepEqual(relaxed.requestsMs, (await run(210)).requestsMs);
});

test('fractional limits use the actual represented gaps and spend spare reads on rounding', async () => {
  const sample = (maxSamples: number) => fitSeekableMotion({
    expectedTimesMs: [0, 1, 2],
    maxSamples,
    maxGapMs: 0.1,
    measure: (ms) => ({ ms, px: 10 * ms }),
  });
  const filled = await sample(60);
  const gaps = filled.fit.holdout.gaps;
  assert.equal(gaps!.overLimit, 0);
  assert.ok(gaps!.widestMs <= 0.1);
  assert.ok(filled.requestsMs.length < 60);
  const limited = await sample(21);
  assert.ok(limited.fit.holdout.gaps!.overLimit > 0);
  assert.equal(limited.status, 'partial');
  assert.equal(limited.acceptanceEligible, false);
});

test('recorded coverage is recomputed from both clocks and never replaces a missing read', async () => {
  const result = await run(220, 1);
  const replay = (schedule: SeekableResult['schedule']) => fitMotion(result.training, { holdout: result.holdout, schedule });
  assert.throws(() => replay({ ...result.schedule, maxGapMs: 0 }), /maxGapMs/);
  assert.throws(() => replay({ ...result.schedule, holdout: result.schedule.holdout.slice(1) }), /count/);
  assert.equal(replay({ ...result.schedule, maxGapMs: 0.5 }).holdout!.status, 'partial');
  const { fit, holdout } = result.schedule;
  assert.equal(replay({ fit, holdout }).holdout!.gaps, undefined);
});
