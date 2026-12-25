import test from 'node:test';
import assert from 'node:assert/strict';
import { fitSeekableMotion } from '@matchakit/motion-fit';

function record(maxSamples: number, sign: number, pulse: boolean) {
  const offsets = [0, 0.625, 1];
  return fitSeekableMotion({
    expectedTimesMs: [
      ...Array.from({ length: 14 }, (_, i) => (600 * i) / 13),
      ...[0.147, 0.338, 0.54, 0.762, 0.93].map((x) => 600 + 360 * x),
      960,
    ],
    sourceClock: { offsets, progress: offsets, durationMs: 960, delayMs: 0 },
    maxSamples,
    measure(ms) {
      const px = ms < 600 ? 300 * (1 - (1 - ms / 600) ** 2) : 300 - 15 * Math.floor((ms - 600) / 72);
      const extra = pulse && ms > 816 && ms < 816.00003 ? 15 : 0;
      return { ms, px: sign * (px + extra) };
    },
  });
}

test('one spare diagnostic checks the widest unobserved side of a jump', async () => {
  for (const sign of [-1, 1]) {
    const control = await record(159, sign, false);
    const clean = await record(160, sign, false);
    const late = await record(160, sign, true);
    assert.equal(clean.status, 'within-budget');
    assert.equal(late.status, 'over-budget');
    assert.equal(late.fit.holdout.comparison!.maxErrorPx, 15);
    assert.equal(late.requestsMs.length, 160);
    assert.deepEqual(late.training, control.training);
    assert.deepEqual(late.reserved, control.reserved);
    assert.deepEqual(late.fit.sourceTiming, clean.fit.sourceTiming);
    for (const r of control.holdout) assert.deepEqual(late.holdout.find((x) => x.ms === r.ms), r);
  }
});
