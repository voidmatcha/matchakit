import test from 'node:test';
import assert from 'node:assert/strict';
import { fitSeekableMotion, playback, samplePlayback } from '@matchakit/motion-fit';

test('a brief return far from a reversal can contradict both smooth legs', async () => {
  const expectedTimesMs = Array.from({ length: 25 }, (_, i) => i * 40);
  const value = (ms: number) => 100 - ((ms - 480) / 50) ** 2;
  const pulse = (ms: number) => 23 * Math.max(0, 1 - Math.abs(ms - 165) / 3);
  const run = (refineRamps: boolean, hidden: boolean) => fitSeekableMotion({
    expectedTimesMs, maxSamples: 240, refineRamps,
    measure: (ms) => ({ ms, px: value(ms) + (hidden ? pulse(ms) : 0) }),
  });
  const baseline = await run(false, true);
  const clean = await run(true, false);
  const hidden = await run(true, true);
  assert.equal(baseline.status, 'within-budget');
  assert.equal(clean.status, 'within-budget');
  assert.equal(hidden.status, 'over-budget');
  assert.deepEqual(hidden.requestsMs, clean.requestsMs);
  assert.deepEqual(hidden.requestsMs.slice(0, baseline.requestsMs.length), baseline.requestsMs);
  assert.deepEqual(hidden.training, baseline.training);
  assert.deepEqual(hidden.fit.validation, baseline.fit.validation);
  assert.deepEqual(hidden.reserved, baseline.reserved);
  assert.ok(hidden.holdout.some((r) => pulse(r.ms) > 0.5));
});

test('seek a short return between samples on a straight leg of a reversal', async () => {
  const expectedTimesMs = Array.from({ length: 25 }, (_, i) => i * 40);
  const px = (ms: number) => 50 - 0.17 * Math.abs(ms - 477) +
    36 * Math.max(0, 1 - Math.abs(ms - 173.4) / 9.1);
  const run = (maxSamples: number) => fitSeekableMotion({
    expectedTimesMs, maxSamples, refineRamps: true, measure: (ms) => ({ ms, px: px(ms) }),
  });
  const checked = await run(250);
  const full = await run(760);
  assert.equal(checked.status, 'over-budget');
  assert.equal(full.status, 'within-budget');
  assert.deepEqual(full.requestsMs.slice(0, checked.requestsMs.length), checked.requestsMs);
  assert.equal(full.fit.holdout.coveredIntervals, full.training.length - 1);
  assert.ok(full.requestsMs.length <= 760);
  const plan = playback(full.fit);
  for (let t = 0.063; t < expectedTimesMs.at(-1)!; t += 0.137)
    assert.ok(Math.abs(samplePlayback(plan, t) - px(t)) <= 0.5, String(t));
});
