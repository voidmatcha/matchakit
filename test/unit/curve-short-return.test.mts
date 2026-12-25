import test from 'node:test';
import assert from 'node:assert/strict';
import { fitSeekableMotion, playback, samplePlayback } from '@matchakit/motion-fit';

const expectedTimesMs = Array.from({ length: 51 }, (_, i) => i * 20);
function run(refineRamps: boolean, position: (ms: number) => number, maxSamples = 400) {
  return fitSeekableMotion({
    expectedTimesMs, refineRamps, maxSamples,
    measure: (ms) => ({ ms, px: position(ms), readbackMs: ms, resolutionMs: null }),
  });
}

for (const end of [0, 34, -12]) {
  test('a brief reversal between two holds preserves both legs ending at ' + end, async () => {
    const position = (t: number) => t <= 385 ? 0 : t < 411 ? 80 * (t - 385) / 26 :
      t < 438 ? end + (80 - end) * (438 - t) / 27 : end;
    const prior = await run(false, position);
    const result = await run(true, position);
    assert.equal(prior.status, 'over-budget');
    assert.equal(result.status, 'within-budget');
    assert.deepEqual(result.requestsMs.slice(0, prior.requestsMs.length), prior.requestsMs);
    assert.deepEqual(result.reserved.timesMs, prior.reserved.timesMs);
    for (const [i, ms] of prior.schedule.fit.entries()) assert.equal(result.schedule.fit.indexOf(ms) % 3, i % 3);
    assert.equal(result.fit.holdout.coveredIntervals, result.training.length - 1);
    const plan = playback(result.fit);
    for (let ms = 380.151; ms < 449; ms += 0.317)
      assert.ok(Math.abs(samplePlayback(plan, ms) - position(ms)) <= 0.5);
    const withheld = new Set(result.schedule.holdout);
    const changed = await run(true, (ms) => position(ms) + (withheld.has(ms) ? 8 : 0));
    assert.equal(changed.status, 'over-budget');
    assert.deepEqual(changed.requestsMs, result.requestsMs);
    assert.deepEqual(changed.training, result.training);
    assert.deepEqual(changed.fit.segments, result.fit.segments);
  });
}

test('a smaller complete scan resolves both sides of a single observed peak', async () => {
  const px = (t: number) => t < 387 ? 0 : t < 400 ? (t - 387) * 4 :
    t < 412 ? 52 - (t - 400) * 3 : 16;
  const prior = await run(false, px, 220);
  const result = await run(true, px, 220);
  assert.equal(prior.status, 'over-budget');
  assert.equal(result.status, 'within-budget');
  assert.ok(result.requestsMs.length <= 220);
  assert.deepEqual(result.requestsMs.slice(0, prior.requestsMs.length), prior.requestsMs);
  assert.deepEqual(result.reserved.timesMs, prior.reserved.timesMs);
  for (const [i, ms] of prior.schedule.fit.entries()) assert.equal(result.schedule.fit.indexOf(ms) % 3, i % 3);
  assert.equal(result.fit.holdout.coveredIntervals, result.training.length - 1);
  const plan = playback(result.fit);
  for (let ms = 376.12; ms < 424; ms += 0.113)
    assert.ok(Math.abs(samplePlayback(plan, ms) - px(ms)) <= 0.5);
  const held = new Set(result.schedule.holdout);
  const changed = await run(true, (ms) => px(ms) + (held.has(ms) ? 40 : 0), 220);
  assert.deepEqual(changed.training, result.training);
  assert.deepEqual(changed.requestsMs, result.requestsMs);
  assert.deepEqual(changed.fit.segments, result.fit.segments);
  assert.equal(changed.status, 'over-budget');
});
