import test from 'node:test';
import assert from 'node:assert/strict';
import { fitSeekableMotion } from '@matchakit/motion-fit';

test('check a possible departure between a midpoint and a quarter without fitting it', async () => {
  for (const sign of [-1, 1]) {
    const expectedTimesMs = Array.from({ length: 31 }, (_, i) => 10 * i);
    const run = (maxSamples: number, excursion = 0) => fitSeekableMotion({
      expectedTimesMs,
      maxSamples,
      measure(ms) {
        const shift = Math.min(25, Math.max(0, (ms - 94) / 4));
        const px = ms <= 70 ? 80 - 0.3 * ms : 59 + shift;
        return { ms, px: sign * (px + excursion * Math.max(0, 1 - Math.abs(ms - 94))) };
      },
    });
    const prior = await run(63);
    const recovered = await run(65);
    assert.equal(recovered.status, 'within-budget');
    assert.ok(recovered.fit.holdout.comparison!.maxErrorPx < 1e-8);
    assert.ok(recovered.holdout.some((p) => p.ms === 94));
    // Identical training and clocks can hide a one-pixel excursion.
    // It must still fail when the extra observation contradicts the fit.
    const checked = await run(65, 1);
    assert.deepEqual(checked.requestsMs, recovered.requestsMs);
    assert.deepEqual(checked.fit.segments, recovered.fit.segments);
    assert.equal(prior.status, 'within-budget');
    assert.equal(checked.status, 'over-budget');
    assert.ok(checked.fit.holdout.comparison!.maxErrorPx > 0.59);
    assert.deepEqual(checked.training, prior.training);
    assert.deepEqual(checked.reserved, prior.reserved);
    assert.deepEqual(checked.fit.validation, prior.fit.validation);
    assert.ok(checked.requestsMs.length <= 65);
    assert.equal(checked.requestsMs.length, new Set(checked.requestsMs).size);
    for (const r of prior.holdout) assert.deepEqual(checked.holdout.find((x) => x.ms === r.ms), r);
  }
});
