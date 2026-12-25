import test from 'node:test';
import assert from 'node:assert/strict';
import { fitMotion, fitSeekableMotion, playback, samplePlayback } from '@matchakit/motion-fit';
import type { MotionFit, SeekableResult, Holdout, SegmentedMotion } from '@matchakit/motion-fit';

type Segmented = SegmentedMotion;
type Fit = MotionFit & {
  segments: Segmented & { jumpBrackets: NonNullable<Segmented['jumpBrackets']> };
  holdout: Holdout;
};
type Result = SeekableResult & { fit: Fit };

const expectedTimesMs = Array.from({ length: 51 }, (_, i) => i * 20);
const run = (px: (ms: number) => number, maxSamples: number, refineRamps = true) => fitSeekableMotion({
  expectedTimesMs, maxSamples, refineRamps,
  measure: (ms) => ({ ms, px: px(ms), readbackMs: ms / 1000 * 1000 }),
}) as Promise<Result>;

async function checkClocks(result: Result, prior: Result, px: (ms: number) => number, cap: number) {
  assert.deepEqual(result.requestsMs.slice(0, prior.requestsMs.length), prior.requestsMs);
  assert.deepEqual(result.reserved.timesMs, prior.reserved.timesMs);
  assert.ok(result.requestsMs.length <= cap);
  const { schedule, training, holdout, fineTimesMs } = result;
  assert.equal(result.fit.holdout.coveredIntervals, training.length - 1);
  for (const [i, t] of prior.schedule.fit.entries()) assert.equal(schedule.fit.indexOf(t) % 3, i % 3);
  for (const row of prior.holdout) assert.deepEqual(holdout[schedule.holdout.indexOf(row.ms)], row);
  assert.deepEqual(fitMotion(training, { holdout, schedule, fineTimesMs }), result.fit);
  const withheld = new Set(schedule.holdout);
  const altered = await run((t) => withheld.has(t) ? px(t) + 100 : px(t), cap);
  assert.deepEqual(altered.requestsMs, result.requestsMs);
  assert.deepEqual(altered.fit.validation, result.fit.validation);
  assert.deepEqual(altered.fit.segments, result.fit.segments);
  assert.equal(altered.status, 'over-budget');
}

test('a repeated middle level inside one seed interval exposes both changes', async () => {
  const px = (ms: number) => ms < 300.00001 ? 0 : ms < 308 ? 80 : 30;
  const result = await run(px, 400);
  assert.equal(result.fit.segments.jumpBrackets?.length, 2);
  assert.equal(result.fit.validation.status, 'unstable');
  for (const g of result.fit.segments.jumpBrackets) assert.ok(g.after.ms - g.before.ms < 0.001);
  const plan = playback(result.fit);
  for (const ms of [299.991, 300.005, 300.03, 307.99, 308.01])
    assert.ok(Math.abs(samplePlayback(plan, ms) - px(ms)) <= 0.5);
  await checkClocks(result, await run(px, 400, false), px, 400);
});

test('additional rounds narrow both supported jumps and preserve the original folds', async () => {
  const px = (ms: number) => ms < 389 ? 0 : ms < 414 ? 80 : 30;
  const prior = await run(px, 383);
  const result = await run(px, 400);
  assert.ok(result.fineTimesMs!.length > 6);
  assert.ok(result.fit.validation.reasons.includes('unresolved-step-time'));
  for (const [i, g] of result.fit.segments.jumpBrackets.entries()) {
    const old = prior.fit.segments.jumpBrackets[i]!;
    assert.ok(g.after.ms - g.before.ms < old.after.ms - old.before.ms);
  }
  await checkClocks(result, prior, px, 400);
});
