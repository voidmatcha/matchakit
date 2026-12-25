import test from 'node:test';
import assert from 'node:assert/strict';
import { fitSeekableMotion, fitMotion } from '@matchakit/motion-fit';
import type { SeekableOptions, SeekableResult, MotionFit, Holdout, SegmentedMotion } from '@matchakit/motion-fit';

type Segmented = SegmentedMotion;
type Fit = MotionFit & {
  segments: Segmented & { jumpBrackets: NonNullable<Segmented['jumpBrackets']> };
  holdout: Holdout;
};
type Result = SeekableResult & { fit: Fit };

const expectedTimesMs = Array.from({ length: 41 }, (_, i) => 12.125 + 25 * i);
const levels = (ms: number): number => ms < 173.4821 ? -12 : ms < 510.1237 ? 46 : ms < 804.3027 ? -18 : 20;
const run = (opts: Partial<SeekableOptions> = {}, px = levels) => fitSeekableMotion({
  expectedTimesMs, maxSamples: 500, ...opts, measure: (ms) => ({ ms, px: px(ms) }),
}) as Promise<Result>;

test('fine jump reads narrow recorded brackets without changing previous observations or folds', async () => {
  const old = await run({ refineJumpTimes: false });
  const result = await run({ refineJumpTimes: true });
  assert.deepEqual(result.requestsMs.slice(0, old.requestsMs.length), old.requestsMs);
  assert.ok(result.requestsMs.length <= 500);
  assert.equal(new Set(result.requestsMs).size, result.requestsMs.length);
  assert.deepEqual(result.reserved.timesMs, old.reserved.timesMs);
  for (const [i, row] of old.training.entries()) {
    const j = result.schedule.fit.indexOf(row.ms);
    assert.equal(j % 3, i % 3);
    assert.deepEqual(result.training[j], row);
  }
  for (const row of old.holdout) assert.deepEqual(result.holdout[result.schedule.holdout.indexOf(row.ms)], row);
  assert.equal(result.fit.holdout.coveredIntervals, result.training.length - 1);
  assert.equal(result.fit.segments.jumpBrackets.length, 3);
  for (const [i, { before, after }] of result.fit.segments.jumpBrackets.entries()) {
    const previous = old.fit.segments.jumpBrackets[i];
    assert.ok(after.ms - before.ms < (previous.after.ms - previous.before.ms) / 2);
    assert.ok(before.ms < after.ms && before.px !== after.px);
  }
  assert.ok(result.fit.validation.reasons.includes('unresolved-step-time'));
  assert.deepEqual(result.fit, fitMotion(result.training, { holdout: result.holdout, schedule: result.schedule, fineTimesMs: result.fineTimesMs }));
  assert.equal(result.acceptanceEligible, false);
});

test('withheld positions cannot affect fine jump reads or the resulting playback', async () => {
  const a = await run({ refineJumpTimes: true });
  const held = new Set(a.schedule.holdout);
  const b = await run({ refineJumpTimes: true }, (ms) => levels(ms) + (held.has(ms) ? 500 : 0));
  assert.deepEqual(b.requestsMs, a.requestsMs);
  assert.deepEqual(b.training, a.training);
  assert.deepEqual(b.fit.segments, a.fit.segments);
  assert.deepEqual(b.fit.validation, a.fit.validation);
  assert.equal((b.fit.holdout as Extract<Holdout, { status: 'over-budget' }>).misses.total, held.size);
});

test('automatic jump checks allow opt-out and leave smooth controls alone', async () => {
  const ordinary = await run({}, (ms) => ms);
  assert.deepEqual(await run({ refineJumpTimes: true }, (ms) => ms), ordinary);
  const basic = await run({ refineJumpTimes: false });
  assert.equal(basic.fineTimesMs, undefined);
  const automatic = await run();
  const explicit = await run({ refineJumpTimes: true });
  assert.deepEqual(automatic.training, explicit.training);
  assert.deepEqual(automatic.fit.segments, explicit.fit.segments);
  assert.deepEqual(explicit.requestsMs.slice(0, automatic.requestsMs.length), automatic.requestsMs);
  assert.deepEqual(await run({ refineJumpTimes: false }, (ms) => ms), ordinary);
  await assert.rejects(run({ refineJumpTimes: 1 as never }), /refineJumpTimes/);
});

test('refinement provenance requires unique interior training times and no source markers', () => {
  const rows = expectedTimesMs.map((ms) => ({ ms, px: levels(ms) }));
  const t = rows[2]!.ms;
  for (const fineTimesMs of [null, {}, [NaN], [0], [t, t], [t + 1], [rows.at(-1)!.ms]])
    assert.throws(() => fitMotion(rows, { fineTimesMs } as never), /fineTimesMs/);
  assert.throws(() => fitMotion(rows, { fineTimesMs: [t], keyframeTimesMs: [t] }), /fineTimesMs/);
});

test('fine jumps use a final complete triple when a uniform split collides with checks', async () => {
  const result = await run({ refineJumpTimes: true });
  const { jumpBrackets } = result.fit.segments;
  assert.ok(jumpBrackets.every(({ before, after }) => after.ms - before.ms < 8e-6));
  const times = result.requestsMs.toSorted((a, b) => a - b);
  for (let i = 1; i < times.length; i++) assert.ok(times[i] - times[i - 1] > 1e-6);
  assert.equal(result.fit.holdout.coveredIntervals, result.training.length - 1);
});

test('fine timing retains resolvable proposals outside the final training bracket', async () => {
  const result = await run({ refineJumpTimes: true });
  const pending = result.uncheckedStepSidesMs ?? [];
  assert.ok(result.requestsMs.length < 500);
  for (const ms of pending)
    assert.ok(result.requestsMs.some((t) => Math.abs(ms - t) <= 1e-6));
  for (const ms of result.jumpRefinement!.holdoutTimesMs)
    assert.ok(result.schedule.holdout.includes(ms));
});

test('spare diagnostics cover accessible sides inside the narrowest estimated jumps', async () => {
  const result = await run({ refineJumpTimes: true });
  assert.ok(result.requestsMs.length < 500);
  for (const { before, after, estimatedMs } of result.fit.segments.jumpBrackets) {
    for (const ms of [estimatedMs - 1.00001e-6, estimatedMs + 1.00001e-6]) {
      if (ms <= before.ms || ms >= after.ms) continue;
      assert.ok(result.requestsMs.some((t) => Math.abs(t - ms) <= 1e-6));
    }
  }
});
