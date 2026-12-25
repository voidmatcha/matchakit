import test from 'node:test';
import assert from 'node:assert/strict';
import {
  fitMotion,
  playback,
  probeKeyframeClock,
  samplePlayback,
} from '@matchakit/motion-fit';

test('terminal step honors observed completion across a runtime seconds conversion', async () => {
  for (const end of [500.001, 1001]) {
    const duration = (end / 1000) * 1000;
    assert.notEqual(duration, end);
    const cut = duration - 0.001;
    const sourceClock = await probeKeyframeClock({
      timing: { duration, delay: 0, direction: 'normal', easing: 'linear', iterations: 1, iterationStart: 0 },
      keyframes: [{ computedOffset: 0 }, { computedOffset: 1 }],
    }, (ms) => ms < cut ? ms / duration : 1);
    const times = [0, end / 8, end / 4, end / 2, 3 * end / 4, end - 0.005, end - 0.003, end];
    const samples = times.map((ms) => ({ ms, px: ms < cut ? 12 : -23 }));
    const fit = fitMotion(samples, { sourceClock });
    assert.equal(fit.durationMs, end);
    assert.deepEqual(fit.sourceTiming!.clock, sourceClock);
    const plan = playback(fit);
    assert.equal(samplePlayback(plan, sourceClock.completion!.beforeMs), 12);
    assert.equal(samplePlayback(plan, cut), -23);
    assert.equal(fit.sourceCompletionMs, cut);
    const conflicting = [...samples.slice(0, -1), { ms: end - 0.0004, px: 12 }, samples.at(-1)];
    assert.equal(fitMotion(conflicting, { sourceClock }).sourceCompletionMs, undefined);
    const other = duration - 1e-7;
    const nearby = await probeKeyframeClock({
      timing: { duration: other, delay: 0, direction: 'normal', easing: 'linear', iterations: 1, iterationStart: 0 },
      keyframes: [{ computedOffset: 0 }, { computedOffset: 1 }],
    }, (ms) => ms < cut ? ms / other : 1);
    assert.equal(fitMotion(samples, { sourceClock: nearby }).sourceCompletionMs, undefined);
  }
});
