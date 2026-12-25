import test from 'node:test';
import assert from 'node:assert/strict';
import { fitMotion, fitSeekableMotion } from '@matchakit/motion-fit';
import type { SegmentedMotion } from '@matchakit/motion-fit';
type Segmented = SegmentedMotion;

const expectedTimesMs = Array.from({ length: 51 }, (_, i) => 20 * i);
const step = (ms: number) => ms < 389 ? 0 : ms < 414 ? 80 : 30;
const run = (maxSamples: number, px: (ms: number) => number = step) => fitSeekableMotion({
  expectedTimesMs, maxSamples, refineRamps: true,
  measure: (ms) => ({ ms, px: px(ms) }),
});

test('subdivide centered jumps from a return scan while retaining earlier checks', async () => {
  const prior = await run(338);
  const full = await run(357);
  assert.deepEqual(full.requestsMs.slice(0, prior.requestsMs.length), prior.requestsMs);
  assert.equal(full.fineTimesMs?.length, 6);
  assert.equal(full.fit.validation.status, 'unstable');
  assert.ok(full.fit.validation.reasons.includes('unresolved-step-time'));
  for (const [i, g] of (full.fit.segments as Segmented).jumpBrackets!.entries()) {
    const old = (prior.fit.segments as Segmented).jumpBrackets![i];
    assert.ok(g.after.ms - g.before.ms < old.after.ms - old.before.ms);
    assert.ok(g.estimatedMs > g.before.ms && g.estimatedMs <= g.after.ms);
  }
  for (const [i, ms] of prior.schedule.fit.entries()) assert.equal(full.schedule.fit.indexOf(ms) % 3, i % 3);
  for (const r of prior.holdout) assert.deepEqual(full.holdout[full.schedule.holdout.indexOf(r.ms)], r);
  const { holdout, schedule, fineTimesMs } = full;
  assert.deepEqual(fitMotion(full.training, { holdout, schedule, fineTimesMs }), full.fit);
  const withheld = new Set(schedule.holdout);
  const altered = await run(357, (ms: number) => withheld.has(ms) ? 101 : step(ms));
  assert.deepEqual(altered.requestsMs, full.requestsMs);
  assert.deepEqual(altered.fit.validation, full.fit.validation);
  assert.deepEqual(altered.fit.segments, full.fit.segments);
});

test('an uncentered return keeps the recorded upper endpoint and unresolved timing', async () => {
  const result = await run(315);
  assert.ok((result.fit.segments as Segmented).jumpBrackets!.every((g) => g.estimatedMs === g.after.ms));
  assert.equal(result.fineTimesMs, undefined);
  assert.equal(result.fit.validation.status, 'unstable');
  assert.equal(result.status, 'over-budget');
});

test('optional jump refinement narrows a pair of upper endpoints without centering them', async () => {
  const times = Array.from({ length: 41 }, (_, i) => i * 20);
  const measure = (ms: number) => ({ ms, px: ms < 289 ? 0 : ms < 314 ? 75 : 25 });
  const options = { expectedTimesMs: times, maxSamples: 308, measure, refineRamps: true };
  const prior = await fitSeekableMotion(options);
  const result = await fitSeekableMotion({ ...options, refineJumpTimes: true });
  assert.equal((result.fit.segments as Segmented).jumpBrackets!.length, 2);
  for (const [i, g] of (result.fit.segments as Segmented).jumpBrackets!.entries()) {
    const old = (prior.fit.segments as Segmented).jumpBrackets![i];
    assert.equal(g.estimatedMs, g.after.ms);
    assert.ok(g.after.ms - g.before.ms < old.after.ms - old.before.ms);
  }
  assert.ok(result.requestsMs.length <= options.maxSamples);
  assert.deepEqual(result.requestsMs.slice(0, prior.requestsMs.length), prior.requestsMs);
  assert.deepEqual(result.reserved.timesMs, prior.reserved.timesMs);
  assert.ok(result.fit.validation.reasons.includes('unresolved-step-time'));
  const { holdout, schedule, fineTimesMs } = result;
  assert.deepEqual(fitMotion(result.training, { holdout, schedule, fineTimesMs }), result.fit);
  const withheld = new Set(schedule.holdout);
  const altered = await fitSeekableMotion({
    ...options, refineJumpTimes: true,
    measure: (ms: number) => withheld.has(ms) ? { ms, px: 222 } : measure(ms),
  });
  assert.deepEqual(altered.requestsMs, result.requestsMs);
  assert.deepEqual(altered.fit.segments, result.fit.segments);
  assert.equal(altered.status, 'over-budget');
});
