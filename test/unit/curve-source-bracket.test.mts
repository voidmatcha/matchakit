import assert from 'node:assert/strict';
import test from 'node:test';
import { fitSeekableMotion, playback, samplePlayback } from '@matchakit/motion-fit';

const sourceClock = { delayMs: 0, durationMs: 2000, offsets: [0, 0.5, 1], progress: [0, 0.5, 1] };
const expectedTimesMs = Array.from({ length: 19 }, (_, i) => (i * 2000) / 18);

function acquire(lag: number, maxSamples = 512) {
  return fitSeekableMotion({
    sourceClock,
    expectedTimesMs,
    maxSamples,
    measure(ms) {
      const level = ms === 2000 ? 4 : Math.floor(Math.max(0, ms - 1000 - lag) / 250);
      return { ms, px: ms < 1000 ? 100 * (1 - (1 - ms / 1000) ** 2) : 100 - 13 * level };
    },
  });
}

test('a marked leg can change level before the first sample on its new plateau', async () => {
  const result = await acquire(0.006);
  assert.ok(result.reserved.comparison!.maxErrorPx <= 0.5);
  assert.equal(result.status, 'over-budget');
  const plan = playback(result.fit);
  const misses = result.holdout.filter(({ ms, px }) => Math.abs(samplePlayback(plan, ms) - px) > 0.5);
  assert.equal(misses.length, 3);
  for (const { ms } of misses) {
    assert.ok(result.schedule.holdout.includes(ms));
    assert.ok(!result.schedule.fit.includes(ms));
    assert.ok(!result.reserved.timesMs.includes(ms));
  }
  assert.equal(new Set(result.requestsMs).size, result.requestsMs.length);
});

test('a staircase on its source grid remains within the measured limit', async () => {
  assert.equal((await acquire(0)).status, 'within-budget');
});

test('dense seeds and stable folds can miss shifts on either side of a step', async () => {
  const times = Array.from({ length: 38 }, (_, i) => (1000 * i) / 37);
  const run = (shift: number, sign: number, maxSamples = 512) =>
    fitSeekableMotion({
      expectedTimesMs: times,
      sourceClock: { delayMs: 0, durationMs: 1000, offsets: [0, 1], progress: [0, 1] },
      maxSamples,
      measure(ms) {
        const u = ms / 200;
        const lag = shift * Math.cos(3 * u);
        const level = ms === 1000 ? 5 : Math.floor(Math.max(0, u - lag / 200));
        return { ms, px: sign * 17 * level };
      },
    });
  for (const sign of [-1, 1]) {
    const control = await run(0, sign);
    assert.equal(control.status, 'within-budget');
    const shifted = await run(0.0006, sign);
    assert.equal(shifted.fit.sourceTiming!.validation.status, 'stable');
    assert.deepEqual(shifted.training, control.training);
    assert.deepEqual(shifted.reserved, control.reserved);
    assert.equal(shifted.status, 'over-budget');
    assert.equal(shifted.fit.holdout.comparison!.maxErrorPx, 17);
    assert.equal(shifted.uncheckedStepSidesMs, undefined);
    const tight = await run(0.0006, sign, 175);
    assert.equal(tight.status, 'within-budget');
    assert.deepEqual(tight.training, shifted.training);
    assert.deepEqual(tight.requestsMs, shifted.requestsMs.slice(0, 175));
    assert.deepEqual(tight.uncheckedStepSidesMs, shifted.requestsMs.slice(175));
    assert.equal(tight.uncheckedStepSidesMs.length, 8);
    for (const ms of tight.uncheckedStepSidesMs) assert.ok(!tight.requestsMs.includes(ms));
    const partial = await run(0.0006, sign, 179);
    assert.equal(partial.requestsMs.length, 179);
    assert.deepEqual(
      partial.uncheckedStepSidesMs,
      shifted.requestsMs.filter((ms) => !partial.requestsMs.includes(ms)),
    );
  }
});
