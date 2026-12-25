import assert from 'node:assert/strict';
import test from 'node:test';
import { fitSeekableMotion } from '@matchakit/motion-fit';

test('arithmetic on a fractional grid cannot cancel all independent jump checks', async () => {
  const durationMs = 800.0018;
  const offsets = [0, 0.375, 1];
  const start = offsets[1] * durationMs;
  const period = (durationMs - start) / 8;
  const run = (quantized: boolean) =>
    fitSeekableMotion({
      expectedTimesMs: [...Array.from({ length: 17 }, (_, i) => (i * start) / 16), durationMs],
      sourceClock: { delayMs: 0, durationMs, offsets, progress: offsets },
      maxSamples: 512,
      measure(ms) {
        const elapsed = ms - start;
        const local = quantized && ms < durationMs ? Math.round(elapsed * 1000) / 1000 : elapsed;
        const px = ms < start ? (ms / start) * 50 : 50 - 10 * Math.floor(local / period);
        return { ms, px };
      },
    });
  const shifted = await run(true);
  assert.equal(shifted.status, 'over-budget');
  assert.equal(shifted.fit.holdout.comparison!.maxErrorPx, 10);
  assert.equal((await run(false)).status, 'within-budget');
});

test('the last plateau can hold through the endpoint while an earlier jump drifts', async () => {
  const offsets = [0, 0.5, 1];
  const run = (pulse: boolean) =>
    fitSeekableMotion({
      expectedTimesMs: [...Array.from({ length: 17 }, (_, i) => i * 30), 960],
      sourceClock: { delayMs: 0, durationMs: 960, offsets, progress: offsets },
      maxSamples: 512,
      measure(ms) {
        const level = Math.min(4, Math.floor((ms - 480) / 96));
        const extra = pulse && ms > 672 && ms < 672.00003 ? 20 : 0;
        return { ms, px: ms < 480 ? ms / 4 : 120 - level * 20 + extra };
      },
    });
  const control = await run(false);
  const shifted = await run(true);
  assert.equal(control.status, 'within-budget');
  assert.equal(shifted.status, 'over-budget');
  assert.deepEqual(shifted.training, control.training);
  assert.deepEqual(shifted.reserved, control.reserved);
  assert.deepEqual(shifted.fit.sourceTiming, control.fit.sourceTiming);
});
