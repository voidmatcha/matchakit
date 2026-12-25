import test from 'node:test';
import assert from 'node:assert/strict';
import { keyframeTimes } from '#motion-fit/probe.js';
import { probeKeyframeClock } from '@matchakit/motion-fit';

const effect = (offsets: number[], timing: Record<string, unknown> = {}) => ({
  timing: { delay: 0, duration: 1000, iterations: 1, iterationStart: 0, direction: 'normal', easing: 'linear', ...timing },
  keyframes: offsets.map((computedOffset: number) => ({ computedOffset })),
});

test('distinct offsets that map to one timestamp cannot silently remove a short leg', async () => {
  const tiny = 2 ** -56;
  const delayed = effect([0, tiny, 1], { delay: 1000 });
  for (const item of [
    delayed, effect([0, tiny, 1], { direction: 'reverse' }),
    effect([0, 0.5, 1], { duration: Number.MIN_VALUE }),
  ]) assert.throws(() => keyframeTimes([item]), /distinct keyframe/);
  let calls = 0;
  await assert.rejects(probeKeyframeClock(delayed, () => ++calls), /distinct keyframe/);
  assert.equal(calls, 0);
});

test('duplicate markers, coincident effects and instantaneous changes share one request', () => {
  const forward = effect([0, 0.5, 0.5, 1]);
  const reverse = effect([0, 0.5, 1], { direction: 'reverse' });
  const instant = effect([0, 0.5, 1], { delay: 250, duration: 0 });
  assert.deepEqual(keyframeTimes([forward, reverse, instant]), [0, 250, 500, 1000]);
  const next = 0.5 + Number.EPSILON / 2;
  assert.deepEqual(keyframeTimes([effect([0.5, next])]), [500, 1000 * next]);
});
