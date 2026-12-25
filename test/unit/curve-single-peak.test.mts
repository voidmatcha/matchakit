import test from 'node:test';
import assert from 'node:assert/strict';
import { fitSeekableMotion, playback, samplePlayback } from '@matchakit/motion-fit';
import type { Holdout } from '@matchakit/motion-fit';

const expectedTimesMs = Array.from({ length: 51 }, (_, i) => 20 * i);
const value = (ms: number) => ms <= 389 ? 0 : ms < 402 ? 80 * (ms - 389) / 13 :
  ms < 414 ? 30 + 50 * (414 - ms) / 12 : 30;
const run = (fn: (ms: number) => number, refineRamps: boolean, maxSamples = 500) => fitSeekableMotion({
  expectedTimesMs, maxSamples, refineRamps,
  measure: (ms: number) => ({ ms, px: fn(ms), readbackMs: ms, resolutionMs: null }),
});

test('a single moving seed between different rests can hide both sides of a peak', async () => {
  for (const sign of [-1, 1]) {
    const fn = (ms: number) => sign * value(ms);
    const prior = await run(fn, false);
    const result = await run(fn, true);
    assert.equal(prior.status, 'over-budget');
    assert.equal(result.status, 'within-budget');
    assert.ok(result.requestsMs.length <= 500);
    assert.deepEqual(result.requestsMs.slice(0, prior.requestsMs.length), prior.requestsMs);
    assert.deepEqual(result.reserved.timesMs, prior.reserved.timesMs);
    for (const [i, ms] of prior.schedule.fit.entries()) assert.equal(result.schedule.fit.indexOf(ms) % 3, i % 3);
    assert.equal(result.fit.holdout.coveredIntervals, result.training.length - 1);
    const plan = playback(result.fit);
    for (let t = 370.187; t < 433; t += 0.123)
      assert.ok(Math.abs(samplePlayback(plan, t) - fn(t)) <= 0.5);
    const held = new Set(result.schedule.holdout);
    const altered = await run((ms: number) => held.has(ms) ? fn(ms) + 9 : fn(ms), true);
    assert.deepEqual(altered.requestsMs, result.requestsMs);
    assert.deepEqual(altered.training, result.training);
    assert.deepEqual(altered.fit.validation, result.fit.validation);
    assert.equal(altered.status, 'over-budget');
  }
});

test('two jumps uncovered by a peak scan need checks on the predicted sides', async () => {
  const step = (ms: number) => ms < 389 ? 0 : ms < 414 ? 80 : 30;
  for (const limit of [315, 330, 500]) {
    const result = await run(step, true, limit);
    assert.equal(result.fit.validation.status, 'unstable');
    assert.equal(result.status, 'over-budget');
    assert.ok(result.requestsMs.length <= limit);
    assert.ok((result.fit.holdout as Extract<Holdout, { status: 'over-budget' }>).misses.insideJumpBrackets > 0);
    const times = result.requestsMs.toSorted((a, b) => a - b);
    for (let i = 1; i < times.length; i++) assert.ok(times[i] - times[i - 1] > 1e-6);
    const held = new Set(result.schedule.holdout);
    const changed = await run((ms: number) => held.has(ms) ? 99 : step(ms), true, limit);
    assert.deepEqual(changed.training, result.training);
    assert.deepEqual(changed.requestsMs, result.requestsMs);
    assert.deepEqual(changed.fit.segments, result.fit.segments);
  }
});
